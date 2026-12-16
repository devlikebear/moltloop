import { expect, test } from "vitest";
import { Lanes } from "../src/main/lanes";
type Fake = {
  root: string;
  pty?: object;
  waiting: boolean;
  running: boolean;
  sending: boolean;
};
const make = (root: string): Fake => ({
  root,
  waiting: false,
  running: false,
  sending: false,
});
test("each folder gets one lane and reopening selects it", () => {
  const lanes = new Lanes(make, "/a");
  expect(lanes.current.root).toBe("/a");
  const b = lanes.open("/b");
  expect(lanes.current).toBe(b);
  expect(lanes.list.length).toBe(2);
  const again = lanes.open("/a");
  expect(again).toBe(lanes.list[0]);
  expect(lanes.list.length).toBe(2);
  expect(lanes.current).toBe(again);
});
test("lanes keep running while another lane is selected", () => {
  const lanes = new Lanes(make, "/a");
  const a = lanes.current;
  a.pty = {};
  a.running = true;
  lanes.open("/b");
  expect(a.pty).toBeDefined();
  expect(lanes.busy().length).toBe(1);
  expect(lanes.safe()).toBe(false);
  a.running = false;
  expect(lanes.safe()).toBe(true);
});
test("running lanes cannot close and the last lane stays", () => {
  const lanes = new Lanes(make, "/a");
  expect(() => lanes.close(lanes.current.id)).toThrow();
  const b = lanes.open("/b");
  b.pty = {};
  expect(() => lanes.close(b.id)).toThrow();
  b.pty = undefined;
  lanes.close(b.id);
  expect(lanes.list.map((l) => l.root)).toEqual(["/a"]);
  expect(lanes.current.root).toBe("/a");
});
test("moving an idle lane to a folder another lane owns is refused", () => {
  const lanes = new Lanes(make, "/a");
  lanes.open("/b");
  expect(() => lanes.move("/a")).toThrow();
  lanes.move("/c");
  expect(lanes.current.root).toBe("/c");
  lanes.current.pty = {};
  expect(() => lanes.move("/d")).toThrow();
});
test("idle handoff preserves selected and non-contiguous lane IDs", () => {
  const state = {
    current: 4,
    list: [
      { id: 2, root: "/a" },
      { id: 4, root: "/b" },
    ],
  };
  const lanes = new Lanes(make, "/a", state);
  expect(lanes.current.root).toBe("/b");
  expect(lanes.open("/c").id).toBe(5);
  for (const key of ["waiting", "running", "sending"] as const) {
    lanes.list[0][key] = true;
    expect(lanes.safe()).toBe(false);
    lanes.list[0][key] = false;
  }
  expect(lanes.safe()).toBe(true);
});
test("unknown lanes are rejected", () => {
  const lanes = new Lanes(make, "/a");
  expect(() => lanes.select(99)).toThrow();
});
