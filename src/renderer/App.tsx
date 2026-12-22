import { createRoot } from "react-dom/client";
import { useState, useEffect, useCallback } from "react";
import "./style.css";
import {
  matchBuild,
  stripAttached,
  type ActName,
  type AppState,
} from "../shared";
import { useForm } from "./hooks/useForm";
import { Steps } from "./components/Steps";
import { LaneBar } from "./components/LaneBar";
import { UpdateBar } from "./components/UpdateBar";
import { ProjectPicker, type Finding } from "./components/ProjectPicker";
import { GoalSetup } from "./components/GoalSetup";
import { TerminalWork } from "./components/TerminalWork";
import { SideDrawer, type Tab } from "./components/SideDrawer";
import { Dashboard } from "./components/Dashboard";
import { list, name, tilde } from "./ui";
const { act: invoke, listen, pick, paste, pathOf } = window.loop;
function App() {
  const [s, set] = useState<AppState>();
  useEffect(() => {
    // A scope change arrives as a state carrying the terminal replay, often
    // followed at once by a plain refresh. React may render only the later
    // one, so the replay is kept for the same scope and epoch: the remounted
    // terminal (a lane picked, an item opened from home) shows its output.
    const off = listen("state", (next) =>
      set((prev) =>
        !next.replay &&
        prev?.replay &&
        prev.scope === next.scope &&
        prev.epoch === next.epoch
          ? { ...next, replay: prev.replay }
          : next,
      ),
    );
    invoke("init");
    return off;
  }, []);
  return s ? <Workspace key={s.scope + "-" + s.epoch} s={s} /> : null;
}
function Workspace({ s }: { s: AppState }) {
  const [problem, report] = useState("");
  const [pending, lock] = useState(false);
  const [thinking, think] = useState(false);
  const [tab, show] = useState<Tab>("");
  const [finding, find] = useState<Finding>();
  const enabled =
    matchBuild(s.build, window.loop.build, __BUILD_ID__) &&
    [pick, paste, pathOf].every((fn) => typeof fn === "function");
  const f = useForm(s, report, enabled);
  const act = (
    name: ActName,
    text?: string,
    files?: string[],
    extra?: unknown,
  ) => {
    // Main takes drafts only for the lane it shows, and an action may change
    // the lane, its folder or the window: save what was typed before it runs.
    f.draft.flush();
    return invoke(name, text, files, s.scope, extra).catch((e) => {
      report(String(e));
      return false;
    });
  };
  const closeDrawer = useCallback(() => show(""), []);
  const agreed = list(f.criteria).length > 0,
    ready = !!f.chat.at(-1)?.ready;
  const step = s.active
    ? 4
    : !s.chosen
      ? 0
      : thinking || (f.chat.length > 0 && !ready)
        ? 2
        : agreed || ready
          ? 3
          : 1;
  // While a found project waits for consent, confirming it is the one
  // primary action.
  const confirming =
    step <= 1 && (finding?.phase === "confirm" || finding?.phase === "new");
  // Exactly one primary action per stage.
  const lead = confirming
    ? "project"
    : step === 0
      ? "folder"
      : step === 2
        ? "answer"
        : step === 3
          ? "start"
          : s.goal && !s.finished && !f.goal.trim()
            ? "resume"
            : "refine";
  const tone = (key: string) => (lead === key ? "primary" : "quiet");
  useEffect(() => () => window.loop.refineCancel?.(), []);
  useEffect(() => {
    act("ready", enabled ? __BUILD_ID__ : "invalid");
  }, [s.preview]);
  const start = async (mode: "start" | "resume") => {
    if (pending) return;
    lock(true);
    // Save what was typed before the goal leaves the composer.
    f.draft.flush();
    const ok = await invoke(
      mode,
      f.goal,
      mode === "start" ? f.goalFiles.list : [],
      s.scope,
      mode === "start"
        ? {
            criteria: list(f.criteria),
            checks: list(f.checks),
            allow: list(f.allow),
            finish: f.finish,
            consent: f.consent,
          }
        : undefined,
    ).catch((e) => {
      report(String(e));
      return false;
    });
    lock(false);
    if (ok && mode === "start") f.clearGoal();
  };
  const toggle = (name: Tab) => show(tab === name ? "" : name);
  return (
    <main>
      <header>
        <h2>
          <i>∞</i> Moltloop
        </h2>
        {/* Home is one click away from any screen; going there only changes
            what is shown, so sessions, terminal output and drafts stay. */}
        <button
          className="home"
          aria-pressed={s.dashboard}
          title="모든 프로젝트의 작업을 봅니다"
          onClick={() => act(s.dashboard ? "work" : "home")}
        >
          {s.dashboard ? "작업 화면으로　→" : "⌂ 홈"}
        </button>
        <button
          hidden={s.dashboard}
          disabled={s.active || s.busy}
          title={s.chosen ? s.root : "프로젝트 폴더를 선택하세요"}
          onClick={() => act("folder")}
        >
          ▱　{s.chosen ? name(s.root) : "폴더 선택"}　⌄
        </button>
        <span className="spacer" />
        {s.home && !s.dashboard && (
          <button onClick={() => toggle("demo")}>
            정책 실험 {s.diff ? "●" : ""}
          </button>
        )}
        <button hidden={s.dashboard} onClick={() => toggle("memory")}>
          기억 보기
        </button>
      </header>
      {!s.dashboard && <LaneBar s={s} act={act} />}
      <UpdateBar
        s={s}
        act={act}
        enabled={enabled}
        problem={problem}
        report={report}
      />
      {s.dashboard && <Dashboard s={s} act={act} report={report} />}
      {/* The work screen stays mounted while home is shown. */}
      <Steps step={step} hidden={s.dashboard} />
      {!s.active && (
        <section data-step={step} hidden={s.dashboard}>
          <small>
            ●　CLAUDE CODE　 /　 {s.installed ? "연결 준비됨" : "설치 필요"}
          </small>
          <h1>
            {!s.chosen
              ? "어느 프로젝트에서 작업할까요?"
              : !s.goal
                ? "어떤 목표를 달성할까요?"
                : s.finished
                  ? "이전 작업을 마쳤습니다 · 다음 목표를 정할까요?"
                  : "이전 작업을 이어갈까요?"}
          </h1>
          <ProjectPicker
            s={s}
            act={act}
            goal={f.goal}
            finding={finding}
            find={find}
            tone={tone}
            enabled={enabled}
            locked={pending || thinking || s.busy || s.preview}
            pending={pending}
            lock={lock}
            report={report}
          />
          {s.chosen && s.goal && (
            <article data-finished={s.finished ? "" : undefined}>
              {s.finished && <em className="done">✓ {s.finished}</em>}
              <b>{stripAttached(s.goal)}</b>
              <button
                className={lead === "resume" ? "primary" : undefined}
                disabled={s.busy || !s.chosen}
                onClick={() => start("resume")}
              >
                이어서 실행　→
              </button>
            </article>
          )}
          {s.chosen && (
            <GoalSetup
              s={s}
              f={f}
              act={act}
              enabled={enabled}
              pending={pending}
              thinking={thinking}
              think={think}
              report={report}
              tone={tone}
              start={start}
            />
          )}
          <p>
            {s.chosen
              ? tilde(s.user, s.root) +
                "에서 Claude Code를 실행합니다. 프로젝트의 최근 기억을 함께 전달합니다."
              : "고른 폴더에서 Claude Code가 실제 권한으로 실행됩니다. 처음 여는 폴더는 신뢰 여부를 직접 선택합니다."}
          </p>
        </section>
      )}
      <TerminalWork
        hidden={s.dashboard}
        s={s}
        f={f}
        act={act}
        enabled={enabled}
        pending={pending}
        lock={lock}
      />
      {tab && (
        <SideDrawer
          s={s}
          tab={tab}
          close={closeDrawer}
          act={act}
          note={f.note}
          save={f.save}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
