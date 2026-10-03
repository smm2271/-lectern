import { describe, it, expect, vi } from "vitest";
import {
  navigate,
  allowedPosition,
  PresentationController,
  ClassroomClient,
  type PresentationAdapter,
  type PresentationManifest,
} from "./index";
import fixtures from "../../contracts/fixtures/navigation.json";
describe("cross-language navigation", () => {
  for (const c of fixtures.cases)
    it(JSON.stringify(c.intent) + JSON.stringify(c.state), () =>
      expect(navigate(fixtures.manifest, c.state, c.intent as any)).toEqual(
        c.expected,
      ),
    );
  it("rejects invalid jumps", () =>
    expect(() =>
      navigate(fixtures.manifest, fixtures.cases[0].state, {
        type: "goto",
        slideId: "missing",
      }),
    ).toThrow());
});
it("progressive clamps after presenter goes backwards", () =>
  expect(
    allowedPosition(
      fixtures.manifest,
      { slideId: "end", revealStep: 1 },
      { slideId: "intro", revealStep: 1 },
      "PROGRESSIVE",
    ),
  ).toEqual({ slideId: "intro", revealStep: 1 }));
it("connected controller sends intents without speculative state and suppresses old state", () => {
  let applied = 0;
  const sent: any[] = [];
  const adapter: PresentationAdapter = {
    getManifest: () =>
      ({
        ...fixtures.manifest,
        schemaVersion: 1,
        id: "test",
        revision: "1",
        capabilities: {
          goto: true,
          reveal: true,
          audienceRender: true,
          annotation: false,
        },
      }) as PresentationManifest,
    readState: () => ({ slideId: "intro", revealStep: 0 }),
    applyState: () => {
      applied++;
    },
    subscribeIntent: () => () => {},
    destroy: () => {},
  };
  const c = new PresentationController(adapter, (i, v) => sent.push([i, v]));
  c.connect();
  expect(() => c.next()).toThrow("OFFLINE");
  c.applyServer({ slideId: "intro", revealStep: 0 }, 1);
  c.next();
  expect(c.readState().revealStep).toBe(0);
  expect(sent[0][0].type).toBe("next");
  c.applyServer({ slideId: "end", revealStep: 1 }, 0);
  expect(applied).toBe(1);
  c.destroy();
});

it("reconnects from the last applied event and resends pending commands after replay", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  const sockets: any[] = [];
  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    onopen: any;
    onmessage: any;
    onclose: any;
    onerror: any;
    sent: string[] = [];
    constructor(public url: string) {
      sockets.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.onclose?.();
    }
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  const client = new ClassroomClient(async () => ({
    ticket: "ticket",
    url: "ws://local/room",
  }));
  const emit = (ws: any, type: string, version: number) =>
    ws.onmessage({
      data: JSON.stringify({ protocol: 1, type, version, payload: {} }),
    });
  try {
    await client.connect();
    expect(sockets[0].url).not.toContain("lastVersion");
    sockets[0].onopen();
    emit(sockets[0], "session.snapshot", 5);
    client.command("presentation.next");
    const original = sockets[0].sent[0];
    emit(sockets[0], "command.ack", 7); // An ack alone is not an applied event checkpoint.
    sockets[0].close();
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets[1].url).toContain("lastVersion=5");
    sockets[1].onopen();
    emit(sockets[1], "session.state", 6);
    expect(sockets[1].sent).toHaveLength(0);
    emit(sockets[1], "session.ready", 6);
    expect(sockets[1].sent).toEqual([original]);
    emit(sockets[1], "session.ready", 6);
    expect(sockets[1].sent).toHaveLength(1);
  } finally {
    client.close();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
