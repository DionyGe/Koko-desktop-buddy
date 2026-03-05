const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aniyaOnboarding', {
  setConfig: (key, value) => ipcRenderer.invoke('dashboard-set-config', key, value),
  complete: () => ipcRenderer.send('onboarding-complete'),
  skip: () => ipcRenderer.send('onboarding-skip'),
  openExternal: (url) => ipcRenderer.send('open-external', url),
});
