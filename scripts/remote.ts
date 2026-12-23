// Stand-ins for GitHub, for tests and smoke: a git that reaches a bare
// repository through the GitHub address the app checks, and a gh that keeps its
// state beside it and logs every write in order.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
export const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
export const URL = "https://github.com/a/b.git";
// Writes both commands into bin, which goes first on PATH.
export function standIns(bin: string) {
  // Each scenario lives in its own folder: <state>/project beside <state>/origin,
  // so the stand-ins find their state from the working directory.
  // git reaches the bare repository through the GitHub address the app checks.
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh
FAKE="\${PWD%%/project*}"
case " $* " in *" remote get-url "*) exec ${real} "$@";; esac
case "$1" in push)
  if echo "$*" | grep -q ' :refs'; then
    if [ -f "$FAKE/keep" ]; then echo "remote says no" >&2; exit 1; fi
    echo delete >> "$FAKE/log"
  else
    echo push >> "$FAKE/log"
    # GitHub refreshes a pull request's baseRefOid when its head changes, not
    # when the base branch moves.
    ${real} -C "$FAKE/origin" rev-parse refs/heads/main > "$FAKE/base"
  fi;;
esac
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
  headRefName: s.pr.branch, headRefOid: s.pr.head, baseRefName: s.pr.base, baseRefOid: readFileSync(dir + "/base", "utf8").trim(),
  mergeCommit: s.pr.merge ? { oid: s.pr.merge } : null, mergeStateStatus: "CLEAN", reviewDecision: "",
});
// An open pull request follows its branch.
if (s.pr && !s.pr.merge) s.pr.head = sha("refs/heads/" + s.pr.branch) || s.pr.head;
if (cmd === "auth status") process.exit(0);
else if (cmd === "pr create") {
  if (s.pr) fail("a pull request already exists");
  writeFileSync(dir + "/base", sha("refs/heads/" + at("--base")));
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
    const old = sha("refs/heads/" + s.pr.base);
    s.pr.merge = git("-c", "user.name=gh", "-c", "user.email=gh@example.com", "commit-tree", s.pr.head + "^{tree}", "-p", old, "-m", "squash");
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
}
