import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { parseCodex, strict } from "../src/main/codex";
import { refine, prompt } from "../src/main/refine";
import { askWith, suggest } from "../src/main/projects";
import { agentOf } from "../src/main/provider";
// Refinement and project suggestion through real processes: stand-in CLIs on
// a PATH that holds nothing else but node.
vi.mock("../src/main/path", async (original) => ({
  ...(await original<typeof import("../src/main/path")>()),
  usual: () => [],
}));
let dir: string, bin: string;
const path = process.env.PATH;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "molt-codex-")));
  bin = join(dir, "bin");
  mkdirSync(bin);
  process.env.PATH = [bin, "/usr/bin", "/bin"].join(delimiter);
});
afterEach(() => {
  process.env.PATH = path;
  rmSync(dir, { recursive: true, force: true });
});
const cli = (name: string, body: string) => {
  const file = join(bin, name);
  writeFileSync(file, `#!${process.execPath}\n${body}`);
  chmodSync(file, 0o755);
};
const RECORD = `
const fs=require('node:fs');const args=process.argv.slice(2);let input='';
const at=args.indexOf('--output-schema');
const save=()=>fs.writeFileSync(${"process.env.OUT"},JSON.stringify({args,cwd:process.cwd(),input,schema:at<0?null:JSON.parse(fs.readFileSync(args[at+1],'utf8'))}));
const answer=(value)=>{for(const e of [{type:'thread.started'},{type:'turn.started'},{type:'item.completed',item:{type:'reasoning',text:'x'}},{type:'item.completed',item:{type:'agent_message',text:typeof value==='string'?value:JSON.stringify(value)}},{type:'turn.completed',usage:{}}])console.log(JSON.stringify(e))};
process.stdin.on('data',s=>input+=s);
`;
const out = () => join(dir, "out.json");
const seen = () => JSON.parse(readFileSync(out(), "utf8"));
const codex = (end: string) => {
  process.env.OUT = out();
  cli("codex", RECORD + `process.stdin.on('end',()=>{save();${end}})`);
};
const GOOD = {
  reply: "질문?",
  goal: "목표",
  criteria: ["보인다"],
  checks: ["npm test"],
  allow: [],
  finish: "off",
  ready: true,
};
const ask = (signal = new AbortController().signal) =>
  refine(
    dir,
    [{ role: "user", text: "idea" }],
    "",
    [],
    signal,
    undefined,
    "codex",
  );
const value = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

test("refinement with Codex fills reply, goal, conditions and checks", async () => {
  codex(`answer(${JSON.stringify(GOOD)})`);
  expect(await ask()).toEqual(GOOD);
  const { args, cwd, input, schema } = seen();
  expect(cwd).toBe(dir);
  expect(input).toMatch(/\[Person\] idea$/);
  // Read only, never waiting for an approval, without the person's settings.
  expect(args[0]).toBe("exec");
  expect(value(args, "--sandbox")).toBe("read-only");
  expect(args).toContain('approval_policy="never"');
  for (const flag of ["--json", "--ephemeral", "--ignore-user-config"])
    expect(args).toContain(flag);
  expect(args.join(" ")).not.toMatch(/dangerously|danger-full-access|yolo/);
  // The form Codex asks for: no other properties, every one required.
  expect(schema.additionalProperties).toBe(false);
  expect(schema.required.sort()).toEqual(Object.keys(schema.properties).sort());
});
test("a suggestion with Codex runs read-only outside any project", async () => {
  codex(`answer({project:'',name:'날씨',reason:'새 주제'})`);
  expect(
    await suggest(
      "날씨 앱",
      [],
      askWith("codex"),
      new AbortController().signal,
    ),
  ).toEqual({ name: "날씨", reason: "새 주제" });
  const { args, cwd } = seen();
  expect(cwd).toBe(realpathSync(tmpdir()));
  expect(value(args, "--sandbox")).toBe("read-only");
  expect(args).toContain("features.shell_tool=false");
  expect(args.join(" ")).not.toMatch(/dangerously|danger-full-access/);
});
test("the temporary schema file is removed", async () => {
  codex(`answer(${JSON.stringify(GOOD)})`);
  await ask();
  const file = value(seen().args, "--output-schema");
  expect(existsSync(dirname(file))).toBe(false);
});
test("a cancelled Codex request says so and ends the process", async () => {
  codex(
    `fs.writeFileSync(process.env.OUT+'.pid',String(process.pid));setInterval(()=>{},1000)`,
  );
  const job = new AbortController();
  const refining = ask(job.signal);
  const pid = join(dir, "out.json.pid");
  await vi.waitFor(() => expect(existsSync(pid)).toBe(true), 5000);
  job.abort();
  await expect(refining).rejects.toThrow("구체화를 취소했습니다");
  await vi.waitFor(() =>
    expect(() => process.kill(Number(readFileSync(pid, "utf8")), 0)).toThrow(),
  );
  const matching = new AbortController();
  const suggesting = suggest("x", [], askWith("codex"), matching.signal);
  matching.abort();
  await expect(suggesting).rejects.toThrow("프로젝트 찾기를 취소했습니다");
});
test("failures and malformed answers name Codex", async () => {
  codex(
    `console.log(JSON.stringify({type:'turn.failed',error:{message:JSON.stringify({error:{message:'model not supported'}})}}));process.exit(1)`,
  );
  await expect(ask()).rejects.toThrow(/^Codex 실행 실패.*model not supported/);
  codex(`answer('not json')`);
  await expect(ask()).rejects.toThrow("Codex 응답 형식이 올바르지 않습니다");
  codex(`answer({reply:'r',goal:' '})`);
  await expect(ask()).rejects.toThrow("Codex 응답 형식이 올바르지 않습니다");
  codex(`console.log(JSON.stringify({type:'turn.started'}))`);
  await expect(ask()).rejects.toThrow("Codex 응답이 완료되지 않았습니다");
});
test("only the chosen CLI runs; a missing one is named, never replaced", async () => {
  const signal = new AbortController().signal;
  // Codex alone: every step works with it, Claude asks to be installed.
  codex(`answer(${JSON.stringify(GOOD)})`);
  expect(agentOf("codex").binary()).toBe(join(bin, "codex"));
  await expect(ask()).resolves.toMatchObject({ goal: "목표" });
  await expect(
    refine(dir, [{ role: "user", text: "x" }], "", [], signal),
  ).rejects.toThrow("Claude Code 설치가 필요합니다");
  await expect(suggest("x", [], askWith("claude"), signal)).rejects.toThrow(
    "Claude Code 설치가 필요합니다",
  );
  // Claude alone.
  rmSync(join(bin, "codex"));
  rmSync(out());
  cli(
    "claude",
    `process.stdin.resume().on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',structured_output:${JSON.stringify(GOOD)}})))`,
  );
  await expect(ask()).rejects.toThrow("Codex 설치가 필요합니다");
  await expect(suggest("x", [], askWith("codex"), signal)).rejects.toThrow(
    "Codex 설치가 필요합니다",
  );
  expect(existsSync(out())).toBe(false);
  await expect(
    refine(dir, [{ role: "user", text: "x" }], "", [], signal),
  ).resolves.toMatchObject({ goal: "목표" });
});
test("the refinement prompt assumes only the chosen tool", () => {
  const turn = [{ role: "user" as const, text: "x" }];
  const claude = prompt(turn, "", []);
  expect(claude).toContain("autonomous Claude Code session");
  expect(claude).toContain("Read, Glob and Grep");
  expect(claude).toContain("Claude Code permission rules");
  const text = prompt(turn, "", [], undefined, "codex");
  expect(text).toContain("autonomous Codex session");
  expect(text).not.toMatch(/Claude|Glob|Bash\(/);
  expect(text).toMatch(/- allow: always an empty list/);
});
test("parseCodex takes the last message of a completed turn", () => {
  const line = (e: object) => JSON.stringify(e) + "\n";
  const said = (text: string) =>
    line({ type: "item.completed", item: { type: "agent_message", text } });
  const done = line({ type: "turn.completed" });
  expect(
    parseCodex(["log line\n", said("working"), said('{"a":1}'), done], 0),
  ).toEqual({ a: 1 });
  expect(() => parseCodex([said('{"a":1}')], 0)).toThrow("완료되지");
  expect(() => parseCodex([said('{"a":1}'), done], 1)).toThrow("실행 실패");
});
test("strict closes nested objects and keeps the rest", () => {
  expect(
    strict({
      type: "object",
      properties: {
        list: {
          type: "array",
          items: { type: "object", properties: { a: { type: "string" } } },
        },
      },
      required: ["list"],
    }),
  ).toEqual({
    type: "object",
    additionalProperties: false,
    required: ["list"],
    properties: {
      list: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["a"],
          properties: { a: { type: "string" } },
        },
      },
    },
  });
});

test.each(["claude", "codex"] as const)(
  "%s uses the same model and effort for suggestions and refinement",
  async (provider) => {
    const tuning = {
      model: provider === "claude" ? "sonnet" : "test-codex",
      effort: "high",
    };
    const expected = [
      "--model",
      tuning.model,
      ...(provider === "claude"
        ? ["--effort", "high"]
        : ["-c", 'model_reasoning_effort="high"']),
    ];
    const signal = new AbortController().signal;
    process.env.OUT = out();
    const answerWith = (value: object) =>
      provider === "codex"
        ? codex(`answer(${JSON.stringify(value)})`)
        : cli(
            "claude",
            RECORD +
              `process.stdin.on('end',()=>{save();console.log(JSON.stringify({type:'result',subtype:'success',structured_output:${JSON.stringify(value)}}))})`,
          );
    answerWith({ project: "", name: "test", reason: "new" });
    await suggest("goal", [], askWith(provider, tuning), signal);
    expect(seen().args).toEqual(expect.arrayContaining(expected));
    answerWith(GOOD);
    await refine(
      dir,
      [{ role: "user", text: "idea" }],
      "",
      [],
      signal,
      undefined,
      provider,
      tuning,
    );
    expect(seen().args).toEqual(expect.arrayContaining(expected));
  },
);

test("the local catalog uses visible model IDs and their supported levels only", async () => {
  const { catalog } = await import("../src/main/codex");
  const file = join(dir, "models_cache.json");
  writeFileSync(
    file,
    JSON.stringify({
      models: [
        {
          slug: "demo",
          visibility: "list",
          supported_reasoning_levels: [
            { effort: "high" },
            { effort: "low" },
            { effort: "bogus" },
          ],
        },
        { slug: "secret", visibility: "hide" },
        { slug: "--help", visibility: "list" },
        null,
      ],
    }),
  );
  expect(catalog(dir)).toEqual([{ id: "demo", levels: ["low", "high"] }]);
  writeFileSync(file, "bad");
  expect(catalog(dir)).toEqual([]);
});
