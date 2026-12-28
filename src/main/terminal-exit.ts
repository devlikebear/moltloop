type Terminal = { onExit(listener: () => void): { dispose(): void } };
const waiting = new WeakMap<Terminal, Promise<void>>();
export function waitForExit(term: Terminal, stop: () => void) {
  const pending = waiting.get(term);
  if (pending) return pending;
  let subscription: ReturnType<Terminal["onExit"]> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = new Promise<void>((resolve, reject) => {
    subscription = term.onExit(() => resolve());
    timer = setTimeout(() => reject(Error("세션 종료 확인 필요")), 5000);
    stop();
  }).finally(() => {
    clearTimeout(timer);
    waiting.delete(term);
    subscription?.dispose?.();
  });
  waiting.set(term, result);
  return result;
}
