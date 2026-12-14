// Programme details: turns the EPG's optional fields into short display strings. Pure, no DOM.
(function (TV) {
  'use strict';

  // xmltv_ns is "season.episode/total.part", all zero-based, any part may be empty ("7..", "3.4/5.").
  // Some broadcasters put a year into the season slot ("2025.."); that is not a season number, so it is dropped.
  function parseEpisode(ns) {
    const m = /^\s*(\d+)?(?:\/\d+)?\s*\.\s*(\d+)?(?:\/(\d+))?\s*\./.exec(ns || '');
    if (!m) return null;
    const season = m[1] !== undefined && Number(m[1]) < 1900 ? Number(m[1]) + 1 : 0;
    const episode = m[2] !== undefined ? Number(m[2]) + 1 : 0;
    const total = m[3] !== undefined ? Number(m[3]) : 0;
    return season || episode ? { season: season, episode: episode, total: total } : null;
  }

  // "S2 E5/10" (Staffel / Episode).
  function episodeText(ep) {
    if (!ep) return '';
    const parts = [];
    if (ep.season) parts.push('S' + ep.season);
    if (ep.episode) parts.push('E' + ep.episode + (ep.total >= ep.episode ? '/' + ep.total : ''));
    return parts.join(' ');
  }

  // Init7 sends the categories in English.
  const CATEGORIES = {
    Series: 'Serie',
    Movie: 'Film',
    Film: 'Film',
    News: 'Nachrichten',
    Sports: 'Sport',
    Sport: 'Sport',
    Documentary: 'Dokumentation',
    Kids: 'Kinder',
    Children: 'Kinder',
    Music: 'Musik',
    Show: 'Show',
    Entertainment: 'Unterhaltung',
    Comedy: 'Comedy',
    Crime: 'Krimi',
    Drama: 'Drama',
    Thriller: 'Thriller',
    Action: 'Action',
    Adventure: 'Abenteuer',
    Animation: 'Animation',
    Fantasy: 'Fantasy',
    'Science Fiction': 'Science-Fiction',
    Horror: 'Horror',
    Romance: 'Romantik',
    Family: 'Familie',
    History: 'Geschichte',
    Nature: 'Natur',
    Travel: 'Reisen',
    Cooking: 'Kochen',
    House: 'Wohnen',
    Magazine: 'Magazin',
    Politics: 'Politik',
    Economy: 'Wirtschaft',
    Science: 'Wissenschaft',
    Culture: 'Kultur',
    Religion: 'Religion',
    'Talk Show': 'Talkshow',
    Quiz: 'Quiz',
    Reality: 'Reality',
    Soap: 'Soap',
    Western: 'Western',
    War: 'Krieg',
    Erotic: 'Erotik',
    Mystery: 'Mystery',
    Biography: 'Biografie',
    Health: 'Gesundheit',
    Weather: 'Wetter',
    Shopping: 'Shopping',
    Teleshopping: 'Teleshopping',
    Education: 'Bildung',
    Animals: 'Tiere',
    Football: 'Fussball',
    Soccer: 'Fussball',
    'Ice Hockey': 'Eishockey',
    Tennis: 'Tennis',
    'Motor Sports': 'Motorsport',
    Skiing: 'Ski',
  };
  const category = (c) => CATEGORIES[c] || c;

  // Facts for the meta line, in display order. Plain text (escape before inserting into HTML).
  function metaParts(p) {
    const parts = [];
    const mins = Math.round((p.stop - p.start) / 60000);
    if (mins > 0) parts.push(mins + ' Min.');
    if (p.cats && p.cats.length) parts.push(p.cats.map(category).join(', '));
    const ep = episodeText(p.episode);
    if (ep) parts.push(ep);
    if (p.country) parts.push(p.country);
    if (p.age > 0) parts.push('ab ' + p.age);
    if (p.subtitles) parts.push('Untertitel');
    return parts;
  }

  const ROLES = [
    ['host', 'Moderation'],
    ['actor', 'Mit'],
    ['guest', 'Gäste'],
    ['director', 'Regie'],
  ];

  // "Mit A, B, C · Regie: D". At most `max` names per role, the rest is summarised as "+n".
  function creditsText(credits, maxNames) {
    const max = maxNames || 4;
    if (!credits || !credits.length) return '';
    const out = [];
    ROLES.forEach((r) => {
      const role = r[0];
      const label = r[1];
      const names = credits.filter((c) => c.position === role && c.name).map((c) => c.name);
      if (!names.length) return;
      const shown = names.slice(0, max).join(', ') + (names.length > max ? ' +' + (names.length - max) : '');
      out.push(label + (label === 'Mit' ? ' ' : ': ') + shown);
    });
    return out.join(' · ');
  }

  TV.details = { parseEpisode, episodeText, metaParts, creditsText, category };
})((window.TV = window.TV || {}));
