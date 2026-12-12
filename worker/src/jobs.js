// AI 背景工作：寫筆記、聽寫逐字稿這種要 1～2 分鐘的事，交給 Store 的鬧鐘（alarm）在後端做完。
// 這樣手機鎖螢幕、切到別的 APP、連線被切斷都沒關係：做完會推播通知，APP 回來再拿結果。
import { aiWriteNote, cleanNoteDraft, aiTranscript, aiNotice } from './ai.js';
import { pushTo } from './reminders.js';

export const JOB_KEEP = 6 * 3600000; // 結果保留 6 小時

const DONE_MSG = {
  note: (t) => ({ title: '✨ AI 整理好了', body: `「${t}」的筆記草稿寫好了，回來看看、存起來吧` }),
  transcript: (t) => ({ title: '📜 逐字稿好了', body: `「${t}」的逐字稿聽寫完成，回來看看吧` }),
};

/** 真正做 AI 的部分；回傳要給 APP 的結果，失敗就丟出錯誤 */
export async function runJob(env, job) {
  if (job.kind === 'note') {
    const raw = await aiWriteNote(env, job.args);
    return { draft: cleanNoteDraft(raw, job.args.sections) };
  }
  if (job.kind === 'transcript') {
    const lines = await aiTranscript(env, job.args.video);
    if (!lines.length) throw Object.assign(new Error('AI 沒聽出內容，可以等一下再試'), { plain: true });
    return { lines };
  }
  throw Object.assign(new Error('不認得的工作'), { plain: true });
}

/** 把錯誤變成給使用者看的白話 */
export function jobErrorText(e, kind) {
  if (e?.plain) return e.message;
  if (e?.kind) {
    if (kind === 'transcript' && e.detail === 'timeout') return '影片太長，AI 來不及聽完，可以等一下再試';
    return aiNotice(e) || 'AI 小幫手已關閉';
  }
  return 'AI 整理時發生錯誤，請再試一次';
}

/** 做完（或失敗）後推播給發起的那支手機；使用者按了停止就不推 */
export async function notifyJob(env, job) {
  if (!job.notify || job.status === 'cancelled') return;
  const t = String(job.title || '').slice(0, 30);
  const msg = job.status === 'done'
    ? DONE_MSG[job.kind](t)
    : { title: '😢 AI 沒有完成', body: `「${t}」：${job.error || '發生錯誤'}，回 APP 再試一次` };
  try { await pushTo(env, job.notify, { url: '', tag: 'ai-done', ...msg }); } catch (e) { console.log('notify', e.message); }
}
