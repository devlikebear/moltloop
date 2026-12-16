// Consecutive unattended steps (Stop continuations, accepted suggestions,
// error retries) allowed before Moltloop waits for a person again.
export const LIMIT = 5;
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
