const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('attacker',{invoke:(channel,action,args={})=>ipcRenderer.invoke(channel,action,args)});
