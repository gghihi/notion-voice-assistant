// 書：用 Google Books（免費、不用金鑰）查書名、作者、出版日期、封面
import { fetchChecked } from './video.js'; // 網路書店頁面與封面也走同一套轉址檢查（每一跳都檢查網址）
export async function lookupBook(q, fetchImpl = fetch) {
  const query = String(q || '').trim().slice(0, 200);
  if (!query) return null;
  const isbn = query.replace(/[-\s]/g, '');
  const term = /^\d{10}(\d{3})?$/.test(isbn) ? 'isbn:' + isbn : query;
  const r = await fetchImpl('https://www.googleapis.com/books/v1/volumes?maxResults=5&q=' + encodeURIComponent(term), { headers: { Accept: 'application/json' } });
  if (!r.ok) return { error: 'Google Books 沒回應（' + r.status + '）' };
  const j = await r.json();
  const v = (j.items || [])[0]?.volumeInfo;
  if (!v) return { error: '找不到這本書，可以自己填' };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(v.publishedDate || '') ? v.publishedDate : /^\d{4}-\d{2}$/.test(v.publishedDate || '') ? v.publishedDate + '-01' : /^\d{4}$/.test(v.publishedDate || '') ? v.publishedDate + '-01-01' : null;
  const thumb = (v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail || '').replace(/^http:/, 'https:').replace('&edge=curl', '');
  return {
    title: [v.title, v.subtitle].filter(Boolean).join('：').slice(0, 200),
    authors: (v.authors || []).slice(0, 5),
    publishedDate: date,
    thumbnail: /^https:\/\//.test(thumb) ? thumb : null,
    description: (v.description || '').replace(/<[^>]+>/g, '').slice(0, 1500),
  };
}

/** 書的 Notion 頁面：書名＋（使用者在確認卡選的欄位）＋封面 */
// 新存的書一開始的整理狀態：想看、Done 不打勾（Done 另外補，因為白名單沒有它）
export const BOOK_START = { 觀看性質: { select: { name: '想看' } } };
export function buildBookPage(env, title, props, cover, coverUploadId) {
  const page = {
    parent: { type: 'data_source_id', data_source_id: env.KNOWLEDGE_DS },
    // 觀看性質一律「想看」（還沒寫筆記＝還沒整理），不管確認卡或範本預設是什麼；寫了筆記才會改成「正在看」
    properties: { Name: { title: [{ type: 'text', text: { content: String(title || '未命名的書').slice(0, 200) } }] }, ...props, 知識庫性質: { select: { name: '書' } }, ...BOOK_START },
    children: [],
  };
  if (coverUploadId) page.cover = { type: 'file_upload', file_upload: { id: coverUploadId } }; // 封面已上傳到 Notion
  else if (cover && /^https:\/\//.test(cover)) page.cover = { type: 'external', external: { url: cover } };
  return page;
}

// 網路書店連結 → 書的通路（要和 Notion「書的通路」選項同名才會選到）
const STORES = [
  [/(^|\.)books\.com\.tw$/, '博客來'], [/(^|\.)kingstone\.com\.tw$/, '金石堂'], [/(^|\.)eslite\.com$/, '誠品'],
  [/(^|\.)taaze\.tw$/, '讀冊'], [/(^|\.)sanmin\.com\.tw$/, '三民'], [/(^|\.)kobo\.com$/, 'Kobo'], [/(^|\.)readmoo\.com$/, 'Readmoo'],
];
export function bookStoreOf(url) {
  try { const h = new URL(url).hostname; const hit = STORES.find(([re]) => re.test(h)); return hit ? hit[1] : null; } catch { return null; }
}
const decodeHtml = (s) => String(s || '').replace(/&#x([0-9a-f]+);/gi, (_, x) => String.fromCodePoint(parseInt(x, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
const metaOf = (html, key) => decodeHtml((html.match(new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${key}["'][^>]*content=["']([^"']*)`, 'i')) || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name|itemprop)=["']${key}["']`, 'i')) || [])[1] || '');
const toDate = (s) => { const m = String(s || '').match(/(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null; };

/** 讀網路書店的商品頁：書名、作者、出版日期、封面、ISBN（缺的再用 ISBN 問 Google Books） */
export async function lookupBookUrl(url, fetchImpl = fetch) {
  const store = bookStoreOf(url);
  let html = '';
  try {
    const { r } = await fetchChecked(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; notion-voice-assistant)', 'Accept-Language': 'zh-TW,zh;q=0.9' } }, fetchImpl);
    if (r.ok) html = (await r.text()).slice(0, 1500000);
  } catch {}
  const desc = metaOf(html, 'description') || metaOf(html, 'og:description');
  // 博客來的說明常是「書名：…，語言：…，ISBN：…，出版社：…，作者：…，出版日期：2025/01/01…」
  const pick = (label) => (desc.match(new RegExp(label + '[：:]\\s*([^，,]+)')) || [])[1]?.trim() || '';
  const isbn = (pick('ISBN') || (html.match(/ISBN[：:\s]*((?:97[89])?\d{9}[\dX])/i) || [])[1] || '').replace(/[^\dX]/gi, '');
  let title = pick('書名') || metaOf(html, 'og:title').replace(/\s*[-|｜]\s*(博客來|金石堂|誠品線上|TAAZE 讀冊生活|三民網路書店).*$/, '');
  const authorText = pick('作者');
  let authors = authorText ? authorText.split(/[、\/／]/).map((a) => a.trim()).filter(Boolean).slice(0, 5) : [];
  let publishedDate = toDate(pick('出版日期')) || toDate((html.match(/出版日期[：:]\s*([0-9\/\-.]+)/) || [])[1]);
  let thumbnail = metaOf(html, 'og:image').replace(/^http:/, 'https:') || null;
  let description = pick('內容簡介') || '';
  // 缺的用 ISBN 問 Google Books 補
  if (isbn && (!title || !authors.length || !publishedDate || !thumbnail)) {
    const g = await lookupBook(isbn, fetchImpl).catch(() => null);
    if (g && !g.error) { title ||= g.title; if (!authors.length) authors = g.authors; publishedDate ||= g.publishedDate; thumbnail ||= g.thumbnail; description ||= g.description; }
  }
  if (!title) return { error: '讀不到這個連結的書，可以改輸入書名或 ISBN', store };
  return { title: title.slice(0, 200), authors, publishedDate, thumbnail: /^https:\/\//.test(thumbnail || '') ? thumbnail : null, description: description.slice(0, 1500), isbn: isbn || null, store, link: url.split('?')[0] };
}

/** 封面先由後端抓下來（避開防盜連），回傳 data:image/... 給 APP 顯示、存檔時上傳到 Notion */
export async function fetchCover(url, fetchImpl = fetch) {
  if (!/^https:\/\//.test(url || '')) return null;
  try {
    const { r } = await fetchChecked(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; notion-voice-assistant)', Accept: 'image/*' } }, fetchImpl);
    const type = (r.headers?.get?.('Content-Type') || '').split(';')[0];
    if (!r.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
    const buf = new Uint8Array(await r.arrayBuffer());
    if (!buf.length || buf.length > 1_500_000) return null;
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return `data:${type};base64,` + btoa(bin);
  } catch { return null; }
}
