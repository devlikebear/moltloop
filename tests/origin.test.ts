import { beforeEach, expect, test } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { locate } from "../src/main/origin";
import { fingerprint } from "../src/main/build-id";
let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "molt-origin-")));
});
function source(name: string, git: "folder" | "file" = "folder") {
  const root = join(dir, name);
  mkdirSync(join(root, "src/main"), { recursive: true });
  writeFileSync(join(root, "package.json"), '{"name":"moltloop"}');
  writeFileSync(join(root, "electron.vite.config.ts"), "");
  writeFileSync(join(root, "src/main/bootstrap.ts"), "");
  if (git === "folder") mkdirSync(join(root, ".git"));
  else writeFileSync(join(root, ".git"), "gitdir: elsewhere");
  return root;
}
test("an app opened from Finder remembers its source among the projects", () => {
  const other = join(dir, "other");
  mkdirSync(other);
  expect(locate(dir, "/", [other])).toBeUndefined();
  const root = source("moltloop");
  expect(locate(dir, "/", [other, root])).toBe(root);
  // Still known once it is no longer a recent folder...
  expect(locate(dir, "/", [])).toBe(root);
  // ...and not swapped for another copy.
  expect(locate(dir, "/", [source("copy")])).toBe(root);
  rmSync(root, { recursive: true });
  expect(locate(dir, "/", [])).toBeUndefined();
});
test("a linked worktree is the source only for an app started in it", () => {
  const root = source("worktree", "file");
  expect(locate(dir, "/", [root])).toBeUndefined();
  expect(locate(dir, root, [])).toBe(root);
  expect(locate(dir, "/", [])).toBeUndefined();
});
test("a version number alone is not a new build, a dependency is", () => {
  const root = source("moltloop");
  const write = (version: string, dependencies = {}) => {
    const json = { name: "moltloop", version, dependencies };
    writeFileSync(join(root, "package.json"), JSON.stringify(json));
    writeFileSync(
      join(root, "package-lock.json"),
      JSON.stringify({ ...json, packages: { "": json } }),
    );
    return fingerprint(root);
  };
  const old = write("0.3.0");
  expect(write("0.4.0")).toBe(old);
  expect(write("0.4.0", { diff: "9.0.0" })).not.toBe(old);
});
