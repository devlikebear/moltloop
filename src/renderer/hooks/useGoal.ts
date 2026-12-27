import { useEffect, useState } from "react";
import {
  PRODUCT,
  validTag,
  isRemoteFinish,
  type AppState,
  type Provider,
  type Turn,
} from "../../shared";
import { lines, reason } from "../ui";
import type { Form } from "./useForm";
// The goal being prepared: what is still missing before it can start, one
// refinement turn with the chosen CLI, and the start itself.
export function useGoal({
  s,
  f,
  enabled,
  report,
}: {
  s: AppState;
  f: Form;
  enabled: boolean;
  report: (text: string) => void;
}) {
  // A start or project change is on its way to main.
  const [pending, lock] = useState(false);
  const [thinking, think] = useState(false);
  useEffect(() => () => window.loop.refineCancel?.(), []);
  const terms = {
    criteria: lines(f.criteria),
    checks: lines(f.checks),
    allow: lines(f.allow),
    finish: f.finish,
    tag: f.tag,
  };
  const agreed = terms.criteria.length > 0;
  // Consent covers exactly the policy that was ticked.
  const consented = !isRemoteFinish(f.finish) || f.consent === f.finish;
  const written = !!f.goal.trim() || f.goalFiles.list.length > 0;
  const idle = !s.busy && !pending && !thinking && !s.preview;
  // The one thing to do next and where, or "" when the goal can start.
  const { provider } = f;
  const installed = s.installed[provider];
  const [missing, field] = !installed
    ? [PRODUCT[provider] + "를 먼저 설치하세요"]
    : !s.chosen
      ? ["프로젝트를 먼저 고르세요"]
      : !written
        ? ["목표를 적어 주세요", ".composer textarea"]
        : !agreed
          ? ["완료 조건을 정해야 시작합니다", ".contract textarea"]
          : isRemoteFinish(f.finish) && !terms.checks.length
            ? [
                "원격 작업에는 검증 명령이 필요합니다",
                ".contract textarea:nth-of-type(1)",
              ]
            : isRemoteFinish(f.finish) && terms.allow.length
              ? ["사전 허용 명령을 비워 주세요", ".contract textarea"]
              : f.finish === "release" && !validTag(f.tag.trim())
                ? ["릴리즈 태그를 확인하세요", ".contract input"]
                : !consented
                  ? [
                      "마무리 정책 자동 실행을 승인해야 시작합니다",
                      ".consent input",
                    ]
                  : [""];
  const refinable =
    enabled && installed && typeof window.loop.refine === "function";
  const canStart = idle && !missing;
  const canRefine = idle && refinable && s.chosen && !!f.goal.trim();
  // The CLI answers with questions and a new goal draft, which replaces the
  // composer text so the person can edit or start it.
  async function ask(text: string) {
    if (thinking || pending || !refinable || !text.trim()) return;
    const { chat } = f;
    const history: Turn[] = [...chat, { role: "user", text: text.trim() }];
    f.patch({ chat: history, answer: "" });
    think(true);
    try {
      const r = await window.loop.refine(
        s.scope,
        history.map(({ role, text }) => ({ role, text })),
        chat.length ? f.goal : "",
        f.goalFiles.list,
        chat.length ? terms : { criteria: [], checks: [], allow: [] },
        provider,
        f.tuning,
      );
      f.patch({
        chat: [
          ...history,
          { role: "ai", text: r.reply, ready: r.ready, by: provider },
        ],
        goal: r.goal,
        criteria: r.criteria.join("\n"),
        checks: r.checks.join("\n"),
        // Codex suggests none: keep the rules for a switch back to Claude.
        ...(provider === "claude" && { allow: r.allow.join("\n") }),
        finish: r.finish,
      });
    } catch (e) {
      // Nothing was answered: give the text back to send again.
      f.patch({ chat, answer: chat.length ? text : "" });
      report(reason(e));
    } finally {
      think(false);
    }
  }
  // by: what resumes a stopped goal; a new one starts with the form's choice.
  async function start(mode: "start" | "resume", by?: Provider) {
    if (pending) return;
    lock(true);
    // Save what was typed before the goal leaves the composer.
    f.flush();
    const fresh = mode === "start";
    await window.loop
      .act(
        mode,
        f.goal,
        fresh ? f.goalFiles.list : [],
        s.scope,
        fresh
          ? { ...terms, consent: f.consent, provider, tuning: f.tuning }
          : {
              provider: by,
              tuning:
                by && (f.models[by] || by !== s.provider)
                  ? f.tuningFor(by)
                  : undefined,
            },
      )
      .catch((e) => report(reason(e)));
    lock(false);
  }
  return {
    terms,
    provider,
    agreed,
    missing,
    field,
    pending,
    lock,
    thinking,
    // Reading only: a request or refinement is underway.
    locked: pending || thinking,
    refinable,
    canStart,
    canRefine,
    ask,
    start,
  };
}
export type Goal = ReturnType<typeof useGoal>;
