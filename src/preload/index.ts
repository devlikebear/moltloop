import { contextBridge, ipcRenderer, webUtils } from "electron";
const api = {
  build: __BUILD_ID__,
  act: (
    name: string,
    text?: string,
    files?: string[],
    scope?: string,
    extra?: unknown,
  ) => ipcRenderer.invoke("act", name, text, files, scope, extra),
  draft: (scope: string, value: unknown) =>
    ipcRenderer.send("draft", scope, value),
  input: (s: string, key: string) => ipcRenderer.send("input", s, key),
  resize: (x: number, y: number, key: string) =>
    ipcRenderer.send("resize", x, y, key),
  pick: (): Promise<string[]> => ipcRenderer.invoke("pick"),
  refine: (
    scope: string,
    chat: { role: string; text: string }[],
    draft: string,
    files: string[],
    terms: {
      criteria: string[];
      checks: string[];
      allow: string[];
      finish?: string;
    },
  ): Promise<{
    reply: string;
    goal: string;
    criteria: string[];
    checks: string[];
    allow: string[];
    finish: string;
    ready: boolean;
  }> => ipcRenderer.invoke("refine", scope, chat, draft, files, terms),
  refineCancel: () => ipcRenderer.send("refine-cancel"),
  project: (action: string, scope: string, payload?: unknown) =>
    ipcRenderer.invoke("project", action, scope, payload),
  projectCancel: () => ipcRenderer.send("project-cancel"),
  paste: async (file: File): Promise<string> =>
    ipcRenderer.invoke(
      "paste",
      new Uint8Array(await file.arrayBuffer()),
      file.type,
    ),
  pathOf: (file: File) => webUtils.getPathForFile(file),
  listen: (name: "output" | "state", callback: (data: any) => void) => {
    if (name !== "output" && name !== "state") throw Error("unknown event");
    const handler = (_: unknown, data: unknown) => callback(data);
    ipcRenderer.on(name, handler);
    return () => void ipcRenderer.removeListener(name, handler);
  },
};
contextBridge.exposeInMainWorld("loop", api);
declare global {
  interface Window {
    loop: typeof api;
  }
}
