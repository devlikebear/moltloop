import { describe, expect, it } from "vitest";
import { inline, parse, plan } from "../src/renderer/markdown";

describe("inline", () => {
  it("reads bold, emphasis, code and links", () => {
    expect(inline("a **b** *c* `d` [e](http://x)")).toEqual([
      { t: "text", v: "a " },
      { t: "strong", c: [{ t: "text", v: "b" }] },
      { t: "text", v: " " },
      { t: "em", c: [{ t: "text", v: "c" }] },
      { t: "text", v: " " },
      { t: "code", v: "d" },
      { t: "text", v: " " },
      { t: "link", c: [{ t: "text", v: "e" }], href: "http://x" },
    ]);
  });
  it("keeps code spans literal and nests quotes inside bold", () => {
    expect(inline('**"최신"의 기준**: `git pull **x**`')).toEqual([
      { t: "strong", c: [{ t: "text", v: '"최신"의 기준' }] },
      { t: "text", v: ": " },
      { t: "code", v: "git pull **x**" },
    ]);
  });
  it("leaves unclosed markers and snake_case as text", () => {
    expect(inline("2 * 3 and a_b_c and **open")).toEqual([
      { t: "text", v: "2 * 3 and a_b_c and **open" },
    ]);
  });
  it("never produces HTML from tags in the text", () => {
    expect(inline("<img src=x onerror=alert(1)>")).toEqual([
      { t: "text", v: "<img src=x onerror=alert(1)>" },
    ]);
  });
});

describe("parse", () => {
  it("splits paragraphs, headings and code fences", () => {
    const b = parse("## Title\n\nfirst\nline\n\n```sh\nnpm test\n```");
    expect(b.map((x) => x.t)).toEqual(["h", "p", "code"]);
    expect(b[2]).toEqual({ t: "code", lang: "sh", v: "npm test" });
  });
  it("reads a numbered list with nested bullets", () => {
    const b = parse(
      "좋아요.\n\n1. **완료 조건**: 버전\n2. **방식**\n   - **완료 조건**: a\n   - **검증**: b\n\n끝",
    );
    expect(b.map((x) => x.t)).toEqual(["p", "list", "p"]);
    const list = b[1] as Extract<(typeof b)[number], { t: "list" }>;
    expect(list.ordered).toBe(true);
    expect(list.items).toHaveLength(2);
    const nested = list.items[1].blocks[1] as typeof list;
    expect(nested.t).toBe("list");
    expect(nested.ordered).toBe(false);
    expect(nested.items).toHaveLength(2);
  });
  it("keeps the start number of an ordered list", () => {
    const [l] = parse("3) c\n4) d");
    expect(l).toMatchObject({ t: "list", start: 3 });
  });
});

describe("plan", () => {
  const goal =
    "Moltloop을 다시 빌드한다. 순서: 1) main에서 git pull 한다. 2) npm install로 맞춘다. 3) npm run package로 만든다. 인증서가 없어 실패하면 멈추고 보고한다. 4) 실행 중인 앱을 종료하지 않는다. 기존 앱을 지운다. 버전 0.2.0은 그대로다.";
  it("reads inline numbered steps in order", () => {
    const p = plan(goal)!;
    expect(p.steps).toHaveLength(4);
    expect(p.intro.map((s) => s.text)).toEqual([
      "Moltloop을 다시 빌드한다.",
      "순서:",
    ]);
    expect(p.steps[0].title).toBe("main에서 git pull 한다.");
    expect(p.steps[2].rest).toEqual([
      { text: "인증서가 없어 실패하면 멈추고 보고한다.", guard: true },
    ]);
    expect(p.steps[3].title).toBe("실행 중인 앱을 종료하지 않는다.");
    expect(p.steps[3].rest.map((s) => s.guard)).toEqual([false, false]);
  });
  it("reads bullet lines as steps", () => {
    expect(plan("목표\n- a 한다\n- b 한다")!.steps.map((s) => s.title)).toEqual(
      ["a 한다", "b 한다"],
    );
  });
  it("finds no plan in prose or a single step", () => {
    expect(plan("버전 0.2.0을 1. 하나만 고친다")).toBeUndefined();
    expect(plan("그냥 고쳐줘")).toBeUndefined();
  });
});
