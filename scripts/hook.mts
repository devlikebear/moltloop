import { createConnection } from "node:net";
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const e = JSON.parse(raw);
const client = createConnection(process.argv[2]);
// Stop may run the agreed verification commands (Claude's own hook timeout
// still applies); other events answer at once.
client.setTimeout(e.hook_event_name === "Stop" ? 3_500_000 : 4000, () =>
  client.destroy(),
);
client.on("error", () => {});
client.on("connect", () =>
  client.write(
    JSON.stringify({
      event: e.hook_event_name,
      prompt: e.prompt,
      tool: e.tool_name,
      notice: e.notification_type,
      last: e.last_assistant_message,
      error: e.error,
      // Claude ended its turn while its own background agents still run.
      background: Array.isArray(e.background_tasks)
        ? e.background_tasks.length
        : Number(e.background_tasks) || 0,
    }) + "\n",
  ),
);
client.pipe(process.stdout);
