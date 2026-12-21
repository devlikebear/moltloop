import { useEffect, useState } from "react";
import type { AppState, DashboardTask, TaskState } from "../../shared";
import { reason, tilde, when, type Act } from "../ui";
const { tasks } = window.loop;
const TABS: [TaskState, string][] = [
  ["active", "진행 중"],
  ["done", "완료"],
  ["archived", "아카이브"],
];
const RUNNING =
  "실행 중인 작업은 보관하거나 삭제할 수 없습니다 · 먼저 작업을 종료하세요";
// The home screen: every recent folder's tasks, split into in progress, done
// and archived. Choosing a task shows its lane's goal setup or terminal.
export function Dashboard({ s, act }: { s: AppState; act: Act }) {
  const [list, set] = useState<DashboardTask[]>();
  const [tab, show] = useState<TaskState>("active");
  const [notice, tell] = useState("");
  const [pending, lock] = useState(false);
  const load = () =>
    tasks("list")
      .then(set)
      .catch((e) => tell(reason(e)));
  // Lane states change while the dashboard is shown: read again on each.
  useEffect(() => {
    void load();
  }, [s]);
  const run = async (
    action: "open" | "archive" | "restore" | "remove",
    t: DashboardTask,
  ) => {
    if (pending) return;
    lock(true);
    tell("");
    try {
      await tasks(action, t.key);
    } catch (e) {
      tell(reason(e));
    }
    lock(false);
    if (action !== "open") void load();
  };
  const shown = (list ?? []).filter((t) => t.state === tab);
  return (
    <div className="dashboard">
      <div className="heading">
        <h1>작업 대시보드</h1>
        <span className="spacer" />
        <button
          className="primary"
          disabled={s.preview}
          onClick={() => act("work")}
        >
          ＋ 새 목표
        </button>
      </div>
      <nav className="tabs" role="tablist" aria-label="작업 상태">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => show(key)}
          >
            {label}{" "}
            <small>{(list ?? []).filter((t) => t.state === key).length}</small>
          </button>
        ))}
      </nav>
      {notice && (
        <p className="notice" role="alert">
          {notice}
        </p>
      )}
      <ul className="tasks" role="tabpanel">
        {list && !shown.length && (
          <li className="empty">
            {tab === "active"
              ? "진행 중인 작업이 없습니다 · ＋ 새 목표로 시작하세요"
              : tab === "done"
                ? "완료된 작업이 없습니다"
                : "보관한 작업이 없습니다"}
          </li>
        )}
        {shown.map((t) => (
          <li
            key={t.key}
            className="task"
            data-state={t.state}
            data-running={t.running || undefined}
          >
            <button
              className="open"
              title={tilde(s.user, t.root) + " · 작업 열기"}
              disabled={pending || s.preview}
              onClick={() => run("open", t)}
            >
              <span className="meta">
                <b>
                  {t.name}
                  {t.slot ? " " + (t.slot + 1) : ""}
                </b>
                <em className="badge">
                  {t.running
                    ? "실행 중"
                    : t.state === "done"
                      ? "완료"
                      : t.state === "archived"
                        ? t.finished
                          ? "보관됨 · 완료"
                          : "보관됨 · 진행 중"
                        : "진행 중"}
                </em>
                <span className="spacer" />
                <time dateTime={t.time}>마지막 활동 {when(t.time)}</time>
              </span>
              <strong>{t.goal}</strong>
              {t.finished && <small className="done">✓ {t.finished}</small>}
            </button>
            <span className="actions">
              {t.running ? (
                <small className="why">{RUNNING}</small>
              ) : (
                <>
                  {t.state === "archived" ? (
                    <button
                      disabled={pending}
                      onClick={() => run("restore", t)}
                    >
                      되돌리기
                    </button>
                  ) : (
                    <button
                      disabled={pending}
                      onClick={() => run("archive", t)}
                    >
                      보관
                    </button>
                  )}
                  <button
                    className="danger"
                    disabled={pending}
                    title="확인 후 이 작업의 기억 기록을 지웁니다 · 프로젝트 파일, 브랜치, worktree는 그대로 둡니다"
                    onClick={() => run("remove", t)}
                  >
                    삭제
                  </button>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p>
        최근 프로젝트 폴더의 작업 창마다 마지막 목표를 보여줍니다. 삭제는
        Moltloop의 기억 기록만 지우며 프로젝트 파일, git 브랜치, worktree는
        건드리지 않습니다.
      </p>
    </div>
  );
}
