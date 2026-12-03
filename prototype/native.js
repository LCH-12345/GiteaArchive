/* Depot Desk · 本地代理适配层
 * 仅在桌面壳（WebView2 内由 DepotDesk.Server 注入 window.DEPOT_DESK）时生效；
 * 用 file:// 直接打开原型时不存在 window.DEPOT_DESK，本文件不做任何事。
 */
(function () {
  'use strict';

  var cfg = window.DEPOT_DESK;
  if (!cfg || !cfg.token) return;

  var base = cfg.base || '';

  function api(path, options) {
    var opts = options || {};
    var headers = Object.assign({ 'X-Depot-Token': cfg.token }, opts.headers || {});
    var init = { method: opts.method || 'GET', headers: headers, cache: 'no-store' };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return fetch(base + path, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        if (text) {
          try { data = JSON.parse(text); } catch (e) { data = null; }
        }
        if (!res.ok) {
          var err = new Error((data && (data.message || data.error)) || res.statusText || ('HTTP ' + res.status));
          err.status = res.status;
          err.code = data && data.error;
          err.field = data && data.field;
          throw err;
        }
        if (data && data.ok === false) {
          var soft = new Error(data.message || data.error || 'request failed');
          soft.status = res.status;
          soft.code = data.error;
          soft.field = data.field;
          throw soft;
        }
        return data;
      });
    });
  }

  var native = {
    config: cfg,

    api: api,

    health: function () {
      return api('/api/health');
    },

    bootstrap: function () {
      return api('/api/bootstrap');
    },

    saveSettings: function (settings) {
      return api('/api/settings', { method: 'PUT', body: settings });
    },

    /* rev 只为对齐原型签名；ref 可指定提交 sha / 标签，空则用工作区分支。 */
    download: function (path, rev, policy, localPath, ref) {
      return api('/api/download', {
        method: 'POST',
        body: { path: path, rev: rev, policy: policy, localPath: localPath, ref: ref || '' }
      });
    },

    locals: function () {
      return api('/api/files/locals');
    },

    /* 获取最新版（docs/09 §5）：远端 HEAD 覆盖本地，本地有改动时 409 local_changed。 */
    latestFile: function (path) {
      return api('/api/files/latest', { method: 'POST', body: { path: path } });
    },

    setReadonly: function (path, readOnly) {
      return api('/api/files/readonly', { method: 'POST', body: { path: path, readOnly: !!readOnly } });
    },

    openPath: function (path) {
      return api('/api/open', { method: 'POST', body: { path: path } });
    },

    testGitea: function (url, user, secret, authType) {
      return api('/api/gitea/test', {
        method: 'POST',
        body: { url: url, user: user, secret: secret, authType: authType }
      });
    },

    /* 登录页回填：地址与账号存 state.json（不含密码）。 */
    loginHint: function () {
      return api('/api/login-hint');
    },

    saveLoginHint: function (url, user) {
      return api('/api/login-hint', { method: 'POST', body: { url: url, user: user } });
    },

    disconnect: function () {
      return api('/api/gitea/disconnect', { method: 'POST', body: {} });
    },

    selfcheck: function () {
      return api('/api/selfcheck', { method: 'POST', body: {} });
    },

    /* ---- 变更列表（上传暂存 / 待提交） ---- */

    changelists: function () {
      return api('/api/changelists');
    },

    createChangelist: function (payload) {
      return api('/api/changelists', { method: 'POST', body: payload });
    },

    updateChangelist: function (number, description) {
      return api('/api/changelists/' + number, { method: 'PUT', body: { description: description } });
    },

    deleteChangelist: function (number) {
      return api('/api/changelists/' + number, { method: 'DELETE' });
    },

    removeChangelistFile: function (number, path) {
      return api('/api/changelists/' + number + '/remove-file', { method: 'POST', body: { path: path } });
    },

    submitChangelist: function (number) {
      return api('/api/changelists/' + number + '/submit', { method: 'POST', body: {} });
    },

    shelveChangelist: function (number) {
      return api('/api/changelists/' + number + '/shelve', { method: 'POST', body: {} });
    },

    unshelveChangelist: function (number) {
      return api('/api/changelists/' + number + '/unshelve', { method: 'POST', body: {} });
    },

    /* ---- 仓库只读视图（工作区 / 历史 / 标签） ---- */

    tree: function () {
      return api('/api/gitea/tree');
    },

    history: function (limit) {
      return api('/api/gitea/history?limit=' + (limit || 50));
    },

    tags: function () {
      return api('/api/gitea/tags');
    },

    repos: function () {
      return api('/api/gitea/repos');
    },

    limits: function () {
      return api('/api/gitea/limits');
    },

    fileHistory: function (path, limit) {
      return api('/api/gitea/file-history?path=' + encodeURIComponent(path || '') +
        '&limit=' + (limit || 30));
    },

    diff: function (sha) {
      return api('/api/gitea/diff?sha=' + encodeURIComponent(sha || ''));
    },

    downloadTag: function (name) {
      return api('/api/gitea/download-tag', { method: 'POST', body: { name: name } });
    },

    deleteRemote: function (path, message) {
      return api('/api/gitea/delete', { method: 'POST', body: { path: path, message: message || '' } });
    },

    /* 原生选择框只给路径；真实文件大小由本地代理读盘。 */
    statFiles: function (paths) {
      return api('/api/files/stat', { method: 'POST', body: { paths: paths || [] } });
    },

    /* 报错日志：JS 运行时错误与服务端 500 都写进本地 errors.jsonl。 */
    logs: function (limit) {
      return api('/api/logs?limit=' + (limit || 200));
    },

    clearLogs: function () {
      return api('/api/logs', { method: 'DELETE' });
    },

    logClient: function (entry) {
      return api('/api/logs', { method: 'POST', body: entry || {} });
    }
  };

  window.DepotDeskNative = native;
})();
