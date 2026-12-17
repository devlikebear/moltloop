// slot 0 keeps the key of a folder's first lane as it always was.
export function scopeKey(root: string, task: number, slot = 0) {
  return JSON.stringify(slot ? [root, task, slot] : [root, task]);
}
export function assertScope(actual: string | undefined, expected: string) {
  if (actual !== expected) throw Error("다른 프로젝트 또는 작업의 입력입니다");
}
export function matchBuild(
  main: string,
  preload: string | undefined,
  renderer: string,
) {
  return !!main && main === preload && main === renderer;
}
export function canSwitch(s: {
  waiting: boolean;
  running: boolean;
  sending: boolean;
}) {
  return !s.waiting && !s.running && !s.sending;
}
export type Turn = { role: "user" | "ai"; text: string; ready?: boolean };
// Agreed before a goal starts. criteria: observable outcomes Claude must show.
// checks: shell commands Moltloop itself runs in the project folder after
// Claude writes DONE; DONE counts only when every command exits 0.
// allow: Claude Code permission rules the person approves up front, such as
// Bash(npm i -D electron-builder), so the run is not stopped by a permission
// prompt or an auto mode denial for work it is expected to do.
// finish: the wrap-up policy, how far Moltloop takes the result in git before
// the goal counts as finished. Absent means off: the goal ends at DONE and the
// checks, as before. local commits on the goal's branch and merges it into the
// project's branch; pr pushes and opens a pull request; merge also merges it;
// release also publishes a release. pr and above change the remote, so they
// start only with the person's explicit consent to that policy.
export const FINISH = ["off", "local", "pr", "merge", "release"] as const;
export type Finish = (typeof FINISH)[number];
export type Contract = {
  criteria: string[];
  checks: string[];
  allow: string[];
  finish?: Exclude<Finish, "off">;
};
export const finishOf = (raw: unknown): Finish =>
  FINISH.includes(raw as Finish) ? (raw as Finish) : "off";
const lines = (raw: unknown) =>
  (Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split("\n") : [])
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
// Tools whose rule without a concrete command would allow any command.
const SHELLS = new Set(["Bash", "PowerShell", "Monitor"]);
// Why a permission rule cannot be pre-approved, or "" when it can.
export function refuse(rule: string) {
  const m = rule.match(/^([A-Za-z][\w-]*)(?:\((.+)\))?$/);
  if (!m || rule.length > 300 || /[\x00-\x1f\x7f]/.test(rule))
    return "허용 명령 형식은 Bash(npm i -D 패키지)처럼 적으세요: " + rule.slice(0, 60);
  if (SHELLS.has(m[1]) && !/[^\s*:]/.test(m[2] ?? ""))
    return "모든 명령을 여는 허용은 쓸 수 없습니다. 범위를 좁혀 주세요: " + rule;
  return "";
}
export function contract(raw: unknown): Contract {
  const value = (raw ?? {}) as {
    criteria?: unknown;
    checks?: unknown;
    allow?: unknown;
    finish?: unknown;
  };
  const finish = finishOf(value.finish);
  const criteria = lines(value.criteria).map((x) => x.slice(0, 500));
  const checks = lines(value.checks);
  const allow = [...new Set(lines(value.allow))];
  if (criteria.length > 20) throw Error("완료 조건은 20개까지 적을 수 있습니다");
  if (checks.length > 10) throw Error("검증 명령은 10개까지 적을 수 있습니다");
  if (allow.length > 20) throw Error("허용 명령은 20개까지 적을 수 있습니다");
  for (const c of checks)
    if (c.length > 500 || /[\x00-\x1f\x7f]/.test(c))
      throw Error("검증 명령은 한 줄에 하나씩 적으세요: " + c.slice(0, 60));
  for (const rule of allow) {
    const why = refuse(rule);
    if (why) throw Error(why);
  }
  return finish === "off"
    ? { criteria, checks, allow }
    : { criteria, checks, allow, finish };
}
export type Draft = {
  goal: string;
  message: string;
  note: string;
  goalFiles: string[];
  promptFiles: string[];
  // Goal refinement conversation with Claude, kept until the goal starts.
  chat?: Turn[];
  answer?: string;
  // Completion and verification conditions being agreed, one per line.
  criteria?: string;
  checks?: string;
  allow?: string;
  // Wrap-up policy, and the policy the person consented to run unattended.
  finish?: string;
  consent?: string;
};
// A draft holds something of the goal being written, worth carrying along.
export function written(draft?: Draft) {
  if (!draft) return false;
  const { goal, criteria, checks, allow, answer, goalFiles, chat } = draft;
  return (
    [goal, criteria, checks, allow, answer].some((x) => !!x?.trim()) ||
    !!goalFiles?.length ||
    !!chat?.length
  );
}
