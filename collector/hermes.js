// Hermes Agent (runs on the Pi, mostly through Telegram). Hermes keeps its sessions in SQLite
// (state.db under ~/.hermes, one per profile). Its exact table layout isn't documented, so this
// reader looks the tables up when it starts and only reads what it can recognise.
// Run `node collector/collector.js --inspect-hermes` on the Pi to print what it finds.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function findHermesDbs(home) {
  const out = [];
  if (!home || !existsSync(home)) return out;
  if (existsSync(join(home, 'state.db'))) out.push(join(home, 'state.db'));
  const profiles = join(home, 'profiles');
  if (existsSync(profiles)) for (const p of readdirSync(profiles)) {
    const f = join(profiles, p, 'state.db'); if (existsSync(f)) out.push(f);
  }
  return out;
}

const pick = (cols, ...names) => names.find((n) => cols.includes(n)) || null;

function describe(db) {
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map((r) => r.name);
  const cols = (t) => db.prepare(`PRAGMA table_info("${t.replace(/"/g, '')}")`).all().map((c) => c.name);
  const msgT = tables.find((t) => /^messages?$/i.test(t)) || tables.find((t) => /message/i.test(t));
  const sesT = tables.find((t) => /^sessions?$/i.test(t)) || tables.find((t) => /session/i.test(t) && !/message/i.test(t));
  const m = msgT ? cols(msgT) : [], s = sesT ? cols(sesT) : [];
  return {
    tables: Object.fromEntries(tables.map((t) => [t, cols(t)])),
    msg: msgT && {
      table: msgT, session: pick(m, 'session_id', 'session', 'sid'), ts: pick(m, 'timestamp', 'created_at', 'ts', 'time', 'created'),
      tokens: pick(m, 'token_count', 'tokens', 'total_tokens'), input: pick(m, 'input_tokens', 'prompt_tokens'),
      output: pick(m, 'output_tokens', 'completion_tokens'), model: pick(m, 'model'), role: pick(m, 'role'),
    },
    ses: sesT && {
      table: sesT, id: pick(s, 'id', 'session_id'), title: pick(s, 'title', 'name'), model: pick(s, 'model'),
      platform: pick(s, 'platform', 'source', 'channel'),
    },
  };
}

const toMs = (v) => {
  if (v == null) return null;
  if (typeof v === 'number' || /^\d+(\.\d+)?$/.test(String(v))) { const n = Number(v); return n < 1e12 ? n * 1000 : n; }
  const t = Date.parse(String(v).includes('T') || String(v).endsWith('Z') ? v : String(v).replace(' ', 'T') + 'Z');
  return Number.isNaN(t) ? null : t;
};

export function inspectHermes(home) {
  return findHermesDbs(home).map((f) => {
    const db = new DatabaseSync(f, { readOnly: true });
    try { return { file: f, ...describe(db) }; } finally { db.close(); }
  });
}

export function scanHermes({ home, state }) {
  const events = [], activity = [];
  state.hermes ||= {};
  for (const file of findHermesDbs(home)) {
    let db;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      const d = describe(db);
      if (!d.msg || !d.msg.session) continue;
      const M = d.msg, S = d.ses;
      const last = state.hermes[file] || 0;
      const sessInfo = new Map();
      if (S && S.id) for (const r of db.prepare(`SELECT * FROM "${S.table}"`).all()) sessInfo.set(String(r[S.id]), r);
      const rows = db.prepare(`SELECT rowid AS _rowid, * FROM "${M.table}" WHERE rowid > ? ORDER BY rowid LIMIT 5000`).all(last);
      for (const r of rows) {
        state.hermes[file] = r._rowid;
        const sid = String(r[M.session]);
        const si = sessInfo.get(sid) || {};
        const ts = toMs(r[M.ts]) || Date.now();
        const model = (M.model && r[M.model]) || (S?.model && si[S.model]) || null;
        const platform = S?.platform ? si[S.platform] : null;
        const input = M.input ? Number(r[M.input]) || 0 : 0;
        const output = M.output ? Number(r[M.output]) || 0 : 0;
        const other = input || output ? 0 : (M.tokens ? Number(r[M.tokens]) || 0 : 0);
        activity.push({ session_id: `hermes:${sid}`, ts, platform, title: S?.title ? si[S.title] : null });
        if (!input && !output && !other) continue;
        events.push({ id: `hermes:${file}:${r._rowid}`, session_id: `hermes:${sid}`, agent: 'hermes', cwd: home,
          project_name: platform ? `hermes (${platform})` : 'hermes', title: (S?.title && si[S.title]) || null,
          model, ts, input, output, other });
      }
    } catch (err) {
      state.hermesError = String(err.message);
    } finally { db?.close(); }
  }
  return { events, activity };
}
