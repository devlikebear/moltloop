// The whole remote wrap-up against a real bare repository and a stand-in gh
// that keeps its own state, so the order of the actual writes can be read back.
import { test, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approval, prepare } from "../src/main/finish";
import { Memory } from "../src/main/memory";
import { Session } from "../src/main/session";
import type { Contract } from "../src/shared";
const dir = () => realpathSync(mkdtempSync(join(tmpdir(), "molt-remote-")));
const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
const git = (cwd: string, ...args: string[]) =>
  execFileSync(real, args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const URL = "https://github.com/a/b.git";
const bin = dir();
type Fake = {
  // What gh pr checks answers, and which writes fail before or after landing.
  checks: { name: string; bucket: string; state: string }[];
  refuse?: string;
  lose?: string;
  pr?: { head: string; base: string; branch: string; merge?: string };
};
const load = (state: string): Fake =>
  JSON.parse(readFileSync(join(state, "gh"), "utf8"));
let path = "";
beforeAll(() => {
  // Each scenario lives in its own folder: <state>/project beside <state>/origin,
  // so the stand-ins find their state from the working directory.
  // git reaches the bare repository through the GitHub address the app checks.
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh
FAKE="\${PWD%%/project*}"
case " $* " in *" remote get-url "*) exec ${real} "$@";; esac
case "$1" in push) echo "$*" | grep -q ' :refs' && echo delete >> "$FAKE/log" || echo push >> "$FAKE/log";; esac
exec ${real} -c "url.$FAKE/origin.insteadOf=${URL}" "$@"
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env node
const { readFileSync, writeFileSync, appendFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const dir = process.cwd().split("/project")[0], args = process.argv.slice(2);
const s = JSON.parse(readFileSync(dir + "/gh", "utf8"));
const git = (...a) => execFileSync(${JSON.stringify(real)}, a, { cwd: dir + "/origin", encoding: "utf8", stdio: "pipe" }).trim();
const sha = (ref) => { try { return git("rev-parse", "--verify", "-q", ref + "^{commit}"); } catch { return ""; } };
const fail = (why) => { console.error(why); process.exit(1); };
const at = (flag) => args[args.indexOf(flag) + 1];
const write = (name, change) => {
  if (s.refuse === name) fail(name + " refused");
  change();
  appendFileSync(dir + "/log", name + "\\n");
  writeFileSync(dir + "/gh", JSON.stringify(s));
  if (s.lose === name) fail(name + " response lost");
};
const cmd = args.slice(0, 2).join(" ");
const url = "https://github.com/a/b/pull/7";
const pull = () => ({
  number: 7, url, state: s.pr.merge ? "MERGED" : "OPEN", isCrossRepository: false, isDraft: false,
  headRefName: s.pr.branch, headRefOid: s.pr.head, baseRefName: s.pr.base, baseRefOid: s.pr.merge ? s.pr.old : sha("refs/heads/" + s.pr.base),
  mergeCommit: s.pr.merge ? { oid: s.pr.merge } : null, mergeStateStatus: "CLEAN", reviewDecision: "",
});
// An open pull request follows its branch.
if (s.pr && !s.pr.merge) s.pr.head = sha("refs/heads/" + s.pr.branch) || s.pr.head;
if (cmd === "auth status") process.exit(0);
else if (cmd === "pr create") {
  if (s.pr) fail("a pull request already exists");
  write("create", () => { s.pr = { branch: at("--head"), base: at("--base"), head: sha("refs/heads/" + at("--head")) }; });
  console.log(url);
} else if (cmd === "pr view") {
  if (!s.pr) fail("no pull requests found for branch");
  console.log(JSON.stringify(pull()));
} else if (cmd === "pr list") console.log(JSON.stringify(s.pr ? [pull()] : []));
else if (cmd === "pr checks") {
  const required = args.includes("--required");
  if (!s.checks.length) fail("no " + (required ? "required " : "") + "checks reported on the '" + s.pr.branch + "' branch");
  console.log(JSON.stringify(s.checks));
} else if (args[0] === "api" && args.includes("PUT")) {
  if (!args.includes("sha=" + s.pr.head)) fail("Head branch was modified");
  if (s.pr.merge) fail("already merged");
  write("merge", () => {
    s.pr.old = sha("refs/heads/" + s.pr.base);
    s.pr.merge = git("-c", "user.name=gh", "-c", "user.email=gh@example.com", "commit-tree", s.pr.head + "^{tree}", "-p", s.pr.old, "-m", "squash");
    git("update-ref", "refs/heads/" + s.pr.base, s.pr.merge);
  });
  console.log(JSON.stringify({ merged: true, sha: s.pr.merge }));
} else if (cmd === "release create") {
  write("release", () => git("update-ref", "refs/tags/" + args[2], at("--target")));
} else if (cmd === "release view") {
  if (!sha("refs/tags/" + args[2])) fail("release not found");
  console.log(JSON.stringify({ tagName: args[2], isDraft: false, isPrerelease: false }));
} else fail("unexpected gh " + args.join(" "));
`,
    { mode: 0o755 },
  );
  path = process.env.PATH!;
  process.env.PATH = bin + ":" + path;
  Session.closeDelay = 0;
});
afterAll(() => {
  process.env.PATH = path;
});
async function goal(finish: "pr" | "merge" | "release", checks = ["true"]) {
  const state = dir();
  writeFileSync(
    join(state, "gh"),
    JSON.stringify({
      checks: [{ name: "unit", bucket: "pass", state: "SUCCESS" }],
    }),
  );
  const save = (change: Partial<Fake>) =>
    writeFileSync(
      join(state, "gh"),
      JSON.stringify({ ...load(state), ...change }),
    );
  const writes = () =>
    existsSync(join(state, "log"))
      ? readFileSync(join(state, "log"), "utf8").trim().split("\n")
      : [];
  const origin = (...args: string[]) => git(join(state, "origin"), ...args);
  git(state, "init", "-q", "--bare", "-b", "main", "origin");
  const root = join(state, "project");
  mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "molt@example.com");
  git(root, "config", "user.name", "molt");
  writeFileSync(join(root, "a.txt"), "a\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "init");
  git(root, "push", "-q", join(state, "origin"), "main");
  git(root, "remote", "add", "origin", URL);
  const agreed: Contract = {
    criteria: ["done"],
    checks,
    allow: [],
    finish,
    ...(finish === "release" ? { tag: "v1.0.0" } : {}),
  };
  const ws = await prepare(root, 1, "goal", finish);
  ws.approval = approval(ws, agreed);
  const m = new Memory(dir(), root);
  m.start("goal", agreed, ws);
  const s = new Session(
    m,
    () => {},
    () => {},
  );
  s.root = ws.path;
  s.suggest = false;
  let exit = () => {};
  s.pty = {
    write: () => {},
    kill: () => exit(),
    onExit: (f: () => void) => (exit = f),
  } as never;
  s.waiting = false;
  s.connect();
  const commit = (file: string) => {
    appendFileSync(join(ws.path, file), file + "\n");
    git(ws.path, "add", ".");
    git(ws.path, "commit", "-qm", "add " + file);
    return git(ws.path, "rev-parse", "HEAD");
  };
  const settled = async () => {
    for (let i = 0; i < 1500 && s.running; i++)
      await new Promise((r) => setTimeout(r, 10));
    expect(s.running).toBe(false);
  };
  const done = async () => {
    const answer = (await s.hook({ event: "Stop", last: "DONE: x" })) as {
      decision?: string;
    };
    if (!answer.decision) await settled();
    return answer;
  };
  const resume = async () => {
    s.resumePublication();
    await settled();
  };
  return {
    ...{ s, m, ws, root, commit, done, resume },
    ...{ save, writes, origin, pull: () => load(state).pr },
  };
}

test.concurrent(
  "a failed check writes nothing; the fixed commit is pushed, squashed and tagged",
  async () => {
    const g = await goal("release", ["test -f fixed.txt"]);
    g.commit("feature.txt");
    expect((await g.done()).decision).toBe("block");
    expect(g.writes()).toEqual([]);
    const head = g.commit("fixed.txt");
    await g.done();
    expect(g.s.status).toMatch(/^완료 · 릴리즈 · 정리 완료/);
    expect(g.writes()).toEqual([
      "push",
      "create",
      "merge",
      "release",
      "delete",
    ]);
    const merge = g.origin("rev-parse", "main");
    expect(merge).not.toBe(head);
    expect(g.origin("rev-parse", "v1.0.0^{commit}")).toBe(merge);
    expect(g.origin("rev-parse", merge + "^{tree}")).toBe(
      git(g.root, "rev-parse", "main^{tree}"),
    );
    expect(g.pull()?.head).toBe(head);
    expect(existsSync(g.ws.path)).toBe(false);
    expect(g.origin("branch", "--list", "molt/*")).toBe("");
  },
  30000,
);

test.concurrent(
  "failing CI leaves the pull request open and the worktree in place",
  async () => {
    const g = await goal("release");
    g.save({ checks: [{ name: "unit", bucket: "fail", state: "FAILURE" }] });
    g.commit("feature.txt");
    await g.done();
    expect(g.writes()).toEqual(["push", "create"]);
    expect(g.m.finished).toBe("");
    expect(existsSync(g.ws.path)).toBe(true);
  },
  30000,
);

test.concurrent.each(["create", "merge", "release"])(
  "a lost %s response is read back, never sent twice",
  async (lose) => {
    const g = await goal("release");
    g.save({ lose });
    g.commit("feature.txt");
    await g.done();
    expect(g.m.finished).toBe("");
    expect(existsSync(g.ws.path)).toBe(true);
    g.save({ lose: undefined });
    await g.resume();
    expect(g.s.status).toMatch(/^완료 · 릴리즈/);
    expect(g.writes()).toEqual([
      "push",
      "create",
      "merge",
      "release",
      "delete",
    ]);
  },
  30000,
);

test.concurrent.each(["create", "merge", "release"])(
  "a refused %s is retried from that step",
  async (refuse) => {
    const g = await goal("release");
    g.save({ refuse });
    g.commit("feature.txt");
    await g.done();
    expect(g.m.finished).toBe("");
    g.save({ refuse: undefined });
    await g.resume();
    expect(g.s.status).toMatch(/^완료 · 릴리즈/);
    expect(g.writes()).toEqual([
      "push",
      "create",
      "merge",
      "release",
      "delete",
    ]);
  },
  30000,
);

test.concurrent(
  "a second DONE during the wrap-up starts nothing new",
  async () => {
    const g = await goal("pr");
    g.commit("feature.txt");
    await Promise.all([g.done(), g.done()]);
    expect(g.writes()).toEqual(["push", "create"]);
    expect(g.origin("branch", "--list", "molt/*")).toContain("molt/1-goal");
  },
  30000,
);
