// Nightly recap on Telegram: what got done today and what it would have cost on the API.
// The hub sends it once a day at telegram.recapTime (default 21:30) in telegram.timeZone (default Asia/Shanghai),
// using the bot token and chat id in ~/.agent-office/hub.json. If the hub was off at that time, it sends the
// recap as soon as it's back the same day.
//
// Commands (run from the agent-office folder, on the machine where the hub runs):
//   node hub/recap.js --preview      print today's recap, send nothing
//   node hub/recap.js --send-now     send today's recap now (a test)
//   node hub/recap.js --find-chat    after you message your bot once, print the chat id it saw
//                                    (only with a bot of its own, not one Hermes is already using)
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HOUR = 3600_000;
const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const fmtTok = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n || 0));
const usd = (n) => `$${(n || 0).toFixed(2)}`;
const AGENT = { 'claude-code': 'Claude Code', 'command-code': 'Command Code', hermes: 'Hermes' };

// Local date and time in a time zone, without any library.
export function zoned(t, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(t).map((p) => [p.type, p.value]));
  const h = Number(parts.hour) % 24, m = Number(parts.minute), s = Number(parts.second);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hm: `${String(h).padStart(2, '0')}:${parts.minute}`,
    startOfDay: t - ((h * 60 + m) * 60 + s) * 1000 - (t % 1000),
  };
}

export function dayReport(db, since, until) {
  const rows = db.prepare(`SELECT u.*, coalesce(p.name, 'no project') AS project FROM usage_events u
    LEFT JOIN projects p ON p.id = u.project_id WHERE u.ts >= ? AND u.ts < ?`).all(since, until);
  const byProject = new Map(), byAgent = new Map(), hours = new Set(), sessions = new Set();
  let tokens = 0, cost = 0, unpriced = 0;
  for (const r of rows) {
    const n = (r.input || 0) + (r.output || 0) + (r.cache_read || 0) + (r.cache_write_5m || 0) + (r.cache_write_1h || 0) + (r.other || 0);
    tokens += n; if (r.cost == null) unpriced += n; else cost += r.cost;
    hours.add(Math.floor(r.ts / HOUR)); sessions.add(r.session_id);
    for (const [map, key] of [[byProject, r.project], [byAgent, r.agent]]) {
      const v = map.get(key) || { name: key, tokens: 0, cost: 0, sessions: new Set() };
      v.tokens += n; v.cost += r.cost || 0; v.sessions.add(r.session_id); map.set(key, v);
    }
  }
  const count = (sql) => db.prepare(sql).get(since, until).n;
  const prompts = count(`SELECT count(*) AS n FROM activity WHERE kind = 'prompt' AND ts >= ? AND ts < ?`);
  const tools = count(`SELECT count(*) AS n FROM activity WHERE kind = 'tool' AND ts >= ? AND ts < ?`);
  const subagents = count(`SELECT count(*) AS n FROM subagents WHERE started_at >= ? AND started_at < ?`);
  const commits = db.prepare(`SELECT name, last_commit_msg FROM projects WHERE last_commit_at >= ? AND last_commit_at < ?`).all(since, until);
  const titles = db.prepare(`SELECT DISTINCT s.title, coalesce(p.name, '') AS project FROM sessions s LEFT JOIN projects p ON p.id = s.project_id
    WHERE s.title IS NOT NULL AND s.last_at >= ? AND s.last_at < ? ORDER BY s.last_at DESC LIMIT 6`).all(since, until);
  const waiting = db.prepare(`SELECT coalesce(p.name, s.id) AS project FROM live_state l JOIN sessions s ON s.id = l.session_id
    LEFT JOIN projects p ON p.id = s.project_id WHERE l.state = 'waiting' AND s.ended_at IS NULL AND l.updated_at >= ?`).all(until - 6 * HOUR);
  const list = (m) => [...m.values()].map((v) => ({ ...v, sessions: v.sessions.size })).sort((a, b) => b.tokens - a.tokens);
  return { tokens, cost, unpriced, sessions: sessions.size, activeHours: hours.size, prompts, tools, subagents,
    projects: list(byProject), agents: list(byAgent), commits, titles, waiting: waiting.map((w) => w.project) };
}

export function recapText(r, { dateLabel, includeTitles = false } = {}) {
  const L = [`<b>Agent Office recap, ${esc(dateLabel)}</b>`];
  if (!r.tokens && !r.prompts) {
    L.push('No agent work was recorded today.');
    return L.join('\n');
  }
  L.push(`${r.sessions} session${r.sessions === 1 ? '' : 's'} on ${r.projects.length} project${r.projects.length === 1 ? '' : 's'}, active in ${r.activeHours} hour${r.activeHours === 1 ? '' : 's'}.`);
  L.push(`${fmtTok(r.tokens)} tokens, about <b>${usd(r.cost)}</b> at API prices${r.unpriced ? ` (plus ${fmtTok(r.unpriced)} tokens on models with no price)` : ''}.`);
  const acts = [r.prompts && `${r.prompts} prompt${r.prompts === 1 ? '' : 's'}`, r.tools && `${r.tools} tool call${r.tools === 1 ? '' : 's'}`,
    r.subagents && `${r.subagents} subagent run${r.subagents === 1 ? '' : 's'}`].filter(Boolean);
  if (acts.length) L.push(acts.join(', ') + '.');
  L.push('', '<b>Projects</b>');
  for (const p of r.projects.slice(0, 6)) {
    const c = r.commits.find((x) => x.name === p.name);
    L.push(`• ${esc(p.name)}: ${fmtTok(p.tokens)} tokens${p.cost ? `, ${usd(p.cost)}` : ''}${c?.last_commit_msg ? `. Last commit: ${esc(String(c.last_commit_msg).slice(0, 80))}` : ''}`);
  }
  if (r.projects.length > 6) L.push(`• and ${r.projects.length - 6} more`);
  if (r.agents.length > 1) L.push('', '<b>By agent</b>', r.agents.map((a) => `${esc(AGENT[a.name] || a.name)} ${a.cost ? usd(a.cost) : `${fmtTok(a.tokens)} tokens`}`).join(' · '));
  if (includeTitles && r.titles.length) {
    L.push('', '<b>Sessions</b>');
    for (const t of r.titles) L.push(`• ${esc(String(t.title).slice(0, 90))}${t.project ? ` (${esc(t.project)})` : ''}`);
  }
  if (r.waiting.length) L.push('', `Still waiting for your OK: ${r.waiting.map(esc).join(', ')}.`);
  return L.join('\n').slice(0, 4000);
}

async function telegram(cfg, method, body) {
  const base = (cfg.apiBase || 'https://api.telegram.org').replace(/\/+$/, '');
  const res = await fetch(`${base}/bot${cfg.botToken}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(`Telegram said ${res.status}${data.description ? `: ${data.description}` : ''}`);
  return data.result;
}

export function makeRecap({ db, cfg = {}, log = () => {}, now = () => Date.now() }) {
  const tz = cfg.timeZone || 'Asia/Shanghai';
  const at = /^\d{1,2}:\d{2}$/.test(cfg.recapTime || '') ? cfg.recapTime.padStart(5, '0') : '21:30';
  const ready = Boolean(cfg.botToken && cfg.chatId);
  db.exec(`CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT)`);
  const getKv = db.prepare(`SELECT value FROM kv WHERE key = ?`), setKv = db.prepare(`INSERT INTO kv VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  let nextTry = 0;

  function build(t = now()) {
    const z = zoned(t, tz);
    const dateLabel = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(t);
    return { date: z.date, text: recapText(dayReport(db, z.startOfDay, t), { dateLabel, includeTitles: cfg.includeTitles }) };
  }

  async function send(t = now()) {
    if (!ready) throw new Error('add telegram.botToken and telegram.chatId to hub.json first');
    const { date, text } = build(t);
    await telegram(cfg, 'sendMessage', { chat_id: cfg.chatId, text, parse_mode: 'HTML', disable_web_page_preview: true });
    setKv.run('recap_sent', date);
    return text;
  }

  // Runs every minute in the hub.
  async function tick() {
    if (!ready) return false;
    const t = now();
    const z = zoned(t, tz);
    if (z.hm < at || getKv.get('recap_sent')?.value === z.date || t < nextTry) return false;
    try { await send(t); log(`recap sent for ${z.date}`); return true; }
    catch (err) { nextTry = t + 10 * 60_000; log('recap not sent, trying again in 10 minutes:', String(err.message).replaceAll(cfg.botToken, '<token>')); return false; }
  }

  return { tick, send, build, ready, at, tz };
}

export function loadHubConfig(file = process.env.AGENT_OFFICE_HUB_CONFIG || join(process.env.AGENT_OFFICE_HOME || join(homedir(), '.agent-office'), 'hub.json')) {
  if (!existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (err) { console.error(`Couldn't read ${file}: ${err.message}`); return {}; }
}

// ---- command line ----
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { openDb } = await import('./db.js');
  const cfg = loadHubConfig().telegram || {};
  const args = process.argv.slice(2);
  if (args.includes('--find-chat')) {
    if (!cfg.botToken) { console.error('Put your bot token in telegram.botToken in hub.json first.'); process.exit(1); }
    const updates = await telegram(cfg, 'getUpdates', { timeout: 0 });
    const chats = new Map();
    for (const u of updates) { const c = (u.message || u.channel_post || u.my_chat_member)?.chat; if (c) chats.set(c.id, c.username || c.title || c.first_name || ''); }
    if (!chats.size) console.log('No messages yet. Send your bot any message in Telegram, then run this again.');
    for (const [id, name] of chats) console.log(`chat id ${id}  ${name}`);
    process.exit(0);
  }
  const db = openDb(process.env.AGENT_OFFICE_DB || join(homedir(), '.agent-office', 'hub.db'));
  const recap = makeRecap({ db, cfg });
  if (args.includes('--send-now')) {
    try { await recap.send(); console.log('Sent.'); } catch (err) { console.error('Not sent:', String(err.message).replaceAll(cfg.botToken || '\u0000', '<token>')); process.exit(1); }
  } else {
    console.log(recap.build().text.replace(/<\/?b>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
    console.log(`\n(${recap.ready ? `sends daily at ${recap.at} ${recap.tz}` : 'Telegram not set up yet: add botToken and chatId to hub.json'})`);
  }
  process.exit(0);
}
