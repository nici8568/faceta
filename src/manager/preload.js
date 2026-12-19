const { contextBridge, ipcRenderer } = require('electron');

const call = (ch) => (...a) => ipcRenderer.invoke('mgr:' + ch, ...a);
contextBridge.exposeInMainWorld('api', {
  info: call('info'), list: call('list'), create: call('new'), save: call('save'), remove: call('delete'),
  check: call('check'), launch: call('launch'), stop: call('stop'), exportProfile: call('export'), importProfiles: call('import'),
  vpnParse: call('vpn-parse'), vpnFile: call('vpn-file'), vpnSubscription: call('vpn-subscription'),
  settings: call('settings'), updateCheck: call('update-check'), updateInstall: call('update-install'),
  onUpdate: (fn) => ipcRenderer.on('update', (e, st) => fn(st)),
  onStatus: (fn) => ipcRenderer.on('status', (e, ids) => fn(ids)),
});
