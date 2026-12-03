import { attach } from './cdp.mjs';
const cdp = await attach();
await cdp.eval(`document.querySelectorAll('[data-nav="pending"]')[0].click()`);
await cdp.sleep(600);
await cdp.eval(`document.querySelector('#wsSyncBtn').click()`);
await cdp.sleep(3000);
const t = await cdp.eval(`({ list: document.querySelector('#pendingList').innerText, badge: document.querySelector('#pendingStatusBadge')?.textContent, hash: location.hash })`);
console.log(JSON.stringify(t, null, 2));
cdp.close();
