import { test, expect } from "vitest";
import { decide } from "../src/policy/retry";
test("the same result three times in a row asks for another approach", () => {
  expect(decide([])).toBe("retry");
  expect(decide(["a", "a"])).toBe("retry");
  expect(decide(["a", "b", "a"])).toBe("retry");
  expect(decide(["a", "a", "a"])).toBe("replan");
  expect(decide(["a", "b", "b", "b"])).toBe("replan");
  expect(decide(["b", "b", "b", "a"])).toBe("retry");
});
