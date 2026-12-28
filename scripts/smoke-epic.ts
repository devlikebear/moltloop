import type { Page } from "playwright";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { launch, offScreen } from "./launch";
// An epic from the refinement to the end, over two folders. The stand-in
// claude is the refining AI, the orchestrator and every task's session; the
// person only approves the scope, pauses once and looks around.
const dir = realpathSync(mkdtempSync(join(tmpdir(), "molt-smoke-epic-")));
const out = join(dir, "out"),
  bin = join(dir, "bin"),
  api = join(dir, "api"),
  web = join(dir, "web");
for (const path of [out, bin, api, web]) mkdirSync(path);
for (const cwd of [api, web]) {
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "smoke@example.com");
  git("config", "user.name", "smoke");
  git("commit", "-q", "--allow-empty", "-m", "init");
}
writeFileSync(join(bin, "package.json"), JSON.stringify({ type: "commonjs" }));
writeFileSync(
  join(bin, "claude"),
  `#!/usr/bin/env node
const fs=require('node:fs'),{execSync}=require('node:child_process')
const out=${JSON.stringify(out)},api=${JSON.stringify(api)},web=${JSON.stringify(web)}
const log=(name,value)=>fs.appendFileSync(out+'/'+name,value+'\\n')
const answer=o=>console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,structured_output:o}))
if(process.argv.includes('--json-schema')){
 let input='';process.stdin.setEncoding('utf8').on('data',s=>input+=s).on('end',()=>{
  if(input.startsWith('You help a person prepare an epic')){
   log('refine.txt',input)
   return answer({reply:'두 폴더를 제안합니다. 이대로 할까요?',goal:'social login across api and web',folders:[{root:api,role:'auth api',checks:['test -f fixed.txt']},{root:web,role:'login page',checks:['test -f docs.txt']},{root:'/etc',role:'never',checks:[]}],criteria:['people can log in'],allow:['Bash(npm i zod)'],parallel:2,finish:'local',ready:true})
  }
  if(!input.startsWith('You are the orchestrator'))throw Error('unexpected question')
  log('orchestrator.txt',input);log('orchestrator-args.txt',JSON.stringify(process.argv.slice(2)))
  const task=(task,folder,more)=>({kind:'create',task,folder,goal:'goal of '+task,criteria:[task+' works'],checks:['true'],after:[],provider:'claude',model:'sonnet',effort:'low',finish:'off',allow:[],text:'',reason:task+' 난이도에 맞춘 선택',...more})
  const say=(...decisions)=>answer({summary:'판단 요약',decisions})
  const state=id=>(input.match(new RegExp('^- '+id+' · (\\\\w+)','m'))||[])[1]
  if(!state('login-api')){
   // Outside the approved folders first: refused, with the reason sent back.
   if(!input.includes('was refused as a whole'))return say(task('escape','/etc'))
   return say(task('login-api',api,{model:'opus',effort:'high',allow:['Bash(npm i zod)']}),task('login-page',web),task('docs',web,{after:['login-api','login-page'],finish:'local'}))
  }
  if(state('login-api')==='failed')return say({kind:'instruct',task:'login-api',text:'use sqlite',reason:'데이터베이스가 없어도 됩니다'})
  if(input.includes('the integration check failed')&&!state('fix'))return say(task('fix',api))
  if(['login-api','login-page','docs'].every(t=>state(t)==='done')&&(!state('fix')||state('fix')==='done'))return say({kind:'complete',reason:'모든 작업이 끝났습니다'})
  say()
 })
 return
}
const {hooks}=JSON.parse(process.argv[3])
const run=(name,data={})=>JSON.parse(execSync(hooks[name][0].hooks[0].command,{input:JSON.stringify({hook_event_name:name,...data})}))
const context=run('SessionStart').hookSpecificOutput.additionalContext
const id=context.match(/This goal is the task (\\S+)/)[1]
log('context-'+id+'.txt',context);log('args-'+id+'.txt',JSON.stringify(process.argv.slice(2)))
log('order.txt','start '+id)
run('UserPromptSubmit',{prompt:id})
process.stdin.setRawMode(true)
console.log('session of '+id)
const done=()=>{log('order.txt','done '+id);run('Stop',{last_assistant_message:'DONE: result of '+id})}
let typed=''
process.stdin.on('data',chunk=>{
 typed+=chunk
 if(!typed.endsWith('\\r'))return
 log('typed-'+id+'.txt',typed);typed=''
 run('UserPromptSubmit',{prompt:'more'});done()
})
if(id==='docs'){
 fs.writeFileSync('docs.txt','docs\\n');execSync('git add . && git commit -qm docs');done()
}else if(id==='fix'){fs.writeFileSync('fixed.txt','');done()}
else{
 // Both hold until the smoke test has seen them side by side.
 const timer=setInterval(()=>{
  if(!fs.existsSync(out+'/go'))return
  clearInterval(timer)
  if(id==='login-api')run('Stop',{last_assistant_message:'BLOCKED: no database'})
  else done()
 },100)
}
setInterval(()=>{},1000)
`,
  { mode: 0o755 },
);
const read = (name: string) => readFileSync(join(out, name), "utf8");
// Never touch the person's real provider configuration.
const config = join(dir, ".claude.json");
writeFileSync(config, JSON.stringify({ projects: {} }));
const app = await launch({
  cwd: api,
  args: [resolve("."), "--user-data-dir=" + join(dir, "data")],
  env: {
    ...process.env,
    MOLTLOOP_HOME: dir,
    CLAUDE_CONFIG_DIR: dir,
    PATH: bin + ":" + process.env.PATH,
  },
});
let p: Page | undefined;
try {
  p = await app.firstWindow();
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(15000);
  await app.evaluate(({ dialog }, web) => {
    dialog.showMessageBoxSync = () => 0;
    dialog.showOpenDialogSync = (() => [web]) as any;
  }, web);
  const button = (name: string | RegExp) =>
    p!.getByRole("button", { name, exact: typeof name === "string" });
  const form = p.getByRole("region", { name: "새 에픽" });
  const side = p.getByRole("navigation", { name: "작업 목록" });
  const sideEpic = side.getByRole("button", { name: "새 에픽" });
  const home = p.getByRole("region", { name: "홈" });
  const goal = p.getByLabel("목표", { exact: true });
  // Right under the parallel button, with its shortcut.
  await sideEpic.waitFor();
  assert.deepEqual(
    (await side.locator(".new").allInnerTexts()).map((t) =>
      t.replace(/\s+/g, " ").trim(),
    ),
    ["새 병렬 작업 ⌘T", "새 에픽 ⇧⌘T"],
  );
  // The menu item behind the shortcut. The hidden window takes no keys.
  const shortcut = () =>
    app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()!
        .items.find((i) => i.label === "작업")!
        .submenu!.items.find((i) => i.label === "새 에픽")!;
      item.click();
      return item.accelerator;
    });
  // From the work screen: the goal being typed is still there afterwards,
  // and so is the epic's.
  await button("작업 화면으로 →").click();
  await goal.fill("half written goal");
  assert.equal(await sideEpic.getAttribute("aria-pressed"), "false");
  await sideEpic.click();
  await form.getByLabel("에픽 목표").fill("half written epic");
  assert.equal(await sideEpic.getAttribute("aria-pressed"), "true");
  await p.screenshot({ path: join(dir, "epic-sidebar.png") });
  await button("홈").click();
  await home.waitFor();
  // Remounted from what main saved, not only from what the window kept.
  await p.reload();
  await button("작업 화면으로 →").click();
  assert.equal(await goal.inputValue(), "half written goal");
  // The shortcut works with the sidebar hidden.
  await button("사이드바 숨기기").click();
  await side.waitFor({ state: "detached" });
  assert.equal(await shortcut(), "CmdOrCtrl+Shift+T");
  await form.waitFor();
  assert.equal(
    await form.getByLabel("에픽 목표").inputValue(),
    "half written epic",
  );
  await button("사이드바 보기").click();
  // While the app is busy or a preview, neither the button nor the menu
  // opens it. The window is told so in place of a slow action.
  await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    const send = webContents.send.bind(webContents);
    webContents.send = (channel, value) =>
      send(
        channel,
        channel === "state" ? { ...value, ...(globalThis as any).held } : value,
      );
  });
  const hold = (held: object) =>
    app.evaluate((_, held) => void ((globalThis as any).held = held), held);
  for (const held of [{ busy: true }, { preview: true }]) {
    await hold(held);
    await button("홈").click();
    await home.waitFor();
    assert.ok(await sideEpic.isDisabled());
    assert.ok(await home.getByRole("button", { name: "새 에픽" }).isDisabled());
    await shortcut();
    await p.waitForTimeout(300);
    assert.equal(await form.count(), 0);
    await hold({});
    await button("작업 화면으로 →").click();
    await goal.waitFor();
    assert.ok(await sideEpic.isEnabled());
  }
  // From home, with the sidebar's button and with its own.
  await button("홈").click();
  await sideEpic.click();
  await form.waitFor();
  await button("홈").click();
  await home.getByRole("button", { name: "새 에픽" }).click();
  await form.getByLabel("에픽 목표").fill("social login");
  await form.getByRole("radio", { name: /Claude/ }).waitFor();
  // A folder picked by hand, and taken out again.
  await button(/다른 폴더/).click();
  await form.getByLabel("web 역할").waitFor();
  await button("web 폴더 빼기").click();
  await form.getByLabel("web 역할").waitFor({ state: "detached" });
  const review = button("전체 범위 확인");
  assert.ok(await review.isDisabled());
  await button("AI와 구체화").click();
  // The AI's folders come from the registered projects only.
  await form.getByLabel("web 역할").waitFor();
  assert.equal(await form.locator(".epic-folders li").count(), 2);
  assert.ok(read("refine.txt").includes(web));
  assert.equal(
    await form.getByLabel("api 통합 검증 명령").inputValue(),
    "test -f fixed.txt",
  );
  assert.equal(await form.getByLabel("최대 동시 작업 수").inputValue(), "2");
  assert.equal(
    await form.getByLabel("작업에 허용할 마무리 정책").inputValue(),
    "local",
  );
  // The person has the last word.
  await form.getByLabel("api 역할").fill("인증 API");
  await p.screenshot({ path: join(dir, "epic-compose.png") });
  await review.click();
  const scope = p.getByRole("region", { name: "에픽 범위 확인" });
  await scope.getByText("인증 API").waitFor();
  await scope.getByText("Bash(npm i zod)").waitFor();
  await p.screenshot({ path: join(dir, "epic-review.png") });
  // Nothing has run before the approval.
  assert.equal(existsSync(join(out, "orchestrator.txt")), false);
  const trust = scope.getByRole("checkbox", {
    name: "참여 폴더를 한 번에 신뢰",
  });
  assert.equal(await trust.isChecked(), false);
  await button("승인하고 에픽 시작").waitFor();
  await trust.check();
  const projects = () => JSON.parse(readFileSync(config, "utf8")).projects;
  assert.deepEqual(projects(), {});
  await button("폴더 신뢰 및 에픽 시작").click();
  await p.locator("section.epic").waitFor();
  assert.deepEqual(projects(), {
    [api]: { hasTrustDialogAccepted: true },
    [web]: { hasTrustDialogAccepted: true },
  });
  const epic = p.locator("section.epic");
  const task = (id: string, state?: string) =>
    epic.locator(
      `.epic-task[data-task="${id}"]` +
        (state ? `[data-state="${state}"]` : ""),
    );
  // Two independent tasks in two folders at the same time, untouched.
  await p.locator(".lane[data-active]").nth(1).waitFor();
  await task("login-api", "running").waitFor();
  await task("login-page", "running").waitFor();
  await task("docs", "waiting").waitFor();
  while (
    !existsSync(join(out, "args-login-page.txt")) ||
    !existsSync(join(out, "args-login-api.txt"))
  )
    await p.waitForTimeout(50);
  assert.equal(existsSync(join(out, "context-docs.txt")), false);
  assert.match(read("args-login-api.txt"), /"--model","opus"/);
  assert.match(read("args-login-page.txt"), /"--model","sonnet"/);
  const settings = JSON.parse(JSON.parse(read("args-login-api.txt"))[1]);
  assert.deepEqual(settings.permissions.allow, ["Bash(npm i zod)"]);
  assert.ok(settings.permissions.deny.includes("Bash(git push:*)"));
  await task("login-api")
    .getByText(/난이도에 맞춘 선택/)
    .waitFor();
  await task("login-api").getByText(/Opus/i).waitFor();
  await epic.locator("li[data-refused]", { hasText: "/etc" }).waitFor();
  // The orchestrator only reads, in both folders.
  const asked = read("orchestrator-args.txt");
  assert.ok(asked.includes("Read,Glob,Grep") && asked.includes(web));
  assert.doesNotMatch(asked, /Edit|Write|Bash/);
  await p.screenshot({ path: join(dir, "epic.png") });
  // Home and the sidebar tell the epic from its tasks.
  await p.locator(".epics li", { hasText: "social login" }).waitFor();
  assert.equal(await p.locator(".lanes .epic-tag").count(), 2);
  await button("홈").click();
  await p
    .locator('[data-group="epics"] .item', { hasText: "진행 중" })
    .waitFor();
  assert.equal(
    await p.locator('.group[data-group="running"] .epic-tag').count(),
    2,
  );
  assert.equal(await p.locator('.epics [aria-pressed="true"]').count(), 0);
  await p.screenshot({ path: join(dir, "epic-home.png") });
  await p.locator('[data-group="epics"] .item-main').click();
  // A task's terminal, and back.
  await button("login-api 터미널 열기").click();
  await epic.waitFor({ state: "detached" });
  await p.locator(".bar .epic-tag", { hasText: "login-api" }).click();
  await epic.waitFor();
  // Paused, no session is left; resumed, both go on.
  await button("일시정지").click();
  await p.locator('.epic[data-state="paused"]').waitFor();
  await p.locator(".lane[data-active]").first().waitFor({ state: "detached" });
  await button("재개").click();
  await p.locator('.epic[data-state="running"]').waitFor();
  await p.locator(".lane[data-active]").nth(1).waitFor();
  writeFileSync(join(out, "go"), "");
  // From here to the end without the person: a blocked task is told how to go
  // on, the dependent one follows, and a failed check leads to a fix.
  await p.locator('.epic[data-state="done"]').waitFor({ timeout: 40000 });
  for (const id of ["login-api", "login-page", "docs", "fix"])
    await task(id, "done").waitFor();
  assert.match(read("typed-login-api.txt"), /use sqlite/);
  const order = read("order.txt").trim().split("\n");
  const at = (line: string) => order.lastIndexOf(line);
  assert.ok(at("start docs") > at("done login-api"));
  assert.ok(at("start docs") > at("done login-page"));
  assert.match(read("context-docs.txt"), /login-api[^\n]*result of login-api/);
  // Merged from its own worktree.
  assert.equal(readFileSync(join(web, "docs.txt"), "utf8"), "docs\n");
  assert.match(
    read("orchestrator.txt"),
    /the integration check failed[\s\S]*test -f fixed\.txt/,
  );
  await epic.getByText("통합 검증 실패", { exact: true }).waitFor();
  await epic.getByText("통합 검증 통과", { exact: true }).waitFor();
  await p.locator(".lane[data-active]").first().waitFor({ state: "detached" });
  await p.screenshot({ path: join(dir, "epic-done.png") });
  await button("홈").click();
  await p.locator('[data-group="epics"] .item', { hasText: "완료" }).waitFor();
  assert.equal(
    await p.locator('.group[data-group="done"] .epic-tag').count(),
    4,
  );
  assert.deepEqual(errors, []);
  await offScreen(app);
  console.log("PASS epic", dir);
} catch (e) {
  if (p) {
    await p.screenshot({ path: join(dir, "epic-failed.png") }).catch(() => {});
    console.log((await p.locator("body").innerText()).slice(0, 2500), dir);
  }
  throw e;
} finally {
  await app.close();
}
