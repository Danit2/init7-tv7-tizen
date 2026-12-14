// Init7 TV7 endpoints. Access is granted by the client's Init7 IP address; there is no login.
// See docs/API.md for what each endpoint returns.
(function (TV) {
  'use strict';

  const util = TV.util;
  const API_BASE = 'https://api.tv.init7.net/api/';
  // Complete lineup (242 channels, multicast addresses), in Init7's channel order.
  const M3U_URL = 'https://api.init7.net/tvchannels.m3u';
  // Full HD (1080p, HEVC) versions of 7 SRG channels, on their own multicast groups and HLS URLs.
  const FHD_MC_URL = 'https://www.init7.net/files/srg-fhd-mc.m3u';
  const FHD_HLS_URL = 'https://www.init7.net/files/srg-fhd-hls.m3u';

  const query = (params) =>
    Object.keys(params)
      .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(params[k]))
      .join('&');

  // Django REST pagination: the first page reports the total count, the rest is fetched side by side.
  function getAll(path, params, pageSize) {
    const url = (offset) => {
      const p = Object.assign({}, params, { limit: pageSize, offset: offset });
      return API_BASE + path + '?' + query(p);
    };
    const get = (offset) => util.withRetries(() => util.getJson(url(offset)));
    return get(0).then((first) => {
      const offsets = [];
      for (let o = pageSize; o < first.count; o += pageSize) offsets.push(o);
      return Promise.all(offsets.map(get)).then((rest) => {
        let all = first.results || [];
        rest.forEach((page) => {
          all = all.concat(page.results || []);
        });
        return all;
      });
    });
  }

  const iso = (ms) => new Date(ms).toISOString();

  TV.api = {
    // { ip, allowed, ... }: whether this connection may use TV7.
    allowed: () => util.withRetries(() => util.getJson(API_BASE + 'v4/allowed/')),
    // Channels Init7 offers as HLS (102); the full lineup comes from the M3U.
    channels: (lang) => getAll('tvchannel/', { lang_order: lang || 'de' }, 200),
    // All programmes overlapping [from, to] across every channel.
    epg: (from, to) => getAll('epg/', { stop__gte: iso(from), start__lte: iso(to) }, 500),
    m3u: () => util.withRetries(() => util.getText(M3U_URL)),
    // Full HD lists: { mc, hls } M3U texts, '' for a list that failed to load.
    fhd: () =>
      Promise.all(
        [FHD_MC_URL, FHD_HLS_URL].map((url) =>
          util.withRetries(() => util.getText(url)).catch((e) => {
            console.warn('[init7tv] Full-HD-Liste nicht verfügbar: ' + url, e);
            return '';
          })
        )
      ).then((r) => ({ mc: r[0], hls: r[1] })),
    // The lineup shipped with the app, used until the live one has been loaded once.
    bundledLineup: () =>
      util
        .getJson('data/lineup-fallback.json', 5000)
        .then((d) => (d && Array.isArray(d.channels) ? d.channels : []))
        .catch(() => []),
  };
})((window.TV = window.TV || {}));
