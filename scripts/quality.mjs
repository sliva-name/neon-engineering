// Evidence from host events only. No shell execution, source paths or output stored.
import path from 'node:path';
import {createHash} from 'node:crypto';
import {unwrapCommand} from './shell-observation.mjs';
import {classifyTool} from './world-state.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const cmd=a=>unwrapCommand(a.CommandLine??a.command??a.Command??a.cmd);
const failure=/(?:ERR_ASSERTION|AssertionError|assertion failed|expected .{0,80}(?:got|received)|^--- FAIL: Test|^FAILED .+::.+ - assert|panicked at.*assertion)/im;
const passed=/(?:^[#ℹ]?\s*(?:pass|tests passed:)\s+[1-9]\d*\b|\b[1-9]\d* passed\b|^ok\s+\S+\s+\d+\.\d+s|^test result: ok\. [1-9]\d* passed|^Tests:\s+[1-9]\d* passed|^OK\s*$)/im;
const empty=/no tests (?:found|to run)|\b0 tests? collected|^[#ℹ]?\s*tests\s+0$|Cannot find module|ModuleNotFoundError|command not found|compilation failed|^FAIL.*build failed/im;
const run=/^(?:node\s+--test|(?:npm|yarn|bun|pnpm)\s+(?:run\s+)?test|(?:npx\s+)?(?:vitest|jest)|go test|cargo test|pytest|python3?(?: -B)? -m (?:pytest|unittest)|dotnet test|make test|phpunit|gradlew? test|mvn test)\b/;
export function beginQuality(input,t){
 if(t.explicitReadOnly||t.suppressCheckReminder||t.role==='subagent')return;
 const bug=/исправ|почини|пофикс|устрани|баг|ошибк|падает|сломал|не работа|\b(?:fix|bug|debug|regression|crash)\b/i.test(input);
 const perf=/оптимиз|ускор|производительн|optimi[sz]|speed up|performance/i.test(input);
 const refactor=/рефактор|перепиш|упрости|refactor|simplify/i.test(input);
 if(!bug&&!perf&&!refactor&&!/реализуй|добавь|внедри|доработай|измени|разработай|\b(?:implement|add|modify|create)\b/i.test(input))return;
 return {bug,perf,refactor,reads:[],references:[],search:false,revision:0,red:null,baseline:null,bench:null,green:false,paired:false,diff:false,measured:false,denials:0,notices:[]};
}
// Cross-check search hits with subsequent or earlier reads. Store only digests.
function inspect(q,name,a,c,text,cwd){
 const id=file=>hash(path.resolve(cwd||'.',file.trim().replace(/^["']|["']$/g,'')));
 const remember=(list,key,limit)=>{if(list.length<limit&&!list.includes(key))list.push(key);};
 if(/^(grep_search|search_files|search_code)$/.test(name)||/^(rg|grep|git grep)\s/.test(c)){
  if(/^(?:no (?:results|matches)|0 matches)/i.test(text.trim()))return;
  q.search=true;
  for(const line of text.split('\n').slice(0,200)){
   const hit=/^(.{1,300}?\.[a-z0-9]{1,10})(?::|$)/i.exec(line);
   if(hit)remember(q.references,id(hit[1]),128);
  }
 }
 const file=a.AbsolutePath??a.Path??a.FilePath??a.path??a.TargetFile;
 if(/^(view_file|read_file|view_code_item)$/.test(name)&&typeof file==='string')remember(q.reads,id(file),64);
 if(/^(cat|head|tail|sed -n)\s/.test(c)&&!/[;&|<>]/.test(c)){
  const files=c.match(/"[^"]+"|'[^']+'|\S+/g).slice(1);
  for(const f of files)if(!f.startsWith('-')&&/\.\w+["']?$/.test(f))remember(q.reads,id(f),64);
 }
}
function linked(q){return q.reads.filter(id=>q.references.includes(id)).length;}
function gaps(q){
 const missing=[];
 if(!q.search||q.reads.length<2)missing.push('trace callers and consumers via symbol search; inspect implementation and a distinct contract, caller or test');
 if(q.references.length>=2&&linked(q)<2)missing.push('inspect at least two files from the actual reference search, including the caller');
 if(q.bug&&!q.red)missing.push('reproduce the claimed defect with a failing assertion on unchanged production code');
 if((q.refactor||q.perf)&&!q.bug&&!q.baseline)missing.push('run passing characterization tests before changing behavior');
 if(q.perf&&!q.bench)missing.push('measure baseline on the same workload');
 return missing;
}
export function qualitySummary(q){
 if(!q)return;
 const open=gaps(q);
 if(!q.revision)open.push('no implementation edit seen');
 else {
  if(!q.green)open.push('run relevant tests on final code');
  if((q.red||q.baseline)&&!q.paired)open.push('rerun the identical test command with unchanged tests');
  if(q.perf&&!q.measured)open.push('repeat the benchmark and compare results');
  if(!q.diff)open.push('review actual git diff, including staged and new files where relevant');
 }
 if(q.changedTest)open.push('test changed after implementation; reconfirm on isolated original code');
 return {linkedReads:linked(q),reads:q.reads.length,search:q.search,red:!!q.red,baseline:!!q.baseline,revision:q.revision,paired:q.paired,green:q.green,diff:q.diff,benchBefore:!!q.bench,benchAfter:q.measured,denials:q.denials,continued:!!q.retry,open};
}
export function preflight(q,call){
 const t=classifyTool(call);
 if(!t.codeMutation||['docs','tests'].includes(t.surface)||q.revision)return;
 const missing=gaps(q);
 if(!missing.length)return;
 if(q.denials>=2)return {decision:'force_ask',reason:'Neon: missing evidence. Approve an exception only if appropriate: '+missing.join('; ')};
 q.denials++;
 return {decision:'deny',reason:'Neon: before implementation, '+missing.join('; ')+'. Test-only edits are allowed. If genuinely blocked, explain the missing evidence and limits. Do not retry unchanged or bypass restrictions.'};
}
export function recordQuality(q,e,{tool:t,result:r}){
 const {args:a={},name}=e.toolCall;
 const c=cmd(a);
 const b=e.result;
 const text=(typeof b==='string'?b:[b?.stdout,b?.stderr,b?.text,b?.output].join('\n')).slice(-64000);
 const key=hash(JSON.stringify([e.cwd,a.Cwd??a.cwd,c]));
 const exit=r.exit??Number(/(?:^|\n)Command exited with code (-?\d+)\s*$/i.exec(text)?.[1]);
 const success=!r.failed&&(exit===0||Number.isNaN(exit));
 if(success&&text.trim()&&!q.revision)inspect(q,name,a,c,text,a.Cwd??a.cwd??e.cwd);
 if(t.codeMutation&&t.surface!=='docs'&&!r.denied&&!r.invalid){
  if(!success){q.green=q.paired=q.measured=q.diff=false;return;}
  q.green=q.paired=q.measured=q.diff=false;
  if(t.surface==='tests'){
   if(q.revision)q.changedTest=true;
   else q.red=q.baseline=null;
  }else q.revision++;
  return;
 }
 if(t.gitDiff&&r.diff&&success&&!r.truncated&&q.revision)q.diff=true;
 if(name!=='run_command')return;
 if(q.revision&&t.kind==='benchmark'&&key===q.bench)q.measured=false;
 if(!q.revision&&q.baseline===key&&(!success||empty.test(text)||r.truncated))q.baseline=null;
 if(q.revision&&t.kind!=='benchmark'&&run.test(c)&&(!success||empty.test(text)||r.truncated))q.green=q.paired=false;
 if(r.denied||r.invalid||r.truncated||empty.test(text))return;
 if(t.kind==='benchmark'&&success&&/\d(?:[\d.]+)?\s*(ns\/op|ms|µs|ops\/s|req\/s|s\/iter)\b/i.test(text)){
  if(!q.revision)q.bench=key;
  else q.measured=q.bench===key;
 }
 if(t.kind==='benchmark'||!run.test(c)||/[;&|<>\n\x60]/.test(c)||/--(?:help|version|list|collect-only|dry-run)|-bench\b/.test(c))return;
 const ok=success&&passed.test(text)&&!failure.test(text)&&!/(?:\b[1-9]\d* failed\b|^[#ℹ]?\s*fail\s+[1-9]|^not ok\b|^FAIL\b)/im.test(text);
 if(!q.revision){
  if(!ok&&q.baseline===key)q.baseline=null;
  if(q.bug&&Number.isInteger(exit)&&exit!==0&&failure.test(text))q.red=key;
  if(ok){if(q.red===key)q.red=null;if(!q.bug&&(q.refactor||q.perf))q.baseline=key;}
 }else{
  q.green=ok;
  if(key===(q.red??q.baseline))q.paired=ok&&!q.changedTest;
  if(!ok)q.paired=false;
 }
}
export function instruction(q){
 let phase='trace', message='Map each requested outcome to a concrete verification. Record the entry → owner → side effects → consumers path with file/symbol references, including indirect events and alternate callers. Before production edits, search symbols and read the entry point, implementation, downstream consumers, other callers and tests. Trace success, failure and cancellation paths. Check installed framework APIs and existing helpers. Choose the smallest fix at the owning layer. '+gaps(q).slice(1).join('; ')+'. Run plain test commands separately with visible summaries. Respect user limits.';
 if(q.revision){
  phase='verify';
  message='After the last edit rerun the same targeted tests, then adjacent integration tests and project checks. Inspect git diff and untracked files. Match every requirement to evidence. Remove needless abstractions. Report failures, unknowns and commands honestly. '+(q.perf?'Repeat identical benchmark with comparable inputs; report trade-offs.':'');
 }else if(!gaps(q).length){
  phase='implement';
  message='Confirm the observed test actually covers the requested behavior. Preserve contracts and test assertions. Prefer existing framework facilities. Change only the owning layer and necessary call sites.';
 }
 if(q.notices.includes(phase))return;
 q.notices.push(phase);
 return message;
}
export function finishQuality(q,e){
 const open=qualitySummary(q).open;
 if(!q.revision||!open.length||q.retry||e.error||e.terminationReason!=='NO_TOOL_CALL'||e.fullyIdle!==true||e.continuationActive!==false||e.executionNum!==0)return;
 q.retry=true;
 return {decision:'continue',reason:'Neon final review: '+open.join('; ')+'. Only do safe authorized remaining checks. Never revert user work or fabricate missing baseline. If blocked or already done, explain the evidence and gaps and finish.'};
}
