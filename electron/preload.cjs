const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bashaDesktop', {
  isElectron: true,
  getLegacyStorage: () => ipcRenderer.invoke('basha:legacy-storage'),
  getDeviceInfo: () => ipcRenderer.invoke('basha:get-device-info'),
  armReceiver: () => ipcRenderer.invoke('basha:arm-receiver'),
  acknowledgePlaylist: (id, ok) => ipcRenderer.invoke('basha:playlist-result', { id, ok }),
  toggleFullscreen: () => ipcRenderer.invoke('basha:toggle-fullscreen'),
  setFullscreen: (flag) => ipcRenderer.invoke('basha:set-fullscreen', flag),
  minimizeWindow: () => ipcRenderer.invoke('basha:minimize-window'),
  closeWindow: () => ipcRenderer.invoke('basha:close-window'),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('basha:set-always-on-top', flag),
  discoverTvs: () => ipcRenderer.invoke('basha:discover-tvs'),
  getStalkerJson: (payload) => ipcRenderer.invoke('basha:stalker-json', payload),
  castToDlna: (payload) => ipcRenderer.invoke('basha:cast-dlna', payload),
  controlDlna: (payload) => ipcRenderer.invoke('basha:control-dlna', payload),
  castToGoogle: payload => ipcRenderer.invoke('basha:cast-google', payload),
  controlGoogleCast: command => ipcRenderer.invoke('basha:google-cast-control', command),
  getGoogleCastStatus: () => ipcRenderer.invoke('basha:google-cast-get-status'),
  onGoogleCastStatus: callback => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('basha:google-cast-status', listener);
    return () => ipcRenderer.removeListener('basha:google-cast-status', listener);
  },
  onCastReceived: (cb) => {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('basha:cast-received', listener);
    return () => ipcRenderer.removeListener('basha:cast-received', listener);
  },
  onPlaylistReceived: (cb) => {
    const listener = (_event, payload, id) => cb(payload, id);
    ipcRenderer.on('basha:playlist-received', listener);
    return () => ipcRenderer.removeListener('basha:playlist-received', listener);
  },
});