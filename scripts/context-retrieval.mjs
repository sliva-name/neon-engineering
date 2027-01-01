// Automatic local candidate retrieval takes only fixed concept vocabulary
// derived from observed applicability, never raw project or conversation material.
// A hit is not trusted instructions: only reviewed source sections already
// attached to the applicable card may support an automatically delivered rule.
import {searchKnowledge,readKnowledge,knowledgeStatus} from './knowledge.mjs';
import crypto from 'node:crypto';
const queries={
 'context-finding':'code review verification confirmed plausible refuted cause real caller failure evidence control',
 'context-measurement':'code review efficiency repeated IO sequential operations blocking hot path benchmark control performance',
 'context-boundary':'cross file tracer callers callees contract precondition return shape timing ordering different format',
 'context-integrity':'removed behavior auditor invariant removed guard error path failure midway caller repeated timing ordering',
 'context-simplification':'simplification reuse redundant derivable state duplicate code existing helper intended behavior root cause',
};
// Reviewed portable adaptations of individual source sections, grouped by the
// actual method, not filename. Near-duplicate original sections cannot fill
// both slots, and unknown source text never becomes automatic instruction.
const methods={
 'K0055/1':['verdict','Distinguish confirmed, plausible and refuted rather than asserting every suspect.'],
 'K0833/1':['verdict','Deduplicate candidates by mechanism; retain supported or explicitly plausible ones.'],
 'K1001/1':['causality','A shared symptom or location is not proof of the same cause.'],
 'K0857/6':['caller','Trace a real caller and distinguish a lead from a proven reachable defect.'],
 'K0821/1':['efficiency','Inspect repeated I/O, blocking hot-path work and serial independent operations.'],
 'K0123/2':['efficiency','Prefer an existing equivalent helper and avoid repeated computations or I/O.'],
 'K0815/1':['caller','Compare changed preconditions, return shapes and ordering at actual caller/callee boundaries.'],
 'K0819/1':['invariant','Find where a removed behavior or error guard is preserved.'],
 'K0836/1':['failure-path','Inspect partial failure cleanup and unusual or repeated values.'],
 'K0814/1':['invariant','Name the invariant enforced by the old guard and locate its replacement.'],
 'K0124/3':['root-cause','Prefer a general mechanism addressing the underlying problem over stacked special cases.'],
};
const focusWords={review:'verify finding counterexample',diagnose:'root cause failure real caller',measure:'efficiency cost redundant work',contract:'caller precondition return shape',integrity:'ordering failure guard repeated',simplify:'reuse redundant state',verify:'expected actual verification'};
export const contextCard=c=>Object.hasOwn(queries,c.id);
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
export function contextSources(c,base,context={},deliveredMethods=[],excludedIds=[]){const baseQuery=queries[c.id];if(!baseQuery)return null;
 const status=knowledgeStatus(base);if(!status.ready)return null;
 const q=baseQuery+' '+(context.focus??[]).filter(x=>Object.hasOwn(focusWords,x)).map(x=>focusWords[x]).join(' ')+(context.metrics?' measurement baseline cost':'');
 // Rank the whole pinned index, including outside mapped modules. Data and
 // foreign platform entries may rank but cannot become automatic guidance.
 const found=searchKnowledge(q,{base,phase:'inspect',scope:'all',limit:24,semantic:false});
 const ranked=new Map(found.hits.map((h,i)=>[h.id+'/'+h.part,i]));
 const sourceOrder=c.sources.map((s,i)=>({s,i,rank:ranked.get(s.id+'/'+s.part)??Infinity})).sort((a,b)=>a.rank-b.rank||a.i-b.i);
 const refs=[],guidance=[],groups=new Set(),already=new Set(deliveredMethods);let matched=0,provenance=null,skipped=0,excludedVerified=0;const exclusions=new Set(excludedIds);
 for(const {s,rank} of sourceOrder){
  const method=methods[s.id+'/'+s.part];if(!method||groups.has(method[0]))continue;
  const x=readKnowledge([{id:s.id,part:s.part}],{base}).items[0];if(!x||sha(x.excerpt)!==s.sha256)continue;
  const ref={id:s.id,part:s.part};if(exclusions.has(s.id)){excludedVerified++;continue;}provenance??={ref,rank};
  if(already.has(method[0])){skipped++;continue;}
  if(Number.isFinite(rank))matched++;refs.push(ref);groups.add(method[0]);guidance.push(method[1]);if(refs.length===2)break;
 }
 // If every eligible method was already delivered, preserve the distinct
 // contract and its verified provenance without repeating the method text.
 const provenanceOnly=refs.length===0&&Boolean(provenance);
 if(provenanceOnly){refs.push(provenance.ref);if(Number.isFinite(provenance.rank))matched++;}
 // Every delivered rule has verified provenance; no raw source is injected.
 if(!refs.length&&!excludedVerified)return null;
 const approved=new Set(c.sources.map(s=>s.id+'/'+s.part));const unreviewedCandidates=found.hits.filter(h=>!approved.has(h.id+'/'+h.part)).slice(0,5).map(({id,part})=>({id,part}));
 return {refs,unreviewedCandidates,guidance:guidance.join(' '),methods:[...groups],deduplicated:skipped,provenanceOnly,ranking:found.ranking,corpusPages:status.indexedPages,candidates:found.hits.length,approvedMatches:matched,selection:matched?'ranked-reviewed':'verified-fallback'};
}
