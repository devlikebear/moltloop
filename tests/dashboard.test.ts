import { expect, test } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "../src/main/memory";
import {
  REFUSE,
  archive,
  archivedKeys,
  classify,
  collect,
  remove,
  restore,
  taskKey,
} from "../src/main/dashboard";
import { ATTACH_MARKER } from "../src/shared";

const setup = () => {
  const base = mkdtempSync(join(tmpdir(), "molt-dash-"));
  const store = join(base, "store");
  const project = join(base, "project");
  mkdirSync(store);
  mkdirSync(project);
  return { store, project };
};

test("finished summaries are done; unfinished or running tasks are active", () => {
  expect(classify("", false, false)).toBe("active");
  expect(classify("완료 · 검증 명령 통과", false, false)).toBe("done");
  expect(classify("완료 · 검증 명령 통과", true, false)).toBe("active");
  expect(classify("", true, true)).toBe("active");
  expect(classify("", false, true)).toBe("archived");
  expect(classify("완료", false, true)).toBe("archived");
});

test("each folder and slot gives its latest task with name, summary, state and time", () => {
  const { store, project } = setup();
  const a = new Memory(store, project);
  a.start("old goal");
  a.finish("완료 · 첫 번째");
  a.start("fix login" + ATTACH_MARKER + '["/tmp/x.png"])');
  const b = new Memory(store, project, 1);
  b.start("parallel goal");
  b.finish("완료 · 검증 명령 통과");
  // A folder without any record gives nothing.
  const empty = join(project, "..", "empty");
  mkdirSync(empty);
  const tasks = collect(store, [project, empty], []);
  expect(tasks).toHaveLength(2);
  const first = tasks.find((t) => t.slot === 0)!;
  expect(first).toMatchObject({
    name: "project",
    goal: "fix login",
    task: 2,
    state: "active",
    finished: "",
    running: false,
  });
  expect(first.time).toBe(new Memory(store, project).time);
  expect(first.time).not.toBe("");
  const second = tasks.find((t) => t.slot === 1)!;
  expect(second).toMatchObject({
    goal: "parallel goal",
    state: "done",
    finished: "완료 · 검증 명령 통과",
  });
});

test("a running lane keeps a finished task in progress", () => {
  const { store, project } = setup();
  const memory = new Memory(store, project);
  memory.start("goal");
  memory.finish("완료");
  const [task] = collect(
    store,
    [project],
    [{ root: project, slot: 0, running: true, memory }],
  );
  expect(task.state).toBe("active");
  expect(task.running).toBe(true);
});

test("archiving moves a task to archived, restoring brings it back, and both survive restart", () => {
  const { store, project } = setup();
  const m = new Memory(store, project);
  m.start("goal");
  m.finish("완료");
  const [task] = collect(store, [project], []);
  expect(task.state).toBe("done");
  archive(store, task.key, false);
  // A fresh read of the store, as after relaunching the app.
  expect(archivedKeys(store).has(task.key)).toBe(true);
  expect(collect(store, [project], [])[0].state).toBe("archived");
  restore(store, task.key);
  expect(archivedKeys(store).has(task.key)).toBe(false);
  expect(collect(store, [project], [])[0].state).toBe("done");
  // An in-progress task archives too.
  m.start("next goal");
  const [next] = collect(store, [project], []);
  expect(next.state).toBe("active");
  archive(store, next.key, false);
  expect(collect(store, [project], [])[0].state).toBe("archived");
  // A new goal in the same lane is not archived along with the old one.
  m.start("third goal");
  expect(collect(store, [project], [])[0].state).toBe("active");
});

test("a damaged archive file reads as empty", () => {
  const { store } = setup();
  writeFileSync(join(store, "archived-tasks.json"), '{"x":1}');
  expect(archivedKeys(store).size).toBe(0);
});

test("a running task refuses archive and delete with a Korean reason", () => {
  const { store, project } = setup();
  const memory = new Memory(store, project);
  memory.start("goal");
  const target = { root: project, slot: 0, task: 1 };
  expect(() => archive(store, taskKey(target), true)).toThrow(REFUSE.archive);
  expect(REFUSE.archive).toMatch(/실행 중인 작업은 보관할 수 없습니다/);
  let asked = false;
  expect(() =>
    remove(store, target, true, () => (asked = true), memory),
  ).toThrow(REFUSE.remove);
  expect(REFUSE.remove).toMatch(/실행 중인 작업은 삭제할 수 없습니다/);
  // Refused before the person is even asked; nothing changed.
  expect(asked).toBe(false);
  expect(archivedKeys(store).size).toBe(0);
  expect(new Memory(store, project).goal).toBe("goal");
});

test("delete happens only after confirmation, and leaves the project untouched", () => {
  const { store, project } = setup();
  // A project folder with files, a git folder and a worktree marker.
  writeFileSync(join(project, "index.ts"), "export {}\n");
  mkdirSync(join(project, ".git", "refs", "heads"), { recursive: true });
  writeFileSync(join(project, ".git", "refs", "heads", "molt-1"), "abc\n");
  mkdirSync(join(project, ".moltloop", "worktrees", "1"), { recursive: true });
  const before = JSON.stringify(
    readdirSync(project, { recursive: true }).sort(),
  );
  const other = new Memory(store, project, 1);
  other.start("keep me");
  const m = new Memory(store, project);
  m.start("goal to delete");
  const [task] = collect(store, [project], []).filter((t) => t.slot === 0);
  archive(store, task.key, false);
  // Declined: nothing is removed.
  expect(remove(store, task, false, () => false)).toBe(false);
  expect(collect(store, [project], [])).toHaveLength(2);
  expect(archivedKeys(store).has(task.key)).toBe(true);
  // Confirmed: the record and its archive mark are gone.
  expect(remove(store, task, false, () => true)).toBe(true);
  const left = collect(store, [project], []);
  expect(left.map((t) => t.goal)).toEqual(["keep me"]);
  expect(archivedKeys(store).has(task.key)).toBe(false);
  expect(new Memory(store, project).goal).toBe("");
  // The project folder is exactly as it was.
  expect(JSON.stringify(readdirSync(project, { recursive: true }).sort())).toBe(
    before,
  );
  expect(readFileSync(join(project, "index.ts"), "utf8")).toBe("export {}\n");
  expect(existsSync(join(project, ".moltloop", "worktrees", "1"))).toBe(true);
});

test("deleting through a live lane resets its memory so new work starts clean", () => {
  const { store, project } = setup();
  const memory = new Memory(store, project);
  memory.start("goal");
  const target = { root: project, slot: 0, task: 1 };
  expect(remove(store, target, false, () => true, memory)).toBe(true);
  expect(memory.task).toBe(0);
  expect(memory.goal).toBe("");
  expect(collect(store, [project], [])).toEqual([]);
  memory.start("fresh");
  expect(new Memory(store, project).task).toBe(1);
});

test("a stale delete request is refused", () => {
  const { store, project } = setup();
  const m = new Memory(store, project);
  m.start("one");
  m.start("two");
  expect(() =>
    remove(store, { root: project, slot: 0, task: 1 }, false, () => true),
  ).toThrow(REFUSE.stale);
  expect(new Memory(store, project).goal).toBe("two");
});
