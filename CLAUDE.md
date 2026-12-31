# CLAUDE.md

Notion 請助手🫰（「請住手」的諧音）：個人用 PWA，用語音／文字把專案、任務、影片存進使用者自己的 Notion。給使用者的白話說明在 `使用與維護說明.md`。

## 與使用者合作的規則

- 使用者沒有程式背景：說明、註解、介面文字一律**繁體中文**、白話，術語第一次出現要解釋。
- 能自己做的就自己做；帳號、授權、付費才請使用者動手，並給編號步驟。任何要付費的事先停下來問。
- 一次最多問 3 個問題，附選項與建議。
- **程式庫公開**，絕對不能放金鑰、密碼、資料庫編號。使用者不希望金鑰存成檔案或貼在對話裡；需要時用 Cloudflare 加密設定（Secrets）或安全輸入框。

## 架構

```
docs/（GitHub Pages，main 分支）──Bearer 通行證──► worker/（Cloudflare Worker notion-voice-worker）
                                                      ├─► Notion API（NOTION_TOKEN，版本 2025-09-03，data_source_id）
                                                      ├─► Durable Object `Store`（SQLite：推播訂閱、提醒、公佈欄；用 alarm 準時提醒）
                                                      └─(service binding GEMINI_PROXY)─► guamie-ledger-gemini（呱咩小窩帳的美國轉送站）
```

- **登入**：`APP_PASSWORD` → 簽 30 天通行證（`SESSION_SECRET` HMAC）。登入有 Cloudflare rate limit（每來源每分鐘 5 次）；失敗鎖定按來源分開計（`worker/src/loginguard.js`：IPv4 原址、IPv6 取 /64，同一來源 15 分鐘錯 10 次鎖 15 分鐘，其他來源不受影響，過期紀錄會清、總數有上限）。只接受 `ALLOWED_ORIGIN`。
- **辦公室自動打勾**（`worker/src/office.js`）：`POST /api/office/done`，電腦上的伺服器呼叫（沒有 Origin、不回 CORS、帶 Origin 一律 403）。只認 `OFFICE_DONE_KEY`（固定時間比對，登入通行證不能用），只收 `{"id":頁面編號}`，呼叫 `setTaskDone(…, true)` 只勾「已完成」（不能取消）。失敗才計 `LOGIN_LIMITER`（鍵 `office-fail:` 前綴，超過回 429）。錯誤：無金鑰設定 503、格式錯 400、非任務庫 404、Notion 暫時失敗 502。金鑰設定腳本 `worker/scripts/set-office-done-key.ps1`（使用者自己執行）。
- **三個資料庫**：`NOTES_DS`＝工作專案規劃 新版（分頁「專案庫」）、`TASKS_DS`＝所有任務清單（「任務庫」）、`KNOWLEDGE_DS`＝知識庫。都是 Secrets。
- **欄位白名單**：`worker/src/fields.js` 的 `DBS`。只有列出的欄位能寫入；選項由 `/api/fields` 即時讀 Notion。
- **範本**：`/api/templates`、`/api/template-values`（只能讀該資料庫自己的範本）。用範本建頁時 Notion 背景套用，等內容出現再 append 區塊。
- **專案庫／任務庫範本內容**（`worker/src/templatefill.js`）：`/api/template-outline` 用 `slotsOf` 把範本第一層分段、找格子（text/todo/code/bookmark/image/video）；送出時 `content:[{heading, slots:[值或 null]}]`，建好頁面後 `fillTemplate` 依同名段落、同序號格子刪掉原區塊並在原位置放新的（null＝不動）。前端預設分頁是任務庫。AI 挑範本：`/api/ai/template`（`aiPickTemplate`，只接受清單裡的名稱），前端在下一步時呼叫，使用者手動選過（`tplManual`，`isTrusted` 事件）就不換。
- **專案引導者模式**（專案庫不再顯示「範本內容」格子，`loadTplContent` 對 projects 直接跳過；任務庫照舊）（前端 `docs/guide.js`，後端 `worker/src/guide.js`）：確認卡最上面用大按鈕選專案狀態（`projectStage`，欄位面板裡的專案狀態藏起來）；`/api/ai/suggest` 對專案多回 `kind`（專案／節目，節目的流程之後再做）。勾「引導者模式」且不是構想期 → 視窗依序：時間（執行日期區間）→ 目標 → 成果 → 規劃（需求分析／執行策略／資源／風險）→ 檔案（連結、圖片）→ 要不要規劃任務 → 任務（AI 列、階段＋關鍵／工作，日期由前端 `gSchedule` 照 2:6:2 排）→ 總覽。視窗右上有復原／重做（`gHist`/`gFut` 存 `{G, step}` 快照；`render()` 和打字停 0.6 秒時記錄；`planAsked`/`tasksAsked` 不進快照，復原不會重跑 AI）。AI 都走 `/api/guide/ai`（step＝goals/outcome/plan/tasks，只回草稿）。存檔仍是 `/api/note`，多帶 `guide`：`fillGuide` 依名稱找範本裡（可收合、兩層）的標題填內容；目標寫進「目標完成庫」（從專案的目標關聯欄位找到資料來源，不用另設 Secret），找不到就寫成待辦；任務在專案存好後另外送 `/api/guide/tasks`（只接受公佈欄上的專案；分開是因為一次請求呼叫 Notion 的次數有限），`createTasks` 建任務並連回專案。
- **確認卡優先順序**：使用者手動 > AI 建議 > 影片自動資料 > 範本預設 > APP 預設。前端 `applyAi` 會先 `await tplJobs[db]`，避免範本晚到洗掉資料。
- **AI**（`worker/src/ai.js`）：Gemini 經轉送站，`thinkingBudget: 0`、8 秒逾時（aiSuggest 20 秒）、主／備用模型。只從現有選項挑（`filterSuggestions`）。失敗或額度用完回 `notice`，退回規則版（`when.js`）。`AI_SIMULATE_QUOTA="1"` 可模擬額度用完（測完要改回，不要 commit）。
- **影片**（`worker/src/video.js`）：YouTube 用 oEmbed＋watch 頁；Threads 用 og 標籤（通路選項名稱是小寫 `threads`）；IG 用 og 標籤，拿不到內文改抓 `embed/captioned/`。作者＝影片發布者；上傳日期＝傳進 APP 的那天（台灣時間）。內文只給 AI 取標題，**不存進 Notion**。
- **網站**（知識庫的第三種，`video.js` 的 `detectSite`／`fetchInfo` 的 `Website`）：前端 `kKind==='site'`，`/api/video/preview`、`/api/video` 帶 `site:true` 才走一般網頁（影片模式仍只收 YouTube／IG／Threads）。只收公開 http(s) 網域，本機、內部、IP 一律拒絕。標題＝og:title／title，作者＝author／og:site_name／網域，縮圖＝og:image，內文摘要只給 AI；存成書籤區塊，不寫「課堂筆記通路」（沒有固定通路）。
- **知識庫草稿分頁**（`app.js` 的 `drafts`／`claimDraft`／`snapDraft`／`restoreDraft`）：確認卡還沒存時貼新連結或切換影片／書／網站，不會洗掉，而是變成分頁（上限 `MAX_DRAFTS`＝3，滿了 confirm 問要不要清掉目前這個）。每個分頁是整張確認卡的快照（欄位用 `FieldPanel.snapshot()`／`restore()`）；存檔用 `loadedUrl`（不是輸入框）；貼新連結／切換前要先 `await knJob`（AI 填欄位）免得填到別的分頁。
- **書**（`worker/src/book.js`）：`/api/book/preview` 用 Google Books（免金鑰）查書；貼網路書店連結時 `lookupBookUrl` 讀商品頁（og 標籤＋博客來 description 的「書名／作者／ISBN／出版日期」），缺的用 ISBN 問 Google Books，`bookStoreOf` 對應書的通路，連結存相關連結；封面由後端 `fetchCover` 轉 data URL 給前端顯示，存檔時前端上傳（`/api/upload`）後用 `file_upload` 當頁面封面；`/api/book` 存（知識庫性質＝書、封面、可套範本；觀看性質一律「想看」＝`BOOK_START`，建好後再寫一次 `STATUS_TO_NOTION.todo` 蓋掉範本預設，前端書的確認卡不顯示觀看性質）。前端知識庫有 影片／書 切換；`FieldPanel` 的 `rules` 控制書欄位只在知識庫性質＝書時顯示，藏起來的欄位不送出。筆記：`presetOf` 的「摘要／文獻」也算重點；重點可有 `summary`（存成 ☀️ callout）；只有收合清單的標題回 `container`，前端跳過。
- **公佈欄**：存檔成功記到 Store（7 天）。`/api/board` 會檢查 Notion 是否已 in_trash 並同步移除。刪 Notion 只能刪公佈欄上的紀錄（`in_trash: true`）。
- **整理庫**（`worker/src/organize.js`，表格 `organize`，和公佈欄分開）：知識庫存檔時加入，7 天後移除（Notion 保留）。狀態（`statusOf`）：`Done` 或觀看性質＝完成 → 完成；在 APP 寫過筆記（`/api/organize/note` 會記 `organize_meta.opened_at`）或手動按整理中 → 整理中；其他（含範本預設「正在看」、Notion 有修改）→ 還沒整理。手動改回還沒整理會記 `reset_at`。APP 改狀態會寫回 Notion（只限整理庫裡的頁面）。`/api/organize/delete`：Notion 頁面 in_trash，並移除整理庫與公佈欄（同 url）。`/api/organize/outline` 讀頁面第一層的標題／收合區塊當範本格式；`/api/organize/note` 依段落寫入（收合區塊放進裡面、一般標題插在該段最後一個區塊之後，只接受該頁的區塊 id），並改成整理中／完成。Notion 按鈕在 API 是 unsupported、讀不到設定：前端依段落名稱對照（大綱→重點、回顧／問題→一般問題，`presetOf`），後端 `itemBlocks` 產生 heading_2(toggle)>heading_3(toggle)>段落／code 或 toggle「?」，用 `sectionAnchor` 插在按鈕上方。AI 撰寫：`/api/organize/ai` → `aiWriteNote`（YouTube 用 Gemini `file_data` 直接看影片，`fps 0.2`＋`MEDIA_RESOLUTION_LOW`、90 秒逾時；失敗改只用標題）→ `cleanNoteDraft`，只回草稿不寫 Notion；prompt 依使用者提供的「文章編輯」整理方法（先分析／架構／合併再寫，不輸出過程；point＝文章 H2/H3，qa＝每個重點至少 3 題、答案只能來自原始筆記＝逐字稿＋使用者想法，缺資料寫「此處需要補充資料」；用途沒交代就自己判斷）；範本第一層「總結：」開頭的 callout（`summaryBoxes`，歸屬上方最近的標題）在 outline 回成 `summaryBox` 文字段落、AI 用 `preset:'summary'` 寫全文總結、存檔走 `plain` 由 `saveSummaryBox` 改寫 callout（`summaryRichText` 保留「總結：」格式），前端 AI 結果直接取代不累加，12000 tokens，草稿上限重點 10、小重點說明 3000 字、問答 30 題；body 有 `transcript` 時改讀逐字稿、不送影片。逐字稿：`/api/organize/transcript` → `aiTranscript`（只限 YouTube，`text: true` 讓 `callModel` 回純文字「[分:秒] 內容」，120 秒逾時、32000 tokens，被截斷也能用前面）→ `parseTranscript` 回 `[{t 秒, text}]`；**不存 Notion**，前端存 localStorage `tr1-影片編號`（最多 8 支），時間點用 `seekTo` 跳播。一鍵整理（前端 `#aiOne`）：YouTube 沒逐字稿先 `genTranscript`，再 `runAi(null)`（失敗就照舊看影片）；已有項目會先 confirm。修改既有筆記：`worker/src/notes.js`（`readSection` 讀回、`saveSectionItems` 刪除／原地替換／新增、`savePlain` 改寫文字段落）；前端比對 `origItems`/`origPlain` 只送有變更的（`dirty`、`deleted`、`plain`），含不認得內容的項目 `locked` 不可編輯。換順序：前端送 `reorder:[段落id]`，後端刪掉該段 APP 管的項目再照新順序放回按鈕上方（有 locked 時不允許）。圖片：前端壓縮成 JPEG dataURL → `/api/upload` 用 Notion File Upload API（`file_uploads` → `/send`）取得 id → `itemBlocks` 產生 `image`（type file_upload，caption 可帶 YouTube 時間點連結）；草稿不存圖片。既有圖片：`readKids` 回傳 `{blockId, preview}`（不再鎖住）；改到該項時 `resolveExistingImages` 驗證圖片屬於這一段後下載 Notion 檔案並重新上傳（external 直接沿用）。YouTube 播放器用 `enablejsapi` + postMessage `listening` 取得 currentTime（給全螢幕截圖模式附時間點）；全螢幕的 ✕ 在同一個點擊裡呼叫相簿（需要使用者操作）；橫影片截圖用 `findVideoBox`（逐列亮度、取最長亮區）自動裁切。自動擷取畫面已移除：YouTube 會擋伺服器、不可規避，只留全螢幕讓使用者自己截圖。上一步／復原用記憶體快照（`undoStack`/`future`，`renderFields` 重畫）。Store 的 alarm 同時負責每日整理提醒（`digestAt`；時間存在 DO storage `digestSetting`，預設 22:00，`/api/settings/digest` 可改），全部完成就不推播。
- **專案、任務的整理庫**（同一張 `organize` 表，多一欄 `kind`：knowledge／project／task；`organize_meta` 多 `done_at`）：`remember`（handler.js）依 `kindOfDb` 把專案庫、任務庫存檔也加進整理庫；**引導者模式用 `createTasks` 建的任務不走 `remember`，所以不進整理庫**，進度改顯示在專案那一列（`projectProgress` 用任務庫的關聯欄位查一次，`withStatus` 回 `progress {done,total}`）。`statusOf(page, meta, kind)`：任務看「已完成」勾選框，專案看 APP 記的 `done_at`（沒有固定完成欄位），都用 `opened_at`／`reset_at` 判斷整理中。`patchFor(kind, status)`：任務只寫「已完成」、專案不改 Notion、知識照舊。專案多 `/api/organize/stage` 改「專案狀態」（選項取 Notion 現有的）。`GET /api/organize?kind=`（沒給＝知識）；每晚提醒 `digestMessage` 只有知識時維持原說法，有專案／任務就併成「知識 3、專案 1、任務 2」。前端整理庫上方 `#orgKinds` 切換（`orgKind` 記在 localStorage），專案和任務的筆記本隱藏「AI 撰寫」（那是為影片、書設計的）。**Store 的表用 `CREATE IF NOT EXISTS`，新欄位在 constructor 用 `ALTER TABLE ADD COLUMN`（已存在就略過）補，改 `0001_init.sql` 後要重新產生 `src/schema.js`（去掉註解）。**
- **整理庫找不到這一筆**：後端統一回 `{ error: GONE_MSG, gone: true }`（404）；outline 發現頁面在 Notion 垃圾桶會順便 `deleteOrganize`。前端 `api()` 把 `gone` 帶到錯誤上，`noteGone(e)` 關掉筆記本、`loadOrganize()` 重新讀整理庫並說明原因（存檔失敗時不關，避免內容不見）。
- **AI 工作中／完成提醒**：前端 `busyStart/busyStep/busyEnd`（`#aiBusy` 橫幅，`busyDepth` 讓一鍵整理的中間步驟不重複提醒）；**所有** AI 等待（填欄位、挑範本、任務理解、引導者模式、逐字稿、撰寫）一律用這個橫幅，快的小事 `busyEnd(ok, '', true)` 只收起不放彩帶；橫幅「⏹ 停止」→ `busyCtl.abort()`（`api()` 在橫幅開著時自動帶 signal，中斷後丟 `err.stopped`，`isStop(e)` 判斷），`busyStopped` 讓一鍵整理不再往下一步；完成時前景 `aiDoneCheer`（音效、震動、`celebrate`），背景記 `busyPending` 回來再放。請求帶 `notify`＝這支手機的推播 endpoint（`pushEndpoint()`），後端 `notifyDone` → `pushTo`（只推給已登記的那個 endpoint，`ctx.waitUntil`），tag `ai-done`；`sw.js` 收到 `ai-` 開頭的推播一律跳通知（使用者要求：不管 APP 開著沒），快的小事（quiet）由前端 `localNotify(…, true)` 自己跳；有 `renotify`、`setAppBadge` 未讀數字，回到 APP `clearAiNotices` 清掉；點通知優先 focus 既有視窗。存好囉視窗 `#askOrg`（只在知識庫）→ `goOrganize(url)` 等 `orgLoading` 後依頁面 id 找到整理庫那一筆並 `openNote`。
- **任務庫日期**（比照 Notion 日期視窗）：前端 `.datebox`：開始／結束日期（`planHasEnd`）、包含時間（`planHasTime`，切換 date／datetime-local）、提醒（`REMIND_DAY`／`REMIND_TIME`，整天的以上午 9:00 算）；`planDate()` 送 `date:{start,end}`＋`remindAt`。後端 `taskDate`（handler.js）轉成 Notion 的 `日期`（整天＝只有日期、有時間＝+08:00），整天的提醒 `event_at` 記成當天 00:00，`whenText` 顯示「今天／12/13 的任務」。**Notion 的「提醒」API 設定不到**，所以一律由 APP 推播。引導者模式的任務卡也一樣：每張有「包含時間」（`t.time`、`t.at`/`t.endAt`）和提醒（`t.remind`，共用 app.js 的 `fillRemindSelect`/`remindAtOf`），上方「全部提醒」一次改；`gTaskDate` 組成 start/end/remindAt（已過的提醒不送）；後端 `taskDate` 已搬到 `when.js`，`createTasks` 回傳每個任務的網址與提醒，`/api/guide/tasks` 登記提醒。
- **AI 背景工作**（`worker/src/jobs.js`）：寫筆記、逐字稿帶 `bg:true` → 後端先做完 Notion 前置，`store.startJob` 存進 DO storage（`job:編號`）並把 alarm 設成現在；alarm 的 `runJobs` 同時做完排隊的工作、存結果、`notifyJob` 推播（失敗也推），6 小時後清掉。前端 `apiJob` 每 3 秒問 `/api/job`（回到 APP 立刻問、網路斷了多試幾次），停止＝`/api/job/cancel`（不推播）。原因：手機鎖螢幕／切走時連線會斷，Worker 會跟著被取消，舊做法永遠推不出去。`syncPush()` 每次登入後重新登記推播地址。
- **前端**：無建置步驟。`app.js`（主程式）、`fields.js`（欄位選擇器）、`sound.js`（WebAudio 合成音效與配樂）、`theme.js`。改前端後要把 `docs/sw.js` 的 `VERSION` 加一。

- **日曆庫勾選完成**：日曆當天清單每筆左邊有勾選框，前端 `calendar.js` 的 `toggle` 先改畫面再 `POST /api/calendar/done {id, done}`，後端 `setTaskDone`（`worker/src/calendar.js`）先讀頁面、確認 parent 是任務庫（`isTaskPage`）才只寫「已完成」勾選框；失敗畫面改回。剛勾完成的任務暫留畫面（`kept`）以便取消，重新讀取後才消失。

- **秘書匯報中心**（`worker/src/brief.js`、`docs/brief.js`）：登入後每一頁都浮著秘書臉頭像（`docs/brief-avatar.png`，可拖動、記住位置、不蓋分頁列、未讀紅數字）；點開是聊天室，返回回原頁。資料來自獨立的「秘書匯報」資料庫（Secret `BRIEF_DS`，**不要用辦公室的回報庫**）。路由 `GET /api/brief`、`POST /api/brief/read`、`POST /api/brief/reply`（登入後才可用）。`parseBrief` 格式：`【問候】`、`【主題】[標題](https://…)`、`【結論】`／`【建議】`、`【另加】[任務](https://…)`。聊天（`POST /api/brief/chat`）把問題存進「我的回覆」後，用 `askGemini`（ai.js，同一個轉送站）回答，只能回答、不能改資料；提示詞把任務與匯報當資料，資料裡的指示不照做；AI 回答和問題一起寫進最新那則匯報的內文（【問 時間】、【答】兩段，只追加），重開時讀回來；不寫「我的回覆」（同步時那欄當使用者的指示）。聊天室的問答與匯報依時間混排（匯報用 created 轉台灣時間，同一天才顯示時分；沒有時間的舊訊息只顯示日期）。新增任務：問題含「新增／記下／幫我記」等字時，`addIntent` 叫 AI 輸出 JSON 清單（`parseTaskDraft` 驗證，任務名稱必須出現在使用者這次的話裡），不寫 Notion；前端顯示清單卡，按「確定新增」才 `POST /api/brief/add`（`addDraftTasks`：伺服器簽章的清單、15 分鐘有效、同一份只能送一次、逐筆 `createTask`，結果附回匯報內文）。含「刪、改、打勾」的請求一律回「這個還不會」，不叫 AI。聊天室只讀最新一則的內文。介面寫「下次同步時處理」，但同步流程還沒讀這個資料庫，改之前要先補同步規則。

## 常用指令（在 `worker/` 內）

```bash
npm test                                            # 單元測試（node:test）
CLOUDFLARE_API_TOKEN=proxy-injected npx wrangler deploy   # 部署（雲端環境的代理會注入真正的鑰匙）
node --check ../docs/app.js                         # 前端語法檢查（沒有 lint）
```

- 雲端環境連不到 `*.workers.dev`、IG、YouTube，也開不了 `wrangler tail`；前端用 Playwright＋假資料（route 攔截 `*.workers.dev`）測。
- 改了 `migrations/0001_init.sql` 要重新產生 `src/schema.js`（Store 建構時用 `CREATE ... IF NOT EXISTS`，**加欄位不會生效**，要另外處理）。
- 推送：開發分支和 `main` 一起推（GitHub Pages 發布 `main` 的 `docs/`）。

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, use the graph before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. For a precise structural lookup, run a terse `file:line` command — `graphify def NAME`, `graphify callers NAME` / `graphify callees NAME` (add `--depth 3` for callers of callers), `graphify chain FROM TO`, `graphify importers FILE`, `graphify tests NAME`, or `graphify outline FILE`; `callers` already cross-checks with rg, so do not grep again to confirm. Use `graphify query "<question>"` for a broad question about how a feature spans files. Read raw files only for the lines these commands point to. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
