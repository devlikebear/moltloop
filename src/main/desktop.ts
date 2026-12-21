import { BrowserWindow, dialog, clipboard } from "electron";
import { join, resolve } from "node:path";
import { existsSync, realpathSync } from "node:fs";
import { binary, MISSING } from "./claude";
import { Promotion } from "./promote";
import { PolicyLab } from "./demo";
import { compose, files, saveImage } from "./attach";
import { refine, turns } from "./refine";
import { external, prepare } from "./finish";
import { Projects, apply, choice, claudeAsk, suggest } from "./projects";
import {
  assertScope,
  contract,
  type ActName,
  type TaskAction,
  type WindowDetails,
} from "../shared";
import type { Host } from "./index";
export const sourceHashes = __SOURCE_HASHES__;
export const build = __BUILD_ID__;
export function open(host: Host, store: string) {
  const win = new BrowserWindow({
    show: false,
    width: 1100,
    height: 840,
    minWidth: 840,
    minHeight: 670,
    backgroundColor: "#f6f7f4",
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const ipc = win.webContents.ipc;
  const refresh = () => host.refresh();
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  const policy = new Promotion(resolve("src/policy/retry.ts"), store);
  // The policy file exists only in the app's own source checkout; a packaged
  // app runs the policy it was built with.
  const rules = () =>
    existsSync(policy.path) ? policy.read() : __POLICY_SOURCE__;
  let error = "";
  // A goal start is underway; it keeps the policy experiment out.
  let starting = false;
  const lab: PolicyLab = new PolicyLab(policy, {
    running: () => host.running() || starting,
    record: (text) => host.session.memory.record("verification", text),
    refresh,
  });

  const isBusy = () => starting || lab.busy;
  ipc.handle(
    "pick",
    () =>
      dialog.showOpenDialogSync(win, {
        properties: ["openFile", "multiSelections"],
      }) ?? [],
  );
  ipc.handle("paste", (_, bytes: Uint8Array, type: string) =>
    saveImage(join(store, "attachments"), bytes, type),
  );
  ipc.on("draft", (_, key, data) => host.draft(win, key, data));
  // Goal refinement runs beside the session, one request per window.
  let refining: AbortController | undefined;
  ipc.handle(
    "refine",
    async (
      _,
      key: string,
      chat: unknown,
      draft: unknown,
      paths: unknown,
      terms: unknown,
    ) => {
      if (!host.owns(win)) throw Error("미리보기에서는 실행할 수 없습니다");
      assertScope(key, host.scope());
      if (host.session.pty) throw Error("실행 중인 목표가 있습니다");
      if (!host.chosen()) throw Error("프로젝트 폴더를 먼저 선택하세요");
      refining?.abort();
      const job = new AbortController();
      refining = job;
      try {
        return await refine(
          host.root,
          turns(chat),
          typeof draft === "string" ? draft.slice(0, 8000) : "",
          files(paths),
          job.signal,
          contract(terms),
        );
      } finally {
        if (refining === job) refining = undefined;
      }
    },
  );
  ipc.on("refine-cancel", () => refining?.abort());
  // Project registry: names and recent goals of the folders the person chose,
  // used to suggest a folder for a goal. suggest only proposes; use applies
  // the person's confirmed choice (creating a folder only for kind "new").
  const projects = new Projects();
  const remember = (path: string, goal = "") => {
    try {
      projects.register(path);
      if (goal.trim()) projects.touch(path, goal);
    } catch {}
  };
  let matching: AbortController | undefined;
  const clip = (v: unknown, max: number) =>
    typeof v === "string" ? v.slice(0, max) : "";
  ipc.handle(
    "project",
    async (_, action: string, key: string, payload: unknown) => {
      if (!host.owns(win)) throw Error("미리보기에서는 실행할 수 없습니다");
      assertScope(key, host.scope());
      if (action === "list")
        return { list: projects.list(), base: projects.base };
      if (host.locked()) throw Error("버전 검증을 먼저 마무리하세요");
      if (host.session.pty || isBusy())
        throw Error("실행 중인 목표가 있습니다");
      if (action === "suggest") {
        // Every recent folder is a candidate, registered or not.
        for (const path of host.recent()) remember(path);
        matching?.abort();
        const job = new AbortController();
        matching = job;
        try {
          return await suggest(
            clip(payload, 4000),
            projects.list(),
            claudeAsk,
            job.signal,
          );
        } finally {
          if (matching === job) matching = undefined;
        }
      }
      if (action === "use") {
        const p = (payload ?? {}) as { choice?: unknown; goal?: unknown };
        const goal = clip(p.goal, 8000);
        const project = apply(projects, choice(p.choice));
        if (goal.trim()) projects.touch(project.root, goal);
        host.project(project.root, goal);
        return project;
      }
      throw Error("알 수 없는 프로젝트 요청입니다");
    },
  );
  ipc.on("project-cancel", () => matching?.abort());
  // Dashboard: list, open, archive, restore and delete tasks. Delete asks the
  // person in a native dialog first; main refuses running tasks either way.
  ipc.handle("tasks", (_, action: TaskAction, key: unknown) => {
    if (!host.owns(win)) throw Error("미리보기에서는 실행할 수 없습니다");
    if (action !== "list") {
      if (host.locked()) throw Error("버전 검증을 먼저 마무리하세요");
      if (isBusy() || host.session.sending) throw Error("입력 처리 중입니다");
    }
    try {
      return host.tasks(
        action,
        key,
        (task) =>
          dialog.showMessageBoxSync(win, {
            type: "warning",
            buttons: ["삭제", "취소"],
            defaultId: 1,
            cancelId: 1,
            message: "이 작업을 삭제할까요?",
            detail:
              task.name +
              " · " +
              task.goal.slice(0, 200) +
              "\n\n이 작업의 기억 기록과 보관 표시를 지웁니다. 프로젝트 폴더의 파일, git 브랜치, worktree는 그대로 둡니다.",
          }) === 0,
      );
    } finally {
      if (action !== "list") refresh();
    }
  });
  ipc.on("input", (_, s, key) => {
    if (host.owns(win) && key === host.scope()) {
      host.session.typed(s);
      host.session.pty?.write(s);
    }
  });
  ipc.on("resize", (_, x, y, key) => {
    if (host.owns(win) && key === host.scope()) host.session.pty?.resize(x, y);
  });
  ipc.handle(
    "act",
    async (
      _,
      name: ActName,
      raw = "",
      paths?: string[],
      key?: string,
      extra?: unknown,
    ) => {
      try {
        // A window (re)mounts after every scope change and reports init and
        // ready: those keep the last error on screen.
        if (name === "init") {
          host.init(win);
          return true;
        }
        if (name === "ready") {
          host.ready(win, raw);
          return true;
        }
        error = "";
        if (host.isPreview(win) && ["activate", "reject"].includes(name)) {
          assertScope(key, host.scope());
          await host.update(name);
          return true;
        }
        if (!host.owns(win)) throw Error("미리보기에서는 실행할 수 없습니다");
        const { session, root } = host;
        assertScope(key, host.scope());
        if (
          [
            "watch",
            "check",
            "activate",
            "reject",
            "rollback",
            "confirm",
            "cancel",
          ].includes(name)
        ) {
          if (lab.pending) throw Error("정책 실험을 먼저 마무리하세요");
          await host.update(name);
          return true;
        }
        if (
          host.locked() &&
          ![
            "lane",
            "stop",
            "copy",
            "clear",
            "send",
            "now",
            "toggle",
            "suggest",
            "home",
            "work",
          ].includes(name)
        )
          throw Error("버전 검증을 먼저 마무리하세요");
        const text = compose(raw, files(paths));
        switch (name) {
          case "lane":
            if (isBusy() || session.sending) throw Error("입력 처리 중입니다");
            host.pick(Number(raw));
            break;
          case "home":
            host.home();
            break;
          case "work":
            host.show();
            break;
          case "lane-close":
            host.close(Number(raw));
            break;
          case "lane-new":
            // A parallel goal starts the way a new goal does: write it and
            // refine it first, then settle its folder before starting. The
            // new lane opens in the shown lane's folder, or the last chosen
            // one; a shown lane with no folder yet is itself a fresh start.
            if (!isBusy()) {
              const path = host.chosen() ? root : host.recent()[0];
              if (path) host.spawn(path);
            }
            break;
          case "folder":
            if (!session.pty && !isBusy()) {
              // A recent project opens directly; otherwise ask for a folder.
              if (raw && !host.recent().includes(raw))
                throw Error("최근 프로젝트 목록에 없는 폴더입니다");
              const path =
                raw ||
                dialog.showOpenDialogSync(win, {
                  title: "프로젝트 폴더 선택",
                  buttonLabel: "이 폴더에서 작업",
                  defaultPath: host.chosen() ? root : undefined,
                  properties: ["openDirectory", "createDirectory"],
                })?.[0];
              if (path) {
                const real = realpathSync(path);
                host.select(real);
                remember(real);
              }
            }
            break;
          case "start":
          case "resume":
            if (session.pty || isBusy()) throw Error("실행 중입니다");
            if (!host.chosen()) throw Error("프로젝트 폴더를 먼저 선택하세요");
            {
              starting = true;
              refresh();
              try {
                // No goal starts without agreed completion conditions.
                const agreed = contract(extra);
                const fresh = name === "start" && !!text.trim();
                if (fresh && !agreed.criteria.length)
                  throw Error("완료 조건을 하나 이상 정한 뒤 시작하세요");
                // Pushing, merging and releasing change the remote: the
                // person ticks consent for exactly this policy.
                if (
                  fresh &&
                  external(agreed.finish) &&
                  (extra as { consent?: unknown } | undefined)?.consent !==
                    agreed.finish
                )
                  throw Error(
                    "원격 저장소를 바꾸는 마무리 정책은 자동 실행 승인을 체크해야 시작합니다",
                  );
                // Everything that can fail before Claude starts runs first, so
                // a failed start keeps the previous goal and the composer.
                await session.loadPolicy(rules());
                // A goal with a wrap-up policy gets its own branch and
                // worktree; the project's checkout is left alone.
                const workspace =
                  fresh && agreed.finish
                    ? await prepare(
                        root,
                        session.memory.task + 1,
                        text.trim(),
                        agreed.finish,
                      )
                    : undefined;
                if (fresh) {
                  session.memory.start(text.trim(), agreed, workspace);
                  host.choose(root);
                  remember(root, raw);
                }
                const where = session.policy()?.ws;
                if (where && !existsSync(where.path))
                  throw Error(
                    session.memory.finished
                      ? "마무리 정책으로 끝나 작업 폴더를 정리한 목표입니다. 새 목표를 시작하세요"
                      : "목표의 작업 폴더(워크트리)가 없습니다 · " + where.path,
                  );
                // Never end without a session or a reason on screen.
                if (!session.memory.goal)
                  throw Error(
                    "이어서 실행할 목표가 없습니다. 새 목표를 시작하세요",
                  );
                if (!binary) throw Error(MISSING);
                host.resetTerminal();
                await session.open(where?.path ?? root, name === "resume");
              } finally {
                starting = false;
              }
            }
            break;
          case "note":
            if (text.trim()) session.memory.record("decision", text);
            break;
          case "copy":
            clipboard.writeText(session.memory.handoff());
            break;
          case "stop":
            session.auto = false;
            session.halt();
            session.pty?.kill();
            lab.abort();
            break;
          case "toggle":
            if (!session.auto) {
              await session.send(
                "Continue the current goal and verify remaining work.",
                false,
              );
              session.count = 0;
            } else session.cancel();
            session.auto = !session.auto;
            break;
          case "suggest":
            session.suggest = !session.suggest;
            if (!session.suggest) session.cancel();
            break;
          case "now":
          case "send":
            await session.send(text, name === "now");
            break;
          case "score":
          case "fix":
          case "apply":
          case "discard":
          case "undo":
            if (root === realpathSync(process.cwd())) await lab.run(name);
            break;
        }

        return true;
      } catch (e) {
        error = String(e);
        return false;
      } finally {
        refresh();
      }
    },
  );
  win.once("closed", () => {
    lab.abort();
    refining?.abort();
    matching?.abort();
  });
  return {
    win,
    build,
    load: () =>
      win.loadFile(join(import.meta.dirname, "../renderer/index.html")),
    details: (): WindowDetails => ({
      installed: !!binary,
      error,
      busy: isBusy(),
      score: lab.score,
      diff: lab.diff(),
      undo: policy.available,
    }),
  };
}
