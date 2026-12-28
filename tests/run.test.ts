import { expect, test, vi } from "vitest";
import { run } from "../src/main/run";
const options = {
  file: process.execPath,
  cwd: process.cwd(),
  signal: new AbortController().signal,
  prompt: "",
  timeout: 350,
  parse: (chunks: string[]) => chunks.join(""),
};
test("timeout cannot become a late CLI success", async () => {
  const parse = vi.fn();
  await expect(
    run({
      ...options,
      parse,
      args: ["-e", 'process.on("SIGTERM",()=>{}); setTimeout(()=>{},1400)'],
    }),
  ).rejects.toThrow(/시간 초과/);
  expect(parse).not.toHaveBeenCalled();
});
test("CLI normal close, cancellation and missing executable", async () => {
  await expect(
    run({
      ...options,
      timeout: 5000,
      args: ["-e", "process.stdout.write('ok')"],
    }),
  ).resolves.toBe("ok");
  const job = new AbortController();
  const result = run({
    ...options,
    signal: job.signal,
    cancelMessage: "cancelled",
    args: ["-e", "setInterval(()=>{},1000)"],
  });
  job.abort();
  await expect(result).rejects.toThrow("cancelled");
  await expect(
    run({ ...options, file: "/no/such/moltloop", args: [] }),
  ).rejects.toThrow(/ENOENT/);
});
