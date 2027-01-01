import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {route,report} from '../scripts/router.mjs';
import {classify,consultation} from '../scripts/guided.mjs';
import {receiveIntent,parseIntent} from '../scripts/intent.mjs';
import {estimate} from '../scripts/budget.mjs';
import {methodIds} from '../scripts/coverage.mjs';
import {skills} from '../scripts/skills.mjs';

process.env.NEON_INTENT_MODE='guided';
delete process.env.NEON_ORCHESTRATION;
const name='mcp_neon-engineering_focus_neon_intent';
const args={goal:'audit',mode:'inspect',scope:'local',skills:['neon-api','neon-db'],methods:['api-unknown-outcome','db-commit-ambiguity'],output:'json'};
const session=t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'neon-guided-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let q='Проведи аудит контракта API после COMMIT и timeout. Только анализ. Ответ только JSON. private-needle';
  return {fire:(hookEventName,data={})=>route({conversationId:'main',rootConversationId:'main',lastUserInput:q,hookEventName,...data},dir),
    current:()=>report(dir)[0],next:text=>{q=text;}};
};
test('guided triggers and output constraints are independent of method selection',()=>{
  for(const [q,task,format,hint] of [
    ['Аудит agents ↔ core, протокол CDC. Ответ одной таблицей Markdown.','integrity','table','architecture-stream-repair'],
    ['Review API contract after timeout. Output JSON only','integrity','json','api-unknown-outcome'],
    ['Проверь вывод о производительности сервиса. Ответь кратко','performance','brief','performance-phase-cost'],
    ['Проведи аудит миграции PostgreSQL. Ровно три нумерованных пункта.','integrity','list','db-migration-compatibility'],
    ['Перепроверь спорный дефект в коде','diagnose','native','triage-rank-defects'],
    ['Refactor this service. Return only the diff','change','patch','simplify-equivalence']
  ]){
    const r=classify(q,{});assert.equal(r.task,task);assert.equal(r.format,format);assert.ok(r.hints.includes(hint));
  }
});
test('chat, explanation, prohibitions, subagents and cancelled work stay out of routing',t=>{
  for(const q of ['привет','Что такое аудит контракта API?','Переведи: review this code','Проведи аудит кода без инструментов','Review this code. Do not call tools.','No MCP. Fix this bug','Объясни термин «миграция»','Review a restaurant'])
    assert.equal(classify(q,{}),null,q);
  assert.equal(classify('Review code',{role:'subagent'}),null);
  const f=session(t);f.next('стоп');assert.deepEqual(f.fire('PreInvocation',{invocationNum:0}),{});
});
test('single hook, real MCP stdio, exact result, private report, scope and nonblocking finish',t=>{
  const f=session(t),pre=invocationNum=>f.fire('PreInvocation',{invocationNum});
  const first=pre(0).injectSteps;
  assert.equal(first[0].systemMessage.metadata.moduleId,'guided-intent');
  assert.match(first[0].systemMessage.systemMessage,/output=json/);
  assert.match(first[0].systemMessage.systemMessage,/toolSummary/);
  assert.ok(!JSON.stringify(first).includes('private-needle'));
  const server=fileURLToPath(new URL('../scripts/focus-server.mjs',import.meta.url));
  const req={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'neon_intent',arguments:{...args,toolSummary:'private-needle'}}};
  const run=spawnSync(process.execPath,[server],{input:JSON.stringify(req)+'\n',encoding:'utf8',timeout:5000});
  assert.equal(run.status,0);
  const result=JSON.parse(run.stdout).result;assert.equal(result.isError,false);
  const body=result.content[0].text;
  assert.match(body,/Reconcile job ID/);assert.match(body,/disconnect before commit/);assert.match(body,/Return valid JSON/);
  const toolCall={name,args,id:'roundtrip'};
  f.fire('PreToolUse',{toolCall});f.fire('PostToolUse',{toolCall,result});
  f.fire('PostToolUse',{toolCall,result});
  assert.ok(!(pre(1).injectSteps??[]).some(x=>x.systemMessage.metadata.moduleId==='guided-intent'));
  assert.equal(f.fire('PreToolUse',{toolCall:{name:'write_file',args:{Path:'x'}}}).decision,'deny');
  assert.deepEqual(f.fire('Stop',{terminationReason:'NO_TOOL_CALL'}),{});
  const r=f.current();assert.equal(r.trace.post,1);assert.equal(r.guidance.result,'exact-mcp-body');
  assert.deepEqual(r.guidance.methods,args.methods);assert.equal(r.guidance.output,'json');
  assert.equal(r.semantic.coverage.find(x=>x.id==='db-commit-ambiguity').state,'open');
  assert.ok(!JSON.stringify(r).includes('private-needle'));
  f.next('Проверь производительность сервиса. Ответ таблицей Markdown.');
  assert.equal(pre(0).injectSteps[0].systemMessage.metadata.format,'table');assert.equal(f.current().trace.post,0);
});
test('omission, errors and truncated responses cannot prove delivery or force Stop',t=>{
  for(const result of [null,'accepted',consultation(parseIntent(args)).text.slice(0,-5),{isError:true}]){
    const f=session(t);f.fire('PreInvocation',{invocationNum:0});
    if(result)f.fire('PostToolUse',{toolCall:{name,args},result});
    const again=f.fire('PreInvocation',{invocationNum:1});
    assert.ok(!(again.injectSteps??[]).some(x=>x.systemMessage.metadata.moduleId==='guided-intent'));
    assert.deepEqual(f.fire('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true}),{});
    const row=f.current();assert.notEqual(row.guidance.result,'exact-mcp-body');
    assert.equal(row.semantic.attempts,1);assert.equal(row.trace.post,result?1:0);
  }
});
test('owner and output validation, bounded content, no calls for empty plans',()=>{
  assert.equal(parseIntent({...args,output:'raw prose'}),null);
  const partial=receiveIntent({...args,focus:['cross-contract']});
  assert.deepEqual(partial.skipped,['focus']);assert.deepEqual(partial.value.methods,args.methods);
  const all=parseIntent({...args,skills:skills.map(s=>s.name),methods:methodIds});
  const c=consultation(all);assert.ok(estimate(c.text)<=1050);assert.ok(c.methods.length<=4);
  assert.equal(consultation(parseIntent({goal:'no_skills',scope:'local',mode:'inspect',skills:[]})),null);
});

test('a skipped consultation still receives the intended method and output rule with no fake MCP delivery',t=>{
  const f=session(t);f.next('Проверь вывод о производительности сервиса. Ответ одной таблицей Markdown.');
  const first=f.fire('PreInvocation',{invocationNum:0}).injectSteps[0].systemMessage.systemMessage;
  assert.match(first,/Split elapsed time into transport, queue, preparation and execution/);
  assert.match(first,/exactly one data row per claim/);
  assert.deepEqual(f.fire('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true,executionNum:0,continuationActive:false}),{});
  const r=f.current();assert.equal(r.guidance.hookCheck,'performance-phase-cost');
  assert.equal(r.trace.post,0);assert.equal(r.guidance.result,undefined);assert.equal(r.semantic.reason,'no-model-choice');
});
