const { contextBridge, ipcRenderer } = require('electron');

// Track previous callbacks per channel to avoid clobbering unrelated listeners
let _prevNotifyCallback = null;
let _prevSceneChangedCallback = null;
let _prevClaudeStatusCallback = null;
let _prevAgentExpressCallback = null;

contextBridge.exposeInMainWorld('aniya', {
  // Receive notifications from main process (HTTP server / desktop monitor)
  onNotify: (callback) => {
    if (_prevNotifyCallback) ipcRenderer.removeListener('notify', _prevNotifyCallback);
    _prevNotifyCallback = (event, data) => callback(data);
    ipcRenderer.on('notify', _prevNotifyCallback);
  },

  // Receive scene changes from desktop monitor
  onSceneChanged: (callback) => {
    if (_prevSceneChangedCallback) ipcRenderer.removeListener('scene-changed', _prevSceneChangedCallback);
    _prevSceneChangedCallback = (event, data) => callback(data);
    ipcRenderer.on('scene-changed', _prevSceneChangedCallback);
  },

  // Toggle mouse passthrough (true = clicks pass through)
  setMousePassthrough: (passthrough) => {
    ipcRenderer.send('set-mouse-passthrough', passthrough);
  },

  // Move window by delta
  moveWindow: (deltaX, deltaY) => {
    ipcRenderer.send('move-window', { deltaX, deltaY });
  },

  // Center window on primary display
  centerWindow: () => {
    ipcRenderer.send('center-window');
  },

  // Text-to-speech via Fish Audio (returns Promise<string|null> temp file path)
  speak: (text) => {
    return ipcRenderer.invoke('tts-speak', text);
  },

  // Receive Claude Code work state changes
  onClaudeStatus: (callback) => {
    if (_prevClaudeStatusCallback) ipcRenderer.removeListener('claude-status', _prevClaudeStatusCallback);
    _prevClaudeStatusCallback = (event, data) => callback(data);
    ipcRenderer.on('claude-status', _prevClaudeStatusCallback);
  },

  // Receive direct expression/bubble/particle commands from agent API
  onAgentExpress: (callback) => {
    if (_prevAgentExpressCallback) ipcRenderer.removeListener('agent-express', _prevAgentExpressCallback);
    _prevAgentExpressCallback = (event, data) => callback(data);
    ipcRenderer.on('agent-express', _prevAgentExpressCallback);
  },

  getLastMood: () => ipcRenderer.invoke('get-last-mood'),
  saveMood: (data) => ipcRenderer.invoke('save-mood', data),

  // Character config
  getCharacterConfig: () => ipcRenderer.invoke('get-character-config'),

  // Language config for i18n
  getLanguage: () => ipcRenderer.invoke('get-language'),

  // First-launch onboarding flag
  getOnboarded: () => ipcRenderer.invoke('get-onboarded'),
  setOnboarded: () => ipcRenderer.invoke('set-onboarded'),
});
