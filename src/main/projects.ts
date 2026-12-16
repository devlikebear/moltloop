import { spawn, execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { binary } from "./claude";
// Projects: one folder is one project, the same unit as a lane. The registry
// lives in <home>/.moltloop/projects.json; new projects are created under
// <home>/moltloop-projects. home is injectable so tests use a temp folder.
export type Project = {
  id: string;
  name: string;
  root: string;
  // Most recent goals first.
  goals: string[];
  used: string;
};
// A suggestion never changes anything: project is an existing entry, or
// undefined when a new project named name is proposed.
export type Suggestion = { project?: Project; name: string; reason: string };
const MAX_GOALS = 5;
export const defaultHome = () => process.env.MOLTLOOP_HOME || homedir();
export class Projects {
  readonly file: string;
  readonly base: string;
  constructor(
    readonly home = defaultHome(),
    private now = () => new Date(),
  ) {
    this.file = join(home, ".moltloop", "projects.json");
    this.base = join(home, "moltloop-projects");
  }
  private read(): Project[] {
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8"));
      return Array.isArray(raw)
        ? raw
            .filter(
              (p): p is Project =>
                !!p && typeof p.id === "string" && typeof p.root === "string",
            )
            .map((p) => ({
              id: p.id,
              name: typeof p.name === "string" ? p.name : basename(p.root),
              root: p.root,
              goals: Array.isArray(p.goals)
                ? p.goals.filter((g: unknown) => typeof g === "string")
                : [],
              used: typeof p.used === "string" ? p.used : "",
            }))
        : [];
    } catch {
      return [];
    }
  }
  private write(list: Project[]) {
    mkdirSync(join(this.home, ".moltloop"), { recursive: true });
    const tmp = this.file + "." + process.pid + ".tmp";
    writeFileSync(tmp, JSON.stringify(list, null, 2) + "\n", { mode: 0o600 });
    renameSync(tmp, this.file);
  }
  // Most recently used first.
  list() {
    return this.read().sort((a, b) => b.used.localeCompare(a.used));
  }
  get(id: string) {
    return this.read().find((p) => p.id === id);
  }
  find(path: string) {
    let root: string;
    try {
      root = realpathSync(path);
    } catch {
      return undefined;
    }
    return this.read().find((p) => p.root === root);
  }
  // Register a folder that exists. The same folder (by realpath) is always
  // one project; registering it again only marks it used.
  register(path: string, name?: string) {
    const root = realpathSync(path);
    const list = this.read();
    const used = this.now().toISOString();
    let project = list.find((p) => p.root === root);
    if (project) project.used = used;
    else {
      project = {
        id: randomUUID(),
        name: name?.trim() || basename(root) || root,
        root,
        goals: [],
        used,
      };
      list.push(project);
    }
    this.write(list);
    return project;
  }
  // Remember a goal for a registered project and mark it used.
  touch(path: string, goal: string) {
    const project = this.find(path);
    if (!project) return undefined;
    const list = this.read();
    const entry = list.find((p) => p.id === project.id)!;
    const text = goal.trim().slice(0, 300);
    if (text)
      entry.goals = [text, ...entry.goals.filter((g) => g !== text)].slice(
        0,
        MAX_GOALS,
      );
    entry.used = this.now().toISOString();
    this.write(list);
    return entry;
  }
  rename(id: string, name: string) {
    const list = this.read();
    const entry = list.find((p) => p.id === id);
    if (!entry) throw Error("없는 프로젝트입니다");
    if (name.trim()) entry.name = name.trim().slice(0, 80);
    this.write(list);
    return entry;
  }
  // Create <base>/<slug> with git init and register it. Called only after
  // the person agreed. An existing folder is never reused or overwritten:
  // the next free name (slug-2, slug-3, ...) is taken instead.
  create(name: string) {
    const slug = slugify(name);
    mkdirSync(this.base, { recursive: true });
    let dir = "";
    for (let n = 1; n < 1000 && !dir; n++) {
      const candidate = join(this.base, n === 1 ? slug : slug + "-" + n);
      try {
        mkdirSync(candidate);
        dir = candidate;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
    }
    if (!dir) throw Error("새 프로젝트 폴더 이름을 정하지 못했습니다");
    try {
      execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
    } catch {
      rmSync(dir, { recursive: true, force: true });
      throw Error("git init에 실패했습니다 · git 설치를 확인하세요");
    }
    return this.register(dir, name.trim() || basename(dir));
  }
}
export function slugify(name: string) {
  return (
    name
      .normalize("NFC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "project"
  );
}
// Automatic matching: Claude reads the goal and the project list and names
// the best existing project, or proposes a name for a new one.
export const matchSchema = {
  type: "object",
  properties: {
    project: { type: "string" },
    name: { type: "string" },
    reason: { type: "string" },
  },
  required: ["project", "name", "reason"],
};
export function matchPrompt(goal: string, projects: Project[]) {
  return [
    "Pick the project folder where a coding goal should be worked on.",
    "Answer in the language the goal is written in.",
    "Fill the fields:",
    '- project: the id of the one existing project that clearly fits the goal, or "" when none fits well. Do not guess: an unrelated project is worse than a new one.',
    "- name: when project is empty, a short name for a new project (two to four words); otherwise that project's name.",
    "- reason: one short sentence telling the person why.",
    "Projects (most recently used first):",
    projects.length
      ? JSON.stringify(
          projects.slice(0, 50).map((p) => ({
            id: p.id,
            name: p.name,
            path: p.root,
            recentGoals: p.goals,
          })),
          null,
          1,
        )
      : "(none yet)",
    "Goal:",
    goal.trim().slice(0, 4000),
  ].join("\n");
}
export function parseMatch(
  output: unknown,
  projects: Project[],
  goal: string,
): Suggestion {
  const out = (output ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const reason = text(out.reason).slice(0, 300);
  const project = projects.find((p) => p.id === text(out.project));
  if (project) return { project, name: project.name, reason };
  const fallback = goal.trim().split(/\s+/).slice(0, 4).join(" ");
  return {
    name: (text(out.name) || fallback || "새 프로젝트").slice(0, 80),
    reason: reason || "맞는 기존 프로젝트가 없습니다",
  };
}
// Runs one structured Claude call; replaced by a fake in tests.
export type Ask = (
  prompt: string,
  schema: object,
  signal: AbortSignal,
) => Promise<unknown>;
export async function suggest(
  goal: string,
  projects: Project[],
  ask: Ask,
  signal: AbortSignal,
): Promise<Suggestion> {
  if (!goal.trim()) throw Error("목표를 입력하세요");
  return parseMatch(
    await ask(matchPrompt(goal, projects), matchSchema, signal),
    projects,
    goal,
  );
}
export function structured(chunks: string[], code: number | null): unknown {
  if (code !== 0)
    throw Error("Claude Code 실행 실패 · 로그인과 사용량을 확인하세요");
  const event = chunks
    .join("")
    .split("\n")
    .filter((s) => s.trim().startsWith("{"))
    .map((s) => {
      try {
        return JSON.parse(s);
      } catch {
        return undefined;
      }
    })
    .findLast((e) => e?.type === "result");
  if (event?.subtype !== "success" || event.is_error)
    throw Error("Claude 응답이 완료되지 않았습니다");
  if (event.structured_output) return event.structured_output;
  try {
    return JSON.parse(event.result);
  } catch {
    throw Error("Claude 응답 형식이 올바르지 않습니다");
  }
}
// claude -p without tools, run outside any project.
export const claudeAsk: Ask = (prompt, schema, signal) =>
  new Promise((resolve, reject) => {
    if (!binary) return reject(Error("Claude Code 설치가 필요합니다"));
    const child = spawn(
      binary,
      [
        "-p",
        "--verbose",
        "--output-format",
        "stream-json",
        "--tools",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--setting-sources",
        "",
        "--json-schema",
        JSON.stringify(schema),
      ],
      { cwd: tmpdir(), signal, timeout: 120000 },
    );
    const chunks: string[] = [];
    child.stdout.setEncoding("utf8").on("data", (s) => chunks.push(s));
    child.stderr.resume();
    child.on("error", (e) =>
      reject(signal.aborted ? Error("프로젝트 찾기를 취소했습니다") : e),
    );
    child.on("close", (code) => {
      if (signal.aborted) return reject(Error("프로젝트 찾기를 취소했습니다"));
      try {
        resolve(structured(chunks, code));
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
// The person's decision, applied only after they confirmed it: a folder they
// picked, an existing project, or a new project to create.
export type Choice =
  | { kind: "folder"; path: string }
  | { kind: "project"; id: string }
  | { kind: "new"; name: string };
export function choice(raw: unknown): Choice {
  const c = (raw ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  if (c.kind === "folder" && text(c.path))
    return { kind: "folder", path: text(c.path) };
  if (c.kind === "project" && text(c.id))
    return { kind: "project", id: text(c.id) };
  if (c.kind === "new" && text(c.name))
    return { kind: "new", name: text(c.name).slice(0, 80) };
  throw Error("프로젝트 선택이 올바르지 않습니다");
}
export function apply(projects: Projects, c: Choice): Project {
  if (c.kind === "new") return projects.create(c.name);
  if (c.kind === "project") {
    const p = projects.get(c.id);
    if (!p) throw Error("없는 프로젝트입니다");
    if (!existsSync(p.root)) throw Error("프로젝트 폴더가 없습니다: " + p.root);
    return projects.register(p.root);
  }
  if (!existsSync(c.path)) throw Error("폴더가 없습니다: " + c.path);
  return projects.register(c.path);
}
