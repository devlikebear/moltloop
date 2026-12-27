import type { Page } from "playwright";
import { join, resolve } from "node:path";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  cpSync,
  readdirSync,
  existsSync,
} from "node:fs";
import assert from "node:assert/strict";
import { snapshot } from "../src/main/update";
import { launch, offScreen } from "./launch";
const { dir } = snapshot(process.cwd());
cpSync("out", join(dir, "out"), { recursive: true });
const data = join(dir, "profile");
const bin = join(dir, "bin");
writeFileSync(join(dir, "pids"), "");
mkdirSync(bin);
writeFileSync(join(bin, "package.json"), JSON.stringify({ type: "commonjs" }));
writeFileSync(
  join(bin, "claude"),
  `#!/usr/bin/env node
const fs=require('node:fs')
const {hooks}=JSON.parse(process.argv[3])
function hook(name,fields={}){
 return JSON.parse(require('node:child_process').execSync(hooks[name][0].hooks[0].command,{input:JSON.stringify({hook_event_name:name,...fields})}))
}
fs.appendFileSync('pids',String(process.pid)+'\\n')
hook('SessionStart')
hook('UserPromptSubmit',{prompt:'start'})
process.stdin.setRawMode(true)
process.stdin.on('data',chunk=>{
 fs.appendFileSync('typed',chunk)
 if(chunk.includes(19))hook('Stop',{last_assistant_message:'DONE: next instruction verified'})
})
console.log('SESSION '+process.pid)
hook('Stop',{last_assistant_message:'BLOCKED: needs new build'})
`,
  { mode: 0o755 },
);
// The parallel lane runs with Codex, to show that a swap keeps its provider.
writeFileSync(
  join(bin, "codex"),
  `#!/usr/bin/env node
const fs=require('node:fs')
const hooks={}
for(const a of process.argv){const m=a.match(/^hooks\\.(\\w+)=.*?command=("(?:[^"\\\\]|\\\\.)*")/);if(m)hooks[m[1]]=JSON.parse(m[2])}
function hook(name,fields={}){
 return JSON.parse(require('node:child_process').execSync(hooks[name],{input:JSON.stringify({hook_event_name:name,...fields})}))
}
fs.appendFileSync('pids',String(process.pid)+'\\n')
hook('SessionStart')
hook('UserPromptSubmit',{prompt:'start'})
process.stdin.setRawMode(true)
process.stdin.on('data',chunk=>{
 fs.appendFileSync('typed',chunk)
 if(chunk.includes(13))hook('Stop',{last_assistant_message:'DONE: next instruction verified'})
})
console.log('CODEX '+process.pid)
hook('Stop',{last_assistant_message:'BLOCKED: needs new build'})
`,
  { mode: 0o755 },
);
const instance = await launch({
  cwd: dir,
  args: [dir, "--user-data-dir=" + data],
  env: { ...process.env, PATH: bin + ":" + process.env.PATH },
});
const errors: string[] = [];
const watch = (p: Page) => {
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(12000);
};
instance.on("window", watch);
const btn = (p: Page, text: string) =>
  p.getByRole("button", { name: text, exact: true });
const box = (p: Page) => p.getByPlaceholder(/추가 지시/);
const mutate = (file: string, a: string, b: string) => {
  const path = join(dir, file);
  const old = readFileSync(path, "utf8");
  assert.ok(old.includes(a));
  writeFileSync(path, old.replace(a, b));
};
// A candidate window opens only after the type check, unit tests, build and
// smoke test pass: about a minute in all, most of it the last two suites.
const CHECK = 180000;
const opening = () => instance.waitForEvent("window", { timeout: CHECK });
// The candidate window, or the reason the app gives for rejecting it.
const opened = (view: Page, next: Promise<Page>) => {
  const reason = view
    .locator(".notice")
    .filter({ hasText: /실패|불일치|변경됐|초과|재실행/ })
    .first();
  return Promise.race([
    next,
    reason.waitFor({ timeout: CHECK }).then(async () => {
      throw Error(await reason.innerText());
    }),
  ]);
};
const candidate = async (view: Page) => {
  const next = opening();
  await btn(view, "새 버전 검증").click();
  // The previous failure stays on screen until the check has started.
  await btn(view, "검증 취소").waitFor();
  const found = await opened(view, next);
  await found
    .getByText(/미리보기$/)
    .first()
    .waitFor();
  return found;
};
try {
  const p = await instance.firstWindow();
  watch(p);
  // Quitting with sessions running asks first: answer "quit".
  await instance.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 0;
  });
  // The app opens on its home screen; goals are written in the work screen.
  await btn(p, "새 작업").click();
  const files = [join(dir, "package.json"), join(dir, "tsconfig.json")];
  // Answer the native dialogs: this folder, or the two attachments.
  const answer = (folder: string) =>
    instance.evaluate(
      ({ dialog }, [folder, ...files]) => {
        dialog.showOpenDialogSync = ((...args: any[]) =>
          args.at(-1).properties.includes("openDirectory")
            ? [folder]
            : files) as any;
      },
      [folder, ...files],
    );
  const select = async (view: Page, title: string) => {
    await view
      .locator(".lane button[aria-pressed]", { hasText: title })
      .click();
    await view.locator(".lane[data-current]", { hasText: title }).waitFor();
  };
  // Change the shown lane's folder from the header.
  const move = async (folder: string, title: string) => {
    await answer(folder);
    await btn(p, "바꾸기").click();
    await p.getByRole("button", { name: /폴더…$/ }).click();
    await p.locator(".project .name", { hasText: title }).waitFor();
    await p.locator(".lane[data-current]", { hasText: title }).waitFor();
  };
  const composer = p.locator(".composer textarea");
  const chips = p.locator(".composer .chips li");
  const holds = async (goal: string, count: number) => {
    assert.equal(await composer.inputValue(), goal);
    assert.equal(await chips.count(), count);
  };
  await answer(dir);
  await composer.fill("keep draft");
  await btn(p, "파일 첨부").click();
  await chips.nth(1).waitFor();
  // The goal being written moves along when its lane changes project.
  await move(join(dir, "src"), "src");
  await holds("keep draft", 2);
  // Drafts stay apart otherwise: a new lane starts empty, and so does the
  // project the goal moved away from.
  await p.getByRole("button", { name: "새 병렬 작업" }).click();
  await p.locator(".lane[data-current]", { hasText: "src 2" }).waitFor();
  await holds("", 0);
  await move(dir, "molt-version-");
  await holds("", 0);
  // Switching at once, before the save delay, must not lose what was typed.
  await composer.fill("typed just now");
  await select(p, "src");
  await holds("keep draft", 2);
  await select(p, "molt-version-");
  await holds("typed just now", 0);
  await select(p, "src");
  await p.locator(".lane", { hasText: "molt-version-" }).hover();
  await p.getByRole("button", { name: /^molt-version-.* 닫기$/ }).click();
  await p.locator(".lane").nth(1).waitFor({ state: "detached" });
  await move(dir, "molt-version-");
  await holds("keep draft", 2);
  await p.locator(".contract textarea").first().fill("upgrade criterion");
  await p.getByText(/새 목표 시작/).click();
  await p.getByText(/작업 차단/).waitFor();
  const pid = readFileSync(join(dir, "pids"), "utf8");
  const parallel = join(dir, "parallel");
  mkdirSync(parallel);
  // A parallel lane opens in the shown folder; choose its project after.
  await p.getByRole("button", { name: "새 병렬 작업" }).click();
  await p
    .locator(".lane[data-current]", { hasText: /molt-version-\S+ 2/ })
    .waitFor();
  await move(parallel, "parallel");
  await p.getByRole("radio", { name: /Codex/ }).check();
  await composer.fill("other task");
  await p.locator(".contract textarea").first().fill("other criterion");
  await p.getByText(/새 목표 시작/).click();
  await p.getByText(/작업 차단/).waitFor();
  // A key already queued in the old renderer must not reach the new tab.
  await p.evaluate(() => window.loop.input("STALE-LANE", "old-tab"));
  await p.waitForTimeout(120);
  assert.equal(
    existsSync(join(parallel, "typed")),
    false,
    "input leaked across tabs",
  );
  const secondPid = readFileSync(join(parallel, "pids"), "utf8");
  assert.notEqual(secondPid, pid);
  await box(p).fill("other unsent draft");
  await select(p, "molt-version-");
  assert.match(pid, /^\d+\n$/);
  await box(p).fill("continue test");
  await btn(p, "파일 첨부").click();
  await p.locator(".chips li").nth(1).waitFor();
  mutate(
    "src/main/index.ts",
    'label = "사용 창 검증 대기"',
    'label = "사용 창 검증 대기 v2"',
  );
  mutate("src/main/session.ts", "완료 보고 · 미검증", "완료 보고 · 미검증 v2");
  // Unit tests pin this status, and the candidate must pass them: a change
  // like this one updates its tests too.
  for (const name of readdirSync(join(dir, "tests"))) {
    const path = join(dir, "tests", name);
    const text = readFileSync(path, "utf8");
    writeFileSync(
      path,
      text.replaceAll("완료 보고 · 미검증", "완료 보고 · 미검증 v2"),
    );
  }
  mutate("src/renderer/components/Sidebar.tsx", "기억 보기", "기억 보기 v2");
  mutate(
    "src/preload/index.ts",
    "const api =",
    "const changed = true; const api =",
  );
  mutate("src/main/desktop.ts", "width:", "width: /* new desktop */");
  const next = opening();
  await box(p).fill("trigger automatic check");
  await p.getByText(/즉시 전송/).click();
  await p
    .locator(".goalbar")
    .getByText(/완료 보고 · 미검증/)
    .waitFor();
  await box(p).fill("continue test");
  await btn(p, "파일 첨부").click();
  await p.locator(".chips li").nth(1).waitFor();
  // Lanes can still be shown while the check runs.
  await select(p, "parallel");
  await select(p, "molt-version-");
  // A finished goal's version is applied without a button.
  const q = await opened(p, next);
  await q.getByText("사용 창 검증 대기 v2").waitFor();
  await btn(q, "기억 보기 v2").waitFor();
  assert.equal(await q.locator(".lane[data-active]").count(), 2);
  await select(q, "parallel");
  assert.equal(await box(q).inputValue(), "other unsent draft");
  await q.getByRole("group", { name: "Codex 명령" }).waitFor();
  await q.getByText(/즉시 전송/).click();
  await q
    .locator(".goalbar")
    .getByText(/완료 보고 · 미검증 v2/)
    .waitFor();
  assert.equal(readFileSync(join(parallel, "pids"), "utf8"), secondPid);
  // Sent with Codex's key, not Claude Code's.
  assert.match(
    readFileSync(join(parallel, "typed"), "utf8"),
    /other unsent draft\r$/,
  );
  await select(q, "molt-version-");
  await q.getByRole("group", { name: "Claude 명령" }).waitFor();
  assert.equal(await box(q).inputValue(), "continue test");
  assert.equal(await q.locator(".chips li").count(), 2);
  await btn(q, "동작 확인 완료").click();
  await q.getByText("사용 창 확인 완료").waitFor();
  await q.getByText(/즉시 전송/).click();
  await q.locator(".chips li").first().waitFor({ state: "detached" });
  await q
    .locator(".goalbar")
    .getByText(/완료 보고 · 미검증/)
    .waitFor();
  assert.equal(readFileSync(join(dir, "pids"), "utf8"), pid);
  assert.equal(
    readFileSync(join(dir, "typed"), "utf8").split("continue test").length,
    2,
  );
  await q.screenshot({ path: join(dir, "applied.png"), scale: "css" });
  await btn(q, "이전 버전 복구").click();
  await p.getByText("이전 버전 복구").waitFor();
  assert.equal(await box(p).inputValue(), "");
  assert.equal(readFileSync(join(dir, "pids"), "utf8"), pid);
  mutate("src/renderer/components/Sidebar.tsx", "기억 보기 v2", "기억 보기 v3");
  await candidate(p);
  mutate("src/renderer/components/Sidebar.tsx", "기억 보기 v3", "기억 보기 v4");
  await btn(p, "적용 후 이어가기").click();
  await p.getByText(/작업 또는 코드가 변경/).waitFor();
  const r = await candidate(p);
  await btn(p, "적용 후 이어가기").click();
  await r.getByText("사용 창 검증 대기 v2").waitFor();
  // The new manager must also be able to run another upgrade itself.
  mutate("src/main/index.ts", "사용 창 검증 대기 v2", "사용 창 검증 대기 v3");
  const third = await candidate(r);
  await btn(third, "적용 후 이어가기").click();
  await third.getByText("사용 창 검증 대기 v3").waitFor();
  assert.equal(await third.locator(".lane[data-active]").count(), 2);
  await instance.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.isVisible())!
      .webContents.forcefullyCrashRenderer(),
  );
  await r.getByText(/새 창이 종료되어/).waitFor();
  await box(r).fill("post rollback");
  await r.getByText(/즉시 전송/).click();
  await box(r).evaluate((el) => el.blur());
  await r.waitForFunction(
    () => document.querySelector<HTMLInputElement>(".work input")?.value === "",
  );
  assert.match(readFileSync(join(dir, "typed"), "utf8"), /post rollback/);
  assert.equal(readFileSync(join(dir, "pids"), "utf8"), pid);
  writeFileSync(join(dir, "src/bad.ts"), "const n: string = 3");
  await btn(r, "새 버전 검증").click();
  await r
    .getByText(/타입 검사 실패/)
    .first()
    .waitFor();
  assert.equal(readFileSync(join(dir, "pids"), "utf8"), pid);
  assert.equal(readFileSync(join(parallel, "pids"), "utf8"), secondPid);
  assert.equal(
    readFileSync(join(parallel, "typed"), "utf8").split("other unsent draft")
      .length,
    2,
  );
  await r.screenshot({ path: join(dir, "recovered.png"), scale: "css" });
  assert.deepEqual(errors, []);
  await offScreen(instance);
  console.log("PASS upgrade, same PTY", pid.trim(), dir);
} catch (e) {
  for (const page of instance.windows())
    console.log((await page.locator("body").innerText()).slice(0, 900));
  throw e;
} finally {
  await instance.close();
}
await import("./self");
