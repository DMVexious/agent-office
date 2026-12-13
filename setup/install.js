#!/usr/bin/env node
// Sets up this machine for Agent Office. Run it yourself, from the agent-office folder:
//
//   node setup/install.js --dry-run            show what would change, change nothing
//   node setup/install.js                      MSI: hooks + personas + collector config (hub on this machine)
//   node setup/install.js --hub http://<msi-tailscale-ip>:7777 --token <token> --machine pi
//                                              Pi: same, pointing at the hub on the MSI
//   node setup/install.js --uninstall          take the Agent Office hooks back out
//   node setup/install.js --history-only       only keep a year of Claude Code history (nothing else)
//   node setup/install.js --systemd            Linux/Pi: also write the collector's systemd user service
//   node setup/install.js --web-approvals      also let you answer Claude Code's "Allow?" from the dashboard
//                                              (kept on later runs; --no-web-approvals takes it out)
//
// What it touches:
//   ~/.claude/settings.json      adds async hooks that call hooks/send.js, and sets cleanupPeriodDays to 365;
//                                with --web-approvals, also a PermissionRequest hook that calls hooks/approve.js
//                                so Claude Code keeps a year of transcripts (a backup is saved first)
//   ~/.claude/agents/*.md        copies the example personas, never overwriting a file you already have
//   ~/.agent-office/collector.json   written only if it doesn't exist yet
//   ~/.agent-office/hub.json         alerts and Telegram recap settings, written only if it doesn't exist yet
// Options: --no-hooks, --no-agents, --no-config, --no-history, --history-days <n> (default 365)
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { homedir, hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const DRY = flag('--dry-run');
const CLAUDE = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
const OFFICE = process.env.AGENT_OFFICE_HOME || join(homedir(), '.agent-office');
const say = (...a) => console.log(DRY ? '[dry run]' : '', ...a);

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Agent Office needs Node 22.13 or newer (this is ${process.versions.node}). Install the current LTS from nodejs.org, then run this again.`);
  process.exit(1);
}

// ---- hooks ----
const SEND = join(ROOT, 'hooks', 'send.js');
const command = `node "${SEND}" --agent-office`; // the flag marks our hooks so they can be found again
const APPROVE = join(ROOT, 'hooks', 'approve.js');
const approveCommand = `node "${APPROVE}" --agent-office`;
const isOurs = (h) => typeof h?.command === 'string' && /send\.js|approve\.js/.test(h.command) && h.command.includes('--agent-office');
const isApprove = (h) => isOurs(h) && h.command.includes('approve.js');
// Events the office listens to. All async, so Claude Code never waits on them.
const EVENTS = {
  SessionStart: null, UserPromptSubmit: null, PreToolUse: '*', PermissionRequest: '*',
  Notification: null, Stop: null, SubagentStart: null, SubagentStop: null, SessionEnd: null,
};

const HISTORY_DAYS = Number(opt('--history-days') || 365);
if (!Number.isInteger(HISTORY_DAYS) || HISTORY_DAYS < 1) {
  console.error('--history-days needs a whole number of days, 1 or more.');
  process.exit(1);
}

// Sets our hooks in the settings object (or takes them out with --uninstall). Returns what changed.
function setHooks(settings) {
  settings.hooks ??= {};
  const hadApprovals = (settings.hooks.PermissionRequest ?? []).some((g) => (g.hooks ?? []).some(isApprove));
  const approvals = !flag('--uninstall') && !flag('--no-web-approvals') && (flag('--web-approvals') || hadApprovals);
  let added = 0, removed = 0;
  for (const event of Object.keys(EVENTS)) {
    const groups = (settings.hooks[event] ?? []).map((g) => {
      const before = g.hooks?.length ?? 0;
      const hooks = (g.hooks ?? []).filter((h) => !isOurs(h));
      removed += before - hooks.length;
      return { ...g, hooks };
    }).filter((g) => g.hooks.length);
    if (!flag('--uninstall')) {
      const group = { hooks: [{ type: 'command', command, async: true, timeout: 5 }] };
      if (EVENTS[event]) group.matcher = EVENTS[event];
      groups.push(group); added++;
      // Not async: Claude Code waits for your answer on the dashboard (up to the hub's wait, 45 s by default).
      if (event === 'PermissionRequest' && approvals) groups.push({ matcher: '*', hooks: [{ type: 'command', command: approveCommand, timeout: 120 }] });
    }
    if (groups.length) settings.hooks[event] = groups; else delete settings.hooks[event];
  }
  if (!Object.keys(settings.hooks).length) delete settings.hooks;
  if (flag('--uninstall')) return `Removing ${removed} Agent Office hook(s)`;
  return `Hooks: ${added} event(s) set to run ${command}${removed ? ` (replaced ${removed} older one(s))` : ''}` +
    (approvals ? `\n    Web approvals on: PermissionRequest also runs ${approveCommand}` : hadApprovals ? '\n    Web approvals taken out' : '');
}

// Claude Code deletes transcripts older than cleanupPeriodDays (default 30). Raise it so the office can count
// older history. A longer period you already set is kept.
function setHistory(settings) {
  const cur = settings.cleanupPeriodDays;
  if (typeof cur === 'number' && cur >= HISTORY_DAYS) return `History: kept your cleanupPeriodDays of ${cur} days`;
  settings.cleanupPeriodDays = HISTORY_DAYS;
  return `History: cleanupPeriodDays ${cur ?? '30 (default)'} -> ${HISTORY_DAYS} days`;
}

function updateSettings({ hooks, history }) {
  const file = join(CLAUDE, 'settings.json');
  let settings = {};
  if (existsSync(file)) {
    const raw = readFileSync(file, 'utf8');
    try { settings = raw.trim() ? JSON.parse(raw) : {}; } catch (err) {
      console.error(`${file} isn't valid JSON (${err.message}). Fix it first; nothing was changed.`);
      process.exit(1);
    }
  }
  const before = JSON.stringify(settings);
  const notes = [];
  if (hooks) notes.push(setHooks(settings));
  if (history) notes.push(setHistory(settings));
  say(`${file}:`);
  for (const n of notes) say(`  ${n}`);
  if (JSON.stringify(settings) === before) return say('  (already up to date)');
  if (DRY) return;
  mkdirSync(CLAUDE, { recursive: true });
  if (existsSync(file)) {
    const backup = `${file}.before-agent-office-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    copyFileSync(file, backup);
    console.log(`  backup saved: ${backup}`);
  }
  writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
}

// ---- personas ----
function installAgents() {
  const from = join(ROOT, 'setup', 'agents');
  const to = join(CLAUDE, 'agents');
  for (const f of readdirSync(from).filter((f) => f.endsWith('.md'))) {
    const dest = join(to, f);
    if (existsSync(dest)) { say(`  kept your existing ${dest}`); continue; }
    say(`  persona added: ${dest}`);
    if (!DRY) { mkdirSync(to, { recursive: true }); copyFileSync(join(from, f), dest); }
  }
}

// ---- collector config ----
function writeConfig() {
  const file = join(OFFICE, 'collector.json');
  if (existsSync(file)) return say(`Kept your existing ${file}`);
  const cfg = {
    hub: opt('--hub') || 'http://127.0.0.1:7777',
    token: opt('--token') || '',
    machine: opt('--machine') || hostname(),
    projectDirs: [],
  };
  say(`Collector config ${file}: machine "${cfg.machine}", hub ${cfg.hub}${cfg.token ? ', with token' : ''}`);
  if (!DRY) { mkdirSync(OFFICE, { recursive: true }); writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n'); }
}

// ---- hub settings (alerts, Telegram recap) ----
function writeHubConfig() {
  const file = join(OFFICE, 'hub.json');
  if (existsSync(file)) return say(`Kept your existing ${file}`);
  const example = JSON.parse(readFileSync(join(ROOT, 'setup', 'hub.example.json'), 'utf8'));
  delete example._help;
  say(`Hub settings ${file}: Windows alerts on, Telegram recap off until you add a bot token and chat id`);
  if (!DRY) { mkdirSync(OFFICE, { recursive: true }); writeFileSync(file, JSON.stringify(example, null, 2) + '\n'); }
}

// ---- systemd user service for the collector (Linux, e.g. the Pi) ----
function writeSystemd() {
  if (process.platform !== 'linux') return say('--systemd is for Linux (the Pi); skipped here.');
  const dir = join(homedir(), '.config', 'systemd', 'user');
  const file = join(dir, 'agent-office-collector.service');
  const unit = `# Written by agent-office/setup/install.js --systemd
[Unit]
Description=Agent Office collector (sends Claude Code and Hermes activity to the hub)
After=network-online.target

[Service]
ExecStart=${process.execPath} ${join(ROOT, 'collector', 'collector.js')}
Environment=NODE_NO_WARNINGS=1
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
`;
  say(`Collector service ${file} (node ${process.execPath})`);
  if (!DRY) { mkdirSync(dir, { recursive: true }); writeFileSync(file, unit); }
  console.log('  then: systemctl --user daemon-reload && systemctl --user enable --now agent-office-collector');
  console.log('        sudo loginctl enable-linger $USER   (keeps it running when you are logged out)');
}

if (flag('--new-token')) { console.log(randomBytes(24).toString('base64url')); process.exit(0); }
if (flag('--history-only')) {
  updateSettings({ hooks: false, history: true });
} else {
  const hooks = !flag('--no-hooks');
  // Only where Claude Code is used: with hooks, or where ~/.claude already exists.
  const history = !flag('--no-history') && !flag('--uninstall') && (hooks || existsSync(CLAUDE));
  if (hooks || history) updateSettings({ hooks, history });
  if (!flag('--uninstall')) {
    if (!flag('--no-agents')) { say('Personas:'); installAgents(); }
    if (!flag('--no-config')) { writeConfig(); writeHubConfig(); }
    if (flag('--systemd')) writeSystemd();
  }
}
console.log(DRY ? '\nNothing was changed. Run again without --dry-run to apply.' : '\nDone. Restart any open Claude Code sessions so they pick up the changes.');
