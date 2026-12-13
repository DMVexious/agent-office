// Web control for the dashboard: who may change things, the office's look, and answers to
// Claude Code permission requests from the browser.
//
// Who may change things: a browser on this machine (loopback) can, and any other browser
// (phone, the Pi, another laptop over Tailscale) needs the control key from
// ~/.agent-office/control-key. Requests must come from the dashboard's own page (Origin check)
// and name this hub by an address, localhost or a Tailscale name (Host check), so another
// website open in your browser can't use these endpoints.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, renameSync, chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';

export const THEMES = ['night', 'day', 'retro'];
export const FLOORS = ['checker', 'wood', 'carpet'];
export const ACCESSORIES = ['none', 'headset', 'headphones', 'glasses', 'cap', 'beanie', 'hardhat', 'beret', 'binoculars', 'bowtie', 'visor', 'bandana', 'crown'];

export function makeControl({ cfg = {}, dir, log = () => {}, onChange = () => {} }) {
  mkdirSync(dir, { recursive: true });
  // ---------- key ----------
  const keyFile = join(dir, 'control-key');
  let key = cfg.key || '';
  if (!key) {
    if (existsSync(keyFile)) key = readFileSync(keyFile, 'utf8').trim();
    else {
      key = randomBytes(18).toString('base64url');
      writeFileSync(keyFile, key + '\n');
      try { chmodSync(keyFile, 0o600); } catch { /* Windows */ }
      log(`made a control key in ${keyFile}`);
    }
  }
  const extraHosts = new Set((cfg.allowedHosts || []).map((h) => String(h).toLowerCase()));
  const me = hostname().toLowerCase();

  const hostOk = (req) => {
    const h = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    if (!h) return false;
    if (h === 'localhost' || h === me || h === `${me}.local` || h.endsWith('.ts.net') || extraHosts.has(h)) return true;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true; // an IP address can't be a rebinding trick
    if (/^\[[0-9a-f:.]+\]$/.test(h)) return true;
    return false;
  };
  const loopback = (req) => /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress || '');
  const keyOk = (req) => {
    const given = Buffer.from(String(req.headers['x-ao-key'] || ''));
    const want = Buffer.from(key);
    return given.length === want.length && timingSafeEqual(given, want);
  };
  // For changes: the request must come from the dashboard page itself.
  const originOk = (req) => {
    const o = req.headers.origin;
    if (!o) return false;
    try { return new URL(o).host.toLowerCase() === String(req.headers.host || '').toLowerCase(); } catch { return false; }
  };
  const canRead = (req) => hostOk(req) && (loopback(req) || keyOk(req));
  const canWrite = (req) => canRead(req) && originOk(req);
  const why = (req) => (!hostOk(req) ? 'open the dashboard by its address, localhost or Tailscale name'
    : !(loopback(req) || keyOk(req)) ? 'needs the control key' : 'request did not come from the dashboard');

  // ---------- office look ----------
  const officeFile = join(dir, 'office.json');
  let office = existsSync(officeFile) ? safeJson(readFileSync(officeFile, 'utf8')) : {};
  function cleanOffice(o = {}) {
    const out = {};
    if (THEMES.includes(o.theme)) out.theme = o.theme;
    if (FLOORS.includes(o.floor)) out.floor = o.floor;
    if (o.deco && typeof o.deco === 'object') {
      out.deco = {};
      for (const [k, v] of Object.entries(o.deco).slice(0, 60)) if (/^[a-z0-9-]{1,24}$/.test(k)) out.deco[k] = Boolean(v);
    }
    if (o.pos && typeof o.pos === 'object') {
      out.pos = {};
      for (const [k, v] of Object.entries(o.pos).slice(0, 600)) {
        if (k.length > 120 || !v || !Number.isFinite(v.x) || !Number.isFinite(v.y)) continue;
        out.pos[k] = { x: Math.round(Math.max(-50, Math.min(5000, v.x))), y: Math.round(Math.max(-50, Math.min(1000, v.y))) };
      }
    }
    if (o.looks && typeof o.looks === 'object') {
      out.looks = {};
      for (const [k, v] of Object.entries(o.looks).slice(0, 40)) {
        if (!/^[A-Za-z0-9_. -]{1,40}$/.test(k) || !v) continue;
        const l = {};
        if (/^#[0-9a-f]{6}$/i.test(v.shirt || '')) l.shirt = v.shirt;
        if (ACCESSORIES.includes(v.accessory)) l.accessory = v.accessory;
        if (Object.keys(l).length) out.looks[k] = l;
      }
    }
    return out;
  }
  office = cleanOffice(office);
  function saveOffice(o) {
    office = cleanOffice(o);
    writeFileSync(officeFile + '.tmp', JSON.stringify(office, null, 1));
    renameSync(officeFile + '.tmp', officeFile);
    onChange('office');
    return office;
  }

  // ---------- permission requests ----------
  const waitMs = Math.max(5, Math.min(100, Number(cfg.waitSeconds) || 45)) * 1000;
  const enabled = cfg.approvals !== false;
  const asks = new Map();
  const watchers = new Map(); // dashboards that can answer, by a random id they send, with when they last checked
  const WATCH_MS = 90_000;
  const watching = () => { const t = Date.now(); for (const [k, v] of watchers) if (t - v > WATCH_MS) watchers.delete(k); return watchers.size; };
  let seq = 0;

  // Called by the hub for /ingest/permission. Resolves with 'allow', 'deny' or null (no answer: the terminal asks).
  function ask({ machine, request = {} }, signal) {
    if (!enabled) return Promise.resolve({ decision: null, reason: 'web approvals are off in hub.json' });
    if (!watching()) return Promise.resolve({ decision: null, reason: 'no dashboard open with controls' });
    const id = `${Date.now().toString(36)}-${(++seq).toString(36)}-${randomBytes(3).toString('hex')}`;
    const a = {
      id, machine, at: Date.now(), expires: Date.now() + waitMs,
      session_id: str(request.session_id, 80), agent: str(request.agent, 40) || 'claude-code', project: str(request.project, 120),
      tool: str(request.tool_name, 80), preview: str(request.preview, 600), mode: str(request.permission_mode, 30),
    };
    return new Promise((resolve) => {
      const done = (decision, reason) => {
        if (!asks.has(id)) return;
        clearTimeout(a.timer); asks.delete(id); onChange('asks');
        resolve({ decision, reason });
      };
      a.resolve = done;
      a.timer = setTimeout(() => done(null, 'nobody answered in time'), waitMs);
      signal?.addEventListener('abort', () => done(null, 'the session stopped waiting'));
      asks.set(id, a);
      onChange('asks');
    });
  }
  function answer(id, behavior) {
    const a = asks.get(String(id));
    if (!a) return false;
    if (behavior !== 'allow' && behavior !== 'deny') throw new Error('behavior must be allow or deny');
    a.resolve(behavior, 'answered on the dashboard');
    return true;
  }
  const list = () => [...asks.values()].map(({ resolve, timer, ...rest }) => rest).sort((x, y) => x.at - y.at);
  function watch(token) { if (/^[A-Za-z0-9_-]{8,40}$/.test(String(token || ''))) watchers.set(token, Date.now()); }

  return { canRead, canWrite, why, getOffice: () => office, saveOffice, ask, answer, list, watch, watching, count: () => asks.size, enabled, waitMs };
}

const str = (v, n) => (v == null ? '' : String(v).slice(0, n));
function safeJson(s) { try { return JSON.parse(s); } catch { return {}; } }
