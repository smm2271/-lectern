import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  navigate,
  type NavigationIntent,
  type PresentationManifest,
  type PresentationState,
} from "@lectern/presentation-core";
import {
  PresentationRuntime,
  type RuntimeDocument,
} from "./PresentationRuntime";
import { Stage, StageLayer, toggleFullscreen, useStageControls } from "./Stage";
import "./sharing.css";

type Api = (path: string, body?: any) => Promise<any>;
type Share = {
  id: string;
  path: string;
  revision: number;
  allowCopy: boolean;
  expiresAt: string | null;
  revoked: boolean;
};

export function ShareButton({
  id,
  revision,
  title,
  archived = false,
  api,
}: {
  id: string;
  revision: number;
  title: string;
  archived?: boolean;
  api: Api;
}) {
  const [open, setOpen] = useState(false);
  const [shares, setShares] = useState<Share[]>([]);
  const [allowCopy, setAllowCopy] = useState(true);
  const [days, setDays] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!open) return;
    let active = true;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    setBusy(true);
    api(`/presentations/${id}/shares`)
      .then((s) => {
        if (active) setShares(s);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
      document.body.style.overflow = previous;
    };
  }, [open, id]);
  const action = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button onClick={() => setOpen(true)}>分享簡報</button>
      {open &&
        createPortal(
          <div className="share-dialog">
            <StageLayer
              title={`分享「${title}」`}
              onClose={() => setOpen(false)}
            >
              <p>
                分享已儲存的修訂 {revision}
                。未儲存的編輯不會公開，之後修改簡報也不會改變這個連結的內容。
              </p>
              <p>取得連結的人可免登入觀看及自行翻頁。</p>
              <label className="share-option">
                <input
                  type="checkbox"
                  checked={allowCopy}
                  onChange={(e) => setAllowCopy(e.target.checked)}
                />
                允許登入的教師複製到自己的簡報庫
              </label>
              <label>
                連結期限
                <select
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                >
                  <option value={0}>直到撤銷</option>
                  <option value={7}>7 天</option>
                  <option value={30}>30 天</option>
                  <option value={90}>90 天</option>
                </select>
              </label>
              <button
                className="primary"
                disabled={busy || archived}
                onClick={() =>
                  action(async () => {
                    const share = await api(`/presentations/${id}/shares`, {
                      revision,
                      allowCopy,
                      expiresDays: days,
                    });
                    setShares((previous) => [share, ...previous]);
                    setMessage("分享連結已建立。");
                  })
                }
              >
                建立分享連結
              </button>
              {archived && <p>已封存的簡報無法建立新分享連結。</p>}
              {error && <p role="alert">{error}</p>}
              {message && <p role="status">{message}</p>}
              <h3>分享連結</h3>
              {!shares.length && <p>尚未建立分享連結。</p>}
              {shares.map((s) => {
                const inactive =
                  s.revoked ||
                  !!(s.expiresAt && Date.parse(s.expiresAt) <= Date.now());
                const url = location.origin + s.path;
                return (
                  <section className="share-link" key={s.id}>
                    <p>
                      修訂 {s.revision} ·{" "}
                      {s.allowCopy ? "可觀看與複製" : "僅供觀看"} ·{" "}
                      {s.revoked
                        ? "已撤銷"
                        : inactive
                          ? "已到期"
                          : s.expiresAt
                            ? `至 ${new Date(s.expiresAt).toLocaleString()}`
                            : "直到撤銷"}
                    </p>
                    <input
                      readOnly
                      value={url}
                      aria-label={`分享網址 ${s.id.slice(0, 6)}`}
                      onFocus={(e) => e.target.select()}
                    />
                    <div className="row">
                      <button
                        disabled={inactive}
                        onClick={() =>
                          action(async () => {
                            try {
                              await navigator.clipboard.writeText(url);
                              setMessage("連結已複製。");
                            } catch {
                              setMessage("請選取上方網址並複製。");
                            }
                          })
                        }
                      >
                        複製連結
                      </button>
                      {!inactive && (
                        <a
                          className="button"
                          href={s.path}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          開啟分享
                        </a>
                      )}
                      <button
                        disabled={busy || inactive}
                        onClick={() =>
                          action(async () => {
                            await api(
                              `/presentations/${id}/shares/${s.id}/revoke`,
                              {},
                            );
                            setShares((previous) =>
                              previous.map((item) =>
                                item.id === s.id
                                  ? { ...item, revoked: true }
                                  : item,
                              ),
                            );
                            setMessage(
                              "分享連結已撤銷；收件者已複製的副本仍屬於收件者。",
                            );
                          })
                        }
                      >
                        撤銷連結
                      </button>
                    </div>
                  </section>
                );
              })}
            </StageLayer>
          </div>,
          document.body,
        )}
    </>
  );
}

export function SharedPresentation({
  token,
  logged,
  api,
}: {
  token: string;
  logged: boolean;
  api: Api;
}) {
  const [record, setRecord] = useState<{
    title: string;
    revision: number;
    allowCopy: boolean;
    document: RuntimeDocument;
  } | null>(null);
  const [position, setPosition] = useState<PresentationState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const controls = useStageControls();
  const loaded = useRef(false);
  const currentPosition = useRef(position);
  currentPosition.current = position;
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        if (loaded.current) {
          await api(`/shared-presentations/${token}/status`);
          return;
        }
        const result = await api(`/shared-presentations/${token}`);
        if (!active) return;
        setRecord(result);
        if (!loaded.current) {
          loaded.current = true;
          setPosition(
            (previous) =>
              previous || {
                slideId: result.document.slides[0].id,
                revealStep: 0,
              },
          );
        }
      } catch (e) {
        if (active) {
          loaded.current = false;
          setRecord(null);
          setError((e as Error).message);
        }
      }
    };
    void refresh();
    const timer = setInterval(refresh, 30000);
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [token]);
  const manifest = useMemo(
    () =>
      record
        ? ({
            schemaVersion: 1,
            id: token,
            revision: String(record.revision),
            slides: record.document.slides.map((s) => ({
              id: s.id,
              revealSteps: s.revealSteps || 0,
            })),
            capabilities: {
              goto: true,
              reveal: true,
              audienceRender: true,
              annotation: false,
            },
          } as PresentationManifest)
        : null,
    [record, token],
  );
  const move = (intent: NavigationIntent) => {
    if (!manifest) return;
    try {
      if (currentPosition.current) {
        const next = navigate(manifest, currentPosition.current, intent);
        currentPosition.current = next;
        setPosition(next);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        e.isComposing ||
        (e.target as HTMLElement)?.closest(
          "input,textarea,select,[contenteditable]",
        )
      )
        return;
      if (["PageDown", "ArrowRight", "PageUp", "ArrowLeft"].includes(e.key)) {
        e.preventDefault();
        move({
          type: ["PageDown", "ArrowRight"].includes(e.key)
            ? "next"
            : "previous",
        });
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [manifest]);
  const index =
    record?.document.slides.findIndex((s) => s.id === position?.slideId) ?? 0;
  return (
    <Stage
      label="分享簡報"
      visible={controls.visible}
      controls={
        <>
          <header className="stage-top">
            <div className="stage-title">
              {record?.title || "分享簡報"}
              <small>
                已儲存版本 · 修訂 {record?.revision || "—"} · 自行瀏覽
              </small>
            </div>
            <div className="row">
              {record?.allowCopy && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={async () => {
                    if (!logged) {
                      location.href = `/?returnTo=${encodeURIComponent(`/share/${token}`)}`;
                      return;
                    }
                    setBusy(true);
                    setError("");
                    try {
                      const result = await api(
                        `/shared-presentations/${token}/copy`,
                        {},
                      );
                      location.href = `/presentations/${result.id}`;
                    } catch (e) {
                      setError((e as Error).message);
                      setBusy(false);
                    }
                  }}
                >
                  {logged ? "複製到我的簡報庫" : "登入後複製簡報"}
                </button>
              )}
              <button
                onClick={() =>
                  void toggleFullscreen(
                    document.querySelector<HTMLElement>(".presentation-stage")!,
                  ).catch((e) => setError(e.message))
                }
              >
                全螢幕 ⛶
              </button>
            </div>
          </header>
          {record && position && (
            <footer className="stage-bottom">
              <button
                onClick={() => move({ type: "previous" })}
                aria-label="上一頁或步驟"
              >
                ←
              </button>
              <span className="stage-counter">
                {record.document.runtime?.slideCountKnown === false
                  ? `Web 步驟 ${position.revealStep}`
                  : `${index + 1} / ${record.document.slides.length} · 步驟 ${position.revealStep}`}
              </span>
              <button
                onClick={() => move({ type: "next" })}
                aria-label="下一頁或步驟"
              >
                →
              </button>
            </footer>
          )}
        </>
      }
    >
      {record && position ? (
        <PresentationRuntime
          document={record.document}
          position={position}
          mode="audience"
          onNavigate={move}
        />
      ) : (
        <div className="preview-waiting">{error || "正在載入分享簡報…"}</div>
      )}
      {record && error && (
        <p className="runtime-error" role="alert">
          {error}
        </p>
      )}
    </Stage>
  );
}
