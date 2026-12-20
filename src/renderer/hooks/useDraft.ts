import { useEffect, useRef } from "react";
import type { Draft } from "../../shared";
// Every keystroke changes the draft, and each save is a synchronous file
// write in the main process: wait for a pause in typing instead.
export const DRAFT_DELAY = 300;
// Saves the draft after a pause. A pending draft is written at once when the
// view goes away (unmount, epoch change, window unload). When main has already
// moved to another scope it drops that late write, so flush before any action
// that can change the scope.
export function useDraft(scope: string, enabled: boolean, data: Draft) {
  const latest = useRef(data);
  const live = useRef({ scope, enabled });
  const sent = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  latest.current = data;
  live.current = { scope, enabled };
  const json = JSON.stringify(data);
  const cancel = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };
  const send = (value: Draft) => {
    cancel();
    if (!live.current.enabled) return;
    const text = JSON.stringify(value);
    if (text === sent.current) return;
    sent.current = text;
    window.loop.draft?.(live.current.scope, value);
  };
  useEffect(() => {
    cancel();
    if (enabled && json !== sent.current)
      timer.current = setTimeout(() => send(latest.current), DRAFT_DELAY);
  }, [json, enabled]);
  useEffect(() => {
    const unload = () => send(latest.current);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("beforeunload", unload);
      send(latest.current);
    };
  }, []);
  return {
    // Write the pending draft now.
    flush: () => send(latest.current),
    // Replace the draft right away (for example after a goal starts): a
    // timer armed before the reset can no longer write the older text.
    reset: (next: Draft) => {
      latest.current = next;
      send(next);
    },
  };
}
