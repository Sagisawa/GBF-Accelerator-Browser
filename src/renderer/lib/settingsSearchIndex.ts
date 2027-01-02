import type { ActiveRightTab, AppLanguage, ProfileInfo } from '@shared/types'

export type SettingsSubTabId = 'general' | 'extensions' | 'maintenance'

export type SettingsSectionAnchor =
  | 'appearance'
  | 'window-behavior'
  | 'top-bar'
  | 'topToolbar'
  | 'immersive'
  | 'companion'
  | 'interaction'
  | 'notifications'
  | 'gree-touch'
  | 'gree-focus'
  | 'userscripts'
  | 'extensions'
  | 'raid-anim'
  | 'overlay-compat'
  | 'update'
  | 'feedback'
  | 'data-backup'
  | 'debug-mode'
  | 'onboarding'

export type PanelTabId = Exclude<ActiveRightTab, 'experimental'>

export type QuickSearchActionId =
  | 'toggle-theme'
  | 'open-companion'
  | 'open-top-bar-bookmarks'
  | 'run-healthcheck'
  | 'clear-ram-cache'
  | 'reopen-onboarding'

interface QuickSearchItemBase {
  id: string
  label: string
  description: string
  badge: string
  keywords: readonly string[]
}

export type QuickSearchItem =
  | (QuickSearchItemBase & {
      kind: 'section'
      tab: 'experimental'
      subTab: SettingsSubTabId
      sectionAnchor: SettingsSectionAnchor
    })
  | (QuickSearchItemBase & {
      kind: 'section'
      tab: PanelTabId
    })
  | (QuickSearchItemBase & {
      kind: 'action'
      actionId: QuickSearchActionId
    })
  | (QuickSearchItemBase & {
      kind: 'profile'
      profileId: string
      color: string
    })

export interface BuildQuickSearchIndexParams {
  t: (key: string, params?: Record<string, string | number>) => string
  profiles: readonly ProfileInfo[]
  currentProfileId: string
  isMac: boolean
  isWindows?: boolean
  isGreeEntry: boolean
  engineConnected: boolean
  language?: AppLanguage
  displayProfileName: (profile: ProfileInfo) => string
}

type TranslateFn = BuildQuickSearchIndexParams['t']

function stripTrailingParen(text: string): string {
  return text.replace(/\s*\(\s*\)\s*$/, '')
}

function buildSettingsSectionItems(
  t: TranslateFn,
  isGreeEntry: boolean,
  isChinese: boolean,
  isWindows: boolean,
): QuickSearchItem[] {
  const badgeGeneral = t('settings.quickSearch.badgeGeneral')
  const badgeExtensions = t('settings.quickSearch.badgeExtensions')
  const badgeMaintenance = t('settings.quickSearch.badgeMaintenance')

  return [
    {
      id: 'sec-appearance',
      kind: 'section',
      label: t('settings.appearance.title'),
      description: `${t('settings.appearance.themeLabel')} · ${t('settings.appearance.languageLabel')} · ${t('settings.appearance.panelFontScaleLabel')}`,
      badge: badgeGeneral,
      keywords: [
        'appearance', 'theme', 'dark', 'light', 'language', 'font', 'scale', 'size',
        'homepage', 'startup', 'mypage', 'entry', 'platform', 'steam', 'gree', 'web',
        'inline', 'detached', 'attachment',
        '外观', '配色', '主题', '深色', '浅色', '暗黑', '语言', '中文', '日语', '英文',
        '字体', '字号', '入口', '网页端', '首页', '主页', '主窗连体', '独立窗口',
        '外観', 'カラー', 'テーマ', 'ダーク', 'ライト', '言語', 'フォント', '文字サイズ',
        '起動', 'マイページ', '一体型', '独立', 'プラットフォーム',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'appearance',
    },
    {
      id: 'sec-window',
      kind: 'section',
      label: t('settings.window.title'),
      description: `${t('settings.window.gameZoomLabel')} · ${t('settings.window.windowOpacityLabel')} · ${stripTrailingParen(t('settings.window.alwaysOnTop', { shortcut: '' }))}`,
      badge: badgeGeneral,
      keywords: [
        'window', 'zoom', 'opacity', 'transparent', 'dim', 'pin', 'always on top',
        'background', 'throttle', 'fullauto', 'power', 'overlay', 'persistent', 'unfocused',
        '窗口', '缩放', '透明', '半透明', '置顶', '后台', '节流', '挂机', '失焦', '悬浮',
        'ウィンドウ', '倍率', '透明度', '最前面', '常に手前', 'バックグラウンド', 'スロットリング', '非アクティブ',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'window-behavior',
    },
    {
      id: 'sec-top-bar',
      kind: 'section',
      label: t('settings.window.topChromeTierLabel'),
      description: `${t('settings.window.topBarCardTitle')} · ${t('settings.window.addressBarOptionsTitle')}`,
      badge: badgeGeneral,
      keywords: [
        'top bar', 'chrome', 'layout', 'order', 'inline', 'address', 'url', 'globe',
        'bookmark', 'search engine', 'google', 'bing',
        '顶栏', '地址栏', '内嵌', '网址', '书签栏', '排列顺序', '附加行', '搜索引擎', '谷歌', '必应', '关键词',
        '上部バー', 'レイアウト', 'アドレスバー', '埋込', 'ブックマーク', '並び順', '検索エンジン',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'top-bar',
    },
    {
      id: 'sec-top-toolbar',
      kind: 'section',
      label: t('settings.window.topToolbarTitle'),
      description: `${t('settings.window.topToolbarItemMute')} · ${t('settings.window.topToolbarItemAlwaysOnTop')} · ${t('settings.window.topToolbarItemProfile')}`,
      badge: badgeGeneral,
      keywords: [
        'toolbar', 'titlebar', 'customize', 'mute', 'pin', 'drag', 'button', 'reorder',
        'overflow', 'devtools', 'f12', 'copy',
        '顶部栏', '顶栏', '工具栏', '自定义', '按钮', '排序', '常驻', '静音', '置顶',
        '拖动区', '开发者工具', '复制网址', '常用网址',
        'ボタン', 'ミュート', 'ツールバー', 'カスタマイズ', '開発者ツール', '並び替え', 'ドラッグ',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'topToolbar',
    },
    {
      id: 'sec-immersive',
      kind: 'section',
      label: stripTrailingParen(t('settings.window.immersiveModeLabel', { shortcut: '' })),
      description: t('settings.window.immersiveTriggerLabel'),
      badge: badgeGeneral,
      keywords: [
        'immersive', 'fullscreen', 'minimal', 'hover', 'delay', 'hide delay', 'auto hide',
        'center anchor', 'handle', 'drag area', 'opacity', 'shortcut', 'toolbar',
        '沉浸', '极简', '全屏', '悬停', '延迟', '收起', '消失', '居中基准', '拉手', '把手', '拖动区域', '不透明度', '呼出', '隐藏顶栏',
        '没入', 'ハンドル', 'ホバー', 'ドラッグ', '自動収納',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'immersive',
    },
    {
      id: 'sec-companion',
      kind: 'section',
      label: t('settings.window.multiWindowCardTitle'),
      description: `${t('settings.window.windowAutoSnapEnabled')} · ${t('settings.window.companionAudioModeLabel')} · ${t('settings.window.companionStartPageLabel')}`,
      badge: badgeGeneral,
      keywords: [
        'companion', 'dock', 'dual', 'split', 'auto snap', 'multi window', 'start page', 'mypage', 'close',
        'audio', 'sound', 'mute', 'muted', 'unmuted', 'follow main',
        '伴随窗', '副窗', '双开', '多窗口', '自动吸附', '停靠', '默认页面', '全部关闭',
        '声音', '静音', '音量', '有声', '跟随主窗',
        'マルチウィンドウ', 'コンパニオン', '自動吸着', '開始ページ', '音声', 'ミュート',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'companion',
    },
    {
      id: 'sec-interaction',
      kind: 'section',
      label: t('settings.interaction.title'),
      description: `${t('settings.gameInput.raidAutoPaste')} · ${t('settings.bossKey.title')}`,
      badge: badgeGeneral,
      keywords: [
        'interaction', 'boss key', 'hotkey', 'shortcuts', 'keybind', 'hide', 'mute', 'f9',
        'raid id', 'auto paste', 'clipboard',
        '交互', '老板键', '一键隐藏', '静音', '救援码', '援护码', '参战', '自动粘贴', '剪贴板', '快捷键', '热键',
        '操作', 'ボスキー', 'ショートカット', 'ホットキー', '救援ID', '参戦', '自動貼り付け',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'interaction',
    },
    {
      id: 'sec-notifications',
      kind: 'section',
      label: t('settings.notifications.title'),
      description: `${t('settings.notifications.inGameToast')} · ${t('settings.notifications.desktopPopup')}`,
      badge: badgeGeneral,
      keywords: [
        'notifications', 'notify', 'toast', 'popup', 'desktop', 'alert', 'banner', 'bell',
        '通知', '提醒', '气泡', '弹窗', '桌面通知', '桌面弹窗', '右下角',
        'デスクトップ', 'トースト', 'ポップアップ',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'notifications',
    },
    ...(isGreeEntry
      ? [
          {
            id: 'sec-gree-touch',
            kind: 'section' as const,
            label: t('settings.greeTouch.title'),
            description: t('settings.greeTouch.modeLabel'),
            badge: badgeGeneral,
            keywords: [
              'gree', 'touch', 'mobile', 'sp', 'canvas', 'cursor', 'multitouch',
              '触摸', '触控', '仿真', '圆圈', '光标', '多指',
              'タッチ', 'カーソル',
            ],
            tab: 'experimental' as const,
            subTab: 'general' as const,
            sectionAnchor: 'gree-touch' as const,
          },
          {
            id: 'sec-gree-focus',
            kind: 'section' as const,
            label: t('settings.greeFocus.title'),
            description: t('settings.greeFocus.badge'),
            badge: badgeGeneral,
            keywords: [
              'gree', 'focus', 'audio', 'bgm', 'sound', 'background', 'mute',
              '焦点', '后台声音', '音频', '静音', '失焦',
              '音声', 'バックグラウンド', 'ミュート',
            ],
            tab: 'experimental' as const,
            subTab: 'general' as const,
            sectionAnchor: 'gree-focus' as const,
          },
        ]
      : []),
    {
      id: 'sec-userscripts',
      kind: 'section',
      label: t('settings.userscripts.title'),
      description: t('settings.subTabs.extensions'),
      badge: badgeExtensions,
      keywords: [
        'userscript', 'user.js', 'tampermonkey', 'violentmonkey', 'greasemonkey',
        'gm', 'blhxfy', 'translate', 'clipboard', 'require', 'experimental', 'labs',
        '用户脚本', '油猴', '暴力猴', '汉化', '翻译', '剪贴板', '粘贴板',
        'ユーザースクリプト', 'クリップボード', '翻訳', '実験',
      ],
      tab: 'experimental',
      subTab: 'extensions',
      sectionAnchor: 'userscripts',
    },
    {
      id: 'sec-custom-extensions',
      kind: 'section',
      label: t('settings.customExtensions.title'),
      description: t('settings.subTabs.extensions'),
      badge: badgeExtensions,
      keywords: [
        'extension', 'chrome', 'mv3', 'mv2', 'manifest', 'crx', 'unpacked', 'addon',
        'developer', 'side panel', 'popup', 'options', 'experimental', 'labs',
        '扩展', '插件', '已解压', '开发者', '侧栏', '弹窗',
        'カスタム拡張', 'アドオン', '開発者', '実験',
      ],
      tab: 'experimental',
      subTab: 'extensions',
      sectionAnchor: 'extensions',
    },
    {
      id: 'sec-raid-anim',
      kind: 'section',
      label: t('settings.raidAnim.title'),
      description: t('settings.raidAnim.badge'),
      badge: badgeExtensions,
      keywords: [
        'raid', 'animation', 'css', 'skip', 'fps', 'command', 'transition', 'battle',
        '动画', '展开', '演出', '指令栏', '技能栏', '过渡', '战斗',
        'アニメーション', 'コマンド', '実験',
      ],
      tab: 'experimental',
      subTab: 'extensions',
      sectionAnchor: 'raid-anim',
    },
    ...(isWindows
      ? [
          {
            id: 'sec-overlay-compat',
            kind: 'section' as const,
            label: t('settings.overlayCompat.title'),
            description: t('settings.overlayCompat.badge'),
            badge: badgeExtensions,
            keywords: [
              'direct composition', 'dcomp', 'overlay', 'black screen', 'flicker',
              'compatibility', 'transparent', 'windows', 'win10', 'win11',
              'opengl', 'angle', 'use-angle',
              '透明浮层', '兼容模式', '黑屏', '屏闪', '渲染兼容', '渲染后端',
              '透過オーバーレイ', '黒画面', 'ちらつき', '互換モード', 'レンダラー',
            ],
            tab: 'experimental' as const,
            subTab: 'extensions' as const,
            sectionAnchor: 'overlay-compat' as const,
          },
        ]
      : []),
    {
      id: 'sec-update',
      kind: 'section',
      label: t('settings.update.title'),
      description: t('settings.subTabs.maintenance'),
      badge: badgeMaintenance,
      keywords: [
        'update', 'check', 'release', 'version', 'download', 'dmg', 'zip', 'nsis',
        'portable', 'installer', 'github', 'repo', 'about', 'changelog',
        '更新', '版本', '升级', '自动检查', '便携版', '安装包', '关于', '仓库',
        'アップデート', '更新確認', 'バージョン', 'ポータブル',
      ],
      tab: 'experimental',
      subTab: 'maintenance',
      sectionAnchor: 'update',
    },
    {
      id: 'sec-feedback',
      kind: 'section',
      label: t('settings.feedback.title'),
      description: isChinese
        ? `${t('settings.feedback.reportBugBtn')} · ${t('settings.feedback.emailLabel')} · ${t('settings.feedback.qqGroupLabel')} · ${t('settings.feedback.ngaThreadLabel')}`
        : `${t('settings.feedback.reportBugBtn')} · ${t('settings.feedback.emailLabel')}`,
      badge: badgeMaintenance,
      keywords: [
        'feedback', 'bug', 'issue', 'report', 'feature', 'suggestion', 'email', 'mail',
        'community', 'support', 'contact', 'github', 'diagnostics',
        ...(isChinese
          ? ['qq', 'group', 'nga', 'ngabbs', 'bbs', 'thread', 'forum', '交流群', '群号', '帖子', '讨论帖', '论坛']
          : []),
        '反馈', '报错', '问题', '建议', '邮箱', '邮件', '联系', '诊断包', '环境摘要',
        'フィードバック', '不具合', 'バグ', '要望', 'メール', '問い合わせ', 'コミュニティ',
      ],
      tab: 'experimental',
      subTab: 'maintenance',
      sectionAnchor: 'feedback',
    },
    {
      id: 'sec-data-backup',
      kind: 'section',
      label: t('settings.dataManagement.title'),
      description: t('settings.subTabs.maintenance'),
      badge: badgeMaintenance,
      keywords: [
        'backup', 'restore', 'export', 'import', 'reset', 'clear', 'wipe', 'factory', 'json', 'data',
        '备份', '恢复出厂', '恢复初始', '导出', '导入', '重置', '清空数据', '清除', '配置',
        'データ', 'バックアップ', '復元', '初期化', 'リセット',
      ],
      tab: 'experimental',
      subTab: 'maintenance',
      sectionAnchor: 'data-backup',
    },
    {
      id: 'sec-debug-mode',
      kind: 'section',
      label: t('settings.debugMode.label'),
      description: t('settings.debugMode.title'),
      badge: badgeMaintenance,
      keywords: [
        'debug mode', 'diagnostics', 'troubleshooting', 'verbose', 'logs',
        'console', 'stdout', 'stderr', 'bug', 'report',
        '调试模式', '诊断窗口', '排障', '排查', '报错', '详尽日志', '详细日志',
        'デバッグモード', '診断', 'トラブルシューティング', '詳細ログ',
      ],
      tab: 'experimental',
      subTab: 'maintenance',
      sectionAnchor: 'debug-mode',
    },
    {
      id: 'sec-onboarding',
      kind: 'section',
      label: t('settings.onboarding.title'),
      description: t('settings.onboarding.reopen'),
      badge: badgeMaintenance,
      keywords: [
        'onboarding', 'guide', 'wizard', 'setup', 'welcome',
        '引导', '首次', '向导', '欢迎',
        'ガイド', '初回',
      ],
      tab: 'experimental',
      subTab: 'maintenance',
      sectionAnchor: 'onboarding',
    },
  ]
}

function buildPanelTabItems(t: TranslateFn, isMac: boolean): QuickSearchItem[] {
  const badgeTab = t('settings.quickSearch.badgeTab')

  return [
    {
      id: 'tab-tarou',
      kind: 'section',
      label: t('tabs.tarou'),
      description: t('tabs.tarouTitle'),
      badge: badgeTab,
      keywords: [
        'tarou', 'extension', 'sound', 'audio', 'window panel', 'artifact box',
        'options', 'auto scale', 'dock', 'side panel', 'folder',
        '太郎', '提醒', '通知', '声音', '提示音', '目录', '遗物', '神器', '窗口面板', '自动缩放', '侧栏', '吸附',
        'タロウ', 'ウィンドウパネル', '自動スケール',
      ],
      tab: 'tarou',
    },
    {
      id: 'tab-accelerator',
      kind: 'section',
      label: t('tabs.accelerator'),
      description: t('tabs.acceleratorTitle'),
      badge: badgeTab,
      keywords: [
        'accelerator', 'boost', 'engine', 'proxy', 'upstream', 'system proxy',
        'direct', 'tun', 'socks5', 'clash', 'v2ray', 'cache', 'ram', 'disk', 'slru',
        'prefetch', 'warmup', 'shimakaze', 'acgpower', 'ca', 'tls', 'ssl', 'certificate',
        'latency', 'ping', 'speed', 'p50', 'audit', 'repair', 'slim', 'logs', 'sse', 'port',
        '加速', '引擎', '上游代理', '系统代理', '直连', '探测', '测速', '延迟',
        '内存缓存', '磁盘缓存', '缓存目录', '预取', '预热', '岛风go', '兼容模式',
        '证书', '校验', '修复', '瘦身', '清理旧版', '日志', '端口',
        '高速化', 'システムプロキシ', '直結', 'キャッシュ', 'メモリ', '遅延', '島風', '証明書', 'ログ',
      ],
      tab: 'accelerator',
    },
    {
      id: 'tab-bookmarks',
      kind: 'section',
      label: t('tabs.bookmarks'),
      description: t('tabs.bookmarksTitle'),
      badge: badgeTab,
      keywords: [
        'bookmarks', 'overlay', 'shortcuts', 'keymap', 'hover', 'reload', 'opacity', 'import', 'export', 'icon',
        '悬浮书签', '快捷键', '悬停绑定', '同页刷新', '透明度', '导入', '导出', '图标', '自定义图标',
        'ブックマーク', '栞', 'ショートカット', 'アイコン',
      ],
      tab: 'bookmarks',
    },
    {
      id: 'sec-bookmarks-topbar',
      kind: 'action',
      label: t('bookmarks.topBarCardTitle'),
      description: `${t('tabs.bookmarks')} · ${t('settings.window.topToolbarItemQuickSites')}`,
      badge: badgeTab,
      keywords: [
        'bookmarks', 'top bar', 'quick sites', 'guide', 'wiki', 'nga', 'gamewith', 'kamigame', 'huiji', 'external',
        'overflow', 'collapse', 'scroll',
        '顶部书签栏', '常用网址', '攻略站', '灰机', '外部网址', '溢出', '折叠', '滚轮', '横向滚动',
        '上部ブックマークバー', 'よく使うサイト', '攻略サイト', 'あふれ', '折りたたみ', '横スクロール',
      ],
      actionId: 'open-top-bar-bookmarks',
    },
    {
      id: 'tab-floating-ball',
      kind: 'section',
      label: t('tabs.floatingBall'),
      description: t('tabs.floatingBallTitle'),
      badge: badgeTab,
      keywords: [
        'floating', 'ball', 'bubble', 'orb', 'liquid', 'glass', 'shortcuts', 'keymap',
        'mouse', 'side', 'middle', 'toolbar', 'reload', 'opacity', 'color', 'size', 'icon', 'emoji', 'text',
        'image', 'photo', 'avatar', 'upload', 'picture', 'crop', 'gif', 'animated',
        '悬浮球', '液态玻璃', '快捷键', '侧键', '中键', '固定顶栏', '同页刷新', '透明度', '浓度', '复位', '大小', '尺寸', '图标', '文字',
        '图片', '头像', '上传', '贴图', '裁剪', '动图', '动画',
        'フローティング', '浮遊ボタン', 'ショートカット', 'サイズ', 'アイコン', '画像', 'アップロード', 'トリミング', 'アニメーション',
      ],
      tab: 'floatingBall',
    },
    {
      id: 'tab-gestures',
      kind: 'section',
      label: t('tabs.gestures'),
      description: t('tabs.gesturesTitle'),
      badge: badgeTab,
      keywords: [
        'gesture', 'mouse', 'right', 'trail', 'back', 'forward', 'reload', 'record', 'color', 'width',
        ...(isMac ? ['trackpad', 'swipe', 'option', 'control', '触控板', '双指', '轻扫', '滑动', 'トラックパッド', 'スワイプ'] : []),
        '鼠标手势', '轨迹', '右键', '后退', '前进', '刷新', '录制',
        'ジェスチャー', 'マウス', '戻る', '進む',
      ],
      tab: 'settings',
    },
    ...(isMac
      ? [
          {
            id: 'sec-trackpad-swipe',
            kind: 'section' as const,
            label: t('settings.trackpadSwipe.title'),
            description: t('settings.trackpadSwipe.enable'),
            badge: badgeTab,
            keywords: [
              'trackpad', 'swipe', 'two finger', 'gesture', 'back', 'forward', 'natural', 'scroll', 'direction',
              '触控板', '双指轻扫', '滑动', '后退', '前进', '方向', '反转', '自然滚动',
              'トラックパッド', 'スワイプ', 'ジェスチャー', '戻る', '進む',
            ],
            tab: 'settings' as const,
          },
        ]
      : []),
    {
      id: 'tab-accounts',
      kind: 'section',
      label: t('tabs.accounts'),
      description: t('tabs.accountsTitle'),
      badge: badgeTab,
      keywords: [
        'accounts', 'profiles', 'switch', 'create', 'delete', 'rename', 'reorder',
        'hibernate', 'cookie', 'session', 'chips', 'login', 'logout', 'alt', 'multi',
        'entry', 'web', 'steam', 'gree', 'mobage', 'dmm', 'yahoo', 'dock',
        '账号', '小号', '副号', '多开', '新建', '删除', '重命名', '排序',
        '休眠', '登录', '登出', '退出登录', '清理登录态', '入口', '色标', '吸附',
        'アカウント', 'マルチ', 'サブ垢', 'ログイン', 'スリープ',
      ],
      tab: 'accounts',
    },
  ]
}

function buildQuickActionItems(t: TranslateFn, engineConnected: boolean): QuickSearchItem[] {
  const badgeAction = t('settings.quickSearch.badgeAction')

  return [
    {
      id: 'act-toggle-theme',
      kind: 'action',
      label: t('settings.quickSearch.actionToggleTheme'),
      description: t('settings.appearance.themeLabel'),
      badge: badgeAction,
      keywords: ['theme', 'dark', 'light', 'night', 'toggle', '主题', '深色', '浅色', '暗黑', '切换', 'テーマ', 'ダーク', 'ライト'],
      actionId: 'toggle-theme',
    },
    {
      id: 'act-open-companion',
      kind: 'action',
      label: t('settings.quickSearch.actionOpenCompanion'),
      description: t('toolbar.companion'),
      badge: badgeAction,
      keywords: ['companion', 'dual', 'split', 'window', '伴随窗', '双开', '分屏', '新窗口', 'コンパニオン'],
      actionId: 'open-companion',
    },
    {
      id: 'act-healthcheck',
      kind: 'action',
      label: t('accelerator.healthCheck.title'),
      description: t('settings.quickSearch.actionHealthCheckDesc'),
      badge: badgeAction,
      keywords: [
        'health', 'check', 'diagnostics', 'troubleshooting', 'network', 'latency', 'ping', 'proxy', 'ca', 'cache', 'repair',
        'gpu', 'webgl', 'canvas', 'fps', 'swiftshader', 'hardware acceleration',
        '体检', '诊断', '排障', '网络', '测速', '延迟', '修复', '代理',
        '显卡', '硬件加速', '软件渲染', '卡顿', '掉帧',
        '診断', 'トラブルシューティング', '描画', 'ハードウェア',
      ],
      actionId: 'run-healthcheck',
    },
    ...(engineConnected
      ? [
          {
            id: 'act-clear-ram',
            kind: 'action' as const,
            label: t('settings.quickSearch.actionClearRam'),
            description: t('accelerator.clearRam'),
            badge: badgeAction,
            keywords: ['clear', 'flush', 'ram', 'slru', 'memory', 'cache', '清空', '释放', '内存', '缓存', 'メモリ'],
            actionId: 'clear-ram-cache' as const,
          },
        ]
      : []),
    {
      id: 'act-reopen-onboarding',
      kind: 'action',
      label: t('settings.quickSearch.actionReopenOnboarding'),
      description: t('settings.onboarding.title'),
      badge: badgeAction,
      keywords: ['onboarding', 'guide', 'wizard', 'setup', 'welcome', '引导', '首次', '重开', '向导', 'ガイド', '初回'],
      actionId: 'reopen-onboarding',
    },
  ]
}

function buildProfileItems(
  t: TranslateFn,
  profiles: readonly ProfileInfo[],
  currentProfileId: string,
  displayProfileName: (profile: ProfileInfo) => string,
): QuickSearchItem[] {
  const badgeAccount = t('settings.quickSearch.badgeAccount')
  const hint = t('settings.quickSearch.switchAccountHint')
  const items: QuickSearchItem[] = []

  for (const profile of profiles) {
    if (profile.id === currentProfileId) continue
    const name = displayProfileName(profile)
    items.push({
      id: `profile-${profile.id}`,
      kind: 'profile',
      label: name,
      description: hint,
      badge: badgeAccount,
      keywords: ['account', 'profile', 'switch', '账号', '切换', 'アカウント', name],
      profileId: profile.id,
      color: profile.color,
    })
  }

  return items
}

export function buildQuickSearchIndex(params: BuildQuickSearchIndexParams): QuickSearchItem[] {
  const {
    t,
    profiles,
    currentProfileId,
    isMac,
    isWindows = false,
    isGreeEntry,
    engineConnected,
    language = 'zh',
    displayProfileName,
  } = params

  return [
    ...buildSettingsSectionItems(t, isGreeEntry, language === 'zh', isWindows),
    ...buildPanelTabItems(t, isMac),
    ...buildQuickActionItems(t, engineConnected),
    ...buildProfileItems(t, profiles, currentProfileId, displayProfileName),
  ]
}

interface PreparedQuickSearchItem {
  item: QuickSearchItem
  label: string
  labelCompact: string
  desc: string
  descCompact: string
  keywords: readonly string[]
  keywordsCompact: readonly string[]
}

const COMPACT_RE = /[\s-]+/g
const preparedIndexCache = new WeakMap<
  readonly QuickSearchItem[],
  readonly PreparedQuickSearchItem[]
>()

function toCompact(text: string): string {
  return text.replace(COMPACT_RE, '')
}

function getPreparedItems(
  items: readonly QuickSearchItem[],
): readonly PreparedQuickSearchItem[] {
  const cached = preparedIndexCache.get(items)
  if (cached) return cached

  const prepared = items.map((item): PreparedQuickSearchItem => {
    const label = item.label.toLowerCase()
    const desc = item.description.toLowerCase()
    const keywords = item.keywords.map((k) => k.toLowerCase())
    const keywordsCompact: string[] = []
    for (const k of keywords) {
      const compact = toCompact(k)
      if (compact !== k) {
        keywordsCompact.push(compact)
      }
    }
    return {
      item,
      label,
      labelCompact: toCompact(label),
      desc,
      descCompact: toCompact(desc),
      keywords,
      keywordsCompact,
    }
  })

  preparedIndexCache.set(items, prepared)
  return prepared
}

export function filterQuickSearchItems(
  items: readonly QuickSearchItem[],
  rawQuery: string,
  limit = 12,
): QuickSearchItem[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) {
    return items.slice(0, limit)
  }

  const tokens = query.split(/\s+/).filter(Boolean)
  const prepared = getPreparedItems(items)
  const scored: Array<{ item: QuickSearchItem; score: number }> = []

  for (const entry of prepared) {
    let totalScore = 0
    let matchedAll = true

    for (const tok of tokens) {
      const tokCompact = toCompact(tok)
      if (entry.label === tok) {
        totalScore += 100
      } else if (entry.label.startsWith(tok)) {
        totalScore += 60
      } else if (entry.label.includes(tok)) {
        totalScore += 40
      } else if (entry.keywords.some((k) => k === tok)) {
        totalScore += 32
      } else if (entry.keywords.some((k) => k.includes(tok))) {
        totalScore += 20
      } else if (tokCompact && entry.labelCompact.includes(tokCompact)) {
        totalScore += 18
      } else if (
        tokCompact &&
        ((tokCompact !== tok && entry.keywords.some((k) => k.includes(tokCompact))) ||
          entry.keywordsCompact.some((k) => k.includes(tokCompact)))
      ) {
        totalScore += 14
      } else if (entry.desc.includes(tok) || (tokCompact && entry.descCompact.includes(tokCompact))) {
        totalScore += 10
      } else {
        matchedAll = false
        break
      }
    }

    if (matchedAll) {
      scored.push({ item: entry.item, score: totalScore })
    }
  }

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((entry) => entry.item)
}
