// A finished goal on Moltloop's own source replaces the running app: the real
// app, a real repository, a stand-in GitHub and a stand-in Claude Code. Run by
// upgrade.ts.
import type { Page } from "playwright";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { fingerprint } from "../src/main/build-id";
import { contentId, snapshot } from "../src/main/update";
import { launch, offScreen } from "./launch";
import { real, standIns, URL } from "./remote";
import { trim } from "./trim";
const state = realpathSync(mkdtempSync(join(tmpdir(), "molt-self-")));
const project = join(state, "project"),
  parallel = join(state, "parallel"),
  bin = join(state, "bin");
renameSync((await snapshot(process.cwd())).dir, project);
cpSync("out", join(project, "out"), { recursive: true });
for (const path of [parallel, bin]) mkdirSync(path);
standIns(bin);
writeFileSync(join(state, "gh"), JSON.stringify({ checks: [] }));
const git = (cwd: string, ...args: string[]) =>
  execFileSync(real, args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
git(state, "init", "-q", "--bare", "-b", "main", "origin");
git(project, "init", "-q", "-b", "main");
git(project, "config", "user.email", "self@example.com");
git(project, "config", "user.name", "self");
writeFileSync(
  join(project, ".git/info/exclude"),
  "out\nnode_modules\npids\nsettings.txt\n",
);
git(project, "add", ".");
git(project, "commit", "-qm", "init");
git(project, "push", "-q", join(state, "origin"), "main");
git(project, "remote", "add", "origin", URL);
// In a worktree the stand-in does the next change and commits it. Elsewhere it
// answers every instruction with DONE, and asks for permission while a file
// says so.
writeFileSync(
  join(bin, "claude"),
  `#!/usr/bin/env node
const fs=require('node:fs'),{execSync,execFileSync}=require('node:child_process')
const {hooks}=JSON.parse(process.argv[3])
function hook(name,fields={}){
 return JSON.parse(execSync(hooks[name][0].hooks[0].command,{input:JSON.stringify({hook_event_name:name,...fields})}))
}
hook('SessionStart')
hook('UserPromptSubmit',{prompt:'start'})
const change=()=>execFileSync('node',[${JSON.stringify(join(state, "change.cjs"))}],{stdio:'inherit'})
if(process.cwd().includes('/.moltloop/worktrees/')){
 change()
 execSync('git add -A && git commit -qm change')
 hook('Stop',{last_assistant_message:'DONE: changed'})
 setInterval(()=>{},1000)
 return
}
fs.appendFileSync('pids',process.pid+'\\n')
process.stdin.setRawMode(true)
let text=''
process.stdin.on('data',chunk=>{
 text+=chunk
 if(!chunk.includes(19))return
 hook('UserPromptSubmit',{prompt:'next'})
 if(text.includes('edit the folder'))change()
 text=''
 hook('Stop',{last_assistant_message:'DONE: answered'})
})
let asking=false
setInterval(()=>{
 const on=fs.existsSync(${JSON.stringify(join(state, "ask"))})&&process.cwd()===${JSON.stringify(parallel)}
 if(on!==asking){asking=on;hook(on?'PermissionRequest':'Stop',{tool_name:'Bash',last_assistant_message:'BLOCKED: waits'})}
},150)
hook('Stop',{last_assistant_message:'BLOCKED: waits'})
`,
  { mode: 0o755 },
);
writeFileSync(join(bin, "package.json"), '{"type":"commonjs"}');
const change = (code: string) =>
  writeFileSync(
    join(state, "change.cjs"),
    trim +
      `const swap=(file,a,b)=>{const t=fs.readFileSync(file,'utf8');if(!t.includes(a))throw Error(a);fs.writeFileSync(file,t.replace(a,b))}\n` +
      code,
  );
const SIDEBAR = "src/renderer/components/Sidebar.tsx";
const instance = await launch({
  cwd: project,
  args: [project, "--user-data-dir=" + join(state, "data")],
  env: {
    ...process.env,
    MOLTLOOP_HOME: state,
    PATH: bin + ":" + process.env.PATH,
  },
});
const errors: string[] = [];
instance.on("window", (p) => {
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(20000);
});
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const box = (p: Page) => p.getByPlaceholder(/추가 지시/);
const build = (p: Page, id: string) =>
  p.getByText("빌드 " + id.slice(0, 8)).waitFor();
const pick = async (p: Page, n: number) => {
  await p.locator(".lane button[aria-pressed]").nth(n).click();
  await p.locator(`.lane:nth-child(${n + 1})[data-current]`).waitFor();
};
const compose = async (p: Page, goal: string, finish: string) => {
  await p.locator(".composer textarea").fill(goal);
  await p.locator(".contract textarea").nth(0).fill("done");
  await p.locator(".contract textarea").nth(1).fill("true");
  await p.getByLabel("마무리 정책").selectOption(finish);
  if (finish === "pr") await p.getByLabel(/자동 실행 승인/).check();
  await p.getByText(/새 목표 시작/).click();
};
const ended = (p: Page, text: string) =>
  p.locator("main article", { hasText: text }).waitFor();
const say = async (p: Page, text: string) => {
  await box(p).fill(text);
  await p.getByText(/즉시 전송/).click();
  await p
    .locator(".goalbar")
    .getByText(/완료 · 검증 명령 통과|완료 보고/)
    .waitFor();
};
const bad = (p: Page) => p.locator('.notice[data-tone="bad"]');
const info = (p: Page) => p.locator('.notice[data-tone="info"]');
const opened = () => instance.waitForEvent("window", { timeout: 90000 });
// Nothing starts by itself during this time.
const quiet = async (p: Page, id: string) => {
  await p.waitForTimeout(1500);
  assert.equal(await p.locator('.update[data-phase="checking"]').count(), 0);
  await build(p, id);
};
try {
  const p = await instance.firstWindow();
  p.setDefaultTimeout(20000);
  await instance.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 0;
    dialog.showMessageBox = (async () => ({ response: 1 })) as never;
  });
  const main = fingerprint(project);
  await build(p, main);
  await btn(p, "새 작업").click();
  // Lane 1: an open session in the source folder, with an unsent draft.
  await compose(p, "stay here", "off");
  await p.getByText(/작업 차단/).waitFor();
  await box(p).fill("unsent words");
  // Lane 2: another project.
  await p.getByRole("button", { name: "새 병렬 작업" }).click();
  await p.locator(".lane:nth-child(2)[data-current]").waitFor();
  await instance.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialogSync = (() => [folder]) as never;
  }, parallel);
  await btn(p, "바꾸기").click();
  await p.getByRole("button", { name: /폴더…$/ }).click();
  await p.locator(".project .name", { hasText: "parallel" }).waitFor();
  await compose(p, "other project", "off");
  await p.getByText(/작업 차단/).waitFor();
  const pids = () =>
    [project, parallel].map((d) => readFileSync(join(d, "pids"), "utf8"));
  const before = pids();
  // Another project's goal leaves this app alone.
  await say(p, "finish");
  await quiet(p, main);
  // Work in progress in the source folder, on its branch.
  writeFileSync(
    join(project, "src/policy/retry.ts"),
    readFileSync(join(project, "src/policy/retry.ts"), "utf8") + "// wip\n",
  );
  const checkout = () => [
    git(project, "symbolic-ref", "--short", "HEAD"),
    git(project, "status", "--porcelain"),
    git(project, "diff"),
  ];
  const wip = checkout();
  // Lane 3: a goal that ends with an open pull request.
  await pick(p, 0);
  await p.getByRole("button", { name: "새 병렬 작업" }).click();
  await p.locator(".lane:nth-child(3)[data-current]").waitFor();
  change(`swap(${JSON.stringify(SIDEBAR)},'기억 보기','기억 보기 PR')`);
  writeFileSync(join(state, "ask"), "");
  let next = opened();
  await compose(p, "improve by pull request", "pr");
  await ended(p, "완료 · PR 열림 · 정리 완료");
  const q = await next;
  // Checked, but the other lane waits for permission.
  await p.getByText(/모든 작업이 멈추면 자동으로 적용합니다/).waitFor();
  await p.screenshot({ path: join(state, "waiting.png"), scale: "css" });
  await p.waitForTimeout(4000);
  await build(p, main);
  await p.locator('.update[data-phase="waiting"]').waitFor();
  rmSync(join(state, "ask"));
  await q.getByText("사용 창 검증 대기").waitFor();
  const pull = JSON.parse(readFileSync(join(state, "gh"), "utf8")).pr;
  assert.equal(pull.merge, undefined);
  const commit: string = pull.head;
  const id = await contentId(project, commit);
  assert.notEqual(id, main);
  await build(q, id);
  await btn(q, "기억 보기 PR").waitFor();
  await q.getByText("사용 중 · PR #7 커밋 " + commit.slice(0, 7)).waitFor();
  assert.deepEqual(pids(), before);
  assert.deepEqual(checkout(), wip);
  assert.equal(git(project, "branch", "--list", "molt/*"), "");
  await pick(q, 0);
  assert.equal(await box(q).inputValue(), "unsent words");
  await btn(q, "동작 확인 완료").click();
  await q.getByText("사용 창 확인 완료").waitFor();
  // Another answer in the source folder does not bring the older main back.
  await say(q, "just answer");
  await quiet(q, id);
  await btn(q, "새 버전 검증").click();
  await info(q)
    .getByText(/이미 같은 버전입니다[\s\S]*PR #7에 있고 아직 병합되지/)
    .waitFor();
  assert.equal(await bad(q).count(), 0);
  await q.screenshot({ path: join(state, "nothing.png"), scale: "css" });
  // Automatic checks off: the goal finishes, the app stays.
  const watch = q.getByRole("checkbox", { name: /자동 검증/ });
  await watch.click();
  await q.getByText("자동 교체도 꺼짐").waitFor();
  await pick(q, 2);
  change(`swap(${JSON.stringify(SIDEBAR)},'기억 보기','기억 보기 꺼짐')`);
  await compose(q, "while off", "local");
  await ended(q, "완료 · 로컬 병합 · 정리 완료");
  await info(q)
    .getByText(/자동 검증이 꺼져 있어/)
    .waitFor();
  await quiet(q, id);
  await watch.click();
  await q.getByText("통과하면 자동 교체").waitFor();
  // A goal merged from main, which never had the pull request.
  change(`swap(${JSON.stringify(SIDEBAR)},'기억 보기 꺼짐','기억 보기 로컬')`);
  next = opened();
  await compose(q, "improve locally", "local");
  const r = await next;
  await q.getByText(/검증 중인 새 버전에는 PR #7/).waitFor();
  await build(q, id);
  await btn(q, "적용 후 이어가기").click();
  await r.getByText("사용 창 검증 대기").waitFor();
  const local = await contentId(project, "main");
  await build(r, local);
  await r
    .getByText(/지금 버전에는 PR #7 커밋 \w+의 변경이 들어 있지 않습니다/)
    .waitFor();
  await r.screenshot({ path: join(state, "missing.png"), scale: "css" });
  assert.deepEqual(pids(), before);
  assert.deepEqual(checkout(), wip);
  // A result that fails its check: the goal stays finished, the app as it is.
  await pick(r, 2);
  change(`fs.writeFileSync('src/bad.ts','const n: string = 3')`);
  await compose(r, "break it", "local");
  await bad(r)
    .getByText(/타입 검사 실패/)
    .waitFor({ timeout: 60000 });
  await ended(r, "완료 · 로컬 병합 · 정리 완료");
  await build(r, local);
  // The version before is still one click away, and stays.
  await btn(r, "이전 버전 복구").click();
  await q.getByText("이전 버전 복구").waitFor();
  await build(q, id);
  await quiet(q, id);
  // off: the folder itself is the result.
  await pick(q, 0);
  change(
    `fs.rmSync('src/bad.ts');swap(${JSON.stringify(SIDEBAR)},'기억 보기 로컬','기억 보기 폴더')`,
  );
  next = opened();
  await say(q, "edit the folder");
  const o = await next;
  await q.getByText(/검증 중인 새 버전에는 PR #7/).waitFor();
  await btn(q, "적용 후 이어가기").click();
  await o.getByText("사용 창 검증 대기").waitFor();
  await btn(o, "기억 보기 폴더").waitFor();
  await build(o, fingerprint(project));
  assert.deepEqual(pids(), before);
  assert.deepEqual(errors, []);
  assert.ok(existsSync(join(project, "src/policy/retry.ts")));
  await offScreen(instance);
  console.log("PASS self-improvement replaces the app", state);
} catch (e) {
  for (const page of instance.windows())
    console.log((await page.locator("body").innerText()).slice(0, 1500));
  throw e;
} finally {
  await instance.close();
}
