import { app, Notification, type BrowserWindow } from "electron";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import {
  realpathSync,
  existsSync,
  appendFileSync,
  rmSync,
  statSync,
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
  parseDraftKey,
  Scanner,
  MAX_SLOT,
} from "./dashboard";
import { recent, remember, usable } from "./recent";
import { snapshot, checkpoint, validate } from "./update";
import { Drafts } from "./drafts";
import { Outbox, Scrollback } from "./scrollback";
import { Notices } from "./notice";
import { installMenu } from "./menu";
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
  autoCheck: boolean;
  lastAttempt: string;
  source: string;
  target: string;
  current: number;
  list: {
    id: number;
    root: string;
    slot?: number;
    buffer: string;
    session: Session;
  }[];
};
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
  let lastAttempt = saved?.lastAttempt ?? "";
  const temporary = saved?.temporary ?? new Set<string>();
  const paths = saved?.paths ?? new Map<View, string>();
  function cleanup(path?: string) {
    if (path && temporary.delete(path))
      rmSync(path, { recursive: true, force: true, maxRetries: 2 });
  }
  let autoCheck = saved?.autoCheck ?? true;
  // The home dashboard opens first on launch. A self-update handover keeps
  // the screen the person was using; a manager from before the dashboard
  // only had the work screen.
  let dashboard = saved ? !!saved.dashboard : true;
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
    // ended: a goal finished by its wrap-up policy closed its session; its
    // merged result may have changed this app's own source.
    task.onBoundary = (ended) =>
      setImmediate(() => {
        if (
          router.host.identity !== identity ||
          !autoCheck ||
          !lanes.list.some((item) => item === lane) ||
          (!task.pty && !ended) ||
          origin !== root ||
          locked() ||
          process.env.MOLT_CHECK
        )
          return;
        try {
          const current = fingerprint(root);
          if (current !== active.build && current !== lastAttempt)
            void check().catch((err) => abort(String(err)));
        } catch (err) {
          abort(String(err));
        }
      });
    return lane;
  }
  const identity = Symbol();
  const lanes: Lanes<ReturnType<typeof create>> = new Lanes(
    create,
    first,
    saved,
  );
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
      autoCheck,
      lastAttempt,
      source: active.build,
      target: to.build,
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
  const own = () => ownLane()?.session;
  // Read again only when the window starts a new composer (a new scope or
  // epoch), not on every status change.
  let used: { key: string; provider: Provider } | undefined;
  function lastUsed() {
    const key = scope() + epoch;
    if (used?.key !== key)
      used = { key, provider: lastProvider(store, current().root) };
    return used.provider;
  }
  const homeScope = () => {
    const lane = ownLane();
    return lane ? keyOf(lane) : "";
  };
  const scope = () => keyOf(current());
  const locked = () =>
    phase === "checking" || phase === "preview" || phase === "applying";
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
        pid: own()?.pty?.pid,
      }) + "\n",
      { mode: 0o600 },
    );
  }
  function refresh(replaying = false) {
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
    }));
    announce(list);
    for (const view of [active, preview]) {
      if (!view || view.win.isDestroyed()) continue;
      const reviewing = view === preview;
      const state: AppState = {
        root,
        recent: folders,
        chosen: folders.includes(root),
        // Another lane works in this folder too.
        shared: lanes.list.some((l) => l !== lanes.current && l.root === root),
        user: homedir(),
        lanes: list,
        replay: replaying ? buffer.text() : undefined,
        scope: scope(),
        epoch,
        draft: drafts.get(scope()),
        dashboard,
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
        lastProvider: lastUsed(),
        contract: session.memory.contract,
        ...view.details(),
        build: view.build,
        updatable: !!origin && !process.env.MOLT_CHECK,
        phase,
        label,
        failure,
        target,
        changed,
        autoCheck,
        rollback: !!previous,
        kept: !previous && !!kept?.next,
        preview: reviewing,
        verified,
        safe: lanes.safe(),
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
    if (!background())
      app.setBadgeCount(list.filter((l) => l.mood === "attention").length);
    const news = notices.update(
      lanes.list.map(({ id, session }) => ({
        id,
        mood: session.mood,
        pending: session.scheduled,
      })),
    );
    if (background() || process.env.MOLT_CHECK || !Notification.isSupported())
      return;
    for (const { id, mood } of news) {
      const lane = list.find((l) => l.id === id)!;
      if (lane.current && active.win.isFocused()) continue;
      const titles: Partial<Record<Mood, string>> = {
        attention: "확인이 필요합니다",
        done: "목표를 마쳤습니다",
      };
      const note = new Notification({
        title: titles[mood] ?? "입력을 기다립니다",
        subtitle: basename(lane.root) + " · " + lane.status,
        body: lane.goal,
      });
      note.on("click", () => router.host.reveal(id));
      note.show();
    }
  }
  const menu = () => installMenu((command) => router.host.command(command));
  function drop(view?: View) {
    if (view) {
      versions.delete(view);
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
  }
  function abort(reason: string) {
    clearTimeout(timer);
    controller?.abort();
    controller = undefined;
    const stale = preview;
    preview = undefined;
    drop(stale);
    failure = reason;
    phase = previous ? "applied" : "idle";
    label = previous
      ? verified
        ? "사용 창 확인 완료"
        : "사용 창 검증 대기"
      : "";
    evidence("aborted", reason.slice(0, 100));
    refresh();
  }
  function restore(reason: string): void {
    if (!previous) return;
    if (preview || phase === "checking") abort("복구로 검증을 중지했습니다");
    clearTimeout(timer);
    const stale = active;
    const recovered = transfer(previous);
    router.bind(recovered);
    recovered.restored(reason);
    drop(stale);
  }
  function monitor(view: View) {
    view.win.webContents.on("render-process-gone", () =>
      router.host.lost(view, false),
    );
    view.win.on("closed", () => router.host.lost(view, true));
  }
  function lost(view: View, closed: boolean): void {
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
      phase = "preview";
      label = "후보 통과 · 미리보기 확인 후 적용";
      evidence("candidate-ready");
      preview.win.show();
      refresh();
    } else if (win === active.win && phase === "applying") {
      if (id !== target || version !== target) {
        restore("실행 버전 불일치");
        return;
      }
      clearTimeout(timer);
      phase = "applied";
      label = "사용 창 검증 대기";
      keep();
      evidence("activated");
      own()?.memory.record(
        "verification",
        "버전 " + target + " 적용 · 사용자 확인 대기",
      );
      refresh();
    }
  }
  async function check() {
    if (locked() || !origin || process.env.MOLT_CHECK)
      throw Error("현재 검증할 수 없습니다");
    const root = origin;
    phase = "checking";
    failure = "";
    label = "변경 확인";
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
    try {
      target = fingerprint(root);
      lastAttempt = target;
      if (source === target) throw Error("이미 같은 버전입니다");
      if (!existsSync(join(root, "node_modules")))
        throw Error("소스 폴더에서 npm ci를 먼저 실행하세요 · " + root);
      const shot = snapshot(root);
      hold(shot.dir);
      target = shot.id;
      const old = versions.get(active) ?? {};
      const changes = Array.from(
        new Set([...Object.keys(old), ...Object.keys(shot.hashes)]),
      ).filter((k) => old[k] !== shot.hashes[k]);
      changed = changes;
      evidence(
        "snapshot",
        JSON.stringify(changes.map((k) => [k, shot.hashes[k]])),
      );
      if (
        changes.some((k) =>
          [
            "src/main/bootstrap.ts",
            "src/main/path.ts",
            "src/main/background.ts",
            "src/main/kept.ts",
            "scripts/hook.mts",
            "package-lock.json",
            "package.json",
            "electron.vite.config.ts",
          ].includes(k),
        )
      )
        throw Error(
          kept
            ? "시작 코드, 훅 또는 의존성이 바뀌어 전체 재실행이 필요합니다. npm run package로 다시 만들어 설치하세요"
            : "시작 코드, 훅 또는 의존성 변경은 전체 재실행이 필요합니다",
        );
      refresh();
      await validate(
        shot.dir,
        (s) => {
          label = s;
          evidence("check", s);
          refresh();
        },
        job.signal,
      );
      job.signal.throwIfAborted();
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
        typeof manager.supervisor !== "function"
      )
        throw Error("실행 관리자 호환성 검사 실패");
      job.signal.throwIfAborted();
      if (
        desktop.build !== target ||
        fingerprint(root) !== target ||
        fingerprint(shot.dir) !== target
      )
        throw Error("검증 도중 코드가 변경됐습니다");
      preview = desktop.open(router.host, store);
      factories.set(preview, manager.supervisor);
      paths.set(preview, dir);
      staged.splice(staged.indexOf(dir), 1);
      versions.set(preview, shot.hashes);
      monitor(preview);
      timer = setTimeout(() => abort("후보 창 준비 시간 초과"), 15000);
      await preview.load();
    } catch (e) {
      if (controller === job) abort(String(e));
    } finally {
      for (const path of staged) cleanup(path);
    }
  }
  async function update(action: string) {
    if (action === "watch") {
      autoCheck = !autoCheck;
      return;
    }
    if (action === "check") return check();
    if (action === "cancel" || action === "reject") {
      if (phase === "checking" || phase === "preview")
        abort("적용 취소 · 기존 창 유지");
      return;
    }
    if (action === "confirm" && phase === "applied") {
      if (!origin || fingerprint(origin) !== active.build)
        throw Error("현재 소스와 사용 창이 다릅니다. 새 버전을 검증하세요");
      verified = true;
      label = "사용 창 확인 완료";
      target = active.build;
      evidence("confirmed");
      own()?.memory.record(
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
    if (!lanes.safe())
      throw Error("작업과 권한 확인이 끝나면 전환할 수 있습니다");
    if (action === "rollback" && !locked()) {
      restore("");
      return;
    }
    if (action !== "activate" || !preview || phase !== "preview")
      throw Error("후보를 먼저 검증하세요");
    if (
      homeScope() !== checkedScope ||
      !origin ||
      fingerprint(origin) !== target
    ) {
      abort("작업 또는 코드가 변경됐습니다. 다시 검증하세요");
      return;
    }
    for (const lane of lanes.list) {
      const draft = drafts.get(keyOf(lane));
      if (
        draft &&
        [...draft.goalFiles, ...draft.promptFiles].some((f) => !existsSync(f))
      )
        throw Error("사라진 첨부를 제거하거나 다시 선택하세요 · " + lane.root);
    }
    const session = own();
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
    return classify({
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
  const host = {
    identity,
    lost,
    connect() {
      for (const lane of lanes.list) lane.session.connect();
    },
    shutdown() {
      controller?.abort();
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
      active.win.show();
      active.win.focus();
      replay();
    },
    get session() {
      return current().session;
    },
    get root() {
      return current().root;
    },
    running: () => lanes.busy().length > 0,
    // A goal runs only in a folder the person chose.
    chosen: () => folders.includes(current().root),
    recent: () => folders,
    choose,
    // A new lane starts like a new goal, in the given folder; the person
    // can change the folder before starting it.
    spawn(path: string) {
      lanes.spawn(path);
      dashboard = false;
      replay();
    },
    // A project was chosen for a goal: show its folder (moving the current
    // lane there, or selecting an idle lane that already has it), mark it
    // chosen, and put the goal into that folder's composer. A folder whose
    // lane is running gets this lane too: lanes may share a folder. picked:
    // the provider the person chose, if any, over the folder's default.
    project(root: string, goal: string, picked?: Provider) {
      const before = scope();
      const open = lanes.find(root);
      if (open && !open.pty) lanes.select(open.id);
      else lanes.move(root);
      choose(root);
      if (goal.trim())
        drafts.write(scope(), goal, lastProvider(store, root), picked);
      else drafts.carry(before, scope());
      replay();
    },
    // Picking a lane, from the sidebar or a notification, shows its work.
    pick(id: number) {
      dashboard = false;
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
      dashboard = true;
    },
    work() {
      dashboard = false;
    },
    // Open an item: its folder and slot in the work screen. The person chose
    // this folder before (it is a known one) and chooses it again here.
    open(raw: unknown) {
      const t = item(raw);
      lanes.open(t.root, t.slot);
      choose(t.root);
      dashboard = false;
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
      dashboard = false;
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
    },
  };
  return host;
}
