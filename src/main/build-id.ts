import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
export const inputs = [
  "src",
  "tests",
  "fixtures",
  "scripts",
  "electron.vite.config.ts",
  "vitest.config.ts",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
];
export function manifest(root: string) {
  const hashes: Record<string, string> = {};
  function add(file: string) {
    const path = join(root, file);
    if (!existsSync(path)) return;
    const stat = lstatSync(path);
    if (stat.isDirectory())
      for (const child of readdirSync(path).sort()) add(join(file, child));
    else if (stat.isFile())
      hashes[file] = createHash("sha256")
        .update(readFileSync(path))
        .digest("hex");
    else throw Error("지원하지 않는 경로 " + file);
  }
  for (const file of inputs) add(file);
  return hashes;
}
export function fingerprint(root: string) {
  return createHash("sha256")
    .update(JSON.stringify(manifest(root)))
    .digest("hex")
    .slice(0, 16);
}
