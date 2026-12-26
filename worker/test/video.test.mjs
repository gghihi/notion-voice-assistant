import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detect, fetchInfo, buildPage } from '../src/video.js';

test('認得各種 YouTube 網址', () => {
  assert.equal(detect('https://youtu.be/dQw4w9WgXcQ?si=abc').url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(detect('看這個 https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10').id, 'dQw4w9WgXcQ');
  assert.equal(detect('https://youtube.com/shorts/dQw4w9WgXcQ?feature=share').url, 'https://www.youtube.com/shorts/dQw4w9WgXcQ');
});
test('認得 IG 網址', () => {
  assert.equal(detect('https://www.instagram.com/reel/C1abcDEF/?igsh=xyz').url, 'https://www.instagram.com/reel/C1abcDEF/');
  assert.equal(detect('https://instagram.com/reels/C1abcDEF').url, 'https://www.instagram.com/reel/C1abcDEF/');
  assert.equal(detect('https://www.instagram.com/someone/p/C1abc/').platform, 'IG');
});
test('其他網址不收', () => {
  assert.equal(detect('https://evil.example/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(detect('沒有網址'), null);
});
test('YouTube 資訊（模擬）', async () => {
  const fake = async (u) => ({ ok: true, text: async () => u.includes('oembed') ? '{"title":"影片A","author_name":"欸那個AJ"}' : '<meta itemprop="uploadDate" content="2026-11-01T08:00:00-07:00">' });
  const info = await fetchInfo(detect('https://youtu.be/dQw4w9WgXcQ'), fake);
  assert.deepEqual([info.title, info.author], ['影片A', '欸那個AJ']);
  assert.equal(info.uploadDate, new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)); // 上傳日期＝今天
});
test('抓不到就留空', async () => {
  const info = await fetchInfo(detect('https://www.instagram.com/reel/X1/'), async () => ({ ok: false, status: 429 }));
  assert.equal(info.title, null); assert.equal(info.author, null);
});
test('Notion 頁面欄位', () => {
  const p = buildPage({ KNOWLEDGE_DS: 'ds' }, detect('https://youtu.be/dQw4w9WgXcQ'), { title: 'T', author: 'A,B', uploadDate: null, thumbnail: 'https://i.ytimg.com/x.jpg' }, '亂填');
  assert.equal(p.properties.知識庫性質.select.name, '課堂筆記');
  assert.equal(p.properties.觀看性質.select.name, '想看');
  assert.equal(p.properties.作者.multi_select[0].name, 'A B');
  assert.equal(p.children[0].type, 'video');
  assert.equal(p.properties.上傳日期, undefined);
});

test('IG 內文：主頁拿不到時改用嵌入頁', async () => {
  const fake = async (u) => u.includes('embed/captioned')
    ? { ok: true, text: async () => '<div class="Caption"><a class="CaptionUsername" href="#">be.ai.curator</a><br>你用 AI 做的網站，駭客會先試這 12 招。<br><br>#AI主理人<div class="CaptionComments"></div></div><span class="UsernameText">be.ai.curator</span>' }
    : { ok: false, status: 429 };
  const info = await fetchInfo(detect('https://www.instagram.com/reel/DgQOIszJpRL/?evlk=1'), fake);
  assert.match(info.caption, /駭客會先試這 12 招/);
  assert.doesNotMatch(info.caption, /be\.ai\.curator/);
  assert.equal(info.author, 'be.ai.curator');
});

test('IG 發布者：中文「在 Instagram」也抓得到', async () => {
  const fake = async (u) => u.includes('embed') ? { ok: false, status: 429 }
    : { ok: true, text: async () => '<meta property="og:title" content="AI 主理人在 Instagram: &quot;你用 AI 做的網站，駭客會先試這 12 招。\n在網址後面加個 admin">' };
  const info = await fetchInfo(detect('https://www.instagram.com/reel/X1/'), fake);
  assert.equal(info.author, 'AI 主理人');
  assert.equal(info.title, '你用 AI 做的網站，駭客會先試這 12 招。');
});

test('內文不會存進 Notion 頁面', () => {
  const p = buildPage({ KNOWLEDGE_DS: 'ds' }, detect('https://www.instagram.com/reel/X1/'), { title: 'T', caption: '很長的內文' }, '課堂筆記');
  assert.equal(JSON.stringify(p.children).includes('很長的內文'), false);
});

test('Threads 貼文', async () => {
  const v = detect('https://www.threads.net/@be.ai.curator/post/DAbc123xyz?xmt=1');
  assert.equal(v.platform, 'Threads');
  assert.equal(v.url, 'https://www.threads.com/@be.ai.curator/post/DAbc123xyz');
  const fake = async () => ({ ok: true, text: async () => '<meta property="og:title" content="AI 主理人 (&#064;be.ai.curator) on Threads"><meta property="og:description" content="五個 AI 證照比較\n第二行">' });
  const info = await fetchInfo(v, fake);
  assert.equal(info.author, 'AI 主理人'); assert.equal(info.title, '五個 AI 證照比較');
  const p = buildPage({ KNOWLEDGE_DS: 'ds' }, v, info, '課堂筆記');
  assert.equal(p.properties.課堂筆記通路.select.name, 'threads');
  assert.equal(JSON.stringify(p.children).includes('第二行'), false);
});

import { resolveShare } from '../src/video.js';
test('Threads 分享短網址 → 真正的貼文網址', async () => {
  const v = detect('https://www.threads.com/share/BAYpkSHskC');
  assert.equal(v.share, true);
  let hop = 0; // 第一跳轉到真正的貼文，第二跳回頁面
  const viaRedirect = await resolveShare(v, async () => (hop++ === 0 ? { status: 302, ok: false, headers: new Map([['location', 'https://www.threads.com/@be.ai.curator/post/DAbc123']]), text: async () => '' } : { status: 200, ok: true, headers: new Map(), text: async () => '' }));
  assert.equal(viaRedirect.url, 'https://www.threads.com/@be.ai.curator/post/DAbc123');
  const viaMeta = await resolveShare(v, async () => ({ url: v.url, text: async () => '<meta property="og:url" content="https://www.threads.net/@someone/post/XYZ9">' }));
  assert.equal(viaMeta.url, 'https://www.threads.com/@someone/post/XYZ9');
  const fail = await resolveShare(v, async () => { throw new Error('x'); });
  assert.equal(fail.share, true);
});


// ---- 一般網站 ----
import { detectSite } from '../src/video.js';

test('網站：公開網址收，本機／內部／IP 拒絕', () => {
  assert.equal(detectSite('看這個 https://www.example-blog.com/a/b?x=1#top 不錯').host, 'example-blog.com');
  assert.equal(detectSite('https://www.example-blog.com/a/b?x=1#top').url, 'https://www.example-blog.com/a/b?x=1');
  for (const bad of ['http://localhost:8787/x', 'http://127.0.0.1/', 'http://192.168.1.1/', 'http://[::1]/', 'http://nas.local/', 'http://intranet/', 'ftp://a.com/x', 'https://u:p@a.com/', '沒有網址']) {
    assert.equal(detectSite(bad), null, bad);
  }
});

test('網站：讀標題、作者（網站名）、縮圖；存成書籤、不寫通路', async () => {
  const html = '<html><head><title>備用標題</title><meta property="og:title" content="好文章 &amp; 好心得"><meta property="og:site_name" content="某部落格"><meta property="og:image" content="/img/a.jpg"><meta property="og:description" content="這是摘要"></head></html>';
  const v = detectSite('https://blog.example-site.com/post/1');
  const info = await fetchInfo(v, async () => ({ ok: true, text: async () => html }));
  assert.equal(info.title, '好文章 & 好心得');
  assert.equal(info.author, '某部落格');
  assert.equal(info.thumbnail, 'https://blog.example-site.com/img/a.jpg');
  assert.equal(info.caption, '這是摘要');
  const page = buildPage({ KNOWLEDGE_DS: 'ds' }, v, info);
  assert.equal(page.properties.課堂筆記通路, undefined);
  assert.equal(page.properties.相關連結.url, v.url);
  assert.deepEqual(page.children.map((b) => b.type), ['bookmark']);
});

test('網站：抓不到標題就用網域當標題、作者', async () => {
  const v = detectSite('https://www.example-blog.com/p');
  const info = await fetchInfo(v, async () => { throw new Error('x'); });
  assert.equal(info.author, 'example-blog.com');
  assert.equal(buildPage({ KNOWLEDGE_DS: 'ds' }, v, info).properties.Name.title[0].text.content, 'example-blog.com');
});

// ---- Threads ----
test('Threads：新格式的標題要認得作者；內文來自 og:description', async () => {
  const html = '<meta property="og:title" content="Threads 上的 Micky Yang（@yangmicky）"><meta property="og:description" content="開店不用買字型\n第二行"><meta property="og:image" content="https://x.com/a.jpg">';
  const info = await fetchInfo(detect('https://www.threads.com/@yangmicky/post/Dg630I6E2jh'), async () => ({ ok: true, text: async () => html }));
  assert.equal(info.author, 'Micky Yang');
  assert.equal(info.title, '開店不用買字型');
  assert.equal(info.thumbnail, 'https://x.com/a.jpg');
});
test('Threads：主頁沒有內文就改讀嵌入頁', async () => {
  const main = '<meta property="og:title" content="Threads">';
  const embed = '<div class="MediaContainer"><img src="https://x.com/m.jpg"></div><span class="BodyTextContainer"><span>嵌入頁的內文 &amp; 第二句</span></span></span>';
  const asked = [];
  const info = await fetchInfo(detect('https://www.threads.com/@yangmicky/post/Dg630I6E2jh'), async (u) => { asked.push(u); return { ok: true, text: async () => (u.endsWith('/embed') ? embed : main) }; });
  assert.ok(asked.some((u) => u.endsWith('/post/Dg630I6E2jh/embed')));
  assert.equal(info.title, '嵌入頁的內文 & 第二句');
  assert.equal(info.author, 'yangmicky');
});
test('Threads：圖片貼文沒有文字，標題帶作者', async () => {
  const info = await fetchInfo(detect('https://www.threads.com/@yangmicky/post/Dg630I6E2jh'), async () => ({ ok: true, text: async () => '<meta property="og:title" content="Threads">' }));
  assert.equal(info.title, 'yangmicky 的 Threads 貼文');
});

import { fetchChecked, MAX_REDIRECTS } from '../src/video.js';
// 假的 fetch：照 chain 的順序回應；每一跳是 3xx 就帶 location，最後一跳是 200 頁面
function hopFetch(chain, calls = []) {
  return async (u, init) => {
    calls.push({ u, redirect: init?.redirect });
    const step = chain.shift();
    if (!step) throw new Error('unexpected extra fetch');
    if (step.status) return { status: step.status, ok: false, headers: new Map([['location', step.location]]), text: async () => '' };
    return { status: 200, ok: true, headers: new Map(), text: async () => step.html };
  };
}
test('轉址：手動跟，最多 3 跳，每一跳都用 manual 抓', async () => {
  const calls = [];
  const chain = [{ status: 301, location: 'https://a.example.com/1' }, { status: 302, location: '/2' }, { status: 308, location: 'https://b.example.org/final' }, { html: 'OK' }];
  const { r, url } = await fetchChecked('https://start.example.com/', { headers: {} }, hopFetch(chain, calls));
  assert.equal(await r.text(), 'OK');
  assert.equal(url, 'https://b.example.org/final');
  assert.equal(calls.length, 4);
  assert.ok(calls.every((c) => c.redirect === 'manual'));
});
test('轉址超過 3 跳就停', async () => {
  const chain = Array.from({ length: MAX_REDIRECTS + 1 }, (_, i) => ({ status: 301, location: `https://h${i}.example.com/` }));
  chain.push({ html: 'never' });
  await assert.rejects(fetchChecked('https://start.example.com/', {}, hopFetch(chain)), /too_many_redirects/);
});
test('轉址到本機、IP、內部網路、非網頁協定一律拒絕', async () => {
  for (const bad of ['http://localhost/admin', 'http://127.0.0.1/', 'http://169.254.169.254/latest', 'http://printer.local/', 'http://[::1]/', 'file:///etc/passwd', 'https://user:pw@x.example.com/']) {
    const chain = [{ status: 302, location: bad }, { html: 'should not reach' }];
    await assert.rejects(fetchChecked('https://start.example.com/', {}, hopFetch(chain)), /unsafe_url/, bad);
  }
});
test('網站抓取：轉址到內部網址就留空，不去抓', async () => {
  const seen = [];
  const f = async (u) => { seen.push(u); return u.startsWith('https://site.example.com') ? { status: 302, ok: false, headers: new Map([['location', 'http://192.168.1.1/']]), text: async () => '' } : { ok: false, status: 500 }; };
  const info = await fetchInfo(detectSite('https://site.example.com/a'), f);
  assert.equal(info.title, null);
  assert.ok(!seen.some((u) => u.includes('192.168')));
});
