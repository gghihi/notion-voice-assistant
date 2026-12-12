// 推播訂閱與準時提醒
import { sendPush } from './webpush.js';

export async function saveSubscription(env, sub) {
  const endpoint = sub?.endpoint, p256dh = sub?.keys?.p256dh, auth = sub?.keys?.auth;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 1000) return false;
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) return false;
  await env.DB.prepare('INSERT INTO push_subs (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth')
    .bind(endpoint, p256dh, auth, Date.now()).run();
  return true;
}

export async function addReminder(env, { title, remindAt, eventAt, pageUrl }) {
  await env.DB.prepare('INSERT INTO reminders (title, remind_at, event_at, page_url) VALUES (?, ?, ?, ?)')
    .bind(title, remindAt, eventAt, pageUrl || null).run();
}

export async function pushAll(env, message) {
  const { results } = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subs').all();
  let ok = 0;
  for (const sub of results) {
    const r = await sendPush(sub, message, env);
    if (r === 'ok') ok++;
    if (r === 'gone') await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(sub.endpoint).run();
  }
  console.log('push all', JSON.stringify({ devices: results.length, ok, title: message.title }));
  return { devices: results.length, ok };
}

// 只推給某一台裝置（例如「正在跑 AI 的那支手機」）；必須是已經登記過的推播地址
export async function pushTo(env, endpoint, message) {
  if (typeof endpoint !== 'string' || !endpoint) return 'none';
  const { results } = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subs WHERE endpoint = ?').bind(endpoint).all();
  if (!results.length) { console.log('push to: 這台裝置沒登記'); return 'none'; }
  const r = await sendPush(results[0], message, env);
  console.log('push to', r, message.title);
  if (r === 'gone') await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(endpoint).run();
  return r;
}

function hhmm(ts) {
  const t = new Date(ts + 8 * 3600000);
  return String(t.getUTCHours()).padStart(2, '0') + ':' + String(t.getUTCMinutes()).padStart(2, '0');
}

// 提醒內容的時間：整天的任務（記成當天 00:00）顯示日期，其他顯示幾點
export function whenText(eventAt, now = Date.now()) {
  const t = new Date(eventAt + 8 * 3600000);
  const day = (t.getUTCMonth() + 1) + '/' + t.getUTCDate();
  const today = new Date(now + 8 * 3600000);
  const sameDay = t.getUTCFullYear() === today.getUTCFullYear() && t.getUTCMonth() === today.getUTCMonth() && t.getUTCDate() === today.getUTCDate();
  if (hhmm(eventAt) === '00:00') return (sameDay ? '今天' : day) + ' 的任務';
  return (sameDay ? '' : day + ' ') + hhmm(eventAt) + ' 的行程';
}

// 每分鐘由 Cloudflare 叫一次：把到時間的提醒送出去
export async function runDueReminders(env, now = Date.now()) {
  const { results } = await env.DB.prepare('SELECT id, title, event_at, page_url FROM reminders WHERE sent = 0 AND remind_at <= ? ORDER BY remind_at LIMIT 20').bind(now).all();
  for (const r of results) {
    // 先標記已送，避免下一分鐘重複發
    const { meta } = await env.DB.prepare('UPDATE reminders SET sent = 1 WHERE id = ? AND sent = 0').bind(r.id).run();
    if (!meta.changes) continue;
    await pushAll(env, { title: '⏰ ' + r.title, body: whenText(r.event_at, now), url: r.page_url || '', tag: 'reminder-' + r.id });
  }
  // 清掉 30 天前送過的紀錄
  await env.DB.prepare('DELETE FROM reminders WHERE sent = 1 AND remind_at < ?').bind(now - 30 * 86400000).run();
  return results.length;
}

export async function nextReminderAt(env) {
  const { results } = await env.DB.prepare('SELECT MIN(remind_at) AS at FROM reminders WHERE sent = 0').all();
  return results[0]?.at ?? null;
}
