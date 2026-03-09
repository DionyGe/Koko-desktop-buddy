const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settingsAPI', {
  getConfigAll: () => ipcRenderer.invoke('get-config-all'),
  setConfig: (key, value) => ipcRenderer.invoke('set-config', key, value),
  getLanguage: () => ipcRenderer.invoke('get-language'),
});
