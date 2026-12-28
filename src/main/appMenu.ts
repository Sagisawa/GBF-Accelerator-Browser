import { Menu, type MenuItemConstructorOptions } from 'electron'
import type { AppLanguage } from '@shared/types'

export interface MacAppMenuActions {
  appName: string
  language: AppLanguage
  onNavigateBack: () => void
  onNavigateForward: () => void
  onReloadGame: () => void
  onHardReloadGame?: () => void
  onFocusAddressBar?: () => void
  onToggleAlwaysOnTop?: () => void
  onResetWindowOpacity?: () => void
  onZoomIn: () => void
  onZoomOut: () => void
  onZoomReset: () => void
  onToggleDevTools: () => void
}

interface MenuLabels {
  about: string
  hide: string
  hideOthers: string
  unhide: string
  quit: string
  edit: string
  undo: string
  redo: string
  cut: string
  copy: string
  paste: string
  selectAll: string
  view: string
  back: string
  forward: string
  reload: string
  hardReload: string
  focusAddressBar: string
  zoomIn: string
  zoomOut: string
  zoomReset: string
  devTools: string
  fullScreen: string
  window: string
  alwaysOnTop: string
  resetWindowOpacity: string
  minimize: string
  zoom: string
  close: string
  front: string
}

function getMenuLabels(language: AppLanguage, appName: string): MenuLabels {
  if (language === 'ja') {
    return {
      about: `${appName} について`,
      hide: `${appName} を隠す`,
      hideOthers: 'ほかを隠す',
      unhide: 'すべてを表示',
      quit: `${appName} を終了`,
      edit: '編集',
      undo: '取り消す',
      redo: 'やり直す',
      cut: '切り取り',
      copy: 'コピー',
      paste: '貼り付け',
      selectAll: 'すべてを選択',
      view: '表示',
      back: '戻る',
      forward: '進む',
      reload: 'ゲームを再読み込み',
      hardReload: 'ゲームをスーパーリロード（キャッシュ無視）',
      focusAddressBar: 'URL へ移動...',
      zoomIn: '拡大',
      zoomOut: '縮小',
      zoomReset: '実際のサイズ',
      devTools: '開発者ツールを切り替え',
      fullScreen: 'フルスクリーンにする',
      window: 'ウインドウ',
      alwaysOnTop: '常に手前に表示',
      resetWindowOpacity: 'ウィンドウ不透明度を 100% に戻す',
      minimize: 'しまう',
      zoom: '拡大/縮小',
      close: 'ウインドウを閉じる',
      front: 'すべてを手前に移動',
    }
  }
  if (language === 'en') {
    return {
      about: `About ${appName}`,
      hide: `Hide ${appName}`,
      hideOthers: 'Hide Others',
      unhide: 'Show All',
      quit: `Quit ${appName}`,
      edit: 'Edit',
      undo: 'Undo',
      redo: 'Redo',
      cut: 'Cut',
      copy: 'Copy',
      paste: 'Paste',
      selectAll: 'Select All',
      view: 'View',
      back: 'Back',
      forward: 'Forward',
      reload: 'Reload Game',
      hardReload: 'Hard Reload Game (Ignore Cache)',
      focusAddressBar: 'Go to URL...',
      zoomIn: 'Zoom In',
      zoomOut: 'Zoom Out',
      zoomReset: 'Actual Size',
      devTools: 'Toggle Developer Tools',
      fullScreen: 'Toggle Full Screen',
      window: 'Window',
      alwaysOnTop: 'Always on Top',
      resetWindowOpacity: 'Reset Window Opacity (100%)',
      minimize: 'Minimize',
      zoom: 'Zoom',
      close: 'Close Window',
      front: 'Bring All to Front',
    }
  }
  return {
    about: `关于 ${appName}`,
    hide: `隐藏 ${appName}`,
    hideOthers: '隐藏其他',
    unhide: '全部显示',
    quit: `退出 ${appName}`,
    edit: '编辑',
    undo: '撤销',
    redo: '重做',
    cut: '剪切',
    copy: '复制',
    paste: '粘贴',
    selectAll: '全选',
    view: '显示',
    back: '后退',
    forward: '前进',
    reload: '刷新游戏页',
    hardReload: '强制刷新游戏页（忽略缓存）',
    focusAddressBar: '跳转到网址...',
    zoomIn: '放大',
    zoomOut: '缩小',
    zoomReset: '重置缩放',
    devTools: '切换开发者工具',
    fullScreen: '进入/退出全屏幕',
    window: '窗口',
    alwaysOnTop: '窗口始终置顶',
    resetWindowOpacity: '恢复窗口 100% 不透明',
    minimize: '最小化',
    zoom: '缩放',
    close: '关闭窗口',
    front: '前置全部窗口',
  }
}

/**
 * Builds the macOS top application menu so standard Cocoa shortcuts
 * (Cmd+C/V/X/A/Z, Cmd+Q, Cmd+W, Cmd+M) and game navigation shortcuts work reliably.
 */
export function buildMacApplicationMenuTemplate(
  actions: MacAppMenuActions,
): MenuItemConstructorOptions[] {
  const L = getMenuLabels(actions.language, actions.appName)

  return [
    {
      label: actions.appName,
      submenu: [
        { role: 'about', label: L.about },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: L.hide },
        { role: 'hideOthers', label: L.hideOthers },
        { role: 'unhide', label: L.unhide },
        { type: 'separator' },
        { role: 'quit', label: L.quit },
      ],
    },
    {
      label: L.edit,
      submenu: [
        { role: 'undo', label: L.undo },
        { role: 'redo', label: L.redo },
        { type: 'separator' },
        { role: 'cut', label: L.cut },
        { role: 'copy', label: L.copy },
        { role: 'paste', label: L.paste },
        { role: 'selectAll', label: L.selectAll },
      ],
    },
    {
      label: L.view,
      submenu: [
        {
          label: L.back,
          accelerator: 'Cmd+[',
          click: () => actions.onNavigateBack(),
        },
        {
          label: L.forward,
          accelerator: 'Cmd+]',
          click: () => actions.onNavigateForward(),
        },
        {
          label: L.reload,
          accelerator: 'Cmd+R',
          click: () => actions.onReloadGame(),
        },
        ...(actions.onHardReloadGame
          ? [
              {
                label: L.hardReload,
                accelerator: 'Cmd+Shift+R',
                click: () => actions.onHardReloadGame?.(),
              } satisfies MenuItemConstructorOptions,
            ]
          : []),
        {
          label: L.focusAddressBar,
          accelerator: 'Cmd+D',
          click: () => actions.onFocusAddressBar?.(),
        },
        { type: 'separator' },
        {
          label: L.zoomIn,
          accelerator: 'Cmd+Plus',
          click: () => actions.onZoomIn(),
        },
        {
          label: L.zoomOut,
          accelerator: 'Cmd+-',
          click: () => actions.onZoomOut(),
        },
        {
          label: L.zoomReset,
          accelerator: 'Cmd+0',
          click: () => actions.onZoomReset(),
        },
        { type: 'separator' },
        {
          label: L.devTools,
          accelerator: 'Alt+Cmd+I',
          click: () => actions.onToggleDevTools(),
        },
        {
          role: 'togglefullscreen',
          label: L.fullScreen,
        },
      ],
    },
    {
      role: 'windowMenu',
      label: L.window,
      submenu: [
        { role: 'minimize', label: L.minimize },
        { role: 'zoom', label: L.zoom },
        {
          label: L.alwaysOnTop,
          accelerator: 'Cmd+T',
          click: () => actions.onToggleAlwaysOnTop?.(),
        },
        {
          label: L.resetWindowOpacity,
          accelerator: 'Cmd+Shift+O',
          click: () => actions.onResetWindowOpacity?.(),
        },
        { type: 'separator' },
        { role: 'front', label: L.front },
        { type: 'separator' },
        { role: 'close', label: L.close },
      ],
    },
  ]
}

export function installMacApplicationMenu(
  actions: MacAppMenuActions,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform !== 'darwin') return
  const menu = Menu.buildFromTemplate(buildMacApplicationMenuTemplate(actions))
  Menu.setApplicationMenu(menu)
}
