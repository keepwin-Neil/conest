const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('studio', {
  invoke: (action, args = {}) => ipcRenderer.invoke('studio:command', action, args),
  onDraftClose: callback => {
    const listener = (_event, nonce) => callback(nonce);
    ipcRenderer.on('studio:drafts-before-close', listener);
    return () => ipcRenderer.removeListener('studio:drafts-before-close', listener);
  },
  onNavigate: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('studio:navigate', listener);
    return () => ipcRenderer.removeListener('studio:navigate', listener);
  },
  onChange: callback => {
    const listener = () => callback();
    ipcRenderer.on('studio:change', listener);
    return () => ipcRenderer.removeListener('studio:change', listener);
  },
  onTurnEvent: callback => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('studio:turn-event', listener);
    return () => ipcRenderer.removeListener('studio:turn-event', listener);
  },
});
