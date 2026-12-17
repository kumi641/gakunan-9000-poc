import {
  STATUS, STATION_NAME, getDayInfo, getRuns, locateTrain, formatDate, toHHMM, escapeHTML, icon,
} from './core.js';

export function statusBadge(rawStatus, small = false) {
  const status = STATUS[rawStatus] ? rawStatus : 'unknown';
  const s = STATUS[status];
  return `<span class="status-badge status-badge--${status}${small ? ' status-badge--small' : ''}">${icon(s.icon)}${s.label}</span>`;
}

export function demoNote(text = 'デモ表示') {
  return `<span class="demo-note">${escapeHTML(text)}</span>`;
}

function runningLine(ctx, runs, minutes) {
  const located = locateTrain(runs, minutes);
  if (located) {
    const { run, a, b } = located;
    const where = a.stationId === b.stationId
      ? `${STATION_NAME[a.stationId]}駅`
      : `${STATION_NAME[a.stationId]}〜${STATION_NAME[b.stationId]}`;
    return `<span class="running-pill">${icon('icon-train')}いま走行中（推定）：${escapeHTML(where)}／${escapeHTML(STATION_NAME[run.to])}行き</span>
      ${run.isDemo ? demoNote() : ''}`;
  }
  const next = runs.find((r) => r.dep > minutes);
  const prev = [...runs].reverse().find((r) => r.stops && r.arr <= minutes);
  if (prev && next?.stops && next.from === prev.to) {
    return `<span class="running-pill">${icon('icon-train')}${escapeHTML(STATION_NAME[prev.to])}駅で折り返し待ち（推定）／次は ${toHHMM(next.dep)}発</span>
      ${next.isDemo ? demoNote() : ''}`;
  }
  const nextText = next ? `次の運行：${toHHMM(next.dep)} ${STATION_NAME[next.from]}発` : '本日の運行は終了しました';
  return `<span class="running-pill running-pill--idle">いまは走行していません</span>
    <span class="muted">${escapeHTML(nextText)}</span>${next?.isDemo ? demoNote() : ''}`;
}

export function renderToday(ctx) {
  const { data } = ctx;
  const { date, minutes } = ctx.now();
  const body = document.getElementById('today-body');
  document.getElementById('today-date').textContent = formatDate(date, true);

  if (!data.operations) {
    body.innerHTML = `<div class="today__row">${statusBadge('unknown')}</div>
      <p class="today__line">運行情報を読み込めませんでした。</p>`;
    return;
  }

  const day = getDayInfo(date, data.operations);
  const runs = getRuns(date, data);
  const status = STATUS[day.status] ?? STATUS.unknown;
  const lines = [];

  lines.push(`<p class="today__line"><strong>運行確度：</strong>${escapeHTML(status.long)}${day.title ? `（${escapeHTML(day.title)}）` : ''}</p>`);
  if (day.status === 'confirmed') {
    day.services?.forEach((s) => {
      lines.push(`<p class="today__line">${escapeHTML(s.name)}：${escapeHTML(STATION_NAME[s.from])} ${escapeHTML(s.dep)}発 → ${escapeHTML(STATION_NAME[s.to])} ${escapeHTML(s.arr)}着</p>`);
    });
  }
  if (day.note) lines.push(`<p class="today__line muted">${escapeHTML(day.note)}</p>`);
  if (day.status === 'unknown' && runs.some((r) => r.isDemo)) {
    lines.push(`<p class="today__line">${demoNote()} 時刻表から作った仮の運行を、地図とカレンダーに表示しています。</p>`);
  }
  if (runs.some((r) => r.stops)) {
    lines.push(`<div class="today__row today__line">${runningLine(ctx, runs, minutes)}</div>`);
  }

  const updated = data.operations.lastUpdated
    ? new Date(data.operations.lastUpdated).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' })
    : '不明';

  const html = `<div class="today__row">${statusBadge(day.status)}</div>
    ${lines.join('')}
    <p class="today__meta">運行予定の最終更新：${escapeHTML(updated)}</p>`;
  // 変わったときだけ書き換える（読み上げソフトが同じ内容を繰り返さないように）
  if (body.dataset.html !== html) {
    body.innerHTML = html;
    body.dataset.html = html;
  }
}

const SPRITE_FILE = {
  bamboo: 'A09_bamboo_grove', shop: 'A10_shopping_street', depot: 'A11_depot', harbor: 'A14_harbor',
  houses: 'A04_houses_c', factory: 'A05_factory_a', station: 'A15_station', trees: 'A07_trees_broadleaf',
};

export function spriteURL(kind) {
  return `assets/map/${SPRITE_FILE[kind] ?? SPRITE_FILE.trees}.webp`;
}

export function renderSpotList(ctx) {
  const list = document.getElementById('spot-list');
  const spots = ctx.data.spots ?? [];
  if (!spots.length) {
    list.innerHTML = '<li><p class="muted">見どころの情報を準備中です。</p></li>';
    return;
  }
  list.innerHTML = spots.map((s) => `<li><button type="button" data-spot="${escapeHTML(s.id)}">
      <img src="${spriteURL(s.sprite)}" alt="" loading="lazy">
      <span><span class="spot-list__name">${escapeHTML(s.name)}</span>
      <span class="spot-list__sub">${escapeHTML(STATION_NAME[s.nearestStationId] ?? '')}駅 ／ ${escapeHTML(s.access)}</span></span>
      ${icon('icon-chevron-right')}
    </button></li>`).join('');
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-spot]');
    if (!btn) return;
    document.getElementById('map-section').scrollIntoView();
    ctx.bus.emit('spot:select', { id: btn.dataset.spot });
  });
}

export function renderDataMeta(ctx) {
  const { timetable, fares } = ctx.data;
  const parts = [];
  if (timetable) parts.push(`時刻表：${timetable.revisedAt ?? ''}改正（${timetable.checkedAt ?? ''}確認）`);
  if (fares) parts.push(`運賃：${fares.checkedAt ?? ''}確認`);
  document.getElementById('data-meta').textContent = parts.join(' ／ ');
}

export function watchSectionNav() {
  const links = [...document.querySelectorAll('.section-nav a')];
  const sections = links.map((a) => document.querySelector(a.getAttribute('href'))).filter(Boolean);
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      links.forEach((a) => a.setAttribute('aria-current', String(a.getAttribute('href') === `#${entry.target.id}`)));
    });
  }, { rootMargin: '-45% 0px -50% 0px' });
  sections.forEach((s) => observer.observe(s));
}

let toastTimer;
export function showToast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}
