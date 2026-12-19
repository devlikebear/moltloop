import { spawn } from "node:child_process";
import { homedir, userInfo } from "node:os";
import { isAbsolute, join } from "node:path";
// An app opened from Finder or the Dock gets launchd's PATH, which has only the
// system folders: gh, node and npm from Homebrew or a version manager are
// missing for Moltloop itself, its checks and Claude's session. The PATH the
// person sees in a terminal is made by their shell's startup files, so ask it.
const SYSTEM = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
const usual = () => [
  join(homedir(), ".local/bin"),
  "/opt/homebrew/bin",
  "/opt/homebrew/sbin",
  "/usr/local/bin",
];
const MARK = "__MOLTLOOP_PATH__";
// Whether this is launchd's PATH, not one a terminal or the person set.
export const bare = (path: string | undefined) =>
  (path ?? "")
    .split(":")
    .filter(Boolean)
    .every((dir) => SYSTEM.includes(dir));
// Joins PATHs in order: each folder once, absolute folders only.
export const merge = (...paths: string[]) =>
  [
    ...new Set(paths.flatMap((p) => p.split(":")).filter((p) => isAbsolute(p))),
  ].join(":");
// The PATH of an interactive login shell, or "" when it fails or takes too
// long. Startup files may print text, so the value is read between marks.
export function shellPath(
  shell: string,
  env: NodeJS.ProcessEnv,
  timeout = 5000,
) {
  return new Promise<string>((resolve) => {
    const child = spawn(
      shell,
      ["-ilc", `echo ${MARK}; /usr/bin/printenv PATH; echo ${MARK}`],
      {
        env,
        // Its own session: an interactive shell must not take over a terminal,
        // and a hanging one is stopped with everything it started.
        detached: true,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    let text = "";
    const end = (path: string) => {
      clearTimeout(timer);
      child.stdout.destroy();
      resolve(path);
    };
    const timer = setTimeout(() => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {}
      end("");
    }, timeout);
    // Do not wait for the exit: startup files may leave programs running that
    // keep the output open.
    child.stdout.setEncoding("utf8").on("data", (s) => {
      text += s;
      const parts = text.split(MARK + "\n");
      if (parts.length > 2) end(parts[1].trim());
    });
    child.on("error", () => end(""));
    child.on("close", () => end(""));
  });
}
// Gives env the person's PATH when the app was not started from a terminal.
// Every process Moltloop starts inherits it.
export async function repair(env: NodeJS.ProcessEnv, timeout?: number) {
  if (process.platform === "win32" || !bare(env.PATH)) return;
  const shell = env.SHELL || userInfo().shell || "/bin/zsh";
  const found = await shellPath(shell, env, timeout);
  env.PATH = merge(found, env.PATH ?? "", SYSTEM.join(":"), usual().join(":"));
}
