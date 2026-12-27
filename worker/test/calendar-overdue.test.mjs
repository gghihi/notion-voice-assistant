import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOverdue } from '../src/calendar.js';

const ev = (start, end, done = false) => ({ id: 'x', title: '測試', start, end, allDay: !start.includes('T'), done });

test('早於今天、未完成：算舊任務（整天與有時間都算）', () => {
  assert.equal(isOverdue(ev('2026-11-30', null), '2026-12-27'), true);     // 上個月的整天任務
  assert.equal(isOverdue(ev('2026-12-26T09:00', null), '2026-12-27'), true);
});
test('今天或以後的，不算舊任務', () => {
  assert.equal(isOverdue(ev('2026-12-27', null), '2026-12-27'), false);
  assert.equal(isOverdue(ev('2026-12-27T09:00', null), '2026-12-27'), false);
  assert.equal(isOverdue(ev('2026-12-28', null), '2026-12-27'), false);
});
test('跨到今天的長任務，不算舊任務（它本來就在今天清單）', () => {
  assert.equal(isOverdue(ev('2026-12-20', '2026-12-27'), '2026-12-27'), false);
  assert.equal(isOverdue(ev('2026-12-20', '2026-12-26'), '2026-12-27'), true);  // 已經整段結束
});
test('已完成的不算；空值和格式錯的日期不算', () => {
  assert.equal(isOverdue(ev('2026-12-01', null, true), '2026-12-27'), false);
  assert.equal(isOverdue(null, '2026-12-27'), false);
  assert.equal(isOverdue(ev('2026-12-01', null), 'bad'), false);
});
