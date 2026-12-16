// Options menu (▶) for the channel that plays: audio and subtitles, favourite, previous channel, details,
// guide, reload and stream info. The app's settings have their own page (settings-view.js), opened from the
// last entry.
(function (TV) {
  'use strict';

  const util = TV.util;
  const K = util.KEY;
  const esc = util.esc;
  const player = TV.player;
  const tracks = TV.tracks;
  const root = document.getElementById('menu');

  const VIA_LABELS = {
    relay: 'Multicast (TV-intern)',
    udpxy: 'Multicast (udpxy)',
    direct: 'Multicast (direkt UDP)',
    hls: 'HLS (AVPlay)',
    ts: 'HLS (Segmente)',
    html5: 'HLS (HTML5)',
  };

  const RETRY_REASONS = {
    error: 'Wiedergabefehler',
    ended: 'Stream beendet',
    stalled: 'Bild stand still',
    timeout: 'Start dauerte zu lange',
    'relay unavailable': 'Relay-Dienst läuft nicht',
  };

  // "3 · zuletzt: Bild stand still, vor 2 Min." (shown only after a retry).
  function retrySummary(info) {
    const s = Math.max(0, Math.round((Date.now() - info.lastRetry.time) / 1000));
    const ago = s < 60 ? `vor ${s} s` : s < 3600 ? `vor ${Math.round(s / 60)} Min.` : `vor ${Math.round(s / 3600)} h`;
    const reason = RETRY_REASONS[info.lastRetry.reason] || info.lastRetry.reason;
    return `${info.retries} · zuletzt: ${reason}, ${ago}`;
  }

  let mode = 'main'; // 'main' | 'audio' | 'subs' | 'info'
  let items = [];
  let focus = 0;
  let mainFocus = 0;
  let timer = 0;
  let infoTimer = 0;

  function mainItems() {
    const ch = player.current();
    const a = player.audioInfo();
    const sub = player.subtitleInfo();
    const fav = ch && TV.channels.isFav(ch.id);
    const prev = TV.actions.previousChannel();
    const list = [
      {
        html: `Ton: ${a ? esc(tracks.labelText(a.label)) : '–'}${
          a && a.total > 1 ? ` <span class="m-sub">(${a.index}/${a.total})</span>` : ''
        } <span class="m-more">›</span>`,
        act() {
          if (!a || a.total < 2) {
            TV.actions.toast('Keine weiteren Tonspuren');
            return;
          }
          setMode('audio');
        },
      },
    ];
    if (sub) {
      // The stream lists selectable subtitle tracks: offer the list (Aus + each language).
      list.push({
        html: `Untertitel: ${esc(sub.name)} <span class="m-more">›</span>`,
        act: () => setMode('subs'),
      });
    } else if (player.subtitlesAvailable()) {
      // No selectable track, but the player may still render DVB subtitles (SRG Full HD): plain on/off.
      const on = player.subtitlesOn();
      list.push({
        html: `Untertitel: ${on ? 'Ein' : 'Aus'}`,
        act() {
          player.setSubtitles(!on);
          TV.actions.toast(on ? 'Untertitel aus' : 'Untertitel ein');
        },
      });
    }
    list.push({
      html: fav ? '★ Aus Favoriten entfernen' : '☆ Zu Favoriten hinzufügen',
      act() {
        if (ch) TV.channels.toggleFav(ch.id);
      },
    });
    if (prev && (!ch || prev.id !== ch.id)) {
      list.push({
        html: `Vorheriger Sender: <span class="m-sub">${prev.num} ·</span> ${esc(prev.name)}`,
        close: true,
        act: () => TV.actions.tunePrevious(),
      });
    }
    list.push(
      { html: 'Sendungsdetails', close: true, act: () => TV.banner.show(ch, { expanded: true }) },
      { html: 'TV-Guide', close: true, act: () => TV.actions.openGuide() },
      {
        html: 'Stream neu laden',
        close: true,
        act() {
          player.reload();
          TV.actions.toast('Stream wird neu geladen …');
        },
      },
      { html: 'Stream-Info <span class="m-more">›</span>', act: () => setMode('info') },
      { sep: true },
      { html: 'Einstellungen <span class="m-more">›</span>', close: true, act: () => TV.actions.openSettings() }
    );
    return list;
  }

  function audioItems() {
    return player.audioTracks().map((t) => ({
      html: `<span class="m-check">${t.current ? '✓' : ''}</span>
        <span class="m-name">${esc(t.label.name)}</span>
        ${t.label.purpose ? `<span class="m-purpose">${esc(t.label.purpose)}</span>` : ''}
        <span class="m-codec">${esc(t.label.codec)}</span>`,
      close: true,
      act() {
        if (t.current) return;
        player.selectAudio(t.index);
        TV.actions.toast('Ton: ' + tracks.labelText(t.label));
      },
    }));
  }

  function subtitleItems() {
    const subs = player.subtitleTracks();
    const off = !subs.some((t) => t.current);
    return [
      {
        html: `<span class="m-check">${off ? '✓' : ''}</span><span class="m-name">Aus</span>`,
        close: true,
        act() {
          player.selectSubtitle(-1);
          TV.actions.toast('Untertitel aus');
        },
      },
    ].concat(
      subs.map((t) => ({
        html: `<span class="m-check">${t.current ? '✓' : ''}</span><span class="m-name">${esc(t.name)}</span>`,
        close: true,
        act() {
          if (t.current) return;
          TV.actions.toast(player.selectSubtitle(t.index) ? 'Untertitel: ' + t.name : 'Untertitel nicht verfügbar');
        },
      }))
    );
  }

  function infoRows() {
    const info = player.streamInfo();
    if (!info) return [['Status', 'Kein Stream aktiv']];
    const size = info.width && info.height ? `${info.width}×${info.height}` + (info.fps ? ` · ${info.fps} fps` : '') : '';
    const videoVal = [size, info.videoCodec, info.videoKbps ? info.videoKbps + ' kbit/s' : '']
      .filter(Boolean)
      .join(' · ');
    const rows = [
      ['Empfang', (VIA_LABELS[info.via] || info.via || '–') + (info.fhd ? ' · Full HD' : '')],
      ['Video', videoVal || '–'],
      ['Ton', info.audio || '–'],
      ['Letzter Start', info.runningMs !== null ? `${(info.runningMs / 1000).toFixed(2)} s` : '–'],
    ];
    if (info.retries && info.lastRetry) rows.push(['Neue Versuche', retrySummary(info)]);
    rows.push(['Stream', info.stream || '–'], ['App', 'v' + TV.version]);
    return rows;
  }

  function buildItems(m) {
    if (m === 'audio') return audioItems();
    if (m === 'subs') return subtitleItems();
    if (m === 'info') return [];
    return mainItems();
  }

  const selectable = (i) => items[i] && !items[i].sep;

  function step(dir) {
    if (!items.length) return;
    let i = focus;
    for (let n = 0; n < items.length; n++) {
      i = (i + dir + items.length) % items.length;
      if (selectable(i)) break;
    }
    focus = i;
    render();
  }

  function setMode(m, keepMainFocus) {
    if (mode === 'main' && m !== 'main') mainFocus = focus;
    mode = m;
    clearInterval(infoTimer);
    if (m === 'info') infoTimer = setInterval(() => visible() && mode === 'info' && render(), 2000);
    items = buildItems(m);
    if (m === 'audio') focus = Math.max(0, player.audioTracks().map((t) => t.current).indexOf(true));
    else if (m === 'subs') focus = Math.max(0, player.subtitleTracks().map((t) => t.current).indexOf(true) + 1);
    else if (m === 'main' && keepMainFocus) focus = Math.min(mainFocus, Math.max(0, items.length - 1));
    else focus = 0;
    render();
  }

  function render() {
    items = buildItems(mode);
    if (items.length) focus = Math.min(focus, items.length - 1);
    const ch = player.current();
    const heads = {
      audio: 'Tonspur',
      subs: 'Untertitel',
      info: ch ? `Stream-Info · ${esc(ch.name)}` : 'Stream-Info',
      main: ch ? `${ch.num} · ${esc(ch.name)}` : 'Optionen',
    };
    root.classList.toggle('audio', mode === 'audio' || mode === 'subs');
    root.classList.toggle('info', mode === 'info');
    const body =
      mode === 'info'
        ? infoRows()
            .map(
              (r) =>
                `<div class="m-info-row"><span class="m-info-k">${esc(r[0])}</span><span class="m-info-v">${esc(
                  r[1]
                )}</span></div>`
            )
            .join('')
        : items
            .map((it, i) =>
              it.sep ? '<div class="m-sep"></div>' : `<div class="m-item${i === focus ? ' focus' : ''}" data-i="${i}">${it.html}</div>`
            )
            .join('');
    root.innerHTML = `
      <div class="m-head">${heads[mode]}</div>
      ${body}
      <div class="hints">
        ${mode === 'info' ? '' : '<span><i class="key">OK</i>Auswählen</span>'}
        <span><i class="key">BACK</i>${mode === 'main' ? 'Schliessen' : 'Zurück'}</span>
      </div>`;
  }

  function hide() {
    clearTimeout(timer);
    clearInterval(infoTimer);
    root.classList.add('hidden');
  }

  function armTimer() {
    clearTimeout(timer);
    timer = setTimeout(hide, mode === 'info' ? 60000 : 15000);
  }

  function activate(i) {
    const it = items[i];
    if (!it || it.sep) return;
    if (it.close) hide();
    it.act();
    if (!it.close && visible()) {
      render();
      TV.banner.refresh();
    }
  }

  root.addEventListener('mousemove', (e) => {
    const el = e.target.closest && e.target.closest('.m-item');
    if (el && Number(el.getAttribute('data-i')) !== focus) {
      focus = Number(el.getAttribute('data-i'));
      render();
    }
    armTimer();
  });
  root.addEventListener('click', (e) => {
    const el = e.target.closest && e.target.closest('.m-item');
    if (el) activate(Number(el.getAttribute('data-i')));
  });

  const visible = () => !root.classList.contains('hidden');

  TV.menu = {
    visible,
    show(startMode) {
      TV.banner.hide();
      mainFocus = 0;
      root.classList.remove('hidden');
      setMode(startMode || 'main');
      armTimer();
    },
    hide,
    refresh() {
      if (visible()) render();
    },
    onKey(k) {
      armTimer();
      switch (k) {
        case K.UP:
          step(-1);
          break;
        case K.DOWN:
          step(1);
          break;
        case K.OK:
        case K.RIGHT:
          if (items.length) activate(focus);
          break;
        case K.LEFT:
        case K.BACK:
          if (mode !== 'main') setMode('main', true);
          else hide();
          break;
        default:
          return false;
      }
      return true;
    },
  };
})((window.TV = window.TV || {}));
