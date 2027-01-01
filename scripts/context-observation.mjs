// Native focus is an advisory stage label, never a permission, fact, or instruction.
// Store only the typed feature set, never the label, command, path or returned data.
const tags=Object.freeze({
 review:/\b(?:audit(?:ing)?|review(?:ing)?|quality|correc(?:t|tness)|defect(?:s)?|regression(?:s)?)\b|(?:аудит|ревью|дефект|корректност|регресси)/iu,
 measure:/\b(?:metrics?|histograms?|benchmarks?|profil(?:e|ing)|performance|throughput|latency|allocations?|[cp]pu|bottleneck(?:s)?)\b|(?:метрик|замер|производительност|скорост|узк\p{L}* мест|задержк|профил)/iu,
 contract:/\b(?:contracts?|protocols?|envelopes?|wire|serialization|schema(?:s)?|compatibility|interfaces?|api boundary|message size|defaults?)\b|(?:контракт|протокол|совместимост|сериализаци|схем[ауые]|границ[аы])/iu,
 integrity:/\b(?:cdc|idempoten\w*|transactions?|checkpoints?|ack|finaliz\w*|outbox|atomic\w*|concurren\w*|race(?:s)?|retry|locks?|checksum\w*|rollback)\b|(?:идемпотент|транзакц|финализаци|согласованност|конкурентност|блокиров|контрольн\p{L}* сумм)/iu,
 simplify:/\b(?:simplif\w*|refactor\w*|duplicat\w*|dead code|legacy|redundan\w*|reuse|complexity)\b|(?:упрост|рефактор|дублирован|дубликат|м[её]ртв\p{L}* код|избыточност)/iu,
 diagnose:/\b(?:debug\w*|diagnos\w*|root cause|reproduc\w*|investigat\w*|failur\w*)\b|(?:корнев\p{L}* причин|диагност|воспроизвед|отладк|исправ\p{L}* ошиб)/iu,
 verify:/\b(?:verif\w*|validat\w*|test(?:ing|s)?)\b|(?:проверк|провер\p{L}*|тестир)/iu,
});
function features(s){const q=typeof s==='string'?s.normalize('NFKC').slice(0,1200):'';return Object.keys(tags).filter(k=>tags[k].test(q));}
export function nativeFocusFeatures(v){if(typeof v!=='string'||v.length>1200)return [];let s=v.trim();if(s.startsWith('"')&&s.endsWith('"'))try{const decoded=JSON.parse(s);if(typeof decoded==='string')s=decoded;}catch{};return features(s);}
// User text is only a weak goal prior, gated on a real repo read. Do not infer
// an engineering task from logs, ordinary explanation, or quoted instructions.
export function goalFeatures(input){const q=String(input??'').trim().slice(0,1800);if(!q||/^(?:[$`]|what (?:is|does)|how (?:does|is)|why\b|что такое|что значит|как работает|как устроен|почему|объясни|расскажи|переведи|translate|не\s+(?:проводи|делай|проверяй))/iu.test(q))return [];
 const engineering=/\b(?:code|repo(?:sitory)?|architecture|project|database|service|pipeline|tests?|software|api|scan|diff|commit|build)\b|(?:код|репозитор|архитектур|проект|баз[ауы] данн|сканирован|сервис|тест|сборк|протокол)/iu;
 if(!engineering.test(q)||!/(?:\b(?:audit|review|analyse|analyze|inspect|optimize|optimise|fix|refactor|simplify|verify|test|diagnose|investigate|improve|check)\b|(?:проведи|сделай|выполни|проанализируй|проверь|оцени|оптимизируй|исправь|упрости|найди|разберись|приведи))/iu.test(q))return [];
 // A later explicit veto is NOT rescued by a native focus.
 return features(q).filter(k=>!excludedFeatures(q).includes(k));
}
export function excludedFeatures(input){const q=String(input??'').slice(0,1800);const out=[];for(const m of q.matchAll(/(?:\b(?:no|don't|do not|skip)\s+|(?:не\s+(?:делай|проводи|проверяй|анализируй|оптимизируй)|без)\s+)([^,;.!?\n]{1,65})/giu))out.push(...features(m[1]));return [...new Set(out)];}
export const emptyContext=()=>({focus:[],focusCount:0,focusRead:false,observed:[],metrics:false});
const union=(x,y)=>[...new Set([...x,...y])].filter(k=>Object.hasOwn(tags,k));
export function observeContext(world,event,tool,result){const c=world.context??=emptyContext();
 if(tool.kind==='focus'&&!result.failed){const next=nativeFocusFeatures(event.toolCall?.args?.focus??event.toolCall?.args?.Focus);c.focusCount=Math.min(10000,c.focusCount+1);if(next.join(',')!==c.focus.join(',')){c.focus=next;c.focusRead=false;}return;}
 if(result.failed)return;
 if(tool.kind==='read'||tool.kind==='git-read'||tool.kind==='read-chain'){c.focusRead=true;c.observed=union(c.observed,c.focus);}
 if(tool.metricsRead&&result.metricsSample){c.metrics=true;c.observed=union(c.observed,['measure']);}
 // Do not infer a benchmark just because a focus name mentions one.
 if(tool.operation==='benchmark')c.observed=union(c.observed,['measure']);
}
export function contextSignal(w,t,id,{stage=false}={}){if(process.env.NEON_CONTEXT_MODE==='off'||process.env.NEON_ORCHESTRATION==='legacy')return false;if(t.contextExcluded?.includes(id))return false;
 const c=w.context??emptyContext();const repo=(w.repoReadCount??0)>0;
 if(!repo)return false;
 return (!stage&&(t.contextGoal??[]).includes(id))||c.observed.includes(id);
}
