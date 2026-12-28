import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EpicTask } from "../src/epic";
import { Lanes } from "../src/main/lanes";
import { Memory } from "../src/main/memory";
import { Session } from "../src/main/session";
import { scopeKey } from "../src/shared";
// An epic's tasks run through the ordinary lanes, sessions, memory and
// wrap-up. Only the terminal process and the CLI's location are replaced.
const fake = vi.hoisted(() => ({ spawn: vi.fn(), run: vi.fn() }));
vi.mock("node-pty", () => ({ spawn: fake.spawn }));
vi.mock("../src/main/claude", async (original) => ({
  ...(await original<typeof import("../src/main/claude")>()),
  binary: () => "/fake/claude",
}));
vi.stubGlobal("__HOOK_SOURCE__", "");
const { epicPort } = await import("../src/main/epic-lanes");
let dir: string, repo: string, exits: (() => void)[], writes: string[];
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "molt-lanes-")));
  repo = join(dir, "api");
  mkdirSync(repo);
  exits = [];
  writes = [];
  fake.spawn.mockReset().mockImplementation(() => {
    let exit = () => {};
    const all: (() => void)[] = [];
    exit = () => all.splice(0).forEach((f) => f());
    exits.push(exit);
    return {
      onData() {},
      onExit: (fn: () => void) => all.push(fn),
      write: (s: string) => writes.push(s),
      kill: () => exit(),
    };
  });
});
afterEach(() => {
  exits.forEach((f) => f());
  rmSync(dir, { recursive: true, force: true });
});
const task = (change: Partial<EpicTask> = {}): EpicTask => ({
  id: "api",
  root: repo,
  goal: "add login",
  criteria: ["works"],
  checks: ["true"],
  after: [],
  provider: "claude",
  tuning: { model: "opus", effort: "high" },
  finish: "off",
  allow: ["Bash(npm i zod)"],
  why: "",
  state: "running",
  attempts: 0,
  summary: "",
  note: "",
  text: "",
  ...change,
});
function setup(drafts: Record<string, object> = {}) {
  const store = join(dir, "store");
  const lanes = new Lanes(
    (root: string, slot: number) => {
      const session = new Session(
        new Memory(store, root, slot),
        () => {},
        () => {},
      );
      session.connect();
      return {
        root,
        slot,
        session,
        get pty() {
          return session.pty;
        },
        get waiting() {
          return session.waiting;
        },
        get running() {
          return session.running;
        },
        get sending() {
          return session.sending;
        },
      };
    },
    join(dir, "elsewhere"),
  );
  const port = epicPort({
    lanes,
    store,
    draft: (key) => drafts[key] as never,
    live: () => true,
    catalog: () => undefined,
    changed() {},
    notify() {},
  });
  return { store, lanes, port };
}
const args = () => fake.spawn.mock.calls.at(-1)![1] as string[];

test("a task runs as a goal in a lane of its own, not shown", async () => {
  const { lanes, port } = setup();
  const shown = lanes.current;
  const at = await port.start(task(), "BRIEF: part of an epic");
  expect(at).toEqual({ slot: 0, task: 1 });
  expect(lanes.current).toBe(shown);
  const { session } = lanes.list.find((l) => l.root === repo)!;
  expect(session.suggest).toBe(false);
  expect(session.memory).toMatchObject({
    goal: "add login",
    provider: "claude",
    tuning: { model: "opus", effort: "high" },
    contract: { criteria: ["works"], checks: ["true"] },
  });
  expect(session.memory.handoff()).toMatch(/BRIEF: part of an epic/);
  expect(args()).toEqual(expect.arrayContaining(["--model", "opus"]));
  const { permissions } = JSON.parse(args()[1]);
  expect(permissions.allow).toEqual(["Bash(npm i zod)"]);
  // Pushing stays closed even where the person's own settings allow it.
  expect(permissions.deny).toContain("Bash(git push:*)");
  expect(fake.spawn.mock.calls[0][2].cwd).toBe(repo);
  const w = port.worker({ root: repo, ...at })!;
  expect(w).toMatchObject({ live: true, waiting: true, starting: true });
});
test("work the person left in a slot is never taken over", async () => {
  const drafts: Record<string, object> = {};
  const { store, port } = setup(drafts);
  new Memory(store, repo, 0).start("unfinished");
  drafts[scopeKey(repo, 0, 1)] = { goal: "being written" };
  const old = new Memory(store, repo, 2);
  old.start("over");
  old.finish("완료");
  expect(await port.start(task(), "")).toEqual({ slot: 2, task: 2 });
});
test("tasks with a local wrap-up each get a worktree", async () => {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "a@b.c");
  git("config", "user.name", "a");
  writeFileSync(join(repo, "a"), "");
  git("add", ".");
  git("commit", "-qm", "a");
  const { port, lanes } = setup();
  const one = await port.start(task({ finish: "local" }), "");
  const two = await port.start(task({ finish: "local", id: "b" }), "");
  const cwds = fake.spawn.mock.calls.map((c) => c[2].cwd);
  expect(new Set(cwds).size).toBe(2);
  for (const cwd of cwds) expect(cwd).toMatch(/\.moltloop\/worktrees\//);
  expect([one.slot, two.slot]).toEqual([0, 1]);
  // Ended and taken up again in the same worktree, after a restart too.
  await port.stop({ root: repo, ...one });
  const again = setup();
  expect(again.port.worker({ root: repo, ...one })).toBeUndefined();
  await again.port.resume(
    { root: repo, ...one },
    task({ finish: "local", tuning: { model: "sonnet", effort: "" } }),
    "try\nsqlite",
  );
  expect(fake.spawn.mock.calls.at(-1)![2].cwd).toBe(cwds[0]);
  expect(args().at(-1)).toMatch(/^Resume/);
  expect(args()).toEqual(expect.arrayContaining(["--model", "sonnet"]));
  const lane = again.lanes.list.find((l) => l.root === repo)!;
  expect(lane.session.memory.handoff()).toMatch(/try\nsqlite/);
  expect(lanes.list.length).toBe(3);
});
test("a blocked session says why, until it is told how to go on", async () => {
  const { port, lanes } = setup();
  const link = { root: repo, ...(await port.start(task(), "")) };
  const { session } = lanes.list.find((l) => l.root === repo)!;
  session.hook({ event: "SessionStart" });
  session.hook({ event: "UserPromptSubmit", prompt: "go" });
  session.hook({ event: "Stop", last: "looked\nBLOCKED: no database" });
  expect(port.worker(link)).toMatchObject({
    running: false,
    halted: expect.stringMatching(/no database/),
    result: expect.stringMatching(/looked/),
  });
  await port.send(link, "use\nsqlite");
  expect(writes).toEqual(["use sqlite", "\r"]);
  expect(port.worker(link)!.halted).toBe("");
});
test("a permission request and the person's own stop are not failures", async () => {
  const { port, lanes } = setup();
  const link = { root: repo, ...(await port.start(task(), "")) };
  const { session } = lanes.list.find((l) => l.root === repo)!;
  session.hook({ event: "SessionStart" });
  session.hook({ event: "UserPromptSubmit", prompt: "go" });
  session.hook({ event: "PermissionRequest" });
  expect(port.worker(link)).toMatchObject({ waiting: true, halted: "" });
  session.stop();
  expect(port.worker(link)).toMatchObject({ live: false, auto: false });
});
test("the halt reason survives a manager swap", async () => {
  const { port, lanes, store } = setup();
  await port.start(task(), "");
  const { session } = lanes.list.find((l) => l.root === repo)!;
  session.hook({ event: "UserPromptSubmit", prompt: "go" });
  session.hook({ event: "Stop", last: "BLOCKED: x" });
  const next = new Session(
    new Memory(store, repo),
    () => {},
    () => {},
  );
  next.adopt(session);
  expect(next.halted).toMatch(/x/);
});
test("a goal replaced in its lane is no longer the task", async () => {
  const { port, lanes } = setup();
  const link = { root: repo, ...(await port.start(task(), "")) };
  await port.stop(link);
  lanes.list.find((l) => l.root === repo)!.session.memory.start("mine");
  expect(port.worker(link)).toBeUndefined();
  await expect(port.resume(link, task(), "")).rejects.toThrow(/다른 목표/);
});
test("finishing records the end once and closes the idle lane", async () => {
  const { port, lanes } = setup();
  const link = { root: repo, ...(await port.start(task(), "")) };
  await port.stop(link);
  port.finish(link, "취소 · 에픽 결정");
  port.finish(link, "완료");
  expect(port.worker(link)!.finished).toBe("취소 · 에픽 결정");
  port.dismiss([link]);
  expect(lanes.list.some((l) => l.root === repo)).toBe(false);
});
test("the integration check runs each command in its own folder", async () => {
  const { port } = setup();
  const web = join(dir, "web");
  mkdirSync(web);
  const run = (...checks: { root: string; command: string }[]) =>
    port.verify({ terms: { checks } } as never, new AbortController().signal);
  expect(
    await run(
      { root: repo, command: "touch here" },
      { root: web, command: "test -e ../api/here" },
    ),
  ).toMatchObject({ ok: true });
  const bad = await run(
    { root: web, command: "echo login broke; exit 3" },
    { root: repo, command: "touch never" },
  );
  expect(bad.ok).toBe(false);
  expect(bad.text).toMatch(/exit 3[\s\S]*login broke/);
  expect(existsSync(join(repo, "never"))).toBe(false);
});
test("failed PTY startup preserves the prepared link for retry", async () => {
  const { port, lanes } = setup(),
    t = task();
  fake.spawn.mockImplementationOnce(() => {
    throw Error("spawn failed");
  });
  await expect(port.start(t, "brief")).rejects.toThrow("spawn failed");
  expect(t).toMatchObject({ slot: 0, task: 1 });
  await port.resume({ root: repo, slot: 0, task: 1 }, t, "retry");
  expect(lanes.find(repo)?.session.memory.task).toBe(1);
  expect(lanes.list.filter((l) => l.root === repo)).toHaveLength(1);
});
test("a cancelled startup does not spawn a PTY", async () => {
  const { port } = setup(),
    job = new AbortController();
  const opening = port.start(task(), "brief", undefined, job.signal);
  job.abort();
  await expect(opening).rejects.toThrow();
  expect(fake.spawn).not.toHaveBeenCalled();
});
test("a launch error releases hook resources and permits reopening", async () => {
  const { agentOf } = await import("../src/main/provider");
  const { port, lanes } = setup(),
    t = task();
  let path = "";
  const launch = vi
    .spyOn(agentOf("claude"), "launch")
    .mockImplementationOnce(async (options) => {
      path = options.hook;
      throw Error("launch failed");
    });
  try {
    await expect(port.start(t, "brief")).rejects.toThrow("launch failed");
    expect(path).toBeTruthy();
    expect(existsSync(path)).toBe(false);
    await port.resume({ root: repo, slot: 0, task: 1 }, t, "retry");
    expect(lanes.find(repo)?.session.pty).toBeDefined();
  } finally {
    launch.mockRestore();
  }
});
test("an epic lane is owned throughout startup, before its PTY exists", async () => {
  const { lanes, port } = setup();
  const opening = port.start(task(), "brief");
  const lane = lanes.find(repo)!;
  expect(lane.pty).toBeUndefined();
  const close = () => lanes.close(lane.id);
  try {
    expect(close).toThrow();
    lanes.select(lane.id);
    expect(() => lanes.move("/other")).toThrow();
    lanes.open("/other", 0);
    expect(lanes.find(repo)).toBe(lane);
  } finally {
    await opening;
  }
  expect(lane.pty).toBeDefined();
  await port.stop({ root: repo, slot: 0, task: 1 });
  expect(close).not.toThrow();
});
