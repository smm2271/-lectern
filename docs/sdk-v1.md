# Presentation SDK v0.1

公開套件：`@lectern/presentation-core`、`@lectern/presentation-react`。

Core 提供：PresentationManifest、PresentationAdapter、PresentationController、ClassroomClient、navigate、allowedPosition；`bindKeyboard` 是可選瀏覽器模組，Core 其餘計算不依賴 DOM。

React 提供：PresentationProvider、usePresentationController、usePresentationState。`useClassroom` 尚未提供，不應在其他範例直接引用。

可執行整合：`apps/web/src/ExternalDemo.tsx`，路由 `/examples/react-deck`。不帶 sessionId 使用獨立播放；帶 sessionId 使用已登入且有權限的同來源課堂票證。

所有按鈕／PgUp／PgDown 經 Controller。ClassroomClient 回傳 snapshot／ack 時，Controller.applyServer 更新確定的位置。Adapter.applyState 不再發意圖，因此不會產生回音。

目前外部示例需要 manifest 的 id 與 revision 和當堂相同；不相同直接顯示错误。這一階段未完成跨來源 pairing popup／credential renewal，或把未知既有 React source 自動改造成 Adapter。

如需接你現有 React 簡報，將讀取 slide index 的來源改成 usePresentationState，再把鍵盤／按鈕直接改呼叫 Controller。slideId 對應頁面固定 ID，revealStep 對應逐步顯示；不要另維護不同步的頁碼。
