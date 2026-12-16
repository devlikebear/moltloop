// Project folders the person chose, newest first. A goal runs only in a
// folder from this list, so a launch from Finder (cwd "/") never silently
// works in the wrong place.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkpoint, readJSON } from "./update";
const LIMIT = 8;
const file = (store: string) => join(store, "recent-folders.json");
const folder = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};
export function recent(store: string): string[] {
  const list = readJSON<unknown>(file(store), []);
  return Array.isArray(list)
    ? list.filter((p): p is string => typeof p === "string" && folder(p))
    : [];
}
export function remember(store: string, path: string): string[] {
  const list = [path, ...recent(store).filter((p) => p !== path)].slice(
    0,
    LIMIT,
  );
  checkpoint(file(store), list);
  return list;
}
// The process folder is a project only when it was started from one: not "/"
// and not inside a packaged app bundle.
export function usable(cwd: string) {
  return cwd !== "/" && !cwd.includes(".app/Contents") && existsSync(cwd);
}
