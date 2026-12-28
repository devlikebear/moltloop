import { PRODUCT, type AppState, type LaneSummary } from "../../shared";
import { name, type Act } from "../ui";
import { Icon, Logo, MoodMark } from "./Icon";
import type { Tab } from "./Drawer";
import { UpdateCard } from "./UpdateCard";
import { EPIC_MOODS } from "./EpicScreen";
import { EPIC_STATES, epicOver } from "../../epic";
// Every lane with the goal it works on, and the tools around them.
export function Sidebar({
  s,
  act,
  newEpic,
  writing,
  tab,
  open,
  hide,
}: {
  s: AppState;
  act: Act;
  newEpic: () => void;
  // The goal being typed in the shown lane.
  writing: string;
  tab: Tab;
  open: (tab: Tab) => void;
  hide: () => void;
}) {
  // Lanes stay as they are while a new version is checked or reviewed.
  const held =
    s.preview ||
    ["checking", "preview", "applying", "installing"].includes(s.phase);
  const epics = s.epics.filter((e) => !epicOver(e.state) || e.id === s.epic);
  return (
    <nav className="sidebar" aria-label="작업 목록">
      <div className="bar drag">
        <button
          className="bare"
          aria-label="사이드바 숨기기"
          title="사이드바 숨기기 ⌘B"
          onClick={hide}
        >
          <Icon name="sidebar" />
        </button>
      </div>
      <h2>
        <Logo /> Moltloop
      </h2>
      <button
        className="new"
        title={
          held
            ? "버전 검증을 마친 뒤에 열 수 있습니다"
            : "새 목표를 하나 더 열어 동시에 실행합니다"
        }
        disabled={held}
        onClick={() => act("lane-new")}
      >
        <Icon name="plus" /> 새 병렬 작업 <kbd>⌘T</kbd>
      </button>
      <button
        className="new"
        title="여러 폴더에 걸친 큰 목표를 작업으로 나눠 진행합니다"
        aria-pressed={s.epic === "new"}
        disabled={s.busy || s.preview}
        onClick={newEpic}
      >
        <Icon name="plus" /> 새 에픽 <kbd>⇧⌘T</kbd>
      </button>
      {epics.length > 0 && (
        <ul className="epics" aria-label="에픽">
          {epics.map((e) => (
            <li key={e.id} data-state={e.state}>
              <button
                title={[e.goal, e.reason].filter(Boolean).join("\n")}
                aria-pressed={e.id === s.epic}
                onClick={() =>
                  void window.loop.epic("show", { id: e.id }).catch(() => {})
                }
              >
                <MoodMark mood={EPIC_MOODS[e.state]} />
                <span className="title">{e.goal}</span>
                <small>
                  에픽 · {EPIC_STATES[e.state]} · {e.done}/{e.total}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul className="lanes">
        {s.lanes.map((l) => (
          <Lane
            key={l.id}
            l={l}
            act={act}
            title={(l.current && !l.active && writing.trim()) || l.goal}
            chosen={!!l.epic || s.recent.includes(l.root)}
            closable={!l.active && s.lanes.length > 1 && !held}
          />
        ))}
      </ul>
      <UpdateCard s={s} act={act} />
      <div className="tools">
        <button
          className="quiet"
          aria-pressed={tab === "memory"}
          onClick={() => open("memory")}
        >
          <Icon name="memory" /> 기억 보기
        </button>
        <small>
          빌드 {s.build?.slice(0, 8) ?? "이전 버전"}
          {s.preview ? " · 미리보기" : ""}
        </small>
      </div>
    </nav>
  );
}
function Lane({
  l,
  act,
  title,
  chosen,
  closable,
}: {
  l: LaneSummary;
  act: Act;
  title: string;
  chosen: boolean;
  closable: boolean;
}) {
  // Lanes in the same folder are numbered after the first.
  const folder = chosen
    ? name(l.root) + (l.slot ? " " + (l.slot + 1) : "")
    : "프로젝트 미정";
  return (
    <li
      className="lane"
      data-current={l.current || undefined}
      data-active={l.active || undefined}
      data-mood={l.mood}
    >
      <button
        title={[title, l.root, l.status].filter(Boolean).join("\n")}
        aria-pressed={l.current}
        onClick={() => act("lane", String(l.id))}
      >
        <MoodMark mood={l.mood} />
        <span className="title">{title || "새 목표"}</span>
        <small className="folder">
          {folder}
          {l.provider === "codex" && " · " + PRODUCT.codex}
        </small>
        {l.epic && (
          <small>
            <span className="epic-tag" title={l.epic.goal}>
              에픽 · {l.epic.task}
            </span>
          </small>
        )}
        {l.mood !== "ready" && <small className="status">{l.status}</small>}
      </button>
      {closable && (
        <button
          className="bare"
          aria-label={folder + " 작업 창 닫기"}
          onClick={() => act("lane-close", String(l.id))}
        >
          <Icon name="close" />
        </button>
      )}
    </li>
  );
}
