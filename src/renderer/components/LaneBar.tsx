import type { AppState } from "../../shared";
import { name, type Act } from "../ui";
export function LaneBar({ s, act }: { s: AppState; act: Act }) {
  return (
    <nav className="lanes" aria-label="병렬 작업">
      {s.lanes.map((l) => {
        // Lanes in the same folder are numbered after the first.
        const label = name(l.root) + (l.slot ? " " + (l.slot + 1) : "");
        return (
          <span
            key={l.id}
            className="lane"
            data-current={l.current || undefined}
            data-active={l.active || undefined}
            data-attention={l.attention || undefined}
          >
            <button
              title={l.root + " · " + l.status}
              aria-pressed={l.current}
              onClick={() => act("lane", String(l.id))}
            >
              <i>●</i> {label} <small>{l.status}</small>
            </button>
            {!l.active && s.lanes.length > 1 && (
              <button
                aria-label={label + " 작업 창 닫기"}
                onClick={() => act("lane-close", String(l.id))}
              >
                ×
              </button>
            )}
          </span>
        );
      })}
      <button
        title="새 목표를 하나 더 열어 Claude Code를 동시에 실행합니다 · 목표를 쓰고 구체화한 뒤 폴더를 정해 시작합니다"
        disabled={s.preview}
        onClick={() => act("lane-new")}
      >
        ＋ 병렬 작업
      </button>
    </nav>
  );
}
