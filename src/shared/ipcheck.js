// Узнаёт внешний IP, страну, город, часовой пояс и координаты через
// указанную сессию (то есть через прокси профиля).
const { net } = require('electron');

const PROVIDERS = [
  {
    url: 'http://ip-api.com/json/?fields=status,message,country,countryCode,city,lat,lon,timezone,query',
    map: (j) => (j.status === 'success' ? { ip: j.query, country: j.country, countryCode: j.countryCode, city: j.city, lat: j.lat, lon: j.lon, timezone: j.timezone } : null),
  },
  {
    url: 'https://ipwho.is/',
    map: (j) => (j.success !== false ? { ip: j.ip, country: j.country, countryCode: j.country_code, city: j.city, lat: j.latitude, lon: j.longitude, timezone: j.timezone && j.timezone.id } : null),
  },
  {
    url: 'https://get.geojs.io/v1/ip/geo.json',
    map: (j) => ({ ip: j.ip, country: j.country, countryCode: j.country_code, city: j.city, lat: Number(j.latitude), lon: Number(j.longitude), timezone: j.timezone }),
  },
];

function getJson(url, ses, auth, timeoutMs) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(t); fn(v); } };
    const req = net.request({ url, session: ses, useSessionCookies: false, cache: 'no-store' });
    const t = setTimeout(() => { try { req.abort(); } catch (e) { /* ignore */ } finish(reject, new Error('таймаут')); }, timeoutMs);
    req.on('login', (authInfo, cb) => { if (authInfo.isProxy && auth && auth.user) cb(auth.user, auth.pass || ''); else cb(); });
    req.on('response', (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (res.statusCode === 407) return finish(reject, new Error('прокси требует логин/пароль (407)'));
        try { finish(resolve, JSON.parse(body)); } catch (e) { finish(reject, new Error('HTTP ' + res.statusCode)); }
      });
      res.on('error', (e) => finish(reject, e));
    });
    req.on('error', (e) => finish(reject, e));
    req.end();
  });
}

async function ipCheck(ses, auth) {
  const errors = [];
  for (const p of PROVIDERS) {
    try {
      const info = p.map(await getJson(p.url, ses, auth, 12000));
      if (info && info.ip) return info;
    } catch (e) { errors.push(e.message); }
  }
  throw new Error(errors[0] || 'не удалось определить IP');
}

function proxyRules(p) {
  const mode = p.networkMode || (p.proxyType && p.proxyType !== 'none' && p.proxyHost ? 'proxy' : 'direct');
  if (mode !== 'proxy' || !p.proxyType || p.proxyType === 'none' || !p.proxyHost || !p.proxyPort) return null;
  return `${p.proxyType}://${String(p.proxyHost).trim()}:${Number(p.proxyPort)}`;
}

module.exports = { ipCheck, proxyRules };
