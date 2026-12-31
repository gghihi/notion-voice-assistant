// 後端入口：只開放少數幾個網址，每個（除了登入）都要有效通行證。
import { checkPassword, issueToken, verifyToken } from './auth.js';
import { sourceKey } from './loginguard.js';
import { checkDataSources, createNote, createTask, createPage, listTemplates, createPageWithTemplate, getDataSource, searchPages, getPage, pageTitle, pageIdFromUrl, trashPage, updatePageProps, appendBlocks, paragraphs, uploadImage, listChildren, insertAfter, outlineOf, sectionEnd, sectionAnchor, itemBlocks, getBlock } from './notion.js';
import { DBS, describe, toNotionProps, fromNotionProps } from './fields.js';
import { STATUS_TO_NOTION, patchFor, kindOfDb, KINDS as ORG_KINDS } from './organize.js';
import { lookupBook, lookupBookUrl, buildBookPage, fetchCover } from './book.js';
import { slotsOf, publicOutline, fillTemplate } from './templatefill.js';
import { readSection, saveSectionItems, savePlain, presetOf, resolveExistingImages, sectionRange, summaryBoxes, saveSummaryBox } from './notes.js';
import { detect, detectSite, fetchInfo, buildPage, CHANNEL, resolveShare } from './video.js';
import { listCalendar, listOverdue, setTaskDone } from './calendar.js';
import { listBriefs, markRead, saveReply, chatWithBrief, recentChat, briefReadError, addDraftTasks } from './brief.js';
import { officeDone } from './office.js';
import { parseWhen, twIso, taskDate } from './when.js';
export { taskDate };
import { fillGuide, createTasks, aiGoals, aiOutcome, aiPlan, aiTasks } from './guide.js';
import { aiTask, aiSuggest, aiNotice, aiWriteNote, cleanNoteDraft, aiPickTemplate, aiTranscript } from './ai.js';


const store = (env) => env.STORE.get(env.STORE.idFromName('main'));

const MAX_TEXT = 5000;
// AI 做完：推播給「正在跑 AI 的那支手機」（APP 在背景時才會跳通知，在前景時由 service worker 略過）
function notifyDone(env, ctx, endpoint, message) {
  if (typeof endpoint !== 'string' || !endpoint) return;
  const p = store(env).pushTo(endpoint.slice(0, 1000), { url: '', tag: 'ai-done', ...message }).catch((e) => console.log('notify', e.message));
  if (ctx?.waitUntil) ctx.waitUntil(p);
}
// 整理庫裡找不到這一筆（在 Notion 刪掉了，或存進來超過 7 天）
const GONE_MSG = '這筆已經不在整理庫了（可能在 Notion 刪掉了，或存進來超過 7 天），請回整理庫重新打開';

function cors(env, origin) {
  const allowed = origin === env.ALLOWED_ORIGIN || /^http:\/\/localhost:\d+$/.test(origin || '') && env.ALLOW_LOCALHOST === '1';
  return allowed ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST', Vary: 'Origin' } : {};
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
}

// Notion 欄位設定暫存 5 分鐘（AI 建議時不用每次都重新問 Notion）
const fieldCache = new Map();
async function cachedFields(env, db) {
  const hit = fieldCache.get(db);
  if (hit && Date.now() - hit.at < 300000) return hit.fields;
  const fields = describe(db, await getDataSource(env, env[DBS[db].env]));
  fieldCache.set(db, { at: Date.now(), fields });
  return fields;
}

// 記到公佈欄；就算記失敗也不影響已經存好的 Notion 資料
async function remember(env, db, title, pageUrl) {
  try { await store(env).addSaved({ db, title, url: pageUrl }); } catch (e) { console.log('board', e.message); }
  if (kindOfDb(db)) { try { await store(env).addOrganize({ title, url: pageUrl, kind: kindOfDb(db) }); } catch (e) { console.log('organize', e.message); } }
}

// 範本編號：沒選回傳 null；選了但資料庫裡沒有回傳 false
async function checkTemplate(env, db, id) {
  if (typeof id !== 'string' || !id) return null;
  return (await listTemplates(env, env[DBS[db].env])).some((t) => t.id === id) ? id : false;
}

async function readJson(req, max = 20000) {
  if (Number(req.headers.get('Content-Length') || 0) > max) return null;
  return req.json().catch(() => null);
}

// 給 AI 挑範本的額外說明（使用者的習慣）：任務一般都用「有目的性的活動」，只有特殊情況才換
const TPL_HINT = {
  tasks: '使用者的習慣：一般的任務都選名稱含「有目的性」的範本；只有明顯是節目規劃（對應該節目名稱的範本）或出遊、出去玩（出去玩範本）才選別的，拿不準就選含「有目的性」的那個。',
};

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // 辦公室打勾：自己處理來源與金鑰（不回 CORS），必須放在來源檢查之前
    if (url.pathname === '/api/office/done') return officeDone(req, env);
    const origin = req.headers.get('Origin');
    const h = cors(env, origin);
    if (req.method === 'OPTIONS') return new Response(null, { status: h['Access-Control-Allow-Origin'] ? 204 : 403, headers: h });
    // 不是自己網頁發出的請求一律拒絕
    if (!h['Access-Control-Allow-Origin']) return json({ error: '不允許的來源' }, 403, {});

    try {
      if (url.pathname === '/api/login' && req.method === 'POST') {
        // 沒有來源限速綁定就拒絕登入（不默默放行）；wrangler.toml 已設定，本機開發也會讀到
        if (!env.LOGIN_LIMITER) return json({ error: '登入防護沒有設定（缺 LOGIN_LIMITER），暫時不能登入' }, 503, h);
        // 來源鍵：IPv4 是位址本身，IPv6 取 /64（同一段網路換位址也算同一來源）；限速和鎖定都用同一把鑰匙
        const src = sourceKey(req.headers.get('CF-Connecting-IP'));
        const { success } = await env.LOGIN_LIMITER.limit({ key: src });
        if (!success) return json({ error: '嘗試太多次，請一分鐘後再試' }, 429, h);
        // 按來源計數：同一來源連續密碼錯誤多次，該來源暫時鎖定（連正確密碼也不收）；其他來源不受影響
        // 回傳剩餘分鐘（畫面會顯示）；until 是解鎖時間（毫秒）
        const lockedReply = (until) => json({ error: '密碼錯誤次數太多，已暫時鎖定登入，約 ' + Math.max(1, Math.ceil((until - Date.now()) / 60000)) + ' 分鐘後再試', until, retryMinutes: Math.max(1, Math.ceil((until - Date.now()) / 60000)) }, 429, h);
        const gate = await store(env).loginGate(src);
        if (gate.locked) return lockedReply(gate.until);
        const body = await readJson(req);
        if (!(await checkPassword(env, body?.password))) {
          const after = await store(env).loginFailed(src);
          if (after.locked) return lockedReply(after.until);
          return json({ error: '密碼不對' }, 401, h);
        }
        await store(env).loginOk(src);
        return json({ token: await issueToken(env) }, 200, h);
      }

      const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
      if (!(await verifyToken(env, token))) return json({ error: '請重新登入' }, 401, h);

      if (url.pathname === '/api/health' && req.method === 'GET') {
        return json({ ok: true, notion: await checkDataSources(env) }, 200, h);
      }
      if (url.pathname === '/api/note' && req.method === 'POST') {
        const body = await readJson(req, 80000); // 引導者模式會一起送目標、規劃、任務，給大一點
        const text = typeof body?.text === 'string' ? body.text.trim() : '';
        if (!text) return json({ error: '內容是空的' }, 400, h);
        if (text.length > MAX_TEXT) return json({ error: '內容太長（上限 5000 字）' }, 400, h);
        const tpl = await checkTemplate(env, 'projects', body.templateId);
        if (tpl === false) return json({ error: '找不到這個範本，請重新整理' }, 400, h);
        const props = toNotionProps('projects', body.props);
        const g = body.guide && typeof body.guide === 'object' ? body.guide : null;
        const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
        if (g && isDay(g.start)) props['執行日期'] = { date: { start: g.start, ...(isDay(g.end) && g.end > g.start ? { end: g.end } : {}) } };
        const r = await createNote(env, text, props, tpl, body.title, !!g && !!tpl);
        if (tpl && Array.isArray(body.content)) { try { await fillTemplate(env, pageIdFromUrl(r.url), body.content); } catch (e) { console.log('fill', e.message); } }
        if (g) {
          // 引導者模式：目標、成果、規劃、檔案、任務
          const pid = pageIdFromUrl(r.url);
          try { const f = await fillGuide(env, pid, g); r.filled = [...f]; if (f.goalError) r.goalError = f.goalError; } catch (e) { console.log('guide', e.message); r.filled = []; }
        }
        await remember(env, 'projects', (body.title && String(body.title).trim()) || text.split('\n')[0], r.url);
        return json(r, 200, h);
      }
      if (url.pathname === '/api/guide/tasks' && req.method === 'POST') {
        // 引導者模式的任務：專案存好後另外送（一次請求能呼叫 Notion 的次數有限）；只能連到公佈欄上剛存的專案
        const body = await readJson(req, 40000);
        const pid = pageIdFromUrl(body?.url);
        const saved = pid && (await store(env).listSaved()).some((x) => x.db === 'projects' && pageIdFromUrl(x.url) === pid);
        if (!saved) return json({ error: '找不到剛存的專案' }, 400, h);
        const made = await createTasks(env, pid, body.tasks);
        // 有設定提醒的任務：時間到由 APP 推播（整天的任務 event_at 記成當天 00:00）
        for (const t of made) if (t.remindAt != null) await store(env).addReminder({ title: t.title, remindAt: t.remindAt, eventAt: t.allDay ? t.at - 9 * 3600000 : t.at, pageUrl: t.url });
        return json({ tasks: made.length }, 200, h);
      }
      if (url.pathname === '/api/guide/ai' && req.method === 'POST') {
        // 引導者模式的 AI：整理目標／成果、起草規劃、列任務（只回草稿，不寫 Notion）
        const body = await readJson(req, 40000);
        const fn = { goals: aiGoals, outcome: aiOutcome, plan: aiPlan, tasks: aiTasks }[body?.step];
        if (!fn) return json({ error: '資料不完整' }, 400, h);
        try { return json(await fn(env, body), 200, h); }
        catch (e) { if (e.kind) return json({ error: aiNotice(e) || 'AI 小幫手已關閉，請自己填寫' }, 503, h); throw e; }
      }
      if (url.pathname === '/api/ai/template' && req.method === 'POST') {
        // AI 依內容挑範本
        const body = await readJson(req);
        const db = body?.db;
        const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 2000) : '';
        if (!DBS[db] || !text) return json({ error: '資料不完整' }, 400, h);
        const label = { projects: '專案庫', tasks: '任務庫', knowledge: '知識庫' }[db];
        try {
          const templates = await listTemplates(env, env[DBS[db].env]);
          return json({ templateId: await aiPickTemplate(env, label, text, templates, TPL_HINT[db] || '') }, 200, h);
        } catch (e) {
          if (e.kind) return json({ templateId: null, notice: aiNotice(e) }, 200, h);
          throw e;
        }
      }
      if (url.pathname === '/api/ai/suggest' && req.method === 'POST') {
        const body = await readJson(req);
        const db = body?.db;
        const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 3000) : '';
        if (!['projects', 'knowledge'].includes(db) || !text) return json({ error: '資料不完整' }, 400, h);
        try {
          const fields = await cachedFields(env, db);
          return json({ ...(await aiSuggest(env, db, text, fields, Date.now(), { wantTitle: body.wantTitle === true })), ai: true }, 200, h);
        } catch (e) {
          if (e.kind) return json({ props: {}, notice: aiNotice(e) }, 200, h);
          throw e;
        }
      }
      if (url.pathname === '/api/calendar' && req.method === 'GET') {
        // 日曆庫（唯讀）：回傳 from～to 之間任務庫的事項
        const from = url.searchParams.get('from') || '', to = url.searchParams.get('to') || '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to || Date.parse(to) - Date.parse(from) > 120 * 86400000) return json({ error: '日期範圍不對' }, 400, h);
        return json({ events: await listCalendar(env, from, to) }, 200, h);
      }
      if (url.pathname === '/api/brief' && req.method === 'GET') {
        // 秘書匯報：列出最近的匯報（讀秘書匯報資料庫，不是辦公室的回報庫）
        try { return json(await listBriefs(env), 200, h); }
        catch (e) { return json({ error: briefReadError(e) }, e.config ? 503 : 502, h); }
      }
      if (url.pathname === '/api/brief/read' && req.method === 'POST') {
        const body = await readJson(req);
        try { return json(await markRead(env, body?.id), 200, h); }
        catch (e) { return json({ error: e.message }, e.status || 500, h); }
      }
      if (url.pathname === '/api/brief/reply' && req.method === 'POST') {
        // 聊天室的回覆：只存進「我的回覆」，不接 AI
        const body = await readJson(req);
        try { return json(await saveReply(env, body?.id, body?.text), 200, h); }
        catch (e) { return json({ error: e.message }, e.status || 500, h); }
      }
      if (url.pathname === '/api/brief/add' && req.method === 'POST') {
        // 確定新增聊天室列出的任務（清單由伺服器簽章，只能新增一次）；和聊天共用限流
        if (env.CHAT_LIMITER) {
          const { success } = await env.CHAT_LIMITER.limit({ key: sourceKey(req.headers.get('CF-Connecting-IP')) });
          if (!success) return json({ error: '操作太快了，請一分鐘後再試' }, 429, h);
        }
        const body = await readJson(req);
        try { return json(await addDraftTasks(env, { token: body?.token }), 200, h); }
        catch (e) { return json({ error: e.message }, e.status || 500, h); }
      }
      if (url.pathname === '/api/brief/chat' && req.method === 'GET') {
        // 讀回最近三天的對話（問與答都在匯報內文裡，重開 APP 也看得到）
        try { return json(await recentChat(env), 200, h); }
        catch (e) { return json({ error: e.message }, e.status || 500, h); }
      }
      if (url.pathname === '/api/brief/chat' && req.method === 'POST') {
        // 聊天：問題先存進「我的回覆」，再請 Gemini 回答（只回答，不改資料）。每個來源每分鐘 10 次（CHAT_LIMITER，和登入的限制分開）
        if (env.CHAT_LIMITER) {
          const { success } = await env.CHAT_LIMITER.limit({ key: sourceKey(req.headers.get('CF-Connecting-IP')) });
          if (!success) return json({ error: '問太快了，請一分鐘後再問' }, 429, h);
        }
        const body = await readJson(req);
        try { return json(await chatWithBrief(env, { id: body?.id, text: body?.text }), 200, h); }
        catch (e) { return json({ error: e.message }, e.status || 500, h); }
      }
      if (url.pathname === '/api/calendar/overdue' && req.method === 'GET') {
        // 還沒完成的舊任務（日期早於今天）：只讀，今天的清單底下列出來用
        const today = url.searchParams.get('today') || '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) return json({ error: '日期不對' }, 400, h);
        try { return json({ events: await listOverdue(env, today) }, 200, h); }
        catch (e) { return json({ error: e.message }, 400, h); }
      }
      if (url.pathname === '/api/calendar/done' && req.method === 'POST') {
        // 在日曆勾選／取消勾選任務：只改任務庫那一筆的「已完成」
        const body = await readJson(req);
        try { return json(await setTaskDone(env, body?.id, body?.done), 200, h); }
        catch (e) { if (e.status) throw e; return json({ error: e.message }, 400, h); }
      }
      if (url.pathname === '/api/organize' && req.method === 'GET') {
        const kind = url.searchParams.get('kind');
        return json({ items: await store(env).organizeWithStatus(ORG_KINDS.includes(kind) ? kind : 'knowledge') }, 200, h);
      }
      if (url.pathname === '/api/organize/outline' && req.method === 'GET') {
        // 讀出這一頁的範本格式（段落標題），讓 APP 照格式分段填
        const item = await store(env).getOrganize(url.searchParams.get('id'));
        const pid = item && pageIdFromUrl(item.url);
        if (!pid) { console.log('gone', url.pathname, item ? 'bad_url' : 'no_row'); return json({ error: GONE_MSG, gone: true }, 404, h); }
        const [blocks, page] = await Promise.all([listChildren(env, pid), getPage(env, pid).catch(() => null)]);
        // 這一頁在 Notion 已經刪掉（在垃圾桶）：順便從整理庫拿掉，請使用者回整理庫
        if (page?.in_trash || page?.archived) { console.log('gone', url.pathname, 'trash', item.id); await store(env).deleteOrganize(item.id); return json({ error: GONE_MSG, gone: true }, 404, h); }
        const video = page?.properties?.['相關連結']?.url || null;
        // 每一段順便讀出已經寫好的筆記（可以在 APP 裡修改）
        const sections = [];
        for (const sec of outlineOf(blocks)) {
          let existing = null;
          try { existing = await readSection(env, blocks, sec); } catch (e) { console.log('read', e.message); }
          sections.push({ ...sec, preset: presetOf(sec), existing });
        }
        // 範本裡的「📌 總結：」框：當成一格文字段落，放在它所屬的段落後面
        for (const box of summaryBoxes(blocks)) {
          const at = sections.findIndex((s2) => s2.id === box.ownerId);
          const owner = at >= 0 ? sections[at].text.replace(/[:：\s]+$/, '') : '';
          sections.splice(at >= 0 ? at + 1 : sections.length, 0, { id: box.id, text: owner ? `📌 ${owner}的總結` : '📌 總結', summaryBox: true, preset: null, existing: { text: box.text, paraIds: [box.id] } });
        }
        return json({ sections, video: video && detect(video) }, 200, h);
      }
      if (url.pathname === '/api/organize/ai' && req.method === 'POST') {
        // AI 撰寫：照這一頁的範本格式寫一份草稿（不會直接存進 Notion，回給 APP 讓使用者確認）
        const body = await readJson(req);
        const item = await store(env).getOrganize(body?.id);
        const pid = item && pageIdFromUrl(item.url);
        if (!pid) { console.log('gone', url.pathname, item ? 'bad_url' : 'no_row'); return json({ error: GONE_MSG, gone: true }, 404, h); }
        const [blocks, page] = await Promise.all([listChildren(env, pid), getPage(env, pid).catch(() => null)]);
        const link = page?.properties?.['相關連結']?.url;
        const video = link ? await resolveShare(detect(link)) : null;
        const notes = body?.notes && typeof body.notes === 'object' ? body.notes : {};
        const only = Array.isArray(body?.only) && body.only.length ? body.only : null;
        let sections = outlineOf(blocks).map((s2) => ({ ...s2, preset: presetOf(s2) })).filter((s2) => !(/影片/.test(s2.text) && video));
        // 「📌 總結：」框也請 AI 寫（全文總結）
        for (const box of summaryBoxes(blocks)) {
          const at = sections.findIndex((s2) => s2.id === box.ownerId);
          sections.splice(at >= 0 ? at + 1 : sections.length, 0, { id: box.id, text: '總結', preset: 'summary' });
        }
        if (!sections.length) sections.push({ id: '_free', text: '筆記', preset: null });
        sections = sections.map((s2) => ({ ...s2, notes: typeof notes[s2.id] === 'string' ? notes[s2.id].trim() : '' }));
        if (only) sections = sections.filter((s2) => only.includes(s2.id)); // 只整理指定的段落
        if (!sections.length) return json({ error: '找不到這一段' }, 400, h);
        let caption = null;
        if (video && video.platform !== 'YouTube') { try { caption = (await fetchInfo(video)).caption; } catch {} }
        const args = { title: item.title, video, caption, sections, hint: body.hint, transcript: video?.platform === 'YouTube' ? body.transcript : null };
        if (body.bg) return json({ job: await store(env).startJob({ kind: 'note', args, notify: body.notify, title: item.title }) }, 200, h); // 交給後端背景做，做完推播
        try {
          const raw = await aiWriteNote(env, args);
          notifyDone(env, ctx, body.notify, { title: '✨ AI 整理好了', body: `「${String(item.title).slice(0, 30)}」的筆記草稿寫好了，回來看看、存起來吧` });
          return json({ draft: cleanNoteDraft(raw, sections) }, 200, h);
        } catch (e) {
          if (e.kind) return json({ error: aiNotice(e) || 'AI 小幫手已關閉' }, 503, h);
          throw e;
        }
      }
      if (url.pathname === '/api/job' && req.method === 'POST') {
        // 問背景 AI 工作做好了沒
        const body = await readJson(req);
        return json(await store(env).getJob(body?.id), 200, h);
      }
      if (url.pathname === '/api/job/cancel' && req.method === 'POST') {
        await store(env).cancelJob((await readJson(req))?.id);
        return json({ ok: true }, 200, h);
      }
      if (url.pathname === '/api/organize/transcript' && req.method === 'POST') {
        // 逐字稿：只回給 APP 寫筆記時參考，不存進 Notion（目前只支援 YouTube）
        const body = await readJson(req);
        const item = await store(env).getOrganize(body?.id);
        const pid = item && pageIdFromUrl(item.url);
        if (!pid) { console.log('gone', url.pathname, item ? 'bad_url' : 'no_row'); return json({ error: GONE_MSG, gone: true }, 404, h); }
        const page = await getPage(env, pid).catch(() => null);
        const link = page?.properties?.['相關連結']?.url;
        const video = link ? await resolveShare(detect(link)) : null;
        if (video?.platform !== 'YouTube') return json({ error: '目前只有 YouTube 影片可以產生逐字稿' }, 400, h);
        if (body.bg) return json({ job: await store(env).startJob({ kind: 'transcript', args: { video }, notify: body.notify, title: item.title }) }, 200, h);
        try {
          const lines = await aiTranscript(env, video);
          if (!lines.length) return json({ error: 'AI 沒聽出內容，可以等一下再試' }, 503, h);
          notifyDone(env, ctx, body.notify, { title: '📜 逐字稿好了', body: `「${String(item.title).slice(0, 30)}」的逐字稿聽寫完成，回來看看吧` });
          return json({ lines }, 200, h);
        } catch (e) {
          if (e.kind) return json({ error: e.detail === 'timeout' ? '影片太長，AI 來不及聽完，可以等一下再試' : (aiNotice(e) || 'AI 小幫手已關閉') }, 503, h);
          throw e;
        }
      }
      if (url.pathname === '/api/organize/note' && req.method === 'POST') {
        const body = await readJson(req);
        const text = typeof body?.text === 'string' ? body.text.trim() : '';
        const sections = body?.sections && typeof body.sections === 'object' ? Object.entries(body.sections)
          .map(([k, v]) => [k, typeof v === 'string' ? v.trim() : '']).filter(([, v]) => v) : [];
        const editItems = body?.items && typeof body.items === 'object' ? Object.entries(body.items).filter(([, v]) => Array.isArray(v)) : [];
        const deleted = body?.deleted && typeof body.deleted === 'object' ? body.deleted : {};
        const plainEdits = body?.plain && typeof body.plain === 'object' ? Object.entries(body.plain).filter(([, v]) => v && typeof v.text === 'string') : [];
        const reorderSet = Array.isArray(body?.reorder) ? body.reorder : [];
        const items = editItems.filter(([k, v]) => reorderSet.includes(k) || v.some((x) => !x.bid || x.dirty)).map(([k, v]) => [k, v]);
        const total = text.length + sections.reduce((n, [, v]) => n + v.length, 0) + JSON.stringify(body?.items || {}).length / 4;
        const anyDelete = Object.values(deleted).some((v) => Array.isArray(v) && v.length);
        if (!text && !sections.length && !items.length && !plainEdits.length && !anyDelete) return json({ error: '沒有要存的變更' }, 400, h);
        if (total > MAX_TEXT) return json({ error: '筆記太長（上限 5000 字）' }, 400, h);
        // 只能寫進「整理庫裡有的」頁面
        const item = await store(env).getOrganize(body.id);
        const pid = item && pageIdFromUrl(item.url);
        if (!pid) { console.log('gone', url.pathname, item ? 'bad_url' : 'no_row'); return json({ error: GONE_MSG, gone: true }, 404, h); }
        // 照範本格式：寫進各自的段落（收合的放進裡面；一般標題插在該段最後面）
        if (sections.length || items.length || plainEdits.length || anyDelete) {
          let blocks = await listChildren(env, pid);
          const outline = outlineOf(blocks);
          // 結構化的「重點／一般問題」：新增的放在按鈕上方；改過的在原位置換掉；刪掉的移除
          const touched = new Set([...items.map(([k]) => k), ...Object.keys(deleted)]);
          for (const sid of touched) {
            const sec = outline.find((o) => o.id === sid);
            if (!sec) continue;
            const list = (items.find(([k]) => k === sid) || [, []])[1];
            // 改到含圖片的項目：先把原本的圖片重新上傳一份，改寫後才不會不見
            const allowed = new Set(sectionRange(blocks, sid).map((b) => b.id));
            for (const it of list) if (it.bid && allowed.has(it.bid)) { const kids = await listChildren(env, it.bid).catch(() => []); kids.forEach((k) => allowed.add(k.id)); allowed.add(it.bid); }
            const isReorder = Array.isArray(body.reorder) && body.reorder.includes(sid);
            if (isReorder) list.forEach((it) => { it.__reorder = true; });
            await resolveExistingImages(env, list, allowed, { getBlock, uploadImage });
            if (sec.toggle) { const nb = itemBlocks(list.filter((x) => !x.bid)); if (nb.length) await appendBlocks(env, sid, nb); }
            else await saveSectionItems(env, pid, blocks, sec, list, Array.isArray(deleted[sid]) ? deleted[sid] : [], Array.isArray(body.reorder) && body.reorder.includes(sid));
            blocks = await listChildren(env, pid);
          }
          // 一般段落：整段改寫
          for (const [sid, v] of plainEdits) {
            const sec = outline.find((o) => o.id === sid);
            if (!sec) {
              // 「📌 總結：」框：只改這一頁裡的總結框，保留「總結：」字樣
              const box = summaryBoxes(blocks).find((b) => b.id === sid);
              if (box) { await saveSummaryBox(env, box, v.text); blocks = await listChildren(env, pid); }
              continue;
            }
            await savePlain(env, pid, blocks, sec, v.text.slice(0, MAX_TEXT), Array.isArray(v.oldIds) ? v.oldIds : []);
            blocks = await listChildren(env, pid);
          }
          for (const [sid, v] of sections) {
            const sec = outline.find((o) => o.id === sid);
            if (!sec) continue; // 不是這一頁的區塊就跳過
            const kids = paragraphs(v).slice(0, 100);
            if (sec.toggle) await appendBlocks(env, sid, kids);
            else await insertAfter(env, pid, sectionEnd(blocks, sid), kids);
          }
        }
        // 沒有範本格式（或「其他」欄）的內容，加在頁面最後面
        if (text) {
          const t = new Date(Date.now() + 8 * 3600000);
          const stamp = `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
          await appendBlocks(env, pid, [
            { object: 'block', type: 'heading_3', heading_3: { rich_text: [{ type: 'text', text: { content: `📝 我的筆記（${stamp}）` } }] } },
            ...paragraphs(text).slice(0, 99),
          ]);
        }
        // 寫了筆記就算「整理中」；選了「完成」就標記完成
        const status = body.markDone ? 'done' : 'doing';
        await store(env).markOpened(item.id); // 記下「寫過筆記」
        const props = { ...patchFor(item.kind, status) };
        if (item.kind === 'project' && status === 'done') await store(env).markDone(item.id); // 專案的「完成」記在 APP
        if (Object.keys(props).length) { try { await updatePageProps(env, pid, props); } catch (e) { if (e.status !== 400) throw e; delete props.Done; await updatePageProps(env, pid, props).catch(() => {}); } }
        return json({ ok: true, status }, 200, h);
      }
      if (url.pathname === '/api/upload' && req.method === 'POST') {
        // 筆記裡的圖片：APP 先壓縮成 JPEG，這裡轉交給 Notion（最大 6MB）
        if (Number(req.headers.get('Content-Length') || 0) > 6_000_000) return json({ error: '圖片太大' }, 413, h);
        const body = await req.json().catch(() => null);
        const m = typeof body?.dataUrl === 'string' && body.dataUrl.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
        if (!m) return json({ error: '不是支援的圖片格式' }, 400, h);
        const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
        if (bytes.length > 5_000_000) return json({ error: '圖片太大（上限 5MB）' }, 413, h);
        const ext = m[1].split('/')[1].replace('jpeg', 'jpg');
        return json({ uploadId: await uploadImage(env, bytes, m[1], `note-${Date.now()}.${ext}`) }, 200, h);
      }
      if (url.pathname === '/api/organize/opened' && req.method === 'POST') {
        // 在 APP 打開過（寫筆記、點標題進 Notion）→ 算「整理中」
        const body = await readJson(req);
        if (await store(env).getOrganize(body?.id)) await store(env).markOpened(body.id);
        return json({ ok: true }, 200, h);
      }
      if (url.pathname === '/api/settings/digest') {
        if (req.method === 'GET') return json(await store(env).digestSetting(), 200, h);
        if (req.method === 'POST') {
          const b = await readJson(req);
          const hh = Number(b?.h), mm = Number(b?.m);
          if (!Number.isInteger(hh) || hh < 0 || hh > 23 || !Number.isInteger(mm) || mm < 0 || mm > 59) return json({ error: '時間不正確' }, 400, h);
          return json(await store(env).setDigestSetting({ h: hh, m: mm, on: b.on !== false }), 200, h);
        }
      }
      if (url.pathname === '/api/organize/delete' && req.method === 'POST') {
        // 刪掉整理庫的一筆：Notion 那一頁放進垃圾桶（30 天內可救回），整理庫和公佈欄都移除
        const body = await readJson(req);
        const item = await store(env).getOrganize(body?.id);
        const pid = item && pageIdFromUrl(item.url);
        if (!item) { console.log('gone', url.pathname, item ? 'bad_url' : 'no_row'); return json({ error: GONE_MSG, gone: true }, 404, h); }
        if (pid) { try { await trashPage(env, pid); } catch (e) { if (e.status !== 404) throw e; } }
        await store(env).deleteOrganize(item.id);
        return json({ ok: true }, 200, h);
      }
      if (url.pathname === '/api/organize/stage' && req.method === 'POST') {
        // 專案：直接改「專案狀態」（只接受 Notion 裡現有的選項，只限整理庫裡的專案）
        const body = await readJson(req);
        const item = await store(env).getOrganize(body?.id);
        const pid = item && item.kind === 'project' && pageIdFromUrl(item.url);
        if (!pid) { console.log('gone', url.pathname, item ? 'bad_kind' : 'no_row'); return json({ error: GONE_MSG, gone: true }, 404, h); }
        const opts = (await cachedFields(env, 'projects')).find((f) => f.name === '專案狀態')?.options || [];
        if (typeof body.stage !== 'string' || !opts.includes(body.stage)) return json({ error: '沒有這個專案狀態' }, 400, h);
        await updatePageProps(env, pid, { 專案狀態: { select: { name: body.stage } } });
        return json({ ok: true, stage: body.stage }, 200, h);
      }
      if (url.pathname === '/api/organize/status' && req.method === 'POST') {
        const body = await readJson(req);
        // 只能改「整理庫裡有的」頁面
        const item = ['todo', 'doing', 'done'].includes(body?.status) ? await store(env).getOrganize(body.id) : null;
        const pid = item && pageIdFromUrl(item.url);
        if (!pid) { console.log('gone', url.pathname, item ? 'bad_url' : 'no_row'); return json({ error: GONE_MSG, gone: true }, 404, h); }
        const props = { ...patchFor(item.kind, body.status) };
        if (item.kind === 'knowledge') {
          const fields = await cachedFields(env, 'knowledge');
          if (!fields.some((f) => f.name === '觀看性質')) delete props.觀看性質;
        }
        if (Object.keys(props).length) {
          try { await updatePageProps(env, pid, props); }
          catch (e) { if (e.status !== 400) throw e; delete props.Done; if (Object.keys(props).length) await updatePageProps(env, pid, props); } // 沒有 Done 欄位就只改觀看性質
        }
        const st = store(env);
        if (item.kind === 'knowledge') {
          if (body.status === 'todo') await st.markReset(body.id); // 手動改回「還沒整理」，之前的紀錄不算
          if (body.status === 'doing') await st.markOpened(body.id); // 手動按「整理中」
        } else {
          // 專案、任務：完成記時間；改回其他狀態時，先清掉之前的紀錄再記新的（時間差 1 毫秒，讓「後來的」算數）
          const t = Date.now();
          await st.markReset(body.id, t);
          if (body.status === 'doing') await st.markOpened(body.id, t + 1);
          if (body.status === 'done') await st.markDone(body.id, t + 1);
        }
        return json({ ok: true }, 200, h);
      }
      if (url.pathname === '/api/board' && req.method === 'GET') {
        // 和 Notion 對一下：已經在 Notion 被丟進垃圾桶（或不見）的，從公佈欄一起拿掉
        const items = await store(env).listSaved();
        const checked = await Promise.all(items.slice(0, 40).map(async (it) => {
          const pid = pageIdFromUrl(it.url);
          if (!pid) return it;
          try {
            const pg = await getPage(env, pid);
            if (pg.in_trash || pg.archived) { await store(env).removeSaved(it.id); return null; }
          } catch (e) {
            if (e.status === 404) { await store(env).removeSaved(it.id); return null; }
          }
          return it;
        }));
        return json({ items: checked.filter(Boolean).concat(items.slice(40)) }, 200, h);
      }
      if (url.pathname === '/api/board/delete' && req.method === 'POST') {
        const body = await readJson(req);
        if (body?.alsoNotion === true) {
          // 只能刪「公佈欄上有紀錄」的頁面，不能拿來刪 Notion 裡任意頁面
          const item = await store(env).getSaved(body.id);
          const pid = item && pageIdFromUrl(item.url);
          if (!pid) return json({ error: '找不到這筆紀錄，可能已經過期' }, 404, h);
          try { await trashPage(env, pid); }
          catch (e) { if (e.status !== 404) throw e; } // Notion 裡已經不在了就當作刪好
        }
        const ok = await store(env).removeSaved(body?.id);
        return json({ ok }, 200, h);
      }
      if (url.pathname === '/api/vapid' && req.method === 'GET') {
        return json({ key: env.VAPID_PUBLIC_KEY || null }, 200, h);
      }
      if (url.pathname === '/api/push/subscribe' && req.method === 'POST') {
        const ok = await store(env).saveSubscription(await readJson(req));
        return ok ? json({ ok }, 200, h) : json({ error: '推播資料不正確' }, 400, h);
      }
      if (url.pathname === '/api/push/test' && req.method === 'POST') {
        return json(await store(env).pushAll({ title: '🔔 測試通知', body: '收到這則就代表提醒可以正常運作', url: '' }), 200, h);
      }
      if (url.pathname === '/api/schedule/parse' && req.method === 'POST') {
        const body = await readJson(req);
        const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 500) : '';
        if (!text) return json({ error: '內容是空的' }, 400, h);
        const r = parseWhen(text);
        if (body.ai === false) return json({ title: r.title, at: r.at, props: {} }, 200, h);
        try {
          const fields = await cachedFields(env, 'tasks');
          const a = await aiTask(env, text, fields);
          // AI 沒聽出時間時，再參考規則版的結果
          return json({ title: a.title || r.title, at: a.at ?? r.at, props: a.props, ai: true }, 200, h);
        } catch (e) {
          return json({ title: r.title, at: r.at, props: {}, notice: aiNotice(e) }, 200, h);
        }
      }
      if (url.pathname === '/api/schedule' && req.method === 'POST') {
        const body = await readJson(req);
        const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 200) : '';
        if (!title) return json({ error: '請填寫要做什麼' }, 400, h);
        // 日期：和 Notion 一樣可以有結束日期、可以只有日期不含時間
        const date = taskDate(body?.date) || (Number.isFinite(Number(body?.at)) ? { start: twIso(Number(body.at)), at: Number(body.at), allDay: false } : null);
        if (!date) return json({ error: '日期不正確' }, 400, h);
        // 提醒：APP 算好的時間（Notion 的「提醒」設定程式改不到，所以由 APP 推播代替）
        const remindAt = body?.remindAt != null ? Number(body.remindAt) : (body?.remind !== false && body?.at ? date.at - Math.min(Math.max(Number(body?.remindBefore) || 0, 0), 1440) * 60000 : null);
        if (remindAt != null && (!Number.isFinite(remindAt) || remindAt < Date.now() - 60000 || remindAt > Date.now() + 5 * 365 * 86400000)) return json({ error: '提醒時間已經過了，請改一下提醒或日期' }, 400, h);
        const tpl = await checkTemplate(env, 'tasks', body.templateId);
        if (tpl === false) return json({ error: '找不到這個範本，請重新整理' }, 400, h);
        const page = await createTask(env, title, { start: date.start, ...(date.end ? { end: date.end } : {}) }, toNotionProps('tasks', body.props), tpl);
        if (tpl && Array.isArray(body.content)) { try { await fillTemplate(env, pageIdFromUrl(page.url), body.content); } catch (e) { console.log('fill', e.message); } }
        if (remindAt != null) await store(env).addReminder({ title, remindAt, eventAt: date.allDay ? date.at - 9 * 3600000 : date.at, pageUrl: page.url });
        await remember(env, 'tasks', title, page.url);
        return json(page, 200, h);
      }
      if (url.pathname === '/api/book/preview' && req.method === 'POST') {
        const q = String((await readJson(req))?.q || '').trim();
        const link = (q.match(/https?:\/\/\S+/) || [])[0];
        const b = await (link ? lookupBookUrl(link) : lookupBook(q)).catch((e) => ({ error: e.message })); // 貼網路書店連結就讀那一頁
        if (!b) return json({ error: '請輸入書名或 ISBN' }, 400, h);
        if (b.thumbnail) b.coverData = await fetchCover(b.thumbnail);
        return json(b, b.error ? 404 : 200, h);
      }
      if (url.pathname === '/api/book' && req.method === 'POST') {
        // 存書：書名＋確認卡的欄位＋封面；可以套範本（例如書筆記模板）
        const body = await readJson(req);
        const title = typeof body?.title === 'string' ? body.title.trim() : '';
        if (!title) return json({ error: '請填書名' }, 400, h);
        const props = toNotionProps('knowledge', body.props);
        if (typeof body.link === 'string' && /^https:\/\//.test(body.link) && !props.相關連結) props.相關連結 = { url: body.link.slice(0, 1900) }; // 網路書店連結存進相關連結
        const UUIDRE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
        const page = buildBookPage(env, title, props, body.cover, UUIDRE.test(body.coverUploadId || '') ? body.coverUploadId : null);
        let r;
        if (typeof body.templateId === 'string' && body.templateId) {
          if (!(await listTemplates(env, env.KNOWLEDGE_DS)).some((t) => t.id === body.templateId)) return json({ error: '找不到這個範本，請重新整理' }, 400, h);
          r = await createPageWithTemplate(env, page, body.templateId);
        } else r = await createPage(env, page);
        // 範本可能預設「正在看」，在背景套用後會蓋掉；這裡再寫一次「想看」、Done 不打勾
        const bookPid = pageIdFromUrl(r.url);
        if (bookPid) {
          const start = { ...STATUS_TO_NOTION.todo };
          try { await updatePageProps(env, bookPid, start); }
          catch (e) { if (e.status === 400) { delete start.Done; await updatePageProps(env, bookPid, start).catch(() => {}); } else console.log('book status', e.message); }
        }
        await remember(env, 'knowledge', title, r.url);
        return json(r, 200, h);
      }
      if (url.pathname === '/api/video/preview' && req.method === 'POST') {
        const pb = await readJson(req);
        const v = pb?.site ? detectSite(pb?.url) : await resolveShare(detect(pb?.url));
        if (!v) return json({ error: pb?.site ? '這個網址不能用，請貼公開網站的完整網址（http 或 https 開頭）' : '看不懂這個網址，目前支援 YouTube、Instagram、Threads（一般網頁請切到「🌐 網站」）' }, 400, h);
        return json({ ...v, channel: CHANNEL[v.platform], ...(await fetchInfo(v)) }, 200, h);
      }
      if (url.pathname === '/api/fields' && req.method === 'GET') {
        const db = url.searchParams.get('db');
        if (!DBS[db]) return json({ error: '沒有這個資料庫' }, 400, h);
        return json({ fields: describe(db, await getDataSource(env, env[DBS[db].env])) }, 200, h);
      }
      if (url.pathname === '/api/template-values' && req.method === 'GET') {
        const db = url.searchParams.get('db');
        const id = url.searchParams.get('id') || '';
        if (!DBS[db]) return json({ error: '沒有這個資料庫' }, 400, h);
        // 只讀這個資料庫自己的範本，不能拿來讀任意頁面
        if (!(await listTemplates(env, env[DBS[db].env])).some((t) => t.id === id)) return json({ error: '找不到這個範本' }, 400, h);
        const values = fromNotionProps(db, (await getPage(env, id)).properties);
        // 關聯欄位補上標題，畫面才看得懂
        for (const [name, f] of Object.entries(DBS[db].fields)) {
          if (f.type !== 'relation' || !values[name]) continue;
          values[name] = await Promise.all(values[name].map(async (rid) => {
            try { return { id: rid, title: pageTitle(await getPage(env, rid)) }; } catch { return { id: rid, title: '（無法讀取）' }; }
          }));
        }
        return json({ values }, 200, h);
      }
      if (url.pathname === '/api/template-outline' && req.method === 'GET') {
        // 範本裡有哪些格子（給專案庫／任務庫的確認卡用）；只能讀該資料庫自己的範本
        const db = url.searchParams.get('db');
        const id = url.searchParams.get('id') || '';
        if (!DBS[db]) return json({ error: '沒有這個資料庫' }, 400, h);
        if (!(await listTemplates(env, env[DBS[db].env])).some((t) => t.id === id)) return json({ error: '找不到這個範本' }, 400, h);
        return json({ sections: publicOutline(slotsOf(await listChildren(env, id))) }, 200, h);
      }
      if (url.pathname === '/api/relation-search' && req.method === 'POST') {
        const body = await readJson(req);
        const def = DBS[body?.db];
        if (!def) return json({ error: '沒有這個資料庫' }, 400, h);
        const q = typeof body.q === 'string' ? body.q.trim().slice(0, 50) : '';
        return json({ pages: await searchPages(env, env[def.env], def.title, q) }, 200, h);
      }
      if ((url.pathname === '/api/templates' || url.pathname === '/api/video/templates') && req.method === 'GET') {
        const db = url.searchParams.get('db') || 'knowledge';
        if (!DBS[db]) return json({ error: '沒有這個資料庫' }, 400, h);
        return json({ templates: await listTemplates(env, env[DBS[db].env]) }, 200, h);
      }
      if (url.pathname === '/api/video' && req.method === 'POST') {
        const body = await readJson(req);
        const v = body?.site ? detectSite(body?.url) : await resolveShare(detect(body?.url));
        if (!v) return json({ error: body?.site ? '這個網址不能用，請貼公開網站的完整網址（http 或 https 開頭）' : '看不懂這個網址，目前支援 YouTube、Instagram、Threads' }, 400, h);
        const info = await fetchInfo(v);
        if (typeof body.title === 'string' && body.title.trim()) info.title = body.title.trim().slice(0, 200);
        const page = buildPage(env, v, info, body.kind);
        if (body.props && typeof body.props === 'object') {
          // 這些欄位交給使用者在確認卡上決定（清空就是不要）
          for (const k of ['作者', '上傳日期', '課堂筆記通路', '觀看性質', '知識庫性質', '相關連結']) delete page.properties[k];
          page.properties.相關連結 = { url: v.url };
          Object.assign(page.properties, toNotionProps('knowledge', body.props));
        }
        if (typeof body.templateId === 'string' && body.templateId) {
          // 只接受知識庫裡真的有的範本
          const ok = (await listTemplates(env)).some((t) => t.id === body.templateId);
          if (!ok) return json({ error: '找不到這個範本，請重新整理' }, 400, h);
          const r = await createPageWithTemplate(env, page, body.templateId);
          await remember(env, 'knowledge', info.title, r.url);
          return json(r, 200, h);
        }
        try { const r = await createPage(env, page); await remember(env, 'knowledge', info.title, r.url); return json(r, 200, h); }
        catch (e) {
          // 嵌入失敗（例如 IG 不給嵌）就只存連結預覽，再試一次
          if (e.status !== 400) throw e;
          page.children = [{ object: 'block', type: 'bookmark', bookmark: { url: v.url } }];
          delete page.cover;
          const r = await createPage(env, page);
          await remember(env, 'knowledge', info.title, r.url);
          return json(r, 200, h);
        }
      }
      return json({ error: '找不到' }, 404, h);
    } catch (e) {
      console.log('error', e.message, e.code || ''); // 不印出內容或金鑰
      return json({ error: e.status === 401 ? 'Notion 金鑰無效' : 'Notion 回報錯誤（' + (e.code || e.message) + '），請稍後再試' }, 502, h);
    }
  },

};
