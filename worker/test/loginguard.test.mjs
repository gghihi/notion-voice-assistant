// 登入防護（按來源計數）：用假的儲存空間和假的限速器，不碰真的資料
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockState, recordFail, sourceKey, loginGuard, FAIL_MAX, FAIL_WINDOW_MS, LOCK_MS, MAX_SOURCES } from '../src/loginguard.js';
import handler from '../src/handler.js';

// 假的儲存空間：和 Durable Object 的 ctx.storage 相同的 get/put/delete/list
function memStorage() {
  const m = new Map();
  return {
    m,
    get: async (k) => m.get(k),
    put: async (k, v) => { m.set(k, v); },
    delete: async (k) => m.delete(k),
    list: async ({ prefix = '' } = {}) => [...m].filter(([k]) => k.startsWith(prefix)),
  };
}

test('連續失敗到上限就鎖定，鎖定期間 locked 為真，時間過了自動解除', () => {
  let s = null;
  const t0 = 1_000_000;
  for (let i = 0; i < FAIL_MAX - 1; i++) s = recordFail(s, t0 + i);
  assert.equal(lockState(s, t0 + 100).locked, false);
  s = recordFail(s, t0 + 100);
  assert.equal(lockState(s, t0 + 101).locked, true);
  assert.equal(lockState(s, t0 + 101).until, t0 + 100 + LOCK_MS);
  assert.equal(lockState(s, t0 + 100 + LOCK_MS).locked, false);
});

test('超過 15 分鐘的舊失敗不算進去', () => {
  let s = null;
  for (let i = 0; i < FAIL_MAX - 1; i++) s = recordFail(s, 0);
  s = recordFail(s, FAIL_WINDOW_MS + 1); // 前面那些已經過期
  assert.equal(lockState(s, FAIL_WINDOW_MS + 2).locked, false);
});

test('鎖定中再失敗不會延長也不會清掉鎖定', () => {
  const s = { fails: [], lockedUntil: 5000 };
  assert.deepEqual(recordFail(s, 1000), { fails: [], lockedUntil: 5000 });
});

test('來源鍵：IPv4 原樣；IPv6 取前 64 位元（同一段 /64 視為同一來源）', () => {
  assert.equal(sourceKey('1.2.3.4'), '1.2.3.4');
  assert.equal(sourceKey('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(sourceKey(null), 'unknown');
  assert.equal(sourceKey('2001:0db8:0001:0002:aaaa:0:0:1'), '2001:db8:1:2::/64');
  assert.equal(sourceKey('2001:db8:1:2:bbbb::2'), '2001:db8:1:2::/64'); // 同一段，換了位址
  assert.equal(sourceKey('2001:db8:1:3::1'), '2001:db8:1:3::/64'); // 不同段
  assert.equal(sourceKey('2001:db8::'), '2001:db8:0:0::/64');
});

test('A 來源被鎖，B 來源仍可照常登入（不是全域鎖）', async () => {
  const g = loginGuard(memStorage());
  const t0 = 1_000_000;
  for (let i = 0; i < FAIL_MAX; i++) await g.failed('A', t0 + i);
  assert.equal((await g.gate('A', t0 + 20)).locked, true);
  assert.equal((await g.gate('B', t0 + 20)).locked, false);
});

test('成功登入只清掉該來源的計數', async () => {
  const g = loginGuard(memStorage());
  const t0 = 1_000_000;
  for (let i = 0; i < FAIL_MAX - 1; i++) { await g.failed('A', t0 + i); await g.failed('B', t0 + i); }
  await g.ok('A'); // A 登入成功：A 歸零
  for (let i = 0; i < FAIL_MAX - 1; i++) await g.failed('A', t0 + 100 + i); // A 再錯 9 次，還不會鎖
  assert.equal((await g.gate('A', t0 + 200)).locked, false);
  assert.equal((await g.gate('B', t0 + 200)).locked, false); // B 還沒被清掉、也還沒鎖
  assert.equal((await g.failed('B', t0 + 200)).locked, true); // B 第 10 次錯才鎖
  assert.equal((await g.gate('A', t0 + 201)).locked, false);
});

test('過期的來源紀錄會被清掉，有效的鎖定則保留', async () => {
  const st = memStorage();
  const g = loginGuard(st);
  const t0 = 1_000_000;
  await g.failed('A', t0); // A 只錯一次
  const later = t0 + FAIL_WINDOW_MS + 1;
  for (let i = 0; i < FAIL_MAX; i++) await g.failed('L', later + i); // L 在 A 過期之後被鎖
  await g.failed('C', t0 + FAIL_WINDOW_MS + 20); // A 的紀錄已過 15 分鐘，觸發清理；L 仍在鎖定中
  assert.equal(st.m.has('login:A'), false, '過期紀錄應被清掉');
  assert.equal(st.m.has('login:L'), true, '還在鎖定中的紀錄要保留');
  assert.equal((await g.gate('L', t0 + FAIL_WINDOW_MS + 30)).locked, true);
});

test('舊版全域紀錄（login）不會再鎖人，會被移除', async () => {
  const st = memStorage();
  const now = 2_000_000;
  st.m.set('login', { fails: [], lockedUntil: now + LOCK_MS }); // 舊版：全域鎖定中
  const g = loginGuard(st);
  assert.equal((await g.gate('X', now)).locked, false);
  assert.equal((await g.failed('X', now)).locked, false);
  assert.equal(st.m.has('login'), false);
});

test('來源紀錄總數有上限，超過就淘汰最久沒動過的', async () => {
  const st = memStorage();
  const g = loginGuard(st);
  const t0 = 1_000_000;
  for (let i = 0; i < MAX_SOURCES + 50; i++) await g.failed('ip' + i, t0 + i);
  const keys = (await st.list({ prefix: 'login:' })).map(([k]) => k);
  assert.equal(keys.length, MAX_SOURCES);
  assert.equal(st.m.has('login:ip0'), false); // 最舊的被淘汰
  assert.equal(st.m.has('login:ip' + (MAX_SOURCES + 49)), true); // 最新的保留
});

// 用真正的 loginGuard 接上假的 Durable Object，跑整個登入 API
function fakeEnv({ limiter = true, storage = memStorage(), keys = [] } = {}) {
  const g = loginGuard(storage);
  const store = { loginGate: (k) => g.gate(k), loginFailed: (k) => g.failed(k), loginOk: (k) => g.ok(k) };
  const env = {
    ALLOWED_ORIGIN: 'https://gghihi.github.io', APP_PASSWORD: 'right-pw', SESSION_SECRET: 'sec',
    STORE: { idFromName: () => 'x', get: () => store },
  };
  if (limiter) env.LOGIN_LIMITER = { limit: async ({ key }) => { keys.push(key); return { success: true }; } };
  return env;
}
const login = (env, password, ip = '198.51.100.1') => handler.fetch(new Request('https://w.example/api/login', {
  method: 'POST', headers: { Origin: 'https://gghihi.github.io', 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify({ password }),
}), env, {});

test('沒有 LOGIN_LIMITER 綁定就拒絕登入，不默默放行', async () => {
  const r = await login(fakeEnv({ limiter: false }), 'right-pw');
  assert.equal(r.status, 503);
});

test('A 來源錯 10 次被鎖（連正確密碼也 429），B 來源仍能用正確密碼登入', async () => {
  const env = fakeEnv();
  const A = '198.51.100.1', B = '203.0.113.9';
  for (let i = 0; i < FAIL_MAX - 1; i++) assert.equal((await login(env, 'wrong', A)).status, 401);
  assert.equal((await login(env, 'wrong', A)).status, 429); // A 第 10 次錯：鎖定
  assert.equal((await login(env, 'right-pw', A)).status, 429); // A 連正確密碼也不收
  assert.equal((await login(env, 'right-pw', B)).status, 200); // B 不受影響
  assert.ok((await (await login(env, 'wrong', B)).json()).error); // B 錯一次只是 401
  assert.equal((await login(env, 'wrong', B)).status, 401);
});

test('IPv6：同一個 /64 的位址共用一個鎖定，另一段 /64 不受影響', async () => {
  const env = fakeEnv();
  for (let i = 0; i < FAIL_MAX; i++) await login(env, 'wrong', '2001:db8:1:2:aaaa::1');
  assert.equal((await login(env, 'right-pw', '2001:db8:1:2:bbbb::9')).status, 429); // 同一段，換位址仍被鎖
  assert.equal((await login(env, 'right-pw', '2001:db8:1:3::1')).status, 200); // 別段正常
});

test('限速器用的是同一把來源鍵（IPv6 取 /64）', async () => {
  const keys = [];
  const env = fakeEnv({ keys });
  await login(env, 'right-pw', '2001:db8:1:2:cccc::5');
  await login(env, 'right-pw');
  assert.deepEqual(keys, ['2001:db8:1:2::/64', '198.51.100.1']);
});
