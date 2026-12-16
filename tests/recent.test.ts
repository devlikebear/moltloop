import { expect, test } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recent, remember, usable } from "../src/main/recent";

test("chosen folders are remembered newest first without repeats", () => {
  const store = mkdtempSync(join(tmpdir(), "molt-recent-"));
  const a = join(store, "a"),
    b = join(store, "b");
  mkdirSync(a);
  mkdirSync(b);
  expect(recent(store)).toEqual([]);
  remember(store, a);
  remember(store, b);
  expect(remember(store, a)).toEqual([a, b]);
  expect(recent(store)).toEqual([a, b]);
  // A folder that was removed drops out of the list.
  rmSync(b, { recursive: true });
  expect(recent(store)).toEqual([a]);
});

test("a damaged list reads as empty", () => {
  const store = mkdtempSync(join(tmpdir(), "molt-recent-"));
  writeFileSync(join(store, "recent-folders.json"), '{"x":1}');
  expect(recent(store)).toEqual([]);
});

test("a Finder launch is not a project folder", () => {
  expect(usable("/")).toBe(false);
  expect(usable("/Applications/Moltloop.app/Contents/Resources")).toBe(false);
  expect(usable(tmpdir())).toBe(true);
});
