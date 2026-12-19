// Процесс браузера для одного профиля.
const { app, BrowserWindow, WebContentsView, session, ipcMain, Menu, dialog, clipboard, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('../shared/store');
const { derive } = require('../shared/derive');
const { ipCheck, proxyRules } = require('../shared/ipcheck');
const { attachCdp } = require('./cdp');
const { Adblock } = require('./adblock');
const { startTor } = require('./tor');
const { createBridge } = require('./bridge');
const { startXray } = require('./vpn');
const Schema = require('../shared/schema');
const Presets = require('../shared/presets');
const { acceptLanguageOf } = require('../shared/derive');
const os = require('os');
const { getDomain } = require('tldts-experimental');

const TOP = 78; // высота панели вкладок + адресной строки
const DEBUG = !!process.env.FACETA_DEBUG;

const SEARCH = {
  duckduckgo: 'https://duckduckgo.com/?q=',
  startpage: 'https://www.startpage.com/do/search?q=',
  brave: 'https://search.brave.com/search?q=',
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
  yandex: 'https://yandex.ru/search/?text=',
};

const WEBRTC_POLICY = {
  proxy_only: 'disable_non_proxied_udp',
  disable: 'disable_non_proxied_udp',
  public_only: 'default_public_interface_only',
  real: 'default',
};

module.exports = function runProfile(id, BASE) {
  const stored = store.readRaw(BASE).find((p) => p.id === id);
  if (!stored) { app.quit(); return; }
  let raw = Object.assign(Schema.defaults(), stored, { networkMode: Schema.netMode(stored) });
  if (stored.strictNetwork === undefined) raw.strictNetwork = !!stored.networkMode; // старые профили — без kill switch, как раньше

  // Одноразовая личность: новое железо и отпечаток, данные во временной папке
  const ephemeral = raw.identityMode === 'ephemeral';
  if (ephemeral) raw = Object.assign(Presets.randomize(raw), { clearOnExit: false });
  const dataDir = ephemeral ? fs.mkdtempSync(path.join(os.tmpdir(), 'faceta-eph-')) : path.join(BASE, 'profiles', id);
  app.setPath('userData', dataDir);
  if (!ephemeral && !app.requestSingleInstanceLock()) { app.quit(); return; }

  const netMode = raw.networkMode;
  const strict = raw.strictNetwork !== false && netMode !== 'direct';
  if (netMode === 'tor') raw.webrtc = 'disable'; // как в Tor Browser

  const cfg = derive(raw, process.versions.chrome);
  cfg.block3pCookies = raw.block3pCookies !== false;
  cfg.askPermissions = [
    ['geolocation', raw.geoMode], ['notifications', raw.permNotifications], ['camera', raw.permCamera],
    ['microphone', raw.permMicrophone], ['clipboard-read', raw.permClipboard], ['midi', raw.permOther],
  ].filter(([, m]) => m === 'ask').map(([n]) => n);
  const fpSrc = fs.readFileSync(path.join(__dirname, 'fingerprint.js'), 'utf8')
    .replace(/\nif \(typeof module[\s\S]*$/, '\n');

  // ---- ключи движка: до готовности приложения ----
  app.commandLine.appendSwitch('lang', cfg.locale);
  app.commandLine.appendSwitch('accept-lang', cfg.languages.join(','));
  app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
  // HTTP/3 (QUIC) идёт по UDP мимо прокси — выключаем
  app.commandLine.appendSwitch('disable-quic');
  // Kill switch: браузер не может сам резолвить DNS — все имена разрешает только Tor/прокси
  if (strict || netMode === 'tor') {
    const excl = ['localhost', '127.0.0.1', '[::1]'];
    const ph = String(raw.proxyHost || '').trim();
    if (netMode === 'proxy' && ph && !/^[\d.]+$|:/.test(ph)) excl.push(ph);
    app.commandLine.appendSwitch('host-resolver-rules', ['MAP * ~NOTFOUND', ...excl.map((h) => 'EXCLUDE ' + h)].join(' , '));
  }
  app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', WEBRTC_POLICY[raw.webrtc] || 'disable_non_proxied_udp');
  if (raw.realDpr) app.commandLine.appendSwitch('force-device-scale-factor', String(cfg.screen.dpr));
  app.userAgentFallback = cfg.userAgent;

  let win = null;
  const tabs = new Map();
  let activeId = null;
  let nextId = 1;
  let ipInfo = null;
  const decisions = new Map(); // origin|permission -> true/false (ответы на «Спрашивать»)
  let adblock = null;
  let tor = null;
  let bridge = null;
  let vpn = null;
  let netState = { state: 'connecting', percent: 0, text: '' };
  let adblockLast = raw.adblock && raw.adblock !== 'off' ? raw.adblock : 'ads';

  function sendUi(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }
  function profileInfo() {
    return { name: raw.name, ip: ipInfo, mode: netMode, staticIp, vpnLabel: vpn ? vpn.label : '', exit: raw.torExitCountry, ephemeral, tz: cfg.timezone, locale: cfg.locale, proxy: netMode !== 'direct' };
  }
  function setNet(st) { netState = Object.assign({ mode: netMode }, st); sendUi('net', netState); }

  function tabState(t) {
    const wc = t.view.webContents;
    return {
      id: t.id, title: wc.getTitle() || 'Новая вкладка', url: t.displayUrl !== undefined ? t.displayUrl : wc.getURL(),
      favicon: t.favicon || '', loading: wc.isLoading(),
      canBack: wc.navigationHistory.canGoBack(), canForward: wc.navigationHistory.canGoForward(),
      blocked: adblock ? adblock.count(wc.id) : 0,
      siteAllowed: adblock ? adblock.allowed(wc.getURL()) : false,
    };
  }
  function pushTabs() {
    sendUi('tabs', { tabs: [...tabs.values()].map(tabState), activeId, adblock: adblock ? adblock.level : 'off' });
  }
  let pushTimer = null;
  const pushSoon = () => { if (!pushTimer) pushTimer = setTimeout(() => { pushTimer = null; pushTabs(); }, 300); };

  function layout() {
    if (!win) return;
    const [w, h] = win.getContentSize();
    for (const t of tabs.values()) {
      t.view.setBounds({ x: 0, y: TOP, width: w, height: Math.max(0, h - TOP) });
      t.view.setVisible(t.id === activeId);
    }
  }

  const START_PAGE = path.join(__dirname, 'start.html');
  function homeUrl() { return raw.startUrl ? toUrl(raw.startUrl) : 'file://' + START_PAGE.replace(/\\/g, '/'); }

  function toUrl(input) {
    const s = String(input).trim();
    if (!s) return homeUrl();
    if (/^(https?|file|about|data|view-source):/i.test(s)) return s;
    if (/^[^\s]+\.[^\s]{2,}(\/.*)?$/.test(s) || /^localhost(:\d+)?(\/.*)?$/.test(s) || /^\d+\.\d+\.\d+\.\d+(:\d+)?/.test(s)) return 'https://' + s;
    return (SEARCH[raw.searchEngine] || SEARCH.duckduckgo) + encodeURIComponent(s);
  }

  async function createTab(url, activate = true) {
    const view = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, 'tab-preload.js'),
        sandbox: true, contextIsolation: true, nodeIntegration: false,
        nodeIntegrationInSubFrames: true, spellcheck: false,
      },
    });
    const t = { id: nextId++, view, favicon: '' };
    tabs.set(t.id, t);
    win.contentView.addChildView(view);
    const wc = view.webContents;
    wc.setWebRTCIPHandlingPolicy(WEBRTC_POLICY[raw.webrtc] || 'disable_non_proxied_udp');
    wc.setWindowOpenHandler(({ url: u }) => { createTab(u); return { action: 'deny' }; });
    const upd = () => pushTabs();
    wc.on('page-title-updated', upd);
    wc.on('did-start-loading', upd);
    wc.on('did-stop-loading', upd);
    wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument && adblock) adblock.resetCount(wc.id); });
    wc.on('did-navigate', () => { t.displayUrl = undefined; t.favicon = ''; upd(); });
    wc.on('did-navigate-in-page', upd);
    wc.on('page-favicon-updated', (e, icons) => { t.favicon = icons[0] || ''; upd(); });
    wc.on('did-fail-load', (e, code, desc, failedUrl, isMain) => {
      if (isMain && code !== -3) wc.executeJavaScript(`document.title=${JSON.stringify('Ошибка: ' + desc)};`).catch(() => {});
    });
    wc.on('context-menu', (e, params) => contextMenu(wc, params));
    if (DEBUG) wc.on('console-message', (e) => console.log('[page]', e.message));
    t.cdp = await attachCdp(wc, cfg, fpSrc); // открывает служебный about:blank
    if (activate) activate_(t.id);
    layout();
    wc.once('did-navigate', () => { try { wc.navigationHistory.clear(); } catch (e) { /* ignore */ } pushTabs(); });
    wc.loadURL(url || homeUrl()).catch(() => {});
    pushTabs();
    return t;
  }

  function activate_(tid) {
    if (!tabs.has(tid)) return;
    activeId = tid;
    layout();
    tabs.get(tid).view.webContents.focus();
    pushTabs();
  }

  function closeTab(tid) {
    const t = tabs.get(tid);
    if (!t) return;
    const order = [...tabs.keys()];
    const idx = order.indexOf(tid);
    win.contentView.removeChildView(t.view);
    try { t.view.webContents.close(); } catch (e) { /* ignore */ }
    tabs.delete(tid);
    if (!tabs.size) { win.close(); return; }
    if (activeId === tid) activate_(order[idx + 1] || order[idx - 1]);
    else pushTabs();
  }

  const active = () => (tabs.get(activeId) || {}).view;

  function contextMenu(wc, p) {
    const items = [];
    if (p.linkURL) {
      items.push({ label: 'Открыть ссылку в новой вкладке', click: () => createTab(p.linkURL, false) });
      items.push({ label: 'Копировать адрес ссылки', click: () => clipboard.writeText(p.linkURL) });
      items.push({ type: 'separator' });
    }
    if (p.srcURL && p.mediaType === 'image') {
      items.push({ label: 'Открыть картинку в новой вкладке', click: () => createTab(p.srcURL, false) });
      items.push({ label: 'Копировать адрес картинки', click: () => clipboard.writeText(p.srcURL) });
      items.push({ type: 'separator' });
    }
    if (p.isEditable) {
      items.push({ role: 'undo', label: 'Отменить' }, { role: 'redo', label: 'Повторить' }, { type: 'separator' },
        { role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Копировать' }, { role: 'paste', label: 'Вставить' },
        { role: 'selectAll', label: 'Выделить всё' }, { type: 'separator' });
    } else if (p.selectionText) {
      items.push({ role: 'copy', label: 'Копировать' },
        { label: `Искать «${p.selectionText.slice(0, 20)}${p.selectionText.length > 20 ? '…' : ''}»`, click: () => createTab(toUrl(p.selectionText)) },
        { type: 'separator' });
    }
    items.push(
      { label: 'Назад', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Вперёд', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Обновить', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'Исследовать элемент', click: () => wc.inspectElement(p.x, p.y) },
    );
    Menu.buildFromTemplate(items).popup({ window: win });
  }

  function buildMenu() {
    const a = (fn) => () => { const v = active(); if (v) fn(v.webContents); };
    const cycle = (d) => () => {
      const ids = [...tabs.keys()];
      const i = ids.indexOf(activeId);
      activate_(ids[(i + d + ids.length) % ids.length]);
    };
    const template = [
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      {
        label: 'Файл', submenu: [
          { label: 'Новая вкладка', accelerator: 'CmdOrCtrl+T', click: () => createTab() },
          { label: 'Закрыть вкладку', accelerator: 'CmdOrCtrl+W', click: () => closeTab(activeId) },
          { label: 'Адресная строка', accelerator: 'CmdOrCtrl+L', click: () => { win.webContents.focus(); sendUi('focus-address'); } },
          { type: 'separator' },
          { role: 'quit', label: 'Выход' },
        ],
      },
      { label: 'Правка', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      {
        label: 'Вид', submenu: [
          { label: 'Обновить', accelerator: 'CmdOrCtrl+R', click: a((wc) => wc.reload()) },
          { label: 'Обновить', accelerator: 'F5', visible: false, click: a((wc) => wc.reload()) },
          { label: 'Обновить без кэша', accelerator: 'CmdOrCtrl+Shift+R', click: a((wc) => wc.reloadIgnoringCache()) },
          { label: 'Назад', accelerator: 'Alt+Left', click: a((wc) => wc.navigationHistory.goBack()) },
          { label: 'Вперёд', accelerator: 'Alt+Right', click: a((wc) => wc.navigationHistory.goForward()) },
          { type: 'separator' },
          { label: 'Увеличить', accelerator: 'CmdOrCtrl+=', click: a((wc) => wc.setZoomLevel(wc.getZoomLevel() + 0.5)) },
          { label: 'Уменьшить', accelerator: 'CmdOrCtrl+-', click: a((wc) => wc.setZoomLevel(wc.getZoomLevel() - 0.5)) },
          { label: 'Сбросить масштаб', accelerator: 'CmdOrCtrl+0', click: a((wc) => wc.setZoomLevel(0)) },
          { type: 'separator' },
          { label: 'Следующая вкладка', accelerator: 'Ctrl+Tab', click: cycle(1) },
          { label: 'Предыдущая вкладка', accelerator: 'Ctrl+Shift+Tab', click: cycle(-1) },
          { type: 'separator' },
          { label: 'Инструменты разработчика', accelerator: 'F12', click: a((wc) => wc.toggleDevTools()) },
          { role: 'togglefullscreen', label: 'Полный экран' },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  // ---- разрешения сайтов ----
  const PERM_LABEL = {
    geolocation: 'доступ к геолокации', notifications: 'показ уведомлений', camera: 'доступ к камере',
    microphone: 'доступ к микрофону', 'clipboard-read': 'чтение буфера обмена', midi: 'доступ к MIDI', other: 'особое разрешение',
  };
  function modeFor(permission, details) {
    switch (permission) {
      case 'geolocation': return raw.geoMode;
      case 'notifications': return raw.permNotifications;
      case 'clipboard-read': return raw.permClipboard;
      case 'clipboard-sanitized-write': case 'fullscreen': case 'pointerLock': case 'keyboardLock': case 'window-management': return 'allow';
      case 'media': {
        const types = (details && details.mediaTypes) || [];
        const modes = [];
        if (types.includes('video')) modes.push(raw.permCamera);
        if (types.includes('audio')) modes.push(raw.permMicrophone);
        if (!modes.length) modes.push(raw.permCamera, raw.permMicrophone);
        return modes.includes('block') ? 'block' : modes.includes('ask') ? 'ask' : 'allow';
      }
      default: return raw.permOther;
    }
  }
  function permLabel(permission, details) {
    if (permission === 'media') {
      const t = (details && details.mediaTypes) || [];
      return t.includes('video') && t.includes('audio') ? 'доступ к камере и микрофону' : t.includes('video') ? PERM_LABEL.camera : PERM_LABEL.microphone;
    }
    return PERM_LABEL[permission] || `${PERM_LABEL.other} (${permission})`;
  }
  function originOf(u) { try { return new URL(u).origin; } catch (e) { return String(u || ''); } }

  // сторонний ли запрос относительно открытой страницы (для блока сторонних cookies)
  const siteOf = (u) => { try { const h = new URL(u).hostname; return getDomain(h) || h; } catch (e) { return ''; } };
  function isThirdParty(d) {
    if (!raw.block3pCookies || d.resourceType === 'mainFrame') return false;
    let top = '';
    try { if (d.webContents) top = d.webContents.getURL(); } catch (e) { /* ignore */ }
    if (!top || !/^https?:/.test(top)) return false;
    return siteOf(top) !== siteOf(d.url);
  }

  function setupSession() {
    const ses = session.defaultSession;
    ses.setUserAgent(cfg.userAgent, cfg.acceptLanguage);
    // Electron сам скачивает словари проверки орфографии с серверов Google — отключаем
    try { ses.setSpellCheckerEnabled(false); ses.setSpellCheckerLanguages([]); ses.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/'); } catch (e) { /* ignore */ }

    const brandList = (list) => list.map((b) => `"${b.brand}";v="${b.version}"`).join(', ');
    const hints = {
      'sec-ch-ua': brandList(cfg.uaMeta.brands),
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': `"${cfg.uaMeta.platform}"`,
      'sec-ch-ua-platform-version': `"${cfg.uaMeta.platformVersion}"`,
      'sec-ch-ua-arch': `"${cfg.uaMeta.architecture}"`,
      'sec-ch-ua-bitness': `"${cfg.uaMeta.bitness}"`,
      'sec-ch-ua-model': '""',
      'sec-ch-ua-wow64': '?0',
      'sec-ch-ua-full-version': `"${cfg.uaMeta.fullVersion}"`,
      'sec-ch-ua-full-version-list': brandList(cfg.uaMeta.fullVersionList),
    };
    const extra = String(raw.extraHeaders || '').split(/\r?\n/).map((l) => l.match(/^\s*([^:\s]+)\s*:\s*(.*)$/)).filter(Boolean);

    ses.webRequest.onBeforeSendHeaders((d, cb) => {
      const h = d.requestHeaders;
      for (const k of Object.keys(h)) {
        const lk = k.toLowerCase();
        if (lk === 'user-agent') h[k] = cfg.userAgent;
        else if (lk === 'accept-language') h[k] = cfg.acceptLanguage;
        else if (hints[lk] !== undefined) h[k] = hints[lk];
      }
      if (!Object.keys(h).some((k) => k.toLowerCase() === 'accept-language')) h['Accept-Language'] = cfg.acceptLanguage;
      if (isThirdParty(d)) for (const k of Object.keys(h)) if (k.toLowerCase() === 'cookie') delete h[k];
      if (raw.dnt) h.DNT = '1';
      if (raw.gpc) h['Sec-GPC'] = '1';
      for (const m of extra) h[m[1]] = m[2];
      cb({ requestHeaders: h });
    });
    // В Electron на событие может быть только один обработчик, поэтому всё в одном месте
    adblock = new Adblock(ses, proxyAuth, BASE);
    adblock.setWhitelist(raw.adblockWhitelist);
    adblock.setCustom(raw.adblockCustom);
    adblock.onCount = (wcId) => { const v = active(); if (v && v.webContents.id === wcId) pushSoon(); };
    ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
      if (raw.blockImages && d.resourceType === 'image') return cb({ cancel: true });
      adblock.onBeforeRequest(d, cb);
    });
    ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (d, cb) => {
      let changed = false;
      if (d.responseHeaders && isThirdParty(d)) {
        for (const k of Object.keys(d.responseHeaders)) if (k.toLowerCase() === 'set-cookie') { delete d.responseHeaders[k]; changed = true; }
      }
      adblock.onHeadersReceived(d, (res) => {
        if (res && res.responseHeaders) cb(res);
        else if (res && res.cancel) cb(res);
        else cb(changed ? { responseHeaders: d.responseHeaders } : {});
      });
    });

    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      const mode = modeFor(permission, details);
      if (mode === 'allow') return true;
      if (mode === 'block') return false;
      return decisions.get(originOf(requestingOrigin) + '|' + permission) === true;
    });
    ses.setPermissionRequestHandler(async (wc, permission, cb, details) => {
      const mode = modeFor(permission, details);
      if (mode !== 'ask') return cb(mode === 'allow');
      const origin = originOf(details.requestingUrl || (wc && wc.getURL()));
      const key = origin + '|' + permission;
      if (decisions.has(key)) return cb(decisions.get(key));
      const r = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Разрешить', 'Запретить'], defaultId: 1, cancelId: 1,
        message: `${origin} запрашивает ${permLabel(permission, details)}`,
        detail: permission === 'geolocation' ? `Сайт получит координаты из профиля: ${cfg.geo.latitude}, ${cfg.geo.longitude}` : '',
      });
      decisions.set(key, r.response === 0);
      cb(r.response === 0);
    });

    ses.on('will-download', (e, item) => {
      item.once('done', (ev, state) => { if (state === 'completed' && DEBUG) console.log('download', item.getSavePath()); });
    });
    return ses;
  }

  async function setupProxy(ses) {
    const rules = proxyRules(raw);
    if (rules) await ses.setProxy({ proxyRules: rules, proxyBypassRules: raw.proxyBypass || '' });
    else await ses.setProxy({ mode: 'direct' });
    return rules;
  }

  const proxyAuth = { user: raw.proxyUser, pass: '' };
  app.on('login', (e, wc, details, authInfo, cb) => {
    if (authInfo.isProxy && proxyAuth.user) { e.preventDefault(); cb(proxyAuth.user, proxyAuth.pass); }
  });

  // ---- IPC от панели вкладок ----
  const fromUi = (e) => win && e.sender === win.webContents;
  ipcMain.on('fp:config', (e) => {
    const isTab = [...tabs.values()].some((t) => t.view.webContents === e.sender);
    e.returnValue = isTab ? { cfg, src: fpSrc, debug: DEBUG } : null;
  });
  ipcMain.on('ui', (e, cmd, arg) => {
    if (!fromUi(e)) return;
    const v = active();
    const wc = v && v.webContents;
    switch (cmd) {
      case 'ready': pushTabs(); sendUi('profile', profileInfo()); sendUi('net', netState); break;
      case 'net-retry': connect(); break;
      case 'tor-newnym': newCircuit(); break;
      case 'new': createTab(); break;
      case 'close': closeTab(arg); break;
      case 'switch': activate_(arg); break;
      case 'navigate': if (wc) { const t = tabs.get(activeId); t.displayUrl = undefined; wc.loadURL(toUrl(arg)).catch(() => {}); wc.focus(); } break;
      case 'back': if (wc) wc.navigationHistory.goBack(); break;
      case 'forward': if (wc) wc.navigationHistory.goForward(); break;
      case 'reload': if (wc) wc.reload(); break;
      case 'stop': if (wc) wc.stop(); break;
      case 'home': if (wc) wc.loadURL(homeUrl()).catch(() => {}); break;
      case 'open': createTab(toUrl(arg)); break;
      case 'adblock-toggle': {
        const next = adblock.level === 'off' ? adblockLast : 'off';
        if (next !== 'off') adblockLast = next;
        raw.adblock = next;
        store.update(BASE, id, { adblock: next });
        adblock.setLevel(next).then(() => { pushTabs(); if (wc) wc.reload(); });
        pushTabs();
        break;
      }
      case 'adblock-site': {
        if (!wc) break;
        let host = '';
        try { host = new URL(wc.getURL()).hostname.replace(/^www\./, ''); } catch (err) { break; }
        if (!host) break;
        const list = adblock.whitelist.slice();
        const i = list.findIndex((d) => host === d || host.endsWith('.' + d));
        if (i >= 0) list.splice(i, 1); else list.push(host);
        raw.adblockWhitelist = list.join('\n');
        adblock.setWhitelist(raw.adblockWhitelist);
    adblock.setCustom(raw.adblockCustom);
        store.update(BASE, id, { adblockWhitelist: raw.adblockWhitelist });
        wc.reload();
        pushTabs();
        break;
      }
      default: break;
    }
  });

  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  let clearing = false;
  app.on('before-quit', (e) => {
    if (!raw.clearOnExit || clearing) return;
    e.preventDefault();
    clearing = true;
    const ses = session.defaultSession;
    Promise.all([ses.clearStorageData(), ses.clearCache(), ses.clearAuthCache()]).finally(() => app.quit());
  });
  app.on('window-all-closed', () => app.quit());

  // ---- подключение к сети: Tor / прокси / напрямую ----
  let ses = null;
  let connecting = false;

  function applyGeo(info) {
    if (!info || info.error) return;
    const locale = Presets.COUNTRY_LOCALE[info.countryCode] || cfg.locale;
    const languages = Presets.languagesFor(locale).split(',');
    Object.assign(cfg, {
      timezone: info.timezone || cfg.timezone, locale, languages, acceptLanguage: acceptLanguageOf(languages),
      geo: Object.assign({}, cfg.geo, { latitude: Number(info.lat) || cfg.geo.latitude, longitude: Number(info.lon) || cfg.geo.longitude }),
    });
    ses.setUserAgent(cfg.userAgent, cfg.acceptLanguage);
    if (!ephemeral) {
      store.update(BASE, id, { timezone: cfg.timezone, locale, languages: languages.join(','), latitude: cfg.geo.latitude, longitude: cfg.geo.longitude });
    }
  }

  // Tor с любой страной выхода: страна меняется постоянно — как Tor Browser: UTC, английский, без геолокации
  function torUniformGeo() {
    const languages = ['en-US', 'en'];
    Object.assign(cfg, { timezone: 'UTC', locale: 'en-US', languages, acceptLanguage: acceptLanguageOf(languages), geo: Object.assign({}, cfg.geo, { mode: 'block' }) });
    raw.geoMode = 'block';
    ses.setUserAgent(cfg.userAgent, cfg.acceptLanguage);
  }

  // ---- постоянный IP в Tor: закреплённый выходной узел ----
  const staticIp = netMode === 'tor' && !!raw.torStaticIp && !ephemeral;
  async function ensurePinned(forceNew) {
    const exclude = [];
    let lost = false;
    const old = { ip: raw.torPinnedIp, fp: raw.torPinnedExit };
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!raw.torPinnedExit || forceNew) {
        setNet({ state: 'connecting', percent: 100, text: 'Выбираю постоянный выходной узел…' });
        if (forceNew && raw.torPinnedExit) exclude.push(raw.torPinnedExit);
        const r = await tor.pickExit(raw.torExitCountry, exclude);
        raw.torPinnedExit = r.fp;
        forceNew = false;
      }
      await tor.setExit(raw.torPinnedExit);
      if (bridge) bridge.newIdentity();
      setNet({ state: 'connecting', percent: 100, text: 'Проверка IP…' });
      let info;
      try { info = await ipCheck(ses, proxyAuth); } catch (err) { info = { error: err.message }; }
      if (!info.error) {
        Object.assign(raw, { torPinnedIp: info.ip, torPinnedCountry: info.countryCode, torPinnedCity: info.city || '' });
        store.update(BASE, id, { torPinnedExit: raw.torPinnedExit, torPinnedIp: info.ip, torPinnedCountry: info.countryCode, torPinnedCity: info.city || '' });
        if (lost && old.ip && old.ip !== info.ip && win) {
          // окно вкладки перекрывает панель, поэтому сообщаем системным окном
          dialog.showMessageBox(win, { type: 'info', message: 'Постоянный IP сменился', detail: `Прежний выходной узел Tor (${old.ip}) больше недоступен. Закреплён новый постоянный IP: ${info.ip}.` });
        }
        return info;
      }
      // узел недоступен (ушёл из сети) — выбираем другой
      if (old.fp && raw.torPinnedExit === old.fp) lost = true;
      exclude.push(raw.torPinnedExit);
      raw.torPinnedExit = '';
    }
    throw new Error('Не удалось закрепить выходной узел Tor: выходные узлы не отвечают. Попробуй позже или выбери другую страну.');
  }

  async function connect() {
    if (connecting) return;
    connecting = true;
    try {
      if (tor) { tor.stop(); tor = null; }
      if (bridge) { bridge.close(); bridge = null; }
      if (vpn) { vpn.stop(); vpn = null; }
      if (strict && netMode === 'proxy') {
        if (!proxyRules(raw)) throw new Error('Не заполнен прокси, а kill switch запрещает работу без него. Укажи прокси в менеджере профилей.');
        if (raw.proxyType === 'socks4') throw new Error('SOCKS4 раскрывает DNS-запросы. Выбери SOCKS5 или HTTP(S).');
      }
      if (netMode === 'tor') {
        setNet({ state: 'connecting', percent: 0, text: 'Запуск Tor…' });
        tor = await startTor({
          dataDir: path.join(app.getPath('userData'), 'tor'),
          exitCountry: raw.torExitCountry, exitRelay: staticIp ? raw.torPinnedExit : '', bridges: raw.torBridges, bridgeLines: raw.torBridgeLines,
          onProgress: (percent, text) => setNet({ state: 'connecting', percent, text }),
        });
        bridge = await createBridge({ host: '127.0.0.1', port: tor.socksPort }, { isolate: raw.torPerSite !== false });
        await ses.setProxy({ proxyRules: `http://127.0.0.1:${bridge.port}` });
        if (!raw.torExitCountry && !staticIp) torUniformGeo();
      } else if (netMode === 'vpn') {
        setNet({ state: 'connecting', percent: 50, text: 'Подключение к VPN…' });
        vpn = await startXray(store.decrypt(raw.vpnConfig), path.join(app.getPath('userData'), 'vpn'));
        bridge = await createBridge({ host: '127.0.0.1', port: vpn.socksPort });
        await ses.setProxy({ proxyRules: `http://127.0.0.1:${bridge.port}` });
      } else if (netMode === 'proxy' && raw.proxyType === 'socks5') {
        // SOCKS5 через мост: поддержка логина/пароля и без «залипания» ошибок
        bridge = await createBridge({ host: String(raw.proxyHost).trim(), port: Number(raw.proxyPort), user: raw.proxyUser, pass: proxyAuth.pass });
        await ses.setProxy({ proxyRules: `http://127.0.0.1:${bridge.port}` });
      } else {
        await setupProxy(ses);
      }
      if (staticIp) {
        ipInfo = await ensurePinned(false);
      } else {
        setNet({ state: 'connecting', percent: 100, text: 'Проверка IP…' });
        try { ipInfo = await ipCheck(ses, proxyAuth); } catch (err) { ipInfo = { error: err.message }; }
      }
      if (DEBUG) console.log('[ip]', JSON.stringify(ipInfo));
      // сам прокси недоступен — дальше не идём; если недоступен только сервис проверки IP — работаем
      if (strict && ipInfo.error && netMode === 'proxy' && /PROXY|TUNNEL|407|SOCKS|логин/i.test(ipInfo.error)) {
        throw new Error('Прокси не отвечает: ' + ipInfo.error + '. Проверь адрес, порт и логин.');
      }
      if (ipInfo.error && netMode === 'vpn' && /TUNNEL|SOCKS|EMPTY|RESET|CLOSED|TIMED_OUT/i.test(ipInfo.error)) {
        throw new Error(`VPN-сервер (${vpn ? vpn.kind + ' · ' + vpn.label : ''}) не отвечает: ${ipInfo.error}. Проверь, что ключ действующий и подписка оплачена.`);
      }
      const torAnyExit = netMode === 'tor' && !raw.torExitCountry && !staticIp;
      if (raw.autoGeo && !torAnyExit && (netMode === 'tor' || netMode === 'vpn' || ephemeral)) applyGeo(ipInfo);
      await Promise.race([adblock.setLevel(raw.adblock), new Promise((r) => setTimeout(r, 10000))]);
      setNet({ state: 'ready' });
      sendUi('profile', profileInfo());
      if (!tabs.size) await createTab(raw.startUrl ? toUrl(raw.startUrl) : homeUrl());
    } catch (err) {
      if (tor) { tor.stop(); tor = null; }
      setNet({ state: 'error', text: err.message, tor: netMode === 'tor' });
      sendUi('profile', profileInfo());
    } finally {
      connecting = false;
    }
  }

  async function newCircuit() {
    if (!tor) return;
    try {
      ipInfo = null;
      sendUi('profile', profileInfo());
      if (staticIp) {
        ipInfo = await ensurePinned(true); // новый постоянный IP
      } else {
        await tor.newCircuit();
        if (bridge) bridge.newIdentity();
        await new Promise((r) => setTimeout(r, 1500));
        try { ipInfo = await ipCheck(ses, proxyAuth); } catch (err) { ipInfo = { error: err.message }; }
      }
      setNet({ state: 'ready' });
      if (raw.autoGeo && (raw.torExitCountry || staticIp)) {
        applyGeo(ipInfo);
        for (const t of tabs.values()) if (t.cdp) await t.cdp.reapply();
      }
      sendUi('profile', profileInfo());
      const v = active();
      if (v) v.webContents.reload();
    } catch (err) {
      ipInfo = { error: 'не удалось сменить цепочку: ' + err.message };
      sendUi('profile', profileInfo());
    }
  }

  app.on('will-quit', () => { if (bridge) bridge.close(); if (tor) tor.stop(); if (vpn) vpn.stop(); });
  if (ephemeral) {
    app.on('quit', () => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* удалит менеджер при следующем запуске */ } });
  }

  app.whenReady().then(async () => {
    proxyAuth.pass = store.decrypt(raw.proxyPass);
    ses = setupSession();
    // До подключения весь трафик идёт в «никуда» — ни одного запроса мимо Tor/прокси
    if (strict || netMode === 'tor') await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:9' });
    buildMenu();

    win = new BrowserWindow({
      width: Number(raw.windowWidth) || 1280, height: Number(raw.windowHeight) || 800, useContentSize: true,
      title: `${raw.name}${ephemeral ? ' (одноразовый)' : ''} — Faceta`, backgroundColor: '#15171c', autoHideMenuBar: true,
      icon: path.join(__dirname, '..', 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'ui-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.on('resize', layout);
    win.on('page-title-updated', (e) => e.preventDefault());
    await win.loadFile(path.join(__dirname, 'ui.html'));
    connect();
  });

  // ссылки вида mailto: и т.п. — в системе
  app.on('web-contents-created', (e, wc) => {
    wc.on('will-navigate', (ev, url) => {
      if (/^(mailto|tel|magnet|steam|tg|skype):/i.test(url)) {
        ev.preventDefault();
        dialog.showMessageBox(win, { type: 'question', buttons: ['Открыть', 'Отмена'], defaultId: 1, cancelId: 1, message: 'Открыть ссылку во внешнем приложении?', detail: url })
          .then((r) => { if (r.response === 0) shell.openExternal(url); });
      }
    });
  });
};
