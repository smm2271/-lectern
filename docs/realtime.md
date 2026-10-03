# 提交後通知與事件同步

API 保留同步 SQLAlchemy；DB 是正式狀態來源，command 的 Classroom `FOR UPDATE` 仍保留。`publish()` 在同一交易寫入狀態、版本與 Event，透過 SQLAlchemy `after_commit` 通知所有本程序的課堂訂閱者。HTTP 命令、WS 命令、新增題目／問答板與歷史匯入使用相同流程；回滾不通知。

每個 WS 使用可合併的 asyncio Event 等待通知，不占用資料庫連線或 thread。訂閱先於初始同步，讀取期間的新提交仍留下喚醒訊號，避免漏更新。斷線或身份失效會取消背景任務並移除訂閱。

正常同步讀取 `sequence > seen` 的持久 Event，每批最多 128 筆並檢查連續性；不重建完整 snapshot。Event 內保存當次 state 與題目投影來源，在提交時批次讀取全部題目／答案並計算一次聚合，推送時依角色裁切正解、結果政策與個人答案，絕不直接送出私有答案索引。事件保留成本隨答案及更新數量增加，尚未加入事件清理政策或增量壓縮。

Snapshot 僅讀取，不鎖 Classroom、不關閉題目、不增加版本。PostgreSQL 使用 REPEATABLE READ 保持投影版本一致。初次連線、拒絕命令後恢復、重連事件缺漏／舊格式時才使用。題目與答案各一次批次查詢，避免逐題 N+1。Event 也保留當時的課堂與簡報描述，載入歷史簡報時會通知已連線的渲染器切換。恢復與 pending command 重送規則見 [protocol-v1.md](protocol-v1.md)。

計時器以 deadlineAt 與 serverTime 在瀏覽器計算剩餘時間及完成狀態，不以連線輪詢產生 timer 更新。伺服器在 pause／resume 或其他寫入時仍計算正式有效時間。即使沒有下一次寫入，儲存的 timer status 也可能仍為 running；這不影響畫面計時或命令驗證。

題目到期由每個 API 程序的一個 lifespan 任務處理：啟動時處理已到期題目，之後睡到最近期限，或在題目期限變更後重新安排。不依賴任何學生連線或 snapshot。到期交易鎖 Classroom，持久化 closed 並發佈 Event，結果公开設定仍由後端處理。提交答案始終檢查實際 deadline，排程延遲不能延長作答時間。

身份在 ticket 消耗後、每個入站命令與每 30 秒重新驗證。教師登出後，閒置 WS 最遲在下一次低頻驗證關閉；若嘗試送出命令則立即重新驗證。閒置時沒有 snapshot／Event 輪詢，但仍有每連線 30 秒一次的身份查询。

## 部署邊界

**目前必須使用單 API instance、單 Uvicorn worker。** Dockerfile 明確指定 `--workers 1`，不可同時增加 API replicas。程序內通知無法喚醒另一個 worker，低頻身份檢查也不補做事件輪詢。下一阶段需要 PostgreSQL LISTEN/NOTIFY 或其他跨程序通知及可靠恢復機制；本輪不引入 Redis、不宣稱已支援多 worker。

SQLite 測試覆蓋閒置零快照輪詢、HTTP 提交喚醒多連線、回滾不通知、連續補送／缺漏恢復、個人答案與結果隔離、固定批次查詢數、無讀取者題目自動到期及身份撤銷。PostgreSQL 並發鎖與大量連線容量需在相應環境驗收。
