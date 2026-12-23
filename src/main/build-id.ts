import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
export const inputs = [
  "src",
  "tests",
  "scripts",
  "electron.vite.config.ts",
  "vitest.config.ts",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
];
// The app's own version number does not change what it does: a release that
// only bumps it is the same build, and needs no reinstall.
function content(file: string, path: string) {
  const data = readFileSync(path);
  if (file !== "package.json" && file !== "package-lock.json") return data;
  try {
    const json = JSON.parse(data.toString());
    delete json.version;
    delete json.packages?.[""]?.version;
    return JSON.stringify(json);
  } catch {
    return data;
  }
}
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
        .update(content(file, path))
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
