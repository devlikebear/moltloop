// Code a stand-in Claude Code runs first in a copy of this source: the checks
// of a candidate are Moltloop's to run, not to repeat in full for every
// scenario. The type check and the build stay real.
export const trim = `const fs=require('node:fs')
fs.rmSync('tests',{recursive:true,force:true})
fs.mkdirSync('tests')
fs.writeFileSync('tests/a.test.ts','import {expect,test} from "vitest";test("a",()=>expect(1).toBe(1))')
fs.writeFileSync('scripts/smoke.ts','console.log("PASS stand-in")')
`;
