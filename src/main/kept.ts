// The version of Moltloop applied last, kept in the user data folder so that
// the next launch starts it. The installed app is never changed: its signature,
// and the macOS permissions tied to it, stay as they are.
import {
  constants,
  existsSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { cp, mkdir, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { basename, isAbsolute, join, relative } from "node:path";
import { readJSONSafe, writeJSON } from "./fs";
type Pointer = {
  // Its folder: the build id, and a suffix that keeps a rebuilt version apart
  // from the same one still open for going back to.
  name: string;
  // The installed app this version was applied on. Installing another build
  // makes the kept version outdated.
  base: string;
  // Set while this version starts. Still set at the next launch: it never
  // finished starting.
  starting?: boolean;
};
const NAME = /^[0-9a-f]{16}-[0-9a-f]{6}$/;
export class Kept {
  readonly dir: string;
  private file: string;
  constructor(
    store: string,
    // The build id of the installed app.
    private base: string,
    // The installed app's native packages, copied next to every version.
    private modules: string,
  ) {
    // Built files know themselves by their real path; see owner().
    this.dir = join(realpathSync(store), "versions");
    this.file = join(store, "version.json");
  }
  private read() {
    const saved = readJSONSafe<Pointer | null>(this.file, null);
    return saved && NAME.test(saved.name) ? saved : undefined;
  }
  // Put a checked build where it can start from, next to its packages.
  async stage(from: string, id: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const to = join(this.dir, id + "-" + randomBytes(3).toString("hex"));
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await mkdir(to, { mode: 0o700 });
    const filter = () => {
      signal?.throwIfAborted();
      return true;
    };
    try {
      await cp(join(from, "out"), join(to, "out"), { recursive: true, filter });
      await cp(join(from, "package.json"), join(to, "package.json"), {
        filter,
      });
      await cp(this.modules, join(to, "node_modules"), {
        recursive: true,
        mode: constants.COPYFILE_FICLONE,
        filter,
      });
      signal?.throwIfAborted();
      return to;
    } catch (e) {
      await rm(to, { recursive: true, force: true });
      throw e;
    }
  }
  // The folder of the version the next launch starts, if any.
  get next() {
    const saved = this.read();
    return saved && join(this.dir, saved.name);
  }
  // The folder of the kept version this file is in, or undefined for a file
  // of the installed app.
  owner(path: string) {
    const inside = relative(this.dir, path);
    const name = inside.split("/")[0];
    return !isAbsolute(inside) && NAME.test(name)
      ? join(this.dir, name)
      : undefined;
  }
  // Start the version in this folder from now on; without one, the installed
  // app.
  use(dir?: string) {
    if (dir)
      writeJSON(this.file, {
        name: basename(dir),
        base: this.base,
      } satisfies Pointer);
    else rmSync(this.file, { force: true });
  }
  // The folder of the version to start, or why the installed app starts
  // instead. Versions no longer used are deleted here, when none is running.
  begin(): { dir?: string; reason?: string } {
    const saved = this.read();
    let reason: string | undefined;
    let dir: string | undefined;
    if (saved && saved.base === this.base) {
      const path = join(this.dir, saved.name);
      if (saved.starting)
        reason = "적용한 버전이 시작되지 않아 설치된 버전으로 열었습니다";
      else if (!existsSync(join(path, "out/main/manager.js")))
        reason = "적용한 버전의 파일이 없어 설치된 버전으로 열었습니다";
      else dir = path;
    }
    if (dir) writeJSON(this.file, { ...saved, starting: true });
    else this.use();
    if (existsSync(this.dir))
      for (const name of readdirSync(this.dir))
        if (!dir || name !== saved!.name)
          rmSync(join(this.dir, name), { recursive: true, force: true });
    return { dir, reason };
  }
  // The version begin() returned is up and running.
  started() {
    const saved = this.read();
    if (saved?.starting) this.use(saved.name);
  }
}
