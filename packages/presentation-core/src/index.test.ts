import { describe, it, expect } from "vitest";
import {
  navigate,
  allowedPosition,
  PresentationController,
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
