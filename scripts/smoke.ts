import { _electron as electron, type Page } from "playwright";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  cpSync,
  existsSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const dir = mkdtempSync(join(tmpdir(), "molt-smoke-"));
mkdirSync(join(dir, "src/policy"), { recursive: true });
cpSync("fixtures/initial.txt", join(dir, "src/policy/retry.ts"));
const fixed = readFileSync("fixtures/initial.txt", "utf8").replace(
  "return 'retry'",
  "return history.slice(-3).filter(x => x === last).length === 3 ? 'replan' : 'retry'",
);
// A reply using every supported Markdown element, plus content that must
// stay inert: raw HTML, a remote image and a link.
const MARKDOWN = [
  "## Reply heading",
  "A **bold** word and `inline code` here.",
  "- first\n- second",
  "1. one\n2. two",
  "```ts\nconst block = 1;\n```",
  "> quoted",
  "| Col | Val |\n| --- | --- |\n| a | b |",
  "[docs](https://example.com/docs) ![remote picture](https://example.com/x.png)",
  'inline <img src="x" onerror="window.pwned=1"> html',
  '<img src="x" onerror="window.pwned=1">',
  "<script>window.pwned=1</script>",
  ...Array.from(
    { length: 12 },
    (_, i) => `Paragraph ${i} ` + "text ".repeat(60),
  ),
].join("\n\n");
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
  console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,structured_output:{reply:'question '+turns+'?'+(input.includes('smoke-markdown')?'\\n\\n'+${JSON.stringify(MARKDOWN)}:''),goal:turns>1?'smoke goal parallel refined':'draft goal',criteria:['refined criterion'],checks:turns>1?['test -d .']:[],allow:turns>1?['Bash(npm i -D smoke-pkg)']:[],ready:turns>1}}))
 })
 return
}
if(process.argv.includes('-p')){
 process.stdin.resume()
 console.log(JSON.stringify({type:'result',subtype:'success',result:${JSON.stringify(fixed)}}));process.exit()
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
let typed=''
process.stdin.on('data',chunk=>{
 typed+=chunk
 require('node:fs').writeFileSync('typed.txt',typed)
 if(chunk.includes(19))run('Stop',{last_assistant_message:'DONE: verified smoke goal'})
})
`,
  { mode: 0o755 },
);
const live = process.argv.includes("--live-policy");
const instance = await electron.launch({
  cwd: dir,
  args: [resolve("."), "--user-data-dir=" + join(dir, "data")],
  env: {
    ...process.env,
    // The project registry and new projects stay inside the smoke folder.
    MOLTLOOP_HOME: dir,
    PATH: live ? process.env.PATH! : dir + ":" + process.env.PATH,
  },
});
try {
  const p = await instance.firstWindow();
  p.on("console", (m) => console.log(m.text().slice(0, 200)));
  p.on("pageerror", (e) => console.log(e.message));
  p.setDefaultTimeout(live ? 90000 : 8000);
  // Lane tabs repeat each session's status; assert against the shown lane.
  const view = p.locator("main > :not(.lanes)");
  const click = (s: string) =>
    p.getByRole("button", { name: s }).first().click();
  // The stage indicator marks exactly one current stage, and each stage
  // screen offers exactly one primary action.
  const stage = async (label: string) => {
    await p
      .locator('.steps li[aria-current="step"]', { hasText: label })
      .waitFor();
    assert.equal(await p.locator('.steps li[aria-current="step"]').count(), 1);
    const scope = label === "실행 중" ? ".work" : "main > section";
    assert.equal(await p.locator(scope + " .primary").count(), 1, label);
  };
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
  if (!live) {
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
    await stage("목표 입력");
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
    // Keyboard focus is visible on buttons and inputs.
    await p.getByRole("button", { name: "＋ 첨부" }).focus();
    await p.keyboard.press("Shift+Tab");
    await p.keyboard.press("Tab");
    for (const el of [
      p.getByRole("button", { name: "＋ 첨부" }),
      terms.nth(0),
    ]) {
      await el.focus();
      const ring = await el.evaluate((e) => {
        const c = getComputedStyle(e);
        return c.outlineStyle !== "none" && c.outlineWidth !== "0px";
      });
      assert.ok(ring, "no focus ring on " + el);
    }
    await click("＋ 첨부");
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
    await stage("실행 중");
    await view.getByText("완료 조건 1 · 검증 명령 1").waitFor();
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
    await click("＋ 병렬 작업");
    await p.locator(".lane[data-current]", { hasText: / 2/ }).waitFor();
    assert.equal(await p.locator(".lane").count(), 2);
    // Refine the goal with Claude before starting it.
    const box = p.locator(".composer textarea");
    assert.equal(await box.inputValue(), "");
    await box.fill("rough idea");
    await stage("목표 입력");
    await click("AI와 구체화");
    await p.getByText("question 1?").waitFor();
    await stage("구체화");
    assert.equal(await box.inputValue(), "draft goal");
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
    assert.match(sent, /\[You\] question 1\?\n\[Person\] yes$/);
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
    await p.locator(".composer .where").click();
    await p.locator(".lane[data-current]", { hasText: "second" }).waitFor();
    assert.equal(await p.locator(".lane").count(), 2);
    assert.equal(await box.inputValue(), "smoke goal parallel refined");
    assert.equal(
      await p.locator(".contract textarea").nth(0).inputValue(),
      "refined criterion",
    );
    await stage("조건 합의");
    await click("새 목표");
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
    await p.getByRole("button", { name: "＋", exact: true }).click();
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
    // Stop and close the parallel lane so the policy experiment can run.
    await p
      .locator(".lane button[aria-pressed]", { hasText: "second" })
      .click();
    await p.locator(".lane[data-current]", { hasText: "second" }).waitFor();
    await click("종료");
    await view.getByText(/이전 작업/).waitFor();
    await click("second 작업 창 닫기");
    await p
      .locator(".lane", { hasText: "second" })
      .waitFor({ state: "detached" });
    assert.equal(await p.locator(".lane").count(), 1);
    await click("종료");
    await view.getByText(/이전 작업/).waitFor();
    await click("기억 보기");
    await p
      .locator("pre")
      .getByText(/verified smoke goal/)
      .or(p.locator("pre").filter({ hasText: "verified smoke goal" }))
      .first()
      .waitFor();
    // Esc closes the drawer.
    await p.keyboard.press("Escape");
    await p.locator(".drawer").waitFor({ state: "detached" });
    await p.reload();
    // A resume that fails before Claude starts keeps its reason on screen,
    // though the window remounts, and works again once the cause is gone.
    const rules = join(dir, "src/policy/retry.ts"),
      valid = readFileSync(rules, "utf8");
    writeFileSync(rules, "export const broken: Missing = 1;");
    await click("이어서 실행");
    await p.locator("aside", { hasText: "Error" }).waitFor();
    await p.reload();
    await p.locator("aside", { hasText: "Error" }).waitFor();
    assert.equal(await p.locator(".lane[data-active]").count(), 0);
    writeFileSync(rules, valid);
    await click("이어서 실행");
    await view.getByText(/후속 지시/).waitFor();
    await click("종료");
    await view.getByText(/이전 작업/).waitFor();
  }
  await click("정책 실험");
  await click("Claude로 개선");
  await click("로컬에 적용");
  await view.getByText(/적용 완료/).waitFor();
  assert.match(
    readFileSync(join(dir, "src/policy/retry.ts"), "utf8"),
    /replan/,
  );
  await p.reload();
  await click("정책 실험");
  await click("검증만 실행");
  await p.getByText("4/4", { exact: true }).waitFor();
  await click("되돌리기");
  await view.getByText(/복원 완료/).waitFor();
  assert.equal(
    readFileSync(join(dir, "src/policy/retry.ts"), "utf8"),
    readFileSync("fixtures/initial.txt", "utf8"),
  );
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
if (!live) {
  // A launch from Finder starts in "/": the project folder is chosen before
  // a goal can be written, and the next launch reopens it.
  const project = join(dir, "finder project");
  mkdirSync(project);
  const stage = async (p: Page, label: string) => {
    await p
      .locator('.steps li[aria-current="step"]', { hasText: label })
      .waitFor();
    assert.equal(await p.locator("main > section .primary").count(), 1);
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
    const finder = await electron.launch({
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
        await stage(p, "프로젝트 선택");
        assert.equal(await p.locator(".composer").count(), 0);
        // Claude suggests a project from the goal; nothing is created or
        // chosen until the person confirms.
        const created = join(dir, "moltloop-projects", "smoke-new");
        await p.getByLabel("어떤 작업인가요?").fill("rough idea");
        await p.getByRole("button", { name: /Claude 추천/ }).click();
        await p.getByText(/no fit/).waitFor();
        await stage(p, "프로젝트 선택");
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
        await stage(p, "프로젝트 선택");
        // Confirmed: a new git project is made, chosen, and gets the goal.
        await p.getByRole("button", { name: /Claude 추천/ }).click();
        await p.getByRole("button", { name: "만들기", exact: true }).click();
        await stage(p, "목표 입력");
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
        await p.getByRole("button", { name: "다른 폴더…" }).click();
      }
      await stage(p, "목표 입력");
      await p.locator(".project", { hasText: "finder project" }).waitFor();
      if (!first) {
        // A known project fits: Claude names it, and confirming keeps it
        // chosen and fills the composer.
        await p.getByLabel("어떤 작업인가요?").fill("finder follow-up");
        await p.getByRole("button", { name: /Claude 추천/ }).click();
        await p.getByText(/same place/).waitFor();
        await stage(p, "목표 입력");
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
        await recent.getByRole("button", { name: "smoke-new" }).click();
        await p.locator(".project .name", { hasText: "smoke-new" }).waitFor();
        assert.equal(
          await p.getByRole("button", { name: /이어서 실행/ }).count(),
          0,
        );
        await recent.getByRole("button", { name: "finder project" }).click();
        await p
          .locator("main > section article", { hasText: "smoke goal finder" })
          .waitFor();
        writeFileSync(join(project, "context.txt"), "");
        await p.getByRole("button", { name: /이어서 실행/ }).click();
        await p
          .locator("main > :not(.lanes)")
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
        await p.getByRole("button", { name: "종료" }).click();
        await p
          .getByText(/이전 작업/)
          .first()
          .waitFor();
      }
      await p.locator(".composer textarea").waitFor();
      if (first) {
        // The goal runs in the chosen folder and Claude Code's hooks reach
        // the app, though it was started in "/" with no scripts folder.
        await p.locator(".composer textarea").fill("smoke goal finder");
        await p.locator(".contract textarea").nth(0).fill("finder criterion");
        await p.getByRole("button", { name: /새 목표 시작/ }).click();
        await p
          .locator("main > :not(.lanes)")
          .getByText(/후속 지시/)
          .waitFor();
        assert.match(
          readFileSync(join(project, "context.txt"), "utf8"),
          /smoke goal finder/,
        );
        await p.getByRole("button", { name: "종료" }).click();
        await p
          .getByText(/이전 작업/)
          .first()
          .waitFor();
      }
    } finally {
      await finder.close();
    }
  }
  console.log("PASS finder launch");
}
if (!live) {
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
  const app = await electron.launch({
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
    const start = p.getByRole("button", { name: /새 목표 시작/ });
    await p.locator(".composer textarea").fill("finish goal");
    await p.locator(".contract textarea").nth(0).fill("feature committed");
    const policy = p.getByLabel("마무리 정책");
    assert.equal(await policy.inputValue(), "off");
    // Policies that push or merge need explicit consent for that policy.
    await policy.selectOption("merge");
    await p.getByText(/PR → 머지/).waitFor();
    assert.ok(await start.isDisabled());
    const consent = p.getByLabel(/자동 실행 승인/);
    await consent.check();
    assert.ok(await start.isEnabled());
    await p.screenshot({ path: join(dir, "finish.png") });
    await policy.selectOption("release");
    assert.ok(await start.isDisabled(), "consent is per policy");
    await policy.selectOption("local");
    assert.equal(await consent.count(), 0);
    assert.ok(await start.isEnabled());
    await start.click();
    await p.getByText(/✓ 완료 · 로컬 병합 · 정리 완료/).waitFor();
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
  } finally {
    await app.close();
  }
  console.log("PASS finish policy");
}
if (!live) {
  // The goal setup screen: Claude's replies render as Markdown with nothing
  // in them executed, and the layout uses the window at every size.
  const project = join(dir, "layout project");
  mkdirSync(project);
  const app = await electron.launch({
    cwd: project,
    args: [resolve("."), "--user-data-dir=" + join(dir, "layout-data")],
    env: {
      ...process.env,
      MOLTLOOP_HOME: dir,
      PATH: dir + ":" + process.env.PATH,
    },
  });
  try {
    const p = await app.firstWindow();
    p.setDefaultTimeout(8000);
    const requests: string[] = [];
    p.on("request", (r) => requests.push(r.url()));
    const goal = p.locator(".composer textarea"),
      criteria = p.locator(".contract textarea").nth(0),
      begin = p.getByRole("button", { name: /새 목표 시작/ }),
      answer = p.getByLabel("구체화 답변");
    const box = async (el: ReturnType<Page["locator"]>) =>
      (await el.boundingBox())!;
    const visible = async (
      label: string,
      els: ReturnType<Page["locator"]>[],
    ) => {
      const size = await p.evaluate(() => [innerWidth, innerHeight]);
      for (const el of els) {
        const b = await box(el);
        assert.ok(
          b.x >= 0 &&
            b.y >= 0 &&
            b.x + b.width <= size[0] &&
            b.y + b.height <= size[1],
          `${label}: ${el} ${JSON.stringify(b)}`,
        );
        // Not clipped by a scrolling ancestor or covered either.
        assert.ok(
          await el.evaluate((e) => {
            const r = e.getBoundingClientRect();
            return [r.top + 3, r.bottom - 3].every((y) =>
              e.contains(document.elementFromPoint(r.left + r.width / 2, y)),
            );
          }),
          `${label}: ${el} is clipped`,
        );
      }
    };
    const noSideScroll = async (label: string) =>
      assert.deepEqual(
        await p.evaluate(() =>
          [
            document.documentElement,
            ...Array.from(
              document.querySelectorAll(
                "main, main > section, .setup, .composer, .contract, .refine, .refine > ol",
              ),
            ),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth)
            .map((e) => e.className || e.tagName),
        ),
        [],
        label,
      );
    // The most crowded case: an earlier goal to resume is listed as well.
    await goal.fill("smoke goal layout");
    await criteria.fill("layout criterion");
    await begin.click();
    await p
      .locator("main > :not(.lanes)")
      .getByText(/후속 지시/)
      .waitFor();
    await p.getByRole("button", { name: "종료" }).click();
    await p.locator("main > section article").waitFor();
    // Without a conversation: one column across the window.
    for (const [width, height] of [
      [840, 670],
      [1600, 1000],
    ]) {
      await p.setViewportSize({ width, height });
      await visible(`plain ${width}`, [goal, begin]);
      await noSideScroll(`plain ${width}`);
      const a = await box(p.locator(".composer")),
        b = await box(p.locator(".contract"));
      // A classic scrollbar takes its width from the section, not the margin.
      const inner = await p
        .locator("main > section")
        .evaluate((e) => e.clientWidth);
      assert.ok(a.x <= 32 && inner - a.x - a.width <= 32, JSON.stringify(a));
      assert.ok(b.y >= a.y + a.height, "terms are below the goal");
      await p.screenshot({ path: join(dir, `plain-${width}.png`) });
    }
    const files = ["a", "b", "c", "d"].map((x) =>
      join(dir, `attachment with a long name ${x}.txt`),
    );
    files.forEach((path) => writeFileSync(path, "x"));
    await app.evaluate(({ dialog }, list) => {
      dialog.showOpenDialogSync = (() => list) as any;
    }, files);
    await p.getByRole("button", { name: "＋ 첨부" }).click();
    await p.locator(".chips li").nth(3).waitFor();
    await goal.fill("smoke-markdown **mine**\nsecond line\n\nfourth line");
    await p.getByRole("button", { name: /AI와 구체화/ }).click();
    await p.getByText("question 1?").waitFor();
    // The person's own text stays plain, with its line breaks.
    const mine = p.locator('.refine > ol > li[data-role="user"]').first();
    assert.match(
      await mine.innerText(),
      /smoke-markdown \*\*mine\*\*\nsecond line\n\nfourth line$/,
    );
    assert.equal(await mine.locator("strong, p").count(), 0);
    const reply = p.locator('.refine > ol > li[data-role="ai"]').first();
    for (const [selector, text] of [
      ["h2", "Reply heading"],
      ["strong", "bold"],
      ["p > code", "inline code"],
      ["ul > li", "first"],
      ["ol > li", "one"],
      ["pre > code", "const block = 1;"],
      ["blockquote", "quoted"],
      ["table th", "Col"],
      ["table td", "a"],
    ])
      assert.equal(
        (await reply.locator(selector).first().innerText()).trim(),
        text,
      );
    const shown = await reply.innerText();
    assert.doesNotMatch(shown, /\*\*|`/);
    // List markers show and app-wide element rules do not leak in.
    assert.deepEqual(
      await reply.evaluate((li) =>
        [
          ["ul", "list-style-type"],
          ["ol", "list-style-type"],
          ["strong", "max-height"],
          ["ul > li", "background-color"],
          ["p", "white-space-collapse"],
        ].map(([selector, property]) =>
          getComputedStyle(li.querySelector(selector)!).getPropertyValue(
            property,
          ),
        ),
      ),
      ["disc", "decimal", "none", "rgba(0, 0, 0, 0)", "collapse"],
    );
    // Raw HTML stays text; links and images load and open nothing.
    assert.equal(
      await p.locator(".refine :is(img, script, a, iframe)").count(),
      0,
    );
    assert.ok(shown.includes('<img src="x" onerror="window.pwned=1">'), shown);
    assert.ok(shown.includes("docs (https://example.com/docs)"), shown);
    assert.ok(shown.includes("remote picture"), shown);
    assert.equal(await p.evaluate(() => (window as any).pwned), undefined);
    assert.ok(!requests.some((u) => u.includes("example.com")));
    assert.equal(
      await p
        .locator('meta[http-equiv="Content-Security-Policy"]')
        .getAttribute("content"),
      "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://localhost:*; script-src 'self' 'unsafe-inline'",
    );
    await reply.evaluate((li) => li.scrollIntoView({ block: "start" }));
    await p.screenshot({ path: join(dir, "markdown.png") });
    // A long conversation and long terms.
    for (const n of [2, 3]) {
      await answer.fill("long answer ".repeat(80));
      await answer.press("Enter");
      await p.getByText(`question ${n}?`).waitFor();
    }
    const long = Array.from({ length: 40 }, (_, i) => "line " + i).join("\n");
    await goal.fill(long);
    for (const i of [0, 1, 2])
      await p.locator(".contract textarea").nth(i).fill(long);
    await p.getByLabel("마무리 정책").scrollIntoViewIfNeeded();
    for (const [width, height] of [
      [840, 670],
      [1079, 840],
      [1080, 670],
      [1100, 670],
      [1100, 840],
      [1600, 1000],
      [2400, 1200],
    ]) {
      const label = `${width}x${height}`;
      await p.setViewportSize({ width, height });
      await p.screenshot({ path: join(dir, `setup-${label}.png`) });
      await visible(label, [goal, begin, answer]);
      await noSideScroll(label);
      const talk = await box(p.locator(".refine")),
        top = await box(p.locator(".composer")),
        terms = await box(p.locator(".contract"));
      const right = Math.max(talk.x + talk.width, top.x + top.width);
      assert.ok(talk.x <= 32 && width - right <= 32, label + " margins");
      if (width >= 1080) {
        assert.ok(talk.x + talk.width <= top.x, label + " side by side");
        assert.ok(talk.x + talk.width <= terms.x, label + " side by side");
        assert.ok(Math.abs(talk.y - top.y) < 2, label + " aligned");
      } else {
        assert.ok(top.y + top.height <= terms.y, label + " stacked");
        assert.ok(terms.y + terms.height <= talk.y, label + " stacked");
      }
      // Columns of terms: two at most.
      const lefts = await p
        .locator(".contract > :is(label, .finish)")
        .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
      assert.ok(new Set(lefts).size <= 2, label + " " + lefts);
      for (const li of await p.locator(".refine > ol > li").all())
        assert.ok((await box(li)).width <= 800, label + " message width");
      const text = await reply
        .locator(".markdown > p")
        .first()
        .evaluate((e) => {
          const c = getComputedStyle(e);
          return [parseFloat(c.fontSize), parseFloat(c.lineHeight)];
        });
      assert.ok(text[0] >= 15 && text[1] >= text[0] * 1.6, String(text));
      if (label === "1600x1000") {
        assert.ok((await box(goal)).height >= 200, "goal height");
        assert.ok((await box(criteria)).height >= 120, "criteria height");
      }
    }
    // Clearing the conversation returns to one column.
    await p.getByRole("button", { name: "대화 지우기" }).click();
    await p.locator(".refine").waitFor({ state: "detached" });
    const a = await box(p.locator(".composer")),
      b = await box(p.locator(".contract"));
    assert.ok(a.x === b.x && b.y >= a.y + a.height, "one column");
  } finally {
    await app.close();
  }
  console.log("PASS goal setup layout");
}
