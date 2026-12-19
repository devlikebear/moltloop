import { test, expect } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { files, compose, saveImage } from "../src/main/attach";
import { keys } from "../src/main/goal";
import { ATTACH_MARKER, stripAttached } from "../src/shared";
const dir = mkdtempSync(join(tmpdir(), "molt-attach-"));
const a = join(dir, "a b.png"),
  b = join(dir, "spec.pdf");
writeFileSync(a, "x");
writeFileSync(b, "y");
test("accepts multiple existing files, deduplicates, rejects bad paths", () => {
  expect(files([a, b, a])).toEqual([a, b]);
  expect(files(undefined)).toEqual([]);
  expect(files(["relative.txt", "/bad\nname"])).toEqual([]);
  expect(() => files([join(dir, "missing")])).toThrow();
  expect(() => files([dir])).toThrow();
  expect(() => files(Array.from({ length: 21 }, (_, i) => "/" + i))).toThrow();
});
test("composes a single-line prompt the terminal accepts", () => {
  expect(compose(" fix ", [])).toBe("fix");
  const line = compose("fix this UI", [a, b]);
  expect(line).toContain("fix this UI");
  expect(line).toContain(JSON.stringify([a, b]));
  expect(keys(line, true)[0]).toBe(line);
  expect(compose("", [a])).toMatch(/^Review the attached files/);
});
test("stores pasted images by content", () => {
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const p = saveImage(join(dir, "store"), bytes, "image/png");
  expect(p).toMatch(/paste-[0-9a-f]{16}\.png$/);
  expect(readFileSync(p)).toEqual(Buffer.from(bytes));
  expect(saveImage(join(dir, "store"), bytes, "image/png")).toBe(p);
  expect(() => saveImage(dir, bytes, "text/html")).toThrow();
});
test("the goal without its attachments uses the same marker as compose", () => {
  const goal = compose("fix the login", [a, b]);
  expect(goal).toContain(ATTACH_MARKER);
  expect(stripAttached(goal)).toBe("fix the login");
  expect(stripAttached(compose("plain", []))).toBe("plain");
  expect(stripAttached(compose("", [a]))).toBe("Review the attached files.");
});
