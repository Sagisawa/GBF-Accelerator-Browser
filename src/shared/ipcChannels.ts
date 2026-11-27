export const IPC_CHANNELS = {
  // Engine & Control Plane
  ENGINE_GET_INFO: 'engine:getInfo',
  ENGINE_CONTROL_REQUEST: 'engine:controlRequest',
  ENGINE_SELECT_CACHE_DIR: 'engine:selectCacheDir',
  ENGINE_OPEN_CONSOLE: 'engine:openConsole',
  ENGINE_GET_MANAGED_PROXY_STATE: 'engine:getManagedProxyState',
  ENGINE_SET_FOLLOW_SYSTEM_PROXY: 'engine:setFollowSystemProxy',
  ENGINE_REFRESH_SYSTEM_PROXY: 'engine:refreshSystemProxy',
  ENGINE_MANAGED_PROXY_CHANGED: 'engine:managedProxyChanged',
  ENGINE_SSE_STATUS: 'engine:sseStatus',
  ENGINE_SSE_LOG: 'engine:sseLog',

  // Navigation & Game View
  NAV_GO: 'nav:go',
  NAV_BACK: 'nav:back',
  NAV_RELOAD: 'nav:reload',
  NAV_TOGGLE_MUTE: 'nav:toggleMute',
  NAV_TOGGLE_DEVTOOLS: 'nav:toggleDevTools',
  NAV_COPY_CURRENT_URL: 'nav:copyCurrentUrl',
  TOOLBAR_POPUP_MORE_MENU: 'toolbar:popupMoreMenu',
  TOOLBAR_POPUP_PROFILE_MENU: 'toolbar:popupProfileMenu',
  GAME_URL_CHANGED: 'game:urlChanged',
  GAME_STATE_CHANGED: 'game:stateChanged',

  // Layout
  LAYOUT_GET_STATE: 'layout:getState',
  LAYOUT_SET_RIGHT_WIDTH: 'layout:setRightWidth',
  LAYOUT_SET_DRAGGING: 'layout:setDragging',
  LAYOUT_SET_ACTIVE_TAB: 'layout:setActiveTab',
  LAYOUT_TOGGLE_RIGHT_COLLAPSE: 'layout:toggleRightCollapse',
  LAYOUT_TOGGLE_MOBAGE_BAR: 'layout:toggleMobageBar',
  LAYOUT_TOGGLE_GBF_SUBMENU: 'layout:toggleGbfSubmenu',
  LAYOUT_SET_TAROU_MANAGE: 'layout:setTarouManage',
  LAYOUT_SET_SKIP_RAID_ANIM_CSS: 'layout:setSkipRaidAnimCss',
  LAYOUT_SET_GAME_ZOOM: 'layout:setGameZoom',
  LAYOUT_TOGGLE_ALWAYS_ON_TOP: 'layout:toggleAlwaysOnTop',
  GAME_METRICS_CHANGED: 'game:metricsChanged',

  // Companion Window
  COMPANION_OPEN_URL: 'companion:openUrl',
  COMPANION_CLOSE_ALL: 'companion:closeAll',

  // App Settings, Onboarding & Global Boss Key
  APP_GET_META: 'app:getMeta',
  APP_OPEN_REPO: 'app:openRepo',
  APP_GET_SETTINGS: 'app:getSettings',
  APP_COMPLETE_ONBOARDING: 'app:completeOnboarding',
  APP_SET_THEME: 'app:setTheme',
  APP_SET_LANGUAGE: 'app:setLanguage',
  APP_UPDATE_BOSS_KEY: 'app:updateBossKey',
  APP_SETTINGS_CHANGED: 'app:settingsChanged',

  // Multi-Profile Management
  PROFILE_LIST: 'profile:list',
  PROFILE_CREATE: 'profile:create',
  PROFILE_RENAME: 'profile:rename',
  PROFILE_DELETE: 'profile:delete',
  PROFILE_OPEN: 'profile:open',
  PROFILE_SWITCH: 'profile:switch',
  PROFILE_LIST_CHANGED: 'profile:listChanged',

  // Unified Window Docking
  DOCK_GET_STATE: 'dock:getState',
  DOCK_SET_TAROU_POPUP_MODE: 'dock:setTarouPopupMode',
  DOCK_SET_PROFILE_WINDOW_MODE: 'dock:setProfileWindowMode',
  DOCK_SET_COMPANION_MODE: 'dock:setCompanionMode',
  DOCK_STATE_CHANGED: 'dock:stateChanged',

  // Tarou Extension Compatibility Host
  TAROU_GET_STATUS: 'tarou:getStatus',
  TAROU_SELECT_DIR: 'tarou:selectDir',
  TAROU_SET_ENABLED: 'tarou:setEnabled',
  TAROU_RELOAD: 'tarou:reload',
  TAROU_OPEN_VIEW: 'tarou:openView',
  TAROU_STATUS_CHANGED: 'tarou:statusChanged',
  TAROU_NOTIFICATION: 'tarou:notification',

  // Mouse Gestures
  GESTURE_GET_CONFIG: 'gesture:getConfig',
  GESTURE_UPDATE_CONFIG: 'gesture:updateConfig',
  GESTURE_RESET_CONFIG: 'gesture:resetConfig',
  GESTURE_CONFIG_CHANGED: 'gesture:configChanged',
  GESTURE_POINTER_EVENT: 'gesture:pointerEvent',
  GESTURE_OVERLAY_FRAME: 'gesture:overlayFrame',

  // Floating Bookmarks
  BOOKMARK_GET_STATE: 'bookmark:getState',
  BOOKMARK_UPDATE_CONFIG: 'bookmark:updateConfig',
  BOOKMARK_SET_LIST: 'bookmark:setList',
  BOOKMARK_RESET_DEFAULTS: 'bookmark:resetDefaults',
  BOOKMARK_IMPORT_JSON: 'bookmark:importJson',
  BOOKMARK_EXPORT_JSON: 'bookmark:exportJson',
  BOOKMARK_STATE_CHANGED: 'bookmark:stateChanged',
  BOOKMARK_ACTIVATE_INDEX: 'bookmark:activateIndex',
  BOOKMARK_SET_HOVERED_INDEX: 'bookmark:setHoveredIndex',
  BOOKMARK_OVERLAY_SET_INTERACTIVE: 'bookmark:overlaySetInteractive',
  BOOKMARK_OVERLAY_CONTEXT_MENU: 'bookmark:overlayContextMenu',
  BOOKMARK_OPEN_MANAGER: 'bookmark:openManager',
  GAME_INPUT_FOCUS_CHANGED: 'game:inputFocusChanged',

  // Floating Ball (Quick Save & Return)
  FLOATING_BALL_GET_STATE: 'floatingBall:getState',
  FLOATING_BALL_GET_OVERLAY_SNAPSHOT: 'floatingBall:getOverlaySnapshot',
  FLOATING_BALL_UPDATE_CONFIG: 'floatingBall:updateConfig',
  FLOATING_BALL_ADD_BALL: 'floatingBall:addBall',
  FLOATING_BALL_UPDATE_BALL: 'floatingBall:updateBall',
  FLOATING_BALL_REMOVE_BALL: 'floatingBall:removeBall',
  FLOATING_BALL_SAVE_CURRENT_URL: 'floatingBall:saveCurrentUrl',
  FLOATING_BALL_NAVIGATE_SAVED: 'floatingBall:navigateSaved',
  FLOATING_BALL_CLEAR_SAVED_URL: 'floatingBall:clearSavedUrl',
  FLOATING_BALL_RESET_POSITION: 'floatingBall:resetPosition',
  FLOATING_BALL_COMMIT_POSITION: 'floatingBall:commitPosition',
  FLOATING_BALL_SET_INTERACTIVE: 'floatingBall:overlaySetInteractive',
  FLOATING_BALL_SET_DRAG_MODE: 'floatingBall:overlaySetDragMode',
  FLOATING_BALL_CONTEXT_MENU: 'floatingBall:overlayContextMenu',
  FLOATING_BALL_STATE_CHANGED: 'floatingBall:stateChanged',
  FLOATING_BALL_OVERLAY_SNAPSHOT: 'floatingBall:overlaySnapshot',
} as const
