const $ = (id) => document.getElementById(id);
let state = { tabs: [], activeId: null };
let editing = false;

function render() {
  const box = $('tabs');
  box.textContent = '';
  for (const t of state.tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (t.id === state.activeId ? ' active' : '');
    el.title = t.title + '\n' + t.url;
    if (t.favicon && !t.loading) {
      const img = document.createElement('img');
      img.src = t.favicon;
      img.onerror = () => img.replaceWith(Object.assign(document.createElement('span'), { className: 'dot' }));
      el.appendChild(img);
    } else {
      el.appendChild(Object.assign(document.createElement('span'), { className: 'dot' + (t.loading ? ' loading' : '') }));
    }
    el.appendChild(Object.assign(document.createElement('span'), { className: 'title', textContent: t.title }));
    const x = Object.assign(document.createElement('button'), { className: 'x', textContent: '×', title: 'Закрыть (Ctrl+W)' });
    x.onclick = (e) => { e.stopPropagation(); window.ui.send('close', t.id); };
    el.appendChild(x);
    el.onmousedown = (e) => { if (e.button === 1) { e.preventDefault(); window.ui.send('close', t.id); } };
    el.onclick = () => window.ui.send('switch', t.id);
    box.appendChild(el);
  }
  const a = state.tabs.find((t) => t.id === state.activeId);
  if (a) {
    $('back').disabled = !a.canBack;
    $('fwd').disabled = !a.canForward;
    $('reload').innerHTML = a.loading ? '&#10005;' : '&#8635;';
    $('reload').title = a.loading ? 'Остановить' : 'Обновить (F5)';
    const sh = $('shield');
    const off = state.adblock === 'off';
    sh.className = off ? 'off' : a.siteAllowed ? 'site' : '';
    $('bcount').textContent = off || a.siteAllowed ? '' : String(a.blocked || 0);
    sh.title = off ? 'Блокировщик рекламы выключен. Клик — включить.'
      : a.siteAllowed ? 'На этом сайте блокировка отключена. Правый клик — снова блокировать здесь.'
        : `Заблокировано на странице: ${a.blocked || 0}.\nКлик — выключить блокировщик.\nПравый клик — не блокировать на этом сайте.`;
    if (!editing) $('addr').value = /^file:.*start\.html$/.test(a.url) ? '' : a.url;
  }
}

window.ui.on('tabs', (s) => { state = s; render(); });
window.ui.on('profile', (p) => {
  $('pname').textContent = p.name + (p.ephemeral ? ' · одноразовый' : '');
  $('onion').hidden = p.mode !== 'tor';
  $('onion').title = p.staticIp ? 'Сменить постоянный IP (закрепить другой выходной узел)' : 'Новая цепочка Tor: новый IP';
  $('onion').classList.toggle('busy', !p.ip);
  const ip = $('pip');
  const via = p.mode === 'tor' ? (p.staticIp ? 'Tor · постоянный IP' : 'Tor') : p.mode === 'vpn' ? 'VPN' : p.mode === 'proxy' ? 'прокси' : 'НАПРЯМУЮ';
  if (!p.ip) { ip.textContent = `${via} · проверка IP…`; ip.className = ''; return; }
  if (p.ip.error) { ip.textContent = `${via} · IP не определён: ${p.ip.error}`; ip.className = 'bad'; return; }
  ip.textContent = `${via} · ${p.ip.ip} · ${p.ip.countryCode || ''} ${p.ip.city || ''}`;
  ip.className = p.mode === 'direct' ? 'bad' : 'good';
  $('badge').title = `Часовой пояс профиля: ${p.tz}\nЛокаль: ${p.locale}\nЧасовой пояс IP: ${p.ip.timezone || '?'}`
    + (p.ip.timezone && p.ip.timezone !== p.tz ? '\n⚠ Не совпадает с часовым поясом IP!' : '');
});
window.ui.on('focus-address', () => { $('addr').focus(); $('addr').select(); });

window.ui.on('net', (n) => {
  const box = $('net');
  document.querySelector('#net .logo').textContent = n.mode === 'tor' ? '🧅' : n.mode === 'vpn' ? '🛡️' : '🔒';
  box.className = n.state === 'ready' ? 'hidden' : n.state === 'error' ? 'error' : '';
  if (n.state === 'connecting') {
    $('netTitle').textContent = n.percent >= 100 ? 'Почти готово' : 'Подключение…';
    $('netBar').style.width = (n.percent || 0) + '%';
    $('netText').textContent = (n.percent ? n.percent + '% · ' : '') + (n.text || '');
    $('netRetry').hidden = true;
  } else if (n.state === 'error') {
    $('netTitle').textContent = 'Нет защищённого соединения';
    $('netText').textContent = n.text + (n.tor ? '\n\nЕсли Tor заблокирован в твоей стране — включи мосты в настройках профиля (раздел «Сеть»).' : '');
    $('netRetry').hidden = false;
  }
});
$('netRetry').onclick = () => window.ui.send('net-retry');
$('onion').onclick = () => { $('onion').classList.add('busy'); window.ui.send('tor-newnym'); };
$('shield').onclick = () => window.ui.send('adblock-toggle');
$('shield').oncontextmenu = (e) => { e.preventDefault(); window.ui.send('adblock-site'); };
$('newtab').onclick = () => window.ui.send('new');
$('back').onclick = () => window.ui.send('back');
$('fwd').onclick = () => window.ui.send('forward');
$('home').onclick = () => window.ui.send('home');
$('reload').onclick = () => {
  const a = state.tabs.find((t) => t.id === state.activeId);
  window.ui.send(a && a.loading ? 'stop' : 'reload');
};
$('addr').addEventListener('focus', () => { editing = true; setTimeout(() => $('addr').select(), 0); });
$('addr').addEventListener('blur', () => { editing = false; render(); });
$('addr').addEventListener('keydown', (e) => { if (e.key === 'Escape') { editing = false; render(); $('addr').blur(); } });
$('addrform').onsubmit = (e) => {
  e.preventDefault();
  editing = false;
  window.ui.send('navigate', $('addr').value);
  $('addr').blur();
};
window.ui.send('ready');
