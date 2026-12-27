// 日曆庫：仿 Google 日曆的月／週／日檢視，資料來自 Notion 任務庫（所有任務清單）的「日期」欄位。
// 讀取為主；唯一會寫入的是勾選方框：只改該任務的「已完成」欄位（POST /api/calendar/done）。用到 app.js 的 $、api、msg、getToken。
(() => {
  const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  const DAY = 86400000;
  const ymdOf = (t) => new Date(t).toISOString().slice(0, 10);
  const add = (ymd, n) => ymdOf(Date.parse(ymd + 'T00:00:00Z') + n * DAY);
  const dow = (ymd) => new Date(ymd + 'T00:00:00Z').getUTCDay();
  const todayYmd = () => ymdOf(Date.now() + 8 * 3600000); // 台灣的今天
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let view = 'month';           // month | week | day
  let anchor = todayYmd();      // 目前看的那一天
  let picked = todayYmd();      // 點選的日期（月檢視下方顯示當天清單）
  const kept = new Set();       // 這次剛勾完成的任務：先留在畫面上（劃掉），按錯還能取消勾選
  let overdue = null;           // 還沒完成的舊任務（日期早於今天）；null＝還沒讀
  let overdueAt = 0;
  const cache = new Map();      // 'from|to' -> events
  let seq = 0;

  const monthStart = (ymd) => ymd.slice(0, 8) + '01';
  function range() {
    if (view === 'day') return [anchor, anchor];
    if (view === 'week') { const s = add(anchor, -dow(anchor)); return [s, add(s, 6)]; }
    const first = monthStart(anchor); const s = add(first, -dow(first));
    const next = add(first, 32).slice(0, 8) + '01'; const last = add(next, -1);
    return [s, add(last, 6 - dow(last))]; // 月曆格涵蓋的第一天到最後一天
  }
  function title() {
    const y = anchor.slice(0, 4), m = Number(anchor.slice(5, 7));
    if (view === 'month') return `${y}年${m}月`;
    if (view === 'day') return `${y}年${m}月${Number(anchor.slice(8))}日（${WEEK[dow(anchor)]}）`;
    const [s, e] = range();
    return s.slice(0, 7) === e.slice(0, 7) ? `${y}年${m}月` : `${s.slice(0, 4)}年${Number(s.slice(5, 7))}月 – ${Number(e.slice(5, 7))}月`;
  }

  const covers = (ev, d) => ev.start.slice(0, 10) <= d && (ev.end || ev.start).slice(0, 10) >= d;
  const timeOf = (ev) => (ev.allDay ? '' : ev.start.slice(11, 16));
  function eventsOn(events, d) {
    // 已完成的任務不顯示在日曆上（只看還沒做的）
    return events.filter((e) => (!e.done || kept.has(e.id)) && covers(e, d)).sort((a, b) => (a.allDay === b.allDay ? (a.start < b.start ? -1 : 1) : a.allDay ? -1 : 1));
  }
  const kindClass = (k) => (k === '關鍵' ? 'k-key' : k === '工作' ? 'k-work' : k === '個人' ? 'k-me' : 'k-none');

  // 舊任務只在「今天」底下列出：月檢視選了今天，或日檢視看今天
  const showsToday = () => (view === 'month' && picked === todayYmd()) || (view === 'day' && anchor === todayYmd());
  const md = (s) => s.slice(5, 10).replace('-', '/');
  // 還沒完成（日期早於今天）：照日期由新到舊，每張標原本日期；沒有日期的任務不會進來
  function overdueBlock() {
    if (!showsToday() || !overdue) return '';
    const list = overdue.filter((e) => !e.done || kept.has(e.id)).sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0));
    if (!list.length) return '';
    let h = `<div class="cal-overdue"><h3>還沒完成（${list.length}）</h3>`;
    for (const ev of list) {
      const open = /^https:\/\/(www\.|app\.)?notion\.(so|com)\//.test(ev.url) ? ` href="${esc(ev.url)}" target="_blank" rel="noopener"` : '';
      const box = `<button type="button" class="cal-check${ev.done ? ' on' : ''}" data-id="${esc(ev.id)}" aria-label="${ev.done ? '取消完成' : '標示完成'}"></button>`;
      const orig = (ev.end ? `${md(ev.start)} – ${md(ev.end)}` : md(ev.start)) + (ev.allDay ? '' : ' ' + timeOf(ev));
      h += `<div class="cal-row">${box}<a class="cal-item ${kindClass(ev.kind)}${ev.done ? ' done' : ''}"${open}><span class="cal-when">原本 ${esc(orig)}</span><span class="cal-name">${esc(ev.title)}</span>${ev.kind ? `<span class="cal-kind">${esc(ev.kind)}</span>` : ''}${ev.done ? '<span class="cal-kind">✓ 已完成</span>' : ''}</a></div>`;
    }
    return h + '</div>';
  }

  function chip(ev) {
    const t = timeOf(ev);
    return `<span class="cal-ev ${kindClass(ev.kind)}${ev.done ? ' done' : ''}">${t ? `<i>${t}</i> ` : ''}${esc(ev.title)}</span>`;
  }

  function dayList(events, d) {
    const list = eventsOn(events, d);
    const [, m, dd] = d.split('-');
    let h = `<div class="cal-daylist"><h3>${Number(m)}月${Number(dd)}日（${WEEK[dow(d)]}）${d === todayYmd() ? ' · 今天' : ''}</h3>`;
    if (!list.length) h += '<p class="hint">這天沒有事項</p>';
    for (const ev of list) {
      const span = ev.end ? `${ev.start.slice(5, 10).replace('-', '/')} – ${ev.end.slice(5, 10).replace('-', '/')}` : '';
      const when = ev.allDay ? (span || '整天') : timeOf(ev) + (ev.end ? ` – ${ev.end.slice(11, 16) || ev.end.slice(5, 10)}` : '');
      const open = /^https:\/\/(www\.|app\.)?notion\.(so|com)\//.test(ev.url) ? ` href="${esc(ev.url)}" target="_blank" rel="noopener"` : '';
      const box = `<button type="button" class="cal-check${ev.done ? ' on' : ''}" data-id="${esc(ev.id)}" aria-label="${ev.done ? '取消完成' : '標示完成'}"></button>`;
      h += `<div class="cal-row">${box}<a class="cal-item ${kindClass(ev.kind)}${ev.done ? ' done' : ''}"${open}><span class="cal-when">${esc(when)}</span><span class="cal-name">${esc(ev.title)}</span>${ev.kind ? `<span class="cal-kind">${esc(ev.kind)}</span>` : ''}${ev.done ? '<span class="cal-kind">✓ 已完成</span>' : ''}</a></div>`;
    }
    return h + '</div>';
  }

  function paint(events) {
    const today = todayYmd();
    const [s, e] = range();
    const host = $('calBody');
    $('calTitle').textContent = title();
    document.querySelectorAll('#calViews .segb').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    if (view === 'month') {
      let h = '<div class="cal-grid cal-head">' + WEEK.map((w, i) => `<div class="${i === 0 ? 'sun' : ''}">${w}</div>`).join('') + '</div><div class="cal-grid cal-cells">';
      const curMonth = anchor.slice(0, 7);
      for (let d = s; d <= e; d = add(d, 1)) {
        const list = eventsOn(events, d);
        const cls = ['cal-cell'];
        if (d.slice(0, 7) !== curMonth) cls.push('dim');
        if (d === picked) cls.push('picked');
        h += `<button type="button" class="${cls.join(' ')}" data-d="${d}"><span class="cal-num${d === today ? ' today' : ''}">${Number(d.slice(8))}</span>`;
        h += list.slice(0, 3).map(chip).join('');
        if (list.length > 3) h += `<span class="cal-more">+${list.length - 3}</span>`;
        h += '</button>';
      }
      host.innerHTML = h + '</div>' + dayList(events, picked) + overdueBlock() + '<div class="cal-spacer"></div>';
      host.querySelectorAll('.cal-cell').forEach((b) => { b.onclick = () => { picked = b.dataset.d; paint(events); refreshOverdue(); }; });
    } else {
      let h = '';
      for (let d = s; d <= e; d = add(d, 1)) {
        if (view === 'week') h += `<div class="cal-weekday${d === today ? ' is-today' : ''}"><span class="cal-num${d === today ? ' today' : ''}">${Number(d.slice(8))}</span><b>週${WEEK[dow(d)]}</b></div>`;
        h += dayList(events, d).replace(/<h3>.*?<\/h3>/, '');
      }
      host.innerHTML = h + overdueBlock() + '<div class="cal-spacer"></div>';
    }
  }

  // 讀還沒完成的舊任務（只在看今天時讀；一分鐘內不重複讀）
  async function refreshOverdue(force) {
    if (!showsToday()) return;
    if (!force && overdue && Date.now() - overdueAt < 60000) return;
    try {
      const r = await api('/api/calendar/overdue?today=' + todayYmd());
      overdue = r.events || []; overdueAt = Date.now();
    } catch (err) { msg(err.message); return; }
    const [s, e] = range(); paint(cache.get(s + '|' + e) || []);
  }

  async function load() {
    const [s, e] = range();
    const key = s + '|' + e;
    paint(cache.get(key) || []);
    refreshOverdue();
    if (cache.has(key) && Date.now() - cache.get(key + 't') < 60000) return;
    const mine = ++seq;
    $('calStatus').textContent = '讀取中…';
    try {
      const { events } = await api(`/api/calendar?from=${s}&to=${e}`);
      cache.set(key, events); cache.set(key + 't', Date.now());
      if (mine !== seq) return;
      $('calStatus').textContent = '';
      paint(events);
    } catch (err) {
      if (mine !== seq) return;
      $('calStatus').textContent = '';
      msg(err.message);
    }
  }

  // 勾選／取消勾選：先在畫面上改，再通知後端寫進 Notion 的「已完成」；失敗就改回來
  const busy = new Set();
  async function toggle(id) {
    if (busy.has(id)) return;
    const evs = [...cache.values(), overdue || []].filter(Array.isArray).flatMap((l) => l.filter((e) => e.id === id));
    if (!evs.length) return;
    const done = !evs[0].done;
    const set = (v) => evs.forEach((e) => { e.done = v; });
    busy.add(id); set(done);
    if (done) kept.add(id);
    const [s, e] = range(); paint(cache.get(s + '|' + e) || []);
    try { await api('/api/calendar/done', { id, done }); }
    catch (err) { set(!done); if (done) kept.delete(id); msg(err.message); }
    busy.delete(id);
    paint(cache.get(s + '|' + e) || []);
  }
  $('calBody').addEventListener('click', (ev) => {
    const b = ev.target.closest && ev.target.closest('.cal-check');
    if (b) { ev.preventDefault(); toggle(b.dataset.id); }
  });

  function move(n) {
    if (view === 'month') { const [y, m] = anchor.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); anchor = ymdOf(t); picked = anchor; }
    else anchor = add(anchor, view === 'week' ? 7 * n : n);
    load();
  }
  $('calPrev').onclick = () => move(-1);
  $('calNext').onclick = () => move(1);
  $('calToday').onclick = () => { anchor = todayYmd(); picked = anchor; load(); };
  document.querySelectorAll('#calViews .segb').forEach((b) => { b.onclick = () => { view = b.dataset.view; if (view !== 'month') anchor = picked; load(); }; });
  // 左右滑動換月（手機）
  let tx = null;
  $('calBody').addEventListener('touchstart', (e) => { tx = e.touches[0].clientX; }, { passive: true });
  $('calBody').addEventListener('touchend', (e) => { if (tx == null) return; const dx = e.changedTouches[0].clientX - tx; tx = null; if (Math.abs(dx) > 70) move(dx < 0 ? 1 : -1); });

  window.calShow = () => { if (getToken()) load(); };
})();
