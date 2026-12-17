import { createRoot } from "react-dom/client";
import {
  useState,
  useEffect,
  useRef,
  type DragEvent,
  type ClipboardEvent,
} from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import "./style.css";
import { matchBuild, type Draft, type Turn } from "../shared";
const { act: invoke, listen, resize, input, pick, paste, pathOf } = window.loop;
const name = (p: string) => p.split("/").pop() || p;
// ipcRenderer.invoke wraps main-process errors; keep only the message.
const reason = (e: unknown) =>
  String(e).replace(
    /^Error: Error invoking remote method '[^']+': (Error: )?/,
    "",
  );
// Wrap-up policies, as offered to the person. pr and above change the remote.
const POLICIES: [string, string, string][] = [
  ["off", "끄기", "DONE과 검증 명령으로 끝납니다 · git은 건드리지 않습니다"],
  [
    "local",
    "로컬 병합",
    "전용 브랜치·워크트리에서 작업 → 커밋 → 현재 브랜치에 합치고 워크트리와 브랜치 삭제",
  ],
  [
    "pr",
    "PR 열기",
    "전용 브랜치·워크트리에서 작업 → 커밋 → 푸시 → PR 생성 → 워크트리 삭제",
  ],
  [
    "merge",
    "PR 병합",
    "전용 브랜치·워크트리에서 작업 → 커밋 → 푸시 → PR → 머지 → 워크트리와 로컬·원격 브랜치 삭제",
  ],
  [
    "release",
    "PR 병합 + 릴리즈",
    "PR 병합까지 마친 뒤 GitHub 릴리즈를 만듭니다",
  ],
];
const remote = (policy: string) =>
  policy === "pr" || policy === "merge" || policy === "release";
const image = (p: string) => /\.(png|jpe?g|gif|webp|heic|svg)$/i.test(p);
// Multiple attachments for one input: native picker, drag and drop, and
// clipboard paste (pasted images are saved by the main process).
function useFiles(
  initial: string[],
  report: (s: string) => void,
  enabled: boolean,
) {
  const [list, set] = useState<string[]>(initial);
  const run = async (job: () => Promise<void>) => {
    try {
      if (!enabled) throw Error("첨부 연결을 확인하세요");
      await job();
    } catch (e) {
      report(String(e));
    }
  };
  const [over, hover] = useState(false);
  const add = (paths: string[]) =>
    set((old) => [...new Set([...old, ...paths.filter(Boolean)])]);
  const take = async (items: File[]) =>
    add(
      await Promise.all(
        items.map(
          (f) => pathOf(f) || (f.type.startsWith("image/") ? paste(f) : ""),
        ),
      ),
    );
  return {
    list,
    clear: () => set([]),
    remove: (p: string) => set((old) => old.filter((x) => x !== p)),
    browse: () => run(async () => add(await pick())),
    zone: {
      "data-over": over || undefined,
      onDragOver: (e: DragEvent) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          hover(true);
        }
      },
      onDragLeave: () => hover(false),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        hover(false);
        run(() => take(Array.from(e.dataTransfer.files)));
      },
    },
    onPaste: (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData.files);
      if (items.length) {
        e.preventDefault();
        run(() => take(items));
      }
    },
  };
}
type Files = ReturnType<typeof useFiles>;
function Chips({ files, disabled }: { files: Files; disabled?: boolean }) {
  if (!files.list.length) return null;
  return (
    <ul className="chips">
      {files.list.map((p) => (
        <li key={p} title={p}>
          {image(p) ? "▣" : "▤"} {name(p)}
          <button
            aria-label={name(p) + " 첨부 삭제"}
            disabled={disabled}
            onClick={() => files.remove(p)}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
type Lane = {
  id: number;
  root: string;
  slot: number;
  status: string;
  active: boolean;
  attention: boolean;
  current: boolean;
};
type State = {
  lanes: Lane[];
  recent: string[];
  chosen: boolean;
  shared?: boolean;
  user: string;
  changed: string[];
  autoCheck: boolean;
  build: string;
  preview: boolean;
  updatable: boolean;
  scope: string;
  draft?: Draft;
  epoch: number;
  replay?: string;
  phase: string;
  target: string;
  label: string;
  failure: string;
  rollback: boolean;
  safe: boolean;
  verified: boolean;
  reason: string;
  root: string;
  status: string;
  active: boolean;
  auto: boolean;
  suggest: boolean;
  count: number;
  goal: string;
  finished?: string;
  contract?: {
    criteria: string[];
    checks: string[];
    allow?: string[];
    finish?: string;
  };
  history: string;
  installed: boolean;
  error: string;
  busy: boolean;
  score: string;
  diff: string;
  undo: boolean;
  home: boolean;
};
// The goal flow: choose the project folder, write a goal, refine it with
// Claude, agree on completion and verification terms, then run. One stage
// is current at a time.
const STEPS = ["프로젝트 선택", "목표 입력", "구체화", "조건 합의", "실행 중"];
type Project = { id: string; name: string; root: string; goals: string[] };
type Suggestion = { project?: Project; name: string; reason: string };
// Finding the project for a goal in the project step. Nothing is created or
// switched until the person confirms: an existing project Claude suggested,
// or a new project (a git folder under the projects base) with a name.
type Finding =
  | { phase: "finding" }
  | { phase: "confirm"; suggestion: Suggestion & { project: Project } }
  | { phase: "new"; name: string; reason: string };
function Steps({ step }: { step: number }) {
  return (
    <ol className="steps" aria-label="진행 단계">
      {STEPS.map((label, i) => (
        <li
          key={label}
          aria-current={i === step ? "step" : undefined}
          data-done={i < step || undefined}
        >
          <b>{i < step ? "✓" : i + 1}</b>
          {label}
        </li>
      ))}
    </ol>
  );
}
function App() {
  const [s, set] = useState<State>();
  useEffect(() => {
    const off = listen("state", set);
    invoke("init");
    return off;
  }, []);
  return s ? <Workspace key={s.scope + "-" + s.epoch} s={s} /> : null;
}
function Workspace({ s }: { s: State }) {
  const [problem, report] = useState("");
  const [pending, lock] = useState(false);
  const enabled =
    matchBuild(s.build, window.loop.build, __BUILD_ID__) &&
    [pick, paste, pathOf].every((fn) => typeof fn === "function");
  const act = (name: string, text?: string, files?: string[]) =>
    invoke(name, text, files, s.scope).catch((e) => {
      report(String(e));
      return false;
    });
  const [goal, write] = useState(s.draft?.goal ?? ""),
    [message, msg] = useState(s.draft?.message ?? ""),
    [note, save] = useState(s.draft?.note ?? ""),
    [tab, show] = useState(""),
    [chat, setChat] = useState<Turn[]>(s.draft?.chat ?? []),
    [answer, setAnswer] = useState(s.draft?.answer ?? ""),
    [criteria, setCriteria] = useState(s.draft?.criteria ?? ""),
    [checks, setChecks] = useState(s.draft?.checks ?? ""),
    [allow, setAllow] = useState(s.draft?.allow ?? ""),
    // The project's last policy is the default; consent is given per goal.
    [finish, setFinish] = useState(
      s.draft?.finish ?? s.contract?.finish ?? "off",
    ),
    [consent, setConsent] = useState(s.draft?.consent ?? ""),
    [thinking, think] = useState(false),
    [copied, copy] = useState(false);
  const goalFiles = useFiles(s.draft?.goalFiles ?? [], report, enabled),
    promptFiles = useFiles(s.draft?.promptFiles ?? [], report, enabled);
  useEffect(() => {
    if (!s.preview)
      window.loop.draft?.(s.scope, {
        goal,
        message,
        note,
        goalFiles: goalFiles.list,
        promptFiles: promptFiles.list,
        chat,
        answer,
        criteria,
        checks,
        allow,
        finish,
        consent,
      });
  }, [
    goal,
    message,
    note,
    goalFiles.list,
    promptFiles.list,
    chat,
    answer,
    criteria,
    checks,
    allow,
    finish,
    consent,
  ]);
  const list = (text: string) =>
    text
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);
  const terms = () => ({
    criteria: list(criteria),
    checks: list(checks),
    allow: list(allow),
    finish,
  });
  // Consent covers exactly the policy that was ticked.
  const consented = !remote(finish) || consent === finish;
  const log = useRef<HTMLOListElement>(null);
  useEffect(() => {
    log.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [chat.length, thinking]);
  const refinable = enabled && typeof window.loop.refine === "function";
  const agreed = list(criteria).length > 0,
    ready = !!chat.at(-1)?.ready;
  const step = s.active
    ? 4
    : !s.chosen
      ? 0
      : thinking || (chat.length > 0 && !ready)
        ? 2
        : agreed || ready
          ? 3
          : 1;
  const tilde = (p: string) =>
    s.user && (p === s.user || p.startsWith(s.user + "/"))
      ? "~" + p.slice(s.user.length)
      : p;
  // Recent projects not already open in this or another lane.
  const others = (s.recent ?? [])
    .filter((p) => !s.lanes.some((l) => l.root === p))
    .slice(0, 5);
  const canStart = !(
    s.busy ||
    pending ||
    thinking ||
    s.preview ||
    !s.chosen ||
    !(goal.trim() || goalFiles.list.length) ||
    !agreed ||
    !consented ||
    !s.installed
  );
  const canRefine =
    refinable &&
    !thinking &&
    !pending &&
    !s.preview &&
    s.installed &&
    s.chosen &&
    !!goal.trim();
  const projectable = enabled && typeof window.loop.project === "function";
  const [topic, setTopic] = useState(""),
    [finding, find] = useState<Finding>(),
    [base, setBase] = useState("");
  // While a found project waits for consent, confirming it is the one
  // primary action.
  const confirming =
    step <= 1 && (finding?.phase === "confirm" || finding?.phase === "new");
  const lock0 = pending || thinking || s.busy || s.preview;
  // Exactly one primary action per stage.
  const lead = confirming
    ? "project"
    : step === 0
      ? "folder"
      : step === 2
        ? "answer"
        : step === 3
          ? "start"
          : s.goal && !s.finished && !goal.trim()
            ? "resume"
            : "refine";
  const tone = (key: string) => (lead === key ? "primary" : "quiet");
  useEffect(() => {
    if (!projectable || s.preview) return;
    window.loop
      .project("list", s.scope)
      .then((r: { base: string }) => setBase(r.base))
      .catch(() => {});
    return () => window.loop.projectCancel?.();
  }, []);
  async function suggestProject() {
    const text = topic.trim() || goal.trim();
    if (!text || finding || lock0) return;
    if (!topic.trim()) setTopic(text);
    find({ phase: "finding" });
    try {
      const r: Suggestion = await window.loop.project("suggest", s.scope, text);
      find((f) =>
        f?.phase !== "finding"
          ? f
          : r.project
            ? { phase: "confirm", suggestion: { ...r, project: r.project } }
            : { phase: "new", name: r.name, reason: r.reason },
      );
    } catch (e) {
      find((f) => (f?.phase === "finding" ? undefined : f));
      report(reason(e));
    }
  }
  function cancelFinding() {
    window.loop.projectCancel?.();
    find(undefined);
  }
  // Apply the confirmed choice. The main process selects the folder and
  // carries the typed goal into its composer; this view is then replaced.
  async function useProject(
    choice: { kind: "project"; id: string } | { kind: "new"; name: string },
  ) {
    if (pending) return;
    lock(true);
    try {
      await window.loop.project("use", s.scope, {
        choice,
        goal: topic.trim() || goal.trim(),
      });
      find(undefined);
    } catch (e) {
      report(reason(e));
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    if (!tab) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") show("");
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [tab]);
  useEffect(() => () => window.loop.refineCancel?.(), []);
  // One refinement turn: Claude answers with questions and a new goal draft,
  // which replaces the composer text so the person can edit or start it.
  async function ask(text: string) {
    if (thinking || pending || !text.trim()) return;
    const history: Turn[] = [...chat, { role: "user", text: text.trim() }];
    setChat(history);
    setAnswer("");
    think(true);
    try {
      const r = await window.loop.refine(
        s.scope,
        history.map(({ role, text }) => ({ role, text })),
        chat.length ? goal : "",
        goalFiles.list,
        chat.length ? terms() : { criteria: [], checks: [], allow: [] },
      );
      setChat([...history, { role: "ai", text: r.reply, ready: r.ready }]);
      write(r.goal);
      setCriteria(r.criteria.join("\n"));
      setChecks(r.checks.join("\n"));
      setAllow(r.allow.join("\n"));
      setFinish(r.finish);
    } catch (e) {
      report(reason(e));
    } finally {
      think(false);
    }
  }
  useEffect(() => {
    act("ready", enabled ? __BUILD_ID__ : "invalid");
  }, [s.preview]);
  const div = useRef<HTMLDivElement>(null),
    term = useRef<Terminal>(null),
    fit = useRef<FitAddon>(null);
  useEffect(() => {
    const t = new Terminal({
      fontFamily: "Menlo, monospace",
      fontSize: 13,
      theme: { background: "#182721", foreground: "#ecf6ef" },
      cursorBlink: true,
      scrollback: 3000,
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(div.current!);
    let restoring = !!s.replay;
    t.onData((value) => {
      if (!restoring && !s.preview) input(value, s.scope);
    });
    t.onResize(({ cols, rows }) => resize(cols, rows, s.scope));
    term.current = t;
    fit.current = f;
    const observer = new ResizeObserver(() => {
      if (div.current?.offsetWidth) f.fit();
    });
    observer.observe(div.current!);
    if (s.replay)
      t.write(s.replay, () => {
        restoring = false;
      });
    const off = listen("output", (data) => t.write(data));
    return () => {
      off();
      observer.disconnect();
      t.dispose();
    };
  }, []);
  useEffect(() => {
    if (s?.active) {
      fit.current?.fit();
      const t = term.current!;
      resize(t.cols, t.rows, s.scope);
      t.focus();
    }
  }, [s?.active]);
  const start = async (mode: string) => {
    if (pending) return;
    lock(true);
    const ok = await invoke(
      mode,
      goal,
      mode === "start" ? goalFiles.list : [],
      s.scope,
      mode === "start" ? { ...terms(), consent } : undefined,
    ).catch((e) => {
      report(String(e));
      return false;
    });
    lock(false);
    if (!ok) return;
    if (mode === "start") {
      write("");
      goalFiles.clear();
      setChat([]);
      setAnswer("");
      setCriteria("");
      setChecks("");
      setAllow("");
      setConsent("");
    }
  };
  async function send(now: boolean) {
    if (pending) return;
    if (message.trim() || promptFiles.list.length) {
      lock(true);
      const ok = await act(now ? "now" : "send", message, promptFiles.list);
      lock(false);
      if (!ok) return;
      msg("");
      promptFiles.clear();
    }
  }
  const toggle = (name: string) => show(tab === name ? "" : name);
  return (
    <main>
      <header>
        <h2>
          <i>∞</i> Moltloop
        </h2>
        <button
          disabled={s?.active || s?.busy}
          title={s.chosen ? s.root : "프로젝트 폴더를 선택하세요"}
          onClick={() => act("folder")}
        >
          ▱　{s.chosen ? name(s.root) : "폴더 선택"}　⌄
        </button>
        <span className="spacer" />
        {s?.home && (
          <button onClick={() => toggle("demo")}>
            정책 실험 {s.diff ? "●" : ""}
          </button>
        )}
        <button onClick={() => toggle("memory")}>기억 보기</button>
      </header>
      <nav className="lanes" aria-label="병렬 작업">
        {s.lanes.map((l) => {
          // Lanes in the same folder are numbered after the first.
          const label = name(l.root) + (l.slot ? " " + (l.slot + 1) : "");
          return (
            <span
              key={l.id}
              className="lane"
              data-current={l.current || undefined}
              data-active={l.active || undefined}
              data-attention={l.attention || undefined}
            >
              <button
                title={l.root + " · " + l.status}
                aria-pressed={l.current}
                onClick={() => act("lane", String(l.id))}
              >
                <i>●</i> {label} <small>{l.status}</small>
              </button>
              {!l.active && s.lanes.length > 1 && (
                <button
                  aria-label={label + " 작업 창 닫기"}
                  onClick={() => act("lane-close", String(l.id))}
                >
                  ×
                </button>
              )}
            </span>
          );
        })}
        <button
          title="새 목표를 하나 더 열어 Claude Code를 동시에 실행합니다 · 목표를 쓰고 구체화한 뒤 폴더를 정해 시작합니다"
          disabled={s.preview}
          onClick={() => act("lane-new")}
        >
          ＋ 병렬 작업
        </button>
      </nav>
      <div className="versions">
        <small>
          빌드 {s.build?.slice(0, 8) ?? "이전 버전"}{" "}
          {s.preview ? " · 미리보기" : ""}
        </small>
        {s.updatable && (
          <>
            <span>{s.label}</span>
            {s.preview ? (
              <>
                <button onClick={() => act("reject")}>후보 폐기</button>
                <button
                  className="primary"
                  disabled={!s.safe}
                  onClick={() => act("activate")}
                >
                  적용 후 이어가기
                </button>
              </>
            ) : (
              <>
                {s.phase === "checking" ? (
                  <button onClick={() => act("cancel")}>검증 취소</button>
                ) : s.phase === "preview" ? (
                  <>
                    <button onClick={() => act("reject")}>후보 폐기</button>
                    <button
                      className="primary"
                      disabled={!s.safe}
                      onClick={() => act("activate")}
                    >
                      적용 후 이어가기
                    </button>
                  </>
                ) : (
                  s.phase !== "applying" && (
                    <>
                      {s.rollback && (
                        <button
                          disabled={!s.safe}
                          onClick={() => act("rollback")}
                        >
                          이전 버전 복구
                        </button>
                      )}
                      {s.phase === "applied" && !s.verified && (
                        <button onClick={() => act("confirm")}>
                          동작 확인 완료
                        </button>
                      )}
                      <button
                        title="작업 응답 후 변경이 있으면 별도 사본에서 검사합니다"
                        onClick={() => act("watch")}
                      >
                        자동 검증 {s.autoCheck ? "켬" : "끔"}
                      </button>
                      <button onClick={() => act("check")}>새 버전 검증</button>
                    </>
                  )
                )}
              </>
            )}
          </>
        )}
      </div>
      {s.phase === "preview" && (
        <details className="changes">
          <summary>
            변경 파일 {s.changed.length}개 · 후보 {s.target.slice(0, 8)}
          </summary>
          <pre>{s.changed.join("\n")}</pre>
        </details>
      )}
      {s.phase === "preview" && !s.safe && (
        <aside>실행 또는 권한 확인이 끝나면 전환할 수 있습니다.</aside>
      )}
      {!enabled && (
        <aside>
          앱 버전이 일치하지 않아 첨부를 중지했습니다. 새 버전을 검증하세요.
        </aside>
      )}
      {s.failure && <aside>{s.failure}</aside>}
      {s.reason && s.active && <aside>작업 차단 · {s.reason}</aside>}
      {problem && (
        <aside>
          {problem}
          <button onClick={() => report("")}>닫기</button>
        </aside>
      )}
      {s?.error && (
        <aside>
          {s.error} <button onClick={() => act("clear")}>닫기</button>
        </aside>
      )}
      <Steps step={step} />
      {s && !s.active && (
        <section data-step={step}>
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
          <div className="project" aria-label="프로젝트 폴더">
            <div>
              <small>프로젝트</small>
              {s.chosen ? (
                <>
                  <span className="name">{name(s.root)}</span>
                  <code title={s.root}>{tilde(s.root)}</code>
                </>
              ) : (
                <span className="name">아직 고르지 않았습니다</span>
              )}
            </div>
            <button
              className={tone("folder")}
              disabled={pending || thinking || s.busy || s.preview}
              title="Claude Code가 작업할 폴더를 고릅니다"
              onClick={() => act("folder")}
            >
              {s.chosen ? "다른 폴더…" : "폴더 선택…"}
            </button>
            {others.length > 0 && (
              <ul aria-label="최근 프로젝트">
                {others.map((p) => (
                  <li key={p}>
                    <button
                      className="quiet"
                      title={p}
                      disabled={pending || thinking || s.busy || s.preview}
                      onClick={() => act("folder", p)}
                    >
                      {name(p)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {projectable && !finding && (
              <form
                className="finder"
                aria-label="목표로 프로젝트 찾기"
                onSubmit={(e) => {
                  e.preventDefault();
                  suggestProject();
                }}
              >
                <input
                  aria-label="어떤 작업인가요?"
                  placeholder="어떤 작업인가요? · Claude가 맞는 프로젝트를 찾거나 새로 만듭니다"
                  value={topic}
                  readOnly={lock0}
                  onChange={(e) => setTopic(e.target.value)}
                />
                <button
                  type="submit"
                  className="quiet"
                  disabled={
                    lock0 || !s.installed || !(topic.trim() || goal.trim())
                  }
                >
                  Claude 추천　✦
                </button>
                <button
                  type="button"
                  className="quiet"
                  disabled={lock0}
                  onClick={() =>
                    find({
                      phase: "new",
                      name: topic.trim().split(/\s+/).slice(0, 4).join(" "),
                      reason: "",
                    })
                  }
                >
                  새 프로젝트…
                </button>
              </form>
            )}
            {finding && (
              <div className="decide" aria-label="프로젝트 확인">
                {finding.phase === "finding" && (
                  <p>Claude가 맞는 프로젝트를 찾고 있습니다…</p>
                )}
                {finding.phase === "confirm" && (
                  <p>
                    추천 · <b>{finding.suggestion.project.name}</b>{" "}
                    <code title={finding.suggestion.project.root}>
                      {tilde(finding.suggestion.project.root)}
                    </code>
                    {finding.suggestion.reason && (
                      <span> · {finding.suggestion.reason}</span>
                    )}
                  </p>
                )}
                {finding.phase === "new" && (
                  <>
                    <p>
                      {finding.reason ? finding.reason + " · " : ""}새
                      프로젝트를 {base ? tilde(base) + "/" : ""}에 git 저장소로
                      만듭니다
                    </p>
                    <input
                      aria-label="새 프로젝트 이름"
                      placeholder="새 프로젝트 이름"
                      value={finding.name}
                      readOnly={pending}
                      onChange={(e) =>
                        find({ ...finding, name: e.target.value })
                      }
                    />
                  </>
                )}
                <footer>
                  {finding.phase === "confirm" && (
                    <>
                      <button
                        className={tone("project")}
                        disabled={pending}
                        onClick={() =>
                          useProject({
                            kind: "project",
                            id: finding.suggestion.project.id,
                          })
                        }
                      >
                        이 프로젝트로
                      </button>
                      <button
                        className="quiet"
                        disabled={pending}
                        onClick={() =>
                          find({
                            phase: "new",
                            name: topic
                              .trim()
                              .split(/\s+/)
                              .slice(0, 4)
                              .join(" "),
                            reason: "",
                          })
                        }
                      >
                        새 프로젝트로 만들기
                      </button>
                    </>
                  )}
                  {finding.phase === "new" && (
                    <button
                      className={tone("project")}
                      disabled={pending || !finding.name.trim()}
                      onClick={() =>
                        useProject({ kind: "new", name: finding.name.trim() })
                      }
                    >
                      만들기
                    </button>
                  )}
                  <button
                    className="quiet"
                    disabled={pending}
                    onClick={cancelFinding}
                  >
                    취소
                  </button>
                </footer>
              </div>
            )}
          </div>
          {s.chosen && s.goal && (
            <article data-finished={s.finished ? "" : undefined}>
              {s.finished && <em className="done">✓ {s.finished}</em>}
              <b>
                {
                  s.goal.split(
                    " (Attached files, read each with your tools: ",
                  )[0]
                }
              </b>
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
            <>
              <div
                className="composer"
                data-refining={chat.length > 0 || undefined}
                {...goalFiles.zone}
              >
                <textarea
                  aria-label="목표"
                  placeholder="목표를 입력하세요 · Enter 전송, Shift+Enter 줄바꿈 · 이미지와 파일은 끌어다 놓거나 붙여넣기"
                  readOnly={pending || thinking}
                  value={goal}
                  onChange={(e) => write(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key !== "Enter" ||
                      e.shiftKey ||
                      e.nativeEvent.isComposing
                    )
                      return;
                    // Enter sends: start once terms are agreed, otherwise
                    // begin refining the goal with Claude.
                    e.preventDefault();
                    if (canStart) start("start");
                    else if (!chat.length && canRefine) ask(goal);
                  }}
                  onPaste={goalFiles.onPaste}
                />
                <Chips disabled={pending} files={goalFiles} />
                <footer>
                  <button
                    className="quiet"
                    disabled={!enabled || pending}
                    onClick={goalFiles.browse}
                    title="이미지 또는 파일 첨부"
                  >
                    ＋ 첨부
                  </button>
                  {/* The goal is written and refined first; its folder can
                      still change here before it starts, keeping the draft. */}
                  <button
                    className="where quiet"
                    title={s.root + " · 다른 폴더에서 시작하려면 누르세요"}
                    disabled={pending || thinking || s.busy || s.preview}
                    onClick={() => act("folder")}
                  >
                    ▱ {name(s.root)} ⌄
                  </button>
                  {s.shared && finish === "off" && (
                    <span
                      className="shared"
                      title="다른 작업 창이 같은 폴더에서 작업합니다. 마무리 정책을 켜면 이 목표는 전용 브랜치·워크트리에서 작업합니다"
                    >
                      같은 폴더 동시 작업
                    </span>
                  )}
                  <span>
                    {!list(criteria).length
                      ? "완료 조건을 정해야 시작합니다"
                      : !consented
                        ? "마무리 정책 자동 실행을 승인해야 시작합니다"
                        : (list(checks).length
                            ? "검증 명령 통과 시 완료"
                            : "검증 명령 없음 · Claude 보고로 완료") +
                          (finish !== "off" ? " · git 마무리 후 완료" : "")}
                  </span>
                  {!chat.length && (
                    <button
                      className={tone("refine")}
                      title="Claude가 프로젝트를 살펴보고 질문하며 목표와 완료 조건을 함께 다듬습니다"
                      disabled={!canRefine}
                      onClick={() => ask(goal)}
                    >
                      AI와 구체화　✦
                    </button>
                  )}
                  <button
                    className={tone("start")}
                    disabled={!canStart}
                    title={
                      !list(criteria).length
                        ? "완료 조건을 하나 이상 정해야 시작할 수 있습니다"
                        : !consented
                          ? "마무리 정책의 자동 실행 승인을 체크하세요"
                          : ""
                    }
                    onClick={() => start("start")}
                  >
                    새 목표 시작　↗
                  </button>
                </footer>
              </div>
              <div className="contract" aria-label="완료 조건과 검증 조건">
                <label>
                  <span>
                    완료 조건 <small>한 줄에 하나 · 필수</small>
                  </span>
                  <textarea
                    placeholder="끝났다고 볼 결과를 적으세요 · AI와 구체화로 함께 정할 수 있습니다"
                    readOnly={pending || thinking}
                    value={criteria}
                    onChange={(e) => setCriteria(e.target.value)}
                  />
                </label>
                <label>
                  <span>
                    검증 명령{" "}
                    <small>DONE 뒤 Moltloop가 실행 · 모두 통과해야 완료</small>
                  </span>
                  <textarea
                    placeholder="npm test"
                    spellCheck={false}
                    readOnly={pending || thinking}
                    value={checks}
                    onChange={(e) => setChecks(e.target.value)}
                  />
                </label>
                <label>
                  <span>
                    사전 허용 명령 <small>권한 확인 없이 실행</small>
                  </span>
                  <textarea
                    placeholder="Bash(npm i -D electron-builder)"
                    title="이 목표에 필요한 명령을 시작 전에 허용해 권한 확인이나 자동 모드 차단으로 멈추지 않게 합니다. Claude Code 권한 규칙 형식으로 한 줄에 하나씩 적습니다. Bash 전체를 여는 규칙은 쓸 수 없습니다"
                    spellCheck={false}
                    readOnly={pending || thinking}
                    value={allow}
                    onChange={(e) => setAllow(e.target.value)}
                  />
                </label>
                <div className="finish">
                  <span>
                    마무리 정책 <small>git 처리</small>
                  </span>
                  <select
                    aria-label="마무리 정책"
                    title={POLICIES.find(([v]) => v === finish)?.[2]}
                    disabled={pending || thinking}
                    value={finish}
                    onChange={(e) => setFinish(e.target.value)}
                  >
                    {POLICIES.map(([value, text]) => (
                      <option key={value} value={value}>
                        {text}
                      </option>
                    ))}
                  </select>
                  {remote(finish) && (
                    <label className="consent">
                      <input
                        type="checkbox"
                        disabled={pending || thinking}
                        checked={consent === finish}
                        onChange={(e) =>
                          setConsent(e.target.checked ? finish : "")
                        }
                      />
                      <span>
                        푸시·PR
                        {finish !== "pr" && "·머지"}
                        {finish === "release" && "·릴리즈"} 자동 실행 승인
                      </span>
                    </label>
                  )}
                </div>
                <small className="policy">
                  마무리 정책 · {POLICIES.find(([v]) => v === finish)?.[2]}
                </small>
              </div>
              {(chat.length > 0 || thinking) && (
                <div className="refine" aria-label="목표 구체화 대화">
                  <ol ref={log}>
                    {chat.map((t, i) => (
                      <li key={i} data-role={t.role}>
                        <small>{t.role === "user" ? "나" : "Claude"}</small>
                        {t.text}
                        {t.ready && i === chat.length - 1 && (
                          <em>
                            목표와 조건이 준비됐습니다 · 위의 목표, 완료 조건,
                            검증 명령, 사전 허용 명령을 확인하고 새 목표 시작을
                            누르세요
                          </em>
                        )}
                      </li>
                    ))}
                    {thinking && (
                      <li data-role="ai" className="thinking">
                        <small>Claude</small>
                        프로젝트를 살펴보며 목표를 다듬는 중…
                        <button
                          className="quiet"
                          onClick={() => window.loop.refineCancel()}
                        >
                          취소
                        </button>
                      </li>
                    )}
                  </ol>
                  <footer>
                    <input
                      aria-label="구체화 답변"
                      placeholder="답변하거나 바꿀 점을 적으세요 · Enter 전송"
                      readOnly={thinking}
                      value={answer}
                      onChange={(e) => setAnswer(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          ask(answer);
                        }
                      }}
                    />
                    <button
                      className={tone("answer")}
                      disabled={!refinable || thinking || !answer.trim()}
                      onClick={() => ask(answer)}
                    >
                      답변 보내기
                    </button>
                    <button
                      className="quiet"
                      disabled={thinking}
                      title="대화를 지웁니다. 입력창의 목표는 그대로 둡니다"
                      onClick={() => {
                        setChat([]);
                        setAnswer("");
                      }}
                    >
                      대화 지우기
                    </button>
                  </footer>
                </div>
              )}
            </>
          )}
          <p>
            {s.chosen
              ? tilde(s.root) +
                "에서 Claude Code를 실행합니다. 프로젝트의 최근 기억을 함께 전달합니다."
              : "고른 폴더에서 Claude Code가 실제 권한으로 실행됩니다. 처음 여는 폴더는 신뢰 여부를 직접 선택합니다."}
          </p>
        </section>
      )}
      <div className="work" hidden={!s?.active}>
        <article>
          <strong>
            {s?.goal.split(" (Attached files, read each with your tools: ")[0]}
          </strong>
          {!!(
            s?.contract?.criteria.length ||
            s?.contract?.checks.length ||
            s?.contract?.allow?.length
          ) && (
            <details className="terms">
              <summary>
                완료 조건 {s.contract!.criteria.length} · 검증 명령{" "}
                {s.contract!.checks.length} · 사전 허용{" "}
                {s.contract!.allow?.length ?? 0}
                {s.contract!.finish &&
                  " · 마무리 " +
                    POLICIES.find(([v]) => v === s.contract!.finish)?.[1]}
              </summary>
              <ul>
                {s.contract!.criteria.map((c, i) => (
                  <li key={"c" + i}>{c}</li>
                ))}
                {s.contract!.checks.map((c, i) => (
                  <li key={"k" + i}>
                    <code>{c}</code>
                  </li>
                ))}
                {s.contract!.allow?.map((c, i) => (
                  <li key={"a" + i}>
                    허용 <code>{c}</code>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <button onClick={() => act("toggle")}>
            {s?.auto ? "자동 진행 켜짐" : "자동 진행 재개"} · {s?.count}/5
          </button>
          <button
            title="검증을 마친 응답 뒤에 Claude Code가 추천한 다음 프롬프트를 자동으로 입력합니다. 터미널에 직접 입력하면 취소됩니다"
            onClick={() => act("suggest")}
          >
            추천 자동 입력 {s?.suggest ? "켬" : "끔"}
          </button>
          <button onClick={() => act("stop")}>종료</button>
        </article>
        <nav>
          <small>●　{s?.status}</small>
          <span className="spacer" />
          {Object.entries({
            model: "모델",
            effort: "추론 강도",
            config: "설정",
            chrome: "브라우저",
            mcp: "컴퓨터 · MCP",
          }).map(([cmd, name]) => (
            <button
              key={cmd}
              onClick={() => {
                act("send", "/" + cmd);
                term.current?.focus();
              }}
            >
              {name}
            </button>
          ))}
        </nav>
        <div className="terminal" ref={div} />
        <Chips disabled={pending} files={promptFiles} />
        <footer {...promptFiles.zone}>
          <button
            disabled={!enabled || pending}
            onClick={promptFiles.browse}
            title="이미지 또는 파일 첨부"
          >
            ＋
          </button>
          <input
            readOnly={pending}
            value={message}
            placeholder="추가 지시 또는 /명령어"
            onChange={(e) => msg(e.target.value)}
            onPaste={promptFiles.onPaste}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing)
                send(e.metaKey);
            }}
          />
          <button disabled={pending || s.preview} onClick={() => send(false)}>
            대기열
          </button>
          <button
            disabled={pending || s.preview}
            className="primary"
            onClick={() => send(true)}
          >
            즉시 전송　⌘↵
          </button>
        </footer>
      </div>
      {tab && (
        <div className="shade" onClick={() => show("")}>
          <section
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-label={tab === "memory" ? "프로젝트 기억" : "재시도 정책 개선"}
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <h2>{tab === "memory" ? "프로젝트 기억" : "재시도 정책 개선"}</h2>
              <span className="spacer" />
              <button
                autoFocus
                title="Esc로도 닫을 수 있습니다"
                onClick={() => show("")}
              >
                닫기　×
              </button>
            </header>
            {s?.error && <aside>{s.error}</aside>}
            {tab === "memory" ? (
              <>
                <p>
                  목표와 작업 기록은 이 Mac에 저장됩니다. 최근 기록과 결정을
                  인계문에 담습니다.
                </p>
                <footer>
                  <input
                    placeholder="프로젝트 결정 기록"
                    value={note}
                    onChange={(e) => save(e.target.value)}
                  />
                  <button
                    onClick={() => {
                      act("note", note);
                      save("");
                    }}
                  >
                    저장
                  </button>
                </footer>
                <pre>{s?.history || "아직 기록이 없습니다."}</pre>
                <button
                  className="primary"
                  onClick={() => {
                    act("copy");
                    copy(true);
                    setTimeout(() => copy(false), 1800);
                  }}
                >
                  {copied ? "복사 완료" : "인계문 복사"}
                </button>
              </>
            ) : (
              <>
                <p>
                  같은 오류가 세 번 반복되면 재시도 대신 계획을 다시 세우도록
                  정책을 고칩니다. Claude에 정책 함수만 보내고 네 사례와 경계
                  조건을 검사합니다.
                </p>
                <h2>{s?.score || "로컬 검증 대기"}</h2>
                {s?.active ? (
                  <p>실행 중인 세션을 종료한 뒤 시작하세요.</p>
                ) : s?.busy ? (
                  <button onClick={() => act("stop")}>중지</button>
                ) : s?.diff ? (
                  <>
                    <pre>{s.diff}</pre>
                    <button onClick={() => act("discard")}>폐기</button>{" "}
                    <button className="primary" onClick={() => act("apply")}>
                      로컬에 적용
                    </button>
                  </>
                ) : (
                  <>
                    <button onClick={() => act("score")}>검증만 실행</button>{" "}
                    {s?.undo ? (
                      <button onClick={() => act("undo")}>되돌리기</button>
                    ) : (
                      <button className="primary" onClick={() => act("fix")}>
                        Claude로 개선
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
