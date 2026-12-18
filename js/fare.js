// 運賃案内。運賃は data/fares.json の表から引く（計算で作らない）。
import { STATIONS, STATION_NAME, escapeHTML } from './core.js?v=20261218e';

const TYPES = { adult: '大人', child: '小児' };
const DEFAULT_FROM = 'yoshiwara';
const DEFAULT_TO = 'gakunan-e-o';

function isValidFares(fares) {
  if (!fares || !Array.isArray(fares.stations)) return false;
  const n = fares.stations.length;
  if (n === 0 || !fares.stations.every((id) => id in STATION_NAME)) return false;
  if (!fares.kmFromYoshiwara || typeof fares.kmFromYoshiwara !== 'object') return false;
  return Object.keys(TYPES).every((type) => (
    Array.isArray(fares[type]) && fares[type].length === n
    && fares[type].every((row) => Array.isArray(row) && row.length === n
      && row.every((v) => Number.isFinite(v)))
  ));
}

function stationOptions(fares, selectedId) {
  return fares.stations
    .map((id) => `<option value="${escapeHTML(id)}"${id === selectedId ? ' selected' : ''}>${escapeHTML(STATION_NAME[id])}</option>`)
    .join('');
}

function renderResult(fares, state) {
  if (state.from === state.to) {
    return '<p class="fare__same">乗る駅と降りる駅が同じです</p>';
  }
  const fi = fares.stations.indexOf(state.from);
  const ti = fares.stations.indexOf(state.to);
  const yen = fares[state.type][fi][ti];
  const kmFrom = fares.kmFromYoshiwara[state.from];
  const kmTo = fares.kmFromYoshiwara[state.to];
  const hasKm = typeof kmFrom === 'number' && typeof kmTo === 'number';
  const km = hasKm ? Math.abs(kmFrom - kmTo).toFixed(1) : null;
  return `
    <p class="fare__amount tabular">${yen}円</p>
    <p class="fare__meta">片道・${TYPES[state.type]}</p>
    ${hasKm ? `<p class="fare__km tabular">約 ${km} km</p>` : ''}
    ${state.type === 'child' ? `<p class="fare__child-rule">${escapeHTML(fares.childRule)}</p>` : ''}`;
}

function renderNotes(fares) {
  const dayPass = fares.dayPass
    ? `<p>1日フリー乗車券：大人${fares.dayPass.adult}円・こども${fares.dayPass.child}円</p>
       <p class="muted">${escapeHTML(fares.dayPass.note)}</p>`
    : '';
  return `
    <p>${escapeHTML(fares.paymentNote)}</p>
    ${dayPass}
    <p><a href="${escapeHTML(fares.source)}" target="_blank" rel="noopener">公式の運賃表を見る</a></p>`;
}

export function init(root, ctx) {
  const fares = ctx.data.fares;
  if (!isValidFares(fares)) {
    root.innerHTML = '<p class="muted">運賃データを読み込めませんでした</p>';
    return;
  }

  const state = { from: DEFAULT_FROM, to: DEFAULT_TO, type: 'adult' };
  const stationIds = fares.stations;
  if (!stationIds.includes(state.from) || !stationIds.includes(state.to)) {
    root.innerHTML = '<p class="muted">運賃データを読み込めませんでした</p>';
    return;
  }

  root.innerHTML = `
    <div class="fare">
      <div class="fare__body">
        <div class="fare__controls card">
          <div class="fare__stations">
            <div class="fare__field">
              <label for="fare-from">乗る駅</label>
              <select id="fare-from" class="fare__select">${stationOptions(fares, state.from)}</select>
            </div>
            <button type="button" class="btn fare__swap" data-fare-swap aria-label="乗る駅と降りる駅を入れ替える"><span aria-hidden="true">⇄</span></button>
            <div class="fare__field">
              <label for="fare-to">降りる駅</label>
              <select id="fare-to" class="fare__select">${stationOptions(fares, state.to)}</select>
            </div>
          </div>
          <div class="fare__types" role="group" aria-label="運賃の種類">
            ${Object.entries(TYPES).map(([id, label]) => `
              <button type="button" class="btn" data-fare-type="${id}" aria-pressed="${id === state.type}">${label}</button>`).join('')}
          </div>
        </div>
        <div class="fare__result card" aria-live="polite" tabindex="-1"></div>
      </div>
      <div class="fare__notes muted"></div>
    </div>`;

  const fromSelect = root.querySelector('#fare-from');
  const toSelect = root.querySelector('#fare-to');
  const result = root.querySelector('.fare__result');
  root.querySelector('.fare__notes').innerHTML = renderNotes(fares);

  const render = () => {
    result.innerHTML = renderResult(fares, state);
    root.querySelectorAll('[data-fare-type]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.fareType === state.type));
    });
  };

  fromSelect.addEventListener('change', () => { state.from = fromSelect.value; render(); });
  toSelect.addEventListener('change', () => { state.to = toSelect.value; render(); });
  root.querySelector('[data-fare-swap]').addEventListener('click', () => {
    [state.from, state.to] = [state.to, state.from];
    fromSelect.value = state.from;
    toSelect.value = state.to;
    render();
  });
  root.querySelectorAll('[data-fare-type]').forEach((btn) => {
    btn.addEventListener('click', () => { state.type = btn.dataset.fareType; render(); });
  });

  // 地図などから駅が選ばれたとき。渡された側を更新し、もう片方が同じ駅なら反対側の終点にする
  const otherEnd = (id) => (id === DEFAULT_TO ? DEFAULT_FROM : DEFAULT_TO);
  ctx.bus.on('fare:set', ({ from, to } = {}) => {
    if (stationIds.includes(from)) { state.from = from; fromSelect.value = from; }
    if (stationIds.includes(to)) { state.to = to; toSelect.value = to; }
    if (state.from === state.to) {
      if (stationIds.includes(from)) state.to = otherEnd(from); else state.from = otherEnd(to);
      fromSelect.value = state.from;
      toSelect.value = state.to;
    }
    render();
  });

  render();
}
