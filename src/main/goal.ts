import { LIMIT } from "../shared";
export { LIMIT };
export function next(
  text: string,
  auto: boolean,
  count: number,
  background = 0,
) {
  if (/^BLOCKED:[ \t]*\S/m.test(text)) return "blocked";
  // Claude ended the turn while its own background work runs. It wakes up on
  // the task notification, so a forced continuation would only duplicate work.
  if (background > 0) return "background";
  if (/^DONE:[ \t]*\S/m.test(text)) return "review";
  return !auto || count >= LIMIT ? "paused" : "continue";
}
// StopFailure error types worth retrying after a pause. Authentication,
// billing and request errors need the person.
export function retryDelay(error: string | undefined, attempt: number) {
  const plan: Record<string, number[]> = {
    server_error: [15, 60, 180],
    unknown: [15, 60, 180],
    max_output_tokens: [3, 15, 60],
    rate_limit: [60, 300, 900],
  };
  const seconds = plan[error ?? "unknown"]?.[attempt];
  return seconds === undefined ? undefined : seconds * 1000;
}
// Prompts Claude Code submits on its own: background task results.
export function automatic(prompt: string | undefined) {
  return /^\s*<(task-notification|agent-message)[\s>]/.test(prompt ?? "");
}
export function keys(text: string, now: boolean) {
  if (!text.trim() || /[\x00-\x1f\x7f]/.test(text))
    throw Error("한 줄로 입력하세요");
  return [text, now ? "\x18\x13" : "\r"];
}
// The instruction that starts Claude Code for a goal.
export const START =
  "Work on the current goal supplied by Moltloop. If context is unavailable respond BLOCKED: missing goal.";
export const RESUME =
  "Resume the current goal from the Moltloop context. Check actual files first.";
// About this many characters of the goal name the session.
export const SUMMARY = 60;
// The goal's first non-empty line, trimmed and cut near SUMMARY characters.
export function summarize(goal: string) {
  const line =
    goal
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .find(Boolean) ?? "";
  const chars = Array.from(line);
  return chars.length > SUMMARY
    ? chars.slice(0, SUMMARY).join("").trimEnd() + "…"
    : line;
}
// The first prompt: a label that tells Moltloop's sessions apart in Claude
// Code's session list, then the unchanged instruction. No goal, no label.
export function opening(task: number, goal: string, resume: boolean) {
  const instruction = resume ? RESUME : START;
  const summary = summarize(goal);
  if (!summary) return instruction;
  return (
    "[Moltloop #" +
    task +
    (resume ? " 이어서" : "") +
    "] " +
    summary +
    "\n" +
    instruction
  );
}
