import { expect, test, vi } from "vitest";
import { waitForExit } from "../src/main/terminal-exit";
test.each(["exit", "timeout", "throw"])(
  "terminal %s clears its subscription and timer",
  async (mode) => {
    vi.useFakeTimers();
    try {
      let exit = () => {};
      const dispose = vi.fn();
      const term = {
        onExit(fn: () => void) {
          exit = fn;
          return { dispose };
        },
      };
      const kill = vi.fn(() => {
        if (mode === "throw") throw Error("kill");
        if (mode === "exit") exit();
      });
      const ending = waitForExit(term, kill);
      if (mode === "timeout") {
        expect(waitForExit(term, kill)).toBe(ending);
        vi.advanceTimersByTime(5000);
      }
      if (mode === "exit") await ending;
      else await expect(ending).rejects.toThrow();
      exit();
      expect(dispose).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      expect(kill).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  },
);
