// 补拍登录页（清掉抽屉与 toast），拍完后重新登录。
import fs from 'node:fs';
import path from 'node:path';
import { attach } from './cdp.mjs';

const lang = process.argv[2] === 'en' ? 'en' : 'zh';
const outDir = path.resolve('docs/manual/images', lang);
fs.mkdirSync(outDir, { recursive: true });
const cdp = await attach();
const sleep = (ms) => cdp.sleep(ms);
const ev = (e) => cdp.eval(e);
const J = JSON.stringify;
const log = (...a) => console.log(`[${lang}]`, ...a);
const VIS = (sel) => `(() => { const el = document.querySelector(${J(sel)}); if (!el) return false; const s = getComputedStyle(el); return s.display !== 'none' && el.getClientRects().length > 0; })()`;
async function waitFor(expr, timeout = 15000, label = expr) {
  const start = Date.now();
  for (;;) {
    let v = false; try { v = await ev(expr); } catch { v = false; }
    if (v) return true;
    if (Date.now() - start > timeout) throw new Error('超时: ' + label);
    await sleep(200);
  }
}

if (await ev(VIS('#detailDrawer'))) { await ev(`document.querySelector('#drawerClose').click()`); await sleep(600); }
const appOpen = await ev(VIS('#appShell'));
if (appOpen) {
  await ev(`document.querySelector('#userBtn').click()`);
  await waitFor(VIS('#confirmModal'), 8000, '退出确认');
  await sleep(300);
  await ev(`document.querySelector('#modalConfirm').click()`);
  await waitFor(VIS('#loginView'), 15000, '登录页');
  await sleep(1200);
}
// 登录页里抽屉宿主也要复位
await ev(`(() => { const d = document.querySelector('#detailDrawer'); if (d) d.hidden = true; const s = document.querySelector('#scrim'); if (s) s.hidden = true; return 'ok'; })()`);
await ev(`(() => { const el = document.querySelector('#loginLang'); el.value = ${J(lang === 'en' ? 'en-US' : 'zh-CN')}; el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })()`);
await sleep(5200); // 等 toast 自己消失

await cdp.viewport(1440, 900, 2);
await sleep(600);
await cdp.screenshot(path.join(outDir, '01-login.png'), {});
log('shot -> 01-login');

// 重新登录，保持应用可用
await ev(`(() => { const el = document.querySelector('#loginPass'); el.value = 'txwm0203..'; el.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; })()`);
await ev(`document.querySelector('#loginSubmit').click()`);
await waitFor(VIS('#appShell'), 25000, '登录成功');
await sleep(2500);
log('已重新登录');
cdp.close();
