import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";

export async function openHooks(
  source: string,
  receive: (data: string, signal: AbortSignal) => unknown,
) {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    const gone = new AbortController();
    socket.on("close", () => {
      sockets.delete(socket);
      gone.abort();
    });
    socket.on("error", () => {});
    let data = "";
    socket.setEncoding("utf8");
    socket.on("data", (part) => {
      data += part;
      if (data.endsWith("\n")) {
        socket.pause();
        Promise.resolve()
          .then(() => receive(data, gone.signal))
          .then(
            (r) => socket.end(JSON.stringify(r)),
            () => socket.end("{}"),
          );
      }
    });
  });
  const dir = mkdtempSync("/tmp/molt-"),
    path = join(dir, "events"),
    hook = join(dir, "hook.mts");
  const cleanup = () => {
    if (server.listening) server.close();
    for (const socket of sockets) socket.destroy();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  };
  try {
    writeFileSync(hook, source, { mode: 0o600 });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, resolve);
    });
    return { hook, path, cleanup };
  } catch (e) {
    cleanup();
    throw e;
  }
}
