// Replacing the installed app, always on bundles in temporary folders.
import { beforeEach, expect, test } from "vitest";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundle, replace, restart, signing } from "../src/main/install";
let dir: string, target: string, next: string;
const app = (path: string, text: string) => {
  mkdirSync(join(path, "Contents/MacOS"), { recursive: true });
  writeFileSync(join(path, "Contents/MacOS/Moltloop"), text);
  return path;
};
const content = () =>
  readFileSync(join(target, "Contents/MacOS/Moltloop"), "utf8");
const accept = async () => {};
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "molt-install-")));
  mkdirSync(join(dir, "Applications"));
  target = app(join(dir, "Applications/Moltloop.app"), "old");
  next = app(join(dir, "ready/Moltloop.app"), "new");
});
test("the new app takes the place of the old one, which is kept beside it", async () => {
  const backup = await replace(target, next, { verify: accept });
  expect(content()).toBe("new");
  expect(readFileSync(join(backup, "Contents/MacOS/Moltloop"), "utf8")).toBe(
    "old",
  );
  expect(readdirSync(join(dir, "Applications")).sort()).toEqual([
    "Moltloop.app",
    "Moltloop.previous.app",
  ]);
  // Again, over the backup of the last time.
  await replace(target, next, { verify: accept });
});
test("an app that cannot be put in place gives the old one back", async () => {
  let calls = 0;
  await expect(
    replace(target, next, {
      verify: accept,
      rename(from, to) {
        // The old app is already moved away when this fails.
        if (++calls === 2) throw Error("disk full");
        renameSync(from, to);
      },
    }),
  ).rejects.toThrow(/기존 앱을 복원했습니다.*disk full/);
  expect(content()).toBe("old");
  expect(readdirSync(join(dir, "Applications"))).toEqual(["Moltloop.app"]);
});
test("a missing or badly signed app never touches the installed one", async () => {
  await expect(
    replace(target, next, {
      verify: async () => {
        throw Error("bad signature");
      },
    }),
  ).rejects.toThrow("bad signature");
  rmSync(next, { recursive: true });
  await expect(replace(target, next, { verify: accept })).rejects.toThrow();
  expect(content()).toBe("old");
  expect(readdirSync(join(dir, "Applications"))).toEqual(["Moltloop.app"]);
});
test("a folder that cannot be written keeps the installed app", async () => {
  chmodSync(join(dir, "Applications"), 0o500);
  try {
    await expect(replace(target, next, { verify: accept })).rejects.toThrow();
    expect(content()).toBe("old");
  } finally {
    chmodSync(join(dir, "Applications"), 0o700);
  }
});
test("only a packaged app has a bundle to replace", () => {
  expect(bundle("/Applications/Moltloop.app/Contents/MacOS/Moltloop")).toBe(
    "/Applications/Moltloop.app",
  );
  expect(bundle("/usr/local/bin/node")).toBeUndefined();
});
test("signed with the certificate when there is one, ad hoc otherwise", () => {
  expect(signing('1) AB "Developer ID Application: Someone (TEAM)"')).toEqual(
    [],
  );
  expect(signing("     0 valid identities found")).toEqual([
    "-c.mac.identity=-",
  ]);
});
test("startup code, the hook, dependencies and build settings need a restart", () => {
  for (const file of [
    "src/main/bootstrap.ts",
    "src/main/path.ts",
    "src/main/background.ts",
    "src/main/kept.ts",
    "scripts/hook.mts",
    "package.json",
    "package-lock.json",
    "electron.vite.config.ts",
  ])
    expect(restart(["src/main/index.ts", file])).toBe(true);
  expect(restart(["src/main/index.ts", "tests/a.test.ts"])).toBe(false);
  expect(existsSync(target)).toBe(true);
});
