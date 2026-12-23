// A small Markdown reader for Claude's replies: enough of the syntax that
// Claude actually writes (headings, lists, emphasis, code, quotes) to show
// it as structure instead of raw asterisks and backticks. It builds a tree,
// never HTML, so nothing in a reply can inject markup.
export type Inline =
  | { t: "text"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; c: Inline[]; href: string };
export type Item = { blocks: Block[] };
export type Block =
  | { t: "h"; level: number; c: Inline[] }
  | { t: "p"; c: Inline[] }
  | { t: "list"; ordered: boolean; start: number; items: Item[] }
  | { t: "code"; lang: string; v: string }
  | { t: "quote"; blocks: Block[] }
  | { t: "hr" };

const MARKER = /^( *)([-*+]|\d{1,3}[.)])[ \t]+(.*)$/;
const FENCE = /^ *(```|~~~)\s*([\w-]*)\s*$/;

export function parse(text: string): Block[] {
  return blocks(text.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").split("\n"));
}

function blocks(lines: string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: "p", c: inline(para.join("\n")) });
    para = [];
  };
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(FENCE);
    if (fence) {
      flush();
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1]))
        body.push(lines[i++]);
      i++;
      out.push({ t: "code", lang: fence[2], v: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      i++;
      continue;
    }
    const h = line.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      flush();
      out.push({ t: "h", level: h[1].length, c: inline(h[2]) });
      i++;
      continue;
    }
    if (/^ {0,3}([-*_])( *\1){2,}\s*$/.test(line)) {
      flush();
      out.push({ t: "hr" });
      i++;
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      flush();
      const body: string[] = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i]))
        body.push(lines[i++].replace(/^ {0,3}> ?/, ""));
      out.push({ t: "quote", blocks: blocks(body) });
      continue;
    }
    const m = line.match(MARKER);
    if (m) {
      flush();
      i = list(lines, i, out);
      continue;
    }
    para.push(line.trim());
    i++;
  }
  flush();
  return out;
}

// One list from lines[i] on: items of the same kind at the same indent,
// each holding the lines indented under it. Returns the next line index.
function list(lines: string[], i: number, out: Block[]): number {
  const first = lines[i].match(MARKER)!;
  const indent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: Item[] = [];
  while (i < lines.length) {
    const m = lines[i].match(MARKER);
    if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered) break;
    const body = [m[3]];
    const inner = indent + m[2].length + 1;
    i++;
    while (i < lines.length) {
      const next = lines[i];
      if (!next.trim()) {
        // A blank line keeps the item open only if more of it follows.
        const after = lines.slice(i + 1).find((l) => l.trim());
        if (after === undefined || lead(after) <= indent) break;
        body.push("");
        i++;
        continue;
      }
      const n = next.match(MARKER);
      if (n && n[1].length <= indent) break;
      if (!n && lead(next) <= indent && body.at(-1) === "") break;
      body.push(next.slice(Math.min(lead(next), inner)));
      i++;
    }
    items.push({ blocks: blocks(body) });
  }
  out.push({
    t: "list",
    ordered,
    start: ordered ? parseInt(first[2]) : 1,
    items,
  });
  return i;
}

const lead = (line: string) => line.length - line.trimStart().length;

// Emphasis, code spans and links. Unclosed markers stay as text.
export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  const push = (node: Inline) => {
    if (buf) out.push({ t: "text", v: buf });
    buf = "";
    out.push(node);
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const ch = text[i];
    if (ch === "\\" && /[\\`*_[\]()#>-]/.test(text[i + 1] ?? "")) {
      buf += text[i + 1];
      i += 2;
      continue;
    }
    if (ch === "`") {
      const run = rest.match(/^`+/)![0];
      const end = text.indexOf(run, i + run.length);
      if (end > 0) {
        push({ t: "code", v: text.slice(i + run.length, end).trim() });
        i = end + run.length;
        continue;
      }
    }
    if (rest.startsWith("**") || rest.startsWith("__")) {
      const mark = rest.slice(0, 2);
      const end = text.indexOf(mark, i + 2);
      if (end > i + 2) {
        push({ t: "strong", c: inline(text.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if (
      (ch === "*" || ch === "_") &&
      text[i + 1] &&
      text[i + 1] !== " " &&
      text[i + 1] !== ch
    ) {
      // An underscore inside a word (snake_case) is not emphasis.
      const word = ch === "_" && /\w/.test(text[i - 1] ?? "");
      const end = text.indexOf(ch, i + 1);
      if (!word && end > i + 1 && text[end - 1] !== " ") {
        push({ t: "em", c: inline(text.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    if (ch === "[") {
      const m = rest.match(/^\[([^\]]+)\]\(([^)\s]+)\)/);
      if (m) {
        push({ t: "link", c: inline(m[1]), href: m[2] });
        i += m[0].length;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  if (buf) out.push({ t: "text", v: buf });
  return out;
}

// A goal written as numbered steps ("1) … 2) …" inline or one per line),
// read as an intro and the steps, each split into its first sentence and
// the rest. Sentences that forbid or stop something are marked as guards.
export type Sentence = { text: string; guard: boolean };
export type Step = { title: string; rest: Sentence[] };
export type Plan = { intro: Sentence[]; steps: Step[] };

const GUARD =
  /(않는다|않습니다|말 ?것|말고|멈추|멈춘다|중단|금지|하지 ?마|안 ?된다|never|do not|don't)/i;

export function sentences(text: string): Sentence[] {
  return text
    .split(/(?<=[.!?。])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((text) => ({ text, guard: GUARD.test(text) }));
}

export function plan(text: string): Plan | undefined {
  const re = /(^|\s)(\d{1,2})[.)]\s+/g;
  const cuts: { at: number; body: number }[] = [];
  let next = 1;
  for (const m of text.matchAll(re)) {
    if (parseInt(m[2]) !== next) continue;
    cuts.push({ at: m.index! + m[1].length, body: m.index! + m[0].length });
    next++;
  }
  if (cuts.length < 2) {
    const bullets = text
      .split("\n")
      .map((l) => l.match(/^\s*[-*•]\s+(.*)$/)?.[1])
      .filter((l): l is string => !!l);
    if (bullets.length < 2) return undefined;
    const intro = text.slice(0, text.search(/^\s*[-*•]\s+/m));
    return { intro: sentences(intro), steps: bullets.map(step) };
  }
  return {
    intro: sentences(text.slice(0, cuts[0].at)),
    steps: cuts.map((c, k) =>
      step(text.slice(c.body, cuts[k + 1]?.at ?? text.length)),
    ),
  };
}

function step(text: string): Step {
  const [first, ...rest] = sentences(text);
  return { title: first?.text ?? "", rest };
}
