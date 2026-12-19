// Блокировщик рекламы и трекеров (движок Ghostery, списки EasyList/EasyPrivacy/uBlock).
// Можно включать/выключать на лету. Списки скачиваются через прокси профиля
// и кэшируются на диск, обновляются раз в 4 дня.
const { ipcMain, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

const PRELOAD = require.resolve('@ghostery/adblocker-electron-preload');
const MAX_AGE = 4 * 24 * 3600 * 1000;

class Adblock {
  constructor(ses, auth, cacheDir) {
    this.ses = ses;
    this.auth = auth;
    this.cacheDir = cacheDir;
    this.level = 'off';
    this.engines = {};
    this.counts = new Map(); // webContentsId -> заблокировано
    this.onCount = () => {};
    this.whitelist = [];
    this.custom = null;
    ses.registerPreloadScript({ type: 'frame', filePath: PRELOAD });
    ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', async (e, url, msg) => {
      if (this.level === 'off' || this.allowed(url)) return undefined;
      if (this.custom) await this.custom.onInjectCosmeticFilters(e, url, msg);
      const eng = this.engine();
      return eng ? eng.onInjectCosmeticFilters(e, url, msg) : undefined;
    });
    ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', () => {
      const eng = this.engine();
      return eng ? eng.config.enableMutationObserver : false;
    });
  }

  // сайт в исключениях? (сам сайт или его поддомен)
  allowed(url) {
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return false; }
    return this.whitelist.some((d) => host === d || host.endsWith('.' + d));
  }

  setWhitelist(text) {
    this.whitelist = String(text || '').split(/\r?\n|,/).map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')).filter(Boolean);
  }

  setCustom(text) {
    const rules = String(text || '').trim();
    try { this.custom = rules ? ElectronBlocker.parse(rules) : null; } catch (e) { this.custom = null; }
  }

  engine() { return this.level !== 'off' ? this.engines[this.level] || null : null; }

  // fetch через сессию профиля (прокси + авторизация прокси)
  fetch(url) {
    return new Promise((resolve, reject) => {
      const req = net.request({ url, session: this.ses, useSessionCookies: false });
      req.on('login', (a, cb) => { if (a.isProxy && this.auth.user) cb(this.auth.user, this.auth.pass); else cb(); });
      req.on('response', (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => {
          const buf = Buffer.concat(chunks);
          resolve({
            ok: r.statusCode < 400, status: r.statusCode,
            text: async () => buf.toString('utf8'),
            json: async () => JSON.parse(buf.toString('utf8')),
            arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
          });
        });
        r.on('error', reject);
      });
      req.on('error', reject);
      req.end();
    });
  }

  async setLevel(level) {
    this.level = level || 'off';
    if (this.level === 'off' || this.engines[this.level]) return true;
    const file = path.join(this.cacheDir, `adblock-${this.level}.bin`);
    try { if (Date.now() - fs.statSync(file).mtimeMs > MAX_AGE) fs.unlinkSync(file); } catch (e) { /* нет кэша */ }
    const caching = { path: file, read: fs.promises.readFile, write: fs.promises.writeFile };
    const f = (u) => this.fetch(u);
    try {
      this.engines[this.level] = this.level === 'full'
        ? await ElectronBlocker.fromPrebuiltFull(f, caching)
        : await ElectronBlocker.fromPrebuiltAdsAndTracking(f, caching);
      return true;
    } catch (e) {
      console.error('[adblock] не удалось загрузить списки:', e.message);
      return false;
    }
  }

  pageUrl(details) {
    try { if (details.webContents) return details.webContents.getURL(); } catch (e) { /* ignore */ }
    return details.referrer || '';
  }

  onBeforeRequest(details, cb) {
    if (this.level === 'off' || this.allowed(this.pageUrl(details))) return cb({});
    const done = (res) => {
      if (res && (res.cancel || res.redirectURL) && details.webContentsId) {
        this.counts.set(details.webContentsId, (this.counts.get(details.webContentsId) || 0) + 1);
        this.onCount(details.webContentsId);
      }
      cb(res);
    };
    const main = () => { const eng = this.engine(); if (eng) eng.onBeforeRequest(details, done); else cb({}); };
    if (!this.custom) return main();
    this.custom.onBeforeRequest(details, (res) => (res && (res.cancel || res.redirectURL) ? done(res) : main()));
  }

  onHeadersReceived(details, cb) {
    const eng = this.engine();
    if (!eng || this.allowed(this.pageUrl(details))) return cb({});
    eng.onHeadersReceived(details, cb);
  }

  resetCount(id) { this.counts.delete(id); }
  count(id) { return this.counts.get(id) || 0; }
}

module.exports = { Adblock };
