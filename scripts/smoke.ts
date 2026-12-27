import type { Page } from "playwright";
import {
  mkdtempSync,
  writeFileSync,
  renameSync,
  symlinkSync,
  readFileSync,
  mkdirSync,
  existsSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { launch, offScreen } from "./launch";
import { real, standIns, URL as GITHUB } from "./remote";
const dir = mkdtempSync(join(tmpdir(), "molt-smoke-"));
writeFileSync(
  join(dir, "claude"),
  `#!/usr/bin/env node
const {execSync}=require('node:child_process')
if(process.argv.includes('--json-schema')){
 let input='';process.stdin.setEncoding('utf8').on('data',s=>input+=s).on('end',()=>{
  if(input.startsWith('Pick the project folder')){
   require('node:fs').writeFileSync(${JSON.stringify(join(dir, "match.txt"))},input)
   const hit=input.match(/"id": "([^"]+)",\\s+"name": "finder project"/)
   console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,structured_output:hit?{project:hit[1],name:'finder project',reason:'same place'}:{project:'',name:'smoke new',reason:'no fit'}}))
   return
  }
  require('node:fs').writeFileSync('refine.txt',input)
  const turns=(input.match(/^\\[Person\\]/gm)||[]).length
  console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,structured_output:{reply:'question '+turns+'?\\n\\n1. **pick** \\x60npm test\\x60\\n2. or not',goal:turns>1?'smoke goal parallel refined':'draft goal',criteria:['refined criterion'],checks:turns>1?['test -d .']:[],allow:turns>1?['Bash(npm i -D smoke-pkg)']:[],ready:turns>1}}))
 })
 return
}
const {hooks}=JSON.parse(process.argv[3])
function run(name,data){
 const command=hooks[name][0].hooks[0].command
 return JSON.parse(execSync(command,{input:JSON.stringify({hook_event_name:name,...data})}))
}
// A goal with a wrap-up policy runs in its own worktree: leave the work
// uncommitted first, then commit it after Moltloop's feedback.
if(process.cwd().includes('/.moltloop/worktrees/')){
 const fs=require('node:fs'),out=process.env.MOLT_SMOKE_OUT
 fs.writeFileSync(out+'/settings.txt',process.argv[3])
 fs.writeFileSync(out+'/context.txt',run('SessionStart',{}).hookSpecificOutput.additionalContext)
 run('UserPromptSubmit',{prompt:'finish goal'})
 fs.writeFileSync('feature.txt','done\\n')
 fs.writeFileSync(out+'/first.json',JSON.stringify(run('Stop',{last_assistant_message:'DONE: wrote feature'})))
 execSync('git add feature.txt && git commit -qm feature')
 fs.writeFileSync(out+'/second.json',JSON.stringify(run('Stop',{last_assistant_message:'DONE: committed'})))
 setInterval(()=>{},1000)
 return
}
require('node:fs').writeFileSync('settings.txt',process.argv[3])
const context=run('SessionStart',{}).hookSpecificOutput.additionalContext
if(process.argv.at(-1).startsWith('Resume')&&!context.includes(process.cwd().endsWith('finder project')?'smoke goal finder':'verified smoke goal'))throw Error('missing progress')
require('node:fs').writeFileSync('prompt.txt',process.argv.at(-1))
if(!context.includes('smoke goal'))throw Error('missing context')
require('node:fs').writeFileSync('context.txt',context)
run('UserPromptSubmit',{prompt:'smoke goal'})
if(run('Stop',{last_assistant_message:'partial'}).decision!=='block')throw Error('no continuation')
process.stdin.setRawMode(true)
process.stdout.write('smoke terminal ready\\r\\n')
// A marker file stands for a permission prompt: Claude Code waits for the
// person until it is gone.
let asking=false
setInterval(()=>{
 const on=require('node:fs').existsSync('ask-permission')
 if(on!==asking){asking=on;run(on?'PermissionRequest':'PostToolUse',{tool_name:'Bash'})}
},150)
let typed=''
process.stdin.on('data',chunk=>{
 typed+=chunk
 require('node:fs').writeFileSync('typed.txt',typed)
 if(chunk.includes(19))run('Stop',{last_assistant_message:'DONE: verified smoke goal'})
})
`,
  { mode: 0o755 },
);
// The home dashboard is shown with these counts, and each count equals the
// number of items listed in its group.
async function home(
  p: Page,
  counts: { running: number; waiting: number; done: number },
) {
  await p.locator(".home .counts").waitFor();
  for (const [group, n] of Object.entries(counts)) {
    await p
      .locator(`.counts b[data-count="${group}"]`, {
        hasText: new RegExp(`^${n}$`),
      })
      .waitFor();
    assert.equal(
      await p.locator(`.group[data-group="${group}"] .item`).count(),
      n,
      group,
    );
  }
}
const item = (p: Page, group: string, goal: string) =>
  p.locator(`.group[data-group="${group}"] .item`, {
    has: p.locator(".item-text > b").getByText(goal, { exact: true }),
  });
// The header switches between home and the work screen.
const toHome = (p: Page) =>
  p.getByRole("button", { name: "홈", exact: true }).click();
const toWork = async (p: Page) => {
  await p.getByRole("button", { name: /작업 화면으로/ }).click();
  await p.locator(".home").waitFor({ state: "detached" });
};
const create = async (p: Page) => {
  await p.getByRole("button", { name: "새 작업", exact: true }).click();
  await p.locator(".home").waitFor({ state: "detached" });
};
const instance = await launch({
  cwd: dir,
  args: [resolve("."), "--user-data-dir=" + join(dir, "data")],
  env: {
    ...process.env,
    // The project registry and new projects stay inside the smoke folder.
    MOLTLOOP_HOME: dir,
    PATH: dir + ":" + process.env.PATH,
  },
});
try {
  const p = await instance.firstWindow();
  p.on("console", (m) => console.log(m.text().slice(0, 200)));
  p.on("pageerror", (e) => console.log(e.message));
  p.setDefaultTimeout(8000);
  // The sidebar repeats each session's status; assert against the shown lane.
  const view = p.locator("main");
  const click = (s: string) =>
    p.getByRole("button", { name: s }).first().click();
  // Quitting with a session running asks first: answer "quit".
  await instance.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 0;
  });
  // The stage indicator marks exactly one current stage, and each stage
  // screen offers exactly one primary action.
  const stage = async (label: string) => {
    await p
      .locator('.steps li[aria-current="step"]', { hasText: label })
      .waitFor();
    assert.equal(await p.locator('.steps li[aria-current="step"]').count(), 1);
    assert.equal(await p.locator("main .primary").count(), 1, label);
  };
  // A running goal shows its own bar instead of the stages.
  const working = async () => {
    await p.locator(".goalbar").waitFor();
    assert.equal(await p.locator("main .primary").count(), 1);
    // The whole terminal is visible: its last row ends inside its box.
    const [screen, rows] = await Promise.all(
      [".screen", ".xterm-rows"].map((x) => p.locator(x).boundingBox()),
    );
    assert.ok(rows!.y + rows!.height <= screen!.y + screen!.height + 1);
  };
  const ended = () => view.locator("article.last").waitFor();
  // The goal box and its start button, and the reply box while refining,
  // stay inside the window however long the terms and conversation get.
  const inView = async () => {
    const height = await p.evaluate(() => window.innerHeight);
    for (const el of [
      p.locator(".composer textarea"),
      p.getByRole("button", { name: /새 목표 시작/ }),
      p.getByPlaceholder(/답변하거나/),
    ]) {
      const box = (await el.boundingBox())!;
      assert.ok(
        box.y >= 0 && box.y + box.height <= height,
        String(el) + " " + JSON.stringify(box),
      );
    }
  };
  // The home dashboard opens first. Its counts match its lists.
  await home(p, { running: 0, waiting: 0, done: 0 });
  await p
    .locator(".home .empty", { hasText: "아직 작업이 없습니다" })
    .waitFor();
  assert.equal(await p.locator(".steps").count(), 0);
  await create(p);
  {
    const shot = join(dir, "shot one.png"),
      spec = join(dir, "spec.md");
    writeFileSync(shot, "png");
    writeFileSync(spec, "# spec");
    await instance.evaluate(
      ({ dialog }, list) => {
        dialog.showOpenDialogSync = (() => list) as any;
      },
      [shot, spec],
    );
    await stage("목표");
    // Shift+Enter breaks the line; it does not send.
    await p.locator(".composer textarea").fill("smoke");
    await p.locator(".composer textarea").press("Shift+Enter");
    assert.equal(await p.locator(".composer textarea").inputValue(), "smoke\n");
    await p.locator(".composer textarea").fill("smoke goal");
    // A goal cannot start before its completion condition is set.
    assert.ok(
      await p.getByRole("button", { name: /새 목표 시작/ }).isDisabled(),
    );
    const terms = p.locator(".contract textarea");
    await terms.nth(0).fill("smoke criterion");
    await terms.nth(1).fill("test -f context.txt");
    await stage("조건 합의");
    // Home and back keeps the goal being written; home lists it as a draft.
    await toHome(p);
    await home(p, { running: 0, waiting: 1, done: 0 });
    await item(p, "waiting", "smoke goal")
      .getByText("초안 · 시작 전")
      .waitFor();
    await toWork(p);
    await stage("조건 합의");
    assert.equal(
      await p.locator(".composer textarea").inputValue(),
      "smoke goal",
    );
    assert.equal(await terms.nth(0).inputValue(), "smoke criterion");
    // Keyboard focus is visible on buttons and inputs.
    await p.getByRole("button", { name: "파일 첨부" }).focus();
    await p.keyboard.press("Shift+Tab");
    await p.keyboard.press("Tab");
    for (const el of [
      p.getByRole("button", { name: "파일 첨부" }),
      terms.nth(0),
    ]) {
      await el.focus();
      const ring = await el.evaluate((e) => {
        const c = getComputedStyle(e);
        return c.outlineStyle !== "none" && c.outlineWidth !== "0px";
      });
      assert.ok(ring, "no focus ring on " + el);
    }
    await click("파일 첨부");
    await p.locator(".chips li").nth(1).waitFor();
    // Paste a clipboard image that has no file path.
    await p.locator(".composer textarea").evaluate((el) => {
      const data = new DataTransfer();
      data.items.add(
        new File([new Uint8Array([137, 80, 78, 71])], "image.png", {
          type: "image/png",
        }),
      );
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await p.locator(".chips li").nth(2).waitFor();
    await p.screenshot({ path: join(dir, "attach.png") });
    await p.getByRole("button", { name: "spec.md 첨부 삭제" }).click();
    assert.equal(await p.locator(".chips li").count(), 2);
    // Drop real files (path-backed File objects, as Finder provides).
    const dropped = join(dir, "dropped.txt");
    writeFileSync(dropped, "drop");
    const picker = await p.evaluateHandle(() => {
      const el = document.createElement("input");
      el.type = "file";
      el.multiple = true;
      document.body.append(el);
      return el;
    });
    await picker.asElement()!.setInputFiles([dropped, shot]);
    await p.locator(".composer").evaluate((zone, el) => {
      const data = new DataTransfer();
      for (const f of Array.from((el as HTMLInputElement).files!))
        data.items.add(f);
      for (const type of ["dragover", "drop"])
        zone.dispatchEvent(
          new DragEvent(type, {
            dataTransfer: data,
            bubbles: true,
            cancelable: true,
          }),
        );
      (el as HTMLInputElement).remove();
    }, picker);
    await p.locator(".chips li", { hasText: "dropped.txt" }).waitFor();
    assert.equal(await p.locator(".chips li").count(), 3);
    await p.getByRole("button", { name: "dropped.txt 첨부 삭제" }).click();
    await p.screenshot({ path: join(dir, "home.png") });
    // Enter in the goal box starts the goal once its terms are agreed.
    await p.locator(".composer textarea").press("Enter");
    await view.getByText(/후속 지시/).waitFor();
    await working();
    await view.getByText("완료 조건 1 · 검증 명령 1").waitFor();
    // The agreed terms open over the terminal and close on a click outside.
    await p.locator(".terms summary").click();
    await p.locator(".terms li", { hasText: "smoke criterion" }).waitFor();
    await p.locator(".screen").click({ position: { x: 20, y: 200 } });
    await p.locator(".terms[open]").waitFor({ state: "detached" });
    const context = readFileSync(join(dir, "context.txt"), "utf8");
    assert.ok(context.includes("- smoke criterion"), context);
    assert.ok(context.includes("- test -f context.txt"), context);
    assert.ok(context.includes(JSON.stringify(shot).slice(1, -1)), context);
    assert.match(context, /paste-[0-9a-f]{16}\.png/);
    assert.ok(!context.includes("spec.md"));
    // Parallel lane: a second goal runs its own session while the first
    // keeps running in the background. It starts like a new goal, in the
    // same folder and without a folder dialog: write and refine it first,
    // then move it to another folder before starting.
    const second = join(dir, "second");
    mkdirSync(second);
    await click("새 병렬 작업");
    await p.locator(".lane[data-current]", { hasText: / 2/ }).waitFor();
    assert.equal(await p.locator(".lane").count(), 2);
    // Refine the goal with Claude before starting it.
    const box = p.locator(".composer textarea");
    assert.equal(await box.inputValue(), "");
    await box.fill("rough idea");
    await stage("목표");
    await click("AI와 구체화");
    await p.getByText("question 1?").waitFor();
    await stage("구체화");
    assert.equal(await box.inputValue(), "draft goal");
    // Claude's reply shows as structure, not raw Markdown.
    const reply = p.locator('.refine li[data-role="ai"] .md').first();
    await reply.locator("ol > li").nth(1).waitFor();
    assert.equal(await reply.locator("strong").first().innerText(), "pick");
    assert.equal(await reply.locator("code").first().innerText(), "npm test");
    assert.ok(!(await reply.innerText()).includes("**"));
    // A goal written as numbered steps is drawn as a flow.
    await box.fill(
      "앱을 다시 빌드한다. 1) pull 한다. 2) 빌드한다. 실패하면 멈춘다. 3) 복사한다.",
    );
    await p.locator(".flow ol > li").nth(2).waitFor();
    assert.equal(await p.locator(".flow li[data-guard]").count(), 1);
    await p.screenshot({ path: join(dir, "flow.png") });
    await box.fill("draft goal");
    await p.locator(".flow").waitFor({ state: "detached" });
    assert.match(
      readFileSync(join(dir, "refine.txt"), "utf8"),
      /\[Person\] rough idea$/,
    );
    await box.fill("draft goal edited");
    await p.getByPlaceholder(/답변하거나/).fill("yes");
    await p.getByPlaceholder(/답변하거나/).press("Enter");
    await p.getByText(/목표와 조건이 준비됐습니다/).waitFor();
    assert.equal(
      await p.locator(".contract textarea").nth(1).inputValue(),
      "test -d .",
    );
    // Claude's suggested pre-approved commands fill the third field.
    assert.equal(
      await p.locator(".contract textarea").nth(2).inputValue(),
      "Bash(npm i -D smoke-pkg)",
    );
    const sent = readFileSync(join(dir, "refine.txt"), "utf8");
    assert.match(sent, /may have edited it\):\ndraft goal edited/);
    assert.match(
      sent,
      /\[You\] question 1\?\n\n1\. \*\*pick\*\* `npm test`\n2\. or not\n\[Person\] yes$/,
    );
    assert.equal(await box.inputValue(), "smoke goal parallel refined");
    await stage("조건 합의");
    await p.screenshot({ path: join(dir, "refine.png") });
    // A long conversation and a long condition list scroll in place.
    for (const n of [3, 4]) {
      await p.getByPlaceholder(/답변하거나/).fill("long answer ".repeat(120));
      await p.getByPlaceholder(/답변하거나/).press("Enter");
      await p.getByText(`question ${n}?`).waitFor();
    }
    await p
      .locator(".contract textarea")
      .nth(0)
      .fill(Array.from({ length: 40 }, (_, i) => "criterion " + i).join("\n"));
    await inView();
    await p.setViewportSize({ width: 840, height: 670 });
    await inView();
    await p.screenshot({ path: join(dir, "long.png") });
    await p.locator(".contract textarea").nth(0).fill("refined criterion");
    // The folder is settled last: the refined goal moves along with it.
    await instance.evaluate(({ dialog }, path) => {
      dialog.showOpenDialogSync = (() => [path]) as any;
    }, second);
    await click("바꾸기");
    await click("다른 폴더…");
    await p.locator(".lane[data-current]", { hasText: "second" }).waitFor();
    assert.equal(await p.locator(".lane").count(), 2);
    assert.equal(await box.inputValue(), "smoke goal parallel refined");
    assert.equal(
      await p.locator(".contract textarea").nth(0).inputValue(),
      "refined criterion",
    );
    await stage("조건 합의");
    await click("새 목표 시작");
    await p.locator(".refine").waitFor({ state: "detached" });
    await view.getByText(/후속 지시/).waitFor();
    assert.equal(await p.locator(".lane[data-active]").count(), 2);
    assert.match(
      readFileSync(join(second, "context.txt"), "utf8"),
      /smoke goal parallel refined/,
    );
    // The agreed rules reach Claude Code as allow rules and in its context.
    assert.deepEqual(
      JSON.parse(readFileSync(join(second, "settings.txt"), "utf8"))
        .permissions,
      { allow: ["Bash(npm i -D smoke-pkg)"] },
    );
    assert.match(
      readFileSync(join(second, "context.txt"), "utf8"),
      /Pre-approved[^\n]*\n- Bash\(npm i -D smoke-pkg\)/,
    );
    await p.screenshot({ path: join(dir, "parallel.png") });
    // Both sessions are 진행 중 on home; the one waiting for permission is
    // marked and listed first. Going home and back keeps both sessions and
    // the terminal output.
    const rows = p.locator(".work .xterm-rows");
    await rows.getByText(/smoke.terminal.ready/).waitFor();
    writeFileSync(join(second, "ask-permission"), "");
    await view.locator(".goalbar").getByText("권한 확인 필요").waitFor();
    await toHome(p);
    await home(p, { running: 2, waiting: 0, done: 0 });
    const first = p.locator('.group[data-group="running"] .item').first();
    await first.getByText("확인 필요", { exact: true }).waitFor();
    await first.getByText("권한 확인 필요").waitFor();
    await first
      .getByText("smoke goal parallel refined", { exact: true })
      .waitFor();
    await first.locator(".item-project", { hasText: "second" }).waitFor();
    const other = item(p, "running", "smoke goal");
    await other.locator(".item-project", { hasText: "molt-smoke" }).waitFor();
    assert.equal(
      await other.getByText("확인 필요", { exact: true }).count(),
      0,
    );
    for (const it of [first, other])
      assert.match(await it.locator("time").innerText(), /오늘 /);
    assert.equal(await p.locator(".work").isVisible(), false);
    await p.screenshot({ path: join(dir, "dashboard.png") });
    await toWork(p);
    await rows.getByText(/smoke.terminal.ready/).waitFor();
    assert.equal(await p.locator(".lane[data-active]").count(), 2);
    rmSync(join(second, "ask-permission"));
    await view
      .locator(".goalbar")
      .getByText(/· Bash$/)
      .waitFor();
    await p
      .locator(".lane button[aria-pressed]", { hasText: "molt-smoke" })
      .click();
    await p.locator(".lane[data-current]", { hasText: "molt-smoke" }).waitFor();
    await view.getByText(/후속 지시/).waitFor();
    await instance.evaluate(
      ({ dialog }, list) => {
        dialog.showOpenDialogSync = (() => list) as any;
      },
      [shot, spec],
    );
    await p.getByPlaceholder(/추가 지시/).fill("check");
    await p.getByRole("button", { name: "파일 첨부" }).click();
    await p.locator(".chips li").nth(1).waitFor();
    await click("즉시 전송");
    await view
      .getByText(/완료 · 검증 명령 통과 · 추천 프롬프트 대기/)
      .waitFor();
    // After a verified turn Moltloop places and submits Claude's suggestion.
    await p.waitForFunction(
      () =>
        document.body.innerText.includes(
          "완료 · 검증 명령 통과 · 추천 없음 · 입력 대기",
        ),
      undefined,
      { timeout: 30000 },
    );
    const typed = readFileSync(join(dir, "typed.txt"), "utf8");
    assert.ok(typed.includes("\x1b[C\r"), JSON.stringify(typed.slice(-40)));
    await click("추천 자동 입력 켬");
    await p.getByRole("button", { name: "추천 자동 입력 끔" }).waitFor();
    assert.ok(typed.includes("check (Attached files"), typed);
    assert.ok(typed.includes(JSON.stringify([shot, spec])), typed);
    assert.equal(await p.locator(".chips li").count(), 0);
    assert.ok(!existsSync(join(second, "typed.txt")));
    assert.equal(await p.locator(".lane[data-active]").count(), 2);
    // Stop and close the parallel lane before the relaunch.
    await p
      .locator(".lane button[aria-pressed]", { hasText: "second" })
      .click();
    await p.locator(".lane[data-current]", { hasText: "second" }).waitFor();
    await p.getByRole("button", { name: "종료", exact: true }).click();
    await ended();
    await click("second 작업 창 닫기");
    await p
      .locator(".lane", { hasText: "second" })
      .waitFor({ state: "detached" });
    assert.equal(await p.locator(".lane").count(), 1);
    await p.getByRole("button", { name: "종료", exact: true }).click();
    await ended();
    await click("기억 보기");
    await p
      .locator(".timeline li", { hasText: "verified smoke goal" })
      .first()
      .waitFor();
    // Stored formats are put into words.
    await p.getByText("완료 조건 1 · 검증 명령 1", { exact: true }).waitFor();
    // Esc closes the drawer.
    await p.keyboard.press("Escape");
    await p.locator(".drawer").waitFor({ state: "detached" });
    await p.reload();
    await click("이어서 실행");
    await view.getByText(/후속 지시/).waitFor();
    await p.getByRole("button", { name: "종료", exact: true }).click();
    await ended();
    // A second parallel goal in the same folder (slot 2), stopped unfinished:
    // it must still be listed after a full restart.
    await click("새 병렬 작업");
    await p.locator(".lane[data-current]", { hasText: / 2/ }).waitFor();
    await p.locator(".composer textarea").fill("verified smoke goal slot 2");
    await p.locator(".contract textarea").nth(0).fill("slot criterion");
    await click("새 목표 시작");
    await view.getByText(/후속 지시/).waitFor();
    await p.getByRole("button", { name: "종료", exact: true }).click();
    await ended();
  }
  await offScreen(instance);
  console.log("PASS", dir);
} catch (e) {
  console.log(
    (await (await instance.firstWindow()).locator("body").innerText()).slice(
      0,
      700,
    ),
  );
  throw e;
} finally {
  await instance.close();
}
{
  // Fully quit and relaunched: lanes are not restored, but home still lists
  // the stopped work of every folder, including the second parallel goal in
  // the same folder, and opens it in its own folder and slot.
  const again = await launch({
    cwd: dir,
    args: [resolve("."), "--user-data-dir=" + join(dir, "data")],
    env: {
      ...process.env,
      MOLTLOOP_HOME: dir,
      PATH: dir + ":" + process.env.PATH,
    },
  });
  try {
    const p = await again.firstWindow();
    p.setDefaultTimeout(8000);
    await again.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 0;
    });
    const view = p.locator("main");
    await home(p, { running: 0, waiting: 3, done: 0 });
    const slot = item(p, "waiting", "verified smoke goal slot 2");
    await slot
      .locator(".item-project", { hasText: /molt-smoke-\w+ 2/ })
      .waitFor();
    await slot.getByText("멈춤 · 이어서 실행 가능").waitFor();
    await item(p, "waiting", "smoke goal").waitFor();
    await item(p, "waiting", "smoke goal parallel refined")
      .locator(".item-project", { hasText: "second" })
      .waitFor();
    // Resume from home: the right folder and slot, then the work screen.
    await slot
      .getByRole("button", { name: "이어서 실행", exact: true })
      .click();
    await p.locator(".home").waitFor({ state: "detached" });
    await p.locator(".lane[data-current]", { hasText: / 2/ }).waitFor();
    await view.getByText(/후속 지시/).waitFor();
    assert.match(
      readFileSync(join(dir, "prompt.txt"), "utf8"),
      /^Resume the current goal/,
    );
    assert.match(
      readFileSync(join(dir, "context.txt"), "utf8"),
      /Current goal:\nverified smoke goal slot 2/,
    );
    await toHome(p);
    await home(p, { running: 1, waiting: 2, done: 0 });
    await toWork(p);
    await p.getByRole("button", { name: "종료", exact: true }).click();
    await view.locator("article.last").waitFor();
    // New work from home opens an empty composer beside the used lane; the
    // draft written there is listed, and deleted only after confirming.
    await toHome(p);
    await home(p, { running: 0, waiting: 3, done: 0 });
    await create(p);
    assert.equal(await p.locator(".lane").count(), 2);
    await p.locator(".lane[data-current]", { hasText: "molt-smoke" }).waitFor();
    await p.locator(".composer textarea").fill("draft to delete");
    await toHome(p);
    await home(p, { running: 0, waiting: 4, done: 0 });
    const doomed = item(p, "waiting", "draft to delete");
    const remove = doomed.getByRole("button", {
      name: "draft to delete 초안 삭제",
    });
    await remove.click();
    await doomed.getByText("이 초안을 삭제할까요?").waitFor();
    await doomed.getByRole("button", { name: "취소" }).click();
    await home(p, { running: 0, waiting: 4, done: 0 });
    await remove.click();
    await doomed.getByRole("button", { name: "삭제", exact: true }).click();
    await home(p, { running: 0, waiting: 3, done: 0 });
    assert.equal(await item(p, "waiting", "draft to delete").count(), 0);
    await toWork(p);
    assert.equal(await p.locator(".composer textarea").inputValue(), "");
  } finally {
    await again.close();
  }
  console.log("PASS restart home");
}
{
  // A launch from Finder starts in "/": the project folder is chosen before
  // a goal can be written, and the next launch reopens it.
  const project = join(dir, "finder project");
  mkdirSync(project);
  const stage = async (p: Page, label: string) => {
    await p
      .locator('.steps li[aria-current="step"]', { hasText: label })
      .waitFor();
    assert.equal(await p.locator("main .primary").count(), 1);
  };
  // Finder also gives only launchd's PATH; the login shell's startup files add
  // the folder with the stand-in claude.
  const shell = join(dir, "login-shell");
  writeFileSync(
    shell,
    `#!/bin/sh
export PATH="${dir}:${process.env.PATH}"
for c; do :; done
exec /bin/sh -c "$c"
`,
    { mode: 0o755 },
  );
  for (const first of [true, false]) {
    const finder = await launch({
      cwd: "/",
      args: [resolve("."), "--user-data-dir=" + join(dir, "finder-data")],
      env: {
        ...process.env,
        MOLTLOOP_HOME: dir,
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        SHELL: shell,
      },
    });
    try {
      const p = await finder.firstWindow();
      p.setDefaultTimeout(8000);
      if (first) {
        // Home first, empty for this data folder; new work picks a project.
        await home(p, { running: 0, waiting: 0, done: 0 });
        await create(p);
        await stage(p, "프로젝트");
        assert.equal(await p.locator(".composer").count(), 0);
        // Claude suggests a project from the goal; nothing is created or
        // chosen until the person confirms.
        const created = join(dir, "moltloop-projects", "smoke-new");
        await p.getByLabel("어떤 작업인가요?").fill("rough idea");
        await p.getByRole("button", { name: /Claude 추천/ }).click();
        await p.getByText(/no fit/).waitFor();
        await stage(p, "프로젝트");
        assert.equal(
          await p.getByLabel("새 프로젝트 이름").inputValue(),
          "smoke new",
        );
        assert.match(
          readFileSync(join(dir, "match.txt"), "utf8"),
          /rough idea$/,
        );
        assert.ok(!existsSync(join(dir, "moltloop-projects")));
        await p.screenshot({ path: join(dir, "project.png") });
        await p.getByRole("button", { name: "취소", exact: true }).click();
        assert.ok(!existsSync(join(dir, "moltloop-projects")));
        await stage(p, "프로젝트");
        // Confirmed: a new git project is made, chosen, and gets the goal.
        await p.getByRole("button", { name: /Claude 추천/ }).click();
        await p.getByRole("button", { name: "만들기", exact: true }).click();
        await stage(p, "목표");
        await p.locator(".project", { hasText: "smoke-new" }).waitFor();
        assert.ok(existsSync(join(created, ".git")));
        assert.equal(
          await p.locator(".composer textarea").inputValue(),
          "rough idea",
        );
        const registry = JSON.parse(
          readFileSync(join(dir, ".moltloop/projects.json"), "utf8"),
        );
        assert.ok(
          registry.some(
            (x: { root: string; goals: string[] }) =>
              x.root === realpathSync(created) && x.goals[0] === "rough idea",
          ),
          JSON.stringify(registry),
        );
        await p.locator(".composer textarea").fill("");
        await finder.evaluate(({ dialog }, path) => {
          dialog.showOpenDialogSync = (() => [path]) as any;
        }, project);
        await p.getByRole("button", { name: "바꾸기" }).click();
        await p.getByRole("button", { name: "다른 폴더…" }).click();
      }
      if (!first) {
        // Relaunched: the stopped goal is listed on home and opens in its
        // own folder.
        await home(p, { running: 0, waiting: 1, done: 0 });
        const stopped = item(p, "waiting", "smoke goal finder");
        await stopped
          .locator(".item-project", { hasText: "finder project" })
          .waitFor();
        await stopped.locator(".item-main").click();
        await p.locator(".home").waitFor({ state: "detached" });
      }
      await stage(p, "목표");
      await p.locator(".project", { hasText: "finder project" }).waitFor();
      if (!first) {
        // A known project fits: Claude names it, and confirming keeps it
        // chosen and fills the composer.
        await p.getByRole("button", { name: "바꾸기" }).click();
        await p.getByLabel("어떤 작업인가요?").fill("finder follow-up");
        await p.getByRole("button", { name: /Claude 추천/ }).click();
        await p.getByText(/same place/).waitFor();
        await stage(p, "목표");
        await p.getByRole("button", { name: "이 프로젝트로" }).click();
        await p
          .locator(".composer textarea", { hasText: "finder follow-up" })
          .waitFor();
        assert.match(
          await p.locator(".composer textarea").inputValue(),
          /finder follow-up/,
        );
        await p.locator(".project", { hasText: "finder project" }).waitFor();
        // Relaunched, switched to another project and back: the goal saved
        // by the previous launch resumes in its own folder.
        const recent = p.getByLabel("최근 프로젝트");
        await p.getByRole("button", { name: "바꾸기" }).click();
        await recent.getByRole("button", { name: "smoke-new" }).click();
        await p.locator(".project .name", { hasText: "smoke-new" }).waitFor();
        assert.equal(
          await p.getByRole("button", { name: /이어서 실행/ }).count(),
          0,
        );
        await p.getByRole("button", { name: "바꾸기" }).click();
        await recent.getByRole("button", { name: "finder project" }).click();
        await p
          .locator("main article", { hasText: "smoke goal finder" })
          .waitFor();
        writeFileSync(join(project, "context.txt"), "");
        await p.getByRole("button", { name: /이어서 실행/ }).click();
        await p
          .locator("main")
          .getByText(/후속 지시/)
          .waitFor();
        assert.match(
          readFileSync(join(project, "prompt.txt"), "utf8"),
          /^Resume the current goal/,
        );
        assert.match(
          readFileSync(join(project, "context.txt"), "utf8"),
          /Current goal:\nsmoke goal finder/,
        );
        await p.screenshot({ path: join(dir, "resume.png") });
        await p.getByRole("button", { name: "종료", exact: true }).click();
        await p.locator("article.last").waitFor();
      }
      await p.locator(".composer textarea").waitFor();
      if (first) {
        // The goal runs in the chosen folder and Claude Code's hooks reach
        // the app, though it was started in "/" with no scripts folder.
        await p.locator(".composer textarea").fill("smoke goal finder");
        await p.locator(".contract textarea").nth(0).fill("finder criterion");
        await p.getByRole("button", { name: /새 목표 시작/ }).click();
        await p
          .locator("main")
          .getByText(/후속 지시/)
          .waitFor();
        assert.match(
          readFileSync(join(project, "context.txt"), "utf8"),
          /smoke goal finder/,
        );
        await p.getByRole("button", { name: "종료", exact: true }).click();
        await p.locator("article.last").waitFor();
      }
    } finally {
      await finder.close();
    }
  }
  console.log("PASS finder launch");
}
{
  // A goal with a wrap-up policy works on its own branch in a worktree and
  // is finished only once its commit is merged and the worktree is removed.
  const project = join(dir, "git project"),
    out = join(dir, "finish-out");
  mkdirSync(project);
  mkdirSync(out);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: project, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "smoke@example.com");
  git("config", "user.name", "smoke");
  writeFileSync(join(project, "readme.txt"), "hi\n");
  git("add", ".");
  git("commit", "-qm", "init");
  const app = await launch({
    cwd: project,
    args: [resolve("."), "--user-data-dir=" + join(dir, "git-data")],
    env: {
      ...process.env,
      MOLTLOOP_HOME: dir,
      PATH: dir + ":" + process.env.PATH,
      MOLT_SMOKE_OUT: out,
    },
  });
  try {
    const p = await app.firstWindow();
    p.setDefaultTimeout(15000);
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 0;
    });
    await home(p, { running: 0, waiting: 0, done: 0 });
    await create(p);
    const start = p.getByRole("button", { name: /새 목표 시작/ });
    await p.locator(".composer textarea").fill("finish goal");
    await p.locator(".contract textarea").nth(0).fill("feature committed");
    const policy = p.getByLabel("마무리 정책");
    assert.equal(await policy.inputValue(), "off");
    // Policies that push or merge need explicit consent for that policy.
    await policy.selectOption("merge");
    await p.getByText(/검증 → 푸시 → PR → 필수 CI 통과 → 머지/).waitFor();
    assert.ok(await start.isDisabled());
    const consent = p.getByLabel(/자동 실행 승인/);
    await consent.check();
    assert.ok(await start.isDisabled());
    await p.locator(".contract textarea").nth(1).fill("true");
    assert.ok(!(await consent.isChecked()));
    await consent.check();
    assert.ok(await start.isEnabled());
    await p.screenshot({ path: join(dir, "finish.png") });
    await policy.selectOption("release");
    assert.ok(await start.isDisabled(), "consent is per policy");
    await p.getByPlaceholder("v1.2.3").fill("v1.0.0");
    await consent.check();
    assert.ok(await start.isEnabled());
    await p.getByPlaceholder("v1.2.3").fill("v1.0.1");
    assert.ok(await start.isDisabled());
    await policy.selectOption("local");
    assert.equal(await consent.count(), 0);
    assert.ok(await start.isEnabled());
    await start.click();
    await p
      .locator("main article", { hasText: "완료 · 로컬 병합 · 정리 완료" })
      .waitFor();
    const first = JSON.parse(readFileSync(join(out, "first.json"), "utf8"));
    assert.equal(first.decision, "block");
    assert.match(first.reason, /Uncommitted[\s\S]*feature\.txt/);
    assert.deepEqual(
      JSON.parse(readFileSync(join(out, "second.json"), "utf8")),
      {},
    );
    assert.match(
      readFileSync(join(out, "context.txt"), "utf8"),
      /Wrap-up policy approved by the person: 로컬 병합[\s\S]*molt\/1-finish-goal/,
    );
    assert.ok(
      JSON.parse(
        readFileSync(join(out, "settings.txt"), "utf8"),
      ).permissions.allow.includes("Bash(git commit:*)"),
    );
    // The commit reached main; no worktree, branch or stray change is left.
    assert.equal(readFileSync(join(project, "feature.txt"), "utf8"), "done\n");
    assert.equal(git("status", "--porcelain"), "");
    assert.equal(git("branch", "--list", "molt/*"), "");
    assert.doesNotMatch(git("worktree", "list"), /\.moltloop/);
    // The next goal offers the project's last policy, without consent.
    assert.equal(await policy.inputValue(), "local");
    // A finished goal is 완료 on home; opening it shows its record without
    // starting a session.
    await toHome(p);
    await home(p, { running: 0, waiting: 0, done: 1 });
    const done = item(p, "done", "finish goal");
    await done.getByText(/완료 · 로컬 병합 · 정리 완료/).waitFor();
    await done.locator(".item-main").click();
    const record = p.getByRole("dialog", { name: "작업 기록" });
    await record.getByText(/세션을 다시 시작하지 않습니다/).waitFor();
    await record
      .locator(".record li", { hasText: "finished" })
      .first()
      .waitFor();
    await record
      .locator(".record li", { hasText: "verification" })
      .first()
      .waitFor();
    await p.screenshot({ path: join(dir, "record.png") });
    await p.keyboard.press("Escape");
    await record.waitFor({ state: "detached" });
    await home(p, { running: 0, waiting: 0, done: 1 });
    assert.equal(await p.locator(".lane[data-active]").count(), 0);
    await done.locator(".item-main").click();
    await record.getByRole("button", { name: /폴더 열기/ }).click();
    await p.locator(".home").waitFor({ state: "detached" });
    await p
      .locator("main article.last", { hasText: "완료 · 로컬 병합 · 정리 완료" })
      .waitFor();
    assert.equal(await p.locator(".lane[data-active]").count(), 0);
    assert.equal(await p.locator(".work").count(), 0);
    // A later goal in the same folder leaves the earlier one in 완료.
    await p.locator(".composer textarea").fill("smoke goal two");
    await p.locator(".contract textarea").nth(0).fill("second criterion");
    await policy.selectOption("off");
    await start.click();
    await p
      .locator("main")
      .getByText(/후속 지시/)
      .waitFor();
    await p.getByRole("button", { name: "종료", exact: true }).click();
    await p.locator("main article.last").waitFor();
    await toHome(p);
    await home(p, { running: 0, waiting: 1, done: 1 });
    await item(p, "waiting", "smoke goal two").waitFor();
    await item(p, "done", "finish goal").waitFor();
    await p.screenshot({ path: join(dir, "history.png") });
  } finally {
    await app.close();
  }
  console.log("PASS finish policy");
}
{
  // A remote policy: nothing starts without the approval, the app itself pushes
  // and opens the pull request, failing CI stops it before the merge, and the
  // person resumes it from there.
  const state = join(dir, "remote"),
    project = join(state, "project"),
    bin = join(state, "bin"),
    out = join(state, "out");
  for (const path of [state, project, bin, out]) mkdirSync(path);
  standIns(bin);
  const checks = (bucket: string, result: string) => {
    const file = join(state, "gh");
    const old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    const next = { ...old, checks: [{ name: "unit", bucket, state: result }] };
    writeFileSync(file, JSON.stringify(next));
  };
  checks("fail", "FAILURE");
  const writes = () =>
    existsSync(join(state, "log"))
      ? readFileSync(join(state, "log"), "utf8").trim().split("\n")
      : [];
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(real, args, { cwd, encoding: "utf8" }).trim();
  const origin = join(state, "origin");
  git(state, "init", "-q", "--bare", "-b", "main", "origin");
  git(project, "init", "-q", "-b", "main");
  git(project, "config", "user.email", "smoke@example.com");
  git(project, "config", "user.name", "smoke");
  writeFileSync(join(project, "readme.txt"), "hi\n");
  git(project, "add", ".");
  git(project, "commit", "-qm", "init");
  git(project, "push", "-q", origin, "main");
  git(project, "remote", "add", "origin", GITHUB);
  const app = await launch({
    cwd: project,
    args: [resolve("."), "--user-data-dir=" + join(state, "data")],
    env: {
      ...process.env,
      MOLTLOOP_HOME: state,
      PATH: bin + ":" + dir + ":" + process.env.PATH,
      MOLT_SMOKE_OUT: out,
    },
  });
  try {
    const p = await app.firstWindow();
    p.setDefaultTimeout(15000);
    // The next answer to a question, and the question that was asked.
    const answer = (response: number) =>
      app.evaluate(({ dialog }, response) => {
        dialog.showMessageBoxSync = () => 0;
        dialog.showMessageBox = (async (...args: unknown[]) => {
          (globalThis as Record<string, unknown>).asked = args.at(-1);
          return { response, checkboxChecked: false };
        }) as never;
      }, response);
    const asked = () =>
      app.evaluate(() =>
        JSON.stringify((globalThis as Record<string, unknown>).asked),
      );
    await answer(0);
    await create(p);
    const start = p.getByRole("button", { name: /새 목표 시작/ });
    await p.locator(".composer textarea").fill("remote goal");
    await p.locator(".contract textarea").nth(0).fill("feature released");
    await p
      .locator(".contract textarea")
      .nth(1)
      .fill("grep -q done feature.txt");
    await p.getByLabel("마무리 정책").selectOption("release");
    await p.getByPlaceholder("v1.2.3").fill("v1.0.0");
    await p.getByLabel(/자동 실행 승인/).check();
    await start.click();
    await p.getByText(/원격 작업 승인을 취소했습니다/).waitFor();
    for (const part of ["a/b", "main", "v1.0.0", "grep -q done feature.txt"])
      assert.ok((await asked()).includes(part), part);
    assert.equal(git(project, "branch", "--list", "molt/*"), "");
    assert.deepEqual(writes(), []);
    await answer(1);
    await start.click();
    await p
      .getByText(/마무리 중단 · 사용자 확인 필요/)
      .first()
      .waitFor();
    assert.deepEqual(writes(), ["push", "create"]);
    assert.match(git(project, "worktree", "list"), /\.moltloop/);
    await p.screenshot({ path: join(dir, "remote-stopped.png") });
    checks("pass", "SUCCESS");
    await answer(0);
    await p.getByRole("button", { name: /이어서 실행/ }).click();
    await p
      .locator("main article", { hasText: "완료 · 릴리즈 · 정리 완료" })
      .waitFor();
    assert.match(await asked(), /수정 후 재검증/);
    assert.deepEqual(writes(), [
      "push",
      "create",
      "merge",
      "release",
      "delete",
    ]);
    assert.equal(
      git(origin, "rev-parse", "v1.0.0^{commit}"),
      git(origin, "rev-parse", "main"),
    );
    assert.doesNotMatch(git(project, "worktree", "list"), /\.moltloop/);
    await toHome(p);
    await item(p, "done", "remote goal").locator(".item-main").click();
    const record = p.getByRole("dialog", { name: "작업 기록" });
    await record
      .getByText(/마무리 증거 · 검증 커밋 [0-9a-f]{40} · a\/b PR #7 → main/)
      .waitFor();
    assert.equal(await record.getByText(/"version":/).count(), 0);
    await p.screenshot({ path: join(dir, "remote-record.png") });
  } finally {
    await app.close();
  }
  console.log("PASS remote policy");
}
{
  // A goal with Codex from the choice to the merged commit: the suggestion,
  // the refinement and the run all use the stand-in codex, never claude.
  const state = join(dir, "codex"),
    project = join(state, "codex project"),
    bin = join(state, "bin"),
    out = join(state, "out");
  for (const path of [state, project, bin, out]) mkdirSync(path);
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh\ntouch "$MOLT_SMOKE_OUT/claude-called"\nexit 1\n`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, "codex"),
    `#!/usr/bin/env node
const fs=require('node:fs'),{execSync}=require('node:child_process')
const args=process.argv.slice(2),out=process.env.MOLT_SMOKE_OUT
if(args[0]==='exec'){
 if(args[args.indexOf('--sandbox')+1]!=='read-only')process.exit(2)
 const mode=fs.existsSync(out+'/mode')?fs.readFileSync(out+'/mode','utf8'):''
 if(mode==='hang')return setInterval(()=>{},1000)
 if(mode==='fail'){console.log(JSON.stringify({type:'turn.failed',error:{message:'smoke outage'}}));process.exit(1)}
 if(mode==='bad'){for(const e of [{type:'item.completed',item:{type:'agent_message',text:'not json'}},{type:'turn.completed'}])console.log(JSON.stringify(e));return}
 let input='';process.stdin.setEncoding('utf8').on('data',s=>input+=s).on('end',()=>{
  const match=input.startsWith('Pick the project folder')
  fs.writeFileSync(out+(match?'/suggest-args.json':'/refine-args.json'),JSON.stringify(args))
  fs.writeFileSync(out+(match?'/match.txt':'/refine.txt'),input)
  const turns=(input.match(/^\\[Person\\]/gm)||[]).length
  const answer=match
   ?{project:'',name:'codex new',reason:'codex found no fit'}
   :{reply:'codex question '+turns+'?',goal:'codex refined goal',criteria:['codex criterion'],checks:['test -f feature.txt'],allow:[],finish:'local',ready:turns>1}
  for(const e of [{type:'thread.started'},{type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:JSON.stringify(answer)}},{type:'turn.completed',usage:{}}])console.log(JSON.stringify(e))
 })
 return
}
const hooks={}
for(const a of args){const m=a.match(/^hooks\\.(\\w+)=.*?command=("(?:[^"\\\\]|\\\\.)*")/);if(m)hooks[m[1]]=JSON.parse(m[2])}
const run=(name,data)=>JSON.parse(execSync(hooks[name],{input:JSON.stringify({hook_event_name:name,...data})}))
const log=(name,value)=>fs.writeFileSync(out+'/'+name,typeof value==='string'?value:JSON.stringify(value))
log('args.json',args);log('cwd.txt',process.cwd())
log('context.txt',run('SessionStart',{source:'startup'}).hookSpecificOutput.additionalContext)
run('UserPromptSubmit',{prompt:args.at(-1)})
if(process.cwd().includes('/.moltloop/worktrees/')){
 log('partial.json',run('Stop',{last_assistant_message:'partial'}))
 fs.writeFileSync('other.txt','x\\n')
 log('first.json',run('Stop',{last_assistant_message:'DONE: nothing yet'}))
 fs.renameSync('other.txt','feature.txt')
 execSync('git add feature.txt && git commit -qm feature')
 log('second.json',run('Stop',{last_assistant_message:'DONE: committed'}))
 setInterval(()=>{},1000)
 return
}
process.stdin.setRawMode(true)
run('PermissionRequest',{tool_name:'Bash'})
let typed='',asking=true
process.stdin.on('data',chunk=>{
 if(asking){
  // Terminal replies are not the person's answer.
  if(String(chunk)!=='y')return
  asking=false
  run('PostToolUse',{tool_name:'Bash'})
  run('Stop',{last_assistant_message:'BLOCKED: codex needs a login'})
  return
 }
 log('typed.txt',typed+=chunk)
 if(chunk.includes(9)){run('UserPromptSubmit',{prompt:'x'});run('Stop',{last_assistant_message:'DONE: codex verified'})}
})
`,
    { mode: 0o755 },
  );
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: project, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "smoke@example.com");
  git("config", "user.name", "smoke");
  writeFileSync(join(project, "readme.txt"), "hi\n");
  git("add", ".");
  git("commit", "-qm", "init");
  const read = (name: string) => readFileSync(join(out, name), "utf8");
  // Only the stand-ins are found: node beside them, no login shell folders.
  symlinkSync(process.execPath, join(bin, "node"));
  const checkModel = (file: string) => {
    const args: string[] = JSON.parse(read(file));
    assert.equal(args[args.indexOf("--model") + 1], "smoke-codex");
    assert.ok(args.includes('model_reasoning_effort="high"'));
  };
  for (const phase of ["choose", "run", "again"]) {
    const app = await launch({
      cwd: project,
      args: [resolve("."), "--user-data-dir=" + join(state, "data")],
      env: {
        ...process.env,
        MOLTLOOP_HOME: state,
        HOME: state,
        SHELL: "/bin/sh",
        PATH: bin + ":/usr/bin:/bin",
        MOLT_SMOKE_OUT: out,
      },
    });
    try {
      const p = await app.firstWindow();
      p.setDefaultTimeout(15000);
      await app.evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = () => 0;
      });
      const claude = p.getByRole("radio", { name: /Claude Code/ });
      const codex = p.getByRole("radio", { name: /Codex/ });
      const model = p.getByLabel("모델", { exact: true });
      const effort = p.getByLabel("추론 강도", { exact: true });
      const verifyModel = async () => {
        assert.equal(
          await p.getByLabel("모델 ID", { exact: true }).inputValue(),
          "smoke-codex",
        );
        assert.equal(await effort.inputValue(), "high");
      };
      // The person answers the stand-in's approval request in the terminal.
      const approve = async () => {
        await p.locator(".notice", { hasText: "권한 확인 필요" }).waitFor();
        await p.locator(".xterm-helper-textarea").focus();
        await p.keyboard.press("y");
        await p
          .locator(".notice", { hasText: /작업 차단.*codex needs a login/ })
          .waitFor();
      };
      if (phase === "again") {
        // The stopped goal resumes with its own provider, and the project's
        // next goal defaults to it, after a restart too.
        await toWork(p);
        await p.locator("article.last").waitFor();
        assert.ok(await codex.isChecked(), "the project's last provider");
        assert.equal(
          await p.getByLabel("이어서 실행할 도구").inputValue(),
          "codex",
        );
        rmSync(join(out, "args.json"));
        await p.getByRole("button", { name: "이어서 실행" }).click();
        await approve();
        checkModel("args.json");
        assert.match(read("args.json"), /Resume the current goal/);
        assert.match(read("context.txt"), /codex plain goal/);
        assert.ok(!existsSync(join(out, "claude-called")), "claude was called");
        await p.getByRole("button", { name: "종료", exact: true }).click();
        await p.locator("article.last").waitFor();
        continue;
      }
      if (phase === "choose") {
        await create(p);
        // Claude Code is the default; the choice alone is kept.
        assert.ok(await claude.isChecked());
        await model.selectOption("sonnet");
        await effort.selectOption("medium");
        await codex.check();
        assert.equal(await model.inputValue(), "");
        await model.selectOption("*");
        await p.getByLabel("모델 ID", { exact: true }).fill("smoke-codex");
        await effort.selectOption("high");
        await p.getByRole("button", { name: "바꾸기" }).click();
        await p.getByRole("button", { name: "Codex 추천" }).waitFor();
        // Saved after the pause in input.
        await toHome(p);
        continue;
      }
      await toWork(p);
      await p.locator(".composer").waitFor();
      assert.ok(await codex.isChecked(), "the choice survives a relaunch");
      await p.getByRole("button", { name: "바꾸기" }).click();
      await p.getByLabel("어떤 작업인가요?").fill("codex topic");
      await p.getByRole("button", { name: "Codex 추천" }).click();
      await p.getByText(/codex found no fit/).waitFor();
      assert.equal(
        await p.getByLabel("새 프로젝트 이름").inputValue(),
        "codex new",
      );
      checkModel("suggest-args.json");
      assert.match(read("match.txt"), /codex topic$/);
      await p.getByRole("button", { name: "취소", exact: true }).click();
      // Each way a request can end badly, with what is on screen kept.
      const problem = async (text: RegExp) => {
        await p.locator(".notice", { hasText: text }).waitFor();
        await p.getByRole("button", { name: "알림 닫기" }).click();
      };
      const BAD = [
        ["fail", /Codex 실행 실패.*smoke outage/],
        ["bad", /Codex 응답 형식이 올바르지 않습니다/],
      ] as const;
      const mode = (value: string) => writeFileSync(join(out, "mode"), value);
      await p.getByRole("button", { name: "바꾸기" }).click();
      for (const [name, text] of BAD) {
        mode(name);
        await p.getByRole("button", { name: "Codex 추천" }).click();
        await problem(text);
        assert.equal(
          await p.getByLabel("어떤 작업인가요?").inputValue(),
          "codex topic",
        );
      }
      mode("");
      const goal = p.locator(".composer textarea");
      const terms = p.locator(".contract textarea");
      await goal.fill("codex idea");
      await p.getByRole("button", { name: "AI와 구체화" }).click();
      await p.getByText("codex question 1?").waitFor();
      checkModel("refine-args.json");
      await p
        .locator('.refine li[data-role="ai"] small', { hasText: "Codex" })
        .waitFor();
      const filled = async () => {
        assert.equal(await goal.inputValue(), "codex refined goal");
        assert.equal(await terms.nth(0).inputValue(), "codex criterion");
        assert.equal(await terms.nth(1).inputValue(), "test -f feature.txt");
        assert.equal(await p.locator(".refine li").count(), 2);
      };
      await filled();
      // Changing the tool midway keeps the conversation, goal and terms. The
      // rules written for Claude stay, marked as not applied to Codex.
      await claude.check();
      assert.equal(await model.inputValue(), "sonnet");
      assert.equal(await effort.inputValue(), "medium");
      await filled();
      await terms.nth(2).fill("Bash(npm i x)");
      await codex.check();
      await verifyModel();
      await filled();
      await p.getByText(/Codex에는 적용되지 않습니다/).waitFor();
      const reply = p.getByPlaceholder(/답변하거나/);
      await reply.fill("yes");
      for (const [name, text] of [
        ...BAD,
        ["hang", /구체화를 취소했습니다/],
      ] as const) {
        mode(name);
        await reply.press("Enter");
        if (name === "hang")
          await p.locator(".refine .thinking button").click();
        await problem(text);
        await filled();
        assert.equal(await reply.inputValue(), "yes");
      }
      mode("");
      // Without Codex: how to install it, nothing lost, nothing else run.
      const outside = ["/opt/homebrew/bin", "/usr/local/bin"];
      if (outside.some((path) => existsSync(join(path, "codex"))))
        console.log("SKIP missing codex: one is installed for all users");
      else {
        renameSync(join(bin, "codex"), join(bin, "gone"));
        await toHome(p);
        await toWork(p);
        await p
          .locator(".notice", { hasText: /Codex 설치가 필요합니다/ })
          .waitFor();
        await p.getByText("Codex를 먼저 설치하세요").waitFor();
        assert.ok(
          await p.getByRole("button", { name: /새 목표 시작/ }).isDisabled(),
        );
        // The answer waiting in the conversation cannot be sent either.
        assert.ok(
          await p.locator(".refine button", { hasText: "답변" }).isDisabled(),
          "refinement is blocked",
        );
        await filled();
        await p.screenshot({ path: join(dir, "codex-missing.png") });
        renameSync(join(bin, "gone"), join(bin, "codex"));
        await toHome(p);
        await toWork(p);
      }
      await reply.press("Enter");
      await p.getByText(/목표와 조건이 준비됐습니다/).waitFor();
      assert.equal(await terms.nth(2).inputValue(), "Bash(npm i x)");
      await p.screenshot({ path: join(dir, "codex-refine.png") });
      // The goal runs in its worktree and ends merged.
      const start = p.getByRole("button", { name: /새 목표 시작/ });
      await start.click();
      await p
        .locator("main article", { hasText: "완료 · 로컬 병합 · 정리 완료" })
        .waitFor();
      assert.match(read("cwd.txt"), /\.moltloop\/worktrees\/1$/);
      assert.match(
        read("context.txt"),
        /Current goal:\ncodex refined goal\n[\s\S]*- codex criterion\n[\s\S]*Wrap-up policy/,
      );
      checkModel("args.json");
      const args = read("args.json");
      assert.ok(args.includes('"workspace-write"'), args);
      assert.doesNotMatch(args, /dangerously|danger-full-access|npm i x/);
      assert.equal(JSON.parse(read("partial.json")).decision, "block");
      assert.match(
        JSON.parse(read("first.json")).reason,
        /test -f feature\.txt|Uncommitted/,
      );
      assert.deepEqual(JSON.parse(read("second.json")), {});
      assert.equal(git("show", "main:feature.txt"), "x");
      // In the chosen folder, with only the controls Codex has. It is the
      // default now, as what the project used last.
      assert.ok(await codex.isChecked(), "the project's last provider");
      await verifyModel();
      await goal.fill("codex plain goal");
      await terms.nth(0).fill("c");
      await p.getByLabel("마무리 정책").selectOption("off");
      await start.click();
      await approve();
      // Not while it runs: there is nothing to change it with.
      assert.equal(await p.getByRole("radio").count(), 0);
      assert.equal(read("cwd.txt"), realpathSync(project));
      const commands = p.getByRole("group", { name: "Codex 명령" });
      assert.deepEqual(await commands.getByRole("button").allInnerTexts(), [
        "모델 · 추론 강도",
        "MCP",
      ]);
      assert.ok(
        await p.getByRole("button", { name: /추천 자동 입력/ }).isDisabled(),
      );
      await p.screenshot({ path: join(dir, "codex-work.png") });
      await p.getByPlaceholder(/추가 지시/).fill("logged in");
      await p.getByRole("button", { name: /대기열/ }).click();
      await p
        .locator(".goalbar")
        .getByText(/완료 보고 · 미검증/)
        .waitFor();
      assert.doesNotMatch(await p.locator(".goalbar").innerText(), /추천/);
      assert.equal(read("typed.txt"), "logged in\t");
      await p.getByRole("button", { name: "종료", exact: true }).click();
      await p.locator("article.last").waitFor();
      assert.ok(!existsSync(join(out, "claude-called")), "claude was called");
    } catch (e) {
      const p = await app.firstWindow();
      console.log((await p.locator("body").innerText()).slice(0, 1200));
      throw e;
    } finally {
      await app.close();
    }
  }
  console.log("PASS codex");
}
await import("./smoke-epic");
