// Cost math shared by the hub and the tests. All prices are $ per million tokens.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const prices = JSON.parse(readFileSync(fileURLToPath(new URL('./prices.json', import.meta.url)), 'utf8'));

export function priceFor(model) {
  if (!model) return null;
  // "anthropic/claude-sonnet-4.5" (provider prefix, dotted version, as some tools write it) -> "claude-sonnet-4-5"
  const id = String(model).toLowerCase().replace(/^.*\//, '').replace(/\[.*\]$/, '').replace(/-\d{8}$/, '')
    .replace(/(\d)\.(\d)/g, '$1-$2');
  if (prices.models[id]) return prices.models[id];
  for (const [prefix, target] of prices.prefixes) if (id.startsWith(prefix)) return prices.models[target];
  return null;
}

// usage: { input, output, cacheRead, cacheWrite5m, cacheWrite1h }
export function costOf(model, u) {
  const p = priceFor(model);
  if (!p) return null; // unknown model (Hermes on a non-Claude model, etc.): tokens only
  return ((u.input || 0) * p.input + (u.output || 0) * p.output + (u.cacheRead || 0) * p.cacheRead +
    (u.cacheWrite5m || 0) * p.cacheWrite5m + (u.cacheWrite1h || 0) * p.cacheWrite1h) / 1e6;
}
