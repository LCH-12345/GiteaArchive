# GiteaArchive

架在**团队已自建 Gitea** 之上的桌面文件版本管理客户端：交互参照 Perforce P4（工作区 / 变更列表 / 提交），版本事实源仍是 Git。

当前版本 **v1.3.3**（`release/installer/GiteaArchive-Setup-1.3.3.exe`）。桌面形态为 WinForms + WebView2 + 本地 Kestrel 代理，前端资源嵌入 exe。

## 功能

- 登录页：Gitea 地址（可省略协议，自动探测 http/https；记住上次）、账号、密码 / 令牌；桌面模式真实校验。
- 三语界面：中文 `zh-CN` / English `en-US` / Español (España) `es-ES`；原生对话框、托盘菜单跟随界面语言。
- 工作区：文件夹树（默认全折叠，筛选自动展开），**网盘列表** + **本地文件列表**双视图；状态只用颜色圆点，悬停显示文字，操作在右键菜单里。
- 状态与版本：未下载 / 已同步 / 可获取最新版 / 已改动四态；版本统一显示 `#本地/#最大`，未下载 `#0/#最大` 且不画点。
- 上传：改动说明必填（trim 后 ≥ 1 个字符、**不含空白**），内容真实暂存为变更列表；单文件必须小于 min(50 MB, 实例上限)。
- 待提交：提交（Gitea contents 接口，**一个 CL 一个 commit**）或搁置（分支 `depotdesk/shelved/CL-n`）。
- 下载：落点 = 工作区根 + 仓库路径（**去盘符**），覆盖前备份，落盘**只读**，修改需显式签出。
- 历史 / 标签：读取 Gitea commits 与 tags；支持单文件历史、提交差异、按标签整树下载、删除远端文件（先进待提交）。
- 其他：报错日志页、启动自检、托盘常驻、关闭窗口三选项、实例限额读取。

## 目录

```
docs/        设计规格（01 设计、02 Gitea 与本地代理、03 数据与路径、04 ADR、
             05 桌面测试版、06 打包、07 热修复、08 全功能版、09 版本管理方案）
prototype/   可点击原型 / 前端资源（index.html + styles.css + i18n.js + mock-data.js + native.js + app.js）
src/         Core 规则 / Server 本地代理 / Desktop WebView2 壳
tests/       静态检查、浏览器冒烟、xUnit
scripts/     构建、打包、logo 生成脚本
installer/   Inno Setup 脚本与中文语言文件
package.json 桌面版打包入口（dist:win:dir / dist:win:setup / dist:hotfix）
```

## 打开原型

直接双击 `prototype/index.html`（零依赖，无需构建）。登录页填任意地址 + 账号密码即可进入（浏览器模式只做本地校验，数据为示例）。
顶栏可切换语言与退出；工作区右键文件行可打开操作菜单。

## 桌面版

```powershell
npm run dist:win:dir     # 生成 release/win-unpacked（散文件，可直接运行）
npm run dist:win:setup   # 打成 Inno Setup 分片安装包
npm run dist:hotfix      # 生成热修复 zip（GiteaArchive.dll、DepotDesk.Server.dll、DepotDesk.Core.dll）
```

- 安装包：`release/installer/GiteaArchive-Setup-1.3.3.exe`（主程序约 2 MB，资源在 `-1.bin` / `-2.bin`）。
- 已装目录里可直接替换三个 dll 做增量更新；热修复见 [docs/07-hotfix.md](./docs/07-hotfix.md)。
- 运行时：.NET 7 自包含 `win-x64`，Windows 10 及以上；依赖系统 WebView2 Runtime（缺失时可降级用浏览器打开）。
- 本地代理：`127.0.0.1` 随机端口 + 一次性 token，只绑回环。

## 需求映射

| 编号 | 需求 | 落点 |
| --- | --- | --- |
| R1 | 对接团队已自建的 Gitea，只做互通 UI | [02](./docs/02-gitea-integration.md) |
| R2 | 上传时填写改动说明 | [01 §10](./docs/01-design.md#10-上传与变更列表) |
| R3 | 记录源路径，下载按「工作区根 + 仓库路径」还原（去盘符） | [03 §4](./docs/03-data-and-path.md#4-路径还原仓库路径--本地落点) |
| R4 | 登录页配置地址 / 账号 / 密码 | [01 §13](./docs/01-design.md#13-登录与连接) |
| R5 | 三语切换 | [01 §14](./docs/01-design.md#14-多语言) |
| R6 | 文件夹树与双列表 | [01 §7](./docs/01-design.md#7-双列表与文件夹树) |

## 关键规则

- 仓库路径 = 源路径在根内取相对，否则去掉盘符；落点 = 根 + 仓库路径。默认根 `C:\`，不可用时退回「我的文档\DepotDesk」。
- 仓库根目录文件禁止单独上传（会直接落到盘根）。
- 说明：trim 后至少 1 个字符，且不能包含空格或换行。
- 提交：一个 CL 一次 `POST /contents`，无分批、无 409 重放、无幂等键（见 [01 §19](./docs/01-design.md#19-已知偏差文档-vs-实现)）。
- 自检对象是 WebView2 运行时与本地代理，不是浏览器驱动；驱动只在自动化测试时使用。
- 单文件上限：暂存 50 MB，提交取 min(50 MB, 实例 `max_size`)，恰好等于也拒绝。

## 测试

```powershell
node --test tests/check.mjs                        # 静态：结构 / i18n / 数据 / 文档一致性
node tests/smoke/run.mjs                           # 浏览器：登录、双列表、右键菜单、上传、下载、设置
dotnet test tests\DepotDesk.Tests -c Release       # xUnit：路径/说明/落盘/变更列表 + 本地代理集成
```

冒烟需要本机 Chrome / Edge；找不到时输出 SKIP。

## 版本史

- v1.0.0：正式版产品名 GiteaArchive；删除改为进待提交；安装包可选路径、新图标。
- v1.1.0：桌面壳取真实源路径；超限文件在选择阶段拦下；网盘版本号递增；工作区可手动刷新、切回窗口刷新；`Depot-Machine`。
- v1.2.0：取消拖入；限额统一取实例值；上传成功后本地对齐版本并强制只读；支持托盘；窗口关闭可缩托盘。
- v1.3.0：按 [09 版本管理方案](./docs/09-versioning.md) 统一状态机；`#本地/#最大`；网盘未下载显示 `#0/#最大`；右键「获取最新版」。
- v1.3.1：状态点收敛为绿/琥珀/红，`#0` 不画点；本地状态 4 秒自动刷新。
- v1.3.2：最大版本改为 Gitea 文件历史条数（30 秒缓存）。
- v1.3.3：原生对话框/托盘/选择框语言跟随网页；修复真实路径上传与 refs 解析。

## 边界

- 原型（`prototype/`）在浏览器下是设计演示：登录只做本地校验，数据为示例；桌面模式才是真实读写。
- Gitea 无文件锁，签出只是本地约定；权限为仓库级。
- 待提交只在本机 `state.json`，换机看不到；CL 号靠 commit trailer 追溯。
- 大文件受实例与本地双重上限，LFS 不在范围内。
- 已知偏差与风险（四步提交/分批/重放未实现、ask 等价覆盖、标签下载版本 1/1、树首页截断、多实例覆盖等）见 [01 §19](./docs/01-design.md#19-已知偏差文档-vs-实现)。
