import { test, expect } from "vitest";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { exec } from "../src/main/finish";
import { merge, repair, shellPath } from "../src/main/path";
const LAUNCHD = "/usr/bin:/bin:/usr/sbin:/sbin";
const USUAL = [
  join(homedir(), ".local/bin"),
  "/opt/homebrew/bin",
  "/opt/homebrew/sbin",
  "/usr/local/bin",
];
const dir = () => realpathSync(mkdtempSync(join(tmpdir(), "molt-path-")));
function script(path: string, body: string) {
  writeFileSync(path, "#!/bin/sh\n" + body + "\n", { mode: 0o755 });
  return path;
}
// A stand-in login shell: its startup files add a folder, then it runs the
// command it was given last.
function shell(extra: string, before = "") {
  return script(
    join(dir(), "shell"),
    `${before}\nexport PATH="${extra}:$PATH"\nfor c; do :; done\n/bin/sh -c "$c"`,
  );
}
test("a launch from Finder finds and runs gh where the login shell finds it", async () => {
  const tools = dir();
  script(join(tools, "gh"), "echo logged in");
  const env: NodeJS.ProcessEnv = { PATH: LAUNCHD, SHELL: shell(tools) };
  await repair(env);
  expect(env.PATH!.split(":")).toContain(tools);
  const saved = process.env.PATH;
  try {
    process.env.PATH = env.PATH;
    expect(await exec("gh", ["auth", "status"], tools)).toBe("logged in");
  } finally {
    process.env.PATH = saved;
  }
});
test("the PATH it had stays first and in order, without duplicates", async () => {
  const stubs = dir();
  const PATH = [stubs, "/usr/local/bin", ...LAUNCHD.split(":")].join(":");
  const env: NodeJS.ProcessEnv = {
    PATH,
    SHELL: shell("/from/shell:/usr/bin:/opt/homebrew/bin"),
  };
  await repair(env);
  const out = env.PATH!.split(":");
  expect(out.slice(0, 6)).toEqual(PATH.split(":"));
  expect(out).toContain("/from/shell");
  for (const d of USUAL) expect(out).toContain(d);
  expect(new Set(out).size).toBe(out.length);
  // The shell's folders come before the fallbacks it did not name.
  expect(out.indexOf("/from/shell")).toBeLessThan(
    out.indexOf(join(homedir(), ".local/bin")),
  );
});
test("text printed by startup files is not taken for the PATH", async () => {
  const sh = shell(
    "/tools",
    "echo '[WARN] - (starship::context): Scanning current directory timed out.'; echo /not/this; printf 'no newline'",
  );
  expect(await shellPath(sh, { PATH: LAUNCHD })).toBe("/tools:" + LAUNCHD);
  const env: NodeJS.ProcessEnv = { PATH: LAUNCHD, SHELL: sh };
  await repair(env);
  expect(env.PATH).toBe([LAUNCHD, "/tools", ...USUAL].join(":"));
});
test("a shell that fails still leaves the usual folders", async () => {
  for (const SHELL of [
    "/no/such/shell",
    script(join(dir(), "shell"), "exit 1"),
    script(join(dir(), "shell"), "echo garbage"),
  ]) {
    const env: NodeJS.ProcessEnv = { PATH: LAUNCHD, SHELL };
    await repair(env, 2000);
    expect(env.PATH!.split(":")).toEqual([...LAUNCHD.split(":"), ...USUAL]);
  }
});
test("a shell that hangs is stopped at the timeout and the usual folders stay", async () => {
  const env: NodeJS.ProcessEnv = {
    PATH: LAUNCHD,
    SHELL: script(join(dir(), "shell"), "sleep 30"),
  };
  const began = Date.now();
  await repair(env, 300);
  expect(Date.now() - began).toBeLessThan(3000);
  expect(env.PATH!.split(":")).toEqual([...LAUNCHD.split(":"), ...USUAL]);
});
test("only absolute folders are kept, once each", () => {
  expect(merge("/a:~/b::.:/c:/a", "/c:/d")).toBe("/a:/c:/d");
});
