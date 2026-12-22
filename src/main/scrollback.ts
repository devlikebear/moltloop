// Recent terminal output of one lane, replayed when its terminal is mounted
// again. Chunks are kept as they arrive and joined only when read: a busy
// session prints thousands of small chunks, and copying the whole buffer for
// each of them would cost more than the output itself.
export class Scrollback {
  private chunks: string[] = [];
  private size = 0;
  constructor(
    text = "",
    private limit = 200_000,
  ) {
    this.push(text);
  }
  push(chunk: string) {
    if (!chunk) return;
    this.chunks.push(chunk);
    this.size += chunk.length;
    // Trim in bulk, so the cost is spread over many chunks.
    if (this.size > this.limit * 2) this.trim();
  }
  clear() {
    this.chunks = [];
    this.size = 0;
  }
  text() {
    if (this.size > this.limit) this.trim();
    else if (this.chunks.length > 1) this.chunks = [this.chunks.join("")];
    return this.chunks[0] ?? "";
  }
  // Keep the newest output, starting at a line: a cut inside an escape
  // sequence would print its tail as text.
  private trim() {
    let text = this.chunks.join("").slice(-this.limit);
    const line = text.indexOf("\n");
    if (line >= 0 && line < text.length - 1) text = text.slice(line + 1);
    this.chunks = [text];
    this.size = text.length;
  }
}
// Sends output to the window in batches. The first chunk after a pause goes
// at once, so typing echoes without delay; what follows within the interval
// is joined into one message.
export class Outbox {
  private waiting = "";
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private deliver: (text: string) => void,
    private interval = 8,
  ) {}
  push(text: string) {
    if (this.timer) {
      this.waiting += text;
      return;
    }
    this.deliver(text);
    this.arm();
  }
  // Forget what was not sent, when a replay is about to include it.
  clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.waiting = "";
  }
  private arm() {
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.waiting) return;
      const text = this.waiting;
      this.waiting = "";
      this.deliver(text);
      this.arm();
    }, this.interval);
  }
}
