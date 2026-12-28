import { beforeEach, expect, test } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Kept } from "../src/main/kept";
const id = "0123456789abcdef";
let store: string, build: string, modules: string;
beforeEach(() => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "molt-kept-")));
  store = join(dir, "store");
  build = join(dir, "build");
  modules = join(dir, "modules");
  mkdirSync(store);
  mkdirSync(join(build, "out/main"), { recursive: true });
  mkdirSync(join(modules, "node-pty"), { recursive: true });
  writeFileSync(join(build, "out/main/manager.js"), "export {}");
  writeFileSync(join(build, "package.json"), "{}");
  writeFileSync(join(modules, "node-pty/index.js"), "pty");
});
const app = (base = "installed") => new Kept(store, base, modules);
test("an applied version starts at the next launch with its own packages", async () => {
  expect(app().begin()).toEqual({});
  const dir = await app().stage(build, id);
  // Checked but not applied: the installed app still starts.
  expect(app().next).toBeUndefined();
  app().use(dir);
  const next = app();
  expect(next.begin()).toEqual({ dir, reason: undefined });
  next.started();
  expect(app().begin().dir).toBe(dir);
  expect(
    readFileSync(join(dir, "node_modules/node-pty/index.js"), "utf8"),
  ).toBe("pty");
  expect(next.owner(join(dir, "out/main"))).toBe(dir);
  // The same folder through a link, as /var is on macOS.
  symlinkSync(store, store + "-link");
  const linked = new Kept(store + "-link", "installed", modules);
  expect(linked.owner(join(dir, "out/main"))).toBe(dir);
  expect(next.owner(join(store, "versions"))).toBeUndefined();
  expect(next.owner("/Applications/Moltloop.app/out/main")).toBeUndefined();
});
test("a version that never finished starting gives way to the installed app", async () => {
  app().use(await app().stage(build, id));
  expect(app().begin().dir).toBeDefined();
  // No started(): it crashed or hung. The next launch must not repeat it.
  const again = app().begin();
  expect(again.dir).toBeUndefined();
  expect(again.reason).toContain("설치된 버전으로 열었습니다");
  expect(app().begin()).toEqual({});
});
test("a version with missing files gives way to the installed app", async () => {
  const dir = await app().stage(build, id);
  app().use(dir);
  rmSync(join(dir, "out"), { recursive: true });
  expect(app().begin().reason).toContain("파일이 없어");
});
test("installing another build of the app replaces the kept version", async () => {
  app().use(await app().stage(build, id));
  expect(app("newer").begin()).toEqual({});
  expect(readdirSync(join(store, "versions"))).toEqual([]);
});
test("staging the same build again leaves the earlier copy alone", async () => {
  const a = await app().stage(build, id);
  const b = await app().stage(build, id);
  expect(a).not.toBe(b);
  app().use(b);
  app().begin();
  // Only the version in use survives the next launch.
  expect(existsSync(a)).toBe(false);
  expect(existsSync(b)).toBe(true);
});
test("a pointer outside the versions folder is ignored", async () => {
  writeFileSync(
    join(store, "version.json"),
    JSON.stringify({ name: "../../evil", base: "installed" }),
  );
  expect(app().next).toBeUndefined();
  expect(app().begin()).toEqual({});
});
test("cancelling asynchronous staging removes the partial copy and preserves the pointer", async () => {
  const kept = app();
  const current = await kept.stage(build, id);
  kept.use(current);
  const job = new AbortController();
  const copy = kept.stage(build, id, job.signal);
  job.abort();
  await expect(copy).rejects.toThrow();
  expect(kept.next).toBe(current);
  expect(readdirSync(kept.dir)).toHaveLength(1);
});
test("staging yields to the main event loop and removes failed copies", async () => {
  const kept = app();
  let tick = false;
  setImmediate(() => (tick = true));
  await kept.stage(build, id);
  expect(tick).toBe(true);
  rmSync(join(build, "package.json"));
  await expect(kept.stage(build, id)).rejects.toThrow();
  expect(readdirSync(kept.dir)).toHaveLength(1);
});
