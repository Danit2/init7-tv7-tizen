// App entry point: startup, key handling in live TV, number entry, toasts and status messages.
(function (TV) {
  'use strict';

  TV.version = '2.2.0';

  const util = TV.util;
  const K = util.KEY;
  const api = TV.api;
  const channels = TV.channels;
  const settings = TV.settings;
  const epg = TV.epg;
  const player = TV.player;
  const relay = TV.relay;
  const banner = TV.banner;
  const chlist = TV.chlist;
  const guide = TV.guide;
  const menu = TV.menu;
  const settingsView = TV.settingsView;

  const toastEl = document.getElementById('toast');
  const numEl = document.getElementById('numentry');
  const statusEl = document.getElementById('status');
  const spinnerEl = document.getElementById('spinner');
  const reconnectEl = document.getElementById('reconnect');

  if (player.hasAvPlay()) document.documentElement.classList.add('tv');

  let favMode = false;
  let prevChannel = null;
  let toastTimer = 0;
  let spinnerTimer = 0;
  let numBuf = '';
  let numTimer = 0;
  let exitArmed = 0;
  const PRUNE_MS = 3600000;
  const LINEUP_MS = 6 * 3600000;
  const AUTH_RETRY_MS = 60000;
  let lastPrune = Date.now();
  let lastLineup = Date.now();
  let startTimer = 0;
  let startRunning = false;
  let authDenied = false;
  let epgPending = null;
  // Fast zapping: the first press switches at once; while presses keep coming, only the banner follows and the
  // stream starts once they pause, so the channels in between are never loaded.
  const ZAP_BURST = 400;
  const ZAP_SETTLE = 250;
  let zapTarget = null;
  let zapTimer = 0;
  let lastZap = 0;

  function toast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), ms || 2500);
  }

  const status = {
    show(msg) {
      statusEl.textContent = msg;
      statusEl.classList.remove('hidden');
    },
    hide: () => statusEl.classList.add('hidden'),
  };

  // ---- Status line under the spinner: names the likely cause and points to the setting that helps.
  // The app never switches the transport by itself.
  const IGMP_HINT = 'Kein Multicast-Signal – IGMP-Einstellungen im Router prüfen';
  const RELAY_HINT = 'Relay-Dienst im TV läuft nicht – App neu starten';

  function retryText(d) {
    if (d.reason === 'relay unavailable') return RELAY_HINT;
    if (d.noMulticast) {
      return d.otherTransport ? IGMP_HINT + ' oder Empfang „HLS“ wählen (Einstellungen)' : IGMP_HINT;
    }
    if (!(d.retries >= 2)) return null;
    if (d.transport === 'hls' && d.otherTransport) {
      return `HLS-Stream bricht ab (Versuch ${d.retries}) – Empfang „Multicast“ probieren (Einstellungen)`;
    }
    if (d.transport === 'multicast' && d.external) {
      return `Verbinde neu … (Versuch ${d.retries}) – udpxy-Adresse in den Einstellungen prüfen`;
    }
    return `Verbinde neu … (Versuch ${d.retries})`;
  }

  player.onState = (s, detail) => {
    clearTimeout(spinnerTimer);
    if (s === 'playing') {
      spinnerEl.classList.add('hidden');
      banner.refresh();
    } else if (s === 'running') {
      // The hint stays until the picture moves.
      reconnectEl.classList.add('hidden');
      spinnerEl.classList.add('hidden');
    } else if (s === 'unplayable') {
      spinnerEl.classList.add('hidden');
      reconnectEl.textContent = detail.text;
      reconnectEl.classList.remove('hidden');
    } else if (s === 'no-multicast' || (s === 'retry' && detail.noMulticast)) {
      spinnerEl.classList.remove('hidden');
      reconnectEl.textContent = retryText(Object.assign({}, detail, { noMulticast: true }));
      reconnectEl.classList.remove('hidden');
    } else {
      spinnerTimer = setTimeout(() => spinnerEl.classList.remove('hidden'), 1200);
      const text = s === 'retry' ? retryText(detail) : null;
      if (text) {
        reconnectEl.textContent = text;
        reconnectEl.classList.remove('hidden');
      } else if (s !== 'buffering') {
        reconnectEl.classList.add('hidden');
      }
    }
  };
  player.onTracks = () => {
    menu.refresh();
    banner.refresh();
  };

  function activeList() {
    const favs = channels.favourites();
    return favMode && favs.length ? favs : channels.all();
  }

  function tune(ch, opts) {
    if (!ch) return;
    cancelNumber();
    clearTimeout(zapTimer);
    zapTimer = 0;
    zapTarget = null;
    reconnectEl.classList.add('hidden');
    const cur = player.current();
    if (cur && cur.id !== ch.id) prevChannel = cur.id;
    if (opts && 'favMode' in opts) favMode = opts.favMode;
    settings.set('lastChannel', ch.id);
    player.play(ch);
    banner.show(ch);
  }

  TV.actions.tune = tune;
  TV.actions.toast = toast;
  TV.actions.previousChannel = () => (prevChannel ? channels.byId(prevChannel) : null);
  TV.actions.tunePrevious = () => {
    const prev = TV.actions.previousChannel();
    if (prev) tune(prev);
    else toast('Kein vorheriger Sender');
  };
  TV.actions.openGuide = () => {
    banner.hide();
    menu.hide();
    chlist.hide();
    guide.show(favMode);
  };
  TV.actions.openSettings = () => {
    banner.hide();
    settingsView.show();
  };
  TV.actions.isFavMode = () => favMode && channels.favourites().length > 0;
  // Called when "Init7-Freigabe prüfen" changes: drop the denied state and run the start flow again at once.
  TV.actions.accessCheckChanged = () => {
    authDenied = false;
    status.hide();
    start();
  };
  // Called when the API-Proxy address changes: re-check access, reload lineup/EPG/logos through the new route.
  TV.actions.apiProxyChanged = () => {
    authDenied = false;
    status.hide();
    start();
  };
  TV.actions.reloadLineup = () => {
    toast('Senderliste wird geladen …');
    loadChannels().then(
      () => {
        lastLineup = Date.now();
        retuneIfChanged();
        toast(`Senderliste aktualisiert (${channels.all().length} Sender)`);
        settingsView.refresh();
      },
      (e) => {
        console.warn('[init7tv] Senderliste', e);
        toast('Senderliste nicht erreichbar');
      }
    );
  };

  function zap(dir) {
    const list = activeList();
    if (!list.length) return;
    const cur = zapTarget || player.current();
    const i = cur ? list.map((c) => c.id).indexOf(cur.id) : -1;
    const next = list[(i + dir + list.length) % list.length];
    const now = Date.now();
    const burst = zapTimer || now - lastZap < ZAP_BURST;
    lastZap = now;
    if (!burst) {
      tune(next);
      return;
    }
    zapTarget = next;
    banner.show(next);
    clearTimeout(zapTimer);
    zapTimer = setTimeout(() => tune(zapTarget), ZAP_SETTLE);
  }

  // ---- Number entry ----

  function cancelNumber() {
    if (!numBuf) return;
    clearTimeout(numTimer);
    numTimer = 0;
    numBuf = '';
    numEl.classList.add('hidden');
  }

  function commitNumber() {
    clearTimeout(numTimer);
    numTimer = 0;
    const n = Number(numBuf);
    numBuf = '';
    numEl.classList.add('hidden');
    const ch = channels.all()[n - 1];
    if (ch) tune(ch, { favMode: false });
    else toast(`Sender ${n} gibt es nicht`);
  }

  function digit(d) {
    numBuf = (numBuf + d).slice(-3);
    const ch = channels.all()[Number(numBuf) - 1];
    numEl.innerHTML = util.esc(numBuf) + `<span class="n-name">${ch ? util.esc(ch.name) : '–'}</span>`;
    numEl.classList.remove('hidden');
    clearTimeout(numTimer);
    // Switch right away once no longer number is possible.
    if (Number(numBuf) * 10 > channels.all().length) commitNumber();
    else numTimer = setTimeout(commitNumber, 1500);
  }

  function toggleCurrentFav() {
    const ch = player.current();
    if (!ch) return;
    toast((channels.toggleFav(ch.id) ? 'Zu Favoriten hinzugefügt: ' : 'Aus Favoriten entfernt: ') + ch.name);
    banner.refresh();
  }

  function exitApp() {
    try {
      window.tizen.application.getCurrentApplication().exit();
    } catch (e) {
      window.close();
    }
  }

  function liveKey(k) {
    switch (k) {
      case K.UP:
      case K.CH_UP:
        zap(1);
        break;
      case K.DOWN:
      case K.CH_DOWN:
        zap(-1);
        break;
      case K.OK:
      case K.CH_LIST:
        banner.hide();
        chlist.show(favMode);
        break;
      case K.LEFT:
      case K.GUIDE:
      case K.BLUE:
        TV.actions.openGuide();
        break;
      case K.RIGHT:
        menu.show();
        break;
      case K.INFO:
        banner.toggleDetails();
        break;
      case K.GREEN: {
        const a = player.cycleAudio();
        toast(a ? `Ton ${a.index}/${a.total}: ${a.text}` : 'Keine weiteren Tonspuren');
        break;
      }
      case K.RED:
      case K.YELLOW:
      case K.PLAY_PAUSE:
      case K.PLAY:
      case K.PAUSE:
        toggleCurrentFav();
        break;
      case K.PRE_CH:
        TV.actions.tunePrevious();
        break;
      case K.BACK:
        if (banner.visible()) banner.hide();
        else if (Date.now() - exitArmed < 2500) exitApp();
        else {
          exitArmed = Date.now();
          toast('Nochmals BACK zum Beenden');
        }
        break;
      default:
        return false;
    }
    return true;
  }

  function dispatch(k) {
    const d = k >= 48 && k <= 57 ? k - 48 : k >= 96 && k <= 105 ? k - 96 : -1;
    if (settingsView.visible()) return settingsView.onKey(k);
    if (guide.visible()) return guide.onKey(k);
    if (chlist.visible()) return chlist.onKey(k);
    if (menu.visible()) return menu.onKey(k);
    if (authDenied) {
      if (k === K.OK) {
        start();
        return true;
      }
      // Still let the settings page open, so the access check can be turned off from the denied screen.
      if (k === K.RIGHT || k === K.CH_LIST) {
        TV.actions.openSettings();
        return true;
      }
      return k === K.BACK ? liveKey(k) : true;
    }
    if (d >= 0) {
      // 0 on its own recalls the previous channel; 10, 20, 100 still work normally.
      if (d === 0 && !numBuf) {
        TV.actions.tunePrevious();
        return true;
      }
      digit(d);
      return true;
    }
    if (numBuf) {
      // The on-screen 123 keypad sends OK after the digits: switch right away instead of opening the list.
      if (k === K.OK) {
        commitNumber();
        return true;
      }
      if (k === K.BACK) {
        cancelNumber();
        return true;
      }
      cancelNumber();
    }
    return liveKey(k);
  }

  // Recent key codes, for mapping unknown remote buttons over the web inspector (window.App.keyLog).
  const keyLog = [];

  // In the channel list OK acts on release, so holding it can toggle the favourite instead.
  const HOLD_MS = 700;
  let okHold = null;
  let okDown = false;

  function cancelOkHold() {
    if (!okHold) return;
    clearTimeout(okHold.timer);
    okHold = null;
  }

  document.addEventListener('keydown', (e) => {
    const k = util.KEY_ALIASES[e.keyCode] || e.keyCode;
    keyLog.push(e.keyCode + (e.key ? ' ' + e.key : ''));
    if (keyLog.length > 40) keyLog.shift();

    // Typing into the udpxy address field: only OK/Done and BACK/Cancel are taken.
    if (settingsView.editing()) {
      const raw = e.keyCode === 27 || e.keyCode === 10009 ? K.BACK : e.keyCode;
      if (settingsView.onEditKey(raw)) e.preventDefault();
      return;
    }

    const okContinued = k === K.OK && okDown;
    okDown = k === K.OK;
    if (k !== K.OK) cancelOkHold();
    if (k === K.OK && chlist.visible() && !settingsView.visible()) {
      e.preventDefault();
      if (!okHold && !okContinued) {
        okHold = { fired: false };
        okHold.timer = setTimeout(() => {
          if (!okHold || !chlist.visible()) {
            okHold = null;
            return;
          }
          okHold.fired = true;
          chlist.toggleFav();
        }, HOLD_MS);
      }
      return;
    }
    if (dispatch(k)) e.preventDefault();
  });

  document.addEventListener('keyup', (e) => {
    if ((util.KEY_ALIASES[e.keyCode] || e.keyCode) !== K.OK) return;
    okDown = false;
    if (!okHold) return;
    clearTimeout(okHold.timer);
    const wasHold = okHold.fired;
    okHold = null;
    if (!wasHold && chlist.visible()) chlist.onKey(K.OK);
  });

  // Pointer wheel: up/down in lists, channel switching in live TV.
  let lastWheel = 0;
  document.addEventListener('wheel', (e) => {
    const live = !guide.visible() && !chlist.visible() && !menu.visible() && !settingsView.visible();
    const now = Date.now();
    if (now - lastWheel < (live ? 400 : 120) || !e.deltaY) return;
    lastWheel = now;
    dispatch(e.deltaY > 0 ? K.DOWN : K.UP);
  });

  document.body.addEventListener('click', (e) => {
    if (e.target !== document.body && e.target.id !== 'html5-player') return;
    if (chlist.visible()) chlist.hide();
    else if (menu.visible()) menu.hide();
    else if (settingsView.visible()) settingsView.hide();
    else if (!guide.visible() && player.current()) banner.show(player.current());
  });

  // Broken channel logos switch to their text monogram (img errors do not bubble).
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (img && img.tagName === 'IMG' && img.parentElement && img.parentElement.classList.contains('logo')) {
        img.parentElement.classList.add('fallback');
      }
    },
    true
  );

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      player.suspend();
    } else if (authDenied) {
      start();
    } else {
      relay.start();
      player.resume();
      if (player.current()) banner.show(player.current());
      housekeep();
    }
  });

  window.addEventListener('online', () => {
    if (document.hidden) return;
    if (authDenied || !player.current() || startTimer) start();
    else housekeep();
  });

  epg.onChange(() => {
    banner.refresh();
    chlist.refresh();
    guide.refresh();
  });

  // ---- Remote keys ----

  function registerKeys() {
    if (!window.tizen || !window.tizen.tvinputdevice) return;
    const names = [
      'ChannelUp',
      'ChannelDown',
      'ChannelList',
      'PreviousChannel',
      'Info',
      'Guide',
      'ColorF0Red',
      'ColorF1Green',
      'ColorF2Yellow',
      'ColorF3Blue',
      'MediaPlay',
      'MediaPause',
      'MediaPlayPause',
      'MediaStop',
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
    ];
    const tv = window.tizen.tvinputdevice;
    if (typeof tv.registerKeyBatch === 'function') {
      try {
        tv.registerKeyBatch(names);
        return;
      } catch (e) {
        // some keys are not supported: register one by one
      }
    }
    names.forEach((n) => {
      try {
        tv.registerKey(n);
      } catch (e) {
        // key not on this TV
      }
    });
  }

  // Launch with a channel (e.g. from a Smart Hub preview): app control data "channel" (multicast address,
  // number or name).
  function requestedChannel() {
    try {
      const req = window.tizen.application.getCurrentApplication().getRequestedAppControl();
      const data = (req && req.appControl && req.appControl.data) || [];
      for (let i = 0; i < data.length; i++) {
        const v = data[i].value && data[i].value[0];
        if (!v || ['channel', 'channelPk', 'PAYLOAD'].indexOf(data[i].key) < 0) continue;
        let target = v;
        try {
          const parsed = JSON.parse(v);
          const inner = parsed.values ? (typeof parsed.values === 'string' ? JSON.parse(parsed.values) : parsed.values) : parsed;
          target = inner.channel || inner.channelPk || inner.pk || v;
        } catch (e) {
          // plain value
        }
        const all = channels.all();
        const hit = all.filter(
          (c) => c.id === target || c.pk === target || c.name === target || String(c.num) === String(target)
        )[0];
        if (hit) return hit;
      }
    } catch (e) {
      // no app control
    }
    return null;
  }

  // ---- Lineup and guide ----

  function startChannel() {
    return requestedChannel() || channels.byId(settings.get('lastChannel', null)) || channels.all()[0];
  }

  function loadChannels() {
    return Promise.all([
      api.channels('de'),
      api.m3u().catch((e) => {
        console.warn('[init7tv] M3U nicht verfügbar, nur HLS-Sender', e);
        return '';
      }),
      api.fhd(),
    ]).then((r) => {
      const apiChannels = r[0];
      const m3u = r[1];
      const prev = channels.all();
      if (!m3u && prev.length > apiChannels.length) throw new Error('M3U nicht verfügbar, bisherige Liste bleibt');
      const list = channels.buildLineup(m3u, apiChannels, r[2], prev);
      if (!list.length) throw new Error('leere Senderliste');
      channels.set(list);
      settings.set('lineup', list);
      chlist.refresh();
      guide.refresh();
    });
  }

  // The playing channel's streams changed with a new lineup (e.g. Full HD list arrived): play it again.
  function retuneIfChanged() {
    const cur = player.current();
    const fresh = cur && channels.byId(cur.id);
    if (!cur) return;
    if (!fresh) {
      tune(startChannel());
      return;
    }
    if (fresh === cur) return;
    if (fresh.hls !== cur.hls || fresh.fhdStream !== cur.fhdStream || fresh.fhdHls !== cur.fhdHls) {
      tune(fresh);
    } else {
      // Same streams, maybe a new number or name: keep playing, show the new data.
      player.adopt(fresh);
      banner.adopt(fresh);
    }
  }

  // The current 6-hour block first, so the banner and channel list fill quickly, then the next one.
  function epgWindow() {
    if (epgPending) return epgPending;
    const now = Date.now();
    const clear = () => {
      epgPending = null;
    };
    epgPending = epg
      .ensure(now, now + 1)
      .then(() => epg.ensure(now, now + 6 * 3600000))
      .then(clear, clear);
    return epgPending;
  }

  function scheduleStart(ms) {
    clearTimeout(startTimer);
    startTimer = setTimeout(() => {
      startTimer = 0;
      if (!document.hidden) start();
    }, ms);
  }

  // The lineup to start with: the cached live one, else the one shipped with the app.
  function initialLineup() {
    const cached = settings.get('lineup', null);
    if (cached && cached.length) {
      if (!channels.all().length) channels.set(cached);
      return Promise.resolve();
    }
    return api.bundledLineup().then((entries) => {
      channels.migrateLegacyIds(entries);
      if (!channels.all().length && entries.length) channels.set(channels.fromBundled(entries));
    });
  }

  function start() {
    if (startRunning) return;
    startRunning = true;
    clearTimeout(startTimer);
    startTimer = 0;
    relay.start();
    const finish = () => {
      startRunning = false;
    };
    initialLineup()
      .then(() => {
        // Play the last channel at once; the network checks run alongside.
        if (channels.all().length && !player.current() && !authDenied) tune(startChannel());
        if (!authDenied) epgWindow();
        const lineup = authDenied ? null : loadChannels();
        if (lineup) lineup.catch(() => {});
        return api
          .allowed()
          .then((auth) => {
            settingsView.setAccess(auth);
            // The gate can be turned off (Einstellungen → Init7-Freigabe prüfen): needed when the player sits on
            // a separate network and gets the streams through a relay/udpxy that itself is on the Init7 line.
            if (!auth.allowed && !settings.get('ignoreAccessCheck')) {
              authDenied = true;
              player.stop();
              banner.hide();
              status.show(
                `Dieser Anschluss (${auth.ip}) ist nicht für Init7 TV7 freigeschaltet.\n` +
                  'Die App funktioniert nur an einem Init7-Anschluss – oder über einen Relay/udpxy, der an einem\n' +
                  'Init7-Anschluss hängt. In dem Fall ▶ Einstellungen → „Init7-Freigabe prüfen“ auf „Aus“.\n' +
                  '▶ Einstellungen · OK erneut versuchen.'
              );
              scheduleStart(AUTH_RETRY_MS);
              return null;
            }
            authDenied = false;
            return (lineup || loadChannels()).then(() => {
              lastLineup = Date.now();
              status.hide();
              if (!player.current()) tune(startChannel());
              else retuneIfChanged();
              epgWindow();
            });
          })
          .catch((e) => {
            console.warn('[init7tv] Start fehlgeschlagen', e);
            if (!player.current()) status.show('Init7-TV-Server nicht erreichbar.\nNeuer Versuch …');
            scheduleStart(10000);
          });
      })
      .then(finish, finish);
  }

  // Housekeeping: clock and progress, keep the guide ahead of "now", reload the lineup. Paused while hidden.
  function housekeep() {
    if (document.hidden || authDenied) return;
    banner.refresh();
    guide.refresh();
    chlist.refresh();
    const now = Date.now();
    epgWindow();
    if (now - lastPrune >= PRUNE_MS) {
      lastPrune = now;
      epg.prune();
    }
    if (now - lastLineup >= LINEUP_MS) {
      lastLineup = now;
      loadChannels()
        .then(retuneIfChanged)
        .catch((e) => console.warn('[init7tv] Senderliste nicht aktualisiert', e));
    }
  }

  setInterval(housekeep, 30000);

  window.addEventListener('appcontrol', () => {
    const ch = requestedChannel();
    if (ch) tune(ch);
  });

  // Debug handle for the web inspector.
  window.App = { version: TV.version, player, channels, epg, settings, keyLog, startLog: player.startLog, tune };

  registerKeys();
  start();
})((window.TV = window.TV || {}));
