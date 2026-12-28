// 後端入口：請求處理在 handler.js，提醒儲存在 store.js
import handler from './handler.js';
export { Store } from './store.js';

export default {
  fetch: handler.fetch,
  // 定時（wrangler.toml 的 crons）：查秘書匯報有沒有新的，有就推播給所有已登記的裝置
  async scheduled(event, env, ctx) {
    if (!env.STORE) return;
    ctx.waitUntil(env.STORE.get(env.STORE.idFromName('main')).checkBriefs());
  },
};
