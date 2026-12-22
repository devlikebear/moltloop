import type { Mood } from "../shared";
// Which lanes just started to need the person. Sessions run unattended, so
// the moment one stops for an answer, or finishes, is worth telling.
export type Seen = {
  id: number;
  mood: Mood;
  // Moltloop is about to act on its own (a suggested prompt, a retry): the
  // outcome is not settled yet.
  pending: boolean;
};
const TELL = new Set<Mood>(["attention", "done", "input"]);
export class Notices {
  private moods = new Map<number, Mood>();
  // Lanes that changed from working to a state worth telling.
  update(lanes: Seen[]): { id: number; mood: Mood }[] {
    const news: { id: number; mood: Mood }[] = [];
    for (const { id, mood, pending } of lanes) {
      if (pending) continue;
      const before = this.moods.get(id);
      this.moods.set(id, mood);
      if (before === "working" && TELL.has(mood)) news.push({ id, mood });
    }
    const alive = new Set(lanes.map((l) => l.id));
    for (const id of this.moods.keys())
      if (!alive.has(id)) this.moods.delete(id);
    return news;
  }
}
