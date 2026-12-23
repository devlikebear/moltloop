import { test, expect, vi } from "vitest";
import { publish, type Publication } from "../src/main/publish";
import { exec, repository, inspect } from "../src/main/finish";
vi.mock("../src/main/finish", async (original) => ({
  ...(await original<typeof import("../src/main/finish")>()),
  exec: vi.fn(),
  repository: vi.fn(),
  inspect: vi.fn(),
}));
const H = "1".repeat(40),
  B = "2".repeat(40),
  M = "3".repeat(40);
const ws = {
  root: "/p",
  path: "/p/ws",
  repo: "a/b",
  base: "main",
  branch: "molt/1",
};
function fixture() {
  const writes: string[] = [];
  const saved: Publication[] = [];
  let pushed = "",
    merged = false,
    tag = "",
    lost = false;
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
  const checks = [{ name: "unit", bucket: "pass", state: "SUCCESS" }];
  vi.mocked(repository).mockResolvedValue("a/b");
  vi.mocked(inspect).mockResolvedValue({
    ok: true,
    head: H,
    problems: [],
    facts: [],
  });
  vi.mocked(exec).mockImplementation(async (file, args) => {
    const cmd = [file, ...args].join(" ");
    if (cmd.startsWith("git ls-remote")) {
      const sha = cmd.includes("tags/")
        ? tag
        : cmd.includes("refs/heads/main")
          ? B
          : pushed;
      return sha ? sha + "\t" + args.at(-1) : "";
    }
    if (cmd.startsWith("git merge-base") || cmd.startsWith("git fetch"))
      return "";
    if (cmd.startsWith("git push")) {
      writes.push("push");
      expect(cmd).toContain(H + ":refs/heads/molt/1");
      pushed = H;
      return "";
    }
    if (cmd.startsWith("gh pr create")) {
      writes.push("pr");
      return pr.url;
    }
    if (cmd.startsWith("gh pr view"))
      return JSON.stringify({
        ...pr,
        state: merged ? "MERGED" : "OPEN",
        mergeCommit: merged ? { oid: M } : null,
      });
    if (cmd.startsWith("gh pr checks")) return JSON.stringify(checks);
    if (cmd.startsWith("gh api")) {
      expect(cmd).toContain("sha=" + H);
      writes.push("merge");
      merged = true;
      return JSON.stringify({ merged: true, sha: M });
    }
    if (cmd.startsWith("gh release create")) {
      writes.push("release");
      expect(cmd).toContain("--target " + M);
      tag = M;
      if (lost) throw Error("response lost");
      return "";
    }
    if (cmd.startsWith("gh release view"))
      return JSON.stringify({
        tagName: "v1",
        isDraft: false,
        isPrerelease: false,
      });
    throw Error(cmd);
  });
  const signal = new AbortController();
  return {
    writes,
    pr,
    checks,
    saved,
    signal,
    lose: () => (lost = true),
    run: (finish: "pr" | "merge" | "release" = "release") =>
      publish(
        ws,
        finish,
        "v1",
        saved.at(-1) ?? { head: H, base: B, step: "verified" },
        (s) => saved.push({ ...s }),
        signal.signal,
      ),
  };
}
test("verified commit through squash and explicit release, no duplicate after lost response", async () => {
  const f = fixture();
  f.lose();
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
