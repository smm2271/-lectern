# Lectern

HTML 原生簡報與課堂即時互動平台。原有課堂核心與本輪新增功能均發布於 main；正式站點需依部署程序更新。

## 已可操作

- 作者登入、建立課堂、QR／代碼加入、匿名／暱稱。
- 完整靜態 Web ZIP 匯入、隔離 Bundle Runtime、Keyboard／SDK Adapter。
- 學生與投影全螢幕舞台、隱藏控制列、QR Overlay、獨立即時預覽視窗。
- 教師電腦／平板／SDK 示例共同控制；PageUp／PageDown 逐步翻頁。
- LOCKED 強制跟隨、FREE 自由瀏覽、PROGRESSIVE 依目前進度瀏覽。
- HTML／CSS／JS 編輯、HTML／JSON 上傳、簡報管理、主題／版型／Detach、素材庫。
- 不可變修訂、命名快照、版本還原、Agent MCP 與原子批次修改。
- 已儲存簡報的分享連結、免登入觀看、期限／撤銷與其他教師獨立複製。
- 固定 1920×1080 原生引擎、Reveal 群組、轉場及獨立工作程序 PDF 匯出。
- 單選／多選／文字雲／評分／文字／排序／Quiz、四種結果可見性、Q&A。
- 白板／投影片註記、聊天及預覽後選擇載入歷史課堂。
- OFFER 通知與浮動視窗、FORCE 接管畫面、關閉後回到簡報。
- PostgreSQL 交易設計、命令去重、完整狀態重連、Alembic 遷移。
- 純 TypeScript SDK、React Provider／hooks／Adapter 示例。

## 本地啟動

需要 Python 3.12、uv、Node 24、pnpm 11.25.0、PostgreSQL。先設定 `DATABASE_URL`；應指向專案專用 DB。

```bash
pnpm install --frozen-lockfile
cd apps/api
uv sync --frozen
export DATABASE_URL='postgresql+psycopg://lectern:your-password@localhost:5432/lectern'
uv run alembic upgrade head
# 在本機私下設定 SEED_PASSWORD（至少 12 字元），不提交密碼。
uv run python -m app.seed
export COOKIE_SECURE=false
export ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

另開終端，在儲存庫根目錄 `pnpm dev`；開啟 http://127.0.0.1:5173 。學生使用另一個瀏覽器工作階段或裝置，避免同一份教師 Cookie 取得 Host 身分。跨裝置開發需自行把 Vite／API 綁定到 LAN 介面並在 ALLOWED_ORIGINS 指定實際來源；正式 HTTPS 必須啟用 Secure Cookie。

## Docker 開發环境

複製 `.env.example` 成 `.env`，更換資料庫密碼。

```bash
docker compose --env-file .env -f infra/compose.yaml up --build -d
# SEED_PASSWORD 僅由本機環境變數提供。
docker compose --env-file .env -f infra/compose.yaml exec -e SEED_PASSWORD api uv run --no-sync python -m app.seed
```

入口 http://127.0.0.1:8080 。Compose 是本機開發配置，尚未在本次環境實際建置或啟動；它不代表正式部署已完成。

## 驗證

```bash
pnpm test
pnpm build
cd apps/api
uv run pytest -q
# 指定專用測試 DB，將清空此 DB 內的應用資料表。
TEST_DATABASE_URL='postgresql+psycopg://...' uv run pytest -q
```

未設 TEST_DATABASE_URL 時使用一次性 SQLite 測試 DB；其結果不驗證 PostgreSQL 資料列鎖。PostgreSQL 併發測試會明確跳過，而不是假裝通過。

真實 Chromium 檢查：

```bash
pnpm exec playwright install chromium
# 在根目錄用已裝 API 依賴的 Python 執行。
apps/api/.venv/bin/python scripts/check-browser.py
```

腳本會啟動一次性測試 DB 與前後端，產生随机測試密碼，執行跨瀏覽器／手機尺寸檢查後停止服務。可用 CHROMIUM_PATH 指定現有 Chromium。`E2E_DATABASE_URL` 可指定專用 PostgreSQL DB（同樣只用于測試）。

## SDK 示例

`/examples/react-deck` 是獨立播放；教師控制台的「SDK 示例」接入當堂狀態。實際 Adapter 使用見 `apps/web/src/ExternalDemo.tsx`；公共介面在 `packages/presentation-core` 與 `packages/presentation-react`。

當前示例使用同來源配對與 Cookie；正式跨來源配對／憑證更新尚待完成，不建議自行把教師 Cookie 複製給外站。

## 尚未完成

跨來源 SDK 配對、跨作者 Host 授權、精細 Agent scopes、外部物件儲存／blob 去重、完整 outbox 派送、效能與真實 iPad／簡報筆驗收。

新功能操作與格式限制見 [docs/authoring.md](docs/authoring.md)；站點更新見 [docs/upgrading.md](docs/upgrading.md)。
簡報套件規格、SDK 接入與舞台／預覽操作見 [docs/presentation-experience.md](docs/presentation-experience.md)。
分享連結與教師複製操作見 [docs/sharing.md](docs/sharing.md)。

目前 WS 使用單程序的提交後通知，正常更新讀取持久 Event 並推送角色專屬狀態；閒置連線不輪詢 snapshot。重連可依 lastVersion 補送事件，缺漏時回退完整快照。部署必須維持單 API instance／單 worker；跨程序 LISTEN/NOTIFY 尚未實作。身份每 30 秒及每個命令重新驗證，題目期限由獨立到期任務處理。細節見 [docs/realtime.md](docs/realtime.md)。SQLite 僅供測試，本地瀏覽器檢查不能替代 PostgreSQL、正式部署或 Safari 裝置驗收。

規劃與驗收詳見 [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)、[docs/STATUS.md](docs/STATUS.md)。
