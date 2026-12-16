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
export function resultFrom(chunks: string[], code: number | null): string {
  if (code !== 0)
    throw Error("Claude Code 실행 실패 · 로그인과 사용량을 확인하세요");
  const event = chunks
    .join("")
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s))
    .findLast((e) => e.type === "result");
  if (
    event?.subtype !== "success" ||
    event.is_error ||
    typeof event.result !== "string"
  )
    throw Error("Claude 응답이 완료되지 않았습니다");
  return event.result
    .trim()
    .replace(/^\x60{3}[^\n]*\n/, "")
    .replace(/\s*\x60{3}$/, "");
}
export function propose(source: string, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(
      binary ?? "claude",
      [
        "-p",
        "--verbose",
        "--output-format",
        "stream-json",
        "--tools",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--setting-sources",
        "",
      ],
      { cwd: tmpdir(), signal, timeout: 300000 },
    );
    const chunks: string[] = [];
    child.stdout.setEncoding("utf8").on("data", (s) => chunks.push(s));
    child.stderr.resume();
    child.on("error", reject);
    child.on("close", (code) => {
      try {
        resolve(resultFrom(chunks, code) + "\n");
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.on("error", reject);
    child.stdin.end(
      "Return only complete TypeScript code, no fences. Preserve signature and ok/denied handling. Return replan instead of retry if the last three retryable errors are identical, even in longer sequences. Do not use imports.\n" +
        source,
    );
  });
}
