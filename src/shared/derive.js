// Из настроек профиля вычисляет полный согласованный «отпечаток»:
// UA, Client Hints, экран, языки и т.д. Пустые «авто»-поля заполняются
// по выбранной ОС.
(function (root) {
  const OS = {
    windows: { platform: 'Win32', uaPlatform: 'Windows', platformVersion: '19.0.0', architecture: 'x86', bitness: '64',
      token: 'Windows NT 10.0; Win64; x64', taskbar: 48 },
    macos: { platform: 'MacIntel', uaPlatform: 'macOS', platformVersion: '15.5.0', architecture: 'arm', bitness: '64',
      token: 'Macintosh; Intel Mac OS X 10_15_7', taskbar: 25 },
    linux: { platform: 'Linux x86_64', uaPlatform: 'Linux', platformVersion: '6.8.0', architecture: 'x86', bitness: '64',
      token: 'X11; Linux x86_64', taskbar: 32 },
  };

  // Алгоритм GREASE-бренда как в Chromium (зависит от major-версии)
  function grease(major) {
    const chars = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
    const versions = ['8', '99', '24'];
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    return {
      brand: 'Not' + chars[major % 11] + 'A' + chars[(major + 1) % 11] + 'Brand',
      version: versions[major % 3],
      order: orders[major % 6],
    };
  }

  const val = (v, auto) => (v === '' || v === undefined || v === null ? auto : v);
  const num = (v, auto) => (v === '' || v === undefined || v === null || isNaN(Number(v)) ? auto : Number(v));

  function acceptLanguageOf(list) {
    return list.map((l, i) => (i === 0 ? l : `${l};q=${Math.max(0.1, 1 - i * 0.1).toFixed(1)}`)).join(',');
  }

  function derive(p, chromeFullVersion) {
    const os = OS[p.os] || OS.windows;
    const full = chromeFullVersion || '140.0.0.0';
    const major = parseInt(full, 10);
    const reduced = `${major}.0.0.0`;

    let arch = val(p.architecture, os.architecture);
    if (p.os === 'macos' && !p.architecture) arch = /Apple/.test(p.webglRenderer || '') ? 'arm' : 'x86';

    let ua = val(p.userAgent, '');
    if (!ua) {
      ua = `Mozilla/5.0 (${os.token}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${reduced} Safari/537.36`;
      if (p.brand === 'edge') ua += ` Edg/${reduced}`;
    }

    const g = grease(major);
    const gBrand = val(p.greaseBrand, g.brand);
    const named = p.brand === 'edge' ? 'Microsoft Edge' : p.brand === 'chromium' ? null : 'Google Chrome';
    const slots = [null, null, null];
    slots[g.order[0]] = { brand: gBrand, version: g.version };
    slots[g.order[1]] = { brand: 'Chromium', version: String(major) };
    slots[g.order[2]] = named ? { brand: named, version: String(major) } : null;
    const brands = slots.filter(Boolean);
    const fullVersionList = brands.map((b) => ({
      brand: b.brand, version: b.brand === gBrand ? `${g.version}.0.0.0` : full,
    }));

    const languages = String(p.languages || p.locale || 'en-US').split(',').map((s) => s.trim()).filter(Boolean);
    const locale = val(p.locale, languages[0]);

    const sw = num(p.screenWidth, 1920), sh = num(p.screenHeight, 1080);

    return {
      seed: p.seed || 'default-seed',
      os: p.os, brand: p.brand,
      userAgent: ua,
      appVersion: ua.replace(/^Mozilla\//, ''),
      platform: val(p.platform, os.platform),
      vendor: val(p.vendor, 'Google Inc.'),
      uaMeta: {
        brands, fullVersionList, fullVersion: full,
        platform: val(p.uaPlatform, os.uaPlatform),
        platformVersion: val(p.platformVersion, os.platformVersion),
        architecture: arch, bitness: val(p.bitness, os.bitness),
        model: '', mobile: false, wow64: false,
      },
      locale, languages, acceptLanguage: acceptLanguageOf(languages),
      timezone: p.timezone || 'UTC',
      geo: { mode: p.geoMode, latitude: num(p.latitude, 0), longitude: num(p.longitude, 0), accuracy: num(p.accuracy, 100) },
      colorScheme: p.colorScheme, reducedMotion: p.reducedMotion,
      screen: {
        width: sw, height: sh,
        availWidth: num(p.availWidth, sw), availHeight: num(p.availHeight, sh - os.taskbar),
        colorDepth: num(p.colorDepth, 24), dpr: num(p.dpr, 1),
      },
      cores: num(p.cores, 8), memory: num(p.memory, 8), maxTouchPoints: num(p.maxTouchPoints, 0),
      battery: { mode: p.battery, level: num(p.batteryLevel, 1), charging: !!p.batteryCharging },
      connection: { mode: p.connection, effectiveType: p.connType, rtt: num(p.connRtt, 50), downlink: num(p.connDownlink, 10), saveData: !!p.connSaveData },
      storageQuota: num(p.storageQuotaGb, 0) * 1024 * 1024 * 1024,
      canvas: p.canvas, webgl: p.webgl, webglVendor: p.webglVendor, webglRenderer: p.webglRenderer, webgpu: p.webgpu,
      clientRects: !!p.clientRects,
      audio: p.audio,
      media: { mode: p.mediaDevices, mic: num(p.micCount, 1), cam: num(p.camCount, 1), speaker: num(p.speakerCount, 1) },
      speechVoices: p.speechVoices,
      fontsMode: p.fontsMode,
      fonts: String(p.fontsList || '').split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean),
      plugins: p.plugins, pdfViewer: !!p.pdfViewer,
      webrtc: p.webrtc, dnt: !!p.dnt, gpc: !!p.gpc,
      chromeObject: !!p.chromeObject,
      permNotifications: p.permNotifications,
    };
  }

  const Derive = { derive, OS, grease, acceptLanguageOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = Derive;
  else root.Derive = Derive;
})(typeof window !== 'undefined' ? window : globalThis);
