import { test, expect } from "vitest";
import { next, keys } from "../src/main/goal";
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
  await s.loadPolicy(
    "export function decide(h:string[]):string{return h.length>=3?'replan':'retry'}",
  );
  const event = { event: "Stop", last: "same error" };
  s.hook(event);
  s.hook(event);
  expect(s.hook(event)).toMatchObject({
    decision: "block",
    reason: expect.stringContaining("Change approach"),
  });
});
