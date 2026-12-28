import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { FolderTrust } from "../epic";
import { writeJSON } from "./fs";

export const claudeConfig = () =>
  join(process.env.CLAUDE_CONFIG_DIR || homedir(), ".claude.json");
const changed = (root: string) =>
  Error("승인한 참여 폴더가 바뀌었습니다: " + root);
function identity(root: string) {
  const s = statSync(root, { bigint: true });
  if (!s.isDirectory() || realpathSync(root) !== root) throw changed(root);
  return s.dev + ":" + s.ino + ":" + s.birthtimeNs;
}
export function checkFolder(root: string, plan: FolderTrust[]) {
  const f = plan.find((f) => f.root === root);
  if (!f || f.identity !== identity(root)) throw changed(root);
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function config(file: string) {
  const invalid = Error(
    "Claude Code 설정을 안전하게 읽을 수 없습니다. 설정을 확인하거나 폴더 신뢰를 직접 진행하세요.",
  );
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.())
    throw invalid;
  const raw = readFileSync(file, "utf8");
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw invalid;
  }
  if (!object(data) || !object(data.projects)) throw invalid;
  const projects = data.projects;
  return { raw, data, projects };
}
export function reviewTrust(
  roots: string[],
  file: string | undefined,
): FolderTrust[] {
  let projects: Record<string, unknown> | undefined;
  if (file)
    try {
      projects = config(file).projects;
    } catch {
      /* Manual confirmation remains available. */
    }
  return roots.map((root) => {
    const entry = projects?.[root];
    return {
      root,
      identity: identity(root),
      trusted: object(entry) && entry.hasTrustDialogAccepted === true,
    };
  });
}
// A single locked read-modify-write for Claude Code. Never infer trust from
// a parent or widen a selected subdirectory to the enclosing git repository.
export function grantTrust(plan: FolderTrust[], file: string | undefined) {
  for (const { root } of plan) {
    checkFolder(root, plan);
    if (root === "/" || root === homedir() || /[\x00-\x1f]/.test(root))
      throw Error("개별 프로젝트 폴더를 선택하세요: " + root);
    if (!file) continue;
    for (let p = root; p !== dirname(p); p = dirname(p)) {
      const git = join(p, ".git");
      if (!existsSync(git)) continue;
      if (p !== root || !lstatSync(git).isDirectory())
        throw Error(
          "Claude Code 일괄 신뢰에는 기본 저장소의 최상위 폴더를 선택하세요: " +
            root,
        );
      break;
    }
  }
  if (!file) return;
  const lock = file + ".lock";
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch {
    throw Error(
      "Claude Code 설정을 잠글 수 없습니다. 잠시 후 다시 시도하세요.",
    );
  }
  try {
    const { raw, data, projects } = config(file);
    let dirty = false;
    for (const f of plan) {
      const entry = projects[f.root] ?? {};
      if (!object(entry))
        throw Error("Claude Code 프로젝트 설정을 확인하세요: " + f.root);
      if (entry.hasTrustDialogAccepted === true) continue;
      if (f.trusted)
        throw Error("폴더 신뢰가 해제되었습니다. 다시 검토하세요.");
      projects[f.root] = { ...entry, hasTrustDialogAccepted: true };
      dirty = true;
    }
    if (!dirty) return;
    if (config(file).raw !== raw)
      throw Error("Claude Code 설정이 변경되었습니다. 다시 검토하세요.");
    writeJSON(file, data, true);
    if (
      !reviewTrust(
        plan.map((f) => f.root),
        file,
      ).every((f) => f.trusted)
    )
      throw Error("Claude Code 폴더 신뢰 저장을 확인할 수 없습니다.");
  } finally {
    rmdirSync(lock);
  }
}
