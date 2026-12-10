const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('automato', {
  command: (command, args) => ipcRenderer.invoke('automato:command', command, args),
  bounds: value => ipcRenderer.send('automato:bounds', value),
  choose: () => ipcRenderer.invoke('automato:choose'),
  attach: filePath => ipcRenderer.invoke('automato:attach', filePath),
  folder: type => ipcRenderer.invoke('automato:folder', type),
  openExternal: url => ipcRenderer.invoke('automato:open-external', url),
  resize: (action, token) => ipcRenderer.invoke('automato:resize', action, token),
  closeAppearance: () => ipcRenderer.invoke('automato:appearance-close'),
  storageInfo: () => ipcRenderer.invoke('automato:storage-info'),
  chooseStorage: () => ipcRenderer.invoke('automato:storage-choose'),
  saveStorage: folder => ipcRenderer.invoke('automato:storage-save', folder),
  retryStorage: () => ipcRenderer.invoke('automato:storage-retry'),
  openStorage: () => ipcRenderer.invoke('automato:storage-open'),
  getFilePath: file => (webUtils && webUtils.getPathForFile ? webUtils.getPathForFile(file) : file?.path || ''),
  onSettingsTab: callback => {
    const fn = (_event, tab) => callback(tab);
    ipcRenderer.on('automato:settings-tab', fn);
    return () => ipcRenderer.removeListener('automato:settings-tab', fn);
  },
  onState: callback => {
    const fn = (_event, state) => callback(state);
    ipcRenderer.on('automato:state', fn);
    return () => ipcRenderer.removeListener('automato:state', fn);
  },
  onActivity: callback => {
    const fn = (_event, entries) => callback(entries);
    ipcRenderer.on('automato:activity', fn);
    return () => ipcRenderer.removeListener('automato:activity', fn);
  },
  onUiAction: callback => {
    const fn = (_event, action) => callback(action);
    ipcRenderer.on('automato:ui-action', fn);
    return () => ipcRenderer.removeListener('automato:ui-action', fn);
  }
});
