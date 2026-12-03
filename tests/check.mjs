import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '..');
const require_ = createRequire(import.meta.url);

const readText = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const readJson = (rel) => JSON.parse(readText(rel));

const html = readText('prototype/index.html');
const app = readText('prototype/app.js');
const css = readText('prototype/styles.css');
const README = readText('README.md');

const I18N = require_('../prototype/i18n.js');
const MOCK = require_('../prototype/mock-data.js');

const LOCALES = ['zh-CN', 'en-US', 'es-ES'];

const htmlIds = new Set(
  Array.from(html.matchAll(/\sid="([^"]+)"/g), (m) => m[1])
);

test('必需文件齐全', () => {
  const files = [
    'README.md',
    'docs/01-design.md',
    'docs/02-gitea-integration.md',
    'docs/03-data-and-path.md',
    'docs/04-decisions.md',
    'prototype/index.html',
    'prototype/styles.css',
    'prototype/i18n.js',
    'prototype/mock-data.js',
    'prototype/native.js',
    'prototype/app.js',
    'tests/check.mjs',
    'tests/smoke/run.mjs'
  ];
  for (const f of files) {
    assert.ok(fs.existsSync(path.join(root, f)), '缺少文件：' + f);
  }
});

test('i18n：三语词典等键、无缺词、含变量与回退机制', () => {
  assert.deepEqual(I18N.locales.map((l) => l.code), LOCALES, '语言顺序应为 zh-CN → en-US → es-ES');
  assert.equal(I18N.defaultLocale, 'zh-CN');
  assert.equal(I18N.storageKey, 'depotdesk.locale');
  const baseKeys = I18N.keys();
  assert.ok(baseKeys.length >= 200, '词典键太少：' + baseKeys.length);
  for (const code of LOCALES) {
    assert.equal(I18N.missingKeys(code).length, 0, code + ' 缺词：' + I18N.missingKeys(code).join(','));
    assert.equal(I18N.keys().length, baseKeys.length, code + ' 键数量不一致');
    assert.equal(I18N.t(code, 'nav.workspace').length > 0, true);
  }
  // 关键文案确实被翻译，而不是三语同一份
  const zh = I18N.t('zh-CN', 'nav.workspace');
  const en = I18N.t('en-US', 'nav.workspace');
  const es = I18N.t('es-ES', 'nav.workspace');
  assert.notEqual(zh, en);
  assert.notEqual(en, es);
  // 占位符替换
  const msg = I18N.t('zh-CN', 'tree.folderCount', { n: 7 });
  assert.ok(msg.includes('7'), '占位符未替换：' + msg);
  // 缺失键回退到默认语言
  assert.equal(I18N.t('en-US', 'not.exist.key'), 'not.exist.key');
});

test('index.html 的 data-i18n* 键在三语词典中都有', () => {
  const attrs = /data-i18n(?:-ph|-aria|-title)?="([^"]+)"/g;
  const keys = Array.from(html.matchAll(attrs), (m) => m[1]);
  assert.ok(keys.length >= 80, 'i18n 属性太少：' + keys.length);
  for (const code of LOCALES) {
    for (const key of new Set(keys)) {
      assert.ok(I18N.has(code, key), code + ' 缺少键：' + key);
    }
  }
});

test('app.js 动态文案使用的 t(\'key\') 都在词典中', () => {
  const keys = new Set(
    Array.from(app.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g), (m) => m[1]).concat(
      Array.from(app.matchAll(/\bt\(\s*"([a-zA-Z0-9_.]+)"/g), (m) => m[1])
    )
  );
  // 动态拼接的键（如 'status.' + f.status、'loc.tip' + 首字母大写）排除在外，改为断言拼接后确有词条
  for (const key of Array.from(keys)) {
    if (key.endsWith('.') || key === 'loc.tip') keys.delete(key);
  }
  for (const st of new Set(MOCK.files.map((f) => f.status))) {
    // docs/09：状态词条统一用 state.*，只有「已加入待提交」用 status.staged。
    assert.ok(I18N.has('zh-CN', st === 'staged' ? 'status.staged' : 'state.' + st), '缺状态词条：' + st);
  }
  for (const st of ['Synced', 'Changed', 'Writable', 'Missing']) {
    assert.ok(I18N.has('zh-CN', 'loc.tip' + st), '缺本地提示词条：loc.tip' + st);
  }
  assert.ok(keys.size >= 60, '动态文案太少：' + keys.size);
  for (const code of LOCALES) {
    for (const key of keys) {
      assert.ok(I18N.has(code, key), code + ' 缺少键：' + key);
    }
  }
  // mock 里的间接键（预设、待办）也必须存在
  for (const key of MOCK.presets) {
    assert.ok(I18N.has('zh-CN', key), '预设缺词：' + key);
  }
  for (const todo of MOCK.todos) {
    assert.ok(I18N.has('zh-CN', todo.key), '待办缺词：' + todo.key);
    assert.ok(I18N.has('zh-CN', todo.actionKey), '待办动作缺词：' + todo.actionKey);
  }
});

test('页面结构与路由钩子完整', () => {
  const required = [
    'loginView', 'appShell', 'loginForm', 'loginUrl', 'loginUser', 'loginPass',
    'loginRemember', 'loginError', 'loginSubmit', 'loginLang', 'langSelect', 'userBtn',
    'screen-workspace', 'screen-pending', 'screen-new', 'screen-history',
    'screen-downloads', 'screen-labels', 'screen-settings',
    'wsTree', 'wsEmpty', 'wsCount', 'wsFilter', 'wsExpandAll', 'wsCollapseAll',
    'wsTabs', 'wsLocalEmpty', 'ctxMenu',
    'pendingList', 'pendingDetailCard', 'pendingFiles', 'pendingDesc', 'pendingSubmitBtn',
    'dropzone', 'fileInput', 'demoFilesBtn', 'stagedBody', 'descInput', 'createBtn',
    'historyBody', 'historySearch', 'historyFilter', 'historyCount',
    'downloadBody', 'downloadEmpty', 'labelBody', 'giteaUrl', 'authUser', 'authPass',
    'testBtn', 'saveBtn', 'commitPreview', 'preCheck', 'localRoot',
    'selfCheckRun', 'selfCheckRows'
  ];
  for (const id of required) {
    assert.ok(html.includes('id="' + id + '"'), '缺少节点 #' + id);
  }
  assert.ok(!html.includes('id="wsFileBody"'), '旧的表格视图 #wsFileBody 应已移除');
  assert.ok(html.includes('<div class="tree-wrap"'), '缺少 .tree-wrap');
  assert.ok(html.includes('id="appShell"') && /id="appShell"[^>]*hidden/.test(html), '应用壳初始应隐藏');
  assert.ok(!/id="loginView"[^>]*hidden/.test(html), '登录页初始应可见');

  const navs = Array.from(html.matchAll(/data-nav="([^"]+)"/g), (m) => m[1]);
  assert.ok(navs.length >= 7, '导航项不足');
  for (const route of new Set(navs)) {
    assert.ok(html.includes('id="screen-' + route + '"'), '导航 ' + route + ' 缺少 screen');
  }
});

test('HTML id 唯一且脚本加载顺序正确', () => {
  const all = Array.from(html.matchAll(/\sid="([^"]+)"/g), (m) => m[1]);
  const dup = all.filter((id, i) => all.indexOf(id) !== i);
  assert.deepEqual(dup, [], '重复 id：' + dup.join(','));
  const order = ['i18n.js', 'mock-data.js', 'native.js', 'app.js'].map((f) => html.indexOf(f));
  assert.ok(order.every((i) => i > -1), '缺少脚本引用');
  assert.ok(order[0] < order[1] && order[1] < order[2] && order[2] < order[3], '脚本顺序应为 i18n → mock-data → native → app');
});

test('桌面壳适配层 native.js：仅在注入 DEPOT_DESK 时启用，且覆盖本地代理 API', () => {
  const native = readText('prototype/native.js');
  assert.ok(native.includes('window.DEPOT_DESK'), 'native.js 应读取桌面壳注入的配置');
  assert.ok(native.includes('window.DepotDeskNative'), 'native.js 应导出 window.DepotDeskNative');
  assert.ok(native.includes('X-Depot-Token'), 'native.js 请求应带本地代理 token');
  assert.ok(native.includes('if (!cfg || !cfg.token) return'), 'file:// 下应直接退出，保持原型行为');
  for (const api of ['bootstrap', 'saveSettings', 'download', 'locals', 'setReadonly', 'openPath',
    'testGitea', 'disconnect', 'selfcheck', 'changelists', 'createChangelist', 'submitChangelist',
    'shelveChangelist', 'tree', 'history', 'tags']) {
    assert.ok(native.includes(api + ':'), 'native.js 缺少 API：' + api);
  }
  assert.ok(!/alert\(|confirm\(|prompt\(/.test(native), 'native.js 中不应出现 alert/confirm/prompt');
  // 真实数据映射：tree/commits/tags 进工作区、历史、标签；file:// 下仍是示例数据
  assert.ok(app.includes('function refreshNativeData'), 'app.js 应实现 Gitea 数据刷新');
  assert.ok(app.includes('function mapCommit') && app.includes('function mapTag'),
    'app.js 应把 commits/tags 映射成原型视图模型');
  assert.ok(app.includes('NATIVE.createChangelist'), '上传应走变更列表暂存而不是直接改历史');
  assert.ok(app.includes('NATIVE.submitChangelist'), '待提交应调用真实提交');
  assert.ok(app.includes('readFileBase64'), '桌面模式上传应读取真实文件内容');
  // app.js 只在检测到适配层时才走真实落盘，纯 Web 仍是原型行为
  assert.ok(app.includes('window.DepotDeskNative'), 'app.js 应检测桌面适配层');
  assert.ok(app.includes("if (!NATIVE) markLocalLanded"), '桌面模式下不应提前标记本地已落盘');
  assert.ok(app.includes('runNativeDownloads'), 'app.js 缺少桌面下载实现');
  // 桌面模式登录必须真实校验：连不上 Gitea 不能进入应用
  assert.ok(!native.includes('insecure'), 'v1.0.0 起不再提供自签名证书开关');
  assert.ok(native.includes('loginHint: function') && native.includes('saveLoginHint: function'),
    'native.js 应提供登录页回填接口');
  assert.ok(app.includes('NATIVE.loginHint()'), '登录页应从 state.json 回填地址与账号');
  assert.ok(app.includes('NATIVE.saveLoginHint('), '登录成功后应持久化地址与账号（不含密码）');
  assert.ok(app.includes('NATIVE.testGitea(url, user, pass'), '桌面模式登录应先真实测试 Gitea 连接');
  assert.ok(app.includes('function loginFailed'), '登录失败应留在登录页并显示原因');
  assert.ok(app.includes("t('login.fail'"), '登录失败应有明确提示');
  assert.ok(!html.includes('loginInsecure') && !html.includes('allowInsecure'),
    'v1.0.0 起登录页与设置页不再提供自签名证书开关');
});

test('app.js 引用的所有 #id 都存在于 index.html', () => {
  const re = /\$\(\s*'#([A-Za-z0-9_-]+)'\s*\)/g;
  const missing = new Set();
  for (const m of app.matchAll(re)) {
    if (!htmlIds.has(m[1])) missing.add(m[1]);
  }
  assert.equal(missing.size, 0, '引用了不存在的 id：' + Array.from(missing).join(','));
});

test('原型没有阻塞式弹窗，也不直接调用 alert/confirm/prompt', () => {
  const re = /(^|[^.\w$])(alert|confirm|prompt)\s*\(/m;
  assert.ok(!re.test(app), 'app.js 中不应出现 alert/confirm/prompt');
  assert.ok(!/>\s*(alert|confirm|prompt)\s*</i.test(html));
});

test('所有按钮都有可读文本或无障碍名称', () => {
  const buttons = Array.from(html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g));
  assert.ok(buttons.length > 10);
  for (const [, attrs, inner] of buttons) {
    const plain = inner.replace(/<[^>]+>/g, '').trim();
    const named = /data-i18n=/.test(inner) || /aria-label=|data-i18n-aria=/.test(attrs) || plain.length > 0;
    assert.ok(named, '按钮缺少名称：' + attrs.trim());
  }
});

test('改动说明规则：原型与文档一致（≥1 字符且不含空白）', () => {
  assert.ok(/v\.length >= 1/.test(app), '原型的说明校验应为 length >= 1');
  assert.ok(/\/\\s\/\.test\(v\)/.test(app), '说明应禁止包含空白字符');
  const ruleDoc = README + readText('docs/01-design.md') + readText('docs/03-data-and-path.md');
  assert.ok(/length >= 1|≥ 1|至少 1 个字符/.test(ruleDoc), '文档未同步 ≥1 规则');
  assert.ok(/不含空白|不含空格|不能包含空格/.test(ruleDoc), '文档未同步「不含空白」规则');
  assert.ok(!/v\.length > 1/.test(app), '原型不应再保留 v1.1 的 >1 规则');
});

test('v1.2 设计要点在文档中有落点（去盘符 / 只读 / 双列表 / 版本双数 / 启动自检）', () => {
  const docs = README + readText('docs/01-design.md') + readText('docs/03-data-and-path.md') + readText('docs/04-decisions.md');
  assert.ok(/去盘符|去掉盘符|stripDrive/.test(docs), '缺少仓库路径去盘符设计');
  assert.ok(/只读/.test(docs) && /签出/.test(docs), '缺少下载只读与签出设计');
  assert.ok(/网盘文件列表|网盘列表/.test(docs) && /本地文件列表|本地列表/.test(docs), '缺少双文件列表设计');
  assert.ok(/#本地\/#最大|#本地版本\/#网盘最大版本|本地版本\/#最大/.test(docs), '缺少版本双数格式');
  assert.ok(/浏览器驱动/.test(docs) && /启动自检|自检/.test(docs), '缺少桌面壳启动自检设计');
  assert.ok(/排队|分批/.test(docs), '缺少上传限额排队设计');
});

test('示例数据自洽：无硬编码文案字段、CL 唯一、说明不含空格', () => {
  assert.ok(Array.isArray(MOCK.files) && MOCK.files.length >= 10);
  const all = JSON.stringify(MOCK);
  assert.ok(!all.includes('statusText'), '不应再有 statusText 字段');
  assert.ok(!all.includes('actionText'), '不应再有 actionText 字段');
  const cls = MOCK.history.map((h) => h.number);
  assert.equal(new Set(cls).size, cls.length, 'history 中 CL 号重复');
  for (const h of MOCK.history.concat(MOCK.changelists)) {
    assert.ok(String(h.description || '').length > 1, '说明过短：' + (h.number));
    assert.ok(!/\s/.test(h.description), '说明不应包含空格：' + h.description);
  }
  const actions = new Set();
  for (const c of MOCK.changelists) for (const f of c.files) actions.add(f.action);
  for (const f of MOCK.files) actions.add(f.action || 'modify');
  for (const a of actions) assert.ok(['add', 'modify', 'delete'].includes(a), '未知操作：' + a);
  for (const d of MOCK.downloads) assert.ok(['root', 'source', 'mapped'].includes(d.targetSource), '目标类型：' + d.targetSource);
});

test('v1.2 原型结构：双列表、状态点、版本双数、限额与自检', () => {
  assert.equal(typeof MOCK.workspace.localRoot, 'string');
  assert.match(MOCK.workspace.localRoot, /^[A-Za-z]:\\/, '工作区根应是盘符路径');
  assert.equal(MOCK.workspace.defaultRoot, 'C:\\', '默认工作区根为 C:\\');
  assert.ok(MOCK.limits && MOCK.limits.filesPerBatch > 0 && MOCK.limits.fileSizeMb > 0, '缺少上传限额');
  assert.ok(MOCK.selfcheck && MOCK.selfcheck.driver && MOCK.selfcheck.agent, '缺少启动自检数据');

  assert.ok(Array.isArray(MOCK.locals) && MOCK.locals.length >= 8, '缺少本地文件列表示例');
  for (const l of MOCK.locals) {
    assert.equal(typeof l.path, 'string');
    assert.equal(typeof l.exists, 'boolean');
    assert.equal(typeof l.readOnly, 'boolean');
    assert.equal(typeof l.localRev, 'number');
  }
  // 演示数据里应包含统一状态机的四类状态（v1.3.1：不再有 checkedOut）
  const states = new Set(MOCK.locals.map((l) => l.state));
  for (const s of ['synced', 'modified', 'outOfDate', 'notSynced']) {
    assert.ok(states.has(s), '本地列表缺少状态样本：' + s);
  }

  for (const needle of ['dot-status', 'verLabel', 'expanded', 'dotStatus', 'STATE_CLASS', 'normalizeUrl', 'renderSelfcheck', 'up.limitNote', 'markLocalLanded', 'dl.readonlyDone', 'data-ws-tab']) {
    assert.ok(app.includes(needle), 'app.js 缺少 v1.2 实现：' + needle);
  }
  assert.ok(!app.includes('statusBadge'), 'app.js 不应再使用文字状态徽标 statusBadge');
  assert.ok(!app.includes('localStateOf') && !app.includes('localDot'), '旧状态代码应已删除');
  assert.ok(/localRoot/.test(app) && /dotStatus/.test(app), '本地列表应共用状态点逻辑');

  for (const sel of ['.dot-status', '.seg', '.ctx-menu', '.check-rows']) {
    assert.ok(css.includes(sel), '缺少样式：' + sel);
  }
  assert.ok(app.includes('contextmenu'), 'app.js 缺少右键菜单处理');
  assert.ok(!app.includes('data-act="'), '旧的树内操作按钮应已移除');
});

test('样式表包含登录页与文件树样式且括号平衡', () => {
  const opens = (css.match(/{/g) || []).length;
  const closes = (css.match(/}/g) || []).length;
  assert.equal(opens, closes, 'CSS 大括号不匹配');
  for (const sel of ['.login-view', '.login-card', '.check-line', '.lang-picker', '.tree-row', '.tree-dir', '.t-name', '.is-open > .tree-row .twisty']) {
    assert.ok(css.includes(sel), '缺少样式：' + sel);
  }
});

test('状态卡片与徽标使用同一套无衬线字体，只有代码片段用等宽', () => {
  const rule = (sel) => {
    const m = css.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}'));
    return m ? m[1] : '';
  };
  const sub = rule('.stat-sub');
  assert.ok(sub.includes('var(--sans)'), '.stat-sub 应使用无衬线字体');
  assert.ok(!/font-family:\s*var\(--mono\)/.test(sub), '.stat-sub 不应整段使用等宽字体');
  assert.ok(rule('.badge').includes('font-family: var(--sans)'), '.badge 应显式声明无衬线字体');
  assert.ok(css.includes('.stat-sub .stat-code'), '代码片段（SHA/CL 号）应保留等宽字体');
});

test('文档包含多语言、登录与树视图章节，且相对链接可达', () => {
  const design = readText('docs/01-design.md');
  const heads = Array.from(design.matchAll(/^## .+$/gm), (m) => m[0]);
  assert.ok(heads.length >= 13, '设计文档章节不足');
  assert.ok(/多语言|国际化|i18n/.test(design), '设计文档缺少多语言章节');
  assert.ok(/登录/.test(design), '设计文档缺少登录页设计');
  assert.ok(/[树形|文件夹树|目录树]/.test(design), '设计文档缺少树视图设计');

  const files = ['README.md', 'docs/01-design.md', 'docs/02-gitea-integration.md', 'docs/03-data-and-path.md', 'docs/04-decisions.md'];
  for (const rel of files) {
    const text = readText(rel);
    const base = path.dirname(path.join(root, rel));
    for (const m of text.matchAll(/\]\((\.\.?\/[^)#]+)(#[^)]*)?\)/g)) {
      const target = path.resolve(base, m[1]);
      assert.ok(fs.existsSync(target), rel + ' 中链接失效：' + m[1]);
    }
  }
});

test('README 覆盖新需求（登录、三语、树视图、说明规则、v1.2 路径/只读/双列表）', () => {
  assert.ok(/登录/.test(README), 'README 缺少登录说明');
  assert.ok(/中文|zh-CN/.test(README) && /English|en-US/.test(README) && /Español|es-ES/.test(README), 'README 缺少语言说明');
  assert.ok(/文件夹|目录树/.test(README), 'README 缺少树视图说明');
  assert.ok(/不含空白|不含空格|不能包含空格/.test(README), 'README 缺少说明规则');
  assert.ok(/去盘符|去掉盘符/.test(README), 'README 缺少仓库路径去盘符说明');
  assert.ok(/只读/.test(README), 'README 缺少下载只读说明');
  assert.ok(/双文件列表|网盘列表|网盘\/本地/.test(README), 'README 缺少双列表说明');
});

test('HTML 标签闭合（粗检）', () => {
  const src = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
  const voids = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const stack = [];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g;
  let m;
  while ((m = re.exec(src))) {
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    const selfClose = /\/\s*$/.test(m[3]);
    if (voids.has(tag) || selfClose) continue;
    if (!closing) {
      stack.push(tag);
    } else {
      const top = stack.pop();
      assert.equal(top, tag, '标签未正确闭合：期望 </' + top + '>，实际 </' + tag + '>');
    }
  }
  assert.deepEqual(stack, [], '未闭合标签：' + stack.join(','));
});

test('v0.3.0 全功能：单文件历史/差异/标签下载/远端删除/限额', () => {
  const native = readText('prototype/native.js');
  for (const api of ['limits', 'fileHistory', 'diff', 'downloadTag', 'deleteRemote']) {
    assert.ok(native.includes(api + ':'), 'native.js 缺少 API：' + api);
  }
  assert.ok(app.includes('NATIVE.downloadTag('), '标签下载应调用本地代理');
  assert.ok(app.includes('function stageDelete'), '删除远端文件应加入待提交任务（v0.4.0 起）');
  for (const fn of ['fetchVersions', 'versionTable', 'openDiff', 'diffHtml', 'deleteRemoteFile', 'stagedOverLimit']) {
    assert.ok(app.includes('function ' + fn), 'app.js 缺少实现：' + fn);
  }
  assert.ok(app.includes('data-diff-sha'), '版本抽屉应提供差异按钮');
  assert.ok(app.includes('data-ver-ref'), '下载指定版本应带 commit sha');
  assert.ok(app.includes('drawer.noVersions'), '无历史时应显示空态');
  const keys = ['menu.delete', 'drawer.loading', 'drawer.noVersions', 'drawer.diff', 'drawer.diffTitle',
    'drawer.diffEmpty', 'drawer.diffTruncated', 'toast.noHistory', 'toast.tooLarge', 'toast.needSha',
    'delete.title', 'delete.body', 'delete.confirm', 'toast.deleted', 'labels.tagTitle', 'labels.tagBody',
    'labels.tagStart', 'toast.tagDone', 'toast.tagFail', 'toast.limitsUpdated'];
  for (const key of keys) {
    for (const code of LOCALES) assert.ok(I18N.has(code, key), code + ' 缺少键：' + key);
  }
  assert.ok(css.includes('.diff-line'), '缺少提交差异样式');
  assert.ok(html.includes('i-trash'), '缺少删除图标');
  assert.ok(/v1\.[01]\.\d/.test(README), 'README 未标注当前版本');
  const full = readText('docs/08-full-version.md');
  for (const needle of ['按标签下载', '差异', '限额', '删除远端文件']) {
    assert.ok(full.includes(needle), 'docs/08 缺少说明：' + needle);
  }
  assert.ok(fs.existsSync(path.join(root, 'tests/DepotDesk.Tests/FullFeatureTests.cs')), '缺少全功能 xUnit 测试');
});

test('v0.3.0 修复：登录后连接身份与真实仓库列表', () => {
  const native = readText('prototype/native.js');
  assert.ok(!/value="demo-password"/.test(html), '设置页不应写死示例密码');
  assert.ok(!/value="luochenhao"/.test(html), '设置页不应写死示例账号');
  assert.ok(!html.includes('studio/ui-kit'), '仓库下拉不应写死示例仓库');
  assert.ok(native.includes('repos:'), 'native.js 缺少仓库列表 API');
  assert.ok(app.includes('function applyConnectionFromTest'), '登录成功后应刷新连接身份');
  assert.ok(app.includes('function refreshRepos'), '应加载真实仓库列表');
  assert.ok(app.includes('NATIVE.repos('), '仓库列表应调用本地代理');
  assert.ok(app.includes('refreshRepos(true)'), '登录后应自动选中真实仓库');
  assert.ok(app.includes('selectedRepoBranch'), '保存设置应按所选仓库的默认分支');
  const client = readText('src/DepotDesk.Core/GiteaClient.cs');
  const server = readText('src/DepotDesk.Server/AppServer.cs');
  assert.ok(client.includes('ListReposAsync'), 'GiteaClient 缺少 ListReposAsync');
  assert.ok(server.includes('/api/gitea/repos'), '服务端缺少仓库列表端点');
  for (const code of LOCALES) assert.ok(I18N.has(code, 'set.repoEmpty'), code + ' 缺少仓库占位文案');
});

test('v0.3.1 修复：真实路径上传、refs 数组、可写工作区根', () => {
  const server = readText('src/DepotDesk.Server/AppServer.cs');
  const client = readText('src/DepotDesk.Core/GiteaClient.cs');
  const host = readText('src/DepotDesk.Desktop/DepotHost.cs');
  const paths = readText('src/DepotDesk.Core/PathRules.cs');
  assert.ok(!/value="C:\\Work\\ui-kit"/.test(html), '设置页不应写死 C:/Work/ui-kit 根目录');
  assert.ok(html.includes('rootPickBtn'), '设置页应提供“浏览…”选择根目录');
  assert.ok(html.includes('data-i18n="set.browse"'), '浏览按钮应有三语文案');
  assert.ok(app.includes('function hostBridge'), 'app.js 应通过 WebView2 host object 选文件');
  assert.ok(app.includes('bridge.PickFiles()'), '桌面端应调用原生文件选择框拿真实路径');
  assert.ok(app.includes('sourcePath: p'), '已选文件应保留真实源路径');
  assert.ok(!app.includes("'C:\\\\'"), 'app.js 不应再以 C:\ 兜底工作区根');
  assert.ok(app.includes('toast.needRoot'), '未设置工作区根时应提示');
  assert.ok(host.includes('PickFiles') && host.includes('PickFolder'), '桌面壳缺少原生选择对话框');
  assert.ok(client.includes('JsonValueKind.Array'), 'GiteaClient 应兼容 refs 返回数组');
  assert.ok(paths.includes('IsDriveRoot'), 'PathRules 缺少磁盘根判断');
  assert.ok(server.includes('invalid_root'), '服务端应拒绝磁盘根工作区');
  assert.ok(server.includes('File.ReadAllBytes(file.SourcePath)'), '服务端应支持按真实源路径读盘');
  for (const code of LOCALES) {
    for (const key of ['set.browse', 'toast.pickFail', 'toast.needRoot']) {
      assert.ok(I18N.has(code, key), code + ' 缺少键：' + key);
    }
  }
});

test('样式与脚本里没有残留的旧规则', () => {
  assert.ok(!/\.step \+ \.step::before/.test(css), '旧的步骤条连接线规则应删除');
  assert.ok(!app.includes('wsFileBody'), 'app.js 不应再引用 wsFileBody');
  assert.ok(!app.includes('statusText'), 'app.js 不应再使用 statusText');
  assert.ok(/PREFIX = 'depotdesk\.'/.test(app) && /'url'/.test(app) && /'user'/.test(app), '登录记忆未使用 localStorage');
});

test('v0.4.0：GiteaArchive 改名、进度弹框、删除进待提交、工作区根限制', () => {
  const server = readText('src/DepotDesk.Server/AppServer.cs');
  const client = readText('src/DepotDesk.Core/GiteaClient.cs');
  const store = readText('src/DepotDesk.Core/ChangelistStore.cs');
  const iss = readText('installer/DepotDesk.iss');
  const desktop = readText('src/DepotDesk.Desktop/DepotDesk.Desktop.csproj');

  assert.ok(html.includes('<title>GiteaArchive'), 'HTML 标题应改为 GiteaArchive');
  assert.ok(app.includes("document.title = 'GiteaArchive"), 'app.js 标题应改为 GiteaArchive');
  assert.ok(I18N.has('zh-CN', 'login.brand') && I18N.t('zh-CN', 'login.brand') === 'GiteaArchive', '品牌名应为 GiteaArchive');
  assert.ok(/#define AppName "GiteaArchive"/.test(iss) && iss.includes('GiteaArchive.exe'), '安装包应改名为 GiteaArchive');
  assert.ok(desktop.includes('<AssemblyName>GiteaArchive</AssemblyName>'), '桌面程序集应改名为 GiteaArchive');

  assert.ok(html.includes('id="progressModal"') && html.includes('id="progressBar"') && html.includes('id="progressText"'),
    '缺少提交进度弹框');
  for (const fn of ['showProgress', 'setProgress', 'hideProgress']) {
    assert.ok(app.includes('function ' + fn), 'app.js 缺少进度函数：' + fn);
  }
  assert.ok(/showProgress\(t\('progress\.title'\)/.test(app), '提交时应显示进度弹框');
  assert.ok(/\.progress-striped/.test(css) && /repeating-linear-gradient/.test(css) && /var\(--rail\)/.test(css),
    '进度条应使用左栏主蓝斜纹样式');

  assert.ok(app.includes('function rootFileStaged'), 'app.js 应拦截仓库根目录文件');
  assert.ok(app.includes("toast(t('toast.rootFile'"), '根目录文件应给出提示');
  assert.ok(app.includes('function stageDelete'), '删除应加入待提交任务');
  assert.ok(app.includes("action: 'delete'"), '删除任务应标记 delete 动作');
  assert.ok((app.match(/rootFileStaged\(\)/g) || []).length >= 4, '根目录文件拦截应覆盖渲染、描述输入与预设');
  assert.ok(app.includes('cl.number > MOCK.workspace.syncedCl'), '提交成功应立即推进顶栏已同步 CL');
  assert.ok(html.includes('delete.stageTitle') === false, '删除确认文案由 i18n 提供');
  for (const code of LOCALES) {
    for (const key of ['delete.stageTitle', 'delete.stageBody', 'delete.stageConfirm', 'toast.deleteStaged',
      'toast.rootFile', 'up.checkFolder', 'up.checkRootFile', 'progress.title', 'progress.preparing',
      'progress.uploading', 'progress.done']) {
      assert.ok(I18N.has(code, key), code + ' 缺少键：' + key);
    }
  }
  assert.ok(store.includes('root_file_forbidden'), '服务端应拒绝根目录文件单独上传');
  assert.ok(client.includes('operation = "delete"') || client.includes('"delete"'), '提交应支持 delete 操作');
  assert.ok(server.includes('Directory.Exists(root)'), '工作区根允许 C:\\（仅要求存在/可写）');

  assert.ok(/\.rail\s*\{[^}]*width:\s*78px/s.test(css), 'v0.4.1 起左栏应还原为 78px');
  assert.ok(!/\.rail-item \.ic\s*\{/.test(css), 'v0.4.1 起左栏图标不应再单独放大');
  assert.ok(/\.rail-item span\s*\{[^}]*font-size:\s*10\.5px/s.test(css), 'v0.4.1 起左栏文字应还原');
});

test('v0.4.1：安装路径可选、软件图标改用 GiteaArchive 字样', () => {
  const iss = readText('installer/DepotDesk.iss');
  const desktop = readText('src/DepotDesk.Desktop/DepotDesk.Desktop.csproj');
  assert.ok(/DisableDirPage\s*=\s*no/i.test(iss), '安装包应显示安装路径选择页');
  assert.ok(desktop.includes('assets\\giteaarchive.ico'), '桌面程序应使用新图标');
  assert.ok(iss.includes('assets\\giteaarchive.ico'), '安装包应使用新图标');
  assert.ok(fs.existsSync(path.join(root, 'assets/giteaarchive.ico')), '缺少 assets/giteaarchive.ico');
  assert.ok(fs.existsSync(path.join(root, 'scripts/make-app-icon.py')), '缺少图标生成脚本');
  assert.ok(/<Version>1\.[0-9]+\.[0-9]+<\/Version>/.test(desktop), '桌面程序版本号应存在');
  assert.ok(/#define AppVersion "1\.[0-9]+\.[0-9]+"/.test(iss), '安装包版本号应存在');
  assert.ok(/v1\.[01]\.\d/.test(readText('README.md')), 'README 未标注当前版本');
});

test('v1.0.0：正式版发布、登录回填、移除自签名证书开关', () => {
  const server = readText('src/DepotDesk.Server/AppServer.cs');
  const core = readText('src/DepotDesk.Core/GiteaClient.cs');
  const i18n = readText('prototype/i18n.js');
  const native = readText('prototype/native.js');

  assert.ok(/Version => "1\.[0-9]+\.[0-9]+"/.test(server), '服务端版本号应存在');
  assert.ok(/"version": "1\.[0-9]+\.[0-9]+"/.test(readText('package.json')), 'package.json 版本号应存在');
  assert.ok(/#define AppVersion "1\.[0-9]+\.[0-9]+"/.test(readText('installer/DepotDesk.iss')), '安装包版本号应存在');

  // 登录回填：state.json 落地址与账号，重启 / 换端口后仍能记住
  assert.ok(server.includes('/api/login-hint'), '服务端应提供登录回填接口');
  assert.ok(server.includes('LoginUrl') && server.includes('LoginUser'), 'state.json 应保存登录地址与账号');
  assert.ok(readText('src/DepotDesk.Core/Models.cs').includes('login_url'), 'state.json 字段 login_url 缺失');
  assert.ok(app.includes('function applyLoginHint'), '登录页缺少回填逻辑');
  assert.ok(app.includes('NATIVE.loginHint()') && app.includes('NATIVE.saveLoginHint('), '登录回填应走后端持久化');

  // 自签名证书开关彻底移除：界面、i18n、适配层、客户端
  assert.ok(!/id="(loginInsecure|allowInsecure)"/.test(html), '界面仍有自签名证书开关');
  assert.ok(!/login\.insecure|set\.allowInsecure/.test(i18n), 'i18n 仍保留自签名证书文案');
  assert.ok(!/insecure/i.test(native), 'native.js 仍传入 insecure');
  assert.ok(!/allowInsecure|loginInsecure/.test(app), 'app.js 仍引用自签名证书开关');
  assert.ok(!/allowInsecure|_allowInsecure/.test(core), 'GiteaClient 仍保留跳过证书校验的开关');
  assert.ok(core.includes('证书一律走系统信任链校验'), '客户端应注明证书走系统信任链');
});

test('v1.0.1 修复：多文件提交超时、真实文件大小、删除即时刷新、报错日志', () => {
  const server = readText('src/DepotDesk.Server/AppServer.cs');
  const core = readText('src/DepotDesk.Core/GiteaClient.cs');
  const native = readText('prototype/native.js');
  const i18n = readText('prototype/i18n.js');

  // 多文件一次提交可能超过 60 秒：放宽到 5 分钟并给出可读提示，而不是 500
  assert.ok(core.includes('TimeSpan.FromSeconds(300)'), 'Gitea 客户端超时应放宽到 300 秒');
  assert.ok(core.includes('Gitea 响应超时（5 分钟）'), '超时应返回可读提示');
  assert.ok(server.includes('本地代理异常：'), '未处理异常应返回可读的 500 文案');
  assert.ok(server.includes('ErrorLogStore'), '服务端应把异常写入报错日志');

  // 真实文件大小：原生选择框只给路径，大小由本地代理读盘
  assert.ok(native.includes('statFiles'), 'native.js 缺少 statFiles');
  assert.ok(server.includes('/api/files/stat'), '服务端缺少文件大小接口');
  assert.ok(!app.includes('existing ? existing.size : 1024'), '已选文件不应再默认 1.0 KB');
  assert.ok(app.includes('NATIVE.statFiles('), '原生选择文件后应读取真实大小');

  // 从变更列表删除文件：只刷新变更列表，不再整页拉历史（数秒）
  assert.ok(app.includes('function refreshChangelistsNative'), '缺少只刷新变更列表的轻量刷新');
  assert.ok(app.includes('return refreshChangelistsNative();'), '删除文件后应走轻量刷新');

  // 十文件实测 12 秒：大请求必须宽松转义，base64 的 '+' 不能被写成 \u002B
  assert.ok(core.includes('UnsafeRelaxedJsonEscaping'), '大请求应使用宽松 JSON 转义');
  assert.ok(core.includes('RequestJsonOptions'), '发送请求应复用宽松转义配置');

  // 左栏新增报错日志页
  assert.ok(html.includes('data-screen="logs"') && html.includes('id="logBody"'), '缺少报错日志页面');
  assert.ok(native.includes('clearLogs') && native.includes('logClient'), 'native.js 缺少日志接口');
  assert.ok(server.includes('/api/logs'), '服务端缺少日志接口');
  assert.ok(fs.existsSync(path.join(root, 'src/DepotDesk.Server/ErrorLogStore.cs')), '缺少 ErrorLogStore');
  assert.ok(i18n.includes("'nav.logs'") && i18n.includes("'logs.empty'"), '三语缺少报错日志文案');
  assert.ok(app.includes('reportClientError'), '前端运行时异常未接入报错日志');
});

test('v1.2.0：取消拖入、限额单一来源、上传后本地同步只读、网盘红点、托盘、打开文件夹、网盘搜索', () => {
  const server = readText('src/DepotDesk.Server/AppServer.cs');
  const models = readText('src/DepotDesk.Core/Models.cs');
  const mainForm = readText('src/DepotDesk.Desktop/MainForm.cs');
  const i18n = readText('prototype/i18n.js');

  // 1) 上传只允许选择文件：壳与网页都不再有拖放通道
  assert.ok(mainForm.includes('AllowExternalDrop = false'), '壳应关闭网页自带拖放');
  assert.ok(!mainForm.includes('DragDrop +='), '壳不应再接收文件拖放');
  assert.ok(!app.includes('depot:drop'), '网页不应再监听拖入路径消息');
  assert.ok(!app.includes("addEventListener('drop'"), '网页不应再处理 drop 事件');

  // 2) 限额只有一个来源，页面文案跟随实例限额
  assert.ok(app.includes('function wsLimits'), '限额应有统一取值函数');
  assert.ok(app.includes('function updateUploadLimit'), '上传区文案应跟随限额');
  assert.ok(html.includes('id="uploadLimit"'), '上传区缺少限额文案节点');
  assert.ok(html.includes('50 MB'), '选择文件栏应显示 50 MB');
  assert.ok(!html.includes('100 MB'), '选择文件栏不应再出现 100 MB');
  assert.ok(i18n.includes("'up.limitText'"), '三语缺少限额文案');

  // 3) 上传成功后本地对齐版本并强制只读
  assert.ok(server.includes('上传成功后本地就是这一版'), '提交成功后应同步本地状态');
  assert.ok(server.includes('FileLanding.SetReadOnly(localTarget, true)'), '上传成功后应强制只读');

  // 4) 统一状态机：网盘/本地共用（docs/09），#0 不显示状态点
  assert.ok(app.includes('STATE_CLASS'), '应有统一状态样式表');
  assert.ok(app.includes('function dotStatus(stateName, localRev)'), '状态点应接收版本号以隐藏 #0');
  assert.ok(app.includes('localRev <= 0'), '#0 版本应不显示状态点');
  assert.ok(app.includes("'state.outOfDate'") && app.includes("'state.modified'"), '缺少统一状态文案');
  assert.ok(!app.includes("checkedOut: 'blue'") && !app.includes("notSynced: 'gray'"), 'v1.3.1：已删除蓝色“已检出”与灰色“未下载”状态点');
  assert.ok(!app.includes('localStateOf'), '旧状态代码应已删除');
  assert.ok(app.includes('applyNativeLocals(res[5].files)'), '刷新网盘树时应先更新本地快照');
  assert.ok(app.includes('return refreshLocalsNative(quiet)'), '手动刷新应先读本地状态再映射网盘树');

  // 5) 系统托盘与关闭提示
  assert.ok(mainForm.includes('NotifyIcon'), '壳应提供系统托盘图标');
  assert.ok(mainForm.includes('HideToTray'), '关闭时应可缩小到托盘');
  assert.ok(mainForm.includes('MessageBoxButtons.YesNoCancel'), '关闭时应询问退出还是缩到托盘');

  // 6) 打开文件夹（网盘/本地同一动作），无根目录时提示
  assert.ok(server.includes('Arguments = "\\"" + dir + "\\""'), '打开动作应定位到所在文件夹');
  assert.ok(server.includes('"no_root"'), '没有工作区根目录时应返回 no_root');
  assert.ok(app.includes("t('menu.open')"), '右键菜单应使用“打开文件夹”');
  assert.ok(i18n.includes("'toast.noRootFolder'"), '三语缺少无根目录提示');
  assert.ok(!server.includes('/select,'), '不应再用 /select 只选中文件');

  // 7) 搜索仅过滤网盘区，Ctrl+F，支持 * / % 模糊匹配
  assert.ok(app.includes('function wildMatch'), '缺少通配搜索实现');
  assert.ok(app.includes("e.key === 'f'"), '快捷键应改为 Ctrl+F');
  assert.ok(app.includes('state.wsQuery'), '搜索条件应只作用于工作区网盘列表');
  assert.ok(html.includes('Ctrl F'), '搜索框快捷键提示应改为 Ctrl F');
  assert.ok(!app.includes("e.key === 'k'"), '不应再保留 Ctrl+K');

  // 版本迭代
  assert.ok(/Version => "1\.3\.\d"/.test(server), '服务端版本应为 1.3.x');
  assert.ok(models.includes('Revisions'), 'StateFile 仍应记录每路径提交次数');
  assert.ok(server.includes('Depot-Machine: '), '提交说明仍应记录上传者机器名');
});

test('v1.3.1：状态点收敛为绿/琥珀/红，签出并入红点，本地状态自动刷新', () => {
  const server = readText('src/DepotDesk.Server/AppServer.cs');
  const models = readText('src/DepotDesk.Core/Models.cs');
  const status = readText('src/DepotDesk.Core/FileStatus.cs');
  const gitea = readText('src/DepotDesk.Core/GiteaClient.cs');
  const native = readText('prototype/native.js');
  const i18n = readText('prototype/i18n.js');

  // 状态机：四种状态、按文档顺序判定、remote_sha 兜底版本号
  for (const s of ['NotSynced', 'Synced', 'OutOfDate', 'Modified']) {
    assert.ok(status.includes(s), 'FileStatus 缺少状态：' + s);
  }
  assert.ok(!status.includes('CheckedOut'), 'v1.3.1 应删除 checkedOut 状态');
  assert.ok(status.includes('writable || localChanged'), '可写与本地改动应统一判定为已改动');
  assert.ok(status.includes('RemoteChangedOf'), '缺少 remoteChanged 判定');
  assert.ok(status.includes('localRev < maxRev'), '旧记录应退回版本号判断');
  assert.ok(models.includes('RemoteSha') && models.includes('remote_sha'), 'FileEntry 应记录 remote_sha');
  assert.ok(models.includes('public int MaxRev'), 'LocalFileInfo 应带最大版本');

  // 后端：tree 回填状态、locals 回填状态、获取最新版
  assert.ok(server.includes('FileStatus.Evaluate'), 'AppServer 应用统一状态机');
  assert.ok(server.includes('_treeCache') && server.includes('InvalidateTreeCache'), '应有 tree 缓存并在写操作后失效');
  assert.ok(server.includes('/api/files/latest'), '缺少获取最新版端点');
  assert.ok(server.includes('local_changed'), '获取最新版应拦截本地已修改');
  assert.ok(gitea.includes('GetContentShaAsync'), 'GiteaClient 应提供 blob sha 读取');
  assert.ok(gitea.includes('Shas'), '提交结果应回传每个文件的 blob sha');
  assert.ok(server.includes('RemoteSha = ') || server.includes('entry.RemoteSha'), '下载/提交应写 remote_sha');

  // 前端：#0/最大、#0 无点、右键获取最新版与上传本地文件
  assert.ok(app.includes('function verLabel'), '版本列应统一 #本地/#最大');
  assert.ok(app.includes("'#' + cur + '/#' + maxRevOf(path)"), '未下载应显示 #0/最大');
  assert.ok(app.includes('function dotStatus(stateName, localRev)'), '#0 时状态点应为空');
  assert.ok(app.includes('function getLatestVersion'), '缺少获取最新版动作');
  assert.ok(app.includes('function uploadLocalFile'), '右键应能上传对应本地文件');
  assert.ok(app.includes("kind === 'latest'") && app.includes("kind === 'upload-local'"), '右键菜单应接入两个动作');
  assert.ok(app.includes('toast.uploadLocalMissing'), '本地无文件时应提示先下载');
  assert.ok(native.includes('latestFile'), 'native.js 缺少获取最新版封装');
  assert.ok(i18n.includes("'menu.latest'") && i18n.includes("'menu.uploadLocal'"), '三语缺少新菜单文案');
  for (const key of ['state.synced', 'state.notSynced', 'state.outOfDate', 'state.modified']) {
    assert.ok(i18n.includes("'" + key + "'"), '三语缺少状态文案：' + key);
  }
  assert.ok(!i18n.includes('state.checkedOut'), 'v1.3.1 应删除 checkedOut 文案');

  // 本地文件状态自动刷新（4 秒轮询 + 切回窗口），颜色随状态更新
  assert.ok(app.includes('function startAutoRefresh'), '应提供自动刷新');
  assert.ok(app.includes('setInterval(function () {') && app.includes('refreshWorkspace(true)'), '应定时静默刷新工作区');
  assert.ok(app.includes('function wsSignature'), '自动刷新应比较状态指纹，避免无变化重绘');
  assert.ok(app.includes('stopAutoRefresh'), '退出登录应停止自动刷新');

  const versioning = readText('docs/09-versioning.md');
  assert.ok(versioning.includes('#0') && versioning.includes('不画点'), 'docs/09 应保留 #0 不画点规则');
  assert.ok(versioning.includes('签出不再单独成态'), 'docs/09 应说明签出并入已改动红点');
  assert.ok(/Version => "1\.3\.\d"/.test(server), '版本应为 1.3.x');
});

test('v1.3.2：最大版本按 Gitea 文件历史条数统计', () => {
  const gitea = readText('src/DepotDesk.Core/GiteaClient.cs');
  const server = readText('src/DepotDesk.Server/AppServer.cs');
  const versioning = readText('docs/09-versioning.md');

  assert.ok(gitea.includes('GetCommitPathCountsAsync'), 'GiteaClient 应统计每个文件的提交次数');
  assert.ok(gitea.includes('stat=false'), '统计提交次数应带 stat=false（只取文件清单，避免逐提交算 diff）');
  assert.ok(gitea.includes('filename'), '应按 files[].filename 累计提交次数');
  assert.ok(server.includes('HistoryCountsAsync'), '服务端应缓存历史计数');
  assert.ok(server.includes('HistoryCountsTtl'), '历史计数应带过期时间，避免每 4 秒打 Gitea');
  assert.ok(server.includes('counts.TryGetValue(file.Path'), 'tree 的最大版本应取自历史计数');
  assert.ok(server.includes('counts.TryGetValue(local.Path'), 'locals 的最大版本应取自历史计数');
  assert.ok(server.includes('HistoryCountsAsync(cancellationToken, true)'), '提交成功后应强制刷新历史计数');
  assert.ok(versioning.includes('以 Gitea 的文件历史为准'), 'docs/09 应写明最大版本来源为 Gitea 历史');
  assert.ok(versioning.includes('commits?sha=分支&stat=false'), 'docs/09 应写明统计接口');
});

test('v1.3.3：原生界面（关闭提示/托盘菜单/选择框）跟随网页三语', () => {
  const host = readText('src/DepotDesk.Desktop/DepotHost.cs');
  const form = readText('src/DepotDesk.Desktop/MainForm.cs');
  const app = readText('prototype/app.js');
  const server = readText('src/DepotDesk.Server/AppServer.cs');
  const pkg = readText('package.json');
  const iss = readText('installer/DepotDesk.iss');
  const csproj = readText('src/DepotDesk.Desktop/DepotDesk.Desktop.csproj');

  assert.ok(host.includes('public void SetLanguage(string? lang)'), 'DepotHost 应接收网页语言');
  assert.ok(host.includes('"en-US"') && host.includes('"es-ES"'), 'DepotHost 应支持英文与西语');
  assert.ok(host.includes('LanguageChanged'), '语言变化应通知桌面壳刷新托盘菜单');
  assert.ok(host.includes('DepotHost.Pick(') || host.includes('Pick("选择要上传的文件"'), '选择框标题应按语言取文案');
  assert.ok(form.includes('Quit GiteaArchive, or keep it running in the system tray?'), '关闭提示应有英文');
  assert.ok(form.includes('¿Salir de GiteaArchive o mantenerlo en la bandeja del sistema?'), '关闭提示应有西语');
  assert.ok(form.includes('Salir de GiteaArchive'), '托盘退出菜单应有西语文案');
  assert.ok(app.includes('function pushHostLanguage'), '网页应把当前 locale 传给桌面壳');
  assert.ok(app.includes('host.SetLanguage(state.locale)'), '调用原生 SetLanguage 时应带当前 locale');
  assert.ok(app.includes('pushHostLanguage();'), '切换语言后应同步原生文案');
  assert.ok(/Version => "1\.3\.\d"/.test(server), '服务端版本应为 1.3.x');
  assert.ok(pkg.includes('"version": "1.3.3"'), 'package.json 版本应为 1.3.3');
  assert.ok(csproj.includes('<Version>1.3.3</Version>'), '桌面工程版本应为 1.3.3');
  assert.ok(iss.includes('#define AppVersion "1.3.3"'), '安装包版本应为 1.3.3');
});
