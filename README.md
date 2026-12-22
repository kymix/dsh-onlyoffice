# dsh-onlyoffice — DSH 侧栏 × ONLYOFFICE 实时编辑 Word 文档的离线部署套件

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的右侧辅助栏里**实时编辑 Word（.docx）文档**，同时智能体读写同一份工作区文件——人改智能体立即可见，智能体改浏览器即时刷新。编辑器使用自托管的 ONLYOFFICE Document Server，**全程本机/内网运行，数据不出域**。

```
┌─ DSH 右侧栏标签（panel 插件，接管 *.docx 打开路由）
│     └─ iframe: ONLYOFFICE 编辑器
├─ ONLYOFFICE Document Server（Windows 服务，默认端口 9980，可配）
│     ├─ 存储/回调：宿主插件内嵌 HTTP 服务（127.0.0.1:9000）
│     └─ 已签发文档 key 持久化（keys.json，重启不漂移）
└─ 工作区 .docx = 单一事实源 ⇄ 智能体文件工具 ⇄ DSH 会话
```

## 特性

- **一条龙离线安装**：`install-ds.ps1`（依赖→主程序→JWT→服务启动，支持 `-DsPort`，占用自动顺延）
- **DSH 面板插件**（`panel/`）：以"扩展档"标签类型接管 docx 打开路由；React 安全挂载（规避 DocsAPI DOM 所有权冲突）；keepMounted 会话不断线
- **智能体协作工具** `onlyoffice_doc`（forcesave/status）+ CLI `mvp/docctl.js`
- **中文公文字体支持**：一键装字体（`fonts-incoming/` → `install-custom-fonts.ps1`）+ 18 条中文名字体别名自动注入（解决"文档声明 宋体/仿宋_GB2312 而字体内部名是 SimSun/FangSong_GB2312"导致的版式偏移）
- **编辑器插件服务端预装**：`fetch-plugins.js` + `install-ds-plugins.ps1`（Draw.io/Zotero/Highlight Code 等，不随本仓库分发）
- **安全边界**：路径 ACL（仅允许根内 .docx）、每请求 JWT（含 access_token 校验）、拒绝 `~$` 锁文件、密钥不入库

## 快速开始（Windows 目标机）

要求：64 位 Windows 10 1809+/Server 2016+，内存 ≥4GB，磁盘 ≥40GB；Win11 需关闭 Smart App Control（见 `docs/TROUBLESHOOTING.md`）。

```powershell
node download.js                    # 1) 拉取 ONLYOFFICE 官方 Windows 安装包（可换离线拷贝）
.\install-ds.ps1                    # 2) 管理员运行：一条龙安装（默认端口 9980）
node mvp\server.js                  # 3) 可选：独立服务模式（默认由 DSH 宿主插件内嵌提供）
# 4) DSH：设置→插件→添加插件 → 选择本目录的 panel\ → 完全重启 DSH
# 5) 打开任意工作区 .docx → 右侧栏直接进入 ONLYOFFICE 编辑
```

字体验证：`node font-dl.js` 从公开的政务下载中心（晋城市财政局）拉取 11 款常用公文字体包 → 管理员运行 `install-custom-fonts.ps1`（自动解压、安装、重建索引、注入中文名别名）。也可自备授权字体放入 `fonts-incoming\`。

文档语言：ONLYOFFICE 的"文档/文字语言"读取 OOXML 的 `w:lang/@w:eastAsia`（东亚语言槽）。python-docx 生成的文档常见 `val=zh-Hans` 但 `eastAsia=en-US` 的错位，导致编辑器每次打开"文档校对语言"都显示英文、中文按英文规则校对。修复：`python set-doc-eastlang.py <docx|目录>`（幂等、自动备份、跳过锁定文件）。新生成的文档建议直接声明 `eastAsia="zh-CN"`。

## 目录结构

```
├── install-ds.ps1 / install-stage2.ps1 / finish-ds.ps1   安装与收尾
├── install-custom-fonts.ps1 / add-font-aliases.cjs       字体 + 中文名别名
├── install-ds-plugins.ps1 / fetch-plugins.js             编辑器插件服务端预装
├── apply-ds-jwt*  apply-ds-config.js / run-sync.ps1      DS 配置同步（local.json 持久层）
├── download.js / font-dl.js / fetch-plugins.js         安装包/公文字体/插件获取器（二进制一律不入库）
├── mvp/          server.js 独立服务 + lib + docctl + test-loop（离线自测）
├── panel/        DSH bundle（Host 内嵌服务 + 工具注册 + Client 标签类型）
└── docs/TROUBLESHOOTING.md   实测踩坑全记录（必读）
```

## 智能体协作协议（重要）

ONLYOFFICE 的 co-editing 只解决**多人**协同；智能体与编辑器**不可同时写**同一文件。约定：
1. 智能体改文档前先 `forcesave`（工具或 `node mvp\docctl.js forcesave <文档名>`）让编辑器落盘；
2. 编辑器的空闲自动保存在部分部署下**不可靠**，验证写回一律主动 forcesave；
3. 文件 mtime 变化 → 版本 key 变化 → 编辑器重新加载即见新版（key 已持久化，跨重启稳定）。

## 许可与合规

本仓库代码 MIT（见 `LICENSE`）。ONLYOFFICE Docs 为 AGPLv3；中文字体（方正/中易 GB2312 等）为商业授权字体，本仓库不内置，`font-dl.js` 默认指向地方政务公开下载中心，使用者须自行确认授权范围。部署到内网涉密环境前请完成本单位合规评审。

## 已知限制

- 严格公文以 Word/WPS 终检为准（排版引擎级差异：docGrid 行网格、分散对齐等）
- 面板编辑器地址当前固定 127.0.0.1:9000（规划读取插件 Config）
- 仅 .docx；表格/演示可按同模式扩展
