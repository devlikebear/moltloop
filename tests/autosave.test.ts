import { expect, test, vi } from "vitest";
import { DraftWriter } from "../src/renderer/hooks/draft-writer";
test("failed writes can retry the same draft and a dropped draft stays dropped", async () => {
  const report = vi.fn(),
    write = vi
      .fn()
      .mockRejectedValueOnce(Error("disk"))
      .mockResolvedValue(undefined);
  const writer = new DraftWriter<string>();
  await writer.save("a", write, report);
  expect(report).toHaveBeenCalledOnce();
  await writer.save("a", write, report);
  await writer.save("a", write, report);
  writer.drop();
  await writer.save("b", write, report);
  expect(write).toHaveBeenCalledTimes(2);
});
test("late rejection cannot replace the latest acknowledged draft", async () => {
  const writer = new DraftWriter<string>(),
    report = vi.fn();
  let fail!: (e: Error) => void;
  const write = vi
    .fn()
    .mockReturnValueOnce(new Promise<void>((_, reject) => (fail = reject)))
    .mockResolvedValue(undefined);
  const a = writer.save("a", write, report);
  await writer.save("b", write, report);
  fail(Error("late"));
  await a;
  await writer.save("b", write, report);
  expect(write).toHaveBeenCalledTimes(2);
  expect(report).not.toHaveBeenCalled();
});
