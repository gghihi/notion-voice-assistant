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

import { lookupBookUrl, bookStoreOf } from '../src/book.js';
test('網路書店連結：讀博客來商品頁', async () => {
  const html = '<meta property="og:title" content="原子習慣：細微改變帶來巨大成就的實證法則 - 博客來"><meta property="og:image" content="https://im1.book.com.tw/x.jpg"><meta name="description" content="書名：原子習慣：細微改變帶來巨大成就的實證法則，語言：繁體中文，ISBN：9789861755267，頁數：320，出版社：方智，作者：詹姆斯．克利爾，譯者：蔡世偉，出版日期：2019/06/01，類別：心理勵志">';
  const b = await lookupBookUrl('https://www.books.com.tw/products/0010822522?srsltid=x', async () => ({ ok: true, text: async () => html }));
  assert.equal(b.title, '原子習慣：細微改變帶來巨大成就的實證法則');
  assert.deepEqual(b.authors, ['詹姆斯．克利爾']);
  assert.equal(b.publishedDate, '2019-06-01');
  assert.equal(b.isbn, '9789861755267');
  assert.equal(b.store, '博客來');
  assert.equal(b.link, 'https://www.books.com.tw/products/0010822522');
  assert.equal(bookStoreOf('https://www.kingstone.com.tw/x'), '金石堂');
});
test('讀不到頁面時用 ISBN 以外的方式回報', async () => {
  const b = await lookupBookUrl('https://www.books.com.tw/products/1', async () => ({ ok: false, status: 403 }));
  assert.match(b.error, /讀不到/);
});

import { fetchCover } from '../src/book.js';
test('封面：後端抓圖轉成 data URL；不是圖片就不要', async () => {
  const ok = await fetchCover('https://im1.book.com.tw/x.jpg', async () => ({ ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new Uint8Array([255, 216]).buffer }));
  assert.equal(ok, 'data:image/jpeg;base64,/9g=');
  assert.equal(await fetchCover('https://x/y', async () => ({ ok: true, headers: { get: () => 'text/html' }, arrayBuffer: async () => new ArrayBuffer(1) })), null);
  assert.equal(await fetchCover('http://insecure', async () => ({})), null);
  const p = buildBookPage({ KNOWLEDGE_DS: 'ds' }, '書', {}, 'https://img', '12345678-1234-1234-1234-123456789abc');
  assert.equal(p.cover.type, 'file_upload');
});

test('新存的書一律「想看」（還沒寫筆記＝還沒整理），確認卡或範本預設「正在看」也一樣', () => {
  const p = buildBookPage({ KNOWLEDGE_DS: 'ds' }, '書', toNotionProps('knowledge', { 觀看性質: '正在看' }));
  assert.equal(p.properties.觀看性質.select.name, '想看');
  assert.equal(p.properties.知識庫性質.select.name, '書');
});

test('書店頁面與封面也走轉址檢查：轉到內網就拒絕，不會去抓', async () => {
  const calls = [];
  const toInternal = async (u) => { calls.push(u); return { ok: false, status: 302, headers: { get: (k) => (k.toLowerCase() === 'location' ? 'http://192.168.1.1/admin' : null) }, text: async () => '' }; };
  const b = await lookupBookUrl('https://www.books.com.tw/products/1', toInternal);
  assert.match(b.error, /讀不到/);
  assert.deepEqual(calls, ['https://www.books.com.tw/products/1']); // 內網那一跳沒有被請求
  calls.length = 0;
  assert.equal(await fetchCover('https://im1.book.com.tw/x.jpg', toInternal), null);
  assert.deepEqual(calls, ['https://im1.book.com.tw/x.jpg']);
});
test('書店頁面轉址到另一個公開網站仍可讀（每一跳都重新檢查）', async () => {
  const html = '<meta property="og:title" content="測試書 - 博客來">';
  const hop = async (u) => (u.includes('/old') ? { ok: false, status: 301, headers: { get: () => 'https://www.books.com.tw/products/2' } } : { ok: true, text: async () => html });
  const b = await lookupBookUrl('https://www.books.com.tw/old', hop);
  assert.equal(b.title, '測試書');
});
