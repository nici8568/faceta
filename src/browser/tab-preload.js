// Выполняется в каждой странице и каждом фрейме до скриптов сайта.
// Получает настройки профиля и запускает подмену в «главном мире» страницы.
const { contextBridge, ipcRenderer } = require('electron');

try {
  const data = ipcRenderer.sendSync('fp:config');
  if (data && data.src) {
    // eslint-disable-next-line no-new-func
    const runner = new Function('cfg', `return (${data.src})(cfg);`);
    const log = contextBridge.executeInMainWorld({ func: runner, args: [data.cfg] });
    if (data.debug && log && log.length) console.warn('[Faceta]', log);
  }
} catch (e) {
  console.error('[Faceta] fingerprint injection failed', e);
}
