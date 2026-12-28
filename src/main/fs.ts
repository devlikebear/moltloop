import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
// Atomic file writes: write a uniquely named sibling, then rename it over the
// target, so a reader never sees a half-written file and two writers never
// share a temporary file.
export type WriteOptions = {
  // File mode of the written file. Defaults to 0o600 (owner only).
  mode?: number;
  // Create missing parent folders first.
  mkdir?: boolean;
};
export function writeAtomic(
  file: string,
  content: string | Uint8Array,
  options: WriteOptions = {},
) {
  if (options.mkdir) mkdirSync(dirname(file), { recursive: true });
  const tmp = file + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, content, { flag: "wx", mode: options.mode ?? 0o600 });
  try {
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}
export function writeJSON(
  file: string,
  value: unknown,
  pretty = false,
  options?: WriteOptions,
) {
  writeAtomic(
    file,
    pretty ? JSON.stringify(value, null, 2) + "\n" : JSON.stringify(value),
    options,
  );
}
// A missing, unreadable or corrupt file gives fallback instead of throwing.
export function readJSONSafe<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}
// JSON Lines: one value per line. Blank and corrupt lines are skipped so one
// bad line never loses the rest.
export function parseJSONL<T>(text: string, onBad?: () => void): T[] {
  const rows: T[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line) as T);
    } catch {
      onBad?.();
    }
  }
  return rows;
}
