// Remote key codes, small helpers and HTTP requests. Shared by all other modules through window.TV.
// Code style for the whole app: ES2015 without destructuring, default parameters, spread or async/await,
// so it also runs on the older web engines of Tizen TVs (no build step).
(function (TV) {
  'use strict';

  // Samsung remote key codes (keydown.keyCode). The colour, media and digit keys only arrive after
  // tizen.tvinputdevice.registerKey() (see main.js).
  const KEY = {
    LEFT: 37,
    UP: 38,
    RIGHT: 39,
    DOWN: 40,
    OK: 13,
    BACK: 10009,
    CH_UP: 427,
    CH_DOWN: 428,
    RED: 403,
    GREEN: 404,
    YELLOW: 405,
    BLUE: 406,
    INFO: 457,
    GUIDE: 458,
    CH_LIST: 10073,
    PRE_CH: 10190,
    PLAY: 415,
    PAUSE: 19,
    PLAY_PAUSE: 10252,
    STOP: 413,
  };

  // PC keyboard equivalents for the desktop preview: Esc/Backspace = BACK, PageUp/PageDown = CH, G = guide,
  // I = info, L = channel list, R/A/Y/B = colour keys, P = previous channel.
  const KEY_ALIASES = {
    27: KEY.BACK,
    8: KEY.BACK,
    33: KEY.CH_UP,
    34: KEY.CH_DOWN,
    71: KEY.GUIDE,
    73: KEY.INFO,
    76: KEY.CH_LIST,
    82: KEY.RED,
    65: KEY.GREEN,
    89: KEY.YELLOW,
    66: KEY.BLUE,
    80: KEY.PRE_CH,
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  const pad2 = (n) => (n < 10 ? '0' : '') + n;

  function hhmm(ms) {
    const d = new Date(ms);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

  // "Mo, 14.12." - written out, because toLocaleDateString differs between TV web engines.
  function day(ms) {
    const d = new Date(ms);
    return WEEKDAYS[d.getDay()] + ', ' + pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.';
  }

  // "heute", "morgen" or the date, for messages.
  function dayWord(ms, now) {
    const t = new Date(now || Date.now());
    const today = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
    const diff = Math.floor((ms - today) / 86400000);
    if (diff === 0) return 'heute';
    if (diff === 1) return 'morgen';
    if (diff === -1) return 'gestern';
    return 'am ' + day(ms);
  }

  function progress(p, t) {
    const now = t || Date.now();
    return Math.max(0, Math.min(100, ((now - p.start) / (p.stop - p.start)) * 100));
  }

  // DVB/ISO 639 audio language codes as they appear in Init7 streams.
  const LANG_NAMES = {
    de: 'Deutsch',
    deu: 'Deutsch',
    ger: 'Deutsch',
    gsw: 'Schweizerdeutsch',
    en: 'Englisch',
    eng: 'Englisch',
    fr: 'Französisch',
    fra: 'Französisch',
    fre: 'Französisch',
    it: 'Italienisch',
    ita: 'Italienisch',
    rm: 'Rätoromanisch',
    roh: 'Rätoromanisch',
    mul: 'Mehrsprachig',
    qaa: 'Originalton',
    qad: 'Audiodeskription',
    nar: 'Audiodeskription',
    es: 'Spanisch',
    spa: 'Spanisch',
    pt: 'Portugiesisch',
    por: 'Portugiesisch',
    tr: 'Türkisch',
    tur: 'Türkisch',
    nl: 'Niederländisch',
    nld: 'Niederländisch',
    dut: 'Niederländisch',
    pl: 'Polnisch',
    pol: 'Polnisch',
    ar: 'Arabisch',
    ara: 'Arabisch',
    el: 'Griechisch',
    ell: 'Griechisch',
    gre: 'Griechisch',
    sq: 'Albanisch',
    sqi: 'Albanisch',
    alb: 'Albanisch',
    hu: 'Ungarisch',
    hun: 'Ungarisch',
    ro: 'Rumänisch',
    ron: 'Rumänisch',
    rum: 'Rumänisch',
    sr: 'Serbisch',
    srp: 'Serbisch',
    hr: 'Kroatisch',
    hrv: 'Kroatisch',
    bs: 'Bosnisch',
    bos: 'Bosnisch',
  };

  // Unknown codes are shown as sent (upper case), e.g. "MIS".
  function langName(code) {
    return LANG_NAMES[String(code || '').toLowerCase()] || (code ? String(code).toUpperCase() : 'Unbekannt');
  }

  // Codes that don't name a real language: miscellaneous, multiple, undetermined, no linguistic content,
  // audio description and the ISO 639 local-use range qaa-qtz (e.g. "qks" for clear speech).
  const isSpecialLanguage = (code) => /^(mis|mul|und|zxx|nar|q[a-t][a-z])$/i.test(code || '');

  // Short 2-4 character monogram shown when a channel logo is missing or fails to load.
  function channelAbbr(name) {
    const words = String(name || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) return 'TV';
    if (words.length > 1 && /^(das|die|der|the|la|le|les)$/i.test(words[0])) words.shift();
    const first = words[0].replace(/[^a-z0-9]/gi, '');
    const last = words.length > 1 ? words[words.length - 1] : '';
    if (first && first.length <= 3 && /^\d{1,2}$/.test(last)) return (first + last).slice(0, 4).toUpperCase();
    return (first || words[0]).slice(0, 4).toUpperCase();
  }

  function logoHtml(ch, tag) {
    const el = tag || 'span';
    const has = !!(ch && ch.logo);
    const img = has ? `<img src="${esc(proxied(ch.logo))}" alt="">` : '';
    return `<${el} class="logo${has ? '' : ' fallback'}">${img}<span class="logo-abbr">${esc(
      channelAbbr(ch && ch.name)
    )}</span></${el}>`;
  }

  // ---- HTTP ----

  // The Init7 hosts that may be routed through a proxy. Everything else is left untouched.
  const PROXIED_HOSTS = ['https://api.tv.init7.net/', 'https://api.init7.net/', 'https://www.init7.net/'];
  const isDesktopPreview = () => !!(window.location && /^https?:$/.test(window.location.protocol) && !window.tizen);

  // Rewrites an Init7 URL to go through a proxy, as "<base>/proxy/<host>/<path>":
  //   - the desktop preview (scripts/dev-server.py) uses the page's own origin, because a browser page may not
  //     read the Init7 hosts across origins;
  //   - on a TV/player in a network without direct Init7 access, the API-Proxy setting points at a proxy that
  //     fetches from the Init7 side (e.g. a container on a dual-homed TrueNAS). On a normal Init7 line both are
  //     off and the URL is used unchanged.
  function proxied(url) {
    const prefix = PROXIED_HOSTS.filter((p) => String(url).indexOf(p) === 0)[0];
    if (!prefix) return url;
    const rest = prefix.slice('https://'.length) + url.slice(prefix.length); // "<host>/<path>"
    const base = (TV.settings && TV.settings.get('apiProxy', '')) || '';
    if (base) return base.replace(/\/+$/, '') + '/proxy/' + rest;
    if (isDesktopPreview()) return '/proxy/' + rest;
    return url;
  }

  // GET with a time limit; resolves to the response text, rejects on network errors, timeouts and non-2xx.
  function getText(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let done = false;
      const finish = (err, text) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(text);
      };
      const timer = setTimeout(() => {
        try {
          xhr.abort();
        } catch (e) {
          // already finished
        }
        finish(new Error('Zeitüberschreitung: ' + url));
      }, timeoutMs || 15000);
      xhr.open('GET', proxied(url), true);
      xhr.onreadystatechange = () => {
        if (xhr.readyState !== 4) return;
        // Status 0 with content: a file:// read of a packaged file on some engines.
        if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.responseText)) {
          finish(null, xhr.responseText);
        } else {
          finish(new Error('HTTP ' + xhr.status + ' für ' + url));
        }
      };
      xhr.onerror = () => finish(new Error('Netzwerkfehler für ' + url));
      xhr.send();
    });
  }

  function getJson(url, timeoutMs) {
    return getText(url, timeoutMs).then((text) => JSON.parse(text));
  }

  // Runs `fn` again after 1 s, 2 s ... until it succeeded or `retries` retries failed.
  function withRetries(fn, retries) {
    const max = retries === undefined ? 2 : retries;
    let attempt = 0;
    const run = () =>
      fn().catch((e) => {
        if (attempt >= max) throw e;
        attempt++;
        return new Promise((res) => setTimeout(res, 1000 * attempt)).then(run);
      });
    return run();
  }

  // Cross-module actions, filled in by main.js at startup. The UI modules call these instead of each other.
  TV.actions = {
    tune() {},
    toast() {},
    previousChannel: () => null,
    tunePrevious() {},
    openGuide() {},
    openSettings() {},
    isFavMode: () => false,
    reloadLineup() {},
  };

  TV.util = {
    KEY,
    KEY_ALIASES,
    esc,
    pad2,
    hhmm,
    day,
    dayWord,
    progress,
    langName,
    isSpecialLanguage,
    channelAbbr,
    logoHtml,
    isDesktopPreview,
    proxied,
    getText,
    getJson,
    withRetries,
    isTv: () => !!(window.webapis && window.webapis.avplay && typeof window.webapis.avplay.open === 'function'),
  };
})((window.TV = window.TV || {}));
