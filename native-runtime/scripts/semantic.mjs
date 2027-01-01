// Offline multilingual E5. Never sends queries or source pages over a network.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
const dim=384;
const modelDir=()=>process.env.NEON_SEMANTIC_MODEL||path.join(os.homedir(),'.gemini','config','neon-engineering-model','e5-small-761b726');
const python=()=>process.env.NEON_SEMANTIC_PYTHON||path.join(modelDir(),'venv','bin','python');
const idxFile=path.join(root,'catalog','semantic-v1.f32');
const manifestFile=path.join(root,'catalog','semantic-v1.json');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const caches=new WeakMap();
export function semanticAvailable(){
  if(process.env.NEON_SEMANTIC_DISABLED==='1')return false;
  try{return [idxFile,manifestFile,path.join(root,'catalog','semantic-docs-v1.f32'),path.join(root,'catalog','semantic-docs-v1.json'),python(),path.join(modelDir(),'tokenizer.json'),path.join(modelDir(),'onnx','model_quantized.onnx')].every(f=>fs.statSync(f).isFile());}catch{return false;}
}
export function semanticIndex(rows,commit){
  if(caches.has(rows))return caches.get(rows);
  try{
    const m=JSON.parse(fs.readFileSync(manifestFile,'utf8'));const b=fs.readFileSync(idxFile);
    const rowHash=sha(rows.map(r=>`${r.id}/${r.part}`).join('\n'));
    if(m.commit!==commit||m.rows!==rows.length||m.dim!==dim||m.rowHash!==rowHash||m.sha256!==sha(b)||b.length!==rows.length*dim*4)throw Error('semantic-index-integrity');
    const f=new Float32Array(b.buffer,b.byteOffset,b.byteLength/4);
    caches.set(rows,f);return f;
  }catch{caches.set(rows,null);return null;}
}
export function validVector(v){return (Array.isArray(v)||v instanceof Float32Array)&&v.length===dim&&Array.from(v).every(Number.isFinite)&&Math.abs(Array.from(v).reduce((a,b)=>a+b*b,0)-1)<0.02;}
export function encodeQuery(query,{timeout=8000}={}){
  if(!semanticAvailable())return null;
  try{
    const p=spawnSync(python(),[path.join(root,'scripts','semantic.py'),modelDir()],{input:JSON.stringify(query)+'\n',encoding:'utf8',timeout,maxBuffer:64000,windowsHide:true,env:{...process.env,TOKENIZERS_PARALLELISM:'false'}});
    if(p.status!==0)return null;
    const v=JSON.parse(p.stdout.trim());return validVector(v)?v:null;
  }catch{return null;}
}
// Single local process, multiple queries on stdin; no scratch query file.
export function encodeQueries(queries,{timeout=3200}={}){
 if(!semanticAvailable()||!Array.isArray(queries)||!queries.length||queries.length>6||queries.some(q=>typeof q!=='string'||!q.length||q.length>2000))return [];
 try{
  const p=spawnSync(python(),[path.join(root,'scripts','semantic.py'),modelDir()],{input:queries.map(q=>JSON.stringify(q)).join('\n')+'\n',encoding:'utf8',timeout,maxBuffer:160000,windowsHide:true,env:{...process.env,TOKENIZERS_PARALLELISM:'false'}});
  if(p.status!==0)return [];const v=p.stdout.trim().split('\n').map(l=>JSON.parse(l));return v.length===queries.length&&v.every(validVector)?v:[];
 }catch{return [];}
}
export function similarities(v,rows,commit){
  if(!validVector(v))return null;
  const data=semanticIndex(rows,commit);if(!data)return null;
  const out=new Float32Array(rows.length);
  for(let i=0;i<rows.length;i++){let s=0;const start=i*dim;for(let j=0;j<dim;j++)s+=v[j]*data[start+j];out[i]=s;}
  return out;
}
// A single long-lived encoder per MCP server avoids reloading 112 MiB for
// every phase. The server processes requests serially. Hooks never launch it.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
let worker=null,pending=null;
export function closeSemanticWorker(){
  const child=worker;worker=null;if(pending){pending.finish(null);}if(child){try{child.stdin.end();child.kill();}catch{}}
}
export function encodeQueryAsync(query,{timeout=8000}={}){
  if(!semanticAvailable())return Promise.resolve(null);
  if(pending)return Promise.resolve(null);
  try{
    if(!worker){
      const child=spawn(python(),[path.join(root,'scripts','semantic.py'),modelDir()],{stdio:['pipe','pipe','ignore'],env:{...process.env,TOKENIZERS_PARALLELISM:'false'},windowsHide:true});worker=child;
      const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
      lines.on('line',line=>{if(worker!==child||!pending)return;try{const v=JSON.parse(line);pending.finish(validVector(v)?v:null);}catch{pending.finish(null);}});
      child.on('error',()=>{if(worker===child)closeSemanticWorker();});
      child.stdin.on('error',()=>{if(worker===child)closeSemanticWorker();});
      child.on('exit',()=>{if(worker===child)closeSemanticWorker();});
    }
    return new Promise(resolve=>{
      const timer=setTimeout(()=>closeSemanticWorker(),timeout);pending={finish(v){clearTimeout(timer);pending=null;resolve(v);}};
      worker.stdin.write(JSON.stringify(query)+'\n');
    });
  }catch{closeSemanticWorker();return Promise.resolve(null);}
}
const docCaches=new WeakMap();
export function docIndex(docs,commit){
 if(docCaches.has(docs))return docCaches.get(docs);
 try{const m=JSON.parse(fs.readFileSync(path.join(root,'catalog','semantic-docs-v1.json'),'utf8'));const b=fs.readFileSync(path.join(root,'catalog','semantic-docs-v1.f32'));if(m.commit!==commit||m.rows!==docs.length||m.dim!==dim||m.rowHash!==sha(docs.map(x=>x.id).join('\n'))||m.sha256!==sha(b)||b.length!==docs.length*dim*4)throw Error('metadata-index-integrity');const f=new Float32Array(b.buffer,b.byteOffset,b.byteLength/4);docCaches.set(docs,f);return f;}catch{docCaches.set(docs,null);return null;}
}
export function documentSimilarities(v,docs,commit){if(!validVector(v))return null;const data=docIndex(docs,commit);if(!data)return null;const out=new Map();for(let i=0;i<docs.length;i++){let s=0;for(let j=0;j<dim;j++)s+=v[j]*data[i*dim+j];out.set(docs[i].id,s);}return out;}
