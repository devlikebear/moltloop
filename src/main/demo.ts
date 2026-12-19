import { createPatch } from "diff";
import { propose } from "./claude";
import { evaluate } from "./replay";
import type { Promotion } from "./promote";
export type LabAction = "score" | "fix" | "apply" | "discard" | "undo";
// The retry policy experiment: score the policy against the replay fixtures,
// let Claude propose a fix, then apply, discard or undo it.
export class PolicyLab {
  busy = false;
  score = "";
  candidate?: { before: string; after: string };
  private controller?: AbortController;
  // Claude is writing a fix: an error now means the fix failed or was aborted.
  private proposing = false;
  constructor(
    private policy: Promotion,
    private host: {
      running: () => boolean;
      record: (text: string) => void;
      refresh: () => void;
    },
  ) {}
  // An experiment is underway or waits for apply or discard.
  get pending() {
    return this.busy || !!this.candidate;
  }
  abort() {
    this.controller?.abort();
  }
  diff() {
    return this.candidate
      ? createPatch("retry.ts", this.candidate.before, this.candidate.after)
      : "";
  }
  async run(action: LabAction) {
    if (this.busy || this.host.running())
      throw Error("진행 중인 작업을 먼저 종료하세요");
    this.busy = true;
    this.host.refresh();
    try {
      if (action === "undo") {
        this.policy.undo();
        this.score = "복원 완료";
        return;
      }
      if (action === "apply" && this.candidate) {
        this.policy.apply(this.candidate.before, this.candidate.after);
        try {
          if (!(await evaluate(this.policy.read())).valid)
            throw Error("재검증 실패");
        } catch (e) {
          this.policy.undo();
          throw e;
        }
        this.candidate = undefined;
        this.score = "적용 완료 · 4/4";
        this.host.record(this.score);
        return;
      }
      if (action === "discard") {
        this.candidate = undefined;
        this.score = "폐기 완료";
        return;
      }
      const before = this.policy.read();
      const baseline = await evaluate(before);
      this.score = baseline.score + "/4";
      if (baseline.valid || action === "score") return;
      const controller = new AbortController();
      this.controller = controller;
      this.proposing = true;
      this.score += " · Claude 수정 중";
      this.host.refresh();
      const after = await propose(before, controller.signal);
      const report = await evaluate(after);
      if (controller.signal.aborted || !report.valid)
        throw Error("수정안이 모든 검증을 통과하지 못했습니다");
      this.candidate = { before, after };
      this.score = baseline.score + "/4 → 4/4 · 회귀 없음";
      this.host.record(this.score);
    } catch (e) {
      if (this.proposing)
        this.score = this.controller?.signal.aborted
          ? "수정 중단"
          : "수정 실패";
      throw e;
    } finally {
      this.proposing = false;
      this.controller = undefined;
      this.busy = false;
    }
  }
}
