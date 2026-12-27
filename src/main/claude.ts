import { modelArgs, type Tuning } from "../models";
import { INSTALL } from "../shared";
import { events, lookup, run, type Question, type Run } from "./run";
export const binary = () => lookup("claude");
// Every Claude call is a stateless `claude -p` run that prints NDJSON events
// (stream-json). The last "result" event carries the answer.
export const FAILED = "Claude Code 실행 실패 · 로그인과 사용량을 확인하세요";
export const INCOMPLETE = "Claude 응답이 완료되지 않았습니다";
export const MALFORMED = "Claude 응답 형식이 올바르지 않습니다";
export const MISSING = INSTALL.claude;
// The last successful result event.
export function parseResultEvent(
  chunks: string[],
  code: number | null,
): Record<string, any> {
  if (code !== 0) throw Error(FAILED);
  const event = events(chunks).findLast((e) => e.type === "result");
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
export type RunOptions<T> = Omit<Run<T>, "file" | "args"> & {
  // Comma separated tool names; "" disables every tool.
  tuning?: Tuning;
  tools?: string;
  allowedTools?: string;
  dirs?: string[];
  schema?: object;
};
export function runClaude<T>(options: RunOptions<T>) {
  const file = binary();
  if (!file) return Promise.reject(Error(MISSING));
  const args = ["-p", "--verbose", "--output-format", "stream-json"];
  args.push(...modelArgs("claude", options.tuning));
  args.push("--tools", options.tools ?? "");
  if (options.allowedTools !== undefined)
    args.push("--allowedTools", options.allowedTools);
  for (const dir of options.dirs ?? []) args.push("--add-dir", dir);
  args.push(
    "--strict-mcp-config",
    "--no-session-persistence",
    "--setting-sources",
    "",
  );
  if (options.schema)
    args.push("--json-schema", JSON.stringify(options.schema));
  return run({ ...options, file, args });
}
export function ask({ read, dirs, ...question }: Question) {
  const tools = read ? "Read,Glob,Grep" : undefined;
  return runClaude({
    ...question,
    tools,
    allowedTools: tools,
    dirs: read ? dirs : undefined,
    parse: parseStructuredResult,
  });
}
