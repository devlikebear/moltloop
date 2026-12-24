import { test, expect } from "vitest";
import { rules, type Workspace } from "../src/main/finish";

// Regression: the wrap-up permission rules for remote policies must not grant
// pushing, opening or merging a PR, or creating a release on their own.
const ws: Workspace = {
  root: "/tmp/molt-project",
  path: "/tmp/molt-project/.moltloop/worktrees/goal-1",
  branch: "moltloop/goal-1",
  base: "main",
  release: "v0.3.1",
};

const forbidden = [
  /^Bash\(git push\b/,
  /^Bash\(gh pr create\b/,
  /^Bash\(gh pr merge\b/,
  /^Bash\(gh release create\b/,
];

for (const finish of ["merge", "release"] as const) {
  test(`rules(ws, "${finish}") grants no git push, gh pr create/merge or gh release create`, () => {
    const granted = rules(ws, finish);
    const offending = granted.filter((rule) =>
      forbidden.some((pattern) => pattern.test(rule)),
    );
    expect(offending).toEqual([]);
  });
}
