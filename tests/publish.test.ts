import { test, expect, vi, beforeEach } from "vitest";
import {
  publish,
  reverified,
  repairable,
  timing,
  type Publication,
} from "../src/main/publish";
import { exec, repository, inspect } from "../src/main/finish";
vi.mock("../src/main/finish", async (original) => ({
  ...(await original<typeof import("../src/main/finish")>()),
  exec: vi.fn(),
  repository: vi.fn(),
  inspect: vi.fn(),
}));
const H = "1".repeat(40),
  B = "2".repeat(40),
  M = "3".repeat(40),
  H2 = "4".repeat(40),
  X = "5".repeat(40);
const ws = {
  root: "/p",
  path: "/p/ws",
  repo: "a/b",
  base: "main",
  branch: "molt/1",
};
// Waiting is real but short: the loop's behaviour, not its pace, is tested.
beforeEach(() => {
  Object.assign(timing, { poll: 1, grace: 100, limit: 1000 });
});
type Check = { name: string; bucket: string; state: string };
function fixture() {
  const writes: string[] = [];
  const leases: string[] = [];
  const saved: Publication[] = [];
  const fail = new Set<string>();
  const lose = new Set<string>();
  const state = {
    head: H,
    pushed: "",
    // The remote base branch now; pr.baseRefOid only follows a new head.
    base: B,
    created: false,
    merged: false,
    tag: "",
    released: false,
    // gh reports no checks until this many queries have been made.
    late: 0,
    required: undefined as Check[] | undefined,
  };
  const pr = {
    number: 7,
    url: "https://github.com/a/b/pull/7",
    headRefOid: H,
    baseRefName: "main",
    baseRefOid: B,
    headRefName: "molt/1",
    isCrossRepository: false,
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    isDraft: false,
  };
  const checks: Check[] = [{ name: "unit", bucket: "pass", state: "SUCCESS" }];
  let queries = 0;
  const hooks = { onQuery: () => {} };
  vi.mocked(repository).mockResolvedValue("a/b");
  vi.mocked(inspect).mockImplementation(async () => ({
    ok: true,
    head: state.head,
    problems: [],
    facts: [],
  }));
  vi.mocked(exec).mockImplementation(async (file, args) => {
    const cmd = [file, ...args].join(" ");
    if (cmd.startsWith("git ls-remote")) {
      const sha = cmd.includes("tags/")
        ? state.tag
        : cmd.includes("refs/heads/main")
          ? state.base
          : state.pushed;
      return sha ? sha + "\t" + args.at(-1) : "";
    }
    if (cmd.startsWith("git merge-base") || cmd.startsWith("git fetch"))
      return "";
    if (cmd.startsWith("git push")) {
      writes.push("push");
      if (fail.has("push")) throw Error("network down");
      const lease = args.find((a) => a.startsWith("--force-with-lease="))!;
      const expected = lease.split(":").at(-1)!;
      leases.push(expected);
      // The server refuses a lease that does not match the branch.
      if (expected !== state.pushed) throw Error("stale info");
      const sha = args.at(-1)!.split(":")[0];
      expect(sha).toBe(state.head);
      state.pushed = sha;
      if (sha !== H) pr.headRefOid = sha; // a re-verified commit
      if (lose.has("push")) throw Error("response lost");
      return "";
    }
    if (cmd.startsWith("gh pr create")) {
      writes.push("pr");
      if (fail.has("pr")) throw Error("network down");
      state.created = true;
      if (lose.has("pr")) throw Error("response lost");
      return pr.url;
    }
    if (cmd.startsWith("gh pr list"))
      return JSON.stringify(state.created ? [{ number: 7 }] : []);
    if (cmd.startsWith("gh pr view")) {
      if (!state.created) throw Error("no pull requests found for branch");
      return JSON.stringify({
        ...pr,
        state: state.merged ? "MERGED" : "OPEN",
        mergeCommit: state.merged ? { oid: M } : null,
      });
    }
    if (cmd.startsWith("gh pr checks")) {
      if (fail.has("checks")) throw Error("HTTP 401: Bad credentials");
      hooks.onQuery();
      const required = cmd.includes("--required");
      const list =
        queries++ < state.late
          ? []
          : required
            ? (state.required ?? checks)
            : checks;
      if (!list.length)
        throw Error(
          "no " +
            (required ? "required " : "") +
            "checks reported on the 'molt/1' branch",
        );
      return JSON.stringify(list);
    }
    if (cmd.startsWith("gh api")) {
      expect(cmd).toContain("sha=" + H);
      writes.push("merge");
      if (fail.has("merge")) throw Error("network down");
      state.merged = true;
      if (lose.has("merge")) throw Error("response lost");
      return JSON.stringify({ merged: true, sha: M });
    }
    if (cmd.startsWith("gh release create")) {
      writes.push("release");
      expect(cmd).toContain("--target " + M);
      if (fail.has("release")) throw Error("network down");
      state.tag = M;
      state.released = true;
      if (lose.has("release")) throw Error("response lost");
      return "";
    }
    if (cmd.startsWith("gh release view")) {
      if (!state.released) throw Error("release not found");
      return JSON.stringify({
        tagName: "v1",
        isDraft: false,
        isPrerelease: false,
      });
    }
    throw Error(cmd);
  });
  const signal = new AbortController();
  return {
    hooks,
    writes,
    leases,
    pr,
    checks,
    saved,
    signal,
    state,
    fail,
    lose,
    run: (
      finish: "pr" | "merge" | "release" = "release",
      from: Publication = saved.at(-1) ?? {
        head: H,
        base: B,
        step: "verified",
      },
    ) =>
      publish(
        ws,
        finish,
        "v1",
        from,
        (s) => saved.push({ ...s }),
        signal.signal,
      ),
  };
}
test("verified commit through squash and explicit release, no duplicate after lost response", async () => {
  const f = fixture();
  f.lose.add("release");
  await expect(f.run()).rejects.toThrow("response lost");
  await f.run();
  expect(f.writes).toEqual(["push", "pr", "merge", "release"]);
  expect(f.saved.at(-1)).toMatchObject({ step: "done", merge: M, number: 7 });
});
test("pr stops before merge and checks", async () => {
  const f = fixture();
  f.checks.length = 0;
  await f.run("pr");
  expect(f.writes).toEqual(["push", "pr"]);
});
test.each([
  { baseRefName: "other" },
  { headRefOid: B },
  { isCrossRepository: true },
  { isDraft: true },
  { reviewDecision: "CHANGES_REQUESTED" },
  { mergeStateStatus: "BLOCKED" },
  { baseRefOid: M },
])("reject unrelated or blocked PR %o", async (change) => {
  const f = fixture();
  Object.assign(f.pr, change);
  await expect(f.run()).rejects.toThrow();
  expect(f.writes).toEqual(["push", "pr"]);
});
test.each(["fail", "cancel", "skipping", "missing"])(
  "CI %s prevents merge",
  async (bucket) => {
    const f = fixture();
    if (bucket === "missing") f.checks.length = 0;
    else f.checks[0].bucket = bucket;
    await expect(f.run()).rejects.toThrow();
    expect(f.writes).toEqual(["push", "pr"]);
  },
);
test("cancelled verification or changed checkout never pushes", async () => {
  const f = fixture();
  f.signal.abort();
  await expect(f.run()).rejects.toThrow();
  expect(f.writes).toEqual([]);
  const g = fixture();
  vi.mocked(inspect).mockResolvedValue({
    ok: true,
    head: M,
    problems: [],
    facts: [],
  });
  await expect(g.run()).rejects.toThrow();
  expect(g.writes).toEqual([]);
});

// 1. Checks registered a moment after the PR is opened.
test("checks not yet reported are waited for, then merged", async () => {
  const f = fixture();
  f.state.late = 3;
  await f.run();
  expect(f.writes).toEqual(["push", "pr", "merge", "release"]);
});
test("no required check after the registration grace stops before merging", async () => {
  const f = fixture();
  f.state.required = [];
  await expect(f.run()).rejects.toThrow("필수 검사 미확인");
  expect(f.writes).toEqual(["push", "pr"]);
});
test("no check at all after the registration grace stops before merging", async () => {
  const f = fixture();
  f.checks.length = 0;
  await expect(f.run()).rejects.toThrow("필수 검사 미확인");
  expect(f.writes).toEqual(["push", "pr"]);
});
test("another gh error is not read as no checks", async () => {
  const f = fixture();
  f.fail.add("checks");
  await expect(f.run()).rejects.toThrow("Bad credentials");
  expect(f.writes).toEqual(["push", "pr"]);
});

// 2. Only failures and cancellations of optional checks block a merge.
test("a skipped optional check does not block a merge", async () => {
  const f = fixture();
  f.state.required = [{ name: "unit", bucket: "pass", state: "SUCCESS" }];
  f.checks.push({ name: "deploy", bucket: "skipping", state: "SKIPPED" });
  await f.run("merge");
  expect(f.writes).toEqual(["push", "pr", "merge"]);
});
test.each(["fail", "cancel"])(
  "an optional check that ends in %s blocks a merge",
  async (bucket) => {
    const f = fixture();
    f.state.required = [{ name: "unit", bucket: "pass", state: "SUCCESS" }];
    f.checks.push({ name: "lint", bucket, state: "FAILURE" });
    await expect(f.run("merge")).rejects.toThrow();
    expect(f.writes).toEqual(["push", "pr"]);
  },
);
test("a skipped required check blocks a merge", async () => {
  const f = fixture();
  const skipped = { name: "unit", bucket: "skipping", state: "SKIPPED" };
  f.state.required = [skipped];
  f.checks[0] = skipped;
  await expect(f.run("merge")).rejects.toThrow();
  expect(f.writes).toEqual(["push", "pr"]);
});

// 3. Only a SHA confirmed on the remote branch is the lease of the next push.
test("re-verifying a commit that was never pushed creates the branch", async () => {
  const f = fixture();
  f.fail.add("push");
  await expect(f.run()).rejects.toThrow("network down");
  f.fail.delete("push");
  f.state.head = H2;
  await expect(
    f.run("pr", reverified(f.saved.at(-1), H2, B)),
  ).resolves.toBeUndefined();
  expect(f.leases).toEqual([""]);
  expect(f.state.pushed).toBe(H2);
});
test("re-verifying after a confirmed push leases the pushed SHA", async () => {
  const f = fixture();
  await f.run("pr");
  f.state.head = H2;
  await f.run("pr", reverified(f.saved.at(-1), H2, B));
  expect(f.leases).toEqual(["", H]);
  expect(f.writes).toEqual(["push", "pr", "push"]);
  expect(f.saved.at(-1)).toMatchObject({ head: H2, pushed: H2, number: 7 });
});

// 4. Resume: redo a write the remote shows did not happen, never one it did.
test.each(["push", "pr", "merge", "release"])(
  "a %s that did not reach the remote is sent again once",
  async (step) => {
    const f = fixture();
    f.fail.add(step);
    await expect(f.run()).rejects.toThrow("network down");
    f.fail.delete(step);
    await f.run();
    const all = ["push", "pr", "merge", "release"];
    const at = all.indexOf(step);
    expect(f.writes).toEqual([...all.slice(0, at + 1), ...all.slice(at)]);
    expect(f.saved.at(-1)).toMatchObject({ step: "done", merge: M });
  },
);
test.each(["push", "pr", "merge", "release"])(
  "a %s whose response was lost is not sent again",
  async (step) => {
    const f = fixture();
    f.lose.add(step);
    await expect(f.run()).rejects.toThrow("response lost");
    await f.run();
    expect(f.writes).toEqual(["push", "pr", "merge", "release"]);
    expect(f.saved.at(-1)).toMatchObject({ step: "done", merge: M });
  },
);
test("a branch at another SHA stops the resumed push", async () => {
  const f = fixture();
  f.fail.add("push");
  await expect(f.run()).rejects.toThrow();
  f.fail.delete("push");
  f.state.pushed = X;
  await expect(f.run()).rejects.toThrow();
  expect(f.writes).toEqual(["push"]);
});
test("a tag at another SHA stops the resumed release", async () => {
  const f = fixture();
  f.fail.add("release");
  await expect(f.run()).rejects.toThrow();
  f.fail.delete("release");
  f.state.tag = X;
  await expect(f.run()).rejects.toThrow();
  expect(f.writes).toEqual(["push", "pr", "merge", "release"]);
});

// 5. A moved base stops verified or ci; both offer a fix and re-verification.
test("verified and ci stops can be repaired", () => {
  const at = (step: Publication["step"]) =>
    repairable({ head: H, base: B, step });
  expect(at("verified")).toBe(true);
  expect(at("ci")).toBe(true);
  for (const step of ["push", "create", "merge", "release", "done"] as const)
    expect(at(step)).toBe(false);
});
test("an unsent push resumed after the base moved stops where it can be repaired", async () => {
  const f = fixture();
  f.fail.add("push");
  await expect(f.run()).rejects.toThrow();
  f.fail.delete("push");
  await expect(f.run("pr", { ...f.saved.at(-1)!, base: X })).rejects.toThrow(
    "기준 브랜치 변경",
  );
  expect(repairable(f.saved.at(-1)!)).toBe(true);
  expect(f.writes).toEqual(["push"]);
});
test("a base moved after the pull request opened stops at ci though gh still reports the old one", async () => {
  const f = fixture();
  f.state.late = 1;
  f.hooks.onQuery = () => {
    f.state.base = X;
  };
  await expect(f.run()).rejects.toThrow("기준 브랜치 변경");
  expect(f.writes).toEqual(["push", "pr"]);
  expect(repairable(f.saved.at(-1)!)).toBe(true);
});
test("a base moved just before the pull request opened stops where it can be repaired", async () => {
  const f = fixture();
  f.pr.baseRefOid = X;
  await expect(f.run()).rejects.toThrow("PR 대상 변경");
  expect(f.writes).toEqual(["push", "pr"]);
  expect(repairable(f.saved.at(-1)!)).toBe(true);
});
