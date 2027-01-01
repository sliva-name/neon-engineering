import {methods,additionalRefs} from './methods.mjs';
// Reviewed, locally authored procedures. References are zero-based catalog rows,
// never instructions or paths to load. Extra lenses come from the model only.
const rules=[];
function add(owner,id,need,text,refs=[],when=()=>true){
  rules.push({owner:'neon-'+owner,id,need,text,refs,when});
}
export const lenses=['lifecycle','cross-contract','blind-spots','real-entry'];
const extra=(id,...contexts)=>p=>p.focus.includes(id)||contexts.some(t=>p.context.includes(t));
add('debug','timeline','inspect','Trace one attempt across callers and callbacks. Order events by operation ID. Locate the first failed invariant and separate downstream errors.',[814]);
add('debug','counterproof','inspect','Give a competing cause. For each cause identify a distinguishing observation and a reachable guard. Label confirmed, plausible or refuted. Code alone cannot confirm a runtime failure.',[54,832,2443]);
add('debug','control','run','Exercise the failing path and a working control varying one condition. Record outcomes, versions and what the experiment cannot establish.',[1433]);
add('debug','environment','inspect','Compare affected and working environments. Keep version, permissions and starting state fixed. Separate correlation from a necessary trigger.',[],p=>p.context.some(x=>['network','platform'].includes(x)));
add('debug','installed','target','Test the distributed build through its real entry on the affected platform. Trace handoff, resource availability and restart separately. Simulation or unit tests leave this blocked.',[877],extra('real-entry','artifact'));
add('debug','ownership','inspect','Trace operation ownership through retries, cancellation and teardown. Check late or duplicate completions, interleavings and exhaustion. Identify the final user-visible state.',[833],extra('lifecycle','concurrency'));
add('debug','boundary','inspect','Compare caller and callee expectations on both sides of each transfer, including failure, cleanup, return values and timing.',[814,2320],extra('cross-contract','integration'));
add('debug','second-pass','inspect','Search untouched branches first for a counterexample. Compare moved guards, defaults, partial failures and setup/cleanup symmetry.',[48,833,835],extra('blind-spots'));
add('review','line-state','inspect','Review logic independently of earlier findings. For each changed line in context, ask which input, state or event order could break it.',[49,50]);
add('review','lost-guarantees','inspect','Independently check discarded guarantees. For each deletion or replacement locate the old guarantee in the new code. Check dependent callers, moved validation and failure paths separately.',[53,813,818,825]);
add('review','language','inspect','Independently check conditions, implicit conversions, equality, captures, lifetime and error semantics against the project language and runtime.',[815,821,827]);
add('review','fresh-pass','inspect','After separate passes on logic, guarantees, calls and language, challenge findings. Reread whole functions starting in unflagged areas. Recheck moved code, defaults, extreme inputs, partial failures, dependent sites and setup/teardown symmetry.',[48,833,835]);
add('triage','verdict','inspect','Group symptoms by mechanism. Seek a reachable counterexample for each functional or performance claim. Classify as confirmed, plausible or refuted. Require observed impact for confirmation.',[54,832,2443]);
add('triage','regression','inspect','Derive supported inputs from callers, docs and tests. Compare prior good cases and guards. Look for the same defect in adjacent functions. Drop duplicates and expected behavior.',[57,1433]);
add('simplify','reuse','inspect','Compare behavior and contracts with shared helpers. Address complexity at its shared cause. Remove redundant state, branches and repetition only when equivalent. Avoid abstractions based on textual resemblance.',[122,123,1028]);
add('simplify','dead-paths','inspect','Trace static, dynamic and external consumers. Prove non-use before deleting anything. When authorized, remove proven dead code completely, including its unused reexports and stubs.',[1027,2320]);
add('simplify','validation','inspect','Preserve external input validation. Compare internal guards with contract guarantees. Prove unreachable fallbacks before removing them.',[1029]);
add('architecture','connections','inspect','Independently trace calls in both directions across modules, implementations, tests and consumers. Compare alternatives, preconditions, returns, errors, execution order and timing. Derive a safe change order.',[82,814,2320]);
add('performance','hot-work','inspect','Identify repeated I/O, computation, blocking operations, avoidable serialization or retention on a reachable hot path. Seek evidence against each proposed bottleneck.',[820,2443]);
add('performance','measure','run','Measure a representative workload with controls. For changes compare the same baseline, workload and dispersion. Separate measurements from projections.');
add('verify','cases','run','Locate project checks. Independently test the changed logic via callers using the original failure, boundary and error inputs, and a known-good control. Verify that each test reaches its intended code.',[1014,1433,2366]);
add('verify','recheck','run','Inspect the final diff, explain failures relative to baseline, correct only verified in-scope defects when authorized, then rerun the project checks.',[56,1279],p=>p.mode==='change');
add('verify','entry','target','Exercise a representative scenario through the real entry point. Inspect the observable result and side effects. Leave blocked if only a stub ran.',[877],p=>p.goal==='comprehensive_refactoring'||extra('real-entry','artifact')(p));
add('security','trust','inspect','Review authorized scope, input trust boundaries, enforcement points and sensitive data handling. Separate concrete impact from speculation.');
add('plan','sequence','plan','State the smallest sufficient steps, dependencies, unknowns, rollback and observable acceptance criteria. Do not execute a plan-only request.');
add('db','persistence','inspect','Compare schema and caller expectations. Trace constraints, transaction boundaries, retries, rollback and behavior after a partial failure.');
add('api','compatibility','inspect','Compare providers and actual consumers on input, output, error shapes, retries and compatibility.');
add('ui','states','inspect','Trace the user journey across loading, normal, empty, error and recovery states. Identify which states were observed directly.');
add('config','precedence','inspect','Trace effective value through defaults, overrides and runtime consumers. Check missing and invalid values without exposing secrets.');
add('release','distribution','inspect','Compare intended release contents to the built artifact. Check upgrade, rollback and version consistency without publishing.');
add('research','sources','inspect','Check primary material and contradictory evidence. Distinguish direct observations, dates, assumptions and unresolved facts.');
add('context','handoff','plan','Preserve decisions, constraints, evidence and unresolved questions without retaining private material.');
add('workflow','hooks','inspect','Trace triggers, permissions, reruns, failure handling and idempotence in the scoped workflow.');
// The active method list is always an explicit semantic decision. The index
// provides provenance only and is never read by the hook or the MCP server.
for(const rule of rules){
  rule.refs=[...new Set([...rule.refs,...(additionalRefs[rule.id]||[])])].sort((a,b)=>a-b);
}
export const methodIds=methods.map(m=>m.id);
export const methodOwner=id=>methods.find(m=>m.id===id)?.owner;
export const availableMethods=owners=>methods.filter(m=>owners.includes(m.owner)).map(m=>m.id);
export const catalog=()=>[
  ...rules.map(({id,owner,need,text,refs})=>({id,owner,need,text,refs,type:'core'})),
  ...methods.map(m=>({...m,type:'method'}))
];
export const checkIds=[...rules.map(r=>r.id),...methodIds];
export const targetIds=catalog().filter(r=>r.need==='target').map(r=>r.id);
export function tasks(plan,required=plan.skills,mode=plan.mode){
  const effective={...plan,mode};
  const primary=required.flatMap(owner=>rules.filter(r=>r.owner===owner&&r.when(effective)));
  const selected=(plan.methods||[]).map(id=>methods.find(m=>m.id===id)).filter(m=>m&&required.includes(m.owner));
  return [...primary,...selected].map(r=>({...r,need:mode==='plan'?'plan':r.need}));
}
export function clearEvidence(s){
  Object.assign(s,{observedEvidence:[],snapshot:[],met:[],unresolved:[],claimed:[],checked:[],target:[],done:[],blocked:[]});
}
export function record(s,kind){
  if(s?.required?.length&&!s.observedEvidence.includes(kind))s.observedEvidence.push(kind);
}
export function coverage(s){
  return tasks(s.intent,s.required,s.effectiveMode).map(({id,owner,need,refs})=>{
    const delivered=s.deliveredChecks.includes(id);
    const signal=need==='plan'||s.snapshot.includes(id==='entry'?'entry':need);
    const evidence=signal&&(need!=='target'||s.target.includes(id));
    const accounted=delivered&&s.checked.includes(id)&&evidence;
    const state=accounted?(need==='plan'?'planned':'reported'):s.blocked.includes(owner)?'blocked':
      !delivered?'pending':!s.checked.includes(id)?'open':!signal?'missing-signal':'missing-target';
    return {id,owner,need,refs,delivered,state};
  });
}
export function reconcile(t,state,{done,blocked,checked,target,met,unresolved}){
  const s=t.semantic,active=tasks(s.intent,s.required,s.effectiveMode);
  if([...met,...unresolved].some(x=>!s.intent.criteria.includes(x)))return false;
  if([...done,...blocked].some(n=>!s.required.includes(n))||
     checked.some(id=>!s.deliveredChecks.includes(id)||!active.some(r=>r.id===id))||
     target.some(id=>!active.some(r=>r.id===id&&r.need==='target')))return false;
  Object.assign(s,{claimed:done,blocked,checked,target,met,unresolved,snapshot:[...s.observedEvidence]});
  const rows=coverage(s);
  s.done=done.filter(n=>(state.delivery[n]||t.skillReads.includes(n))&&
    rows.some(r=>r.owner===n)&&rows.every(r=>r.owner!==n||['planned','reported'].includes(r.state)));
  return true;
}
