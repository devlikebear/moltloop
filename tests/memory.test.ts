import { log } from "./log";
import { test, expect } from "vitest";
import { Memory } from "../src/main/memory";
import { appendFileSync, mkdtempSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
test("project history survives restart, new work, and provider switch", () => {
  const dir = mkdtempSync(tmpdir() + "/memory-");
  const a = new Memory(dir, "repo1");
  a.start("fix login");
  a.record("decision", "use local storage");
  a.record("progress", "test failed");
  a.record("instruction", "try again");
  const b = new Memory(dir, "repo1");
  expect(b.handoff()).toContain("test failed");
  expect(b.handoff()).toContain("try again");
  b.start("second job");
  expect(b.handoff()).toContain("use local storage");
  expect(log(b)).toContain("test failed");
  expect(log(new Memory(dir, "repo2"))).not.toContain("login");
});
test("keep explicit decisions and current instructions through long outputs", () => {
  const a = new Memory(mkdtempSync(tmpdir() + "/molt-"), "project");
  a.start("first");
  a.record("decision", "keep CLI permissions");
  a.record("progress", "x".repeat(8000));
  a.start("second");
  a.record("instruction", "preserve existing UI");
  a.record("progress", "y".repeat(8000));
  expect(a.handoff()).toContain("keep CLI permissions");
  expect(a.handoff()).toContain("preserve existing UI");
});
test("a corrupt history line does not lose the rest", () => {
  const dir = mkdtempSync(tmpdir() + "/memory-");
  const a = new Memory(dir, "repo");
  a.start("first goal");
  a.record("decision", "keep this");
  const file = join(dir, readdirSync(dir)[0]);
  appendFileSync(file, '{"task":1,"kind":"progress","te\n');
  appendFileSync(file, "null\n42\nnot json\n\n");
  const b = new Memory(dir, "repo");
  expect(b.task).toBe(1);
  expect(b.goal).toBe("first goal");
  expect(b.handoff()).toContain("keep this");
  b.record("progress", "after repair");
  expect(log(new Memory(dir, "repo"))).toContain("after repair");
});

test("a structured finished row marks the task done until an instruction reopens it", () => {
  const dir = mkdtempSync(tmpdir() + "/memory-");
  const m = new Memory(dir, "repo");
  m.start("goal");
  m.record("instruction", "do it");
  expect(m.finished).toBe("");
  // The state text no longer decides: any wording is fine.
  m.finish("done by any wording");
  m.record("state", "anything · 추천 프롬프트 대기");
  m.record("verification", "later note");
  expect(m.finished).toBe("done by any wording");
  expect(new Memory(dir, "repo").finished).toBe("done by any wording");
  expect(m.handoff()).not.toContain("done by any wording");
  m.record("instruction", "one more thing");
  expect(m.finished).toBe("");
  // A state that reads like a completion is not one without the row.
  m.record("state", "완료 · 검증 명령 통과");
  expect(m.finished).toBe("");
  m.finish("완료 · 두 번째");
  expect(m.finished).toBe("완료 · 두 번째");
  m.start("next");
  expect(m.finished).toBe("");
});

test("histories written before finished rows still read as finished", () => {
  const dir = mkdtempSync(tmpdir() + "/memory-");
  const m = new Memory(dir, "repo");
  m.start("old goal");
  const file = join(dir, readdirSync(dir)[0]);
  const row = (kind: string, text: string) =>
    appendFileSync(
      file,
      JSON.stringify({ task: 1, time: new Date().toISOString(), kind, text }) +
        "\n",
    );
  row("instruction", "do it");
  row("state", "완료 · 검증 명령 통과 · 자동 진행 한도");
  expect(new Memory(dir, "repo").finished).toBe("완료 · 검증 명령 통과");
  row("instruction", "reopen");
  const reopened = new Memory(dir, "repo");
  expect(reopened.finished).toBe("");
  // The old task finishes again under the new format.
  reopened.finish("완료 보고 · 검증 결과 검토");
  expect(new Memory(dir, "repo").finished).toBe("완료 보고 · 검증 결과 검토");
});

test("a second lane in a folder keeps its own record", () => {
  const dir = mkdtempSync(tmpdir() + "/molt-");
  const first = new Memory(dir, "repo1");
  first.start("first goal");
  const second = new Memory(dir, "repo1", 1);
  expect(second.goal).toBe("");
  second.start("parallel goal");
  expect(new Memory(dir, "repo1").goal).toBe("first goal");
  expect(new Memory(dir, "repo1", 1).goal).toBe("parallel goal");
});
