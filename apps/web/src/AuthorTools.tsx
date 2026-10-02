import { useEffect, useState } from "react";
type Api = (path: string, body?: any) => Promise<any>;
export function AgentTokens({ api }: { api: Api }) {
  const [tokens, setTokens] = useState<any[]>([]),
    [secret, setSecret] = useState(""),
    [error, setError] = useState("");
  const refresh = () => api("/author-tokens").then(setTokens);
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, []);
  const run = async (f: () => Promise<any>) => {
    try {
      setError("");
      await f();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <details className="card">
      <summary>Agent MCP 存取</summary>
      <p>
        端點：<code>{location.origin}/mcp</code>
      </p>
      <p>
        使用 Authorization: Bearer token。Token 有效 90 天，建立後只顯示一次。
      </p>
      <button
        onClick={() =>
          run(async () => {
            const r = await api("/author-tokens", {
              name: prompt("Agent 名稱") || "Agent",
            });
            setSecret(r.token);
          })
        }
      >
        建立 Agent token
      </button>
      {secret && (
        <label>
          新 token
          <input readOnly value={secret} />
          <button
            onClick={() => {
              navigator.clipboard
                .writeText(secret)
                .catch((e) => setError(e.message));
            }}
          >
            複製 token
          </button>
        </label>
      )}
      {tokens.map((t) => (
        <p key={t.id}>
          {t.name} · {new Date(t.expiresAt).toLocaleDateString()}{" "}
          <button
            onClick={() =>
              run(async () => {
                await api("/author-tokens/" + t.id + "/revoke", {});
                setSecret("");
              })
            }
          >
            撤銷
          </button>
        </p>
      ))}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
export function PdfExport({
  api,
  id,
  revision,
}: {
  api: Api;
  id: string;
  revision: number;
}) {
  const [job, setJob] = useState<any>(null),
    [error, setError] = useState("");
  useEffect(() => {
    if (!job || !["queued", "running"].includes(job.status)) return;
    const timer = setInterval(
      () =>
        api("/exports/" + job.id)
          .then(setJob)
          .catch((e) => setError(e.message)),
      1500,
    );
    return () => clearInterval(timer);
  }, [job?.id, job?.status]);
  return (
    <section className="card">
      <h2>PDF 匯出</h2>
      <p>匯出已儲存修訂 {revision}，依各頁的逐步顯示規則產生。</p>
      <button
        disabled={job && ["queued", "running"].includes(job.status)}
        onClick={async () => {
          try {
            setError("");
            setJob(
              await api(`/presentations/${id}/exports`, { number: revision }),
            );
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        產生 PDF
      </button>
      {job && (
        <p>
          {
            (
              {
                queued: "等待工作程序",
                running: "正在產生",
                complete: "完成",
                failed: "匯出失敗",
              } as any
            )[job.status]
          }{" "}
          {job.status === "complete" && (
            <a href={"/api/v1/exports/" + job.id + "/download"}>下載 PDF</a>
          )}
          {job.error}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
export function JsonEditor({
  label,
  value,
  onChange,
  onError,
}: {
  label: string;
  value: any;
  onChange: (v: any) => void;
  onError: (s: string) => void;
}) {
  const [text, setText] = useState(JSON.stringify(value, null, 2));
  const serialized = JSON.stringify(value);
  useEffect(() => setText(JSON.stringify(value, null, 2)), [serialized]);
  return (
    <label>
      {label}
      <textarea
        aria-label={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          try {
            onChange(JSON.parse(text));
          } catch {
            onError(label + " JSON 格式不正確");
          }
        }}
        spellCheck={false}
      />
    </label>
  );
}
export const builtinThemes = [
  {
    name: "Lectern 明亮",
    css: "body{background:#f5f3ec;color:#162d24}h1{font-size:100px}h2{font-size:72px}p,li{font-size:44px;line-height:1.5}",
    js: "",
    layouts: [
      {
        id: "cover",
        name: "封面",
        html: '<section class="cover"><h1>{{title}}</h1><div>{{content}}</div></section>',
        css: ".cover{padding:120px;height:1080px;display:flex;flex-direction:column;justify-content:center}",
        js: "",
      },
      {
        id: "two-columns",
        name: "雙欄",
        html: '<section class="columns"><h2>{{title}}</h2><div>{{content}}</div><aside>{{right}}</aside></section>',
        css: ".columns{padding:100px;display:grid;grid-template-columns:1fr 1fr;gap:80px}.columns h2{grid-column:1/-1}",
        js: "",
      },
    ],
  },
  {
    name: "Lectern 深色",
    css: "body{background:#12231c;color:#faf9f3}h1{font-size:100px;color:#c8df83}h2{font-size:72px}p,li{font-size:44px;line-height:1.5}",
    js: "",
    layouts: [
      {
        id: "cover",
        name: "封面",
        html: '<section class="cover"><h1>{{title}}</h1><div>{{content}}</div></section>',
        css: ".cover{padding:120px;height:1080px;display:flex;flex-direction:column;justify-content:center}",
        js: "",
      },
    ],
  },
];
