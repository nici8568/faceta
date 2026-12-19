// Встроенный Tor: у каждого профиля свой процесс tor со своими цепочками.
// Бинарник берётся из Tor Expert Bundle, который кладётся в сборку (resources/tor).
const { app } = require('electron');
const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');

const EXE = process.platform === 'win32' ? 'tor.exe' : 'tor';

function torRoot() {
  if (process.env.FACETA_TOR_DIR) return process.env.FACETA_TOR_DIR;
  if (app.isPackaged) return path.join(process.resourcesPath, 'tor');
  const os = { win32: 'win', darwin: 'mac', linux: 'linux' }[process.platform];
  return path.join(__dirname, '..', '..', 'vendor', 'tor', `${os}-${process.arch}`);
}

// ищем файл в папке бандла (раскладка у разных версий немного отличается)
function find(root, name, depth = 3) {
  try {
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      const p = path.join(root, e.name);
      if (e.isFile() && e.name === name) return p;
    }
    if (depth > 0) {
      for (const e of fs.readdirSync(root, { withFileTypes: true })) {
        if (e.isDirectory()) { const r = find(path.join(root, e.name), name, depth - 1); if (r) return r; }
      }
    }
  } catch (e) { /* нет папки */ }
  return null;
}

function available() { return !!find(torRoot(), EXE); }

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

// Строки ClientTransportPlugin и встроенные мосты из pt_config.json бандла
function transports(torDir, kind) {
  const cfgPath = find(torDir, 'pt_config.json') || find(path.dirname(torDir), 'pt_config.json');
  if (!cfgPath) return { plugins: [], bridges: [] };
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch (e) { return { plugins: [], bridges: [] }; }
  // путь к транспортам — относительный от папки tor (так делает Tor Browser), чтобы не мешали пробелы в пути
  const rel = path.relative(torDir, path.dirname(cfgPath));
  const ptPath = rel ? rel + path.sep : '.' + path.sep;
  const plugins = Object.values(cfg.pluggableTransports || {}).map((l) => String(l).replace(/\$\{pt_path\}/g, ptPath));
  const all = cfg.bridges || {};
  const key = Object.keys(all).find((k) => k === kind) || Object.keys(all).find((k) => k.startsWith(kind));
  return { plugins, bridges: key ? all[key] : [] };
}

/**
 * Запускает tor. opts: { dataDir, exitCountry, bridges: 'none'|'snowflake'|'obfs4'|'webtunnel'|'meek'|'custom',
 *   bridgeLines, onProgress(percent, text) }
 */
async function startTor(opts) {
  const root = torRoot();
  const exe = find(root, EXE);
  if (!exe) throw new Error('Tor не найден в этой сборке');
  const torDir = path.dirname(exe);
  const geoip = find(root, 'geoip');
  const geoip6 = find(root, 'geoip6');
  fs.mkdirSync(opts.dataDir, { recursive: true });
  const socksPort = await freePort();
  const controlPort = await freePort();

  const lines = [
    `SocksPort 127.0.0.1:${socksPort} IsolateSOCKSAuth`,
    `ControlPort 127.0.0.1:${controlPort}`,
    'CookieAuthentication 1',
    `DataDirectory ${q(opts.dataDir)}`,
    'ClientOnly 1',
    'AvoidDiskWrites 1',
    'Log notice stdout',
    `__OwningControllerProcess ${process.pid}`,
  ];
  if (geoip) lines.push(`GeoIPFile ${q(geoip)}`);
  if (geoip6) lines.push(`GeoIPv6File ${q(geoip6)}`);
  const cc = String(opts.exitCountry || '').trim().toLowerCase();
  const pinned = /^\$?[0-9A-F]{40}$/i.test(opts.exitRelay || '') ? '$' + String(opts.exitRelay).replace(/^\$/, '').toUpperCase() : '';
  if (pinned) lines.push(`ExitNodes ${pinned}`, 'StrictNodes 1');
  else if (/^[a-z]{2}$/.test(cc)) lines.push(`ExitNodes {${cc}}`, 'StrictNodes 1');

  const mode = opts.bridges || 'none';
  if (mode !== 'none') {
    const kind = mode === 'custom' ? '' : mode;
    const { plugins, bridges } = transports(torDir, kind || 'obfs4');
    let list = mode === 'custom'
      ? String(opts.bridgeLines || '').split(/\r?\n/).map((s) => s.trim().replace(/^Bridge\s+/i, '')).filter(Boolean)
      : bridges;
    if (!list.length) throw new Error(mode === 'custom' ? 'Не указаны свои мосты' : `В сборке нет встроенных мостов «${mode}» — укажи свои`);
    lines.push('UseBridges 1', ...plugins.map((p) => p), ...list.map((b) => `Bridge ${b}`));
  }

  const torrc = path.join(opts.dataDir, 'torrc');
  fs.writeFileSync(torrc, lines.join('\n') + '\n');

  const proc = spawn(exe, ['-f', torrc], { cwd: torDir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let lastLine = '';
  const timeoutMs = mode === 'none' ? 120000 : 240000;

  await new Promise((resolve, reject) => {
    let done = false;
    const finish = (err) => { if (done) return; done = true; clearTimeout(timer); if (err) reject(err); else resolve(); };
    const timer = setTimeout(() => { proc.kill(); finish(new Error('Tor не подключился за отведённое время. ' + lastLine)); }, timeoutMs);
    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        lastLine = line.replace(/^.*?\[\w+\]\s*/, '');
        const m = line.match(/Bootstrapped (\d+)%[^:]*:?\s*(.*)$/);
        if (m) {
          if (opts.onProgress) opts.onProgress(Number(m[1]), m[2] || '');
          if (m[1] === '100') finish();
        }
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', (e) => finish(e));
    proc.on('exit', (code) => finish(new Error(`Tor завершился (код ${code}). ${lastLine}`)));
  });

  const control = (cmds, timeoutMs = 10000) => new Promise((resolve, reject) => {
    let cookie;
    try { cookie = fs.readFileSync(path.join(opts.dataDir, 'control_auth_cookie')).toString('hex'); } catch (e) { return reject(e); }
    const sock = net.connect(controlPort, '127.0.0.1');
    let out = '';
    sock.setTimeout(timeoutMs, () => { sock.destroy(); reject(new Error('нет ответа Tor')); });
    sock.on('data', (d) => { out += d; });
    sock.on('error', reject);
    sock.on('close', () => (/^250/m.test(out) && !/^5\d\d/m.test(out) ? resolve(out) : reject(new Error(out.trim() || 'ошибка Tor'))));
    sock.write(`AUTHENTICATE ${cookie}\r\n${cmds.join('\r\n')}\r\nQUIT\r\n`);
  });

  // Выбор надёжного выходного узла в стране: Exit + Stable + Fast + Running + Valid, без BadExit,
  // пропускает 80 и 443; среди подходящих — случайный с учётом пропускной способности (из верхней половины).
  async function pickExit(country, exclude = []) {
    const ns = await control(['GETINFO ns/all'], 30000);
    const relays = [];
    let cur = null;
    for (const line of ns.split(/\r?\n/)) {
      if (line.startsWith('r ')) {
        const f = line.split(' ');
        cur = { fp: Buffer.from(f[2] + '='.repeat((4 - (f[2].length % 4)) % 4), 'base64').toString('hex').toUpperCase(), ip: f[6], flags: [], bw: 0, ports: '' };
        relays.push(cur);
      } else if (cur && line.startsWith('s ')) cur.flags = line.slice(2).split(' ');
      else if (cur && line.startsWith('w ')) cur.bw = Number((line.match(/Bandwidth=(\d+)/) || [])[1] || 0);
      else if (cur && line.startsWith('p ')) cur.ports = line.slice(2);
    }
    const allows = (pol, port) => {
      const [kind, list] = pol.split(' ');
      const hit = (list || '').split(',').some((r) => { const [a, b] = r.split('-').map(Number); return port >= a && port <= (b || a); });
      return kind === 'accept' ? hit : !hit;
    };
    let cand = relays.filter((r) => ['Exit', 'Stable', 'Fast', 'Running', 'Valid'].every((f) => r.flags.includes(f))
      && !r.flags.includes('BadExit') && r.ports && allows(r.ports, 443) && allows(r.ports, 80) && !exclude.includes(r.fp));
    const cc = String(country || '').toLowerCase();
    if (cc) {
      const keep = [];
      for (let i = 0; i < cand.length; i += 200) {
        const part = cand.slice(i, i + 200);
        const res = await control(['GETINFO ' + part.map((r) => 'ip-to-country/' + r.ip).join(' ')], 30000);
        for (const r of part) {
          const m = res.match(new RegExp('ip-to-country/' + r.ip.replace(/\./g, '\\.') + '=(\\w+)'));
          if (m && m[1].toLowerCase() === cc) keep.push(r);
        }
      }
      cand = keep;
    }
    if (!cand.length) throw new Error(cc ? `в стране ${cc.toUpperCase()} сейчас нет подходящих выходных узлов` : 'нет подходящих выходных узлов');
    cand.sort((a, b) => b.bw - a.bw);
    const top = cand.slice(0, Math.max(1, Math.ceil(cand.length / 2)));
    const total = top.reduce((x, r) => x + r.bw + 1, 0);
    let pick = Math.random() * total;
    for (const r of top) { pick -= r.bw + 1; if (pick <= 0) return r; }
    return top[0];
  }

  return {
    socksPort,
    pickExit,
    // закрепить выходной узел (fp) или вернуть выбор по стране (fp = null)
    setExit: (fp, country) => {
      const c = String(country || '').toLowerCase();
      const conf = fp ? `SETCONF ExitNodes=$${fp} StrictNodes=1` : /^[a-z]{2}$/.test(c) ? `SETCONF ExitNodes={${c}} StrictNodes=1` : 'RESETCONF ExitNodes StrictNodes';
      return control([conf, 'SIGNAL NEWNYM']);
    },
    newCircuit: () => control(['SIGNAL NEWNYM']),
    stop: () => { try { proc.kill(); } catch (e) { /* ignore */ } },
  };
}

module.exports = { startTor, available, torRoot };
