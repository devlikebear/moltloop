import { spawn } from "node:child_process";
// Runs the verification commands agreed for a goal, in the project folder,
// one after another. Each must exit 0 within the time limit.
export type Check = {
  command: string;
  code: number | null;
  ok: boolean;
  seconds: number;
  tail: string;
};
export const CHECK_TIMEOUT = 10 * 60 * 1000;
// Claude Code gives the Stop hook an hour; finish well before that.
export const TOTAL_TIMEOUT = 50 * 60 * 1000;
const TAIL = 3000;
export function run(
  root: string,
  command: string,
  signal: AbortSignal,
  timeout = CHECK_TIMEOUT,
) {
  return new Promise<Check>((resolve) => {
    const began = Date.now();
    let tail = "";
    const keep = (s: Buffer) => {
      tail = (tail + s.toString()).slice(-TAIL);
    };
    const child = spawn(command, {
      cwd: root,
      shell: process.env.SHELL || "/bin/zsh",
      env: { ...process.env, CI: "1" },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    let reason = "";
    const kill = (why: string) => {
      reason = why;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {}
    };
    const timer = setTimeout(
      () => kill("시간 초과 " + Math.round(timeout / 60000) + "분"),
      timeout,
    );
    const abort = () => kill("중단됨");
    signal.addEventListener("abort", abort, { once: true });
    const done = (code: number | null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      resolve({
        command,
        code,
        ok: code === 0 && !reason,
        seconds: Math.round((Date.now() - began) / 1000),
        tail: (reason ? "[" + reason + "]\n" : "") + tail.trim(),
      });
    };
    child.on("error", (e) => {
      tail += String(e);
      done(null);
    });
    child.on("close", done);
    if (signal.aborted) abort();
  });
}
export async function verify(
  root: string,
  checks: string[],
  signal: AbortSignal,
  progress: (command: string, index: number) => void,
  timeout = CHECK_TIMEOUT,
  total = TOTAL_TIMEOUT,
  guard?: () => Promise<void>,
) {
  const deadline = Date.now() + total;
  const results: Check[] = [];
  for (const [i, command] of checks.entries()) {
    if (signal.aborted) break;
    await guard?.();
    if (signal.aborted) break;
    progress(command, i);
    const left = deadline - Date.now();
    const result =
      left > 0
        ? await run(root, command, signal, Math.min(timeout, left))
        : {
            command,
            code: null,
            ok: false,
            seconds: 0,
            tail: "[전체 검증 시간 초과]",
          };
    results.push(result);
    if (!signal.aborted) await guard?.();
    // Later checks usually depend on earlier ones (test before build).
    if (!result.ok) break;
  }
  return results;
}
export function summary(results: Check[]) {
  return results
    .map(
      (r) =>
        (r.ok ? "✓ " : "✗ ") +
        r.command +
        (r.ok ? "" : " (exit " + r.code + ")") +
        " " +
        r.seconds +
        "s",
    )
    .join(" · ");
}
// Sent back to Claude through the Stop hook when a check fails.
export function feedback(results: Check[], checks: string[]) {
  const failed = results.find((r) => !r.ok)!;
  const skipped = checks.slice(results.length);
  return [
    "Your DONE was not accepted. Moltloop ran the verification commands agreed for this goal, in order:",
    ...results.map(
      (r) => (r.ok ? "PASS " : "FAIL ") + r.command + " (exit " + r.code + ")",
    ),
    ...skipped.map((c) => "NOT RUN " + c),
    "Output of the failed command (last lines):",
    failed.tail || "(no output)",
    "Find and fix the cause. Do not weaken, skip or edit the verification commands, tests or their thresholds to make them pass. When everything passes, end again with DONE: and evidence; if it cannot pass without the person, end with BLOCKED: and the reason.",
  ].join("\n");
}
