import type { AppState } from "../../shared";
import type { Act } from "../ui";
// Checking, reviewing and switching to a new version of this app, shown when
// Moltloop knows where its own source is.
export function UpdateCard({ s, act }: { s: AppState; act: Act }) {
  if (!s.updatable) return null;
  const button = (
    label: string,
    action: Parameters<Act>[0],
    options: { primary?: boolean; disabled?: boolean; title?: string } = {},
  ) => (
    <button
      className={options.primary ? "primary small" : "small"}
      disabled={options.disabled}
      title={options.title}
      onClick={() => act(action)}
    >
      {label}
    </button>
  );
  const review = s.preview || s.phase === "preview";
  const toggle = (
    <label className="switch">
      <input
        type="checkbox"
        checked={s.autoCheck}
        onChange={() => act("watch")}
      />
      <span title="Moltloop 소스의 목표가 끝나면 별도 사본에서 검사하고, 통과하면 모든 작업이 멈췄을 때 버튼 없이 이 앱을 교체합니다. 끄면 자동으로 검사하거나 교체하지 않습니다">
        자동 검증
      </span>
      <small>{s.autoCheck ? "통과하면 자동 교체" : "자동 교체도 꺼짐"}</small>
    </label>
  );
  return (
    <div className="update" aria-label="앱 버전" data-phase={s.phase}>
      {s.label && (
        <p role="status">
          {s.phase === "checking" && "새 버전 검증 중 · "}
          {s.label}
        </p>
      )}
      {s.from && <small>사용 중 · {s.from}</small>}
      {(s.phase === "preview" || s.phase === "waiting") && (
        <details>
          <summary>
            변경 파일 {s.changed.length}개 · 후보 {s.target.slice(0, 8)}
          </summary>
          <pre>{s.changed.join("\n")}</pre>
        </details>
      )}
      {review ? (
        <>
          {button("적용 후 이어가기", "activate", {
            primary: true,
            disabled: !s.safe,
          })}
          {button("후보 폐기", "reject")}
        </>
      ) : s.phase === "checking" ? (
        button("검증 취소", "cancel")
      ) : s.phase === "waiting" ? (
        <>
          {button("적용 취소", "cancel")}
          {toggle}
        </>
      ) : (
        !["applying", "installing"].includes(s.phase) && (
          <>
            {s.install &&
              button("설치하고 다시 시작", "install", {
                primary: true,
                title:
                  "실행 중에 바꿀 수 없는 변경입니다. 확인하면 세션을 종료하고 설치된 앱을 교체합니다",
              })}
            {s.phase === "applied" &&
              !s.verified &&
              button("동작 확인 완료", "confirm", { primary: true })}
            {button("새 버전 검증", "check")}
            {s.rollback &&
              button("이전 버전 복구", "rollback", { disabled: !s.safe })}
            {s.kept &&
              button("설치된 버전으로 되돌리기", "revert", {
                title: "다음 실행부터 설치된 앱의 버전으로 시작합니다",
              })}
            {toggle}
          </>
        )
      )}
    </div>
  );
}
