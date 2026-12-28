import { statSync } from "node:fs";
import type { BoardTarget } from "../shared";
import type { Drafts } from "./drafts";
import type { Epics } from "./epics";
import type { Projects } from "./projects";
import type { Session } from "./session";
import { validSlot, rememberSlot } from "./slots";
import { Scanner, classify, parseDraftKey } from "./dashboard";

export const tag = (found: ReturnType<Epics["of"]>) =>
  found && {
    id: found.epic.id,
    goal: found.epic.terms.goal,
    task: found.task.id,
  };

type Lane = {
  root: string;
  slot: number;
  id: number;
  pty?: unknown;
  session: Session;
};
export function dashboardAccess(
  store: string,
  registry: Projects,
  folders: () => string[],
  drafts: Drafts,
  epics: Epics,
  lanes: () => Lane[],
) {
  const scanner = new Scanner(store);
  // Folders whose work the dashboard lists and may open: the folders the
  // person chose (registered projects and recent folders), so opening an
  // item never makes an unchosen folder a place where goals run. A missing
  // folder is skipped.
  function known() {
    const names = new Map<string, string>();
    try {
      for (const p of registry.list()) names.set(p.root, p.name);
    } catch {}
    const roots = new Set([...names.keys(), ...folders()]);
    return [...roots]
      .filter((root) => {
        try {
          return statSync(root).isDirectory();
        } catch {
          return false;
        }
      })
      .map((root) => ({
        root,
        project: names.get(root) || root.split("/").pop() || root,
      }));
  }
  function board() {
    const roots = known();
    const entries = drafts.entries();
    for (const [key] of entries) {
      const draft = parseDraftKey(key);
      if (draft) rememberSlot(draft.root, draft.slot);
    }
    const { histories, skipped } = scanner.scan(roots);
    const exists = new Set(roots.map((r) => r.root));
    const board = classify({
      histories,
      skipped,
      name: (root) =>
        roots.find((r) => r.root === root)?.project ?? root.split("/").pop()!,
      lanes: lanes().map((l) => ({
        id: l.id,
        root: l.root,
        slot: l.slot,
        task: l.session.memory.task,
        goal: l.session.memory.goal,
        live: !!l.pty || l.session.finishing,
        attention: l.session.mood === "attention",
        status: l.session.status,
      })),
      drafts: entries
        .filter(([key]) => exists.has(parseDraftKey(key)?.root ?? ""))
        .map(([key, draft]) => ({ key, draft })),
    });
    for (const list of [board.running, board.waiting, board.done])
      for (const item of list) {
        if (item.draft) continue;
        const found = epics.of(item);
        item.epic = tag(found);
        if (found?.task.state === "cancelled") item.status = "취소됨";
      }
    return board;
  }
  // An item the dashboard may open: a known folder and a slot in range.
  function item(raw: unknown): BoardTarget {
    const t = (raw ?? {}) as Record<string, unknown>;
    const slot = Number(t.slot);
    const entry = known().find((r) => r.root === t.root);
    if (!entry || !validSlot(entry.root, slot))
      throw Error("열 수 없는 작업입니다");
    return {
      root: entry.root,
      slot,
      task: Number.isInteger(t.task) ? (t.task as number) : undefined,
    };
  }
  function record(raw: unknown) {
    const t = item(raw);
    if (t.task === undefined) throw Error("작업 기록을 찾을 수 없습니다");
    const project = known().find((r) => r.root === t.root)?.project ?? t.root;
    return scanner.record(t.root, t.slot, t.task, project);
  }
  return { board, item, record };
}
