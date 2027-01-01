import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {observeShellMutation} from '../scripts/shell-mutation.mjs';
import {classifyTool,scopeGuard,createWorld,beginWorldTurn,observeWorld,currentVerification} from '../scripts/world-state.mjs';
import {route,report} from '../scripts/router.mjs';

const logCommand='echo "=== RESULTS ===" && docker logs --tail 250 example-core 2>&1 | grep -E "scan|error" | tail -n 60 && echo "=== AGENT ===" && docker logs --tail 200 example-agent 2>&1 | grep -E "scan|error" | tail -n 60';
const tool=c=>({name:'run_command',args:{CommandLine:JSON.stringify(c)}});
test('actual live-inspired native read-only command no longer denied or misreported as a code edit or verification',t=>{
 for(const c of [logCommand,'echo "status" && docker logs --tail 5 demo 2>&1 | grep error','echo "a > b"','printf "%s" "a > b"','grep "a > b" a.go','grep "a && rm x" a.go','echo x >&2','echo x 2>&1','echo x 2>&-','cat /tmp/file 2>/dev/null','echo x # > file','echo "rm -rf x"','echo x && printf "a > b"','echo x | tee /dev/null','[[ a > b ]]']){
  assert.equal(observeShellMutation(c).mutation,false,c);
  assert.equal(scopeGuard({explicitReadOnly:true},{toolCall:tool(c)}),null,c);
  const w=createWorld();beginWorldTurn(w,1);observeWorld(w,{toolCall:tool(c),result:'Command exited with code 0',exitCode:0});
  assert.equal(w.revision,0,c);assert.equal(currentVerification(w),'not-current',c);
 }
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'neon-scope-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const emit=(hookEventName,e={})=>route({hookEventName,conversationId:'shell-scope-fixture',lastUserInput:'Inspect code (read-only), do not modify files',initialNumSteps:0,...e},base);
 emit('SessionStart');emit('PreInvocation',{invocationNum:0});
 assert.deepEqual(emit('PreToolUse',{toolCall:tool(logCommand)}),{});
 emit('PostToolUse',{toolCall:tool(logCommand),exitCode:0,result:'Command exited with code 0'});
 assert.equal(emit('PreToolUse',{toolCall:tool('echo secret > example.txt')}).decision,'deny');
 const row=report(base)[0];assert.equal(row.work.editCount,0);assert.equal(row.work.scopeDenials,1);assert.equal(row.work.failures,0);assert.ok(row.events.some(e=>e.kind==='scope-denied'));assert.equal(row.world.verification,'not-current');
 assert.deepEqual(emit('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true}),{});
});
test('persistent redirects and recognized mutations remain denied, even after read commands or fd duplication',()=>{
 for(const c of ['echo a > file','echo a >> file','printf "%s" a >file','cat a >>file','echo a 2>&1 >file','echo a 2>error.log','echo a 2>&1 | tee log','echo a &>log','echo a >& log','echo a >| file','echo a > "file with space"','echo a && rm -rf out','git -C /tmp/repo status && rm -f out','git status; git push','git push','git add a.go','git commit -m x','touch file','cp a b','mv a b','sed -i s/a/b/ a.go','cat file | tee -a log','rm -rf "$(pwd)"','rm -rf folder; echo done','node --test | tee log']){
  assert.equal(classifyTool(tool(c)).mutates,true,c);assert.equal(scopeGuard({explicitReadOnly:true},{toolCall:tool(c)})?.decision,'deny',c);assert.equal(classifyTool(tool(c)).check,false,c);
 }
});
test('unknown shell stays unknown: no permission or successful test assumed',()=>{
 for(const c of ['echo "$(command)"','echo x && custom_action','npm test || true','npm test | tee log','echo x; echo y','echo "node --test"']){
  assert.equal(classifyTool(tool(c)).check,false,c);
 }
});
