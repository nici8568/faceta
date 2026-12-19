// Пресеты: видеокарты, экраны, шрифты по ОС, язык по стране, генератор
// случайного, но согласованного профиля.
(function (root) {
  const GPUS = {
    windows: [
      ['NVIDIA GeForce RTX 3060', 'Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
      ['NVIDIA GeForce RTX 4060', 'Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 (0x00002882) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
      ['NVIDIA GeForce GTX 1650', 'Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 (0x00001F82) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
      ['NVIDIA GeForce GTX 1060 6GB', 'Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB (0x000010DF) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
      ['Intel UHD Graphics 620', 'Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
      ['Intel Iris Xe Graphics', 'Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
      ['AMD Radeon RX 6600', 'Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon RX 6600 (0x000073FF) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
      ['AMD Radeon Graphics (встроенная)', 'Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
    ],
    macos: [
      ['Apple M1', 'Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)'],
      ['Apple M2', 'Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)'],
      ['Apple M3 Pro', 'Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)'],
      ['Intel Iris Plus (Mac)', 'Google Inc. (Intel Inc.)', 'ANGLE (Intel Inc., Intel(R) Iris(TM) Plus Graphics OpenGL Engine, OpenGL 4.1)'],
    ],
    linux: [
      ['Intel UHD 620 (Mesa)', 'Google Inc. (Intel)', 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)'],
      ['AMD Radeon (Mesa)', 'Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon RX 580 Series (radeonsi, polaris10, LLVM 17.0.6, DRM 3.54, 6.5.0), OpenGL 4.6)'],
      ['NVIDIA GTX 1660 (Linux)', 'Google Inc. (NVIDIA Corporation)', 'ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1660 SUPER/PCIe/SSE2, OpenGL 4.5.0)'],
    ],
  };

  const SCREENS = {
    windows: [[1920, 1080, 1], [1920, 1080, 1.25], [1366, 768, 1], [1536, 864, 1.25], [2560, 1440, 1], [1440, 900, 1], [1600, 900, 1], [1280, 1024, 1]],
    macos: [[1440, 900, 2], [1512, 982, 2], [1728, 1117, 2], [1680, 1050, 2], [1920, 1080, 1], [2560, 1440, 1]],
    linux: [[1920, 1080, 1], [1366, 768, 1], [2560, 1440, 1], [1600, 900, 1]],
  };

  const FONTS = {
    windows: ['Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Cambria Math', 'Candara', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel',
      'Courier New', 'Ebrima', 'Franklin Gothic Medium', 'Gabriola', 'Gadugi', 'Georgia', 'Impact', 'Ink Free', 'Javanese Text', 'Leelawadee UI',
      'Lucida Console', 'Lucida Sans Unicode', 'Malgun Gothic', 'Marlett', 'Microsoft Himalaya', 'Microsoft JhengHei', 'Microsoft New Tai Lue',
      'Microsoft PhagsPa', 'Microsoft Sans Serif', 'Microsoft Tai Le', 'Microsoft YaHei', 'Microsoft Yi Baiti', 'MingLiU-ExtB', 'Mongolian Baiti',
      'MS Gothic', 'MV Boli', 'Myanmar Text', 'Nirmala UI', 'Palatino Linotype', 'Segoe MDL2 Assets', 'Segoe Print', 'Segoe Script', 'Segoe UI',
      'Segoe UI Emoji', 'Segoe UI Historic', 'Segoe UI Symbol', 'SimSun', 'Sitka', 'Sylfaen', 'Symbol', 'Tahoma', 'Times New Roman',
      'Trebuchet MS', 'Verdana', 'Webdings', 'Wingdings', 'Yu Gothic'],
    macos: ['American Typewriter', 'Andale Mono', 'Arial', 'Arial Black', 'Arial Narrow', 'Arial Rounded MT Bold', 'Arial Unicode MS', 'Avenir',
      'Avenir Next', 'Avenir Next Condensed', 'Baskerville', 'Big Caslon', 'Bradley Hand', 'Brush Script MT', 'Chalkboard', 'Chalkboard SE',
      'Chalkduster', 'Charter', 'Cochin', 'Comic Sans MS', 'Copperplate', 'Courier', 'Courier New', 'Didot', 'Futura', 'Geneva', 'Georgia',
      'Gill Sans', 'Helvetica', 'Helvetica Neue', 'Herculanum', 'Hoefler Text', 'Impact', 'Lucida Grande', 'Luminari', 'Marker Felt', 'Menlo',
      'Monaco', 'Noteworthy', 'Optima', 'Palatino', 'Papyrus', 'Phosphate', 'Rockwell', 'Savoye LET', 'SignPainter', 'Skia', 'Snell Roundhand',
      'Tahoma', 'Times', 'Times New Roman', 'Trattatello', 'Trebuchet MS', 'Verdana', 'Zapfino'],
    linux: ['DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif', 'Liberation Mono', 'Liberation Sans', 'Liberation Serif', 'Noto Color Emoji',
      'Noto Mono', 'Noto Sans', 'Noto Serif', 'Ubuntu', 'Ubuntu Mono', 'Cantarell', 'FreeMono', 'FreeSans', 'FreeSerif'],
  };

  // Страна (ISO) -> основная локаль
  const COUNTRY_LOCALE = {
    US: 'en-US', GB: 'en-GB', CA: 'en-CA', AU: 'en-AU', NZ: 'en-NZ', IE: 'en-IE', IN: 'en-IN', SG: 'en-SG', PH: 'en-PH', ZA: 'en-ZA',
    DE: 'de-DE', AT: 'de-AT', CH: 'de-CH', FR: 'fr-FR', BE: 'nl-BE', NL: 'nl-NL', LU: 'fr-LU', ES: 'es-ES', MX: 'es-MX', AR: 'es-AR',
    CO: 'es-CO', CL: 'es-CL', PE: 'es-PE', IT: 'it-IT', PT: 'pt-PT', BR: 'pt-BR', PL: 'pl-PL', CZ: 'cs-CZ', SK: 'sk-SK', HU: 'hu-HU',
    RO: 'ro-RO', BG: 'bg-BG', GR: 'el-GR', SE: 'sv-SE', NO: 'nb-NO', DK: 'da-DK', FI: 'fi-FI', EE: 'et-EE', LV: 'lv-LV', LT: 'lt-LT',
    RU: 'ru-RU', BY: 'ru-BY', KZ: 'ru-KZ', UA: 'uk-UA', GE: 'ka-GE', AM: 'hy-AM', AZ: 'az-AZ', UZ: 'uz-UZ', KG: 'ru-KG', MD: 'ro-MD',
    RS: 'sr-RS', HR: 'hr-HR', SI: 'sl-SI', TR: 'tr-TR', IL: 'he-IL', AE: 'ar-AE', SA: 'ar-SA', EG: 'ar-EG', JP: 'ja-JP', KR: 'ko-KR',
    CN: 'zh-CN', HK: 'zh-HK', TW: 'zh-TW', TH: 'th-TH', VN: 'vi-VN', ID: 'id-ID', MY: 'ms-MY', CY: 'el-CY', IS: 'is-IS', MT: 'en-MT',
  };

  function languagesFor(locale) {
    const lang = locale.split('-')[0];
    const list = [locale, lang];
    if (lang !== 'en') list.push('en-US', 'en');
    return [...new Set(list)].join(',');
  }

  function rand(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function newSeed() { return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10); }

  // Случайный, но правдоподобный набор «железа» для выбранной ОС
  function randomize(p) {
    const os = p.os || rand(['windows', 'windows', 'windows', 'macos', 'linux']);
    const [w, h, dpr] = rand(SCREENS[os]);
    const gpu = rand(GPUS[os]);
    const out = Object.assign({}, p, {
      os, screenWidth: w, screenHeight: h, dpr, availWidth: '', availHeight: '',
      webglVendor: gpu[1], webglRenderer: gpu[2], gpuPreset: gpu[0],
      cores: os === 'macos' ? rand([8, 10, 12]) : rand([4, 6, 8, 8, 12, 16]),
      memory: rand([8, 8, 4]),
      fontsList: FONTS[os].join('\n'),
      seed: newSeed(),
      batteryLevel: Math.round((0.5 + Math.random() * 0.5) * 100) / 100,
      batteryCharging: Math.random() > 0.4,
      connRtt: rand([50, 50, 100, 150]), connDownlink: rand([10, 10, 5.5, 8.4]),
      userAgent: '', platform: '', uaPlatform: '', platformVersion: '', architecture: '', bitness: '', greaseBrand: '', vendor: '',
    });
    return out;
  }

  const Presets = { GPUS, SCREENS, FONTS, COUNTRY_LOCALE, languagesFor, randomize, newSeed };
  if (typeof module !== 'undefined' && module.exports) module.exports = Presets;
  else root.Presets = Presets;
})(typeof window !== 'undefined' ? window : globalThis);
