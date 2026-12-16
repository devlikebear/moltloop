import { readFileSync } from "node:fs";
import { join } from "node:path";
// The TypeScript lib files a policy is type-checked against: the root lib and
// every lib it references, by file name. Read from TypeScript's lib folder at
// build time and carried in the bundle, because a packaged app has no .d.ts
// files on disk.
export function libraries(dir: string, root = "lib.es2022.d.ts") {
  const libs: Record<string, string> = {};
  const queue = [root];
  while (queue.length) {
    const name = queue.pop()!;
    if (name in libs) continue;
    const text = readFileSync(join(dir, name), "utf8");
    libs[name] = text;
    for (const [, lib] of text.matchAll(/<reference lib="([^"]+)"/g))
      queue.push("lib." + lib.toLowerCase() + ".d.ts");
  }
  return libs;
}
