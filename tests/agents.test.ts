import { test, expect } from "vitest";
import { resultFrom } from "../src/main/claude";
test("accept only successful completed streams", () => {
  const line = JSON.stringify({
    type: "result",
    subtype: "success",
    result: "source",
  });
  expect(resultFrom([line.slice(0, 6), line.slice(6)], 0)).toBe("source");
  expect(() => resultFrom([line], 1)).toThrow();
  expect(() => resultFrom(["{}"], 0)).toThrow();
  expect(() => resultFrom(["bad"], 0)).toThrow();
});
