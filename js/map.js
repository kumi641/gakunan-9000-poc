// 鳥瞰絵地図。レイヤー: 1地形 2景観 3線路 4駅 5列車 6情報パネル(HTML)
import {
  STATION_NAME, getDayInfo, getRuns, escapeHTML, icon, toHHMM, nowJST,
} from './core.js';
import { statusBadge, demoNote, spriteURL } from './sections.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const CAR_PX = { w: 40, h: 13 }; // 地図上の1両の大きさ（画面上のpx）
const CAR_GAP_PX = 1.5;
const DWELL_MIN = 0.5; // 途中駅の停車時間の仮定（時刻表は発車時刻のみ）
const ZOOM_MIN = 0.6;
const ZOOM_MAX = 8;
const TAP_MOTION_MS = 720;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function el(name, attrs = {}, parent) {
  const node = document.createElementNS(SVG_NS, name);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  if (parent) parent.appendChild(node);
  return node;
}

const jstNow = nowJST;

// ---- 線路の折れ線を「道のり s」で扱う ----
function buildTrackIndex(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    cum.push(cum[i - 1] + Math.hypot(x1 - x0, y1 - y0));
  }
  return { points, cum, length: cum[cum.length - 1] };
}

function pointAt(track, s) {
  const { points, cum, length } = track;
  const t = Math.min(Math.max(s, 0), length);
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= t) lo = mid; else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1;
  const u = (t - cum[lo]) / seg;
  const [x0, y0] = points[lo];
  const [x1, y1] = points[hi];
  return { x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u, angle: Math.atan2(y1 - y0, x1 - x0) };
}

// 前後を少し広く見て向きをなめらかにする
function headingAt(track, s, span) {
  const a = pointAt(track, s - span);
  const b = pointAt(track, s + span);
  return Math.atan2(b.y - a.y, b.x - a.x);
}

const ease = (u) => (u < 0.5 ? 2 * u * u : 1 - ((-2 * u + 2) ** 2) / 2);

// 時刻から、運行中の列車の道のり s と状態を求める
function trainState(runs, minutes, stationS) {
  let lastEnded = null;
  for (const run of runs) {
    if (!run.stops) continue;
    if (minutes < run.dep) {
      if (lastEnded) return { kind: 'layover', run: lastEnded, s: stationS[lastEnded.to], at: lastEnded.to, next: run };
      return null;
    }
    if (minutes <= run.arr) {
      const { stops } = run;
      for (let i = 0; i < stops.length - 1; i += 1) {
        const a = stops[i];
        const b = stops[i + 1];
        const isLast = i + 1 === stops.length - 1;
        const arriveB = isLast ? b.min : b.min - DWELL_MIN;
        if (minutes < a.min) return { kind: 'stopped', run, s: stationS[a.stationId], at: a.stationId, next: b };
        if (minutes <= arriveB) {
          const u = ease((minutes - a.min) / Math.max(arriveB - a.min, 0.01));
          const s = stationS[a.stationId] + (stationS[b.stationId] - stationS[a.stationId]) * u;
          return { kind: 'moving', run, s, from: a.stationId, to: b.stationId };
        }
        if (minutes < b.min) return { kind: 'stopped', run, s: stationS[b.stationId], at: b.stationId, next: stops[i + 2] };
      }
      return { kind: 'stopped', run, s: stationS[run.to], at: run.to };
    }
    lastEnded = run;
  }
  return null;
}

export function init(root, ctx) {
  const { geo } = ctx.data;
  if (!geo?.track?.points?.length) {
    root.innerHTML = '<p class="muted railmap__loading">地図データを準備中です。</p>';
    return;
  }

  const [, , W, H] = geo.viewBox;
  const track = buildTrackIndex(geo.track.points);
  const stationS = Object.fromEntries(geo.stations.map((s) => [s.id, s.s]));
  const project = (lat, lon) => ({
    x: (lon - geo.projection.lonMin) * geo.projection.scaleX,
    y: (geo.projection.latMax - lat) * geo.projection.scaleY,
  });

  root.innerHTML = `
    <div class="railmap__frame">
      <svg class="railmap__svg" viewBox="0 0 ${W} ${H}" role="group" aria-label="岳南電車の路線と9000形の推定位置の地図。矢印キーで移動、プラスとマイナスで拡大縮小できます" tabindex="0"></svg>
      <div class="railmap__badges">
        <span class="railmap__estimate">${icon('icon-clock')}時刻表に基づく推定位置</span>
        <span class="railmap__state" id="railmap-state"></span>
      </div>
      <div class="railmap__controls">
        <button type="button" class="railmap__btn" data-act="in" aria-label="拡大">${icon('icon-zoom-in')}</button>
        <button type="button" class="railmap__btn" data-act="out" aria-label="縮小">${icon('icon-zoom-out')}</button>
        <button type="button" class="railmap__btn" data-act="reset" aria-label="全線を表示">${icon('icon-reset')}</button>
        <button type="button" class="railmap__btn" data-act="full" aria-label="地図を大きく表示" aria-pressed="false">${icon('icon-fullscreen')}</button>
      </div>
      <div class="railmap__panel" id="railmap-panel" hidden></div>
    </div>`;

  const frame = root.querySelector('.railmap__frame');
  const svg = root.querySelector('.railmap__svg');
  const panel = root.querySelector('#railmap-panel');
  const stateEl = root.querySelector('#railmap-state');

  // ---- レイヤー1: 地形 ----
  const defs = el('defs', {}, svg);
  const pat = el('pattern', { id: 'paper', patternUnits: 'userSpaceOnUse', width: 256, height: 256 }, defs);
  el('image', { href: 'assets/map/A01_paper_tile.webp', width: 256, height: 256 }, pat);
  const terrain = el('g', { class: 'layer layer-terrain' }, svg);
  el('rect', { x: -W, y: -H, width: W * 3, height: H * 3, fill: '#F2E3C6' }, terrain);
  el('rect', { x: -W, y: -H, width: W * 3, height: H * 3, fill: 'url(#paper)', opacity: 0.7 }, terrain);
  (geo.water ?? []).forEach((w) => el('path', { d: w.d, class: 'geo-water' }, terrain));
  (geo.coast ?? []).forEach((c) => el('path', { d: c.d, class: 'geo-coast' }, terrain));
  (geo.roads ?? []).forEach((r) => el('path', { d: r.d, class: `geo-road geo-road--${r.kind ?? 'primary'}` }, terrain));
  (geo.rivers ?? []).forEach((r) => el('path', { d: r.d, class: 'geo-river' }, terrain));
  (geo.jr ?? []).forEach((r) => {
    el('path', { d: r.d, class: 'geo-jr-base' }, terrain);
    el('path', { d: r.d, class: 'geo-jr' }, terrain);
  });

  // ---- レイヤー2: 景観（実際の位置か、線路から離した位置に置く。線路の形には影響しない） ----
  const scenery = el('g', { class: 'layer layer-scenery' }, svg);
  const unit = W / 1600; // 素材の大きさの基準
  const sprite = (file, x, y, w, extra = {}) => {
    const h = w * (extra.ratio ?? 1);
    return el('image', {
      href: `assets/map/${file}.webp`, x: x - w / 2, y: y - h * 0.85, width: w, height: h,
      class: 'sprite', ...extra.attrs,
    }, scenery);
  };
  // 線路の左右に、駅から少し離して街並みを置く
  const offsetFromTrack = (s, dist) => {
    const p = pointAt(track, s);
    const a = headingAt(track, s, 20 * unit);
    return { x: p.x + Math.sin(a) * dist, y: p.y - Math.cos(a) * dist };
  };
  const SCENERY = [
    ['A02_houses_a', 'jatco-mae', 0.6, -70, 90],
    ['A03_houses_b', 'yoshiwara-honcho', 0.5, 75, 95],
    ['A04_houses_c', 'hon-yoshiwara', 0.6, -65, 75],
    ['A05_factory_a', 'gakunan-harada', 0.5, 85, 110],
    ['A02_houses_a', 'hina', 0.4, 70, 85],
    ['A06_factory_b', 'hina', 0.6, -95, 110],
    ['A03_houses_b', 'sudo', 0.5, 75, 90],
    ['A07_trees_broadleaf', 'kamiya', 0.5, -70, 70],
    ['A05_factory_a', 'kamiya', 0.4, 90, 100],
    ['A08_trees_pine', 'gakunan-e-o', 0.4, -70, 70],
    ['A04_houses_c', 'gakunan-e-o', 0.6, 75, 75],
    ['A06_factory_b', 'jatco-mae', 0.5, 85, 110],
  ];
  const stationOrder = geo.stations.map((s) => s.id);
  SCENERY.forEach(([file, stId, frac, dist, w]) => {
    const i = stationOrder.indexOf(stId);
    const next = stationOrder[Math.min(i + 1, stationOrder.length - 1)];
    const s = stationS[stId] + (stationS[next] - stationS[stId]) * frac;
    const p = offsetFromTrack(s, dist * unit);
    sprite(file, p.x, p.y, w * unit, { attrs: { 'aria-hidden': 'true' } });
  });
  // 遠くの富士山（北側、地図の上端に1回だけ）
  const trackTop = Math.min(...geo.track.points.map((p) => p[1]));
  sprite('A12_fuji_far', W * 0.6, trackTop - 70 * unit, W * 0.42, { ratio: 1 / 3, attrs: { 'aria-hidden': 'true', opacity: 0.75 } });

  // ---- レイヤー3: 線路 ----
  const trackLayer = el('g', { class: 'layer layer-track' }, svg);
  el('path', { d: geo.track.d, class: 'track-casing' }, trackLayer);
  el('path', { d: geo.track.d, class: 'track-line' }, trackLayer);
  el('path', { d: geo.track.d, class: 'track-ties' }, trackLayer);

  // ---- 見どころ（レイヤー2の上に、押せる印として置く） ----
  const spotLayer = el('g', { class: 'layer layer-spots' }, svg);
  // 駅の座標で代用している見どころは、駅の印と重ならないように表示位置だけずらす（mapOffset、地図座標）
  const spotPoint = (spot) => {
    const p = project(spot.lat, spot.lon);
    const [dx, dy] = spot.mapOffset ?? [0, 0];
    return { x: p.x + dx * unit, y: p.y + dy * unit };
  };
  const spots = (ctx.data.spots ?? []).map((spot) => {
    const p = spotPoint(spot);
    sprite(spriteURL(spot.sprite).replace('assets/map/', '').replace('.webp', ''), p.x, p.y, 105 * unit, { ratio: spot.sprite === 'bamboo' ? 1 : 2 / 3, attrs: { 'aria-hidden': 'true' } });
    const g = el('g', {
      class: 'spot-marker', transform: `translate(${p.x} ${p.y})`, tabindex: '0', role: 'button',
      'aria-label': `見どころ：${spot.name}`, 'data-spot': spot.id,
    }, spotLayer);
    const inner = el('g', { class: 'scale-fixed' }, g);
    el('circle', { r: 11, class: 'spot-marker__dot' }, inner);
    el('use', { href: 'assets/svg/B04_icons.svg#icon-spot', x: -8, y: -8, width: 16, height: 16, class: 'spot-marker__icon' }, inner);
    const label = el('text', { x: 15, y: 5, class: 'spot-marker__label' }, inner);
    label.textContent = spot.name.replace(/（.*）/, '');
    return { spot, g, inner };
  });

  // ---- レイヤー4: 駅 ----
  const stationLayer = el('g', { class: 'layer layer-stations' }, svg);
  const stationNodes = geo.stations.map((st) => {
    const a = headingAt(track, st.s, 25 * unit);
    const nx = Math.sin(a);
    const ny = -Math.cos(a);
    const g = el('g', {
      class: 'station', transform: `translate(${st.x} ${st.y})`, tabindex: '0', role: 'button',
      'aria-label': `${st.name}駅`, 'data-station': st.id,
    }, stationLayer);
    const inner = el('g', { class: 'scale-fixed' }, g);
    el('circle', { r: 6.5, class: 'station__dot' }, inner);
    const label = el('g', { class: 'station__label' }, inner);
    const rect = el('rect', { rx: 4, ry: 4 }, label);
    const text = el('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central' }, label);
    text.textContent = st.name;
    return { st, inner, label, rect, text, nx, ny };
  });
  // 駅名の札の大きさは文字を測ってから決める（線路の外側に置く）
  requestAnimationFrame(() => {
    stationNodes.forEach((n) => {
      const bb = n.text.getBBox();
      const w = bb.width + 12;
      const h = bb.height + 6;
      const dist = 14 + Math.abs(n.nx) * (w / 2) + Math.abs(n.ny) * (h / 2);
      const cx = n.nx * dist;
      const cy = n.ny * dist;
      n.text.setAttribute('x', cx);
      n.text.setAttribute('y', cy);
      Object.entries({ x: cx - w / 2, y: cy - h / 2, width: w, height: h }).forEach(([k, v]) => n.rect.setAttribute(k, v));
    });
  });

  // ---- レイヤー5: 列車 ----
  const trainLayer = el('g', { class: 'layer layer-train' }, svg);
  const train = el('g', {
    class: 'train', tabindex: '0', role: 'button', 'aria-label': '9000形（推定位置）。押すと詳しい情報を表示します', visibility: 'hidden',
  }, trainLayer);
  const trainBody = el('g', { class: 'train__body' }, train);
  const cars = [0, 1].map(() => {
    const g = el('g', {}, trainBody);
    el('image', { href: 'assets/svg/B01_train_car_top.svg', class: 'train__car' }, g);
    el('rect', { class: 'train__hit', fill: 'transparent' }, g);
    return g;
  });
  const sparkle = el('image', { href: 'assets/svg/B05_sparkle.svg', class: 'train__sparkle', opacity: 0 }, train);

  // ---- 表示範囲（viewBox）の操作 ----
  const fit = (() => {
    const xs = geo.track.points.map((p) => p[0]);
    const ys = geo.track.points.map((p) => p[1]);
    const pad = 30 * unit;
    const padX = 40 * unit;
    return { x: Math.min(...xs) - padX, y: Math.min(...ys) - pad * 2.2, w: Math.max(...xs) - Math.min(...xs) + padX * 2.3, h: Math.max(...ys) - Math.min(...ys) + pad * 3.4 };
  })();
  let view = null; // いま表示している範囲（枠と同じ縦横比）
  let lastSize = null;
  let baseScale = 1;

  // 指定した範囲が全部入るように、枠の縦横比に合わせて表示範囲を決める
  function fitRect(target) {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) { view = null; return; }
    // 駅名の札は画面上で一定の大きさなので、余白は画面のpxで取る
    const mx = Math.min(80, rect.width * 0.17);
    const my = Math.min(64, rect.height * 0.14);
    const s = Math.max(target.w / (rect.width - mx * 2), target.h / (rect.height - my * 2));
    const cx = target.x + target.w / 2;
    const cy = target.y + target.h / 2;
    view = { x: cx - (rect.width * s) / 2, y: cy - (rect.height * s) / 2, w: rect.width * s, h: rect.height * s };
    lastSize = { w: rect.width, h: rect.height };
    applyView();
  }

  function applyView() {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (!view) { fitRect(fit); return; }
    if (lastSize && (lastSize.w !== rect.width || lastSize.h !== rect.height)) {
      // 枠の大きさが変わったら、中心と縮尺を保ったまま範囲を合わせる
      const s = view.w / lastSize.w;
      const cx = view.x + view.w / 2;
      const cy = view.y + view.h / 2;
      view = { x: cx - (rect.width * s) / 2, y: cy - (rect.height * s) / 2, w: rect.width * s, h: rect.height * s };
    }
    lastSize = { w: rect.width, h: rect.height };
    const { x, y, w, h } = view;
    svg.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
    const u = w / Math.max(rect.width, 1); // 画面1pxあたりの地図座標
    svg.style.setProperty('--u', u);
    const k = Math.max(0.75, Math.min(1.25, rect.width / 420));
    baseScale = u * k;
    svg.querySelectorAll('.scale-fixed').forEach((g) => g.setAttribute('transform', `scale(${baseScale})`));
    updateTrain(true);
  }

  function zoomAt(factor, cx, cy) {
    const fitW = fit.w;
    const newW = Math.min(Math.max(view.w / factor, fitW / ZOOM_MAX), fitW / ZOOM_MIN * 1.6);
    const f = view.w / newW;
    view = { x: cx - (cx - view.x) / f, y: cy - (cy - view.y) / f, w: view.w / f, h: view.h / f };
    applyView();
  }
  const center = () => ({ x: view.x + view.w / 2, y: view.y + view.h / 2 });
  const toMap = (clientX, clientY) => {
    const r = svg.getBoundingClientRect();
    return { x: view.x + ((clientX - r.left) / r.width) * view.w, y: view.y + ((clientY - r.top) / r.height) * view.h };
  };

  // ドラッグ・ピンチ
  const pointers = new Map();
  let pinch = null;
  let moved = false;
  svg.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    if (pointers.size === 2) {
      const [p1, p2] = [...pointers.values()];
      pinch = { dist: Math.hypot(p1.x - p2.x, p1.y - p2.y) };
    }
  });
  svg.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (Math.hypot(cur.x - prev.x, cur.y - prev.y) > 3) moved = true;
    if (moved && !svg.hasPointerCapture(e.pointerId)) svg.setPointerCapture(e.pointerId);
    if (pointers.size === 1) {
      const r = svg.getBoundingClientRect();
      view.x -= ((cur.x - prev.x) / r.width) * view.w;
      view.y -= ((cur.y - prev.y) / r.height) * view.h;
      pointers.set(e.pointerId, cur);
      applyView();
    } else if (pointers.size === 2 && pinch) {
      pointers.set(e.pointerId, cur);
      const [p1, p2] = [...pointers.values()];
      const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      const mid = toMap((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
      zoomAt(dist / pinch.dist, mid.x, mid.y);
      pinch.dist = dist;
    }
  });
  const endPointer = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; };
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = toMap(e.clientX, e.clientY);
    zoomAt(e.deltaY < 0 ? 1.18 : 1 / 1.18, p.x, p.y);
  }, { passive: false });
  svg.addEventListener('keydown', (e) => {
    if (e.target !== svg) return;
    const step = view.w * 0.1;
    const keys = {
      ArrowLeft: () => { view.x -= step; applyView(); },
      ArrowRight: () => { view.x += step; applyView(); },
      ArrowUp: () => { view.y -= step; applyView(); },
      ArrowDown: () => { view.y += step; applyView(); },
      '+': () => zoomAt(1.3, center().x, center().y),
      '=': () => zoomAt(1.3, center().x, center().y),
      '-': () => zoomAt(1 / 1.3, center().x, center().y),
      0: () => { fitRect(fit); },
    };
    if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
  });

  root.querySelector('.railmap__controls').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const c = center();
    if (btn.dataset.act === 'in') zoomAt(1.4, c.x, c.y);
    if (btn.dataset.act === 'out') zoomAt(1 / 1.4, c.x, c.y);
    if (btn.dataset.act === 'reset') { fitRect(fit); }
    if (btn.dataset.act === 'full') {
      const on = !frame.classList.contains('is-full');
      frame.classList.toggle('is-full', on);
      document.body.classList.toggle('has-full-map', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', on ? '地図を元の大きさに戻す' : '地図を大きく表示');
      requestAnimationFrame(() => { fitRect(fit); });
    }
  });
  new ResizeObserver(() => applyView()).observe(svg);

  // ---- 列車の位置 ----
  let today = null;
  let runs = [];
  let dayInfo = null;
  let state = null;

  function refreshDay(date) {
    today = date;
    dayInfo = getDayInfo(date, ctx.data.operations);
    runs = getRuns(date, ctx.data);
  }

  function updateTrain(force = false) {
    if (!view) return;
    const now = jstNow();
    if (now.date !== today) refreshDay(now.date);
    state = trainState(runs, now.minutes, stationS);
    const hasTrackRuns = runs.some((r) => r.stops);
    const isDemo = state?.run?.isDemo;

    let text = '';
    if (!hasTrackRuns) {
      text = dayInfo.status === 'confirmed' ? '特別ダイヤのため位置は表示しません' : '本日は位置を表示できる運行がありません';
    } else if (!state) {
      const next = runs.find((r) => r.stops && r.dep > now.minutes);
      text = next ? `いまは走行していません（次は ${toHHMM(next.dep)} ${STATION_NAME[next.from]}発）` : '本日の運行は終了しました';
    } else {
      if (state.kind === 'moving') text = '走行中';
      else if (state.kind === 'layover') text = `${STATION_NAME[state.at]}駅で折り返し待ち`;
      else text = `${STATION_NAME[state.at]}駅に停車中`;
    }
    const stateHTML = `${escapeHTML(text)}${state && isDemo ? ` ${demoNote()}` : ''}`;
    if (force || stateEl.dataset.html !== stateHTML) { stateEl.innerHTML = stateHTML; stateEl.dataset.html = stateHTML; }

    if (!state) {
      train.setAttribute('visibility', 'hidden');
      if (panel.dataset.kind === 'train' && !panel.hidden) {
        openPanel('train', `<p class="panel__kicker">車両形式</p><h3 class="panel__title">9000形</h3><p>${escapeHTML(text)}</p>`);
      }
      return;
    }
    train.setAttribute('visibility', 'visible');

    const u = view.w / Math.max(svg.getBoundingClientRect().width, 1);
    const k = baseScale / u || 1;
    const carW = CAR_PX.w * u * k;
    const carH = CAR_PX.h * u * k;
    const gap = CAR_GAP_PX * u * k;
    // 下り（吉原→岳南江尾）は s が増える向き、上りは減る向き。折り返し待ちは次に走る向きで描く
    const dirRun = state.kind === 'layover' && state.next ? state.next : state.run;
    const forward = stationS[dirRun.to] >= stationS[dirRun.from];
    const sign = forward ? 1 : -1;
    // 2両が線路の端からはみ出さないよう、編成全体を線路の内側に収める
    const half = carW / 2;
    const span = carW + gap;
    let leadS = state.s - sign * half;
    const tailS = leadS - sign * span;
    const lo = Math.min(leadS, tailS) - half;
    const hi = Math.max(leadS, tailS) + half;
    if (lo < 0) leadS -= lo;
    if (hi > track.length) leadS -= hi - track.length;
    [leadS, leadS - sign * span].forEach((s, i) => {
      const p = pointAt(track, s);
      const a = headingAt(track, s, carW * 0.45) + (forward ? 0 : Math.PI);
      const deg = (a * 180) / Math.PI;
      const g = cars[i];
      g.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${deg})${i === 1 ? ' scale(-1 1)' : ''}`);
      const img = g.firstChild;
      img.setAttribute('x', -carW / 2);
      img.setAttribute('y', -carH / 2);
      img.setAttribute('width', carW);
      img.setAttribute('height', carH);
      // 指で押しやすいよう、車両より大きい透明な当たり判定を重ねる
      const hit = g.lastChild;
      const hitH = Math.max(carH, 30 * u);
      hit.setAttribute('x', -carW / 2 - 4 * u);
      hit.setAttribute('y', -hitH / 2);
      hit.setAttribute('width', carW + 8 * u);
      hit.setAttribute('height', hitH);
    });
    const c = pointAt(track, leadS - sign * (carW / 2));
    const sp = 22 * u * k;
    sparkle.setAttribute('x', c.x - sp / 2);
    sparkle.setAttribute('y', c.y - sp * 1.5);
    sparkle.setAttribute('width', sp);
    sparkle.setAttribute('height', sp);
    if (panel.dataset.kind === 'train' && !panel.hidden) renderTrainPanel(false);
  }

  function loop() {
    updateTrain();
    setTimeout(() => requestAnimationFrame(loop), 250);
  }

  // ---- レイヤー6: 情報パネル ----
  let panelOpener = null;
  // 内容が変わらないときは作り直さない（押している途中のボタンが消えないように）
  function openPanel(kind, html) {
    if (!panel.hidden && panel.dataset.kind === kind && panel.dataset.html === html) return;
    if (panel.hidden) panelOpener = document.activeElement;
    panel.dataset.kind = kind;
    panel.dataset.html = html;
    panel.innerHTML = `<button type="button" class="railmap__panel-close" aria-label="閉じる">${icon('icon-close')}</button>${html}`;
    panel.hidden = false;
  }
  function closePanel() {
    panel.hidden = true;
    panel.dataset.html = '';
    const back = panelOpener && panelOpener !== document.body && document.contains(panelOpener) ? panelOpener : svg;
    back.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!panel.hidden) { closePanel(); return; }
    if (frame.classList.contains('is-full')) root.querySelector('[data-act="full"]').click();
  });
  panel.addEventListener('click', (e) => {
    if (e.target.closest('.railmap__panel-close')) { closePanel(); return; }
    const fareBtn = e.target.closest('[data-fare]');
    if (fareBtn) {
      ctx.bus.emit('fare:set', { [fareBtn.dataset.fare]: fareBtn.dataset.station });
      ctx.toast(`${STATION_NAME[fareBtn.dataset.station]}駅を運賃案内の${fareBtn.dataset.fare === 'from' ? '乗る駅' : '降りる駅'}にしました`);
    }
  });

  function renderTrainPanel(focus = true) {
    if (!state) return;
    const { run } = state;
    let where;
    if (state.kind === 'moving') where = `${STATION_NAME[state.from]}〜${STATION_NAME[state.to]}`;
    else if (state.kind === 'layover') where = `${STATION_NAME[state.at]}駅で折り返し待ち`;
    else where = `${STATION_NAME[state.at]}駅に停車中`;
    const status = run.isDemo ? 'unknown' : dayInfo.status;
    const nextRun = state.kind === 'layover' ? state.next : run;
    const html = `
      <p class="panel__kicker">車両形式</p>
      <h3 class="panel__title">9000形 <span class="panel__sub">2両編成</span></h3>
      <div class="panel__row">${statusBadge(status, true)}${run.isDemo ? demoNote() : ''}</div>
      <dl class="panel__dl">
        <dt>推定の走行区間</dt><dd>${escapeHTML(where)}</dd>
        <dt>進行方向</dt><dd>${nextRun.dirLabel ? escapeHTML(nextRun.dirLabel) : `${escapeHTML(STATION_NAME[nextRun.to])}行き`}</dd>
        <dt>この列車</dt><dd class="tabular">${toHHMM(nextRun.dep)} ${escapeHTML(STATION_NAME[nextRun.from])}発 → ${toHHMM(nextRun.arr)} ${escapeHTML(STATION_NAME[nextRun.to])}着</dd>
      </dl>
      <p class="panel__note">時刻表に基づく推定位置です。遅れや運休は反映されません。</p>
      <a class="btn panel__btn" href="#story-section">車両の詳細を見る</a>`;
    openPanel('train', html);
    if (focus) focusPanel();
  }
  const focusPanel = () => panel.querySelector('.railmap__panel-close')?.focus({ preventScroll: true });

  function tapTrain() {
    if (!reduceMotion.matches) {
      trainBody.classList.remove('is-hop');
      sparkle.classList.remove('is-on');
      // 連続で押してもアニメーションをやり直せるようにする
      void trainBody.getBoundingClientRect();
      trainBody.classList.add('is-hop');
      sparkle.classList.add('is-on');
      setTimeout(() => { trainBody.classList.remove('is-hop'); sparkle.classList.remove('is-on'); }, TAP_MOTION_MS + 80);
    } else {
      train.classList.add('is-selected');
      setTimeout(() => train.classList.remove('is-selected'), 1200);
    }
    renderTrainPanel();
  }

  function stationPanel(id) {
    const st = geo.stations.find((s) => s.id === id);
    const times = runs.filter((r) => r.stops).flatMap((r) => r.stops.filter((s) => s.stationId === id && s.stationId !== r.to)
      .map((s) => ({ min: s.min, to: r.to, isDemo: r.isDemo })));
    // 駅ごとの時刻がない特別ダイヤ（イベント列車）は、始発駅にだけ発車時刻を出す
    const events = runs.filter((r) => !r.stops && r.from === id);
    const eventList = events.map((r) => `<li>${toHHMM(r.dep)} 発　${escapeHTML(r.name)}</li>`).join('');
    const list = times.length || events.length
      ? `<ul class="panel__times tabular">${eventList}${times.map((t) => `<li>${toHHMM(t.min)} 発 → ${escapeHTML(STATION_NAME[t.to])}行き</li>`).join('')}</ul>${times.some((t) => t.isDemo) ? demoNote('デモ表示の時刻です') : ''}`
      : `<p class="muted">${runs.some((r) => !r.stops) ? '特別ダイヤのため、この駅の時刻は表示していません。' : '本日、この駅を出る9000形の運行はありません（または情報未確認）。'}</p>`;
    const near = (ctx.data.spots ?? []).filter((s) => s.nearestStationId === id);
    openPanel('station', `
      <p class="panel__kicker">駅</p>
      <h3 class="panel__title">${escapeHTML(st.name)}</h3>
      <p class="panel__label">本日この駅を出る9000形</p>
      ${list}
      ${near.length ? `<p class="panel__label">近くの見どころ</p><p>${near.map((s) => escapeHTML(s.name)).join('、')}</p>` : ''}
      <div class="panel__actions">
        <button type="button" class="btn" data-fare="from" data-station="${escapeHTML(id)}">ここから乗る（運賃）</button>
        <button type="button" class="btn" data-fare="to" data-station="${escapeHTML(id)}">ここで降りる（運賃）</button>
      </div>`);
  }

  function spotPanel(id) {
    const spot = (ctx.data.spots ?? []).find((s) => s.id === id);
    if (!spot) return;
    const photo = spot.photo
      ? `<img class="panel__photo" src="${escapeHTML(spot.photo)}" alt="${escapeHTML(spot.name)}">`
      : `<figure class="panel__photo panel__photo--placeholder"><img src="${spriteURL(spot.sprite)}" alt=""><figcaption>写真は準備中です（イラストは地図用のイメージ）</figcaption></figure>`;
    openPanel('spot', `
      <p class="panel__kicker">沿線の見どころ</p>
      <h3 class="panel__title">${escapeHTML(spot.name)}</h3>
      ${photo}
      <p>${escapeHTML(spot.description)}</p>
      <dl class="panel__dl">
        <dt>最寄り駅</dt><dd>${escapeHTML(STATION_NAME[spot.nearestStationId] ?? '')}駅</dd>
        <dt>行き方</dt><dd>${escapeHTML(spot.access)}</dd>
      </dl>
      ${spot.url ? `<a class="btn panel__btn" href="${escapeHTML(spot.url)}" target="_blank" rel="noopener">公式情報を見る ${icon('icon-external')}</a>` : ''}`);
  }

  const activate = (target) => {
    if (moved) return;
    if (target.closest('.train')) tapTrain();
    else if (target.closest('.station')) { stationPanel(target.closest('.station').dataset.station); focusPanel(); }
    else if (target.closest('.spot-marker')) { spotPanel(target.closest('.spot-marker').dataset.spot); focusPanel(); }
  };
  svg.addEventListener('click', (e) => activate(e.target));
  svg.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target !== svg) { e.preventDefault(); moved = false; activate(e.target); }
  });

  ctx.bus.on('spot:select', ({ id }) => {
    const s = spots.find((x) => x.spot.id === id);
    if (!s) return;
    const p = spotPoint(s.spot);
    fitRect({ x: p.x - fit.w / 5, y: p.y - fit.h / 5, w: fit.w / 2.5, h: fit.h / 2.5 });
    spotPanel(id);
  });

  refreshDay(jstNow().date);
  applyView();
  loop();
}
