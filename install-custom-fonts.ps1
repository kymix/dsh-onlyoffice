# Drop-in font installer for ONLYOFFICE Document Server.
# Put .ttf/.otf/.ttc files into fonts-incoming\, then run this script AS ADMINISTRATOR:
#   powershell -ExecutionPolicy Bypass -File install-custom-fonts.ps1
# It copies them to DS custom-fonts, regenerates AllFonts.js and restarts DS services.
param([string]$Incoming = (Join-Path $PSScriptRoot 'fonts-incoming'))
$ErrorActionPreference = 'Stop'
if (-not (New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error 'Please run as Administrator'; exit 1
}
$custom = Join-Path $env:ProgramData 'ONLYOFFICE\Data\custom-fonts'
New-Item -ItemType Directory -Force -Path $custom | Out-Null
New-Item -ItemType Directory -Force -Path $Incoming | Out-Null
# 自动解压 fonts-incoming 里的字体 zip（tar 优先：正确处理中文文件名；失败回退 Expand-Archive）
foreach ($z in @(Get-ChildItem $Incoming -Filter *.zip -File)) {
  Write-Output "unzipping: $($z.Name)"
  tar.exe -xf $z.FullName -C $Incoming 2>$null
  if ($LASTEXITCODE -ne 0) { Expand-Archive $z.FullName -DestinationPath $Incoming -Force }
}
$fonts = @(Get-ChildItem $Incoming -Recurse -Include *.ttf, *.ttc, *.otf -File)
if (-not $fonts.Count) { Write-Output "no font files in $Incoming - put some and re-run"; exit 0 }
$changed = $false
foreach ($f in $fonts) {
  $dest = Join-Path $custom $f.Name
  $same = (Test-Path $dest) -and ((Get-FileHash $f.FullName).Hash -eq (Get-FileHash $dest).Hash)
  if ($same) { "skip (same): $($f.Name)"; continue }
  Copy-Item $f.FullName $dest -Force
  "installed: $($f.Name) ($([math]::Round($f.Length/1MB,1)) MB)"
  $changed = $true
}
if (-not $changed) { Write-Output 'nothing new to regenerate.'; exit 0 }
$bat = Join-Path $env:ProgramFiles 'ONLYOFFICE\DocumentServer\bin\documentserver-generate-allfonts.bat'
Write-Output 'regenerating AllFonts.js (restarts DS services)...'
Push-Location (Split-Path $bat)
& $bat
Pop-Location
# keep Chinese family-name aliases after every AllFonts regeneration
$nodeExe = Join-Path $PSScriptRoot 'runtime\node.exe'
if (-not (Test-Path $nodeExe)) { $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source }
$aliasJs = Join-Path $PSScriptRoot 'add-font-aliases.cjs'
$allFonts = Join-Path $env:ProgramFiles 'ONLYOFFICE\DocumentServer\sdkjs\common\AllFonts.js'
if ($nodeExe -and (Test-Path $aliasJs) -and (Test-Path $allFonts)) {
  Write-Output 're-applying Chinese font aliases...'
  & $nodeExe $aliasJs $allFonts
}
Write-Output 'DONE. Reload editor page to see new fonts.'
