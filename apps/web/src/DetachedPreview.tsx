import { useEffect, useRef, useState } from "react";
import {
  PresentationRuntime,
  type RuntimeDocument,
} from "./PresentationRuntime";
import { Stage, useStageControls, toggleFullscreen } from "./Stage";
import type { PresentationState } from "@lectern/presentation-core";

type Snapshot = {
  document: RuntimeDocument;
  position: PresentationState;
  revision: number;
  title: string;
  sequence: number;
};
export function useDetachedPreview({
  id,
  document,
  position,
  revision,
  title,
  api,
  onError,
}: {
  id?: string;
  document: RuntimeDocument | null;
  position: PresentationState;
  revision: number;
  title: string;
  api: (path: string, body?: any) => Promise<any>;
  onError: (message: string) => void;
}) {
  const name = useRef(crypto.randomUUID());
  const channel = useRef<BroadcastChannel | null>(null);
  const popup = useRef<Window | null>(null);
  const snapshot = useRef<Snapshot | null>(null);
  const sequence = useRef(0);
  const [enabled, setEnabled] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!id || !window.BroadcastChannel) return;
    const c = new BroadcastChannel("lectern-preview:" + name.current);
    channel.current = c;
    c.onmessage = (e) => {
      if (e.data?.type === "request" && snapshot.current)
        c.postMessage({ type: "snapshot", ...snapshot.current });
    };
    const heartbeat = setInterval(() => {
      c.postMessage({ type: "heartbeat" });
      if (popup.current?.closed) setIsOpen(false);
    }, 2000);
    const renew = setInterval(() => setRefresh((x) => x + 1), 30 * 60 * 1000);
    return () => {
      clearInterval(heartbeat);
      clearInterval(renew);
      c.postMessage({ type: "editor-closed" });
      c.close();
      channel.current = null;
    };
  }, [id]);
  useEffect(() => {
    if (!id || !document || !enabled) return;
    const ticket = ++sequence.current;
    let cancelled = false;
    const timer = setTimeout(() => {
      api(`/presentations/${id}/preview`, { document })
        .then((resolved) => {
          if (cancelled || ticket !== sequence.current) return;
          snapshot.current = {
            document: resolved,
            position: {
              slideId: position.slideId,
              revealStep: Math.min(
                position.revealStep,
                resolved.slides.find(
                  (slide: any) => slide.id === position.slideId,
                )?.revealSteps || 0,
              ),
            },
            revision,
            title,
            sequence: ticket,
          };
          channel.current?.postMessage({
            type: "snapshot",
            ...snapshot.current,
          });
        })
        .catch((e) => {
          if (!cancelled) onError(e.message);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    id,
    document,
    position.slideId,
    position.revealStep,
    revision,
    title,
    enabled,
    refresh,
  ]);
  const open = () => {
    if (!window.BroadcastChannel) {
      onError("此瀏覽器不支援跨視窗預覽同步。");
      return;
    }
    if (popup.current && !popup.current.closed) {
      popup.current.focus();
      return;
    }
    popup.current = window.open(
      `/presentations/${id}/preview-view?channel=${name.current}`,
      "lectern-preview-" + name.current,
      "popup,width=1280,height=800",
    );
    if (!popup.current) {
      onError("預覽視窗被瀏覽器阻擋，請允許本站開啟彈出視窗。");
      return;
    }
    setEnabled(true);
    setIsOpen(true);
    setRefresh((x) => x + 1);
  };
  return { open, isOpen };
}

export function DetachedPreview() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const controls = useStageControls(true);
  useEffect(() => {
    const name = new URLSearchParams(location.search).get("channel");
    if (!name || !/^[a-f0-9-]{36}$/.test(name)) {
      setError("預覽連線無效，請從編輯器開啟預覽視窗。");
      return;
    }
    const c = new BroadcastChannel("lectern-preview:" + name);
    let last = Date.now(),
      sequence = -1;
    c.onmessage = (e) => {
      if (e.data?.type === "snapshot" && e.data.sequence >= sequence) {
        sequence = e.data.sequence;
        setSnapshot(e.data);
        setConnected(true);
        last = Date.now();
      }
      if (e.data?.type === "heartbeat") {
        last = Date.now();
        setConnected(true);
      }
      if (e.data?.type === "editor-closed") {
        setConnected(false);
        last = 0;
      }
    };
    c.postMessage({ type: "request" });
    const timer = setInterval(() => {
      if (Date.now() - last > 6000) setConnected(false);
      if (sequence < 0) c.postMessage({ type: "request" });
    }, 2000);
    return () => {
      clearInterval(timer);
      c.close();
    };
  }, []);
  return (
    <Stage
      label="獨立即時預覽"
      visible={controls.visible}
      controls={
        <>
          <div className="stage-top">
            <div className="stage-title">
              {snapshot?.title || "Live Preview"}
              <small>
                {connected ? "即時同步中" : "編輯器未連線"} · 修訂{" "}
                {snapshot?.revision || "—"} · 未儲存內容同步預覽
              </small>
            </div>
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
        </>
      }
    >
      {snapshot ? (
        <PresentationRuntime
          document={snapshot.document}
          position={snapshot.position}
          mode="preview"
        />
      ) : (
        <div className="preview-waiting">{error || "等待編輯器同步內容…"}</div>
      )}
      {error && snapshot && (
        <div className="runtime-error" role="alert">
          {error}
        </div>
      )}
    </Stage>
  );
}
