// 專案「引導者模式」：一步一步問目標、成果，AI 起草規劃與任務，最後一次存進 Notion
import { askGemini } from './ai.js';
import { taskDate } from './when.js';
import { call, listChildren, insertAfter, updateBlock, appendBlocks, paragraphs } from './notion.js';

const str = (v, n = 500) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const list = (v, n = 20, len = 300) => (Array.isArray(v) ? v.map((x) => str(x, len)).filter(Boolean).slice(0, n) : []);
const rt = (s) => (s ? [{ type: 'text', text: { content: String(s).slice(0, 2000) } }] : []);
const plain = (r) => (r || []).map((t) => t.plain_text || t.text?.content || '').join('');

export const PLAN_KEYS = {
  analysis: ['目前遇到的問題', '主要需求', '目標對象'],
  resources: ['人力', '經費', '設備', '其他'],
  risks: ['可能遇到的問題', '預計解決方式'],
};
export const STAGES = ['準備期', '執行期', '結案期'];
export const KINDS = ['關鍵', '工作'];

// ---------- AI ----------
const ctx = (p) => `專案名稱：「${str(p.title, 100)}」
${p.start ? `期間：${p.start} 到 ${p.end || '未定'}\n` : ''}${p.goals?.length ? `目標：\n${list(p.goals).map((g, i) => `${i + 1}. ${g}`).join('\n')}\n` : ''}${p.outcome ? `預期成果：${str(p.outcome, 2000)}\n` : ''}${p.idea ? `最初的想法：${str(p.idea, 2000)}\n` : ''}`;

/** 使用者說的目標 → 一條一條的目標 */
export async function aiGoals(env, p) {
  const r = await askGemini(env, `你是專案企劃助理。${ctx({ ...p, goals: [] })}
使用者說明專案目標（可能是語音轉文字，有口語、重複）：「${str(p.text, 2000)}」
請整理成 1～6 條清楚、可以判斷有沒有完成的目標，每條 30 字內，不要編造使用者沒說的事。
回傳 JSON：{"goals": ["目標", ...]}`, { maxTokens: 800 });
  return { goals: list(r?.goals, 8, 100) };
}

/** 使用者說的成果 → 整理好的文字 */
export async function aiOutcome(env, p) {
  const r = await askGemini(env, `你是專案企劃助理。${ctx(p)}
使用者說明專案完成後會產出什麼（可能是語音轉文字）：「${str(p.text, 2000)}」
請整理成通順的條列（每行一項，用「・」開頭），保留原意，不要編造。
回傳 JSON：{"outcome": "文字"}`, { maxTokens: 800 });
  return { outcome: str(r?.outcome, 2000) };
}

/** 依目標和成果起草：需求分析、執行策略、資源、風險 */
export async function aiPlan(env, p) {
  const keys = [...PLAN_KEYS.analysis, ...PLAN_KEYS.resources, ...PLAN_KEYS.risks];
  const r = await askGemini(env, `你是資深專案企劃。${ctx(p)}
請幫這個專案起草規劃，每格 60 字內、具體、用繁體中文；資訊不足的地方合理推測但要保守。
回傳 JSON：{${keys.map((k) => `"${k}": "文字"`).join(', ')}, "執行策略": ["步驟或方法", ...（3～6 項）]}`, { timeout: 20000, maxTokens: 1500 });
  const out = { strategy: list(r?.['執行策略'], 8, 200) };
  for (const k of keys) out[k] = str(r?.[k], 300);
  return out;
}

/** 列出完成專案需要的任務（含階段、是否關鍵） */
export async function aiTasks(env, p) {
  const r = await askGemini(env, `你是資深專案經理。${ctx(p)}${p.strategy?.length ? `執行策略：${list(p.strategy).join('；')}\n` : ''}
請列出完成這個專案、達成目標需要的任務（6～15 個），依執行順序排列。每個任務：
- "title"：要做的事，寫成日常口語、一看就懂的短句，12 字內（最多 15 字），動詞開頭。
  不要用書面語、抽象詞（例如「表達」「達成」「進行」「相關」「完善」），不要加修飾語或括號，一個任務只做一件事。
  好例子：「寫活動企劃」「訂場地」「發邀請給來賓」「拍宣傳照」；壞例子：「親手送出禮物表達感謝」「進行宣傳素材之拍攝與整理作業」
- "stage"：任務階段，只能是 ${JSON.stringify(STAGES)} 之一（準備期＝前置準備、執行期＝主要產出、結案期＝收尾檢討發布）
- "kind"：不做這個專案就沒辦法完成的填 "關鍵"，其餘填 "工作"
- "days"：大約需要幾天（整數）
回傳 JSON：{"tasks": [{"title": "", "stage": "", "kind": "", "days": 1}, ...]}`, { timeout: 20000, maxTokens: 2000 });
  return { tasks: cleanTasks(r?.tasks) };
}

export function cleanTasks(raw) {
  return (Array.isArray(raw) ? raw : []).slice(0, 30).map((t) => ({
    title: str(t?.title, 200),
    stage: STAGES.includes(t?.stage) ? t.stage : '執行期',
    kind: KINDS.includes(t?.kind) || t?.kind === '個人' ? t.kind : '工作',
    days: Math.min(60, Math.max(1, Math.round(Number(t?.days) || 1))),
  })).filter((t) => t.title);
}

// ---------- 存進 Notion ----------
const isHeading = (b) => /^heading_[123]$/.test(b?.type);
const headText = (b) => plain(b[b.type].rich_text).replace(/^[^\p{L}\p{N}]+/u, '').trim();

/** 範本是「大標題（可收合）> 小標題（可收合）> 內容」：找出名稱 → 區塊 */
async function findSections(env, pageId) {
  const map = {};
  const walk = async (blocks, depth) => {
    for (const b of blocks) {
      if (!isHeading(b)) continue;
      const name = headText(b);
      if (name && !map[name]) map[name] = b;
      if (b.has_children && depth < 1) await walk(await listChildren(env, b.id), depth + 1);
    }
  };
  await walk(await listChildren(env, pageId), 0);
  return map;
}
// 名稱可能有編號（「🎯 01｜專案簡介」），比對時用「包含」
const pickSec = (map, name) => map[name] || Object.entries(map).find(([k]) => k.includes(name))?.[1];

/** 「標籤：」開頭的項目 → 在後面補上內容 */
async function fillLabels(env, kids, values) {
  for (const b of kids) {
    if (!['bulleted_list_item', 'to_do', 'numbered_list_item', 'paragraph'].includes(b.type)) continue;
    const text = plain(b[b.type].rich_text);
    const label = text.replace(/[:：]\s*$/, '').trim();
    const v = values[label];
    if (!v || !/[:：]\s*$/.test(text)) continue;
    await updateBlock(env, b.id, { [b.type]: { rich_text: rt(text.replace(/\s*$/, '') + ' ' + v) } });
  }
}

async function addAfterLast(env, sec, blocks) {
  if (!blocks.length) return;
  await appendBlocks(env, sec.id, blocks);
}

/** 目標寫進「目標完成庫」（從專案的關聯欄位找到那個資料庫），每個目標一列 */
async function addGoals(env, pageId, goals) {
  if (!goals.length) return 0;
  const ds = await call(env, '/data_sources/' + env.NOTES_DS);
  const rels = Object.entries(ds.properties || {}).filter(([, p]) => p.type === 'relation');
  const rel = rels.find(([n]) => n === '目標完成庫') || rels.find(([n]) => /目標/.test(n));
  const goalDs = rel?.[1]?.relation?.data_source_id;
  if (!goalDs) throw new Error('專案庫裡找不到「目標完成庫」關聯欄位');
  let gds;
  try { gds = await call(env, '/data_sources/' + goalDs); }
  catch (e) { throw new Error(e.status === 404 ? 'APP 沒有「目標完成庫」的權限（請在 Notion 把整合加進這個資料庫）' : '讀不到目標完成庫（' + e.message + '）'); }
  const props = Object.entries(gds.properties || {});
  const titleName = props.find(([, p]) => p.type === 'title')?.[0];
  const norm = (x) => String(x || '').replace(/-/g, '').toLowerCase(); // 編號有沒有「-」都算同一個
  const backRel = props.find(([, p]) => p.type === 'relation' && norm(p.relation?.data_source_id) === norm(env.NOTES_DS))?.[0]
    || props.find(([n, p]) => p.type === 'relation' && /工作專案規劃/.test(n))?.[0];
  const check = props.find(([, p]) => p.type === 'checkbox')?.[0];
  if (!titleName) throw new Error('目標完成庫沒有標題欄位');
  let n = 0; const ids = [];
  for (const g of goals) {
    const properties = { [titleName]: { title: rt(g) } };
    if (backRel) properties[backRel] = { relation: [{ id: pageId }] };
    if (check) properties[check] = { checkbox: false };
    ids.push((await call(env, '/pages', 'POST', { parent: { type: 'data_source_id', data_source_id: goalDs }, properties })).id);
    n++;
  }
  // 專案這一邊也連上（兩邊的關聯如果不是同步的，才不會漏）
  if (ids.length) { try { await call(env, '/pages/' + pageId, 'PATCH', { properties: { [rel[0]]: { relation: ids.map((id) => ({ id })) } } }); } catch (e) { console.log('goal rel', e.message); } }
  return n;
}

/** 把引導模式填的內容放進剛建好的專案頁面 */
export async function fillGuide(env, pageId, g) {
  const done = [];
  const goals = list(g.goals, 10, 100);
  let goalError = null;
  try { if (await addGoals(env, pageId, goals)) done.push('目標'); } catch (e) { console.log('goals', e.message, e.code || ''); goalError = e.message; }
  const map = await findSections(env, pageId);
  const kidsOf = async (sec) => (sec ? listChildren(env, sec.id) : []);
  const plan = g.plan && typeof g.plan === 'object' ? g.plan : {};
  const val = (k) => str(plan[k], 300);
  try {
    const sec = pickSec(map, '核心目標');
    // 找不到目標資料庫時，退回寫成文字
    if (sec && goals.length && !done.includes('目標')) await addAfterLast(env, sec, goals.map((x) => ({ object: 'block', type: 'to_do', to_do: { rich_text: rt(x), checked: false } })));
    const out = pickSec(map, '預期成果');
    if (out && str(g.outcome)) await addAfterLast(env, out, paragraphs(str(g.outcome, 2000)).filter((b) => b.paragraph.rich_text.length));
    const fills = [['需求與問題分析', PLAN_KEYS.analysis], ['資源需求', PLAN_KEYS.resources], ['潛在問題與風險', PLAN_KEYS.risks]];
    for (const [name, keys] of fills) {
      const sec2 = pickSec(map, name);
      if (sec2) await fillLabels(env, await kidsOf(sec2), Object.fromEntries(keys.map((k) => [k, val(k)])));
    }
    const strat = pickSec(map, '執行策略');
    const steps = list(plan.strategy, 10, 200);
    if (strat && steps.length) {
      const kids = await kidsOf(strat);
      const empty = kids.filter((b) => b.type === 'numbered_list_item' && !plain(b.numbered_list_item.rich_text).trim());
      const nb = steps.map((s) => ({ object: 'block', type: 'numbered_list_item', numbered_list_item: { rich_text: rt(s) } }));
      if (empty.length) {
        await updateBlock(env, empty[0].id, { numbered_list_item: { rich_text: rt(steps[0]) } });
        if (nb.length > 1) await insertAfter(env, strat.id, empty[0].id, nb.slice(1));
      } else await addAfterLast(env, strat, nb);
    }
    done.push('規劃');
  } catch (e) { console.log('plan', e.message); }
  try {
    const files = pickSec(map, '專案檔案');
    const links = list(g.links, 10, 2000).filter((u) => /^https?:\/\/\S+$/.test(u)).map((url) => ({ object: 'block', type: 'bookmark', bookmark: { url } }));
    const imgs = (Array.isArray(g.images) ? g.images : []).filter((v) => /^[0-9a-f-]{32,36}$/i.test(v?.uploadId || '')).slice(0, 10)
      .map((v) => ({ object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id: v.uploadId } } }));
    if (links.length || imgs.length) {
      if (files) await addAfterLast(env, files, [...links, ...imgs]);
      else await appendBlocks(env, pageId, [...links, ...imgs]);
      done.push('檔案');
    }
  } catch (e) { console.log('files', e.message); }
  if (goalError) done.goalError = goalError;
  return done;
}

/** 任務：存進任務庫，連到這個專案 */
export function taskProps(t, projectId) {
  const props = {
    任務內容: { title: rt(str(t.title, 200)) },
    已完成: { checkbox: false },
    '工作專案規劃 新版 1': { relation: [{ id: projectId }] },
  };
  if (STAGES.includes(t.stage)) props['任務階段'] = { select: { name: t.stage } };
  if (KINDS.includes(t.kind) || t.kind === '個人') props['行動種類'] = { select: { name: t.kind } };
  const d = taskDate({ start: t.start, end: t.end || undefined }); // 「2026-12-09」或「2026-12-09T15:00」
  if (d) props['日期'] = { date: { start: d.start, ...(d.end ? { end: d.end } : {}) } };
  return props;
}
export async function createTasks(env, projectId, tasks) {
  const out = []; // 每個建好的任務：標題、網址、提醒時間
  for (const t of (Array.isArray(tasks) ? tasks : []).slice(0, 30)) {
    if (!str(t?.title)) continue;
    const page = await call(env, '/pages', 'POST', { parent: { type: 'data_source_id', data_source_id: env.TASKS_DS }, properties: taskProps(t, projectId) });
    const d = taskDate({ start: t.start });
    const remindAt = Number(t.remindAt);
    out.push({ title: str(t.title, 200), url: page.url, at: d?.at, allDay: d?.allDay, remindAt: d && Number.isFinite(remindAt) && remindAt > Date.now() - 60000 && remindAt < Date.now() + 5 * 365 * 86400000 ? remindAt : null });
  }
  return out;
}
