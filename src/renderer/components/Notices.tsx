import type { ReactNode } from "react";
import type { AppState } from "../../shared";
import type { Act } from "../ui";
import { Icon } from "./Icon";
function Notice({
  tone = "bad",
  children,
  close,
}: {
  tone?: "bad" | "ask" | "info";
  children: ReactNode;
  close?: () => void;
}) {
  return (
    <div
      className="notice"
      data-tone={tone}
      role={tone === "info" ? "status" : "alert"}
    >
      {tone !== "info" && <Icon name="alert" />}
      <p>{children}</p>
      {close && (
        <button className="bare" aria-label="알림 닫기" onClick={close}>
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}
// What stops the shown lane, and what went wrong, above its content.
export function Notices({
  s,
  act,
  enabled,
  problem,
  dismiss,
}: {
  s: AppState;
  act: Act;
  enabled: boolean;
  problem: string;
  dismiss: () => void;
}) {
  return (
    <div className="notices">
      {s.phase === "preview" && !s.safe && (
        <Notice tone="info">
          실행 또는 권한 확인이 끝나면 전환할 수 있습니다.
        </Notice>
      )}
      {!enabled && (
        <Notice>
          앱 버전이 일치하지 않아 첨부를 중지했습니다. 새 버전을 검증하세요.
        </Notice>
      )}
      {!s.installed && (
        <Notice>
          Claude Code를 찾지 못했습니다. 터미널에서 <code>claude</code>를
          설치하고 로그인한 뒤 Moltloop를 다시 여세요.
        </Notice>
      )}
      {s.missing && (
        <Notice tone="ask">
          <b>빠지는 변경 있음</b> · {s.missing}
        </Notice>
      )}
      {s.info && (
        <Notice tone="info" close={() => act("clear")}>
          {s.info}
        </Notice>
      )}
      {s.failure && <Notice>{s.failure}</Notice>}
      {s.active && s.mood === "starting" && (
        <Notice tone="info">
          Claude Code를 여는 중입니다. 처음 여는 폴더라면 아래 터미널에서 신뢰
          여부를 선택하세요.
        </Notice>
      )}
      {s.reason ? (
        <Notice tone="ask">
          <b>작업 차단</b> · {s.reason}
        </Notice>
      ) : (
        s.active &&
        s.mood === "attention" && (
          <Notice tone="ask">
            <b>권한 확인 필요</b> · 아래 터미널에서 Claude의 요청에 답하세요
          </Notice>
        )
      )}
      {problem && <Notice close={dismiss}>{problem}</Notice>}
      {s.error && <Notice close={() => act("clear")}>{s.error}</Notice>}
    </div>
  );
}
