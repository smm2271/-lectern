# 更新已部署站點

本輪包含資料庫 migration 與新的 PDF worker。審核並推送後，先備份 PostgreSQL，再取得 implementation/local 的新版本；不要用 pytest 指向正式 DB。

```bash
git checkout implementation/local
git pull --ff-only
docker compose --env-file .env -f infra/compose.yaml build api pdf-worker web
docker compose --env-file .env -f infra/compose.yaml run --rm migrate
docker compose --env-file .env -f infra/compose.yaml up -d api pdf-worker web
```

Migration head 為 `5b626f3e2882`。API、前端與 schema 需一起更新；PDF worker 與 API 使用相同 DATABASE_URL，映像包含 Chromium 與 Noto Sans TC。原生引擎與 CSS 也包含於 web build。

自有反向代理需將 `/mcp` 轉給 API，允許 70 MiB 請求以容納 50 MiB base64 素材，字型回應允許 opaque renderer 的跨來源請求。正式 HTTPS 保留實際 ALLOWED_ORIGINS 與 Secure Cookie 設定；提供的 Compose 預設仍是本機 HTTP。

非 Docker 執行：安裝 API 依賴後，在 apps/api 執行 `uv run playwright install --with-deps chromium`；設定 NATIVE_FONT_DIR 為 apps/web/node_modules/@fontsource/noto-sans-tc/files 的絕對路徑，再常駐執行 `uv run python -m app.pdf_worker`。

更新後驗證：登入 → 新增原生簡報 → 儲存／預覽 → 開課／學生加入 → 白板／聊天 → PDF 完成下載。worker 未啟動時匯出會停在佇列。

本次沒有 Docker，未實際建置映像或更新正式站點。Migration 的 SQLite 往返與 PostgreSQL offline SQL 不等同真實 PostgreSQL 驗證。降級歷史提問 migration 會移除無參與者的歷史提問與票數，正式 DB 必須先備份。
