import { nowJST, DEBUG } from './core.js';
import { renderToday, renderSpotList, renderDataMeta, watchSectionNav, showToast } from './sections.js';

const DATA_FILES = ['operations', 'timetable', 'fares', 'geo', 'spots'];

async function loadJSON(name) {
  const res = await fetch(`data/${name}.json`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${name}.json: HTTP ${res.status}`);
  return res.json();
}

async function loadData() {
  const results = await Promise.allSettled(DATA_FILES.map(loadJSON));
  const data = {};
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') data[DATA_FILES[i]] = r.value;
    else console.warn('データを読み込めませんでした', r.reason);
  });
  return data;
}

// 部品どうしの小さな連絡網（例: 地図で駅を選ぶ → 運賃案内に反映）
function createBus() {
  const target = new EventTarget();
  return {
    on: (type, fn) => target.addEventListener(type, (e) => fn(e.detail)),
    emit: (type, detail) => target.dispatchEvent(new CustomEvent(type, { detail })),
  };
}

async function initModule(path, rootId, ctx) {
  const root = document.getElementById(rootId);
  if (!root) return;
  try {
    const mod = await import(path);
    mod.init(root, ctx);
  } catch (err) {
    console.error(`${path} の初期化に失敗しました`, err);
    root.innerHTML = '<p class="muted">この部分を表示できませんでした。</p>';
  }
}

async function main() {
  const data = await loadData();
  const ctx = { data, bus: createBus(), now: nowJST, toast: showToast };

  document.getElementById('demo-chip').hidden = !data.operations?.demoMode;
  if (DEBUG) {
    const bar = document.createElement('p');
    bar.className = 'debug-bar';
    bar.textContent = `動作確認用：時刻を ${new URLSearchParams(location.search).get('debugTime')} に固定して表示しています（実際の時刻ではありません）`;
    document.body.prepend(bar);
  }
  renderToday(ctx);
  setInterval(() => renderToday(ctx), 30 * 1000);
  renderSpotList(ctx);
  renderDataMeta(ctx);
  watchSectionNav();

  await Promise.all([
    initModule('./map.js', 'railmap', ctx),
    initModule('./calendar.js', 'calendar-root', ctx),
    initModule('./fare.js', 'fare-root', ctx),
  ]);
}

main();
