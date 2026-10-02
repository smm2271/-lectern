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
- `command.ack`：操作已在 DB 提交，包含確定的新 state。Host 立即更新版本，避免連續操作落後。
- `command.rejected`：code 與角色可見 snapshot。前端顯示錯誤並重新定位。

目前 runtime state 每 150ms 查詢；只有 version／到期狀態改變才透過 WS 發送。持久 event 與 command result 在同一交易保存，但尚未完成正式 outbox dispatcher。不要把本階段描述成已完成 LISTEN/NOTIFY、多 worker 派送或效能驗證。

## 重連

先經 API 取得 30 秒單次 WS ticket。連線後取得 snapshot；已送出但未確認的命令使用相同 ID 重送，後端去重。尚未送出的离線操作不排隊。更小的版本忽略；SDK 示例與控制台共用此規則。

## 結果資料

開放中的 Quiz 不向 Audience 回傳正解／解析；永不公開結果政策不向學生回傳聚合。私有結果不能只靠前端隱藏。Audience 只得自己的答案與允許的聚合。

目前每個課堂有單一 owner，多個已登入此作者帳號的装置皆能控制。跨作者 Host 成員授權尚未完成。正式跨來源外部簡報配對仍待實作。
