export const IPC_CHANNELS = {
  // Engine & Control Plane
  ENGINE_GET_INFO: 'engine:getInfo',
  ENGINE_CONTROL_REQUEST: 'engine:controlRequest',
  ENGINE_SELECT_CACHE_DIR: 'engine:selectCacheDir',
  ENGINE_SSE_STATUS: 'engine:sseStatus',
  ENGINE_SSE_LOG: 'engine:sseLog',

  // Navigation & Game View
  NAV_GO: 'nav:go',
  NAV_BACK: 'nav:back',
  NAV_RELOAD: 'nav:reload',
  NAV_TOGGLE_MUTE: 'nav:toggleMute',
  NAV_TOGGLE_DEVTOOLS: 'nav:toggleDevTools',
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
  GAME_METRICS_CHANGED: 'game:metricsChanged',

  // Tarou Extension Compatibility Host
  TAROU_GET_STATUS: 'tarou:getStatus',
  TAROU_SELECT_DIR: 'tarou:selectDir',
  TAROU_SET_ENABLED: 'tarou:setEnabled',
  TAROU_RELOAD: 'tarou:reload',
  TAROU_OPEN_VIEW: 'tarou:openView',
  TAROU_STATUS_CHANGED: 'tarou:statusChanged',
  TAROU_NOTIFICATION: 'tarou:notification',
} as const
