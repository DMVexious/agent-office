# Updates Agent Office from GitHub and restarts it. Your settings and data in %USERPROFILE%\.agent-office stay as they are.
#   powershell -ExecutionPolicy Bypass -File setup\windows\update-office.ps1
#   add -ShareWithPi if you start the office that way
param([switch]$ShareWithPi)
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $root
if (-not (Test-Path (Join-Path $root '.git'))) { Write-Error 'This folder is not a git clone of the Agent Office repo, so there is nothing to pull. See "Updating" in the README.'; exit 1 }
$before = (git rev-parse HEAD).Trim()
git pull --ff-only
if ($LASTEXITCODE -ne 0) { Write-Error 'git pull failed. Nothing was changed or restarted.'; exit 1 }
$after = (git rev-parse HEAD).Trim()
if ($before -eq $after) { Write-Host 'Already up to date.' } else { git log --oneline "$before..$after" }
# Re-apply the hooks in case they changed. It keeps your choices (like web approvals) and saves a backup before any change.
node (Join-Path $root 'setup\install.js') --no-agents --no-config
$args = @('-ExecutionPolicy', 'Bypass', '-File', (Join-Path $root 'setup\windows\start-office.ps1'), '-NoBrowser')
if ($ShareWithPi) { $args += '-ShareWithPi' }
powershell @args
