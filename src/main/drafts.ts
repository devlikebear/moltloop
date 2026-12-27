import type { Models } from "../models";
import { providerFor, written, type Draft, type Provider } from "../shared";
import { readJSONSafe, writeJSON } from "./fs";
const EMPTY: Draft = {
  goal: "",
  message: "",
  note: "",
  goalFiles: [],
  promptFiles: [],
};
// A provider the person picked counts as content: it must survive a restart.
const blank = (d: Draft) =>
  !d.picked &&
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
  // Put a goal into the composer, keeping the rest of its draft. last: what
  // the folder's goals used last, unless the person picked a provider.
  write(
    key: string,
    goal: string,
    last?: Provider,
    picked?: Provider,
    models?: Models,
  ) {
    const old = this.all[key];
    this.set(key, {
      ...EMPTY,
      ...old,
      goal,
      ...(picked
        ? {
            provider: picked,
            picked: true,
            ...(models && { models: { ...old?.models, ...models } }),
          }
        : { provider: providerFor(old, last) }),
    });
  }
  // The goal being written moves along to another folder, whose default
  // provider it takes unless one was picked or is already refining it. With
  // nothing written yet, only a picked provider moves.
  move(from: string, to: string, last?: Provider) {
    const draft = this.all[from];
    if (from === to || !draft) return;
    if (!written(draft)) return this.carry(from, to);
    this.all[to] =
      last && !draft.picked && !draft.chat?.length
        ? { ...draft, provider: last }
        : draft;
    delete this.all[from];
    this.save();
  }
  // Only a picked provider goes along, never over a goal written there.
  carry(from: string, to: string) {
    const { provider, picked, models } = this.all[from] ?? {};
    if (from === to || !picked || written(this.all[to])) return;
    this.set(to, {
      ...EMPTY,
      ...this.all[to],
      provider,
      picked,
      ...(models && { models: { ...this.all[to]?.models, ...models } }),
    });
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
