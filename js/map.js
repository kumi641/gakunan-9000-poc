// 鳥瞰絵地図。地面（地形・田畑・線路）は奥へ傾けて描き、建物・駅・列車は立てて置く。情報はパネル(HTML)で出す
import {
  STATION_NAME, getDayInfo, getRuns, escapeHTML, icon, toHHMM, nowJST,
} from './core.js?v=20261218e';
import { statusBadge, spriteURL, showToast } from './sections.js?v=20261218e';
import {
  EVENT_TITLE, TOAST_MESSAGE, ADD_TARGETS,
} from './calendar.js?v=20261218e';

const SVG_NS = 'http://www.w3.org/2000/svg';
// 地面の傾け方：空の高さ（枠の高さに対する割合）、奥行きの伸ばし方、地平線側と手前側の横の広がり
// 奥行きの伸ばしは枠の横長さに合わせる（縦長のスマホでは弱め、線路が小さくなりすぎないようにする）
const TILT = { sky: 0.12, stretchMin: 0.6, stretchMax: 1.45, stretchPerAspect: 0.9, topExt: 0.04, bottomExt: 0.3 };
// 電車と景色の絵は、実際の大きさ（m）に同じ倍率をかけて描く（大きさの関係をどの拡大率でも保つ）。
// 倍率は、全線表示で1両が carPxAtHome 前後に見えるように決め、拡大するほど小さくする（実物大より小さくはしない）
// 狭い画面では線路全体が短く見えるので、絵も同じ割合で小さくする（refWidth より狭いときだけ。最小 minFactor 倍）
const EXAG = { carPxAtHome: 14, falloff: 0.5, refWidth: 1000, minFactor: 0.62 };
const REAL_M = {
  car: 18, houses: 40, factory: 80, trees: 25, bamboo: 30, shop: 50, depot: 40, harbor: 70, bridge: 40, station: 30,
  temple: 40, spring: 50, kofun: 40, 'tree-row': 30, shrine: 12, boat: 18,
}; // 目安の大きさ（1両は約18m）
// 列車は線路に沿って置いた立体の箱（1両ずつ）。幅は線路の線の太さにそろえ、線の上に乗って見えるようにする
// 小物は全線表示では出さず、拡大すると少しずつ出す（全線表示では線路と大きな目印を主役にする）
const LOD_MIN_ZOOM = { trees: 1.4, 'tree-row': 1.4, shrine: 1.4, boat: 1.4 };
const LOD_FADE = 0.4; // この拡大率の幅で、透明から不透明にする
const FACTORY_LABEL_MIN_ZOOM = 1; // 工場の企業名を出し始める拡大率
const WIDE_SPRITES = new Set(['shop', 'depot', 'harbor', 'bridge', 'station', 'spring']); // 横長 3:2 の絵（ほかは正方形）
const TRACK_LINE_PX = 6.5; // css/map.css の .track-line の太さ（地面の上でのpx）
// ZOOM_MAX より近づいたときは、線路と列車を少しずつ太くする（近くで見ても棒のように細くならないように）
const trackScaleAt = (zoom) => Math.max(1, zoom / ZOOM_MAX) ** 0.5;
const CAR = { heightPerWidth: 0.95, gapRatio: 0.06 };
const CAR_COLOR = { side: '#E2622B', end: '#C9531F', roof: '#D8D1C4', band: '#FFF4E2', window: '#33434B', line: '#4A3426' };
const FUJI = { mapX: 0.6, heightPerSky: 1.9, sink: 0.82 }; // 空に置く富士山（地図を横に動かすと少しついてくる）
// 富士山の右手前に見える愛鷹山の山並み（実際は線路の北東。空の帯の中での位置は目安）
const ASHITAKA = { mapX: 0.8, heightPerSky: 0.6, widthPerHeight: 4.2, peakAt: 0.42 };
// 地面に書く名前（地図データにある川・JR線の名前だけ）。線路から少し離れた、空いている所を選ぶ
const PLACE_NAME = { rivers: 6, minGap: 150, riverPrefer: 75, jrPrefer: 110, minTrack: 40, minStation: 70, step: 20,
  area: { x0: 40, y0: 440, x1: 1560, y1: 1090 } };
// 空の色を変える時間帯。日の出・日の入りは、静岡のおおよその季節変化を式で近似（時）
const SUN = { rise: 5.55, set: 17.8, swing: 1.2 };
const DAY_PHASES = new Set(['morning', 'day', 'evening', 'night']);
const NIGHT_WINDOW = '#F2CF7A'; // 夕方・夜は窓にあかりを灯す
const DWELL_MIN = 0.5; // 途中駅の停車時間の仮定（時刻表は発車時刻のみ）
const ZOOM_MAX = 6; // 全線表示の何倍まで拡大できるか（自由に見るとき）
// 列車を追いかける表示：近づく拡大率、追いかけ中に寄れる上限、毎回どれだけ目標へ近づけるか
const FOLLOW = { zoom: 14, maxZoom: 24, ease: 0.25, settle: 0.005 };
// 絵どうし・絵と線路が重ならないように、置き場所を少しずらす。ずらせる距離（絵の幅に対する割合）と、
// それでも重なるときに小さくする下限。実在の場所（見どころ・工場）は消さず、景色の絵は消す
const AVOID = { trackPadPx: 6, gapPx: 2, stepRatio: 0.1, minStepPx: 3, realMaxShift: 0.9, sceneryMaxShift: 0.6, minScale: 0.4, scaleStep: 0.8 };
const DEFAULT_CONTENT = [0.1, 0.1, 0.9, 0.9]; // 絵の中で実際に描かれている範囲（左・上・右・下の割合）
const WHEEL_SENSITIVITY = 0.0015; // ホイール1目盛り（約100）でおよそ1.16倍
const BUTTON_ZOOM = 1.5;
// 列車の目印の吹き出し：大きさ（px）と、この拡大率までははっきり出し、hideZoom で消える
// stickyPx2：今の側を保つ重なりの差（px²）
const PIN = { w: 76, h: 34, tail: 7, gapPx: 4, fullZoom: 2, hideZoom: 4, stickyPx2: 60 };
const PIN_SIDES = ['above', 'below', 'right', 'left'];
// 列車の周りの輪の最小の大きさ（px）。全線表示で列車が小さいときも見つけやすく
const HALO_MIN = { rx: 24, ry: 13 };
const PIN_STATE_TEXT = { moving: '走行中', stopped: '停車中', layover: '折り返し待ち' };
// 吹き出しが重ならないようにする、地図の上に重ねた表示
const PIN_OBSTACLES = '.railmap__estimate, .railmap__state, .railmap__cartouche, .railmap__controls';
const TAP_MOTION_MS = 720;
const HINT_MS = 6000; // 操作の手がかりを出しておく時間
const FRAME_MS = 100; // 列車の位置を更新する間隔（実時間でなめらかに動かす）

const LABEL_DIR = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
const LABEL_SIDE = {
  yoshiwara: 'S', 'jatco-mae': 'E', 'yoshiwara-honcho': 'N', 'hon-yoshiwara': 'E', 'gakunan-harada': 'N',
  hina: 'S', 'gakunan-fujioka': 'N', sudo: 'S', kamiya: 'N', 'gakunan-e-o': 'N',
};
const DRAG_THRESHOLD_PX = 6;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const NARROW = window.matchMedia('(max-width: 759px)');

function el(name, attrs = {}, parent) {
  const node = document.createElementNS(SVG_NS, name);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  if (parent) parent.appendChild(node);
  return node;
}

const jstNow = nowJST;

// ---- 線路の折れ線を「道のり s」で扱う ----
// 線分 a-b が四角 r（left/top/right/bottom）と交わるか（Liang–Barsky）
function segHitsRect(a, b, r) {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    return true;
  };
  return clip(-dx, a.x - r.left) && clip(dx, r.right - a.x) && clip(-dy, a.y - r.top) && clip(dy, r.bottom - a.y);
}
const boxesOverlap = (r, b) => r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom;

// 日付（YYYY-MM-DD）と分から、空の時間帯を決める
// 発表や確認用に、空の時間帯を ?time=morning|day|evening|night で固定できる
const FORCE_TIME = new URLSearchParams(window.location.search).get('time');

function dayPhase(date, minutes) {
  const [y, m, d] = date.split('-').map(Number);
  const doy = (Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 86400000;
  const c = Math.cos((2 * Math.PI * (doy + 10)) / 365);
  const rise = SUN.rise + SUN.swing * c;
  const set = SUN.set - SUN.swing * c;
  const h = minutes / 60;
  if (h < rise - 0.5 || h >= set + 0.5) return 'night';
  if (h < rise + 1.5) return 'morning';
  if (h < set - 1) return 'day';
  return 'evening';
}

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
      if (lastEnded && lastEnded.to === run.from) return { kind: 'layover', run: lastEnded, s: stationS[lastEnded.to], at: lastEnded.to, next: run };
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


// ---- 傾けた鳥瞰の投影 ----
// 地面（地形・線路）は平らな SVG を CSS の matrix3d で奥へ傾ける。
// 建物・駅・列車などは傾けずに、投影した位置へ立てて置く（遠いほど小さく見える）。

// 単位正方形 (0,0)(1,0)(1,1)(0,1) を四角形 q へ写す射影変換（Heckbert の式）
function squareToQuad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2; const dx2 = x3 - x2; const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2; const dy2 = y3 - y2; const dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

function applyH(m, x, y) {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w, w };
}

function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h; const B = -(d * i - f * g); const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
    B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
    C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

export function init(root, ctx) {
  const { geo } = ctx.data;
  if (!geo?.track?.points?.length) {
    root.innerHTML = '<p class="muted railmap__loading">地図データを準備中です。</p>';
    return;
  }

  const [, , W, H] = geo.viewBox;
  const unit = W / 1600; // 素材の大きさの基準
  const mPerUnit = 111320 / geo.projection.scaleY; // 地図座標1単位あたりの実際の長さ（m）
  const metersToUnits = (m) => m / mPerUnit;
  const track = buildTrackIndex(geo.track.points);
  const stationS = Object.fromEntries(geo.stations.map((s) => [s.id, s.s]));
  const project = (lat, lon) => ({
    x: (lon - geo.projection.lonMin) * geo.projection.scaleX,
    y: (geo.projection.latMax - lat) * geo.projection.scaleY,
  });

  root.innerHTML = `
    <div class="railmap__frame">
      <div class="railmap__view">
        <div class="railmap__sky" aria-hidden="true">
          <svg class="railmap__cloud railmap__cloud--a" viewBox="0 0 64 32"><use href="assets/svg/B06_map_decor.svg#deco-cloud" width="64" height="32"></use></svg>
          <svg class="railmap__cloud railmap__cloud--b" viewBox="0 0 64 32"><use href="assets/svg/B06_map_decor.svg#deco-cloud" width="64" height="32"></use></svg>
          <img class="railmap__fuji" src="assets/map/A12_fuji_far.webp" alt="">
          <svg class="railmap__ridge" viewBox="0 0 420 100" preserveAspectRatio="none">
            <path class="railmap__ridge-fill" d="M0 100V80C38 72 72 55 110 46C136 40 152 23 176 18C196 14 206 26 224 30C252 37 270 31 294 41C332 55 372 67 420 77V100Z"></path>
            <path class="railmap__ridge-line" d="M0 80C38 72 72 55 110 46C136 40 152 23 176 18C196 14 206 26 224 30C252 37 270 31 294 41C332 55 372 67 420 77"></path>
          </svg>
          <span class="railmap__peak railmap__peak--fuji">富士山</span>
          <span class="railmap__peak railmap__peak--ashitaka">愛鷹山</span>
          <svg class="railmap__flock" viewBox="0 0 90 36">
            <use href="assets/svg/B06_map_decor.svg#deco-bird" x="0" y="12" width="26" height="16"></use>
            <use href="assets/svg/B06_map_decor.svg#deco-bird" x="30" y="0" width="22" height="13"></use>
            <use href="assets/svg/B06_map_decor.svg#deco-bird" x="58" y="16" width="20" height="12"></use>
          </svg>
        </div>
        <svg class="railmap__plane" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"></svg>
        <div class="railmap__haze" aria-hidden="true"></div>
        <div class="railmap__tint" aria-hidden="true"></div>
        <svg class="railmap__svg" role="group" aria-label="岳南電車の路線と9000形の推定位置の地図。左右の矢印キーで移動、プラスとマイナスで拡大縮小できます" tabindex="0"></svg>
        <div class="railmap__badges">
          <span class="railmap__estimate">${icon('icon-clock')}時刻表に基づく推定位置</span>
          <span class="railmap__state" id="railmap-state"></span>
        </div>
        <svg class="railmap__compass" aria-hidden="true"><use href="assets/svg/B06_map_decor.svg#deco-compass"></use></svg>
        <div class="railmap__ornament" aria-hidden="true">${['tl', 'tr', 'bl', 'br'].map((c) => `<svg class="railmap__corner railmap__corner--${c}" viewBox="0 0 40 40"><path d="M3 37V13Q3 3 13 3H37"></path><path d="M9 37V17Q9 9 17 9H37"></path><circle cx="9" cy="9" r="2.4"></circle></svg>`).join('')}</div>
        <div class="railmap__cartouche">
          <p class="railmap__title"><span class="railmap__title-sub">吉原 〜 岳南江尾</span>岳南電車 沿線案内図</p>
          <ul class="railmap__legend">
            <li><svg viewBox="0 0 16 16" aria-hidden="true"><circle class="legend__station" cx="8" cy="8" r="4.5"></circle></svg>駅</li>
            <li><svg viewBox="0 0 16 16" aria-hidden="true"><circle class="spot-marker__dot" cx="8" cy="8" r="6.5"></circle><use href="assets/svg/B04_icons.svg#icon-spot" x="3" y="3" width="10" height="10" class="spot-marker__icon"></use></svg>見どころ</li>
            <li><img src="assets/map/A05_factory_a.webp" alt="" width="18" height="18">工場</li>
            <li><svg viewBox="0 0 16 16" aria-hidden="true"><rect class="legend__train" x="1.5" y="5" width="13" height="6" rx="1.5"></rect></svg>9000形（推定位置）</li>
          </ul>
        </div>
        <p class="railmap__hint">指で動かせます。2本指で拡大<br>列車や駅を押すと、くわしく表示します</p>
      </div>
      <div class="railmap__controls">
        <button type="button" class="railmap__btn" data-act="follow" aria-label="列車に近づいて追いかける" aria-pressed="false">${icon('icon-train')}<span>列車</span></button>
        <button type="button" class="railmap__btn" data-act="in">${icon('icon-zoom-in')}<span>拡大</span></button>
        <button type="button" class="railmap__btn" data-act="out">${icon('icon-zoom-out')}<span>縮小</span></button>
        <button type="button" class="railmap__btn" data-act="reset" aria-label="全線を見わたす">${icon('icon-reset')}<span>全体</span></button>
        <button type="button" class="railmap__btn" data-act="full" aria-label="地図を大きく表示" aria-pressed="false">${icon('icon-fullscreen')}<span>大きく</span></button>
      </div>
    </div>
    <div class="railmap__panel" id="railmap-panel" hidden></div>`;

  const frame = root.querySelector('.railmap__frame');
  const viewEl = root.querySelector('.railmap__view');
  const plane = root.querySelector('.railmap__plane');
  const svg = root.querySelector('.railmap__svg'); // 立てて置く物の層（傾けない）
  const fuji = root.querySelector('.railmap__fuji');
  const ridge = root.querySelector('.railmap__ridge');
  const peakFuji = root.querySelector('.railmap__peak--fuji');
  const peakAshitaka = root.querySelector('.railmap__peak--ashitaka');
  const panel = root.querySelector('#railmap-panel');
  const stateEl = root.querySelector('#railmap-state');

  // ---- 地面: 地形 ----
  const defs = el('defs', {}, plane);
  const pat = el('pattern', { id: 'paper', patternUnits: 'userSpaceOnUse', width: 256, height: 256 }, defs);
  el('image', { href: 'assets/map/A01_paper_tile.webp', width: 256, height: 256 }, pat);
  const terrain = el('g', { class: 'layer layer-terrain' }, plane);
  el('rect', { x: -W, y: -H, width: W * 3, height: H * 3, fill: '#F2E3C6' }, terrain);
  el('rect', { x: -W, y: -H, width: W * 3, height: H * 3, fill: 'url(#paper)', opacity: 0.7 }, terrain);
  (geo.water ?? []).forEach((w) => el('path', { d: w.d, class: 'geo-water' }, terrain));
  const SEA_EDGE = [[-400, 1300], [0, 1290], [100, 1225], [200, 1192], [300, 1161], [400, 1153], [500, 1125], [600, 1117],
    [700, 1117], [800, 1128], [900, 1135], [1000, 1161], [1100, 1168], [1200, 1185], [1300, 1203], [1400, 1222],
    [1500, 1255], [1600, 1285], [2000, 1370]];
  el('path', { d: `M${SEA_EDGE.map(([x, y]) => `${x * unit} ${y * unit}`).join('L')}L${2000 * unit} ${H * 2}L${-400 * unit} ${H * 2}Z`, class: 'geo-sea' }, terrain);
  (geo.coast ?? []).forEach((c) => el('path', { d: c.d, class: 'geo-coast' }, terrain));
  (geo.roads ?? []).forEach((r) => el('path', { d: r.d, class: `geo-road geo-road--${r.kind ?? 'primary'}` }, terrain));
  (geo.rivers ?? []).forEach((r) => el('path', { d: r.d, class: 'geo-river' }, terrain));
  (geo.jr ?? []).forEach((r) => {
    el('path', { d: r.d, class: 'geo-jr-base' }, terrain);
    el('path', { d: r.d, class: 'geo-jr' }, terrain);
  });

  // 絵地図の小物。位置はおおまかな雰囲気で、実在の施設を示すものではない。
  // 地面に描くもの（波）は地面ごと傾け、立っているもの（木・煙突・船など）は立てて置く
  const DECOR_RATIO = {
    wave: 16 / 48, boat: 36 / 48, cloud: 32 / 64,
    bird: 24 / 40, 'tree-row': 32 / 60, shrine: 1, 'mountain-small': 32 / 96,
  };
  const GROUND_DECOR = new Set(['wave']);
  const DECOR = [
    ['mountain-small', 1440, 430, 190], ['mountain-small', 170, 455, 160],
    ['cloud', 290, 330, 96], ['cloud', 1240, 300, 110], ['cloud', 640, 250, 80],
    ['bird', 470, 360, 38], ['bird', 1110, 390, 30],
    ['tree-row', 420, 430, 64], ['tree-row', 1500, 600, 64], ['tree-row', 130, 590, 60],
    ['shrine', 1265, 505, 26],
    ['wave', 640, 1180, 52], ['wave', 900, 1205, 46], ['wave', 1170, 1232, 52], ['wave', 1400, 1262, 44],
    ['wave', 150, 1262, 46], ['wave', 820, 1255, 40],
    ['boat', 470, 1215, 52], ['boat', 1060, 1258, 44],
  ];
  const groundDecor = el('g', { class: 'layer layer-decor' }, plane);
  DECOR.filter(([id]) => GROUND_DECOR.has(id)).forEach(([id, x, y, w]) => {
    const h = w * DECOR_RATIO[id];
    el('use', {
      href: `assets/svg/B06_map_decor.svg#deco-${id}`, x: (x - w / 2) * unit, y: (y - h) * unit,
      width: w * unit, height: h * unit, class: `decor decor--${id}`,
    }, groundDecor);
  });
  // 海のきらめき（波打ち際から少し沖に、ゆっくり光る短い線）
  const seaEdgeY = (x) => {
    const i = SEA_EDGE.findIndex(([ex]) => ex >= x);
    const [x0, y0] = SEA_EDGE[Math.max(i - 1, 0)];
    const [x1, y1] = SEA_EDGE[Math.max(i, 1)];
    return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
  };
  const glints = el('g', { class: 'layer layer-glint' }, plane);
  for (let i = 0; i < 16; i += 1) {
    const x = 40 + i * 98 + (i % 3) * 19;
    const y = seaEdgeY(x) + 26 + ((i * 37) % 80);
    el('path', { d: `M${(x - 8) * unit} ${y * unit}h${16 * unit}`, class: 'sea-glint', style: `animation-delay: ${((i * 0.77) % 5).toFixed(2)}s` }, glints);
  }
  const bay = el('text', { x: 780 * unit, y: 1235 * unit, class: 'map-place' }, plane);
  bay.textContent = '駿河湾';

  // ---- 地面: 線路 ----
  const trackLayer = el('g', { class: 'layer layer-track' }, plane);
  el('path', { d: geo.track.d, class: 'track-casing' }, trackLayer);
  el('path', { d: geo.track.d, class: 'track-line' }, trackLayer);
  el('path', { d: geo.track.d, class: 'track-ties' }, trackLayer);

  // ---- 立てて置く物: 景観 ----
  // 名前は絵の下の層に書く（地面に書いた文字のように見せる）
  const nameLayer = el('g', { class: 'layer layer-names', 'aria-hidden': 'true' }, svg);
  const placeNames = (() => {
    const polylines = (d) => d.split('M').filter(Boolean).map((part) => part.replace(/Z/g, '').split('L')
      .map((p) => p.trim().split(/[ ,]+/).map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite)));
    const distToTrack = (x, y) => {
      let best = Infinity;
      for (let i = 1; i < track.points.length; i += 1) {
        const [ax, ay] = track.points[i - 1];
        const [bx, by] = track.points[i];
        const vx = bx - ax;
        const vy = by - ay;
        const t = Math.min(Math.max(((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1), 0), 1);
        best = Math.min(best, Math.hypot(x - ax - vx * t, y - ay - vy * t));
      }
      return best;
    };
    const { area } = PLACE_NAME;
    const pick = (d, prefer) => {
      let best = null;
      polylines(d).forEach((line) => {
        for (let i = 1; i < line.length; i += 1) {
          const [ax, ay] = line[i - 1];
          const [bx, by] = line[i];
          const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / (PLACE_NAME.step * unit)));
          for (let k = 0; k <= n; k += 1) {
            const x = ax + ((bx - ax) * k) / n;
            const y = ay + ((by - ay) * k) / n;
            if (x < area.x0 * unit || x > area.x1 * unit || y < area.y0 * unit || y > area.y1 * unit) continue;
            const dT = distToTrack(x, y);
            const dS = Math.min(...geo.stations.map((st) => Math.hypot(st.x - x, st.y - y)));
            if (dT < PLACE_NAME.minTrack * unit || dS < PLACE_NAME.minStation * unit) continue;
            const score = Math.abs(dT - prefer * unit);
            if (!best || score < best.score) best = { x, y, score };
          }
        }
      });
      return best;
    };
    const lineLength = (d) => polylines(d).reduce((sum, line) => sum + line.slice(1)
      .reduce((a, p, i) => a + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0), 0);
    const chosen = [];
    const add = (text, d, prefer, kind) => {
      const p = pick(d, prefer);
      if (!p || chosen.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < PLACE_NAME.minGap * unit)) return false;
      chosen.push({ text, kind, x: p.x, y: p.y });
      return true;
    };
    (geo.jr ?? []).forEach((r) => add(`JR${r.name}`, r.d, PLACE_NAME.jrPrefer, 'jr'));
    let rivers = 0;
    [...(geo.rivers ?? [])].filter((r) => r.name && !/暗渠/.test(r.name))
      .sort((a, b) => lineLength(b.d) - lineLength(a.d))
      .forEach((r) => { if (rivers < PLACE_NAME.rivers && add(r.name, r.d, PLACE_NAME.riverPrefer, 'river')) rivers += 1; });
    return chosen.map((c) => {
      const node = el('text', { class: `place-name place-name--${c.kind}`, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, nameLayer);
      node.textContent = c.text;
      return { ...c, node, size: c.kind === 'jr' ? 9.5 : 10.5 };
    });
  })();

  const billboardLayer = el('g', { class: 'layer layer-scenery', 'aria-hidden': 'true' }, svg);
  // { x, y, ratio, node, m（実際の幅 m。倍率をかける）または w（地図座標の幅。遠景の山や雲など倍率をかけない物） }
  const billboards = [];
  const addBillboard = (href, x, y, kind, ratio) => {
    const node = el('image', { href, class: 'sprite', preserveAspectRatio: 'xMidYMax meet' });
    const b = { x, y, m: REAL_M[kind] ?? REAL_M.houses, ratio, node, kind, href };
    billboards.push(b);
    return b;
  };
  const kindOf = (file) => (/houses/.test(file) ? 'houses' : 'trees');
  const offsetFromTrack = (s, dist) => {
    const p = pointAt(track, s);
    const a = headingAt(track, s, 20 * unit);
    return { x: p.x + Math.sin(a) * dist, y: p.y - Math.cos(a) * dist };
  };
  // [絵, 駅, 次の駅までの割合, 線路からの距離(地図座標)]。工場は実在の位置にだけ置く（下の「沿線の工場」）
  const SCENERY = [
    ['A02_houses_a', 'jatco-mae', 0.6, -70],
    ['A03_houses_b', 'yoshiwara-honcho', 0.5, 75],
    ['A04_houses_c', 'hon-yoshiwara', 0.6, -65],
    ['A02_houses_a', 'hina', 0.4, 70],
    ['A03_houses_b', 'sudo', 0.5, 75],
    ['A07_trees_broadleaf', 'kamiya', 0.5, -70],
    ['A08_trees_pine', 'gakunan-e-o', 0.4, -70],
    ['A04_houses_c', 'gakunan-e-o', 0.6, 75],
  ];
  const stationOrder = geo.stations.map((s) => s.id);
  SCENERY.forEach(([file, stId, frac, dist]) => {
    const i = stationOrder.indexOf(stId);
    const next = stationOrder[Math.min(i + 1, stationOrder.length - 1)];
    const s = stationS[stId] + (stationS[next] - stationS[stId]) * frac;
    const p = offsetFromTrack(s, dist * unit);
    addBillboard(`assets/map/${file}.webp`, p.x, p.y, kindOf(file), 1);
  });
  [['A02_houses_a', 790, 890],
    ['A03_houses_b', 920, 960], ['A04_houses_c', 380, 780], ['A03_houses_b', 560, 820]]
    .forEach(([file, x, y]) => addBillboard(`assets/map/${file}.webp`, x * unit, y * unit, kindOf(file), 1));
  // 遠景（山並み・雲・鳥）は地図の大きさのまま。木立・社・船は実際の大きさに倍率をかける
  const LANDSCAPE_DECOR = new Set(['mountain-small', 'cloud', 'bird']);
  DECOR.filter(([id]) => !GROUND_DECOR.has(id)).forEach(([id, x, y, w]) => {
    // <use> は外部の symbol を指すので、<image> ではなく <svg><use> で置く
    const node = el('svg', { class: `decor decor--${id}`, viewBox: `0 0 100 ${100 * DECOR_RATIO[id]}`, preserveAspectRatio: 'xMidYMax meet' });
    el('use', { href: `assets/svg/B06_map_decor.svg#deco-${id}`, width: 100, height: 100 * DECOR_RATIO[id] }, node);
    const b = LANDSCAPE_DECOR.has(id)
      ? { x: x * unit, y: y * unit, w: w * unit, ratio: DECOR_RATIO[id], node }
      : { x: x * unit, y: y * unit, m: REAL_M[id], ratio: DECOR_RATIO[id], node, kind: id };
    billboards.push(b);
  });

  // ---- 見どころ ----
  const spotPoint = (spot) => {
    const p = project(spot.lat, spot.lon);
    const [dx, dy] = spot.mapOffset ?? [0, 0];
    return { x: p.x + dx * unit, y: p.y + dy * unit };
  };
  const spots = (ctx.data.spots ?? []).map((spot) => {
    const p = spotPoint(spot);
    const b = addBillboard(spriteURL(spot.sprite), p.x, p.y, spot.sprite, WIDE_SPRITES.has(spot.sprite) ? 2 / 3 : 1);
    Object.assign(b, { always: true, priority: 3 });
    return { spot, b, ...p };
  });
  // ---- 沿線の工場（企業の公式情報で所在地を確かめたもの。位置は住所から求めた目安） ----
  const factories = (ctx.data.factories?.factories ?? []).map((factory) => {
    const p = project(factory.lat, factory.lon);
    const b = addBillboard(`assets/map/${factory.sprite}.webp`, p.x, p.y, 'factory', 1);
    b.m = factory.sizeM ?? REAL_M.factory;
    b.priority = 2;
    return { factory, b, ...p };
  });

  // 絵の中で実際に描かれている範囲（透明な余白を除く）を、画像から一度だけ調べる
  const contentBox = new Map();
  [...new Set(billboards.filter((b) => b.href).map((b) => b.href))].forEach((href) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = Math.max(1, Math.round((64 * img.naturalHeight) / img.naturalWidth));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, c.width, c.height);
      const { data } = g.getImageData(0, 0, c.width, c.height);
      let [x0, y0, x1, y1] = [c.width, c.height, -1, -1];
      for (let y = 0; y < c.height; y += 1) {
        for (let x = 0; x < c.width; x += 1) {
          if (data[(y * c.width + x) * 4 + 3] > 60) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        }
      }
      if (x1 < 0) return;
      contentBox.set(href, [x0 / c.width, y0 / c.height, (x1 + 1) / c.width, (y1 + 1) / c.height]);
      if (view) render();
    };
    img.src = href;
  });

  // 奥（北）のものから描き、手前のものが重なるようにする（同じ位置なら置いた順）
  billboards.sort((a, b) => a.y - b.y).forEach((b) => billboardLayer.appendChild(b.node));

  const factoryLayer = el('g', { class: 'layer layer-factories' }, svg);
  factories.forEach((f) => {
    f.g = el('g', {
      class: 'factory-marker', tabindex: '0', role: 'button', 'aria-label': `工場：${f.factory.company} ${f.factory.plant}`, 'data-factory': f.factory.id,
    }, factoryLayer);
    f.hit = el('rect', { class: 'factory-marker__hit', fill: 'transparent' }, f.g);
    f.label = el('text', { class: 'factory-marker__label', 'text-anchor': 'middle' }, f.g);
    f.label.textContent = f.factory.company;
  });

  const spotLayer = el('g', { class: 'layer layer-spots' }, svg);
  spots.forEach((s) => {
    s.g = el('g', {
      class: 'spot-marker', tabindex: '0', role: 'button', 'aria-label': `見どころ：${s.spot.name}`, 'data-spot': s.spot.id,
    }, spotLayer);
    el('circle', { r: 9, class: 'spot-marker__dot' }, s.g);
    el('use', { href: 'assets/svg/B04_icons.svg#icon-spot', x: -6.5, y: -6.5, width: 13, height: 13, class: 'spot-marker__icon' }, s.g);
    s.label = el('text', { x: 12, y: 4, class: 'spot-marker__label' }, s.g);
    s.label.textContent = s.spot.name.replace(/（.*）/, '');
  });

  // ---- 駅 ----
  const stationLayer = el('g', { class: 'layer layer-stations' }, svg);
  const stationNodes = geo.stations.map((st) => {
    const [nx, ny] = LABEL_DIR[LABEL_SIDE[st.id] ?? 'N'];
    const g = el('g', {
      class: 'station', tabindex: '0', role: 'button', 'aria-label': `${st.name}駅`, 'data-station': st.id,
    }, stationLayer);
    const inner = el('g', {}, g);
    el('circle', { r: 16, class: 'station__hit', fill: 'transparent' }, inner); // 指で押しやすい当たり判定
    el('circle', { r: 5, class: 'station__ring' }, inner);
    el('circle', { r: 5, class: 'station__dot' }, inner);
    const label = el('g', { class: 'station__label' }, inner);
    const rect = el('rect', { rx: 3, ry: 3 }, label);
    const text = el('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central' }, label);
    text.textContent = st.name;
    return { st, g, inner, label, rect, text, nx, ny };
  });
  // 駅名の札の大きさは文字を測ってから決める（線路の外側に置く）
  requestAnimationFrame(() => {
    stationNodes.forEach((n) => {
      const bb = n.text.getBBox();
      const w = bb.width + 8;
      const h = bb.height + 4;
      const dist = 9 + Math.abs(n.nx) * (w / 2) + Math.abs(n.ny) * (h / 2);
      const cx = n.nx * dist;
      const cy = n.ny * dist;
      n.text.setAttribute('x', cx);
      n.text.setAttribute('y', cy);
      Object.entries({ x: cx - w / 2, y: cy - h / 2, width: w, height: h }).forEach(([k, v]) => n.rect.setAttribute(k, v));
    });
    if (view) render(); // 札の大きさが決まったので、重なりを見直す
  });

  // ---- 列車（斜めから見た2両編成の絵。右向きの絵を、進む向きに合わせて左右反転する） ----
  const trainLayer = el('g', { class: 'layer layer-train' }, svg);
  const train = el('g', {
    class: 'train', tabindex: '0', role: 'button', 'aria-label': '9000形（推定位置）。押すと詳しい情報を表示します', visibility: 'hidden',
  }, trainLayer);
  const halo = el('ellipse', { class: 'train__halo', rx: 1, ry: 1 }, train);
  const trainBody = el('g', { class: 'train__body' }, train);
  const trainFaces = el('g', { class: 'train__car' }, trainBody);
  const trainHit = el('ellipse', { class: 'train__hit', fill: 'transparent' }, trainBody); // 指で押しやすい当たり判定
  const sparkle = el('image', { href: 'assets/svg/B05_sparkle.svg', class: 'train__sparkle', opacity: 0 }, train);
  // 全線表示でも場所が分かる吹き出し。画面上で同じ大きさで、列車の上か下の空いている側に出す（近づくと消える）
  const pin = el('g', { class: 'train__pin', 'aria-hidden': 'true' }, train);
  const pinBox = el('rect', { x: -PIN.w / 2, width: PIN.w, height: PIN.h, rx: 6, ry: 6, class: 'train__pin-box' }, pin);
  const pinTail = el('path', { class: 'train__pin-tail' }, pin);
  const pinTitle = el('text', { x: 0, 'text-anchor': 'middle', class: 'train__pin-title' }, pin);
  pinTitle.textContent = '9000形';
  const pinSub = el('text', { x: 0, 'text-anchor': 'middle', class: 'train__pin-sub' }, pin);
  // 吹き出しの箱の左上（とがった先を原点 0,0 にしたときの位置）
  const pinBoxAt = (side) => {
    const { w, h, tail } = PIN;
    if (side === 'above') return { x: -w / 2, y: -(h + tail) };
    if (side === 'below') return { x: -w / 2, y: tail };
    if (side === 'right') return { x: tail, y: -h / 2 };
    return { x: -(w + tail), y: -h / 2 };
  };
  let pinSide = null;
  function shapePin(side) {
    if (pinSide === side) return;
    pinSide = side;
    const b = pinBoxAt(side);
    const t = PIN.tail;
    const base = { above: [[-t, -t - 1], [t, -t - 1]], below: [[-t, t + 1], [t, t + 1]], right: [[t + 1, -t], [t + 1, t]], left: [[-t - 1, -t], [-t - 1, t]] }[side];
    pinBox.setAttribute('x', b.x);
    pinBox.setAttribute('y', b.y);
    pinTail.setAttribute('d', `M${base[0].join(' ')}L${base[1].join(' ')}L0 0Z`);
    [pinTitle, pinSub].forEach((n) => n.setAttribute('x', b.x + PIN.w / 2));
    pinTitle.setAttribute('y', b.y + 15);
    pinSub.setAttribute('y', b.y + PIN.h - 6);
  }
  // 駅名の札・地図の上の表示・枠の外とどれだけ重なるか（画面の px²）
  function pinCrowding(box) {
    const area = (b) => Math.max(0, Math.min(box.right, b.right) - Math.max(box.left, b.left))
      * Math.max(0, Math.min(box.bottom, b.bottom) - Math.max(box.top, b.top));
    const obstacles = [...svg.querySelectorAll('.station__label rect'), ...root.querySelectorAll(PIN_OBSTACLES)]
      .map((n) => n.getBoundingClientRect());
    const v = viewEl.getBoundingClientRect();
    const outside = (box.right - box.left) * (box.bottom - box.top) - area(v);
    return obstacles.reduce((sum, b) => sum + area(b), 0) + outside * 2;
  }
  // 上・下・右・左のうち、いちばん空いている側に出す（同じくらいなら上を優先）。
  // 走っている間に左右へ行ったり来たりしないよう、今の側が少ししか負けていなければそのままにする
  function placePin(anchors) {
    const s = svg.getBoundingClientRect();
    const crowd = Object.fromEntries(PIN_SIDES.map((side) => {
      const a = anchors[side];
      const b = pinBoxAt(side);
      const left = s.left + a.x + b.x;
      const top = s.top + a.y + b.y;
      return [side, pinCrowding({ left, top, right: left + PIN.w, bottom: top + PIN.h })];
    }));
    const best = PIN_SIDES.reduce((m, side) => (crowd[side] < crowd[m] ? side : m));
    const side = pinSide && crowd[pinSide] <= crowd[best] + PIN.stickyPx2 ? pinSide : best;
    shapePin(side);
    pin.setAttribute('transform', `translate(${anchors[side].x} ${anchors[side].y})`);
  }

  // ---- 表示範囲 ----
  const fit = (() => {
    const pts = geo.track.points.concat(spots.map((s) => [s.x, s.y]));
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  })();
  // 動かせる範囲（地形や海が描かれている範囲。これより外は見せない）
  const bounds = { x: -250 * unit, y: -150 * unit, w: 2100 * unit, h: 1850 * unit };
  const clampIn = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

  let view = null; // 地面の SVG に表示している範囲（地図座標）
  let home = null; // 全線表示の範囲。これより縮小しない
  let geom = null; // 枠の大きさから決まる投影
  let lastSize = null;

  // 枠の大きさから、地面を傾ける投影を作る
  function buildGeom(fw, fh) {
    const sky = Math.min(Math.max(fh * TILT.sky, 34), 80);
    const pw = fw;
    const ph = (fh - sky) * Math.min(Math.max((fw / fh) * TILT.stretchPerAspect, TILT.stretchMin), TILT.stretchMax);
    const t = fw * TILT.topExt;
    const e = fw * TILT.bottomExt;
    const q = squareToQuad([[-t, sky], [fw + t, sky], [fw + e, fh], [-e, fh]]);
    const m = [q[0] / pw, q[1] / ph, q[2], q[3] / pw, q[4] / ph, q[5], q[6] / pw, q[7] / ph, q[8]];
    return { fw, fh, sky, pw, ph, m, inv: invert3(m) };
  }

  const toLocal = (mx, my, v = view) => ({ x: ((mx - v.x) / v.w) * geom.pw, y: ((my - v.y) / v.h) * geom.ph });
  // 地図座標 → 枠の中の画面座標。k は、その場所での「地図1単位あたりの画面px」
  function toScreen(mx, my, v = view) {
    const l = toLocal(mx, my, v);
    const p = applyH(geom.m, l.x, l.y);
    const p2 = applyH(geom.m, l.x + geom.pw / v.w, l.y);
    return { x: p.x, y: p.y, k: Math.hypot(p2.x - p.x, p2.y - p.y) };
  }
  // 画面座標（clientX/Y）→ 地図座標。空の部分を指したときは地平線の位置として扱う
  function toMap(clientX, clientY) {
    const r = viewEl.getBoundingClientRect();
    const sy = Math.max(clientY - r.top, geom.sky + 1);
    const l = applyH(geom.inv, clientX - r.left, sy);
    return { x: view.x + (l.x / geom.pw) * view.w, y: view.y + (l.y / geom.ph) * view.h };
  }

  // target（地図座標の四角）が、駅名の余白をとって枠に収まる最小の範囲を探す
  function viewFor(target) {
    const { fw, fh, sky, pw, ph } = geom;
    const mx = Math.min(56, fw * 0.12);
    const top = sky + Math.min(40, fh * 0.1);
    const bottom = fh - Math.min(30, fh * 0.08);
    const aspect = ph / pw;
    const cx = target.x + target.w / 2;
    const corners = (v) => [[target.x, target.y], [target.x + target.w, target.y],
      [target.x, target.y + target.h], [target.x + target.w, target.y + target.h]].map(([x, y]) => toScreen(x, y, v));
    // 幅 w のとき、上下の余白が釣り合うように y を決める
    const place = (w) => {
      const h = w * aspect;
      let lo = target.y - h;
      let hi = target.y + target.h;
      for (let i = 0; i < 30; i += 1) {
        const y = (lo + hi) / 2;
        const c = corners({ x: cx - w / 2, y, w, h });
        const topY = Math.min(c[0].y, c[1].y);
        const botY = Math.max(c[2].y, c[3].y);
        if (topY - top > bottom - botY) lo = y; else hi = y;
      }
      return { x: cx - w / 2, y: (lo + hi) / 2, w, h };
    };
    const fits = (v) => corners(v).every((p) => p.x >= mx && p.x <= fw - mx && p.y >= top && p.y <= bottom);
    let lo = target.w * 0.3;
    let hi = target.w * 8 + 1;
    for (let i = 0; i < 30; i += 1) {
      const w = (lo + hi) / 2;
      if (fits(place(w))) hi = w; else lo = w;
    }
    return place(hi);
  }

  // 全線表示。動かせる範囲に収まらない縦長の画面では、高さに合わせて横に動かす形にする
  function homeView() {
    const v = viewFor(fit);
    const aspect = geom.ph / geom.pw;
    const w = Math.min(v.w, bounds.w, bounds.h / aspect);
    const h = w * aspect;
    return {
      x: clampIn(v.x + (v.w - w) / 2, bounds.x, bounds.x + bounds.w - w),
      y: clampIn(v.y + (v.h - h) / 2, bounds.y, bounds.y + bounds.h - h),
      w, h,
    };
  }

  // 全線表示より縮小しない。横は動かせる範囲の中、縦は全線表示の範囲の中だけ（その外には何も描いていない）。
  // 拡大の上限は zoomAt で決める（追いかけ中は FOLLOW.maxZoom 倍まで）
  function clampView() {
    const w = Math.min(Math.max(view.w, home.w / FOLLOW.maxZoom), home.w);
    const h = w * (geom.ph / geom.pw);
    const cx = view.x + view.w / 2;
    const cy = view.y + view.h / 2;
    const top = Math.max(bounds.y, home.y);
    const bottom = Math.min(bounds.y + bounds.h, home.y + home.h);
    view = {
      x: clampIn(cx - w / 2, bounds.x, bounds.x + bounds.w - w),
      y: clampIn(cy - h / 2, top, bottom - h),
      w, h,
    };
  }

  function measure() {
    const r = viewEl.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    if (!geom || geom.fw !== r.width || geom.fh !== r.height) geom = buildGeom(r.width, r.height);
    return true;
  }

  function fitRect(target) {
    if (!measure()) { view = null; return; }
    home = homeView();
    view = target === fit ? { ...home } : viewFor(target);
    lastSize = { w: geom.fw, h: geom.fh };
    applyView();
  }

  function applyView() {
    if (!measure()) return;
    if (!view) { fitRect(fit); return; }
    if (lastSize && (lastSize.w !== geom.fw || lastSize.h !== geom.fh)) {
      // 枠の大きさが変わったら、全線表示を作り直し、拡大率と中心を保つ
      const zoom = home.w / view.w;
      const cx = view.x + view.w / 2;
      const cy = view.y + view.h / 2;
      home = homeView();
      const w = zoom <= 1.001 ? home.w : home.w / zoom;
      const h = w * (geom.ph / geom.pw);
      view = zoom <= 1.001 ? { ...home } : { x: cx - w / 2, y: cy - h / 2, w, h };
    }
    lastSize = { w: geom.fw, h: geom.fh };
    clampView();
    render();
  }

  function render() {
    const { m, pw, ph, fw, fh, sky } = geom;
    plane.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
    plane.style.width = `${pw}px`;
    plane.style.height = `${ph}px`;
    plane.style.setProperty('--track-scale', trackScaleAt(home.w / view.w).toFixed(3));
    plane.style.transform = `matrix3d(${m[0]},${m[3]},0,${m[6]},${m[1]},${m[4]},0,${m[7]},0,0,1,0,${m[2]},${m[5]},0,${m[8]})`;
    root.style.setProperty('--sky', `${sky}px`);

    // 遠くの富士山は空に置き、横の移動に少しだけついてくる（絵の横幅は高さの3倍）
    const fujiH = sky * FUJI.heightPerSky;
    const f = toScreen(W * FUJI.mapX, view.y, view);
    fuji.style.height = `${fujiH}px`;
    fuji.style.left = `${f.x - fujiH * 1.5}px`;
    fuji.style.top = `${sky - fujiH * FUJI.sink}px`;
    peakFuji.style.left = `${f.x - fujiH * 0.35}px`;
    peakFuji.style.top = `${sky * 0.2}px`;
    const a = toScreen(W * ASHITAKA.mapX, view.y, view);
    const ridgeH = sky * ASHITAKA.heightPerSky;
    const ridgeW = ridgeH * ASHITAKA.widthPerHeight;
    ridge.style.width = `${ridgeW}px`;
    ridge.style.height = `${ridgeH}px`;
    ridge.style.left = `${a.x - ridgeW * ASHITAKA.peakAt}px`;
    ridge.style.top = `${sky - ridgeH + 1}px`;
    peakAshitaka.style.left = `${a.x}px`;
    peakAshitaka.style.top = `${Math.max(sky - ridgeH - 2, 20)}px`; // 名前が枠の上に切れないように

    const zoom = home.w / view.w;
    exag = exaggeration();
    const shown = (p) => p.y > sky - 40 && p.y < fh + 200 && p.x > -200 && p.x < fw + 200;
    const items = billboards.map((b) => {
      const p = toScreen(b.x, b.y);
      const minZoom = b.always ? 0 : LOD_MIN_ZOOM[b.kind];
      const alpha = minZoom ? Math.min(Math.max((zoom - minZoom + LOD_FADE / 2) / LOD_FADE, 0), 1) : 1;
      const w = (b.m ? metersToUnits(b.m) * exag : b.w) * p.k;
      return { b, p, x: p.x, y: p.y, w, alpha, hidden: alpha === 0, offscreen: !shown(p) };
    });
    // 駅名や印は読みやすい大きさを保ち、奥ほど少しだけ小さくする
    const depth = (p) => 0.82 + 0.18 * Math.min(Math.max((p.y - sky) / (fh - sky), 0), 1);
    const markScale = (p) => depth(p) * Math.min(1 + (zoom - 1) * 0.08, 1.25);
    stationNodes.forEach((n) => {
      const p = toScreen(n.st.x, n.st.y);
      n.scale = markScale(p);
      n.g.setAttribute('transform', `translate(${p.x} ${p.y}) scale(${n.scale})`);
    });
    separateLabels();
    // 絵は、線路・駅・ほかの絵と重ならない場所に置く
    placeBillboards(items);
    items.forEach((it) => {
      const { b } = it;
      if (it.offscreen) it.hidden = true;
      b.dx = it.hidden ? 0 : it.x - it.p.x;
      b.dy = it.hidden ? 0 : it.y - it.p.y;
      if (it.hidden) { b.node.setAttribute('display', 'none'); return; }
      const h = it.w * b.ratio;
      b.node.removeAttribute('display');
      b.node.setAttribute('opacity', it.alpha);
      b.node.setAttribute('x', it.x - it.w / 2);
      b.node.setAttribute('y', it.y - h * 0.85);
      b.node.setAttribute('width', it.w);
      b.node.setAttribute('height', h);
    });
    spots.forEach((s) => {
      const p = toScreen(s.x, s.y);
      s.scale = markScale(p);
      s.g.setAttribute('transform', `translate(${p.x + (s.b.dx ?? 0)} ${p.y + (s.b.dy ?? 0)}) scale(${s.scale})`);
    });
    // 工場は絵の真下に企業名を出し、絵と名前の両方を押せるようにする
    const labelAlpha = Math.min(Math.max((zoom - FACTORY_LABEL_MIN_ZOOM + LOD_FADE / 2) / LOD_FADE, 0), 1);
    factories.forEach((f) => {
      const n = f.b.node;
      if (n.getAttribute('display') === 'none') { f.g.setAttribute('display', 'none'); return; }
      f.g.removeAttribute('display');
      const x = +n.getAttribute('x');
      const y = +n.getAttribute('y');
      const w = +n.getAttribute('width');
      const h = +n.getAttribute('height');
      const baseY = y + h * 0.85;
      f.label.setAttribute('x', x + w / 2);
      f.label.setAttribute('y', baseY + 11);
      f.label.setAttribute('opacity', labelAlpha);
      Object.entries({ x: x + w * 0.1, y: y + h * 0.2, width: w * 0.8, height: Math.max(h * 0.65 + 14, 24) }).forEach(([k, v]) => f.hit.setAttribute(k, v));
    });
    const labelBoxes = placeSpotLabels();
    hideCoveredFactoryLabels(labelBoxes);
    placePlaceNames(items, labelBoxes);
    updateTrain(true);
  }

  // 絵が線路・駅・ほかの絵に重ならないよう、優先度の高い絵から順に置き場所を決める。
  // 重なるときは線路から離れる向きを先に試しながら少しずつずらし、実在の場所の絵はそれでも無理なら小さくする。
  // 景色の絵は小さくせず、ずらしても重なるなら出さない。実在の場所も、小さくしても重なるときは出さない
  // 横に動かすだけのとき（拡大率・縦位置・枠の大きさが同じ）は、前回決めたずらし方を使い回す。
  // ずらした量は「その場所の地図1単位あたりのpx」で割って覚え、横に動いても同じ場所にずれるようにする
  let placeCache = null;
  function placeBillboards(items) {
    const key = [view.w, view.y, geom.fw, geom.fh, contentBox.size, exag, Math.round(view.x / (view.w / 2))].join('|');
    if (placeCache?.key !== key) {
      avoidOverlaps(items);
      placeCache = { key, by: new Map(items.map((it) => [it.b, { dx: (it.x - it.p.x) / it.p.k, dy: (it.y - it.p.y) / it.p.k, w: it.w / it.p.k, hidden: it.hidden }])) };
      return;
    }
    items.forEach((it) => {
      const c = placeCache.by.get(it.b);
      if (!c) return;
      Object.assign(it, { x: it.p.x + c.dx * it.p.k, y: it.p.y + c.dy * it.p.k, w: c.w * it.p.k, hidden: c.hidden });
    });
  }

  function avoidOverlaps(items) {
    const trackPad = AVOID.trackPadPx * trackScaleAt(home.w / view.w);
    const trackPts = track.points.map(([x, y]) => toScreen(x, y));
    // 駅名の札は絵の上に描くので、避ける対象は駅の丸印だけにする
    const stationRects = stationNodes.map((n) => {
      const p = toScreen(n.st.x, n.st.y);
      return { left: p.x - 9, top: p.y - 9, right: p.x + 9, bottom: p.y + 9 };
    });
    const placed = [];
    const rectOf = (it, x, y, scale) => {
      const w = it.w * scale;
      const h = w * it.b.ratio;
      const [cx0, cy0, cx1, cy1] = it.box;
      const left = x - w / 2;
      const top = y - h * 0.85;
      return { left: left + cx0 * w, top: top + cy0 * h, right: left + cx1 * w, bottom: top + cy1 * h };
    };
    const pad = (r, d) => ({ left: r.left - d, top: r.top - d, right: r.right + d, bottom: r.bottom + d });
    const nearestTrack = (x, y) => {
      let best = null;
      for (let i = 1; i < trackPts.length; i += 1) {
        const a = trackPts[i - 1];
        const b = trackPts[i];
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const t = Math.min(Math.max(((x - a.x) * vx + (y - a.y) * vy) / (vx * vx + vy * vy || 1), 0), 1);
        const px = a.x + vx * t;
        const py = a.y + vy * t;
        const d = Math.hypot(x - px, y - py);
        if (!best || d < best.d) best = { d, px, py, nx: -vy, ny: vx };
      }
      return best;
    };
    items.forEach((it) => { it.box = contentBox.get(it.b.href) ?? DEFAULT_CONTENT; });
    const near = (it) => it.p.x > -geom.fw && it.p.x < geom.fw * 2;
    items.forEach((it) => { if (!near(it)) it.hidden = true; });
    const order = items.filter((it) => !it.hidden).sort((p, q) => (q.b.priority ?? 0) - (p.b.priority ?? 0));
    order.forEach((it) => {
      const isReal = (it.b.priority ?? 0) >= 2;
      const reach = (w) => w * (isReal ? AVOID.realMaxShift : AVOID.sceneryMaxShift);
      // この絵の近くにある線路の区間だけを調べる
      const area = pad(rectOf(it, it.x, it.y, 1), reach(it.w) + trackPad);
      const segs = [];
      for (let i = 1; i < trackPts.length; i += 1) {
        const a = trackPts[i - 1];
        const b = trackPts[i];
        if (segHitsRect(a, b, area)) segs.push([a, b]);
      }
      const obstacles = [...stationRects, ...placed].filter((r) => r.left < area.right && area.left < r.right && r.top < area.bottom && area.top < r.bottom);
      const clear = (r) => {
        const rt = pad(r, trackPad);
        if (segs.some(([a, b]) => segHitsRect(a, b, rt))) return false;
        const rg = pad(r, AVOID.gapPx);
        return !obstacles.some((o) => rg.left < o.right && o.left < rg.right && rg.top < o.bottom && o.top < rg.bottom);
      };
      // 線路から離れる向き（絵の足元から一番近い線路への向きの反対）を先に試す
      const n = nearestTrack(it.x, it.y);
      let ax = n && n.d > 0.5 ? (it.x - n.px) / n.d : 0;
      let ay = n && n.d > 0.5 ? (it.y - n.py) / n.d : 1;
      if (n && n.d <= 0.5) { const l = Math.hypot(n.nx, n.ny) || 1; ax = n.nx / l; ay = n.ny / l; }
      const base = Math.atan2(ay, ax);
      const angles = [0, 0.785, -0.785, 1.571, -1.571, 2.356, -2.356, 3.142].map((a) => base + a);
      // 元の場所に近いほど優先し、同じ距離なら大きいままを優先する（実在の場所の絵だけ小さくする）
      const scales = [];
      for (let k = 1; k >= AVOID.minScale - 1e-6; k *= AVOID.scaleStep) scales.push(k);
      const maxD = reach(it.w);
      const step = Math.max(AVOID.minStepPx, it.w * AVOID.stepRatio);
      for (let d = 0; d <= maxD; d += step) {
        for (const scale of (isReal ? scales : [1])) {
          for (const ang of (d === 0 ? [0] : angles)) {
            const x = it.x + Math.cos(ang) * d;
            const y = it.y + Math.sin(ang) * d;
            const r = rectOf(it, x, y, scale);
            if (clear(r)) {
              Object.assign(it, { x, y, w: it.w * scale });
              placed.push(r);
              return;
            }
          }
        }
      }
      it.hidden = true; // どうしても重なるときは出さない（拡大すると場所が空いて出てくる。見どころの印と名前は残る）
    });
  }

  // 川・JR線の名前は、線路・駅名・見どころ・工場の名前・絵と重なるときは出さない（位置の計算だけで判定する）
  function placePlaceNames(items, labelBoxes) {
    const vr = viewEl.getBoundingClientRect();
    const toLocal = (b) => ({ left: b.left - vr.left, top: b.top - vr.top, right: b.right - vr.left, bottom: b.bottom - vr.top });
    const boxes = [
      ...labelBoxes.map(toLocal),
      ...factories.filter((f) => +f.label.getAttribute('opacity') > 0 && f.g.getAttribute('display') !== 'none')
        .map((f) => toLocal(f.label.getBoundingClientRect())),
      ...items.filter((it) => !it.hidden).map((it) => {
        const [c0, c1, c2, c3] = contentBox.get(it.b.href) ?? DEFAULT_CONTENT;
        const h = it.w * it.b.ratio;
        const left = it.x - it.w / 2;
        const top = it.y - h * 0.85;
        return { left: left + c0 * it.w, top: top + c1 * h, right: left + c2 * it.w, bottom: top + c3 * h };
      }),
    ];
    const trackPts = track.points.map(([x, y]) => toScreen(x, y));
    const placed = [];
    placeNames.forEach((n) => {
      const p = toScreen(n.x, n.y);
      const w = n.text.length * n.size * 1.12;
      const r = { left: p.x - w / 2 - 2, right: p.x + w / 2 + 2, top: p.y - n.size * 0.7, bottom: p.y + n.size * 0.7 };
      const off = r.left < 4 || r.right > geom.fw - 4 || r.top < geom.sky || r.bottom > geom.fh - 4;
      const blocked = off || boxes.some((b) => boxesOverlap(r, b)) || placed.some((b) => boxesOverlap(r, b))
        || trackPts.some((a, i) => i > 0 && segHitsRect(trackPts[i - 1], a, r));
      if (blocked) { n.node.setAttribute('display', 'none'); return; }
      placed.push(r);
      n.node.removeAttribute('display');
      n.node.setAttribute('x', p.x);
      n.node.setAttribute('y', p.y);
    });
  }

  // 見どころの名前は右に置き、重なるなら左へ、それでも重なるなら名前だけ隠す（印は残して押せる）。
  // 位置の読み取りは1回にまとめ、左側の位置は右側の位置から計算する（ドラッグ中の負荷を抑える）
  const overlaps = (r) => (b) => r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom;
  function placeSpotLabels() {
    spots.forEach((s) => {
      s.label.removeAttribute('opacity');
      s.label.setAttribute('x', 12);
      s.label.setAttribute('text-anchor', 'start');
    });
    const stationBoxes = [...svg.querySelectorAll('.station__label rect')].map((n) => n.getBoundingClientRect());
    const rights = spots.map((s) => s.label.getBoundingClientRect());
    const dots = spots.map((s) => s.g.querySelector('.spot-marker__dot').getBoundingClientRect());
    const placed = [];
    spots.forEach((s, i) => {
      const r = rights[i];
      const shift = r.width + 24 * s.scale;
      const left = { left: r.left - shift, right: r.right - shift, top: r.top, bottom: r.bottom };
      const free = (box) => !stationBoxes.some(overlaps(box)) && !placed.some(overlaps(box));
      if (free(r)) { placed.push(r); return; }
      if (free(left)) {
        s.label.setAttribute('x', -12);
        s.label.setAttribute('text-anchor', 'end');
        placed.push(left);
        return;
      }
      s.label.setAttribute('opacity', 0);
    });
    return [...stationBoxes, ...placed, ...dots];
  }

  // 工場の企業名が駅名や見どころと重なるときは、企業名のほうを隠す（駅と見どころを優先）
  function hideCoveredFactoryLabels(boxes) {
    const visible = factories.filter((f) => f.g.getAttribute('display') !== 'none' && +f.label.getAttribute('opacity') > 0);
    const rects = visible.map((f) => f.label.getBoundingClientRect());
    const placed = [];
    visible.forEach((f, i) => {
      const hit = overlaps(rects[i]);
      if (boxes.some(hit) || placed.some(hit)) f.label.setAttribute('opacity', 0);
      else placed.push(rects[i]);
    });
  }

  // 駅名の札が隣の札と重なるときだけ、札を線路から遠ざける向きへずらす
  function separateLabels() {
    const placed = [];
    stationNodes.forEach((n) => {
      n.label.removeAttribute('transform');
      const r = n.rect.getBoundingClientRect();
      const box = { l: r.left, r: r.right, t: r.top, b: r.bottom };
      let shift = 0;
      placed.forEach((a) => {
        const hit = box.l < a.r && a.l < box.r && box.t < a.b && a.t < box.b;
        if (!hit) return;
        let need = 0;
        if (n.ny < 0) need = box.b - a.t; else if (n.ny > 0) need = a.b - box.t;
        else if (n.nx > 0) need = a.r - box.l; else need = box.r - a.l;
        need += 2;
        shift += need;
        box.l += n.nx * need; box.r += n.nx * need; box.t += n.ny * need; box.b += n.ny * need;
      });
      if (shift) n.label.setAttribute('transform', `translate(${(n.nx * shift) / n.scale} ${(n.ny * shift) / n.scale})`);
      placed.push(box);
    });
  }

  // ---- 列車を追いかける表示（Mini Tokyo 3D のように、列車に近づいて一緒に動く） ----
  let follow = false;
  let followW = null; // 近づく途中の目標の幅。届いたら null（以後は利用者の拡大率のまま）
  let trainCenter = null; // 編成の真ん中（地図座標）
  function setFollow(on) {
    if (on && !trainCenter) { showToast('いまは走っている列車がありません'); return; }
    follow = on;
    followW = on ? home.w / FOLLOW.zoom : null;
    const btn = root.querySelector('[data-act="follow"]');
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('aria-label', on ? '列車の追いかけをやめる' : '列車に近づいて追いかける');
    frame.classList.toggle('is-following', on);
    if (on) followStep();
  }
  // 列車が地面の真ん中に来るように、少しずつ表示範囲を動かす（動きを減らす設定ではすぐに移す）
  function followStep() {
    if (!trainCenter) { setFollow(false); return; }
    const ease = reduceMotion.matches ? 1 : FOLLOW.ease;
    if (followW) {
      const c = center();
      const w = view.w + (followW - view.w) * ease;
      const f = view.w / w;
      view = { x: c.x - (c.x - view.x) / f, y: c.y - (c.y - view.y) / f, w, h: view.h / f };
      if (Math.abs(w - followW) / followW < FOLLOW.settle) followW = null;
    }
    const c = center();
    view.x += (trainCenter.x - c.x) * ease;
    view.y += (trainCenter.y - c.y) * ease;
    applyView();
  }

  // 電車と景色の絵に共通でかける倍率。全線表示での画面の真ん中あたりの縮尺から決める
  let exag = 1;
  function exaggeration() {
    const zoom = home.w / view.w;
    const r = viewEl.getBoundingClientRect();
    const c = toMap(r.left + r.width / 2, r.top + (geom.sky + geom.fh) / 2);
    const kHome = toScreen(c.x, c.y).k / zoom; // 全線表示での「地図1単位あたりの画面px」
    const widthFactor = Math.min(Math.max(Math.sqrt(geom.fw / EXAG.refWidth), EXAG.minFactor), 1);
    const eHome = (EXAG.carPxAtHome * widthFactor) / (metersToUnits(REAL_M.car) * kHome);
    return Math.max(1, eHome * zoom ** -EXAG.falloff);
  }

  function zoomAt(factor, cx, cy) {
    const minW = follow ? home.w / FOLLOW.maxZoom : Math.min(view.w, home.w / ZOOM_MAX);
    const newW = Math.min(Math.max(view.w / factor, minW), home.w);
    if (follow) followW = null; // 追いかけ中に拡大・縮小したら、その大きさのまま追う
    const f = view.w / newW;
    view = { x: cx - (cx - view.x) / f, y: cy - (cy - view.y) / f, w: view.w / f, h: view.h / f };
    applyView();
  }
  // 画面の中央（地面の部分の真ん中）にある地図上の点
  const center = () => {
    const r = viewEl.getBoundingClientRect();
    return toMap(r.left + r.width / 2, r.top + (geom.sky + geom.fh) / 2);
  };

  // ドラッグ・ピンチ（つかんだ地点が指の下に残るように動かす）
  const pointers = new Map();
  let pinch = null;
  let moved = false;
  let downAt = null;
  let grab = null;
  const hint = root.querySelector('.railmap__hint');
  viewEl.addEventListener('pointerdown', () => hint.classList.add('is-hidden'), { once: true });
  setTimeout(() => hint.classList.add('is-hidden'), HINT_MS);
  viewEl.addEventListener('pointerdown', (e) => {
    if (!view) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    downAt = { x: e.clientX, y: e.clientY };
    grab = toMap(e.clientX, e.clientY);
    moved = false;
    if (pointers.size === 2) {
      const [p1, p2] = [...pointers.values()];
      pinch = { dist: Math.hypot(p1.x - p2.x, p1.y - p2.y) };
    }
  });
  viewEl.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (downAt && Math.hypot(cur.x - downAt.x, cur.y - downAt.y) > DRAG_THRESHOLD_PX) moved = true;
    // 指が離れた直後などで取り込めなくても、移動そのものは続ける
    if (moved && !viewEl.hasPointerCapture(e.pointerId)) { try { viewEl.setPointerCapture(e.pointerId); } catch { /* 取り込めなくても動作に支障はない */ } }
    pointers.set(e.pointerId, cur);
    if (pointers.size === 1 && grab) {
      if (follow && moved) setFollow(false);
      const now = toMap(cur.x, cur.y);
      // 縦の移動は clampView で全線表示の範囲に収める（迷子にならないように）
      view.x += grab.x - now.x;
      view.y += grab.y - now.y;
      applyView();
    } else if (pointers.size === 2 && pinch) {
      const [p1, p2] = [...pointers.values()];
      const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      const mid = toMap((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
      zoomAt(dist / pinch.dist, mid.x, mid.y);
      pinch.dist = dist;
    }
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    // 2本指から1本指に戻ったときは、残った指の位置でつかみ直す
    const rest = [...pointers.values()][0];
    grab = rest ? toMap(rest.x, rest.y) : null;
  };
  viewEl.addEventListener('pointerup', endPointer);
  viewEl.addEventListener('pointercancel', endPointer);
  viewEl.addEventListener('wheel', (e) => {
    if (!view) return;
    // 行単位・ページ単位のスクロールも px に直し、1回の操作で急に大きく変わらないよう抑える
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    if (dy > 0 && view.w >= home.w * 0.999) return;
    e.preventDefault();
    const p = toMap(e.clientX, e.clientY);
    const factor = Math.min(Math.max(Math.exp(-dy * WHEEL_SENSITIVITY), 1 / 1.25), 1.25);
    zoomAt(factor, p.x, p.y);
  }, { passive: false });
  svg.addEventListener('keydown', (e) => {
    if (e.target !== svg) return;
    const step = view.w * 0.1;
    const keys = {
      ArrowLeft: () => { setFollow(false); view.x -= step; applyView(); },
      ArrowRight: () => { setFollow(false); view.x += step; applyView(); },
      ArrowUp: () => { setFollow(false); view.y -= view.h * 0.1; applyView(); },
      ArrowDown: () => { setFollow(false); view.y += view.h * 0.1; applyView(); },
      '+': () => zoomAt(1.3, center().x, center().y),
      '=': () => zoomAt(1.3, center().x, center().y),
      '-': () => zoomAt(1 / 1.3, center().x, center().y),
      0: () => { setFollow(false); fitRect(fit); },
    };
    if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
  });

  root.querySelector('.railmap__controls').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const c = center();
    if (btn.dataset.act === 'in') zoomAt(BUTTON_ZOOM, c.x, c.y);
    if (btn.dataset.act === 'out') zoomAt(1 / BUTTON_ZOOM, c.x, c.y);
    if (btn.dataset.act === 'reset') { setFollow(false); fitRect(fit); }
    if (btn.dataset.act === 'follow') setFollow(!follow);
    if (btn.dataset.act === 'full') {
      const on = !frame.classList.contains('is-full');
      frame.classList.toggle('is-full', on);
      document.body.classList.toggle('has-full-map', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', on ? '地図を元の大きさに戻す' : '地図を大きく表示');
      btn.innerHTML = on ? `${icon('icon-close')}<span>閉じる</span>` : `${icon('icon-fullscreen')}<span>大きく</span>`;
      root.classList.toggle('is-full', on);
      requestAnimationFrame(() => { if (follow) applyView(); else fitRect(fit); });
    }
  });
  new ResizeObserver(() => applyView()).observe(viewEl);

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

  // 1両を、線路上の2点（前端 sFront・後端 sBack）を結ぶ立体の箱として描く。
  // 地面の4隅を投影し、その上に高さを足して側面と屋根を作る（遠い面から順に描く）
  function drawCar(sFront, sBack, len, width, isLead) {
    const windowColor = frame.dataset.time === 'night' || frame.dataset.time === 'evening' ? NIGHT_WINDOW : CAR_COLOR.window;
    const f = pointAt(track, sFront);
    const b = pointAt(track, sBack);
    const d = Math.hypot(f.x - b.x, f.y - b.y) || 1;
    const ux = (f.x - b.x) / d;
    const uy = (f.y - b.y) / d;
    const hw = width / 2;
    const ground = [[b, -1], [f, -1], [f, 1], [b, 1]].map(([p, side]) => toScreen(p.x - uy * hw * side, p.y + ux * hw * side));
    const mid = toScreen((f.x + b.x) / 2, (f.y + b.y) / 2);
    const h = width * CAR.heightPerWidth * mid.k;
    const up = (p, v) => ({ x: p.x, y: p.y - h * v });
    const lerp = (p, q, u) => ({ x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u });
    const pts = (list) => list.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    // 面の上の四角（u: 横の割合、v: 高さの割合）
    const patch = (p1, p2, u0, u1, v0, v1) => pts([up(lerp(p1, p2, u0), v0), up(lerp(p1, p2, u1), v0), up(lerp(p1, p2, u1), v1), up(lerp(p1, p2, u0), v1)]);
    // 側面: 0=右側(後→前) 1=前面 2=左側 3=後面
    const faces = [0, 1, 2, 3].map((i) => {
      const p1 = ground[i];
      const p2 = ground[(i + 1) % 4];
      const isLong = i % 2 === 0;
      let deco = `<polygon class="car__face" fill="${isLong ? CAR_COLOR.side : CAR_COLOR.end}" points="${pts([p1, p2, up(p2, 1), up(p1, 1)])}"/>`;
      if (isLong) {
        deco += `<polygon fill="${CAR_COLOR.band}" points="${patch(p1, p2, 0, 1, 0.26, 0.38)}"/>`;
        [[0.07, 0.3], [0.38, 0.62], [0.7, 0.93]].forEach(([u0, u1]) => { deco += `<polygon fill="${windowColor}" points="${patch(p1, p2, u0, u1, 0.52, 0.8)}"/>`; });
      } else {
        deco += `<polygon fill="${CAR_COLOR.band}" points="${patch(p1, p2, 0, 1, 0.26, 0.38)}"/>`;
        if (i === 1 && isLead) deco += `<polygon fill="${windowColor}" points="${patch(p1, p2, 0.12, 0.88, 0.5, 0.82)}"/>`;
      }
      return { y: (p1.y + p2.y) / 2, deco };
    }).sort((a, z) => a.y - z.y);
    const shadow = `<polygon class="car__shadow" points="${pts(ground.map((p) => ({ x: p.x, y: p.y + 1.5 })))}"/>`;
    const roof = `<polygon class="car__roof" fill="${CAR_COLOR.roof}" points="${pts(ground.map((p) => up(p, 1)))}"/>`;
    return {
      html: `<g class="car">${shadow}${faces.map((x) => x.deco).join('')}${roof}</g>`,
      cx: mid.x,
      cy: mid.y,
      topY: Math.min(...ground.map((p) => p.y - h)),
    };
  }

  function updateTrain(force = false) {
    if (!view) return;
    const now = jstNow();
    if (now.date !== today) refreshDay(now.date);
    state = trainState(runs, now.minutes, stationS);
    const phase = DAY_PHASES.has(FORCE_TIME) ? FORCE_TIME : dayPhase(now.date, now.minutes);
    if (frame.dataset.time !== phase) frame.dataset.time = phase;
    const stoppedAt = state && state.kind !== 'moving' ? state.at : null;
    const nextAt = state && state.kind === 'moving' ? state.to : null; // 走行中は次に着く駅
    stationNodes.forEach((n) => {
      n.g.classList.toggle('is-stopped', n.st.id === stoppedAt);
      n.g.classList.toggle('is-next', n.st.id === nextAt);
    });
    const hasTrackRuns = runs.some((r) => r.stops);

    let text = '';
    if (!hasTrackRuns) {
      if (dayInfo.status === 'alert') text = '遅れなどのため位置は表示しません';
      else text = dayInfo.status === 'confirmed' ? '特別ダイヤのため位置は表示しません' : '本日は9000形の運行予定はありません';
    } else if (!state) {
      const next = runs.find((r) => r.stops && r.dep > now.minutes);
      text = next ? `いまは走行していません（次は ${toHHMM(next.dep)} ${STATION_NAME[next.from]}発）` : '本日の運行は終了しました';
    } else {
      if (state.kind === 'moving') text = `走行中・${STATION_NAME[state.run.to]}行き`;
      else if (state.kind === 'layover') text = `${STATION_NAME[state.at]}駅で折り返し待ち`;
      else text = `${STATION_NAME[state.at]}駅に停車中`;
    }
    const stateHTML = escapeHTML(text);
    if (force || stateEl.dataset.html !== stateHTML) { stateEl.innerHTML = stateHTML; stateEl.dataset.html = stateHTML; }

    if (!state) {
      trainCenter = null;
      train.setAttribute('visibility', 'hidden');
      if (panel.dataset.kind === 'train' && !panel.hidden) {
        openPanel('train', `<p class="panel__kicker">車両形式</p><h3 class="panel__title">9000形</h3><p>${escapeHTML(text)}</p>`);
      }
      return;
    }
    train.setAttribute('visibility', 'visible');

    // 下り（吉原→岳南江尾）は s が増える向き、上りは減る向き。折り返し待ちは次に走る向きで描く
    const dirRun = state.kind === 'layover' && state.next ? state.next : state.run;
    const sign = stationS[dirRun.to] >= stationS[dirRun.from] ? 1 : -1;
    const headPt = pointAt(track, state.s);
    const head = toScreen(headPt.x, headPt.y);
    // 1両の長さは景色の絵と同じ倍率で決める。幅は線路の線の太さにそろえる
    const len = metersToUnits(REAL_M.car) * exag;
    const width = TRACK_LINE_PX * trackScaleAt(home.w / view.w) * (view.w / geom.pw);
    const lenPx = len * head.k;
    const gap = len * CAR.gapRatio;
    const total = len * 2 + gap;
    // 先頭が state.s に来るように置き、編成が線路の端からはみ出さないようにする
    let front = state.s;
    front = Math.min(Math.max(front, sign > 0 ? total : 0), sign > 0 ? track.length : track.length - total);
    trainCenter = pointAt(track, front - (sign * total) / 2);
    const cars = [front, front - sign * (len + gap)].map((carFront, i) => ({ carFront, isLead: i === 0 }));
    let html = '';
    let cx = 0;
    let cy = 0;
    let topY = Infinity;
    cars.forEach(({ carFront, isLead }) => {
      const car = drawCar(carFront, carFront - sign * len, len, width, isLead);
      html += car.html;
      cx += car.cx / 2;
      cy += car.cy / 2;
      topY = Math.min(topY, car.topY);
    });
    if (trainFaces.dataset.html !== html) { trainFaces.innerHTML = html; trainFaces.dataset.html = html; }
    const tPx = lenPx * 2;
    Object.entries({ cx, cy: cy - lenPx * 0.15, rx: Math.max(tPx * 0.6, 26), ry: Math.max(tPx * 0.32, 22) }).forEach(([k, v]) => trainHit.setAttribute(k, v));
    halo.setAttribute('cx', cx);
    halo.setAttribute('cy', cy);
    const haloRx = Math.max(tPx * 0.55, HALO_MIN.rx);
    const haloRy = Math.max(tPx * 0.22, HALO_MIN.ry);
    halo.setAttribute('rx', haloRx);
    halo.setAttribute('ry', haloRy);
    train.classList.toggle('is-moving', state.kind === 'moving');
    const zoom = home.w / view.w;
    const pinAlpha = Math.min(Math.max((PIN.hideZoom - zoom) / (PIN.hideZoom - PIN.fullZoom), 0), 1);
    pin.setAttribute('visibility', pinAlpha > 0 ? 'visible' : 'hidden');
    pin.setAttribute('opacity', pinAlpha.toFixed(2));
    if (pinAlpha > 0) {
      placePin({
        above: { x: cx, y: Math.min(topY, cy - haloRy) - PIN.gapPx },
        below: { x: cx, y: cy + haloRy + PIN.gapPx },
        right: { x: cx + haloRx + PIN.gapPx, y: cy },
        left: { x: cx - haloRx - PIN.gapPx, y: cy },
      });
    }
    const pinText = PIN_STATE_TEXT[state.kind] ?? '';
    if (pinSub.textContent !== pinText) pinSub.textContent = pinText;
    const sp = 22;
    sparkle.setAttribute('x', cx - sp / 2);
    sparkle.setAttribute('y', topY - sp);
    sparkle.setAttribute('width', sp);
    sparkle.setAttribute('height', sp);
    if (panel.dataset.kind === 'train' && !panel.hidden) renderTrainPanel(false);
  }

  function loop() {
    updateTrain();
    if (follow) followStep();
    setTimeout(loop, FRAME_MS);
  }

  // ---- レイヤー6: 情報パネル ----
  let panelOpener = null;
  // 内容が変わらないときは作り直さない（押している途中のボタンが消えないように）
  function openPanel(kind, html) {
    if (!panel.hidden && panel.dataset.kind === kind && panel.dataset.html === html) return;
    const wasHidden = panel.hidden;
    if (wasHidden) panelOpener = document.activeElement;
    panel.dataset.kind = kind;
    panel.dataset.html = html;
    panel.innerHTML = `<button type="button" class="railmap__panel-close" aria-label="閉じる">${icon('icon-close')}</button>${html}`;
    panel.hidden = false;
    // 見どころは地図の画面の中に重ねて出す。駅と列車は、スマホでは地図の下に出すので見える位置まで送る
    const isInside = kind === 'spot' || kind === 'factory';
    panel.classList.toggle('is-inside', isInside);
    if (isInside) frame.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    else if (wasHidden && NARROW.matches && !frame.classList.contains('is-full')) panel.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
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
    const spotLink = e.target.closest('[data-spot-open]');
    if (spotLink) { ctx.bus.emit('spot:select', { id: spotLink.dataset.spotOpen }); return; }
    const stationId = panel.querySelector('[data-fare]')?.dataset.station;
    const depBtn = e.target.closest('[data-dep]');
    if (depBtn && stationId) {
      const min = Number(depBtn.dataset.dep);
      const { dest } = depBtn.dataset;
      const same = depPick && depPick.stationId === stationId && depPick.min === min && depPick.dest === dest;
      depPick = same ? null : { stationId, min, dest };
      depMenuOpen = false;
      stationPanel(stationId);
      panel.querySelector(`[data-dep="${min}"][data-dest="${dest}"]`)?.focus();
      return;
    }
    if (e.target.closest('[data-dep-add]') && stationId) {
      depMenuOpen = !depMenuOpen;
      stationPanel(stationId);
      panel.querySelector(depMenuOpen ? '.dep-add__item' : '[data-dep-add]')?.focus();
      return;
    }
    if (e.target.closest('[data-dep-target]') && stationId) {
      depMenuOpen = false;
      stationPanel(stationId);
      panel.querySelector('[data-dep-add]')?.focus();
      ctx.toast(TOAST_MESSAGE);
      return;
    }
    const fareBtn = e.target.closest('[data-fare]');
    if (fareBtn) {
      // 運賃案内へ移り、金額を見せる（大きく表示中なら元に戻してから）
      ctx.bus.emit('fare:set', { [fareBtn.dataset.fare]: fareBtn.dataset.station });
      if (frame.classList.contains('is-full')) root.querySelector('[data-act="full"]').click();
      const section = document.getElementById('fare-section');
      const result = section?.querySelector('.fare__result');
      section?.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      if (result) {
        result.focus({ preventScroll: true });
        result.classList.remove('is-flash');
        void result.offsetWidth; // 続けて押したときも光らせ直す
        result.classList.add('is-flash');
      }
    }
  });

  function renderTrainPanel(focus = true) {
    if (!state) return;
    const { run } = state;
    let where;
    if (state.kind === 'moving') where = `${STATION_NAME[state.from]}〜${STATION_NAME[state.to]}`;
    else if (state.kind === 'layover') where = `${STATION_NAME[state.at]}駅で折り返し待ち`;
    else where = `${STATION_NAME[state.at]}駅に停車中`;
    const status = dayInfo.status;
    const nextRun = state.kind === 'layover' ? state.next : run;
    const html = `
      <p class="panel__kicker">車両形式</p>
      <h3 class="panel__title">9000形 <span class="panel__sub">2両編成</span></h3>
      <div class="panel__row">${statusBadge(status, true)}</div>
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

  let depPick = null; // 駅のパネルで選んだ発車時刻 { stationId, min, dest }
  let depMenuOpen = false;
  function stationPanel(id) {
    const st = geo.stations.find((s) => s.id === id);
    // 行き先ごとに分け、発車時刻だけを並べる（終点に着く便は除く）
    const depsTo = (dest) => runs.filter((r) => r.stops && r.to === dest)
      .flatMap((r) => r.stops.filter((x) => x.stationId === id && x.stationId !== r.to).map((x) => x.min))
      .sort((a, b) => a - b);
    const groups = [['gakunan-e-o', '岳南江尾 行き'], ['yoshiwara', '吉原 行き']]
      .filter(([dest]) => dest !== id)
      .map(([dest, label]) => ({ dest, label, deps: depsTo(dest) }));
    // 過ぎた時刻は薄く、次の発車は目立たせる
    const nowMin = jstNow().minutes;
    // 発車時刻は押して選べる（カレンダーに追加する予定の時刻）。過ぎた時刻は選べない
    const pick = depPick?.stationId === id ? depPick : null;
    const timeItem = (m, next, dest) => {
      let cls = '';
      if (m < nowMin) cls = ' class="is-past"';
      else if (m === next) cls = ' class="is-next"';
      const on = pick && pick.min === m && pick.dest === dest;
      return `<li${cls}><button type="button" class="dep-time" data-dep="${m}" data-dest="${escapeHTML(dest)}" aria-pressed="${Boolean(on)}"${m < nowMin ? ' disabled' : ''}>${toHHMM(m)}${m === next ? '<small>次</small>' : ''}</button></li>`;
    };
    const groupHTML = (g) => {
      const next = g.deps.find((m) => m >= nowMin);
      return `<div class="dep-group">
        <p class="dep-group__dest">${icon('icon-direction')}${escapeHTML(g.label)}</p>
        ${g.deps.length
    ? `<ul class="dep-group__times tabular">${g.deps.map((m) => timeItem(m, next, g.dest)).join('')}</ul>`
    : '<p class="muted">なし</p>'}
      </div>`;
    };
    // 駅ごとの時刻がない特別ダイヤ（イベント列車）は、始発駅にだけ発車時刻を出す
    const events = runs.filter((r) => !r.stops && r.from === id);
    const hasTimes = groups.some((g) => g.deps.length);
    let list;
    if (events.length) {
      list = `<ul class="panel__times tabular">${events.map((r) => `<li>${toHHMM(r.dep)} 発　${escapeHTML(r.name)}</li>`).join('')}</ul>`;
    } else if (hasTimes) {
      list = `<div class="dep-groups">${groups.map(groupHTML).join('')}</div>`;
    } else {
      list = `<p class="muted">${runs.some((r) => !r.stops) ? '特別ダイヤのため、この駅の時刻は表示していません。' : '本日、この駅を出る9000形の運行はありません。'}</p>`;
    }
    const near = (ctx.data.spots ?? []).filter((s) => s.nearestStationId === id);
    // カレンダーに追加（見た目だけ。登録はしない）
    let addHTML = '';
    if (hasTimes && !events.length) {
      const summary = pick ? `
        <dl class="panel__dl dep-add__summary">
          <dt>予定名</dt><dd>${escapeHTML(EVENT_TITLE)}</dd>
          <dt>日付</dt><dd>${escapeHTML(today ?? '')}</dd>
          <dt>発車</dt><dd>${escapeHTML(`${toHHMM(pick.min)} ${st.name}駅発 ${STATION_NAME[pick.dest]}行き`)}</dd>
        </dl>` : '<p class="muted dep-add__help">上の発車時刻を押すと、その時刻でカレンダーに追加できます</p>';
      addHTML = `
      <div class="dep-add">
        ${summary}
        <button type="button" class="btn btn--primary dep-add__btn" data-dep-add aria-haspopup="true" aria-expanded="${depMenuOpen && Boolean(pick)}"${pick ? '' : ' disabled'}>${icon('icon-calendar-add')}カレンダーに追加</button>
        ${depMenuOpen && pick ? `<ul class="dep-add__menu">${ADD_TARGETS.map((t) => `<li><button type="button" class="dep-add__item" data-dep-target>${escapeHTML(t)}</button></li>`).join('')}</ul>` : ''}
      </div>`;
    }
    openPanel('station', `
      <p class="panel__kicker">駅</p>
      <h3 class="panel__title">${escapeHTML(st.name)}</h3>
      <p class="panel__label">本日この駅を出る9000形（発車時刻）</p>
      ${list}
      ${addHTML}
      ${near.length ? `<p class="panel__label">近くの見どころ</p><ul class="panel__spots">${near.map((s) => `<li><button type="button" class="panel__spot-link" data-spot-open="${escapeHTML(s.id)}">${icon('icon-spot')}${escapeHTML(s.name)}</button></li>`).join('')}</ul>` : ''}
      <p class="panel__label">運賃を調べる</p>
      <div class="panel__actions">
        <button type="button" class="btn" data-fare="from" data-station="${escapeHTML(id)}">ここから乗る</button>
        <button type="button" class="btn" data-fare="to" data-station="${escapeHTML(id)}">ここで降りる</button>
      </div>`);
  }

  function spotPanel(id) {
    const spot = (ctx.data.spots ?? []).find((s) => s.id === id);
    if (!spot) return;
    const photo = spot.photo
      ? `<img class="panel__photo" src="${escapeHTML(spot.photo)}" alt="${escapeHTML(spot.name)}">`
      : `<figure class="panel__photo panel__photo--placeholder"><img src="${spriteURL(spot.sprite)}" alt=""></figure>`;
    openPanel('spot', `
      <p class="panel__kicker">沿線の見どころ</p>
      <h3 class="panel__title">${escapeHTML(spot.name)}</h3>
      ${photo}
      <p>${escapeHTML(spot.description)}</p>
      <dl class="panel__dl">
        <dt>最寄り駅</dt><dd>${escapeHTML(STATION_NAME[spot.nearestStationId] ?? '')}駅</dd>
        <dt>行き方</dt><dd>${escapeHTML(spot.access)}</dd>
      </dl>
      ${spot.caution ? `<p class="panel__note">${escapeHTML(spot.caution)}</p>` : ''}
      ${spot.url ? `<a class="btn panel__btn" href="${escapeHTML(spot.url)}" target="_blank" rel="noopener">公式情報を見る ${icon('icon-external')}</a>`
    : `<p class="panel__note">${(spot.sources ?? []).map((u, i) => `<a href="${escapeHTML(u)}" target="_blank" rel="noopener">出典${i + 1}</a>`).join('　')}</p>`}`);
  }

  function factoryPanel(id) {
    const f = factories.find((x) => x.factory.id === id)?.factory;
    if (!f) return;
    const links = (f.sources ?? []).map((u, i) => `<a href="${escapeHTML(u)}" target="_blank" rel="noopener">出典${i + 1}</a>`).join('　');
    openPanel('factory', `
      <p class="panel__kicker">沿線の工場</p>
      <h3 class="panel__title">${escapeHTML(f.company)} <span class="panel__sub">${escapeHTML(f.plant)}</span></h3>
      <dl class="panel__dl">
        <dt>作っているもの</dt><dd>${escapeHTML(f.product)}</dd>
        <dt>最寄り駅</dt><dd>${escapeHTML(STATION_NAME[f.nearestStationId] ?? '')}駅</dd>
      </dl>
      <p class="panel__note">各社の公式情報をもとに記載しています。地図上の位置は住所からの目安です。工場の見学は各社にご確認ください。</p>
      <p class="panel__note">${links}</p>`);
  }

  const activate = (target) => {
    if (moved) return;
    if (target.closest('.train')) tapTrain();
    else if (target.closest('.station')) { stationPanel(target.closest('.station').dataset.station); focusPanel(); }
    else if (target.closest('.spot-marker')) { spotPanel(target.closest('.spot-marker').dataset.spot); focusPanel(); }
    else if (target.closest('.factory-marker')) { factoryPanel(target.closest('.factory-marker').dataset.factory); focusPanel(); }
  };
  svg.addEventListener('click', (e) => activate(e.target));
  svg.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target !== svg) { e.preventDefault(); moved = false; activate(e.target); }
  });

  ctx.bus.on('spot:select', ({ id }) => {
    const s = spots.find((x) => x.spot.id === id);
    if (!s) return;
    setFollow(false);
    // スマホでは説明が地図の下半分に重なるので、見どころが上の方に来るように寄せる
    const below = NARROW.matches ? 0.92 : 0.5;
    fitRect({ x: s.x - fit.w / 8, y: s.y - (fit.h / 4) * (1 - below), w: fit.w / 4, h: fit.h / 4 });
    spotPanel(id);
  });

  refreshDay(jstNow().date);
  applyView();
  loop();
}
