import { spawn } from "node:child_process";
import { binary } from "./claude";
import type { Turn } from "../shared";
// Goal refinement: a short back-and-forth with Claude before a goal starts.
// Each call is stateless; the whole conversation and the current draft are
// sent again, so the person can edit the draft between turns.
export const schema = {
  type: "object",
  properties: {
    reply: { type: "string" },
    goal: { type: "string" },
    ready: { type: "boolean" },
  },
  required: ["reply", "goal", "ready"],
};
export type Refined = { reply: string; goal: string; ready: boolean };
const MAX_TURNS = 40;
const MAX_TEXT = 8000;
export function turns(raw: unknown): Turn[] {
  if (!Array.isArray(raw)) throw Error("대화 형식이 올바르지 않습니다");
  const list = raw.filter(
    (t): t is Turn =>
      !!t &&
      (t.role === "user" || t.role === "ai") &&
      typeof t.text === "string" &&
      !!t.text.trim(),
  );
  if (!list.length || list.at(-1)!.role !== "user")
    throw Error("보낼 내용을 입력하세요");
  return list
    .slice(-MAX_TURNS)
    .map((t) => ({ role: t.role, text: t.text.slice(0, MAX_TEXT) }));
}
export function prompt(conversation: Turn[], draft: string, paths: string[]) {
  return [
    "You help a person shape a rough idea into a clear goal for an autonomous Claude Code session that will run in the current folder.",
    "Look at the project with Read, Glob and Grep when it helps you ask better questions or name the right files. Do not change anything.",
    "Answer in the language the person writes in.",
    "Fill the fields:",
    "- reply: a short conversational answer. React to what the person said, then ask at most three concrete questions about what is still unclear (scope, user-visible behaviour, constraints, how completion is verified). Give your recommended default for each question so the person can simply agree. No goal text here.",
    "- goal: the complete goal as it stands now, self-contained, written for the coding agent: what to build or change, key constraints, and verifiable completion conditions. Keep every decision the person made. Plain text, concise.",
    "- ready: true only when nothing important is unclear and the goal can start.",
    paths.length
      ? "Attached files, read each with your tools when relevant: " +
        JSON.stringify(paths)
      : "",
    draft.trim()
      ? "Current goal draft (the person may have edited it):\n" + draft.trim()
      : "",
    "Conversation so far:",
    ...conversation.map(
      (t) => (t.role === "user" ? "[Person] " : "[You] ") + t.text,
    ),
  ]
    .filter(Boolean)
    .join("\n");
}
export function parse(chunks: string[], code: number | null): Refined {
  if (code !== 0)
    throw Error("Claude Code 실행 실패 · 로그인과 사용량을 확인하세요");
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
  if (event?.subtype !== "success" || event.is_error)
    throw Error("Claude 응답이 완료되지 않았습니다");
  let out = event.structured_output;
  if (!out && typeof event.result === "string")
    try {
      out = JSON.parse(event.result);
    } catch {}
  if (
    !out ||
    typeof out.reply !== "string" ||
    typeof out.goal !== "string" ||
    !out.goal.trim()
  )
    throw Error("Claude 응답 형식이 올바르지 않습니다");
  return { reply: out.reply.trim(), goal: out.goal.trim(), ready: !!out.ready };
}
export function refine(
  root: string,
  conversation: Turn[],
  draft: string,
  paths: string[],
  signal: AbortSignal,
) {
  return new Promise<Refined>((resolve, reject) => {
    if (!binary) return reject(Error("Claude Code 설치가 필요합니다"));
    const tools = "Read,Glob,Grep";
    const child = spawn(
      binary,
      [
        "-p",
        "--verbose",
        "--output-format",
        "stream-json",
        "--tools",
        tools,
        "--allowedTools",
        tools,
        "--strict-mcp-config",
        "--no-session-persistence",
        "--setting-sources",
        "",
        "--json-schema",
        JSON.stringify(schema),
      ],
      { cwd: root, signal, timeout: 300000 },
    );
    const chunks: string[] = [];
    child.stdout.setEncoding("utf8").on("data", (s) => chunks.push(s));
    child.stderr.resume();
    child.on("error", (e) =>
      reject(signal.aborted ? Error("구체화를 취소했습니다") : e),
    );
    child.on("close", (code) => {
      if (signal.aborted) return reject(Error("구체화를 취소했습니다"));
      try {
        resolve(parse(chunks, code));
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt(conversation, draft, paths));
  });
}
