# 桌面测试版（v0.2.0-test）

这是**可运行的 Windows 测试版**：一个 WinForms + WebView2 桌面壳，内嵌本地代理（Kestrel）与现有原型前端。
目标是把设计里"浏览器写不了本地文件"的那一段真正跑通：下载落盘、落盘只读、签出、启动自检、Gitea 连接，
并把工作区网表、上传暂存、待提交、历史、标签接到真实数据。

仍未完成：diff 查看、按标签下载、限额自动拆批、删除远端文件（见文末"边界"）。
> v0.3.0 已补齐上述四项，增量说明见 [08-full-version.md](./08-full-version.md)。

## 组成

```
src/DepotDesk.Core/     纯规则：路径、改动说明、state.json、变更列表暂存、落盘与只读、自检、Gitea 客户端
src/DepotDesk.Server/   本地代理：静态站点 + /api/*，只监听 127.0.0.1，token + Origin 双闸
src/DepotDesk.Desktop/  WebView2 壳、--server-only 调试模式
prototype/native.js     前端适配层：检测到 window.DEPOT_DESK 时改走真实 API
tests/DepotDesk.Tests/  xUnit：规则单测 + 本地代理集成测试
scripts/dist-win-dir.mjs / dist-win-setup.mjs  打包脚本
installer/DepotDesk.iss Inno Setup 安装脚本（DiskSpanning 分片）
```

## 构建

```powershell
npm run dist:win:dir     # release/win-unpacked（散文件，自包含 x64）
npm run dist:win:setup   # release/installer/DepotDesk-Setup-0.2.0.exe + .bin 分片
npm run dist:win         # 两者一起
```

安装包主程序约 2 MB，资源分到 `.bin` 分片；已装目录里可直接替换 `DepotDesk*.dll` 做增量更新。
打包细节见 [06-packaging](./06-packaging.md)。

旧的单文件脚本 `scripts/build-test-version.ps1` 仍保留（产物在 `dist\DepotDesk\DepotDesk.exe`），但日常更新用上面的散文件方案。

只跑测试：

```powershell
dotnet test tests\DepotDesk.Tests -c Release       # 60 项
node --test tests/check.mjs                        # 20 项
```

> 本机只装了 .NET 7 SDK。`Directory.Build.props` 里关闭了 Roslyn 分析器：SDK 7.0.302 的
> `PlatformCompatibilityAnalyzer` 在本机编译 WinForms 时会触发 `Internal CLR error (0x80131506)`。
> 换到装有 .NET 8+ SDK 的机器后可以删掉那两行。

## 运行

双击 `DepotDesk.exe`（或开始菜单里的 Depot Desk）。首次启动会：

1. 把内嵌的 `prototype/` 释放到 `%LOCALAPPDATA%\DepotDesk\web\<hash>\`；
2. 在回环地址起本地代理（随机端口，仅本机可访问）；
3. 探测 WebView2 Runtime，结果写进 `%APPDATA%\DepotDesk\selfcheck.json` 和工作区根的 `.depotdesk\selfcheck.json`；
4. 打开窗口（最大化），落到登录页。

**桌面模式登录会真实请求 Gitea**（`GET /api/v1/version` + `/user`）：连不上、地址错或凭证被拒都会留在登录页并显示原因，不会进入应用。地址没写协议时自动先试 `https://`，失败再试 `http://`；HTTPS 证书必须由系统信任；自签名证书会被拒绝，请改用 http:// 地址或换受信任证书。原型（`file://`）仍是本地校验。

进入后：

- **工作区**：网盘列表来自 `GET /git/trees/{branch}?recursive=1`；本地列表扫描工作区根下的真实文件。
- **上传**：选中的文件用 `FileReader` 读成 base64 传给本地代理，写成 `state.json` 里的变更列表（暂存内容在 `%APPDATA%\DepotDesk\staging\CL-<n>\`），不再"创建即提交"。
- **待提交**：提交走 Gitea Git Data API（blobs → trees → commits → 更新 ref），一个变更列表 = 一个 commit；搁置写到 `refs/depotdesk/shelved/CL-<n>`；放弃删除暂存。
- **历史 / 标签**：读取 `GET /commits` 与 `GET /tags`。
- **下载中心 / 右键"下载"**：真实写盘到 `工作区根 + 仓库路径`，写盘后置 `FILE_ATTRIBUTE_READONLY`；覆盖前把旧文件备份到 `<工作区根>\.depotdesk\backup\<时间戳>\`。
- **右键"解除只读 / 设为只读"**：真实改文件属性；**"打开"**：资源管理器定位文件。
- **连接与设置**：测试连接真实请求 `GET /api/v1/version` 与 `/user`，成功后显示账号、地址与 Gitea 版本；重新自检；保存设置写 `state.json`。

未连接 Gitea 时下载会写入**占位内容**，文件里写着来源路径和说明，下载行也会标注"测试版占位内容（未连接 Gitea）"——这是测试版刻意保留的降级路径；提交/搁置返回 409 `gitea_not_connected`。

### 调试模式

```powershell
# 只起本地代理，不开窗口（方便 curl / 自动化）
.\DepotDesk.exe --server-only --port 0 --state-dir C:\Temp\dd-state --root C:\Temp\dd-ws

# 用源码里的 prototype 作为站点目录，改前端不用重新发布
.\DepotDesk.exe --web-dir F:\Database\prototype
```

`--server-only` 会把 `DEPOTDESK_URL` / `DEPOTDESK_TOKEN` / `DEPOTDESK_STATE` 打到控制台；
除 `/api/health` 外所有 API 都要带 `X-Depot-Token`。

## 数据落在哪

| 内容 | 位置 |
| --- | --- |
| 工作区状态（根、仓库、分支、文件记录、变更列表） | `%APPDATA%\DepotDesk\state.json` |
| 上传暂存内容 | `%APPDATA%\DepotDesk\staging\CL-<n>\` |
| 自检结果 | `%APPDATA%\DepotDesk\selfcheck.json`、`<工作区根>\.depotdesk\selfcheck.json` |
| 代理日志 | `%APPDATA%\DepotDesk\depotdesk.log` |
| 覆盖前备份 | `<工作区根>\.depotdesk\backup\` |
| 前端静态资源 | `%LOCALAPPDATA%\DepotDesk\web\` |

## 安全

- 本地代理只绑定 `127.0.0.1`，端口随机；每次启动生成新 token，通过注入的 `window.DEPOT_DESK` 传给页面。
- API 校验 `X-Depot-Token`；带 `Origin` 且与本机地址不一致的请求返回 403。
- 写盘路径必须落在工作区根之内（`..`、绝对路径越界都返回 422）。
- 密码/令牌不写磁盘，只保存在进程内存里。

## 边界（测试版没做的）

- ~~diff 查看、按标签下载、限额自动拆批、删除远端文件仍是原型交互。~~ v0.3.0 已实现，见 [08-full-version.md](./08-full-version.md)。
- 只支持一个工作区；分支取 `state.json` 里的 `branch`。
- 登录会校验地址与账号（连不上就进不去）；Gitea 的额外权限限制仍以接口返回为准。

## 截图

![测试版下载中心](images/desktop-test-downloads.png)

![测试版待提交（真实变更列表）](images/desktop-test-pending.png)

![测试版连接与设置](images/desktop-test-settings.png)
