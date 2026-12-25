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
