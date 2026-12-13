#!/usr/bin/env node
// Claude Code hook: forwards the hook's JSON to the local Agent Office collector, then exits.
// It prints nothing, so it never adds anything to Claude's context, and it always exits 0,
// so it can't block or break a session even when the collector isn't running.
// Register it as an async command hook (setup/install.js does this for you).
const url = process.env.AGENT_OFFICE_COLLECTOR || 'http://127.0.0.1:7788/hook';
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; if (input.length > 2e6) process.exit(0); });
process.stdin.on('end', async () => {
  try {
    const h = JSON.parse(input);
    // Keep only what the office needs: no prompts, tool inputs or replies leave this machine's hook.
    const keep = ['session_id', 'cwd', 'hook_event_name', 'source', 'reason', 'tool_name', 'notification_type',
      'agent_id', 'agent_type', 'permission_mode', 'model'];
    const slim = Object.fromEntries(keep.filter((k) => h[k] !== undefined).map((k) => [k, h[k]]));
    slim.ts = Date.now();
    await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(slim), signal: AbortSignal.timeout(1500) });
  } catch { /* collector off or bad input: ignore */ }
  process.exit(0);
});
