const { contextBridge, ipcRenderer } = require('electron');

// Track previous callbacks per channel to avoid clobbering unrelated listeners
let _prevNotifyCallback = null;
let _prevSceneChangedCallback = null;
let _prevChatStreamCallback = null;
let _prevClaudeStatusCallback = null;
let _prevMousePositionCallback = null;
let _prevAffinityEventCallback = null;
let _prevOnboardingCompleteCallback = null;

contextBridge.exposeInMainWorld('aniya', {
  // Receive notifications from main process (HTTP server / daily script)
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

  // Chat with character via LLM Bridge (returns Promise<string>)
  chatWithAnya: (message) => {
    return ipcRenderer.invoke('chat', message);
  },

  // Receive streaming chat chunks from LLM
  onChatStream: (callback) => {
    if (_prevChatStreamCallback) ipcRenderer.removeListener('chat-stream', _prevChatStreamCallback);
    _prevChatStreamCallback = (event, data) => callback(data);
    ipcRenderer.on('chat-stream', _prevChatStreamCallback);
  },

  // Toggle mouse passthrough (true = clicks pass through)
  setMousePassthrough: (passthrough) => {
    ipcRenderer.send('set-mouse-passthrough', passthrough);
  },

  // Move window by delta
  moveWindow: (deltaX, deltaY) => {
    ipcRenderer.send('move-window', { deltaX, deltaY });
  },

  // Text-to-speech via Fish Audio (returns Promise<string|null> temp file path)
  speak: (text) => {
    return ipcRenderer.invoke('tts-speak', text);
  },

  // Speech-to-text via Groq Whisper (returns Promise<{text} | {error}>)
  transcribe: (audioBuffer) => {
    return ipcRenderer.invoke('stt-transcribe', audioBuffer);
  },

  // Check microphone permission (returns Promise<'granted'|'denied'|'restricted'>)
  checkMicPermission: () => {
    return ipcRenderer.invoke('stt-check-mic');
  },

  // Cancel in-flight chat stream
  cancelChat: () => ipcRenderer.invoke('chat-cancel'),

  // Clear chat history
  clearChat: () => ipcRenderer.invoke('chat-clear'),

  // Get persisted chat history
  getChatHistory: () => ipcRenderer.invoke('get-chat-history'),

  // Discovery system — read/write first-time interaction state
  getDiscoveries: () => {
    return ipcRenderer.invoke('get-discoveries');
  },
  saveDiscoveries: (discoveries) => {
    ipcRenderer.send('save-discoveries', discoveries);
  },

  // Receive Claude Code work state changes
  onClaudeStatus: (callback) => {
    if (_prevClaudeStatusCallback) ipcRenderer.removeListener('claude-status', _prevClaudeStatusCallback);
    _prevClaudeStatusCallback = (event, data) => callback(data);
    ipcRenderer.on('claude-status', _prevClaudeStatusCallback);
  },

  getLastMood: () => ipcRenderer.invoke('get-last-mood'),
  saveMood: (data) => ipcRenderer.invoke('save-mood', data),

  // Soul engine state persistence
  getSoulState: () => ipcRenderer.invoke('get-soul-state'),
  saveSoulState: (data) => ipcRenderer.invoke('save-soul-state', data),

  // Mouse position tracking for proximity sensing
  onMousePosition: (callback) => {
    if (_prevMousePositionCallback) ipcRenderer.removeListener('mouse-position', _prevMousePositionCallback);
    _prevMousePositionCallback = (event, data) => callback(data);
    ipcRenderer.on('mouse-position', _prevMousePositionCallback);
  },
  getDailySummary: () => ipcRenderer.invoke('get-daily-summary'),

  // Affinity XP reporting
  reportInteractionXp: (type) => ipcRenderer.send('affinity-interaction-xp', type),
  getAffinityLevel: () => ipcRenderer.invoke('get-affinity-level'),

  // Episodic memory
  getRecentEpisodes: (n) => ipcRenderer.invoke('get-recent-episodes', n),
  getMemoryGreeting: () => ipcRenderer.invoke('get-memory-greeting'),
  getMemoryBubble: (scene) => ipcRenderer.invoke('get-memory-bubble', scene),
  recordBehaviorChain: (data) => ipcRenderer.invoke('record-behavior-chain', data),

  // Character config
  getCharacterConfig: () => ipcRenderer.invoke('get-character-config'),

  // Receive affinity events (level-up, milestone)
  onAffinityEvent: (callback) => {
    if (_prevAffinityEventCallback) ipcRenderer.removeListener('affinity-event', _prevAffinityEventCallback);
    _prevAffinityEventCallback = (event, data) => callback(data);
    ipcRenderer.on('affinity-event', _prevAffinityEventCallback);
  },

  // Onboarding complete event
  onOnboardingComplete: (callback) => {
    if (_prevOnboardingCompleteCallback) ipcRenderer.removeListener('onboarding-complete', _prevOnboardingCompleteCallback);
    _prevOnboardingCompleteCallback = () => callback();
    ipcRenderer.on('onboarding-complete', _prevOnboardingCompleteCallback);
  },
});
