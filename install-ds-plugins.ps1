# Server-side ONLYOFFICE plugin installer (private distribution, Method 2).
# Put each plugin's folder (must contain config.json) into .\sdkjs-plugins\, then run AS ADMINISTRATOR.
# Copies into %ProgramFiles%\ONLYOFFICE\DocumentServer\sdkjs-plugins\<guid>\ and restarts DS.
$ErrorActionPreference = 'Stop'
if (-not (New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error 'Please run as Administrator'; exit 1
}
$src = Join-Path $PSScriptRoot 'sdkjs-plugins'
$dst = Join-Path $env:ProgramFiles 'ONLYOFFICE\DocumentServer\sdkjs-plugins'
if (-not (Test-Path $src)) { Write-Error "staging dir not found: $src"; exit 1 }
$folders = @(Get-ChildItem $src -Directory)
if (-not $folders.Count) { Write-Output 'no plugin folders staged (put folders with config.json into sdkjs-plugins\)'; exit 0 }
$installed = 0
foreach ($p in $folders) {
  $cfgPath = Join-Path $p.FullName 'config.json'
  if (-not (Test-Path $cfgPath)) { Write-Output "skip (no config.json): $($p.Name)"; continue }
  $cfg = $null
  try { $cfg = Get-Content -Raw $cfgPath -Encoding UTF8 | ConvertFrom-Json } catch { Write-Output "skip (bad config.json): $($p.Name)"; continue }
  $guid = $cfg.guid
  if (-not $guid -and $cfg.baseName) { $guid = $cfg.baseName }
  if (-not $guid) { $guid = $p.Name }
  $target = Join-Path $dst $guid
  if (Test-Path $target) { Remove-Item $target -Recurse -Force }
  Copy-Item $p.FullName $target -Recurse -Force
  "installed: $($p.Name) -> sdkjs-plugins\$guid"
  $installed++
}
if ($installed -gt 0) {
  foreach ($s in Get-Service | Where-Object { $_.DisplayName -match 'ONLYOFFICE Document Server' }) {
    Restart-Service $s.Name -Force -ErrorAction SilentlyContinue
  }
  Write-Output "DS restarted. Reload editor page (Ctrl+F5); plugins appear in Plugins -> Plugin Manager."
}
