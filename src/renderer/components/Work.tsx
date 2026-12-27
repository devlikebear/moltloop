import { useEffect, useRef, type RefObject } from "react";
import {
  finishPolicy,
  LIMIT,
  PRODUCT,
  providerOf,
  SHORT,
  stripAttached,
  type AppState,
  type Provider,
} from "../../shared";
import type { Form } from "../hooks/useForm";
import type { Goal } from "../hooks/useGoal";
import { useTerminal } from "../hooks/useTerminal";
import { enter, type Act } from "../ui";
import { Chips } from "./Chips";
import { Icon, MoodMark } from "./Icon";
// Each CLI's own commands. Codex picks the model and the effort in one menu
// and has no counterpart for the others.
const COMMANDS: Record<Provider, Record<string, string>> = {
  claude: {
    model: "모델",
    effort: "추론 강도",
    config: "설정",
    chrome: "브라우저",
    mcp: "컴퓨터 · MCP",
  },
  codex: { model: "모델 · 추론 강도", mcp: "MCP" },
};
// The goal being worked on, its state, and the controls of the run.
export function GoalBar({ s, act }: { s: AppState; act: Act }) {
  const { criteria, checks, allow, finish } = s.contract;
  const provider = providerOf(s.provider);
  const agreed = `완료 조건 ${criteria.length} · 검증 명령 ${checks.length}`;
  const terms = useRef<HTMLDetailsElement>(null);
  // The agreed terms float over the terminal: anything else closes them.
  // Captured, since the terminal keeps its own clicks and keys.
  useEffect(() => {
    const close = (e: Event) => {
      const el = terms.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        e.stopPropagation();
      } else if (el.contains(e.target as Node)) return;
      el.open = false;
    };
    addEventListener("pointerdown", close, true);
    addEventListener("keydown", close, true);
    return () => {
      removeEventListener("pointerdown", close, true);
      removeEventListener("keydown", close, true);
    };
  }, []);
  return (
    <div className="goalbar">
      <MoodMark mood={s.mood} />
      <div>
        <strong title={stripAttached(s.goal)}>{stripAttached(s.goal)}</strong>
        <small className="status" role="status" data-mood={s.mood}>
          {provider === "codex" && PRODUCT.codex + " · "}
          {s.status}
        </small>
      </div>
      {!!(criteria.length || checks.length || allow.length) && (
        <details className="terms" ref={terms}>
          <summary title={agreed} aria-label={agreed}>
            <Icon name="list" /> <span>{agreed}</span>
          </summary>
          <div>
            <h3>목표</h3>
            <p>{stripAttached(s.goal)}</p>
            <h3>완료 조건</h3>
            <ul>
              {criteria.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
            {checks.length > 0 && <h3>검증 명령</h3>}
            {checks.map((c, i) => (
              <code key={i}>{c}</code>
            ))}
            {allow.length > 0 && (
              <h3>
                사전 허용 명령
                {provider === "codex" && " · Codex에는 적용되지 않음"}
              </h3>
            )}
            {allow.map((c, i) => (
              <code key={i}>{c}</code>
            ))}
            {finish && (
              <>
                <h3>마무리 정책</h3>
                <p>{finishPolicy(finish)?.label}</p>
              </>
            )}
          </div>
        </details>
      )}
      <button
        className="meter"
        aria-pressed={s.auto}
        title={
          s.auto
            ? `사람 입력 없이 이어간 단계 ${s.count}/${LIMIT} · 누르면 자동 진행을 멈춥니다`
            : "누르면 남은 작업을 계속하도록 지시하고 자동 진행을 켭니다"
        }
        onClick={() => act("toggle")}
      >
        {s.auto ? "자동 진행 켬" : "자동 진행 끔"}
        <span aria-label={`${s.count}/${LIMIT}단계`}>
          {Array.from({ length: LIMIT }, (_, i) => (
            <i key={i} data-on={i < s.count || undefined} />
          ))}
        </span>
      </button>
      <button
        className="quiet"
        title="세션을 끝냅니다. 나중에 이어서 실행할 수 있습니다"
        onClick={() => act("stop")}
      >
        <Icon name="stop" /> 종료
      </button>
    </div>
  );
}
// The running session: the terminal and the prompt bar.
export function Work({
  hidden,
  s,
  f,
  g,
  act,
  enabled,
  prompt,
}: {
  hidden?: boolean;
  s: AppState;
  f: Form;
  g: Goal;
  act: Act;
  enabled: boolean;
  prompt: RefObject<HTMLInputElement | null>;
}) {
  const { message, promptFiles } = f;
  const provider = providerOf(s.provider);
  const codex = provider === "codex";
  const { pending, lock } = g;
  const { box, focus } = useTerminal(s);
  const empty = !message.trim() && !promptFiles.list.length;
  const off = pending || s.preview || empty;
  async function send(now: boolean) {
    if (off) return;
    lock(true);
    const ok = await act(now ? "now" : "send", message, promptFiles.list);
    lock(false);
    if (!ok) return;
    f.patch({ message: "" });
    promptFiles.clear();
  }
  return (
    <div className="work" hidden={hidden}>
      {/* Not named "terminal": xterm gives its own element that class. */}
      <div className="screen">
        <div ref={box} />
      </div>
      <div className="prompt" {...promptFiles.zone}>
        <Chips disabled={pending} files={promptFiles} />
        <input
          ref={prompt}
          aria-label="추가 지시"
          readOnly={pending}
          value={message}
          placeholder="추가 지시 또는 /명령어"
          onChange={(e) => f.patch({ message: e.target.value })}
          onPaste={promptFiles.onPaste}
          onKeyDown={(e) => {
            if (enter(e)) send(e.metaKey);
            // Back to the terminal, to answer a menu or a request there.
            else if (e.key === "Escape") focus();
          }}
        />
        <footer>
          <button
            className="quiet small"
            aria-label="파일 첨부"
            title="이미지 또는 파일 첨부"
            disabled={!enabled || pending}
            onClick={promptFiles.browse}
          >
            <Icon name="clip" />
          </button>
          <span
            className="commands"
            role="group"
            aria-label={SHORT[provider] + " 명령"}
          >
            {Object.entries(COMMANDS[provider]).map(([cmd, label]) => (
              <button
                key={cmd}
                className="quiet small"
                title={"터미널에서 /" + cmd + " 열기"}
                disabled={s.mood === "attention" && !s.reason}
                onClick={() => {
                  act("send", "/" + cmd);
                  focus();
                }}
              >
                {label}
              </button>
            ))}
          </span>
          <button
            className="quiet small"
            aria-pressed={s.suggest && !codex}
            disabled={codex}
            title={
              codex
                ? "Codex는 다음 프롬프트를 추천하지 않아 쓸 수 없습니다"
                : "검증을 마친 응답 뒤에 Claude Code가 추천한 다음 프롬프트를 자동으로 입력합니다. 터미널에 직접 입력하면 취소됩니다"
            }
            onClick={() => act("suggest")}
          >
            추천 자동 입력 {codex ? "· Codex 미지원" : s.suggest ? "켬" : "끔"}
          </button>
          <button
            className="small"
            title="지금 하는 일을 마친 뒤 전달합니다"
            disabled={off}
            onClick={() => send(false)}
          >
            대기열 <kbd>↵</kbd>
          </button>
          <button
            className="primary small"
            title={
              codex
                ? "지금 하는 일의 다음 도구 호출 뒤에 끼워 넣습니다"
                : "지금 하는 일에 바로 끼워 넣습니다"
            }
            disabled={off}
            onClick={() => send(true)}
          >
            즉시 전송 <kbd>⌘↵</kbd>
          </button>
        </footer>
      </div>
    </div>
  );
}
