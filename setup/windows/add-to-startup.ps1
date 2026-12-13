# Makes Agent Office start when you sign in to Windows (a shortcut in your Startup folder).
#   powershell -ExecutionPolicy Bypass -File setup\windows\add-to-startup.ps1 [-ShareWithPi] [-Remove]
param([switch]$ShareWithPi, [switch]$Remove)
$startup = [Environment]::GetFolderPath('Startup')
$link = Join-Path $startup 'Agent Office.lnk'
if ($Remove) { Remove-Item $link -ErrorAction SilentlyContinue; Write-Host 'Removed from startup.'; exit }
$script = Join-Path $PSScriptRoot 'start-office.ps1'
$extra = if ($ShareWithPi) { ' -ShareWithPi' } else { '' }
$shell = New-Object -ComObject WScript.Shell
$s = $shell.CreateShortcut($link)
$s.TargetPath = 'powershell.exe'
$s.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`" -NoBrowser$extra"
$s.WorkingDirectory = $PSScriptRoot
$s.Save()
Write-Host "Agent Office will start when you sign in: $link"
