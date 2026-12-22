# 故障排查与踩坑记录（全部实测得出）

## 系统环境

- **Smart App Control（Win11）**：会拦截 ONLYOFFICE 未签名组件——现象：`allfontsgen.exe 损坏的映像 0xc0e90002`、`x2t.exe 被 Windows 安全中心阻止`、字体索引永远生不出来。
  解决：`reg add "HKLM\SYSTEM\CurrentControlSet\Control\CI\Policy" /v VerifiedAndReputablePolicyState /t REG_DWORD /d 0 /f` 后**重启**。注意 SAC 关闭不可逆（需重装系统恢复），先评估。
- **PowerShell 脚本编码**：含中文的 .ps1 必须存为 **UTF-8 with BOM**，否则 Windows PowerShell 5.1 按 GBK 解码会吞引号导致"窗口一闪而过"的假象。
- **端口占用**：80 常被 IIS/开发服务器占用 → `install-ds.ps1 -DsPort N`（默认 9980，自动顺延探测）。

## 安装过程

- **提权链**：从普通会话发起安装，子安装器可能再次弹 UAC；超时未确认会**静默失败**（日志停在 "== 1/2"）。直接在管理员 PowerShell 里跑可避免。
- **杀软瞬时锁**：Defender 扫到大 exe 时会以写共享方式占用文件 → 安装器/打包报"正由另一进程使用"。脚本已自动添加排除路径；遇到时稍等重试。
- **服务真实名**：`DsDocServiceSvc` / `DsConverterSvc` / `DsProxySvc`（`ONLYOFFICE*` 只是显示名）。按 `Get-Service -Name ONLYOFFICE*` 查会一无所获。
- **安装器最后一步卡死**：`documentserver-update-securelink.bat` 里 `net stop DsProxySvc` 可能因 nginx 停止卡住 → Setup 无限挂起（服务变幽灵 StopPending）。处理：杀 nginx 与挂起的 `net` 进程 → `sc start DsProxySvc` → `finish-ds.ps1` 收尾。

## 配置

- **持久层是 local.json**：`default.json` 会被重装覆盖；JWT 四密钥（browser/inbox/outbox/session）、`request-filtering-agent.allowPrivateIPAddress=true`（本地 127.0.0.1 存储/回调必需）都写 `config\local.json`（`apply-ds-config.js` 负责）。
- **DS 8.2+ 命令服务地址**：`/command?shardkey=<key>`（旧 `/coauthoring/CommandService.7.2` 已废弃），token 放 JSON body。
- **服务版本**：`services.CoAuthoring.server.port`（默认 8000）是 DocService 内部端口，前端走 nginx 的 DS_PORT。

## DSH 面板插件

- **ctx 服务必须先声明**：client 模块工厂返回 `inject: ['slots','sidebarRightTabs']`——未声明就取 `ctx.xxx` 是**抛异常**（插件页会显示加载错误，不是 undefined）。
- **新装插件必须完全重启 DSH**：boot 图在 Host 启动时组装；页面刷新不产生新插件行。加载失败的原因显示在 设置→插件 页。
- **DocsAPI 与 React 的 DOM 冲突**：`new DocsAPI.DocEditor(id)` 会吞掉占位元素。React 若拥有该节点，卸载时抛 NotFoundError → **整页白屏**。正确姿势：React 只渲染永不下卸的壳 div，占位元素手动 `createElement`/`innerHTML=''`。
- **DSH 会话文件地址格式**：`dsh-resource://file/session/<sessionId>/<相对路径>`——传给后端前剥掉 `session/<id>/` 前缀（服务端也做了兜底）。
- **中文文档 key 的 400**：web-apps 的 socket.io 走版本前缀路径，该 nginx location 变量代理时 `$uri` 解码后的中文被原样拼进转发请求行 → Node 400。**文档 key 必须纯 ASCII**（已实现为 md5 哈希，标题不受影响）。
- **保存回调节奏**：打开即收 status=1；落盘 status=2 常需主动 forcesave 触发；编辑器页关闭时收 status=4/6。

## 字体

- **中文名不匹配 = 版式偏移的头号原因**：docx 声明"仿宋_GB2312/宋体"，而字体内部名是 `FangSong_GB2312/SimSun`。`add-font-aliases.cjs` 向 AllFonts.js 注入中文别名（幂等、自动备份 `.dshbak`）；`install-custom-fonts.ps1` 每次重建索引后自动重放。
- 验证方法：`sdkjs/common/AllFonts.js` 中检索 `["宋体",`；编辑器字体下拉显示中文别名。
- **文档语言/文字校对语言总是英文**：ONLYOFFICE 读 `w:lang/@w:eastAsia`（东亚槽），python-docx 模板与 x2t 往返常把该槽留成 `en-US`（即使 `val` 是 zh-Hans）。用 `set-doc-eastlang.py` 批量修正；编辑器里手动改"文档校对语言"并保存也可持久化到该文件。

## 安全基线（本套件已内置）

- 存储/回调仅监听 127.0.0.1；文档 URL 与回调均带短时效 access_token（JWT HS256，4h）
- 路径 ACL：仅允许 `allowedRoots`（默认 DSH 工作区）内的 `.docx`；拒绝 `~$` 锁文件
- 密钥/运行数据不入库：`mvp/config.json`、`keys.json`、日志均在 .gitignore
