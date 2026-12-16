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
const { act, listen, resize, input, pick, paste, pathOf } = window.loop;
const name = (p: string) => p.split("/").pop()!;
const image = (p: string) => /\.(png|jpe?g|gif|webp|heic|svg)$/i.test(p);
// Multiple attachments for one input: native picker, drag and drop, and
// clipboard paste (pasted images are saved by the main process).
function useFiles() {
  const [list, set] = useState<string[]>([]);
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
    browse: async () => add(await pick()),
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
        take(Array.from(e.dataTransfer.files));
      },
    },
    onPaste: (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData.files);
      if (items.length) {
        e.preventDefault();
        take(items);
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
type State = {
  root: string;
  status: string;
  active: boolean;
  auto: boolean;
  count: number;
  goal: string;
  history: string;
  installed: boolean;
  error: string;
  busy: boolean;
  score: string;
  diff: string;
  undo: boolean;
  home: boolean;
};
function App() {
  const [s, set] = useState<State>();
  const [goal, write] = useState(""),
    [message, msg] = useState(""),
    [note, save] = useState(""),
    [tab, show] = useState(""),
    [copied, copy] = useState(false);
  const goalFiles = useFiles(),
    promptFiles = useFiles();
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
    t.onData(input);
    t.onResize(({ cols, rows }) => resize(cols, rows));
    term.current = t;
    fit.current = f;
    new ResizeObserver(() => {
      if (div.current?.offsetWidth) f.fit();
    }).observe(div.current!);
    listen("output", (data) => t.write(data));
    listen("state", set);
    act("init");
  }, []);
  useEffect(() => {
    if (s?.active) {
      fit.current?.fit();
      const t = term.current!;
      resize(t.cols, t.rows);
      t.focus();
    }
  }, [s?.active]);
  const start = (mode: string) => {
    term.current?.reset();
    act(mode, goal, mode === "start" ? goalFiles.list : []);
    if (mode === "start") {
      write("");
      goalFiles.clear();
    }
  };
  function send(now: boolean) {
    if (message.trim() || promptFiles.list.length) {
      act(now ? "now" : "send", message, promptFiles.list);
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
          title={s?.root}
          onClick={() => act("folder")}
        >
          ▱　{s?.root.split("/").pop()}　⌄
        </button>
        <span className="spacer" />
        {s?.home && (
          <button onClick={() => toggle("demo")}>
            자가 개선 {s.diff ? "●" : ""}
          </button>
        )}
        <button onClick={() => toggle("memory")}>기억 보기</button>
      </header>
      {s?.error && (
        <aside>
          {s.error} <button onClick={() => act("clear")}>닫기</button>
        </aside>
      )}
      {s && !s.active && (
        <section>
          <small>
            ●　CLAUDE CODE　 /　 {s.installed ? "연결 준비됨" : "설치 필요"}
          </small>
          <h1>
            {s.goal ? "이전 작업을 이어갈까요?" : "어떤 목표를 달성할까요?"}
          </h1>
          {s.goal && (
            <article>
              <b>{s.goal}</b>
              <button
                className="primary"
                disabled={s.busy}
                onClick={() => start("resume")}
              >
                이어서 실행　→
              </button>
            </article>
          )}
          <div className="composer" {...goalFiles.zone}>
            <textarea
              placeholder="목표와 완료 조건을 입력하세요 · 이미지와 파일은 끌어다 놓거나 붙여넣기"
              value={goal}
              onChange={(e) => write(e.target.value)}
              onPaste={goalFiles.onPaste}
            />
            <Chips files={goalFiles} />
            <footer>
              <button onClick={goalFiles.browse} title="이미지 또는 파일 첨부">
                ＋ 첨부
              </button>
              <span>Claude Code　·　자동 이어가기</span>
              <button
                className="primary"
                disabled={
                  s.busy ||
                  !(goal.trim() || goalFiles.list.length) ||
                  !s.installed
                }
                onClick={() => start("start")}
              >
                새 목표 시작　↗
              </button>
            </footer>
          </div>
          <p>
            이 폴더에서 Claude Code를 실행합니다. 프로젝트의 최근 기억을 함께
            전달합니다.
          </p>
        </section>
      )}
      <div className="work" hidden={!s?.active}>
        <article>
          <strong>{s?.goal}</strong>
          <button onClick={() => act("toggle")}>
            {s?.auto ? "자동 진행 켜짐" : "자동 진행 재개"} · {s?.count}/5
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
        <Chips files={promptFiles} />
        <footer {...promptFiles.zone}>
          <button onClick={promptFiles.browse} title="이미지 또는 파일 첨부">
            ＋
          </button>
          <input
            value={message}
            placeholder="추가 지시 또는 /명령어"
            onChange={(e) => msg(e.target.value)}
            onPaste={promptFiles.onPaste}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing)
                send(e.metaKey);
            }}
          />
          <button onClick={() => send(false)}>대기열</button>
          <button className="primary" onClick={() => send(true)}>
            즉시 전송　⌘↵
          </button>
        </footer>
      </div>
      {tab && (
        <div className="shade" onClick={() => show("")}>
          <section className="drawer" onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>{tab === "memory" ? "프로젝트 기억" : "재시도 정책 개선"}</h2>
              <span className="spacer" />
              <button onClick={() => show("")}>닫기　×</button>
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
