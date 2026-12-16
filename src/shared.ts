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
export type Draft = {
  goal: string;
  message: string;
  note: string;
  goalFiles: string[];
  promptFiles: string[];
  // Goal refinement conversation with Claude, kept until the goal starts.
  chat?: Turn[];
  answer?: string;
};
