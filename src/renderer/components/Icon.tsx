import type { Mood } from "../../shared";
import { MOODS } from "../ui";
// Line icons on a 16px grid, drawn in the text color.
const PATHS = {
  plus: "M8 3v10M3 8h10",
  close: "M4 4l8 8M12 4l-8 8",
  down: "M4 6l4 4 4-4",
  folder: "M2 4.5h4l1.5 2H14v6.5H2z",
  clip: "M11.5 7.5l-4 4a2.1 2.1 0 01-3-3L9 4a1.4 1.4 0 012 2l-4.3 4.3",
  file: "M4 2h5l3 3v9H4zM9 2v3h3",
  image: "M2.5 3h11v10h-11zM2.5 11l3-3 2.5 2.5L10.5 8l3 3M6 6h.01",
  spark: "M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5z",
  play: "M5 3l8 5-8 5z",
  stop: "M4.5 4.5h7v7h-7z",
  sidebar: "M2 3h12v10H2zM6 3v10",
  memory: "M3 2.5h8.5a1 1 0 011 1v10H4a1 1 0 01-1-1zM3 11h9.5M6 5.5h3.5",
  lab: "M6 2h4M6.5 2v4.5L3 13h10L9.5 6.5V2M5 10h6",
  check: "M3 8.5l3.2 3L13 4.5",
  alert: "M8 2l6.5 11.5h-13zM8 6.5v3M8 11.5h.01",
  copy: "M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3",
  list: "M6 4h7.5M6 8h7.5M6 12h7.5M2.5 4h.01M2.5 8h.01M2.5 12h.01",
  home: "M2.5 7.5L8 3l5.5 4.5M4 6.5V13h3V9.5h2V13h3V6.5",
};
export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
// Two shed rings that still hold each other: the loop that molts.
export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 30 16" aria-hidden="true">
      <path d="M15 8c-2.6-3.7-4.7-5.5-7.5-5.5a5.5 5.5 0 000 11c2.8 0 4.9-1.8 7.5-5.5z" />
      <path
        d="M15 8c2.6 3.7 4.7 5.5 7.5 5.5a5.5 5.5 0 000-11c-2.8 0-4.9 1.8-7.5 5.5z"
        strokeDasharray="4 2.4"
      />
    </svg>
  );
}
// A lane's state as a shape as well as a color.
export function MoodMark({ mood }: { mood: Mood }) {
  return (
    <span className="mood" data-mood={mood} role="img" aria-label={MOODS[mood]}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {mood === "attention" ? (
          <>
            <circle className="fill" cx="8" cy="8" r="7" />
            <path className="cut" d="M8 4.5v4M8 11.3h.01" />
          </>
        ) : mood === "done" ? (
          <>
            <circle className="fill" cx="8" cy="8" r="7" />
            <path className="cut" d="M5 8.3l2 2 4-4.3" />
          </>
        ) : mood === "paused" ? (
          <path d="M6 5v6M10 5v6" />
        ) : (
          <>
            <circle cx="8" cy="8" r="5.5" />
            {mood === "input" && (
              <circle className="fill" cx="8" cy="8" r="2" />
            )}
          </>
        )}
      </svg>
    </span>
  );
}
