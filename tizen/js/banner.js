// Channel info banner: logo, now/next, progress. The expanded mode adds the programme details.
(function (TV) {
  'use strict';

  const util = TV.util;
  const esc = util.esc;
  const root = document.getElementById('banner');
  let channel = null;
  let expanded = false;
  let timer = 0;

  // Badges share one tier scale: S (violet) FHD and HEVC, A (green) HD and H.264, B (gray) SD and MPEG-2.
  function resolutionBadge(height) {
    if (!height || height <= 0) return null;
    if (height >= 2160) return { label: '4K', cls: 'tier-s' };
    if (height >= 1080) return { label: 'FHD', cls: 'tier-s' };
    if (height >= 720) return { label: 'HD', cls: 'tier-a' };
    return { label: 'SD', cls: 'tier-b' };
  }

  function codecBadge(codec) {
    if (codec === 'HEVC') return { label: 'HEVC', cls: 'tier-s' };
    if (codec === 'H.264') return { label: 'H.264', cls: 'tier-a' };
    if (codec === 'MPEG-2') return { label: 'MPEG-2', cls: 'tier-b' };
    return null;
  }

  function videoBadges(ch) {
    const cur = TV.player.current();
    if (!cur || cur.id !== ch.id) return '';
    const info = TV.player.streamInfo();
    if (!info) return '';
    return [resolutionBadge(info.height), codecBadge(info.videoCodec)]
      .map((b) => (b ? `<span class="b-badge ${b.cls}">${b.label}</span>` : ''))
      .join('');
  }

  function render() {
    if (!channel) return;
    const nn = TV.epg.nowNext(channel.id);
    const now = nn.now;
    const next = nn.next;
    const fav = TV.channels.isFav(channel.id) ? '<span class="fav">★</span>' : '';
    const favList = TV.actions.isFavMode() ? '<span class="b-badge favmode">★ Liste</span>' : '';
    const meta = expanded && now ? TV.details.metaParts(now).join(' · ') : '';
    const credits = expanded && now ? TV.details.creditsText(now.credits) : '';
    const nowHtml = now
      ? `<div class="b-now">
          <div class="b-time">${util.hhmm(now.start)} – ${util.hhmm(now.stop)}</div>
          <div class="b-title">${esc(now.title)}</div>
          ${now.sub ? `<div class="b-sub">${esc(now.sub)}</div>` : ''}
          <div class="progress"><div style="width:${util.progress(now).toFixed(1)}%"></div></div>
          ${meta ? `<div class="b-meta">${esc(meta)}</div>` : ''}
          ${credits ? `<div class="b-credits">${esc(credits)}</div>` : ''}
          ${expanded && now.desc ? `<div class="b-desc">${esc(now.desc)}</div>` : ''}
        </div>`
      : `<div class="b-now"><div class="b-title dim">${
          TV.epg.loading() ? 'Programmführer wird geladen …' : 'Keine Programminformationen'
        }</div></div>`;

    root.innerHTML = `
      <div class="b-head">
        ${util.logoHtml(channel, 'div')}
        <div class="b-chan"><span class="b-num">${channel.num}</span><span class="b-name">${esc(
      channel.name
    )}</span>${fav}${videoBadges(channel)}</div>
        ${favList}<div class="b-clock">${util.hhmm(Date.now())}</div>
      </div>
      ${nowHtml}
      ${next ? `<div class="b-next">Danach <b>${util.hhmm(next.start)}</b> ${esc(next.title)}</div>` : ''}
      <div class="hints">
        <span><i class="key">OK</i>Senderliste</span>
        <span><i class="key">▲▼</i>Umschalten</span>
        <span><i class="key">◀</i>TV-Guide</span>
        <span><i class="key">▶</i>Optionen</span>
      </div>`;
  }

  function hide() {
    clearTimeout(timer);
    root.classList.add('hidden');
    expanded = false;
  }

  function show(ch, opts) {
    channel = ch || channel;
    expanded = !!(opts && opts.expanded);
    render();
    root.classList.remove('hidden');
    clearTimeout(timer);
    timer = setTimeout(hide, expanded ? 15000 : 6000);
  }

  const visible = () => !root.classList.contains('hidden');

  root.addEventListener('click', () => hide());

  TV.banner = {
    show,
    hide,
    visible,
    refresh() {
      if (visible()) render();
    },
    adopt(ch) {
      if (channel && ch && channel.id === ch.id) {
        channel = ch;
        if (visible()) render();
      }
    },
    toggleDetails() {
      if (visible() && expanded) hide();
      else show(channel, { expanded: true });
    },
    resolutionBadge,
    codecBadge,
  };
})((window.TV = window.TV || {}));
