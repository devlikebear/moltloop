import { contextBridge, ipcRenderer } from "electron";
const api = {
  act: (name: string, text?: string) => ipcRenderer.invoke("act", name, text),
  input: (s: string) => ipcRenderer.send("input", s),
  resize: (x: number, y: number) => ipcRenderer.send("resize", x, y),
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
