/*
 * GiteaArchive 原型交互层（零依赖、可 file:// 直接打开）
 * 组成：登录门禁 → 多语言（I18N）→ 工作区目录树 → 变更列表 / 上传 / 历史 / 下载 / 标签 / 设置
 */
(function () {
  'use strict';

  var I = window.I18N;
  var ROUTES = ['workspace', 'pending', 'new', 'history', 'downloads', 'labels', 'logs', 'settings'];
  var PREFIX = 'depotdesk.';
  /* 桌面壳（WebView2 + 本地代理）会注入 native.js；file:// 下为 null，行为保持原型。 */
  var NATIVE = window.DepotDeskNative || null;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function attr(v) { return esc(v); }

  var state = {
    locale: I.defaultLocale,
    authed: false,
    user: '',
    url: '',
    route: 'workspace',
    wsTab: 'remote',
    wsFilter: 'all',
    wsQuery: '',
    expanded: {},
    activeCl: 1046,
    staged: [],
    stagedDesc: '',
    downloads: [],
    historyQuery: '',
    historyAuthor: 'all',
    authType: 'basic',
    policy: 'ask',
    selfcheck: null,
    confirm: null
  };

  /* 上传限制只有一个来源：本地代理返回的实例限额（与 50 MB 取小）。 */
  function wsLimits() {
    return MOCK.limits || { filesPerBatch: 100, fileSizeMb: 50, source: 'default' };
  }
  function updateUploadLimit() {
    var el = $('#uploadLimit');
    if (!el) return;
    var limits = wsLimits();
    el.textContent = t('up.limitText', { n: limits.filesPerBatch, mb: limits.fileSizeMb });
  }

  /* ---------------- 基础设施 ---------------- */

  function t(key, vars) { return I.t(state.locale, key, vars); }

  function safeGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(key, val) {
    try {
      if (val == null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, val);
    } catch (e) { /* file:// 下个别浏览器禁用存储，忽略 */ }
  }

  function size(bytes) {
    if (!bytes) return '—';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function nowStamp() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function randSha() {
    var s = '', i;
    for (i = 0; i < 7; i++) s += '0123456789abcdef'[Math.floor(Math.random() * 16)];
    return s;
  }
  function activeCl() {
    var list = MOCK.changelists;
    for (var i = 0; i < list.length; i++) if (list[i].number === state.activeCl) return list[i];
    return list[0] || null;
  }
  function fileByPath(p) {
    for (var i = 0; i < MOCK.files.length; i++) if (MOCK.files[i].path === p) return MOCK.files[i];
    return null;
  }
  function localByPath(p) {
    var list = MOCK.locals || [];
    for (var i = 0; i < list.length; i++) if (list[i].path === p) return list[i];
    return null;
  }
  /* 仓库路径 = 源路径去掉盘符；工作区根内优先相对路径（v1.2） */
  function repoPathOf(sourcePath, root) {
    var src = String(sourcePath || '').replace(/\\/g, '/').trim();
    if (!src) return '';
    var base = String(root || MOCK.workspace.localRoot || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (base && src.toLowerCase().indexOf(base.toLowerCase() + '/') === 0) {
      return src.slice(base.length + 1);
    }
    return src.replace(/^[A-Za-z]:\//, '').replace(/^\/+/, '');
  }
  function maxRevOf(path) {
    var f = fileByPath(path);
    var l = localByPath(path);
    return Math.max(f ? (f.maxRev || f.rev || 0) : 0, l ? (l.maxRev || l.localRev || 0) : 0, 1);
  }
  /* 版本列统一 #本地/#最大（docs/09 §4）：未下载显示 #0/#最大。 */
  function verLabel(path) {
    var l = localByPath(path);
    var f = fileByPath(path);
    var cur = l ? (l.localRev || 0) : (f ? (f.localRev || 0) : 0);
    return '#' + cur + '/#' + maxRevOf(path);
  }
  /* 统一状态机（docs/09 §3）：网盘与本地共用一套圆点与文案。
     v1.3.1：签出与本地改写统一红点；未下载（#0）不画点，不再有灰色状态。 */
  var STATE_CLASS = { synced: 'ok', outOfDate: 'warn', modified: 'red', staged: 'blue' };
  function dotStatus(stateName, localRev) {
    if (!stateName || stateName === 'none' || stateName === 'notSynced') return '';
    if (typeof localRev === 'number' && localRev <= 0) return '';
    var cls = STATE_CLASS[stateName] || '';
    if (!cls) return '';
    var key = stateName === 'staged' ? 'status.staged' : 'state.' + stateName;
    var tip = t(key);
    return '<span class="dot-status ' + cls + '" title="' + attr(tip) + '" aria-label="' + attr(tip) + '"></span>';
  }
  function normalizeUrl(raw) {
    var v = String(raw || '').trim();
    if (!v) return '';
    if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    return v.replace(/\/+$/, '');
  }
  /* 用户输入的地址原样保留（不自动补 https://），协议由本地代理探测 http/https。 */
  function cleanUrl(raw) {
    return String(raw || '').trim().replace(/\/+$/, '');
  }
  function looksLikeUrl(v) {
    return /^(https?:\/\/)?[^\s\/:]+(:\d+)?(\/[^\s]*)?$/i.test(v);
  }
  function maxCl() {
    var m = 0;
    MOCK.changelists.concat(MOCK.history).forEach(function (c) { m = Math.max(m, c.number); });
    return m;
  }
  function opBadge(action) {
    var map = { add: 'badge-add', modify: 'badge-edit', delete: 'badge-delete' };
    return '<span class="badge ' + (map[action] || 'badge-add') + '">' + esc(t('op.' + action)) + '</span>';
  }

  /* ---------------- 提示 / 抽屉 / 弹窗 ---------------- */

  function toast(msg) {
    var box = $('#toasts');
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    box.appendChild(el);
    window.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 2800);
  }

  function copyText(text) {
    var done = function () { toast(t('common.copied')); };
    var fallback = function () {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      toast(ok ? t('common.copied') : t('common.copyFail'));
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  }

  function openDrawer(title, html) {
    $('#drawerTitle').textContent = title;
    $('#drawerBody').innerHTML = html;
    $('#detailDrawer').hidden = false;
    $('#detailDrawer').setAttribute('aria-hidden', 'false');
    $('#scrim').hidden = false;
  }
  function closeDrawer() {
    $('#detailDrawer').hidden = true;
    $('#detailDrawer').setAttribute('aria-hidden', 'true');
    $('#scrim').hidden = true;
  }
  function closeModal() {
    $('#confirmModal').hidden = true;
    state.confirm = null;
  }
  function confirmDialog(opts) {
    state.confirm = opts;
    $('#modalTitle').textContent = opts.title || t('modal.confirm');
    $('#modalBody').textContent = opts.body || '';
    $('#modalConfirm').textContent = opts.confirmText || t('common.confirm');
    $('#modalCancel').textContent = opts.cancelText || t('common.cancel');
    $('#confirmModal').hidden = false;
  }

  /* ---------------- 多语言 ---------------- */

  function applyI18n() {
    $$('[data-i18n]').forEach(function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    $$('[data-i18n-ph]').forEach(function (el) { el.setAttribute('placeholder', t(el.getAttribute('data-i18n-ph'))); });
    $$('[data-i18n-aria]').forEach(function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
    $$('[data-i18n-title]').forEach(function (el) { el.setAttribute('title', t(el.getAttribute('data-i18n-title'))); });
  }

  function renderLocaleSelects() {
    var html = I.locales.map(function (l) {
      return '<option value="' + l.code + '">' + esc(l.label) + '</option>';
    }).join('');
    ['#loginLang', '#langSelect'].forEach(function (sel) {
      var el = $(sel);
      if (!el) return;
      el.innerHTML = html;
      el.value = state.locale;
    });
  }

  function applyLocale(code, opts) {
    if (I.dict[code]) state.locale = code;
    safeSet(I.storageKey, state.locale);
    document.documentElement.lang = state.locale;
    document.title = 'GiteaArchive · ' + t('ws.title');
    applyI18n();
    renderLocaleSelects();
    pushHostLanguage();
    if (state.authed) renderAll();
    if (opts && opts.announce) {
      toast(t('toast.langSwitched', { lang: I.labelOf(state.locale) }));
    }
  }

  /* ---------------- 登录门禁 ---------------- */

  function showLoginError(msg) {
    var box = $('#loginError');
    box.textContent = msg;
    box.hidden = false;
  }
  function clearLoginError() { $('#loginError').hidden = true; }

  function applyLoginHint(hint) {
    if (!hint) return;
    if (hint.url) $('#loginUrl').value = hint.url;
    if (hint.user) $('#loginUser').value = hint.user;
  }

  function initLoginForm() {
    var savedUrl = safeGet(PREFIX + 'url') || '';
    var savedUser = safeGet(PREFIX + 'user') || '';
    $('#loginUrl').value = savedUrl;
    $('#loginUser').value = savedUser;
    $('#loginRemember').checked = true;
    /* 桌面版每次启动端口随机，localStorage 按 origin 隔离会丢；地址/账号另存到 state.json。 */
    if (NATIVE) {
      NATIVE.loginHint().then(applyLoginHint).catch(function () {});
    }
    clearLoginError();
  }

  function persistLogin(url, user) {
    var remember = !!$('#loginRemember').checked;
    if (remember) {
      safeSet(PREFIX + 'url', url);
      safeSet(PREFIX + 'user', user);
    } else {
      safeSet(PREFIX + 'url', null);
      safeSet(PREFIX + 'user', null);
    }
    /* 密码不落盘：这里只存地址与账号，供下次启动回填。 */
    if (NATIVE) NATIVE.saveLoginHint(remember ? url : '', remember ? user : '').catch(function () {});
    state.url = url;
    state.user = user;
  }

  function loginFailed(err) {
    var btn = $('#loginSubmit');
    btn.disabled = false;
    btn.textContent = t('login.submit');
    showLoginError(t('login.fail', { msg: (err && err.message) || err }));
    $('#loginPass').focus();
  }

  function onLoginSubmit(e) {
    if (e) e.preventDefault();
    var raw = ($('#loginUrl').value || '').trim();
    var url = cleanUrl(raw);
    var user = ($('#loginUser').value || '').trim();
    var pass = $('#loginPass').value || '';
    clearLoginError();

    if (!looksLikeUrl(url)) { showLoginError(t('login.errUrl')); $('#loginUrl').focus(); return; }
    if (!user) { showLoginError(t('login.errUser')); $('#loginUser').focus(); return; }
    if (!pass) { showLoginError(t('login.errPass')); $('#loginPass').focus(); return; }

    var btn = $('#loginSubmit');
    btn.disabled = true;
    btn.textContent = t('login.connecting');

    /* 桌面模式：登录必须真的连上 Gitea，连不上就不放行。 */
    if (NATIVE) {
      NATIVE.testGitea(url, user, pass, 'password').then(function (r) {
        persistLogin(url, user);
        btn.disabled = false;
        btn.textContent = t('login.submit');
        enterApp(r);
      }).catch(loginFailed);
      return;
    }

    window.setTimeout(function () {
      btn.disabled = false;
      btn.textContent = t('login.submit');
      persistLogin(url, user);
      enterApp();
    }, 520);
  }

  function enterApp(testResult) {
    state.authed = true;
    $('#loginView').hidden = true;
    $('#appShell').hidden = false;
    $('#loginPass').value = '';
    $('#loginPass').setAttribute('autocomplete', 'current-password');

    // 桌面模式下 state.url 是本地代理地址，不能填进 Gitea 实例地址；真实地址来自 bootstrap/localStorage。
    $('#giteaUrl').value = NATIVE ? (safeGet(PREFIX + 'url') || '') : state.url;
    $('#authUser').value = state.user;
    $('#identityName').textContent = state.user;
    var initial = state.user ? state.user.charAt(0).toUpperCase() : 'U';
    $('#userBtn').textContent = initial;

    var route = routeFromHash();
    applyRoute(route, true);
    if (window.location.hash !== '#/' + route) window.location.hash = '#/' + route;
    if (NATIVE) {
      // 登录返回里已有真实连接结果，先点亮身份徽标，再拉 bootstrap 与真实仓库列表。
      applyConnectionFromTest(testResult);
      NATIVE.bootstrap().then(function (data) {
        applyNativeBootstrap(data);
        refreshRepos(true);
      }).catch(function () {
        refreshNativeData();
      });
      startAutoRefresh();
    }
    toast(t('toast.loggedIn'));
  }

  function onLogout() {
    confirmDialog({
      title: t('modal.logoutTitle'),
      body: t('modal.logoutBody'),
      confirmText: t('common.confirm'),
      onConfirm: function () {
        state.authed = false;
        stopAutoRefresh();
        $('#appShell').hidden = true;
        $('#loginView').hidden = false;
        $('#loginUser').value = state.user || $('#loginUser').value || '';
        $('#loginUrl').value = state.url || $('#loginUrl').value || '';
        $('#loginPass').value = '';
        clearLoginError();
        $('#loginUrl').focus();
        toast(t('toast.loggedOut'));
      }
    });
  }

  /* ---------------- 路由 ---------------- */

  function routeFromHash() {
    var m = /^#\/([a-z-]+)/.exec(window.location.hash || '');
    var r = m ? m[1] : '';
    return ROUTES.indexOf(r) >= 0 ? r : 'workspace';
  }

  function go(route) {
    if (!state.authed) return;
    if (ROUTES.indexOf(route) < 0) route = 'workspace';
    var hash = '#/' + route;
    if (window.location.hash !== hash) window.location.hash = hash;
    applyRoute(route);
  }

  function applyRoute(route, silent) {
    if (!state.authed) return;
    state.route = route;
    $$('.screen').forEach(function (s) {
      s.classList.toggle('is-active', s.getAttribute('data-screen') === route);
    });
    $$('.rail-item').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-nav') === route);
    });
    renderAll();
    if (!silent) $('#main').scrollTop = 0;
  }

  /* ---------------- 工作区：目录树 ---------------- */

  function makeTree(files) {
    var root = { dir: true, name: '', path: '', children: {} };
    files.forEach(function (f) {
      var parts = f.path.split('/');
      var node = root;
      var acc = [];
      parts.forEach(function (part, i) {
        acc.push(part);
        var last = i === parts.length - 1;
        node.children = node.children || {};
        var child = node.children[part];
        if (!child) {
          child = { dir: !last, name: part, path: acc.join('/'), children: {}, file: null };
          node.children[part] = child;
        }
        if (last) { child.dir = false; child.file = f; }
        node = child;
      });
    });
    return root;
  }

  function countFiles(node) {
    if (node.file) return 1;
    return Object.keys(node.children || {}).reduce(function (n, k) { return n + countFiles(node.children[k]); }, 0);
  }

  /* 搜索只针对网盘列表：* 和 % 都当作通配符，其余按包含匹配。 */
  function wildMatch(query, text) {
    var q = String(query || '').trim();
    if (!q) return true;
    var body = q.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/[*%]/g, '.*');
    try {
      return new RegExp(body, 'i').test(String(text || ''));
    } catch (e) {
      return String(text || '').toLowerCase().indexOf(q.toLowerCase()) >= 0;
    }
  }

  /* 网盘 / 本地两份清单（v1.2 双列表） */
  function sourceList() {
    if (state.wsTab === 'remote') {
      var files = MOCK.files;
      if (state.wsQuery) files = files.filter(function (f) { return wildMatch(state.wsQuery, f.path); });
      return files;
    }
    return MOCK.locals.map(function (l) {
      var f = fileByPath(l.path);
      return {
        path: l.path,
        size: f ? f.size : 0,
        rev: f ? f.rev : 0,
        maxRev: f ? f.maxRev : 0,
        localRev: l.localRev || 0,
        status: l.state || 'notSynced',
        local: l
      };
    });
  }
  function filterMatches(item) {
    if (state.wsFilter === 'all') return true;
    return item.status === state.wsFilter;
  }
  function isOpen(path) {
    if (state.wsFilter !== 'all' || state.wsQuery) return true;
    return !!state.expanded[path];
  }
  function treeHtml(node, tab) {
    var keys = Object.keys(node.children).sort(function (a, b) {
      var ca = node.children[a], cb = node.children[b];
      if (ca.dir !== cb.dir) return ca.dir ? -1 : 1;
      return a.localeCompare(b);
    });
    return keys.map(function (k) {
      var c = node.children[k];
      if (c.dir) {
        var open = isOpen(c.path);
        var html = '<li class="tree-node' + (open ? ' is-open' : '') + '">' +
          '<div class="tree-row tree-dir" data-dir="' + attr(c.path) + '" role="button" tabindex="0"' +
          ' aria-expanded="' + open + '" aria-label="' + attr(t(open ? 'tree.collapse' : 'tree.expand', { name: c.name })) + '">' +
          '<span class="t-status"></span>' +
          '<span class="t-name"><svg class="ic ic-sm twisty" aria-hidden="true"><use href="#i-chevron"/></svg>' +
          '<svg class="ic ic-sm folder" aria-hidden="true"><use href="#i-folder"/></svg>' +
          '<span class="t-label">' + esc(c.name) + '</span></span>' +
          '<span class="t-source mini">' + esc(t(countFiles(c) === 1 ? 'tree.folderCountOne' : 'tree.folderCount', { n: countFiles(c) })) + '</span>' +
          '<span class="t-size"></span><span class="t-rev"></span>' +
          '</div>';
        if (open) html += '<ul class="tree-list">' + treeHtml(c, tab) + '</ul>';
        return html + '</li>';
      }
      var f = c.file;
      var status = dotStatus(f.status, f.localRev !== undefined ? f.localRev : (f.local && f.local.localRev));
      var source = tab === 'local'
        ? (MOCK.workspace.localRoot + '\\' + f.path.replace(/\//g, '\\'))
        : (f.localPath || '—');
      return '<li class="tree-node">' +
        '<div class="tree-row" data-path="' + attr(f.path) + '" role="button" tabindex="0"' +
        ' aria-label="' + attr(f.path + ' · ' + t('tree.menuHint')) + '">' +
        '<span class="t-status">' + status + '</span>' +
        '<span class="t-name"><svg class="ic ic-sm file" aria-hidden="true"><use href="#i-file"/></svg>' +
        '<span class="t-label">' + esc(c.name) + '</span></span>' +
        '<span class="t-source mini">' + esc(source) + '</span>' +
        '<span class="t-size num">' + size(f.size) + '</span>' +
        '<span class="t-rev ver nowrap">' + esc(verLabel(f.path)) + '</span></div></li>';
    }).join('');
  }

  function renderFilterOptions() {
    var opts = [['all', t('ws.filterAll')],
      ['notSynced', t('state.notSynced')], ['synced', t('state.synced')],
      ['outOfDate', t('state.outOfDate')], ['modified', t('state.modified')]];
    if (state.wsTab === 'remote') opts.splice(4, 0, ['staged', t('status.staged')]);
    if (!opts.some(function (o) { return o[0] === state.wsFilter; })) state.wsFilter = 'all';
    $('#wsFilter').innerHTML = opts.map(function (o) {
      return '<option value="' + attr(o[0]) + '">' + esc(o[1]) + '</option>';
    }).join('');
    $('#wsFilter').value = state.wsFilter;
  }

  function renderTree() {
    var tab = state.wsTab;
    var view = sourceList().filter(filterMatches);
    var head = '<div class="tree-head">' +
      '<span>' + esc(t('tree.colStatus')) + '</span>' +
      '<span>' + esc(t('tree.colName')) + '</span>' +
      '<span>' + esc(t(tab === 'local' ? 'tree.colLocalPath' : 'tree.colSource')) + '</span>' +
      '<span class="r">' + esc(t('tree.colSize')) + '</span>' +
      '<span class="r">' + esc(t('tree.colRev')) + '</span>' +
      '</div>';
    var tree = makeTree(view);
    $('#wsTree').innerHTML = head + '<ul class="tree-list">' + treeHtml(tree, tab) + '</ul>';
    $('#wsCount').textContent = view.length;
    $('#wsEmpty').hidden = view.length > 0;
    $('#wsLocalEmpty').hidden = !(tab === 'local' && (MOCK.locals || []).length === 0);
    $$('#wsTabs .seg-item').forEach(function (b) {
      var on = b.getAttribute('data-ws-tab') === tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    renderFilterOptions();
  }

  function allDirPaths() {
    var out = [];
    sourceList().forEach(function (f) {
      var parts = f.path.split('/');
      for (var i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/'));
    });
    return out.filter(function (v, i, a) { return a.indexOf(v) === i; });
  }

  function toggleDir(path) {
    if (state.wsFilter !== 'all') return;
    state.expanded[path] = !state.expanded[path];
    renderTree();
  }

  function renderStats() {
    var ws = MOCK.workspace;
    var staged = MOCK.files.filter(function (f) { return f.status === 'staged'; }).length;
    var local = MOCK.files.filter(function (f) { return f.status === 'modified'; }).length;
    function code(text) { return '<span class="stat-code">' + esc(text) + '</span>'; }
    var cards = [
      { k: t('stat.syncedTo'), v: 'CL-' + ws.syncedCl, s: code(ws.syncedSha) + ' · ' + esc(ws.branch) },
      { k: t('stat.staged'), v: staged, s: code('CL-' + state.activeCl) + ' · ' + esc(t('pending.draft')) },
      { k: t('stat.local'), v: local, s: esc(t('stat.localNote')) },
      { k: t('stat.behind'), v: ws.behind, s: esc(ws.behind ? t('stat.behindNote') : t('stat.upToDate')) }
    ];
    $('#wsStats').innerHTML = cards.map(function (c) {
      return '<div class="stat"><span class="stat-label">' + esc(c.k) + '</span>' +
        '<span class="stat-value">' + esc(c.v) + '</span>' +
        '<span class="stat-sub">' + c.s + '</span></div>';
    }).join('');
  }

  function renderWorkspace() {
    var ws = MOCK.workspace;
    $('#wsRepoName').textContent = ws.repo;
    $('#wsRepoSub').textContent = ws.branch + ' · ' + ws.id;
    $('#wsSub').textContent = t('ws.sub', { root: ws.localRoot, repo: ws.repo, branch: ws.branch });
    $('#syncText').textContent = t('topbar.synced', { cl: ws.syncedCl });
    renderStats();
    renderTree();
  }

  /* ---------------- 右键菜单 ---------------- */

  function closeCtx() {
    var el = $('#ctxMenu');
    if (!el) return;
    el.hidden = true;
    el.innerHTML = '';
  }

  function ctxItems(path) {
    var l = localByPath(path);
    var f = fileByPath(path);
    var hasLocal = !!(l && l.exists);
    var behind = hasLocal && f && (f.status === 'outOfDate' || f.status === 'modified');
    var out = [];
    out.push({ act: 'open', icon: 'i-folder', label: t('menu.open') });
    if (state.wsTab === 'local') {
      out.push({ act: 'download', icon: 'i-download', label: t('menu.redownload') });
      if (behind) out.push({ act: 'latest', icon: 'i-sync', label: t('menu.latest') });
      out.push({ sep: true });
      out.push({ act: 'upload-local', icon: 'i-upload', label: t('menu.uploadLocal') });
      if (hasLocal) {
        out.push({ sep: true });
        out.push({ act: 'ro', icon: 'i-shield', label: t(l.readOnly ? 'menu.unlock' : 'menu.relock') });
      }
      return out;
    }
    if (behind) out.push({ act: 'latest', icon: 'i-sync', label: t('menu.latest') });
    out.push({ act: 'upload-local', icon: 'i-upload', label: t('menu.uploadLocal') });
    out.push({ act: 'versions', icon: 'i-clock', label: t('menu.versions') });
    out.push({ act: 'download', icon: 'i-download', label: t('menu.download') });
    out.push({ sep: true });
    out.push({ act: 'delete', icon: 'i-trash', label: t('menu.delete') });
    return out;
  }

  function ctxItemHtml(it, path) {
    if (it.sep) return '<div class="ctx-sep" role="separator"></div>';
    return '<button class="ctx-item" role="menuitem" data-ctx-act="' + attr(it.act) + '" data-path="' + attr(path) + '">' +
      '<svg class="ic ic-sm" aria-hidden="true"><use href="#' + it.icon + '"/></svg>' +
      '<span>' + esc(it.label) + '</span></button>';
  }

  function openCtx(path, x, y) {
    var el = $('#ctxMenu');
    var items = ctxItems(path);
    if (!items.length) return;
    el.innerHTML = items.map(function (it) { return ctxItemHtml(it, path); }).join('');
    el.hidden = false;
    var r = el.getBoundingClientRect();
    var left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8));
    var top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8));
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    var first = el.querySelector('.ctx-item');
    if (first) first.focus({ preventScroll: true });
  }

  function openDirCtx(path, open, x, y) {
    var el = $('#ctxMenu');
    el.innerHTML = '<button class="ctx-item" role="menuitem" data-ctx-dir="' + attr(path) + '">' +
      '<svg class="ic ic-sm" aria-hidden="true"><use href="#i-chevron"/></svg>' +
      '<span>' + esc(t(open ? 'menu.collapse' : 'menu.expand')) + '</span></button>';
    el.hidden = false;
    var r = el.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
    el.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
    var first = el.querySelector('.ctx-item');
    if (first) first.focus({ preventScroll: true });
  }

  /* ---------------- 版本抽屉 ---------------- */

  function versionsOf(path) {
    if (MOCK.versions[path]) return MOCK.versions[path];
    var f = fileByPath(path);
    var rev = f ? f.rev : 1;
    return [
      { rev: rev, cl: MOCK.workspace.syncedCl, sha: MOCK.workspace.syncedSha, author: MOCK.instance.displayName, time: f ? f.modifiedAt : nowStamp(), size: f ? f.size : 0, current: true },
      { rev: Math.max(1, rev - 1), cl: 1040, sha: '9f0aa31', author: '张澜', time: '2026-11-24 16:30', size: f ? Math.round(f.size * 0.9) : 0 },
      { rev: Math.max(1, rev - 2), cl: 1035, sha: '77ac0f2', author: '周珩', time: '2026-11-18 10:00', size: f ? Math.round(f.size * 0.8) : 0 }
    ];
  }

  function mapVersions(path, commits) {
    return commits.map(function (c, i) {
      var sha = String(c.sha || '');
      return {
        rev: commits.length - i,
        cl: c.cl || parseClOf(c.message),
        sha: String(c.shortSha || sha.slice(0, 7)),
        fullSha: sha,
        author: c.author || '—',
        time: c.time || '',
        size: i === 0 ? ((fileByPath(path) || {}).size || 0) : 0,
        current: i === 0
      };
    });
  }

  /* 桌面模式读真实提交历史；Web 原型仍用示例版本。 */
  function fetchVersions(path) {
    if (!NATIVE) return Promise.resolve(versionsOf(path));
    if (!state.nativeConnected) return Promise.resolve([]);
    return NATIVE.fileHistory(path, 20).then(function (res) {
      return mapVersions(path, (res && res.commits) || []);
    }).catch(function (err) {
      toast(t('toast.noHistory', { msg: (err && err.message) || err }));
      return [];
    });
  }

  function versionTable(path, list) {
    if (!list.length) return '<p class="muted">' + esc(t('drawer.noVersions')) + '</p>';
    var rows = list.map(function (v) {
      return '<tr><td class="ver nowrap">#' + v.rev + ' / #' + maxRevOf(path) + '</td>' +
        '<td>CL-' + v.cl + ' <span class="muted mono">' + esc(v.sha) + '</span></td>' +
        '<td class="muted">' + esc(v.author) + '</td>' +
        '<td class="muted nowrap">' + esc(v.time) + '</td>' +
        '<td class="num">' + (v.size ? size(v.size) : '—') + '</td>' +
        '<td class="nowrap">' +
        '<button class="link-btn" data-ver-download="' + attr(path) + '" data-ver-ref="' + attr(v.fullSha || '') + '">' + esc(t('drawer.downloadVer')) + '</button>' +
        (v.fullSha ? ' <button class="link-btn" data-diff-sha="' + attr(v.fullSha) + '">' + esc(t('drawer.diff')) + '</button>' : '') +
        '</td></tr>';
    }).join('');
    return '<div class="table-wrap"><table class="table compact"><thead><tr>' +
      '<th>#</th><th>CL</th><th>' + esc(t('drawer.colAuthor')) + '</th><th>' + esc(t('drawer.colTime')) + '</th>' +
      '<th class="num">' + esc(t('drawer.colSize')) + '</th><th>' + esc(t('drawer.colOps')) + '</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="drawer-actions"><button class="btn primary sm" data-batch="' + attr(path) + '">' +
      esc(t('drawer.batch', { n: list.length })) + '</button></div>';
  }

  function openVersions(path) {
    var f = fileByPath(path);
    var target = targetOfRepoPath(path);
    var head = '<div class="kv"><span class="kv-k">' + esc(t('drawer.path')) + '</span><code class="mono kv-v">' + esc(path) + '</code></div>' +
      '<div class="kv"><span class="kv-k">' + esc(t('drawer.source')) + '</span><code class="mono kv-v">' + esc(f ? f.localPath : '—') + '</code></div>' +
      '<div class="kv"><span class="kv-k">' + esc(t('drawer.target')) + '</span><code class="mono kv-v">' + esc(target) + '</code></div>' +
      '<p class="drawer-sub">' + esc(t('drawer.versions')) + ' · ' + esc(verLabel(path)) + '</p>' +
      '<div id="verTable"><p class="muted">' + esc(t('drawer.loading')) + '</p></div>';
    openDrawer(path, head);
    fetchVersions(path).then(function (list) {
      var holder = document.getElementById('verTable');
      if (!holder) return;
      holder.innerHTML = versionTable(path, list);
    });
  }

  /* ---------------- 下载任务 ---------------- */

  /* 落点 = 工作区根（去尾分隔符）+ 仓库路径 */
  function targetOfRepoPath(path) {
    var root = String(MOCK.workspace.localRoot || MOCK.workspace.defaultRoot || '').replace(/[\\/]+$/, '');
    return root + '\\' + String(path || '').replace(/\//g, '\\');
  }

  /* WebView2 原生桥：浏览器 File 对象没有真实路径，桌面壳通过 host object 提供文件/文件夹选择。 */
  function hostBridge() {
    try {
      if (window.chrome && window.chrome.webview && window.chrome.webview.hostObjects) {
        return window.chrome.webview.hostObjects.depot;
      }
    } catch (e) { /* 非 WebView2 环境 */ }
    return null;
  }

  /* 原生界面（关闭提示、托盘菜单、选择框标题）与网页同一套 locale 变量。 */
  function pushHostLanguage() {
    var host = hostBridge();
    if (!host) return;
    try {
      if (host.SetLanguage) host.SetLanguage(state.locale);
    } catch (e) { /* 旧版壳没有该方法时忽略 */ }
  }

  /* 原生拖入 / 选择框共用：把真实路径暂存成上传项，大小由本地代理读盘。 */
  function stagePaths(paths) {
    var list = (paths || []).map(function (p) { return String(p); }).filter(Boolean);
    if (!list.length) return Promise.resolve();
    function build(sizeMap) {
      return list.map(function (p) {
        var path = repoPathOf(p, MOCK.workspace.localRoot);
        var known = sizeMap && Object.prototype.hasOwnProperty.call(sizeMap, p) ? sizeMap[p] : null;
        return {
          path: path,
          action: fileByPath(path) ? 'modify' : 'add',
          sourcePath: p,
          size: known,
          data: null
        };
      });
    }
    if (NATIVE && NATIVE.statFiles) {
      return NATIVE.statFiles(list).then(function (res) {
        var sizeMap = {};
        (res && res.files ? res.files : []).forEach(function (f) {
          if (f && f.path) sizeMap[f.path] = f.exists ? f.size : null;
        });
        addStaged(build(sizeMap));
      }).catch(function () { addStaged(build(null)); });
    }
    addStaged(build(null));
    return Promise.resolve();
  }

  function pickNativeFiles(host) {
    var bridge = host || hostBridge();
    if (!bridge) return;
    Promise.resolve(bridge.PickFiles()).then(function (paths) {
      return stagePaths(paths ? Array.prototype.slice.call(paths) : []);
    }).catch(function (err) {
      toast(t('toast.pickFail', { msg: (err && err.message) || err }));
    });
  }

  function pickRootFolder() {
    var bridge = hostBridge();
    if (!bridge) return;
    Promise.resolve(bridge.PickFolder()).then(function (p) {
      if (p && $('#localRoot')) $('#localRoot').value = String(p);
    }).catch(function (err) {
      toast(t('toast.pickFail', { msg: (err && err.message) || err }));
    });
  }

  function newJob(path, rev, localPath, ref) {
    var f = fileByPath(path);
    var sz = f ? f.size : 1024;
    var parts = path.split('/');
    return {
      id: 'dl-' + Date.now() + '-' + parts[parts.length - 1],
      path: path,
      rev: rev,
      ref: ref || '',
      localPath: localPath || null,
      policy: state.policy,
      size: sz,
      target: targetOfRepoPath(path),
      targetSource: 'root',
      readOnly: true,
      placeholder: false,
      status: 'running',
      progress: 0,
      error: null
    };
  }

  function markLocalLanded(path, rev) {
    var l = localByPath(path);
    if (!l) return;
    l.exists = true;
    l.readOnly = true;
    l.changed = false;
    l.localRev = rev || l.localRev || 1;
    l.maxRev = Math.max(l.maxRev || 0, l.localRev);
    /* 演示模式也走统一状态机：刚下载即已同步（docs/09 §3）。 */
    l.state = 'synced';
  }

  function queueDownload(path, rev, localPath, ref) {
    state.downloads.unshift(newJob(path, rev, localPath, ref));
    /* 桌面模式落盘成功与否由本地代理决定，成功后用 /api/files/locals 回填。 */
    if (!NATIVE) markLocalLanded(path, rev);
    renderDownloads();
    tickDownloads();
  }

  /* ---------------- 桌面模式：真实落盘 ---------------- */

  function mapLocalFile(l) {
    return {
      path: l.path,
      exists: !!l.exists,
      readOnly: !!l.readOnly,
      localRev: l.localRev || 0,
      maxRev: l.maxRev || 0,
      state: l.state || 'notSynced',
      changed: !!l.changed,
      size: l.size || 0,
      landedPath: l.landedPath || ''
    };
  }

  function applyNativeLocals(files) {
    if (!files) return;
    MOCK.locals = files.map(mapLocalFile);
  }

  function refreshLocalsNative(quiet) {
    if (!NATIVE) return Promise.resolve();
    return NATIVE.locals().then(function (res) {
      applyNativeLocals(res.files);
      if (state.authed && !quiet) renderAll();
    }).catch(function () { /* 刷新失败不阻塞任务 */ });
  }

  function applyNativeBootstrap(data) {
    var ws = (data && data.workspace) || {};
    if (ws.root) MOCK.workspace.localRoot = String(ws.root).replace(/[\\/]+$/, '');
    if (ws.defaultRoot) MOCK.workspace.defaultRoot = ws.defaultRoot;
    if (ws.repo) MOCK.workspace.repo = ws.repo;
    if (ws.branch) MOCK.workspace.branch = ws.branch;
    if (typeof ws.syncedCl === 'number') MOCK.workspace.syncedCl = ws.syncedCl;
    /* 未连接 Gitea 时无法计算远端领先数，清零避免显示示例值。 */
    MOCK.workspace.behind = 0;
    if (ws.root) MOCK.workspace.id = String(ws.root).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || MOCK.workspace.id;
    applyNativeLocals(data && data.locals);
    if (data && data.limits) {
      MOCK.limits = { filesPerBatch: data.limits.filesPerBatch, fileSizeMb: data.limits.fileSizeMb };
    }
    if (data && data.selfcheck) state.selfcheck = data.selfcheck;
    if (data && data.changelists) MOCK.changelists = data.changelists.map(mapChangelist);
    applyNativeConnection(data && data.gitea);
    if ($('#localRoot')) $('#localRoot').value = MOCK.workspace.localRoot || '';
    if (state.authed) renderAll();
    refreshNativeData();
  }

  // 设置页的「连接状态 / 当前身份」在桌面模式必须反映真实后端，而不是原型的示例值。
  function applyNativeConnection(g) {
    if (g) state.nativeGitea = g;
    var info = state.nativeGitea || {};
    if (info.url) {
      state.url = info.url;
      if ($('#giteaUrl')) $('#giteaUrl').value = info.url;
    }
    if (info.user) {
      state.user = info.user;
      if ($('#authUser')) $('#authUser').value = info.user;
    }
    if ($('#connStateBadge')) {
      $('#connStateBadge').className = 'badge ' + (info.connected ? 'badge-ok' : 'badge-untracked');
      $('#connStateBadge').textContent = info.connected ? t('set.connected') : t('set.disconnected');
    }
    if ($('#identityName')) {
      $('#identityName').textContent = info.connected ? (info.user || '—') : t('set.disconnected');
    }
    if ($('#identityAvatar')) {
      $('#identityAvatar').textContent = info.connected && info.user ? info.user.slice(0, 1).toUpperCase() : '—';
    }
    if ($('#identityMeta')) {
      $('#identityMeta').textContent = info.connected
        ? (info.user || '—') + ' · ' + (info.url || '')
        : t('set.notConnected');
    }
    if ($('#identityVersion')) $('#identityVersion').textContent = info.connected ? (info.version || '—') : '—';
    if ($('#testResult') && !state.testResultDirty) $('#testResult').textContent = t('set.notTested');
  }

  // 登录/测试连接成功后后端已建立会话；用返回的 url/login/version 立刻刷新徽标与身份，不用等下一次 bootstrap。
  function applyConnectionFromTest(r) {
    if (!r || !r.ok) return;
    state.nativeGitea = {
      connected: true,
      url: r.url || state.url || '',
      user: r.login || state.user || '',
      version: r.version || ''
    };
    state.user = state.nativeGitea.user;
    applyNativeConnection(state.nativeGitea);
  }

  function repoOptionsHtml(repos, current) {
    return repos.map(function (r) {
      var value = r.fullName || r.name || '';
      var label = value + (r.defaultBranch ? ' · ' + r.defaultBranch : '');
      return '<option value="' + esc(value) + '" data-branch="' + esc(r.defaultBranch || 'main') + '"' +
        (value === current ? ' selected' : '') + '>' + esc(label) + '</option>';
    }).join('');
  }

  function selectedRepoBranch() {
    var sel = $('#repoSelect');
    var opt = sel && sel.options[sel.selectedIndex];
    return (opt && opt.getAttribute('data-branch')) || MOCK.workspace.branch || 'main';
  }

  // 把设置页写死的示例仓库换成后端返回的真实仓库；autoPick 时若当前仓库不在列表里，自动选第一个并落盘。
  function refreshRepos(autoPick) {
    if (!NATIVE) return Promise.resolve();
    return NATIVE.repos().then(function (res) {
      var repos = (res && res.repos) || [];
      var sel = $('#repoSelect');
      if (!sel) return;
      if (!repos.length) {
        sel.innerHTML = '<option value="">' + esc(t('set.repoEmpty')) + '</option>';
        return;
      }
      var current = MOCK.workspace.repo || sel.value || '';
      var found = repos.filter(function (r) { return (r.fullName || r.name) === current; })[0];
      if (!found && !autoPick) {
        sel.innerHTML = repoOptionsHtml(repos, current);
        return;
      }
      if (!found) found = repos[0];
      var repo = found.fullName || found.name;
      var branch = found.defaultBranch || 'main';
      sel.innerHTML = repoOptionsHtml(repos, repo);
      var same = repo === MOCK.workspace.repo && branch === MOCK.workspace.branch;
      if (same) {
        renderAll();
        return refreshNativeData();
      }
      var root = ($('#localRoot') && $('#localRoot').value.trim()) || MOCK.workspace.localRoot ||
        MOCK.workspace.defaultRoot || '';
      if (!root) {
        toast(t('toast.needRoot'));
        return;
      }
      return NATIVE.saveSettings({ root: root, repo: repo, branch: branch }).then(function (out) {
        var ws = (out && out.workspace) || {};
        if (ws.root) MOCK.workspace.localRoot = String(ws.root).replace(/[\\/]+$/, '');
        if (ws.repo) MOCK.workspace.repo = ws.repo;
        if (ws.branch) MOCK.workspace.branch = ws.branch;
        renderAll();
        return refreshNativeData();
      }).catch(function (err) {
        toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
      });
    }).catch(function (err) {
      // 409 = 会话已失效，等用户重新登录；其他错误提示但不阻断登录流程。
      if (err && err.status === 409) return;
      toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
    });
  }

  /* ---------------- 桌面模式：Gitea 数据映射（tree/commits/tags） ---------------- */

  function parseClOf(v) {
    var m = /CL-?(\d+)/i.exec(String(v == null ? '' : v));
    return m ? Number(m[1]) : 0;
  }

  function mapRemoteFile(f) {
    var l = localByPath(f.path);
    var rev = f.rev || 0;
    /* 状态由后端状态机给出（docs/09 §3）；演示数据没有 state 时按同一顺序本地推算。 */
    var status = f.state;
    if (!status) {
      if (!l || !l.exists) status = 'notSynced';
      else if (!l.readOnly || l.changed) status = 'modified';
      else if ((l.localRev || 0) < (f.maxRev || rev || 1)) status = 'outOfDate';
      else status = 'synced';
    }
    return {
      path: f.path,
      size: f.size || 0,
      rev: rev,
      maxRev: f.maxRev || rev,
      localRev: typeof f.localRev === 'number' ? f.localRev : (l ? (l.localRev || 0) : 0),
      status: status,
      state: status,
      localPath: (l && l.landedPath) || targetOfRepoPath(f.path),
      sha: f.sha || ''
    };
  }

  function mapChangelist(c) {
    return {
      number: c.number,
      status: c.status === 'shelved' ? 'shelved' : 'draft',
      description: c.description || '',
      filesCount: (c.files || []).length,
      updatedAt: c.updatedAt || c.updated_at || c.createdAt || c.created_at || '',
      baseCl: c.baseCl || c.base_cl || 0,
      author: c.author || '—',
      files: (c.files || []).map(function (f) {
        return {
          path: f.path,
          action: f.action || 'add',
          sourcePath: f.sourcePath || f.source_path || '',
          size: f.size || 0
        };
      })
    };
  }

  function mapCommit(c) {
    var files = c.files || [];
    return {
      number: c.cl || parseClOf(c.message) || 0,
      description: c.description || String(c.message || '').split('\n')[0],
      author: c.author || '—',
      filesCount: files.length,
      time: c.time || '',
      sha: c.shortSha || String(c.sha || '').slice(0, 7),
      fullSha: String(c.sha || ''),
      files: files.map(function (f) {
        return {
          path: f.path,
          rev: f.rev || 1,
          action: f.action || 'modify',
          sourcePath: '',
          size: f.size || 0
        };
      })
    };
  }

  function mapTag(tag) {
    return {
      name: tag.name,
      cl: tag.cl || parseClOf(tag.name),
      pointer: 'refs/tags/' + tag.name,
      sha: String(tag.sha || '').slice(0, 7),
      filesCount: '—',
      creator: '—',
      time: tag.time || ''
    };
  }

  /* 工作区网盘 / 待提交 / 历史 / 标签都从本地代理拉真实数据，再填回 MOCK 视图模型。 */
  function refreshNativeData() {
    if (!NATIVE) return Promise.resolve();
    return Promise.all([
      NATIVE.changelists().catch(function () { return { changelists: [] }; }),
      NATIVE.tree().catch(function () { return { files: [] }; }),
      NATIVE.tags().catch(function () { return { tags: [] }; }),
      NATIVE.limits().catch(function () { return null; }),
      /* 同步基线（syncedCl）只存在 bootstrap 里；提交后必须重读，否则顶栏一直是 CL-0。 */
      NATIVE.bootstrap().catch(function () { return null; }),
      /* 本地状态必须与网盘树同批刷新，否则刚上传/下载过的文件仍按旧快照判红点。 */
      NATIVE.locals().catch(function () { return null; })
    ]).then(function (res) {
      if (res[4] && res[4].workspace) {
        var bws = res[4].workspace;
        if (typeof bws.syncedCl === 'number') MOCK.workspace.syncedCl = bws.syncedCl;
        if (bws.repo) MOCK.workspace.repo = bws.repo;
        if (bws.branch) MOCK.workspace.branch = bws.branch;
        if (bws.root) MOCK.workspace.localRoot = String(bws.root).replace(/[\\/]+$/, '');
      }
      if (res[3] && res[3].limits) {
        MOCK.limits = {
          filesPerBatch: res[3].limits.filesPerBatch,
          fileSizeMb: res[3].limits.fileSizeMb,
          source: res[3].limits.source || 'default'
        };
      }
      var changelists = res[0].changelists || [];
      MOCK.changelists = changelists.map(mapChangelist);
      /* 先更新本地状态快照，再映射网盘文件，避免“版本一致仍红点”。 */
      if (res[5] && res[5].files) applyNativeLocals(res[5].files);
      var stagedPaths = {};
      MOCK.changelists.forEach(function (cl) {
        cl.files.forEach(function (f) { stagedPaths[f.path] = true; });
      });
      MOCK.files = (res[1].files || []).map(function (f) {
        var mapped = mapRemoteFile(f);
        if (stagedPaths[mapped.path]) mapped.status = 'staged';
        return mapped;
      });
      MOCK.labels = (res[2].tags || []).map(mapTag);
      state.nativeConnected = !!(res[1] && res[1].connected);
      var keep = MOCK.changelists.some(function (cl) { return cl.number === state.activeCl; });
      if (!keep) state.activeCl = MOCK.changelists.length ? MOCK.changelists[0].number : 0;
      if (state.authed) renderAll();
      /* 真实 Gitea 的历史接口可能耗时十几秒；先让工作区出图，历史回来再补渲染。 */
      NATIVE.history(50).then(function (h) {
        MOCK.history = (h.commits || []).map(mapCommit);
        if (state.authed) renderAll();
      }).catch(function () { /* 历史失败不阻塞工作区 */ });
    }).catch(function () { /* 刷新失败保留上次视图 */ });
  }

  function refreshChangelistsNative() {
    if (!NATIVE) return Promise.resolve();
    return NATIVE.changelists().then(function (res) {
      MOCK.changelists = (res.changelists || []).map(mapChangelist);
      var keep = MOCK.changelists.some(function (cl) { return cl.number === state.activeCl; });
      if (!keep) state.activeCl = MOCK.changelists.length ? MOCK.changelists[0].number : 0;
      if (state.authed) {
        renderPending();
        renderStaged();
      }
    }).catch(function () { /* 刷新失败保留上次视图 */ });
  }

  /* 状态指纹：只有状态真的变化时才重绘，避免自动刷新带来闪烁。 */
  function wsSignature() {
    var localSig = (MOCK.locals || []).map(function (l) {
      return l.path + ':' + (l.exists ? 1 : 0) + ':' + (l.readOnly ? 1 : 0) + ':' + (l.changed ? 1 : 0) + ':' + (l.localRev || 0);
    }).join('|');
    var fileSig = (MOCK.files || []).map(function (f) {
      return f.path + ':' + f.status + ':' + (f.localRev || 0) + ':' + (f.maxRev || 0);
    }).join('|');
    return localSig + '#' + fileSig;
  }

  /* 手动刷新 / 切回窗口 / 自动轮询：只重读本地状态与网盘树，不拉历史（真实 Gitea 历史接口要数秒）。 */
  function refreshWorkspace(quiet) {
    if (!NATIVE) { renderAll(); return Promise.resolve(); }
    var before = quiet ? wsSignature() : '';
    var stagedPaths = {};
    (MOCK.changelists || []).forEach(function (cl) {
      (cl.files || []).forEach(function (f) { stagedPaths[f.path] = true; });
    });
    return refreshLocalsNative(quiet).then(function () {
      return NATIVE.tree();
    }).then(function (res) {
      if (res && res.connected) {
        state.nativeConnected = true;
        MOCK.files = (res.files || []).map(function (f) {
          var mapped = mapRemoteFile(f);
          if (stagedPaths[mapped.path]) mapped.status = 'staged';
          return mapped;
        });
      }
    }).catch(function () { /* 保留上次视图 */ })
      .then(function () {
        if (!state.authed) return;
        if (quiet && wsSignature() === before) return;
        renderAll();
      });
  }

  /* 自动刷新：文件被外部改动/签出/下载后，颜色状态 4 秒内自动同步，不用点按钮。 */
  var autoTimer = null;
  function startAutoRefresh() {
    if (!NATIVE || autoTimer) return;
    autoTimer = setInterval(function () {
      if (!state.authed || document.hidden) return;
      if (!$('#confirmModal').hidden || !$('#detailDrawer').hidden) return;
      refreshWorkspace(true);
    }, 4000);
  }
  function stopAutoRefresh() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
  }

  var nativeBusy = false;
  function runNativeDownloads() {
    if (nativeBusy) return;
    var pending = state.downloads.filter(function (d) {
      return d.status === 'running' || d.status === 'queued';
    });
    if (!pending.length) return;
    nativeBusy = true;
    var index = 0;
    function step() {
      if (index >= pending.length) { nativeBusy = false; renderDownloads(); return; }
      var job = pending[index++];
      job.status = 'running';
      job.progress = Math.max(job.progress || 0, 15);
      job.error = null;
      renderDownloads();
      NATIVE.download(job.path, job.rev, job.policy || state.policy, job.localPath, job.ref).then(function (res) {
        job.target = res.target || job.target;
        job.size = res.size || job.size;
        job.placeholder = !!res.placeholder;
        job.progress = 100;
        job.status = 'done';
        return refreshLocalsNative();
      }).catch(function (err) {
        job.status = 'failed';
        job.error = (err && err.message) || 'EACCES';
      }).then(step);
    }
    step();
  }

  var tickTimer = null;
  function tickDownloads() {
    if (NATIVE) { runNativeDownloads(); return; }
    if (tickTimer) return;
    tickTimer = window.setInterval(function () {
      var running = 0;
      state.downloads.forEach(function (d) {
        if (d.status !== 'running') return;
        running++;
        d.progress = Math.min(100, d.progress + 11);
        if (d.progress >= 100) { d.progress = 100; d.status = 'done'; }
      });
      renderDownloads();
      if (!running) { window.clearInterval(tickTimer); tickTimer = null; }
    }, 900);
  }

  function renderDownloads() {
    var rows = state.downloads.map(function (d) {
      var target = '<code class="mono">' + esc(d.target) + '</code>' +
        '<div class="target-src">' + esc(t('dl.root')) + '</div>' +
        (d.placeholder ? '<div class="target-src">' + esc(t('dl.placeholder')) + '</div>' : '');
      var status;
      if (d.status === 'running') {
        status = '<div class="job-cell"><div class="job-line">' + esc(t('dl.running', { pct: d.progress })) + '</div>' +
          '<div class="progress"><span style="width:' + d.progress + '%"></span></div></div>';
      } else if (d.status === 'done') {
        status = '<div class="job-cell"><div class="job-line"><i class="dot dot-ok"></i>' + esc(t('dl.done')) +
          ' <span class="muted">· ' + esc(t('dl.readonlyDone')) + '</span></div>' +
          '<div class="progress ok"><span style="width:100%"></span></div></div>';
      } else {
        status = '<div class="job-cell"><div class="job-line is-error"><i class="dot dot-danger"></i>' +
          esc(t('dl.failed', { code: d.error || 'EACCES' })) + '</div></div>';
      }
      var ops = '<button class="link-btn" data-copy="' + attr(d.target) + '">' + esc(t('dl.copy')) + '</button>';
      if (d.status === 'done') ops += ' <button class="link-btn" data-open="' + attr(d.target) + '">' + esc(t('dl.open')) + '</button>';
      if (d.status === 'failed') ops += ' <button class="link-btn" data-retry="' + attr(d.id) + '">' + esc(t('dl.retry')) + '</button>';
      return '<tr><td><div class="path">' + esc(d.path) + '</div>' +
        '<div class="path muted">#' + d.rev + ' · ' + size(d.size) + '</div></td>' +
        '<td>' + target + '</td><td>' + status + '</td><td>' + ops + '</td></tr>';
    }).join('');
    $('#downloadBody').innerHTML = rows;
    $('#downloadEmpty').hidden = state.downloads.length > 0;
    $('#policySelect').value = state.policy;
  }

  function renderDownloadCount() {
    $('#downloadBody').innerHTML = '';
  }

  /* ---------------- 变更列表 ---------------- */

  function renderPending() {
    var list = MOCK.changelists;
    $('#pendingList').innerHTML = list.map(function (cl) {
      var badge = cl.status === 'shelved' ? 'badge-shelved' : 'badge-draft';
      var label = cl.status === 'shelved' ? t('pending.shelved') : t('pending.draft');
      return '<div class="side-item' + (cl.number === state.activeCl ? ' is-active' : '') + '" data-cl="' + cl.number + '" role="button" tabindex="0">' +
        '<div class="side-item-top"><strong>CL-' + cl.number + '</strong>' +
        '<span class="badge ' + badge + '">' + esc(label) + '</span></div>' +
        '<div class="side-item-desc">' + esc(cl.description || '—') + '</div>' +
        '<div class="side-item-meta">' + esc(t(cl.filesCount === 1 ? 'common.filesOne' : 'common.files', { n: cl.filesCount })) + ' · ' + esc(cl.updatedAt) + '</div></div>';
    }).join('');

    var cl = activeCl();
    var empty = !cl;
    $('#pendingEmpty').hidden = !empty;
    $('#pendingDetailCard').hidden = empty;
    if (empty) { $('#pendingEmpty').hidden = false; return; }

    $('#pendingDetailTitle').textContent = 'CL-' + cl.number;
    var badgeEl = $('#pendingStatusBadge');
    badgeEl.className = 'badge ' + (cl.status === 'shelved' ? 'badge-shelved' : 'badge-draft');
    badgeEl.textContent = cl.status === 'shelved' ? t('pending.shelved') : t('pending.draft');
    $('#pendingMeta').textContent = t('pending.meta', {
      base: 'CL-' + cl.baseCl, n: cl.files.length, author: cl.author, time: cl.updatedAt
    });
    $('#pendingFiles').innerHTML = cl.files.map(function (f) {
      return '<tr><td>' + opBadge(f.action) + '</td>' +
        '<td class="cell-path">' + esc(f.path) + '</td>' +
        '<td class="cell-path muted">' + esc(f.sourcePath || '—') + '</td>' +
        '<td class="num">' + size(f.size) + '</td>' +
        '<td><button class="icon-btn xs" data-remove="' + attr(f.path) + '" aria-label="' + attr(t('pending.remove')) + '" title="' + attr(t('pending.remove')) + '">' +
        '<svg class="ic ic-sm" aria-hidden="true"><use href="#i-close"/></svg></button></td></tr>';
    }).join('');

    var submit = $('#pendingSubmitBtn');
    submit.textContent = t('pending.submit', { branch: MOCK.workspace.branch });
    var desc = $('#pendingDesc');
    if (document.activeElement !== desc) desc.value = cl.description || '';
  }

  function updatePendingSubmitState() {
    var desc = $('#pendingDesc').value;
    var cl = activeCl();
    $('#pendingSubmitBtn').disabled = !(cl && cl.files.length) || !descOk(desc);
  }

  function submitActive() {
    var cl = activeCl();
    if (!cl) return;
    if (!cl.files.length) { toast(t('toast.needFiles')); return; }
    var desc = ($('#pendingDesc').value || '').trim();
    if (!descOk(desc)) { toast(t('toast.needDesc')); $('#pendingDesc').focus(); return; }

    if (NATIVE) {
      showProgress(t('progress.title'), t('progress.preparing'));
      NATIVE.updateChangelist(cl.number, desc)
        .then(function () {
          setProgress(55, t('progress.uploading'));
          return NATIVE.submitChangelist(cl.number);
        })
        .then(function (res) {
          setProgress(100, t('progress.done'));
          var sha = String((res && res.sha) || '').slice(0, 7);
          toast(t('toast.submitted', { cl: cl.number, sha: sha }));
          /* 提交成功先就地推进顶栏，避免等 bootstrap/历史这几秒里还显示旧 CL。 */
          if (typeof cl.number === 'number' && cl.number > MOCK.workspace.syncedCl) {
            MOCK.workspace.syncedCl = cl.number;
            $('#syncText').textContent = t('topbar.synced', { cl: MOCK.workspace.syncedCl });
          }
          state.activeCl = 0;
          return refreshNativeData().then(function () { setTimeout(hideProgress, 450); });
        })
        .then(function () { go('history'); })
        .catch(function (err) {
          hideProgress();
          toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
        });
      return;
    }

    var number = maxCl() + 1;
    var sha = randSha();
    MOCK.history.unshift({
      number: number, description: desc, author: MOCK.instance.displayName,
      filesCount: cl.files.length, time: nowStamp(), sha: sha,
      files: cl.files.map(function (f) {
        return { path: f.path, rev: (fileByPath(f.path) ? fileByPath(f.path).rev : 1) + 1, action: f.action, sourcePath: f.sourcePath, size: f.size };
      })
    });
    MOCK.changelists = MOCK.changelists.filter(function (x) { return x.number !== cl.number; });
    state.activeCl = MOCK.changelists.length ? MOCK.changelists[0].number : 0;
    toast(t('toast.submitted', { cl: number, sha: sha }));
    renderPending();
    go('history');
  }

  /* ---------------- 上传 / 新建变更列表 ---------------- */

  function descOk(v) {
    v = String(v || '').trim();
    return v.length >= 1 && !/\s/.test(v);
  }

  function stagedSize() {
    return state.staged.reduce(function (n, f) { return n + (f.size || 0); }, 0);
  }

  function stagedOverLimit() {
    var limits = wsLimits();
    return state.staged.some(function (f) { return f.size >= limits.fileSizeMb * 1024 * 1024; });
  }

  /* 仓库根目录（无子文件夹）的文件会落到工作区根，若根是 C:\ 就会写盘被拒，因此禁止单独上传。 */
  function rootFileStaged() {
    return state.staged.some(function (f) { return f.action !== 'delete' && f.path.indexOf('/') < 0; });
  }

  function renderPresets() {
    $('#presetChips').innerHTML = MOCK.presets.map(function (k) {
      return '<button class="chip" type="button" data-preset="' + attr(k) + '">' + esc(t(k)) + '</button>';
    }).join('');
  }

  function renderStaged() {
    $('#stagedCount').textContent = state.staged.length;
    $('#stagedBody').innerHTML = state.staged.map(function (p, i) {
      var isDelete = p.action === 'delete';
      return '<tr><td>' + opBadge(p.action) + '</td>' +
        '<td class="cell-path">' + esc(p.path) + '</td>' +
        '<td class="cell-path muted">' + (isDelete ? '—' : esc(p.sourcePath || '—')) + '</td>' +
        '<td class="num">' + (isDelete ? '—' : (p.size == null ? '—' : size(p.size))) + '</td>' +
        '<td><button class="icon-btn xs" data-unstage="' + i + '" aria-label="' + attr(t('up.clear')) + '" title="' + attr(t('up.clear')) + '">' +
        '<svg class="ic ic-sm" aria-hidden="true"><use href="#i-close"/></svg></button></td></tr>';
    }).join('');
    $('#stagedEmpty').hidden = state.staged.length > 0;

    var desc = $('#descInput');
    if (document.activeElement !== desc) desc.value = state.stagedDesc;
    $('#descCounter').textContent = (desc.value || '').length + ' / 200';

    var ok = state.staged.length > 0 && descOk(state.stagedDesc);
    $('#createBtn').disabled = !ok || stagedOverLimit() || rootFileStaged();
    updateUploadLimit();
    renderPreCheck();
    renderPreview();
  }

  function renderPreCheck() {
    var limits = wsLimits();
    var items = [];
    var allSmall = state.staged.every(function (f) { return f.size < limits.fileSizeMb * 1024 * 1024; });
    var batches = 1; /* Gitea「修改多个文件」接口一次提交完成，不再按批拆 blob */
    items.push(checkItem(true, t('up.checkTarget', { branch: MOCK.workspace.branch, cl: 'CL-' + MOCK.workspace.syncedCl })));
    items.push(checkItem(true, t('up.checkFiles', { n: state.staged.length, size: size(stagedSize()) })));
    items.push(checkItem(allSmall, t('up.checkSize', { mb: limits.fileSizeMb })));
    items.push(checkItem(true, t('up.checkPath')));
    var rootFile = state.staged.filter(function (f) { return f.action !== 'delete' && f.path.indexOf('/') < 0; })[0];
    items.push(checkItem(!rootFile, rootFile ? t('up.checkRootFile', { path: rootFile.path }) : t('up.checkFolder')));
    var descOkNow = descOk(state.stagedDesc);
    items.push(checkItem(descOkNow, descOkNow ? t('up.checkDesc') : t('up.checkDescPending')));
    items.push(checkItem(true, t('up.limitNote', { n: limits.filesPerBatch, mb: limits.fileSizeMb })));
    items.push(checkItem(true, t(batches > 1 ? 'up.batch' : 'up.batchOne', { b: batches, n: limits.filesPerBatch })));
    $('#preCheck').innerHTML = items.join('');
  }

  function checkItem(ok, text) {
    return '<li class="' + (ok ? '' : 'warn') + '"><span class="check-mark">' + (ok ? '✓' : '!') + '</span><span>' + esc(text) + '</span></li>';
  }

  function renderPreview() {
    var n = state.staged.length ? 1 : 1;
    var html = '<div class="preview-title">' + esc(t('up.previewTitle', { n: n })) + '</div>' +
      '<dl class="preview-list">' +
      '<dt>' + esc(t('up.previewRepo')) + '</dt><dd>' + esc(MOCK.workspace.repo) + '</dd>' +
      '<dt>' + esc(t('up.previewBranch')) + '</dt><dd>' + esc(MOCK.workspace.branch) + '</dd>' +
      '<dt>' + esc(t('up.previewBase')) + '</dt><dd>CL-' + MOCK.workspace.syncedCl + '</dd>' +
      '<dt>' + esc(t('up.previewFiles')) + '</dt><dd>' + state.staged.length + '</dd>' +
      '<dt>' + esc(t('up.previewSize')) + '</dt><dd>' + (state.staged.length ? size(stagedSize()) : '—') + '</dd>' +
      '</dl>' +
      '<p class="preview-note">' + esc(descOk(state.stagedDesc) ? descOkSafe() : t('up.previewFill')) + '</p>';
    $('#commitPreview').innerHTML = html;
  }
  function descOkSafe() {
    var n = maxCl() + 1;
    return 'CL-' + n + ' · ' + MOCK.workspace.branch;
  }

  function addStaged(input) {
    var limits = wsLimits();
    var limitBytes = limits.fileSizeMb * 1024 * 1024;
    var rejected = 0;
    input.forEach(function (p) {
      var path = p && (p.path || p.name);
      if (!path) return;
      path = String(path).replace(/\\/g, '/').replace(/^\.?\//, '');
      /* 仓库根目录文件会落到工作区根（可能是 C:\），禁止单独上传。 */
      if ((p.action || '') !== 'delete' && path.indexOf('/') < 0) {
        toast(t('toast.rootFile', { path: path }));
        return;
      }
      /* 已选文件阶段就拦掉超限文件，不再等“新建变更列表”时才报错。 */
      if ((p.action || '') !== 'delete' && typeof p.size === 'number' && p.size >= limitBytes) {
        rejected += 1;
        return;
      }
      if (state.staged.some(function (x) { return x.path === path; })) return;
      var existing = fileByPath(path);
      var incomingSource = String(p.sourcePath || '').replace(/\\/g, '/');
      /* v1.2：仓库路径已被其它源占用 → 要求改落点或加前缀 */
      if (existing && incomingSource && existing.localPath &&
        existing.localPath.replace(/\\/g, '/').toLowerCase() !== incomingSource.toLowerCase()) {
        toast(t('up.conflict', { path: path }));
        return;
      }
      state.staged.push({
        path: path,
        action: p.action || (existing ? 'modify' : 'add'),
        sourcePath: p.sourcePath || (MOCK.workspace.localRoot + '\\' + path.replace(/\//g, '\\')),
        size: (typeof p.size === 'number' ? p.size : (existing ? existing.size : null)),
        data: p.data || null
      });
    });
    if (rejected > 0) toast(t('toast.tooLargeAdd', { n: rejected, mb: limits.fileSizeMb }));
    renderStaged();
  }

  function readFileBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var text = String(reader.result || '');
        resolve(text.slice(text.indexOf(',') + 1));
      };
      reader.onerror = function () { reject(reader.error || new Error('read failed')); };
      reader.readAsDataURL(file);
    });
  }

  function handleFiles(fileList) {
    var arr = Array.prototype.slice.call(fileList || []);
    if (!arr.length) return;
    if (NATIVE) {
      /* 桌面模式：把真实文件内容读成 base64，随变更列表一起提交给本地代理暂存。 */
      Promise.all(arr.map(function (f) {
        var rel = (f.webkitRelativePath || f.name || '').replace(/\\/g, '/');
        return readFileBase64(f).then(function (data) {
          return {
            path: rel,
            size: f.size,
            action: fileByPath(rel) ? 'modify' : 'add',
            sourcePath: MOCK.workspace.localRoot + '\\' + rel.replace(/\//g, '\\'),
            data: data
          };
        }).catch(function () {
          return { path: rel, size: f.size, action: 'add', sourcePath: rel };
        });
      })).then(addStaged);
      return;
    }
    addStaged(arr.map(function (f) {
      var rel = f.webkitRelativePath || f.name;
      return { path: rel, size: f.size, action: fileByPath(rel) ? 'modify' : 'add' };
    }));
  }

  function createFromStaged() {
    var desc = ($('#descInput').value || '').trim();
    if (!state.staged.length) { toast(t('toast.needFiles')); return; }
    if (!descOk(desc)) { toast(t('toast.needDesc')); $('#descInput').focus(); return; }
    if (rootFileStaged()) {
      var rootFile = state.staged.filter(function (f) { return f.action !== 'delete' && f.path.indexOf('/') < 0; })[0];
      toast(t('toast.rootFile', { path: rootFile.path }));
      return;
    }
    var limits = wsLimits();
    var over = state.staged.filter(function (f) { return f.size >= limits.fileSizeMb * 1024 * 1024; })[0];
    if (over) { toast(t('toast.tooLarge', { mb: limits.fileSizeMb, path: over.path })); return; }
    if (NATIVE) {
      var payload = {
        description: desc,
        files: state.staged.map(function (f) {
          return { path: f.path, sourcePath: f.sourcePath, action: f.action, data: f.data || '' };
        })
      };
      NATIVE.createChangelist(payload).then(function (res) {
        var number = res && res.changelist ? res.changelist.number : 0;
        state.staged = [];
        state.stagedDesc = '';
        $('#descInput').value = '';
        $('#descCounter').textContent = '0 / 200';
        toast(t('up.created', { cl: number }));
        state.activeCl = number;
        return refreshNativeData();
      }).then(function () {
        go('pending');
      }).catch(function (err) {
        toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
      });
      return;
    }
    var number = maxCl() + 1;
    var sha = randSha();
    MOCK.history.unshift({
      number: number, description: desc, author: MOCK.instance.displayName,
      filesCount: state.staged.length, time: nowStamp(), sha: sha,
      files: state.staged.map(function (f) {
        return { path: f.path, rev: (fileByPath(f.path) ? fileByPath(f.path).rev : 0) + 1, action: f.action, sourcePath: f.sourcePath, size: f.size };
      })
    });
    var stagedCount = state.staged.length;
    state.staged = [];
    state.stagedDesc = '';
    $('#descInput').value = '';
    $('#descCounter').textContent = '0 / 200';
    var limits = wsLimits();
    toast(t('up.batchToast', { b: stagedCount, cl: number }));
    go('history');
  }

  /* ---------------- 历史 ---------------- */

  function renderHistory() {
    var q = state.historyQuery.trim().toLowerCase();
    var rows = MOCK.history.filter(function (h) {
      if (state.historyAuthor !== 'all' && h.author !== state.historyAuthor) return false;
      if (!q) return true;
      if (h.description.toLowerCase().indexOf(q) >= 0) return true;
      if (String(h.number).indexOf(q) >= 0) return true;
      return h.files.some(function (f) { return f.path.toLowerCase().indexOf(q) >= 0; });
    });

    var authors = MOCK.history.map(function (h) { return h.author; })
      .filter(function (a, i, arr) { return arr.indexOf(a) === i; });
    $('#historyFilter').innerHTML = '<option value="all">' + esc(t('history.allAuthors')) + '</option>' +
      authors.map(function (a) { return '<option value="' + attr(a) + '">' + esc(a) + '</option>'; }).join('');
    $('#historyFilter').value = state.historyAuthor;
    if ($('#historyFilter').value !== state.historyAuthor) {
      state.historyAuthor = 'all';
      $('#historyFilter').value = 'all';
    }

    $('#historyBody').innerHTML = rows.map(function (h) {
      return '<tr class="row-click" data-cl="' + h.number + '">' +
        '<td class="ver">CL-' + h.number + '</td>' +
        '<td><span class="desc">' + esc(h.description) + '</span></td>' +
        '<td class="muted">' + esc(h.author) + '</td>' +
        '<td class="num">' + h.filesCount + '</td>' +
        '<td class="muted nowrap">' + esc(h.time) + '</td>' +
        '<td class="mono muted">' + esc(h.sha) + '</td></tr>';
    }).join('');
    $('#historyCount').textContent = t('history.count', { n: rows.length });
    $('#historyEmpty').hidden = rows.length > 0;
  }

  function openChange(cl) {
    var files = cl.files || [];
    var rows = files.map(function (f) {
      return '<li>' + opBadge(f.action) + '<span class="path">' + esc(f.path) + '</span>' +
        '<span class="ver">#' + (f.rev || 1) + '</span>' +
        '<button class="link-btn" data-ver-download="' + attr(f.path) + '" data-ver-ref="' + attr(cl.fullSha || '') + '">' + esc(t('drawer.downloadVer')) + '</button>' +
        (cl.fullSha ? ' <button class="link-btn" data-diff-sha="' + attr(cl.fullSha) + '">' + esc(t('drawer.diff')) + '</button>' : '') +
        '</li>';
    }).join('');
    var html = '<p class="drawer-desc">' + esc(cl.description) + '</p>' +
      '<p class="drawer-meta">' + esc(cl.author) + ' · ' + esc(cl.time) + ' · <code>' + esc(cl.sha) + '</code></p>' +
      '<p class="drawer-sub">' + esc(t('history.colFiles')) + '（' + files.length + '）</p>' +
      '<ul class="file-list">' + rows + '</ul>' +
      '<div class="drawer-actions"><button class="btn primary sm" data-dl-cl="' + cl.number + '"' +
      (cl.fullSha ? ' data-dl-ref="' + attr(cl.fullSha) + '"' : '') + '>' +
      esc(t('drawer.batch', { n: files.length })) + '</button></div>';
    openDrawer('CL-' + cl.number, html);
  }

  function diffHtml(text) {
    if (!text) return '<p class="muted">' + esc(t('drawer.diffEmpty')) + '</p>';
    var lines = text.split('\n').slice(0, 6000).map(function (line) {
      var c = line.charAt(0);
      var cls = c === '+' ? ' add' : (c === '-' ? ' del' : (line.indexOf('@@') === 0 ? ' hunk' : ''));
      return '<span class="diff-line' + cls + '">' + esc(line) + '</span>';
    });
    return '<pre class="diff">' + lines.join('\n') + '</pre>';
  }

  function openDiff(sha) {
    if (!sha) { toast(t('toast.needSha')); return; }
    var short = String(sha).slice(0, 7);
    var title = t('drawer.diffTitle') + ' · ' + short;
    openDrawer(title, '<p class="muted">' + esc(t('drawer.loading')) + '</p>');
    if (!NATIVE) {
      openDrawer(title, '<p class="muted">' + esc(t('drawer.diffEmpty')) + '</p>');
      return;
    }
    NATIVE.diff(sha).then(function (res) {
      var html = diffHtml((res && res.diff) || '') +
        (res && res.truncated ? '<p class="muted">' + esc(t('drawer.diffTruncated')) + '</p>' : '');
      openDrawer(title, html);
    }).catch(function (err) {
      openDrawer(title, '<p class="test-result is-error">' + esc((err && err.message) || err) + '</p>');
    });
  }

  /* ---------------- 进度弹框 ---------------- */

  var progressTimer = null;
  var focusRefreshTimer = null;

  function setProgress(pct, text) {
    var bar = $('#progressBar');
    if (bar) bar.style.width = Math.max(2, Math.min(100, pct)) + '%';
    if (text && $('#progressText')) $('#progressText').textContent = text;
  }

  function showProgress(title, text) {
    var modal = $('#progressModal');
    if (!modal) return;
    $('#progressTitle').textContent = title || t('progress.title');
    setProgress(6, text || t('progress.preparing'));
    modal.hidden = false;
    if (progressTimer) clearInterval(progressTimer);
    var step = 6;
    progressTimer = setInterval(function () {
      step = Math.min(90, step + Math.max(1, Math.round((90 - step) / 8)));
      setProgress(step);
    }, 260);
  }

  function hideProgress() {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
    var modal = $('#progressModal');
    if (modal) modal.hidden = true;
  }

  function deleteRemoteFile(path) {
    if (NATIVE) {
      /* 删除也要走变更列表：加入一个待提交任务，填说明后再一起提交。 */
      confirmDialog({
        title: t('delete.stageTitle'),
        body: t('delete.stageBody', { path: path }),
        confirmText: t('delete.stageConfirm'),
        onConfirm: function () { stageDelete(path); }
      });
      return;
    }
    confirmDialog({
      title: t('delete.title'),
      body: t('delete.body', { branch: MOCK.workspace.branch, path: path }),
      confirmText: t('delete.confirm'),
      onConfirm: function () {
        MOCK.files = MOCK.files.filter(function (f) { return f.path !== path; });
        toast(t('toast.deleted', { path: path }));
        renderTree();
      }
    });
  }

  /* 获取最新版（docs/09 §5）：本地有改动时后端 409 拦截，前端提示先还原。 */
  function getLatestVersion(path) {
    if (!NATIVE) {
      toast(t('toast.latestDone'));
      return;
    }
    NATIVE.latestFile(path).then(function (r) {
      return refreshWorkspace().then(function () {
        toast(t('toast.latestDone', { path: (r && r.repoPath) || path }));
      });
    }).catch(function (err) {
      if (err && err.status === 409 && err.code === 'local_changed') toast(t('toast.localChanged'));
      else toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
    });
  }

  /* 直接从右键菜单上传对应的本地文件（网盘/本地共用）：加入待提交并跳到新建页。 */
  function uploadLocalFile(path) {
    if (!NATIVE) {
      toast(t('toast.uploadLocalMissing', { path: path }));
      return;
    }
    var l = localByPath(path);
    var abs = (l && l.landedPath) || (MOCK.workspace.localRoot
      ? MOCK.workspace.localRoot.replace(/[\\/]+$/, '') + '\\' + path.replace(/\//g, '\\')
      : '');
    if (!abs) {
      toast(t('toast.uploadLocalMissing', { path: path }));
      return;
    }
    NATIVE.statFiles([abs]).then(function (r) {
      var info = r && r.files && r.files[0];
      if (!info || !info.exists) {
        toast(t('toast.uploadLocalMissing', { path: path }));
        return;
      }
      state.staged = state.staged.filter(function (f) { return f.path !== path; });
      addStaged([{ path: path, action: 'modify', sourcePath: info.path || abs, size: info.size, data: null }]);
      state.stagedDesc = '';
      if ($('#descInput')) $('#descInput').value = '';
      if ($('#descCounter')) $('#descCounter').textContent = '0 / 200';
      renderStaged();
      go('new');
      toast(t('toast.uploadLocalAdded', { path: path }));
    }).catch(function (err) {
      toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
    });
  }

  function stageDelete(path) {
    state.staged = state.staged.filter(function (f) { return f.path !== path; });
    state.staged.push({ path: path, action: 'delete', sourcePath: '', size: 0, data: null });
    state.stagedDesc = '';
    var desc = $('#descInput');
    if (desc) desc.value = '';
    if ($('#descCounter')) $('#descCounter').textContent = '0 / 200';
    renderStaged();
    go('new');
    toast(t('toast.deleteStaged', { path: path }));
  }

  /* ---------------- 标签 ---------------- */

  function renderLabels() {
    $('#labelBody').innerHTML = MOCK.labels.map(function (l) {
      return '<tr><td><span class="badge badge-add">' + esc(l.name) + '</span></td>' +
        '<td class="ver">CL-' + l.cl + '</td>' +
        '<td class="cell-path">' + esc(l.pointer) + ' <span class="muted mono">' + esc(l.sha) + '</span></td>' +
        '<td class="num">' + l.filesCount + '</td>' +
        '<td class="muted">' + esc(l.creator) + '</td>' +
        '<td class="muted nowrap">' + esc(l.time) + '</td>' +
        '<td><button class="link-btn" data-label="' + attr(l.name) + '">' + esc(t('labels.downloadBase')) + '</button>' +
        ' <button class="link-btn" data-copy="' + attr(l.sha) + '">' + esc(t('labels.copySha')) + '</button></td></tr>';
    }).join('');
  }

  /* ---------------- 设置 ---------------- */

  function setAuthType(type) {
    state.authType = type;
    $$('input[name="authType"]').forEach(function (r) { r.checked = r.value === type; });
    $('#fieldPassWrap').hidden = type !== 'basic';
    $('#fieldTokenWrap').hidden = type !== 'token';
  }

  function testConnection() {
    var raw = ($('#giteaUrl').value || '').trim();
    var url = cleanUrl(raw);
    var res = $('#testResult');
    state.testResultDirty = true;
    clearTimeout(testConnection.timer);
    if (!looksLikeUrl(url)) {
      res.className = 'test-result is-error';
      res.textContent = t('set.testBadUrl');
      return;
    }
    if (NATIVE) {
      var authType = state.authType;
      var user = ($('#authUser').value || '').trim();
      var secret = authType === 'token' ? ($('#authToken').value || '').trim() : $('#authPass').value;
      res.className = 'test-result';
      res.textContent = t('set.testing');
      NATIVE.testGitea(url, user, secret, authType).then(function (r) {
        if (r && r.ok) {
          res.className = 'test-result is-ok';
          res.textContent = t('set.testOk', { version: r.version || MOCK.instance.version });
          applyConnectionFromTest(r);
          // 密码只用于本次连接测试，成功后立刻从输入框清除，不留在页面上。
          if (authType === 'basic' && $('#authPass')) $('#authPass').value = '';
          refreshRepos(false);
        } else {
          res.className = 'test-result is-error';
          res.textContent = t('set.testFail', { msg: (r && (r.error || r.status)) || 'HTTP' });
        }
      }).catch(function (err) {
        res.className = 'test-result is-error';
        res.textContent = t('set.testFail', { msg: (err && err.message) || err });
      });
      return;
    }
    res.className = 'test-result';
    res.textContent = t('set.testing');
    testConnection.timer = window.setTimeout(function () {
      res.className = 'test-result is-ok';
      res.textContent = t('set.testOk', { version: MOCK.instance.version });
    }, 700);
  }

  function renderSelfcheck() {
    var sc = state.selfcheck || MOCK.selfcheck || { driver: { ok: false }, agent: { ok: false } };
    var rows = [
      { name: t('set.checkDriver'), ok: !!(sc.driver && sc.driver.ok), val: (sc.driver && sc.driver.name) || t(sc.driver && sc.driver.ok ? 'set.checkOk' : 'set.checkFail') },
      { name: t('set.checkAgent'), ok: !!(sc.agent && sc.agent.ok), val: t(sc.agent && sc.agent.ok ? 'set.checkOk' : 'set.checkFail') }
    ];
    $('#selfCheckRows').innerHTML = rows.map(function (r) {
      return '<div class="check-row"><span class="check-name">' + esc(r.name) + '</span>' +
        '<span class="check-val"><span class="dot-status ' + (r.ok ? 'ok' : 'gray') + '"></span>' +
        '<span>' + esc(r.val) + '</span></span></div>';
    }).join('');
    var btn = $('#selfCheckRun');
    if (btn) btn.disabled = false;
  }

  function runSelfcheck() {
    var btn = $('#selfCheckRun');
    if (btn) { btn.disabled = true; btn.textContent = t('set.checking'); }
    if (NATIVE) {
      NATIVE.selfcheck().then(function (sc) {
        if (btn) btn.textContent = t('set.checkRun');
        if (sc) state.selfcheck = sc;
        renderSelfcheck();
        toast(t(state.selfcheck && state.selfcheck.ok ? 'set.checkOk' : 'set.checkFail'));
      }).catch(function (err) {
        if (btn) { btn.disabled = false; btn.textContent = t('set.checkRun'); }
        toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
      });
      return;
    }
    window.setTimeout(function () {
      if (btn) btn.textContent = t('set.checkRun');
      state.selfcheck = {
        driver: { name: 'Chrome 131.0', ok: true },
        agent: { ok: true },
        checkedAt: nowStamp()
      };
      renderSelfcheck();
      toast(t('set.checkOk'));
    }, 600);
  }

  /* ---------------- 报错日志 ---------------- */

  var errorSeenAt = {};

  /* 前端运行时错误写进本地 errors.jsonl；同一错误 5 秒内只记一次，避免刷屏。 */
  function reportClientError(source, message, detail) {
    if (!NATIVE || !NATIVE.logClient) return;
    var text = String(message || '').slice(0, 2000);
    var key = source + '|' + text;
    var now = Date.now();
    if (errorSeenAt[key] && now - errorSeenAt[key] < 5000) return;
    errorSeenAt[key] = now;
    try {
      NATIVE.logClient({
        level: 'error',
        source: source,
        message: text,
        detail: detail ? String(detail).slice(0, 8000) : null
      });
    } catch (e) { /* 记录失败不影响主流程 */ }
  }

  function renderLogs() {
    var body = $('#logBody');
    if (!body) return;
    if (!NATIVE) {
      body.innerHTML = '';
      $('#logEmpty').hidden = false;
      return;
    }
    NATIVE.logs(200).then(function (res) {
      var entries = (res && res.entries) || [];
      body.innerHTML = entries.map(function (e) {
        var bad = (e.level || '').toLowerCase() !== 'warn';
        var detail = e.detail
          ? '<details><summary>' + esc(t('logs.detail')) + '</summary><pre class="log-detail">' + esc(e.detail) + '</pre></details>'
          : '';
        return '<tr><td class="mono">' + esc(e.time || '') + '</td>' +
          '<td><span class="badge ' + (bad ? 'badge-conflict' : 'badge-staged') + '">' + esc(e.level || 'error') + '</span></td>' +
          '<td>' + esc(e.source || '') + '</td>' +
          '<td class="log-msg">' + esc(e.message || '') + detail + '</td></tr>';
      }).join('');
      $('#logEmpty').hidden = entries.length > 0;
    }).catch(function (err) {
      body.innerHTML = '<tr><td colspan="4" class="muted">' + esc((err && err.message) || err) + '</td></tr>';
      $('#logEmpty').hidden = true;
    });
  }

  /* ---------------- 渲染总入口 ---------------- */

  function renderAll() {
    if (!state.authed) return;
    applyI18n();
    if (NATIVE) applyNativeConnection(null);
    renderWorkspace();
    renderPending();
    updatePendingSubmitState();
    renderStaged();
    renderPresets();
    renderHistory();
    renderDownloads();
    renderLabels();
    if (state.route === 'logs') renderLogs();
    renderSelfcheck();
    setAuthType(state.authType);
  }

  /* ---------------- 事件绑定 ---------------- */

  function bind() {
    $('#loginForm').addEventListener('submit', onLoginSubmit);

    ['#loginLang', '#langSelect'].forEach(function (sel) {
      $(sel).addEventListener('change', function (e) {
        applyLocale(e.target.value, { announce: true });
      });
    });

    $('#userBtn').addEventListener('click', onLogout);

    document.addEventListener('click', function (e) {
      var nav = e.target.closest('[data-nav]');
      if (nav) { go(nav.getAttribute('data-nav')); return; }
      if (e.target.closest('#scrim')) { closeDrawer(); }
    });

    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        if (!state.authed) return;
        go('workspace');
        if (state.wsTab !== 'remote') { state.wsTab = 'remote'; state.wsFilter = 'all'; renderTree(); }
        var box = $('#searchInput');
        box.focus();
        box.select();
        return;
      }
      if (e.key === 'Escape') {
        if (!$('#ctxMenu').hidden) { closeCtx(); return; }
        if (!$('#confirmModal').hidden) closeModal();
        else if (!$('#detailDrawer').hidden) closeDrawer();
        return;
      }
      var row = e.target.closest('.tree-row[data-dir], .tree-row[data-path]');
      if (row && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        row.click();
      }
      var side = e.target.closest('.side-item[data-cl]');
      if (side && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); side.click(); }
    });

    $('#modalCancel').addEventListener('click', closeModal);
    $('#modalConfirm').addEventListener('click', function () {
      var cb = state.confirm && state.confirm.onConfirm;
      closeModal();
      if (cb) cb();
    });

    $('#drawerClose').addEventListener('click', closeDrawer);

    /* 工作区 */
    $('#wsTree').addEventListener('click', function (e) {
      var dir = e.target.closest('[data-dir]');
      if (dir) { toggleDir(dir.getAttribute('data-dir')); return; }
      var row = e.target.closest('[data-path]');
      if (row) openVersions(row.getAttribute('data-path'));
    });

    function ctxAt(node, x, y) {
      var dir = node.closest('[data-dir]');
      if (dir) { openDirCtx(dir.getAttribute('data-dir'), isOpen(dir.getAttribute('data-dir')), x, y); return true; }
      var row = node.closest('[data-path]');
      if (row) { openCtx(row.getAttribute('data-path'), x, y); return true; }
      return false;
    }

    $('#wsTree').addEventListener('contextmenu', function (e) {
      e.preventDefault();
      if (!ctxAt(e.target, e.clientX, e.clientY)) closeCtx();
    });

    $('#wsTree').addEventListener('keydown', function (e) {
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
      var row = e.target.closest('[data-dir], [data-path]');
      if (!row) return;
      e.preventDefault();
      var r = row.getBoundingClientRect();
      if (!ctxAt(row, r.left + 24, r.bottom)) closeCtx();
    });

    $('#appShell').addEventListener('contextmenu', function (e) {
      if (e.defaultPrevented) return;
      if (e.target.closest('#ctxMenu')) return;
      e.preventDefault();
      closeCtx();
    });

    $('#ctxMenu').addEventListener('click', function (e) {
      var dir = e.target.closest('[data-ctx-dir]');
      if (dir) { toggleDir(dir.getAttribute('data-ctx-dir')); closeCtx(); return; }
      var btn = e.target.closest('[data-ctx-act]');
      if (!btn) return;
      var kind = btn.getAttribute('data-ctx-act');
      var path = btn.getAttribute('data-path');
      closeCtx();
      if (kind === 'download') {
        queueDownload(path, maxRevOf(path));
        if (state.wsTab === 'local') renderTree();
        toast(t('toast.queued'));
      } else if (kind === 'open') {
        if (NATIVE) {
          NATIVE.openPath(path).catch(function (err) {
            if (err && err.status === 404) toast(t('toast.noRootFolder'));
            else toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
          });
        } else {
          toast(t('menu.open') + ' · ' + (MOCK.workspace.localRoot + '\\' + path.replace(/\//g, '\\')));
        }
      } else if (kind === 'ro') {
        var l = localByPath(path);
        if (l && l.exists) {
          if (NATIVE) {
            var wantReadOnly = !l.readOnly;
            NATIVE.setReadonly(path, wantReadOnly).then(refreshLocalsNative).then(function () {
              toast(t(wantReadOnly ? 'loc.relock' : 'loc.unlock'));
            }).catch(function (err) {
              toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
            });
          } else {
            l.readOnly = !l.readOnly;
            /* 演示模式同步切换状态：可写即已检出，只读回已同步。 */
            l.state = l.readOnly ? 'synced' : 'modified';
            toast(t(l.readOnly ? 'loc.relock' : 'loc.unlock'));
            renderTree();
          }
        }
      } else if (kind === 'latest') {
        getLatestVersion(path);
      } else if (kind === 'upload-local') {
        uploadLocalFile(path);
      } else if (kind === 'delete') {
        deleteRemoteFile(path);
      } else {
        openVersions(path);
      }
    });

    document.addEventListener('click', function (e) {
      if (!e.target.closest('#ctxMenu')) closeCtx();
    });
    window.addEventListener('resize', closeCtx);
    window.addEventListener('scroll', closeCtx, true);
    $('#wsTabs').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-ws-tab]');
      if (!btn) return;
      var tab = btn.getAttribute('data-ws-tab');
      if (tab === state.wsTab) return;
      state.wsTab = tab;
      state.wsFilter = 'all';
      renderTree();
    });
    $('#wsExpandAll').addEventListener('click', function () {
      allDirPaths().forEach(function (p) { state.expanded[p] = true; });
      renderTree();
    });
    $('#wsCollapseAll').addEventListener('click', function () {
      state.expanded = {};
      renderTree();
    });
    $('#wsFilter').addEventListener('change', function (e) {
      state.wsFilter = e.target.value;
      renderTree();
    });
    $('#wsEmptyReset').addEventListener('click', function () {
      state.wsFilter = 'all';
      renderTree();
    });
    $('#wsSyncBtn').addEventListener('click', doSync);
    if ($('#wsRefresh')) $('#wsRefresh').addEventListener('click', function () {
      refreshWorkspace().then(function () { toast(t('toast.refreshed')); });
    });
    $('#syncNowBtn').addEventListener('click', doSync);
    $('#wsPicker').addEventListener('click', function () { toast(t('toast.wsPicker')); });

    /* 待提交 */
    $('#pendingList').addEventListener('click', function (e) {
      var item = e.target.closest('[data-cl]');
      if (!item) return;
      state.activeCl = Number(item.getAttribute('data-cl'));
      renderPending();
      updatePendingSubmitState();
    });
    $('#pendingDesc').addEventListener('input', function () {
      var cl = activeCl();
      if (cl) cl.description = $('#pendingDesc').value;
      updatePendingSubmitState();
    });
    $('#pendingSubmitBtn').addEventListener('click', submitActive);
    $('#pendingShelveBtn').addEventListener('click', function () {
      var cl = activeCl();
      if (!cl) return;
      if (NATIVE) {
        NATIVE.shelveChangelist(cl.number).then(function () {
          toast(t('toast.shelved', { cl: cl.number }));
          return refreshNativeData();
        }).catch(function (err) {
          toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
        });
        return;
      }
      cl.status = 'shelved';
      toast(t('toast.shelved', { cl: cl.number }));
      renderPending();
    });
    $('#pendingAbandonBtn').addEventListener('click', function () {
      var cl = activeCl();
      if (!cl) return;
      confirmDialog({
        title: t('pending.abandonTitle'),
        body: t('pending.abandonBody', { cl: cl.number, n: cl.files.length }),
        confirmText: t('pending.abandon'),
        onConfirm: function () {
          if (NATIVE) {
            NATIVE.deleteChangelist(cl.number).then(function () {
              state.activeCl = 0;
              toast(t('toast.abandoned', { cl: cl.number }));
              return refreshNativeData();
            }).catch(function (err) {
              toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
            });
            return;
          }
          MOCK.changelists = MOCK.changelists.filter(function (x) { return x.number !== cl.number; });
          state.activeCl = MOCK.changelists.length ? MOCK.changelists[0].number : 0;
          toast(t('toast.abandoned', { cl: cl.number }));
          renderPending();
          updatePendingSubmitState();
        }
      });
    });
    $('#pendingNewBtn').addEventListener('click', function () { go('new'); });

    $('#logRefresh').addEventListener('click', function () { renderLogs(); });

    $('#logClear').addEventListener('click', function () {
      function clearNow() {
        if (NATIVE && NATIVE.clearLogs) {
          NATIVE.clearLogs().then(function () {
            renderLogs();
            toast(t('logs.cleared'));
          }).catch(function (err) {
            toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
          });
        } else {
          renderLogs();
        }
      }
      confirmDialog({
        title: t('logs.clearTitle'),
        body: t('logs.clearConfirm'),
        confirmText: t('logs.clear'),
        onConfirm: clearNow
      });
    });
    $('#pendingFiles').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-remove]');
      if (!btn) return;
      var cl = activeCl();
      if (!cl) return;
      var path = btn.getAttribute('data-remove');
      if (NATIVE) {
        NATIVE.removeChangelistFile(cl.number, path).then(function () {
          /* 先本地更新，再只刷新变更列表；整页 refreshNativeData 会顺带拉历史（数秒），删除显得很慢。 */
          cl.files = (cl.files || []).filter(function (f) { return f.path !== path; });
          cl.filesCount = cl.files.length;
          toast(t('toast.removed', { path: path }));
          renderPending();
          renderStaged();
          updatePendingSubmitState();
          return refreshChangelistsNative();
        }).catch(function (err) {
          toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
        });
        return;
      }
      cl.files = cl.files.filter(function (f) { return f.path !== path; });
      cl.filesCount = cl.files.length;
      toast(t('toast.removed', { path: path }));
      renderPending();
      updatePendingSubmitState();
    });

    /* 上传：只允许通过原生「选择文件」导入，不再接受拖入。 */
    $('#dropzone').addEventListener('click', function (e) {
      /* 桌面壳：用原生文件选择框拿真实路径；浏览器里保留 input[type=file] 的行为。 */
      if (!hostBridge()) return;
      e.preventDefault();
      pickNativeFiles(hostBridge());
    });
    $('#fileInput').addEventListener('change', function (e) {
      handleFiles(e.target.files);
      e.target.value = '';
    });
    $('#demoFilesBtn').addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      addStaged(MOCK.demoFiles);
      toast(t('toast.demoLoaded', { n: MOCK.demoFiles.length }));
    });
    $('#descInput').addEventListener('input', function (e) {
      state.stagedDesc = e.target.value;
      $('#descCounter').textContent = e.target.value.length + ' / 200';
      $('#createBtn').disabled = !(state.staged.length && descOk(e.target.value)) || stagedOverLimit() || rootFileStaged();
      renderPreCheck();
      renderPreview();
    });
    $('#stagedBody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-unstage]');
      if (!btn) return;
      state.staged.splice(Number(btn.getAttribute('data-unstage')), 1);
      renderStaged();
    });
    $('#clearStagedBtn').addEventListener('click', function () {
      state.staged = [];
      renderStaged();
      toast(t('toast.cleared'));
    });
    $('#presetChips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-preset]');
      if (!chip) return;
      $('#descInput').value = t(chip.getAttribute('data-preset'));
      state.stagedDesc = $('#descInput').value;
      $('#descCounter').textContent = state.stagedDesc.length + ' / 200';
      $('#createBtn').disabled = !(state.staged.length && descOk(state.stagedDesc)) || stagedOverLimit() || rootFileStaged();
      renderPreCheck();
      renderPreview();
    });
    $('#createBtn').addEventListener('click', createFromStaged);

    /* 历史 */
    $('#historySearch').addEventListener('input', function (e) {
      state.historyQuery = e.target.value;
      renderHistory();
    });
    $('#historySearch').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') renderHistory();
    });
    $('#historyFilter').addEventListener('change', function (e) {
      state.historyAuthor = e.target.value;
      renderHistory();
    });
    $('#historyResetBtn').addEventListener('click', function () {
      state.historyQuery = '';
      state.historyAuthor = 'all';
      $('#historySearch').value = '';
      renderHistory();
    });
    $('#historyEmptyReset').addEventListener('click', function () {
      state.historyQuery = '';
      state.historyAuthor = 'all';
      $('#historySearch').value = '';
      renderHistory();
    });
    $('#historyBody').addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-cl]');
      if (!tr) return;
      var number = Number(tr.getAttribute('data-cl'));
      var cl = MOCK.history.filter(function (h) { return h.number === number; })[0];
      if (cl) openChange(cl);
    });

    /* 抽屉内的动作 */
    $('#drawerBody').addEventListener('click', function (e) {
      var diffBtn = e.target.closest('[data-diff-sha]');
      if (diffBtn) { openDiff(diffBtn.getAttribute('data-diff-sha')); return; }
      var vd = e.target.closest('[data-ver-download]');
      if (vd) {
        var path = vd.getAttribute('data-ver-download');
        var ref = vd.getAttribute('data-ver-ref') || '';
        queueDownload(path, maxRevOf(path), (fileByPath(path) || {}).localPath, ref);
        closeDrawer();
        go('downloads');
        toast(t('toast.queued'));
        return;
      }
      var batch = e.target.closest('[data-batch]');
      if (batch) {
        var batchPath = batch.getAttribute('data-batch');
        fetchVersions(batchPath).then(function (list) {
          list.forEach(function (v) {
            state.downloads.unshift(newJob(batchPath, v.rev, (fileByPath(batchPath) || {}).localPath, v.fullSha));
          });
          renderDownloads();
          tickDownloads();
        });
        closeDrawer();
        go('downloads');
        return;
      }
      var dlcl = e.target.closest('[data-dl-cl]');
      if (dlcl) {
        var number = Number(dlcl.getAttribute('data-dl-cl'));
        var clRef = dlcl.getAttribute('data-dl-ref') || '';
        var cl = MOCK.history.filter(function (h) { return h.number === number; })[0];
        if (cl) {
          cl.files.forEach(function (f) { state.downloads.unshift(newJob(f.path, f.rev, f.sourcePath, clRef)); });
          renderDownloads();
          tickDownloads();
        }
        closeDrawer();
        go('downloads');
        return;
      }
    });

    /* 下载 */
    $('#downloadBody').addEventListener('click', function (e) {
      var copy = e.target.closest('[data-copy]');
      if (copy) { copyText(copy.getAttribute('data-copy')); return; }
      var open = e.target.closest('[data-open]');
      if (open) {
        var openTarget = open.getAttribute('data-open');
        if (NATIVE) {
          NATIVE.openPath(openTarget).catch(function (err) {
            toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
          });
        } else {
          toast(t('dl.open') + ' · ' + openTarget);
        }
        return;
      }
      var retry = e.target.closest('[data-retry]');
      if (retry) {
        var id = retry.getAttribute('data-retry');
        state.downloads.forEach(function (d) {
          if (d.id === id) { d.status = 'running'; d.progress = 0; d.error = null; }
        });
        renderDownloads();
        tickDownloads();
        return;
      }
    });
    $('#policySelect').addEventListener('change', function (e) { state.policy = e.target.value; });
    $('#retryAllBtn').addEventListener('click', function () {
      var n = 0;
      state.downloads.forEach(function (d) {
        if (d.status === 'failed') { d.status = 'running'; d.progress = 0; d.error = null; n++; }
      });
      renderDownloads();
      tickDownloads();
      if (n) toast(t('toast.retryQueued', { n: n }));
    });
    $('#clearDoneBtn').addEventListener('click', function () {
      var before = state.downloads.length;
      state.downloads = state.downloads.filter(function (d) { return d.status !== 'done'; });
      var n = before - state.downloads.length;
      renderDownloads();
      if (n) toast(t('toast.cleaned', { n: n }));
    });

    /* 标签 */
    $('#labelBody').addEventListener('click', function (e) {
      var copy = e.target.closest('[data-copy]');
      if (copy) { copyText(copy.getAttribute('data-copy')); return; }
      var dl = e.target.closest('[data-label]');
      if (dl) {
        var name = dl.getAttribute('data-label');
        confirmDialog({
          title: t('labels.tagTitle'),
          body: t('labels.tagBody', { name: name }),
          confirmText: t('labels.tagStart'),
          onConfirm: function () {
            if (NATIVE) {
              toast(t('labels.tagTitle') + ' · ' + name);
              NATIVE.downloadTag(name).then(function (res) {
                toast(t('toast.tagDone', {
                  name: name, landed: res.landed, skipped: res.skipped, failed: res.failed
                }));
                if (res.errors && res.errors.length) toast(res.errors[0]);
                return Promise.all([refreshLocalsNative(), refreshNativeData()]);
              }).catch(function (err) {
                toast(t('toast.tagFail', { msg: (err && err.message) || err }));
              });
              return;
            }
            state.downloads.unshift(newJob('pages/index.html', 9, null));
            renderDownloads();
            tickDownloads();
            go('downloads');
            toast(t('labels.downloadBase') + ' · ' + name);
          }
        });
      }
    });
    $('#newLabelBtn').addEventListener('click', function () {
      if (NATIVE) { toast(t('toast.tagUnsupported', { name: 'v1.4.1' })); return; }
      toast(t('toast.labelCreated', { name: 'v1.4.1' }));
    });

    /* 设置 */
    $$('input[name="authType"]').forEach(function (r) {
      r.addEventListener('change', function () { setAuthType(r.value); });
    });
    $('#testBtn').addEventListener('click', testConnection);
    if ($('#rootPickBtn')) $('#rootPickBtn').addEventListener('click', pickRootFolder);
    $('#selfCheckRun').addEventListener('click', runSelfcheck);
    $('#saveBtn').addEventListener('click', function () {
      var raw = ($('#giteaUrl').value || '').trim();
      var url = cleanUrl(raw);
      if (looksLikeUrl(url)) {
        $('#giteaUrl').value = url;
        state.url = url;
        safeSet(PREFIX + 'url', url);
      }
      var root = ($('#localRoot').value || '').trim() || MOCK.workspace.defaultRoot || '';
      if (!root) { toast(t('toast.needRoot')); return; }
      $('#localRoot').value = root;
      if (NATIVE) {
        var repo = ($('#repoSelect') && $('#repoSelect').value) || MOCK.workspace.repo;
        var branch = selectedRepoBranch();
        NATIVE.saveSettings({ root: root, repo: repo, branch: branch }).then(function (res) {
          MOCK.workspace.localRoot = String(res.workspace.root).replace(/[\\/]+$/, '');
          MOCK.workspace.repo = res.workspace.repo;
          MOCK.workspace.branch = res.workspace.branch;
          if (res.selfcheck) state.selfcheck = res.selfcheck;
          renderAll();
          toast(t('toast.saved'));
          refreshNativeData();
        }).catch(function (err) {
          toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
        });
        return;
      }
      MOCK.workspace.localRoot = root;
      toast(t('toast.saved'));
    });
    $('#revokeBtn').addEventListener('click', function () {
      confirmDialog({
        title: t('modal.revokeTitle'),
        body: t('modal.revokeBody'),
        confirmText: t('set.revoke'),
        onConfirm: function () {
          $('#authPass').value = '';
          $('#authToken').value = '';
          if (NATIVE) NATIVE.disconnect().catch(function () { /* 已断开也视为成功 */ });
          toast(t('toast.revoked'));
        }
      });
    });

    /* 搜索只过滤网盘文件区（* 与 % 作为通配符），Ctrl+F 聚焦。 */
    var searchBox = $('#searchInput');
    if (searchBox) {
      searchBox.addEventListener('input', function (e) {
        state.wsQuery = e.target.value || '';
        if (state.wsTab !== 'remote') { state.wsTab = 'remote'; state.wsFilter = 'all'; }
        renderTree();
      });
      searchBox.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          e.target.value = '';
          state.wsQuery = '';
          renderTree();
        }
      });
    }

    window.addEventListener('hashchange', function () {
      if (!state.authed) return;
      applyRoute(routeFromHash());
    });
  }

  function doSync() {
    toast(t('topbar.syncing'));
    if (NATIVE) {
      refreshNativeData().then(function () {
        toast(t('toast.synced', { cl: MOCK.workspace.syncedCl }));
        renderStats();
      });
      return;
    }
    window.setTimeout(function () {
      var ws = MOCK.workspace;
      ws.behind = 0;
      toast(t('toast.synced', { cl: ws.syncedCl }));
      renderStats();
    }, 700);
  }

  /* ---------------- 启动 ---------------- */

  function init() {
    if (NATIVE) {
      /* 桌面模式：下载队列与本地文件都来自真实状态，不用示例数据。 */
      state.downloads = [];
      state.selfcheck = null;
    } else {
      state.downloads = MOCK.downloads.map(function (d) { return Object.assign({}, d); });
      state.selfcheck = MOCK.selfcheck ? JSON.parse(JSON.stringify(MOCK.selfcheck)) : null;
    }
    var savedLocale = safeGet(I.storageKey);
    if (savedLocale && I.dict[savedLocale]) state.locale = savedLocale;
    document.documentElement.lang = state.locale;

    bind();
    initLoginForm();
    /* 前端异常也写进「报错日志」，方便用户复现后直接查看。 */
    window.addEventListener('error', function (e) {
      reportClientError('web', (e && e.message) || 'script error', e && e.error && e.error.stack);
    });
    window.addEventListener('unhandledrejection', function (e) {
      var reason = e && e.reason;
      reportClientError('web', (reason && (reason.message || reason)) || 'unhandled rejection', reason && reason.stack);
    });
    if (!NATIVE && $('#localRoot')) $('#localRoot').value = MOCK.workspace.localRoot || '';
    applyLocale(state.locale);
    $('#loginUrl').focus();

    if (NATIVE) {
      NATIVE.bootstrap().then(applyNativeBootstrap).catch(function (err) {
        toast(t('toast.nativeFail', { msg: (err && err.message) || err }));
      });
      /* 切回窗口自动刷新本地文件状态，不必重启软件。 */
      window.addEventListener('focus', function () {
        if (!state.authed) return;
        clearTimeout(focusRefreshTimer);
        focusRefreshTimer = setTimeout(function () {
          focusRefreshTimer = null;
          refreshWorkspace();
        }, 1200);
      });
      /* 桌面模式不接受示例文件：内容必须来自真实选择。 */
      if ($('#demoFilesBtn')) $('#demoFilesBtn').hidden = true;
      /* 桌面模式的数据来自本地代理，不再标注「示例数据」。 */
      if ($('#demoTag')) $('#demoTag').hidden = true;
      /* 测试版没有实现凭证加密/系统密钥库，隐藏原型里的安全承诺。 */
      if ($('#securityCard')) $('#securityCard').hidden = true;
      /* 说明卡改为描述测试版的真实行为（保留 data-i18n，切换语言仍然生效）。 */
      if ($('#tipNote')) {
        $('#tipNote').setAttribute('data-i18n', 'set.tipNative');
        applyLocale(state.locale);
      }
      /* 登录页提示：桌面模式会真实校验账号与地址。 */
      if ($('#loginHint')) {
        $('#loginHint').setAttribute('data-i18n', 'login.hintNative');
        applyLocale(state.locale);
      }
    }

    var anyRunning = state.downloads.some(function (d) { return d.status === 'running'; });
    if (anyRunning) tickDownloads();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
