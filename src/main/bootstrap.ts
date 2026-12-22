import { app, nativeImage } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Host, Router } from "./index";
import { repair } from "./path";
import { background, stayBack } from "./background";

if (background()) stayBack(app);
const ready = repair(process.env);
app.whenReady().then(async () => {
  // In development the bundle carries Electron's icon; show Moltloop's in the Dock.
  const icon = join(app.getAppPath(), "build", "icon.png");
  if (
    process.platform === "darwin" &&
    !app.isPackaged &&
    !background() &&
    existsSync(icon)
  )
    app.dock?.setIcon(nativeImage.createFromPath(icon));
  // Loaded only now: the Claude path is looked up in PATH on import.
  await ready;
  const { supervisor } = await import("./index");
  let current!: Host;
  // This object outlives the windows and the manager that created them.
  // Every IPC access resolves against the current owner, including after rollback.
  const router: Router = {
    host: new Proxy({} as Host, {
      get: (_, name) => Reflect.get(current, name),
    }),
    bind(next) {
      next.connect();
      current = next;
    },
  };
  router.bind(supervisor(app.getPath("userData"), router));
  app.on("will-quit", () => current.shutdown());
  await current.start();
});
