// 登入防護：按「來源」分開計數與鎖定。
// 來源＝CF-Connecting-IP（呼叫者的網路位址）。IPv4 照原樣用；IPv6 只取前 64 位元（/64），
// 因為同一台機器通常拿到整段 /64 的位址，若逐一位址計算，攻擊者換位址就能繞過。
// 規則：同一來源 15 分鐘內密碼錯 10 次，該來源鎖定 15 分鐘；其他來源不受影響，正確密碼照常可登入。
// 登入成功只清掉該來源自己的紀錄。過期的紀錄會順手清掉，總筆數也有上限（MAX_SOURCES），不會無限增長。
// 舊版的全域紀錄（儲存鍵名 'login'）會被直接刪除，不再用來鎖人。
// 這裡只放純計算與「儲存空間介面」（get/put/delete/list，和 Durable Object 的 storage 相同），方便用假的儲存空間測試。
// 每個來源的「每分鐘 5 次」另由 Cloudflare 的 LOGIN_LIMITER 擋（同樣使用這個來源鍵）。
export const FAIL_MAX = 10;
export const FAIL_WINDOW_MS = 15 * 60000;
export const LOCK_MS = 15 * 60000;
export const MAX_SOURCES = 1000; // 同時保留的來源紀錄上限，超過就淘汰最久沒動過的
const PREFIX = 'login:';
const LEGACY_KEY = 'login'; // 舊版全域紀錄

/** 把 CF-Connecting-IP 轉成「來源鍵」：IPv4 原樣；IPv6 取前 64 位元並寫成 'xxxx:xxxx:xxxx:xxxx::/64' */
export function sourceKey(ip) {
  const s = String(ip || '').trim().toLowerCase();
  if (!s) return 'unknown';
  if (!s.includes(':')) return s; // IPv4 或其他
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); // IPv4 包成 IPv6 的寫法
  if (mapped) return mapped[1];
  const parts = s.split('::');
  if (parts.length > 2) return s; // 不合法，照原樣
  const part = (x) => (x ? x.split(':') : []);
  let groups;
  if (parts.length === 2) {
    const head = part(parts[0]), tail = part(parts[1]);
    const fill = 8 - head.length - tail.length;
    if (fill < 0) return s;
    groups = [...head, ...Array(fill).fill('0'), ...tail];
  } else {
    groups = part(s);
  }
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{0,4}$/.test(g))) return s;
  return groups.slice(0, 4).map((g) => parseInt(g || '0', 16).toString(16)).join(':') + '::/64';
}

/** 現在是否鎖定：s＝{ fails:[時間], lockedUntil }，回傳 { locked, until } */
export function lockState(s, now = Date.now()) {
  if (s?.lockedUntil && s.lockedUntil > now) return { locked: true, until: s.lockedUntil };
  return { locked: false, until: 0 };
}

/** 記下一次失敗，回傳新的狀態（超過上限就鎖定，計數清空）。鎖定中不變。 */
export function recordFail(s, now = Date.now()) {
  if (s?.lockedUntil && s.lockedUntil > now) return { fails: [], lockedUntil: s.lockedUntil };
  const fails = (s?.fails || []).filter((t) => t > now - FAIL_WINDOW_MS).concat(now);
  if (fails.length >= FAIL_MAX) return { fails: [], lockedUntil: now + LOCK_MS };
  return { fails, lockedUntil: 0 };
}

/** 清掉過期的來源紀錄（計數都已過期、也沒有鎖定），並移除舊版全域紀錄；超過上限就淘汰最久沒動過的 */
async function prune(storage, now) {
  await storage.delete(LEGACY_KEY);
  const alive = [];
  for (const [k, s] of await storage.list({ prefix: PREFIX })) {
    const fails = (s?.fails || []).filter((t) => t > now - FAIL_WINDOW_MS);
    const locked = s?.lockedUntil > now;
    if (!fails.length && !locked) { await storage.delete(k); continue; }
    alive.push({ k, last: Math.max(0, s?.lockedUntil || 0, ...fails) });
  }
  if (alive.length > MAX_SOURCES) {
    alive.sort((a, b) => a.last - b.last);
    for (const { k } of alive.slice(0, alive.length - MAX_SOURCES)) await storage.delete(k);
  }
}

/** 依儲存空間建立「按來源計數」的登入防護。storage 介面同 Durable Object 的 ctx.storage。 */
export function loginGuard(storage) {
  return {
    /** 這個來源現在是否被鎖 */
    async gate(key, now = Date.now()) { return lockState(await storage.get(PREFIX + key), now); },
    /** 這個來源密碼錯誤一次；回傳最新狀態（可能剛被鎖） */
    async failed(key, now = Date.now()) {
      const next = recordFail(await storage.get(PREFIX + key), now);
      await storage.put(PREFIX + key, next);
      await prune(storage, now);
      return lockState(next, now);
    },
    /** 登入成功：只清掉這個來源自己的紀錄 */
    async ok(key) { await storage.delete(PREFIX + key); },
  };
}
