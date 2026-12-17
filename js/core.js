// 共通のデータ処理。画面の部品（地図・カレンダー・運賃）はここを通してデータを読む。

export const STATIONS = [
  { id: 'yoshiwara', name: '吉原' },
  { id: 'jatco-mae', name: 'ジヤトコ前' },
  { id: 'yoshiwara-honcho', name: '吉原本町' },
  { id: 'hon-yoshiwara', name: '本吉原' },
  { id: 'gakunan-harada', name: '岳南原田' },
  { id: 'hina', name: '比奈' },
  { id: 'gakunan-fujioka', name: '岳南富士岡' },
  { id: 'sudo', name: '須津' },
  { id: 'kamiya', name: '神谷' },
  { id: 'gakunan-e-o', name: '岳南江尾' },
];

export const STATION_NAME = Object.fromEntries(STATIONS.map((s) => [s.id, s.name]));

export const STATUS = {
  confirmed: { label: '確定', long: '9000形の運用が確定しています', icon: 'icon-confirmed' },
  none: { label: '予定なし', long: '9000形の運用予定はありません', icon: 'icon-none' },
  unknown: { label: '情報未確認', long: '9000形の運用情報を確認できていません', icon: 'icon-unknown' },
};

export const TIME_SLOTS = [
  { id: 'morning', label: '午前', range: '6:00〜12:00', from: 6 * 60, to: 12 * 60 },
  { id: 'afternoon', label: '午後', range: '12:00〜17:00', from: 12 * 60, to: 17 * 60 },
  { id: 'evening', label: '夕方', range: '17:00〜20:00', from: 17 * 60, to: 20 * 60 },
  { id: 'allday', label: '終日', range: '始発〜終電', from: 0, to: 24 * 60 + 59 },
];

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

// ---- 日付と時刻（すべて日本時間で扱う） ----

// 動作確認用: ?debugTime=13:05 （任意で &debugDate=2026-12-18）で時刻を固定して進める。画面に必ず明示する
const params = new URLSearchParams(window.location.search);
export const DEBUG = (() => {
  const t = params.get('debugTime');
  if (!t || !/^\d{1,2}:\d{2}$/.test(t)) return null;
  const d = params.get('debugDate');
  return { minutes: toMinutes(t), date: d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null, startedAt: Date.now() };
})();

export function nowJST() {
  if (DEBUG) {
    const real = realNowJST();
    return { date: DEBUG.date ?? real.date, minutes: DEBUG.minutes + (Date.now() - DEBUG.startedAt) / 60000 };
  }
  return realNowJST();
}

function realNowJST() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t).value;
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')) + Number(get('second')) / 60,
  };
}

export function parseDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return { y, m, d, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

export function formatDate(dateStr, withYear = false) {
  const { y, m, d, dow } = parseDate(dateStr);
  return `${withYear ? `${y}年` : ''}${m}月${d}日（${WEEKDAYS[dow]}）`;
}

export function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function toHHMM(minutes) {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h}:${String(m).padStart(2, '0')}`;
}

// ---- 運行情報 ----

export function isHolidayDiagram(dateStr, timetable) {
  const { dow } = parseDate(dateStr);
  if (dow === 0 || dow === 6) return true;
  return Boolean(timetable?.holidayDates?.includes(dateStr));
}

export function getDayInfo(dateStr, operations) {
  const day = operations?.days?.find((d) => d.date === dateStr);
  return day ?? { date: dateStr, status: 'unknown', title: '', note: '', services: [] };
}

// 時刻表の1本を、地図や一覧で使う「運行」の形にする
function trainToRun(train, dir, timetable) {
  const stops = Object.entries(train.times)
    .map(([stationId, t]) => ({ stationId, min: toMinutes(t) }))
    .sort((a, b) => a.min - b.min);
  const first = stops[0];
  const last = stops[stops.length - 1];
  return {
    trainNo: train.trainNo,
    dir,
    dirLabel: timetable?.directions?.[dir]?.label ?? '',
    from: first.stationId,
    to: last.stationId,
    dep: first.min,
    arr: last.min,
    stops,
  };
}

// 1編成が折り返しながら走る仮の運用を、時刻表からつくる（デモ表示用）
function buildDemoChain(diagram, timetable, startMin, endMin) {
  const all = ['down', 'up'].flatMap((dir) => (diagram?.[dir] ?? []).map((t) => trainToRun(t, dir, timetable)));
  const chain = [];
  let current = all.filter((r) => r.dir === 'down' && r.from === 'yoshiwara' && r.dep >= startMin)
    .sort((a, b) => a.dep - b.dep)[0];
  while (current && current.dep < endMin) {
    chain.push(current);
    const prev = current;
    current = all.filter((r) => r.from === prev.to && r.dep >= prev.arr + 2)
      .sort((a, b) => a.dep - b.dep)[0];
  }
  return chain;
}

// その日の9000形の運行一覧。isDemo の運行は仮のもの。
export function getRuns(dateStr, data) {
  const { operations, timetable } = data;
  const day = getDayInfo(dateStr, operations);
  const runs = (day.services ?? []).map((s) => ({
    trainNo: s.trainNo ?? '',
    dir: s.dir ?? '',
    dirLabel: '',
    from: s.from,
    to: s.to,
    dep: toMinutes(s.dep),
    arr: toMinutes(s.arr),
    stops: null,
    kind: s.kind,
    name: s.name,
    reservation: s.reservation ?? '',
    isDemo: false,
  }));
  if (day.status === 'unknown' && operations?.demoMode && timetable) {
    const diagram = isHolidayDiagram(dateStr, timetable) ? timetable.holiday : timetable.weekday;
    const demo = operations.demoWindow ?? { from: '09:00', to: '17:00' };
    buildDemoChain(diagram, timetable, toMinutes(demo.from), toMinutes(demo.to))
      .forEach((r) => runs.push({ ...r, kind: 'regular', name: '定期列車', reservation: '', isDemo: true }));
  }
  return runs.sort((a, b) => a.dep - b.dep).map((r, i) => ({ ...r, index: i + 1 }));
}

export function runsInSlot(runs, slotId) {
  const slot = TIME_SLOTS.find((s) => s.id === slotId);
  if (!slot) return runs;
  return runs.filter((r) => r.dep < slot.to && r.arr > slot.from);
}

// 時刻 minutes にどの運行のどこにいるか（stops のある運行だけ）
export function locateTrain(runs, minutes) {
  for (const run of runs) {
    if (!run.stops || minutes < run.dep || minutes > run.arr) continue;
    for (let i = 0; i < run.stops.length - 1; i += 1) {
      const a = run.stops[i];
      const b = run.stops[i + 1];
      if (minutes >= a.min && minutes <= b.min) return { run, a, b };
    }
  }
  return null;
}

export function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function icon(id, className = 'icon') {
  return `<svg class="${className}" aria-hidden="true"><use href="assets/svg/B04_icons.svg#${id}"></use></svg>`;
}
