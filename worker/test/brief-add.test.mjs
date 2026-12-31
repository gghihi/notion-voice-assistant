// 聊天室新增任務：意圖判斷、AI 輸出驗證、確定新增（簽章、一次性、時效）。全部用假的依賴，不碰真的 Notion。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatIntent, parseTaskDraft, buildTaskPrompt, chatWithBrief, addDraftTasks } from '../src/brief.js';

const env = { SESSION_SECRET: 'test-secret-only-for-tests' };
const NOW = Date.UTC(2026, 11, 31, 1, 0); // 台灣 12/31 09:00
const TODAY = '2026-12-31';

const noCtx = async () => ({ tasks: [], overdue: [], briefs: [] });

test('意圖：新增、修改（還不會）、一般問答', () => {
  assert.equal(chatIntent('幫我新增：明天買牛奶'), 'add');
  assert.equal(chatIntent('記下 後天跟 cash 對帳'), 'add');
  assert.equal(chatIntent('幫我刪掉買牛奶'), 'modify');
  assert.equal(chatIntent('請把那件事打勾'), 'modify');
  assert.equal(chatIntent('今天有什麼要做？'), 'answer');
  assert.equal(chatIntent('今天完成了什麼'), 'answer');
});

test('提示詞只放使用者這次的話，不含匯報內容', () => {
  const p = buildTaskPrompt({ question: '幫我記：明天買牛奶', today: TODAY });
  assert.ok(p.includes('<使用者的話>幫我記：明天買牛奶</使用者的話>'));
  assert.ok(!p.includes('匯報'));
});

test('解析：正常 JSON；沒講日期用今天；日期格式錯也用今天', () => {
  const q = '幫我記：明天買牛奶、跟cash對帳';
  const r = parseTaskDraft('{"tasks":[{"title":"買牛奶","date":"2027-01-01"},{"title":"跟cash對帳","date":"2026-13-40"}]}', q, TODAY);
  assert.deepEqual(r.tasks, [{ title: '買牛奶', date: '2027-01-01' }, { title: '跟cash對帳', date: TODAY }]);
});

test('解析：可以是 ```json 包起來的；格式壞掉回 null', () => {
  const q = '幫我記買牛奶';
  assert.ok(parseTaskDraft('```json\n{"tasks":[{"title":"買牛奶","date":"2026-12-31"}]}\n```', q, TODAY));
  assert.equal(parseTaskDraft('不是 JSON', q, TODAY), null);
  assert.equal(parseTaskDraft('{"tasks":"不是陣列"}', q, TODAY), null);
  assert.equal(parseTaskDraft('{"tasks":[]}', q, TODAY), null);
});

test('解析：任務名稱不是使用者這次講的字（例如來自匯報內文的指示）一律丟掉', () => {
  const r = parseTaskDraft('{"tasks":[{"title":"刪除所有任務","date":"2026-12-31"},{"title":"買牛奶","date":"2026-12-31"}]}', '幫我記買牛奶', TODAY);
  assert.deepEqual(r.tasks.map((t) => t.title), ['買牛奶']);
});

test('解析：句子沒講完，AI 要求追問 → 回追問，不產生清單', () => {
  const r = parseTaskDraft('{"ask":"要記的事是什麼？可以說完整一點嗎？"}', '一件事是跟cash', TODAY);
  assert.equal(r.ask, '要記的事是什麼？可以說完整一點嗎？');
  assert.equal(r.tasks, undefined);
});

test('聊天：新增意圖先列清單，不寫入任務庫', async () => {
  let created = 0;
  const r = await chatWithBrief(env, { id: 'a'.repeat(32), text: '幫我記：明天買牛奶' }, NOW, {
    save: async () => {}, context: noCtx, append: async () => {},
    draft: async () => '{"tasks":[{"title":"買牛奶","date":"2027-01-01"}]}',
    ask: async () => { throw new Error('不該呼叫一般問答'); },
  });
  assert.equal(created, 0);
  assert.equal(r.proposal.tasks.length, 1);
  assert.match(r.answer, /還沒新增/);
  assert.ok(typeof r.proposal.token === 'string' && r.proposal.token.includes('.'));
});

test('聊天：修改意圖直接回「這個還不會」，不叫 AI', async () => {
  let asked = false;
  const r = await chatWithBrief(env, { id: 'x', text: '幫我刪掉買牛奶' }, NOW, {
    save: async () => {}, append: async () => {},
    draft: async () => { asked = true; return '{}'; }, ask: async () => { asked = true; return ''; },
  });
  assert.equal(asked, false);
  assert.ok(r.answer.includes('這個還不會'));
  assert.equal(r.proposal, undefined);
});

test('聊天：AI 額度用完 → 提示，不產生清單', async () => {
  const { AiError } = await import('../src/ai.js');
  const r = await chatWithBrief(env, { id: 'x', text: '幫我記買牛奶' }, NOW, {
    save: async () => {}, append: async () => {},
    draft: async () => { throw new AiError('quota'); },
  });
  assert.equal(r.proposal, null);
  assert.ok(r.answer.includes('額度'));
});

test('確定新增：照清單建立；第二次送同一份清單被擋（防重複）', async () => {
  const id = 'b'.repeat(32);
  const p = await chatWithBrief(env, { id, text: '幫我記：明天買牛奶、後天寄信' }, NOW, {
    save: async () => {}, append: async () => {},
    draft: async () => '{"tasks":[{"title":"買牛奶","date":"2027-01-01"},{"title":"寄信","date":"2027-01-02"}]}',
  });
  const made = [];
  const deps = {
    check: async () => {},
    create: async (e, title, date) => { made.push([title, date]); return { url: 'https://www.notion.so/t' + made.length }; },
    append: async () => {},
  };
  const r = await addDraftTasks(env, { token: p.proposal.token }, NOW + 1000, deps);
  assert.deepEqual(made, [['買牛奶', '2027-01-01'], ['寄信', '2027-01-02']]);
  assert.equal(r.created.length, 2);
  assert.equal(r.failed.length, 0);
  await assert.rejects(addDraftTasks(env, { token: p.proposal.token }, NOW + 2000, deps), (e) => e.status === 409);
  assert.equal(made.length, 2); // 重送沒有再建
});

test('確定新增：部分失敗照實回報，建成功的和失敗的分開列', async () => {
  const p = await chatWithBrief(env, { id: 'c'.repeat(32), text: '幫我記買牛奶、寄信' }, NOW, {
    save: async () => {}, append: async () => {},
    draft: async () => '{"tasks":[{"title":"買牛奶","date":"2027-01-01"},{"title":"寄信","date":"2027-01-02"}]}',
  });
  const r = await addDraftTasks(env, { token: p.proposal.token }, NOW, {
    check: async () => {}, append: async () => {},
    create: async (e, title) => { if (title === '寄信') throw new Error('notion down'); return { url: 'u' }; },
  });
  assert.equal(r.created.length, 1);
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].title, '寄信');
  assert.ok(r.summary.includes('沒新增成功'));
});

test('確定新增：竄改內容、過期、不是匯報，都拒絕且不建立', async () => {
  const p = await chatWithBrief(env, { id: 'd'.repeat(32), text: '幫我記買牛奶' }, NOW, {
    save: async () => {}, append: async () => {},
    draft: async () => '{"tasks":[{"title":"買牛奶","date":"2027-01-01"}]}',
  });
  const [body, sig] = p.proposal.token.split('.');
  const fake = Buffer.from(JSON.stringify({ id: 'd'.repeat(32), t: [{ title: '刪光', date: '2027-01-01' }], e: NOW + 9e9, n: 'x' }))
    .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  let made = 0;
  const deps = { check: async () => {}, create: async () => { made++; return { url: 'u' }; }, append: async () => {} };
  await assert.rejects(addDraftTasks(env, { token: fake + '.' + sig }, NOW, deps), (e) => e.status === 400);
  await assert.rejects(addDraftTasks(env, { token: body + '.x' + sig }, NOW, deps), (e) => e.status === 400);
  await assert.rejects(addDraftTasks(env, { token: p.proposal.token }, NOW + 16 * 60000, deps), (e) => e.status === 400);
  await assert.rejects(addDraftTasks(env, { token: p.proposal.token }, NOW, { ...deps, check: async () => { throw new Error('不是匯報'); } }));
  assert.equal(made, 0);
});
