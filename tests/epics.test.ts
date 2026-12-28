import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EPIC_LIMITS, epicTerms, type EpicTask } from "../src/epic";
import { choices } from "../src/models";
import { Epics, type Link, type Port, type Worker } from "../src/main/epics";
beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => vi.useRealTimers());
type Lane = Worker & { task: number; brief: string; said: string[] };
const key = (l: Link) => l.root + "#" + l.slot;
// Lanes and the CLIs are replaced; everything decided in between is real.
function world(
  dir = mkdtempSync(join(tmpdir(), "molt-epic-")),
  prior?: { lanes: Map<string, Lane>; epics: Epics },
) {
  const lanes: Map<string, Lane> = prior?.lanes ?? new Map();
  const w = {
    dir,
    lanes,
    prompts: [] as string[],
    // What the orchestrator answers next; a function sees the prompt.
    answers: [] as unknown[],
    calls: [] as string[],
    notes: [] as string[],
    checks: [] as { ok: boolean; text: string }[],
    here: true,
    peak: 0,
  };
  const find = (l: Link) => {
    const lane = lanes.get(key(l));
    return lane?.task === l.task ? lane : undefined;
  };
  const running = () => [...lanes.values()].filter((l) => l.running).length;
  const lane = (change: Partial<Lane>): Lane => ({
    id: lanes.size + 1,
    task: 1,
    live: true,
    running: true,
    waiting: false,
    starting: false,
    finishing: false,
    auto: true,
    halted: "",
    finished: "",
    status: "작업 중",
    result: "",
    brief: "",
    said: [],
    ...change,
  });
  const port: Port = {
    live: () => w.here,
    worker: find,
    async start(task, brief) {
      let slot = 0;
      while (lanes.has(task.root + "#" + slot)) slot++;
      w.calls.push("start " + task.id);
      lanes.set(task.root + "#" + slot, lane({ brief }));
      w.peak = Math.max(w.peak, running());
      return { slot, task: 1 };
    },
    async resume(link, task, text) {
      w.calls.push("resume " + task.id);
      const old = lanes.get(key(link));
      lanes.set(
        key(link),
        lane({ said: [...(old?.said ?? []), text].filter(Boolean) }),
      );
      w.peak = Math.max(w.peak, running());
    },
    async send(link, text) {
      const l = find(link)!;
      w.calls.push("send " + text);
      l.said.push(text);
      Object.assign(l, { running: true, halted: "" });
    },
    async stop(link) {
      const l = find(link);
      if (!l?.live) return;
      w.calls.push("stop " + key(link));
      Object.assign(l, { live: false, running: false, auto: false });
    },
    finish(link, text) {
      const l = find(link);
      if (l && !l.finished) l.finished = text;
    },
    dismiss: () => {},
    async ask(_, prompt, signal) {
      w.prompts.push(prompt);
      const next = w.answers.shift();
      if (next === undefined)
        return new Promise((_, no) =>
          signal.addEventListener("abort", () => no(Error("aborted"))),
        );
      if (next instanceof Error) throw next;
      return next;
    },
    verify: async () => w.checks.shift() ?? { ok: true, text: "PASS" },
    choices: () => choices({ claude: true, codex: false }),
    changed: () => epics.poke(),
    notify: (_, text) => void w.notes.push(text),
  };
  const epics = new Epics(port, dir, prior?.epics.release());
  epics.connect();
  const world = {
    ...w,
    port,
    w,
    epics,
    settle: async () => {
      for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
    },
    begin(change: object = {}) {
      return epics.start(
        epicTerms({
          goal: "서비스 완성",
          folders: [
            { root: "/api", role: "백엔드" },
            { root: "/web", role: "프론트" },
          ],
          provider: "claude",
          tuning: { model: "", effort: "" },
          criteria: ["동작"],
          checks: [{ root: "/web", command: "npm test" }],
          parallel: 3,
          finish: "off",
          allow: [],
          ...change,
        }),
      );
    },
    get epic() {
      return epics.list[0];
    },
    task: (id: string) => epics.list[0].tasks.find((t) => t.id === id)!,
    lane(id: string) {
      const t = epics.list[0].tasks.find((t) => t.id === id)! as EpicTask &
        Link;
      return lanes.get(key(t))!;
    },
    async end(id: string, change: Partial<Lane>) {
      Object.assign(world.lane(id), { running: false, ...change });
      epics.poke();
      await world.settle();
    },
    done: (id: string, result = "DONE: " + id) =>
      world.end(id, { finished: "완료 · 검증 명령 통과", result }),
  };
  return world;
}
type World = ReturnType<typeof world>;
const create = (task: string, folder: string, change: object = {}) => ({
  kind: "create",
  task,
  folder,
  goal: "make " + task,
  criteria: ["c"],
  checks: [],
  after: [],
  provider: "claude",
  model: "sonnet",
  effort: "low",
  finish: "off",
  allow: [],
  reason: "because " + task,
  ...change,
});
const say = (...decisions: object[]) => ({ summary: "s", decisions });
const states = (w: World) =>
  Object.fromEntries(w.epic.tasks.map((t) => [t.id, t.state]));
async function begun(...decisions: object[]) {
  const w = world();
  w.answers.push(say(...decisions));
  w.begin();
  await w.settle();
  return w;
}

test("independent tasks in two folders run at the same time", async () => {
  const w = await begun(create("api", "/api"), create("web", "/web"));
  expect(states(w)).toEqual({ api: "running", web: "running" });
  expect(w.w.peak).toBe(2);
  expect(w.lane("api").brief).toMatch(/서비스 완성/);
  // The decision and its reason are kept for the person.
  expect(w.epic.log).toContainEqual(
    expect.objectContaining({ by: "ai", task: "api", reason: "because api" }),
  );
  // Nothing polls: with the tasks at work the orchestrator is not asked again.
  await vi.advanceTimersByTimeAsync(3600_000);
  await w.settle();
  expect(w.prompts.length).toBe(1);
});
test("a later task starts after the one before it, with its result", async () => {
  const w = await begun(
    create("api", "/api"),
    create("web", "/web", { after: ["api"] }),
  );
  expect(states(w)).toEqual({ api: "running", web: "waiting" });
  await w.done("api", "DONE: POST /login returns a token");
  expect(states(w)).toEqual({ api: "done", web: "running" });
  expect(w.lane("web").brief).toMatch(/api[\s\S]*POST \/login returns a token/);
  expect(w.lane("api").live).toBe(false);
  expect(w.prompts.at(-1)).toMatch(/POST \/login returns a token/);
});
test("the limits on parallel work hold through a whole run", async () => {
  const w = world();
  w.answers.push(
    say(
      ...["a", "b", "c"].map((id) => create(id, "/api")),
      ...["x", "y"].map((id) => create(id, "/web", { finish: "local" })),
      create("z", "/web", { finish: "local" }),
    ),
  );
  w.begin({ finish: "local", parallel: 3 });
  await w.settle();
  const left = () => w.epic.tasks.filter((t) => t.state === "running");
  let seen = 0;
  while (left().length) {
    const now = left();
    seen = Math.max(seen, now.length);
    expect(now.length).toBeLessThanOrEqual(3);
    // No worktree of their own: one at a time.
    expect(now.filter((t) => t.root === "/api").length).toBeLessThanOrEqual(1);
    w.answers.push(say());
    await w.done(now[0].id);
  }
  expect(seen).toBe(3);
  expect(Object.values(states(w)).every((s) => s === "done")).toBe(true);
});
test("a refused decision runs nothing, is recorded and is sent back", async () => {
  const w = world();
  w.answers.push(
    say(create("ok", "/api"), create("bad", "/etc")),
    say(create("ok", "/api")),
  );
  w.begin();
  await w.settle();
  const refused = w.epic.log.find((e) => e.refused)!;
  expect(refused.reason).toMatch(/승인된 참여 폴더가 아닙니다: \/etc/);
  expect(w.prompts[1]).toMatch(/\/etc/);
  expect(states(w)).toEqual({ ok: "running" });
  expect(w.calls).toEqual(["start ok"]);
});
test("a stopped task goes to the orchestrator, which retries it", async () => {
  const w = await begun(create("api", "/api"));
  w.answers.push(
    say({ kind: "instruct", task: "api", text: "use\nsqlite", reason: "r" }),
  );
  await w.end("api", { halted: "BLOCKED: no database" });
  expect(w.prompts[1]).toMatch(/BLOCKED: no database/);
  expect(states(w)).toEqual({ api: "running" });
  expect(w.calls.at(-1)).toMatch(/^send /);
  expect(w.lane("api").said).toEqual(["use\nsqlite"]);
  // Its session is gone: the goal is reopened with the instruction.
  w.answers.push(
    say({
      kind: "retry",
      task: "api",
      text: "again",
      provider: "claude",
      model: "opus",
      effort: "max",
      reason: "harder than it looked",
    }),
  );
  await w.end("api", { live: false });
  expect(w.calls.at(-1)).toBe("resume api");
  expect(w.task("api")).toMatchObject({
    state: "running",
    attempts: 2,
    tuning: { model: "opus", effort: "max" },
  });
});
test("past the retry limit the epic waits for the person", async () => {
  const w = await begun(create("api", "/api"));
  const retry = { kind: "retry", task: "api", reason: "r" };
  for (let i = 0; i <= EPIC_LIMITS.retries; i++) {
    w.answers.push(say(retry));
    await w.end("api", { halted: "검증 실패" });
  }
  expect(w.epic.state).toBe("attention");
  expect(w.epic.reason).toMatch(/재시도 한도/);
  expect(w.notes.at(-1)).toMatch(/재시도 한도/);
  const asked = w.prompts.length;
  w.epics.poke();
  await w.settle();
  expect(w.prompts.length).toBe(asked);
  // The person lets it go on, with an answer for the orchestrator.
  w.answers.push(say(retry));
  w.epics.resume(w.epic.id, "DB는 준비됐습니다");
  await w.settle();
  expect(w.prompts.at(-1)).toMatch(/DB는 준비됐습니다/);
  expect(states(w)).toEqual({ api: "running" });
});
test("calls in a row without progress are limited", async () => {
  const w = world();
  for (let i = 0; i < 50; i++) w.answers.push(say());
  w.begin();
  await w.settle();
  await w.settle();
  expect(w.prompts.length).toBe(EPIC_LIMITS.calls);
  expect(w.epic.state).toBe("attention");
  expect(w.epic.reason).toMatch(/연속/);
});
test("a question from the orchestrator waits for the person", async () => {
  const w = await begun({
    kind: "ask",
    text: "결제 키가 있나요?",
    reason: "r",
  });
  expect(w.epic).toMatchObject({
    state: "attention",
    reason: "결제 키가 있나요?",
  });
});
test("a permission request is the person's, not the orchestrator's", async () => {
  const w = await begun(create("api", "/api"));
  await w.end("api", { waiting: true, status: "권한 확인 필요" });
  expect(w.prompts.length).toBe(1);
  expect(states(w)).toEqual({ api: "running" });
});
test("a session that never gets past its trust question is told once", async () => {
  const w = await begun(create("api", "/api"));
  await w.end("api", { waiting: true, starting: true });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(w.notes.filter((n) => /터미널/.test(n)).length).toBe(1);
});
test("a task the person takes over or ends is left to the person", async () => {
  const w = await begun(create("api", "/api"), create("web", "/web"));
  await w.end("api", { auto: false, status: "일시 정지" });
  expect(w.epic.state).toBe("running");
  await w.end("web", { auto: false, live: false });
  expect(w.epic.state).toBe("attention");
  expect(w.epic.reason).toMatch(/web/);
  expect(w.prompts.length).toBe(1);
});
test("a failed integration check goes back with its output", async () => {
  const w = await begun(create("api", "/api"));
  w.checks.push({ ok: false, text: "FAIL npm test\n1 test failed: login" });
  w.answers.push(
    say({ kind: "complete", reason: "all done" }),
    say(create("fix", "/web")),
  );
  await w.done("api");
  expect(w.epic.state).toBe("running");
  expect(w.epic.check).toMatchObject({ ok: false });
  expect(w.prompts.at(-1)).toMatch(/1 test failed: login/);
  expect(states(w)).toEqual({ api: "done", fix: "running" });
  // Passing ends whatever still runs and records everything as done.
  w.answers.push(
    say(create("extra", "/api")),
    say({ kind: "complete", reason: "extra is optional" }),
  );
  await w.done("fix");
  expect(states(w)).toMatchObject({ fix: "done", extra: "running" });
  w.epics.poke();
  await w.end("extra", { halted: "BLOCKED: optional" });
  expect(w.epic.state).toBe("done");
  expect(states(w)).toEqual({ api: "done", fix: "done", extra: "done" });
  expect([...w.lanes.values()].every((l) => !l.live && l.finished)).toBe(true);
});
test("pausing ends the sessions and resuming takes them up again", async () => {
  const w = await begun(
    create("api", "/api"),
    create("web", "/web", { after: ["api"] }),
  );
  await w.epics.pause(w.epic.id);
  await w.settle();
  expect(w.epic.state).toBe("paused");
  expect(w.lane("api").live).toBe(false);
  expect(w.prompts.length).toBe(1);
  w.epics.resume(w.epic.id, "");
  await w.settle();
  expect(w.epic.state).toBe("running");
  expect(w.calls.at(-1)).toBe("resume api");
  expect(states(w)).toEqual({ api: "running", web: "waiting" });
  await w.epics.stop(w.epic.id);
  await w.settle();
  expect(w.epic.state).toBe("stopped");
  expect(states(w)).toEqual({ api: "cancelled", web: "cancelled" });
  expect(w.lane("api").live).toBe(false);
  expect(() => w.epics.resume(w.epic.id, "")).toThrow(/끝난/);
});
test("an answer that arrives after a pause is not carried out", async () => {
  const w = world();
  let answer = (_: unknown) => {};
  w.answers.push(new Promise((r) => (answer = r)));
  w.begin();
  await w.settle();
  await w.epics.pause(w.epic.id);
  answer(say(create("late", "/api")));
  await w.settle();
  expect(w.epic.tasks).toEqual([]);
  w.answers.push(say(create("api", "/api")));
  w.epics.resume(w.epic.id, "");
  await w.settle();
  expect(states(w)).toEqual({ api: "running" });
});
test("a failing orchestrator is tried again, then left to the person", async () => {
  const w = world();
  w.answers.push(...Array.from({ length: 9 }, () => Error("login expired")));
  w.begin();
  await w.settle();
  expect(w.prompts.length).toBe(1);
  for (let i = 0; i < 6; i++) {
    await vi.advanceTimersByTimeAsync(200_000);
    await w.settle();
  }
  expect(w.prompts.length).toBe(4);
  expect(w.epic.state).toBe("attention");
  expect(w.epic.reason).toMatch(/login expired/);
});
test("after a restart the epic is paused and finished work stays done", async () => {
  const old = await begun(
    create("api", "/api"),
    create("web", "/web", { after: ["api"] }),
    create("doc", "/api", { after: ["web"] }),
  );
  await old.done("api");
  // Quit: the sessions die without anything being concluded from it.
  old.epics.release();
  old.lanes.clear();
  old.epics.poke();
  await old.settle();
  const w = world(old.dir);
  expect(w.epic.state).toBe("paused");
  expect(states(w)).toEqual({ api: "done", web: "running", doc: "waiting" });
  await w.settle();
  expect(w.calls).toEqual([]);
  w.epics.resume(w.epic.id, "");
  await w.settle();
  expect(w.calls).toEqual(["resume web"]);
  await w.done("web");
  expect(w.calls).toEqual(["resume web", "stop /web#0", "start doc"]);
});
test("a version swap keeps the epic running with the same tasks", async () => {
  const old = await begun(create("api", "/api"), create("web", "/web"));
  const lanes = [old.lane("api"), old.lane("web")];
  expect(old.epics.idle()).toBe(true);
  old.w.here = false;
  const w = world(old.dir, old);
  expect(w.epic.state).toBe("running");
  expect([w.lane("api"), w.lane("web")]).toEqual(lanes);
  // The replaced manager does nothing more.
  Object.assign(w.lane("api"), { running: false, finished: "완료" });
  old.epics.poke();
  await old.settle();
  expect(old.epics.list[0].tasks[0].state).toBe("running");
  w.answers.push(say());
  w.epics.poke();
  await w.settle();
  expect(states(w)).toEqual({ api: "done", web: "running" });
  expect(w.calls.filter((c) => /start|resume/.test(c))).toEqual([]);
});
test("a store without epics, or with a broken one, still opens", async () => {
  expect(world().epics.list).toEqual([]);
  const old = await begun(create("api", "/api"));
  writeFileSync(join(old.dir, "epic-broken.json"), "{");
  writeFileSync(join(old.dir, "epic-other.json"), '{"version":9}');
  expect(readdirSync(old.dir).length).toBeGreaterThan(2);
  expect(world(old.dir).epics.list.map((e) => e.id)).toEqual([old.epic.id]);
});
test("idle only when nothing would be lost by replacing the manager", async () => {
  const w = await begun(create("api", "/api"));
  // Waiting for an answer at the moment.
  await w.end("api", { halted: "BLOCKED: x" });
  expect(w.epics.idle()).toBe(false);
});

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  return { wait, release };
}
test("pause invalidates queued launches even while a different start is pending", async () => {
  const w = world(),
    g = gate(),
    start = w.port.start;
  w.port.start = async (...args) => {
    await g.wait;
    return start(...args);
  };
  w.answers.push(say(create("api", "/api"), create("web", "/web")));
  w.begin();
  await w.settle();
  const paused = w.epics.pause(w.epic.id);
  g.release();
  await paused;
  await w.settle();
  expect(w.calls).not.toContain("start web");
  expect(w.lane("api").live).toBe(false);
  w.epics.resume(w.epic.id, "");
  await w.settle();
  expect(w.calls.filter((c) => c === "start web")).toHaveLength(1);
  expect(w.lane("api").live).toBe(true);
});
test("a stopped worker in a paused epic no longer occupies its folder", async () => {
  const w = await begun(create("api", "/api"));
  await w.epics.pause(w.epic.id);
  w.answers.push(say(create("second", "/api")));
  const second = w.begin();
  await w.settle();
  expect(second.tasks[0].state).toBe("running");
  expect(second.calls).toBe(1);
  w.epics.resume(w.epic.id, "");
  await w.settle();
  expect(w.task("api").state).toBe("waiting");
  expect(w.prompts).toHaveLength(2);
});
test.each(["", "again"])(
  "retry waits for stop before opening or sending %s",
  async (text) => {
    const w = await begun(create("api", "/api")),
      g = gate(),
      stop = w.port.stop;
    w.port.stop = async (l) => {
      await g.wait;
      return stop(l);
    };
    w.answers.push(say({ kind: "retry", task: "api", reason: "r", text }));
    await w.end("api", { halted: "failed" });
    const before = w.calls.slice();
    g.release();
    await w.settle();
    expect(before).toEqual(["start api"]);
    expect(w.calls).toEqual(["start api", "stop /api#0", "resume api"]);
    expect(w.task("api").state).toBe("running");
  },
);
test.each([true, false])(
  "final verification waits for wrap-up, success %s",
  async (ok) => {
    const w = await begun(create("api", "/api"), create("web", "/web"));
    w.lane("web").finishing = true;
    const verify = vi.spyOn(w.port, "verify");
    w.answers.push(say({ kind: "complete", reason: "ok" }));
    await w.done("api");
    expect(verify).not.toHaveBeenCalled();
    expect(w.epic.state).toBe("verifying");
    await w.end("web", {
      finishing: false,
      live: false,
      ...(ok ? { finished: "완료" } : { halted: "merge failed" }),
    });
    expect(verify).toHaveBeenCalledTimes(ok ? 1 : 0);
    expect(w.epic.state).toBe(ok ? "done" : "attention");
  },
);
test("a failed shutdown prevents verification and completion", async () => {
  const w = await begun(create("api", "/api"), create("web", "/web"));
  const stop = w.port.stop;
  w.port.stop = async (l) => {
    if (l.root === "/web") throw Error("timeout");
    return stop(l);
  };
  const verify = vi.spyOn(w.port, "verify");
  w.answers.push(say({ kind: "complete", reason: "ok" }));
  await w.done("api");
  expect(verify).not.toHaveBeenCalled();
  expect(w.epic.state).toBe("attention");
});
test("failed retry shutdown waits for a person instead of sending to the old session", async () => {
  const w = await begun(create("api", "/api"));
  w.port.stop = async () => {
    throw Error("timeout");
  };
  w.answers.push(say({ kind: "retry", task: "api", text: "new", reason: "r" }));
  await w.end("api", { halted: "failed" });
  expect(w.calls).toEqual(["start api"]);
  expect(w.epic.state).toBe("attention");
});
test("shutdown precedes verification and a new attempt cannot overlap pause", async () => {
  const w = await begun(create("api", "/api"), create("web", "/web")),
    g = gate(),
    stop = w.port.stop;
  w.port.stop = async (l) => {
    if (l.root === "/web") await g.wait;
    return stop(l);
  };
  const paused = w.epics.pause(w.epic.id);
  expect(() => w.epics.resume(w.epic.id, "")).toThrow();
  g.release();
  await paused;
  w.epics.resume(w.epic.id, "");
  await w.settle();
  const atVerify: boolean[] = [];
  w.port.verify = async () => {
    atVerify.push(w.lane("web").live);
    return { ok: true, text: "PASS" };
  };
  w.answers.push(say({ kind: "complete", reason: "ok" }));
  await w.done("api");
  expect(atVerify).toEqual([false]);
});
test("the next task in the folder waits for the completed PTY to actually exit", async () => {
  const w = await begun(
    create("one", "/api"),
    create("two", "/api", { after: ["one"] }),
  );
  const g = gate(),
    stop = w.port.stop;
  w.port.stop = async (l) => {
    await g.wait;
    return stop(l);
  };
  await w.done("one");
  const before = w.calls.slice();
  g.release();
  await w.settle();
  expect(before).toEqual(["start one"]);
  expect(w.calls).toEqual(["start one", "stop /api#0", "start two"]);
});
test("cancelling a worker cannot record a finished goal after a failed exit", async () => {
  const w = await begun(create("one", "/api"), create("two", "/web"));
  w.port.stop = async () => {
    throw Error("still running");
  };
  w.answers.push(
    say({ kind: "cancel", task: "two", reason: "no longer needed" }),
  );
  await w.end("one", { halted: "failed" });
  expect(w.lane("two").finished).toBe("");
  expect(w.epic.state).toBe("attention");
});
test("pause waits for all sibling shutdowns even if one fails early", async () => {
  const w = await begun(create("one", "/api"), create("two", "/web"));
  const g = gate(),
    stop = w.port.stop;
  w.port.stop = async (l) => {
    if (l.root === "/api") throw Error("failed");
    await g.wait;
    return stop(l);
  };
  const pause = w.epics.pause(w.epic.id).catch((e) => e);
  await w.settle();
  const idle = w.epics.idle();
  g.release();
  expect(await pause).toBeInstanceOf(Error);
  expect(idle).toBe(false);
  expect(w.epic.state).toBe("attention");
});
test("a final check reserves its folders until the verdict", async () => {
  const w = await begun(create("one", "/api")),
    g = gate();
  w.port.verify = async () => {
    await g.wait;
    return { ok: true, text: "pass" };
  };
  w.answers.push(say({ kind: "complete", reason: "done" }));
  await w.done("one");
  expect(w.epic.state).toBe("verifying");
  w.answers.push(say(create("two", "/api")));
  const second = w.begin();
  await w.settle();
  const before = second.tasks[0].state;
  g.release();
  await w.settle();
  expect(before).toBe("waiting");
  expect(second.tasks[0].state).toBe("running");
});
test("two epics with the same scope can both quiesce and verify in turn", async () => {
  const w = await begun(create("a", "/api"));
  w.answers.push(say(create("b", "/web")));
  const other = w.begin();
  await w.settle();
  expect(w.task("a").state).toBe("running");
  expect(other.tasks[0].state).toBe("running");
  // Both have entered the verification phase with an optional worker still live.
  w.epic.state = other.state = "verifying";
  w.epics.poke();
  await w.settle();
  expect([w.epic.state, other.state]).toEqual(["done", "done"]);
});
test("pausing queued work does not wait for another epic's startup", async () => {
  const w = world(),
    g = gate(),
    start = w.port.start;
  w.port.start = async (...args) => {
    await g.wait;
    return start(...args);
  };
  w.answers.push(say(create("first", "/api")));
  w.begin();
  await w.settle();
  w.answers.push(say(create("second", "/web")));
  const other = w.begin();
  await w.settle();
  let paused = false;
  const result = w.epics.pause(other.id).then(() => (paused = true));
  await w.settle();
  const before = paused;
  g.release();
  await result;
  await w.settle();
  expect(before).toBe(true);
  expect(w.calls).toEqual(["start first"]);
});
test("a stopped epic still owns a folder until its local wrap-up ends", async () => {
  const w = await begun(create("api", "/api"));
  const worker = w.lane("api");
  worker.finishing = true;
  await w.epics.stop(w.epic.id);
  w.answers.push(say(create("next", "/api")));
  const second = w.begin();
  await w.settle();
  expect(second.tasks[0].state).toBe("waiting");
  Object.assign(worker, { finishing: false, live: false, running: false });
  w.epics.poke();
  await w.settle();
  expect(second.tasks[0].state).toBe("running");
});
