import { modelArgs, type Tuning } from "../models";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Provider } from "../shared";
import * as claude from "./claude";
import * as codex from "./codex";
import { exec, type Workspace } from "./finish";
import { keys } from "./goal";
import type { Question } from "./run";
// What differs between the CLIs Moltloop drives. Everything else (automatic
// progress, DONE and BLOCKED, checks, wrap-up) is shared in session.ts.
export type Launch = {
  trustedRoot?: string;
  tuning?: Tuning;
  // The hook script and the socket it reports to, in the session's own folder.
  hook: string;
  socket: string;
  // Claude Code permission rules approved for the goal.
  allow: string[];
  // Rules that are refused whatever else allows them. Claude Code only: in
  // Codex's sandbox the network needs the person's approval.
  deny?: string[];
  prompt: string;
  // The goal's worktree, when it has a wrap-up policy.
  workspace?: Workspace;
};
export type Agent = {
  id: Provider;
  binary: () => string | undefined;
  missing: string;
  ask: (question: Question) => Promise<unknown>;
  launch: (
    options: Launch,
  ) => Promise<{ args: string[]; env?: Record<string, string> }>;
  // The hook events it reports; others are not acted on.
  events: string[];
  // What to type for an instruction, and what submits it. now: into the
  // running turn instead of after it.
  keys: (text: string, now: boolean) => string[];
  // Pause between the two, in ms.
  pause: number;
  // It offers a next prompt that can be accepted with keys.
  suggests: boolean;
};
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
// Stop may run the agreed verification commands before answering.
const seconds = (event: string) => (event === "Stop" ? 3600 : 6);
const SHARED = [
  "SessionStart",
  "UserPromptSubmit",
  "PostToolUse",
  "PermissionRequest",
  "Stop",
];
const CLAUDE_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PostToolUse",
  "PermissionRequest",
  "Notification",
  "Stop",
  "StopFailure",
];
// Settings for the Claude Code run: Moltloop's hooks, plus the permission
// rules the person approved for the current goal. Narrow allow rules stay in
// effect in auto mode and are resolved before its classifier.
export function settings(
  command: string,
  allow: string[],
  deny: string[] = [],
) {
  const hooks = Object.fromEntries(
    CLAUDE_EVENTS.map((name) => [
      name,
      [{ hooks: [{ type: "command", command, timeout: seconds(name) }] }],
    ]),
  );
  const permissions = {
    ...(allow.length && { allow }),
    ...(deny.length && { deny }),
  };
  return Object.keys(permissions).length ? { hooks, permissions } : { hooks };
}
// Codex runs a hook only after the person trusted its exact command, so the
// command is the same for every session and the paths come from the
// environment. The person's own hooks and settings stay in effect.
const HOOK =
  'ELECTRON_RUN_AS_NODE=1 "$MOLTLOOP_NODE" --experimental-strip-types "$MOLTLOOP_HOOK" "$MOLTLOOP_SOCKET"';
const codexHook = (event: string) => {
  const fields = [
    'type="command"',
    // A JSON string is a TOML string.
    "command=" + JSON.stringify(HOOK),
    "timeout=" + seconds(event),
    // The whole handoff, not a preview of it.
    ...(event === "SessionStart" ? ["additionalContextLimit=0"] : []),
  ];
  return ["-c", `hooks.${event}=[{hooks=[{${fields.join(",")}}]}]`];
};
// Its sandbox writes only inside the working folder, but a commit in a
// worktree writes to the repository's git folder. Open just the parts a
// commit needs: never its hooks or config, which run outside the sandbox.
async function gitFolders(ws?: Workspace) {
  if (!ws) return [];
  const git = (flag: string) =>
    exec("git", ["rev-parse", "--path-format=absolute", flag], ws.path);
  const [common, own] = await Promise.all([
    git("--git-common-dir"),
    git("--git-dir"),
  ]);
  return [
    own,
    ...["objects", "refs", "logs"]
      .map((name) => join(common, name))
      .filter((path) => existsSync(path)),
    // Git locks this file when it updates a branch.
    join(common, "packed-refs"),
    join(common, "packed-refs.lock"),
  ];
}
const AGENTS: Record<Provider, Agent> = {
  claude: {
    id: "claude",
    binary: () => claude.binary(),
    missing: claude.MISSING,
    ask: claude.ask,
    async launch({ hook, socket, allow, deny, prompt, tuning }) {
      const command =
        "ELECTRON_RUN_AS_NODE=1 " +
        quote(process.execPath) +
        " --experimental-strip-types " +
        quote(hook) +
        " " +
        quote(socket);
      return {
        args: [
          "--settings",
          JSON.stringify(settings(command, allow, deny)),
          ...modelArgs("claude", tuning),
          "--",
          prompt,
        ],
      };
    },
    events: CLAUDE_EVENTS,
    keys,
    pause: 120,
    suggests: true,
  },
  codex: {
    id: "codex",
    binary: () => codex.binary(),
    missing: codex.MISSING,
    ask: codex.ask,
    // allow is not passed on: Codex has no rule of the same meaning.
    async launch({ hook, socket, prompt, workspace, tuning, trustedRoot }) {
      return {
        args: [
          ...(trustedRoot
            ? [
                "-c",
                "projects={" +
                  JSON.stringify(trustedRoot) +
                  '={trust_level="trusted"}}',
              ]
            : []),
          "--sandbox",
          "workspace-write",
          "--ask-for-approval",
          "on-request",
          ...(await gitFolders(workspace)).flatMap((d) => ["--add-dir", d]),
          ...SHARED.flatMap(codexHook),
          ...modelArgs("codex", tuning),
          "--",
          prompt,
        ],
        env: {
          MOLTLOOP_NODE: process.execPath,
          MOLTLOOP_HOOK: hook,
          MOLTLOOP_SOCKET: socket,
        },
      };
    },
    events: SHARED,
    // Tab queues a message after the turn and Enter steers the running one.
    // On a command Tab would complete its name.
    keys(text, now) {
      const [value] = keys(text, now);
      return [value, now || text.startsWith("/") ? "\r" : "\t"];
    },
    // Within 120 ms of fast typing Enter is taken as part of a paste.
    pause: 250,
    suggests: false,
  },
};
export const agentOf = (provider: Provider) => AGENTS[provider];
