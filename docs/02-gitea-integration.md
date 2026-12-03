# 02 Gitea 对接与本地代理接口

> 对象：GiteaArchive v1.3.3 实现（`src/DepotDesk.Core/GiteaClient.cs`、`src/DepotDesk.Server/AppServer.cs`）。
> 前提：Gitea 由团队自行搭建运维，本方案不含部署；所有请求由本地服务（127.0.0.1）代理，浏览器不直连 Gitea。

## 1. 连接与认证

| 项 | 实现 |
| --- | --- |
| 地址 | 登录页填入实例根地址；`NormalizeUrl` 无协议补 `https://`、去尾 `/` |
| 协议探测 | 用户没写协议时，`/api/gitea/test` 并试 `http://` 与 `https://` 各一次 `GET /api/v1/version`，选能通的再认证 |
| 认证方式 | 令牌：`Authorization: token <secret>`；账号密码：`Basic base64(user:secret)` |
| 登录校验 | `GET /api/v1/user` 取 `login` / `full_name`；版本探测失败不阻断登录 |
| 凭证存放 | 仅内存 `GiteaSession.AuthHeader`；`state.json` 只存 `login_url` / `login_user`，密码与令牌不落盘 |
| 传输 | `HttpClientHandler.UseProxy=false`、超时 300 秒、证书走系统信任链，不提供跳过证书开关 |

失败文案四类：401/403（账号或令牌无效）、SSL 证书、双协议都探测失败、通用网络错误。

## 2. Gitea 端点（读写）

| 用途 | 方法与路径 | 说明 |
| --- | --- | --- |
| 版本 | `GET /api/v1/version` | 探测协议与实例版本 |
| 当前用户 | `GET /api/v1/user` | 登录校验、显示名 |
| 我的仓库 | `GET /api/v1/user/repos?limit=&page=1&sort=updated` | 登录后拉可见仓库，自动选中 |
| 原始文件 | `GET /repos/{owner}/{repo}/raw/{path}?ref={branch}` | 单文件读取，上限 16 MB |
| 分支内容树 | `GET /repos/{owner}/{repo}/git/trees/{branch}?recursive=true&per_page=1000` | **只取第一页**，>1000 个 blob 会截断 |
| 任意提交树 | `GET .../git/trees/{commitish}?recursive=true&per_page=1000&page=n` | 最多 20 页，标签下载用 |
| 提交列表 | `GET .../commits?sha={branch}&limit=1..100&page=1` | 历史页 |
| 单文件历史 | `GET .../commits?sha={branch}&path={path}&limit=1..100&page=1` | 文件版本抽屉 |
| 每文件提交数 | `GET .../commits?sha={branch}&stat=false&limit=100&page=n` | 统计 `max_rev`，≤20 页（2000 条） |
| 提交差异 | `GET .../git/commits/{sha}.diff` | 404 返回空文本，前端截断 400 000 字符 |
| 标签 | `GET .../tags/{tag}`、`GET .../tags?limit=1..100&page=1` | 基线列表与解析 |
| 实例限额 | `GET /api/v1/settings/attachment` → `max_size`（MB） | 失败保留默认，不阻断 |
| 文件 sha | `GET .../contents/{path}?ref={ref}` | 提交前判 create/update，删除前取 sha |
| 提交 | `POST .../contents` | body：`{branch, message, files:[{operation, path, content, sha?}], new_branch?}` |
| 删除 | `DELETE .../contents/{path}` | body：`{sha, message, branch}`；目录直接拒绝 |

## 3. 提交语义（实现口径）

- **一个变更列表 = 一次 `POST /contents` = 一个 commit**，多文件在服务端一次生效；不做分批、不做四步 Git Data 写入。
- 每个文件先 `GET /contents/{path}?ref=` 判定：远端存在 → `operation=update` 并带 `sha`；不存在 → `create`；删除 → 先取 sha 再 `delete`。
- 内容以 base64 放在 `content`；请求 JSON 使用 `UnsafeRelaxedJsonEscaping`，避免 base64 的 `+` 被转义导致请求体膨胀。
- 提交成功回填 `commit.sha` / `commit.html_url` / `files[].sha`，服务端据此更新 `local_rev = max_rev = 该文件提交次数`、`remote_sha`、只读位。
- **无重试、无幂等**：仓库没有 409 冲突重放逻辑；`Depot-Request` trailer 写的是作者名而不是请求号，重复提交无法自动识别（提交成功后重放会得到 404 `not_found`）。
- 搁置：`new_branch=depotdesk/shelved/CL-<n>`，对应分支 `refs/heads/depotdesk/shelved/CL-n`；取消搁置只把本地状态改回 `pending`，不删远端分支。
- commit message 由说明 + trailers 组成：`Depot-Change: CL-n`、`Depot-Request: <author>`、`Depot-Workspace: <root>`、`Depot-Machine: <机器名>`、`Depot-Files: n`，搁置可选 `Depot-Shelved: true`。

## 4. 限额与请求体

| 项 | 值 | 行为 |
| --- | --- | --- |
| 实例单文件上限 | `settings/attachment.max_size`，夹到 1..4096 MB | 读不到用默认 50 MB，`source="default"` |
| 本地硬上限 | 50 MB；`effective = max(1, min(50, 实例值))` | 恰好等于也拒绝（`>=`） |
| 单批文件数 | 默认 100（硬编码，不读实例） | 仅 UI 提示，不拆批、无队列 |
| 暂存阶段超限 | `content.Length >= 50 MB` → 422 `file_too_large` | 与提交阶段 413 口径不同 |
| 提交阶段超限 | `>= effective` → 413 `file_too_large` | 直接透传 |
| 请求体隐含上限 | Kestrel 默认 30 000 000 字节 | base64 膨胀 4/3，约 22.5 MB 即被拒；超过须走 `sourcePath` 直读 |
| raw 单文件 | 16 MB | 超出报错 |
| 标签下载 | ≤500 文件、≤100 MB/次 | 无断点续传、不覆盖已存在文件 |

## 5. 缓存与分页

- 内容树：进程内缓存 3 秒（键 = repo + branch），下载、获取最新版、提交后主动失效；标签下载与删除不失效。
- 每文件提交计数：缓存 30 秒，提交后强制刷新；失败退回本地 `revisions`，再退回 1。
- 历史 / 标签 / 仓库列表：固定单页（≤100/50 条），不做滚动分页。
- 历史计数最多 20 页 × 100 = 2000 条；超过 2000 次提交的仓库 `max_rev` 会低估且无截断提示。

## 6. 本地代理接口（UI ↔ 127.0.0.1）

服务启动时绑定 `IPAddress.Loopback` + 随机端口（OS 临时端口），并生成 32 位 hex 一次性 token；除 `GET /api/health` 外，所有 `/api/*` 要求 `X-Depot-Token`。首页由服务端注入 `window.DEPOT_DESK={token,base,mode,driverVersion}`，静态资源 `Cache-Control: no-store`。

| 分组 | 端点 | 说明 |
| --- | --- | --- |
| 基础 | `GET /api/health`、`GET /api/bootstrap`、`GET /api/state` | 存活、首屏全量、状态文件原文 |
| 设置 | `PUT /api/settings` | `root` 必须可写、`repo` 匹配 `owner/name`、`branch` 禁空格与 `..` |
| 登录 | `GET/POST /api/login-hint` | 回填与记住地址、账号（明文，无校验） |
| 连接 | `POST /api/gitea/test`、`POST /api/gitea/disconnect`、`GET /api/gitea/limits` | 建/清内存会话；限额读取失败仍 200，错误在 `error` 字段 |
| 读远端 | `GET /api/gitea/tree`、`/history`、`/tags`、`/repos`、`/file-history`、`/diff` | tree 失败 502、不回退本地 |
| 下载 | `POST /api/download`、`POST /api/files/latest`、`POST /api/gitea/download-tag` | 单文件、获取最新版、按标签整树 |
| 本地 | `GET /api/files/locals`、`POST /api/files/stat`、`POST /api/files/readonly`、`POST /api/open` | 状态机、原生选择框回读、签出、定位文件夹 |
| 暂存 | `POST /api/changelists`、`PUT /api/changelists/{n}`、`DELETE /api/changelists/{n}`、`POST .../remove-file` | 建 CL、改说明、丢弃、移除文件 |
| 提交 | `POST /api/changelists/{n}/submit`、`/shelve`、`/unshelve` | 提交前校验连接，未连接 409 |
| 删除 | `POST /api/gitea/delete` | 取 sha 后删除，同时清本地记录 |
| 自检 | `POST /api/selfcheck` | 重跑并写两份 `selfcheck.json` |
| 日志 | `GET/POST/DELETE /api/logs` | `errors.jsonl` 读取、上报、清空 |

统一错误体：`{ok:false, error, field?, message}`；`status >= 500` 才写报错日志（4xx 不留痕）。

## 7. 错误映射

| 场景 | HTTP | error |
| --- | --- | --- |
| 未连接 Gitea | 409 | `gitea_not_connected` |
| 账号 / 令牌无效 | 401 | 原样透传 |
| 权限不足 | 403 | 原样透传 |
| 文件超过实例上限（提交） | 413 | `file_too_large` |
| 文件超过暂存上限（上传） | 422 | `file_too_large` |
| 说明为空或含空白 | 422 | `invalid_description` |
| 路径非法 / 越界 | 422 | `invalid_path` / `outside_root` |
| 本地已改动却拉最新版 | 409 | `local_changed` |
| Gitea 5xx / 网络错误 | 502 | `gitea_failed` |
| Gitea 超时（300s） | 504 | `gitea_timeout` |

## 8. 安全边界（已知）

- 只绑定回环、一次性 token、Origin 白名单；但 `Origin` 缺失或解析失败时**跳过校验**（靠 token 兜底），token 比较非恒定时间。
- 任何本机进程 `GET /` 都能拿到页面内的 token。
- `POST /api/files/stat` 与 `POST /api/changelists` 的 `sourcePath` 可读工作区外的任意绝对路径（有 token 即触发）。
- `ResolveTarget` / `IsUnderRoot` 只做 `GetFullPath` + 前缀比对，未解析符号链接 / Junction，也未见 `\\?\` 与 UNC 特殊处理。
- `repoSlug` 在 `GiteaClient` 层只校验含 `/`，理论上可注入 query；`/api/settings` 的 `RepoPattern` 已挡住入口。
- 无 CORS 配置、无 CSRF 防护（依赖 token + 回环）。

## 9. 验收

| 编号 | 验收 |
| --- | --- |
| A30 | 未写协议时能自动探测 http/https 并登录成功 |
| A31 | 令牌与账号密码两种认证都能通过 `/api/v1/user` 校验 |
| A32 | 一个 CL 提交只产生一个 commit，trailers 完整 |
| A33 | 超过实例上限的文件在预检或提交时被拒，文案区分「暂存 422 / 提交 413」 |
| A34 | 标签下载超过 500 文件或 100 MB 被 413 拒绝，且已存在文件不被覆盖 |
| A35 | Gitea 超时返回 504、不可达返回 502，报错日志只在 5xx 时出现 |
