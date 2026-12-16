export function decide(history: string[]): string {
  const last = history[history.length - 1];
  if (last === "ok") return "done";
  if (last === "denied") return "stop";
  return "retry";
}
