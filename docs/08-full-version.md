# 全功能版（v1.3.3 · GiteaArchive）

在 0.2.x 桌面测试版基础上补齐设计里明确列为"后续"的四项能力，并把上传限额接到 Gitea 实例真实配置。
版本号 `0.3.1` 同时写进 `package.json`、`src/DepotDesk.Desktop/DepotDesk.Desktop.csproj`、
`installer/DepotDesk.iss` 与本地代理的 `Version`。

## 新增能力

| 能力 | 交互入口 | 后端 |
| --- | --- | --- |
| 单文件历史 + 提交差异 | 文件右键「版本…」抽屉：逐行 `#版本 / CL / SHA / 作者 / 时间`，每行「下载此版本」「查看差异」 | `GET /api/gitea/file-history?path=&limit=` → `GET /commits?path=`；`GET /api/gitea/diff?sha=` → `GET /git/commits/{sha}.diff` |
| 按标签下载 | 标签页「下载到此标签」→ 确认后落到工作区根 + 仓库路径，自动只读 | `POST /api/gitea/download-tag`：`/tags/{name}` 取 sha → `/git/trees/{sha}` 取 blob → `/raw/{path}?ref={sha}` |
| 实例限额校验 | 上传区显示实例限额；超单文件上限在暂存阶段拦截 | `GET /api/gitea/limits` 读 `/api/v1/settings/attachment` 的 `max_size`（MB）；提交走 `POST /contents` 一次生成一个 commit |
| 删除远端文件 | 网盘文件右键「删除远端文件」→ 二次确认 → 加入待提交任务，填说明后随 CL 提交 | 提交时 `POST /contents` 里 `operation=delete`，先 `GET /contents/{path}` 取当前 sha；旧 `POST /api/gitea/delete` 保留作脚本兼容 |

## 行为约定

- **差异**：GitHub/Gitea 的 `.diff` 是纯文本；前端按 `+` / `-` / `@@` 着色，最多渲染 6000 行，
  后端超过 400 000 字符截断并提示"差异过大，已截断"。404 视为"该提交没有差异"，不报错。
- **按标签下载**：跳过本地已存在且内容一致的文件；本地已被修改的文件不覆盖，计入 `skipped`；
  新落盘文件自动置只读。单次最多 500 个文件 / 100 MB，超出即停止并返回已完成的清单。
- **限额**：实例 max_size 与本地 50 MB 取较小值，且单文件必须“严格小于”该值（等于 50 MB 也拒绝）；读不到实例值时回退 50 MB / 100 个每批。单文件超限在暂存阶段
  直接提示，不进入提交队列；一个 CL 始终只生成一个 commit，不再拆批。
- **删除**：右键删除不再立即提交，而是加入待提交的变更列表（界面显示动作「删除」，源路径与大小为 —）；
  和上传一样必须填写变更说明，提交时与其他修改一起生成一个 commit，成功后移除本地 `state.json` 记录，
  本地磁盘文件不自动删除（避免误删签出内容）。只允许删文件，目录删除返回 422。
- **标签下载与扩展名**：落点规则与普通下载一致（工作区根 + 去盘符的仓库路径），不新增路径前缀。
- **真实仓库**：登录成功后 `GET /api/gitea/repos` 拉取账号可见仓库（含私有），设置页下拉替换示例项；
  当前仓库不在列表里时自动选第一个，按仓库默认分支写入工作区并立即刷新树/历史/标签。
- **密码**：登录页与设置页的密码框都不预填、不保存；设置页测试连接成功后立即清空。
- **工作区根**：默认「文档\DepotDesk」并用探针确认可写；允许设置 `C:\`（只要求存在且可写）。
  为避免根目录文件下载到磁盘根，上传时禁止没有子文件夹的仓库根路径文件（服务端 422 `root_file_forbidden`，前端提前提示）。
- **真实上传路径**：桌面壳通过 WebView2 host object 调原生文件选择框，前端保留真实源路径；
  本地代理在 `data` 为空时直接按 `sourcePath` 读盘，不再把路径压成 `C:\文件名`。

## 错误与状态码

| HTTP | error | 场景 |
| --- | --- | --- |
| 400 | `bad_request` | 路径为空、提交 sha 不合法 |
| 404 | `file_not_found` | 远端文件不存在 |
| 409 | `not_connected` | 未连接 Gitea 就提交/删除/下载标签 |
| 413 | `file_too_large` | 单文件达到或超过上限（本地 50 MB） |
| 422 | `tag_limit` / `invalid` | 标签文件数/体积超上限、目录删除 |
| 422 | `invalid_root` | 工作区根不存在或不可写 |
| 422 | `root_file_forbidden` | 上传了仓库根目录文件（没有子文件夹） |
| 422 | `invalid_source` | 真实源路径读取失败 |
| 422 | `invalid_data` | 文件内容为空且源路径不存在 |

## v0.3.1 修复

- **提交 500 / 404**：Gitea 1.22 没有 Git Data 写入 API（实测 `POST /git/blobs|trees|commits` 均返回 404），
  提交改走「修改多个文件」`POST /contents`：一个请求生成一个 commit，已存在的文件自动转为 `update`；
  搁置用 `new_branch=depotdesk/shelved/CL-n`。失败信息带 Gitea 的状态码与响应正文。
- **源路径错成 `C:\文件名`**：桌面壳新增 `DepotHost`（`PickFiles` / `PickFolder`），上传走真实路径；
  工作区根不再回退到 `C:\`，设置为空时提示先选根目录。
- **下载目标不可写**：默认根改为「文档\DepotDesk」，启动时校验并自动切换；保存磁盘根返回 422。
- **版本**：0.3.1；`docs/05` 的测试版边界同步标注为已实现。

## v0.4.0 变更（GiteaArchive）

- **同步状态**：顶栏 `已同步 CL-n` 在每次刷新时重读 bootstrap；提交成功后本地代理推进 `synced_cl`，
  界面立即跟着更新，不再停留在 `CL-0`。`CL-0` 表示尚未通过软件提交过变更列表。
- **删除进待提交**：右键删除改为加入待提交任务，必须填写变更说明；提交时 `POST /contents` 带
  `operation=delete` 和当前文件 sha，与上传共用一次 commit。删除动作不写暂存文件。
- **工作区根**：允许设置为 `C:\`（只校验存在/可写），但上传时禁止仓库根目录文件（无子文件夹），
  避免下载把文件落到磁盘根。
- **进度弹框**：提交时显示白底弹框，进度条用左栏主蓝 `#0054a2` 斜纹动画，下方显示阶段文字
  （准备数据 → 写入 Gitea → 完成）；失败自动关闭并提示。
- **改名**：产品、窗口标题、安装包、开始菜单/桌面快捷方式、程序集与 exe 全部改为 `GiteaArchive`；
  数据目录 `%APPDATA%\DepotDesk` 保留以兼容旧状态。
- **左栏**：宽度 78 → 117 px（1.5 倍），图标 20 → 30 px、文字 10.5 → 15.5 px，整栏 item 高度同步放大。
  v0.4.1 起按反馈**还原为原尺寸**（78 px / 20 px / 10.5 px）。

## v0.4.1 修改

- **左栏还原**：导航栏宽、图标、文字与间距恢复到 v0.3.x 的尺寸（78 px / 20 px / 10.5 px）。
- **安装路径**：安装包恢复“选择安装位置”页（`DisableDirPage=no`），默认 `{autopf}\GiteaArchive`，
  用户可改到任意目录；升级时沿用上次目录。
- **软件图标**：改用 `assets/giteaarchive.ico`（蓝底圆角 + 白色 “GiteaArchive” 字标，
  48 px 以下用 “GA” 字母组合），exe、安装包、开始菜单/桌面快捷方式共用；
  生成脚本 `scripts/make-app-icon.py`，可随时重出各尺寸帧。

## v1.0.0 正式版

- **版本**：产品版本统一为 1.0.0（exe / 安装包 / 服务端 bootstrap），作为首个正式发布版。
- **登录记忆**：桌面版端口随机导致 localStorage 按 origin 失效，登录页地址与账号改存 `state.json`
  （`login_url` / `login_user`，不含密码），重启或换端口后自动回填；取消“记住”时清空。
- **移除自签名证书开关**：HTTPS 证书统一走系统信任链，登录页与设置页不再有“允许自签名 / 内网证书”；
  自签名证书会被拒绝，并提示改用受信任证书或 `http://` 地址。

## v1.0.0 修订（多文件上传 / 报错日志）

- **多文件一次提交不再 60 秒超时**：Gitea 客户端超时放宽到 300 秒；超时返回 504「Gitea 响应超时（5 分钟）…」，
  未处理异常统一返回「本地代理异常：…」并写入报错日志，不再出现空白 `Internal Server Error`。
- **十文件上传实测通过**：10 个真实截图共 35 MB，一次变更列表提交 **12.4 秒**完成，1 个 commit 包含 10 个文件。
  根因是 JSON 默认把 base64 的 `+` 转义成 `\u002B`，几十 MB 的转义请求会让 Gitea 解析卡到超时；
  发送端改用 `UnsafeRelaxedJsonEscaping` 后恢复正常。
- **待提交显示真实文件大小**：原生文件选择框只回传路径，新增 `POST /api/files/stat` 由本地代理读盘，
  已选文件不再一律显示 1.0 KB；取不到大小时显示 `—`。
- **从变更列表删除文件即时生效**：删除后只刷新变更列表（`refreshChangelistsNative`），不再整页拉历史（原先约 4 秒）。
- **左栏「报错日志」**：服务端未处理异常、Gitea 5xx/超时、前端 `error`/`unhandledrejection` 都写入
  `%APPDATA%\DepotDesk\errors.jsonl`（最多 500 条），页面支持刷新、清空与展开堆栈。

## v1.1.0 迭代（拖入路径 / 已选限额 / 版本号 / 刷新 / 机器名）

- **拖入文件取真实路径**：网页拖放拿不到完整路径，改由桌面壳接收 Win32 `FileDrop`，通过 WebMessage
  `depot:drop` 回传路径；拖入与原生选择框共用 `stagePaths`，大小仍由本地代理读盘。
- **已选阶段就拦住 50 MB**：`addStaged` 读取实例限额（与 50 MB 取小），`>=` 上限的文件直接跳过并提示
  「N 个文件超过单文件 M MB，未加入已选」。
- **重传后版本号递增**：`state.json` 新增 `revisions` 记录每个路径的提交次数，提交成功加一，网盘 tree
  接口回填 `rev`，同一文件第二次上传显示 `#2`，而不是永远 `#1`。
- **工作区免重启刷新**：新增「刷新状态」按钮，只拉本地状态与网盘列表；窗口重新获得焦点时也会自动刷新
  （1.2 秒防抖）。
- **记录上传者电脑名**：提交说明追加 `Depot-Machine: <Environment.MachineName>`，便于在 Gitea 历史里
  定位来源机器。

## v1.2.0 迭代（取消拖入 / 限额统一 / 状态同步 / 托盘 / 文件夹 / 搜索）

- **上传只允许选择文件**：移除桌面壳的 `FileDrop` 通道与网页 `depot:drop` 监听，拖入不再触发上传，
  统一走原生「选择文件」对话框。
- **限额单一来源**：上传区文案与所有校验都读本地代理返回的实例限额（`filesPerBatch`、`fileSizeMb`，
  单文件与 50 MB 取小），页面不再写死「≤ 100 MB」。
- **上传后本地即最新版**：提交成功后，若工作区已有该文件，自动更新 `local_rev/max_rev`、重新计算
  `sha256` 并强制只读；本地状态圆点恢复为绿色一致。
- **网盘版本不一致标红**：网盘列表比较远端 `rev` 与本地 `local_rev`（及文件是否被改动），不一致显示
  红点，悬停提示「本地版本与网盘不一致」；`#0` 表示尚无版本，直接不显示状态。
- **系统托盘**：关闭窗口时询问「退出软件 / 缩小到系统托盘 / 取消」；托盘图标双击恢复窗口，右键可
  打开主窗口或退出。
- **打开文件夹**：网盘与本地右键菜单使用同一个「打开文件夹」动作，打开文件所在目录；本地没有该文件
  时打开工作区根；没有可用根目录时右下角提示。
- **网盘搜索**：顶栏搜索只过滤网盘文件区，`Ctrl+F` 聚焦，`*` 与 `%` 都按通配符做模糊匹配，`Esc` 清空。

## v1.3.0 迭代（统一状态机 / #0·最大 / 获取最新版 / 右键上传本地）

- **统一状态机**：按 `docs/09-versioning.md`，网盘与本地都用 `FileStatus.Evaluate` 判定
  `notSynced / synced / outOfDate / modified`；删除 `conflict / pending / untracked / checkedOut`
  等旧状态与旧比较代码。
- **版本号 `#本地/最大`**：未下载显示 `#0/最大` 且不显示状态点；有本地副本显示 `#本地版本/网盘最大版本`。
- **获取最新版**：右键「获取最新版」读取 HEAD raw，本地存在且被修改时返回 409 `local_changed`，
  否则覆盖并通过 `FileLanding` 备份、写只读、对齐 `local_rev/max_rev/remote_sha`。
- **右键上传本地文件**：网盘与本地共用 `uploadLocalFile`，本地文件已存在时按 `modify` 加入待提交；
  本地没有该文件时提示先下载。
- **状态点颜色（v1.3.1 起）**：`synced` 绿、`outOfDate` 琥珀、`modified` 红（含签出）；
  `notSynced` 不画点；「已加入待提交」是前端叠加态，沿用蓝色。

## v1.3.1 迭代（状态点收敛 / 状态自动刷新）

- **取消冲突规则**：`#0` 不画点已覆盖“未下载”场景，删除灰色 `notSynced` 圆点。
- **签出并入红点**：删除蓝色 `checkedOut` 状态；文件可写（已签出）或内容与记录不一致都判定为
  `modified`，统一显示红点，提示文案仍区分“签出”与“外部改写”。
- **自动刷新**：登录后每 4 秒静默拉取本地状态与网盘树，切回窗口也立即刷新；按状态指纹比较，
  只有颜色/状态真的变化才重绘，避免闪烁；退出登录停止轮询。

## v1.3.2 修复（最大版本以 Gitea 历史为准）

- 版本号上限 `max_rev` 改由 `GET /commits?sha=分支&stat=false` 按 `files[].filename` 统计该文件
  在 Gitea 的提交次数，不再用本地 `revisions` 估算；他人用 git 提交、或换机器打开，`#本地/最大`
  都会与仓库历史一致。`stat=false` 只取文件清单，避免实例逐提交计算 diff 导致数秒卡顿。
- 服务端缓存统计结果 30 秒，提交/删除后强制刷新；Gitea 不可用时退回本地计数，保证离线仍可显示。
- 下载历史版本时只降低 `local_rev`，`max_rev` 仍是历史条数；此时状态按版本号判为“可获取最新版”。

## v1.3.3 修复（原生界面三语）

- 关闭窗口的「退出 / 缩小到托盘 / 取消」提示、系统托盘菜单、文件/文件夹选择框标题、
  WebView2 启动失败提示，全部跟随网页当前语言（zh-CN / en-US / es-ES）。
- 网页切换语言时通过宿主桥 `depot.SetLanguage(locale)` 把同一套 locale 变量传给桌面壳，
  壳随即刷新托盘菜单，之后的弹框按新语言显示；语言未知时回落中文。
- 原生文案集中由 `DepotHost.Pick(zh, en, es)` 取用，避免散落在各处；系统按钮文字（是/否/取消）
  由 Windows 显示，随系统语言变化。

## 验证

```powershell
dotnet test tests\DepotDesk.Tests -c Release   # 95 项：含版本号递增、Depot-Machine、删除进 CL、根目录拦截、报错日志/文件大小、统一状态机、历史计数
node --test tests/check.mjs                    # 31 项：含 v1.0.0 正式版、登录回填、移除证书开关、v1.0.1 修复、v1.1.0 迭代、v1.3.0 状态机、v1.3.3 原生三语
```

新增测试覆盖：

- 单文件历史解析（CL、短 SHA、作者、文件 action/rev）与 diff（内容、截断、404 空差异）。
- 实例限额解析（`max_size` → MB，来源标记 `gitea`）。
- 删除远端文件时请求体携带当前 sha、分支与说明，取回新提交 sha。
- 5 个文件只发 1 次 `POST /contents`，已存在文件自动 `update` 并携带其 sha，其余 `create`；一次生成一个 commit。
- 单文件超限返回 413；`delete` 动作在提交时先取 sha，远端不存在返回 404。
- 标签下载落盘只读、内容一致跳过、本地已修改不覆盖。
- v0.3.1：空 `data` 时按绝对 `sourcePath` 读盘建 CL、`defaultRoot` 必须是可写目录、
  `targetRef`（搁置）映射为 `new_branch`。
- v0.4.0：设置允许 `C:\`、仓库根目录上传返回 422 `root_file_forbidden`、删除动作允许无内容暂存、
  删除提交只发 `operation=delete` + sha。
- v0.4.1：左栏尺寸还原断言、安装包 `DisableDirPage=no`、exe/安装包引用 `assets/giteaarchive.ico`。
- v1.0.0：`/api/login-hint` 读写 `state.json`（不含密码/令牌）、自签名 HTTPS 被拒绝并提示受信任证书、
  界面/i18n/适配层不再包含 `insecure` 开关。
- v1.0.1 修复：`/api/logs` 追加/读取/清空、`/api/files/stat` 返回真实大小与 exists、
  删除文件后走轻量刷新、前端运行时异常写入报错日志、Gitea 超时为 300 秒。
- v1.1.0：壳接收 `FileDrop` 并回传路径（`AllowExternalDrop=false`、`depot:drop`）、超限文件在已选阶段被拒、
  提交成功后 `state.revisions` 累加且 tree 回填 `rev`（同一文件第二次提交 rev=2）、提交说明含
  `Depot-Machine: <机器名>`。
- v1.3.0：`FileStatus.Evaluate` 表驱动（未下载/已同步/可获取最新版/已改动）与
  `RemoteChangedOf`（记录 sha 与 HEAD 比对）、`/api/files/locals` 与 `/api/gitea/tree` 回填 `state`、
  `/api/files/latest` 覆盖下载并校验本地未改、右键上传本地文件加入待提交。
- v1.3.1：可写与本地改动都判定 `modified`（无 `checkedOut`）、状态点只保留绿/琥珀/红/无点、
  自动刷新轮询（`startAutoRefresh` + 状态指纹）与退出停止。

## 仍保留的边界

- 只支持一个工作区、一个分支；不实现 changelist 级文件锁。
- 差异是 Gitea 的文本 diff，二进制文件只显示文件名，不渲染二进制内容。
- 标签下载不做断点续传；失败文件汇总在响应 `errors` 里，可重试。
