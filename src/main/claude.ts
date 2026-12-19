import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { join } from "node:path";
export const binary = [
  ...(process.env.PATH ?? "").split(":"),
  join(homedir(), ".local/bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
]
  .filter(Boolean)
  .map((dir) => join(dir, "claude"))
  .find((p) => existsSync(p));
// Every Claude call is a stateless `claude -p` run that prints NDJSON events
// (stream-json). The last "result" event carries the answer.
export const FAILED = "Claude Code 실행 실패 · 로그인과 사용량을 확인하세요";
export const INCOMPLETE = "Claude 응답이 완료되지 않았습니다";
export const MALFORMED = "Claude 응답 형식이 올바르지 않습니다";
export const MISSING = "Claude Code 설치가 필요합니다";
// The last successful result event. Non-JSON lines (logs, warnings) and
// broken lines are ignored.
export function parseResultEvent(
  chunks: string[],
  code: number | null,
): Record<string, any> {
  if (code !== 0) throw Error(FAILED);
  const event = chunks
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
    .findLast((e) => e?.type === "result");
  if (event?.subtype !== "success" || event.is_error) throw Error(INCOMPLETE);
  return event;
}
// The answer of a --json-schema run: structured_output, or the result text
// parsed as JSON. Undefined when neither is usable.
export function structuredFrom(event: Record<string, any>): unknown {
  if (event.structured_output) return event.structured_output;
  if (typeof event.result !== "string") return undefined;
  try {
    return JSON.parse(event.result);
  } catch {
    return undefined;
  }
}
export function parseStructuredResult(
  chunks: string[],
  code: number | null,
): unknown {
  const out = structuredFrom(parseResultEvent(chunks, code));
  if (out === undefined) throw Error(MALFORMED);
  return out;
}
export function resultFrom(chunks: string[], code: number | null): string {
  const event = parseResultEvent(chunks, code);
  if (typeof event.result !== "string") throw Error(INCOMPLETE);
  return event.result
    .trim()
    .replace(/^\x60{3}[^\n]*\n/, "")
    .replace(/\s*\x60{3}$/, "");
}
export type RunOptions<T> = {
  prompt: string;
  cwd: string;
  signal: AbortSignal;
  timeout: number;
  // Comma separated tool names; "" disables every tool.
  tools?: string;
  allowedTools?: string;
  schema?: object;
  // Reject with this message when signal aborted the run. Without it the
  // process error is passed through as is.
  cancelMessage?: string;
  // Fall back to "claude" on PATH instead of failing when no binary was found.
  fallbackBinary?: boolean;
  // Reject on a stdin write error instead of waiting for the exit code.
  strictStdin?: boolean;
  parse: (chunks: string[], code: number | null) => T;
};
export function runClaude<T>(options: RunOptions<T>) {
  const { signal, cancelMessage } = options;
  return new Promise<T>((resolve, reject) => {
    const bin = binary ?? (options.fallbackBinary ? "claude" : undefined);
    if (!bin) return reject(Error(MISSING));
    const args = ["-p", "--verbose", "--output-format", "stream-json"];
    args.push("--tools", options.tools ?? "");
    if (options.allowedTools !== undefined)
      args.push("--allowedTools", options.allowedTools);
    args.push(
      "--strict-mcp-config",
      "--no-session-persistence",
      "--setting-sources",
      "",
    );
    if (options.schema)
      args.push("--json-schema", JSON.stringify(options.schema));
    const child = spawn(bin, args, {
      cwd: options.cwd,
      signal,
      timeout: options.timeout,
    });
    const cancelled = () => cancelMessage !== undefined && signal.aborted;
    const chunks: string[] = [];
    child.stdout.setEncoding("utf8").on("data", (s) => chunks.push(s));
    child.stderr.resume();
    child.on("error", (e) => reject(cancelled() ? Error(cancelMessage) : e));
    child.on("close", (code) => {
      if (cancelled()) return reject(Error(cancelMessage));
      try {
        resolve(options.parse(chunks, code));
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.on("error", options.strictStdin ? reject : () => {});
    child.stdin.end(options.prompt);
  });
}
// claude -p without tools, run outside any project, answering in schema.
export function claudeStructured(
  prompt: string,
  schema: object,
  signal: AbortSignal,
  cancelMessage: string,
) {
  return runClaude({
    prompt,
    schema,
    signal,
    cancelMessage,
    cwd: tmpdir(),
    timeout: 120000,
    parse: parseStructuredResult,
  });
}
export function propose(source: string, signal: AbortSignal) {
  return runClaude({
    prompt:
      "Return only complete TypeScript code, no fences. Preserve signature and ok/denied handling. Return replan instead of retry if the last three retryable errors are identical, even in longer sequences. Do not use imports.\n" +
      source,
    cwd: tmpdir(),
    signal,
    timeout: 300000,
    fallbackBinary: true,
    strictStdin: true,
    parse: (chunks, code) => resultFrom(chunks, code) + "\n",
  });
}
