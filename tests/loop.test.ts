import { log } from "./log";
import { test, expect, vi, beforeEach, afterEach } from "vitest";
import { Session } from "../src/main/session";
import { Memory } from "../src/main/memory";
import { next, retryDelay, automatic, LIMIT } from "../src/main/goal";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
function setup() {
  const m = new Memory(mkdtempSync(tmpdir() + "/molt-"), "example");
  m.start("goal");
  const s = new Session(
    m,
    () => {},
    () => {},
  );
  const writes: string[] = [];
  s.pty = { write: (d: string) => writes.push(d) } as never;
  s.waiting = false;
  s.connect();
  return { s, writes };
}
const user = (s: Session, prompt: string) =>
  s.hook({ event: "UserPromptSubmit", prompt });
// Let an accepted suggestion or retry reach Claude Code.
const submitted = (s: Session) =>
  s.hook({ event: "UserPromptSubmit", prompt: "suggested" });

test("background work and API errors are classified", () => {
  expect(next("partial", true, 0, 2)).toBe("background");
  expect(next("BLOCKED: login", true, 0, 2)).toBe("blocked");
  expect(retryDelay("server_error", 0)).toBe(15000);
  expect(retryDelay("server_error", 3)).toBeUndefined();
  expect(retryDelay("authentication_failed", 0)).toBeUndefined();
  expect(retryDelay("billing_error", 0)).toBeUndefined();
  expect(automatic("<task-notification>\n<task-id>1")).toBe(true);
  expect(automatic("commit this")).toBe(false);
});

test("a DONE boundary no longer switches automatic progress off", () => {
  const { s } = setup();
  s.suggest = false;
  s.hook({ event: "Stop", last: "DONE: tests pass" });
  expect(s.auto).toBe(true);
  // The next instruction from the person runs unattended again.
  user(s, "커밋해줘");
  expect(s.hook({ event: "Stop", last: "committed" })).toMatchObject({
    decision: "block",
  });
  const blocked = setup();
  blocked.s.hook({ event: "Stop", last: "BLOCKED: need login" });
  expect(blocked.s.auto).toBe(true);
  user(blocked.s, "logged in");
  expect(blocked.s.reason).toBe("");
});

test("the unattended budget resets on a person's prompt only", () => {
  const { s } = setup();
  for (let i = 0; i < LIMIT; i++) s.hook({ event: "Stop", last: "partial" });
  expect(s.count).toBe(LIMIT);
  expect(s.hook({ event: "Stop", last: "partial" })).toEqual({});
  expect(s.status).toContain("한도");
  s.hook({ event: "UserPromptSubmit", prompt: "<task-notification>x" });
  expect(s.count).toBe(LIMIT);
  user(s, "keep going");
  expect(s.count).toBe(0);
});

test("after a verified turn the suggested prompt is placed and submitted", () => {
  const { s, writes } = setup();
  s.hook({ event: "Stop", last: "DONE: tests pass" });
  expect(s.status).toContain("추천 프롬프트 대기");
  vi.advanceTimersByTime(Session.offerDelay + 200);
  expect(writes).toEqual(Session.acceptKeys);
  submitted(s);
  expect(s.count).toBe(1);
  expect(s.status).toBe("자동 진행 1/" + LIMIT);
  vi.advanceTimersByTime(Session.offerDelay * 20);
  expect(writes.length).toBe(2);
});

test("without a suggestion the offer gives up and waits", () => {
  const { s, writes } = setup();
  s.hook({ event: "Stop", last: "DONE: ok" });
  vi.advanceTimersByTime(Session.offerDelay * (Session.offerTries + 3));
  expect(writes.filter((w) => w === "\r").length).toBe(Session.offerTries);
  expect(s.status).toMatch(
    /^완료 보고 · 검증 결과 검토.* · 추천 없음 · 입력 대기$/,
  );
  // A prompt the person types later is theirs, not an unattended step.
  user(s, "mine");
  expect(s.count).toBe(0);
});

test("never submits on blocks, typing, permission prompts, the cap or opt-out", () => {
  const blocked = setup();
  blocked.s.hook({ event: "Stop", last: "BLOCKED: need login" });
  vi.advanceTimersByTime(Session.offerDelay * 20);
  expect(blocked.writes).toEqual([]);

  const typing = setup();
  typing.s.hook({ event: "Stop", last: "DONE: ok" });
  typing.s.typed("\x1b[I"); // a focus report is not typing
  typing.s.typed("h");
  vi.advanceTimersByTime(Session.offerDelay * 20);
  expect(typing.writes).toEqual([]);

  const asked = setup();
  asked.s.hook({ event: "Stop", last: "DONE: ok" });
  asked.s.hook({ event: "PermissionRequest" });
  vi.advanceTimersByTime(Session.offerDelay * 20);
  expect(asked.writes).toEqual([]);

  const capped = setup();
  capped.s.count = LIMIT;
  capped.s.hook({ event: "Stop", last: "DONE: ok" });
  vi.advanceTimersByTime(Session.offerDelay * 20);
  expect(capped.writes).toEqual([]);

  const off = setup();
  off.s.suggest = false;
  off.s.hook({ event: "Stop", last: "DONE: ok" });
  vi.advanceTimersByTime(Session.offerDelay * 20);
  expect(off.writes).toEqual([]);

  const manual = setup();
  manual.s.auto = false;
  manual.s.hook({ event: "Stop", last: "DONE: ok" });
  vi.advanceTimersByTime(Session.offerDelay * 20);
  expect(manual.writes).toEqual([]);
});

test("a transient API failure is retried, an account failure is not", () => {
  const { s, writes } = setup();
  user(s, "work");
  s.hook({ event: "StopFailure", error: "server_error" });
  expect(s.auto).toBe(true);
  expect(s.status).toContain("재시도 1/3");
  vi.advanceTimersByTime(15000 + 200);
  expect(writes.join("")).toContain("Continue the current goal");
  expect(writes.at(-1)).toBe("\r");
  submitted(s);
  expect(s.count).toBe(1);
  // The same error again backs off further.
  s.hook({ event: "StopFailure", error: "server_error" });
  expect(s.status).toContain("60초 후 재시도 2/3");

  const auth = setup();
  user(auth.s, "work");
  auth.s.hook({ event: "StopFailure", error: "authentication_failed" });
  vi.advanceTimersByTime(3600000);
  expect(auth.writes).toEqual([]);
  expect(auth.s.status).toContain("확인 필요");
});

test("claude's own background work is not forced to continue", () => {
  const { s, writes } = setup();
  user(s, "work");
  expect(s.hook({ event: "Stop", last: "waiting", background: 1 })).toEqual({});
  expect(s.status).toBe("백그라운드 작업 대기");
  vi.advanceTimersByTime(600000);
  expect(writes).toEqual([]);
});

test("idle without a Stop: resume unless the person interrupted", () => {
  const lost = setup();
  user(lost.s, "work");
  lost.s.hook({ event: "Notification", notice: "idle_prompt" });
  expect(lost.s.running).toBe(false);
  vi.advanceTimersByTime(15000 + 200);
  expect(lost.writes.join("")).toContain("Continue the current goal");

  const esc = setup();
  user(esc.s, "work");
  esc.s.typed("\x1b");
  esc.s.hook({ event: "Notification", notice: "idle_prompt" });
  expect(esc.s.running).toBe(false);
  expect(esc.s.status).toBe("사용자 중단 · 입력 대기");
  vi.advanceTimersByTime(600000);
  expect(esc.writes).toEqual([]);

  // idle after a normal stop is not a lost turn.
  const done = setup();
  done.s.suggest = false;
  done.s.hook({ event: "Stop", last: "DONE: ok" });
  done.s.hook({ event: "Notification", notice: "idle_prompt" });
  vi.advanceTimersByTime(600000);
  expect(done.writes).toEqual([]);
});

test("a manager swap carries a pending suggestion to the new session", () => {
  const { s, writes } = setup();
  s.hook({ event: "Stop", last: "DONE: ok" });
  const next = new Session(
    s.memory,
    () => {},
    () => {},
  );
  next.adopt(s);
  next.connect();
  vi.advanceTimersByTime(Session.offerDelay + 200);
  expect(writes).toEqual(Session.acceptKeys);
  next.hook({ event: "UserPromptSubmit", prompt: "suggested" });
  expect(next.count).toBe(1);
});

test("a verified turn records its completion explicitly", () => {
  const { s } = setup();
  s.suggest = false;
  s.hook({ event: "Stop", last: "DONE: ok" });
  expect(s.memory.finished).toBe("완료 보고 · 검증 결과 검토");
  expect(log(s.memory)).toMatch(
    / finished · 완료 보고 · 검증 결과 검토$/m,
  );
  user(s, "one more");
  expect(s.memory.finished).toBe("");
});

test("a swap carries the settled status into the offer's outcome", () => {
  const { s } = setup();
  s.hook({ event: "Stop", last: "DONE: ok" });
  const next = new Session(
    s.memory,
    () => {},
    () => {},
  );
  next.adopt(s);
  next.connect();
  // No suggestion appears: the outcome keeps the completion in view.
  vi.advanceTimersByTime(Session.offerDelay * (Session.offerTries + 3));
  expect(next.status).toBe(
    "완료 보고 · 검증 결과 검토 · 추천 없음 · 입력 대기",
  );
});

test("a swap from a session without the settled field still builds the outcome", () => {
  const { s } = setup();
  s.hook({ event: "Stop", last: "DONE: ok" });
  (s as { settled?: string }).settled = undefined;
  const next = new Session(
    s.memory,
    () => {},
    () => {},
  );
  next.adopt(s);
  next.connect();
  vi.advanceTimersByTime(Session.offerDelay * (Session.offerTries + 3));
  expect(next.status).toBe(
    "완료 보고 · 검증 결과 검토 · 추천 없음 · 입력 대기",
  );
});
