import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookupBook, buildBookPage } from '../src/book.js';
import { toNotionProps } from '../src/fields.js';

test('查書：書名、作者、出版日期、封面', async () => {
  let asked;
  const fake = async (u) => { asked = u; return { ok: true, json: async () => ({ items: [{ volumeInfo: { title: '原子習慣', subtitle: '細微改變帶來巨大成就', authors: ['詹姆斯・克利爾'], publishedDate: '2019-06', imageLinks: { thumbnail: 'http://books.google.com/x?id=1&edge=curl' }, description: '<b>好書</b>' } }] }) }; };
  const b = await lookupBook('978-986-137-275-4', fake);
  assert.match(asked, /q=isbn%3A9789861372754/);
  assert.equal(b.title, '原子習慣：細微改變帶來巨大成就');
  assert.deepEqual(b.authors, ['詹姆斯・克利爾']);
  assert.equal(b.publishedDate, '2019-06-01');
  assert.equal(b.thumbnail, 'https://books.google.com/x?id=1');
  assert.equal(b.description, '好書');
  assert.equal((await lookupBook('x', async () => ({ ok: true, json: async () => ({}) }))).error, '找不到這本書，可以自己填');
});
test('書的頁面與欄位', () => {
  const p = buildBookPage({ KNOWLEDGE_DS: 'ds' }, '原子習慣', toNotionProps('knowledge', { 書的型態: '買的', 書的通路: ['博客來'], 出版日期: '2019-06-01' }), 'https://img');
  assert.equal(p.properties.知識庫性質.select.name, '書');
  assert.equal(p.properties.書的型態.select.name, '買的');
  assert.deepEqual(p.properties.書的通路.multi_select, [{ name: '博客來' }]);
  assert.equal(p.cover.external.url, 'https://img');
});
