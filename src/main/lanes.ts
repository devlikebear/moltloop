import { canSwitch } from "../shared";
// Parallel sessions: one lane per folder, each with its own Claude Code PTY.
// Lanes keep running in the background while another lane is selected.
type Base = {
  root: string;
  pty?: unknown;
  waiting: boolean;
  running: boolean;
  sending: boolean;
};
export class Lanes<T extends Base> {
  list: (T & { id: number })[] = [];
  current: T & { id: number };
  private seq = 0;
  constructor(
    private make: (root: string) => T,
    root: string,
    prior?: { current: number; list: Array<{ id: number; root: string }> },
  ) {
    if (prior) {
      this.list = prior.list.map(({ root, id }) =>
        Object.assign(make(root), { id }),
      );
      this.seq = Math.max(...this.list.map((l) => l.id));
      this.current = this.select(prior.current);
    } else this.current = this.add(root);
  }
  private add(root: string) {
    const lane = Object.assign(this.make(root), { id: ++this.seq });
    this.list.push(lane);
    return lane;
  }
  find(root: string) {
    return this.list.find((l) => l.root === root);
  }
  open(root: string) {
    this.current = this.find(root) ?? this.add(root);
    return this.current;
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
    if (lane.pty) throw Error("실행 중인 작업은 먼저 종료하세요");
    if (this.list.length === 1)
      throw Error("마지막 작업 창은 닫을 수 없습니다");
    this.list = this.list.filter((l) => l !== lane);
    if (this.current === lane) this.current = this.list.at(-1)!;
  }
  // Replace the selected idle lane with a lane for another folder.
  move(root: string) {
    if (this.current.pty) throw Error("실행 중에는 폴더를 바꿀 수 없습니다");
    if (this.current.root === root) return this.current;
    if (this.find(root)) throw Error("이미 다른 작업 창에서 연 폴더입니다");
    const index = this.list.indexOf(this.current);
    const lane = Object.assign(this.make(root), { id: ++this.seq });
    this.list[index] = lane;
    this.current = lane;
    return lane;
  }
  busy() {
    return this.list.filter((l) => l.pty);
  }
  safe() {
    return this.list.every((l) => canSwitch(l));
  }
}
