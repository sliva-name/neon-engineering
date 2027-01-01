import test from 'node:test';
// Historical orchestration contract, only available through explicit opt-in.
process.env.NEON_ORCHESTRATION='legacy';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {explain,route,report,LIMITS} from '../scripts/router.mjs';
import {parseIntent,intentTool} from '../scripts/intent.mjs';
import {estimate} from '../scripts/budget.mjs';

const six=['neon-review','neon-triage','neon-simplify','neon-architecture','neon-verify','neon-performance'];
const broad={skills:six,goal:'comprehensive_refactoring',mode:'change',scope:'repository'};
const cases=JSON.parse(fs.readFileSync(new URL('../validation/field.json',import.meta.url)));
const inspect=q=>{
  const first=explain(q,'deep'),r=explain(q,'deep',undefined,'missing');
  return [first.semantic.state,r.work.readOnly,r.skills.matched];
};
function session(t,q='Порефактори весь код'){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'neon-field-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let i=0;
  const send=(hookEventName,args={})=>route({conversationId:'a',lastUserInput:q,initialNumSteps:10,hookEventName,...args},dir);
  const post=(name,args,extra={})=>send('PostToolUse',{toolCall:{name,args},...extra});
  const get=()=>report(dir)[0];
  const choose=a=>post('mcp_neon-engineering_focus_neon_intent',a);
  const pre=()=>{
    const steps=send('PreInvocation',{invocationNum:i++}).injectSteps||[];
    assert.equal(get().budget.lastInvocation,steps.reduce((n,x)=>n+estimate(x.systemMessage.systemMessage),0));
    assert.ok(steps.length<=LIMITS.maxModules&&get().budget.lastInvocation<=LIMITS.perInvocation);
    return steps.map(x=>x.systemMessage.metadata);
  };
  return {dir,pre,get,post,choose,send};
}
test('field sample: whitespace changes in prose do not change gate, permission or skills',()=>{
  assert.equal(cases.length,16);
  for(const {title} of cases){
    for(const ws of ['  ','\t','\u00a0','\n'])assert.deepEqual(inspect(title.replaceAll(' ',ws)),inspect(title),title);
  }
});
test('read-only survives whitespace variation and an incorrect change plan',()=>{
  for(const ws of ['  ','\t','\u00a0','\n']){
    for(const optOut of ['без правок','не меняй файлы','только анализ','do not edit','read only']){
      const q='Порефактори весь код, '+optOut.replaceAll(' ',ws);
      assert.equal(explain(q,'deep',undefined,broad).semantic.effectiveMode,'inspect',q);
    }
  }
});
test('all prompts stay unclassified and read-only before a validated model choice',()=>{
  for(const q of ['Подумай, как исправить ошибку','Отмени рефакторинг','Запрос на оценку: «Исправь ошибку в API»','Debug build hangs on exit','Исправь ошибку в API','Review this diff and fix actionable bugs','Build the app','Порефактори весь код','БД']){
    const r=explain(q);
    assert.ok(r.work.readOnly);assert.equal(r.semantic.state,'awaiting');assert.deepEqual(r.skills.matched,[]);
  }
});
test('semantic vetoes survive subsequent calls, SQL observations and reordered lists',t=>{
  for(const exclude of [['neon-db','neon-api'],['neon-ui','neon-api','neon-db']]){
    const f=session(t,'Проверь проект с прежними ограничениями');f.pre();
    f.choose({...broad,skills:['neon-review'],exclude});
    f.post('read_file',{Path:'db/query.sql'});f.pre();
    f.choose({...broad,skills:[...exclude,'neon-review']});f.pre();
    assert.deepEqual(f.get().skills.matched,['neon-review']);
    assert.deepEqual(f.get().semantic.filtered,exclude);
  }
});
test('a quoted prohibition cannot silently delete the chosen skill',()=>{
  const q='В логах написано «без тестов, не трогай БД». Проверь запросы и тесты.';
  const skills=['neon-verify','neon-db'];
  const r=explain(q,'deep',undefined,{...broad,mode:'inspect',skills});
  assert.deepEqual(r.semantic.required,skills);
  assert.deepEqual(r.routing.excluded,[]);
});
test('an opted-out domain never selects unrelated verification',()=>{
  const r=explain('Проверь проект, не проверяй API','deep',undefined,
    {...broad,skills:['neon-review'],exclude:['neon-api']});
  assert.deepEqual(r.semantic.required,['neon-review']);
  assert.deepEqual(r.routing.excluded,['neon-api']);
});
test('clarification between two classification calls cannot reset read-only',t=>{
  const f=session(t);f.pre();f.choose({...broad,mode:'inspect'});f.pre();
  f.choose({goal:'clarify',scope:'repository',mode:'inspect',skills:[]});f.pre();f.choose(broad);f.pre();
  assert.ok(f.get().work.readOnly);
});
test('reordered objective sets do not consume a revision or clear progress',t=>{
  const f=session(t);f.pre();f.choose({...broad,skills:six,exclude:['neon-workflow','neon-ui']});f.pre();
  f.post('mcp_neon-engineering_focus_neon_status',{done:['neon-review'],blocked:[]});
  f.choose({...broad,skills:[...six].reverse(),exclude:['neon-ui','neon-workflow']});
  assert.equal(f.get().semantic.revision,1);assert.deepEqual(f.get().semantic.claimed,['neon-review']);assert.deepEqual(f.get().semantic.done,[]);
});
test('all goals, modes and scopes require an explicit choice, and exclusions never add a skill',()=>{
  const defs=intentTool.inputSchema.properties;
  for(const goal of defs.goal.enum)for(const mode of defs.mode.enum)for(const scope of defs.scope.enum){
    const empty=['clarify','no_skills'].includes(goal);
    assert.equal(parseIntent({goal,scope,mode}),null);
    const value=parseIntent({goal,scope,mode,skills:empty?[]:['neon-api']});
    if(empty&&mode!=='inspect'){assert.equal(value,null);continue;}
    assert.ok(value);
    if(!empty){
      assert.equal(parseIntent({...value,exclude:['neon-api']}),null);
      const r=explain('Дублирование и SQL','deep',undefined,value);
      assert.deepEqual(r.skills.matched,['neon-api']);
    }
  }
});
test('all observed states respect limits across profile-specific long event sequences',t=>{
  const f=session(t);f.pre();const skills=intentTool.inputSchema.properties.skills.items.enum;
  f.choose({...broad,skills});
  const events=[['read_file',{Path:'src/App.tsx'}],['run_command',{CommandLine:'git diff'}],['read_file',{Path:'db/query.sql'}],['edit_file',{Path:'src/index.js'}],['run_command',{CommandLine:'npm test'}]];
  let seed=601,consumed=0;
  for(let i=0;i<32;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const [name,args]=events[seed%events.length];
    f.post(name,args,seed%7===0?{error:'failed'}:{});f.pre();
    const r=f.get();assert.ok(r.estimatedTokens>=consumed&&r.estimatedTokens<=LIMITS.perConversation);consumed=r.estimatedTokens;
    assert.ok(r.semantic.required.every(n=>r.semantic.open.includes(n)));
  }
});
test('local preservation constraints do not veto specifically authorized fixes',()=>{
  const plan={goal:'refactoring',scope:'local',mode:'change',skills:['neon-simplify']};
  for(const q of ['Поправь одно условие в обработчике, остальной рабочий код не трогай.','Убери случайное округление цены, но не меняй архитектуру расчётов.','Исправь обработку даты, не меняй существующий публичный интерфейс.','Обнови одну библиотеку, остальные зависимости пока не трогай.','Fix the null crash, do not edit the config.','Fix the parser without changes to the HTTP API.'])assert.equal(explain(q,'deep',undefined,plan).semantic.effectiveMode,'change',q);
  for(const q of ['Порефактори весь код, не меняй код.','Посмотри, ничего не трогай.','Fix the bug but do not edit.','Review, without any changes.','Только анализ, не редактируй файлы.'])assert.equal(explain(q,'deep',undefined,plan).semantic.effectiveMode,'inspect',q);
});
