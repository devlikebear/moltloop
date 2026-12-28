import { selectionLabel } from "../models";
import { readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { ending, historyFile, parseHistory, type Entry } from "./memory";
import {
  publicationText,
  stripAttached,
  written,
  PRODUCT,
  providerOf,
  type Board,
  type BoardItem,
  type BoardRecord,
  type Draft,
} from "../shared";
// The home dashboard is built only from data that already exists: each
// folder/slot's history file (goal, finished and instruction rows), the
// drafts store and the open lanes. Nothing here stores task status.

import { historiesFor, type TaskSummary } from "./history-index";
export {
  summarize,
  projectDefaults,
  lastProvider,
  type TaskSummary,
} from "./history-index";
export { MAX_SLOT } from "./slots";
export type History = {
  root: string;
  slot: number;
  project: string;
  // The task the folder/slot works on now: the task of its last row, as
  // Memory counts it. Only this task can be resumed.
  current: number;
  tasks: TaskSummary[];
};
export type LaneInfo = {
  id: number;
  root: string;
  slot: number;
  task: number;
  goal: string;
  live: boolean;
  attention: boolean;
  status: string;
};
export type DraftInfo = { key: string; draft: Draft };
// Draft keys are scopeKey(root, task, slot): [root, task] or [root, task, slot].
export function parseDraftKey(key: string) {
  try {
    const v = JSON.parse(key);
    if (
      Array.isArray(v) &&
      typeof v[0] === "string" &&
      Number.isInteger(v[1]) &&
      (v[2] === undefined || Number.isInteger(v[2]))
    )
      return {
        root: v[0] as string,
        task: v[1] as number,
        slot: (v[2] ?? 0) as number,
      };
  } catch {}
  return undefined;
}
const where = (root: string, slot: number) => root + "\0" + slot;
const newest = (a: BoardItem, b: BoardItem) =>
  b.time.localeCompare(a.time) || a.key.localeCompare(b.key);
export function classify({
  histories,
  lanes,
  drafts,
  name = (root) => basename(root) || root,
  skipped = 0,
}: {
  histories: History[];
  lanes: LaneInfo[];
  drafts: DraftInfo[];
  name?: (root: string) => string;
  skipped?: number;
}): Board {
  const board: Board = { running: [], waiting: [], done: [], skipped };
  const project = (root: string) =>
    histories.find((h) => h.root === root)?.project ?? name(root);
  const item = (
    v: Omit<BoardItem, "key" | "project" | "goal"> & { goal: string },
  ): BoardItem => ({
    ...v,
    key: [v.kind, v.root, v.slot, v.task, v.draft ?? ""].join("\0"),
    project: project(v.root),
    goal: stripAttached(v.goal).trim(),
  });
  const history = new Map(histories.map((h) => [where(h.root, h.slot), h]));
  // A live session is listed once, in 진행 중, even after its task was
  // recorded as finished: while its terminal is open it can still take
  // instructions, which would reopen the task. Its finished task joins 완료
  // only once the terminal closes.
  const live = new Set<string>();
  for (const lane of lanes) {
    if (!lane.live) continue;
    const h = history.get(where(lane.root, lane.slot));
    const task = h?.tasks.find((t) => t.task === lane.task);
    live.add(where(lane.root, lane.slot) + "\0" + lane.task);
    board.running.push(
      item({
        group: "running",
        kind: "live",
        root: lane.root,
        slot: lane.slot,
        task: lane.task,
        goal: task?.goal ?? lane.goal,
        status: lane.status,
        ended: task?.ended ?? "",
        time: task?.time ?? "",
        attention: lane.attention,
      }),
    );
  }
  for (const h of histories)
    for (const t of h.tasks) {
      if (live.has(where(h.root, h.slot) + "\0" + t.task)) continue;
      const base = {
        root: h.root,
        slot: h.slot,
        task: t.task,
        goal: t.goal,
        time: t.time,
        attention: false,
      };
      if (t.ended)
        board.done.push(
          item({
            ...base,
            group: "done",
            kind: "done",
            status: "완료",
            ended: t.ended,
          }),
        );
      // Only the current task can be resumed. An older task replaced before
      // it finished is neither completed nor waiting, so it is not listed.
      else if (t.task === h.current)
        board.waiting.push(
          item({
            ...base,
            group: "waiting",
            kind: "stopped",
            status: "멈춤 · 이어서 실행 가능",
            ended: "",
          }),
        );
    }
  for (const { key, draft } of drafts) {
    const at = parseDraftKey(key);
    if (!at || !written(draft)) continue;
    // A draft saved for an earlier task is left over from a goal that has
    // since started; only the draft of the slot's current task is open.
    const current = history.get(where(at.root, at.slot))?.current ?? 0;
    if (at.task !== current) continue;
    board.waiting.push(
      item({
        group: "waiting",
        kind: "draft",
        root: at.root,
        slot: at.slot,
        task: at.task,
        goal: draft.goal?.trim() ? draft.goal : "(목표를 아직 쓰지 않은 초안)",
        status: "초안 · 시작 전",
        ended: "",
        time: draft.saved ?? "",
        attention: false,
        draft: key,
      }),
    );
  }
  // Newest first; in 진행 중 the items needing attention come first.
  board.running.sort(
    (a, b) => Number(b.attention) - Number(a.attention) || newest(a, b),
  );
  board.waiting.sort(newest);
  board.done.sort(newest);
  return board;
}
// Reads histories through known folders and their slots. A history file is
// parsed again only when its size or modification time changed, so frequent
// state refreshes stay cheap.
export class Scanner {
  constructor(private dir: string) {}
  scan(roots: { root: string; project: string }[]) {
    let names: Set<string>;
    try {
      names = new Set(readdirSync(this.dir));
    } catch {
      names = new Set();
    }
    const histories: History[] = [];
    let skipped = 0;
    for (const { root, project } of roots) {
      for (const { slot, bad, current, tasks } of historiesFor(
        this.dir,
        root,
        (file) => names.has(basename(file)),
        () => skipped++,
      )) {
        skipped += bad;
        histories.push({ root, project, slot, current, tasks });
      }
    }
    return { histories, skipped };
  }
  // One task's record, read fresh, for viewing without restarting it.
  record(root: string, slot: number, task: number, project: string) {
    const file = historyFile(this.dir, root, slot);
    let rows: Entry[] = [];
    try {
      rows = parseHistory(readFileSync(file, "utf8")).rows;
    } catch {}
    const own = rows.filter((r) => r.task === task);
    const goal = own.find((r) => r.kind === "goal");
    if (!goal) throw Error("작업 기록을 찾을 수 없습니다");
    return {
      goal: stripAttached(goal.text),
      ended: ending(own),
      project,
      rows: own
        .filter(
          (r) =>
            r.kind !== "tool" && r.kind !== "workspace" && r.kind !== "brief",
        )
        .map(({ time, kind, text }) => ({
          time,
          kind,
          text:
            kind === "model"
              ? selectionLabel(text)
              : kind === "publication"
                ? publicationText(text)
                : kind === "provider"
                  ? PRODUCT[providerOf(text)]
                  : text,
        })),
    } satisfies BoardRecord;
  }
}
