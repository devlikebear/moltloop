import { readSelection, type Models } from "../models";
import { providerOf, type Provider } from "../shared";
import { readFileSync, statSync, existsSync } from "node:fs";
import { ending, historyFile, parseHistory, type Entry } from "./memory";
import { slots } from "./slots";
import type { Origin } from "./candidate";
import type { Publication } from "./publish";
import type { Workspace } from "./finish";
export type TaskSummary = {
  task: number;
  goal: string;
  // How it ended, or "" while work remains.
  ended: string;
  // Time of its last row.
  time: string;
};
// Tasks that have a goal, oldest first.
export function summarize(rows: Entry[]): TaskSummary[] {
  const byTask = new Map<number, Entry[]>();
  for (const r of rows) {
    const list = byTask.get(r.task);
    if (list) list.push(r);
    else byTask.set(r.task, [r]);
  }
  const out: TaskSummary[] = [];
  for (const [task, list] of byTask) {
    const goal = list.find((r) => r.kind === "goal");
    if (!goal) continue;
    out.push({
      task,
      goal: goal.text,
      ended: ending(list),
      time: list.at(-1)!.time,
    });
  }
  return out.sort((a, b) => a.task - b.task);
}
function origins(rows: Entry[]) {
  const found: { time: string; origin: Origin }[] = [];
  const work = new Map<number, string>();
  const publications = new Map<number, string>();
  const ends = new Map<number, string>();
  for (const { task, kind, text, time } of rows) {
    if (kind === "workspace") work.set(task, text);
    if (kind === "publication") publications.set(task, text);
    if (kind === "finished") ends.set(task, time);
    if (kind === "instruction") ends.delete(task);
  }
  for (const [task, time] of ends) {
    if (!work.has(task)) continue;
    let origin: Origin = { finish: "local" };
    try {
      const { state }: { state: Publication } = JSON.parse(
        publications.get(task)!,
      );
      const { repo }: Workspace = JSON.parse(work.get(task)!);
      origin = {
        finish: "pr",
        commit: state.merge ?? state.head,
        pr: state.number,
        repo,
      };
    } catch {}
    found.push({ time, origin });
  }

  return found;
}
function index(rows: Entry[], bad: number) {
  let last: Entry | undefined;
  const models = new Map<Provider, Entry>();
  for (const row of rows) {
    if (
      (row.kind === "goal" || row.kind === "provider") &&
      (!last || row.time >= last.time)
    )
      last = row;
    if (row.kind === "model") {
      const entry = readSelection(row.text);
      if (entry && row.time >= (models.get(entry.provider)?.time ?? ""))
        models.set(entry.provider, row);
    }
  }
  return {
    bad,
    current: rows.at(-1)?.task ?? 0,
    tasks: summarize(rows),
    origins: origins(rows),
    selections: [...(last ? [last] : []), ...models.values()],
  };
}
// Only derived summaries are retained. Full transcripts are read on demand.
const cache = new Map<
  string,
  { stamp: string; value: ReturnType<typeof index> }
>();
function read(file: string) {
  const st = statSync(file, { bigint: true });
  const stamp = [st.ino, st.size, st.mtimeNs, st.ctimeNs].join(":");
  const entry = cache.get(file);
  if (entry?.stamp === stamp) return entry.value;
  const { rows, bad } = parseHistory(readFileSync(file, "utf8"));
  const value = index(rows, bad);
  if (cache.size >= 512) cache.delete(cache.keys().next().value!);
  cache.set(file, { stamp, value });
  return value;
}
export function* historiesFor(
  dir: string,
  root: string,
  present: (file: string) => boolean = existsSync,
  onError?: (error: unknown) => void,
) {
  const path = (slot: number) => historyFile(dir, root, slot);
  for (const slot of slots(root, (i) => present(path(i)))) {
    const file = path(slot);
    if (!present(file)) {
      cache.delete(file);
      continue;
    }
    try {
      yield { slot, ...read(file) };
    } catch (e) {
      if (!onError) throw e;
      onError(e);
    }
  }
}
// What a folder's goals used last, over all of its lanes. A goal recorded
// before there was a choice ran with Claude Code.
export function projectDefaults(dir: string, root: string) {
  let provider: Provider = "claude",
    time = "";
  const models: Models = {},
    times: Partial<Record<Provider, string>> = {};
  for (const { selections } of historiesFor(dir, root)) {
    for (const row of selections) {
      if (
        (row.kind === "goal" || row.kind === "provider") &&
        row.time >= time
      ) {
        time = row.time;
        provider = providerOf(row.kind === "provider" ? row.text : undefined);
      }
      if (row.kind !== "model") continue;
      const entry = readSelection(row.text);
      if (!entry || row.time < (times[entry.provider] ?? "")) continue;
      times[entry.provider] = row.time;
      models[entry.provider] = entry.tuning;
    }
  }
  return { provider, models };
}
export function lastProvider(dir: string, root: string) {
  return projectDefaults(dir, root).provider;
}
