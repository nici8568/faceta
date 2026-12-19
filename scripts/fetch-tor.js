#!/usr/bin/env node
// Скачивает официальный Tor Expert Bundle с dist.torproject.org, проверяет SHA-256
// по списку контрольных сумм Tor Project и распаковывает в vendor/tor/<платформа>.
// Использование: node scripts/fetch-tor.js [win-x64] [mac-arm64] [mac-x64] [linux-x64]
// Без аргументов — для текущей системы. Версию можно задать: TOR_VERSION=14.5.8
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const NAMES = { 'win-x64': 'windows-x86_64', 'mac-arm64': 'macos-aarch64', 'mac-x64': 'macos-x86_64', 'linux-x64': 'linux-x86_64' };
const DIST = 'https://dist.torproject.org/torbrowser';

function get(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'faceta-build' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`${url}: HTTP ${res.statusCode}`)); }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    }).on('error', reject);
  });
}

const cmpVer = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
};

async function latestVersion() {
  if (process.env.TOR_VERSION) return process.env.TOR_VERSION;
  try {
    const j = JSON.parse((await get('https://aus1.torproject.org/torbrowser/update_3/release/downloads.json')).toString());
    if (j.version) return j.version;
  } catch (e) { console.warn('downloads.json недоступен:', e.message); }
  const html = (await get(DIST + '/')).toString();
  const vers = [...html.matchAll(/href="(\d+(?:\.\d+)+)\/"/g)].map((m) => m[1]);
  if (!vers.length) throw new Error('Не удалось определить версию Tor');
  return vers.sort(cmpVer).pop();
}

(async () => {
  const os = { win32: 'win', darwin: 'mac', linux: 'linux' }[process.platform];
  const targets = process.argv.slice(2).length ? process.argv.slice(2) : [`${os}-${process.arch}`];
  for (const t of targets) if (!NAMES[t]) throw new Error('Неизвестная платформа: ' + t);

  const version = await latestVersion();
  console.log('Tor Browser / Expert Bundle версии', version);
  const sums = (await get(`${DIST}/${version}/sha256sums-signed-build.txt`)).toString();

  for (const t of targets) {
    const file = `tor-expert-bundle-${NAMES[t]}-${version}.tar.gz`;
    console.log('Скачиваю', file);
    const buf = await get(`${DIST}/${version}/${file}`);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    const line = sums.split('\n').find((l) => l.trim().endsWith(file));
    if (!line) throw new Error(`Нет контрольной суммы для ${file}`);
    if (!line.toLowerCase().startsWith(hash)) throw new Error(`Контрольная сумма ${file} не совпадает! Ожидалось ${line.split(/\s+/)[0]}, получено ${hash}`);
    const out = path.join(__dirname, '..', 'vendor', 'tor', t);
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'bundle.tar.gz'), buf);
    execFileSync('tar', ['-xzf', 'bundle.tar.gz'], { cwd: out, stdio: 'inherit' }); // относительный путь: не ломается на дисках Windows
    fs.unlinkSync(path.join(out, 'bundle.tar.gz'));
    fs.writeFileSync(path.join(out, 'VERSION'), version + '\n');
    console.log('Готово:', out, '(sha256 OK)');
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
