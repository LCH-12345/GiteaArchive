// 只补拍工作区相关的 4 张图（不产生任何数据变更）。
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
async function shot(name, w = 1440, h = 900) {
  await cdp.viewport(w, h, 2); await sleep(500);
  await cdp.screenshot(path.join(outDir, name + '.png'), {});
  log('shot ->', name);
  await cdp.viewport(1440, 900, 2); await sleep(200);
}
const click = (sel) => ev(`(() => { const el = document.querySelector(${J(sel)}); if (!el) return 'missing'; el.click(); return 'ok'; })()`);

// 关掉可能开着的抽屉/右键菜单/弹框
if (await ev(VIS('#detailDrawer'))) { await click('#drawerClose'); await sleep(600); }
await ev(`(() => { const m = document.querySelector('#ctxMenu'); if (m) { m.style.display = ''; m.hidden = true; } return 'ok'; })()`);

await click('[data-nav="workspace"]');
await waitFor(VIS('#screen-workspace'), 10000, '工作区');
await sleep(800);
await click('#syncNowBtn');
await sleep(3000);
await waitFor(`document.querySelectorAll('#wsTree .tree-row[data-path]').length >= 3`, 15000, '树');
await click('#wsExpandAll');
await sleep(900);
await shot('02-workspace');

await click('[data-ws-tab="local"]');
await sleep(900);
await shot('03-workspace-local');
await click('[data-ws-tab="remote"]');
await sleep(900);
await waitFor(`document.querySelectorAll('#wsTree .tree-row[data-path]').length >= 3`, 15000, '树2');
await click('#wsExpandAll');
await sleep(700);

const ctx = await ev(`(() => {
  const rows = [...document.querySelectorAll('#wsTree .tree-row[data-path]')];
  const row = rows.find((r) => (r.innerText || '').includes('README.md'));
  if (!row) return 'no-row';
  const b = row.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 160, clientY: b.top + 12 }));
  return 'ok';
})()`);
log('ctx', ctx);
await waitFor(VIS('#ctxMenu'), 6000, '右键菜单');
await sleep(350);
await shot('04-context-menu');

await click('.ctx-item[data-ctx-act="versions"]');
await waitFor(VIS('#detailDrawer'), 8000, '抽屉');
await sleep(2500);
await shot('05-version-history');
await click('#drawerClose');
await sleep(600);

cdp.close();
