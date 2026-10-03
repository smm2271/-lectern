# 即時協定 v1：目前可執行範圍

Host、Audience 身分由後端認證決定，不接受訊息中的自宣告角色。

## 命令

```json
{
  "protocol": 1,
  "commandId": "client-generated-uuid",
  "type": "presentation.next",
  "payload": {}
}
```

`next/previous` 在鎖內以最新狀態計算。指定跳頁／政策／Host 工具操作另帶 `baseVersion`；過期拒絕，不偷偷套用到新狀態。Audience 作答／提問／投票不使用此全課堂版本條件。

現在實作的命令：presentation.next/previous/goto/set_policy、session.end、timer.start/pause/resume/reset、tool.offer/force/close、question.open/close/reveal、response.submit、qa.submit/vote/moderate/highlight。

## 回覆

共同欄位：protocol、type、sessionId、version、serverTime、payload；命令結果另有 commandId。

- `session.snapshot`：角色專屬完整課堂狀態與目前題目資料。
- `session.state`：持久 Event 的角色專屬 state、runs 與課堂／簡報描述。nativeDocument 是是否有原生文件的指示值，描述改變時由正式 native API 載入文件；一般更新沿用現有渲染器與素材。
- `session.ready`：重連補送完成，才開始重送尚未確認的命令。
- `command.ack`：操作已在 DB 提交，包含確定的新 state。Host 立即更新版本，避免連續操作落後。
- `command.rejected`：code 與角色可見 snapshot。前端顯示錯誤並重新定位。

持久 Event 與 command result 在同一交易保存，SQLAlchemy after_commit 才通知程序內訂閱者；回滾不通知。連線被喚醒後依 sequence 補送 Event，正常同步不呼叫 snapshot。通知可以合併，事件仍由 DB 排序提供。這是單 worker 實作，尚未完成跨程序 LISTEN/NOTIFY、正式 outbox dispatcher 或容量驗收。

## 重連

先經 API 取得 30 秒單次 WS ticket。第一次連線取得 snapshot；後續連線在 URL 加上 `lastVersion`（最後套用的 snapshot／state 版本），依序補送後收到 ready。每批最多 128 筆，連續補送至目前版本；版本越界、缺漏或舊格式事件時改送 snapshot。ack 不當作事件補送檢查點。已送出但未確認的命令使用相同 ID 重送，後端去重。尚未送出的離線操作不排隊。更小的版本忽略；SDK 示例與控制台共用此規則。

## 結果資料

開放中的 Quiz 不向 Audience 回傳正解／解析；永不公開結果政策不向學生回傳聚合。私有結果不能只靠前端隱藏。Audience 只得自己的答案與允許的聚合。

目前每個課堂有單一 owner，多個已登入此作者帳號的装置皆能控制。跨作者 Host 成員授權尚未完成。正式跨來源外部簡報配對仍待實作。
