import { expect, test, vi, afterEach } from "vitest";
import { existsSync } from "node:fs";
import { Server } from "node:net";
import { openHooks } from "../src/main/session-hooks";
const paths = vi.hoisted(() => ({ last: "", fail: false }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    mkdtempSync: (prefix: string) => (paths.last = fs.mkdtempSync(prefix)),
    writeFileSync: (file: string, text: string) => {
      if (paths.fail) throw Error("write failed");
      fs.writeFileSync(file, text);
    },
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  paths.fail = false;
});
test.each(["write", "listen"])(
  "hook %s failure removes the private folder",
  async (step) => {
    paths.fail = step === "write";
    if (!paths.fail)
      vi.spyOn(Server.prototype, "listen").mockImplementation(() => {
        throw Error("listen failed");
      });
    await expect(openHooks("", () => {})).rejects.toThrow(step);
    expect(paths.last).toBeTruthy();
    expect(existsSync(paths.last)).toBe(false);
  },
);
test("a disconnected hook cancels the in-flight request", async () => {
  const { connect } = await import("node:net");
  let signal!: AbortSignal;
  let ready!: () => void;
  const received = new Promise<void>((resolve) => (ready = resolve));
  const hooks = await openHooks("", (_, gone) => {
    signal = gone;
    ready();
    return new Promise((resolve) =>
      gone.addEventListener("abort", () => resolve({})),
    );
  });
  const client = connect(hooks.path);
  try {
    client.write("{}\n");
    await received;
    client.destroy();
    await vi.waitFor(() => expect(signal.aborted).toBe(true), { timeout: 500 });
  } finally {
    hooks.cleanup();
  }
});
