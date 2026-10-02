# 本地實作狀態｜2026-10-02

本輪完成課堂核心開發版，所有新 commit 保留 `implementation/local`。基礎提交為 GitHub 的 `dfb04abbc773a94fa783015134c4515285dda8ef`，精確保留原始 SHA 與歷史；未 push、未開 PR、未部署。

## 可審核的產品行為

- 作者登入、建立課堂、匿名／暱稱加入、QR 與代碼。
- 同一作者的多個 Host 裝置控制唯一狀態，學生收到角色專屬 snapshot。
- React Adapter 示例、獨立播放、Keyboard 控制；SDK 命令與教師操作共同走後端導航規則。
- Host／Display／Audience 與 SDK 示例共用固定邏輯畫布，等比例縮放，手機不再改成 4:3。
- Lobby、Follow、LOCKED／FREE／PROGRESSIVE；講師回跳時依目前進度限制學生。
- 計時器、單選投票、四種結果政策、Q&A 審核／贊同／突出顯示。
- OFFER 通知與浮動視窗、FORCE 接管、關閉後回到原位置。
- 相同 commandId 去重、過期絕對操作衝突、票證單次使用、Cookie＋CSRF、登出後 WS 憑證撤銷。
- 每課堂獨立 Audience Cookie，加入別的課堂不丟掉原本參與者身分。
- 到期計時器／題目重建並保存結束狀態，命令確認即時更新控制台版本。

## 規劃階段對照

| 階段  | 本輪狀態                                                          | 尚待事項                                                                     |
| ----- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| P0    | 工作區、lockfiles、導航 fixtures、命令 JSON Schema、CI 配置已建立 | REST TS codegen 尚未建立                                                     |
| P1    | 登入、課堂、參與者、票證、基本權限已實作                          | 跨作者 session_hosts 授權與 API/MCP 程式憑證                                 |
| P2    | 持久狀態、交易／去重、snapshot、重連、Core／React SDK 可用        | 完整 outbox dispatcher、跨來源 pairing                                       |
| P3    | Lobby／三政策／Follow／OFFER／FORCE 可操作                        | 完整裝置／Safari 驗收                                                        |
| P4    | Timer、單選投票／Quiz 後端欄位、Main Q&A；额外 Board API          | 更多 UI 設定、Q&A 開關、完整 Quiz 編輯與所有邊界驗收                         |
| P5–P8 | 尚未實作                                                          | 原生編輯器、主題／版型、素材、版本／MCP、其他題型、白板／Chat、歷史載入、PDF |

不將本輪標為完整 V1。原生 HTML Renderer 尚未建立；畫面中的示例是 React deck。

## 已執行驗證

| 項目                | 結果與範圍                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| API pytest          | 本地 15 passed、1 skipped；初次 CI PostgreSQL 16 passed                                          |
| PostgreSQL 併發測試 | 初次 GitHub CI 的 16 項後端測試通過，包含 PostgreSQL 併發測試                                    |
| SDK Vitest          | 7 passed；共用導航、跳頁驗證、PROGRESSIVE 回跳、Controller 正式狀態                              |
| TypeScript / Vite   | 全 workspace typecheck 與正式 build 通過                                                         |
| Schema              | JSON Schema 與 Pydantic CommandEnvelope 一致                                                     |
| Alembic             | SQLite upgrade → downgrade → upgrade 通過；另成功產生 PostgreSQL offline SQL，非 PostgreSQL 實跑 |
| Chromium            | 8 個端到端情境通過；三模式九尺寸排版／換行比對，沒有 pageerror                                   |
| 語法／未定義名稱    | Ruff E9/F63/F7/F82 檢查通過                                                                      |
| 畫面                | 實際截圖檢視，中文字型已隨 build 提供，不依賴外部 Google Fonts                                   |
| Git                 | 本地每項變更提交，待最終審核；未推送                                                             |

Chromium 情境：登入／建立／加入；React Adapter PgDown 同步教師與學生；FREE 本機瀏覽切 LOCKED 拉回；強制計時器關閉回簡報；投票送出與結果同步；學生重新載入恢复位置。

## 已知限制

1. PostgreSQL migration 與現有併發測試已在 GitHub CI 通過；容量目標及正式部署仍未驗收。
2. 本輪 WebSocket 用每連線 150ms 的持久狀態查詢，按版本推送；event 與命令結果持久保存，但不是正式 outbox＋LISTEN/NOTIFY 派送器。不宣稱 50 人／3 課堂／300ms 目標達標。
3. 同帳號多裝置 Host 可控制；跨作者的 Host 成員授權未完成。
4. SDK 示例走同來源；跨來源配對票證流程未完成。
5. Docker／Nginx／Compose 已提供配置，環境無 Docker，因此未实际建置；映像可用性與正式 HTTPS／Renderer origin 拓撲仍待驗證。
6. Chromium 手機尺寸不是 iPad Safari，也不代表真正觸控、簡報筆或網路品質驗收。
7. Starlette TestClient 對 httpx 有弃用警告，測試仍通過；後續相容性升級應另提交。
8. 本輪 source 與截圖不含真實學生資料、正式密鑰或本機 .env／測試 DB。

## 下一階段的具體入口

先在真實 PostgreSQL 執行已有測試與 migration，完成事件 dispatcher 和跨作者 Host；再進 P5 原生 source／Renderer／不可變 revision，最後擴充主題／Agent／工具／PDF。勿因骨架存在而標為已完成後續功能。

## 本輪資料來源與版面核對

重新讀取正式 Notion 規格並檢查目前 demo。已修正 viewport 字級、模式字級覆寫及手機比例變更造成的跑版。使用者已貼上共用來源「回應：保持簡報模式一致」全文；共用示例已統一為 1920×1080，135 組排版比對通過。具體來源、實作預設與原生 Renderer 後續限制見 [renderer-layout.md](renderer-layout.md)。

## 首次遠端自動檢查

使用者已授權推送至 implementation/local。2026-10-02 GitHub Actions run 36998473276：建置、SDK、Schema、Ruff、PostgreSQL migration 與 16 項後端測試通過；瀏覽器測試在強制計時器步驟逾時。測試連續送出需要 baseVersion 的絕對命令，未等待前一步的正式狀態確認。本輪改為等待「計時中」及「結束作答」後才發送下一個絕對操作，不放寬後端衝突檢查；失敗時也保存各模式截圖。
