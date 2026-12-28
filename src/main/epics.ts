import { TaskOperations } from "./task-operations";
import { EpicStore } from "./epic-store";
import { randomUUID } from "node:crypto";
import type { Choices } from "../models";
import {
  EPIC_LIMITS,
  epicOver,
  type Epic,
  type EpicEntry,
  type EpicSummary,
  type EpicTask,
  type EpicTerms,
} from "../epic";
import { brief, decisionPrompt } from "./epic-ask";
import {
  plan,
  runnable,
  start,
  type Decision,
  type Occupied,
} from "./epic-plan";
import { retryDelay } from "./goal";
// Runs epics: carries out checked decisions, follows the tasks' sessions and
// calls the orchestrator when something happened. It is told of every session
// change through poke() and never polls.
export type Link = { root: string; slot: number; task: number };
// One task's lane, as far as the epic needs to know it.
export type Worker = {
  id: number;
  // Its session is open, or being wrapped up.
  live: boolean;
  running: boolean;
  finishing: boolean;
  // Waits for a permission or trust answer in its terminal.
  waiting: boolean;
  starting: boolean;
  // The person has not switched automatic progress off.
  auto: boolean;
  // Why it stopped on its own before the goal was reached.
  halted: string;
  finished: string;
  status: string;
  // Its last report.
  result: string;
};
// Everything outside the epic's own bookkeeping.
export interface Port {
  // This manager is the one in charge; false once a new version took over.
  live(): boolean;
  // Undefined when no open lane works on this goal.
  worker(link: Link): Worker | undefined;
  start(
    task: EpicTask,
    brief: string,
    trust?: EpicTerms["trust"],
    signal?: AbortSignal,
  ): Promise<{ slot: number; task: number }>;
  // Reopens the goal's session, ending the one still open.
  resume(
    link: Link,
    task: EpicTask,
    text: string,
    trust?: EpicTerms["trust"],
    signal?: AbortSignal,
  ): Promise<void>;
  send(link: Link, text: string): Promise<void>;
  stop(link: Link): Promise<void>;
  // Records the goal as over, unless it already is.
  finish(link: Link, text: string): void;
  // The epic is over: its idle lanes can close.
  dismiss(links: Link[]): void;
  ask(epic: Epic, prompt: string, signal: AbortSignal): Promise<unknown>;
  verify(
    epic: Epic,
    signal: AbortSignal,
  ): Promise<{ ok: boolean; text: string }>;
  choices(): Choices;
  changed(): void;
  notify(epic: Epic, text: string, lane?: number): void;
}
const LOG = 300;
// Time for a session to get past its start before the person is told that it
// waits, for the folder's trust question for instance.
const START_WAIT = 20_000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const linkOf = (t: EpicTask): Link | undefined =>
  t.slot === undefined || t.task === undefined
    ? undefined
    : { root: t.root, slot: t.slot, task: t.task };
export class Epics {
  list: Epic[];
  private store: EpicStore;
  // The orchestrator call or integration check of an epic.
  private jobs = new Map<string, AbortController>();
  // Tasks whose session is being opened or spoken to.
  private opening = new TaskOperations();
  private ending = new Set<Epic>();
  private wrapping = new Set<EpicTask>();
  private failures = new Map<string, number>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private poked = false;
  private open = false;
  // taken: the epics of the manager this one replaces, with sessions that
  // still run. Without them the app was started anew: epics wait, paused.
  constructor(
    private port: Port,
    dir: string,
    taken?: Epic[],
  ) {
    this.store = new EpicStore(dir);
    this.list = taken ?? this.store.load();
    for (const epic of this.list) {
      if (epicOver(epic.state)) continue;
      // Closed before its session was known.
      for (const t of epic.tasks)
        if (t.state === "running" && !linkOf(t)) t.state = "waiting";
      if (!taken && (epic.state === "running" || epic.state === "verifying")) {
        this.log(epic, "app", "pause", "앱을 다시 시작해 멈춘 상태로 복원");
        epic.state = "paused";
        epic.reason = "앱이 다시 시작됐습니다";
        this.store.save(epic);
      }
    }
  }
  // In charge from here on, or again after a failed hand-over.
  connect() {
    this.open = true;
    this.poke();
  }
  // Hands everything over, or ends with the app: nothing that happens to the
  // sessions afterwards means anything for the epics.
  release(): Epic[] {
    this.open = false;
    for (const epic of this.list) this.opening.cancel(epic);
    for (const job of this.jobs.values()) job.abort();
    this.jobs.clear();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    return structuredClone(this.list);
  }
  private get active() {
    return this.open && this.port.live();
  }
  // Nothing is under way that a new manager would have to do again.
  idle() {
    return !this.jobs.size && !this.opening.size && !this.ending.size;
  }
  thinking = (id: string) =>
    this.jobs.has(id) && this.get(id).state !== "verifying";
  get(id: string) {
    const epic = this.list.find((e) => e.id === id);
    if (!epic) throw Error("없는 에픽입니다");
    return epic;
  }
  summaries(): EpicSummary[] {
    return this.list.map((e) => ({
      id: e.id,
      goal: e.terms.goal,
      state: e.state,
      reason: e.reason,
      done: e.tasks.filter((t) => t.state === "done").length,
      total: e.tasks.filter((t) => t.state !== "cancelled").length,
      changed: e.changed,
    }));
  }
  // The epic a lane's goal belongs to.
  of(link: Link) {
    for (const epic of this.list)
      for (const task of epic.tasks)
        if (
          task.root === link.root &&
          task.slot === link.slot &&
          task.task === link.task
        )
          return { epic, task };
  }
  poke() {
    if (this.poked || !this.open) return;
    this.poked = true;
    // Later: a hook's answer must reach the CLI before its session is ended.
    setImmediate(() => {
      this.poked = false;
      if (this.active) for (const epic of this.list) this.step(epic);
    });
  }

  start(terms: EpicTerms) {
    const id = randomUUID();
    const epic = start(id, terms, new Date().toISOString());
    epic.events.push("The person approved the scope and started the epic.");
    this.log(epic, "person", "start", "범위를 승인하고 시작");
    this.list.push(epic);
    this.commit(epic);
    return epic;
  }
  async pause(id: string) {
    const epic = this.get(id);
    if (epicOver(epic.state) || epic.state === "paused")
      throw Error("일시정지할 수 없는 상태입니다");
    epic.state = "paused";
    epic.reason = "";
    this.log(epic, "person", "pause", "일시정지");
    this.cancel(epic);
    this.commit(epic);
    await this.end(epic);
  }
  resume(id: string, text: string) {
    const epic = this.get(id);
    if (this.ending.has(epic)) throw Error("작업 종료 중입니다");
    if (epicOver(epic.state)) throw Error("이미 끝난 에픽입니다");
    if (epic.state !== "paused" && epic.state !== "attention")
      throw Error("이미 진행 중입니다");
    const answer = text.trim().slice(0, 4000);
    this.log(epic, "person", "resume", answer || "재개");
    if (answer) epic.events.push("[Person] " + answer);
    else if (epic.state === "attention")
      epic.events.push(
        "[Person] continued the epic without a message after: " + epic.reason,
      );
    // The person looked at it: limits count from here again.
    epic.calls = 0;
    if (epic.tasks.length >= epic.limit) epic.limit += EPIC_LIMITS.tasks;
    for (const t of epic.tasks) {
      if (t.state === "failed") t.attempts = 0;
      const link = linkOf(t);
      if (t.state === "running" && !(link && this.port.worker(link)?.live))
        t.state = "waiting";
    }
    epic.state = "running";
    epic.reason = "";
    this.failures.delete(id);
    this.commit(epic);
  }
  // For good: unfinished tasks are given up, their files stay as they are.
  async stop(id: string) {
    const epic = this.get(id);
    if (this.ending.has(epic)) throw Error("작업 종료 중입니다");
    if (epicOver(epic.state)) throw Error("이미 끝난 에픽입니다");
    epic.state = "stopped";
    epic.reason = "";
    this.log(epic, "person", "stop", "중단");
    this.cancel(epic);
    const left = epic.tasks.filter((t) => t.state !== "done");
    for (const t of left) t.state = "cancelled";
    this.commit(epic);
    await this.end(epic);
    for (const t of left) {
      const link = linkOf(t);
      if (link && !this.wrapping.has(t))
        this.port.finish(link, "취소 · 에픽 중단");
    }
    this.dismiss(epic);
  }

  // Follows what the sessions did, starts what can start, then asks.
  private step(epic: Epic) {
    if (epicOver(epic.state) || this.ending.has(epic)) return;
    if (epic.state === "verifying") {
      if (!this.busy(epic)) this.checkCompletion(epic);
      return;
    }
    let changed = false;
    for (const task of epic.tasks)
      if (!this.opening.has(task) && this.observe(epic, task)) changed = true;
    if (epic.state === "running") {
      const occupied = this.occupied(epic);
      for (const task of runnable(epic, occupied)) {
        if (this.opening.has(task)) continue;
        this.launch(epic, task);
        changed = true;
      }
      if (!this.busy(epic)) {
        if (!epic.events.length && this.stuck(epic)) {
          // A different epic owns the folder. Its next change wakes us.
          if (occupied.length && runnable(epic).length) return;
          epic.events.push(
            "Nothing is running and no waiting task can start. Decide how the epic goes on, or declare it complete.",
          );
          changed = true;
        }
        if (epic.events.length) void this.call(epic);
      }
    }
    if (changed) this.commit(epic);
  }
  private busy(epic: Epic) {
    return (
      this.jobs.has(epic.id) ||
      this.timers.has(epic.id) ||
      this.opening.busy(epic)
    );
  }
  private stuck(epic: Epic) {
    return !epic.tasks.some((t) => t.state === "running");
  }
  private occupied(epic: Epic): Occupied[] {
    const held: Occupied[] = [];
    // Stop leaves in-progress merges alone. Keep the root reserved until
    // the session signals completion, even though the epic itself is over.
    for (const task of this.wrapping) {
      const link = linkOf(task);
      if (link && this.port.worker(link)?.finishing)
        held.push({ root: task.root, finish: "off" });
      else this.wrapping.delete(task);
    }
    for (const other of this.list) {
      if (other === epic) {
        // Until the PTY exits, a completed/cancelled task can still write.
        for (const task of other.tasks)
          if (task.state !== "running" && this.opening.has(task))
            held.push(task);
        continue;
      }
      if (other.state === "verifying" && this.jobs.has(other.id)) {
        for (const { root } of other.terms.folders)
          held.push({ root, finish: "off" });
        continue;
      }
      if (epicOver(other.state) && !this.ending.has(other)) continue;
      for (const task of other.tasks) {
        const link = linkOf(task);
        if (
          this.opening.has(task) ||
          (other.state !== "paused" && task.state === "running") ||
          (link && this.port.worker(link)?.live)
        )
          held.push(task);
      }
    }
    return held;
  }
  private retire(epic: Epic, task: EpicTask, link: Link, reason?: string) {
    this.opening.run(
      task,
      async (signal) => {
        await this.port.stop(link);
        if (this.port.worker(link)?.live) throw Error("세션 종료 확인 필요");
        if (reason && !signal.aborted) this.port.finish(link, reason);
      },
      (e) => this.attention(epic, "세션 종료 실패 · " + message(e)),
      () => this.commit(epic),
    );
  }
  // What a task's session came to, as far as it is not known yet.
  private observe(epic: Epic, task: EpicTask) {
    if (task.state !== "running" && task.state !== "failed") return false;
    const link = linkOf(task);
    const w = link && this.port.worker(link);
    if (link && w?.finished && !w.running && !w.finishing) {
      task.state = "done";
      task.summary = w.result || w.finished;
      task.note = w.finished;
      epic.calls = 0;
      epic.events.push(
        "Task " + task.id + " is done. Its report: " + task.summary,
      );
      this.log(epic, "app", "done", w.finished, "", task.id);
      if (w.live) this.retire(epic, task, link);
      return true;
    }
    if (epic.state === "paused") return false;
    if (task.state === "failed") {
      // The person took it up again in its terminal.
      if (!w?.running) return false;
      task.state = "running";
      task.note = "";
      this.log(epic, "person", "resume", "터미널에서 이어감", "", task.id);
      return true;
    }
    const why = !w
      ? "작업 창이 닫혔거나 다른 목표로 바뀌었습니다"
      : w.running || w.finishing
        ? ""
        : w.live
          ? w.halted
          : w.halted || "목표를 마치기 전에 세션이 끝났습니다";
    if (!why) return false;
    if (w && !w.live && !w.auto) {
      // Ended by the person: not for the orchestrator to undo.
      task.state = "failed";
      task.note = "사용자가 세션을 종료했습니다";
      this.attention(
        epic,
        "사용자가 작업 " + task.id + "의 세션을 종료했습니다",
      );
      return true;
    }
    this.failed(epic, task, why, w?.result);
    return true;
  }
  private failed(epic: Epic, task: EpicTask, why: string, report = "") {
    task.state = "failed";
    task.note = why;
    epic.events.push(
      "Task " +
        task.id +
        " stopped: " +
        why +
        (report ? "\n  Its last report: " + report : ""),
    );
    this.log(epic, "app", "failed", why, "", task.id);
  }
  private attention(epic: Epic, reason: string) {
    epic.state = "attention";
    epic.reason = reason;
    this.log(epic, "app", "attention", reason);
    this.commit(epic);
    this.port.notify(epic, reason);
  }
  private launch(epic: Epic, task: EpicTask) {
    task.state = "running";
    task.note = "";
    this.opening.run(
      task,
      async (signal) => {
        if (
          !this.active ||
          task.state !== "running" ||
          epic.state !== "running"
        )
          return;
        const link = linkOf(task),
          { text } = task;
        if (!link) {
          Object.assign(
            task,
            await this.port.start(
              task,
              [brief(epic, task), text].filter(Boolean).join("\n"),
              epic.terms.trust,
              signal,
            ),
          );
        } else if (this.port.worker(link)?.live && text)
          await this.port.send(link, text);
        else await this.port.resume(link, task, text, epic.terms.trust, signal);
        task.text = "";
        const opened = linkOf(task);
        if (opened && !signal.aborted) this.watch(epic, task, opened);
      },
      (e) => this.failed(epic, task, message(e)),
      () => this.commit(epic),
    );
  }
  // Told once: a trust question at the start gives no other sign.
  private watch(epic: Epic, task: EpicTask, link: Link) {
    const key = epic.id + "/" + task.id;
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        const w = this.port.worker(link);
        if (this.active && task.state === "running" && w?.starting)
          this.port.notify(
            epic,
            "작업 " + task.id + "의 터미널에서 폴더 신뢰 여부를 확인하세요",
            w.id,
          );
      }, START_WAIT),
    );
  }
  private async call(epic: Epic) {
    if (epic.calls >= EPIC_LIMITS.calls)
      return this.attention(
        epic,
        "끝난 작업 없이 오케스트레이터를 연속 " +
          EPIC_LIMITS.calls +
          "번 호출했습니다",
      );
    const job = new AbortController();
    this.jobs.set(epic.id, job);
    epic.calls++;
    const seen = epic.events.length;
    this.port.changed();
    let answer: unknown;
    let problem = "";
    const choices = this.port.choices();
    try {
      if (!choices[epic.terms.provider])
        throw Error("오케스트레이터 CLI가 설치되어 있지 않습니다");
      answer = await this.port.ask(
        epic,
        decisionPrompt(epic, choices),
        job.signal,
      );
    } catch (e) {
      problem = message(e) || "알 수 없는 오류";
    }
    // Paused, stopped or handed over: whoever goes on asks again.
    if (this.jobs.get(epic.id) !== job) return;
    this.jobs.delete(epic.id);
    if (epic.state !== "running") return this.port.changed();
    if (problem) return this.again(epic, problem);
    this.failures.delete(epic.id);
    epic.events.splice(0, seen);
    const { summary, decisions, problems, limit } = plan(epic, answer, choices);
    if (summary) this.log(epic, "ai", "summary", summary);
    if (problems.length) {
      const why = problems.join("\n");
      this.log(epic, "ai", "refused", "실행하지 않은 결정", why).refused = true;
      epic.events.push(
        "Your last answer was refused as a whole; nothing in it was carried out:\n" +
          why,
      );
      if (limit) return this.attention(epic, limit + "에 도달했습니다");
    }
    for (const d of decisions) this.carry(epic, d);
    this.commit(epic);
  }
  // The CLI itself failed: once more after a pause, up to three times.
  private again(epic: Epic, problem: string) {
    const tried = this.failures.get(epic.id) ?? 0;
    const delay = this.port.choices()[epic.terms.provider]
      ? retryDelay("unknown", tried)
      : undefined;
    this.log(epic, "app", "error", "오케스트레이터 호출 실패", problem);
    if (delay === undefined) {
      this.failures.delete(epic.id);
      return this.attention(epic, "오케스트레이터 호출 실패 · " + problem);
    }
    this.failures.set(epic.id, tried + 1);
    epic.calls--;
    this.timers.set(
      epic.id,
      setTimeout(() => {
        this.timers.delete(epic.id);
        this.poke();
      }, delay),
    );
    this.commit(epic);
  }
  private carry(epic: Epic, d: Decision) {
    const task =
      "task" in d ? epic.tasks.find((t) => t.id === d.task) : undefined;
    const link = task && linkOf(task);
    const note = (text: string) =>
      this.log(epic, "ai", d.kind, text, d.reason, "task" in d ? d.task : "");
    switch (d.kind) {
      case "create":
        epic.tasks.push(d.created);
        return note(d.created.goal);
      case "order":
        task!.after = d.after;
        return note(d.after.join(", ") || "선행 작업 없음");
      case "instruct":
        note(d.text);
        if (task!.state === "failed") {
          task!.attempts++;
          task!.state = "waiting";
        }
        if (task!.state === "waiting")
          return void (task!.text = [task!.text, d.text]
            .filter(Boolean)
            .join("\n"));
        if (link)
          this.opening.run(
            task!,
            () => this.port.send(link, d.text),
            (e) => {
              epic.events.push(
                "The instruction for " +
                  task!.id +
                  " was not delivered: " +
                  message(e),
              );
              this.log(
                epic,
                "app",
                "error",
                "지시 전달 실패",
                message(e),
                d.task,
              );
            },
            () => this.commit(epic),
          );
        return;
      case "retry":
        note(d.text || "재시도");
        task!.attempts++;
        task!.text = d.text;
        if (d.run) Object.assign(task!, d.run);
        // A new session: the old one is where it got stuck.
        task!.state = "waiting";
        if (link)
          this.opening.run(
            task!,
            () => this.port.stop(link),
            (e) => {
              task!.state = "failed";
              this.attention(epic, "재시도 전 세션 종료 실패 · " + message(e));
            },
            () => this.commit(epic),
          );
        return;
      case "cancel":
        note("작업 취소");
        task!.state = "cancelled";
        if (link) this.retire(epic, task!, link, "취소 · 에픽 결정");
        return;
      case "ask":
        note(d.text);
        return this.attention(epic, d.text);
      case "complete":
        note("완료 선언");
        epic.state = "verifying";
    }
  }
  // A finishing session can still change the checked-out files. Its next
  // refresh wakes us, including when the merge failed.
  private checkCompletion(epic: Epic) {
    for (const task of epic.tasks) {
      const link = linkOf(task);
      const worker = link && this.port.worker(link);
      if (worker?.finishing) return;
      if (
        task.state === "running" &&
        worker &&
        !worker.live &&
        !worker.finished &&
        worker.halted
      ) {
        task.state = "failed";
        task.note = worker.halted;
        return this.attention(epic, worker.halted);
      }
    }
    // Never wait for another epic while still holding our own workers.
    const needsStop = epic.tasks.some((t) => {
      const link = linkOf(t);
      return t.state === "running" || !!(link && this.port.worker(link)?.live);
    });
    if (!needsStop && this.verificationBlocked(epic)) return;
    void this.verify(epic);
  }
  private verificationBlocked(epic: Epic) {
    const occupied = this.occupied(epic);
    return epic.terms.folders.some((f) =>
      occupied.some((t) => t.root === f.root),
    );
  }
  private async verify(epic: Epic) {
    const job = new AbortController();
    this.jobs.set(epic.id, job);
    try {
      await this.stopWorkers(epic);
    } catch (e) {
      if (this.jobs.get(epic.id) !== job) return;
      this.jobs.delete(epic.id);
      return this.attention(epic, "검증 전 종료 실패 · " + message(e));
    }
    if (this.jobs.get(epic.id) !== job) return;
    for (const t of epic.tasks) {
      if (t.state !== "running") continue;
      const link = linkOf(t);
      const worker = link && this.port.worker(link);
      if (worker?.finished) {
        t.state = "done";
        t.summary = worker.result || worker.finished;
        t.note = worker.finished;
      } else t.state = "failed";
    }
    if (this.verificationBlocked(epic)) {
      this.jobs.delete(epic.id);
      this.commit(epic);
      return;
    }
    const result = await this.port
      .verify(epic, job.signal)
      .catch((e) => ({ ok: false, text: message(e) }));
    if (this.jobs.get(epic.id) !== job) return;
    this.jobs.delete(epic.id);
    epic.check = result;
    this.log(
      epic,
      "app",
      "verification",
      result.ok ? "통합 검증 통과" : "통합 검증 실패",
      result.text,
    );
    if (!result.ok) {
      epic.state = "running";
      epic.events.push(
        "You declared the epic complete, but the integration check failed. Create tasks that fix the cause; never weaken the check:\n" +
          result.text,
      );
      return this.commit(epic);
    }
    // All writers have stopped before the final check.
    epic.state = "done";
    epic.reason = "";
    const left = epic.tasks.filter(
      (t) => t.state !== "done" && t.state !== "cancelled",
    );
    for (const t of left) {
      t.state = "done";
      t.note = linkOf(t)
        ? "에픽 완료로 종료"
        : "시작하지 않고 에픽 완료로 종료";
    }
    this.cancel(epic);
    for (const t of left) {
      const link = linkOf(t);
      if (link) this.port.finish(link, "완료 · 에픽 완료로 종료");
    }
    this.log(epic, "app", "done", "에픽 완료");
    this.commit(epic);
    this.port.notify(epic, "에픽을 마쳤습니다");
    this.dismiss(epic);
  }
  private dismiss(epic: Epic) {
    this.port.dismiss(epic.tasks.map(linkOf).filter((l) => !!l));
  }
  // Ends the epic's sessions. A wrap-up that already began is let finish.
  private async end(epic: Epic) {
    this.ending.add(epic);
    try {
      await this.opening.drain(epic);
      await this.stopWorkers(epic, true);
    } catch (e) {
      this.attention(epic, "세션 종료 실패 · " + message(e));
      throw e;
    } finally {
      this.ending.delete(epic);
      this.port.changed();
    }
  }
  private async stopWorkers(epic: Epic, allowFinishing = false) {
    const results = await Promise.allSettled(
      epic.tasks.map(async (t) => {
        const link = linkOf(t);
        const w = link && this.port.worker(link);
        if (!link || !w?.live) return;
        if (w.finishing) {
          if (allowFinishing) {
            if (epic.state === "stopped") this.wrapping.add(t);
            return;
          }
          throw Error("작업 마무리 중입니다");
        }
        await this.port.stop(link);
        if (this.port.worker(link)?.live) throw Error("세션 종료 확인 필요");
      }),
    );
    const failure = results.find((r) => r.status === "rejected");
    if (failure) throw failure.reason;
  }
  private cancel(epic: Epic) {
    this.opening.cancel(epic);
    this.jobs.get(epic.id)?.abort();
    this.jobs.delete(epic.id);
    for (const [key, timer] of this.timers)
      if (key === epic.id || key.startsWith(epic.id + "/")) {
        clearTimeout(timer);
        this.timers.delete(key);
      }
  }
  private log(
    epic: Epic,
    by: EpicEntry["by"],
    kind: string,
    text: string,
    reason = "",
    task = "",
  ) {
    const entry: EpicEntry = {
      time: new Date().toISOString(),
      by,
      kind,
      text: text.slice(0, 4000),
      reason: reason.slice(0, 6000),
      ...(task && { task }),
    };
    epic.log.push(entry);
    epic.log.splice(0, epic.log.length - LOG);
    return entry;
  }
  private commit(epic: Epic) {
    // A replaced manager no longer owns the file.
    if (!this.active) return;
    this.store.save(epic);
    this.port.changed();
    this.poke();
  }
}
