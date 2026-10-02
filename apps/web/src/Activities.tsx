import { useEffect, useRef, useState } from "react";
import { PresentationRuntime } from "./PresentationRuntime";
type Send = (type: string, payload?: any) => void;
type Api = (path: string, body?: any) => Promise<any>;
export function Drawing({
  board,
  snap,
  host,
  send,
}: {
  board: any;
  snap: any;
  host: boolean;
  send: Send;
}) {
  const svg = useRef<SVGSVGElement>(null),
    points = useRef<number[][]>([]);
  const [draft, setDraft] = useState<number[][]>([]),
    [color, setColor] = useState("#1d1d1f"),
    [width, setWidth] = useState(4);
  if (!board) return <p>找不到白板</p>;
  const position = {
    slideId: board.slideId,
    revealStep: board.revealStep || 0,
  };
  const point = (e: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    return [
      Math.round(
        Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * 10000,
      ) / 10000,
      Math.round(
        Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) * 10000,
      ) / 10000,
    ];
  };
  return (
    <section className="card drawing-panel">
      <h2>{board.title}</h2>
      {host && (
        <div className="row drawing-toolbar">
          <span className="pen-indicator" aria-hidden="true">
            ✎
          </span>
          <div className="pen-palette" role="group" aria-label="白板筆色">
            {[
              ["#1d1d1f", "黑色"],
              ["#0071e3", "藍色"],
              ["#00b884", "綠色"],
              ["#ff9500", "橘色"],
              ["#ff375f", "紅色"],
              ["#af52de", "紫色"],
            ].map(([value, name]) => (
              <button
                type="button"
                key={value}
                className="color-swatch"
                aria-label={name}
                aria-pressed={color === value}
                style={{ background: value }}
                onClick={() => setColor(value)}
              />
            ))}
          </div>
          <label>
            筆色
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
            />
          </label>
          <label>
            粗細
            <input
              type="range"
              min="1"
              max="40"
              value={width}
              onChange={(e) => setWidth(Number(e.target.value))}
            />
          </label>
          {["undo", "redo", "clear"].map((op, i) => (
            <button
              key={op}
              disabled={snap.state.status === "ended"}
              onClick={() => send("drawing." + op, { boardId: board.id })}
            >
              {["復原", "重做", "清空"][i]}
            </button>
          ))}
        </div>
      )}
      <div className="drawing-canvas">
        {board.slideId && snap.nativeDocument && (
          <PresentationRuntime
            document={snap.nativeDocument}
            position={position}
            mode={host ? "host" : "audience"}
          />
        )}
        <svg
          ref={svg}
          viewBox="0 0 1920 1080"
          style={{ touchAction: host ? "none" : "auto" }}
          onPointerDown={(e) => {
            if (!host || snap.state.status === "ended") return;
            e.currentTarget.setPointerCapture(e.pointerId);
            points.current = [point(e)];
            setDraft(points.current);
          }}
          onPointerMove={(e) => {
            if (
              !host ||
              !e.currentTarget.hasPointerCapture(e.pointerId) ||
              points.current.length >= 500
            )
              return;
            points.current = [...points.current, point(e)];
            setDraft(points.current);
          }}
          onPointerUp={(e) => {
            if (!host || !e.currentTarget.hasPointerCapture(e.pointerId))
              return;
            e.currentTarget.releasePointerCapture(e.pointerId);
            if (points.current.length > 1)
              send("drawing.commit", {
                boardId: board.id,
                points: points.current,
                color,
                width,
              });
            points.current = [];
            setDraft([]);
          }}
          onPointerCancel={() => {
            points.current = [];
            setDraft([]);
          }}
        >
          {board.strokes.map((s: any) => (
            <polyline
              key={s.id}
              points={s.points
                .map((p: number[]) => `${p[0] * 1920},${p[1] * 1080}`)
                .join(" ")}
              fill="none"
              stroke={s.color}
              strokeWidth={s.width}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
          <polyline
            points={draft.map((p) => `${p[0] * 1920},${p[1] * 1080}`).join(" ")}
            fill="none"
            stroke={color}
            strokeWidth={width}
            strokeLinecap="round"
          />
        </svg>
      </div>
    </section>
  );
}
export function Chat({
  snap,
  host,
  send,
}: {
  snap: any;
  host: boolean;
  send: Send;
}) {
  const [text, setText] = useState("");
  const chat = snap.state.chat || { enabled: false, messages: [] };
  return (
    <section className="card">
      <h2>課堂聊天</h2>
      {host && (
        <button
          disabled={snap.state.status === "ended"}
          onClick={() => send("chat.configure", { enabled: !chat.enabled })}
        >
          {chat.enabled ? "關閉聊天" : "開啟聊天"}
        </button>
      )}
      <div className="chat-messages">
        {chat.messages.map((m: any) => (
          <p key={m.id}>
            <strong>{m.name}</strong>{" "}
            <small>{new Date(m.at).toLocaleTimeString()}</small>
            <br />
            <span className="chat-body">{m.text}</span>
          </p>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) {
            send("chat.send", { text });
            setText("");
          }
        }}
      >
        <label>
          訊息
          <input
            maxLength={2000}
            value={text}
            disabled={!chat.enabled || snap.state.status === "ended"}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <button
          disabled={
            !chat.enabled || snap.state.status === "ended" || !text.trim()
          }
        >
          傳送訊息
        </button>
      </form>
    </section>
  );
}
export function QuestionBuilder({
  id,
  api,
  onError,
}: {
  id: string;
  api: Api;
  onError: (s: string) => void;
}) {
  const [type, setType] = useState("choice"),
    [multiple, setMultiple] = useState(false),
    [prompt, setPrompt] = useState(""),
    [options, setOptions] = useState("選項 A\n選項 B"),
    [visibility, setVisibility] = useState("live"),
    [answer, setAnswer] = useState(""),
    [explanation, setExplanation] = useState(""),
    [limit, setLimit] = useState(""),
    [minimum, setMinimum] = useState(1),
    [maximum, setMaximum] = useState(5);
  return (
    <details className="card">
      <summary>新增其他題型／Quiz（測驗）</summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api(`/sessions/${id}/questions`, {
              type,
              prompt,
              options: ["choice", "ranking"].includes(type)
                ? options.split("\n").filter(Boolean)
                : [],
              multiple,
              visibility,
              minimum,
              maximum,
              correctAnswer: answer.trim()
                ? multiple
                  ? answer.split(",").map((x) => Number(x) - 1)
                  : Number(answer) - 1
                : null,
              explanation: explanation || null,
              timeLimit: limit ? Number(limit) : null,
            });
            setPrompt("");
          } catch (e) {
            onError((e as Error).message);
          }
        }}
      >
        <label>
          題型
          <select
            aria-label="題型"
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setAnswer("");
            }}
          >
            {[
              ["choice", "選擇"],
              ["word_cloud", "文字雲"],
              ["rating", "評分"],
              ["open_text", "開放文字"],
              ["ranking", "排序"],
            ].map(([v, t]) => (
              <option value={v} key={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          題目
          <input
            required
            maxLength={2000}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>
        {["choice", "ranking"].includes(type) && (
          <label>
            選項（每行一個）
            <textarea
              value={options}
              onChange={(e) => setOptions(e.target.value)}
            />
          </label>
        )}
        {type === "choice" && (
          <>
            <label>
              <input
                type="checkbox"
                checked={multiple}
                onChange={(e) => setMultiple(e.target.checked)}
              />
              允許多選
            </label>
            <label>
              正確答案編號（選填；多選以逗號分隔）
              <input
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
              />
            </label>
            <label>
              答案說明
              <textarea
                value={explanation}
                onChange={(e) => setExplanation(e.target.value)}
              />
            </label>
          </>
        )}
        {type === "rating" && (
          <div className="row">
            <label>
              最小
              <input
                type="number"
                min="0"
                max="99"
                value={minimum}
                onChange={(e) => setMinimum(Number(e.target.value))}
              />
            </label>
            <label>
              最大
              <input
                type="number"
                min="1"
                max="100"
                value={maximum}
                onChange={(e) => setMaximum(Number(e.target.value))}
              />
            </label>
          </div>
        )}
        <label>
          作答秒數（選填）
          <input
            type="number"
            min="1"
            max="7200"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
          />
        </label>
        <label>
          結果可見性
          <select
            value={visibility}
            onChange={(e) => setVisibility(e.target.value)}
          >
            {[
              ["live", "即時"],
              ["after_close", "結束後"],
              ["manual", "手動公開"],
              ["never", "不公開"],
            ].map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <button>建立待開始題目</button>
      </form>
    </details>
  );
}
export function SessionExtras({
  id,
  snap,
  host,
  send,
  api,
  onError,
}: {
  id: string;
  snap: any;
  host: boolean;
  send: Send;
  api: Api;
  onError: (s: string) => void;
}) {
  const [rooms, setRooms] = useState<any[]>([]),
    [source, setSource] = useState(""),
    [preview, setPreview] = useState<any>(null),
    [selection, setSelection] = useState<any>({
      questions: true,
      qaBoards: true,
      drawings: false,
      presentation: false,
      position: false,
      settings: false,
    });
  const run = async (f: () => Promise<any>) => {
    try {
      await f();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  useEffect(() => {
    if (host)
      api("/sessions")
        .then(setRooms)
        .catch((e) => onError(e.message));
  }, [id, host]);
  return (
    <div className="extras-grid">
      {host && (
        <>
          <QuestionBuilder id={id} api={api} onError={onError} />
          <section className="card">
            <h2>白板與聊天檢視</h2>
            <button
              disabled={snap.state.status === "ended"}
              onClick={() =>
                send("drawing.create", {
                  boardId: crypto.randomUUID(),
                  title: "空白白板",
                })
              }
            >
              新增空白白板
            </button>
            <button
              disabled={
                !snap.nativeDocument ||
                snap.manifest?.capabilities.annotation === false ||
                snap.state.status === "ended"
              }
              onClick={() =>
                send("drawing.create", {
                  boardId: crypto.randomUUID(),
                  title: "投影片註記",
                  slideId: snap.state.presentation?.slideId,
                })
              }
            >
              註記目前投影片
            </button>
            {[
              ["chat", "chat"],
              ...Object.keys(snap.state.drawings || {}).map((key) => [
                "whiteboard",
                key,
              ]),
            ].map(([type, key]) => (
              <div className="row" key={key}>
                <span>
                  {type === "chat" ? "聊天" : snap.state.drawings[key].title}
                </span>
                {["offer", "force", "close"].map((op, i) => (
                  <button
                    disabled={snap.state.status === "ended"}
                    key={op}
                    onClick={() =>
                      send("tool." + op, { type, instanceId: key })
                    }
                  >
                    {["提供", "強制", "關閉"][i]}
                    {type === "chat" ? "聊天檢視" : "白板檢視"}
                  </button>
                ))}
              </div>
            ))}
          </section>
          <details className="card">
            <summary>載入歷史課堂</summary>
            <label>
              來源
              <select
                aria-label="來源"
                value={source}
                onChange={(e) => {
                  setSource(e.target.value);
                  setPreview(null);
                }}
              >
                <option value="">選擇課堂</option>
                {rooms
                  .filter((r) => r.id !== id)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title} · {r.status}
                    </option>
                  ))}
              </select>
            </label>
            <button
              disabled={!source}
              onClick={() =>
                run(async () =>
                  setPreview(
                    await api(`/sessions/${id}/history/preview`, {
                      sourceId: source,
                    }),
                  ),
                )
              }
            >
              預覽載入
            </button>
            {preview && (
              <>
                <p>
                  題目 {preview.questions} · 問答板 {preview.qaBoards} · 白板{" "}
                  {preview.drawings}
                </p>
                {[
                  ["questions", "題目定義"],
                  ["qaBoards", "問答板設定"],
                  ["qaQuestions", "歷史提問內容（匿名、票數歸零）"],
                  ["drawings", "白板內容"],
                  ["presentation", "簡報（限尚未載入簡報的課堂）"],
                  ["position", "講師位置（需相同修訂）"],
                  ["settings", "導覽設定／重設計時器"],
                ].map(([key, label]) => (
                  <label key={key}>
                    <input
                      type="checkbox"
                      checked={selection[key]}
                      onChange={(e) =>
                        setSelection({ ...selection, [key]: e.target.checked })
                      }
                    />
                    {label}
                  </label>
                ))}
                <p>不複製學生答案、參與者與聊天。</p>
                <button
                  onClick={() =>
                    run(async () => {
                      await api(`/sessions/${id}/history/load`, {
                        sourceId: source,
                        sourceVersion: preview.sourceVersion,
                        baseVersion: preview.targetVersion,
                        selections: selection,
                      });
                      setPreview(null);
                    })
                  }
                >
                  確認載入所選內容
                </button>
              </>
            )}
          </details>
        </>
      )}
      <Chat snap={snap} host={host} send={send} />
      {Object.values(snap.state.drawings || {}).map((board: any) => (
        <Drawing
          key={board.id}
          board={board}
          snap={snap}
          host={host}
          send={send}
        />
      ))}
      {host &&
        snap.state.imports?.map((i: any) => (
          <p key={i.id}>
            已載入：{i.sourceTitle}（來源版本 {i.sourceVersion}）
          </p>
        ))}
    </div>
  );
}
