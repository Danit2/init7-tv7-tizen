// Persistent per-TV settings: favourites, last channel, delivery, Full HD, multicast source, player engine,
// lineup cache. localStorage access is guarded so a full or missing storage never breaks the app.
(function (TV) {
  'use strict';

  const KEY = 'init7tv.settings';
  let data = {};
  try {
    data = JSON.parse(localStorage.getItem(KEY)) || {};
  } catch (e) {
    data = {};
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch (e) {
      // quota exceeded: the settings stay in memory for this session
    }
  }

  // Defaults of the user settings (Einstellungen). Everything else is internal state.
  const DEFAULTS = {
    delivery: 'multicast', // 'multicast': every channel over multicast | 'hls': HLS where Init7 offers it
    fhd: true, // Full HD (1080p HEVC) for the 7 SRG channels instead of 720p
    source: 'tv', // 'tv': the relay service in the app | 'udpxy': an external udpxy server
    udpxyHost: '192.168.1.10:40222',
    engine: 'auto', // HLS playback: 'auto' | 'avplay' (AVPlay HLS) | 'ts' (AVPlay segments) | 'html5' (hls.js)
    ignoreAccessCheck: false, // skip the Init7 entitlement gate — for a relay/udpxy that feeds a separate network
    apiProxy: '', // base URL of a proxy for the Init7 HTTP endpoints (lineup, EPG, Full HD, logos); '' = direct
    playBuffer: 2, // seconds AVPlay buffers before playing; higher = smoother over a relay/udpxy, slower zapping
  };

  // Clamps the playback buffer to the range the UI offers (whole seconds, 1–5).
  function clampBuffer(v) {
    const n = Math.round(Number(v));
    if (!isFinite(n)) return DEFAULTS.playBuffer;
    return Math.min(5, Math.max(1, n));
  }

  const settings = {
    get(k, def) {
      if (k in data) return data[k];
      if (def !== undefined) return def;
      return DEFAULTS[k];
    },
    set(k, v) {
      data[k] = k === 'playBuffer' ? clampBuffer(v) : v;
      save();
    },
    remove(k) {
      delete data[k];
      save();
    },
    DEFAULTS,
  };

  // One-time takeover of the settings of app version 1 (separate localStorage keys). Favourites and the
  // last channel were stored by API channel id (pk); they are mapped to multicast addresses once the
  // bundled lineup is loaded (channels.js, migrateLegacyIds).
  function migrateV1() {
    if (data.migratedV1) return;
    const legacy = {};
    try {
      const favs = JSON.parse(localStorage.getItem('init7_favorites') || '[]');
      if (Array.isArray(favs) && favs.length) legacy.favourites = favs;
      const last = localStorage.getItem('init7_last_channel_pk');
      if (last) legacy.lastChannel = last;
      if (localStorage.getItem('init7_udpxy_enabled') === 'false') data.delivery = 'hls';
      const host = localStorage.getItem('init7_udpxy_host');
      if (host && host.indexOf('127.0.0.1') !== 0) {
        data.source = 'udpxy';
        data.udpxyHost = host;
      }
      const engine = localStorage.getItem('init7_engine_mode');
      if (engine === 'ts') data.engine = 'ts';
      else if (engine === 'hls') data.engine = 'html5';
      [
        'init7_favorites',
        'init7_favs_seeded',
        'init7_last_channel_pk',
        'init7_udpxy_enabled',
        'init7_udpxy_host',
        'init7_engine_mode',
        'init7_active_group',
      ].forEach((k) => localStorage.removeItem(k));
    } catch (e) {
      // nothing to take over
    }
    if (legacy.favourites || legacy.lastChannel) data.legacyIds = legacy;
    data.migratedV1 = true;
    save();
  }

  migrateV1();

  TV.settings = settings;
})((window.TV = window.TV || {}));
