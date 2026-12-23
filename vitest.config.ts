import { defineConfig } from "vitest/config";
// Only the project's own tests: agent worktrees (.claude), run state
// (.moltloop), build output and packages carry copies that must not run.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // The git tests take seconds, and longer while a self-update checks a new
    // version beside running sessions.
    testTimeout: 20000,
    exclude: [
      ".claude/**",
      ".moltloop/**",
      "out/**",
      "release/**",
      "node_modules/**",
    ],
  },
});
