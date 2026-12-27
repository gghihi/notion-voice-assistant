// 秘書匯報（聊天室）：讀「秘書匯報」資料庫（BRIEF_DS），標已讀，存我的回覆。
// 只動「已讀」和「我的回覆」兩個欄位；寫入前一律確認頁面真的在秘書匯報資料庫裡。
import { call, getPage, updatePageProps } from './notion.js';

const REPLY_MAX = 1000;     // 一次回覆最多字數
const SEG_MAX = 2000;       // Notion 單段 rich_text 上限
const REPLY_TOTAL_MAX = 20000; // 「我的回覆」累積上限（超過就只保留最新的部分）

const norm = (s) => String(s || '').replace(/-/g, '').toLowerCase();

// 這一頁真的是秘書匯報資料庫的頁面嗎（只准改這個資料庫的頁面）
export function isBriefPage(page, ds) {
  const pid = page?.parent?.data_source_id;
  return !!ds && !!pid && norm(pid) === norm(ds) && page.in_trash !== true && page.archived !== true;
}

// 把 rich_text 陣列轉成「純文字＋Markdown 連結」：有超連結的段落變成 [文字](網址)
export function richToText(rich) {
  return (rich || []).map((seg) => {
    const t = seg.plain_text ?? seg.text?.content ?? '';
    const href = seg.href || seg.text?.link?.url;
    return href && /^https:\/\//.test(href) ? `[${t}](${href})` : t;
  }).join('');
}

// 把長文字切成 Notion 可接受的多段（每段 2000 字以內）
export function splitRich(text) {
  const out = [];
  const chars = [...String(text)]; // 以字元切，不切壞中文或 emoji
  for (let i = 0; i < chars.length; i += SEG_MAX) out.push({ type: 'text', text: { content: chars.slice(i, i + SEG_MAX).join('') } });
  return out;
}

// 解析匯報內文。格式（每行一則，前面的標記決定用途）：
//   【問候】一段話
//   【主題】[主題名稱](https://…)       ← 大項；之後的【結論】【建議】屬於這個主題
//   【結論】…／【建議】…
//   【另加】[任務一](https://…)、[任務二](https://…)
//   沒有標記的行併到上一行（長段落可以換行寫）
const LABEL = /^【(問候|主題|結論|建議|另加)】(.*)$/;
const LINK = /\[([^\]]+)\]\(([^\s)]+)\)/g; // 任何連結都先認出來，只有 https 才留網址

function linksOf(s) {
  const out = [];
  for (const m of s.matchAll(LINK)) out.push({ title: m[1], url: /^https:\/\//.test(m[2]) ? m[2] : '' });
  return out;
}

export function parseBrief(text) {
  const res = { greeting: '', topics: [], extra: [] };
  let cur = null;
  let append = null; // 沒有標記的續行要接到的地方（問候、結論或建議）
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(LABEL);
    if (!m) { if (append) append(line); continue; }
    const [, kind, body] = m;
    if (kind === '問候') {
      res.greeting = body.trim();
      append = (s) => { res.greeting += '\n' + s; };
    } else if (kind === '主題') {
      const link = linksOf(body)[0];
      cur = { title: link ? link.title : body.replace(LINK, '$1').trim(), url: link ? link.url : '', points: [] };
      res.topics.push(cur);
      append = null;
    } else if (kind === '另加') {
      res.extra.push(...linksOf(body));
      append = null;
    } else {
      // 結論／建議：掛在目前的主題底下；前面沒有主題就開一個沒有標題的區塊（不丟掉）
      const pt = { label: kind, text: body.trim() };
      if (!cur) { cur = { title: '', url: '', points: [] }; res.topics.push(cur); }
      cur.points.push(pt);
      append = (s) => { pt.text += '\n' + s; };
    }
  }
  return res;
}

// 把頁面轉成前端要的資料（不含 Notion 內部欄位）
export function briefOf(page) {
  const p = page.properties || {};
  const text = richToText(p.內容?.rich_text);
  return {
    id: page.id,
    url: page.url,
    title: (p.標題?.title || []).map((t) => t.plain_text).join('') || '秘書匯報',
    date: p.日期?.date?.start || '',
    read: p.已讀?.checkbox === true,
    reply: richToText(p.我的回覆?.rich_text),
    body: parseBrief(text),
  };
}

// 台灣時間 HH:MM（回覆附加時間用）
function twStamp(now = Date.now()) {
  const d = new Date(now + 8 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// 要附加的回覆文字：加時間、換行；超過上限就保留最新的部分
export function appendReply(oldPlain, text, now = Date.now()) {
  const add = `${twStamp(now)}\n${text}`;
  const joined = oldPlain ? `${oldPlain}\n\n${add}` : add;
  return [...joined].length > REPLY_TOTAL_MAX ? [...joined].slice(-REPLY_TOTAL_MAX).join('') : joined;
}

function needBrief(env) {
  if (!env.BRIEF_DS) { const e = new Error('秘書匯報還沒設定（缺 BRIEF_DS）'); e.status = 503; throw e; }
  return env.BRIEF_DS;
}

/** 列出最近的匯報（新到舊），附未讀數 */
export async function listBriefs(env) {
  const ds = needBrief(env);
  const r = await call(env, '/data_sources/' + ds + '/query', 'POST', {
    page_size: 20,
    sorts: [{ property: '日期', direction: 'descending' }],
  });
  const items = (r.results || []).filter((pg) => !pg.in_trash && !pg.archived).map(briefOf);
  return { items, unread: items.filter((x) => !x.read).length };
}

async function ownBrief(env, id) {
  const ds = needBrief(env);
  if (typeof id !== 'string' || !/^[0-9a-f-]{32,36}$/i.test(id)) throw bad('資料不完整');
  const page = await getPage(env, id);
  if (!isBriefPage(page, ds)) { const e = new Error('這不是秘書匯報裡的紀錄'); e.status = 404; throw e; }
  return page;
}

function bad(msg) { const e = new Error(msg); e.status = 400; return e; }

/** 標為已讀（只動「已讀」） */
export async function markRead(env, id) {
  await ownBrief(env, id);
  await updatePageProps(env, id, { 已讀: { checkbox: true } });
  return { id, read: true };
}

/** 存回覆：附加在「我的回覆」後面，不覆蓋既有內容 */
export async function saveReply(env, id, text) {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t) throw bad('回覆不能是空的');
  if ([...t].length > REPLY_MAX) throw bad(`回覆最多 ${REPLY_MAX} 字`);
  const page = await ownBrief(env, id);
  const old = richToText(page.properties?.我的回覆?.rich_text);
  const next = appendReply(old, t);
  await updatePageProps(env, id, { 我的回覆: { rich_text: splitRich(next) } });
  return { id, saved: true };
}
