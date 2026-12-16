import { test, expect } from "vitest";
import { evaluate } from "../src/main/replay";
import { readFileSync } from "node:fs";
const original = readFileSync("fixtures/initial.txt", "utf8");
const fixed = original.replace(
  "return 'retry'",
  "return history.slice(-3).filter(x => x === last).length === 3 ? 'replan' : 'retry'",
);
test("baseline 3/4; new policy stops before attempt four", async () => {
  const before = await evaluate(original);
  expect(before.score).toBe(3);
  expect(before.attempts).toBe(4);
  const after = await evaluate(fixed);
  expect(after.score).toBe(4);
  expect(after.attempts).toBe(3);
  expect(after.valid).toBe(true);
});
test("reject type errors, runaway code and regression", async () => {
  await expect(evaluate("export const decide = 0")).rejects.toThrow();
  await expect(
    evaluate(original.replace("return 'retry'", "while(true){}")),
  ).rejects.toThrow();
  expect(
    (await evaluate(original.replace("return 'retry'", "return 'replan'")))
      .valid,
  ).toBe(false);
});
