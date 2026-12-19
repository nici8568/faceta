#!/usr/bin/env node
// Скачивает официальный релиз Xray-core (github.com/XTLS/Xray-core), проверяет SHA-256
// по файлу .dgst из того же релиза и кладёт xray в vendor/xray/<платформа>.
// Использование: node scripts/fetch-xray.js [win-x64] [mac-arm64] [mac-x64] [linux-x64]
// Версию можно задать: XRAY_VERSION=v25.x.x (по умолчанию — последний релиз)
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ASSETS = { 'win-x64': 'Xray-windows-64.zip', 'mac-arm64': 'Xray-macos-arm64-v8a.zip', 'mac-x64': 'Xray-macos-64.zip', 'linux-x64': 'Xray-linux-64.zip' };
const REPO = 'XTLS/Xray-core';

function get(url, redirects = 6) {
  const headers = { 'User-Agent': 'faceta-build', Accept: '*/*' };
  if (process.env.GH_TOKEN && url.startsWith('https://api.github.com/')) headers.Authorization = 'Bearer ' + process.env.GH_TOKEN;
  return new Promise((resolve, reject) => {
    https.get(url, { headers }, (res) => {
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

(async () => {
  const os = { win32: 'win', darwin: 'mac', linux: 'linux' }[process.platform];
  const targets = process.argv.slice(2).length ? process.argv.slice(2) : [`${os}-${process.arch}`];
  for (const t of targets) if (!ASSETS[t]) throw new Error('Неизвестная платформа: ' + t);

  let tag = process.env.XRAY_VERSION;
  if (!tag) tag = JSON.parse((await get(`https://api.github.com/repos/${REPO}/releases/latest`)).toString()).tag_name;
  console.log('Xray-core', tag);

  for (const t of targets) {
    const name = ASSETS[t];
    const base = `https://github.com/${REPO}/releases/download/${tag}/`;
    console.log('Скачиваю', name);
    const zip = await get(base + name);
    const dgst = (await get(base + name + '.dgst')).toString();
    const want = (dgst.match(/SHA2?-?256\s*=\s*([0-9a-f]{64})/i) || [])[1];
    const have = crypto.createHash('sha256').update(zip).digest('hex');
    if (!want) throw new Error('В .dgst нет SHA-256 для ' + name);
    if (want.toLowerCase() !== have) throw new Error(`Контрольная сумма ${name} не совпадает! Ожидалось ${want}, получено ${have}`);

    const out = path.join(__dirname, '..', 'vendor', 'xray', t);
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'xray.zip'), zip);
    if (process.platform === 'linux') execFileSync('unzip', ['-o', '-q', 'xray.zip'], { cwd: out, stdio: 'inherit' });
    else execFileSync('tar', ['-xf', 'xray.zip'], { cwd: out, stdio: 'inherit' }); // bsdtar на Windows/macOS умеет zip
    fs.unlinkSync(path.join(out, 'xray.zip'));
    // нужен только сам xray и лицензия; базы geoip/geosite не используем
    for (const f of fs.readdirSync(out)) if (!/^(xray(\.exe)?|LICENSE)$/i.test(f)) fs.rmSync(path.join(out, f), { recursive: true, force: true });
    if (process.platform !== 'win32') { try { fs.chmodSync(path.join(out, 'xray'), 0o755); } catch (e) { /* windows-бинарник */ } }
    fs.writeFileSync(path.join(out, 'VERSION'), tag + '\n');
    console.log('Готово:', out, '(sha256 OK)');
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
