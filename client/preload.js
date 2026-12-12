const { contextBridge, ipcRenderer } = require('electron');
if (location.protocol === 'file:') contextBridge.exposeInMainWorld('mafia', { join: l => ipcRenderer.invoke('join', l) });
