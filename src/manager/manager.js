/* global Schema, Presets, Derive */
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) e.append(k);
  return e;
};

let profiles = [];
let cur = null;          // редактируемый профиль
let running = new Set();
let info = { chrome: '140.0.0.0' };
let section = 'general';
let lastIp = null;       // результат последней проверки IP
let saveTimer = null;
const inputs = {};       // key -> элемент управления

// ---------- список ----------
function osName(os) { return { windows: 'Windows', macos: 'macOS', linux: 'Linux' }[os] || os; }
function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const box = $('list');
  box.textContent = '';
  for (const p of profiles) {
    if (q && !(`${p.name} ${p.notes} ${p.proxyHost}`.toLowerCase().includes(q))) continue;
    const m = Schema.netMode(p);
    const proxy = m === 'vpn' ? 'VPN' : m === 'tor' ? `Tor${p.torExitCountry ? ' ' + p.torExitCountry.toUpperCase() : ''}${p.torStaticIp && p.torPinnedIp ? ' · ' + p.torPinnedIp : ''}` : m === 'proxy' ? `${p.proxyType} ${p.proxyHost}` : 'напрямую';
    const item = el('div', { className: 'item' + (cur && cur.id === p.id ? ' sel' : '') },
      el('div', { className: 'n' }, running.has(p.id) ? el('span', { className: 'on', title: 'Запущен' }) : null, p.name || 'Без названия'),
      el('div', { className: 'm', textContent: `${p.identityMode === 'ephemeral' ? '♻ ' : ''}${osName(p.os)} · ${proxy} · ${p.timezone}` }));
    item.onclick = () => select(p.id);
    box.append(item);
  }
}

// недостающие поля старых профилей заполняем так же, как их понимает браузер
const fill = (p) => Object.assign(Schema.defaults(), p, {
  networkMode: Schema.netMode(p), strictNetwork: p.strictNetwork === undefined ? !!p.networkMode : p.strictNetwork,
});

async function reload(selectId) {
  profiles = (await window.api.list()).map(fill);
  if (selectId) cur = Object.assign({}, profiles.find((p) => p.id === selectId));
  else if (cur) cur = Object.assign({}, profiles.find((p) => p.id === cur.id) || profiles[0]);
  else if (profiles.length) cur = Object.assign({}, profiles[0]);
  if (cur && !cur.id) cur = null;
  renderList();
  renderEditor();
}

function select(id) {
  flushSave();
  cur = Object.assign({}, profiles.find((p) => p.id === id));
  lastIp = null;
  renderList();
  renderEditor();
}

// ---------- сохранение ----------
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 400);
}
async function flushSave() {
  if (!saveTimer || !cur) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const saved = fill(await window.api.save(cur));
  delete cur.torUnpin;
  const i = profiles.findIndex((p) => p.id === saved.id);
  if (i >= 0) profiles[i] = saved; else profiles.push(saved);
  renderList();
  $('saved').classList.add('show');
  setTimeout(() => $('saved').classList.remove('show'), 900);
}

function set(key, value, rerender) {
  cur[key] = value;
  if (inputs[key]) writeInput(key);
  scheduleSave();
  if (rerender) renderEditor(); else refreshDerived();
}

// ---------- редактор ----------
function readInput(f, ctl) {
  if (f.type === 'checkbox') return ctl.checked;
  if (f.type === 'number') return ctl.value === '' ? '' : Number(ctl.value);
  if (f.type === 'select') {
    const o = f.options.find((x) => String(x.value) === ctl.value);
    return o ? o.value : ctl.value;
  }
  return ctl.value;
}
function writeInput(key) {
  const ctl = inputs[key];
  const v = cur[key];
  if (ctl.type === 'checkbox') ctl.checked = !!v; else ctl.value = v === undefined || v === null ? '' : v;
}

function gpuSelect(f) {
  const s = el('select');
  s.append(el('option', { value: '', textContent: '— выбери пресет —' }));
  for (const [name, vendor, renderer] of Presets.GPUS[cur.os] || []) s.append(el('option', { value: name, textContent: name, title: renderer }));
  s.value = cur.gpuPreset || '';
  s.onchange = () => {
    const g = (Presets.GPUS[cur.os] || []).find((x) => x[0] === s.value);
    if (!g) return;
    cur.gpuPreset = g[0];
    set('webglVendor', g[1]);
    set('webglRenderer', g[2]);
  };
  inputs[f.key] = s;
  return s;
}

function control(f) {
  if (f.type === 'gpu') return gpuSelect(f);
  let ctl;
  if (f.type === 'textarea') ctl = el('textarea', { placeholder: f.placeholder || '', rows: f.key === 'fontsList' ? 12 : 3 });
  else if (f.type === 'select') {
    ctl = el('select');
    for (const o of f.options) ctl.append(el('option', { value: String(o.value), textContent: o.label }));
  } else if (f.type === 'checkbox') ctl = el('input', { type: 'checkbox' });
  else if (f.type === 'timezone') {
    ctl = el('input', { type: 'text', placeholder: 'Europe/Berlin' });
    ctl.setAttribute('list', 'tzlist');
  } else {
    ctl = el('input', { type: f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text', placeholder: f.placeholder || '' });
    if (f.min !== undefined) ctl.min = f.min;
    if (f.max !== undefined) ctl.max = f.max;
    if (f.step !== undefined) ctl.step = f.step;
  }
  inputs[f.key] = ctl;
  writeInput(f.key);
  const ev = f.type === 'checkbox' || f.type === 'select' ? 'change' : 'input';
  ctl.addEventListener(ev, () => {
    const v = readInput(f, ctl);
    if (f.key === 'os') { applyOs(v); return; }
    if (['networkMode', 'torBridges', 'torStaticIp'].includes(f.key)) { set(f.key, v, true); return; }
    if (f.key === 'torExitCountry' && cur.torPinnedExit) { cur.torUnpin = true; cur.torPinnedIp = ''; cur.torPinnedExit = ''; set(f.key, v, true); return; }
    set(f.key, v);
    if (f.key === 'name') { $('title').textContent = v || 'Без названия'; }
    renderWarnings();
  });
  return ctl;
}

function applyOs(os) {
  const g = Presets.GPUS[os][0];
  const [w, h, dpr] = Presets.SCREENS[os][0];
  Object.assign(cur, {
    os, gpuPreset: g[0], webglVendor: g[1], webglRenderer: g[2], screenWidth: w, screenHeight: h, dpr,
    availWidth: '', availHeight: '', fontsList: Presets.FONTS[os].join('\n'),
    userAgent: '', platform: '', uaPlatform: '', platformVersion: '', architecture: '', bitness: '', greaseBrand: '', vendor: '',
  });
  if (os === 'macos' && ![8, 10, 12].includes(Number(cur.cores))) cur.cores = 8;
  scheduleSave();
  renderEditor();
}

function actionButton(f) {
  if (f.action === 'seed') return el('button', { textContent: 'Новый seed', onclick: () => set('seed', Presets.newSeed()) });
  if (f.action === 'fonts') return el('button', { textContent: `Список для ${osName(cur.os)}`, onclick: () => set('fontsList', Presets.FONTS[cur.os].join('\n')) });
  return null;
}

function parseProxyLine(s) {
  s = s.trim();
  let type = cur.proxyType === 'none' ? 'http' : cur.proxyType;
  const m0 = s.match(/^(https?|socks5h?|socks4):\/\//i);
  if (m0) { type = m0[1].toLowerCase().replace('socks5h', 'socks5'); s = s.slice(m0[0].length); }
  let user = '', pass = '', host = '', port = '';
  let m = s.match(/^([^:@]+):([^@]*)@([^:]+):(\d+)$/); // user:pass@host:port
  if (m) [, user, pass, host, port] = m;
  else if ((m = s.match(/^([^:]+):(\d+)@([^:]+):(.*)$/))) [, host, port, user, pass] = m; // host:port@user:pass
  else if ((m = s.match(/^([^:]+):(\d+):([^:]+):(.*)$/))) [, host, port, user, pass] = m; // host:port:user:pass
  else if ((m = s.match(/^([^:]+):(\d+)$/))) [, host, port] = m; // host:port
  else return false;
  Object.assign(cur, { proxyType: type, proxyHost: host, proxyPort: Number(port), proxyUser: user, proxyPass: pass });
  return true;
}

function networkTools() {
  const line = el('input', { placeholder: 'Вставь прокси строкой: host:port:user:pass, user:pass@host:port или socks5://host:port' });
  const parse = el('button', { textContent: 'Разобрать' });
  const res = el('div', { className: 'result' });
  parse.onclick = () => {
    if (parseProxyLine(line.value)) { scheduleSave(); renderEditor(); } else { res.className = 'result bad'; res.textContent = 'Не понял формат строки.'; }
  };
  const check = el('button', { className: 'primary', textContent: 'Проверить прокси и узнать гео' });
  const applyBtn = el('button', { textContent: 'Применить гео к профилю', hidden: true });
  check.onclick = async () => {
    res.className = 'result'; res.textContent = 'Проверяю…'; applyBtn.hidden = true;
    await flushSave();
    const r = await window.api.check(cur);
    if (!r.ok) { res.className = 'result bad'; res.textContent = 'Ошибка: ' + r.error; return; }
    lastIp = r.info;
    const i = r.info;
    res.className = 'result ok';
    res.textContent = `IP: ${i.ip}${i.viaProxy ? ' (через прокси)' : ' (БЕЗ прокси — это твой реальный IP)'}\n`
      + `Страна: ${i.country} (${i.countryCode}), город: ${i.city || '—'}\nЧасовой пояс: ${i.timezone}  ·  язык: ${i.locale}\nКоординаты: ${i.lat}, ${i.lon}`;
    applyBtn.hidden = false;
    renderWarnings();
  };
  applyBtn.onclick = () => {
    const i = lastIp;
    Object.assign(cur, { timezone: i.timezone || cur.timezone, locale: i.locale, languages: i.languages, latitude: i.lat, longitude: i.lon });
    scheduleSave();
    renderEditor();
  };
  return el('div', { className: 'box' }, el('div', { className: 'row' }, line, parse), el('div', { className: 'row' }, check, applyBtn), res);
}

function geoResultText(i) {
  return `IP: ${i.ip}${i.viaProxy ? '' : ' (БЕЗ защиты — это твой реальный IP)'}\n`
    + `Страна: ${i.country} (${i.countryCode}), город: ${i.city || '—'}\nЧасовой пояс: ${i.timezone}  ·  язык: ${i.locale}`;
}

function vpnTools() {
  const res = el('div', { className: 'result' });
  const fileBtn = el('button', { textContent: 'Открыть файл WireGuard (.conf)' });
  fileBtn.onclick = async () => {
    const text = await window.api.vpnFile();
    if (text) { set('vpnConfig', text.trim()); renderEditor(); }
  };
  const subBtn = el('button', { textContent: 'Загрузить подписку' });
  const subSel = el('select', { hidden: true });
  subBtn.onclick = async () => {
    res.className = 'result'; res.textContent = 'Загружаю подписку…';
    const r = await window.api.vpnSubscription(cur.vpnSubscription);
    if (!r.ok) { res.className = 'result bad'; res.textContent = 'Подписка: ' + r.error; return; }
    subSel.textContent = '';
    subSel.append(el('option', { value: '', textContent: `— выбери сервер (${r.list.length}) —` }));
    r.list.forEach((x, i) => subSel.append(el('option', { value: String(i), textContent: `${x.label} · ${x.kind}` })));
    subSel.hidden = false;
    subSel.onchange = () => { const x = r.list[Number(subSel.value)]; if (x) { set('vpnConfig', x.link); renderEditor(); } };
    res.className = 'result ok'; res.textContent = `В подписке ${r.list.length} серверов — выбери нужный.`;
  };
  const check = el('button', { className: 'primary', textContent: 'Проверить VPN и узнать гео' });
  check.onclick = async () => {
    res.className = 'result'; res.textContent = 'Подключаюсь…';
    await flushSave();
    const r = await window.api.check(cur);
    if (!r.ok) { res.className = 'result bad'; res.textContent = 'Ошибка: ' + r.error; return; }
    lastIp = r.info;
    res.className = 'result ok'; res.textContent = geoResultText(r.info);
    renderWarnings();
  };
  return el('div', { className: 'box' },
    el('div', { className: 'result', textContent: 'Подходит ключ от любого VPN-сервиса на VLESS (включая Reality), VMess, Trojan, Shadowsocks/Outline или конфиг WireGuard. OpenVPN (.ovpn) и AmneziaWG пока не поддерживаются.' }),
    el('div', { className: 'row' }, fileBtn, subBtn, subSel), el('div', { className: 'row' }, check), res);
}

function vpnStatus() {
  const st = el('div', { className: 'help vpnst' });
  const upd = async () => {
    if (!String(cur.vpnConfig || '').trim()) { st.textContent = ''; return; }
    const r = await window.api.vpnParse(cur.vpnConfig);
    st.textContent = r.ok ? `✓ Распознано: ${r.kind} · ${r.label}` : `✗ ${r.error}`;
    st.style.color = r.ok ? '#8fe0a8' : '#ff9c9c';
  };
  upd();
  return { st, upd };
}

function renderEditor() {
  for (const k of Object.keys(inputs)) delete inputs[k];
  if (!cur) { $('editor').hidden = true; $('empty').hidden = false; return; }
  $('editor').hidden = false; $('empty').hidden = true;
  $('title').textContent = cur.name || 'Без названия';
  const nav = $('sections');
  nav.textContent = '';
  for (const s of Schema.SECTIONS) {
    nav.append(el('a', { textContent: s.title, className: s.id === section ? 'sel' : '', onclick: () => { section = s.id; renderEditor(); } }));
  }
  const s = Schema.SECTIONS.find((x) => x.id === section);
  const form = $('form');
  form.textContent = '';
  const sec = el('div', { className: 'sec' }, el('h2', { textContent: s.title }));
  const mode = Schema.netMode(cur);
  if (s.id === 'network' && mode === 'proxy') sec.append(networkTools());
  if (s.id === 'network' && mode === 'vpn' && !info.xrayAvailable) {
    sec.append(el('div', { className: 'box' }, el('div', { className: 'result bad', textContent: 'В этой копии нет VPN-движка (запуск из исходников). Выполни «npm run fetch-xray» или установи версию из релиза.' })));
  }
  if (s.id === 'network' && mode === 'tor') {
    sec.append(el('div', { className: 'box' }, el('div', { className: 'result', textContent: info.torAvailable
      ? 'Tor встроен: профиль подключится к сети Tor сам при запуске. Кнопка 🧅 в окне браузера — новая цепочка и новый IP.'
      : 'В этой копии нет Tor (запуск из исходников). Выполни «npm run fetch-tor» или используй установленную версию из релиза.' })));
  }
  if (s.id === 'network' && mode === 'tor' && cur.torStaticIp) {
    const box = el('div', { className: 'box' });
    if (cur.torPinnedIp) {
      box.append(el('div', { className: 'result ok', textContent: `Постоянный IP: ${cur.torPinnedIp}${cur.torPinnedCountry ? ' (' + cur.torPinnedCountry + (cur.torPinnedCity ? ', ' + cur.torPinnedCity : '') + ')' : ''}` }),
        el('div', { className: 'row' }, el('button', { textContent: 'Сменить постоянный IP', onclick: async () => {
          cur.torUnpin = true; cur.torPinnedIp = ''; cur.torPinnedExit = '';
          clearTimeout(saveTimer); saveTimer = 1; await flushSave(); renderEditor();
        } })));
    } else {
      box.append(el('div', { className: 'result', textContent: 'Постоянный IP будет выбран при первом запуске профиля и сохранится для следующих.' }));
    }
    sec.append(box);
  }
  for (const f of s.fields) {
    if (f.when && f.when !== mode) continue;
    if (f.key === 'torBridgeLines' && cur.torBridges !== 'custom') continue;
    const ctl = control(f);
    const row = el('div', { className: 'field' + (f.type === 'checkbox' ? ' check' : '') },
      el('label', { textContent: f.label }),
      el('div', { className: 'ctl' }, ctl, actionButton(f)));
    if (f.help) row.append(el('div', { className: 'help', textContent: f.help }));
    if (f.key === 'vpnConfig') {
      const { st, upd } = vpnStatus();
      row.append(st);
      ctl.addEventListener('input', () => { clearTimeout(ctl._t); ctl._t = setTimeout(upd, 300); });
    }
    sec.append(row);
    if (f.key === 'vpnSubscription') sec.append(vpnTools());
  }
  form.append(sec);
  updateLaunch();
  refreshDerived();
}

// подсказки «авто»: что получится, если поле оставить пустым
function refreshDerived() {
  if (!cur) return;
  const d = Derive.derive(Object.assign({}, cur, {
    userAgent: '', platform: '', uaPlatform: '', platformVersion: '', architecture: '', bitness: '', greaseBrand: '', vendor: '', availWidth: '', availHeight: '',
  }), info.chrome);
  const autos = {
    userAgent: d.userAgent, platform: d.platform, uaPlatform: d.uaMeta.platform, platformVersion: d.uaMeta.platformVersion,
    architecture: d.uaMeta.architecture, bitness: d.uaMeta.bitness, vendor: d.vendor,
    greaseBrand: d.uaMeta.brands.find((b) => b.brand.startsWith('Not')).brand,
    availWidth: d.screen.availWidth, availHeight: d.screen.availHeight,
  };
  for (const [k, v] of Object.entries(autos)) if (inputs[k]) inputs[k].placeholder = 'авто: ' + v;
  renderWarnings();
}

function renderWarnings() {
  const w = [];
  const bad = (t) => w.push(['err', t]);
  const warn = (t) => w.push(['', t]);
  if (!cur) return;
  const r = String(cur.webglRenderer || '');
  const mode = Schema.netMode(cur);
  if (mode === 'direct') bad('Режим «напрямую»: сайты видят твой настоящий IP. Для анонимности выбери Tor или прокси.');
  if (mode === 'proxy') {
    if (!cur.proxyHost || !cur.proxyPort) bad('Не заполнены хост и порт прокси.');
    if (cur.proxyType === 'socks4') bad('SOCKS4 отправляет DNS-запросы мимо прокси. Выбери SOCKS5 или HTTP(S).');
    if (cur.webrtc === 'real') bad('WebRTC «как есть» раскрывает реальный IP даже через прокси.');
  }
  if (mode === 'vpn' && !String(cur.vpnConfig || '').trim()) bad('Вставь ключ VPN или открой конфиг WireGuard.');
  if (mode === 'vpn' && !info.xrayAvailable) bad('VPN-движок отсутствует в этой копии программы — профиль не запустится. Установи версию из релиза.');
  if (mode === 'tor' && !info.torAvailable) bad('Tor отсутствует в этой копии программы — профиль не запустится. Установи версию из релиза.');
  if (mode === 'tor' && cur.torStaticIp && cur.identityMode === 'ephemeral') warn('В одноразовом режиме постоянный IP не используется: каждый запуск — новый IP.');
  if (mode === 'tor' && cur.torBridges === 'custom' && !String(cur.torBridgeLines || '').trim()) bad('Выбраны свои мосты, но список пуст.');
  if (mode !== 'direct' && cur.strictNetwork === false) warn('Kill switch выключен: при сбое прокси возможна утечка DNS.');
  if (cur.os === 'windows' && /Metal|Apple|Mesa|OpenGL Engine/.test(r)) warn('Видеокарта не похожа на Windows (там рендерер вида «ANGLE (…) Direct3D11»).');
  if (cur.os === 'macos' && /Direct3D|D3D11|Mesa/.test(r)) warn('Видеокарта не похожа на macOS (там «ANGLE Metal Renderer: Apple M…»).');
  if (cur.os === 'linux' && /Direct3D|Metal/.test(r)) warn('Видеокарта не похожа на Linux.');
  if (cur.os === 'macos' && Number(cur.dpr) === 1 && Number(cur.screenWidth) < 1900) warn('У ноутбуков Mac почти всегда devicePixelRatio = 2.');
  if (!cur.autoGeo && lastIp && lastIp.timezone && lastIp.timezone !== cur.timezone) warn(`Часовой пояс профиля (${cur.timezone}) не совпадает с IP (${lastIp.timezone}).`);
  const firstLang = String(cur.languages || '').split(',')[0].trim();
  if (firstLang && cur.locale && firstLang !== cur.locale) warn('Первый язык в списке языков отличается от локали — так бывает редко.');
  if (cur.fontsMode === 'list' && !String(cur.fontsList || '').trim()) warn('Режим «только шрифты из списка», но список пуст.');
  for (const [k, n] of [['canvas', 'Canvas'], ['webgl', 'WebGL'], ['audio', 'Audio']]) if (cur[k] === 'real') warn(`${n}: отдаётся реальный отпечаток твоего компьютера.`);
  if (cur.brand === 'edge' && cur.os === 'linux') warn('Edge на Linux встречается редко — такой профиль выделяется.');
  const box = $('warnings');
  box.textContent = '';
  for (const [cls, t] of w) box.append(el('div', { className: cls, textContent: '⚠ ' + t }));
}

function updateLaunch() {
  const b = $('btnLaunch');
  const on = cur && running.has(cur.id);
  b.textContent = on ? '■ Остановить' : '▶ Запустить';
  b.classList.toggle('running', !!on);
}

// ---------- кнопки ----------
$('btnNew').onclick = async () => {
  await flushSave();
  const p = await window.api.create($('newOs').value);
  p.name = `Профиль ${profiles.length + 1}`;
  const saved = await window.api.save(p);
  section = 'general';
  await reload(saved.id);
};
$('btnDup').onclick = async () => {
  await flushSave();
  const copy = Object.assign({}, cur, { id: '', name: cur.name + ' (копия)', seed: Presets.newSeed() });
  const saved = await window.api.save(copy);
  await reload(saved.id);
};
$('btnDelete').onclick = async () => {
  if (await window.api.remove(cur.id)) { cur = null; await reload(); }
};
$('btnExport').onclick = async () => { await flushSave(); window.api.exportProfile(cur); };
$('btnImport').onclick = async () => {
  const added = await window.api.importProfiles();
  if (added.length) await reload(added[0].id);
};
$('btnRandom').onclick = () => {
  const keep = { name: cur.name, notes: cur.notes, id: cur.id };
  cur = Object.assign(Presets.randomize(cur), keep);
  scheduleSave();
  renderEditor();
};
$('btnLaunch').onclick = async () => {
  if (running.has(cur.id)) { window.api.stop(cur.id); return; }
  const b = $('btnLaunch');
  b.disabled = true;
  b.textContent = cur.autoGeo ? 'Определяю гео…' : 'Запуск…';
  clearTimeout(saveTimer); saveTimer = null;
  const r = await window.api.launch(cur);
  b.disabled = false;
  cur = Object.assign({}, r.profile);
  if (r.info) lastIp = r.info;
  await reload(cur.id);
  if (r.warning) {
    const box = $('warnings');
    box.prepend(el('div', { className: 'err', textContent: '⚠ ' + r.warning }));
  }
};
$('search').oninput = renderList;

// окно браузера может поменять профиль (щит блокировщика) — подхватываем при возврате
window.addEventListener('focus', () => { if (!saveTimer && cur) reload(cur.id); });

window.api.onStatus((ids) => { running = new Set(ids); renderList(); updateLaunch(); });

function renderUpdate(st) {
  const box = $('update');
  if (!st || ['idle', 'latest', 'checking', 'error'].includes(st.status)) { box.hidden = true; return; }
  box.hidden = false;
  box.textContent = '';
  if (st.status === 'downloading') box.append(el('div', { textContent: `Скачиваю обновление ${st.version || ''}… ${st.percent || 0}%` }));
  if (st.status === 'ready') {
    box.append(el('div', { textContent: `Обновление ${st.version} готово к установке.` }),
      el('button', { className: 'primary', textContent: 'Установить и перезапустить', onclick: () => window.api.updateInstall() }));
  }
  if (st.status === 'available') {
    box.append(el('div', { textContent: `Вышла версия ${st.version}.` }),
      el('button', { className: 'primary', textContent: 'Скачать', onclick: () => window.api.updateInstall() }));
  }
}
window.api.onUpdate(renderUpdate);

(async () => {
  info = await window.api.info();
  $('ver').textContent = `Faceta ${info.version} · Chromium ${info.chrome.split('.')[0]}`;
  $('autoUpdate').checked = info.settings.autoUpdate;
  $('autoUpdate').disabled = !info.updateSupported;
  if (!info.updateSupported) $('autoUpdate').parentElement.title = 'Автообновление работает в установленной версии из релиза';
  $('autoUpdate').onchange = () => window.api.settings({ autoUpdate: $('autoUpdate').checked });
  renderUpdate(info.update);
  const dl = el('datalist', { id: 'tzlist' });
  for (const tz of Intl.supportedValuesOf('timeZone')) dl.append(el('option', { value: tz }));
  document.body.append(dl);
  await reload();
})();
