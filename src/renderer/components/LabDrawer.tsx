import type { AppState } from "../../shared";
import type { Act } from "../ui";
import { Drawer } from "./Drawer";
// The retry policy experiment of this app's own source.
export function LabDrawer({
  s,
  act,
  close,
}: {
  s: AppState;
  act: Act;
  close: () => void;
}) {
  return (
    <Drawer title="재시도 정책 개선" close={close}>
      <p className="lead">
        같은 오류가 세 번 반복되면 재시도 대신 계획을 다시 세우도록 정책을
        고칩니다. Claude에 정책 함수만 보내고 네 사례와 경계 조건을 검사합니다.
      </p>
      <p className="score" role="status">
        {s.score || "아직 검증하지 않았습니다"}
      </p>
      {s.error && (
        <p className="error" role="alert">
          {s.error}
        </p>
      )}
      {s.diff && <Diff text={s.diff} />}
      <footer>
        {s.active ? (
          <p>실행 중인 세션을 종료한 뒤 시작하세요.</p>
        ) : s.busy ? (
          <button onClick={() => act("stop")}>중지</button>
        ) : s.diff ? (
          <>
            <button onClick={() => act("discard")}>폐기</button>
            <button className="primary" onClick={() => act("apply")}>
              로컬에 적용
            </button>
          </>
        ) : (
          <>
            <button onClick={() => act("score")}>검증만 실행</button>
            {s.undo ? (
              <button onClick={() => act("undo")}>되돌리기</button>
            ) : (
              <button className="primary" onClick={() => act("fix")}>
                Claude로 개선
              </button>
            )}
          </>
        )}
      </footer>
    </Drawer>
  );
}
function Diff({ text }: { text: string }) {
  return (
    <pre className="diff">
      {text.split("\n").map((line, i) => (
        <span key={i} data-line={/^[+-](?![+-]{2})/.exec(line)?.[0]}>
          {line + "\n"}
        </span>
      ))}
    </pre>
  );
}
