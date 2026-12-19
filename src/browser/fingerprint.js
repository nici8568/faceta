// Подмена отпечатка внутри страницы. Функция полностью самодостаточна:
// её исходник выполняется в главном мире каждой страницы/фрейма и в воркерах.
// Все шумы детерминированы по seed: в одном профиле отпечаток стабилен,
// в разных — разный.
function applyFingerprint(cfg, target) {
  'use strict';
  const G = target || globalThis;
  const SELF_SRC = applyFingerprint.toString();
  const isWindow = typeof G.Window === 'function' && G instanceof G.Window;
  const log = [];
  const section = (name, fn) => { try { fn(); } catch (e) { log.push(name + ': ' + (e && e.message)); } };
  const gOPD = Object.getOwnPropertyDescriptor;
  const dP = Object.defineProperty;

  // ---------- детерминированный шум ----------
  function hash(str) { let h = 2166136261 >>> 0; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  const SEED = hash(String(cfg.seed || 'seed'));
  function noiseAt(i, salt) { // [-0.5, 0.5)
    let x = Math.imul(((i + 1) ^ SEED) >>> 0, 2654435761) ^ salt;
    x ^= x >>> 16; x = Math.imul(x, 2246822507); x ^= x >>> 13; x = Math.imul(x, 3266489909); x ^= x >>> 16;
    return (x >>> 0) / 4294967296 - 0.5;
  }

  // ---------- маскировка подмен под нативный код ----------
  const masked = new WeakMap();
  section('toString', () => {
    const nativeToString = G.Function.prototype.toString;
    const proxy = new Proxy(nativeToString, {
      apply(t, th, a) { return masked.has(th) ? masked.get(th) : Reflect.apply(t, th, a); },
    });
    masked.set(proxy, 'function toString() { [native code] }');
    dP(G.Function.prototype, 'toString', { value: proxy, writable: true, configurable: true, enumerable: false });
  });
  const mask = (fn, name) => { masked.set(fn, `function ${name}() { [native code] }`); return fn; };

  // Подделанные экземпляры (Plugin, MediaDeviceInfo…): данные хранятся здесь,
  // нативные геттеры прототипа отдают их вместо «Illegal invocation».
  const fakes = new WeakMap();
  const fakeInstance = (proto, data) => { const o = Object.create(proto); fakes.set(o, data); return o; };

  function hookMethod(obj, name, handler) {
    if (!obj) return;
    const d = gOPD(obj, name);
    if (!d || typeof d.value !== 'function') return;
    const p = new Proxy(d.value, { apply(t, th, a) { return handler(t, th, a); } });
    mask(p, name);
    dP(obj, name, Object.assign({}, d, { value: p }));
  }
  // fn(realValue, thisArg). Сначала вызывается настоящий геттер, чтобы ошибки
  // (Illegal invocation) оставались как в настоящем браузере.
  function hookGetter(obj, prop, fn) {
    if (!obj) return false;
    const d = gOPD(obj, prop);
    if (!d || !d.get) return false;
    const g = new Proxy(d.get, {
      apply(t, th, a) {
        if (fakes.has(th)) return fakes.get(th)[prop];
        return fn(Reflect.apply(t, th, a), th);
      },
    });
    mask(g, 'get ' + prop);
    dP(obj, prop, Object.assign({}, d, { get: g }));
    return true;
  }
  const setGetter = (obj, prop, value) => hookGetter(obj, prop, () => value);
  const fakeAware = (proto, props) => props.forEach((p) => hookGetter(proto, p, (v) => v));
  const remove = (obj, prop) => { try { if (obj && prop in obj) delete obj[prop]; } catch (e) { /* ignore */ } };

  const nav = G.navigator;
  const NavProto = nav && Object.getPrototypeOf(nav);

  // ---------- navigator ----------
  section('navigator', () => {
    const langs = Object.freeze(cfg.languages.slice());
    setGetter(NavProto, 'userAgent', cfg.userAgent);
    setGetter(NavProto, 'appVersion', cfg.appVersion);
    setGetter(NavProto, 'platform', cfg.platform);
    setGetter(NavProto, 'language', langs[0]);
    setGetter(NavProto, 'languages', langs);
    setGetter(NavProto, 'hardwareConcurrency', cfg.cores);
    setGetter(NavProto, 'deviceMemory', cfg.memory);
    if (isWindow) {
      setGetter(NavProto, 'vendor', cfg.vendor);
      setGetter(NavProto, 'maxTouchPoints', cfg.maxTouchPoints);
      setGetter(NavProto, 'webdriver', false);
      setGetter(NavProto, 'doNotTrack', cfg.dnt ? '1' : null);
      setGetter(NavProto, 'pdfViewerEnabled', cfg.pdfViewer);
      if (!hookGetter(NavProto, 'globalPrivacyControl', () => cfg.gpc) && cfg.gpc) {
        dP(NavProto, 'globalPrivacyControl', { get: mask(function () { return true; }, 'get globalPrivacyControl'), configurable: true, enumerable: true });
      }
    }
  });

  // ---------- User-Agent Client Hints ----------
  section('uaData', () => {
    const P = G.NavigatorUAData && G.NavigatorUAData.prototype;
    if (!P) return;
    const m = cfg.uaMeta;
    const brands = Object.freeze(m.brands.map((b) => Object.freeze({ brand: b.brand, version: b.version })));
    setGetter(P, 'brands', brands);
    setGetter(P, 'mobile', false);
    setGetter(P, 'platform', m.platform);
    hookMethod(P, 'getHighEntropyValues', (orig, th, args) => {
      Reflect.apply(orig, th, args); // те же ошибки на неверных аргументах
      const hints = Array.from(args[0] || []);
      const out = { brands: brands.map((b) => ({ ...b })), mobile: false, platform: m.platform };
      const map = {
        architecture: m.architecture, bitness: m.bitness, model: m.model, platformVersion: m.platformVersion,
        uaFullVersion: m.fullVersion, fullVersionList: m.fullVersionList.map((b) => ({ ...b })), wow64: false, formFactors: ['Desktop'],
      };
      for (const h of hints) if (h in map) out[h] = map[h];
      return G.Promise.resolve(out);
    });
    hookMethod(P, 'toJSON', () => ({ brands: brands.map((b) => ({ ...b })), mobile: false, platform: m.platform }));
  });

  // ---------- экран ----------
  section('screen', () => {
    if (!isWindow || !G.Screen) return;
    const s = cfg.screen, SP = G.Screen.prototype;
    setGetter(SP, 'width', s.width);
    setGetter(SP, 'height', s.height);
    setGetter(SP, 'availWidth', s.availWidth);
    setGetter(SP, 'availHeight', s.availHeight);
    setGetter(SP, 'colorDepth', s.colorDepth);
    setGetter(SP, 'pixelDepth', s.colorDepth);
    setGetter(SP, 'availLeft', 0);
    setGetter(SP, 'availTop', cfg.os === 'macos' ? s.height - s.availHeight : 0);
    const win = (prop, fn) => hookGetter(G, prop, fn) || hookGetter(G.Window.prototype, prop, fn);
    win('devicePixelRatio', () => s.dpr);
    // окно не может быть больше «экрана» и вылезать за него
    win('outerWidth', (v) => Math.min(v, s.availWidth));
    win('outerHeight', (v) => Math.min(v, s.availHeight));
    const clampX = (v) => Math.max(0, Math.min(v, s.availWidth - 100));
    const clampY = (v) => Math.max(0, Math.min(v, s.availHeight - 100));
    win('screenX', clampX); win('screenLeft', clampX);
    win('screenY', clampY); win('screenTop', clampY);
  });

  // ---------- Canvas ----------
  const C2D = G.CanvasRenderingContext2D && G.CanvasRenderingContext2D.prototype;
  const O2D = G.OffscreenCanvasRenderingContext2D && G.OffscreenCanvasRenderingContext2D.prototype;
  const HCP = G.HTMLCanvasElement && G.HTMLCanvasElement.prototype;
  const OCP = G.OffscreenCanvas && G.OffscreenCanvas.prototype;
  const orig = {
    getImageData: C2D && C2D.getImageData, getImageDataO: O2D && O2D.getImageData,
    getContext: HCP && HCP.getContext, getContextO: OCP && OCP.getContext,
  };
  function noisePixels(data) {
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      if (data[i + 3] === 0) continue;
      const v = noiseAt(p, 0xC0FFEE);
      if (v > -0.06 && v < 0.06) { const ch = i + (p % 3); data[ch] = data[ch] ^ 1; }
    }
  }
  function copyCanvas(src, blank) {
    const w = src.width, h = src.height;
    const tmp = HCP && src instanceof G.HTMLCanvasElement ? G.document.createElement('canvas') : new G.OffscreenCanvas(w, h);
    tmp.width = w; tmp.height = h;
    if (blank || !w || !h) return tmp;
    const isHtml = HCP && tmp instanceof G.HTMLCanvasElement;
    const ctx = (isHtml ? orig.getContext : orig.getContextO).call(tmp, '2d');
    ctx.drawImage(src, 0, 0);
    const id = (isHtml ? orig.getImageData : orig.getImageDataO).call(ctx, 0, 0, w, h);
    noisePixels(id.data);
    ctx.putImageData(id, 0, 0);
    return tmp;
  }
  section('canvas', () => {
    if (cfg.canvas === 'real') return;
    const block = cfg.canvas === 'block';
    const viaCopy = (o, th, a) => Reflect.apply(o, copyCanvas(th, block), a);
    if (HCP) { hookMethod(HCP, 'toDataURL', viaCopy); hookMethod(HCP, 'toBlob', viaCopy); }
    if (OCP) hookMethod(OCP, 'convertToBlob', viaCopy);
    const gid = (o, th, a) => {
      const res = Reflect.apply(o, th, a);
      if (block) res.data.fill(0); else noisePixels(res.data);
      return res;
    };
    hookMethod(C2D, 'getImageData', gid);
    hookMethod(O2D, 'getImageData', gid);
  });

  // ---------- WebGL ----------
  section('webgl', () => {
    if (cfg.webgl === 'real') return;
    const protos = [G.WebGLRenderingContext, G.WebGL2RenderingContext].filter(Boolean).map((c) => c.prototype);
    if (cfg.webgl === 'block') {
      const gc = (o, th, a) => (/webgl/i.test(String(a[0])) ? null : Reflect.apply(o, th, a));
      hookMethod(HCP, 'getContext', gc);
      hookMethod(OCP, 'getContext', gc);
      return;
    }
    for (const P of protos) {
      hookMethod(P, 'getParameter', (o, th, a) => {
        const r = Reflect.apply(o, th, a);
        if (a[0] === 0x9245) return cfg.webglVendor;   // UNMASKED_VENDOR_WEBGL
        if (a[0] === 0x9246) return cfg.webglRenderer; // UNMASKED_RENDERER_WEBGL
        return r;
      });
      if (cfg.webgl === 'noise') {
        hookMethod(P, 'readPixels', (o, th, a) => {
          const r = Reflect.apply(o, th, a);
          const px = a[6];
          if (px && px.BYTES_PER_ELEMENT === 1 && px.length) {
            for (let i = 0; i < px.length; i++) { const v = noiseAt(i, 0x6E6E); if (v > -0.02 && v < 0.02) px[i] = px[i] ^ 1; }
          }
          return r;
        });
      }
    }
  });

  // ---------- WebGPU ----------
  section('webgpu', () => {
    if (cfg.webgpu === 'real') return;
    if (cfg.webgpu === 'block') { remove(NavProto, 'gpu'); return; }
    const I = G.GPUAdapterInfo && G.GPUAdapterInfo.prototype;
    if (!I) return;
    const v = String(cfg.webglVendor || '').toLowerCase();
    const vendor = /nvidia/.test(v) ? 'nvidia' : /amd|ati/.test(v) ? 'amd' : /apple/.test(v) ? 'apple' : /intel/.test(v) ? 'intel' : '';
    setGetter(I, 'vendor', vendor);
    setGetter(I, 'architecture', '');
    setGetter(I, 'device', '');
    setGetter(I, 'description', '');
  });

  // ---------- Audio ----------
  section('audio', () => {
    if (cfg.audio === 'real') return;
    const block = cfg.audio === 'block';
    const AB = G.AudioBuffer && G.AudioBuffer.prototype;
    const done = new WeakSet();
    const addNoise = (arr, offset) => {
      for (let i = 0; i < arr.length; i++) arr[i] = block ? 0 : arr[i] + noiseAt(i + offset, 0xA0D10) * 2e-7;
    };
    hookMethod(AB, 'getChannelData', (o, th, a) => {
      const r = Reflect.apply(o, th, a);
      if (!done.has(r)) { done.add(r); addNoise(r, 0); }
      return r;
    });
    hookMethod(AB, 'copyFromChannel', (o, th, a) => {
      // через getChannelData, чтобы шум совпадал при любом способе чтения
      const data = th.getChannelData(a[1]);
      const off = a[2] || 0;
      const dest = a[0];
      Reflect.apply(o, th, a);
      for (let i = 0; i < dest.length && off + i < data.length; i++) dest[i] = data[off + i];
    });
    const AN = G.AnalyserNode && G.AnalyserNode.prototype;
    hookMethod(AN, 'getFloatFrequencyData', (o, th, a) => {
      const r = Reflect.apply(o, th, a);
      const arr = a[0];
      for (let i = 0; i < arr.length; i++) arr[i] = block ? -Infinity : arr[i] + noiseAt(i, 0xA7A7) * 0.1;
      return r;
    });
  });

  // ---------- Шрифты ----------
  const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif',
    'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong', '-apple-system', 'blinkmacsystemfont', 'inherit', 'initial', 'unset', 'revert']);
  const allowed = new Set((cfg.fonts || []).map((f) => f.toLowerCase()));
  const listMode = cfg.fontsMode === 'list' && allowed.size > 0;
  function splitFamilies(s) {
    const out = []; let cur = '', q = '';
    for (const ch of String(s)) {
      if (q) { if (ch === q) q = ''; else cur += ch; } else if (ch === '"' || ch === "'") q = ch;
      else if (ch === ',') { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.filter(Boolean);
  }
  const okFamily = (f) => GENERIC.has(f.toLowerCase()) || allowed.has(f.toLowerCase());
  function filterFamilies(s) {
    const fam = splitFamilies(s);
    if (fam.every(okFamily)) return null; // менять нечего
    const kept = fam.filter(okFamily);
    return (kept.length ? kept : ['sans-serif']).map((f) => (GENERIC.has(f.toLowerCase()) ? f : `"${f}"`)).join(', ');
  }
  const FONT_RE = /^(.*?\d*\.?\d+(?:px|pt|em|rem|%|ex|ch|vw|vh|q|mm|cm|in|pc)(?:\s*\/\s*\S+)?\s+)(.+)$/i;
  function filterFontShorthand(font) {
    const m = FONT_RE.exec(String(font));
    if (!m) return null;
    const f = filterFamilies(m[2]);
    return f === null ? null : m[1] + f;
  }
  function withFilteredStyle(el, fn) {
    const st = el && el.style;
    const ff = st && st.fontFamily;
    if (!ff) return fn();
    const f = filterFamilies(ff);
    if (f === null) return fn();
    st.fontFamily = f;
    try { return fn(); } finally { st.fontFamily = ff; }
  }
  const tinyNoise = (v, salt) => v + noiseAt(Math.round(v * 1000) & 0xffff, salt) * 0.0006;

  section('fonts+rects', () => {
    if (!isWindow) {
      // в воркерах: только canvas measureText
    }
    if (listMode && isWindow) {
      const HE = G.HTMLElement.prototype;
      for (const prop of ['offsetWidth', 'offsetHeight', 'scrollWidth', 'scrollHeight', 'clientWidth', 'clientHeight']) {
        const owner = prop.startsWith('offset') ? HE : G.Element.prototype;
        const d = gOPD(owner, prop);
        if (!d || !d.get) continue;
        const g = new Proxy(d.get, { apply(t, th, a) { return withFilteredStyle(th, () => Reflect.apply(t, th, a)); } });
        mask(g, 'get ' + prop);
        dP(owner, prop, Object.assign({}, d, { get: g }));
      }
      const FS = G.FontFaceSet && G.FontFaceSet.prototype;
      hookMethod(FS, 'check', (o, th, a) => {
        const r = Reflect.apply(o, th, a);
        const m = FONT_RE.exec(String(a[0]));
        if (m && splitFamilies(m[2]).some((f) => !okFamily(f))) return false;
        return r;
      });
      if (typeof G.queryLocalFonts === 'function') {
        hookMethod(G, 'queryLocalFonts', (o, th, a) => Reflect.apply(o, th, a).then((list) => list.filter((f) => allowed.has(String(f.family).toLowerCase()))));
      }
    }
    if (isWindow) {
      const rectNoise = cfg.clientRects || cfg.fontsMode === 'noise';
      for (const P of [G.Element.prototype, G.Range && G.Range.prototype]) {
        hookMethod(P, 'getBoundingClientRect', (o, th, a) => {
          const r = listMode && th instanceof G.HTMLElement ? withFilteredStyle(th, () => Reflect.apply(o, th, a)) : Reflect.apply(o, th, a);
          if (!rectNoise || (r.width === 0 && r.height === 0)) return r;
          return new G.DOMRect(r.x, r.y, tinyNoise(r.width, 0x51), tinyNoise(r.height, 0x52));
        });
      }
    }
    for (const P of [C2D, O2D]) {
      if (!P) continue;
      if (listMode) {
        hookMethod(P, 'measureText', (o, th, a) => {
          const font = th.font;
          const f = filterFontShorthand(font);
          if (f === null) return Reflect.apply(o, th, a);
          th.font = f;
          try { return Reflect.apply(o, th, a); } finally { th.font = font; }
        });
      }
    }
    if ((cfg.clientRects || cfg.fontsMode === 'noise') && G.TextMetrics) {
      hookGetter(G.TextMetrics.prototype, 'width', (v) => tinyNoise(v, 0x53));
    }
  });

  // ---------- Плагины ----------
  section('plugins', () => {
    if (!isWindow || cfg.plugins === 'real' || !G.PluginArray) return;
    const PA = G.PluginArray.prototype, PL = G.Plugin.prototype, MA = G.MimeTypeArray.prototype, MT = G.MimeType.prototype;
    const names = cfg.plugins === 'chrome' && cfg.pdfViewer
      ? ['PDF Viewer', 'Chrome PDF Viewer', 'Chromium PDF Viewer', 'Microsoft Edge PDF Viewer', 'WebKit built-in PDF'] : [];
    const mimeDefs = names.length ? [['application/pdf', 'pdf', 'Portable Document Format'], ['text/pdf', 'pdf', 'Portable Document Format']] : [];
    const plugins = [], mimes = [];
    for (const n of names) {
      const pl = fakeInstance(PL, { name: n, filename: 'internal-pdf-viewer', description: 'Portable Document Format', length: mimeDefs.length });
      plugins.push(pl);
    }
    for (const [type, suffixes, description] of mimeDefs) mimes.push(fakeInstance(MT, { type, suffixes, description, enabledPlugin: plugins[0] }));
    plugins.forEach((pl) => mimes.forEach((m, i) => dP(pl, i, { value: m, enumerable: true, configurable: true })));
    const arr = (proto, items, key) => {
      const o = fakeInstance(proto, { length: items.length });
      items.forEach((it, i) => dP(o, i, { value: it, enumerable: true, configurable: true }));
      items.forEach((it) => dP(o, fakes.get(it)[key], { value: it, enumerable: false, configurable: true }));
      return o;
    };
    const pArr = arr(PA, plugins, 'name');
    const mArr = arr(MA, mimes, 'type');
    fakeAware(PL, ['name', 'filename', 'description', 'length']);
    fakeAware(MT, ['type', 'suffixes', 'description', 'enabledPlugin']);
    fakeAware(PA, ['length']);
    fakeAware(MA, ['length']);
    const itemHook = (P) => {
      hookMethod(P, 'item', (o, th, a) => (fakes.has(th) ? th[a[0] >>> 0] || null : Reflect.apply(o, th, a)));
      hookMethod(P, 'namedItem', (o, th, a) => {
        if (!fakes.has(th)) return Reflect.apply(o, th, a);
        for (let i = 0; i < fakes.get(th).length; i++) { const it = th[i], d = fakes.get(it); if (d.name === a[0] || d.type === a[0]) return it; }
        return null;
      });
    };
    [PA, PL, MA].forEach(itemHook);
    hookMethod(PA, 'refresh', (o, th, a) => (fakes.has(th) ? undefined : Reflect.apply(o, th, a)));
    for (const P of [PA, MA, PL]) {
      dP(P, Symbol.iterator, { value: mask(function values() { const self = this, n = fakes.has(self) ? fakes.get(self).length : self.length; let i = 0; return { next: () => (i < n ? { value: self[i++], done: false } : { value: undefined, done: true }), [Symbol.iterator]() { return this; } }; }, 'values'), writable: true, configurable: true });
    }
    setGetter(NavProto, 'plugins', pArr);
    setGetter(NavProto, 'mimeTypes', mArr);
  });

  // ---------- Медиаустройства ----------
  section('media', () => {
    const MD = G.MediaDevices && G.MediaDevices.prototype;
    if (!MD || cfg.media.mode === 'real') return;
    const DI = G.MediaDeviceInfo.prototype;
    const ID = G.InputDeviceInfo ? G.InputDeviceInfo.prototype : DI;
    fakeAware(DI, ['deviceId', 'kind', 'label', 'groupId']);
    hookMethod(DI, 'toJSON', (o, th, a) => (fakes.has(th) ? { ...fakes.get(th) } : Reflect.apply(o, th, a)));
    const hex = (salt) => { let s = ''; for (let i = 0; i < 64; i++) s += ((noiseAt(i, salt) + 0.5) * 16 | 0).toString(16); return s; };
    const list = [];
    if (cfg.media.mode === 'fake') {
      const add = (kind, n, salt) => {
        for (let k = 0; k < n; k++) {
          list.push(fakeInstance(kind === 'audiooutput' ? DI : ID, {
            deviceId: k === 0 && kind !== 'videoinput' ? 'default' : hex(salt + k), kind, label: '', groupId: hex(salt + 100 + k),
          }));
        }
      };
      add('audioinput', cfg.media.mic, 0x100);
      add('videoinput', cfg.media.cam, 0x200);
      add('audiooutput', cfg.media.speaker, 0x300);
    }
    hookMethod(MD, 'enumerateDevices', (o, th, a) => Reflect.apply(o, th, a).then(() => list.slice()));
  });

  // ---------- Батарея, сеть, хранилище, речь ----------
  section('battery', () => {
    const b = cfg.battery;
    if (b.mode === 'real') return;
    if (b.mode === 'block') { remove(NavProto, 'getBattery'); return; }
    const BM = G.BatteryManager && G.BatteryManager.prototype;
    setGetter(BM, 'charging', b.charging);
    setGetter(BM, 'level', b.level);
    setGetter(BM, 'chargingTime', b.charging ? (b.level >= 1 ? 0 : Math.round((1 - b.level) * 5400)) : Infinity);
    setGetter(BM, 'dischargingTime', b.charging ? Infinity : Math.round(b.level * 18000));
  });
  section('connection', () => {
    const c = cfg.connection;
    if (c.mode === 'real') return;
    if (c.mode === 'block') { remove(NavProto, 'connection'); return; }
    const NI = G.NetworkInformation && G.NetworkInformation.prototype;
    setGetter(NI, 'effectiveType', c.effectiveType);
    setGetter(NI, 'rtt', c.rtt);
    setGetter(NI, 'downlink', c.downlink);
    setGetter(NI, 'saveData', c.saveData);
  });
  section('storage', () => {
    if (!cfg.storageQuota) return;
    const SM = G.StorageManager && G.StorageManager.prototype;
    hookMethod(SM, 'estimate', (o, th, a) => Reflect.apply(o, th, a).then((r) => Object.assign(r, { quota: cfg.storageQuota })));
  });
  section('speech', () => {
    if (cfg.speechVoices !== 'block' || !G.SpeechSynthesis) return;
    hookMethod(G.SpeechSynthesis.prototype, 'getVoices', (o, th, a) => { Reflect.apply(o, th, a); return []; });
  });

  // ---------- WebRTC ----------
  section('webrtc', () => {
    if (cfg.webrtc !== 'disable') return;
    for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCRtpSender', 'RTCRtpReceiver',
      'RTCRtpTransceiver', 'RTCIceCandidate', 'RTCSessionDescription', 'RTCPeerConnectionIceEvent', 'RTCDtlsTransport',
      'RTCIceTransport', 'RTCSctpTransport', 'RTCCertificate', 'RTCDTMFSender', 'RTCTrackEvent', 'RTCDataChannelEvent']) remove(G, k);
  });

  // ---------- Разрешения ----------
  section('permissions', () => {
    const askNames = new Set(cfg.askPermissions || []);
    if (isWindow && G.Notification) {
      const state = cfg.permNotifications === 'allow' ? 'granted' : cfg.permNotifications === 'block' ? 'denied' : 'default';
      hookGetter(G.Notification, 'permission', () => state);
    }
    const PP = G.Permissions && G.Permissions.prototype;
    const PS = G.PermissionStatus && G.PermissionStatus.prototype;
    if (!PP || !PS) return;
    const prompt = new WeakSet();
    hookGetter(PS, 'state', (v, th) => (prompt.has(th) ? 'prompt' : v));
    hookMethod(PP, 'query', (o, th, a) => Reflect.apply(o, th, a).then((st) => {
      const n = a[0] && a[0].name;
      if (askNames.has(n) && st.state !== 'granted') prompt.add(st);
      return st;
    }));
  });

  // ---------- window.chrome ----------
  section('chrome', () => {
    if (!isWindow || !cfg.chromeObject || G.chrome) return;
    const t0 = Date.now() / 1000;
    const fn = (name, f) => mask(f, name);
    const chrome = {
      app: {
        isInstalled: false,
        InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
        RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
        getDetails: fn('getDetails', function getDetails() { return null; }),
        getIsInstalled: fn('getIsInstalled', function getIsInstalled() { return false; }),
        runningState: fn('runningState', function runningState() { return 'cannot_run'; }),
      },
      csi: fn('csi', function csi() { return { startE: Math.round(t0 * 1000), onloadT: Math.round(t0 * 1000) + 120, pageT: G.performance.now(), tran: 15 }; }),
      loadTimes: fn('loadTimes', function loadTimes() {
        return { requestTime: t0, startLoadTime: t0, commitLoadTime: t0 + 0.05, finishDocumentLoadTime: t0 + 0.1, finishLoadTime: t0 + 0.15,
          firstPaintTime: t0 + 0.08, firstPaintAfterLoadTime: 0, navigationType: 'Other', wasFetchedViaSpdy: true, wasNpnNegotiated: true,
          npnNegotiatedProtocol: 'h2', wasAlternateProtocolAvailable: false, connectionInfo: 'h2' };
      }),
    };
    dP(G, 'chrome', { value: chrome, writable: true, configurable: true, enumerable: true });
  });

  // ---------- сторонние cookies в чужих фреймах ----------
  section('cookies3p', () => {
    if (!isWindow || !cfg.block3pCookies || G.top === G) return;
    const anc = G.location.ancestorOrigins;
    const topOrigin = anc && anc.length ? anc[anc.length - 1] : '';
    if (!topOrigin) return;
    const base = (h) => {
      const p = String(h).split('.');
      if (p.length < 2 || /^\d+$/.test(p[p.length - 1])) return h;
      const two = p.slice(-2).join('.');
      return p.length > 2 && /^(co|com|org|net|gov|edu|ac|ne|or)\.[a-z]{2}$/.test(two) ? p.slice(-3).join('.') : two;
    };
    let topHost = '';
    try { topHost = new URL(topOrigin).hostname; } catch (e) { return; }
    if (base(topHost) === base(G.location.hostname)) return;
    const D = G.Document.prototype;
    const d = gOPD(D, 'cookie');
    if (!d) return;
    dP(D, 'cookie', Object.assign({}, d, {
      get: mask(function () { return ''; }, 'get cookie'),
      set: mask(function () { /* сторонним фреймам cookies не сохраняем */ }, 'set cookie'),
    }));
    remove(G, 'cookieStore');
  });

  // ---------- пустые фреймы (about:blank) ----------
  // В них не выполняется preload, поэтому патчим их из родителя при первом доступе.
  section('iframes', () => {
    if (!isWindow || !G.HTMLIFrameElement) return;
    const patched = new WeakSet();
    const looksPatched = (w) => {
      try {
        return w.screen.width === cfg.screen.width && w.devicePixelRatio === cfg.screen.dpr
          && w.navigator.platform === cfg.platform && w.navigator.languages.join() === cfg.languages.join();
      } catch (e) { return true; }
    };
    const patchChild = (w) => {
      if (!w || patched.has(w)) return;
      patched.add(w);
      try { if (!w.document) return; } catch (e) { return; } // другой домен — там свой preload
      if (looksPatched(w)) return;
      const childCfg = w.JSON.parse(JSON.stringify(cfg));
      try { w.Function('cfg', 'return (' + SELF_SRC + ')(cfg)')(childCfg); } // в «мире» самого фрейма
      catch (e) { try { applyFingerprint(childCfg, w); } catch (e2) { /* ignore */ } } // CSP без eval
    };
    for (const C of [G.HTMLIFrameElement, G.HTMLFrameElement]) {
      if (!C) continue;
      hookGetter(C.prototype, 'contentWindow', (w) => { patchChild(w); return w; });
      hookGetter(C.prototype, 'contentDocument', (d) => { if (d) patchChild(d.defaultView); return d; });
    }
  });

  return log;
}

if (typeof module !== 'undefined' && module.exports) module.exports = applyFingerprint;
