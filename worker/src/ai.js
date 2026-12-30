// AI 小幫手（Google Gemini 免費額度）
// 透過「呱咩小窩帳」的 Gemini 轉送站（在美國，避開香港機房不能用 Gemini 的問題）。
// 金鑰只存在轉送站，這個後端碰不到。AI 失敗或額度用完時，一律退回不用 AI 的做法。
import { twIso } from './when.js';

export class AiError extends Error {
  constructor(kind, detail = '') { super('ai_' + kind); this.kind = kind; this.detail = detail; } // kind: quota（額度用完）/ off / fail
}

async function callModel(env, model, prompt, fast = true, opts = {}) {
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [...(opts.parts || []), { text: prompt }] }],
    // 分類、取標題這種小事不需要「先想一想」，關掉可以快好幾秒
    generationConfig: { temperature: 0.2, responseMimeType: opts.text ? 'text/plain' : 'application/json', maxOutputTokens: opts.maxTokens || 600, ...(fast ? { thinkingConfig: { thinkingBudget: 0 } } : {}), ...(opts.lowMedia ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : {}) },
  });
  const path = `/v1beta/models/${model}:generateContent`;
  const signal = AbortSignal.timeout ? AbortSignal.timeout(opts.timeout || 8000) : undefined;
  const res = env.GEMINI_PROXY
    ? await env.GEMINI_PROXY.fetch('https://gemini' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal })
    : await fetch('https://generativelanguage.googleapis.com' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY || '' }, body, signal });
  if (res.status === 429) throw new AiError('quota');
  if (!res.ok) throw new AiError('fail', String(res.status));
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  if (opts.text) { if (!text.trim()) throw new AiError('fail', 'empty'); return text; } // 逐字稿：直接回傳文字（太長被截斷也還能用前面的部分）
  try { return JSON.parse(text.replace(/^```(json)?|```$/g, '').trim()); } catch { throw new AiError('fail', 'format'); }
}

/** 先試主要模型，失敗再試備用模型；兩個都額度用完就回報 quota */
export async function askGemini(env, prompt, opts = {}) {
  if (env.AI_ENABLED === '0') throw new AiError('off');
  if (env.AI_SIMULATE_QUOTA === '1') throw new AiError('quota'); // 測試「額度用完」用
  let quota = false, detail = 'no_model';
  for (const model of [env.GEMINI_MODEL, env.GEMINI_FALLBACK_MODEL].filter(Boolean)) {
    try {
      try {
        try { return await callModel(env, model, prompt, true, opts); }
        catch (e) { // Google 太忙（503）：等一下再試一次
          if (e.kind === 'fail' && e.detail === '503') { await new Promise((r) => setTimeout(r, 1500)); return await callModel(env, model, prompt, true, opts); }
          throw e;
        }
      }
      catch (e) { if (e.kind === 'fail' && e.detail === '400') return await callModel(env, model, prompt, false, opts); throw e; } // 不接受「不思考」設定就照一般方式
    }
    catch (e) {
      if (e.kind === 'quota') quota = true;
      detail = e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timeout' : e.detail || e.message;
    }
  }
  throw new AiError(quota ? 'quota' : 'fail', detail);
}

export const aiNotice = (e) => (e?.kind === 'quota' ? 'AI 今天的免費額度用完了，先用一般方式處理（其他功能照常）'
  : e?.kind === 'off' ? null : `AI 暫時沒回應（${e?.detail || e?.message || '未知'}），先用一般方式處理`);

// 只保留真的存在的選項，避免 AI 自己發明
function pick(value, field) {
  if (!field?.options) return undefined;
  const set = new Set(field.options);
  if (field.type === 'select') return typeof value === 'string' && set.has(value) ? value : undefined;
  if (field.type === 'multi_select' && Array.isArray(value)) {
    const out = [...new Set(value.filter((v) => typeof v === 'string' && set.has(v)))].slice(0, 6);
    return out.length ? out : undefined;
  }
}
export function filterSuggestions(raw, fields, allow) {
  const props = {};
  for (const name of allow) {
    const f = fields.find((x) => x.name === name);
    const v = pick(raw?.[name], f);
    if (v !== undefined) props[name] = v;
  }
  return props;
}
// 使用者規定（2026-12-28 改）：只有內容跟「讓 AI 學習的 skill／技能」有關（Claude skill、SKILL.md、教 AI 新技能、AI agent 的技能設定）
// 才在關鍵字加「skill」。人類學技能的文章、職涯講座、活動、新聞，只是標題有「技能」兩個字，不可加。
// 判斷交給 AI 看語意（提示詞有正反例）；程式只做兩道窄保險，不再看到「技能」就加：
//   1) 明確的 AI skill 字樣（SKILL.md、Claude/Agent skill…）AI 漏標時補上
//   2) 文字裡完全沒有英文 skill、也沒有 AI 技能的明確字樣，但 AI 標了 skill → 拿掉（多半是只有「技能」兩字的誤判）
const SKILL_FIELDS = ['關鍵字', '專案領域關鍵字'];
const AI_SKILL_RE = /SKILL\.md|\b(claude|agent|gpt|gemini|codex|mcp|ai)[\s-]*(code\s*)?skills?\b|\bclaude\b[^\n]{0,20}\bskills?\b|\bskills?\b[^\n]{0,12}\b(claude|agent|codex)\b|(教|訓練|讓)\s*(AI|Claude|模型|代理)[^\n]{0,8}(技能|skill)|(agent|代理|claude|模型)[^\n。，,]{0,6}技能/i;
export const isSkillText = (text) => AI_SKILL_RE.test(String(text || ''));
const SKILL_RULE = `【skill 規定】只有內容跟「讓 AI 學習的 skill／技能」有關（Claude skill、SKILL.md、教 AI 新技能、AI agent 的技能設定）時，「關鍵字」類欄位才可選「skill」（選項裡有就選，大小寫照選項寫法，例如 Skill）。
人類學習技能的文章（例：20 小時學會新技能）、職涯講座（例：【職涯講座】AI 職場力大進化：打造未來競爭力的關鍵技能）、活動、新聞，即使標題有「技能」兩個字，也不可選 skill。請看內容語意，不要只看字面。`;
const isSkillOpt = (o) => String(o).trim().toLowerCase() === 'skill';
export function ensureSkill(props, fields, text) {
  const t = String(text || '');
  const strong = isSkillText(t);
  const hasWord = /skill/i.test(t);
  for (const name of SKILL_FIELDS) {
    const f = fields.find((x) => x.name === name);
    if (f?.type !== 'multi_select') continue;
    const cur = props[name] || [];
    if (strong) {
      const opt = (f.options || []).find(isSkillOpt);
      if (opt && !cur.includes(opt)) props[name] = [opt, ...cur].slice(0, 6); // 放最前面，不會被上限擠掉
    } else if (!hasWord && cur.some(isSkillOpt)) {
      props[name] = cur.filter((o) => !isSkillOpt(o));
    }
  }
  return props;
}
const optionsText = (fields, allow) => allow.map((n) => fields.find((f) => f.name === n)).filter((f) => f?.options?.length)
  .map((f) => `「${f.name}」（${f.type === 'select' ? '單選' : '可複選'}）可用選項：${JSON.stringify(f.options)}`).join('\n');

/** 任務：從一句話抓出事情、時間、行動種類 */
export async function aiTask(env, text, fields, now = Date.now()) {
  const allow = ['行動種類'];
  const prompt = `你是行程助理。現在是台灣時間 ${twIso(now)}（星期${'日一二三四五六'[new Date(now + 8 * 3600000).getUTCDay()]}）。
使用者說：「${text}」
${TITLE_RULE}
請回傳 JSON：{"title": 要做的事（照標題規則）, "at": 開始時間（ISO 8601，帶 +08:00；聽不出時間就給 null，不要猜）, "行動種類": 從選項挑一個，不確定就 null}
${optionsText(fields, allow)}`;
  const r = await askGemini(env, prompt);
  const at = typeof r?.at === 'string' ? Date.parse(r.at) : NaN;
  return {
    title: typeof r?.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 200) : null,
    at: Number.isFinite(at) ? at : null,
    props: filterSuggestions(r, fields, allow),
  };
}

const TITLE_RULE = `標題規則：去掉時間詞（今天、明天、下週三、晚上…）和動作／語氣詞（規劃、要做、想要、記得、幫我…），只留下事情或作品本身的名稱，英文縮寫可整理大小寫。
例：「明天規劃s2 ep.1 錄yee集少一集」→「S2 EP.1 錄yee集少一集」；「下週想拍一支街訪影片問路人開心的事」→「街訪影片：路人的開心小事」。`;

const SUGGEST = {
  projects: { allow: ['種類', '專案領域關鍵字'], role: '專案企劃', wantTitle: true, date: '執行日期', kind: true },
  knowledge: { allow: ['關鍵字', '課堂筆記類別', '書筆記類別', '重要度'], role: '知識整理', wantTitle: false },
};

/** 專案／知識庫：建議標題與分類（只從現有選項挑） */
export async function aiSuggest(env, db, text, fields, now = Date.now(), opts = {}) {
  const cfg = { ...SUGGEST[db], ...(opts.wantTitle ? { wantTitle: true } : {}) };
  if (!SUGGEST[db]) throw new AiError('off');
  const keys = cfg.allow.map((n) => `"${n}": ${fields.find((f) => f.name === n)?.type === 'select' ? '一個選項或 null' : '選項陣列（最多 5 個，沒適合的就 []）'}`).join(', ');
  const dateKey = cfg.date && fields.some((f) => f.name === cfg.date) ? cfg.date : null;
  const prompt = `你是${cfg.role}助理，幫使用者整理 Notion 資料。現在是台灣時間 ${twIso(now)}。
內容：「${text.slice(0, 3000)}」
請回傳 JSON：{${cfg.kind ? '"kind": 這是「專案」（有目標、要完成的一件事）還是「節目」（固定播出的影片／廣播／podcast 系列或其中一集），只能填 "專案" 或 "節目", ' : ''}${cfg.wantTitle ? '"title": 標題（25 字內）, ' : ''}${dateKey ? `"${dateKey}": 內容提到的日期（YYYY-MM-DD，沒提到就 null）, ` : ''}${keys}}
${cfg.wantTitle ? (db === 'knowledge' ? '標題規則：依影片內文的重點，寫一個讓人一看就知道在講什麼的標題，不要照抄開頭、不要 hashtag。例：內文在講「AI 做的網站常見的 12 種被攻擊方式與檢查清單」→「AI 做的網站常見的 12 個資安漏洞」。' : TITLE_RULE) + '\n' : ''}分類只能從下列選項挑，不要自己發明；不確定就留空。
${SKILL_RULE}
${optionsText(fields, cfg.allow)}`;
  // 知識庫要從幾百個關鍵字裡挑、還要讀整篇內文取標題，給它多一點時間
  const r = await askGemini(env, prompt, { timeout: 20000, maxTokens: 800 });
  const props = ensureSkill(filterSuggestions(r, fields, cfg.allow), fields, text + ' ' + (typeof r?.title === 'string' ? r.title : ''));
  if (dateKey && typeof r?.[dateKey] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r[dateKey])) props[dateKey] = r[dateKey];
  return {
    ...(cfg.kind ? { kind: r?.kind === '節目' ? '節目' : '專案' } : {}),
    title: cfg.wantTitle && typeof r?.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 100) : null,
    props,
  };
}

/**
 * AI 撰寫筆記：照這一頁的範本格式寫草稿。
 * YouTube 直接把影片交給 Gemini 看；IG／Threads 用貼文內文。
 * sections：[{ id, text, preset }]；回傳 { [段落id]: items 或 { text } }
 */
export async function aiWriteNote(env, { title, video, caption, sections, hint, transcript }) {
  // 有逐字稿就把逐字稿交給 AI，不用再看一次影片（快很多也省額度）
  const tr = typeof transcript === 'string' ? transcript.trim().slice(0, 40000) : '';
  // 使用者在 AI 模式對單一段落打的字／說的話
  const said = sections.filter((s) => s.notes).map((s) => `段落「${s.text}」使用者的想法：「${String(s.notes).slice(0, 1500)}」`).join('\n');
  const hasPoint = sections.some((s) => s.preset === 'point');
  const spec = sections.map((s) => s.preset === 'point'
    ? `"${s.id}": 段落「${s.text}」→ 完整文章，用重點陣列呈現 [{"title": 重點標題（H2，一看就知道這段在講什麼）, "summary": 這個重點的收束（一兩句）, "subs": [{"title": 小重點標題（H3）, "text": 這一小段的完整說明（通順的段落，可多行；教學內容照操作順序寫清楚步驟）}]}]。重點數量依內容決定（通常 3～8 個），每個重點 1～5 個小重點；第一個重點負責開頭切入（這支影片在討論什麼），重點之間要有合理的順序與銜接`
    : s.preset === 'qa'
      ? `"${s.id}": 段落「${s.text}」→ 重點問答陣列 [{"q": 問題, "a": 答案}]。${hasPoint ? '針對上面文章的每一個重點' : '找出內容的所有重點，針對每一個重點'}各出至少 3 題，問題的性質或內容不可重複，問題要言簡意賅；不用標示屬於哪個重點，依重點順序排列；答案只能根據原始筆記，不可擴充、改編或加入外部資訊，筆記中沒有足夠資訊回答就寫「此處需要補充資料」`
      : s.preset === 'summary'
        ? `"${s.id}": 「📌 總結」框 → {"text": 全文總結：用 2～4 句收束整份筆記的核心觀點與最重要的收穫，只根據原始筆記，不要重複列出每個重點}`
        : `"${s.id}": 段落「${s.text}」→ {"text": 這一段要寫的內容（通順的段落，可多行）}`).join('\n');
  const prompt = `你是一位專業的文章編輯、內容企劃與文字整理顧問，用繁體中文（台灣用語）幫使用者把影片整理成筆記。
下面的「原始筆記」包含：影片內容${tr ? '（逐字稿）' : caption ? '（貼文內文）' : ''}，以及使用者自己寫的想法。

【原始筆記】
影片標題：「${title || ''}」
${caption ? `貼文內文：「${caption.slice(0, 2500)}」\n` : ''}${tr ? `影片逐字稿（[分:秒] 是時間點）：\n${tr}\n` : ''}${said ? said + '\n' : ''}${hint ? `\n【使用者的交代】（文章用途、風格、讀者或其他要求；也可能包含他的想法）\n「${String(hint).slice(0, 1500)}」\n` : ''}
【整理方法】請先在心裡完成以下步驟，不要把過程寫出來，只回傳最後的 JSON：
1. 理解與分析：這份內容主要在討論什麼主題、核心觀點是什麼；哪些內容彼此相關可以放在同一段、哪些重複可以合併、哪些順序混亂要重新排列、哪些還沒說清楚、哪些與主題無關。
2. 建立架構：依內容規劃重點（H2）與小重點（H3）的順序與邏輯關係，架構必須以原始筆記為基礎，不要為了看起來豐富加入無關內容。
3. 整理與補強：保留所有有價值的觀點與資訊；合併重複或意思相近的內容；修正不完整、不通順的句子；調整順序並補上必要的銜接；把過於簡短的想法整理成容易理解的說明。
4. 依用途調整：使用者有交代就照交代；沒有就自己判斷——教學型照實際操作順序、把步驟說清楚、不省略前置資訊；知識型優先解釋概念與原理、循序理解；心得型保留個人觀察與思考、不要寫成正式報告。
寫作原則：保留核心想法與立場；不要只是逐條排列，要重新組織成連貫的內容；每段都有明確目的、避免重複；語言自然易懂，不堆砌形容詞或空泛句子；使用者寫的個人經驗照原意保留，不增加不存在的經歷；數據、引用、專有名詞不擅自修改；不確定或缺少的資訊不要猜測或編造，直接寫「此處需要補充資料」。
使用者有寫想法的段落，要以他的想法為主來整理（可以補充影片內容）。

回傳 JSON，鍵是段落編號：
${spec}`;
  if (tr) return askGemini(env, prompt, { timeout: 90000, maxTokens: 12000 });
  // 長影片：低畫質、每 5 秒看一張畫面（聲音照常完整聽），快很多也省額度
  const parts = video?.platform === 'YouTube' ? [{ file_data: { file_uri: video.url, mime_type: 'video/*' }, video_metadata: { fps: 0.2 } }] : [];
  try {
    return await askGemini(env, prompt, { parts, timeout: 90000, maxTokens: 12000, lowMedia: true });
  } catch (e) {
    if (!parts.length || e.kind === 'quota' || e.kind === 'off') throw e;
    // 影片太長或看不了 → 只用標題／內文再試一次
    return askGemini(env, prompt + '\n（影片無法讀取，請根據標題和使用者的想法盡量整理，不確定的寫「此處需要補充資料」）', { timeout: 30000, maxTokens: 6000 });
  }
}

/**
 * 逐字稿：把 YouTube 影片交給 Gemini 聽寫（只給 APP 寫筆記時參考，不存進 Notion）。
 * 回傳 [{ t: 秒數, text }]
 */
export async function aiTranscript(env, video) {
  if (video?.platform !== 'YouTube') throw new AiError('fail', 'not_youtube');
  const prompt = `請把這支影片裡說的話完整聽寫成逐字稿。
規則：
- 照原本的語言寫；中文一律用繁體中文（台灣用語），英文就寫英文，不要翻譯。
- 一行一句或一小段，每行開頭放這句話開始的時間點，格式：[分:秒]，超過一小時用 [時:分:秒]。例：[03:15] 今天要介紹的是…
- 只寫說出來的話，不要摘要、不要加評論、不要加標題或其他說明。
- 沒有人說話的段落直接跳過；整支影片都沒有人說話，就只回「（這支影片沒有說話的內容）」。`;
  const parts = [{ file_data: { file_uri: video.url, mime_type: 'video/*' }, video_metadata: { fps: 0.2 } }];
  const raw = await askGemini(env, prompt, { parts, text: true, timeout: 120000, maxTokens: 32000, lowMedia: true });
  return parseTranscript(raw);
}

/** 把「[03:15] 內容」一行一行拆開；沒有時間點的行接在上一行後面 */
export function parseTranscript(raw) {
  const lines = [];
  for (const row of String(raw || '').replace(/```\w*/g, '').split(/\r?\n/)) {
    const s = row.trim();
    if (!s) continue;
    const m = s.match(/^\[?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?\s*[-–:：]?\s*(.*)$/);
    if (m) {
      const t = m[1].split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
      if (m[2]) lines.push({ t, text: m[2].slice(0, 800) });
    } else if (lines.length) lines[lines.length - 1].text = (lines[lines.length - 1].text + ' ' + s).slice(0, 800);
    else lines.push({ t: null, text: s.slice(0, 800) });
    if (lines.length >= 3000) break;
  }
  return lines;
}

/** 整理 AI 回傳的草稿，只留格式正確的部分 */
export function cleanNoteDraft(raw, sections) {
  const out = {};
  const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  for (const s of sections) {
    const v = raw?.[s.id];
    if (s.preset === 'point' && Array.isArray(v)) {
      // 文章型整理：重點最多 10 個、每段說明最多 3000 字（存進 Notion 時會自動切段）
      out[s.id] = v.slice(0, 10).map((p) => ({ kind: 'point', title: str(p?.title, 200), summary: str(p?.summary, 500), subs: (Array.isArray(p?.subs) ? p.subs : []).slice(0, 8).map((x) => ({ title: str(x?.title, 200), text: str(x?.text, 3000), links: [] })) })).filter((p) => p.title || p.subs.length);
    } else if (s.preset === 'qa' && Array.isArray(v)) {
      // 每個重點至少 3 題 → 最多留 30 題（和存進 Notion 的上限一樣）
      out[s.id] = v.slice(0, 30).map((q) => ({ kind: 'qa', q: str(q?.q, 300), a: str(q?.a, 1500), links: [] })).filter((q) => q.q || q.a);
    } else if ((!s.preset || s.preset === 'summary') && v && typeof v.text === 'string') {
      out[s.id] = { text: str(v.text, s.preset === 'summary' ? 1500 : 3000) };
    }
  }
  return out;
}

/** 依內容挑最適合的範本（只能從清單裡挑，沒適合的就 null） */
export async function aiPickTemplate(env, dbLabel, text, templates, hint = '') {
  if (!templates.length) return null;
  const names = templates.map((t) => t.name);
  const prompt = `幫使用者替一筆要存進 Notion「${dbLabel}」的資料挑範本。
內容：「${String(text).slice(0, 2000)}」
可用範本：${JSON.stringify(names)}
${hint ? hint + '\n' : ''}請回傳 JSON：{"template": 最適合的範本名稱（必須和清單完全一樣）, 都不適合就 null}`;
  const r = await askGemini(env, prompt, { timeout: 12000, maxTokens: 100 });
  const hit = templates.find((t) => t.name === r?.template);
  return hit ? hit.id : null;
}
