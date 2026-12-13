# Starts the Agent Office hub and collector in the background on Windows, then opens the dashboard.
#   powershell -ExecutionPolicy Bypass -File setup\windows\start-office.ps1
#   add -ShareWithPi to let the Raspberry Pi send its sessions here (needs a token, see README)
#   add -Stop to stop both
param([switch]$ShareWithPi, [switch]$Stop, [switch]$NoBrowser)

$root   = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$office = Join-Path $env:USERPROFILE '.agent-office'
New-Item -ItemType Directory -Force -Path $office | Out-Null
$pidFile = Join-Path $office 'office.pids'

if (Test-Path $pidFile) {
  foreach ($id in Get-Content $pidFile) { Stop-Process -Id $id -ErrorAction SilentlyContinue }
  Remove-Item $pidFile
}
if ($Stop) { Write-Host 'Agent Office stopped.'; exit }

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Error 'Node.js was not found. Install Node 22.13 or newer from nodejs.org.'; exit 1 }

$cfgFile = Join-Path $office 'collector.json'
$token = ''
if (Test-Path $cfgFile) { $token = (Get-Content $cfgFile -Raw | ConvertFrom-Json).token }
if ($ShareWithPi -and -not $token) { Write-Error 'Set a "token" in collector.json before sharing with the Pi (node setup\install.js --new-token makes one).'; exit 1 }

$env:AGENT_OFFICE_TOKEN = $token
$env:HOST = if ($ShareWithPi) { '0.0.0.0' } else { '127.0.0.1' }
$env:NODE_NO_WARNINGS = '1'

$hub = Start-Process -FilePath $node -ArgumentList "`"$root\hub\hub.js`"" -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput (Join-Path $office 'hub.log') -RedirectStandardError (Join-Path $office 'hub.err.log')
Start-Sleep -Seconds 1
$col = Start-Process -FilePath $node -ArgumentList "`"$root\collector\collector.js`"" -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput (Join-Path $office 'collector.log') -RedirectStandardError (Join-Path $office 'collector.err.log')
Set-Content $pidFile @($hub.Id, $col.Id)

Write-Host "Agent Office is running: http://localhost:7777  (logs in $office)"
if ($ShareWithPi) { Write-Host 'Sharing with the Pi on port 7777. If the Pi can''t connect, allow it through the firewall once (README, step 3 of "Setup on the Raspberry Pi").' }
if (-not $NoBrowser) { Start-Process 'http://localhost:7777' }
