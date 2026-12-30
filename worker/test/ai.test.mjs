import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiTask, aiSuggest, filterSuggestions, askGemini } from '../src/ai.js';

const reply = (obj, status = 200) => ({ GEMINI_MODEL: 'm1', GEMINI_FALLBACK_MODEL: 'm2', GEMINI_PROXY: { fetch: async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status }) } });

test('任務：AI 回傳的時間與選項', async () => {
  const r = await aiTask(reply({ title: '開會', at: '2026-11-29T15:00:00+08:00', 行動種類: '工作' }), '明天下午三點開會', [{ name: '行動種類', type: 'select', options: ['工作', '個人'] }]);
  assert.equal(r.title, '開會'); assert.equal(r.at, Date.parse('2026-11-29T15:00:00+08:00')); assert.deepEqual(r.props, { 行動種類: '工作' });
});
test('AI 發明的選項會被丟掉', () => {
  const f = [{ name: '關鍵字', type: 'multi_select', options: ['AI', '剪輯'] }, { name: '重要度', type: 'select', options: ['★★★☆☆'] }];
  assert.deepEqual(filterSuggestions({ 關鍵字: ['AI', '亂編', 'AI'], 重要度: '超重要' }, f, ['關鍵字', '重要度']), { 關鍵字: ['AI'] });
});
test('額度用完 → quota；模擬開關也是 quota；關閉 → off', async () => {
  await assert.rejects(askGemini(reply({}, 429), 'x'), (e) => e.kind === 'quota');
  await assert.rejects(askGemini({ ...reply({}), AI_SIMULATE_QUOTA: '1' }, 'x'), (e) => e.kind === 'quota');
  await assert.rejects(askGemini({ ...reply({}), AI_ENABLED: '0' }, 'x'), (e) => e.kind === 'off');
});
test('專案建議：標題與分類', async () => {
  const r = await aiSuggest(reply({ title: '街訪企劃', 種類: ['企劃類', '不存在'], 專案領域關鍵字: [] }), 'projects', '想做街訪', [{ name: '種類', type: 'multi_select', options: ['企劃類'] }, { name: '專案領域關鍵字', type: 'multi_select', options: ['影片拍攝'] }]);
  assert.equal(r.title, '街訪企劃'); assert.deepEqual(r.props, { 種類: ['企劃類'] });
});

test('模型不接受「不思考」設定時，改用一般方式再試', async () => {
  const seen = [];
  const env = { GEMINI_MODEL: 'm1', GEMINI_PROXY: { fetch: async (u, init) => {
    const fast = !!JSON.parse(init.body).generationConfig.thinkingConfig; seen.push(fast);
    return fast ? new Response('{}', { status: 400 }) : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":1}' }] } }] }));
  } } };
  const { askGemini } = await import('../src/ai.js');
  assert.deepEqual(await askGemini(env, 'x'), { ok: 1 });
  assert.deepEqual(seen, [true, false]);
});

import { cleanNoteDraft, aiWriteNote } from '../src/ai.js';
test('AI 撰寫：YouTube 交給 Gemini 看影片、草稿只留正確格式', async () => {
  let sent;
  const env = { GEMINI_MODEL: 'm', GEMINI_PROXY: { fetch: async (u, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ A: [{ title: '重點', subs: [{ title: '小', text: '內容' }] }, 'x'], B: [{ q: '問？', a: '答' }], C: { text: '心得' } }) }] } }] })); } } };
  const secs = [{ id: 'A', text: '課程大綱', preset: 'point' }, { id: 'B', text: '重點回顧', preset: 'qa' }, { id: 'C', text: '總結', preset: null }];
  const raw = await aiWriteNote(env, { title: 'T', video: { platform: 'YouTube', url: 'https://www.youtube.com/watch?v=abc' }, sections: secs });
  assert.equal(sent.contents[0].parts[0].file_data.file_uri, 'https://www.youtube.com/watch?v=abc');
  assert.equal(sent.contents[0].parts[0].video_metadata.fps, 0.2);
  assert.equal(sent.generationConfig.mediaResolution, 'MEDIA_RESOLUTION_LOW');
  const d = cleanNoteDraft(raw, secs);
  assert.equal(d.A.length, 1); assert.equal(d.A[0].subs[0].text, '內容');
  assert.deepEqual(d.B[0], { kind: 'qa', q: '問？', a: '答', links: [] });
  assert.deepEqual(d.C, { text: '心得' });
});

import { aiPickTemplate } from '../src/ai.js';
test('AI 挑範本：只接受清單裡的名稱', async () => {
  const tpls = [{ id: 'a', name: '出去玩模板' }, { id: 'b', name: '繳房租' }];
  assert.equal(await aiPickTemplate(reply({ template: '出去玩模板' }), '任務庫', '明天去爬山', tpls), 'a');
  assert.equal(await aiPickTemplate(reply({ template: '亂編的' }), '任務庫', 'x', tpls), null);
  assert.equal(await aiPickTemplate(reply({}), '任務庫', 'x', []), null);
});

test('Google 太忙（503）會自動再試一次', async () => {
  let n = 0;
  const env = { GEMINI_MODEL: 'm', GEMINI_PROXY: { fetch: async () => (++n === 1 ? new Response('{}', { status: 503 }) : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":1}' }] } }] }))) } };
  const { askGemini } = await import('../src/ai.js');
  assert.deepEqual(await askGemini(env, 'x'), { ok: 1 });
  assert.equal(n, 2);
});

import { aiTranscript, parseTranscript } from '../src/ai.js';
test('逐字稿：YouTube 交給 Gemini 聽寫，回傳文字、拆成時間點＋內容', async () => {
  let sent;
  const text = '[00:05] 大家好\n[01:02:03] 今天介紹\n接著上一句\n\n[3:15] 第三句';
  const env = { GEMINI_MODEL: 'm', GEMINI_PROXY: { fetch: async (u, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })); } } };
  const lines = await aiTranscript(env, { platform: 'YouTube', url: 'https://www.youtube.com/watch?v=abc' });
  assert.equal(sent.contents[0].parts[0].file_data.file_uri, 'https://www.youtube.com/watch?v=abc');
  assert.equal(sent.generationConfig.responseMimeType, 'text/plain');
  assert.deepEqual(lines, [{ t: 5, text: '大家好' }, { t: 3723, text: '今天介紹 接著上一句' }, { t: 195, text: '第三句' }]);
});
test('逐字稿：不是 YouTube 不做；沒有時間點的開頭也保留', async () => {
  await assert.rejects(aiTranscript({}, { platform: 'IG', url: 'x' }), (e) => e.detail === 'not_youtube');
  assert.deepEqual(parseTranscript('（這支影片沒有說話的內容）'), [{ t: null, text: '（這支影片沒有說話的內容）' }]);
});
test('AI 撰寫：有逐字稿就不再看影片', async () => {
  let sent;
  const env = { GEMINI_MODEL: 'm', GEMINI_PROXY: { fetch: async (u, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"C":{"text":"心得"}}' }] } }] })); } } };
  await aiWriteNote(env, { title: 'T', video: { platform: 'YouTube', url: 'u' }, sections: [{ id: 'C', text: '總結', preset: null }], transcript: '[00:05] 大家好' });
  assert.equal(sent.contents[0].parts.length, 1);
  assert.match(sent.contents[0].parts[0].text, /\[00:05\] 大家好/);
});

test('AI 撰寫：照整理方法寫（問答每個重點至少 3 題、答案只能來自筆記、缺資料標示），問答最多留 30 題', async () => {
  let sent;
  const qa = Array.from({ length: 35 }, (_, i) => ({ q: '問' + i, a: '答' }));
  const env = { GEMINI_MODEL: 'm', GEMINI_PROXY: { fetch: async (u, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ A: [{ title: 'H2', subs: [{ title: 'H3', text: 'x'.repeat(2500) }] }], B: qa }) }] } }] })); } } };
  const secs = [{ id: 'A', text: '課程大綱', preset: 'point', notes: '我覺得第二段最實用' }, { id: 'B', text: '重點回顧', preset: 'qa' }];
  const raw = await aiWriteNote(env, { title: 'T', video: { platform: 'YouTube', url: 'u' }, sections: secs, transcript: '[00:05] 大家好', hint: '教學文章' });
  const p = sent.contents[0].parts[0].text;
  assert.match(p, /至少 3 題/); assert.match(p, /此處需要補充資料/); assert.match(p, /我覺得第二段最實用/); assert.match(p, /教學文章/);
  assert.equal(sent.generationConfig.maxOutputTokens, 12000);
  const d = cleanNoteDraft(raw, secs);
  assert.equal(d.B.length, 30); assert.equal(d.A[0].subs[0].text.length, 2500);
});

test('AI 撰寫：總結框也會寫（全文總結），草稿留文字', async () => {
  let sent;
  const env = { GEMINI_MODEL: 'm', GEMINI_PROXY: { fetch: async (u, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"S":{"text":"整份筆記的核心是…"}}' }] } }] })); } } };
  const secs = [{ id: 'S', text: '總結', preset: 'summary' }];
  const raw = await aiWriteNote(env, { title: 'T', sections: secs, transcript: '[00:01] hi' });
  assert.match(sent.contents[0].parts[0].text, /全文總結/);
  assert.deepEqual(cleanNoteDraft(raw, secs), { S: { text: '整份筆記的核心是…' } });
});

test('skill 規則：只有「讓 AI 學的 skill」才標（看語意，不是看到「技能」兩字）', async () => {
  const { ensureSkill } = await import('../src/ai.js');
  const f = [{ name: '關鍵字', type: 'multi_select', options: ['AI', 'Claude', 'Skill', '職涯'] }];
  // 該標：Claude skill（AI 漏掉時程式補上）
  assert.deepEqual(ensureSkill({ 關鍵字: ['AI'] }, f, 'Claude 必裝的 5 大熱門 skill'), { 關鍵字: ['Skill', 'AI'] });
  assert.deepEqual(ensureSkill({}, f, '怎麼寫 SKILL.md 教 Claude 新技能'), { 關鍵字: ['Skill'] });
  // 不該標：人類學技能、職涯講座（只有「技能」兩字）→ 程式不補
  assert.deepEqual(ensureSkill({ 關鍵字: ['職涯'] }, f, '【職涯講座】AI 職場力大進化：打造未來競爭力的關鍵技能'), { 關鍵字: ['職涯'] });
  assert.deepEqual(ensureSkill({}, f, '20 小時學會新技能'), {});
  assert.deepEqual(ensureSkill({}, f, '想學習剪輯技能'), {});
  // AI 誤標（文字裡只有「技能」、沒有英文 skill）→ 拿掉
  assert.deepEqual(ensureSkill({ 關鍵字: ['Skill', '職涯'] }, f, '【職涯講座】AI 職場力大進化：打造未來競爭力的關鍵技能'), { 關鍵字: ['職涯'] });
  assert.deepEqual(ensureSkill({ 關鍵字: ['Skill'] }, f, '20 小時學會新技能'), { 關鍵字: [] });
  // 沒有 Skill 選項不亂造
  assert.deepEqual(ensureSkill({ 關鍵字: ['AI'] }, [{ name: '關鍵字', type: 'multi_select', options: ['AI'] }], 'Claude skill 教學'), { 關鍵字: ['AI'] });
});
