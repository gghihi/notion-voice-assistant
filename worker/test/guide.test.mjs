import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTasks, taskProps } from '../src/guide.js';

test('AI 任務：階段、種類只接受現有選項', () => {
  const t = cleanTasks([{ title: '找場地', stage: '亂寫', kind: '超級', days: 999 }, { title: '' }, { title: '剪片', stage: '執行期', kind: '關鍵', days: 3 }]);
  assert.equal(t.length, 2);
  assert.deepEqual(t[0], { title: '找場地', stage: '執行期', kind: '工作', days: 60 });
  assert.equal(t[1].kind, '關鍵');
});

test('任務欄位：連到專案、日期區間', () => {
  const p = taskProps({ title: '剪片', stage: '準備期', kind: '關鍵', start: '2026-12-01', end: '2026-12-03' }, 'abc');
  assert.deepEqual(p['工作專案規劃 新版 1'], { relation: [{ id: 'abc' }] });
  assert.deepEqual(p['日期'], { date: { start: '2026-12-01', end: '2026-12-03' } });
  assert.equal(p['任務階段'].select.name, '準備期');
  const q = taskProps({ title: 'x', start: '2026-12-01', end: '2026-12-01' }, 'abc');
  assert.deepEqual(q['日期'], { date: { start: '2026-12-01' } });
});
