// 網頁主程式。這裡沒有任何金鑰：只存一張 30 天到期的通行證在這台裝置。
const API = location.hostname === 'localhost' ? 'http://localhost:8787' : window.APP_CONFIG.API;
const $ = (id) => document.getElementById(id);
// 訊息小卡：從下方滑出，幾秒後自動收起；成功（✅）時放個小慶祝
let msgTimer;
const msg = (t) => {
  const m = $('msg');
  clearTimeout(msgTimer);
  if (!t) { m.classList.remove('show'); return; }
  m.textContent = t;
  m.classList.toggle('ok', t.startsWith('✅'));
  m.classList.add('show');
  if (t.startsWith('✅')) { celebrate(); navigator.vibrate?.(30); Sound.play('success'); }
  if (!/中…/.test(t)) msgTimer = setTimeout(() => m.classList.remove('show'), t.startsWith('✅') ? 4000 : 6000);
};
function celebrate(n = 14) {
  const pool = ['🎉', '✨', '🌟', '💛', '🥳', '👏', '🍀', '🎈'];
  const box = $('burst');
  for (let i = 0; i < n; i++) {
    const e = document.createElement('i');
    e.textContent = pool[Math.floor(Math.random() * pool.length)];
    e.style.left = 10 + Math.random() * 80 + '%';
    e.style.setProperty('--x', (Math.random() * 160 - 80) + 'px');
    e.style.setProperty('--r', (Math.random() * 360 - 180) + 'deg');
    e.style.animationDelay = Math.random() * .25 + 's';
    box.append(e);
    setTimeout(() => e.remove(), 1700);
  }
}

// 打招呼：依時段換一句，每次打開都不太一樣
(function greet() {
  const h = new Date().getHours();
  const sets = h < 5 ? ['夜深了，記完就去睡吧 🌙', '熬夜的靈感最珍貴 ✨']
    : h < 11 ? ['早安！今天也要元氣滿滿 ☀️', '早安，先把腦中的點子倒出來吧 🍳', '新的一天，從記一筆開始 🌱']
    : h < 14 ? ['午安！吃飽了嗎？🍱', '中午好，休息一下也能記點子 🍵']
    : h < 18 ? ['下午好，來點靈感吧 🍰', '午後時光，整理一下想法 📚', '加油，今天快完成了 💪']
    : ['晚安～今天辛苦了 🌆', '晚上好，回顧一下今天吧 🛋️', '收工前，把待辦交給我 ✅'];
  $('greet').textContent = sets[Math.floor(Math.random() * sets.length)];
})();
// 戳一下圖示：晃一晃，噴出小貼紙
$('pageIcon').onclick = () => {
  const el = $('pageIcon');
  el.classList.remove('spin'); void el.offsetWidth; el.classList.add('spin');
  celebrate(5); Sound.play('pop');
};

// 存好後問要不要打開 Notion（等寫字聲和彩帶跑完再跳出來）
// AI 小幫手：預設開啟，設定裡可以關掉
const aiEnabled = () => { try { return localStorage.getItem('ai') !== '0'; } catch { return true; } };
// 把 AI 建議填進確認卡：AI 有給的欄位，以 AI 為準（蓋過範本預設）；AI 沒給的欄位保留範本的值
const lastAi = {};
async function applyAi(db, props) {
  const p = panel(db); await p.ready;
  await tplJobs[db]; // 等範本預設值先套好，AI 再蓋上去
  lastAi[db] = props || {};
  for (const [k, v] of Object.entries(lastAi[db])) p.set(k, v);
}
// 確認卡最上面那行：顯示 AI 做了什麼，或為什麼沒做
function aiNote(db, text, kind = 'ok') {
  const el = $('ai-' + db); if (!el) return;
  el.hidden = !text; el.textContent = text || ''; el.dataset.kind = kind;
}
async function aiSuggest(db, text, onTitle, wantTitle = false) {
  if (!aiEnabled()) return aiNote(db, '');
  if (!text) return;
  aiNote(db, '');
  busyStart('✨ AI 整理中', db === 'knowledge' ? '讀內文、取標題、挑關鍵字（約 5～20 秒）' : '幫你取標題、挑欄位（約 5～10 秒）');
  let ok = false;
  try {
    const r = await api('/api/ai/suggest', { db, text, wantTitle });
    ok = true;
    if (r.notice) return aiNote(db, '🤖 ' + r.notice, 'warn');
    if (r.title && onTitle) onTitle(r.title);
    if (db === 'projects' && r.kind) { // AI 判斷：專案還是節目
      $('kindNote').hidden = false; $('kindNote').dataset.kind = 'ok';
      $('kindNote').textContent = r.kind === '節目' ? '📺 AI 覺得這比較像「節目」：節目的引導流程之後會做，現在先照專案的方式存' : '📁 AI 判斷這是「專案」';
    }
    await applyAi(db, r.props);
    const filled = Object.keys(r.props || {});
    if (r.title && onTitle) filled.unshift('標題');
    aiNote(db, filled.length ? '✨ AI 幫你填了：' + filled.join('、') + '（都可以改）' : '🤖 AI 看過了，沒有找到適合的分類', filled.length ? 'ok' : 'warn');
  } catch (e) { aiNote(db, isStop(e) ? '⏹ 已停止 AI，請自己填' : '🤖 AI 沒回應：' + e.message, 'warn'); }
  finally { busyEnd(ok, '', true); }
}

// 預設開啟；在設定裡可以關掉
const askEnabled = () => { try { return localStorage.getItem('askOpen') !== '0'; } catch { return true; } };
function askOpen(url, where) {
  loadBoard();
  if (!askEnabled() || !url || !/^https:\/\/([\w-]+\.)?notion\.(so|com|site)\//.test(url)) return;
  setTimeout(() => {
    $('askText').textContent = `已經放進「${where}」了，要打開 Notion 看看嗎？`;
    $('askYes').href = url;
    const kind = { 知識庫: 'knowledge', 專案庫: 'project', 任務庫: 'task' }[where];
    $('askOrg').hidden = !kind; // 知識庫、專案庫、任務庫的東西都可以直接去整理庫寫筆記
    $('askOrg').onclick = () => goOrganize(url, kind);
    $('ask').hidden = false; $('askBg').hidden = false;
  }, 900);
}
// 存好後直接到整理庫，打開這一筆的「寫筆記」
async function goOrganize(url, kind = 'knowledge') {
  closeAsk(); Sound.play('tap');
  if (kind !== orgKind) { orgKind = kind; orgItems = []; try { localStorage.setItem('orgKind', kind); } catch {} } // 先切到那一種，再切到整理庫讀取
  document.querySelector('.tab[data-tab="org"]')?.click(); // 切到整理庫（會重新讀一次）
  await orgLoading;
  const pid = (u) => (String(u || '').match(/([0-9a-f]{32})/i) || [])[1]?.toLowerCase();
  const it = orgItems.find((x) => pid(x.url) && pid(x.url) === pid(url));
  if (it) openNote(it); else msg('🗂️ 整理庫還在更新，等一下再按這一筆的「📝 寫筆記」');
}
function closeAsk() { $('ask').hidden = true; $('askBg').hidden = true; }
$('askNo').onclick = closeAsk;
$('askBg').onclick = closeAsk;
$('askYes').onclick = () => { Sound.play('tap'); setTimeout(closeAsk, 300); };

// ===== 整理庫 =====
const ORG_GROUPS = [['todo', '🔴 還沒整理'], ['doing', '🟡 整理中'], ['done', '🟢 已完成']];
const ORG_LABEL = { todo: '還沒整理', doing: '整理中', done: '完成' };
let orgItems = [];
let orgKind = (() => { try { const k = localStorage.getItem('orgKind'); return ['knowledge', 'project', 'task'].includes(k) ? k : 'knowledge'; } catch { return 'knowledge'; } })();
const ORG_KIND = {
  knowledge: { icon: '📚', where: '知識庫', empty: '最近 7 天還沒存知識～去知識庫存一筆吧 📚', hint: '最近 7 天存進知識庫的內容。🔴 還沒整理＝還沒在 APP 寫過筆記；🟡 整理中＝寫過筆記並存起來（或手動按整理中）；🟢 已完成＝打勾 Done、觀看性質是完成，或按「存起來並完成」。' },
  project: { icon: '📁', where: '專案庫', empty: '最近 7 天還沒存專案～去專案庫存一個吧 📁', hint: '最近 7 天存進專案庫的專案。🔴 還沒整理＝還沒補內容；🟡 整理中＝在 APP 補過內容（或手動按整理中）；🟢 已完成＝你按了完成。「專案狀態」可以直接在這裡改，旁邊顯示底下任務完成幾個（引導者模式建的任務算在專案裡，不會單獨出現在任務）。' },
  task: { icon: '✅', where: '任務庫', empty: '最近 7 天還沒存任務～去任務庫存一個吧 ✅', hint: '最近 7 天存進任務庫的任務（引導者模式一次建的任務不放在這裡，進度看專案）。🔴 還沒整理＝還沒補內容；🟡 整理中＝補過內容或手動按整理中；🟢 已完成＝Notion 的「已完成」打勾，這裡按完成也會幫你勾。' },
};
let projectStages = null; // 專案狀態的選項（照 Notion，第一次用到才讀）
let orgLoading = Promise.resolve(); // 目前這一次讀取整理庫（「去整理庫」會等它讀完）
function isToday(ts) { const a = new Date(ts), b = new Date(); return a.toDateString() === b.toDateString(); }
function paintOrganize() {
  const count = (st) => orgItems.filter((i) => i.status === st).length;
  $('orgToday').textContent = orgItems.filter((i) => isToday(i.savedAt)).length;
  $('orgTodo').textContent = count('todo'); $('orgDoing').textContent = count('doing'); $('orgDone').textContent = count('done');
  const list = $('orgList'); list.innerHTML = '';
  document.querySelectorAll('#orgKinds .segb').forEach((b) => b.classList.toggle('on', b.dataset.kind === orgKind));
  $('orgHint').textContent = ORG_KIND[orgKind].hint + ' 每天在設定的時間（預設晚上 10 點）提醒你沒整理完的。7 天後從這裡消失，Notion 裡照樣保留。';
  if (!orgItems.length) { const p = document.createElement('p'); p.className = 'empty-org'; p.textContent = ORG_KIND[orgKind].empty; list.append(p); return; }
  for (const [st, label] of ORG_GROUPS) {
    const items = orgItems.filter((i) => (i.status === 'unknown' ? 'todo' : i.status) === st);
    if (!items.length) continue;
    const g = document.createElement('section'); g.className = 'org-group g-' + st;
    const h = document.createElement('h3'); h.textContent = `${label}（${items.length}）`; g.append(h);
    for (const it of items) {
      const row = document.createElement('div'); row.className = 'org-item';
      const title = document.createElement('a'); title.className = 'org-title'; title.textContent = it.title;
      if (it.url && /^https:\/\/([\w-]+\.)?notion\.(so|com|site)\//.test(it.url)) { title.href = it.url; title.target = '_blank'; title.rel = 'noopener'; }
      const meta = document.createElement('span'); meta.className = 'org-meta';
      meta.textContent = (isToday(it.savedAt) ? '今天 ' : fmtDate(it.savedAt).split(' ')[0] + ' ') + `· 剩 ${daysLeft(it.savedAt)} 天` + (it.kind === 'task' && it.date ? ` · 📅 ${fmtTaskDate(it)}` : '') + (it.kind === 'project' && it.progress ? ` · ${it.progress.total ? `任務完成 ${it.progress.done}/${it.progress.total}${it.progress.more ? '+' : ''}` : '還沒有任務'}` : '');
      const stageSel = it.kind === 'project' ? makeStageSelect(it) : null;
      const seg = document.createElement('div'); seg.className = 'seg';
      for (const s2 of ['todo', 'doing', 'done']) {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = ORG_LABEL[s2]; b.classList.add('segb');
        if (s2 === it.status) b.classList.add('on');
        b.onclick = async () => {
          if (s2 === it.status) return;
          const old = it.status; it.status = s2; paintOrganize();
          try { await api('/api/organize/status', { id: it.id, status: s2 }); if (s2 === 'done') { celebrate(8); Sound.play('success'); } }
          catch (e) { it.status = old; paintOrganize(); msg(e.message); }
        };
        seg.append(b);
      }
      const write = document.createElement('button'); write.type = 'button'; write.className = 'write-btn segb'; write.textContent = '📝 寫筆記';
      write.onclick = () => openNote(it);
      const trash = document.createElement('button'); trash.type = 'button'; trash.className = 'trash-btn segb'; trash.textContent = '🗑️'; trash.setAttribute('aria-label', '刪除');
      trash.onclick = async () => {
        if (!confirm(`要刪掉「${it.title}」嗎？\n\nNotion 裡的這一頁會放進垃圾桶（30 天內可以在 Notion 救回來），整理庫和公佈欄也會一起拿掉。`)) return;
        row.classList.add('tearing');
        try {
          await api('/api/organize/delete', { id: it.id });
          orgItems = orgItems.filter((x) => x.id !== it.id);
          setTimeout(paintOrganize, 250); loadBoard();
          msg('🗑️ 已刪除（Notion 垃圾桶可以救回）');
        } catch (e) { row.classList.remove('tearing'); msg(e.message); }
      };
      const actions = document.createElement('div'); actions.className = 'org-actions'; actions.append(seg, write, trash);
      row.append(title, meta); if (stageSel) row.append(stageSel); row.append(actions); g.append(row);
    }
    list.append(g);
  }
}
document.querySelectorAll('#orgKinds .segb').forEach((b) => { b.onclick = () => {
  if (b.dataset.kind === orgKind) return;
  orgKind = b.dataset.kind; try { localStorage.setItem('orgKind', orgKind); } catch {}
  orgItems = []; loadOrganize();
}; });
// 寫筆記：照這一頁的範本格式（段落標題）分段填；沒有範本格式就一整段加在最後面。草稿存在這台手機
let noteItem = null, noteSections = [], noteItems = {};
// 打開時 Notion 裡原本的內容，用來比對「改了哪些」
let origItems = {}, origPlain = {}, origOrder = {};
const strip = (x) => JSON.stringify({ ...x, bid: undefined, locked: undefined, dirty: undefined });
// 範本按鈕的對照：段落名稱有「大綱」→ 重點按鈕；有「回顧」或「問題」→ 一般問題
const presetOf = (sec) => sec.preset !== undefined ? sec.preset : (!sec.hasButton ? null : /大綱|摘要|文獻/.test(sec.text) ? 'point' : /回顧|問題/.test(sec.text) ? 'qa' : null);
const draftKey = (id) => 'draft3-' + id;
function readDraft(id) { try { return JSON.parse(localStorage.getItem(draftKey(id)) || '{}'); } catch { return {}; } }
function saveDraft() {
  if (!noteItem) return;
  const d = { edited: true, other: $('noteText').value, sec: {}, items: noteItems, notes: sectionNotes };
  document.querySelectorAll('#noteFields textarea[data-id]').forEach((t) => { d.sec[t.dataset.id] = t.value; });
  try { localStorage.setItem(draftKey(noteItem.id), JSON.stringify(stripImages(d))); } catch {}
  pushHistory();
  updateCount();
}
// 草稿不存圖片本身（太大），圖片只留在這次打開的筆記本裡
function stripImages(d) {
  return JSON.parse(JSON.stringify(d, (k, v) => (k === 'images' ? undefined : v)));
}
function updateCount() {
  const n = [...document.querySelectorAll('#noteSheet textarea')].reduce((x, t) => x + t.value.length, 0);
  $('noteCount').textContent = n + ' 字';
}
async function openNote(it) {
  noteItem = it; noteSections = [];
  const isKnowledge = (it.kind || 'knowledge') === 'knowledge';
  $('modeAi').hidden = !isKnowledge; if (!isKnowledge) setMode(false); // AI 撰寫是為影片、書的筆記設計的，專案和任務只用手動寫
  $('noteFor').textContent = (ORG_KIND[it.kind || 'knowledge']?.icon || '📚') + ' ' + it.title; $('noteFor').href = it.url || '#';
  const d = readDraft(it.id);
  $('noteText').value = d.other || '';
  const box = $('noteFields'); box.innerHTML = '<p class="hint">讀取範本格式中…</p>';
  $('noteOtherLabel').textContent = '筆記';
  $('noteSheet').hidden = false; $('noteBg').hidden = false;
  setMode(false); $('aiStatus').textContent = ''; $('aiHint').value = '';
  let video = null;
  try { const o = await api('/api/organize/outline?id=' + it.id); noteSections = o.sections; video = o.video; }
  catch (e) { if (noteGone(e)) return; noteSections = []; }
  if (noteItem !== it) return;
  // 影片放在筆記本最上面，邊看邊寫（往下捲也會黏在上方）
  const src = embedSrc(video);
  $('notePlayer').hidden = !src;
  $('notePlayer').innerHTML = src ? `<iframe src="${src}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" title="影片"></iframe>` : '';
  if (video?.platform === 'IG' || video?.platform === 'Threads') $('notePlayer').classList.add('tall'); else $('notePlayer').classList.remove('tall');
  ytId = video?.platform === 'YouTube' ? video.id : null; ytTime = 0; curTarget = null;
  $('snapRow').hidden = !src;
  setupTranscript();
  const fr = $('notePlayer').querySelector('iframe'); if (fr) fr.addEventListener('load', () => { listenYouTube(); setTimeout(listenYouTube, 1500); });
  box.innerHTML = '';
  // 已經存進 Notion 的筆記先讀出來，可以直接修改（有沒存的草稿就先用草稿）
  origItems = {}; origPlain = {}; origOrder = {};
  const hasDraft = !!d.edited; // 只有真的動過才算草稿
  noteItems = hasDraft ? (d.items || {}) : {};
  sectionNotes = hasDraft ? (d.notes || {}) : {};
  for (const sec of noteSections) {
    const ex = sec.existing;
    if (!ex) continue;
    if (ex.items) {
      origItems[sec.id] = Object.fromEntries(ex.items.map((x) => [x.bid, strip(x)]));
      origOrder[sec.id] = ex.items.map((x) => x.bid);
      if (!hasDraft) noteItems[sec.id] = JSON.parse(JSON.stringify(ex.items));
    } else if (ex.paraIds) origPlain[sec.id] = { text: ex.text || '', ids: ex.paraIds };
  }
  noteSrc = src;
  const secVals = {};
  for (const sec of noteSections) secVals[sec.id] = hasDraft ? ((d.sec || {})[sec.id] ?? origPlain[sec.id]?.text ?? '') : (origPlain[sec.id]?.text || '');
  renderFields(secVals);
  const hasSections = !!box.children.length;
  if (hasDraft && !hasSections && d.other) $('noteText').value = d.other;
  if (hasSections) $('noteText').value = '';
  updateCount();
  undoStack = []; future = []; pushHistory(true); paintUndo();
}
// 依目前的 noteItems 和文字內容，重畫筆記本的段落（打開、上一步、復原都會用到）
let noteSrc = null;
const isKnowledgeNote = () => (noteItem?.kind || 'knowledge') === 'knowledge';
function renderFields(secVals) {
  const box = $('noteFields'); box.innerHTML = '';
  for (const sec of noteSections) {
    if (/影片/.test(sec.text) && noteSrc) continue; // 「課程影片」那一段就用上面的播放器，不用再寫
    if (sec.existing?.container) continue; // 底下都是收合清單的標題（例如快速回顧），每個收合清單自己一格
    const preset = presetOf(sec);
    if (preset) { box.append(buildPreset(sec, preset)); continue; }
    const wrap = document.createElement('label'); wrap.className = 'note-sec plain-sec'; wrap.hidden = isKnowledgeNote(); // 知識庫的一般段落改在 AI 模式填；專案、任務沒有 AI 模式，直接在這裡寫
    const head = document.createElement('div'); head.className = 'note-sec-head';
    const name = document.createElement('span'); name.textContent = sec.text;
    const ta = document.createElement('textarea'); ta.rows = 3; ta.dataset.id = sec.id; ta.value = secVals[sec.id] || '';
    ta.placeholder = `寫進「${sec.text}」`; ta.dataset.name = sec.text; ta.addEventListener('input', saveDraft);
    head.append(name); wrap.append(head, ta); box.append(wrap);
  }
  const hasSections = !!box.children.length;
  if (hasSections && !box.querySelector('.note-sec:not(.plain-sec)')) {
    if (isKnowledgeNote()) { const tip = document.createElement('p'); tip.className = 'hint'; tip.textContent = '這一頁的段落都是一般文字段落，請到「✨ AI 撰寫」填寫'; box.prepend(tip); }
  }
  $('noteOther').hidden = hasSections || !$('aiPanel').hidden; $('noteMic').hidden = true;
  if (!$('aiPanel').hidden) { renderVoiceList(); renderPreview(); }
}

function markTarget(el) { document.querySelectorAll('#noteFields .target').forEach((x) => x.classList.remove('target')); el.classList.add('target'); }

// ===== 上一步／復原 =====
let undoStack = [], future = [], histTimer = null;
function snapshot() {
  const sec = {}; document.querySelectorAll('#noteFields textarea[data-id]').forEach((t) => { sec[t.dataset.id] = t.value; });
  return JSON.stringify({ items: noteItems, notes: sectionNotes, sec, other: $('noteText').value });
}
function pushHistory(now) {
  clearTimeout(histTimer);
  const go = () => { const snap = snapshot(); if (undoStack[undoStack.length - 1] !== snap) { undoStack.push(snap); if (undoStack.length > 40) undoStack.shift(); future = []; paintUndo(); } };
  if (now) go(); else histTimer = setTimeout(go, 500); // 連續打字合併成一步
}
function applySnap(snap) {
  const st = JSON.parse(snap);
  noteItems = st.items || {}; sectionNotes = st.notes || {}; $('noteText').value = st.other || '';
  renderFields(st.sec || {}); updateCount(); paintUndo();
  try { const d = JSON.parse(snap); localStorage.setItem(draftKey(noteItem.id), JSON.stringify({ edited: true, ...stripImages(d) })); } catch {}
}
function paintUndo() { $('undoBtn').disabled = undoStack.length < 2; $('redoBtn').disabled = !future.length; }
$('undoBtn').onclick = () => { clearTimeout(histTimer); pushHistory(true); if (undoStack.length < 2) return; future.push(undoStack.pop()); applySnap(undoStack[undoStack.length - 1]); };
$('redoBtn').onclick = () => { if (!future.length) return; const snap = future.pop(); undoStack.push(snap); applySnap(snap); };

// 「＋ 重點／＋ 副重點／＋ 一般問題」：和 Notion 範本按鈕插入的格式一樣
function field(tag, placeholder, value, onInput, cls) {
  const e = document.createElement(tag); e.placeholder = placeholder; e.value = value || ''; if (cls) e.className = cls;
  if (tag === 'textarea') e.rows = 2;
  e.addEventListener('input', () => { onInput(e.value); saveDraft(); });
  return e;
}
function smallBtn(text, onClick, cls = 'add-btn') { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = text; b.onclick = onClick; return b; }
// 網址書籤清單：每列一個網址，存進 Notion 會變成書籤（有網站預覽卡）
function linkList(holder) {
  holder.links ||= [];
  const box = document.createElement('div'); box.className = 'links';
  const paint = () => {
    box.innerHTML = '';
    holder.links.forEach((u, k) => {
      const row = document.createElement('div'); row.className = 'link-row';
      const inp = field('input', 'https://網址', u, (v) => { holder.links[k] = v.trim(); });
      inp.type = 'url'; inp.inputMode = 'url';
      row.append(document.createTextNode('🔖'), inp, smallBtn('✕', () => { holder.links.splice(k, 1); paint(); saveDraft(); }, 'del-inline'));
      box.append(row);
    });
    box.append(smallBtn('＋ 網址書籤', () => { holder.links.push(''); paint(); saveDraft(); box.querySelector('.link-row:last-of-type input')?.focus(); }, 'add-btn tiny'));
  };
  paint();
  return box;
}
// ===== 圖片 =====
let curTarget = null; // 目前正在寫的那一格（小重點或一般問題）
// 找出截圖裡「真的有影片」的範圍：一列一列看，亮點多的才算畫面；取最長的一段（標題、進度條這種零星文字會被排除）
function findVideoBox(img) {
  const W = 200, H = Math.round(img.height * (W / img.width));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data;
  const lit = (x, y) => { const i = (y * W + x) * 4; return px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 > 28; };
  const rowOn = []; for (let y = 0; y < H; y++) { let n = 0; for (let x = 0; x < W; x++) n += lit(x, y); rowOn.push(n / W > 0.45); }
  let best = [0, -1], start = -1, gap = 0, dark = false;
  for (let y = 0; y <= H; y++) {
    if (y < H && rowOn[y]) { if (start < 0) start = y; gap = 0; }
    else if (start >= 0) {
      if (y < H && ++gap <= 2) continue; // 允許很短的暗線
      const end = y - gap; if (end - start > best[1] - best[0]) best = [start, end]; start = -1; gap = 0;
    }
  }
  if (best[1] - best[0] < H * 0.15) {
    // 備用：影片畫面很暗時，改找「不是純黑」而且高度接近 16:9 的那一段（黑邊通常是純黑，暗畫面多少有雜訊）
    const notBlack = (x, y) => { const i = (y * W + x) * 4; return px[i] + px[i + 1] + px[i + 2] > 18; };
    const rowAny = []; for (let y = 0; y < H; y++) { let n = 0; for (let x = 0; x < W; x++) n += notBlack(x, y); rowAny.push(n / W > 0.5); }
    const want = W * 9 / 16; let pick = null; start = -1;
    for (let y = 0; y <= H; y++) {
      if (y < H && rowAny[y]) { if (start < 0) start = y; }
      else if (start >= 0) { const hgt = y - start; if (Math.abs(hgt - want) < want * 0.2 && (!pick || Math.abs(hgt - want) < Math.abs(pick[1] - pick[0] - want))) pick = [start, y - 1]; start = -1; }
    }
    if (!pick) return null;
    best = pick; dark = true;
  }
  let [top, bottom] = best;
  const test = dark ? (x, y) => { const i = (y * W + x) * 4; return px[i] + px[i + 1] + px[i + 2] > 18; } : lit;
  const colOn = (x) => { let n = 0; for (let y = top; y <= bottom; y++) n += test(x, y); return n / (bottom - top + 1) > (dark ? 0.5 : 0.15); };
  let left = 0, right = W - 1; while (left < right && !colOn(left)) left++; while (right > left && !colOn(right)) right--;
  const k = img.width / W;
  const box = { x: Math.floor(left * k), y: Math.floor(top * k), w: Math.ceil((right - left + 1) * k), h: Math.ceil((bottom - top + 1) * k) };
  return box.w * box.h > img.width * img.height * 0.92 ? null : box; // 幾乎整張都是畫面就不用裁
}
// 把整張圖縮成最長 1600px 的 JPEG（保留下來，之後可以重新裁切）
function toJpeg(img, b = { x: 0, y: 0, w: img.width, h: img.height }, max = 1600) {
  const k = Math.min(1, max / Math.max(b.w, b.h));
  const c = document.createElement('canvas'); c.width = Math.round(b.w * k); c.height = Math.round(b.h * k);
  c.getContext('2d').drawImage(img, b.x, b.y, b.w, b.h, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}
function loadImg(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('讀不到這張圖片')); i.src = src; }); }
// 回傳 { data: 裁好的圖, orig: 原圖, found: 有沒有自動找到影片範圍 }
async function prepareImage(file, crop) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImg(url);
    const orig = toJpeg(img, undefined, 2000);
    const box = crop ? findVideoBox(img) : null;
    return { data: box ? toJpeg(img, box) : toJpeg(img), orig, found: !!box };
  } finally { URL.revokeObjectURL(url); }
}
function compressImage(file, crop = false) { // 舊的寫法（保留給其他地方用）
  return new Promise((resolve, reject) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const b = (crop && findVideoBox(img)) || { x: 0, y: 0, w: img.width, h: img.height };
      const k = Math.min(1, 1600 / Math.max(b.w, b.h));
      const c = document.createElement('canvas'); c.width = Math.round(b.w * k); c.height = Math.round(b.h * k);
      c.getContext('2d').drawImage(img, b.x, b.y, b.w, b.h, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('讀不到這張圖片'));
    img.src = url;
  });
}
async function addImageTo(holder, file, extra = {}) {
  if (!holder) return msg('先點一下要放圖片的那一格（小重點或一般問題）');
  try {
    const { data, orig, found } = await prepareImage(file, !!extra.crop);
    const im = { data, orig, caption: extra.caption || '', link: extra.link || '' };
    (holder.images ||= []).push(im);
    saveDraft(); renderFields(currentSecVals());
    if (extra.crop && !found) { msg('找不到影片範圍，請自己框選'); openCropper(im); } // 自動抓不到才手動裁
    else msg(extra.crop ? '🖼️ 已自動裁好放進去了' : '🖼️ 圖片放進去了');
  } catch (e) { msg(e.message); }
}
function currentSecVals() { const v = {}; document.querySelectorAll('#noteFields textarea[data-id]').forEach((t) => { v[t.dataset.id] = t.value; }); return v; }
function imageList(holder) {
  holder.images ||= [];
  const box = document.createElement('div'); box.className = 'imgs';
  holder.images.forEach((im, k) => {
    const fig = document.createElement('figure'); fig.className = 'img-item';
    const pic = document.createElement('img'); pic.src = im.data || im.preview || ''; pic.alt = ''; // 已存的圖片用 Notion 的預覽網址
    fig.append(pic);
    const cap = field('input', '圖片說明（可空白）', im.caption, (v) => { im.caption = v; });
    fig.append(cap, smallBtn('✕', () => { holder.images.splice(k, 1); saveDraft(); renderFields(currentSecVals()); }, 'del-mini'));
    if (im.data) fig.append(smallBtn('✂️ 裁切', () => openCropper(im), 'add-btn tiny crop-btn'));
    box.append(fig);
  });
  box.append(smallBtn('＋ 圖片', () => { curTarget = holder; pendingExtra = {}; $('imgPick').click(); }, 'add-btn tiny'));
  return box;
}
let pendingExtra = {};
$('imgPick').onchange = () => { const f = $('imgPick').files[0]; $('imgPick').value = ''; if (f) addImageTo(curTarget, f, pendingExtra); };
// 貼上圖片：在筆記本裡貼上（例如複製的截圖），放進正在寫的那一格
$('noteSheet').addEventListener('paste', (e) => {
  const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
  if (!f) return;
  e.preventDefault();
  addImageTo(curTarget, f);
});

// ===== 影片截圖：記下目前播放時間，選手機截圖放進正在寫的那一格 =====
let ytTime = 0, ytId = null;
window.addEventListener('message', (e) => {
  if (!/youtube(-nocookie)?\.com$/.test(new URL(e.origin).hostname)) return;
  try { const d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; if (d?.info && typeof d.info.currentTime === 'number') ytTime = d.info.currentTime; } catch {}
});
function ytCommandArgs(func, args) {
  $('notePlayer').querySelector('iframe')?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
}
function ytCommand(func) { // 叫 YouTube 播放器暫停／播放
  $('notePlayer').querySelector('iframe')?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
}
function listenYouTube() { // 請 YouTube 播放器回報目前時間
  const f = $('notePlayer').querySelector('iframe');
  if (f) f.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*');
}
// ===== 逐字稿（只有 YouTube）：按按鈕請 AI 聽寫，只在 APP 參考，不存進 Notion =====
// 存在這支手機上（以影片編號分），下次打開同一支影片不用再花 AI 額度；最多留 8 支
let trLines = null;
const trKey = (id) => 'tr1-' + id;
const fmtTime = (t) => {
  const s = Math.max(0, Math.floor(t)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${p(m)}:${p(s % 60)}`;
};
function setupTranscript() {
  trLines = null;
  if (ytId) { try { trLines = JSON.parse(localStorage.getItem(trKey(ytId)) || 'null')?.lines || null; } catch {} }
  $('trBtn').hidden = !ytId; $('trBtn').disabled = false;
  $('trBtn').textContent = trLines ? '🔄 重新產生逐字稿' : '📜 產生逐字稿';
  $('trStatus').textContent = '';
  renderTranscript();
}
function renderTranscript() {
  const box = $('trLines'); box.innerHTML = '';
  $('trBox').hidden = !ytId || (!trLines?.length && !$('trStatus').textContent);
  for (const ln of trLines || []) {
    const row = document.createElement('div'); row.className = 'tr-line';
    if (typeof ln.t === 'number') {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'tr-time'; b.textContent = fmtTime(ln.t); b.title = '跳到這裡播放';
      b.onclick = () => { ytCommandArgs('seekTo', [ln.t, true]); ytCommand('playVideo'); };
      row.append(b);
    }
    const s = document.createElement('span'); s.textContent = ln.text; row.append(s);
    box.append(row);
  }
}
// 給 AI 撰寫參考的文字版
const transcriptText = () => (trLines || []).map((l) => (typeof l.t === 'number' ? `[${fmtTime(l.t)}] ` : '') + l.text).join('\n');
function keepTranscript(id, lines) {
  try {
    localStorage.setItem(trKey(id), JSON.stringify({ at: Date.now(), lines }));
    const all = Object.keys(localStorage).filter((k) => k.startsWith('tr1-'))
      .map((k) => { try { return [k, JSON.parse(localStorage.getItem(k)).at || 0]; } catch { return [k, 0]; } })
      .sort((a, b) => b[1] - a[1]);
    all.slice(8).forEach(([k]) => localStorage.removeItem(k)); // 太舊的刪掉，不佔手機空間
  } catch {}
}
// ===== AI 工作中：畫面最上方的大橫幅＋做完的提醒 =====
// APP 在畫面上：音效＋震動＋彩帶；APP 在背景：後端推播通知到這支手機（service worker 會判斷要不要跳）
let busyDepth = 0, busyT0 = 0, busyTick = null, busyPending = null;
let busyCtl = null, busyStopped = false; // 按「停止」時用來中斷正在跑的 AI 請求
function busyStart(title, step) {
  if (busyDepth++ > 0) return; // 已經在跑（一鍵整理的中間步驟）：標題和步驟由外層決定
  busyCtl = new AbortController(); busyStopped = false;
  busyT0 = Date.now(); $('aiBusyTitle').textContent = title || 'AI 工作中';
  $('aiBusy').hidden = false; paintBusyTime(); busyTick = setInterval(paintBusyTime, 1000);
  busyStep(step || '');
}
function busyStep(t) { $('aiBusyStep').textContent = t; }
// ⏹ 停止：中斷正在跑的 AI 請求，收起橫幅
$('aiBusyStop').onclick = () => {
  if (!busyCtl) return;
  busyStopped = true; busyCtl.abort();
  busyDepth = 0; clearInterval(busyTick); $('aiBusy').hidden = true;
  msg('⏹ 已停止 AI，可以自己填，或再按一次讓 AI 重來');
};
const isStop = (e) => e?.stopped || e?.name === 'AbortError';
function paintBusyTime() {
  const s = Math.floor((Date.now() - busyT0) / 1000);
  $('aiBusyTime').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
// ok＝成功；text＝完成時要說的話（失敗時不另外跳，錯誤原因已經寫在筆記本裡）
// quiet＝很快的小事（填欄位、挑範本）：做完只收起橫幅，不放彩帶
function busyEnd(ok, text, quiet = false) {
  if (busyDepth > 0) busyDepth--;
  if (busyDepth > 0) return; // 一鍵整理的中間步驟：等最後一步再提醒
  clearInterval(busyTick); $('aiBusy').hidden = true; busyCtl = null;
  if (busyStopped) return; // 使用者按了停止：已經說明過了
  if (quiet) { // 很快的小事：不放彩帶，但一樣跳通知（後端不會推這種的，由 APP 自己跳）
    if (ok) localNotify(busyTitleDone(), true); // 不管 APP 有沒有開著都跳通知
    return;
  }
  if (!ok) { Sound.play('error'); return; }
  localNotify(text); // 有開推播的手機由後端推（不管 APP 開著沒）；沒開的由 APP 自己跳
  if (document.visibilityState === 'visible') aiDoneCheer(text);
  else busyPending = text; // 回到 APP 時再放彩帶
}
function aiDoneCheer(text) {
  Sound.play('success'); try { navigator.vibrate?.([120, 60, 120]); } catch {}
  celebrate(18); msg(text);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (busyPending) { const t = busyPending; busyPending = null; aiDoneCheer(t); }
  clearAiNotices();
});
// 回到 APP：收掉「AI 做好了」的通知和圖示上的未讀數字（已經看到了）
async function clearAiNotices() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    (await reg?.getNotifications({ tag: 'ai-done' }))?.forEach((n) => n.close());
    navigator.clearAppBadge?.();
  } catch {}
}
// 這支手機的推播地址（有開通知才有）：送給後端，AI 做完只推給這支手機
async function pushEndpoint() {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return undefined;
    const reg = await navigator.serviceWorker?.getRegistration();
    return (await reg?.pushManager.getSubscription())?.endpoint || undefined;
  } catch { return undefined; }
}
// 沒有推播地址時的備案：APP 自己跳通知（APP 還在背景跑才有用）
// force＝後端不會推播的小事（例如任務的 AI 理解），一定由 APP 自己跳
async function localNotify(text, force = false) {
  try {
    if (!force && await pushEndpoint()) return; // 後端會推播，不用重複
    if (Notification.permission === 'granted') (await navigator.serviceWorker?.getRegistration())?.showNotification('✨ AI 做好了', { body: text, tag: 'ai-done', renotify: true, requireInteraction: true, vibrate: [200, 100, 200], icon: 'icon-192.png', badge: 'icon-192.png' });
  } catch {}
}
const busyTitleDone = () => ($('aiBusyTitle').textContent.replace(/^[^\p{L}]+/u, '').replace(/中$/, '') || 'AI') + '好了，回來確認一下吧';

// 產生逐字稿；成功回 true（一鍵整理也會用到；notify＝做完要不要推播）
async function genTranscript(it, notify = false) {
  const vid = ytId;
  let ok = false;
  $('trBtn').disabled = true;
  $('trStatus').textContent = '📜 AI 正在聽影片…（長影片約 2～4 分鐘，可以先邊看邊寫）';
  renderTranscript(); $('trBox').open = true;
  busyStart('📜 AI 正在聽寫逐字稿', '把影片說的話一句一句寫下來（長影片約 2～4 分鐘）');
  try {
    const { lines } = await apiJob('/api/organize/transcript', { id: it.id, notify: notify ? await pushEndpoint() : undefined });
    if (noteItem !== it) return false;
    trLines = lines; keepTranscript(vid, lines);
    $('trStatus').textContent = '';
    $('trBtn').textContent = '🔄 重新產生逐字稿';
    ok = true;
    return true;
  } catch (e) { if (noteGone(e)) return false; if (noteItem === it) $('trStatus').textContent = isStop(e) ? '⏹ 已停止' : '🤖 ' + e.message; return false; }
  finally {
    if (noteItem === it) { $('trBtn').disabled = false; renderTranscript(); }
    busyEnd(ok, '📜 逐字稿好了！點時間可以跳到那裡播放，AI 撰寫也會參考它');
  }
}
$('trBtn').onclick = async () => {
  if (!noteItem || !ytId) return;
  if (trLines && !confirm('重新產生會再用一次 AI 額度，確定嗎？')) return;
  await genTranscript(noteItem, true);
};
// ⚡ 一鍵整理影片重點：YouTube 沒有逐字稿就先自動產生，再照範本架構整理重點
$('aiOne').onclick = async () => {
  if (!noteItem) return;
  const it = noteItem;
  // 已經有重點／問題時，AI 會再加一份在後面，先問一下避免重複
  if (Object.values(noteItems).some((v) => Array.isArray(v) && v.length) && !confirm('筆記裡已經有內容了，AI 會再整理一份加在後面，確定嗎？')) return;
  $('aiOne').disabled = true; $('aiGo').disabled = true;
  let done = false;
  const needTr = ytId && !trLines?.length;
  busyStart('⚡ AI 一鍵整理中');
  try {
    if (needTr) {
      $('aiStatus').textContent = '📜 第 1 步：先把影片聽寫成逐字稿…（長影片約 2～4 分鐘）';
      busyStep('第 1 步／共 2 步：聽寫逐字稿（長影片約 2～4 分鐘）');
      const ok = await genTranscript(it);
      if (noteItem !== it || busyStopped) return;
      // 逐字稿失敗也沒關係，改成直接看影片整理
      $('aiStatus').textContent = ok ? '✨ 第 2 步：照範本架構整理重點…' : '📜 逐字稿沒成功，改成直接看影片整理…';
      busyStep(ok ? '第 2 步／共 2 步：照範本架構整理重點' : '逐字稿沒成功，改成直接看影片整理');
    } else busyStep('照範本架構整理重點（約 30 秒～1 分鐘）');
    done = await runAi(null);
  } finally {
    $('aiOne').disabled = false; $('aiGo').disabled = false;
    busyEnd(done, '✨ AI 整理好了！往下看看筆記的樣子，沒問題就按「存起來」');
  }
};

// 沒點選格子時，放到最後一個小重點（或最後一個問題）
function fallbackTarget() {
  const all = Object.values(noteItems).flat().filter((x) => !x.locked);
  const pts = all.filter((x) => x.kind === 'point' && (x.subs || []).length);
  if (pts.length) return pts[pts.length - 1].subs[pts[pts.length - 1].subs.length - 1];
  const qa = all.filter((x) => x.kind === 'qa');
  return qa.length ? qa[qa.length - 1] : null;
}

// ===== 手動裁切 =====
let cropTarget = null, cropRect = null; // cropRect：以畫面上圖片的比例（0～1）記錄
function openCropper(im) {
  cropTarget = im;
  $('cropImg').src = im.orig || im.data;
  cropRect = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
  $('cropper').hidden = false;
  $('cropImg').onload = paintCrop; if ($('cropImg').complete) paintCrop();
}
function paintCrop() {
  const img = $('cropImg'), r = cropRect, b = $('cropBox');
  b.style.left = img.offsetLeft + r.x * img.clientWidth + 'px'; b.style.top = img.offsetTop + r.y * img.clientHeight + 'px';
  b.style.width = r.w * img.clientWidth + 'px'; b.style.height = r.h * img.clientHeight + 'px';
}
(() => {
  let drag = null;
  $('cropBox').addEventListener('pointerdown', (e) => {
    e.preventDefault(); $('cropBox').setPointerCapture(e.pointerId);
    drag = { h: e.target.dataset.h || 'move', sx: e.clientX, sy: e.clientY, r: { ...cropRect } };
  });
  $('cropBox').addEventListener('pointermove', (e) => {
    if (!drag) return;
    const img = $('cropImg'), dx = (e.clientX - drag.sx) / img.clientWidth, dy = (e.clientY - drag.sy) / img.clientHeight;
    const r = { ...drag.r }, min = 0.05, cl = (v) => Math.max(0, Math.min(1, v));
    if (drag.h === 'move') { r.x = cl(Math.min(r.x + dx, 1 - r.w)); r.y = cl(Math.min(r.y + dy, 1 - r.h)); }
    else {
      if (drag.h.includes('w')) { const nx = cl(Math.min(r.x + dx, r.x + r.w - min)); r.w += r.x - nx; r.x = nx; }
      if (drag.h.includes('e')) r.w = Math.max(min, Math.min(1 - r.x, r.w + dx));
      if (drag.h.includes('n')) { const ny = cl(Math.min(r.y + dy, r.y + r.h - min)); r.h += r.y - ny; r.y = ny; }
      if (drag.h.includes('s')) r.h = Math.max(min, Math.min(1 - r.y, r.h + dy));
    }
    cropRect = r; paintCrop();
  });
  const end = () => { drag = null; };
  $('cropBox').addEventListener('pointerup', end); $('cropBox').addEventListener('pointercancel', end);
  window.addEventListener('resize', () => { if (!$('cropper').hidden) paintCrop(); });
})();
$('cropReset').onclick = () => { cropRect = { x: 0, y: 0, w: 1, h: 1 }; paintCrop(); };
$('cropCancel').onclick = () => { $('cropper').hidden = true; cropTarget = null; };
$('cropOk').onclick = async () => {
  if (!cropTarget) return;
  const img = await loadImg(cropTarget.orig || cropTarget.data), r = cropRect;
  cropTarget.data = toJpeg(img, { x: r.x * img.width, y: r.y * img.height, w: r.w * img.width, h: r.h * img.height });
  cropTarget.uploadId = undefined; // 裁過要重新上傳
  $('cropper').hidden = true; cropTarget = null;
  saveDraft(); renderFields(currentSecVals()); msg('✂️ 裁好了');
};

function buildPreset(sec, kind) {
  const wrap = document.createElement('div'); wrap.className = 'note-sec preset';
  const head = document.createElement('div'); head.className = 'note-sec-head'; head.innerHTML = '<span></span>'; head.firstChild.textContent = sec.text;
  const list = document.createElement('div'); list.className = 'preset-list';
  const items = (noteItems[sec.id] ||= []);
  const paint = () => {
    list.innerHTML = '';
    items.forEach((it, idx) => {
      const card = document.createElement('div'); card.className = 'preset-card ' + kind;
      const del = smallBtn('✕', () => { if (it.bid && !confirm('要把這一項從 Notion 刪掉嗎？')) return; items.splice(idx, 1); paint(); saveDraft(); }, 'del-mini');
      if (it.bid) card.classList.add('saved');
      // ⬆️⬇️ 調整順序（這一段有鎖住的項目時不能換，因為 Notion 沒辦法移動那一項）
      if (items.some((x) => x.locked) && items.length > 1 && idx === 0) {
        const n = document.createElement('p'); n.className = 'hint'; n.textContent = '這一段有 🔒 項目（含圖片），重點不能換順序；小重點還是可以換';
        list.append(n);
      }
      if (!items.some((x) => x.locked) && items.length > 1) {
        const mv = document.createElement('div'); mv.className = 'move';
        const up = smallBtn('⬆️', () => { if (idx > 0) { [items[idx - 1], items[idx]] = [items[idx], items[idx - 1]]; paint(); saveDraft(); } }, 'mv-btn');
        const dn = smallBtn('⬇️', () => { if (idx < items.length - 1) { [items[idx + 1], items[idx]] = [items[idx], items[idx + 1]]; paint(); saveDraft(); } }, 'mv-btn');
        up.disabled = idx === 0; dn.disabled = idx === items.length - 1;
        mv.append(up, dn); card.append(mv);
      }
      if (it.locked) { // 裡面有圖片等 APP 不能編輯的內容：只顯示，避免改壞
        card.classList.add('locked');
        const t = document.createElement('b'); t.textContent = (kind === 'qa' ? (it.q || '?') : it.title) || '（無標題）';
        const n = document.createElement('p'); n.className = 'hint'; n.textContent = '🔒 這一項裡有圖片或其他 APP 不能編輯的內容，請到 Notion 修改';
        card.append(t, n); list.append(card); return;
      }
      if (kind === 'qa') {
        card.append(del, field('input', '問題（預設「?」）', it.q, (v) => { it.q = v; }), field('textarea', '答案／筆記', it.a, (v) => { it.a = v; }), imageList(it), linkList(it));
        card.addEventListener('focusin', () => { curTarget = it; markTarget(card); }); card.addEventListener('pointerdown', () => { curTarget = it; markTarget(card); });
        if (curTarget === it) card.classList.add('target');
      } else {
        const subs = document.createElement('div'); subs.className = 'subs';
        const paintSubs = () => {
          subs.innerHTML = '';
          it.subs.forEach((sb, j) => {
            const row = document.createElement('div'); row.className = 'sub';
            if (it.subs.length > 1) { // 小重點換順序
              const mv = document.createElement('div'); mv.className = 'move';
              const up = smallBtn('⬆️', () => { if (j > 0) { [it.subs[j - 1], it.subs[j]] = [it.subs[j], it.subs[j - 1]]; paintSubs(); saveDraft(); } }, 'mv-btn');
              const dn = smallBtn('⬇️', () => { if (j < it.subs.length - 1) { [it.subs[j + 1], it.subs[j]] = [it.subs[j], it.subs[j + 1]]; paintSubs(); saveDraft(); } }, 'mv-btn');
              up.disabled = j === 0; dn.disabled = j === it.subs.length - 1;
              mv.append(up, dn); row.append(mv);
            }
            row.append(smallBtn('✕', () => { it.subs.splice(j, 1); paintSubs(); saveDraft(); }, 'del-mini'),
              field('input', '小重點標題', sb.title, (v) => { sb.title = v; }), field('textarea', '內容', sb.text, (v) => { sb.text = v; }));
            // 程式筆記用：小重點裡加一個程式碼／提示詞框（存成 Notion 的程式碼區塊）
            row.append(imageList(sb), linkList(sb));
            row.addEventListener('focusin', () => { curTarget = sb; markTarget(row); }); row.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); curTarget = sb; markTarget(row); });
            if (curTarget === sb) row.classList.add('target');
            if (sb.code !== undefined) {
              const lang = document.createElement('select'); lang.className = 'code-lang';
              ['xml', 'plain text', 'markdown', 'javascript', 'python', 'html', 'css', 'json', 'bash', 'sql'].forEach((l) => lang.add(new Option(l === 'plain text' ? '純文字' : l.toUpperCase(), l)));
              lang.value = sb.lang || 'xml'; lang.onchange = () => { sb.lang = lang.value; saveDraft(); };
              const code = field('textarea', '程式碼／提示詞', sb.code, (v) => { sb.code = v; }, 'code-box');
              row.append(lang, code);
            } else {
              row.append(smallBtn('＋ 程式碼／提示詞', () => { sb.code = ''; sb.lang = 'xml'; paintSubs(); saveDraft(); }, 'add-btn tiny'));
            }
            subs.append(row);
          });
          subs.append(smallBtn('＋ 小重點（副重點／提示詞）', () => { it.subs.push({ title: '', text: '' }); paintSubs(); saveDraft(); }));
        };
        it.subs ||= [];
        paintSubs();
        const sum = field('textarea', '☀️ 總結（可空白）', it.summary, (v) => { it.summary = v; }, 'summary-box');
        card.append(del, field('input', '重點標題', it.title, (v) => { it.title = v; }, 'point-title'), sum, subs);
      }
      list.append(card);
    });
    list.append(smallBtn(kind === 'qa' ? '＋ 一般問題' : '＋ 重點', () => {
      items.push(kind === 'qa' ? { kind, q: '', a: '' } : { kind, title: '', subs: [{ title: '', text: '' }] }); paint(); saveDraft();
      list.querySelector('.preset-card:last-of-type input')?.focus();
    }));
  };
  paint();
  wrap.append(head, list);
  return wrap;
}

// ===== 手動／AI 撰寫切換 =====
function setMode(ai) {
  $('modeAi').classList.toggle('on', ai); $('modeManual').classList.toggle('on', !ai);
  $('aiPanel').hidden = !ai;
  if (ai) renderPreview();
  $('noteFields').hidden = ai;
  if (ai) $('noteOther').hidden = true; else $('noteOther').hidden = !!$('noteFields').children.length;
  $('noteMic').hidden = true; // 語音都在 AI 撰寫模式裡
  if (ai) renderVoiceList();
}
// AI 模式的「單段想法」：每一段一個打字框＋麥克風，AI 會讀你寫的想法，照那一段的格式整理
let sectionNotes = {};
function aiTargets() {
  const hasPlayer = !$('notePlayer').hidden;
  const list = noteSections.filter((s2) => !(hasPlayer && /影片/.test(s2.text)) && !s2.existing?.container);
  return list.length ? list : [{ id: '_free', text: '筆記' }];
}
function renderVoiceList() {
  const list = $('voiceList'); list.innerHTML = '';
  for (const sec of aiTargets()) {
    const row = document.createElement('div'); row.className = 'voice-row';
    const head = document.createElement('div'); head.className = 'note-sec-head';
    const name = document.createElement('b'); name.textContent = sec.text;
    const mic = document.createElement('button'); mic.type = 'button'; mic.className = 'mini-mic'; mic.textContent = '🎤';
    head.append(name, mic);
    const ta = document.createElement('textarea'); ta.rows = 2; ta.value = sectionNotes[sec.id] || '';
    ta.placeholder = `對「${sec.text}」的想法、重點…`;
    ta.addEventListener('input', () => { sectionNotes[sec.id] = ta.value; saveDraft(); });
    bindMic(mic, ta);
    const go = smallBtn('✨ 只整理這段', () => runAi([sec.id]), 'add-btn tiny');
    row.append(head, ta, go); list.append(row);
  }
}
$('modeManual').onclick = () => setMode(false);
$('modeAi').onclick = () => { if (!aiEnabled()) return msg('AI 小幫手在設定裡關掉了，打開後才能用'); setMode(true); };
bindMic($('aiHintMic'), $('aiHint'));


// 「目前筆記的樣子」：用 Notion 的樣式預覽筆記本裡現在的內容（已存的＋還沒存的）
function renderPreview() {
  const box = $('notePreview'); box.innerHTML = '';
  const add = (tag, text, cls) => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
  const sec = {}; document.querySelectorAll('#noteFields textarea[data-id]').forEach((t) => { sec[t.dataset.id] = t.value; });
  let any = false;
  for (const s2 of noteSections) {
    const items = noteItems[s2.id];
    const text = sec[s2.id];
    if (!(items && items.length) && !(text && text.trim())) continue;
    any = true;
    if (s2.summaryBox) { box.append(add('p', '📌 總結：' + text.trim(), 'pv-callout pv-summary')); continue; } // 範本的總結框
    box.append(add('h4', s2.text, 'pv-h1'));
    for (const it of items || []) {
      if (it.kind === 'qa') {
        const d = document.createElement('details'); d.open = true;
        d.append(add('summary', it.q || '?'));
        if (it.a) d.append(add('p', it.a));
        (it.links || []).filter(Boolean).forEach((u) => d.append(add('p', '🔖 ' + u, 'pv-link')));
        box.append(d);
      } else {
        const d = document.createElement('details'); d.open = true; d.className = 'pv-point';
        d.append(add('summary', it.title || '重點'));
        if (it.summary) d.append(add('p', '☀️ 總結：' + it.summary, 'pv-callout'));
        for (const sb of it.subs || []) {
          const d2 = document.createElement('details'); d2.open = true; d2.className = 'pv-sub';
          d2.append(add('summary', sb.title || '小重點'));
          if (sb.text) d2.append(add('p', sb.text));
          (sb.links || []).filter(Boolean).forEach((u) => d2.append(add('p', '🔖 ' + u, 'pv-link')));
          if (sb.code) d2.append(add('pre', sb.code));
          d.append(d2);
        }
        box.append(d);
      }
    }
    if (text && text.trim()) box.append(add('p', text));
  }
  const other = $('noteText').value.trim();
  if (other) { any = true; box.append(add('h4', '📝 我的筆記', 'pv-h1'), add('p', other)); }
  if (!any) box.append(add('p', '還沒有內容，按「開始撰寫」讓 AI 幫你寫一份 ✨', 'hint'));
}
$('aiGo').onclick = () => runAi(null);
// AI 撰寫；成功回 true（一鍵整理會接著提醒）
async function runAi(only) {
  if (!noteItem) return false;
  const it = noteItem;
  let ok = false;
  $('aiGo').disabled = true;
  const transcript = trLines?.length ? transcriptText() : undefined; // 有逐字稿就交給 AI，不用再看一次影片
  const dots = [transcript ? '讀逐字稿中' : '看影片中', '整理重點中', '照範本排版中', '快好了'];
  const own = busyDepth === 0; // 自己開的橫幅才更新步驟文字（一鍵整理會自己寫第幾步）
  busyStart('✨ AI 正在整理筆記', '✨ ' + dots[0] + '…');
  let k = 0; $('aiStatus').textContent = '✨ ' + dots[0] + '…' + (transcript ? '' : '（長影片最多約 1～2 分鐘）');
  const timer = setInterval(() => { k = Math.min(k + 1, dots.length - 1); $('aiStatus').textContent = '✨ ' + dots[k] + '…'; if (own) busyStep('✨ ' + dots[k] + '…'); }, 9000);
  try {
    const { draft } = await apiJob('/api/organize/ai', { id: it.id, hint: $('aiHint').value.trim(), notes: sectionNotes, only, transcript, notify: await pushEndpoint() });
    if (noteItem !== it) return;
    // 把 AI 草稿加進筆記本（加在原本內容後面，不蓋掉你寫的），再切回手動模式
    const sec = {};
    document.querySelectorAll('#noteFields textarea[data-id]').forEach((t) => { sec[t.dataset.id] = t.value; });
    let other = $('noteText').value;
    let count = 0;
    for (const [sid, v] of Object.entries(draft || {})) {
      if (Array.isArray(v)) { (noteItems[sid] ||= []).push(...v); count += v.length; }
      else if (v && v.text) {
        if (sid === '_free') other = (other ? other + '\n\n' : '') + v.text;
        else if (noteSections.find((s2) => s2.id === sid)?.summaryBox) sec[sid] = v.text; // 總結框只有一個：直接換成新的總結
        else sec[sid] = (sec[sid] ? sec[sid] + '\n\n' : '') + v.text;
        count++;
      }
    }
    if (!count) { $('aiStatus').textContent = '🤖 AI 沒寫出內容，可以換個說法再試，或改用手動'; return; }
    if (only) only.forEach((sid) => { delete sectionNotes[sid]; }); else sectionNotes = {}; // 整理完就清掉想法
    try { localStorage.setItem(draftKey(it.id), JSON.stringify({ edited: true, other, sec, items: noteItems, notes: sectionNotes })); } catch {}
    $('aiStatus').textContent = '';
    await openNote(it); // 用剛剛的草稿重新排版
    setMode(true); // 留在 AI 模式，下面直接看到寫好的樣子
    ok = true;
  } catch (e) { if (!noteGone(e)) $('aiStatus').textContent = isStop(e) ? '⏹ 已停止 AI' : '🤖 ' + e.message; }
  finally {
    clearInterval(timer); $('aiGo').disabled = false;
    busyEnd(ok, '✨ AI 寫好了！下面是筆記的樣子，要改就切到「手動撰寫」，沒問題就按「存起來」');
  }
  return ok;
}

// ===== 全螢幕截圖模式：影片放滿整個螢幕（直的、橫的都可以），讓你用手機自己截圖 =====
let fsTime = 0;
function fsControls() {
  let bar = $('notePlayer').querySelector('.fs-bar');
  if (!bar) {
    bar = document.createElement('div'); bar.className = 'fs-bar';
    // 截完圖按 ✕：離開全螢幕並直接打開相簿選剛剛的截圖（按鈕本身算使用者操作，瀏覽器才肯開相簿）
    const x = smallBtn('✕', () => { const t = Math.floor(ytTime); exitFs(); pickShotNow(t); }, 'fs-btn');
    x.title = '離開並選截圖';
    bar.append(x);
    bar.addEventListener('pointerdown', () => fsControls()); // 點一下又變清楚
    $('notePlayer').append(bar);
  }
  bar.classList.remove('dim'); clearTimeout(bar._t); bar._t = setTimeout(() => bar.classList.add('dim'), 2500); // 幾秒後變淡，截圖比較乾淨
}
async function enterFs() {
  const el = $('notePlayer');
  el.classList.add('fs'); fsControls();
  try { await el.requestFullscreen?.({ navigationUI: 'hide' }); } catch {}
  msg('');
}
async function exitFs() {
  if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch {} }
  leaveFs();
}
function leaveFs() {
  const el = $('notePlayer');
  if (!el.classList.contains('fs')) return;
  el.classList.remove('fs');
  fsTime = Math.floor(ytTime);
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) leaveFs(); });
$('fsBtn').onclick = enterFs;
function pickShotNow(t) {
  const target = curTarget || fallbackTarget();
  if (!target) return msg('先按「＋ 重點」或「＋ 一般問題」，再放截圖');
  const wide = !$('notePlayer').classList.contains('tall'); // 橫的影片才自動裁切
  curTarget = target;
  pendingExtra = { crop: wide };
  $('imgPick').click();
}

function closeNote() { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); $('notePlayer').classList.remove('fs'); $('noteSheet').hidden = true; $('noteBg').hidden = true; noteItem = null; $('notePlayer').innerHTML = ''; } // 關掉就停止播放
// 影片網址 → 可以嵌入播放的網址（只接受這三個平台）
function embedSrc(v) {
  if (!v || !v.id || !/^[\w-]+$/.test(v.id)) return null;
  if (v.platform === 'YouTube') return `https://www.youtube-nocookie.com/embed/${v.id}?playsinline=1&rel=0&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
  if (v.platform === 'IG') { const m = (v.url || '').match(/instagram\.com\/(p|reel|tv)\/([\w-]+)/); return m ? `https://www.instagram.com/${m[1]}/${m[2]}/embed/` : null; }
  if (v.platform === 'Threads' && !v.share) { const m = (v.url || '').match(/threads\.com\/(@[\w.]+)\/post\/([\w-]+)/); return m ? `https://www.threads.com/${m[1]}/post/${m[2]}/embed` : null; }
  return null;
}
$('noteText').addEventListener('input', saveDraft);
$('noteClose').onclick = closeNote; $('noteBg').onclick = closeNote;
async function saveNote(markDone) {
  if (!noteItem) return;
  const it = noteItem;
  const sections = {}, plain = {};
  document.querySelectorAll('#noteFields textarea[data-id]').forEach((t) => {
    const sid = t.dataset.id, o = origPlain[sid];
    if (o) { if (t.value.trim() !== o.text.trim()) plain[sid] = { text: t.value, oldIds: o.ids }; } // 改了原本的
    else if (t.value.trim()) sections[sid] = t.value; // 原本沒有，新加
  });
  const hasLink = (o) => (o.links || []).some((u) => /^https?:\/\//.test(u || ''));
  const hasImg = (o) => (o.images || []).length > 0;
  const filled = (x) => x.kind === 'qa' ? (x.q || x.a || hasLink(x) || hasImg(x)) : (x.title || (x.subs || []).some((s2) => s2.title || s2.text || s2.code || hasLink(s2) || hasImg(s2)));
  const items = {}, deleted = {}, reorder = [];
  for (const [sid, list] of Object.entries(noteItems)) {
    const orig = origItems[sid] || {};
    const out = [];
    // 有沒有換順序：已存的項目順序變了，或新項目被移到已存項目前面
    const saved = (list || []).map((x, i) => [x.bid, i]).filter(([b]) => b);
    const before = (origOrder[sid] || []).filter((b) => saved.some(([x]) => x === b));
    const lastSaved = saved.length ? saved[saved.length - 1][1] : -1;
    const moved = saved.map(([b]) => b).join() !== before.join() || (list || []).some((x, i) => !x.bid && i < lastSaved && filled(x));
    if (moved && !(list || []).some((x) => x.locked)) {
      reorder.push(sid);
      items[sid] = (list || []).filter((x) => x.bid || filled(x));
      const gone = Object.keys(orig).filter((bid) => !(list || []).some((x) => x.bid === bid));
      if (gone.length) deleted[sid] = gone;
      continue;
    }
    for (const x of list || []) {
      if (x.bid) { if (orig[x.bid] !== undefined && strip(x) !== orig[x.bid]) out.push({ ...x, dirty: true }); }
      else if (filled(x)) out.push(x);
    }
    if (out.length) items[sid] = out;
    const gone = Object.keys(orig).filter((bid) => !(list || []).some((x) => x.bid === bid));
    if (gone.length) deleted[sid] = gone;
  }
  for (const [sid, orig] of Object.entries(origItems)) {
    if (!noteItems[sid]) { const gone = Object.keys(orig); if (gone.length) deleted[sid] = gone; }
  }
  const text = $('noteText').value.trim();
  const changed = text || Object.keys(sections).length || Object.keys(plain).length || Object.keys(items).length || Object.keys(deleted).length || reorder.length;
  if (!changed && !markDone) return msg('沒有任何修改');
  $('noteSave').disabled = $('noteSaveDone').disabled = true; msg('存檔中…');
  try {
    // 先把新圖片上傳到 Notion，再送出筆記
    const pics = Object.values(items).flat().flatMap((x) => [x, ...(x.subs || [])]).flatMap((h) => h.images || []).filter((im) => im.data && !im.uploadId);
    for (const [k, im] of pics.entries()) { msg(`上傳圖片 ${k + 1}/${pics.length}…`); im.uploadId = (await api('/api/upload', { dataUrl: im.data })).uploadId; }
    for (const list of Object.values(items)) for (const x of list) for (const h of [x, ...(x.subs || [])]) if (h.images) h.images = h.images.map((im) => (im.blockId && !im.data ? { blockId: im.blockId, caption: im.caption } : { uploadId: im.uploadId, caption: im.caption }));
    let r = { status: markDone ? 'done' : it.status };
    if (changed) r = await api('/api/organize/note', { id: it.id, text, sections, plain, items, deleted, reorder, markDone });
    else await api('/api/organize/status', { id: it.id, status: 'done' });
    try { localStorage.removeItem(draftKey(it.id)); } catch {}
    it.status = r.status; closeNote(); paintOrganize();
    msg(markDone ? '✅ 筆記已存進 Notion，這則整理完成！' : '✅ 筆記已存進 Notion');
  } catch (e) { msg(e.message); }
  finally { $('noteSave').disabled = $('noteSaveDone').disabled = false; }
}
$('noteSave').onclick = () => saveNote(false);
$('noteSaveDone').onclick = () => saveNote(true);

// 整理庫裡已經沒有這一筆（在 Notion 刪掉了或超過 7 天）：關掉筆記本、說明原因、重新讀整理庫
function noteGone(e) {
  if (!e?.gone) return false;
  closeNote(); loadOrganize(); msg('🗂️ ' + e.message);
  return true;
}
// 從別的 APP（例如 Notion）切回來時，如果正在看整理庫就重新讀一次，避免看到已經刪掉的舊卡片
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('tab-org').hidden && $('noteSheet').hidden) loadOrganize();
});
// 任務的日期：「12/21」「12/21 下午 1:00」；有結束日就加「～12/23」
function fmtTaskDate(it) {
  const one = (s) => { const d = new Date(/T/.test(s) ? s : s + 'T00:00:00'); const day = `${d.getMonth() + 1}/${d.getDate()}`; return /T/.test(s) ? `${day} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` : day; };
  return one(it.date) + (it.dateEnd ? '～' + one(it.dateEnd) : '');
}
// 專案：直接改「專案狀態」（選項照 Notion）
function makeStageSelect(it) {
  const sel = document.createElement('select'); sel.className = 'org-stage'; sel.setAttribute('aria-label', '專案狀態');
  const fill = (opts) => {
    sel.innerHTML = '';
    const list = [...new Set([...(it.stage ? [it.stage] : []), ...opts])];
    if (!it.stage) sel.add(new Option('（專案狀態未設定）', ''));
    for (const o of list) sel.add(new Option(o, o));
    sel.value = it.stage || '';
  };
  fill(projectStages || []);
  if (!projectStages) api('/api/fields?db=projects').then((r) => { projectStages = (r.fields.find((f) => f.name === '專案狀態') || {}).options || []; fill(projectStages); }).catch(() => {});
  sel.onchange = async () => {
    if (!sel.value) return;
    const old = it.stage; it.stage = sel.value;
    try { await api('/api/organize/stage', { id: it.id, stage: sel.value }); msg('✅ 專案狀態改成「' + sel.value + '」'); }
    catch (e) { it.stage = old; sel.value = old || ''; msg(e.message); }
  };
  return sel;
}
function loadOrganize() {
  if (!getToken()) return orgLoading;
  $('orgList').innerHTML = '<p class="empty-org">讀取中…</p>';
  const kind = orgKind;
  orgLoading = (async () => {
    try { const items = (await api('/api/organize?kind=' + kind)).items; if (kind !== orgKind) return; orgItems = items; paintOrganize(); }
    catch (e) { $('orgList').innerHTML = ''; msg(e.message); }
  })();
  return orgLoading;
}

// ===== 專案庫／任務庫的「範本內容」：依範本裡的格子（段落、待辦清單、程式碼、書籤、圖片、影片）產生填寫欄位 =====
const tplContent = { projects: null, tasks: null };
async function loadTplContent(db) {
  const box = $('tplc-' + db); if (!box) return;
  const id = $('tpl-' + db).value;
  tplContent[db] = null; box.hidden = true; box.innerHTML = '';
  if (!id || db === 'projects') return; // 專案庫改用引導者模式填內容，不顯示這一格
  try {
    const { sections } = await api(`/api/template-outline?db=${db}&id=${encodeURIComponent(id)}`);
    if ($('tpl-' + db).value !== id) return;
    // 每個格子記下範本原本的值，沒改就不動 Notion
    tplContent[db] = sections.map((sec) => ({ heading: sec.heading, slots: sec.slots.map((sl) => ({ ...sl, orig: JSON.stringify(slotValue(sl)), images: [] })) }));
    renderTplContent(db);
  } catch { /* 讀不到範本格式就不顯示 */ }
}
function slotValue(sl) {
  if (sl.kind === 'todo') return (sl.items || []).map((i) => ({ text: i.text, checked: !!i.checked }));
  if (sl.kind === 'bookmark' || sl.kind === 'video') return sl.url || '';
  if (sl.kind === 'image') return (sl.images || []).length;
  return sl.text || '';
}
function renderTplContent(db) {
  const box = $('tplc-' + db), secs = tplContent[db];
  box.innerHTML = '';
  if (!secs || !secs.length) { box.hidden = true; return; }
  box.hidden = false;
  const head = document.createElement('div'); head.className = 'tplc-head'; head.textContent = '📄 範本內容（照範本格式填，不填的保持範本原樣）';
  box.append(head);
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  for (const sec of secs) {
    const wrap = el('div', 'tplc-sec'); wrap.append(el('b', '', sec.heading));
    for (const sl of sec.slots) {
      if (sl.kind === 'text') { const t = el('textarea'); t.rows = 2; t.value = sl.text || ''; t.placeholder = `寫進「${sec.heading}」（整行貼網址會變成書籤）`; t.oninput = () => { sl.text = t.value; }; wrap.append(t); }
      else if (sl.kind === 'code') { const t = el('textarea', 'code-box'); t.rows = 3; t.value = sl.text || ''; t.placeholder = `${(sl.lang || '純文字').toUpperCase()}（程式碼／文案）`; t.oninput = () => { sl.text = t.value; }; wrap.append(el('span', 'tplc-lang', sl.lang || 'plain text'), t); }
      else if (sl.kind === 'bookmark' || sl.kind === 'video') { const i = el('input'); i.type = 'url'; i.value = sl.url || ''; i.placeholder = sl.kind === 'video' ? '🎬 影片網址（YouTube 等）' : '🔖 網址'; i.oninput = () => { sl.url = i.value.trim(); }; wrap.append(i); }
      else if (sl.kind === 'todo') {
        sl.items ||= [];
        const list = el('div', 'todo-list');
        const paint = () => {
          list.innerHTML = '';
          sl.items.forEach((it, k) => {
            const row = el('div', 'todo-row');
            const cb = el('input'); cb.type = 'checkbox'; cb.checked = !!it.checked; cb.onchange = () => { it.checked = cb.checked; };
            const tx = el('input'); tx.value = it.text || ''; tx.placeholder = '項目'; tx.oninput = () => { it.text = tx.value; };
            row.append(cb, tx, smallBtn('✕', () => { sl.items.splice(k, 1); paint(); }, 'del-inline'));
            list.append(row);
          });
          list.append(smallBtn('＋ 項目', () => { sl.items.push({ text: '', checked: false }); paint(); list.querySelector('.todo-row:last-of-type input:not([type=checkbox])')?.focus(); }, 'add-btn tiny'));
        };
        paint(); wrap.append(list);
      } else if (sl.kind === 'image') {
        const imgs = el('div', 'imgs');
        const pick = el('input'); pick.type = 'file'; pick.accept = 'image/*'; pick.hidden = true;
        const paint = () => {
          imgs.innerHTML = '';
          sl.images.forEach((im, k) => { const f = el('figure', 'img-item'); const p2 = el('img'); p2.src = im.data; f.append(p2, smallBtn('✕', () => { sl.images.splice(k, 1); paint(); }, 'del-mini')); imgs.append(f); });
          imgs.append(smallBtn('＋ 圖片', () => pick.click(), 'add-btn tiny'), pick);
        };
        pick.onchange = async () => { const f = pick.files[0]; pick.value = ''; if (!f) return; try { sl.images.push({ data: (await prepareImage(f, false)).data }); paint(); } catch (e) { msg(e.message); } };
        paint(); wrap.append(imgs);
      }
    }
    // 每一段都可以另外加：連結（存成書籤，Notion 會顯示網頁預覽卡）＋圖片，放在這一段最後
    sec.links ||= []; sec.images ||= [];
    const extra = el('div', 'tplc-extra');
    const pick = el('input'); pick.type = 'file'; pick.accept = 'image/*'; pick.multiple = true; pick.hidden = true;
    const paintExtra = () => {
      extra.innerHTML = '';
      sec.links.forEach((u, k) => {
        const row = el('div', 'todo-row');
        const i = el('input'); i.type = 'url'; i.value = u; i.placeholder = '🔗 貼上網址（會變成書籤）'; i.oninput = () => { sec.links[k] = i.value.trim(); };
        row.append(el('span', '', '🔖'), i, smallBtn('✕', () => { sec.links.splice(k, 1); paintExtra(); }, 'del-inline'));
        extra.append(row);
      });
      if (sec.images.length) {
        const imgs = el('div', 'imgs');
        sec.images.forEach((im, k) => { const f = el('figure', 'img-item'); const p2 = el('img'); p2.src = im.data; f.append(p2, smallBtn('✕', () => { sec.images.splice(k, 1); paintExtra(); }, 'del-mini')); imgs.append(f); });
        extra.append(imgs);
      }
      const btns = el('div', 'tplc-btns');
      btns.append(
        smallBtn('🔗 連結', () => { sec.links.push(''); paintExtra(); extra.querySelector('.todo-row:last-of-type input')?.focus(); }, 'add-btn tiny'),
        smallBtn('📷 圖片', () => pick.click(), 'add-btn tiny'), pick);
      extra.append(btns);
    };
    pick.onchange = async () => {
      const files = [...pick.files].slice(0, 10 - sec.images.length); pick.value = '';
      for (const f of files) { try { sec.images.push({ data: (await prepareImage(f, false)).data }); } catch (e) { msg(e.message); } }
      paintExtra();
    };
    paintExtra(); wrap.append(extra);
    box.append(wrap);
  }
}
// 送出前：只送有改的格子；圖片先上傳
async function collectTplContent(db) {
  const secs = tplContent[db];
  if (!secs || !$('tpl-' + db).value) return undefined;
  const out = [];
  for (const sec of secs) {
    let any = false;
    const slots = [];
    for (const sl of sec.slots) {
      const v = slotValue(sl);
      if (JSON.stringify(v) === sl.orig) { slots.push(null); continue; }
      any = true;
      if (sl.kind === 'image') {
        const ups = [];
        for (const im of sl.images) { msg('上傳圖片…'); ups.push({ uploadId: (await api('/api/upload', { dataUrl: im.data })).uploadId }); }
        slots.push(ups);
      } else slots.push(v);
    }
    const links = (sec.links || []).filter((u) => /^https?:\/\/\S+$/.test(u));
    const images = [];
    for (const [k, im] of (sec.images || []).entries()) { msg(`上傳圖片 ${k + 1}/${sec.images.length}…`); images.push({ uploadId: (await api('/api/upload', { dataUrl: im.data })).uploadId }); }
    const entry = { heading: sec.heading, slots };
    if (links.length || images.length) { entry.extra = { links, images }; any = true; }
    if (any) out.push(entry);
  }
  return out;
}

// ===== 公佈欄 =====
const DB_LABEL = { projects: '📁 專案庫', tasks: '✅ 任務庫', knowledge: '📚 知識庫' };
let boardItems = [];
function fmtDate(ts) { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
function daysLeft(ts) { return Math.max(1, Math.ceil((ts + 7 * 86400000 - Date.now()) / 86400000)); }
function paintBoard() {
  const c = $('boardCount');
  c.hidden = !boardItems.length; c.textContent = boardItems.length > 99 ? '99+' : boardItems.length;
  const list = $('boardList');
  list.innerHTML = '';
  if (!boardItems.length) { list.innerHTML = '<p class="empty">還沒有東西～存一筆就會貼上來 ✨</p>'; return; }
  for (const it of boardItems) {
    const note = document.createElement('div');
    note.className = 'note n-' + it.db;
    const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = DB_LABEL[it.db] || it.db;
    const date = document.createElement('span'); date.className = 'date'; date.textContent = fmtDate(it.savedAt) + ` · 剩 ${daysLeft(it.savedAt)} 天`;
    const title = document.createElement(it.url ? 'a' : 'span'); title.className = 'title'; title.textContent = it.title;
    if (it.url && /^https:\/\/([\w-]+\.)?notion\.(so|com|site)\//.test(it.url)) { title.href = it.url; title.target = '_blank'; title.rel = 'noopener'; }
    const del = document.createElement('button'); del.type = 'button'; del.className = 'del'; del.textContent = '✕'; del.setAttribute('aria-label', '從公佈欄撕掉');
    del.onclick = () => askDelete(it, note);
    const top = document.createElement('div'); top.className = 'note-top'; top.append(tag, del);
    note.append(top, title, date);
    list.append(note);
  }
}
// 撕掉便利貼：選「只撕公佈欄」或「連 Notion 一起刪」
let delTarget = null;
function askDelete(it, note) {
  delTarget = { it, note };
  $('delText').textContent = `「${it.title}」`;
  $('del').hidden = false; $('delBg').hidden = false;
}
function closeDel() { $('del').hidden = true; $('delBg').hidden = true; delTarget = null; }
async function doDelete(alsoNotion) {
  if (!delTarget) return;
  const { it, note } = delTarget;
  closeDel();
  note.classList.add('tearing');
  try {
    await api('/api/board/delete', { id: it.id, alsoNotion });
    boardItems = boardItems.filter((x) => x.id !== it.id);
    setTimeout(paintBoard, 250);
    msg(alsoNotion ? '🗑️ 已從 Notion 刪除（在 Notion 垃圾桶可以救回）' : '📌 已從公佈欄撕掉');
  } catch (e) { note.classList.remove('tearing'); msg(e.message); }
}
$('delBoard').onclick = () => doDelete(false);
$('delNotion').onclick = () => doDelete(true);
$('delCancel').onclick = closeDel;
$('delBg').onclick = closeDel;

async function loadBoard() {
  if (!getToken()) return;
  try { boardItems = (await api('/api/board')).items; paintBoard(); } catch {}
}
function openBoard(open) { $('board').hidden = !open; $('boardBg').hidden = !open; if (open) loadBoard(); }
$('boardBtn').onclick = () => openBoard(true);
$('boardClose').onclick = () => openBoard(false);
$('boardBg').onclick = () => openBoard(false);

// 所有凸起的按鈕：按下就有「咔」一聲（圖示貼紙另有自己的聲音）
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('button');
  if (b && !b.disabled && b.id !== 'pageIcon') Sound.play('tap');
});

// ===== 設定面板 =====
function isDark() {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
}
const setSwitch = (id, on) => $(id).setAttribute('aria-checked', on ? 'true' : 'false');
function paintSettings() {
  setSwitch('themeSwitch', isDark());
  setSwitch('sfxSwitch', Sound.sfx);
  setSwitch('bgmSwitch', Sound.bgm);
  setSwitch('askSwitch', askEnabled());
  setSwitch('aiSwitch', aiEnabled());
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', isDark() ? '#121212' : '#fbfaf7'));
  document.querySelector('#settings .app-only').hidden = !getToken();
  if (window.Notification && Notification.permission === 'granted') $('pushBtn').textContent = '重新連結';
}
function openSettings(open) {
  $('settings').hidden = !open; $('sheetBg').hidden = !open;
  if (open) { paintSettings(); loadDigest(); }
}
$('settingsBtn').onclick = () => openSettings(true);
$('settingsClose').onclick = () => openSettings(false);
$('sheetBg').onclick = () => openSettings(false);
$('themeSwitch').onclick = () => {
  const next = isDark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch {}
  paintSettings();
};
$('sfxSwitch').onclick = () => { Sound.setSfx(!Sound.sfx); paintSettings(); };
$('bgmSwitch').onclick = () => { Sound.setBgm(!Sound.bgm); paintSettings(); };
// 整理提醒時間（存在後端，因為提醒是後端在發）
let digest = { h: 22, m: 0, on: true };
async function loadDigest() {
  if (!getToken()) return;
  try { digest = await api('/api/settings/digest'); } catch {}
  $('digestTime').value = `${String(digest.h).padStart(2, '0')}:${String(digest.m).padStart(2, '0')}`;
  setSwitch('digestSwitch', digest.on);
}
async function saveDigest() {
  const [h, m] = ($('digestTime').value || '22:00').split(':').map(Number);
  try { digest = await api('/api/settings/digest', { h, m, on: digest.on }); msg(digest.on ? `🗂️ 每天 ${$('digestTime').value} 提醒沒整理完的知識` : '🗂️ 整理提醒已關閉'); }
  catch (e) { msg(e.message); }
}
$('digestTime').onchange = saveDigest;
$('digestSwitch').onclick = () => { digest.on = !digest.on; setSwitch('digestSwitch', digest.on); saveDigest(); };

$('aiSwitch').onclick = () => { try { localStorage.setItem('ai', aiEnabled() ? '0' : '1'); } catch {} paintSettings(); };
$('askSwitch').onclick = () => { try { localStorage.setItem('askOpen', askEnabled() ? '0' : '1'); } catch {} paintSettings(); };
paintSettings();
document.body.dataset.tab = 'plan'; // 一打開就是任務庫

function getToken() { try { return localStorage.getItem('token'); } catch { return null; } }
function setToken(t) { try { t ? localStorage.setItem('token', t) : localStorage.removeItem('token'); } catch {} }

async function api(path, body, noStop = false, timeoutMs = 0) {
  let res;
  // 有給超時（例如抓影片資料）：網路卡住時會自己結束，不會讓「讀取中」永遠停著
  const tmo = timeoutMs && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : null;
  const stopSig = busyCtl && !noStop && path !== '/api/upload' ? busyCtl.signal : undefined; // AI 橫幅開著時，按停止可以中斷
  const signal = tmo && stopSig && AbortSignal.any ? AbortSignal.any([stopSig, tmo]) : (tmo || stopSig);
  try { res = await fetch(API + path, {
    signal,
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (getToken() || '') },
    body: body ? JSON.stringify(body) : undefined,
  }); } catch (e) {
    if (e.name === 'TimeoutError') throw new Error('等太久沒有回應（超過 ' + Math.round(timeoutMs / 1000) + ' 秒），網路可能斷了，請再按一次');
    if (e.name === 'AbortError') { const err = new Error('已停止'); err.stopped = true; throw err; }
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') { setToken(null); show(); }
  if (!res.ok) { const err = new Error(data.error || '發生錯誤'); err.gone = !!data.gone; throw err; } // gone：整理庫裡已經沒有這一筆
  return data;
}

// 要很久的 AI（寫筆記、逐字稿）：請後端在背景做，APP 每隔幾秒問一次好了沒。
// 手機鎖螢幕、切到別的 APP 都沒關係，後端做完會推播；回到 APP 會馬上再問一次。
let jobWake = null;
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') jobWake?.(); });
async function apiJob(path, body) {
  const ctl = busyCtl;
  const r = await api(path, { ...body, bg: true });
  if (!r.job) return r; // 後端還沒更新：直接就是結果
  let fails = 0;
  for (;;) {
    await new Promise((res) => {
      const t = setTimeout(res, 3000);
      jobWake = () => { clearTimeout(t); res(); };
      ctl?.signal.addEventListener('abort', jobWake, { once: true });
    });
    jobWake = null;
    if (ctl?.signal.aborted) { api('/api/job/cancel', { id: r.job }, true).catch(() => {}); const err = new Error('已停止'); err.stopped = true; throw err; }
    let j;
    try { j = await api('/api/job', { id: r.job }, true); fails = 0; }
    catch (e) { if (++fails > 20) throw e; continue; } // 剛回到 APP 時網路可能還沒接上，多試幾次
    if (j.status === 'done') return j.result;
    if (j.status === 'error') throw new Error(j.error || 'AI 沒有完成');
    if (j.status === 'cancelled' || j.status === 'missing') throw new Error('這次 AI 工作已經不見了，請再試一次');
  }
}

// 已經允許通知的手機：每次打開 APP 都重新跟後端登記一次推播地址（避免地址換了、後端沒有，導致收不到）
async function syncPush() {
  try {
    if (!getToken() || !('Notification' in window) || Notification.permission !== 'granted' || !('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { key } = await api('/api/vapid');
      if (!key) return;
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
    }
    await api('/api/push/subscribe', sub.toJSON(), true);
  } catch (e) { console.log('push sync', e.message); }
}

function show() {
  const logged = !!getToken();
  $('boardBtn').hidden = !logged;
  if (logged) { loadBoard(); syncPush(); }
  $('login').hidden = logged;
  $('app').hidden = !logged;
}

$('loginBtn').onclick = async () => {
  msg('登入中…');
  try { setToken((await api('/api/login', { password: $('pw').value })).token); $('pw').value = ''; msg(''); show(); loadTemplates('projects'); }
  catch (e) { msg(e.message); }
};
$('pw').onkeydown = (e) => { if (e.key === 'Enter') $('loginBtn').click(); };
$('logoutBtn').onclick = () => { setToken(null); openSettings(false); show(); msg('已登出'); };

$('checkBtn').onclick = async () => {
  openSettings(false); msg('檢查中…');
  try { const r = await api('/api/health'); msg(Object.entries(r.notion).map(([k, v]) => `${k}：${v === 'ok' ? '✅ 已連上' : '❌ ' + v}`).join('\n')); }
  catch (err) { msg(err.message); }
};

// 專案庫：先跳出確認卡（標題、欄位、範本），確認後才送出
$('noteNextBtn').onclick = () => {
  const text = $('text').value.trim();
  if (!text) return msg('先寫點東西吧');
  $('noteTitle').value = text.split('\n')[0].slice(0, 40);
  $('noteForm').hidden = false;
  lastAi.projects = {};
  panel('projects'); loadTemplates('projects').then(() => { if (!tplContent.projects) loadTplContent('projects'); });
  msg('選好階段和欄位後按「確認送出」');
  projectStage = ''; paintStages(); $('kindNote').hidden = true;
  const typed = $('noteTitle').value;
  aiPickTemplate('projects', text);
  aiSuggest('projects', text, (t) => { if ($('noteTitle').value === typed) $('noteTitle').value = t; });
};
// 專案狀態：確認卡最上面的大按鈕（選項照 Notion 的「專案狀態」）
let projectStage = '';
async function paintStages() {
  const p = panel('projects'); await p.ready;
  const box = $('stageChips'); box.innerHTML = '';
  for (const name of p.options('專案狀態')) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'chip' + (name === projectStage ? ' on' : ''); b.textContent = name;
    b.onclick = () => { projectStage = name; p.set('專案狀態', name); paintStages(); };
    box.append(b);
  }
}
// 存專案：guide＝引導者模式填的內容（沒有就是一般存法）
async function saveProject(guide) {
  const text = $('text').value.trim();
  if (!text) { msg('先寫點東西吧'); return null; }
  msg(guide ? '存檔中…（目標、規劃一起存，約需 10～30 秒）' : tplWait('projects'));
  const content = await collectTplContent('projects');
  const props = panels.projects ? panels.projects.collect() : {};
  if (projectStage) props['專案狀態'] = projectStage;
  const r = await api('/api/note', { content, text, title: $('noteTitle').value, props, templateId: $('tpl-projects').value, guide: guide || undefined });
  $('text').value = ''; $('noteForm').hidden = true; tplManual.projects = false; aiTag('projects', false); lastAi.projects = {}; panels.projects?.reset(); loadTplContent('projects');
  projectStage = ''; $('guideOn').checked = false;
  msg(r.goalError ? '✅ 已存到「專案庫」，但目標沒寫進目標完成庫：' + r.goalError + '（先寫成待辦清單）' : '✅ 已存到「專案庫」');
  askOpen(r.url, '專案庫');
  return r;
}
// 取消：關掉確認卡、回到輸入那一步（打的字留著，可以改了再按下一步）
$('cancelProj').onclick = () => {
  if ($('saveBtn').disabled) return msg('存檔中，等一下再取消');
  $('noteForm').hidden = true; tplManual.projects = false; aiTag('projects', false); lastAi.projects = {}; panels.projects?.reset(); loadTplContent('projects');
  projectStage = ''; $('guideOn').checked = false; aiNote('projects', ''); msg('已取消，還沒存進 Notion');
};
$('cancelPlan').onclick = () => {
  if ($('planSaveBtn').disabled) return msg('存檔中，等一下再取消');
  $('planForm').hidden = true; tplManual.tasks = false; aiTag('tasks', false); lastAi.tasks = {}; panel('tasks').reset(); loadTplContent('tasks'); aiNote('tasks', ''); msg('已取消，還沒存進 Notion');
};
$('cancelVideo').onclick = () => {
  if ($('videoSaveBtn').disabled) return msg('存檔中，等一下再取消');
  if (previewing) return msg('還在讀取中，等一下再取消');
  if (curDraft >= 0) return closeDraft(curDraft); // 會先問一次，因為還沒存的內容會被清掉
  $('videoForm').hidden = true; loadedUrl = ''; videoAuto = null; lastAi.knowledge = {};
};
$('saveBtn').onclick = async () => {
  if (!$('text').value.trim()) return msg('先寫點東西吧');
  // 引導者模式：構想期不用規劃，直接存
  if ($('guideOn').checked && projectStage !== '構想期') {
    if (!projectStage) return msg('先選專案現在在哪個階段');
    return openGuide();
  }
  $('saveBtn').disabled = true;
  try { await saveProject(); } catch (e) { msg(e.message); }
  finally { $('saveBtn').disabled = false; }
};

// 欄位面板：第一次用到時才向後端讀取選項
const panels = {};
function panel(db) {
  const defaults = { projects: {}, tasks: {}, knowledge: { 知識庫性質: '課堂筆記', 觀看性質: '想看' } }[db];
  const isBook = (v) => v['知識庫性質'] === '書';
  const rules = db === 'knowledge' ? {
    書筆記類別: isBook, 書的通路: isBook, 書的型態: isBook, 出版日期: isBook,
    課堂筆記類別: (v) => !isBook(v), 課堂筆記通路: (v) => !isBook(v), 相關連結: (v) => !isBook(v),
    觀看性質: (v) => !isBook(v), // 書一律從「想看」開始，寫了筆記才變「正在看」，所以不用選
  } : db === 'projects' ? { 專案狀態: () => false } : {}; // 專案狀態改用上面的大按鈕選
  return (panels[db] ||= FieldPanel(db, $('fields-' + db), defaults, rules));
}

// 分頁切換
document.querySelectorAll('.tab').forEach((t) => {
  t.onclick = () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x === t));
    document.body.dataset.tab = t.dataset.tab;
    $('tab-note').hidden = t.dataset.tab !== 'note';
    $('tab-plan').hidden = t.dataset.tab !== 'plan';
    $('tab-video').hidden = t.dataset.tab !== 'video';
    $('tab-org').hidden = t.dataset.tab !== 'org';
    $('tab-cal').hidden = t.dataset.tab !== 'cal';
    if (t.dataset.tab === 'org') loadOrganize();
    if (t.dataset.tab === 'cal') window.calShow?.();
    msg('');
  };
});

// 語音輸入：用瀏覽器內建的語音辨識，聲音不經過我們的後端
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
// say：提示要顯示在哪裡（預設是底部的小提示；聊天室等蓋住它的地方要傳自己的提示函式）
function bindMic(btn, box, say = (t) => msg(t)) {
  const label = btn.textContent;
  btn.onclick = () => {
    if (!Speech) return say('這個瀏覽器不支援語音輸入，請改用打字（也可以用鍵盤上的麥克風）');
    if (rec) { rec.stop(); return; }
    box = box || $(btn.dataset.for);
    rec = new Speech();
    rec.lang = 'zh-TW'; rec.interimResults = true; rec.continuous = true;
    const before = box.value;
    rec.onresult = (e) => { box.value = before + Array.from(e.results).map((r) => r[0].transcript).join(''); box.dispatchEvent(new Event('input')); };
    rec.onerror = (e) => say(e.error === 'not-allowed' ? '請允許使用麥克風' : '語音辨識中斷，可以再按一次');
    rec.onend = () => { rec = null; btn.classList.remove('recording'); btn.textContent = label; };
    rec.start(); btn.classList.add('recording'); btn.textContent = label.length > 2 ? '⏹ 停止' : '⏹'; say('');
  };
}
// 立刻停止錄音，而且之後晚到的結果都不再寫進輸入框（給「送出」或關掉聊天室用）
function stopMic() {
  if (!rec) return;
  const r = rec;
  r.onresult = null; r.onerror = null;
  const end = r.onend; r.onend = null;
  if (end) end(); // 還原按鈕、清掉 rec
  try { r.abort(); } catch (e) { /* 已經停了就算了 */ }
}
document.querySelectorAll('.mic').forEach((btn) => bindMic(btn));

// 日程：先看懂句子，讓使用者確認時間，再存
const pad = (n) => String(n).padStart(2, '0');
function toLocalInput(ts) { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; }

// 任務的日期，比照 Notion：開始／結束日期、包含時間、提醒（提醒由 APP 推播，Notion 的提醒程式設定不到）
const REMIND_DAY = [['none', '無'], ['d0', '活動當天（上午 9:00）'], ['d1', '1 天前（上午 9:00）'], ['d2', '2 天前（上午 9:00）'], ['w1', '1 週前（上午 9:00）']];
const REMIND_TIME = [['none', '無'], ['m0', '活動開始時'], ['m5', '5 分鐘前'], ['m10', '10 分鐘前'], ['m15', '15 分鐘前'], ['m30', '30 分鐘前'], ['m60', '1 小時前'], ['m120', '2 小時前'], ['d1', '1 天前'], ['d2', '2 天前']];
// 把提醒選項放進下拉選單；原本選的還能用就保留，不然用預設（有時間＝開始時、整天＝當天 9 點）
function fillRemindSelect(sel, time, keepValue) {
  const opts = time ? REMIND_TIME : REMIND_DAY;
  sel.innerHTML = opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  sel.value = opts.some(([v]) => v === keepValue) ? keepValue : (time ? 'm0' : 'd0');
  return sel.value;
}
// 算出提醒的時間戳：start 是「2026-12-09」或「2026-12-09T15:00」，code 是選單的值；無＝null
function remindAtOf(start, code) {
  if (!start || !code || code === 'none') return null;
  const startTs = new Date(start.length > 10 ? start : start + 'T09:00').getTime(); // 整天的任務，提醒以上午 9 點算
  const n = Number(code.slice(1));
  return code[0] === 'm' ? startTs - n * 60000 : startTs - n * (code[0] === 'w' ? 7 : 1) * 86400000;
}
function setPlanRemindOptions(keep) {
  fillRemindSelect($('planRemind'), $('planHasTime').checked, keep ? $('planRemind').value : null);
}
function setPlanTime(on) {
  $('planHasTime').checked = on;
  document.querySelector('.datebox').classList.toggle('timed', on); // 含時間時開始／結束上下排，才放得下
  for (const id of ['planStart', 'planEnd']) {
    const el = $(id), v = el.value;
    el.type = on ? 'datetime-local' : 'date';
    el.value = !v ? '' : on ? (v.length === 10 ? v + 'T09:00' : v) : v.slice(0, 10);
  }
  setPlanRemindOptions(true);
}
function setPlanEnd(on) {
  $('planHasEnd').checked = on; $('planEndWrap').hidden = !on;
  if (on && !$('planEnd').value && $('planStart').value) $('planEnd').value = $('planStart').value;
}
$('planHasTime').onchange = () => setPlanTime($('planHasTime').checked);
$('planHasEnd').onchange = () => setPlanEnd($('planHasEnd').checked);
$('planStart').onchange = () => { if ($('planHasEnd').checked && $('planEnd').value && $('planEnd').value < $('planStart').value) $('planEnd').value = $('planStart').value; };
setPlanTime(false);
// 把畫面上的日期變成要送給後端的資料：{ date:{start,end}, remindAt }
function planDate() {
  const start = $('planStart').value;
  if (!start) return { error: '請選擇日期' };
  const end = $('planHasEnd').checked ? $('planEnd').value : '';
  if (end && end < start) return { error: '結束日期不能比開始早' };
  const remindAt = remindAtOf(start, $('planRemind').value);
  if (remindAt != null && remindAt < Date.now() - 60000) return { error: '提醒時間已經過了，請改「提醒」或日期' };
  return { date: { start, ...(end && end !== start ? { end } : {}) }, remindAt };
}

$('parseBtn').onclick = async () => {
  const text = $('planText').value.trim();
  if (!text) return msg('先說或打一句任務吧');
  msg('讀取中…');
  try {
    if (aiEnabled()) { msg(''); busyStart('✨ AI 理解中', '看懂要做什麼、什麼時間（約 3～8 秒）'); }
    let r;
    try {
      const pick = aiPickTemplate('tasks', text);
      try { r = await api('/api/schedule/parse', { text, ai: aiEnabled() }); }
      catch (e) { if (!isStop(e)) throw e; r = await (busyCtl = null, api('/api/schedule/parse', { text, ai: false })); } // 停止 AI：改用一般方式看時間
      await pick;
    } finally { if (aiEnabled()) busyEnd(true, '', true); }
    $('planTitle').value = r.title;
    setPlanEnd(false);
    if (r.at) { setPlanTime(true); $('planStart').value = toLocalInput(r.at); }
    else { setPlanTime(false); $('planStart').value = ''; }
    setPlanRemindOptions(false);
    $('planForm').hidden = false;
    panel('tasks'); await loadTemplates('tasks'); if (!tplContent.tasks) loadTplContent('tasks');
    if (r.props && Object.keys(r.props).length) await applyAi('tasks', r.props);
    aiNote('tasks', !aiEnabled() ? '' : r.notice ? '🤖 ' + r.notice : r.ai ? '✨ AI 幫你看懂了：' + ['要做什麼', r.at && '時間', ...Object.keys(r.props || {})].filter(Boolean).join('、') + '（都可以改）' : '', r.notice ? 'warn' : 'ok');
    msg(r.at ? '選好欄位後按「確認送出」' : '沒聽出日期，請在「開始」自己選');
  } catch (e) { msg(e.message); }
};

$('planSaveBtn').onclick = async () => {
  const d = planDate();
  if (d.error) return msg(d.error);
  $('planSaveBtn').disabled = true; msg(tplWait('tasks'));
  try {
    const content = await collectTplContent('tasks');
    const r = await api('/api/schedule', { content, title: $('planTitle').value, date: d.date, remindAt: d.remindAt, props: panel('tasks').collect(), templateId: $('tpl-tasks').value });
    tplManual.tasks = false; aiTag('tasks', false); lastAi.tasks = {}; panel('tasks').reset(); loadTplContent('tasks');
    $('planText').value = ''; $('planForm').hidden = true;
    msg('✅ 已存到「任務庫」' + (d.remindAt != null ? '，時間到會推播通知你' + (await pushEndpoint() ? '' : '（⚠️ 這支手機還沒開通知，請到設定按「開啟提醒通知」）') : ''));
    askOpen(r.url, '任務庫');
  } catch (e) { msg(e.message); }
  finally { $('planSaveBtn').disabled = false; }
};

// 推播通知
function b64ToBytes(s) { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); }
async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('這個瀏覽器不支援通知（iPhone 要先加入主畫面再從主畫面打開）');
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('通知被拒絕了，請到瀏覽器設定裡允許這個網站的通知');
  const { key } = await api('/api/vapid');
  if (!key) throw new Error('後端還沒設定推播鑰匙');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }));
  await api('/api/push/subscribe', sub.toJSON());
}
$('pushBtn').onclick = async () => {
  msg('設定中…');
  try { await enablePush(); msg('✅ 通知已開啟'); $('pushBtn').textContent = '重新連結'; }
  catch (e) { msg(e.message); }
};
$('pushTestBtn').onclick = async () => {
  openSettings(false); msg('送出中…');
  try { const r = await api('/api/push/test', {}); msg(r.devices ? `已送出到 ${r.ok}/${r.devices} 台裝置` : '還沒有裝置開啟通知，請先按「開啟提醒通知」'); }
  catch (err) { msg(err.message); }
};

// 影片：抓資料 → 確認 → 存到知識庫
function openTab(name) { document.querySelector(`.tab[data-tab="${name}"]`).click(); }
// ===== 知識庫草稿分頁：還沒存的確認卡最多留 3 個，貼新連結不會把舊的洗掉 =====
const MAX_DRAFTS = 3;
const drafts = []; // 每個分頁存一份確認卡的完整快照
let curDraft = -1; // 目前畫面上的是哪個分頁（-1＝沒有開著的確認卡）
let previewing = false; // 正在抓新資料，這時不能切換分頁
let loadedUrl = ''; // 目前確認卡是用哪個網址抓的（存檔用這個，不用輸入框，免得貼了新網址還沒載入就存錯）
let knJob = Promise.resolve(); // 知識庫的 AI 填欄位（切換前要等它做完，免得填到別的分頁）
function snapDraft() {
  const tag = $('tpl-knowledge').closest('label').querySelector('.ai-tag');
  const th = $('videoThumb');
  return {
    kind: kKind, url: loadedUrl, title: $('videoTitle').value, meta: $('videoMeta').textContent,
    thumb: { src: th.getAttribute('src') || '', hidden: th.hidden, book: th.classList.contains('book') },
    note: { text: $('ai-knowledge').textContent, kind: $('ai-knowledge').dataset.kind || 'ok' },
    tpl: $('tpl-knowledge').value, tplManual: !!tplManual.knowledge, aiTag: !!tag && !tag.hidden,
    auto: videoAuto, ai: { ...lastAi.knowledge }, fields: panel('knowledge').snapshot(),
  };
}
function restoreDraft(d) {
  applyKindUi(d.kind);
  loadedUrl = d.url; $('videoUrl').value = d.url; $('videoTitle').value = d.title; $('videoMeta').textContent = d.meta;
  const th = $('videoThumb'); th.classList.toggle('book', d.thumb.book); th.hidden = d.thumb.hidden;
  if (d.thumb.src) th.src = d.thumb.src; else th.removeAttribute('src');
  aiNote('knowledge', d.note.text, d.note.kind);
  $('tpl-knowledge').value = d.tpl; tplManual.knowledge = d.tplManual; aiTag('knowledge', d.aiTag);
  videoAuto = d.auto; lastAi.knowledge = { ...d.ai };
  panel('knowledge').restore(d.fields);
  $('videoForm').hidden = false;
}
function saveCur() { if (curDraft >= 0 && !$('videoForm').hidden) drafts[curDraft] = snapDraft(); }
async function settleDraft() { // 等這一筆的 AI／範本做完，內容才是完整的
  if (previewing) return;
  msg('等 AI 整理完這一筆…'); await knJob; await tplJobs.knowledge; msg('');
}
function renderDrafts() {
  const bar = $('draftBar'); bar.innerHTML = '';
  bar.hidden = !(drafts.length >= 2 || (drafts.length === 1 && curDraft === -1)); // 只有一個又正開著，不用顯示
  drafts.forEach((d, i) => {
    const title = (i === curDraft ? $('videoTitle').value : d.title).trim() || '（還沒有標題）';
    const x = document.createElement('span'); x.className = 'dx'; x.textContent = '✕'; x.title = '關掉這個分頁';
    x.onclick = (e) => { e.stopPropagation(); closeDraft(i); };
    const t = document.createElement('span'); t.className = 't'; t.textContent = (d.kind === 'book' ? '📖 ' : d.kind === 'site' ? '🌐 ' : '🎬 ') + title;
    const b = document.createElement('div'); b.className = 'draft-tab' + (i === curDraft ? ' on' : ''); b.setAttribute('role', 'button');
    b.append(t, x); b.onclick = () => switchDraft(i);
    bar.append(b);
  });
  persistDrafts();
}
// 草稿存進手機：從 IG 等 APP「分享」進來時網頁會整個重新載入，只放在記憶體的分頁就會不見
const DRAFT_KEY = 'drafts1';
function persistDrafts() {
  try {
    saveCur();
    const slim = drafts.map((d) => {
      const t = { ...d, auto: d.auto ? { ...d.auto, coverData: undefined } : d.auto };
      if ((t.thumb?.src || '').startsWith('data:')) t.thumb = { ...t.thumb, src: '', hidden: true }; // 封面圖太大，不留
      return t;
    });
    if (slim.length) localStorage.setItem(DRAFT_KEY, JSON.stringify(slim)); else localStorage.removeItem(DRAFT_KEY);
  } catch { /* 空間不夠就算了，分頁只在這次開著時有效 */ }
}
function loadDrafts() {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || '[]');
    if (Array.isArray(saved)) drafts.push(...saved.filter((d) => d && d.fields && d.kind).slice(0, MAX_DRAFTS));
  } catch { /* 讀不懂就當沒有 */ }
  curDraft = -1; // 重新打開時不自動展開，點分頁才回到原樣
  renderDrafts();
}
let persistTimer = null;
const persistSoon = () => { clearTimeout(persistTimer); persistTimer = setTimeout(persistDrafts, 800); };
$('videoForm').addEventListener('input', persistSoon);
$('videoForm').addEventListener('change', persistSoon);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistDrafts(); });
window.addEventListener('pagehide', persistDrafts);
$('videoTitle').addEventListener('input', () => { if (!$('draftBar').hidden) renderDrafts(); });
async function switchDraft(i) {
  if (previewing) return msg('還在讀取中，等一下再切換');
  if (i === curDraft) return;
  if (!$('videoForm').hidden) await settleDraft();
  saveCur(); curDraft = i; restoreDraft(drafts[i]); renderDrafts(); msg('');
}
function closeDraft(i) {
  if (previewing) return msg('還在讀取中，等一下再關');
  const t = ((i === curDraft ? $('videoTitle').value : drafts[i].title) || '').trim() || '這個分頁';
  if (!confirm(`要關掉「${t.slice(0, 14)}」嗎？\n還沒存的內容會被清掉。`)) return;
  drafts.splice(i, 1);
  if (i === curDraft) {
    if (drafts.length) { curDraft = 0; restoreDraft(drafts[0]); }
    else { curDraft = -1; $('videoForm').hidden = true; loadedUrl = ''; $('videoUrl').value = ''; videoAuto = null; lastAi.knowledge = {}; tplManual.knowledge = false; aiTag('knowledge', false); }
  } else if (i < curDraft) curDraft--;
  renderDrafts();
}
// 貼新連結前：先把目前這個存成分頁；滿 3 個就問要不要清掉一個
async function claimDraft() {
  if (!$('videoForm').hidden) await settleDraft();
  saveCur();
  let idx = drafts.length;
  if (drafts.length >= MAX_DRAFTS) {
    idx = curDraft >= 0 ? curDraft : 0;
    const t = ((idx === curDraft ? $('videoTitle').value : drafts[idx].title) || '').trim() || '（還沒有標題）';
    if (!confirm(`分頁已經 ${MAX_DRAFTS} 個了。\n要清掉「${t.slice(0, 14)}」，換成新的嗎？\n（按「取消」可以先回去存）`)) return null;
  }
  return { idx, prevI: curDraft, prevD: curDraft >= 0 ? drafts[curDraft] : null };
}
$('videoPreviewBtn').onclick = async () => {
  if (previewing) return msg('還在讀取中，等一下再貼');
  const raw = $('videoUrl').value.trim();
  const k = kKind === 'video' && isBookStoreUrl(raw) ? 'book' : kKind; // 貼了網路書店連結就自動切到書
  if (!raw) { // 網址框是空的：把游標放進框裡、框晃一下，提示也說清楚要貼什麼（不然只看到底下一閃的小字）
    const u = $('videoUrl'); u.focus(); u.classList.remove('nudge'); void u.offsetWidth; u.classList.add('nudge');
    return msg(k === 'book' ? '請先在上面的框輸入書名、ISBN 或網路書店連結' : '請先在上面的框貼上影片網址（YouTube、IG、Threads）或網站網址');
  }
  const slot = await claimDraft(); if (!slot) return;
  previewing = true;
  try {
    applyKindUi(k);
    const ok = k === 'book' ? await previewBook(raw) : await previewVideo(raw);
    if (ok) { loadedUrl = raw; drafts[slot.idx] = snapDraft(); curDraft = slot.idx; } // 成功才算一個新分頁
    else if (slot.prevD) { restoreDraft(slot.prevD); curDraft = slot.prevI; $('videoUrl').value = raw; } // 失敗：回到原本的分頁
  } catch (e) {
    msg(e.message);
    if (slot.prevD) { restoreDraft(slot.prevD); curDraft = slot.prevI; $('videoUrl').value = raw; }
  } finally { previewing = false; renderDrafts(); }
};
async function previewVideo(url) {
  msg(kKind === 'site' ? '讀網頁資料中…（約 3 秒）' : '抓影片資料中…（約 3 秒）');
  try {
    const r = await api('/api/video/preview', { url, site: kKind === 'site' }, false, 40000); // 後端最多約 16 秒，留多一點；超過就結束讀取
    $('videoTitle').value = r.title || '';
    $('videoThumb').classList.remove('book');
    $('videoThumb').hidden = !r.thumbnail;
    if (r.thumbnail) $('videoThumb').src = r.thumbnail;
    $('videoMeta').textContent = [r.platform, r.author && '作者：' + r.author, r.uploadDate && '上傳：' + r.uploadDate].filter(Boolean).join('　') + (r.caption ? '\n📝 ' + r.caption.slice(0, 80) + (r.caption.length > 80 ? '…' : '') : '');
    $('videoForm').hidden = false;
    // 先等範本預設值套好，再填影片資料，才不會被範本洗掉
    const kp = panel('knowledge'); await kp.ready;
    await loadTemplates('knowledge'); await tplJobs.knowledge;
    await aiPickTemplate('knowledge', [r.title && '標題：' + r.title, r.author && '作者：' + r.author, r.platform, r.caption && '內文：' + r.caption.slice(0, 800)].filter(Boolean).join('\n'));
    kp.reset();
    lastAi.knowledge = {}; videoAuto = r; fillVideoAuto();
    const shownTitle = $('videoTitle').value;
    knJob = aiSuggest('knowledge', [r.title && '標題：' + r.title, r.author && '頻道：' + r.author, r.platform, r.caption && '內文：' + r.caption].filter(Boolean).join('\n'),
      (t) => { if ($('videoTitle').value === shownTitle) $('videoTitle').value = t; }, !!r.caption);
    msg(r.title ? '選好欄位後按「確認送出」' : '抓不到標題（IG／Threads 常擋），可以自己填，或直接存');
    return true;
  } catch (e) { msg(e.message); return false; }
}
// ===== 知識庫：影片／書 =====
let kKind = 'video';
function applyKindUi(k) {
  kKind = k;
  $('kindVideo').classList.toggle('on', k === 'video'); $('kindBook').classList.toggle('on', k === 'book'); $('kindSite').classList.toggle('on', k === 'site');
  $('videoUrl').placeholder = k === 'book' ? '書名、ISBN，或貼上博客來等網路書店連結' : k === 'site' ? '貼上任何網頁的網址' : '貼上 YouTube、IG 或 Threads 網址';
  $('videoUrl').inputMode = k === 'book' ? 'text' : 'url';
  $('videoHint').hidden = k !== 'video';
}
function setKind(k) { applyKindUi(k); $('videoForm').hidden = true; $('videoUrl').value = ''; loadedUrl = ''; }
// 切換影片／書：開著的確認卡會留成分頁，不會被洗掉
async function pickKind(k) {
  if (kKind === k || previewing) return;
  if (!$('videoForm').hidden) { await settleDraft(); saveCur(); curDraft = -1; }
  setKind(k); renderDrafts();
}
// 網路書店的連結 → 書
const isBookStoreUrl = (u) => /https?:\/\/[^\s]*(books\.com\.tw|kingstone\.com\.tw|eslite\.com|taaze\.tw|sanmin\.com\.tw|kobo\.com|readmoo\.com)\//i.test(u || '');
$('kindVideo').onclick = () => pickKind('video');
$('kindBook').onclick = () => pickKind('book');
$('kindSite').onclick = () => pickKind('site');
async function previewBook(q) {
  msg('查書中…');
  let b = {};
  try { b = await api('/api/book/preview', { q }); } catch (e) { msg('😢 ' + e.message); b = { title: q, authors: [] }; } // 查不到就用打的書名，自己填
  $('videoTitle').value = b.title || q;
  $('videoThumb').classList.add('book');
  const coverSrc = b.coverData || b.thumbnail; // 優先用後端抓好的圖
  $('videoThumb').hidden = !coverSrc; if (coverSrc) { $('videoThumb').onerror = () => { $('videoThumb').hidden = true; }; $('videoThumb').src = coverSrc; } // 圖片載不到就藏起來，不顯示破圖
  $('videoMeta').textContent = ['📖 書', b.store && '來自' + b.store, b.authors?.length && '作者：' + b.authors.join('、'), b.publishedDate && '出版：' + b.publishedDate, b.isbn && 'ISBN ' + b.isbn].filter(Boolean).join('　');
  $('videoForm').hidden = false;
  const kp = panel('knowledge'); await kp.ready;
  await loadTemplates('knowledge'); await tplJobs.knowledge;
  // 書：沒手動選範本的話，先選名字有「書」的範本（例如書筆記模板）
  if (!tplManual.knowledge) {
    const opt = [...$('tpl-knowledge').options].find((o) => /書/.test(o.textContent));
    if (opt && $('tpl-knowledge').value !== opt.value) { $('tpl-knowledge').value = opt.value; aiTag('knowledge', true); tplJobs.knowledge = applyTemplate('knowledge'); await tplJobs.knowledge; }
  }
  kp.reset();
  lastAi.knowledge = {}; videoAuto = { book: true, ...b }; fillVideoAuto();
  const shownTitle = $('videoTitle').value;
  knJob = aiSuggest('knowledge', ['書名：' + (b.title || q), b.authors?.length && '作者：' + b.authors.join('、'), b.description && '簡介：' + b.description].filter(Boolean).join('\n'), null);
  if (b.title) msg('選好欄位後按「確認送出」');
  return true;
}

// 影片自動抓到的資料：蓋過範本預設；抓不到的就保留範本的值
let videoAuto = null; lastAi.knowledge = {};
function fillVideoAuto() {
  const r = videoAuto; if (!r || $('videoForm').hidden) return;
  const kp = panel('knowledge');
  if (r.book) { // 書：作者、出版日期、知識庫性質＝書、上傳日期＝今天
    kp.set('知識庫性質', '書');
    if (r.authors?.length) kp.set('作者', r.authors.map((a) => a.replace(/,/g, ' ')));
    if (r.publishedDate) kp.set('出版日期', r.publishedDate);
    if (r.store) kp.set('書的通路', [r.store]); // 從哪家網路書店來
    kp.set('上傳日期', new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10));
    return;
  }
  if (r.author) kp.set('作者', [r.author.replace(/,/g, ' ')]); // 影片發布者（已有標籤就選到，新的會自動新增）
  if (r.uploadDate) kp.set('上傳日期', r.uploadDate);
  kp.set('課堂筆記通路', r.platform === 'Website' ? '' : (r.channel || (r.platform === 'IG' ? 'IG' : 'YouTube'))); // 一般網站沒有固定通路
  kp.set('相關連結', r.url);
}

// 範本清單：每個資料庫第一次用到時讀取。知識庫預設「課堂筆記模板」，其他用 Notion 設的預設範本
const tplLoaded = {};
const tplJobs = {}; // 正在讀範本／套用範本的工作，讓別的地方可以等它做完
function loadTemplates(db) {
  if (!tplLoaded[db]) { tplLoaded[db] = true; tplJobs[db] = loadTemplatesNow(db); }
  return tplJobs[db];
}
async function loadTemplatesNow(db) {
  const sel = $('tpl-' + db);
  try {
    const { templates } = await api('/api/templates?db=' + db);
    sel.innerHTML = '';
    sel.add(new Option('不用範本', ''));
    for (const t of templates) sel.add(new Option(t.name, t.id));
    const pick = (db === 'knowledge' && templates.find((t) => t.name.includes('課堂筆記'))) || (db === 'tasks' && templates.find((t) => t.name.includes('有目的性'))) || templates.find((t) => t.isDefault); // 任務一般都用「有目的性的活動」，特殊情況 AI 或自己再換
    if (pick) sel.value = pick.id;
    await applyTemplate(db);
  } catch { tplLoaded[db] = false; sel.innerHTML = ''; sel.add(new Option('不用範本（範本讀取失敗）', '')); }
}
document.querySelector('.tab[data-tab="video"]').addEventListener('click', () => loadTemplates('knowledge'));
document.querySelector('.tab[data-tab="note"]').addEventListener('click', () => loadTemplates('projects'));
document.querySelector('.tab[data-tab="plan"]').addEventListener('click', () => loadTemplates('tasks'));
// 選了範本 → 讀出範本已填好的欄位，當成確認卡的預設值（還是可以改）
async function applyTemplate(db) {
  const id = $('tpl-' + db).value;
  let values = {};
  if (id) {
    msg('讀取範本預設值…');
    try {
      values = (await api(`/api/template-values?db=${db}&id=${encodeURIComponent(id)}`)).values;
      const keys = Object.keys(values);
      msg(keys.length ? '已帶入範本預設：' + keys.join('、') : '這個範本沒有預先填好的欄位');
    } catch (e) { msg('範本預設值讀取失敗：' + e.message); }
  }
  if ($('tpl-' + db).value === id) {
    await panel(db).useTemplate(id ? values : null);
    if (db === 'knowledge') fillVideoAuto(); // 換範本後，影片自動抓到的資料要補回來
    const p = panel(db); for (const [k, v] of Object.entries(lastAi[db] || {})) p.set(k, v); // AI 建議也補回來（以 AI 為準）
  }
}
['projects', 'tasks', 'knowledge'].forEach((db) => { $('tpl-' + db).onchange = (e) => {
  if (e?.isTrusted) { tplManual[db] = true; aiTag(db, false); } // 自己選過，AI 就不再換
  tplJobs[db] = applyTemplate(db); if (db !== 'knowledge') loadTplContent(db);
}; });
// ===== AI 依內容挑範本（手動選過就不動） =====
const tplManual = {};
function aiTag(db, on) {
  const label = $('tpl-' + db).closest('label');
  let tag = label.querySelector('.ai-tag');
  if (!tag) { tag = document.createElement('span'); tag.className = 'ai-tag'; tag.textContent = '✨ AI 選的'; label.firstChild.after(tag); }
  tag.hidden = !on;
}
async function aiPickTemplate(db, text) {
  if (!aiEnabled() || tplManual[db] || !text) return;
  try {
    await loadTemplates(db);
    busyStart('✨ AI 整理中', '幫你挑範本');
    let templateId;
    try { ({ templateId } = await api('/api/ai/template', { db, text })); } finally { busyEnd(true, '', true); }
    if (!templateId || tplManual[db] || $('tpl-' + db).value === templateId) { if (templateId) aiTag(db, true); return; }
    $('tpl-' + db).value = templateId; aiTag(db, true);
    tplJobs[db] = applyTemplate(db); if (db !== 'knowledge') loadTplContent(db);
    await tplJobs[db];
  } catch { /* AI 挑不出來就維持原本的範本 */ }
}

const tplWait = (db) => ($('tpl-' + db).value ? '存檔中…（套用範本約需 5 秒）' : '存檔中…');

$('videoSaveBtn').onclick = async () => {
  $('videoSaveBtn').disabled = true; msg(tplWait('knowledge'));
  try {
    let coverUploadId = '';
    if (kKind === 'book' && videoAuto?.coverData) { try { msg('上傳封面…'); coverUploadId = (await api('/api/upload', { dataUrl: videoAuto.coverData })).uploadId; } catch { /* 上傳失敗就用網址 */ } }
    const r = kKind === 'book'
      ? await api('/api/book', { title: $('videoTitle').value, props: panel('knowledge').collect(), templateId: $('tpl-knowledge').value, cover: videoAuto?.thumbnail || '', coverUploadId, link: videoAuto?.link || '' })
      : await api('/api/video', { url: loadedUrl || $('videoUrl').value.trim(), site: kKind === 'site', title: $('videoTitle').value, props: panel('knowledge').collect(), templateId: $('tpl-knowledge').value });
    $('videoForm').hidden = true; $('videoUrl').value = ''; loadedUrl = ''; tplManual.knowledge = false; aiTag('knowledge', false); videoAuto = null; lastAi.knowledge = {};
    if (curDraft >= 0) drafts.splice(curDraft, 1); // 存好的這個分頁關掉，有別的分頁就切過去
    curDraft = -1; if (drafts.length) { curDraft = 0; restoreDraft(drafts[0]); }
    renderDrafts();
    askOpen(r.url, '知識庫');
    msg('✅ 已存到「知識庫」');
  } catch (e) { msg(e.message); }
  finally { $('videoSaveBtn').disabled = false; }
};
loadDrafts();
// 從其他 APP「分享」過來時，網址會放在網址列參數裡
// 分享進來自動讀取的網域（只認完整主機名或其子網域，不用字串包含，免得 instagram.com.evil.com 之類混過去）
const AUTO_READ_VIDEO_HOSTS = ['youtube.com', 'youtu.be', 'instagram.com', 'threads.net', 'threads.com'];
const AUTO_READ_BOOK_HOSTS = ['books.com.tw', 'kingstone.com.tw', 'eslite.com', 'taaze.tw', 'sanmin.com.tw', 'kobo.com', 'readmoo.com'];
function autoReadOk(link) {
  let u; try { u = new URL(link); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase();
  const hit = (list) => list.some((d) => h === d || h.endsWith('.' + d));
  return hit(AUTO_READ_VIDEO_HOSTS) || hit(AUTO_READ_BOOK_HOSTS);
}
// 從其他 APP 分享進來：有認得的網址就自動讀（和以前一樣），其他網址只填進去，由使用者確認後再按
(async function handleShare() {
  const q = new URLSearchParams(location.search);
  const shared = [q.get('url'), q.get('text'), q.get('title')].find((x) => x && /https?:\/\//.test(x));
  if (!shared) return;
  history.replaceState(null, '', location.pathname);
  openTab('video'); // 會開始讀範本（tplJobs.knowledge）
  const link = shared.match(/https?:\/\/\S+/)[0];
  if (isBookStoreUrl(link)) setKind('book');
  $('videoUrl').value = link;
  if (!getToken()) return; // 還沒登入：不讀，登入後照常填入網址
  // 先等範本預設套好（最多等 8 秒）：免得自動讀取和範本搶著填，也免得範本的提示蓋掉下面的提示
  await Promise.race([tplJobs.knowledge, new Promise((r) => setTimeout(r, 8000))]).catch(() => {});
  if (!autoReadOk(link)) { msg('📎 已填入分享的網址，確認沒問題再按「下一步：確認欄位」'); return; }
  if (!isBookStoreUrl(link)) applyKindUi('video'); // 社群影片網址一律當影片讀（使用者之前若在「網站」分頁，不能用網站模式讀）
  $('videoPreviewBtn').click();
})();

if (getToken()) { loadTemplates('tasks'); loadTemplates('projects'); }

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
show();
