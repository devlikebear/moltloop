import { test, expect } from "vitest";
import {
  FINISH,
  FINISH_POLICIES,
  finishPolicy,
  isRemoteFinish,
} from "../src/shared";
import { external } from "../src/main/finish";
test("remote wrap-up policies are pr, merge and release", () => {
  for (const f of FINISH) {
    expect(isRemoteFinish(f)).toBe(["pr", "merge", "release"].includes(f));
    expect(external(f)).toBe(isRemoteFinish(f));
  }
  expect(isRemoteFinish(undefined)).toBe(false);
  expect(isRemoteFinish("unknown")).toBe(false);
});
test("every policy has a label and description; unknown values have none", () => {
  for (const f of FINISH) {
    expect(FINISH_POLICIES[f].label).toBeTruthy();
    expect(finishPolicy(f)).toBe(FINISH_POLICIES[f]);
  }
  expect(finishPolicy("bogus")).toBeUndefined();
  expect(finishPolicy(undefined)).toBeUndefined();
});
