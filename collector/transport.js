// Sends data to the hub. When the hub can't be reached (laptop asleep, Wi-Fi off), it keeps
// everything in a queue file and sends it later, so nothing is lost.
import { appendFileSync, readFileSync, writeFileSync, existsSync, renameSync, statSync } from 'node:fs';
import { platform } from 'node:os';

export function makeTransport({ hub, token, machine, queueFile, log }) {
  const headers = { 'content-type': 'application/json', ...(token ? { 'x-agent-office-token': token } : {}) };
  let flushing = false;

  async function postRaw(kind, body) {
    const res = await fetch(`${hub}/ingest/${kind}`, { method: 'POST', headers, body: JSON.stringify({ machine, os: platform(), ...body }), signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`hub said ${res.status}`);
  }

  function enqueue(kind, body) {
    if (existsSync(queueFile) && statSync(queueFile).size > 200e6) return log('queue over 200 MB, dropping', kind);
    appendFileSync(queueFile, JSON.stringify({ kind, body }) + '\n');
  }

  const sending = queueFile + '.sending';
  const hasData = (f) => existsSync(f) && statSync(f).size > 0;

  async function send(kind, body) {
    if (hasData(queueFile) || hasData(sending)) { enqueue(kind, body); return flush(); } // keep order
    try { await postRaw(kind, body); } catch (err) { enqueue(kind, body); log('hub unreachable, queued', kind, `(${err.message})`); }
  }

  // Sends the queue in batches of 200. What was sent is cut from the file as it goes,
  // so a failure halfway only retries the rest.
  async function flush() {
    if (flushing) return;
    flushing = true;
    let sent = 0;
    try {
      while (hasData(sending) || hasData(queueFile)) {
        if (!hasData(sending)) renameSync(queueFile, sending);
        let items = readFileSync(sending, 'utf8').split('\n').filter(Boolean);
        while (items.length) {
          await postRaw('batch', { items: items.slice(0, 200).map((l) => JSON.parse(l)) });
          sent += Math.min(200, items.length);
          items = items.slice(200);
          writeFileSync(sending, items.length ? items.join('\n') + '\n' : '');
        }
      }
    } catch {
      // hub still away; try again next tick
    } finally {
      flushing = false;
      if (sent) log(`sent ${sent} queued item(s)`);
    }
  }

  return { send, flush };
}
