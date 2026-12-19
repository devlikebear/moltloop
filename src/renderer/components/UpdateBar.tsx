import type { AppState } from "../../shared";
import type { Act } from "../ui";
// Build version, self-update and preview controls, and the notices that
// belong with them.
export function UpdateBar({
  s,
  act,
  enabled,
  problem,
  report,
}: {
  s: AppState;
  act: Act;
  enabled: boolean;
  problem: string;
  report: (s: string) => void;
}) {
  return (
    <>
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
    </>
  );
}
