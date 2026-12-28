import { expect, test, vi } from "vitest";
import { actions, type Tools } from "../src/main/actions";
vi.mock("electron", () => ({ clipboard: {}, dialog: {} }));
vi.mock("../src/main/provider", () => ({
  agentOf: () => ({ binary: () => true }),
}));
vi.mock("../src/main/finish", async (original) => ({
  ...(await original<typeof import("../src/main/finish")>()),
  prepare: async () => ({ path: "/A/tree" }),
}));
test("the starting lane cannot close and an external selection cannot redirect begin", async () => {
  const a = {
    memory: { task: 1, goal: "old", use: vi.fn() },
    policy: () => undefined,
    open: vi.fn(),
  };
  let selected = a,
    busy = false;
  const host = {
    get session() {
      return selected;
    },
    scope: () => (selected === a ? "A" : "B"),
    root: "/A",
    chosen: () => true,
    close: vi.fn(),
    begin: vi.fn(),
    resetTerminal: vi.fn(),
  };
  const handlers = actions({
    host,
    busy: () => busy,
    starting: (on: boolean) => (busy = on),
    remember: vi.fn(),
  } as unknown as Tools);
  const start = handlers.start!({
    raw: "new",
    text: "new",
    extra: { criteria: ["c"], checks: ["true"], allow: [], finish: "local" },
  });
  expect(busy).toBe(true);
  try {
    handlers["lane-close"]!({ raw: "1", text: "" });
  } catch {}
  selected = { ...a };
  await expect(start).rejects.toThrow(/작업|창/);
  expect(host.close).not.toHaveBeenCalled();
  expect(host.begin).not.toHaveBeenCalled();
  expect(host.resetTerminal).not.toHaveBeenCalled();
  expect(a.open).not.toHaveBeenCalled();
});
