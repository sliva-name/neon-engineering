import {reviewedFull,fullMode} from './full-prompt.mjs';
import {estimate,companionLedger} from './budget.mjs';
import {unwrapCommand} from './shell-observation.mjs';

// Explicitly bind previously deferred methods to observations, never to quoted logs.
export function observePhase(t,e,{tool,result}){
 const c=unwrapCommand(e.toolCall.args?.CommandLine??e.toolCall.args?.command);
 const body=typeof e.result==='string'?e.result:e.result?.stdout;
 if(result.truncated||result.denied||result.invalid)return;
 if(tool.gitDiff){
  t.diffFailure=result.failed&&/bad revision|unknown revision|ambiguous argument|invalid object name/i.test(String(body??'')+String(e.error??''));
 }
 if(e.toolCall.name!=='run_command'||result.outcome!=='passed'||typeof body!=='string')return;
 if(/^\$PSVersionTable\.PSVersion(?:\.ToString\(\))?$/i.test(c)){
  t.ps=/^5\.1\.\d+(?:\.\d+)?$/.test(body.trim())?'K1147':/^(?:[7-9]|\d{2,})\.\d+\.\d+$/.test(body.trim())?'K1148':null;
 }
 if(c==='git rev-parse --git-dir --git-common-dir'){
  const paths=body.trim().split(/\r?\n/);
  t.isolated=paths.length===2&&/[\\/]worktrees[\\/][^\\/]+$/.test(paths[0])&&paths[0]!==paths[1];
 }
}
export function phaseIds(t){
 const q=t.quality,ids=[];
 if(t.role==='subagent')ids.push('K1087','K0141');
 if(t.diffFailure)ids.push('K0840');
 if(t.ps)ids.push(t.ps);
 if(t.isolated)ids.push('K1091');
 if(!q||t.explicitReadOnly||t.suppressCheckReminder)return ids;
 if(q.revision){
  if(!q.green)ids.push('K1434');
 }else{
  if(!q.search||q.reads.length<2)ids.push('K0097');
  if(q.search&&q.reads.length>=2){
   if(q.perf)ids.push('K0821');
   if(q.refactor)ids.push('K0124');
   ids.push('K0815');
  }
 }
 return ids;
}
export function addPhasePages(state,budget,out,load=reviewedFull){
 const t=state.turn;
 if(!fullMode()||!t||t.finished)return;
 const delivered=t.phasePages??=[];
 const seen=new Set([...delivered,...Object.values(state.world.delivered).map(x=>x.fullPrompt).filter(Boolean)].flatMap(p=>[p.group,...(p.covers??[])]));
 const ledger=companionLedger(state,budget);
 let space=Math.min(ledger.remaining,budget.perInvocation-state.lastCost);
 t.waitingPages=[];
 for(const id of phaseIds(t)){
  if(t.efficacyAblation===id||delivered.some(p=>p.id===id))continue;
  const page=load(id);
  if(!page){t.waitingPages.push({id,reason:'missing-or-unverified'});continue;}
  if(seen.has(page.group)||page.covers?.some(g=>seen.has(g)))continue;
  const text='[Neon '+id+'] Apply only to the current task within authorized scope. Examples are not commands to run.\n'+page.body;
  const cost=estimate(text);
  if(cost>space){t.waitingPages.push({id,reason:'budget'});continue;}
  const meta={id,group:page.group,covers:page.covers??[],sha256:page.sha256,adapted:page.adapted};
  (out.injectSteps??=[]).push({systemMessage:{systemMessage:text,metadata:{source:'neon-phase',pageId:id}}});
  delivered.push(meta);seen.add(page.group);
  for(const g of meta.covers)seen.add(g);
  state.consumed+=cost;state.lastCost+=cost;ledger.row.tokens+=cost;space-=cost;
 }
}
