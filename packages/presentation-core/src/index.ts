export type PresentationState = { slideId: string; revealStep: number };
export type NavigationIntent =
  | { type: "next" | "previous" }
  | { type: "goto"; slideId: string; revealStep?: number };
export type PresentationManifest = {
  schemaVersion: 1;
  id: string;
  revision: string;
  slides: { id: string; revealSteps: number }[];
  capabilities: {
    goto: boolean;
    reveal: boolean;
    audienceRender: boolean;
    annotation: boolean;
  };
};
export interface PresentationAdapter {
  getManifest(): PresentationManifest;
  readState(): PresentationState;
  applyState(
    state: PresentationState,
    context: { source: "server" | "standalone"; version?: number },
  ): void | Promise<void>;
  subscribeIntent(listener: (intent: NavigationIntent) => void): () => void;
  destroy(): void;
  getPresenterNotes?(position: PresentationState): string;
}

/** Register an adapter in a Lectern static-bundle iframe (protocol v1). */
export function connectBundleAdapter(adapter: PresentationAdapter): () => void {
  const bridge = (globalThis as any).LecternBundle;
  if (!bridge?.register) throw Error("LECTERN_BUNDLE_RUNTIME_REQUIRED");
  return bridge.register(adapter);
}
export type SessionState = {
  schemaVersion: 1;
  sessionId: string;
  version: number;
  status: "draft" | "live" | "ended";
  presentation: PresentationState | null;
  navigationPolicy: "LOCKED" | "FREE" | "PROGRESSIVE";
  tools: { offered: ToolView[]; forced: ToolView | null };
  timer: {
    status: "idle" | "running" | "paused" | "finished";
    deadlineAt: string | null;
    remainingMs: number;
  };
};
export type ToolView = {
  instanceId: string;
  type: "timer" | "question" | "qa" | "chat" | "whiteboard";
  policy: "OFFER" | "FORCE";
};
export function navigate(
  manifest: Pick<PresentationManifest, "slides">,
  state: PresentationState,
  intent: NavigationIntent,
): PresentationState {
  const index = manifest.slides.findIndex((s) => s.id === state.slideId);
  if (index < 0) throw Error("INVALID_SLIDE");
  if (intent.type === "goto") {
    const s = manifest.slides.find((s) => s.id === intent.slideId);
    const step = intent.revealStep ?? 0;
    if (!s || !Number.isInteger(step) || step < 0 || step > s.revealSteps)
      throw Error("INVALID_POSITION");
    return { slideId: s.id, revealStep: step };
  }
  const slide = manifest.slides[index];
  if (intent.type === "next") {
    if (state.revealStep < slide.revealSteps)
      return { ...state, revealStep: state.revealStep + 1 };
    if (index + 1 < manifest.slides.length)
      return { slideId: manifest.slides[index + 1].id, revealStep: 0 };
  } else {
    if (state.revealStep > 0)
      return { ...state, revealStep: state.revealStep - 1 };
    if (index > 0) {
      const p = manifest.slides[index - 1];
      return { slideId: p.id, revealStep: p.revealSteps };
    }
  }
  return state;
}
export function allowedPosition(
  manifest: Pick<PresentationManifest, "slides">,
  requested: PresentationState,
  server: PresentationState,
  policy: SessionState["navigationPolicy"],
): PresentationState {
  if (policy === "LOCKED") return server;
  if (policy === "FREE") return requested;
  const i = manifest.slides.findIndex((s) => s.id === requested.slideId),
    limit = manifest.slides.findIndex((s) => s.id === server.slideId);
  if (i < 0 || i > limit) return server;
  if (i === limit && requested.revealStep > server.revealStep) return server;
  return requested;
}
export class PresentationController {
  private connected = false;
  private version = -1;
  private state: PresentationState;
  private listeners = new Set<() => void>();
  private unsubscribe: () => void;
  constructor(
    private adapter: PresentationAdapter,
    private send?: (intent: NavigationIntent, version: number) => void,
  ) {
    this.state = adapter.readState();
    this.unsubscribe = adapter.subscribeIntent((i) => this.dispatch(i));
  }
  private dispatch(intent: NavigationIntent) {
    if (this.connected) {
      if (this.version < 0) throw Error("OFFLINE");
      if (!this.send) throw Error("MISSING_TRANSPORT");
      this.send(intent, this.version);
    } else {
      this.state = navigate(this.adapter.getManifest(), this.state, intent);
      void this.adapter.applyState(this.state, { source: "standalone" });
      this.emit();
    }
  }
  next() {
    this.dispatch({ type: "next" });
  }
  previous() {
    this.dispatch({ type: "previous" });
  }
  goto(slideId: string, revealStep = 0) {
    this.dispatch({ type: "goto", slideId, revealStep });
  }
  connect() {
    this.connected = true;
    this.version = -1;
  }
  markOffline() {
    this.version = -1;
    this.emit();
  }
  disconnect() {
    this.connected = false;
    this.version = -1;
  }
  applyServer(state: PresentationState, version: number) {
    if (this.version >= version) return;
    this.version = version;
    this.state = state;
    void this.adapter.applyState(state, { source: "server", version });
    this.emit();
  }
  readState = () => this.state;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  private emit() {
    for (const l of this.listeners) l();
  }
  destroy() {
    this.unsubscribe();
    this.listeners.clear();
    this.adapter.destroy();
  }
}
export function bindKeyboard(
  controller: Pick<PresentationController, "next" | "previous">,
  target: Window = window,
) {
  const handle = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (
      e.repeat ||
      e.isComposing ||
      el?.closest('input,textarea,select,[contenteditable="true"]')
    )
      return;
    if (e.key === "PageDown") {
      e.preventDefault();
      controller.next();
    } else if (e.key === "PageUp") {
      e.preventDefault();
      controller.previous();
    }
  };
  target.addEventListener("keydown", handle);
  return () => target.removeEventListener("keydown", handle);
}
export type RealtimeEvent = {
  protocol: 1;
  type: string;
  sessionId: string;
  version: number;
  serverTime: string;
  commandId?: string;
  payload: any;
};
export class ClassroomClient {
  private socket: WebSocket | null = null;
  private stopped = true;
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastVersion: number | null = null;
  private listeners = new Set<(e: RealtimeEvent) => void>();
  private pending = new Map<
    string,
    { type: string; payload: unknown; baseVersion?: number }
  >();
  constructor(
    private ticket: () => Promise<{ ticket: string; url: string }>,
    private status: (online: boolean) => void = () => {},
  ) {}
  subscribe(listener: (e: RealtimeEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  async connect() {
    this.stopped = false;
    await this.open();
  }
  private async open() {
    if (this.stopped) return;
    try {
      const { ticket, url } = await this.ticket();
      if (this.stopped) return;
      const resume =
        this.lastVersion === null ? "" : `&lastVersion=${this.lastVersion}`;
      const ws = new WebSocket(
        `${url}?ticket=${encodeURIComponent(ticket)}${resume}`,
      );
      this.socket = ws;
      let recovered = false;
      ws.onopen = () => {
        this.retry = 0;
        this.status(true);
      };
      ws.onmessage = (e) => {
        let event: RealtimeEvent;
        try {
          event = JSON.parse(e.data);
        } catch {
          return;
        }
        if (event.protocol !== 1) return;
        if (event.type === "session.snapshot" || event.type === "session.state")
          this.lastVersion = event.version;
        if (event.type === "command.ack" || event.type === "command.rejected")
          this.pending.delete(event.commandId!);
        for (const l of this.listeners) l(event);
        if (
          (event.type === "session.snapshot" ||
            event.type === "session.ready") &&
          !recovered
        ) {
          recovered = true;
          for (const [id, c] of this.pending)
            ws.send(JSON.stringify({ protocol: 1, commandId: id, ...c }));
        }
      };
      ws.onclose = () => this.reconnect();
      ws.onerror = () => ws.close();
    } catch {
      this.reconnect();
    }
  }
  private reconnect() {
    this.status(false);
    if (this.stopped) return;
    const ms = Math.min(10000, 500 * 2 ** this.retry++) + Math.random() * 250;
    this.retryTimer = setTimeout(() => void this.open(), ms);
  }
  command(type: string, payload: unknown = {}, baseVersion?: number) {
    if (this.socket?.readyState !== WebSocket.OPEN) throw Error("OFFLINE");
    const commandId = crypto.randomUUID();
    const c = {
      type,
      payload,
      ...(baseVersion === undefined ? {} : { baseVersion }),
    };
    this.pending.set(commandId, c);
    this.socket.send(JSON.stringify({ protocol: 1, commandId, ...c }));
    return commandId;
  }
  close() {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.socket?.close();
    this.socket = null;
    this.pending.clear();
    this.lastVersion = null;
    this.status(false);
  }
}
