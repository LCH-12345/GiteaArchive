import { attach } from './cdp.mjs';
const cdp = await attach();
const s = await cdp.eval(`({
  hash: location.hash,
  screens: [...document.querySelectorAll('section[id^="screen-"]')].map(s => s.id + ':' + (s.hidden ? 'h' : 'v')),
  progress: !document.querySelector('#progressModal').hidden,
  list: document.querySelector('#pendingList').innerText,
  badge: document.querySelector('#pendingStatusBadge')?.textContent,
  title: document.querySelector('#pendingDetailTitle')?.textContent,
  toast: document.querySelector('#toasts').innerText
})`);
console.log(JSON.stringify(s, null, 2));
cdp.close();
