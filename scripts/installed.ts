// The installed app updates itself: packaged, opened like from Finder (in "/"),
// it finds its source, switches to a new version without ending the session,
// and starts that version at the next launch.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { fingerprint } from "../src/main/build-id";
import { snapshot } from "../src/main/update";
import { launch, offScreen } from "./launch";
import { trim } from "./trim";
const executablePath = resolve(
  process.argv[2] ?? "release/check/mac-arm64/Moltloop.app",
  "Contents/MacOS/Moltloop",
);
const source = realpathSync(snapshot(process.cwd()).dir);
const work = realpathSync(mkdtempSync(join(tmpdir(), "molt-installed-")));
const data = join(work, "profile");
const bin = join(work, "bin");
mkdirSync(data);
mkdirSync(bin);
writeFileSync(join(data, "recent-folders.json"), JSON.stringify([source]));
writeFileSync(join(bin, "package.json"), '{"type":"commonjs"}');
writeFileSync(
  join(bin, "claude"),
  `#!/usr/bin/env node
const fs=require('node:fs')
const {hooks}=JSON.parse(process.argv[3])
function hook(name,fields={}){
 return JSON.parse(require('node:child_process').execSync(hooks[name][0].hooks[0].command,{input:JSON.stringify({hook_event_name:name,...fields})}))
}
fs.appendFileSync(${JSON.stringify(join(work, "pids"))},process.pid+'\\n')
hook('SessionStart')
hook('UserPromptSubmit',{prompt:'start'})
process.stdin.setRawMode(true)
process.stdin.on('data',chunk=>{
 if(chunk.includes(19))hook('Stop',{last_assistant_message:'DONE: still the same session'})
})
hook('Stop',{last_assistant_message:'BLOCKED: waits for the new version'})
`,
  { mode: 0o755 },
);
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const errors: string[] = [];
// Every launch uses the same profile, as the installed app does.
async function open(
  check: (p: Page, app: App) => Promise<void>,
  exe = executablePath,
) {
  const app = await launch({
    executablePath: exe,
    cwd: "/",
    args: ["--user-data-dir=" + data],
    env: {
      ...process.env,
      MOLTLOOP_HOME: work,
      PATH: bin + ":" + process.env.PATH,
    },
  });
  const watch = (p: Page) => {
    p.setDefaultTimeout(12000);
    p.on("pageerror", (e) => errors.push(e.message));
  };
  app.on("window", watch);
  try {
    const p = await app.firstWindow();
    watch(p);
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 0;
    });
    await check(p, app);
    await offScreen(app);
  } catch (e) {
    for (const page of app.windows())
      console.log((await page.locator("body").innerText()).slice(0, 900));
    throw e;
  } finally {
    await app.close();
  }
}
type App = Awaited<ReturnType<typeof launch>>;
const build = (p: Page, id: string) =>
  p.getByText("빌드 " + id.slice(0, 8)).waitFor();
const start = async (p: Page) => {
  await p.getByRole("button", { name: "새 작업", exact: true }).click();
  await p.locator(".composer textarea").fill("update myself");
  await p.locator(".contract textarea").first().fill("applied");
  await p.getByText(/새 목표 시작/).click();
  await p.getByText(/작업 차단/).waitFor();
};
const installed = fingerprint(source);
await open(async (p, app) => {
  await build(p, installed);
  await start(p);
  const pids = readFileSync(join(work, "pids"), "utf8");
  // A release that only bumps the version number is no new version.
  const manifest = join(source, "package.json");
  const json = JSON.parse(readFileSync(manifest, "utf8"));
  writeFileSync(manifest, JSON.stringify({ ...json, version: "99.0.0" }));
  await button(p, "새 버전 검증").click();
  await p.getByText(/이미 같은 버전입니다/).waitFor();
  const sidebar = join(source, "src/renderer/components/Sidebar.tsx");
  writeFileSync(
    sidebar,
    readFileSync(sidebar, "utf8").replace("기억 보기", "기억 보기 v2"),
  );
  const next = app.waitForEvent("window", { timeout: 180000 });
  await button(p, "새 버전 검증").click();
  const refused = p.locator(".notice", { hasText: /실패|변경|초과|재실행/ });
  const q = await Promise.race([
    next,
    refused.waitFor({ timeout: 180000 }).then(async () => {
      throw Error(await refused.innerText());
    }),
  ]);
  await button(q, "기억 보기 v2").waitFor();
  await button(q, "적용 후 이어가기").click();
  await q.getByText("사용 창 검증 대기").waitFor();
  // The session goes on in the new version.
  await q.getByPlaceholder(/추가 지시/).fill("go on");
  await q.getByText(/즉시 전송/).click();
  await q
    .locator(".goalbar")
    .getByText(/완료 보고 · 미검증/)
    .waitFor();
  assert.equal(readFileSync(join(work, "pids"), "utf8"), pids);
});
const applied = fingerprint(source);
assert.notEqual(applied, installed);
await open(async (p) => {
  await build(p, applied);
  await button(p, "기억 보기 v2").waitFor();
  // Its own copy of the terminal package starts sessions too.
  await start(p);
  assert.equal(
    readFileSync(join(work, "pids"), "utf8").trim().split("\n").length,
    2,
  );
  await p.screenshot({ path: join(work, "kept.png"), scale: "css" });
});
// A version that never finished starting is not tried again.
const pointer = join(data, "version.json");
const saved = JSON.parse(readFileSync(pointer, "utf8"));
assert.equal(saved.starting, undefined);
cpSync(join(data, "versions"), join(work, "versions"), { recursive: true });
writeFileSync(pointer, JSON.stringify({ ...saved, starting: true }));
await open(async (p) => {
  await build(p, installed);
  await p.getByText(/설치된 버전으로 열었습니다/).waitFor();
});
// Going back by choice takes effect at the next launch.
cpSync(join(work, "versions"), join(data, "versions"), { recursive: true });
writeFileSync(pointer, JSON.stringify(saved));
await open(async (p) => {
  await build(p, applied);
  await button(p, "설치된 버전으로 되돌리기").click();
  await p.getByText(/다음 실행부터 설치된 버전/).waitFor();
});
await open((p) => build(p, installed));
assert.deepEqual(errors, []);
console.log("PASS installed app updates itself", work);
// A finished goal that changed startup code and dependencies: packaged by
// itself, installed only once the person agrees. The app replaced here is a
// copy in the work folder.
const target = join(work, "Applications", "Moltloop.app");
const exe = join(target, "Contents/MacOS/Moltloop");
const run = (file: string, ...args: string[]) =>
  execFileSync(file, args, { encoding: "utf8" }).trim();
mkdirSync(join(work, "Applications"));
run("ditto", resolve(executablePath, "../../.."), target);
const asar = () =>
  createHash("sha256")
    .update(readFileSync(join(target, "Contents/Resources/app.asar")))
    .digest("hex");
// No certificate, so the package is signed ad hoc like the one under test, and
// an npm that puts the packages in place without the network.
writeFileSync(
  join(bin, "security"),
  "#!/bin/sh\necho '     0 valid identities found'\n",
  { mode: 0o755 },
);
writeFileSync(
  join(bin, "npm"),
  `#!/bin/sh
if [ "$1" != ci ]; then exec ${JSON.stringify(run("which", "npm"))} "$@"; fi
echo "$PWD" >> ${JSON.stringify(join(work, "npm"))}
cp -Rc ${JSON.stringify(realpathSync("node_modules"))} node_modules
cp package-lock.json node_modules/.package-lock.json
`,
  { mode: 0o755 },
);
const before = asar();
{
  const app = await launch({
    executablePath: exe,
    cwd: "/",
    args: ["--user-data-dir=" + data],
    env: {
      ...process.env,
      MOLTLOOP_HOME: work,
      PATH: bin + ":" + process.env.PATH,
    },
  });
  const p = await app.firstWindow();
  p.setDefaultTimeout(12000);
  try {
    const answer = (response: number) =>
      app.evaluate(({ dialog }, response) => {
        dialog.showMessageBoxSync = () => 0;
        dialog.showMessageBox = (async (...args: unknown[]) => {
          (globalThis as Record<string, unknown>).asked = args.at(-1);
          return { response };
        }) as never;
      }, response);
    await answer(0);
    await build(p, installed);
    await start(p);
    execFileSync(process.execPath, ["-e", trim], { cwd: source });
    const boot = join(source, "src/main/bootstrap.ts");
    writeFileSync(
      boot,
      readFileSync(boot, "utf8") + "\nprocess.env.MOLT_REINSTALLED = '1';\n",
    );
    const lock = join(source, "package-lock.json");
    const json = JSON.parse(readFileSync(lock, "utf8"));
    json.packages["node_modules/molt-new"] = { version: "1.0.0", dev: true };
    writeFileSync(lock, JSON.stringify(json));
    await p.getByPlaceholder(/추가 지시/).fill("go on");
    await p.getByText(/즉시 전송/).click();
    const install = button(p, "설치하고 다시 시작");
    const refused = p.locator('.notice[data-tone="bad"]');
    await Promise.race([
      install.waitFor({ timeout: 240000 }),
      refused.waitFor({ timeout: 240000 }).then(async () => {
        throw Error(await refused.innerText());
      }),
    ]);
    await p.screenshot({ path: join(work, "install.png"), scale: "css" });
    assert.equal(
      readFileSync(join(work, "npm"), "utf8").trim().split("\n").length,
      1,
    );
    // Offered, not done; a refusal changes nothing either.
    assert.equal(asar(), before);
    await install.click();
    await p.waitForTimeout(1000);
    assert.match(
      await app.evaluate(() =>
        JSON.stringify((globalThis as Record<string, unknown>).asked),
      ),
      /실행 중인 세션 1개가 종료됩니다/,
    );
    assert.equal(asar(), before);
    assert.equal(await p.locator(".lane[data-active]").count(), 1);
    assert.equal(
      existsSync(join(work, "Applications/Moltloop.previous.app")),
      false,
    );
    await answer(1);
    const closed = app.waitForEvent("close", { timeout: 60000 });
    await install.click().catch(() => {});
    await closed;
  } catch (e) {
    console.log(
      (
        await p
          .locator("body")
          .innerText()
          .catch(() => "")
      ).slice(0, 900),
    );
    await app.close().catch(() => {});
    throw e;
  }
}
assert.notEqual(asar(), before);
// It opens again by itself, and then drops the app it replaced.
const pids = () => {
  try {
    return run("pgrep", "-f", "^" + exe)
      .split("\n")
      .map(Number);
  } catch {
    return [];
  }
};
const self = () => JSON.parse(readFileSync(join(data, "self.json"), "utf8"));
const until = Date.now() + 30000;
while (
  !pids().length ||
  self().install ||
  existsSync(join(work, "Applications/Moltloop.previous.app"))
) {
  assert.ok(Date.now() < until, "the new app did not open");
  await delay(200);
}
for (const pid of pids()) process.kill(pid);
while (pids().length) {
  assert.ok(Date.now() < until + 10000, "the new app did not quit");
  await delay(200);
}
await open(async (p) => {
  await build(p, fingerprint(source));
  assert.equal(await button(p, "설치하고 다시 시작").count(), 0);
}, exe);
assert.deepEqual(errors, []);
console.log("PASS finished goal reinstalls the app", work);
