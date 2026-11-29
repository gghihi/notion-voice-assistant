import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slotsOf, publicOutline, fillTemplate } from '../src/templatefill.js';

const rt = (t) => [{ plain_text: t }];
const H = (id, t) => ({ id, type: 'heading_1', heading_1: { rich_text: rt(t) } });
const TPL = [
  H('h1', '集合地點：'), { id: 'p1', type: 'paragraph', paragraph: { rich_text: [] } },
  H('h2', '記得帶的東西：'), { id: 't1', type: 'to_do', to_do: { rich_text: rt('行動電源'), checked: false } }, { id: 't2', type: 'to_do', to_do: { rich_text: rt('帽子'), checked: false } },
  H('h3', '雲端資料：'), { id: 'b1', type: 'bookmark', bookmark: { url: 'https://drive.google.com/x' } },
  H('h4', '封面：'), { id: 'i1', type: 'image', image: {} }, { id: 'v1', type: 'video', video: { external: { url: '' } } }, { id: 'c1', type: 'code', code: { rich_text: [], language: 'html' } },
  H('h5', '其他：'),
];

test('範本格子：段落、待辦、書籤、圖片、影片、程式碼', () => {
  const o = publicOutline(slotsOf(TPL));
  assert.deepEqual(o.map((s) => s.heading), ['集合地點：', '記得帶的東西：', '雲端資料：', '封面：', '其他：']);
  assert.deepEqual(o[1].slots[0], { kind: 'todo', items: [{ text: '行動電源', checked: false }, { text: '帽子', checked: false }] });
  assert.deepEqual(o[3].slots.map((x) => x.kind), ['image', 'video', 'code']);
  assert.equal(o[3].slots[2].lang, 'html');
  assert.deepEqual(o[4].slots, [{ kind: 'text', text: '' }]);
});

test('填進頁面：刪掉格子原本的區塊，在原位置放新的', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const path = url.replace('https://api.notion.com/v1', '');
    calls.push([init.method, path, init.body && JSON.parse(init.body)]);
    if (init.method === 'GET') return new Response(JSON.stringify({ results: TPL }));
    return new Response('{}');
  };
  await fillTemplate({ NOTION_TOKEN: 'x' }, 'PAGE', [
    { heading: '記得帶的東西：', slots: [[{ text: '行動電源', checked: true }, { text: '水壺' }]] },
    { heading: '集合地點：', slots: ['台中車站'] },
    { heading: '不存在的段落', slots: ['x'] },
  ]);
  const del = calls.filter((c) => c[0] === 'DELETE').map((c) => c[1]);
  assert.deepEqual(del, ['/blocks/t1', '/blocks/t2', '/blocks/p1']);
  const ins = calls.filter((c) => c[0] === 'PATCH');
  assert.equal(ins[0][2].after, 'h2');
  assert.deepEqual(ins[0][2].children.map((b) => [b.to_do.rich_text[0].text.content, b.to_do.checked]), [['行動電源', true], ['水壺', false]]);
  assert.equal(ins[1][2].after, 'h1');
});
