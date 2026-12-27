import { modelArgs, LEVELS, validModel, type Catalog } from "../models";
import { homedir } from "node:os";
import { readJSONSafe } from "./fs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INSTALL } from "../shared";
import { events, lookup, run, type Question } from "./run";
// Codex CLI. Checked against codex-cli 0.147.0; see docs/plans/codex-provider.md.
export const binary = () => lookup("codex");
export const FAILED = "Codex 실행 실패 · 로그인과 사용량을 확인하세요";
export const INCOMPLETE = "Codex 응답이 완료되지 않았습니다";
export const MALFORMED = "Codex 응답 형식이 올바르지 않습니다";
export const MISSING = INSTALL.codex;
// The same schema in the form the API requires of --output-schema: objects
// take no other properties and require every one they list.
export function strict(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strict);
  if (!schema || typeof schema !== "object") return schema;
  const node = schema as Record<string, unknown>;
  const out = Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, strict(value)]),
  );
  return node.type === "object"
    ? {
        ...out,
        required: Object.keys((node.properties as object) ?? {}),
        additionalProperties: false,
      }
    : out;
}
// What the API said, out of its JSON error.
function detail(message: unknown) {
  if (typeof message !== "string") return "";
  let text = message;
  try {
    text = JSON.parse(message).error?.message ?? message;
  } catch {}
  return " · " + text.split("\n")[0].slice(0, 200);
}
// The answer of a --json run: the last message of a completed turn, which
// --output-schema makes JSON.
export function parseCodex(chunks: string[], code: number | null): unknown {
  const list = events(chunks);
  const failed = list.findLast((e) => e.type === "turn.failed");
  if (code !== 0 || failed)
    throw Error(FAILED + detail(failed?.error?.message));
  if (!list.some((e) => e.type === "turn.completed")) throw Error(INCOMPLETE);
  const last = list.findLast(
    (e) => e.type === "item.completed" && e.item?.type === "agent_message",
  );
  try {
    return JSON.parse(last?.item.text);
  } catch {
    throw Error(MALFORMED);
  }
}
// Features that act outside the question. Codex has no switch for every
// tool; the read-only sandbox bounds what is left.
const OFF = [
  "apps",
  "plugins",
  "hooks",
  "browser_use",
  "browser_use_external",
  "in_app_browser",
  "computer_use",
  "image_generation",
  "multi_agent",
  "memories",
  "goals",
];
const off = (features: string[]) =>
  features.flatMap((name) => ["-c", `features.${name}=false`]);
export async function ask(q: Question): Promise<unknown> {
  const file = binary();
  if (!file) throw Error(MISSING);
  const dir = mkdtempSync(join(tmpdir(), "molt-schema-"));
  try {
    const schema = join(dir, "schema.json");
    writeFileSync(schema, JSON.stringify(strict(q.schema)));
    return await run({
      ...q,
      file,
      args: [
        "exec",
        "--json",
        "--ephemeral",
        "--ignore-user-config",
        ...modelArgs("codex", q.tuning),
        "--ignore-rules",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "-c",
        'approval_policy="never"',
        "-c",
        'web_search="disabled"',
        "-c",
        "project_doc_max_bytes=0",
        ...off(q.read ? OFF : [...OFF, "shell_tool"]),
        "--output-schema",
        schema,
        "-",
      ],
      parse: parseCodex,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Use the CLI's local catalog without starting a session or refreshing credentials.
export function catalog(
  home = process.env.CODEX_HOME || join(homedir(), ".codex"),
): Catalog {
  const cache = readJSONSafe<{ models?: unknown } | null>(
    join(home, "models_cache.json"),
    null,
  );
  const entries: Catalog = [];
  if (Array.isArray(cache?.models))
    for (const m of cache.models) {
      if (
        m?.visibility !== "list" ||
        typeof m.slug !== "string" ||
        !validModel(m.slug)
      )
        continue;
      const levels = LEVELS.codex.filter(
        (level) =>
          Array.isArray(m.supported_reasoning_levels) &&
          m.supported_reasoning_levels.some(
            (l: { effort?: string }) => l?.effort === level,
          ),
      );
      entries.push({ id: m.slug, levels });
    }
  return entries;
}
