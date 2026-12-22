# 收尾：终止卡死的安装器、恢复代理服务、同步 JWT、验证（需管理员）
$ErrorActionPreference = 'Continue'
$root = $PSScriptRoot
$log = Join-Path $root 'finish.log'
function L($m) { "$(Get-Date -Format HH:mm:ss) $m" | Tee-Object -FilePath $log -Append }

# 1) 端口 80 归属
$owner = (Get-NetTCPConnection -LocalPort 80 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
if ($owner) {
  $p = Get-Process -Id $owner -ErrorAction SilentlyContinue
  L "端口80 由 PID=$owner $($p.Name) 占用"
  if ($p.Name -match 'nginx') { L "nginx 存活，先保留" }
} else { L "端口80 无监听" }

# 2) 终止卡死的安装器链（只杀 DS 安装器与其 net 子进程）
$targets = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $_.Name -match '^onlyoffice-documentserver' -or ($_.Name -match '^net1?\.exe$' -and $_.CommandLine -match 'DsProxySvc|DocService')
}
foreach ($t in $targets) {
  try { Stop-Process -Id $t.ProcessId -Force -ErrorAction Stop; L "已终止 $($t.Name) PID=$($t.ProcessId)" }
  catch { L "终止失败 $($t.Name) PID=$($t.ProcessId): $($_.Exception.Message)" }
}
Start-Sleep -Seconds 3

# 3) 复位 DsProxySvc：先尝试正常 stop/start；仍 STOP_PENDING 则杀 nginx 后 start
$svc = Get-Service DsProxySvc -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne 'Running') {
  sc.exe stop DsProxySvc | Out-Null; Start-Sleep -Seconds 5
  $svc.Refresh()
  if ($svc.Status -eq 'StopPending') {
    Get-Process nginx -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Kill(); L "已终止 nginx PID=$($_.Id)" } catch {} }
    Start-Sleep -Seconds 3
    sc.exe stop DsProxySvc | Out-Null; Start-Sleep -Seconds 3
  }
  sc.exe start DsProxySvc | Out-Null; Start-Sleep -Seconds 5
  $svc.Refresh(); L "DsProxySvc 状态: $($svc.Status)"
}

# 4) 同步 JWT（复用修正后的脚本）
L "运行 set-ds-jwt.ps1 …"
& (Join-Path $root 'set-ds-jwt.ps1') 2>&1 | ForEach-Object { L "  $_" }

# 5) 最终验证
Start-Sleep -Seconds 3
try { $h = (Invoke-WebRequest "http://localhost/healthcheck" -UseBasicParsing -TimeoutSec 8).StatusCode; L "healthcheck: $h" } catch { L "healthcheck 失败: $($_.Exception.Message)" }
try { $w = Invoke-WebRequest "http://localhost/" -UseBasicParsing -TimeoutSec 8; L "欢迎页: HTTP $($w.StatusCode)" } catch { L "欢迎页失败: $($_.Exception.Message)" }
$cfg = Get-Content -Raw "$env:ProgramFiles\ONLYOFFICE\DocumentServer\config\default.json" | ConvertFrom-Json
$mvp = Get-Content -Raw (Join-Path $root 'mvp\config.json') | ConvertFrom-Json
L "密钥一致: $($cfg.services.CoAuthoring.secret.browser.string -eq $mvp.jwtSecret) (前6位 $($cfg.services.CoAuthoring.secret.browser.string.Substring(0,6)))"
L "== 收尾完成 =="
Read-Host "按回车关闭" | Out-Null
