import { expect, test } from "vitest";
import { Lanes } from "../src/main/lanes";
type Fake = {
  root: string;
  slot: number;
  pty?: object;
  waiting: boolean;
  running: boolean;
  sending: boolean;
};
const make = (root: string, slot: number): Fake => ({
  root,
  slot,
  waiting: false,
  running: false,
  sending: false,
});
test("a new lane in an open folder is a separate, selected lane", () => {
  const lanes = new Lanes(make, "/a");
  const a = lanes.current;
  expect([a.root, a.slot]).toEqual(["/a", 0]);
  // The parallel button in the only open folder used to reselect it silently.
  const second = lanes.spawn("/a");
  expect(second).not.toBe(a);
  expect(lanes.current).toBe(second);
  expect([second.root, second.slot]).toEqual(["/a", 1]);
  const b = lanes.spawn("/b");
  expect(b.slot).toBe(0);
  expect(lanes.list.length).toBe(3);
  // A closed slot is reused by the next lane in that folder.
  lanes.close(second.id);
  expect(lanes.spawn("/a").slot).toBe(1);
});
test("lanes keep running while another lane is selected", () => {
  const lanes = new Lanes(make, "/a");
  const a = lanes.current;
  a.pty = {};
  a.running = true;
  lanes.spawn("/b");
  expect(a.pty).toBeDefined();
  expect(lanes.busy().length).toBe(1);
  expect(lanes.safe()).toBe(false);
  a.running = false;
  expect(lanes.safe()).toBe(true);
});
test("running lanes cannot close and the last lane stays", () => {
  const lanes = new Lanes(make, "/a");
  expect(() => lanes.close(lanes.current.id)).toThrow();
  const b = lanes.spawn("/b");
  b.pty = {};
  expect(() => lanes.close(b.id)).toThrow();
  b.pty = undefined;
  lanes.close(b.id);
  expect(lanes.list.map((l) => l.root)).toEqual(["/a"]);
  expect(lanes.current.root).toBe("/a");
});
test("an idle lane moves to any folder, sharing it with another lane", () => {
  const lanes = new Lanes(make, "/a");
  const b = lanes.spawn("/b");
  const moved = lanes.move("/a");
  expect([moved.root, moved.slot, moved.id]).toEqual(["/a", 1, 3]);
  expect(lanes.list.indexOf(moved)).toBe(1);
  expect(lanes.list).not.toContain(b);
  expect(lanes.move("/a")).toBe(moved);
  lanes.move("/c");
  expect([lanes.current.root, lanes.current.slot]).toEqual(["/c", 0]);
  lanes.current.pty = {};
  expect(() => lanes.move("/d")).toThrow();
});
test("idle handoff preserves selected and non-contiguous lane IDs", () => {
  const state = {
    current: 4,
    list: [
      { id: 2, root: "/a" },
      { id: 4, root: "/b" },
      { id: 6, root: "/a", slot: 2 },
    ],
  };
  const lanes = new Lanes(make, "/a", state);
  expect(lanes.current.root).toBe("/b");
  // Slots carry over; a manager from before slots had one lane per folder.
  expect(lanes.list.map((l) => l.slot)).toEqual([0, 0, 2]);
  expect(lanes.spawn("/c").id).toBe(7);
  expect(lanes.spawn("/a").slot).toBe(1);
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
test("opening a dashboard task shows the lane of exactly that folder and slot", () => {
  const lanes = new Lanes(make, "/home");
  const blank = lanes.current;
  // An idle blank lane is replaced rather than piling up lanes.
  const a1 = lanes.open("/a", 1, () => true);
  expect([a1.root, a1.slot]).toEqual(["/a", 1]);
  expect(lanes.list).toEqual([a1]);
  expect(lanes.list).not.toContain(blank);
  // Opening it again selects the same lane.
  lanes.spawn("/b");
  expect(lanes.open("/a", 1, () => true)).toBe(a1);
  expect(lanes.current).toBe(a1);
  // A running or non-reusable lane stays; the task gets a lane beside it.
  a1.pty = {};
  const a0 = lanes.open("/a", 0, () => true);
  expect(lanes.list).toContain(a1);
  expect([a0.root, a0.slot]).toEqual(["/a", 0]);
  const c = lanes.open("/c", 0, () => false);
  expect(lanes.list).toContain(a0);
  expect(lanes.current).toBe(c);
});
