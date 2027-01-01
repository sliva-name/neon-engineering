// A small, conservative applicability layer: only explicit engineering requests
// and concrete operation families. No free-text similarity, no authorization.
// Labels are hints; raw user text and filenames are never persisted.
export function explicitFocus(input){
 const q=String(input??'').trim().slice(0,500);
 if(!q||q.startsWith('$')||q.startsWith('```')||/^(?:what is|what does|how does|что такое|что значит|как работает|как устроен|что означает|зачем|почему)/iu.test(q))return [];
 const result=[];
 const slash=/^\/(?:neon-)?(review|performance|simplify|verify|api|ui|config|workflow|security|architecture|triage|context)(?:\s|$)/i.exec(q);
 if(slash)return [slash[1].toLowerCase()];
 const engineering=/(?:\b(?:code|repo(?:sitory)?|diff|commit|pull request|database|queries|tests?|architecture|service|pipeline|application|api|cpu|memory|latency)\b|(?:код|репозитор|коммит|дифф|ревью|архитектур|сервис|запрос|сканирован|баз[аыуе] данн|проект|тест|приложен|производительност|задержк|процессор|памят))/iu.test(q);
 if(!engineering)return [];
 if(/^(?:please\s+)?(?:review|audit|inspect|analy[sz]e)\b[^\n]{0,100}\b(?:code|diff|commit|repo(?:sitory)?|pull request|architecture)|^(?:проведи\s+|сделай\s+|выполни\s+)?(?:ревью|аудит)|^(?:проверь|проанализируй|оцени)\s+[^\n]{0,100}(?:ревью|код|дифф|архитектур|коммит|репозитор)/iu.test(q))result.push('review');
 if(/^(?:please\s+)?(?:optimi[sz]e|profile|benchmark|measure|analy[sz]e)\b[^\n]{0,130}(?:performance|latency|cpu|memory|queries|throughput)|^(?:оптимизируй|профилируй|измерь|проанализируй|оцени|проверь)\s+[^\n]{0,130}(?:производительност|скорост|узк\p{L}* мест|задержк|нагрузк|cpu|памят)/iu.test(q))result.push('performance');
 if(/^(?:please\s+)?(?:simplify|refactor|remove dead code|eliminate duplicates)\b|^(?:упрости|отрефакторь|устрани дубликат|удали мёртвый код|удали мертвый код)/iu.test(q))result.push('simplify');
 if(/^(?:please\s+)?(?:verify|test|validate)\b|^(?:протестируй|проверь работоспособность|проверь корректность)/iu.test(q))result.push('verify');
 return result;
}
export function operationFamily(command){
 if(/\s(?:--help|-h|--version)(?:\s|$)/i.test(command))return null;
 if(/^(?:hyperfine\b|perf\s+(?:stat|record|report)\b|go\s+tool\s+pprof\b|go\s+test\b.*\s-bench(?:\s|=)|cargo\s+bench\b|pytest\b.*\s--benchmark-only\b|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?benchmark(?:\s|$))/i.test(command))return 'benchmark';
 return null;
}
export function surfaceOf(p){
 if(typeof p!=='string'||!p)return 'unknown';
 if(/(?:^|[\\/])(?:README|CHANGELOG|LICENSE|CONTRIBUTING)(?:\.[^/\\]+)?$|\.(?:md|rst|adoc|txt)$/i.test(p))return 'docs';
 if(/(?:^|[\\/])(?:tests?|__tests__|specs?)[\\/]|(?:[._-](?:test|spec)|_test)\.[^/\\]+$/i.test(p))return 'tests';
 if(/(?:^|[\\/])(?:hooks\.json|settings(?:\.local)?\.json|plugin\.json|mcp_config\.json)$/i.test(p))return 'hook-config';
 return 'code';
}
