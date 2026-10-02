# 簡報腳手架｜完整實作計畫 v0.1

日期：2026-10-02。用途：直接交付開發者／開發 Agent 執行。

產品依據：[HTML-native 教學簡報平台｜Canonical Product Spec](https://app.notion.com/p/3ec232ee7c3b8119a178dc5e2bbfffba)。已讀取 Decision 01–21。本文件補齊實作選擇，不更改已定產品行為；使用者後續指示優先，產品衝突以正式規格為準。

本文件是完整規劃，尚未建立程式專案、執行測試或部署。工期為估算，不是實測承諾。

## 1. 執行目標與範圍

建立 HTML 原生簡報與課堂互動平台。簡報可獨立播放；課堂工具也可獨立使用。既有 React 簡報透過 SDK（整合套件）接入，不必搬入平台編輯器。

第一個可用版本必須完成：教師登入、建立課堂、QR／代碼加入、匿名／暱稱、電腦與平板共同控制、頁面與逐步顯示同步、三種學生瀏覽模式、中途加入與重連、同步計時器、單選投票、主要問答板、提供／強制檢視、資料保存、React 示例。

完整 V1 另包含原生編輯器、Theme（主題）、Layout（版型）、Reveal（逐步顯示）、Transition（轉場）、素材、全部已定題型、測驗、額外問答板、聊天、白板／投影片註記、版本／命名快照、歷史狀態載入、PDF、REST API 與 MCP（Agent 工具介面）。

不新增：講稿系統、動畫時間軸編輯器、分支流程圖、主控制者搶占、學生帳號、排行榜核心功能。鍵盤注入僅保留未來相容模式的位置，V1 正式整合走 SDK。

## 2. 技術選型

以下作為本次開工預設，不再為各子任務重問選型。

| 層級 | 選擇 | 用途與理由 |
|---|---|---|
| Web App | React + TypeScript + Vite | 統一平台 UI 與既有 React 簡報接合層；平台 UI 選 React 不限制投影片 source |
| UI | CSS variables、CSS Modules、可存取性元件 | 中文介面、平板優先 Host；投影與手機 Audience 各自調整 |
| 編輯器 | Monaco Editor | HTML／CSS／JS 原始碼與錯誤提示；載入採分包 |
| SDK | 純 TypeScript Core + 獨立 React package | Core 不依賴 React、不依賴 DOM；瀏覽器傳輸與鍵盤模組可選 |
| API | FastAPI + Pydantic | REST、WebSocket、共同應用服務 |
| 資料 | PostgreSQL + SQLAlchemy + Alembic | 交易、版本、課堂狀態、結果與 schema migration（結構遷移） |
| 即時通訊 | 原生 WebSocket | 命令、正式狀態、互動通知與重連；不使用 Socket.IO |
| 跨程序通知 | PostgreSQL outbox + LISTEN/NOTIFY | outbox 是可靠待發紀錄；通知只喚醒，缺漏仍可輪詢補發 |
| 素材 | 本機持久 volume + Storage interface | 初版省去額外服務，後續可換 S3 相容儲存 |
| PDF | Playwright + Chromium 的列印流程 | 由實際 Renderer 建立靜態列印頁 |
| MCP | 官方 Python SDK、Streamable HTTP | 與 REST 共用應用服務，版本在開工時核對並鎖定 |
| 測試 | pytest、Vitest、Playwright | 後端規則、SDK／Reducer、跨裝置操作 |
| 開發管理 | pnpm workspace、uv、Docker Compose | 一個 monorepo（整合儲存庫）；各自 lockfile（依賴鎖定檔） |
| 正式入口 | Nginx + HTTPS | Web／API／WS 同源；Renderer 使用獨立、不带登入 Cookie 的 origin（來源） |

開工時確認相容穩定版本，寫入 lockfile 與映像版本；不得使用浮動 latest 作正式環境版本。初版單 API worker（工作程序）；跨程序訊息仍走 outbox，不讓資料只存在記憶體。Redis 暫不加入必要部署元件。

## 3. 系統分層與專案結構

依賴：Presentation → Classroom；Teaching Tools → Classroom；Classroom 不依賴 Presentation。REST／MCP／WS → Application Service（應用服務）→ Domain（領域規則）→ Repository（資料存取）。

| 路徑 | 職責 |
|---|---|
| apps/web | 登入、簡報管理、編輯器、Host、Audience、Display、工具 UI |
| apps/api/app/domain | 課堂、簡報、版本、投票、問答、計時、白板純規則 |
| apps/api/app/application | 操作用例、權限、交易與事件投影 |
| apps/api/app/infrastructure | DB、檔案儲存、outbox、PDF worker、驗證 |
| apps/api/app/interfaces | REST、WS、MCP 入口 |
| apps/api/alembic | 遷移腳本 |
| packages/contracts | REST 衍生 TS types、WS JSON Schema、協定 fixtures（測試樣本） |
| packages/classroom-core | WS client、正式狀態、本機學生瀏覽狀態、工具顯示狀態 |
| packages/presentation-core | Controller、導航／Reveal reducer（狀態計算器）、Adapter 契約 |
| packages/presentation-react | Provider、hooks（React 狀態介面）、React Adapter 範例 |
| packages/native-renderer | 共用 HTML Renderer、Runtime bridge（通訊橋接）、生命週期 |
| packages/drawing | 白板繪圖與重播引擎 |
| examples/react-deck | 至少三頁、Enter／Exit Reveal、跳頁的可執行簡報 |
| examples/classroom-only | 沒有簡報的獨立工具示例 |
| docs | DECISIONS、架構、協定、SDK、驗收、部署與操作手冊 |
| infra | Compose、Nginx、備份與還原腳本 |

DECISIONS.md 保存產品規格來源；IMPLEMENTATION_PLAN.md 記任務與驗收；protocol-v1.md 定義同步；sdk-v1.md 定义公開介面。程式內不得另維護相互矛盾的規則。

路由：`/presentations`、`/presentations/:id/edit`、`/presentations/:id/preview`、`/sessions`、`/sessions/:id/host`、`/sessions/:id/display`、`/join`、`/join/:code`、`/sessions/:id/audience`、`/sessions/:id/history`。

## 4. 資料模型

全部主鍵用 UUID；時間以 UTC 儲存；內容／契約有 schema_version。下表是實際建表基線。

| 資料表 | 主要欄位與約束 |
|---|---|
| users | id、username unique、password_hash、disabled_at；初版 CLI 建立作者，無公開註冊 |
| auth_sessions | user_id、token_hash、expires_at、revoked_at；只存 Cookie token 雜湊 |
| api_credentials | user_id、token_hash、scopes、expires_at、revoked_at；REST／MCP 程式憑證 |
| presentations | owner_id、title、kind native/external、current_revision_id、archived_at |
| presentation_revisions | presentation_id、parent_id、revision_no、完整 content_json、actor、message、created_at；版本不可修改 |
| named_snapshots | presentation_id、revision_id、name；命名指向既有版本 |
| change_sets | presentation_id、base_revision_id、owner、status、draft_json、expires_at；Agent 暫存批次 |
| assets | owner_id、presentation_id nullable、storage_key、sha256、mime、size、original_name、deleted_at |
| themes | owner_id、name、manifest、current_version；內容包版本不可修改，修訂引用確切版本 |
| classroom_sessions | owner_id、title、presentation_revision_id nullable、external_manifest nullable、status draft/live/ended、join_code、identity_mode、source_session_id nullable |
| session_hosts | session_id、user_id；每個 Host 都能控制，初版同一作者多裝置也成立 |
| participants | session_id、opaque_identity_hash、nickname nullable、joined_at；匿名仍有裝置識別，無學生帳號 |
| session_runtime | session_id unique、state_version、presentation_state nullable、navigation_policy、tools_json、timer_json、updated_at |
| session_commands | session_id、principal_id、command_id、payload_hash、result；三欄 unique，重複命令去重 |
| session_events | session_id、sequence unique within session、type、actor、payload、created_at；持久事件紀錄 |
| realtime_outbox | event_id、published_at nullable、attempts；與狀態在同交易寫入 |
| questions | presentation_id nullable、session_id nullable、definition_json、definition_version；題目定義 |
| slide_interactions | revision_id、slide_id、question_id；提示綁定，不自動啟動 |
| question_runs | session_id、question_snapshot、status draft/open/closed、visibility、revealed_at、started_at、deadline_at |
| responses | run_id、participant_id、answer_json、submitted_at；unique(run_id,participant_id)，初版開放期間可修改答案 |
| qa_boards | session_id、title、is_main、is_open、moderation_enabled；每課堂只有一個 main |
| qa_questions | board_id、participant_id、text、anonymous、status pending/visible/answered/archived/rejected、highlighted |
| qa_votes | question_id、participant_id；unique 防止重複投票，不准對自己的問題投票 |
| chat_messages | session_id、participant_id、text、created_at、deleted_at |
| drawing_boards | session_id、kind blank/slide、slide_id nullable、document_version、snapshot_json |
| drawing_operations | board_id、operation_id unique、sequence、payload；持久 stroke（筆畫）與操作 |
| export_jobs | revision_id、policy_json、status queued/running/succeeded/failed、output_asset_id、error |
| session_imports | target_session_id、source_session_id、selection_json、source_state_version、actor、created_at |

Slide、Layout、Global CSS／JS、Theme 引用、互動綁定在修訂文件中保存，不同表間修改由同一 change set（變更批次）形成版本。課堂建立時將所需題目定義複製為 question snapshot（題目快照），不能因後續編輯而改变已收集答案的意義。

開始課堂時鎖定 presentation_revision_id／external manifest hash。上課期間作者可以編輯下一個版本，但不靜默換掉正在播放的版本。初版要使用新版則開新課堂。Restore（還原）產生新版本，舊課堂仍引用原版本。

## 5. 正式狀態與即時協定

### 5.1 狀態結構

```ts
type PresentationState = { slideId: string; revealStep: number };
type NavigationPolicy = 'LOCKED' | 'FREE' | 'PROGRESSIVE';
type ToolView = {
  instanceId: string;
  type: 'timer' | 'question' | 'qa' | 'chat' | 'whiteboard';
  policy: 'OFFER' | 'FORCE';
};
type SessionState = {
  schemaVersion: 1;
  sessionId: string;
  version: number;
  status: 'draft' | 'live' | 'ended';
  presentation: PresentationState | null;
  navigationPolicy: NavigationPolicy;
  tools: { offered: ToolView[]; forced: ToolView | null };
  timer: {
    status: 'idle' | 'running' | 'paused' | 'finished';
    deadlineAt: string | null;
    remainingMs: number;
  };
};
```

slide index 由凍結 manifest（簡報目錄）衍生，slideId 才是識別依據。manifest 定義有序頁面、每頁 Reveal 步數、能力、版本 hash；伺服器與 SDK 使用相同導航測試樣本。

學生自己的位置、是否跟隨、已開的 OFFER 視窗屬本機狀態，不更改正式講師狀態。伺服器持有工具領域資料，SessionState 只帶控制與必要摘要，不能把全部答案塞進每次翻頁訊息。

### 5.2 訊息外殼

Client → Server：`{ protocol: 1, commandId, type, sessionId, baseVersion?, payload }`。

Server → Client：`{ protocol: 1, type, sessionId, version, serverTime, commandId?, payload }`。

命令：`presentation.next`、`presentation.previous`、`presentation.goto`、`presentation.set_policy`、`tool.offer`、`tool.force`、`tool.close`、`timer.start/pause/resume/reset`、`question.open/close/reveal`、`response.submit`、`qa.submit/vote/moderate/highlight`、`chat.send`、`drawing.commit`。

事件：`session.snapshot`、`session.state`、`command.ack`、`command.rejected`、`question.updated`、`qa.updated`、`chat.created`、`drawing.updated`、`session.ended`。錯誤包含 FORBIDDEN、INVALID_COMMAND、VERSION_CONFLICT、SESSION_ENDED、UNSUPPORTED_CAPABILITY、RATE_LIMITED。

### 5.3 操作順序與併發

1. 驗證身分、課堂成員與命令權限；Audience 送 next 等 Host 命令直接拒絕。
2. 開 DB transaction（資料庫交易），鎖定該課堂 runtime row。
3. 查命令去重；相同 commandId 且 payload 相同回原結果，不再執行；相同 ID 不同 payload 拒絕。
4. `next/previous` 以鎖內最新正式狀態計算，不強制 baseVersion，兩個不同 NEXT 依序前進兩步。短時間重複按鍵的產品語意仍是兩次操作。
5. `goto`、政策更改與破壞性工具操作要求 baseVersion；過期回 VERSION_CONFLICT 與角色可見的新 snapshot，不自動重試指定跳頁。
6. 更新狀態、增加 version、写入 event、命令結果與 outbox；全部提交後才確認成功。
7. Dispatcher（事件派送程序）送出角色專屬投影。傳輸至少一次；Client 按版本／事件 sequence 去重。初版翻頁發完整的角色可見 state，領域列表更新另外分頁拉取。

同一課堂事件不可亂序；outbox 按課堂順序派送。版本較舊的 state 忽略，偵測缺口則請求完整 snapshot。繪圖即時 preview（暫時筆畫）可以不持久，結束筆畫才 drawing.commit；重新連線靠持久筆畫與 snapshot。

### 5.4 重連與離線

WS 建立：短期一次性 ticket（連線票證）驗證 → 註冊事件緩衝 → 讀取 snapshot 與版本 → 發 snapshot → 送緩衝中較新事件，避免加入瞬間漏掉更新。後端重啟同樣從 DB 恢復。

SDK 指數退避加隨機擾動重連。斷線時 Host 翻頁暫停並顯示離線；不排隊補送未確認的 NEXT。送出後未收到 ack，可用同一 commandId 查詢／重送，以去重結果確定是否已執行。Audience 可以瀏覽已允許的本機內容，回線重取正式狀態。

Standalone（獨立播放）使用本機 Controller，不需要伺服器；連入課堂後正式狀態改由伺服器決定。不能在連線斷掉時無提示改回獨立播放。

計時器以 deadlineAt 與 serverTime 校正，本機自行倒數；pause 儲存剩餘毫秒，resume 重新產生 deadline。結束由後端可恢復任務判定；每次讀取也重新推導，避免重啟後卡在 running。答案逾時以伺服器時間判斷，不依賴學生畫面。

## 6. SDK 與外部 React 整合

```ts
interface PresentationManifest {
  schemaVersion: 1;
  id: string;
  revision: string;
  slides: { id: string; revealSteps: number }[];
  capabilities: {
    goto: boolean;
    reveal: boolean;
    audienceRender: boolean;
    annotation: boolean;
  };
}
interface PresentationAdapter {
  getManifest(): PresentationManifest;
  readState(): PresentationState;
  applyState(state: PresentationState,
    context: { source: 'server' | 'standalone'; version?: number }): void | Promise<void>;
  subscribeIntent(listener: (intent: NavigationIntent) => void): () => void;
  destroy(): void;
}
type NavigationIntent =
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'goto'; slideId: string; revealStep?: number };
```

Controller 提供 `next()`、`previous()`、`goto()`、`connect()`、`disconnect()`、`subscribe()`。所有本機按鍵、簡報筆、滑鼠按鈕、遠端 Host 都走 Controller。Adapter 負責把確定的 state 套用到 React UI，不再各自直接變更 slide index。

Adapter 觀察到既有程式的外部 state change 時，可轉成帶版本的 goto intent，但 applyState 的回音必須抑制。正式推薦整合是接管原有 navigation handler（翻頁處理器），避免先改本機再回報造成競態。使用 apply token 或來源標記抑制，不用固定時間忽略所有變動。

React binding 公開 `PresentationProvider`、`usePresentationController()`、`usePresentationState()`、`useClassroom()`。React unmount／StrictMode（開發重掛載）不可留下重複 WS、鍵盤 listener 或訂閱。

鍵盤 PgDown = next、PgUp = previous；輸入框、textarea、contenteditable 和組字時不攔截；預設忽略 repeat（長按重複）。Display 若允許翻頁，使用受保護的 Host 身分；純 Audience 不取得控制憑證。

导航规则：next 先完成目前頁剩餘 Reveal，再進下一頁 step 0；previous 先退一步，step 0 時回上一頁最後一步；邊界不循環。goto 未指定 step 時為 0；invalid slide／step 拒絕。

外部簡報是 URL／manifest／Adapter，不是把 React source 偽裝成原生 HTML slide。沒有 audienceRender 能力則學生只能用課堂工具，介面明确說明簡報僅投影；無該能力不得假稱已有學生跟隨。第一示例必須有 audienceRender 能力、讓學生可載入同份 deck，才通過核心里程碑。外部簡報未提供 annotation／PDF capture 時對應功能顯示不支援，原生引擎則完成全部 V1 能力。

## 7. Renderer、版型、主題與信任模型

作者與編輯 Agent 可以自由寫 HTML／CSS／JS，不做作者能力白名單。原始碼預覽與投影仍放在獨立 origin 的 iframe（內嵌頁面）執行，以防 source 取得平台登入憑證；這是憑證邊界，不是限制作者編輯能力。

Renderer origin 不接受 Host auth Cookie，不開放受保護 API 的 credentialed CORS。Runtime bridge 使用 MessageChannel（專用訊息管道）與明確目標 origin；驗證 iframe source、通訊握手 ID 與訊息 schema。Audience bridge 沒有 Host 操作能力；后端仍檢查每個命令。避免 same-origin iframe 同時允許 script 與 same-origin 又聲稱已隔離。

Global CSS → Theme CSS → Layout CSS → Slide CSS 有明確順序；JS 按 manifest 次序初始化，每頁提供 mount/unmount（掛載／清理）生命週期與 AbortSignal，切頁清理計時器、事件與 subscription。Global JS 在播放實例只初始化一次。投影／學生共享 Renderer，注入 `presentation.mode`、state 與課堂唯讀資料。

Reveal 使用 declarative group（宣告式群組）記載元素的 Enter／Exit 步驟；任意 goto 直接計算該步可見狀態，不能依賴先播放所有前步動畫。作者自訂 JS 仍可存在，但只有宣告式／可序列化狀態可保證重連與 PDF 重建；Runtime 可暴露設定 deterministic state（可重建狀態）的介面。

Theme manifest：schemaVersion、id、version、name、entry CSS／JS、layouts、assets、defaultTransition、customTransitions。Layout 有固定 id、命名 slots（插槽）、HTML／CSS／JS 與 content bindings（內容對應）；持續繼承引用確切主題版本。Detach 解析目前 Layout 與綁定，把可編輯 source 及素材引用保存在 Slide，不複製不穩定的執行中 DOM；先後截圖與內容比較驗收，無法轉換的自訂 Layout 顯示具體原因，不靜默丟失資料。

原生 slide 模型：id、title、html、css、js、layoutRef nullable、bindings、revealGroups、transition、pdfPolicy nullable。Global CSS／JS 在 revision root。UI 提供順序管理、duplicate、move、source tabs、preview、theme／layout、素材、interaction 綁定；不新增講稿欄。

## 8. 學生導航與工具呈現

LOCKED 強制套用正式 state，不能本機 reveal；切回 LOCKED 立即回講師位置。

FREE 可任意瀏覽，手動瀏覽退出跟隨；提供「回到講師目前位置」。

PROGRESSIVE 使用講師**當前位置**為可瀏覽上限，不是曾到達的最高頁。講師往回跳時，非跟隨學生若超出新上限，也拉回允許範圍；同頁 Reveal 不得超過講師。先前頁可看全部 Reveal。

Lobby 提供跟隨／從頭開始；LOCKED 只允許跟隨。瀏覽限制是 UX（操作體驗），不是防止學生取得 source 的安全機制。

OFFER 發通知，點開成浮動視窗，可關閉；重連不重新強迫彈出，未關閉的提供項仍在工具列表。FORCE 全部學生直接進工具全視窗；同時最多一個 forced 工具，新的取代舊的，關閉後回到原來的簡報位置／跟隨狀態。FORCE 不呼叫瀏覽器全螢幕 API。

教師進入有題目綁定的 Slide 只見提示，不自動開始。課堂結束停止新答案／訊息／繪圖，依已定結果可見性唯讀回顧；關閉加入代碼，既有參與者仍可讀自己可見資料。

## 9. 教學工具的精確規則

### 題目與測驗

Question definition：id、version、type、prompt、options、constraints、quiz nullable；quiz = correctAnswer、explanation、timeLimit nullable。Answer 與 correctAnswer 按題型分開驗證。

V1 題型：choice（單選／複選，選項 id）、word_cloud（詞語列表）、rating（數值範圍與步距）、open_text（文字）、ranking（不重複且符合指定選項集合的排序）。詞雲初版精確詞語聚合／空白正規化，不引入 LLM 或中文語意分詞承諾。

一個 question 可以在同課堂開多個 run（作答輪次），每次獨立結果。題目 open 時鎖定 definition；改題另開 run。開放期間允許改答案，close／到 deadline 後拒絕。

Result visibility：Live 即時聚合；After Close 關閉後聚合；Manual 等 Host reveal；Never 不回傳 Audience 聚合。Audience 可讀自己答案，不能讀其他人明細。Quiz 正解與解析只在 close 後、依相同 reveal 規則回傳；open 時所有學生 payload 均移除正解。Host 可看所有結果。匿名報表不暴露裝置識別。

### Q&A 與 Chat

每課堂自動建立 main board，可建其他 board。moderation 關閉時直接 visible，開啟時 pending；Host 可 visible／reject／answered／archive／highlight。Audience 只見 visible／answered 且未封存的問題，不見待審內容；匿名只隱藏顯示姓名，後端仍記 participant 防止重複投票。

Highlight 每 board 最多一題；board 關閉停止新增，既有內容可讀。問題與 Chat 純文字顯示，避免把學生內容當作者 HTML 執行。初版每人送訊息上限、長度與頻率可配置，默认文字 2,000 字；發送節流各領域獨立。

### 白板

Host 畫、Audience 唯讀。共用 engine 支援空白板與註記目前頁。筆畫使用正規化座標（0–1），註記綁 slideId，不改 source。pen／eraser／color／width／undo／redo／clear；undo／redo 針對操作 ID，clear 可還原。多 Host 操作依伺服器排序，預設 undo 本人最近操作，避免誤撤另一位 Host。記錄向量筆畫，不每幀傳 bitmap（點陣圖）。

## 10. 歷史課堂載入

建立課堂時提供載入選擇：工具設定、題目、白板內容、問答內容、簡報位置。預設只勾工具設定與題目；計時器重設 idle，題目重設未開啟。

簡報位置僅同 revision／manifest hash 時可自動載入；不同版本要檢查 slideId 存在並由 Host 明確選擇映射，不猜頁碼。白板同樣檢查 slideId，無法映射的保留為歷史參考。

回答與投票結果、Chat、參與者不複製成新課堂紀錄；可透過「歷史參考」查看來源結果，UI 清楚標來源，不混入當堂統計。Q&A 可選複製文字與 answered 狀態，不複製票數及參與者身分；新 ID 記 source question id。白板複製 snapshot，不複製可還原至來源個資的 actor 欄。

live 中載入以 preview（載入預覽）先列覆寫／新增差異，Host 確認後帶 baseVersion 套用單一交易。禁止覆寫開放中的 run 或清空當堂答案；對衝突設定新增新 instance。記錄 session_imports 與來源版本，可回顧 provenance（来源脈絡）。

## 11. REST、MCP 與版本交易

REST 前綴 `/api/v1`。資源：auth、presentations、revisions、snapshots、slides、themes、assets、change-sets、sessions、participants、questions、runs、qa-boards、drawings、exports、ws-tickets。WS `/ws/v1/sessions/:id`；MCP `/mcp`。

使用 JSON Schema 為題型與協定定義，OpenAPI 產生 REST TS types；協定變更更新跨語言 fixtures。HTTP 400 驗證、401 未登入、403 無權限、404 不存在／不暴露他人私有資源、409 版本衝突、413 過大、429 節流。

MCP 最少：list/read presentation_manifest、create/duplicate/move/delete_slide、read/write_slide_source、read/write_global_source、set_theme、list/upload_assets、create_question、attach_interaction、begin_change、commit_change、abort_change、list/diff/restore revisions、create_snapshot、preview_url。模板與素材讀取可作 MCP resources（可讀資源）；工具操作共用同一服務。

begin_change 建立 draft，帶 baseRevision；後續修改只寫 draft，不長時間占用 DB transaction。upload asset 可以先 stage（暫存）檔案，只有 commit 後成為可用引用。commit 檢查所有 source／references／baseRevision，在一個 DB transaction 更新 presentation head、保存一個完整 revision、素材引用與事件。任一步失敗不發佈任何部分改動，暫存檔以 TTL 清理。跨檔案儲存的 rollback 以「不可見的暫存內容＋交易引用」實現，不聲稱檔案系統本身有 DB 交易。

Human 編輯也使用 baseRevision；遇衝突呈現 diff（差異）與重新載入／手動合併，不自動覆蓋。初版 full snapshot（完整快照）儲存與文字欄位 diff；不做 delta-only（只有差量）的脆弱還原鏈。命名快照不另複製內容。被 revision 引用的素材不能實體刪除；解除所有引用後垃圾回收。

## 12. 登入與憑證邊界

作者帳號＋密碼登入，初版由 CLI 建立，密碼用 Argon2id。Host 使用 HttpOnly／Secure／SameSite Cookie session（登入工作階段）；敏感 HTTP mutation 驗證 Origin 與 CSRF token。初版不加 OAuth 與公開註冊。

Audience 用每課堂匿名 participant 憑證；加入 code 只能取得 Audience 身分。participant token 綁課堂，刷新仍維持同一參與者；匿名不是完全無技術識別。Host session 與 Audience Cookie 路徑／用途分離。

WS ticket 由已驗證 API 簽發，30 秒內有效、單次使用；URL log 遮蔽票證。外部 deck SDK 不拿作者登入 Cookie，只取得綁課堂、綁角色的短期連線票證；Host SDK 以平台配對頁／Popup（配對彈窗）經驗證 origin 與 nonce 傳遞票證，再與已登錄的外部 origin 交換更新票證。Audience 用公開加入流程得到自己的票證。外部 deck 的執行碼屬使用者信任的作者 source；票證只能用於當堂 runtime，不能讀作者資料庫／其他簡報／進行編輯。

REST／MCP 使用獨立可撤銷 API token，scope（授權範圍）至少 authoring:read/write、assets:read/write、classroom:read/control。能力依帳號與課堂成員授予，不向 Audience 發 Host 憑證。

## 13. PDF 與素材

PDF 匯出 native revision，跑在專用 Chromium worker，沒有作者登入 Cookie。Presentation default 可被 Slide override。Final State Only 輸出最後 Reveal 步；Every Reveal Step 包含 step 0 到最後一步，Enter／Exit 直接重建狀態。工具結果需明確提供課堂來源與權限，初版一般 PDF 不帶即時課堂資料。

渲染等待 fonts.ready、圖片與 `presentation.ready()` hook；預設每頁上限 15 秒，明確記錄等待失敗。影片輸出作者指定 poster；互動 canvas 可用 capture hook；無法穩定靜態化的內容在匯出報告列出。任意 source 若存取內部網路，worker 以網路邊界禁止內網／雲端 metadata 及重導繞過，仍可使用允許的公開外部素材；作者編輯能力不因此加沙箱白名單。

素材以 hash 去重儲存，仍有每個作者的引用授權；檔案存 app 外，storage key 不使用使用者提供的路徑。User/global 與 presentation 資產由 presentation_id 區分。預設單檔 50 MiB 可配置；拒絕路徑穿越的 Theme 壓縮包。受保護資產透過短期來源 URL 供 Renderer／PDF 使用，不能把作者 Cookie 帶進去。

## 14. 部署、維運與觀測

Compose：nginx、web build、api、postgres、PDF worker；持久 volumes 保存 PostgreSQL、素材與匯出結果。Web、API、WS 同主站 origin，Renderer 使用不同 origin。外部 SDK 的 CORS 與 postMessage origin 只接受已登錄來源，不使用 credentialed wildcard。

API 初版單 worker，worker/dispatcher 共用 DB 與有序 outbox。部署擴到多 API worker 前必須通過跨 worker 重連／廣播測試，不能只增加 Uvicorn workers。

紀錄 request_id、command_id、session_id、延遲、錯誤碼；不記 Cookie／ticket／API token／答案原文。指標包含活躍 WS、命令提交延遲、outbox 積壓、重連頻率、PDF job 延遲。每日 DB 備份與素材備份；交付前在空環境驗證一次還原。

程式碼與設定用 Git；密鑰環境變數、範例只有 placeholder。CI（自動檢查）跑格式／types／有意義的測試／build；migration 在暫存 DB 檢查，正式執行前備份。

## 15. 開發任務與依賴順序

每個階段交付可執行示例、必要測試、文件更新；完成後提交一個或數個聚焦變更。下一阶段不重新選技術。

| 階段 | 實作任務 | 驗收出口 | 粗估有效工作量 |
|---|---|---|---|
| P0 基線 | 建 monorepo、Compose、CI、正式規格鏡像、JSON schema、導航 fixtures | 一個指令启动開發環境，前後端 build，契約不漂移 | 1–2 天 |
| P1 課堂核心 | users/auth、API tokens、sessions、participants、join、WS tickets、權限與 runtime schema | 兩個 Host 與學生可加入；無簡報課堂可成立 | 2–3 天 |
| P2 同步＋SDK | transaction reducer、dedupe、outbox、snapshot/reconnect、Core／React、示例 deck | 平板／鍵盤共同控制且重連／重啟一致 | 3–5 天 |
| P3 Audience | Lobby、三政策、follow、本機位置、Display、OFFER/FORCE | 講師回跳及切 LOCKED 正確約束；強制工具關閉可恢復 | 2–3 天 |
| P4 首批工具 | timer、choice run/response、四結果政策、main Q&A、工具保存 | 一次真實示範課堂完成；結果不泄漏 | 3–4 天 |
| P5 原生作者核心 | full revisions、最小 edit/preview、slide 管理、HTML Runtime、Reveal、transition/goto | 舊 React 與原生 deck 都跑在同一課堂協定 | 4–6 天 |
| P6 完整作者能力 | themes/layout/detach、素材、diff/restore/snapshot、REST/MCP、batch | Agent 一批修改形成一 revision；衝突與回復驗證 | 4–6 天 |
| P7 完整課堂 | 全題型／Quiz、額外 Q&A、Chat、drawing、歷史參考／載入 | 多次課堂隔離，白板可恢復，來源可追溯 | 4–6 天 |
| P8 匯出與交付 | PDF worker、實際裝置 QA、負載、備份還原、部署文件 | 21 項矩陣完成，PDF 比對與實際試教通過 | 3–5 天 |

合計約 26–40 個有效開發日；若每天約 3 小時、每有效日按 6 小時估計，相當於約 52–80 天。第一可用版本 P0–P4 約 11–17 有效日。這是範圍估算，初步同步實測後校正；不要為赶日程默默刪產品決策。

P5 先完成版本最低基礎，使編輯有可靠保存；P6 再擴充完整 Agent／主題工作流。同期題目可先直接在課堂建立，之後補原生 Slide 綁定。不需要等完整編輯器才能試教。

## 16. 必要驗收與效能目標

| 類別 | 必測情境 |
|---|---|
| 同步 | 電腦 next、平板 previous/goto、兩 Host 同時 next、重複 commandId、相同 ID 不同 payload、過期 goto、亂序事件 |
| 恢復 | 中途加入競態、發出後 ack 遺失、WS 斷線、伺服器重啟、outbox 通知遺失、最新 snapshot |
| 權限 | Audience 偽造 Host 命令、跨課堂 token、過期票證、Renderer 不能取得作者 Cookie、學生 payload 無正解／未公開結果 |
| 政策 | FREE 手動離開 follow、PROGRESSIVE 同頁 reveal 上限／講師回跳、切 LOCKED、Lobby 選項 |
| 工具 | FORCE 取代／關閉、OFFER 可收起、計時 pause/resume／重啟、deadline 答案、結果四政策、多 run 隔離 |
| 作者 | 升版不中斷課堂、Detach 前後版面、Reveal enter/exit/goto、JS cleanup、全批失敗、版本衝突、還原形成新 revision |
| 歷史 | 來源不變、新課堂無舊答案、slideId 不相容、live 載入不能覆寫當堂作答 |
| 白板 | 多 Host 順序、比例縮放、undo/redo/clear、斷線 snapshot、筆畫重複去重 |
| PDF | 每步／最後步混用、Enter/Exit、字型圖片等待、capture、失敗可解釋 |
| 裝置 | 電腦 Chrome、iPad Safari、手機 Safari/Chrome；真實簡報筆 PgUp/PgDown；touch 操作與方向切換 |

初版容量目標：單課堂 50 Audience + 2 Host，合計 3 個同時課堂；受控同區網路 p95（95%操作）命令提交到畫面套用 ≤300ms，重連後取得最新 state ≤3 秒。這是待驗證的目標，不宣稱已達成。負載測試需含問答／投票流量與慢 Client，慢連線 queue 設上限，超限斷開重取 snapshot，避免無限記憶體堆積。自動測試不能代替 iPad／簡報筆實測。

## 17. Decision 01–21 對照

| 決策 | 落地階段與驗收 |
|---|---|
| 01 每頁 source＋global | P5：三 source 欄與 global，保存／重載一致 |
| 02 Layout／Detach | P6：持續引用與 detach，內容／截圖比較 |
| 03 Theme package | P6：manifest、CSS/JS、版型、素材與版本引用 |
| 04 Group／Enter／Exit | P5：任意步重建、倒退／重連不漂移 |
| 05 基本／自訂轉場 | P5/P6：none/fade/slide、主題默认與註冊 |
| 06 所有 Host 控制 | P2：平板／電腦併發命令 |
| 07 不提供講稿 | 全階段：無講稿欄與獨立系統 |
| 08 共用 Renderer | P5：display/audience 模式共用原生引擎 |
| 09 匿名／暱稱 | P1：每課堂選擇，無學生註冊 |
| 10 多 Session＋歷史 | P1/P7：資料隔離，載入選項與來源 |
| 11 Lobby | P3：加入與政策約束 |
| 12 多 Q&A Board | P4/P7：main＋追加 board，審核／票數／突出顯示 |
| 13 手動啟動互動 | P4/P5：Slide 顯示提示，未下命令不開題 |
| 14 四結果政策 | P4：網路 payload 與畫面兩層驗收 |
| 15 白板＋註記 | P7：共用 drawing，source 不被修改 |
| 16 PDF default/override | P8：混合每步／最後步匯出 |
| 17 修訂＋命名快照 | P5/P6：diff／restore／named pointers |
| 18 兩層素材 | P6：global／presentation、API／MCP可管理 |
| 19 線性＋跳頁 | P2/P5：stable slideId，不建分支圖 |
| 20 高階＋raw＋batch | P6：共同服務、原始碼存取、單 revision／rollback |
| 21 SDK＋Adapter | P2：Core 不綁框架、React binding、單 Controller |

## 18. 開發 Agent 執行指令

從 P0 開始依序完成。先讀正式產品規格與本文件；如 repository 有 AGENTS.md，讀取適用指示。將產品規格放 DECISIONS.md，任務／進度放 IMPLEMENTATION_PLAN.md。不要修改或擴張已定產品決策。

建立可執行 monorepo，採本文件技術選型與分層。先寫 protocol／schema 與導航 fixtures，再實作課堂狀態交易與 SDK。以 examples/react-deck 作第一端到端入口，同時保留 classroom-only 示例。不得以廣播 NEXT/PREV 取代保存正式狀態，不得直接靠鍵盤注入猜頁數。

每個階段完成必要測試／build／migration 檢查、更新驗收紀錄與提交；只在真正阻斷需求的未知資訊上提問，一般檔名／元件拆分依本規劃自主處理。新發現若改變產品行為，列具體差異；不以 TODO 當作完成。

交付需包含啟動命令、env.example、seed 作者帳號流程、兩個示例、SDK 整合說明、API／MCP 使用、實際驗收紀錄、備份還原、限制與失敗復原方式。正式部署另依使用者指定環境執行；本次規劃不代表已授權操作未知正式主機。

## 19. 技術依據

下列為技術能力參考，整體架構與具體介面是本專案的工程設計，不聲稱由參考文件指定。

- [FastAPI WebSockets](https://fastapi.tiangolo.com/advanced/websockets/)：WebSocket 與依賴驗證入口。
- [PostgreSQL Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html)：交易內 row-level lock（資料列鎖）基礎。
- [MDN iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe)：iframe／origin／sandbox 能力與限制。
- [MCP Architecture](https://modelcontextprotocol.io/docs/learn/architecture)：MCP 工具／資源及通訊架構。

執行開始時核對實際套件版本；將選定版本與必要相容性紀錄写入 repository，不沿用未驗證的最新版假設。