import { useState } from "react";
import { selectionLabel } from "../../models";
import {
  EPIC_STATES,
  epicOver,
  TASK_STATES,
  type EpicState,
  type EpicTask,
  type EpicView,
} from "../../epic";
import {
  finishPolicy,
  PRODUCT,
  type AppState,
  type BoardRecord,
  type BoardTarget,
  type EpicAction,
  type Mood,
} from "../../shared";
import { enter, name, reason, when } from "../ui";
import { Record } from "./Dashboard";
import { Scope } from "./EpicCompose";
import { Icon, MoodMark } from "./Icon";
import type { Act } from "../ui";
export const EPIC_MOODS: { [K in EpicState]: Mood } = {
  running: "working",
  verifying: "working",
  attention: "attention",
  paused: "paused",
  done: "done",
  stopped: "paused",
};
const TASK_MOODS: { [K in EpicTask["state"]]: Mood } = {
  waiting: "ready",
  running: "working",
  done: "done",
  failed: "attention",
  cancelled: "paused",
};
const BY = { ai: "오케스트레이터", app: "Moltloop", person: "나" };
const KINDS: { [key: string]: string } = {
  summary: "판단",
  create: "작업 생성",
  order: "순서 변경",
  instruct: "추가 지시",
  retry: "재시도",
  cancel: "작업 취소",
  ask: "확인 요청",
  complete: "완료 선언",
  refused: "거부됨",
  done: "완료",
  failed: "멈춤",
  attention: "확인 필요",
  verification: "통합 검증",
  error: "오류",
  start: "시작",
  pause: "일시정지",
  resume: "재개",
  stop: "중단",
};
// An epic as a whole: its state, its tasks and what was decided and why.
export function EpicScreen({
  s,
  e,
  act,
  report,
}: {
  s: AppState;
  e: EpicView;
  act: Act;
  report: (text: string) => void;
}) {
  const [answer, write] = useState("");
  const [asking, ask] = useState(false);
  const [record, view] = useState<BoardRecord & { target: BoardTarget }>();
  const call = async (
    action: Extract<EpicAction, "pause" | "resume" | "stop">,
  ) => {
    try {
      await window.loop.epic(action, { id: e.id, text: answer });
      write("");
    } catch (err) {
      report(reason(err));
    }
    ask(false);
  };
  // The task's terminal, or its record once no lane holds it.
  const open = async (task: EpicTask) => {
    try {
      const target = await window.loop.epic("task", {
        id: e.id,
        task: task.id,
      });
      if (target)
        view({ ...(await window.loop.dashboard("record", target)), target });
    } catch (err) {
      report(reason(err));
    }
  };
  const over = epicOver(e.state);
  const halted = e.state === "paused" || e.state === "attention";
  const count = e.tasks.filter((t) => t.state === "done").length;
  const total = e.tasks.filter((t) => t.state !== "cancelled").length;
  return (
    <section className="home epic" aria-label="에픽" data-state={e.state}>
      <div className="column">
        <header className="epic-head">
          <MoodMark mood={EPIC_MOODS[e.state]} />
          <div>
            <h1 title={e.terms.goal}>{e.terms.goal}</h1>
            <p className="epic-state" role="status">
              <b>{EPIC_STATES[e.state]}</b>
              <span>
                작업 {count}/{total} 완료
              </span>
              {e.thinking && (
                <span className="thinking">
                  <span>오케스트레이터가 판단하는 중</span>
                </span>
              )}
            </p>
          </div>
          <span className="epic-controls">
            {asking ? (
              <>
                <span role="alert">
                  실행 중인 작업을 끝내고 에픽을 중단할까요?
                </span>
                <button className="small danger" onClick={() => call("stop")}>
                  중단하기
                </button>
                <button className="small quiet" onClick={() => ask(false)}>
                  취소
                </button>
              </>
            ) : (
              !over && (
                <>
                  {!halted && (
                    <button className="small" onClick={() => call("pause")}>
                      일시정지
                    </button>
                  )}
                  {e.state === "attention" && (
                    <button
                      className="small quiet"
                      onClick={() => call("pause")}
                    >
                      일시정지
                    </button>
                  )}
                  <button className="small quiet" onClick={() => ask(true)}>
                    <Icon name="stop" /> 중단
                  </button>
                </>
              )
            )}
          </span>
        </header>
        {halted && (
          <div
            className="epic-halt"
            role="group"
            aria-label="에픽 재개"
            data-state={e.state}
          >
            {e.reason && <p>{e.reason}</p>}
            <div className="row">
              <input
                aria-label="오케스트레이터에게 전할 말"
                placeholder="오케스트레이터에게 전할 답이나 지시 (선택)"
                value={answer}
                onChange={(ev) => write(ev.target.value)}
                onKeyDown={(ev) => enter(ev) && call("resume")}
              />
              <button
                className="primary"
                disabled={s.preview}
                onClick={() => call("resume")}
              >
                <Icon name="play" /> 재개
              </button>
            </div>
          </div>
        )}
        <section className="group" aria-label="작업">
          <h2>
            작업 <span>{e.tasks.length}</span>
          </h2>
          {!e.tasks.length && (
            <p className="none">
              오케스트레이터가 폴더를 살펴보고 첫 작업을 정하면 여기에 나옵니다.
            </p>
          )}
          <ul className="epic-tasks">
            {e.tasks.map((t) => (
              <Task key={t.id} t={t} e={e} open={() => open(t)} />
            ))}
          </ul>
        </section>
        {e.check && (
          <details className="epic-check" data-ok={e.check.ok || undefined}>
            <summary>
              <Icon name={e.check.ok ? "check" : "alert"} /> 최근 통합 검증{" "}
              {e.check.ok ? "통과" : "실패"}
            </summary>
            <pre>{e.check.text}</pre>
          </details>
        )}
        <section className="group" aria-label="결정 이력">
          <h2>결정 이력</h2>
          <ol className="epic-log">
            {e.log.toReversed().map((entry, i) => (
              <li
                key={e.log.length - i}
                data-by={entry.by}
                data-refused={entry.refused || undefined}
              >
                <time dateTime={entry.time}>{when(entry.time)}</time>
                <small>{BY[entry.by]}</small>
                <div>
                  <b>
                    {KINDS[entry.kind] ?? entry.kind}
                    {entry.task && " · " + entry.task}
                  </b>
                  <p>{entry.text}</p>
                  {entry.reason && (
                    <p className="why">
                      {entry.kind === "verification" ? "" : "이유 · "}
                      {entry.reason}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
        <details className="epic-approved">
          <summary>승인한 범위</summary>
          <Scope s={s} terms={e.terms} />
        </details>
      </div>
      {record && (
        <Record record={record} close={() => view(undefined)} act={act} />
      )}
    </section>
  );
}
function Task({ t, e, open }: { t: EpicTask; e: EpicView; open: () => void }) {
  const lane = e.lanes[t.id];
  const waiting = t.state === "running" && lane?.waiting;
  return (
    <li
      className="epic-task"
      data-task={t.id}
      data-state={t.state}
      data-attention={waiting || undefined}
    >
      <MoodMark mood={waiting ? "attention" : TASK_MOODS[t.state]} />
      <div>
        <p className="epic-task-head">
          <b>{t.id}</b>
          <em>{TASK_STATES[t.state]}</em>
          <span className="item-project" title={t.root}>
            {name(t.root)}
          </span>
        </p>
        <p className="epic-goal">{t.goal}</p>
        <p className="meta">
          <span className="epic-model">
            {PRODUCT[t.provider]} ·{" "}
            {selectionLabel(
              JSON.stringify({ provider: t.provider, ...t.tuning }),
            )}
          </span>
          {t.after.length > 0 && <span>선행 작업 {t.after.join(", ")}</span>}
          <span>마무리 {finishPolicy(t.finish)?.label}</span>
          {t.attempts > 0 && <span>재시도 {t.attempts}회</span>}
        </p>
        <p className="why">선택 이유 · {t.why}</p>
        {t.state === "running" && lane && (
          <p className="status">{lane.status}</p>
        )}
        {t.note && <p className="note">{t.note}</p>}
        {t.summary && (
          <details>
            <summary>결과 요약</summary>
            <p>{t.summary}</p>
          </details>
        )}
      </div>
      {t.slot !== undefined && (
        <button
          className="small"
          aria-label={t.id + (lane ? " 터미널 열기" : " 기록 보기")}
          onClick={open}
        >
          {lane ? "터미널 열기" : "기록 보기"}
        </button>
      )}
    </li>
  );
}
