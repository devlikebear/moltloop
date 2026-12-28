import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState } from "react";
import "./styles/index.css";
import {
  matchBuild,
  type ActName,
  type AppState,
  type MenuCommand,
} from "../shared";
import { useForm } from "./hooks/useForm";
import { useGoal } from "./hooks/useGoal";
import { Steps } from "./components/Steps";
import { Sidebar } from "./components/Sidebar";
import { Notices } from "./components/Notices";
import { Compose } from "./components/Compose";
import { GoalBar, Work } from "./components/Work";
import { MemoryDrawer } from "./components/MemoryDrawer";
import type { Tab } from "./components/Drawer";
import { Icon } from "./components/Icon";
import { Dashboard } from "./components/Dashboard";
import { EpicCompose } from "./components/EpicCompose";
import { EpicScreen } from "./components/EpicScreen";
import { reason } from "./ui";
const { act: invoke, listen, pick, paste, pathOf } = window.loop;
const SIDEBAR = "sidebar-hidden";
function App() {
  const [s, set] = useState<AppState>();
  // Outlives the workspace, which is replaced with every lane change.
  const [tab, show] = useState<Tab>("");
  const [narrow, hide] = useState(() => !!localStorage.getItem(SIDEBAR));
  useEffect(() => {
    const off = listen("state", (state) => {
      // Until activation the preview receives state from the previous manager,
      // which may predate epics. Normalize before mounting any screen.
      const next = {
        ...state,
        epic: state.epic ?? "",
        epics: state.epics ?? [],
      };
      // A later state of the same mount carries no replay: keep it for the
      // terminal, which may not be mounted yet.
      set((old) =>
        old?.epoch === next.epoch && next.replay === undefined
          ? { ...next, replay: old.replay }
          : next,
      );
    });
    invoke("init");
    return off;
  }, []);
  const toggle = useCallback(
    () =>
      hide((old) => {
        if (old) localStorage.removeItem(SIDEBAR);
        else localStorage.setItem(SIDEBAR, "1");
        return !old;
      }),
    [],
  );
  return s ? (
    <Workspace
      key={s.scope + "-" + s.epoch}
      s={s}
      tab={tab}
      show={show}
      narrow={narrow}
      toggle={toggle}
    />
  ) : null;
}
function Workspace({
  s,
  tab,
  show,
  narrow,
  toggle,
}: {
  s: AppState;
  tab: Tab;
  show: (tab: Tab) => void;
  narrow: boolean;
  toggle: () => void;
}) {
  const [problem, report] = useState("");
  const enabled =
    matchBuild(s.build, window.loop.build, __BUILD_ID__) &&
    [pick, paste, pathOf].every((fn) => typeof fn === "function");
  const f = useForm(s, report, enabled);
  const g = useGoal({ s, f, enabled, report });
  const prompt = useRef<HTMLInputElement>(null);
  const act = (
    name: ActName,
    text?: string,
    files?: string[],
    extra?: unknown,
  ) => {
    // Main takes drafts only for the lane it shows, and an action may change
    // the lane, its folder or the window: save what was typed before it runs.
    f.flush();
    return invoke(name, text, files, s.scope, extra).catch((e) => {
      report(reason(e));
      return false;
    });
  };
  // The epic screen replaces the shown one like an action does: save first.
  const newEpic = () => {
    if (s.busy || s.preview) return;
    f.flush();
    window.loop.epic("show", { id: "new" }).catch((e) => report(reason(e)));
  };
  const close = useCallback(() => show(""), [show]);
  useEffect(() => {
    act("ready", enabled ? __BUILD_ID__ : "invalid");
  }, [s.preview]);
  // The menu listener is registered once; it runs the latest commands.
  const command = useRef<(name: MenuCommand) => void>(undefined);
  command.current = (name) => {
    if (name === "new") act("lane-new");
    else if (name === "epic") newEpic();
    else if (name === "memory") show(tab === "memory" ? "" : "memory");
    else if (name === "sidebar") toggle();
    else if (name === "folder") act("folder");
    else if (name === "prompt")
      (
        prompt.current ??
        document.querySelector<HTMLElement>(
          "main > :not([hidden]) .composer textarea",
        )
      )?.focus();
    else if (name === "close") {
      const lane = s.lanes.find((l) => l.current)!;
      if (tab) close();
      else if (s.lanes.length > 1) act("lane-close", String(lane.id));
      else window.close();
    } else {
      const lane = s.lanes[Number(name.slice("lane-".length)) - 1];
      if (lane && !lane.current) act("lane", String(lane.id));
    }
  };
  useEffect(() => listen("menu", (name) => command.current?.(name)), []);
  const ready = !!f.chat.at(-1)?.ready;
  const step = !s.chosen
    ? 0
    : g.thinking || (f.chat.length > 0 && !ready)
      ? 2
      : g.agreed || ready
        ? 3
        : 1;
  // Hiding the sidebar must not hide that another lane, or a new version,
  // waits for the person.
  const waiting =
    s.phase === "preview" ||
    s.epics.some((e) => e.state === "attention") ||
    s.lanes.some((l) => !l.current && l.mood === "attention");
  // Home or an epic covers the work screen.
  const covered = s.dashboard || !!s.epic;
  const { epic } = s.lanes.find((l) => l.current)!;
  return (
    <div className="app" data-narrow={narrow || undefined}>
      {!narrow && (
        <Sidebar
          s={s}
          act={act}
          newEpic={newEpic}
          writing={f.goal}
          tab={tab}
          open={show}
          hide={toggle}
        />
      )}
      <main>
        <header className="bar drag">
          {narrow && (
            <button
              className="bare"
              aria-label="사이드바 보기"
              title="사이드바 보기 ⌘B"
              onClick={toggle}
            >
              <Icon name="sidebar" />
              {waiting && <i aria-label="확인이 필요한 작업 있음" />}
            </button>
          )}
          {/* Home is one click away from any screen. Going there only changes
              what is shown: sessions, terminal output and drafts stay. */}
          <button
            className="small quiet home-switch"
            aria-pressed={s.dashboard}
            title="모든 프로젝트의 작업을 봅니다"
            onClick={() => act(s.dashboard ? "work" : "home")}
          >
            {s.dashboard ? (
              <>작업 화면으로 →</>
            ) : (
              <>
                <Icon name="home" /> 홈
              </>
            )}
          </button>
          {epic && !covered && (
            <button
              className="epic-tag"
              title={epic.goal + "\n에픽 화면으로 갑니다"}
              onClick={() =>
                window.loop
                  .epic("show", { id: epic.id })
                  .catch((e) => report(reason(e)))
              }
            >
              에픽 · {epic.task}
            </button>
          )}
          {s.dashboard ? (
            <h1 className="where">홈</h1>
          ) : s.epic ? (
            <h1 className="where">{s.epic === "new" ? "새 에픽" : "에픽"}</h1>
          ) : s.active ? (
            <GoalBar s={s} act={act} />
          ) : (
            <Steps step={step} />
          )}
        </header>
        <Notices
          s={s}
          act={act}
          choice={f.provider}
          enabled={enabled}
          problem={problem}
          dismiss={() => report("")}
        />
        {s.dashboard && <Dashboard s={s} act={act} report={report} />}
        {s.epic === "new" && <EpicCompose s={s} report={report} />}
        {s.epicView && (
          <EpicScreen
            key={s.epic}
            s={s}
            e={s.epicView}
            act={act}
            report={report}
          />
        )}
        {/* The work screen stays mounted behind home. */}
        {s.active ? (
          <Work
            hidden={covered}
            s={s}
            f={f}
            g={g}
            act={act}
            enabled={enabled}
            prompt={prompt}
          />
        ) : (
          <Compose
            hidden={covered}
            s={s}
            f={f}
            g={g}
            act={act}
            step={step}
            enabled={enabled}
            report={report}
          />
        )}
      </main>
      {tab === "memory" && (
        <MemoryDrawer
          s={s}
          act={act}
          close={close}
          note={f.note}
          write={(note) => f.patch({ note })}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
