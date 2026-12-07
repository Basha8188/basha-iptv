const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bashaDesktop', {
  isElectron: true,
  getDeviceInfo: () => ipcRenderer.invoke('basha:get-device-info'),
  toggleFullscreen: () => ipcRenderer.invoke('basha:toggle-fullscreen'),
  setFullscreen: (flag) => ipcRenderer.invoke('basha:set-fullscreen', flag),
  minimizeWindow: () => ipcRenderer.invoke('basha:minimize-window'),
  closeWindow: () => ipcRenderer.invoke('basha:close-window'),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('basha:set-always-on-top', flag),
  discoverTvs: () => ipcRenderer.invoke('basha:discover-tvs'),
  castToDlna: (payload) => ipcRenderer.invoke('basha:cast-dlna', payload),
  openChromeCast: (payload) => ipcRenderer.invoke('basha:open-chrome-cast', payload),
  onCastReceived: (cb) => {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('basha:cast-received', listener);
    return () => ipcRenderer.removeListener('basha:cast-received', listener);
  },
  onPlaylistReceived: (cb) => {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('basha:playlist-received', listener);
    return () => ipcRenderer.removeListener('basha:playlist-received', listener);
  },
});