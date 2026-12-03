// 生成说明书演示图片：用已安装的 GiteaArchive（WebView2 + CDP）真实操作并截图。
// 用法：node scripts/manual/capture.mjs zh|en
import fs from 'node:fs';
import path from 'node:path';
import { attach } from './cdp.mjs';

const lang = process.argv[2] === 'en' ? 'en' : 'zh';
const outDir = path.resolve('docs/manual/images', lang);
fs.mkdirSync(outDir, { recursive: true });

const cdp = await attach();
const sleep = (ms) => cdp.sleep(ms);
const ev = (expr) => cdp.eval(expr);
const J = JSON.stringify;
const log = (...a) => console.log(`[${lang}]`, ...a);

const VIS = (sel) => `(() => { const el = document.querySelector(${J(sel)}); if (!el) return false; const s = getComputedStyle(el); return s.display !== 'none' && s.visibility !== 'hidden' && el.getClientRects().length > 0; })()`;
const COUNT = (sel, n) => `document.querySelectorAll(${J(sel)}).length >= ${n}`;

async function waitFor(expr, timeout = 15000, label = expr) {
  const start = Date.now();
  for (;;) {
    let v = false;
    try { v = await ev(expr); } catch { v = false; }
    if (v) return true;
    if (Date.now() - start > timeout) throw new Error('waitFor 超时: ' + label);
    await sleep(200);
  }
}
const waitVisible = (sel, timeout = 15000) => waitFor(VIS(sel), timeout, sel);

async function shot(name, w = 1440, h = 900) {
  await cdp.viewport(w, h, 2);
  await sleep(500);
  await cdp.screenshot(path.join(outDir, name + '.png'), {});
  log('shot ->', name);
  await cdp.viewport(1440, 900, 2);
  await sleep(200);
}

const click = (sel) => ev(`(() => { const el = document.querySelector(${J(sel)}); if (!el) return 'missing'; el.click(); return 'ok'; })()`);
const setVal = (sel, value) => ev(`(() => { const el = document.querySelector(${J(sel)}); if (!el) return 'missing'; el.value = ${J(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; })()`);
const pick = (sel, value) => ev(`(() => { const el = document.querySelector(${J(sel)}); if (!el) return 'missing'; el.value = ${J(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })()`);
const text = (sel) => ev(`(() => { const el = document.querySelector(${J(sel)}); return el ? el.innerText : ''; })()`);

const plan = {
  zh: {
    locale: 'zh-CN',
    cleanShelved: false,
    submitCl: 0,
    stageFiles: [
      ['手册演示/示例文件/README.md', '# 手册演示 / 示例文件\n\n本目录用于演示 GiteaArchive 的上传、版本历史与下载流程。\n\n- README.md：当前说明\n- 清单.txt：逐行清单\n- 配置示例.ini：示例配置\n'],
      ['手册演示/发行说明/版本说明.md', '# 版本说明 v1.0.0\n\n- 工作区 / 待提交 / 上传 / 历史 / 下载 / 标签六大模块\n- 单文件版本历史与提交差异\n- 按标签批量下载\n'],
      ['手册演示/发行说明/配置示例.ini', '[release]\nname = GiteaArchive\nversion = 1.0.0\nbranch = main\n'],
    ],
    createDesc: '演示-新增发行说明',
    shelveFiles: [['手册演示/搁置演示/待评审.md', '# 待评审\n\n这个变更列表先搁置在 depotdesk/shelved/CL-n 分支上，等评审通过后再提交到 main。\n']],
    shelveDesc: '演示-搁置待评审改动',
    search: '演示',
    download: 'README.md',
  },
  en: {
    locale: 'en-US',
    cleanShelved: true,
    submitCl: 0,
    stageFiles: [
      ['manual-demo/batch2/README.md', '# Manual demo / batch 2\n\nThis batch demonstrates the upload → review → submit flow.\n'],
      ['manual-demo/batch2/checklist.txt', 'Sign in\nStage files\nWrite a description\nSubmit to main\n'],
      ['manual-demo/batch2/sample-config.ini', '[workspace]\nroot = C:\\\nrepo = Luochenhao/test\n\n[limits]\nmax_file_mb = 2048\nbatch = 100\n'],
      ['手册演示/示例文件/清单.txt', '登录 Gitea\n下载到工作区\n查看版本历史\n对比提交差异\n打基线标签\n修改后重新提交\n'],
    ],
    createDesc: 'demo-upload-batch2',
    shelveFiles: [['manual-demo/shelf/review-me.md', '# Review me\n\nShelved changelist kept on branch depotdesk/shelved/CL-n.\n']],
    shelveDesc: 'demo-shelve-review',
    search: 'demo',
    download: 'checklist.txt',
  },
}[lang];

async function ctxOn(label) {
  const r = await ev(`(() => {
    const rows = [...document.querySelectorAll('#wsTree .tree-row[data-path]')];
    const row = rows.find((r) => (r.innerText || '').includes(${J(label)}));
    if (!row) return 'no-row';
    const b = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 160, clientY: b.top + 12 }));
    return 'ok';
  })()`);
  await sleep(500);
  return r;
}

async function ensureLoginPage() {
  const onLogin = await ev(VIS('#loginView'));
  if (!onLogin) {
    await click('#userBtn');
    await waitVisible('#confirmModal');
    await sleep(300);
    await click('#modalConfirm');
    await waitFor(`(() => { const el = document.querySelector('#appShell'); return !!el && (el.hidden || getComputedStyle(el).display === 'none'); })()`, 15000, '退出到登录页');
    await sleep(900);
  }
  await waitVisible('#loginView');
  await pick('#loginLang', plan.locale);
  await sleep(500);
}

async function signIn() {
  await waitVisible('#loginView');
  await setVal('#loginPass', 'txwm0203..');
  await click('#loginSubmit');
  await waitVisible('#appShell', 25000);
  await sleep(3000);
}

async function gotoRoute(route) {
  await click(`[data-nav="${route}"]`);
  await waitVisible(`#screen-${route}`, 10000);
  await sleep(600);
}

async function sync() {
  await click('#syncNowBtn');
  await sleep(3000);
}

async function dropFiles(files) {
  const n = await ev(`(() => {
    const files = ${J(files)}.map(([name, body]) => new File([new TextEncoder().encode(body)], name, { type: 'text/plain' }));
    const dt = new DataTransfer();
    files.forEach((f) => dt.items.add(f));
    const dz = document.querySelector('#dropzone');
    if (!dz) return 0;
    dz.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return files.length;
  })()`);
  await waitFor(COUNT('#stagedBody tr', n), 25000, '已选文件');
  return n;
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

async function activeCl() {
  const m = String(await text('#pendingDetailTitle')).match(/CL-(\d+)/);
  return m ? Number(m[1]) : 0;
}

async function abandonShelved(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await gotoRoute('pending');
    await sync();
    const idx = await ev(`(() => {
      const items = [...document.querySelectorAll('#pendingList .side-item')];
      for (let i = 0; i < items.length; i += 1) {
        if (/搁置|Shelved/i.test(items[i].innerText || '')) { items[i].click(); return i; }
      }
      return -1;
    })()`);
    if (idx < 0) return;
    await sleep(800);
    await click('#pendingAbandonBtn');
    await waitFor(VIS('#confirmModal'), 6000, '放弃确认框');
    await sleep(300);
    await click('#modalConfirm');
    await sleep(2000);
    log('放弃搁置的变更列表 index', idx);
  }
}

async function main() {
  await ensureLoginPage();
  await shot('01-login');
  await signIn();
  await pick('#langSelect', plan.locale);
  await sleep(900);
  if (await ev(VIS('#detailDrawer'))) { await click('#drawerClose'); await sleep(600); }
  await ev(`(() => { const m = document.querySelector('#ctxMenu'); if (m) { m.style.display = ''; m.hidden = true; } return 'ok'; })()`);
  if (plan.cleanShelved) await abandonShelved();

  // ---- 工作区 · 网盘文件 ----
  await gotoRoute('workspace');
  await sync();
  await waitFor(COUNT('#wsTree .tree-row[data-path]', 3), 20000, '网盘文件列表');
  await click('#wsExpandAll');
  await sleep(800);
  await shot('02-workspace');

  // ---- 工作区 · 本地文件 ----
  await click('[data-ws-tab="local"]');
  await sleep(800);
  await shot('03-workspace-local');
  await click('[data-ws-tab="remote"]');
  await sleep(800);
  await waitFor(COUNT('#wsTree .tree-row[data-path]', 3), 15000, '网盘文件列表2');
  await click('#wsExpandAll');
  await sleep(600);

  // ---- 右键菜单 ----
  log('ctx:', await ctxOn('README.md'));
  await waitVisible('#ctxMenu', 6000).catch(() => log('右键菜单没出现'));
  await sleep(300);
  await shot('04-context-menu');

  // ---- 版本历史抽屉 ----
  await click('.ctx-item[data-ctx-act="versions"]');
  await waitVisible('#detailDrawer');
  await sleep(2400);
  await shot('05-version-history');
  await click('#drawerClose');
  await sleep(700);

  // ---- 上传 / 新建变更列表 ----
  await gotoRoute('new');
  await sleep(600);
  log('staged:', await dropFiles(plan.stageFiles));
  await setVal('#descInput', plan.createDesc);
  await sleep(700);
  await shot('06-upload', 1440, 1180);

  // ---- 待提交（草稿） ----
  let clNo = plan.submitCl;
  if (clNo > 0) {
    await click('#clearStagedBtn');
    await sleep(600);
    await gotoRoute('pending');
    log('selectCl:', await selectCl(clNo));
  } else {
    await click('#createBtn');
    await waitVisible('#screen-pending', 20000);
    await sleep(1200);
    clNo = await activeCl();
    log('新建 CL:', clNo);
  }
  await shot('07-pending-draft');

  // ---- 提交 ----
  if (plan.submitCl > 0) await selectCl(clNo);
  log('active CL:', await activeCl());
  await click('#pendingSubmitBtn');
  await sleep(900);
  await shot('08-submit-progress');
  await waitVisible('#screen-history', 30000);
  await sleep(2600);
  await shot('09-history');

  // ---- 提交详情 + 差异 ----
  const opened = await ev(`(() => { const tr = document.querySelector('#historyBody tr[data-cl]'); if (!tr) return 'no-row'; tr.click(); return 'ok'; })()`);
  log('openChange:', opened);
  if (opened === 'ok') {
    await waitVisible('#detailDrawer');
    await sleep(2200);
    await shot('10-commit-detail');
    const hasDiff = await ev(`(() => { const b = document.querySelector('#drawerBody [data-diff-sha]'); if (!b) return false; b.click(); return true; })()`);
    if (hasDiff) {
      await sleep(2200);
      await shot('11-commit-diff');
    } else log('没有可用的差异按钮');
    await click('#drawerClose');
    await sleep(700);
  }

  // ---- 历史搜索 ----
  await setVal('#historySearch', plan.search);
  await sleep(1400);
  await shot('12-history-search');
  await click('#historyResetBtn');
  await sleep(1000);

  // ---- 新建并搁置一个变更列表 ----
  await gotoRoute('new');
  await sleep(600);
  await dropFiles(plan.shelveFiles);
  await setVal('#descInput', plan.shelveDesc);
  await sleep(500);
  await click('#createBtn');
  await waitVisible('#screen-pending', 20000);
  await sleep(1200);
  const shelvedCl = await activeCl();
  log('搁置 CL:', shelvedCl);
  await click('#pendingShelveBtn');
  await sleep(1600);
  await click('#syncNowBtn');
  await sleep(3500);
  await selectCl(shelvedCl);
  await shot('13-pending-shelved');

  // ---- 基线标签 ----
  await gotoRoute('labels');
  await sync();
  await shot('14-labels');

  // ---- 下载中心 ----
  await gotoRoute('downloads');
  await click('#clearDoneBtn');
  await sleep(1000);
  await gotoRoute('workspace');
  await click('#wsExpandAll');
  await sleep(700);
  log('ctx2:', await ctxOn(plan.download));
  await waitVisible('#ctxMenu', 6000).catch(() => {});
  await sleep(300);
  await click('.ctx-item[data-ctx-act="download"]');
  await sleep(500);
  await gotoRoute('downloads');
  await sleep(1200);
  await shot('15-downloads-running');
  await sleep(7000);
  await shot('16-downloads-done');

  // ---- 连接与设置 ----
  await gotoRoute('settings');
  await sleep(1200);
  await shot('17-settings');
  await ev(`(() => { const r = document.querySelector('input[name="authType"][value="token"]'); if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } return !!r; })()`);
  await sleep(800);
  await shot('18-settings-token');
  await ev(`(() => { const r = document.querySelector('input[name="authType"][value="basic"]'); if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } return !!r; })()`);
  await sleep(600);

  log('完成');
  cdp.close();
}

main().catch((err) => {
  console.error('capture 失败:', err && err.stack ? err.stack : err);
  try { cdp.close(); } catch { /* ignore */ }
  process.exitCode = 1;
});
