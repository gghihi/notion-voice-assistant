import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusOf, nextTenPm, digestMessage } from '../src/organize.js';

test('整理狀態判斷：沒寫筆記就是還沒整理', () => {
  const pg = (watch, done) => ({ last_edited_time: '2030-01-01T00:00:00Z', properties: { 觀看性質: { select: watch ? { name: watch } : null }, Done: { checkbox: !!done } } });
  assert.equal(statusOf(pg('正在看')), 'todo'); // 範本預設正在看、Notion 有修改都不算
  assert.equal(statusOf(pg('想看'), { opened_at: 100 }), 'doing'); // 寫過筆記
  assert.equal(statusOf(pg('想看'), { opened_at: 100, reset_at: 200 }), 'todo'); // 手動改回
  assert.equal(statusOf(pg('完成')), 'done');
  assert.equal(statusOf(pg('想看', true)), 'done');
});
test('下一個台灣晚上 10 點', () => {
  const tw = (y, m, d, h, mi) => Date.UTC(y, m, d, h, mi) - 8 * 3600000;
  assert.equal(nextTenPm(tw(2026, 10, 28, 13, 0)), tw(2026, 10, 28, 22, 0));
  assert.equal(nextTenPm(tw(2026, 10, 28, 22, 0)), tw(2026, 10, 29, 22, 0));
  assert.equal(nextTenPm(tw(2026, 10, 28, 23, 30)), tw(2026, 10, 29, 22, 0));
});
test('全部整理完就不提醒', () => {
  assert.equal(digestMessage([{ title: 'a', status: 'done' }]), null);
  assert.equal(digestMessage([]), null);
  const m = digestMessage([{ title: 'AI 資安', status: 'todo' }, { title: '剪輯', status: 'doing' }, { title: 'x', status: 'done' }]);
  assert.match(m.body, /1 則還沒整理、1 則整理中/);
  assert.match(m.body, /AI 資安/);
});

import { outlineOf, sectionEnd } from '../src/notion.js';
test('範本格式：找段落標題與段落結尾', () => {
  const rt = (t) => [{ plain_text: t }];
  const blocks = [
    { id: 'h1', type: 'heading_2', heading_2: { rich_text: rt('重點整理') } },
    { id: 'p1', type: 'paragraph', paragraph: { rich_text: [] } },
    { id: 'p2', type: 'bulleted_list_item', bulleted_list_item: { rich_text: [] } },
    { id: 'h2', type: 'heading_2', heading_2: { rich_text: rt('心得'), is_toggleable: true } },
    { id: 't1', type: 'toggle', toggle: { rich_text: rt('延伸閱讀') } },
    { id: 'h3', type: 'heading_3', heading_3: { rich_text: [] } },
  ];
  assert.deepEqual(outlineOf(blocks).map((o) => [o.text, o.toggle]), [['重點整理', false], ['心得', true], ['延伸閱讀', true]]);
  assert.equal(sectionEnd(blocks, 'h1'), 'p2');
  assert.equal(sectionEnd(blocks, 'nope'), null);
});

import { sectionAnchor, itemBlocks } from '../src/notion.js';
test('按鈕上方的位置與結構化筆記', () => {
  const blocks = [
    { id: 'h', type: 'heading_1', heading_1: { rich_text: [{ plain_text: '課程大綱' }] } },
    { id: 'p', type: 'paragraph', paragraph: { rich_text: [] } },
    { id: 'btn', type: 'unsupported' },
    { id: 'h2', type: 'heading_1', heading_1: { rich_text: [{ plain_text: '重點回顧' }] } },
    { id: 'btn2', type: 'unsupported' },
  ];
  assert.equal(sectionAnchor(blocks, 'h'), 'p');
  assert.equal(sectionAnchor(blocks, 'h2'), 'h2');
  const b = itemBlocks([{ kind: 'point', title: 'AI 操作桌面', subs: [{ title: '工具', text: 'Claude' }, { title: '', text: '' }] }, { kind: 'qa', q: '', a: '答案' }, { kind: 'x' }]);
  assert.equal(b.length, 2);
  assert.equal(b[0].heading_2.is_toggleable, true);
  assert.equal(b[0].heading_2.children.length, 1);
  assert.equal(b[0].heading_2.children[0].heading_3.children[0].paragraph.rich_text[0].text.content, 'Claude');
  assert.equal(b[1].toggle.rich_text[0].text.content, '?');
});

test('程式筆記：小重點裡的程式碼框', () => {
  const b = itemBlocks([{ kind: 'point', title: '提示詞', subs: [{ title: '角色設定', code: '<role>助理</role>' }, { title: 'x', code: 'print(1)', lang: 'evil' }] }]);
  const kids = b[0].heading_2.children;
  assert.equal(kids[0].heading_3.children[0].code.language, 'xml');
  assert.equal(kids[0].heading_3.children[0].code.rich_text[0].text.content, '<role>助理</role>');
  assert.equal(kids[1].heading_3.children[0].code.language, 'xml');
});

test('網址書籤', () => {
  const b = itemBlocks([{ kind: 'point', title: 'p', subs: [{ title: '註冊', links: ['https://claude.ai/new', 'javascript:alert(1)', ''] }] }, { kind: 'qa', q: '哪裡下載？', links: ['https://claude.ai/download'] }]);
  const sub = b[0].heading_2.children[0].heading_3.children;
  assert.deepEqual(sub.map((x) => x.type), ['bookmark']);
  assert.equal(sub[0].bookmark.url, 'https://claude.ai/new');
  assert.equal(b[1].toggle.children[0].bookmark.url, 'https://claude.ai/download');
});

test('筆記圖片：只接受上傳編號，附說明', () => {
  const b = itemBlocks([{ kind: 'qa', q: '這是什麼畫面？', images: [{ uploadId: '12345678-1234-1234-1234-123456789abc', caption: '重點畫面', link: 'https://youtu.be/abcdefghijk?t=908' }, { uploadId: 'bad' }] }]);
  const img = b[0].toggle.children.filter((x) => x.type === 'image');
  assert.equal(img.length, 1);
  assert.equal(img[0].image.file_upload.id, '12345678-1234-1234-1234-123456789abc');
  assert.equal(img[0].image.caption[0].text.content, '▶ 15:08');
  assert.equal(img[0].image.caption[0].text.link.url, 'https://youtu.be/abcdefghijk?t=908');
  assert.equal(img[0].image.caption[1].text.content, '　重點畫面');
});

test('書筆記：重點裡的總結框', () => {
  const b = itemBlocks([{ kind: 'point', title: '第一章', summary: '習慣是複利', subs: [{ title: '1%', text: '每天進步一點' }] }]);
  const kids = b[0].heading_2.children;
  assert.equal(kids[0].type, 'callout');
  assert.equal(kids[0].callout.rich_text[0].text.content, '總結：習慣是複利');
  assert.equal(kids[0].callout.icon.emoji, '☀️');
  assert.equal(kids[1].type, 'heading_3');
});

// ---- 專案、任務的整理庫 ----
import { patchFor, kindOfDb, addOrganize, listOrganize } from '../src/organize.js';

test('任務的整理狀態：看「已完成」勾選框；專案看 APP 記的完成時間', () => {
  const task = (done) => ({ properties: { 已完成: { checkbox: !!done } } });
  assert.equal(statusOf(task(false), {}, 'task'), 'todo');
  assert.equal(statusOf(task(false), { opened_at: 100 }, 'task'), 'doing');
  assert.equal(statusOf(task(true), {}, 'task'), 'done');
  assert.equal(statusOf(task(true), { opened_at: 100, reset_at: 200 }, 'task'), 'done'); // 勾了就是完成，不管 reset
  const proj = { properties: {} };
  assert.equal(statusOf(proj, {}, 'project'), 'todo');
  assert.equal(statusOf(proj, { opened_at: 100 }, 'project'), 'doing');
  assert.equal(statusOf(proj, { done_at: 300 }, 'project'), 'done');
  assert.equal(statusOf(proj, { done_at: 300, reset_at: 400 }, 'project'), 'todo'); // 之後改回去
  assert.equal(statusOf(proj, { done_at: 300, reset_at: 400, opened_at: 401 }, 'project'), 'doing');
});

test('改狀態寫回 Notion：任務只動已完成、專案不動 Notion、知識照舊', () => {
  assert.deepEqual(patchFor('task', 'done'), { 已完成: { checkbox: true } });
  assert.deepEqual(patchFor('task', 'doing'), { 已完成: { checkbox: false } });
  assert.deepEqual(patchFor('project', 'done'), {});
  assert.equal(patchFor('task', 'bad'), null);
  assert.deepEqual(patchFor('knowledge', 'done'), STATUS_TO_NOTION_FOR_TEST.done);
  assert.equal(kindOfDb('projects'), 'project');
  assert.equal(kindOfDb('tasks'), 'task');
  assert.equal(kindOfDb('knowledge'), 'knowledge');
  assert.equal(kindOfDb('x'), null);
});
import { STATUS_TO_NOTION as STATUS_TO_NOTION_FOR_TEST } from '../src/organize.js';

test('每晚提醒：只有知識維持原樣；有專案或任務就合併成一則', () => {
  const only = digestMessage([{ title: 'a', status: 'todo', kind: 'knowledge' }]);
  assert.match(only.title, /知識整理/);
  const mixed = digestMessage([
    { title: '影片', status: 'todo', kind: 'knowledge' }, { title: '寫企劃', status: 'doing', kind: 'project' },
    { title: '訂場地', status: 'todo', kind: 'task' }, { title: '買菜', status: 'todo', kind: 'task' }, { title: '完成的', status: 'done', kind: 'task' },
  ]);
  assert.equal(mixed.tag, 'organize-digest');
  assert.match(mixed.body, /知識 1、專案 1、任務 2/);
  assert.equal(digestMessage([{ title: 'x', status: 'done', kind: 'project' }]), null);
});

test('整理庫：依種類列出，沒標種類的舊資料算知識', async () => {
  let sqlite; try { sqlite = await import('node:sqlite'); } catch { return; } // 這個 Node 沒有內建 sqlite 就略過
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec("CREATE TABLE organize (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, url TEXT, saved_at INTEGER NOT NULL)");
  db.exec("INSERT INTO organize (title, url, saved_at) VALUES ('舊資料', 'u0', " + Date.now() + ")");
  // Store 啟動時補欄位的寫法
  db.exec("ALTER TABLE organize ADD COLUMN kind TEXT NOT NULL DEFAULT 'knowledge'");
  assert.throws(() => db.exec("ALTER TABLE organize ADD COLUMN kind TEXT NOT NULL DEFAULT 'knowledge'"), /duplicate column/i); // 第二次會報這個錯，Store 會略過
  const env = { DB: { prepare(q) { let a = []; const st = { bind: (...x) => { a = x; return st; }, all: async () => ({ results: db.prepare(q).all(...a) }), run: async () => { db.prepare(q).run(...a); } }; return st; } } };
  await addOrganize(env, { title: '專案 A', url: 'u1', kind: 'project' });
  await addOrganize(env, { title: '任務 B', url: 'u2', kind: 'task' });
  await addOrganize(env, { title: '亂填', url: 'u3', kind: 'bogus' });
  assert.deepEqual((await listOrganize(env, 'knowledge')).map((x) => x.title).sort(), ['亂填', '舊資料']);
  assert.deepEqual((await listOrganize(env, 'project')).map((x) => x.title), ['專案 A']);
  assert.deepEqual((await listOrganize(env, 'task')).map((x) => x.title), ['任務 B']);
  assert.equal((await listOrganize(env)).length, 4);
});
