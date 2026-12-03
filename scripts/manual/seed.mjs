// Seed demo content through the real upload flow (real commits to Luochenhao/test),
// and capture the upload / pending / progress / submitted states.
import { attach } from './cdp.mjs';
import { click, setVal, waitFor, shot } from './helpers.mjs';

const OUT = 'tmp/shots';
const cdp = await attach();
await cdp.viewport(1440, 900, 2);

async function nav(route) {
  await cdp.eval(`document.querySelectorAll('[data-nav="${route}"]')[0].click()`);
  await cdp.sleep(700);
}

async function dropFiles(files) {
  const payload = JSON.stringify(files);
  await cdp.eval(`(() => {
    const files = ${payload};
    const dt = new DataTransfer();
    files.forEach(f => dt.items.add(new File([f.content], f.name, { type: 'text/plain' })));
    const dz = document.querySelector('#dropzone');
    dz.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return dt.files.length;
  })()`);
}

// ---------- CL-A: three files ----------
await nav('new');
await dropFiles([
  { name: '手册演示/示例文件/README.md', content: '# 手册演示\n\n这是 GiteaArchive 使用说明书的演示文件，\n用来说明「上传 → 变更列表 → 提交」的完整链路。\n' },
  { name: '手册演示/示例文件/配置示例.ini', content: '[demo]\nmode = manual\nversion = 1.0.0\nlocale = zh-CN\n' },
  { name: '手册演示/示例文件/清单.txt', content: '登录\n工作区\n待提交\n上传\n历史\n下载中心\n基线标签\n连接与设置\n' }
]);
await waitFor(cdp, `document.querySelectorAll('#stagedBody tr').length === 3`, { label: 'staged 3 files' });
await setVal(cdp, '#descInput', '演示-新增手册演示文件');
await cdp.sleep(600);
await shot(cdp, OUT, 'zh-upload-filled');
console.log('captured upload-filled');

await click(cdp, '#createBtn');
await waitFor(cdp, `location.hash === '#/pending' && document.querySelectorAll('#pendingList .side-item').length > 0`, { timeout: 20000, label: 'pending after create' });
await cdp.sleep(3500);
await shot(cdp, OUT, 'zh-pending-draft');
const clInfo = await cdp.eval(`({ hash: location.hash, list: document.querySelector('#pendingList').innerText, detail: document.querySelector('#pendingDetailCard').innerText.slice(0,400) })`);
console.log(JSON.stringify(clInfo, null, 2));

// submit with progress capture
await click(cdp, '#pendingSubmitBtn');
await cdp.sleep(250);
await shot(cdp, OUT, 'zh-progress');
await waitFor(cdp, `location.hash === '#/history'`, { timeout: 30000, label: 'history after submit' });
await cdp.sleep(800);
await shot(cdp, OUT, 'zh-history-submitted');
console.log('submitted CL-A');

// ---------- CL-B: one file, then shelve ----------
await nav('new');
await dropFiles([{ name: '手册演示/下载演示/说明.md', content: '# 下载演示\n\n这个文件用来演示「下载到工作区 → 落盘 → 设为只读」的流程。\n' }]);
await waitFor(cdp, `document.querySelectorAll('#stagedBody tr').length === 1`, { label: 'staged 1 file' });
await setVal(cdp, '#descInput', '演示-新增下载演示文件');
await cdp.sleep(300);
await click(cdp, '#createBtn');
await waitFor(cdp, `location.hash === '#/pending' && document.querySelectorAll('#pendingList .side-item').length > 0`, { timeout: 20000, label: 'pending CL-B' });
await cdp.sleep(1200);
await click(cdp, '#pendingShelveBtn');
await cdp.sleep(3500);
await shot(cdp, OUT, 'zh-pending-shelved');
const after = await cdp.eval(`({ list: document.querySelector('#pendingList').innerText, detail: document.querySelector('#pendingDetailCard').innerText.slice(0,400) })`);
console.log(JSON.stringify(after, null, 2));
cdp.close();
