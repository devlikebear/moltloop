import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Projects,
  apply,
  choice,
  matchPrompt,
  parseMatch,
  slugify,
  structured,
  suggest,
  type Ask,
} from "../src/main/projects";
import { Lanes } from "../src/main/lanes";
let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "molt-projects-")));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));
let tick = 0;
const clock = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++));
test("registry saves projects to projects.json and reads them back", () => {
  const a = join(home, "work", "alpha");
  mkdirSync(a, { recursive: true });
  const projects = new Projects(home, clock);
  const p = projects.register(a);
  expect(p).toMatchObject({ name: "alpha", root: a, goals: [] });
  projects.touch(a, "로그인 추가");
  projects.touch(a, "테스트 정리");
  projects.rename(p.id, "알파");
  const file = join(home, ".moltloop", "projects.json");
  expect(existsSync(file)).toBe(true);
  // A fresh instance reads the same data from disk.
  const again = new Projects(home, clock);
  const saved = again.get(p.id)!;
  expect(saved).toMatchObject({
    id: p.id,
    name: "알파",
    root: a,
    goals: ["테스트 정리", "로그인 추가"],
  });
  expect(Date.parse(saved.used)).toBeGreaterThan(Date.parse(p.used));
  expect(JSON.parse(readFileSync(file, "utf8"))[0].id).toBe(p.id);
  // Most recently used first.
  const b = join(home, "beta");
  mkdirSync(b);
  again.register(b);
  expect(again.list().map((x) => x.name)).toEqual(["beta", "알파"]);
});
test("the same folder by realpath registers once", () => {
  const a = join(home, "alpha");
  mkdirSync(a);
  symlinkSync(a, join(home, "link"));
  const projects = new Projects(home, clock);
  const first = projects.register(a);
  const second = projects.register(join(home, "link"));
  const third = projects.register(join(home, "alpha", "..", "alpha"));
  expect(second.id).toBe(first.id);
  expect(third.id).toBe(first.id);
  expect(projects.list()).toHaveLength(1);
  expect(projects.find(join(home, "link"))?.id).toBe(first.id);
});
test("a new project gets its own git folder under base and never overwrites", () => {
  const projects = new Projects(home, clock);
  const base = join(home, "moltloop-projects");
  mkdirSync(join(base, "todo-app"), { recursive: true });
  writeFileSync(join(base, "todo-app", "keep.txt"), "mine");
  const p = projects.create("Todo App");
  expect(p.root).toBe(join(base, "todo-app-2"));
  expect(existsSync(join(p.root, ".git"))).toBe(true);
  expect(readFileSync(join(base, "todo-app", "keep.txt"), "utf8")).toBe("mine");
  expect(existsSync(join(base, "todo-app", ".git"))).toBe(false);
  const q = projects.create("Todo App");
  expect(q.root).toBe(join(base, "todo-app-3"));
  expect(
    projects
      .list()
      .map((x) => x.root)
      .sort(),
  ).toEqual([p.root, q.root].sort());
  expect(p.name).toBe("Todo App");
  expect(slugify("  메모 앱!! ")).toBe("메모-앱");
  expect(slugify("///")).toBe("project");
});
test("matching only suggests; nothing is created or switched before consent", async () => {
  const projects = new Projects(home, clock);
  const a = join(home, "shop");
  mkdirSync(a);
  const shop = projects.register(a);
  projects.touch(a, "결제 페이지 추가");
  const before = readFileSync(projects.file, "utf8");
  const lanes = new Lanes(
    (root, slot) => ({
      root,
      slot,
      waiting: false,
      running: false,
      sending: false,
    }),
    "/current",
  );
  const ask = vi.fn<Ask>(async (prompt) => {
    expect(prompt).toContain(shop.id);
    expect(prompt).toContain("결제 페이지 추가");
    expect(prompt).toContain("장바구니 버그 수정");
    return { project: shop.id, name: "shop", reason: "같은 쇼핑몰" };
  });
  const hit = await suggest(
    "장바구니 버그 수정",
    projects.list(),
    ask,
    new AbortController().signal,
  );
  expect(ask).toHaveBeenCalledOnce();
  expect(hit.project?.id).toBe(shop.id);
  expect(hit.reason).toBe("같은 쇼핑몰");
  // No match: a new project name is proposed and still nothing happens.
  const miss = await suggest(
    "날씨 위젯 만들기",
    projects.list(),
    async () => ({ project: "", name: "날씨 위젯", reason: "새 주제" }),
    new AbortController().signal,
  );
  expect(miss).toEqual({ name: "날씨 위젯", reason: "새 주제" });
  expect(existsSync(projects.base)).toBe(false);
  expect(readdirSync(home).sort()).toEqual([".moltloop", "shop"]);
  expect(existsSync(join(a, ".git"))).toBe(false);
  expect(readFileSync(projects.file, "utf8")).toBe(before);
  expect(lanes.list.map((l) => l.root)).toEqual(["/current"]);
  expect(lanes.current.root).toBe("/current");
  // Only the confirmed choice creates the folder; the lane then opens there.
  const made = apply(projects, choice({ kind: "new", name: miss.name }));
  expect(existsSync(join(made.root, ".git"))).toBe(true);
  lanes.move(made.root);
  expect(lanes.current.root).toBe(made.root);
});
test("parseMatch proposes a new project for unknown or empty answers", () => {
  const list = [{ id: "p1", name: "a", root: "/a", goals: [], used: "" }];
  expect(
    parseMatch(
      { project: "nope", name: "", reason: "" },
      list,
      "메모 앱 만들기 지금",
    ),
  ).toEqual({
    name: "메모 앱 만들기 지금",
    reason: "맞는 기존 프로젝트가 없습니다",
  });
  expect(parseMatch(undefined, [], "x").name).toBe("x");
  expect(parseMatch({ project: "p1" }, list, "x").project?.id).toBe("p1");
  expect(matchPrompt("goal", [])).toContain("(none yet)");
});
test("choice validates input and apply refuses missing folders", () => {
  expect(() => choice({ kind: "new", name: " " })).toThrow();
  expect(() => choice("x")).toThrow();
  const projects = new Projects(home, clock);
  expect(() =>
    apply(projects, { kind: "folder", path: join(home, "missing") }),
  ).toThrow("폴더가 없습니다");
  expect(() => apply(projects, { kind: "project", id: "nope" })).toThrow();
  const p = apply(projects, { kind: "folder", path: home });
  expect(apply(projects, { kind: "project", id: p.id }).id).toBe(p.id);
});
test("structured reads the last result event", () => {
  const line = (e: object) => JSON.stringify(e) + "\n";
  expect(
    structured(
      [
        line({ type: "system" }),
        line({
          type: "result",
          subtype: "success",
          structured_output: { project: "p" },
        }),
      ],
      0,
    ),
  ).toEqual({ project: "p" });
  expect(() => structured([], 1)).toThrow("실행 실패");
});
