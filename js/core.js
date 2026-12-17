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
  confirmed: { label: '運行', long: '9000形が運行します', icon: 'icon-confirmed' },
  none: { label: '予定なし', long: '9000形の運行予定はありません', icon: 'icon-none' },
  alert: { label: '遅延・確認中', long: '遅れなどが出ています。公式の運行情報をご確認ください', icon: 'icon-unknown' },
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

// 発表用: ?present を付けると、開いた時刻に9000形が走っているよう想定運行をずらす（getRuns を参照）。
// 運行時間外に開いたときだけ、時計を日中の時刻に置き換えて動かす
const SERVICE_FROM = 6 * 60 + 30;
const SERVICE_TO = 21 * 60 + 30;
const PRESENT_FALLBACK_MIN = 13 * 60;
export const PRESENT = params.has('present') ? { startedAt: Date.now(), real: null } : null;

export function nowJST() {
  if (DEBUG) {
    const real = realNowJST();
    return { date: DEBUG.date ?? real.date, minutes: DEBUG.minutes + (Date.now() - DEBUG.startedAt) / 60000 };
  }
  const real = realNowJST();
  if (PRESENT) {
    PRESENT.real ??= real.minutes >= SERVICE_FROM && real.minutes <= SERVICE_TO;
    if (!PRESENT.real) return { date: real.date, minutes: PRESENT_FALLBACK_MIN + (Date.now() - PRESENT.startedAt) / 60000 };
  }
  return real;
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

// 発表用（?present）では、開いた日の9000形を「運行」として扱い、時刻表どおりに走らせる
const isPresentDay = (dateStr) => Boolean(PRESENT) && nowJST().date === dateStr;

export function getDayInfo(dateStr, operations) {
  const day = operations?.days?.find((d) => d.date === dateStr)
    ?? { date: dateStr, status: 'confirmed', title: '', notes: [], services: [] };
  return isPresentDay(dateStr) ? { ...day, status: 'confirmed' } : day;
}

// その日の補足（短い文の並び）。文字列以外は捨てる
export function dayNotes(day) {
  return Array.isArray(day?.notes) ? day.notes.filter((n) => typeof n === 'string' && n.trim()) : [];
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

const MIN_TURNAROUND = 2;

// 1編成が終点で折り返しながら走る想定の運用を、時刻表の便をつないでつくる
function buildChain(all, first, count) {
  const chain = [];
  let current = first;
  while (current && chain.length < count) {
    chain.push(current);
    const prev = current;
    current = all.filter((r) => r.from === prev.to && r.dep >= prev.arr + MIN_TURNAROUND)
      .sort((a, b) => a.dep - b.dep)[0];
  }
  return chain;
}

function assumedRuns(dateStr, data) {
  const { operations, timetable } = data;
  const blocks = operations?.assumed?.blocks;
  if (!timetable || !Array.isArray(blocks)) return [];
  const diagram = isHolidayDiagram(dateStr, timetable) ? timetable.holiday : timetable.weekday;
  const all = ['down', 'up'].flatMap((dir) => (diagram?.[dir] ?? []).map((t) => trainToRun(t, dir, timetable)));
  const byDep = (a, b) => a.dep - b.dep;
  // 想定ブロックごとに、吉原発の便から往復をつなぐ
  const chains = blocks.flatMap((b) => {
    if (typeof b.from !== 'string' || !/^\d{1,2}:\d{2}$/.test(b.from)) return [];
    const start = toMinutes(b.from);
    const first = all.filter((r) => r.from === 'yoshiwara' && r.dep >= start).sort(byDep)[0];
    const chain = buildChain(all, first, Math.max(0, Number(b.roundTrips) || 0) * 2);
    return chain.length ? [chain] : [];
  });

  const now = nowJST();
  if (PRESENT && now.date === dateStr && chains.length) {
    // 発表用：いまに一番近いブロックを、いま走っている便から始まる同じ往復数のブロックに差し替える。
    // 1日の往復数は変えず、差し替えたブロックと重なる別のブロックは丸ごと外す
    const gap = (c) => Math.max(c[0].dep - now.minutes, now.minutes - c.at(-1).arr, 0);
    const nearest = chains.reduce((a, c) => (gap(c) < gap(a) ? c : a));
    const sorted = [...all].sort(byDep);
    const first = sorted.filter((r) => r.dep <= now.minutes && now.minutes < r.arr).at(-1)
      ?? sorted.filter((r) => r.dep <= now.minutes).at(-1) ?? sorted[0];
    const present = buildChain(all, first, nearest.length);
    const from = present[0].dep - MIN_TURNAROUND;
    const to = present.at(-1).arr + MIN_TURNAROUND;
    const others = chains.filter((c) => c !== nearest && (c.at(-1).arr < from || c[0].dep > to));
    return others.concat([present]).flat();
  }
  return chains.flat();
}

// その日の9000形の運行一覧。運行の日は、時刻表から想定した便を入れる
export function getRuns(dateStr, data) {
  const day = getDayInfo(dateStr, data.operations);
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
  }));
  if (day.status === 'confirmed') {
    // イベント列車がある日は、その発車より前に終わる便だけにする（同じ編成なので、つじつまを合わせる）
    const eventStart = Math.min(...runs.map((r) => r.dep));
    assumedRuns(dateStr, data)
      .filter((r) => r.arr + MIN_TURNAROUND <= eventStart)
      .forEach((r) => runs.push({ ...r, kind: 'regular', name: '定期列車', reservation: '' }));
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
