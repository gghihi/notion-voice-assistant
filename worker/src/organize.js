// 整理庫：追蹤存進知識庫、專案庫、任務庫的東西有沒有整理（7 天後從 APP 消失，Notion 保留）
// 每一筆有 kind：knowledge（知識）、project（專案）、task（任務）
import { KEEP_MS } from './board.js';
export const KINDS = ['knowledge', 'project', 'task'];
export const kindOfDb = (db) => ({ knowledge: 'knowledge', projects: 'project', tasks: 'task' })[db] || null;

// 狀態判斷：看知識庫的「Done」勾選框和「觀看性質」
/**
 * 還沒整理：還沒在 APP 寫過筆記（打開、看、範本預設的觀看性質都不算）
 * 整理中：在 APP 寫過筆記並存起來，或手動按了「整理中」（記在 meta.opened_at）
 * 已完成：Done 打勾或觀看性質是「完成」
 * meta.reset_at：手動改回「還沒整理」之後，之前的紀錄就不算
 */
export function statusOf(page, meta = {}, kind = 'knowledge') {
  const p = page?.properties || {};
  const after = (t) => t && t > (meta.reset_at || 0);
  const noted = after(meta.opened_at);
  if (kind === 'task') return p['已完成']?.checkbox === true || p.Done?.checkbox === true ? 'done' : noted ? 'doing' : 'todo'; // 任務：看「已完成」勾選框
  if (kind === 'project') return after(meta.done_at) ? 'done' : noted ? 'doing' : 'todo'; // 專案：沒有固定的完成欄位，完成與否記在 APP（meta.done_at）
  const watch = p['觀看性質']?.select?.name || '';
  if (p.Done?.checkbox === true || watch === '完成') return 'done';
  return noted ? 'doing' : 'todo';
}
export async function markDone(env, id, now = Date.now()) {
  await env.DB.prepare('INSERT INTO organize_meta (id, done_at) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET done_at = excluded.done_at').bind(Number(id) || 0, now).run();
}
export async function markOpened(env, id, now = Date.now()) {
  await env.DB.prepare('INSERT INTO organize_meta (id, opened_at) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET opened_at = excluded.opened_at').bind(Number(id) || 0, now).run();
}
export async function markReset(env, id, now = Date.now()) {
  await env.DB.prepare('INSERT INTO organize_meta (id, reset_at) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET reset_at = excluded.reset_at').bind(Number(id) || 0, now).run();
}
async function metaOf(env) {
  const { results } = await env.DB.prepare('SELECT id, opened_at, reset_at, done_at FROM organize_meta').all();
  return Object.fromEntries(results.map((r) => [r.id, r]));
}
// APP 按鈕 → 寫回 Notion 的值
export const STATUS_TO_NOTION = {
  todo: { 觀看性質: { select: { name: '想看' } }, Done: { checkbox: false } },
  doing: { 觀看性質: { select: { name: '正在看' } }, Done: { checkbox: false } },
  done: { 觀看性質: { select: { name: '完成' } }, Done: { checkbox: true } },
};
// 依種類決定要寫回 Notion 的欄位：任務只動「已完成」勾選框；專案不改 Notion（完成與否記在 APP）
export function patchFor(kind, status) {
  if (kind === 'task') return ['todo', 'doing', 'done'].includes(status) ? { 已完成: { checkbox: status === 'done' } } : null;
  if (kind === 'project') return ['todo', 'doing', 'done'].includes(status) ? {} : null;
  return STATUS_TO_NOTION[status] || null;
}

export async function addOrganize(env, { title, url, kind }, now = Date.now()) {
  await env.DB.prepare('INSERT INTO organize (title, url, saved_at, kind) VALUES (?, ?, ?, ?)').bind(String(title || '（無標題）').slice(0, 200), url || null, now, KINDS.includes(kind) ? kind : 'knowledge').run();
}
/** kind 不給就是全部；舊資料沒有 kind 的視為知識 */
export async function listOrganize(env, kind, now = Date.now()) {
  await env.DB.prepare('DELETE FROM organize WHERE saved_at < ?').bind(now - KEEP_MS).run();
  const base = 'SELECT id, title, url, saved_at AS savedAt, kind FROM organize';
  const { results } = KINDS.includes(kind)
    ? await env.DB.prepare(base + ' WHERE kind = ? ORDER BY saved_at DESC LIMIT 200').bind(kind).all()
    : await env.DB.prepare(base + ' ORDER BY saved_at DESC LIMIT 200').all();
  return results;
}
export async function getOrganize(env, id) {
  const { results } = await env.DB.prepare('SELECT id, title, url, kind FROM organize WHERE id = ?').bind(Number(id) || 0).all();
  return results[0] || null;
}
export async function removeOrganize(env, id) {
  await env.DB.prepare('DELETE FROM organize WHERE id = ?').bind(Number(id) || 0).run();
  await env.DB.prepare('DELETE FROM organize_meta WHERE id = ?').bind(Number(id) || 0).run();
}

// 下一個台灣時間的提醒時刻（預設晚上 10 點，可在設定裡改）
export function nextTenPm(now = Date.now(), h = 22, m = 0) {
  const TZ = 8 * 3600000;
  const t = new Date(now + TZ);
  let at = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), h, m) - TZ;
  if (at <= now) at += 86400000;
  return at;
}

// 晚上 10 點的提醒文字；全部整理完就回傳 null（不提醒）
// 只有知識時維持原本的說法；有專案或任務時，併成一則「知識 3、專案 1、任務 2」
const KIND_NAME = { knowledge: '知識', project: '專案', task: '任務' };
export function digestMessage(items) {
  const open = items.filter((i) => i.status === 'todo' || i.status === 'doing');
  if (!open.length) return null;
  const todo = items.filter((i) => i.status === 'todo');
  const doing = items.filter((i) => i.status === 'doing');
  const names = open.slice(0, 3).map((i) => '「' + i.title.slice(0, 18) + '」').join('、') + (open.length > 3 ? '…' : '');
  if (open.every((i) => (i.kind || 'knowledge') === 'knowledge')) {
    const parts = [todo.length && `${todo.length} 則還沒整理`, doing.length && `${doing.length} 則整理中`].filter(Boolean).join('、');
    return { title: '🗂️ 今天的知識整理了嗎？', body: `${parts}：${names}`, url: '', tag: 'organize-digest' };
  }
  const by = KINDS.map((k) => [k, open.filter((i) => (i.kind || 'knowledge') === k).length]).filter(([, n]) => n).map(([k, n]) => `${KIND_NAME[k]} ${n}`).join('、');
  return { title: '🗂️ 今天的整理做了嗎？', body: `${by} 還沒整理完：${names}`, url: '', tag: 'organize-digest' };
}

// 讀 Notion 取得每一筆的整理狀態；在 Notion 已刪除的順便從整理庫拿掉
// 專案多帶「專案狀態」和底下任務完成進度，任務多帶日期（light＝每晚提醒只要狀態，不查進度）
import { getPage, pageIdFromUrl, projectProgress } from './notion.js';
export async function withStatus(env, items, { light = false } = {}) {
  const meta = await metaOf(env);
  const out = await Promise.all(items.slice(0, 60).map(async (it) => {
    const kind = it.kind || 'knowledge';
    const pid = pageIdFromUrl(it.url);
    if (!pid) return { ...it, kind, status: 'todo' };
    try {
      const pg = await getPage(env, pid);
      if (pg.in_trash || pg.archived) { await removeOrganize(env, it.id); return null; }
      const row = { ...it, kind, status: statusOf(pg, meta[it.id] || {}, kind) };
      if (kind === 'project') {
        row.stage = pg.properties?.['專案狀態']?.select?.name || '';
        if (!light) row.progress = await projectProgress(env, pid).catch(() => null);
      } else if (kind === 'task') {
        const d = pg.properties?.['日期']?.date;
        if (d?.start) { row.date = d.start; if (d.end) row.dateEnd = d.end; }
      }
      return row;
    } catch (e) {
      if (e.status === 404) { await removeOrganize(env, it.id); return null; }
      return { ...it, kind, status: 'unknown' };
    }
  }));
  return out.filter(Boolean);
}
