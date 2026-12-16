import { contextBridge, ipcRenderer, webUtils } from "electron";
const api = {
  act: (name: string, text?: string, files?: string[]) =>
    ipcRenderer.invoke("act", name, text, files),
  input: (s: string) => ipcRenderer.send("input", s),
  resize: (x: number, y: number) => ipcRenderer.send("resize", x, y),
  pick: (): Promise<string[]> => ipcRenderer.invoke("pick"),
  paste: async (file: File): Promise<string> =>
    ipcRenderer.invoke(
      "paste",
      new Uint8Array(await file.arrayBuffer()),
      file.type,
    ),
  pathOf: (file: File) => webUtils.getPathForFile(file),
  listen: (name: "output" | "state", callback: (data: any) => void) => {
    if (name === "output" || name === "state")
      ipcRenderer.on(name, (_, data) => callback(data));
  },
};
contextBridge.exposeInMainWorld("loop", api);
declare global {
  interface Window {
    loop: typeof api;
  }
}
