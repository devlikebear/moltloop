import type { Models } from "../models";
import { app, dialog, Notification, type BrowserWindow } from "electron";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import {
  realpathSync,
  existsSync,
  appendFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { background } from "./background";
import { Memory } from "./memory";
import { Session } from "./session";
import { Lanes } from "./lanes";
import { Projects } from "./projects";
import {
  classify,
  lastProvider,
  projectDefaults,
  parseDraftKey,
  Scanner,
  MAX_SLOT,
} from "./dashboard";
import { recent, remember, usable } from "./recent";
import {
  snapshot,
  snapshotCommit,
  contentId,
  checkpoint,
  step,
  validate,
} from "./update";
import {
  choose as pickCandidate,
  clean,
  backlog,
  outstanding,
  results,
  historyNotice,
  missing,
  nothing,
  readOwn,
  synced,
  title,
  writeOwn,
  type Applied,
  type Candidate,
  type Origin,
  type Own,
} from "./candidate";
import { bundle, discard, pack, replace, restart, settle } from "./install";
import { Drafts } from "./drafts";
import { Outbox, Scrollback } from "./scrollback";
import { Notices } from "./notice";
import { Epics, linkOf } from "./epics";
import { epicPort } from "./epic-lanes";
import { claudeConfig, grantTrust, reviewTrust } from "./epic-trust";
import { termsOf } from "./epic-ask";
import { readJSONSafe, writeJSON } from "./fs";
import { catalog } from "./codex";
import {
  approve,
  type Epic,
  type EpicDraft,
  type EpicTerms,
  type EpicView,
} from "../epic";
import { installMenu } from "./menu";
import { agentOf } from "./provider";
import type { Workspace } from "./finish";
import { fingerprint } from "./build-id";
import { locate } from "./origin";
import type { Kept } from "./kept";
import {
  scopeKey,
  stripAttached,
  written,
  type AppState,
  type BoardTarget,
  type Contract,
  type Draft,
  type LaneSummary,
  type MenuCommand,
  type Mood,
  type Output,
  type Provider,
} from "../shared";
import type * as Desktop from "./desktop";
type View = ReturnType<typeof Desktop.open>;
export type Host = ReturnType<typeof supervisor>;
export interface Router {
  host: Host;
  // Versions kept for the next launch; only an installed app has them.
  kept?: Kept;
  // Why the installed version started instead of the one applied last.
  notice?: string;
  bind(host: Host): void;
}
export const version = __BUILD_ID__;
export const protocol = 1;
type Manager = typeof supervisor;
type Transfer = {
  active: View;
  previous?: View;
  factories: Map<View, Manager>;
  versions: Map<View, Record<string, string>>;
  paths: Map<View, string>;
  temporary: Set<string>;
  epoch: number;
  // The home dashboard was shown; absent from managers before it existed.
  dashboard?: boolean;
  // The epics whose tasks run in the lanes handed over, and the one shown.
  // Absent from managers before epics existed.
  epics?: Epic[];
  epic?: string;
  autoCheck: boolean;
  lastAttempt: string;
  source: string;
  target: string;
  // Absent from managers before versions could come from a commit.
  records?: Map<View, Applied>;
  queue?: Candidate[];
  // Applied without the person: do not take the focus from another app.
  behind?: boolean;
  current: number;
  list: {
    id: number;
    root: string;
    slot?: number;
    buffer: string;
    session: Session;
  }[];
};
// Nothing is replaced under the person's hands: this long after the last key.
const STILL = 3000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
async function load(dir: string): Promise<typeof Desktop> {
  const url = pathToFileURL(join(dir, "desktop.js")).href;
  return import(/* @vite-ignore */ url);
}
export function supervisor(store: string, router: Router, saved?: Transfer) {
  const home = realpathSync(process.cwd());
  const { kept } = router;
  // Started from a project folder (npm run dev), that folder is the choice.
  // Started from Finder the process folder is "/", so open the last chosen
  // project, or the home folder until the person picks one.
  let folders = usable(home) ? remember(store, home) : recent(store);
  const first = usable(home) ? home : (folders[0] ?? homedir());
  function choose(path: string) {
    folders = remember(store, path);
    origin ??= locate(store, home, folders);
  }
  const prefix = join(
    store,
    "loop-" + createHash("sha256").update(home).digest("hex").slice(0, 16),
  );
  const drafts = new Drafts(prefix + ".json");
  const notices = new Notices();
  const factories = saved?.factories ?? new Map<View, Manager>();
  const versions = saved?.versions ?? new Map<View, Record<string, string>>();
  let epoch = saved?.epoch ?? 0;
  let active = saved?.active as View,
    preview: View | undefined,
    previous = saved?.previous;
  let changed: string[] = [];
  let phase = "idle",
    label = "",
    failure = "",
    target = saved?.target ?? "",
    source = saved?.source ?? "",
    checkedScope = "";
  let controller: AbortController | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  let verified = false;
  let lastAttempt = saved?.lastAttempt ?? readOwn(store).attempt ?? "";
  const temporary = saved?.temporary ?? new Set<string>();
  const paths = saved?.paths ?? new Map<View, string>();
  function cleanup(path?: string) {
    if (path && temporary.delete(path))
      rmSync(path, { recursive: true, force: true, maxRetries: 2 });
  }
  // What later launches need to know about versions. Read again before every
  // write: a development run shares the store.
  let own: Own = readOwn(store);
  function save(change: Partial<Own>) {
    own = { ...readOwn(store), ...change };
    writeOwn(store, own);
  }
  function rememberResult(result: Origin) {
    save({ pending: undefined, backlog: backlog(readOwn(store), result) });
  }
  // Remove only results checked against this version. A different lane can
  // finish while Git or the candidate's tests are running.
  function retire(commits: (string | undefined)[]) {
    if (!commits.length) return;
    save({
      pending: undefined,
      backlog: backlog(readOwn(store)).filter(
        (item) => !commits.includes(item.commit),
      ),
    });
  }
  let autoCheck = saved?.autoCheck ?? own.auto ?? true;
  // Where each open version came from.
  const records = saved?.records ?? new Map<View, Applied>();
  // Results of finished goals waiting for their check, oldest first.
  let queue = saved?.queue ?? [];
  // The one being checked or waiting to be applied, and what it would lose.
  let candidate: Candidate | undefined;
  let lost = "";
  // News that is no error.
  let info = "";
  let touched = 0;
  let switching = false;
  let poll: ReturnType<typeof setInterval> | undefined;
  // The home dashboard opens first on launch. A self-update handover keeps
  // the screen the person was using; a manager from before the dashboard
  // only had the work screen.
  let dashboard = saved ? !!saved.dashboard : true;
  // The epic on screen: its id, "new" for the one being written, or "".
  let epic = saved?.epic ?? "";
  // What is shown: home, an epic, or else the work screen.
  function show(home: boolean, id = "") {
    dashboard = home;
    epic = id;
  }
  const scanner = new Scanner(store);
  const registry = new Projects();
  // This app's own source, where self-update looks for a new version.
  let origin = locate(store, home, [...folders, ...registered()]);
  function registered() {
    try {
      return registry.list().map((p) => p.root);
    } catch {
      return [];
    }
  }
  const send = (channel: string, value: unknown) => {
    if (active && !active.win.isDestroyed())
      active.win.webContents.send(channel, value);
  };
  const outbox = new Outbox((text) =>
    send("output", { epoch, text } satisfies Output),
  );
  // One lane per goal; several may share a folder. Every lane owns a Claude
  // Code PTY that keeps running while another lane is shown; only the shown
  // lane streams to the window.
  function create(root: string, slot: number) {
    const lane = {
      root,
      slot,
      buffer: new Scrollback(),
      session: undefined as unknown as Session,
      get pty() {
        return lane.session.pty;
      },
      get waiting() {
        return lane.session.waiting;
      },
      get running() {
        return lane.session.running;
      },
      get sending() {
        return lane.session.sending;
      },
    };
    const task = new Session(new Memory(store, root, slot), refresh, (s) => {
      lane.buffer.push(s);
      if (lanes?.current === lane) outbox.push(s);
    });
    lane.session = task;
    task.onBoundary = (result) =>
      setImmediate(() => {
        if (
          router.host.identity !== identity ||
          !lanes.list.some((item) => item === lane) ||
          (!task.pty && !result.commit)
        )
          return;
        try {
          const { done, ...from } = result;
          const mine = root === origin && !process.env.MOLT_CHECK;
          // Remembered until it is in use, so that a failed or skipped check
          // can be repeated by hand.
          if (mine && done && from.commit) {
            rememberResult(from);
            if (!autoCheck)
              info =
                "자동 검증이 꺼져 있어 자가개선 결과(" +
                title(from) +
                ")를 적용하지 않았습니다. 새 버전 검증을 누르면 검사합니다";
          }
          const next = pickCandidate({
            result,
            root,
            origin,
            autoCheck,
            checking: !!process.env.MOLT_CHECK,
            active: active.build,
            applied: records.get(active),
            attempt: lastAttempt,
            source: () => fingerprint(root),
          });
          if (next) {
            // The folder is read when its turn comes: once is enough.
            if (!next.commit) queue = queue.filter((c) => c.commit);
            queue.push(next);
            tick();
          }
        } catch (err) {
          failure = message(err);
        }
        refresh();
      });
    return lane;
  }
  const identity = Symbol();
  const lanes: Lanes<ReturnType<typeof create>> = new Lanes(
    create,
    first,
    saved,
  );
  const epicDir = join(store, "epics");
  const draftFile = join(epicDir, "draft.json");
  let epicDraft = readJSONSafe<EpicDraft | null>(draftFile, null) ?? undefined;
  const codexCatalog = catalog();
  const epics: Epics = new Epics(
    epicPort({
      lanes,
      store,
      draft: (key) => drafts.get(key),
      live: () => router.host.identity === identity,
      catalog: () => codexCatalog,
      changed: () => refresh(),
      notify(e, text, lane) {
        notify("에픽 · " + text, e.terms.goal, "", () =>
          lane === undefined
            ? router.host.revealEpic(e.id)
            : router.host.reveal(lane),
        );
      },
    }),
    epicDir,
    saved?.epics,
  );
  // The epic a lane's goal is a task of.
  const epicOf = (lane: ReturnType<typeof create>) =>
    epics.of({
      root: lane.root,
      slot: lane.slot,
      task: lane.session.memory.task,
    });
  const tag = (found: ReturnType<typeof epics.of>) =>
    found && {
      id: found.epic.id,
      goal: found.epic.terms.goal,
      task: found.task.id,
    };
  function epicView(): EpicView | undefined {
    const e = epics.list.find((e) => e.id === epic);
    if (!e) return;
    const open: EpicView["lanes"] = {};
    for (const t of e.tasks) {
      const lane = lanes.list.find((l) => epicOf(l)?.task === t);
      if (lane)
        open[t.id] = {
          id: lane.id,
          status: lane.session.status,
          waiting: lane.session.waiting,
        };
    }
    return { ...e, thinking: epics.thinking(e.id), lanes: open };
  }
  // The scope of a draft, with every folder as it is on disk now.
  function scopeOf(draft: EpicDraft): EpicTerms {
    const terms = termsOf(draft);
    for (const { root } of terms.folders)
      if (!existsSync(root) || realpathSync(root) !== root)
        throw Error("참여 폴더가 없거나 바뀌었습니다: " + root);
    const { provider } = terms;
    if (!agentOf(provider).binary()) throw Error(agentOf(provider).missing);
    return terms;
  }
  if (saved)
    for (const entry of saved.list) {
      const lane = lanes.list.find((l) => l.id === entry.id)!;
      lane.buffer = new Scrollback(entry.buffer);
      lane.session.adopt(entry.session);
    }
  function transfer(to: View, backup?: View): Host {
    const factory = factories.get(to);
    if (!factory) throw Error("실행 관리자 정보가 없습니다");
    return factory(store, router, {
      active: to,
      previous: backup,
      factories,
      versions,
      paths,
      temporary,
      epoch,
      dashboard,
      epic,
      epics: epics.release(),
      autoCheck,
      lastAttempt,
      source: active.build,
      target: to.build,
      records,
      queue,
      behind: !!candidate?.auto && !active.win.isFocused(),
      current: lanes.current.id,
      list: lanes.list.map(({ id, root, slot, buffer, session }) => ({
        id,
        root,
        slot,
        buffer: buffer.text(),
        session,
      })),
    });
  }
  const current = () => lanes.current;
  const keyOf = (lane: ReturnType<typeof create>) =>
    scopeKey(lane.root, lane.session.memory.task, lane.slot);
  // The lane whose folder is this app's own source, if one is open.
  const ownLane = () => (origin ? lanes.find(origin) : undefined);
  const ownTask = () => ownLane()?.session;
  // Read again only when the window starts a new composer (a new scope or
  // epoch), not on every status change.
  let used: { key: string; provider: Provider; models: Models } | undefined;
  function lastUsed() {
    const key = scope() + epoch;
    if (used?.key !== key)
      used = {
        key,
        ...projectDefaults(store, current().root),
      };
    return used;
  }
  const homeScope = () => {
    const lane = ownLane();
    return lane ? keyOf(lane) : "";
  };
  const scope = () => keyOf(current());
  const locked = () =>
    ["checking", "preview", "applying", "installing"].includes(phase);
  // No lane works, sends or waits for permission, and no epic is deciding.
  const safe = () => lanes.safe() && epics.idle();
  // Safe to replace the window without asking: nothing is under way, no goal is being started or refined, nobody is typing.
  const still = () =>
    safe() && !active.engaged?.() && Date.now() - touched > STILL;
  function evidence(event: string, detail = "") {
    appendFileSync(
      prefix + ".events.jsonl",
      JSON.stringify({
        time: new Date().toISOString(),
        scope: homeScope(),
        manager: version,
        lanes: lanes.list.map((l) => [l.id, l.pty?.pid]),
        event,
        detail,
        from: source,
        to: target,
        active: active.build,
        pid: ownTask()?.pty?.pid,
      }) + "\n",
      { mode: 0o600 },
    );
  }
  function refresh(replaying = false) {
    epics.poke();
    if (!active) return;
    const { session, root, buffer } = current();
    const list = lanes.list.map((l): LaneSummary => ({
      id: l.id,
      root: l.root,
      slot: l.slot,
      goal: stripAttached(
        (!l.pty && drafts.get(keyOf(l))?.goal.trim()) || l.session.memory.goal,
      ).slice(0, 200),
      status: l.session.status,
      mood: l.session.mood,
      active: !!l.pty,
      current: l === lanes.current,
      provider: l.session.provider,
      epic: tag(epicOf(l)),
    }));
    announce(list);
    const shownEpic = epicView();
    const summaries = epics.summaries();
    for (const view of [active, preview]) {
      if (!view || view.win.isDestroyed()) continue;
      const reviewing = view === preview;
      const state: AppState = {
        root,
        recent: folders,
        chosen: chosen(),
        // Another lane works in this folder too.
        shared: lanes.list.some((l) => l !== lanes.current && l.root === root),
        user: homedir(),
        lanes: list,
        replay: replaying ? buffer.text() : undefined,
        scope: scope(),
        epoch,
        draft: drafts.get(scope()),
        dashboard,
        epic: epic === "new" || shownEpic ? epic : "",
        epicView: shownEpic,
        epicDraft,
        epics: summaries,
        status: session.status,
        mood: session.mood,
        reason: session.reason,
        active: !!session.pty || session.finishing,
        auto: session.auto,
        suggest: session.suggest,
        count: session.count,
        goal: session.memory.goal,
        finished: session.memory.finished,
        provider: session.provider,
        lastProvider: lastUsed().provider,
        lastModels: lastUsed().models,
        contract: session.memory.contract,
        ...view.details(),
        build: view.build,
        updatable: !!origin && !process.env.MOLT_CHECK,
        phase,
        label,
        failure,
        target,
        changed,
        info,
        missing: lacks(),
        from: records.get(active)?.commit ? title(records.get(active)!) : "",
        install: own.install?.from === active.build && !!kept,
        autoCheck,
        rollback: !!previous,
        kept: !previous && !!kept?.next,
        preview: reviewing,
        verified,
        safe: safe(),
      };
      view.win.webContents.send("state", state);
    }
  }
  function replay() {
    // The replay holds everything printed so far.
    outbox.clear();
    epoch++;
    refresh(true);
  }
  // Tell the person, who may be in another app or lane, that a session
  // finished or waits for them.
  function announce(list: LaneSummary[]) {
    // What stops an epic's task goes to its orchestrator. Only a request in
    // the terminal is the person's.
    const own = (id: number) => {
      const lane = lanes.list.find((l) => l.id === id)!;
      const state = epicOf(lane)?.epic.state;
      return lane.waiting || (state !== "running" && state !== "verifying");
    };
    if (!background())
      app.setBadgeCount(
        list.filter((l) => l.mood === "attention" && own(l.id)).length +
          epics.list.filter((e) => e.state === "attention").length,
      );
    const news = notices.update(
      lanes.list.map(({ id, session }) => ({
        id,
        mood: session.mood,
        pending: session.scheduled,
      })),
    );
    for (const { id, mood } of news) {
      if (!own(id)) continue;
      const lane = list.find((l) => l.id === id)!;
      if (lane.current && active.win.isFocused()) continue;
      const titles: Partial<Record<Mood, string>> = {
        attention: "확인이 필요합니다",
        done: "목표를 마쳤습니다",
      };
      notify(
        titles[mood] ?? "입력을 기다립니다",
        lane.goal,
        basename(lane.root) + " · " + lane.status,
        () => router.host.reveal(id),
      );
    }
  }
  function notify(
    title: string,
    body: string,
    subtitle: string,
    click: () => void,
  ) {
    if (background() || process.env.MOLT_CHECK || !Notification.isSupported())
      return;
    const note = new Notification({ title, body, subtitle });
    note.on("click", click);
    note.show();
  }
  const menu = () => installMenu((command) => router.host.command(command));
  function drop(view?: View) {
    if (view) {
      versions.delete(view);
      records.delete(view);
      factories.delete(view);
      if (!view.win.isDestroyed()) view.win.destroy();
      cleanup(paths.get(view));
      paths.delete(view);
    }
  }
  // The next launch starts the version in use now.
  function keep() {
    if (!kept) return;
    const path = paths.get(active);
    if (path) temporary.delete(path);
    kept.use(path);
    save({ applied: records.get(active) });
  }
  function lacks() {
    const ready = own.install?.from === active.build && own.install.missing;
    const [name, what] = lost
      ? ["검증 중인 새 버전", lost]
      : ready
        ? ["설치를 기다리는 새 버전", ready]
        : ["지금 버전", records.get(active)?.missing];
    return what ? name + "에는 " + what + "이 들어 있지 않습니다" : "";
  }
  // The state without a check: how the version in use stands.
  function rest() {
    clearTimeout(timer);
    controller = undefined;
    candidate = undefined;
    lost = "";
    phase = previous ? "applied" : "idle";
    label = previous
      ? verified
        ? "사용 창 확인 완료"
        : "사용 창 검증 대기"
      : "";
  }
  // Moves candidates of finished goals on: applies the one that is ready once
  // nothing would be interrupted, then checks the next.
  function tick() {
    if (
      router.host.identity !== identity ||
      (phase !== "waiting" && !queue.length)
    ) {
      clearInterval(poll);
      poll = undefined;
      return;
    }
    poll ??= setInterval(tick, 400);
    if (!autoCheck) {
      queue = [];
      if (phase === "waiting") offer();
    } else if (phase === "waiting") {
      if (!switching && still())
        void activate(true).catch((e) => abort(message(e)));
    } else if (!locked())
      void check(queue.shift()!).catch((e) => abort(message(e)));
  }
  // A checked candidate for the person to look at and apply.
  function offer() {
    if (candidate) candidate = { ...candidate, auto: false };
    phase = "preview";
    label = "후보 통과 · 미리보기 확인 후 적용";
    preview?.win.show();
    refresh();
  }
  function abort(reason: string) {
    controller?.abort();
    const stale = preview;
    preview = undefined;
    drop(stale);
    failure = reason;
    rest();
    evidence("aborted", reason.slice(0, 100));
    refresh();
  }
  function restore(reason: string): void {
    if (!previous) return;
    if (preview || phase === "checking") abort("복구로 검증을 중지했습니다");
    clearTimeout(timer);
    const stale = active;
    // Still there to be checked again by hand, never by itself.
    const record = records.get(active);
    if (record?.commit) rememberResult(from(record));
    const recovered = transfer(previous);
    router.bind(recovered);
    recovered.restored(reason);
    drop(stale);
  }
  function monitor(view: View) {
    view.win.webContents.on("render-process-gone", () =>
      router.host.lost(view, false),
    );
    // The host may be an older version after a rollback.
    view.win.webContents.on("before-input-event", () => router.host.touch?.());
    view.win.on("closed", () => router.host.lost(view, true));
  }
  function gone(view: View, closed: boolean): void {
    if (view === preview) {
      abort("후보 창이 종료됐습니다");
      return;
    }
    if (view !== active) return;
    if (previous && (!closed || phase === "applying")) {
      restore("새 창이 종료되어 이전 버전을 복구했습니다");
      return;
    }
    if (closed) app.quit();
  }
  // Changing the folder of an idle lane takes the goal being written along:
  // a goal is written and refined first, and its folder settled last.
  function select(path: string) {
    const before = scope();
    lanes.move(path);
    choose(path);
    drafts.move(before, scope(), lastProvider(store, path));
    replay();
  }
  function init(win: BrowserWindow) {
    if (win === active.win) replay();
    else refresh();
  }
  function ready(win: BrowserWindow, id: string) {
    if (win === preview?.win && phase === "checking") {
      if (id !== target) {
        abort("후보 창의 빌드가 일치하지 않습니다");
        return;
      }
      clearTimeout(timer);
      evidence("candidate-ready");
      if (lost || !candidate?.auto || !autoCheck) return offer();
      phase = "waiting";
      label = "검증 통과 · 모든 작업이 멈추면 자동으로 적용합니다";
      refresh();
      tick();
    } else if (win === active.win && phase === "applying") {
      if (id !== target || version !== target) {
        restore("실행 버전 불일치");
        return;
      }
      clearTimeout(timer);
      phase = "applied";
      label = "사용 창 검증 대기";
      keep();
      settled();
      evidence("activated");
      ownTask()?.memory.record(
        "verification",
        "버전 " + target + " 적용 · 사용자 확인 대기",
      );
      refresh();
      tick();
    }
  }
  const from = ({ finish, commit, pr, repo }: Origin): Origin => ({
    finish,
    commit,
    pr,
    repo,
  });
  // The version in use, or ready to install, is the latest result now.
  function settled() {
    const { install } = readOwn(store);
    const commit = records.get(active)?.commit;
    if (install && install.from !== active.build) {
      void discard(install.dir).catch(() => {});
      save({ install: undefined });
    }
    if (commit) retire([commit]);
  }
  // The person asks for a new version: the folder's changes first, then a
  // finished goal's result that is not in use yet.
  async function look() {
    if (locked() || phase === "waiting" || !origin || process.env.MOLT_CHECK)
      throw Error("현재 검증할 수 없습니다");
    const root = origin;
    info = failure = "";
    own = readOwn(store);
    const source = fingerprint(root);
    const applied = records.get(active);
    const install =
      own.install?.from === active.build ? own.install : undefined;
    if (
      source !== active.build &&
      source !== applied?.source &&
      source !== install?.build
    )
      return check({ finish: "off", auto: false });
    if (install) {
      info = "검증한 새 버전이 준비돼 있습니다. 설치하고 다시 시작을 누르세요";
      return;
    }
    const pending = backlog(own);
    const base =
      applied?.commit ??
      applied?.sourceCommit ??
      (source === active.build ? await clean(root) : undefined);
    const remaining = await outstanding(root, pending, base);
    if (router.host.identity !== identity || locked() || phase === "waiting")
      return;
    retire(
      pending
        .filter((item) => !remaining.includes(item))
        .map((item) => item.commit),
    );
    let retry = remaining.at(-1);
    if (remaining.length > 1) {
      const choices = remaining.reverse();
      const { response } = await dialog.showMessageBox(active.win, {
        message: "검증할 자가개선 결과를 선택하세요",
        detail:
          "선택한 커밋을 별도로 검증합니다. 다른 결과는 현재 버전에 포함될 때까지 보관합니다.",
        buttons: ["취소", ...choices.map(title)],
        cancelId: 0,
        defaultId: 0,
      });
      if (!response || router.host.identity !== identity || locked()) return;
      retry = choices[response - 1];
    }
    if (retry) return check({ ...retry, auto: false });
    const notice = await historyNotice(root, results(store, root), base);
    if (router.host.identity === identity && !locked()) info = notice;
  }
  // Link the source folder's packages, or install the candidate's own when
  // it needs others.
  async function packages(root: string, dir: string, signal: AbortSignal) {
    const shared = join(root, "node_modules");
    const link = join(dir, "node_modules");
    if (synced(dir, shared)) {
      if (!existsSync(link)) symlinkSync(shared, link, "dir");
      return false;
    }
    rmSync(link, { force: true });
    await step(
      dir,
      "의존성 설치",
      "npm",
      ["ci", "--no-audit", "--no-fund"],
      note,
      signal,
      600000,
    );
    return true;
  }
  function note(text: string) {
    label = text;
    evidence("check", text);
    refresh();
  }
  async function check(next: Candidate) {
    if (locked() || phase === "waiting" || !origin || process.env.MOLT_CHECK)
      throw Error("현재 검증할 수 없습니다");
    const root = origin;
    phase = "checking";
    failure = info = lost = "";
    candidate = next;
    label = "변경 확인 · " + title(next);
    checkedScope = homeScope();
    source = active.build;
    const job = new AbortController();
    controller = job;
    // Folders to delete unless the candidate window takes them over.
    const staged: string[] = [];
    const hold = (path: string) => {
      temporary.add(path);
      staged.push(path);
      return path;
    };
    // Has packages of its own; see install.ts on why it is deleted apart.
    let heavy = "";
    refresh();
    try {
      const folder = fingerprint(root);
      if (!next.commit) {
        target = lastAttempt = folder;
        save({ attempt: target });
        if (!existsSync(join(root, "node_modules")) && folder !== source)
          throw Error("소스 폴더에서 npm ci를 먼저 실행하세요 · " + root);
      }
      const same = !next.commit && folder === source;
      const shot = same
        ? undefined
        : next.commit
          ? await snapshotCommit(root, next.commit)
          : snapshot(root);
      if (shot) {
        hold(shot.dir);
        target = lastAttempt = shot.id;
        save({ attempt: target });
      }
      job.signal.throwIfAborted();
      if (!shot || shot.id === source) {
        // Nothing to switch to; the version in use is this commit's.
        if (next.commit) {
          records.set(active, {
            ...from(next),
            build: active.build,
            source: folder,
          });
          if (kept) save({ applied: records.get(active) });
          settled();
        }
        rest();
        if (!next.auto) info = nothing();
        refresh();
        return;
      }
      const old = versions.get(active) ?? {};
      const changes = Array.from(
        new Set([...Object.keys(old), ...Object.keys(shot.hashes)]),
      ).filter((k) => old[k] !== shot.hashes[k]);
      changed = changes;
      evidence(
        "snapshot",
        JSON.stringify(changes.map((k) => [k, shot.hashes[k]])),
      );
      const whole = restart(changes);
      if (whole && !(kept && bundle(process.execPath)))
        throw Error(
          "시작 코드, 훅, 의존성 또는 빌드 설정 변경은 전체 재실행이 필요합니다",
        );
      const applied = records.get(active);
      const base = await clean(root);
      const current =
        applied ??
        (base && folder === source
          ? { finish: "off" as const, build: source, commit: base }
          : undefined);
      const loss = current ? await missing(root, current, next) : "";
      const pending = backlog(readOwn(store));
      // An earlier check need not include goals that finished after it.
      const position = pending.findIndex((item) => item.commit === next.commit);
      const earlier =
        !next.auto || position < 0 ? pending : pending.slice(0, position);
      const omitted = await outstanding(root, earlier, next.commit ?? base);
      // Cancelled meanwhile: the state may belong to another check.
      job.signal.throwIfAborted();
      lost = [loss, ...omitted.map((item) => title(item) + "의 변경")]
        .filter(Boolean)
        .join(", ");
      const record: Applied = {
        ...from(next),
        build: target,
        source: folder,
        sourceCommit: next.commit ? undefined : base,
        missing: lost,
      };
      refresh();
      if (whole) heavy = shot.dir;
      if (await packages(root, shot.dir, job.signal)) heavy = shot.dir;
      await validate(shot.dir, note, job.signal);
      job.signal.throwIfAborted();
      const unchanged = async () => {
        if (
          (await content(root, next)) !== target ||
          fingerprint(shot.dir) !== target
        )
          throw Error("검증 도중 코드가 변경됐습니다");
        job.signal.throwIfAborted();
      };
      if (whole) {
        await unchanged();
        const dir = join(store, "install", target);
        const app = await pack(shot.dir, dir, note, job.signal);
        job.signal.throwIfAborted();
        const old = readOwn(store).install;
        if (old && old.dir !== dir) await discard(old.dir);
        save({
          install: { ...record, from: active.build, dir, app },
        });
        rest();
        label = "검증·패키징 통과 · 설치하려면 다시 시작해야 합니다";
        evidence("packaged", target);
        refresh();
        return;
      }
      // An installed app opens the candidate from where later launches will.
      const dir = kept ? hold(kept.stage(shot.dir, target)) : shot.dir;
      const desktop = await load(join(dir, "out/main"));
      const moduleURL = pathToFileURL(join(dir, "out/main/manager.js")).href;
      const manager: typeof import("./index") = await import(
        /* @vite-ignore */ moduleURL
      );
      if (
        manager.version !== target ||
        manager.protocol !== protocol ||
        typeof manager.supervisor !== "function" ||
        desktop.build !== target
      )
        throw Error("실행 관리자 호환성 검사 실패");
      await unchanged();
      preview = desktop.open(router.host, store);
      factories.set(preview, manager.supervisor);
      paths.set(preview, dir);
      staged.splice(staged.indexOf(dir), 1);
      versions.set(preview, shot.hashes);
      records.set(preview, record);
      monitor(preview);
      timer = setTimeout(() => abort("후보 창 준비 시간 초과"), 15000);
      await preview.load();
    } catch (e) {
      if (controller === job) abort(message(e));
    } finally {
      if (heavy) await discard(heavy).catch(() => {});
      for (const path of staged) cleanup(path);
    }
  }
  // What a candidate must still be: its commit's content, or the folder's.
  async function content(root: string, { commit }: Origin) {
    return commit ? contentId(root, commit) : fingerprint(root);
  }
  async function update(action: string) {
    if (action === "watch") {
      autoCheck = !autoCheck;
      save({ auto: autoCheck });
      tick();
      return;
    }
    if (action === "check") return look();
    if (action === "install") return install();
    if (action === "cancel" || action === "reject") {
      if (["checking", "preview", "waiting"].includes(phase))
        abort("적용 취소 · 기존 창 유지");
      return;
    }
    if (action === "confirm" && phase === "applied") {
      const record = records.get(active);
      if (
        !origin ||
        (await content(origin, record ?? { finish: "off" })) !== active.build
      )
        throw Error(
          record?.commit
            ? "적용한 커밋과 사용 창이 다릅니다. 새 버전을 검증하세요"
            : "현재 소스와 사용 창이 다릅니다. 새 버전을 검증하세요",
        );
      if (phase !== "applied" || router.host.identity !== identity) return;
      if (record?.missing) {
        records.set(active, { ...record, missing: "" });
        if (kept) save({ applied: records.get(active) });
      }
      verified = true;
      label = "사용 창 확인 완료";
      target = active.build;
      evidence("confirmed");
      ownTask()?.memory.record(
        "verification",
        "사용자가 실행 창 " + active.build + " 동작 확인",
      );
      return;
    }
    if (action === "revert") {
      kept?.use();
      label = "다음 실행부터 설치된 버전으로 시작합니다";
      evidence("reverted");
      return;
    }
    if (!safe()) throw Error("작업과 권한 확인이 끝나면 전환할 수 있습니다");
    if (action === "rollback" && !locked()) {
      restore("");
      return;
    }
    if (action !== "activate" || !preview || phase !== "preview")
      throw Error("후보를 먼저 검증하세요");
    return activate(false);
  }
  // Hand the lanes over to the candidate.
  async function activate(auto: boolean) {
    const checked = preview;
    if (!checked || !candidate || switching) return;
    switching = true;
    let same: boolean;
    try {
      same = !!origin && (await content(origin, candidate)) === target;
    } finally {
      switching = false;
    }
    // Things may have moved on meanwhile; an automatic switch tries again.
    if (preview !== checked || router.host.identity !== identity) return;
    if (auto && (phase !== "waiting" || !autoCheck || !still())) return;
    if (!auto && !safe())
      throw Error("작업과 권한 확인이 끝나면 전환할 수 있습니다");
    if (!same || (!auto && homeScope() !== checkedScope)) {
      abort("작업 또는 코드가 변경됐습니다. 다시 검증하세요");
      return;
    }
    // Checked only where the person can act on it: drafts move along as is.
    for (const lane of auto ? [] : lanes.list) {
      const draft = drafts.get(keyOf(lane));
      if (
        draft &&
        [...draft.goalFiles, ...draft.promptFiles].some((f) => !existsSync(f))
      )
        throw Error("사라진 첨부를 제거하거나 다시 선택하세요 · " + lane.root);
    }
    const session = ownTask();
    checkpoint(prefix + ".checkpoint.json", {
      scope: homeScope(),
      selected: current().id,
      lanes: lanes.list.map((l) => ({
        id: l.id,
        root: l.root,
        pid: l.pty?.pid,
        task: l.session.memory.task,
        auto: l.session.auto,
        count: l.session.count,
        status: l.session.status,
        draft: drafts.get(keyOf(l)),
      })),
      goal: session?.memory.goal,
      auto: session?.auto,
      count: session?.count,
      status: session?.status,
      reason: session?.reason,
      source,
      target,
      at: new Date().toISOString(),
      handoff: session?.memory.handoff(),
    });
    // The new window takes the place of the old one.
    if (!active.win.isFullScreen())
      preview.win.setBounds(active.win.getNormalBounds());
    const next = transfer(preview, active);
    drop(previous);
    previous = undefined;
    const staged = preview;
    preview = undefined;
    active.win.hide();
    try {
      router.bind(next);
      next.applied();
    } catch (err) {
      router.bind(host);
      drop(staged);
      active.win.show();
      abort("실행 관리자 전환 실패: " + err);
      replay();
    }
  }
  // Replace the installed app with the packaged version and open it. Only
  // here do sessions end, and only after the person agreed.
  async function install() {
    const ready = readOwn(store).install;
    const target = bundle(process.execPath);
    if (
      !kept ||
      !target ||
      !ready ||
      ready.from !== active.build ||
      locked() ||
      phase === "waiting" ||
      process.env.MOLT_CHECK
    )
      throw Error("설치할 새 버전이 없습니다. 새 버전을 검증하세요");
    const sessions = lanes.busy().length;
    const { response } = await dialog.showMessageBox(active.win, {
      type: "warning",
      message: "새 버전을 설치하고 다시 시작할까요?",
      detail: [
        target + "을(를) " + title(ready) + " 버전으로 바꿉니다.",
        sessions
          ? "실행 중인 세션 " +
            sessions +
            "개가 종료됩니다. 기록은 남아 다시 연 뒤 이어서 실행할 수 있습니다."
          : "실행 중인 세션은 없습니다.",
      ].join("\n"),
      buttons: ["취소", "세션을 종료하고 설치"],
      defaultId: 0,
      cancelId: 0,
    });
    if (response !== 1) return;
    if (
      router.host.identity !== identity ||
      locked() ||
      phase === "waiting" ||
      readOwn(store).install?.build !== ready.build
    )
      throw Error("그사이 상태가 바뀌었습니다. 다시 시도하세요");
    phase = "installing";
    label = "설치된 앱 교체 중";
    failure = info = "";
    refresh();
    try {
      await replace(target, ready.app);
    } catch (e) {
      rest();
      failure = "설치하지 못해 기존 앱을 그대로 씁니다 · " + message(e);
      evidence("install-failed", failure.slice(0, 200));
      return;
    }
    const { from: _, dir: __, app: ___, ...record } = ready;
    save({ applied: record });
    kept.use();
    evidence("installed", ready.build);
    host.shutdown();
    app.relaunch({ args: process.argv.slice(1) });
    app.exit(0);
  }
  // At launch: where the version in use came from, and what an installation
  // left behind.
  async function recall() {
    own = readOwn(store);
    if (own.applied?.build === active.build) records.set(active, own.applied);
    const { install } = own;
    if (!kept || !install) return;
    const target = bundle(process.execPath);
    const done = install.build === active.build;
    if (!done && install.from === active.build && existsSync(install.app))
      return;
    save({ install: undefined });
    if (done && target) await settle(target);
    await discard(install.dir);
  }
  // Folders whose work the dashboard lists and may open: the folders the
  // person chose (registered projects and recent folders), so opening an
  // item never makes an unchosen folder a place where goals run. A missing
  // folder is skipped.
  function known() {
    const names = new Map<string, string>();
    try {
      for (const p of registry.list()) names.set(p.root, p.name);
    } catch {}
    const roots = new Set([...names.keys(), ...folders]);
    return [...roots]
      .filter((root) => {
        try {
          return statSync(root).isDirectory();
        } catch {
          return false;
        }
      })
      .map((root) => ({
        root,
        project: names.get(root) || root.split("/").pop() || root,
      }));
  }
  function board() {
    const roots = known();
    const { histories, skipped } = scanner.scan(roots);
    const exists = new Set(roots.map((r) => r.root));
    const board = classify({
      histories,
      skipped,
      name: (root) =>
        roots.find((r) => r.root === root)?.project ?? root.split("/").pop()!,
      lanes: lanes.list.map((l) => ({
        id: l.id,
        root: l.root,
        slot: l.slot,
        task: l.session.memory.task,
        goal: l.session.memory.goal,
        live: !!l.pty || l.session.finishing,
        attention: l.session.mood === "attention",
        status: l.session.status,
      })),
      drafts: drafts
        .entries()
        .filter(([key]) => exists.has(parseDraftKey(key)?.root ?? ""))
        .map(([key, draft]) => ({ key, draft })),
    });
    for (const list of [board.running, board.waiting, board.done])
      for (const item of list) {
        if (item.draft) continue;
        const found = epics.of(item);
        item.epic = tag(found);
        if (found?.task.state === "cancelled") item.status = "취소됨";
      }
    return board;
  }
  // An item the dashboard may open: a known folder and a slot in range.
  function item(raw: unknown): BoardTarget {
    const t = (raw ?? {}) as Record<string, unknown>;
    const slot = Number(t.slot);
    const entry = known().find((r) => r.root === t.root);
    if (!entry || !Number.isInteger(slot) || slot < 0 || slot >= MAX_SLOT)
      throw Error("열 수 없는 작업입니다");
    return {
      root: entry.root,
      slot,
      task: Number.isInteger(t.task) ? (t.task as number) : undefined,
    };
  }
  // A goal runs only in a folder the person chose: by hand, or as part of an
  // epic's approved scope.
  const chosen = () => folders.includes(current().root) || !!epicOf(current());
  let reviewed: string | undefined;
  function inspectEpic(draft: EpicDraft) {
    const terms = scopeOf(draft);
    const claude = !!agentOf("claude").binary();
    const codex = !!agentOf("codex").binary();
    const trust = reviewTrust(
      terms.folders.map((f) => f.root),
      claude ? claudeConfig() : undefined,
    );
    const approval = JSON.stringify([approve(terms), trust, claude, codex]);
    return { terms: { ...terms, trust }, approval, claude, codex };
  }
  const host = {
    identity,
    lost: gone,
    // The person typed something.
    touch() {
      touched = Date.now();
    },
    // The person has read the news.
    hush() {
      info = "";
    },
    connect() {
      for (const lane of lanes.list) lane.session.connect();
      epics.connect();
    },
    shutdown() {
      controller?.abort();
      clearInterval(poll);
      // First, so that the sessions' end is not taken for failed tasks.
      epics.release();
      for (const lane of lanes.list) {
        lane.session.halt();
        lane.pty?.kill();
      }
      for (const path of temporary) cleanup(path);
    },
    restored(reason: string) {
      label = "이전 버전 복구";
      failure = reason;
      keep();
      tick();
      menu();
      active.win.show();
      replay();
      evidence("rollback", reason);
    },
    applied() {
      phase = "applying";
      label = "적용 중";
      menu();
      timer = setTimeout(() => {
        if (router.host.identity === identity) restore("전환 후 응답 없음");
      }, 12000);
      if (saved?.behind) active.win.showInactive();
      else {
        active.win.show();
        active.win.focus();
      }
      replay();
    },
    get session() {
      return current().session;
    },
    get root() {
      return current().root;
    },
    running: () => lanes.busy().length > 0,
    chosen,
    recent: () => folders,
    choose,
    // A new lane starts like a new goal, in the given folder; the person
    // can change the folder before starting it.
    spawn(path: string) {
      lanes.spawn(path);
      show(false);
      replay();
    },
    // A project was chosen for a goal: show its folder (moving the current
    // lane there, or selecting an idle lane that already has it), mark it
    // chosen, and put the goal into that folder's composer. A folder whose
    // lane is running gets this lane too: lanes may share a folder. picked:
    // the provider the person chose, if any, over the folder's default.
    project(root: string, goal: string, picked?: Provider, models?: Models) {
      const before = scope();
      const open = lanes.find(root);
      if (open && !open.pty) lanes.select(open.id);
      else lanes.move(root);
      choose(root);
      if (goal.trim())
        drafts.write(scope(), goal, lastProvider(store, root), picked, models);
      else drafts.carry(before, scope());
      replay();
    },
    // Picking a lane, from the sidebar or a notification, shows its work.
    pick(id: number) {
      show(false);
      if (lanes.current.id === id) return;
      lanes.select(id);
      replay();
    },
    close(id: number) {
      const shown = lanes.current.id === id;
      lanes.close(id);
      if (shown) replay();
    },
    refresh,
    board,
    record(raw: unknown) {
      const t = item(raw);
      if (t.task === undefined) throw Error("작업 기록을 찾을 수 없습니다");
      const project = known().find((r) => r.root === t.root)?.project ?? t.root;
      return scanner.record(t.root, t.slot, t.task, project);
    },
    get dashboard() {
      return dashboard;
    },
    // Switching screens changes only what is shown: sessions keep running
    // and the work screen stays mounted with its terminal and draft.
    home() {
      show(true);
    },
    work() {
      show(false);
    },
    epics,
    // The epic screen: an epic, or "new".
    showEpic(id: string) {
      if (id !== "new") epics.get(id);
      show(false, id);
    },
    revealEpic(id: string) {
      active.win.show();
      active.win.focus();
      host.showEpic(id);
      refresh();
    },
    get epicDraft() {
      return epicDraft;
    },
    writeEpic(draft: EpicDraft | undefined) {
      touched = Date.now();
      epicDraft = draft;
      writeJSON(draftFile, draft ?? null, false, { mkdir: true });
    },
    // The exact scope to show for approval, and what approves it.
    reviewEpic(draft: EpicDraft) {
      const review = inspectEpic(draft);
      reviewed = review.approval;
      return review;
    },
    startEpic(draft: EpicDraft, approval: unknown, trust: unknown) {
      const review = inspectEpic(draft);
      const terms: EpicTerms = review.terms;
      if (approval !== reviewed || approval !== review.approval)
        throw Error(
          "범위가 바뀌었습니다. 전체 범위를 다시 확인하고 승인하세요",
        );
      if (trust === true)
        grantTrust(
          review.terms.trust,
          review.claude ? claudeConfig() : undefined,
        );
      else delete terms.trust;
      reviewed = undefined;
      // Their work is listed on home from here on.
      for (const { root } of terms.folders) registry.register(root);
      const { id } = epics.start(terms);
      host.writeEpic(undefined);
      show(false, id);
    },
    // The terminal of an epic's task, or where to read its record when no
    // lane holds it any more.
    openTask(id: string, name: string) {
      const task = epics.get(id).tasks.find((t) => t.id === name);
      const link = task && linkOf(task);
      if (!link) throw Error("아직 시작하지 않은 작업입니다");
      const lane = lanes.list.find((l) => epicOf(l)?.task === task);
      if (!lane) return link;
      host.pick(lane.id);
    },
    // Open an item: its folder and slot in the work screen. The person chose
    // this folder before (it is a known one) and chooses it again here.
    open(raw: unknown) {
      const t = item(raw);
      lanes.open(t.root, t.slot);
      choose(t.root);
      show(false);
      replay();
    },
    // New work: an empty composer. The shown lane is used when it holds
    // nothing yet; otherwise a new lane opens in its chosen folder (or the
    // last chosen one), like the parallel button.
    create() {
      const lane = current();
      const empty =
        !lane.pty && !lane.session.memory.goal && !written(drafts.get(scope()));
      const path = folders.includes(lane.root) ? lane.root : folders[0];
      show(false);
      if (!empty && path) lanes.spawn(path);
      replay();
    },
    // Delete a draft the person confirmed. The shown lane's composer is
    // remounted so it does not write the draft back.
    forget(key: string) {
      drafts.delete(key);
      if (key === scope()) replay();
    },
    scope,
    select,
    init,
    ready,
    update,
    locked,
    resetTerminal() {
      current().buffer.clear();
      outbox.clear();
      epoch++;
    },
    // A new goal starts in the shown lane.
    begin(
      goal: string,
      agreed: Contract,
      workspace?: Workspace,
      provider?: Provider,
    ) {
      const before = scope();
      current().session.memory.start(goal, agreed, workspace, provider);
      drafts.started(before, scope());
      choose(current().root);
    },
    command: (name: MenuCommand) => send("menu", name),
    // Bring the window forward with this lane shown.
    reveal(id: number) {
      active.win.show();
      active.win.focus();
      if (lanes.list.some((l) => l.id === id)) host.pick(id);
    },
    isPreview: (win: BrowserWindow) => preview?.win === win,
    owns: (win: BrowserWindow) => win === active.win,
    draft(win: BrowserWindow, key: string, data: Draft) {
      if (win !== active.win || key !== scope()) return;
      touched = Date.now();
      drafts.set(key, data);
    },
    async start() {
      const desktop = await load(import.meta.dirname);
      active = desktop.open(router.host, store);
      factories.set(active, supervisor);
      const own = kept?.owner(import.meta.dirname);
      if (own) paths.set(active, own);
      failure = router.notice ?? "";
      versions.set(active, desktop.sourceHashes);
      monitor(active);
      menu();
      await active.load();
      active.win.show();
      await recall().catch((e) => evidence("recall", message(e)));
      refresh();
    },
  };
  return host;
}
