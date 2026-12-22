import { expect, test } from "vitest";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Memory, historyFile } from "../src/main/memory";
import {
  classify,
  parseDraftKey,
  Scanner,
  summarize,
  type LaneInfo,
} from "../src/main/dashboard";
import { ATTACH_MARKER, scopeKey, type Board, type Draft } from "../src/shared";
const store = () => mkdtempSync(join(tmpdir(), "board-"));
const folder = (name: string) => {
  const dir = join(mkdtempSync(join(tmpdir(), "proj-")), name);
  mkdirSync(dir);
  return dir;
};
const draft = (goal: string, more: Partial<Draft> = {}): Draft => ({
  goal,
  message: "",
  note: "",
  goalFiles: [],
  promptFiles: [],
  ...more,
});
const goals = (b: Board, group: keyof Omit<Board, "skipped">) =>
  b[group].map((i) => i.goal);
function build(
  dir: string,
  roots: string[],
  lanes: LaneInfo[] = [],
  drafts: Record<string, Draft> = {},
) {
  const { histories, skipped } = new Scanner(dir).scan(
    roots.map((root) => ({ root, project: root.split("/").pop()! })),
  );
  return classify({
    histories,
    skipped,
    lanes,
    drafts: Object.entries(drafts).map(([key, draft]) => ({ key, draft })),
  });
}
test("groups work by status, with counts matching the lists", () => {
  const dir = store();
  const a = folder("alpha"),
    b = folder("beta");
  const done = new Memory(dir, a);
  done.start("ship login" + ATTACH_MARKER + '["/tmp/x.png"])');
  done.finish("완료 · 검증 명령 통과");
  const stopped = new Memory(dir, b);
  stopped.start("write docs");
  stopped.record("progress", "half way");
  const board = build(dir, [a, b], [], {
    [scopeKey(b, 0, 1)]: draft("plan release"),
  });
  expect(goals(board, "done")).toEqual(["ship login"]);
  expect(board.done[0].ended).toBe("완료 · 검증 명령 통과");
  expect(board.done[0].project).toBe("alpha");
  expect(board.waiting.map((i) => [i.kind, i.goal]).sort()).toEqual([
    ["draft", "plan release"],
    ["stopped", "write docs"],
  ]);
  expect(board.running).toEqual([]);
  // Every item says what it is, where, and when it last moved.
  for (const i of [...board.done, ...board.waiting]) {
    expect(i.project).toBeTruthy();
    expect(i.status).toBeTruthy();
    expect(i.root).toMatch(/alpha|beta/);
  }
  expect(board.waiting.find((i) => i.kind === "stopped")!.time).toMatch(
    /^\d{4}-/,
  );
});
test("earlier finished tasks in a folder stay completed; replaced unfinished ones vanish", () => {
  const dir = store();
  const a = folder("repo");
  const m = new Memory(dir, a);
  m.start("first");
  m.finish("완료 · 검증 명령 통과");
  m.start("abandoned");
  m.record("progress", "never done");
  m.start("third");
  m.finish("완료 보고 · 검증 결과 검토");
  m.start("current");
  const board = build(dir, [a]);
  expect(goals(board, "done").sort()).toEqual(["first", "third"]);
  // Only the current task can be resumed.
  expect(goals(board, "waiting")).toEqual(["current"]);
  expect([...board.done, ...board.waiting].map((i) => i.goal)).not.toContain(
    "abandoned",
  );
});
test("a reopened task is no longer completed; legacy completions still are", () => {
  const dir = store();
  const a = folder("reopen"),
    old = folder("legacy");
  const m = new Memory(dir, a);
  m.start("goal");
  m.finish("완료 · 검증 명령 통과");
  m.record("instruction", "one more thing");
  // A history written before finished rows: completion only by its state.
  writeFileSync(
    historyFile(dir, old),
    [
      { task: 1, time: "2026-01-01T00:00:00Z", kind: "goal", text: "old" },
      {
        task: 1,
        time: "2026-01-01T00:01:00Z",
        kind: "state",
        text: "완료 · 검증 명령 통과 · 추천 프롬프트 대기",
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
  );
  const board = build(dir, [a, old]);
  expect(goals(board, "waiting")).toEqual(["goal"]);
  expect(goals(board, "done")).toEqual(["old"]);
  expect(board.done[0].ended).toBe("완료 · 검증 명령 통과");
});
test("further lanes in one folder are found by slot after a restart", () => {
  const dir = store();
  const a = folder("shared");
  new Memory(dir, a, 0).start("slot zero");
  const second = new Memory(dir, a, 1);
  second.start("slot one");
  second.finish("완료 · 검증 명령 통과");
  // Slot 1 was closed; slot 2 kept going.
  new Memory(dir, a, 3).start("slot three");
  const board = build(dir, [a]);
  expect(board.done.map((i) => [i.goal, i.slot])).toEqual([["slot one", 1]]);
  expect(
    board.waiting.map((i) => [i.goal, i.slot]).sort((x, y) => +x[1] - +y[1]),
  ).toEqual([
    ["slot zero", 0],
    ["slot three", 3],
  ]);
});
test("a finished session with its terminal open appears once, in 진행 중", () => {
  const dir = store();
  const a = folder("live");
  const m = new Memory(dir, a, 1);
  m.start("earlier");
  m.finish("완료 · 검증 명령 통과");
  m.start("running and done");
  m.finish("완료 · 검증 명령 통과");
  const lane = {
    id: 7,
    root: a,
    slot: 1,
    task: 2,
    goal: "running and done",
    live: true,
    attention: false,
    status: "완료 · 검증 명령 통과 · 추천 없음 · 입력 대기",
  };
  const open = build(dir, [a], [lane]);
  expect(goals(open, "running")).toEqual(["running and done"]);
  expect(open.running[0].ended).toBe("완료 · 검증 명령 통과");
  expect(goals(open, "done")).toEqual(["earlier"]);
  const all = [...open.running, ...open.waiting, ...open.done];
  expect(all.filter((i) => i.goal === "running and done")).toHaveLength(1);
  // Once the terminal closes it is listed as completed.
  const closed = build(dir, [a], [{ ...lane, live: false }]);
  expect(goals(closed, "done").sort()).toEqual(["earlier", "running and done"]);
  expect(closed.running).toEqual([]);
});
test("sessions needing attention lead 진행 중; otherwise newest first", () => {
  const dir = store();
  const roots = ["one", "two", "three"].map(folder);
  roots.forEach((r, n) => {
    const m = new Memory(dir, r);
    m.start("goal " + n);
  });
  const lane = (root: string, id: number, attention: boolean): LaneInfo => ({
    id,
    root,
    slot: 0,
    task: 1,
    goal: "",
    live: true,
    attention,
    status: attention ? "권한 확인 필요" : "작업 중",
  });
  const board = build(dir, roots, [
    lane(roots[0], 1, false),
    lane(roots[1], 2, true),
    lane(roots[2], 3, false),
  ]);
  expect(board.running[0].goal).toBe("goal 1");
  expect(board.running[0].attention).toBe(true);
  expect(board.running[0].status).toBe("권한 확인 필요");
  expect(board.running).toHaveLength(3);
  const times = board.running.slice(1).map((i) => i.time);
  expect([...times].sort().reverse()).toEqual(times);
});
test("only a written draft of the slot's current task is waiting", () => {
  const dir = store();
  const a = folder("drafts");
  const m = new Memory(dir, a);
  m.start("started goal");
  const board = build(dir, [a], [], {
    // Left over from before "started goal" started.
    [scopeKey(a, 0)]: draft("started goal"),
    [scopeKey(a, 1)]: draft("", { criteria: "terms only" }),
    [scopeKey(a, 1, 2)]: draft(""),
    "not a key": draft("garbage"),
  });
  const drafts = board.waiting.filter((i) => i.kind === "draft");
  expect(drafts.map((i) => i.draft)).toEqual([scopeKey(a, 1)]);
  expect(drafts[0].goal).toBe("(목표를 아직 쓰지 않은 초안)");
});
test("corrupt records are skipped without hiding the rest", () => {
  const dir = store();
  const a = folder("broken"),
    b = folder("fine");
  new Memory(dir, a).start("survives");
  appendFileSync(historyFile(dir, a), '{"task":1,"kind":"pro\nnull\n');
  new Memory(dir, b).start("other");
  // A history that is not text at all.
  writeFileSync(historyFile(dir, b, 1), Buffer.from([0, 255, 10, 1]));
  const board = build(dir, [a, b]);
  expect(goals(board, "waiting").sort()).toEqual(["other", "survives"]);
  expect(board.skipped).toBe(4);
});
test("the scanner reparses a history only when it changed", () => {
  const dir = store();
  const a = folder("cache");
  const m = new Memory(dir, a);
  m.start("first");
  const scanner = new Scanner(dir);
  const once = scanner.scan([{ root: a, project: "cache" }]).histories[0];
  expect(scanner.scan([{ root: a, project: "cache" }]).histories[0].tasks).toBe(
    once.tasks,
  );
  m.finish("완료 · 검증 명령 통과");
  const after = scanner.scan([{ root: a, project: "cache" }]).histories[0];
  expect(after.tasks).not.toBe(once.tasks);
  expect(after.tasks[0].ended).toBe("완료 · 검증 명령 통과");
});
test("a record shows one task's rows without tool noise", () => {
  const dir = store();
  const a = folder("record");
  const m = new Memory(dir, a);
  m.start("first");
  m.record("tool", "Bash");
  m.record("progress", "did it");
  m.finish("완료 · 검증 명령 통과");
  m.start("second");
  const r = new Scanner(dir).record(a, 0, 1, "record");
  expect(r.goal).toBe("first");
  expect(r.ended).toBe("완료 · 검증 명령 통과");
  expect(r.rows.map((x) => x.kind)).toEqual(["goal", "progress", "finished"]);
  expect(() => new Scanner(dir).record(a, 0, 9, "record")).toThrow();
});
test("summarize and draft keys", () => {
  expect(parseDraftKey(scopeKey("/a", 2))).toEqual({
    root: "/a",
    task: 2,
    slot: 0,
  });
  expect(parseDraftKey(scopeKey("/a", 2, 3))).toEqual({
    root: "/a",
    task: 2,
    slot: 3,
  });
  expect(parseDraftKey("[1,2]")).toBeUndefined();
  expect(
    summarize([
      { task: 0, time: "t0", kind: "decision", text: "note" },
      { task: 1, time: "t1", kind: "goal", text: "g" },
      { task: 1, time: "t2", kind: "progress", text: "p" },
    ]),
  ).toEqual([{ task: 1, goal: "g", ended: "", time: "t2" }]);
});
