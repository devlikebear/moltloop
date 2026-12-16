import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { createRequire } from "node:module";
import { fingerprint, manifest } from "./src/main/build-id";
import { libraries } from "./src/main/tslib";
const define = { __BUILD_ID__: JSON.stringify(fingerprint(process.cwd())) };
export default defineConfig({
  main: {
    define: {
      ...define,
      __SOURCE_HASHES__: JSON.stringify(manifest(process.cwd())),
      // A packaged app has no source folder: it carries the hook script and
      // the default retry policy inside its bundle.
      __HOOK_SOURCE__: JSON.stringify(readFileSync("scripts/hook.mts", "utf8")),
      __POLICY_SOURCE__: JSON.stringify(
        readFileSync("src/policy/retry.ts", "utf8"),
      ),
      // ...and the TypeScript libs the policy is checked against: the
      // packager leaves every .d.ts out of node_modules.
      __TS_LIBS__: JSON.stringify(
        libraries(
          dirname(createRequire(import.meta.url).resolve("typescript")),
        ),
      ),
    },
    build: {
      rollupOptions: {
        input: {
          index: "src/main/bootstrap.ts",
          manager: "src/main/index.ts",
          desktop: "src/main/desktop.ts",
        },
      },
    },
    plugins: [externalizeDepsPlugin()],
  },
  preload: {
    define,
    build: {
      rollupOptions: { output: { format: "cjs", entryFileNames: "index.cjs" } },
    },
    plugins: [externalizeDepsPlugin()],
  },
  renderer: { define, plugins: [react()] },
});
