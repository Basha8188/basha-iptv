const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bashaDesktop', {
  isElectron: true,
  getDeviceInfo: () => ipcRenderer.invoke('basha:get-device-info'),
  toggleFullscreen: () => ipcRenderer.invoke('basha:toggle-fullscreen'),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('basha:set-always-on-top', flag),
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
