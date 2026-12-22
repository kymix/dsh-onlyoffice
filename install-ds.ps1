# Silent install ONLYOFFICE Document Server + MVP config wiring (run as Administrator)
# Usage:  .\install-ds.ps1                 -> frontend port defaults to 9980 (auto-scan forward if occupied)
#         .\install-ds.ps1 -DsPort 8080    -> custom port
param([int]$DsPort = 9980)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Start-Transcript -Path (Join-Path $root 'install.log') -Force | Out-Null
$installer = Join-Path $root 'installer'
$prereq = Join-Path $installer 'onlyoffice-documentserver-prerequisites.exe'
$ds = Join-Path $installer 'onlyoffice-documentserver.exe'

if (-not (New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error "Please run this script as Administrator"; exit 1
}
foreach ($f in @($prereq, $ds)) {
  if (-not (Test-Path $f)) { Write-Error "Missing installer: $f"; exit 1 }
}

function PortListeners([int]$p) {
  # netstat works in every shell context (Get-NetTCPConnection may return empty under restricted tokens)
  netstat -ano -p tcp 2>$null | Select-String -Pattern "TCP\s+\S+:$p\s+\S+\s+LISTENING" | ForEach-Object { ($_ -split '\s+')[-1] }
}
function PortFree([int]$p) { @(PortListeners $p).Count -eq 0 }

# --- port pick: start at $DsPort, scan forward up to +20 ---
$port = $DsPort
for ($i = 0; $i -lt 20; $i++) {
  if (PortFree $port) { break }
  Write-Output "port $port occupied (PID $(PortListeners $port | Select-Object -First 1)), trying $($port + 1)"; $port++
}
if (-not (PortFree $port)) { Write-Error "no free port found from $DsPort"; exit 1 }
Write-Output "== using DS frontend port: $port =="

# --- write dsOrigin into mvp/config.json (single source of truth for editor page / api.js / callbacks) ---
$mvpCfgPath = Join-Path $root 'mvp\config.json'
if (Test-Path $mvpCfgPath) {
  $mvpCfg = Get-Content -Raw $mvpCfgPath | ConvertFrom-Json
} else {
  $mvpCfg = [PSCustomObject]@{ port = 9000; dsOrigin = ''; jwtSecret = 'pending-install' }
}
if (-not $mvpCfg.PSObject.Properties['port']) { $mvpCfg | Add-Member NoteProperty port 9000 }
if (-not $mvpCfg.PSObject.Properties['dsOrigin']) { $mvpCfg | Add-Member NoteProperty dsOrigin '' }
if (-not $mvpCfg.PSObject.Properties['jwtSecret']) { $mvpCfg | Add-Member NoteProperty jwtSecret 'pending-install' }
$mvpCfg.dsOrigin = "http://localhost:$port"
[System.IO.File]::WriteAllText($mvpCfgPath, ($mvpCfg | ConvertTo-Json -Depth 10), [System.Text.UTF8Encoding]::new($false))
Write-Output "mvp/config.json dsOrigin => $($mvpCfg.dsOrigin)"

Write-Output "== 1/4 Defender exclusions + cleanup leftovers =="
try { Add-MpPreference -ExclusionPath @($installer, "$env:ProgramFiles\ONLYOFFICE", "$env:ProgramData\ONLYOFFICE") | Out-Null; Write-Output "Defender exclusions added" } catch { Write-Output "Defender exclusion failed (ignore)" }
foreach ($d in "$env:ProgramFiles\ONLYOFFICE", "$env:ProgramData\ONLYOFFICE") {
  if (Test-Path $d) { Write-Output "clean leftover: $d"; Remove-Item $d -Recurse -Force -ErrorAction Continue }
}

Write-Output "== 2/4 install prerequisites =="
$p1 = Start-Process -FilePath $prereq -ArgumentList "/SILENT", "/LOG=`"$root\pre-req.log`"" -PassThru -Wait
Write-Output "prerequisites exit: $($p1.ExitCode)"

Write-Output "== 3/4 install Document Server (port $port) =="
$p2 = Start-Process -FilePath $ds -ArgumentList "/SILENT", "/DS_PORT=$port", "/LOG=`"$root\ds-setup.log`"" -PassThru -Wait
Write-Output "Document Server exit: $($p2.ExitCode)"

Write-Output "== 4/4 wait healthcheck + JWT sync / securelink / restart =="
$hc = "http://localhost:$port/healthcheck"
$ready = $false
for ($i = 0; $i -lt 48; $i++) {
  try { if ((Invoke-WebRequest $hc -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) { $ready = $true; break } } catch {}
  Start-Sleep -Seconds 5
}
if ($ready) {
  $node = if (Test-Path (Join-Path $root 'runtime\node.exe')) { Join-Path $root 'runtime\node.exe' } else { (Get-Command node -ErrorAction Stop).Source }
  & $node (Join-Path $root 'apply-ds-config.js')
  $bat = "C:\Program Files\ONLYOFFICE\DocumentServer\bin\documentserver-update-securelink.bat"
  if (Test-Path $bat) { Push-Location (Split-Path $bat); & $bat | Out-Null; Pop-Location }
  foreach ($s in Get-Service | Where-Object { $_.DisplayName -match 'ONLYOFFICE Document Server' }) {
    Restart-Service $s.Name -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Seconds 4
  try { Write-Output "healthcheck: $((Invoke-WebRequest $hc -UseBasicParsing -TimeoutSec 10).StatusCode)" } catch { Write-Output "healthcheck failed after restart" }
  Write-Output "ALL DONE. Start MVP: & `"$node`" mvp\server.js  ->  http://127.0.0.1:9000/editor?name=test.docx"
} else {
  Write-Output "DS not responding on port $port within 4min - check ds-setup.log; after manual recovery run run-sync.ps1 (admin) to finish JWT sync"
}
Stop-Transcript | Out-Null
Read-Host "Press Enter to close" | Out-Null
