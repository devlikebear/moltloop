import { PRODUCT, PROVIDERS, type AppState, type Provider } from "../../shared";
// The CLI for this goal: it suggests the project, refines the goal and runs
// it. One that is not installed can be chosen; the notice says how to get it.
export function ProviderPicker({
  s,
  value,
  set,
  locked,
}: {
  s: AppState;
  value: Provider;
  set: (value: Provider) => void;
  locked: boolean;
}) {
  return (
    <fieldset className="provider" disabled={locked}>
      <legend>실행 도구</legend>
      {PROVIDERS.map((p) => (
        <label key={p} data-on={p === value || undefined}>
          <input
            type="radio"
            name="provider"
            checked={p === value}
            onChange={() => set(p)}
          />
          {PRODUCT[p]}
          {!s.installed[p] && <small>설치 안 됨</small>}
        </label>
      ))}
      <small>추천 · 구체화 · 실행에 모두 씁니다</small>
    </fieldset>
  );
}
