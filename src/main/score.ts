import { readFileSync } from "node:fs";
import { evaluate } from "./replay";
const report = await evaluate(readFileSync("src/policy/retry.ts", "utf8"));
console.table(report.rows);
console.log(report.score + "/4");
if (!report.valid) process.exitCode = 1;
