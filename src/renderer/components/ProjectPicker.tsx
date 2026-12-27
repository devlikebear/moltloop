import type { Tuning } from "../../models";
import { useEffect, useState } from "react";
import {
  PRODUCT,
  SHORT,
  type AppState,
  type ProjectChoice,
  type ProjectSuggestion,
  type ProjectSummary,
  type Provider,
} from "../../shared";
import { enter, name, reason, tilde, type Act } from "../ui";
import { Icon } from "./Icon";
// Finding the project for a goal in the project step. Nothing is created or
// switched until the person confirms: an existing project that was suggested,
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
  provider,
  tuning,
  picked,
  finding,
  find,
  lead,
  fold,
  enabled,
  locked,
  pending,
  lock,
  report,
  unfold,
}: {
  s: AppState;
  act: Act;
  goal: string;
  provider: Provider;
  tuning: Tuning;
  // Chosen by the person, so it goes along to the project.
  picked: boolean;
  finding: Finding | undefined;
  find: (
    f: Finding | undefined | ((old?: Finding) => Finding | undefined),
  ) => void;
  // This card holds the stage's primary action.
  lead: boolean;
  // The goal is being refined: give the room to that.
  fold: boolean;
  enabled: boolean;
  // A request, refinement or preview is underway.
  locked: boolean;
  pending: boolean;
  lock: (on: boolean) => void;
  report: (s: string) => void;
  unfold: () => void;
}) {
  const projectable = enabled && typeof window.loop.project === "function";
  const [topic, setTopic] = useState(""),
    [base, setBase] = useState("");
  // A chosen project is one line until the person wants another.
  const [opened, open] = useState(false);
  const wide = !s.chosen || (opened && !fold) || !!finding;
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
      const r = await window.loop.project("suggest", s.scope, {
        goal: text,
        provider,
        tuning,
      });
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
  const propose = () =>
    find({
      phase: "new",
      name: topic.trim().split(/\s+/).slice(0, 4).join(" "),
      reason: "",
    });
  function cancelFinding() {
    window.loop.projectCancel?.();
    find(undefined);
    open(false);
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
        provider: picked ? provider : undefined,
        tuning: picked ? tuning : undefined,
      });
      find(undefined);
    } catch (e) {
      report(reason(e));
    } finally {
      lock(false);
    }
  }
  const create = (value: string) => {
    if (value.trim()) useProject({ kind: "new", name: value.trim() });
  };
  return (
    <div className="project" role="group" aria-label="프로젝트 폴더">
      {s.chosen && (
        <div className="chosen">
          <Icon name="folder" />
          <span className="name">{name(s.root)}</span>
          <code title={s.root}>{tilde(s.user, s.root)}</code>
          {s.shared && (
            <span
              className="shared"
              title="다른 작업 창이 같은 폴더에서 작업합니다. 마무리 정책을 켜면 이 목표는 전용 브랜치·워크트리에서 작업합니다"
            >
              같은 폴더 동시 작업
            </span>
          )}
          <button
            className="quiet small"
            aria-expanded={wide}
            disabled={locked || !!finding}
            onClick={() => {
              open(!wide);
              if (!wide) unfold();
            }}
          >
            바꾸기 <Icon name="down" />
          </button>
        </div>
      )}
      {wide && (
        <div className="choices">
          {!finding && (
            <ul aria-label="최근 프로젝트">
              {others.map((p) => (
                <li key={p}>
                  <button
                    title={p}
                    disabled={locked}
                    onClick={() => act("folder", p)}
                  >
                    <Icon name="folder" />
                    <b>{name(p)}</b>
                    <small>{tilde(s.user, p)}</small>
                  </button>
                </li>
              ))}
              <li>
                <button
                  className={lead ? "primary" : undefined}
                  disabled={locked}
                  title={PRODUCT[provider] + "가 작업할 폴더를 고릅니다 ⌘O"}
                  onClick={() => act("folder")}
                >
                  <Icon name={lead ? "folder" : "plus"} />
                  <b>{s.chosen ? "다른 폴더…" : "폴더 선택…"}</b>
                </button>
              </li>
            </ul>
          )}
          {projectable && !finding && (
            <form
              aria-label="목표로 프로젝트 찾기"
              onSubmit={(e) => {
                e.preventDefault();
                suggestProject();
              }}
            >
              <label htmlFor="topic">
                어디서 할지 모르겠다면 하려는 일을 적으세요. {SHORT[provider]}가
                맞는 프로젝트를 찾거나 새로 제안합니다.
              </label>
              <div className="row">
                <input
                  id="topic"
                  aria-label="어떤 작업인가요?"
                  placeholder="예: 날씨 조회에 캐시 붙이기"
                  value={topic}
                  readOnly={locked}
                  onChange={(e) => setTopic(e.target.value)}
                />
                <button
                  type="submit"
                  disabled={
                    locked ||
                    !s.installed[provider] ||
                    !(topic.trim() || goal.trim())
                  }
                >
                  <Icon name="spark" /> {SHORT[provider]} 추천
                </button>
                <button
                  type="button"
                  className="quiet"
                  disabled={locked}
                  onClick={propose}
                >
                  새 프로젝트…
                </button>
              </div>
            </form>
          )}
          {finding && (
            <div className="decide" role="group" aria-label="프로젝트 확인">
              {finding.phase === "finding" && (
                <p className="thinking" role="status">
                  <span>{SHORT[provider]}가 맞는 프로젝트를 찾고 있습니다</span>
                </p>
              )}
              {finding.phase === "confirm" && (
                <p>
                  <b>{finding.suggestion.project.name}</b>{" "}
                  <code title={finding.suggestion.project.root}>
                    {tilde(s.user, finding.suggestion.project.root)}
                  </code>
                  {finding.suggestion.reason && (
                    <span>{finding.suggestion.reason}</span>
                  )}
                </p>
              )}
              {finding.phase === "new" && (
                <>
                  <p>
                    {finding.reason && <span>{finding.reason}</span>}
                    {base ? tilde(s.user, base) + "/" : ""}에 git 저장소로 새로
                    만듭니다.
                  </p>
                  <input
                    autoFocus
                    aria-label="새 프로젝트 이름"
                    placeholder="새 프로젝트 이름"
                    value={finding.name}
                    readOnly={pending}
                    onChange={(e) => find({ ...finding, name: e.target.value })}
                    onKeyDown={(e) => enter(e) && create(finding.name)}
                  />
                </>
              )}
              <footer>
                <button
                  className="quiet"
                  disabled={pending}
                  onClick={cancelFinding}
                >
                  취소
                </button>
                {finding.phase === "confirm" && (
                  <>
                    <button disabled={pending} onClick={propose}>
                      새 프로젝트로 만들기
                    </button>
                    <button
                      className="primary"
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
                  </>
                )}
                {finding.phase === "new" && (
                  <button
                    className="primary"
                    disabled={pending || !finding.name.trim()}
                    onClick={() => create(finding.name)}
                  >
                    만들기
                  </button>
                )}
              </footer>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
