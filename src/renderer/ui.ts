import type { ActName, Mood } from "../shared";
export type Act = (
  name: ActName,
  text?: string,
  files?: string[],
  extra?: unknown,
) => Promise<boolean>;
// Activity time as the person reads it: time today, date otherwise.
export const when = (iso: string, now = new Date()) => {
  const t = new Date(iso);
  if (!iso || isNaN(t.getTime())) return "기록 없음";
  const time = t.toLocaleTimeString("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return t.toDateString() === now.toDateString()
    ? "오늘 " + time
    : t.toLocaleDateString("ko-KR", { month: "long", day: "numeric" }) +
        " " +
        time;
};
export const name = (p: string) => p.split("/").pop() || p;
// ipcRenderer.invoke wraps main-process errors; keep only the message.
export const reason = (e: unknown) =>
  String(e).replace(
    /^(Error: )?(Error invoking remote method '[^']+': )?(Error: )?/,
    "",
  );
export const image = (p: string) => /\.(png|jpe?g|gif|webp|heic|svg)$/i.test(p);
export const lines = (text: string) =>
  text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
// Show the home directory as ~.
export const tilde = (user: string | undefined, p: string) =>
  user && (p === user || p.startsWith(user + "/"))
    ? "~" + p.slice(user.length)
    : p;
// Enter that sends, not one that picks a composed syllable or breaks a line.
export const enter = (e: React.KeyboardEvent) =>
  e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing;
export const MOODS: Record<Mood, string> = {
  ready: "새 목표",
  starting: "시작 중",
  working: "작업 중",
  attention: "확인 필요",
  input: "입력 대기",
  done: "완료",
  paused: "멈춤",
};
