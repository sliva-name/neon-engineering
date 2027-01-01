import test from 'node:test';
// Historical orchestration contract, only available through explicit opt-in.
process.env.NEON_ORCHESTRATION='legacy';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {route,report} from '../scripts/router.mjs';
import {receiveIntent} from '../scripts/intent.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const plan={goal:'diagnose',scope:'subsystem',mode:'inspect',skills:['neon-debug']};
const call='mcp_neon-engineering_focus_neon_intent';
function client(t){
  const cache=fs.mkdtempSync(path.join(os.tmpdir(),'neon-probe-'));
  t.after(()=>fs.rmSync(cache,{recursive:true,force:true}));
  const base=path.join(cache,'neon-engineering','v7');
  const fire=(hookEventName,data)=>route({hookEventName,lastUserInput:'case',conversationId:'one',...data},base);
  const pre=n=>fire('PreInvocation',{invocationNum:n});
  const submit=(args,result='',name=call)=>{
    const toolCall={name,args};
    fire('PreToolUse',{toolCall});
    return fire('PostToolUse',{toolCall,result});
  };
  const get=()=>report(base)[0];
  const cli=(...args)=>{
    const p=spawnSync(process.execPath,[path.join(root,'scripts/router.mjs'),...args],{env:{...process.env,XDG_CACHE_HOME:cache},encoding:'utf8',timeout:12000});
    assert.equal(p.status,0);return JSON.parse(p.stdout);
  };
  pre(0);return {get,submit,pre,fire,cli,base};
}
test('18 invocations, rejected intent and tool activity retain a precise reason without raw values',t=>{
  const c=client(t);c.submit({...plan,scope:'SECRET'});
  const retry=c.pre(1).injectSteps[0].systemMessage.systemMessage;
  assert.match(retry,/invalid-scope/);assert.doesNotMatch(retry,/SECRET/);
  c.fire('PostToolUse',{toolCall:{name:'edit_file',args:{}}});
  for(let i=2;i<18;i++)assert.deepEqual(c.pre(i),{});
  c.fire('Stop',{terminationReason:'NO_TOOL_CALL',executionNum:0,fullyIdle:true,continuationActive:false});
  const row=c.get();assert.equal(row.semantic.reason,'invalid-plan');
  const [short]=c.cli('--report','--checks','--session',row.session);
  assert.equal(short.invocations,18);assert.equal(short.issue,'invalid-scope');
  assert.equal(short.attempts,2);assert.equal(short.trace.pre,1);assert.equal(short.trace.post,1);
  assert.equal(short.finished,true);assert.equal(short.state,'unrouted');
  assert.ok(!JSON.stringify(row).includes('SECRET'));
});
test('invalid optional fields keep only validated explicit skills, options, constraints and partial status',t=>{
  const c=client(t);const args={...plan,methods:['debug-retry','db-batch','SECRET'],context:['platform','SECRET'],criteria:['SECRET'],exclude:['neon-db']};
  c.submit(args);
  assert.equal(c.pre(1).injectSteps[0].systemMessage.metadata.baseline,'neon-scope');
  const r=c.get();
  assert.deepEqual(r.semantic.required,['neon-debug']);assert.deepEqual(r.semantic.selectedMethods,['debug-retry']);
  assert.deepEqual(r.semantic.skipped,['methods','context','criteria']);
  assert.deepEqual(r.semantic.intent.exclude,['neon-db']);assert.ok(r.work.readOnly);
  assert.ok(!JSON.stringify(r).includes('SECRET'));
  c.submit({...plan,methods:['debug-retry'],context:['platform'],criteria:['C1'],exclude:['neon-db']});
  assert.equal(c.get().semantic.skipped,undefined);assert.equal(c.get().semantic.revision,2);
});
test('invalid security boundaries and unknown required IDs never select skills',()=>{
  for(const patch of [{exclude:['SECRET']},{exclude:['neon-debug']},{scope:'bad'},{mode:'write'},{skills:['neon-debug','bad']},{goal:'SECRET'},{newKey:true}]){
    assert.equal(receiveIntent({...plan,...patch,methods:['bad']}).value,null);
  }
});
test('serialized eager args and lazy calls recover, a failed server response never activates',t=>{
  const c=client(t);
  c.submit(JSON.stringify(plan),'Invalid plan. Try again.');
  assert.equal(c.get().semantic.reason,'tool-error');
  c.submit(JSON.stringify(plan));assert.equal(c.get().semantic.state,'model');
  const d=client(t);
  d.submit({ServerName:'neon-engineering_focus',ToolName:'neon_intent',Arguments:JSON.stringify(plan)},'','call_mcp_tool');
  assert.equal(d.get().semantic.state,'model');assert.equal(d.get().trace.transport,'lazy');
});
test('pre-only intent never authorizes or mutates a plan',t=>{
  const c=client(t);c.fire('PreToolUse',{toolCall:{name:call,args:plan}});
  assert.equal(c.get().semantic.state,'awaiting');assert.equal(c.get().trace.pre,1);assert.equal(c.get().trace.post,0);
});
test('doctor verifies local MCP and hooks without changing the user cache',t=>{
  const c=client(t);const before=c.get();const probe=c.cli('--doctor');
  assert.equal(probe.ok,true);assert.equal(probe.liveClient,'not-tested');
  assert.deepEqual(c.get(),before);
});
test('the 0.9.0 cache remains readable without inventing fields absent in old logs',t=>{
  const c=client(t);
  // Simulate the legacy state layout without depending on an old installation.
  const row=c.get();assert.ok(row.session);
  c.submit({...plan,goal:'bad'});c.pre(1);c.pre(2);
  const file=path.join(c.base,fs.readdirSync(c.base)[0],'state.json');
  const data=JSON.parse(fs.readFileSync(file));
  delete data.turn.role;delete data.turn.intentTrace;delete data.turn.semantic.issue;
  fs.writeFileSync(file,JSON.stringify(data));
  const before=fs.readFileSync(file,'utf8');
  const oldReport=c.cli('--report','--checks','--session',row.session);
  assert.equal(oldReport[0].reason,'invalid-plan');
  assert.equal(oldReport[0].issue,undefined);assert.equal(oldReport[0].trace,null);
  assert.equal(fs.readFileSync(file,'utf8'),before);
});
test('MCP response and hook agree on partial and invalid plans, with no free text echoed',t=>{
  const c=client(t);
  const plans=[{...plan,scope:'SECRET'},{...plan,methods:['debug-retry','SECRET']}];
  const input=plans.map((args,id)=>JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name:'neon_intent',arguments:args}})).join('\n')+'\n';
  const p=spawnSync(process.execPath,[path.join(root,'scripts/focus-server.mjs')],{input,encoding:'utf8'});
  assert.equal(p.status,0);assert.doesNotMatch(p.stdout,/SECRET/);
  const replies=p.stdout.trim().split('\n').map(line=>JSON.parse(line).result);
  assert.equal(replies[0].isError,true);assert.match(replies[0].content[0].text,/invalid-scope/);
  assert.equal(replies[1].isError,false);assert.match(replies[1].content[0].text,/Partial plan/);
  c.submit(plans[0],replies[0].content[0].text);
  assert.equal(c.get().semantic.reason,'invalid-plan');c.pre(1);
  c.submit(plans[1],replies[1].content[0].text);
  assert.equal(c.get().semantic.state,'model');
  assert.deepEqual(c.get().semantic.skipped,['methods']);
});
