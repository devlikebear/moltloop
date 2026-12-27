import { useCallback, useEffect, useState } from "react";
import type {
  AppState,
  Board,
  BoardItem,
  BoardRecord,
  BoardTarget,
  Mood,
} from "../../shared";
import { reason, tilde, when, type Act } from "../ui";
import { Drawer } from "./Drawer";
import { Icon, MoodMark } from "./Icon";
import { EPIC_MOODS } from "./EpicScreen";
import { EPIC_STATES, epicOver } from "../../epic";
const GROUPS = [
  ["running", "진행 중", "실행 중인 작업이 없습니다."],
  ["waiting", "대기 중", "기다리는 작업이 없습니다."],
  ["done", "완료", "끝낸 작업이 없습니다."],
] as const;
const mood = (i: BoardItem): Mood =>
  i.kind === "live"
    ? i.attention
      ? "attention"
      : "working"
    : i.kind === "stopped"
      ? "paused"
      : i.kind === "draft"
        ? "ready"
        : "done";
const target = (i: BoardItem): BoardTarget => ({
  root: i.root,
  slot: i.slot,
  task: i.task,
});
// The home dashboard: every chosen folder's running, waiting and finished
// work in one screen. Opening an item goes to the work screen; a finished
// item shows its record without restarting it.
export function Dashboard({
  s,
  act,
  report,
}: {
  s: AppState;
  act: Act;
  report: (text: string) => void;
}) {
  const [board, set] = useState<Board>();
  const [asking, ask] = useState("");
  const [record, view] = useState<BoardRecord & { target: BoardTarget }>();
  const load = () =>
    window.loop
      .dashboard("list")
      .then(set)
      .catch((e) => report(reason(e)));
  // Sessions change status often: reload after a pause. Main parses a
  // history file again only when it changed.
  const signature = JSON.stringify(
    s.lanes.map((l) => [l.id, l.status, l.active, l.mood]),
  );
  useEffect(() => {
    const timer = setTimeout(load, board ? 250 : 0);
    return () => clearTimeout(timer);
  }, [signature, s.epoch, s.draft?.saved]);
  const open = (i: BoardItem, resume = false) =>
    act("open", "", [], { ...target(i), resume });
  const show = async (i: BoardItem) => {
    try {
      const r = await window.loop.dashboard("record", target(i));
      view({ ...r, target: target(i) });
    } catch (e) {
      report(reason(e));
    }
  };
  const showEpic = (id: string) =>
    window.loop.epic("show", { id }).catch((e) => report(reason(e)));
  // Those still going first, then the latest that ended.
  const epics = s.epics
    .toSorted((a, b) => b.changed.localeCompare(a.changed))
    .toSorted((a, b) => Number(epicOver(a.state)) - Number(epicOver(b.state)));
  const close = useCallback(() => view(undefined), []);
  if (!board) return <section className="home" aria-busy="true" />;
  const total = board.running.length + board.waiting.length + board.done.length;
  const held = s.busy || s.preview;
  return (
    <section className="home" aria-label="홈">
      <div className="column">
        <div className="home-head">
          <h1>모든 프로젝트의 작업</h1>
          <div>
            <button
              title="여러 폴더에 걸친 큰 목표를 작업으로 나눠 진행합니다"
              disabled={held}
              onClick={() => showEpic("new")}
            >
              <Icon name="plus" /> 새 에픽
            </button>
            <button
              className="primary"
              disabled={held}
              onClick={() => act("create")}
            >
              <Icon name="plus" /> 새 작업
            </button>
          </div>
        </div>
        <ul className="counts" aria-label="상태별 작업 수">
          {GROUPS.map(([key, label]) => (
            <li key={key} data-group={key}>
              <span>{label}</span>
              <b data-count={key}>{board[key].length}</b>
            </li>
          ))}
        </ul>
        {!!board.skipped && (
          <p className="skipped" role="status">
            <Icon name="alert" /> 손상된 기록 {board.skipped}줄은 건너뛰고
            나머지를 표시했습니다.
          </p>
        )}
        {epics.length > 0 && (
          <section className="group" aria-label="에픽" data-group="epics">
            <h2>
              에픽 <span>{epics.length}</span>
            </h2>
            <ul>
              {epics.map((e) => (
                <li
                  key={e.id}
                  className="item epic-item"
                  data-attention={e.state === "attention" || undefined}
                >
                  <button className="item-main" onClick={() => showEpic(e.id)}>
                    <MoodMark mood={EPIC_MOODS[e.state]} />
                    <span className="item-text">
                      <b>{e.goal}</b>
                      <span className="meta">
                        <span className="status">{EPIC_STATES[e.state]}</span>
                        <span>
                          작업 {e.done}/{e.total}
                        </span>
                        {e.reason && <span>{e.reason}</span>}
                        <time dateTime={e.changed}>{when(e.changed)}</time>
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!total
          ? !epics.length && (
              <div className="empty">
                <h2>아직 작업이 없습니다</h2>
                <p className="lead">
                  새 작업을 만들어 목표를 쓰면 진행 상황과 결과가 여기에
                  모입니다.
                </p>
              </div>
            )
          : GROUPS.map(([key, label, none]) => (
              <section
                key={key}
                className="group"
                aria-label={label}
                data-group={key}
              >
                <h2>
                  {label} <span>{board[key].length}</span>
                </h2>
                {!board[key].length ? (
                  <p className="none">{none}</p>
                ) : (
                  <ul>
                    {board[key].map((i) => (
                      <li
                        key={i.key}
                        className="item"
                        data-kind={i.kind}
                        data-attention={i.attention || undefined}
                      >
                        <button
                          className="item-main"
                          title={tilde(s.user, i.root)}
                          onClick={() =>
                            i.kind === "done" ? show(i) : open(i)
                          }
                        >
                          <MoodMark mood={mood(i)} />
                          <span className="item-text">
                            <b>{i.goal}</b>
                            <span className="meta">
                              <span className="item-project">
                                {i.project}
                                {i.slot ? " " + (i.slot + 1) : ""}
                              </span>
                              {i.epic && (
                                <span className="epic-tag" title={i.epic.goal}>
                                  에픽 · {i.epic.task}
                                </span>
                              )}
                              {i.attention && (
                                <em className="flag">확인 필요</em>
                              )}
                              <span className="status">{i.status}</span>
                              <time dateTime={i.time || undefined}>
                                {when(i.time)}
                              </time>
                            </span>
                            {i.ended && (
                              <span className="ended">
                                <Icon name="check" /> {i.ended}
                              </span>
                            )}
                          </span>
                        </button>
                        {i.kind === "stopped" && (
                          <span className="item-actions">
                            <button
                              className="small"
                              disabled={held}
                              onClick={() => open(i, true)}
                            >
                              <Icon name="play" /> 이어서 실행
                            </button>
                          </span>
                        )}
                        {i.kind === "draft" && (
                          <span className="item-actions">
                            {asking === i.key ? (
                              <>
                                <span role="alert">이 초안을 삭제할까요?</span>
                                <button
                                  className="small danger"
                                  onClick={async () => {
                                    ask("");
                                    await act("forget", i.draft);
                                    await load();
                                  }}
                                >
                                  삭제
                                </button>
                                <button
                                  className="small quiet"
                                  onClick={() => ask("")}
                                >
                                  취소
                                </button>
                              </>
                            ) : (
                              <button
                                className="small quiet"
                                aria-label={i.goal + " 초안 삭제"}
                                onClick={() => ask(i.key)}
                              >
                                삭제
                              </button>
                            )}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
      </div>
      {record && <Record record={record} close={close} act={act} />}
    </section>
  );
}
// A finished task's record, read from its history: nothing is restarted.
export function Record({
  record,
  close,
  act,
}: {
  record: BoardRecord & { target: BoardTarget };
  close: () => void;
  act: Act;
}) {
  return (
    <Drawer title="작업 기록" close={close}>
      <div className="record">
        <p className="lead">
          {record.project} · 기록만 보여 줍니다. 세션을 다시 시작하지 않습니다.
        </p>
        <div className="record-goal">
          {record.ended && (
            <span className="ended">
              <Icon name="check" /> {record.ended}
            </span>
          )}
          <b>{record.goal}</b>
        </div>
        <ol>
          {record.rows.map((r, n) => (
            <li key={n} data-kind={r.kind}>
              <time dateTime={r.time}>{when(r.time)}</time>
              <small>{r.kind}</small>
              <span>{r.text}</span>
            </li>
          ))}
        </ol>
      </div>
      <footer>
        <button
          onClick={() =>
            act("open", "", [], {
              root: record.target.root,
              slot: record.target.slot,
            })
          }
        >
          <Icon name="folder" /> 폴더 열기
        </button>
      </footer>
    </Drawer>
  );
}
