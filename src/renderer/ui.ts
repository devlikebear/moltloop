import type { ActName } from "../shared";
export type Act = (
  name: ActName,
  text?: string,
  files?: string[],
) => Promise<boolean>;
export const name = (p: string) => p.split("/").pop() || p;
// ipcRenderer.invoke wraps main-process errors; keep only the message.
export const reason = (e: unknown) =>
  String(e).replace(
    /^Error: Error invoking remote method '[^']+': (Error: )?/,
    "",
  );
export const image = (p: string) => /\.(png|jpe?g|gif|webp|heic|svg)$/i.test(p);
export const list = (text: string) =>
  text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
// Show the home directory as ~.
export const tilde = (user: string | undefined, p: string) =>
  user && (p === user || p.startsWith(user + "/"))
    ? "~" + p.slice(user.length)
    : p;
