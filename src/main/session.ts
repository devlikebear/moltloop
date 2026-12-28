import { createServer } from "node:net";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { checkFolder } from "./epic-trust";
import type { FolderTrust } from "../epic";
import { spawn, type IPty } from "node-pty";
import { agentOf } from "./provider";
import { Memory } from "./memory";
import { decide } from "../policy/retry";
import { createHash } from "node:crypto";
import { automatic, LIMIT, next, retryDelay } from "./goal";
import { verify, summary, feedback } from "./verify";
import {
  inspect,
  label,
  rules,
  tidy,
  feedback as unfinished,
  type Report,
  type Workspace,
} from "./finish";
import { approval, external } from "./finish";
import type { Result } from "./candidate";
import { REMOTE_DENY } from "../epic";
import { evidence, landed, publish, remoteBase, reverified } from "./publish";
import {
  PUBLICATION_STEPS,
  validateRemote,
  type Finish,
  type Mood,
} from "../shared";
// Status suffix while Claude Code's suggested next prompt is being offered.
const AWAITING = " · 추천 프롬프트 대기";
const STARTING = "시작 중 · 터미널 확인";
const BACKGROUND = "백그라운드 작업 대기";
const protocol =
  "Work toward the current goal. Verify end to end with your native tools when requested. End with a line DONE: followed by evidence only when verified, or BLOCKED: followed by the required user action. Otherwise describe progress. Never approve your own permissions.";
export { settings } from "./provider";
// The status once Claude's session is gone. A finished goal keeps how it ended,
// so an unverified one does not turn into a plain completion. Not a method: the
// terminal's owner may be a Session of an older version after a rollback.
export const ended = (finished: string) =>
  finished ? finished + " · 세션 종료" : "세션 종료 · 이어가기 가능";
export class Session {
  // PTY and hook listeners survive a manager swap. Only the recipient changes.
  private channel: { owner: Session } = { owner: this };
  adopt(old: Session) {
    this.channel = old.channel;
    this.pty = old.pty;
    this.auto = old.auto;
    this.suggest = old.suggest ?? true;
    this.dirty = old.dirty ?? false;
    this.interrupted = old.interrupted ?? false;
    this.count = old.count;
    this.status = old.status;
    this.settled =
      old.settled ??
      (old.status.endsWith(AWAITING) // a Session from before this field
        ? old.status.slice(0, -AWAITING.length)
        : old.status);
    this.waiting = old.waiting;
    this.running = old.running;
    this.sending = false;
    this.reason = old.reason;
    this.halted = old.halted ?? "";
    this.failures = [...old.failures];
    this.root = old.root;
    // Timers belong to the old manager. Re-arm the pending step here.
    const pending = old.pending?.kind;
    const failure = old.failure;
    old.cancel?.();
    if (pending === "offer") this.offer();
    else if (pending === "retry" && failure) this.retry(failure);
  }
  connect() {
    this.channel.owner = this;
  }
  private failures: string[] = [];
  pty?: IPty;
  root = "";
  // Running the agreed verification commands after a DONE.
  private checking?: AbortController;
  private closing?: AbortController;
  // What runs the goal. Kept in the goal's record, so a manager swap and a
  // restart both find it there.
  get provider() {
    return this.memory.provider;
  }
  private get agent() {
    return agentOf(this.provider);
  }
  get finishing() {
    return !!this.closing;
  }
  get locked() {
    return !!this.checking || this.finishing;
  }
  requireApproval() {
    const { contract, workspace } = this.memory;
    validateRemote(contract);
    if (
      !workspace?.repo ||
      workspace.approval !== approval(workspace, contract)
    )
      throw Error("현재 검증 정책으로 새 목표를 승인하세요");
  }
  resumePublication() {
    const policy = this.policy();
    if (
      !policy ||
      !this.memory.publication ||
      this.pty ||
      this.running ||
      this.locked
    )
      throw Error("재개할 마무리 작업이 없습니다");
    this.requireApproval();
    void this.close(policy, this.memory.publication.head);
  }

  // Stop the session's own work: pending input and running verification.
  halt() {
    this.cancel();
    this.closing?.abort();
    this.checking?.abort();
    this.checking = undefined;
  }
  // The person's choice. Boundaries (DONE, BLOCKED, limit) no longer turn it
  // off; they only end the current unattended run.
  auto = true;
  // Submit Claude Code's own suggested next prompt after a verified turn.
  suggest = true;
  // Printable keys typed in the terminal since the last submitted prompt.
  dirty = false;
  // Esc or Ctrl+C typed during a turn: the person stopped it on purpose.
  interrupted = false;
  private pending?: {
    kind: "offer" | "retry";
    timer: ReturnType<typeof setTimeout>;
  };
  // Set while Moltloop itself types a prompt, so the next UserPromptSubmit is
  // counted as an unattended step instead of a person's instruction.
  private self = false;
  private failure?: { error: string; attempt: number };
  static offerDelay = 3000;
  static offerTries = 6;
  // Documented: Right arrow places the grey suggestion, Enter submits it.
  // Both are no-ops on an empty input without a suggestion.
  static acceptKeys = ["\x1b[C", "\r"];
  cancel() {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = undefined;
    this.self = false;
  }
  // Keystrokes from the terminal view. Escape sequences (focus reports,
  // terminal replies, arrows) are not typing, except a bare Esc.
  typed(data: string) {
    if (data === "\x1b" || data === "\x03") {
      if (this.running) this.interrupted = true;
      this.cancel();
      this.failure = undefined;
      return;
    }
    if (data.startsWith("\x1b")) return;
    this.cancel();
    if (!/^[\r\n]+$/.test(data)) this.dirty = true;
  }
  private live(term: IPty) {
    return (
      this.channel.owner === this &&
      this.pty === term &&
      !this.waiting &&
      !this.running &&
      !this.sending &&
      !this.dirty &&
      this.auto &&
      this.count < LIMIT
    );
  }
  private offer() {
    this.cancel();
    const term = this.pty;
    if (!term || !this.suggest) return;
    const attempt = (tries: number) => {
      if (!this.live(term) || !this.suggest) return this.cancel();
      if (tries >= Session.offerTries) {
        this.cancel();
        // Keep the outcome in view: the work is done, only the
        // unattended next step is missing.
        this.status = this.settled + " · 추천 없음 · 입력 대기";
        this.refresh();
        return;
      }
      const [place, submit] = Session.acceptKeys;
      this.self = true;
      term.write(place);
      this.pending = {
        kind: "offer",
        timer: setTimeout(() => {
          if (!this.live(term)) return this.cancel();
          term.write(submit);
          this.pending = {
            kind: "offer",
            timer: setTimeout(() => attempt(tries + 1), Session.offerDelay),
          };
        }, 150),
      };
    };
    this.pending = {
      kind: "offer",
      timer: setTimeout(() => attempt(0), Session.offerDelay),
    };
  }
  // Type a continuation prompt after an API failure or a missed Stop event.
  private retry(failure: { error: string; attempt: number }) {
    this.cancel();
    const term = this.pty;
    const delay = retryDelay(failure.error, failure.attempt);
    if (!term || delay === undefined || !this.auto || this.count >= LIMIT) {
      this.failure = undefined;
      return false;
    }
    this.failure = failure;
    this.status =
      "API 오류 (" +
      failure.error +
      ") · " +
      Math.round(delay / 1000) +
      "초 후 재시도 " +
      (failure.attempt + 1) +
      "/3";
    this.pending = {
      kind: "retry",
      timer: setTimeout(() => {
        this.pending = undefined;
        if (!this.live(term)) return;
        const [value, submit] = this.agent.keys(
          "Continue the current goal. The previous turn ended with an API error (" +
            failure.error +
            "). Check the actual state first.",
          false,
        );
        this.self = true;
        term.write(value);
        setTimeout(() => {
          if (this.live(term)) term.write(submit);
          else this.cancel();
        }, 120);
      }, delay),
    };
    return true;
  }
  count = 0;
  status = "준비";
  // The completion status a review settled on, before the suffix for the
  // unattended next step; the offer builds its outcome from it.
  settled = "";
  waiting = false;
  running = false;
  sending = false;
  reason = "";
  // Why it stopped by itself before the goal was reached, for the epic the
  // goal is part of; "" while it goes on or the person holds it.
  halted = "";
  // An unattended step is scheduled: a suggested prompt or a retry.
  get scheduled() {
    return !!this.pending;
  }
  // Has not reported in yet: it may ask whether to trust the folder.
  get starting() {
    return this.waiting && this.status === STARTING;
  }
  get mood(): Mood {
    if (this.starting) return "starting";
    if (this.waiting || this.reason) return "attention";
    if (
      this.running ||
      this.pending?.kind === "retry" ||
      this.status === BACKGROUND
    )
      return "working";
    if (this.memory.finished) return "done";
    if (this.pty) return "input";
    return this.memory.goal ? "paused" : "ready";
  }
  // The person ends the session. It can be resumed later.
  stop() {
    this.auto = false;
    this.reason = "";
    this.halt();
    if (!this.finishing) this.pty?.kill();
  }
  async toggleAuto() {
    if (this.auto) this.cancel();
    else {
      await this.send(
        "Continue the current goal and verify remaining work.",
        false,
      );
      this.count = 0;
    }
    this.auto = !this.auto;
  }
  toggleSuggest() {
    this.suggest = !this.suggest;
    if (!this.suggest) this.cancel();
  }
  // A response ended with DONE or BLOCKED, or the goal finished by its wrap-up
  // policy: what it left, for this app to update itself from.
  onBoundary?: (result: Result) => void;
  // Time for the Stop hook's answer to reach Claude Code before a finished
  // goal's session is closed and its worktree removed.
  static closeDelay = 500;
  // The current goal's wrap-up policy and worktree, when it has one.
  policy() {
    const { finish } = this.memory.contract;
    const ws = this.memory.workspace;
    return finish && ws ? { finish, ws } : undefined;
  }
  constructor(
    public memory: Memory,
    private refresh: () => void,
    private output: (text: string) => void,
  ) {}
  hook(
    e: {
      event: string;
      prompt?: string;
      last?: string;
      notice?: string;
      tool?: string;
      error?: string;
      background?: number;
    },
    signal?: AbortSignal,
  ): object | Promise<object> {
    if (this.finishing || this.checking) return {};
    if (!this.agent.events.includes(e.event)) return {};
    let response = {};
    switch (e.event) {
      case "SessionStart":
        this.waiting = false;
        this.status = "세션 연결";
        response = {
          hookSpecificOutput: {
            hookEventName: "SessionStart",
            additionalContext: this.memory.handoff() + "\n" + protocol,
          },
        };
        break;
      case "UserPromptSubmit": {
        const mine = this.self;
        this.cancel();
        this.waiting = false;
        this.running = true;
        this.interrupted = false;
        this.dirty = false;
        this.reason = this.halted = "";
        this.status = "작업 중";
        if (mine) {
          // Moltloop typed this prompt: one more unattended step.
          this.count++;
          this.status = "자동 진행 " + this.count + "/" + LIMIT;
          this.memory.record("state", this.status);
        } else if (!automatic(e.prompt)) {
          // A person gave a new instruction: a fresh unattended budget.
          this.count = 0;
          this.failure = undefined;
        }
        if (e.prompt) this.memory.record("instruction", e.prompt);
        break;
      }
      case "PostToolUse":
        this.waiting = false;
        this.failure = undefined;
        this.status = "작업 중 · " + e.tool;
        this.memory.record("tool", e.tool ?? "?");
        break;
      case "PermissionRequest":
        this.cancel();
        this.waiting = true;
        this.status = "권한 확인 필요";
        break;
      case "Notification":
        if (e.notice === "permission_prompt") {
          this.cancel();
          this.waiting = true;
          this.status = "권한 확인 필요";
        } else if (e.notice === "idle_prompt" && this.running) {
          // Claude has waited for input about a minute, but no Stop arrived:
          // the turn was interrupted or the Stop hook was lost.
          this.running = false;
          this.waiting = false;
          if (this.interrupted) {
            this.interrupted = false;
            this.status = "사용자 중단 · 입력 대기";
          } else if (!this.retry({ error: "unknown", attempt: 0 }))
            this.status = this.halted = "응답 종료 · 입력 대기";
        }
        break;
      case "StopFailure": {
        this.running = false;
        this.waiting = false;
        const error = e.error || "unknown";
        this.memory.record("state", "API 오류 · " + error);
        const attempt =
          this.failure?.error === error ? this.failure.attempt + 1 : 0;
        if (!this.retry({ error, attempt })) {
          this.status = "중단 · 확인 필요 (" + error + ")";
          this.reason = "API 오류로 중단됐습니다 (" + error + ")";
          this.halted = this.reason;
        }
        break;
      }
      case "Stop": {
        this.cancel();
        this.waiting = false;
        this.running = false;
        this.interrupted = false;
        this.failure = undefined;
        const last = e.last ?? "";
        if (last) this.memory.record("progress", last);
        const action = next(last, this.auto, this.count, e.background);
        if (action === "background") {
          this.status = BACKGROUND;
        } else if (action === "continue") {
          this.running = true;
          this.count++;
          this.status = "후속 지시 " + this.count + "/" + LIMIT;
          this.failures.push(
            createHash("sha256").update(last.trim()).digest("hex"),
          );
          const strategy =
            decide(this.failures) === "replan"
              ? "Change approach. The last three attempts repeated the same result. Identify a different fix before proceeding. "
              : "";
          const reason =
            strategy +
            "Continue the remaining work for this goal and the latest user instruction: " +
            this.memory.goal +
            "\n" +
            protocol;
          this.memory.record("state", strategy + this.status);
          response = { decision: "block", reason };
        } else if (
          action === "review" &&
          (this.memory.contract.checks.length || this.policy())
        ) {
          const pending = this.check(signal);
          this.refresh();
          return pending;
        } else this.settle(action, last);
        break;
      }
    }
    this.refresh();
    return response;
  }
  private settle(action: "paused" | "blocked" | "review", last: string) {
    const settled = {
      paused: this.auto ? "자동 진행 한도 · 입력 대기" : "일시 정지",
      blocked: "사용자 확인 필요",
      // With agreed checks, Moltloop verified the DONE itself; without them
      // only Claude's report backs it.
      review: this.memory.contract.checks.length
        ? "완료 · 검증 명령 통과"
        : "완료 보고 · 미검증",
    }[action];
    this.status = settled;
    this.reason =
      action === "blocked"
        ? (last.match(/^BLOCKED:[ \t]*(.+)$/m)?.[1] ?? "")
        : "";
    this.halted =
      action === "blocked"
        ? "BLOCKED: " + this.reason
        : action === "paused" && this.auto
          ? settled
          : "";
    if (action !== "paused")
      this.onBoundary?.({ done: action === "review", finish: "off" });
    if (action === "review") {
      this.settled = settled;
      this.memory.finish(settled);
    }
    if (
      action === "review" &&
      this.agent.suggests &&
      this.suggest &&
      this.auto
    ) {
      if (this.count < LIMIT) {
        this.status += AWAITING;
        this.offer();
      } else this.status += " · 자동 진행 한도";
    }
    this.memory.record("state", this.status);
  }
  // Claude wrote DONE: run the agreed commands, then the wrap-up inspection,
  // before accepting it. The Stop hook stays open meanwhile, so Claude's turn
  // has not ended yet.
  private async check(signal?: AbortSignal): Promise<object> {
    const { checks } = this.memory.contract;
    const policy = this.policy();
    const job = new AbortController();
    this.checking?.abort();
    this.checking = job;
    const stop = () => job.abort();
    signal?.addEventListener("abort", stop, { once: true });
    this.running = true;
    const interrupted = () => {
      this.running = false;
      this.status = "검증 중단 · 입력 대기";
      this.memory.record("state", this.status);
      return {};
    };
    try {
      let head: string | undefined,
        base = "";
      const guard = async () => {
        if (!policy) return;
        if (this.root !== policy.ws.path) throw Error("검증 경로 불일치");
        const report = await inspect(policy.ws, policy.finish);
        if (!report.ok || !report.head) throw Error(report.problems.join("\n"));
        if (head && head !== report.head) throw Error("검증 중 HEAD 변경");
        head = report.head;
      };
      if (policy) {
        if (external(policy.finish)) this.requireApproval();
        await guard();
        if (external(policy.finish)) base = await remoteBase(policy.ws, head!);
      }
      if (checks.length) {
        const results = await verify(
          this.root,
          checks,
          job.signal,
          (c, i) => {
            this.status =
              "검증 중 · " + c + " (" + (i + 1) + "/" + checks.length + ")";
            this.refresh();
          },
          undefined,
          undefined,
          policy ? guard : undefined,
        );
        if (job.signal.aborted) return interrupted();
        const passed =
          results.length === checks.length && results.every((r) => r.ok);
        this.memory.record(
          "verification",
          (passed ? "검증 통과 · " : "검증 실패 · ") + summary(results),
        );
        if (!passed) {
          const failed = results.find((r) => !r.ok)!;
          return this.reject(
            "검증 실패",
            "검증 실패: " + failed.command,
            feedback(results, checks),
          );
        }
      }
      if (!policy) {
        this.running = false;
        this.settle("review", "");
        return {};
      }
      this.status = "마무리 확인 중 · " + label(policy.finish);
      this.refresh();
      let report: Report;
      try {
        report = await inspect(policy.ws, policy.finish);
      } catch (e) {
        report = { ok: false, problems: [(e as Error).message], facts: [] };
      }
      if (job.signal.aborted) return interrupted();
      this.memory.record(
        "verification",
        (report.ok ? "마무리 확인 통과 · " : "마무리 확인 실패 · ") +
          [...report.facts, ...report.problems.map((p) => p.split("\n")[0])]
            .join(" · ")
            .slice(0, 1000),
      );
      if (!report.ok)
        return this.reject(
          "마무리 미완료",
          "마무리 미완료: " + report.problems[0].split("\n")[0].slice(0, 200),
          unfinished(report, policy.finish),
        );
      if (!head || head !== report.head) throw Error("검증 중 HEAD 변경");
      this.memory.record("verification", "HEAD " + head);
      if (external(policy.finish)) {
        this.memory.savePublication(
          reverified(this.memory.publication, head, base),
        );
      }
      void this.close(policy, head);
      return {};
    } catch (e) {
      if (job.signal.aborted) return interrupted();
      const why = (e as Error).message;
      return this.reject(
        "마무리 미완료",
        why,
        unfinished(
          { ok: false, problems: [why], facts: [] },
          policy?.finish ?? "off",
        ),
      );
    } finally {
      signal?.removeEventListener("abort", stop);
      if (this.checking === job) this.checking = undefined;
      this.refresh();
    }
  }
  // A DONE that was not accepted: send Claude back with the reason while the
  // unattended budget lasts, otherwise wait for the person.
  private reject(kind: string, reason: string, instructions: string) {
    if (this.auto && this.count < LIMIT) {
      this.count++;
      this.status = kind + " · 수정 지시 " + this.count + "/" + LIMIT;
      this.memory.record("state", this.status);
      return { decision: "block", reason: instructions };
    }
    this.running = false;
    this.status = kind + " · 사용자 확인 필요";
    this.reason = reason;
    this.halted = kind + " · " + reason;
    this.memory.record("state", this.status);
    return {};
  }
  // The wrap-up inspection passed: end Claude's session, then integrate and
  // remove the goal's worktree and branches. Only then is the goal finished.
  private async close(
    { finish, ws }: { finish: Finish; ws: Workspace },
    head: string,
  ) {
    const job = new AbortController();
    this.closing = job;
    this.cancel();
    this.running = true;
    this.status = "마무리 정리 중";
    this.memory.record("state", this.status);
    this.refresh();
    await new Promise((resolve) => setTimeout(resolve, Session.closeDelay));
    const term = this.pty;
    let cleaning = false;
    try {
      if (term)
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(Error("세션 종료 확인 필요")),
            5000,
          );
          term.onExit(() => {
            clearTimeout(timer);
            resolve();
          });
          term.kill();
        });
      if (this.pty === term) this.pty = undefined;
      this.waiting = false;
      job.signal.throwIfAborted();
      const { publication, contract } = this.memory;
      if (external(finish)) {
        this.requireApproval();
        if (!publication) throw Error("검증 기록 없음");
        if (publication.step !== "done") {
          await publish(
            ws,
            finish,
            contract.tag,
            publication,
            (state) => {
              this.memory.savePublication(state);
              this.status = PUBLICATION_STEPS[state.step];
              this.refresh();
            },
            job.signal,
          );
        }
      }
      job.signal.throwIfAborted();
      cleaning = true;
      this.status = "마무리 정리 중";
      this.refresh();
      const notes = await tidy(ws, finish, head);
      if (this.memory.publication?.number)
        notes.push("PR #" + this.memory.publication.number);
      if (contract.tag) notes.push(contract.tag);
      this.status = [
        "완료",
        label(finish),
        ...(contract.checks.length ? [] : ["미검증"]),
        "정리 완료",
        ...notes,
      ].join(" · ");
      this.reason = "";
      this.memory.record(
        "verification",
        "마무리 정리 · 워크트리와 브랜치 " + ws.branch + " 삭제",
      );
      this.memory.record(
        "verification",
        evidence(ws, head, this.memory.publication, contract.tag),
      );
      this.memory.finish(this.status);
      this.memory.record("state", this.status);
      this.running = false;
      const { merge, number } = this.memory.publication ?? {};
      this.onBoundary?.({
        done: true,
        finish,
        // What was merged, or else the commit that was verified.
        commit: merge ?? head,
        ...(number ? { pr: number, repo: ws.repo } : {}),
      });
    } catch (e) {
      const why = (e as Error).message.split("\n")[0].slice(0, 200);
      this.status = [
        cleaning ? "마무리 정리 실패" : "마무리 중단",
        ...landed(this.memory.publication, this.memory.contract.tag),
        "사용자 확인 필요",
      ].join(" · ");
      this.reason = (cleaning ? "정리 실패: " : "") + why;
      this.halted = this.status + " · " + why;
      // What a command printed is shown, not recorded. A SyntaxError quotes
      // the output it could not read.
      const printed =
        e instanceof SyntaxError || (e as { printed?: boolean }).printed;
      this.memory.record(
        "state",
        this.status + " · " + (printed ? "명령 실패" : why),
      );
    } finally {
      this.closing = undefined;
      this.running = false;
      this.refresh();
    }
  }
  // The person's pre-approved rules plus those the approved policy implies.
  allowed() {
    const policy = this.policy();
    return [
      ...new Set([
        ...(external(policy?.finish) ? [] : this.memory.contract.allow),
        ...(policy ? rules(policy.ws, policy.finish) : []),
      ]),
    ];
  }
  async open(root: string, resume: boolean, trust?: FolderTrust[]) {
    const { agent } = this;
    const file = agent.binary();
    if (!file) throw Error(agent.missing);
    if (this.pty) throw Error("실행 중입니다");
    const dir = mkdtempSync("/tmp/molt-"),
      path = join(dir, "events"),
      // The hook runs from this session's private folder, not the folder the
      // app was started in: a packaged app starts in "/" and has no scripts.
      hook = join(dir, "hook.mts");
    writeFileSync(hook, __HOOK_SOURCE__, { mode: 0o600 });
    const channel = this.channel;
    const server = createServer((socket) => {
      let data = "";
      // The CLI cancelled the hook (Esc, timeout): stop its work.
      const gone = new AbortController();
      socket.on("close", () => gone.abort());
      socket.on("error", () => {});
      socket.on("data", (part) => {
        data += part;
        if (data.endsWith("\n")) {
          Promise.resolve()
            .then(() => channel.owner.hook(JSON.parse(data), gone.signal))
            .then(
              (r) => socket.end(JSON.stringify(r)),
              () => socket.end("{}"),
            );
        }
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, resolve);
    });
    this.halt();
    this.root = root;
    this.failures = [];
    this.auto = true;
    this.count = 0;
    this.dirty = false;
    this.interrupted = false;
    this.failure = undefined;
    this.status = STARTING;
    this.waiting = true;
    this.reason = this.halted = "";
    this.running = false;
    const cleanup = () =>
      server.close(() => {
        try {
          rmSync(dir, { recursive: true, force: true });
        } catch {}
      });
    try {
      const ws = this.policy()?.ws;
      const { args, env } = await agent.launch({
        trustedRoot: trust ? root : undefined,
        tuning: this.memory.tuning,
        hook,
        socket: path,
        allow: this.allowed(),
        // An epic's task publishes nothing, whatever the person's own
        // settings allow.
        deny: this.memory.brief ? REMOTE_DENY : [],
        prompt: resume
          ? "Resume the current goal from the Moltloop context. Check actual files first."
          : "Work on the current goal supplied by Moltloop. If context is unavailable respond BLOCKED: missing goal.",
        workspace: this.policy()?.ws,
      });
      if (trust) {
        checkFolder(ws?.root ?? root, trust);
        if (
          realpathSync(root) !== root ||
          (ws &&
            (ws.path !== root ||
              !root.startsWith(ws.root + "/.moltloop/worktrees/")))
        )
          throw Error("승인 범위를 벗어난 작업 폴더입니다");
      }
      const term = spawn(file, args, {
        cwd: root,
        name: "xterm-256color",
        cols: 100,
        rows: 24,
        env: { ...process.env, ...env, TERM: "xterm-256color" },
      });
      this.pty = term;
      term.onData((data) => channel.owner.output(data));
      term.onExit(() => {
        cleanup();
        const owner = channel.owner;
        if (owner.pty !== term) return;
        if (owner.finishing) {
          owner.pty = undefined;
          return;
        }
        owner.halt();
        owner.running = false;
        owner.waiting = false;
        owner.pty = undefined;
        owner.status = ended(owner.memory.finished);
        owner.refresh();
      });
    } catch (err) {
      cleanup();
      this.waiting = false;
      this.status = ended(this.memory.finished);
      throw err;
    }
  }
  async send(text: string, now: boolean) {
    const term = this.pty;
    if (this.locked) throw Error("검증·마무리 중입니다");
    if (!term || this.waiting)
      throw Error("터미널에서 먼저 권한 요청을 확인하세요");
    const [value, submit] = this.agent.keys(text, now);
    if (this.sending) throw Error("이전 입력을 전송 중입니다");
    this.cancel();
    this.sending = true;
    try {
      term.write(value);
      await new Promise((resolve) => setTimeout(resolve, this.agent.pause));
      if (this.channel.owner !== this || this.pty !== term || this.waiting)
        throw Error("전송을 확인할 수 없습니다. 터미널을 확인하세요");
      term.write(submit);
      this.halted = "";
    } finally {
      this.sending = false;
      this.refresh();
    }
  }
}
