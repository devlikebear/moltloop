import { Fragment } from "react";
import { finishPolicy, SHORT, stripAttached } from "../../shared";
import type { Goal } from "../hooks/useGoal";
import { plan, type Sentence } from "../markdown";
import { Icon } from "./Icon";
type IconName = Parameters<typeof Icon>[0]["name"];
function Line({ s }: { s: Sentence }) {
  return (
    <li data-guard={s.guard || undefined}>
      {s.guard && <Icon name="alert" />}
      {s.text}
    </li>
  );
}
// A goal written as numbered steps, drawn as a flow: one node per step
// with its first sentence as the title, and rules that stop or forbid
// something marked so they stand out from the steps themselves.
export function GoalFlow({ goal }: { goal: string }) {
  const p = plan(stripAttached(goal));
  if (!p) return null;
  return (
    <figure className="flow" aria-label="목표 흐름">
      <figcaption>
        <Icon name="list" /> 단계 {p.steps.length}개
      </figcaption>
      {p.intro.length > 0 && (
        <ul className="flow-intro">
          {p.intro.map((s, k) => (
            <Line key={k} s={s} />
          ))}
        </ul>
      )}
      <ol>
        {p.steps.map((st, k) => (
          <li key={k}>
            <b aria-hidden="true">{k + 1}</b>
            <div>
              <p>{st.title}</p>
              {st.rest.length > 0 && (
                <ul>
                  {st.rest.map((s, j) => (
                    <Line key={j} s={s} />
                  ))}
                </ul>
              )}
            </div>
          </li>
        ))}
      </ol>
    </figure>
  );
}
// What happens once the goal starts, as a chain: the CLI works, Moltloop
// runs the checks, every condition needs evidence, then the wrap-up.
export function Pipeline({ g }: { g: Goal }) {
  const { checks, criteria, finish } = g.terms;
  const nodes: { icon: IconName; text: string; off?: boolean }[] = [
    { icon: "spark", text: SHORT[g.provider] + " 작업" },
    checks.length
      ? { icon: "play", text: `검증 명령 ${checks.length}개 통과` }
      : { icon: "play", text: "검증 명령 없음", off: true },
    { icon: "check", text: `완료 조건 ${criteria.length}개 증거` },
    ...(finish !== "off"
      ? [{ icon: "copy" as const, text: finishPolicy(finish)?.label ?? finish }]
      : []),
  ];
  return (
    <span className="pipeline" aria-label="시작 후 흐름">
      {nodes.map((n, k) => (
        <Fragment key={k}>
          {k > 0 && <i aria-hidden="true">→</i>}
          <span data-off={n.off || undefined}>
            <Icon name={n.icon} />
            {n.text}
          </span>
        </Fragment>
      ))}
    </span>
  );
}
