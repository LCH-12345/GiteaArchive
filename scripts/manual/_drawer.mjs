import { attach } from './cdp.mjs';
const cdp = await attach();
const sleep = (ms) => cdp.sleep(ms);
await cdp.eval(`document.querySelector('[data-nav="workspace"]').click()`);
await sleep(900);
await cdp.eval(`document.querySelector('#wsExpandAll').click()`);
await sleep(900);
const r = await cdp.eval(`(() => {
  const rows = [...document.querySelectorAll('#wsTree .tree-row[data-path]')];
  const row = rows.find((r) => r.innerText.includes('清单.txt'));
  if (!row) return 'no-row';
  const b = row.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 160, clientY: b.top + 12 }));
  return 'ok';
})()`);
console.log('ctx', r);
await sleep(600);
await cdp.eval(`document.querySelector('.ctx-item[data-ctx-act="versions"]').click()`);
await sleep(2600);
const d = await cdp.eval(`({
  title: document.querySelector('#drawerTitle').innerText,
  body: document.querySelector('#detailDrawerBody').innerText,
  diff: document.querySelectorAll('#detailDrawerBody [data-diff-sha]').length,
  html: document.querySelector('#detailDrawerBody').innerHTML.slice(0, 1500)
})`);
console.log(JSON.stringify(d, null, 2).slice(0, 4000));
cdp.close();
