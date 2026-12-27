import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "../src/main/memory";
import { Session } from "../src/main/session";
import { Drafts } from "../src/main/drafts";
import { lastProvider, projectDefaults } from "../src/main/dashboard";
import { LIMIT } from "../src/main/goal";
import { agentOf } from "../src/main/provider";
import { prepare } from "../src/main/finish";
import { chapters } from "../src/renderer/history";
import { providerFor, type Contract, type Provider } from "../src/shared";
// Running a goal with either provider through the real act handler, session
// and memory. Only the window, the terminal process and the CLIs' locations
// are replaced.
const fake = vi.hoisted(() => ({
  act: undefined as unknown as (...args: unknown[]) => Promise<boolean>,
  claude: "/fake/claude" as string | undefined,
  codex: "/fake/codex" as string | undefined,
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
  binary: () => fake.claude,
}));
vi.mock("../src/main/codex", async (original) => ({
  ...(await original<typeof import("../src/main/codex")>()),
  binary: () => fake.codex,
}));
vi.stubGlobal("__BUILD_ID__", "test");
vi.stubGlobal("__SOURCE_HASHES__", {});
vi.stubGlobal("__HOOK_SOURCE__", "");
const { open } = await import("../src/main/desktop");
const NONE: Contract = { criteria: [], checks: [], allow: [] };
let store: string, exit: (() => void) | undefined, writes: string[];
beforeEach(() => {
  store = mkdtempSync(join(tmpdir(), "molt-provider-"));
  fake.claude = "/fake/claude";
  fake.codex = "/fake/codex";
  exit = undefined;
  writes = [];
  fake.spawn.mockReset().mockImplementation(() => ({
    onData() {},
    onExit: (fn: () => void) => (exit = fn),
    write: (text: string) => writes.push(text),
    kill: () => exit?.(),
  }));
});
afterEach(() => {
  exit?.();
  rmSync(store, { recursive: true, force: true });
});
function launch() {
  const session = new Session(
    new Memory(store, store),
    () => {},
    () => {},
  );
  const begin = vi.fn((goal, agreed, workspace, provider) =>
    session.memory.start(goal, agreed, workspace, provider),
  );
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
    resetTerminal() {},
    begin,
  };
  const view = open(host as unknown as Parameters<typeof open>[0], store);
  return {
    session,
    begin,
    details: view.details,
    start: (goal: string, extra: object) =>
      fake.act({}, "start", goal, [], "scope", { criteria: ["c"], ...extra }),
    resume: (provider?: Provider) =>
      fake.act({}, "resume", "", [], "scope", provider && { provider }),
  };
}
const command = () => {
  const [file, args, options] = fake.spawn.mock.calls.at(-1)!;
  return { file, args: args as string[], options };
};
// A session of the given provider that is already connected.
function connected(provider: Provider, agreed = NONE) {
  const memory = new Memory(store, store);
  memory.start("goal", agreed, undefined, provider);
  const s = new Session(
    memory,
    () => {},
    () => {},
  );
  s.pty = { write: (d: string) => writes.push(d) } as never;
  s.root = store;
  s.connect();
  return s;
}

test("a goal started with Codex runs codex in the chosen folder", async () => {
  const app = launch();
  expect(await app.start("codex goal", { provider: "codex" })).toBe(true);
  const { file, args, options } = command();
  expect(file).toBe("/fake/codex");
  expect(options.cwd).toBe(store);
  expect(args.at(-1)).toMatch(/^Work on the current goal/);
  expect(args[args.indexOf("--sandbox") + 1]).toBe("workspace-write");
  expect(args[args.indexOf("--ask-for-approval") + 1]).toBe("on-request");
  expect(args.join(" ")).not.toMatch(
    /dangerously|danger-full-access|bypass|--yolo|full-auto/,
  );
  // The hook command never changes, so the person trusts it once; where to
  // reach this session travels beside it.
  const hooks = args.filter((a) => a.startsWith("hooks."));
  expect(hooks.map((h) => h.split("=")[0]).sort()).toEqual([
    "hooks.PermissionRequest",
    "hooks.PostToolUse",
    "hooks.SessionStart",
    "hooks.Stop",
    "hooks.UserPromptSubmit",
  ]);
  expect(hooks.join()).not.toContain("/tmp/molt-");
  expect(options.env.MOLTLOOP_SOCKET).toMatch(/^\/tmp\/molt-.*events$/);
  const context = JSON.stringify(app.session.hook({ event: "SessionStart" }));
  expect(context).toContain("codex goal");
  expect(context).toContain("- c");
});
test("Claude stays the default and keeps its command line", async () => {
  const app = launch();
  await app.start("g", { allow: ["Bash(npm i x)"] });
  const { file, args } = command();
  expect(file).toBe("/fake/claude");
  expect(args.slice(0, 1).concat(args.slice(2, 3))).toEqual([
    "--settings",
    "--",
  ]);
  expect(JSON.parse(args[1]).permissions).toEqual({ allow: ["Bash(npm i x)"] });
  expect(app.session.memory.provider).toBe("claude");
});
test("pre-approved commands do not reach Codex and it is told so", async () => {
  const app = launch();
  await app.start("g", { provider: "codex", allow: ["Bash(npm i x)"] });
  expect(command().args.join(" ")).not.toContain("npm i x");
  const context = app.session.memory.handoff();
  expect(context).toMatch(/not applied to Codex[^\n]*\n- Bash\(npm i x\)/);
  expect(context).not.toContain("these run without asking");
});
test("a missing provider keeps the goal and says what to install", async () => {
  const app = launch();
  await app.start("first", {});
  app.session.stop();
  fake.codex = undefined;
  fake.spawn.mockClear();
  expect(app.details().installed).toEqual({ claude: true, codex: false });
  expect(await app.start("second", { provider: "codex" })).toBe(false);
  expect(app.details().error).toMatch(
    /Codex 설치가 필요합니다.*@openai\/codex/,
  );
  expect(app.begin).toHaveBeenCalledOnce();
  expect(app.session.memory.goal).toBe("first");
  expect(await app.resume("codex")).toBe(false);
  expect(app.session.memory.provider).toBe("claude");
  expect(fake.spawn).not.toHaveBeenCalled();
  // The installed one still works.
  expect(await app.resume()).toBe(true);
  expect(command().file).toBe("/fake/claude");
  app.session.stop();
  // And the other way around.
  fake.codex = "/fake/codex";
  fake.claude = undefined;
  expect(await app.resume("codex")).toBe(true);
  expect(command().file).toBe("/fake/codex");
  app.session.stop();
  expect(await app.resume("claude")).toBe(false);
  expect(app.details().error).toContain("Claude Code 설치가 필요합니다");
});
test("Claude → Codex → Claude keeps goal, instruction and verification", async () => {
  const app = launch();
  const say = (event: string, over: object) =>
    app.session.hook({ event, ...over });
  await app.start("shared goal", { checks: ["npm test"] });
  say("UserPromptSubmit", { prompt: "first instruction" });
  app.session.memory.record("verification", "검증 실패 · npm test");
  app.session.stop();
  await app.resume("codex");
  expect(command().file).toBe("/fake/codex");
  expect(command().args.at(-1)).toMatch(/^Resume the current goal/);
  const second = JSON.stringify(say("SessionStart", {}));
  for (const text of [
    "shared goal",
    "first instruction",
    "검증 실패",
    "npm test",
  ])
    expect(second).toContain(text);
  say("UserPromptSubmit", { prompt: "latest instruction" });
  say("Stop", { last: "BLOCKED: half done, login next" });
  // Not while it runs.
  expect(await app.resume("claude")).toBe(false);
  expect(app.details().error).toContain("실행 중입니다");
  expect(app.session.memory.provider).toBe("codex");
  app.session.stop();
  await app.resume("claude");
  expect(command().file).toBe("/fake/claude");
  const third = JSON.stringify(say("SessionStart", {}));
  for (const text of [
    "shared goal",
    "first instruction",
    "latest instruction",
    "검증 실패",
    "half done, login next",
  ])
    expect(third).toContain(text);
  app.session.stop();
  // Resuming without a choice keeps the last one.
  await app.resume();
  expect(command().file).toBe("/fake/claude");
});
test("Codex: partial answers continue up to the limit, BLOCKED waits", () => {
  const s = connected("codex");
  s.hook({ event: "UserPromptSubmit", prompt: "go" });
  for (let i = 0; i < LIMIT; i++)
    expect(s.hook({ event: "Stop", last: "partial" })).toMatchObject({
      decision: "block",
    });
  expect(s.hook({ event: "Stop", last: "partial" })).toEqual({});
  expect(s.status).toContain("한도");
  s.hook({ event: "UserPromptSubmit", prompt: "more" });
  expect(s.hook({ event: "Stop", last: "BLOCKED: need login" })).toEqual({});
  expect(s.mood).toBe("attention");
  expect(s.reason).toBe("need login");
});
test("Codex: DONE counts only when every check passes", async () => {
  const s = connected("codex", {
    ...NONE,
    checks: ["true", "echo broken-check; test -f fixed"],
  });
  const rejected = (await s.hook({ event: "Stop", last: "DONE: x" })) as {
    decision: string;
    reason: string;
  };
  expect(rejected.decision).toBe("block");
  expect(rejected.reason).toContain("broken-check");
  expect(s.memory.finished).toBe("");
  execFileSync("touch", [join(store, "fixed")]);
  expect(await s.hook({ event: "Stop", last: "DONE: x" })).toEqual({});
  // No suggested prompt is typed for Codex.
  expect(s.status).toBe("완료 · 검증 명령 통과");
  expect(s.scheduled).toBe(false);
  expect(writes).toEqual([]);
});
test("Codex keys: Tab queues, Enter steers, commands are entered", async () => {
  const keys = agentOf("codex").keys;
  expect(keys("do this", false)).toEqual(["do this", "\t"]);
  expect(keys("do this", true)).toEqual(["do this", "\r"]);
  expect(keys("/model", false)).toEqual(["/model", "\r"]);
  expect(() => keys("two\nlines", false)).toThrow();
  expect(agentOf("claude").keys("x", true)).toEqual(["x", "\x18\x13"]);
  const s = connected("codex");
  await s.send("queued", false);
  expect(writes).toEqual(["queued", "\t"]);
});
test("events Codex does not have are ignored", () => {
  const s = connected("codex");
  s.hook({ event: "UserPromptSubmit", prompt: "go" });
  s.hook({ event: "StopFailure", error: "server_error" });
  s.hook({ event: "Notification", notice: "idle_prompt" });
  expect(s.status).toBe("작업 중");
  expect(s.scheduled).toBe(false);
});
test("an update keeps the provider; older records are Claude's", () => {
  const old = connected("codex");
  const swap = (from: Session) => {
    // The new manager reads the record from disk, as after a real update.
    const next = new Session(
      new Memory(store, store),
      () => {},
      () => {},
    );
    next.adopt(from);
    next.connect();
    return next;
  };
  expect(swap(old).provider).toBe("codex");
  rmSync(store, { recursive: true });
  const legacy = new Memory(store, store);
  appendFileSync(
    join(store, "x"),
    "", // the folder exists
  );
  legacy.task = 1;
  legacy.record("goal", "old goal");
  const session = new Session(
    legacy,
    () => {},
    () => {},
  );
  session.pty = { write() {} } as never;
  expect(new Memory(store, store).provider).toBe("claude");
  expect(swap(session).provider).toBe("claude");
});
test("a new goal does not inherit the last goal's provider", () => {
  const m = new Memory(store, store);
  m.start("one", undefined, undefined, "codex");
  m.start("two");
  expect(m.provider).toBe("claude");
});
test("the chosen provider survives a restart and a change of folder", () => {
  const file = join(store, "drafts.json");
  const empty = {
    goal: "",
    message: "",
    note: "",
    goalFiles: [],
    promptFiles: [],
  };
  const drafts = new Drafts(file);
  drafts.set("a", { ...empty, provider: "codex", picked: true });
  drafts.set("b", { ...empty, provider: "claude", picked: true });
  drafts.set("default", { ...empty, provider: "codex" });
  const again = new Drafts(file);
  expect(again.get("a")?.provider).toBe("codex");
  // Claude Code picked over the project's default is a choice too.
  expect(again.get("b")?.provider).toBe("claude");
  expect(again.get("default")).toBeUndefined();
  // Nothing written yet: the choice still goes along to the new folder, but
  // not over a goal already being written there.
  again.move("a", "c");
  expect(again.get("c")?.provider).toBe("codex");
  again.set("d", { ...empty, goal: "mine" });
  again.move("c", "d");
  expect(again.get("d")).toMatchObject({ goal: "mine" });
  expect(again.get("d")?.provider).toBeUndefined();
  again.write("e", "found", "codex");
  expect(again.get("e")).toMatchObject({ goal: "found", provider: "codex" });
});
test("a worktree goal opens only the git folders a commit needs", async () => {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: store, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("commit", "-qm", "i", "--allow-empty");
  const ws = await prepare(store, 1, "x", "local");
  const { args } = await agentOf("codex").launch({
    hook: "/h",
    socket: "/s",
    allow: [],
    prompt: "p",
    workspace: ws,
  });
  const dirs = args.filter((_, i) => args[i - 1] === "--add-dir");
  expect(dirs.length).toBeGreaterThan(2);
  for (const d of dirs)
    expect(d).toMatch(
      /\.git\/(objects|refs|logs|worktrees\/1|packed-refs\S*)$/,
    );
});
test("the record names the tool in words", () => {
  const m = new Memory(store, store);
  m.start("g", undefined, undefined, "codex");
  expect(chapters(m.timeline(), false)[0].items).toMatchObject([
    { label: "실행 도구", text: "Codex" },
  ]);
});
test("a project's last used provider covers its lanes and old records", () => {
  vi.useFakeTimers();
  try {
    const at = (time: string) => vi.setSystemTime(new Date(time));
    expect(lastProvider(store, "/p")).toBe("claude");
    at("2026-01-01T00:00:00Z");
    const main = new Memory(store, "/p");
    main.start("one", undefined, undefined, "codex");
    expect(lastProvider(store, "/p")).toBe("codex");
    expect(lastProvider(store, "/other")).toBe("claude");
    // A goal without a provider row, as before the choice existed, in another
    // lane of the same folder.
    at("2026-01-02T00:00:00Z");
    const lane = new Memory(store, "/p", 1);
    lane.start("two");
    expect(lastProvider(store, "/p")).toBe("claude");
    // Later output is not a use; resuming with another tool is.
    at("2026-01-03T00:00:00Z");
    main.record("progress", "late");
    expect(lastProvider(store, "/p")).toBe("claude");
    lane.use("codex");
    expect(lastProvider(store, "/p")).toBe("codex");
  } finally {
    vi.useRealTimers();
  }
});
test("a new goal defaults to the last used provider, an old draft to Claude", () => {
  const empty = {
    goal: "",
    message: "",
    note: "",
    goalFiles: [],
    promptFiles: [],
  };
  expect(providerFor(undefined, "codex")).toBe("codex");
  expect(providerFor(empty, "codex")).toBe("codex");
  expect(providerFor({ ...empty, message: "unsent" }, "codex")).toBe("codex");
  // Written before there was a choice.
  expect(providerFor({ ...empty, goal: "old" }, "codex")).toBe("claude");
  expect(
    providerFor({ ...empty, provider: "claude", picked: true }, "codex"),
  ).toBe("claude");
  expect(
    providerFor({ ...empty, goal: "g", provider: "codex" }, "claude"),
  ).toBe("codex");
});
test("a goal moved to another project takes its default unless one was picked", () => {
  const drafts = new Drafts(join(store, "drafts.json"));
  const draft = {
    goal: "g",
    message: "",
    note: "",
    goalFiles: [],
    promptFiles: [],
    provider: "claude",
  };
  drafts.set("a", draft);
  drafts.move("a", "b", "codex");
  expect(drafts.get("b")?.provider).toBe("codex");
  drafts.set("c", { ...draft, picked: true });
  drafts.move("c", "d", "codex");
  expect(drafts.get("d")?.provider).toBe("claude");
  // A refinement underway stays with the tool that answers it.
  drafts.set("e", { ...draft, chat: [{ role: "user", text: "x" }] });
  drafts.move("e", "f", "codex");
  expect(drafts.get("f")?.provider).toBe("claude");
  // Through the project suggestion.
  drafts.write("g", "found", "codex");
  expect(drafts.get("g")).toMatchObject({ goal: "found", provider: "codex" });
  drafts.write("h", "found", "codex", "claude");
  expect(drafts.get("h")).toMatchObject({ provider: "claude", picked: true });
});
test("Codex: an approval request waits for the person until a tool runs", () => {
  const s = connected("codex");
  s.hook({ event: "UserPromptSubmit", prompt: "go" });
  s.hook({ event: "PermissionRequest", tool: "Bash" });
  expect(s.mood).toBe("attention");
  s.hook({ event: "PostToolUse", tool: "Bash" });
  expect(s.mood).toBe("working");
});

test.each(["claude", "codex"] as const)(
  "%s launch and resume retain the selected model and effort",
  async (provider) => {
    const tuning = {
      model: provider === "claude" ? "opus" : "test-codex",
      effort: "high",
    };
    const app = launch();
    await app.start("goal", { provider, tuning });
    const flags = [
      "--model",
      tuning.model,
      ...(provider === "claude"
        ? ["--effort", "high"]
        : ["-c", 'model_reasoning_effort="high"']),
    ];
    expect(command().args).toEqual(expect.arrayContaining(flags));
    exit?.();
    await launch().resume();
    expect(command().args).toEqual(expect.arrayContaining(flags));
  },
);
test("invalid model or effort fails before a goal is recorded", async () => {
  const app = launch();
  for (const tuning of [
    { model: "--help", effort: "" },
    { model: "opus", effort: "ultra" },
  ]) {
    expect(await app.start("bad", { provider: "claude", tuning })).toBe(false);
  }
  expect(app.session.memory.task).toBe(0);
  expect(fake.spawn).not.toHaveBeenCalled();
});
test("project defaults retain both providers across lanes without leaking to another folder", () => {
  const lastModels = (dir: string, root: string) =>
    projectDefaults(dir, root).models;
  const a = { model: "sonnet", effort: "medium" },
    b = { model: "test-codex", effort: "high" };
  const m = new Memory(store, "/p");
  m.start("one");
  m.use("claude", a);
  const n = new Memory(store, "/p", 1);
  n.start("two", undefined, undefined, "codex");
  n.use("codex", b);
  expect(lastModels(store, "/p")).toEqual({ claude: a, codex: b });
  expect(lastModels(store, "/else")).toEqual({});
  m.start("reset");
  m.use("claude", { model: "", effort: "" });
  expect(lastModels(store, "/p").claude).toEqual({ model: "", effort: "" });
});

test("accepting a project suggestion keeps its other provider's draft selection", () => {
  const drafts = new Drafts(join(store, "drafts.json"));
  const claude = { model: "sonnet", effort: "medium" };
  const codex = { model: "demo", effort: "low" };
  drafts.write("scope", "idea", "claude", "claude", { claude });
  drafts.write("scope", "next", "claude", "codex", { codex });
  expect(drafts.get("scope")?.models).toEqual({ claude, codex });
});
