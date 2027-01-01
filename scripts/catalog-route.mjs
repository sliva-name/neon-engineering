// Retrieval is broader than permission to inject. A hit never changes page scope.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {compilerRegistry,indexWords} from '../native-runtime/scripts/compiler-index.mjs';
import {cards} from '../native-runtime/condition-engine.mjs';
import {documentSimilarities} from './semantic.mjs';
const catalog=name=>JSON.parse(fs.readFileSync(new URL('../catalog/'+name+'.json',import.meta.url)));
const registry=compilerRegistry(),audit=catalog('compatibility-audit');
const index=catalog('index');
const reviewed=catalog('full-prompt-review');
const rules=new Map([...reviewed.baseline,...reviewed.dynamic].map(x=>[x.id,x]));
const ru=new Map(fs.readFileSync(new URL('../native-runtime/translation-index-input.jsonl',import.meta.url),'utf8').trim().split('\n').map(l=>{const x=JSON.parse(l);return [x.id,x.text]}));
const hints={
 K0097:'исследуй изучи поиск кода точка входа реализация зависимости',
 K0815:'вызовы вызывающие связи контракт зависимости потребители',
 K0821:'оптимизация ускорить производительность оптимизируй ускорь замеры',
 K0124:'рефакторинг упрости дублирование повторное использование',
 K1434:'тесты регрессия регрессионные проверка исправь ошибку',
 K0814:'удаление удаленные строки поведение регрессия',
 K0050:'краткое ревью изменений проверка diff',
 K0832:'ревью изменений git diff',
 K0918:'тестирование проверка api эндпоинт',
 K0917:'проверка cli терминал'
};
if(audit.commit!==registry.commit||index.report.commit!==registry.commit||audit.rows.length!==registry.rows.length)throw Error('catalog mismatch');
const equivalent={K0069:['K0097'],K1183:['K1618'],K1899:['K0920','K0921'],K1900:['K0920']};
export const inventory=audit.rows.map((x,i)=>{
 const row=registry.byId.get(x.id),entry=index.entries[i],card=cards.get(x.id),rule=rules.get(x.id);
 if(!row||x.id!=='K'+String(i+1).padStart(4,'0')||x.sourceSha256!==entry.sha256||x.sourceSha256!==row.sourceSha256||row.path!==entry.path)throw Error('page identity '+x.id);
 const links=x.status==='reviewed-alternative'?[...new Set(x.reason.match(/\bK\d{4}\b/g)??equivalent[x.id]??[])].filter(k=>registry.byId.has(k)&&k!==x.id):[];
 const route=['K1087','K0141','K0840','K1147','K1148','K1091'].includes(x.id)?'observed':card?.status??(x.layer==='dynamic'?'event':x.layer==='baseline'?'baseline':links.length?'linked':x.status);
 return {id:x.id,path:x.path,route,links,group:card?.group??rule?.group??null,conditions:rule?.triggers??[],reason:route==='observed'?x.reason:card?.requires.unavailable?.length?card.requires.unavailable.join(', '):x.reason};
});
const byId=new Map(inventory.map(r=>[r.id,r]));
let terms;
function inverted(){
 if(terms)return terms;
 terms=new Map();
 for(const x of inventory){
  const words=indexWords([x.path.split('/').pop().replace(/^(agent-prompt|system-prompt|system-reminder|tool-description|tool-parameter)-/,'').replace(/\.md$/,''),x.group,x.reason,registry.byId.get(x.id).positive,ru.get(x.id),hints[x.id]].join(' '));
  for(const word of new Set(words)){
   if(!terms.has(word))terms.set(word,[]);
   terms.get(word).push(x.id);
  }
 }
 return terms;
}
export function referenceHints(ids){
 return ids.slice(0,6).map(id=>byId.get(id)).filter(x=>x&&!['available','conditional','event','baseline','observed'].includes(x.route)).slice(0,3).map(x=>({
  id:x.id,route:x.route,title:x.path.split('/').pop().replace(/[^a-zA-Z0-9._-]/g,'').slice(0,90)
 }));
}
export function catalogRank(text,vector){
 const q=String(text).slice(0,2000),scores=new Map();
 for(const word of new Set(indexWords(q).slice(0,100))){
  if(/^(?:проверь|провер|реализуй|сделай|проведи|используй|запусти|изменения|пожалуйста|как|это|или|при|по|не|для|на|код|кода|the|and|with|for|from|when|use|this|only|not|check|code|please)$/.test(word))continue;
  const ids=inverted().get(word);
  if(!ids||ids.length>700)continue;
  const weight=Math.log(1+inventory.length/ids.length);
  for(const id of ids)scores.set(id,(scores.get(id)??0)+weight);
 }
 const dense=vector&&documentSimilarities(vector,inventory,registry.commit);
 const fused=new Map();
 function add(list,weight){
  list.sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).forEach(([id],i)=>fused.set(id,(fused.get(id)??0)+weight/(15+i)));
 }
 add([...scores],1);
 if(dense)add([...dense],1);
 for(const id of q.toUpperCase().match(/\bK\d{4}\b/g)??[])if(byId.has(id))fused.set(id,2);
 const best=Math.max(0,...scores.values());
 if(!dense)for(const [id,value] of fused)if(value<1&&(scores.get(id)<best*.48||scores.get(id)<2.5))fused.delete(id);
 const hits=[...fused].sort((a,b)=>b[1]-a[1]).slice(0,60).map(([id])=>byId.get(id));
 const candidates=new Set(),events=new Set(),via=[];
 for(const x of hits){
  for(const id of [x.id,...x.links]){
   const target=byId.get(id);
   if(target.route==='available')candidates.add(id);
   else if(target.route==='event')events.add(id);
   else continue;
   if(id!==x.id)via.push([x.id,id]);
  }
 }
 return {mode:dense?'hybrid':'lexical',pages:inventory.length,hits:hits.map(x=>x.id),candidates:[...candidates],events:[...events],via};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const q=process.argv.slice(2).join(' ');
 if(q==='--all')console.log(JSON.stringify(inventory,null,2));
 else if(q)console.log(JSON.stringify(catalogRank(q).hits.slice(0,10).map(id=>byId.get(id)),null,2));
 else{
  const counts={};for(const x of inventory)counts[x.route]=(counts[x.route]??0)+1;
  console.log(JSON.stringify({total:inventory.length,counts},null,2));
 }
}
