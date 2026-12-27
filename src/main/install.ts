// A version that cannot be switched to while running: package it as an app,
// and, once the person agrees, put it in place of the installed one.
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { exec } from "./finish";
import { step } from "./update";
// Loaded once by the running process, or built into the installed app.
const FIXED = [
  "src/main/bootstrap.ts",
  "src/main/path.ts",
  "src/main/background.ts",
  "src/main/kept.ts",
  "scripts/hook.mts",
  "package-lock.json",
  "package.json",
  "electron.vite.config.ts",
];
export const restart = (changed: string[]) =>
  changed.some((file) => FIXED.includes(file));
// The app bundle an executable belongs to.
export const bundle = (exe: string) =>
  exe.match(/^(.+\.app)\/Contents\/MacOS\/[^/]+$/)?.[1];
// As in the README: signed with the Developer ID certificate of the keychain,
// or ad hoc on a Mac without one.
export const signing = (identities: string) =>
  identities.includes("Developer ID Application") ? [] : ["-c.mac.identity=-"];
// Every tool here is an own process: inside Electron, Node's file functions
// treat app.asar as a folder.
const remove = (path: string) => exec("/bin/rm", ["-rf", path], "/");
const copy = (from: string, to: string) =>
  exec("/usr/bin/ditto", [from, to], "/");
export const verify = (app: string) =>
  exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], "/").then(
    () => {},
  );
// Package a checked and built candidate into the folder to; gives the app.
export async function pack(
  dir: string,
  to: string,
  progress: (label: string) => void,
  signal: AbortSignal,
) {
  // electron-builder collects packages by their real path: a link to the
  // source folder's packages would lead outside the project.
  const modules = join(dir, "node_modules");
  const real = await exec("/bin/realpath", [modules], "/");
  if (real !== (await exec("/bin/realpath", [dir], "/")) + "/node_modules") {
    rmSync(modules);
    // Cloned where the disk can.
    await exec("/bin/cp", ["-Rc", real, modules], "/");
  }
  const sign = signing(
    await exec(
      "security",
      ["find-identity", "-v", "-p", "codesigning"],
      "/",
    ).catch(() => ""),
  );
  const out = join(dir, "release");
  await step(
    dir,
    "패키징",
    join(modules, ".bin", "electron-builder"),
    [
      "--mac",
      "--dir",
      "--publish",
      "never",
      ...sign,
      "-c.directories.output=" + out,
    ],
    progress,
    signal,
    600000,
  );
  const built = readdirSync(out)
    .map((name) => join(out, name, "Moltloop.app"))
    .find((path) => existsSync(path));
  if (!built) throw Error("패키징한 앱을 찾지 못했습니다");
  progress("패키징한 앱 확인");
  await verify(built);
  await probe(built, signal);
  await remove(to);
  const app = join(to, "Moltloop.app");
  await copy(built, app);
  return app;
}
// Open the packaged app once, off screen and with a profile of its own, until
// its window has loaded: a broken start must show before anything is replaced.
export async function probe(app: string, signal: AbortSignal, limit = 60000) {
  const data = mkdtempSync(join(tmpdir(), "molt-probe-"));
  const child = spawn(
    join(app, "Contents/MacOS/Moltloop"),
    [
      "--user-data-dir=" + data,
      "--remote-debugging-port=0",
      "--use-mock-keychain",
    ],
    {
      cwd: "/",
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        MOLT_BACKGROUND: "1",
        MOLT_CHECK: "1",
        MOLTLOOP_HOME: data,
      },
    },
  );
  let gone = false;
  child.once("error", () => (gone = true));
  child.once("exit", () => (gone = true));
  try {
    const end = Date.now() + limit;
    while (Date.now() < end && !gone) {
      await delay(300, undefined, { signal });
      try {
        const port = readFileSync(join(data, "DevToolsActivePort"), "utf8");
        const pages = (await (
          await fetch("http://127.0.0.1:" + parseInt(port) + "/json/list")
        ).json()) as { type: string; url: string }[];
        if (
          pages.some(
            (p) => p.type === "page" && p.url.endsWith("/renderer/index.html"),
          )
        )
          return;
      } catch {}
    }
    throw Error("패키징한 앱이 시작되지 않습니다");
  } finally {
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch {}
    rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  }
}
export const previous = (target: string) =>
  join(dirname(target), basename(target, ".app") + ".previous.app");
// Put next in place of target. The old app stays beside it until the new one
// has started; a failure at any point leaves the old one where it was.
export async function replace(
  target: string,
  next: string,
  tools: {
    verify?: (app: string) => Promise<void>;
    rename?: (from: string, to: string) => void;
  } = {},
) {
  const rename = tools.rename ?? renameSync;
  const staged = join(dirname(target), "." + basename(target) + ".next");
  const backup = previous(target);
  try {
    await remove(staged);
    await copy(next, staged);
    await (tools.verify ?? verify)(staged);
    await remove(backup);
    rename(target, backup);
    try {
      rename(staged, target);
    } catch (e) {
      try {
        renameSync(backup, target);
      } catch {
        throw Error("기존 앱은 " + backup + "에 있습니다. 직접 되돌리세요");
      }
      throw Error("기존 앱을 복원했습니다 · " + (e as Error).message);
    }
    return backup;
  } catch (e) {
    await remove(staged).catch(() => {});
    throw e;
  }
}
// The new app has started: the one it replaced is no longer needed.
export const settle = (target: string) => remove(previous(target));
export const discard = remove;
