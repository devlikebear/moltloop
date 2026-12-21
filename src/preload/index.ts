import { contextBridge, ipcRenderer, webUtils } from "electron";
import type {
  ActName,
  AppState,
  DashboardTask,
  Draft,
  ProjectChoice,
  ProjectList,
  ProjectSuggestion,
  ProjectSummary,
  RefineResult,
  RefineTerms,
  Turn,
} from "../shared";
function tasks(action: "list"): Promise<DashboardTask[]>;
function tasks(
  action: "open" | "archive" | "restore" | "remove",
  key: string,
): Promise<boolean>;
function tasks(action: string, key?: string) {
  return ipcRenderer.invoke("tasks", action, key);
}
function project(action: "list", scope: string): Promise<ProjectList>;
function project(
  action: "suggest",
  scope: string,
  goal: string,
): Promise<ProjectSuggestion>;
function project(
  action: "use",
  scope: string,
  payload: { choice: ProjectChoice; goal: string },
): Promise<ProjectSummary>;
function project(action: string, scope: string, payload?: unknown) {
  return ipcRenderer.invoke("project", action, scope, payload);
}
function listen(name: "output", callback: (data: string) => void): () => void;
function listen(name: "state", callback: (data: AppState) => void): () => void;
function listen(
  name: "output" | "state",
  callback: ((data: string) => void) | ((data: AppState) => void),
) {
  if (name !== "output" && name !== "state") throw Error("unknown event");
  // The overloads pair each channel with its payload; main sends exactly
  // that payload on that channel.
  const deliver = callback as (data: unknown) => void;
  const handler = (_: unknown, data: unknown) => deliver(data);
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
  ): Promise<RefineResult> =>
    ipcRenderer.invoke("refine", scope, chat, draft, files, terms),
  refineCancel: () => ipcRenderer.send("refine-cancel"),
  project,
  tasks,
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
