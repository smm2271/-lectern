import { useEffect, useMemo, useRef, useState } from "react";
import baseCss from "../../api/app/native_base.css?raw";
import runtimeSource from "../../api/app/native_runtime.js?raw";
import fontCss from "@fontsource/noto-sans-tc/400.css?inline";
import { SlideViewport } from "./SlideViewport";
export type NativeDocument = {
  schemaVersion: number;
  canvas: { width: number; height: number };
  globalCss: string;
  globalJs: string;
  theme: any;
  pdfPolicy: string;
  slides: any[];
};
export function NativeRenderer({
  document,
  position,
  mode = "host",
  classroom = {},
  onNavigate,
}: {
  document: NativeDocument;
  position: { slideId: string; revealStep: number };
  mode?: string;
  classroom?: any;
  onNavigate?: (intent: any) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null),
    port = useRef<MessagePort | null>(null),
    [error, setError] = useState("");
  const serialized = JSON.stringify(document);
  const src = useMemo(() => {
    const data = serialized.replace(/</g, "\\u003c");
    return `<!doctype html><html><head><meta charset="utf-8"><style>${fontCss}${baseCss}</style><style id="global-style"></style><style id="theme-style"></style><style id="layout-style"></style><style id="slide-style"></style></head><body><main id="slide"></main><script>${runtimeSource}\nlet channel,lastActivity=0;for(const type of ['pointermove','pointerdown','keydown'])window.addEventListener(type,()=>{if(Date.now()-lastActivity>500){lastActivity=Date.now();channel?.postMessage({type:'activity'})}});window.addEventListener('message',e=>{if(e.source!==parent||e.data?.type!=='lectern:init'||channel||!e.ports[0])return;channel=e.ports[0];const paint=lecternBoot(${data},${JSON.stringify(mode)},message=>channel.postMessage(message));channel.onmessage=e=>{if(e.data?.type==='state')paint(e.data);if(e.data?.type==='assets')paint.updateDocument(e.data.document)};channel.postMessage({type:'ready'})});</script></body></html>`;
  }, [serialized.replace(/expires=\d+&signature=[a-f0-9]+/g, "signed"), mode]);
  const latest = useRef({ position, classroom, onNavigate });
  latest.current = { position, classroom, onNavigate };
  useEffect(() => {
    port.current?.postMessage({ type: "state", position, classroom });
  }, [position.slideId, position.revealStep, classroom]);
  useEffect(() => {
    port.current?.postMessage({ type: "assets", document });
  }, [serialized]);
  useEffect(() => {
    setError("");
    return () => port.current?.close();
  }, [src]);
  return (
    <>
      <SlideViewport>
        <iframe
          ref={frame}
          title="原生投影片"
          sandbox="allow-scripts"
          srcDoc={src}
          style={{ width: 1920, height: 1080, border: 0, display: "block" }}
          onLoad={() => {
            port.current?.close();
            const channel = new MessageChannel();
            port.current = channel.port1;
            channel.port1.onmessage = (e) => {
              if (e.data?.type === "ready")
                channel.port1.postMessage({
                  type: "state",
                  position: latest.current.position,
                  classroom: latest.current.classroom,
                });
              if (e.data?.type === "activity")
                window.dispatchEvent(new Event("lectern:activity"));
              if (e.data?.type === "error") setError(e.data.message);
              if (
                e.data?.type === "navigate" &&
                ["next", "previous", "goto"].includes(e.data.intent?.type)
              )
                latest.current.onNavigate?.(e.data.intent);
            };
            frame.current?.contentWindow?.postMessage(
              { type: "lectern:init" },
              "*",
              [channel.port2],
            );
          }}
        />
      </SlideViewport>
      {error && <p role="alert">投影片程式錯誤：{error}</p>}
    </>
  );
}
