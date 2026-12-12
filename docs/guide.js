// 專案「引導者模式」：一步一步問時間、目標、成果，AI 起草規劃和任務，最後一次存進 Notion
// （用到 app.js 裡的 $、api、msg、bindMic、prepareImage、saveProject、celebrate）

const G_STAGES = ['準備期', '執行期', '結案期'];
const G_KINDS = ['關鍵', '工作', '個人'];
const G_PLAN = [
  ['需求與問題分析', ['目前遇到的問題', '主要需求', '目標對象']],
  ['資源需求', ['人力', '經費', '設備', '其他']],
  ['潛在問題與風險', ['可能遇到的問題', '預計解決方式']],
];
let G = null; // 這次引導填的所有東西
let gStep = 0;

const STEPS = [
  { key: 'time', name: '時間' }, { key: 'goals', name: '目標' }, { key: 'outcome', name: '成果' },
  { key: 'plan', name: '規劃' }, { key: 'files', name: '檔案' }, { key: 'taskAsk', name: '任務？' },
  { key: 'tasks', name: '任務' }, { key: 'review', name: '總覽' },
];

// ---------- 日期小工具 ----------
const gPad = (n) => String(n).padStart(2, '0');
const gDay = (d) => `${d.getFullYear()}-${gPad(d.getMonth() + 1)}-${gPad(d.getDate())}`;
const gParse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const gAdd = (s, n) => { const d = gParse(s); d.setDate(d.getDate() + n); return gDay(d); };
const gDiff = (a, b) => Math.round((gParse(b) - gParse(a)) / 86400000);
function gEnd() {
  if (!G.start || !(G.dur > 0)) return '';
  const d = gParse(G.start);
  if (G.unit === '月') d.setMonth(d.getMonth() + Number(G.dur)); else d.setDate(d.getDate() + Number(G.dur) * (G.unit === '週' ? 7 : 1));
  d.setDate(d.getDate() - 1);
  return gDay(d);
}

/** 排任務日期：準備期、執行期、結案期照 2:6:2 分配時間，每個階段裡依任務需要的天數依序排 */
function gSchedule() {
  const end = gEnd();
  if (!G.start || !end) return;
  const total = gDiff(G.start, end) + 1;
  const share = [0.2, 0.6, 0.2];
  let cursor = 0;
  G_STAGES.forEach((stage, i) => {
    const len = i === 2 ? total - cursor : Math.max(1, Math.round(total * share[i]));
    const tasks = G.tasks.filter((t) => t.stage === stage);
    const need = tasks.reduce((n, t) => n + (t.days || 1), 0) || 1;
    let used = 0;
    tasks.forEach((t) => {
      const span = Math.max(1, Math.round(len * (t.days || 1) / need));
      const s = Math.min(cursor + used, total - 1);
      const e = Math.min(cursor + used + span - 1, cursor + len - 1, total - 1);
      t.start = gAdd(G.start, s); t.end = gAdd(G.start, Math.max(s, e));
      used += span;
    });
    cursor += len;
  });
}

// ---------- 畫面小工具 ----------
function gEl(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (k === 'on') Object.entries(v).forEach(([ev, f]) => e.addEventListener(ev, f)); else if (k in e) e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.filter((k) => k != null));
  return e;
}
const gBtn = (text, onClick, cls = 'small-btn') => gEl('button', { type: 'button', className: cls, textContent: text, on: { click: onClick } });
function gNote(text, kind = 'ok') { const n = $('gNote'); n.hidden = !text; n.textContent = text || ''; n.dataset.kind = kind; }
function gSay(box, placeholder, value, onInput) { // 可以打字也可以說話的大框
  const ta = gEl('textarea', { placeholder, value: value || '', on: { input: () => onInput(ta.value) } });
  const mic = gBtn('🎤 說話', () => {}, 'small-btn');
  bindMic(mic, ta);
  box.append(ta, gEl('div', { className: 'g-row' }, mic));
  return ta;
}
function gListEditor(box, items, placeholder, max = 10) { // 一行一個項目，可以新增、刪掉
  const wrap = gEl('div', { className: 'g-list' });
  const paint = () => {
    wrap.innerHTML = '';
    items.forEach((v, i) => {
      const inp = gEl('input', { value: v, placeholder, on: { input: () => { items[i] = inp.value; } } });
      wrap.append(gEl('div', { className: 'g-row' }, inp, gBtn('✕', () => { items.splice(i, 1); paint(); })));
    });
    if (items.length < max) wrap.append(gBtn('＋ 新增一項', () => { items.push(''); paint(); wrap.querySelectorAll('input')[items.length - 1]?.focus(); }));
  };
  paint(); box.append(wrap);
}
async function gAi(step, extra = {}) {
  const label = { goals: '把你說的整理成一條一條的目標', outcome: '整理預期成果', plan: '依目標和成果起草規劃（約 10～20 秒）', tasks: '列出任務、分階段、標出關鍵任務（約 10～20 秒）' }[step];
  gNote(''); busyStart('✨ AI 整理中', label); $('gNext').disabled = true; $('gBack').disabled = true;
  let ok = false;
  try {
    const r = await api('/api/guide/ai', { step, title: $('noteTitle').value, idea: $('text').value, start: G.start, end: gEnd(), goals: G.goals.filter(Boolean), outcome: G.outcome, strategy: G.plan.strategy, ...extra });
    ok = true; return r;
  } catch (e) { gNote(isStop(e) ? '⏹ 已停止 AI，可以自己填' : '🤖 ' + e.message + '（可以自己填）', 'warn'); return null; }
  finally { busyEnd(ok, '', true); $('gNext').disabled = false; $('gBack').disabled = false; }
}

// ---------- 每一步 ----------
const VIEWS = {
  time(box) {
    box.append(gEl('p', { className: 'g-q', textContent: '這個專案預計做多久？從哪天開始？' }));
    const start = gEl('input', { type: 'date', value: G.start, on: { input: () => { G.start = start.value; paintEnd(); } } });
    const dur = gEl('input', { type: 'number', min: 1, value: G.dur, inputMode: 'numeric', on: { input: () => { G.dur = Number(dur.value); paintEnd(); } } });
    const unit = gEl('select', { on: { change: () => { G.unit = unit.value; paintEnd(); } } }, ...['天', '週', '月'].map((u) => gEl('option', { value: u, textContent: u, selected: u === G.unit })));
    const endP = gEl('p', { className: 'hint' });
    const paintEnd = () => { const e = gEnd(); endP.textContent = e ? `📅 ${G.start} ～ ${e}（會填進「執行日期」）` : ''; };
    box.append(gEl('label', {}, '開始日期', start), gEl('label', {}, '預計長度', gEl('div', { className: 'g-row' }, dur, unit)), endP);
    paintEnd();
  },
  goals(box) {
    box.append(gEl('p', { className: 'g-q', textContent: '希望透過這個專案達成什麼？' }), gEl('p', { className: 'hint', textContent: '隨便說或打都可以，AI 會整理成一條一條的目標，存進「本專案目標」表格（可以打勾完成）' }));
    gSay(box, '例如：想讓更多人認識我們的頻道，三個月內訂閱破一千…', G.goalsText, (v) => { G.goalsText = v; });
    box.append(gBtn('✨ AI 整理成目標', async () => {
      if (!G.goalsText.trim()) return gNote('先說說或打一下你的目標', 'warn');
      const r = await gAi('goals', { text: G.goalsText });
      if (r?.goals?.length) { G.goals = r.goals; render(); gNote('✨ 整理好了，可以直接改'); }
    }, 'pill'));
    box.append(gEl('b', { textContent: '目標清單' }));
    gListEditor(box, G.goals, '一個目標');
  },
  outcome(box) {
    box.append(gEl('p', { className: 'g-q', textContent: '專案完成後，實際會產出什麼？' }));
    gSay(box, '例如：10 支短影片、一份成果報告…', G.outcomeText, (v) => { G.outcomeText = v; });
    box.append(gBtn('✨ AI 整理', async () => {
      if (!G.outcomeText.trim()) return gNote('先說說或打一下預期成果', 'warn');
      const r = await gAi('outcome', { text: G.outcomeText });
      if (r?.outcome) { G.outcome = r.outcome; render(); gNote('✨ 整理好了，可以直接改'); }
    }, 'pill'));
    const ta = gEl('textarea', { value: G.outcome, placeholder: '整理後的預期成果（也可以直接寫在這裡）', on: { input: () => { G.outcome = ta.value; } } });
    box.append(gEl('label', {}, '存進 Notion 的內容', ta));
  },
  plan(box) {
    box.append(gEl('p', { className: 'g-q', textContent: 'AI 依目標和成果起草的規劃，請檢查修改' }));
    if (!G.planAsked) {
      G.planAsked = true;
      gAi('plan').then((r) => { if (r) { G.plan = { ...G.plan, ...r, strategy: r.strategy?.length ? r.strategy : G.plan.strategy }; render(); gNote('✨ 起草好了，每一格都可以改'); } });
    }
    box.append(gBtn('🔄 請 AI 重新起草', () => { G.planAsked = false; render(); }));
    for (const [title, keys] of G_PLAN.slice(0, 1)) gPlanGroup(box, title, keys);
    box.append(gEl('b', { textContent: '執行策略' }));
    G.plan.strategy ||= [];
    gListEditor(box, G.plan.strategy, '一個方法或步驟');
    for (const [title, keys] of G_PLAN.slice(1)) gPlanGroup(box, title, keys);
  },
  files(box) {
    box.append(gEl('p', { className: 'g-q', textContent: '有專案檔案或連結要放進去嗎？' }), gEl('p', { className: 'hint', textContent: '沒有就直接按下一步。連結會變成網頁預覽卡；圖片可以直接選。其他檔案（PDF、簡報）請先放雲端再貼連結。' }));
    box.append(gEl('b', { textContent: '連結' }));
    gListEditor(box, G.links, 'https://…');
    box.append(gEl('b', { textContent: '圖片' }));
    const pics = gEl('div', { className: 'g-row', style: 'flex-wrap:wrap' });
    G.images.forEach((im, i) => pics.append(gEl('div', { style: 'position:relative' }, gEl('img', { src: im.data, style: 'width:72px;height:72px;object-fit:cover;border-radius:8px;border:2px solid var(--ink)' }), gBtn('✕', () => { G.images.splice(i, 1); render(); }, 'del-mini'))));
    const file = gEl('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, on: { change: async () => {
      for (const f of file.files) { try { const { data } = await prepareImage(f, false); G.images.push({ data }); } catch (e) { gNote(e.message, 'warn'); } }
      render();
    } } });
    box.append(pics, file, gBtn('🖼️ 選圖片', () => file.click()));
  },
  taskAsk(box) {
    box.append(gEl('p', { className: 'g-q', textContent: '要進入「任務規劃模式」嗎？' }), gEl('p', { className: 'hint', textContent: 'AI 會列出完成這個專案需要的任務、分好階段和種類、排好日期，存進任務庫並連到這個專案。' }));
    box.append(gEl('div', { className: 'g-choice' },
      gBtn('✅ 好，幫我規劃任務', () => { G.taskMode = true; go(gStep + 1); }, 'pill'),
      gBtn('先不用，直接看總覽', () => { G.taskMode = false; go(STEPS.findIndex((s) => s.key === 'review')); }, 'pill danger')));
  },
  tasks(box) {
    box.append(gEl('p', { className: 'g-q', textContent: '完成這個專案需要的任務' }), gEl('p', { className: 'hint', textContent: '粉紅框＝關鍵任務（不做專案就完成不了）。可以改名稱、階段、種類、日期，也可以新增或刪掉。' }));
    if (!G.tasksAsked) {
      G.tasksAsked = true;
      gAi('tasks').then((r) => { if (r?.tasks?.length) { G.tasks = r.tasks; gSchedule(); render(); gNote(`✨ 列好 ${r.tasks.length} 個任務，日期也排好了`); } });
    }
    const bar = gEl('div', { className: 'g-row', style: 'flex-wrap:wrap' },
      gBtn('🔄 AI 重新列', () => { if (!G.tasks.length || confirm('會換掉目前的任務清單，確定嗎？')) { G.tasksAsked = false; render(); } }),
      gBtn('📅 重新排日期', () => { gSchedule(); render(); gNote('📅 照準備期 2：執行期 6：結案期 2 重新排好了'); }));
    // 一次設定全部任務的提醒（整天的任務用「當天／幾天前」，有時間的任務沒有對應的就用最接近的）
    const all = gEl('select', { on: { change: () => {
      if (!all.value) return;
      const map = { d0: ['d0', 'm0'], d1: ['d1', 'd1'], d2: ['d2', 'd2'], w1: ['w1', 'd2'], none: ['none', 'none'] }[all.value];
      G.tasks.forEach((t) => { t.remind = t.time ? map[1] : map[0]; });
      render(); gNote('⏰ 全部任務的提醒都改好了');
    } } }, gEl('option', { value: '', textContent: '⏰ 全部提醒…' }), ...REMIND_DAY.map(([v, l]) => gEl('option', { value: v, textContent: l })));
    bar.append(all);
    box.append(bar, gEl('p', { className: 'hint', textContent: '💡 Notion 的「提醒」程式設定不到，時間到了由這個 APP 推播通知你' }));
    G_STAGES.forEach((stage) => {
      const list = G.tasks.filter((t) => t.stage === stage);
      box.append(gEl('b', { textContent: `${stage}（${list.length}）` }));
      list.forEach((t) => box.append(gTaskCard(t)));
    });
    box.append(gBtn('＋ 新增任務', () => { G.tasks.push({ title: '', stage: '執行期', kind: '工作', days: 1, start: G.start, end: G.start }); render(); }, 'pill'));
  },
  review(box) {
    box.append(gEl('p', { className: 'g-q', textContent: '最後確認：哪裡想改就按「修改」' }));
    const sec = (title, step, ...kids) => box.append(gEl('div', { className: 'g-sum' }, gEl('h3', {}, title, gBtn('修改', () => go(STEPS.findIndex((s) => s.key === step)))), ...kids));
    const p = (t) => gEl('p', { textContent: t });
    const ul = (arr) => gEl('ul', {}, ...arr.filter((x) => String(x).trim()).map((x) => gEl('li', { textContent: x })));
    sec('📅 時間', 'time', p(G.start && gEnd() ? `${G.start} ～ ${gEnd()}` : '（沒填）'));
    sec('🎯 目標', 'goals', G.goals.some((x) => x.trim()) ? ul(G.goals) : p('（沒填）'));
    sec('📦 預期成果', 'outcome', p(G.outcome || '（沒填）'));
    sec('🧭 規劃', 'plan', ...G_PLAN.flatMap(([, keys]) => keys).filter((k) => G.plan[k]).map((k) => p(`${k}：${G.plan[k]}`)), G.plan.strategy?.length ? ul(G.plan.strategy.map((x, i) => `策略 ${i + 1}：${x}`)) : null);
    sec('📎 檔案', 'files', p(`${G.links.filter((x) => x.trim()).length} 個連結、${G.images.length} 張圖片`));
    if (G.taskMode) sec('☑️ 任務', 'tasks', ul(G.tasks.map((t) => `${t.kind === '關鍵' ? '⭐' : ''}${t.title}（${t.stage}，${t.start || '?'}${t.time && t.at ? ' ' + t.at : ''}${t.end && t.end !== t.start ? ' ～ ' + t.end.slice(5) : ''}）`)));
    else sec('☑️ 任務', 'taskAsk', p('不規劃任務'));
  },
};
function gPlanGroup(box, title, keys) {
  box.append(gEl('b', { textContent: title }));
  for (const k of keys) {
    const inp = gEl('textarea', { value: G.plan[k] || '', rows: 2, style: 'min-height:56px', on: { input: () => { G.plan[k] = inp.value; } } });
    box.append(gEl('label', {}, k, inp));
  }
}
function gTaskCard(t) {
  const card = gEl('div', { className: 'g-task' + (t.kind === '關鍵' ? ' key' : '') });
  const title = gEl('input', { value: t.title, placeholder: '要做的事', on: { input: () => { t.title = title.value; } } });
  const sel = (opts, key) => { const s = gEl('select', { on: { change: () => { t[key] = s.value; render(); } } }, ...opts.map((o) => gEl('option', { value: o, textContent: o, selected: o === t[key] }))); return s; };
  const d1 = gEl('input', { type: 'date', value: t.start || '', on: { input: () => { t.start = d1.value; if (t.end && t.end < t.start) { t.end = t.start; d2.value = t.end; } } } });
  const d2 = gEl('input', { type: 'date', value: t.end || '', on: { input: () => { t.end = d2.value; } } });
  // 比照 Notion 的日期：可以加上時間、設定提醒（提醒由 APP 推播）
  const sw = gEl('input', { type: 'checkbox', className: 'sw', checked: !!t.time, on: { change: () => { t.time = sw.checked; if (t.time && !t.at) t.at = '09:00'; render(); } } });
  const rem = gEl('select', { on: { change: () => { t.remind = rem.value; } } });
  t.remind = fillRemindSelect(rem, !!t.time, t.remind);
  card.append(gEl('div', { className: 'g-row' }, title, gBtn('✕', () => { G.tasks.splice(G.tasks.indexOf(t), 1); render(); })),
    gEl('div', { className: 'g-row' }, sel(G_STAGES, 'stage'), sel(G_KINDS, 'kind')),
    gEl('div', { className: 'g-row' }, d1, '～', d2));
  if (t.time) {
    const t1 = gEl('input', { type: 'time', value: t.at || '09:00', on: { input: () => { t.at = t1.value; } } });
    const t2 = gEl('input', { type: 'time', value: t.endAt || '', on: { input: () => { t.endAt = t2.value; } } });
    card.append(gEl('div', { className: 'g-row g-time' }, t1, '～', t2));
  }
  card.append(gEl('div', { className: 'g-row g-opt' }, gEl('label', { className: 'g-sw' }, sw, '包含時間'), gEl('label', { className: 'g-sw' }, '⏰', rem)));
  return card;
}
// 送給後端的日期：{ start, end, remindAt }（提醒時間已經過了就不提醒）
function gTaskDate(t) {
  const start = t.start ? (t.time && t.at ? `${t.start}T${t.at}` : t.start) : '';
  const endDay = t.end || (t.time && t.endAt ? t.start : '');
  const end = endDay ? (t.time && t.at ? `${endDay}T${t.endAt || t.at}` : endDay) : '';
  const at = remindAtOf(start, t.remind || (t.time ? 'm0' : 'd0'));
  return { start, end: end && end > start ? end : '', remindAt: at != null && at > Date.now() ? at : null };
}

// ---------- 復原／重做：每次改動記一份快照（填的內容＋在第幾步） ----------
let gHist = [], gFut = [], gRestoring = false, gTimer = null;
const gSnap = () => { const { planAsked, tasksAsked, ...rest } = G; return JSON.stringify({ G: rest, step: gStep }); };
function gRecord() {
  if (!G || gRestoring) return;
  const now = gSnap();
  if (gHist[gHist.length - 1] === now) return paintUndo();
  gHist.push(now); if (gHist.length > 100) gHist.shift();
  gFut = []; paintUndo();
}
function gApply(snap) {
  const { G: g, step } = JSON.parse(snap);
  G = { ...g, planAsked: G.planAsked, tasksAsked: G.tasksAsked }; // AI 已經跑過就不要因為復原又重跑
  gStep = step; gRestoring = true; gNote(''); render(); gRestoring = false; paintUndo();
}
function paintUndo() { $('gUndo').disabled = gHist.length < 2; $('gRedo').disabled = !gFut.length; }
function gUndo() { clearTimeout(gTimer); gRecord(); if (gHist.length < 2) return; gFut.push(gHist.pop()); gApply(gHist[gHist.length - 1]); gNote('↶ 已復原上一個動作'); }
function gRedo() { if (!gFut.length) return; const s = gFut.pop(); gHist.push(s); gApply(s); gNote('↷ 已重做'); }
$('gUndo').onclick = gUndo;
$('gRedo').onclick = gRedo;
// 打字停下來 0.6 秒才記一次，不會一個字一個字復原
['input', 'change'].forEach((ev) => $('gBody').addEventListener(ev, () => { clearTimeout(gTimer); gTimer = setTimeout(gRecord, 600); }));

// ---------- 流程控制 ----------
function render() {
  const s = STEPS[gStep];
  $('gTitle').textContent = `引導者模式：${s.name}`;
  $('gSteps').innerHTML = '';
  STEPS.forEach((_, i) => $('gSteps').append(gEl('i', { className: i <= gStep ? 'on' : '' })));
  const box = $('gBody'); const y = $('guideSheet').scrollTop; box.innerHTML = '';
  VIEWS[s.key](box);
  $('gBack').textContent = gStep === 0 ? '← 回確認卡' : '← 上一步';
  $('gNext').hidden = s.key === 'taskAsk';
  $('gNext').textContent = s.key === 'review' ? '💾 存進 Notion' : '下一步 →';
  $('guideSheet').scrollTop = y;
  gRecord(); // 每次畫面重畫（新增、刪除、AI 填好、換步驟）都記一份
}
function go(i) {
  gNote('');
  gStep = Math.max(0, Math.min(STEPS.length - 1, i));
  render(); $('guideSheet').scrollTop = 0;
}
function openGuide() {
  if (!G) { gHist = []; gFut = []; }
  if (!G) G = { start: gDay(new Date()), dur: 1, unit: '月', goalsText: '', goals: [], outcomeText: '', outcome: '', plan: {}, links: [], images: [], taskMode: false, tasks: [] };
  $('guideSheet').hidden = false; $('guideBg').hidden = false;
  go(gStep);
}
function closeGuide() { $('guideSheet').hidden = true; $('guideBg').hidden = true; } // 關掉不會清空，再按一次確認送出會回到同一步
$('guideClose').onclick = closeGuide;
$('guideBg').onclick = closeGuide;
$('gBack').onclick = () => {
  if (gStep === 0) return closeGuide();
  // 從總覽往回、且沒有規劃任務：跳回「要不要規劃任務」
  if (STEPS[gStep].key === 'review' && !G.taskMode) return go(STEPS.findIndex((s) => s.key === 'taskAsk'));
  go(gStep - 1);
};
$('gNext').onclick = async () => {
  const key = STEPS[gStep].key;
  if (key === 'time' && G.start && !gEnd()) return gNote('預計長度要填大於 0 的數字', 'warn');
  if (key === 'tasks' && G.tasks.some((t) => !t.title.trim())) return gNote('有任務沒有寫名稱，請填寫或刪掉', 'warn');
  if (key !== 'review') return go(gStep + 1);
  // 存檔
  $('gNext').disabled = true; $('gBack').disabled = true;
  try {
    gNote('🖼️ 上傳圖片中…', 'wait');
    const images = [];
    for (const im of G.images) { im.uploadId ||= (await api('/api/upload', { dataUrl: im.data })).uploadId; images.push({ uploadId: im.uploadId }); }
    gNote('💾 存進 Notion 中…（目標、規劃一起存，約需 10～30 秒）', 'wait');
    const r = await saveProject({
      start: G.start, end: gEnd(), goals: G.goals.map((x) => x.trim()).filter(Boolean), outcome: G.outcome,
      plan: { ...G.plan, strategy: (G.plan.strategy || []).map((x) => x.trim()).filter(Boolean) },
      links: G.links.map((x) => x.trim()).filter(Boolean), images,
    });
    if (!r) return;
    const tasks = G.taskMode ? G.tasks.map((t) => ({ title: t.title.trim(), stage: t.stage, kind: t.kind, ...gTaskDate(t) })) : [];
    const reminds = tasks.filter((t) => t.remindAt != null).length;
    G = null; gStep = 0; closeGuide();
    if (tasks.length) { // 專案存好了，再存任務（分開送，一次請求能呼叫 Notion 的次數有限）
      msg(`✅ 專案存好了，正在存 ${tasks.length} 個任務…`);
      try { const t = await api('/api/guide/tasks', { url: r.url, tasks }); msg(`✅ 已存到「專案庫」，還有 ${t.tasks} 個任務` + (reminds ? `（${reminds} 個時間到會推播提醒）` : '') + (r.goalError ? `；目標沒寫進目標完成庫：${r.goalError}` : '')); }
      catch (e) { msg('專案存好了，但任務沒存成功：' + e.message + '（可以到任務庫手動新增）'); }
    }
    if (typeof celebrate === 'function') celebrate();
  } catch (e) { gNote('存檔失敗：' + e.message, 'warn'); }
  finally { $('gNext').disabled = false; $('gBack').disabled = false; }
};
// 換新的專案想法時，清掉上一次沒存的引導內容
$('noteNextBtn').addEventListener('click', () => { G = null; gStep = 0; });
