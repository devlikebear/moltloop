import type { Tuning } from "../models";
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { EpicDraft, EpicRefined, EpicTerms } from "../epic";
import type {
  EpicAction,
  ActName,
  AppState,
  Board,
  BoardRecord,
  BoardTarget,
  Draft,
  HistoryEntry,
  MenuCommand,
  Output,
  ProjectChoice,
  ProjectList,
  ProjectSuggestion,
  ProjectSummary,
  Provider,
  RefineResult,
  RefineTerms,
  Turn,
} from "../shared";
function project(action: "list", scope: string): Promise<ProjectList>;
function project(
  action: "suggest",
  scope: string,
  payload: { goal: string; provider: Provider; tuning: Tuning },
): Promise<ProjectSuggestion>;
function project(
  action: "use",
  scope: string,
  // provider: only one the person picked; without it the project's default.
  payload: {
    choice: ProjectChoice;
    goal: string;
    provider?: Provider;
    tuning?: Tuning;
  },
): Promise<ProjectSummary>;
function project(action: string, scope: string, payload?: unknown) {
  return ipcRenderer.invoke("project", action, scope, payload);
}
function dashboard(action: "list"): Promise<Board>;
function dashboard(action: "record", target: BoardTarget): Promise<BoardRecord>;
function dashboard(action: string, payload?: unknown) {
  return ipcRenderer.invoke("dashboard", action, payload);
}
type EpicCalls = Pick<
  {
    show: [{ id: string }, void];
    draft: [{ draft: EpicDraft }, void];
    projects: [undefined, ProjectSummary[]];
    folder: [undefined, ProjectSummary | undefined];
    refine: [{ draft: EpicDraft }, EpicRefined];
    review: [
      { draft: EpicDraft },
      { terms: EpicTerms; approval: string; claude: boolean; codex: boolean },
    ];
    start: [{ draft: EpicDraft; approval: string; trust: boolean }, void];
    pause: [{ id: string }, void];
    resume: [{ id: string; text: string }, void];
    stop: [{ id: string }, void];
    task: [{ id: string; task: string }, BoardTarget | undefined];
  },
  EpicAction
>;
// The payload main sends on each channel.
type Events = { output: Output; state: AppState; menu: MenuCommand };
const CHANNELS: (keyof Events)[] = ["output", "state", "menu"];
function listen<K extends keyof Events>(
  name: K,
  callback: (data: Events[K]) => void,
) {
  if (!CHANNELS.includes(name)) throw Error("unknown event");
  const handler = (_: unknown, data: Events[K]) => callback(data);
  ipcRenderer.on(name, handler);
  return () => void ipcRenderer.removeListener(name, handler);
}
const api = {
  build: __BUILD_ID__,
  act: (
    name: ActName,
    text?: string,
    files?: string[],
    scope?: string,
    extra?: unknown,
  ): Promise<boolean> =>
    ipcRenderer.invoke("act", name, text, files, scope, extra),
  draft: (scope: string, value: Draft) =>
    ipcRenderer.send("draft", scope, value),
  input: (s: string, key: string) => ipcRenderer.send("input", s, key),
  resize: (x: number, y: number, key: string) =>
    ipcRenderer.send("resize", x, y, key),
  pick: (): Promise<string[]> => ipcRenderer.invoke("pick"),
  refine: (
    scope: string,
    chat: Pick<Turn, "role" | "text">[],
    draft: string,
    files: string[],
    terms: RefineTerms,
    provider: Provider,
    tuning: Tuning,
  ): Promise<RefineResult> =>
    ipcRenderer.invoke(
      "refine",
      scope,
      chat,
      draft,
      files,
      terms,
      provider,
      tuning,
    ),
  refineCancel: () => ipcRenderer.send("refine-cancel"),
  history: (scope: string): Promise<HistoryEntry[]> =>
    ipcRenderer.invoke("history", scope),
  project,
  dashboard,
  epic: <K extends EpicAction>(
    action: K,
    payload?: EpicCalls[K][0],
  ): Promise<EpicCalls[K][1]> => ipcRenderer.invoke("epic", action, payload),
  projectCancel: () => ipcRenderer.send("project-cancel"),
  paste: async (file: File): Promise<string> =>
    ipcRenderer.invoke(
      "paste",
      new Uint8Array(await file.arrayBuffer()),
      file.type,
    ),
  pathOf: (file: File) => webUtils.getPathForFile(file),
  listen,
};
contextBridge.exposeInMainWorld("loop", api);
declare global {
  interface Window {
    loop: typeof api;
  }
}
