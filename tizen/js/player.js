// Playback. On the TV everything plays in Samsung's hardware player (webapis.avplay), because Init7 sends the
// broadcast codecs as they are (MPEG-2/H.264/HEVC video, MP2/AC-3 audio), which browser players can't decode:
//   - multicast: http://<relay>/udp/<group>:<port> (the app's relay service or an external udpxy)
//   - HLS (Einstellungen → Empfang "HLS, wo verfügbar"): the playlist directly in AVPlay; SD channels
//     (MPEG-2) segment by segment, which AVPlay's HLS engine does not play
// In the desktop preview, HLS plays in <video> with hls.js (H.264 channels only).
//
// The transport (multicast or HLS) is the user's choice and never changes by itself: retries with backoff
// and the stall watchdog stay on the same transport; the status line points to the setting instead.
(function (TV) {
  'use strict';

  const util = TV.util;
  const settings = TV.settings;
  const channels = TV.channels;
  const relay = TV.relay;
  const tracks = TV.tracks;

  const STABLE_PLAY_MS = 10000; // advancing playback after which failures are reset
  const STALL_MS = 12000; // no progress for this long while playing -> reload
  const NO_PACKET_MS = 6000; // multicast without a single packet after this long -> IGMP hint
  const PREPARE_TIMEOUT = { multicast: 15000, hls: 10000 };
  const START_LOG_SIZE = 30;
  const FULL = { x: 0, y: 0, w: 1920, h: 1080 };
  const PIP = { x: 1280, y: 40, w: 576, h: 324 }; // matches body.guide-open #html5-player in app.css

  const av = window.webapis && window.webapis.avplay;
  const hasAv = util.isTv();
  const video = document.getElementById('html5-player');
  const subtitleEl = document.getElementById('subtitles');

  const startLog = [];
  let session = null; // per channel, replaced on every tune
  let attempt = null; // per attached stream
  let gen = 0; // increments on every attach: callbacks of older streams are ignored
  let retryTimer = 0;
  let noPacketTimer = 0;
  let prepareTimer = 0;
  let subtitleTimer = 0;
  let rect = FULL;
  let hlsJs = null;
  let onState = () => {};
  let onTracks = () => {};

  const delivery = () => (settings.get('delivery') === 'hls' ? 'hls' : 'multicast');

  function createSession(ch) {
    return {
      ch: ch,
      plan: null,
      failures: 0, // consecutive failures without STABLE_PLAY_MS of playback in between
      retries: 0, // all retries since the channel was tuned (Stream-Info)
      lastRetry: null,
      tsFallback: false, // AVPlay's HLS engine failed on this channel: play its segments one by one
      audio: [], // [{ index, lang, codec, channels, hz, kbps }] as AVPlay reports them
      audioSel: 0, // position in `audio`
      trackChosen: false,
      pmt: null, // PMT description of the multicast stream (relay /info), if it matches the player's tracks
      subs: [], // [{ index, lang }]
      subSel: -1, // index into `subs` of the chosen subtitle track, or -1 for none
      subForceOn: false, // show subtitles even when the player lists no selectable track (DVB subs on FHD)
      videoCodec: null,
      noMulticast: false,
      starting: null, // startLog entry of the current start, until playback runs
    };
  }

  function createAttempt(plan) {
    return {
      plan: plan,
      prepared: false,
      playingAt: 0,
      lastTime: -1,
      lastProgress: 0,
      stable: false,
      running: false,
      ts: null, // segment streamer state
    };
  }

  // ---- Plan: which transport, engine and URL ----

  function avHlsUrl(url) {
    if (/\.m3u8(\?|$)/i.test(url)) return url;
    // AVPlay picks its HLS engine by the extension; Init7's playlist URLs have none.
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'ext=.m3u8';
  }

  function selectPlan(s) {
    const ch = s.ch;
    const hls = channels.hlsUrl(ch);
    const useHls = !!hls && (delivery() === 'hls' || !hasAv);
    if (useHls) {
      let engine = settings.get('engine');
      if (!hasAv) engine = 'html5';
      if (engine === 'auto') engine = (ch.hd || channels.isFhd(ch)) && !s.tsFallback ? 'avplay' : 'ts';
      return { transport: 'hls', engine: engine, url: hls };
    }
    const stream = channels.streamId(ch);
    if (!hasAv) return { transport: 'multicast', engine: 'none', stream: stream };
    return {
      transport: 'multicast',
      engine: 'avplay',
      stream: stream,
      via: relay.direct() ? 'direct' : relay.internal() ? 'relay' : 'udpxy',
    };
  }

  // ---- Start log (Stream-Info "Letzter Start") ----

  function logStart(kind) {
    const entry = {
      t0: Date.now(),
      kind: kind,
      channel: session && session.ch.id,
      via: null,
      url: null,
      playingMs: null,
      runningMs: null,
    };
    if (session) session.starting = entry;
    startLog.push(entry);
    if (startLog.length > START_LOG_SIZE) startLog.shift();
  }

  // ---- Engines ----

  function clearTimers() {
    clearTimeout(noPacketTimer);
    clearTimeout(prepareTimer);
    noPacketTimer = 0;
    prepareTimer = 0;
    if (attempt && attempt.ts) {
      clearTimeout(attempt.ts.next);
      clearInterval(attempt.ts.poll);
      attempt.ts.stopped = true;
    }
  }

  function stopAv() {
    if (!hasAv) return;
    try {
      const st = av.getState();
      if (st === 'PLAYING' || st === 'PAUSED' || st === 'READY') av.stop();
    } catch (e) {
      // not open
    }
    try {
      av.close();
    } catch (e) {
      // not open
    }
  }

  function stopHtml5() {
    if (hlsJs) {
      try {
        hlsJs.destroy();
      } catch (e) {
        // already gone
      }
      hlsJs = null;
    }
    if (video) {
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch (e) {
        // nothing loaded
      }
    }
    document.body.classList.remove('using-html5');
  }

  function hideSubtitle() {
    clearTimeout(subtitleTimer);
    if (subtitleEl) subtitleEl.classList.add('hidden');
  }

  // Stops whatever plays. The next stream starts from an empty player.
  function detach() {
    gen++;
    clearTimers();
    hideSubtitle();
    stopAv();
    stopHtml5();
  }

  function applyRect() {
    if (!hasAv) return;
    try {
      av.setDisplayRect(rect.x, rect.y, rect.w, rect.h);
    } catch (e) {
      // not open yet: applied when the next stream opens
    }
  }

  function avListener(g) {
    const mine = () => g === gen;
    return {
      onbufferingstart() {
        if (mine()) onState('buffering');
      },
      onbufferingprogress() {},
      onbufferingcomplete() {
        if (mine() && attempt.prepared) onState('playing');
      },
      oncurrentplaytime(t) {
        if (mine()) progressed(Number(t));
      },
      onstreamcompleted() {
        if (!mine()) return;
        if (attempt.ts) tsNext(g, 20);
        else fail('ended');
      },
      onerror(type) {
        if (!mine()) return;
        console.warn('[init7tv] AVPlay-Fehler', type);
        if (attempt.ts) tsNext(g, 600);
        else fail('error');
      },
      onevent() {},
      onsubtitlechange(duration, text) {
        if (!mine() || !subtitleEl) return;
        // Subtitles should be off, but the stream pushed one anyway (FHD DVB subs): suppress it again.
        if (session.subSel < 0 && !session.subForceOn) {
          try {
            av.setSilentSubtitle(true);
          } catch (e) {
            // no subtitle support
          }
          return;
        }
        const t = String(text || '').trim();
        if (!t) return;
        subtitleEl.textContent = t;
        subtitleEl.classList.remove('hidden');
        clearTimeout(subtitleTimer);
        subtitleTimer = setTimeout(hideSubtitle, Math.max(1000, Number(duration) || 3000));
      },
    };
  }

  // Opens `url` in AVPlay and starts it. `onReady` runs after a successful prepare.
  function avOpen(url, g, bufferS, onReady, onFail) {
    stopAv();
    try {
      av.open(url);
      applyRect();
      try {
        av.setDisplayMethod('PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO');
      } catch (e) {
        // older firmware: letterbox default
      }
      try {
        av.setBufferingParam('PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_SIZE_IN_SECOND', bufferS);
        av.setBufferingParam('PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', bufferS + 1);
      } catch (e) {
        // default buffering
      }
      av.setListener(avListener(g));
      av.prepareAsync(
        () => {
          if (g !== gen) return;
          try {
            applyRect();
            av.play();
            applySubtitleState();
            onReady();
          } catch (e) {
            onFail(e);
          }
        },
        (e) => {
          if (g === gen) onFail(e);
        }
      );
    } catch (e) {
      onFail(e);
    }
  }

  // First successful start of the attached stream.
  function started() {
    attempt.prepared = true;
    attempt.playingAt = Date.now();
    attempt.lastProgress = Date.now();
    clearTimeout(prepareTimer);
    clearTimeout(noPacketTimer);
    session.noMulticast = false;
    if (session.starting && session.starting.playingMs === null) {
      session.starting.playingMs = Date.now() - session.starting.t0;
    }
    onState('playing');
    readTracks();
    // FHD DVB subtitles can switch on a moment after playback starts; re-assert the desired state a few times.
    subtitleReassert();
  }

  // Playback clock moved: stall watchdog, recovery and the "running" state.
  function progressed(t) {
    if (!attempt || !attempt.prepared) return;
    if (t === attempt.lastTime) return;
    const first = attempt.lastTime >= 0;
    attempt.lastTime = t;
    attempt.lastProgress = Date.now();
    if (!attempt.running && (first || attempt.ts)) {
      attempt.running = true;
      if (session.starting) {
        session.starting.runningMs = Date.now() - session.starting.t0;
        session.starting = null;
      }
      onState('running');
      onTracks();
    }
    if (!attempt.stable && Date.now() - attempt.playingAt >= STABLE_PLAY_MS) {
      attempt.stable = true;
      session.failures = 0;
    }
  }

  function attachAvMulticast(plan, g) {
    const url = relay.url(plan.stream);
    if (session.starting) {
      session.starting.url = url;
      session.starting.via = plan.via;
    }
    prepareTimer = setTimeout(() => {
      if (g === gen && !attempt.prepared) fail('timeout');
    }, PREPARE_TIMEOUT.multicast);
    if (plan.via === 'relay') noPacketTimer = setTimeout(() => checkNoPackets(g), NO_PACKET_MS);
    else if (plan.via === 'direct') noPacketTimer = setTimeout(() => directNoPackets(g), NO_PACKET_MS);
    avOpen(url, g, settings.get('playBuffer'), started, (e) => {
      console.warn('[init7tv] Multicast-Start fehlgeschlagen', e);
      fail('error');
    });
  }

  function attachAvHls(plan, g) {
    const url = avHlsUrl(plan.url);
    if (session.starting) {
      session.starting.url = url;
      session.starting.via = 'hls';
    }
    prepareTimer = setTimeout(() => {
      if (g !== gen || attempt.prepared) return;
      if (settings.get('engine') === 'auto') session.tsFallback = true;
      fail('timeout');
    }, PREPARE_TIMEOUT.hls);
    avOpen(url, g, Math.max(2, settings.get('playBuffer')), started, (e) => {
      console.warn('[init7tv] HLS-Start fehlgeschlagen', e);
      // Automatic engine: AVPlay's HLS engine can't play this stream, use the segments directly.
      if (settings.get('engine') === 'auto' && !attempt.prepared) session.tsFallback = true;
      fail('error');
    });
  }

  // ---- Segment streamer (HLS channels with MPEG-2 video) ----

  function resolveUrl(line, base) {
    if (/^https?:\/\//i.test(line)) return line;
    if (line.charAt(0) === '/') return base.replace(/^(https?:\/\/[^/]+).*$/, '$1') + line;
    return base.replace(/[?#].*$/, '').replace(/[^/]*$/, '') + line;
  }

  function fetchSegments(url) {
    return util.getText(url, 6000).then((text) => {
      const out = [];
      text.split(/\r?\n/).forEach((raw) => {
        const line = raw.trim();
        if (line && line.charAt(0) !== '#') out.push(resolveUrl(line, url));
      });
      return out;
    });
  }

  function tsEnqueue(ts, urls, initial) {
    // Start with the newest three segments; later only what is new.
    const from = initial ? Math.max(0, urls.length - 3) : 0;
    for (let i = from; i < urls.length; i++) {
      if (!ts.seen[urls[i]]) {
        ts.seen[urls[i]] = true;
        ts.queue.push(urls[i]);
      }
    }
  }

  function tsNext(g, delay) {
    const ts = attempt && attempt.ts;
    if (!ts || g !== gen) return;
    clearTimeout(ts.next);
    ts.next = setTimeout(() => tsPlayNext(g), delay);
  }

  function tsPlayNext(g) {
    const ts = attempt.ts;
    if (g !== gen || ts.stopped) return;
    const url = ts.queue.shift();
    if (!url) {
      fetchSegments(ts.playlist).then(
        (urls) => {
          if (g !== gen) return;
          tsEnqueue(ts, urls, false);
          tsNext(g, ts.queue.length ? 50 : 800);
        },
        () => tsNext(g, 1000)
      );
      return;
    }
    ts.segStart = Date.now();
    attempt.lastProgress = Date.now();
    avOpen(
      url,
      g,
      1,
      () => {
        attempt.lastProgress = Date.now();
        if (!attempt.prepared) {
          started();
        } else {
          // Every segment is a new stream for AVPlay: carry the chosen tracks over.
          if (session.trackChosen) applyAudio(session.audioSel);
          applySubtitleState();
        }
        progressed(-1 - ts.count++);
      },
      () => tsNext(g, 600)
    );
  }

  function attachTs(plan, g) {
    const ts = { playlist: plan.url, queue: [], seen: {}, next: 0, poll: 0, count: 0, segStart: 0, stopped: false };
    attempt.ts = ts;
    if (session.starting) {
      session.starting.url = plan.url;
      session.starting.via = 'ts';
    }
    prepareTimer = setTimeout(() => {
      if (g === gen && !attempt.prepared) fail('timeout');
    }, PREPARE_TIMEOUT.hls);
    fetchSegments(plan.url).then(
      (urls) => {
        if (g !== gen) return;
        if (!urls.length) {
          fail('error');
          return;
        }
        tsEnqueue(ts, urls, true);
        tsPlayNext(g);
        ts.poll = setInterval(() => {
          if (g !== gen) return;
          fetchSegments(ts.playlist).then(
            (more) => {
              if (g === gen) tsEnqueue(ts, more, false);
            },
            () => {}
          );
        }, 3000);
      },
      () => {
        if (g === gen) fail('error');
      }
    );
  }

  // ---- HTML5 / hls.js (desktop preview, or engine "HTML5" in the settings) ----

  function attachHtml5(plan, g) {
    document.body.classList.add('using-html5');
    const url = util.proxied(plan.url);
    if (session.starting) {
      session.starting.url = url;
      session.starting.via = 'html5';
    }
    const ok = () => {
      if (g === gen && !attempt.prepared) started();
    };
    if (window.Hls && window.Hls.isSupported()) {
      hlsJs = new window.Hls({ enableWorker: true, lowLatencyMode: false, liveSyncDurationCount: 3 });
      hlsJs.loadSource(url);
      hlsJs.attachMedia(video);
      hlsJs.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (g === gen) video.play().catch(() => {});
      });
      hlsJs.on(window.Hls.Events.ERROR, (ev, data) => {
        if (g !== gen || !data || !data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hlsJs.recoverMediaError();
        else fail('error');
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
      video.play().catch(() => {});
    } else {
      onState('unplayable', { text: 'Dieser Player kann HLS nicht abspielen' });
      return;
    }
    video.onplaying = ok;
    video.ontimeupdate = () => {
      if (g === gen) progressed(video.currentTime);
    };
    video.onended = () => {
      if (g === gen) fail('ended');
    };
    video.onerror = () => {
      if (g === gen && !hlsJs) fail('error');
    };
  }

  // ---- Load, retry ----

  function load() {
    const s = session;
    if (!s) return;
    detach();
    const g = gen;
    const plan = selectPlan(s);
    s.plan = plan;
    attempt = createAttempt(plan);
    if (plan.engine === 'none') {
      onState('unplayable', { text: 'Multicast-Sender laufen nur auf dem TV' });
      return;
    }
    onState('loading');
    if (plan.engine === 'html5') {
      attachHtml5(plan, g);
      return;
    }
    if (plan.engine === 'ts') {
      attachTs(plan, g);
      return;
    }
    if (plan.transport === 'hls') {
      attachAvHls(plan, g);
      return;
    }
    relay.ensure().then(
      () => {
        if (g === gen) attachAvMulticast(plan, g);
      },
      (e) => {
        console.warn('[init7tv] ' + e.message);
        if (g === gen) fail('relay unavailable');
      }
    );
  }

  function retryContext(s) {
    return {
      transport: s.plan ? s.plan.transport : 'multicast',
      otherTransport: !!(channels.hlsUrl(s.ch) && hasAv),
      external: !relay.internal(),
    };
  }

  function fail(reason) {
    const s = session;
    if (!s || retryTimer) return;
    const delay = Math.min(1000 * Math.pow(2, s.failures), 15000);
    s.failures++;
    s.retries++;
    s.lastRetry = { reason: reason, time: Date.now() };
    console.warn('[init7tv] Wiedergabe ' + reason + ', neuer Versuch in ' + delay + ' ms');
    // The relay service may have stopped: check it again before the next multicast start.
    if (s.plan && s.plan.via === 'relay') relay.reset();
    // Empty the player for the whole delay.
    detach();
    const ctx = retryContext(s);
    ctx.retries = s.failures;
    ctx.reason = reason;
    ctx.noMulticast = s.noMulticast;
    onState('retry', ctx);
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      if (session !== s) return;
      logStart('retry');
      load();
    }, delay);
  }

  // Direct UDP has no relay to query: if nothing plays within NO_PACKET_MS, the box most likely isn't
  // receiving the group (not on the Init7 network, or IGMP not forwarding). Show the same hint; a real
  // start clears it (started() resets noMulticast), otherwise the prepare timeout fails and retries.
  function directNoPackets(g) {
    noPacketTimer = 0;
    const s = session;
    if (g !== gen || !s || attempt.prepared) return;
    s.noMulticast = true;
    const ctx = retryContext(s);
    ctx.noMulticast = true;
    onState('no-multicast', ctx);
  }

  function checkNoPackets(g) {
    noPacketTimer = 0;
    const s = session;
    const url = relay.statsUrl();
    if (g !== gen || !url || !s || attempt.prepared) return;
    util
      .getJson(url, 3000)
      .then((st) => {
        if (g !== gen || attempt.prepared) return;
        const feed = ((st && st.feeds) || []).filter((f) => f.channel === attempt.plan.stream)[0];
        if ((feed && feed.packets === 0) || (!feed && /^addMembership/.test((st && st.lastError) || ''))) {
          s.noMulticast = true;
          const ctx = retryContext(s);
          ctx.noMulticast = true;
          onState('no-multicast', ctx);
        }
      })
      .catch(() => {});
  }

  // Stall watchdog: a stream whose clock stops for STALL_MS is reloaded on the same transport.
  setInterval(() => {
    if (!session || !attempt || !attempt.prepared || retryTimer || document.hidden) return;
    if (hasAv && !attempt.ts && attempt.plan.engine !== 'html5') {
      try {
        progressed(av.getCurrentTime());
      } catch (e) {
        // not playing
      }
    }
    if (Date.now() - attempt.lastProgress > STALL_MS) fail('stalled');
  }, 3000);

  // ---- Tracks ----

  function parseExtra(s) {
    if (!s) return {};
    if (typeof s === 'object') return s;
    try {
      return JSON.parse(s);
    } catch (e) {
      return {};
    }
  }

  // Case-insensitive lookup in AVPlay's extra_info (the keys differ between firmware versions).
  function pick(o, names) {
    const keys = Object.keys(o);
    for (let i = 0; i < names.length; i++) {
      for (let k = 0; k < keys.length; k++) {
        if (keys[k].toLowerCase() === names[i].toLowerCase() && o[keys[k]] !== '' && o[keys[k]] != null) {
          return o[keys[k]];
        }
      }
    }
    return null;
  }

  function avTracks() {
    try {
      return av.getTotalTrackInfo() || [];
    } catch (e) {
      return [];
    }
  }

  function avCurrent(type) {
    try {
      const info = av.getCurrentStreamInfo() || [];
      for (let i = 0; i < info.length; i++) {
        if (info[i].type === type) return { index: Number(info[i].index), extra: parseExtra(info[i].extra_info) };
      }
    } catch (e) {
      // not playing
    }
    return null;
  }

  const isAd = (s, i) => {
    const info = s.pmt && s.pmt[i];
    if (info && info.purpose === 'description') return true;
    return /^(nar|qad)$/i.test((info && info.lang) || (s.audio[i] && s.audio[i].lang) || '');
  };

  // Reads the stream's audio and subtitle tracks after a start (AVPlay), then the PMT labels (multicast).
  function readTracks() {
    const s = session;
    if (!hasAv || attempt.plan.engine === 'html5') {
      onTracks();
      return;
    }
    const all = avTracks();
    s.audio = [];
    s.subs = [];
    all.forEach((t) => {
      const x = parseExtra(t.extra_info);
      if (t.type === 'AUDIO') {
        s.audio.push({
          index: Number(t.index),
          lang: String(pick(x, ['language', 'track_lang', 'lang']) || ''),
          codec: tracks.audioCodecName(pick(x, ['fourCC', 'codec'])),
          channels: Number(pick(x, ['channels'])) || 0,
          hz: Number(pick(x, ['sample_rate', 'samplerate'])) || 0,
          kbps: Math.round((Number(pick(x, ['bit_rate', 'bitrate'])) || 0) / 1000),
        });
      } else if (t.type === 'TEXT' || t.type === 'SUBTITLE') {
        s.subs.push({ index: Number(t.index), lang: String(pick(x, ['track_lang', 'language', 'lang']) || '') });
      }
    });
    const cur = avCurrent('AUDIO');
    const pos = cur ? s.audio.map((a) => a.index).indexOf(cur.index) : -1;
    if (!s.trackChosen) s.audioSel = Math.max(0, pos);
    else applyAudio(s.audioSel);
    applySubtitleState();
    const cached = attempt.plan.transport === 'multicast' && tracks.cachedPmtInfo(attempt.plan.stream);
    if (cached) usePmt(s, cached);
    else if (attempt.plan.transport === 'multicast' && relay.internal()) {
      const g = gen;
      tracks.fetchPmtInfo(attempt.plan.stream).then((info) => {
        if (g === gen && session === s && info) {
          usePmt(s, info);
          onTracks();
        }
      });
    }
    skipDescription(s);
    onTracks();
  }

  function usePmt(s, info) {
    s.videoCodec = (info.video && info.video.codec) || s.videoCodec;
    const langs = s.audio.map((a) => a.lang);
    s.pmt = info.audio && tracks.matchesPlayer(info.audio, langs) ? info.audio : null;
    skipDescription(s);
  }

  // Starts on the main track when the broadcaster's default (track 1) is audio description, e.g. UK "NAR".
  function skipDescription(s) {
    if (s.trackChosen || s.audio.length < 2 || s.audioSel !== 0 || !isAd(s, 0)) return;
    for (let i = 1; i < s.audio.length; i++) {
      if (!isAd(s, i) && !(s.pmt && s.pmt[i] && s.pmt[i].purpose)) {
        s.trackChosen = true;
        applyAudio(i);
        return;
      }
    }
  }

  function applyAudio(i) {
    const s = session;
    if (!s || !s.audio[i]) return false;
    try {
      av.setSelectTrack('AUDIO', s.audio[i].index);
      s.audioSel = i;
      return true;
    } catch (e) {
      console.warn('[init7tv] Tonspur nicht wählbar', e);
      return false;
    }
  }

  // Applies the session's desired subtitle state to the player. Called at start and re-asserted, because some
  // streams (SRG Full HD) enable a DVB subtitle track by themselves shortly after playback begins.
  function applySubtitleState() {
    const s = session;
    if (!s || !hasAv) return;
    try {
      if (s.subSel >= 0 && s.subs[s.subSel]) {
        av.setSelectTrack('TEXT', s.subs[s.subSel].index);
        av.setSilentSubtitle(false);
      } else if (s.subForceOn) {
        av.setSilentSubtitle(false);
      } else {
        av.setSilentSubtitle(true);
        hideSubtitle();
      }
    } catch (e) {
      console.warn('[init7tv] Untertitel-Status', e);
    }
  }

  function subtitleReassert() {
    const g = gen;
    applySubtitleState();
    [1200, 4000].forEach((ms) => {
      setTimeout(() => {
        if (g === gen) applySubtitleState();
      }, ms);
    });
  }

  // Chooses a subtitle track by index, or turns subtitles off with i < 0.
  function applySubtitle(i) {
    const s = session;
    if (!s) return false;
    s.subForceOn = false;
    s.subSel = i >= 0 && s.subs[i] ? i : -1;
    applySubtitleState();
    return true;
  }

  // On/off when the player lists no selectable track (then AVPlay shows/hides its own DVB subtitles).
  function setSubtitleVisible(on) {
    const s = session;
    if (!s) return;
    s.subSel = -1;
    s.subForceOn = !!on;
    applySubtitleState();
  }

  const labelOf = (i) => {
    const a = session.audio[i];
    return tracks.trackLabel(a, session.pmt && session.pmt[i]);
  };

  function audioInfo() {
    if (!session || !session.audio.length) return null;
    const i = Math.min(session.audioSel, session.audio.length - 1);
    return { index: i + 1, total: session.audio.length, label: labelOf(i) };
  }

  function selectAudio(i) {
    const s = session;
    if (!s || i < 0 || i >= s.audio.length || i === s.audioSel) return false;
    s.trackChosen = true;
    const ok = applyAudio(i);
    onTracks();
    return ok;
  }

  function subtitleTracks() {
    if (!session) return [];
    return session.subs.map((t, i) => ({ index: i, current: i === session.subSel, name: util.langName(t.lang) }));
  }

  // ---- Stream info ----

  const VIDEO_FOURCC = { H264: 'H.264', AVC1: 'H.264', HEVC: 'HEVC', H265: 'HEVC', HVC1: 'HEVC', MPG2: 'MPEG-2', MPEG2: 'MPEG-2', MPG1: 'MPEG-1' };

  function videoInfo() {
    if (!session || !attempt || !attempt.prepared) return null;
    if (!hasAv || attempt.plan.engine === 'html5') {
      return { width: video.videoWidth || 0, height: video.videoHeight || 0, codec: null, fps: 0 };
    }
    const v = avCurrent('VIDEO');
    if (!v) return null;
    const x = v.extra;
    const fourCC = String(pick(x, ['fourCC', 'codec']) || '').toUpperCase();
    return {
      width: Number(pick(x, ['Width', 'width'])) || 0,
      height: Number(pick(x, ['Height', 'height'])) || 0,
      codec: VIDEO_FOURCC[fourCC] || (fourCC ? fourCC : null),
      fps: Number(pick(x, ['framerate', 'frame_rate', 'fps'])) || 0,
      kbps: Math.round((Number(pick(x, ['Bit_rate', 'bitrate'])) || 0) / 1000),
    };
  }

  function streamInfo() {
    if (!session) return null;
    const s = session;
    const last = startLog[startLog.length - 1];
    const same = last && last.channel === s.ch.id ? last : null;
    const v = videoInfo();
    const a = audioInfo();
    const cur = a && s.audio[a.index - 1];
    const audioParts = [];
    if (a) audioParts.push(tracks.labelText(a.label));
    if (a && a.label.codec) audioParts.push(a.label.codec);
    if (cur && cur.channels) audioParts.push(cur.channels + ' Kanäle');
    if (cur && cur.hz) audioParts.push(cur.hz / 1000 + ' kHz');
    if (cur && cur.kbps) audioParts.push(cur.kbps + ' kbit/s');
    const plan = s.plan || {};
    return {
      via: plan.engine === 'ts' ? 'ts' : plan.engine === 'html5' ? 'html5' : plan.transport === 'hls' ? 'hls' : plan.via,
      stream: plan.transport === 'hls' ? plan.url : plan.stream,
      fhd: channels.isFhd(s.ch),
      width: v ? v.width : 0,
      height: v ? v.height : 0,
      fps: v ? v.fps : 0,
      videoKbps: v ? v.kbps : 0,
      // The PMT's codec where the relay read it (multicast), otherwise what the player reports.
      videoCodec: s.videoCodec || (v && v.codec) || null,
      audio: audioParts.join(' · ') || null,
      runningMs: same ? same.runningMs : null,
      retries: s.retries,
      lastRetry: s.lastRetry,
    };
  }

  // ---- Public API ----

  function play(ch, kind) {
    const tune = !session || session.ch !== ch;
    clearTimeout(retryTimer);
    retryTimer = 0;
    if (tune) {
      session = createSession(ch);
    } else {
      session.failures = 0;
      session.noMulticast = false;
    }
    logStart(kind || (tune ? 'tune' : 'reload'));
    load();
  }

  TV.player = {
    play,
    current: () => (session ? session.ch : null),
    // A reloaded lineup has a new object for the playing channel, with the same streams.
    adopt(ch) {
      if (session && ch && session.ch.id === ch.id) session.ch = ch;
    },
    stop() {
      clearTimeout(retryTimer);
      retryTimer = 0;
      session = null;
      detach();
    },
    suspend() {
      clearTimeout(retryTimer);
      retryTimer = 0;
      detach();
    },
    resume() {
      if (session) play(session.ch, 'resume');
    },
    reload() {
      if (session) play(session.ch, 'reload');
    },
    delivery,
    // Stores the delivery preference and reloads the channel when it changes its stream.
    setDelivery(v) {
      settings.set('delivery', v === 'hls' ? 'hls' : 'multicast');
      if (session) {
        Object.assign(session, { pmt: null, videoCodec: null, retries: 0, lastRetry: null, tsFallback: false });
        play(session.ch, 'mode');
      }
    },
    // Full HD, source or engine changed: play the current channel again with the new settings.
    restart(kind) {
      if (!session) return;
      Object.assign(session, { pmt: null, videoCodec: null, retries: 0, lastRetry: null, tsFallback: false });
      play(session.ch, kind || 'settings');
    },
    // 'full' or 'pip' (guide): where the picture is shown.
    setLayout(mode) {
      rect = mode === 'pip' ? PIP : FULL;
      document.body.classList.toggle('guide-open', mode === 'pip');
      applyRect();
    },
    startLog,
    set onState(fn) {
      onState = fn;
    },
    set onTracks(fn) {
      onTracks = fn;
    },
    audioInfo,
    audioTracks: () =>
      session ? session.audio.map((_, i) => ({ index: i, current: i === session.audioSel, label: labelOf(i) })) : [],
    selectAudio,
    cycleAudio() {
      if (!session || session.audio.length < 2) return null;
      selectAudio((session.audioSel + 1) % session.audio.length);
      const a = audioInfo();
      return { index: a.index, total: a.total, text: tracks.labelText(a.label) };
    },
    subtitleTracks,
    subtitleInfo: () => {
      if (!session || !session.subs.length) return null;
      const t = session.subs[session.subSel];
      return { total: session.subs.length, name: t ? util.langName(t.lang) : 'Aus' };
    },
    // Whether subtitle control makes sense now: a channel is playing in AVPlay (not the HTML5 preview).
    subtitlesAvailable: () => !!(session && hasAv && session.plan && session.plan.engine !== 'html5'),
    subtitlesOn: () => !!(session && (session.subSel >= 0 || session.subForceOn)),
    selectSubtitle(i) {
      const ok = applySubtitle(i);
      onTracks();
      return ok;
    },
    // Simple on/off, used when no selectable track is listed (e.g. SRG Full HD DVB subtitles).
    setSubtitles(on) {
      if (!session) return;
      if (on && session.subs.length) applySubtitle(0);
      else if (on) setSubtitleVisible(true);
      else applySubtitle(-1);
      onTracks();
    },
    streamInfo,
    // Height of the playing picture, for the banner's FHD/HD/SD badge.
    videoHeight: () => {
      const v = videoInfo();
      return v ? v.height : 0;
    },
    hasAvPlay: () => hasAv,
  };
})((window.TV = window.TV || {}));
