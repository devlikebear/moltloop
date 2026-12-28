// IPC writes execute in order, but replies can arrive after another edit.
export class DraftWriter<T> {
  private version = 0;
  private pending?: string;
  private dropped = false;
  private saved?: string;
  constructor(initial?: T) {
    this.saved = JSON.stringify(initial);
  }
  drop() {
    this.dropped = true;
    this.version++;
  }
  async save(
    value: T,
    write: (value: T) => Promise<void>,
    report: (e: unknown) => void,
  ) {
    const key = JSON.stringify(value);
    if (this.dropped || key === (this.pending ?? this.saved)) return;
    const version = ++this.version;
    this.pending = key;
    try {
      await write(value);
      if (this.version === version) this.saved = key;
    } catch (e) {
      if (this.version === version) {
        this.saved = undefined;
        report(e);
      }
    } finally {
      if (this.version === version) this.pending = undefined;
    }
  }
}
