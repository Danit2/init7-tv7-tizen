// Programme guide store. Loads the whole lineup in 6-hour blocks on demand.
(function (TV) {
  'use strict';

  const BLOCK = 6 * 3600000;
  const KEEP_PAST = 12 * 3600000;
  const REFRESH = 3 * 3600000; // schedules change: reload a block that is still relevant after this long
  const REFRESH_RETRY = 5 * 60000;

  // `load(from, to)` resolves to raw API programme objects; `clock` returns the time. Both injectable for tests.
  function createEpgStore(load, clock) {
    const now = clock || Date.now;
    const byChannel = {}; // channel id -> programmes sorted by start
    const byId = {}; // programme id -> programme, to update in place and drop duplicates across blocks
    const blocks = {}; // block start -> { loading, at } (at = time of the last successful load, 0 if none)
    const listeners = [];
    const notify = () => listeners.forEach((fn) => fn());

    function parse(it) {
      return {
        id: it.pk,
        chId: TV.channels.idFromSrc(it.channel.src),
        start: Date.parse(it.timeslot.lower),
        stop: Date.parse(it.timeslot.upper),
        title: it.title || '',
        sub: it.sub_title || '',
        desc: it.desc || '',
        cats: it.categories || [],
        country: it.country || '',
        episode: TV.details.parseEpisode(it.episode_num),
        age: it.rating_system === 'age' ? Number(it.rating) || 0 : 0,
        subtitles: it.subtitles === true,
        credits: it.credits && it.credits.length ? it.credits : null,
      };
    }

    function remove(p) {
      delete byId[p.id];
      const arr = byChannel[p.chId];
      if (arr) {
        const i = arr.indexOf(p);
        if (i >= 0) arr.splice(i, 1);
      }
    }

    // Stores the result of load(from, to). Programmes the store has for that range which the API no longer
    // returns were cancelled or rescheduled, so they are dropped.
    function add(items, from, to) {
      const touched = [];
      const fresh = {};
      items.forEach((it) => {
        if (!it || !it.channel || typeof it.channel !== 'object' || !it.timeslot) return;
        fresh[it.pk] = true;
        const p = parse(it);
        if (!p.start || !p.stop) return;
        const old = byId[p.id];
        if (old && old.chId === p.chId) {
          Object.assign(old, p);
          if (touched.indexOf(byChannel[p.chId]) < 0) touched.push(byChannel[p.chId]);
          return;
        }
        if (old) remove(old);
        let arr = byChannel[p.chId];
        if (!arr) arr = byChannel[p.chId] = [];
        arr.push(p);
        byId[p.id] = p;
        if (touched.indexOf(arr) < 0) touched.push(arr);
      });
      Object.keys(byId).forEach((id) => {
        const p = byId[id];
        if (p.stop >= from && p.start <= to && !fresh[id]) remove(p);
      });
      touched.forEach((arr) => arr.sort((x, y) => x.start - y.start));
    }

    function prune() {
      const cutoff = now() - KEEP_PAST;
      Object.keys(byId).forEach((id) => {
        if (byId[id].stop < cutoff) remove(byId[id]);
      });
      Object.keys(blocks).forEach((b) => {
        if (Number(b) + BLOCK < cutoff) delete blocks[b];
      });
    }

    function ensure(from, to) {
      const jobs = [];
      const t = now();
      for (let b = Math.floor(from / BLOCK) * BLOCK; b < to; b += BLOCK) {
        let block = blocks[b];
        // Loaded blocks are reloaded once they are stale, unless they lie entirely in the past.
        if (block && (block.loading || t - block.at < REFRESH || b + BLOCK < t)) continue;
        if (!block) block = blocks[b] = { loading: false, at: 0 };
        block.loading = true;
        const entry = block;
        const start = b;
        jobs.push(
          load(start, start + BLOCK).then(
            (items) => {
              add(items, start, start + BLOCK);
              entry.loading = false;
              entry.at = now();
              notify();
            },
            (e) => {
              entry.loading = false;
              // A failed first load is retried on the next ensure(); a failed refresh keeps the old data a while.
              if (!entry.at) {
                delete blocks[start];
                notify();
              } else {
                entry.at = now() - REFRESH + REFRESH_RETRY;
              }
              console.warn('[init7tv] EPG-Block fehlgeschlagen', new Date(start).toISOString(), e);
            }
          )
        );
      }
      return Promise.all(jobs);
    }

    function loading(from, to) {
      const f = from === undefined ? now() : from;
      const t = to === undefined ? f + 1 : to;
      for (let b = Math.floor(f / BLOCK) * BLOCK; b < t; b += BLOCK) {
        const block = blocks[b];
        if (block && block.loading && !block.at) return true;
      }
      return false;
    }

    const list = (id) => byChannel[id] || [];

    return {
      ensure,
      prune,
      loading,
      onChange: (fn) => listeners.push(fn),
      at: (id, t) => list(id).filter((p) => p.start <= t && t < p.stop)[0] || null,
      range: (id, from, to) => list(id).filter((p) => p.stop > from && p.start < to),
      nowNext(id, t) {
        const time = t || Date.now();
        const arr = list(id);
        let i = -1;
        for (let k = 0; k < arr.length; k++) {
          if (arr[k].stop > time) {
            i = k;
            break;
          }
        }
        if (i < 0) return {};
        return arr[i].start <= time ? { now: arr[i], next: arr[i + 1] || null } : { now: null, next: arr[i] };
      },
    };
  }

  TV.createEpgStore = createEpgStore;
  TV.epg = createEpgStore((from, to) => TV.api.epg(from, to));
})((window.TV = window.TV || {}));
