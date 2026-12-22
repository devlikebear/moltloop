import type { Memory } from "../src/main/memory";
// The recorded events as one text, to assert against.
export const log = (memory: Memory) =>
  memory
    .timeline()
    .map((r) => "#" + r.task + " " + r.kind + " · " + r.text)
    .join("\n");
