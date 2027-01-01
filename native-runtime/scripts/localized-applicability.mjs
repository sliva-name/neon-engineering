// Reviewed translations are only retrieval metadata. Do not inject them as
// instructions or infer authorization from a matching phrase.
import fs from 'node:fs';import crypto from 'node:crypto';import {validVector} from './semantic.mjs';import {commit} from './knowledge.mjs';
const file=name=>new URL('../catalog/'+name,import.meta.url),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
let cached;
function load(){
 if(cached!==undefined)return cached;
 try {
  const b=fs.readFileSync(file('localized-applicability.json')),l=JSON.parse(b),m=JSON.parse(fs.readFileSync(file('semantic-localized-ru-v1.json'))),v=fs.readFileSync(file('semantic-localized-ru-v1.f32'));
  const r=JSON.parse(fs.readFileSync(file('full-prompt-review.json'))).dynamic.filter(x=>x.manual),a=JSON.parse(fs.readFileSync(file('compatibility-audit.json')));
  const expected=new Map(r.map(x=>[x.id,sha(x.reason)])),adapted=new Map(a.rows.filter(x=>x.layer==='manual').map(x=>[x.id,x.adaptedSha256]));
  if(l.schema!==1||l.language!=='ru'||m.schema!==1||m.commit!==commit||a.commit!==commit||m.dim!==384||Object.keys(l.entries).length!==expected.size||m.rows.length!==expected.size||new Set(m.rows.map(x=>x.id)).size!==expected.size||m.metadataSha256!==sha(b)||m.sha256!==sha(v)||v.length!==m.rows.length*384*4)throw Error('localized metadata integrity');
  for(const x of m.rows){const e=l.entries[x.id];if(!e||!expected.has(x.id)||e.conditionSha256!==expected.get(x.id)||x.conditionSha256!==e.conditionSha256||typeof e.ru!=='string'||e.ru.length<8||e.ru.length>2000||sha(e.ru)!==x.textSha256||x.adaptedSha256!==adapted.get(x.id))throw Error('localized row integrity');}
  cached={l,m,v:new Float32Array(v.buffer,v.byteOffset,v.byteLength/4)};
 }catch{cached=null;}
 return cached;
}
export function localizedStatus(){const x=load();return {ready:Boolean(x),pages:x?.m.rows.length??0};}
export function localizedCondition(id){return load()?.l.entries[id]?.ru??null;}
export function localizedSimilarities(vector,include){
 if(!validVector(vector))return null;const idx=load();if(!idx)return null;
 const allowed=include?new Set(include):null,out=new Map();
 for(const [i,r] of idx.m.rows.entries()){if(allowed&&!allowed.has(r.id))continue;let dot=0;for(let j=0;j<384;j++)dot+=vector[j]*idx.v[i*384+j];if(!Number.isFinite(dot))return null;out.set(r.id,dot);}
 return out;
}
