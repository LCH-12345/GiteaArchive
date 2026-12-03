# 01 设计说明（GiteaArchive v1.3.3，实现口径）

> 本文按**已发布实现**反推：`src/DepotDesk.Core`、`src/DepotDesk.Server`、`src/DepotDesk.Desktop`、`prototype/`（前端资源）。
> 交互参照 Perforce P4（工作区 / 变更列表 / 提交），版本事实源是 Gitea 的 commit。
> 与 v1.3 旧稿的差异集中在：不再承诺 Git Data 四步提交、不再承诺分批与 409 重放、自检对象是 WebView2 运行时而非浏览器驱动。

## 1. 定位与范围

GiteaArchive 是**架在团队自建 Gitea 之上的桌面客户端**：用户在一个类似 P4V 的界面里浏览「网盘文件」与「本地文件」，把本地改动组成变更列表（CL），一次提交成 Gitea 上的一个 commit；下载时按「工作区根 + 仓库相对路径」落盘并置只读。

- 包含：桌面壳、本地代理、规则层、前端界面、安装与热修复打包。
- 不包含：Gitea 服务端部署/升级/备份；Git LFS；服务端文件锁；跨机共享的待提交列表；移动端。

## 2. 需求清单

| 编号 | 需求 | 实现落点 |
| --- | --- | --- |
| R1 | 对接团队已自建的 Gitea，只做互通 UI | 本地代理 + `GiteaClient`（[02](./02-gitea-integration.md)） |
| R2 | 上传文件时填写改动说明 | 上传页 + `DescriptionRules`（§10） |
| R3 | 记录源路径；下载按源路径还原（去盘符） | `PathRules` + `FileLanding`（[03 §4](./03-data-and-path.md#4-路径还原仓库路径--本地落点)） |
| R4 | 可配置 Gitea 地址、账号、密码 | 登录页 + 设置页（§13） |
| R5 | 中 / 英 / 西三语，语言可切换 | `i18n.js` + 桌面壳语言桥（§14） |
| R6 | 文件夹树视图、网盘与本地双列表 | §7 |
| R7 | 状态圆点、`#本地/#最大`、右键菜单 | §8、§9 |

## 3. 系统组成

| 层 | 目录 | 职责 | 关键约束 |
| --- | --- | --- | --- |
| 规则层 | `src/DepotDesk.Core` | 路径、状态机、落盘、暂存、说明校验、Gitea 客户端、自检、状态存储 | 无 UI 依赖，可单测 |
| 本地代理 | `src/DepotDesk.Server` | Kestrel 只绑 `127.0.0.1`；静态资源 + 35 个 `/api/*`；注入一次性 token；代读代写 Gitea | 回环 + token + Origin 校验 |
| 桌面壳 | `src/DepotDesk.Desktop` | WinForms 窗口、WebView2、托盘、原生文件选择、语言桥 | 无 WebView2 时降级为浏览器打开 |
| 前端 | `prototype/` | 单页应用：登录、工作区、待提交、上传、历史、下载、标签、日志、设置 | 零构建、零依赖；嵌入 exe 后释放 |

数据流：前端 `fetch('/api/*', {X-Depot-Token})` → 本地代理 → `GiteaClient`/`FileLanding`/`ChangelistStore` → Gitea 或本地磁盘。

## 4. 运行形态与目录

| 项 | 实现 |
| --- | --- |
| 运行时 | .NET 7 自包含 `win-x64`（`Microsoft.NETCore.App` + `WindowsDesktop` + `AspNetCore` 7.0.5），Windows 10 及以上 |
| 安装 | Inno Setup 用户级安装到 `{autopf}\GiteaArchive`，允许改路径，`DiskSpanning=50MiB` |
| 启动 | `GiteaArchive.exe` → `WebAssets.EnsureExtracted()` → `AppServer.StartAsync()` → `MainForm` |
| 端口 | 壳传 `--port 0`，由 OS 分配临时端口；只监听 `127.0.0.1` |
| 状态目录 | `%APPDATA%\DepotDesk`：`state.json`、`staging/`、`selfcheck.json`、`errors.jsonl`、`depotdesk.log` |
| 前端缓存 | `%LOCALAPPDATA%\DepotDesk\web\<hash12>`（hash = 资源名 + MVID），旧目录不自动清理 |
| WebView2 缓存 | `%LOCALAPPDATA%\DepotDesk\WebView2` |
| 工作区根 | `workspace.root`，默认 `C:\`；不可用时退回「我的文档\DepotDesk」 |
| 卸载 | 不清理 `%APPDATA%\DepotDesk` 与 `%LOCALAPPDATA%\DepotDesk` |

命令行：`--server-only`（便携模式，端口与 token 打到 stdout）、`--port`、`--web-dir`、`--state-dir`、`--root`、`--driver-version`、`--help`。

## 5. 概念映射

| P4 | GiteaArchive | Gitea 侧 |
| --- | --- | --- |
| Depot | 远端分支 `workspace.branch` | 分支 HEAD 的 tree |
| Workspace | 工作区根 + 仓库路径 | 本地文件 + `state.json` |
| File revision `#n` | `local_rev` / `max_rev` | `max_rev` = 该文件在分支历史中的提交次数 |
| Checkout | 解除只读（签出） | 仅本地属性，不锁服务端 |
| Changelist | 变更列表（CL） | trailer `Depot-Change` |
| Submit | 提交 CL | `POST /repos/{o}/{r}/contents`，一次 commit |
| Shelve | 搁置 | 分支 `depotdesk/shelved/CL-n` |
| Label | 基线 | Gitea tag |
| Have list / Sync | 本地列表 / 获取最新版 | 状态机 + raw 下载 |

## 6. 路径规则

```
repo_path(src) = src 在 root 下 ? rel(root, src) : 去掉盘符(src)
落点           = root \ repo_path
```

- 盘符不进仓库路径；根内文件用相对路径，避免同一文件出现两套路径。
- 每段拒绝 `.`、`..`、`:`、非法文件名字符；落点必须严格位于 root 之下（`ResolveTarget` 双保险）。
- **仓库根目录文件禁止单独上传**（`action != delete` 且路径不含 `/` → `root_file_forbidden`），因为会落到 `C:\` 根。
- 暂无「仓库路径被占用」的显式检测：同一 CL 内重复路径会拒绝，跨 CL 同名文件按落点覆盖（带备份）。
- 已知缺口：符号链接 / Junction 未解析，`\\?\` 与 UNC 未特殊处理。

## 7. 双列表与文件夹树

- **网盘文件列表**：来源 `GET /api/gitea/tree`（分支 tree + 每文件状态与版本），树形展示，目录可展开。
- **本地文件列表**：来源 `GET /api/files/locals`（`state.json` 记录 + 磁盘实况），只显示下载过的文件。
- 两列表共用同一棵树与筛选；**默认全部折叠**，筛选时自动展开命中目录；工具条有「全部展开 / 全部折叠」。
- 自动刷新：前端 4 秒轮询 + 窗口 focus 防抖 1200ms；页面隐藏或抽屉/弹窗打开时跳过；用状态指纹避免闪烁。
- 目录行显示「N 个文件」；文件行显示状态圆点、名称、本地源路径、大小、`#本地/#最大`。
- 状态点语义见 §8；「已加入待提交」用蓝点叠加，不属于文件状态机。

## 8. 状态判定与版本号

四态：`notSynced` / `synced` / `outOfDate` / `modified`，判定顺序与边界见 [09 版本管理方案](./09-versioning.md)：

```
!exists → notSynced        writable || localChanged → modified
remoteChanged → outOfDate  其余 → synced
```

- 颜色：synced 绿、outOfDate 琥珀、modified 红；`#0`（未下载）不画点；staged 蓝点为提交态。
- 版本号统一 `#本地/#最大`，未下载 `#0/#最大`；`max_rev` 以 Gitea 该文件历史条数为准（30 秒缓存），失败退回本地计数。
- 状态判定不使用 mtime / size，只用存在性、只读位、SHA-256 与远端 blob sha。

## 9. 右键菜单与操作矩阵

应用内**屏蔽浏览器原生右键菜单**；文件行、目录行、空白区分发：

| 目标 | 菜单项 |
| --- | --- |
| 网盘文件（有本地） | 打开、获取最新版（落后时）、上传此本地文件、查看版本、下载、删除远端 |
| 网盘文件（无本地） | 打开、查看版本、下载 |
| 本地文件 | 打开、重新下载、获取最新版、上传此本地文件、解锁编辑 / 重新锁定 |
| 目录 | 展开 / 折叠 |
| 空白 | 刷新、全部展开 / 全部折叠 |

菜单按视口夹取定位、聚焦首项；Esc、滚动、点击外部关闭。删除远端从 v0.4.0 起改为「加入待提交」，与上传共用说明与提交。

## 10. 上传与变更列表

1. **选择文件**：桌面模式只允许原生「选择文件」（`PickFiles()` 返回真实绝对路径），**不接受拖拽**；浏览器模式用 `<input type=file>`（只有文件名）。
2. **预检**（8 项）：目标分支 + 基线 CL、文件数与总大小、单文件上限、路径合法性、根目录文件、说明、实例限额、批次数（恒为 1）。
3. **说明**：trim 后至少 1 个字符、不含任何空白；前端限 200 字符，Core 无长度上限。
4. **暂存**：`POST /api/changelists` 把内容写入 `stateDir/staging/CL-<n>/<repo_path>`，CL 号 = `max(synced_cl, 现有最大 CL) + 1`。
5. **提交**：`submit` 一次请求提交全部文件；成功后删 CL、推进 `synced_cl`、本地置只读、回填版本与 `remote_sha`，跳转历史页。
6. **搁置**：提交到 `refs/heads/depotdesk/shelved/CL-n`，本地文件不动；取消搁置只改状态。
7. **放弃**：删除 CL 与暂存目录。
8. 限额：单文件 `>= min(50MB, 实例 max_size)` 拒绝；文件数上限只提示、**不拆批、无队列**。

## 11. 下载、只读与获取最新版

- 落点 = `root \ repo_path`；覆盖前备份到 `root\.depotdesk\backup\yyyyMMdd-HHmmss-fff\<repo_path>`。
- 写入用「临时文件 + `Flush(true)` + `File.Move(..., true)`」，成功后立即置只读。
- 冲突策略：`skip` / `rename`（`name (i).ext`）/ `overwrite`；`ask` 在服务端按 `overwrite` 处理（带备份）。
- **获取最新版**：固定覆盖，但先比对本地 hash；本地已改动返回 409 `local_changed`，提示先还原或另存。
- 下载失败（未连接 / raw 失败）会写入占位说明文件并置只读，`placeholder=true`，界面按占位区分。
- 标签下载：整树写入，**已存在文件一律跳过**，上限 500 文件 / 100 MB。
- 「签出」= 解除只读；v1.3.1 起签出不再单独成态，与外部改写统一显示为红色「已改动」。

## 12. 历史、差异与标签

- 历史页：按说明 / CL 号 / 路径过滤 + 作者下拉；每文件可下载、可看 diff；支持整 CL 批量下载。
- 差异：Gitea `.diff` 文本（404 返回空），服务端截断 400 000 字符并回 `truncated`，前端按行着色并再限 6000 行。
- 标签页：列出 tag 与 sha；点标签确认后整树下载，toast 汇报成功 / 跳过 / 失败；新建标签暂不支持。
- 单文件版本抽屉：`#本地/#最大`，可下载指定版本；未下载行为的版本序号由历史条数合成。

## 13. 登录与连接

- 登录页：Gitea 地址（无协议自动探测 http/https）、账号、密码或令牌、「记住地址与账号」。
- 桌面模式必须通过 `POST /api/gitea/test` 真实校验才进入；浏览器演示模式延迟 520ms 直接放行。
- 凭证只存内存，`state.json` 只存 `login_url` / `login_user`；密码不落盘、不回填。
- 设置页可切换认证方式、重新测试连接、选择仓库、改工作区根、重跑自检、撤销凭证。
- 退出登录只复位前端状态，**不通知后端**（代理会话仍存活直到进程退出）。

## 14. 多语言

- 三语：`zh-CN` / `en-US` / `es-ES`；`i18n.js` 每语 410 个 key，三语等键，缺词回退中文再回退 key。
- key 前缀：`login.` `nav.` `ws.` `tree.` `state.` `pending.` `up.` `dl.` `set.` `logs.` `toast.` 等；动态键仅 `op.<action>`、`state.<state>`、`preset.<x>`。
- 静态文案用 `data-i18n` / `data-i18n-ph` / `data-i18n-aria` / `data-i18n-title`；语言存 `localStorage['depotdesk.locale']`。
- 切换语言会同步 `document.lang`、标题，并调用桌面壳 `SetLanguage()` 让原生对话框、托盘菜单跟随。

## 15. 桌面壳交互

- 窗口：标题 GiteaArchive、最小 1100×680、启动最大化、底色 `#F4F6F9`；关闭时「是 = 退出 / 否 = 缩到托盘 / 取消 = 留下」，默认按钮为「否」。
- 托盘：双击恢复、菜单「打开 / 退出」；缩到托盘时 2.5 秒气泡提示。
- WebView2：禁用上下文菜单、状态栏、缩放、密码保存、自动填充、滑动导航；拦截新窗口；DevTools 仅 `DEPOTDESK_DEVTOOLS=1` 打开。
- WebView2 初始化失败：显示只读提示面板（含本机代理地址），可直接用系统浏览器打开。
- 启动自检：检测 WebView2 运行时、本地代理 URL、工作区根可写性，写两份 `selfcheck.json`；「浏览器驱动」只在自动化测试时使用，运行时不依赖。
- 已知缺口：无单实例互斥、无全局异常兜底、外部导航未拦截、前端缓存目录只增不删。

## 16. 视觉与组件

- 设计令牌：主色 `#2F6BFF`、成功 `#0E9F6E`、警告 `#D97706`、危险 `#DC2626`、页面底 `#F4F6F9`、侧栏 `#0B1220`；正文 13px，表格行 44px，文件树行 38px，圆角 8/10/14。
- 左侧 78px 深色 rail（图标 + 文字），顶栏 60px；单浅色主题，无暗色模式。
- 同一模块字体一致：正文与状态文字用无衬线，只有路径、版本号、CL/SHA 等代码片段用等宽。
- 断点：1180px（收窄侧栏）、760px（隐藏次要列）、780px（高度）。
- 无障碍：按钮均有可读名称；状态点带 `title`/`aria-label`；支持 `prefers-reduced-motion`。

## 17. 错误、日志与幂等

| 场景 | 返回 | 备注 |
| --- | --- | --- |
| 未连接 Gitea | 409 `gitea_not_connected` | 前端静默或提示重新登录 |
| 本地已改动拉最新版 | 409 `local_changed` | 提示先还原/另存 |
| 说明为空或含空白 | 422 `invalid_description` | 前端先拦一次 |
| 超暂存上限 | 422 `file_too_large` | 与提交阶段 413 不一致 |
| 路径越界 | 422 `outside_root` | |
| Gitea 5xx / 不可达 | 502 `gitea_failed` | |
| Gitea 超时 | 504 `gitea_timeout` | 300 秒 |

- 报错日志：`errors.jsonl`，未处理异常、5xx、前端上报；4xx 不留痕；`GET /api/logs` 默认 200 条。
- 运行日志：`depotdesk.log`，无轮转。
- **幂等缺口**：提交无请求键，重放会 404；`Depot-Request` 实际写作者名。并发提交同一 CL 存在 Get→POST→MarkSubmitted 竞态。

## 18. 验收

| 编号 | 验收 |
| --- | --- |
| A1 | 登录页能校验地址/账号，失败不进入应用 |
| A2 | 三语切换覆盖所有界面与原生对话框 |
| A3 | 树默认全折叠，筛选自动展开 |
| A4 | 状态四态判定正确，`#0` 不画点 |
| A5 | 版本显示 `#本地/#最大`，提交后同步 +1 |
| A6 | 上传说明 ≥1 字符且不含空白，否则拒绝 |
| A7 | 一个 CL 提交只生成一个 commit |
| A8 | 下载落点 = 根 + 仓库路径（不含盘符），完成后只读 |
| A9 | 覆盖前有备份，可从 `.depotdesk/backup` 找回 |
| A10 | 本地已改动时获取最新版被 409 拦截 |
| A11 | 标签下载跳过已存在文件，超限 413 |
| A12 | 超实例上限文件被拒，文案区分暂存/提交 |
| A13 | 根目录文件禁止单独上传 |
| A14 | WebView2 缺失时可降级到浏览器打开 |
| A15 | 关闭窗口可选退出/托盘，下次启动状态不丢 |
| A16 | 报错日志能记录 5xx 与未处理异常 |
| A17 | 右键菜单覆盖网盘/本地/目录，Esc 可关 |
| A18 | 托盘菜单与对话框语言随界面切换 |
| A19 | 下载失败写入占位并可识别 |

## 19. 已知偏差（文档 vs 实现）

1. 旧稿的「blob→tree→commit→ref 四步」与「超限分批」未实现：实际 `POST /contents` 一次提交，`filesPerBatch` 只展示。
2. 旧稿的「409 拉最新 ref 重放 ≤3 次」「按请求键查重」未实现。
3. `ask` 策略等价于 `overwrite`（带备份），没有交互询问。
4. 标签下载把版本写成 `1/1`，与历史计数口径不一致。
5. 内容树只取第一页，>1000 个 blob 会截断；历史计数上限 2000 条。
6. 无跨进程锁：多开实例会互相覆盖 `state.json`；无单实例互斥。
7. 默认工作区根是 `C:\`（不是 README 曾写的「文档\DepotDesk」），仅当根不可用才退回「文档\DepotDesk」。
8. 符号链接/Junction 未解析；`/api/files/stat` 与上传 `sourcePath` 可读工作区外任意绝对路径。

## 20. 边界

- Gitea 侧不写锁、不做独占签出；权限是仓库级。
- 不做跨机共享待提交；CL 号靠 trailer 追溯。
- 大文件受实例与本地双重上限约束，LFS 不在范围内。
- 版本数字只作展示与状态判定，真实历史以历史页为准。
