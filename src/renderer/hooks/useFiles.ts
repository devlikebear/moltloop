import { useState, type DragEvent, type ClipboardEvent } from "react";
import { reason } from "../ui";
const { pick, paste, pathOf } = window.loop;
// Multiple attachments for one input: native picker, drag and drop, and
// clipboard paste (pasted images are saved by the main process).
export function useFiles(
  initial: string[],
  report: (s: string) => void,
  enabled: boolean,
) {
  const [list, set] = useState<string[]>(initial);
  const run = async (job: () => Promise<void>) => {
    try {
      if (!enabled) throw Error("첨부 연결을 확인하세요");
      await job();
    } catch (e) {
      report(reason(e));
    }
  };
  const [over, hover] = useState(false);
  const add = (paths: string[]) =>
    set((old) => [...new Set([...old, ...paths.filter(Boolean)])]);
  const take = async (items: File[]) =>
    add(
      await Promise.all(
        items.map(
          (f) => pathOf(f) || (f.type.startsWith("image/") ? paste(f) : ""),
        ),
      ),
    );
  return {
    list,
    clear: () => set([]),
    remove: (p: string) => set((old) => old.filter((x) => x !== p)),
    browse: () => run(async () => add(await pick())),
    zone: {
      "data-over": over || undefined,
      onDragOver: (e: DragEvent) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          hover(true);
        }
      },
      onDragLeave: (e: DragEvent) => {
        // Moving over a child of the zone also leaves the element under it.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          hover(false);
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        hover(false);
        run(() => take(Array.from(e.dataTransfer.files)));
      },
    },
    onPaste: (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData.files);
      if (items.length) {
        e.preventDefault();
        run(() => take(items));
      }
    },
  };
}
export type Files = ReturnType<typeof useFiles>;
