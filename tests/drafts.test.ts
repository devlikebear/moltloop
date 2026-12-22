import { expect, test } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Drafts } from "../src/main/drafts";
import type { Draft } from "../src/shared";
const file = () => join(mkdtempSync(join(tmpdir(), "molt-drafts-")), "d.json");
const draft = (over: Partial<Draft>): Draft => ({
  goal: "",
  message: "",
  note: "",
  goalFiles: [],
  promptFiles: [],
  ...over,
});
test("drafts survive a restart and blank ones are dropped", () => {
  const path = file();
  const a = new Drafts(path);
  a.set("one", draft({ goal: "write this" }));
  a.set("two", draft({ finish: "local" }));
  // Kept while running: it holds the chosen policy.
  expect(a.get("two")?.finish).toBe("local");
  const b = new Drafts(path);
  expect(b.get("one")?.goal).toBe("write this");
  expect(b.get("two")).toBeUndefined();
});
test("a corrupt draft file starts empty", () => {
  const path = file();
  writeFileSync(path, "{oops");
  expect(new Drafts(path).get("one")).toBeUndefined();
});
test("a written goal moves with its lane; an empty one stays", () => {
  const d = new Drafts(file());
  d.set("a", draft({ goal: "g", criteria: "c" }));
  d.move("a", "b");
  expect(d.get("a")).toBeUndefined();
  expect(d.get("b")).toMatchObject({ goal: "g", criteria: "c" });
  d.set("c", draft({ message: "only a message" }));
  d.move("c", "b");
  expect(d.get("b")?.goal).toBe("g");
});
test("starting a goal empties its composer and keeps the unsent rest", () => {
  const path = file();
  const d = new Drafts(path);
  d.set("t1", draft({ goal: "g", criteria: "c", consent: "pr", note: "n" }));
  d.started("t1", "t2");
  expect(d.get("t1")).toBeUndefined();
  expect(d.get("t2")).toEqual(draft({ note: "n" }));
  d.set("t2", draft({ goal: "next" }));
  d.started("t2", "t3");
  expect(new Drafts(path).get("t3")).toBeUndefined();
});
test("a suggested project's goal keeps the rest of the draft", () => {
  const d = new Drafts(file());
  d.write("a", "first");
  d.set("a", draft({ goal: "first", criteria: "c" }));
  d.write("a", "second");
  expect(d.get("a")).toMatchObject({ goal: "second", criteria: "c" });
});
