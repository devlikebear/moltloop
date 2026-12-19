import { useEffect, useState } from "react";
import type {
  AppState,
  ProjectChoice,
  ProjectSuggestion,
  ProjectSummary,
} from "../../shared";
import { name, reason, tilde, type Act } from "../ui";
// Finding the project for a goal in the project step. Nothing is created or
// switched until the person confirms: an existing project Claude suggested,
// or a new project (a git folder under the projects base) with a name.
export type Finding =
  | { phase: "finding" }
  | {
      phase: "confirm";
      suggestion: ProjectSuggestion & { project: ProjectSummary };
    }
  | { phase: "new"; name: string; reason: string };
export function ProjectPicker({
  s,
  act,
  goal,
  finding,
  find,
  tone,
  enabled,
  locked,
  pending,
  lock,
  report,
}: {
  s: AppState;
  act: Act;
  goal: string;
  finding: Finding | undefined;
  find: (
    f: Finding | undefined | ((old?: Finding) => Finding | undefined),
  ) => void;
  tone: (key: string) => string;
  enabled: boolean;
  // A request, refinement or preview is underway.
  locked: boolean;
  pending: boolean;
  lock: (on: boolean) => void;
  report: (s: string) => void;
}) {
  const projectable = enabled && typeof window.loop.project === "function";
  const [topic, setTopic] = useState(""),
    [base, setBase] = useState("");
  // Recent projects not already open in this or another lane.
  const others = (s.recent ?? [])
    .filter((p) => !s.lanes.some((l) => l.root === p))
    .slice(0, 5);
  useEffect(() => {
    if (!projectable || s.preview) return;
    window.loop
      .project("list", s.scope)
      .then((r) => setBase(r.base))
      .catch(() => {});
    return () => window.loop.projectCancel?.();
  }, []);
  async function suggestProject() {
    const text = topic.trim() || goal.trim();
    if (!text || finding || locked) return;
    if (!topic.trim()) setTopic(text);
    find({ phase: "finding" });
    try {
      const r = await window.loop.project("suggest", s.scope, text);
      find((f) =>
        f?.phase !== "finding"
          ? f
          : r.project
            ? { phase: "confirm", suggestion: { ...r, project: r.project } }
            : { phase: "new", name: r.name, reason: r.reason },
      );
    } catch (e) {
      find((f) => (f?.phase === "finding" ? undefined : f));
      report(reason(e));
    }
  }
  function cancelFinding() {
    window.loop.projectCancel?.();
    find(undefined);
  }
  // Apply the confirmed choice. The main process selects the folder and
  // carries the typed goal into its composer; this view is then replaced.
  async function useProject(
    choice: Extract<ProjectChoice, { kind: "project" | "new" }>,
  ) {
    if (pending) return;
    lock(true);
    try {
      await window.loop.project("use", s.scope, {
        choice,
        goal: topic.trim() || goal.trim(),
      });
      find(undefined);
    } catch (e) {
      report(reason(e));
    } finally {
      lock(false);
    }
  }
  return (
    <div className="project" aria-label="프로젝트 폴더">
      <div>
        <small>프로젝트</small>
        {s.chosen ? (
          <>
            <span className="name">{name(s.root)}</span>
            <code title={s.root}>{tilde(s.user, s.root)}</code>
          </>
        ) : (
          <span className="name">아직 고르지 않았습니다</span>
        )}
      </div>
      <button
        className={tone("folder")}
        disabled={locked}
        title="Claude Code가 작업할 폴더를 고릅니다"
        onClick={() => act("folder")}
      >
        {s.chosen ? "다른 폴더…" : "폴더 선택…"}
      </button>
      {others.length > 0 && (
        <ul aria-label="최근 프로젝트">
          {others.map((p) => (
            <li key={p}>
              <button
                className="quiet"
                title={p}
                disabled={locked}
                onClick={() => act("folder", p)}
              >
                {name(p)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {projectable && !finding && (
        <form
          className="finder"
          aria-label="목표로 프로젝트 찾기"
          onSubmit={(e) => {
            e.preventDefault();
            suggestProject();
          }}
        >
          <input
            aria-label="어떤 작업인가요?"
            placeholder="어떤 작업인가요? · Claude가 맞는 프로젝트를 찾거나 새로 만듭니다"
            value={topic}
            readOnly={locked}
            onChange={(e) => setTopic(e.target.value)}
          />
          <button
            type="submit"
            className="quiet"
            disabled={locked || !s.installed || !(topic.trim() || goal.trim())}
          >
            Claude 추천　✦
          </button>
          <button
            type="button"
            className="quiet"
            disabled={locked}
            onClick={() =>
              find({
                phase: "new",
                name: topic.trim().split(/\s+/).slice(0, 4).join(" "),
                reason: "",
              })
            }
          >
            새 프로젝트…
          </button>
        </form>
      )}
      {finding && (
        <div className="decide" aria-label="프로젝트 확인">
          {finding.phase === "finding" && (
            <p>Claude가 맞는 프로젝트를 찾고 있습니다…</p>
          )}
          {finding.phase === "confirm" && (
            <p>
              추천 · <b>{finding.suggestion.project.name}</b>{" "}
              <code title={finding.suggestion.project.root}>
                {tilde(s.user, finding.suggestion.project.root)}
              </code>
              {finding.suggestion.reason && (
                <span> · {finding.suggestion.reason}</span>
              )}
            </p>
          )}
          {finding.phase === "new" && (
            <>
              <p>
                {finding.reason ? finding.reason + " · " : ""}새 프로젝트를{" "}
                {base ? tilde(s.user, base) + "/" : ""}에 git 저장소로 만듭니다
              </p>
              <input
                aria-label="새 프로젝트 이름"
                placeholder="새 프로젝트 이름"
                value={finding.name}
                readOnly={pending}
                onChange={(e) => find({ ...finding, name: e.target.value })}
              />
            </>
          )}
          <footer>
            {finding.phase === "confirm" && (
              <>
                <button
                  className={tone("project")}
                  disabled={pending}
                  onClick={() =>
                    useProject({
                      kind: "project",
                      id: finding.suggestion.project.id,
                    })
                  }
                >
                  이 프로젝트로
                </button>
                <button
                  className="quiet"
                  disabled={pending}
                  onClick={() =>
                    find({
                      phase: "new",
                      name: topic.trim().split(/\s+/).slice(0, 4).join(" "),
                      reason: "",
                    })
                  }
                >
                  새 프로젝트로 만들기
                </button>
              </>
            )}
            {finding.phase === "new" && (
              <button
                className={tone("project")}
                disabled={pending || !finding.name.trim()}
                onClick={() =>
                  useProject({ kind: "new", name: finding.name.trim() })
                }
              >
                만들기
              </button>
            )}
            <button
              className="quiet"
              disabled={pending}
              onClick={cancelFinding}
            >
              취소
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
