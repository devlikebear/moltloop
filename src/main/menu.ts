import { app, Menu, type MenuItemConstructorOptions } from "electron";
import type { MenuCommand } from "../shared";
// The application menu. Its shortcuts work wherever the focus is, including
// inside the terminal; the window carries the commands out.
export function installMenu(send: (command: MenuCommand) => void) {
  const item = (
    label: string,
    command: MenuCommand,
    accelerator?: string,
  ): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => send(command),
  });
  const line: MenuItemConstructorOptions = { type: "separator" };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      {
        label: "작업",
        submenu: [
          item("새 병렬 작업", "new", "CmdOrCtrl+T"),
          item("프로젝트 폴더 선택…", "folder", "CmdOrCtrl+O"),
          line,
          item("지시 입력으로 이동", "prompt", "CmdOrCtrl+L"),
          line,
          ...Array.from({ length: 9 }, (_, i) =>
            item(
              `작업 ${i + 1}`,
              `lane-${i + 1}`,
              "CmdOrCtrl+" + (i + 1),
            ),
          ),
          line,
          // Not the window: closing it would end every running session.
          item("작업 창 닫기", "close", "CmdOrCtrl+W"),
        ],
      },
      { role: "editMenu" },
      {
        label: "보기",
        submenu: [
          item("사이드바", "sidebar", "CmdOrCtrl+B"),
          item("프로젝트 기억", "memory", "CmdOrCtrl+Y"),
          line,
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { role: "togglefullscreen" },
          // The devtools are for working on the app itself.
          ...(app.isPackaged
            ? []
            : [line, { role: "toggleDevTools" } as const]),
        ],
      },
      { label: "윈도우", submenu: [{ role: "minimize" }, { role: "zoom" }] },
    ]),
  );
}
