// Agent Office hub: stores what the collectors send, works out summaries and serves the dashboard.
// Run: node hub/hub.js   (env: PORT=7777, HOST=127.0.0.1, AGENT_OFFICE_DB, AGENT_OFFICE_TOKEN)
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { openDb, projectId, projectName } from './db.js';
import { costOf } from '../shared/pricing.js';
import { makeAlerts } from './alerts.js';
import { makeRecap, loadHubConfig } from './recap.js';
import { makeControl } from './control.js';
import { makeChatter } from './chatter.js';
import { log as mkLog } from '../shared/log.js';

const log = mkLog('hub');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT || 7777);
const HOST = process.env.HOST || '127.0.0.1';
const TOKEN = process.env.AGENT_OFFICE_TOKEN || '';
const HOME_DIR = process.env.AGENT_OFFICE_HOME || join(homedir(), '.agent-office');
const DB_FILE = process.env.AGENT_OFFICE_DB || join(HOME_DIR, 'hub.db');
const personas = JSON.parse(readFileSync(join(ROOT, 'shared', 'personas.json'), 'utf8'));

const db = openDb(DB_FILE);
const hubCfg = loadHubConfig();
const alerts = makeAlerts({ cfg: hubCfg.alerts || {}, link: `http://localhost:${PORT}`, log });
const nightly = makeRecap({ db, cfg: hubCfg.telegram || {}, log });
const control = makeControl({ cfg: hubCfg.webControl || {}, dir: HOME_DIR, log,
  onChange: (what) => (what === 'asks' ? broadcast() : sse('office', control.getOffice())) });
const chatter = makeChatter({ cfg: hubCfg.chatter || {}, log, emit: (c) => sse('chatter', c),
  workers: () => live().workers.map((w) => ({ id: w.id, name: personas.subagents?.[w.role]?.title || personas.agents[w.agent]?.title || w.agent, state: w.state, tool: w.tool, project: w.project,
    detail: w.detail, since: w.since, helpers: w.subagents.filter((s) => s.state === 'working').map((s) => personas.subagents?.[s.type]?.title || s.type || 'a helper') })) });
const now = () => Date.now();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// ---------- ingest ----------
db.exec(`CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT)`);
const q = {
  // A main session started as one of your own agents (--agent, or "agent" in settings) is shown by that agent's name.
  roleSet: db.prepare(`INSERT INTO kv VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`),
  roleGet: db.prepare(`SELECT value FROM kv WHERE key = ?`),
  machine: db.prepare(`INSERT INTO machines (id, os, last_seen) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET os = coalesce(excluded.os, os), last_seen = excluded.last_seen`),
  session: db.prepare(`INSERT INTO sessions (id, agent, machine, project_id, cwd, title, started_at, last_at, model)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      project_id = coalesce(excluded.project_id, project_id), cwd = coalesce(excluded.cwd, cwd),
      title = coalesce(title, excluded.title), model = coalesce(excluded.model, model),
      started_at = min(started_at, excluded.started_at), last_at = max(last_at, excluded.last_at)`),
  project: db.prepare(`INSERT INTO projects (id, machine, path, name) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`),
  // Claude Code writes one transcript line per content block, each repeating the message's usage, and the
  // last one has the final output count, so keep the largest value seen for each field.
  usage: db.prepare(`INSERT INTO usage_events
    (id, session_id, agent, machine, project_id, model, ts, subagent_type, input, output, cache_read, cache_write_5m, cache_write_1h, other, cost)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET input = max(input, excluded.input), output = max(output, excluded.output),
      cache_read = max(cache_read, excluded.cache_read), cache_write_5m = max(cache_write_5m, excluded.cache_write_5m),
      cache_write_1h = max(cache_write_1h, excluded.cache_write_1h), other = max(other, excluded.other),
      cost = CASE WHEN excluded.cost IS NULL THEN cost ELSE max(coalesce(cost, 0), excluded.cost) END`),
  activity: db.prepare(`INSERT INTO activity (ts, session_id, kind, project_id, agent) VALUES (?, ?, ?, ?, ?)`),
  liveGet: db.prepare(`SELECT state FROM live_state WHERE session_id = ?`),
  sessionInfo: db.prepare(`SELECT coalesce(p.name, '') AS project FROM sessions s LEFT JOIN projects p ON p.id = s.project_id WHERE s.id = ?`),
  live: db.prepare(`INSERT INTO live_state (session_id, state, detail, tool, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET state = excluded.state, detail = excluded.detail, tool = excluded.tool, updated_at = excluded.updated_at`),
  subStart: db.prepare(`INSERT INTO subagents (agent_id, session_id, type, state, started_at, updated_at) VALUES (?, ?, ?, 'working', ?, ?)
    ON CONFLICT(agent_id) DO UPDATE SET type = coalesce(excluded.type, type), updated_at = excluded.updated_at`),
  subTool: db.prepare(`UPDATE subagents SET tool = ?, state = 'working', updated_at = ? WHERE agent_id = ?`),
  subStop: db.prepare(`UPDATE subagents SET state = 'done', ended_at = ?, updated_at = ? WHERE agent_id = ?`),
  sessionEnd: db.prepare(`UPDATE sessions SET ended_at = ? WHERE id = ?`),
  // A session that fires SessionEnd can still be running (resume, compaction, a window reopened): any later hook event brings it back.
  reopen: db.prepare(`UPDATE sessions SET ended_at = NULL WHERE id = ? AND ended_at IS NOT NULL`),
  snapshot: db.prepare(`INSERT INTO projects (id, machine, path, name, branch, dirty, ahead, todos, last_commit_at, last_commit_msg, snapshot_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET branch = excluded.branch, dirty = excluded.dirty, ahead = excluded.ahead, todos = excluded.todos,
      last_commit_at = excluded.last_commit_at, last_commit_msg = excluded.last_commit_msg, snapshot_at = excluded.snapshot_at`),
  agentDef: db.prepare(`INSERT INTO agent_defs (name, machine, description, color, shirt, hair, accessory, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET machine = excluded.machine, description = excluded.description, color = excluded.color,
      shirt = excluded.shirt, hair = excluded.hair, accessory = excluded.accessory, updated_at = excluded.updated_at`),
};

function touchSession(s, machine) {
  const pid = s.cwd ? projectId(machine, s.cwd) : null;
  if (pid) q.project.run(pid, machine, s.cwd, s.project_name || projectName(s.cwd));
  const ts = s.ts || now();
  q.session.run(s.id, s.agent || 'claude-code', machine, pid, s.cwd || null, s.title || null, ts, ts, s.model || null);
  return pid;
}

function ingestUsage({ machine, events = [] }) {
  db.exec('BEGIN');
  try {
    for (const e of events) {
      const pid = touchSession({ id: e.session_id, agent: e.agent, cwd: e.cwd, project_name: e.project_name, title: e.title, ts: e.ts, model: e.model }, machine);
      const u = { input: e.input, output: e.output, cacheRead: e.cache_read, cacheWrite5m: e.cache_write_5m, cacheWrite1h: e.cache_write_1h };
      q.usage.run(e.id, e.session_id, e.agent || 'claude-code', machine, pid, e.model || null, e.ts, e.subagent_type || null,
        e.input || 0, e.output || 0, e.cache_read || 0, e.cache_write_5m || 0, e.cache_write_1h || 0, e.other || 0,
        costOf(e.model, u) ?? (Number.isFinite(e.cost_usd) ? e.cost_usd : null)); // our price table first, else the agent's own estimate
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
}

// Turn a Claude Code hook event (or a collector "Activity" event) into office state.
function ingestHook({ machine, event: h }) {
  const sid = h.session_id;
  if (!sid) return;
  const ts = h.ts || now();
  const agent = h.agent || 'claude-code';
  const pid = touchSession({ id: sid, agent, cwd: h.cwd, project_name: h.project_name, title: h.title, ts }, machine);
  const ev = h.hook_event_name;
  if (ev !== 'SessionEnd') q.reopen.run(sid);
  const inSub = Boolean(h.agent_id);
  if (!inSub && h.agent_type) q.roleSet.run(`role:${sid}`, String(h.agent_type));
  const setLive = (state, detail = null, tool = null) => {
    const before = q.liveGet.get(sid)?.state || null;
    q.live.run(sid, state, detail, tool, ts);
    if (before !== state && now() - ts < 2 * MIN) { // old events sent late from a queue make no alert
      try { alerts.onState({ sessionId: sid, before, after: state, project: q.sessionInfo.get(sid)?.project || h.project_name, machine, tool, agent }); }
      catch (err) { log('alert failed:', err.message); }
    }
  };

  // Only an idle (or unknown) session flips to working: a subagent event must not wipe the tool name or hide a permission wait.
  const wake = () => { const st = q.liveGet.get(sid)?.state; if (!st || st === 'idle') setLive('working', 'thinking'); };

  switch (ev) {
    case 'SessionStart': setLive('idle', h.source || 'started'); break;
    case 'UserPromptSubmit': setLive('working', 'thinking'); q.activity.run(ts, sid, 'prompt', pid, agent); break;
    case 'PreToolUse':
      if (inSub) { q.subStart.run(h.agent_id, sid, h.agent_type || null, ts, ts); q.subTool.run(h.tool_name || null, ts, h.agent_id); }
      else setLive('working', 'using a tool', h.tool_name || null);
      q.activity.run(ts, sid, 'tool', pid, agent);
      break;
    case 'PostToolUse': if (!inSub) setLive('working', 'thinking'); break;
    case 'PermissionRequest': setLive('waiting', 'needs your permission', h.tool_name || null); break;
    case 'Notification':
      if (h.notification_type === 'idle_prompt') setLive('idle', 'waiting for your next message');
      else if (h.notification_type === 'permission_prompt' || /permission/i.test(h.message || '')) setLive('waiting', 'needs your permission');
      break;
    case 'Stop': setLive('idle', 'finished a turn'); break;
    case 'SubagentStart':
      if (h.agent_type) q.subStart.run(h.agent_id, sid, h.agent_type, ts, ts); // empty type = Claude Code's own internal helper
      wake(); // a subagent means the main session is busy, even with no prompt or tool event
      break;
    case 'SubagentStop':
      if (h.agent_id) q.subStop.run(ts, ts, h.agent_id);
      wake(); // main session is still running after the subagent returns
      break;
    case 'SessionEnd': setLive('ended', h.reason || 'ended'); q.sessionEnd.run(ts, sid); break;
    case 'Activity': setLive(h.state || 'working', h.detail || null, h.tool || null); break; // from collectors for agents without hooks
    default: break;
  }
  broadcast();
}

function ingestProjects({ machine, snapshots = [] }) {
  for (const s of snapshots) {
    q.snapshot.run(projectId(machine, s.path), machine, s.path, projectName(s.path), s.branch || null, s.dirty || 0,
      s.ahead || 0, s.todos || 0, s.last_commit_at || null, s.last_commit_msg || null, now());
  }
}

function ingestAgents({ machine, agents = [] }) {
  for (const a of agents) q.agentDef.run(a.name, machine, a.description || null, a.color || null, a.shirt || null, a.hair || null, a.accessory || null, now());
}

// ---------- read side ----------
const PERIODS = {
  '1d': { span: DAY, step: HOUR, label: (d) => `${d.getHours()}h` },
  '3d': { span: 3 * DAY, step: 6 * HOUR, label: (d) => `${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getDay()]} ${d.getHours()}h` },
  '7d': { span: 7 * DAY, step: DAY, label: (d) => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getDay()] },
  '1m': { span: 30 * DAY, step: DAY, label: (d) => `${d.getDate()}` },
  '1y': { span: 365 * DAY, step: null, label: (d) => ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()] },
};

function startOf(period, t) {
  const d = new Date(t);
  if (period === '1y') { d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() - 11); return d.getTime(); }
  if (period === '1d') { d.setMinutes(0, 0, 0); return d.getTime() - 23 * HOUR; }
  if (period === '3d') { d.setMinutes(0, 0, 0); d.setHours(d.getHours() - (d.getHours() % 6)); return d.getTime() - 11 * 6 * HOUR; }
  d.setHours(0, 0, 0, 0);
  return d.getTime() - (PERIODS[period].span / DAY - 1) * DAY;
}

function buckets(period, since, t) {
  const out = [];
  if (period === '1y') {
    const d = new Date(since);
    while (d.getTime() <= t) { const s = d.getTime(); d.setMonth(d.getMonth() + 1); out.push({ start: s, end: d.getTime() }); }
  } else {
    const step = PERIODS[period].step;
    for (let s = since; s <= t; s += step) out.push({ start: s, end: s + step });
  }
  return out.map((b) => ({ ...b, label: PERIODS[period].label(new Date(b.start)), tokens: 0, cost: 0 }));
}

const tok = (r) => (r.input || 0) + (r.output || 0) + (r.cache_read || 0) + (r.cache_write_5m || 0) + (r.cache_write_1h || 0) + (r.other || 0);

function summary(period = '7d') {
  if (!PERIODS[period]) period = '7d';
  const t = now();
  const since = startOf(period, t);
  const rows = db.prepare(`SELECT u.*, coalesce(p.name, 'no project') AS project FROM usage_events u
    LEFT JOIN projects p ON p.id = u.project_id WHERE u.ts >= ?`).all(since);
  const bs = buckets(period, since, t);
  const byProject = new Map(), byAgent = new Map(), byModel = new Map(), hours = new Set(), sessions = new Set();
  let tokens = 0, cost = 0, costKnown = true, out = 0, cached = 0;
  for (const r of rows) {
    const n = tok(r);
    tokens += n; out += r.output || 0; cached += r.cache_read || 0;
    if (r.cost == null) costKnown = false; else cost += r.cost;
    const b = bs.findLast((x) => r.ts >= x.start);
    if (b) { b.tokens += n; b.cost += r.cost || 0; }
    hours.add(Math.floor(r.ts / HOUR)); sessions.add(r.session_id);
    for (const [map, key] of [[byProject, r.project], [byAgent, r.subagent_type ? `${r.agent} · ${r.subagent_type}` : r.agent], [byModel, r.model || 'unknown']]) {
      const v = map.get(key) || { name: key, tokens: 0, cost: 0, sessions: new Set() };
      v.tokens += n; v.cost += r.cost || 0; v.sessions.add(r.session_id); map.set(key, v);
    }
  }
  const prompts = db.prepare(`SELECT count(*) AS n FROM activity WHERE kind = 'prompt' AND ts >= ?`).get(since).n;
  const tools = db.prepare(`SELECT count(*) AS n FROM activity WHERE kind = 'tool' AND ts >= ?`).get(since).n;
  const subagentRuns = db.prepare(`SELECT count(*) AS n FROM subagents WHERE started_at >= ?`).get(since).n;
  const list = (m) => [...m.values()].map((v) => ({ name: v.name, tokens: v.tokens, cost: v.cost, sessions: v.sessions.size }))
    .sort((a, b) => b.tokens - a.tokens);
  const projects = list(byProject);
  const totals = { tokens, cost, costKnown, outputTokens: out, cachedTokens: cached, sessions: sessions.size, activeHours: hours.size,
    prompts, toolCalls: tools, subagentRuns, projects: projects.length };
  return { period, since, until: t, totals, buckets: bs.map(({ label, tokens, cost }) => ({ label, tokens, cost })),
    byProject: projects, byAgent: list(byAgent), byModel: list(byModel), recap: recap(period, totals, projects) };
}

function recap(period, t, projects) {
  const span = { '1d': 'today', '3d': 'over the last 3 days', '7d': 'this week', '1m': 'this month', '1y': 'this year' }[period];
  if (!t.tokens) return `Nothing recorded ${span} yet.`;
  const top = projects[0];
  const share = top ? Math.round((top.tokens / t.tokens) * 100) : 0;
  const parts = [`You ran ${t.sessions} session${t.sessions === 1 ? '' : 's'} across ${t.projects} project${t.projects === 1 ? '' : 's'} ${span}, active in ${t.activeHours} hour${t.activeHours === 1 ? '' : 's'}.`];
  if (top) parts.push(`Most of it (${share}%) went to ${top.name}.`);
  parts.push(`That's ${fmtTok(t.tokens)} tokens, about $${t.cost.toFixed(2)} at API prices${t.costKnown ? '' : ' (Hermes on non-Claude models shows tokens only)'}.`);
  if (t.subagentRuns) parts.push(`Subagents were called ${t.subagentRuns} time${t.subagentRuns === 1 ? '' : 's'}.`);
  return parts.join(' ');
}
const fmtTok = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : String(n));

// What the office should show right now.
function live() {
  const t = now();
  const rows = db.prepare(`SELECT s.id, s.agent, s.machine, s.title, s.model, s.last_at, s.ended_at, coalesce(p.name, '') AS project,
      l.state, l.detail, l.tool, l.updated_at,
      CASE WHEN s.agent = 'command-code' THEN (SELECT max(ts) FROM usage_events u WHERE u.session_id = s.id) END AS last_use
    FROM sessions s LEFT JOIN live_state l ON l.session_id = s.id LEFT JOIN projects p ON p.id = s.project_id
    WHERE s.ended_at IS NULL AND coalesce(l.updated_at, s.last_at) >= ? ORDER BY s.started_at`).all(t - 2 * HOUR);
  const subs = db.prepare(`SELECT * FROM subagents WHERE (state = 'working' AND updated_at >= ?) OR (state = 'done' AND ended_at >= ?)`)
    .all(t - 30 * MIN, t - 8_000);
  const today = db.prepare(`SELECT sum(input + output + cache_read + cache_write_5m + cache_write_1h + other) AS tokens, sum(cost) AS cost
    FROM usage_events WHERE ts >= ?`).get(new Date(new Date(t).setHours(0, 0, 0, 0)).getTime());
  const workers = rows.map((r) => {
    let state = r.state || (t - r.last_at < 2 * MIN ? 'working' : 'idle'); // no hooks yet: go by transcript activity
    const quiet = t - (r.updated_at || r.last_at);
    if (state === 'working' && quiet > 3 * MIN && r.agent !== 'claude-code') state = 'idle';      // collectors poll; hooks don't need this
    if (state === 'working' && quiet > 15 * MIN) state = 'idle';                                  // missed Stop hook
    if (state === 'ended') return null;
    // Command Code has no session-end signal: leave the office after 30 quiet minutes,
    // going by its last real message (older collectors stamped idle reports with the scan time).
    if (r.agent === 'command-code' && state === 'idle' && t - (r.last_use ?? r.updated_at ?? r.last_at) > 30 * MIN) return null;
    return { id: r.id, agent: r.agent, role: q.roleGet.get(`role:${r.id}`)?.value || null, machine: r.machine, project: r.project, title: r.title, model: r.model, state,
      detail: r.detail, tool: r.tool, since: r.updated_at || r.last_at,
      subagents: subs.filter((s) => s.session_id === r.id).map((s) => ({ id: s.agent_id, type: s.type, state: s.state, tool: s.tool })) };
  }).filter(Boolean);
  const machines = db.prepare(`SELECT * FROM machines`).all().map((m) => ({ ...m, online: t - m.last_seen < 3 * MIN }));
  return { at: t, workers, machines, today: { tokens: today.tokens || 0, cost: today.cost || 0 }, asks: control.count(), chatter: chatter.status() };
}

function projectsView() {
  const t = now();
  return db.prepare(`SELECT p.*, max(s.last_at) AS last_activity, count(s.id) AS session_count,
      (SELECT sum(cost) FROM usage_events u WHERE u.project_id = p.id) AS cost,
      (SELECT sum(input + output + cache_read + cache_write_5m + cache_write_1h + other) FROM usage_events u WHERE u.project_id = p.id) AS tokens
    FROM projects p LEFT JOIN sessions s ON s.project_id = p.id GROUP BY p.id`).all().map((p) => {
    const last = Math.max(p.last_activity || 0, p.last_commit_at || 0);
    const days = last ? Math.floor((t - last) / DAY) : null;
    let status = 'clean', reason = 'nothing left uncommitted';
    if (last && t - last < DAY) { status = 'active'; reason = 'worked on in the last day'; }
    else if (p.dirty || p.ahead) {
      const what = [p.dirty ? `${p.dirty} uncommitted file${p.dirty === 1 ? '' : 's'}` : '', p.ahead ? `${p.ahead} commit${p.ahead === 1 ? '' : 's'} not pushed` : ''].filter(Boolean).join(', ');
      status = days != null && days >= 14 ? 'stale' : 'unfinished'; reason = what;
    }
    if (p.snapshot_at == null && status === 'clean') { status = 'unknown'; reason = 'no git snapshot yet'; }
    return { ...p, status, reason, days_quiet: days };
  }).sort((a, b) => (b.last_activity || 0) - (a.last_activity || 0));
}

function personasView() {
  const defs = db.prepare(`SELECT * FROM agent_defs`).all();
  const subagents = { ...personas.subagents };
  for (const d of defs) {
    const base = subagents[d.name] || subagents._default;
    subagents[d.name] = { ...base, title: base === subagents._default ? d.name : base.title,
      shirt: d.shirt || d.color || base.shirt, hair: d.hair || base.hair, accessory: d.accessory || base.accessory, description: d.description };
  }
  return { colors: personas.colors, agents: personas.agents, subagents };
}

// ---------- live updates (Server-Sent Events) ----------
const clients = new Set();
let pending = null;
function broadcast() {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    const data = `event: live\ndata: ${JSON.stringify(live())}\n\n`;
    for (const res of clients) res.write(data);
  }, 250);
}
function sse(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
setInterval(broadcast, 20_000); // so idle timeouts show without new events
if (nightly.ready) log(`Telegram recap on: daily at ${nightly.at} ${nightly.tz}`);
setInterval(() => nightly.tick().catch(() => {}), 60_000);
setTimeout(() => nightly.tick().catch(() => {}), 5_000);

// ---------- http ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body)); };

async function readBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 20e6) throw new Error('too big'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const INGEST = { usage: ingestUsage, hook: ingestHook, projects: ingestProjects, agents: ingestAgents };

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'POST' && url.pathname.startsWith('/ingest/')) {
      if (TOKEN && req.headers['x-agent-office-token'] !== TOKEN) return send(res, 401, { error: 'bad token' });
      const body = await readBody(req);
      if (url.pathname === '/ingest/permission') { // held open until you answer on the dashboard, or the wait runs out
        if (!body.machine) return send(res, 400, { error: 'machine required' });
        const ac = new AbortController();
        res.on('close', () => { if (!res.writableEnded) ac.abort(); });
        const project = body.request?.cwd ? projectName(body.request.cwd) : '';
        const out = await control.ask({ machine: body.machine, request: { ...body.request, project } }, ac.signal);
        return send(res, 200, out);
      }
      if (!body.machine) return send(res, 400, { error: 'machine required' });
      q.machine.run(body.machine, body.os || null, now());
      const kind = url.pathname.slice(8);
      if (kind === 'batch') { for (const item of body.items || []) INGEST[item.kind]?.({ machine: body.machine, ...item.body }); }
      else if (INGEST[kind]) INGEST[kind](body);
      else if (kind !== 'heartbeat') return send(res, 404, { error: 'unknown' });
      broadcast();
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/summary') return send(res, 200, summary(url.searchParams.get('period') || '7d'));
    if (url.pathname === '/api/live') return send(res, 200, live());
    if (url.pathname === '/api/projects') return send(res, 200, projectsView());
    if (url.pathname === '/api/personas') return send(res, 200, personasView());
    if (url.pathname === '/api/control') {
      return send(res, 200, { canControl: control.canRead(req), approvals: control.enabled, waitSeconds: control.waitMs / 1000, watching: control.watching(), chatter: chatter.status() });
    }
    if (url.pathname === '/api/ask' && req.method === 'POST') { // click a worker on the dashboard and ask it something
      if (!control.canRead(req)) return send(res, 403, { error: control.why(req) });
      const { worker, question } = await readBody(req);
      const q = String(question || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!worker || !q) return send(res, 400, { error: 'pick a worker and type a question' });
      try {
        const text = await chatter.ask(String(worker), q);
        sse('chatter', { worker: String(worker), text, at: now() });
        return send(res, 200, { text });
      } catch (err) { return send(res, 503, { error: err.message }); }
    }
    if (url.pathname === '/api/office') {
      if (req.method === 'PUT') {
        if (!control.canWrite(req)) return send(res, 403, { error: control.why(req) });
        return send(res, 200, { settings: control.saveOffice(await readBody(req)) });
      }
      return send(res, 200, { settings: control.getOffice(), canEdit: control.canRead(req) });
    }
    if (url.pathname === '/api/permissions') {
      if (!control.canRead(req)) return send(res, 403, { error: control.why(req), count: control.count() });
      control.watch(url.searchParams.get('watch'));
      return send(res, 200, { asks: control.list(), waitSeconds: control.waitMs / 1000 });
    }
    const m = url.pathname.match(/^\/api\/permissions\/([A-Za-z0-9-]{1,60})$/);
    if (m && req.method === 'POST') {
      if (!control.canWrite(req)) return send(res, 403, { error: control.why(req) });
      const { behavior } = await readBody(req);
      if (behavior !== 'allow' && behavior !== 'deny') return send(res, 400, { error: 'behavior must be allow or deny' });
      return send(res, control.answer(m[1], behavior) ? 200 : 404, { ok: true });
    }
    if (url.pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`event: live\ndata: ${JSON.stringify(live())}\n\n`);
      clients.add(res); req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'GET') {
      const rel = normalize(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^([/\\])+/, '');
      const file = join(ROOT, 'dashboard', rel);
      if (!file.startsWith(join(ROOT, 'dashboard')) || !existsSync(file)) return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, readFileSync(file), MIME[extname(file)] || 'application/octet-stream');
    }
    send(res, 405, { error: 'method' });
  } catch (err) {
    log('error', req.method, url.pathname, err.message);
    send(res, 500, { error: err.message });
  }
});

server.listen(PORT, HOST, () => log(`listening on http://${HOST}:${PORT}  (db: ${DB_FILE}${TOKEN ? ', token on' : ''})`));
