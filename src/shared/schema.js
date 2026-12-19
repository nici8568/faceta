// Описание всех настроек профиля. По этой схеме строится форма в менеджере
// и заполняются значения по умолчанию. Пустое поле с пометкой «авто» значит:
// значение вычисляется из ОС/пресета (см. derive.js).
(function (root) {
  const opt = (pairs) => pairs.map(([value, label]) => ({ value, label }));

  const PERM = opt([['ask', 'Спрашивать'], ['allow', 'Разрешать'], ['block', 'Блокировать']]);

  const SECTIONS = [
    {
      id: 'general', title: 'Основное', fields: [
        { key: 'name', label: 'Название профиля', type: 'text', def: 'Новый профиль' },
        { key: 'notes', label: 'Заметки', type: 'textarea', def: '' },
        { key: 'startUrl', label: 'Стартовая страница', type: 'text', def: '', placeholder: 'пусто = встроенная страница с тестами' },
        { key: 'searchEngine', label: 'Поиск из адресной строки', type: 'select', def: 'duckduckgo',
          options: opt([['duckduckgo', 'DuckDuckGo'], ['startpage', 'Startpage'], ['brave', 'Brave Search'], ['google', 'Google'], ['bing', 'Bing'], ['yandex', 'Яндекс']]) },
        { key: 'windowWidth', label: 'Ширина окна', type: 'number', def: 1280, min: 400, max: 7680 },
        { key: 'windowHeight', label: 'Высота окна', type: 'number', def: 800, min: 300, max: 4320 },
        { key: 'identityMode', label: 'Личность', type: 'select', def: 'persistent',
          options: opt([['persistent', 'Постоянная — для аккаунтов (cookies и отпечаток сохраняются)'], ['ephemeral', 'Одноразовая — каждый запуск новый человек, всё стирается']]),
          help: 'Одноразовая: при каждом запуске новое случайное железо, новый отпечаток и новая цепочка Tor, а данные живут во временной папке и удаляются при закрытии. Сессии нельзя связать между собой.' },
        { key: 'seed', label: 'Seed шума (Canvas/Audio/WebGL)', type: 'text', def: '', action: 'seed',
          help: 'Один seed = один и тот же «отпечаток» между запусками. Смена seed = новый отпечаток.' },
      ],
    },
    {
      id: 'network', title: 'Сеть и прокси', fields: [
        { key: 'networkMode', label: 'Как выходить в интернет', type: 'select', def: 'tor',
          options: opt([['tor', 'Tor — бесплатно, максимальная анонимность'], ['vpn', 'Свой VPN — ключ VLESS / VMess / Trojan / Shadowsocks (Outline) / WireGuard'],
            ['proxy', 'Свой прокси (HTTP / HTTPS / SOCKS5)'], ['direct', 'Напрямую — без защиты IP']]) },
        { key: 'vpnConfig', when: 'vpn', label: 'Ключ VPN или конфиг WireGuard', type: 'textarea', def: '', secret: true,
          placeholder: 'vless://…  vmess://…  trojan://…  ss://…\nили содержимое файла WireGuard (.conf)',
          help: 'Ключ выдаёт VPN-сервис (обычно в личном кабинете или боте). Хранится зашифрованным. VPN работает только внутри этого профиля и не влияет на остальной компьютер.' },
        { key: 'vpnSubscription', when: 'vpn', label: 'Ссылка подписки (если дали)', type: 'text', def: '', placeholder: 'https://…' },
        { key: 'strictNetwork', label: 'Kill switch: никакого трафика мимо Tor / VPN / прокси', type: 'checkbox', def: true,
          help: 'Профиль не запустится без защищённого соединения, а если Tor, VPN или прокси отвалится — сайты просто перестанут открываться, настоящий IP не утечёт.' },
        { key: 'torExitCountry', when: 'tor', label: 'Tor: страна выхода', type: 'select', def: '',
          options: opt([['', 'Любая (быстрее и анонимнее)'], ['de', 'Германия'], ['nl', 'Нидерланды'], ['us', 'США'], ['gb', 'Великобритания'], ['fr', 'Франция'],
            ['ch', 'Швейцария'], ['se', 'Швеция'], ['fi', 'Финляндия'], ['no', 'Норвегия'], ['at', 'Австрия'], ['pl', 'Польша'], ['cz', 'Чехия'],
            ['ro', 'Румыния'], ['es', 'Испания'], ['it', 'Италия'], ['ca', 'Канада'], ['lu', 'Люксембург'], ['is', 'Исландия'], ['jp', 'Япония'], ['sg', 'Сингапур'],
            ['be', 'Бельгия'], ['dk', 'Дания'], ['ie', 'Ирландия'], ['ee', 'Эстония'], ['lv', 'Латвия'], ['lt', 'Литва'], ['bg', 'Болгария'], ['md', 'Молдова'],
            ['ua', 'Украина'], ['hu', 'Венгрия'], ['sk', 'Словакия'], ['pt', 'Португалия'], ['gr', 'Греция'], ['hk', 'Гонконг'], ['au', 'Австралия'], ['br', 'Бразилия']]),
          help: 'Любая: страна выхода постоянно меняется, поэтому часовой пояс ставится UTC, язык английский, геолокация запрещена — как в Tor Browser. Конкретная страна: время, язык и координаты этой страны (чуть медленнее).' },
        { key: 'torStaticIp', when: 'tor', label: 'Tor: постоянный IP (закрепить выходной узел)', type: 'checkbox', def: false,
          help: 'Профиль выбирает надёжный выходной узел (в выбранной стране) и всегда выходит с его IP — удобно для аккаунтов. Если узел пропадёт из сети, будет выбран новый. Анонимность чуть ниже: все сайты видят один и тот же IP.' },
        { key: 'torPerSite', when: 'tor', label: 'Tor: отдельная цепочка для каждого сайта', type: 'checkbox', def: true,
          help: 'Разные сайты видят разные IP и не могут связать тебя по адресу.' },
        { key: 'torBridges', when: 'tor', label: 'Tor: мосты (если Tor заблокирован)', type: 'select', def: 'none',
          options: opt([['none', 'Без мостов'], ['snowflake', 'Snowflake (встроенные)'], ['obfs4', 'obfs4 (встроенные)'], ['webtunnel', 'WebTunnel (встроенные)'],
            ['meek', 'meek (встроенные, медленно)'], ['custom', 'Свои мосты']]),
          help: 'В странах, где Tor блокируют (например, в России), без мостов он не подключится. Свежие мосты: bridges.torproject.org или Telegram-бот @GetBridgesBot.' },
        { key: 'torBridgeLines', when: 'tor', label: 'Свои мосты (по одному на строку)', type: 'textarea', def: '', placeholder: 'obfs4 1.2.3.4:443 FINGERPRINT cert=... iat-mode=0' },
        { key: 'proxyType', when: 'proxy', label: 'Тип прокси', type: 'select', def: 'http',
          options: opt([['http', 'HTTP'], ['https', 'HTTPS'], ['socks5', 'SOCKS5'], ['socks4', 'SOCKS4 (утечка DNS — не рекомендуется)']]) },
        { key: 'proxyHost', when: 'proxy', label: 'Хост', type: 'text', def: '', placeholder: '1.2.3.4 или proxy.example.com' },
        { key: 'proxyPort', when: 'proxy', label: 'Порт', type: 'number', def: '', min: 1, max: 65535 },
        { key: 'proxyUser', when: 'proxy', label: 'Логин', type: 'text', def: '' },
        { key: 'proxyPass', when: 'proxy', label: 'Пароль', type: 'password', def: '',
          help: 'Логин и пароль поддерживаются для HTTP, HTTPS и SOCKS5.' },
        { key: 'proxyBypass', when: 'proxy', label: 'Не проксировать (через запятую)', type: 'text', def: '', placeholder: 'например: localhost,*.lan' },
        { key: 'webrtc', label: 'WebRTC (в режиме Tor всегда выключен)', type: 'select', def: 'proxy_only',
          options: opt([['proxy_only', 'Только через прокси (не светит реальный IP)'], ['disable', 'Отключить полностью'], ['public_only', 'Только публичный интерфейс'], ['real', 'Как есть (утечка IP!)']]) },
        { key: 'dnt', label: 'Do Not Track (DNT: 1)', type: 'checkbox', def: false },
        { key: 'gpc', label: 'Global Privacy Control (Sec-GPC: 1)', type: 'checkbox', def: false },
        { key: 'extraHeaders', label: 'Доп. HTTP-заголовки', type: 'textarea', def: '', placeholder: 'Имя: значение\n(по одному на строку)' },
      ],
    },
    {
      id: 'adblock', title: 'Блокировка рекламы', fields: [
        { key: 'adblock', label: 'Блокировщик', type: 'select', def: 'ads',
          options: opt([['ads', 'Реклама и трекеры'], ['full', 'Реклама, трекеры, cookie-баннеры и раздражители'], ['off', 'Выключен']]),
          help: 'В окне браузера включается/выключается кнопкой со щитом. Правый клик по щиту — исключение для текущего сайта.' },
        { key: 'adblockCustom', label: 'Свои правила (синтаксис uBlock/AdBlock)', type: 'textarea', def: '', placeholder: '||ads.example.com^\nexample.com##.banner' },
        { key: 'adblockWhitelist', label: 'Сайты-исключения (по одному на строку)', type: 'textarea', def: '', placeholder: 'example.com' },
      ],
    },
    {
      id: 'geo', title: 'Гео, язык, время', fields: [
        { key: 'autoGeo', label: 'При запуске брать страну/время/язык/координаты из IP прокси', type: 'checkbox', def: true },
        { key: 'timezone', label: 'Часовой пояс', type: 'timezone', def: 'Europe/Berlin' },
        { key: 'locale', label: 'Локаль (Intl, navigator.language)', type: 'text', def: 'de-DE', placeholder: 'en-US' },
        { key: 'languages', label: 'Языки (navigator.languages, через запятую)', type: 'text', def: 'de-DE,de,en-US,en' },
        { key: 'geoMode', label: 'Запросы геолокации', type: 'select', def: 'ask', options: PERM },
        { key: 'latitude', label: 'Широта', type: 'number', def: 52.52, step: 'any' },
        { key: 'longitude', label: 'Долгота', type: 'number', def: 13.405, step: 'any' },
        { key: 'accuracy', label: 'Точность (м)', type: 'number', def: 100, min: 1 },
        { key: 'colorScheme', label: 'Тема (prefers-color-scheme)', type: 'select', def: 'light',
          options: opt([['light', 'Светлая'], ['dark', 'Тёмная'], ['system', 'Как в системе']]) },
        { key: 'reducedMotion', label: 'prefers-reduced-motion', type: 'select', def: 'no-preference',
          options: opt([['no-preference', 'no-preference'], ['reduce', 'reduce'], ['system', 'Как в системе']]) },
      ],
    },
    {
      id: 'system', title: 'Система и User-Agent', fields: [
        { key: 'os', label: 'Операционная система', type: 'select', def: 'windows',
          options: opt([['windows', 'Windows 10/11'], ['macos', 'macOS'], ['linux', 'Linux']]) },
        { key: 'brand', label: 'Браузер', type: 'select', def: 'chrome',
          options: opt([['chrome', 'Google Chrome'], ['edge', 'Microsoft Edge'], ['chromium', 'Chromium']]) },
        { key: 'userAgent', label: 'User-Agent', type: 'text', def: '', auto: true,
          help: 'Версия движка всегда берётся реальная — иначе её легко вычислить по поддерживаемым функциям.' },
        { key: 'platform', label: 'navigator.platform', type: 'text', def: '', auto: true },
        { key: 'uaPlatform', label: 'Client Hints: platform', type: 'text', def: '', auto: true },
        { key: 'platformVersion', label: 'Client Hints: platformVersion', type: 'text', def: '', auto: true },
        { key: 'architecture', label: 'Client Hints: architecture', type: 'text', def: '', auto: true },
        { key: 'bitness', label: 'Client Hints: bitness', type: 'text', def: '', auto: true },
        { key: 'greaseBrand', label: 'Client Hints: GREASE-бренд', type: 'text', def: '', auto: true },
        { key: 'vendor', label: 'navigator.vendor', type: 'text', def: '', auto: true },
        { key: 'chromeObject', label: 'Эмулировать window.chrome как в Chrome', type: 'checkbox', def: true },
      ],
    },
    {
      id: 'screen', title: 'Экран', fields: [
        { key: 'screenWidth', label: 'screen.width', type: 'number', def: 1920 },
        { key: 'screenHeight', label: 'screen.height', type: 'number', def: 1080 },
        { key: 'availWidth', label: 'screen.availWidth', type: 'number', def: '', auto: true },
        { key: 'availHeight', label: 'screen.availHeight', type: 'number', def: '', auto: true },
        { key: 'colorDepth', label: 'colorDepth / pixelDepth', type: 'select', def: 24, options: opt([[24, '24'], [30, '30'], [32, '32']]) },
        { key: 'dpr', label: 'devicePixelRatio', type: 'number', def: 1, step: 'any', min: 0.5, max: 4 },
        { key: 'realDpr', label: 'Реально рендерить с этим масштабом (CSS-медиазапросы тоже совпадут)', type: 'checkbox', def: false },
      ],
    },
    {
      id: 'hardware', title: 'Железо и API устройства', fields: [
        { key: 'cores', label: 'Ядер CPU (hardwareConcurrency)', type: 'select', def: 8, options: opt([2, 4, 6, 8, 10, 12, 16, 20, 24, 32].map((n) => [n, String(n)])) },
        { key: 'memory', label: 'Память ГБ (deviceMemory)', type: 'select', def: 8, options: opt([0.25, 0.5, 1, 2, 4, 8].map((n) => [n, String(n)])) },
        { key: 'maxTouchPoints', label: 'maxTouchPoints', type: 'number', def: 0, min: 0, max: 20 },
        { key: 'battery', label: 'Battery API', type: 'select', def: 'fake', options: opt([['fake', 'Подменить'], ['block', 'Скрыть'], ['real', 'Реальная']]) },
        { key: 'batteryLevel', label: 'Заряд (0–1)', type: 'number', def: 1, step: 'any', min: 0, max: 1 },
        { key: 'batteryCharging', label: 'Заряжается', type: 'checkbox', def: true },
        { key: 'connection', label: 'Network Information API', type: 'select', def: 'fake', options: opt([['fake', 'Подменить'], ['block', 'Скрыть'], ['real', 'Реальное']]) },
        { key: 'connType', label: 'effectiveType', type: 'select', def: '4g', options: opt([['4g', '4g'], ['3g', '3g'], ['2g', '2g'], ['slow-2g', 'slow-2g']]) },
        { key: 'connRtt', label: 'rtt (мс)', type: 'number', def: 50, min: 0 },
        { key: 'connDownlink', label: 'downlink (Мбит/с)', type: 'number', def: 10, step: 'any', min: 0 },
        { key: 'connSaveData', label: 'saveData', type: 'checkbox', def: false },
        { key: 'storageQuotaGb', label: 'Квота хранилища, ГБ (0 = реальная)', type: 'number', def: 0, min: 0, step: 'any' },
      ],
    },
    {
      id: 'graphics', title: 'Canvas, WebGL, WebGPU', fields: [
        { key: 'canvas', label: 'Canvas', type: 'select', def: 'noise', options: opt([['noise', 'Шум (уникальный по seed)'], ['block', 'Блокировать чтение'], ['real', 'Реальный']]) },
        { key: 'webgl', label: 'WebGL', type: 'select', def: 'noise', options: opt([['noise', 'Подмена GPU + шум'], ['spoof', 'Только подмена GPU'], ['block', 'Отключить WebGL'], ['real', 'Реальный']]) },
        { key: 'gpuPreset', label: 'Пресет видеокарты', type: 'gpu', def: '' },
        { key: 'webglVendor', label: 'WebGL UNMASKED_VENDOR', type: 'text', def: 'Google Inc. (NVIDIA)' },
        { key: 'webglRenderer', label: 'WebGL UNMASKED_RENDERER', type: 'text', def: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)' },
        { key: 'webgpu', label: 'WebGPU', type: 'select', def: 'spoof', options: opt([['spoof', 'Подменить данные адаптера'], ['block', 'Отключить'], ['real', 'Реальный']]) },
        { key: 'clientRects', label: 'Шум в ClientRects / measureText', type: 'checkbox', def: true },
      ],
    },
    {
      id: 'audio', title: 'Аудио и медиаустройства', fields: [
        { key: 'audio', label: 'AudioContext', type: 'select', def: 'noise', options: opt([['noise', 'Шум'], ['block', 'Блокировать'], ['real', 'Реальный']]) },
        { key: 'mediaDevices', label: 'Список камер/микрофонов', type: 'select', def: 'fake', options: opt([['fake', 'Подменить'], ['block', 'Пустой'], ['real', 'Реальный']]) },
        { key: 'micCount', label: 'Микрофонов', type: 'number', def: 1, min: 0, max: 5 },
        { key: 'camCount', label: 'Камер', type: 'number', def: 1, min: 0, max: 5 },
        { key: 'speakerCount', label: 'Динамиков', type: 'number', def: 1, min: 0, max: 5 },
        { key: 'speechVoices', label: 'Голоса синтеза речи', type: 'select', def: 'block', options: opt([['block', 'Скрыть'], ['real', 'Реальные']]) },
      ],
    },
    {
      id: 'fonts', title: 'Шрифты', fields: [
        { key: 'fontsMode', label: 'Режим', type: 'select', def: 'list',
          options: opt([['list', 'Показывать сайтам только шрифты из списка'], ['noise', 'Только шум в измерениях'], ['real', 'Реальные']]) },
        { key: 'fontsList', label: 'Разрешённые шрифты (по одному на строку)', type: 'textarea', def: '', action: 'fonts',
          help: 'Шрифт из списка, которого нет в твоей системе, сайт всё равно не увидит: добавить шрифт нельзя, можно только скрыть лишние.' },
      ],
    },
    {
      id: 'api', title: 'Плагины, разрешения, приватность', fields: [
        { key: 'plugins', label: 'navigator.plugins', type: 'select', def: 'chrome', options: opt([['chrome', 'Стандартные Chrome (5 PDF)'], ['empty', 'Пусто'], ['real', 'Реальные']]) },
        { key: 'pdfViewer', label: 'navigator.pdfViewerEnabled', type: 'checkbox', def: true },
        { key: 'permNotifications', label: 'Уведомления', type: 'select', def: 'block', options: PERM },
        { key: 'permCamera', label: 'Камера', type: 'select', def: 'ask', options: PERM },
        { key: 'permMicrophone', label: 'Микрофон', type: 'select', def: 'ask', options: PERM },
        { key: 'permClipboard', label: 'Чтение буфера обмена', type: 'select', def: 'ask', options: PERM },
        { key: 'permOther', label: 'Прочие разрешения (MIDI, USB, HID…)', type: 'select', def: 'block', options: PERM },
        { key: 'block3pCookies', label: 'Блокировать сторонние cookies (трекинг между сайтами)', type: 'checkbox', def: true },
        { key: 'clearOnExit', label: 'Удалять cookies, кэш и хранилища при закрытии', type: 'checkbox', def: false },
        { key: 'blockImages', label: 'Не загружать картинки', type: 'checkbox', def: false },
      ],
    },
  ];

  // режим сети с учётом старых профилей (до появления networkMode)
  function netMode(p) {
    if (p.networkMode) return p.networkMode;
    return p.proxyType && p.proxyType !== 'none' && p.proxyHost ? 'proxy' : 'direct';
  }

  function defaults() {
    const p = {};
    for (const s of SECTIONS) for (const f of s.fields) p[f.key] = f.def;
    return p;
  }

  const Schema = { SECTIONS, defaults, netMode };
  if (typeof module !== 'undefined' && module.exports) module.exports = Schema;
  else root.Schema = Schema;
})(typeof window !== 'undefined' ? window : globalThis);
