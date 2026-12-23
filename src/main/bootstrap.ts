import { app, nativeImage } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Host, Router } from "./index";
import { repair } from "./path";
import { background, stayBack } from "./background";
import { Kept } from "./kept";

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
  // Nothing runs a command before the PATH is complete (see path.ts).
  await ready;
  // An installed app starts the version applied last. In development every
  // launch builds the source, so there is nothing to keep.
  const store = app.getPath("userData");
  const kept = app.isPackaged
    ? new Kept(
        store,
        __BUILD_ID__,
        join(process.resourcesPath, "app.asar.unpacked", "node_modules"),
      )
    : undefined;
  const { dir, reason } = kept?.begin() ?? {};
  try {
    await open(store, dir, kept, reason);
    if (dir) kept?.started();
  } catch (e) {
    if (!dir) throw e;
    // Still marked as starting: the next launch opens the installed version
    // and says why.
    console.error(e);
    app.relaunch();
    app.exit(1);
  }
});
async function open(
  store: string,
  dir: string | undefined,
  kept: Kept | undefined,
  notice: string | undefined,
) {
  const { supervisor }: typeof import("./index") = dir
    ? await import(
        /* @vite-ignore */ pathToFileURL(join(dir, "out/main/manager.js")).href
      )
    : await import("./index");
  let current!: Host;
  // This object outlives the windows and the manager that created them.
  // Every IPC access resolves against the current owner, including after rollback.
  const router: Router = {
    kept,
    notice,
    host: new Proxy({} as Host, {
      get: (_, name) => Reflect.get(current, name),
    }),
    bind(next) {
      next.connect();
      current = next;
    },
  };
  router.bind(supervisor(store, router));
  app.on("will-quit", () => current.shutdown());
  await current.start();
}
