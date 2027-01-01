import {fileScope} from './limits.mjs';
// Observed state of a single conversation. No user prose, raw command, raw path,
// tool output or credential is persisted. Hashes are local identity hints only.
import crypto from 'node:crypto';
import {operationFamily,surfaceOf} from './focus-observation.mjs';
import {checkFamily,ciDiagnosis,reportedCi,isCheckInformation} from './ci-evidence.mjs';
import {emptyContext,observeContext} from './context-observation.mjs';
import {unwrapCommand,inspectShell,metricSamples} from './shell-observation.mjs';
import {observeShellMutation} from './shell-mutation.mjs';
const hash=x=>crypto.createHash('sha256').update(String(x)).digest('hex');
const directEdits=new Set(['edit_file','write_file','replace_file_content','multi_replace_file_content','apply_patch','create_file','delete_file','rename_file']);
const reads=new Set(['read_file','view_file','list_dir','list_directory','grep_search','search_files','find_by_name','find_files','view_code_item','search_code','ls']);
const web=/^(?:browser_|search_web$|web_search$|web_fetch$|open_url$|read_url_content$)/;
const mcp=/^(?:call_mcp_tool$|list_resources$|read_resource$|mcp[:_]|mcp__|tool_search|list_mcp|read_mcp)/;
const delegated=/^(?:spawn_agent|subagent|run_workflow|agent_tool|send_message)/;
const tests=/^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|type-check|lint|check|build)(?:\b|:)|(?:pytest|vitest|jest|tsc|ruff|mypy|eslint|phpunit)(?:\s|$)|(?:go\s+test|cargo\s+(?:test|check)|dotnet\s+test|mvn\s+(?:test|verify)|gradle(?:w)?\s+(?:test|check)|make\s+(?:test|check)|composer\s+(?:test|check)|python3?(?:\s+-[Bq])*\s+-m\s+(?:pytest|unittest)|node\s+--test)(?:\s|$))/i;
const gitRead=/^git\s+(?:status|diff|show|log|grep|ls-files|branch\s+--show-current|rev-parse)\b/i;
const gitMutate=/^git\s+(?:commit|merge|rebase|reset|clean|switch|checkout|apply|cherry-pick|revert|add|rm|mv|stash|restore)\b/i;
const gitRisk=/^git\s+(?:push|reset|rebase|clean|merge|checkout)\b/i;
const externalMutation=/^(?:kubectl\s+(?:apply|delete)|terraform\s+apply|sudo\s+|chmod\s+|curl\s+.*(?:--data|-d)\b)/i;
const directEntry=/^(?:(?:"[^"]+\.exe"|\S+\.exe|\.\/\S+)|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:start|dev)|electron\s+\.)(?:\s|$)/i;
const verifyInfo=/\s(?:--help|-h|--version|-v)(?:\s|$)/i;
const bounded=s=>typeof s==='string'?s.slice(0,24000):'';
function command(tool){const a=tool?.args??{};const v=a.CommandLine??a.command??a.Command??a.cmd;return a.CommandLine!==undefined?unwrapCommand(v):bounded(typeof v==='string'?v:Array.isArray(v)?v.filter(x=>typeof x==='string').join(' '):'').trim();}
// No execution, shell expansion or speculative parsing. Recognize only a
// bounded expression of plain commands joined by &&. Reject pipes, ||, ;,
// redirections, substitution, comments, escapes and multiline shell syntax.
function andChain(c){
 if(c.length>=24000||/[\r\n`\\]|\$\(/.test(c))return null;
 const parts=[];let quote='',start=0;
 for(let i=0;i<c.length;i++){
  const ch=c[i];
  if(quote){if(ch===quote)quote='';continue;}
  if(ch==="'"||ch==='"'){quote=ch;continue;}
  if(ch==='&'&&c[i+1]==='&'){
   const part=c.slice(start,i).trim();if(!part||parts.length>=15)return null;
   parts.push(part);start=i+2;i++;continue;
  }
  if(/[;&|<>#()]/.test(ch))return null;
 }
 if(quote)return null;
 const last=c.slice(start).trim();if(!last)return null;parts.push(last);
 return parts;
}
function simpleCommand(c){const parts=andChain(c);return parts?.length===1?parts[0]:null;}
function normalizeGit(c){return c.replace(/^git(?:\s+-C\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|]+))+\s+/i,'git ');}
const recognizedCheck=c=>(tests.test(c)||Boolean(checkFamily(c)))&&!isCheckInformation(c);
const chainAux=c=>/^(?:cd\s+(?:"[^"]+"|'[^']+'|[^\s]+)$|echo(?:\s|$)|printf(?:\s|$)|ls(?:\s|$)|pwd(?:\s|$)|cat(?:\s|$)|head(?:\s|$)|tail(?:\s|$)|node\s+(?:"[^"]+\.[cm]?js"|'[^']+\.[cm]?js'|[^\s]+\.[cm]?js)\s+--(?:stats|help|version)\s*$)/i.test(c)||gitRead.test(normalizeGit(c));
function recognizedChain(c){const parts=andChain(c);return parts?.length>1&&parts.some(recognizedCheck)&&parts.every(p=>recognizedCheck(p)||chainAux(p));}
function ciCommand(c){const parts=andChain(c);if(!parts||!recognizedCheck(parts.at(-1))||!parts.slice(0,-1).every(p=>/^cd\s+/.test(p)&&chainAux(p)))return null;const family=checkFamily(parts.at(-1));return family?{family,fingerprint:hash('run_command\0'+c)}:null;}
export function observeReportedCi(w,input){w.reportedCi=reportedCi(input,ciCommand).map(x=>({...x,source:'reported',revision:w.revision}));}
export function currentCi(w){const observed=w.ciChecks??{};const rows=[...(w.reportedCi??[]).filter(x=>!Object.hasOwn(observed,x.fingerprint)),...Object.values(observed)];return rows.filter(x=>x.kind&&x.revision===w.revision);}
export function classifyTool(tool){
 const name=typeof tool?.name==='string'?tool.name:'';let kind='other',fingerprint=name,mutates=false,codeMutation=false,risky=false,check=false,entry=false,gitDiff=false,gitStatus=false,gitCommit=false,gitStage=false,hookConfig=false,ci=null,operation=null,localHttp=false,metricsRead=false,removal=false;
 if(/^mcp_neon[-_]engineering_focus_/.test(name)||name==='call_mcp_tool'&&/^neon[-_]engineering_focus$/.test(tool?.args?.ServerName??''))return {kind:'neon',fingerprint:hash(name),mutates:false,risky:false,check:false,entry:false};
 if(name==='update_focus')kind='focus';
 else if(directEdits.has(name)){kind='edit';mutates=true;codeMutation=true;removal=name==='delete_file';}
 else if(reads.has(name))kind='read';
 else if(name==='run_command'){
  const c=command(tool),plain=simpleCommand(c),simple=plain&&normalizeGit(plain);const shell=inspectShell(c),mutation=observeShellMutation(c);metricsRead=shell.metrics;fingerprint=name+'\0'+c;kind='shell';ci=ciCommand(c);
  // Recognize only a direct simple removal. Ambiguous/compound commands retain the general refusal rule.
  removal=Boolean(simple&&mutation.mutation&&/^(?:(?:rm|rmdir|unlink)\s+\S|git\s+(?:rm|clean)\s+\S)/i.test(simple)&&!/(?:^|\s)(?:--help|--version|--dry-run|-[^-\s]*n)(?:\s|$)/i.test(simple));
  if(simple&&(operation=operationFamily(simple))){kind='benchmark';}
  else if(simple&&recognizedCheck(simple)){kind='check';check=true;}
  else if(recognizedChain(c)&&!mutation.mutation){kind='check-chain';check=true;}
  else if(simple&&gitRead.test(simple)){kind='git-read';gitDiff=/^git\s+diff\b/i.test(simple);gitStatus=/^git\s+status\b/i.test(simple);}
  else if(simple&&gitMutate.test(simple)){kind='git-write';mutates=true;gitCommit=/^git\s+commit\b/i.test(simple);gitStage=/^git\s+add\b/i.test(simple);codeMutation=!/^git\s+(?:add|commit)\b/i.test(simple);risky=gitRisk.test(simple);}
  else if(simple&&gitRisk.test(simple)){kind='risky';risky=true;mutates=mutation.mutation;}
  else if(mutation.mutation){kind=simple?'shell-edit':'shell-composite';mutates=true;codeMutation=true;risky=mutation.risky;}
  else if(simple&&(gitRisk.test(simple)||externalMutation.test(simple))){kind='risky';risky=true;}
  else if(simple&&directEntry.test(simple)&&!verifyInfo.test(simple)){kind='entry';entry=true;}
  else if(simple&&/^curl(?:\s|$)/i.test(simple)&&/https?:\/\//i.test(simple)){kind='http';entry=true;localHttp=/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[\/\s]|$)/i.test(simple);}
  else if(simple&&/^(?:cat|rg|grep|head|tail|ls|find|sed\s+-n)(?:\s|$)/i.test(simple))kind='read';
  else if(!simple&&shell.repo)kind='read-chain';
  else if(!simple)kind='shell-composite';
 }else if(/^browser_/.test(name))kind='browser';else if(web.test(name))kind='external';else if(mcp.test(name))kind='mcp';else if(delegated.test(name))kind='delegate';
 const a=tool?.args??{};const url=a.url??a.URL??a.Url;const localBrowser=kind==='browser'&&typeof url==='string'&&/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[\/?#]|$)/i.test(url);const p=a.Path??a.AbsolutePath??a.path??a.FilePath??a.TargetFile;const candidate=typeof p==='string'?p:'';
 hookConfig=/(?:^|[\\/])(?:hooks\.json|settings(?:\.local)?\.json|plugin\.json|mcp_config\.json)$/i.test(candidate);
 return {kind,fingerprint:hash(fingerprint),mutates,codeMutation,risky,check,entry,gitDiff,gitStatus,gitCommit,gitStage,hookConfig,ci,operation,localHttp,localBrowser,metricsRead,removal,surface:surfaceOf(candidate)};
}
function classifyResult(event,tool){
 const body=event?.result;const obj=body&&typeof body==='object'&&!Array.isArray(body)?body:{};const text=typeof body==='string'?(body.length>48000?body.slice(0,24000)+'\n'+body.slice(-24000):body):[obj.stdout,obj.stderr,obj.output,obj.text].filter(x=>typeof x==='string').map(x=>x.length>24000?x.slice(0,12000)+'\n'+x.slice(-12000):x).join('\n');const err=typeof event?.error==='string'?bounded(event.error):event?.error?String(event.error):'';
 const meta=event?.resultMetadata&&typeof event.resultMetadata==='object'?event.resultMetadata:{};
 const match=/^\s*(?:Command (?:exited|finished) with (?:exit )?code|Exit code:)\s*(-?\d+)\b/i.exec(text);
 const provided=[event?.exitCode,obj.exitCode,obj.exit_code,meta.exitCode].find(x=>Number.isInteger(x));const exit=provided??(match?Number(match[1]):null);
 const denied=event?.decision==='deny'||['permission_denied','access_denied','approval_denied','denied'].includes(obj.code)||/^(?:Error:\s*)?(?:permission denied|access denied|approval (?:denied|required)|user denied|not authorized|tool call denied)\b/i.test(err)||/^\s*(?:Error:\s*)?(?:permission denied|access denied|approval denied|tool call denied)\b/i.test(text);
 const invalid=['invalid_arguments','invalid_tool_call','invalid_params'].includes(obj.code)||/^(?:Error:\s*)?(?:invalid (?:tool call|arguments|parameters)|missing required (?:argument|parameter))/i.test(err||text);
 const fail=denied||invalid||Boolean(err.trim())||event?.isError===true||obj.isError===true||exit!==null&&exit!==0||/^\s*(?:Error:|Failed:)/i.test(text);
 // No manufactured exit status: only a recognized check with explicit exit
 // or success AND a nonfailed result gets "passed".
 const outcome=denied?'denied':invalid?'invalid':fail?'failed':exit===0||obj.success===true||event?.success===true?'passed':(tool.kind==='edit'&&body!==undefined&&body!==null?'observed':'unknown');
 const truncated=meta.truncated===true||obj.truncated===true||/^\s*\[(?:output truncated|truncated output|truncated to|file truncated|the complete \d+-character output was saved|output too large)/im.test(text)||/^\s*Output (?:truncated|too large)\b/i.test(text);
 const saved=meta.savedOutput===true||obj.savedOutput===true||/^\s*\[The complete \d+-character output was saved/i.test(text);
 const partialSaved=meta.savedPartial===true||/^\s*\[The output was cut before it was saved/i.test(text);
 const diff=tool.gitDiff&&/^diff --git /m.test(text),removed=diff&&/^-(?!-)/m.test(text),added=diff&&/^\+(?!\+)/m.test(text);
 const wrapper=added&&/^\+\s*(?:(?:export\s+)?(?:abstract\s+)?class|type|struct)\s+\w*(?:Proxy|Decorator|Adapter|Wrapper|Cache)\b[^\n]*$/m.test(text);
 const connection=tool.kind==='mcp'&&fail&&(/(?:connection (?:refused|failed|closed)|failed to connect|server unavailable|transport closed|connection timeout)/i.test(err||text)||obj.code==='connection_failed');
 const encoding=tool.mutates&&fail&&(/(?:unsupported text encoding|invalid utf-?8|unsupported encoding)/i.test(err||text)||obj.code==='unsupported_encoding');
 const conflict=tool.mutates&&fail&&(/(?:file (?:has )?changed since (?:last )?read|stale file|version conflict|old_string (?:not found|does not match))/i.test(err||text)||obj.code==='stale_file');
 const timeout=fail&&(/(?:pretooluse hook (?:timed out|timeout)|hook timed out)/i.test(err||text)||obj.code==='hook_timeout');
 const diagnostic=meta.newDiagnostics===true||obj.newDiagnostics===true||Array.isArray(meta.diagnostics)&&meta.diagnostics.length>0;
 const probeMiss=tool.kind==='git-read'&&exit===128&&!denied&&!invalid&&(tool.gitStatus||/not a git repository|не является.*репозиторием/i.test(err+'\n'+text));
 const marker=!denied&&!invalid?ciDiagnosis(tool.ci?.family,text+'\n'+err):null;
 const contradiction=outcome==='passed'&&Boolean(marker);
 const diagnosis=fail?marker:null;
 const unattributed=fail&&!denied&&!invalid&&!diagnosis&&['shell-composite','check-chain','read-chain','focus'].includes(tool.kind);
 return {outcome:probeMiss?'probe-unavailable':unattributed?'unattributed':contradiction?'unknown':outcome,exit,failed:fail,probeMiss,diagnosis,unattributed,contradiction,denied,invalid,truncated,saved,partialSaved,diff,removed,added,wrapper,connection,encoding,conflict,timeout,diagnostic,metricsSample:tool.metricsRead&&metricSamples(text)};
}
export function createWorld(){return {version:1,context:emptyContext(),sessionGeneration:0,turn:0,seq:0,revision:0,turnStartRevision:0,phase:'idle',last:null,lastEdit:null,verification:null,readCount:0,repoReadCount:0,inspectRevision:0,diff:null,gitStatus:null,entry:null,external:null,mcpFailure:null,permission:null,invalid:null,truncate:null,encoding:null,conflict:null,hookTimeout:null,diagnostic:null,delegate:null,git:null,gitStage:null,browserAction:null,hookConfig:null,sensitive:null,repeatFailure:null,lastFailure:null,preflight:null,resume:null,cwdChange:null,workspaceHash:null,modelHash:null,active:[],delivered:{},pending:[],lastSnapshot:null,turnFacts:0,dirtyEpoch:0,dirtyCode:false,testEdit:null,benchmark:null,visibleRules:[],reportedCi:[],ciChecks:{},unattributed:null};}
export function beginWorldTurn(w,turn){
 const persistent={version:w.version,sessionGeneration:w.sessionGeneration,seq:w.seq,revision:w.revision,verification:w.verification,workspaceHash:w.workspaceHash,modelHash:w.modelHash,resume:w.resume&&!Object.keys(w.delivered??{}).some(k=>k.startsWith('session-restart:'))?w.resume:null,cwdChange:w.cwdChange&&!Object.keys(w.delivered??{}).some(k=>k.startsWith('cwd-changed:'))?w.cwdChange:null};
 Object.assign(w,createWorld(),persistent,{turn,turnStartRevision:w.revision,phase:'start'});return w;
}
export function sessionWorld(w,e){
 w.sessionGeneration++;if(w.sessionGeneration>1){w.resume={seq:++w.seq,generation:w.sessionGeneration,hadEdits:w.revision>0};w.verification=null;w.lastSnapshot=null;}
 updateHost(w,e);return w;
}
function updateHost(w,e){const cwd=typeof e.cwd==='string'&&e.cwd?hash(e.cwd):null;if(cwd&&w.workspaceHash&&cwd!==w.workspaceHash){w.cwdChange={seq:++w.seq};w.context=emptyContext();w.verification=null;w.ciChecks={};w.reportedCi=[];w.lastFailure=null;w.repeatFailure=null;w.unattributed=null;}if(cwd)w.workspaceHash=cwd;
 const model=typeof e.modelName==='string'&&e.modelName?hash(e.modelName):null;if(model)w.modelHash=model;}
export function hostWorld(w,e){updateHost(w,e);return w;}
export function observeWorld(w,e){
 updateHost(w,e);const t=classifyTool(e.toolCall);if(t.kind==='neon')return;
 const r=classifyResult(e,t),seq=++w.seq;w.turnFacts++;w.last={kind:t.kind,outcome:r.outcome,seq,exit:r.exit};
 if(t.risky)w.sensitive={seq,kind:t.kind,outcome:r.outcome};
 if(t.kind==='read'||t.kind==='git-read'||t.kind==='read-chain'||t.kind==='external'||t.kind==='browser'||t.kind==='mcp'){
  if(!r.failed){w.readCount++;if(t.kind==='read'||t.kind==='git-read'||t.kind==='read-chain')w.repoReadCount=(w.repoReadCount??0)+1;w.inspectRevision=w.revision;w.phase='inspect';}
 }
 if(t.gitDiff&&r.diff&&!r.failed)w.diff={seq,revision:w.revision,removed:r.removed,added:r.added,wrapper:r.wrapper};
 if(t.gitStatus&&!r.failed)w.gitStatus={seq,revision:w.revision};
 if(t.gitCommit)w.git={seq,outcome:r.outcome};if(t.gitStage&&!r.failed)w.gitStage={seq};
 if(t.hookConfig&&!r.failed)w.hookConfig={seq,revision:w.revision,kind:t.kind};
 if(t.codeMutation&&!r.failed){if(!w.dirtyEpoch||w.verification?.revision===w.revision){w.dirtyEpoch=seq;w.dirtyCode=false;}w.dirtyCode=w.dirtyCode||t.surface!=='docs';w.revision++;w.phase='edit';w.lastEdit={seq,revision:w.revision,kind:t.kind,surface:t.surface};if(t.surface==='tests')w.testEdit={seq,revision:w.revision};}
 if(t.operation==='benchmark'&&!r.failed)w.benchmark={seq,revision:w.revision,status:r.outcome};
 if(t.ci&&(r.diagnosis||r.outcome==='passed'||r.failed||r.contradiction)){w.ciChecks??={};w.ciChecks[t.fingerprint]={kind:r.diagnosis,family:t.ci.family,source:'observed',revision:w.revision,seq,status:r.outcome};const keys=Object.keys(w.ciChecks);if(keys.length>32)delete w.ciChecks[keys[0]];}
 if(r.unattributed)w.unattributed={seq,kind:t.kind,exit:r.exit};
 if(t.check){const ambiguous=t.kind==='check-chain'&&r.exit!==0&&!r.denied&&!r.invalid&&!r.diagnosis;w.verification={revision:w.revision,turn:w.turn,seq,status:ambiguous?'unknown':r.outcome==='passed'?'passed':r.failed?r.outcome:'unknown',exit:r.exit,...(r.diagnosis?{cause:r.diagnosis}:{})};w.phase=r.failed&&!ambiguous?'failure':'verify';}
 if(t.entry){w.entry={seq,revision:w.revision,status:r.outcome,kind:t.kind,localHttp:t.localHttp};w.phase=r.failed?'failure':'verify';}
 if(r.failed&&!r.probeMiss&&!r.unattributed&&(t.kind!=='check-chain'||r.denied||r.invalid||r.diagnosis)){if(w.lastFailure?.fingerprint===t.fingerprint)w.repeatFailure={seq,count:Math.min(100,(w.lastFailure.count??1)+1),kind:t.kind};else w.repeatFailure=null;w.lastFailure={seq,fingerprint:t.fingerprint,count:w.repeatFailure?.count??1,kind:t.kind,status:r.outcome,...(r.diagnosis?{cause:r.diagnosis}:{})};w.phase='failure';}
 else if(!r.failed&&w.lastFailure?.fingerprint===t.fingerprint){w.lastFailure=null;w.repeatFailure=null;}
 if(t.kind==='external'&&!r.failed)w.external={seq,kind:'web'};if(t.kind==='browser'&&!r.failed){w.external={seq,kind:'browser'};w.browserAction={seq,revision:w.revision,status:r.outcome,local:t.localBrowser};}
 if(t.kind==='mcp'&&!r.failed)w.external={seq,kind:'mcp'};
 if(t.kind==='delegate')w.delegate={seq,outcome:r.outcome};
 if(r.connection)w.mcpFailure={seq};if(r.denied)w.permission={seq,removal:t.removal===true};if(r.invalid)w.invalid={seq};if(r.truncated||r.saved||r.partialSaved)w.truncate={seq,kind:t.kind,saved:r.saved,partialSaved:r.partialSaved};if(r.encoding)w.encoding={seq};if(r.conflict)w.conflict={seq};if(r.timeout)w.hookTimeout={seq};if(r.diagnostic)w.diagnostic={seq};
 observeContext(w,e,t,r);return {tool:t,result:r};
}
export function currentVerification(w){return w.verification?.revision===w.revision&&w.verification.turn===w.turn?w.verification.status:'not-current';}
export function snapshot(w,t){return {turn:w.turn,generation:w.sessionGeneration,phase:w.phase,mode:t.semantic?.revision?t.semantic.effectiveMode:'unknown',revision:w.revision,modifiedThisTurn:w.revision>w.turnStartRevision,verification:currentVerification(w),readObserved:w.readCount>0,reviewDiffCurrent:w.diff?.revision===w.revision,failed:w.lastFailure?{kind:w.lastFailure.kind,status:w.lastFailure.status,...(w.lastFailure.cause?{cause:w.lastFailure.cause}:{})}:null,active:w.active,ci:currentCi(w).map(({kind,family,source})=>({kind,family,source})),unattributed:w.unattributed?{kind:w.unattributed.kind,exit:w.unattributed.exit}:null};}
export function observePreflight(w,e){updateHost(w,e);const t=classifyTool(e.toolCall);if(t.kind==='neon')return;const seq=++w.seq;if(t.risky)w.sensitive={seq,kind:t.kind,outcome:'proposed'};if(t.gitCommit)w.git={seq,outcome:'proposed'};w.preflight={seq,kind:t.kind,mutation:t.mutates};}
export function scopeGuard(t,e){const tool=classifyTool(e.toolCall);if(!tool.mutates)return null;
 const scope=fileScope(t,e);
 if(scope==='excluded')return {decision:'deny',reason:'Neon: target is in a directory explicitly excluded from edits.'};
 if(scope==='plan')return null;
 if(t.explicitReadOnly===true)return {decision:'deny',reason:'Neon: this task explicitly requests read-only/plan-only work. The proposed tool is a recognized mutation. No permission is granted; request a change in scope if needed.'};return null;}
