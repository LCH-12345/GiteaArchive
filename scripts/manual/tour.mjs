// Baseline tour: capture every screen as-is (no data seeding), zh-CN.
import { attach } from './cdp.mjs';
import { click, setVal, waitFor, shot } from './helpers.mjs';

const OUT = 'tmp/shots';
const cdp = await attach();
await cdp.viewport(1440, 900, 2);
await cdp.sleep(300);

const nav = async (route) => {
  await cdp.eval(`document.querySelectorAll('[data-nav="${route}"]')[0].click()`);
  await cdp.sleep(900);
};

// workspace with tree expanded
await nav('workspace');
await click(cdp, '#wsExpandAll');
await cdp.sleep(3200);
await shot(cdp, OUT, 'ws-remote');

await cdp.eval(`document.querySelector('[data-ws-tab="local"]').click()`);
await cdp.sleep(800);
await shot(cdp, OUT, 'ws-local');
await cdp.eval(`document.querySelector('[data-ws-tab="remote"]').click()`);
await cdp.sleep(400);

await nav('pending');
await shot(cdp, OUT, 'pending');

await nav('new');
await shot(cdp, OUT, 'upload');

await nav('history');
await cdp.sleep(1200);
await shot(cdp, OUT, 'history');

await nav('downloads');
await shot(cdp, OUT, 'downloads');

await nav('labels');
await cdp.sleep(800);
await shot(cdp, OUT, 'labels');

await nav('settings');
await cdp.sleep(1200);
await shot(cdp, OUT, 'settings');

console.log('done');
cdp.close();
