import type { ReactNode } from "react";
import {
  FINISH,
  FINISH_POLICIES,
  finishPolicy,
  SHORT,
  isRemoteFinish,
} from "../../shared";
import type { Form } from "../hooks/useForm";
export function Field({
  label,
  hint,
  value,
  set,
  locked,
  placeholder,
  code,
  title,
  inert,
}: {
  label: ReactNode;
  hint: ReactNode;
  value: string;
  set: (text: string) => void;
  locked: boolean;
  placeholder: string;
  code?: boolean;
  title?: string;
  // What is written here has no effect with the chosen CLI.
  inert?: boolean;
}) {
  return (
    <label title={title} data-inert={inert || undefined}>
      <span>{label}</span>
      <textarea
        className={code ? "code" : undefined}
        spellCheck={!code}
        placeholder={placeholder}
        readOnly={locked}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
      <small>{hint}</small>
    </label>
  );
}
// Completion conditions, verification commands, pre-allowed commands and
// the wrap-up policy the person agrees to before a goal starts.
export function ContractFields({ f, locked }: { f: Form; locked: boolean }) {
  const { finish, consent, patch } = f;
  // Codex has no rule of the same meaning: say so rather than drop it quietly.
  const inert = f.provider === "codex";
  return (
    <div className="contract" role="group" aria-label="완료 조건과 검증 조건">
      <Field
        label={<>완료 조건 {!f.criteria.trim() && <em>필수</em>}</>}
        hint={`한 줄에 하나 · ${SHORT[f.provider]}가 조건마다 증거를 보여야 합니다`}
        placeholder="끝났다고 볼 결과를 적으세요"
        locked={locked}
        value={f.criteria}
        set={(criteria) => patch({ criteria })}
      />
      <Field
        label="검증 명령"
        hint="Moltloop가 직접 실행 · 모두 통과해야 완료"
        placeholder="npm test"
        code
        locked={locked}
        value={f.checks}
        set={(checks) => patch({ checks })}
      />
      <Field
        label="사전 허용 명령"
        hint={
          isRemoteFinish(finish)
            ? "원격 작업에서는 비워 주세요"
            : inert
              ? f.allow.trim()
                ? "Codex에는 적용되지 않습니다 · 필요한 명령은 터미널에서 승인을 묻습니다"
                : "Codex는 지원하지 않습니다 · 필요한 명령은 터미널에서 승인을 묻습니다"
              : "권한을 묻지 않고 실행할 명령"
        }
        placeholder="Bash(npm i -D electron-builder)"
        title="이 목표에 필요한 명령을 시작 전에 허용해 권한 확인이나 자동 모드 차단으로 멈추지 않게 합니다. Claude Code 권한 규칙 형식으로 한 줄에 하나씩 적습니다. Bash 전체를 여는 규칙은 쓸 수 없습니다"
        code
        // Rules already written can still be removed.
        locked={locked || (inert && !f.allow.trim())}
        inert={inert}
        value={f.allow}
        set={(allow) => patch({ allow })}
      />
      <div className="finish">
        <span id="finish">마무리 정책</span>
        <select
          aria-label="마무리 정책"
          aria-describedby="finish-hint"
          disabled={locked}
          value={finish}
          onChange={(e) => patch({ finish: e.target.value })}
        >
          {FINISH.map((value) => (
            <option key={value} value={value}>
              {FINISH_POLICIES[value].label}
            </option>
          ))}
        </select>
        {finish === "release" && (
          <label>
            릴리즈 태그{" "}
            <input
              aria-label="릴리즈 태그"
              placeholder="v1.2.3"
              disabled={locked}
              value={f.tag}
              onChange={(e) => patch({ tag: e.target.value })}
            />
          </label>
        )}
        {isRemoteFinish(finish) && (
          <label className="consent">
            <input
              type="checkbox"
              disabled={locked}
              checked={consent === finish}
              onChange={(e) =>
                patch({ consent: e.target.checked ? finish : "" })
              }
            />
            <span>
              푸시·PR
              {finish !== "pr" && "·머지"}
              {finish === "release" && "·릴리즈"} 자동 실행 승인
            </span>
          </label>
        )}
        <small id="finish-hint">{finishPolicy(finish)?.description}</small>
      </div>
    </div>
  );
}
