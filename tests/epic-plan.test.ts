import { expect, test } from "vitest";
import {
  approve,
  epicTerms,
  EPIC_LIMITS,
  type Epic,
  type EpicTask,
} from "../src/epic";
import { plan, runnable, start } from "../src/main/epic-plan";
import { choices, modelOptions } from "../src/models";
const terms = (change: object = {}) =>
  epicTerms({
    goal: "로그인 추가",
    folders: [
      { root: "/api", role: "백엔드" },
      { root: "/web", role: "프론트엔드" },
    ],
    provider: "claude",
    tuning: { model: "opus", effort: "high" },
    criteria: ["로그인이 된다"],
    checks: [{ root: "/web", command: "npm test" }],
    parallel: 3,
    finish: "local",
    allow: ["Bash(npm i zod)"],
    ...change,
  });
const both = choices({ claude: true, codex: true });
const epic = (change: object = {}): Epic => start("e1", terms(change), "now");
const create = (task: string, change: object = {}) => ({
  kind: "create",
  task,
  folder: "/api",
  goal: "do " + task,
  criteria: ["c"],
  checks: ["npm test"],
  after: [],
  provider: "claude",
  model: "sonnet",
  effort: "low",
  finish: "local",
  allow: [],
  reason: "쉬운 작업",
  ...change,
});
const judge = (e: Epic, ...decisions: object[]) =>
  plan(e, { summary: "s", decisions }, both);
const task = (id: string, change: Partial<EpicTask> = {}): EpicTask => ({
  id,
  root: "/api",
  goal: id,
  criteria: ["c"],
  checks: [],
  after: [],
  provider: "claude",
  tuning: { model: "", effort: "" },
  finish: "off",
  allow: [],
  why: "",
  state: "waiting",
  attempts: 0,
  summary: "",
  note: "",
  text: "",
  ...change,
});

test("the scope a person approves is complete and closed", () => {
  expect(terms().folders.length).toBe(2);
  for (const [change, why] of [
    [{ goal: " " }, /목표/],
    [{ folders: [] }, /폴더/],
    [{ folders: [{ root: "/api", role: "" }] }, /역할/],
    [
      {
        folders: [
          { root: "/api", role: "a" },
          { root: "/api", role: "b" },
        ],
      },
      /같은 폴더/,
    ],
    [{ criteria: [] }, /완료 조건/],
    [{ checks: [] }, /통합 검증/],
    [{ checks: [{ root: "/etc", command: "true" }] }, /참여 폴더/],
    [{ parallel: 0 }, /동시/],
    [{ parallel: 99 }, /동시/],
    [{ allow: ["Bash(*)"] }, /허용/],
    // Nothing leaves this computer in the first version.
    [{ finish: "merge" }, /로컬 병합/],
    [{ allow: ["Bash(git push:*)"] }, /원격/],
    [{ allow: ["Bash(git:*)"] }, /원격/],
    [{ checks: [{ root: "/web", command: "gh pr create" }] }, /원격/],
  ] as const)
    expect(() => terms(change), JSON.stringify(change)).toThrow(why);
  expect(epicTerms({ ...terms(), parallel: undefined }).parallel).toBe(3);
});
test("an approval covers exactly the reviewed scope", () => {
  expect(approve(terms())).toBe(approve(terms()));
  for (const change of [
    { finish: "off" },
    { parallel: 2 },
    { allow: [] },
    { tuning: { model: "opus", effort: "max" } },
  ])
    expect(approve(terms(change))).not.toBe(approve(terms()));
});
test("a valid batch may name its own later tasks", () => {
  const out = judge(
    epic(),
    create("web", { folder: "/web", after: ["api"], reason: "UI" }),
    create("api"),
  );
  expect(out.problems).toEqual([]);
  expect(out.decisions.map((d) => d.kind)).toEqual(["create", "create"]);
  expect(out.decisions[0]).toMatchObject({
    created: {
      id: "web",
      root: "/web",
      after: ["api"],
      provider: "claude",
      tuning: { model: "sonnet", effort: "low" },
      why: "UI",
    },
  });
});
test.each([
  ["another folder", { folder: "/etc" }, /폴더/],
  ["a folder inside an approved one", { folder: "/api/../etc" }, /폴더/],
  ["an unapproved rule", { allow: ["Bash(rm -rf /tmp/x)"] }, /허용 규칙/],
  ["a remote wrap-up", { finish: "merge" }, /마무리/],
  ["a remote command", { checks: ["git push origin main"] }, /원격/],
  ["a dependency on itself", { after: ["a"] }, /순환/],
  ["an unknown dependency", { after: ["ghost"] }, /ghost/],
  ["an unknown model", { model: "gpt-1" }, /모델/],
  ["an unsupported effort", { model: "haiku", effort: "high" }, /강도/],
  ["an unknown provider", { provider: "gemini" }, /실행 도구/],
  ["no conditions", { criteria: [] }, /완료 조건/],
  ["no reason", { reason: "" }, /이유/],
  ["a bad name", { task: "a b/../c" }, /작업 이름/],
])("refuses %s, with the reason", (_, change, why) => {
  const e = epic();
  // One bad decision keeps the whole batch from being carried out.
  const out = judge(e, create("ok"), create("a", change));
  expect(out.decisions).toEqual([]);
  expect(out.problems.join("\n")).toMatch(why);
});
test("a wrap-up policy the person left off cannot be added", () => {
  const out = judge(epic({ finish: "off" }), create("a"));
  expect(out.problems.join()).toMatch(/마무리/);
});
test("a CLI that is not installed is refused", () => {
  const out = plan(
    epic(),
    { summary: "", decisions: [create("a", { provider: "codex", model: "" })] },
    choices({ claude: true, codex: false }),
  );
  expect(out.problems.join()).toMatch(/설치/);
});
test("codex takes the models and levels of its own catalog", () => {
  const list = [{ id: "gpt-x", levels: ["low"] }];
  expect(modelOptions("codex", list)).toEqual(list);
  const own = choices({ claude: true, codex: true }, list);
  const run = (model: string, effort: string) =>
    plan(
      epic(),
      { decisions: [create("a", { provider: "codex", model, effort })] },
      own,
    ).problems.length;
  expect([run("gpt-x", "low"), run("gpt-x", "high"), run("gpt-y", "")]).toEqual(
    [0, 1, 1],
  );
});
test("cycles are refused across a batch and against existing tasks", () => {
  expect(
    judge(
      epic(),
      create("a", { after: ["b"] }),
      create("b", { after: ["a"] }),
    ).problems.join(),
  ).toMatch(/순환/);
  const e = epic();
  e.tasks = [task("a"), task("b", { after: ["a"] })];
  const order = { kind: "order", task: "a", after: ["b"], reason: "r" };
  expect(judge(e, order).problems.join()).toMatch(/순환/);
  expect(
    judge(e, { ...order, task: "b", after: [] }).decisions[0],
  ).toMatchObject({ kind: "order", task: "b", after: [] });
});
test("decisions fit the state of the task they name", () => {
  const e = epic();
  e.tasks = [
    task("done", { state: "done" }),
    task("run", { state: "running" }),
    task("bad", { state: "failed" }),
    task("wait"),
  ];
  const bad = (d: object) => judge(e, { reason: "r", ...d }).problems.length;
  expect(bad({ kind: "retry", task: "bad" })).toBe(0);
  expect(bad({ kind: "retry", task: "done" })).toBe(1);
  expect(bad({ kind: "retry", task: "run" })).toBe(1);
  expect(bad({ kind: "instruct", task: "run", text: "x" })).toBe(0);
  expect(bad({ kind: "instruct", task: "run", text: "" })).toBe(1);
  expect(bad({ kind: "instruct", task: "done", text: "x" })).toBe(1);
  expect(bad({ kind: "order", task: "run", after: [] })).toBe(1);
  expect(bad({ kind: "cancel", task: "done" })).toBe(1);
  expect(bad({ kind: "cancel", task: "wait" })).toBe(0);
  expect(bad({ kind: "cancel", task: "ghost" })).toBe(1);
  expect(bad({ kind: "ask", text: "키가 있나요?" })).toBe(0);
  expect(bad({ kind: "ask", text: "" })).toBe(1);
  expect(bad({ kind: "push" })).toBe(1);
  expect(bad({ kind: "complete" })).toBe(0);
  // Completion cannot ride along with new work, nor come before any.
  expect(
    judge(e, { kind: "complete", reason: "r" }, create("n")).problems,
  ).toHaveLength(1);
  expect(
    judge(epic(), { kind: "complete", reason: "r" }).problems,
  ).toHaveLength(1);
  // Only one decision per task in a batch.
  expect(
    judge(
      e,
      { kind: "cancel", task: "bad", reason: "r" },
      { kind: "retry", task: "bad", reason: "r" },
    ).problems.length,
  ).toBeGreaterThan(0);
});
test("a retry may change the model, within what is supported", () => {
  const e = epic();
  e.tasks = [task("bad", { state: "failed" })];
  const retry = (change: object) =>
    judge(e, { kind: "retry", task: "bad", reason: "r", ...change });
  expect(
    retry({ provider: "claude", model: "opus", effort: "max" }).decisions[0],
  ).toMatchObject({
    run: { provider: "claude", tuning: { model: "opus", effort: "max" } },
  });
  expect(retry({ provider: "claude", model: "nope" }).problems).toHaveLength(1);
  expect(retry({ provider: "", model: "", effort: "" }).decisions[0]).toEqual(
    expect.not.objectContaining({ run: expect.anything() }),
  );
});
test("limits stop the epic instead of being carried out", () => {
  const e = epic();
  e.tasks = [task("bad", { state: "failed", attempts: EPIC_LIMITS.retries })];
  for (const d of [
    { kind: "retry", task: "bad", reason: "r" },
    { kind: "instruct", task: "bad", text: "x", reason: "r" },
  ]) {
    const out = judge(e, d);
    expect(out.limit).toMatch(/재시도/);
    expect(out.decisions).toEqual([]);
  }
  e.tasks = Array.from({ length: EPIC_LIMITS.tasks }, (_, i) => task("t" + i));
  expect(judge(e, create("more")).limit).toMatch(/작업 수/);
});
test("a malformed answer is a problem, not a crash", () => {
  for (const raw of [undefined, null, 3, {}, { decisions: [null, "x"] }])
    expect(plan(epic(), raw, both).problems.length).toBeGreaterThan(0);
  expect(plan(epic(), { decisions: [] }, both).problems).toEqual([]);
});

const ids = (list: EpicTask[]) => list.map((t) => t.id);
test("a task waits until everything before it is done", () => {
  const e = epic();
  e.tasks = [
    task("a", { state: "running", root: "/api" }),
    task("b", { root: "/web", after: ["a"] }),
  ];
  expect(ids(runnable(e))).toEqual([]);
  for (const state of ["failed", "cancelled"] as const) {
    e.tasks[0].state = state;
    expect(ids(runnable(e))).toEqual([]);
  }
  e.tasks[0].state = "done";
  expect(ids(runnable(e))).toEqual(["b"]);
});
test("independent tasks run together up to the limit", () => {
  const e = epic({ parallel: 2 });
  const local = { finish: "local" as const };
  e.tasks = [task("a", local), task("b", local), task("c", local)];
  expect(ids(runnable(e))).toEqual(["a", "b"]);
  e.tasks[0].state = "running";
  expect(ids(runnable(e))).toEqual(["b"]);
  e.tasks[1].state = "running";
  expect(ids(runnable(e))).toEqual([]);
});
test("one folder is shared only by tasks in worktrees of their own", () => {
  const e = epic();
  e.tasks = [task("a"), task("b"), task("w", { root: "/web" })];
  expect(ids(runnable(e))).toEqual(["a", "w"]);
  e.tasks[0].finish = "local";
  expect(ids(runnable(e))).toEqual(["a", "w"]);
  e.tasks[1].finish = "local";
  expect(ids(runnable(e))).toEqual(["a", "b", "w"]);
  // Another epic's task in the same folder counts too.
  expect(ids(runnable(e, [{ root: "/api", finish: "off" }]))).toEqual(["w"]);
});
