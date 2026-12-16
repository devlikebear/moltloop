import { test, expect } from "vitest";
import { compilePolicy, evaluate } from "../src/main/replay";
import { libraries } from "../src/main/tslib";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const require = createRequire(import.meta.url);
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
// A packaged app has no TypeScript lib files on disk (electron-builder drops
// every .d.ts from node_modules): the policy compiles from bundled libs only.
test("policy compiles from bundled libs, never the lib files on disk", async () => {
  const libs = libraries(join(dirname(require.resolve("typescript")), "."));
  expect(Object.keys(libs)).toContain("lib.es5.d.ts");
  expect((await compilePolicy(fixed, libs))(["a", "a", "a"])).toBe("replan");
  await expect(compilePolicy(fixed, {})).rejects.toThrow(
    "Cannot find global type",
  );
});
