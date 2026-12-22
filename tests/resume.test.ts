import { test, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "../src/main/memory";
import { Session } from "../src/main/session";
// "이어서 실행" through the real act handler, session and memory. Only the
// window, the terminal process and the Claude installation are replaced.
const fake = vi.hoisted(() => ({
  act: undefined as unknown as (...args: unknown[]) => Promise<boolean>,
  binary: "/fake/claude" as string | undefined,
  spawn: vi.fn(),
}));
vi.mock("electron", () => ({
  BrowserWindow: class {
    webContents = {
      ipc: {
        handle: (name: string, fn: typeof fake.act) => {
          if (name === "act") fake.act = fn;
        },
        on() {},
      },
      setWindowOpenHandler() {},
      on() {},
    };
    on() {}
    once() {}
  },
  dialog: {},
  clipboard: {},
  nativeTheme: {},
}));
vi.mock("node-pty", () => ({ spawn: fake.spawn }));
vi.mock("../src/main/claude", async (original) => ({
  ...(await original<typeof import("../src/main/claude")>()),
  get binary() {
    return fake.binary;
  },
}));
vi.stubGlobal("__BUILD_ID__", "test");
vi.stubGlobal("__SOURCE_HASHES__", {});
vi.stubGlobal("__HOOK_SOURCE__", "");
const { open } = await import("../src/main/desktop");

let store: string, exit: (() => void) | undefined;
beforeEach(() => {
  store = mkdtempSync(join(tmpdir(), "molt-resume-"));
  fake.binary = "/fake/claude";
  exit = undefined;
  fake.spawn.mockReset().mockImplementation(() => ({
    onData() {},
    onExit: (fn: () => void) => (exit = fn),
  }));
});
afterEach(() => {
  exit?.();
  rmSync(store, { recursive: true, force: true });
});
// goal: recorded by an earlier run of the app, then read back from disk.
function launch(goal = "") {
  if (goal) new Memory(store, store).start(goal);
  const session = new Session(
    new Memory(store, store),
    () => {},
    () => {},
  );
  const resetTerminal = vi.fn();
  const host = {
    session,
    root: store,
    scope: () => "scope",
    owns: () => true,
    isPreview: () => false,
    locked: () => false,
    chosen: () => true,
    running: () => !!session.pty,
    refresh() {},
    resetTerminal,
    init() {},
    ready() {},
  };
  const view = open(host as unknown as Parameters<typeof open>[0], store);
  return {
    session,
    resetTerminal,
    error: () => view.details().error,
    act: (name: string) => fake.act({}, name, "", [], "scope"),
  };
}

test("resume after a relaunch starts Claude with the saved goal", async () => {
  const app = launch("saved goal");
  expect(await app.act("resume")).toBe(true);
  expect(app.error()).toBe("");
  expect(fake.spawn).toHaveBeenCalledOnce();
  const [, args, options] = fake.spawn.mock.calls[0];
  expect(args.at(-1)).toMatch(/^Resume the current goal/);
  expect(options.cwd).toBe(store);
  expect(app.session.pty).toBeTruthy();
  expect(app.session.memory.handoff()).toContain("saved goal");
});
// The reported bug: the packaged app could not compile the retry policy, and
// the window remounted by the failed resume cleared the only trace of it.
test("a failed resume keeps its reason through the window's remount", async () => {
  const app = launch("saved goal");
  app.session.loadPolicy = () =>
    Promise.reject(Error("Cannot find global type 'Array'"));
  expect(await app.act("resume")).toBe(false);
  await app.act("init");
  await app.act("ready");
  expect(app.error()).toContain("Cannot find global type");
  expect(fake.spawn).not.toHaveBeenCalled();
  expect(app.resetTerminal).not.toHaveBeenCalled();
});
test("resume without a goal says so", async () => {
  const app = launch();
  expect(await app.act("resume")).toBe(false);
  expect(app.error()).toContain("이어서 실행할 목표가 없습니다");
  expect(fake.spawn).not.toHaveBeenCalled();
});
test("resume without Claude Code says it must be installed", async () => {
  fake.binary = undefined;
  const app = launch("saved goal");
  expect(await app.act("resume")).toBe(false);
  expect(app.error()).toContain("Claude Code 설치가 필요합니다");
  expect(app.resetTerminal).not.toHaveBeenCalled();
});
test("resume while the goal runs says so and keeps the session", async () => {
  const app = launch("saved goal");
  await app.act("resume");
  const running = app.session.pty;
  expect(await app.act("resume")).toBe(false);
  expect(app.error()).toContain("실행 중입니다");
  expect(app.session.pty).toBe(running);
  expect(fake.spawn).toHaveBeenCalledOnce();
});
