// 一次性工具：按阅读顺序重写两版说明书的「截图索引」表格。
import fs from 'node:fs';

const zhRows = [
  ['01-login', '登录页'],
  ['02-workspace', '工作区 · 网盘文件'],
  ['03-workspace-local', '工作区 · 本地文件（空态）'],
  ['04-context-menu', '文件右键菜单'],
  ['05-version-history', '版本历史抽屉'],
  ['10-commit-detail', '提交详情'],
  ['11-commit-diff', '提交差异'],
  ['06-upload', '上传页（预检全绿）'],
  ['07-pending-draft', '待提交 · 草稿'],
  ['08-submit-progress', '提交进度'],
  ['13-pending-shelved', '搁置的变更列表'],
  ['09-history', '历史列表'],
  ['12-history-search', '历史搜索'],
  ['16-downloads-done', '下载中心（已完成）'],
  ['14-labels', '基线标签'],
  ['17-settings', '连接与设置（账号密码）'],
  ['18-settings-token', '连接与设置（访问令牌）'],
];

const enRows = [
  ['01-login', 'Sign-in page'],
  ['02-workspace', 'Workspace, remote files'],
  ['03-workspace-local', 'Workspace, local files (empty)'],
  ['04-context-menu', 'File context menu'],
  ['05-version-history', 'Version history drawer'],
  ['10-commit-detail', 'Commit detail'],
  ['11-commit-diff', 'Commit diff'],
  ['06-upload', 'Upload page (all prechecks green)'],
  ['07-pending-draft', 'Pending, draft'],
  ['08-submit-progress', 'Submit progress'],
  ['13-pending-shelved', 'Shelved changelist'],
  ['09-history', 'History list'],
  ['12-history-search', 'History search'],
  ['16-downloads-done', 'Downloads (finished)'],
  ['14-labels', 'Baseline labels'],
  ['17-settings', 'Connection and settings (account)'],
  ['18-settings-token', 'Connection and settings (token)'],
];

function rewrite(file, prefix, rows) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const head = lines.findIndex((l) => /^\| (图号|Figure) \|/.test(l));
  if (head < 0) throw new Error('没找到索引表头: ' + file);
  let end = head;
  while (end < lines.length && lines[end].startsWith('|')) end += 1;
  const table = [
    lines[head],
    prefix.includes('图') ? '| --- | --- | --- |' : '| --- | --- | --- |',
    ...rows.map(([name, desc], i) => `| ${prefix} ${i + 1} | \`images/${prefix === '图' ? 'zh' : 'en'}/${name}.png\` | ${desc} |`),
  ];
  lines.splice(head, end - head, ...table);
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
  console.log('rewrote index:', file);
}

rewrite('docs/manual/GiteaArchive-manual-zh-CN.md', '图', zhRows);
rewrite('docs/manual/GiteaArchive-manual-en-US.md', 'Figure', enRows);
