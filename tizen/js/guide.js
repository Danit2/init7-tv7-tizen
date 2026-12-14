// Full-screen programme guide grid with the live picture as picture-in-picture (top right).
(function (TV) {
  'use strict';

  const util = TV.util;
  const K = util.KEY;
  const esc = util.esc;
  const hhmm = util.hhmm;
  const day = util.day;
  const channels = TV.channels;
  const epg = TV.epg;
  const root = document.getElementById('guide');
  const SLOT = 30 * 60000;
  const SPAN = 5 * SLOT; // visible time window
  const AHEAD = 3 * 24 * 3600000; // how far ahead the guide can scroll
  const ROWS = 7;
  const LINE_W = 1472; // timeline width in px (1792 grid - 320 channel column)

  const BAR = channels.CHANNEL_TABS.map((t) => ({ kind: 'tab', key: t.key, label: t.label })).concat([
    { kind: 'action', key: 'now', label: 'Jetzt' },
    { kind: 'action', key: 'nextday', label: '+1 Tag' },
  ]);

  let tab = 'all';
  let savedTab = 'all';
  let inBar = false;
  let barIdx = 0;
  let list = [];
  let row = 0;
  let top = 0;
  let cursor = 0; // time the focus is anchored to
  let viewStart = 0;

  root.innerHTML = `
    <div class="g-backdrop"></div>
    <div class="g-content">
      <div class="g-info"></div>
      <div class="g-toolbar"></div>
      <div class="g-grid"></div>
      <div class="hints g-hints"></div>
    </div>`;
  const info = root.querySelector('.g-info');
  const toolbar = root.querySelector('.g-toolbar');
  const grid = root.querySelector('.g-grid');
  const hints = root.querySelector('.g-hints');

  const floorSlot = (t) => Math.floor(t / SLOT) * SLOT;
  const minView = () => floorSlot(Date.now()) - SLOT;
  const maxTime = () => Date.now() + AHEAD;
  const isAtNow = () => viewStart === floorSlot(Date.now());
  const focused = () => (list[row] ? epg.at(list[row].id, cursor) : null);

  function programmeNotice(p, nowMs) {
    const now = nowMs || Date.now();
    if (!p || (p.start <= now && now < p.stop)) return null;
    if (p.stop <= now) return `„${p.title}“ lief bis ${hhmm(p.stop)}`;
    return `„${p.title}“ beginnt ${util.dayWord(p.start, now)} um ${hhmm(p.start)}`;
  }

  const tabBarIdx = () => Math.max(0, BAR.map((b) => b.kind + b.key).indexOf('tab' + tab));

  function renderToolbar() {
    const atNow = isAtNow();
    const tabCount = channels.CHANNEL_TABS.length;
    const tabsHtml = BAR.slice(0, tabCount)
      .map((b, i) => {
        const cls = (b.key === tab ? ' active' : '') + (inBar && barIdx === i ? ' focus' : '');
        return `<span class="g-pill${cls}" data-bar="${i}">${b.label}</span>`;
      })
      .join('');
    const actionsHtml = BAR.slice(tabCount)
      .map((b, j) => {
        const i = tabCount + j;
        const cls = (b.key === 'now' && atNow ? ' muted' : '') + (inBar && barIdx === i ? ' focus' : '');
        return `<span class="g-pill g-act${cls}" data-bar="${i}">${b.label}</span>`;
      })
      .join('');
    toolbar.innerHTML = `<div class="g-tabs">${tabsHtml}</div><div class="g-actions">${actionsHtml}</div>`;
  }

  function renderHints() {
    const backLabel = isAtNow() ? 'Schliessen' : 'Jetzt';
    hints.innerHTML = inBar
      ? `<span><i class="key">OK</i>Auswählen</span>
         <span><i class="key">◀▶</i>Wählen</span>
         ${list.length ? '<span><i class="key">▼</i>Programm</span>' : ''}
         <span><i class="key">BACK</i>${backLabel}</span>`
      : `<span><i class="key">OK</i>Ansehen</span>
         <span><i class="key">◀▶</i>Zeit</span>
         <span><i class="key">▲▼</i>Sender · Filter</span>
         <span><i class="key">CH ∧∨</i>Seite</span>
         <span><i class="key">BACK</i>${backLabel}</span>`;
  }

  function renderInfo() {
    const ch = list[row];
    const p = focused();
    if (!ch) {
      info.innerHTML = '';
      return;
    }
    if (!p) {
      info.innerHTML = `
        <div class="g-ch">${ch.num} · ${esc(ch.name)}</div>
        <div class="g-title dim">${
          epg.loading(cursor) ? 'Programmführer wird geladen …' : 'Keine Programminformationen'
        }</div>`;
      return;
    }
    const live = p.start <= Date.now() && Date.now() < p.stop;
    const meta = [day(p.start), `${hhmm(p.start)} – ${hhmm(p.stop)}`].concat(TV.details.metaParts(p));
    const credits = TV.details.creditsText(p.credits);
    info.innerHTML = `
      <div class="g-ch">${ch.num} · ${esc(ch.name)}${live ? ' <span class="live">LIVE</span>' : ''}</div>
      <div class="g-title">${esc(p.title)}</div>
      <div class="g-meta">${esc(meta.join(' · '))}</div>
      ${p.sub ? `<div class="g-sub">${esc(p.sub)}</div>` : ''}
      ${credits ? `<div class="g-credits">${esc(credits)}</div>` : ''}
      ${p.desc ? `<div class="g-desc${p.sub && credits ? ' short' : ''}">${esc(p.desc)}</div>` : ''}`;
  }

  function renderGrid() {
    const now = Date.now();
    const viewEnd = viewStart + SPAN;
    const px = (t) => ((t - viewStart) / SPAN) * LINE_W;
    const fp = focused();

    let html = `<div class="g-timebar"><span class="g-day">${day(viewStart)}</span>`;
    for (let t = viewStart; t < viewEnd; t += SLOT) {
      html += `<span class="g-tick" style="left:${px(t)}px">${hhmm(t)}</span>`;
    }
    html += '</div>';

    if (!list.length) {
      html +=
        '<div class="g-empty">' +
        (tab === 'fav'
          ? 'Noch keine Favoriten. Senderliste öffnen (OK) und OK auf einem Sender gedrückt halten.'
          : 'Keine Sender in diesem Filter.') +
        '</div>';
      grid.innerHTML = html;
      return;
    }

    for (let r = top; r < Math.min(list.length, top + ROWS); r++) {
      const ch = list[r];
      const rowFocused = !inBar && r === row;
      html += `
        <div class="g-row${rowFocused ? ' active' : ''}" data-r="${r}">
          <div class="g-chan">
            <span class="num">${ch.num}</span>
            ${util.logoHtml(ch)}
            <span class="name">${esc(ch.name)}</span>
          </div>
          <div class="g-line">`;
      const progs = epg.range(ch.id, viewStart, viewEnd);
      if (!progs.length) {
        const emptyMsg = epg.loading(viewStart, viewEnd) ? 'Programmführer wird geladen …' : 'Keine Programminformationen';
        html += `<div class="g-cell empty${rowFocused ? ' focus' : ''}" style="left:0;width:${LINE_W - 6}px">
          <span class="t">${emptyMsg}</span></div>`;
      }
      progs.forEach((p) => {
        const left = px(Math.max(p.start, viewStart));
        const width = px(Math.min(p.stop, viewEnd)) - left - 6;
        if (width < 4) return;
        const cls = (p.stop <= now ? ' past' : p.start <= now ? ' live' : '') + (rowFocused && p === fp ? ' focus' : '');
        html += `
          <div class="g-cell${cls}" data-r="${r}" data-t="${Math.max(p.start, viewStart)}" style="left:${left}px;width:${width}px">
            ${width > 70 ? `<span class="t">${esc(p.title)}</span>` : ''}
            ${width > 140 ? `<span class="s">${hhmm(p.start)} – ${hhmm(p.stop)}</span>` : ''}
          </div>`;
      });
      html += '</div></div>';
    }
    if (now >= viewStart && now < viewEnd) {
      html += `<div class="g-now" style="left:${320 + px(now)}px"></div>`;
    }
    grid.innerHTML = html;
  }

  function render() {
    renderToolbar();
    renderInfo();
    renderGrid();
    renderHints();
    epg.ensure(viewStart - SLOT, viewStart + SPAN + 6 * 3600000);
  }

  function keepVisible() {
    if (cursor < viewStart) viewStart = Math.max(minView(), floorSlot(cursor));
    else if (cursor >= viewStart + SPAN - SLOT) viewStart = floorSlot(cursor) - SLOT;
    if (row < top) top = row;
    else if (row >= top + ROWS) top = row - ROWS + 1;
  }

  function setTab(nextTab, persist) {
    tab = nextTab;
    if (persist !== false) savedTab = tab;
    list = channels.filter(tab);
    const current = TV.player.current();
    row = Math.max(0, current ? list.map((c) => c.id).indexOf(current.id) : 0);
    top = Math.max(0, Math.min(row - Math.floor(ROWS / 2), Math.max(0, list.length - ROWS)));
    barIdx = tabBarIdx();
    if (!list.length) inBar = true;
  }

  function moveTime(dir) {
    const ch = list[row];
    if (!ch) return;
    const cur = focused();
    const progs = epg.range(ch.id, minView(), maxTime());
    if (dir > 0) {
      const ref = cur ? cur.stop : cursor + 1;
      const next = progs.filter((p) => p.start >= ref)[0];
      cursor = Math.min(next ? next.start : cursor + SLOT, maxTime());
    } else {
      const ref = cur ? cur.start : cursor;
      const prev = progs.filter((p) => p.stop <= ref).pop();
      if (prev && prev.stop > minView()) cursor = Math.max(prev.start, minView());
      else if (!prev) cursor = Math.max(cursor - SLOT, minView());
    }
    keepVisible();
    // Anchor to the visible part so vertical moves pick what is on screen.
    cursor = Math.max(cursor, viewStart);
    render();
  }

  function moveRow(delta) {
    if (!list.length) return;
    row = Math.max(0, Math.min(list.length - 1, row + delta));
    keepVisible();
    render();
  }

  function jumpTo(t) {
    cursor = t;
    viewStart = Math.max(minView(), floorSlot(t));
    render();
  }

  function jumpToNow() {
    inBar = !list.length;
    jumpTo(Date.now());
  }

  function jumpToNextDay() {
    jumpTo(Math.min(cursor + 24 * 3600000, maxTime()));
  }

  function moveUp(rows) {
    if (row > 0) {
      moveRow(-rows);
      return;
    }
    inBar = true;
    barIdx = tabBarIdx();
    render();
  }

  function activateBar(idx) {
    const item = BAR[idx];
    if (!item) return;
    barIdx = idx;
    if (item.kind === 'tab') {
      setTab(item.key);
      inBar = !list.length;
      render();
    } else if (item.key === 'now') {
      jumpToNow();
    } else if (item.key === 'nextday') {
      jumpToNextDay();
    }
  }

  function hide() {
    root.classList.add('hidden');
    TV.player.setLayout('full');
  }

  function activate(r, t) {
    const ch = list[r];
    if (!ch) return;
    const notice = programmeNotice(epg.at(ch.id, t));
    if (!notice) {
      hide();
      TV.actions.tune(ch, { favMode: tab === 'fav' });
    } else {
      TV.actions.toast(notice);
    }
  }

  toolbar.addEventListener('click', (e) => {
    const pill = e.target.closest && e.target.closest('.g-pill');
    if (pill) activateBar(Number(pill.getAttribute('data-bar')));
  });

  grid.addEventListener('click', (e) => {
    const cell = e.target.closest && e.target.closest('.g-cell');
    const rowEl = e.target.closest && e.target.closest('.g-row');
    if (!rowEl) return;
    const r = Number(rowEl.getAttribute('data-r'));
    const t = cell && cell.getAttribute('data-t') ? Number(cell.getAttribute('data-t')) : cursor;
    if (!inBar && r === row && focused() === epg.at(list[r].id, t)) {
      activate(r, t);
    } else {
      inBar = false;
      row = r;
      cursor = t;
      render();
    }
  });

  function barKey(k) {
    switch (k) {
      case K.LEFT:
        barIdx = (barIdx + BAR.length - 1) % BAR.length;
        render();
        break;
      case K.RIGHT:
        barIdx = (barIdx + 1) % BAR.length;
        render();
        break;
      case K.DOWN:
        if (list.length) {
          inBar = false;
          render();
        }
        break;
      case K.UP:
        break;
      case K.OK:
        activateBar(barIdx);
        break;
      default:
        return false;
    }
    return true;
  }

  function gridKey(k) {
    switch (k) {
      case K.UP:
        moveUp(1);
        break;
      case K.DOWN:
        moveRow(1);
        break;
      case K.CH_UP:
        moveUp(ROWS);
        break;
      case K.CH_DOWN:
        moveRow(ROWS);
        break;
      case K.LEFT:
        moveTime(-1);
        break;
      case K.RIGHT:
        moveTime(1);
        break;
      case K.OK:
        activate(row, cursor);
        break;
      case K.INFO:
        break;
      default:
        return false;
    }
    return true;
  }

  const visible = () => !root.classList.contains('hidden');

  TV.guide = {
    visible,
    show(favMode) {
      const startTab = favMode && channels.favourites().length ? 'fav' : savedTab;
      setTab(startTab, false);
      inBar = !list.length;
      cursor = Date.now();
      viewStart = floorSlot(cursor);
      TV.player.setLayout('pip');
      root.classList.remove('hidden');
      render();
    },
    hide,
    refresh() {
      if (visible()) {
        list = channels.filter(tab);
        row = Math.min(row, Math.max(0, list.length - 1));
        top = Math.min(top, Math.max(0, list.length - ROWS));
        if (!list.length) inBar = true;
        render();
      }
    },
    onKey(k) {
      switch (k) {
        case K.YELLOW:
          jumpToNow();
          return true;
        case K.GREEN:
          jumpToNextDay();
          return true;
        case K.GUIDE:
        case K.BLUE:
        case K.BACK:
          // First press returns to "now"; pressing again while there closes the guide.
          if (!isAtNow()) jumpToNow();
          else hide();
          return true;
        default:
          return inBar ? barKey(k) : gridKey(k);
      }
    },
    programmeNotice,
  };
})((window.TV = window.TV || {}));
