# 版本管理方案（对应 P4 示意图）

> 依据：根目录 `P4版本管理示意图.png`（P4V 中工作区文件相对 depot 的 4 种提示）。
> 交互参照 Perforce P4 的「depot / workspace / 变更列表」，版本事实源仍是 Gitea 的 commit。
> 本文只约定 GiteaArchive 侧的行为与数据口径，不改动 Gitea 部署。

## 1. 目标

- 图里的 4 种文件状态能**判定、显示、操作**，不靠人猜；
- 版本号统一为 `#本地/最大`；
- 日常工作流固定：**同步 → 签出 → 编辑 → 加入待提交 → 提交 → 回只读**。

## 2. 概念映射

| P4 | GiteaArchive | Gitea 侧实现 |
| --- | --- | --- |
| Depot | 远端分支（`workspace.branch`） | 分支 HEAD 的 tree |
| Workspace | 工作区根 + 仓库路径 | 本地文件 + `state.json` |
| File revision `#n` | `local_rev` / `max_rev` | `max_rev` = 该文件在 Gitea 分支历史中的提交次数；本地记录下载/提交的序号与 blob sha |
| Checkout | 解除只读（签出） | 仅本地属性，不锁服务端 |
| Changelist | 变更列表 | 本地 `state.json` + commit trailer `Depot-Change` |
| Submit | 提交变更列表 | `POST /repos/{o}/{r}/contents`，多文件一次 commit |
| Shelve | 搁置 | 分支 `refs/heads/depotdesk/shelved/CL-n` |
| Label | 基线标签 | Gitea tag |
| Sync / Have list | 获取最新版 / 同步基线 | 下载分支 HEAD + 备份覆盖 |

## 3. 文件状态机

判定只依赖 4 个输入：本地是否存在、是否可写（只读位）、本地内容 hash 是否等于记录 hash、远端 blob sha 是否等于下载时记录的 `remote_sha`。

| 状态 | 判定顺序 | 圆点 | 图中提示 | 可用操作 |
| --- | --- | --- | --- | --- |
| 未下载 `notSynced` | 远端有、本地无记录或文件不存在 | 无（`#0` 不画点） | `not synced in your workspace` | 下载到工作区 |
| 最新 `synced` | 本地内容未变、远端未变 | 绿 | `latest revision (#1 of 1)` | 签出 / 看历史版本 |
| 非最新 `outOfDate` | 本地未变、远端已有新提交 | 琥珀 | `not latest revision (#7 of 14)` | **获取最新版** |
| 已改动 `modified` | 文件可写（已签出），或仍只读但内容 ≠ 记录 hash | 红 | `checked out in default changelist` / 外部改写 | 加入待提交 / 还原只读 / 获取最新版覆盖 |

判定顺序（纯函数，从前往后命中即停）：

```
1. !exists                    → notSynced（#0 不画点）
2. writable || localChanged   → modified
3. remoteChanged              → outOfDate
4. 其余                       → synced
```

- `writable` = 文件属性不带只读（即已签出）；v1.3.1 起签出不再单独成态，与“内容被外部改写”统一为「已改动」红点。
- `remoteChanged` = 远端 tree 的 blob sha ≠ 记录的 `remote_sha`；旧记录没有 `remote_sha` 时退化为按 `local_rev < max_rev` 判断。
- 「加入待提交」是在前端叠加的提交态（蓝），不属于文件状态机。
- 本地状态由前端定时（4 秒）与切回窗口时自动拉取并刷新，颜色随状态即时更新，不需要重启软件。

## 4. 版本号口径

- 显示 `#本地/最大`，如 `#2/3`；未下载显示 `#0/最大`，且 **#0 不显示状态点**（v1.2.0 既有规则）。
- `local_rev`：下载时写入；下载分支 HEAD 时 = `max_rev`，下载历史版本时 = 该版本的序号。
- `max_rev`：**以 Gitea 的文件历史为准**——`GET /repos/{o}/{r}/commits?sha=分支&stat=false` 按 `files[].filename` 累计该路径的提交次数（服务端缓存 30 秒，提交后强制刷新）；`stat=false` 只取文件清单不统计增删行，避免实例逐提交算 diff 造成卡顿。Gitea 连不上时退回本地 `revisions` 计数。他人用 git 直接提交后也会同步变大，不再是“只作展示”的本地估算。
- 「是否最新」以 blob sha 为准，不信数字：下载与提交成功时都把远端 blob sha 写进 `remote_sha`。

## 5. 操作定义

| 操作 | 行为 |
| --- | --- |
| 下载 / 同步 | 下载指定 ref（默认分支名）内容；覆盖前备份到 `.depotdesk/backup/<时间戳>/<repo_path>`；落盘后设只读，写 `local_rev` / `max_rev` / `remote_sha` |
| 获取最新版（新增） | 远端 HEAD raw → 校验本地未改动 → 备份 → 覆盖 → 只读 → 版本对齐、`remote_sha` 更新；本地有改动返回 409 `local_changed`，提示先还原或另存 |
| 签出 / 还原只读 | `POST /api/files/readonly`，只改本地属性；签出不进服务端 |
| 加入待提交 | 上传/暂存文件内容生成变更列表（多文件可同属一个 CL） |
| 提交 | 一个 CL 一个 commit；成功后按 Gitea 历史刷新 `local_rev = max_rev = 该文件提交次数`，强制只读，回填 `remote_sha`；一次 `POST /contents` 完成，失败即返回错误，不自动重放（无 409 重试，见 01 §19） |
| 搁置 | 提交到 `refs/heads/depotdesk/shelved/CL-n`，本地文件不动 |
| 基线 / 回滚 | 基线 = tag；回滚 = 反向提交（旧内容重新提交 / 新文件删除），不改写历史 |
| 删除 | 加入 CL，`operation=delete`；提交成功后才从本地索引移除 |

## 6. 并发与覆盖

- Gitea **没有文件锁**：签出是本地约定，不阻止他人修改同一文件，也不做独占提示之外的强制。
- 提交是「最后写入者赢」：Gitea 侧没有版本前置校验，提交失败不会自动重放；同一文件已被他人更新时，UI 提示先「获取最新版」再提交。
- 本地有改动时「获取最新版」一律 409 `local_changed` 拦截，提示先还原或另存，不会静默覆盖本地内容。
- 待提交只存在本机 `state.json`，换机器看不到；CL 号靠 commit trailer `Depot-Change` 追溯。

## 7. 相对现状的改动

| 项 | 现状 | 本方案 |
| --- | --- | --- |
| `FileEntry` | 有 `sha256`，无远端 sha | 新增 `remote_sha`（下载 / 提交成功时写入） |
| 状态判定 | `LocalScanner` 只算 `exists / readonly / changed`，前端把缺失和不一致一律标红 | 新增纯函数状态机，返回 `state` + `localChanged / remoteChanged / writable` |
| 网盘列表 | tree 只回 `rev`、`sha` | 服务端按状态机回填 `state`，前端按状态渲染与提示 |
| 获取最新版 | 无（只能整文件下载 / 重新下载） | 新增端点，带备份与 `local_changed` 拦截 |
| 测试 | 有落盘 / 扫描用例 | 状态机表驱动单测 + 集成用例（见 §8） |

## 8. 验收标准

| 编号 | 验收 |
| --- | --- |
| A20 | 四种状态判定正确：缺失→`#0` 无点、最新→绿、远端新版→琥珀、签出或只读被外部改写→红 |
| A21 | 远端有新提交而本地未改时显示「非最新」，获取最新版后变「最新」，旧内容在 `.depotdesk/backup` 可找回 |
| A22 | 签出后文件可写、状态变红；还原只读且无差异后回到「最新」 |
| A23 | 本地已改时获取最新版被 409 `local_changed` 拦截，提示先还原或另存，不静默覆盖 |
| A24 | 提交成功后 `#本地/最大` 同步 +1、文件重设只读、`remote_sha` 更新为本次 blob sha |
| A25 | `#0/最大` 文件不显示状态点 |

## 9. 边界（不做的）

- 不做服务端文件锁、独占签出（Gitea 无此能力）。
- 不做跨机共享的 pending 变更列表（待提交只在本机）。
- 版本数字不追求与 git 全局历史逐一对齐，只作展示；真实历史以历史页为准。
- 大文件仍受单文件上限约束，走 LFS 不在本方案内。
- 权限仍是仓库级，无法按文件授权。

## 10. 实施顺序

1. `FileEntry.remote_sha` + 状态机纯函数（`src/DepotDesk.Core/FileStatus.cs`）+ 单测；
2. `/api/gitea/tree` 回填 `state`，前端状态映射与三语文案；
3. 新增「获取最新版」端点（备份 + 409）与右键菜单入口；
4. 已修改红点提示与提交前同步校验；
5. 冒烟用例与本文档验收项对齐。
