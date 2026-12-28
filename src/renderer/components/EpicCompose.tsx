import { useEffect, useRef, useState } from "react";
import { DEFAULT } from "../../models";
import {
  EPIC_LIMITS,
  type EpicDraft,
  type EpicFinish,
  type EpicTerms,
} from "../../epic";
import {
  FINISH_POLICIES,
  PRODUCT,
  type AppState,
  type ProjectSummary,
  type Turn,
} from "../../shared";
import { selectionLabel } from "../../models";
import { useDraftFlush } from "../hooks/useDraft";
import { DraftWriter } from "../hooks/draft-writer";
import { lines, name, reason, tilde } from "../ui";
import { Field } from "./ContractFields";
import { Icon } from "./Icon";
import { ProviderPicker } from "./ProviderPicker";
import { RefineChat } from "./RefineChat";
const { epic: call } = window.loop;
const EMPTY: EpicDraft = {
  goal: "",
  folders: [],
  criteria: "",
  allow: "",
  parallel: 3,
  finish: "local",
  provider: "claude",
  tuning: DEFAULT,
  chat: [],
  answer: "",
};
// The epic being written, saved after a pause in typing and when it leaves
// the screen.
function useEpicDraft(s: AppState) {
  const [draft, set] = useState<EpicDraft>(
    () => s.epicDraft ?? { ...EMPTY, provider: s.lastProvider },
  );
  const [writer] = useState(() => new DraftWriter(draft));
  const [failure, setFailure] = useState("");
  const starting = useRef(false);
  const flush = useDraftFlush(JSON.stringify(draft), () => {
    if (starting.current || s.preview) return;
    void writer.save(
      draft,
      async (value) => {
        setFailure("");
        await call("draft", { draft: value });
      },
      (e) => setFailure(reason(e)),
    );
  });
  return {
    draft,
    failure,
    flush,
    patch: (change: Partial<EpicDraft>) => set((d) => ({ ...d, ...change })),
    async start(work: () => Promise<void>) {
      flush();
      starting.current = true;
      try {
        await work();
        writer.drop();
      } finally {
        starting.current = false;
      }
    },
  };
}
export function EpicCompose({
  s,
  report,
}: {
  s: AppState;
  report: (text: string) => void;
}) {
  const { draft, patch, start, failure, flush } = useEpicDraft(s);
  const [projects, list] = useState<ProjectSummary[]>([]);
  const [thinking, think] = useState(false);
  const [pending, lock] = useState(false);
  const [review, show] = useState<{
    terms: EpicTerms;
    approval: string;
    claude: boolean;
    codex: boolean;
  }>();
  useEffect(() => {
    call("projects").then(list, () => {});
    return () => window.loop.refineCancel();
  }, []);
  const locked = thinking || pending || s.preview;
  const { folders, provider } = draft;
  const installed = s.installed[provider];
  const missing = !installed
    ? PRODUCT[provider] + "를 먼저 설치하세요"
    : !draft.goal.trim()
      ? "에픽 목표를 적어 주세요"
      : !folders.length
        ? "참여 폴더를 고르세요"
        : folders.some((f) => !f.role.trim())
          ? "폴더마다 역할을 적어 주세요"
          : !lines(draft.criteria).length
            ? "완료 조건을 정해 주세요"
            : !folders.some((f) => f.checks.trim())
              ? "통합 검증 명령을 하나 이상 적어 주세요"
              : "";
  const attempt = async (work: () => Promise<void>) => {
    lock(true);
    try {
      await work();
    } catch (e) {
      report(reason(e));
    } finally {
      lock(false);
    }
  };
  const add = (p: ProjectSummary | undefined) => {
    if (!p) return;
    list((old) => (old.some((x) => x.root === p.root) ? old : [p, ...old]));
    if (!folders.some((f) => f.root === p.root))
      patch({ folders: [...folders, { root: p.root, role: "", checks: "" }] });
  };
  const change = (root: string, value: Partial<(typeof folders)[number]>) =>
    patch({
      folders: folders.map((f) => (f.root === root ? { ...f, ...value } : f)),
    });
  async function ask(text: string) {
    if (locked || !installed || !text.trim()) return;
    const chat: Turn[] = [...draft.chat, { role: "user", text: text.trim() }];
    const before = { chat: draft.chat, answer: draft.chat.length ? text : "" };
    patch({ chat, answer: "" });
    think(true);
    try {
      const { reply, ready, criteria, allow, ...rest } = await call("refine", {
        draft: { ...draft, chat, answer: "" },
      });
      patch({
        ...rest,
        criteria: criteria.join("\n"),
        allow: allow.join("\n"),
        chat: [...chat, { role: "ai", text: reply, ready, by: provider }],
      });
    } catch (e) {
      patch(before);
      report(reason(e));
    } finally {
      think(false);
    }
  }
  if (review)
    return (
      <Review
        s={s}
        terms={review.terms}
        claude={review.claude}
        codex={review.codex}
        pending={pending}
        back={() => show(undefined)}
        start={(trust) =>
          attempt(async () => {
            // Approves exactly what is on screen: main compares it again.
            await start(() =>
              call("start", { draft, approval: review.approval, trust }),
            );
          })
        }
      />
    );
  const talking = draft.chat.length > 0;
  const others = projects
    .filter((p) => !folders.some((f) => f.root === p.root))
    .slice(0, 8);
  return (
    <section
      className="compose epic-compose"
      aria-label="새 에픽"
      data-talking={talking || undefined}
    >
      <div className="scroll">
        <div className="column">
          <h1>여러 프로젝트에 걸친 어떤 목표인가요?</h1>
          {failure && (
            <p role="alert">
              초안을 저장하지 못했습니다 · {failure}{" "}
              <button type="button" onClick={flush}>
                다시 저장
              </button>
            </p>
          )}
          <ProviderPicker
            s={s}
            legend="오케스트레이터"
            name="orchestrator"
            hint="작업을 만들고 순서를 정하는 도구입니다. 작업별 설정은 오케스트레이터가 난이도에 맞춰 정합니다"
            value={provider}
            tuning={draft.tuning}
            change={(tuning) => patch({ tuning })}
            set={(provider) => patch({ provider, tuning: DEFAULT })}
            locked={locked}
          />
          <div className="composer">
            <textarea
              aria-label="에픽 목표"
              placeholder="예: 백엔드, 프론트엔드, 미들웨어에 걸쳐 소셜 로그인을 추가한다"
              readOnly={locked}
              value={draft.goal}
              onChange={(e) => patch({ goal: e.target.value })}
            />
          </div>
          <div className="epic-folders" role="group" aria-label="참여 폴더">
            <h2>
              참여 폴더 {!folders.length && <em>필수</em>}
              <small>작업은 여기 있는 폴더에서만 만듭니다</small>
            </h2>
            <ul>
              {folders.map((f) => (
                <li key={f.root}>
                  <div className="epic-folder">
                    <Icon name="folder" />
                    <b>{name(f.root)}</b>
                    <code title={f.root}>{tilde(s.user, f.root)}</code>
                    <button
                      className="bare"
                      aria-label={name(f.root) + " 폴더 빼기"}
                      disabled={locked}
                      onClick={() =>
                        patch({ folders: folders.filter((x) => x !== f) })
                      }
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                  <input
                    aria-label={name(f.root) + " 역할"}
                    placeholder="역할 · 예: 인증 API를 맡는 백엔드"
                    readOnly={locked}
                    value={f.role}
                    onChange={(e) => change(f.root, { role: e.target.value })}
                  />
                  <textarea
                    className="code"
                    spellCheck={false}
                    aria-label={name(f.root) + " 통합 검증 명령"}
                    placeholder="통합 검증 명령 · 예: npm test"
                    readOnly={locked}
                    value={f.checks}
                    onChange={(e) => change(f.root, { checks: e.target.value })}
                  />
                </li>
              ))}
            </ul>
            <div className="epic-add">
              {folders.length < EPIC_LIMITS.folders && (
                <>
                  {others.map((p) => (
                    <button
                      key={p.root}
                      className="small"
                      title={p.root}
                      disabled={locked}
                      onClick={() => add(p)}
                    >
                      <Icon name="plus" /> {p.name}
                    </button>
                  ))}
                  <button
                    className="small quiet"
                    disabled={locked}
                    onClick={() =>
                      attempt(async () => add(await call("folder")))
                    }
                  >
                    <Icon name="folder" /> 다른 폴더…
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="contract" role="group" aria-label="에픽 조건">
            <Field
              label={
                <>에픽 완료 조건 {!draft.criteria.trim() && <em>필수</em>}</>
              }
              hint="한 줄에 하나 · 통합 검증 명령은 위의 폴더마다 적습니다"
              placeholder="에픽이 끝났다고 볼 결과를 적으세요"
              locked={locked}
              value={draft.criteria}
              set={(criteria) => patch({ criteria })}
            />
            <Field
              label="작업에 사전 허용할 명령"
              hint="여기 있는 규칙만 작업에 줄 수 있습니다 · Codex에는 적용되지 않습니다"
              placeholder="Bash(npm i zod)"
              code
              locked={locked}
              value={draft.allow}
              set={(allow) => patch({ allow })}
            />
            <label>
              <span>최대 동시 작업 수</span>
              <select
                aria-label="최대 동시 작업 수"
                disabled={locked}
                value={draft.parallel}
                onChange={(e) => patch({ parallel: Number(e.target.value) })}
              >
                {Array.from({ length: EPIC_LIMITS.parallel }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}개
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>작업에 허용할 마무리 정책</span>
              <select
                aria-label="작업에 허용할 마무리 정책"
                disabled={locked}
                value={draft.finish}
                onChange={(e) =>
                  patch({ finish: e.target.value as EpicFinish })
                }
              >
                {(["off", "local"] as const).map((value) => (
                  <option key={value} value={value}>
                    {FINISH_POLICIES[value].label}
                  </option>
                ))}
              </select>
              <small>
                {draft.finish === "local"
                  ? "작업마다 워크트리를 나눠 같은 폴더에서도 동시에 진행할 수 있습니다 · git 저장소에서만"
                  : "폴더에서 바로 작업하고, 같은 폴더의 작업은 차례로 진행합니다"}
              </small>
            </label>
          </div>
        </div>
        {talking && (
          <RefineChat
            f={{ chat: draft.chat, answer: draft.answer, patch }}
            g={{ thinking, provider, refinable: installed, ask }}
            lead={!!missing}
          />
        )}
      </div>
      <footer className="actions">
        <p role="status">
          {missing || "시작하기 전에 전체 범위를 한 번 확인합니다"}
        </p>
        {!talking && (
          <button
            className={missing ? "primary" : undefined}
            disabled={locked || !installed || !draft.goal.trim()}
            onClick={() => ask(draft.goal)}
          >
            <Icon name="spark" /> AI와 구체화
          </button>
        )}
        <button
          className={missing ? undefined : "primary"}
          disabled={locked || !!missing}
          onClick={() =>
            attempt(async () => show(await call("review", { draft })))
          }
        >
          전체 범위 확인
        </button>
      </footer>
    </section>
  );
}
// The scope as main will run it. Shown before the start, and later for
// reference.
export function Scope({ s, terms }: { s: AppState; terms: EpicTerms }) {
  return (
    <dl className="epic-scope">
      <dt>목표</dt>
      <dd>
        <p>{terms.goal}</p>
      </dd>
      <dt>참여 폴더</dt>
      <dd>
        <ul>
          {terms.folders.map((f) => (
            <li key={f.root}>
              <b>{name(f.root)}</b> {f.role}{" "}
              <code>{tilde(s.user, f.root)}</code>
            </li>
          ))}
        </ul>
      </dd>
      <dt>오케스트레이터</dt>
      <dd>
        {PRODUCT[terms.provider]} ·{" "}
        {selectionLabel(
          JSON.stringify({ provider: terms.provider, ...terms.tuning }),
        )}
      </dd>
      <dt>완료 조건</dt>
      <dd>
        <ul>
          {terms.criteria.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
      </dd>
      <dt>통합 검증</dt>
      <dd>
        <ul>
          {terms.checks.map((c, i) => (
            <li key={i}>
              <code>{c.command}</code> {name(c.root)}
            </li>
          ))}
        </ul>
      </dd>
      <dt>작업 한도</dt>
      <dd>
        동시에 {terms.parallel}개 · 전체 {EPIC_LIMITS.tasks}개 · 작업마다 재시도{" "}
        {EPIC_LIMITS.retries}회
      </dd>
      <dt>작업 마무리</dt>
      <dd>{terms.finish === "local" ? "끄기 또는 로컬 병합" : "끄기만"}</dd>
      <dt>사전 허용</dt>
      <dd>
        {terms.allow.length ? (
          <ul>
            {terms.allow.map((a) => (
              <li key={a}>
                <code>{a}</code>
              </li>
            ))}
          </ul>
        ) : (
          "없음"
        )}
      </dd>
    </dl>
  );
}
function Review({
  claude,
  codex,
  s,
  terms,
  pending,
  back,
  start,
}: {
  s: AppState;
  terms: EpicTerms;
  pending: boolean;
  back: () => void;
  claude: boolean;
  codex: boolean;
  start: (trust: boolean) => void;
}) {
  const [trust, setTrust] = useState(false);

  return (
    <section className="compose epic-review" aria-label="에픽 범위 확인">
      <div className="scroll">
        <div className="column">
          <h1>이 범위로 시작할까요?</h1>
          <Scope s={s} terms={terms} />
          <fieldset className="folder-trust">
            <legend>참여 폴더 신뢰</legend>
            {terms.trust?.map((f) => (
              <div key={f.root}>
                <code>{tilde(s.user, f.root)}</code>
                {claude && (
                  <span>
                    Claude Code · {f.trusted ? "신뢰됨" : "승인 필요"}
                  </span>
                )}
                {codex && <span>Codex · 세션별 적용</span>}
              </div>
            ))}
            <label>
              <input
                type="checkbox"
                disabled={pending}
                checked={trust}
                onChange={(e) => setTrust(e.target.checked)}
              />
              참여 폴더를 한 번에 신뢰
            </label>
            <p>
              {claude && "Claude Code는 이후에도 이 폴더를 신뢰합니다. "}
              {codex && "Codex에는 에픽 작업 세션에만 적용합니다. "}프로젝트
              설정과 훅이 실행될 수 있으므로 내용을 확인한 폴더만 신뢰하세요.
              선택하지 않으면 각 도구에서 직접 확인합니다.
            </p>
          </fieldset>
          <ul className="epic-terms">
            <li>
              승인하면 이 범위 안에서는 작업마다 다시 묻지 않습니다. 작업별 검증
              명령은 오케스트레이터가 정하고 참여 폴더에서 바로 실행합니다.
            </li>
            <li>
              참여 폴더, 허용 명령, 마무리 정책은 오케스트레이터가 늘릴 수
              없습니다. 푸시, PR, 원격 병합, 릴리즈는 하지 않습니다.
            </li>
            <li>
              명령 실행이나 훅에 대한 별도 권한 요청은 터미널에서 직접 답합니다.
            </li>
          </ul>
        </div>
      </div>
      <footer className="actions">
        <p role="status">한 번 승인하면 완료하거나 멈출 때까지 진행합니다</p>
        <button disabled={pending} onClick={back}>
          고치기
        </button>
        <button
          className="primary"
          disabled={pending || s.preview}
          onClick={() => start(trust)}
        >
          <Icon name="play" />{" "}
          {trust ? "폴더 신뢰 및 에픽 시작" : "승인하고 에픽 시작"}
        </button>
      </footer>
    </section>
  );
}
