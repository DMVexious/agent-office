// Office chatter: when your local model (by default one whose name has "extensa" or "heretic" in it)
// is running on this machine, workers wander around and now and then say something it wrote.
// It only looks at servers on this machine (Ollama, LM Studio, llama.cpp, vLLM, text-generation-webui,
// KoboldCpp), unless hub.json sets chatter.url. When the model isn't running, nothing happens.
// What the model is told: a worker's name (Claude Code, Hermes...), whether it's working, waiting or on a break, and the project
// folder's name. Nothing from your sessions' prompts, code or replies.

const PORTS = [8087, 11434, 1234, 8080, 8000, 5000, 5001]; // 8087: Dave's Extensa server (OpenAI-style, /v1) first

export function makeChatter({ cfg = {}, log = () => {}, workers = () => [], emit = () => {} }) {
  const on = cfg.enabled !== false;
  let match;
  try { match = new RegExp(cfg.match || 'extensa|heretic', 'i'); } catch { match = /extensa|heretic/i; }
  const bases = (cfg.url ? [cfg.url] : PORTS.map((p) => `http://127.0.0.1:${p}`)).map((u) => String(u).replace(/\/+$/, '').replace(/\/v1$/, ''));
  const every = Math.max(10, Number(cfg.everySeconds) || 40) * 1000;
  let found = null, fails = 0, busy = false, last = '';

  async function getJson(url, ms = 900) {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }

  async function probe() {
    for (const base of bases) {
      const names = [];
      try { const j = await getJson(`${base}/v1/models`); for (const m of j.data || []) names.push(m.id); } catch { /* not OpenAI-style */ }
      if (!names.length) { try { const j = await getJson(`${base}/api/tags`); for (const m of j.models || []) names.push(m.name || m.model); } catch { /* not Ollama */ } }
      const model = names.find((n) => match.test(String(n || '')));
      if (model) {
        if (found?.model !== model) log(`chatter on: ${model} at ${base}`);
        found = { base, model }; fails = 0;
        return;
      }
    }
    if (found) log('chatter off: the model is not running');
    found = null;
  }

  const clean = (s) => {
    let t = String(s || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\/?think>/gi, '');
    t = t.split('\n').map((l) => l.trim()).find(Boolean) || '';
    t = t.replace(/^[A-Za-z .-]{1,30}:\s+/, '').replace(/^["'*“”]+|["'*“”]+$/g, '').replace(/\s+/g, ' ').trim();
    if (t.length > 120) t = t.slice(0, 117).replace(/\s+\S*$/, '') + '…';
    return t;
  };

  const doing = (w) => (w.state === 'waiting' ? 'waiting for the boss to approve something'
    : w.state === 'working' ? `busy working${w.tool ? ` (using ${w.tool})` : ''}${w.project ? ` on ${w.project}` : ''}`
      : `on a coffee break${w.project ? ` from ${w.project}` : ''}`);

  async function speak() {
    if (!found || busy) return;
    const ws = workers();
    if (!ws.length) return;
    const w = ws[Math.floor(Math.random() * ws.length)];
    busy = true;
    try {
      const res = await fetch(`${found.base}/v1/chat/completions`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(25_000),
        body: JSON.stringify({
          model: found.model, max_tokens: 60, temperature: 0.95, stream: false,
          messages: [
            { role: 'system', content: 'You write one line of small talk for a character in a cosy pixel-art office game. Friendly, funny, work-safe, under 15 words. No quotes, no emoji, no hashtags, no explanations.' },
            { role: 'user', content: `${w.name} is ${doing(w)}. Coworkers nearby: ${ws.filter((x) => x !== w).map((x) => x.name).slice(0, 4).join(', ') || 'nobody'}. What do they say?${last ? ` Don't repeat: ${last}` : ''}` },
          ],
        }),
      });
      if (!res.ok) throw new Error(`model said ${res.status}`);
      const j = await res.json();
      const text = clean(j.choices?.[0]?.message?.content ?? j.choices?.[0]?.text);
      if (text) { last = text; emit({ worker: w.id, text, at: Date.now() }); }
      fails = 0;
    } catch (err) {
      if (++fails >= 3) { log('chatter paused:', err.message); found = null; }
    } finally { busy = false; }
  }

  if (on) {
    probe().catch(() => {});
    setInterval(() => probe().catch(() => {}), 60_000).unref?.();
    const loop = () => setTimeout(async () => { await speak(); loop(); }, every * (0.6 + Math.random() * 0.8)).unref?.();
    loop();
  }
  return { status: () => ({ on: Boolean(found), model: found?.model || null }), probe, speak };
}
