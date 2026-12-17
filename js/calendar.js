// 運行カレンダー。月表示・日ごとの詳細パネル・「カレンダーに追加」の見た目（登録処理は未実装）。
import {
  STATION_NAME, STATUS, TIME_SLOTS, parseDate, formatDate, toHHMM,
  getDayInfo, getRuns, runsInSlot, escapeHTML, icon,
} from './core.js';
import { statusBadge, demoNote } from './sections.js';

const MIN_MONTH = '2026-12';
const MAX_MONTH = '2027-03';
const MIN_DATE = `${MIN_MONTH}-01`;
const MAX_DATE = '2027-03-31';
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const SHEET_QUERY = '(max-width: 759px)';
const TRAIN_MODEL = '9000形';
const EVENT_TITLE = '岳南電車9000形に乗車';
const UNCONFIRMED_PREFIX = '【運行未確定】';
const OFFICIAL_URL = 'https://www.gakutetsu.jp/';
const TOAST_MESSAGE = 'PoCのため、カレンダーへの登録処理はまだ実装していません';
const ADD_TARGETS = ['Googleカレンダー', 'Appleカレンダー', 'Outlook など（ICS）'];
const FULL_LINE = `${STATION_NAME.yoshiwara}〜${STATION_NAME['gakunan-e-o']}（全線）`;
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

const pad = (n) => String(n).padStart(2, '0');
const clampDate = (d) => (d < MIN_DATE ? MIN_DATE : d > MAX_DATE ? MAX_DATE : d);

function addDays(dateStr, n) {
  const { y, m, d } = parseDate(dateStr);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function monthOf(dateStr) {
  return dateStr.slice(0, 7);
}

function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`;
}

function marker(status) {
  if (status === 'confirmed') return `<span class="cal-mark cal-mark--confirmed" aria-hidden="true">${icon('icon-train')}</span>`;
  if (status === 'none') return '<span class="cal-mark cal-mark--none" aria-hidden="true"></span>';
  return '<span class="cal-mark cal-mark--unknown" aria-hidden="true"></span>';
}

export function init(root, ctx) {
  const { operations } = ctx.data;
  const today = ctx.now().date;
  const mq = window.matchMedia(SHEET_QUERY);

  const state = {
    date: clampDate(today),
    month: monthOf(clampDate(today)),
    slot: 'allday',
    runIndex: null,
    sheetOpen: false,
    menuOpen: false,
  };

  root.innerHTML = `
    <div class="cal">
      <div class="cal__main">
        <div class="cal__nav">
          <button type="button" class="btn cal__nav-btn" data-month-step="-1" aria-label="前の月">${icon('icon-chevron-left')}</button>
          <h3 class="cal__month" aria-live="polite"></h3>
          <button type="button" class="btn cal__nav-btn" data-month-step="1" aria-label="次の月">${icon('icon-chevron-right')}</button>
        </div>
        <div class="cal__weekdays" aria-hidden="true">
          ${WEEKDAYS.map((w, i) => `<span class="cal__wd${i === 0 ? ' cal__wd--sun' : ''}${i === 6 ? ' cal__wd--sat' : ''}">${w}</span>`).join('')}
        </div>
        <div class="cal__grid"></div>
        <ul class="cal__legend" aria-label="凡例">
          <li>${marker('confirmed')}<span>確定</span></li>
          <li>${marker('none')}<span>予定なし</span></li>
          <li>${marker('unknown')}<span>情報未確認</span></li>
        </ul>
        ${operations?.demoMode ? `<p class="cal__demo">${demoNote('情報未確認の日の便はデモ表示です')}</p>` : ''}
      </div>
      <div class="cal__backdrop" hidden></div>
      <aside class="cal__panel" aria-label="選んだ日の詳細"></aside>
    </div>`;

  const cal = root.querySelector('.cal');
  const grid = root.querySelector('.cal__grid');
  const monthLabel = root.querySelector('.cal__month');
  const backdrop = root.querySelector('.cal__backdrop');
  const panel = root.querySelector('.cal__panel');
  const prevBtn = root.querySelector('[data-month-step="-1"]');
  const nextBtn = root.querySelector('[data-month-step="1"]');

  // ---- 月表示 ----
  function renderGrid() {
    const [y, m] = state.month.split('-').map(Number);
    monthLabel.textContent = `${y}年${m}月`;
    prevBtn.disabled = state.month <= MIN_MONTH;
    nextBtn.disabled = state.month >= MAX_MONTH;

    const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const cells = Array.from({ length: firstDow }, () => '<span class="cal__blank"></span>');
    for (let d = 1; d <= lastDay; d += 1) {
      const date = `${state.month}-${pad(d)}`;
      const day = getDayInfo(date, operations);
      const st = STATUS[day.status] ?? STATUS.unknown;
      const dow = parseDate(date).dow;
      const label = `${m}月${d}日 ${WEEKDAYS[dow]}曜 ${TRAIN_MODEL} ${st.label}${day.title ? ` ${day.title}` : ''}`;
      const cls = ['cal__day', dow === 0 ? 'cal__day--sun' : '', dow === 6 ? 'cal__day--sat' : '',
        date === today ? 'is-today' : '', date === state.date ? 'is-selected' : ''].filter(Boolean).join(' ');
      cells.push(`<button type="button" class="${cls}" data-date="${escapeHTML(date)}" aria-label="${escapeHTML(label)}"${date === state.date ? ' aria-pressed="true"' : ' aria-pressed="false"'}${date === today ? ' aria-current="date"' : ''}>
        <span class="cal__num">${d}</span>${marker(day.status)}<span class="cal__title">${escapeHTML(day.title)}</span></button>`);
    }
    grid.innerHTML = cells.join('');
  }

  // ---- 詳細パネル ----
  function currentRuns() {
    const all = getRuns(state.date, ctx.data);
    return { all, shown: runsInSlot(all, state.slot) };
  }

  function registrationHTML(day, shown) {
    const slot = TIME_SLOTS.find((s) => s.id === state.slot);
    const run = shown.find((r) => r.index === state.runIndex);
    const prefix = day.status === 'confirmed' ? '' : UNCONFIRMED_PREFIX;
    let start; let end; let section; let mode;
    if (run) {
      mode = '特定の便';
      start = toHHMM(run.dep);
      end = toHHMM(run.arr);
      section = `${STATION_NAME[run.from]} → ${STATION_NAME[run.to]}`;
    } else {
      mode = '時間帯';
      if (slot.id === 'allday') {
        start = '終日の予定';
        end = '終日の予定';
      } else {
        [start, end] = slot.range.split('〜');
      }
      section = FULL_LINE;
    }
    const rows = [
      ['予定名', `${prefix}${EVENT_TITLE}`],
      ['年月日', formatDate(state.date, true)],
      ['開始', start],
      ['終了', end],
      ['区間', section],
      ['運行確度', (STATUS[day.status] ?? STATUS.unknown).label],
    ];
    return `<section class="cal-reg" aria-labelledby="cal-reg-title">
      <h4 class="cal-sub" id="cal-reg-title">登録内容の確認<span class="cal-reg__mode">${escapeHTML(mode)}で登録</span></h4>
      <table class="cal-reg__table"><tbody>
        ${rows.map(([k, v]) => `<tr><th scope="row">${escapeHTML(k)}</th><td>${escapeHTML(v)}</td></tr>`).join('')}
      </tbody></table>
      <div class="cal-reg__desc">
        <p>説明欄に入る文</p>
        <p>車両形式：${TRAIN_MODEL}<br>運行予定は変更される場合があります<br>最新情報は岳南電車公式サイトをご確認ください<br>${escapeHTML(OFFICIAL_URL)}</p>
      </div>
      <p class="cal-reg__note">登録した予定は、運用の変更に自動では追従しません</p>
    </section>`;
  }

  function renderPanel() {
    const day = getDayInfo(state.date, operations);
    const { all, shown } = currentRuns();
    const kinds = [...new Set(all.map((r) => (r.kind === 'event' ? 'イベント列車' : '定期列車')))];
    const canAdd = shown.length > 0;

    let runsHTML;
    if (shown.length) {
      runsHTML = `<ul class="cal-runs">${shown.map((r) => `<li><button type="button" class="cal-run${r.index === state.runIndex ? ' is-selected' : ''}" data-run="${r.index}" aria-pressed="${r.index === state.runIndex}">
        <span class="cal-run__no">${r.index}便</span>
        <span class="cal-run__time tabular">${toHHMM(r.dep)} – ${toHHMM(r.arr)}</span>
        <span class="cal-run__route">${escapeHTML(STATION_NAME[r.from])} → ${escapeHTML(STATION_NAME[r.to])}</span>
        ${r.name && !r.isDemo ? `<span class="cal-run__name">${escapeHTML(r.name)}</span>` : ''}
        ${r.isDemo ? demoNote() : ''}
      </button></li>`).join('')}</ul>`;
    } else if (day.status === 'unknown' && all.length === 0) {
      runsHTML = `<p class="cal-empty">${escapeHTML(STATUS.unknown.long)}</p>`;
    } else {
      runsHTML = '<p class="cal-empty">この時間帯の運行予定はありません</p>';
    }

    panel.innerHTML = `
      <div class="cal-panel__bar">
        <button type="button" class="btn cal-step" data-day-step="-1" aria-label="前の日"${state.date <= MIN_DATE ? ' disabled' : ''}>${icon('icon-chevron-left')}</button>
        <h3 class="cal-panel__date" id="cal-panel-title" tabindex="-1">${escapeHTML(formatDate(state.date, true))}</h3>
        <button type="button" class="btn cal-step" data-day-step="1" aria-label="次の日"${state.date >= MAX_DATE ? ' disabled' : ''}>${icon('icon-chevron-right')}</button>
        <button type="button" class="btn cal-panel__close" data-close aria-label="閉じる">${icon('icon-close')}</button>
      </div>
      <div class="cal-panel__body">
        <div class="cal-train">
          <img src="assets/svg/B02_train_side_now.svg" alt="" width="120" height="32">
          <p>車両形式 <strong>${TRAIN_MODEL}</strong>（2両編成）</p>
        </div>
        <div class="cal-status">
          ${statusBadge(day.status)}
          ${day.title ? `<span class="cal-status__title">${escapeHTML(day.title)}</span>` : ''}
        </div>
        ${day.note ? `<p class="cal-note">${escapeHTML(day.note)}</p>` : ''}
        <p class="cal-kind"><span class="cal-kind__label">運行種別</span>${escapeHTML(kinds.length ? kinds.join(' / ') : '―')}</p>

        <fieldset class="cal-slots">
          <legend class="cal-sub">時間帯</legend>
          <div class="cal-slots__row">
            ${TIME_SLOTS.map((s) => `<label class="cal-slot"><input type="radio" name="cal-slot" value="${s.id}"${s.id === state.slot ? ' checked' : ''}><span>${escapeHTML(s.label)}<small>${escapeHTML(s.range)}</small></span></label>`).join('')}
          </div>
          <p class="cal-help">時間帯は画面上の区分です。9000形がその時間帯ずっと走るという意味ではありません</p>
        </fieldset>

        <section aria-labelledby="cal-runs-title">
          <h4 class="cal-sub" id="cal-runs-title">便の一覧</h4>
          ${runsHTML}
        </section>

        ${canAdd ? registrationHTML(day, shown) : ''}

        <div class="cal-add">
          <button type="button" class="btn btn--primary cal-add__btn" data-add aria-haspopup="true" aria-expanded="${state.menuOpen}"${canAdd ? '' : ' disabled'}>${icon('icon-calendar-add')}カレンダーに追加</button>
          ${canAdd ? '' : '<p class="cal-help">登録できる便・時間帯がありません</p>'}
          ${state.menuOpen && canAdd ? `<ul class="cal-menu">${ADD_TARGETS.map((t) => `<li><button type="button" class="cal-menu__item" data-add-target>${escapeHTML(t)}</button></li>`).join('')}</ul>` : ''}
        </div>
      </div>`;
  }

  function focusIn(selector) {
    panel.querySelector(selector)?.focus();
  }

  function focusDateButton() {
    grid.querySelector(`[data-date="${state.date}"]`)?.focus();
  }

  // ---- ボトムシート（スマホ幅） ----
  function applySheetAttrs() {
    const asSheet = mq.matches && state.sheetOpen;
    if (asSheet) {
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-labelledby', 'cal-panel-title');
      panel.removeAttribute('aria-label');
    } else {
      panel.removeAttribute('role');
      panel.removeAttribute('aria-modal');
      panel.removeAttribute('aria-labelledby');
      panel.setAttribute('aria-label', '選んだ日の詳細');
    }
    cal.classList.toggle('is-open', state.sheetOpen);
    backdrop.hidden = !state.sheetOpen;
    document.body.style.overflow = state.sheetOpen ? 'hidden' : '';
  }

  function openSheet() {
    state.sheetOpen = true;
    applySheetAttrs();
    focusIn('[data-close]');
  }

  function closeSheet() {
    if (!state.sheetOpen) return;
    state.sheetOpen = false;
    state.menuOpen = false;
    applySheetAttrs();
    renderPanel();
    focusDateButton();
  }

  // ---- 操作 ----
  function selectDate(date, { open = false, focus = false } = {}) {
    const next = clampDate(date);
    state.date = next;
    state.month = monthOf(next);
    state.runIndex = null;
    state.menuOpen = false;
    renderGrid();
    renderPanel();
    if (open && mq.matches) openSheet();
    else if (focus) focusDateButton();
  }

  root.addEventListener('click', (e) => {
    const t = e.target;
    const dateBtn = t.closest('[data-date]');
    if (dateBtn) {
      selectDate(dateBtn.dataset.date, { open: true, focus: true });
      return;
    }
    const monthBtn = t.closest('[data-month-step]');
    if (monthBtn) {
      state.month = addMonths(state.month, Number(monthBtn.dataset.monthStep));
      renderGrid();
      return;
    }
    const dayStep = t.closest('[data-day-step]');
    if (dayStep) {
      selectDate(addDays(state.date, Number(dayStep.dataset.dayStep)));
      focusIn(`[data-day-step="${dayStep.dataset.dayStep}"]:not([disabled])`);
      if (!panel.contains(document.activeElement)) focusIn('#cal-panel-title');
      return;
    }
    if (t.closest('[data-close]') || t === backdrop) {
      closeSheet();
      return;
    }
    const runBtn = t.closest('[data-run]');
    if (runBtn) {
      const idx = Number(runBtn.dataset.run);
      state.runIndex = state.runIndex === idx ? null : idx;
      state.menuOpen = false;
      renderPanel();
      focusIn(`[data-run="${idx}"]`);
      return;
    }
    if (t.closest('[data-add]')) {
      state.menuOpen = !state.menuOpen;
      renderPanel();
      focusIn(state.menuOpen ? '.cal-menu__item' : '[data-add]');
      return;
    }
    if (t.closest('[data-add-target]')) {
      state.menuOpen = false;
      renderPanel();
      focusIn('[data-add]');
      ctx.toast(TOAST_MESSAGE);
      return;
    }
    if (state.menuOpen && !t.closest('.cal-add')) {
      state.menuOpen = false;
      renderPanel();
    }
  });

  panel.addEventListener('change', (e) => {
    if (e.target.name !== 'cal-slot') return;
    state.slot = e.target.value;
    state.runIndex = null;
    state.menuOpen = false;
    renderPanel();
    focusIn(`input[name="cal-slot"][value="${state.slot}"]`);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.menuOpen) {
        state.menuOpen = false;
        renderPanel();
        focusIn('[data-add]');
      } else if (state.sheetOpen) {
        closeSheet();
      }
      return;
    }
    if (e.key === 'Tab' && state.sheetOpen && mq.matches) {
      const items = [...panel.querySelectorAll(FOCUSABLE)];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!panel.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  // 画面幅が変わってシートが不要になったら閉じる
  mq.addEventListener('change', () => {
    if (!mq.matches && state.sheetOpen) {
      state.sheetOpen = false;
      state.menuOpen = false;
      renderPanel();
    }
    applySheetAttrs();
  });

  ctx.bus.on('calendar:select', ({ date }) => {
    if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) selectDate(date);
  });

  renderGrid();
  renderPanel();
  applySheetAttrs();
}
