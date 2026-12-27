import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBrief, richToText, splitRich, appendReply, isBriefPage, briefOf } from '../src/brief.js';

const DS = '441d6ce9-957f-8127-bebf-000b687cd6b6';

test('解析：問候、主題（連結）、結論、建議、另加任務', () => {
  const r = parseBrief([
    '【問候】早安，示意使用者！',
    '【主題】[專案 A 企劃書](https://www.notion.so/aaaa)',
    '【結論】題目還沒定。',
    '【建議】今天先列三個候選。',
    '【主題】下週會議',
    '【結論】議程只有草稿。',
    '【另加】[列三個題目](https://www.notion.so/t1)、[整理重點](https://www.notion.so/t2)',
  ].join('\n'));
  assert.equal(r.greeting, '早安，示意使用者！');
  assert.equal(r.topics.length, 2);
  assert.deepEqual(r.topics[0], { title: '專案 A 企劃書', url: 'https://www.notion.so/aaaa', points: [
    { label: '結論', text: '題目還沒定。' }, { label: '建議', text: '今天先列三個候選。' }] });
  assert.equal(r.topics[1].url, '');
  assert.deepEqual(r.extra.map((x) => x.title), ['列三個題目', '整理重點']);
});

test('解析：沒有標記的續行接到上一段；非 https 連結不當成連結', () => {
  const r = parseBrief('【主題】[X](http://evil.example/x)\n【建議】第一行\n接著第二行');
  assert.equal(r.topics[0].url, '');          // http 不收
  assert.equal(r.topics[0].title, 'X');
  assert.equal(r.topics[0].points[0].text, '第一行\n接著第二行');
});

test('解析：沒有主題就開一個空標題區塊，不丟掉內容', () => {
  const r = parseBrief('【結論】孤立的結論');
  assert.equal(r.topics[0].title, '');
  assert.equal(r.topics[0].points[0].text, '孤立的結論');
});

test('richToText：有超連結的段落變成 Markdown 連結，接續多段', () => {
  const s = richToText([
    { plain_text: '專案', href: 'https://www.notion.so/p' },
    { plain_text: '；後面', href: null },
  ]);
  assert.equal(s, '[專案](https://www.notion.so/p)；後面');
  assert.equal(richToText([{ plain_text: 'x', href: 'javascript:alert(1)' }]), 'x'); // 不收非 https
});

test('splitRich：超過 2000 字切成多段，中文與 emoji 不切壞', () => {
  const long = '字'.repeat(4500) + '🫰';
  const segs = splitRich(long);
  assert.equal(segs.length, 3);
  assert.ok(segs.every((s) => [...s.text.content].length <= 2000));
  assert.equal(segs.map((s) => s.text.content).join(''), long);
});

test('appendReply：附加不覆蓋，帶時間，超長只留最新', () => {
  const now = Date.UTC(2026, 11, 27, 0, 30); // 台灣 08:30
  const first = appendReply('', '好', now);
  assert.equal(first, '2026-12-27 08:30\n好');
  const second = appendReply(first, '再來一則', now);
  assert.ok(second.startsWith(first));
  assert.ok(second.endsWith('再來一則'));
  const many = appendReply('甲'.repeat(19999), '尾巴', now);
  assert.equal([...many].length, 20000);
  assert.ok(many.endsWith('尾巴'));
});

test('isBriefPage：只認秘書匯報資料庫，不認其他資料庫或垃圾桶', () => {
  const ok = { parent: { type: 'data_source_id', data_source_id: DS } };
  assert.equal(isBriefPage(ok, DS), true);
  assert.equal(isBriefPage(ok, DS.replace(/-/g, '')), true);
  assert.equal(isBriefPage({ parent: { data_source_id: 'other' } }, DS), false);
  assert.equal(isBriefPage({ ...ok, in_trash: true }, DS), false);
  assert.equal(isBriefPage(ok, ''), false); // 沒設定 BRIEF_DS 一律拒絕
});

test('briefOf：讀出標題、日期、已讀、回覆與內容', () => {
  const b = briefOf({
    id: 'p1', url: 'https://www.notion.so/p1',
    properties: {
      標題: { title: [{ plain_text: '示意匯報' }] },
      日期: { date: { start: '2026-12-27' } },
      已讀: { checkbox: false },
      我的回覆: { rich_text: [{ plain_text: '好' }] },
      內容: { rich_text: [{ plain_text: '【問候】哈囉' }] },
    },
  });
  assert.equal(b.title, '示意匯報');
  assert.equal(b.read, false);
  assert.equal(b.reply, '好');
  assert.equal(b.body.greeting, '哈囉');
});
