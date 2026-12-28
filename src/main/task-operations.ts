import type { Epic, EpicTask } from "../epic";

// One queue for allocating worktrees and terminal slots. A pause invalidates
// even the entries which have not reached the head of the queue yet.
export class TaskOperations {
  private chain: Promise<unknown> = Promise.resolve();
  private pending = new Map<
    EpicTask,
    { job: AbortController; done: Promise<void>; started: boolean }
  >();
  get size() {
    return this.pending.size;
  }
  has(task: EpicTask) {
    return this.pending.has(task);
  }
  busy(epic: Epic) {
    return epic.tasks.some((t) => this.has(t));
  }
  run(
    task: EpicTask,
    work: (signal: AbortSignal) => Promise<void>,
    failed: (error: unknown) => void,
    changed: () => void,
  ) {
    const job = new AbortController();
    const done = this.chain
      .then(async () => {
        if (job.signal.aborted) return;
        const operation = this.pending.get(task);
        if (!operation || operation.job !== job) return;
        operation.started = true;
        await work(job.signal);
      })
      .catch((e) => {
        if (!job.signal.aborted) failed(e);
      })
      .finally(() => {
        if (this.pending.get(task)?.job === job) {
          this.pending.delete(task);
          changed();
        }
      });
    this.pending.set(task, { job, done, started: false });
    this.chain = done.catch(() => {});
  }
  cancel(epic: Epic) {
    for (const task of epic.tasks) {
      const operation = this.pending.get(task);
      if (!operation) continue;
      operation.job.abort();
      // No resources to drain for a launch which has not acquired the queue.
      if (!operation.started) this.pending.delete(task);
    }
  }
  async drain(epic: Epic) {
    await Promise.all(epic.tasks.map((t) => this.pending.get(t)?.done));
  }
}
