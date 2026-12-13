// Agent Office collector: runs on each machine (your MSI, the Pi), watches the agents there and
// sends what it sees to the hub.
//   node collector/collector.js                 run
//   node collector/collector.js --inspect-hermes  print what it can read from Hermes's database
//   node collector/collector.js --inspect-command-code  print the layout of Command Code's session files (no content)
// Settings: ~/.agent-office/collector.json (see setup/collector.example.json), or env vars:
//   AGENT_OFFICE_HUB, AGENT_OFFICE_TOKEN, AGENT_OFFICE_MACHINE, CLAUDE_CONFIG_DIR, HERMES_HOME, COMMANDCODE_HOME
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, hostname, platform } from 'node:os';
import { execFile } from 'node:child_process';
import { makeTransport } from './transport.js';
import { scanClaudeCode, readAgentDefs } from './claude-code.js';
import { scanHermes, inspectHermes } from './hermes.js';
import { scanCommandCode, inspectCommandCode } from './command-code.js';
import { snapshot } from './git.js';
import { log as mkLog } from '../shared/log.js';

const log = mkLog('collector');
const HOME = homedir();
const DIR = process.env.AGENT_OFFICE_HOME || join(HOME, '.agent-office');
mkdirSync(DIR, { recursive: true });
const fileCfg = existsSync(join(DIR, 'collector.json')) ? JSON.parse(readFileSync(join(DIR, 'collector.json'), 'utf8')) : {};
const cfg = {
  hub: 'http://127.0.0.1:7777',
  token: '',
  machine: hostname(),
  claudeDir: process.env.CLAUDE_CONFIG_DIR || join(HOME, '.claude'),
  hermesHome: process.env.HERMES_HOME || join(HOME, '.hermes'),
  commandCodeHome: process.env.COMMANDCODE_HOME || join(HOME, '.commandcode'),
  hookPort: 7788,
  scanSeconds: 15,
  gitMinutes: 15,
  sendTitles: true,
  projectDirs: [],
  // Agents with no logs we can read: shown at a desk while their program is open, e.g.
  // [{ "agent": "my-tool", "match": "^my-tool(\\.exe)?$" }]. Command Code is read from its session files now.
  watchProcesses: [],
  ...fileCfg,
};
if (process.env.AGENT_OFFICE_HUB) cfg.hub = process.env.AGENT_OFFICE_HUB;
if (process.env.AGENT_OFFICE_TOKEN) cfg.token = process.env.AGENT_OFFICE_TOKEN;
if (process.env.AGENT_OFFICE_MACHINE) cfg.machine = process.env.AGENT_OFFICE_MACHINE;
cfg.hub = cfg.hub.replace(/\/+$/, '');

if (process.argv.includes('--inspect-command-code')) {
  console.log(JSON.stringify(inspectCommandCode(cfg.commandCodeHome), null, 2));
  process.exit(0);
}
if (process.argv.includes('--inspect-hermes')) {
  console.log(JSON.stringify(inspectHermes(cfg.hermesHome), null, 2));
  process.exit(0);
}

const STATE_FILE = join(DIR, 'collector-state.json');
const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};
const saveState = () => { writeFileSync(STATE_FILE + '.tmp', JSON.stringify(state)); renameSync(STATE_FILE + '.tmp', STATE_FILE); };
const transport = makeTransport({ hub: cfg.hub, token: cfg.token, machine: cfg.machine, queueFile: join(DIR, 'queue.jsonl'), log });

// ---- hook receiver: Claude Code hooks (hooks/send.js) post here ----
// hooks/approve.js posts here when a session asks permission; we ask the hub and wait for your answer.
async function askHub(body, res) {
  let out = { decision: null };
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); }); // the session stopped waiting: take it off the dashboard
  try {
    const request = JSON.parse(body);
    const r = await fetch(`${cfg.hub}/ingest/permission`, {
      method: 'POST', signal: AbortSignal.any([ac.signal, AbortSignal.timeout(105_000)]),
      headers: { 'content-type': 'application/json', ...(cfg.token ? { 'x-agent-office-token': cfg.token } : {}) },
      body: JSON.stringify({ machine: cfg.machine, os: platform(), request }),
    });
    if (r.ok) out = await r.json();
  } catch { /* hub away: the terminal asks as usual */ }
  if (!res.destroyed) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
}

const hookServer = createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/permission') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => askHub(body, res));
    return;
  }
  if (req.method !== 'POST' || req.url !== '/hook') { res.writeHead(404).end(); return; }
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
  req.on('end', () => {
    res.writeHead(204).end();
    try { const h = JSON.parse(body); transport.send('hook', { event: h }); } catch {}
  });
});
hookServer.on('error', (err) => log('hook port problem:', err.message, '(is another collector running?)'));
hookServer.listen(cfg.hookPort, '127.0.0.1', () => log(`hooks -> http://127.0.0.1:${cfg.hookPort}/hook`));

// ---- Claude Code transcripts ----
let cwds = [];
async function scanTranscripts() {
  const { events, cwds: seen } = scanClaudeCode({ claudeDir: cfg.claudeDir, state, sendTitles: cfg.sendTitles });
  cwds = seen;
  for (let i = 0; i < events.length; i += 500) await transport.send('usage', { events: events.slice(i, i + 500) });
  if (events.length) log(`claude code: ${events.length} usage record(s)`);
}

// ---- Hermes (Pi) ----
const hermesSeen = new Map();
async function scanHermesAgent() {
  if (!existsSync(cfg.hermesHome)) return;
  const { events, activity } = scanHermes({ home: cfg.hermesHome, state });
  for (let i = 0; i < events.length; i += 500) await transport.send('usage', { events: events.slice(i, i + 500) });
  for (const a of activity) hermesSeen.set(a.session_id, a);
  const t = Date.now();
  for (const [sid, a] of hermesSeen) {
    const recent = t - a.ts < 2 * 60_000;
    if (recent || a.reported !== 'idle') {
      await transport.send('hook', { event: { hook_event_name: 'Activity', agent: 'hermes', session_id: sid, cwd: cfg.hermesHome,
        project_name: a.platform ? `hermes (${a.platform})` : 'hermes', title: a.title || null,
        state: recent ? 'working' : 'idle', detail: recent ? `replying${a.platform ? ' on ' + a.platform : ''}` : 'waiting for a message', ts: recent ? a.ts : t } });
      a.reported = recent ? 'working' : 'idle';
    }
    if (t - a.ts > 6 * 3600_000) hermesSeen.delete(sid);
  }
  if (events.length) log(`hermes: ${events.length} usage record(s)`);
}

// ---- Command Code (cmdc) ----
const cmdcSeen = new Map();
async function scanCommandCodeAgent() {
  if (!existsSync(cfg.commandCodeHome)) return;
  const { events, activity, cwds: seen } = scanCommandCode({ home: cfg.commandCodeHome, state, sendTitles: cfg.sendTitles });
  cwds = [...new Set([...cwds, ...seen])];
  for (let i = 0; i < events.length; i += 500) await transport.send('usage', { events: events.slice(i, i + 500) });
  for (const a of activity) { const prev = cmdcSeen.get(a.session_id); if (!prev || a.ts >= prev.ts) cmdcSeen.set(a.session_id, { ...a, reported: prev?.reported }); }
  const t = Date.now();
  for (const [sid, a] of cmdcSeen) {
    // A user message with no reply yet, or a reply in the last 2 minutes: at the desk. Otherwise coffee.
    const busy = t - a.ts < 2 * 60_000 || (a.role === 'user' && t - a.ts < 15 * 60_000);
    const now = busy ? 'working' : 'idle';
    // A session quiet for over 30 minutes (old runs found on the first scan) never enters the office.
    if (!a.reported && !busy && t - a.ts > 30 * 60_000) { a.reported = 'idle'; continue; }
    if (a.reported !== now) {
      // Stamp the real time of the last message, so the hub can tell an old session from a live one.
      await transport.send('hook', { event: { hook_event_name: 'Activity', agent: 'command-code', session_id: sid, cwd: a.cwd,
        state: now, detail: busy ? 'working' : 'waiting for your next message', ts: a.ts } });
      a.reported = now;
    }
    if (t - a.ts > 6 * 3600_000) cmdcSeen.delete(sid);
  }
  if (events.length) log(`command code: ${events.length} usage record(s)`);
}

// ---- processes with no readable logs (configurable) ----
const running = new Map();
function listProcesses() {
  return new Promise((resolve) => {
    const win = platform() === 'win32';
    execFile(win ? 'tasklist' : 'ps', win ? ['/fo', 'csv', '/nh'] : ['-eo', 'comm='], { windowsHide: true, timeout: 10_000 }, (err, out) => {
      if (err) return resolve([]);
      resolve(String(out).split(/\r?\n/).map((l) => (win ? (l.split('","')[0] || '').replace(/^"/, '') : l.trim().split('/').pop())).filter(Boolean));
    });
  });
}
async function watchProcesses() {
  if (!cfg.watchProcesses?.length) return;
  const names = await listProcesses();
  for (const w of cfg.watchProcesses) {
    const re = new RegExp(w.match, 'i');
    const up = names.some((n) => re.test(n));
    const sid = `${w.agent}:${cfg.machine}`;
    if (up && !running.get(sid)) {
      running.set(sid, true);
      await transport.send('hook', { event: { hook_event_name: 'Activity', agent: w.agent, session_id: sid, state: 'idle', detail: 'open (no activity data yet)' } });
    } else if (!up && running.get(sid)) {
      running.set(sid, false);
      await transport.send('hook', { event: { hook_event_name: 'SessionEnd', agent: w.agent, session_id: sid, reason: 'closed' } });
    } else if (up) {
      await transport.send('hook', { event: { hook_event_name: 'Activity', agent: w.agent, session_id: sid, state: 'idle', detail: 'open (no activity data yet)' } });
    }
  }
}

// ---- agent personas and project condition ----
async function sendAgentsAndProjects() {
  const dirs = [join(cfg.claudeDir, 'agents'), ...cwds.map((c) => join(c, '.claude', 'agents'))];
  const agents = readAgentDefs(dirs);
  if (agents.length) await transport.send('agents', { agents });
  const recent = new Set([...cwds, ...cfg.projectDirs]);
  const snaps = [];
  for (const dir of recent) { const s = await snapshot(dir); if (s) snaps.push(s); }
  if (snaps.length) await transport.send('projects', { snapshots: snaps });
}

// ---- loops ----
const guard = (name, fn) => async () => { try { await fn(); } catch (err) { log(name, 'failed:', err.message); } };
const tick = guard('scan', async () => {
  await transport.flush();
  await scanTranscripts();
  await scanHermesAgent();
  await scanCommandCodeAgent();
  await watchProcesses();
  await transport.send('heartbeat', {});
  saveState();
});
const slow = guard('projects', sendAgentsAndProjects);

log(`machine "${cfg.machine}" -> hub ${cfg.hub}`);
const found = (d) => `${d}${existsSync(d) ? '' : ' (not found)'}`;
log(`claude dir ${found(cfg.claudeDir)}; hermes ${found(cfg.hermesHome)}; command code ${found(cfg.commandCodeHome)}`);
await tick();
await slow();
setInterval(tick, cfg.scanSeconds * 1000);
setInterval(slow, cfg.gitMinutes * 60_000);
