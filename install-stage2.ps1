# Stage2: prerequisites already installed - reinstall ONLYOFFICE Document Server main app + JWT sync (run as Administrator)
# Usage:  .\install-stage2.ps1                -> switch frontend port to 9980 (default)
#         .\install-stage2.ps1 -DsPort 80     -> keep/change to specific port (current local box runs on 80)
param([int]$DsPort = 9980)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Start-Transcript -Path (Join-Path $root 'stage2.log') -Force | Out-Null

if (-not (New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error "Please run as Administrator"; exit 1
}
try { Add-MpPreference -ExclusionPath @("$root\installer", "$env:ProgramFiles\ONLYOFFICE", "$env:ProgramData\ONLYOFFICE") } catch { Write-Output "exclusion failed (ignore)" }

$ds = Join-Path $root 'installer\onlyoffice-documentserver.exe'

function PortListeners([int]$p) {
  # netstat works in every shell context (Get-NetTCPConnection may return empty under restricted tokens)
  netstat -ano -p tcp 2>$null | Select-String -Pattern "TCP\s+\S+:$p\s+\S+\s+LISTENING" | ForEach-Object { ($_ -split '\s+')[-1] }
}
# a listener owned by nginx (DS frontend itself) is fine - reinstall reuses the port; anything else is a conflict
foreach ($owner in @(PortListeners $DsPort | Select-Object -Unique)) {
  $pn = (Get-Process -Id $owner -ErrorAction SilentlyContinue).Name
  if ($pn -notmatch 'nginx') { Write-Error "port $DsPort occupied by $pn (PID $owner), choose another with -DsPort N"; exit 1 }
}

# write dsOrigin
$mvpCfgPath = Join-Path $root 'mvp\config.json'
if (Test-Path $mvpCfgPath) {
  $mvpCfg = Get-Content -Raw $mvpCfgPath | ConvertFrom-Json
  $mvpCfg.dsOrigin = "http://localhost:$DsPort"
  [System.IO.File]::WriteAllText($mvpCfgPath, ($mvpCfg | ConvertTo-Json -Depth 10), [System.Text.UTF8Encoding]::new($false))
  Write-Output "mvp/config.json dsOrigin => $($mvpCfg.dsOrigin)"
}

Write-Output "== install Document Server main app on port $DsPort (5-10 min, keep this window open, heartbeat below) =="
$job = Start-Process -FilePath $ds -ArgumentList "/SILENT", "/DS_PORT=$DsPort", "/LOG=`"$root\ds-setup.log`"" -PassThru
$sec = 0
while (-not $job.HasExited) {
  Start-Sleep -Seconds 15; $sec += 15
  Write-Output "  ...installing ${sec}s - keep this window open"
}
Write-Output "== main app exit code: $($job.ExitCode) =="

Get-Service | Where-Object { $_.DisplayName -match 'ONLYOFFICE Document Server' } | Select-Object Name, Status | Format-Table -AutoSize | Out-String | Write-Output

Write-Output "== wait healthcheck =="
$hc = "http://localhost:$DsPort/healthcheck"
$ready = $false
for ($i = 0; $i -lt 48; $i++) {
  try { if ((Invoke-WebRequest $hc -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) { $ready = $true; break } } catch {}
  Start-Sleep -Seconds 5
}
if ($ready) {
  Write-Output "== DS ready, sync JWT (apply-ds-config.js) =="
  & (Join-Path $root 'run-sync.ps1')
  Write-Output "== ALL DONE =="
} else {
  Write-Output "== healthcheck timeout: check ds-setup.log / DS logs, then run run-sync.ps1 as admin =="
}
Stop-Transcript | Out-Null
Read-Host "Press Enter to close" | Out-Null
