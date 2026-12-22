import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Outbox, Scrollback } from "../src/main/scrollback";
test("scrollback returns what was pushed, and starts from saved text", () => {
  const s = new Scrollback("saved ");
  s.push("a");
  s.push("");
  s.push("b");
  expect(s.text()).toBe("saved ab");
  s.clear();
  expect(s.text()).toBe("");
});
test("scrollback keeps the newest output and starts at a whole line", () => {
  const s = new Scrollback("", 20);
  for (let i = 0; i < 50; i++) s.push("\x1b[3" + (i % 8) + "mline" + i + "\n");
  const text = s.text();
  expect(text.length).toBeLessThanOrEqual(20);
  // Not the tail of a cut escape sequence.
  expect(text.startsWith("\x1b[3")).toBe(true);
  expect(text.endsWith("line49\n")).toBe(true);
});
test("scrollback without line breaks still stays within its limit", () => {
  const s = new Scrollback("", 10);
  s.push("x".repeat(95) + "tail");
  expect(s.text()).toBe("xxxxxxtail");
});
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
test("the first chunk goes at once and a burst is joined, in order", () => {
  const sent: string[] = [];
  const box = new Outbox((t) => sent.push(t));
  for (const c of "abcd") box.push(c);
  expect(sent).toEqual(["a"]);
  vi.runAllTimers();
  expect(sent).toEqual(["a", "bcd"]);
  // Quiet again: the next key press echoes without delay.
  box.push("e");
  expect(sent).toEqual(["a", "bcd", "e"]);
});
test("clearing drops what a replay will include", () => {
  const sent: string[] = [];
  const box = new Outbox((t) => sent.push(t));
  box.push("a");
  box.push("b");
  box.clear();
  vi.runAllTimers();
  expect(sent).toEqual(["a"]);
  box.push("c");
  expect(sent).toEqual(["a", "c"]);
});
