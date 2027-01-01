import test from 'node:test';import assert from 'node:assert/strict';
// Historical orchestration contract, only available through explicit opt-in.
process.env.NEON_ORCHESTRATION='legacy';
import {validVector,semanticAvailable,encodeQueryAsync,closeSemanticWorker} from '../scripts/semantic.mjs';
import {searchKnowledge} from '../scripts/knowledge.mjs';
test('embedding accepts only finite normalized vectors with pinned dimension',()=>{
 const v=new Float32Array(384);v[0]=1;assert.equal(validVector(v),true);assert.equal(validVector([1]),false);v[1]=Infinity;assert.equal(validVector(v),false);v[1]=1;assert.equal(validVector(v),false);
});
test('explicitly disabled dense model uses honest lexical fallback readiness',()=>{
 const old=process.env.NEON_SEMANTIC_DISABLED;process.env.NEON_SEMANTIC_DISABLED='1';assert.equal(semanticAvailable(),false);if(old===undefined)delete process.env.NEON_SEMANTIC_DISABLED;else process.env.NEON_SEMANTIC_DISABLED=old;
});
test('actual local multilingual model and repeat query worker', {skip:!process.env.NEON_TEST_SEMANTIC,timeout:30000},async t=>{
 t.after(closeSemanticWorker);assert.equal(semanticAvailable(),true);
 const a=await encodeQueryAsync('Исправь только ошибку, не добавляй лишние абстракции');const b=await encodeQueryAsync('Fix only the bug, avoid adding unnecessary abstractions');assert.ok(validVector(a));assert.ok(validVector(b));const similarity=a.reduce((s,x,i)=>s+x*b[i],0);assert.ok(similarity>.70);
 const hits=searchKnowledge('Исправь только ошибку, не добавляй лишние абстракции',{phase:'edit',scope:'all',limit:8,queryVector:a});assert.equal(hits.ranking,'hybrid-e5');assert.equal(hits.metadata,true);assert.ok(hits.hits.length);assert.equal(new Set(hits.hits.map(x=>x.id)).size,hits.hits.length);
});
