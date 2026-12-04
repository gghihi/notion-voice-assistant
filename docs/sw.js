// 讓 APP 可以加入主畫面。不快取任何資料，只快取畫面檔案。
const VERSION = 88;
const CACHE = 'shell-v' + VERSION;
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'config.js', 'fields.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'logo.png', 'theme.js', 'sound.js', 'guide.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // 後端請求不經過快取
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});

// 收到推播 → 顯示通知（APP 沒開也會顯示）
// 「AI 做完了」的通知：只有使用者「正盯著 APP 操作」（視窗有焦點）才不跳；
// 拉下通知欄、鎖螢幕、切到別的 APP 都會跳（快顯視窗＋鎖定畫面＋未讀標記）
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch {}
  e.waitUntil((async () => {
    if (String(m.tag || '').startsWith('ai-')) {
      const wins = await clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (wins.some((w) => w.focused && w.visibilityState === 'visible')) return;
    }
    await self.registration.showNotification(m.title || 'Notion 請助手🫰', {
      body: m.body || '', tag: m.tag, data: { url: m.url || '' },
      icon: 'icon-192.png', badge: 'icon-192.png',
      renotify: !!m.tag, // 同一種通知再來一次也要再響、再跳出來
      requireInteraction: true, silent: false, vibrate: [200, 100, 200],
    });
    // 主畫面圖示上的未讀數字（手機支援才有）
    try { const n = (await self.registration.getNotifications()).length; await self.navigator.setAppBadge?.(n); } catch {}
  })());
});
// 點通知 → 打開 Notion 那一筆（只允許 notion 網址）；不然回到已經開著的 APP（沒開才開新的）
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  try { self.navigator.clearAppBadge?.(); } catch {}
  const url = e.notification.data && e.notification.data.url;
  if (url && /^https:\/\/(www\.|app\.)?notion\.(so|com)\//.test(url)) { e.waitUntil(clients.openWindow(url)); return; }
  e.waitUntil((async () => {
    const wins = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((x) => x.url.startsWith(self.registration.scope));
    if (w) return w.focus();
    return clients.openWindow(self.registration.scope);
  })());
});
