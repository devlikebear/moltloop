import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { finishPolicy, stripAttached, type AppState } from "../../shared";
import type { Form } from "../hooks/useForm";
import type { Act } from "../ui";
import { Chips } from "./Chips";
const { listen, resize, input } = window.loop;
const COMMANDS = {
  model: "모델",
  effort: "추론 강도",
  config: "설정",
  chrome: "브라우저",
  mcp: "컴퓨터 · MCP",
};
// The running session: goal bar, slash commands, the terminal and the
// prompt bar.
export function TerminalWork({
  hidden,
  s,
  f,
  act,
  enabled,
  pending,
  lock,
}: {
  // The dashboard is shown: the terminal stays mounted, out of sight.
  hidden?: boolean;
  s: AppState;
  f: Form;
  act: Act;
  enabled: boolean;
  pending: boolean;
  lock: (on: boolean) => void;
}) {
  const { message, promptFiles } = f;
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
    const fitter = new FitAddon();
    t.loadAddon(fitter);
    t.open(div.current!);
    let restoring = !!s.replay;
    t.onData((value) => {
      if (!restoring && !s.preview) input(value, s.scope);
    });
    t.onResize(({ cols, rows }) => resize(cols, rows, s.scope));
    term.current = t;
    fit.current = fitter;
    const observer = new ResizeObserver(() => {
      if (div.current?.offsetWidth) fitter.fit();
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
  }, [s?.active, hidden]);
  async function send(now: boolean) {
    if (pending) return;
    if (message.trim() || promptFiles.list.length) {
      lock(true);
      const ok = await act(now ? "now" : "send", message, promptFiles.list);
      lock(false);
      if (!ok) return;
      f.msg("");
      promptFiles.clear();
    }
  }
  return (
    <div className="work" hidden={!s?.active || hidden}>
      <article>
        <strong>{s && stripAttached(s.goal)}</strong>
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
                " · 마무리 " + finishPolicy(s.contract!.finish)?.label}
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
        {Object.entries(COMMANDS).map(([cmd, label]) => (
          <button
            key={cmd}
            onClick={() => {
              act("send", "/" + cmd);
              term.current?.focus();
            }}
          >
            {label}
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
          onChange={(e) => f.msg(e.target.value)}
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
  );
}
