import { useState } from "react";
import { stripAttached, type AppState } from "../../shared";
import type { Form } from "../hooks/useForm";
import type { Goal } from "../hooks/useGoal";
import { enter, type Act } from "../ui";
import { Chips } from "./Chips";
import { ContractFields } from "./ContractFields";
import { Icon } from "./Icon";
import { ProjectPicker, type Finding } from "./ProjectPicker";
import { RefineChat } from "./RefineChat";
// What starting now will mean, once nothing is missing.
function outcome(g: Goal) {
  const checks = g.terms.checks.length;
  return (
    (checks
      ? `검증 명령 ${checks}개를 통과하면 완료`
      : "검증 명령 없음 · Claude의 보고로 완료") +
    (g.terms.finish !== "off" ? " · git 마무리 포함" : "")
  );
}
// Preparing a goal: its project, the goal itself, the agreed terms and the
// refinement conversation. The action bar stays in view below them.
export function Compose({
  hidden,
  s,
  f,
  g,
  act,
  step,
  enabled,
  report,
}: {
  hidden?: boolean;
  s: AppState;
  f: Form;
  g: Goal;
  act: Act;
  step: number;
  enabled: boolean;
  report: (text: string) => void;
}) {
  const [finding, find] = useState<Finding>();
  const { chat, goalFiles } = f;
  const talking = chat.length > 0 || g.thinking;
  // The person opened the project choices during the conversation.
  const [roomy, widen] = useState(false);
  const resumable = !!s.goal && !s.finished;
  // Exactly one primary action per stage. A found project waiting for
  // consent comes first.
  const lead = finding
    ? "project"
    : step === 0
      ? "folder"
      : step === 2
        ? "answer"
        : step === 3
          ? "start"
          : resumable && !f.goal.trim()
            ? "resume"
            : "refine";
  const tone = (key: string) => (lead === key ? "primary" : undefined);
  return (
    <section
      className="compose"
      hidden={hidden}
      data-talking={talking || undefined}
    >
      <div className="scroll">
        <div className="column">
          {step <= 1 && (
            <h1>
              {!s.chosen
                ? "어느 프로젝트에서 작업할까요?"
                : resumable
                  ? "이전 작업을 이어갈까요?"
                  : s.finished
                    ? "다음 목표는 무엇인가요?"
                    : "어떤 목표를 달성할까요?"}
            </h1>
          )}
          <ProjectPicker
            s={s}
            act={act}
            goal={f.goal}
            finding={finding}
            find={find}
            lead={lead === "folder"}
            fold={talking && !roomy}
            unfold={() => widen(true)}
            enabled={enabled}
            locked={g.locked || s.busy || s.preview}
            pending={g.pending}
            lock={g.lock}
            report={report}
          />
          {!s.chosen && (
            <p className="lead">
              고른 폴더에서 Claude Code가 실제 권한으로 실행됩니다. 처음 여는
              폴더는 신뢰 여부를 직접 선택합니다.
            </p>
          )}
          {s.chosen && s.goal && !talking && (
            <article className="last" data-finished={!!s.finished || undefined}>
              <div>
                {s.finished ? (
                  <em>
                    <Icon name="check" /> {s.finished}
                  </em>
                ) : (
                  <em>멈춘 목표</em>
                )}
                <p>{stripAttached(s.goal)}</p>
              </div>
              <button
                className={tone("resume")}
                disabled={g.locked || s.busy || s.preview}
                onClick={() => g.start("resume")}
              >
                <Icon name="play" /> 이어서 실행
              </button>
            </article>
          )}
          {s.chosen && (
            <>
              <div className="composer" {...goalFiles.zone}>
                <textarea
                  autoFocus={!talking}
                  aria-label="목표"
                  placeholder={
                    resumable
                      ? "또는 새 목표를 적으세요"
                      : "이루고 싶은 결과를 적으세요. 대략 적어도 Claude와 함께 다듬을 수 있습니다"
                  }
                  readOnly={g.locked}
                  value={f.goal}
                  onChange={(e) => f.patch({ goal: e.target.value })}
                  onKeyDown={(e) => {
                    if (!enter(e)) return;
                    // Enter sends: start once terms are agreed, otherwise
                    // begin refining the goal with Claude.
                    e.preventDefault();
                    if (g.canStart) g.start("start");
                    else if (!chat.length && g.canRefine) g.ask(f.goal);
                  }}
                  onPaste={goalFiles.onPaste}
                />
                <Chips disabled={g.locked} files={goalFiles} />
                <footer>
                  <button
                    className="quiet small"
                    disabled={!enabled || g.locked}
                    title="이미지 또는 파일 첨부 · 끌어다 놓거나 붙여넣어도 됩니다"
                    onClick={goalFiles.browse}
                  >
                    <Icon name="clip" /> 파일 첨부
                  </button>
                  <small>↵ 다음 단계 · ⇧↵ 줄바꿈</small>
                </footer>
              </div>
              <ContractFields f={f} locked={g.locked} />
            </>
          )}
        </div>
        {talking && <RefineChat f={f} g={g} lead={lead === "answer"} />}
      </div>
      {s.chosen && (
        <footer className="actions">
          <p role="status">
            {g.field ? (
              // The field may be scrolled out of view: go to it.
              <button
                className="link"
                onClick={() =>
                  document.querySelector<HTMLElement>(g.field!)?.focus()
                }
              >
                {g.missing}
              </button>
            ) : (
              g.missing || outcome(g)
            )}
          </p>
          {!talking && (
            <button
              className={tone("refine")}
              title="Claude가 프로젝트를 살펴보고 질문하며 목표와 완료 조건을 함께 다듬습니다"
              disabled={!g.canRefine}
              onClick={() => g.ask(f.goal)}
            >
              <Icon name="spark" /> AI와 구체화
            </button>
          )}
          <button
            className={tone("start")}
            disabled={!g.canStart}
            onClick={() => g.start("start")}
          >
            <Icon name="play" /> 새 목표 시작
          </button>
        </footer>
      )}
    </section>
  );
}
