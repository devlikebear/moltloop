import { createServer } from "node:net";
import { join } from "node:path";
import { mkdtempSync, rmdirSync } from "node:fs";
import { spawn, type IPty } from "node-pty";
import { binary } from "./claude";
import { Memory } from "./memory";
import { compilePolicy } from "./replay";
import { createHash } from "node:crypto";
import { keys, next } from "./goal";
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
const protocol =
  "Work toward the current goal. Verify end to end with your native tools when requested. End with a line DONE: followed by evidence only when verified, or BLOCKED: followed by the required user action. Otherwise describe progress. Never approve your own permissions.";
export class Session {
  // PTY and hook listeners survive a manager swap. Only the recipient changes.
  private channel: { owner: Session } = { owner: this };
  adopt(old: Session) {
    this.channel = old.channel;
    this.pty = old.pty;
    this.auto = old.auto;
    this.count = old.count;
    this.status = old.status;
    this.waiting = old.waiting;
    this.running = old.running;
    this.sending = false;
    this.reason = old.reason;
    this.failures = [...old.failures];
    this.decide = old.decide;
  }
  connect() {
    this.channel.owner = this;
  }
  private failures: string[] = [];
  private decide?: (history: string[]) => string;
  async loadPolicy(source: string) {
    this.decide = await compilePolicy(source);
    this.failures = [];
  }
  pty?: IPty;
  auto = true;
  count = 0;
  status = "준비";
  waiting = false;
  running = false;
  sending = false;
  reason = "";
  onBoundary?: () => void;
  constructor(
    public memory: Memory,
    private refresh: () => void,
    private output: (text: string) => void,
  ) {}
  hook(e: {
    event: string;
    prompt?: string;
    last?: string;
    notice?: string;
    tool?: string;
  }) {
    let response = {};
    switch (e.event) {
      case "SessionStart":
        this.waiting = false;
        this.status = "세션 연결";
        response = {
          hookSpecificOutput: {
            hookEventName: "SessionStart",
            additionalContext: this.memory.handoff() + "\n" + protocol,
          },
        };
        break;
      case "UserPromptSubmit":
        this.waiting = false;
        this.running = true;
        this.reason = "";
        this.status = "작업 중";
        if (e.prompt) this.memory.record("instruction", e.prompt);
        break;
      case "PostToolUse":
        this.waiting = false;
        this.status = "완료 · " + e.tool;
        this.memory.record("tool", e.tool ?? "?");
        break;
      case "PermissionRequest":
        this.waiting = true;
        this.status = "권한 확인 필요";
        break;
      case "Notification":
        if (e.notice === "permission_prompt") {
          this.waiting = true;
          this.status = "권한 확인 필요";
        }
        break;
      case "StopFailure":
        this.running = false;
        this.waiting = false;
        this.auto = false;
        this.status = "중단 · 확인 필요";
        break;
      case "Stop": {
        this.waiting = false;
        this.running = false;
        const last = e.last ?? "";
        if (last) this.memory.record("progress", last);
        const action = next(last, this.auto, this.count);
        if (action === "continue") {
          this.running = true;
          this.count++;
          this.status = "후속 지시 " + this.count + "/5";
          this.failures.push(
            createHash("sha256").update(last.trim()).digest("hex"),
          );
          const strategy =
            this.decide?.(this.failures) === "replan"
              ? "Change approach. The last three attempts repeated the same result. Identify a different fix before proceeding. "
              : "";
          const reason =
            strategy +
            "Continue the remaining work for this goal: " +
            this.memory.goal +
            "\n" +
            protocol;
          this.memory.record("state", strategy + this.status);
          response = { decision: "block", reason };
        } else {
          this.status = {
            paused: "일시 정지",
            blocked: "사용자 확인 필요",
            review: "검증 결과 검토",
          }[action];
          this.reason =
            action === "blocked"
              ? (last.match(/^BLOCKED:[ \t]*(.+)$/m)?.[1] ?? "")
              : "";
          this.auto = false;
          if (action !== "paused") this.onBoundary?.();
          this.memory.record("state", this.status);
        }
        break;
      }
    }
    this.refresh();
    return response;
  }
  async open(root: string, resume: boolean) {
    if (!binary || this.pty)
      throw Error("Claude 설치 또는 실행 상태를 확인하세요");
    const dir = mkdtempSync("/tmp/molt-"),
      path = join(dir, "events");
    const channel = this.channel;
    const server = createServer((socket) => {
      let data = "";
      socket.on("error", () => {});
      socket.on("data", (part) => {
        data += part;
        if (data.endsWith("\n")) {
          try {
            socket.end(JSON.stringify(channel.owner.hook(JSON.parse(data))));
          } catch {
            socket.end("{}");
          }
        }
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, resolve);
    });
    const command =
      "ELECTRON_RUN_AS_NODE=1 " +
      quote(process.execPath) +
      " --experimental-strip-types " +
      quote(join(process.cwd(), "scripts/hook.mts")) +
      " " +
      quote(path);
    const hooks = Object.fromEntries(
      [
        "SessionStart",
        "UserPromptSubmit",
        "PostToolUse",
        "PermissionRequest",
        "Notification",
        "Stop",
        "StopFailure",
      ].map((name) => [
        name,
        [{ hooks: [{ type: "command", command, timeout: 6 }] }],
      ]),
    );
    this.auto = true;
    this.count = 0;
    this.status = "시작 중 · 터미널 확인";
    this.waiting = true;
    this.reason = "";
    this.running = false;
    const cleanup = () =>
      server.close(() => {
        try {
          rmdirSync(dir);
        } catch {}
      });
    try {
      const term = spawn(
        binary,
        [
          "--settings",
          JSON.stringify({ hooks }),
          "--",
          resume
            ? "Resume the current goal from the Moltloop context. Check actual files first."
            : "Work on the current goal supplied by Moltloop. If context is unavailable respond BLOCKED: missing goal.",
        ],
        {
          cwd: root,
          name: "xterm-256color",
          cols: 100,
          rows: 24,
          env: { ...process.env, TERM: "xterm-256color" },
        },
      );
      this.pty = term;
      term.onData((data) => channel.owner.output(data));
      term.onExit(() => {
        cleanup();
        const owner = channel.owner;
        if (owner.pty !== term) return;
        owner.running = false;
        owner.waiting = false;
        owner.pty = undefined;
        owner.status = "세션 종료 · 이어가기 가능";
        owner.refresh();
      });
    } catch (err) {
      cleanup();
      throw err;
    }
  }
  async send(text: string, now: boolean) {
    const term = this.pty;
    if (!term || this.waiting)
      throw Error("터미널에서 먼저 권한 요청을 확인하세요");
    const [value, submit] = keys(text, now);
    if (this.sending) throw Error("이전 입력을 전송 중입니다");
    this.sending = true;
    try {
      term.write(value);
      await new Promise((resolve) => setTimeout(resolve, 120));
      if (this.channel.owner !== this || this.pty !== term || this.waiting)
        throw Error("전송을 확인할 수 없습니다. 터미널을 확인하세요");
      term.write(submit);
    } finally {
      this.sending = false;
      this.refresh();
    }
  }
}
