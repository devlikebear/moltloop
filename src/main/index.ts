import { app, BrowserWindow, ipcMain, dialog, clipboard } from "electron";
import { join, resolve } from "node:path";
import { realpathSync } from "node:fs";
import { createPatch } from "diff";
import { Session } from "./session";
import { Memory } from "./memory";
import { binary, propose } from "./claude";
import { Promotion } from "./promote";
import { evaluate } from "./replay";
import { compose, files, saveImage } from "./attach";
app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1060,
    height: 820,
    minWidth: 800,
    minHeight: 640,
    backgroundColor: "#f6f7f4",
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  const store = app.getPath("userData");
  let root = realpathSync(process.cwd());
  const policy = new Promotion(resolve("src/policy/retry.ts"), store);
  let candidate: { before: string; after: string } | undefined;
  let controller: AbortController | undefined,
    busy = false,
    score = "",
    error = "";
  function emit(name: string, data: unknown) {
    if (!win.isDestroyed()) win.webContents.send(name, data);
  }
  function refresh() {
    emit("state", {
      root,
      home: root === realpathSync(process.cwd()),
      status: session.status,
      active: !!session.pty,
      auto: session.auto,
      count: session.count,
      goal: session.memory.goal,
      history: session.memory.history(),
      installed: !!binary,
      error,
      busy,
      score,
      diff: candidate
        ? createPatch("retry.ts", candidate.before, candidate.after)
        : "",
      undo: policy.available,
    });
  }
  const create = () =>
    new Session(new Memory(store, root), refresh, (s) => emit("output", s));
  let session = create();
  async function demo(action: string) {
    if (busy || session.pty) throw Error("진행 중인 작업을 먼저 종료하세요");
    busy = true;
    refresh();
    try {
      if (action === "undo") {
        policy.undo();
        score = "복원 완료";
        return;
      }
      if (action === "apply" && candidate) {
        policy.apply(candidate.before, candidate.after);
        try {
          if (!(await evaluate(policy.read())).valid)
            throw Error("재검증 실패");
        } catch (e) {
          policy.undo();
          throw e;
        }
        candidate = undefined;
        score = "적용 완료 · 4/4";
        session.memory.record("verification", score);
        return;
      }
      if (action === "discard") {
        candidate = undefined;
        score = "폐기 완료";
        return;
      }
      const before = policy.read();
      const baseline = await evaluate(before);
      score = baseline.score + "/4";
      if (baseline.valid || action === "score") return;
      controller = new AbortController();
      score += " · Claude 수정 중";
      refresh();
      const after = await propose(before, controller.signal);
      const report = await evaluate(after);
      if (controller.signal.aborted || !report.valid)
        throw Error("수정안이 모든 검증을 통과하지 못했습니다");
      candidate = { before, after };
      score = baseline.score + "/4 → 4/4 · 회귀 없음";
      session.memory.record("verification", score);
    } finally {
      controller = undefined;
      busy = false;
    }
  }
  ipcMain.handle(
    "pick",
    () =>
      dialog.showOpenDialogSync(win, {
        properties: ["openFile", "multiSelections"],
      }) ?? [],
  );
  ipcMain.handle("paste", (_, bytes: Uint8Array, type: string) =>
    saveImage(join(store, "attachments"), bytes, type),
  );
  ipcMain.handle("act", async (_, name: string, raw = "", paths?: string[]) => {
    try {
      error = "";
      const text = compose(raw, files(paths));
      switch (name) {
        case "folder":
          if (!session.pty && !busy) {
            const path = dialog.showOpenDialogSync(win, {
              properties: ["openDirectory"],
            })?.[0];
            if (path) {
              root = realpathSync(path);
              session = create();
            }
          }
          break;
        case "start":
        case "resume":
          if (!session.pty && !busy) {
            busy = true;
            refresh();
            try {
              if (name === "start" && text.trim())
                session.memory.start(text.trim());
              await session.loadPolicy(policy.read());
              if (session.memory.goal)
                await session.open(root, name === "resume");
            } finally {
              busy = false;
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
          session.pty?.kill();
          controller?.abort();
          break;
        case "toggle":
          if (!session.auto) {
            session.send(
              "Continue the current goal and verify remaining work.",
              false,
            );
            session.count = 0;
          }
          session.auto = !session.auto;
          break;
        case "now":
        case "send":
          session.send(text, name === "now");
          break;
        case "score":
        case "fix":
        case "apply":
        case "discard":
        case "undo":
          if (root === realpathSync(process.cwd())) await demo(name);
          break;
      }
    } catch (e) {
      error = String(e);
      if (controller === undefined && score.includes("수정 중"))
        score = "수정 중단";
    }
    refresh();
  });
  ipcMain.on("input", (_, s) => session.pty?.write(s));
  ipcMain.on("resize", (_, x, y) => session.pty?.resize(x, y));
  win.on("closed", () => {
    session.pty?.kill();
    controller?.abort();
    app.quit();
  });
  if (process.env.ELECTRON_RENDERER_URL)
    win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else win.loadFile(join(import.meta.dirname, "../renderer/index.html"));
});
