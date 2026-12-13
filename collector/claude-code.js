// Reads Claude Code's own transcripts (~/.claude/projects/<project>/<session>.jsonl, and
// <session>/subagents/agent-<id>.jsonl for subagents) and turns each reply's token usage into an event.
// It only reads new bytes each time, keeping its place in the state file.
import { readdirSync, statSync, openSync, readSync, closeSync, existsSync, readFileSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';

function walk(dir, out = [], depth = 0) {
  if (depth > 4 || !existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out, depth + 1);
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

function readNew(file, from) {
  const size = statSync(file).size;
  if (size < from) from = 0; // file was rewritten
  if (size === from) return { text: '', next: from };
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size - from);
    readSync(fd, buf, 0, buf.length, from);
    const lastNl = buf.lastIndexOf(10);
    if (lastNl < 0) return { text: '', next: from }; // partial line, wait
    return { text: buf.subarray(0, lastNl).toString('utf8'), next: from + lastNl + 1 };
  } finally { closeSync(fd); }
}

function subagentInfo(file) {
  // .../<sessionId>/subagents/agent-<agentId>.jsonl  (+ agent-<agentId>.meta.json)
  if (basename(dirname(file)) !== 'subagents') return null;
  const agentId = basename(file, '.jsonl').replace(/^agent-/, '');
  const sessionId = basename(dirname(dirname(file)));
  let type = null;
  const meta = file.replace(/\.jsonl$/, '.meta.json');
  if (existsSync(meta)) {
    try { const m = JSON.parse(readFileSync(meta, 'utf8')); type = m.agentType || m.agent_type || m.subagent_type || m.type || m.name || null; } catch {}
  }
  return { agentId, sessionId, type };
}

const firstText = (content) => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) { const t = content.find((c) => c.type === 'text'); return t ? t.text : null; }
  return null;
};

export function scanClaudeCode({ claudeDir, state, sendTitles = true }) {
  const root = join(claudeDir, 'projects');
  const events = [];
  const cwds = new Set();
  state.files ||= {};
  for (const file of walk(root)) {
    const st = state.files[file] || { offset: 0 };
    let chunk;
    try { chunk = readNew(file, st.offset); } catch { continue; }
    if (!chunk.text) { state.files[file] = { ...st, offset: chunk.next }; continue; }
    const sub = subagentInfo(file);
    for (const line of chunk.text.split('\n')) {
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (r.cwd) { st.cwd = r.cwd; cwds.add(r.cwd); }
      const sessionId = sub ? sub.sessionId : (r.sessionId || basename(file, '.jsonl'));
      if (r.type === 'summary' && r.summary) st.title = String(r.summary).slice(0, 90);
      if (r.type === 'ai-title' && (r.title || r.aiTitle)) st.title = String(r.title || r.aiTitle).slice(0, 90);
      if (!sub && !st.title && r.type === 'user' && !r.isMeta && !r.toolUseResult) {
        const t = firstText(r.message?.content);
        if (t && !t.startsWith('<') && !t.startsWith('Caveat:')) st.title = t.replace(/\s+/g, ' ').trim().slice(0, 90);
      }
      const u = r.type === 'assistant' && r.message?.usage;
      if (!u) continue;
      const cc = u.cache_creation || {};
      const w1h = cc.ephemeral_1h_input_tokens || 0;
      const w5m = cc.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens || 0) - w1h);
      if (r.message.model === '<synthetic>') continue;
      events.push({
        id: `cc:${r.message.id || r.uuid}:${r.requestId || ''}`,
        session_id: sessionId,
        agent: 'claude-code',
        subagent_type: sub ? (sub.type || 'subagent') : (r.isSidechain ? 'subagent' : null),
        cwd: r.cwd || st.cwd || null,
        title: sendTitles && !sub ? st.title || null : null,
        model: r.message.model || null,
        ts: Date.parse(r.timestamp) || Date.now(),
        input: u.input_tokens || 0,
        output: u.output_tokens || 0,
        cache_read: u.cache_read_input_tokens || 0,
        cache_write_5m: w5m,
        cache_write_1h: w1h,
      });
    }
    state.files[file] = { ...st, offset: chunk.next };
  }
  for (const f of Object.values(state.files)) if (f.cwd) cwds.add(f.cwd);
  return { events, cwds: [...cwds] };
}

// Your own agents (~/.claude/agents/*.md and <project>/.claude/agents/*.md): their name, colour and
// any office-* look fields from the frontmatter. Claude Code ignores frontmatter fields it doesn't know.
export function readAgentDefs(dirs) {
  const out = new Map();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    const files = [];
    const walkMd = (d, depth = 0) => {
      if (depth > 3) return;
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walkMd(join(d, e.name), depth + 1);
        else if (e.name.endsWith('.md')) files.push(join(d, e.name));
      }
    };
    walkMd(dir);
    for (const f of files) {
      const m = readFileSync(f, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!m) continue;
      const fm = {};
      for (const line of m[1].split(/\r?\n/)) {
        const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
        if (kv) fm[kv[1]] = kv[2].replace(/^["']|["']$/g, '').trim();
      }
      if (!fm.name) continue;
      out.set(fm.name, { name: fm.name, description: (fm.description || '').slice(0, 200), color: fm.color || null,
        shirt: fm['office-shirt'] || null, hair: fm['office-hair'] || null, accessory: fm['office-accessory'] || null });
    }
  }
  return [...out.values()];
}
