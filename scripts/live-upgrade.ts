// Explicit, metered integration check. The checkout is the upgrade target.
// Start the old code from an isolated copy so the user's source never changes.
import { snapshot } from "../src/main/update";
import { launch, offScreen } from "./launch";
import { fingerprint } from "../src/main/build-id";
import { join } from "node:path";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const home = process.cwd();
const { dir, id } = await snapshot(home);
const profile = join(dir, "profile");
const old = join(dir, "src/main/index.ts");
const source = readFileSync(old, "utf8");
const legacy = source.replaceAll(
  "사용 창 검증 대기",
  "이전 관리자의 확인 대기",
);
assert.notEqual(source, legacy);
writeFileSync(old, legacy);
const before = fingerprint(dir);
execFileSync(join(dir, "node_modules/.bin/electron-vite"), ["build"], {
  cwd: dir,
  stdio: "inherit",
});
const app = await launch({
  cwd: home,
  args: [dir, "--user-data-dir=" + profile],
});
const events = () => {
  const file = readdirSync(profile).find((f) => f.endsWith(".events.jsonl"));
  return file
    ? readFileSync(join(profile, file), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
    : [];
};
try {
  const first = await app.firstWindow();
  first.setDefaultTimeout(30000);
  // Quitting with a session running asks first: answer "quit".
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 0;
  });
  await first.getByText("빌드 " + before.slice(0, 8)).waitFor();
  await first.getByRole("button", { name: "새 작업", exact: true }).click();
  await first
    .locator(".composer textarea")
    .fill(
      "Connection test only. Never call tools, modify files or use external services. Reply only DONE: FIRST-SESSION.",
    );
  await first
    .locator(".contract textarea")
    .first()
    .fill("The reply is exactly DONE: FIRST-SESSION.");
  await first.getByText(/새 목표 시작/).click();
  await first
    .locator(".goalbar")
    .getByText("완료 보고 · 미검증", { exact: false })
    .waitFor({ timeout: 65000 });
  await first
    .getByPlaceholder(/추가 지시/)
    .fill(
      "No tools. Reply DONE: SECOND-SESSION followed by the exact uppercase token from your previous reply.",
    );
  await first
    .getByRole("button", { name: "적용 후 이어가기" })
    .waitFor({ timeout: 100000 });
  const second = app.windows().find((w) => w !== first)!;
  assert.ok(second);
  await second.getByRole("button", { name: "적용 후 이어가기" }).click();
  await second.getByText("사용 창 검증 대기", { exact: true }).waitFor();
  await second.getByText("빌드 " + id.slice(0, 8)).waitFor();
  assert.match(
    await second.getByPlaceholder(/추가 지시/).inputValue(),
    /SECOND-SESSION/,
  );
  await second.getByText(/즉시 전송/).click();
  await second.getByRole("button", { name: "기억 보기" }).click();
  await second
    .locator('.timeline li[data-kind="progress"]')
    .filter({ hasText: /SECOND-SESSION.*FIRST-SESSION/ })
    .waitFor({ timeout: 60000 });
  await second.getByRole("button", { name: "닫기", exact: true }).click();
  await second.getByRole("button", { name: "동작 확인 완료" }).click();
  await second.getByText("사용 창 확인 완료").waitFor();
  const log = events();
  const start = log.find((e) => e.event === "snapshot");
  const done = log.find((e) => e.event === "confirmed");
  assert.ok(start.pid);
  assert.equal(start.pid, done.pid);
  assert.equal(start.manager, before);
  assert.equal(done.manager, id);
  assert.equal(fingerprint(home), id);
  await offScreen(app);
  console.log("PASS live Claude", start.pid, before, "->", id, profile);
} catch (e) {
  for (const p of app.windows()) {
    const text = await p
      .locator("body")
      .innerText()
      .catch(() => "");
    console.log(text.slice(0, 390), {
      trust: /trust this folder/i.test(text),
      login: /Please log in/.test(text),
    });
  }
  console.log(
    "diagnostics",
    profile,
    events().map((x) => x.event),
  );
  throw e;
} finally {
  await app.close();
}
