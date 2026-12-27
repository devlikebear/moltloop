// Which version of this app a finished goal on its own source leaves behind,
// and how that version relates to the one in use.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { exec } from "./finish";
import { readJSONSafe, writeJSON } from "./fs";
import { historyFile, parseHistory } from "./memory";
import { MAX_SLOT } from "./dashboard";
import type { Publication } from "./publish";
import type { Workspace } from "./finish";
import type { Finish } from "../shared";
// A new version comes from a commit Moltloop verified, or, without one, from
// the source folder as it is now.
export type Origin = {
  finish: Finish;
  commit?: string;
  pr?: number;
  repo?: string;
};
// How a session's response ended. done: the goal is finished; otherwise it
// stopped for the person.
export type Result = Origin & { done: boolean };
// auto: applied without a button once every lane is safe.
export type Candidate = Origin & { auto: boolean };
export type Applied = Origin & {
  build: string;
  // The source folder's content when this version was applied. While it stays
  // the same, the folder has nothing newer to offer.
  source?: string;
  // What the version before had and this one lacks, for the person.
  missing?: string;
};
// A packaged app that waits for the person to install it.
export type Install = Origin & {
  build: string;
  // The version in use when it was packaged: under another one it is stale.
  from: string;
  dir: string;
  app: string;
  missing?: string;
};
// Kept across restarts.
export type Own = {
  applied?: Applied;
  // The latest finished goal whose result is not in use yet.
  pending?: Origin;
  // The folder content checked last.
  attempt?: string;
  install?: Install;
  // Automatic checks, unless turned off.
  auto?: boolean;
};
const file = (store: string) => join(store, "self.json");
export function readOwn(store: string): Own {
  const saved = readJSONSafe<Own | null>(file(store), null);
  return saved && typeof saved === "object" && !Array.isArray(saved)
    ? saved
    : {};
}
export const writeOwn = (store: string, own: Own) =>
  writeJSON(file(store), own);
// The candidate a response leaves, if any. Only work on this app's own source
// counts, and only while automatic checks are on.
export function choose(at: {
  result: Result;
  // The project folder of the goal, and this app's own source folder.
  root: string;
  origin?: string;
  autoCheck: boolean;
  // Running as someone else's check (MOLT_CHECK).
  checking: boolean;
  // The build in use, and where it came from.
  active: string;
  applied?: Applied;
  attempt?: string;
  source: () => string;
}): Candidate | undefined {
  const { result, applied } = at;
  if (!at.autoCheck || at.checking || !at.origin || at.root !== at.origin)
    return undefined;
  const { done, ...origin } = result;
  if (done && origin.commit) return { ...origin, auto: true };
  const source = at.source();
  // A version from a commit that is not merged differs from the folder: that
  // alone is no reason to go back to the folder's older content.
  if (source === at.active || source === at.attempt) return undefined;
  if (applied?.build === at.active && applied.source === source)
    return undefined;
  return { finish: "off", auto: done };
}
export const title = (o: Origin) =>
  o.commit
    ? (o.pr ? "PR #" + o.pr + " " : "") + "커밋 " + o.commit.slice(0, 7)
    : "소스 폴더";
const git = (root: string, ...args: string[]) => exec("git", args, root);
// Whether version b has everything commit a brought: by ancestry, or because
// merging a into b would change nothing (a was squash-merged). Writes no ref
// and touches no checkout.
export async function contains(root: string, a: string, b: string) {
  try {
    await git(root, "merge-base", "--is-ancestor", a, b);
    return true;
  } catch {}
  try {
    const merged = await git(root, "merge-tree", "--write-tree", b, a);
    return merged === (await git(root, "rev-parse", b + "^{tree}"));
  } catch {
    return false;
  }
}
// The commit the source folder stands for, unless it has uncommitted changes.
export async function clean(root: string) {
  try {
    if (await git(root, "status", "--porcelain")) return undefined;
    return await git(root, "rev-parse", "HEAD");
  } catch {
    return undefined;
  }
}
// The result of the goal with a wrap-up policy that finished last on this
// source, from its histories, so that goals finished under earlier versions
// count too.
export function latest(store: string, root: string): Origin | undefined {
  let time = "";
  let found: Origin | undefined;
  for (let slot = 0; slot < MAX_SLOT; slot++) {
    const path = historyFile(store, root, slot);
    if (!existsSync(path)) continue;
    const { rows } = parseHistory(readFileSync(path, "utf8"));
    const tasks = new Set(
      rows.filter((r) => r.kind === "workspace").map((r) => r.task),
    );
    const end = rows.findLast(
      (r) => r.kind === "finished" && tasks.has(r.task),
    );
    if (!end || end.time <= time) continue;
    time = end.time;
    const text = (kind: string) =>
      rows.findLast((r) => r.task === end.task && r.kind === kind)?.text;
    found = { finish: "local" };
    try {
      const { state }: { state: Publication } = JSON.parse(
        text("publication")!,
      );
      const { repo }: Workspace = JSON.parse(text("workspace")!);
      found = {
        finish: "pr",
        commit: state.merge ?? state.head,
        pr: state.number,
        repo,
      };
    } catch {}
  }
  return found;
}
export type Pull = { state: string; merge?: string };
// The pull request of a result as GitHub has it now, or undefined when it
// cannot be told.
export async function pull(
  root: string,
  { pr, repo }: Partial<Origin> = {},
): Promise<Pull | undefined> {
  if (!pr || !repo) return undefined;
  try {
    const found = JSON.parse(
      await exec(
        "gh",
        [
          "pr",
          "view",
          String(pr),
          "--json",
          "state,mergeCommit",
          "--repo",
          "github.com/" + repo,
        ],
        root,
        10000,
      ),
    );
    if (typeof found.state !== "string") return undefined;
    return { state: found.state, merge: found.mergeCommit?.oid };
  } catch {
    return undefined;
  }
}
// What the version in use has and the candidate lacks, in words; "" when
// nothing is lost.
export async function missing(root: string, applied: Applied, next: Origin) {
  // A folder without git has no commits to compare.
  const target =
    next.commit ??
    (await git(root, "rev-parse", "HEAD").catch(() => undefined));
  if (!target) return applied.commit ? title(applied) + "의 변경" : "";
  // A version from the folder may have held uncommitted changes. They are in
  // a commit only once the folder is clean again.
  const had = applied.commit ?? (await clean(root));
  if (had) {
    if (await contains(root, had, target)) return "";
    const merge = (await pull(root, applied))?.merge;
    if (merge && (await contains(root, merge, target))) return "";
  } else if (!next.commit) return "";
  return applied.commit
    ? title(applied) + "의 변경"
    : "소스 폴더에서 적용한 변경";
}
// Why there is nothing to switch to, with the latest result's pull request
// while it is not merged.
export function nothing(latest?: Origin, state?: Pull) {
  const text = "새로 바뀐 것이 없습니다 · 이미 같은 버전입니다";
  if (!latest?.pr || (state && state.state !== "OPEN")) return text;
  const name = "최근 자가개선 결과는 PR #" + latest.pr;
  return (
    text +
    "\n" +
    (state
      ? name + "에 있고 아직 병합되지 않았습니다"
      : name + "에 있습니다. 병합됐는지는 GitHub에서 확인하지 못했습니다")
  );
}
// Whether the installed packages are those of the candidate's lock file. npm
// leaves out optional packages made for other systems.
export function synced(dir: string, modules: string) {
  type Lock = {
    packages?: Record<string, { version?: string; optional?: boolean }>;
  };
  const want = readJSONSafe<Lock>(join(dir, "package-lock.json"), {}).packages;
  if (!want) return existsSync(modules);
  const have = readJSONSafe<Lock>(
    join(modules, ".package-lock.json"),
    {},
  ).packages;
  return (
    !!have &&
    Object.entries(want).every(
      ([path, p]) =>
        !path || (have[path] ? have[path].version === p.version : !!p.optional),
    )
  );
}
