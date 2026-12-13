#!/usr/bin/env node
// Claude Code PermissionRequest hook: lets you answer "Allow?" from the Agent Office dashboard.
//
// It sends the request (tool name and a short preview, such as the command) to the local collector,
// which asks the hub. If you press Allow or Deny on the dashboard, this prints that decision for
// Claude Code. If nobody answers in time, no dashboard with controls is open, or anything fails,
// it prints nothing and exits 0, and Claude Code shows its usual prompt in the terminal.
// setup/install.js --web-approvals registers it (not async, so Claude Code waits for it).
import { previewOf } from '../shared/preview.js';

const url = process.env.AGENT_OFFICE_COLLECTOR_PERMISSION || 'http://127.0.0.1:7788/permission';
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; if (input.length > 4e6) process.exit(0); });
process.stdin.on('end', async () => {
  try {
    const h = JSON.parse(input);
    if (h.hook_event_name && h.hook_event_name !== 'PermissionRequest') process.exit(0);
    const request = {
      session_id: h.session_id, cwd: h.cwd, tool_name: h.tool_name, permission_mode: h.permission_mode,
      preview: previewOf(h.tool_name, h.tool_input), ts: Date.now(),
    };
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(110_000) });
    const out = res.ok ? await res.json() : {};
    if (out.decision === 'allow') {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } }));
    } else if (out.decision === 'deny') {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'Denied from the Agent Office dashboard.' } } }));
    }
  } catch { /* no collector, hub away, or bad input: leave it to the terminal prompt */ }
  process.exit(0);
});
