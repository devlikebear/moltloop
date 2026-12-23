import { test, expect } from "vitest";
import {
  parseResultEvent,
  parseStructuredResult,
  FAILED,
  INCOMPLETE,
  MALFORMED,
} from "../src/main/claude";
const textOf = (chunks: string[], code: number) =>
  parseResultEvent(chunks, code).result;
test("accept only successful completed streams", () => {
  const line = JSON.stringify({
    type: "result",
    subtype: "success",
    result: "source",
  });
  expect(textOf([line.slice(0, 6), line.slice(6)], 0)).toBe("source");
  expect(() => textOf([line], 1)).toThrow();
  expect(() => textOf(["{}"], 0)).toThrow();
  expect(() => textOf(["bad"], 0)).toThrow();
});
test("stream-json parsing skips log lines and broken JSON", () => {
  const result = JSON.stringify({
    type: "result",
    subtype: "success",
    result: "source",
  });
  const chunks = [
    "warning: something\n",
    '{"type":"system"\n',
    "{not json}\n",
    result.slice(0, 10),
    result.slice(10) + "\n",
    "trailing log\n",
  ];
  expect(textOf(chunks, 0)).toBe("source");
  expect(parseResultEvent(chunks, 0).type).toBe("result");
  expect(() => parseResultEvent(["only logs\n"], 0)).toThrow(INCOMPLETE);
  expect(() => parseResultEvent([result], 1)).toThrow(FAILED);
  const failed = JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: true,
    result: "x",
  });
  expect(() => textOf([failed], 0)).toThrow(INCOMPLETE);
  // The last result event wins.
  const later = JSON.stringify({ type: "result", subtype: "error_max_turns" });
  expect(() => textOf([result + "\n" + later], 0)).toThrow(INCOMPLETE);
});
test("structured results prefer structured_output, then result JSON", () => {
  const line = (e: object) => JSON.stringify(e) + "\n";
  const ok = { type: "result", subtype: "success" };
  expect(
    parseStructuredResult(
      ["log\n", line({ ...ok, structured_output: { a: 1 }, result: "{}" })],
      0,
    ),
  ).toEqual({ a: 1 });
  expect(
    parseStructuredResult([line({ ...ok, result: '{"b":2}' })], 0),
  ).toEqual({ b: 2 });
  expect(() =>
    parseStructuredResult([line({ ...ok, result: "not json" })], 0),
  ).toThrow(MALFORMED);
  expect(() => parseStructuredResult([line(ok)], 0)).toThrow(MALFORMED);
});
