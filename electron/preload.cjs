const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('soundlens', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  testAI: (draft) => ipcRenderer.invoke('ai:test', draft),
  getMediaSnapshot: () => ipcRenderer.invoke('media:get'),
  analyzeTrack: (track, options) => ipcRenderer.invoke('track:analyze', track, options || {}),
  bindTrack: (track, songId) => ipcRenderer.invoke('track:bind', track, songId),
  searchNetease: (query) => ipcRenderer.invoke('netease:search', query),
  getPlayerState: () => ipcRenderer.invoke('player:state'),
  controlPlayer: (payload) => ipcRenderer.invoke('player:control', payload || {}),
  onMediaUpdate: (callback) => {
    const handler = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on('media:update', handler);
    return () => ipcRenderer.removeListener('media:update', handler);
  },
  onMaximizedChange: (callback) => {
    const handler = (_event, value) => callback(Boolean(value));
    ipcRenderer.on('window:maximized-changed', handler);
    return () => ipcRenderer.removeListener('window:maximized-changed', handler);
  },
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  windowIsMaximized: () => ipcRenderer.invoke('window:isMaximized'),
});
