// Менеджер профилей: список, редактирование, проверка прокси, запуск.
const { app, BrowserWindow, ipcMain, session, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const store = require('../shared/store');
const Schema = require('../shared/schema');
const Presets = require('../shared/presets');
const { ipCheck, proxyRules } = require('../shared/ipcheck');
const { setupUpdater } = require('./updater');
const os = require('os');
const tor = require('../browser/tor');
const { createBridge } = require('../browser/bridge');
const vpnLib = require('../browser/vpn');
const { net } = require('electron');

module.exports = function runManager(BASE) {
  app.setPath('userData', path.join(BASE, 'manager'));
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }

  let win = null;
  const running = new Map(); // id -> child process

  const settingsFile = path.join(BASE, 'settings.json');
  const readSettings = () => { try { return Object.assign({ autoUpdate: true }, JSON.parse(fs.readFileSync(settingsFile, 'utf8'))); } catch (e) { return { autoUpdate: true }; } };
  const writeSettings = (v) => { fs.mkdirSync(BASE, { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(v, null, 2)); };
  let updater = null;

  // закрыть все запущенные профили (перед установкой обновления)
  function stopAll() {
    return Promise.all([...running.values()].map((child) => new Promise((resolve) => {
      child.once('exit', resolve);
      child.kill();
      setTimeout(resolve, 5000);
    })));
  }

  const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };
  const status = () => send('status', [...running.keys()]);

  function normalize(p) {
    const out = Object.assign(Schema.defaults(), p);
    if (!p.networkMode && p.proxyType !== undefined) { out.networkMode = Schema.netMode(p); if (p.strictNetwork === undefined) out.strictNetwork = false; }
    if (!out.id) out.id = crypto.randomBytes(6).toString('hex');
    if (!out.seed) out.seed = Presets.newSeed();
    if (!out.fontsList) out.fontsList = Presets.FONTS[out.os || 'windows'].join('\n');
    return out;
  }

  async function check(p) {
    const ses = session.fromPartition('ipcheck-' + crypto.randomBytes(4).toString('hex'));
    const rules = proxyRules(p);
    let bridge = null;
    let vpn = null;
    let vpnTmp = null;
    if (Schema.netMode(p) === 'vpn') {
      vpnTmp = path.join(os.tmpdir(), 'faceta-vpncheck-' + crypto.randomBytes(4).toString('hex'));
      vpn = await vpnLib.startXray(p.vpnConfig, vpnTmp);
      bridge = await createBridge({ host: '127.0.0.1', port: vpn.socksPort });
      await ses.setProxy({ proxyRules: `http://127.0.0.1:${bridge.port}` });
    } else if (rules && p.proxyType === 'socks5') {
      bridge = await createBridge({ host: String(p.proxyHost).trim(), port: Number(p.proxyPort), user: p.proxyUser, pass: p.proxyPass });
      await ses.setProxy({ proxyRules: `http://127.0.0.1:${bridge.port}` });
    } else if (rules) await ses.setProxy({ proxyRules: rules, proxyBypassRules: p.proxyBypass || '' });
    else await ses.setProxy({ mode: 'direct' });
    let info;
    try { info = await ipCheck(ses, { user: p.proxyUser, pass: p.proxyPass }); } finally {
      if (bridge) bridge.close();
      if (vpn) vpn.stop();
      if (vpnTmp) setTimeout(() => { try { fs.rmSync(vpnTmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } }, 1500);
    }
    const locale = Presets.COUNTRY_LOCALE[info.countryCode] || 'en-US';
    return Object.assign(info, { locale, languages: Presets.languagesFor(locale), viaProxy: !!rules || !!vpn });
  }

  function launch(p) {
    if (running.has(p.id)) return;
    const args = app.isPackaged ? [] : [app.getAppPath()];
    args.push(`--profile=${p.id}`);
    if (app.commandLine.hasSwitch('no-sandbox')) args.push('--no-sandbox');
    const env = Object.assign({}, process.env);
    if (process.platform !== 'win32') {
      env.TZ = p.timezone;
      const lc = String(p.locale || 'en-US').replace('-', '_');
      env.LANG = `${lc}.UTF-8`;
      env.LANGUAGE = `${lc}:${lc.split('_')[0]}`;
    }
    const child = spawn(process.execPath, args, { env, stdio: process.env.FACETA_DEBUG ? 'inherit' : 'ignore', detached: false });
    running.set(p.id, child);
    child.on('exit', () => { running.delete(p.id); status(); });
    status();
  }

  ipcMain.handle('mgr:info', () => ({
    torAvailable: tor.available(),
    xrayAvailable: !!vpnLib.xrayPath(),
    chrome: process.versions.chrome, electron: process.versions.electron, platform: process.platform, dataDir: BASE,
    version: app.getVersion(), settings: readSettings(),
    update: updater ? updater.state() : null, updateSupported: updater ? updater.supported : false,
  }));
  ipcMain.handle('mgr:settings', (e, patch) => {
    const v = Object.assign(readSettings(), patch || {});
    writeSettings(v);
    if (updater) updater.setEnabled(v.autoUpdate);
    return v;
  });
  ipcMain.handle('mgr:update-check', () => { if (updater) updater.check(); });
  ipcMain.handle('mgr:update-install', async () => {
    if (!updater) return;
    if (running.size && updater.state().status === 'ready') {
      const r = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Закрыть профили и обновить', 'Позже'], defaultId: 0, cancelId: 1,
        message: 'Для установки обновления нужно закрыть все запущенные профили.',
      });
      if (r.response !== 0) return;
    }
    await updater.install();
  });
  ipcMain.handle('mgr:list', () => store.list(BASE));
  ipcMain.handle('mgr:new', (e, os) => normalize(Presets.randomize(Object.assign(Schema.defaults(), { os: os || 'windows' }))));
  const PIN = ['torPinnedExit', 'torPinnedIp', 'torPinnedCountry', 'torPinnedCity'];
  ipcMain.handle('mgr:save', (e, p) => {
    const n = normalize(p);
    // закреплённый узел Tor записывает окно браузера; менеджер его не затирает, если не попросили сменить
    const disk = store.readRaw(BASE).find((x) => x.id === n.id);
    if (n.torUnpin) for (const k of PIN) n[k] = '';
    else if (disk) for (const k of PIN) n[k] = disk[k] || '';
    delete n.torUnpin;
    store.save(BASE, n);
    return n;
  });
  ipcMain.handle('mgr:delete', async (e, id) => {
    const r = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Удалить', 'Отмена'], defaultId: 1, cancelId: 1,
      message: 'Удалить профиль?', detail: 'Будут удалены настройки профиля и все его данные: cookies, история, кэш. Отменить нельзя.',
    });
    if (r.response !== 0) return false;
    if (running.has(id)) running.get(id).kill();
    store.remove(BASE, id);
    return true;
  });
  ipcMain.handle('mgr:check', async (e, p) => {
    try { return { ok: true, info: await check(p) }; } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('mgr:launch', async (e, p) => {
    let n = normalize(p);
    let info = null;
    let warning = null;
    const mode = Schema.netMode(n);
    // в режиме Tor и для одноразовой личности гео определяет сам профиль после подключения
    if (n.autoGeo && mode !== 'tor' && mode !== 'vpn' && n.identityMode !== 'ephemeral') {
      try {
        info = await check(n);
        n = Object.assign(n, {
          timezone: info.timezone || n.timezone, locale: info.locale, languages: info.languages,
          latitude: info.lat, longitude: info.lon,
        });
      } catch (err) {
        warning = 'Не удалось определить гео по IP (' + err.message + '). Запущено с сохранёнными настройками.';
      }
    }
    store.save(BASE, n);
    launch(n);
    return { profile: n, info, warning };
  });
  ipcMain.handle('mgr:vpn-parse', (e, text) => {
    try { const r = vpnLib.parseVpn(text); return { ok: true, kind: r.kind, label: r.label }; } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('mgr:vpn-file', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'WireGuard / ключ VPN', extensions: ['conf', 'txt'] }, { name: 'Все файлы', extensions: ['*'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const st = fs.statSync(r.filePaths[0]);
    if (st.size > 200000) return null;
    return fs.readFileSync(r.filePaths[0], 'utf8');
  });
  // подписка скачивается напрямую (это твой VPN-сервис), без прокси
  ipcMain.handle('mgr:vpn-subscription', async (e, url) => {
    try {
      if (!/^https?:\/\//i.test(String(url || '').trim())) throw new Error('ссылка подписки должна начинаться с https://');
      const res = await net.fetch(String(url).trim(), { headers: { 'User-Agent': 'v2rayN/7.0' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const list = vpnLib.parseSubscription(await res.text());
      if (!list.length) throw new Error('в подписке нет поддерживаемых ключей');
      return { ok: true, list };
    } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('mgr:stop', (e, id) => { if (running.has(id)) running.get(id).kill(); });
  ipcMain.handle('mgr:export', async (e, p) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: `${(p.name || 'profile').replace(/[^\p{L}\d _.-]/gu, '')}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return false;
    const copy = Object.assign({}, p);
    delete copy.id;
    fs.writeFileSync(r.filePath, JSON.stringify(copy, null, 2), 'utf8');
    return true;
  });
  ipcMain.handle('mgr:import', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled) return [];
    const out = [];
    for (const f of r.filePaths) {
      try {
        const data = JSON.parse(fs.readFileSync(f, 'utf8'));
        for (const p of Array.isArray(data) ? data : [data]) {
          const n = normalize(Object.assign({}, p, { id: '' }));
          store.save(BASE, n);
          out.push(n);
        }
      } catch (err) { /* пропускаем битые файлы */ }
    }
    return out;
  });

  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());

  // остатки одноразовых профилей (если процесс не успел их удалить)
  try {
    for (const d of fs.readdirSync(os.tmpdir())) {
      if (d.startsWith('faceta-eph-') || d.startsWith('faceta-vpncheck-')) { try { fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true }); } catch (e) { /* занято */ } }
    }
  } catch (e) { /* ignore */ }

  app.whenReady().then(() => {
    try { session.defaultSession.setSpellCheckerEnabled(false); session.defaultSession.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/'); } catch (e) { /* ignore */ }
    win = new BrowserWindow({
      width: 1180, height: 800, minWidth: 900, minHeight: 600, title: 'Faceta — профили',
      backgroundColor: '#15171c', autoHideMenuBar: true, icon: path.join(__dirname, '..', 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    win.removeMenu();
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.loadFile(path.join(__dirname, 'index.html'));
    updater = setupUpdater({ send, stopAll, enabled: readSettings().autoUpdate });
  });
};
