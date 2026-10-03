import { DisplayStage, StudentStage } from "./ClassroomStages";
import { DetachedPreview } from "./DetachedPreview";
import { SharedPresentation } from "./Sharing";
import "./stage.css";
import { Brand, WorkspaceNav, Footer } from "./Design";
import { PresentationDropzone } from "./PresentationImport";
import { Drawing, Chat, SessionExtras } from "./Activities";
import React, { useState, useEffect, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import QRCode from "qrcode";
import {
  ClassroomClient,
  navigate,
  allowedPosition,
  type PresentationState,
  type PresentationManifest,
  type NavigationIntent,
  type SessionState,
  type ToolView,
} from "@lectern/presentation-core";
import "@fontsource/noto-sans-tc/400.css";
import "@fontsource/noto-sans-tc/700.css";
import "./style.css";
import "./design.css";
import { Authoring } from "./Authoring";
import { PresentationRuntime } from "./PresentationRuntime";
import { ExternalDemo } from "./ExternalDemo";
import { SlideViewport } from "./SlideViewport";
const sample: PresentationManifest = {
  schemaVersion: 1,
  id: "lectern-demo",
  revision: "1",
  slides: [
    { id: "welcome", revealSteps: 2 },
    { id: "interaction", revealSteps: 1 },
    { id: "summary", revealSteps: 0 },
  ],
  capabilities: {
    goto: true,
    reveal: true,
    audienceRender: true,
    annotation: false,
  },
};
const labels: Record<string, string> = {
  SHARE_UNAVAILABLE: "分享連結不存在、已撤銷或已到期。",
  SHARE_COPY_DISABLED: "原作者未開放複製此簡報。",
  PRESENTATION_ARCHIVED: "已封存的簡報無法分享。",
  INVALID_SHARE_OPTIONS: "請檢查分享版本與連結期限。",
  ASSET_PACKAGE_TOO_LARGE: "簡報素材總大小不可超過 50 MB。",
  INVALID_ZIP: "ZIP 格式無效，請重新壓縮 build 輸出目錄。",
  BUNDLE_SIZE: "ZIP 檔案不可超過 25 MB。",
  BUNDLE_EXPANDED_SIZE: "解壓後的套件不可超過 50 MB。",
  BUNDLE_FILE_LIMIT: "套件最多支援 2,000 個檔案。",
  INVALID_BUNDLE_PATH: "套件包含不安全的檔案路徑。",
  INVALID_BUNDLE_FILE: "套件不支援加密檔案或符號連結。",
  BUNDLE_ENTRY_MISSING: "套件找不到 index.html 或指定的入口檔案。",
  AMBIGUOUS_BUNDLE_ENTRY: "套件有多個入口，請用 lectern.json 指定入口。",
  INVALID_BUNDLE_CONFIG: "lectern.json 設定或套件資訊不正確。",
  UNSUPPORTED_BUNDLE_PROTOCOL: "目前支援的 Bundle Protocol 版本為 1。",
  BUNDLE_PDF_UNSUPPORTED:
    "Web Bundle 請使用原始專案的匯出功能，目前不提供原生 PDF 匯出。",
  INVALID_CREDENTIALS: "帳號或密碼不正確",
  UNAUTHORIZED: "請先登入",
  FORBIDDEN: "你沒有操作權限",
  VERSION_CONFLICT: "狀態已更新，請確認目前畫面後再操作",
  QUESTION_CLOSED: "作答已結束",
  OFFLINE: "尚未連線，請稍後再試",
  SESSION_ENDED: "這堂課已結束",
  NOT_FOUND: "找不到課堂或資料",
  NICKNAME_REQUIRED: "請填寫暱稱",
  RATE_LIMITED: "操作太頻繁，請稍後再試",
  OWN_VOTE: "不能對自己的問題投票",
  CSRF_FAILED: "登入驗證已失效，請重新登入",
};
let csrf = "";
async function api(path: string, body?: unknown) {
  const binary = body instanceof Blob;
  const r = await fetch("/api/v1" + path, {
    credentials: "include",
    method: body === undefined ? "GET" : "POST",
    headers:
      body === undefined
        ? {}
        : {
            "content-type": binary ? "application/zip" : "application/json",
            "x-csrf-token": csrf,
          },
    body: body === undefined ? undefined : binary ? body : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(labels[data.code] ?? data.code ?? "請檢查輸入內容");
  return data;
}
type Snapshot = {
  clockOffset?: number;
  state: SessionState;
  title: string;
  code: string | null;
  manifest: PresentationManifest | null;
  runs: any[];
  role?: string;
  nativeDocument?: any;
};
function Alert({ error }: { error: string }) {
  return error ? (
    <div role="alert" className="alert">
      {error}
    </div>
  ) : null;
}
function Badge({ online }: { online: boolean }) {
  return (
    <span className={"badge " + (online ? "green" : "")}>
      {online ? "● 已連線" : "○ 正在連線"}
    </span>
  );
}
function useRoom(id: string) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState("");
  const client = useRef<ClassroomClient | null>(null);
  const version = useRef(-1);
  const native = useRef<any>(null);
  useEffect(() => {
    let disposed = false;
    version.current = -1;
    native.current = null;
    const c = new ClassroomClient(
      async () => {
        const t = await api(`/sessions/${id}/ws-tickets`, {});
        return {
          ticket: t.ticket,
          url: `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${t.path}`,
        };
      },
      (v) => {
        if (!disposed) setOnline(v);
      },
    );
    client.current = c;
    let nativeKey = "";
    let resolvingKey = "";
    let resolvingDocument: Promise<any> | null = null;
    const acceptSnapshot = async (value: any, serverTime?: string) => {
      const key = value.nativeDocument
        ? value.manifest.id + ":" + value.manifest.revision
        : "";
      if (key !== nativeKey) {
        if (resolvingKey !== key || !resolvingDocument) {
          resolvingKey = key;
          resolvingDocument = key
            ? api(`/sessions/${id}/native`)
            : Promise.resolve(null);
        }
        const document = await resolvingDocument;
        if (disposed || key !== resolvingKey) return;
        native.current = document;
        nativeKey = key;
      }
      if (disposed || value.state.version < version.current) return;
      version.current = value.state.version;
      setSnap({
        ...value,
        nativeDocument: native.current,
        clockOffset: serverTime ? Date.parse(serverTime) - Date.now() : 0,
      });
    };
    const refreshAssets = setInterval(
      () => {
        if (native.current)
          api(`/sessions/${id}/native`)
            .then((document) => {
              if (!disposed) {
                native.current = document;
                setSnap((previous) =>
                  previous
                    ? { ...previous, nativeDocument: document }
                    : previous,
                );
              }
            })
            .catch((e) => setError(e.message));
      },
      30 * 60 * 1000,
    );
    const unsub = c.subscribe((e) => {
      if (disposed) return;
      if (
        (e.type === "session.snapshot" || e.type === "session.state") &&
        e.version >= version.current
      ) {
        void acceptSnapshot(e.payload, e.serverTime).catch((e) =>
          setError(e.message),
        );
      }
      if (e.type === "command.ack" && e.version > version.current) {
        version.current = e.version;
        setSnap((previous) =>
          previous ? { ...previous, state: e.payload.state } : previous,
        );
      }
      if (e.type === "command.rejected") {
        setError(labels[e.payload.code] ?? e.payload.code);
        if (e.payload.snapshot) {
          version.current = e.version;
          void acceptSnapshot(e.payload.snapshot, e.serverTime).catch((e) =>
            setError(e.message),
          );
        }
      }
    });
    api(`/sessions/${id}`)
      .then(async (s) => {
        await acceptSnapshot(s);
        if (disposed) return;
        void c.connect();
      })
      .catch((e) => setError(e.message));
    return () => {
      disposed = true;
      clearInterval(refreshAssets);
      unsub();
      c.close();
      client.current = null;
    };
  }, [id]);
  const send = useCallback((type: string, payload: unknown = {}) => {
    try {
      setError("");
      client.current?.command(
        type,
        payload,
        type === "presentation.next" ||
          type === "presentation.previous" ||
          type === "response.submit" ||
          type.startsWith("qa.submit") ||
          type === "qa.vote"
          ? undefined
          : version.current,
      );
    } catch (e) {
      setError(
        (e as Error).message === "OFFLINE"
          ? labels.OFFLINE
          : (e as Error).message,
      );
    }
  }, []);
  return { snap, online, error, setError, send };
}
function Timer({
  timer,
  serverOffset = 0,
}: {
  timer: SessionState["timer"];
  serverOffset?: number;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, []);
  const left =
    timer.status === "running" && timer.deadlineAt
      ? Math.max(0, Date.parse(timer.deadlineAt) - (now + serverOffset))
      : timer.remainingMs;
  return (
    <div className="clock">
      <strong>
        {String(Math.floor(left / 60000)).padStart(2, "0")}:
        {String(Math.floor(left / 1000) % 60).padStart(2, "0")}
      </strong>
      <span>
        {
          {
            idle: "尚未開始",
            running: "計時中",
            paused: "已暫停",
            finished: "時間到",
          }[
            timer.status === "running" && left === 0 ? "finished" : timer.status
          ]
        }
      </span>
    </div>
  );
}
function TimerPauseButton({
  timer,
  serverOffset,
  ended,
  send,
}: {
  timer: SessionState["timer"];
  serverOffset: number;
  ended: boolean;
  send: (type: string) => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (timer.status !== "running" || !timer.deadlineAt) return;
    const deadline = Date.parse(timer.deadlineAt) - serverOffset;
    const timeout = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, deadline - Date.now()) + 1,
    );
    return () => clearTimeout(timeout);
  }, [timer.status, timer.deadlineAt, serverOffset]);
  const finished =
    timer.status === "running" &&
    timer.deadlineAt &&
    Date.parse(timer.deadlineAt) <= now + serverOffset;
  return (
    <button
      disabled={
        ended || !!finished || !["running", "paused"].includes(timer.status)
      }
      onClick={() =>
        send(timer.status === "running" ? "timer.pause" : "timer.resume")
      }
    >
      {timer.status === "paused" ? "繼續" : "暫停"}
    </button>
  );
}
function Deck({
  manifest,
  position,
  nativeDocument,
  mode = "host",
  onNavigate,
}: {
  nativeDocument?: any;
  mode?: string;
  onNavigate?: (intent: any) => void;
  manifest: PresentationManifest;
  position: PresentationState;
}) {
  if (nativeDocument)
    return (
      <PresentationRuntime
        document={nativeDocument}
        position={position}
        mode={mode}
        onNavigate={onNavigate}
      />
    );
  const index = manifest.slides.findIndex((s) => s.id === position.slideId);
  return (
    <SlideViewport>
      <section className="slide" aria-label={`第 ${index + 1} 頁`}>
        <div className="slide-top">
          LECTERN{" "}
          <span>
            {index + 1} / {manifest.slides.length}
          </span>
        </div>
        {index === 0 ? (
          <>
            <p className="eyebrow">讓教學，自由移動</p>
            <h1>
              一個課堂。
              <br />
              所有畫面，同步。
            </h1>
            <p className={position.revealStep >= 1 ? "" : "concealed"}>
              平板與簡報筆，控制同一份正式狀態。
            </p>
            <p className={position.revealStep >= 2 ? "" : "concealed"}>
              學生中途加入，也能跟上現在的進度。
            </p>
          </>
        ) : index === 1 ? (
          <>
            <p className="eyebrow">互動，由你決定</p>
            <h1>提問、投票、計時。</h1>
            <p>由講師選擇何時開始，讓工具回到教學情境。</p>
            <div
              className={
                position.revealStep >= 1 ? "callout" : "callout concealed"
              }
            >
              提供檢視 → 自行開啟　／　強制檢視 → 直接進入
            </div>
          </>
        ) : (
          <>
            <p className="eyebrow">已經準備好</p>
            <h1>把想法帶進課堂。</h1>
            <p>這份示例簡報使用共用導航契約，支持逐步顯示與跨裝置操作。</p>
          </>
        )}
        <footer>
          {position.slideId} · 步驟 {position.revealStep}
        </footer>
      </section>
    </SlideViewport>
  );
}
function Login() {
  const [username, setUsername] = useState("teacher");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  return (
    <main className="login">
      <Brand />
      <h1>回到你的課堂。</h1>
      <p>登入後，建立課堂或接續上次的教學。</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api("/auth/login", { username, password });
            const destination = new URLSearchParams(location.search).get(
              "returnTo",
            );
            location.href =
              destination && /^\/share\/[A-Za-z0-9_-]{43}$/.test(destination)
                ? destination
                : "/sessions";
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        <label>
          帳號
          <input
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label>
          密碼
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <Alert error={error} />
        <button className="primary">登入</button>
      </form>
      <a href="/join">我是學生，要加入課堂 →</a>
    </main>
  );
}
function Sessions() {
  const [decks, setDecks] = useState<any[]>([]);
  const [deckId, setDeckId] = useState("");
  const [search, setSearch] = useState("");
  const [rooms, setRooms] = useState<any[]>([]);
  const [title, setTitle] = useState("我的課堂");
  const [identityMode, setIdentity] = useState("anonymous");
  const [withDeck, setWithDeck] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    api("/presentations")
      .then(setDecks)
      .catch((e) => setError(e.message));
    api("/sessions")
      .then(setRooms)
      .catch((e) => setError(e.message));
  }, []);
  return (
    <main className="page hub-page">
      <WorkspaceNav>
        <a className="button" href="/join">
          加入課堂
        </a>
        <button
          onClick={async () => {
            try {
              await api("/auth/logout", {});
              location.href = "/";
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          登出
        </button>
      </WorkspaceNav>
      <div className="page-title">
        <p className="eyebrow">你的教學空間</p>
        <h1>每一堂課，獨立保存。</h1>
        <p className="hero-description">
          管理授課簡報、白板與即時問答，讓每一次教學都能自在延續。
        </p>
      </div>
      <div className="grid">
        <div>
          <section className="card create-card">
            <h2>
              <span className="section-icon" aria-hidden="true">
                ▷
              </span>
              開始一堂課 <span className="badge">即刻建立</span>
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const r = await api("/sessions", {
                    title,
                    identityMode,
                    manifest: !deckId && withDeck ? sample : null,
                    ...(deckId ? { presentationId: deckId } : {}),
                  });
                  location.href = `/sessions/${r.id}/host`;
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <label>
                課堂名稱
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </label>
              <label>
                學生加入方式
                <select
                  value={identityMode}
                  onChange={(e) => setIdentity(e.target.value)}
                >
                  <option value="anonymous">匿名加入</option>
                  <option value="nickname">填寫暱稱</option>
                </select>
              </label>
              <label>
                選擇授課簡報
                <select
                  value={deckId}
                  onChange={(e) => setDeckId(e.target.value)}
                >
                  <option value="">
                    {withDeck
                      ? "React 示例簡報 · 3 頁"
                      : "無簡報 · 僅使用課堂工具"}
                  </option>
                  {decks
                    .filter((d) => !d.archived)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} · 修訂 {d.revision}
                      </option>
                    ))}
                </select>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  disabled={!!deckId}
                  checked={withDeck}
                  onChange={(e) => setWithDeck(e.target.checked)}
                />
                載入 React 示例簡報
              </label>
              <button className="primary">建立並開始</button>
            </form>
          </section>
          <PresentationDropzone api={api} onError={setError} />
        </div>
        <section>
          <div className="section-heading">
            <h2>
              最近的課堂 <span className="badge">{rooms.length} 間記錄</span>
            </h2>
          </div>
          <input
            className="room-search"
            aria-label="搜尋課堂"
            placeholder="搜尋課堂名稱或代碼…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {rooms.length ? (
            rooms
              .filter((r) =>
                `${r.title} ${r.code || ""}`
                  .toLowerCase()
                  .includes(search.toLowerCase()),
              )
              .map((r) => (
                <a
                  className="room-card"
                  key={r.id}
                  href={`/sessions/${r.id}/host`}
                >
                  <div>
                    <strong>{r.title}</strong>
                    <p>
                      {r.code} · {r.status === "ended" ? "已結束" : "進行中"}
                    </p>
                  </div>
                  <span>→</span>
                </a>
              ))
          ) : (
            <div className="empty">你的第一堂課，從這裡開始。</div>
          )}
          {rooms.length > 0 &&
            !rooms.some((r) =>
              `${r.title} ${r.code || ""}`
                .toLowerCase()
                .includes(search.toLowerCase()),
            ) && <div className="empty">找不到符合的課堂。</div>}
          <div className="section-heading library-heading">
            <h2>
              你的簡報 <span className="blue-dot" />
            </h2>
            <a href="/presentations">管理簡報 →</a>
          </div>
          <div className="deck-library">
            {decks
              .filter((d) => !d.archived)
              .map((d) => (
                <article className="card deck-card" key={d.id}>
                  <a href={`/presentations/${d.id}`} className="deck-cover">
                    <span>LECTERN / PRESENTATION</span>
                    <strong>{d.title}</strong>
                    <small>HTML · 修訂 {d.revision}</small>
                  </a>
                  <div className="section-heading">
                    <a href={`/presentations/${d.id}`}>編輯簡報 →</a>
                    <button
                      className="primary"
                      onClick={async () => {
                        try {
                          const r = await api("/sessions", {
                            title: d.title,
                            identityMode,
                            presentationId: d.id,
                          });
                          location.href = `/sessions/${r.id}/host`;
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                    >
                      以此簡報開課
                    </button>
                  </div>
                </article>
              ))}
            {!decks.filter((d) => !d.archived).length && (
              <div className="empty">
                還沒有簡報。<a href="/presentations">建立或匯入第一份簡報 →</a>
              </div>
            )}
          </div>
        </section>
      </div>
      <Alert error={error} />
      <Footer />
    </main>
  );
}
function JoinPage({ code: initialCode = "" }: { code?: string }) {
  const [code, setCode] = useState(initialCode);
  const [lobby, setLobby] = useState<any>(null);
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState("");
  const lookup = async () => {
    try {
      setError("");
      setLobby(await api("/join/" + encodeURIComponent(code)));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    if (initialCode) void lookup();
  }, []);
  return (
    <main className="login">
      <Brand />
      <h1>{lobby ? "準備加入。" : "一起進入課堂。"}</h1>
      {!lobby ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void lookup();
          }}
        >
          <label>
            課堂代碼
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="例如 A1B2C3"
              required
              maxLength={10}
            />
          </label>
          <button className="primary">查看課堂</button>
        </form>
      ) : (
        <>
          <h2>{lobby.title}</h2>
          <p>講師目前：{lobby.presentation?.slideId ?? "課堂工具"}</p>
          {lobby.identityMode === "nickname" && (
            <label>
              你的暱稱
              <input
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                maxLength={40}
              />
            </label>
          )}
          {[
            "follow",
            ...(lobby.navigationPolicy !== "LOCKED" ? ["begin"] : []),
          ].map((mode) => (
            <button
              className={mode === "follow" ? "primary" : ""}
              key={mode}
              onClick={async () => {
                try {
                  const r = await api("/join", { code, nickname });
                  location.href = `/sessions/${r.id}/audience?mode=${mode}`;
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              {mode === "follow" ? "跟隨講師" : "從頭開始"}
            </button>
          ))}
        </>
      )}
      <Alert error={error} />
      <a href="/">教師登入 →</a>
    </main>
  );
}
function Poll({
  run,
  host,
  send,
  readOnly = false,
}: {
  readOnly?: boolean;
  run: any;
  host: boolean;
  send: (type: string, payload?: unknown) => void;
}) {
  const [text, setText] = useState(""),
    [chosen, setChosen] = useState<number[]>([]),
    [rating, setRating] = useState(run.definition.minimum || 1),
    [order, setOrder] = useState<number[]>(
      run.definition.options.map((_: any, i: number) => i),
    );
  const kind = run.definition.type || "choice";
  const submit = (answer: any) =>
    send("response.submit", { runId: run.id, answer });
  return (
    <section className="poll">
      <span className="badge">
        {run.status === "open"
          ? "作答中"
          : run.status === "closed"
            ? "已結束"
            : "準備中"}
      </span>
      <h2>{run.definition.prompt}</h2>
      {kind === "choice" &&
        run.definition.options.map((o: string, i: number) => (
          <button
            className={
              "option " +
              (run.myAnswer?.option === i || chosen.includes(i)
                ? "selected"
                : "")
            }
            key={i}
            disabled={host || readOnly || run.status !== "open"}
            onClick={() =>
              run.definition.multiple
                ? setChosen(
                    chosen.includes(i)
                      ? chosen.filter((v) => v !== i)
                      : [...chosen, i],
                  )
                : submit({ option: i })
            }
          >
            <span>{String.fromCharCode(65 + i)}</span>
            {o}
            {run.results && <b>{run.results.counts[i]} 票</b>}
          </button>
        ))}
      {kind === "choice" && run.definition.multiple && !host && !readOnly && (
        <button
          disabled={run.status !== "open" || !chosen.length}
          onClick={() => submit({ options: chosen })}
        >
          送出多選
        </button>
      )}
      {["open_text", "word_cloud"].includes(kind) && !host && !readOnly && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit({ text });
          }}
        >
          <label>
            你的回答
            <textarea
              maxLength={kind === "word_cloud" ? 80 : 4000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <button disabled={run.status !== "open" || !text.trim()}>
            送出回答
          </button>
        </form>
      )}
      {kind === "rating" && !host && !readOnly && (
        <>
          <label>
            評分 {rating}
            <input
              type="range"
              min={run.definition.minimum}
              max={run.definition.maximum}
              value={rating}
              onChange={(e) => setRating(Number(e.target.value))}
            />
          </label>
          <button
            disabled={run.status !== "open"}
            onClick={() => submit({ value: rating })}
          >
            送出評分
          </button>
        </>
      )}
      {kind === "ranking" && !host && !readOnly && (
        <>
          <ol>
            {order.map((index, i) => (
              <li key={index}>
                {run.definition.options[index]}{" "}
                <button
                  disabled={i === 0 || run.status !== "open"}
                  onClick={() => {
                    const next = [...order];
                    [next[i - 1], next[i]] = [next[i], next[i - 1]];
                    setOrder(next);
                  }}
                >
                  上移
                </button>
              </li>
            ))}
          </ol>
          <button
            disabled={run.status !== "open"}
            onClick={() => submit({ ranking: order })}
          >
            送出排序
          </button>
        </>
      )}
      {run.myAnswer && <p>已儲存你的回答</p>}
      {run.results && kind === "word_cloud" && (
        <div className="word-cloud">
          {Object.entries(run.results.words).map(([word, count]) => (
            <span
              key={word}
              style={{ fontSize: Math.min(48, 16 + Number(count) * 4) }}
            >
              {word} × {String(count)}{" "}
            </span>
          ))}
        </div>
      )}
      {run.results &&
        kind === "open_text" &&
        run.results.texts.map((v: string, i: number) => <p key={i}>{v}</p>)}
      {run.results && kind === "rating" && (
        <p>平均 {run.results.average?.toFixed(2) ?? "—"}</p>
      )}
      {run.results && kind === "ranking" && (
        <ol>
          {run.definition.options.map((v: string, i: number) => (
            <li key={i}>
              {v}：{run.results.scores[i]} 分
            </li>
          ))}
        </ol>
      )}
      {run.results && <p>共 {run.results.total} 人作答</p>}
      {run.definition.correctAnswer != null && (
        <div className="callout">
          正確答案：
          {(Array.isArray(run.definition.correctAnswer)
            ? run.definition.correctAnswer
            : [run.definition.correctAnswer]
          )
            .map((i: number) => run.definition.options[i])
            .join("、")}
          <p>{run.definition.explanation}</p>
        </div>
      )}
      {host && (
        <div className="row">
          <button
            onClick={() =>
              send(
                run.status === "draft" ? "question.open" : "question.close",
                { runId: run.id },
              )
            }
            disabled={run.status === "closed"}
          >
            {run.status === "draft" ? "開始作答" : "結束作答"}
          </button>
          {run.status === "closed" && run.visibility === "manual" && (
            <button onClick={() => send("question.reveal", { runId: run.id })}>
              公開結果
            </button>
          )}
        </div>
      )}
    </section>
  );
}
function QABoard({
  id,
  host,
  send,
  version,
  readOnly = false,
}: {
  readOnly?: boolean;
  id: string;
  host: boolean;
  send: (type: string, payload?: unknown) => void;
  version: number;
}) {
  const [boards, setBoards] = useState<any[]>([]);
  const [text, setText] = useState("");
  const [anonymous, setAnonymous] = useState(true);
  const [boardId, setBoardId] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    api(`/sessions/${id}/qa`)
      .then((boards) =>
        setBoards(
          readOnly
            ? boards.map((board: any) => ({
                ...board,
                questions: board.questions.filter((q: any) =>
                  ["visible", "answered"].includes(q.status),
                ),
              }))
            : boards,
        ),
      )
      .catch((e) => setError(e.message));
  }, [id, version]);
  return (
    <section>
      <h2>課堂問答</h2>
      {host && (
        <button
          onClick={async () => {
            try {
              const title = prompt("新看板名稱");
              if (title)
                await api(`/sessions/${id}/qa-boards`, {
                  title,
                  moderation: false,
                });
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          新增問答板
        </button>
      )}
      {!host && boards.length > 1 && (
        <label>
          提問看板
          <select
            value={boardId || boards[0]?.id}
            onChange={(e) => setBoardId(e.target.value)}
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {!host && !readOnly && boards[0] && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send("qa.submit", {
              boardId: boardId || boards[0].id,
              text,
              anonymous,
            });
            setText("");
          }}
        >
          <label>
            你的問題
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={2000}
              required
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={anonymous}
              onChange={(e) => setAnonymous(e.target.checked)}
            />
            匿名顯示
          </label>
          <button className="primary">送出問題</button>
        </form>
      )}
      {boards.map((b) => (
        <div key={b.id}>
          <h3>{b.title}</h3>
          {host && (
            <div className="row">
              <button
                onClick={() =>
                  send("qa.configure", { boardId: b.id, isOpen: !b.isOpen })
                }
              >
                {b.isOpen ? "關閉提問" : "開放提問"}
              </button>
              <button
                onClick={() =>
                  send("qa.configure", {
                    boardId: b.id,
                    moderation: !b.moderation,
                  })
                }
              >
                {b.moderation ? "停用審核" : "啟用審核"}
              </button>
            </div>
          )}
          {b.questions.length ? (
            b.questions.map((q: any) => (
              <article
                className={"question " + (q.highlighted ? "highlight" : "")}
                key={q.id}
              >
                <p>{q.text}</p>
                <small>
                  {q.name ?? "匿名"} {q.fromHistory ? "（歷史提問）" : ""} ·{" "}
                  {q.status === "pending"
                    ? "待審核"
                    : q.status === "answered"
                      ? "已回答"
                      : "待回答"}
                </small>
                <div className="row">
                  <button
                    disabled={readOnly || (!host && q.mine)}
                    onClick={() =>
                      send(host ? "qa.highlight" : "qa.vote", {
                        questionId: q.id,
                      })
                    }
                  >
                    {host
                      ? "突出顯示"
                      : `${q.voted ? "已贊同" : "贊同"} · ${q.votes}`}
                  </button>
                  {host && (
                    <>
                      <button
                        onClick={() =>
                          send("qa.moderate", {
                            questionId: q.id,
                            status:
                              q.status === "pending" ? "visible" : "answered",
                          })
                        }
                      >
                        {q.status === "pending" ? "核准" : "標為已回答"}
                      </button>
                      <button
                        onClick={() =>
                          send("qa.moderate", {
                            questionId: q.id,
                            status: "archived",
                          })
                        }
                      >
                        封存
                      </button>
                    </>
                  )}
                </div>
              </article>
            ))
          ) : (
            <div className="empty">還沒有問題。先讓好奇心開口。</div>
          )}
        </div>
      ))}
      <Alert error={error} />
    </section>
  );
}
function Tool({
  tool,
  snap,
  id,
  host,
  send,
  readOnly = false,
}: {
  readOnly?: boolean;
  tool: ToolView;
  snap: Snapshot;
  id: string;
  host: boolean;
  send: (type: string, payload?: unknown) => void;
}) {
  if (tool.type === "timer")
    return <Timer timer={snap.state.timer} serverOffset={snap.clockOffset} />;
  if (tool.type === "question") {
    let run = snap.runs.find((r) => r.id === tool.instanceId);
    if (run && readOnly) {
      const show =
        run.visibility === "live" ||
        (run.visibility === "after_close" && run.status === "closed") ||
        (run.visibility === "manual" && run.revealed);
      run = {
        ...run,
        definition: { ...run.definition },
        results: show ? run.results : undefined,
      };
      if (!(show && run.status === "closed")) {
        delete run.definition.correctAnswer;
        delete run.definition.explanation;
      }
    }
    return run ? (
      <Poll run={run} host={host} send={send} readOnly={readOnly} />
    ) : (
      <p>找不到題目</p>
    );
  }
  if (tool.type === "chat")
    return (
      <div className={readOnly ? "public-tool" : ""}>
        <Chat snap={snap} host={host} send={readOnly ? () => {} : send} />
      </div>
    );
  if (tool.type === "whiteboard")
    return (
      <Drawing
        board={(snap.state as any).drawings?.[tool.instanceId]}
        snap={snap}
        host={host}
        send={send}
      />
    );
  return (
    <QABoard
      id={id}
      host={host}
      send={send}
      version={snap.state.version}
      readOnly={readOnly}
    />
  );
}
function HostPage({ id, display = false }: { id: string; display?: boolean }) {
  const { snap, online, error, setError, send } = useRoom(id);
  const [duration, setDuration] = useState(5);
  const [prompt, setPrompt] = useState("你現在的理解程度？");
  const [options, setOptions] = useState("還在探索\n有點理解\n可以試試看");
  const [visibility, setVisibility] = useState("live");
  const [qr, setQR] = useState("");
  const [boards, setBoards] = useState<any[]>([]);
  useEffect(() => {
    if (snap?.code)
      void QRCode.toDataURL(`${location.origin}/join/${snap.code}`).then(setQR);
  }, [snap?.code]);
  useEffect(() => {
    if (snap)
      api(`/sessions/${id}/qa`)
        .then(setBoards)
        .catch((e) => setError(e.message));
  }, [id, snap?.state.version]);
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        e.isComposing ||
        (e.target as HTMLElement)?.closest(
          "input,textarea,select,[contenteditable]",
        )
      )
        return;
      if (e.key === "PageDown" || e.key === "PageUp") {
        e.preventDefault();
        send(
          e.key === "PageDown" ? "presentation.next" : "presentation.previous",
        );
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [send]);
  if (!snap)
    return (
      <main className="page">
        <p>正在載入课堂…</p>
        <Alert error={error} />
      </main>
    );
  const state = snap.state;
  const ended = state.status === "ended";
  if (snap.role === "audience")
    return <main className="page">此頁需要教師權限。</main>;
  if (display)
    return (
      <DisplayStage
        snap={snap}
        online={online}
        error={error}
        onError={setError}
        qr={qr}
        send={send}
        deck={
          snap.manifest && state.presentation ? (
            <Deck
              manifest={snap.manifest}
              position={state.presentation}
              nativeDocument={snap.nativeDocument}
              mode="display"
              onNavigate={(intent) =>
                send("presentation." + intent.type, intent)
              }
            />
          ) : (
            <Timer timer={state.timer} serverOffset={snap.clockOffset} />
          )
        }
        renderTool={(tool) => (
          <Tool
            tool={tool}
            snap={snap}
            id={id}
            host={false}
            readOnly
            send={send}
          />
        )}
      />
    );
  return (
    <main className="page console-page">
      <WorkspaceNav sessionId={id} active="console">
        <Badge online={online} />
        <span className="badge">課堂代碼 {snap.code || "—"}</span>
        <a
          className="button"
          href={`/sessions/${id}/display`}
          target="_blank"
          rel="noreferrer"
        >
          ▣ 開啟投影
        </a>
        <a
          className="button"
          href={`/examples/react-deck?sessionId=${id}`}
          target="_blank"
          rel="noreferrer"
        >
          ‹ › SDK 示例
        </a>
      </WorkspaceNav>
      <div className="page-title">
        <p className="eyebrow">教師控制台</p>
        <h1>{snap.title}</h1>
        {ended && <span className="badge">已結束 · 唯讀回顧</span>}
      </div>
      <Alert error={error} />
      <div className="host-grid">
        <section>
          <div className="presentation-card">
            <div className="preview">
              {snap.manifest && state.presentation ? (
                <Deck
                  manifest={snap.manifest}
                  position={state.presentation}
                  nativeDocument={snap.nativeDocument}
                  mode={display ? "display" : "host"}
                  onNavigate={
                    display
                      ? undefined
                      : (intent) => send("presentation." + intent.type, intent)
                  }
                />
              ) : (
                <div className="empty">獨立課堂工具模式</div>
              )}
            </div>
            <div className="row navigation">
              <button
                disabled={!online || ended || !snap.manifest}
                onClick={() => send("presentation.previous")}
              >
                ← 上一步
              </button>
              <button
                className="primary"
                disabled={!online || ended || !snap.manifest}
                onClick={() => send("presentation.next")}
              >
                下一步 →
              </button>
              <select
                aria-label="跳到投影片"
                disabled={!snap.manifest || ended}
                value={state.presentation?.slideId ?? ""}
                onChange={(e) =>
                  send("presentation.goto", { slideId: e.target.value })
                }
              >
                {snap.manifest?.slides.map((s, i) => (
                  <option key={s.id} value={s.id}>
                    第 {i + 1} 頁 · {s.id}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <section className="card">
            <h2>學生瀏覽方式</h2>
            <p className="section-description">控制學生畫面的跟隨與瀏覽權限</p>
            <div className="segments">
              {[
                ["LOCKED", "強制跟隨"],
                ["PROGRESSIVE", "依講師進度"],
                ["FREE", "自由瀏覽"],
              ].map(([key, name]) => (
                <button
                  className={state.navigationPolicy === key ? "active" : ""}
                  disabled={ended}
                  key={key}
                  onClick={() =>
                    send("presentation.set_policy", { policy: key })
                  }
                >
                  {name}
                </button>
              ))}
            </div>
          </section>
          <section className="card" id="interactions">
            <h2>
              <span className="section-icon" aria-hidden="true">
                ◇
              </span>
              發起即時投票
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api(`/sessions/${id}/questions`, {
                    prompt,
                    options: options.split("\n").filter(Boolean),
                    visibility,
                  });
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <label>
                問題
                <input
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  required
                />
              </label>
              <label>
                選項，每行一個
                <textarea
                  value={options}
                  onChange={(e) => setOptions(e.target.value)}
                  required
                />
              </label>
              <label>
                結果公開方式
                <select
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value)}
                >
                  <option value="live">即時公開</option>
                  <option value="after_close">結束後公開</option>
                  <option value="manual">由我手動公開</option>
                  <option value="never">僅教師可見</option>
                </select>
              </label>
              <button className="primary" disabled={ended}>
                建立題目
              </button>
            </form>
            {snap.runs.map((run) => (
              <div className="run" key={run.id}>
                <Poll run={run} host send={send} />
                <div className="row">
                  <button
                    disabled={ended}
                    onClick={() =>
                      send("tool.offer", {
                        type: "question",
                        instanceId: run.id,
                      })
                    }
                  >
                    提供檢視
                  </button>
                  <button
                    disabled={ended}
                    onClick={() =>
                      send("tool.force", {
                        type: "question",
                        instanceId: run.id,
                      })
                    }
                  >
                    強制檢視
                  </button>
                  <button
                    disabled={ended}
                    onClick={() => send("tool.close", { instanceId: run.id })}
                  >
                    關閉檢視
                  </button>
                </div>
              </div>
            ))}
          </section>
          <section className="card">
            <QABoard id={id} host send={send} version={state.version} />
            {boards[0] && (
              <div className="row">
                <button
                  disabled={ended}
                  onClick={() =>
                    send("tool.offer", { type: "qa", instanceId: boards[0].id })
                  }
                >
                  提供問答檢視
                </button>
                <button
                  disabled={ended}
                  onClick={() =>
                    send("tool.force", { type: "qa", instanceId: boards[0].id })
                  }
                >
                  強制問答檢視
                </button>
                <button
                  disabled={ended}
                  onClick={() =>
                    send("tool.close", { instanceId: boards[0].id })
                  }
                >
                  關閉問答檢視
                </button>
              </div>
            )}
          </section>
        </section>
        <aside>
          <section className="card join-card">
            <h2>邀請學生加入</h2>
            {qr && <img src={qr} alt="加入這堂課的 QR code" />}
            <small>課堂邀請代碼</small>
            <strong className="join-code">{snap.code}</strong>
            <a href={`/join/${snap.code}`} target="_blank" rel="noreferrer">
              開啟加入頁 →
            </a>
            <small>學生端請使用另一個瀏覽器或裝置。</small>
          </section>
          <section className="card timer-card">
            <h2>
              <span className="section-icon" aria-hidden="true">
                ◷
              </span>
              同步計時器
            </h2>
            <Timer timer={state.timer} serverOffset={snap.clockOffset} />
            <label>
              分鐘
              <input
                type="number"
                min={1}
                max={1440}
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
              />
            </label>
            <div className="row">
              <button
                disabled={ended}
                onClick={() =>
                  send("timer.start", { durationMs: duration * 60000 })
                }
              >
                開始
              </button>
              <TimerPauseButton
                timer={state.timer}
                serverOffset={snap.clockOffset || 0}
                ended={ended}
                send={send}
              />
              <button disabled={ended} onClick={() => send("timer.reset")}>
                重設
              </button>
            </div>
            <div className="row">
              <button
                disabled={ended}
                onClick={() =>
                  send("tool.offer", { type: "timer", instanceId: "timer" })
                }
              >
                提供
              </button>
              <button
                disabled={ended}
                onClick={() =>
                  send("tool.force", { type: "timer", instanceId: "timer" })
                }
              >
                強制
              </button>
              <button
                disabled={ended}
                onClick={() => send("tool.close", { instanceId: "timer" })}
              >
                關閉
              </button>
            </div>
          </section>
          <section className="card">
            <button
              className="danger"
              disabled={ended}
              onClick={() => {
                if (confirm("結束後不再接受作答與控制。確定結束這堂課？"))
                  send("session.end");
              }}
            >
              結束課堂
            </button>
          </section>
        </aside>
      </div>
      <div className="section-heading tools-heading" id="whiteboards">
        <h2>課堂互動工作區</h2>
        <span className="small">白板、聊天與歷史課堂</span>
      </div>
      <SessionExtras
        id={id}
        snap={snap}
        host={true}
        send={send}
        api={api}
        onError={setError}
      />
      <Footer />
    </main>
  );
}
function AudiencePage({ id }: { id: string }) {
  const { snap, online, error, send, setError } = useRoom(id);
  const [follow, setFollow] = useState(
    new URLSearchParams(location.search).get("mode") !== "begin",
  );
  const [local, setLocal] = useState<PresentationState | null>(null);
  const [opened, setOpened] = useState<ToolView | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);
  useEffect(() => {
    if (!snap?.manifest || !snap.state.presentation) return;
    const state = snap.state;
    if (state.navigationPolicy === "LOCKED") {
      setFollow(true);
      setLocal(state.presentation);
    } else if (follow) setLocal(state.presentation);
    else
      setLocal((p) =>
        allowedPosition(
          snap.manifest!,
          p ?? { slideId: snap.manifest!.slides[0].id, revealStep: 0 },
          state.presentation!,
          state.navigationPolicy,
        ),
      );
  }, [snap, follow]);
  if (!snap)
    return (
      <main className="page">
        正在加入…
        <Alert error={error} />
      </main>
    );
  const pos = local ?? snap.state.presentation;
  const navigateLocal = (type: "next" | "previous" | NavigationIntent) => {
    if (!snap.manifest || !pos || !snap.state.presentation) return;
    try {
      setFollow(false);
      setLocal(
        allowedPosition(
          snap.manifest,
          navigate(
            snap.manifest,
            pos,
            typeof type === "string" ? { type } : type,
          ),
          snap.state.presentation,
          snap.state.navigationPolicy,
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const forced = snap.state.tools.forced;
  const offered = snap.state.tools.offered.filter(
    (t) => !dismissed.includes(t.instanceId),
  );
  const active =
    forced ??
    (opened &&
    snap.state.tools.offered.find((t) => t.instanceId === opened.instanceId)
      ? opened
      : null);
  return (
    <StudentStage
      snap={snap}
      online={online}
      error={error}
      onError={setError}
      id={id}
      send={send}
      position={pos}
      follow={follow}
      onFollow={() => setFollow(true)}
      onNavigate={navigateLocal}
      active={active}
      onClose={() => setOpened(null)}
      onOpen={setOpened}
      offered={offered}
      onDismiss={(key) => setDismissed((list) => [...list, key])}
      deck={
        snap.manifest && pos ? (
          <Deck
            manifest={snap.manifest}
            position={pos}
            nativeDocument={snap.nativeDocument}
            mode="audience"
            onNavigate={navigateLocal}
          />
        ) : null
      }
      qa={
        <QABoard
          id={id}
          host={false}
          send={send}
          version={snap.state.version}
        />
      }
      poll={(run) => <Poll run={run} host={false} send={send} />}
      renderTool={(tool) => (
        <Tool tool={tool} snap={snap} id={id} host={false} send={send} />
      )}
    />
  );
}

function App() {
  const [ready, setReady] = useState(false);
  const [logged, setLogged] = useState(false);
  useEffect(() => {
    api("/auth/me")
      .then((d) => {
        csrf = d.csrf;
        setLogged(true);
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);
  if (!ready) return <main className="page">正在準備…</main>;
  const path = location.pathname;
  const share = path.match(/^\/share\/([^/]+)$/);
  if (share)
    return <SharedPresentation token={share[1]} logged={logged} api={api} />;
  if (/^\/presentations\/[^/]+\/preview-view$/.test(path))
    return logged ? <DetachedPreview /> : <Login />;
  if (path === "/presentations" || path.startsWith("/presentations/"))
    return logged ? <Authoring api={api} id={path.split("/")[2]} /> : <Login />;
  const match = path.match(/^\/sessions\/([^/]+)\/(host|display|audience)$/);
  if (path === "/examples/react-deck") {
    const sessionId = new URLSearchParams(location.search).get("sessionId");
    return (
      <ExternalDemo
        sessionId={sessionId}
        ticket={async () => {
          const t = await api(`/sessions/${sessionId}/ws-tickets`, {});
          return {
            ticket: t.ticket,
            url: `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${t.path}`,
          };
        }}
      />
    );
  }
  if (path.startsWith("/join"))
    return <JoinPage code={path.split("/")[2] ?? ""} />;
  if (match) {
    if (match[2] === "audience") return <AudiencePage id={match[1]} />;
    return logged ? (
      <HostPage id={match[1]} display={match[2] === "display"} />
    ) : (
      <Login />
    );
  }
  return logged ? <Sessions /> : <Login />;
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
