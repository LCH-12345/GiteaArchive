// 一次性修图脚本：清掉重复的搁置 CL / 已完成的下载记录，再补拍 13/15/16 三张图。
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
async function gotoRoute(route) {
  await click(`[data-nav="${route}"]`);
  await waitFor(VIS(`#screen-${route}`), 10000, route);
  await sleep(700);
}
async function selectCl(number) {
  const r = await ev(`(() => {
    const items = [...document.querySelectorAll('#pendingList .side-item')];
    const it = items.find((i) => (i.innerText || '').includes(${J('CL-' + number)}));
    if (!it) return 'no-item';
    it.click();
    return 'ok';
  })()`);
  await sleep(900);
  return r;
}

const abandon = process.argv.slice(3).map(Number).filter(Boolean);

for (const n of abandon) {
  await gotoRoute('pending');
  const r = await selectCl(n);
  log('select', n, r);
  if (r !== 'ok') continue;
  await click('#pendingAbandonBtn');
  await waitFor(VIS('#confirmModal'), 6000, '放弃确认框');
  await sleep(400);
  await click('#modalConfirm');
  await sleep(1800);
  await click('#syncNowBtn');
  await sleep(3000);
}

// 清理已完成的下载
await gotoRoute('downloads');
await click('#clearDoneBtn');
await sleep(1200);

// 补拍下载：下载 清单.txt
const file = lang === 'en' ? 'checklist.txt' : '清单.txt';
await gotoRoute('workspace');
await waitFor(`document.querySelectorAll('#wsTree .tree-row[data-path]').length >= 3`, 15000, '树');
await click('#wsExpandAll');
await sleep(700);
const ctx = await ev(`(() => {
  const rows = [...document.querySelectorAll('#wsTree .tree-row[data-path]')];
  const row = rows.find((r) => (r.innerText || '').includes(${J(file)}));
  if (!row) return 'no-row';
  const b = row.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 160, clientY: b.top + 12 }));
  return 'ok';
})()`);
log('ctx', ctx);
await waitFor(VIS('#ctxMenu'), 6000, '右键菜单');
await sleep(300);
await click('.ctx-item[data-ctx-act="download"]');
await sleep(600);
await gotoRoute('downloads');
await sleep(1000);
await shot('15-downloads-running');
await sleep(7000);
await shot('16-downloads-done');

// 补拍待提交（搁置项）
await gotoRoute('pending');
await click('#syncNowBtn');
await sleep(3500);
const target = Number(process.argv[4 + 0] || 0) || 0;
const first = await ev(`(() => {
  const items = [...document.querySelectorAll('#pendingList .side-item')];
  if (!items.length) return 'empty';
  items[0].click();
  return items.length;
})()`);
log('pending items:', first);
await sleep(1200);
await shot('13-pending-shelved');

cdp.close();
