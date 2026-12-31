// 秘書匯報：每一頁都浮著秘書臉頭像（可拖動、記住位置、不蓋住分頁列），點開是聊天室，返回回原頁。
// 只在登入後顯示（#app 可見且有通行證）。資料來自 /api/brief；聊天的問與答存在匯報的內文，聊天室顯示最近三天。
(function () {
  var API = location.hostname === 'localhost' ? 'http://localhost:8787' : window.APP_CONFIG.API;
  var POS_KEY = 'briefFabPos';
  var SIZE = 60, MARGIN = 8;
  var items = [], unread = 0, drag = null, moved = false, busy = false;
  var convo = [];      // 最近三天的對話（問與答，依時間排好）
  var convoReady = false; // 對話已讀回來
  var loadError = '';     // 讀匯報失敗的白話原因（空字串＝沒有錯誤）

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function loggedIn() {
    var app = $('app');
    var token = null;
    try { token = localStorage.getItem('token'); } catch (e) { token = null; }
    return !!token && !!app && !app.hidden;
  }

  /* ---------- 介面 ---------- */
  var fab = el('button', 'brief-fab');
  fab.type = 'button';
  fab.setAttribute('aria-label', '秘書匯報');
  var face = el('img'); face.src = 'brief-avatar.png'; face.alt = ''; face.draggable = false;
  var badge = el('span', 'brief-badge'); badge.hidden = true;
  fab.appendChild(face); fab.appendChild(badge);
  fab.hidden = true;

  var room = el('div', 'brief-room'); room.hidden = true;
  var top = el('header', 'brief-top');
  var back = el('button', 'brief-back', '←'); back.type = 'button'; back.setAttribute('aria-label', '返回');
  var titleBox = el('div', 'brief-top-text');
  titleBox.appendChild(el('h2', '', '秘書匯報中心'));
  titleBox.appendChild(el('p', '', '像聊天室一樣，秘書定時回報'));
  top.appendChild(back); top.appendChild(titleBox);
  var feed = el('main', 'brief-feed');
  var form = el('form', 'brief-composer'); form.autocomplete = 'off';
  var input = el('input'); input.type = 'text'; input.placeholder = '問秘書，或回覆…'; input.setAttribute('aria-label', '問秘書');
  // 🎤 語音輸入：辨識出的字放進輸入框，不會自動送出（要自己按送出）
  var mic = el('button', 'brief-mic', '🎤'); mic.type = 'button'; mic.setAttribute('aria-label', '語音輸入');
  var send = el('button', 'brief-send', '➤'); send.type = 'submit'; send.setAttribute('aria-label', '送出');
  form.appendChild(input); form.appendChild(mic); form.appendChild(send);
  var note = el('p', 'brief-note', '你的訊息會記下來，下次同步時處理；秘書的回答也存在這則匯報下面');
  // 語音的提示要放在聊天室裡面（全域的 #msg 會被聊天室蓋住）；沒有提示時整行隱藏
  var voiceMsg = el('p', 'brief-voice-msg'); voiceMsg.setAttribute('role', 'status'); voiceMsg.hidden = true;
  function showVoiceMsg(t) { voiceMsg.textContent = t || ''; voiceMsg.hidden = !t; }
  // 輸入框的字變長時，捲到最右邊看得到最新的字（語音辨識會用程式改字，不會觸發捲動）
  input.addEventListener('input', function () { input.scrollLeft = input.scrollWidth; });
  room.appendChild(top); room.appendChild(feed); room.appendChild(note); room.appendChild(voiceMsg); room.appendChild(form);
  // 語音輸入沿用 app.js 的 bindMic；提示改放聊天室裡面。bindMic 的 rec 是全域的，只有一個錄音
  bindMic(mic, input, showVoiceMsg);

  document.body.appendChild(fab);
  document.body.appendChild(room);

  /* ---------- 位置：預設在分頁列上方右側；拖動後記住；永遠限制在分頁列以上 ---------- */
  function floor() {
    var tabs = document.querySelector('.tabs');
    var r = tabs && tabs.offsetHeight ? tabs.getBoundingClientRect() : null;
    return r ? r.top - MARGIN : window.innerHeight - MARGIN;
  }
  function clampPos(p) {
    var maxX = window.innerWidth - SIZE - MARGIN;
    var maxY = floor() - SIZE;
    return {
      x: Math.max(MARGIN, Math.min(maxX, p.x)),
      y: Math.max(MARGIN, Math.min(maxY, p.y)),
    };
  }
  function savedPos() {
    try { var v = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); return v && typeof v.x === 'number' && typeof v.y === 'number' ? v : null; }
    catch (e) { return null; }
  }
  function place() {
    var p = savedPos() || { x: window.innerWidth - SIZE - 14, y: floor() - SIZE - 10 };
    p = clampPos(p);
    fab.style.left = p.x + 'px';
    fab.style.top = p.y + 'px';
  }

  fab.addEventListener('pointerdown', function (e) {
    var r = fab.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY };
    moved = false;
    try { fab.setPointerCapture(e.pointerId); } catch (err) { /* 沒有就照常運作 */ }
  });
  fab.addEventListener('pointermove', function (e) {
    if (!drag) return;
    if (!moved && Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) < 6) return;
    moved = true;
    fab.classList.add('dragging');
    var p = clampPos({ x: e.clientX - drag.dx, y: e.clientY - drag.dy });
    fab.style.left = p.x + 'px';
    fab.style.top = p.y + 'px';
  });
  function endDrag() {
    if (drag && moved) {
      var r = fab.getBoundingClientRect();
      try { localStorage.setItem(POS_KEY, JSON.stringify({ x: r.left, y: r.top })); } catch (e) { /* 無痕模式就不記 */ }
    }
    drag = null; fab.classList.remove('dragging');
  }
  fab.addEventListener('pointerup', endDrag);
  fab.addEventListener('pointercancel', endDrag);
  // 拖過就不當成點擊（pointerdown 會先把 moved 清掉）
  fab.addEventListener('click', function (e) {
    if (moved) { moved = false; e.preventDefault(); return; }
    openRoom();
  });
  window.addEventListener('resize', place);

  /* ---------- 未讀數字 ---------- */
  function paintBadge() {
    badge.textContent = unread > 99 ? '99+' : String(unread);
    badge.hidden = unread <= 0;
    fab.setAttribute('aria-label', unread > 0 ? '秘書匯報（' + unread + ' 則未讀）' : '秘書匯報');
  }

  /* ---------- 呼叫後端（沿用 app.js 的通行證做法） ---------- */
  function call(path, body) {
    var token = '';
    try { token = localStorage.getItem('token') || ''; } catch (e) { token = ''; }
    var opt = { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } };
    if (body) opt.body = JSON.stringify(body);
    return fetch(API + path, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) { var err = new Error(data.error || '連線失敗'); err.status = r.status; throw err; }
        return data;
      });
    });
  }

  // 這個 APP 裡已經標成已讀的編號：重讀時不會又變回未讀，也不會重送
  var markedRead = {};
  var inflight = null;    // 正在進行中的讀取：重疊時共用同一次，不另外再送
  var refreshing = false; // 讀取中（沒有資料時畫面顯示「讀取匯報中…」）
  var staleNote = '';     // 這次更新失敗但手上還有舊資料：上方小字提醒

  function countUnread() { return items.filter(function (x) { return !x.read && !markedRead[x.id]; }).length; }

  function load() {
    if (inflight) return inflight;
    refreshing = true;
    inflight = call('/api/brief').then(function (d) {
      inflight = null; refreshing = false;
      if (!loggedIn()) return items; // 讀取途中登出了，不把資料放回去
      var fresh = d.items || [];
      fresh.forEach(function (x) { if (markedRead[x.id]) x.read = true; });
      items = fresh; loadError = ''; staleNote = '';
      unread = countUnread(); paintBadge();
      return items;
    }, function (err) {
      inflight = null; refreshing = false;
      var msg = (err && err.message) || '讀取失敗，請稍後再試';
      // 手上有舊資料就保留，只提醒更新沒成功；完全沒有資料才顯示錯誤頁
      if (items.length) staleNote = '最新匯報沒有更新成功（' + msg + '），先顯示上次的內容';
      else loadError = msg;
      unread = countUnread(); paintBadge();
      return items;
    });
    return inflight;
  }

  // 不依賴 API 的排序：一律照日期由舊到新排，最新的在最下面
  // 先比日期；同一天再比建立時間（舊後端沒有 created 時就維持原樣）
  function byDate() {
    return items.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.created && b.created && a.created !== b.created) return a.created < b.created ? -1 : 1;
      return 0;
    });
  }
  function latest() { var s = byDate(); return s[s.length - 1]; }

  /* ---------- 新版匯報排版（主題是 ✅ 今天做完／⏳ 還沒做完／📌 明天先做）---------- */
  // 沒有這三種主題的匯報，照舊排版（不改舊資料的樣子）
  function stripLead(s) { return String(s || '').replace(/^[^\u4e00-\u9fff]*/, '').trim(); }
  function sectionOf(title) {
    var k = stripLead(title);
    if (k === '今天做完') return 'done';
    if (k === '還沒做完') return 'pending';
    if (k === '明天先做') return 'tomorrow';
    return '';
  }
  function isNewFormat(b) {
    return (b.topics || []).some(function (t) { return !!sectionOf(t.title); });
  }
  // 「結論：…」開頭的問候放進淡黃色框；舊格式的問候照舊
  function greetingOf(text, fresh) {
    var m = fresh && String(text).match(/^結論[：:]\s*([\s\S]*)$/);
    if (m) return el('div', 'brief-sum', m[1]);
    return el('p', 'brief-greet', text);
  }
  // 一則條目：「卡在：…」換行、灰色小字，前面的事情本身粗體
  function fillItem(li, txt) {
    var cut = txt.search(/[（(]?\s*卡在[：:]/);
    if (cut < 0) { li.appendChild(document.createTextNode(txt)); return; }
    var before = txt.slice(0, cut).trim();
    var after = txt.slice(cut).replace(/^[（(]?\s*卡在[：:]\s*/, '').replace(/[）)]\s*$/, '').trim();
    if (before) li.appendChild(el('b', '', before));
    li.appendChild(el('span', 'brief-stuck', '卡在：' + after));
  }
  // 一個段落：小標（✅ 今天做完…）＋分隔線；條目依開頭的「領域：」分組成小標
  function newSection(box, t) {
    box.appendChild(el('h2', 'brief-h2', t.title));
    var groups = [], byName = {};
    (t.points || []).forEach(function (pt) {
      var s = String(pt.text || '');
      var m = s.match(/^([^：:（(]{1,8})[：:]\s*([\s\S]+)$/);
      var name = m ? m[1].trim() : '';
      var text = m ? m[2] : s;
      if (!byName[name]) { byName[name] = { name: name, items: [] }; groups.push(byName[name]); }
      byName[name].items.push({ label: pt.label, text: text });
    });
    groups.forEach(function (g) {
      if (g.name) box.appendChild(el('h3', 'brief-h3', g.name));
      var ul = el('ul', 'brief-list');
      g.items.forEach(function (x) {
        var li = el('li');
        if (x.label && x.label !== '結論') li.appendChild(el('b', '', x.label + '：'));
        fillItem(li, x.text);
        ul.appendChild(li);
      });
      box.appendChild(ul);
    });
  }

  /* ---------- 聊天室 ---------- */
  function bubbleBot(it) {
    var row = el('div', 'brief-row');
    var av = el('div', 'brief-av'); var im = el('img'); im.src = 'brief-avatar.png'; im.alt = ''; av.appendChild(im);
    var col = el('div', 'brief-col');
    var box = el('div', 'brief-bot');
    var b = it.body || {};
    var fresh = isNewFormat(b);
    if (fresh) box.appendChild(el('h1', 'brief-h1', it.title || it.date || '匯報'));
    if (b.greeting) box.appendChild(greetingOf(b.greeting, fresh));
    (b.topics || []).forEach(function (t) {
      if (fresh && sectionOf(t.title)) { newSection(box, t); return; }
      var sec = el('div', 'brief-topic');
      if (t.title) {
        if (t.url && /^https:\/\//.test(t.url)) {
          var a = el('a', 'brief-link', '💬 ' + t.title);
          a.href = t.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
          sec.appendChild(a);
        } else {
          sec.appendChild(el('div', 'brief-link-off', '💬 ' + t.title));
        }
      }
      var ul = el('ul', 'brief-pts');
      (t.points || []).forEach(function (pt) {
        var li = el('li'); li.appendChild(el('b', '', pt.label + '：')); li.appendChild(document.createTextNode(pt.text));
        ul.appendChild(li);
      });
      if (ul.childNodes.length) sec.appendChild(ul);
      box.appendChild(sec);
    });
    if ((b.extra || []).length) {
      var more = el('p', 'brief-more', '另外加了任務：');
      b.extra.forEach(function (x, i) {
        if (i) more.appendChild(document.createTextNode('、'));
        if (x.url && /^https:\/\//.test(x.url)) {
          var c = el('a', 'brief-chip', x.title); c.href = x.url; c.target = '_blank'; c.rel = 'noopener noreferrer';
          more.appendChild(c);
        } else more.appendChild(document.createTextNode(x.title));
      });
      box.appendChild(more);
    }
    var hm = hmOfBrief(it);
    col.appendChild(el('p', 'brief-stamp', '秘書 · ' + (it.date || '') + (hm ? ' ' + hm : '')));
    col.appendChild(box);
    row.appendChild(av); row.appendChild(col);
    return row;
  }
  // 使用者的話；hm 是 HH:MM（沒有時間就不顯示，不編造）
  function bubbleMe(text, hm) {
    var row = el('div', 'brief-row brief-me');
    var col = el('div', 'brief-col');
    col.appendChild(el('div', 'brief-mine', text));
    if (hm) col.appendChild(el('p', 'brief-stamp brief-stamp-me', hm));
    row.appendChild(col);
    return row;
  }
  // 秘書的回答（或思考中）
  function bubbleAnswer(text, waiting, hm) {
    var row = el('div', 'brief-row');
    var av = el('div', 'brief-av'); var im = el('img'); im.src = 'brief-avatar.png'; im.alt = ''; av.appendChild(im);
    var col = el('div', 'brief-col');
    var box = el('div', 'brief-bot');
    box.appendChild(waiting ? el('p', 'brief-wait', '思考中…') : el('p', 'brief-answer', text));
    if (hm) col.appendChild(el('p', 'brief-stamp', '秘書 · ' + hm));
    col.appendChild(box);
    row.appendChild(av); row.appendChild(col);
    return row;
  }

  // 時間工具：key 是「YYYY-MM-DD HH:MM」（台灣時間）；沒有時間的用 00:00 排在當天最前
  function dayLabel(day) { return day.slice(5).replace('-', '/'); }
  function hmOf(stamp) { return stamp && stamp.length >= 16 ? stamp.slice(11, 16) : ''; }
  // 匯報：日期看 date；時分看 created（UTC 轉台灣時間），只有同一天才用得到
  function hmOfBrief(it) {
    var t = it.created ? Date.parse(it.created) : NaN;
    if (isNaN(t)) return '';
    var s = new Date(t + 8 * 3600 * 1000).toISOString();
    return s.slice(0, 10) === it.date ? s.slice(11, 16) : '';
  }
  function keyOfBrief(it) { return (it.date || '') + ' ' + (hmOfBrief(it) || '00:00'); }

  // 要新增的任務清單（還沒寫入）：按「確定新增」才建立；取消只是不建
  function bubbleDraft(m) {
    var row = el('div', 'brief-row');
    var av = el('div', 'brief-av'); var im = el('img'); im.src = 'brief-avatar.png'; im.alt = ''; av.appendChild(im);
    var col = el('div', 'brief-col');
    var box = el('div', 'brief-bot brief-draft');
    box.appendChild(el('p', 'brief-draft-h', '要新增的任務'));
    var ul = el('ul', 'brief-list');
    m.tasks.forEach(function (t) {
      var li = el('li');
      li.appendChild(el('b', '', t.title));
      li.appendChild(document.createTextNode('　' + dayLabel(t.date)));
      ul.appendChild(li);
    });
    box.appendChild(ul);
    if (m.state === 'busy') box.appendChild(el('p', 'brief-wait', '新增中'));
    else if (m.state === 'ready') {
      var btns = el('div', 'brief-draft-btns');
      var ok = el('button', 'brief-draft-ok', '確定新增'); ok.type = 'button';
      ok.addEventListener('click', function () { confirmDraft(m); });
      var no = el('button', 'brief-draft-no', '取消'); no.type = 'button';
      no.addEventListener('click', function () { m.state = 'cancel'; renderFeed(); });
      btns.appendChild(ok); btns.appendChild(no);
      box.appendChild(btns);
    } else box.appendChild(el('p', 'brief-stamp', m.state === 'cancel' ? '已取消，沒有新增' : '已處理'));
    col.appendChild(box);
    row.appendChild(av); row.appendChild(col);
    return row;
  }
  // 確定新增：送出中按鈕不能再按；網路斷了可以再按，伺服器會擋重複送出
  function confirmDraft(m) {
    if (m.state !== 'ready') return;
    m.state = 'busy'; renderFeed();
    call('/api/brief/add', { token: m.token }).then(function (r) {
      m.state = 'done';
      convo.push({ role: 'me', text: '確定新增 ' + m.tasks.length + ' 筆任務', time: taipeiStamp() });
      convo.push({ role: 'bot', text: r.summary || '已處理', time: taipeiStamp() });
    }, function (err) {
      if (err.status === 409) {
        m.state = 'done';
        convo.push({ role: 'notice', text: err.message });
      } else {
        m.state = 'ready';
        window.alert('還沒有新增成功（' + err.message + '），可以再按一次「確定新增」');
      }
    }).then(function () { renderFeed('bottom'); });
  }

  // 一則問答（問、答、提示照順序）
  function renderMsg(m) {
    var hm = hmOf(m.time);
    if (m.role === 'me') { feed.appendChild(bubbleMe(m.text, hm)); return; }
    if (m.role === 'notice') { feed.appendChild(el('p', 'brief-notice', m.text)); return; }
    if (m.role === 'wait') { feed.appendChild(bubbleAnswer('', true)); return; }
    if (m.role === 'draft') { feed.appendChild(bubbleDraft(m)); return; }
    feed.appendChild(bubbleAnswer(m.text, false, hm));
    if (m.unsaved) feed.appendChild(el('p', 'brief-notice', '這個回答沒有存到 Notion，重開後看不到'));
  }

  // mode 'bottom'＝捲到最底；沒給＝原本在最底才跟著到最底，往上捲看舊的就不硬拉
  function renderFeed(mode) {
    if (room.hidden) return; // 聊天室關著就不畫，打開時會再畫
    var wasBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
    var prevTop = feed.scrollTop;
    feed.textContent = '';
    if (staleNote) feed.appendChild(el('p', 'brief-notice', staleNote));
    if (loadError) {
      // 讀失敗：明說讀不到，並給原因和重試，不當成沒有匯報
      feed.appendChild(el('div', 'brief-day', '讀不到匯報'));
      feed.appendChild(el('p', 'brief-notice', loadError));
      var retry = el('button', 'brief-retry', '重新讀取');
      retry.type = 'button';
      retry.addEventListener('click', function () { load().then(function () { paintBadge(); renderFeed(); }); });
      feed.appendChild(retry);
    } else if (!items.length) {
      feed.appendChild(el('div', 'brief-day', refreshing ? '讀取匯報中…' : '目前還沒有匯報'));
    }
    // 匯報和問答混在一起，照時間由舊到新（像一般聊天室）；沒有時間的問答跟著上一則
    var tl = [];
    byDate().forEach(function (it) { tl.push({ k: keyOfBrief(it), it: it }); });
    var waits = [], prevKey = '';
    if (convoReady) convo.forEach(function (m) {
      if (m.role === 'wait') { waits.push(m); return; } // 等待泡泡永遠在最下
      if (m.time) prevKey = m.time;
      tl.push({ k: prevKey, m: m });
    });
    tl.sort(function (a, b) { return a.k < b.k ? -1 : a.k > b.k ? 1 : 0; }); // 同時間保留原順序（匯報在前）
    var lastDay = '';
    tl.forEach(function (e) {
      var day = e.k.split(' ')[0];
      if (day && day !== lastDay) { feed.appendChild(el('div', 'brief-day', dayLabel(day))); lastDay = day; }
      if (e.it) feed.appendChild(bubbleBot(e.it)); else renderMsg(e.m);
    });
    if (!convoReady) feed.appendChild(el('p', 'brief-notice', '讀取對話中…'));
    waits.forEach(renderMsg);
    if (mode === 'bottom' || (!mode && wasBottom)) feed.scrollTop = feed.scrollHeight;
    else feed.scrollTop = prevTop;
  }

  // 讀回最近三天的對話（一次一個請求，之後快取在這次開啟期間）
  function loadConversation() {
    if (convoReady) return;
    call('/api/brief/chat').then(function (d) {
      convo = (d.items || []).map(function (x) { return { role: x.role, text: x.text, time: x.time || '' }; });
      convoReady = true;
      renderFeed();
    }).catch(function (err) {
      // 讀不到就下次開再試；畫面照說
      convo = convo.filter(function (m) { return m.role !== 'wait'; });
      renderFeed();
      feed.appendChild(el('p', 'brief-notice', '對話讀取失敗（' + err.message + '），下次開啟再試'));
      feed.scrollTop = feed.scrollHeight;
    });
  }
  // 台灣時間 YYYY-MM-DD HH:MM（和後端的格式一致）
  function taipeiStamp() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' '); }

  // 把目前手上未讀的標成已讀（每一則只送一次；失敗就放掉，下次再標）
  function markUnreadRead() {
    items.forEach(function (x) {
      if (x.read || markedRead[x.id]) return;
      markedRead[x.id] = true;
      call('/api/brief/read', { id: x.id }).then(function () {
        x.read = true; unread = countUnread(); paintBadge();
      }).catch(function () {
        delete markedRead[x.id];
        unread = countUnread(); paintBadge();
      });
    });
    unread = countUnread(); paintBadge();
  }

  function openRoom() {
    room.hidden = false;
    var p = load();          // 先開始重讀（同時顯示「讀取匯報中…」）
    renderFeed('bottom');    // 立刻顯示手上的資料
    loadConversation();
    // 讀完再重畫、捲到底，最後才把未讀標成已讀（不能先標，否則新的一則會漏掉）
    p.then(function () {
      if (room.hidden) { paintBadge(); return; } // 讀取途中關掉了：不標，留給下次
      renderFeed('bottom');
      markUnreadRead();
    });
  }
  function closeRoom() { stopMic(); room.hidden = true; } // 錄音中關掉聊天室，麥克風要停
  back.addEventListener('click', closeRoom);

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    stopMic(); // 錄音中按送出：先停，之後晚到的辨識結果不會再填回輸入框
    var text = input.value.trim();
    if (!text || busy) return;
    var target = latest();
    if (!target) { window.alert('還沒有可以問的匯報'); return; }
    if (!convoReady) { window.alert('對話還在讀取，稍等一下再問'); return; }
    busy = true; send.disabled = true; mic.disabled = true;
    var log = convo;
    var me = { role: 'me', text: text, time: taipeiStamp() };
    var wait = { role: 'wait' };
    convo.push(me, wait);
    input.value = '';
    renderFeed('bottom');
    call('/api/brief/chat', { id: target.id, text: text }).then(function (r) {
      log.splice(log.indexOf(wait), 1);
      if (r.answer) log.push({ role: 'bot', text: r.answer, time: taipeiStamp(), unsaved: r.answerSaved === false });
      if (r.proposal) log.push({ role: 'draft', token: r.proposal.token, tasks: r.proposal.tasks, state: 'ready', time: taipeiStamp() });
      else log.push({ role: 'notice', text: r.notice || 'AI 暫時沒回應，你的問題已記下' });
      if (r.answerSaved === false && !r.answer) log.push({ role: 'notice', text: '這一則沒有存到 Notion，重開後看不到' });
    }).catch(function (err) {
      // 問題沒存成功：拿掉這一則、把文字放回輸入框，讓使用者再送
      log.splice(log.indexOf(wait), 1);
      log.splice(log.indexOf(me), 1);
      input.value = text;
      window.alert('沒有送出，請再試一次（' + err.message + '）');
    }).then(function () { busy = false; send.disabled = false; mic.disabled = false; renderFeed('bottom'); });
  });

  /* ---------- 登入後才顯示；登出就收起來 ---------- */
  function sync() {
    var on = loggedIn();
    fab.hidden = !on;
    if (!on) { stopMic(); room.hidden = true; items = []; unread = 0; convo = []; convoReady = false; loadError = ''; staleNote = ''; markedRead = {}; paintBadge(); return; }
    place();
    if (wantBrief) { wantBrief = false; openFromPush(); return; }
    load().then(function () { paintBadge(); place(); });
  }
  /* ---------- 點「秘書有新匯報」的通知：直接打開聊天室 ---------- */
  // APP 沒開：通知帶 ?brief=1 開啟；APP 已開著：service worker 發 open-brief 訊息過來
  var wantBrief = /[?&]brief=1/.test(location.search);
  if (wantBrief && window.history && history.replaceState) history.replaceState(null, '', location.pathname);
  function openFromPush() {
    if (!loggedIn()) return; // 還沒登入就不開，登入後從右下角頭像進去
    place();
    openRoom(); // openRoom 會自己重讀，這裡不再多送一次
  }
  // 從背景回到前景：已登入就重讀，更新未讀數字；聊天室開著就重畫並標已讀
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') stopMic(); // 切走 APP 就停麥克風，不留著錄音
    if (document.visibilityState !== 'visible' || !loggedIn()) return;
    load().then(function () {
      if (room.hidden) { paintBadge(); return; }
      if (!busy) renderFeed();  // 送出中不重畫，送完會自己畫
      markUnreadRead();
    });
  });
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', function (e) {
    if (e.data && e.data.type === 'open-brief') openFromPush();
  });

  var app = $('app');
  if (app) new MutationObserver(sync).observe(app, { attributes: true, attributeFilter: ['hidden'] });
  sync();
})();
