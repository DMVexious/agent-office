// Command Code (`cmdc`) keeps each session as a JSONL transcript:
//   ~/.commandcode/projects/<project-slug>/<session-id>.jsonl      (+ <session-id>.meta.json with the title)
// The first line is a header {type: "session", id, timestamp, cwd}. Each model reply is a line like
//   {type: "message", id, timestamp, message: {role: "assistant", ...}, model,
//    usage: {inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWriteTokens1h?, costUsd?}}
// This layout comes from Command Code's docs (Sessions page) and its published package, version 1.96.1.
// It isn't a promised format, so if a new version changes it, run
//   node collector/collector.js --inspect-command-code
// which prints the layout it finds (keys and counts only, never what was said).
import { readdirSync, statSync, openSync, readSync, closeSync, existsSync, readFileSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';

const SKIP = /\.(checkpoints|prompts|share)\.jsonl$|\.v2\.bak$/;

function transcripts(root) {
  const out = [];
  if (!existsSync(root)) return out;
  for (const p of readdirSync(root, { withFileTypes: true })) {
    if (!p.isDirectory()) continue;
    const dir = join(root, p.name);
    for (const f of readdirSync(dir)) if (f.endsWith('.jsonl') && !SKIP.test(f)) out.push(join(dir, f));
  }
  return out;
}

function readFrom(file, from) {
  const size = statSync(file).size;
  if (size < from) from = 0; // Command Code rewrote the file (it does on resume and migration); ids keep counts right
  if (size === from) return { lines: [], next: from };
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size - from);
    readSync(fd, buf, 0, buf.length, from);
    const lastNl = buf.lastIndexOf(10);
    if (lastNl < 0) return { lines: [], next: from };
    return { lines: buf.subarray(0, lastNl).toString('utf8').split('\n'), next: from + lastNl + 1 };
  } finally { closeSync(fd); }
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function titleOf(file) {
  const meta = file.replace(/\.jsonl$/, '.meta.json');
  if (!existsSync(meta)) return null;
  try { const m = JSON.parse(readFileSync(meta, 'utf8')); return m.title ? String(m.title).replace(/\s+/g, ' ').slice(0, 90) : null; } catch { return null; }
}

export function scanCommandCode({ home, state, sendTitles = true }) {
  const events = [], activity = [], cwds = new Set();
  state.commandCode ||= {};
  for (const file of transcripts(join(home, 'projects'))) {
    const st = state.commandCode[file] || { offset: 0 };
    let chunk;
    try { chunk = readFrom(file, st.offset); } catch { continue; }
    if (chunk.next < st.offset) { st.sessionId = null; } // rewritten from the start
    for (const line of chunk.lines) {
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (r.type === 'session') { st.sessionId = r.id; if (r.cwd) st.cwd = r.cwd; continue; }
      const sid = `cmdc:${st.sessionId || basename(file, '.jsonl')}`;
      const ts = Date.parse(r.timestamp) || Date.now();
      if (r.type === 'message' && r.message?.role) activity.push({ session_id: sid, ts, role: r.message.role, cwd: st.cwd || null });
      const u = r.type === 'message' && r.message?.role === 'assistant' && r.usage;
      if (!u) continue;
      const w1h = num(u.cacheWriteTokens1h);
      events.push({
        id: `cmdc:${st.sessionId || basename(file, '.jsonl')}:${r.id}`,
        session_id: sid,
        agent: 'command-code',
        cwd: st.cwd || null,
        title: sendTitles ? titleOf(file) : null,
        model: r.model || null,
        ts,
        input: num(u.inputTokens),
        output: num(u.outputTokens),
        cache_read: num(u.cacheReadTokens),
        cache_write_5m: Math.max(0, num(u.cacheWriteTokens) - w1h),
        cache_write_1h: w1h,
        cost_usd: u.costUsd == null ? null : num(u.costUsd),
      });
    }
    if (st.cwd) cwds.add(st.cwd);
    state.commandCode[file] = { ...st, offset: chunk.next };
  }
  return { events, activity, cwds: [...cwds] };
}

// Prints the layout of Command Code's folder: file names, sizes, line types and the keys used, never content.
export function inspectCommandCode(home) {
  const out = { home, exists: existsSync(home), top: [], transcripts: [] };
  if (!out.exists) return out;
  out.top = readdirSync(home);
  const files = transcripts(join(home, 'projects')).map((f) => ({ f, m: statSync(f).mtimeMs })).sort((a, b) => b.m - a.m).slice(0, 5);
  for (const { f } of files) {
    const types = {}, keys = new Set(), usageKeys = new Set(), messageKeys = new Set(), models = new Set();
    let lines = 0, withUsage = 0;
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      lines++;
      let r; try { r = JSON.parse(line); } catch { types['(not json)'] = (types['(not json)'] || 0) + 1; continue; }
      types[r.type] = (types[r.type] || 0) + 1;
      Object.keys(r).forEach((k) => keys.add(k));
      if (r.message && typeof r.message === 'object') Object.keys(r.message).forEach((k) => messageKeys.add(k));
      if (r.usage && typeof r.usage === 'object') { withUsage++; Object.keys(r.usage).forEach((k) => usageKeys.add(k)); }
      if (typeof r.model === 'string') models.add(r.model);
    }
    out.transcripts.push({ file: join(basename(dirname(f)), basename(f)), bytes: statSync(f).size, lines, types, keys: [...keys],
      messageKeys: [...messageKeys], linesWithUsage: withUsage, usageKeys: [...usageKeys], models: [...models],
      sidecars: readdirSync(dirname(f)).filter((x) => x.startsWith(basename(f, '.jsonl') + '.') && x !== basename(f)) });
  }
  return out;
}
