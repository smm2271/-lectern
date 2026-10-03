import { importPresentation } from "./PresentationImport";
import { WorkspaceNav } from "./Design";
import {
  AgentTokens,
  PdfExport,
  JsonEditor,
  builtinThemes,
} from "./AuthorTools";
import { useEffect, useState } from "react";
import { useDetachedPreview } from "./DetachedPreview";
import { ShareButton } from "./Sharing";
import type { RuntimeDocument } from "./PresentationRuntime";
type Api = (path: string, body?: any) => Promise<any>;
const download = (name: string, value: any) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
export function Authoring({ api, id }: { api: Api; id?: string }) {
  const [decks, setDecks] = useState<any[]>([]),
    [record, setRecord] = useState<any>(null),
    [doc, setDoc] = useState<RuntimeDocument | null>(null),
    [selected, setSelected] = useState(""),
    [tab, setTab] = useState("html"),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [revisions, setRevisions] = useState<any[]>([]),
    [assets, setAssets] = useState<any[]>([]),
    [snapshots, setSnapshots] = useState<any[]>([]),
    [globalAssets, setGlobalAssets] = useState(false),
    [step, setStep] = useState(0),
    [busy, setBusy] = useState(false);
  const detached = useDetachedPreview({
    id,
    document: doc,
    position: { slideId: selected, revealStep: step },
    revision: record?.revision || 0,
    title: record?.title || "",
    api,
    onError: setError,
  });
  const refresh = async () => {
    if (id) {
      const r = await api("/presentations/" + id);
      setRecord(r);
      setDoc(r.document);
      setSelected(r.document.slides[0].id);
      setRevisions(await api("/presentations/" + id + "/revisions"));
      setAssets([
        ...(await api("/assets?presentationId=" + id)),
        ...(await api("/assets")),
      ]);
      setSnapshots(await api("/presentations/" + id + "/snapshots"));
    } else setDecks(await api("/presentations"));
  };
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, [id]);
  const action = async (fn: () => Promise<any>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const slide = doc?.slides.find((s) => s.id === selected);
  const mutate = (patch: any) => {
    if (doc)
      setDoc({
        ...doc,
        slides: doc.slides.map((s) =>
          s.id === selected ? { ...s, ...patch } : s,
        ),
      });
  };
  const save = async () => {
    const r = await api("/presentations/" + id + "/save", {
      baseRevision: record.revision,
      document: doc,
      message: message || "編輯簡報",
    });
    setRecord(r);
    setMessage("");
    setRevisions(await api("/presentations/" + id + "/revisions"));
  };
  if (!id)
    return (
      <main className="page">
        <WorkspaceNav active="library">
          <a className="button" href="/sessions">
            開始授課 →
          </a>
        </WorkspaceNav>
        <h1>你的簡報</h1>
        <div className="row">
          <button
            onClick={() =>
              action(async () => {
                const r = await api("/presentations", {
                  title: prompt("簡報名稱") || "未命名簡報",
                });
                location.href = "/presentations/" + r.id;
              })
            }
          >
            新增簡報
          </button>
          <label className="button">
            上傳 ZIP／HTML／Lectern JSON
            <input
              type="file"
              accept=".zip,.html,.htm,.json"
              onChange={(e) =>
                action(async () => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const p = await importPresentation(f, api);
                  location.href = "/presentations/" + p.id;
                })
              }
            />
          </label>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="grid">
          {decks.map((d) => (
            <article className="card library-card" key={d.id}>
              <a href={"/presentations/" + d.id}>
                <h2>{d.title}</h2>
                <p>
                  修訂 {d.revision} {d.archived ? "· 已封存" : ""}
                </p>
              </a>
              <ShareButton
                id={d.id}
                revision={d.revision}
                title={d.title}
                archived={d.archived}
                api={api}
              />
            </article>
          ))}
        </div>
        <AgentTokens api={api} />
      </main>
    );
  if (!doc || !slide) return <main className="page">正在載入…{error}</main>;
  if (doc.runtime?.type === "bundle")
    return (
      <main className="page">
        <WorkspaceNav active="library">
          <ShareButton
            id={id}
            revision={record.revision}
            title={record.title}
            api={api}
          />
          <button className="primary" onClick={detached.open}>
            開啟預覽視窗 ↗
          </button>
        </WorkspaceNav>
        <h1>{record.title}</h1>
        <p>
          Web Presentation Bundle · 修訂 {record.revision} · 入口{" "}
          {doc.runtime.entry}
        </p>
        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}
        <section className="card">
          <h2>獨立簡報 Runtime</h2>
          <p>
            此簡報由完整網站套件執行。請在原始專案修改內容後重新 build，將新 ZIP
            匯入簡報庫。
          </p>
          <label>
            選擇投影片
            <select
              aria-label="選擇投影片"
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                setStep(0);
              }}
            >
              {doc.slides.map((s, i) => (
                <option key={s.id} value={s.id}>
                  {i + 1}. {s.title || s.id}
                </option>
              ))}
            </select>
          </label>
          <label>
            預覽步驟
            <input
              type="range"
              min={0}
              max={slide.revealSteps}
              value={step}
              onChange={(e) => setStep(Number(e.target.value))}
            />
          </label>
          <div className="row">
            <button className="primary" onClick={detached.open}>
              開啟預覽視窗 ↗
            </button>
            <button
              onClick={() =>
                action(async () => {
                  const r = await api("/sessions", {
                    title: record.title,
                    presentationId: id,
                    revision: record.revision,
                  });
                  location.href = `/sessions/${r.id}/host`;
                })
              }
            >
              測試簡報（建立課堂）
            </button>
            <button
              onClick={() =>
                action(async () =>
                  download(
                    record.title + ".json",
                    await api(`/presentations/${id}/package`, {
                      document: doc,
                    }),
                  ),
                )
              }
            >
              匯出可攜 JSON
            </button>
            <button
              onClick={() =>
                action(async () => {
                  const title = prompt("新名稱", record.title);
                  if (title) {
                    await api(`/presentations/${id}/manage`, {
                      baseRevision: record.revision,
                      title,
                    });
                    await refresh();
                  }
                })
              }
            >
              重新命名
            </button>
          </div>
          <p className="small">
            {detached.isOpen ? "預覽已連線" : "獨立預覽不建立課堂或歷史記錄"}。
            {doc.runtime.slideCountKnown
              ? "頁碼依 lectern.json 設定"
              : "此套件未提供頁碼，使用鍵盤步驟導覽"}
            。
          </p>
        </section>
      </main>
    );
  return (
    <main className="page">
      <header className="topbar">
        <a href="/presentations">← 簡報庫</a>
        <h1>{record.title}</h1>
        <span>修訂 {record.revision}</span>
      </header>
      {error && (
        <div role="alert" className="alert">
          {error}。版本衝突時請匯出備份，再重新載入合併。
        </div>
      )}
      <div className="row">
        <ShareButton
          id={id}
          revision={record.revision}
          title={record.title}
          api={api}
        />
        <button disabled={busy} onClick={() => action(save)}>
          儲存修訂
        </button>
        <button
          onClick={() =>
            action(async () =>
              download(
                record.title + ".json",
                await api("/presentations/" + id + "/package", {
                  document: doc,
                }),
              ),
            )
          }
        >
          匯出 JSON
        </button>
        <button
          onClick={() =>
            action(async () => {
              const r = await api("/sessions", {
                title: record.title,
                presentationId: id,
                revision: record.revision,
              });
              location.href = "/sessions/" + r.id + "/host";
            })
          }
        >
          用已儲存版本開課
        </button>
        <button className="primary" onClick={detached.open}>
          開啟預覽視窗 ↗
        </button>
        <span className="small">
          {detached.isOpen
            ? "預覽已連線，編輯內容將自動同步"
            : "獨立預覽不會建立課堂"}
        </span>
        <button
          onClick={() =>
            action(async () => {
              const title = prompt("新名稱", record.title);
              if (title) {
                const changed = await api("/presentations/" + id + "/manage", {
                  baseRevision: record.revision,
                  title,
                });
                setRecord(changed);
              }
            })
          }
        >
          重新命名
        </button>
        <button
          onClick={() =>
            action(async () => {
              await api("/presentations/" + id + "/manage", {
                baseRevision: record.revision,
                archived: true,
              });
              location.href = "/presentations";
            })
          }
        >
          封存簡報
        </button>
        <button
          onClick={() =>
            action(async () => {
              await api("/presentations/" + id + "/manage", {
                baseRevision: record.revision,
                archived: false,
              });
              await refresh();
            })
          }
        >
          解除封存
        </button>
      </div>
      <div className="host-grid">
        <section>
          <div className="row">
            <select
              aria-label="選擇投影片"
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                setStep(0);
              }}
            >
              {doc.slides.map((s, i) => (
                <option key={s.id} value={s.id}>
                  {i + 1}. {s.title || s.id}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                const s = {
                  ...doc.slides[0],
                  id: crypto.randomUUID(),
                  title: "新投影片",
                  html: "<h1>新投影片</h1>",
                  css: "h1{margin:120px;font-size:88px}",
                  js: "",
                  reveal: [],
                  revealSteps: 0,
                  layoutId: null,
                  bindings: {},
                  questions: [],
                };
                setDoc({ ...doc, slides: [...doc.slides, s] });
                setSelected(s.id);
              }}
            >
              新增頁
            </button>
            <button
              onClick={() => {
                const s = { ...slide, id: crypto.randomUUID() };
                setDoc({ ...doc, slides: [...doc.slides, s] });
                setSelected(s.id);
              }}
            >
              複製頁
            </button>
            <button
              disabled={doc.slides.length === 1}
              onClick={() => {
                const list = doc.slides.filter((s) => s.id !== selected);
                setDoc({ ...doc, slides: list });
                setSelected(list[0].id);
              }}
            >
              刪除頁
            </button>
            {[-1, 1].map((delta) => (
              <button
                key={delta}
                onClick={() => {
                  const list = [...doc.slides],
                    i = list.findIndex((s) => s.id === selected),
                    j = i + delta;
                  if (j >= 0 && j < list.length) {
                    [list[i], list[j]] = [list[j], list[i]];
                    setDoc({ ...doc, slides: list });
                  }
                }}
              >
                {delta < 0 ? "往前移" : "往後移"}
              </button>
            ))}
          </div>
          <label>
            頁面標題
            <input
              value={slide.title || ""}
              onChange={(e) => mutate({ title: e.target.value })}
            />
          </label>
          <div className="row">
            {["html", "css", "js"].map((k) => (
              <button key={k} onClick={() => setTab(k)}>
                {k.toUpperCase()}
              </button>
            ))}
          </div>
          <textarea
            className="source-editor"
            aria-label={tab.toUpperCase() + " 原始碼"}
            value={slide[tab] || ""}
            onChange={(e) => mutate({ [tab]: e.target.value })}
            spellCheck={false}
          />
          <label>
            修訂說明
            <input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <label>
            逐步顯示數
            <input
              type="number"
              min="0"
              max="1000"
              value={slide.revealSteps}
              onChange={(e) => mutate({ revealSteps: Number(e.target.value) })}
            />
          </label>
          <JsonEditor
            label="Reveal 群組"
            value={slide.reveal || []}
            onChange={(v) => mutate({ reveal: v })}
            onError={setError}
          />
          <JsonEditor
            label="綁定題目（僅在課堂手動開始）"
            value={slide.questions || []}
            onChange={(v) => mutate({ questions: v })}
            onError={setError}
          />
          <label>
            PDF 頁面規則
            <select
              value={slide.pdfPolicy || doc.pdfPolicy}
              onChange={(e) => mutate({ pdfPolicy: e.target.value })}
            >
              <option value="final">最後一步</option>
              <option value="every_step">每一步</option>
            </select>
          </label>
          {detached.isOpen && (
            <>
              <label>
                預覽步驟
                <input
                  type="range"
                  min="0"
                  max={slide.revealSteps}
                  value={step}
                  onChange={(e) => setStep(Number(e.target.value))}
                />
              </label>
            </>
          )}
        </section>
        <aside>
          <section className="card">
            <h2>全域樣式與程式</h2>
            {["globalCss", "globalJs"].map((k) => (
              <label key={k}>
                {k}
                <textarea
                  value={(doc as any)[k] || ""}
                  onChange={(e) => setDoc({ ...doc, [k]: e.target.value })}
                />
              </label>
            ))}
          </section>
          <section className="card">
            <h2>主題與版型</h2>
            <label>
              頁面轉場
              <select
                aria-label="頁面轉場"
                value={doc.theme.defaultTransition || "none"}
                onChange={(e) =>
                  setDoc({
                    ...doc,
                    theme: { ...doc.theme, defaultTransition: e.target.value },
                  })
                }
              >
                <option value="none">無</option>
                <option value="fade">淡入</option>
                <option value="slide">滑入</option>
              </select>
            </label>
            <div className="row">
              {builtinThemes.map((theme) => (
                <button
                  key={theme.name}
                  onClick={() => {
                    if (
                      slide.layoutId &&
                      !theme.layouts.some((l) => l.id === slide.layoutId)
                    ) {
                      setError("請先解除目前版型再切換主題");
                      return;
                    }
                    setDoc({ ...doc, theme });
                  }}
                >
                  {theme.name}
                </button>
              ))}
            </div>
            <JsonEditor
              label="版型清單"
              value={doc.theme.layouts || []}
              onChange={(layouts) =>
                setDoc({ ...doc, theme: { ...doc.theme, layouts } })
              }
              onError={setError}
            />

            <label>
              匯入主題 JSON
              <input
                type="file"
                accept=".json"
                onChange={(e) =>
                  action(async () => {
                    const f = e.target.files?.[0];
                    if (f)
                      setDoc({ ...doc, theme: JSON.parse(await f.text()) });
                  })
                }
              />
            </label>
            <button onClick={() => download("theme.json", doc.theme)}>
              匯出主題
            </button>
            <label>
              主題 CSS
              <textarea
                value={doc.theme.css || ""}
                onChange={(e) =>
                  setDoc({
                    ...doc,
                    theme: { ...doc.theme, css: e.target.value },
                  })
                }
              />
            </label>
            <label>
              主題 JavaScript
              <textarea
                value={doc.theme.js || ""}
                onChange={(e) =>
                  setDoc({
                    ...doc,
                    theme: { ...doc.theme, js: e.target.value },
                  })
                }
              />
            </label>
            <label>
              版型
              <select
                value={slide.layoutId || ""}
                onChange={(e) => mutate({ layoutId: e.target.value || null })}
              >
                <option value="">自由原始碼</option>
                {(doc.theme.layouts || []).map((l: any) => (
                  <option key={l.id} value={l.id}>
                    {l.name || l.id}
                  </option>
                ))}
              </select>
            </label>
            <JsonEditor
              label="插槽內容"
              value={slide.bindings || {}}
              onChange={(bindings) => mutate({ bindings })}
              onError={setError}
            />
            <button
              disabled={!slide.layoutId}
              onClick={() =>
                action(async () => {
                  await save();
                  const r = await api("/presentations/" + id + "/operations", {
                    baseRevision: record.revision + 1,
                    operations: [{ type: "detach_layout", slideId: selected }],
                  });
                  setRecord(r);
                  setDoc(r.document);
                })
              }
            >
              Detach：保留內容並解除版型
            </button>
          </section>
          <section className="card">
            <h2>素材</h2>
            <label>
              <input
                type="checkbox"
                checked={globalAssets}
                onChange={(e) => setGlobalAssets(e.target.checked)}
              />
              上傳到共用素材庫
            </label>
            <input
              aria-label="上傳素材"
              type="file"
              onChange={(e) =>
                action(async () => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const bytes = new Uint8Array(await f.arrayBuffer());
                  let bin = "";
                  for (const b of bytes) bin += String.fromCharCode(b);
                  await api("/assets", {
                    presentationId: globalAssets ? null : id,
                    name: f.name,
                    mime: f.type,
                    base64: btoa(bin),
                  });
                  setAssets([
                    ...(await api("/assets?presentationId=" + id)),
                    ...(await api("/assets")),
                  ]);
                })
              }
            />
            {assets.map((a) => (
              <p key={a.id}>
                {a.name} {a.presentationId ? "" : "（共用）"}
                <a href={a.url} target="_blank" rel="noreferrer">
                  預覽
                </a>
                <br />
                <code>asset://{a.id}</code>
                <button
                  onClick={() =>
                    action(async () => {
                      const name = prompt("素材新名稱", a.name);
                      if (name)
                        await api("/assets/" + a.id + "/manage", { name });
                      await refresh();
                    })
                  }
                >
                  重新命名素材
                </button>
                <button
                  onClick={() =>
                    action(async () => {
                      if (confirm("刪除未被任何修訂引用的素材？"))
                        await api("/assets/" + a.id + "/manage", {
                          delete: true,
                        });
                      await refresh();
                    })
                  }
                >
                  刪除素材
                </button>
              </p>
            ))}
          </section>
          <section className="card">
            <h2>版本歷史</h2>
            {snapshots.map((s) => (
              <p key={s.id}>
                快照：{s.name} · 修訂{" "}
                {revisions.find((r) => r.id === s.revisionId)?.number}
              </p>
            ))}
            <button
              onClick={() =>
                action(async () => {
                  const name = prompt("快照名稱");
                  if (name)
                    await api("/presentations/" + id + "/snapshots", {
                      name,
                      number: record.revision,
                    });
                  setSnapshots(
                    await api("/presentations/" + id + "/snapshots"),
                  );
                })
              }
            >
              建立命名快照
            </button>
            {revisions.map((r) => (
              <p key={r.id}>
                #{r.number} {r.message}{" "}
                <button
                  onClick={() =>
                    action(async () => {
                      if (
                        confirm(
                          "將以歷史內容建立新的修訂，未儲存內容會被取代。",
                        )
                      ) {
                        await api("/presentations/" + id + "/restore", {
                          baseRevision: record.revision,
                          number: r.number,
                        });
                        await refresh();
                      }
                    })
                  }
                >
                  還原
                </button>
              </p>
            ))}
          </section>
          <PdfExport api={api} id={id} revision={record.revision} />
          <AgentTokens api={api} />
        </aside>
      </div>
    </main>
  );
}
