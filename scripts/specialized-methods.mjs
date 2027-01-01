// Optional, verified complete source retrieval. No transcript access, no actions,
// no template evaluation, no implicit permissions. The query stays in memory.
import fs from 'node:fs';
import {knowledgeRoot,searchKnowledge,verifiedIndex} from './knowledge.mjs';
import {reviewedSimilarities} from './reviewed-semantic.mjs';
import {reviewedFull,fullMode} from './full-prompt.mjs';
import {estimate} from './budget.mjs';
const read=name=>JSON.parse(fs.readFileSync(new URL('../catalog/'+name,import.meta.url),'utf8'));
const registry=read('full-prompt-review.json').dynamic.filter(r=>r.manual);
const scopes=read('specialized-scope.json');
const knownActions=['local-edit','config','memory','process','commit','pull-request','review-post','transfer','delegate','monitor','skill'];
const modes=['inspect','plan','edit'];
const phases=['start','inspect','failure','edit','verify','finish'];
const allowed=new Set(['query','phase','mode','action','limit','excludeGroups','maxTokens']);
if(scopes.schema!==1||!scopes.classes||Object.entries(scopes.classes).some(([id,c])=>!registry.some(r=>r.id===id)||!['read',...knownActions].includes(c)))throw Error('invalid specialized-scope registry');
// Word overlap on reviewed applicability is used only as a conservative lexical
// gate, not to manufacture a task or force a fixed scenario. Dense mode can
// retrieve multilingual candidates if the optional local model is installed.
const common=new Set('a an the and or of to is in it for on at by with as are be was this that from when if not can will you your they their must should may use using have has do does than then only also into these those about how all any some each which what where who would could more most same such other there its no so before after over under out manual actual native task user requested verified verify preserve project engineering method evidence scope source condition review instruction need help code please'.split(' '));
const words=s=>{const normalized=String(s).normalize('NFKC').toLowerCase().replace(/\b([a-z])\s*\/\s*([a-z])\b/g,'$1$2');return new Set((normalized.match(/[\p{L}\p{N}]+/gu)||[]).filter(w=>w.length>=2&&w.length<=48&&!common.has(w)).map(w=>w.length>5&&w.endsWith('ing')?w.slice(0,-3):w.length>4&&w.endsWith('s')?w.slice(0,-1):w));};
const genericSingle=new Set(['change','commit','review','config','branch','error','failure','native','hook','server','token','cache','git','diff','merge','test','project','method','source']);
const overlap=(a,b)=>[...a].filter(x=>b.has(x)).length;
const ann={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
export const fullMethodsTool={name:'neon_full_methods',annotations:ann,description:'Retrieve a complete compatibility-reviewed procedure when the current specialist checks leave a concrete engineering question open. Use the actual question/evidence as a short conceptual query, no secrets/logs/paths. Returns whole adapted source pages (default one, 2200 estimated tokens total), applicability conditions and SHA, not compulsory rules. The mode and action only filter methods; never grant permission. Pick none if the situation does not fit, and do not repeat solely for telemetry.',inputSchema:{type:'object',additionalProperties:false,required:['query','phase','mode'],properties:{query:{type:'string',minLength:2,maxLength:1000},phase:{type:'string',enum:phases},mode:{type:'string',enum:modes},action:{type:'string',enum:knownActions,description:'Only when the user explicitly authorizes this kind of action; omitted means read methods only.'},limit:{type:'integer',minimum:1,maximum:3},excludeGroups:{type:'array',maxItems:24,items:{type:'string',maxLength:100}},maxTokens:{type:'integer',minimum:200,maximum:2800}}}};
function valid(args){return args&&typeof args==='object'&&!Array.isArray(args)&&Object.keys(args).every(k=>allowed.has(k))&&typeof args.query==='string'&&args.query.trim().length>=2&&args.query.length<=1000&&phases.includes(args.phase)&&modes.includes(args.mode)&&(args.action===undefined||knownActions.includes(args.action))&&(args.action===undefined||args.mode==='edit')&&(args.limit===undefined||Number.isInteger(args.limit)&&args.limit>=1&&args.limit<=3)&&(args.maxTokens===undefined||Number.isInteger(args.maxTokens)&&args.maxTokens>=200&&args.maxTokens<=2800)&&(args.excludeGroups===undefined||Array.isArray(args.excludeGroups)&&args.excludeGroups.length<=24&&args.excludeGroups.every(g=>typeof g==='string'&&g.length<=100));}
const framing='Complete compatibility-reviewed source methods from the pinned local corpus. Apply only if the stated applicability actually holds. User scope and native permissions take precedence; no action/delegation/extra turn is required by retrieval. Return no selection when not applicable.';
export function fullMethodsResponse(args,base=knowledgeRoot(),options={}){
 if(!valid(args))return {isError:true,content:[{type:'text',text:'Invalid full method lookup arguments.'}]};
 const emit=(ready,reason,ranking,items=[])=>{
  const meta={tool:fullMethodsTool.name,ready,reason,ranking,sources:[],fullSources:items.map(({id,group,sha256,chars})=>({id,group,sha256,chars}))};
  return {isError:!ready,content:[{type:'text',text:'NEON_KB_META '+JSON.stringify(meta)+'\n'+framing+'\n'+(items.length?JSON.stringify(items):'No reviewed full method returned. '+reason+'.')}]};
 };
 if(!fullMode())return emit(true,'abstained','none');
 const excluded=new Set(args.excludeGroups??[]), q=words(args.query);
 if(!q.size)return emit(true,'no-match','none');
 // Unknown or newly created unclassified recipes fail closed. Native read-only
 // or plan requests can retrieve observation/analysis methods only.
 const eligible=registry.filter(r=>!excluded.has(r.group)&&scopes.classes[r.id]&&(args.action?args.mode==='edit'&&args.action===scopes.classes[r.id]:scopes.classes[r.id]==='read'));
 if(!eligible.length)return emit(true,'no-match','none');
 const candidates=new Map(eligible.map(r=>[r.id,r]));
 const index=verifiedIndex(base);if(!index)return emit(false,'corpus-not-installed','none');
 const docs=new Map(index.documents.map(d=>[d.id,d]));
 // The optional native query encoder is the only semantic model call. Rank
 // against ADAPTED applicability text and body, not the foreign host templates.
 const dense=options.semantic===false?null:reviewedSimilarities(options.queryVector,[...candidates.keys()]);
 let ranking,matched;
 if(dense){
  ranking='hybrid-reviewed-e5';
  const ranked=[...dense].flatMap(([id,sim])=>{
   const r=candidates.get(id),doc=docs.get(id);if(!r||!doc)return [];
   const p=reviewedFull(id,base);if(!p||p.layer!=='manual')return [];
   const a=words(r.reason+' '+r.group+' '+doc.title+' '+doc.description),b=words(p.body);
   const direct=[...q].filter(x=>!genericSingle.has(x)&&a.has(x));
   const sameBody=direct.filter(x=>b.has(x)).length;
   const strongLex=direct.length>0&&sameBody>0;
   const raw=.60*sim.condition+.40*sim.body;
   const score=raw+Math.min(direct.length,3)*.012+Math.min(sameBody,4)*.002;
   return [{p,hit:doc,raw,score,strongLex}];
  }).sort((a,b)=>b.score-a.score||a.p.id.localeCompare(b.p.id));
  const eligibleRanked=ranked.filter(x=>x.raw>=.79&&(x.strongLex||x.raw>=.805));
  const best=eligibleRanked[0];
  // In uncertain dense matches prefer no instruction to a wrong one. Relative
  // rank alone is not relevance; check absolute similarity and group margin.
  const runner=ranked.find(x=>best&&x.p.group!==best.p.group);
  matched=!best||!best.strongLex&&best.raw<.84&&runner&&best.score-runner.score<.006?[]:eligibleRanked.filter((x,i)=>i===0||x.strongLex&&x.score>=best.score-.025);
 }else{
  const found=searchKnowledge(args.query,{base,scope:'all',phase:args.phase,limit:24,include:[...candidates.keys()],semantic:false});
  if(!found.ready)return emit(false,found.reason,found.ranking);ranking=found.ranking;
  matched=found.hits.flatMap(hit=>{
   const r=candidates.get(hit.id);if(!r)return [];
   const p=reviewedFull(r.id,base);if(!p||p.layer!=='manual')return [];
   const applicability=words(r.reason+' '+r.group+' '+hit.title+' '+hit.description);
   const a=overlap(q,applicability), b=overlap(q,words(p.body));
   const title=words(r.group+' '+hit.title);
   const one=[...q].find(w=>w.length>=7&&!genericSingle.has(w)&&title.has(w)&&words(p.body).has(w));
   const specific=[...q].some(w=>!genericSingle.has(w)&&applicability.has(w));
   if(!(a>=2&&b>=1&&(specific||args.action))&&!one)return [];
   const score=hit.score+Math.min(a,6)*.10+Math.min(b,8)*.008;
   return [{p,hit,score}];
  }).sort((a,b)=>b.score-a.score||a.p.id.localeCompare(b.p.id));
 }
 const items=[];const seen=new Set(excluded);let budgetMiss=false;
 for(const {p,hit} of matched){
  if(items.length>=(args.limit??1))break;
  if(seen.has(p.group)||(p.covers??[]).some(g=>seen.has(g)))continue;
  const item={id:p.id,group:p.group,title:hit.title,applicability:p.reason,scopeClass:scopes.classes[p.id],sha256:p.sha256,originalSha256:p.originalSha256,adapted:p.adapted,chars:p.chars,body:p.body};
  const projected=emit(true,'matched',ranking,[...items,item]);if(estimate(projected.content[0].text)>(args.maxTokens??2200)){budgetMiss=true;continue;}
  seen.add(p.group);for(const g of p.covers??[])seen.add(g);items.push(item);
 }
 return emit(true,items.length?'matched':budgetMiss?'budget-too-small':'no-match',ranking,items);
}
