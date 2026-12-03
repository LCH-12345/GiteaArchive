# 0.2.1 热修复与安装包

## 修复内容

1. **地址不带 `https://` 也能连上**
   - 地址框不再自动补 `https://`，输入什么就保留什么；
   - 本地代理先并行探测 `http://` 与 `https://` 的 `GET /api/v1/version`，谁先应答就用谁；
   - 内网明文 Gitea（如 `192.168.1.10:3000`）直接填 `host:port` 即可。
2. **账号错误不再放行**
   - `/api/v1/user` 返回 401/403 时登录失败，提示「账号、密码或访问令牌不正确」；
   - 登录成功与否只看 Gitea 的真实应答。
3. **删除自填充**
   - 设置页地址框不再预填 `https://git.studio.lan`；
   - 登录页与设置页都不再改写用户输入的协议。
4. 自签名 / 内网证书开关保留，勾选后仍然跳过证书链校验。

## 交付物

| 文件 | 说明 |
| --- | --- |
| `release/hotfix/DepotDesk-hotfix-0.2.1.zip` | 热修复补丁（约 0.15 MB），只含 `DepotDesk.dll`、`DepotDesk.Core.dll` |
| `release/win-unpacked/` | 完整散文件目录（380 文件 / 165 MB） |
| `release/installer/DepotDesk-Setup-0.2.1.exe` + `-1.bin` + `-2.bin` | 0.2.1 安装包（分片） |

## 应用热修复

补丁适用于已安装的 0.2.0（或 0.2.1 散目录），不需要重装：

1. 完全退出 Depot Desk（任务管理器确认 `DepotDesk.exe` 已结束）；
2. 解压 zip，右键 `apply-hotfix.ps1` →「使用 PowerShell 运行」，或：

   ```powershell
   powershell -ExecutionPolicy Bypass -File apply-hotfix.ps1 -InstallDir "C:\Program Files\Depot Desk"
   ```

3. 重新启动 Depot Desk。

脚本会把被替换的两个 dll 备份到安装目录下的 `hotfix-backup-<时间戳>\`，回滚直接拷回。

手动替换同理：把 zip 里的两个 dll 覆盖到 `DepotDesk.exe` 所在目录即可；Web UI 嵌在 `DepotDesk.dll` 里，不需要单独替换前端文件。

## 重新生成补丁

```powershell
npm run dist:win:dir   # 先出 win-unpacked
npm run dist:hotfix    # 出 release/hotfix/DepotDesk-hotfix-<version>.zip
```

`npm run dist:win` 会依次执行 dir → setup → hotfix。

## 验证

- `dotnet test`：64 项通过（含自签证书、无协议 http 回退、错误凭证 401 三类连接测试）；
- `node --test tests/check.mjs`：20 项通过；
- 真实发布版 E2E：无协议地址 `127.0.0.1:9` 停在登录页并给出「已自动尝试 http:// 与 https://」；`127.0.0.1:8801`（假 Gitea，明文 HTTP）成功登录。
