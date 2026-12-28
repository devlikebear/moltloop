import { expect, test, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory, historyFile } from "../src/main/memory";
import { projectDefaults, Scanner } from "../src/main/dashboard";
import { results } from "../src/main/candidate";
const counts = vi.hoisted(() => ({ reads: 0 }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    readFileSync: (file: string) => {
      if (file.endsWith(".jsonl")) counts.reads++;
      return fs.readFileSync(file, "utf8");
    },
  };
});
test("board, defaults and candidate queries parse only changed histories", () => {
  const dir = mkdtempSync(join(tmpdir(), "history-")),
    root = "/test",
    scanner = new Scanner(dir);
  const first = new Memory(dir, root);
  first.start("one");
  new Memory(dir, root, 1).start("two");
  const query = () => {
    scanner.scan([{ root, project: "test" }]);
    results(dir, root);
    return projectDefaults(dir, root);
  };
  counts.reads = 0;
  query();
  query();
  expect(counts.reads).toBe(2);
  first.record("provider", "codex");
  expect(query().provider).toBe("codex");
  expect(counts.reads).toBe(3);
});
test("a pre-limit overflow history is still readable after restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "legacy-")),
    root = "/test";
  writeFileSync(
    historyFile(dir, root, 32),
    JSON.stringify({ kind: "goal", time: "2026", task: 1, text: "legacy" }),
  );
  const board = new Scanner(dir).scan([{ root, project: "test" }]);
  expect(board.histories.map((h) => h.slot)).toEqual([32]);
});
test("legacy overflow with a gap still appears in history", () => {
  const dir = mkdtempSync(join(tmpdir(), "legacy-")),
    root = "/gap";
  writeFileSync(
    historyFile(dir, root, 35),
    JSON.stringify({ kind: "goal", time: "2026", task: 1, text: "legacy" }),
  );
  expect(
    new Scanner(dir)
      .scan([{ root, project: "test" }])
      .histories.map((h) => h.slot),
  ).toEqual([35]);
});
