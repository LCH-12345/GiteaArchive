#!/usr/bin/env node
// Build a hotfix zip that can be dropped into an existing install directory
// (win-unpacked or {app}) without reinstalling.
//
// Only assemblies whose code changed need to ship: the desktop assembly also
// embeds the web UI (prototype/*) as DepotDesk.Web.* resources, and the core
// assembly carries the Gitea client rules. Everything else is untouched.
//
// Usage: node scripts/dist-hotfix.mjs [--from <unpackedDir>]

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = pkg.version;

const fromIndex = process.argv.indexOf('--from');
const from = fromIndex >= 0 ? resolve(process.argv[fromIndex + 1]) : join(root, 'release', 'win-unpacked');
if (!existsSync(join(from, 'GiteaArchive.exe'))) {
  console.error(`[hotfix] missing ${join(from, 'GiteaArchive.exe')}; run "npm run dist:win:dir" first`);
  process.exit(1);
}

const files = ['GiteaArchive.dll', 'DepotDesk.Server.dll', 'DepotDesk.Core.dll'];
const outDir = join(root, 'release', 'hotfix');
const stage = join(outDir, `GiteaArchive-hotfix-${version}`);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

for (const name of files) {
  const src = join(from, name);
  if (!existsSync(src)) {
    console.error(`[hotfix] missing ${src}`);
    process.exit(1);
  }
  copyFileSync(src, join(stage, name));
}

const readme = `GiteaArchive ${version} hotfix
=====================================

Contents
  GiteaArchive.dll     desktop shell + embedded web UI (prototype/*)
  DepotDesk.Server.dll local agent (ASP.NET Core endpoints)
  DepotDesk.Core.dll   path rules, landing, Gitea client
  apply-hotfix.ps1     copies the dll files into an existing install
  README.txt           this file

What this fixes (${version})
  * Delete operations are now staged as changelists and submitted together
    with the change description; the remote file is removed in that commit.
  * The sync badge refreshes after a submit instead of staying at CL-0.
  * Uploads of files outside any folder are rejected (avoids writing to the
    workspace root, which may be C:\\).
  * Submit/delete shows a striped progress dialog in the sidebar blue.
  * Product renamed to GiteaArchive; sidebar enlarged for readability.

How to apply
  1. Close GiteaArchive (check Task Manager for GiteaArchive.exe).
  2. Right-click apply-hotfix.ps1 -> "Run with PowerShell", or:
       powershell -ExecutionPolicy Bypass -File apply-hotfix.ps1 -InstallDir "C:\\Program Files\\GiteaArchive"
  3. Start GiteaArchive again.

  The script backs up the replaced files to hotfix-backup-<timestamp> inside
  the install directory, so a rollback is just copying them back.

Manual apply
  Copy GiteaArchive.dll, DepotDesk.Server.dll and DepotDesk.Core.dll over the
  same names in the install directory (the folder containing GiteaArchive.exe).
`;

const ps = `param(
  [Parameter(Mandatory = $true)][string]$InstallDir
)
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not (Test-Path (Join-Path $InstallDir 'GiteaArchive.exe'))) {
  throw "InstallDir does not contain GiteaArchive.exe: $InstallDir"
}
if (Get-Process GiteaArchive -ErrorAction SilentlyContinue) {
  throw 'GiteaArchive is running. Close it (including tray/background) and retry.'
}
$backup = Join-Path $InstallDir ('hotfix-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backup | Out-Null
Get-ChildItem -Path $src -Filter '*.dll' | ForEach-Object {
  $dest = Join-Path $InstallDir $_.Name
  if (Test-Path $dest) { Copy-Item -LiteralPath $dest -Destination (Join-Path $backup $_.Name) -Force }
  Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
  Write-Host ("replaced " + $_.Name)
}
Write-Host ("Done. Backup: " + $backup)
Write-Host 'Start GiteaArchive again.'
`;

writeFileSync(join(stage, 'README.txt'), readme, 'utf8');
writeFileSync(join(stage, 'apply-hotfix.ps1'), ps, 'utf8');

const zip = join(outDir, `GiteaArchive-hotfix-${version}.zip`);
rmSync(zip, { force: true });
const psQuote = (p) => `'${p.replace(/'/g, "''")}'`;
execFileSync('powershell.exe', [
  '-NoProfile',
  '-Command',
  `Compress-Archive -Path ${psQuote(join(stage, '*'))} -DestinationPath ${psQuote(zip)} -Force`
], { stdio: 'inherit' });

const hash = createHash('sha256').update(readFileSync(zip)).digest('hex');
const size = (statSync(zip).size / (1024 * 1024)).toFixed(2);
console.log(`[hotfix] ${zip} (${size} MB)`);
console.log(`[hotfix] sha256 ${hash}`);
for (const name of files) {
  const p = join(stage, name);
  console.log(`[hotfix] ${name} ${(statSync(p).size / 1024).toFixed(0)} KB`);
}
