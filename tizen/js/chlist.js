// Channel list with filter tabs: all, favourites, language groups (M3U group-title) and the rest of the world.
(function (TV) {
  'use strict';

  const util = TV.util;
  const K = util.KEY;
  const esc = util.esc;
  const channels = TV.channels;
  const root = document.getElementById('chlist');
  const ROW_H = 92;
  const PAGE = 7;
  const BUFFER = 3;
  const TABS = channels.CHANNEL_TABS;

  let tab = 'all';
  let items = [];
  let focus = 0;
  let focusedEl = null;
  const rendered = {}; // index -> row element (only the visible window + buffer)

  root.innerHTML = `
    <div class="cl-head">
      <div class="cl-tabs">
        ${TABS.map((t) => `<span class="cl-tab" data-tab="${t.key}">${t.label}</span>`).join('')}
      </div>
      <span class="cl-pos"></span>
    </div>
    <div class="cl-view"><div class="cl-items"></div></div>
    <div class="hints">
      <span><i class="key">OK</i>Ansehen</span>
      <span><i class="key">OK halten</i>★</span>
      <span><i class="key">CH ∧∨</i>Seite</span>
      <span><i class="key">◀▶</i>Filter</span>
      <span><i class="key">BACK</i>Schliessen</span>
    </div>`;
  const view = root.querySelector('.cl-view');
  const list = root.querySelector('.cl-items');
  const posEl = root.querySelector('.cl-pos');

  // Keeps `idx` centred in the viewport and renders only [start, end).
  function visibleWindow(total, idx, visibleRows) {
    if (total <= 0) return { top: 0, start: 0, end: 0 };
    const rows = Math.max(1, visibleRows);
    const maxTop = Math.max(0, total - rows);
    const top = Math.max(0, Math.min(maxTop, idx - Math.floor(rows / 2)));
    return { top: top, start: Math.max(0, top - BUFFER), end: Math.min(total, top + rows + BUFFER) };
  }

  function updatePos() {
    posEl.textContent = items.length ? `${focus + 1} / ${items.length}` : '';
  }

  function makeRow(i) {
    const c = items[i];
    const current = TV.player.current();
    const now = TV.epg.nowNext(c.id).now;
    const el = document.createElement('div');
    el.className = 'cl-row' + (i === focus ? ' focus' : '') + (current && current.id === c.id ? ' playing' : '');
    el.setAttribute('data-i', String(i));
    el.style.top = i * ROW_H + 'px';
    el.innerHTML = `
      <span class="cl-num">${c.num}</span>
      ${util.logoHtml(c)}
      <span class="cl-text">
        <span class="cl-name">${esc(c.name)}${channels.isFav(c.id) ? ' <span class="fav">★</span>' : ''}</span>
        <span class="cl-now">${now ? esc(now.title) : '&nbsp;'}</span>
        ${now ? `<span class="progress"><span style="width:${util.progress(now).toFixed(1)}%"></span></span>` : ''}
      </span>`;
    return el;
  }

  function syncWindow() {
    const visibleRows = Math.max(1, Math.floor((view.clientHeight || PAGE * ROW_H) / ROW_H));
    const w = visibleWindow(items.length, focus, visibleRows);
    Object.keys(rendered).forEach((k) => {
      const idx = Number(k);
      if (idx < w.start || idx >= w.end) {
        list.removeChild(rendered[k]);
        delete rendered[k];
      }
    });
    for (let i = w.start; i < w.end; i++) {
      if (!rendered[i]) {
        rendered[i] = makeRow(i);
        list.appendChild(rendered[i]);
      }
    }
    if (focusedEl && Number(focusedEl.getAttribute('data-i')) !== focus) focusedEl.classList.remove('focus');
    focusedEl = rendered[focus] || null;
    if (focusedEl) focusedEl.classList.add('focus');
    list.style.transform = 'translateY(' + -w.top * ROW_H + 'px)';
    updatePos();
  }

  function render() {
    const tabEls = root.querySelectorAll('.cl-tab');
    for (let i = 0; i < tabEls.length; i++) {
      tabEls[i].classList.toggle('active', tabEls[i].getAttribute('data-tab') === tab);
    }
    Object.keys(rendered).forEach((k) => delete rendered[k]);
    focusedEl = null;
    if (!items.length) {
      list.innerHTML =
        '<div class="cl-empty">' +
        (tab === 'fav'
          ? 'Noch keine Favoriten.<br>OK auf einem Sender gedrückt halten, um ihn hinzuzufügen.'
          : 'Keine Sender in diesem Filter.') +
        '</div>';
      list.style.height = '';
      list.style.transform = '';
      updatePos();
      return;
    }
    list.innerHTML = '';
    list.style.height = items.length * ROW_H + 'px';
    syncWindow();
  }

  function setFocus(i) {
    if (!items.length) return;
    focus = (i + items.length) % items.length;
    syncWindow();
  }

  function setTab(t, persist) {
    tab = TABS.some((x) => x.key === t) ? t : 'all';
    if (persist !== false) TV.settings.set('chlistTab', tab);
    items = channels.filter(tab);
    const current = TV.player.current();
    const i = current ? items.map((c) => c.id).indexOf(current.id) : -1;
    focus = Math.max(0, i);
    render();
  }

  function hide() {
    root.classList.add('hidden');
  }

  function choose(i) {
    const ch = items[i];
    if (!ch) return;
    hide();
    TV.actions.tune(ch, { favMode: tab === 'fav' });
  }

  function toggleFav() {
    const ch = items[focus];
    if (!ch) return;
    TV.actions.toast((channels.toggleFav(ch.id) ? 'Zu Favoriten hinzugefügt: ' : 'Aus Favoriten entfernt: ') + ch.name);
    if (tab === 'fav') {
      items = channels.favourites();
      focus = Math.min(focus, Math.max(0, items.length - 1));
    }
    render();
  }

  // Pointer support (Samsung remotes with a pointer, desktop mouse).
  list.addEventListener('mousemove', (e) => {
    const row = e.target.closest && e.target.closest('.cl-row');
    if (row && Number(row.getAttribute('data-i')) !== focus) setFocus(Number(row.getAttribute('data-i')));
  });
  list.addEventListener('click', (e) => {
    const row = e.target.closest && e.target.closest('.cl-row');
    if (row) choose(Number(row.getAttribute('data-i')));
  });
  root.querySelector('.cl-tabs').addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('.cl-tab');
    if (t) setTab(t.getAttribute('data-tab'));
  });

  const visible = () => !root.classList.contains('hidden');

  TV.chlist = {
    visible,
    show(favMode) {
      root.classList.remove('hidden');
      if (favMode && channels.favourites().length) setTab('fav', false);
      else setTab(TV.settings.get('chlistTab', 'all'), false);
    },
    hide,
    toggleFav,
    refresh() {
      if (visible()) {
        items = channels.filter(tab);
        focus = Math.min(focus, Math.max(0, items.length - 1));
        render();
      }
    },
    onKey(k) {
      switch (k) {
        case K.UP:
          setFocus(focus - 1);
          break;
        case K.DOWN:
          setFocus(focus + 1);
          break;
        case K.CH_UP:
          setFocus(Math.max(0, focus - PAGE));
          break;
        case K.CH_DOWN:
          setFocus(Math.min(items.length - 1, focus + PAGE));
          break;
        case K.LEFT:
        case K.RIGHT: {
          const i = TABS.map((x) => x.key).indexOf(tab) + (k === K.RIGHT ? 1 : -1);
          setTab(TABS[(i + TABS.length) % TABS.length].key);
          break;
        }
        case K.OK:
          choose(focus);
          break;
        case K.RED:
        case K.YELLOW:
        case K.PLAY_PAUSE:
        case K.PLAY:
        case K.PAUSE:
          toggleFav();
          break;
        case K.BACK:
        case K.CH_LIST:
          hide();
          break;
        default:
          return false;
      }
      return true;
    },
    visibleWindow,
  };
})((window.TV = window.TV || {}));
