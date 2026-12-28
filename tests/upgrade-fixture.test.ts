import { expect, test } from "vitest";
import { runInNewContext } from "node:vm";
import { upgradeClaude } from "../scripts/upgrade-cli";
test.each([true, false])(
  "upgrade fixture retains the hook order and input behavior (trace=%s)",
  (trace) => {
    const events: Record<string, string>[] = [];
    const files: string[] = [];
    let input!: (value: Buffer) => void;
    const hooks = Object.fromEntries(
      ["SessionStart", "UserPromptSubmit", "Stop"].map((k) => [
        k,
        [{ hooks: [{ command: "test" }] }],
      ]),
    );
    runInNewContext(
      upgradeClaude({
        pidFile: "dir/pids",
        trace,
        done: "DONE: ok",
        blocked: "BLOCKED: wait",
      }),
      {
        require: () => ({
          appendFileSync: (file: string) => files.push(file),
          execSync: (_: string, o: { input: string }) => {
            events.push(JSON.parse(o.input));
            return "{}";
          },
        }),
        process: {
          argv: ["", "", "", JSON.stringify({ hooks })],
          pid: 42,
          stdin: {
            setRawMode() {},
            on(_: string, fn: typeof input) {
              input = fn;
            },
          },
        },
      },
    );
    input(Buffer.from([19]));
    expect(events.map((e) => e.hook_event_name)).toEqual([
      "SessionStart",
      "UserPromptSubmit",
      "Stop",
      "Stop",
    ]);
    expect(events.slice(2).map((e) => e.last_assistant_message)).toEqual([
      "BLOCKED: wait",
      "DONE: ok",
    ]);
    expect(files).toEqual(trace ? ["dir/pids", "typed"] : ["dir/pids"]);
  },
);
