import type { AppState, Turn } from "../../shared";
import { isRemoteFinish } from "../../shared";
import type { Form } from "../hooks/useForm";
import { list, name, reason, type Act } from "../ui";
import { Chips } from "./Chips";
import { ContractFields } from "./ContractFields";
import { RefineChat } from "./RefineChat";
// The goal composer, the agreed terms and the refinement conversation.
export function GoalSetup({
  s,
  f,
  act,
  enabled,
  pending,
  thinking,
  think,
  report,
  tone,
  start,
}: {
  s: AppState;
  f: Form;
  act: Act;
  enabled: boolean;
  pending: boolean;
  thinking: boolean;
  think: (on: boolean) => void;
  report: (s: string) => void;
  tone: (key: string) => string;
  start: (mode: "start") => void;
}) {
  const { goal, chat, criteria, checks, finish, goalFiles } = f;
  const terms = () => ({
    criteria: list(criteria),
    checks: list(checks),
    allow: list(f.allow),
    finish,
  });
  // Consent covers exactly the policy that was ticked.
  const consented = !isRemoteFinish(finish) || f.consent === finish;
  const agreed = list(criteria).length > 0;
  const refinable = enabled && typeof window.loop.refine === "function";
  const canStart = !(
    s.busy ||
    pending ||
    thinking ||
    s.preview ||
    !s.chosen ||
    !(goal.trim() || goalFiles.list.length) ||
    !agreed ||
    !consented ||
    !s.installed
  );
  const canRefine =
    refinable &&
    !thinking &&
    !pending &&
    !s.preview &&
    s.installed &&
    s.chosen &&
    !!goal.trim();
  // One refinement turn: Claude answers with questions and a new goal draft,
  // which replaces the composer text so the person can edit or start it.
  async function ask(text: string) {
    if (thinking || pending || !text.trim()) return;
    const history: Turn[] = [...chat, { role: "user", text: text.trim() }];
    f.setChat(history);
    f.setAnswer("");
    think(true);
    try {
      const r = await window.loop.refine(
        s.scope,
        history.map(({ role, text }) => ({ role, text })),
        chat.length ? goal : "",
        goalFiles.list,
        chat.length ? terms() : { criteria: [], checks: [], allow: [] },
      );
      f.setChat([...history, { role: "ai", text: r.reply, ready: r.ready }]);
      f.write(r.goal);
      f.setCriteria(r.criteria.join("\n"));
      f.setChecks(r.checks.join("\n"));
      f.setAllow(r.allow.join("\n"));
      f.setFinish(r.finish);
    } catch (e) {
      report(reason(e));
    } finally {
      think(false);
    }
  }
  return (
    // Beside a conversation these become two columns in a wide window.
    <div className="setup">
      <div className="goal">
        <div
          className="composer"
          data-refining={chat.length > 0 || undefined}
          {...goalFiles.zone}
        >
          <textarea
            aria-label="목표"
            placeholder="목표를 입력하세요 · Enter 전송, Shift+Enter 줄바꿈 · 이미지와 파일은 끌어다 놓거나 붙여넣기"
            readOnly={pending || thinking}
            value={goal}
            onChange={(e) => f.write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
                return;
              // Enter sends: start once terms are agreed, otherwise
              // begin refining the goal with Claude.
              e.preventDefault();
              if (canStart) start("start");
              else if (!chat.length && canRefine) ask(goal);
            }}
            onPaste={goalFiles.onPaste}
          />
          <Chips disabled={pending} files={goalFiles} />
          <footer>
            <button
              className="quiet"
              disabled={!enabled || pending}
              onClick={goalFiles.browse}
              title="이미지 또는 파일 첨부"
            >
              ＋ 첨부
            </button>
            {/* The goal is written and refined first; its folder can still
              change here before it starts, keeping the draft. */}
            <button
              className="where quiet"
              title={s.root + " · 다른 폴더에서 시작하려면 누르세요"}
              disabled={pending || thinking || s.busy || s.preview}
              onClick={() => act("folder")}
            >
              ▱ {name(s.root)} ⌄
            </button>
            {s.shared && finish === "off" && (
              <span
                className="shared"
                title="다른 작업 창이 같은 폴더에서 작업합니다. 마무리 정책을 켜면 이 목표는 전용 브랜치·워크트리에서 작업합니다"
              >
                같은 폴더 동시 작업
              </span>
            )}
            <span>
              {!list(criteria).length
                ? "완료 조건을 정해야 시작합니다"
                : !consented
                  ? "마무리 정책 자동 실행을 승인해야 시작합니다"
                  : (list(checks).length
                      ? "검증 명령 통과 시 완료"
                      : "검증 명령 없음 · Claude 보고로 완료") +
                    (finish !== "off" ? " · git 마무리 후 완료" : "")}
            </span>
            {!chat.length && (
              <button
                className={tone("refine")}
                title="Claude가 프로젝트를 살펴보고 질문하며 목표와 완료 조건을 함께 다듬습니다"
                disabled={!canRefine}
                onClick={() => ask(goal)}
              >
                AI와 구체화　✦
              </button>
            )}
            <button
              className={tone("start")}
              disabled={!canStart}
              title={
                !list(criteria).length
                  ? "완료 조건을 하나 이상 정해야 시작할 수 있습니다"
                  : !consented
                    ? "마무리 정책의 자동 실행 승인을 체크하세요"
                    : ""
              }
              onClick={() => start("start")}
            >
              새 목표 시작　↗
            </button>
          </footer>
        </div>
        <ContractFields f={f} locked={pending || thinking} />
      </div>
      {(chat.length > 0 || thinking) && (
        <RefineChat
          f={f}
          thinking={thinking}
          refinable={refinable}
          tone={tone}
          ask={ask}
        />
      )}
    </div>
  );
}
