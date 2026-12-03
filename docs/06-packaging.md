# 桌面版打包（散文件 + Inno Setup 分片安装包）

测试版从单文件 exe 改为「散文件目录 + 分片安装包」：

- `win-unpacked/` 里是可逐个替换的 dll/exe，改一个文件不需要重新打整个包；
- 安装包用 Inno Setup 的 `DiskSpanning`，主 `Setup.exe` 只有约 2 MB，其余资源在 `.bin` 分片里。

## 命令

```powershell
npm run dist:win:dir     # 1) 生成 release/win-unpacked（自包含 x64，非单文件）
npm run dist:win:setup   # 2) 用 Inno Setup 把上面的目录打成安装包
npm run dist:win         # 1+2 一起跑
```

没有全局 npm 时，用仓库里的便携 Node：

```powershell
cmd /c ".tmp\tools\node-v22.12.0-win-x64\npm.cmd run dist:win"
```

## 产物

| 路径 | 内容 |
| --- | --- |
| `release/win-unpacked/` | 约 380 个文件 / 165 MB，可直接运行 `DepotDesk.exe` |
| `release/installer/DepotDesk-Setup-<版本>.exe` | 安装入口，约 2 MB |
| `release/installer/DepotDesk-Setup-<版本>-1.bin` | 资源分片（约 48 MB） |
| `release/installer/DepotDesk-Setup-<版本>-2.bin` | 资源分片（约 9 MB） |

安装包默认装到 `{autopf}\Depot Desk`（当前用户目录，无需管理员）；安装时可选创建桌面快捷方式，装完可直接启动。

## 后续更新

1. 跑 `npm run dist:win:dir` 重新生成 `win-unpacked`；
2. 把变动的 `DepotDesk.exe` / `DepotDesk.dll` / `DepotDesk.Core.dll` / `DepotDesk.Server.dll` 等直接覆盖到已安装目录（`{app}`）即可；
3. 只有需要更新安装入口或分片时才重跑 `dist:win:setup`。

`DepotDesk.exe` 被占用时，`dist:win:dir` 会先 `taskkill /IM DepotDesk.exe /F`（Windows）。

## Inno Setup 来源

`scripts/dist-win-setup.mjs` 依次查找：`ISCC` 环境变量 → `Program Files` / `Program Files (x86)` / `%LOCALAPPDATA%\Programs` 下的 Inno Setup 6 → 注册表 `Uninstall` 项的 `InstallLocation`。找不到时提示安装：

```powershell
winget install --id JRSoftware.InnoSetup -e
```

中文安装界面使用仓库内 `installer/ChineseSimplified.isl`（便携版 Inno 不自带中文）。

## 版本号

`package.json` 的 `version` 与 `src/DepotDesk.Desktop/DepotDesk.Desktop.csproj` 的 `<Version>` 需要一起改；安装包文件名取自 `package.json`。
