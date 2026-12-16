// Client for the multicast relay: the app's own Tizen web service (service/relay-service.js) on
// 127.0.0.1:40223, or an external udpxy server in the home network (Einstellungen → Multicast-Quelle).
(function (TV) {
  'use strict';

  const settings = TV.settings;
  const SERVICE_APP_ID = 'Init7TVApp.UdpxyService';
  const TV_HOST = '127.0.0.1:40223';

  let launching = null;
  let ready = false;
  let lastCheck = 0;

  // 'direct' plays the udp:// multicast address straight in AVPlay (no relay), for a device that is on the
  // Init7 network and can open UDP itself (e.g. an SSSP signage player). 'tv' uses the app's own service.
  const direct = () => settings.get('source') === 'direct';
  const internal = () => !direct() && settings.get('source') !== 'udpxy';
  const cleanHost = (h) =>
    String(h || '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');
  const host = () => (internal() ? TV_HOST : cleanHost(settings.get('udpxyHost')));

  function ping(timeoutMs) {
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      const timer = setTimeout(() => {
        try {
          xhr.abort();
        } catch (e) {
          // finished
        }
        resolve(false);
      }, timeoutMs);
      xhr.open('GET', 'http://' + host() + '/status', true);
      xhr.onreadystatechange = () => {
        if (xhr.readyState !== 4) return;
        clearTimeout(timer);
        resolve(xhr.status >= 200 && xhr.status < 400);
      };
      xhr.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      xhr.send();
    });
  }

  function launchService() {
    return new Promise((resolve) => {
      if (!window.tizen || !window.tizen.application) {
        resolve(false);
        return;
      }
      try {
        window.tizen.application.launch(
          SERVICE_APP_ID,
          () => setTimeout(() => resolve(true), 350),
          (e) => {
            console.warn('[init7tv] Relay-Dienst startet nicht', e);
            resolve(false);
          }
        );
      } catch (e) {
        console.warn('[init7tv] Relay-Dienst startet nicht', e);
        resolve(false);
      }
    });
  }

  // Resolves once the relay answers; starts the app's own service first when needed. Rejects after ~8 s.
  // An external udpxy is not checked here (not every build answers /status): its stream simply plays or fails.
  function ensure() {
    if (!internal()) return Promise.resolve();
    if (ready && Date.now() - lastCheck < 30000) return Promise.resolve();
    if (launching) return launching;
    launching = ping(800)
      .then((up) => {
        if (up) return true;
        return launchService().then(() => {
          // The service needs a moment to listen after launch.
          const tryAgain = (left) =>
            ping(1500).then((ok) => {
              if (ok || left <= 0) return ok;
              return new Promise((res) => setTimeout(res, 500)).then(() => tryAgain(left - 1));
            });
          return tryAgain(4);
        });
      })
      .then((ok) => {
        launching = null;
        ready = ok;
        lastCheck = Date.now();
        if (!ok) throw new Error('Relay-Dienst nicht erreichbar');
      });
    launching.catch(() => {
      launching = null;
    });
    return launching;
  }

  TV.relay = {
    start: () => {
      if (internal()) ensure().catch(() => {});
    },
    ensure,
    // Forget the last check, e.g. after the source was changed in the settings.
    reset() {
      ready = false;
      lastCheck = 0;
    },
    isReady: () => ready || !internal(),
    // For the settings page: whether the relay (or the udpxy server) answers right now. Direct UDP has
    // nothing to probe — the stream simply plays or fails.
    check: () => (direct() ? Promise.resolve(true) : ping(2000)),
    internal,
    direct,
    host,
    available: () => !!(window.tizen || !internal()),
    // Direct: the bare udp:// address for AVPlay. Relay/udpxy: the multicast forwarded over HTTP.
    url: (group) => (direct() ? 'udp://' + group : 'http://' + host() + '/udp/' + group),
    // Track and codec info and packet counters exist only on the app's own relay, not on udpxy.
    infoUrl: (group) => (internal() ? 'http://' + TV_HOST + '/info/' + group : null),
    statsUrl: () => (internal() ? 'http://' + TV_HOST + '/stats' : null),
    TV_HOST,
  };
})((window.TV = window.TV || {}));
