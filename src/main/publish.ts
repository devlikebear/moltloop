import { setTimeout as delay } from "node:timers/promises";
import { exec, repository, inspect, type Workspace } from "./finish";
import type { Finish, PublicationStep } from "../shared";

// The step is saved BEFORE a write. On recovery an uncertain write can
// only be reconciled by reading its result, never blindly sent twice.
export type Publication = {
  head: string;
  base: string;
  step: PublicationStep;
  number?: number;
  merge?: string;
  checks?: string[];
  // The lease of the next push: a SHA seen on the remote branch, or none.
  previous?: string;
  // The last SHA this goal's push was confirmed on the remote branch.
  pushed?: string;
};
// Polling intervals, replaced in tests.
export const timing = {
  poll: 30000,
  grace: 5 * 60 * 1000,
  limit: 30 * 60 * 1000,
};
// The record a new verification of head starts from.
export function reverified(
  prior: Publication | undefined,
  head: string,
  base: string,
): Publication {
  return {
    head,
    base,
    step: "verified",
    previous: prior?.pushed,
    pushed: prior?.pushed,
    number: prior?.number,
  };
}
// A stop at this step may be fixed by Claude and verified again.
export const repairable = (p: Publication) =>
  p.step === "verified" || p.step === "ci";
// What a finished wrap-up can be checked against later, on one line: only the
// facts that apply to its policy.
export function evidence(
  ws: Workspace,
  head: string,
  p?: Publication,
  tag?: string,
) {
  return [
    "마무리 증거",
    "검증 커밋 " + head,
    p?.number && ws.repo + " PR #" + p.number + " → " + ws.base,
    p?.checks?.length && "필수 검사 " + p.checks.join(", "),
    p?.merge && "병합 커밋 " + p.merge,
    p?.merge && tag && "릴리즈 " + tag,
  ]
    .filter(Boolean)
    .join(" · ");
}
// Remote work that is already finished, shown when a later step fails.
export function landed(p?: Publication, tag?: string) {
  if (!p) return [];
  const done = p.step === "done";
  return [
    p.merge
      ? "PR #" + p.number + " 병합 완료"
      : done
        ? "PR #" + p.number + " 열림"
        : "",
    p.merge && done && tag ? "릴리즈 " + tag + " 게시 완료" : "",
  ].filter(Boolean);
}
const oid = /^[0-9a-f]{40}$/;
function requireFact(value: unknown, why: string): asserts value {
  if (!value) throw Error(why);
}
async function remoteRef(ws: Workspace, ref: string) {
  const lines = await exec(
    "git",
    [
      "ls-remote",
      "origin",
      ref,
      ...(ref.startsWith("refs/tags/") ? [ref + "^{}"] : []),
    ],
    ws.root,
  );
  const refs = new Map(
    lines.split("\n").map((row) => {
      const [sha, name] = row.split("\t");
      return [name, sha];
    }),
  );
  return refs.get(ref + "^{}") || refs.get(ref) || "";
}
export async function remoteBase(ws: Workspace, head: string) {
  requireFact(
    ws.repo && (await repository(ws.root)) === ws.repo,
    "원격 저장소 변경",
  );
  const base = await remoteRef(ws, "refs/heads/" + ws.base);
  requireFact(
    oid.test(base) && base !== head,
    "원격 기준 커밋 또는 변경 확인 필요",
  );
  await exec("git", ["merge-base", "--is-ancestor", base, head], ws.root);
  return base;
}
export async function unusedTag(ws: Workspace, tag: string) {
  requireFact(
    !(await remoteRef(ws, "refs/tags/" + tag)),
    "이미 존재하는 태그입니다",
  );
}
type Check = { name: string; bucket: string; state: string };
// gh exits 1 with this message, not an empty list, while no check is
// reported yet (gh 2.103). Any other failure stays a failure.
const unreported = /^no (required )?checks reported on the '.*' branch$/m;
type Pull = {
  number: number;
  url: string;
  state: string;
  isCrossRepository: boolean;
  headRefName: string;
  headRefOid: string;
  baseRefName: string;
  baseRefOid: string;
  mergeCommit?: { oid: string };
  mergeStateStatus: string;
  reviewDecision: string;
  isDraft: boolean;
};
const fields =
  "number,url,state,isCrossRepository,headRefName,headRefOid,baseRefName,baseRefOid,mergeCommit,mergeStateStatus,reviewDecision,isDraft";
export async function publish(
  ws: Workspace,
  finish: Finish,
  tag: string | undefined,
  initial: Publication,
  save: (s: Publication) => void,
  signal: AbortSignal,
) {
  const s = { ...initial };
  const repo = ws.repo;
  requireFact(
    repo &&
      ["pr", "merge", "release"].includes(finish) &&
      oid.test(s.head) &&
      oid.test(s.base),
    "원격 승인 정보 없음",
  );
  const gh = (...args: string[]) =>
    exec("gh", [...args, "--repo", "github.com/" + repo], ws.root);
  const record = (step: Publication["step"]) => {
    signal.throwIfAborted();
    s.step = step;
    save({ ...s });
  };
  const guard = async () => {
    signal.throwIfAborted();
    const check = await inspect(ws, finish);
    requireFact(check.ok && check.head === s.head, "검증 후 작업 폴더 변경");
    requireFact((await repository(ws.root)) === repo, "원격 저장소 변경");
    signal.throwIfAborted();
  };
  const ref = "refs/heads/" + ws.branch;
  const url = "https://github.com/" + repo + "/pull/";
  const view = async () => {
    const pr: Pull = JSON.parse(
      await gh("pr", "view", String(s.number ?? ws.branch), "--json", fields),
    );
    requireFact(
      Number.isSafeInteger(pr.number) &&
        pr.number > 0 &&
        (!s.number || pr.number === s.number) &&
        pr.url.toLowerCase() === (url + pr.number).toLowerCase() &&
        pr.isCrossRepository === false &&
        pr.headRefName === ws.branch &&
        pr.baseRefName === ws.base &&
        pr.headRefOid === s.head,
      "PR 저장소·번호·브랜치·검증 SHA 불일치",
    );
    return pr;
  };
  await guard();
  // Resume: a write whose step was saved may or may not have reached the
  // remote. Redo it only where the remote shows it did not happen.
  if (s.step === "create" && !s.number) {
    const pulls: { number: number }[] = JSON.parse(
      await gh(
        "pr",
        "list",
        "--head",
        ws.branch,
        "--state",
        "all",
        "--json",
        "number",
      ),
    );
    if (!pulls.length) record("push");
    else {
      requireFact(pulls.length === 1, "PR 생성 결과 확인 필요");
      // view() still requires its repository, branches and the head H.
      s.number = pulls[0].number;
    }
  }
  if (s.step === "push") {
    const remote = await remoteRef(ws, ref);
    if (remote !== s.head) {
      requireFact(remote === (s.previous ?? ""), "푸시 결과 확인 필요");
      record("verified");
    }
  }
  if (s.step === "merge" && !s.merge) {
    // An open PR at H was not merged: from the CI check on, again.
    if ((await view()).state === "OPEN") record("ci");
  }
  if (s.step === "release") {
    requireFact(tag, "태그 없음");
    const tagged = await remoteRef(ws, "refs/tags/" + tag);
    const release = await gh("release", "view", tag, "--json", "tagName").then(
      () => true,
      (e: Error) => {
        if (/^release not found$/m.test(e.message)) return false;
        throw e;
      },
    );
    if (!tagged && !release) record("merge");
  }
  if (s.step === "verified") {
    requireFact(
      (await remoteBase(ws, s.head)) === s.base,
      "기준 브랜치 변경 · 재검증 필요",
    );
    if (finish === "release") {
      requireFact(tag, "태그 없음");
      await unusedTag(ws, tag);
    }
    requireFact(
      (await remoteRef(ws, ref)) === (s.previous ?? ""),
      "다른 원격 브랜치가 존재합니다",
    );
    await guard();
    record("push");
    await exec(
      "git",
      [
        "push",
        "--force-with-lease=" + ref + ":" + (s.previous ?? ""),
        "origin",
        s.head + ":" + ref,
      ],
      ws.root,
    );
  }
  if (s.step === "push") {
    requireFact((await remoteRef(ws, ref)) === s.head, "푸시 결과 확인 필요");
    if (s.pushed !== s.head) {
      s.pushed = s.head;
      record("push");
    }
    if (!s.number) {
      await guard();
      record("create");
      const created = await gh(
        "pr",
        "create",
        "--base",
        ws.base,
        "--head",
        ws.branch,
        "--fill",
      );
      requireFact(
        created.toLowerCase().startsWith(url.toLowerCase()) &&
          /^\d+$/.test(created.slice(url.length)),
        "PR 생성 결과 확인 필요",
      );
      s.number = Number(created.slice(url.length));
      record("create");
    }
  }
  if (s.step === "create" || s.step === "push" || s.step === "ci") {
    const started = Date.now();
    const deadline = started + timing.limit;
    const wait = async () => {
      requireFact(Date.now() < deadline, "CI 대기 시간 초과");
      await delay(timing.poll, undefined, { signal });
    };
    for (;;) {
      signal.throwIfAborted();
      const pr = await view();
      requireFact(pr.state === "OPEN", "외부 병합 또는 닫힌 PR 확인 필요");
      s.number = pr.number;
      if (finish === "pr") {
        record("done");
        return;
      }
      // Saved before the conditions, so a stop on one can be repaired.
      record("ci");
      requireFact(
        pr.baseRefOid === s.base &&
          pr.isDraft === false &&
          ["", "APPROVED"].includes(pr.reviewDecision),
        "PR 대상 변경 또는 리뷰 확인 필요",
      );
      const checks = (required: boolean): Promise<Check[]> =>
        gh(
          "pr",
          "checks",
          String(pr.number),
          ...(required ? ["--required"] : []),
          "--json",
          "name,bucket,state",
        ).then(JSON.parse, (e: Error) => {
          if (unreported.test(e.message)) return [];
          throw e;
        });
      const all = await checks(false);
      if (
        all.some((c) => c.bucket === "pending") ||
        pr.mergeStateStatus === "UNKNOWN"
      ) {
        await wait();
        continue;
      }
      const required = await checks(true);
      if (!required.length) {
        // Checks of a new PR may not be registered yet.
        requireFact(
          Date.now() - started < timing.grace,
          "필수 검사 미확인 · 사용자 확인 필요",
        );
        await wait();
        continue;
      }
      // Every required check passes. Others block only when they fail or
      // are cancelled; a skipped optional check does not.
      const names = new Set(required.map((c) => c.name));
      requireFact(
        [...all, ...required].every((c) =>
          c.bucket === "pass"
            ? c.state === "SUCCESS" || !names.has(c.name)
            : c.bucket === "skipping" && !names.has(c.name),
        ),
        "CI 실패 또는 필수 검사 미확인",
      );
      s.checks = required.map((c) => c.name);
      await guard();
      const latest = await view();
      requireFact(
        latest.state === "OPEN" &&
          latest.baseRefOid === s.base &&
          latest.mergeStateStatus === "CLEAN" &&
          latest.isDraft === false &&
          ["", "APPROVED"].includes(latest.reviewDecision),
        "PR 병합 조건 변경",
      );
      // baseRefOid is the base as of the pull request's last update, not now:
      // only the remote branch itself tells whether it has moved since.
      requireFact(
        (await remoteRef(ws, "refs/heads/" + ws.base)) === s.base,
        "기준 브랜치 변경 · 재검증 필요",
      );
      record("merge");
      // Conditional REST merge cannot silently enqueue an automatic merge.
      const result = JSON.parse(
        await exec(
          "gh",
          [
            "api",
            "--hostname",
            "github.com",
            "-X",
            "PUT",
            "repos/" + repo + "/pulls/" + pr.number + "/merge",
            "-f",
            "sha=" + s.head,
            "-f",
            "merge_method=squash",
          ],
          ws.root,
        ),
      );
      requireFact(
        result.merged === true && oid.test(result.sha),
        "병합 응답 확인 필요",
      );
      s.merge = result.sha;
      record("merge");
      break;
    }
  }
  if (s.step === "merge" || s.step === "release") {
    const pr = await view();
    const merge = pr.mergeCommit?.oid;
    requireFact(
      pr.state === "MERGED" &&
        merge &&
        oid.test(merge) &&
        (!s.merge || merge === s.merge),
      "병합 결과 확인 필요",
    );
    s.merge = merge;
    await exec("git", ["fetch", "origin", "refs/heads/" + ws.base], ws.root);
    await exec(
      "git",
      ["merge-base", "--is-ancestor", merge, "FETCH_HEAD"],
      ws.root,
    );
    if (finish === "release") {
      requireFact(tag, "태그 없음");
      if (s.step === "merge") {
        await guard();
        await unusedTag(ws, tag);
        record("release");
        await gh(
          "release",
          "create",
          tag,
          "--target",
          merge,
          "--generate-notes",
        );
      }
      const release = JSON.parse(
        await gh(
          "release",
          "view",
          tag,
          "--json",
          "tagName,isDraft,isPrerelease",
        ),
      );
      requireFact(
        release.tagName === tag &&
          release.isDraft === false &&
          release.isPrerelease === false &&
          (await remoteRef(ws, "refs/tags/" + tag)) === merge,
        "릴리즈 상태 또는 태그 커밋 불일치",
      );
    }
    record("done");
  }
  requireFact(s.step === "done", "알 수 없는 마무리 단계");
}
