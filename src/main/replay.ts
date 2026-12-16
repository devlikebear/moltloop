import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
import ts from "typescript";
const cases: [string[], string][] = [
  [["ok"], "done"],
  [["denied"], "stop"],
  [["timeout", "offline", "timeout"], "retry"],
  [["timeout", "timeout", "timeout"], "replan"],
  [["a", "a"], "retry"],
  [["a", "a", "a", "a"], "replan"],
  [["b", "b", "b"], "replan"],
  [["a", "b", "b", "b"], "replan"],
];
export async function compilePolicy(source: string) {
  if (
    source.length > 4096 ||
    /\/\/\/|@ts-|\b(import|require|declare)\b/.test(source)
  )
    throw Error("단일 정책 함수만 허용됩니다");
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    strict: true,
    types: [],
    lib: ["lib.es2022.d.ts"],
    skipLibCheck: true,
  };
  const host = ts.createCompilerHost(options),
    read = host.readFile;
  host.readFile = (file) =>
    file === "policy.ts"
      ? source + "\nconst contract:(h:string[])=>string=decide;"
      : read(file);
  const program = ts.createProgram(["policy.ts"], options, host);
  const diagnostic = ts.getPreEmitDiagnostics(program)[0];
  if (diagnostic)
    throw Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, " "));
  const code = ts.transpile(source, {
    ...options,
    module: ts.ModuleKind.CommonJS,
  });
  const js = await getQuickJS();
  function run(history: string[]) {
    const value = js.evalCode(
      "const exports={};" +
        code +
        "\nexports.decide(" +
        JSON.stringify(history) +
        ")",
      {
        memoryLimitBytes: 8 * 1024 * 1024,
        shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + 80),
      },
    );
    if (
      typeof value !== "string" ||
      !["done", "stop", "replan", "retry"].includes(value)
    )
      throw Error("잘못된 정책 응답");
    return value;
  }
  return run;
}
export async function evaluate(source: string) {
  const run = await compilePolicy(source);
  const rows = cases.map(([input, expected]) => ({
    input: input.join(" → "),
    expected,
    actual: run(input),
  }));
  const history: string[] = [];
  while (history.length < 4) {
    history.push("timeout");
    if (run(history) !== "retry") break;
  }
  return {
    rows: rows.slice(0, 4),
    score: rows.slice(0, 4).filter((r) => r.actual === r.expected).length,
    attempts: history.length,
    valid: rows.every((r) => r.expected === r.actual) && history.length === 3,
  };
}
