# Elevated wrapper: Node-based DS config sync (JWT + allowPrivateIPAddress), securelink, restart services.
# Run standalone after a manual DS install, or invoked by install-stage2.ps1.
$ErrorActionPreference = 'Continue'
$root = $PSScriptRoot
Start-Transcript -Path (Join-Path $root 'sync2.log') -Force | Out-Null

$node = if (Test-Path (Join-Path $root 'runtime\node.exe')) { Join-Path $root 'runtime\node.exe' } else { (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) { Write-Error "node not found (runtime\node.exe or PATH)"; exit 1 }

Write-Output "== 1) node apply-ds-config.js =="
& $node (Join-Path $root 'apply-ds-config.js')

Write-Output "== 2) sync securelink storage secret =="
$bat = "C:\Program Files\ONLYOFFICE\DocumentServer\bin\documentserver-update-securelink.bat"
if (Test-Path $bat) { Push-Location (Split-Path $bat); & $bat | Out-Null; Pop-Location; Write-Output "securelink done" } else { Write-Output "securelink bat missing (ignore if not needed)" }

Write-Output "== 3) restart DS services =="
foreach ($s in Get-Service | Where-Object { $_.DisplayName -match 'ONLYOFFICE Document Server' }) {
  Write-Output "restart $($s.Name)"
  Restart-Service $s.Name -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 5

$dsOrigin = 'http://localhost'
try { $dsOrigin = (Get-Content -Raw (Join-Path $root 'mvp\config.json') | ConvertFrom-Json).dsOrigin } catch {}
try { Write-Output "healthcheck ${dsOrigin}/healthcheck : $((Invoke-WebRequest "$dsOrigin/healthcheck" -UseBasicParsing -TimeoutSec 10).StatusCode)" } catch { Write-Output "healthcheck failed: $($_.Exception.Message)" }
Write-Output "SYNC2 DONE"
Stop-Transcript | Out-Null
if ($Host.Name -eq 'ConsoleHost') { Read-Host "Press Enter to close" | Out-Null }
