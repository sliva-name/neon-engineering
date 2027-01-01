import test from 'node:test';
// Historical orchestration contract, only available through explicit opt-in.
process.env.NEON_ORCHESTRATION='legacy';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {route,report,LIMITS,MODULES} from '../scripts/router.mjs';

const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'neon-v2-test-'));
const event=(patch={})=>({conversationId:'conversation-1',rootConversationId:'conversation-1',cwd:'/fictional/workspace',lastUserInput:'Исправь ошибку обработки заказа',hookEventName:'PreInvocation',invocationNum:0,initialNumSteps:10,...patch});
const stop=(patch={})=>event({hookEventName:'Stop',terminationReason:'NO_TOOL_CALL',fullyIdle:true,continuationActive:false,executionNum:0,...patch});
const tool=(name,args={},patch={})=>event({hookEventName:'PostToolUse',toolCall:{id:randomUUID(),name,args},result:'',error:'',...patch});
const ids=r=>r.injectSteps?.map(s=>s.systemMessage.metadata.moduleId)??[];
const text=r=>r.injectSteps?.map(s=>s.systemMessage.systemMessage).join('\n')??'';
function fixture(t) {const dir=tmp();t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
function start(dir,input='Исправь ошибку обработки заказа',skills=['neon-debug'],mode='change'){
  const lastUserInput=input;
  assert.deepEqual(ids(route(event({lastUserInput}),dir)),['intent-request']);
  route(tool('mcp_neon-engineering_focus_neon_intent',{goal:'other',scope:'local',mode,skills},{lastUserInput}),dir);
  return route(event({lastUserInput,invocationNum:1}),dir);
}
const account=d=>route(tool('mcp_neon-engineering_focus_neon_status',{done:[],blocked:['neon-debug']}),d);
function drain(dir,input='Исправь ошибку обработки заказа',n=12){
  const found=[]; for(let i=1;i<=n;i++)found.push(...ids(route(event({lastUserInput:input,invocationNum:i}),dir)));return found;
}
test('ordinary greeting requests semantic classification, cancellation and blank input skip',t=>{
  const d=fixture(t);
  for(const q of ['стоп','cancel',' '])assert.deepEqual(route(event({lastUserInput:q}),d),{});
  assert.deepEqual(ids(route(event({lastUserInput:'Привет'}),d)),['intent-request']);
});
test('preinvocation injects actual model-selected envelopes and caps module count',t=>{
  const r=start(fixture(t),'Проведи глубокий аудит безопасности RSS, БД и авторизации',['neon-security','neon-review'],'inspect');
  assert.ok(ids(r).includes('security-review'));assert.ok(ids(r).includes('review'));
  assert.ok(ids(r).length<=LIMITS.maxModules);
  for(const step of r.injectSteps)assert.equal(typeof step.systemMessage.systemMessage,'string');
});
test('conversation-wide dedup survives repeated prompt, new tasks and a new process',t=>{
  let d=fixture(t), first=ids(start(d));let more=drain(d);
  assert.equal(new Set([...first,...more]).size,first.length+more.length);
  assert.deepEqual(drain(d),[]);
  let next=ids(route(event({lastUserInput:'Исправь другую ошибку',initialNumSteps:45}),d));
  for(const id of next)assert.ok(![...first,...more].includes(id));
});
test('different agent conversations isolate state even with same root',t=>{
  let d=fixture(t), main=route(event(),d);let worker=route(event({conversationId:'worker-1'}),d);
  assert.deepEqual(ids(main),ids(worker));
});
test('source code review triggers staged independent verification instructions',t=>{
  let d=fixture(t), q='Проведи полный аудит кода';let first=ids(start(d,q,['neon-review'],'inspect'));assert.ok(!first.includes('review-verification'));route(tool('read_file',{},{lastUserInput:q}),d);let all=[...first,...drain(d,q)];
  assert.ok(all.includes('review'));assert.ok(all.includes('review-verification'));assert.ok(all.includes('review-output'));assert.ok(all.includes('read-only'));
});
test('sensitive raw data never copied into output or local cache',t=>{
  let d=fixture(t);start(d);
  route(tool('run_command',{CommandLine:'npm test SECRET_ARG'},{result:'Command exited with code 1.\nSECRET_RESULT',error:'SECRET_ERROR'}),d);
  let r=route(event({invocationNum:1}),d);assert.ok(ids(r).includes('failure-recovery'));
  for(const secret of ['SECRET_ARG','SECRET_RESULT','SECRET_ERROR','Исправь ошибку обработки заказа','/fictional/workspace']){
    assert.ok(!text(r).includes(secret));assert.ok(!JSON.stringify(report(d)).includes(secret));
    for(const entry of fs.readdirSync(d)) assert.ok(!fs.readFileSync(path.join(d,entry,'state.json'),'utf8').includes(secret));
  }
});
test('after edit adds checklist and only one normal continuation',t=>{
  let d=fixture(t);start(d);route(tool('edit_file',{}),d);
  assert.ok(ids(route(event({invocationNum:1}),d)).includes('edit-checkpoint'));
  assert.equal(route(stop(),d).decision,'continue');assert.deepEqual(route(stop(),d),{});
});
test('verification attempt (even failed) stops forced continuation and does not claim pass',t=>{
  let d=fixture(t);start(d);route(tool('write_file'),d);route(tool('run_command',{CommandLine:'pnpm run test:unit'},{result:'Command exited with code 1.'}),d);
  const a=ids(route(event({invocationNum:2}),d));assert.ok(a.includes('verify-checkpoint'));assert.ok(a.includes('failure-recovery'));
  assert.equal(report(d)[0].work.checkAttempted,true);assert.equal(report(d)[0].work.failures,1);
  account(d);assert.deepEqual(route(stop(),d),{});
});
test('new edit invalidates check attempt',t=>{
  let d=fixture(t);start(d);route(tool('edit_file'),d);route(tool('run_command',{CommandLine:'npm test'}),d);route(tool('edit_file'),d);
  assert.equal(route(stop(),d).decision,'continue');
});
test('new turn identical input resets evidence but dedup persists',t=>{
  let d=fixture(t);let first=ids(start(d));route(tool('edit_file'),d);route(tool('run_command',{CommandLine:'npm test'}),d);account(d);route(stop(),d);
  let next=ids(route(event({initialNumSteps:100}),d));assert.equal(report(d)[0].work.editCount,0);
  assert.equal(report(d)[0].work.checkAttempted,false);
  assert.ok(next.every(x=>!first.includes(x)));
});
test('tool event duplication is idempotent',t=>{
  let d=fixture(t);start(d);let e=tool('write_file');route(e,d);route(e,d);assert.equal(report(d)[0].work.editCount,1);
});
test('never continue for cancellation, limits, background activity, error or nested continuation',t=>{
  let d=fixture(t);start(d);route(tool('edit_file'),d);
  for(const p of [{terminationReason:'USER_CANCELED'},{terminationReason:'MAX_TOKEN_BUDGET_EXCEEDED'},{terminationReason:'MAX_INVOCATIONS'},{terminationReason:'ERROR'},{continuationActive:true},{fullyIdle:false},{executionNum:1}])assert.deepEqual(route(stop(p),d),{});
});
test('explicit no tests and read-only review or plan never force continuation',t=>{
  let d=fixture(t);
  for(const [i,q] of ['Исправь ошибку, не запускай тесты','Review this diff','Make a plan','Составь план рефакторинга'].entries()){
    const x={lastUserInput:q,initialNumSteps:10+i*20};
    start(d,q,['neon-debug'],i===0?'change':'inspect');route(tool('edit_file',{},x),d);
    route(tool('mcp_neon-engineering_focus_neon_status',{done:[],blocked:['neon-debug']},x),d);
    assert.deepEqual(route(stop(x),d),{},q);
  }
});
test('failed edits and general conversational turns never force work',t=>{
  let d=fixture(t);start(d);route(tool('write_file',{},{error:'permission denied'}),d);account(d);assert.deepEqual(route(stop(),d),{});
  route(tool('write_file',{},{lastUserInput:'Привет'}),d);assert.deepEqual(route(stop({lastUserInput:'Привет'}),d),{});
});
test('observed path types cannot activate specific skills without saving paths',t=>{
  let d=fixture(t);start(d);route(tool('read_file',{AbsolutePath:'/private/SECRET_PATH/schema.sql'}),d);
  let a=drain(d);assert.ok(!a.includes('database'));assert.ok(!JSON.stringify(report(d)).includes('SECRET_PATH'));
});
test('shell edit heuristic and recognized checks',t=>{
  let d=fixture(t);start(d);route(tool('run_command',{CommandLine:'sed -i s/a/b/ app.txt'}),d);assert.equal(report(d)[0].work.editCount,1);
  route(tool('run_command',{CommandLine:'node --test'}),d);assert.equal(report(d)[0].work.checkAttempted,true);
});
test('multiple distinct failures activate retry budget',t=>{
  let d=fixture(t);start(d);route(tool('run_command',{CommandLine:'false'},{error:'x'}),d);route(tool('run_command',{CommandLine:'false'},{error:'x'}),d);
  const a=drain(d);assert.ok(a.includes('retry-budget'));
});
test('MCP and browser observations trigger local fixed guidance',t=>{
  let d=fixture(t);start(d);route(tool('mcp__test__search'),d);route(tool('browser_subagent'),d);
  const a=drain(d);assert.ok(a.includes('mcp'));assert.ok(a.includes('browser'));
});
test('bounded budget and per-task baseline without duplicate specialist guidance',t=>{
  let d=fixture(t), all=[];
  for(const [i,q] of ['Build full API UI project with Git CI deploy MCP security database tests and docs','Debug SQL transaction failure concurrency and performance','Review audit privacy permissions full project','Create cron automation configuration plugin workflow and report','Investigate network DNS logs and resume context'].entries()){
    all.push(...ids(start(d,q,[['neon-db'],['neon-debug'],['neon-review'],['neon-workflow'],['neon-context']][i])));
    for(let n=1;n<12;n++)all.push(...ids(route(event({lastUserInput:q,initialNumSteps:i*100,invocationNum:n}),d)));
  }
  assert.equal(all.filter(id=>id==='task-scope').length,5);
  const modules=all.filter(id=>id!=='intent-request'&&id!=='task-scope');
  assert.equal(new Set(modules).size,modules.length);assert.ok(report(d)[0].estimatedTokens<=LIMITS.perConversation);
});
test('module metadata integrity and all injected texts are original fixed library entries',()=>{
  assert.equal(new Set(MODULES.map(m=>m.id)).size,MODULES.length);
  for(const m of MODULES){assert.ok(m.text.length>50);assert.ok(m.when.length);assert.ok(m.sourcePattern);}
});
test('hook subprocess returns valid JSON and fails open for bad stdin',t=>{
  const d=fixture(t), script=fileURLToPath(new URL('../scripts/router.mjs',import.meta.url));
  const env={...process.env,XDG_CACHE_HOME:d};
  let r=spawnSync(process.execPath,[script],{input:JSON.stringify(event({conversationId:randomUUID()})),encoding:'utf8',env});
  assert.equal(r.status,0);assert.equal(r.stderr,'');assert.deepEqual(ids(JSON.parse(r.stdout)),['intent-request']);
  r=spawnSync(process.execPath,[script],{input:'bad',encoding:'utf8',env});assert.deepEqual(JSON.parse(r.stdout),{});
  r=spawnSync(process.execPath,[script,'--report'],{encoding:'utf8',env});assert.ok(JSON.parse(r.stdout).length);
});
test('directory lock prevents duplicate injection if another hook holds it',t=>{
  let d=fixture(t);start(d);const dir=path.join(d,fs.readdirSync(d)[0]);
  fs.writeFileSync(path.join(dir,'lock'),'');assert.deepEqual(route(event({invocationNum:2}),d),{});
  fs.unlinkSync(path.join(dir,'lock'));assert.ok(report(d).length);
});
