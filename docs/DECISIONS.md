# 產品決策來源

正式規格：https://app.notion.com/p/3ec232ee7c3b8119a178dc5e2bbfffba

已定 Decision 01–21，完整對照見 IMPLEMENTATION_PLAN.md 第 17 節。產品規格優先於實作計畫，使用者最新指示優先。

本次實作僅在本地提交；未經使用者完成審核並明確要求，不得 push、開 PR 或部署到正式環境。

最新共用來源「回應：保持簡報模式一致」（使用者於 2026-10-02 貼上全文）要求：固定投影片座標系，視窗尺寸只影響整體等比例縮放；Host／Display／Audience 共用排版，外層介面與互動工具維持響應式。實作基準 1920×1080；驗收與原生 Renderer 的後續邊界見 renderer-layout.md。
