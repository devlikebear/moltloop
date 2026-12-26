import { providerOf, written, type Draft, type Provider } from "../shared";
import { readJSONSafe, writeJSON } from "./fs";
const EMPTY: Draft = {
  goal: "",
  message: "",
  note: "",
  goalFiles: [],
  promptFiles: [],
};
// Choosing Codex counts as content: it must survive a restart.
const chosen = (d?: Draft) => providerOf(d?.provider) !== "claude";
const blank = (d: Draft) =>
  !chosen(d) &&
  !written(d) &&
  !d.message?.trim() &&
  !d.note?.trim() &&
  !d.promptFiles?.length;
// What the person typed but has not sent, one draft per lane scope, saved
// across restarts.
export class Drafts {
  private all: Record<string, Draft>;
  constructor(private file: string) {
    this.all = readJSONSafe<Record<string, Draft>>(file, {});
    for (const [key, draft] of Object.entries(this.all))
      if (!draft || blank(draft)) delete this.all[key];
  }
  get(key: string): Draft | undefined {
    return this.all[key];
  }
  set(key: string, draft: Draft) {
    // A blank draft is stored too: it holds the chosen wrap-up policy. The
    // save time is the draft's last activity on the home dashboard.
    this.all[key] = { ...draft, saved: new Date().toISOString() };
    this.save();
  }
  entries() {
    return Object.entries(this.all);
  }
  // A draft the person confirmed deleting from the home dashboard.
  delete(key: string) {
    if (!(key in this.all)) throw Error("없는 초안입니다");
    delete this.all[key];
    this.save();
  }
  // Put a goal into the composer, keeping the rest of its draft.
  write(key: string, goal: string, provider?: Provider) {
    this.set(key, {
      ...EMPTY,
      ...this.all[key],
      goal,
      ...(provider && { provider }),
    });
  }
  // The goal being written moves along to another folder. With nothing
  // written yet, only the chosen provider does.
  move(from: string, to: string) {
    const draft = this.all[from];
    if (from === to || !draft) return;
    if (!written(draft)) return this.carry(from, to);
    this.all[to] = draft;
    delete this.all[from];
    this.save();
  }
  // Only the chosen provider goes along, never over a goal written there.
  carry(from: string, to: string) {
    const provider = this.all[from]?.provider;
    if (from === to || !provider || written(this.all[to])) return;
    this.set(to, { ...EMPTY, ...this.all[to], provider });
  }
  // The goal started under a new scope: its composer text is done with, but
  // an unsent instruction or note stays with the lane.
  started(from: string, to: string) {
    const old = this.all[from];
    if (from === to || !old) return;
    const { message, note, promptFiles } = old;
    const rest = { ...EMPTY, message, note, promptFiles };
    delete this.all[from];
    if (!blank(rest)) this.all[to] = rest;
    this.save();
  }
  private save() {
    writeJSON(this.file, this.all);
  }
}
