import { attach } from './cdp.mjs';

const cdp = await attach();
const info = await cdp.eval(`(() => ({
  title: document.title,
  hash: location.hash,
  loginHidden: document.querySelector('#loginView')?.hidden,
  shellHidden: document.querySelector('#appShell')?.hidden,
  bodyText: document.body.innerText.slice(0, 600)
}))()`);
console.log(JSON.stringify(info, null, 2));
await cdp.viewport(1280, 800, 1);
await cdp.sleep(500);
await cdp.screenshot('tmp/probe.png');
console.log('shot tmp/probe.png');
cdp.close();
