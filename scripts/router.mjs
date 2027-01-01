import {observePhase,addPhasePages} from './phase-pages.mjs';
import {beginQuality,qualitySummary,preflight,recordQuality,instruction,finishQuality} from './quality.mjs';
import {startGuide,guided,observeConsultation,consultationObserved} from './guided.mjs';
import {knowledgeStatus,searchKnowledge,phaseQuery,knowledgeToolName,parseKnowledgeResult} from './knowledge.mjs';
import {tasks,record,clearEvidence,reconcile,catalog,availableMethods} from './coverage.mjs';
import {semanticCall,correction,applyIntent,summary,requestText,retryText,parseIntent} from './intent.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {baseline,skills,byModule,localBody,readSkill} from './skills.mjs';
import {allowance,configuredProfile,estimate,limits,profileNames,companionLedger} from './budget.mjs';

import {explicitFocus} from './focus-observation.mjs';
import {goalFeatures,excludedFeatures} from './context-observation.mjs';
import {restrictions,isThreadNotice} from './limits.mjs';
import {createWorld,beginWorldTurn,sessionWorld,hostWorld,observeWorld,observePreflight,scopeGuard,currentVerification,snapshot,observeReportedCi,currentCi} from './world-state.mjs';
import {composeWorld,eventModeAvailable,EVENT_MANAGED} from './event-context.mjs';
import {efficacyDelivery,efficacyObservation,efficacyKnowledge,efficacyPreflight,efficacyFinish,efficacyRetire,efficacyReport,ablationTarget,receiptProbeEnabled} from './efficacy.mjs';
import {baselineRule} from './full-prompt.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
export const MODULES = JSON.parse(fs.readFileSync(path.join(root,'modules/library.json'),'utf8'));
export const LIMITS=limits(configuredProfile());
const digest = s => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();
const MODULE_BY_ID = new Map(MODULES.map(m=>[m.id,m]));
const events = new Set(['SessionStart','PreInvocation','PreToolUse','PostToolUse','Stop']);
// Default: augment the host, never run a second orchestration loop.
export const companionMode=()=>process.env.NEON_ORCHESTRATION!=='legacy';
const cancel = /^(?:stop|cancel|abort|стоп|отмена|остановись|прекрати)(?:[\s!.]*$)/iu;
const editTool = /^(?:edit_file|write_file|replace_file_content|multi_replace_file_content|apply_patch|create_file|delete_file|rename_file)$/;
const readTool = /^(?:read_file|view_file|list_dir|list_directory|grep_search|search_files|find_by_name|find_files|view_code_item|search_code|ls)$/;
const checkCommand = /(?:\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|type-check|lint|check|build)(?:\b|:)|\b(?:pytest|vitest|jest|tsc|ruff|mypy|eslint)\b|\b(?:go\s+test|cargo\s+(?:test|check)|dotnet\s+test|mvn\s+(?:test|verify)|gradle\s+(?:test|check)|gradlew\s+(?:test|check)|make\s+(?:test|check)|phpunit|composer\s+(?:test|check)|python\s+-m\s+(?:pytest|unittest)|node\s+--test)\b)/i;
const riskyCommand = /\b(?:git\s+(?:push|reset|rebase|merge|clean)|rm\s+-[^ ]*r|kubectl\s+(?:apply|delete)|terraform\s+apply|sudo\s+|chmod\s+|curl\s+.*(?:--data|-d)\b)/i;
function defaultState() {return {version:6,world:createWorld(),turn:null,turnNo:0,delivery:{},pending:[],lastCost:0,injected:{},consumed:0,log:[],events:[],updatedAt:now()};}
function turnState(inputKey,startSteps,input,cwd){
  const scope=restrictions(input,cwd);
  return {inputKey,startSteps,explicitFocus:companionMode()?explicitFocus(input):[],contextGoal:companionMode()?goalFeatures(input):[],contextExcluded:companionMode()?excludedFeatures(input):[],...scope,explicitReadOnly:scope.inspectOnly||scope.planOnly,excluded:[],skillReads:[],sent:[],calls:0,
    intent:'unclassified',readOnly:true,tags:[],observed:[],edits:0,checked:false,
    failures:0,continued:false,finished:false,semantic:{state:'requested',attempts:0}};
}
function log(state,kind,details={}) {
  state.log.push({at:now(),turn:state.turnNo,kind,...details});
  if(state.log.length>LIMITS.maxEvents)state.log.splice(0,state.log.length-LIMITS.maxEvents);
}
function eventTags(state, tag) {if(!state.turn.observed.includes(tag)) state.turn.observed.push(tag);}
function traceIntent(state,e,message){
  const t=state.turn, tool=e.toolCall, name=tool?.name;
  if(typeof name!=='string')return;
  const trace=t.intentTrace??={pre:0,post:0,otherName:0,toolResults:0};
  if(e.hookEventName==='PostToolUse')trace.toolResults++;
  if(message?.tool==='neon_intent'){
    const stage=e.hookEventName==='PreToolUse'?'pre':'post';
    trace[stage]++;
    trace.transport=name==='call_mcp_tool'?'lazy':'eager';
    if(message.issue)trace.issue=message.issue;
    log(state,'intent-'+stage,{transport:trace.transport,issue:message.issue});
  }else if(name.endsWith('neon_intent')||name==='call_mcp_tool'&&
    (tool.args?.ToolName==='neon_intent'||tool.args?.toolName==='neon_intent')){
    trace.otherName++;
  }
}
function observe(state,e) {
  const turn=state.turn, tool=e.toolCall;
  if(!tool||typeof tool.name!=='string')return;
  const id=typeof tool.id==='string' ? digest(tool.id):null;
  if(id&&state.events.includes(id))return;
  if(id){state.events.push(id);if(state.events.length>LIMITS.maxEvents)state.events.shift();}
  const observedWorld=observeWorld(state.world,e);
  if(turn.phaseEnabled&&observedWorld)observePhase(turn,e,observedWorld);
  if(turn.quality&&observedWorld)recordQuality(turn.quality,e,observedWorld);
  const error=typeof e.error==='string'?Boolean(e.error.trim()):Boolean(e.error);
  const result=typeof e.result==='string'?e.result.slice(0,2500)+'\n'+e.result.slice(-2500):'';
  const failed=Boolean(observedWorld?.result?.failed)||error||e.result?.isError===true||/^Command (?:exited|finished) with (?:exit )?code\s+(?!0\b)-?\d+/im.test(result);
  const output=result.trim();
  const usable=!failed&&output&&!/^(?:error:|failed:|permission denied)|"isError"\s*:\s*true/im.test(output);
  efficacyObservation(state,observedWorld,{usable:Boolean(usable)});
  // A read-only Git discovery miss is an environment observation, not a task failure.
  if(observedWorld?.result?.probeMiss)log(state,'probe-unavailable',{toolKind:observedWorld.tool.kind,exit:observedWorld.result.exit});
  else if(observedWorld?.result?.unattributed)log(state,'shell-failure-unattributed',{toolKind:observedWorld.tool.kind,exit:observedWorld.result.exit});
  else if(failed){turn.failures++;eventTags(state,'failed');if(turn.failures>=2)eventTags(state,'repeated-failure');}
  if(observedWorld?.result?.contradiction)log(state,'ci-result-contradiction',{family:observedWorld.tool.ci.family});
  if(observedWorld?.result?.diagnosis)log(state,'ci-diagnosis',{cause:observedWorld.result.diagnosis,family:observedWorld.tool.ci.family,source:'observed'});
  const name=tool.name;
  const args=tool.args && typeof tool.args==='object'?tool.args:{};
  const kbName=knowledgeToolName(name,args);
  if(kbName){
    const kb=turn.knowledge??={requested:[],calls:0,sources:[],observedTokens:0,unverified:0};
    kb.calls++;
    const delivered=!failed&&parseKnowledgeResult(e.result,kbName);
    if(delivered){
      efficacyKnowledge(state,delivered);
      const size=estimate(typeof e.result==='string'?e.result:JSON.stringify(e.result??{}));
      kb.observedTokens+=size;state.consumed+=size;
      for(const src of delivered.sources)if(!kb.sources.some(x=>x.id===src.id&&x.part===src.part)){if(kb.sources.length<256)kb.sources.push(src);else kb.sourcesTruncated=true;}
      if(delivered.fullSources){
        const list=kb.fullSources??=[];
        for(const src of delivered.fullSources){efficacyDelivery(state,'mcp-result-observed',src);if(!list.some(x=>x.id===src.id&&x.sha256===src.sha256)){if(list.length<128)list.push(src);else kb.fullSourcesTruncated=true;}}
      }
      log(state,'knowledge-result',{tool:kbName,reason:delivered.reason,ranking:delivered.ranking,sources:delivered.sources,candidates:delivered.candidates,...(delivered.fullSources?{fullSources:delivered.fullSources}:{}),estimatedTokens:size});
    }else{
      kb.unverified++;
      log(state,'knowledge-unverified',{tool:kbName});
    }
    return;
  }
  const message=semanticCall(name,tool.args??{});
  traceIntent(state,e,message);
  if(message){
    const rejected=failed||/"isError"\s*:\s*true/.test(result)||/^\s*(?:Invalid plan|\[Neon\] Plan rejected)\b/.test(result);
    if(rejected||!message.value){
      if(message.tool==='neon_intent'&&!turn.semantic.revision){
        turn.semantic.reason=message.issue&&!message.value?'invalid-plan':'tool-error';
        turn.semantic.issue=message.issue;
      }
      log(state,'semantic-rejected',{tool:message.tool,issue:message.issue});return;
    }
    if(message.tool==='neon_intent'){
      if(message.native&&message.value.skills.length&&!consultationObserved(message.value,e.result)){log(state,'semantic-rejected',{tool:'neon_native_select_context',issue:'consultation-not-observed'});return;}
      if(applyIntent(turn,message.value)){
        if(guided())observeConsultation(turn,message.value,e.result);
        if(message.skipped?.length){
          turn.semantic.skipped=message.skipped;
          turn.semantic.issue=message.issue;
          log(state,'semantic-partial',{skipped:message.skipped,issue:message.issue});
        }
        state.pending=[];
        log(state,'semantic-plan',{goal:turn.semantic.intent.goal,revision:turn.semantic.revision});
      }else if(!message.skipped&&turn.semantic.skipped?.length&&JSON.stringify(turn.semantic.intent)===JSON.stringify(message.value)){
        delete turn.semantic.skipped;delete turn.semantic.issue;
        log(state,'semantic-corrected');
      }else log(state,'semantic-ignored',{tool:message.tool});
    }else{
      const s=turn.semantic;
      if(!s?.revision)return;
      if(!reconcile(turn,state,message.value)){log(state,'semantic-rejected',{tool:message.tool});return;}
      log(state,'self-report',{done:s.done,blocked:s.blocked});
    }
    return;
  }
  if(readTool.test(name))eventTags(state,'read');
  if(readTool.test(name)&&!failed){
    const skill=readSkill(args.Path??args.AbsolutePath??args.path);
    if(!skill&&usable&&!/^list|^ls$/.test(name))record(turn.semantic,'inspect');
    if(skill&&!turn.skillReads.includes(skill)){turn.skillReads.push(skill);log(state,'skill-file-read',{skill});}
  }
  if(usable&&/^(?:search_web|web_search|web_fetch|open_url|read_url_content|browser_snapshot|browser_get_dom|browser_subagent)$/.test(name))record(turn.semantic,'inspect');
  if(usable&&!turn.suppressCheckReminder&&!turn.excluded.includes('neon-verify')&&
      /^(?:browser_click|browser_type|browser_press_key|browser_subagent)$/.test(name))record(turn.semantic,'browser');
  const beforeEdits=turn.edits;
  if(editTool.test(name)&&!failed){turn.edits++;turn.checked=false;eventTags(state,'edited');}
  if(name==='run_command'){
    eventTags(state,'shell');
    const a=tool.args && typeof tool.args==='object'?tool.args:{};
    const c=a.CommandLine??a.command??a.Command??a.cmd;
    const cmd=(typeof c==='string'?c:Array.isArray(c)?c.filter(x=>typeof x==='string').join(' '):'').slice(0,12000);
    if(riskyCommand.test(cmd))eventTags(state,'sensitive-action');
    if(observedWorld?.tool?.codeMutation&&!failed){turn.edits++;turn.checked=false;eventTags(state,'edited');}
    if(companionMode()?observedWorld?.tool?.check:checkCommand.test(cmd)){turn.checked=true;eventTags(state,'check');}
    // Tool evidence is a coarse signal, never proof of relevance or correctness.
    const simple=!/[;&|`<>\n]|\$\(/.test(cmd);
    if(usable&&simple&&/^\s*(?:cat|rg|grep|head|tail|sed\s+-n|git\s+(?:diff|show|grep))\s/.test(cmd))record(turn.semantic,'inspect');
    const direct=simple&&/^\s*(?:"[^"]+\.exe"|\S+\.exe|\.\/\S+|npm\s+(?:run\s+)?start|pnpm\s+start|yarn\s+start|electron\s+\.)(?:\s|$)/i.test(cmd)&&!checkCommand.test(cmd);
    const info=/\s(?:--version|-v|--help|-h)(?:\s|$)/i.test(cmd);
    const run=!info&&(direct||simple&&/^\s*(?:npm|pnpm|yarn|bun|pytest|vitest|jest|go|cargo|dotnet|mvn|gradle|gradlew|make|phpunit|composer|python3?|node|electron|\.\/\S+|\S+\.exe)(?:\s|$)/i.test(cmd));
    if(run&&turn.semantic.required?.length&&!turn.suppressCheckReminder&&!turn.excluded.includes('neon-verify')){
      const completed=usable&&/(?:^(?:command (?:exited|finished) with (?:exit )?code|exit code:)\s*0\b|\b[1-9]\d* (?:passed|passing)\b|^# pass [1-9]\d*\b)/im.test(output)&&
        !/\b[1-9]\d* (?:failed|failing)\b|^# fail [1-9]|(?:exit code:?|exited with code)\s+(?!0\b)-?\d+/im.test(output);
      if(completed){
        record(turn.semantic,'run');
        if(direct){
          record(turn.semantic,'entry');
          if(!/^(?:npm|yarn|pnpm)\s/i.test(cmd.trim())&&!/(?:^|[\\/])(?:test|tests|spec|mock)(?:[.\s/_-]|$)/i.test(cmd))record(turn.semantic,'target');
        }
      }
      else if(turn.semantic.observedEvidence.includes('run'))clearEvidence(turn.semantic);
    }
  }
  if(turn.semantic?.revision&&turn.edits>beforeEdits){
    // Evidence from before the latest edit must not close a later revision.
    clearEvidence(turn.semantic);
  }
  if(/browser|search_web|web_search|web_fetch|open_url/i.test(name))eventTags(state,'browser');
  if(/^call_mcp_tool$|^(?:list_resources|read_resource)$|^mcp[:_]|^mcp__|tool_search|list_mcp|read_mcp/i.test(name))eventTags(state,'mcp');
  if(/subagent|spawn_agent|send_message|run_workflow/i.test(name))eventTags(state,'delegated');
}
const phaseOrder=['permissions','failure-recovery','retry-budget','edit-checkpoint','verify-checkpoint','review-verification','review-output'];
function candidates(turn,eventMode=false){
  const routed=turn.semantic;
  if(routed.state!=='model'||!routed.required.length)return [];
  const signals=new Set([...turn.tags,...turn.observed]);
  if(routed.revision===1&&routed.observedEvidence.includes('inspect')&&routed.effectiveMode!=='plan'&&
     (routed.required.includes('neon-debug')||routed.required.length>1||availableMethods(routed.required).some(id=>!routed.intent.methods.includes(id))))signals.add('reassess');
  if(routed.revision<3&&signals.has('repeated-failure')&&!turn.assessedSignals.includes('repeated-failure'))signals.add('reassess');
  const eligible=MODULES.filter(m=>{
    if(eventMode&&EVENT_MANAGED.has(m.id))return false;
    // A mapped module may never activate indirectly (e.g. debug -> tests).
    const linked=byModule.get(m.id);
    if(linked)return routed.required.includes(linked.name);
    return m.id!=='finish'&&m.when.some(s=>signals.has(s))&&
      (!m.requiresAny||m.requiresAny.some(s=>turn.observed.includes(s)));
  });
  function score(m){
    const skill=byModule.get(m.id);
    if(m.id===baseline.module)return 1010;
    if(m.id==='read-only')return 1000;
    if(m.id==='quality-pass')return 950;
    if(m.id==='semantic-recheck')return 785;
    const phase=phaseOrder.indexOf(m.id);
    if(phase>=0)return 800-phase;
    const stage=turn.semantic?.required?.indexOf(skill?.name);
    if(stage>=0)return 780-stage;
    if(m.id==='implementation')return 490;
    return m.priority;
  }
  return eligible.sort((a,b)=>score(b)-score(a)||a.id.localeCompare(b.id));
}
function knowledgeHint(state,budget,input,unrouted=false){
  const t=state.turn,s=t.semantic;
  const kb=t.knowledge??={requested:[],calls:0,sources:[],observedTokens:0,unverified:0};
  if(s.state!=='model'||!s.required.length||kb.requested.length>=5||state.consumed>=allowance('knowledge',budget))return null;
  let phase;
  // State transitions are based on observed actions, not words in the user prompt.
  if(t.failures>0&&!kb.requested.includes('failure'))phase='failure';
  else if(t.checked&&!kb.requested.includes('verify'))phase='verify';
  else if(t.edits>0&&!kb.requested.includes('edit'))phase='edit';
  else if(t.observed.includes('read')&&!kb.requested.includes('inspect'))phase='inspect';
  else if(!unrouted&&!kb.requested.includes('start'))phase='start';
  if(!phase)return null;
  // If the corpus is not installed, retain 0.9.1 behavior. Never pretend that
  // a static skill or a catalog title is a retrieved source body.
  if(!knowledgeStatus().ready)return null;
  // Raw selection runs through the persistent MCP process, not in the 5s hook.
  // The host never injects unjudged candidate IDs or asks for a manually formulated query.
  const retrieval={ranking:'raw-strict',hits:[]};
  const hits=retrieval.hits;
  const reminder='[Neon knowledge / '+phase+'] Call neon_knowledge_raw with the original user task verbatim (mask credentials only; never rewrite or provide a focus/skill). It returns unverified original source passages, not rules. Judge each exact passage against the task and observed phase. If a concrete criterion has no matching raw candidate, optionally call neon_knowledge_expand with the same receipt and a model-derived short search query; never ask the user to reformulate. Use neon_knowledge_accept with its receipt and zero to four directly relevant distinct excerpts; quote the supporting phrase and explain the specific relevance. Reject irrelevant or platform-specific details and never fill to four for its own sake. If nothing applies accept an empty selection. A relevance judgment does not prove a task was executed. Respect user scope.';
  const n=estimate(reminder);
  if(n>budget.perInvocation||state.consumed+n>allowance('knowledge',budget))return null;
  kb.requested.push(phase);
  state.consumed+=n;
  log(state,'knowledge-request',{phase,ranking:retrieval.ranking,candidateIds:hits.map(x=>({id:x.id,part:x.part})),estimatedTokens:n});
  return {step:{systemMessage:{systemMessage:reminder,metadata:{source:'neon-engineering',moduleId:'knowledge-'+phase,mode:'knowledge-request',phase}}},cost:n};
}
function appendWorld(state,budget,context={}){
  // Separate hooks may finish in either order. Ignore stale rankings.
  const t=state.turn;
  if(t.phaseEnabled&&context.session&&!t.catalogEvents){
    const dir=process.env.NEON_NATIVE_STATE_DIR||path.join(os.homedir(),'.gemini','config','neon-engineering-native-state');
    try{
      const s=JSON.parse(fs.readFileSync(path.join(dir,'s-'+context.session+'.json'),'utf8'));
      if(s.session===context.session&&!s.finished&&s.inputHash===t.inputKey&&Array.isArray(s.catalog?.events))
        t.catalogEvents=s.catalog.events.filter(id=>typeof id==='string'&&/^K[0-9]{4}$/.test(id)).slice(0,46);
    }catch{} // Missing optional ranking leaves event selection unchanged.
  }
  const e=composeWorld(state,{...budget,perInvocation:companionMode()?budget.perInvocation:Math.floor(budget.perInvocation*.65),maxModules:companionMode()?budget.maxModules:Math.max(3,Math.floor(budget.maxModules/2))},context);
  state.consumed+=e.cost;state.lastCost+=e.cost;
  for(const item of e.logs){const {kind,...rest}=item;log(state,kind,rest);if(kind==='rule-retired')efficacyRetire(state,item.rules);}
  for(const step of e.steps){const m=step.systemMessage.metadata;if(m.ruleId)state.injected['event:'+m.ruleId]=true;
    if(m.fullPrompt)efficacyDelivery(state,'hook-emitted',m.fullPrompt,{rule:m.ruleId,activation:m.activationKey,probeHash:m.efficacyProbeHash});
    if(m.efficacyAblation)efficacyDelivery(state,'ablated-full-page',m.efficacyAblation,{rule:m.ruleId,activation:m.activationKey});
  }
  return e.steps;
}
function select(state,budget,input='',context={}) {
  const t=state.turn, result=[];
  state.pending=[];state.lastCost=0;
  t.calls++;
  const eventMode=eventModeAvailable();
  const hint=eventMode?null:knowledgeHint(state,budget,input);
  if(eventMode)result.push(...appendWorld(state,budget,context));
  else if(hint){result.push(hint.step);state.lastCost+=hint.cost;}
  let fullCount=0;
  for(const m of candidates(t,eventMode)){
    const skill=byModule.get(m.id);
    // A prior generic module or a secondary summary must not swallow a later
    // focused request for the full skill. Upgrade at most once per skill.
    const perPlan=m.id==='semantic-recheck';
    if(perPlan&&t.semantic.recheckSent)continue;
    const isBaseline=m.id===baseline.module;
    if(isBaseline&&t.baseline)continue;
    const upgrade=!isBaseline&&!perPlan&&Boolean(state.injected[m.id]);
    if(upgrade&&(!skill||!budget.fullSkills||state.delivery[skill.name]==='inline'||
       t.skillReads.includes(skill.name)||fullCount>=budget.fullSkills))continue;
    const label=isBaseline?baseline.name:skill?.name??m.id;
    const prefix='[Neon '+label+' | only if relevant and authorized] ';
    const remaining=allowance(m.id,budget)-state.consumed;
    const available=Math.min(remaining,budget.perInvocation-state.lastCost);
    const options=perPlan?availableMethods(t.semantic.required).filter(id=>!t.semantic.intent.methods.includes(id)):[];
    const hint=options.length?' Optional methods for this scope: '+options.join(', ')+'. Select only those that resolve a concrete gap.':'';
    const compact=prefix+m.text+(estimate(prefix+m.text+hint)<=available?hint:'');
    const skipReason=estimate(compact)>remaining?'conversation':
      result.length>=budget.maxModules?'module-cap':estimate(compact)>available?'invocation':null;
    if(skipReason){
      const reason=skipReason==='conversation'&&state.consumed+estimate(compact)<=budget.perConversation?'reserved':skipReason;
      state.pending.push({module:m.id,reason});
      continue;
    }
    let message=compact, mode='compact';
    if(isBaseline){
      // A short per-task policy, accounted in the same token and module caps.
      let body;
      try{body=localBody(baseline);}catch{}
      if(!body)log(state,'skill-unavailable',{skill:baseline.name});
      else if(estimate(prefix+body)<=available){message=prefix+body;mode='inline';}
    }
    if(skill&&!t.skillReads.includes(skill.name)&&fullCount<budget.fullSkills){
      let body;
      try{body=localBody(skill);}catch{}
      if(!body)log(state,'skill-unavailable',{skill:skill.name});
      else if(estimate(prefix+body)<=available){message=prefix+body;mode='inline';fullCount++;}
    }
    if(upgrade&&mode!=='inline'){
      log(state,'upgrade-skipped',{skill:skill.name,reason:fullCount>=budget.fullSkills?'skill-cap':'fit-or-unavailable'});
      continue;
    }
    const n=estimate(message);
    state.consumed+=n;state.lastCost+=n;
    const sentId=upgrade?'skill:'+skill.name:m.id;
    if(perPlan)t.semantic.recheckSent=true;
    state.injected[sentId]=true;
    if(!t.sent.includes(m.id))t.sent.push(m.id);
    const metadata={source:'neon-engineering',moduleId:sentId,mode};
    if(isBaseline){
      metadata.baseline=baseline.name;
      t.baseline={name:baseline.name,mode,estimatedTokens:n};
    }
    if(skill){
      metadata.skill=skill.name;state.delivery[skill.name]=mode;
      if(mode==='compact'){
        metadata.reason=t.skillReads.includes(skill.name)?'read':
          fullCount>=budget.fullSkills?'skill-cap':'fit-or-fallback';
      }
    }
    result.push({systemMessage:{systemMessage:message,metadata}});
    log(state,'inject',{module:sentId,skill:metadata.skill||metadata.baseline,mode,reason:metadata.reason,estimatedTokens:n});
  }
  const s=t.semantic;
  if(s.required.length){
    const checks=tasks(s.intent,s.required,s.effectiveMode).filter(c=>!s.deliveredChecks.includes(c.id));
    const batch=[];
    const binding=s.intent.criteria.length?' Bind '+s.intent.criteria.join(', ')+' to actual inputs, limits, outcomes and controls in your local plan. Include met or unresolved IDs in the final snapshot.':'';
    let body='[Neon checks] Respect scope. '+(s.effectiveMode==='plan'?'Plan only. No execution. ':'')+
      'Report addressed IDs in neon_status.checked. For target also attest in target only after real execution. Block the owner for gaps. Reassess the plan after evidence.'+(s.deliveredChecks.length?'':binding);
    for(const c of checks){
      const restricted=(t.suppressCheckReminder||t.excluded.includes('neon-verify'))&&['run','target','browser'].includes(c.need);
      const instruction=restricted?'Do not execute. Mark blocked by scope.':c.text;
      const next=body+'\n'+c.owner+'/'+c.id+' ['+c.need+'] '+instruction;
      const n=estimate(next);
      const reason=!state.delivery[c.owner]&&!t.skillReads.includes(c.owner)?'skill-pending':
        result.length>=budget.maxModules?'module-cap':
        state.consumed+n>allowance('checks',budget)?'reserved':
        state.lastCost+n>budget.perInvocation?'invocation':null;
      if(reason){state.pending.push({module:'check:'+c.id,reason});continue;}
      body=next;batch.push(c.id);
    }
    if(batch.length){
      const n=estimate(body),moduleId='checks-'+state.turnNo+'-'+s.revision+'-'+s.deliveredChecks.length;
      s.deliveredChecks.push(...batch);
      state.consumed+=n;state.lastCost+=n;
      result.push({systemMessage:{systemMessage:body,metadata:{source:'neon-engineering',moduleId,mode:'checks',checks:batch}}});
      log(state,'inject',{module:moduleId,mode:'checks',checks:batch,estimatedTokens:n});
    }
  }
  const baselineIndex=result.findIndex(x=>x.systemMessage.metadata.baseline);if(baselineIndex>0)result.unshift(result.splice(baselineIndex,1)[0]);
  return result.length?{injectSteps:result}:{};
}
function diagnostics(s,budget){
  const t=s.turn;
  const related=(t.semantic.required||[]).map(id=>skills.find(s=>s.name===id));
  const ledger=companionMode()?companionLedger(s,budget):null;
  const rolling=ledger?{perTurn:ledger.perTurn,windowLimit:ledger.windowLimit,windowTurns:ledger.windowTurns,turnUsed:ledger.turnUsed,windowUsed:ledger.windowUsed,turnRemaining:ledger.turnRemaining,windowRemaining:ledger.windowRemaining}:null;
  return {
    phasePages:t.phasePages,waitingPages:t.waitingPages,quality:qualitySummary(t.quality),updatedAt:s.updatedAt,turn:s.turnNo,estimatedTokens:s.consumed,modules:Object.keys(s.injected),
    work:{intent:t.intent,readOnly:t.readOnly,editCount:t.edits,checkAttempted:t.checked,failures:t.failures,scopeDenials:t.scopeDenials??0,
      tags:t.tags,observed:t.observed,invocations:t.calls,finished:t.finished},
    budget:{...budget,remaining:ledger?ledger.remaining:Math.max(0,budget.perConversation-s.consumed),
      regularRemaining:ledger?ledger.remaining:Math.max(0,budget.perConversation-budget.reserve-s.consumed),lastInvocation:s.lastCost},
    semantic:summary(t,s),
    companionBudget:rolling,companionDelivery:s.companionStats??null,explicitFocus:t.explicitFocus??[],context:{goal:t.contextGoal??[],excluded:t.contextExcluded??[],...s.world?.context,retrieval:s.contextRetrieval??null,fullPrompts:Object.values(s.world?.delivered??{}).flatMap(d=>d.fullPrompt?[d.fullPrompt]:[])},
    guidance:t.guidance??null,trace:t.intentTrace??null,role:t.role??'unknown',termination:t.termination,
    routing:{mode:companionMode()?'companion (event-state, no orchestration)':eventModeAvailable()?'legacy orchestration + event-state':'legacy semantic-only',excluded:t.excluded},
    world:s.world?{...snapshot(s.world,t),generation:s.world.sessionGeneration,verificationEvidence:s.world.verification,activeRules:s.world.active,deliveredRules:Object.values(s.world.delivered).map(x=>x.id),pendingRules:s.world.pending,observedReadCount:s.world.readCount,revision:s.world.revision,turnStartRevision:s.world.turnStartRevision}:null,
    knowledge:{...knowledgeStatus(),...(t.knowledge??{requested:[],calls:0,sources:[],observedTokens:0,unverified:0})},
    skills:{baseline:t.baseline??null,model:t.semantic.intent?.skills||[],matched:related.map(k=>k.name),readFiles:t.skillReads,
      inline:related.filter(k=>t.sent.includes(k.module)&&s.delivery[k.name]==='inline').map(k=>k.name),
      compact:related.filter(k=>t.sent.includes(k.module)&&s.delivery[k.name]==='compact').map(k=>k.name),
      previous:related.filter(k=>s.injected[k.module]&&!t.sent.includes(k.module)).map(k=>k.name)},
    sentThisTurn:t.sent,pending:s.pending,events:s.log
  };
}
function transition(state,event,budget=LIMITS,context={}){
  state.profile=budget.profile;state.world??=createWorld();
  if(event.hookEventName==='SessionStart'){sessionWorld(state.world,event);log(state,'session-world-start',{generation:state.world.sessionGeneration});return {};}
  hostWorld(state.world,event);
  const input=typeof event.lastUserInput==='string'?event.lastUserInput:'';
  if(!input.trim()||cancel.test(input.trim()))return {};
  // Bridge child completion notices to the current parent without adopting their text.
  const notice=isThreadNotice(input);
  if(notice&&(!state.turn||state.turn.finished||!['PreToolUse','PostToolUse'].includes(event.hookEventName)))return {};
  const key=notice?state.turn.inputKey:digest(input);

  const firstCall=event.hookEventName==='PreInvocation'&&event.invocationNum===0;
  const newStart=firstCall&&state.turn?.calls>0&&(!state.turn.continued||state.turn.finished)&&
    (state.turn.finished||Number.isInteger(event.initialNumSteps)&&state.turn.startSteps!==event.initialNumSteps);
  // A stale event must never supply a plan for a different request.
  if(['PreToolUse','PostToolUse'].includes(event.hookEventName)&&(!state.turn||state.turn.inputKey!==key||!state.turn.calls||state.turn.finished))return {};
  if(event.hookEventName==='Stop'&&(!state.turn||state.turn.inputKey!==key||state.turn.finished))return {};
  if(!state.turn||state.turn.inputKey!==key||newStart){
    if(state.turn)log(state,'turn-end',{intent:state.turn.intent,pending:state.pending});
    state.turnNo++;
    state.contextRetrieval=null;
    state.turn=turnState(key,Number.isInteger(event.initialNumSteps)?event.initialNumSteps:null,input,event.cwd);
    state.turn.efficacyAblation=ablationTarget();
    state.turn.efficacyProbe=receiptProbeEnabled(input,state.turn.explicitReadOnly)&&!state.turn.efficacyAblation;
    beginWorldTurn(state.world,state.turnNo);
    if(companionMode()){observeReportedCi(state.world,input);for(const x of currentCi(state.world))log(state,'ci-diagnosis',{cause:x.kind,family:x.family,source:x.source});}
    if(!state.world.sessionGeneration)state.world.sessionGeneration=1;
    state.turn.intentTrace={pre:0,post:0,otherName:0,toolResults:0};
    state.turn.role=event.rootConversationId?(event.rootConversationId===event.conversationId?'main':'subagent'):'unknown';
    if(context.quality&&companionMode()&&!/(?:без|не используй) (?:neon|инструмент)|without tools|no tools|do not use neon/iu.test(input)){
      state.turn.phaseEnabled=true;
      state.turn.quality=beginQuality(input,state.turn);
    }
    log(state,'turn-start');
    state.pending=[];state.lastCost=0;
  }
  const t=state.turn;
  if(event.hookEventName==='SessionStart')return {};
  if(event.hookEventName==='PreToolUse'){
    const tool=event.toolCall;
    if(typeof tool?.name==='string')traceIntent(state,event,semanticCall(tool.name,tool.args??{}));
    observePreflight(state.world,event);
    const guard=scopeGuard(t,event);if(guard){efficacyPreflight(state,guard);t.scopeDenials=(t.scopeDenials??0)+1;log(state,'scope-denied',{toolKind:state.world.preflight?.kind});return guard;}
    if(t.quality)return preflight(t.quality,tool)??{};
    return {};
  }
  if(event.hookEventName==='PostToolUse'){observe(state,event);return {};}
  if(event.hookEventName==='PreInvocation'){
    if(t.calls===0&&Number.isInteger(event.initialNumSteps))t.startSteps=event.initialNumSteps;
    if(companionMode()){
      t.calls++;state.lastCost=0;state.pending=[];
      const intro=startGuide(state,input,budget);
      if(intro)log(state,'guided-request',{task:t.guidance.task,format:t.guidance.format,estimatedTokens:t.guidance.hookTokens});
      if(!intro&&t.semantic.state!=='model'){
        t.semantic.state='unrouted';t.semantic.reason??=t.guidance?.requested?'no-model-choice':'optional';
      }
      const steps=intro?[intro]:[];
      if(eventModeAvailable()&&(t.semantic.state==='model'||state.world.turnFacts||currentCi(state.world).length||state.world.resume||state.world.cwdChange||t.explicitReadOnly)){
        const available={...budget,perInvocation:Math.max(0,budget.perInvocation-state.lastCost),maxModules:intro?Math.min(3,budget.maxModules-1):budget.maxModules};
        steps.push(...appendWorld(state,available,context));
      }
      return steps.length?{injectSteps:steps}:{};
    }
    if(t.semantic.state==='model')return select(state,budget,input,context);
    t.calls++;
    state.lastCost=0;state.pending=[];
    const route=t.semantic;
    if(route.attempts>=2||route.state==='unrouted'){
      route.state='unrouted';route.reason??='no-model-choice';
      if(eventModeAvailable()&&(state.world.turnFacts||currentCi(state.world).length||state.world.resume||state.world.cwdChange||t.explicitReadOnly)){const steps=appendWorld(state,budget,context);if(steps.length)return {injectSteps:steps};}
      else if(t.edits||t.failures||t.checked){const hint=knowledgeHint(state,budget,input,true);if(hint){state.lastCost=hint.cost;return {injectSteps:[hint.step]};}}
      return {};
    }
    const message=route.attempts?(route.reason==='invalid-plan'&&route.issue?correction(route.issue):retryText):requestText;
    const cost=estimate(message);
    if(cost>budget.perInvocation||state.consumed+cost>allowance('intent-request',budget)){
      route.state='unrouted';route.reason='budget';log(state,'budget-exhausted',{module:'intent-request'});
      return {};
    }
    route.attempts++;route.state='awaiting';state.consumed+=cost;state.lastCost=cost;
    log(state,'intent-request',{attempt:route.attempts,estimatedTokens:cost});
    const request={systemMessage:{systemMessage:message,metadata:{source:'neon-engineering',moduleId:'intent-request',mode:'request'}}};
    const observed=eventModeAvailable()&&(state.world.turnFacts||currentCi(state.world).length||state.world.resume||state.world.cwdChange||t.explicitReadOnly)?appendWorld(state,{...budget,perInvocation:Math.max(0,budget.perInvocation-cost)},context):[];
    return {injectSteps:[request,...observed]};
  }
  if(event.hookEventName==='Stop'){
    t.termination=['NO_TOOL_CALL','MAX_INVOCATIONS','MAX_FORCED_INVOCATIONS','MAX_TOKEN_BUDGET_EXCEEDED','ERROR','USER_CANCELED','TERMINAL_STEP_TYPE','TERMINAL_CUSTOM_HOOK','INJECTED_RESPONSE'].includes(event.terminationReason)?event.terminationReason:'other';
    if(companionMode()){
      if(t.semantic.state==='awaiting'){
        t.semantic.state='unrouted';t.semantic.reason??='no-model-choice';
      }
      const {open=[],acceptance={open:[]}}=summary(t,state);
      if(t.quality){const follow=finishQuality(t.quality,event);if(follow){t.continued=true;return follow;}}
      log(state,'finish-observed',{verification:currentVerification(state.world),open:open.length,criteriaOpen:acceptance.open.length});
      t.finished=true;efficacyFinish(state,t.termination);
      return {};
    }
    const normal=!event.error&&event.terminationReason==='NO_TOOL_CALL'&&event.fullyIdle===true&&event.continuationActive===false&&event.executionNum===0;
    if(t.semantic.state!=='model'){
      // Some hosts reach Stop before a second PreInvocation. Spend the
      // same single reminder here, never a second retry on the next call.
      const invalid=t.semantic.reason==='invalid-plan';
      const reminder=invalid&&t.semantic.issue?correction(t.semantic.issue):retryText;
      if(normal&&t.semantic.state==='awaiting'&&t.semantic.attempts===1&&
         (!t.semantic.reason||invalid)&&!t.continued&&state.consumed+estimate(reminder)<=allowance('intent-request',budget)){
        t.continued=true;t.semantic.attempts++;
        state.consumed+=estimate(reminder);
        log(state,'intent-request',{attempt:2,via:'Stop',estimatedTokens:estimate(reminder)});
        return {decision:'continue',reason:reminder};
      }
      t.semantic.state='unrouted';t.semantic.reason??='no-model-choice';
      log(state,'unrouted',{reason:t.semantic.reason});t.finished=true;
      return {};
    }
    const {open,coverage,acceptance}=summary(t,state);
    const gaps=coverage.filter(c=>open.includes(c.owner)&&!['reported','planned'].includes(c.state)).map(c=>c.id);
    const checkMissing=!t.readOnly&&!t.suppressCheckReminder&&!t.excluded.includes('neon-verify')&&(eventModeAvailable()?state.world.revision>state.world.turnStartRevision&&currentVerification(state.world)==='not-current':t.edits>0&&!t.checked);
    const statusMissing=(open.length>0||acceptance.open.length>0)&&t.calls>0&&(!eventModeAvailable()||state.world.turnFacts>0);
    const knowledgeMissing=Boolean(!eventModeAvailable()&&t.knowledge?.requested.length&&!t.knowledge?.sources.length&&!t.knowledge?.fullSources?.length);
    if(knowledgeMissing)log(state,'knowledge-not-read',{reason:t.knowledge?.calls?'no-useful-source-or-no-read':'not-called'});
    let reason=(statusMissing?'[Neon / coverage] Unaccounted stages: '+[...open,...acceptance.open].join(', ')+'. Missing checks: '+gaps.join(', ')+'. Submit neon_status once with done, blocked, checked, target, met and unresolved. Explain gaps. Respect scope. ':'')+
      (checkMissing?'[Neon Engineering / finish] A change was observed without a recognized subsequent verification attempt. '+MODULE_BY_ID.get('finish').text+' Run an appropriate authorized check if practical, or state why it cannot be run. Do not retry endlessly.':'');
    if(normal&&!t.continued&&(checkMissing||statusMissing)){
      if(estimate(reason)>budget.finishReserve)reason='[Neon / finish] '+(statusMissing?'Account for open stages with neon_status when available. Explain gaps. ':'')+(checkMissing?'Verify the latest edit if authorized or explain why this is blocked. ':'')+'Do not repeat or expand scope.';
      if(state.consumed+estimate(reason)>budget.perConversation){
        log(state,'budget-exhausted',{module:'finish'});t.finished=true;return {};
      }
      t.continued=true;
      state.consumed+=estimate(reason);log(state,'continue',{module:'finish',estimatedTokens:estimate(reason)});
      return {decision:'continue',reason};
    }
    t.finished=true;
  }
  return {};
}
export function cacheRoot(){return path.join(process.env.XDG_CACHE_HOME||path.join(os.homedir(),'.cache'),'neon-engineering','v7');}
function lockFile(file){
  // Serialize concurrent hook processes for a single conversation, no indefinite wait.
  for(let n=0;n<12;n++){
    try {const fd=fs.openSync(file,'wx',0o600);return ()=>{try{fs.closeSync(fd);}finally{try{fs.unlinkSync(file);}catch{}}};}
    catch(e){if(e.code!=='EEXIST')throw e;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);}
  }
  return null; // fail open rather than guessing or duplicating state
}
export function route(event,base=cacheRoot(),quality=false){
  if(!event||typeof event!=='object'||!events.has(event.hookEventName)||typeof event.conversationId!=='string'||!event.conversationId||(event.hookEventName!=='SessionStart'&&(typeof event.lastUserInput!=='string'||!event.lastUserInput.trim()||cancel.test(event.lastUserInput.trim()))))return {};
  const folder=path.join(base,digest(event.conversationId));
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const lock=lockFile(path.join(folder,'lock'));
  if(!lock)return {};
  try{
    const f=path.join(folder,'state.json');
    let state=defaultState();
    try {const existing=JSON.parse(fs.readFileSync(f,'utf8'));if(existing.version===6&&existing.injected&&Array.isArray(existing.log)&&Array.isArray(existing.events))state=existing;}catch(e){if(e.code!=='ENOENT')throw e;}
    const out=transition(state,event,LIMITS,{base,session:digest(event.conversationId),quality});
    if(event.hookEventName==='PreInvocation'&&!isThreadNotice(event.lastUserInput)&&state.turn?.quality){
      const message=instruction(state.turn.quality);
      if(message){
        const cost=estimate(message);
        state.consumed+=cost;state.lastCost+=cost;
        (out.injectSteps??=[]).push({systemMessage:{systemMessage:message,metadata:{source:'neon-quality'}}});
      }
    }
    if(event.hookEventName==='PreInvocation'&&!isThreadNotice(event.lastUserInput)&&state.turn?.phaseEnabled&&quality)addPhasePages(state,LIMITS,out);
    state.updatedAt=now();
    const temp=path.join(folder,'state-'+crypto.randomUUID()+'.tmp');
    fs.writeFileSync(temp,JSON.stringify(state)+'\n',{mode:0o600,flag:'wx'});
    fs.renameSync(temp,f);
    return out;
  } finally {lock();}
}
export function report(base=cacheRoot(),session,options={}){
  let installedBaseline=false;
  if(options.efficacy)try{const b=baselineRule();installedBaseline=Boolean(b&&fs.readFileSync(path.join(root,'rules','neon-full-baseline.md'),'utf8')===b.text);}catch{}
  let files=[];try{files=fs.readdirSync(base,{withFileTypes:true}).filter(x=>x.isDirectory()&&/^[a-f0-9]{64}$/.test(x.name)&&(!session||x.name.slice(0,12)===session)).map(x=>path.join(base,x.name,'state.json'));}catch(e){if(e.code==='ENOENT')return [];throw e;}
  return files.flatMap(f=>{
    try {
      const s=JSON.parse(fs.readFileSync(f,'utf8'));
      return [{session:path.basename(path.dirname(f)).slice(0,12),...diagnostics(s,limits(s.profile)),...(options.efficacy?{efficacy:efficacyReport(s,{installedBaseline})}:{})}];
    }catch{return [];}
  }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
export function explain(input,profile=LIMITS.profile,after,scenario){
  const budget=limits(profile), state=defaultState();
  if(after)transition(state,{hookEventName:'PreInvocation',lastUserInput:after,invocationNum:0,initialNumSteps:0},budget);
  if(!input.trim()||cancel.test(input.trim()))return {skipped:true};
  const event={hookEventName:'PreInvocation',lastUserInput:input,invocationNum:0,initialNumSteps:after?10:0};
  let response=transition(state,event,budget);
  if(scenario&&state.turn){
    if(scenario!=='missing'){
      const value=parseIntent(scenario);
      if(!value)throw new Error('Invalid intent');
      transition(state,{...event,hookEventName:'PostToolUse',toolCall:{name:'mcp_neon-engineering_focus_neon_intent',args:value}},budget);
    }
    response=transition(state,{...event,invocationNum:1},budget);
    if(scenario==='missing')response=transition(state,{...event,invocationNum:2},budget);
  }
  if(!state.turn)return {skipped:true};
  const {updatedAt,events,...details}=diagnostics(state,budget);
  return {...details,...(scenario?{simulation:scenario==='missing'?'no-model-choice':'supplied-intent'}:{}),steps:(response.injectSteps||[]).map(({systemMessage:s})=>({...s.metadata,estimatedTokens:estimate(s.systemMessage)}))};
}
const isMain=process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href;
if(isMain){
  try{
    if(process.argv[2]==='--knowledge'){
      process.stdout.write(JSON.stringify(knowledgeStatus(),null,2)+'\n');
    }else if(process.argv[2]==='--doctor'){
      const {doctor}=await import('./doctor.mjs');
      const result=doctor(root);
      if(!result.ok)process.exitCode=1;
      process.stdout.write(JSON.stringify(result,null,2)+'\n');
    }else if(process.argv[2]==='--methods'){
      const owner=process.argv[3];
      if(owner&&!skills.some(s=>s.name===owner)){
        console.error('Unknown owner. Use a specialist ID such as neon-api.');process.exitCode=2;
      }else process.stdout.write(JSON.stringify(catalog().filter(m=>!owner||owner===m.owner),null,2)+'\n');
    }else if(['--usage','--report','--efficacy'].includes(process.argv[2])){
      const ix=process.argv.indexOf('--session');
      const sessionId=ix===-1?undefined:process.argv[ix+1];
      if(ix!==-1&&!/^[a-f0-9]{12}$/.test(sessionId||'')){console.error('Expected 12-character session ID.');process.exit(2);}
      const wantEfficacy=process.argv[2]==='--efficacy'||process.argv.includes('--efficacy');
      const rows=report(cacheRoot(),sessionId,{efficacy:wantEfficacy}).map(row=>{
        if(process.argv[2]==='--usage'){
          const g=row.guidance,trace=row.trace??{};
          return {
            session:row.session,turn:row.turn,at:row.updatedAt,finished:row.work.finished,
            build:g?.build??null,task:g?.task??null,format:g?.format??null,
            requested:g?.requested??false,hookCheck:g?.hookCheck??null,intentCalls:trace.post??0,accepted:row.semantic.revision??0,
            result:g?.result??null,output:g?.output??null,issue:row.semantic.issue??trace.issue??null,
            methods:g?.methods??[],checks:g?.checks??[],skills:row.skills.model,
            eventPages:row.context.fullPrompts.map(p=>p.id),otherKnowledgeCalls:row.knowledge.calls,
            estimatedGuideTokens:(g?.hookTokens??0)+(g?.resultTokens??0)
          };
        }
        if(wantEfficacy)return {session:row.session,updatedAt:row.updatedAt,turn:row.turn,finished:row.work.finished,invocations:row.work.invocations,estimatedTokens:row.estimatedTokens,guidance:row.guidance,trace:row.trace,efficacy:row.efficacy};
        if(process.argv.includes('--checks')){
          const {session,turn,estimatedTokens,semantic:s}=row;
          return {session,turn,updatedAt:row.updatedAt,role:row.role,estimatedTokens,limit:row.companionBudget?.perTurn??row.budget.perConversation,companionBudget:row.companionBudget,companionDelivery:row.companionDelivery,context:row.context,goal:s.intent?.goal,state:s.state,mode:s.effectiveMode,
            reason:s.reason,issue:s.issue,skipped:s.skipped,attempts:s.attempts,finished:row.work.finished,invocations:row.work.invocations,termination:row.termination,
            guidance:row.guidance,trace:row.trace,observed:row.work.observed,baseline:row.skills.baseline,
            world:row.world,knowledge:row.knowledge,methods:s.selectedMethods,acceptance:s.acceptance,outcome:s.outcome,claimed:s.claimed,done:s.done,blocked:s.blocked,open:s.open,
            checks:(s.coverage||[]).map(({id,need,state})=>({id,need,state}))};
        }
        if(!process.argv.includes('--brief'))return row;
        const {session,updatedAt,turn,work,skills,budget,pending,estimatedTokens}=row;
        return {session,updatedAt,turn,intent:work.intent,guidance:row.guidance,trace:row.trace,routing:row.routing,semantic:row.semantic,skills,pending,estimatedTokens,limit:row.companionBudget?.perTurn??budget.perConversation,companionBudget:row.companionBudget,companionDelivery:row.companionDelivery,context:row.context,
          profile:budget.profile,remaining:budget.remaining,regularRemaining:budget.regularRemaining,world:row.world,knowledge:row.knowledge};
      });
      const selected=process.argv.includes('--latest')?rows.slice(0,1):rows;
      const hostIx=process.argv.indexOf('--host-log');
      if(hostIx!==-1){
        if(!wantEfficacy||selected.length!==1||!process.argv[hostIx+1])throw Error('--host-log requires exactly one --efficacy session and an explicit matching transcript path.');
        const {hostReceipts}=await import('./efficacy-host.mjs');hostReceipts(selected[0],process.argv[hostIx+1]);
      }
      process.stdout.write(JSON.stringify(selected,null,2)+'\n');
    }else if(process.argv[2]==='--explain'){
      const args=process.argv.slice(3);
      const profile=args[0]?.startsWith('--profile=')?args.shift().slice(10):LIMITS.profile;
      let after,scenario;
      if(args[0]==='--fallback'){console.error('Local fallback removed. Use --missing to simulate no model response.');process.exit(2);}
      if(args[0]==='--missing'){args.shift();scenario='missing';}
      if(args[0]==='--simulate'){
        args.shift();
        try{scenario=parseIntent(JSON.parse(args.shift()));}catch{}
        if(!scenario){console.error('Expected JSON with valid goal, scope, mode and skills.');process.exit(2);}
      }
      if(args[0]==='--after'){args.shift();after=args.shift();}
      if(!profileNames.includes(profile)||!args.length){console.error('Usage: --explain [--profile=compact|balanced|deep] [--missing | --simulate JSON] [--after "prior prompt"] "prompt"');process.exitCode=2;}
      else process.stdout.write(JSON.stringify(explain(args.join(' '),profile,after,scenario),null,2)+'\n');
    }
    else{let input='';for await(const chunk of process.stdin){input+=chunk;if(Buffer.byteLength(input)>8*1024*1024){input='';break;}}process.stdout.write(JSON.stringify(route(JSON.parse(input),cacheRoot(),process.argv.includes('--quality')&&process.env.NEON_QUALITY!=='0')));}
  }catch{process.stdout.write('{}');}
}
