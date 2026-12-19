// Подмены на уровне движка через DevTools Protocol: часовой пояс, локаль,
// User-Agent + Client Hints, ядра CPU, геолокация, медиа-функции.
// Автоподключение к дочерним фреймам (другие домены) и воркерам, чтобы
// подмена работала и там.
async function attachCdp(wc, cfg, fpSrc) {
  const dbg = wc.debugger;
  try { dbg.attach('1.3'); } catch (e) { return false; }

  const uaOverrideOf = () => ({
    userAgent: cfg.userAgent,
    acceptLanguage: cfg.acceptLanguage,
    platform: cfg.platform,
    userAgentMetadata: {
      brands: cfg.uaMeta.brands,
      fullVersionList: cfg.uaMeta.fullVersionList,
      fullVersion: cfg.uaMeta.fullVersion,
      platform: cfg.uaMeta.platform,
      platformVersion: cfg.uaMeta.platformVersion,
      architecture: cfg.uaMeta.architecture,
      model: cfg.uaMeta.model,
      mobile: false,
      bitness: cfg.uaMeta.bitness,
      wow64: false,
    },
  });
  const media = [];
  if (cfg.colorScheme && cfg.colorScheme !== 'system') media.push({ name: 'prefers-color-scheme', value: cfg.colorScheme });
  if (cfg.reducedMotion && cfg.reducedMotion !== 'system') media.push({ name: 'prefers-reduced-motion', value: cfg.reducedMotion });
  async function apply(sessionId, type) {
    const uaOverride = uaOverrideOf();
    const workerScript = `(${fpSrc})(${JSON.stringify(cfg)})`;
    // ответ на команду может не прийти (например, цель уже закрыта) — не ждём вечно
    const send = (m, p) => Promise.race([
      dbg.sendCommand(m, p || {}, sessionId).catch(() => null),
      new Promise((r) => setTimeout(() => r(null), 3000)),
    ]);
    const isWorker = /worker/.test(type);
    const jobs = [
      send('Emulation.setUserAgentOverride', uaOverride),
      send('Emulation.setTimezoneOverride', { timezoneId: cfg.timezone }),
      send('Emulation.setLocaleOverride', { locale: cfg.locale }),
    ];
    if (isWorker) {
      jobs.push(send('Network.setUserAgentOverride', uaOverride));
    } else {
      jobs.push(send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: cfg.cores }));
      if (cfg.geo.mode !== 'block') {
        jobs.push(send('Emulation.setGeolocationOverride', { latitude: cfg.geo.latitude, longitude: cfg.geo.longitude, accuracy: cfg.geo.accuracy }));
      }
      if (media.length) jobs.push(send('Emulation.setEmulatedMedia', { features: media }));
    }
    await Promise.all(jobs);
    if (isWorker) await send('Runtime.evaluate', { expression: workerScript, silent: true });
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  }

  dbg.on('message', (event, method, params) => {
    if (method !== 'Target.attachedToTarget') return;
    const sid = params.sessionId;
    const type = params.targetInfo && params.targetInfo.type;
    apply(sid, type)
      .catch(() => null)
      .finally(() => dbg.sendCommand('Runtime.runIfWaitingForDebugger', {}, sid).catch(() => null));
  });

  // Пока у вкладки нет страницы, Emulation-команды не выполняются.
  // Открываем about:blank, ставим подмены — дальше они сохраняются при любых переходах.
  await wc.loadURL('about:blank').catch(() => null);
  await apply(undefined, 'page');

  // повторно применить гео/язык после смены цепочки Tor (страна выхода могла измениться)
  return {
    async reapply() {
      const send = (m, p) => dbg.sendCommand(m, p || {}).catch(() => null);
      await send('Emulation.setTimezoneOverride', { timezoneId: '' });
      await send('Emulation.setLocaleOverride', {});
      await send('Emulation.setTimezoneOverride', { timezoneId: cfg.timezone });
      await send('Emulation.setLocaleOverride', { locale: cfg.locale });
      await send('Emulation.setUserAgentOverride', uaOverrideOf());
      if (cfg.geo.mode !== 'block') {
        await send('Emulation.setGeolocationOverride', { latitude: cfg.geo.latitude, longitude: cfg.geo.longitude, accuracy: cfg.geo.accuracy });
      }
    },
  };
}

module.exports = { attachCdp };
