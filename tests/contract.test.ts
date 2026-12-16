import { test, expect, vi, afterEach } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { contract } from "../src/shared";
import { Memory } from "../src/main/memory";
import { Session } from "../src/main/session";
import { verify, feedback, summary } from "../src/main/verify";
import { LIMIT } from "../src/main/goal";
afterEach(() => vi.useRealTimers());
const dir = () => mkdtempSync(tmpdir() + "/molt-");

test("contract normalizes lines and rejects unsafe commands", () => {
  expect(
    contract({ criteria: "- 버튼이 보인다\n\n2) 테스트 통과", checks: "npm test\n" }),
  ).toEqual({ criteria: ["버튼이 보인다", "테스트 통과"], checks: ["npm test"] });
  expect(contract(undefined)).toEqual({ criteria: [], checks: [] });
  expect(() => contract({ checks: ["echo a\u0007"] })).toThrow("한 줄");
});

test("the agreed contract travels with the goal into the handoff", () => {
  const root = dir();
  const m = new Memory(root, "project");
  m.start("goal one", { criteria: ["A works"], checks: ["npm test"] });
  expect(m.contract).toEqual({ criteria: ["A works"], checks: ["npm test"] });
  const text = m.handoff();
  expect(text).toContain("- A works");
  expect(text).toContain("Moltloop runs each");
  expect(text).toContain("- npm test");
  // A later goal without a contract does not inherit the old one.
  m.start("goal two");
  expect(m.contract).toEqual({ criteria: [], checks: [] });
  expect(new Memory(root, "project").task).toBe(2);
});

test("verify stops at the first failing command and reports its output", async () => {
  const root = dir();
  writeFileSync(root + "/marker", "x");
  const results = await verify(
    root,
    ["test -f marker", "echo broken >&2; exit 3", "echo never"],
    new AbortController().signal,
    () => {},
  );
  expect(results.map((r) => r.ok)).toEqual([true, false]);
  expect(results[1].code).toBe(3);
  expect(results[1].tail).toContain("broken");
  expect(summary(results)).toMatch(/✓ test -f marker .* ✗ echo broken/);
  const text = feedback(results, [
    "test -f marker",
    "echo broken >&2; exit 3",
    "echo never",
  ]);
  expect(text).toContain("FAIL echo broken");
  expect(text).toContain("NOT RUN echo never");
  expect(text).toContain("Do not weaken");
});

test("a check that runs too long or is aborted fails", async () => {
  const root = dir();
  const slow = await verify(
    root,
    ["sleep 5"],
    new AbortController().signal,
    () => {},
    200,
  );
  expect(slow[0].ok).toBe(false);
  expect(slow[0].tail).toContain("시간 초과");
  const job = new AbortController();
  setTimeout(() => job.abort(), 100);
  const stopped = await verify(root, ["sleep 5"], job.signal, () => {});
  expect(stopped[0].ok).toBe(false);
});

function session(checks: string[]) {
  const root = dir();
  const m = new Memory(dir(), root);
  m.start("goal", { criteria: ["done"], checks });
  const s = new Session(
    m,
    () => {},
    () => {},
  );
  s.root = root;
  s.suggest = false;
  s.pty = { write: () => {} } as never;
  s.waiting = false;
  s.connect();
  return s;
}

test("DONE is accepted only after the agreed checks pass", async () => {
  const s = session(["true", "true"]);
  const pending = s.hook({ event: "Stop", last: "DONE: all good" });
  expect(s.running).toBe(true);
  expect(await pending).toEqual({});
  expect(s.running).toBe(false);
  expect(s.status).toBe("완료 · 검증 명령 통과");
  expect(s.memory.history()).toContain("검증 통과");
});

test("a failing check sends Claude back to work with the failure", async () => {
  const s = session(["echo nope; exit 1"]);
  const r = (await s.hook({ event: "Stop", last: "DONE: trust me" })) as {
    decision?: string;
    reason?: string;
  };
  expect(r.decision).toBe("block");
  expect(r.reason).toContain("nope");
  expect(s.count).toBe(1);
  expect(s.running).toBe(true);
  expect(s.status).toContain("검증 실패 · 수정 지시 1/");
  expect(s.memory.history()).toContain("검증 실패");
  // At the unattended limit it waits for the person instead.
  s.count = LIMIT;
  expect(await s.hook({ event: "Stop", last: "DONE: again" })).toEqual({});
  expect(s.status).toBe("검증 실패 · 사용자 확인 필요");
  expect(s.reason).toContain("echo nope");
});

test("cancelling the Stop hook stops the running check", async () => {
  const s = session(["sleep 5"]);
  const gone = new AbortController();
  const pending = s.hook({ event: "Stop", last: "DONE: x" }, gone.signal);
  setTimeout(() => gone.abort(), 100);
  expect(await pending).toEqual({});
  expect(s.status).toBe("검증 중단 · 입력 대기");
  expect(s.running).toBe(false);
});

test("goals without checks keep the previous behaviour", () => {
  const s = session([]);
  expect(s.hook({ event: "Stop", last: "DONE: ok" })).toEqual({});
  expect(s.status).toMatch(/^완료 보고 · 검증 결과 검토/);
});

test("a goal whose last turn completed reads as finished", () => {
  const m = new Memory(dir(), "project");
  m.start("goal", { criteria: ["done"], checks: ["true"] });
  m.record("instruction", "do it");
  expect(m.finished).toBe("");
  m.record("state", "완료 · 검증 명령 통과 · 추천 없음 · 입력 대기");
  m.record("verification", "버전 abc 적용 · 사용자 확인 대기");
  expect(m.finished).toBe("완료 · 검증 명령 통과");
  // A later instruction reopens it.
  m.record("instruction", "one more thing");
  expect(m.finished).toBe("");
  m.record("state", "검증 실패 · 사용자 확인 필요");
  expect(m.finished).toBe("");
  m.record("state", "검증 결과 검토 · 명령 통과 · 추천 프롬프트 대기");
  expect(m.finished).toBe("검증 결과 검토 · 명령 통과");
  // A new goal starts unfinished.
  m.start("next");
  expect(m.finished).toBe("");
});
