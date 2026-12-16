import {
  cpSync,
  mkdtempSync,
  symlinkSync,
  writeFileSync,
  renameSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fingerprint, inputs, manifest } from "./build-id";
export function checkpoint(file: string, value: unknown) {
  writeFileSync(file + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}
export function snapshot(root: string) {
  const dir = mkdtempSync(join(tmpdir(), "molt-version-"));
  const before = fingerprint(root);
  for (const item of inputs)
    cpSync(join(root, item), join(dir, item), { recursive: true });
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "dir");
  if (fingerprint(dir) !== before || fingerprint(root) !== before)
    throw Error("빌드 준비 중 코드가 바뀌었습니다");
  return { dir, id: before, hashes: manifest(dir) };
}
export function readJSON<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, "utf8")) as T;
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
  for (const [label, bin, ...args] of steps) {
    signal.throwIfAborted();
    progress(label);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(join(dir, "node_modules", ".bin", bin), args, {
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
      const timer = setTimeout(cancel, 120000);
      child.once("error", reject);
      child.once("close", (code) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        if (code === 0 && (bin !== "tsx" || log.includes("PASS "))) resolve();
        else reject(Error(label + " 실패 (" + code + ") " + log.slice(-500)));
      });
    });
    progress(label + " 통과");
  }
  signal.throwIfAborted();
}
