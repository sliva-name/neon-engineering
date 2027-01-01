import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {route,report} from '../scripts/router.mjs';
import {createWorld,beginWorldTurn,observeWorld,currentVerification,classifyTool} from '../scripts/world-state.mjs';
delete process.env.NEON_ORCHESTRATION;
const plan={goal:'implementation',scope:'local',mode:'change',skills:['neon-verify']};
const intent='mcp_neon-engineering_focus_neon_intent';
const status='mcp_neon-engineering_focus_neon_status';
const compound='node --test tests/*.test.mjs && echo done && node cli.mjs --stats && ls .';
function session(t,{role='executor',q='Implement the fix and report results'}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'neon-companion-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const common={conversationId:role,rootConversationId:'planner',lastUserInput:q,initialNumSteps:1};
 const fire=(hookEventName,data={})=>route({...common,hookEventName,...data},dir);
 const post=(name,args,result='accepted',extra={})=>fire('PostToolUse',{toolCall:{name,args},result,...extra});
 const pre=n=>fire('PreInvocation',{invocationNum:n});
 const stop=()=>fire('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true,continuationActive:false,executionNum:0});
 return {fire,pre,post,stop,get:()=>report(dir)[0]};
}
const ids=r=>(r.injectSteps??[]).map(x=>x.systemMessage.metadata.moduleId);
test('native planner and executor start and finish without mandatory MCP calls, even if no intent/status supplied',t=>{
 for(const role of ['planner','executor','unknown']){
  const f=session(t,{role});assert.deepEqual(f.pre(0),{});
  assert.deepEqual(f.pre(1),{});
  assert.deepEqual(f.stop(),{});assert.deepEqual(f.stop(),{});
  assert.equal(f.get().work.finished,true);
  assert.equal(f.get().semantic.attempts,0);
  assert.ok(!f.get().events.some(e=>['intent-request','continue','knowledge-request'].includes(e.kind)));
 }
});
test('reported Executor incident: compound test succeeds and Stop leaves native report untouched',t=>{
 const f=session(t);f.pre(0);f.post(intent,{...plan,toolSummary:'metadata'});
 const pre=f.pre(1);
 assert.ok(ids(pre).every(x=>x!=='intent-request'&&!x.startsWith('checks-')&&!x.startsWith('knowledge-')));
 f.post('edit_file',{path:'fixture.js'},'updated');
 f.post('run_command',{command:compound},'Command exited with code 0',{exitCode:0});
 f.post(status,{done:['neon-verify'],blocked:[]});
 assert.equal(f.get().world.verification,'passed');
 assert.deepEqual(f.stop(),{});
 assert.equal(f.get().work.finished,true);
 assert.ok(!f.get().events.some(e=>e.kind==='continue'));
});
test('genuinely missing verification or status is observable but cannot force a second Executor turn',t=>{
 const f=session(t);f.pre(0);f.post(intent,plan);f.pre(1);
 f.post('edit_file',{path:'fixture.js'},'updated');
 assert.equal(f.get().world.verification,'not-current');
 assert.deepEqual(f.stop(),{});
 const row=f.get();assert.equal(row.work.finished,true);
 assert.ok(row.events.some(e=>e.kind==='finish-observed'&&e.verification==='not-current'&&e.open>0));
});
test('Git -C status exit 128 is a probe miss, not a task failure; actual check failure remains a failure',t=>{
 const f=session(t);f.pre(0);f.post(intent,plan);f.pre(1);
 f.post('run_command',{command:'git -C /tmp/non-repo status'},'Command exited with code 128\nfatal: not a git repository',{exitCode:128});
 const row=f.get();assert.notEqual(row.world.phase,'failure');assert.equal(row.work.failures,0);assert.equal(row.world.failed,null);
 assert.ok(row.events.some(e=>e.kind==='probe-unavailable'&&e.exit===128));
 assert.ok(!ids(f.pre(2)).includes('failure-recovery'));
 f.post('run_command',{command:'node --test'},'Command exited with code 1',{exitCode:1});
 assert.equal(f.get().world.verification,'failed');assert.equal(f.get().world.phase,'failure');
 assert.deepEqual(f.stop(),{});
});
test('conservative && recognition does not mistake quoted text, shell comments, masked failures, edits, or unknown commands for verification',()=>{
 const run=(command,exitCode)=>{const w=createWorld();beginWorldTurn(w,1);observeWorld(w,{toolCall:{name:'run_command',args:{command}},exitCode});return currentVerification(w);};
 assert.equal(run(compound,0),'passed');
 assert.equal(run('cd /tmp && npm test',0),'passed');
 assert.equal(run('node --test && echo done',1),'unknown');
 const denied=createWorld();beginWorldTurn(denied,1);observeWorld(denied,{toolCall:{name:'run_command',args:{command:'cd /tmp && npm test'}},error:'Invalid arguments'});assert.equal(currentVerification(denied),'invalid');
 assert.equal(run('echo "npm test" && ls .',0),'not-current');
 for(const c of ['echo npm test','echo x # && npm test','npm test || true','npm test | tee test.log','npm test && rm -rf output','npm test && node mutate.mjs','npm test; echo done','echo "$(npm test)"','node --test --help && echo done','echo npm test && echo done']){
  assert.notEqual(run(c,0),'passed',c);
 }
});
test('scope guard still respects explicit read-only requests without taking over final response',t=>{
 const f=session(t,{q:'Review without changes (read-only)'});f.pre(0);
 assert.equal(f.fire('PreToolUse',{toolCall:{name:'edit_file',args:{path:'fixture.js'}}}).decision,'deny');
 // A read-only native task can finish without ever calling neon_intent.
 assert.deepEqual(f.stop(),{});
 assert.equal(f.get().work.finished,true);
});
