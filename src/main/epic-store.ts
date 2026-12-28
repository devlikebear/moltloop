import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Epic } from "../epic";
import { readJSONSafe, writeJSON } from "./fs";
const usable = (e: Epic) =>
  e?.version === 1 &&
  typeof e.id === "string" &&
  Array.isArray(e.tasks) &&
  Array.isArray(e.log) &&
  Array.isArray(e.events) &&
  Array.isArray(e.terms?.folders);
export class EpicStore {
  constructor(private dir: string) {}
  load() {
    let names: string[] = [];
    try {
      names = readdirSync(this.dir).filter((n) => n.startsWith("epic-"));
    } catch {}
    return names
      .map((n) => readJSONSafe<Epic>(join(this.dir, n), undefined as never))
      .filter(usable)
      .sort((a, b) => a.created.localeCompare(b.created));
  }
  save(epic: Epic) {
    epic.changed = new Date().toISOString();
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeJSON(join(this.dir, "epic-" + epic.id + ".json"), epic);
  }
}
