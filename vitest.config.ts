import { defineConfig } from "vitest/config";
// Only the project's own tests: agent worktrees (.claude), run state
// (.moltloop), build output and packages carry copies that must not run.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: [
      ".claude/**",
      ".moltloop/**",
      "out/**",
      "release/**",
      "node_modules/**",
    ],
  },
});
