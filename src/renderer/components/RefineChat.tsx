import { useEffect, useRef } from "react";
import type { Form } from "../hooks/useForm";
import { Markdown } from "./Markdown";
// The goal refinement conversation with Claude.
export function RefineChat({
  f,
  thinking,
  refinable,
  tone,
  ask,
}: {
  f: Form;
  thinking: boolean;
  refinable: boolean;
  tone: (key: string) => string;
  ask: (text: string) => void;
}) {
  const { chat, answer } = f;
  const log = useRef<HTMLOListElement>(null);
  useEffect(() => {
    log.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [chat.length, thinking]);
  return (
    <div className="refine" aria-label="목표 구체화 대화">
      <ol ref={log}>
        {chat.map((t, i) => (
          <li key={i} data-role={t.role}>
            <small>{t.role === "user" ? "나" : "Claude"}</small>
            {t.role === "user" ? t.text : <Markdown text={t.text} />}
            {t.ready && i === chat.length - 1 && (
              <em>
                목표와 조건이 준비됐습니다 · 목표, 완료 조건, 검증 명령, 사전
                허용 명령을 확인하고 새 목표 시작을 누르세요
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
          onChange={(e) => f.setAnswer(e.target.value)}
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
            f.setChat([]);
            f.setAnswer("");
          }}
        >
          대화 지우기
        </button>
      </footer>
    </div>
  );
}
