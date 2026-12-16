// Einstellungen: the app's settings on a page of their own (opened from the last entry of the ▶ menu).
// Every change applies at once; the playing channel restarts when it affects its stream.
(function (TV) {
  'use strict';

  const util = TV.util;
  const K = util.KEY;
  const esc = util.esc;
  const settings = TV.settings;
  const root = document.getElementById('settings');

  const DELIVERY = [
    { v: 'multicast', label: 'Multicast (alle Sender)' },
    { v: 'hls', label: 'HLS, wo verfügbar' },
  ];
  const ONOFF = [
    { v: true, label: 'Ein' },
    { v: false, label: 'Aus' },
  ];
  const SOURCE = [
    { v: 'tv', label: 'Im TV (eingebaut)' },
    { v: 'udpxy', label: 'Externer udpxy' },
    { v: 'direct', label: 'Direkt (UDP)' },
  ];
  const ENGINE = [
    { v: 'auto', label: 'Automatisch' },
    { v: 'avplay', label: 'AVPlay HLS' },
    { v: 'ts', label: 'AVPlay Segmente' },
    { v: 'html5', label: 'HTML5 (hls.js)' },
  ];

  const BUFFER = [1, 2, 3, 4, 5].map((n) => ({ v: n, label: n + ' s' }));

  const NOTES = {
    multicast:
      'Alle 242 Sender über Multicast: näher am Live-Signal und mit allen Tonspur-Bezeichnungen. Braucht IGMP im Heimnetz.',
    hls: 'Die 102 HLS-Sender über das Internet (schnellerer Senderwechsel), die übrigen 140 über Multicast.',
    fhd: 'SRF 1, SRF zwei, SRF info, RTS 1, RTS 2, RSI LA 1 und RSI LA 2 in 1080p (HEVC, ca. 27 Mbit/s) statt 720p.',
    tv: 'Der Relay-Dienst der App empfängt Multicast direkt im TV. Kein weiteres Gerät nötig.',
    udpxy: 'Ein udpxy-Server im Heimnetz empfängt Multicast und liefert ihn per HTTP an den TV.',
    direct:
      'Das Gerät spielt die UDP-Multicast-Adresse selbst ab, ohne Relay. Nur wenn das Gerät direkt am ' +
      'Init7-Netz hängt und UDP kann (z. B. SSSP-Signage) – normale TVs können das nicht.',
    host: 'Adresse des udpxy-Servers, z. B. 192.168.1.10:4022. OK zum Bearbeiten.',
    engine:
      'Nur für HLS-Empfang. Automatisch: HD-Sender über AVPlay HLS, SD-Sender (MPEG-2) Segment für Segment. Zur Fehlersuche.',
    buffer:
      'Wie viel der Player vor dem Abspielen puffert. Höher = ruhigerer Ton über Relay/udpxy, aber etwas trägerer ' +
      'Senderwechsel. Bei Ton-Stockern erhöhen. Standard: 2 s.',
    access:
      'Prüft beim Start, ob der Anschluss für Init7 TV7 freigeschaltet ist. Auf „Aus“, wenn der Stream über einen ' +
      'Relay/udpxy aus einem getrennten Netz kommt.',
    apiproxy:
      'Nur wenn der Player Init7 nicht direkt erreicht: Proxy für Senderliste, Programmführer, Full-HD-Liste und ' +
      'Logos, z. B. http://10.0.0.5:8088. Leer = direkt. OK zum Bearbeiten.',
    reload: 'Lädt die Senderliste und die Full-HD-Liste neu von Init7.',
    favs: 'Entfernt alle Favoriten.',
  };

  let items = [];
  let focus = 0;
  let confirmFavs = false;
  let editing = false;
  let editItem = null; // the text-input item currently being edited
  let relayState = null; // true / false / null (unknown)
  let access = null; // { ip, allowed } from main.js

  const labelOf = (opts, v) => (opts.filter((o) => o.v === v)[0] || opts[0]).label;

  function cycle(opts, v, dir) {
    const i = opts.map((o) => o.v).indexOf(v);
    return opts[(Math.max(0, i) + dir + opts.length) % opts.length].v;
  }

  function choice(label, key, opts, note, apply) {
    return {
      label: label,
      value: () => labelOf(opts, settings.get(key)),
      note: () => (typeof note === 'function' ? note() : note),
      change(dir) {
        const v = cycle(opts, settings.get(key), dir);
        apply(v);
      },
    };
  }

  // A free-text setting (opens the on-screen keyboard). onSave(rawValue) validates and stores it.
  function textInput(label, key, note, onSave) {
    const it = {
      label: label,
      input: true,
      key: key,
      onSave: onSave,
      value: () => settings.get(key) || '—',
      note: () => (typeof note === 'function' ? note() : note),
      change() {
        startEdit(it);
      },
    };
    return it;
  }

  function buildItems() {
    const list = [
      choice(
        'Empfang',
        'delivery',
        DELIVERY,
        () => NOTES[settings.get('delivery')],
        (v) => {
          TV.player.setDelivery(v);
          TV.actions.toast(v === 'hls' ? 'HLS, wo verfügbar' : 'Multicast für alle Sender');
        }
      ),
      choice('Full HD (SRF, RTS, RSI)', 'fhd', ONOFF, NOTES.fhd, (v) => {
        settings.set('fhd', v);
        const cur = TV.player.current();
        if (cur && (cur.fhdStream || cur.fhdHls)) TV.player.restart('fhd');
        TV.banner.refresh();
        TV.actions.toast(v ? 'Full HD ein' : 'Full HD aus (720p)');
      }),
      choice(
        'Multicast-Quelle',
        'source',
        SOURCE,
        () => NOTES[settings.get('source')],
        (v) => {
          settings.set('source', v);
          TV.relay.reset();
          relayState = null;
          if (v === 'tv') TV.relay.start();
          if (TV.player.current()) TV.player.restart('source');
          checkRelay();
        }
      ),
    ];
    if (settings.get('source') === 'udpxy') {
      list.push(
        textInput('udpxy-Adresse', 'udpxyHost', NOTES.host, (raw) => {
          const host = raw
            .trim()
            .replace(/^https?:\/\//i, '')
            .replace(/\/+$/, '');
          if (host === settings.get('udpxyHost')) return;
          if (/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) {
            settings.set('udpxyHost', host);
            TV.relay.reset();
            if (TV.player.current()) TV.player.restart('source');
            checkRelay();
            TV.actions.toast('udpxy: ' + host);
          } else {
            TV.actions.toast('Ungültige Adresse');
          }
        })
      );
    }
    list.push(
      choice('Wiedergabepuffer (Erweitert)', 'playBuffer', BUFFER, NOTES.buffer, (v) => {
        settings.set('playBuffer', v);
        TV.actions.toast('Puffer: ' + v + ' s');
        if (TV.player.current()) TV.player.restart('buffer');
      }),
      choice('HLS-Player (Erweitert)', 'engine', ENGINE, NOTES.engine, (v) => {
        settings.set('engine', v);
        const info = TV.player.streamInfo();
        if (info && info.via !== 'relay' && info.via !== 'udpxy') TV.player.restart('engine');
      }),
      // "Ein" means the gate is active (ignoreAccessCheck = false), "Aus" means skip it.
      choice(
        'Init7-Freigabe prüfen (Erweitert)',
        'ignoreAccessCheck',
        [{ v: false, label: 'Ein' }, { v: true, label: 'Aus' }],
        NOTES.access,
        (v) => {
          settings.set('ignoreAccessCheck', v);
          TV.actions.accessCheckChanged();
          TV.actions.toast(v ? 'Zugriffsprüfung aus' : 'Zugriffsprüfung ein');
        }
      ),
      textInput('API-Proxy (Erweitert)', 'apiProxy', NOTES.apiproxy, (raw) => {
        const url = raw.trim().replace(/\/+$/, '');
        if (url === settings.get('apiProxy')) return;
        if (url === '' || /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(url)) {
          settings.set('apiProxy', url);
          TV.actions.apiProxyChanged();
          TV.actions.toast(url ? 'API-Proxy: ' + url : 'API-Proxy aus');
        } else {
          TV.actions.toast('Ungültige Adresse (http://IP:Port)');
        }
      }),
      { sep: true },
      {
        label: 'Senderliste neu laden',
        action: true,
        value: () => '',
        note: () => NOTES.reload,
        change() {
          TV.actions.reloadLineup();
        },
      },
      {
        label: confirmFavs ? 'Nochmals OK zum Löschen' : 'Favoriten löschen',
        action: true,
        value: () => {
          const n = TV.channels.favourites().length;
          return n === 1 ? '1 Sender' : n + ' Sender';
        },
        note: () => NOTES.favs,
        change() {
          if (!confirmFavs) {
            confirmFavs = true;
            return;
          }
          confirmFavs = false;
          TV.channels.clearFavourites();
          TV.actions.toast('Alle Favoriten entfernt');
        },
      }
    );
    return list;
  }

  function infoRows() {
    const src = settings.get('source');
    const relayText =
      relayState === null ? 'wird geprüft …' : relayState ? 'erreichbar' : 'nicht erreichbar';
    const rows = [['Version', 'v' + TV.version]];
    if (src === 'direct') rows.push(['Quelle', 'Direkt (UDP)']);
    else rows.push([src === 'udpxy' ? 'udpxy' : 'Relay-Dienst', relayText]);
    if (access) rows.push(['Anschluss', (access.allowed ? 'Init7 · ' : 'nicht freigeschaltet · ') + access.ip]);
    return rows;
  }

  function checkRelay() {
    TV.relay.check().then((ok) => {
      relayState = ok;
      // Not while the address is being typed: a new field would lose the input.
      if (visible() && !editing) render();
    });
  }

  function render() {
    items = buildItems();
    focus = Math.min(focus, items.length - 1);
    if (items[focus] && items[focus].sep) focus++;
    const body = items
      .map((it, i) => {
        if (it.sep) return '<div class="m-sep"></div>';
        const f = i === focus;
        let value = esc(it.value());
        if (it.input && f && editing) {
          value = `<input class="s-input" type="text" value="${esc(settings.get(it.key))}">`;
        } else if (f && !it.action && !it.input) {
          value = `<span class="arrow">‹</span>${value}<span class="arrow">›</span>`;
        }
        return `<div class="m-item${f ? ' focus' : ''}" data-i="${i}"><span class="s-label">${esc(
          it.label
        )}</span><span class="s-value">${value}</span></div>${f && it.note() ? `<div class="s-note">${esc(it.note())}</div>` : ''}`;
      })
      .join('');
    const info = infoRows()
      .map(
        (r) =>
          `<div class="m-info-row"><span class="m-info-k">${esc(r[0])}</span><span class="m-info-v">${esc(r[1])}</span></div>`
      )
      .join('');
    root.innerHTML = `
      <div class="m-head">Einstellungen</div>
      ${body}
      <div class="m-sep"></div>
      ${info}
      <div class="hints">
        ${
          editing
            ? '<span><i class="key">OK</i>Speichern</span><span><i class="key">BACK</i>Abbrechen</span>'
            : '<span><i class="key">◀▶</i>Ändern</span><span><i class="key">OK</i>Auswählen</span><span><i class="key">BACK</i>Schliessen</span>'
        }
      </div>`;
    if (editing) {
      const input = root.querySelector('.s-input');
      if (input) {
        input.focus();
        try {
          input.setSelectionRange(input.value.length, input.value.length);
        } catch (e) {
          // not supported
        }
      }
    }
  }

  function startEdit(item) {
    editing = true;
    editItem = item;
    render();
  }

  function finishEdit(save) {
    if (!editing) return;
    const item = editItem;
    editing = false;
    editItem = null;
    const input = root.querySelector('.s-input');
    if (save && input && item && item.onSave) item.onSave(input.value);
    if (input) input.blur();
    render();
  }

  // The on-screen keyboard can also close without OK/Done (the field loses the focus): keep what was typed.
  root.addEventListener(
    'blur',
    (e) => {
      if (editing && e.target && e.target.classList && e.target.classList.contains('s-input')) {
        setTimeout(() => finishEdit(true), 0);
      }
    },
    true
  );

  function step(dir) {
    let i = focus;
    for (let n = 0; n < items.length; n++) {
      i = (i + dir + items.length) % items.length;
      if (!items[i].sep) break;
    }
    focus = i;
    confirmFavs = false;
    render();
  }

  function hide() {
    if (editing) finishEdit(false);
    confirmFavs = false;
    root.classList.add('hidden');
  }

  root.addEventListener('click', (e) => {
    if (editing) return;
    const el = e.target.closest && e.target.closest('.m-item');
    if (!el) return;
    focus = Number(el.getAttribute('data-i'));
    const it = items[focus];
    if (it) it.change(1);
    render();
  });

  const visible = () => !root.classList.contains('hidden');

  TV.settingsView = {
    visible,
    show() {
      TV.banner.hide();
      TV.menu.hide();
      focus = 0;
      editing = false;
      confirmFavs = false;
      root.classList.remove('hidden');
      relayState = null;
      render();
      checkRelay();
    },
    hide,
    refresh() {
      if (visible() && !editing) render();
    },
    setAccess(a) {
      access = a;
      if (visible() && !editing) render();
    },
    editing: () => editing,
    // Keys while the address field has the focus: only OK/Done and BACK/Cancel are taken, the rest types.
    onEditKey(k) {
      if (k === K.OK || k === 65376) {
        finishEdit(true);
        return true;
      }
      if (k === K.BACK || k === 65385) {
        finishEdit(false);
        return true;
      }
      return false;
    },
    onKey(k) {
      const it = items[focus];
      switch (k) {
        case K.UP:
          step(-1);
          break;
        case K.DOWN:
          step(1);
          break;
        case K.LEFT:
        case K.RIGHT:
          if (it && !it.action && !it.input) {
            it.change(k === K.RIGHT ? 1 : -1);
            render();
          }
          break;
        case K.OK:
          if (it) {
            it.change(1);
            if (!editing) render();
          }
          break;
        case K.BACK:
          hide();
          break;
        default:
          return false;
      }
      return true;
    },
  };
})((window.TV = window.TV || {}));
