import { waitForExit } from "./terminal-exit";
import { checkFolder } from "./epic-trust";
import { existsSync, realpathSync } from "node:fs";
import { choices, type Catalog } from "../models";
import type { Epic } from "../epic";
import { scopeKey, written, type Contract, type Draft } from "../shared";
import { MAX_SLOT } from "./slots";
import { decisionSchema } from "./epic-ask";
import type { Link, Port } from "./epics";
import { prepare } from "./finish";
import type { Lanes } from "./lanes";
import { Memory } from "./memory";
import { agentOf } from "./provider";
import type { Session } from "./session";
import { summary, verify } from "./verify";
// Epics on the ordinary lanes: a task is a goal in a lane of its own, run by
// the same Session, Memory, checks and wrap-up as one the person starts.
type Lane = {
  root: string;
  slot: number;
  session: Session;
  pty?: unknown;
  waiting: boolean;
  running: boolean;
  sending: boolean;
};
const one = (text: string) => text.replace(/[\x00-\x1f\x7f]+/g, " ").trim();
// Ends the session and waits for its process, so another can take its place.
async function end(session: Session) {
  const term = session.pty;
  if (!term) return;
  await waitForExit(term, () => session.stop());
}
async function prepareSession<T>(session: Session, work: () => Promise<T>) {
  if (session.preparing) throw Error("작업 시작 중입니다");
  session.preparing = true;
  try {
    return await work();
  } finally {
    session.preparing = false;
  }
}
export function epicPort({
  lanes,
  store,
  draft,
  live,
  catalog,
  changed,
  notify,
}: {
  lanes: Lanes<Lane>;
  store: string;
  draft: (key: string) => Draft | undefined;
  live: () => boolean;
  catalog: () => Catalog | undefined;
  changed: () => void;
  notify: (epic: Epic, text: string, lane?: number) => void;
}): Port {
  const find = (link: Link) =>
    lanes.list.find(
      (l) =>
        l.root === link.root &&
        l.slot === link.slot &&
        l.session.memory.task === link.task,
    );
  // A slot nobody works in: no open lane, no unfinished goal, no draft.
  function vacant(root: string) {
    for (let slot = 0; slot < MAX_SLOT; slot++) {
      if (lanes.list.some((l) => l.root === root && l.slot === slot)) continue;
      const memory = new Memory(store, root, slot);
      if (memory.goal && !memory.finished) continue;
      if (written(draft(scopeKey(root, memory.task, slot)))) continue;
      return slot;
    }
    throw Error("폴더에 작업을 더 열 자리가 없습니다. 멈춘 작업을 정리하세요");
  }
  return {
    live,
    changed,
    notify,
    choices: () =>
      choices(
        {
          claude: !!agentOf("claude").binary(),
          codex: !!agentOf("codex").binary(),
        },
        catalog(),
      ),
    worker(link) {
      const lane = find(link);
      if (!lane) return;
      const s = lane.session;
      return {
        id: lane.id,
        live: !!s.pty || s.finishing,
        running: s.running,
        finishing: s.finishing,
        waiting: s.waiting,
        starting: s.starting,
        auto: s.auto,
        halted: s.halted,
        finished: s.memory.finished,
        status: s.status,
        // The end of a report holds its DONE or BLOCKED line.
        result: s.memory.report.slice(-3000),
      };
    },
    async start(task, brief, trust, signal) {
      signal?.throwIfAborted();
      const { root, goal, criteria, checks, allow, provider } = task;
      // The approved folder itself, not what a link in its place points to.
      if (!existsSync(root) || realpathSync(root) !== root)
        throw Error("참여 폴더가 없거나 바뀌었습니다: " + root);
      if (trust) checkFolder(root, trust);
      const agent = agentOf(provider);
      if (!agent.binary()) throw Error(agent.missing);
      const slot = vacant(root);
      const { session } = lanes.background(root, slot);
      return prepareSession(session, async () => {
        const { memory } = session;
        const before = memory.task;
        const agreed: Contract = { criteria, checks, allow };
        if (task.finish === "local") agreed.finish = "local";
        const workspace = agreed.finish
          ? await prepare(root, memory.task + 1, goal, agreed.finish)
          : undefined;
        if (
          !lanes.list.some((l) => l.session === session) ||
          session.pty ||
          memory.task !== before
        )
          throw Error("작업 창이 바뀌었습니다");
        memory.start(goal, agreed, workspace, provider);
        // A failed launch resumes this exact goal and worktree.
        Object.assign(task, { slot, task: memory.task });
        memory.use(provider, task.tuning);
        if (brief) memory.record("brief", brief);
        // The orchestrator decides what comes next, not a suggested prompt.
        session.suggest = false;
        await session.open(workspace?.path ?? root, false, trust, signal);
        return { slot, task: memory.task };
      });
    },
    async resume(link, task, text, trust, signal) {
      if (trust) checkFolder(link.root, trust);
      const { session } = lanes.background(link.root, link.slot);
      return prepareSession(session, async () => {
        const { memory } = session;
        if (memory.task !== link.task)
          throw Error("작업 창이 다른 목표로 바뀌었습니다");
        if (memory.finished) return;
        const where = session.policy()?.ws.path ?? link.root;
        if (!existsSync(where))
          throw Error("작업 폴더가 없어 이어갈 수 없습니다: " + where);
        await end(session);
        signal?.throwIfAborted();
        if (find(link)?.session !== session)
          throw Error("작업 창이 바뀌었습니다");
        memory.use(task.provider, task.tuning);
        if (text) memory.record("instruction", text);
        session.suggest = false;
        await session.open(where, true, trust, signal);
      });
    },
    async send(link, text) {
      const lane = find(link);
      if (!lane) throw Error("작업 창이 없습니다");
      await lane.session.send(one(text), false);
    },
    async stop(link) {
      const lane = find(link);
      if (lane) await end(lane.session);
    },
    finish(link, text) {
      const memory =
        find(link)?.session.memory ?? new Memory(store, link.root, link.slot);
      if (memory.task === link.task && !memory.finished) memory.finish(text);
    },
    dismiss(links) {
      for (const link of links) {
        const lane = find(link);
        if (!lane || lane === lanes.current || lane.pty || lane.running)
          continue;
        lanes.close(lane.id);
      }
    },
    ask(epic, prompt, signal) {
      const { provider, tuning, folders } = epic.terms;
      if (epic.terms.trust)
        for (const f of folders) checkFolder(f.root, epic.terms.trust);
      const [cwd, ...dirs] = folders.map((f) => f.root);
      return agentOf(provider).ask({
        tuning,
        prompt,
        cwd,
        dirs,
        read: true,
        schema: decisionSchema,
        signal,
        timeout: 15 * 60 * 1000,
        cancelMessage: "오케스트레이터 호출을 취소했습니다",
      });
    },
    async verify(epic, signal) {
      const passed: string[] = [];
      for (const { root, command } of epic.terms.checks) {
        if (epic.terms.trust) checkFolder(root, epic.terms.trust);
        const results = await verify(root, [command], signal, () => {});
        const [r] = results;
        if (!r?.ok)
          return {
            ok: false,
            text: [
              ...passed,
              `FAIL ${command} (exit ${r?.code ?? "none"}) · ${root}`,
              r?.tail || "(no output)",
            ].join("\n"),
          };
        passed.push(root + " · " + summary(results));
      }
      return { ok: true, text: passed.join("\n") };
    },
  };
}
