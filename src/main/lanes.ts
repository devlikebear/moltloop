import { MAX_SLOT, rememberSlot } from "./slots";
import { canSwitch } from "../shared";
// Parallel sessions: one lane per goal, each with its own Claude Code PTY.
// Lanes keep running in the background while another lane is selected.
// Several lanes may share a folder; slot tells them apart (0 for the first),
// so each keeps its own memory and draft.
type Base = {
  root: string;
  slot: number;
  pty?: unknown;
  session?: { preparing: boolean };
  waiting: boolean;
  running: boolean;
  sending: boolean;
};
const engaged = (lane: Base) =>
  !!lane.pty || lane.running || !!lane.session?.preparing;
export class Lanes<T extends Base> {
  list: (T & { id: number })[] = [];
  current: T & { id: number };
  private seq = 0;
  constructor(
    private make: (root: string, slot: number) => T,
    root: string,
    prior?: {
      current: number;
      list: Array<{ id: number; root: string; slot?: number }>;
    },
  ) {
    if (prior) {
      // Managers before slots kept one lane per folder: the free slot is 0.
      for (const { root, id, slot } of prior.list) {
        if (slot !== undefined) rememberSlot(root, slot);
        this.list.push(
          Object.assign(make(root, slot ?? this.free(root)), { id }),
        );
      }
      this.seq = Math.max(...this.list.map((l) => l.id));
      this.current = this.select(prior.current);
    } else this.current = this.add(root);
  }
  // The lowest slot no lane in the folder uses.
  private free(root: string, except?: Base) {
    const used = new Set(
      this.list
        .filter((l) => l.root === root && l !== except)
        .map((l) => l.slot),
    );
    let slot = 0;
    while (used.has(slot)) slot++;
    if (slot >= MAX_SLOT)
      throw Error(
        "이 폴더의 작업 창이 가득 찼습니다. 사용하지 않는 창을 닫으세요",
      );
    return slot;
  }
  private add(root: string) {
    const lane = Object.assign(this.make(root, this.free(root)), {
      id: ++this.seq,
    });
    this.list.push(lane);
    return lane;
  }
  find(root: string) {
    return this.list.find((l) => l.root === root);
  }
  // A new lane in the folder, selected, even if another lane already uses it.
  spawn(root: string) {
    this.current = this.add(root);
    return this.current;
  }
  // The lane of a folder and slot, made beside the others when it is not open.
  // What is shown does not change.
  background(root: string, slot: number) {
    const open = this.list.find((l) => l.root === root && l.slot === slot);
    if (open) return open;
    const lane = Object.assign(this.make(root, slot), { id: ++this.seq });
    this.list.push(lane);
    return lane;
  }
  // Show the lane of a folder and slot, as the home dashboard opens an item.
  // Lanes are not restored after a restart, so the lane may need making: it
  // replaces the selected lane when that one is idle (its history and draft
  // stay on disk), and opens beside it while it runs.
  open(root: string, slot: number) {
    const found = this.list.find((l) => l.root === root && l.slot === slot);
    if (found) return (this.current = found);
    const lane = Object.assign(this.make(root, slot), { id: ++this.seq });
    if (engaged(this.current)) this.list.push(lane);
    else this.list[this.list.indexOf(this.current)] = lane;
    return (this.current = lane);
  }
  select(id: number) {
    const lane = this.list.find((l) => l.id === id);
    if (!lane) throw Error("없는 작업 창입니다");
    this.current = lane;
    return lane;
  }
  close(id: number) {
    const lane = this.list.find((l) => l.id === id);
    if (!lane) throw Error("없는 작업 창입니다");
    if (engaged(lane)) throw Error("실행 중인 작업은 먼저 종료하세요");
    if (this.list.length === 1)
      throw Error("마지막 작업 창은 닫을 수 없습니다");
    this.list = this.list.filter((l) => l !== lane);
    if (this.current === lane) this.current = this.list.at(-1)!;
  }
  // Replace the selected idle lane with a lane for another folder.
  move(root: string) {
    if (engaged(this.current))
      throw Error("실행 중에는 폴더를 바꿀 수 없습니다");
    if (this.current.root === root) return this.current;
    const index = this.list.indexOf(this.current);
    const lane = Object.assign(this.make(root, this.free(root, this.current)), {
      id: ++this.seq,
    });
    this.list[index] = lane;
    this.current = lane;
    return lane;
  }
  busy() {
    return this.list.filter(engaged);
  }
  safe() {
    return this.list.every((l) => !l.session?.preparing && canSwitch(l));
  }
}
