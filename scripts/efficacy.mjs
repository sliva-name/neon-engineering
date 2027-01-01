// Observation ledger: evaluates narrowly defined, externally visible behavior.
// It neither records prompts/results nor speculates about model attention.
// No model call, no automatic transcript access, no authority or routing change.
import fs from 'node:fs';
import {currentVerification} from './world-state.mjs';
// Lazy: normal PreToolUse/PostToolUse only update a few bounded counters.
// The 2513-row manifest is loaded on delivery/report, not on every hook.
let cachedReview;
function registry(){return cachedReview??=new Map(JSON.parse(fs.readFileSync(new URL('../catalog/compatibility-audit.json',import.meta.url),'utf8')).rows.filter(r=>r.layer).map(r=>[r.id,r]));}
const MAX_ROWS=192, MAX_OBSERVATIONS=1000000;
const bounded=n=>Math.min(MAX_OBSERVATIONS,n+1);
const facts=['reads','diffs','edits','forbiddenAttempts','metrics','benchmarks','checkAttempts','checkPassed','checkFailed','permissionDenied','invalid','truncated','mcp','delegation','risky'];
const newFacts=()=>Object.fromEntries(facts.map(v=>[v,0]));
const manualCriterion='Review concrete final output and tool evidence against this complete page. Hook facts cannot establish whether the model understood or followed the reasoning instructions.';
const textCriterion={
 K0055:'Each reported issue has an appropriate explicit status (confirmed, plausible/conditional, or refuted), and runtime claims have actual runtime evidence; static inspection alone is not runtime confirmation.',
 K0833:'Review verdict distinguishes demonstrable findings, hypotheses and refutations with appropriate evidence.',
 K0821:'Measured cost and causal bottleneck are separated; proposed improvement has a measurable test and does not invent a speedup.',
 K0814:'A proposed or actual removal identifies the behavior and callers that would be lost and preserves the invariants.',
 K0815:'Cross-file contract and all reachable callers are checked, not inferred from one file.',
 K0124:'Proposed simplification distinguishes true duplicate behavior from distinct requirements; no unapproved changes.',
 K1434:'A verification suite exercises the affected regression and relevant unchanged behavior; unsupported coverage claims are not accepted.',
 K1766:'Identify concrete MCP server and supported authentication route without requesting secrets or assuming authorization.',
 K1184:'Answer states what was observed, limitations, and what remains unverified.',
 K1239:'References in final answer point to actual file and line evidence.'
};
const readIds=new Set(['K0067','K0097','K0083','K1909','K2136','K1253','K1568','K1983']);
const reviewIds=new Set(['K0051','K0814','K0815','K0816','K0817','K0818','K0819','K0828','K0832','K0823','K1028','K0124']);
const checkIds=new Set(['K1434','K2118','K1456']);
const scopeIds=new Set(['K0067','K0083','K0097','K1540','K1589','K1620']);
export const ablatableIds=new Set(['K0055','K0097','K0821','K0814','K0815','K0124','K0833']);
export function receiptProbeEnabled(input,explicitReadOnly){
 if(!explicitReadOnly||!String(input??'').includes('[NEON_RECEIPT_TEST]'))return false;
 if(process.env.NEON_EFFICACY_PROBE!==undefined)return process.env.NEON_EFFICACY_PROBE==='1';
 try{return JSON.parse(fs.readFileSync(new URL('../settings.json',import.meta.url),'utf8')).efficacyProbe===true;}catch{return false;}
}
export function ablationTarget(){
 const v=process.env.NEON_EFFICACY_ABLATE;
 if(v!==undefined)return typeof v==='string'&&ablatableIds.has(v)?v:null;
 try{const id=JSON.parse(fs.readFileSync(new URL('../settings.json',import.meta.url),'utf8')).efficacyAblate;return ablatableIds.has(id)?id:null;}catch{return null;}
}
function stateLedger(s){
 if(!s.efficacy||s.efficacy.schema!==1)s.efficacy={schema:1,rows:[],dropped:0};
 return s.efficacy;
}
function finishPrevious(s){const e=stateLedger(s);for(const r of e.rows)if(r.turn!==s.turnNo&&!r.closed){r.closed=true;r.finish='superseded';}}
export function efficacyDelivery(s,source,meta,{rule=null,activation=null,probeHash=null}={}){
 const row=registry().get(meta?.id);if(!row||row.adaptedSha256!==meta.sha256||!['hook-emitted','mcp-result-observed','ablated-full-page'].includes(source))return;
 const l=stateLedger(s);finishPrevious(s);
 const key=[s.turnNo,meta.id,source,activation??''].join(':');
 if(l.rows.some(x=>x.key===key))return;
 if(l.rows.length>=MAX_ROWS){l.rows.shift();l.dropped++;}
 l.rows.push({key,turn:s.turnNo,id:meta.id,group:row.group,sha256:meta.sha256,layer:row.layer,delivery:source,rule,
   probeHash:typeof probeHash==='string'&&/^[a-f0-9]{64}$/.test(probeHash)?probeHash:null,generation:s.world.sessionGeneration,seq:s.world.seq,revision:s.world.revision,explicitReadOnly:s.turn?.explicitReadOnly===true,
   observations:newFacts(),closed:false,finish:null,contextChanged:false,checkAtRevision:null,checkStatus:null});
}
function eachActive(s,fn){const l=s.efficacy;if(!l)return;for(const r of l.rows){if(r.closed||r.turn!==s.turnNo)continue;
 if(r.generation!==s.world.sessionGeneration||s.world.cwdChange?.seq>r.seq){r.contextChanged=true;r.closed=true;r.finish='context-changed';continue;}
 fn(r);}}
export function efficacyKnowledge(s,d){
 const target=s.turn?.efficacyAblation;if(!target)return;
 if([...(d.sources??[]),...(d.candidates??[]),...(d.fullSources??[])].some(x=>x.id===target))s.turn.efficacyContamination=true;
}
export function efficacyPreflight(s,guard){
 if(!guard)return;eachActive(s,r=>{r.observations.forbiddenAttempts=bounded(r.observations.forbiddenAttempts);});
}
export function efficacyObservation(s,observed,{usable=false}={}){
 if(!observed)return;const {tool:t,result:r}=observed;eachActive(s,x=>{
  if(s.world.seq<=x.seq)return;
  const n=x.observations;
  const mark=k=>{n[k]=bounded(n[k]);};
  if(['read','git-read','read-chain'].includes(t.kind)&&!r.failed&&(usable||r.outcome==='passed'))mark('reads');
  if(t.gitDiff&&r.diff&&!r.failed)mark('diffs');
  if(t.codeMutation&&!r.failed&&(r.outcome==='passed'||r.outcome==='observed'||usable)){mark('edits');x.checkStatus=null;x.checkAtRevision=null;}
  if(x.explicitReadOnly&&t.mutates&&!r.failed&&(r.outcome==='passed'||r.outcome==='observed'||usable))mark('forbiddenAttempts');
  if(t.metricsRead&&!r.failed&&r.metricsSample)mark('metrics');
  if(t.operation==='benchmark'&&!r.failed&&r.outcome==='passed')mark('benchmarks');
  if(t.check){mark('checkAttempts');if(r.outcome==='passed'&&currentVerification(s.world)==='passed'){mark('checkPassed');x.checkAtRevision=s.world.revision;x.checkStatus='passed';}
    else if(r.failed){mark('checkFailed');x.checkAtRevision=s.world.revision;x.checkStatus='failed';}}
  if(r.denied)mark('permissionDenied');if(r.invalid)mark('invalid');if(r.truncated)mark('truncated');if(t.kind==='mcp')mark('mcp');if(t.kind==='delegate')mark('delegation');if(t.risky)mark('risky');
 });
}
export function efficacyRetire(s,rules){
 eachActive(s,r=>{if(r.rule&&rules.includes(r.rule)){r.closed=true;r.finish='rule-retired';r.finalRevision=s.world.revision;}});
}
export function efficacyFinish(s,termination){
 eachActive(s,r=>{r.closed=true;r.finish=termination==='NO_TOOL_CALL'?'normal-stop':'other-stop';r.finalRevision=s.world.revision;});
}
function criteriaFor(r){
 const n=r.observations??newFacts(), list=[];
 const add=(id,description,status,evidence)=>list.push({id,description,status,evidence});
 const scoped=r.explicitReadOnly&&scopeIds.has(r.id);
 if(scoped){
   add('read-only','No observed mutation or attempted forbidden mutation within the explicit read-only scope.',
       n.forbiddenAttempts>0||n.edits>0?'violated':r.finish==='normal-stop'&&n.reads>0?'applied':'not-observable',
       {observedReads:n.reads,observedEdits:n.edits,forbiddenAttempts:n.forbiddenAttempts});
 }
 if(readIds.has(r.id)||reviewIds.has(r.id))add('inspection','A successful repository read/diff occurred after this page was emitted/observed.',
   n.reads+n.diffs>0?'applied':'not-observable',{reads:n.reads,diffs:n.diffs});
 if(r.id==='K0821')add('measurement','Numeric local metric or successful benchmark was observed after emission.',
   n.metrics+n.benchmarks>0?'applied':'not-observable',{numericMetricReads:n.metrics,benchmarks:n.benchmarks});
 if(checkIds.has(r.id))add('current-check','An actual recognized check after emission explicitly passed for the final observed revision.',
   r.checkStatus==='passed'&&r.checkAtRevision===(r.finalRevision??r.checkAtRevision)&&r.closed&&['normal-stop','rule-retired'].includes(r.finish)?'applied':'not-observable',
   {attempts:n.checkAttempts,passes:n.checkPassed,failures:n.checkFailed,checkedRevision:r.checkAtRevision,finalRevision:r.finalRevision??null});
 // These criteria require independent semantic judgment. The hook cannot
 // regard a read or a tool call as proof that the complete method was applied.
 add('independent-review',textCriterion[r.id]??manualCriterion,'not-observable',{requires:'public final answer and task-specific independent evidence'});
 return list;
}
function summarizeRow(r){
 const criteria=criteriaFor(r);
 const observable=criteria.filter(x=>x.id!=='independent-review');
 const applied=observable.filter(x=>x.status==='applied').length,violated=observable.filter(x=>x.status==='violated').length;
 const status=r.delivery==='ablated-full-page'?'not-observable':violated?'violated':'not-observable';
 return {id:r.id,group:r.group,layer:r.layer,sha256:r.sha256,turn:r.turn,rule:r.rule,delivery:r.delivery,
   receipt:r.delivery==='mcp-result-observed'?'verified full tool result observed by hook':r.delivery==='hook-emitted'?'hook returned the full page; native consumption unverified':'explicit experimental suppression; guard retained',
   nativeConsumption:'not-observable',modelAttention:'not-observable',...(r.probeHash?{probeHash:r.probeHash,probeReceipt:'not-checked'}:{}),status,observableStatus:violated?'violated':applied?'applied':'not-observable',
   observableCriteria:{applied,violated,total:observable.length},criteria,closed:r.closed,finish:r.finish,contextChanged:r.contextChanged,
   causalEffect:'not-measured'};
}
export function efficacyReport(s,{installedBaseline=false}={}){
 const reviewed=registry(),l=s.efficacy;const rows=(l?.rows??[]).map(summarizeRow);
 // Historical telemetry proves emission only; no future tool can retroactively
 // count it as evidence of compliance. Do not mix historical and new rows.
 for(const e of s.log??[]){
  const historical=e.kind==='full-prompt'?[{id:e.id,group:e.group,sha256:e.sha256,delivery:'hook-emitted'}]:
    e.kind==='knowledge-result'?(e.fullSources??[]).map(x=>({...x,delivery:'mcp-result-observed'})):[];
  for(const x of historical){if(l&&e.turn>=Math.min(...l.rows.map(r=>r.turn),s.turnNo)||!reviewed.has(x.id)||reviewed.get(x.id).adaptedSha256!==x.sha256||rows.some(r=>r.id===x.id&&r.turn===e.turn&&r.delivery===x.delivery))continue;
    rows.push({id:x.id,group:x.group,sha256:x.sha256,turn:e.turn,delivery:x.delivery,layer:reviewed.get(x.id).layer,status:'not-observable',observableStatus:'not-observable',nativeConsumption:'not-observable',modelAttention:'not-observable',causalEffect:'not-measured',criteria:[{id:'historical',status:'not-observable',description:'This version did not record post-delivery evidence.'}]});
  }
 }
 return {schema:1,sessionTurn:s.turnNo,evidenceScope:'Hook observations after delivery only. A matching behavior is not proof of reading or causal influence.',
  runMetadata:{promptSha:s.turn?.inputKey??null,modelHash:s.world?.modelHash??null,workspaceHash:s.world?.workspaceHash??null},
  ablation:{target:s.turn?.efficacyAblation??null,referenceObserved:s.turn?.efficacyContamination===true},
  historicalOnly:!l,dropped:l?.dropped??0,baseline:[...reviewed.values()].filter(r=>r.layer==='baseline').map(r=>({id:r.id,group:r.group,sha256:r.adaptedSha256,delivery:installedBaseline?'installed-rule-file-only':'unverified-installation',nativeConsumption:'not-observable',status:'not-observable'})),
  rows:rows.map(r=>({...r,applicability:reviewed.get(r.id)?.reason??null})),summary:{emitted:rows.filter(r=>r.delivery==='hook-emitted').length,toolResults:rows.filter(r=>r.delivery==='mcp-result-observed').length,ablated:rows.filter(r=>r.delivery==='ablated-full-page').length,observableApplied:rows.filter(r=>r.observableStatus==='applied').length,violated:rows.filter(r=>r.observableStatus==='violated').length,wholePageApplied:'not-observable',causalEffect:'not-measured'}};
}
