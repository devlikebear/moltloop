import { expect, test } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Notices } from "../src/main/notice";
import { Memory } from "../src/main/memory";
import { Session } from "../src/main/session";
import type { Mood } from "../src/shared";
const lane = (mood: Mood, pending = false, id = 1) => ({ id, mood, pending });
test("tells once when working turns into something for the person", () => {
  const n = new Notices();
  expect(n.update([lane("starting")])).toEqual([]);
  expect(n.update([lane("working")])).toEqual([]);
  expect(n.update([lane("attention")])).toEqual([{ id: 1, mood: "attention" }]);
  expect(n.update([lane("attention")])).toEqual([]);
  // Closing the session by hand is not news.
  expect(n.update([lane("paused")])).toEqual([]);
});
test("waits while Moltloop is about to go on by itself", () => {
  const n = new Notices();
  n.update([lane("working")]);
  expect(n.update([lane("done", true)])).toEqual([]);
  expect(n.update([lane("working")])).toEqual([]);
  expect(n.update([lane("done", true)])).toEqual([]);
  expect(n.update([lane("done")])).toEqual([{ id: 1, mood: "done" }]);
});
test("lanes are told apart and closed ones forgotten", () => {
  const n = new Notices();
  n.update([lane("working"), lane("working", false, 2)]);
  expect(n.update([lane("working"), lane("done", false, 2)])).toEqual([
    { id: 2, mood: "done" },
  ]);
  n.update([lane("done", false, 2)]);
  expect(n.update([lane("done"), lane("done", false, 2)])).toEqual([]);
});
test("a session's mood follows its turns", () => {
  const dir = mkdtempSync(join(tmpdir(), "molt-mood-"));
  const s = new Session(
    new Memory(dir, dir),
    () => {},
    () => {},
  );
  expect(s.mood).toBe("ready");
  s.memory.start("goal");
  expect(s.mood).toBe("paused");
  s.pty = { write() {}, kill() {} } as unknown as Session["pty"];
  s.hook({ event: "SessionStart" });
  expect(s.mood).toBe("input");
  s.hook({ event: "UserPromptSubmit", prompt: "go" });
  expect(s.mood).toBe("working");
  // A finished tool is not a finished goal.
  s.hook({ event: "PostToolUse", tool: "Edit" });
  expect(s.mood).toBe("working");
  expect(s.status).toBe("작업 중 · Edit");
  s.hook({ event: "PermissionRequest" });
  expect(s.mood).toBe("attention");
  s.hook({ event: "PostToolUse", tool: "Bash" });
  s.hook({ event: "Stop", last: "waiting", background: 1 });
  expect(s.mood).toBe("working");
  s.hook({ event: "StopFailure", error: "authentication_failed" });
  expect(s.mood).toBe("attention");
  s.suggest = false;
  s.hook({ event: "UserPromptSubmit", prompt: "again" });
  s.hook({ event: "Stop", last: "DONE: verified" });
  expect(s.mood).toBe("done");
  s.hook({ event: "UserPromptSubmit", prompt: "more" });
  s.hook({ event: "Stop", last: "BLOCKED: need a key" });
  expect(s.mood).toBe("attention");
  s.stop();
  expect(s.reason).toBe("");
});
