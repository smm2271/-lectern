# 投影片畫布：不同模式與尺寸的排版一致性

## 本次來源核對

2026-10-02 重新讀取 Notion Canonical Product Spec（最後編輯時間 05:46:57Z）及專案實作計畫。正式決策仍為 01–21；Decision 08 要求 Display／Audience 共用 Renderer，並容許作者透過 mode 明確調整呈現。

本輪使用者已貼上共用資料來源「回應：保持簡報模式一致」全文，依此核對與修正。核心不變條件：**Slide coordinate system（投影片座標系）固定；Viewport（可用視窗）只能改變整體 scale（縮放倍率），不得改變 Slide layout（排版）。** 目前採文中的 1920 × 1080 基準；正式規格未另增編號，本文件記錄使用者最新來源要求。

此要求適用 Host 預覽、Display 展示、Audience／Guest 訪客簡報預覽；互動工具與外層介面使用響應式設計。模式資訊不應使同一份投影片因 viewport 大小改變字級或換行。文中的 Notes 為介面示意，沒有覆寫 Decision 07「不提供講稿」。

## 發現與修正

原 React demo 雖共用 Deck，卻以裝置 viewport 決定文字大小，Display 另有字級覆寫；手機 Host／Audience 又把 16:9 改成 4:3。相同 slideId／revealStep 會有不同換行與相對位置。

現在 Host、Display、Audience 與 React Adapter 示例共用 `SlideViewport`：

- 目前共用示例採 1920 × 1080、16:9 邏輯畫布，縮放層與投影片排版層分開。
- `scale = min(availableWidth / 1920, availableHeight / 1080)`；置中、完整容納，剩餘空間留白。
- 畫布內字級、間距與排版固定，以單一 transform 等比例縮放；容器 ResizeObserver 處理面板與螢幕尺寸變化。
- Host 控制、Audience 導覽及課堂工具保留響應式介面；投影片本身不因介面斷點重排。
- 中文字型隨應用程式提供；Reveal 隱藏元素保留位置。

畫布縮小後文字也會縮小；本次沒有加放大／平移功能。百分比、Grid 與 Flex 可相對於固定畫布排版；投影片內容不使用實際裝置的 vw/vh 或媒體斷點決定幾何排版。

## 驗證與後續邊界

瀏覽器驗收比較實際元素位置、尺寸與文字 Range 行框，轉回邏輯座標；同一狀態在 Host／Display／Audience 的九種 viewport 應一致，且整張畫布在容器內、內容不裁切。另比較 React SDK 示例在九種尺寸的排版。

本次驗證只涵蓋內建 React deck 與 Chromium。未完成原生 HTML Renderer，也未驗證實體 iPad／Safari／PDF。未來原生 iframe 必須同樣使用固定的邏輯 viewport，否則作者的 vw/vh、media query 或 JavaScript 讀取 window 尺寸仍可能導致重排；不能僅靠外層 CSS transform 宣稱任意 HTML 已符合。

本次比對涵蓋來源列舉的 1920×1080、1366×1024、393×852、2560×1440，以及桌面、平板橫直向與手機橫直向；三模式、五個頁面／逐步狀態共 135 組，SDK 另有九種尺寸比對。

## 原生引擎更新

本輪已新增固定 1920×1080 的 opaque iframe，播放與 PDF 共用 native_runtime.js 及 native_base.css。Chromium 驗證涵蓋原生三模式九尺寸幾何、實際中文字型載入、sandbox 隔離、JS 導覽與 reveal 不重新 mount。PDF 以 screen media 使用相同引擎與字型。前述「尚未實作原生 Renderer」描述屬於上一輪狀態；實體 iPad／Safari 仍待驗收。
