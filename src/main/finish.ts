import { execFile } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { isRemoteFinish, type Finish } from "../shared";
// Goal wrap-up. A goal started with a finish policy works on its own branch in
// a git worktree under <project>/.moltloop/worktrees, never in the project's
// own checkout. After Claude writes DONE and the agreed checks pass, Moltloop
// inspects the repository (committed, pushed, PR state, release) and only then
// cleans up the worktree and branches and marks the goal finished.
export type Workspace = {
  // The project folder (repository top level) the goal was started from.
  root: string;
  // The goal's worktree, where Claude runs and the checks run.
  path: string;
  branch: string;
  // The project's branch when the goal started: PR target and merge base.
  base: string;
  // The latest GitHub release tag when the goal started, for "release".
  release: string;
};
export const DIR = ".moltloop/worktrees";
const LABEL: Record<Finish, string> = {
  off: "",
  local: "로컬 병합",
  pr: "PR 열림",
  merge: "PR 병합",
  release: "릴리즈",
};
export const label = (finish: Finish) => LABEL[finish];
// Policies that push, open, merge or release on the remote: they change
// something outside this computer and need the person's explicit consent.
export const external = (finish: Finish | undefined) => isRemoteFinish(finish);
const merged = (finish: Finish) => finish === "merge" || finish === "release";
export function exec(
  file: string,
  args: string[],
  cwd: string,
  timeout = 120000,
): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(
      file,
      args,
      // No prompts: a missing credential fails instead of waiting forever.
      {
        cwd,
        timeout,
        maxBuffer: 4 << 20,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GH_PROMPT_DISABLED: "1",
        },
      },
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout.trim());
        // A missing command keeps code ENOENT, so callers can tell it from a
        // command that ran and failed.
        if ((err as NodeJS.ErrnoException).code === "ENOENT")
          return reject(
            Object.assign(Error(file + " 명령을 찾을 수 없습니다"), {
              code: "ENOENT",
            }),
          );
        reject(Error((stderr || stdout || String(err)).trim().slice(-800)));
      },
    ),
  );
}
const git = (cwd: string, ...args: string[]) => exec("git", args, cwd);
const gh = (cwd: string, ...args: string[]) => exec("gh", args, cwd);
const attempt = <T>(p: Promise<T>) =>
  p.then(
    (v) => v,
    () => undefined,
  );
// Whether a git command that answers only by its exit code succeeded.
const holds = (p: Promise<unknown>) =>
  p.then(
    () => true,
    () => false,
  );
async function latestRelease(cwd: string) {
  return (
    (await attempt(
      gh(cwd, "release", "view", "--json", "tagName", "-q", ".tagName"),
    )) ?? ""
  );
}
function slug(goal: string) {
  return goal
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .slice(0, 5)
    .join("-")
    .slice(0, 40)
    .replace(/-+$/, "");
}
// Checks the project before a goal with a finish policy starts and creates
// its worktree. Throws, creating nothing, when the policy cannot work here.
export async function prepare(
  root: string,
  task: number,
  goal: string,
  finish: Finish,
): Promise<Workspace> {
  const top = await attempt(git(root, "rev-parse", "--show-toplevel"));
  if (!top) throw Error("마무리 정책은 git 저장소에서만 쓸 수 있습니다");
  if (realpathSync(top) !== realpathSync(root))
    throw Error("마무리 정책은 저장소 최상위 폴더에서 시작하세요 · " + top);
  if (!(await attempt(git(root, "rev-parse", "--verify", "HEAD"))))
    throw Error(
      "커밋이 하나도 없는 저장소입니다. 첫 커밋을 만든 뒤 시작하세요",
    );
  const base = await attempt(git(root, "symbolic-ref", "--short", "HEAD"));
  if (!base)
    throw Error(
      "프로젝트 폴더가 브랜치가 아닌 커밋에 있습니다. 브랜치로 전환하세요",
    );
  let release = "";
  if (external(finish)) {
    if (!(await attempt(git(root, "remote", "get-url", "origin"))))
      throw Error("origin 원격 저장소가 없습니다");
    try {
      await gh(root, "auth", "status");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT")
        throw Error(
          "GitHub CLI(gh)를 찾을 수 없습니다 · 설치되어 있지 않거나 PATH에 없습니다. 설치한 뒤 다시 시도하세요",
        );
      // gh's reason, without the (masked) token line it may print.
      const why = (e as Error).message
        .split("\n")
        .filter((line) => !/^\s*-?\s*Token:/i.test(line))
        .join("\n")
        .trim()
        .slice(0, 200);
      throw Error("GitHub CLI(gh) 로그인을 확인하세요 · " + why);
    }
    if (finish === "release") release = await latestRelease(root);
  }
  const name = slug(goal);
  let branch = "molt/" + task + (name ? "-" + name : "");
  let path = join(root, DIR, String(task));
  for (let n = 2; ; n++) {
    const taken =
      existsSync(path) ||
      !!(await attempt(
        git(root, "rev-parse", "--verify", "refs/heads/" + branch),
      ));
    if (!taken) break;
    branch = "molt/" + task + (name ? "-" + name : "") + "-" + n;
    path = join(root, DIR, task + "-" + n);
  }
  // Keep the worktrees out of the project's own status without touching
  // its tracked .gitignore.
  const common = await git(root, "rev-parse", "--git-common-dir");
  const exclude = join(
    isAbsolute(common) ? common : join(root, common),
    "info",
    "exclude",
  );
  const text = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
  if (!text.split("\n").includes("/.moltloop/")) {
    mkdirSync(dirname(exclude), { recursive: true });
    appendFileSync(
      exclude,
      (text && !text.endsWith("\n") ? "\n" : "") + "/.moltloop/\n",
    );
  }
  mkdirSync(dirname(path), { recursive: true });
  await git(root, "worktree", "add", "-b", branch, path, base);
  return { root, path: realpathSync(path), branch, base, release };
}
// Permission rules the approved policy implies, so the wrap-up steps are not
// stopped by a permission prompt. Each names the goal's own branch where it can.
export function rules(ws: Workspace, finish: Finish) {
  if (finish === "off") return [];
  const list = [
    "Bash(git add:*)",
    "Bash(git commit:*)",
    "Bash(git rebase " + ws.base + ")",
  ];
  if (external(finish))
    list.push(
      "Bash(git push -u origin " + ws.branch + ")",
      "Bash(git push origin " + ws.branch + ")",
      "Bash(git push --force-with-lease origin " + ws.branch + ")",
      "Bash(gh pr create:*)",
      "Bash(gh pr view:*)",
      "Bash(gh pr checks:*)",
    );
  if (merged(finish)) list.push("Bash(gh pr merge:*)");
  if (finish === "release")
    list.push("Bash(gh release create:*)", "Bash(gh release view:*)");
  return list;
}
// What Claude is told about the policy, with the goal's branch names.
export function terms(ws: Workspace, finish: Finish) {
  if (finish === "off") return "";
  const steps = [
    "Commit every change on branch " +
      ws.branch +
      " with clear messages (git add, git commit). Leave no uncommitted or untracked files; add build output to .gitignore instead of committing it.",
  ];
  if (finish === "local")
    steps.push(
      "Keep the branch a fast-forward of " +
        ws.base +
        ": if " +
        ws.base +
        " moved, rebase onto it. Moltloop merges it into " +
        ws.base +
        " itself.",
    );
  if (external(finish))
    steps.push(
      "Push the branch (git push -u origin " +
        ws.branch +
        ") and open a pull request into " +
        ws.base +
        " with gh pr create --base " +
        ws.base +
        ", with a title and a description of what changed and why.",
    );
  if (merged(finish))
    steps.push(
      "When the pull request's checks pass, merge it (gh pr merge --squash, or the repository's usual method). Do not pass --delete-branch.",
    );
  if (finish === "release")
    steps.push(
      "After the merge, publish a new GitHub release with gh release create (next version tag, notes on the changes).",
    );
  return (
    "Wrap-up policy approved by the person: " +
    label(finish) +
    ". You work in a git worktree on branch " +
    ws.branch +
    " (from " +
    ws.base +
    "). Do not switch branches and do not touch the main checkout at " +
    ws.root +
    ". Before DONE:\n" +
    steps.map((s) => "- " + s).join("\n") +
    "\nAfter DONE, Moltloop checks this in the repository and accepts DONE only when it holds. Moltloop then removes the worktree and the branches itself; do not remove them."
  );
}
export type Report = { ok: boolean; problems: string[]; facts: string[] };
// The repository state the policy requires, checked after DONE.
export async function inspect(ws: Workspace, finish: Finish): Promise<Report> {
  const problems: string[] = [];
  const facts: string[] = [];
  const cwd = ws.path;
  if (!existsSync(cwd))
    return {
      ok: false,
      problems: ["The worktree " + cwd + " is missing."],
      facts,
    };
  const branch = await attempt(git(cwd, "symbolic-ref", "--short", "HEAD"));
  if (branch !== ws.branch)
    problems.push(
      "The worktree is on " +
        (branch || "a detached HEAD") +
        ", not on " +
        ws.branch +
        ". Switch back with git switch " +
        ws.branch +
        ".",
    );
  const dirty = await git(cwd, "status", "--porcelain");
  if (dirty)
    problems.push(
      "Uncommitted or untracked files remain. Commit them (or ignore build output in .gitignore):\n" +
        dirty.split("\n").slice(0, 20).join("\n"),
    );
  const head = await git(cwd, "rev-parse", "HEAD");
  const ahead = Number(
    await git(cwd, "rev-list", "--count", ws.base + ".." + ws.branch),
  );
  facts.push("커밋 " + ahead + "개");
  if (problems.length) return { ok: false, problems, facts };
  if (finish === "local") {
    if (
      !(await holds(
        git(cwd, "merge-base", "--is-ancestor", ws.base, ws.branch),
      ))
    )
      problems.push(
        ws.base +
          " has moved. Rebase " +
          ws.branch +
          " onto it (git rebase " +
          ws.base +
          ") so it can be fast-forwarded.",
      );
    return { ok: !problems.length, problems, facts };
  }
  // Nothing to publish: the goal needed no change to the code.
  if (!ahead) {
    facts.push("변경 없음");
    return { ok: true, problems, facts };
  }
  const pr = await attempt(
    gh(
      cwd,
      "pr",
      "view",
      ws.branch,
      "--json",
      "state,url,headRefOid,baseRefName",
    ),
  );
  let state = "";
  if (!pr) {
    const remote = await attempt(
      git(cwd, "ls-remote", "--heads", "origin", ws.branch),
    );
    problems.push(
      remote?.split(/\s/)[0] === head
        ? "No pull request exists for " +
            ws.branch +
            ". Open one with gh pr create --base " +
            ws.base +
            "."
        : "Push " +
            ws.branch +
            " (git push -u origin " +
            ws.branch +
            ") and open a pull request into " +
            ws.base +
            ".",
    );
  } else {
    const info = JSON.parse(pr) as {
      state: string;
      url: string;
      headRefOid: string;
    };
    state = info.state;
    facts.push(info.url + " " + state);
    if (state === "CLOSED")
      problems.push(
        "The pull request " +
          info.url +
          " was closed without merging. Reopen it or open a new one.",
      );
    else if (info.headRefOid !== head)
      problems.push(
        "The pull request does not have your latest commit " +
          head.slice(0, 7) +
          ". Push " +
          ws.branch +
          ".",
      );
    else if (merged(finish) && state !== "MERGED")
      problems.push(
        "The pull request " +
          info.url +
          " is " +
          state +
          ", not merged. Wait for its checks (gh pr checks --watch), fix failures, then merge it with gh pr merge.",
      );
  }
  if (!problems.length && finish === "release") {
    const tag = await latestRelease(cwd);
    if (!tag || tag === ws.release)
      problems.push(
        "No new GitHub release since the goal started" +
          (ws.release ? " (latest is still " + ws.release + ")" : "") +
          ". Publish one with gh release create.",
      );
    else facts.push("릴리즈 " + tag);
  }
  return { ok: !problems.length, problems, facts };
}
// Sent back to Claude through the Stop hook when the wrap-up is incomplete.
export function feedback(report: Report, finish: Finish) {
  return [
    "Your DONE was not accepted yet. The wrap-up policy (" +
      label(finish) +
      ") is not complete:",
    ...report.problems.map((p) => "- " + p),
    "Do these steps, then end again with DONE: and evidence. If one cannot be done without the person (credentials, a failing check you cannot fix, a review), end with BLOCKED: and the reason.",
  ].join("\n");
}
// After a passed inspection, with Claude's session ended: integrate and remove
// the goal's worktree and branches. Returns notes about best-effort steps.
// Throws when something the policy requires could not be cleaned up.
export async function tidy(ws: Workspace, finish: Finish): Promise<string[]> {
  const notes: string[] = [];
  const root = ws.root;
  const local = !!(await attempt(
    git(root, "rev-parse", "--verify", "refs/heads/" + ws.branch),
  ));
  const current = await attempt(git(root, "symbolic-ref", "--short", "HEAD"));
  if (finish === "local" && local) {
    // The work lives only on this branch: bring it into the base first.
    if (current === ws.base) await git(root, "merge", "--ff-only", ws.branch);
    else await git(root, "fetch", ".", ws.branch + ":" + ws.base);
  }
  if (merged(finish)) {
    const remote = await attempt(
      git(root, "ls-remote", "--exit-code", "--heads", "origin", ws.branch),
    );
    if (remote) await git(root, "push", "origin", "--delete", ws.branch);
  }
  if (existsSync(ws.path)) await git(root, "worktree", "remove", ws.path);
  await git(root, "worktree", "prune");
  // pr keeps the branch on the remote for its pull request; the local copy
  // is pushed, so it can go too.
  if (local) await git(root, "branch", "-D", ws.branch);
  if (external(finish)) {
    // Best effort: bring the project's checkout up to date with the remote.
    const step =
      current === ws.base
        ? attempt(
            git(root, "fetch", "origin", ws.base).then(() =>
              git(root, "merge", "--ff-only", "origin/" + ws.base),
            ),
          )
        : attempt(git(root, "fetch", "origin", ws.base + ":" + ws.base));
    if ((await step) === undefined)
      notes.push(ws.base + " 갱신 안 됨 · 프로젝트 폴더에서 git pull 필요");
  }
  return notes;
}
