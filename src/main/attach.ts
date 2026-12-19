import { createHash } from "node:crypto";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { ATTACH_MARKER } from "../shared";
const MAX = 20;
const IMAGE = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
} as const;
// Accept only absolute paths to existing regular files, without control
// characters (they would break the single-line terminal prompt), deduplicated.
export function files(paths: unknown): string[] {
  if (!Array.isArray(paths)) return [];
  const list = [...new Set(paths)].filter(
    (p): p is string =>
      typeof p === "string" && isAbsolute(p) && !/[\x00-\x1f\x7f]/.test(p),
  );
  if (list.length > MAX) throw Error(`첨부는 최대 ${MAX}개까지 가능합니다`);
  for (const p of list)
    if (!statSync(p, { throwIfNoEntry: false })?.isFile())
      throw Error("첨부 파일을 찾을 수 없습니다: " + p);
  return list;
}
// One line, so it works both as a stored goal and as a typed terminal prompt.
export function compose(text: string, paths: string[]) {
  const body = text.trim();
  if (!paths.length) return body;
  return (
    (body || "Review the attached files.") +
    ATTACH_MARKER +
    JSON.stringify(paths) +
    ")"
  );
}
// Pasted clipboard images have no file path; store them by content hash.
export function saveImage(dir: string, bytes: Uint8Array, type: string) {
  const ext = IMAGE[type as keyof typeof IMAGE];
  if (!ext) throw Error("지원하지 않는 이미지 형식입니다");
  if (bytes.byteLength > 20 * 1024 * 1024) throw Error("이미지가 너무 큽니다");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const path = join(dir, `paste-${name}.${ext}`);
  writeFileSync(path, bytes, { mode: 0o600 });
  return path;
}
