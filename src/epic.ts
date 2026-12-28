import { tuningFor, type Tuning } from "./models";
import {
  contract,
  finishOf,
  providerOf,
  PROVIDERS,
  type Provider,
  type Turn,
} from "./shared";
// An epic: one large goal split into tasks over several project folders. An
// orchestrating CLI only decides; Moltloop checks each decision and carries it
// out. A task is an ordinary goal in a lane of its own.
export const EPIC_LIMITS = {
  folders: 8,
  parallel: 8,
  // Tasks an epic may create before the person looks at it.
  tasks: 30,
  // Orchestrator calls in a row without a task finishing.
  calls: 12,
  // Times one task is taken up again after it stopped.
  retries: 3,
};
export type EpicFolder = { root: string; role: string };
export type EpicCheck = { root: string; command: string };
export type EpicFinish = "off" | "local";
// What the person approves once, before the epic starts. Nothing the
// orchestrator decides may go beyond it.
export type FolderTrust = { root: string; identity: string; trusted: boolean };
export type EpicTerms = {
  trust?: FolderTrust[];

  goal: string;
  folders: EpicFolder[];
  // The orchestrator.
  provider: Provider;
  tuning: Tuning;
  criteria: string[];
  // The integration check, run by Moltloop when the orchestrator declares the
  // epic complete.
  checks: EpicCheck[];
  parallel: number;
  // The furthest wrap-up a task may use.
  finish: EpicFinish;
  // The only permission rules a task may be given.
  allow: string[];
};
// waiting: not started, or to be taken up again. failed: stopped before its
// goal was reached; the orchestrator decides what happens to it.
export type EpicTaskState =
  "waiting" | "running" | "done" | "failed" | "cancelled";
export type EpicTask = {
  id: string;
  root: string;
  goal: string;
  criteria: string[];
  checks: string[];
  // Tasks that must be done first.
  after: string[];
  provider: Provider;
  tuning: Tuning;
  finish: EpicFinish;
  allow: string[];
  // Why the orchestrator made it so, model settings included.
  why: string;
  state: EpicTaskState;
  attempts: number;
  // Its lane's slot and the goal's number in that lane's history.
  slot?: number;
  task?: number;
  // Its result, passed on to the tasks after it.
  summary: string;
  // Why it stopped, or how it ended.
  note: string;
  // An instruction waiting to be given when it is taken up next.
  text: string;
};
// attention: only the person can go on. verifying: the integration check runs.
export type EpicState =
  "running" | "verifying" | "attention" | "paused" | "done" | "stopped";
export type EpicEntry = {
  time: string;
  by: "ai" | "app" | "person";
  kind: string;
  task?: string;
  text: string;
  reason: string;
  // Not carried out; reason says why.
  refused?: boolean;
};
export type Epic = {
  version: 1;
  id: string;
  terms: EpicTerms;
  state: EpicState;
  reason: string;
  tasks: EpicTask[];
  log: EpicEntry[];
  // What happened since the orchestrator last answered.
  events: string[];
  calls: number;
  // Raised when the person continues past the limit.
  limit: number;
  // The last integration check.
  check?: { ok: boolean; text: string };
  created: string;
  changed: string;
};
// The epic being written.
export type EpicDraft = {
  goal: string;
  // checks: the integration commands run in this folder, one per line.
  folders: { root: string; role: string; checks: string }[];
  criteria: string;
  allow: string;
  parallel: number;
  finish: EpicFinish;
  provider: Provider;
  tuning: Tuning;
  chat: Turn[];
  answer: string;
};
export type EpicSummary = {
  id: string;
  goal: string;
  state: EpicState;
  reason: string;
  done: number;
  total: number;
  changed: string;
};
// The epic on screen, with its orchestrator at work or not.
export type EpicView = Epic & {
  thinking: boolean;
  // The lane status of each task that has one, by task id.
  lanes: Record<string, { id: number; status: string; waiting: boolean }>;
};
export type EpicRefined = {
  reply: string;
  goal: string;
  folders: EpicDraft["folders"];
  criteria: string[];
  allow: string[];
  parallel: number;
  finish: EpicFinish;
  ready: boolean;
};
export const EPIC_STATES: Record<EpicState, string> = {
  running: "진행 중",
  verifying: "통합 검증 중",
  attention: "사용자 확인 필요",
  paused: "일시정지",
  done: "완료",
  stopped: "중단됨",
};
export const TASK_STATES: Record<EpicTaskState, string> = {
  waiting: "대기",
  running: "실행 중",
  done: "완료",
  failed: "멈춤",
  cancelled: "취소됨",
};
export const epicOver = (state: EpicState) =>
  state === "done" || state === "stopped";
// A command or permission rule that publishes something: epics work only on
// this computer.
export const remote = (text: string) =>
  /\bgit\b[^|;&]*\bpush\b/.test(text) ||
  /(^|[\s;&|(])gh(\s|:|\))/.test(text) ||
  /\b(npm|pnpm|yarn)\s+publish\b/.test(text) ||
  /^Bash\(git(:\*|\s+\*|\s*:\s*\*)\)$/.test(text);
// The same for Claude Code, as rules it refuses in every mode.
export const REMOTE_DENY = [
  "Bash(git push:*)",
  "Bash(gh pr create:*)",
  "Bash(gh pr merge:*)",
  "Bash(gh release:*)",
  "Bash(npm publish:*)",
];
export const REMOTE_REFUSED =
  "에픽에서는 푸시, PR, 릴리즈 같은 원격 작업을 할 수 없습니다: ";
const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
// The scope as it is run and approved: checked, trimmed and in one form.
export function epicTerms(raw: unknown): EpicTerms {
  const v = (raw ?? {}) as Record<string, unknown>;
  const goal = text(v.goal, 8000);
  if (!goal) throw Error("에픽 목표를 적으세요");
  const list = <T>(value: unknown) =>
    (Array.isArray(value) ? value : []).filter(
      (x) => !!x && typeof x === "object",
    ) as T[];
  const folders = list<EpicFolder>(v.folders).map((f) => ({
    root: text(f.root, 4000),
    role: text(f.role, 500),
  }));
  if (!folders.length || folders.some((f) => !f.root.startsWith("/")))
    throw Error("참여 폴더를 하나 이상 고르세요");
  if (folders.length > EPIC_LIMITS.folders)
    throw Error(
      "참여 폴더는 " + EPIC_LIMITS.folders + "개까지 고를 수 있습니다",
    );
  if (new Set(folders.map((f) => f.root)).size < folders.length)
    throw Error("같은 폴더를 두 번 넣을 수 없습니다");
  for (const f of folders)
    if (!f.role) throw Error("폴더의 역할을 적으세요: " + f.root);
  if (v.finish !== undefined && v.finish !== "off" && v.finish !== "local")
    throw Error("에픽 작업의 마무리 정책은 끄기 또는 로컬 병합만 됩니다");
  const checks = list<EpicCheck>(v.checks).map((c) => ({
    root: text(c.root, 4000),
    command: typeof c.command === "string" ? c.command.trim() : "",
  }));
  // The same limits as a single goal's terms.
  const { criteria, allow } = contract({
    criteria: v.criteria,
    checks: checks.map((c) => c.command),
    allow: v.allow,
  });
  if (!criteria.length) throw Error("에픽의 완료 조건을 하나 이상 적으세요");
  if (!checks.length || checks.some((c) => !c.command))
    throw Error("통합 검증 명령을 하나 이상 적으세요");
  for (const c of checks)
    if (!folders.some((f) => f.root === c.root))
      throw Error("통합 검증 명령은 참여 폴더에서만 실행합니다: " + c.root);
  for (const item of [...allow, ...checks.map((c) => c.command)])
    if (remote(item)) throw Error(REMOTE_REFUSED + item);
  const parallel = v.parallel === undefined ? 3 : Number(v.parallel);
  if (
    !Number.isInteger(parallel) ||
    parallel < 1 ||
    parallel > EPIC_LIMITS.parallel
  )
    throw Error(
      "최대 동시 작업 수는 1에서 " + EPIC_LIMITS.parallel + " 사이로 정하세요",
    );
  if (!PROVIDERS.includes(v.provider as Provider))
    throw Error("오케스트레이터의 실행 도구를 고르세요");
  const provider = providerOf(v.provider);
  return {
    goal,
    folders,
    provider,
    tuning: tuningFor(provider, v.tuning),
    criteria,
    checks,
    parallel,
    finish: finishOf(v.finish) === "local" ? "local" : "off",
    allow,
  };
}
// Names one exact scope: a start is accepted only with the approval of the
// scope that was shown.
export const approve = (terms: EpicTerms) => JSON.stringify(terms);
