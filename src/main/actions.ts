import { tuningFor } from "../models";
import { clipboard, dialog, type BrowserWindow } from "electron";
import { existsSync, realpathSync } from "node:fs";
import { agentOf } from "./provider";
import { repairable, unusedTag } from "./publish";
import { approval, external, prepare } from "./finish";
import type { Host } from "./index";
import {
  validateRemote,
  contract,
  providerOf,
  type ActName,
  type Provider,
} from "../shared";
// What the person asked for. raw: the text as typed; text: with its attached
// files; extra: the agreed terms of a new goal, and the CLI to
// run it with.
export type Request = { raw: string; text: string; extra?: unknown };
export type Tools = {
  host: Host;
  win: BrowserWindow;
  // Add a folder, and a goal it was used for, to the project registry.
  remember: (path: string, goal?: string) => void;
  // A goal start is underway.
  busy: () => boolean;
  // Mark a goal start.
  starting: (on: boolean) => void;
};
// Version checks and switches, handled by the manager.
export const UPDATES = new Set<ActName>([
  "watch",
  "check",
  "activate",
  "reject",
  "rollback",
  "revert",
  "confirm",
  "cancel",
  "install",
]);
// Still allowed while a new version is being checked or reviewed.
export const UNLOCKED = new Set<ActName>([
  "lane",
  "stop",
  "copy",
  "clear",
  "send",
  "now",
  "toggle",
  "suggest",
  // Switching between home and the work screen changes only what is shown.
  "home",
  "work",
]);
type Handler = (request: Request) => void | Promise<void>;
export function actions(tools: Tools): Partial<Record<ActName, Handler>> {
  const { host, win, busy, remember } = tools;
  const launch = (resume: boolean) => (request: Request) =>
    run(tools, request, resume);
  const send = (now: boolean) => (request: Request) =>
    host.session.send(request.text, now);
  return {
    lane({ raw }) {
      if (busy() || host.session.sending) throw Error("입력 처리 중입니다");
      host.pick(Number(raw));
    },
    "lane-close"({ raw }) {
      if (busy()) throw Error("작업 시작 중입니다");
      host.close(Number(raw));
    },
    // A parallel goal starts the way a new goal does: write it and refine it
    // first, then settle its folder before starting. The new lane opens in
    // the shown lane's folder, or the last chosen one; a shown lane with no
    // folder yet is itself a fresh start.
    "lane-new"() {
      if (busy()) return;
      const path = host.chosen() ? host.root : host.recent()[0];
      if (path) host.spawn(path);
    },
    folder({ raw }) {
      if (host.session.pty || busy()) return;
      // A recent project opens directly; otherwise ask for a folder.
      if (raw && !host.recent().includes(raw))
        throw Error("최근 프로젝트 목록에 없는 폴더입니다");
      const path =
        raw ||
        dialog.showOpenDialogSync(win, {
          title: "프로젝트 폴더 선택",
          buttonLabel: "이 폴더에서 작업",
          defaultPath: host.chosen() ? host.root : undefined,
          properties: ["openDirectory", "createDirectory"],
        })?.[0];
      if (!path) return;
      const real = realpathSync(path);
      host.select(real);
      remember(real);
    },
    start: launch(false),
    resume: launch(true),
    home: () => host.home(),
    work: () => host.work(),
    // Open a home dashboard item, like picking a lane; with resume, its
    // current goal then runs exactly as its own 이어서 실행 button would.
    async open({ extra }) {
      if (busy() || host.session.sending) throw Error("입력 처리 중입니다");
      host.open(extra);
      if ((extra as { resume?: unknown } | undefined)?.resume === true)
        await run(tools, { raw: "", text: "" }, true);
    },
    create() {
      if (busy()) throw Error("입력 처리 중입니다");
      host.create();
    },
    forget: ({ raw }) => host.forget(raw),
    note({ text }) {
      if (text.trim()) host.session.memory.record("decision", text);
    },
    clear: () => host.hush(),
    copy: () => clipboard.writeText(host.session.memory.handoff()),
    stop: () => host.session.stop(),
    toggle: () => host.session.toggleAuto(),
    suggest: () => host.session.toggleSuggest(),
    now: send(true),
    send: send(false),
  };
}
// Start a new goal, or resume the last one. Everything that can fail before
// the CLI starts runs first, so a failed start keeps the previous goal and the
// composer; it never ends without a session or a reason on screen.
async function run(
  { host, win, remember, busy, starting }: Tools,
  { raw, text, extra }: Request,
  resume: boolean,
) {
  const { session, root } = host;
  const { memory } = session;
  const scope = host.scope();
  const assertOwner = (path?: string) => {
    if (host.session !== session || host.scope() !== scope)
      throw Error(
        "작업 창이 바뀌어 시작을 취소했습니다" +
          (path ? " · 준비된 워크트리: " + path : ""),
      );
  };
  if (session.pty || session.running || session.preparing || busy())
    throw Error("실행 중입니다");
  if (!host.chosen()) throw Error("프로젝트 폴더를 먼저 선택하세요");
  starting(true);
  try {
    // No goal starts without agreed completion conditions.
    const agreed = contract(extra);
    const goal = resume ? "" : text.trim();
    // A resumed goal keeps what ran it unless the person picked another.
    const picked = (extra as { provider?: unknown } | undefined)?.provider;
    const provider: Provider =
      resume && picked === undefined ? memory.provider : providerOf(picked);
    const rawTuning = (extra as { tuning?: unknown } | undefined)?.tuning;
    const tuning =
      resume && rawTuning === undefined && memory.provider === provider
        ? memory.tuning
        : tuningFor(provider, rawTuning);
    const agent = agentOf(provider);
    // Before a worktree is made or the composer is emptied. Never another CLI
    // in its place.
    if (goal && !agent.binary()) throw Error(agent.missing);
    if (goal && !agreed.criteria.length)
      throw Error("완료 조건을 하나 이상 정한 뒤 시작하세요");
    // Pushing, merging and releasing change the remote: the person ticks
    // consent for exactly this policy.
    if (
      goal &&
      external(agreed.finish) &&
      (extra as { consent?: unknown } | undefined)?.consent !== agreed.finish
    )
      throw Error(
        "원격 저장소를 바꾸는 마무리 정책은 자동 실행 승인을 체크해야 시작합니다",
      );
    if (goal) {
      // A goal with a wrap-up policy gets its own branch and worktree; the
      // project's checkout is left alone.
      validateRemote(agreed);
      const workspace = agreed.finish
        ? await prepare(
            root,
            memory.task + 1,
            goal,
            agreed.finish,
            async (ws) => {
              if (agreed.tag) await unusedTag(ws, agreed.tag);
              const { response } = await dialog.showMessageBox(win, {
                type: "question",
                message: "검증 통과 후 원격 작업을 실행할까요?",
                detail: [
                  ws.repo + " · " + ws.branch + " → " + ws.base,
                  agreed.finish === "pr" ? "PR 열기" : "PR 열기 및 squash 병합",
                  agreed.tag ? "릴리즈 " + agreed.tag : "",
                  ...agreed.checks,
                ]
                  .filter(Boolean)
                  .join("\n"),
                buttons: ["취소", "승인"],
                defaultId: 0,
                cancelId: 0,
              });
              if (response !== 1) throw Error("원격 작업 승인을 취소했습니다");
            },
          )
        : undefined;
      if (workspace?.repo) workspace.approval = approval(workspace, agreed);
      assertOwner(workspace?.path);
      host.begin(goal, agreed, workspace, provider);
      remember(root, raw);
    }
    if (resume && external(memory.contract.finish)) {
      session.requireApproval();
      if (memory.finished) throw Error("완료된 원격 작업입니다");
      if (memory.publication) {
        const repair =
          repairable(memory.publication) &&
          (
            await dialog.showMessageBox(win, {
              message:
                "멈춘 마무리 확인을 다시 할까요? 기준 브랜치가 바뀌었으면 수정 후 재검증하세요",
              buttons: ["재조회", "수정 후 재검증", "취소"],
              cancelId: 2,
            })
          ).response;
        assertOwner();
        if (repair === 2) return;
        if (repair !== 1) {
          session.resumePublication();
          return;
        }
      }
    }
    const where = session.policy()?.ws.path;
    if (where && !existsSync(where))
      throw Error(
        memory.finished
          ? "마무리 정책으로 끝나 작업 폴더를 정리한 목표입니다. 새 목표를 시작하세요"
          : "목표의 작업 폴더(워크트리)가 없습니다 · " + where,
      );
    if (!memory.goal)
      throw Error("이어서 실행할 목표가 없습니다. 새 목표를 시작하세요");
    if (!agent.binary()) throw Error(agent.missing);
    memory.use(provider, tuning);
    host.resetTerminal();
    await session.open(where ?? root, resume);
  } finally {
    starting(false);
  }
}
