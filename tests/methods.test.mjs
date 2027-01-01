import test from 'node:test';
// Historical orchestration contract, only available through explicit opt-in.
process.env.NEON_ORCHESTRATION='legacy';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {skills} from '../scripts/skills.mjs';
import {methodIds,catalog,tasks,checkIds} from '../scripts/coverage.mjs';
import {methods} from '../scripts/methods.mjs';
import {parseIntent,parseStatus,semanticCall} from '../scripts/intent.mjs';
import {estimate} from '../scripts/budget.mjs';
import {report,route,LIMITS} from '../scripts/router.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const json=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const plan=(owner,methods=[])=>({goal:'audit',mode:'inspect',scope:'local',skills:[owner],methods});
function setup(t,query='Inspect this change'){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'neon-methods-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let i=0;
  const event=(hookEventName,data)=>route({conversationId:'method',lastUserInput:query,hookEventName,...data},dir);
  const post=(name,args,result='')=>event('PostToolUse',{toolCall:{name,args},result});
  const pre=()=>{
    const r=event('PreInvocation',{invocationNum:i++}).injectSteps||[];
    assert.ok(r.length<=LIMITS.maxModules);
    assert.ok(r.reduce((n,x)=>n+estimate(x.systemMessage.systemMessage),0)<=LIMITS.perInvocation);
    return r.map(x=>x.systemMessage);
  };
  pre();
  const drain=(count=12)=>Array.from({length:count},pre).flat();
  return {pre,post,drain,choose:p=>post('mcp_neon-engineering_focus_neon_intent',p),
    snap:p=>post('mcp_neon-engineering_focus_neon_status',p),get:()=>report(dir)[0]};
}
test('every page is accounted for, with valid bidirectional links and stable IDs',()=>{
  const {sources,report:r}=json('catalog/actions.json');
  const idx=json('catalog/index.json');
  assert.equal(idx.report.commit,r.commit);assert.equal(sources.length,idx.entries.length);
  assert.equal(r.procedures,checkIds.length);assert.equal(r.optional,methodIds.length);
  const all=catalog();
  assert.equal(new Set(checkIds).size,checkIds.length);
  assert.equal(new Set(all.map(x=>x.text)).size,all.length);
  for(const [i,s] of sources.entries()){
    assert.equal(s.id,i);
    assert.ok(['linked','platform','reference','outside'].includes(s.status));
    assert.equal(s.status==='linked',s.checks.length>0);
    assert.deepEqual(s.checks,all.filter(x=>x.refs.includes(i)).map(m=>m.id));
  }
  for(const r of all){
    assert.ok(skills.some(k=>k.name===r.owner));
    for(const n of r.refs)assert.ok(sources[n].checks.includes(r.id));
  }
});
test('all optional methods require explicit selection of both the owner and the action',()=>{
  for(const m of methods){
    assert.ok(m.id.startsWith(m.owner.slice(5)+'-'));
    const p=parseIntent(plan(m.owner,[m.id]));
    assert.ok(p);assert.ok(tasks(p).some(x=>x.id===m.id));
    assert.ok(!tasks(parseIntent(plan(m.owner))).some(x=>x.id===m.id));
    assert.equal(parseIntent(plan(skills.find(x=>x.name!==m.owner).name,[m.id])),null);
    assert.equal(parseIntent({...p,exclude:[m.owner]}),null);
    assert.equal(parseIntent(plan(m.owner,[m.id,m.id])),null);
    assert.equal(parseIntent({...p,goal:'clarify',skills:[]}),null);
    assert.ok(tasks({...p,mode:'plan'}).every(r=>r.need==='plan'));
  }
  assert.equal(parseIntent(plan('neon-api',['../../outside'])),null);
});
for(const {name} of skills)test('scoped delivery for '+name,t=>{
  const f=setup(t,'debug-late-cancel api-unknown-outcome SQL');
  const ids=methods.filter(m=>m.owner===name).map(m=>m.id);
  assert.ok(ids.length>0);
  f.choose(plan(name,ids));
  const delivered=f.drain().flatMap(x=>x.metadata.checks||[]);
  const row=f.get();
  assert.deepEqual(row.semantic.selectedMethods,ids);
  assert.equal(new Set(delivered).size,delivered.length);
  assert.deepEqual(row.skills.matched,[name]);
  assert.deepEqual(row.semantic.optionalMethods,[]);
  assert.deepEqual(row.semantic.coverage.filter(c=>!c.delivered).map(c=>'check:'+c.id).sort(),row.pending.filter(x=>x.module.startsWith('check:')).map(x=>x.module).sort());
  if(LIMITS.profile==='deep')for(const id of ids)assert.ok(delivered.includes(id),id);
  assert.ok(row.estimatedTokens<=LIMITS.perConversation);
});
test('reassessment lists options without silently expanding, excludes old vetoes and clears old snapshots',t=>{
  const f=setup(t);const q=plan('neon-api');
  f.choose({...q,exclude:['neon-db']});f.drain(3);
  f.post('read_file',{Path:'src/example' },'source');
  const msgs=f.drain(2);
  assert.ok(msgs.some(x=>x.metadata.moduleId==='semantic-recheck'));
  assert.ok(!f.get().semantic.deliveredChecks.includes('api-unknown-outcome'));
  f.snap({done:q.skills,blocked:[],checked:['compatibility']});
  assert.deepEqual(f.get().semantic.done,q.skills);
  f.choose({...q,skills:['neon-api','neon-db'],methods:['api-unknown-outcome','db-batch']});
  f.drain(2);const s=f.get().semantic;
  assert.deepEqual(s.selectedMethods,['api-unknown-outcome']);
  assert.deepEqual(s.done,[]);assert.deepEqual(s.observedEvidence,[]);
  assert.ok(!s.coverage.some(c=>c.id==='db-batch'));
});
test('an optional action cannot be closed with a core-only report',t=>{
  const f=setup(t);
  const q=plan('neon-api',['api-unknown-outcome']);f.choose(q);f.drain(3);
  f.post('read_file',{Path:'src/example'},'source');
  f.snap({done:q.skills,blocked:[],checked:['compatibility']});
  assert.deepEqual(f.get().semantic.open,q.skills);
  f.snap({done:q.skills,blocked:[],checked:['compatibility',...q.methods]});
  assert.deepEqual(f.get().semantic.open,[]);
});
test('full schema including lazy MCP arguments fits the parser without accepting foreign IDs',()=>{
  const p={...plan('neon-api',methodIds),skills:skills.map(s=>s.name)};
  const lazy={ToolName:'neon_intent',ServerName:'neon-engineering_focus',Arguments:JSON.stringify(p)};
  assert.deepEqual(semanticCall('call_mcp_tool',lazy).value,parseIntent(p));
  assert.equal(parseStatus({done:p.skills,blocked:[],checked:['unknown']}),null);
  const cli=spawnSync(process.execPath,[path.join(root,'scripts/router.mjs'),'--methods','neon-api'],{encoding:'utf8'});
  assert.equal(cli.status,0);assert.deepEqual(JSON.parse(cli.stdout),catalog().filter(r=>r.owner==='neon-api'));
});
test('task outcomes and procedure coverage remain separate, new edits invalidate both',t=>{
  const f=setup(t);const q={...plan('neon-api'),criteria:['C1','C2']};
  const snapshot={done:q.skills,blocked:[],checked:['compatibility']};
  f.choose(q);f.drain(2);f.post('read_file',{Path:'example'},'source');
  f.snap(snapshot);assert.deepEqual(f.get().semantic.open,[]);
  assert.equal(f.get().semantic.outcome,'open');
  f.snap({...snapshot,met:['C1'],unresolved:['C2']});
  assert.equal(f.get().semantic.outcome,'blocked');
  f.snap({...snapshot,met:q.criteria});
  assert.equal(f.get().semantic.outcome,'reported');
  f.post('edit_file',{});assert.deepEqual(f.get().semantic.acceptance.open,q.criteria);
  f.snap({...snapshot,met:q.criteria});assert.equal(f.get().semantic.outcome,'open');
});
test('criteria are contiguous opaque IDs, no prose or contradictory reporting',t=>{
  const q={...plan('neon-architecture'),criteria:['C1']};
  for(const criteria of [['C2'],['C1','C1'],['C1','C3'],['SECRET'],['C25']])assert.equal(parseIntent({...q,criteria}),null);
  const f=setup(t);f.choose(q);f.drain(2);
  for(const patch of [{met:['C2']},{met:['C1'],unresolved:['C1']},{met:['SECRET']}])
    f.snap({done:[],blocked:q.skills,...patch});
  assert.deepEqual(f.get().semantic.acceptance.open,['C1']);
  assert.deepEqual(f.get().semantic.blocked,[]);
  assert.ok(!JSON.stringify(f.get()).includes('SECRET'));
});
test('browser action is distinct from a generic test, and informational commands do not count as runs',t=>{
  const f=setup(t);const q=plan('neon-ui',['ui-browser-interaction']);
  f.choose(q);f.drain(3);
  f.post('run_command',{command:'node --version'},'Exit code: 0');
  assert.deepEqual(f.get().semantic.observedEvidence,[]);
  f.post('read_file',{Path:'view'},'source');
  f.post('run_command',{command:'npm test'},'1 passed');
  const status={done:q.skills,blocked:[],checked:['states',...q.methods]};
  f.snap(status);assert.deepEqual(f.get().semantic.open,q.skills);
  f.post('browser_click',{},'action observed');f.snap(status);
  assert.deepEqual(f.get().semantic.done,q.skills);
  assert.equal(f.get().semantic.outcome,'no-criteria');
});
test('even a maximally populated and impractical plan remains budget bounded',t=>{
  const f=setup(t);
  const q={...plan('neon-api',methodIds),skills:skills.map(s=>s.name),criteria:Array.from({length:24},(_,i)=>'C'+(i+1))};
  f.choose(q);f.drain(40);
  const r=f.get();assert.ok(r.estimatedTokens<=LIMITS.perConversation);
  const pending=r.semantic.coverage.filter(c=>!c.delivered);
  if(LIMITS.profile==='deep')assert.equal(pending.length,0);
  else assert.ok(pending.length);
  assert.equal(r.semantic.outcome,'open');
});
test('a clarification can identify its question, never activates coverage or a skill',t=>{
  const f=setup(t);
  const a={goal:'clarify',scope:'local',mode:'inspect',skills:[],criteria:['C1']};
  assert.ok(parseIntent(a));
  assert.equal(parseIntent({...a,goal:'no_skills'}),null);
  f.choose(a);assert.deepEqual(f.pre(),[]);
  const s=f.get().semantic;
  assert.equal(s.outcome,'inactive');assert.deepEqual(s.acceptance.open,[]);
  assert.deepEqual(s.coverage,[]);assert.deepEqual(s.required,[]);
});
test('stdio prompts for one concrete gap review, keeps clarifications inactive and chat clean',()=>{
  const p={...plan('neon-api'),criteria:['C1']};
  const calls=[p,{goal:'clarify',mode:'inspect',scope:'local',skills:[]},{goal:'no_skills',mode:'inspect',scope:'local',skills:[]}];
  const input=calls.map((args,id)=>JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name:'neon_intent',arguments:args}})).join('\n')+'\n';
  const cli=spawnSync(process.execPath,[path.join(root,'scripts/focus-server.mjs')],{input,encoding:'utf8'});
  assert.equal(cli.status,0);
  const [work,clarify,chat]=cli.stdout.trim().split('\n').map(s=>JSON.parse(s).result.content[0].text);
  assert.match(work,/Keep existing concrete checks/);assert.match(work,/Review the acceptance criteria/);
  assert.match(clarify,/one question/);assert.doesNotMatch(chat,/acceptance criteria/);
});
