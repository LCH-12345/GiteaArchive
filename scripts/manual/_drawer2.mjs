import { attach } from './cdp.mjs';
const cdp = await attach();
const d = await cdp.eval(`({
  open: !document.querySelector('#detailDrawer').hidden,
  cls: document.querySelector('#detailDrawer').className,
  ids: [...document.querySelectorAll('#detailDrawer [id]')].map(e => e.id).join(','),
  head: document.querySelector('#detailDrawer').innerHTML.slice(0, 900),
  diff: document.querySelectorAll('#detailDrawer [data-diff-sha]').length,
  btns: [...document.querySelectorAll('#detailDrawer [data-diff-sha],#detailDrawer [data-ver-ref]')].length
})`);
console.log(JSON.stringify(d, null, 2).slice(0, 4000));
cdp.close();
