// 登入鎖定時回傳剩餘分鐘（畫面會顯示）；用假的 Durable Object 和假的限速器，不碰真的資料
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/handler.js';

const ORIGIN = 'https://gghihi.github.io';
function fakeEnv(gate, failed) {
  return {
    ALLOWED_ORIGIN: ORIGIN,
    APP_PASSWORD: 'x', SESSION_SECRET: 'y',
    LOGIN_LIMITER: { limit: async () => ({ success: true }) },
    STORE: { idFromName: () => 'main', get: () => ({ loginGate: async () => gate, loginFailed: async () => failed, loginOk: async () => {} }) },
  };
}
const login = (env) => worker.fetch(new Request('https://api.example.com/api/login', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' }, body: JSON.stringify({ password: 'wrong' }) }), env, {});

test('該來源鎖定中：429 回傳約幾分鐘後再試（剩 10 分鐘就顯示 10）', async () => {
  const until = Date.now() + 10 * 60000;
  const r = await login(fakeEnv({ locked: true, until }, { locked: false, until: 0 }));
  assert.equal(r.status, 429);
  const j = await r.json();
  assert.equal(j.retryMinutes, 10);
  assert.match(j.error, /約 10 分鐘後再試/);
  assert.equal(j.until, until);
});
test('剛好第 10 次錯誤就鎖定：429 顯示 15 分鐘', async () => {
  const until = Date.now() + 15 * 60000;
  const r = await login(fakeEnv({ locked: false, until: 0 }, { locked: true, until }));
  const j = await r.json();
  assert.equal(r.status, 429);
  assert.match(j.error, /約 15 分鐘後再試/);
});
test('快要解鎖的剩餘不到一分鐘，仍顯示 1 分鐘（不會顯示 0）', async () => {
  const r = await login(fakeEnv({ locked: true, until: Date.now() + 5000 }, { locked: false, until: 0 }));
  const j = await r.json();
  assert.equal(j.retryMinutes, 1);
});
