// 浏览器冒烟：用本机 Chrome/Edge 无头模式跑 tests/smoke/drive.html，
// 解析驱动页里记录的 PASS/FAIL 清单。找不到浏览器时优雅跳过。
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const driver = join(here, 'drive.html');
const url = pathToFileURL(driver).href;

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

const exe = candidates.find((p) => existsSync(p));
if (!exe) {
  console.log('SKIP 未找到 Chrome/Edge，跳过浏览器冒烟（静态检查仍可运行）');
  process.exit(0);
}

const args = [
  '--headless=new',
  '--disable-gpu',
  '--no-sandbox',
  '--allow-file-access-from-files',
  '--hide-scrollbars',
  '--window-size=1400,1200',
  '--virtual-time-budget=30000',
  '--dump-dom',
  url,
];

let dom = '';
try {
  dom = execFileSync(exe, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 64 * 1024 * 1024,
    timeout: 180000,
  });
} catch (err) {
  console.error('FAIL 无法启动无头浏览器：' + err.message);
  process.exit(1);
}

const results = [...dom.matchAll(/<li class="(ok|fail)">([^<]*)<\/li>/g)].map((m) => ({
  ok: m[1] === 'ok',
  text: m[2].trim(),
}));

if (!results.length) {
  console.error('FAIL 没有读取到冒烟清单，驱动页可能未执行');
  console.error('（提示：需要允许 file:// 页面互相访问，脚本已加 --allow-file-access-from-files）');
  process.exit(1);
}

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(r.text);

const summary = dom.match(/RESULT (ALL PASS|FAILED) · (\d+) checks · failed (\d+)/);
if (!summary) {
  console.error('FAIL 驱动页未给出最终结论');
  process.exit(1);
}

console.log(`\n${results.length} 项交互检查，失败 ${failed.length} 项`);
if (failed.length) {
  console.error('\n失败的检查：');
  for (const f of failed) console.error(' - ' + f.text);
  process.exit(1);
}

console.log('RESULT ALL PASS');
