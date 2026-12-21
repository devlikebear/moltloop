// The dashboard's tasks: for every recent folder and lane slot, the latest
// goal left in its memory record. Classifying, archiving and deleting live
// here, apart from Electron, so they can be tested directly.
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { Memory, memoryFile } from "./memory";
import { checkpoint, readJSON } from "./update";
import {
  scopeKey,
  stripAttached,
  type DashboardTask,
  type TaskState,
} from "../shared";
// Slots probed per folder; lanes rarely go past a few.
export const SLOTS = 16;
export const REFUSE = {
  archive: "실행 중인 작업은 보관할 수 없습니다 · 먼저 작업을 종료하세요",
  remove: "실행 중인 작업은 삭제할 수 없습니다 · 먼저 작업을 종료하세요",
  stale: "작업 기록이 바뀌었습니다 · 대시보드를 다시 확인하세요",
};
// A lane the app holds: its memory is the live one for that folder and slot.
export type Live = {
  root: string;
  slot: number;
  running: boolean;
  memory: Memory;
};
type Target = { root: string; slot: number; task: number };
export const taskKey = (t: Target) => scopeKey(t.root, t.task, t.slot);
// Running beats everything: a running task cannot be put away. Otherwise an
// archived mark wins, then a finished summary.
export function classify(
  finished: string,
  running: boolean,
  archived: boolean,
): TaskState {
  if (running) return "active";
  if (archived) return "archived";
  return finished ? "done" : "active";
}
const file = (store: string) => join(store, "archived-tasks.json");
export function archivedKeys(store: string): Set<string> {
  const list = readJSON<unknown>(file(store), []);
  return new Set(
    Array.isArray(list)
      ? list.filter((k): k is string => typeof k === "string")
      : [],
  );
}
function save(store: string, keys: Set<string>) {
  checkpoint(file(store), [...keys]);
}
export function archive(store: string, key: string, running: boolean) {
  if (running) throw Error(REFUSE.archive);
  const keys = archivedKeys(store);
  keys.add(key);
  save(store, keys);
}
export function restore(store: string, key: string) {
  const keys = archivedKeys(store);
  if (keys.delete(key)) save(store, keys);
}
// Delete a task: only after the person confirmed, never while it runs. Erases
// its memory record and its archived mark; the project folder, its git
// branches and worktrees are never touched.
export function remove(
  store: string,
  target: Target,
  running: boolean,
  confirm: () => boolean,
  memory?: Memory,
) {
  if (running) throw Error(REFUSE.remove);
  const record = memory ?? new Memory(store, target.root, target.slot);
  if (record.task !== target.task || !record.goal) throw Error(REFUSE.stale);
  if (!confirm()) return false;
  record.forget();
  restore(store, taskKey(target));
  return true;
}
export function collect(
  store: string,
  roots: string[],
  lanes: Live[],
): DashboardTask[] {
  const archived = archivedKeys(store);
  const tasks: DashboardTask[] = [];
  const folders = [...new Set([...roots, ...lanes.map((l) => l.root)])];
  for (const root of folders) {
    const slots = new Set(
      lanes.filter((l) => l.root === root).map((l) => l.slot),
    );
    for (let slot = 0; slot < SLOTS; slot++)
      if (existsSync(memoryFile(store, root, slot))) slots.add(slot);
    for (const slot of [...slots].sort((a, b) => a - b)) {
      const lane = lanes.find((l) => l.root === root && l.slot === slot);
      const memory = lane?.memory ?? new Memory(store, root, slot);
      if (!memory.goal || !memory.task) continue;
      const target = { root, slot, task: memory.task };
      const key = taskKey(target);
      const running = !!lane?.running;
      const finished = memory.finished;
      tasks.push({
        ...target,
        key,
        name: basename(root) || root,
        goal: stripAttached(memory.goal),
        finished,
        running,
        state: classify(finished, running, archived.has(key)),
        time: memory.time,
      });
    }
  }
  return tasks.sort((a, b) => b.time.localeCompare(a.time));
}
