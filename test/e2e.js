// End-to-end check with made-up sessions: fake Claude Code transcripts (with a subagent), a fake
// Hermes database, a git repo, real hook calls through hooks/send.js, then the hub's API.
// Run: node test/e2e.js   (uses ports 7790/7791 and a temp folder; touches nothing of yours)
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'agent-office-test-'));
const HUB = 'http://127.0.0.1:7790';
const now = Date.now();
const iso = (msAgo) => new Date(now - msAgo).toISOString();

// --- a project folder with git ---
const proj = join(tmp, 'code', 'agent-office-demo');
mkdirSync(proj, { recursive: true });
const g = (...a) => execFileSync('git', ['-C', proj, ...a], { stdio: 'pipe' });
g('init', '-q'); g('config', 'user.email', 't@example.invalid'); g('config', 'user.name', 'Test');
writeFileSync(join(proj, 'a.js'), '// TODO: finish\n'); g('add', '.'); g('commit', '-qm', 'first commit');
writeFileSync(join(proj, 'b.js'), 'x\n'); // uncommitted

// --- Claude Code transcripts ---
const claude = join(tmp, '.claude');
const pdir = join(claude, 'projects', '-code-agent-office-demo');
mkdirSync(join(pdir, 'sess-1', 'subagents'), { recursive: true });
const line = (o) => JSON.stringify(o) + '\n';
const usage = (i, o, cr, cw) => ({ input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: cw, cache_creation: { ephemeral_5m_input_tokens: cw, ephemeral_1h_input_tokens: 0 } });
writeFileSync(join(pdir, 'sess-1.jsonl'),
  line({ type: 'user', sessionId: 'sess-1', cwd: proj, timestamp: iso(3 * 3600e3), message: { role: 'user', content: 'Build the hub for agent office' } }) +
  line({ type: 'assistant', sessionId: 'sess-1', cwd: proj, timestamp: iso(3 * 3600e3 - 5e3), requestId: 'r1', message: { id: 'm1', model: 'claude-opus-5-5', usage: usage(1000, 10, 50000, 2000) } }) +
  // same message again with the final output count (Claude Code writes one line per content block)
  line({ type: 'assistant', sessionId: 'sess-1', cwd: proj, timestamp: iso(3 * 3600e3 - 4e3), requestId: 'r1', message: { id: 'm1', model: 'claude-opus-5-5', usage: usage(1000, 800, 50000, 2000) } }) +
  line({ type: 'assistant', sessionId: 'sess-1', cwd: proj, timestamp: iso(2 * 86400e3), requestId: 'r0', message: { id: 'm0', model: 'claude-sonnet-5-5', usage: usage(500, 300, 0, 0) } }));
writeFileSync(join(pdir, 'sess-1', 'subagents', 'agent-abc.jsonl'),
  line({ type: 'assistant', sessionId: 'sess-1', cwd: proj, isSidechain: true, timestamp: iso(60e3), requestId: 'r9', message: { id: 'm9', model: 'claude-haiku-5-5', usage: usage(4000, 600, 0, 0) } }));
writeFileSync(join(pdir, 'sess-1', 'subagents', 'agent-abc.meta.json'), JSON.stringify({ agentType: 'Explore' }));
mkdirSync(join(claude, 'agents'), { recursive: true });
writeFileSync(join(claude, 'agents', 'code-reviewer.md'), '---\nname: code-reviewer\ndescription: Reviews code\ncolor: red\noffice-accessory: crown\n---\nYou review code.\n');

// --- Hermes state.db (a guess at its layout; the reader adapts to what it finds) ---
const hermes = join(tmp, '.hermes');
mkdirSync(hermes, { recursive: true });
const hdb = new DatabaseSync(join(hermes, 'state.db'));
hdb.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, platform TEXT, model TEXT);
  CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, timestamp REAL, token_count INTEGER);`);
hdb.prepare(`INSERT INTO sessions VALUES ('tg-1', 'Morning news', 'telegram', 'qwen3-8b')`).run();
hdb.prepare(`INSERT INTO messages (session_id, role, content, timestamp, token_count) VALUES ('tg-1', 'assistant', 'hi', ?, 1234)`).run((now - 30e3) / 1000);
hdb.close();

// --- Command Code transcripts (layout from its docs and package 1.96.1) ---
const cmdc = join(tmp, '.commandcode');
const cdir = join(cmdc, 'projects', 'code-agent-office-demo');
mkdirSync(cdir, { recursive: true });
writeFileSync(join(cdir, 'cc-sess.jsonl'),
  line({ type: 'session', version: 3, id: 'cc-sess', timestamp: iso(600e3), cwd: proj }) +
  line({ type: 'message', id: 'e1', parentId: null, timestamp: iso(500e3), message: { role: 'user', content: 'SECRET CMDC PROMPT' } }) +
  line({ type: 'message', id: 'e2', parentId: 'e1', timestamp: iso(400e3), model: 'claude-sonnet-5-5', message: { role: 'assistant', content: [] },
    usage: { inputTokens: 300, outputTokens: 200, cacheReadTokens: 1000, cacheWriteTokens: 100, costUsd: 999 } }) +
  line({ type: 'model_change', id: 'e3', parentId: 'e2', timestamp: iso(30e3), model: 'some-oss-model' }) +
  line({ type: 'message', id: 'e4', parentId: 'e3', timestamp: iso(20e3), model: 'some-oss-model', message: { role: 'assistant', content: [] },
    usage: { inputTokens: 50, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.0123 } }));
// An old run in another folder, quiet for 3 hours: it must stay out of the office.
const oldDir = join(cmdc, 'projects', 'cc-shim-old');
mkdirSync(oldDir, { recursive: true });
writeFileSync(join(oldDir, 'cc-old.jsonl'),
  line({ type: 'session', version: 3, id: 'cc-old', timestamp: iso(3 * 3600e3), cwd: join(tmp, 'cc_shim_old') }) +
  line({ type: 'message', id: 'o1', parentId: null, timestamp: iso(3 * 3600e3), message: { role: 'user', content: 'x' } }) +
  line({ type: 'message', id: 'o2', parentId: 'o1', timestamp: iso(3 * 3600e3 - 1000), model: 'some-oss-model', message: { role: 'assistant', content: [] },
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } }));
writeFileSync(join(cdir, 'cc-sess.meta.json'), JSON.stringify({ title: 'Fix the login page' }));
writeFileSync(join(cdir, 'cc-sess.prompts.jsonl'), line({ type: 'message', id: 'p1', usage: { inputTokens: 1e9 } })); // not a transcript

// --- hub settings: alerts go to a script that writes a file; Telegram goes to a fake server ---
const alertLog = join(tmp, 'alerts.log');
const alertScript = join(tmp, 'alert.mjs');
writeFileSync(alertScript, `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(alertLog)}, JSON.stringify({ t: process.env.AO_TITLE, b: process.env.AO_BODY }) + '\\n');`);
const tgSeen = [];
const { createServer } = await import('node:http');
const tg = createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { tgSeen.push({ url: req.url, body: JSON.parse(b || '{}') }); res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true,"result":{}}'); }); });
await new Promise((r) => tg.listen(7792, '127.0.0.1', r));
writeFileSync(join(tmp, 'hub.json'), JSON.stringify({
  alerts: { command: process.execPath, args: [alertScript] },
  telegram: { botToken: 'TEST-TOKEN', chatId: '42', recapTime: '00:00', timeZone: 'Asia/Shanghai', apiBase: 'http://127.0.0.1:7792' },
  chatter: { url: 'http://127.0.0.1:7793/v1', everySeconds: 10 },
  webControl: { waitSeconds: 8 },
}));
// a stand-in for the local Extensa model (OpenAI-style server)
const modelAsked = [];
const fakeModel = createServer((req, res) => {
  if (req.url === '/v1/models') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"data":[{"id":"extensa-heretic-7b-q4"}]}');
  let b = ''; req.on('data', (c) => (b += c));
  req.on('end', () => { modelAsked.push(JSON.parse(b)); res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: '<think>plan</think>\nClaude Code: "Has anyone seen the stapler?"\nmore' } }] })); });
});
await new Promise((r) => fakeModel.listen(7793, '127.0.0.1', r));

// --- start hub and collector ---
const procs = [];
const start = (file, env) => {
  const p = spawn(process.execPath, ['--no-warnings', join(ROOT, file)], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => process.env.VERBOSE && process.stdout.write(d));
  p.stderr.on('data', (d) => process.stderr.write(d));
  procs.push(p); return p;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (path) => (await fetch(HUB + path)).json();
const cleanup = () => { procs.forEach((p) => p.kill()); tg?.close?.(); fakeModel?.close?.(); };
process.on('exit', cleanup);

start('hub/hub.js', { PORT: '7790', AGENT_OFFICE_HOME: join(tmp, 'hubhome'), AGENT_OFFICE_DB: join(tmp, 'hub.db'), AGENT_OFFICE_HUB_CONFIG: join(tmp, 'hub.json') });
await sleep(600);
start('collector/collector.js', { AGENT_OFFICE_HOME: join(tmp, '.agent-office'), AGENT_OFFICE_HUB: HUB, AGENT_OFFICE_MACHINE: 'MSI',
  CLAUDE_CONFIG_DIR: claude, HERMES_HOME: hermes, COMMANDCODE_HOME: cmdc });
writeFileSync(join(tmp, '.agent-office-cfg'), '');
await sleep(400);
mkdirSync(join(tmp, '.agent-office'), { recursive: true });

// collector's hook port is 7788 by default; give it a moment, then send hooks through the real script
await sleep(1500);
const hook = (o) => new Promise((resolve) => {
  const p = spawn(process.execPath, [join(ROOT, 'hooks', 'send.js')], { env: { ...process.env, AGENT_OFFICE_COLLECTOR: 'http://127.0.0.1:7788/hook' } });
  p.on('exit', resolve); p.stdin.end(JSON.stringify({ session_id: 'sess-1', cwd: proj, transcript_path: 'x', prompt: 'SECRET PROMPT', ...o }));
});
await hook({ hook_event_name: 'SessionStart', source: 'startup' });
await hook({ hook_event_name: 'UserPromptSubmit' });
await hook({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/secret' } });
await hook({ hook_event_name: 'SubagentStart', agent_id: 'abc', agent_type: 'Explore' });
await hook({ hook_event_name: 'SubagentStart', agent_id: 'def', agent_type: 'code-reviewer' });
await hook({ hook_event_name: 'PreToolUse', tool_name: 'Grep', agent_id: 'abc', agent_type: 'Explore' });
await hook({ hook_event_name: 'SubagentStart', agent_id: 'int', agent_type: '' }); // internal helper: ignored
await hook({ session_id: 'sess-2', hook_event_name: 'PermissionRequest', tool_name: 'Bash' });
await hook({ session_id: 'sess-2', hook_event_name: 'Notification', notification_type: 'permission_prompt' }); // same wait, no second alert
await sleep(2500);

// --- checks ---
const live = await get('/api/live');
const s1 = live.workers.find((w) => w.id === 'sess-1');
const s2 = live.workers.find((w) => w.id === 'sess-2');
const her = live.workers.find((w) => w.agent === 'hermes');
assert.equal(s1?.state, 'working', 'session 1 should be working');
assert.equal(s1.tool, 'Edit');
assert.equal(s1.project, 'agent-office-demo');
assert.deepEqual(s1.subagents.map((s) => s.type).sort(), ['Explore', 'code-reviewer']);
assert.equal(s1.subagents.find((s) => s.type === 'Explore').tool, 'Grep');
assert.equal(s2?.state, 'waiting', 'session 2 should be waiting on permission');
assert.equal(her?.state, 'working', 'hermes replied 30s ago');
assert.equal(her.project, 'hermes (telegram)');
const cc = live.workers.find((w) => w.agent === 'command-code');
assert.equal(live.workers.filter((w) => w.agent === 'command-code').length, 1, 'an old Command Code run stays out of the office');
// Rows an older collector already sent (idle, stamped with the scan time) leave once the hub is updated.
await fetch(HUB + '/ingest/hook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ machine: 'MSI',
  event: { hook_event_name: 'Activity', agent: 'command-code', session_id: 'cmdc:cc-old', state: 'idle', detail: 'waiting for your next message', ts: Date.now() } }) });
await sleep(1200);
{
  const again = await get('/api/live');
  assert.ok(!again.workers.some((w) => w.id === 'cmdc:cc-old'), 'stale Command Code row hidden by the hub: ' + JSON.stringify(again.workers.filter((w) => w.id === 'cmdc:cc-old')));
}
assert.equal(cc?.state, 'working', 'command code replied 20s ago');
assert.equal(cc.title, 'Fix the login page');
assert.equal(cc.project, 'agent-office-demo');

// one alert for the one permission wait, naming the project and the tool
const { readFileSync, existsSync } = await import('node:fs');
const alertsSent = existsSync(alertLog) ? readFileSync(alertLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
assert.equal(alertsSent.length, 1, `one alert expected, got ${JSON.stringify(alertsSent)}`);
assert.equal(alertsSent[0].t, 'Claude Code needs your OK');
assert.match(alertsSent[0].b, /waiting to use Bash/);

const sum = await get('/api/summary?period=7d');
const cmdcTok = (300 + 200 + 1000 + 100) + (50 + 50);
const expectTok = (1000 + 800 + 50000 + 2000) + (500 + 300) + (4000 + 600) + 1234 + cmdcTok;
assert.equal(sum.totals.tokens, expectTok, 'tokens add up, with the repeated line counted once at its final value');
const cmdcCost = (300 * 2 + 200 * 10 + 1000 * 0.1 + 100 * 2.5) / 1e6 + 0.0123; // our price for Claude models, Command Code's own estimate otherwise
const expectCost = (1000 * 4 + 800 * 20 + 50000 * 0.2 + 2000 * 5) / 1e6 + (500 * 2 + 300 * 10) / 1e6 + (4000 * 0.1 + 600 * 0.5) / 1e6 + cmdcCost;
assert.ok(Math.abs(sum.totals.cost - expectCost) < 1e-9, `cost ${sum.totals.cost} vs ${expectCost}`);
assert.equal(sum.totals.costKnown, false, 'hermes on a non-Claude model has no price');
assert.ok(sum.byAgent.some((a) => a.name === 'claude-code · Explore'), 'subagent usage is split out');
assert.equal(sum.totals.subagentRuns, 2);
const day = await get('/api/summary?period=1d');
assert.equal(day.totals.tokens, expectTok - 800, 'the 2-day-old reply is outside the last 24 hours');
for (const p of ['3d', '1m', '1y']) assert.ok((await get(`/api/summary?period=${p}`)).buckets.length > 0);

const personas = await get('/api/personas');
assert.equal(personas.subagents['code-reviewer'].accessory, 'crown', 'office-accessory in the agent file wins');

const projects = await get('/api/projects');
const demo = projects.find((p) => p.name === 'agent-office-demo');
assert.equal(demo.dirty, 1); assert.equal(demo.todos, 1); assert.equal(demo.status, 'active');

// hook data must not carry prompts or tool inputs
const { DatabaseSync: D } = await import('node:sqlite');
const db = new D(join(tmp, 'hub.db'), { readOnly: true });
const dump = JSON.stringify(db.prepare('SELECT * FROM live_state').all()) + JSON.stringify(db.prepare('SELECT * FROM activity').all());
assert.ok(!dump.includes('SECRET') && !dump.includes('/secret'), 'no prompt or tool input stored');
assert.ok(!JSON.stringify(db.prepare('SELECT * FROM sessions').all()).includes('SECRET CMDC'), 'command code prompt not stored');
assert.ok(sum.byAgent.some((a) => a.name === 'command-code' && a.tokens === cmdcTok), 'command code tokens counted, side files skipped');

// the nightly recap went to Telegram (recap time 00:00, so the hub sends it within seconds of starting)
for (let i = 0; i < 40 && !tgSeen.length; i++) await sleep(250);
assert.equal(tgSeen.length, 1, 'recap sent once');
assert.equal(tgSeen[0].url, '/botTEST-TOKEN/sendMessage');
assert.equal(tgSeen[0].body.chat_id, '42');
assert.match(tgSeen[0].body.text, /Agent Office recap/);
const { dayReport, recapText } = await import('../hub/recap.js');
const lastHour = recapText(dayReport(db, now - 3600e3, Date.now() + 1), { dateLabel: 'today' });
assert.match(lastHour, /Command Code \$0\.02/, lastHour);
assert.match(lastHour, /agent-office-demo/);
assert.ok(!lastHour.includes('Fix the login page'), 'session titles stay out unless includeTitles is on');
assert.match(recapText(dayReport(db, now - 3600e3, Date.now() + 1), { dateLabel: 'today', includeTitles: true }), /Fix the login page/);

// Stop -> coffee, SubagentStop -> helper leaves, SessionEnd -> gone
await hook({ hook_event_name: 'SubagentStop', agent_id: 'abc', agent_type: 'Explore' });
await hook({ hook_event_name: 'Stop' });
await sleep(1200);
const after = await get('/api/live');
const s1b = after.workers.find((w) => w.id === 'sess-1');
assert.equal(s1b.state, 'idle');
assert.equal(s1b.subagents.find((s) => s.id === 'abc').state, 'done');
await hook({ hook_event_name: 'SessionEnd', reason: 'exit' });
await sleep(1200);
assert.ok(!(await get('/api/live')).workers.some((w) => w.id === 'sess-1'), 'ended session leaves the office');

const page = await fetch(HUB + '/');
assert.equal(page.status, 200);
for (const f of ['office.js', 'decor.js', 'app.js', 'styles.css']) assert.equal((await fetch(`${HUB}/${f}`)).status, 200, f);

// --- office look: saved on the hub, only from the dashboard's own page ---
const { request: httpReq } = await import('node:http');
const raw = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = httpReq(HUB + path, { method, headers }, (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode, body: b })); });
  r.on('error', reject); r.end(body);
});
const json = { 'content-type': 'application/json' };
let put = await raw('/api/office', { method: 'PUT', headers: { ...json, origin: HUB }, body: JSON.stringify({ theme: 'retro', pos: { 'MSI|arcade': { x: 10, y: 300 } }, looks: { 'claude-code': { shirt: '#ff0000' } }, junk: 1 }) });
assert.equal(put.status, 200, put.body);
const office = (await get('/api/office')).settings;
assert.equal(office.theme, 'retro'); assert.deepEqual(office.pos['MSI|arcade'], { x: 10, y: 300 }); assert.ok(!('junk' in office));
assert.equal((await raw('/api/office', { method: 'PUT', headers: json, body: '{}' })).status, 403, 'no Origin');
assert.equal((await raw('/api/office', { method: 'PUT', headers: { ...json, origin: 'http://evil.example' }, body: '{}' })).status, 403, 'another site');
assert.equal((await raw('/api/office', { method: 'PUT', headers: { ...json, host: 'evil.example:7790', origin: 'http://evil.example:7790' }, body: '{}' })).status, 403, 'rebound name');
assert.equal((await get('/api/office')).settings.theme, 'retro', 'refused changes left it alone');

// --- answering Claude Code's permission question from the dashboard, through the real hook and collector ---
const approve = (input) => new Promise((resolve) => {
  const t0 = Date.now();
  const p = spawn(process.execPath, [join(ROOT, 'hooks', 'approve.js'), '--agent-office'], { env: { ...process.env, AGENT_OFFICE_COLLECTOR_PERMISSION: 'http://127.0.0.1:7788/permission' } });
  let out = ''; p.stdout.on('data', (d) => (out += d));
  p.on('exit', (code) => resolve({ code, out: out.trim(), ms: Date.now() - t0 }));
  p.stdin.end(JSON.stringify({ session_id: 'sess-9', cwd: proj, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Run the tests' }, permission_mode: 'default', ...input }));
});
let nobody = await approve({});
assert.equal(nobody.code, 0); assert.equal(nobody.out, '', 'with no dashboard open, the terminal asks as usual');
assert.ok(nobody.ms < 3000, `no wait when no dashboard is open (${nobody.ms} ms)`);
assert.equal((await get('/api/permissions?watch=dash-test-1')).asks.length, 0);
const answerNext = async (behavior) => {
  for (let i = 0; i < 40; i++) {
    const { asks } = await get('/api/permissions?watch=dash-test-1');
    if (asks.length) {
      assert.equal(asks[0].tool, 'Bash'); assert.equal(asks[0].project, 'agent-office-demo'); assert.equal(asks[0].machine, 'MSI');
      assert.equal(asks[0].preview, 'npm test\n# Run the tests');
      assert.equal((await get('/api/live')).asks, 1);
      assert.equal((await raw(`/api/permissions/${asks[0].id}`, { method: 'POST', headers: json, body: JSON.stringify({ behavior }) })).status, 403, 'answer needs the dashboard page');
      return raw(`/api/permissions/${asks[0].id}`, { method: 'POST', headers: { ...json, origin: HUB }, body: JSON.stringify({ behavior }) });
    }
    await sleep(100);
  }
  throw new Error('no ask arrived');
};
let [res1, ans1] = await Promise.all([approve({}), answerNext('allow')]);
assert.equal(ans1.status, 200);
assert.deepEqual(JSON.parse(res1.out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
[res1, ans1] = await Promise.all([approve({}), answerNext('deny')]);
assert.equal(JSON.parse(res1.out).hookSpecificOutput.decision.behavior, 'deny');
const timedOut = await approve({});
assert.equal(timedOut.out, '', 'no answer in time: back to the terminal');
assert.ok(timedOut.ms >= 7500 && timedOut.ms < 12000, `waited the configured 8 s (${timedOut.ms} ms)`);
assert.equal((await raw('/api/permissions/nope', { method: 'POST', headers: { ...json, origin: HUB }, body: '{"behavior":"allow"}' })).status, 404);

// --- office chatter from the local model ---
const control = await get('/api/control');
assert.deepEqual(control.chatter, { on: true, model: 'extensa-heretic-7b-q4' });
const heard = await new Promise((resolve, reject) => {
  const ac = new AbortController();
  const timer = setTimeout(() => { ac.abort(); reject(new Error('no chatter within 20 s')); }, 20000);
  fetch(HUB + '/api/stream', { signal: ac.signal }).then(async (r) => {
    const dec = new TextDecoder(); let buf = '';
    for await (const chunk of r.body) {
      buf += dec.decode(chunk);
      const m = buf.match(/event: chatter\ndata: (.*)\n/);
      if (m) { clearTimeout(timer); ac.abort(); resolve(JSON.parse(m[1])); return; }
    }
  }).catch(() => {});
});
assert.equal(heard.text, 'Has anyone seen the stapler?', 'thinking, name prefix, quotes and extra lines stripped');
const told = JSON.stringify(modelAsked[0]);
assert.equal(modelAsked[0].model, 'extensa-heretic-7b-q4');
assert.ok(!told.includes('SECRET') && !told.includes('/secret') && !told.includes('Fix the login page'), 'the model sees no prompts, files or titles');
console.log('All checks passed.', JSON.stringify({ tokens: sum.totals.tokens, cost: sum.totals.cost.toFixed(4), recap: sum.recap }));
if (process.env.KEEP) {
  // leave a busy office on screen: one coder with two helpers, one waiting, Hermes on the Pi
  await hook({ session_id: 'sess-3', hook_event_name: 'UserPromptSubmit' });
  await hook({ session_id: 'sess-3', hook_event_name: 'PreToolUse', tool_name: 'Task' });
  await hook({ session_id: 'sess-3', hook_event_name: 'SubagentStart', agent_id: 'x1', agent_type: 'Explore' });
  await hook({ session_id: 'sess-3', hook_event_name: 'SubagentStart', agent_id: 'x2', agent_type: 'code-reviewer' });
  await sleep(1000);
  console.log('Hub kept running at ' + HUB + ' (Ctrl+C to stop)'); } else { cleanup(); process.exit(0); }
