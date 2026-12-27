import { expect, test } from "vitest";
import { epicTerms, type EpicDraft } from "../src/epic";
import { choices } from "../src/models";
import {
  decisionPrompt,
  decisionSchema,
  epicRefined,
  refinePrompt,
  termsOf,
} from "../src/main/epic-ask";
import { start } from "../src/main/epic-plan";
import { strict } from "../src/main/codex";
const draft = (change: Partial<EpicDraft> = {}): EpicDraft => ({
  goal: "서비스",
  folders: [
    { root: "/api", role: "백엔드", checks: "npm test\n\nnpm run lint" },
    { root: "/web", role: "프론트", checks: "" },
  ],
  criteria: "동작한다",
  allow: "",
  parallel: 3,
  finish: "local",
  provider: "claude",
  tuning: { model: "", effort: "" },
  chat: [],
  answer: "",
  ...change,
});
test("a draft becomes the scope to approve", () => {
  expect(termsOf(draft())).toMatchObject({
    criteria: ["동작한다"],
    checks: [
      { root: "/api", command: "npm test" },
      { root: "/api", command: "npm run lint" },
    ],
  });
  expect(() => termsOf(draft({ criteria: "" }))).toThrow(/완료 조건/);
});
test("the orchestrator is told the scope, the tasks and the choices", () => {
  const epic = start("e", epicTerms(termsOf(draft())), "now");
  epic.events.push("[Person] hurry");
  const text = decisionPrompt(epic, choices({ claude: true, codex: false }));
  for (const part of [
    /folder: "\/api"\n  role: 백엔드/,
    /npm run lint/,
    /hurry/,
    /sonnet \(low/,
  ])
    expect(text).toMatch(part);
  // A CLI that is not installed is not offered.
  expect(text).not.toMatch(/^- codex/m);
  expect(JSON.stringify(strict(decisionSchema))).toMatch(
    /"additionalProperties":false/,
  );
});
test("refinement proposes folders only from the person's projects", () => {
  const text = refinePrompt(
    [{ role: "user", text: "로그인" }],
    draft({ folders: [] }),
    [{ id: "1", name: "api", root: "/api", goals: ["g"], used: "" }],
  );
  expect(text).toMatch(/api · \/api · g/);
  const out = epicRefined(
    {
      reply: "좋습니다",
      goal: "g",
      folders: [
        { root: "/api", role: "백엔드", checks: ["npm test", "git push"] },
        { root: "/etc", role: "x", checks: [] },
        { root: "/api", role: "again", checks: [] },
      ],
      criteria: ["c"],
      allow: ["Bash(npm i zod)", "Bash", "Bash(git push:*)"],
      parallel: 99,
      finish: "merge",
      ready: true,
    },
    ["/api"],
  );
  expect(out).toEqual({
    reply: "좋습니다",
    goal: "g",
    folders: [{ root: "/api", role: "백엔드", checks: "npm test" }],
    criteria: ["c"],
    allow: ["Bash(npm i zod)"],
    parallel: 3,
    finish: "off",
    ready: true,
  });
  expect(
    epicRefined({ reply: "r", goal: "g", ready: true }, ["/api"]).ready,
  ).toBe(false);
  expect(() => epicRefined({ reply: "r" }, [])).toThrow(/형식/);
});
