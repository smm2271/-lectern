# 原生簡報與課堂工具

## 操作入口

教師登入後開啟「簡報庫」（`/presentations`）。新增空白簡報，或上傳 ZIP／HTML／Lectern JSON。原生簡報可編輯每頁 HTML、CSS、JavaScript，新增、複製、刪除及重排頁面。完整靜態 ZIP 使用獨立 Bundle Runtime，規格見 [簡報體驗](presentation-experience.md)。原始 HTML 可執行程式，播放於無 `allow-same-origin` 的 sandbox iframe，不能讀取教師頁面 DOM 或 Cookie。

投影片永遠在 1920×1080 排版；Host、Display、Audience、編輯器預覽與 PDF 共用 `native_runtime.js`。播放 iframe 的 viewport 本身也是 1920×1080，外層只等比例縮放。預設中文字型由專案提供，PDF 工作程序內嵌相同字型。作者指定自己的字型時，請將字型上傳素材庫並於 CSS 使用 `asset://...`。

「儲存修訂」保存完整文件；多裝置／Agent 基於同一修訂修改時，後寫者收到衝突，不覆寫前者。開課使用目前**已儲存**修訂的凍結副本，課堂不跟隨作者端修改。版本還原會建立新修訂；命名快照指向確切歷史修訂。簡報可重新命名、封存及解除封存。

「開啟預覽視窗 ↗」在獨立視窗即時呈現目前草稿，可拖到另一個螢幕；編輯、素材引用與投影片選擇會自動同步，滑桿切換 reveal step。此預覽不建立課堂。「Reveal 群組」範例：

```json
[{ "selector": ".answer", "enter": 1, "exit": 3 }]
```

`enter` 起顯示；`exit` 起隱藏，可省略 exit。逐步顯示數需涵蓋群組範圍。頁面切換才重新 mount；只切換 reveal 不會重跑頁面 JS。Global／Theme JS 每個播放實例只執行一次。Layout、Slide JS 可 `return () => {...}` 清理；`presentation.signal` 可用於 listener／fetch 的 AbortSignal。`presentation.mode` 為 host／display／audience／export；`presentation.next()`、`previous()`、`goto(id,step)` 經父層導覽規則處理。Display 沒有控制權，Audience 僅能在目前政策允許的範圍本機瀏覽。

## 主題、版型、素材與備份

內建明亮／深色主題與封面／雙欄版型。Theme JSON 可編輯 CSS、JS、layouts、metadata；Layout 提供 HTML／CSS／JS。`{{content}}` 插入頁面 HTML，其他 `{{name}}` 插入 bindings。套用版型後仍保留引用；Detach 將版型與綁定解析成可編輯原始碼，不擷取不穩定的執行中 DOM。全域 CSS → Theme CSS → Layout CSS → Slide CSS 依序套用。

可選無轉場、淡入、滑入；自訂 theme 的 `defaultTransition: "name"` 可用 CSS `.lectern-transition-name` 提供動畫。匯出採穩定畫面，略過內建轉場。

素材可屬於單份簡報或共用庫，預設單檔上限 50 MiB；以 `asset://UUID` 在原始碼引用。Renderer 取得一小時有效的簽名 URL，課堂每 30 分鐘更新，不重啟頁面 JS。素材可預覽／重新命名；被歷史修訂、草稿或課堂引用者不能刪除。此版二進位資料保存於 PostgreSQL，尚未換成外部物件儲存及跨引用 blob 去重。

「匯出 JSON」包含草稿及其素材，重新上傳會建立獨立簡報與新的素材引用；整包素材合計上限 50 MiB。單一 HTML 匯入的相對檔案路徑請改成素材引用；完整 ZIP 匯入可保留原有檔案結構。PPTX／Keynote 不會自動轉成可編輯 HTML；任何框架的靜態簡報均可匯入 ZIP，使用 SDK Adapter 可精確同步導航與還原狀態。

## PDF

在編輯器的 PDF 區域按「產生 PDF」，完成後下載。工作綁定不可變修訂；每頁可選 final（最後一步）或 every_step（0 到最後一步各一頁）。獨立工作程序使用無 Cookie 的 Chromium、相同原生引擎與 screen media；等字型／圖片與畫面幀就緒後列印。

PDF 只載入內嵌內容與素材庫資源，外部網路請求被阻擋；遠端圖片請先上傳素材。單工作限制 90 秒、最多 1,000 頁；錯誤可於 UI 查看。每位作者同時最多三個未完成工作。中斷超過三分鐘的工作會標為失敗，可重新產生。HTML 的長時間非同步資料載入、影片及無限動畫不保證產生預期靜態內容。

## Agent MCP

簡報庫／編輯器「Agent MCP 存取」可建立及撤銷 token；只顯示一次，有效 90 天。HTTP 端點為 `/mcp`，使用 `Authorization: Bearer TOKEN`，JSON-RPC initialize → tools/list → tools/call。這些 token 授權同作者的 authoring／assets／export；不提供教師課堂控制憑證。

工具涵蓋 presentation／manifest／slide／global source 讀寫、增刪重排頁面、主題與 Detach、素材、題目庫與綁定、revision list／diff／restore、snapshot 與預覽入口。變更工具帶 `baseRevision`；`batch_edit` 的 operations 在一個交易全部成功後只建立一個修訂。

多步修改先 `begin_change`，再 `apply_change`，最後 `commit_change`；可 `rollback_change`／`abort_change`。draft 有效 24 小時。`upload_asset` 帶 changeId 可暫存素材；提交前不出現在素材庫，也不能被正式修訂引用。提交版本衝突時所有發布動作回滾；取消或逾期會刪除暫存素材。逾期清理由常駐 worker 執行。

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "batch_edit",
    "arguments": {
      "presentationId": "UUID",
      "baseRevision": 1,
      "operations": [
        {
          "type": "write_slide_source",
          "slideId": "SLIDE_ID",
          "source": { "html": "<h1>新內容</h1>" }
        }
      ]
    }
  }
}
```

## 課堂工具與歷史載入

既有单選之外，可建立多選、文字雲、評分、開放文字、排序及 Quiz，設定正解／說明、作答期限與 live／after_close／manual／never 結果政策。題目手動開始／結束；學生可在期限內修改自己的回答。Audience 結果不含參與者 ID；Quiz 正解只在關閉且結果可見時公開。投影片綁定題目可在編輯器用 questions JSON 定義，開課建立新的待開始題目。

白板支援空白及原生投影片註記，筆色／粗細、復原／重做／可復原的清空；normalized 0–1 座標保存，Audience 唯讀。每板最多 500 筆，每筆 500 點；最近 30 次操作可復原（歷史上限另為 2 MiB）。聊天由 Host 開關，可提供／強制聊天檢視；傳送內容以純文字顯示。重新載入保留白板與聊天，介面展示最近 500 則訊息。

Host 的「載入歷史課堂」先預覽，再勾選題目、問答板設定、歷史提問、白板、導覽設定、簡報或講師位置。載入不複製參與者、作答、聊天或票數；題目建立新實例，歷史提問匿名並保留來源，計時器重設。简報只可載入尚未綁定簡報的課堂；位置與投影片註記需相同 deck／revision，否則要求人工對應。確認會检查來源與目標版本，避免預覽後資料變更。來源紀錄保存在目標課堂，不覆寫現有作答。
