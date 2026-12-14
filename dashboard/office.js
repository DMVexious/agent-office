// The pixel office: rooms, desks, furniture you can drag, decorating, and workers who wander and chat.
import { desk, standing, svgOf, ACCESSORIES } from './sprites.js';
import { DECOR, decorSvg, LIGHT_COLORS } from './decor.js';

const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const ago = (t) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  return s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
};

const SCENE_H = 560, SLOT = 160, HELPER_W = 44, MAX_HELPERS = 3, DESK_TOP = 128;
const ZOOMS = [['S', 1], ['M', 1.35], ['L', 1.7]];
const THEMES = [['night', 'Night'], ['day', 'Day'], ['retro', 'Retro']];
const FLOORS = [['checker', 'Tiles'], ['wood', 'Wood'], ['carpet', 'Carpet']];
const ACC_LABEL = { none: 'Nothing', headset: 'Headset', headphones: 'Headphones', glasses: 'Glasses', cap: 'Cap', beanie: 'Beanie', hardhat: 'Hard hat', beret: 'Beret', binoculars: 'Binoculars', bowtie: 'Bow tie', visor: 'Visor', bandana: 'Bandana', crown: 'Crown' };
const MOVABLE = DECOR.filter((d) => !d.fixed);

export function createOffice({ api, getPersonas }) {
  let P = getPersonas();
  let zoom = Number(localStorage.getItem('ao-zoom')) || 1.35;
  let settings = {};          // theme, floor, deco, pos, looks (same shape the hub keeps in office.json)
  let canSave = false;        // this screen may save to the hub (on the MSI itself, or with the control key)
  let lastLive = null;
  let editing = false;
  let drag = null;            // the drag in progress, if any
  let pendingRender = false;
  let geo = [];               // rooms on screen: { mid, x, w }
  let chatterOn = false;
  let pickedAgent = null;
  const seenHelpers = new Set();
  const walkers = new Map();  // worker id -> { el, x, y, mid, timer }

  // ---------- personas, with the looks chosen in Decorate ----------
  const color = (c) => P.colors?.[c] || c;
  function resolve(p) {
    const shirt = color(p.shirt);
    const accent = color(p.accent || (shirt === color('cyan') ? 'amber' : 'cyan'));
    return { ...p, shirt, hair: color(p.hair), skin: color(p.skin), accent };
  }
  function personaFor(agent, role) {
    // A main session running as one of your agents (project-manager, brainstormer...) looks like that agent.
    const base = (role && P.subagents?.[role]) || P.agents?.[agent] || { ...(P.agents?.unknown || {}), title: agent };
    const look = (role && P.subagents?.[role] ? null : settings.looks?.[agent]) || {};
    return resolve({ ...base, ...(look.shirt ? { shirt: look.shirt } : {}), ...(look.accessory ? { accessory: look.accessory } : {}) });
  }
  const subPersonaFor = (type) => resolve(P.subagents?.[type] || { ...(P.subagents?._default || {}), title: type || 'Subagent' });

  // ---------- which decorations show, and where ----------
  function shown(item, ri, mid, rooms) {
    const v = settings.deco?.[item.id];
    if (v === false) return false;
    if (item.fixed) return true;
    if (item.on(ri, mid)) return true;
    // Turned on by hand but its usual room isn't here (a server rack with no Pi): put it in the first room.
    return v === true && ri === 0 && !rooms.some((r, i) => item.on(i, r.mid));
  }
  function placeOf(item, room, ri) {
    const def = item.at(room.w, ri, room.mid);
    const saved = settings.pos?.[`${room.mid}|${item.id}`];
    const p = saved || def;
    const pw = item.w * item.s, ph = item.h * item.s;
    return {
      x: Math.round(Math.max(0, Math.min(room.w - pw, p.x))),
      y: Math.round(Math.max(item.wall ? 0 : 118 - ph, Math.min(SCENE_H - ph, p.y))),
      pw, ph,
    };
  }

  // ---------- the scene ----------
  function render(live = lastLive) {
    if (!live) return;
    lastLive = live;
    if (drag) { pendingRender = true; return; }
    const scene = $('scene'), base = $('sceneBase');
    const focusKey = document.activeElement?.dataset?.key;
    const machines = [...new Set([...live.machines.map((m) => m.id), ...live.workers.map((w) => w.machine)])].sort();
    if (!machines.length) machines.push('waiting for a collector');
    const mInfo = Object.fromEntries(live.machines.map((m) => [m.id, m]));
    const order = { waiting: 0, working: 1, idle: 2 };
    const rooms = machines.map((mid) => {
      const ws = live.workers.filter((w) => w.machine === mid).sort((a, b) => order[a.state] - order[b.state] || a.since - b.since);
      const slots = ws.map((w) => SLOT + Math.min(w.subagents.length, MAX_HELPERS) * HELPER_W);
      const idle = ws.filter((w) => w.state === 'idle');
      return { mid, ws, slots, idle, w: Math.max(560, 24 + slots.reduce((a, b) => a + b, 0) + 24, idle.length * 64 + 260) };
    });
    // Stretch the rooms to fill the space on screen at the chosen size.
    const avail = Math.floor((scene.parentElement?.clientWidth || 840) / zoom) - 2;
    const used = rooms.reduce((a, r) => a + r.w, 0) + 12 * (rooms.length - 1);
    if (avail > used) rooms.forEach((r) => { r.w += Math.floor((avail - used) / rooms.length); });
    scene.style.zoom = String(zoom);
    scene.dataset.theme = settings.theme || 'night';
    scene.dataset.floor = settings.floor || 'checker';
    scene.classList.toggle('editing', editing);

    let x = 0, html = '';
    const aria = [];
    geo = [];
    rooms.forEach((room, ri) => {
      const { mid, ws, slots, idle, w: width } = room;
      geo.push({ mid, x, w: width });
      const m = mInfo[mid];
      const signW = Math.min(232, width - 40);
      html += `<div class="wall" style="left:${x}px;width:${width}px"></div>`;
      if (shown(DECOR[0], ri, mid, rooms)) {
        const n = Math.max(6, Math.floor(width / 34));
        html += `<div class="lights" style="left:${x}px;width:${width}px">${Array.from({ length: n }, (_, i) => `<span class="${i % 2 ? 'blink' : 'blink2'}" style="background:${LIGHT_COLORS[i % LIGHT_COLORS.length]}"></span>`).join('')}</div>`;
      }
      html += `<div class="sign" style="left:${x + 20}px;width:${signW}px"><b>${esc(mid)}</b>${m ? `${esc(m.os || '')} · ${m.online ? 'online' : `last seen ${ago(m.last_seen)} ago`}` : 'no data yet'}<br>${ws.length} worker${ws.length === 1 ? '' : 's'} on shift</div>`;
      if (shown(DECOR[1], ri, mid, rooms)) html += `<div class="rug" style="left:${x + 20}px;width:${width - 160}px"></div>`;

      for (const item of MOVABLE) {
        if (!shown(item, ri, mid, rooms)) continue;
        const p = placeOf(item, room, ri);
        const z = item.wall ? 2 : 10 + p.y + p.ph;
        const key = `${mid}|${item.id}`;
        html += `<div class="deco" data-key="${esc(key)}" data-label="${esc(item.label)}" data-rx="${x}" data-rw="${width}" data-wall="${item.wall ? 1 : 0}"` +
          ` style="left:${x + p.x}px;top:${p.y}px;z-index:${z}"${editing ? ` tabindex="0" role="button" aria-label="${esc(item.label)} in ${esc(mid)}. Arrow keys move it."` : ''}>${decorSvg(item, ri)}</div>`;
      }

      let dx = x + 24;
      ws.forEach((w, i) => {
        const p = personaFor(w.agent, w.role);
        const pose = w.state === 'idle' ? 'empty' : w.state;
        html += `<div class="desk" data-worker="${esc(w.id)}" tabindex="0" role="button" aria-label="Talk to ${esc(p.title)}" style="left:${dx}px;top:${DESK_TOP}px;z-index:${10 + DESK_TOP + 120}" title="${esc(p.title)} · ${esc(w.project || '')}">${svgOf(32, 30, 4, desk(p, pose, { screen: w.agent === 'hermes' ? 'chat' : 'code' }))}</div>`;
        if (w.state === 'waiting') html += `<div class="bubble wait bob" style="left:${dx + 52}px;top:98px;z-index:600">?</div>`;
        else if (w.state === 'working' && w.tool) html += `<div class="bubble tool bob" style="left:${dx + 36}px;top:100px;z-index:600">${esc(String(w.tool).slice(0, 14))}</div>`;
        const helpers = w.subagents.slice(0, MAX_HELPERS);
        helpers.forEach((s, hi) => {
          const sp = subPersonaFor(s.type);
          const fresh = !seenHelpers.has(s.id); seenHelpers.add(s.id);
          html += `<div class="${fresh ? 'join' : ''} ${s.state === 'done' ? 'leaving' : ''}" style="left:${dx + 128 + hi * HELPER_W}px;top:164px;z-index:${10 + 164 + 84}" title="${esc(sp.title)}${s.tool ? ' · ' + esc(s.tool) : ''}">${svgOf(14, 28, 3, standing(sp, s.state === 'done' ? 'done' : 'helper'))}</div>`;
        });
        const extra = w.subagents.length - helpers.length;
        const subLine = w.subagents.length ? `<div class="subs">+ ${esc(w.subagents.slice(0, 3).map((s) => subPersonaFor(s.type).title).join(', '))}${extra > 0 ? ` and ${extra} more` : ''}</div>` : '';
        const what = w.state === 'idle' ? `${w.project ? esc(w.project) + '<br>' : ''}${chatterOn ? 'taking a break' : 'on a coffee break'}`
          : `${w.project ? esc(w.project) + '<br>' : ''}${esc(w.detail || (w.state === 'waiting' ? 'waiting on you' : 'working'))}`;
        html += `<div class="tag" style="left:${dx - 8}px;width:${slots[i] - 8}px"><div class="who">${esc(p.title)}</div><div class="what ${w.state === 'waiting' ? 'wait' : ''}">${what}</div>${subLine}</div>`;
        aria.push(`${p.title} ${w.state === 'idle' ? 'on a break' : w.state}${w.project ? ' on ' + w.project : ''}${w.subagents.length ? ` with ${w.subagents.length} subagent(s)` : ''}`);
        dx += slots[i];
      });
      // Idle workers stand by the coffee when the chatty model is off; when it's on they walk around (see syncWalkers).
      if (!chatterOn) idle.forEach((w, i) => {
        const p = personaFor(w.agent, w.role);
        html += `<div data-worker="${esc(w.id)}" tabindex="0" role="button" aria-label="Talk to ${esc(p.title)}" style="left:${x + 40 + i * 64}px;top:368px;z-index:${10 + 368 + 112}" title="${esc(p.title)}">${svgOf(14, 28, 4, standing(p, 'coffee'))}</div>`;
      });
      if (!ws.length) html += `<div class="tag" style="left:${x + 24}px;top:180px;width:${Math.min(360, width - 48)}px"><div class="what">Nobody's in. Workers show up here when a session starts.</div></div>`;
      x += width;
      if (ri < machines.length - 1) { html += `<div class="divider" style="left:${x}px"></div>`; x += 12; }
    });

    scene.style.width = `${Math.max(x, 840)}px`;
    base.innerHTML = html;
    scene.setAttribute('aria-label', aria.length ? `Pixel office. ${aria.join('. ')}.` : 'Pixel office, nobody working right now.');
    renderZoom();
    syncWalkers(live);
    if (focusKey) base.querySelector(`.deco[data-key="${CSS.escape(focusKey)}"]`)?.focus();
  }

  function renderZoom() {
    $('zoom').innerHTML = ZOOMS.map(([k, z]) => `<button type="button" data-z="${z}" aria-pressed="${z === zoom}" aria-label="Office size ${k}">${k}</button>`).join('');
  }
  $('zoom').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-z]');
    if (!b) return;
    zoom = Number(b.dataset.z); localStorage.setItem('ao-zoom', String(zoom));
    render();
  });
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => render(), 150); });

  // ---------- moving furniture (mouse, touch, pen and keyboard) ----------
  function setEditing(on) {
    editing = on;
    $('editBtn').setAttribute('aria-pressed', String(on));
    $('editBtn').textContent = on ? 'Done moving' : 'Move furniture';
    $('editHint').hidden = !on;
    render();
  }
  $('editBtn').addEventListener('click', () => setEditing(!editing));

  function clampTo(el, left, top) {
    const rx = Number(el.dataset.rx), rw = Number(el.dataset.rw);
    const w = el.offsetWidth || el.firstElementChild?.getAttribute('width') || 0;
    const h = el.offsetHeight || el.firstElementChild?.getAttribute('height') || 0;
    const minY = el.dataset.wall === '1' ? 0 : 118 - Number(h); // floor items stand on the floor, against the wall at most
    return {
      left: Math.round(Math.max(rx, Math.min(rx + rw - Number(w), left))),
      top: Math.round(Math.max(minY, Math.min(SCENE_H - Number(h), top))),
    };
  }
  function moveTo(el, left, top) {
    const c = clampTo(el, left, top);
    el.style.left = `${c.left}px`; el.style.top = `${c.top}px`;
    if (el.dataset.wall !== '1') el.style.zIndex = String(10 + c.top + Number(el.offsetHeight || el.firstElementChild?.getAttribute('height') || 0));
    return c;
  }
  function remember(el) {
    const pos = { ...(settings.pos || {}) };
    pos[el.dataset.key] = { x: parseFloat(el.style.left) - Number(el.dataset.rx), y: parseFloat(el.style.top) };
    save({ ...settings, pos });
  }

  const base = $('sceneBase');
  base.addEventListener('pointerdown', (e) => {
    if (!editing || drag) return;
    const el = e.target.closest('.deco');
    if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    el.classList.add('dragging');
    drag = { el, id: e.pointerId, sx: e.clientX, sy: e.clientY, left: parseFloat(el.style.left), top: parseFloat(el.style.top), moved: false };
  });
  base.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    // The scene is drawn with CSS zoom, so a pointer move of N screen pixels is N / zoom scene pixels.
    const dx = (e.clientX - drag.sx) / zoom, dy = (e.clientY - drag.sy) / zoom;
    if (Math.abs(dx) + Math.abs(dy) > 1) drag.moved = true;
    moveTo(drag.el, drag.left + dx, drag.top + dy);
  });
  function endDrag(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const { el, moved } = drag;
    el.classList.remove('dragging');
    el.releasePointerCapture?.(drag.id);
    drag = null;
    if (moved) remember(el);
    if (pendingRender) { pendingRender = false; render(); }
  }
  base.addEventListener('pointerup', endDrag);
  base.addEventListener('pointercancel', endDrag);
  base.addEventListener('lostpointercapture', endDrag);
  base.addEventListener('keydown', (e) => {
    const el = e.target.closest?.('.deco');
    if (!editing || !el) return;
    const step = e.shiftKey ? 32 : 8;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    moveTo(el, parseFloat(el.style.left) + d[0], parseFloat(el.style.top) + d[1]);
    remember(el);
  });

  // ---------- Decorate panel ----------
  $('customBtn').addEventListener('click', () => {
    const open = $('custom').hidden;
    $('custom').hidden = !open;
    $('customBtn').setAttribute('aria-expanded', String(open));
    if (open) renderCustom();
  });
  const agentIds = () => Object.keys(P.agents || {}).filter((a) => a !== 'unknown');
  function renderCustom() {
    if ($('custom').hidden) return;
    const theme = settings.theme || 'night', floor = settings.floor || 'checker';
    $('themeBtns').innerHTML = THEMES.map(([k, l]) => `<button type="button" data-theme="${k}" aria-pressed="${k === theme}">${l}</button>`).join('');
    $('floorBtns').innerHTML = FLOORS.map(([k, l]) => `<button type="button" data-floor="${k}" aria-pressed="${k === floor}">${l}</button>`).join('');
    const rooms = geo.length ? geo : [{ mid: '' }];
    $('decoBtns').innerHTML = DECOR.map((d) => {
      const on = rooms.some((r, i) => shown(d, i, r.mid, rooms));
      return `<button type="button" data-deco="${d.id}" aria-pressed="${on}">${esc(d.label)}</button>`;
    }).join('');
    const ids = agentIds();
    if (!ids.includes(pickedAgent)) pickedAgent = ids[0];
    $('agentBtns').innerHTML = ids.map((a) => `<button type="button" data-agent="${esc(a)}" aria-pressed="${a === pickedAgent}">${esc(P.agents[a].title || a)}</button>`).join('');
    const p = pickedAgent ? personaFor(pickedAgent) : null;
    const swatches = [...new Set(Object.values(P.colors || {}).filter((c) => /^#[0-9a-f]{6}$/i.test(c)))];
    $('shirtBtns').innerHTML = swatches.map((c) => `<button type="button" data-shirt="${c}" style="background:${c}" aria-label="Shirt colour ${c}" aria-pressed="${p && p.shirt.toLowerCase() === c.toLowerCase()}"></button>`).join('');
    $('accBtns').innerHTML = ACCESSORIES.map((a) => `<button type="button" data-acc="${a}" aria-pressed="${p && (p.accessory || 'none') === a}">${ACC_LABEL[a] || a}</button>`).join('');
  }
  $('custom').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    let next = null;
    if (d.theme) next = { ...settings, theme: d.theme };
    else if (d.floor) next = { ...settings, floor: d.floor };
    else if (d.deco) next = { ...settings, deco: { ...(settings.deco || {}), [d.deco]: b.getAttribute('aria-pressed') !== 'true' } };
    else if (d.agent) { pickedAgent = d.agent; renderCustom(); return; }
    else if (d.shirt || d.acc) {
      const looks = { ...(settings.looks || {}) };
      looks[pickedAgent] = { ...(looks[pickedAgent] || {}), ...(d.shirt ? { shirt: d.shirt } : { accessory: d.acc }) };
      next = { ...settings, looks };
    } else if (b.id === 'resetPos') next = { ...settings, pos: {} };
    else if (b.id === 'resetLook') { const looks = { ...(settings.looks || {}) }; delete looks[pickedAgent]; next = { ...settings, looks }; }
    if (next) save(next);
  });

  // ---------- saving ----------
  let saveTimer = null;
  function save(next) {
    settings = next;
    try { localStorage.setItem('ao-office', JSON.stringify(settings)); } catch { /* private mode */ }
    render(); renderCustom();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const note = $('saveNote');
      if (!canSave) { note.textContent = 'Saved on this screen only. Add the control key to save it for every screen.'; return; }
      try {
        const r = await api('/api/office', { method: 'PUT', body: JSON.stringify(settings) });
        if (!r.ok) throw new Error(String(r.status));
        note.textContent = 'Saved for every screen.';
      } catch {
        note.textContent = 'Saved on this screen only. The hub didn\'t take the change.';
      }
    }, 400);
  }
  function load(serverSettings, canEdit) {
    canSave = Boolean(canEdit);
    let local = {};
    try { local = JSON.parse(localStorage.getItem('ao-office') || '{}'); } catch { /* ignore */ }
    settings = canSave ? (serverSettings || {}) : { ...(serverSettings || {}), ...local };
    render(); renderCustom();
  }
  function applyRemote(serverSettings) {
    if (drag || !canSave) return;
    settings = serverSettings || {};
    render(); renderCustom();
  }

  // ---------- wandering and chatter ----------
  function roomOf(mid) { return geo.find((g) => g.mid === mid); }
  function stepWalker(id) {
    const wk = walkers.get(id);
    if (!wk) return;
    if (wk.hold) { wk.timer = setTimeout(() => stepWalker(id), 1000); return; } // stands still while you talk to it
    const g = roomOf(wk.mid);
    if (g) {
      const nx = g.x + 20 + Math.random() * Math.max(40, g.w - 190);
      const ny = 372 + Math.random() * 72;
      const dist = Math.hypot(nx - wk.x, ny - wk.y);
      const secs = Math.max(0.6, dist / 45);
      wk.el.classList.toggle('left', nx < wk.x);
      wk.el.classList.add('moving');
      wk.el.style.transitionDuration = `${secs}s`;
      wk.el.style.left = `${Math.round(nx)}px`; wk.el.style.top = `${Math.round(ny)}px`;
      wk.x = nx; wk.y = ny;
      clearTimeout(wk.stop);
      wk.stop = setTimeout(() => wk.el.classList.remove('moving'), secs * 1000);
      wk.timer = setTimeout(() => stepWalker(id), secs * 1000 + 1500 + Math.random() * 5000);
    }
  }
  function syncWalkers(live) {
    const layer = $('sceneLive');
    const want = chatterOn ? live.workers.filter((w) => w.state === 'idle') : [];
    const ids = new Set(want.map((w) => w.id));
    for (const [id, wk] of walkers) if (!ids.has(id)) { clearTimeout(wk.timer); clearTimeout(wk.stop); wk.el.remove(); walkers.delete(id); }
    want.forEach((w, i) => {
      const p = personaFor(w.agent, w.role);
      let wk = walkers.get(w.id);
      const g = roomOf(w.machine);
      if (!g) return;
      if (!wk) {
        const el = document.createElement('div');
        el.className = 'walker';
        el.dataset.worker = w.id;
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
        wk = { el, x: g.x + 40 + i * 64, y: 380, mid: w.machine };
        el.style.left = `${wk.x}px`; el.style.top = `${wk.y}px`;
        layer.appendChild(el);
        walkers.set(w.id, wk);
        wk.timer = setTimeout(() => stepWalker(w.id), 400 + Math.random() * 2500);
      }
      wk.mid = w.machine;
      // Keep them inside their room if the rooms moved.
      if (wk.x < g.x || wk.x > g.x + g.w - 60) { wk.x = g.x + 40; wk.el.style.transitionDuration = '0s'; wk.el.style.left = `${wk.x}px`; }
      const look = `${p.shirt}|${p.accessory}|${p.title}`;
      if (wk.look !== look) {
        wk.look = look;
        wk.el.title = p.title;
        wk.el.setAttribute('aria-label', `Talk to ${p.title}`);
        wk.el.innerHTML = `${svgOf(14, 28, 4, standing(p, 'coffee'))}<span class="name">${esc(p.title)}</span>`;
      }
    });
  }
  function setChatter(status) {
    const on = Boolean(status?.on);
    const chip = $('chatterChip');
    chip.hidden = !on;
    chip.textContent = on ? `Small talk by ${status.model}` : '';
    if (on !== chatterOn) { chatterOn = on; render(); }
  }
  function say({ worker, text }) {
    const layer = $('sceneLive');
    const from = walkers.get(worker)?.el || $('sceneBase').querySelector(`[data-worker="${CSS.escape(worker)}"]`);
    if (!from || !text) return;
    layer.querySelectorAll(`.say[data-worker="${CSS.escape(worker)}"]`).forEach((b) => b.remove());
    const b = document.createElement('div');
    b.className = 'say';
    b.dataset.worker = worker;
    b.textContent = text;
    const left = parseFloat(from.style.left) || 0, top = parseFloat(from.style.top) || 0;
    b.style.left = `${left - 6}px`;
    b.style.top = `${Math.max(4, top - 62)}px`;
    layer.appendChild(b);
    // A walker carries its bubble along.
    const wk = walkers.get(worker);
    let follow = null;
    if (wk) follow = setInterval(() => {
      const cs = getComputedStyle(wk.el);
      b.style.left = `${(parseFloat(cs.left) || 0) - 6}px`; b.style.top = `${Math.max(4, (parseFloat(cs.top) || 0) - 62)}px`;
    }, 200);
    setTimeout(() => b.classList.add('fade'), 8400);
    setTimeout(() => { clearInterval(follow); b.remove(); }, 9000);
  }

  return {
    render,
    load,
    applyRemote,
    setChatter,
    say,
    setPersonas(p) { P = p; render(); renderCustom(); },
    hold(id, on) { const wk = walkers.get(id); if (wk) wk.hold = on; },
    personaFor,
    get settings() { return settings; },
    get editing() { return editing; },
    setEditing,
    _walkers: walkers,
  };
}
