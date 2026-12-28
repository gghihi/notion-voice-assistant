import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBriefs, BRIEF_PUSH, SEEN_MAX } from '../src/brief.js';

const DS = '441d6ce9-957f-8127-bebf-000b687cd6b6';
const pg = (id, ds = DS, extra = {}) => ({ id, object: 'page', parent: { data_source_id: ds }, ...extra });

test('第一次查：只記下現有的，不通知（上線當下的舊匯報不補通知）', () => {
  const r = freshBriefs([pg('a'), pg('b')], null, DS);
  assert.equal(r.baseline, true);
  assert.deepEqual(r.fresh, []);
  assert.deepEqual(r.seen, ['a', 'b']);
});

test('有新的：回傳由舊到新，並更新 seen（新的在前）', () => {
  // Notion 回傳是新到舊：c 最新、b 次新
  const r = freshBriefs([pg('c'), pg('b'), pg('a')], ['a'], DS);
  assert.equal(r.baseline, false);
  assert.deepEqual(r.fresh.map((x) => x.id), ['b', 'c']);
  assert.deepEqual(r.seen, ['c', 'b', 'a']);
});

test('同一則不重複通知：已經在 seen 裡的不再回傳', () => {
  const first = freshBriefs([pg('x')], ['w'], DS);
  assert.deepEqual(first.fresh.map((x) => x.id), ['x']);
  const second = freshBriefs([pg('x')], first.seen, DS);
  assert.deepEqual(second.fresh, []);
});

test('不是秘書匯報資料庫的、或在垃圾桶的頁面不通知', () => {
  const r = freshBriefs([pg('ok'), pg('other', 'someone-else'), pg('trash', DS, { in_trash: true })], ['z'], DS);
  assert.deepEqual(r.fresh.map((x) => x.id), ['ok']);
});

test('seen 最多記 SEEN_MAX 個，舊的被丟掉', () => {
  const old = Array.from({ length: SEEN_MAX }, (_, i) => 'old' + i);
  const r = freshBriefs([pg('new')], old, DS);
  assert.equal(r.seen.length, SEEN_MAX);
  assert.equal(r.seen[0], 'new');
});

test('推播內容只有籠統字句', () => {
  assert.equal(typeof BRIEF_PUSH.title, 'string');
  assert.ok(BRIEF_PUSH.body.length < 30);
});
