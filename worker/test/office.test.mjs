// 辦公室自動打勾（POST /api/office/done）：用假的 Notion 和假的限速器，不碰真的資料
import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../src/handler.js';
import { issueToken } from '../src/auth.js';
import { normalizeId } from '../src/office.js';

const KEY = 'k'.repeat(64);
const ID = '1234abcd-1234-5678-9abc-def012345678';
const ID32 = '1234abcd123456789abcdef012345678';
const TASKS = 'T'.repeat(32);

// 假的 Notion：頁面的 parent 由 pages 決定；PATCH 會記下來
function notionStub(pages = {}, { status = 200 } = {}) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => {
    calls.push({ method: o.method || 'GET', url: String(u), body: o.body });
    if (status !== 200) return new Response(JSON.stringify({ code: 'x' }), { status });
    const m = String(u).match(/\/pages\/([0-9a-f]+)$/);
    if (o.method === 'PATCH') return new Response('{}', { status: 200 });
    if (m && pages[m[1]]) return new Response(JSON.stringify({ id: m[1], parent: { data_source_id: pages[m[1]] } }), { status: 200 });
    return new Response(JSON.stringify({ code: 'object_not_found' }), { status: 404 });
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

// 假的限速器：每個鍵每分鐘最多 5 次（只數這次呼叫）
function limiter() {
  const counts = {};
  return { counts, limit: async ({ key }) => { counts[key] = (counts[key] || 0) + 1; return { success: counts[key] <= 5 }; } };
}

function fakeEnv(over = {}) {
  return {
    ALLOWED_ORIGIN: 'https://gghihi.github.io', APP_PASSWORD: 'right-pw', SESSION_SECRET: 'sec',
    NOTION_TOKEN: 'n', TASKS_DS: TASKS, OFFICE_DONE_KEY: KEY, LOGIN_LIMITER: limiter(), ...over,
  };
}
const call = (env, { auth = 'Bearer ' + KEY, body = { id: ID }, origin, method = 'POST', ip = '203.0.113.5', raw } = {}) => {
  const h = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip };
  if (auth !== null) h.Authorization = auth;
  if (origin) h.Origin = origin;
  return handler.fetch(new Request('https://w.example/api/office/done', { method, headers: h, body: method === 'GET' ? undefined : (raw ?? JSON.stringify(body)) }), env, {});
};

test('沒有設定 OFFICE_DONE_KEY 就回 503', async () => {
  const r = await call(fakeEnv({ OFFICE_DONE_KEY: undefined }));
  assert.equal(r.status, 503);
});

test('帶 Origin 的請求一律拒絕，而且不回 CORS 標頭（即使是允許的網頁來源）', async () => {
  const s = notionStub({ [ID32]: TASKS });
  try {
    const r = await call(fakeEnv(), { origin: 'https://gghihi.github.io' });
    assert.equal(r.status, 403);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(s.calls.length, 0);
  } finally { s.restore(); }
});

test('金鑰錯或沒帶，回 401；登入通行證不能用在這條路由', async () => {
  const env = fakeEnv();
  assert.equal((await call(env, { auth: 'Bearer nope' })).status, 401);
  assert.equal((await call(env, { auth: null })).status, 401);
  assert.equal((await call(env, { auth: 'Basic ' + KEY })).status, 401);
  const token = await issueToken(env);
  const r = await call(env, { auth: 'Bearer ' + token });
  assert.equal(r.status, 401);
});

test('金鑰對：成功回 200 {ok:true}，重複呼叫也成功；只送「已完成」，id 正規化成 32 碼', async () => {
  const s = notionStub({ [ID32]: TASKS });
  try {
    const env = fakeEnv();
    for (let i = 0; i < 2; i++) {
      const r = await call(env);
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { ok: true });
    }
    const patches = s.calls.filter((c) => c.method === 'PATCH');
    assert.equal(patches.length, 2);
    assert.match(patches[0].url, new RegExp(ID32 + '$'));
    assert.deepEqual(JSON.parse(patches[0].body), { properties: { 已完成: { checkbox: true } } });
  } finally { s.restore(); }
});

test('id 可以是 32 碼或帶橫線；不合格的資料回 400，且不呼叫 Notion', async () => {
  assert.equal(normalizeId(ID), ID32);
  assert.equal(normalizeId(ID32.toUpperCase()), ID32);
  assert.equal(normalizeId('abc'), null);
  assert.equal(normalizeId(123), null);
  const s = notionStub({ [ID32]: TASKS });
  try {
    const env = fakeEnv();
    assert.equal((await call(env, { body: { id: 'xyz' } })).status, 400);
    assert.equal((await call(env, { body: { id: ID, done: false } })).status, 400); // 多帶欄位
    assert.equal((await call(env, { body: { id: 5 } })).status, 400);
    assert.equal((await call(env, { raw: 'not json' })).status, 400);
    assert.equal((await call(env, { body: [ID] })).status, 400);
    assert.equal((await call(env, { raw: '' })).status, 400); // 空的內容
    assert.equal(s.calls.length, 0);
  } finally { s.restore(); }
});

test('頁面不在任務庫：404，不寫入', async () => {
  const s = notionStub({ [ID32]: 'Z'.repeat(32) });
  try {
    const r = await call(fakeEnv());
    assert.equal(r.status, 404);
    assert.equal(s.calls.some((c) => c.method === 'PATCH'), false);
  } finally { s.restore(); }
});

test('Notion 找不到頁面回 404；Notion 暫時失敗回 502，錯誤內容不洩漏', async () => {
  const s = notionStub({}, { status: 500 });
  try {
    const r = await call(fakeEnv());
    assert.equal(r.status, 502);
    // 只回一句固定的話，不帶 Notion 的原始回應（代碼、內容）
    assert.deepEqual(await r.json(), { error: 'Notion 暫時回報錯誤，請稍後再試' });
  } finally { s.restore(); }
  const s2 = notionStub({}, { status: 404 });
  try { assert.equal((await call(fakeEnv())).status, 404); } finally { s2.restore(); }
});

test('失敗才消耗限速：連續 5 次錯誤後第 6 次回 429；正確金鑰不被擋', async () => {
  const env = fakeEnv();
  for (let i = 0; i < 5; i++) assert.equal((await call(env, { auth: 'Bearer bad' })).status, 401);
  assert.equal((await call(env, { auth: 'Bearer bad' })).status, 429);
  const s = notionStub({ [ID32]: TASKS });
  try { assert.equal((await call(env)).status, 200); } finally { s.restore(); }
  // 成功的呼叫不會增加失敗計數
  assert.equal(Object.keys(env.LOGIN_LIMITER.counts).length, 1);
  assert.equal(env.LOGIN_LIMITER.counts['office-fail:203.0.113.5'], 6);
});

test('限速鍵有 office-fail 前綴，不影響登入的限速鍵', async () => {
  const env = fakeEnv();
  await call(env, { auth: 'Bearer bad', ip: '2001:db8:1:2:aaaa::1' });
  assert.equal(env.LOGIN_LIMITER.counts['office-fail:2001:db8:1:2::/64'], 1);
  assert.equal(env.LOGIN_LIMITER.counts['2001:db8:1:2::/64'], undefined);
});

test('只接受 POST；沒有限速綁定就 503', async () => {
  assert.equal((await call(fakeEnv(), { method: 'GET' })).status, 405);
  assert.equal((await call(fakeEnv({ LOGIN_LIMITER: undefined }), { auth: 'Bearer bad' })).status, 503);
});
