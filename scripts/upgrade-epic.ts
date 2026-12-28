// Start the last pre-epic manager with today's source as its update target.
// Keep the Git history dependency out of the self-update smoke suite.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { snapshot, snapshotCommit } from "../src/main/update";
import { launch } from "./launch";

const old = await snapshotCommit(
  process.cwd(),
  "3009857724d5a0785284a6d3e753c9bf08764ec5",
);
const { dir, id } = await snapshot(process.cwd());
try {
  symlinkSync(
    join(process.cwd(), "node_modules"),
    join(old.dir, "node_modules"),
    "dir",
  );
  execFileSync(join(old.dir, "node_modules/.bin/electron-vite"), ["build"], {
    cwd: old.dir,
  });
  cpSync(join(old.dir, "out"), join(dir, "out"), { recursive: true });
  const app = await launch({
    cwd: dir,
    args: [dir, "--user-data-dir=" + join(dir, "profile")],
  });
  try {
    const first = await app.firstWindow();
    await first.getByText("빌드 " + old.id.slice(0, 8)).waitFor();
    assert.equal(
      await first.getByRole("button", { name: "새 에픽" }).count(),
      0,
    );
    const errors: string[] = [];
    app.on("window", (page) =>
      page.on("pageerror", (error) =>
        errors.push(error.stack ?? error.message),
      ),
    );
    const next = app.waitForEvent("window", { timeout: 180000 });
    await first.getByRole("button", { name: "새 버전 검증" }).click();
    const preview = await Promise.race([
      next,
      first
        .locator(".notice")
        .filter({ hasText: /실패|불일치|변경됐|초과|재실행/ })
        .first()
        .waitFor({ timeout: 180000 })
        .then(async () => {
          throw Error(await first.locator("body").innerText());
        }),
    ]);
    const apply = preview.getByRole("button", { name: "적용 후 이어가기" });
    try {
      await apply.waitFor({ timeout: 14000 });
    } finally {
      assert.deepEqual(errors, []);
    }
    await apply.click();
    await preview.getByText("사용 창 검증 대기", { exact: true }).waitFor();
    await preview.getByText("빌드 " + id.slice(0, 8)).waitFor();
    await preview
      .getByRole("region", { name: "홈" })
      .getByRole("button", { name: "새 에픽" })
      .click();
    await preview.getByRole("textbox", { name: "에픽 목표" }).waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS epic upgrade", old.id, "->", id);
  } finally {
    await app.close();
  }
} finally {
  for (const path of [old.dir, dir])
    rmSync(path, { recursive: true, force: true });
}
