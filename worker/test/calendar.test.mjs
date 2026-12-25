import { test } from 'node:test';
import assert from 'node:assert/strict';
import { twLocal, toEvent, overlaps } from '../src/calendar.js';

const page = (date, extra = {}) => ({ id: 'x', url: 'https://www.notion.so/x', properties: { 任務內容: { title: [{ plain_text: '測試' }] }, 日期: { date }, 已完成: { checkbox: false }, ...extra } });

test('整天日期原樣保留', () => { assert.equal(twLocal('2026-12-25'), '2026-12-25'); });
test('有時間的日期換成台灣時間', () => {
  assert.equal(twLocal('2026-12-25T13:00:00.000+08:00'), '2026-12-25T13:00');
  assert.equal(twLocal('2026-12-24T22:30:00Z'), '2026-12-25T06:30'); // UTC 晚上算台灣隔天
});
test('toEvent：整天、時間、範圍', () => {
  const a = toEvent(page({ start: '2026-12-22', end: '2026-12-25' }));
  assert.equal(a.allDay, true); assert.equal(a.end, '2026-12-25'); assert.equal(a.title, '測試');
  const b = toEvent(page({ start: '2026-12-25T13:00:00.000+08:00', end: null }));
  assert.equal(b.allDay, false); assert.equal(b.start, '2026-12-25T13:00');
});
test('沒有日期的任務不進日曆', () => { assert.equal(toEvent(page(null)), null); });
test('overlaps：跨日任務只要碰到範圍就算', () => {
  const ev = toEvent(page({ start: '2026-12-22', end: '2026-12-25' }));
  assert.equal(overlaps(ev, '2026-12-01', '2026-12-31'), true);
  assert.equal(overlaps(ev, '2026-12-25', '2027-01-05'), true);
  assert.equal(overlaps(ev, '2026-12-26', '2027-01-05'), false);
});

import { isTaskPage, setTaskDone } from '../src/calendar.js';
test('isTaskPage：只認任務庫的頁面（編號有無連字號都行）', () => {
  assert.equal(isTaskPage({ parent: { data_source_id: 'aaaabbbb-cccc-dddd-eeee-ffff00001111' } }, 'aaaabbbbccccddddeeeeffff00001111'), true);
  assert.equal(isTaskPage({ parent: { data_source_id: 'other' } }, 'aaaa'), false);
  assert.equal(isTaskPage({ parent: { data_source_id: 'aaaa' }, in_trash: true }, 'aaaa'), false);
  assert.equal(isTaskPage({}, 'aaaa'), false);
});
test('setTaskDone：資料不對、任務庫沒設定都拒絕，不會呼叫 Notion', async () => {
  await assert.rejects(() => setTaskDone({}, 'a'.repeat(32), true), /任務庫/);
  await assert.rejects(() => setTaskDone({ TASKS_DS: 'x' }, 'bad id', true), /資料不完整/);
  await assert.rejects(() => setTaskDone({ TASKS_DS: 'x' }, 'a'.repeat(32), 'yes'), /資料不完整/);
});
test('setTaskDone：只把「已完成」這個欄位送給 Notion，頁面不在任務庫就拒絕', async () => {
  const calls = []; const real = globalThis.fetch;
  const id = 'a'.repeat(32);
  const mk = (ds) => async (u, o) => { calls.push([o?.method || 'GET', String(u), o?.body]); return new Response(JSON.stringify(o?.method === 'PATCH' ? {} : { id, parent: { data_source_id: ds } }), { status: 200 }); };
  const env = { TASKS_DS: 'T'.repeat(32), NOTION_TOKEN: 'x' };
  try {
    globalThis.fetch = mk('Z'.repeat(32));
    await assert.rejects(() => setTaskDone(env, id, true), /不是任務庫/);
    assert.equal(calls.some((c) => c[0] === 'PATCH'), false);
    calls.length = 0; globalThis.fetch = mk('T'.repeat(32));
    assert.deepEqual(await setTaskDone(env, id, false), { id, done: false });
    const patch = calls.find((c) => c[0] === 'PATCH');
    assert.deepEqual(JSON.parse(patch[2]), { properties: { 已完成: { checkbox: false } } });
  } finally { globalThis.fetch = real; }
});