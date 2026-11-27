const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('studio',{
  invoke:(action,args={})=>ipcRenderer.invoke('studio:command',action,args),
  onNavigate:callback=>{const listener=(_event,value)=>callback(value);ipcRenderer.on('studio:navigate',listener);return()=>ipcRenderer.removeListener('studio:navigate',listener);},
  onChange:callback=>{const listener=()=>callback();ipcRenderer.on('studio:change',listener);return()=>ipcRenderer.removeListener('studio:change',listener);}
});
