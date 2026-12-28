import { cp, rm, symlink } from "node:fs/promises";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fingerprint, inputs, manifest } from "./build-id";
import { exec } from "./finish";
import { readJSONSafe, writeJSON } from "./fs";
export function checkpoint(file: string, value: unknown) {
  writeJSON(file, value);
}
export async function snapshot(root: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const before = fingerprint(root);
  const dir = mkdtempSync(join(tmpdir(), "molt-version-"));
  try {
    const files = existsSync(join(root, "build"))
      ? [...inputs, "build"]
      : inputs;
    for (const item of files) {
      await cp(join(root, item), join(dir, item), {
        recursive: true,
        filter: () => {
          signal?.throwIfAborted();
          return true;
        },
      });
    }
    await symlink(join(root, "node_modules"), join(dir, "node_modules"), "dir");
    signal?.throwIfAborted();
    if (fingerprint(dir) !== before || fingerprint(root) !== before)
      throw Error("빌드 준비 중 코드가 바뀌었습니다");
    return { dir, id: before, hashes: manifest(dir) };
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}
// The content of a commit in a folder of its own. The repository's checkout,
// branches and uncommitted changes are not involved.
async function extract(root: string, commit: string) {
  const dir = mkdtempSync(join(tmpdir(), "molt-version-"));
  const tar = join(dir, "commit.tar");
  try {
    await exec("git", ["archive", "--format=tar", "-o", tar, commit], root);
    await exec("tar", ["-xf", tar], dir);
    rmSync(tar);
    return dir;
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}
// Like snapshot, of a commit instead of the folder. The caller links or
// installs its packages.
export async function snapshotCommit(root: string, commit: string) {
  const dir = await extract(root, commit);
  return { dir, id: fingerprint(dir), hashes: manifest(dir) };
}
// The build id of a commit's content, read again from the repository.
export async function contentId(root: string, commit: string) {
  const dir = await extract(root, commit);
  try {
    return fingerprint(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// A missing or corrupt file gives fallback instead of crashing startup.
export function readJSON<T>(path: string, fallback: T): T {
  return readJSONSafe(path, fallback);
}
// Run one command of a check in its own process group, so that cancelling it
// stops everything it started.
export async function step(
  dir: string,
  label: string,
  command: string,
  args: string[],
  progress: (label: string) => void,
  signal: AbortSignal,
  limit = 120000,
  accept: (log: string) => boolean = () => true,
) {
  signal.throwIfAborted();
  progress(label);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: dir,
      env: { ...process.env, MOLT_CHECK: "1" },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    const capture = (s: Buffer) => {
      log = (log + s.toString()).slice(-3000);
    };
    child.stdout.on("data", capture);
    child.stderr.on("data", capture);
    function cancel() {
      if (child.pid)
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
    }
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, limit);
    child.once("error", reject);
    child.once("close", (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      if (code === 0 && accept(log)) resolve();
      else reject(Error(label + " 실패 (" + code + ") " + log.slice(-500)));
    });
  });
  progress(label + " 통과");
}
export async function validate(
  dir: string,
  progress: (label: string) => void,
  signal: AbortSignal,
) {
  // Fixed commands. Do not run package lifecycle scripts supplied by a candidate.
  const steps = [
    ["타입 검사", "tsc", "--noEmit"],
    ["테스트", "vitest", "run"],
    ["빌드", "electron-vite", "build"],
    ["창 검증", "tsx", "scripts/smoke.ts"],
  ];
  for (const [label, bin, ...args] of steps)
    await step(
      dir,
      label,
      join(dir, "node_modules", ".bin", bin),
      args,
      progress,
      signal,
      undefined,
      (log) => bin !== "tsx" || log.includes("PASS "),
    );
  signal.throwIfAborted();
}
