const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ui', {
  send: (cmd, arg) => ipcRenderer.send('ui', cmd, arg),
  on: (ch, fn) => {
    if (!['tabs', 'profile', 'focus-address', 'net'].includes(ch)) return;
    ipcRenderer.on(ch, (e, data) => fn(data));
  },
});
