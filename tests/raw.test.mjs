import test from 'node:test';import assert from 'node:assert/strict';
// Historical orchestration contract, only available through explicit opt-in.
process.env.NEON_ORCHESTRATION='legacy';
import {rawPool,rawResponse,expandResponse,acceptResponse,rawTool,acceptTool} from '../scripts/raw.mjs';
import {encodeQueryAsync,closeSemanticWorker,validVector} from '../scripts/semantic.mjs';import {parseKnowledgeResult,knowledgeToolName} from '../scripts/knowledge.mjs';
const base=process.env.NEON_TEST_CORPUS;
const meta=r=>JSON.parse(r.content[0].text.split('\n')[0].slice(13));
const payload=r=>JSON.parse(r.content[0].text.split('\n').at(-1));
test('raw task API has no preselected skill/goal or handcrafted query parameters; invalid selection fails closed',async()=>{
 assert.deepEqual(Object.keys(rawTool.inputSchema.properties),['task','limit']);
 for(const args of [{task:'fix bug',focus:'neon-debug'},{task:'',limit:12},{task:'fix bug',limit:40}])assert.equal((await rawResponse(args)).isError,true);
 assert.equal(acceptResponse({receipt:'a'.repeat(32),selected:[]}).isError,true);
 assert.equal(knowledgeToolName('mcp_neon-engineering_focus_neon_knowledge_raw',{}),rawTool.name);
 assert.equal(knowledgeToolName('mcp_neon-engineering_focus_neon_knowledge_accept',{}),acceptTool.name);
});
test('verified raw retrieval and exact quotation gate, empty acceptance, invalid quotes, replay protection',{skip:!base||!process.env.NEON_TEST_SEMANTIC,timeout:30000},async t=>{
 t.after(closeSemanticWorker);const task='Нужно проверить, что исправление ошибки не сломало рабочий сценарий.';const vector=await encodeQueryAsync(task);assert.ok(validVector(vector));const pool=rawPool(task,{base,vector});assert.ok(pool.ready&&pool.hits.length);const r=await rawResponse({task,limit:8},{base,vector});assert.equal(r.isError,false);const m=meta(r);const p=payload(r);assert.equal(m.sources.length,0);assert.ok(p.every(x=>x.verdict==='unverified'));assert.ok(p.length<=8);
 const t0=p[0];const fail=acceptResponse({receipt:m.receipt,selected:[{id:t0.id,part:t0.part,quote:'fabricated quote that is not present',reason:'a sufficiently long reason for a task'}]});assert.equal(fail.isError,true);
 const good=acceptResponse({receipt:m.receipt,selected:[{id:t0.id,part:t0.part,quote:t0.excerpt.slice(0,40),reason:'Example test of exact quote gate; NOT a true semantic judgment.'}]});const g=meta(good);assert.equal(good.isError,false);assert.equal(g.sources.length,1);assert.equal(g.correctness,'not-independently-verified');assert.equal(g.selectedExactlyFour,false);assert.equal(parseKnowledgeResult(good,acceptTool.name).sources.length,1);assert.equal(acceptResponse({receipt:m.receipt,selected:[]}).isError,true);
 const next=await rawResponse({task,limit:4},{base,vector});const exp=await expandResponse({receipt:meta(next).receipt,query:'verify actual runtime original failing path and unaffected control',phase:'verify'},{vector});assert.equal(exp.isError,false);assert.equal(meta(exp).sources.length,0);const empty=acceptResponse({receipt:meta(next).receipt,selected:[]});assert.equal(meta(empty).reason,'abstained');assert.equal(meta(empty).selectedExactlyFour,false);assert.equal(meta(empty).sources.length,0);
});
