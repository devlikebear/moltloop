import type { App, BrowserWindow } from "electron";
// End-to-end checks drive the real app while the person keeps working on the
// same Mac. In this mode its windows load, render and take input over the
// debugging protocol, but never reach the screen, the Dock or the focus.
export const background = () => process.env.MOLT_BACKGROUND === "1";
// Before the app is ready: macOS brings a regular app forward as it launches.
export function stayBack(app: App) {
  if (process.platform === "darwin") app.setActivationPolicy("prohibited");
}
// The app shows, hides and focuses windows as usual; only a flag changes, so
// the window that would be on screen can still be told apart.
export function keepOff(win: BrowserWindow) {
  let shown = false;
  win.show = win.showInactive = () => {
    shown = true;
  };
  win.hide = () => {
    shown = false;
  };
  win.focus = () => {};
  win.isVisible = () => shown;
}
