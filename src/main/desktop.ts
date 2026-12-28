import { tuningFor } from "../models";
import { catalog } from "./codex";
import { BrowserWindow, dialog, nativeTheme } from "electron";
import { join } from "node:path";
import { background, keepOff } from "./background";
import { agentOf } from "./provider";
import { actions, UNLOCKED, UPDATES } from "./actions";
import { compose, files, saveImage } from "./attach";
import { refine, turns } from "./refine";
import { epicRefined, refinePrompt, refineSchema } from "./epic-ask";
import { EPIC_LIMITS, type EpicDraft } from "../epic";
import { tmpdir } from "node:os";
import { existsSync, realpathSync } from "node:fs";
import { Projects, apply, choice, askWith, suggest } from "./projects";
import {
  assertScope,
  contract,
  providerOf,
  type ActName,
  type EpicAction,
  type WindowDetails,
} from "../shared";
import type { Host } from "./index";
export const sourceHashes = __SOURCE_HASHES__;
export const build = __BUILD_ID__;
export function open(host: Host, store: string) {
  const codexCatalog = catalog();
  const win = new BrowserWindow({
    show: false,
    width: 1240,
    height: 840,
    minWidth: 840,
    minHeight: 670,
    // The window's own bar carries the traffic lights; see .drag in the CSS.
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 18 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#121a16" : "#f4f6f2",
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (background()) keepOff(win);
  const ipc = win.webContents.ipc;
  const refresh = () => host.refresh();
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  // Closing the window, or quitting, ends every running session.
  win.on("close", (e) => {
    if (!host.owns(win) || !host.running()) return;
    const answer = dialog.showMessageBoxSync(win, {
      type: "warning",
      message: "실행 중인 작업이 있습니다",
      detail:
        "지금 닫으면 실행 중인 세션이 모두 종료됩니다. 기록은 남아 다음에 이어서 실행할 수 있습니다.",
      buttons: ["모두 종료하고 닫기", "취소"],
      defaultId: 1,
      cancelId: 1,
    });
    if (answer === 1) e.preventDefault();
  });
  let error = "";
  // A goal start is underway.
  let starting = false;
  const isBusy = () => starting;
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
      provider: unknown,
      tuning: unknown,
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
          providerOf(provider),
          tuningFor(providerOf(provider), tuning),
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
        const p = (payload ?? {}) as {
          goal?: unknown;
          provider?: unknown;
          tuning?: unknown;
        };
        matching?.abort();
        const job = new AbortController();
        matching = job;
        try {
          return await suggest(
            clip(p.goal, 4000),
            projects.list(),
            askWith(
              providerOf(p.provider),
              tuningFor(providerOf(p.provider), p.tuning),
            ),
            job.signal,
          );
        } finally {
          if (matching === job) matching = undefined;
        }
      }
      if (action === "use") {
        const p = (payload ?? {}) as {
          choice?: unknown;
          goal?: unknown;
          provider?: unknown;
          tuning?: unknown;
        };
        const selected = providerOf(p.provider);
        const models =
          p.provider === undefined || p.tuning === undefined
            ? undefined
            : { [selected]: tuningFor(selected, p.tuning) };
        const goal = clip(p.goal, 8000);
        const project = apply(projects, choice(p.choice));
        if (goal.trim()) projects.touch(project.root, goal);
        host.project(
          project.root,
          goal,
          p.provider === undefined ? undefined : selected,
          models,
        );
        return project;
      }
      throw Error("알 수 없는 프로젝트 요청입니다");
    },
  );
  ipc.on("project-cancel", () => matching?.abort());
  ipc.on("input", (_, s, key) => {
    if (host.owns(win) && key === host.scope()) {
      if (host.session.locked) {
        if (s === "\x1b" || s === "\x03") host.session.halt();
        return;
      }
      host.session.typed(s);
      host.session.pty?.write(s);
    }
  });
  ipc.on("resize", (_, x, y, key) => {
    if (host.owns(win) && key === host.scope()) host.session.pty?.resize(x, y);
  });
  // Home dashboard: the work of every chosen folder, read on request, and
  // one finished task's record, read without restarting it.
  ipc.handle("dashboard", (_, action: string, payload: unknown) => {
    if (action === "list") return host.board();
    if (action === "record") return host.record(payload);
    throw Error("알 수 없는 홈 요청입니다");
  });
  // Epics: the one being written, its approval, and the controls of those
  // that run. Decisions of the orchestrator never pass through here.
  const clean = (raw: unknown): EpicDraft => {
    const d = (raw ?? {}) as Partial<EpicDraft>;
    const provider = providerOf(d.provider);
    return {
      goal: clip(d.goal, 8000),
      folders: (Array.isArray(d.folders) ? d.folders : [])
        .slice(0, EPIC_LIMITS.folders)
        .map((f) => ({
          root: clip(f?.root, 4000),
          role: clip(f?.role, 500),
          checks: clip(f?.checks, 6000),
        })),
      criteria: clip(d.criteria, 12000),
      allow: clip(d.allow, 8000),
      parallel: Number(d.parallel),
      finish: d.finish === "local" ? "local" : "off",
      provider,
      tuning: tuningFor(provider, d.tuning),
      chat: Array.isArray(d.chat) ? d.chat.slice(-40) : [],
      answer: clip(d.answer, 8000),
    };
  };
  const refineEpic = async (draft: EpicDraft) => {
    for (const path of host.recent()) remember(path);
    const list = projects.list().filter((p) => existsSync(p.root));
    const chat = turns(draft.chat);
    const roots = draft.folders.map((f) => f.root).filter(existsSync);
    refining?.abort();
    const job = new AbortController();
    refining = job;
    try {
      const out = await agentOf(draft.provider).ask({
        tuning: draft.tuning,
        prompt: refinePrompt(chat, draft, list),
        schema: refineSchema,
        cwd: roots[0] ?? tmpdir(),
        dirs: roots.slice(1),
        read: true,
        signal: job.signal,
        timeout: 300000,
        cancelMessage: "구체화를 취소했습니다",
      });
      return epicRefined(out, [...roots, ...list.map((p) => p.root)]);
    } finally {
      if (refining === job) refining = undefined;
    }
  };
  ipc.handle("epic", async (_, action: EpicAction, payload: unknown) => {
    if (!host.owns(win)) throw Error("미리보기에서는 실행할 수 없습니다");
    const p = (payload ?? {}) as Record<string, unknown>;
    const id = clip(p.id, 100);
    // Starting sessions waits for a version check; ending them does not.
    if ((action === "start" || action === "resume") && host.locked())
      throw Error("버전 검증을 먼저 마무리하세요");
    try {
      switch (action) {
        case "show":
          return host.showEpic(id);
        case "draft":
          return host.writeEpic(clean(p.draft));
        case "projects":
          for (const path of host.recent()) remember(path);
          return projects.list().filter((p) => existsSync(p.root));
        case "folder": {
          const path = dialog.showOpenDialogSync(win, {
            title: "참여 폴더 선택",
            buttonLabel: "에픽에 추가",
            properties: ["openDirectory", "createDirectory"],
          })?.[0];
          return path && projects.register(realpathSync(path));
        }
        case "refine":
          return await refineEpic(clean(p.draft));
        case "review":
          return host.reviewEpic(clean(p.draft));
        case "start":
          return host.startEpic(clean(p.draft), p.approval, p.trust);
        case "pause":
          return await host.epics.pause(id);
        case "resume":
          return host.epics.resume(id, clip(p.text, 4000));
        case "stop":
          return await host.epics.stop(id);
        case "task":
          return host.openTask(id, clip(p.task, 100));
        default:
          throw Error("알 수 없는 에픽 요청입니다");
      }
    } finally {
      // Typing changes nothing else on screen.
      if (action !== "draft") refresh();
    }
  });
  // The project's recorded events, read only while its drawer is open.
  ipc.handle("history", (_, key: string) => {
    assertScope(key, host.scope());
    return host.session.memory.timeline();
  });
  const handlers = actions({
    host,
    win,
    remember,
    busy: isBusy,
    starting(on) {
      starting = on;
      if (on) refresh();
    },
  });
  async function act(
    name: ActName,
    raw: string,
    paths?: string[],
    key?: string,
    extra?: unknown,
  ) {
    // A window (re)mounts after every scope change and reports init and
    // ready: those keep the last error on screen.
    if (name === "init") return host.init(win);
    if (name === "ready") return host.ready(win, raw);
    error = "";
    const previewing = host.isPreview(win) && UPDATES.has(name);
    if (!previewing && !host.owns(win))
      throw Error("미리보기에서는 실행할 수 없습니다");
    assertScope(key, host.scope());
    if (UPDATES.has(name)) {
      if (previewing && name !== "activate" && name !== "reject")
        throw Error("미리보기에서는 실행할 수 없습니다");
      return host.update(name);
    }
    if (host.locked() && !UNLOCKED.has(name))
      throw Error("버전 검증을 먼저 마무리하세요");
    await handlers[name]?.({ raw, text: compose(raw, files(paths)), extra });
  }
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
        await act(name, raw, paths, key, extra);
        return true;
      } catch (e) {
        // The message alone: this is shown to the person.
        error = e instanceof Error ? e.message : String(e);
        return false;
      } finally {
        refresh();
      }
    },
  );
  win.once("closed", () => {
    refining?.abort();
    matching?.abort();
  });
  return {
    win,
    build,
    // Work of this window that closing it would lose.
    engaged: (): boolean => starting || !!refining || !!matching,
    load: () =>
      win.loadFile(join(import.meta.dirname, "../renderer/index.html")),
    details: (): WindowDetails => ({
      codexCatalog,
      installed: {
        claude: !!agentOf("claude").binary(),
        codex: !!agentOf("codex").binary(),
      },
      error,
      busy: isBusy(),
    }),
  };
}
