import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {route,report} from '../scripts/router.mjs';
function session(t,input='Исправь баг в расчете суммы',enabled=true){
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'neon-flow-'));
 t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
 const base=path.join(cwd,'.cache');
 let seq=0;
 const send=(hookEventName,data={})=>route({conversationId:'demo',cwd,lastUserInput:input,hookEventName,...data},base,enabled);
 const start=send('PreInvocation',{invocationNum:0});
 const pre=(Path='sum.mjs')=>send('PreToolUse',{toolCall:{name:'edit_file',args:{Path}}});
 const post=(name,args,result='ok',exitCode=0)=>send('PostToolUse',{toolCall:{id:String(++seq),name,args},result,exitCode});
 const shell=(CommandLine,result,code=0)=>post('run_command',{CommandLine},result,code);
 const change=(Path='sum.mjs')=>post('edit_file',{Path});
 const trace=()=>{post('grep_search',{Query:'sum'},'api.mjs');for(const Path of ['sum.mjs','api.mjs'])post('read_file',{Path},'source')};
 const stop=(over={})=>send('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true,executionNum:0,continuationActive:false,...over});
 return {cwd,start,send,pre,post,shell,trace,change,stop,get:()=>report(base)[0].quality};
}
test('real repository: failing regression → same test passes → review actual diff',t=>{
 const s=session(t);
 function run(program,...args){
  const r=spawnSync(program,args,{cwd:s.cwd,encoding:'utf8',env:{...process.env,NODE_TEST_CONTEXT:undefined}});
  s.shell([program,...args].join(' '),r.stdout+r.stderr,r.status);
  return r.status;
 }
 const write=(f,v)=>fs.writeFileSync(path.join(s.cwd,f),v);
 write('sum.mjs','export const sum=(a,b)=>a-b;\n');
 write('api.mjs',"export {sum as total} from './sum.mjs';\n");
 assert.equal(run('git','init','-q'),0);
 assert.equal(run('git','add','sum.mjs','api.mjs'),0);
 assert.equal(s.pre().decision,'deny');
 run('git','grep','sum');
 run('cat','sum.mjs');run('cat','api.mjs');
 assert.equal(s.pre('sum.test.mjs').decision,undefined);
 write('sum.test.mjs',"import test from 'node:test';import assert from 'node:assert/strict';import {total} from './api.mjs';test('total',()=>assert.equal(total(5,2),7));");
 s.change('sum.test.mjs');
 assert.equal(run('node','--test','sum.test.mjs'),1);
 assert.ok(s.get().red);
 assert.deepEqual(s.pre(),{});
 write('sum.mjs','export const sum=(a,b)=>a+b;\n');s.change();
 assert.equal(run('node','--test','sum.test.mjs'),0);
 run('git','diff');
 assert.deepEqual(s.get().open,[]);
 assert.deepEqual(s.stop(),{});
});
test('failed infrastructure and unrelated test do not establish red/green',t=>{
 const s=session(t);s.trace();
 s.shell('pytest','ModuleNotFoundError: foo',1);
 assert.equal(s.pre().decision,'deny');
 s.shell('pytest','AssertionError: expected 7',1);s.change();
 s.shell('pytest other.py','1 passed');
 assert.equal(s.get().paired,false);
 s.shell('pytest','1 passed');assert.ok(s.get().paired);
 s.change();assert.equal(s.get().green,false);
 s.change('sum.test.mjs');s.shell('pytest','1 passed');assert.equal(s.get().paired,false);
});
test('performance baseline and comparable benchmark required',t=>{
 const s=session(t,'Оптимизируй обработку результатов');s.trace();
 s.shell('go test ./...','ok  project  0.02s');
 assert.equal(s.pre().decision,'deny');
 s.shell('go test -bench=.','BenchmarkTest 3000 125 ns/op');
 assert.deepEqual(s.pre(),{});s.change();
 s.shell('go test -bench=Other','100 ns/op');assert.equal(s.get().benchAfter,false);
 s.shell('go test -bench=.','100 ns/op');assert.equal(s.get().benchAfter,true);
});
test('refactor requires characterization, no fake green on lint or empty suite',t=>{
 const s=session(t,'Сделай рефакторинг');s.trace();
 for(const c of ['npm run lint','echo pytest','pytest --collect-only'])s.shell(c,'1 passed');
 s.shell('pytest','0 passed');assert.equal(s.pre().decision,'deny');
 s.shell('pytest','2 passed');assert.deepEqual(s.pre(),{});
 s.change();s.shell('pytest','2 passed, 1 failed',1);assert.equal(s.get().green,false);
});
test('one continuation only and no interference on cancel',t=>{
 const s=session(t);s.change();
 assert.equal(s.stop().decision,'continue');
 s.send('PreInvocation',{invocationNum:1});
 assert.deepEqual(s.stop({executionNum:1,continuationActive:true}),{});
 const b=session(t);b.change();assert.deepEqual(b.stop({terminationReason:'USER_CANCELED'}),{});
});
test('isolated opt out and read-only tasks',t=>{
 for(const input of ['Исправь ошибку без тестов','Только анализ ошибки','Привет'])assert.equal(session(t,input).get(),undefined);
 assert.equal(session(t,'Исправь баг',false).get(),undefined);
});
test('two unrelated reads and repeated attempts cannot satisfy search hits',t=>{
 const s=session(t,'Реализуй новую обработку');
 s.shell('rg total','api.mjs:1:total\nsum.mjs:3:total');
 for(const Path of ['unrelated.mjs','other.mjs'])s.post('read_file',{Path},'text');
 assert.equal(s.pre().decision,'deny');assert.equal(s.pre().decision,'deny');
 assert.equal(s.pre().decision,'force_ask');
 s.trace();assert.equal(s.get().linkedReads,2);assert.deepEqual(s.pre(),{});
});
test('refactor and optimize a real lookup, preserve both consumers and measure',t=>{
 const s=session(t,'Рефакторинг и оптимизация поиска');
 const write=(f,v)=>fs.writeFileSync(path.join(s.cwd,f),v);
 function run(program,...args){
  const r=spawnSync(program,args,{cwd:s.cwd,encoding:'utf8',env:{...process.env,NODE_TEST_CONTEXT:undefined}});
  assert.equal(r.status,0,r.stderr+r.stdout);
  s.shell([program,...args].join(' '),r.stdout+r.stderr,r.status);
  return r.stdout;
 }
 write('package.json',JSON.stringify({scripts:{benchmark:'node bench.mjs'}}));
 write('query.mjs','export const query=(ids,rows)=>ids.map(id=>rows.find(r=>r.id===id));\n');
 write('api.mjs',"import {query} from './query.mjs';export const one=(id,r)=>query([id],r)[0];export const many=query;\n");
 write('lookup.test.mjs',`import test from 'node:test';import assert from 'node:assert/strict';import {one,many} from './api.mjs';
 const a={id:1},b={id:1},r=[a,b];test('first match retained',()=>assert.equal(one(1,r),a));
 test('order misses repeats',()=>assert.deepEqual(many([3,1,1],r),[undefined,a,a]));`);
 write('bench.mjs',`import {many} from './api.mjs';
 const ids=Array.from({length:4000},(_,i)=>i),rows=ids.map(id=>({id}));
 const start=performance.now();for(let i=0;i<3;i++)many(ids,rows);
 console.log((performance.now()-start).toFixed(2)+' ms');`);
 run('git','init','-q');run('git','add','api.mjs','query.mjs');
 run('git','grep','query');run('cat','api.mjs');run('cat','query.mjs');
 run('node','--test','lookup.test.mjs');
 const before=run('npm','run','benchmark');
 assert.deepEqual(s.pre('query.mjs'),{});
 write('query.mjs','export function query(ids,rows){const index=new Map();for(const row of rows)if(!index.has(row.id))index.set(row.id,row);return ids.map(id=>index.get(id));}\n');
 s.change('query.mjs');
 run('node','--test','lookup.test.mjs');
 const after=run('npm','run','benchmark');run('git','diff');
 t.diagnostic('lookup fixture (integer IDs) '+before.trim().split('\n').at(-1)+' → '+after.trim().split('\n').at(-1));
 assert.deepEqual(s.get().open,[]);
});
test('host JSON via configured CLI works with stdout exit suffix and native file paths',t=>{
 const s=session(t);
 const root=new URL('../',import.meta.url);
 const hook=JSON.parse(fs.readFileSync(new URL('hooks.json',root)))['neon-engineering-router'];
 let n=0;
 function event(hookEventName,name,args,result){
  const handler=hook[hookEventName][0];
  const command=(handler.hooks?.[0]??handler).command;
  assert.equal(command,'node ./scripts/router.mjs --quality');
  const input={conversationId:'cli',hookEventName,lastUserInput:'Исправь баг',cwd:s.cwd,toolCall:{id:String(n++),name,args},result,invocationNum:0};
  const r=spawnSync(process.execPath,command.split(' ').slice(1),{cwd:root,env:{...process.env,NEON_QUALITY:'1',XDG_CACHE_HOME:s.cwd},input:JSON.stringify(input),encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
 }
 assert.ok(event('PreInvocation').injectSteps.some(x=>x.systemMessage?.metadata?.source==='neon-quality'));
 const edit=()=>event('PreToolUse','edit_file',{Path:'main.py'});
 assert.equal(edit().decision,'deny');
 event('PostToolUse','run_command',{CommandLine:'rg handle'},'main.py:handle\napp.py:handle');
 for(const Path of ['app.py','main.py'])event('PostToolUse','read_file',{Path},'def handle');
 event('PostToolUse','run_command',{CommandLine:'pytest'},'AssertionError: expected 1\nCommand exited with code 1');
 assert.deepEqual(edit(),{});
});
