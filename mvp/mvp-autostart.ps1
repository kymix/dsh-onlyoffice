# Hidden launcher for the ONLYOFFICE MVP storage/callback service (used by the logon scheduled task).
# Skips if an instance is already listening on the configured port.
$root = $PSScriptRoot
$node = if (Test-Path (Join-Path $root '..\runtime\node.exe')) { (Join-Path $root '..\runtime\node.exe') } else { (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) { exit 0 }
try {
  $r = Invoke-WebRequest 'http://127.0.0.1:9000/api/beat?e=probe&addr=health' -UseBasicParsing -TimeoutSec 3
  if ($r.StatusCode -eq 200) { exit 0 }  # already running
} catch { }
Start-Process -FilePath $node -ArgumentList ('"' + (Join-Path $root 'server.js') + '"') -WorkingDirectory $root -WindowStyle Hidden
exit 0
