// dist:win:dir — 发布到 release/win-unpacked 的散文件目录（非单文件）。
// 目的：保留 dll/资源原样，安装包分片、后续更新时可直接替换改动的 dll。
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const project = join(root, "src", "DepotDesk.Desktop", "DepotDesk.Desktop.csproj");
const outDir = join(root, "release", "win-unpacked");

if (!existsSync(project)) {
  console.error(`[dist:win:dir] project not found: ${project}`);
  process.exit(1);
}

// 每次全量重发，避免 release 目录残留旧版本文件
if (existsSync(outDir)) {
  rmSync(outDir, { recursive: true, force: true });
}
mkdirSync(outDir, { recursive: true });

// 运行中的 GiteaArchive/旧 DepotDesk 会锁住 exe/dll，导致 publish 覆盖失败
if (process.platform === "win32") {
  spawnSync("taskkill", ["/IM", "GiteaArchive.exe", "/F"], { stdio: "ignore" });
  spawnSync("taskkill", ["/IM", "DepotDesk.exe", "/F"], { stdio: "ignore" });
}

const args = [
  "publish",
  project,
  "-c",
  "Release",
  "-r",
  "win-x64",
  "--self-contained",
  "true",
  "-p:PublishSingleFile=false",
  "-p:DebugType=none",
  "-p:GenerateDocumentationFile=false",
  "-o",
  outDir,
];

console.log(`[dist:win:dir] dotnet ${args.join(" ")}`);
const result = spawnSync("dotnet", args, { stdio: "inherit", cwd: root });
if (result.error) {
  console.error(`[dist:win:dir] failed to run dotnet: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

if (!existsSync(join(outDir, "GiteaArchive.exe"))) {
  console.error("[dist:win:dir] GiteaArchive.exe missing from output");
  process.exit(1);
}

let files = 0;
let bytes = 0;
for (const name of readdirSync(outDir)) {
  const stat = statSync(join(outDir, name));
  if (stat.isFile()) {
    files += 1;
    bytes += stat.size;
  }
}

console.log(
  `[dist:win:dir] done: ${outDir} (${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB)`
);
console.log("[dist:win:dir] next: npm run dist:win:setup");
