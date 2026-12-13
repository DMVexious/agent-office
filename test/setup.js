// Checks for the installer, the Windows toast text, the recap clock and the Command Code layout printer.
// Run: node test/setup.js   (uses a temp folder as home; touches nothing of yours)
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { zoned } from '../hub/recap.js';
import { toastXml, makeAlerts } from '../hub/alerts.js';
import { inspectCommandCode } from '../collector/command-code.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'agent-office-setup-'));

function install(home, ...args) {
  return execFileSync(process.execPath, ['--no-warnings', join(ROOT, 'setup', 'install.js'), ...args], {
    env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), AGENT_OFFICE_HOME: join(home, '.agent-office') },
    encoding: 'utf8',
  });
}
const settingsOf = (home) => JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'));

// 1. A year of history: raised from a short value, other settings kept, backup saved, hooks added.
const a = join(tmp, 'a');
mkdirSync(join(a, '.claude'), { recursive: true });
writeFileSync(join(a, '.claude', 'settings.json'), JSON.stringify({ cleanupPeriodDays: 10, model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }));
const dry = install(a, '--dry-run');
assert.match(dry, /cleanupPeriodDays 10 -> 365 days/);
assert.equal(settingsOf(a).cleanupPeriodDays, 10, 'dry run changes nothing');
install(a, '--machine', 'MSI');
let s = settingsOf(a);
assert.equal(s.cleanupPeriodDays, 365);
assert.equal(s.model, 'opus', 'other settings kept');
assert.equal(Object.keys(s.hooks).length, 9, 'nine hook events');
assert.ok(s.hooks.Stop.some((g) => g.hooks[0].command === 'echo mine'), 'your own hooks kept');
assert.ok(readdirSync(join(a, '.claude')).some((f) => f.startsWith('settings.json.before-agent-office-')), 'backup saved');
const hubCfg = JSON.parse(readFileSync(join(a, '.agent-office', 'hub.json'), 'utf8'));
assert.equal(hubCfg.telegram.botToken, '', 'hub.json starts with no token');
assert.equal(hubCfg.telegram.timeZone, 'Asia/Shanghai');
assert.ok(!('_help' in hubCfg));
assert.match(install(a), /already up to date/, 'running it again changes nothing');

// 2. --history-only touches nothing else; a longer period you set is kept.
const b = join(tmp, 'b');
install(b, '--history-only');
s = settingsOf(b);
assert.deepEqual(s, { cleanupPeriodDays: 365 });
assert.ok(!existsSync(join(b, '.agent-office')), 'no collector or hub files');
writeFileSync(join(b, '.claude', 'settings.json'), JSON.stringify({ cleanupPeriodDays: 400 }));
assert.match(install(b, '--history-only'), /kept your cleanupPeriodDays of 400/);
assert.equal(settingsOf(b).cleanupPeriodDays, 400);
assert.equal(settingsOf(a).cleanupPeriodDays, 365);
install(b, '--history-only', '--history-days', '730');
assert.equal(settingsOf(b).cleanupPeriodDays, 730);

// 3. Uninstall takes our hooks out and leaves the history setting.
install(a, '--uninstall');
s = settingsOf(a);
assert.equal(s.cleanupPeriodDays, 365);
assert.deepEqual(Object.keys(s.hooks), ['Stop']);

// 3b. --web-approvals adds one PermissionRequest hook that waits for the dashboard, and later runs keep it.
const w = join(tmp, 'w');
install(w, '--machine', 'MSI', '--web-approvals');
const approveGroups = () => (settingsOf(w).hooks.PermissionRequest || []).filter((g) => g.hooks.some((h) => /approve\.js/.test(h.command)));
assert.equal(approveGroups().length, 1, 'one approval hook');
assert.equal(approveGroups()[0].matcher, '*');
assert.equal(approveGroups()[0].hooks[0].timeout, 120);
assert.ok(settingsOf(w).hooks.PermissionRequest.some((g) => g.hooks.some((h) => /send\.js/.test(h.command))), 'the office hook is still there');
install(w);
assert.equal(approveGroups().length, 1, 'kept on a later run without the flag');
install(w, '--no-web-approvals');
assert.equal(approveGroups().length, 0, '--no-web-approvals takes it out');
install(w, '--web-approvals'); install(w, '--uninstall');
assert.ok(!settingsOf(w).hooks?.PermissionRequest, 'uninstall takes it out too');

// 3c. Who may change things from a browser: this machine, or another one with the control key, from the dashboard's own page.
{
  const { makeControl } = await import('../hub/control.js');
  const c = makeControl({ cfg: {}, dir: join(tmp, 'ctl') });
  const key = readFileSync(join(tmp, 'ctl', 'control-key'), 'utf8').trim();
  assert.ok(key.length >= 20, 'a long random key');
  const req = (ip, host, extra = {}) => ({ socket: { remoteAddress: ip }, headers: { host, ...extra } });
  assert.ok(c.canRead(req('127.0.0.1', 'localhost:7777')), 'this machine reads');
  assert.ok(!c.canWrite(req('127.0.0.1', 'localhost:7777')), 'no Origin, no change');
  assert.ok(c.canWrite(req('127.0.0.1', 'localhost:7777', { origin: 'http://localhost:7777' })), 'this machine changes from the dashboard');
  assert.ok(!c.canWrite(req('127.0.0.1', 'localhost:7777', { origin: 'http://evil.example' })), 'another site can\'t');
  assert.ok(!c.canRead(req('127.0.0.1', 'evil.example:7777')), 'a rebound name is refused');
  assert.ok(!c.canRead(req('100.64.0.9', 'msi.tail1234.ts.net:7777')), 'a phone without the key is refused');
  assert.ok(!c.canRead(req('100.64.0.9', 'msi.tail1234.ts.net:7777', { 'x-ao-key': key.slice(1) + 'x' })), 'wrong key refused');
  assert.ok(c.canWrite(req('100.64.0.9', 'msi.tail1234.ts.net:7777', { 'x-ao-key': key, origin: 'http://msi.tail1234.ts.net:7777' })), 'with the key it works over Tailscale');
  assert.ok(c.canRead(req('100.64.0.9', '100.64.0.5:7777', { 'x-ao-key': key })), 'by Tailscale IP too');
  // nobody watching: no wait at all
  const t0 = Date.now();
  assert.equal((await c.ask({ machine: 'MSI', request: { tool_name: 'Bash' } })).decision, null);
  assert.ok(Date.now() - t0 < 50, 'returns at once when no dashboard can answer');
  c.watch('dash-12345678');
  const p = c.ask({ machine: 'MSI', request: { tool_name: 'Bash', preview: 'ls' } });
  assert.equal(c.list()[0].preview, 'ls');
  assert.ok(c.answer(c.list()[0].id, 'deny'));
  assert.equal((await p).decision, 'deny');
  assert.equal(c.count(), 0);
  const ac = new AbortController();
  const p2 = c.ask({ machine: 'MSI', request: {} }, ac.signal); ac.abort();
  assert.equal((await p2).decision, null, 'a session that stops waiting clears its card');
  assert.deepEqual(c.saveOffice({ theme: 'nope', floor: 'wood', deco: { cat: 0, 'BAD KEY!': true }, looks: { 'claude-code': { shirt: 'red', accessory: 'crown' } } }),
    { floor: 'wood', deco: { cat: false }, looks: { 'claude-code': { accessory: 'crown' } } }, 'settings are cleaned');
}

// 4. systemd unit for the Pi uses this node and this folder.
if (process.platform === 'linux') {
  const c = join(tmp, 'c');
  install(c, '--no-hooks', '--no-agents', '--systemd', '--hub', 'http://100.64.0.5:7777', '--token', 't', '--machine', 'pi');
  const unit = readFileSync(join(c, '.config', 'systemd', 'user', 'agent-office-collector.service'), 'utf8');
  assert.ok(unit.includes(`ExecStart=${process.execPath} ${join(ROOT, 'collector', 'collector.js')}`));
  const cfg = JSON.parse(readFileSync(join(c, '.agent-office', 'collector.json'), 'utf8'));
  assert.equal(cfg.hub, 'http://100.64.0.5:7777'); assert.equal(cfg.machine, 'pi');
  assert.ok(!existsSync(join(c, '.claude', 'settings.json')), 'with --no-hooks and no ~/.claude, Claude Code settings are left alone');
}

// 5. Toast text is escaped, so a project name can't break the XML.
const x = toastXml({ title: 'Claude Code needs your OK', body: 'a<b>&"c" is waiting', link: 'http://localhost:7777' });
assert.ok(x.includes('a&lt;b&gt;&amp;&quot;c&quot; is waiting') && !x.includes('a<b>'));
// one alert per wait; whenIdle off by default
const shown = [];
const al = makeAlerts({ cfg: { command: 'x' } });
al.show = (t) => shown.push(t);
const fake = makeAlerts({ cfg: { windows: false } });
assert.equal(fake.onState({ sessionId: 's', before: 'working', after: 'waiting' }), false, 'alerts off');
assert.equal(al.onState({ sessionId: 's', before: 'working', after: 'idle' }), false, 'finished turns are quiet by default');

// 6. The recap clock: 13:30 UTC is 21:30 in Shanghai; the day starts at 16:00 UTC the day before.
const t = Date.UTC(2026, 11, 13, 13, 30, 15);
const z = zoned(t, 'Asia/Shanghai');
assert.equal(z.date, '2026-12-13'); assert.equal(z.hm, '21:30');
assert.equal(z.startOfDay, Date.UTC(2026, 11, 12, 16, 0, 0));
assert.equal(zoned(t, 'Asia/Jakarta').hm, '20:30');

// 7. The Command Code inspector shows the layout, never what was said.
const cc = join(tmp, '.commandcode');
mkdirSync(join(cc, 'projects', 'p'), { recursive: true });
writeFileSync(join(cc, 'projects', 'p', 's1.jsonl'), JSON.stringify({ type: 'session', id: 's1', cwd: '/x' }) + '\n' +
  JSON.stringify({ type: 'message', id: 'e', message: { role: 'user', content: 'TOP SECRET' } }) + '\n' +
  JSON.stringify({ type: 'message', id: 'f', model: 'm', message: { role: 'assistant' }, usage: { inputTokens: 1, outputTokens: 2 } }) + '\n');
writeFileSync(join(cc, 'projects', 'p', 's1.meta.json'), '{}');
const out = JSON.stringify(inspectCommandCode(cc));
assert.ok(!out.includes('TOP SECRET'));
assert.match(out, /"usageKeys":\["inputTokens","outputTokens"\]/);
assert.match(out, /"sidecars":\["s1.meta.json"\]/);

console.log('Setup checks passed.');
