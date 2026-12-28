import { useEffect, useRef } from "react";
import type { Draft } from "../../shared";
export const DRAFT_DELAY = 300;

// Both composers flush on navigation and window close. The ordinary draft
// still uses its one-way IPC so a lane switch cannot overtake its save.
export function useDraftFlush(key: string, save: () => void) {
  const latest = useRef(save);
  latest.current = save;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = () => {
    clearTimeout(timer.current);
    latest.current();
  };
  useEffect(() => {
    timer.current = setTimeout(flush, DRAFT_DELAY);
    return () => clearTimeout(timer.current);
  }, [key]);
  useEffect(() => {
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, []);
  return flush;
}
export function useDraft(scope: string, enabled: boolean, data: Draft) {
  const sent = useRef("");
  const key = JSON.stringify([scope, enabled, data]);
  return useDraftFlush(key, () => {
    if (!enabled || key === sent.current) return;
    window.loop.draft?.(scope, data);
    sent.current = key;
  });
}
