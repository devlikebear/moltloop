import { levelsOf, type Choices, type Tuning } from "../models";
import {
  EPIC_LIMITS,
  remote,
  REMOTE_REFUSED,
  type Epic,
  type EpicFinish,
  type EpicTask,
  type EpicTerms,
} from "../epic";
import { contract, PRODUCT, type Provider } from "../shared";
// Pure judgement about an epic: which decisions may be carried out and which
// tasks may run. Nothing here starts, stops or stores anything.
export const start = (id: string, terms: EpicTerms, now: string): Epic => ({
  version: 1,
  id,
  terms,
  state: "running",
  reason: "",
  tasks: [],
  log: [],
  events: [],
  calls: 0,
  limit: EPIC_LIMITS.tasks,
  created: now,
  changed: now,
});
type Run = { provider: Provider; tuning: Tuning };
type Why = { reason: string };
export type Decision = Why &
  (
    | { kind: "create"; task: string; created: EpicTask }
    | { kind: "order"; task: string; after: string[] }
    | { kind: "instruct"; task: string; text: string }
    | { kind: "retry"; task: string; text: string; run?: Run }
    | { kind: "cancel"; task: string }
    | { kind: "ask"; text: string }
    | { kind: "complete" }
  );
export type Plan = {
  summary: string;
  // Empty when anything in the batch was refused.
  decisions: Decision[];
  problems: string[];
  // A limit was reached: the person decides whether to go on.
  limit?: string;
};
const str = (v: unknown, max = 4000) =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
const names = (v: unknown) =>
  Array.isArray(v)
    ? [...new Set(v.map((x) => str(x, 100)).filter(Boolean))]
    : [];
class Refused extends Error {}
class Limited extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why);
};
// The provider, model and effort of a task: only installed CLIs, and only
// models and levels they are known to take.
function settings(d: Record<string, unknown>, choices: Choices): Run {
  const provider = str(d.provider) as Provider;
  if (!Object.hasOwn(PRODUCT, provider))
    refuse("알 수 없는 실행 도구입니다: " + provider);
  const list = choices[provider];
  if (!list) return refuse(PRODUCT[provider] + "가 설치되어 있지 않습니다");
  const model = str(d.model, 200);
  const effort = str(d.effort, 100);
  const levels = levelsOf(provider, model, list);
  if (!levels) return refuse("지원하지 않는 모델입니다: " + model);
  if (effort && !levels.includes(effort))
    refuse(
      (model || "기본 모델") + "이 지원하지 않는 추론 강도입니다: " + effort,
    );
  return { provider, tuning: { model, effort } };
}
function created(
  terms: EpicTerms,
  id: string,
  d: Record<string, unknown>,
  choices: Choices,
): EpicTask {
  const root = str(d.folder);
  if (!terms.folders.some((f) => f.root === root))
    refuse("승인된 참여 폴더가 아닙니다: " + root);
  const goal = str(d.goal, 8000);
  if (!goal) refuse("작업 목표가 없습니다");
  const finish = (str(d.finish) || "off") as EpicFinish;
  if (finish !== "off" && finish !== terms.finish)
    refuse("승인되지 않은 마무리 정책입니다: " + finish);
  const agreed = contract({
    criteria: d.criteria,
    checks: d.checks,
    allow: d.allow,
  });
  if (!agreed.criteria.length) refuse("작업의 완료 조건이 없습니다");
  for (const rule of agreed.allow)
    if (!terms.allow.includes(rule))
      refuse("승인되지 않은 허용 규칙입니다: " + rule);
  for (const command of agreed.checks)
    if (remote(command)) refuse(REMOTE_REFUSED + command);
  return {
    id,
    root,
    goal,
    ...agreed,
    after: names(d.after),
    ...settings(d, choices),
    finish,
    why: str(d.reason, 1000),
    state: "waiting",
    attempts: 0,
    summary: "",
    note: "",
    text: "",
  };
}
// A task that would, through the tasks before it, have to wait for itself.
function cycle(tasks: { id: string; after: string[] }[]) {
  const before = new Map(tasks.map((t) => [t.id, t.after]));
  const clear = new Set<string>();
  const visit = (id: string, path: string[]): string[] | undefined => {
    if (path.includes(id)) return [...path.slice(path.indexOf(id)), id];
    if (clear.has(id)) return;
    for (const next of before.get(id) ?? []) {
      const found = visit(next, [...path, id]);
      if (found) return found;
    }
    clear.add(id);
  };
  for (const { id } of tasks) {
    const found = visit(id, []);
    if (found) return found;
  }
}
// Checks the orchestrator's answer against the approved scope and the tasks as
// they are now. One refused decision refuses the batch: half a plan is not
// what was decided.
export function plan(epic: Epic, raw: unknown, choices: Choices): Plan {
  const answer = (raw ?? {}) as { summary?: unknown; decisions?: unknown };
  const out: Plan = {
    summary: str(answer.summary, 2000),
    decisions: [],
    problems: [],
  };
  if (!Array.isArray(answer.decisions)) {
    out.problems.push("결정 형식이 올바르지 않습니다");
    return out;
  }
  const tasks = new Map(
    epic.tasks.map(({ id, after, state }) => [id, { id, after, state }]),
  );
  const named = new Set<string>();
  const existing = (d: Record<string, unknown>) => {
    const id = str(d.task, 100);
    const task = epic.tasks.find((t) => t.id === id);
    if (!task) return refuse("없는 작업입니다: " + id);
    if (named.has(id))
      refuse("한 번에 한 작업에는 한 가지만 결정하세요: " + id);
    named.add(id);
    return task;
  };
  const again = (task: EpicTask) => {
    if (task.attempts >= EPIC_LIMITS.retries)
      throw new Limited(
        "작업 " + task.id + "의 재시도 한도(" + EPIC_LIMITS.retries + "회)",
      );
  };
  const read = (d: Record<string, unknown>): Decision => {
    const kind = str(d.kind);
    const reason = str(d.reason, 1000);
    const text = str(d.text);
    if (!reason) refuse("결정의 이유가 없습니다");
    switch (kind) {
      case "create": {
        const id = str(d.task, 100);
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(id))
          refuse("작업 이름은 영문, 숫자, -로 적으세요: " + id);
        if (tasks.has(id)) refuse("이미 있는 작업 이름입니다: " + id);
        if (tasks.size >= epic.limit)
          throw new Limited("전체 작업 수 한도(" + epic.limit + "개)");
        const task = created(epic.terms, id, d, choices);
        tasks.set(id, task);
        named.add(id);
        return { kind, task: id, created: task, reason };
      }
      case "order": {
        const task = existing(d);
        if (task.state !== "waiting")
          refuse("시작한 작업의 순서는 바꿀 수 없습니다: " + task.id);
        const after = names(d.after);
        tasks.set(task.id, { ...tasks.get(task.id)!, after });
        return { kind, task: task.id, after, reason };
      }
      case "instruct": {
        const task = existing(d);
        if (task.state === "done" || task.state === "cancelled")
          refuse("끝난 작업에는 지시할 수 없습니다: " + task.id);
        if (!text) refuse("지시 내용이 없습니다");
        if (task.state === "failed") again(task);
        return { kind, task: task.id, text, reason };
      }
      case "retry": {
        const task = existing(d);
        if (task.state !== "failed")
          refuse("멈춘 작업만 재시도할 수 있습니다: " + task.id);
        again(task);
        return {
          kind,
          task: task.id,
          text,
          reason,
          ...(str(d.provider) && { run: settings(d, choices) }),
        };
      }
      case "cancel": {
        const task = existing(d);
        if (task.state === "done" || task.state === "cancelled")
          refuse("이미 끝난 작업입니다: " + task.id);
        tasks.get(task.id)!.state = "cancelled";
        return { kind, task: task.id, reason };
      }
      case "ask":
        if (!text) refuse("사용자에게 물을 내용이 없습니다");
        return { kind, text, reason };
      case "complete":
        if (!epic.tasks.some((t) => t.state === "done"))
          refuse("끝난 작업이 없어 완료를 선언할 수 없습니다");
        return { kind, reason };
      default:
        return refuse("알 수 없는 결정입니다: " + kind);
    }
  };
  const decisions: Decision[] = [];
  for (const [i, d] of answer.decisions.entries())
    try {
      if (!d || typeof d !== "object") refuse("결정 형식이 올바르지 않습니다");
      decisions.push(read(d as Record<string, unknown>));
    } catch (e) {
      if (e instanceof Limited) out.limit ??= e.message;
      // What contract() finds wrong is worded for the person as well.
      const at = str((d as { task?: unknown } | null)?.task, 40) || i + 1;
      out.problems.push(at + ": " + (e as Error).message);
    }
  if (
    decisions.length > 1 &&
    decisions.some((d) => d.kind === "complete") &&
    decisions.some((d) => ["create", "retry", "instruct"].includes(d.kind))
  )
    out.problems.push("새 작업이나 지시와 함께 완료를 선언할 수 없습니다");
  if (!out.problems.length) {
    for (const { id, after, state } of tasks.values())
      for (const name of state === "waiting" ? after : [])
        if (!tasks.has(name))
          out.problems.push(id + ": 없는 선행 작업입니다: " + name);
    const loop = cycle([...tasks.values()]);
    if (loop) out.problems.push("순환 의존입니다: " + loop.join(" → "));
  }
  if (!out.problems.length) out.decisions = decisions;
  return out;
}
export type Occupied = { root: string; finish: EpicFinish };
// The waiting tasks to start now, in the order they were created. others:
// running tasks of other epics, which hold their folders too.
export function runnable(epic: Epic, others: Occupied[] = []) {
  const done = new Set(
    epic.tasks.filter((t) => t.state === "done").map((t) => t.id),
  );
  const active = epic.tasks.filter((t) => t.state === "running");
  const held: Occupied[] = [...active, ...others];
  const list: EpicTask[] = [];
  for (const t of epic.tasks) {
    if (active.length + list.length >= epic.terms.parallel) break;
    if (t.state !== "waiting" || !t.after.every((id) => done.has(id))) continue;
    // Two tasks share a folder only when each has a worktree of its own.
    if (
      held.some(
        (h) =>
          h.root === t.root && !(h.finish === "local" && t.finish === "local"),
      )
    )
      continue;
    held.push(t);
    list.push(t);
  }
  return list;
}
