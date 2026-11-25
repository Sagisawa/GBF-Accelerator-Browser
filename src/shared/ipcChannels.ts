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
  LAYOUT_SET_ASPECT_MODE: 'layout:setAspectMode',

  // Sniffer & Packet Recorder
  RECORDER_GET_STATUS: 'recorder:getStatus',
  RECORDER_START: 'recorder:start',
  RECORDER_STOP: 'recorder:stop',
  RECORDER_CLEAR: 'recorder:clear',
  RECORDER_OPEN_DIR: 'recorder:openDir',
  RECORDER_EVENT: 'recorder:event',
} as const
