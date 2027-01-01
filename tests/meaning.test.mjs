import test from 'node:test';
// Historical orchestration contract, only available through explicit opt-in.
process.env.NEON_ORCHESTRATION='legacy';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {explain,LIMITS} from '../scripts/router.mjs';
import {skills,localBody} from '../scripts/skills.mjs';
const plan={goal:'other',scope:'local',mode:'inspect'};
for(const skill of skills)test('only the requested skill is delivered — '+skill.name,()=>{
  const r=explain('продолжай',LIMITS.profile,undefined,{...plan,skills:[skill.name]});
  assert.deepEqual(r.skills.matched,[skill.name]);
  assert.deepEqual(r.steps.filter(x=>x.skill).map(x=>x.skill),[skill.name]);
  assert.ok(localBody(skill).length>40);
  if(LIMITS.profile==='deep')assert.deepEqual(r.skills.inline,[skill.name]);
});
for(const file of ['casual','fresh','unseen','check'])test('no local routing across '+file+'.tsv',()=>{
  const lines=fs.readFileSync(new URL(file+'.tsv',import.meta.url),'utf8').trim().split(/\r?\n/);
  for(const line of lines){
    const q=line.split('\t')[1];assert.ok(q);
    const r=explain(q);
    if(r.skipped){assert.match(q,/^(стоп|stop|отмена|cancel)$/i);continue;}
    assert.deepEqual(r.steps.map(s=>s.moduleId),['intent-request']);
    assert.deepEqual(r.skills.matched,[]);
    const miss=explain(q,LIMITS.profile,undefined,'missing');
    assert.equal(miss.semantic.state,'unrouted');
    assert.equal(miss.semantic.attempts,2);assert.deepEqual(miss.steps,[]);
    assert.deepEqual(miss.skills.matched,[]);
  }
});
test('same ambiguous text, four different decisions, no implicit stages',()=>{
  const q='дублирование';
  for(const [goal,ids] of [['no_skills',[]],['clarify',[]],['diagnose',['neon-debug']],['refactoring',['neon-simplify']]]){
    const r=explain(q,'deep','Проверь БД',{...plan,goal,skills:ids});
    assert.equal(r.semantic.state,'model');
    assert.deepEqual(r.steps.filter(x=>x.skill).map(x=>x.skill),ids);
    if(!ids.length)assert.deepEqual(r.steps,[]);
  }
});
test('CLI distinguishes missing, simulation and awaiting without guessing',()=>{
  const run=(...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/router.mjs',import.meta.url)),'--explain',...args,'SQL'],{encoding:'utf8'});
  for(const flags of [['--fallback'],['--profile=none'],['--simulate','{}']])assert.equal(run(...flags).status,2);
  assert.equal(JSON.parse(run().stdout).semantic.state,'awaiting');
  assert.equal(JSON.parse(run('--missing').stdout).semantic.state,'unrouted');
  assert.deepEqual(JSON.parse(run('--simulate',JSON.stringify({...plan,skills:['neon-ui']})).stdout).skills.matched,['neon-ui']);
});
test('a broad goal alone cannot smuggle an unselected quality checklist into a narrow plan',()=>{
  const r=explain('рефакторинг','deep',undefined,{...plan,goal:'comprehensive_refactoring',skills:['neon-simplify']});
  assert.deepEqual(r.skills.matched,['neon-simplify']);
  assert.ok(!r.steps.some(x=>x.moduleId==='quality-pass'));
});
test('all positive specialist plans receive the baseline first, empty plans never do',()=>{
  for(const s of skills){
    const r=explain('ещё раз',LIMITS.profile,undefined,{...plan,skills:[s.name]});
    assert.equal(r.steps[0].baseline,'neon-scope');
    assert.equal(r.steps[0].estimatedTokens,r.skills.baseline.estimatedTokens);
    assert.deepEqual(r.skills.matched,[s.name]);
  }
  for(const goal of ['clarify','no_skills']){
    const r=explain('ещё раз',LIMITS.profile,undefined,{...plan,goal,skills:[]});
    assert.equal(r.skills.baseline,null);assert.deepEqual(r.steps,[]);
  }
});
