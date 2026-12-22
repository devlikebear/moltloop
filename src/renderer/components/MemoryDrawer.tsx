import { useEffect, useMemo, useRef, useState } from "react";
import type { AppState, HistoryEntry } from "../../shared";
import { chapters, type Item } from "../history";
import { enter, reason, type Act } from "../ui";
import { Drawer } from "./Drawer";
import { Icon } from "./Icon";
const when = new Intl.DateTimeFormat("ko", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const LONG = 320;
function Event({ item }: { item: Item }) {
  const [open, toggle] = useState(false);
  const long = item.text.length > LONG;
  return (
    <li data-kind={item.kind}>
      <b>{item.label}</b>
      <div>
        <p>{long && !open ? item.text.slice(0, LONG) + "…" : item.text}</p>
        {long && (
          <button className="link" onClick={() => toggle(!open)}>
            {open ? "접기" : "더 보기"}
          </button>
        )}
      </div>
      <time dateTime={item.time.toISOString()}>{when.format(item.time)}</time>
    </li>
  );
}
// What Moltloop remembers of the project, and the handoff made from it.
export function MemoryDrawer({
  s,
  act,
  close,
  note,
  write,
}: {
  s: AppState;
  act: Act;
  close: () => void;
  note: string;
  write: (text: string) => void;
}) {
  const [entries, load] = useState<HistoryEntry[]>();
  const [problem, report] = useState("");
  const [detailed, detail] = useState(false);
  const [copied, copy] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);
  const read = () =>
    window.loop
      .history(s.scope)
      .then(load)
      .catch((e) => report(reason(e)));
  // Follow the session while it works.
  useEffect(() => void read(), [s.scope, s.status]);
  useEffect(() => () => clearTimeout(reset.current), []);
  const list = useMemo(
    () => chapters(entries ?? [], detailed),
    [entries, detailed],
  );
  const save = async () => {
    if (!note.trim() || !(await act("note", note))) return;
    write("");
    read();
  };
  return (
    <Drawer title="프로젝트 기억" close={close}>
      <p className="lead">
        목표와 작업 기록은 이 Mac에만 저장됩니다. 새 세션은 최근 기록과 결정을
        이어받습니다.
      </p>
      <div className="row">
        <input
          autoFocus
          aria-label="프로젝트 결정"
          placeholder="다음 작업도 지켜야 할 결정을 적으세요"
          value={note}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => enter(e) && save()}
        />
        <button disabled={!note.trim()} onClick={save}>
          결정 저장
        </button>
      </div>
      {(problem || s.error) && (
        <p className="error" role="alert">
          {problem || s.error}
        </p>
      )}
      <div className="timeline">
        {entries && !list.length && (
          <p className="empty">
            아직 기록이 없습니다. 목표를 시작하면 진행과 검증 결과가 여기에
            쌓입니다.
          </p>
        )}
        {list.map((c) => (
          <section key={c.task}>
            <h3>{c.goal || (c.task ? "이전 목표" : "목표를 정하기 전")}</h3>
            <ul>
              {c.items.map((item) => (
                <Event key={item.key} item={item} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <footer>
        <label className="switch">
          <input
            type="checkbox"
            checked={detailed}
            onChange={(e) => detail(e.target.checked)}
          />
          <span>도구와 상태 기록도 보기</span>
        </label>
        <button
          className="primary"
          title="다른 도구나 세션에 붙여 넣을 수 있는 요약을 복사합니다"
          onClick={async () => {
            if (!(await act("copy"))) return;
            copy(true);
            clearTimeout(reset.current);
            reset.current = setTimeout(() => copy(false), 1800);
          }}
        >
          <Icon name={copied ? "check" : "copy"} />
          {copied ? "복사했습니다" : "인계문 복사"}
        </button>
      </footer>
    </Drawer>
  );
}
