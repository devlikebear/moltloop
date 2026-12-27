import type { Tuning } from "../models";
import { parseResultEvent, structuredFrom } from "./claude";
import { agentOf } from "./provider";
import {
  contract,
  finishOf,
  refuse,
  FINISH,
  PRODUCT,
  SHORT,
  type Contract,
  type Provider,
  type RefineResult,
  type Turn,
} from "../shared";
// Goal refinement: a short back-and-forth with the chosen CLI before a goal starts.
// Each call is stateless; the whole conversation and the current draft are
// sent again, so the person can edit the draft between turns.
export const schema = {
  type: "object",
  properties: {
    reply: { type: "string" },
    goal: { type: "string" },
    criteria: { type: "array", items: { type: "string" } },
    checks: { type: "array", items: { type: "string" } },
    allow: { type: "array", items: { type: "string" } },
    finish: { type: "string", enum: [...FINISH] },
    ready: { type: "boolean" },
  },
  required: ["reply", "goal", "criteria", "checks", "allow", "finish", "ready"],
};
export type Refined = RefineResult;
const MAX_TURNS = 40;
const MAX_TEXT = 8000;
export function turns(raw: unknown): Turn[] {
  if (!Array.isArray(raw)) throw Error("대화 형식이 올바르지 않습니다");
  const list = raw.filter(
    (t): t is Turn =>
      !!t &&
      (t.role === "user" || t.role === "ai") &&
      typeof t.text === "string" &&
      !!t.text.trim(),
  );
  if (!list.length || list.at(-1)!.role !== "user")
    throw Error("보낼 내용을 입력하세요");
  return list
    .slice(-MAX_TURNS)
    .map((t) => ({ role: t.role, text: t.text.slice(0, MAX_TEXT) }));
}
export function prompt(
  conversation: Turn[],
  draft: string,
  paths: string[],
  terms: Contract = { criteria: [], checks: [], allow: [] },
  provider: Provider = "claude",
) {
  const codex = provider === "codex";
  return [
    "You help a person shape a rough idea into a clear goal for an autonomous " +
      PRODUCT[provider] +
      " session that will run in the current folder.",
    "Look at the project with " +
      (codex
        ? "shell commands that only read (rg, ls, cat, git log)"
        : "Read, Glob and Grep") +
      " when it helps you ask better questions or name the right files. Do not change anything.",
    "Answer in the language the person writes in.",
    "Fill the fields:",
    "- reply: a short conversational answer. React to what the person said, then ask at most three concrete questions about what is still unclear (scope, user-visible behaviour, constraints, and above all when the work counts as finished and how that is verified). Give your recommended default for each question so the person can simply agree. Before the goal is ready, explicitly ask the person to confirm the completion conditions, verification commands and any pre-approved commands. No goal text here.",
    "- goal: the complete goal as it stands now, self-contained, written for the coding agent: what to build or change and key constraints. Keep every decision the person made. Plain text, concise. Do not repeat the criteria and checks here.",
    "- criteria: the completion conditions, one observable outcome per item (behaviour a person or tool can see, files or results that must exist). Each must be checkable; no vague items like 'works well'.",
    "- checks: verification commands Moltloop will run itself in this folder after the coding agent says DONE; DONE is accepted only if every command exits 0. Use the project's real scripts (read package.json, Makefile, pyproject and similar). Each item is one shell command line that finishes on its own within ten minutes, needs no input, changes nothing outside build output, and starts no long-running server or watcher. Put type checks and tests before builds. Leave empty only when no meaningful command exists, and say so in reply.",
    codex
      ? "- allow: always an empty list. Codex takes no pre-approved commands: while it runs, a step its sandbox blocks (installing dependencies, network access, writing outside the folder) asks the person for approval in the terminal. If the goal needs such steps, or something no approval can give, such as an API key, a login or a paid account, say so in reply so the person is ready."
      : "- allow: Claude Code permission rules to approve before the run starts, for steps the goal needs that a permission prompt or the auto mode classifier would otherwise stop, leaving the run waiting for the person: installing or adding dependencies, running a generator or packaging script, copying an app into /Applications, fetching from a known domain. Give each as a narrow rule for the exact command, such as Bash(npm i -D electron-builder) or Bash(npx tsx scripts/icon.ts), or WebFetch(domain:example.com). Never a rule that opens every command, like Bash or Bash(*). Leave out routine reads, edits and the checks. Leave empty when nothing needs it. If the goal needs something no rule can give, such as an API key, a login or a paid account, say so in reply so the person prepares it before starting.",
    "- finish: the wrap-up policy, how far the result goes in git before the goal counts as finished. off: no git handling (the only choice outside a git repository). local: the coding agent works on its own branch in a worktree and commits everything; Moltloop merges it into the current branch locally. pr: Moltloop pushes the verified commit and opens a pull request, which stays open. merge: Moltloop also squash-merges that pull request. release: Moltloop also publishes a GitHub release of the merge commit, with a tag the person enters in the form. The coding agent only commits: Moltloop itself runs every push, pull request, merge and release, and only after the verification commands pass, so never put those steps in goal or allow. Look at the repository (is it git, is there a remote, how are changes usually merged and released) and recommend one in reply. pr, merge and release need at least one verification command in checks, and allow must be empty: the run does not start otherwise, so move a step that needs pre-approval out of the goal or recommend off or local. merge and release merge automatically only when the GitHub repository has required checks for the base branch and they pass; without them the pull request is left open and the goal does not finish, so in a repository without CI only pr works. pr, merge and release push to the remote; say so and ask the person to confirm, since they must tick consent themselves.",
    "- ready: true only when nothing important is unclear and the person has agreed to the criteria, checks, allow rules and wrap-up policy.",
    terms.criteria.length || terms.checks.length || terms.allow.length
      ? "Current conditions (the person may have edited them):\nCriteria:\n" +
        terms.criteria.map((c) => "- " + c).join("\n") +
        "\nChecks:\n" +
        terms.checks.map((c) => "- " + c).join("\n") +
        "\nPre-approved:\n" +
        terms.allow.map((c) => "- " + c).join("\n") +
        "\nWrap-up policy: " +
        (terms.finish ?? "off")
      : "",
    paths.length
      ? "Attached files, read each with your tools when relevant: " +
        JSON.stringify(paths)
      : "",
    draft.trim()
      ? "Current goal draft (the person may have edited it):\n" + draft.trim()
      : "",
    "Conversation so far:",
    ...conversation.map(
      (t) => (t.role === "user" ? "[Person] " : "[You] ") + t.text,
    ),
  ]
    .filter(Boolean)
    .join("\n");
}
export function parse(chunks: string[], code: number | null): Refined {
  return refined(structuredFrom(parseResultEvent(chunks, code)), "claude");
}
// The answer of either CLI, checked and cleaned.
export function refined(raw: unknown, provider: Provider): Refined {
  const out = raw as any;
  if (
    !out ||
    typeof out.reply !== "string" ||
    typeof out.goal !== "string" ||
    !out.goal.trim()
  )
    throw Error(SHORT[provider] + " 응답 형식이 올바르지 않습니다");
  const terms = contract({
    criteria: Array.isArray(out.criteria) ? out.criteria.slice(0, 20) : [],
    checks: Array.isArray(out.checks)
      ? out.checks
          .filter(
            (c: unknown) => typeof c === "string" && !/[\x00-\x1f]/.test(c),
          )
          .slice(0, 10)
      : [],
    // Suggestions only: a malformed or too broad rule is dropped.
    allow: Array.isArray(out.allow)
      ? out.allow
          .filter((c: unknown) => typeof c === "string" && !refuse(c.trim()))
          .slice(0, 20)
      : [],
  });
  return {
    reply: out.reply.trim(),
    goal: out.goal.trim(),
    ...terms,
    finish: finishOf(out.finish),
    // Not ready without at least one completion condition.
    ready: !!out.ready && terms.criteria.length > 0,
  };
}
export async function refine(
  root: string,
  conversation: Turn[],
  draft: string,
  paths: string[],
  signal: AbortSignal,
  terms?: Contract,
  provider: Provider = "claude",
  tuning?: Tuning,
) {
  const out = await agentOf(provider).ask({
    tuning,
    prompt: prompt(conversation, draft, paths, terms, provider),
    cwd: root,
    signal,
    timeout: 300000,
    read: true,
    schema,
    cancelMessage: "구체화를 취소했습니다",
  });
  return refined(out, provider);
}
