# 03 数据、路径与落盘

> 对象：GiteaArchive v1.3.3 的本地数据与磁盘行为（`src/DepotDesk.Core`、`src/DepotDesk.Server`）。
> 事实源：远端内容与历史在 Gitea；本地只有「工作区根」与「状态目录」两处状态。

## 1. 存储分布

| 数据 | 位置 | 说明 |
| --- | --- | --- |
| 工作区状态 | `%APPDATA%\DepotDesk\state.json` | 工作区设置、文件记录、每文件计数、变更列表 |
| 暂存内容 | `%APPDATA%\DepotDesk\staging\CL-<n>\<repo_path>` | 加入待提交的文件副本，提交/放弃后删除 |
| 覆盖备份 | `<root>\.depotdesk\backup\yyyyMMdd-HHmmss-fff\<repo_path>` | 下载覆盖前自动备份 |
| 自检报告 | `%APPDATA%\DepotDesk\selfcheck.json` 与 `<root>\.depotdesk\selfcheck.json` | 两份内容相同 |
| 报错日志 | `%APPDATA%\DepotDesk\errors.jsonl` | 前端上报、5xx、未处理异常 |
| 运行日志 | `%APPDATA%\DepotDesk\depotdesk.log` | 无轮转 |
| 前端缓存 | `%LOCALAPPDATA%\DepotDesk\web\<hash12>` | 嵌入资源释放目录，只增不删 |
| WebView2 缓存 | `%LOCALAPPDATA%\DepotDesk\WebView2` | Edge 内核用户数据 |
| 登录提示 | `state.json` 的 `workspace.login_url` / `login_user` | 只存地址与账号，**密码与令牌不落盘** |

`stateDir` 可用 `--state-dir` 覆盖；`root` 可用 `--root` 覆盖（非法会让启动失败）。

## 2. state.json

版本固定为 `1`；键名 snake_case。

| 类型 | 字段 | 含义 |
| --- | --- | --- |
| `WorkspaceSettings` | `root` | 工作区根，默认 `C:\` |
| | `repo` | `owner/name`，默认 `studio/ui-kit` |
| | `branch` | 默认 `main` |
| | `synced_cl` | 已同步到的变更号 |
| | `login_url` / `login_user` | 登录页回填 |
| `FileEntry` | `local_rev` / `max_rev` | 本地版本 / 网盘最大版本 |
| | `readonly` | 期望只读（实际以磁盘属性为准） |
| | `landed_path` | 上次落盘的绝对路径 |
| | `sha256` | 落盘内容 hash |
| | `remote_sha` | 下载/提交时远端 blob sha |
| | `source_path` | 上传时的源路径，仅展示与审计 |
| | `size` / `placeholder` / `landed_at` | 大小、占位标记、落盘时间 |
| `ChangelistRecord` | `number` / `description` / `status` | `pending` 或 `shelved` |
| | `author` / `base_cl` / `created_at` / `updated_at` / `shelved_at` / `sha` | 元数据 |
| | `files[]` | `path`、`source_path`、`action`、`size`、`sha256`、`staged_path` |

示例：

```json
{
  "version": 1,
  "workspace": { "root": "C:\\", "repo": "studio/ui-kit", "branch": "main", "synced_cl": 1045,
                 "login_url": "https://git.studio.lan", "login_user": "luochenhao" },
  "files": {
    "assets/icons/home.svg": {
      "local_rev": 3, "max_rev": 3, "readonly": true,
      "landed_path": "C:\\assets\\icons\\home.svg",
      "sha256": "9f2c…", "remote_sha": "1b7e…",
      "source_path": "C:\\Work\\ui-kit\\assets\\icons\\home.svg",
      "size": 1331, "placeholder": false, "landed_at": "2026-11-28 14:18"
    }
  },
  "revisions": { "assets/icons/home.svg": 3 },
  "changelists": [
    { "number": 1046, "description": "首页改版：导航与首屏Banner", "status": "pending",
      "author": "luochenhao", "base_cl": 1045, "created_at": "2026-11-28 14:20",
      "updated_at": "2026-11-28 14:20", "shelved_at": null, "sha": null,
      "files": [ { "path": "pages/index.html", "source_path": "C:\\Work\\ui-kit\\pages\\index.html",
                   "action": "modify", "size": 18432, "sha256": "…", "staged_path": "CL-1046/pages/index.html" } ] }
  ]
}
```

- `files` 字典大小写不敏感（写入时先删同路径异大小写键）。
- 读取损坏 JSON 时会另存 `state.json.broken-yyyyMMddHHmmss` 并退回默认状态。
- 写入为原子替换：临时文件 + `Flush(true)` + `File.Move(..., true)`；进程内 `lock` 串行。

## 3. 变更列表与暂存

| 操作 | 行为 |
| --- | --- |
| 建 CL | `number = max(synced_cl, 现有最大 CL) + 1`；内容写 `staging/CL-<n>/<path>` |
| 说明 | trim 后 ≥1 字符、不含空白；Core 无长度上限（前端限 200） |
| 加文件 | 路径 `NormalizeRelative`；同一 CL 重复路径拒绝；`action` 归一到 add/modify/delete |
| 根目录文件 | 非删除且路径不含 `/` → `root_file_forbidden` |
| 单文件上限 | `content.Length >= 50MB` → `file_too_large`（422） |
| 移除文件 | 删除条目与对应暂存副本 |
| 放弃 | 删除 CL 与整个暂存目录 |
| 搁置 | 提交到 `refs/heads/depotdesk/shelved/CL-<n>`，状态改 `shelved` |
| 取消搁置 | 状态改回 `pending`，不删远端分支、不重新下载内容 |
| 提交 | `POST /contents` 一次 commit；成功后删 CL、`synced_cl` 推进、本地置只读 |

暂存写入是 `File.WriteAllBytes`（非原子）；若随后保存 state 失败会留下孤儿暂存目录。

## 4. 路径还原（仓库路径 → 本地落点）

```
repoPath(src):
  if src 为空            → 报错「源路径不能为空」
  if src 以 root 开头    → 取相对（root 为盘根时不匹配空前缀）
  else if src 形如 "X:"  → 去掉盘符
  TrimStart 分隔符；按段用 "/" 连接
  每段拒绝 空 / "." / ".." / ":" / 非法文件名字符

target(root, repoPath):
  full = GetFullPath(root + segments)
  full 必须严格位于 root 之下，否则报错「目标路径越出工作区根」
```

| 源路径 | 工作区根 | 仓库路径 | 落点 |
| --- | --- | --- | --- |
| `D:\Work\ui-kit\pages\index.html` | `D:\Work\ui-kit` | `pages/index.html` | `D:\Work\ui-kit\pages\index.html` |
| `D:\A\B\C\D\E.txt` | `C:\` | `A/B/C/D/E.txt` | `C:\A\B\C\D\E.txt` |
| `E:\Exports\q4.pdf` | `C:\` | `Exports/q4.pdf` | `C:\Exports\q4.pdf` |
| `pages/index.html`（相对） | `C:\` | `pages/index.html` | `C:\pages\index.html` |

- 盘符不进仓库路径；根内文件优先相对路径，避免同一文件两套仓库路径。
- **仓库根目录文件禁止单独上传**，否则会直接写 `C:\` 根。
- 占用冲突：同一 CL 内同名路径拒绝；跨 CL 由落盘策略处理（覆盖前备份）。
- 未解析符号链接 / Junction；UNC 路径按 `server/share/x` 处理。

## 5. 下载、只读与签出

| 项 | 行为 |
| --- | --- |
| 策略 | `skip` / `rename` / `overwrite`；`ask` 在服务端按 `overwrite` 处理 |
| 备份 | 覆盖前复制到 `.depotdesk/backup/<时间戳>/<repo_path>` |
| 原子写 | `target.<guid>.tmp` → `Flush(true)` → `File.Move(temp, target, true)` |
| 只读 | 写成功后 `FileAttributes.ReadOnly`；`POST /api/files/readonly` 增删只读位 |
| 占位 | 未连接/raw 失败时写入 UTF-8 说明文本，`placeholder=true`，避免「看起来下载成功」 |
| 获取最新版 | 固定覆盖；本地 hash 与记录不符 → 409 `local_changed`；成功后对齐版本与 `remote_sha` |
| 标签下载 | 已存在文件一律跳过（区分「本地已是该版本」与「本地已修改」），不覆盖 |
| 重命名 | `name (i).ext`，i 最多到 999 |

签出（解除只读）只改本地属性，不上报服务端；v1.3.1 起「签出」与「只读文件被外部改写」统一显示为红色「已改动」。

## 6. 状态判定与版本口径

判定函数在 `src/DepotDesk.Core/FileStatus.cs`，规则与边界见 [09 版本管理方案](./09-versioning.md#3-文件状态机)：

```
!exists → notSynced；writable || localChanged → modified；
remoteChanged → outOfDate；其余 → synced
```

| 输入 | 来源 |
| --- | --- |
| `exists` | `landed_path` 存在 |
| `writable` | 文件属性不含 ReadOnly |
| `localChanged` | `sha256` 非空时与磁盘 hash 比较；读取异常视为已改 |
| `remoteChanged` | 优先比 blob sha；无 `remote_sha` 退化为 `local_rev < max_rev` |

- `#本地/#最大`：未下载 `#0/#最大` 且不画点；下载 HEAD 时本地 = 最大；下载历史版本时本地 = 该版本。
- `max_rev` 由 Gitea 每文件提交历史累计（`commits?stat=false`，30 秒缓存），失败退回本地计数再退回 1。
- 已知偏差：标签下载写死 `1/1`；历史计数最多 2000 条。

## 7. 本地清单字段（HTTP camelCase）

`GET /api/files/locals` 返回：`path`、`exists`、`readOnly`、`localRev`、`maxRev`、`changed`、`state`、`remoteChanged`、`size`、`landedPath`、`placeholder`。
`GET /api/gitea/tree` 返回：`path`、`size`、`sha`、`type`、`rev`、`state`、`localRev`、`maxRev`。

## 8. 并发、崩溃与恢复

- 进程内锁串行化 `state.json` 读写；**无跨进程锁**，多开实例会互相覆盖。
- 状态损坏自动备份；暂存孤儿目录不自动清理。
- 提交成功后先写 state 再删暂存；若中途崩溃可能残留 CL 记录。
- 无单实例互斥；无全局异常兜底，未处理异常进入 `errors.jsonl`。

## 9. 规则实现位置

| 规则 | 文件 |
| --- | --- |
| 路径 | `src/DepotDesk.Core/PathRules.cs` |
| 说明 | `src/DepotDesk.Core/DescriptionRules.cs` |
| 落盘 | `src/DepotDesk.Core/FileLanding.cs` |
| 状态 | `src/DepotDesk.Core/FileStatus.cs`、`LocalScanner.cs` |
| 暂存/CL | `src/DepotDesk.Core/ChangelistStore.cs` |
| 状态文件 | `src/DepotDesk.Core/StateStore.cs` |
| Gitea | `src/DepotDesk.Core/GiteaClient.cs` |
| 自检 | `src/DepotDesk.Core/SelfCheck.cs` |

## 10. 测试与验收

- 单测：`dotnet test tests\DepotDesk.Tests -c Release`（路径、说明、落盘、状态机、变更列表、本地代理集成）。
- 静态与冒烟：`node --test tests/check.mjs`、`node tests/smoke/run.mjs`。
- 对应验收：A4–A11、A13、A19（见 [01 §18](./01-design.md#18-验收)）与 09 的 A20–A25。
