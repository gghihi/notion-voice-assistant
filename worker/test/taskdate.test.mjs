import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskDate } from '../src/handler.js';
import { whenText } from '../src/reminders.js';
import { jobErrorText } from '../src/jobs.js';

const y = new Date().getFullYear() + 1;
test('任務日期：整天＋結束日期', () => {
  const d = taskDate({ start: `${y}-12-09`, end: `${y}-12-16` });
  assert.equal(d.start, `${y}-12-09`); assert.equal(d.end, `${y}-12-16`); assert.equal(d.allDay, true);
  assert.equal(d.at, Date.UTC(y, 11, 9, 1, 0)); // 台灣早上 9 點
});
test('任務日期：含時間', () => {
  const d = taskDate({ start: `${y}-12-09T15:30`, end: `${y}-12-09T17:00` });
  assert.equal(d.start, `${y}-12-09T15:30:00+08:00`); assert.equal(d.end, `${y}-12-09T17:00:00+08:00`);
});
test('任務日期：結束比開始早、格式混用、亂寫 → 不收結束／回 null', () => {
  assert.equal(taskDate({ start: `${y}-12-09`, end: `${y}-12-01` }).end, undefined);
  assert.equal(taskDate({ start: `${y}-12-09`, end: `${y}-12-10T10:00` }).end, undefined);
  assert.equal(taskDate({ start: 'tomorrow' }), null);
  assert.equal(taskDate(null), null);
});
test('提醒文字：整天顯示日期、有時間顯示幾點', () => {
  const now = Date.UTC(2026, 11, 12, 2); // 台灣 12/12 10:00
  assert.equal(whenText(Date.UTC(2026, 11, 11, 16), now), '今天 的任務');
  assert.equal(whenText(Date.UTC(2026, 11, 12, 16), now), '12/13 的任務');
  assert.equal(whenText(Date.UTC(2026, 11, 12, 7), now), '15:00 的行程');
});
test('背景工作錯誤訊息', () => {
  assert.equal(jobErrorText({ plain: true, message: 'x' }), 'x');
  assert.equal(jobErrorText({ kind: 'timeout', detail: 'timeout' }, 'transcript'), '影片太長，AI 來不及聽完，可以等一下再試');
  assert.match(jobErrorText(new Error('boom')), /再試/);
});
