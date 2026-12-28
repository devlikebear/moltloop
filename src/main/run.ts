import type { Tuning } from "../models";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { usual } from "./path";
// Looked up on each use, in the PATH completed at startup (see path.ts), so
// it never depends on when this module was imported.
export const lookup = (name: string) =>
  [...(process.env.PATH ?? "").split(":"), ...usual()]
    .filter(Boolean)
    .map((dir) => join(dir, name))
    .find((p) => existsSync(p));
// One stateless question to a CLI that answers in schema.
export type Question = {
  tuning?: Tuning;
  prompt: string;
  cwd: string;
  signal: AbortSignal;
  timeout: number;
  schema: object;
  // It may read the files of cwd; otherwise it gets no tools, as far as the
  // CLI allows that.
  read?: boolean;
  // Further folders it may read.
  dirs?: string[];
  // The error of a run that signal aborted.
  cancelMessage: string;
};
export type Run<T> = {
  file: string;
  args: string[];
  prompt: string;
  cwd: string;
  signal: AbortSignal;
  timeout: number;
  // Reject with this message when signal aborted the run. Without it the
  // process error is passed through as is.
  cancelMessage?: string;
  parse: (chunks: string[], code: number | null) => T;
};
// Runs a CLI once with the prompt on stdin and reads what it printed.
export function run<T>(options: Run<T>) {
  const { signal, cancelMessage } = options;
  return new Promise<T>((resolve, reject) => {
    const aborted = () =>
      cancelMessage !== undefined ? Error(cancelMessage) : signal.reason;
    if (signal.aborted) return reject(aborted());
    const child = spawn(options.file, options.args, { cwd: options.cwd });
    const chunks: string[] = [];
    let stopped = false;
    let failure: unknown;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(grace);
      signal.removeEventListener("abort", cancel);
    };
    const stop = (reason: unknown) => {
      if (stopped) return;
      stopped = true;
      failure = reason;
      cleanup();
      child.kill("SIGTERM");
      grace = setTimeout(() => {
        child.kill("SIGKILL");
        child.stdout.destroy();
        child.stderr.destroy();
        child.stdin.destroy();
        reject(reason);
      }, 250);
    };
    const cancel = () => stop(aborted());
    const timer = setTimeout(
      () => stop(Error("CLI 실행 시간 초과")),
      options.timeout,
    );
    signal.addEventListener("abort", cancel, { once: true });
    child.stdout.setEncoding("utf8").on("data", (s) => {
      if (!stopped) chunks.push(s);
    });
    child.stderr.resume();
    child.once("error", (e) => {
      cleanup();
      reject(stopped ? failure : e);
      stopped = true;
    });
    child.once("close", (code) => {
      cleanup();
      if (stopped) return reject(failure);
      try {
        resolve(options.parse(chunks, code));
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(options.prompt);
  });
}
// The JSON events among printed lines. Non-JSON lines (logs, warnings) and
// broken lines are ignored.
export const events = (chunks: string[]): Record<string, any>[] =>
  chunks
    .join("")
    .split("\n")
    .filter((s) => s.trim().startsWith("{"))
    .map((s) => {
      try {
        return JSON.parse(s);
      } catch {
        return undefined;
      }
    })
    .filter(Boolean);
