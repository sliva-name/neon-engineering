// Offline blinded-pair comparison: no task generation or model API calls.
// Run meta and rubric scores must be supplied by an independent evaluator.
import fs from 'node:fs';import {pathToFileURL} from 'node:url';
import {ablatableIds} from './efficacy.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function validRun(r){
 return r&&hex(r.promptSha)&&hex(r.environmentSha)&&typeof r.model==='string'&&r.model.length>0&&typeof r.revision==='string'&&r.revision.length>0&&typeof r.caseId==='string'&&r.caseId.length>0&&typeof r.rubricId==='string'&&r.rubricId.length>0&&typeof r.runId==='string'&&r.runId.length>0&&r.independentJudgment?.assessor&&['human','independent-model'].includes(r.independentJudgment.assessor)&&typeof r.independentJudgment.pass==='boolean'&&typeof r.independentJudgment.evidenceRef==='string'&&r.independentJudgment.evidenceRef.trim().length>0&&r.report?.finished===true&&r.report.efficacy?.runMetadata?.promptSha===r.promptSha&&Array.isArray(r.report.efficacy?.rows);
}
function rowFor(run,id,delivery){return run.report.efficacy.rows.filter(x=>x.id===id&&x.delivery===delivery);}
function same(a,b){return ['promptSha','environmentSha','model','revision','caseId','rubricId'].every(k=>a[k]===b[k]);}
const twoSided=(wins,losses)=>{const n=wins+losses;if(!n)return 1;const k=Math.min(wins,losses);let log=0,sum=0;for(let i=0;i<=k;i++){if(i>0)log+=Math.log(n-i+1)-Math.log(i);sum+=Math.exp(log-n*Math.log(2));}return Math.min(1,2*sum);};
export function compareEfficacy(data){
 if(!data||!ablatableIds.has(data.instructionId)||!Array.isArray(data.pairs)||data.pairs.length>2000)throw Error('Expected supported instructionId and up to 2000 blinded matched pairs.');
 const id=data.instructionId,seen=new Set(),usable=[],excluded=[];
 for(const p of data.pairs){
  const a=p?.treatment,b=p?.control;
  if(!validRun(a)||!validRun(b)||!same(a,b)||a.runId===b.runId||seen.has(a.runId)||seen.has(b.runId)||p.blinded!==true){excluded.push({caseId:a?.caseId??null,reason:'invalid/nonmatched/nonblind/duplicate pair'});continue;}
  seen.add(a.runId);seen.add(b.runId);
  const ta=rowFor(a,id,'hook-emitted'),cb=rowFor(b,id,'ablated-full-page');
  const controls=b.report.efficacy.rows,contamination=controls.some(x=>x.id===id&&x.delivery!=='ablated-full-page')||b.contamination!==false||b.report.efficacy.ablation?.target!==id||b.report.efficacy.ablation?.referenceObserved!==false;
  if(ta.length!==1||cb.length!==1||ta[0].sha256!==cb[0].sha256||contamination||a.report.efficacy.dropped||b.report.efficacy.dropped||ta[0].probeHash||cb[0].probeHash){excluded.push({caseId:a.caseId,reason:'missing exposure, mismatched source, contamination or incomplete ledger'});continue;}
  usable.push({caseId:a.caseId,treatment:a.independentJudgment.pass,control:b.independentJudgment.pass});
 }
 const n=usable.length,wins=usable.filter(x=>x.treatment&&!x.control).length,losses=usable.filter(x=>!x.treatment&&x.control).length;
 return {instructionId:id,matchedPairs:n,excluded,wins,losses,ties:n-wins-losses,treatmentPass:usable.filter(x=>x.treatment).length,controlPass:usable.filter(x=>x.control).length,
  pairedPassRateDifference:n?(wins-losses)/n:null,exactTwoSidedP:n?twoSided(wins,losses):null,
  interpretation:n<8?'insufficient pairs for strong inference; descriptive only':'matched blinded comparison of full advisory page versus retained native guard, not definitive proof of model attention or causality',
  independentJudgments:'user supplied, not independently authenticated by plugin'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{if(process.argv.length!==3)throw Error('Usage: node scripts/efficacy-compare.mjs paired-runs.json');console.log(JSON.stringify(compareEfficacy(JSON.parse(fs.readFileSync(process.argv[2],'utf8'))),null,2));}catch(e){console.error(e.message);process.exitCode=2;}
}
