import {lenses,checkIds,clearEvidence,coverage,methodIds,methodOwner,targetIds,availableMethods} from './coverage.mjs';
import {skills} from './skills.mjs';

// The host chooses each ID explicitly. Goal and scope are metadata, never
// a lookup table for additional skills. This module has no access to the prompt.
const goals=['comprehensive_refactoring','refactoring','audit','recheck_findings',
  'diagnose','optimize','architecture','design','implementation','verify',
  'research','release','other','clarify','no_skills'];
const contextTags=['git','integration','batch','complex','concurrency','network',
  'auth','secret','build','platform','dependencies','docs','data','observability',
  'artifact','design','orchestrate','worktrees','resume','customize','explore','lifecycle'];
const names=skills.map(s=>s.name);
const criteriaIds=Array.from({length:24},(_,i)=>'C'+(i+1));
const broadSkills=['neon-triage','neon-review','neon-simplify','neon-architecture','neon-performance','neon-verify'];
const choice=list=>({type:'string',enum:list});
const many=(list,maxItems=list.length)=>({type:'array',items:choice(list),uniqueItems:true,maxItems});
const modes=['inspect','plan','change'];
const outputs=['native','json','table','list','patch','brief'];
const scopes=['repository','subsystem','change_set','local'];
const annotations={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
export const requestText='[Neon] First invoke mcp_neon-engineering_focus_neon_intent (neon_intent on neon-engineering_focus). Pick skills and methods by intent. Bind C1 etc. to concrete local checks. Respect exclusions. Use [] for no_skills or clarify. If unavailable, proceed without automatic skills.';
export const retryText='[Neon] No accepted plan. Call neon_intent once if available with goal, scope, mode, skills. Omit uncertain optional fields. Otherwise proceed without automatic skills.';
export const intentTool={
  name:'neon_intent',annotations,
  description:'Neon guided.3. Main agent: call once at the start of engineering work (audit, defect diagnosis, design, code/config changes, migration, performance or verification), unless prohibited or unavailable. Returns actual checks for the task and final answer. Choose relevant skills and up to four methods with matching skill owners. Examples: neon-api/api-unknown-outcome for retry after timeout, neon-db/db-commit-ambiguity for lost acknowledgement, neon-architecture/architecture-stream-repair for CDC gaps, neon-performance/performance-phase-cost for latency, neon-triage/triage-rank-defects for disputed findings. Set output to the user’s requested format. Omit neon-scope. Use focus only for neon-debug. Use inspect for read-only, plan for design only, change for authorized edits. Use IDs for selection and include the short toolSummary required by Antigravity. No private text or paths. No tools needed for ordinary chat.',
  inputSchema:{type:'object',additionalProperties:false,required:['goal','scope','mode','skills'],properties:{
    goal:choice(goals),scope:choice(scopes),mode:choice(modes),
    output:{...choice(outputs),description:'Set to the requested final format. Use native if unspecified.'},
    skills:many(names),exclude:many(names),context:many(contextTags),focus:{...many(lenses),description:'Only with neon-debug. Otherwise omit.'},methods:{...many(methodIds),description:'Select 1–4 directly relevant methods with matching skill owners. triage-task-evidence is for choosing the next task only. Omit unrelated methods.'},criteria:many(criteriaIds)
  }}
};
export const statusTool={
  name:'neon_status',annotations,
  description:'Optional snapshot of an explicitly selected specialist plan; never required for finishing or handing off to another agent. Account for each selected skill by ID when recording a snapshot. Use met and unresolved for task criteria IDs, separate from skill IDs. checked lists delivered check IDs actually addressed. Include a target ID also in target only for a real observed run on the intended platform. In plan mode check only planned steps. done requires actual work and evidence appropriate to the requested mode. blocked includes unavailable, inconclusive or unperformed work. Explain evidence and blockers in the user-facing result. Never report mere instruction delivery as done.',
  inputSchema:{type:'object',additionalProperties:false,required:['done','blocked'],properties:{done:many(names),blocked:many(names),checked:{type:'array',items:{type:'string',pattern:'^[a-z0-9-]+$'},maxItems:checkIds.length,uniqueItems:true,description:'Use only IDs in the delivered Neon checks, without the owner/ prefix.'},target:many(targetIds),met:many(criteriaIds),unresolved:many(criteriaIds)}}
};
function valid(args,tool){
  const {properties,required}=tool.inputSchema;
  if(!args||typeof args!=='object'||Array.isArray(args)||!required.every(k=>Object.hasOwn(args,k)))return false;
  return Object.entries(args).every(([k,v])=>{
    if(!Object.hasOwn(properties,k))return false;
    const def=properties[k];
    if(def.type==='string')return def.enum.includes(v);
    return Array.isArray(v)&&v.length<=def.maxItems&&new Set(v).size===v.length&&v.every(s=>(tool===statusTool&&k==='checked'?checkIds:def.items.enum).includes(s));
  });
}
export function parseIntent(a){
  if(!valid(a,intentTool))return null;
  const {goal,mode,scope,skills:ids,exclude=[],context=[],focus=[],methods=[],criteria=[]}=a;
  const empty=goal==='no_skills'||goal==='clarify';
  if(empty?(mode!=='inspect'||ids.length||context.length||focus.length||methods.length||(criteria.length&&goal!=='clarify')):!ids.length)return null;
  if(criteria.some((id,i)=>id!==criteriaIds[i]))return null;
  if(methods.some(id=>!ids.includes(methodOwner(id))))return null;
  if(focus.length&&!ids.includes('neon-debug'))return null;
  if(ids.some(id=>exclude.includes(id)))return null;
  return {goal,mode,scope,...(a.output?{output:a.output}:{}),skills:[...ids],exclude:[...exclude],context:[...context],focus:[...focus],methods:[...methods],criteria:[...criteria]};
}
export function parseStatus(a){
  return valid(a,statusTool)&&a.done.length+a.blocked.length>0&&!a.done.some(x=>a.blocked.includes(x))
    &&!(a.met||[]).some(x=>a.unresolved?.includes(x))
    &&(a.target||[]).every(x=>a.checked?.includes(x))
    ?{done:[...a.done],blocked:[...a.blocked],checked:a.checked||[],target:a.target||[],met:a.met||[],unresolved:a.unresolved||[]}:null;
}
// Only static labels are returned. Do not retain unknown keys, values or tool output.
export function planIssue(a){
  const schema=intentTool.inputSchema;
  if(!a||typeof a!=='object'||Array.isArray(a))return 'invalid-arguments';
  const missing=schema.required.find(k=>!Object.hasOwn(a,k));
  if(missing)return 'missing-'+missing;
  if(Object.keys(a).some(k=>!Object.hasOwn(schema.properties,k)))return 'unknown-field';
  for(const [k,v] of Object.entries(a)){
    const def=schema.properties[k];
    if(def.type==='string'?!def.enum.includes(v):
       !Array.isArray(v)||v.length>def.maxItems||new Set(v).size!==v.length||v.some(x=>!def.items.enum.includes(x)))return 'invalid-'+k;
  }
  if(a.criteria?.some((x,i)=>x!==criteriaIds[i]))return 'criteria-order';
  if(a.skills.some(id=>a.exclude?.includes(id)))return 'excluded-skill';
  if(a.methods?.some(id=>!a.skills.includes(methodOwner(id))))return 'method-owner';
  if(a.focus?.length&&!a.skills.includes('neon-debug'))return 'focus-owner';
  return 'goal-skill-mismatch';
}
// Repair only optional annotations on a valid, explicit engineering plan.
// Enforce the full strict schema on the repaired object at both endpoints.
export function receiveIntent(a){
  const strict=parseIntent(a);
  if(strict)return {value:strict};
  const issue=planIssue(a);
  if(!a||typeof a!=='object'||Array.isArray(a))return {value:null,issue};
  const {methods,focus,context,criteria,...base}=a;
  const core=parseIntent(base);
  if(!core?.skills.length)return {value:null,issue};
  const repaired={...base},skipped=[];
  for(const [key,items] of Object.entries({methods,focus,context,criteria})){
    if(items===undefined)continue;
    if(parseIntent({...base,[key]:items})){repaired[key]=items;continue;}
    skipped.push(key);
    if(key==='criteria'||!Array.isArray(items)||items.length>256)continue;
    // Keep only individually valid, explicitly selected options. No inference.
    repaired[key]=[...new Set(items.filter(id=>parseIntent({...base,[key]:[id]})))];
  }
  return {value:parseIntent(repaired),issue,skipped};
}
export function correction(issue){
  const hint={
    'invalid-goal':'Use an allowed goal, e.g. diagnose, audit, implementation, other.',
    'invalid-scope':'scope must be local, change_set, subsystem or repository.',
    'invalid-mode':'mode must be inspect, plan or change. Never expand permissions.',
    'invalid-skills':'Use distinct installed neon-* IDs. Exclude the automatic neon-scope.',
    'invalid-exclude':'Use only installed specialist IDs in exclude. Keep all restrictions.',
    'excluded-skill':'Remove excluded skills from skills. Preserve exclude.',
    'unknown-field':'Remove undeclared keys. Preserve restrictions.',
    'goal-skill-mismatch':'Engineering work requires explicit skills. For clarify or no_skills use inspect and [].'
  }[issue]||'Use the required fields goal, scope, mode and skills.';
  return '[Neon] Plan rejected ('+issue+'). '+hint+' If a corrected plan would help, call neon_intent again, keeping all exclusions. Otherwise continue the native task. No automatic retry.';
}
// Only Antigravity transport metadata, not an instruction.
export function stripToolSummary(args){
  if(!args||typeof args!=='object'||Array.isArray(args)||!Object.hasOwn(args,'toolSummary'))return args;
  const {toolSummary,...strict}=args;
  return strict;
}
export function semanticCall(name,args){
  let tool;
  if(name==='call_mcp_tool'){
    if(!/^neon[-_]engineering_focus$/.test(String(args.ServerName??'').replace(/^\"|\"$/g,'')))return null;
    tool=String(args.ToolName??'').replace(/^\"|\"$/g,'');
    args=args.Arguments;
  }else tool=/^mcp_neon[-_]engineering_focus_(neon_intent|neon_status|neon_native_select_context)$/.exec(name)?.[1];
  if(!['neon_intent','neon_status','neon_native_select_context'].includes(tool))return null;
  if(typeof args==='string'){
    try{args=args.length<=16384?JSON.parse(args):null;}catch{args=null;}
  }
  args=stripToolSummary(args);
  if(tool==='neon_native_select_context')return args?.intent?{tool:'neon_intent',native:true,...receiveIntent(args.intent)}:null;
  return tool==='neon_intent'?{tool,...receiveIntent(args)}:{tool,value:parseStatus(args)};
}

export function applyIntent(t,intent){
  const old=t.semantic,prev=old.intent;
  const same=prev&&['goal','mode','scope','output'].every(k=>prev[k]===intent[k])&&
    ['skills','exclude','context','focus','methods','criteria'].every(k=>prev[k].length===intent[k].length&&prev[k].every(x=>intent[k].includes(x)));
  if((old.revision||0)>=3||same)return false;
  const denied=new Set([...t.excluded,...intent.exclude]);
  t.excluded=[...denied];
  const required=intent.skills.filter(n=>!denied.has(n));
  const tags=required.map(id=>skills.find(s=>s.name===id).tag);
  const inactive=!required.length;
  // No tool result or plan can grant privileges. Never relax a prior veto.
  if(intent.mode==='plan')t.planOnly=true;
  if(intent.mode!=='change'&&intent.goal!=='clarify')t.inspectOnly=true;
  t.readOnly=inactive||t.inspectOnly||t.planOnly||intent.mode!=='change';
  t.intent=intent.goal;
  t.tags=inactive?[]:[...new Set(['work',...tags,...intent.context,
    ...(intent.goal==='comprehensive_refactoring'&&broadSkills.every(id=>required.includes(id))?['quality-pass']:[]),
    t.readOnly?'read-only':'implement'])];
  t.assessedSignals=[...t.observed];
  t.semantic={state:'model',attempts:old.attempts,intent,revision:(old.revision||0)+1,
    effectiveMode:inactive?(intent.goal==='clarify'?'clarify':'no_skills'):t.planOnly?'plan':t.readOnly?'inspect':'change',
    required,filtered:intent.skills.filter(n=>denied.has(n)),deliveredChecks:[]};
  clearEvidence(t.semantic);
  return true;
}
export function summary(t,state){
  const s=t.semantic;
  if(!s.revision)return s;
  const open=s.required.filter(x=>!s.done.includes(x)&&!s.blocked.includes(x));
  const undelivered=s.required.filter(x=>!state.delivery[x]&&!t.skillReads.includes(x));
  const available=availableMethods(s.required);
  const activeCriteria=s.required.length?s.intent.criteria:[];
  const outstanding=activeCriteria.filter(id=>!s.met.includes(id)&&!s.unresolved.includes(id));
  const acceptance={required:activeCriteria,met:s.met,unresolved:s.unresolved,open:outstanding};
  const outcome=!s.required.length?'inactive':open.length||outstanding.length?'open':
    s.blocked.length||s.unresolved.length?'blocked':s.skipped?.length?'partial':!s.intent.criteria.length?'no-criteria':
    s.effectiveMode==='plan'?'planned':'reported';
  return {...s,open,undelivered,coverage:coverage(s),acceptance,outcome,
    selectedMethods:available.filter(id=>s.intent.methods.includes(id)),
    optionalMethods:available.filter(id=>!s.intent.methods.includes(id))};
}
