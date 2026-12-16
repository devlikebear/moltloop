import { test, expect } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { Promotion } from "../src/main/promote";
test("apply, restart, undo, reject stale files and symlinks", () => {
  const dir = mkdtempSync(tmpdir() + "/molt-test-"),
    path = dir + "/retry.ts";
  writeFileSync(path, "a");
  const p = new Promotion(path, dir);
  expect(() => p.apply("b", "c")).toThrow();
  expect(() => p.apply("a", "a")).toThrow();
  p.apply("a", "b");
  new Promotion(path, dir).undo();
  expect(readFileSync(path, "utf8")).toBe("a");
  p.apply("a", "c");
  writeFileSync(path, "manual");
  expect(() => p.undo()).toThrow();
  symlinkSync(path, path + "2");
  expect(() => new Promotion(path + "2", dir).apply("manual", "d")).toThrow();
});
