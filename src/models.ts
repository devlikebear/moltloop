import type { Provider } from "./shared";
export type Tuning = { model: string; effort: string };
export type Models = Partial<Record<Provider, Tuning>>;
export type Catalog = { id: string; levels: string[] }[];
export const DEFAULT: Tuning = { model: "", effort: "" };
export const LEVELS = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: [
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
    "persistent",
  ],
};
export function validModel(id: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.:/+\[\]-]{0,127}$/.test(id);
}
// Only model identifiers and known effort levels cross the IPC boundary.
export function tuningFor(provider: Provider, raw: unknown): Tuning {
  if (raw === undefined) return DEFAULT;
  const { model, effort } = (raw ?? {}) as Partial<Tuning>;
  if (typeof model !== "string" || (model !== "" && !validModel(model)))
    throw Error("모델 ID를 확인하세요");
  if (
    typeof effort !== "string" ||
    (effort !== "" && !LEVELS[provider].includes(effort))
  )
    throw Error("추론 강도를 확인하세요");
  return { model, effort };
}
export function modelArgs(provider: Provider, tuning?: Tuning) {
  const { model, effort } = tuningFor(provider, tuning);
  const args = model ? ["--model", model] : [];
  if (effort)
    args.push(
      ...(provider === "claude"
        ? ["--effort", effort]
        : ["-c", "model_reasoning_effort=" + JSON.stringify(effort)]),
    );
  return args;
}
export function readSelection(text: string) {
  try {
    const { provider, ...rest } = JSON.parse(text);
    if (provider === "claude" || provider === "codex")
      return {
        provider: provider as Provider,
        tuning: tuningFor(provider, rest),
      };
  } catch {}
}
export function selectionLabel(text: string) {
  const entry = readSelection(text);
  if (!entry) return "설정 확인 필요";
  const { model, effort } = entry.tuning;
  return (model || "기본 모델") + " · " + (effort || "기본 추론 강도");
}
