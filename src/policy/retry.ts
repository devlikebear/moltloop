// What to do after a turn that did not finish the goal. history holds a digest
// of every such turn's result, newest last.
export function decide(history: string[]): "retry" | "replan" {
  const last = history.slice(-3);
  return last.length === 3 && last.every((x) => x === last[0])
    ? "replan"
    : "retry";
}
