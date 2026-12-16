import { app } from "electron";
import { supervisor, type Host, type Router } from "./index";

// This object outlives the windows and the manager that created them.
// Every IPC access resolves against the current owner, including after rollback.
app.whenReady().then(async () => {
  let current!: Host;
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
