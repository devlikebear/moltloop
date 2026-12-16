export function scopeKey(root: string, task: number) {
  return JSON.stringify([root, task]);
}
export function assertScope(actual: string | undefined, expected: string) {
  if (actual !== expected) throw Error("다른 프로젝트 또는 작업의 입력입니다");
}
export function matchBuild(
  main: string,
  preload: string | undefined,
  renderer: string,
) {
  return !!main && main === preload && main === renderer;
}
export function canSwitch(s: {
  waiting: boolean;
  running: boolean;
  sending: boolean;
}) {
  return !s.waiting && !s.running && !s.sending;
}
export type Turn = { role: "user" | "ai"; text: string; ready?: boolean };
// Agreed before a goal starts. criteria: observable outcomes Claude must show.
// checks: shell commands Moltloop itself runs in the project folder after
// Claude writes DONE; DONE counts only when every command exits 0.
export type Contract = { criteria: string[]; checks: string[] };
const lines = (raw: unknown) =>
  (Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split("\n") : [])
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
export function contract(raw: unknown): Contract {
  const value = (raw ?? {}) as { criteria?: unknown; checks?: unknown };
  const criteria = lines(value.criteria).map((x) => x.slice(0, 500));
  const checks = lines(value.checks);
  if (criteria.length > 20) throw Error("완료 조건은 20개까지 적을 수 있습니다");
  if (checks.length > 10) throw Error("검증 명령은 10개까지 적을 수 있습니다");
  for (const c of checks)
    if (c.length > 500 || /[\x00-\x1f\x7f]/.test(c))
      throw Error("검증 명령은 한 줄에 하나씩 적으세요: " + c.slice(0, 60));
  return { criteria, checks };
}
export type Draft = {
  goal: string;
  message: string;
  note: string;
  goalFiles: string[];
  promptFiles: string[];
  // Goal refinement conversation with Claude, kept until the goal starts.
  chat?: Turn[];
  answer?: string;
  // Completion and verification conditions being agreed, one per line.
  criteria?: string;
  checks?: string;
};
