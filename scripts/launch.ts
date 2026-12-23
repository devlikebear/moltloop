import { _electron as electron, type ElectronApplication } from "playwright";
import assert from "node:assert/strict";
// Start Moltloop for a check without taking the screen or the focus.
// MOLT_SHOW=1 puts the windows on screen, to watch a run.
const show = process.env.MOLT_SHOW === "1";
export function launch(options: {
  cwd: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  // A packaged app instead of the development one.
  executablePath?: string;
}) {
  return electron.launch({
    ...options,
    env: {
      ...(options.env ?? process.env),
      MOLT_BACKGROUND: show ? "0" : "1",
    } as Record<string, string>,
  });
}
// Ask Electron itself, past the flags the background mode keeps.
export async function offScreen(app: ElectronApplication) {
  if (show) return;
  const state = await app.evaluate(({ app, BrowserWindow }) => ({
    windows: BrowserWindow.getAllWindows().map((w) => ({
      visible: BrowserWindow.prototype.isVisible.call(w),
      focused: w.isFocused(),
    })),
    dock: app.dock?.isVisible() ?? false,
  }));
  assert.ok(state.windows.length);
  for (const w of state.windows)
    assert.deepEqual(w, { visible: false, focused: false });
  assert.equal(state.dock, false);
}
