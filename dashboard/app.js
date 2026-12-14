import { createOffice, esc, ago } from './office.js';

const $ = (id) => document.getElementById(id);
const fmtTok = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n || 0)));
const fmtCost = (c) => (c >= 100 ? `$${Math.round(c)}` : `$${(c || 0).toFixed(2)}`);

// Every call to the hub carries the control key when this screen has one (needed from a phone or the Pi, not on the MSI).
const keyOf = () => localStorage.getItem('ao-key') || '';
function api(path, opts = {}) {
  const headers = { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(keyOf() ? { 'x-ao-key': keyOf() } : {}), ...(opts.headers || {}) };
  return fetch(path, { ...opts, headers });
}
const getJson = async (path) => (await api(path)).json();

let P = { colors: {}, agents: {}, subagents: {} };
let period = localStorage.getItem('ao-period') || '7d';
const office = createOffice({ api, getPersonas: () => P });

// ---------- tabs ----------
const TABS = ['office', 'stats', 'projects'];
let tab = 'office';
function showTab() {
  const want = location.hash.slice(1);
  tab = TABS.includes(want) ? want : 'office';
  for (const t of TABS) $(`tab-${t}`).hidden = t !== tab;
  document.querySelectorAll('.tabs a').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (tab === 'stats') loadSummary();
  if (tab === 'projects') loadProjects();
  if (tab === 'office') office.render();
}
window.addEventListener('hashchange', showTab);

// ---------- live ----------
function renderShift(live) {
  const order = { waiting: 0, working: 1, idle: 2 };
  const rows = [...live.workers].sort((a, b) => order[a.state] - order[b.state]);
  $('shift').innerHTML = rows.length ? rows.map((w) => {
    const p = office.personaFor(w.agent, w.role);
    const state = { working: ['Working', 'var(--cyan)'], waiting: ['Waiting on you', 'var(--amber)'], idle: ['Break', 'var(--muted)'] }[w.state];
    const subs = w.subagents.length ? `, ${w.subagents.length} helper${w.subagents.length === 1 ? '' : 's'}` : '';
    return `<tr><td>${esc(p.title)}${w.project ? ' on ' + esc(w.project) : ''}<br><span class="muted">${esc(w.machine)}${subs}</span></td><td style="color:${state[1]}">${state[0]}</td><td style="text-align:right">${ago(w.since)}</td></tr>`;
  }).join('') : `<tr><td colspan="3" class="muted">No sessions in the last two hours.</td></tr>`;
  $('todayTok').textContent = `${fmtTok(live.today.tokens)} tokens`;
  $('todayCost').textContent = live.today.cost ? `≈ ${fmtCost(live.today.cost)}` : '';
}
function renderMachines(live) {
  $('machines').innerHTML = live.machines.map((m) => `<div class="chip"><span class="dot ${m.online ? 'on' : ''}"></span>${esc(m.id)} ${m.online ? 'online' : 'offline'}</div>`).join('');
  $('updated').textContent = `Updated ${new Date(live.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}
let lastAsks = 0;
function renderLive(live) {
  const focused = document.activeElement?.closest?.('#sceneBase [data-worker]')?.dataset.worker;
  office.setChatter(live.chatter);
  office.render(live);
  if (focused) document.querySelector(`#sceneBase [data-worker="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true }); // re-render replaces the desks
  renderShift(live); renderMachines(live);
  lastLive = live;
  if (talk.id && !live.workers.some((w) => w.id === talk.id)) closeTalk(); // they left the office
  if ((live.asks || 0) !== lastAsks) { lastAsks = live.asks || 0; loadAsks(); }
}

// ---------- talk to a worker: click it, pick a question, the local chatty model answers in character ----------
let lastLive = null;
const talk = { id: null, typing: null, asking: false };
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
function statusLine(w) {
  const where = w.project ? ` on ${w.project}` : '';
  if (w.state === 'waiting') return `Waiting on you${where}. I need an answer before I can go on.`;
  if (w.state === 'working') return `Working${where}${w.tool ? `, using ${w.tool}` : ''}.`;
  return `On a break${where ? ` from ${w.project}` : ''}.`;
}
function sayInBox(text, thinking = false) {
  const line = $('talkLine');
  clearInterval(talk.typing);
  line.classList.toggle('thinking', thinking);
  if (thinking || reduceMotion.matches) { line.textContent = text; return; }
  let i = 0; line.textContent = '';
  talk.typing = setInterval(() => { line.textContent = text.slice(0, ++i); if (i >= text.length) clearInterval(talk.typing); }, 18);
}
function openTalk(id) {
  const w = lastLive?.workers.find((x) => x.id === id);
  const el = document.querySelector(`#scene [data-worker="${CSS.escape(id)}"]:not(.say)`);
  if (!w || !el) return;
  if (talk.id && talk.id !== id) office.hold(talk.id, false);
  talk.id = id;
  office.hold(id, true);
  const p = office.personaFor(w.agent, w.role);
  const box = $('talk');
  box.style.setProperty('--plate', p.shirt);
  $('talkName').textContent = p.title;
  box.hidden = false;
  // Above the worker if there's room, otherwise below (desks sit near the wall).
  const scene = $('scene'), ex = parseFloat(el.style.left) || el.offsetLeft, ey = parseFloat(el.style.top) || el.offsetTop;
  const ew = el.offsetWidth, bh = box.offsetHeight, bw = box.offsetWidth;
  const above = ey - bh - 18 > 4;
  const left = Math.max(8, Math.min(ex + ew / 2 - 40, scene.clientWidth - bw - 8));
  box.classList.toggle('above', above); box.classList.toggle('below', !above);
  box.style.left = `${left}px`;
  box.style.top = `${above ? ey - bh - 18 : ey + el.offsetHeight + 62}px`; // below: clear the name tag under the desk
  box.style.setProperty('--tail', `${Math.max(14, Math.min(bw - 34, ex + ew / 2 - left - 9))}px`);
  sayInBox(lastLive.chatter?.on ? statusLine(w) : `${statusLine(w)} (The chatty model is off, so I can't answer questions right now.)`);
  $('talkText').value = '';
  box.querySelector('.talk-choices button').focus();
}
function closeTalk() {
  if (!talk.id) return;
  const id = talk.id;
  office.hold(id, false);
  talk.id = null; clearInterval(talk.typing);
  $('talk').hidden = true;
  document.querySelector(`#scene [data-worker="${CSS.escape(id)}"]:not(.say)`)?.focus({ preventScroll: true });
}
async function askTalk(question) {
  const q = question.trim();
  if (!talk.id || !q || talk.asking) return;
  talk.asking = true;
  sayInBox('', true);
  try {
    const r = await api('/api/ask', { method: 'POST', body: JSON.stringify({ worker: talk.id, question: q }) });
    const j = await r.json();
    sayInBox(r.ok ? j.text : `I can't answer right now: ${j.error}.`);
    if (r.ok) $('talkText').value = '';
  } catch { sayInBox("I can't answer right now: the hub isn't reachable."); }
  talk.asking = false;
}
$('talkAsk').addEventListener('submit', (e) => { e.preventDefault(); askTalk($('talkText').value); });
$('talk').addEventListener('click', (e) => { const q = e.target.closest('[data-q]')?.dataset.q; if (q) askTalk(q); });
$('talkClose').addEventListener('click', closeTalk);
$('talk').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTalk(); });
$('scene').addEventListener('click', (e) => {
  if (office.editing || e.target.closest('#talk')) return;
  const id = e.target.closest('[data-worker]:not(.say)')?.dataset.worker;
  if (id) openTalk(id); else closeTalk();
});
$('scene').addEventListener('keydown', (e) => {
  if (office.editing || (e.key !== 'Enter' && e.key !== ' ')) return;
  const id = e.target.closest?.('[data-worker]:not(.say)')?.dataset.worker;
  if (id && !e.target.closest('#talk')) { e.preventDefault(); openTalk(id); }
});

// ---------- answering permission requests from the web ----------
const watchId = sessionStorage.getItem('ao-watch') || (() => {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem('ao-watch', id); return id;
})();
let control = { canControl: false, approvals: false };
let asks = [];
async function loadControl() {
  try { control = await getJson('/api/control'); } catch { control = { canControl: false, approvals: false }; }
  $('keyCard').hidden = control.canControl || !control.approvals;
  return control;
}
async function loadAsks() {
  if (!control.canControl || !control.approvals) { $('asksCard').hidden = true; return; }
  try {
    const r = await api(`/api/permissions?watch=${watchId}`);
    if (r.status === 403) { await loadControl(); return; }
    asks = (await r.json()).asks || [];
  } catch { return; }
  renderAsks();
}
function renderAsks() {
  const card = $('asksCard');
  const open = asks.filter((a) => a.expires > Date.now());
  card.hidden = !open.length;
  if (!open.length) return;
  $('asksCount').textContent = `${open.length} waiting`;
  const keep = new Set(open.map((a) => a.id));
  const list = $('asksList');
  list.querySelectorAll('.ask').forEach((el) => { if (!keep.has(el.dataset.id)) el.remove(); });
  for (const a of open) {
    if (list.querySelector(`.ask[data-id="${CSS.escape(a.id)}"]`)) continue;
    const p = office.personaFor(a.agent || 'claude-code');
    const el = document.createElement('div');
    el.className = 'ask'; el.dataset.id = a.id;
    el.innerHTML = `<div><b>${esc(p.title)}</b> wants to use <b>${esc(a.tool || 'a tool')}</b>${a.project ? ` in ${esc(a.project)}` : ''}<br><span class="muted" style="font-size:13px">${esc(a.machine)} · <span data-left></span></span></div>
      ${a.preview ? `<pre>${esc(a.preview)}</pre>` : ''}
      <div class="btns"><button type="button" class="btn primary" data-answer="allow">Allow once</button><button type="button" class="btn" data-answer="deny">Deny</button></div>
      <p class="muted" data-note style="margin:0;font-size:13px"></p>`;
    list.appendChild(el);
  }
  tickAsks();
}
function tickAsks() {
  for (const el of $('asksList').querySelectorAll('.ask')) {
    const a = asks.find((x) => x.id === el.dataset.id);
    if (!a) continue;
    const s = Math.round((a.expires - Date.now()) / 1000);
    const left = el.querySelector('[data-left]');
    if (left) left.textContent = s > 0 ? `${s}s left, then it asks in the terminal` : 'Gone back to the terminal';
    if (s <= 0) el.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  }
}
setInterval(tickAsks, 1000);
$('asksList').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-answer]');
  if (!b) return;
  const el = b.closest('.ask');
  el.querySelectorAll('button').forEach((x) => { x.disabled = true; });
  const note = el.querySelector('[data-note]');
  try {
    const r = await api(`/api/permissions/${encodeURIComponent(el.dataset.id)}`, { method: 'POST', body: JSON.stringify({ behavior: b.dataset.answer }) });
    if (r.status === 404) note.textContent = 'Already answered or back in the terminal.';
    else if (!r.ok) throw new Error(String(r.status));
    else note.textContent = b.dataset.answer === 'allow' ? 'Allowed.' : 'Denied.';
    setTimeout(loadAsks, 1200);
  } catch {
    note.textContent = 'The hub didn\'t take that. Answer in the terminal instead.';
    el.querySelectorAll('button').forEach((x) => { x.disabled = false; });
  }
});
$('keyForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = $('keyInput').value.trim();
  if (!v) return;
  localStorage.setItem('ao-key', v);
  $('keyInput').value = '';
  await loadControl();
  $('keyNote').textContent = control.canControl ? 'Key saved. You can answer and decorate from this screen.' : 'That key didn\'t work. Check it against the file on the MSI.';
  if (control.canControl) { startOffice(); loadAsks(); }
});
setInterval(loadAsks, 20_000); // also keeps this screen counted as one that can answer

// ---------- stats and costs ----------
const PERIODS = [['1d', '1D', 'Last 24 hours', 'hour'], ['3d', '3D', 'Last 3 days', '6 hours'], ['7d', '7D', 'Last 7 days', 'day'], ['1m', '1M', 'Last 30 days', 'day'], ['1y', '1Y', 'Last 12 months', 'month']];
function meterList(el, list, total, tint) {
  const top = list.slice(0, 6);
  $(el).innerHTML = top.length ? top.map((r) => {
    const pct = total ? Math.round((r.tokens / total) * 100) : 0;
    return `<div style="display:flex;flex-direction:column;gap:4px"><div class="line"><span>${esc(r.name)}</span><span class="muted">${fmtTok(r.tokens)}${r.cost ? ', ' + fmtCost(r.cost) : ''}</span></div><div class="meter"><div style="width:${pct}%;background:${tint(r)}"></div></div></div>`;
  }).join('') : '<div class="empty">Nothing yet.</div>';
}
async function loadSummary() {
  const s = await getJson(`/api/summary?period=${period}`);
  const def = PERIODS.find((p) => p[0] === period) || PERIODS[2];
  $('periods').innerHTML = PERIODS.map(([k, label]) => `<button type="button" data-p="${k}" aria-pressed="${k === period}">${label}</button>`).join('');
  $('periodName').textContent = def[2];
  $('unit').textContent = `Tokens per ${def[3]}`;
  const t = s.totals;
  const cachePct = t.tokens ? Math.round((t.cachedTokens / t.tokens) * 100) : 0;
  const stats = [
    ['Tokens', fmtTok(t.tokens), `${cachePct}% read from cache`],
    ['API-equivalent cost', fmtCost(t.cost), t.costKnown ? 'not what you pay on Pro' : 'plus Hermes tokens with no price', 'var(--cyan)'],
    ['Sessions', String(t.sessions), `${t.prompts} prompt${t.prompts === 1 ? '' : 's'} sent`],
    ['Active hours', String(t.activeHours), `across ${t.projects} project${t.projects === 1 ? '' : 's'}`],
    ['Tool calls', String(t.toolCalls), 'counted from hooks'],
    ['Subagent runs', String(t.subagentRuns), 'helpers that joined a desk'],
  ];
  $('stats').innerHTML = stats.map(([l, v, sub, c]) => `<div class="stat"><div class="l">${l}</div><div class="v" style="color:${c || 'var(--text)'}">${esc(v)}</div><div class="s">${esc(sub)}</div></div>`).join('');
  const max = Math.max(1, ...s.buckets.map((b) => b.tokens));
  const last = s.buckets.length - 1;
  const n = s.buckets.length, W = 1000, H = 220, pad = 16;
  const xs = (i) => ((i + 0.5) / n) * W;
  const ys = (v) => H - pad - (v / max) * (H - 2 * pad);
  const pts = s.buckets.map((b, i) => [xs(i), ys(b.tokens)]);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = `${line} L${xs(last).toFixed(1)} ${H} L${xs(0).toFixed(1)} ${H} Z`;
  const hits = s.buckets.map((b, i) => `<rect x="${(i / n) * W}" y="0" width="${W / n}" height="${H}" fill="transparent"><title>${esc(b.label)}: ${fmtTok(b.tokens)} tokens${b.cost ? ', ' + fmtCost(b.cost) : ''}</title></rect>`).join('');
  const dots = s.buckets.map((b, i) => (n <= 16 || i === last) ? `<span class="pt${i === last ? ' last' : ''}" style="left:${((i + 0.5) / n) * 100}%;top:${(pts[i][1] / H) * 100}%"></span>` : '').join('');
  $('chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Tokens over time"><path class="area" d="${area}"/><path class="ln" d="${line}"/>${hits}</svg>${dots}<span class="ymax">${fmtTok(max)}</span>`;
  const every = Math.ceil(s.buckets.length / 12);
  $('labels').innerHTML = s.buckets.map((b, i) => `<div>${i % every === 0 || i === last ? esc(b.label) : ''}</div>`).join('');
  meterList('byProject', s.byProject, t.tokens, () => 'var(--cyan)');
  meterList('byAgent', s.byAgent, t.tokens, (r) => office.personaFor(r.name.split(' · ')[0]).shirt);
  meterList('byModel', s.byModel, t.tokens, () => 'var(--purple)');
  $('recap').textContent = s.recap;
}
$('periods').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-p]');
  if (!b) return;
  period = b.dataset.p; localStorage.setItem('ao-period', period); loadSummary();
});

// ---------- projects ----------
const STATUS = { active: 'Active', unfinished: 'Unfinished', stale: 'Stale', clean: 'Clean', unknown: 'No git info' };
async function loadProjects() {
  const ps = await getJson('/api/projects');
  $('projects').innerHTML = ps.length ? ps.slice(0, 24).map((p) => {
    const label = p.status === 'stale' && p.days_quiet != null ? `Stale, ${p.days_quiet} days` : STATUS[p.status];
    const facts = [
      esc(p.machine),
      p.last_activity ? `last session ${ago(p.last_activity)} ago` : '',
      p.branch ? `branch ${esc(p.branch)}` : '',
      esc(p.reason),
      p.todos ? `${p.todos} TODO/FIXME` : '',
    ].filter(Boolean);
    return `<div class="card" style="gap:10px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span style="font-weight:600;font-size:16px;overflow-wrap:anywhere">${esc(p.name)}</span><span class="badge ${p.status}">${esc(label)}</span></div>
      <div class="muted" style="font-size:13px;line-height:1.5">${facts.join('<br>')}</div>
      ${p.last_commit_msg ? `<p style="margin:0;font-size:13px;line-height:1.5">Last commit: ${esc(p.last_commit_msg)}</p>` : ''}
      ${p.tokens ? `<div class="muted" style="font-size:12px">${fmtTok(p.tokens)} tokens all time${p.cost ? ', ' + fmtCost(p.cost) : ''}</div>` : ''}</div>`;
  }).join('') : '<div class="empty">Projects appear after the first session.</div>';
}

// ---------- start ----------
async function startOffice() {
  try { const o = await getJson('/api/office'); office.load(o.settings, o.canEdit); } catch { office.load({}, false); }
}
P = await getJson('/api/personas');
office.setPersonas(P);
await loadControl();
await startOffice();
renderLive(await getJson('/api/live'));
showTab();
loadAsks();
const es = new EventSource('/api/stream');
es.addEventListener('live', (e) => renderLive(JSON.parse(e.data)));
es.addEventListener('office', (e) => office.applyRemote(JSON.parse(e.data)));
es.addEventListener('chatter', (e) => { const c = JSON.parse(e.data); if (c.worker !== talk.id) office.say(c); }); // the one you're talking to answers in the dialog
es.onerror = () => { $('updated').textContent = 'Hub not reachable, retrying…'; };
setInterval(() => { if (tab === 'stats') loadSummary(); if (tab === 'projects') loadProjects(); }, 60_000);
setInterval(async () => { P = await getJson('/api/personas'); office.setPersonas(P); }, 300_000);
