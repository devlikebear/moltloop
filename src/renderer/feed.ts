import type { Output } from "../shared";
// Terminal output on its way to the mounted terminal. Main can print before
// the terminal of a new session or lane is on screen: that output waits here
// instead of going to the terminal being replaced.
let waiting: Output[] = [];
let sink: { epoch: number; write: (text: string) => void } | undefined;
window.loop.listen("output", (chunk) => {
  if (sink?.epoch === chunk.epoch) return sink.write(chunk.text);
  // A newer mount is coming; anything older can no longer be shown.
  waiting = waiting.filter((c) => c.epoch === chunk.epoch);
  waiting.push(chunk);
});
export function attach(epoch: number, write: (text: string) => void) {
  const mine = { epoch, write };
  sink = mine;
  for (const chunk of waiting) if (chunk.epoch === epoch) write(chunk.text);
  waiting = [];
  return () => {
    if (sink === mine) sink = undefined;
  };
}
