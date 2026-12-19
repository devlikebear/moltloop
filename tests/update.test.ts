import { expect, test } from "vitest";
import { next } from "../src/main/goal";
import { scopeKey, assertScope, matchBuild, canSwitch } from "../src/shared";
import { fingerprint } from "../src/main/build-id";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { checkpoint, readJSON } from "../src/main/update";
import { readJSONSafe, writeAtomic, writeJSON } from "../src/main/fs";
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
test("JSON files are written atomically and read defensively", () => {
  const dir = mkdtempSync(join(tmpdir(), "molt-fs-"));
  const file = join(dir, "state.json");
  expect(readJSON(file, { n: 0 })).toEqual({ n: 0 });
  checkpoint(file, { n: 1 });
  expect(readJSON(file, { n: 0 })).toEqual({ n: 1 });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(readdirSync(dir)).toEqual(["state.json"]);
  writeFileSync(file, '{"n": 2');
  expect(readJSON(file, { n: 0 })).toEqual({ n: 0 });
  expect(readJSONSafe(file, [])).toEqual([]);
  const nested = join(dir, "a", "b", "list.json");
  writeJSON(nested, [1], true, { mkdir: true });
  expect(readFileSync(nested, "utf8")).toBe("[\n  1\n]\n");
  writeAtomic(nested, "x");
  expect(readFileSync(nested, "utf8")).toBe("x");
  expect(readdirSync(join(dir, "a", "b"))).toEqual(["list.json"]);
  expect(() => writeAtomic(join(dir, "missing", "f"), "x")).toThrow();
});
