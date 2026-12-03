import { attach } from './cdp.mjs';
const cdp = await attach();
const sleep = (ms) => cdp.sleep(ms);
await cdp.eval(`document.querySelector('#drawerClose').click()`);
await sleep(400);
await cdp.eval(`document.querySelector('[data-nav="history"]').click()`);
await sleep(1500);
const info = await cdp.eval(`(() => {
  const tr = document.querySelector('#historyBody tr[data-cl]');
  if (!tr) return 'no-row';
  tr.click();
  return 'ok';
})()`);
await sleep(2200);
const d = await cdp.eval(`({
  title: document.querySelector('#drawerTitle') && document.querySelector('#drawerTitle').innerText,
  diff: document.querySelectorAll('#drawerBody [data-diff-sha]').length,
  bodyText: (document.querySelector('#drawerBody') || {}).innerText ? document.querySelector('#drawerBody').innerText.slice(0, 400) : ''
})`);
console.log(info, JSON.stringify(d, null, 2));
cdp.close();
