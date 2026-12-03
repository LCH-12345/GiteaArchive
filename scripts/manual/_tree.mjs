import { attach } from './cdp.mjs';
const cdp = await attach();
const s = await cdp.eval(`({
  hash: location.hash,
  tree: document.querySelector('#wsTree').innerHTML.slice(0, 1200),
  rows: document.querySelectorAll('#wsTree tr').length,
  divRows: document.querySelectorAll('#wsTree [data-path]').length,
  tab: [...document.querySelectorAll('[data-ws-tab]')].map(b => b.getAttribute('data-ws-tab') + ':' + b.className).join(' | ')
})`);
console.log(JSON.stringify(s, null, 2).slice(0, 3000));
cdp.close();
