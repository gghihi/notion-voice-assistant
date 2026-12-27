// 秘書匯報：每一頁都浮著秘書臉頭像（可拖動、記住位置、不蓋住分頁列），點開是聊天室，返回回原頁。
// 只在登入後顯示（#app 可見且有通行證）。資料來自 /api/brief；回覆只存進「我的回覆」，不接 AI。
(function () {
  var API = location.hostname === 'localhost' ? 'http://localhost:8787' : window.APP_CONFIG.API;
  var POS_KEY = 'briefFabPos';
  var SIZE = 60, MARGIN = 8;
  var items = [], unread = 0, drag = null, moved = false, busy = false;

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
  var input = el('input'); input.type = 'text'; input.placeholder = '問秘書，或回覆…'; input.setAttribute('aria-label', '回覆秘書');
  var send = el('button', 'brief-send', '➤'); send.type = 'submit'; send.setAttribute('aria-label', '送出');
  form.appendChild(input); form.appendChild(send);
  var note = el('p', 'brief-note', '你的訊息會記下來，下次同步時處理；秘書的回答只留在這次開著的畫面');
  room.appendChild(top); room.appendChild(feed); room.appendChild(note); room.appendChild(form);

  document.body.appendChild(fab);
  document.body.appendChild(room);

  /* ---------- 位置：預設在分頁列上方右側；拖動後記住；永遠限制在可見範圍（分頁列以上） ---------- */
  function floor() {
    // 分頁列的實際上緣；找不到就用整個畫面底部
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
  // 拖過就不當成點擊（用 click 才能讓鍵盤和觸控都正常）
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

  function load() {
    return call('/api/brief').then(function (d) {
      items = d.items || []; unread = d.unread || 0; paintBadge();
      return items;
    }).catch(function (e) {
      // 還沒設定或網路不通：頭像照樣顯示，點開再說明
      items = []; unread = 0; paintBadge();
      return [];
    });
  }

  /* ---------- 聊天室 ---------- */
  function bubbleBot(it) {
    var row = el('div', 'brief-row');
    var av = el('div', 'brief-av'); var im = el('img'); im.src = 'brief-avatar.png'; im.alt = ''; av.appendChild(im);
    var col = el('div', 'brief-col');
    var box = el('div', 'brief-bot');
    var b = it.body || {};
    if (b.greeting) box.appendChild(el('p', 'brief-greet', b.greeting));
    (b.topics || []).forEach(function (t) {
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
    col.appendChild(el('p', 'brief-stamp', '秘書 · ' + (it.date || '')));
    col.appendChild(box);
    row.appendChild(av); row.appendChild(col);
    return row;
  }
  function bubbleMe(text) {
    var row = el('div', 'brief-row brief-me');
    row.appendChild(el('div', 'brief-mine', text));
    return row;
  }

  // 不依賴 API 的排序：一律照日期由舊到新排，最新的在最下面
  function byDate() { return items.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }); }
  function latest() { var s = byDate(); return s[s.length - 1]; }

  function renderFeed() {
    feed.textContent = '';
    if (!items.length) { feed.appendChild(el('div', 'brief-day', '目前還沒有匯報')); return; }
    byDate().forEach(function (it) {
      feed.appendChild(el('div', 'brief-day', it.date || ''));
      feed.appendChild(bubbleBot(it));
      if (it.reply) {
        it.reply.split(/\n\n+/).forEach(function (block) {
          var lines = block.split('\n');
          var stamp = lines.shift() || '';
          feed.appendChild(el('p', 'brief-stamp brief-stamp-me', stamp));
          feed.appendChild(bubbleMe(lines.join('\n')));
        });
      }
    });
    sessionChat.forEach(function (m) {
      if (m.role === 'me') { feed.appendChild(bubbleMe(m.text)); return; }
      if (m.role === 'notice') { feed.appendChild(el('p', 'brief-notice', m.text)); return; }
      var row = el('div', 'brief-row');
      var av = el('div', 'brief-av'); var im = el('img'); im.src = 'brief-avatar.png'; im.alt = ''; av.appendChild(im);
      var col = el('div', 'brief-col');
      var box = el('div', 'brief-bot');
      box.appendChild(m.role === 'wait' ? el('p', 'brief-wait', '思考中…') : el('p', 'brief-answer', m.text));
      col.appendChild(box); row.appendChild(av); row.appendChild(col);
      feed.appendChild(row);
    });
    feed.scrollTop = feed.scrollHeight;
  }

  function openRoom() {
    room.hidden = false;
    renderFeed();
    // 打開就標已讀（每一則只送一次），未讀數字跟著歸零
    var unreadItems = items.filter(function (x) { return !x.read; });
    unreadItems.forEach(function (x) {
      call('/api/brief/read', { id: x.id }).then(function () { x.read = true; })
        .catch(function () { /* 失敗就下次再標 */ });
    });
    unread = 0; paintBadge();
    setTimeout(function () { feed.scrollTop = feed.scrollHeight; }, 0);
  }
  function closeRoom() { room.hidden = true; }
  // 台灣時間 YYYY-MM-DD HH:MM（和後端附加回覆的格式一致）
  function taipeiStamp() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' '); }
  back.addEventListener('click', closeRoom);

  // 這次開著畫面的對話（使用者的問題、秘書的回答）；重開 APP 後看不到，問題本身都已存進「我的回覆」
  var sessionChat = [];
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text || busy) return;
    var target = latest();
    if (!target) { window.alert('還沒有可以回覆的匯報'); return; }
    busy = true; send.disabled = true;
    var me = { role: 'me', text: text };
    var wait = { role: 'wait' };
    sessionChat.push(me, wait);
    input.value = '';
    renderFeed();
    call('/api/brief/chat', { id: target.id, text: text }).then(function (r) {
      sessionChat.splice(sessionChat.indexOf(wait), 1);
      if (r.answer) sessionChat.push({ role: 'bot', text: r.answer });
      else sessionChat.push({ role: 'notice', text: r.notice || 'AI 暫時沒回應，你的問題已記下' });
    }).catch(function (err) {
      // 問題沒存成功：拿掉這一則、把文字放回輸入框，讓使用者再送
      sessionChat.splice(sessionChat.indexOf(wait), 1);
      sessionChat.splice(sessionChat.indexOf(me), 1);
      input.value = text;
      window.alert('沒有送出，請再試一次（' + err.message + '）');
    }).then(function () { busy = false; send.disabled = false; renderFeed(); });
  });

  /* ---------- 登入後才顯示；登出就收起來 ---------- */
  function sync() {
    var on = loggedIn();
    fab.hidden = !on;
    if (!on) { room.hidden = true; items = []; unread = 0; paintBadge(); return; }
    place();
    load().then(function () { paintBadge(); place(); });
  }
  var app = $('app');
  if (app) new MutationObserver(sync).observe(app, { attributes: true, attributeFilter: ['hidden'] });
  sync();
})();
