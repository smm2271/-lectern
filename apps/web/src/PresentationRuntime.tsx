import { useEffect, useRef, useState } from "react";
import { NativeRenderer, type NativeDocument } from "./NativeRenderer";
import { SlideViewport } from "./SlideViewport";
import type {
  PresentationState,
  NavigationIntent,
} from "@lectern/presentation-core";
export type RuntimeDocument = NativeDocument & {
  runtime?: {
    type: "bundle";
    url: string;
    entry: string;
    slideCountKnown: boolean;
  };
};
export type RuntimeProps = {
  document: RuntimeDocument;
  position: PresentationState;
  mode?: string;
  classroom?: any;
  onNavigate?: (intent: NavigationIntent) => void;
};
export function PresentationRuntime(props: RuntimeProps) {
  return props.document.runtime?.type === "bundle" ? (
    <BundleRenderer {...props} />
  ) : (
    <NativeRenderer {...props} />
  );
}
function BundleRenderer({
  document,
  position,
  classroom = {},
  mode = "host",
  onNavigate,
}: RuntimeProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const port = useRef<MessagePort | null>(null);
  const latest = useRef({ position, classroom, onNavigate });
  latest.current = { position, classroom, onNavigate };
  const [error, setError] = useState("");
  const [notes, setNotes] = useState("");
  const url = document.runtime!.url;
  const identity = url?.replace(/\/\d+\/[a-f0-9]{64}\//, "/capability/");
  const stableUrl = useRef({ identity, url });
  const expiry =
    Number(stableUrl.current.url?.match(/\/(\d+)\/[a-f0-9]{64}\//)?.[1]) || 0;
  if (
    stableUrl.current.identity !== identity ||
    expiry < Date.now() / 1000 + 35 * 60
  )
    stableUrl.current = { identity, url };
  const source = stableUrl.current.url;
  useEffect(() => {
    port.current?.postMessage({ type: "state", position, classroom });
  }, [position, classroom]);
  useEffect(() => {
    setError("");
    return () => port.current?.close();
  }, [source]);
  return (
    <>
      <SlideViewport
        width={document.canvas.width}
        height={document.canvas.height}
      >
        <iframe
          key={source}
          ref={frame}
          title="Web 簡報"
          sandbox="allow-scripts"
          src={source}
          style={{
            width: document.canvas.width,
            height: document.canvas.height,
            border: 0,
            display: "block",
          }}
          onLoad={() => {
            port.current?.close();
            const channel = new MessageChannel();
            port.current = channel.port1;
            channel.port1.onmessage = (event) => {
              if (event.data?.type === "ready")
                channel.port1.postMessage({
                  type: "state",
                  position: latest.current.position,
                  classroom: latest.current.classroom,
                });
              if (
                event.data?.type === "navigate" &&
                ["next", "previous", "goto"].includes(event.data.intent?.type)
              )
                latest.current.onNavigate?.(event.data.intent);
              if (event.data?.type === "error")
                setError(String(event.data.message));
              if (event.data?.type === "notes")
                setNotes(String(event.data.notes));
              if (event.data?.type === "activity")
                window.dispatchEvent(new Event("lectern:activity"));
            };
            frame.current?.contentWindow?.postMessage(
              { type: "lectern:bundle:init" },
              "*",
              [channel.port2],
            );
          }}
        />
      </SlideViewport>
      {error && (
        <p className="runtime-error" role="alert">
          簡報執行錯誤：{error}
        </p>
      )}
      {mode === "host" && notes && (
        <aside className="presenter-notes">講者備註：{notes}</aside>
      )}
    </>
  );
}
