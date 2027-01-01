// Explicit, read-only host transcript receipt check. Only recognizes full,
// checksum-matched plugin pages in host system-message records. Never reads
// or exports model thinking, external system instructions, tool arguments,
// raw content, or other conversations. A host record is not a provider receipt.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {reviewedFull} from './full-prompt.mjs';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
export function hostReceipts(row,file,base){
 const p=path.resolve(file),tail=p.split(path.sep).slice(-5);
 const id=tail[1];
 if(tail[0]!=='brain'||!/^[a-f0-9-]{36}$/i.test(id??'')||tail[2]!=='.system_generated'||tail[3]!=='logs'||tail[4]!=='transcript.jsonl'||sha(id).slice(0,12)!==row.session)throw Error('Host log does not match the selected conversation.');
 const st=fs.lstatSync(p);if(!st.isFile()||st.size>64*1024*1024)throw Error('Expected regular transcript up to 64 MiB.');
 const wanted=new Map(),e=row.efficacy;
 for(const x of [...e.baseline,...e.rows]){
   if(x.delivery==='ablated-full-page'||x.delivery==='mcp-result-observed')continue;
   const page=reviewedFull(x.id,base);if(page&&page.sha256===x.sha256)wanted.set(x.id,{body:page.body,sha256:page.sha256,marker:0,full:0});
 }
 let malformed=0,systemRecords=0,modelToolCalls=0,userTurns=0,probeFound=new Set(),probeContamination=new Set();
 const probes=new Set(e.rows.map(x=>x.probeHash).filter(Boolean));
 for(const line of fs.readFileSync(p,'utf8').split('\n')){
  if(!line.trim())continue;let r;try{r=JSON.parse(line);}catch{malformed++;continue;}
  if(r.type==='USER_INPUT')userTurns++;
  if(r.type==='PLANNER_RESPONSE'&&r.source==='MODEL'){
   modelToolCalls+=Array.isArray(r.tool_calls)?r.tool_calls.length:0;
   // Only the visible assistant answer, never r.thinking. Match random
   // marker hashes; do not retain or print any marker or response content.
   if(typeof r.content==='string')for(const m of r.content.matchAll(/NEON_RECEIPT_[a-f0-9]{32}/g)){const h=sha(m[0]);if(probes.has(h))probeFound.add(h);}
  }
  if(r.type==='USER_INPUT'&&typeof r.content==='string')for(const m of r.content.matchAll(/NEON_RECEIPT_[a-f0-9]{32}/g)){const h=sha(m[0]);if(probes.has(h))probeContamination.add(h);}
  if(r.type!=='SYSTEM_MESSAGE'||r.source!=='SYSTEM_SDK'||typeof r.content!=='string')continue;
  systemRecords++;
  // Filter specific, known plugin markers only. Do not output unknown host text.
  for(const [id,v] of wanted){
   if(!r.content.includes('[Neon full method '+id+']')&&!r.content.includes('### '+id+'\n'))continue;
   v.marker++;if(r.content.includes(v.body))v.full++;
  }
 }
 const counts=new Map();for(const x of e.rows)counts.set(x.id,(counts.get(x.id)??0)+1);
 for(const x of [...e.baseline,...e.rows]){
   if(x.delivery==='ablated-full-page'||x.delivery==='mcp-result-observed')continue;
   const v=wanted.get(x.id);
   x.hostReceipt=!v?'source-unavailable':v.full>0&&(counts.get(x.id)??0)<=1?'host-logged-exact-page':v.full>0?'host-logged-page-turn-unresolved':v.marker>0?'host-marker-without-full-page':'not-visible-in-host-log';
 }
 for(const x of e.rows)if(x.probeHash)x.probeReceipt=probeFound.has(x.probeHash)&&!probeContamination.has(x.probeHash)&&modelToolCalls===0&&userTurns===1&&malformed===0?'matching-marker-in-visible-answer':'inconclusive';
 e.hostLog={systemRecords,malformed,modelToolCalls,userTurns,probeInterpretation:'A matching random marker without tool calls in a fresh test proves marker availability in the answer, not that the whole page was read or used.',interpretation:'Only exact plugin page content in matching host system-message records counts. Missing record is not proof of missing model input; no provider/model acknowledgement is inferred.'};
 return row;
}
