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
// Offered when a CLI has no catalog of its own to read.
const CLAUDE: Catalog = ["sonnet", "opus", "fable", "haiku"].map((id) => ({
  id,
  levels: id === "haiku" ? [] : LEVELS.claude,
}));
const CODEX: Catalog = [
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-5.5",
  "gpt-5.2",
].map((id) => ({ id, levels: ["low", "medium", "high", "xhigh"] }));
// The models a CLI is known to take, with the effort levels of each.
export const modelOptions = (provider: Provider, codex?: Catalog) =>
  provider === "claude" ? CLAUDE : codex?.length ? codex : CODEX;
// What a program may choose from: a CLI that is not installed has no entry.
export type Choices = Partial<Record<Provider, Catalog>>;
export const choices = (
  installed: Record<Provider, boolean>,
  codex?: Catalog,
): Choices => ({
  ...(installed.claude && { claude: modelOptions("claude") }),
  ...(installed.codex && { codex: modelOptions("codex", codex) }),
});
// The levels a model takes; the CLI's default model takes any of its own.
export const levelsOf = (provider: Provider, model: string, list: Catalog) =>
  model ? list.find((m) => m.id === model)?.levels : LEVELS[provider];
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
