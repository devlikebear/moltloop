// What a finished goal on Moltloop's own source leaves to switch to, against
// real repositories and the stand-in GitHub.
import { afterAll, beforeAll, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  choose,
  backlog,
  historyNotice,
  outstanding,
  results,
  contains,
  latest,
  missing,
  nothing,
  pull,
  readOwn,
  synced,
  title,
  writeOwn,
  type Result,
} from "../src/main/candidate";
import { fingerprint } from "../src/main/build-id";
import { approval, prepare } from "../src/main/finish";
import { Memory } from "../src/main/memory";
import { timing } from "../src/main/publish";
import { Session } from "../src/main/session";
import { contentId, snapshotCommit } from "../src/main/update";
import type { Contract, Finish } from "../src/shared";
import { real, standIns, URL } from "../scripts/remote";
const dir = () => realpathSync(mkdtempSync(join(tmpdir(), "molt-own-")));
const git = (cwd: string, ...args: string[]) =>
  execFileSync(real, args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const bin = dir();
let path = "";
beforeAll(() => {
  standIns(bin);
  path = process.env.PATH!;
  process.env.PATH = bin + ":" + path;
  Session.closeDelay = 0;
  timing.poll = 50;
});
afterAll(() => {
  process.env.PATH = path;
});
function source() {
  const state = dir();
  const root = join(state, "project");
  writeFileSync(
    join(state, "gh"),
    JSON.stringify({
      checks: [{ name: "unit", bucket: "pass", state: "SUCCESS" }],
    }),
  );
  git(state, "init", "-q", "--bare", "-b", "main", "origin");
  mkdirSync(join(root, "src"), { recursive: true });
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "molt@example.com");
  git(root, "config", "user.name", "molt");
  writeFileSync(join(root, "package.json"), '{"name":"moltloop"}');
  writeFileSync(join(root, "src/a.ts"), "a\n");
  writeFileSync(join(root, "src/b.ts"), "b\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "init");
  git(root, "push", "-q", join(state, "origin"), "main");
  git(root, "remote", "add", "origin", URL);
  return { state, root };
}
const commit = (cwd: string, file: string, text: string) => {
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", ".");
  git(cwd, "commit", "-qm", "change " + file);
  return git(cwd, "rev-parse", "HEAD");
};
// Runs a goal to its end under the policy; the checkout has work in progress.
async function finished(finish: Finish) {
  const { state, root } = source();
  const agreed: Contract = {
    criteria: ["done"],
    checks: ["true"],
    allow: [],
    ...(finish === "off" ? {} : { finish }),
    ...(finish === "release" ? { tag: "v1.0.0" } : {}),
  };
  const ws =
    finish === "off" ? undefined : await prepare(root, 1, "goal", finish);
  if (ws?.repo) ws.approval = approval(ws, agreed);
  const store = dir();
  const m = new Memory(store, root);
  m.start("goal", agreed, ws);
  const s = new Session(
    m,
    () => {},
    () => {},
  );
  s.root = ws?.path ?? root;
  s.suggest = false;
  let exit = () => {};
  s.pty = {
    write: () => {},
    kill: () => exit(),
    onExit: (f: () => void) => (exit = f),
  } as never;
  s.waiting = false;
  s.connect();
  let head: string | undefined;
  if (ws) head = commit(ws.path, "src/a.ts", "improved\n");
  else writeFileSync(join(root, "src/a.ts"), "improved\n");
  const build = fingerprint(s.root);
  if (ws) writeFileSync(join(root, "src/b.ts"), "in progress\n");
  const result = await new Promise<Result | undefined>((resolve, reject) => {
    s.onBoundary = resolve;
    setTimeout(() => reject(Error(s.status + " " + s.reason)), 15000).unref();
    void s.hook({ event: "Stop", last: "DONE: improved" });
  });
  return { state, root, ws, head, build, result: result!, m, store };
}
const facts = {
  autoCheck: true,
  checking: false,
  root: "/source",
  origin: "/source",
  active: "old",
  source: () => "new",
};
test.concurrent.each(["local", "pr", "merge", "release"] as const)(
  "%s: the verified result is the candidate, built after the worktree is gone",
  async (finish) => {
    const { state, root, ws, head, build, result, m } = await finished(finish);
    expect(m.finished).toMatch(/^완료/);
    expect(existsSync(ws!.path)).toBe(false);
    const c = choose({ ...facts, result })!;
    expect(c).toMatchObject({ auto: true, finish });
    if (finish === "merge" || finish === "release")
      expect(c.commit).toBe(git(join(state, "origin"), "rev-parse", "main"));
    else expect(c.commit).toBe(head);
    expect(c.pr).toBe(finish === "local" ? undefined : 7);
    const shot = await snapshotCommit(root, c.commit!);
    expect(shot.id).toBe(build);
    expect(fingerprint(shot.dir)).toBe(build);
    expect(await contentId(root, c.commit!)).toBe(build);
    // The checkout keeps its branch and its uncommitted change.
    expect(git(root, "symbolic-ref", "--short", "HEAD")).toBe("main");
    expect(git(root, "status", "--porcelain")).toBe("M src/b.ts");
    expect(readFileSync(join(root, "src/b.ts"), "utf8")).toBe("in progress\n");
    if (finish === "pr") expect(git(root, "show", "main:src/a.ts")).toBe("a");
  },
);
test("off: the source folder as it is now is the candidate", async () => {
  const { root, build, result } = await finished("off");
  expect(result).toMatchObject({ done: true, finish: "off" });
  const c = choose({
    ...facts,
    root,
    origin: root,
    result,
    source: () => fingerprint(root),
  });
  expect(c).toEqual({ auto: true, finish: "off" });
  expect(fingerprint(root)).toBe(build);
});
const pr: Result = { done: true, finish: "pr", commit: "c".repeat(40), pr: 26 };
test("another project, automatic checks off and check runs choose nothing", () => {
  expect(choose({ ...facts, result: pr })).toBeDefined();
  for (const stop of [
    { root: "/elsewhere" },
    { autoCheck: false },
    { checking: true },
    { origin: undefined },
  ])
    for (const result of [pr, { done: true, finish: "off" } as const])
      expect(choose({ ...facts, ...stop, result })).toBeUndefined();
});
test("an unfinished goal's change is checked, never applied by itself", () => {
  expect(choose({ ...facts, result: { done: false, finish: "off" } })).toEqual({
    auto: false,
    finish: "off",
  });
});
test("the folder is no candidate when it only lags behind the applied commit", () => {
  const done: Result = { done: true, finish: "off" };
  const applied = { ...pr, auto: true, build: "old", source: "main" };
  const at = (source: string) =>
    choose({ ...facts, applied, result: done, source: () => source });
  expect(at("main")).toBeUndefined();
  expect(at("old")).toBeUndefined();
  expect(at("edited")).toEqual({ auto: true, finish: "off" });
  // Checked before: not again until it changes.
  expect(
    choose({ ...facts, result: done, attempt: "new", source: () => "new" }),
  ).toBeUndefined();
});
test("a commit is contained by ancestry or once squash-merged", async () => {
  const { root } = source();
  git(root, "switch", "-qc", "work");
  const c = commit(root, "src/a.ts", "improved\n");
  git(root, "switch", "-q", "main");
  const other = commit(root, "src/b.ts", "other\n");
  expect(await contains(root, c, c)).toBe(true);
  expect(await contains(root, c, other)).toBe(false);
  git(root, "merge", "-q", "--squash", "work");
  git(root, "commit", "-qm", "squash");
  const squash = git(root, "rev-parse", "HEAD");
  expect(await contains(root, c, squash)).toBe(true);
  expect(await contains(root, "f".repeat(40), squash)).toBe(false);
  expect(git(root, "status", "--porcelain")).toBe("");
});
test("a candidate without the commit in use says what is lost", async () => {
  const { root } = source();
  git(root, "switch", "-qc", "work");
  const c = commit(root, "src/a.ts", "improved\n");
  const applied = { finish: "pr", commit: c, pr: 7, build: "x" } as const;
  expect(await missing(root, applied, { finish: "off" })).toBe("");
  git(root, "switch", "-q", "main");
  const head = git(root, "rev-parse", "HEAD");
  for (const next of [{ finish: "off" }, { finish: "local", commit: head }])
    expect(await missing(root, applied, next as never)).toBe(
      "PR #7 커밋 " + c.slice(0, 7) + "의 변경",
    );
  // Uncommitted work applied from the folder is not in any commit.
  writeFileSync(join(root, "src/b.ts"), "wip\n");
  const folder = { finish: "off", build: "x" } as const;
  expect(await missing(root, folder, { finish: "off" })).toBe("");
  expect(
    await missing(root, folder, { finish: "local", commit: head }),
  ).toContain("소스 폴더");
});
test("a source folder without git loses nothing", async () => {
  const applied = { finish: "off", build: "x" } as const;
  expect(await missing(dir(), applied, { finish: "off" })).toBe("");
});
test("the pull request's state comes from GitHub, or is unknown", async () => {
  const { root, result, state } = await finished("pr");
  expect(await pull(root, result)).toEqual({ state: "OPEN", merge: undefined });
  writeFileSync(join(state, "gh"), "{}");
  expect(await pull(root, result)).toBeUndefined();
});
test("the goal finished last tells whether its pull request matters", () => {
  const store = dir();
  expect(latest(store, "/source")).toBeUndefined();
  const m = new Memory(store, "/source");
  m.start("goal", undefined, { repo: "a/b" } as never);
  m.savePublication({ head: "h", base: "b", step: "done", number: 26 });
  m.finish("완료");
  expect(latest(store, "/source")).toMatchObject({ pr: 26, repo: "a/b" });
  expect(latest(store, "/other")).toBeUndefined();
  // A plain answer afterwards leaves no result of its own.
  m.start("next");
  m.finish("완료 보고 · 미검증");
  expect(latest(store, "/source")).toMatchObject({ pr: 26 });
  m.start("merged here", undefined, {} as never);
  m.finish("완료 · 로컬 병합");
  expect(latest(store, "/source")?.pr).toBeUndefined();
  expect(results(store, "/source").map((r) => r.pr)).toEqual([26, undefined]);
});
test("nothing to switch to is explained, with a pull request not merged yet", () => {
  expect(nothing()).toBe("새로 바뀐 것이 없습니다 · 이미 같은 버전입니다");
  expect(nothing(pr, { state: "OPEN" })).toMatch(/PR #26.*병합되지 않/);
  expect(nothing(pr, { state: "MERGED" })).not.toContain("병합되지 않");
  expect(nothing(pr)).toMatch(/PR #26.*확인하지 못/);
});
test("a candidate is named by its pull request and commit", () => {
  expect(title(pr)).toBe("PR #26 커밋 ccccccc");
  expect(title({ finish: "local", commit: "d".repeat(40) })).toBe(
    "커밋 ddddddd",
  );
  expect(title({ finish: "off" })).toBe("소스 폴더");
});
test("what is applied and pending survives a restart; a bad file is empty", () => {
  const store = dir();
  expect(readOwn(store)).toEqual({});
  writeOwn(store, { pending: pr, auto: false });
  expect(readOwn(store)).toEqual({ pending: pr, auto: false });
  writeFileSync(join(store, "self.json"), "[");
  expect(readOwn(store)).toEqual({});
});
test("installed packages are compared with the candidate's lock file", () => {
  const root = dir();
  const lock = (version: string, extra = {}) =>
    JSON.stringify({
      packages: {
        "": { name: "moltloop" },
        "node_modules/a": { version },
        "node_modules/win": { version: "1.0.0", optional: true },
        ...extra,
      },
    });
  writeFileSync(join(root, "package-lock.json"), lock("1.0.0"));
  expect(synced(root, join(root, "node_modules"))).toBe(false);
  const modules = join(dir(), "node_modules");
  mkdirSync(modules);
  writeFileSync(
    join(modules, ".package-lock.json"),
    '{"packages":{"node_modules/a":{"version":"1.0.0"}}}',
  );
  symlinkSync(modules, join(root, "node_modules"));
  expect(synced(root, join(root, "node_modules"))).toBe(true);
  writeFileSync(join(root, "package-lock.json"), lock("2.0.0"));
  expect(synced(root, join(root, "node_modules"))).toBe(false);
  writeFileSync(
    join(root, "package-lock.json"),
    lock("1.0.0", { "node_modules/b": { version: "1.0.0" } }),
  );
  expect(synced(root, join(root, "node_modules"))).toBe(false);
});

test("a later local result preserves older pending PRs across restarts until included", async () => {
  const { root } = source();
  const store = dir();
  git(root, "switch", "-qc", "work");
  const first = { ...pr, commit: commit(root, "src/a.ts", "pr\n") };
  git(root, "switch", "-q", "main");
  const second = {
    finish: "local",
    commit: commit(root, "src/b.ts", "local\n"),
  } as const;
  writeOwn(store, { pending: first });
  writeOwn(store, { backlog: backlog(readOwn(store), second) });
  const all = backlog(readOwn(store), second);
  expect(all).toEqual([first, second]);
  expect(await outstanding(root, all, second.commit)).toEqual([first]);
  expect(await outstanding(root, all, first.commit)).toEqual([second]);
  git(root, "merge", "--no-edit", "work");
  expect(await outstanding(root, all, git(root, "rev-parse", "HEAD"))).toEqual(
    [],
  );
});

test("manual check reports an older unmerged PR even after a local finish", async () => {
  const { root, result, m, store } = await finished("pr");
  const base = git(root, "rev-parse", "HEAD");
  m.start("merged here", undefined, {} as never);
  m.finish("완료 · 로컬 병합");
  const history = results(store, root);
  expect(history.at(-1)?.finish).toBe("local");
  expect(await historyNotice(root, history, base)).toContain("PR #7");
  expect(await historyNotice(root, history, result.commit)).toBe(nothing());
});
test("a clean folder build keeps its original base after the checkout switches branches", async () => {
  const { root } = source();
  git(root, "switch", "-qc", "work");
  const prior = commit(root, "src/a.ts", "improved\n");
  git(root, "switch", "-q", "main");
  expect(
    await missing(
      root,
      { finish: "off", build: "x", sourceCommit: prior },
      { finish: "off" },
    ),
  ).toContain("소스 폴더");
});
