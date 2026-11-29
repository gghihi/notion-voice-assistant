// 書：用 Google Books（免費、不用金鑰）查書名、作者、出版日期、封面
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
export function buildBookPage(env, title, props, cover) {
  const page = {
    parent: { type: 'data_source_id', data_source_id: env.KNOWLEDGE_DS },
    properties: { Name: { title: [{ type: 'text', text: { content: String(title || '未命名的書').slice(0, 200) } }] }, 知識庫性質: { select: { name: '書' } }, ...props },
    children: [],
  };
  if (cover && /^https:\/\//.test(cover)) page.cover = { type: 'external', external: { url: cover } };
  return page;
}
