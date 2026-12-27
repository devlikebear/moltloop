import { useEffect, useRef } from "react";
import { providerOf, SHORT, type Turn } from "../../shared";
import type { Form } from "../hooks/useForm";
import type { Goal } from "../hooks/useGoal";
import { enter } from "../ui";
import { Markdown } from "./Markdown";
// The goal refinement conversation; each answer names the CLI that gave it.
export function RefineChat({
  f,
  g,
  lead,
}: {
  f: Pick<Form, "chat" | "answer"> & {
    patch: (change: { chat?: Turn[]; answer?: string }) => void;
  };
  g: Pick<Goal, "thinking" | "provider" | "refinable" | "ask">;
  lead: boolean;
}) {
  const { chat, answer } = f;
  const { thinking } = g;
  const log = useRef<HTMLOListElement>(null);
  const reply = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const box = log.current!;
    const last = box.lastElementChild as HTMLElement | null;
    // Show the newest message from its first line.
    if (last) box.scrollTop = last.offsetTop - box.offsetTop - 12;
    // The next thing to do is to answer.
    if (!thinking && chat.at(-1)?.role === "ai") reply.current?.focus();
  }, [chat.length, thinking]);
  return (
    <div className="refine" role="group" aria-label="목표 구체화 대화">
      <ol ref={log} aria-live="polite">
        {chat.map((t, i) => (
          <li key={i} data-role={t.role}>
            <small>{t.role === "user" ? "나" : SHORT[providerOf(t.by)]}</small>
            {t.role === "ai" ? <Markdown text={t.text} /> : t.text}
            {t.ready && i === chat.length - 1 && (
              <em>
                목표와 조건이 준비됐습니다 · 내용을 확인하고 목표를 시작하세요
              </em>
            )}
          </li>
        ))}
        {thinking && (
          <li data-role="ai" className="thinking">
            <small>{SHORT[g.provider]}</small>
            <span>프로젝트를 살펴보며 목표를 다듬는 중</span>
            <button className="link" onClick={() => window.loop.refineCancel()}>
              취소
            </button>
          </li>
        )}
      </ol>
      <footer>
        <textarea
          ref={reply}
          aria-label="구체화 답변"
          placeholder="답변하거나 바꿀 점을 적으세요"
          readOnly={thinking}
          value={answer}
          onChange={(e) => f.patch({ answer: e.target.value })}
          onKeyDown={(e) => {
            if (!enter(e)) return;
            e.preventDefault();
            g.ask(answer);
          }}
        />
        <div>
          <button
            className="quiet small"
            disabled={thinking}
            title="대화를 지웁니다. 목표와 조건은 그대로 둡니다"
            onClick={() => f.patch({ chat: [], answer: "" })}
          >
            대화 지우기
          </button>
          <button
            className={lead ? "primary small" : "small"}
            disabled={!g.refinable || thinking || !answer.trim()}
            onClick={() => g.ask(answer)}
          >
            답변 보내기 <kbd>↵</kbd>
          </button>
        </div>
      </footer>
    </div>
  );
}
