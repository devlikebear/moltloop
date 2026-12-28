import type { Models, Catalog } from "./models";
import type { EpicDraft, EpicSummary, EpicView } from "./epic";
// Consecutive unattended steps (Stop continuations, accepted suggestions,
// error retries) allowed before Moltloop waits for a person again.
export const LIMIT = 5;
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
// The CLI that suggests a project, refines a goal and runs it. Anything saved
// before there was a choice was Claude Code's.
export const PROVIDERS = ["claude", "codex"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const providerOf = (value: unknown): Provider =>
  value === "codex" ? "codex" : "claude";
// The product, and how it is called in a sentence.
export const PRODUCT: Record<Provider, string> = {
  claude: "Claude Code",
  codex: "Codex",
};
export const SHORT: Record<Provider, string> = {
  claude: "Claude",
  codex: "Codex",
};
export const INSTALL: Record<Provider, string> = {
  claude:
    "Claude Code 설치가 필요합니다 · 터미널에서 claude를 설치하고 로그인하세요",
  codex:
    "Codex 설치가 필요합니다 · 터미널에서 npm install -g @openai/codex로 설치하고 codex login으로 로그인하세요",
};
// by: who answered, on the AI's turns.
export type Turn = {
  role: "user" | "ai";
  text: string;
  ready?: boolean;
  by?: Provider;
};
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
  tag?: string;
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
    return (
      "허용 명령 형식은 Bash(npm i -D 패키지)처럼 적으세요: " +
      rule.slice(0, 60)
    );
  if (SHELLS.has(m[1]) && !/[^\s*:]/.test(m[2] ?? ""))
    return (
      "모든 명령을 여는 허용은 쓸 수 없습니다. 범위를 좁혀 주세요: " + rule
    );
  return "";
}
export function contract(raw: unknown): Contract {
  const value = (raw ?? {}) as {
    criteria?: unknown;
    checks?: unknown;
    allow?: unknown;
    tag?: unknown;
    finish?: unknown;
  };
  const finish = finishOf(value.finish);
  const criteria = lines(value.criteria).map((x) => x.slice(0, 500));
  const checks = lines(value.checks);
  const allow = [...new Set(lines(value.allow))];
  if (criteria.length > 20)
    throw Error("완료 조건은 20개까지 적을 수 있습니다");
  if (checks.length > 10) throw Error("검증 명령은 10개까지 적을 수 있습니다");
  if (allow.length > 20) throw Error("허용 명령은 20개까지 적을 수 있습니다");
  for (const c of checks)
    if (c.length > 500 || /[\x00-\x1f\x7f]/.test(c))
      throw Error("검증 명령은 한 줄에 하나씩 적으세요: " + c.slice(0, 60));
  for (const rule of allow) {
    const why = refuse(rule);
    if (why) throw Error(why);
  }
  if (finish === "release" && typeof value.tag === "string")
    return { criteria, checks, allow, finish, tag: value.tag.trim() };
  return finish === "off"
    ? { criteria, checks, allow }
    : { criteria, checks, allow, finish };
}
export function validateRemote(c: Contract) {
  if (!isRemoteFinish(c.finish)) return;
  if (!c.checks.length) throw Error("원격 작업에는 검증 명령이 필요합니다");
  if (c.allow.length)
    throw Error("원격 작업에서는 추가 사전 허용 명령을 비워 주세요");
  if (c.finish === "release" && !validTag(c.tag))
    throw Error("릴리즈 태그를 확인하세요");
}
export const validTag = (tag?: string) =>
  !!tag &&
  /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(tag) &&
  !tag.includes("..") &&
  !tag.endsWith(".") &&
  !tag.endsWith(".lock");
export type Draft = {
  tag?: string;
  goal: string;
  message: string;
  note: string;
  goalFiles: string[];
  promptFiles: string[];
  // Absent in drafts from before the choice: Claude Code.
  provider?: string;
  models?: Models;
  // The person picked it; otherwise it came from the project's default.
  picked?: boolean;
  // Goal refinement conversation, kept until the goal starts.
  chat?: Turn[];
  answer?: string;
  // Completion and verification conditions being agreed, one per line.
  criteria?: string;
  checks?: string;
  allow?: string;
  // Wrap-up policy, and the policy the person consented to run unattended.
  finish?: string;
  consent?: string;
  // When main last saved it, for the home dashboard's activity time.
  saved?: string;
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
// The CLI of a goal being written: the one picked or already written with
// (Claude Code, for a draft from before the choice), else the one its project
// used last.
export const providerFor = (
  draft: Draft | undefined,
  last: unknown,
): Provider =>
  providerOf(draft?.picked || written(draft) ? draft?.provider : last);
// Policies that push, open, merge or release on the remote: they change
// something outside this computer and need the person's explicit consent.
export const isRemoteFinish = (finish: Finish | string | undefined) =>
  finish === "pr" || finish === "merge" || finish === "release";
// Wrap-up policies as offered to the person: the choice label and what it does.
export type FinishPolicy = { label: string; description: string };
export const FINISH_POLICIES: Record<Finish, FinishPolicy> = {
  off: {
    label: "끄기",
    description: "DONE과 검증 명령으로 끝납니다 · git은 건드리지 않습니다",
  },
  local: {
    label: "로컬 병합",
    description:
      "전용 브랜치·워크트리에서 작업 → 커밋 → 현재 브랜치에 합치고 워크트리와 브랜치 삭제",
  },
  pr: {
    label: "PR 열기",
    description:
      "전용 브랜치·워크트리에서 작업 → 커밋 → 검증 → 푸시 → PR 생성 → 워크트리 삭제",
  },
  merge: {
    label: "PR 병합",
    description:
      "전용 브랜치·워크트리에서 작업 → 검증 → 푸시 → PR → 필수 CI 통과 → 머지 → 워크트리와 로컬·원격 브랜치 삭제",
  },
  release: {
    label: "PR 병합 + 릴리즈",
    description:
      "필수 CI 통과 후 병합 커밋에 지정한 태그로 GitHub 릴리즈를 만듭니다",
  },
};
// The display entry of a policy value, or undefined for an unknown value.
export const finishPolicy = (
  finish: string | undefined,
): FinishPolicy | undefined =>
  FINISH.includes(finish as Finish)
    ? FINISH_POLICIES[finish as Finish]
    : undefined;
// Attached files ride along in the goal text after this marker, so a goal
// stays one line both as stored text and as a typed terminal prompt.
export const ATTACH_MARKER = " (Attached files, read each with your tools: ";
// The goal as the person wrote it, without the attached-file suffix.
export const stripAttached = (goal: string) => goal.split(ATTACH_MARKER)[0];

// What a lane is doing, for its color and icon; status holds the wording.
// ready: no goal yet. starting: the CLI is opening. working: a turn, a
// check or a scheduled retry is underway. attention: only the person can
// unblock it. input: idle in an open session. done: the goal finished.
// paused: the session closed before the goal finished.
export type Mood =
  "ready" | "starting" | "working" | "attention" | "input" | "done" | "paused";
// Data exchanged between main, preload and renderer.
export type LaneSummary = {
  id: number;
  root: string;
  slot: number;
  // The goal it runs, or the one being written; "" when there is neither.
  goal: string;
  status: string;
  mood: Mood;
  active: boolean;
  current: boolean;
  provider: Provider;
  // The epic whose task it works on.
  epic?: EpicTag;
};
export type EpicTag = { id: string; goal: string; task: string };
// The steps of a remote wrap-up, as shown to the person.
export const PUBLICATION_STEPS = {
  verified: "검증 완료",
  push: "푸시 확인",
  create: "PR 생성 확인",
  ci: "CI 및 리뷰 확인",
  merge: "병합 확인",
  release: "릴리즈 확인",
  done: "원격 확인 완료",
};
export type PublicationStep = keyof typeof PUBLICATION_STEPS;
// A stored remote wrap-up state in words. The stored JSON never reaches the
// screen, even when it was cut short or cannot be read.
export function publicationText(stored: string) {
  try {
    const { state } = JSON.parse(stored);
    const step = PUBLICATION_STEPS[state.step as PublicationStep];
    if (step)
      return [
        "원격 마무리",
        step,
        state.head && "검증 커밋 " + state.head,
        state.number && "PR #" + state.number,
        state.checks?.length && "필수 검사 " + state.checks.join(", "),
        state.merge && "병합 커밋 " + state.merge,
      ]
        .filter(Boolean)
        .join(" · ");
  } catch {}
  return "원격 마무리 · 기록을 읽을 수 없음";
}
// One recorded event of a project's memory.
export type HistoryEntry = {
  time: string;
  task: number;
  kind: string;
  text: string;
};
// Terminal output belongs to one mount of the terminal view.
export type Output = { epoch: number; text: string };
// Commands of the application menu, handled by the window.
export type MenuCommand =
  | "new"
  | "epic"
  | "close"
  | "memory"
  | "sidebar"
  | "folder"
  | "prompt"
  | `lane-${number}`;
// A registered project folder. goals: most recent first.
export type ProjectSummary = {
  id: string;
  name: string;
  root: string;
  goals: string[];
  used: string;
};
// A suggestion never changes anything: project is an existing entry, or
// undefined when a new project named name is proposed.
export type ProjectSuggestion = {
  project?: ProjectSummary;
  name: string;
  reason: string;
};
// The person's decision, applied only after they confirmed it: a folder they
// picked, an existing project, or a new project to create.
export type ProjectChoice =
  | { kind: "folder"; path: string }
  | { kind: "project"; id: string }
  | { kind: "new"; name: string };
export type ProjectList = { list: ProjectSummary[]; base: string };
export type RefineTerms = {
  criteria: string[];
  checks: string[];
  allow: string[];
  finish?: string;
};
export type RefineResult = {
  reply: string;
  goal: string;
  criteria: string[];
  checks: string[];
  allow: string[];
  finish: Finish;
  ready: boolean;
};
export type EpicAction =
  // The screen: an epic's id or "new", and the epic being written.
  | "show"
  | "draft"
  // Folders to choose from, and one chosen in a dialog.
  | "projects"
  | "folder"
  | "refine"
  // The exact scope for the person to approve, and its start.
  | "review"
  | "start"
  | "pause"
  | "resume"
  | "stop"
  // A task's terminal, or where its record is.
  | "task";
export type ActName =
  | "init"
  | "ready"
  | "watch"
  | "check"
  | "activate"
  | "reject"
  | "rollback"
  | "revert"
  | "confirm"
  | "cancel"
  | "install"
  | "lane"
  | "lane-close"
  | "lane-new"
  | "folder"
  | "start"
  | "resume"
  | "note"
  | "copy"
  | "clear"
  | "stop"
  | "toggle"
  | "suggest"
  | "now"
  | "send"
  // Home dashboard: show it, go back to the work screen, open an item's
  // folder and slot (optionally resuming it), create new work, delete a draft.
  | "home"
  | "work"
  | "open"
  | "create"
  | "forget";
// The window's own part of the state: which CLIs are installed and the last error.
export type WindowDetails = {
  installed: Record<Provider, boolean>;
  codexCatalog?: Catalog;
  error: string;
  busy: boolean;
};
export type AppState = WindowDetails & {
  root: string;
  recent: string[];
  chosen: boolean;
  // Another lane works in this folder too.
  shared: boolean;
  user: string;
  lanes: LaneSummary[];
  replay?: string;
  scope: string;
  epoch: number;
  draft?: Draft;
  // The home dashboard is shown instead of the work screen.
  dashboard: boolean;
  // The epic screen is shown instead: an epic's id, or "new" for the one
  // being written.
  epic: string;
  epicView?: EpicView;
  epicDraft?: EpicDraft;
  epics: EpicSummary[];
  status: string;
  mood: Mood;
  reason: string;
  active: boolean;
  auto: boolean;
  suggest: boolean;
  count: number;
  goal: string;
  // What runs, or last ran, the current goal.
  provider: Provider;
  // What this folder's goals used last: the default for a new goal.
  lastProvider: Provider;
  lastModels?: Models;
  // How the current goal ended, or "" while work remains.
  finished: string;
  contract: Contract;
  build: string;
  updatable: boolean;
  phase: string;
  label: string;
  failure: string;
  // News about versions that is no error.
  info: string;
  // Changes the shown candidate, or else the version in use, lacks.
  missing: string;
  // The commit the version in use was made from, "" for the source folder.
  from: string;
  // A packaged version waits to replace the installed app.
  install: boolean;
  target: string;
  changed: string[];
  autoCheck: boolean;
  rollback: boolean;
  // Later launches start a version applied here, not the installed one.
  kept: boolean;
  preview: boolean;
  verified: boolean;
  safe: boolean;
};
// Home dashboard. running: a live session. waiting: a draft not
// started yet, or a folder/slot's current goal that is neither finished nor
// running. done: tasks recorded as finished.
export type BoardGroup = "running" | "waiting" | "done";
export type BoardKind = "live" | "stopped" | "draft" | "done";
export type BoardItem = {
  key: string;
  group: BoardGroup;
  kind: BoardKind;
  root: string;
  slot: number;
  task: number;
  project: string;
  // The goal without the attached-file suffix.
  goal: string;
  status: string;
  // How a finished task ended; "" otherwise.
  ended: string;
  // Last activity, ISO time; "" when unknown.
  time: string;
  // Waiting for permission or input.
  attention: boolean;
  // The draft's store key, for drafts.
  draft?: string;
  epic?: EpicTag;
};
export type Board = {
  running: BoardItem[];
  waiting: BoardItem[];
  done: BoardItem[];
  // Corrupt history lines skipped while reading.
  skipped: number;
};
export type BoardTarget = { root: string; slot: number; task?: number };
export type BoardRecord = {
  goal: string;
  ended: string;
  project: string;
  rows: { time: string; kind: string; text: string }[];
};
