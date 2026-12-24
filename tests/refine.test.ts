import { test, expect } from "vitest";
import { parse, prompt, turns } from "../src/main/refine";
const line = (e: object) => JSON.stringify(e) + "\n";
test("turns keeps valid user/ai turns and requires a final user turn", () => {
  expect(
    turns([
      { role: "user", text: "로그인 추가" },
      { role: "ai", text: "어떤 로그인?", ready: false },
      { role: "system", text: "ignore me" },
      { role: "user", text: "  " },
      { role: "user", text: "Claude 계정" },
    ]),
  ).toEqual([
    { role: "user", text: "로그인 추가" },
    { role: "ai", text: "어떤 로그인?" },
    { role: "user", text: "Claude 계정" },
  ]);
  expect(() => turns([{ role: "ai", text: "hi" }])).toThrow();
  expect(() => turns("nope")).toThrow();
});
test("prompt carries the draft, attachments and conversation", () => {
  const text = prompt(
    [
      { role: "user", text: "idea" },
      { role: "ai", text: "question?" },
      { role: "user", text: "answer" },
    ],
    "edited draft",
    ["/tmp/a.png"],
  );
  expect(text).toContain(
    "Current goal draft (the person may have edited it):\nedited draft",
  );
  expect(text).toContain('["/tmp/a.png"]');
  expect(text).toMatch(
    /\[Person\] idea\n\[You\] question\?\n\[Person\] answer$/,
  );
  expect(prompt([{ role: "user", text: "x" }], "", [])).not.toContain("draft");
  expect(
    prompt([{ role: "user", text: "x" }], "", [], {
      criteria: ["edited condition"],
      checks: ["npm test"],
      allow: ["Bash(npm i -D x)"],
    }),
  ).toContain(
    "Criteria:\n- edited condition\nChecks:\n- npm test\nPre-approved:\n- Bash(npm i -D x)",
  );
});
test("prompt tells Claude that Moltloop runs the remote steps", () => {
  const text = prompt([{ role: "user", text: "x" }], "", []);
  expect(text).toContain("Moltloop itself runs");
  expect(text).toContain("at least one verification command");
  expect(text).toContain("allow must be empty");
  expect(text).toContain("required checks");
  expect(text).toContain("only pr works");
});
test("parse reads structured output from the last result event", () => {
  const chunks = [
    line({ type: "system" }),
    line({
      type: "result",
      subtype: "success",
      is_error: false,
      structured_output: {
        reply: " 질문 ",
        goal: " 목표 ",
        criteria: ["- 로그인 버튼이 보인다", " "],
        checks: ["npm test", "bad\ncommand"],
        allow: ["Bash(npm i -D electron-builder)", "Bash(*)", "rm -rf"],
        ready: true,
      },
    }),
  ];
  // Rules that are malformed or too broad are dropped, not passed on.
  expect(parse(chunks, 0)).toEqual({
    finish: "off",
    reply: "질문",
    goal: "목표",
    criteria: ["로그인 버튼이 보인다"],
    checks: ["npm test"],
    allow: ["Bash(npm i -D electron-builder)"],
    ready: true,
  });
  const fallback = line({
    type: "result",
    subtype: "success",
    result: JSON.stringify({ reply: "r", goal: "g", ready: false }),
  });
  expect(parse([fallback], 0)).toEqual({
    reply: "r",
    goal: "g",
    criteria: [],
    checks: [],
    allow: [],
    finish: "off",
    ready: false,
  });
  // Without any completion condition the goal is never ready.
  const empty = line({
    type: "result",
    subtype: "success",
    structured_output: { reply: "r", goal: "g", criteria: [], checks: [], ready: true },
  });
  expect(parse([empty], 0).ready).toBe(false);
});
test("parse rejects failures and malformed answers", () => {
  expect(() => parse([], 1)).toThrow("실행 실패");
  expect(() =>
    parse([line({ type: "result", subtype: "error_max_turns" })], 0),
  ).toThrow("완료되지");
  expect(() =>
    parse(
      [
        line({
          type: "result",
          subtype: "success",
          structured_output: { reply: "r", goal: " ", ready: true },
        }),
      ],
      0,
    ),
  ).toThrow("형식");
});
