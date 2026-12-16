import { chmodSync, existsSync } from "node:fs";
const helper =
  "node_modules/node-pty/prebuilds/darwin-" + process.arch + "/spawn-helper";
if (process.platform === "darwin" && existsSync(helper))
  chmodSync(helper, 0o755);
