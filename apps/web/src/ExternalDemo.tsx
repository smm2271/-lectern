import { SlideViewport } from "./SlideViewport";
import { useMemo, useEffect, useRef, useState } from "react";
import {
  PresentationController,
  ClassroomClient,
  bindKeyboard,
  type PresentationAdapter,
  type PresentationManifest,
  type NavigationIntent,
} from "@lectern/presentation-core";
import {
  PresentationProvider,
  usePresentationController,
  usePresentationState,
} from "@lectern/presentation-react";
const manifest: PresentationManifest = {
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
function ExistingReactDeck() {
  const state = usePresentationState();
  const controller = usePresentationController();
  const index = manifest.slides.findIndex((s) => s.id === state.slideId);
  return (
    <>
      <SlideViewport>
        <section className="slide">
          <div className="slide-top">
            REACT SDK DEMO<span>{index + 1} / 3</span>
          </div>
          <p className="eyebrow">沿用你的 React 簡報</p>
          <h1>
            {
              [
                "接上 SDK，\n就能一起控制。",
                "所有操作，\n走同一個控制器。",
                "現在，開始你的課堂。",
              ][index]
            }
          </h1>
          <p>目前頁面：{state.slideId}</p>
          <p className={state.revealStep >= 1 ? "" : "concealed"}>
            PageUp／PageDown 與平板操作共用正式狀態。
          </p>
          <p className={state.revealStep >= 2 ? "" : "concealed"}>
            既有簡報不用搬進原生編輯器。
          </p>
          <footer>SDK · 步驟 {state.revealStep}</footer>
        </section>
      </SlideViewport>
      <div className="row navigation">
        <button onClick={() => controller.previous()}>← 上一步</button>
        <button className="primary" onClick={() => controller.next()}>
          下一步 →
        </button>
      </div>
    </>
  );
}
export function ExternalDemo({
  sessionId,
  ticket,
}: {
  sessionId: string | null;
  ticket: () => Promise<{ ticket: string; url: string }>;
}) {
  const transport = useRef<ClassroomClient | null>(null);
  const [connected, setConnected] = useState(!sessionId);
  const [error, setError] = useState("");
  const controller = useMemo(() => {
    let state = { slideId: "welcome", revealStep: 0 };
    const adapter: PresentationAdapter = {
      getManifest: () => manifest,
      readState: () => state,
      applyState: (s) => {
        state = s;
      },
      subscribeIntent: () => () => {},
      destroy: () => {},
    };
    return new PresentationController(
      adapter,
      (intent: NavigationIntent, version: number) =>
        transport.current?.command(
          `presentation.${intent.type}`,
          intent,
          intent.type === "goto" ? version : undefined,
        ),
    );
  }, []);
  useEffect(() => {
    const handle = {
      next: () => {
        try {
          controller.next();
        } catch (e) {
          setError((e as Error).message);
        }
      },
      previous: () => {
        try {
          controller.previous();
        } catch (e) {
          setError((e as Error).message);
        }
      },
    };
    const unbind = bindKeyboard(handle);
    if (!sessionId)
      return () => {
        unbind();
        controller.disconnect();
      };
    controller.connect();
    const c = new ClassroomClient(ticket, (online) => {
      if (!online) {
        setConnected(false);
        controller.markOffline();
      }
    });
    transport.current = c;
    const unsub = c.subscribe((e) => {
      if (e.type === "session.snapshot" || e.type === "session.state") {
        if (
          e.payload.manifest?.id !== manifest.id ||
          e.payload.manifest?.revision !== manifest.revision
        ) {
          setError("簡報版本與課堂不一致");
          c.close();
          return;
        }
        if (e.payload.state.presentation)
          controller.applyServer(e.payload.state.presentation, e.version);
        setConnected(true);
      }
      if (e.type === "command.ack" && e.payload.state.presentation)
        controller.applyServer(e.payload.state.presentation, e.version);
      if (e.type === "session.ready") {
        controller.applyServer(controller.readState(), e.version);
        setConnected(true);
      }
      if (e.type === "command.rejected") setError(e.payload.code);
    });
    void c.connect();
    return () => {
      unbind();
      unsub();
      c.close();
      controller.disconnect();
      transport.current = null;
    };
  }, [sessionId, controller]);
  return (
    <main className="page">
      <header className="topbar">
        <a className="brand" href="/sessions">
          L<span>Lectern</span>
        </a>
        <span className="badge">
          {sessionId ? (connected ? "已接入課堂" : "重新連線中") : "獨立播放"}
        </span>
      </header>
      <p className="eyebrow">整合示例</p>
      <h1>同一份 React，兩種播放方式。</h1>
      <p>
        未指定課堂時可獨立播放；從教師控制台開啟此示例，將接入當堂的正式狀態。
      </p>
      {error && (
        <div role="alert" className="alert">
          {error}
        </div>
      )}
      <PresentationProvider controller={controller}>
        <ExistingReactDeck />
      </PresentationProvider>
      <section className="card">
        <h2>整合入口</h2>
        <p>
          原本的鍵盤與按鈕改呼叫 controller.next()／previous()，React 元件透過
          usePresentationState() 讀取確定的狀態。
        </p>
      </section>
    </main>
  );
}
