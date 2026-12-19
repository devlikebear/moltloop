import { test, expect, vi, beforeEach } from "vitest";
const evaluate = vi.fn();
const propose = vi.fn();
vi.mock("../src/main/replay", () => ({ evaluate: (s: string) => evaluate(s) }));
vi.mock("../src/main/claude", () => ({
  propose: (s: string, signal: AbortSignal) => propose(s, signal),
}));
import { PolicyLab } from "../src/main/demo";

const report = (score: number) => ({ score, valid: score === 4 });
function make(running = false) {
  let source = "before";
  const history: string[] = [];
  const policy = {
    read: () => source,
    apply: (b: string, a: string) => {
      history.push(b);
      source = a;
    },
    undo: () => {
      source = history.pop() ?? source;
    },
  };
  const records: string[] = [];
  const lab = new PolicyLab(policy as never, {
    running: () => running,
    record: (t) => records.push(t),
    refresh: () => {},
  });
  return { lab, records, source: () => source };
}
beforeEach(() => {
  evaluate.mockReset();
  propose.mockReset();
});

test("score reports the baseline and stops", async () => {
  evaluate.mockResolvedValue(report(3));
  const { lab } = make();
  await lab.run("score");
  expect(lab.score).toBe("3/4");
  expect(lab.candidate).toBeUndefined();
  expect(lab.busy).toBe(false);
  expect(propose).not.toHaveBeenCalled();
});

test("fix → apply → undo", async () => {
  evaluate.mockImplementation(async (s: string) =>
    report(s === "after" ? 4 : 3),
  );
  propose.mockResolvedValue("after");
  const { lab, records, source } = make();
  await lab.run("fix");
  expect(lab.candidate).toEqual({ before: "before", after: "after" });
  expect(lab.score).toContain("회귀 없음");
  expect(lab.pending).toBe(true);
  expect(lab.diff()).toContain("+after");
  await lab.run("apply");
  expect(source()).toBe("after");
  expect(lab.candidate).toBeUndefined();
  expect(lab.score).toBe("적용 완료 · 4/4");
  expect(records).toHaveLength(2);
  await lab.run("undo");
  expect(source()).toBe("before");
  expect(lab.score).toBe("복원 완료");
});

test("discard drops the candidate", async () => {
  evaluate.mockImplementation(async (s: string) =>
    report(s === "after" ? 4 : 3),
  );
  propose.mockResolvedValue("after");
  const { lab } = make();
  await lab.run("fix");
  await lab.run("discard");
  expect(lab.candidate).toBeUndefined();
  expect(lab.score).toBe("폐기 완료");
});

test("apply rolls back when re-validation fails", async () => {
  evaluate
    .mockResolvedValueOnce(report(3))
    .mockResolvedValueOnce(report(4))
    .mockResolvedValueOnce(report(2));
  propose.mockResolvedValue("after");
  const { lab, source } = make();
  await lab.run("fix");
  await expect(lab.run("apply")).rejects.toThrow("재검증 실패");
  expect(source()).toBe("before");
  expect(lab.busy).toBe(false);
});

test("abort while Claude writes shows 수정 중단", async () => {
  evaluate.mockResolvedValue(report(3));
  propose.mockImplementation(
    (_: string, signal: AbortSignal) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(Error("aborted"))),
      ),
  );
  const { lab } = make();
  const run = lab.run("fix");
  await vi.waitFor(() => expect(propose).toHaveBeenCalled());
  lab.abort();
  await expect(run).rejects.toThrow("aborted");
  expect(lab.score).toBe("수정 중단");
  expect(lab.busy).toBe(false);
});

test("a rejected proposal shows 수정 실패, not 수정 중단", async () => {
  evaluate.mockImplementation(async (s: string) => report(s === "bad" ? 2 : 3));
  propose.mockResolvedValue("bad");
  const { lab } = make();
  await expect(lab.run("fix")).rejects.toThrow("검증을 통과하지 못했습니다");
  expect(lab.score).toBe("수정 실패");
  expect(lab.candidate).toBeUndefined();

  propose.mockRejectedValue(Error("claude down"));
  await expect(lab.run("fix")).rejects.toThrow("claude down");
  expect(lab.score).toBe("수정 실패");
});

test("busy guard rejects concurrent runs and a running session", async () => {
  let release!: () => void;
  evaluate.mockImplementation(
    () => new Promise((r) => (release = () => r(report(3)))),
  );
  const { lab } = make();
  const first = lab.run("score");
  expect(lab.busy).toBe(true);
  await expect(lab.run("score")).rejects.toThrow("진행 중인 작업");
  release();
  await first;
  expect(lab.busy).toBe(false);
  await expect(make(true).lab.run("score")).rejects.toThrow("진행 중인 작업");
});
