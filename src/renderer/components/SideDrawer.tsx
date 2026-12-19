import { useEffect, useRef, useState } from "react";
import type { AppState } from "../../shared";
import type { Act } from "../ui";
export type Tab = "" | "memory" | "demo";
// Project memory, and the retry policy experiment, as a modal drawer.
export function SideDrawer({
  s,
  tab,
  close,
  act,
  note,
  save,
}: {
  s: AppState;
  tab: Exclude<Tab, "">;
  close: () => void;
  act: Act;
  note: string;
  save: (text: string) => void;
}) {
  const [copied, copy] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  useEffect(() => () => clearTimeout(reset.current), []);
  const title = tab === "memory" ? "프로젝트 기억" : "재시도 정책 개선";
  return (
    <div className="shade" onClick={close}>
      <section
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2>{title}</h2>
          <span className="spacer" />
          <button autoFocus title="Esc로도 닫을 수 있습니다" onClick={close}>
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
                clearTimeout(reset.current);
                reset.current = setTimeout(() => copy(false), 1800);
              }}
            >
              {copied ? "복사 완료" : "인계문 복사"}
            </button>
          </>
        ) : (
          <>
            <p>
              같은 오류가 세 번 반복되면 재시도 대신 계획을 다시 세우도록 정책을
              고칩니다. Claude에 정책 함수만 보내고 네 사례와 경계 조건을
              검사합니다.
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
  );
}
