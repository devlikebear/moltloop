import { expect, it } from "vitest";
import { chapters } from "../src/renderer/history";
import type { HistoryEntry } from "../src/shared";
const row = (task: number, kind: string, text: string, minute = 0) =>
  ({
    task,
    kind,
    text,
    time: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
  }) as unknown as HistoryEntry;
it("groups events by goal, newest goal and newest event first", () => {
  const list = chapters(
    [
      row(1, "goal", "first"),
      row(1, "progress", "a", 1),
      row(1, "progress", "b", 2),
      row(2, "goal", "second", 3),
      row(2, "instruction", "c", 4),
    ],
    false,
  );
  expect(list.map((c) => c.goal)).toEqual(["second", "first"]);
  expect(list[1].items.map((i) => i.text)).toEqual(["b", "a"]);
});
it("hides step-by-step events unless asked for", () => {
  const rows = [
    row(1, "goal", "g"),
    row(1, "tool", "Edit"),
    row(1, "state", "s"),
  ];
  expect(chapters(rows, false)[0].items).toEqual([]);
  expect(chapters(rows, true)[0].items.map((i) => i.label)).toEqual([
    "상태",
    "도구",
  ]);
});
it("puts agreed terms into words and survives text cut short", () => {
  const terms = JSON.stringify({
    criteria: ["x", "y"],
    checks: ["npm test"],
    allow: [],
    finish: "off",
  });
  const text = (value: string) =>
    chapters([row(1, "contract", value)], false)[0].items[0].text;
  expect(text(terms)).toMatch(/^완료 조건 2 · 검증 명령 1/);
  expect(text(terms.slice(0, 20))).toBe(terms.slice(0, 20));
});
it("puts a remote wrap-up step into words, never raw JSON", () => {
  const text = (value: string) =>
    chapters([row(1, "publication", value)], false)[0].items[0];
  const stored = JSON.stringify({
    version: 1,
    state: { head: "a".repeat(40), base: "b", step: "ci", number: 7 },
  });
  expect(text(stored)).toMatchObject({
    label: "원격",
    text:
      "원격 마무리 · CI 및 리뷰 확인 · 검증 커밋 " +
      "a".repeat(40) +
      " · PR #7",
  });
  // Cut short for display, or not a state at all.
  for (const bad of [stored.slice(0, 40), "null", "{}"])
    expect(text(bad).text).toBe("원격 마무리 · 기록을 읽을 수 없음");
});
