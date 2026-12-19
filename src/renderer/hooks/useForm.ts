import { useState } from "react";
import type { AppState, Turn } from "../../shared";
import { useFiles } from "./useFiles";
import { useDraft } from "./useDraft";
// Everything the person types in this workspace. It starts from the saved
// draft and is saved again (debounced) as it changes.
export function useForm(
  s: AppState,
  report: (s: string) => void,
  enabled: boolean,
) {
  const [goal, write] = useState(s.draft?.goal ?? ""),
    [message, msg] = useState(s.draft?.message ?? ""),
    [note, save] = useState(s.draft?.note ?? ""),
    [chat, setChat] = useState<Turn[]>(s.draft?.chat ?? []),
    [answer, setAnswer] = useState(s.draft?.answer ?? ""),
    [criteria, setCriteria] = useState(s.draft?.criteria ?? ""),
    [checks, setChecks] = useState(s.draft?.checks ?? ""),
    [allow, setAllow] = useState(s.draft?.allow ?? ""),
    // The project's last policy is the default; consent is given per goal.
    [finish, setFinish] = useState(
      s.draft?.finish ?? s.contract?.finish ?? "off",
    ),
    [consent, setConsent] = useState(s.draft?.consent ?? "");
  const goalFiles = useFiles(s.draft?.goalFiles ?? [], report, enabled),
    promptFiles = useFiles(s.draft?.promptFiles ?? [], report, enabled);
  const draft = useDraft(s.scope, !s.preview, {
    goal,
    message,
    note,
    goalFiles: goalFiles.list,
    promptFiles: promptFiles.list,
    chat,
    answer,
    criteria,
    checks,
    allow,
    finish,
    consent,
  });
  return {
    goal,
    write,
    message,
    msg,
    note,
    save,
    chat,
    setChat,
    answer,
    setAnswer,
    criteria,
    setCriteria,
    checks,
    setChecks,
    allow,
    setAllow,
    finish,
    setFinish,
    consent,
    setConsent,
    goalFiles,
    promptFiles,
    draft,
    // The goal started: empty the goal composer, keep the prompt bar.
    clearGoal() {
      write("");
      goalFiles.clear();
      setChat([]);
      setAnswer("");
      setCriteria("");
      setChecks("");
      setAllow("");
      setConsent("");
      draft.reset({
        goal: "",
        message,
        note,
        goalFiles: [],
        promptFiles: promptFiles.list,
        chat: [],
        answer: "",
        criteria: "",
        checks: "",
        allow: "",
        finish,
        consent: "",
      });
    },
  };
}
export type Form = ReturnType<typeof useForm>;
