const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aniya', {
  // Receive notifications from main process (HTTP server / daily script)
  onNotify: (callback) => {
    ipcRenderer.removeAllListeners('notify');
    ipcRenderer.on('notify', (event, data) => callback(data));
  },

  // Receive scene changes from desktop monitor
  onSceneChanged: (callback) => {
    ipcRenderer.removeAllListeners('scene-changed');
    ipcRenderer.on('scene-changed', (event, data) => callback(data));
  },

  // Chat with Anya via LLM Bridge (returns Promise<string>)
  chatWithAnya: (message) => {
    return ipcRenderer.invoke('chat', message);
  },

  // Receive streaming chat chunks from LLM
  onChatStream: (callback) => {
    ipcRenderer.removeAllListeners('chat-stream');
    ipcRenderer.on('chat-stream', (event, data) => callback(data));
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
});
