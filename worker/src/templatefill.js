// 專案庫／任務庫：依「範本裡有哪些格子」產生填寫欄位，建好頁面後再把內容填進對應位置
import { listChildren, insertAfter, appendBlocks, deleteBlock, paragraphs } from './notion.js';

const plain = (rt) => (rt || []).map((t) => t.plain_text || t.text?.content || '').join('');
const rt = (s) => (s ? [{ type: 'text', text: { content: String(s).slice(0, 2000) } }] : []);
const isHeading = (b) => /^heading_[123]$/.test(b.type);

/**
 * 把頁面（或範本）第一層區塊分成段落，每段裡找出可以填的「格子」：
 * text（一般段落）、todo（待辦清單）、code、bookmark、image、video
 */
export function slotsOf(blocks) {
  const sections = [];
  let cur = null;
  const push = (slot) => {
    const last = cur.slots[cur.slots.length - 1];
    if (last && last.kind === slot.kind && (slot.kind === 'text' || slot.kind === 'todo')) { last.ids.push(...slot.ids); if (slot.items) last.items.push(...slot.items); if (slot.text !== undefined) last.text += (last.text && slot.text ? '\n' : '') + slot.text; }
    else cur.slots.push(slot);
  };
  for (const b of blocks) {
    if (isHeading(b)) {
      const text = plain(b[b.type].rich_text).trim();
      cur = { id: b.id, heading: text, toggle: !!b[b.type].is_toggleable, slots: [] };
      if (text) sections.push(cur);
      continue;
    }
    if (!cur) continue;
    if (b.type === 'paragraph' && !b.has_children) push({ kind: 'text', ids: [b.id], text: plain(b.paragraph.rich_text) });
    else if (b.type === 'to_do') push({ kind: 'todo', ids: [b.id], items: [{ text: plain(b.to_do.rich_text), checked: !!b.to_do.checked }] });
    else if (b.type === 'code') push({ kind: 'code', ids: [b.id], text: plain(b.code.rich_text), lang: b.code.language });
    else if (b.type === 'bookmark') push({ kind: 'bookmark', ids: [b.id], url: b.bookmark?.url || '' });
    else if (b.type === 'image') push({ kind: 'image', ids: [b.id] });
    else if (b.type === 'video' || b.type === 'embed') push({ kind: 'video', ids: [b.id], url: b[b.type]?.external?.url || b[b.type]?.url || '' });
  }
  for (const s of sections) if (!s.slots.length) s.slots.push({ kind: 'text', ids: [], text: '' }); // 只有標題的段落給一個打字框
  return sections;
}

/** 給 APP 看的格式（不含區塊編號） */
export function publicOutline(sections) {
  return sections.map((s) => ({ heading: s.heading, slots: s.slots.map(({ ids, ...rest }) => rest) }));
}

const todoBlocks = (items) => (Array.isArray(items) ? items : []).filter((i) => i && String(i.text || '').trim()).slice(0, 50)
  .map((i) => ({ object: 'block', type: 'to_do', to_do: { rich_text: rt(String(i.text).trim()), checked: !!i.checked } }));

/** 一個格子要放進 Notion 的新區塊；null＝不動 */
function blocksFor(slot, value) {
  if (value == null) return null;
  if (slot.kind === 'text') return typeof value === 'string' ? paragraphs(value).filter((p) => p.paragraph.rich_text.length) : null;
  if (slot.kind === 'todo') return todoBlocks(value);
  if (slot.kind === 'code') return typeof value === 'string' ? [{ object: 'block', type: 'code', code: { language: slot.lang || 'plain text', rich_text: rt(value) } }] : null;
  if (slot.kind === 'bookmark') return typeof value === 'string' && /^https?:\/\/\S+$/.test(value.trim()) ? [{ object: 'block', type: 'bookmark', bookmark: { url: value.trim() } }] : null;
  if (slot.kind === 'video') return typeof value === 'string' && /^https:\/\/\S+$/.test(value.trim()) ? [{ object: 'block', type: 'video', video: { type: 'external', external: { url: value.trim() } } }] : null;
  if (slot.kind === 'image') return Array.isArray(value) ? value.filter((v) => /^[0-9a-f-]{32,36}$/i.test(v?.uploadId || '')).slice(0, 10)
    .map((v) => ({ object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id: v.uploadId }, caption: rt(v.caption) } })) : null;
  return null;
}

/**
 * 用範本建好頁面後，把 APP 填的內容放進去。
 * content：[{ heading, slots: [值, 值…] }]（照範本格子的順序）
 * 做法：找到同名段落的同一個格子 → 刪掉那個格子原本的區塊（空白段落、範本預設清單…）→ 在原位置放新的
 */
export async function fillTemplate(env, pageId, content) {
  if (!Array.isArray(content) || !content.length) return;
  for (const c of content.slice(0, 30)) {
    const blocks = await listChildren(env, pageId); // 每段重新讀一次位置
    const sec = slotsOf(blocks).find((s) => s.heading === c?.heading);
    if (!sec || sec.toggle || !Array.isArray(c.slots)) continue;
    // 從後面的格子往前處理，前面格子的位置才不會跑掉
    for (let i = Math.min(sec.slots.length, c.slots.length) - 1; i >= 0; i--) {
      const slot = sec.slots[i];
      const nb = blocksFor(slot, c.slots[i]);
      if (!nb) continue;
      // 新區塊放在：這個格子第一個區塊的前一個；格子是空的就放在段落最後
      const idx = slot.ids.length ? blocks.findIndex((b) => b.id === slot.ids[0]) : -1;
      let prev = idx > 0 ? blocks[idx - 1].id : null;
      if (!slot.ids.length) {
        const hi = blocks.findIndex((b) => b.id === sec.id); let j = hi;
        while (j + 1 < blocks.length && !isHeading(blocks[j + 1])) j++;
        prev = blocks[j].id;
      }
      for (const id of slot.ids) await deleteBlock(env, id);
      if (nb.length) await insertAfter(env, pageId, prev || sec.id, nb);
    }
  }
}
