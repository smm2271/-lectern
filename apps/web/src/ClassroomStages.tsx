import { useState, type ReactNode } from "react";
import type { PresentationState, ToolView } from "@lectern/presentation-core";
import { Stage, StageLayer, toggleFullscreen, useStageControls } from "./Stage";
import { Chat, Drawing } from "./Activities";

type Shared = {
  snap: any;
  online: boolean;
  error: string;
  onError: (s: string) => void;
  deck: ReactNode;
  renderTool: (tool: ToolView) => ReactNode;
};
function Counter({
  snap,
  position,
}: {
  snap: any;
  position: PresentationState | null;
}) {
  const index =
    snap.manifest?.slides.findIndex((s: any) => s.id === position?.slideId) ??
    -1;
  if (
    snap.nativeDocument?.runtime &&
    !snap.nativeDocument.runtime.slideCountKnown
  )
    return (
      <span className="stage-counter">
        Web 簡報 · 鍵盤步驟 {position?.revealStep || 0}
      </span>
    );
  return (
    <span className="stage-counter">
      {index + 1} / {snap.manifest?.slides.length || 0}
    </span>
  );
}
export function DisplayStage({
  snap,
  online,
  error,
  onError,
  deck,
  renderTool,
  qr,
  send,
}: Shared & { qr: string; send: (type: string, payload?: any) => void }) {
  const [join, setJoin] = useState(
    new URLSearchParams(location.search).get("join") === "1",
  );
  const [blackout, setBlackout] = useState(false);
  const [menu, setMenu] = useState(false);
  const controls = useStageControls(false, join || menu);
  const ended = snap.state.status === "ended";
  const full = () =>
    void toggleFullscreen(
      document.querySelector<HTMLElement>(".presentation-stage")!,
    ).catch((e) => onError(e.message));
  return (
    <Stage
      display
      label="教室投影舞台"
      visible={controls.visible}
      controls={
        <>
          <div className="stage-bottom">
            <Counter snap={snap} position={snap.state.presentation} />
            <button onClick={() => setJoin(true)}>QR · 加入課堂</button>
            <button onClick={full}>全螢幕 ⛶</button>
            <button aria-expanded={menu} onClick={() => setMenu(!menu)}>
              更多 •••
            </button>
            {menu && (
              <>
                <button
                  disabled={!online || ended || !snap.manifest}
                  onClick={() => send("presentation.previous")}
                >
                  上一頁
                </button>
                <button
                  disabled={!online || ended || !snap.manifest}
                  onClick={() => send("presentation.next")}
                >
                  下一頁
                </button>
                <button
                  aria-pressed={blackout}
                  onClick={() => setBlackout(!blackout)}
                >
                  {blackout ? "恢復簡報" : "黑幕"}
                </button>
              </>
            )}
          </div>
        </>
      }
    >
      {deck}
      {blackout && <div className="stage-blackout" />}
      {snap.state.tools.forced && (
        <StageLayer title="課堂同步檢視" fullscreen>
          {renderTool(snap.state.tools.forced)}
        </StageLayer>
      )}
      {join && (
        <div className="qr-layer">
          <StageLayer title="加入這堂課" onClose={() => setJoin(false)}>
            <div className="stage-join">
              <h2>{snap.title}</h2>
              {qr && <img src={qr} alt="加入課堂 QR Code" />}
              <strong className="join-code">{snap.code}</strong>
              <p>掃描 QR Code，或輸入課堂代碼加入。</p>
              <button className="primary" onClick={() => setJoin(false)}>
                開始簡報
              </button>
            </div>
          </StageLayer>
        </div>
      )}
      {error && (
        <div className="stage-error">
          <div className="alert" role="alert">
            {error}
            <button onClick={() => onError("")}>關閉</button>
          </div>
        </div>
      )}
    </Stage>
  );
}

export function StudentStage({
  snap,
  online,
  error,
  onError,
  deck,
  renderTool,
  id,
  send,
  qa,
  poll,
  position,
  follow,
  onFollow,
  onNavigate,
  active,
  onClose,
  onOpen,
  offered,
  onDismiss,
}: Shared & {
  id: string;
  send: (type: string, payload?: any) => void;
  qa: ReactNode;
  poll: (run: any) => ReactNode;
  position: PresentationState | null;
  follow: boolean;
  onFollow: () => void;
  onNavigate: (type: "previous" | "next") => void;
  active: ToolView | null;
  onClose: () => void;
  onOpen: (tool: ToolView) => void;
  offered: ToolView[];
  onDismiss: (id: string) => void;
}) {
  const [drawer, setDrawer] = useState<
    "qa" | "chat" | "poll" | "whiteboard" | null
  >(null);
  const controls = useStageControls(true, !!drawer || !!active);
  const forced = !!snap.state.tools.forced;
  const title =
    drawer === "qa"
      ? "課堂問答"
      : drawer === "chat"
        ? "課堂聊天"
        : drawer === "poll"
          ? "課堂投票"
          : "課堂白板";
  return (
    <Stage
      label="學生簡報舞台"
      visible={controls.visible}
      controls={
        <>
          <header className="stage-top">
            <div className="stage-title">
              {snap.title}
              <small>
                {follow ? "跟隨講師" : "自行瀏覽"} ·{" "}
                {snap.state.status === "ended" ? "課堂已結束" : "課堂進行中"}
              </small>
            </div>
            <div className="row">
              <span className="badge">
                {online ? "● 已連線" : "○ 正在連線"}
              </span>
              <button disabled={forced} onClick={() => setDrawer("qa")}>
                Q&A
              </button>
              <button disabled={forced} onClick={() => setDrawer("poll")}>
                Poll
              </button>
              <button disabled={forced} onClick={() => setDrawer("chat")}>
                Chat
              </button>
              {Object.keys(snap.state.drawings || {}).length > 0 && (
                <button
                  disabled={forced}
                  onClick={() => setDrawer("whiteboard")}
                >
                  白板
                </button>
              )}
            </div>
          </header>
          {!forced && (
            <nav className="stage-bottom" aria-label="投影片導覽">
              <button
                disabled={
                  !snap.manifest || snap.state.navigationPolicy === "LOCKED"
                }
                onClick={() => onNavigate("previous")}
              >
                ←
              </button>
              <Counter snap={snap} position={position} />
              <button
                disabled={
                  !snap.manifest || snap.state.navigationPolicy === "LOCKED"
                }
                onClick={() => onNavigate("next")}
              >
                →
              </button>
              <button className="primary" onClick={onFollow}>
                回到講師位置
              </button>
              <button
                onClick={() =>
                  void toggleFullscreen(
                    document.querySelector<HTMLElement>(".presentation-stage")!,
                  ).catch((e) => onError(e.message))
                }
              >
                ⛶ 全螢幕
              </button>
            </nav>
          )}
        </>
      }
    >
      {deck || (
        <div className="preview-waiting">
          <h1>你已加入課堂。</h1>
          <p>等待講師開始簡報或課堂互動。</p>
        </div>
      )}
      {active && (
        <StageLayer
          title={forced ? "講師同步檢視" : "課堂互動"}
          fullscreen={forced || active.type === "whiteboard"}
          onClose={forced ? undefined : onClose}
        >
          {renderTool(active)}
        </StageLayer>
      )}
      {!active && drawer && (
        <StageLayer
          title={title}
          fullscreen={drawer === "whiteboard"}
          onClose={() => setDrawer(null)}
        >
          {drawer === "qa" && qa}
          {drawer === "chat" && <Chat snap={snap} host={false} send={send} />}
          {drawer === "poll" && (
            <>
              {snap.runs
                .filter((r: any) => r.status !== "draft")
                .map((run: any) => (
                  <div key={run.id} className="card">
                    {poll(run)}
                  </div>
                ))}
              {!snap.runs.some((r: any) => r.status !== "draft") && (
                <div className="empty">目前沒有已開始的投票。</div>
              )}
            </>
          )}
          {drawer === "whiteboard" &&
            Object.values(snap.state.drawings || {}).map((board: any) => (
              <Drawing
                key={board.id}
                board={board}
                snap={snap}
                host={false}
                send={send}
              />
            ))}
        </StageLayer>
      )}
      {!forced && offered.length > 0 && (
        <div className="stage-notifications">
          {offered.map((tool) => (
            <div className="notice" key={tool.instanceId}>
              <span>
                講師提供了
                {
                  {
                    timer: "計時器",
                    question: "投票",
                    qa: "問答",
                    chat: "聊天",
                    whiteboard: "白板",
                  }[tool.type]
                }
                檢視
              </span>
              <button
                onClick={() => {
                  setDrawer(null);
                  onOpen(tool);
                }}
              >
                開啟
              </button>
              <button
                aria-label="收起通知"
                onClick={() => onDismiss(tool.instanceId)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {error && (
        <div className="stage-error">
          <div role="alert" className="alert">
            {error}
            <button onClick={() => onError("")}>關閉</button>
          </div>
        </div>
      )}
    </Stage>
  );
}
