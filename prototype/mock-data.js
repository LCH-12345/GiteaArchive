/*
 * 示例数据（原型专用，不连接任何真实 Gitea）
 * 结构对齐 docs/03-data-and-path.md 中的实体定义。
 */
const MOCK = {
  meta: {
    isMock: true,
    generatedAt: '2026-11-28T19:40:00+01:00',
    note: '所有账号、仓库、路径均为示例'
  },

  instance: {
    url: 'https://git.studio.lan',
    api: '/api/v1',
    version: '1.22.3',
    user: 'luochenhao',
    displayName: '陆晨皓',
    scope: 'write:repository'
  },

  workspace: {
    id: 'ws-luochenhao-win',
    repo: 'studio/ui-kit',
    branch: 'main',
    localRoot: 'C:\\Work\\ui-kit',
    defaultRoot: 'C:\\',
    syncedCl: 1045,
    syncedSha: '8a1f3c2',
    behind: 2,
    agent: true
  },

  /* v1.2：实例上传限额（真实实现来自 GET /api/v1/settings/api 等） */
  limits: { filesPerBatch: 10, fileSizeMb: 50 },

  /* v1.2：桌面壳首次启动自检结果 */
  selfcheck: {
    driver: { name: 'Chrome 131.0', ok: true },
    agent: { ok: true },
    checkedAt: '2026-11-28 19:40'
  },

  files: [
    {
      path: 'pages/index.html',
      localPath: 'C:\\Work\\ui-kit\\pages\\index.html',
      status: 'staged',
      rev: 9,
      size: 18432,
      modifiedAt: '2026-11-28 14:20',
      author: '陆晨皓'
    },
    {
      path: 'assets/icons/home.svg',
      localPath: 'C:\\Work\\ui-kit\\assets\\icons\\home.svg',
      status: 'staged',
      rev: 3,
      size: 1280,
      modifiedAt: '2026-11-28 14:18',
      author: '陆晨皓'
    },
    {
      path: 'legacy/theme-old.css',
      localPath: 'C:\\Work\\ui-kit\\legacy\\theme-old.css',
      status: 'staged',
      rev: 5,
      size: 4096,
      modifiedAt: '2026-11-28 14:15',
      author: '陆晨皓'
    },
    {
      path: 'assets/hero-banner@2x.png',
      localPath: 'C:\\Work\\ui-kit\\assets\\hero-banner@2x.png',
      status: 'modified',
      rev: 12,
      size: 3984000,
      modifiedAt: '2026-11-28 11:02',
      author: '陆晨皓'
    },
    {
      path: 'tokens/color.json',
      localPath: 'C:\\Work\\ui-kit\\tokens\\color.json',
      status: 'modified',
      rev: 3,
      size: 844,
      modifiedAt: '2026-11-27 19:36',
      author: '陆晨皓'
    },
    {
      path: 'components/table.css',
      localPath: 'C:\\Work\\ui-kit\\components\\table.css',
      status: 'outOfDate',
      rev: 8,
      size: 5120,
      modifiedAt: '2026-11-27 18:12',
      author: '周珩'
    },
    {
      path: 'docs/handoff.md',
      localPath: 'C:\\Work\\ui-kit\\docs\\handoff.md',
      status: 'notSynced',
      rev: 0,
      size: 3072,
      modifiedAt: '2026-11-26 10:05',
      author: '陆晨皓'
    },
    {
      path: 'assets/fonts/inter.woff2',
      localPath: 'C:\\Work\\ui-kit\\assets\\fonts\\inter.woff2',
      status: 'synced',
      rev: 2,
      size: 97280,
      modifiedAt: '2026-11-24 16:30',
      author: '张澜'
    },
    {
      path: 'pages/pricing.html',
      localPath: 'C:\\Work\\ui-kit\\pages\\pricing.html',
      status: 'synced',
      rev: 4,
      size: 9216,
      modifiedAt: '2026-11-22 15:48',
      author: '张澜'
    },
    {
      path: 'assets/illustrations/empty-state.svg',
      localPath: 'C:\\Work\\ui-kit\\assets\\illustrations\\empty-state.svg',
      status: 'synced',
      rev: 6,
      size: 6144,
      modifiedAt: '2026-11-27 18:05',
      author: '张澜'
    },
    {
      path: 'README.md',
      localPath: 'C:\\Work\\ui-kit\\README.md',
      status: 'synced',
      rev: 5,
      size: 2560,
      modifiedAt: '2026-11-18 10:00',
      author: '周珩'
    },
    {
      path: 'assets/logos/logo-mark.svg',
      localPath: 'C:\\Work\\ui-kit\\assets\\logos\\logo-mark.svg',
      status: 'synced',
      rev: 2,
      size: 2048,
      modifiedAt: '2026-11-18 10:00',
      author: '周珩'
    },
    {
      // 工作区根之外：仓库路径 = 源路径去盘符（D:\Shared\... → Shared/...）
      path: 'Shared/brand/logo.svg',
      localPath: 'D:\\Shared\\brand\\logo.svg',
      status: 'synced',
      rev: 1,
      size: 4096,
      modifiedAt: '2026-11-20 09:12',
      author: '张澜'
    },
    {
      // 工作区根之外、另一个盘符
      path: 'Exports/2026/q4-report.pdf',
      localPath: 'E:\\Exports\\2026\\q4-report.pdf',
      status: 'notSynced',
      rev: 0,
      size: 90112,
      modifiedAt: '2026-11-25 17:40',
      author: '陆晨皓'
    }
  ],

  /* v1.2：本地文件列表（已经下载过一次的文件；exists=false 表示本地缺失） */
  locals: [
    { path: 'pages/index.html', localRev: 9, maxRev: 10, readOnly: true, exists: true, changed: true, state: 'modified' },
    { path: 'assets/icons/home.svg', localRev: 3, maxRev: 3, readOnly: true, exists: true, changed: false, state: 'synced' },
    { path: 'tokens/color.json', localRev: 2, maxRev: 2, readOnly: false, exists: true, changed: true, state: 'modified' },
    { path: 'components/table.css', localRev: 7, maxRev: 8, readOnly: true, exists: true, changed: false, state: 'outOfDate' },
    { path: 'README.md', localRev: 5, maxRev: 5, readOnly: true, exists: true, changed: false, state: 'synced' },
    { path: 'pages/pricing.html', localRev: 4, maxRev: 4, readOnly: true, exists: true, changed: false, state: 'synced' },
    { path: 'assets/logos/logo-mark.svg', localRev: 2, maxRev: 2, readOnly: true, exists: true, changed: false, state: 'synced' },
    { path: 'assets/fonts/inter.woff2', localRev: 0, maxRev: 1, readOnly: true, exists: false, changed: false, state: 'notSynced' },
    { path: 'assets/hero-banner@2x.png', localRev: 0, maxRev: 1, readOnly: true, exists: false, changed: false, state: 'notSynced' },
    { path: 'assets/illustrations/empty-state.svg', localRev: 0, maxRev: 1, readOnly: true, exists: false, changed: false, state: 'notSynced' },
    { path: 'legacy/theme-old.css', localRev: 0, maxRev: 6, readOnly: true, exists: false, changed: false, state: 'notSynced' }
  ],

  changelists: [
    {
      number: 1046,
      status: 'draft',
      description: '首页改版：导航与首屏Banner',
      author: '陆晨皓',
      filesCount: 3,
      updatedAt: '2026-11-28 14:20',
      baseCl: 1045,
      baseSha: '8a1f3c2',
      commitSha: null,
      files: [
        {
          path: 'pages/index.html',
          action: 'modify',
          sourcePath: 'C:\\Work\\ui-kit\\pages\\index.html',
          size: 18432
        },
        {
          path: 'assets/icons/home.svg',
          action: 'add',
          sourcePath: 'C:\\Work\\ui-kit\\assets\\icons\\home.svg',
          size: 1280
        },
        {
          path: 'legacy/theme-old.css',
          action: 'delete',
          sourcePath: 'C:\\Work\\ui-kit\\legacy\\theme-old.css',
          size: 4096
        }
      ]
    },
    {
      number: 1042,
      status: 'shelved',
      description: '实验：暗色模式变量（未完成）',
      author: '陆晨皓',
      filesCount: 4,
      updatedAt: '2026-11-25 21:40',
      baseCl: 1040,
      baseSha: '9f0aa31',
      commitSha: null,
      files: [
        {
          path: 'tokens/color-dark.json',
          action: 'add',
          sourcePath: 'C:\\Work\\ui-kit\\tokens\\color-dark.json',
          size: 1024
        },
        {
          path: 'components/button.css',
          action: 'modify',
          sourcePath: 'C:\\Work\\ui-kit\\components\\button.css',
          size: 4096
        },
        {
          path: 'pages/index.html',
          action: 'modify',
          sourcePath: 'C:\\Work\\ui-kit\\pages\\index.html',
          size: 18432
        },
        {
          path: 'docs/dark-mode.md',
          action: 'add',
          sourcePath: 'C:\\Work\\ui-kit\\docs\\dark-mode.md',
          size: 1536
        }
      ]
    }
  ],

  history: [
    {
      number: 1045,
      description: '首页改版：导航与首屏Banner',
      author: '陆晨皓',
      filesCount: 5,
      time: '2026-11-28 14:22',
      sha: '8a1f3c2',
      files: [
        { path: 'pages/index.html', rev: 9, action: 'modify', sourcePath: 'C:\\Work\\ui-kit\\pages\\index.html', size: 18432 },
        { path: 'assets/icons/home.svg', rev: 4, action: 'add', sourcePath: 'C:\\Work\\ui-kit\\assets\\icons\\home.svg', size: 1280 },
        { path: 'assets/icons/search.svg', rev: 2, action: 'add', sourcePath: 'C:\\Work\\ui-kit\\assets\\icons\\search.svg', size: 1104 },
        { path: 'components/nav.css', rev: 6, action: 'modify', sourcePath: 'C:\\Work\\ui-kit\\components\\nav.css', size: 7296 },
        { path: 'legacy/theme-old.css', rev: 6, action: 'delete', sourcePath: 'C:\\Work\\ui-kit\\legacy\\theme-old.css', size: 4096 }
      ]
    },
    {
      number: 1044,
      description: '补充空状态插画与加载骨架',
      author: '张澜',
      filesCount: 2,
      time: '2026-11-27 18:05',
      sha: '4c9e71a',
      files: [
        { path: 'assets/illustrations/empty-state.svg', rev: 6, action: 'add', sourcePath: 'C:\\Work\\ui-kit\\assets\\illustrations\\empty-state.svg', size: 6144 },
        { path: 'components/skeleton.css', rev: 1, action: 'add', sourcePath: 'C:\\Work\\ui-kit\\components\\skeleton.css', size: 2048 }
      ]
    },
    {
      number: 1043,
      description: '修复表格横向滚动错位',
      author: '周珩',
      filesCount: 1,
      time: '2026-11-27 09:41',
      sha: 'd2b6605',
      files: [
        { path: 'components/table.css', rev: 7, action: 'modify', sourcePath: 'C:\\Work\\ui-kit\\components\\table.css', size: 5120 }
      ]
    },
    {
      number: 1040,
      description: '品牌字体替换为Inter',
      author: '张澜',
      filesCount: 6,
      time: '2026-11-24 16:30',
      sha: '9f0aa31',
      files: [
        { path: 'assets/fonts/inter.woff2', rev: 2, action: 'add', sourcePath: 'C:\\Work\\ui-kit\\assets\\fonts\\inter.woff2', size: 97280 },
        { path: 'tokens/typography.json', rev: 4, action: 'modify', sourcePath: 'C:\\Work\\ui-kit\\tokens\\typography.json', size: 1288 },
        { path: 'pages/index.html', rev: 8, action: 'modify', sourcePath: 'C:\\Work\\ui-kit\\pages\\index.html', size: 17920 },
        { path: 'pages/pricing.html', rev: 4, action: 'modify', sourcePath: 'C:\\Work\\ui-kit\\pages\\pricing.html', size: 9216 },
        { path: 'components/table.css', rev: 6, action: 'modify', sourcePath: 'C:\\Work\\ui-kit\\components\\table.css', size: 5000 },
        { path: 'README.md', rev: 5, action: 'modify', sourcePath: 'C:\\Work\\ui-kit\\README.md', size: 2560 }
      ]
    },
    {
      number: 1038,
      description: '首屏Banner第二版',
      author: '陆晨皓',
      filesCount: 3,
      time: '2026-11-21 11:08',
      sha: '1b7c4d9',
      files: [
        { path: 'assets/hero-banner@2x.png', rev: 11, action: 'add', sourcePath: 'C:\\Work\\ui-kit\\assets\\hero-banner@2x.png', size: 3912000 },
        { path: 'pages/index.html', rev: 7, action: 'modify', sourcePath: 'C:\\Work\\ui-kit\\pages\\index.html', size: 16384 },
        { path: 'components/banner.css', rev: 3, action: 'modify', sourcePath: 'C:\\Work\\ui-kit\\components\\banner.css', size: 3072 }
      ]
    },
    {
      number: 1035,
      description: '初始化UI组件库目录结构',
      author: '周珩',
      filesCount: 3,
      time: '2026-11-18 10:00',
      sha: '77ac0f2',
      files: [
        { path: 'README.md', rev: 1, action: 'add', sourcePath: 'C:\\Work\\ui-kit\\README.md', size: 1024 },
        { path: 'assets/logos/logo-mark.svg', rev: 2, action: 'add', sourcePath: 'C:\\Work\\ui-kit\\assets\\logos\\logo-mark.svg', size: 2048 },
        { path: 'pages/index.html', rev: 6, action: 'add', sourcePath: 'C:\\Work\\ui-kit\\pages\\index.html', size: 12288 }
      ]
    }
  ],

  versions: {
    'pages/index.html': [
      { rev: 9, cl: 1045, sha: '8a1f3c2', author: '陆晨皓', time: '2026-11-28 14:22', size: 18432, note: '当前工作区版本', current: true },
      { rev: 8, cl: 1040, sha: '9f0aa31', author: '张澜', time: '2026-11-24 16:30', size: 17920 },
      { rev: 7, cl: 1038, sha: '1b7c4d9', author: '陆晨皓', time: '2026-11-21 11:08', size: 16384 },
      { rev: 6, cl: 1035, sha: '77ac0f2', author: '周珩', time: '2026-11-18 10:00', size: 12288 }
    ],
    'assets/icons/home.svg': [
      { rev: 4, cl: 1045, sha: '8a1f3c2', author: '陆晨皓', time: '2026-11-28 14:22', size: 1280, current: true },
      { rev: 3, cl: 1038, sha: '1b7c4d9', author: '陆晨皓', time: '2026-11-21 11:08', size: 1180 },
      { rev: 2, cl: 1035, sha: '77ac0f2', author: '周珩', time: '2026-11-18 10:00', size: 980 }
    ],
    'components/table.css': [
      { rev: 7, cl: 1043, sha: 'd2b6605', author: '周珩', time: '2026-11-27 09:41', size: 5120, current: true },
      { rev: 6, cl: 1040, sha: '9f0aa31', author: '张澜', time: '2026-11-24 16:30', size: 5000 },
      { rev: 5, cl: 1035, sha: '77ac0f2', author: '周珩', time: '2026-11-18 10:00', size: 4680 }
    ]
  },

  downloads: [
    {
      id: 'dl-1045-home',
      path: 'assets/icons/home.svg',
      rev: 4,
      size: 1280,
      target: 'C:\\Work\\ui-kit\\assets\\icons\\home.svg',
      targetSource: 'root',
      status: 'running',
      progress: 62,
      error: null
    },
    {
      id: 'dl-1045-pricing',
      path: 'pages/pricing.html',
      rev: 4,
      size: 9216,
      target: 'C:\\Work\\ui-kit\\pages\\pricing.html',
      targetSource: 'root',
      status: 'done',
      progress: 100,
      error: null
    },
    {
      id: 'dl-1038-banner',
      path: 'assets/hero-banner@2x.png',
      rev: 11,
      size: 3912000,
      target: 'C:\\Work\\ui-kit\\assets\\hero-banner@2x.png',
      targetSource: 'root',
      status: 'failed',
      progress: 0,
      error: 'EACCES'
    }
  ],

  labels: [
    { name: 'v1.4.0', cl: 1045, sha: '8a1f3c2', filesCount: 42, creator: '陆晨皓', time: '2026-11-28 15:00', pointer: 'pages/index.html #9' },
    { name: 'v1.3.2', cl: 1040, sha: '9f0aa31', filesCount: 38, creator: '张澜', time: '2026-11-24 17:10', pointer: 'assets/fonts/inter.woff2 #2' },
    { name: 'v1.3.0', cl: 1035, sha: '77ac0f2', filesCount: 35, creator: '周珩', time: '2026-11-18 10:30', pointer: 'README.md #1' }
  ],

  presets: ['preset.icon', 'preset.layout', 'preset.asset', 'preset.fix'],

  demoFiles: [
    { name: 'assets/icons/close.svg', size: 960, action: 'add' },
    { name: 'pages/about.html', size: 14336, action: 'add' },
    { name: 'components/card.css', size: 6144, action: 'modify' }
  ],

  todos: [
    { key: 'todo.staged', vars: { n: 3, cl: 1046 }, actionKey: 'ws.todoGo', nav: 'pending' },
    { key: 'todo.behind', vars: { n: 2 }, actionKey: 'ws.sync', nav: 'workspace' },
    { key: 'todo.conflict', vars: { path: 'components/table.css' }, actionKey: 'ws.todoView', nav: 'workspace' }
  ]
};

if (typeof window !== 'undefined') {
  window.MOCK = MOCK;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = MOCK;
}

