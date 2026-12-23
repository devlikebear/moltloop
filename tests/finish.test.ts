import { log } from "./log";
import { test, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contract, validateRemote } from "../src/shared";
import {
  external,
  feedback,
  inspect,
  prepare,
  rules,
  terms,
  tidy,
} from "../src/main/finish";
import { Memory } from "../src/main/memory";
import { Session } from "../src/main/session";
import { parse } from "../src/main/refine";
const dir = () => realpathSync(mkdtempSync(join(tmpdir(), "molt-finish-")));
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
// A stand-in gh: answers from files in its folder.
const stub = dir();
let path = "";
beforeAll(() => {
  writeFileSync(
    join(stub, "gh"),
    `#!/bin/sh
d="${stub}"
case "$1 $2" in
  "auth status") [ -f "$d/noauth" ] && { printf 'github.com\n  X Failed to log in to github.com: the token in keyring is invalid\n  - Token: gho_****\n' >&2; exit 1; }; exit 0;;
  "pr view") [ -f "$d/pr.json" ] && { cat "$d/pr.json"; exit 0; }; echo "no pull requests found" >&2; exit 1;;
  "release view") [ -f "$d/release.txt" ] && { cat "$d/release.txt"; exit 0; }; echo "release not found" >&2; exit 1;;
esac
exit 2
`,
    { mode: 0o755 },
  );
  path = process.env.PATH!;
  process.env.PATH = stub + ":" + path;
});
afterAll(() => {
  process.env.PATH = path;
});
function reset() {
  for (const f of ["pr.json", "release.txt", "noauth"])
    try {
      execFileSync("rm", ["-f", join(stub, f)]);
    } catch {}
}
// A project with one commit on main, pushed to a local bare origin.
function repo() {
  const origin = dir();
  git(origin, "init", "--bare", "-b", "main");
  const root = dir();
  git(root, "init", "-b", "main");
  git(root, "config", "user.email", "molt@example.com");
  git(root, "config", "user.name", "molt");
  writeFileSync(join(root, "a.txt"), "a\n");
  git(root, "add", ".");
  git(root, "commit", "-m", "init");
  git(root, "remote", "add", "origin", origin);
  git(root, "push", "-u", "origin", "main");
  return { root, origin };
}
function commit(cwd: string, file: string, text = file) {
  writeFileSync(join(cwd, file), text + "\n");
  git(cwd, "add", file);
  git(cwd, "commit", "-m", "add " + file);
  return git(cwd, "rev-parse", "HEAD");
}

test("the contract carries a finish policy only when one is chosen", () => {
  expect(contract({ criteria: ["x"], finish: "merge" }).finish).toBe("merge");
  expect(contract({ criteria: ["x"], finish: "off" })).not.toHaveProperty(
    "finish",
  );
  expect(contract({ criteria: ["x"], finish: "deploy" })).not.toHaveProperty(
    "finish",
  );
  expect(external("local")).toBe(false);
  expect(external("pr") && external("merge") && external("release")).toBe(true);
  expect(external(undefined)).toBe(false);
});

test("refinement proposes a policy, unknown values fall back to off", () => {
  const line = (finish: unknown) =>
    JSON.stringify({
      type: "result",
      subtype: "success",
      structured_output: {
        reply: "r",
        goal: "g",
        criteria: ["c"],
        checks: [],
        allow: [],
        finish,
        ready: true,
      },
    });
  expect(parse([line("merge")], 0).finish).toBe("merge");
  expect(parse([line("yolo")], 0).finish).toBe("off");
});

test("a policy needs the top folder of a repository on a branch", async () => {
  const plain = dir();
  await expect(prepare(plain, 1, "g", "local")).rejects.toThrow("git 저장소");
  const { root } = repo();
  mkdirSync(join(root, "sub"));
  await expect(prepare(join(root, "sub"), 1, "g", "local")).rejects.toThrow(
    "최상위",
  );
  git(root, "checkout", "--detach");
  await expect(prepare(root, 1, "g", "local")).rejects.toThrow("브랜치");
  git(root, "checkout", "main");
  // Remote policies also need gh signed in.
  reset();
  writeFileSync(join(stub, "noauth"), "");
  await expect(prepare(root, 1, "g", "pr")).rejects.toThrow("gh");
  reset();
});

test("gh missing and gh signed out get different messages", async () => {
  const { root } = repo();
  // gh found but its auth status fails: check the login, with gh's reason.
  reset();
  writeFileSync(join(stub, "noauth"), "");
  const out = await prepare(root, 1, "g", "pr").catch((e: Error) => e.message);
  expect(out).toContain("로그인을 확인하세요");
  expect(out).toContain("the token in keyring is invalid");
  expect(out).not.toContain("gho_");
  reset();
  // No gh on PATH: install it or put it on PATH, nothing about the login.
  const saved = process.env.PATH;
  process.env.PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
  try {
    const why = await prepare(root, 1, "g", "pr").catch(
      (e: Error) => e.message,
    );
    expect(why).toContain("GitHub CLI(gh)를 찾을 수 없습니다");
    expect(why).toContain("설치되어 있지 않거나 PATH에 없습니다");
    expect(why).not.toContain("로그인");
  } finally {
    process.env.PATH = saved;
  }
  expect(existsSync(join(root, ".moltloop/worktrees/1"))).toBe(false);
});

test("a goal gets its own branch and worktree, hidden from the project", async () => {
  const { root } = repo();
  const ws = await prepare(root, 3, "Add a Finish step!", "local");
  expect(ws).toMatchObject({
    root,
    branch: "molt/3-add-a-finish-step",
    base: "main",
    path: join(root, ".moltloop/worktrees/3"),
  });
  expect(git(ws.path, "symbolic-ref", "--short", "HEAD")).toBe(ws.branch);
  expect(git(root, "status", "--porcelain")).toBe("");
  expect(readFileSync(join(root, ".git/info/exclude"), "utf8")).toContain(
    "/.moltloop/",
  );
  // The same task number again (a failed start) gets a fresh name.
  const again = await prepare(root, 3, "Add a Finish step!", "local");
  expect(again.branch).toBe("molt/3-add-a-finish-step-2");
  expect(again.path).toBe(join(root, ".moltloop/worktrees/3-2"));
  // Non-ASCII goals still get a branch.
  expect((await prepare(root, 4, "마무리 단계", "local")).branch).toBe(
    "molt/4",
  );
});

test("local: committed work is merged into the base, then removed", async () => {
  const { root } = repo();
  const ws = await prepare(root, 1, "local goal", "local");
  writeFileSync(join(ws.path, "b.txt"), "b\n");
  let report = await inspect(ws, "local");
  expect(report.ok).toBe(false);
  expect(report.problems[0]).toContain("Uncommitted");
  expect(report.problems[0]).toContain("b.txt");
  expect(feedback(report, "local")).toContain("DONE was not accepted");
  git(ws.path, "add", "b.txt");
  git(ws.path, "commit", "-m", "b");
  // The base moved meanwhile: the branch must be rebased first.
  commit(root, "c.txt");
  report = await inspect(ws, "local");
  expect(report.problems[0]).toContain("git rebase main");
  git(ws.path, "rebase", "main");
  report = await inspect(ws, "local");
  expect(report).toMatchObject({ ok: true, problems: [] });
  expect(await tidy(ws, "local")).toEqual([]);
  expect(readFileSync(join(root, "b.txt"), "utf8")).toBe("b\n");
  expect(existsSync(ws.path)).toBe(false);
  expect(git(root, "branch", "--list", ws.branch)).toBe("");
  expect(git(root, "worktree", "list")).not.toContain(".moltloop");
  expect(git(root, "status", "--porcelain")).toBe("");
});

test("a worktree switched to another branch is not accepted", async () => {
  const { root } = repo();
  const ws = await prepare(root, 1, "g", "local");
  git(ws.path, "switch", "-c", "other");
  expect((await inspect(ws, "local")).problems[0]).toContain(
    "git switch " + ws.branch,
  );
});

test("remote policies reject no change", async () => {
  const { root } = repo();
  const ws = await prepare(root, 1, "same", "local");
  expect((await inspect(ws, "merge")).ok).toBe(false);
});

test("policy rules and terms name the goal's own branch", async () => {
  const ws = {
    root: "/p",
    path: "/p/.moltloop/worktrees/1",
    branch: "molt/1-x",
    base: "main",
    release: "",
  };
  expect(rules(ws, "off")).toEqual([]);
  expect(rules(ws, "local")).not.toContain("Bash(gh pr merge:*)");
  expect(rules(ws, "merge")).toEqual(rules(ws, "local"));
  // Every implied rule is a narrow rule the contract would accept.
  expect(() => contract({ allow: rules(ws, "release") })).not.toThrow();
  const text = terms(ws, "merge");
  expect(text).toContain("molt/1-x");
  expect(text).toContain("Do not push");
  expect(text).not.toContain("gh pr merge");
  expect(terms(ws, "off")).toBe("");
});

// A session whose goal runs with the local policy in a real worktree.
async function session(checks: string[] = []) {
  const { root } = repo();
  const ws = await prepare(root, 1, "goal", "local");
  const m = new Memory(dir(), root);
  m.start(
    "goal",
    { criteria: ["done"], checks, allow: [], finish: "local" },
    ws,
  );
  const s = new Session(
    m,
    () => {},
    () => {},
  );
  let killed = 0;
  let exit = () => {};
  s.root = ws.path;
  s.suggest = false;
  s.pty = {
    write: () => {},
    kill: () => {
      killed++;
      exit();
    },
    onExit: (f: () => void) => {
      exit = f;
    },
  } as never;
  s.waiting = false;
  s.connect();
  return { s, ws, root, killed: () => killed };
}
const settled = async (s: Session) => {
  for (let i = 0; i < 200 && s.running; i++)
    await new Promise((r) => setTimeout(r, 10));
};

test("DONE with a policy is finished only after the wrap-up", async () => {
  Session.closeDelay = 0;
  const { s, ws, root, killed } = await session(["true"]);
  // The policy's rules are pre-approved, and the policy reaches Claude.
  expect(s.allowed()).toContain("Bash(git commit:*)");
  expect(s.memory.handoff()).toContain("Wrap-up policy approved");
  writeFileSync(join(ws.path, "g.txt"), "g\n");
  const r = (await s.hook({ event: "Stop", last: "DONE: did it" })) as {
    decision?: string;
    reason?: string;
  };
  expect(r.decision).toBe("block");
  expect(r.reason).toContain("Uncommitted");
  expect(s.status).toBe("마무리 미완료 · 수정 지시 1/5");
  expect(s.memory.finished).toBe("");
  git(ws.path, "add", ".");
  git(ws.path, "commit", "-m", "g");
  expect(await s.hook({ event: "Stop", last: "DONE: committed" })).toEqual({});
  await settled(s);
  expect(killed()).toBe(1);
  expect(s.pty).toBeUndefined();
  expect(s.status).toBe("완료 · 로컬 병합 · 정리 완료");
  expect(s.memory.finished).toBe("완료 · 로컬 병합 · 정리 완료");
  expect(readFileSync(join(root, "g.txt"), "utf8")).toBe("g\n");
  expect(existsSync(ws.path)).toBe(false);
  expect(log(s.memory)).toContain("마무리 확인 통과");
});

test("a local wrap-up without checks is marked unverified", async () => {
  Session.closeDelay = 0;
  const { s, ws, root } = await session();
  commit(ws.path, "u.txt");
  expect(await s.hook({ event: "Stop", last: "DONE: x" })).toEqual({});
  await settled(s);
  expect(s.status).toBe("완료 · 로컬 병합 · 미검증 · 정리 완료");
  expect(s.memory.finished).toBe(s.status);
  expect(existsSync(join(root, "u.txt"))).toBe(true);
});

test("a failed clean-up leaves the goal unfinished for the person", async () => {
  Session.closeDelay = 0;
  const { s, ws, root } = await session();
  commit(ws.path, "h.txt");
  // The project's checkout has a conflicting uncommitted file.
  writeFileSync(join(root, "h.txt"), "mine\n");
  expect(await s.hook({ event: "Stop", last: "DONE: x" })).toEqual({});
  await settled(s);
  expect(s.status).toBe("마무리 정리 실패 · 사용자 확인 필요");
  expect(s.reason).toContain("정리 실패");
  expect(s.memory.finished).toBe("");
});

test("at the unattended limit an incomplete wrap-up waits for the person", async () => {
  const { s, ws } = await session();
  writeFileSync(join(ws.path, "i.txt"), "i\n");
  s.count = 5;
  expect(await s.hook({ event: "Stop", last: "DONE: x" })).toEqual({});
  expect(s.status).toBe("마무리 미완료 · 사용자 확인 필요");
  expect(s.reason).toContain("Uncommitted");
  expect(s.running).toBe(false);
});

test("a command changing the verified commit stops the next command and merge", async () => {
  const { s, ws, root } = await session([
    "git commit --allow-empty -m moved",
    "touch ../ran",
  ]);
  commit(ws.path, "change");
  const response = await s.hook({ event: "Stop", last: "DONE: x" });
  await settled(s);
  expect(response).toMatchObject({ decision: "block" });
  expect(existsSync(join(ws.path, "../ran"))).toBe(false);
  expect(existsSync(join(root, "change"))).toBe(false);
  expect(s.memory.finished).toBe("");
});
test("checks cannot run in another checkout", async () => {
  const { s, ws, root } = await session(["touch unexpected"]);
  commit(ws.path, "change");
  s.root = root;
  await s.hook({ event: "Stop", last: "DONE: x" });
  await settled(s);
  expect(existsSync(join(root, "unexpected"))).toBe(false);
  expect(s.memory.finished).toBe("");
});
test("remote start requires checks, local-only permissions and an explicit release tag", () => {
  expect(() => validateRemote(contract({ finish: "pr" }))).toThrow();
  expect(() =>
    validateRemote(
      contract({
        finish: "merge",
        checks: ["true"],
        allow: ["Bash(git push:*)"],
      }),
    ),
  ).toThrow();
  expect(() =>
    validateRemote(contract({ finish: "release", checks: ["true"] })),
  ).toThrow();
  expect(() =>
    validateRemote(
      contract({ finish: "release", checks: ["true"], tag: "v1.2.3" }),
    ),
  ).not.toThrow();
});

test("persist verified state per goal, never reuse a previous goal's approval", async () => {
  const home = dir(),
    root = dir();
  const m = new Memory(home, root);
  m.start("one");
  const evidence = {
    head: "a".repeat(40),
    base: "b".repeat(40),
    step: "merge" as const,
    number: 3,
  };
  m.savePublication(evidence);
  const resumed = new Memory(home, root);
  expect(resumed.publication).toEqual(evidence);
  resumed.start("two");
  expect(resumed.publication).toBeUndefined();
  expect(new Memory(home, root).publication).toBeUndefined();
});
test("duplicate DONE during checks runs commands only once", async () => {
  const { s, ws } = await session(["echo x >> ../counter"]);
  commit(ws.path, "change");
  const event = { event: "Stop", last: "DONE: x" };
  await Promise.all([s.hook(event), s.hook(event)]);
  await settled(s);
  expect(readFileSync(join(ws.path, "../counter"), "utf8")).toBe("x\n");
  expect(s.memory.finished).toContain("로컬 병합");
});
