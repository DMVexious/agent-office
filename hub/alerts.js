// Alerts when a worker raises its hand: a Claude Code session is waiting for your permission (or, if you
// turn it on, has finished and waits for your next message).
// On Windows it shows a native toast through Windows PowerShell's built-in WinRT classes, so nothing
// extra is installed. Clicking the toast opens the dashboard.
// Settings (~/.agent-office/hub.json): alerts.windows (default true), alerts.whenIdle (default false),
// alerts.command (optional: any program to run instead; it gets AO_TITLE and AO_BODY in its environment).
import { spawn } from 'node:child_process';
import { platform } from 'node:os';

const xml = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

// Windows PowerShell 5.1 (powershell.exe) can load WinRT types; PowerShell 7 can't, so we call powershell.exe.
// The toast is shown under PowerShell's own app id, which Windows already knows, so no app registration is needed.
// Title, text and link come in through environment variables, never pasted into the script.
const PS = `
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$x = New-Object Windows.Data.Xml.Dom.XmlDocument
$x.LoadXml($env:AO_TOAST_XML)
$t = New-Object Windows.UI.Notifications.ToastNotification $x
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show($t)
`;

export function toastXml({ title, body, link }) {
  return `<toast activationType="protocol" launch="${xml(link)}" duration="long"><visual><binding template="ToastGeneric">` +
    `<text>${xml(title)}</text><text>${xml(body)}</text></binding></visual>` +
    `<actions><action content="Open Agent Office" activationType="protocol" arguments="${xml(link)}"/></actions>` +
    `<audio src="ms-winsoundevent:Notification.Reminder"/></toast>`;
}

export function makeAlerts({ cfg = {}, link = 'http://localhost:7777', log = () => {} } = {}) {
  const on = cfg.windows !== false || Boolean(cfg.command);
  const last = new Map(); // session -> time of last alert, so one wait gives one toast
  const COOLDOWN = 60_000;

  function show(title, body) {
    const env = { ...process.env, AO_TITLE: title, AO_BODY: body, AO_LINK: link };
    let child;
    if (cfg.command) {
      child = spawn(cfg.command, cfg.args || [], { env, stdio: 'ignore', windowsHide: true });
    } else if (platform() === 'win32') {
      const encoded = Buffer.from(PS, 'utf16le').toString('base64');
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        { env: { ...env, AO_TOAST_XML: toastXml({ title, body, link }) }, stdio: 'ignore', windowsHide: true });
    } else {
      return log('alert (no desktop alerts on this system):', title, '-', body);
    }
    child.on('error', (err) => log('alert failed:', err.message));
    child.unref();
  }

  // Called by the hub whenever a session's state changes. Only a change into "waiting" (or into "idle"
  // after work, when whenIdle is on) makes a toast.
  function onState({ sessionId, before, after, project, machine, tool, agent }) {
    if (!on || before === after) return false;
    const waiting = after === 'waiting';
    const finished = cfg.whenIdle && after === 'idle' && before === 'working';
    if (!waiting && !finished) return false;
    const t = Date.now();
    if (t - (last.get(sessionId) || 0) < COOLDOWN && !waiting) return false;
    if (waiting && t - (last.get(sessionId + ':w') || 0) < 5_000) return false; // PermissionRequest + Notification arrive together
    last.set(waiting ? sessionId + ':w' : sessionId, t);
    const who = agent === 'claude-code' || !agent ? 'Claude Code' : agent;
    const where = [project, machine].filter(Boolean).join(' on ');
    if (waiting) show(`${who} needs your OK`, `${where || 'A session'} is waiting${tool ? ` to use ${tool}` : ''}.`);
    else show(`${who} finished`, `${where || 'A session'} is waiting for your next message.`);
    return true;
  }

  return { onState, show };
}
