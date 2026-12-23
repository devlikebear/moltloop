// Moltloop's own source folder, where it finds new versions of itself. An app
// opened from Finder does not start in it, so the folder is remembered once
// the person has chosen it as a project.
import { existsSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { readJSONSafe, writeJSON } from "./fs";
const file = (store: string) => join(store, "source.json");
export function isSource(dir: string) {
  return (
    readJSONSafe<{ name?: unknown } | null>(join(dir, "package.json"), null)
      ?.name === "moltloop" &&
    existsSync(join(dir, "electron.vite.config.ts")) &&
    existsSync(join(dir, "src/main/bootstrap.ts"))
  );
}
// A linked worktree (its .git is a file) holds work in progress and may be
// deleted at any time: it is a source only when the app was started in it.
function lasting(dir: string) {
  try {
    return isSource(dir) && !statSync(join(dir, ".git")).isFile();
  } catch {
    return isSource(dir);
  }
}
// The folder the app was started in wins, for that run only. Otherwise the
// remembered folder, or else the first of the given project folders that is
// Moltloop's source, which is then remembered.
export function locate(store: string, cwd: string, folders: string[]) {
  if (isSource(cwd)) return cwd;
  const saved = readJSONSafe<{ root?: unknown } | null>(file(store), null);
  if (typeof saved?.root === "string" && lasting(saved.root)) return saved.root;
  const found = folders.find(lasting);
  if (!found) return undefined;
  const root = realpathSync(found);
  writeJSON(file(store), { root });
  return root;
}
