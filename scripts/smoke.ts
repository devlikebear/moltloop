import { _electron as electron } from "playwright";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  cpSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "molt-smoke-"));
mkdirSync(join(dir, "src/policy"), { recursive: true });
cpSync("fixtures/initial.txt", join(dir, "src/policy/retry.ts"));
symlinkSync(resolve("scripts"), join(dir, "scripts"));
const fixed = readFileSync("fixtures/initial.txt", "utf8").replace(
  "return 'retry'",
  "return history.slice(-3).filter(x => x === last).length === 3 ? 'replan' : 'retry'",
);
writeFileSync(
  join(dir, "claude"),
  `#!/usr/bin/env node
const {execSync}=require('node:child_process')
if(process.argv.includes('-p')){
 process.stdin.resume()
 console.log(JSON.stringify({type:'result',subtype:'success',result:${JSON.stringify(fixed)}}));process.exit()
}
const {hooks}=JSON.parse(process.argv[3])
function run(name,data){
 const command=hooks[name][0].hooks[0].command
 return JSON.parse(execSync(command,{input:JSON.stringify({hook_event_name:name,...data})}))
}
const context=run('SessionStart',{}).hookSpecificOutput.additionalContext
if(process.argv.at(-1).startsWith('Resume')&&!context.includes('verified smoke goal'))throw Error('missing progress')
if(!context.includes('smoke goal'))throw Error('missing context')
run('UserPromptSubmit',{prompt:'smoke goal'})
if(run('Stop',{last_assistant_message:'partial'}).decision!=='block')throw Error('no continuation')
process.stdin.setRawMode(true)
process.stdin.on('data',chunk=>{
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
    PATH: live ? process.env.PATH! : dir + ":" + process.env.PATH,
  },
});
try {
  const p = await instance.firstWindow();
  p.on("console", (m) => console.log(m.text().slice(0, 200)));
  p.on("pageerror", (e) => console.log(e.message));
  p.setDefaultTimeout(live ? 90000 : 8000);
  const click = (s: string) =>
    p.getByRole("button", { name: s }).first().click();
  if (!live) {
    await p.locator(".composer textarea").fill("smoke goal");
    await p.screenshot({ path: join(dir, "home.png") });
    await click("새 목표");
    await p.getByText(/후속 지시/).waitFor();
    await p.getByPlaceholder(/추가 지시/).fill("check");
    await click("즉시 전송");
    await p.getByText(/검증 결과 검토/).waitFor();
    await click("종료");
    await p.getByText(/이전 작업/).waitFor();
    await click("기억 보기");
    await p
      .locator("pre")
      .getByText(/verified smoke goal/)
      .or(p.locator("pre").filter({ hasText: "verified smoke goal" }))
      .first()
      .waitFor();
    await click("닫기");
    await p.reload();
    await click("이어서 실행");
    await p.getByText(/후속 지시/).waitFor();
    await click("종료");
    await p.getByText(/이전 작업/).waitFor();
  }
  await click("자가 개선");
  await click("Claude로 개선");
  await click("로컬에 적용");
  await p.getByText(/적용 완료/).waitFor();
  assert.match(
    readFileSync(join(dir, "src/policy/retry.ts"), "utf8"),
    /replan/,
  );
  await p.reload();
  await click("자가 개선");
  await click("검증만 실행");
  await p.getByText("4/4", { exact: true }).waitFor();
  await click("되돌리기");
  await p.getByText(/복원 완료/).waitFor();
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
