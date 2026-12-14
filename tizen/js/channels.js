// Channel lineup and favourites. Channel ids are multicast addresses ("233.50.230.80:5000"), the one key
// shared by the M3U, the channel API and the EPG. The order and numbers are Init7's, as in tvchannels.m3u.
(function (TV) {
  'use strict';

  const settings = TV.settings;

  const idFromSrc = (src) => String(src || '').replace(/^\w+:\/\/@?/, '');

  // Entries of an M3U playlist: { url, name, attr(key) } for each #EXTINF line followed by a URL.
  function parseM3u(text) {
    const out = [];
    let info = null;
    String(text || '')
      .split(/\r?\n/)
      .forEach((raw) => {
        const line = raw.trim();
        if (line.indexOf('#EXTINF') === 0) {
          info = line;
        } else if (info && /^(udp|rtp|https?):\/\//.test(line)) {
          const i = info;
          out.push({
            url: line,
            name: i.slice(i.indexOf(',', i.lastIndexOf('"')) + 1).trim(),
            attr: (k) => (new RegExp(k + '="([^"]*)"').exec(i) || [])[1] || '',
          });
          info = null;
        }
      });
    return out;
  }

  function fromApi(c) {
    return { id: idFromSrc(c.src), name: c.name, logo: c.logo || '', group: c.language || '', hls: c.hls_src, hd: !!c.hd };
  }

  // Init7's Full HD lists ({ mc, hls }) give the 7 SRG channels a second stream, matched by `tvg-name`
  // (e.g. "SRF1.ch"). It is stored next to the regular one (fhdStream, fhdHls); the "Full HD" setting picks
  // which one plays. When a list fails to load, the previously known FHD streams are kept.
  function applyFhd(list, fhd, tvgNames, prevById) {
    const byName = {};
    const entry = (name) => byName[name] || (byName[name] = {});
    let hasMc = false;
    let hasHls = false;
    parseM3u(fhd.mc).forEach((e) => {
      if (/^(udp|rtp):/.test(e.url) && e.attr('tvg-name')) {
        entry(e.attr('tvg-name')).mc = idFromSrc(e.url);
        hasMc = true;
      }
    });
    parseM3u(fhd.hls).forEach((e) => {
      if (/^https?:/.test(e.url) && e.attr('tvg-name')) {
        entry(e.attr('tvg-name')).hls = e.url;
        hasHls = true;
      }
    });
    list.forEach((c) => {
      const f = byName[tvgNames[c.id]];
      if (f && f.mc) c.fhdStream = f.mc;
      if (f && f.hls) c.fhdHls = f.hls;
      const prev = prevById && prevById[c.id];
      if (!prev) return;
      if (!hasMc && prev.fhdStream) c.fhdStream = prev.fhdStream;
      if (!hasHls && prev.fhdHls) c.fhdHls = prev.fhdHls;
    });
  }

  // Full lineup from Init7's M3U; HLS URLs from the API where Init7 offers them (the other channels are
  // multicast only). HLS channels missing from the M3U (or no M3U at all) are appended so nothing gets lost.
  function buildLineup(m3u, apiChannels, fhd, prevList) {
    const api = (apiChannels || [])
      .filter((c) => c.visible !== false && c.has_hls !== false && c.hls_src)
      .sort((a, b) => (a.langordernum || 0) - (b.langordernum || 0) || (a.ordernum || 0) - (b.ordernum || 0))
      .map(fromApi);
    const apiById = {};
    api.forEach((c) => {
      apiById[c.id] = c;
    });
    const list = [];
    const seen = {};
    const tvgNames = {};
    parseM3u(m3u).forEach((e) => {
      if (!/^(udp|rtp):/.test(e.url)) return;
      const id = idFromSrc(e.url);
      if (seen[id]) return;
      seen[id] = true;
      const a = apiById[id];
      list.push({
        id: id,
        name: e.name,
        logo: e.attr('tvg-logo') || (a ? a.logo : ''),
        group: e.attr('group-title') || (a ? a.group : ''),
        hls: a ? a.hls : null,
        hd: a ? a.hd : false,
      });
      tvgNames[id] = e.attr('tvg-name');
    });
    api.forEach((c) => {
      if (!seen[c.id]) {
        seen[c.id] = true;
        list.push(c);
      }
    });
    let prevById = null;
    if (prevList && prevList.length) {
      prevById = {};
      prevList.forEach((c) => {
        prevById[c.id] = c;
      });
    }
    applyFhd(list, fhd || {}, tvgNames, prevById);
    list.forEach((c, i) => {
      c.num = i + 1;
    });
    return list;
  }

  // The bundled lineup (data/lineup-fallback.json) in the same shape.
  function fromBundled(entries) {
    return entries.map((c, i) => ({
      id: c.id,
      num: i + 1,
      name: c.name,
      logo: c.logo || '',
      group: c.group || '',
      hls: c.hls || null,
      hd: !!c.hd,
      pk: c.pk,
    }));
  }

  let all = [];
  const byId = {};
  let favs = settings.get('favourites', []).slice();

  // Version 1 stored favourites and the last channel by API channel id: map them once to multicast addresses.
  function migrateLegacyIds(bundled) {
    const legacy = settings.get('legacyIds', null);
    if (!legacy) return;
    const byPk = {};
    bundled.forEach((c) => {
      if (c.pk) byPk[c.pk] = c.id;
    });
    const mapped = (legacy.favourites || []).map((pk) => byPk[pk]).filter(Boolean);
    if (mapped.length && !favs.length) {
      favs = mapped;
      settings.set('favourites', favs);
    }
    if (legacy.lastChannel && byPk[legacy.lastChannel] && !settings.get('lastChannel', null)) {
      settings.set('lastChannel', byPk[legacy.lastChannel]);
    }
    settings.remove('legacyIds');
  }

  const GROUP_LANGS = ['de', 'fr', 'it', 'en'];
  const CHANNEL_TABS = [{ key: 'all', label: 'Alle' }, { key: 'fav', label: '★' }]
    .concat(GROUP_LANGS.map((l) => ({ key: l, label: l.toUpperCase() })))
    .concat([{ key: 'world', label: 'Welt' }]);

  const channels = {
    set(list) {
      all = list;
      Object.keys(byId).forEach((k) => delete byId[k]);
      list.forEach((c) => {
        byId[c.id] = c;
      });
    },
    all: () => all,
    byId: (id) => byId[id] || null,
    favourites: () => all.filter((c) => favs.indexOf(c.id) >= 0),
    isFav: (id) => favs.indexOf(id) >= 0,
    toggleFav(id) {
      const i = favs.indexOf(id);
      if (i >= 0) favs.splice(i, 1);
      else favs.push(id);
      settings.set('favourites', favs.slice());
      return i < 0;
    },
    clearFavourites() {
      favs = [];
      settings.set('favourites', []);
    },
    filter(tab) {
      if (tab === 'fav') return channels.favourites();
      if (GROUP_LANGS.indexOf(tab) >= 0) return all.filter((c) => c.group === tab);
      if (tab === 'world') return all.filter((c) => GROUP_LANGS.indexOf(c.group) < 0);
      return all;
    },
    // What plays, depending on the Full HD setting: the multicast address and the HLS playlist.
    fhdOn: () => !!settings.get('fhd'),
    isFhd: (ch) => !!(ch && channels.fhdOn() && (ch.fhdStream || ch.fhdHls)),
    streamId: (ch) => (channels.fhdOn() && ch.fhdStream) || ch.id,
    hlsUrl: (ch) => (channels.fhdOn() && ch.fhdHls) || ch.hls || null,
    hasFhd: () => all.some((c) => c.fhdStream || c.fhdHls),
    CHANNEL_TABS,
    GROUP_LANGS,
    idFromSrc,
    parseM3u,
    buildLineup,
    fromBundled,
    migrateLegacyIds,
  };

  TV.channels = channels;
})((window.TV = window.TV || {}));
