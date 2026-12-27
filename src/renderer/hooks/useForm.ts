import { DEFAULT } from "../../models";
import { useCallback, useState } from "react";
import { providerFor, type AppState, type Turn } from "../../shared";
import { useFiles } from "./useFiles";
import { useDraft } from "./useDraft";
// Everything the person types in this workspace. It starts from the saved
// draft and is saved again (debounced) as it changes. A started goal opens a
// new workspace, whose draft main has already emptied.
export function useForm(
  s: AppState,
  report: (s: string) => void,
  enabled: boolean,
) {
  const saved = s.draft;
  const [data, set] = useState({
    provider: providerFor(saved, s.lastProvider),
    picked: !!saved?.picked,
    models: saved?.models ?? {},
    goal: saved?.goal ?? "",
    message: saved?.message ?? "",
    note: saved?.note ?? "",
    chat: saved?.chat ?? ([] as Turn[]),
    answer: saved?.answer ?? "",
    // Terms, one per line.
    criteria: saved?.criteria ?? "",
    checks: saved?.checks ?? "",
    allow: saved?.allow ?? "",
    // The project's last policy is the default; consent is given per goal.
    finish: saved?.finish ?? s.contract.finish ?? "off",
    tag: saved?.tag ?? "",
    consent: "",
  });
  const patch = useCallback(
    (change: Partial<typeof data>) =>
      set((old) => ({
        ...old,
        ...change,
        ...(["goal", "criteria", "checks", "allow", "finish", "tag"].some(
          (k) => k in change,
        )
          ? { consent: "" }
          : {}),
      })),
    [],
  );
  const goalFiles = useFiles(saved?.goalFiles ?? [], report, enabled),
    promptFiles = useFiles(saved?.promptFiles ?? [], report, enabled);
  const flush = useDraft(s.scope, !s.preview, {
    ...data,
    goalFiles: goalFiles.list,
    promptFiles: promptFiles.list,
  });
  const tuningFor = (p: typeof data.provider) =>
    data.models[p] ?? s.lastModels?.[p] ?? DEFAULT;
  return {
    ...data,
    tuningFor,
    tuning: tuningFor(data.provider),
    patch,
    goalFiles,
    promptFiles,
    flush,
  };
}
export type Form = ReturnType<typeof useForm>;
