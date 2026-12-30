import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  morningBody, eveningBody, greetingFor, cleanAi, plainText, morningTitle, eveningTitle, mdOf, twParts, addDaysYmd,
  morningTick, eveningTick, MORNING_FROM, MORNING_UNTIL, EVENING_FROM, EVENING_UNTIL, TOPIC_MAX,
  listTodayReports, reportOf, reportTitle, splitReports,
} from '../src/morning.js';
import { parseBrief, splitRich } from '../src/brief.js';

// 直接從前端 docs/brief.js 抓出兩條正則（分組小標、結論框），確認後端格式在前端不會被誤切
const FRONT = readFileSync(new URL('../../docs/brief.js', import.meta.url), 'utf8');
// 把 /…/ 形式的正則字面量拆成主體和旗標，再用 RegExp 建立（不執行任何程式碼）
const literal = (re) => {
  const m = FRONT.match(re);
  assert.ok(m, '找不到前端正則');
  const lit = m[1];
  const end = lit.lastIndexOf('/');
  return new RegExp(lit.slice(1, end), lit.slice(end + 1));
};
const GROUP_RE = literal(/var m = s\.match\((\/.+?\/)\);/);       // 「領域：」分組
const GREET_RE = literal(/String\(text\)\.match\((\/.+?\/)\)/);   // 「結論：」問候框
// 前端把條目切成 [小標, 內文]；切得出小標就表示被誤切了
const groupOf = (s) => { const m = String(s).match(GROUP_RE); return m ? m[1].trim() : ''; };

// 台灣時間 2026-12-30 HH:MM 對應的毫秒數
const tw = (hhmm, ymd = '2026-12-30') => Date.parse(ymd + 'T' + hhmm + ':00+08:00');
const env = { BRIEF_DS: 'brief-ds', TASKS_DS: 'tasks-ds' };
const fakeStore = () => {
  const s = { m: null, e: null, sets: [] };
  s.morningDone = async () => s.m;
  s.setMorningDone = async (d) => { s.m = d; s.sets.push(['m', d]); };
  s.eveningDone = async () => s.e;
  s.setEveningDone = async (d) => { s.e = d; s.sets.push(['e', d]); };
  return s;
};
const ev = (title, start, extra = {}) => ({
  id: title, title, url: 'https://www.notion.so/' + encodeURIComponent(title), start, end: null,
  allDay: !start.includes('T'), done: false, ...extra,
});
const contentOf = (page) => page.properties.內容.rich_text.map((s) => s.text.content).join('');

test('日期與標題：月日不補零；早報、晚報標題', () => {
  assert.equal(mdOf('2026-01-05'), '1/5');
  assert.equal(morningTitle('2026-12-30'), '12/30 早報');
  assert.equal(eveningTitle('2026-12-30'), '12/30 晚間匯報');
  assert.equal(addDaysYmd('2026-12-31', 1), '2027-01-01');
});

test('台灣時間：UTC 換日正確', () => {
  assert.deepEqual(twParts(Date.parse('2026-12-29T16:30:00Z')), { ymd: '2026-12-30', min: 30 });
});

test('前端正則抓得到（確認讀的是真的 docs/brief.js）', () => {
  assert.equal(groupOf('看電影（09:00）'), '');
  assert.equal(groupOf('領域：看電影'), '領域');
});

test('早報問候由程式組，講出事情名稱', () => {
  assert.equal(greetingFor([ev('看電影', '2026-12-30'), ev('還書', '2026-12-30'), ev('填表單', '2026-12-30')], [ev('舊', '2026-12-20'), ev('舊2', '2026-12-21')]),
    '早安！今天有看電影、還書和填表單，另外還有 2 件前幾天留下來的事。');
  assert.equal(greetingFor([ev('A', '2026-12-30')], []), '早安！今天有A。');
  assert.equal(greetingFor([ev('A', '2026-12-30'), ev('B', '2026-12-30'), ev('C', '2026-12-30'), ev('D', '2026-12-30')], []),
    '早安！今天有A、B、C等 4 件。');
  assert.equal(greetingFor([], [ev('舊', '2026-12-20')]), '早安！今天沒有排定的任務，前幾天還留了 1 件。');
  assert.equal(greetingFor([], []), '早安！今天沒有排定的任務，前幾天也沒有留下的事。');
});

test('名稱裡的冒號、方括號會被換掉，不會被當成分組', () => {
  assert.equal(plainText('會議：A [重要]'), '會議 A 重要');
  const line = eveningBody({ undoneToday: [ev('會議：A', '2026-12-30T10:00')] }).split('\n').find((l) => l.includes('會議'));
  assert.equal(groupOf(line.replace('【結論】', '')), '');
});

test('早報格式：能被秘書匯報解析器讀回，主題連結正確', () => {
  const body = morningBody({
    greeting: '早安！今天有寄報價單，另外還有 1 件前幾天留下來的事。',
    todayTasks: [ev('寄報價單', '2026-12-30T14:30')],
    overdue: [ev('交稿', '2026-12-25')],
    advice: ['下午前寄出，順便確認金額。'],
  });
  const p = parseBrief(body);
  assert.match(p.greeting, /今天有寄報價單/);
  assert.equal(p.topics.length, 2);
  assert.equal(p.topics[0].title, '寄報價單');
  assert.match(p.topics[0].url, /^https:\/\//);
  assert.deepEqual(p.topics[0].points.map((x) => x.label), ['結論', '建議']);
  assert.equal(p.topics[0].points[0].text, '今天 14:30 要做');
  assert.equal(p.topics[1].points[0].text, '原定 12/25，還沒做');
});

test('早報：沒有任務也要寫「沒有」；最多 4 個主題，其餘放【另加】', () => {
  assert.match(morningBody({ greeting: 'g' }), /【主題】📌 今天要做\n【結論】今天沒有要做的任務/);
  const tasks = Array.from({ length: 6 }, (_, i) => ev('任務' + i, '2026-12-30'));
  const p = parseBrief(morningBody({ greeting: 'g', todayTasks: tasks.slice(0, 3), overdue: tasks.slice(3) }));
  assert.equal(p.topics.length, TOPIC_MAX);
  assert.equal(p.extra.length, 2);
  assert.equal(p.extra[0].title, '任務4');
});

test('早報：任務名稱的方括號、圓括號不會弄壞連結；無 https 網址只放名稱', () => {
  const p = parseBrief(morningBody({ greeting: 'g', todayTasks: [ev('看[重點](很多)', '2026-12-30')] }));
  assert.equal(p.topics[0].title, '看 重點 很多');
  const q = parseBrief(morningBody({ greeting: 'g', todayTasks: [ev('無網址', '2026-12-30', { url: '' })] }));
  assert.equal(q.topics[0].url, '');
});

test('AI 建議：合格就用；有換行、【】、方括號的留空；冒號會被換掉', () => {
  assert.deepEqual(cleanAi({ advice: ['先做 A。'] }, 2).advice, ['先做 A。']);
  assert.deepEqual(cleanAi({ advice: ['第一行\n第二行', '含【】', '好：這樣'] }, 3).advice, ['', '', '好 這樣']);
  assert.deepEqual(cleanAi(null, 2).advice, []);
  assert.deepEqual(cleanAi({ advice: ['a', 'b', 'c'] }, 2).advice, ['a', 'b']);
});

test('早報 tick：8:00 前不查、不寫；12:00 後不補發', async () => {
  let touched = false;
  const r = await morningTick(env, fakeStore(), tw('07:58'), {
    listCalendar: async () => { touched = true; return []; },
    listOverdue: async () => [],
    call: async () => { touched = true; return { results: [] }; },
    createPage: async () => { touched = true; },
  });
  assert.equal(r, 'outside');
  assert.equal(touched, false);
  assert.equal(MORNING_FROM, 480);
  assert.equal(MORNING_UNTIL, 720);
  assert.equal(await morningTick(env, fakeStore(), tw('12:00'), {}), 'outside');
});

test('早報 tick：今天已記錄就不再做事', async () => {
  const store = fakeStore();
  store.m = '2026-12-30';
  assert.equal(await morningTick(env, store, tw('08:02'), {
    listCalendar: async () => { throw new Error('不該呼叫'); },
  }), 'done');
});

test('早報 tick：正常建立；AI 的建議被採用；欄位正確；只寫一次', async () => {
  const store = fakeStore();
  const created = [];
  const r = await morningTick(env, store, tw('08:02'), {
    listCalendar: async () => [ev('今天的事', '2026-12-30T09:00'), ev('已完成', '2026-12-30', { done: true })],
    listOverdue: async () => [ev('舊的', '2026-12-20')],
    call: async (_e, path, method, body) => {
      assert.equal(path, '/data_sources/brief-ds/query');
      assert.deepEqual(body.filter.and[0].title, { equals: '12/30 早報' });
      return { results: [] };
    },
    createPage: async (_e, body) => { created.push(body); },
    askGemini: async () => ({ advice: ['先做完這件。', '排進明天。'] }),
  });
  assert.equal(r, 'created');
  const p = created[0];
  assert.deepEqual(p.parent, { type: 'data_source_id', data_source_id: 'brief-ds' });
  assert.equal(p.properties.標題.title[0].text.content, '12/30 早報');
  assert.deepEqual(p.properties.日期, { date: { start: '2026-12-30' } });
  assert.deepEqual(p.properties.已讀, { checkbox: false });
  assert.equal(p.properties.我的回覆, undefined);
  const text = contentOf(p);
  assert.match(text, /早安！今天有今天的事，另外還有 1 件前幾天留下來的事。/);
  assert.match(text, /【主題】\[今天的事\]/);
  assert.match(text, /今天 09:00 要做/);
  assert.match(text, /【建議】先做完這件。/);
  assert.doesNotMatch(text, /已完成/);
  assert.deepEqual(store.sets, [['m', '2026-12-30']]);
});

test('早報 tick：AI 失敗也照樣發出（建議用固定文字，問候照樣由程式組）', async () => {
  const store = fakeStore();
  let created = null;
  assert.equal(await morningTick(env, store, tw('09:00'), {
    listCalendar: async () => [ev('A', '2026-12-30')],
    listOverdue: async () => [],
    call: async () => ({ results: [] }),
    createPage: async (_e, body) => { created = body; },
    askGemini: async () => { throw new Error('ai_fail'); },
  }), 'created');
  assert.match(contentOf(created), /早安！今天有A。/);
  assert.match(contentOf(created), /【建議】今天先把這件做完。/);
});

test('早報 tick：任務查詢失敗 → 丟錯、不寫假早報、不記今天已發', async () => {
  const store = fakeStore();
  let wrote = false;
  await assert.rejects(morningTick(env, store, tw('08:04'), {
    call: async () => ({ results: [] }),
    listCalendar: async () => { throw new Error('notion_500'); },
    createPage: async () => { wrote = true; },
  }), /notion_500/);
  assert.equal(wrote, false);
  assert.equal(store.m, null);
});

test('早報 tick：Notion 已有同標題 → 不重建，記下已發；建立失敗會重試', async () => {
  const store = fakeStore();
  assert.equal(await morningTick(env, store, tw('08:10'), {
    call: async () => ({ results: [{ id: 'old' }] }),
    createPage: async () => { throw new Error('不該建立'); },
  }), 'exists');
  assert.equal(store.m, '2026-12-30');

  const s2 = fakeStore();
  const deps = { listCalendar: async () => [], listOverdue: async () => [], call: async () => ({ results: [] }) };
  await assert.rejects(morningTick(env, s2, tw('08:06'), { ...deps, createPage: async () => { throw new Error('notion_502'); } }), /notion_502/);
  assert.equal(s2.m, null);
  assert.equal(await morningTick(env, s2, tw('08:08'), { ...deps, createPage: async () => ({}) }), 'created');
});

test('晚報問候：以「結論：」開頭，前端的結論框正則抓得到', () => {
  const body = eveningBody({ totalToday: 2, doneToday: [ev('完成的', '2026-12-30')], undoneToday: [ev('沒做的', '2026-12-30T16:00')] });
  const greeting = parseBrief(body).greeting;
  assert.equal(greeting, '結論：今天做完 1 件，還有 1 件沒做，明天有 0 件。');
  assert.ok(GREET_RE.test(greeting));
});

test('晚報內文：今天做完、還沒做完（含過期）、明天先做；條目不含連結，時間接在名稱後面', () => {
  const body = eveningBody({
    totalToday: 2,
    doneToday: [ev('完成的', '2026-12-30')],
    undoneToday: [ev('看電影', '2026-12-30T09:00')],
    overdue: [ev('研究 AR', '2026-12-26')],
    tomorrow: [ev('還書', '2026-12-31T10:00'), ev('填表單', '2026-12-31')],
  });
  const p = parseBrief(body);
  assert.deepEqual(p.topics.map((t) => t.title), ['✅ 今天做完', '⏳ 還沒做完', '📌 明天先做']);
  assert.deepEqual(p.topics[0].points.map((x) => x.text), ['完成的']);
  assert.deepEqual(p.topics[1].points.map((x) => x.text), ['看電影（09:00）', '研究 AR（12/26）']);
  assert.deepEqual(p.topics[2].points.map((x) => x.text), ['還書（10:00）（另有 1 件）']);
  assert.doesNotMatch(body, /\]\(/);
  assert.doesNotMatch(body, /【建議】|要你決定/);
});

test('晚報：前端分組正則不會把任何條目誤切（時間、冒號、長名稱都不會）', () => {
  const body = eveningBody({
    totalToday: 3,
    doneToday: [ev('會議：A', '2026-12-30T08:00')],
    undoneToday: [ev('領域很長的名字測試：x', '2026-12-30T16:00'), ev('看電影', '2026-12-30T09:00')],
    overdue: [ev('研究 AR', '2026-12-26')],
    tomorrow: [ev('明天的事', '2026-12-31T10:00')],
  });
  const p = parseBrief(body);
  for (const t of p.topics) for (const pt of t.points) {
    assert.equal(groupOf(pt.text), '', `被誤切：${pt.text}`);
  }
});

test('晚報：今天沒有任務 → 寫「今天沒有排定的任務」，不寫成都做完了', () => {
  const p = parseBrief(eveningBody({ totalToday: 0, tomorrow: [] }));
  assert.deepEqual(p.topics[0].points.map((x) => x.text), ['今天沒有排定的任務']);
  assert.deepEqual(p.topics[1].points.map((x) => x.text), ['今天沒有排定的任務']);
  assert.deepEqual(p.topics[2].points.map((x) => x.text), ['明天沒有排定的任務']);
});

test('晚報：今天有任務且全做完 → 寫「都做完了」；只有過期時只列過期', () => {
  const done = parseBrief(eveningBody({ totalToday: 1, doneToday: [ev('A', '2026-12-30')] }));
  assert.deepEqual(done.topics[1].points.map((x) => x.text), ['今天的任務都做完了']);
  const onlyOld = parseBrief(eveningBody({ totalToday: 0, overdue: [ev('舊', '2026-12-20')] }));
  assert.deepEqual(onlyOld.topics[1].points.map((x) => x.text), ['舊（12/20）']);
});

test('晚報 tick：時段 21:00～23:59；20:59 不產生；不跨日', async () => {
  assert.equal(EVENING_FROM, 21 * 60);
  assert.equal(EVENING_UNTIL, 24 * 60);
  assert.equal(await eveningTick(env, fakeStore(), tw('20:59'), {}), 'outside');
  assert.equal(await eveningTick(env, fakeStore(), tw('00:10', '2026-12-31'), {}), 'outside');
});

test('晚報 tick：21:00 建立；查今天、過期、明天；標題與欄位正確', async () => {
  const store = fakeStore();
  const queried = [];
  let created = null;
  const r = await eveningTick(env, store, tw('21:00'), {
    listCalendar: async (_e, from, to) => {
      queried.push([from, to]);
      return from === '2026-12-31' ? [ev('明天', '2026-12-31')] : [ev('今天', '2026-12-30', { done: true })];
    },
    listOverdue: async (_e, today) => { queried.push(['overdue', today]); return [ev('舊', '2026-12-26')]; },
    call: async () => ({ results: [] }),
    createPage: async (_e, body) => { created = body; },
  });
  assert.equal(r, 'created');
  assert.deepEqual(queried, [['2026-12-30', '2026-12-30'], ['overdue', '2026-12-30'], ['2026-12-31', '2026-12-31']]);
  assert.equal(created.properties.標題.title[0].text.content, '12/30 晚間匯報');
  assert.match(contentOf(created), /今天做完 1 件，還有 1 件沒做，明天有 1 件/);
  assert.match(contentOf(created), /舊（12\/26）/);
  assert.deepEqual(store.sets, [['e', '2026-12-30']]);
});

test('晚報 tick：查詢失敗就丟錯、不寫、不記；今天已有同標題就不建', async () => {
  const store = fakeStore();
  let wrote = false;
  await assert.rejects(eveningTick(env, store, tw('21:05'), {
    call: async () => ({ results: [] }),
    listCalendar: async () => { throw new Error('notion_500'); },
    listOverdue: async () => [],
    createPage: async () => { wrote = true; },
  }), /notion_500/);
  assert.equal(wrote, false);
  assert.equal(store.e, null);
  assert.equal(await eveningTick(env, store, tw('21:10'), {
    call: async () => ({ results: [{ id: 'x' }] }),
    listCalendar: async () => [],
    listOverdue: async () => [],
    createPage: async () => { throw new Error('不該建立'); },
  }), 'exists');
  assert.equal(store.e, '2026-12-30');
});

test('早報與晚報互不影響（各自記錄）', async () => {
  const store = fakeStore();
  store.m = '2026-12-30';
  assert.equal(await morningTick(env, store, tw('09:00'), {}), 'done');
  assert.equal(await eveningTick(env, store, tw('21:30'), {
    listCalendar: async () => [], listOverdue: async () => [], call: async () => ({ results: [] }), createPage: async () => ({}),
  }), 'created');
});

test('沒設定秘書匯報或任務庫：略過', async () => {
  assert.equal(await morningTick({ TASKS_DS: 'x' }, fakeStore(), tw('08:00'), {}), 'skip');
  assert.equal(await eveningTick({ BRIEF_DS: 'x' }, fakeStore(), tw('21:00'), {}), 'skip');
});

test('長內容切段：每段最多 2000 字，不切壞中文', () => {
  const segs = splitRich('字'.repeat(4500));
  assert.equal(segs.length, 3);
  assert.ok(segs.every((s) => [...s.text.content].length <= 2000));
});

// ---- 回報中心（晚報讀回報庫） ----
// 晚報用的回報（已經整理成 reportOf 的形狀）
const rp = (title, status, type = '成果', domain = '記帳管家') => ({ ymd: '2026-12-30', title, status, type, domain });
// Notion 回報頁（照回報庫的欄位形狀）；2026-12-30 10:00 台灣時間
const notionPage = (title, status, type, domain, created = '2026-12-30T02:00:00.000Z') => ({
  created_time: created,
  properties: {
    回報標題: { title: [{ plain_text: title }] },
    狀態: { status: { name: status } },
    類型: { select: { name: type } },
    回報者: { select: { name: domain } },
  },
});

test('回報中心：有回報 → 完成的列今天做完（領域：事情）；未完成列還沒做完（卡在：狀態）；做完的資料整理不列', async () => {
  const reports = [
    rp('寫完晚報改版', '完成', '成果', 'Notion秘書'),
    rp('整理舊資料', '完成', '資料整理', '設計師'),
    rp('等決定事項', '等你回答', '待你決定', '主管'),
    rp('進行中的事', '進行中', '進度', '記帳管家'),
  ];
  let created = null;
  const r = await eveningTick(env, fakeStore(), tw('21:00'), {
    listCalendar: async () => [], listOverdue: async () => [], call: async () => ({ results: [] }),
    listReports: async () => reports,
    createPage: async (_e, body) => { created = body; },
  });
  assert.equal(r, 'created');
  const body = contentOf(created);
  assert.match(body, /今天做完 1 件，還有 2 件沒做/);
  assert.match(body, /【結論】Notion秘書：寫完晚報改版\n/);
  assert.match(body, /【結論】主管：等決定事項（卡在：等你回答）/);
  assert.match(body, /【結論】記帳管家：進行中的事（卡在：進行中）/);
  assert.doesNotMatch(body, /整理舊資料/);
  assert.doesNotMatch(body, /讀不到/);
  assert.deepEqual(parseBrief(body).topics.map((t) => t.title), ['✅ 今天做完', '⏳ 還沒做完', '📌 明天先做']);
  // 領域小標只能是「領域：」這種短名稱（前端 brief.js 的分組規則）
  assert.equal(groupOf('Notion秘書：寫完晚報改版'), 'Notion秘書');
  assert.equal(groupOf('主管：等決定事項（卡在：等你回答）'), '主管');
});

test('回報中心：沒有回報（讀取成功） → 照舊的任務寫法，不寫讀不到', () => {
  const body = eveningBody({ totalToday: 0, reports: { ok: true, done: [], undone: [] } });
  assert.match(body, /【結論】今天沒有排定的任務/);
  assert.doesNotMatch(body, /讀不到/);
});

test('回報中心：讀取失敗 → 晚報照發，內文明講「回報中心讀不到」；log 只有錯誤代碼，沒有標題', async (t) => {
  const logs = [];
  t.mock.method(console, 'log', (...a) => { logs.push(a.join(' ')); });
  const store = fakeStore();
  let created = null;
  const r = await eveningTick(env, store, tw('21:00'), {
    listCalendar: async () => [ev('看電影', '2026-12-30T09:00', { done: true })], listOverdue: async () => [], call: async () => ({ results: [] }),
    listReports: async () => { throw Object.assign(new Error('notion_403'), { status: 403, code: 'restricted_resource' }); },
    createPage: async (_e, body) => { created = body; },
  });
  assert.equal(r, 'created');
  assert.equal(store.e, '2026-12-30');
  const body = contentOf(created);
  assert.match(body, /回報中心讀不到，今天的成果沒有列入/);
  assert.match(body, /【結論】看電影（09:00）/);
  assert.ok(logs.some((l) => l === 'evening reports fail 403 restricted_resource'), logs.join('|'));
  assert.ok(logs.every((l) => !/看電影|寫完/.test(l)));
});

test('回報中心：REPORT_DS 沒設定（真正的讀取路徑）→ 也算讀不到，晚報照發', async (t) => {
  t.mock.method(console, 'log', () => {});
  let created = null;
  const r = await eveningTick({ BRIEF_DS: 'brief-ds', TASKS_DS: 'tasks-ds' }, fakeStore(), tw('21:00'), {
    listCalendar: async () => [], listOverdue: async () => [],
    call: async () => ({ results: [] }),
    createPage: async (_e, body) => { created = body; },
  });
  assert.equal(r, 'created');
  assert.match(contentOf(created), /回報中心讀不到/);
});

test('回報中心：讀取 Notion 時只查「今天（台灣時間）建立」的回報，回應看不懂就丟錯', async () => {
  let sent = null;
  const api = async (_e, path, method, body) => { sent = { path, method, body }; return { results: [notionPage('A', '完成', '成果', 'Notion秘書'), notionPage('昨天的', '完成', '成果', '主管', '2026-12-29T10:00:00.000Z')] }; };
  const list = await listTodayReports({ REPORT_DS: 'rep-ds' }, api, '2026-12-30');
  assert.equal(sent.path, '/data_sources/rep-ds/query');
  assert.equal(sent.method, 'POST');
  const f = JSON.stringify(sent.body.filter);
  assert.match(f, /2026-12-30T00:00:00\+08:00/);
  assert.match(f, /2026-12-31T00:00:00\+08:00/);
  assert.deepEqual(list.map((x) => x.title), ['A']);
  await assert.rejects(listTodayReports({ REPORT_DS: 'rep-ds' }, async () => ({}), '2026-12-30'), (e) => e.code === '回應看不懂');
  await assert.rejects(listTodayReports({}, api, '2026-12-30'), (e) => /REPORT_DS/.test(e.code));
});

test('回報中心：標題截短、冒號方括號去掉、含敏感字就隱藏；領域名稱太長就不加', () => {
  assert.equal(reportTitle('會議：A [草稿]'), '會議 A 草稿');
  assert.equal(reportTitle('字'.repeat(40)), '字'.repeat(30) + '…');
  assert.equal(reportTitle('更新 API 金鑰設定'), '（標題含敏感字，已隱藏）');
  assert.equal(reportTitle('修補 XSS 漏洞'), '（標題含敏感字，已隱藏）');
  const o = reportOf(notionPage('要做的事', '待處理', '進度', '辦公室阿婆'));
  assert.equal(o.domain, '辦公室阿婆');
  assert.equal(o.ymd, '2026-12-30');
  assert.equal(o.status, '待處理');
  const long = eveningBody({ reports: { ok: true, done: [{ ...rp('做完', '完成'), domain: '九個字的領域名稱很長' }], undone: [] } });
  assert.match(long, /【結論】做完/);
});

test('回報中心：splitReports 規則（完成且非資料整理＝做完；其他＝還沒做完）', () => {
  const s = splitReports([rp('a', '完成'), rp('b', '完成', '資料整理'), rp('c', '待處理'), rp('d', '等你回答', '待你決定')]);
  assert.deepEqual(s.done.map((x) => x.title), ['a']);
  assert.deepEqual(s.undone.map((x) => x.title), ['c', 'd']);
});

