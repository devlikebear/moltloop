import {
  FINISH,
  FINISH_POLICIES,
  finishPolicy,
  isRemoteFinish,
} from "../../shared";
import type { Form } from "../hooks/useForm";
// Completion conditions, verification commands, pre-allowed commands and
// the wrap-up policy the person agrees to before a goal starts.
export function ContractFields({
  f,
  locked,
}: {
  f: Form;
  // Reading only: a request or refinement is underway.
  locked: boolean;
}) {
  const { finish, consent } = f;
  return (
    <div className="contract" aria-label="완료 조건과 검증 조건">
      <label>
        <span>
          완료 조건 <small>한 줄에 하나 · 필수</small>
        </span>
        <textarea
          placeholder="끝났다고 볼 결과를 적으세요 · AI와 구체화로 함께 정할 수 있습니다"
          readOnly={locked}
          value={f.criteria}
          onChange={(e) => f.setCriteria(e.target.value)}
        />
      </label>
      <label>
        <span>
          검증 명령 <small>DONE 뒤 Moltloop가 실행 · 모두 통과해야 완료</small>
        </span>
        <textarea
          placeholder="npm test"
          spellCheck={false}
          readOnly={locked}
          value={f.checks}
          onChange={(e) => f.setChecks(e.target.value)}
        />
      </label>
      <label>
        <span>
          사전 허용 명령 <small>권한 확인 없이 실행</small>
        </span>
        <textarea
          placeholder="Bash(npm i -D electron-builder)"
          title="이 목표에 필요한 명령을 시작 전에 허용해 권한 확인이나 자동 모드 차단으로 멈추지 않게 합니다. Claude Code 권한 규칙 형식으로 한 줄에 하나씩 적습니다. Bash 전체를 여는 규칙은 쓸 수 없습니다"
          spellCheck={false}
          readOnly={locked}
          value={f.allow}
          onChange={(e) => f.setAllow(e.target.value)}
        />
      </label>
      <div className="finish">
        <span>
          마무리 정책 <small>git 처리</small>
        </span>
        <select
          aria-label="마무리 정책"
          title={finishPolicy(finish)?.description}
          disabled={locked}
          value={finish}
          onChange={(e) => f.setFinish(e.target.value)}
        >
          {FINISH.map((value) => (
            <option key={value} value={value}>
              {FINISH_POLICIES[value].label}
            </option>
          ))}
        </select>
        {isRemoteFinish(finish) && (
          <label className="consent">
            <input
              type="checkbox"
              disabled={locked}
              checked={consent === finish}
              onChange={(e) => f.setConsent(e.target.checked ? finish : "")}
            />
            <span>
              푸시·PR
              {finish !== "pr" && "·머지"}
              {finish === "release" && "·릴리즈"} 자동 실행 승인
            </span>
          </label>
        )}
      </div>
      <small className="policy">
        마무리 정책 · {finishPolicy(finish)?.description}
      </small>
    </div>
  );
}
