import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {catalogRank,inventory} from '../scripts/catalog-route.mjs';
import {docIndex} from '../scripts/semantic.mjs';
import {commit} from '../scripts/knowledge.mjs';
import {phaseIds,observePhase,addPhasePages} from '../scripts/phase-pages.mjs';
import {limits} from '../scripts/budget.mjs';
const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'neon-catalog-'));
test.after(()=>fs.rmSync(sandbox,{recursive:true,force:true}));
process.env.NEON_NATIVE_STATE_DIR=sandbox;
process.env.NEON_SEMANTIC_MODEL=path.join(sandbox,'absent');
process.env.NEON_KNOWLEDGE_DIR=path.join(sandbox,'empty');
process.env.NEON_PROMPT_MODE='full';
const {shortlist,makeState,admit}=await import('../scripts/native-select.mjs');
test('every page is discoverable by ID; non-card hits cannot enter the direct list',()=>{
 assert.equal(inventory.length,2513);
 const available=new Set(inventory.filter(x=>x.route==='available').map(x=>x.id));
 assert.equal(available.size,290);
 for(const x of inventory){
  const r=catalogRank(x.id);
  assert.equal(r.hits[0],x.id);
  assert.ok(r.candidates.every(id=>available.has(id)));
  if(x.route==='event')assert.ok(r.events.includes(x.id));
 }
});
test('hybrid document ranking with pinned document vectors, no encoder required',()=>{
 const data=docIndex(inventory,commit);
 assert.equal(data.length,2513*384);
 for(const id of ['K0097','K1434','K0821','K0124','K0050']){
  const i=inventory.findIndex(x=>x.id===id);
  const r=catalogRank('',data.slice(384*i,384*(i+1)));
  assert.equal(r.mode,'hybrid');assert.ok(r.hits.slice(0,3).includes(id));
 }
});
test('offline lexical routing preserves reference and permission boundaries',()=>{
 const p=shortlist('K0053');assert.deepEqual(p.allowed,['K0050']);
 assert.equal(p.catalog.mode,'lexical');
 assert.deepEqual(shortlist('K0001').allowed,[]);
 assert.equal(shortlist('без инструментов K0050').skip,true);
 assert.ok(!shortlist('read-only K0094').allowed.includes('K0094'));
 const {s}=makeState('isolated','K0053');
 assert.equal(admit(s,{id:'K0050',scope:'read',evidence:['E1']}).reason,'source-integrity');
 assert.equal(admit(s,{id:'K0053',scope:'read',evidence:['E1']}).state,'blocked');
});
test('Russian tasks return relevant event IDs without offering a commit',()=>{
 const q=shortlist('Исправь ошибку и проверь регрессию');
 assert.ok(q.catalog.events.includes('K1434'));assert.ok(!q.allowed.includes('K0094'));
 const p=shortlist('Оптимизируй код и проведи рефакторинг');
 for(const id of ['K0124','K0821'])assert.ok(p.catalog.events.includes(id));
 assert.ok(shortlist('Проведи ревью изменений git diff').allowed.includes('K0832'));
});
test('observed conditions require specific host signals',()=>{
 const t={};const shell=(CommandLine,result)=>observePhase(t,{toolCall:{name:'run_command',args:{CommandLine}},result},{tool:{},result:{outcome:'passed'}});
 shell('echo 7.4.0','7.4.0');assert.deepEqual(phaseIds(t),[]);
 shell('$PSVersionTable.PSVersion.ToString()','7.4.0');assert.deepEqual(phaseIds(t),['K1148']);
 shell('$PSVersionTable.PSVersion.ToString()','5.1.19041.5600');assert.deepEqual(phaseIds(t),['K1147']);
 shell('git rev-parse --git-dir --git-common-dir','/a/.git/worktrees/dev\n/a/.git');
 assert.ok(phaseIds(t).includes('K1091'));
 assert.deepEqual(phaseIds({role:'subagent'}),['K1087','K0141']);
 observePhase(t,{toolCall:{args:{}},error:'fatal: bad revision'},{tool:{gitDiff:true},result:{failed:true}});
 assert.ok(phaseIds(t).includes('K0840'));
});
test('quality stage routing, missing source, budget, no repeated delivery',()=>{
 const q={search:false,reads:[],refactor:true,perf:true};
 const state={world:{delivered:{}},turn:{quality:q},turnNo:1,lastCost:0,consumed:0};
 const out={},budget=limits('deep');
 addPhasePages(state,budget,out);assert.deepEqual(out,{});
 assert.equal(state.turn.waitingPages[0].reason,'missing-or-unverified');
 const fake=id=>({id,body:'test fixture',group:id,sha256:'fixture'});
 addPhasePages(state,{...budget,perInvocation:1},out,fake);
 assert.equal(state.turn.waitingPages[0].reason,'budget');
 for(let i=0;i<2;i++)addPhasePages(state,budget,out,fake);
 assert.equal(out.injectSteps.length,1);
 q.search=true;q.reads=['a','b'];assert.deepEqual(phaseIds(state.turn),['K0821','K0124','K0815']);
 q.revision=1;assert.deepEqual(phaseIds(state.turn),['K1434']);
 q.green=true;assert.deepEqual(phaseIds(state.turn),[]);
});

test('reference result is visible separately and never redeemable',()=>{
 const {s,packet}=makeState('reference','K0001');
 assert.match(packet,/Separate search results/);
 assert.match(packet,/K0001/);
 assert.deepEqual(s.offered,[]);
 assert.equal(admit(s,{id:'K0001',scope:'read',evidence:['E1']}).state,'blocked');
});
