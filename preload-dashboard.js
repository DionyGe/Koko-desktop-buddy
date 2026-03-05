const { contextBridge, ipcRenderer } = require('electron');

// Track previous callbacks per channel to avoid clobbering unrelated listeners
let _prevProfileUpdateCallback = null;
let _prevConfigChangedCallback = null;

contextBridge.exposeInMainWorld('aniyaDashboard', {
  // Profile data (affinity, mood, scene, tasks, today stats, discoveries)
  getProfileData: () => ipcRenderer.invoke('dashboard-get-profile'),

  // Config (all values + schema + groups)
  getConfigAll: () => ipcRenderer.invoke('dashboard-get-config'),

  // Set a config value
  setConfig: (key, value) => ipcRenderer.invoke('dashboard-set-config', key, value),

  // Live push updates
  onProfileUpdate: (callback) => {
    if (_prevProfileUpdateCallback) ipcRenderer.removeListener('dashboard-profile-update', _prevProfileUpdateCallback);
    _prevProfileUpdateCallback = (event, data) => callback(data);
    ipcRenderer.on('dashboard-profile-update', _prevProfileUpdateCallback);
  },

  onConfigChanged: (callback) => {
    if (_prevConfigChangedCallback) ipcRenderer.removeListener('dashboard-config-changed', _prevConfigChangedCallback);
    _prevConfigChangedCallback = (event, data) => callback(data);
    ipcRenderer.on('dashboard-config-changed', _prevConfigChangedCallback);
  },

  // Window controls
  closeWindow: () => ipcRenderer.send('dashboard-close'),
});
