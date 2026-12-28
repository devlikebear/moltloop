import { test, expect, afterEach } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  rmSync,
  renameSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { reviewTrust, grantTrust, checkFolder } from "../src/main/epic-trust";
import { agentOf } from "../src/main/provider";
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "molt-trust-")));
let dir: string;
function fixture() {
  dir = tmp();
  const roots = ["orders", "receipt"].map((name) => join(dir, name));
  roots.forEach((p) => mkdirSync(p));
  const file = join(dir, ".claude.json");
  writeFileSync(
    file,
    JSON.stringify({
      other: 1,
      projects: {
        [roots[0]]: { hasTrustDialogAccepted: true, keep: 2 },
        other: { keep: true },
      },
    }),
  );
  return { file, roots };
}
afterEach(() => rmSync(dir, { recursive: true, force: true }));
test("review is read-only, one grant preserves unrelated settings and skips trusted roots", () => {
  const { file, roots } = fixture();
  const read = () => JSON.parse(readFileSync(file, "utf8"));
  const before = read();
  const plan = reviewTrust(roots, file);
  expect(plan.map((f) => f.trusted)).toEqual([true, false]);
  expect(read()).toEqual(before);
  grantTrust(plan, file);
  expect(read()).toEqual({
    ...before,
    projects: {
      ...before.projects,
      [roots[1]]: { hasTrustDialogAccepted: true },
    },
  });
  expect(reviewTrust(roots, file).every((f) => f.trusted)).toBe(true);
});
test("replacement or symlink invalidates the reviewed scope before any grant", () => {
  const { file, roots } = fixture();
  const plan = reviewTrust(roots, file);
  const before = readFileSync(file, "utf8");
  renameSync(roots[1], roots[1] + "-old");
  mkdirSync(roots[1]);
  expect(() => grantTrust(plan, file)).toThrow();
  expect(() => checkFolder(roots[1], plan)).toThrow();
  expect(() => checkFolder(dir, plan)).toThrow();
  renameSync(roots[0], roots[0] + "-old");
  symlinkSync(roots[0] + "-old", roots[0]);
  expect(() => checkFolder(roots[0], plan)).toThrow();
  expect(readFileSync(file, "utf8")).toBe(before);
});
test("do not overwrite invalid, locked or linked configuration", () => {
  const { file, roots } = fixture();
  const plan = reviewTrust(roots, file);
  mkdirSync(file + ".lock");
  expect(() => grantTrust(plan, file)).toThrow();
  rmSync(file + ".lock", { recursive: true });
  writeFileSync(file, "{");
  expect(() => grantTrust(plan, file)).toThrow();
  expect(readFileSync(file, "utf8")).toBe("{");
  renameSync(file, file + ".orig");
  symlinkSync(file + ".orig", file);
  expect(() => grantTrust(plan, file)).toThrow();
});
test("Codex only receives an explicit session override for an approved launch", async () => {
  const { roots } = fixture();
  const launch = (trustedRoot?: string) =>
    agentOf("codex").launch({
      hook: "hook",
      socket: "socket",
      allow: [],
      prompt: "test",
      trustedRoot,
    });
  expect((await launch()).args.join(" ")).not.toContain("trust_level");
  const { args } = await launch(roots[0]);
  expect(args.join(" ")).toContain(roots[0]);
  expect(args.join(" ")).not.toContain(roots[1]);
  expect(args).toContain("workspace-write");
  expect(args).toContain("on-request");
});
test("never expand approval to a parent repository or grant the other folder on failure", () => {
  const { file, roots } = fixture();
  mkdirSync(join(dir, ".git"));
  const before = readFileSync(file, "utf8");
  expect(() => grantTrust(reviewTrust(roots, file), file)).toThrow(/최상위/);
  expect(readFileSync(file, "utf8")).toBe(before);
});
test("Codex-only review never needs a Claude configuration", () => {
  const { file, roots } = fixture();
  rmSync(file);
  const plan = reviewTrust(roots, undefined);
  expect(() => grantTrust(plan, undefined)).not.toThrow();
});
