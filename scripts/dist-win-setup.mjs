// dist:win:setup — 用 Inno Setup 把 release/win-unpacked 打成 DiskSpanning 安装包。
// Setup.exe 只含安装逻辑，体积大的文件进入 Setup-*.bin 分片。
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const unpacked = join(root, "release", "win-unpacked");
const iss = join(root, "installer", "DepotDesk.iss");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

if (!existsSync(join(unpacked, "GiteaArchive.exe"))) {
  console.error("[dist:win:setup] release/win-unpacked missing. Run: npm run dist:win:dir");
  process.exit(1);
}

const candidates = [
  process.env.ISCC,
  "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe",
  "C:\\Program Files\\Inno Setup 6\\ISCC.exe",
  join(process.env.LOCALAPPDATA ?? "", "Programs", "Inno Setup 6", "ISCC.exe"),
].filter(Boolean);

// Inno Setup 允许安装到自定义目录：从注册表的 InstallLocation 兜底查找
function isccFromRegistry() {
  const roots = [
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
    "HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
  ];
  for (const root of roots) {
    const reg = spawnSync("reg", ["query", root, "/s", "/v", "InstallLocation"], { encoding: "utf8" });
    const text = reg.stdout ?? "";
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/InstallLocation\s+REG_\w+\s+(.+)/i);
      if (!m) continue;
      const dir = m[1].trim();
      if (!/inno/i.test(dir)) continue;
      const candidate = join(dir, "ISCC.exe");
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

let iscc = candidates.find((p) => existsSync(p)) ?? isccFromRegistry();
if (!iscc) {
  console.error("[dist:win:setup] ISCC.exe not found. Install Inno Setup 6 first:");
  console.error("  winget install --id JRSoftware.InnoSetup -e --silent");
  console.error("  or set ISCC=C:\\path\\to\\ISCC.exe");
  process.exit(1);
}

const args = [`/DAppVersion=${pkg.version}`, iss];
console.log(`[dist:win:setup] "${iscc}" ${args.join(" ")}`);
const result = spawnSync(iscc, args, { stdio: "inherit", cwd: root });
if (result.error) {
  console.error(`[dist:win:setup] failed to run ISCC: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status ?? 1);

const outDir = join(root, "release", "installer");
const files = readdirSync(outDir)
  .map((name) => ({ name, size: statSync(join(outDir, name)).size }))
  .sort((a, b) => a.name.localeCompare(b.name));
console.log(`[dist:win:setup] done: ${outDir}`);
for (const f of files) {
  console.log(`  ${f.name}  ${(f.size / 1024 / 1024).toFixed(2)} MB`);
}
