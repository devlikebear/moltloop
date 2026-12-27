import { useState } from "react";
import { LEVELS, type Catalog, type Tuning } from "../../models";
import { PRODUCT, PROVIDERS, type AppState, type Provider } from "../../shared";

const claude = ["sonnet", "opus", "fable", "haiku"].map((id) => ({
  id,
  levels: id === "haiku" ? [] : LEVELS.claude,
}));
const fallback = [
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-5.5",
  "gpt-5.2",
].map((id) => ({ id, levels: ["low", "medium", "high", "xhigh"] }));
const labels: Record<string, string> = {
  minimal: "최소",
  low: "낮음",
  medium: "보통",
  high: "높음",
  xhigh: "매우 높음",
  max: "최대",
  ultra: "Ultra",
  persistent: "Persistent",
};

function ModelFields({
  provider,
  options,
  tuning,
  change,
}: {
  provider: Provider;
  options: Catalog;
  tuning: Tuning;
  change: (t: Tuning) => void;
}) {
  const { model, effort } = tuning;
  const selected = options.find((item) => item.id === model);
  const [custom, setCustom] = useState(!!model && !selected);
  const levels = selected?.levels ?? LEVELS[provider];
  function choose(id: string) {
    const supported =
      options.find((item) => item.id === id)?.levels ?? LEVELS[provider];
    change({ model: id, effort: supported.includes(effort) ? effort : "" });
  }
  return (
    <div className="model-fields">
      <label className="model-field">
        모델
        <select
          aria-label="모델"
          value={custom ? "*" : model}
          onChange={(e) => {
            const id = e.target.value;
            setCustom(id === "*");
            choose(id === "*" ? "" : id);
          }}
        >
          <option value="">CLI 기본값</option>
          {options.map(({ id }) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
          <option value="*">직접 입력…</option>
        </select>
      </label>
      {custom && (
        <input
          className="model-id"
          aria-label="모델 ID"
          placeholder="모델 ID"
          maxLength={128}
          value={model}
          onChange={(e) => choose(e.target.value.trim())}
        />
      )}
      <label className="model-field">
        추론 강도
        <select
          aria-label="추론 강도"
          disabled={!levels.length}
          value={effort}
          onChange={(e) => change({ model, effort: e.target.value })}
        >
          <option value="">{levels.length ? "CLI 기본값" : "미지원"}</option>
          {levels.map((level) => (
            <option key={level} value={level}>
              {labels[level]} ({level})
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function ProviderPicker({
  s,
  value,
  set,
  locked,
  tuning,
  change,
}: {
  s: AppState;
  value: Provider;
  set: (value: Provider) => void;
  locked: boolean;
  tuning: Tuning;
  change: (t: Tuning) => void;
}) {
  return (
    <fieldset
      className="provider"
      disabled={locked}
      title="프로젝트 추천, 구체화, 실행에 같은 설정을 사용합니다"
    >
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
      <ModelFields
        key={value}
        provider={value}
        options={
          value === "claude"
            ? claude
            : s.codexCatalog?.length
              ? s.codexCatalog
              : fallback
        }
        tuning={tuning}
        change={change}
      />
    </fieldset>
  );
}
