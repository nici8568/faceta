// Хранение профилей в profiles.json. Пароль прокси шифруется средствами ОС
// (safeStorage: DPAPI на Windows, Keychain на macOS), если это доступно.
const fs = require('fs');
const path = require('path');

const file = (base) => path.join(base, 'profiles.json');

function readRaw(base) {
  try { return JSON.parse(fs.readFileSync(file(base), 'utf8')); } catch (e) { return []; }
}

function writeRaw(base, list) {
  fs.mkdirSync(base, { recursive: true });
  const tmp = file(base) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
  fs.renameSync(tmp, file(base));
}

function safe() {
  try {
    const { safeStorage } = require('electron');
    return safeStorage && safeStorage.isEncryptionAvailable() ? safeStorage : null;
  } catch (e) { return null; }
}

function encrypt(text) {
  if (!text) return '';
  const s = safe();
  return s ? 'enc:' + s.encryptString(text).toString('base64') : 'plain:' + text;
}

function decrypt(stored) {
  if (!stored) return '';
  if (stored.startsWith('plain:')) return stored.slice(6);
  if (stored.startsWith('enc:')) {
    const s = safe();
    try { return s ? s.decryptString(Buffer.from(stored.slice(4), 'base64')) : ''; } catch (e) { return ''; }
  }
  return stored;
}

// Профили для интерфейса (пароль расшифрован)
function list(base) {
  return readRaw(base).map((p) => Object.assign({}, p, { proxyPass: decrypt(p.proxyPass), vpnConfig: decrypt(p.vpnConfig) }));
}

function save(base, profile) {
  const all = readRaw(base);
  const stored = Object.assign({}, profile, { proxyPass: encrypt(profile.proxyPass), vpnConfig: encrypt(profile.vpnConfig) });
  const i = all.findIndex((p) => p.id === profile.id);
  if (i >= 0) all[i] = stored; else all.push(stored);
  writeRaw(base, all);
}

function remove(base, id) {
  writeRaw(base, readRaw(base).filter((p) => p.id !== id));
  try { fs.rmSync(path.join(base, 'profiles', id), { recursive: true, force: true }); } catch (e) { /* ignore */ }
}

// Частичное обновление профиля (из окна браузера: щит блокировщика)
function update(base, id, patch) {
  const all = readRaw(base);
  const i = all.findIndex((p) => p.id === id);
  if (i < 0) return;
  all[i] = Object.assign(all[i], patch);
  writeRaw(base, all);
}

module.exports = { update, readRaw, list, save, remove, decrypt, encrypt };
