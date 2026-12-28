// The installed and development upgrade suites drive the same Claude PTY.
export function upgradeClaude(options: {
  pidFile: string;
  done: string;
  blocked: string;
  trace?: boolean;
}) {
  return `#!/usr/bin/env node
const fs=require('node:fs')
const {hooks}=JSON.parse(process.argv[3])
function hook(name,fields={}){
 return JSON.parse(require('node:child_process').execSync(hooks[name][0].hooks[0].command,{input:JSON.stringify({hook_event_name:name,...fields})}))
}
fs.appendFileSync(${JSON.stringify(options.pidFile)},String(process.pid)+'\\n')
hook('SessionStart')
hook('UserPromptSubmit',{prompt:'start'})
process.stdin.setRawMode(true)
process.stdin.on('data',chunk=>{
 ${options.trace ? "fs.appendFileSync('typed',chunk)" : ""}
 if(chunk.includes(19))hook('Stop',{last_assistant_message:${JSON.stringify(options.done)}})
})
${options.trace ? "console.log('SESSION '+process.pid)" : ""}
hook('Stop',{last_assistant_message:${JSON.stringify(options.blocked)}})
`;
}
