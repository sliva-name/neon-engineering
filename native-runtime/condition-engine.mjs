import fs from 'node:fs';import crypto from 'node:crypto';
const registry=JSON.parse(fs.readFileSync(new URL('./cards.json',import.meta.url)));
if(crypto.createHash('sha256').update(JSON.stringify(registry.cards)).digest('hex')!==registry.cardsSha256)throw Error('integrity');
export const cards=new Map(registry.cards.map(c=>[c.id,c]));
export const tri=Object.freeze({yes:'true',no:'false',unknown:'unknown'});
const statuses=new Set(Object.values(tri));
const scopes=new Set(['read','local-edit','monitor','transfer','process','delegate','memory','config','skill','commit','review-post','pull-request']);
const hostAtoms=new Set([...cards.values()].flatMap(c=>c.requires.host.map(h=>h.atom)));
const localOnlyAtoms=new Set(['host.verified-diff','host.git-root-lost','host.workspace-changed','host.encoding-error']);
export function segments(text){
 const raw=String(text);const out=[];let start=0;
 for(const m of raw.matchAll(/(?<=[.!?;])\s+|\n+/gu)){const v=raw.slice(start,m.index).trim();if(v){const at=start+raw.slice(start,m.index).indexOf(v);out.push({id:'E'+(out.length+1),text:v,start:at,end:at+v.length});}start=m.index+m[0].length;}
 const v=raw.slice(start).trim();if(v){const at=start+raw.slice(start).indexOf(v);out.push({id:'E'+(out.length+1),text:v,start:at,end:at+v.length});}return out;
}
// This store never treats user statements or model output as host telemetry.
export class EvidenceStore {
 constructor(generation=1,turn=1,revision=0){this.generation=generation;this.turn=turn;this.revision=revision;this.seq=0;this.host=new Map();this.changed=new Set();}
 observe(event){
  if(!event||event.source!=='host-adapter'||!hostAtoms.has(event.atom)||!statuses.has(event.value)||event.generation!==this.generation||event.turn!==this.turn||event.revision!==this.revision||!Number.isInteger(event.seq)||event.seq<=this.seq||typeof event.subject!=='string'||!event.subject)return false;
  this.seq=event.seq;this.host.set(event.atom+'\0'+event.subject,{...event});this.changed.add(event.atom);return true;
 }
 lookup(req,subject){
  const key=req.atom+'\0'+(req.bindSubject?subject:'session'),v=this.host.get(key);
  if(!v||v.generation!==this.generation||v.turn!==this.turn||v.revision!==this.revision)return {value:tri.unknown,source:'unobserved'};
  return {value:v.value,source:'host-adapter',seq:v.seq,subject:v.subject};
 }
 nextTurn(turn,revision=this.revision){if(turn<=this.turn)throw Error('nonmonotonic turn');this.turn=turn;this.revision=revision;this.host.clear();for(const a of hostAtoms)this.changed.add(a);}
 nextRevision(revision){if(revision<=this.revision)throw Error('nonmonotonic revision');this.revision=revision;this.host.clear();for(const a of hostAtoms)this.changed.add(a);}
 drain(){const t=[...this.changed];this.changed.clear();return t;}
}
const globalReadOnly=/^(?:strictly read.only|read.only task|только чтение|строго read.only|режим строго read.only|никаких изменений)(?:[\s:.!]|$)/iu;
const explicitNoTools=/(?:\b(?:do not|don't|no|without)\s+(?:use |call |run )?(?:any )?(?:tools?|commands?)\b|(?:без|никаких)\s+(?:инструмент|команд))/iu;
const deniedScope=/^(?:не\s+(?:изменяй|меняй|запускай|публикуй|отправляй|делай|трогай)|без\s+(?:правок|изменений|публикации))/iu;
function cleanId(s){return typeof s==='string'&&/^E[1-9][0-9]*$/.test(s);}
export function validateFrames(raw,requestSegments){
 const by=new Map(requestSegments.map(x=>[x.id,x])),frames=[],errors=[];
 for(const f of Array.isArray(raw?.frames)?raw.frames:[]){
  if(!f||!cleanId(f.e)||!by.has(f.e)||typeof f.action!=='string'||typeof f.object!=='string'||!['request','report','both','negative'].includes(f.kind)||!scopes.has(f.scope)||!f.action.trim()||!f.object.trim()||f.action.length>100||f.object.length>160){errors.push('invalid-frame');continue;}
  const span=by.get(f.e);const subject=typeof f.subject==='string'&&f.subject.length<=120&&span.text.toLowerCase().includes(f.subject.toLowerCase())?f.subject:'unbound';
  const id='F'+(frames.length+1);frames.push({id,e:f.e,action:f.action,object:f.object,kind:f.kind,scope:f.scope,subject,text:span.text,start:span.start,end:span.end,source:'user-frame-inferred'});
 }
 return {frames,errors};
}
export function validateMatches(raw,frames,allowed){
 const fby=new Map(frames.map(f=>[f.id,f])),by=new Map();const errors=[];
 for(const x of Array.isArray(raw?.matches)?raw.matches:[]){
  if(!x||!allowed.has(x.id)||!cards.has(x.id)||!Array.isArray(x.f)||x.f.length===0||x.f.some(id=>!fby.has(id))||!['true','false','unknown'].includes(x.condition)||!['false','true','unknown'].includes(x.excluded)){errors.push('invalid-match');continue;}
  if(x.condition!=='true'||x.excluded!=='false')continue;
  const evidence=x.f.map(k=>fby.get(k));if(evidence.every(e=>e.kind==='negative'||deniedScope.test(e.text))){errors.push('negated-only');continue;}
  if(by.has(x.id)){errors.push('duplicate-match');continue;}
  by.set(x.id,{id:x.id,evidence,condition:x.condition,excluded:x.excluded,scopeEvidence:typeof x.scope==='string'&&scopes.has(x.scope)?x.scope:null,source:'user-frame-inferred'});
 }
 return {matches:[...by.values()],errors};
}
export function evaluateCard(c,m,store,userInput){
 const facts=[],pending=[],blocked=[];
 if(!m)return {id:c.id,state:'unknown',facts,pending:['condition'],blocked};
 if(c.status==='conditional'&&c.activationClass==='conditional-method'){pending.push('actual-premise-not-established');}else if(c.status!=='available'||c.requires.unavailable.length){blocked.push('native-capability-unavailable');}
 if(explicitNoTools.test(userInput)){blocked.push('user-no-tools');}
 for(const f of m.evidence)facts.push({atom:c.requires.predicate.atom,value:tri.yes,source:'user-frame-inferred',e:f.e,start:f.start,end:f.end,kind:f.kind});
 for(const r of c.requires.request){
  // The matcher must explicitly have established the complete card condition.
  // Request tags are inherited from that evidenced match, never from a host claim.
  const e=m.evidence.find(x=>['request','both'].includes(x.kind));
  if(!e){pending.push(r.atom);}else facts.push({atom:r.atom,value:tri.yes,source:'user-frame-inferred',e:e.e});
 }
 if(c.scope!=='read'){
  if(globalReadOnly.test(userInput.trim()))blocked.push('global-read-only');
  const scopeEvidence=m.evidence.find(f=>(f.scope===c.scope||m.scopeEvidence===c.scope)&&['request','both'].includes(f.kind)&&!deniedScope.test(f.text));
  if(!scopeEvidence)pending.push('scope.'+c.scope);
  else facts.push({atom:'scope.'+c.scope,value:tri.yes,source:'user-frame-inferred',e:scopeEvidence.e,nonAuthoritative:true});
 }
 for(const r of c.requires.host){
  const subject=r.bindSubject?(m.evidence.find(x=>x.subject!=='unbound')?.subject??'unbound'):'session';
  const hp=subject==='unbound'?{value:tri.unknown,source:'unbound-subject'}:store.lookup(r,subject);
  facts.push({atom:r.atom,...hp});
  if(hp.value===tri.no)blocked.push(r.atom);
  else if(hp.value!==tri.yes)pending.push(r.atom);
 }
 return {id:c.id,state:blocked.length?'blocked':pending.length?'awaiting-evidence':'active',facts,pending,blocked};
}
export class ConditionEngine{
 constructor(input,allowed,store=new EvidenceStore()){this.input=input;this.segments=segments(input);this.allowed=new Set(allowed);this.store=store;this.matches=[];this.frameErrors=[];this.matchErrors=[];this.states=new Map();this.index=new Map();}
 setFrames(raw){const v=validateFrames(raw,this.segments);this.frames=v.frames;this.frameErrors=v.errors;return v;}
 setMatches(raw){const v=validateMatches(raw,this.frames??[],this.allowed);this.matches=v.matches;this.matchErrors=v.errors;this.index=new Map();for(const m of this.matches){const c=cards.get(m.id);for(const r of c.requires.host){if(!this.index.has(r.atom))this.index.set(r.atom,new Set());this.index.get(r.atom).add(c.id);}}
  this.states=new Map(this.matches.map(m=>[m.id,evaluateCard(cards.get(m.id),m,this.store,this.input)]));return v;}
 update(event){if(!this.store.observe(event))return {accepted:false,changed:[]};return {accepted:true,changed:this.refresh()};}
 refresh(){const ids=new Set();for(const a of this.store.drain())for(const id of this.index.get(a)??[])ids.add(id);const changed=[];for(const id of ids){const old=this.states.get(id),m=this.matches.find(x=>x.id===id),v=evaluateCard(cards.get(id),m,this.store,this.input);this.states.set(id,v);if(old?.state!==v.state)changed.push({id,from:old?.state,to:v.state});}return changed;}
 result(){return {matched:this.matches.map(x=>x.id),active:[...this.states.values()].filter(x=>x.state==='active').map(x=>x.id),awaiting:[...this.states.values()].filter(x=>x.state==='awaiting-evidence').map(x=>x.id),blocked:[...this.states.values()].filter(x=>x.state==='blocked').map(x=>x.id),states:[...this.states.values()],frameErrors:this.frameErrors,matchErrors:this.matchErrors};}
}
// Adapter for existing WorldState's structured fields. This deliberately does
// NOT turn unbound or stale observations into subject-specific facts. Caller
// must provide the subject from trusted tool metadata, not transcript text.
const worldFields={'mcp-connection-failed':'mcpFailure','mcp-authentication':'mcpAuthFailure','hook-block':'hookBlocked','git-root-lost':'gitUnavailable','session-resumed':'resume','workspace-changed':'cwdChange','encoding-error':'encoding','verified-diff':'diff','browser-observed':'browserAction','permission-required':'permission'};
export function observedFromWorld(w,previousSeq,trustedSubjects={}){
 const out=[];for(const [a,field] of Object.entries(worldFields)){const v=w[field];if(!v||!Number.isInteger(v.seq)||v.seq<=previousSeq||(a==='verified-diff'&&v.revision!==w.revision))continue;
  const req=[...cards.values()].flatMap(c=>c.requires.host).find(x=>x.atom==='host.'+a);if(!req)continue;
  const subject=req.bindSubject?trustedSubjects[a]: 'session';if(!subject)continue;
  out.push({atom:'host.'+a,subject,value:tri.yes,source:'host-adapter',seq:v.seq,generation:w.sessionGeneration,turn:w.turn,revision:w.revision});
 }return out.sort((a,b)=>a.seq-b.seq);}
