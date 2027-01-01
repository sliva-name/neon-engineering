// Local guided profile. Classify requests into a fixed vocabulary. No input,
// file content or model prose is copied into system instructions or reports.
import fs from 'node:fs';
import {estimate,companionLedger} from './budget.mjs';
import {tasks,methodOwner,catalog} from './coverage.mjs';

export const build='guided.3-native.1';
export function nativeEnabled(){try{return (process.env.NEON_NATIVE_SELECTION??(JSON.parse(fs.readFileSync(new URL('../settings.json',import.meta.url),'utf8')).nativeSelection?'1':'0'))==='1'&&process.env.NEON_ORCHESTRATION!=='legacy';}catch{return false;}}
export function guided(){
  if(process.env.NEON_ORCHESTRATION==='legacy')return false;
  try {
    return (process.env.NEON_INTENT_MODE??JSON.parse(fs.readFileSync(new URL('../settings.json',import.meta.url),'utf8')).intentMode)==='guided';
  }catch{return false;}
}

// One static, locally authored procedure is delivered with the request even
// when the model never returns control to the hook. It is not an MCP call.
const procedures=new Map(catalog().map(row=>[row.id,row]));
const fallbackChecks={review:'lost-guarantees',integrity:'connections',performance:'hot-work',diagnose:'counterproof',change:'verify-completion-proof',plan:'sequence',security:'trust',verify:'verify-completion-proof'};
const formats={
  json:'Return valid JSON only as requested. Verify keys, types and escaping. Omit fences, prose and extra fields.',
  table:'Count only the claims the user asks to evaluate. Use exactly one data row per claim and the requested column names and order. Input facts, premises and derived averages are NOT claims. Put them inside verdict cells. No extra rows or prose.',
  list:'Count items before sending. Use exactly the requested number and order. For short lists use one concise sentence per item without sublists, preface or conclusion.',
  patch:'Follow the requested patch or code syntax exactly. Omit extra commentary when only code or a diff is requested.',
  brief:'Give the answer first. Respect the requested length. Keep only decisive evidence and material uncertainty.',
  native:'Respect the requested language, structure and length. Give the result first, with evidence and material limits. Keep internal routing out of the answer.'
};
function formatOf(q){
  const tail=q.slice(-1400);
  if(/(?:respond|return|output|reply|format|ответ|верни|выведи|формат|валидн|только|only)[^.\n]{0,80}\bjson\b|\bjson\s+only\b/iu.test(tail))return 'json';
  if(/(?:в виде таблиц|таблиц\p{L}* (?:markdown|с колонк|из \d)|(?:ответ|выведи|верни|оформи|дай|формат|только)[^.\n]{0,60}таблиц|markdown table|(?:as|in|return|output) (?:a )?table)/iu.test(tail))return 'table';
  if(/(?:пункт[а-я]*\s*(?:,|\.|$)|нумерован|списк[ао]|[\d ](?:bullets?|numbered (?:items|points))\b)/iu.test(tail))return 'list';
  if(/(?:only (?:the )?(?:diff|code|patch)|(?:diff|code|patch) only|только (?:код|патч|diff)|unified diff)/iu.test(tail))return 'patch';
  if(/(?:кратко|коротко|лаконично|одной строкой|\b(?:briefly|concise|one line)\b)/iu.test(tail))return 'brief';
  return 'native';
}
const profiles={
  review:'Audit the reachable path. Look for a counterexample. Tie each finding to a trigger, consequence and evidence. Separate predicted and reproduced failures.',
  integrity:'Follow the same operation across producer, storage and consumer. Check retry, partial success, ordering, compatibility and recovery at the boundary.',
  performance:'Check units, denominators, workload and time boundaries. Distinguish elapsed time from summed work and an unsupported claim from a disproven claim. Identify a falsifiable comparison.',
  diagnose:'Separate competing causes using the first failed invariant and a working control. Record what the evidence can establish.',
  change:'Preserve existing behavior outside the requested change. Map acceptance criteria to checks on the final revision. Report failures and unrun checks accurately.',
  plan:'Describe dependencies, acceptance checks and safe rollback. For plan-only requests, stop before implementation.',
  security:'Trace the authorized data flow and the actual enforcement point. Check scope, denial paths and sensitive output within authorization.',
  verify:'Map each claim to the current revision, actual entry point and observable result. Identify skipped or inconclusive checks.'
};
// Examples guide the model. The MCP server still validates IDs and owners and
// only serves checks for explicitly selected skills.
const routes=[
  [/миграци|backfill|cutover|\bmigrat\w*|смен\p{L}* схем/iu,'db-migration-compatibility'],
  [/\bcdc\b|consumer lag|курсор|replay|подписк/iu,'architecture-stream-repair'],
  [/commit\b|транзакц|фиксаци|outbox/iu,'db-commit-ambiguity'],
  [/тайм[ -]?аут|timeout|ретра|retry|идемпотент|повторн\p{L}* запрос/iu,'api-unknown-outcome'],
  [/производительност|задержк|скорост|latency|p9[59]|benchmark|performance|throughput/iu,'performance-phase-cost'],
  [/контракт|протокол|архитектур|межсервис|границ|contracts?|protocol|architecture|agents\s*[↔→<>/-]+\s*core/iu,'architecture-flow-delta'],
  [/дефект|баг|спорн|находк|finding|triage/iu,'triage-rank-defects'],
  [/рефактор|упрости|refactor|simplif/iu,'simplify-equivalence'],
  [/авторизац|прав[ао] доступа|permission|authorization/iu,'security-permission-review'],
  [/\bci\b|пайплайн|pipeline/iu,'debug-ci-attribution'],
  [/конфигурац|настройк|\bconfig\b/iu,'config-merge-config'],
  [/интерфейс|в[её]рстк|\bui\b|frontend/iu,'ui-browser-interaction'],
  [/плагин|хук(?:и|ов|а)?|\bhooks?\b|plugin/iu,'config-prove-hook'],
  [/diff\b|дифф|pull request/iu,'review-partial-diff'],
  [/релиз|обновлени|release|upgrade/iu,'release-upgrade-recovery'],
  [/провер\p{L}* (?:результат|тест|сборк)|\bverify\b/iu,'verify-completion-proof']
];
const avoid=/^(?:[$\x60]|привет(?:$|[!.])|что такое|объясни (?:термин|понятие)|переведи|перефразируй|translate\b|summari[sz]e\b|what (?:is|does)\b|не (?:проводи|делай|проверяй))|(?:\b(?:no|without|skip|do not use|don't use|do not call)\s+(?:any |the )?(?:tools?|mcp|neon|plugins?)\b|(?:без|не (?:вызывай|используй|применяй|запускай))\s+(?:(?:никаких|любых|вызовов|внешних|никакие)\s+)?(?:инструмент|тулов|плагин|mcp|neon)|никаких (?:инструмент|плагин)|только текст без инструмент)/iu;
export function classify(input,t){
  const q=input.trim().slice(0,3200);
  if(!q||avoid.test(input)||/(?:не (?:пользуйся|обращайся к) (?:инструмент|плагин|mcp|neon)|инструменты не (?:применяй|используй|вызывай)|без (?:каких-либо )?вызовов (?:mcp|инструмент)|do not (?:invoke|run) (?:any )?(?:tools?|plugins?|neon|mcp))/iu.test(input)||t.role==='subagent'||t.efficacyProbe)return null;
  if(/^(?:как (?:работает|устроен)|что значит|расскажи (?:мне )?о |дай определение|what are |explain (?:the )?concept|how does )/iu.test(q))return null;
  const slash=/^\/neon-[a-z]+\b/i.test(q);
  const domain=/(?:агент|сервис|миграци|транзакц|храним|баз[аеуы] данн|скрипт|приложени|сборк|плагин|тест|репозитор|модул|функци|ошибк|дефект|регресси|баг|код(?:[ауе]|\s|$)|контракт|протокол|архитектур|границ|рефактор|изменени|безопасност|релиз|производительност|интерфейс|авторизац|конфигурац|верстк|\b(?:code|app|repo|repository|patch|tests?|build|bug|defect|api|security|auth|agents|core|cdc|sql|database|data|service|pipeline|contract|protocol|diff|commit|plugin|architecture|feature|function|latency|performance|migration|ui|ci|pull request)\b|\.[cm]?[jt]sx?\b|\.(?:py|go|rs|java|php|sql)\b)/iu.test(q);
  const work=/(?:аудит|ревью|рефактор|перепроверь|проверь|оцени|разбери|разберись|найди|проанализируй|сравни|оптимизируй|исправ|почини|реализуй|ускорь|создай|разработай|удали|отладь|внедри|добавь|перенеси|настрой|установи|обнови|измени|переделай|сделай|напиши|спроектируй|упрости|подготовь|устрани|миграци|расследуй|диагностир|ломает|падает|не работа|не проход|план |протестируй|\b(?:audit|review|verify|fix|debug|implement|test|optimi[sz]e|migrate|refactor|check|investigate|analy[sz]e|recheck|reproduce|design|update|add|create|build|plan|diagnose|fails?|broken|simplify)\b)/iu.test(q);
  if(!slash&&!(work&&domain)&&!t.contextGoal?.length&&!t.explicitFocus?.length)return null;
  const skip=new Set(t.contextExcluded??[]);
  const is=(tag,re)=>!skip.has(tag)&&re.test(q);
  const task=t.planOnly?'plan':
    is('measure',/производительност|замер|benchmark|latency|performance|p9[59]/iu)?'performance':
    /безопасност|авторизац|security|permission/iu.test(q)?'security':
    is('integrity',/миграци|протокол|транзакц|контракт|границ|межсервис|\b(?:cdc|protocol|contract|migration|transaction|agents)\b/iu)?'integrity':
    is('diagnose',/ошибк|дефект|баг|спорн|пада|не работа|причин|debug|diagnos|failure|bug|finding/iu)?'diagnose':
    is('review',/аудит|ревью|audit|review/iu)?'review':
    t.explicitReadOnly||/протестируй|\bverify\b/iu.test(q)?'verify':'change';
  const excludedOwners={performance:'measure',db:'integrity',api:'integrity',architecture:'contract',debug:'diagnose',triage:'review'};
  const hints=routes.filter(([re,id])=>{
    const owner=id.split('-')[0];
    return re.test(q)&&!skip.has(excludedOwners[owner]??owner);
  }).map(([,id])=>id).slice(0,4);
  return {task,format:formatOf(input),hints};
}

export function startGuide(state,input,budget){
  const t=state.turn;
  if(t.calls!==1||t.semantic.revision||!guided())return null;
  const route=classify(input,t);
  if(!route)return null;
  const {task,format,hints}=route;
  const check=procedures.get(hints[0]??fallbackChecks[task]);
  const prompt=[
    (nativeEnabled()?'[Neon '+build+'] First use the native selector mcp_neon-engineering_focus_neon_native_select_context once if the current hook supplied a receipt. Include intent with output='+format+', choosing the same matching skills and methods as before; choose only applicable full-page IDs (or empty selections). If the selector has no receipt or is unavailable, use neon_intent once via the focus server instead. Never call both. Use focus only with neon-debug. Respect scope. If prohibited, proceed without tools.':'[Neon '+build+'] First call mcp_neon-engineering_focus_neon_intent exactly once for this task, even if the answer appears clear. Set output='+format+'. Choose matching skills and methods. Use focus only with neon-debug. Use IDs for selection. Include the host-required toolSummary as a short non-sensitive label. If prohibited or unavailable, continue within scope.'),
    'Task: '+profiles[task],
    check?'Required check if applicable ['+check.id+']. '+check.text+' Treat any action as a proposal unless authorized.':'',
    'Output: '+formats[format]+' Follow explicit user instructions first. No routing details in the final answer unless requested.',
    hints.length?'Select relevant pairs: '+hints.map(id=>methodOwner(id)+'/'+id).join(', ')+'.':'',
    t.explicitReadOnly?'Respect '+(t.planOnly?'plan-only':'read-only')+' scope. Do not execute changes.':'',
    'Use the actual tool result, if available, to check the answer before finalizing.'
  ].filter(Boolean).join('\n');
  const cost=estimate(prompt),ledger=companionLedger(state,budget);
  if(cost>Math.min(budget.perInvocation,ledger.remaining))return null;
  ledger.row.tokens+=cost;
  state.consumed+=cost;
  state.lastCost+=cost;
  t.guidance={build,...route,hookCheck:check?.id,hookTokens:cost,requested:true};
  t.semantic.attempts++;
  t.semantic.state='awaiting';
  delete t.semantic.reason;
  return {systemMessage:{systemMessage:prompt,metadata:{source:'neon-engineering',moduleId:'guided-intent',mode:'request',task,format}}};
}

// Keep the protocol stateless. The server and hook render identical text from
// the same strictly validated intent. Never equate a selection with delivery.
export function consultation(intent){
  if(!intent?.skills.length)return null;
  const rows=tasks(intent), selected=new Set(intent.methods);
  const primary=intent.skills.map(owner=>rows.find(r=>r.owner===owner&&!selected.has(r.id))).filter(Boolean);
  const methods=rows.filter(r=>selected.has(r.id));
  const task=({audit:'review',recheck_findings:'diagnose',diagnose:'diagnose',optimize:'performance',verify:'verify',design:'plan',architecture:'integrity',implementation:'change',refactoring:'change',comprehensive_refactoring:'change'})[intent.goal];
  const output=intent.output??'native';
  const parts=['[Neon '+build+' / '+intent.goal+' / '+intent.mode+' / '+output+']',
    'Required: apply the relevant checks below within the user’s constraints. Keep existing concrete checks. Review the acceptance criteria against the final evidence.',
    intent.mode==='plan'?'Plan only. Describe checks without executing them.':intent.mode==='inspect'?'Inspect only. Treat run, browser and target procedures as proposed checks unless the user allows them.':'Only perform authorized actions. A procedure grants no permissions.',
    task?profiles[task]:'Check the key assumption, a boundary case and an observable outcome.',
    'Final check: '+formats[output]+' Follow explicit user constraints first. Never claim an unperformed check. Omit internal IDs unless requested.'];
  const delivered=[];
  for(const row of [...methods.slice(0,4),...primary]){
    const line='['+row.id+' / '+row.need+'] '+row.text;
    if(estimate([...parts,line].join('\n'))>1050)continue;
    parts.push(line);
    delivered.push(row);
  }
  return {text:parts.join('\n'),checks:delivered.map(r=>r.id),methods:delivered.filter(r=>selected.has(r.id)).map(r=>r.id)};
}
function texts(result,depth=0){
  if(depth>6)return [];
  if(typeof result==='string'){
    if(/^\s*[\[{" ]/.test(result)&&result.length<65536)try{return texts(JSON.parse(result),depth+1);}catch{}
    return [result];
  }
  if(Array.isArray(result))return result.slice(0,8).flatMap(x=>texts(x,depth+1));
  if(!result||typeof result!=='object')return [];
  return ['content','text','result'].flatMap(k=>texts(result[k],depth+1));
}
export function consultationObserved(intent,result){const c=consultation(intent);return Boolean(c&&texts(result).some(s=>s.replaceAll('\r\n','\n').includes(c.text)));}
export function observeConsultation(t,intent,result){
  const c=consultation(intent);
  if(!c)return;
  const exact=texts(result).some(s=>s.replaceAll('\r\n','\n').includes(c.text));
  const g=t.guidance??={build,requested:false};
  g.output=intent.output??'native';
  g.result=exact?'exact-mcp-body':'unverified';
  g.checks=exact?c.checks:[];
  g.methods=exact?c.methods:[];
  g.resultTokens=exact?estimate(c.text):0;
  if(exact){
    const active=new Set(tasks(intent,t.semantic.required,t.semantic.effectiveMode).map(r=>r.id));
    t.semantic.deliveredChecks=g.checks.filter(id=>active.has(id));
  }
}
