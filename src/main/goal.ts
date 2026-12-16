export function next(text: string, auto: boolean, count: number) {
  if (!auto) return "paused";
  if (/^BLOCKED:[ \t]*\S/m.test(text)) return "blocked";
  if (/^DONE:[ \t]*\S/m.test(text)) return "review";
  return count >= 5 ? "paused" : "continue";
}
export function keys(text: string, now: boolean) {
  if (!text.trim() || /[\x00-\x1f\x7f]/.test(text))
    throw Error("한 줄로 입력하세요");
  return [text, now ? "\x18\x13" : "\r"];
}
