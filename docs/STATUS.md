# 本輪實作狀態｜2026-10-03

原有課堂核心已推送且由使用者部署。本輪從 c91c2e2 接續新增功能，先完成本地提交與審核，依使用者授權推送至 main；正式站點尚需部署更新。

| 功能        | 已實作                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| 作者端      | HTML／CSS／JS、Global source、頁面增刪複製重排、HTML／JSON 上傳、命名／封存、預覽、含素材的 JSON 備份                   |
| 原生引擎    | 固定 1920×1080、opaque iframe、共用播放／PDF 引擎與 CSS、JS mount／cleanup／AbortSignal、Reveal 群組、轉場              |
| 主題／素材  | 明亮／深色、封面／雙欄、自訂 Theme JSON 與 Layout source、bindings／Detach、共用／單份素材、簽名 URL 更新及引用刪除保護 |
| 版本／Agent | 完整不可變修訂、衝突檢查、還原／命名快照、課堂凍結修訂、MCP token、原子批次、draft、暫存素材提交／取消／逾期            |
| PDF         | 綁定修訂、獨立 cookie-free worker、相同引擎／字型、final／every_step、授權下載、期限／頁數限制及錯誤回報                |
| 題型／工具  | 單／多選、文字雲、評分、文字、排序、Quiz／期限／結果政策；白板／註記／undo／redo／clear、聊天、Q&A 開關與審核           |
| 歷史載入    | 預覽與版本檢查、選擇題目／問答板／匿名歷史提問／白板／設定／簡報／位置、來源記錄，不混入答案／參與者／聊天／票數        |

## 驗證與限制

環境恢復後，API 33 passed／1 skipped、SDK 7 項測試、12 個 Chromium 情境及完整前端建置均通過，包含新增 Detach 生命週期驗證。PostgreSQL 專屬測試在本地明確跳過。Chromium 包含原生三模式九尺寸、中文字型確實載入、Cookie 隔離、不重複 mount、白板筆跡、學生聊天、文字雲、歷史載入及實際 PDF 下載。PDF 測試也檢查三個 reveal 頁及版型／JS。

SQLite migration upgrade／downgrade／upgrade 與 PostgreSQL offline SQL 可驗證 schema 生成；本地沒有 Docker／PostgreSQL daemon，不能代替真實映像及 PostgreSQL 併發驗證。既有核心 PostgreSQL 測試曾於 CI 通過，本輪新增項目需於推送後重新確認 CI。

不宣稱完成整份規劃 V1。跨來源 SDK pairing、跨作者 Host、細分 Agent scopes、外部物件儲存／blob 去重、正式 outbox、容量目標與 iPad／Safari／簡報筆仍待實作或驗收。WS 已改為單 worker 的提交後通知與 Event 補送，移除每連線 150ms 快照輪詢；跨程序通知尚未實作。詳見 [realtime.md](realtime.md)。

可上傳 HTML／Lectern JSON；PPTX／Keynote 不會自動轉成可編輯 HTML。素材目前保存在 DB。播放使用 opaque sandbox，未配置專用 Renderer 網域；PDF 阻擋遠端資源，需要素材庫或內嵌來源。工具數量、復原、聊天展示及匯出限制見 [authoring.md](authoring.md)，部署見 [upgrading.md](upgrading.md)。

即時同步重構驗證：API 52 passed／3 skipped、核心 8 項測試、完整建置、既有 12 項 Chromium 情境與 Presentation Experience 情境均通過。3 項跳過為 PostgreSQL 專屬測試；尚未進行正式 PostgreSQL 容量驗收或多 worker 驗證。
