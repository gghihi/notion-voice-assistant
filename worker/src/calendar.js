// 日曆庫：讀「所有任務清單」（任務庫，也就是 Notion「行事曆」頁面日曆檢視用的資料庫）的「日期」欄位。
// 大部分只讀；唯一會寫入的是勾選「已完成」（setTaskDone：日曆勾選、辦公室自動打勾共用），不會改其他欄位，也不會刪除。
import { call, getPage, updatePageProps } from './notion.js';

const DATE_PROP = '日期';
const DAY = 86400000;
const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

// 把 Notion 的日期字串轉成台灣時間：整天的回 YYYY-MM-DD，有時間的回 YYYY-MM-DDTHH:MM
export function twLocal(s) {
  if (typeof s !== 'string' || !s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return new Date(t + 8 * 3600000).toISOString().slice(0, 16);
}

const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

// 把一筆 Notion 任務頁整理成日曆要的格式；沒有日期的回 null
export function toEvent(page) {
  const p = page?.properties || {};
  const d = p[DATE_PROP]?.date;
  const start = twLocal(d?.start);
  if (!start) return null;
  let end = twLocal(d.end);
  if (end && end < start) end = null;
  const title = (p['任務內容']?.title || []).map((t) => t.plain_text).join('') || '（無標題）';
  return {
    id: page.id, title, url: page.url || '',
    start, end, allDay: !start.includes('T'),
    done: p['已完成']?.checkbox === true,
    kind: p['行動種類']?.select?.name || '',
  };
}

// 事項有沒有碰到 from～to（含）這段日子（日期以台灣時間算）
export function overlaps(ev, from, to) {
  const s = ev.start.slice(0, 10);
  const e = (ev.end || ev.start).slice(0, 10);
  return s <= to && e >= from;
}

/** 讀 from～to（YYYY-MM-DD，含）之間的事項。跨很多天的任務只要有一天落在範圍內就算 */
export async function listCalendar(env, from, to) {
  if (!env.TASKS_DS) throw new Error('任務庫還沒設定');
  if (!isYmd(from) || !isYmd(to) || from > to) throw new Error('日期範圍不對');
  // 範圍外 62 天內開始、拖到範圍內的長任務也要抓到（Notion 只能用開始日期篩選）
  const lo = addDays(from, -62), hi = addDays(to, 1);
  const out = [];
  let cursor;
  for (let i = 0; i < 6; i++) { // 最多讀 600 筆
    const body = {
      page_size: 100,
      filter: { and: [{ property: DATE_PROP, date: { on_or_after: lo } }, { property: DATE_PROP, date: { on_or_before: hi } }] },
      sorts: [{ property: DATE_PROP, direction: 'ascending' }],
    };
    if (cursor) body.start_cursor = cursor;
    const r = await call(env, '/data_sources/' + env.TASKS_DS + '/query', 'POST', body);
    for (const pg of r.results || []) { const ev = toEvent(pg); if (ev && overlaps(ev, from, to)) out.push(ev); }
    if (!r.has_more) break;
    cursor = r.next_cursor;
  }
  return out;
}

// 頁面不在任務庫時 setTaskDone 丟出的錯誤訊息（辦公室路由用它判斷回 404）
export const NOT_TASK_MSG = '這不是任務庫裡的任務';

// 這一頁真的是任務庫裡的任務嗎（只准改任務庫的頁面，其他頁面一律拒絕）
export function isTaskPage(page, ds) {
  const norm = (s) => String(s || '').replace(/-/g, '').toLowerCase();
  const pid = page?.parent?.data_source_id;
  return !!ds && !!pid && norm(pid) === norm(ds) && page.in_trash !== true && page.archived !== true;
}

/** 勾選／取消勾選一筆任務的「已完成」，只動這一個欄位。頁面不在任務庫就拋錯 */
export async function setTaskDone(env, id, done) {
  if (!env.TASKS_DS) throw new Error('任務庫還沒設定');
  if (typeof id !== 'string' || !/^[0-9a-f-]{32,36}$/i.test(id) || typeof done !== 'boolean') throw new Error('資料不完整');
  const page = await getPage(env, id);
  if (!isTaskPage(page, env.TASKS_DS)) throw new Error(NOT_TASK_MSG);
  await updatePageProps(env, id, { 已完成: { checkbox: done } });
  return { id, done };
}
// 還沒完成的舊任務：事項的結束日（沒有結束日就是開始日）早於今天、而且還沒勾完成。
// 有碰到今天的（開始早、結束在今天以後）不算舊任務，它本來就會列在今天的清單裡。
export function isOverdue(ev, today) {
  if (!ev || ev.done || !isYmd(today)) return false;
  return (ev.end || ev.start).slice(0, 10) < today;
}

/** 讀所有還沒完成、日期早於今天的任務（不限月份；最多 1000 筆，依日期由新到舊） */
export async function listOverdue(env, today) {
  if (!env.TASKS_DS) throw new Error('任務庫還沒設定');
  if (!isYmd(today)) throw new Error('日期不對');
  const out = [];
  let cursor;
  for (let i = 0; i < 10; i++) {
    const body = {
      page_size: 100,
      filter: { and: [{ property: DATE_PROP, date: { before: today } }, { property: '已完成', checkbox: { equals: false } }] },
      sorts: [{ property: DATE_PROP, direction: 'descending' }],
    };
    if (cursor) body.start_cursor = cursor;
    const r = await call(env, '/data_sources/' + env.TASKS_DS + '/query', 'POST', body);
    for (const pg of r.results || []) { const ev = toEvent(pg); if (isOverdue(ev, today)) out.push(ev); }
    if (!r.has_more) break;
    cursor = r.next_cursor;
  }
  return out;
}
