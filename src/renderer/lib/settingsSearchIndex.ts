import type { ActiveRightTab, ProfileInfo } from '@shared/types'

export type SettingsSubTabId = 'general' | 'extensions' | 'maintenance'

export type QuickSearchActionId =
  | 'toggle-theme'
  | 'open-companion'
  | 'run-healthcheck'
  | 'clear-ram-cache'
  | 'reopen-onboarding'

export type QuickSearchItem =
  | {
      id: string
      kind: 'section'
      label: string
      description: string
      badge: string
      keywords: readonly string[]
      tab: ActiveRightTab
      subTab?: SettingsSubTabId
      sectionAnchor?: string
    }
  | {
      id: string
      kind: 'action'
      label: string
      description: string
      badge: string
      keywords: readonly string[]
      actionId: QuickSearchActionId
    }
  | {
      id: string
      kind: 'profile'
      label: string
      description: string
      badge: string
      keywords: readonly string[]
      profileId: string
      color: string
    }

export interface BuildQuickSearchIndexParams {
  t: (key: string, params?: Record<string, string | number>) => string
  profiles: readonly ProfileInfo[]
  currentProfileId: string
  isMac: boolean
  isGreeEntry: boolean
  engineConnected: boolean
  displayProfileName: (profile: ProfileInfo) => string
}

export function buildQuickSearchIndex(params: BuildQuickSearchIndexParams): QuickSearchItem[] {
  const { t, profiles, currentProfileId, isMac, isGreeEntry, engineConnected, displayProfileName } =
    params

  const badgeGeneral = t('settings.quickSearch.badgeGeneral')
  const badgeExtensions = t('settings.quickSearch.badgeExtensions')
  const badgeMaintenance = t('settings.quickSearch.badgeMaintenance')
  const badgeTab = t('settings.quickSearch.badgeTab')
  const badgeAction = t('settings.quickSearch.badgeAction')
  const badgeAccount = t('settings.quickSearch.badgeAccount')

  const items: QuickSearchItem[] = [
    {
      id: 'sec-appearance',
      kind: 'section',
      label: t('settings.appearance.title'),
      description: `${t('settings.appearance.themeLabel')} · ${t('settings.appearance.languageLabel')} · ${t('settings.appearance.panelFontScaleLabel')}`,
      badge: badgeGeneral,
      keywords: [
        'theme',
        'dark',
        'light',
        'language',
        'font',
        'scale',
        'home',
        'entry',
        'steam',
        'gree',
        'web',
        'inline',
        'detached',
        '主题',
        '深色',
        '浅色',
        '语言',
        '字体',
        '字号',
        '入口',
        '首页',
        '面板',
        'テーマ',
        '言語',
        'フォント',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'appearance',
    },
    {
      id: 'sec-window',
      kind: 'section',
      label: t('settings.window.title'),
      description: `${t('settings.window.gameZoomLabel')} · ${t('settings.window.windowOpacityLabel')} · ${t('settings.window.alwaysOnTop', { shortcut: '' }).replace(/\s*\(\s*\)\s*$/, '')}`,
      badge: badgeGeneral,
      keywords: [
        'window',
        'zoom',
        'opacity',
        'transparent',
        'pin',
        'top',
        'background',
        'throttle',
        'overlay',
        'unfocused',
        '窗口',
        '缩放',
        '透明',
        '置顶',
        '后台',
        '节流',
        '失焦',
        'ウィンドウ',
        '透明度',
        '最前面',
        'バックグラウンド',
        '非アクティブ',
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
        'topbar',
        'chrome',
        'address',
        'url',
        'bookmark',
        'search',
        'google',
        'bing',
        '顶栏',
        '地址栏',
        '书签栏',
        '搜索',
        '关键词',
        '上部バー',
        'アドレスバー',
        'ブックマーク',
        '検索',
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
        'toolbar',
        'topbar',
        'titlebar',
        'customize',
        'mute',
        'pin',
        'drag',
        'button',
        '顶部栏',
        '顶栏',
        '工具栏',
        '自定义',
        '静音',
        '置顶',
        '拖动',
        'ボタン',
        'ミュート',
        'ツールバー',
        'カスタマイズ',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'topToolbar',
    },
    {
      id: 'sec-immersive',
      kind: 'section',
      label: t('settings.window.immersiveModeLabel', { shortcut: '' }).replace(/\s*\(\s*\)\s*$/, ''),
      description: t('settings.window.immersiveTriggerLabel'),
      badge: badgeGeneral,
      keywords: [
        'immersive',
        'fullscreen',
        'hover',
        'delay',
        'handle',
        'drag',
        'toolbar',
        '沉浸',
        '全屏',
        '悬停',
        '延迟',
        '把手',
        '顶栏',
        '没入',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'immersive',
    },
    {
      id: 'sec-companion',
      kind: 'section',
      label: t('settings.window.multiWindowCardTitle'),
      description: `${t('settings.window.windowAutoSnapEnabled')} · ${t('settings.window.companionStartPageLabel')}`,
      badge: badgeGeneral,
      keywords: [
        'companion',
        'dock',
        'dual',
        'split',
        'snap',
        'multi',
        '伴随',
        '双开',
        '多窗口',
        '吸附',
        '停靠',
        'コンパニオン',
        '吸着',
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
        'boss',
        'hotkey',
        'shortcut',
        'raid',
        'paste',
        'clipboard',
        '老板键',
        '救援码',
        '参战',
        '自动粘贴',
        '快捷键',
        'ボスキー',
        '救援ID',
      ],
      tab: 'experimental',
      subTab: 'general',
      sectionAnchor: 'interaction',
    },
    ...(isGreeEntry
      ? [
          {
            id: 'sec-gree-touch',
            kind: 'section' as const,
            label: t('settings.greeTouch.title'),
            description: t('settings.greeTouch.modeLabel'),
            badge: badgeGeneral,
            keywords: ['gree', 'touch', 'mobile', 'sp', 'canvas', '触摸', '仿真', 'タッチ'],
            tab: 'experimental' as const,
            subTab: 'general' as const,
            sectionAnchor: 'gree-touch',
          },
          {
            id: 'sec-gree-focus',
            kind: 'section' as const,
            label: t('settings.greeFocus.title'),
            description: t('settings.greeFocus.badge'),
            badge: badgeGeneral,
            keywords: ['gree', 'focus', 'audio', 'bgm', 'sound', '焦点', '音频', '声音', '音声'],
            tab: 'experimental' as const,
            subTab: 'general' as const,
            sectionAnchor: 'gree-focus',
          },
        ]
      : []),
    {
      id: 'sec-userscripts',
      kind: 'section',
      label: t('settings.userscripts.title'),
      description: t('settings.subTabs.extensions'),
      badge: badgeExtensions,
      keywords: ['userscript', 'tampermonkey', 'script', 'gm', 'clipboard', '用户脚本', '脚本', 'スクリプト'],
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
      keywords: ['extension', 'chrome', 'mv3', 'unpacked', 'addon', '扩展', '插件', '拡張'],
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
      keywords: ['raid', 'animation', 'css', 'skip', 'fps', '动画', '展开', '演出', 'アニメ'],
      tab: 'experimental',
      subTab: 'extensions',
      sectionAnchor: 'raid-anim',
    },
    {
      id: 'sec-update',
      kind: 'section',
      label: t('settings.update.title'),
      description: t('settings.subTabs.maintenance'),
      badge: badgeMaintenance,
      keywords: ['update', 'release', 'version', 'download', 'dmg', 'zip', '更新', '版本', '升级', 'アップデート'],
      tab: 'experimental',
      subTab: 'maintenance',
      sectionAnchor: 'update',
    },
    {
      id: 'sec-data-backup',
      kind: 'section',
      label: t('settings.dataManagement.title'),
      description: t('settings.subTabs.maintenance'),
      badge: badgeMaintenance,
      keywords: ['backup', 'export', 'import', 'reset', 'json', 'data', '备份', '导出', '导入', '重置', 'データ'],
      tab: 'experimental',
      subTab: 'maintenance',
      sectionAnchor: 'data-backup',
    },
    {
      id: 'sec-onboarding',
      kind: 'section',
      label: t('settings.onboarding.title'),
      description: t('settings.onboarding.reopen'),
      badge: badgeMaintenance,
      keywords: ['onboarding', 'guide', 'wizard', 'setup', '引导', '向导', 'ガイド'],
      tab: 'experimental',
      subTab: 'maintenance',
      sectionAnchor: 'onboarding',
    },
    // Top-level panel tabs for instant navigation
    {
      id: 'tab-tarou',
      kind: 'section',
      label: t('tabs.tarou'),
      description: t('tabs.tarouTitle'),
      badge: badgeTab,
      keywords: ['tarou', 'extension', 'sound', '太郎', '提醒', '通知', 'タロウ'],
      tab: 'tarou',
    },
    {
      id: 'tab-accelerator',
      kind: 'section',
      label: t('tabs.accelerator'),
      description: t('tabs.acceleratorTitle'),
      badge: badgeTab,
      keywords: [
        'accelerator',
        'proxy',
        'cache',
        'ram',
        'slru',
        'log',
        'sse',
        'acgpower',
        'ca',
        '加速',
        '代理',
        '缓存',
        '日志',
        '高速化',
        'プロキシ',
        'キャッシュ',
      ],
      tab: 'accelerator',
    },
    {
      id: 'tab-bookmarks',
      kind: 'section',
      label: t('tabs.bookmarks'),
      description: t('tabs.bookmarksTitle'),
      badge: badgeTab,
      keywords: ['bookmark', 'bar', 'overlay', 'shortcut', '书签', '悬浮书签', 'ブックマーク'],
      tab: 'bookmarks',
    },
    {
      id: 'tab-floating-ball',
      kind: 'section',
      label: t('tabs.floatingBall'),
      description: t('tabs.floatingBallTitle'),
      badge: badgeTab,
      keywords: ['floating', 'ball', 'bubble', 'orb', '悬浮球', 'フローティング'],
      tab: 'floatingBall',
    },
    {
      id: 'tab-gestures',
      kind: 'section',
      label: t('tabs.gestures'),
      description: t('tabs.gesturesTitle'),
      badge: badgeTab,
      keywords: isMac
        ? ['gesture', 'mouse', 'trackpad', 'swipe', 'option', '手势', '触控板', '滑动', 'ジェスチャー']
        : ['gesture', 'mouse', 'right', 'trail', '手势', '鼠标', 'ジェスチャー'],
      tab: 'settings',
    },
    {
      id: 'tab-accounts',
      kind: 'section',
      label: t('tabs.accounts'),
      description: t('tabs.accountsTitle'),
      badge: badgeTab,
      keywords: [
        'account',
        'profile',
        'switch',
        'hibernate',
        'cookie',
        'session',
        'chips',
        'login',
        '账号',
        '多开',
        '休眠',
        '登录',
        'アカウント',
      ],
      tab: 'accounts',
    },
    // Quick Actions
    {
      id: 'act-toggle-theme',
      kind: 'action',
      label: t('settings.quickSearch.actionToggleTheme'),
      description: t('settings.appearance.themeLabel'),
      badge: badgeAction,
      keywords: ['theme', 'dark', 'light', 'toggle', '主题', '深色', '浅色', '切换', 'テーマ'],
      actionId: 'toggle-theme',
    },
    {
      id: 'act-open-companion',
      kind: 'action',
      label: t('settings.quickSearch.actionOpenCompanion'),
      description: t('toolbar.companion'),
      badge: badgeAction,
      keywords: ['companion', 'dual', 'window', '伴随', '双开', '新窗口', 'コンパニオン'],
      actionId: 'open-companion',
    },
    {
      id: 'act-healthcheck',
      kind: 'action',
      label: t('accelerator.healthCheck.title'),
      description: t('settings.quickSearch.actionHealthCheckDesc'),
      badge: badgeAction,
      keywords: [
        'health',
        'check',
        'diagnose',
        'network',
        'proxy',
        'ca',
        'cache',
        'repair',
        '体检',
        '诊断',
        '网络',
        '修复',
        '代理',
        '診断',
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
            keywords: ['clear', 'ram', 'memory', 'cache', '清空', '内存', '缓存', 'メモリ'],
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
      keywords: ['onboarding', 'guide', 'setup', '引导', '首次', 'ガイド'],
      actionId: 'reopen-onboarding',
    },
  ]

  for (const profile of profiles) {
    if (profile.id === currentProfileId) continue
    const name = displayProfileName(profile)
    items.push({
      id: `profile-${profile.id}`,
      kind: 'profile',
      label: name,
      description: t('settings.quickSearch.switchAccountHint'),
      badge: badgeAccount,
      keywords: ['account', 'profile', 'switch', '账号', '切换', 'アカウント', name],
      profileId: profile.id,
      color: profile.color,
    })
  }

  return items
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
  const scored: Array<{ item: QuickSearchItem; score: number }> = []

  for (const item of items) {
    const label = item.label.toLowerCase()
    const desc = item.description.toLowerCase()
    const kw = item.keywords.map((k) => k.toLowerCase())
    let totalScore = 0
    let matchedAll = true

    for (const tok of tokens) {
      if (label === tok) {
        totalScore += 100
      } else if (label.startsWith(tok)) {
        totalScore += 60
      } else if (label.includes(tok)) {
        totalScore += 40
      } else if (kw.some((k) => k === tok)) {
        totalScore += 32
      } else if (kw.some((k) => k.includes(tok))) {
        totalScore += 20
      } else if (desc.includes(tok)) {
        totalScore += 10
      } else {
        matchedAll = false
        break
      }
    }

    if (matchedAll) {
      scored.push({ item, score: totalScore })
    }
  }

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((entry) => entry.item)
}
