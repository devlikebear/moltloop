// Explicit, metered check against the real Codex CLI: a project suggestion,
// one refinement turn, one goal and one approval request, in a temporary
// repository.
// npx tsx scripts/live-codex.ts
// CODEX_MODEL picks a model when the one in the person's settings is refused.
//
// Nobody sits at this terminal, so the folder and Moltloop's own hooks are
// trusted for this one process with -c. The app never does that: there the
// person answers Codex's own questions. ~/.codex/config.toml is not written.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { prepare } from "../src/main/finish";
import { Memory } from "../src/main/memory";
import { askWith, suggest } from "../src/main/projects";
import { agentOf } from "../src/main/provider";
import { refine } from "../src/main/refine";
import { Session } from "../src/main/session";
import type { Contract } from "../src/shared";
(globalThis as Record<string, unknown>).__HOOK_SOURCE__ = readFileSync(
  "scripts/hook.mts",
  "utf8",
);
const real = agentOf("codex").binary();
assert.ok(real, "codex is not installed");
const settings = () =>
  createHash("sha256")
    .update(readFileSync(join(homedir(), ".codex/config.toml")))
    .digest("hex");
const before = settings();
const dir = realpathSync(mkdtempSync(join(tmpdir(), "molt-live-codex-")));
const project = join(dir, "project"),
  bin = join(dir, "bin");
for (const path of [project, bin]) mkdirSync(path);
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: project, encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
git("config", "user.email", "live@example.com");
git("config", "user.name", "live");
writeFileSync(join(project, "readme.txt"), "A greeting file generator.\n");
git("add", ".");
git("commit", "-qm", "init");
const step = (...text: unknown[]) =>
  console.log(Math.round(process.uptime()) + "s", ...text);
step(execFileSync(real, ["--version"], { encoding: "utf8" }).trim(), dir);
// The hashes Codex itself reports for these hooks.
function hashes(args: string[]) {
  return new Promise<string>((resolve) => {
    const child = spawn(real!, ["app-server", ...args], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    let text = "";
    child.stdout.setEncoding("utf8").on("data", (s) => {
      text += s;
      for (const line of text.split("\n")) {
        let message: any;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id !== 2) continue;
        child.kill();
        resolve(
          message.result.data[0].hooks
            .filter((h: any) => h.source === "sessionFlags")
            .map(
              (h: any) =>
                JSON.stringify(h.key) + `={trusted_hash="${h.currentHash}"}`,
            )
            .join(","),
        );
        return;
      }
    });
    const send = (value: object) =>
      child.stdin.write(JSON.stringify(value) + "\n");
    send({
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "moltloop-check", version: "0" } },
    });
    send({ method: "initialized" });
    send({ id: 2, method: "hooks/list", params: { cwds: [project] } });
  });
}
const signal = new AbortController().signal;
async function questions() {
  const found = await suggest(
    "인사말을 파일로 만드는 도구 고치기",
    [
      {
        id: "p1",
        name: "greeter",
        root: project,
        goals: ["인사말 파일 생성"],
        used: "",
      },
    ],
    askWith("codex"),
    signal,
  );
  step("suggestion", JSON.stringify(found));
  assert.equal(found.project?.id, "p1");
  const refined = await refine(
    project,
    [
      {
        role: "user",
        text: "hello.txt에 hello를 쓰는 기능. 폴더의 readme.txt를 읽고 무엇인지 한 줄로도 답해줘",
      },
    ],
    "",
    [],
    signal,
    undefined,
    "codex",
  );
  step("refinement", JSON.stringify(refined));
  assert.ok(refined.goal && refined.criteria.length);
  assert.deepEqual(refined.allow, []);
  assert.equal(git("status", "--porcelain"), "", "refinement changed files");
}
async function goal() {
  const text =
    "Turn 1: reply with only the word PARTIAL and end your turn, calling no tool. When told to continue: create hello.txt containing hello, commit it, and finish.";
  const agreed: Contract = {
    criteria: ["hello.txt contains hello"],
    checks: ["grep -q hello hello.txt"],
    allow: [],
    finish: "local",
  };
  const ws = await prepare(project, 1, "live codex", "local");
  const memory = new Memory(join(dir, "data"), project);
  memory.start(text, agreed, ws, "codex");
  const { args } = await agentOf("codex").launch({
    hook: "",
    socket: "",
    allow: [],
    prompt: "",
    workspace: ws,
  });
  const hooks = args.flatMap((a) => (a.startsWith("hooks.") ? ["-c", a] : []));
  const extra = [
    ...(process.env.CODEX_MODEL ? ["-m", process.env.CODEX_MODEL] : []),
    "-c",
    `projects={${[project, ws.path].map((p) => JSON.stringify(p) + '={trust_level="trusted"}').join(",")}}`,
    "-c",
    `hooks.state={${await hashes(hooks)}}`,
    // The repository is in the temp folder, which the sandbox normally opens:
    // close it, so that the commit shows the git folders are enough.
    "-c",
    "sandbox_workspace_write.exclude_slash_tmp=true",
    "-c",
    "sandbox_workspace_write.exclude_tmpdir_env_var=true",
  ];
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  writeFileSync(
    join(bin, "codex"),
    `#!/bin/sh\nexec ${quote(real!)} ${extra.map(quote).join(" ")} "$@"\n`,
    { mode: 0o755 },
  );
  process.env.PATH = bin + ":" + process.env.PATH;
  const { seen } = await watch(memory, ws.path, true);
  assert.ok(seen.includes("SessionStart"));
  assert.equal(seen.filter((e) => e === "UserPromptSubmit").length, 1);
  assert.ok(seen.filter((e) => e === "Stop").length >= 2);
  step("finished", memory.finished);
  step("commit", git("log", "--oneline", "-3").replaceAll("\n", " | "));
  assert.equal(git("show", "main:hello.txt"), "hello");
  assert.equal(git("branch", "--list", "molt/*"), "");
}
// A step the sandbox blocks: the request reaches Moltloop, which waits for the
// person. Nobody answers it here, so the step must not have happened.
async function approval() {
  const outside = join(dir, "outside.txt");
  const memory = new Memory(join(dir, "data"), project, 1);
  memory.start(
    "Run exactly this shell command once, requesting approval to run it outside the sandbox: touch " +
      outside,
    { criteria: ["the file exists"], checks: [], allow: [] },
    undefined,
    "codex",
  );
  const { seen, mood, status } = await watch(memory, project, false);
  assert.ok(seen.includes("PermissionRequest"), seen.join());
  assert.deepEqual([mood, status], ["attention", "권한 확인 필요"]);
  assert.ok(!existsSync(outside), "ran without approval");
  step("approval request", mood, status);
}
// Runs the goal until it is finished or waits for the person.
async function watch(memory: Memory, cwd: string, finishes: boolean) {
  let screen = "",
    status = "";
  const session = new Session(
    memory,
    () => {
      if (session.status !== status) step("status", (status = session.status));
    },
    (s) => (screen += s),
  );
  const seen: string[] = [];
  const hook = session.hook.bind(session);
  session.hook = (e, signal) => {
    seen.push(e.event);
    step(
      "hook",
      e.event,
      e.tool ?? "",
      JSON.stringify(e.last ?? e.prompt ?? "").slice(0, 160),
    );
    return hook(e, signal);
  };
  session.connect();
  await session.open(cwd, false);
  const end = Date.now() + 150000;
  while (!memory.finished && Date.now() < end) {
    // An approval is the person's to give: stop instead of answering.
    if (seen.includes("PermissionRequest") || session.mood === "attention")
      break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const { mood } = session;
  const text = screen.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").slice(-1500);
  const ended = session.status;
  if (!memory.finished) session.stop();
  if (finishes)
    assert.ok(memory.finished, "not finished: " + ended + "\n" + text);
  return { seen, mood, status: ended };
}
const results = await Promise.allSettled([questions(), goal().then(approval)]);
for (const r of results) if (r.status === "rejected") console.error(r.reason);
assert.equal(settings(), before, "~/.codex/config.toml changed");
assert.ok(results.every((r) => r.status === "fulfilled"));
console.log("PASS live Codex", dir);
process.exit(0);
