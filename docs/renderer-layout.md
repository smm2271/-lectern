# 投影片畫布：不同模式與尺寸的排版一致性

## 本次來源核對

2026-10-02 重新讀取 Notion Canonical Product Spec（最後編輯時間 05:46:57Z）及專案實作計畫。正式決策仍為 01–21；Decision 08 要求 Display／Audience 共用 Renderer，並容許作者透過 mode 明確調整呈現。

使用者本輪要求核對剛新增的對話。對話檢索兩次、檔案標題與內容查詢均未取得「保持簡報模式一致」完整原文。因此本輪只能修正已確認的尺寸依賴問題，不能宣稱完整核對新對話，也不新增已採納的 Decision 22。原生 Renderer、任意 HTML 與 PDF 仍屬後續範圍。

## 發現與修正

原 React demo 雖共用 Deck，卻以裝置 viewport 決定文字大小，Display 另有字級覆寫；手機 Host／Audience 又把 16:9 改成 4:3。相同 slideId／revealStep 會有不同換行與相對位置。

現在 Host、Display、Audience 與 React Adapter 示例共用 `SlideViewport`：

- 目前示例採 1280 × 720 邏輯畫布。這是實作預設，不是使用者鎖定的產品尺寸。
- `scale = min(availableWidth / 1280, availableHeight / 720)`；置中、完整容納，剩餘空間留白。
- 畫布內字級、間距與排版固定，以單一 transform 等比例縮放；容器 ResizeObserver 處理面板與螢幕尺寸變化。
- Host 控制、Audience 導覽及課堂工具保留響應式介面；投影片本身不因介面斷點重排。
- 中文字型隨應用程式提供；Reveal 隱藏元素保留位置。

畫布縮小後文字也會縮小；本次沒有加放大／平移功能。作者仍可在未来原生 Runtime 透過 mode 提供明確的替代內容，但預設排版不应隨裝置尺寸漂移。

## 驗證與後續邊界

瀏覽器驗收比較實際元素位置、尺寸與文字 Range 行框，轉回邏輯座標；同一狀態在 Host／Display／Audience 的五種 viewport 應一致，且整張畫布在容器內、內容不裁切。另比較 React SDK 示例在五種尺寸的排版。

本次驗證只涵蓋內建 React deck 與 Chromium。未完成原生 HTML Renderer，也未驗證實體 iPad／Safari／PDF。未來原生 iframe 必須同樣使用固定的邏輯 viewport，否則作者的 vw/vh、media query 或 JavaScript 讀取 window 尺寸仍可能導致重排；不能僅靠外層 CSS transform 宣稱任意 HTML 已符合。
