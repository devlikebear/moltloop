import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AppState,
  Board,
  BoardItem,
  BoardRecord,
  BoardTarget,
} from "../../shared";
import { reason, tilde, when, type Act } from "../ui";
const GROUPS = [
  ["running", "진행 중"],
  ["waiting", "대기 중"],
  ["done", "완료"],
] as const;
// The home dashboard: every known folder's running, waiting and finished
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
  // Live sessions change status often: reload after a pause. Main reads a
  // history file again only when it changed.
  const signature = JSON.stringify(
    s.lanes.map((l) => [l.id, l.status, l.active, l.attention]),
  );
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () =>
        window.loop
          .dashboard("list")
          .then((b) => live && set(b))
          .catch((e) => live && report(reason(e))),
      board ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [signature, s.epoch, s.draft?.saved]);
  const target = (i: BoardItem): BoardTarget => ({
    root: i.root,
    slot: i.slot,
    task: i.task,
  });
  const open = (i: BoardItem, resume = false) =>
    act("open", "", [], { ...target(i), resume });
  const show = async (i: BoardItem) => {
    try {
      view({
        ...(await window.loop.dashboard("record", target(i))),
        target: target(i),
      });
    } catch (e) {
      report(reason(e));
    }
  };
  const close = useCallback(() => view(undefined), []);
  if (!board) return <div className="board" aria-busy="true" />;
  const total = board.running.length + board.waiting.length + board.done.length;
  return (
    <div className="board">
      <div className="board-head">
        <div>
          <small>●　홈</small>
          <h1>모든 프로젝트의 작업</h1>
        </div>
        <button
          className="primary"
          disabled={s.busy || s.preview}
          onClick={() => act("create")}
        >
          ＋ 새 작업
        </button>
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
        <p className="skipped">
          손상된 기록 {board.skipped}줄은 건너뛰고 나머지를 표시했습니다.
        </p>
      )}
      {!total ? (
        <div className="empty">
          <b>아직 작업이 없습니다</b>
          <p>
            새 작업을 만들어 목표를 쓰면, 진행 상황과 결과가 여기에 모입니다.
          </p>
        </div>
      ) : (
        GROUPS.map(([key, label]) => (
          <section
            key={key}
            className="group"
            aria-label={label}
            data-group={key}
          >
            <h3>
              {label} <span>{board[key].length}</span>
            </h3>
            {!board[key].length ? (
              <p className="none">
                {key === "running"
                  ? "실행 중인 작업이 없습니다."
                  : key === "waiting"
                    ? "기다리는 작업이 없습니다."
                    : "끝낸 작업이 없습니다."}
              </p>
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
                      onClick={() => (i.kind === "done" ? show(i) : open(i))}
                    >
                      <b>{i.goal}</b>
                      <span className="meta">
                        <span className="item-project">
                          {i.project}
                          {i.slot ? " " + (i.slot + 1) : ""}
                        </span>
                        {i.attention && <em className="flag">확인 필요</em>}
                        <span className="status">{i.status}</span>
                        <time dateTime={i.time || undefined}>
                          {when(i.time)}
                        </time>
                      </span>
                      {i.ended && <span className="ended">✓ {i.ended}</span>}
                    </button>
                    <span className="item-actions">
                      {i.kind === "stopped" && (
                        <button
                          disabled={s.busy || s.preview}
                          onClick={() => open(i, true)}
                        >
                          이어서 실행
                        </button>
                      )}
                      {i.kind === "draft" &&
                        (asking === i.key ? (
                          <>
                            <span role="alert">이 초안을 삭제할까요?</span>
                            <button
                              className="danger"
                              onClick={async () => {
                                ask("");
                                await act("forget", i.draft);
                                set(await window.loop.dashboard("list"));
                              }}
                            >
                              삭제
                            </button>
                            <button className="quiet" onClick={() => ask("")}>
                              취소
                            </button>
                          </>
                        ) : (
                          <button
                            className="quiet"
                            aria-label={i.goal + " 초안 삭제"}
                            onClick={() => ask(i.key)}
                          >
                            삭제
                          </button>
                        ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))
      )}
      {record && <Record record={record} close={close} act={act} />}
    </div>
  );
}
function Record({
  record,
  close,
  act,
}: {
  record: BoardRecord & { target: BoardTarget };
  close: () => void;
  act: Act;
}) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  return (
    <div className="shade" onClick={close}>
      <div
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label="작업 기록"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2>작업 기록</h2>
          <span className="spacer" />
          <button ref={first} title="Esc로도 닫을 수 있습니다" onClick={close}>
            닫기　×
          </button>
        </header>
        <p>
          {record.project} · 기록만 보여 줍니다. 세션을 다시 시작하지 않습니다.
        </p>
        <article data-finished="">
          {record.ended && <em className="done">✓ {record.ended}</em>}
          <b>{record.goal}</b>
        </article>
        <ol className="record">
          {record.rows.map((r, n) => (
            <li key={n} data-kind={r.kind}>
              <time dateTime={r.time}>{when(r.time)}</time>
              <small>{r.kind}</small>
              <span>{r.text}</span>
            </li>
          ))}
        </ol>
        <footer>
          <span />
          <button
            onClick={() =>
              act("open", "", [], {
                root: record.target.root,
                slot: record.target.slot,
              })
            }
          >
            폴더 열기　→
          </button>
        </footer>
      </div>
    </div>
  );
}
