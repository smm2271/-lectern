# Presentation Experience

## 完整 Web Bundle 匯入

大廳與簡報庫接受 `.zip`、`.html`、`.htm` 與 Lectern `.json`。將任何框架的靜態 build 輸出壓縮後上傳 ZIP；資料夾不必叫 `dist`。套件不可依賴開發伺服器、SSR 或後端。

ZIP 保留原有目錄、JS 模組、CSS、圖片、字型與 JSON 資源。根目錄的 `index.html` 優先作為入口；否則尋找唯一的 `index.html`。多個候選入口時，在套件根目錄放置 `lectern.json` 指定入口。入口與根路徑相對於該設定檔。

```json
{
  "protocolVersion": 1,
  "entry": "index.html",
  "canvas": { "width": 1920, "height": 1080 },
  "slides": [
    { "id": "intro", "revealSteps": 0 },
    { "id": "demo", "revealSteps": 2 }
  ],
  "keyboard": { "next": "ArrowRight", "previous": "ArrowLeft" }
}
```

`canvas` 可選，預設 1920×1080；每一邊支援 320–7680。比例取決於這組固定座標，所有裝置只做整體縮放。若無逐步顯示，可用 `slideCount` 代替 `slides`，產生 `slide-1` 等 ID。未提供頁碼時，以單一 Web 頁面與最多 1,000 個鍵盤步驟操作，不顯示虛構頁數。

未使用 SDK 的套件，Runtime 會以 ArrowRight／ArrowLeft（或設定的按鍵）傳送合成鍵盤事件，並在重新加入時重播步驟。設定可使用 ArrowRight、ArrowLeft、PageDown、PageUp、Enter 或空白。套件必須監聽這些按鍵；無法保證依賴隨機狀態、真實使用者事件或非線性操作的套件能精確還原。需要可靠的 goTo、逐步顯示與狀態還原時，使用 SDK Adapter。

## Bundle SDK

在 build 前引用 `@lectern/presentation-core` 的 `connectBundleAdapter`，註冊既有 `PresentationAdapter`：

```ts
import { connectBundleAdapter } from "@lectern/presentation-core";
const disconnect = connectBundleAdapter(adapter);
```

Adapter 提供 `getManifest()`、`readState()`、`applyState(position, context)`、`subscribeIntent(listener)` 與 `destroy()`；可選 `getPresenterNotes(position)`。`getManifest().slides` 的 ID、順序與 revealSteps 必須和 `lectern.json` 一致。next、previous、goto 意圖由父層送至正式課堂狀態，Runtime 再以 `applyState` 還原所有畫面。講者備註只呈現在教師端。

ZIP 最大 25 MB，展開後最多 50 MB、2,000 個檔案；拒絕越界路徑、符號連結、加密與重複路徑。套件以不可變 ZIP Asset 儲存，資源透過一小時有效、僅限該套件的簽名 URL 存取，並在只有 `allow-scripts` 的 iframe 及 CSP sandbox 下執行；不共享教師 cookie、DOM、localStorage 或 Service Worker。原生檔案引用會保留相對目錄，指向套件檔案的根絕對路徑會改寫為套件資源路由。

資源能力更新時，Bundle Runtime 會重新載入並還原目前狀態，讓長課堂中的延遲載入模組仍可取得有效 URL。套件可透過可攜 JSON 打包再次匯入。編譯後的網站內容請在原始專案修改並重新 build 後匯入；目前不將編譯 JS 拆成原生投影片編輯，也不使用原生 PDF 工作者匯出 Bundle。

## 學生與投影舞台

學生端綁定 viewport，沒有簡報下方的文件流內容。Q&A、Poll 和 Chat 使用桌面右側 Drawer／手機 Bottom Sheet；白板和強制檢視使用全畫面圖層。面板內可捲動，文件本身不捲動。非強制圖層可用 Escape 或關閉按鈕返回簡報，強制檢視需由講師關閉。

操作列在 3.5 秒無操作後淡出，滑鼠、觸控或鍵盤可喚出；操作列具有鍵盤焦點時保持顯示。投影片仍使用固定座標，不因裝置寬度重新排版。

投影端預設隱藏操作列；喚出後可開啟 QR Overlay、全螢幕及更多選單中的翻頁／黑幕。QR 不改變投影片的位置與縮放。在 Display URL 加上 `?join=1` 可先顯示加入畫面，再按「開始簡報」。公共工具畫面不提供教師管理或學生作答操作，投票結果遵守公開設定。

## 獨立即時預覽

編輯器的「開啟預覽視窗 ↗」會同步目前頁面、未儲存 HTML/CSS/JS、主題、圖片／素材引用、增刪投影片、Reveal 步驟與已儲存版本號。內容變更以 200ms debounce 經正式 preview API 解析，再透過每個編輯器專屬的 BroadcastChannel 傳送至視窗。資源簽名會定期更新。

Live Preview 與 Classroom 使用相同 `PresentationRuntime`／`NativeRenderer`／`SlideViewport`。Live Preview 不建立課堂、不產生歷史、不連接學生；「用已儲存版本開課」或 Bundle 的「測試簡報」才建立完整課堂。編輯器關閉時，預覽保留最後畫面並顯示未連線狀態。若瀏覽器阻擋彈出視窗，請允許本站的視窗權限。

## 驗證

`pnpm build`、`pnpm test` 與 API `pytest` 驗證程式碼及後端契約。`scripts/check-browser.py` 依序跑既有 `e2e.cjs` 與 `experience-e2e.cjs`，涵蓋原生固定畫布、SDK／Generic ZIP、未儲存即時預覽、學生面板、投影 QR 及跨畫面同步。可用 `E2E_SCRIPTS` 指定其中一個測試腳本。預設使用一次性 SQLite；PostgreSQL 鎖與實體 Safari／iPad 仍須在相應環境驗收。
