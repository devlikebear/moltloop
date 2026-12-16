import { app, type BrowserWindow } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { realpathSync, existsSync, appendFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { Memory } from "./memory";
import { Session } from "./session";
import { snapshot, checkpoint, readJSON, validate } from "./update";
import { fingerprint, manifest } from "./build-id";
import { scopeKey, canSwitch, type Draft } from "../shared";
import type * as Desktop from "./desktop";
type View = ReturnType<typeof Desktop.open>;
export type Host = ReturnType<typeof supervisor>;
async function load(dir: string): Promise<typeof Desktop> {
  const url = pathToFileURL(join(dir, "desktop.js")).href;
  return import(/* @vite-ignore */ url);
}
function supervisor(store: string) {
  const home = realpathSync(process.cwd());
  const local = existsSync(join(home, "electron.vite.config.ts"));
  const prefix = join(
    store,
    "loop-" + createHash("sha256").update(home).digest("hex").slice(0, 16),
  );
  const drafts = readJSON<Record<string, Draft>>(prefix + ".json", {});
  const versions = new Map<View, Record<string, string>>();
  let root = home,
    buffer = "",
    epoch = 0;
  let active: View, preview: View | undefined, previous: View | undefined;
  let changed: string[] = [];
  let phase = "idle",
    label = "",
    failure = "",
    target = "",
    source = "",
    checkedScope = "";
  let controller: AbortController | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  let verified = false;
  let lastAttempt = "";
  const temporary = new Set<string>();
  const paths = new Map<View, string>();
  function cleanup(path?: string) {
    if (path && temporary.delete(path))
      rmSync(path, { recursive: true, force: true, maxRetries: 2 });
  }
  app.on("will-quit", () => {
    for (const path of temporary) cleanup(path);
  });
  let autoCheck = true;
  function create() {
    const task = new Session(new Memory(store, root), refresh, (s) => {
      buffer = (buffer + s).slice(-200000);
      if (active && !active.win.isDestroyed())
        active.win.webContents.send("output", s);
    });
    task.onBoundary = () =>
      setImmediate(() => {
        if (
          !autoCheck ||
          session !== task ||
          !task.pty ||
          !local ||
          home !== root ||
          locked() ||
          process.env.MOLT_CHECK
        )
          return;
        try {
          const current = fingerprint(home);
          if (current !== active.build && current !== lastAttempt)
            void check().catch((err) => abort(String(err)));
        } catch (err) {
          abort(String(err));
        }
      });
    return task;
  }
  let session = create();
  const scope = () => scopeKey(root, session.memory.task);
  const locked = () =>
    phase === "checking" || phase === "preview" || phase === "applying";
  function evidence(event: string, detail = "") {
    appendFileSync(
      prefix + ".events.jsonl",
      JSON.stringify({
        time: new Date().toISOString(),
        scope: scope(),
        event,
        detail,
        from: source,
        to: target,
        active: active.build,
        pid: session.pty?.pid,
      }) + "\n",
      { mode: 0o600 },
    );
  }
  function refresh(replaying = false) {
    if (!active) return;
    for (const view of [active, preview]) {
      if (!view || view.win.isDestroyed()) continue;
      const reviewing = view === preview;
      view.win.webContents.send("state", {
        root,
        replay: replaying ? buffer : undefined,
        scope: scope(),
        epoch,
        draft: drafts[scope()],
        home: root === home,
        status: session.status,
        reason: session.reason,
        active: !!session.pty,
        auto: session.auto,
        count: session.count,
        goal: session.memory.goal,
        history: session.memory.history(),
        ...view.details(),
        build: view.build,
        updatable: local && root === home && !process.env.MOLT_CHECK,
        phase,
        label,
        failure,
        target,
        changed,
        autoCheck,
        rollback: !!previous,
        preview: reviewing,
        verified,
        safe: canSwitch(session),
      });
    }
  }
  function replay() {
    epoch++;
    refresh(true);
  }
  function drop(view?: View) {
    if (view) {
      versions.delete(view);
      if (!view.win.isDestroyed()) view.win.destroy();
      cleanup(paths.get(view));
      paths.delete(view);
    }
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
  function restore(reason: string) {
    if (!previous) return;
    if (preview || phase === "checking") abort("복구로 검증을 중지했습니다");
    clearTimeout(timer);
    const stale = active;
    active = previous;
    previous = undefined;
    verified = false;
    phase = "idle";
    label = "이전 버전 복구";
    failure = reason;
    drop(stale);
    active.win.show();
    replay();
    evidence("rollback", reason);
  }
  function monitor(view: View) {
    const failed = () => {
      if (view === preview) abort("후보 창이 종료됐습니다");
      else if (view === active && previous)
        restore("새 창이 종료되어 이전 버전을 복구했습니다");
    };
    view.win.webContents.on("render-process-gone", failed);
    view.win.on("closed", () => {
      if (view === preview) {
        failed();
        return;
      }
      if (view !== active) return;
      if (phase === "applying" && previous) {
        failed();
        return;
      }
      controller?.abort();
      session.pty?.kill();
      app.quit();
    });
  }
  function select(path: string) {
    root = path;
    buffer = "";
    epoch++;
    session = create();
    failure = "";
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
      if (id !== target) {
        restore("실행 버전 불일치");
        return;
      }
      clearTimeout(timer);
      phase = "applied";
      label = "사용 창 검증 대기";
      evidence("activated");
      session.memory.record(
        "verification",
        "버전 " + target + " 적용 · 사용자 확인 대기",
      );
      refresh();
    }
  }
  async function check() {
    if (locked() || root !== home || !local || process.env.MOLT_CHECK)
      throw Error("현재 검증할 수 없습니다");
    phase = "checking";
    failure = "";
    label = "변경 확인";
    checkedScope = scope();
    source = active.build;
    const job = new AbortController();
    controller = job;
    let staged: string | undefined;
    try {
      target = fingerprint(home);
      lastAttempt = target;
      if (source === target) throw Error("이미 같은 버전입니다");
      const shot = snapshot(home);
      staged = shot.dir;
      temporary.add(staged);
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
            "src/main/index.ts",
            "src/main/session.ts",
            "src/shared.ts",
            "src/main/replay.ts",
            "src/main/claude.ts",
            "src/main/goal.ts",
            "src/main/memory.ts",
            "src/main/update.ts",
            "src/main/build-id.ts",
            "scripts/hook.mts",
            "package-lock.json",
            "package.json",
            "electron.vite.config.ts",
          ].includes(k),
        )
      )
        throw Error("실행 관리자 또는 의존성 변경은 전체 재실행이 필요합니다");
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
      const desktop = await load(join(shot.dir, "out/main"));
      job.signal.throwIfAborted();
      if (
        desktop.build !== target ||
        fingerprint(home) !== target ||
        fingerprint(shot.dir) !== target
      )
        throw Error("검증 도중 코드가 변경됐습니다");
      preview = desktop.open(host, store);
      paths.set(preview, shot.dir);
      staged = undefined;
      versions.set(preview, shot.hashes);
      monitor(preview);
      timer = setTimeout(() => abort("후보 창 준비 시간 초과"), 15000);
      await preview.load();
    } catch (e) {
      if (controller === job) abort(String(e));
    } finally {
      cleanup(staged);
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
      if (fingerprint(home) !== active.build)
        throw Error("현재 소스와 사용 창이 다릅니다. 새 버전을 검증하세요");
      verified = true;
      label = "사용 창 확인 완료";
      target = active.build;
      evidence("confirmed");
      session.memory.record(
        "verification",
        "사용자가 실행 창 " + active.build + " 동작 확인",
      );
      return;
    }
    if (!canSwitch(session))
      throw Error("작업과 권한 확인이 끝나면 전환할 수 있습니다");
    if (action === "rollback" && !locked()) {
      restore("");
      return;
    }
    if (action !== "activate" || !preview || phase !== "preview")
      throw Error("후보를 먼저 검증하세요");
    if (scope() !== checkedScope || fingerprint(home) !== target) {
      abort("작업 또는 코드가 변경됐습니다. 다시 검증하세요");
      return;
    }
    const draft = drafts[scope()];
    if (
      draft &&
      [...draft.goalFiles, ...draft.promptFiles].some((f) => !existsSync(f))
    )
      throw Error("사라진 첨부를 제거하거나 다시 선택하세요");
    checkpoint(prefix + ".checkpoint.json", {
      scope: scope(),
      goal: session.memory.goal,
      auto: session.auto,
      count: session.count,
      status: session.status,
      reason: session.reason,
      source,
      target,
      draft,
      at: new Date().toISOString(),
      handoff: session.memory.handoff(),
    });
    drop(previous);
    previous = active;
    active = preview;
    preview = undefined;
    phase = "applying";
    verified = false;
    label = "적용 중";
    previous.win.hide();
    timer = setTimeout(() => restore("전환 후 응답 없음"), 12000);
    active.win.show();
    active.win.focus();
    replay();
  }
  const host = {
    get session() {
      return session;
    },
    get root() {
      return root;
    },
    refresh,
    scope,
    select,
    init,
    ready,
    update,
    locked,
    resetTerminal() {
      buffer = "";
      epoch++;
    },
    isPreview: (win: BrowserWindow) => preview?.win === win,
    owns: (win: BrowserWindow) => win === active.win,
    draft(win: BrowserWindow, key: string, data: Draft) {
      if (win !== active.win || key !== scope()) return;
      drafts[key] = data;
      checkpoint(prefix + ".json", drafts);
    },
    async start() {
      const desktop = await load(import.meta.dirname);
      active = desktop.open(host, store);
      versions.set(active, desktop.sourceHashes);
      monitor(active);
      await active.load();
      active.win.show();
    },
  };
  return host;
}
app.whenReady().then(() => supervisor(app.getPath("userData")).start());
