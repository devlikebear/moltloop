import type { ReactNode } from "react";
import {
  INSTALL,
  PRODUCT,
  providerOf,
  SHORT,
  type AppState,
  type Provider,
} from "../../shared";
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
  choice,
  enabled,
  problem,
  dismiss,
}: {
  s: AppState;
  act: Act;
  // The CLI chosen for the goal being written.
  choice: Provider;
  enabled: boolean;
  problem: string;
  dismiss: () => void;
}) {
  const running = providerOf(s.provider);
  // An epic covers the lane these are about.
  const lane = !s.epic;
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
      {lane && !s.active && !s.installed[choice] && (
        <Notice>
          {PRODUCT[choice]}를 찾지 못했습니다. {INSTALL[choice]}. 설치한 뒤
          Moltloop를 다시 여세요.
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
      {lane && s.active && s.mood === "starting" && (
        <Notice tone="info">
          {PRODUCT[running]}를 여는 중입니다. 처음 여는 폴더라면 아래 터미널에서
          신뢰 여부를 선택하세요.
          {running === "codex" &&
            " 훅 검토 화면이 나오면 Moltloop 훅을 확인하고 신뢰해야 목표 전달, 자동 진행과 검증이 동작합니다."}
        </Notice>
      )}
      {lane && s.reason ? (
        <Notice tone="ask">
          <b>작업 차단</b> · {s.reason}
        </Notice>
      ) : (
        lane &&
        s.active &&
        s.mood === "attention" && (
          <Notice tone="ask">
            <b>권한 확인 필요</b> · 아래 터미널에서 {SHORT[running]}의 요청에
            답하세요
          </Notice>
        )
      )}
      {problem && <Notice close={dismiss}>{problem}</Notice>}
      {s.error && <Notice close={() => act("clear")}>{s.error}</Notice>}
    </div>
  );
}
