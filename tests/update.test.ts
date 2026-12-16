import { expect, test } from "vitest";
import { next } from "../src/main/goal";
import { scopeKey, assertScope, matchBuild, canSwitch } from "../src/shared";
import { fingerprint } from "../src/main/build-id";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("blocked and review remain visible even with auto off", () => {
  expect(next("BLOCKED: restart", false, 0)).toBe("blocked");
  expect(next("DONE: checks", false, 0)).toBe("review");
});
test("project and task cannot reuse a draft or late send", () => {
  const a = scopeKey("/a", 1);
  expect(() => assertScope(a, scopeKey("/b", 1))).toThrow();
  expect(() => assertScope(a, scopeKey("/a", 2))).toThrow();
  expect(() => assertScope(a, a)).not.toThrow();
});
test("missing or stale bridge fails closed", () => {
  expect(matchBuild("v2", undefined, "v2")).toBe(false);
  expect(matchBuild("v2", "v1", "v2")).toBe(false);
  expect(matchBuild("v2", "v2", "v2")).toBe(true);
});
test("wait for a safe boundary", () => {
  expect(canSwitch({ waiting: true, running: false, sending: false })).toBe(
    false,
  );
  expect(canSwitch({ waiting: false, running: true, sending: false })).toBe(
    false,
  );
  expect(canSwitch({ waiting: false, running: false, sending: true })).toBe(
    false,
  );
  expect(canSwitch({ waiting: false, running: false, sending: false })).toBe(
    true,
  );
});
test("uncommitted changes produce a new build id", () => {
  const d = mkdtempSync(join(tmpdir(), "loop-id-"));
  mkdirSync(join(d, "src"));
  const file = join(d, "src", "test.ts");
  writeFileSync(file, "first");
  const old = fingerprint(d);
  writeFileSync(file, "second");
  expect(fingerprint(d)).not.toBe(old);
});
