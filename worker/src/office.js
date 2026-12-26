// 辦公室自動打勾：POST /api/office/done，只做一件事——把任務庫裡一筆任務的「已完成」勾起來。
// 由電腦上的伺服器呼叫（沒有網頁來源 Origin），所以不走一般的登入和來源檢查：
// 只認 OFFICE_DONE_KEY（Cloudflare 的 secret），這把金鑰只能用在這一條路由，登入通行證不能用。
// 不回 CORS 標頭；帶 Origin 的請求一律拒絕（網頁不應該用這條路由）。
// 失敗限速用 LOGIN_LIMITER，鍵加上 'office-fail:' 前綴；只有「失敗」才計數，正確的金鑰不會被擋。
import { setTaskDone, NOT_TASK_MSG } from './calendar.js';
import { sourceKey } from './loginguard.js';

const enc = new TextEncoder();
const MAX_BODY = 500;
const ID_RE = /^([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})$/i;

function reply(data, status) {
  // 不帶任何 CORS 標頭，瀏覽器拿不到內容
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

// 固定時間比較：兩邊先各自做 SHA-256（長度固定），再逐位元比，不因長度或內容差異而早退
async function sameKey(given, expected) {
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(given)), crypto.subtle.digest('SHA-256', enc.encode(expected))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// 把 body 整理成 32 碼的頁面 id；不合格回 null
export function normalizeId(id) {
  if (typeof id !== 'string') return null;
  const m = id.match(ID_RE);
  return m ? m.slice(1).join('').toLowerCase() : null;
}

export async function officeDone(req, env) {
  if (req.method !== 'POST') return reply({ error: '不支援這個方法' }, 405);
  if (req.headers.get('Origin') !== null) return reply({ error: '不允許的來源' }, 403);
  if (!env.OFFICE_DONE_KEY) return reply({ error: '辦公室打勾功能還沒設定金鑰' }, 503);
  if (!env.LOGIN_LIMITER) return reply({ error: '失敗限速沒有設定，暫時不接受' }, 503);

  const auth = req.headers.get('Authorization') || '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!given || !(await sameKey(given, env.OFFICE_DONE_KEY))) {
    // 只有失敗才消耗限速額度；超過就回 429（正確的金鑰仍然會被接受，見上面的註解）
    const { success } = await env.LOGIN_LIMITER.limit({ key: 'office-fail:' + sourceKey(req.headers.get('CF-Connecting-IP')) });
    return success ? reply({ error: '金鑰不對' }, 401) : reply({ error: '失敗次數太多，請一分鐘後再試' }, 429);
  }

  const len = Number(req.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) return reply({ error: '資料不合格' }, 400);
  let body;
  try { body = await req.json(); } catch { return reply({ error: '資料不合格' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'id')) return reply({ error: '資料不合格' }, 400);
  const id = normalizeId(body.id);
  if (!id) return reply({ error: '資料不合格' }, 400);

  try {
    await setTaskDone(env, id, true);
    return reply({ ok: true }, 200);
  } catch (e) {
    if (e.message === NOT_TASK_MSG) return reply({ error: '這不是任務庫裡的任務' }, 404);
    if (e.status === 404) return reply({ error: '找不到這一筆任務' }, 404);
    if (e.status) { console.log('office done notion', e.status, e.code || ''); return reply({ error: 'Notion 暫時回報錯誤，請稍後再試' }, 502); }
    if (e.message === '任務庫還沒設定') return reply({ error: '任務庫還沒設定' }, 503);
    console.log('office done error');
    return reply({ error: '內部錯誤' }, 500);
  }
}
