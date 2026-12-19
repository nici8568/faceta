// Локальный мост: Chromium ходит через HTTP-прокси 127.0.0.1:<порт>, а мост передаёт
// соединения в SOCKS5 (Tor или прокси пользователя).
// Зачем:
//  - если какой-то сайт недоступен, Chromium получает обычную ошибку 502, а не «прокси сломан»
//    (иначе Chromium на несколько минут блокирует вообще все запросы через этот прокси);
//  - для Tor: у каждого сайта своя цепочка (изоляция через логин SOCKS, IsolateSOCKSAuth);
//  - SOCKS5 с логином/паролем, который Chromium сам не поддерживает.
// DNS всегда разрешается на стороне Tor/прокси (имя хоста передаётся как есть).
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const { getDomain } = require('tldts-experimental');

function readBytes(sock, state, n) {
  return new Promise((resolve, reject) => {
    const tryRead = () => {
      if (state.buf.length >= n) {
        const out = state.buf.subarray(0, n);
        state.buf = state.buf.subarray(n);
        cleanup();
        resolve(out);
      }
    };
    const onData = (d) => { state.buf = Buffer.concat([state.buf, d]); tryRead(); };
    const onEnd = () => { cleanup(); reject(new Error('SOCKS: соединение закрыто')); };
    // между чтениями сокет на паузе, чтобы не потерять данные без слушателя
    const cleanup = () => { sock.removeListener('data', onData); sock.removeListener('end', onEnd); sock.removeListener('error', onEnd); sock.pause(); };
    sock.on('data', onData); sock.on('end', onEnd); sock.on('error', onEnd);
    sock.resume();
    tryRead();
  });
}

const SOCKS_ERR = { 1: 'общая ошибка', 2: 'запрещено правилами', 3: 'сеть недоступна', 4: 'хост недоступен', 5: 'соединение отклонено', 6: 'истёк TTL', 7: 'команда не поддерживается', 8: 'тип адреса не поддерживается' };

function socksConnect(up, host, port, user, pass) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(up.port, up.host);
    sock.setTimeout(60000, () => sock.destroy(new Error('SOCKS: таймаут')));
    sock.once('error', reject);
    sock.once('connect', async () => {
      const st = { buf: Buffer.alloc(0) };
      try {
        const auth = !!user;
        sock.write(Buffer.from(auth ? [5, 2, 0, 2] : [5, 1, 0]));
        const [ver, method] = await readBytes(sock, st, 2);
        if (ver !== 5 || method === 0xff) throw new Error('SOCKS: метод авторизации не принят');
        if (method === 2) {
          const u = Buffer.from(String(user || '')), p = Buffer.from(String(pass || ''));
          sock.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([p.length]), p]));
          const [, ok] = await readBytes(sock, st, 2);
          if (ok !== 0) throw new Error('SOCKS: неверный логин или пароль');
        }
        const h = Buffer.from(host);
        const req = Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 0xff])]);
        sock.write(req);
        const head = await readBytes(sock, st, 4);
        if (head[1] !== 0) throw new Error('SOCKS: ' + (SOCKS_ERR[head[1]] || 'ошибка ' + head[1]));
        const alen = head[3] === 1 ? 4 : head[3] === 4 ? 16 : (await readBytes(sock, st, 1))[0];
        await readBytes(sock, st, alen + 2);
        sock.setTimeout(0);
        sock.removeListener('error', reject);
        if (st.buf.length) sock.unshift(st.buf);
        resolve(sock);
      } catch (e) {
        sock.destroy();
        reject(e);
      }
    });
  });
}

function splitHostPort(s, def) {
  const m = String(s).match(/^\[?([^\]]+?)\]?(?::(\d+))?$/);
  return { host: m ? m[1] : s, port: m && m[2] ? Number(m[2]) : def };
}

/**
 * upstream: { host, port, user?, pass? }
 * isolate: true — отдельная цепочка Tor на каждый сайт (логин SOCKS = домен сайта)
 */
function createBridge(upstream, { isolate = false } = {}) {
  let nonce = crypto.randomBytes(8).toString('hex');
  const creds = (host) => {
    if (isolate) return [getDomain(host) || host, nonce];
    return [upstream.user || '', upstream.pass || ''];
  };
  const sockets = new Set();
  const track = (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); };

  const server = http.createServer((req, res) => {
    // обычный HTTP через прокси: GET http://host/path
    let u;
    try { u = new URL(req.url); } catch (e) { res.writeHead(400); res.end(); return; }
    const port = Number(u.port) || 80;
    const [user, pass] = creds(u.hostname);
    const headers = Object.assign({}, req.headers);
    for (const k of Object.keys(headers)) if (/^proxy-/i.test(k)) delete headers[k];
    const preq = http.request({
      host: u.hostname, port, method: req.method, path: u.pathname + u.search, headers, setHost: false,
      createConnection: (opts, cb) => { socksConnect(upstream, u.hostname, port, user, pass).then((s) => { track(s); cb(null, s); s.resume(); }, (e) => cb(e)); },
    }, (pres) => { res.writeHead(pres.statusCode, pres.rawHeaders); pres.pipe(res); });
    preq.on('error', (e) => {
      if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Faceta: сайт недоступен через защищённое соединение (' + e.message + ')'); } else res.destroy();
    });
    req.pipe(preq);
  });

  // HTTPS и WebSocket: CONNECT host:port
  server.on('connect', (req, client, head) => {
    track(client);
    const { host, port } = splitHostPort(req.url, 443);
    const [user, pass] = creds(host);
    client.on('error', () => {});
    socksConnect(upstream, host, port, user, pass).then((up) => {
      track(up);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) up.write(head);
      up.pipe(client); client.pipe(up);
      up.on('error', () => client.destroy());
      client.on('close', () => up.destroy());
    }, () => {
      client.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    });
  });
  server.on('clientError', (e, s) => s.destroy());

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      port: server.address().port,
      newIdentity() { nonce = crypto.randomBytes(8).toString('hex'); for (const s of sockets) s.destroy(); },
      close() { for (const s of sockets) s.destroy(); server.close(); },
    }));
  });
}

module.exports = { createBridge, socksConnect };
