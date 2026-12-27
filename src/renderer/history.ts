import { selectionLabel } from "../models";
import {
  finishPolicy,
  PRODUCT,
  providerOf,
  publicationText,
  stripAttached,
  type HistoryEntry,
} from "../shared";
import { name } from "./ui";
// The project's recorded events, arranged for reading: newest goal first and
// newest event first, with stored formats put into words.
const LABELS: Record<string, string> = {
  goal: "목표",
  decision: "결정",
  progress: "진행",
  instruction: "지시",
  verification: "검증",
  publication: "원격",
  finished: "완료",
  contract: "조건",
  workspace: "작업 폴더",
  brief: "에픽",
  provider: "실행 도구",
  model: "모델 · 추론 강도",
  state: "상태",
  tool: "도구",
};
// Events that matter only when tracing what happened step by step.
const DETAILS = new Set(["state", "tool"]);
export type Item = {
  key: number;
  kind: string;
  label: string;
  time: Date;
  text: string;
};
export type Chapter = { task: number; goal: string; items: Item[] };
function words({ kind, text }: HistoryEntry) {
  if (kind === "goal" || kind === "instruction") return stripAttached(text);
  if (kind === "publication") return publicationText(text);
  if (kind === "model") return selectionLabel(text);
  if (kind === "provider") return PRODUCT[providerOf(text)];
  if (kind !== "contract" && kind !== "workspace") return text;
  try {
    const value = JSON.parse(text);
    if (kind === "workspace")
      return [value.branch, value.path && name(value.path)]
        .filter(Boolean)
        .join(" · ");
    const count = (label: string, list?: unknown[]) =>
      list?.length ? label + " " + list.length : "";
    const policy = finishPolicy(value.finish)?.label;
    return [
      count("완료 조건", value.criteria),
      count("검증 명령", value.checks),
      count("사전 허용", value.allow),
      policy ? "마무리 " + policy : "",
    ]
      .filter(Boolean)
      .join(" · ");
  } catch {
    // Cut short for display, or written by hand.
    return text;
  }
}
export function chapters(entries: HistoryEntry[], detailed: boolean) {
  const list: Chapter[] = [];
  entries.forEach((e, key) => {
    let chapter = list.at(-1);
    if (chapter?.task !== e.task)
      list.push((chapter = { task: e.task, goal: "", items: [] }));
    if (e.kind === "goal") {
      chapter.goal = words(e);
      return;
    }
    if (DETAILS.has(e.kind) && !detailed) return;
    chapter.items.push({
      key,
      kind: e.kind,
      label: LABELS[e.kind] ?? e.kind,
      time: new Date(e.time),
      text: words(e),
    });
  });
  for (const chapter of list) chapter.items.reverse();
  return list.reverse();
}
