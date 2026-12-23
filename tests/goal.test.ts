import { test, expect } from "vitest";
import {
  next,
  keys,
  opening,
  summarize,
  START,
  RESUME,
} from "../src/main/goal";
test("continue on incomplete stop, respect pause and genuine blocks", () => {
  expect(next("partial", true, 0)).toBe("continue");
  expect(next("partial", false, 0)).toBe("paused");
  expect(next("BLOCKED: missing credentials", true, 0)).toBe("blocked");
  expect(next("DONE: ran unit tests", true, 1)).toBe("review");
  expect(next("DONE:", true, 1)).toBe("continue");
  expect(next("partial", true, 5)).toBe("paused");
});
test("send-now uses the native key chord, no terminal control injection", () => {
  expect(keys("new task", true)).toEqual(["new task", "\x18\x13"]);
  expect(keys("/model", false)).toEqual(["/model", "\r"]);
  expect(() => keys("evil\x1b", true)).toThrow();
});
import { Session } from "../src/main/session";
import { Memory } from "../src/main/memory";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
test("active policy directs actual stop hook to replan after three repeated failures", async () => {
  const m = new Memory(mkdtempSync(tmpdir() + "/molt-"), "example");
  m.start("fix");
  const s = new Session(
    m,
    () => {},
    () => {},
  );
  const event = { event: "Stop", last: "same error" };
  s.hook(event);
  s.hook(event);
  expect(s.hook(event)).toMatchObject({
    decision: "block",
    reason: expect.stringContaining("Change approach"),
  });
});
test("a short goal labels the first prompt before the unchanged instruction", () => {
  expect(opening(4, "  fix the login bug  ", false)).toBe(
    "[Moltloop #4] fix the login bug\n" + START,
  );
  expect(START).toContain("BLOCKED: missing goal");
  expect(opening(4, "fix the login bug", true)).toBe(
    "[Moltloop #4 이어서] fix the login bug\n" + RESUME,
  );
  expect(RESUME).toContain("Check actual files first.");
});
test("a long goal is cut near 60 characters and ends with an ellipsis", () => {
  const goal = "가".repeat(100);
  const summary = summarize(goal);
  expect(summary).toBe("가".repeat(60) + "…");
  expect(summary).not.toMatch(/\n/);
  expect(opening(7, goal, false)).toBe(
    "[Moltloop #7] " + summary + "\n" + START,
  );
  expect(summarize("a".repeat(60))).toBe("a".repeat(60));
});
test("a multi-line goal is named by its first non-empty line", () => {
  const goal = "\n   \n  첫 줄 목표\t 설명  \n둘째 줄\n셋째 줄";
  expect(summarize(goal)).toBe("첫 줄 목표 설명");
  expect(opening(2, goal, true)).toBe(
    "[Moltloop #2 이어서] 첫 줄 목표 설명\n" + RESUME,
  );
});
test("an empty goal starts with the instruction alone", () => {
  expect(opening(3, "", false)).toBe(START);
  expect(opening(3, " \n\t\n ", true)).toBe(RESUME);
  expect(summarize("")).toBe("");
});
