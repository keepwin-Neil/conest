const {contextBridge, ipcRenderer} = require('electron');

function observe(channel, callback) {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld(
  'motionPet',
  Object.freeze({
    testing: process.argv.includes('--conest-motion-check'),
    read: () => ipcRenderer.invoke('motion-pet:read'),
    onState: callback => observe('motion-pet:state', callback),
    onPointer: callback => observe('motion-pet:pointer', callback),
    onCue: callback => observe('motion-pet:cue', callback),
    geometry: payload => ipcRenderer.send('motion-pet:geometry', payload),
    action: action => ipcRenderer.invoke('motion-pet:action', action),
  })
);
