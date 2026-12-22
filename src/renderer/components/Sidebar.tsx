import type { AppState, LaneSummary } from "../../shared";
import { name, type Act } from "../ui";
import { Icon, Logo, MoodMark } from "./Icon";
import type { Tab } from "./Drawer";
import { UpdateCard } from "./UpdateCard";
// Every lane with the goal it works on, and the tools around them.
export function Sidebar({
  s,
  act,
  writing,
  tab,
  open,
  hide,
}: {
  s: AppState;
  act: Act;
  // The goal being typed in the shown lane.
  writing: string;
  tab: Tab;
  open: (tab: Tab) => void;
  hide: () => void;
}) {
  // Lanes stay as they are while a new version is checked or reviewed.
  const held =
    s.preview || ["checking", "preview", "applying"].includes(s.phase);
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
            : "새 목표를 하나 더 열어 Claude Code를 동시에 실행합니다"
        }
        disabled={held}
        onClick={() => act("lane-new")}
      >
        <Icon name="plus" /> 새 병렬 작업 <kbd>⌘T</kbd>
      </button>
      <ul className="lanes">
        {s.lanes.map((l) => (
          <Lane
            key={l.id}
            l={l}
            act={act}
            title={(l.current && !l.active && writing.trim()) || l.goal}
            chosen={s.recent.includes(l.root)}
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
        {s.home && (
          <button
            className="quiet"
            aria-pressed={tab === "lab"}
            onClick={() => open("lab")}
          >
            <Icon name="lab" /> 정책 실험
            {s.diff && <i aria-label="검토할 수정안 있음" />}
          </button>
        )}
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
        <small className="folder">{folder}</small>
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
