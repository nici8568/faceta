// Автообновление через релизы GitHub.
// Windows и Linux (AppImage): обновление скачивается само, ставится по кнопке.
// macOS без подписи Apple: автоустановка невозможна (macOS её не пропустит),
// поэтому показываем «Доступна версия X» и открываем страницу скачивания.
const { app, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const pkg = require('../../package.json');

function releasesUrl() {
  try {
    const yml = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
    const owner = (yml.match(/^owner:\s*(\S+)/m) || [])[1];
    const repo = (yml.match(/^repo:\s*(\S+)/m) || [])[1];
    if (owner && repo) return `https://github.com/${owner}/${repo}/releases/latest`;
  } catch (e) { /* нет файла — сборка не из релиза */ }
  return null;
}

function setupUpdater({ send, stopAll, enabled }) {
  let autoUpdater = null;
  try { ({ autoUpdater } = require('electron-updater')); } catch (e) { /* ignore */ }
  const url = releasesUrl();
  const supported = app.isPackaged && autoUpdater && url;
  const manual = (process.platform === 'darwin' && !(pkg.faceta && pkg.faceta.macAutoUpdate))
    || (process.platform === 'linux' && !process.env.APPIMAGE);
  let state = { status: 'idle', current: app.getVersion() };
  let timer = null;
  const emit = (s) => { state = Object.assign({ current: app.getVersion() }, s); send('update', state); };

  if (supported) {
    autoUpdater.autoDownload = !manual;
    autoUpdater.autoInstallOnAppQuit = false; // ставим только по кнопке, когда закрыты все профили
    autoUpdater.logger = null;
    autoUpdater.on('update-available', (i) => emit({ status: manual ? 'available' : 'downloading', version: i.version, percent: 0 }));
    autoUpdater.on('update-not-available', () => emit({ status: 'latest' }));
    autoUpdater.on('download-progress', (p) => emit({ status: 'downloading', version: state.version, percent: Math.round(p.percent) }));
    autoUpdater.on('update-downloaded', (i) => emit({ status: 'ready', version: i.version }));
    autoUpdater.on('error', () => { if (state.status === 'checking') emit({ status: 'error' }); });
  }

  const check = () => {
    if (!supported) return;
    if (['downloading', 'ready'].includes(state.status)) return;
    emit({ status: 'checking' });
    autoUpdater.checkForUpdates().catch(() => emit({ status: 'error' }));
  };
  const setEnabled = (on) => {
    clearTimeout(timer); clearInterval(timer);
    if (on && supported) { timer = setTimeout(() => { check(); timer = setInterval(check, 6 * 3600 * 1000); }, 4000); }
  };
  setEnabled(enabled);

  return {
    supported: !!supported,
    state: () => state,
    check,
    setEnabled,
    async install() {
      if (state.status === 'ready') {
        await stopAll();
        setImmediate(() => autoUpdater.quitAndInstall(false, true));
      } else if (state.status === 'available' && url) {
        shell.openExternal(url);
      }
    },
  };
}

module.exports = { setupUpdater };
