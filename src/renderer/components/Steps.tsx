// The goal flow: choose the project folder, write a goal, refine it with
// Claude, agree on completion and verification terms, then run. One stage
// is current at a time.
const STEPS = ["프로젝트 선택", "목표 입력", "구체화", "조건 합의", "실행 중"];
export function Steps({ step }: { step: number }) {
  return (
    <ol className="steps" aria-label="진행 단계">
      {STEPS.map((label, i) => (
        <li
          key={label}
          aria-current={i === step ? "step" : undefined}
          data-done={i < step || undefined}
        >
          <b>{i < step ? "✓" : i + 1}</b>
          {label}
        </li>
      ))}
    </ol>
  );
}
