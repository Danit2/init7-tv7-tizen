// Audio and subtitle track descriptions. AVPlay reports a language code (and the codec) per track; the
// broadcaster's labels (audio description, clean audio, Dolby Digital 5.1) come from the PMT of the multicast
// stream, read by the app's relay (/info). HLS streams lose those descriptors in Init7's remux, so on HLS only
// what AVPlay reports is shown. Labels are shown as sent, nothing is guessed.
(function (TV) {
  'use strict';

  const util = TV.util;
  const TTL = 30 * 60000;
  const FAIL_TTL = 2 * 60000;
  const cache = {}; // multicast address -> { info, time }
  const pending = {};

  const fresh = (hit) => !!hit && Date.now() - hit.time < (hit.info ? TTL : FAIL_TTL);

  // { video: { codec }, audio: [{ lang, codec, purpose, channels }], subtitles: [...] } or null.
  function fetchPmtInfo(streamId) {
    const hit = cache[streamId];
    if (fresh(hit)) return Promise.resolve(hit.info);
    const url = TV.relay.infoUrl(streamId);
    if (!url) return Promise.resolve(null);
    if (!pending[streamId]) {
      pending[streamId] = util
        .getJson(url, 6000)
        .then((d) => {
          const info = d && (d.audio || d.video) ? d : null;
          // "not playing" is no answer about the channel: don't cache it.
          if (info || !(d && d.error === 'not playing')) cache[streamId] = { info: info, time: Date.now() };
          return info;
        })
        .catch(() => null)
        .then((info) => {
          delete pending[streamId];
          return info;
        });
    }
    return pending[streamId];
  }

  const cachedPmtInfo = (streamId) => {
    const hit = cache[streamId];
    return fresh(hit) && hit.info ? hit.info : null;
  };

  function sameLang(a, b) {
    if (!a || !b || util.isSpecialLanguage(a) || util.isSpecialLanguage(b)) return true;
    const la = a.toLowerCase();
    const lb = b.toLowerCase();
    if (la === lb || util.langName(la) === util.langName(lb)) return true;
    return (la.length === 2 || lb.length === 2) && la.slice(0, 2) === lb.slice(0, 2);
  }

  // The PMT description only applies if it lines up with what the player reports (same count and order).
  function matchesPlayer(list, playerLangs) {
    if (!list || list.length !== playerLangs.length) return false;
    for (let i = 0; i < list.length; i++) if (!sameLang(list[i].lang, playerLangs[i])) return false;
    return true;
  }

  const PURPOSE = {
    description: 'Audiodeskription',
    clear: 'Klare Sprache',
    'spoken-subtitles': 'Gesprochene Untertitel',
    'music-effects': 'Musik & Effekte',
  };

  // AVPlay's fourCC names -> the PMT's names.
  const FOURCC = {
    AC3: 'AC-3',
    'AC-3': 'AC-3',
    EAC3: 'E-AC-3',
    EC3: 'E-AC-3',
    'E-AC-3': 'E-AC-3',
    MPEG: 'MP2',
    MPA: 'MP2',
    MP2: 'MP2',
    MP2A: 'MP2',
    MPG2: 'MP2',
    AAC: 'AAC',
    MP4A: 'AAC',
    HEAAC: 'AAC',
  };
  const audioCodecName = (fourCC) => FOURCC[String(fourCC || '').toUpperCase()] || '';

  function codecLabel(codec, channels) {
    const multi = channels === '5.1' ? ' 5.1' : '';
    if (codec === 'AC-3') return 'Dolby Digital' + multi;
    if (codec === 'E-AC-3') return 'Dolby Digital Plus' + multi;
    return codec || '';
  }

  // { name, purpose, codec } for display. `player` is what AVPlay reports ({ lang, codec }), `info` the PMT
  // entry of the same track (may be missing). The name prefers a real language code from either source.
  function trackLabel(player, info) {
    const pmtLang = info && info.lang;
    const playerLang = player && player.lang;
    const lang = [pmtLang, playerLang].filter((c) => c && !util.isSpecialLanguage(c))[0] || pmtLang || playerLang;
    const name = util.langName(lang);
    const rawPurpose = (info && PURPOSE[info.purpose]) || '';
    const codec = info && info.codec ? codecLabel(info.codec, info.channels) : codecLabel(player && player.codec);
    return { name: name, purpose: rawPurpose === name ? '' : rawPurpose, codec: codec };
  }

  const labelText = (l) => [l.name, l.purpose].filter(Boolean).join(' · ');

  TV.tracks = {
    fetchPmtInfo,
    cachedPmtInfo,
    matchesPlayer,
    trackLabel,
    labelText,
    audioCodecName,
    PURPOSE,
  };
})((window.TV = window.TV || {}));
