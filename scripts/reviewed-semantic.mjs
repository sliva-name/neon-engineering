// Dense retrieval over complete compatibility-reviewed adapted method text and
// applicability metadata. Pinned vectors are data, never instructions.
import fs from 'node:fs';import crypto from 'node:crypto';
import {validVector} from './semantic.mjs';import {commit} from './knowledge.mjs';
const resource=name=>new URL('../catalog/'+name,import.meta.url);
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
let cache;
function load(){
 if(cache!==undefined)return cache;
 try{
  const m=JSON.parse(fs.readFileSync(resource('semantic-reviewed-v1.json'),'utf8'));
  const bytes=fs.readFileSync(resource('semantic-reviewed-v1.f32'));
  const audit=JSON.parse(fs.readFileSync(resource('compatibility-audit.json'),'utf8'));
  const expected=new Map(audit.rows.filter(x=>x.layer==='manual').map(x=>[x.id,x.adaptedSha256]));
  if(m.schema!==1||m.commit!==commit||audit.commit!==commit||m.dim!==384||m.manualPages!==expected.size||!Array.isArray(m.rows)||m.rows.length>2000||m.rows.length*384*4!==bytes.length||m.sha256!==sha(bytes)||m.rowHash!==sha(m.rows.map(r=>`${r.id}/${r.part}/${r.sha256}`).join('\n')))throw Error('reviewed-index-integrity');
  const seen=new Set(),counts=new Map();
  for(const r of m.rows){const key=r.id+'/'+r.part;if(!expected.has(r.id)||r.sha256!==expected.get(r.id)||!Number.isInteger(r.part)||r.part<0||r.part>200||seen.has(key))throw Error('reviewed-row');seen.add(key);counts.set(r.id,(counts.get(r.id)??0)+1);}
  for(const id of expected.keys())if(!seen.has(id+'/0')||(counts.get(id)??0)<2)throw Error('reviewed-coverage');
  const data=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);cache={m,data};return cache;
 }catch{cache=null;return cache;}
}
export function reviewedSemanticStatus(){const x=load();return {ready:Boolean(x),pages:x?.m.manualPages??0,rows:x?.m.rows.length??0};}
export function reviewedSimilarities(vector,include){
 if(!validVector(vector))return null;const idx=load();if(!idx)return null;const allowed=include?new Set(include):null;const scores=new Map();
 for(const [i,r] of idx.m.rows.entries()){if(allowed&&!allowed.has(r.id))continue;let dot=0;for(let j=0;j<384;j++)dot+=vector[j]*idx.data[i*384+j];if(!Number.isFinite(dot))return null;const v=scores.get(r.id)??{condition:-1,body:-1};if(r.part===0)v.condition=dot;else v.body=Math.max(v.body,dot);scores.set(r.id,v);}
 return scores;
}
