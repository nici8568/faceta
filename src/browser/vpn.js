// «Свой VPN»: ключи VLESS / VMess / Trojan / Shadowsocks (Outline) и конфиги WireGuard.
// Подключение делает движок Xray (MPL-2.0) внутри профиля: без прав администратора,
// остальной компьютер не затрагивается. Xray открывает локальный SOCKS5, дальше — наш мост.
const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');

// ---------- разбор ключей ----------
const b64 = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (String(s).length % 4)) % 4), 'base64').toString('utf8');
const dec = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
const splitList = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

function hostPort(s) {
  const m = String(s).match(/^\[?([^\]]+?)\]?:(\d+)$/);
  if (!m) throw new Error('не найден адрес сервера и порт');
  return { address: m[1], port: Number(m[2]) };
}

// Общие параметры транспорта/шифрования из query-строки (формат v2rayN / Xray share link)
function streamFromQuery(q, defaults = {}) {
  const network = (q.get('type') || defaults.network || 'tcp').toLowerCase();
  const security = (q.get('security') || defaults.security || 'none').toLowerCase();
  const host = q.get('host') || '';
  const pathQ = dec(q.get('path') || '');
  const sni = q.get('sni') || q.get('peer') || defaults.sni || '';
  const fp = q.get('fp') || 'chrome';
  const alpn = splitList(dec(q.get('alpn') || ''));
  const st = { network: network === 'h2' || network === 'http' ? 'xhttp' : network, security };
  if (security === 'tls') {
    st.tlsSettings = { serverName: sni || host || defaults.address, fingerprint: fp };
    if (alpn.length) st.tlsSettings.alpn = alpn;
    if (q.get('allowInsecure') === '1' || q.get('insecure') === '1') st.tlsSettings.allowInsecure = true;
  } else if (security === 'reality') {
    if (!q.get('pbk')) throw new Error('в ключе Reality нет публичного ключа (pbk)');
    st.realitySettings = { serverName: sni, fingerprint: fp, publicKey: q.get('pbk'), shortId: q.get('sid') || '', spiderX: dec(q.get('spx') || '') };
  } else if (security !== 'none') {
    throw new Error(`шифрование «${security}» не поддерживается`);
  }
  switch (st.network) {
    case 'tcp':
    case 'raw':
      st.network = 'tcp';
      if ((q.get('headerType') || '') === 'http') {
        st.tcpSettings = { header: { type: 'http', request: { path: [pathQ || '/'], headers: host ? { Host: splitList(host) } : {} } } };
      }
      break;
    case 'ws': st.wsSettings = { path: pathQ || '/', host }; break;
    case 'grpc': st.grpcSettings = { serviceName: dec(q.get('serviceName') || pathQ || ''), multiMode: q.get('mode') === 'multi' }; break;
    case 'httpupgrade': st.httpupgradeSettings = { path: pathQ || '/', host }; break;
    case 'xhttp': case 'splithttp': st.network = 'xhttp'; st.xhttpSettings = { path: pathQ || '/', host, mode: q.get('mode') || 'auto' }; break;
    case 'kcp': st.kcpSettings = { header: { type: q.get('headerType') || 'none' }, seed: q.get('seed') || undefined }; break;
    default: throw new Error(`транспорт «${st.network}» не поддерживается`);
  }
  return st;
}

function parseVless(link) {
  const u = new URL(link);
  const { address, port } = hostPort(u.host);
  const q = u.searchParams;
  return {
    label: dec(u.hash.slice(1)) || address, kind: 'VLESS',
    outbound: {
      protocol: 'vless',
      settings: { vnext: [{ address, port, users: [{ id: dec(u.username), encryption: q.get('encryption') || 'none', flow: q.get('flow') || '' }] }] },
      streamSettings: streamFromQuery(q, { address }),
    },
  };
}

function parseTrojan(link) {
  const u = new URL(link);
  const { address, port } = hostPort(u.host);
  const q = u.searchParams;
  return {
    label: dec(u.hash.slice(1)) || address, kind: 'Trojan',
    outbound: {
      protocol: 'trojan',
      settings: { servers: [{ address, port, password: dec(u.username) }] },
      streamSettings: streamFromQuery(q, { security: 'tls', sni: address, address }),
    },
  };
}

function parseVmess(link) {
  let j;
  try { j = JSON.parse(b64(link.slice('vmess://'.length))); } catch (e) { throw new Error('ключ VMess повреждён'); }
  const q = new URLSearchParams();
  q.set('type', j.net || 'tcp');
  q.set('security', j.tls === 'tls' ? 'tls' : j.tls === 'reality' ? 'reality' : 'none');
  if (j.host) q.set('host', j.host);
  if (j.path) q.set('path', j.path);
  if (j.sni) q.set('sni', j.sni);
  if (j.alpn) q.set('alpn', j.alpn);
  if (j.fp) q.set('fp', j.fp);
  if (j.type && j.type !== 'none') q.set('headerType', j.type);
  if (j.net === 'grpc' && j.path) q.set('serviceName', j.path);
  return {
    label: j.ps || j.add, kind: 'VMess',
    outbound: {
      protocol: 'vmess',
      settings: { vnext: [{ address: j.add, port: Number(j.port), users: [{ id: j.id, alterId: Number(j.aid || 0), security: j.scy || 'auto' }] }] },
      streamSettings: streamFromQuery(q, { address: j.add }),
    },
  };
}

function parseShadowsocks(link) {
  let rest = link.slice('ss://'.length);
  let label = '';
  const hashI = rest.indexOf('#');
  if (hashI >= 0) { label = dec(rest.slice(hashI + 1)); rest = rest.slice(0, hashI); }
  let query = '';
  const qI = rest.indexOf('?');
  if (qI >= 0) { query = rest.slice(qI + 1); rest = rest.slice(0, qI); }
  rest = rest.replace(/\/$/, '');
  let method, password, hp;
  if (rest.includes('@')) {
    // SIP002: base64url(method:password)@host:port или method:password@host:port (Shadowsocks 2022)
    const at = rest.lastIndexOf('@');
    let user = dec(rest.slice(0, at));
    hp = rest.slice(at + 1);
    if (!user.includes(':')) user = b64(user);
    const c = user.indexOf(':');
    method = user.slice(0, c); password = user.slice(c + 1);
  } else {
    // старый формат: base64(method:password@host:port)
    const d = b64(rest);
    const at = d.lastIndexOf('@');
    const c = d.indexOf(':');
    method = d.slice(0, c); password = d.slice(c + 1, at); hp = d.slice(at + 1);
  }
  if (new URLSearchParams(query).get('plugin')) throw new Error('ключи Shadowsocks с плагином (obfs/v2ray-plugin) не поддерживаются');
  const { address, port } = hostPort(hp);
  if (!method || !password) throw new Error('в ключе Shadowsocks нет метода шифрования или пароля');
  return {
    label: label || address, kind: 'Shadowsocks',
    outbound: { protocol: 'shadowsocks', settings: { servers: [{ address, port, method: method.toLowerCase(), password }] } },
  };
}

function parseWireGuard(text) {
  const sec = {};
  let cur = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/[#;].*$/, '').trim();
    if (!line) continue;
    const h = line.match(/^\[(\w+)\]$/);
    if (h) { cur = h[1].toLowerCase(); if (cur === 'peer') (sec.peers = sec.peers || []).push({}); else sec[cur] = sec[cur] || {}; continue; }
    const kv = line.match(/^([\w]+)\s*=\s*(.+)$/);
    if (!kv || !cur) continue;
    const target = cur === 'peer' ? sec.peers[sec.peers.length - 1] : sec[cur];
    target[kv[1].toLowerCase()] = kv[2].trim();
  }
  const i = sec.interface || {};
  if (['jc', 'jmin', 'jmax', 's1', 's2', 'h1', 'h2', 'h3', 'h4'].some((k) => k in i)) {
    throw new Error('это конфиг AmneziaWG — он пока не поддерживается. Попроси у провайдера ключ VLESS или обычный WireGuard.');
  }
  if (!i.privatekey || !sec.peers || !sec.peers.length) throw new Error('в конфиге WireGuard нет PrivateKey или раздела [Peer]');
  const peers = sec.peers.map((p) => {
    if (!p.publickey || !p.endpoint) throw new Error('в разделе [Peer] нет PublicKey или Endpoint');
    const o = { publicKey: p.publickey, endpoint: p.endpoint, keepAlive: Number(p.persistentkeepalive || 25) };
    if (p.presharedkey) o.preSharedKey = p.presharedkey;
    return o;
  });
  const dns = splitList(i.dns).filter((d) => /^[\d.:a-f]+$/i.test(d));
  return {
    label: 'WireGuard ' + peers[0].endpoint, kind: 'WireGuard',
    outbound: {
      protocol: 'wireguard',
      settings: { secretKey: i.privatekey, address: splitList(i.address), peers, mtu: Number(i.mtu || 1420), domainStrategy: 'ForceIPv4' },
    },
    // DNS для WireGuard — через сам туннель (иначе имена сайтов утекут провайдеру)
    dns: { servers: dns.length ? dns : ['1.1.1.1'], queryStrategy: 'UseIPv4' },
  };
}

function parseVpn(text) {
  const t = String(text || '').trim();
  if (!t) throw new Error('вставь ключ VPN или конфиг WireGuard');
  if (/\[Interface\]/i.test(t)) return parseWireGuard(t);
  const first = t.split(/\s+/)[0];
  const scheme = (first.match(/^([a-z0-9]+):\/\//i) || [])[1];
  switch ((scheme || '').toLowerCase()) {
    case 'vless': return parseVless(first);
    case 'vmess': return parseVmess(first);
    case 'trojan': return parseTrojan(first);
    case 'ss': return parseShadowsocks(first);
    case 'socks': case 'socks5': case 'http': case 'https':
      throw new Error('это адрес прокси или ссылка подписки: прокси указывай в режиме «Свой прокси», подписку — кнопкой «Загрузить подписку»');
    case 'hysteria2': case 'hy2': case 'tuic': case 'hysteria':
      throw new Error(`протокол ${scheme} пока не поддерживается — попроси у провайдера ключ VLESS, Trojan или Shadowsocks`);
    default:
      throw new Error('не удалось распознать ключ. Поддерживаются vless://, vmess://, trojan://, ss:// (в т.ч. Outline) и конфиги WireGuard');
  }
}

// Подписка: текст или base64 со списком ключей (по одному в строке)
function parseSubscription(body) {
  let text = String(body || '').trim();
  if (!/:\/\//.test(text)) { try { text = b64(text.replace(/\s+/g, '')); } catch (e) { /* не base64 */ } }
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!/^[a-z0-9]+:\/\//i.test(l)) continue;
    try { const p = parseVpn(l); out.push({ label: p.label, kind: p.kind, link: l }); } catch (e) { /* неподдерживаемые пропускаем */ }
  }
  return out;
}

// ---------- запуск Xray ----------
const EXE = process.platform === 'win32' ? 'xray.exe' : 'xray';

function xrayPath() {
  let root;
  if (process.env.FACETA_XRAY_DIR) root = process.env.FACETA_XRAY_DIR;
  else {
    let app = null;
    try { ({ app } = require('electron')); } catch (e) { /* ignore */ }
    if (app && app.isPackaged) root = path.join(process.resourcesPath, 'xray');
    else {
      const os = { win32: 'win', darwin: 'mac', linux: 'linux' }[process.platform];
      root = path.join(__dirname, '..', '..', 'vendor', 'xray', `${os}-${process.arch}`);
    }
  }
  const p = path.join(root, EXE);
  return fs.existsSync(p) ? p : null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

function buildConfig(parsed, socksPort) {
  const cfg = {
    log: { loglevel: 'warning' },
    inbounds: [{ tag: 'in', listen: '127.0.0.1', port: socksPort, protocol: 'socks', settings: { auth: 'noauth', udp: false } }],
    outbounds: [Object.assign({ tag: 'vpn' }, parsed.outbound), { tag: 'block', protocol: 'blackhole' }],
  };
  if (parsed.dns) cfg.dns = parsed.dns;
  return cfg;
}

async function startXray(text, dataDir) {
  const exe = xrayPath();
  if (!exe) throw new Error('VPN-движок (Xray) не найден в этой сборке');
  const parsed = parseVpn(text);
  fs.mkdirSync(dataDir, { recursive: true });
  const socksPort = await freePort();
  const cfgPath = path.join(dataDir, 'xray.json');
  fs.writeFileSync(cfgPath, JSON.stringify(buildConfig(parsed, socksPort), null, 2));
  const proc = spawn(exe, ['run', '-c', cfgPath], { cwd: path.dirname(exe), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let last = '';
  await new Promise((resolve, reject) => {
    let done = false;
    const finish = (err) => { if (done) return; done = true; clearTimeout(timer); if (err) reject(err); else resolve(); };
    const timer = setTimeout(() => {
      // нет строки «started», но порт открыт — тоже считаем запуском
      const s = net.connect(socksPort, '127.0.0.1', () => { s.destroy(); finish(); });
      s.on('error', () => { proc.kill(); finish(new Error('VPN-движок не запустился. ' + last)); });
    }, 8000);
    const onData = (d) => {
      for (const line of d.toString().split(/\r?\n/)) {
        if (!line.trim()) continue;
        last = line.trim();
        if (/started/i.test(line)) finish();
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', (e) => finish(e));
    proc.on('exit', (code) => finish(new Error(`VPN-движок завершился (код ${code}). ${last}`)));
  });
  try { fs.unlinkSync(cfgPath); } catch (e) { /* в конфиге ключи — на диске не держим */ }
  return { socksPort, label: parsed.label, kind: parsed.kind, stop: () => { try { proc.kill(); } catch (e) { /* ignore */ } } };
}

module.exports = { parseVpn, parseSubscription, buildConfig, startXray, xrayPath };
