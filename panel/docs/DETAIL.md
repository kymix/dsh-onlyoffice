# ONLYOFFICE 面板编辑器

在 DSH 右侧辅助栏中直接编辑 Word 文档：点击会话/文件树里的任何 `.docx`，不再打开只读的 PDF 预览，而是在同一位置打开 **ONLYOFFICE Document Server 编辑视图**。你手动改、智能体用脚本改，写的都是**同一份工作区文件**，保存实时互相可见。

## 工作原理

1. 本插件注册一个 `*.docx` 的右侧栏标签类型（extension 档），按地址模式接管所有 Word 文件的打开路由；
2. 标签体向本地 MVP 服务（`http://127.0.0.1:9000`）请求编辑器配置（含 JWT 签名与版本 key）；
3. 编辑器 iframe 由本机 ONLYOFFICE Document Server（默认 `http://localhost`）提供，编辑内容经保存回调实时写回工作区原文件；
4. 文件 mtime 变化 → 版本 key 变化 → 重新加载即见最新内容（智能体 forcesave 协议同理）。

## 前置条件（onlyoffice-deploy 套件）

- Document Server 已安装并运行（三服务 Running，healthcheck 200）；
- MVP 服务在运行：`node onlyoffice-deploy\mvp\server.js`；
- 文档位于工作区根以内（MVP 的 `allowedRoots` 约束，仅限 `.docx`）。

未满足时标签内会显示中文排查提示，不会白屏。

## 使用

- 打开任意 `.docx`：会话中的文件链接、右侧文件树、均可，自动进入编辑视图；
- 编辑后无需手动保存（编辑器自动落盘；工具栏"重新加载"可强制拉取最新版本）；
- 智能体侧配合：`node onlyoffice-deploy\mvp\docctl.js forcesave <绝对路径>` 主动让编辑器落盘。

## 已知边界

- 端口固定：MVP 9000 / DS 80（后续版本读取插件 Config）；
- 多标签编辑同一文件依赖 DS 协同（同 key 加入同一会话）；
- 仅 `.docx`（表格/演示可后续按同模式扩展 documentType）。
