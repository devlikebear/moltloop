import { test, expect } from "vitest";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { exec } from "../src/main/finish";
import { bare, merge, repair, shellPath } from "../src/main/path";
const LAUNCHD = "/usr/bin:/bin:/usr/sbin:/sbin";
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
test("a launch from Finder finds gh where the login shell finds it", async () => {
  const tools = dir();
  script(join(tools, "gh"), "echo logged in");
  const env: NodeJS.ProcessEnv = { PATH: LAUNCHD, SHELL: shell(tools) };
  await repair(env);
  expect(env.PATH!.split(":")[0]).toBe(tools);
  const saved = process.env.PATH;
  try {
    process.env.PATH = env.PATH;
    expect(await exec("gh", ["auth", "status"], tools)).toBe("logged in");
  } finally {
    process.env.PATH = saved;
  }
});
test("text printed by startup files is not taken for the PATH", async () => {
  const sh = shell("/tools", "echo welcome; echo /not/this");
  expect(await shellPath(sh, { PATH: LAUNCHD })).toBe("/tools:" + LAUNCHD);
});
test("a PATH set by a terminal is left alone", async () => {
  const PATH = "/opt/homebrew/bin:" + LAUNCHD;
  const env: NodeJS.ProcessEnv = { PATH, SHELL: shell("/tools") };
  await repair(env);
  expect(env.PATH).toBe(PATH);
});
test("a shell that fails or hangs still leaves the usual folders", async () => {
  const usual = [
    ...LAUNCHD.split(":"),
    join(homedir(), ".local/bin"),
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
  ];
  for (const SHELL of [
    "/no/such/shell",
    script(join(dir(), "shell"), "exit 1"),
    script(join(dir(), "shell"), "sleep 30"),
  ]) {
    const env: NodeJS.ProcessEnv = { PATH: LAUNCHD, SHELL };
    const began = Date.now();
    await repair(env, 300);
    expect(Date.now() - began).toBeLessThan(3000);
    expect(env.PATH!.split(":")).toEqual(usual);
  }
});
test("only absolute folders are kept, once each", () => {
  expect(merge("/a:~/b::.:/c:/a", "/c:/d")).toBe("/a:/c:/d");
  expect(bare(undefined)).toBe(true);
  expect(bare(LAUNCHD)).toBe(true);
  expect(bare(LAUNCHD + ":/usr/local/bin")).toBe(false);
});
