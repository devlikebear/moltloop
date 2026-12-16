import { _electron as electron, type Page } from "playwright";
import { join, resolve } from "node:path";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  cpSync,
  existsSync,
} from "node:fs";
import assert from "node:assert/strict";
import { snapshot } from "../src/main/update";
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
const instance = await electron.launch({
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
try {
  const p = await instance.firstWindow();
  watch(p);
  const paths = [join(dir, "package.json"), join(dir, "tsconfig.json")];
  await instance.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialogSync = ((...args: any[]) =>
        args.at(-1).properties.includes("openDirectory")
          ? [paths[0]]
          : paths.slice(1)) as any;
    },
    [join(dir, "src"), ...paths],
  );
  await p.locator("textarea").first().fill("keep draft");
  await btn(p, "＋ 첨부").click();
  await p.locator(".chips li").nth(1).waitFor();
  await p.locator("header button").first().click();
  await p.getByText("▱　src　⌄").waitFor();
  assert.equal(await p.locator("textarea").first().inputValue(), "");
  assert.equal(await p.locator(".chips li").count(), 0);
  await instance.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialogSync = ((...args: any[]) =>
        args.at(-1).properties.includes("openDirectory")
          ? [paths[0]]
          : paths.slice(1)) as any;
    },
    [dir, ...paths],
  );
  await p.locator("header button").first().click();
  await p.locator(".chips li").nth(1).waitFor();
  assert.equal(await p.locator("textarea").first().inputValue(), "keep draft");
  await p.locator(".contract textarea").first().fill("upgrade criterion");
  await p.getByText(/새 목표 시작/).click();
  await p.getByText(/작업 차단/).waitFor();
  const pid = readFileSync(join(dir, "pids"), "utf8");
  const parallel = join(dir, "parallel");
  mkdirSync(parallel);
  await instance.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialogSync = ((...args: any[]) =>
        args.at(-1).properties.includes("openDirectory")
          ? [paths[0]]
          : paths.slice(1)) as any;
    },
    [parallel, ...paths],
  );
  const select = async (view: Page, title: string) => {
    await view
      .locator(".lane button[aria-pressed]", { hasText: title })
      .click();
    await view.locator(".lane[data-current]", { hasText: title }).waitFor();
  };
  await btn(p, "＋ 병렬 작업").click();
  await p.locator(".composer textarea").fill("other task");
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
  await btn(p, "＋").click();
  await p.locator(".chips li").nth(1).waitFor();
  mutate(
    "src/main/index.ts",
    'label = "사용 창 검증 대기"',
    'label = "사용 창 검증 대기 v2"',
  );
  mutate("src/main/session.ts", "검증 결과 검토", "검증 결과 검토 v2");
  mutate("src/renderer/App.tsx", "기억 보기", "기억 보기 v2");
  mutate(
    "src/preload/index.ts",
    "const api =",
    "const changed = true; const api =",
  );
  mutate("src/main/desktop.ts", "width:", "width: /* new desktop */");
  const wait = instance.waitForEvent("window", { timeout: 35000 });
  await box(p).fill("trigger automatic check");
  await p.getByText(/즉시 전송/).click();
  await p
    .locator(".work nav")
    .getByText(/검증 결과 검토/)
    .waitFor();
  await box(p).fill("continue test");
  await btn(p, "＋").click();
  await p.locator(".chips li").nth(1).waitFor();
  const failure = p
    .locator("aside")
    .filter({ hasText: /실패|불일치|변경됐|초과|재실행/ })
    .first()
    .waitFor({ timeout: 90000 })
    .then(async () => {
      throw Error(await p.locator("aside").first().innerText());
    });
  const q = await Promise.race([wait, failure]);
  await q
    .getByText(/미리보기$/)
    .first()
    .waitFor();
  await btn(q, "기억 보기 v2").waitFor();
  await select(p, "parallel");
  await select(p, "molt-version-");
  await btn(q, "적용 후 이어가기").click();
  await q.getByText("사용 창 검증 대기 v2").waitFor();
  assert.equal(await q.locator(".lane[data-active]").count(), 2);
  await select(q, "parallel");
  assert.equal(await box(q).inputValue(), "other unsent draft");
  await q.getByText(/즉시 전송/).click();
  await q
    .locator(".work nav")
    .getByText(/검증 결과 검토 v2/)
    .waitFor();
  assert.equal(readFileSync(join(parallel, "pids"), "utf8"), secondPid);
  await select(q, "molt-version-");
  assert.equal(await box(q).inputValue(), "continue test");
  assert.equal(await q.locator(".chips li").count(), 2);
  await btn(q, "동작 확인 완료").click();
  await q.getByText("사용 창 확인 완료").waitFor();
  await q.getByText(/즉시 전송/).click();
  await q.locator(".chips li").first().waitFor({ state: "detached" });
  await q
    .locator(".work nav")
    .getByText(/검증 결과 검토/)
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
  mutate("src/renderer/App.tsx", "기억 보기 v2", "기억 보기 v3");
  const candidate = async () => {
    const next = instance.waitForEvent("window", { timeout: 55000 });
    await btn(p, "새 버전 검증").click();
    const view = await next;
    await view
      .getByText(/미리보기$/)
      .first()
      .waitFor();
    return view;
  };
  await candidate();
  mutate("src/renderer/App.tsx", "기억 보기 v3", "기억 보기 v4");
  await btn(p, "적용 후 이어가기").click();
  await p.getByText(/작업 또는 코드가 변경/).waitFor();
  const r = await candidate();
  await btn(p, "적용 후 이어가기").click();
  await r.getByText("사용 창 검증 대기 v2").waitFor();
  // The new manager must also be able to run another upgrade itself.
  mutate("src/main/index.ts", "사용 창 검증 대기 v2", "사용 창 검증 대기 v3");
  const more = instance.waitForEvent("window", { timeout: 60000 });
  await btn(r, "새 버전 검증").click();
  const third = await more;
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
  console.log("PASS upgrade, same PTY", pid.trim(), dir);
} catch (e) {
  for (const page of instance.windows())
    console.log((await page.locator("body").innerText()).slice(0, 900));
  throw e;
} finally {
  await instance.close();
}
