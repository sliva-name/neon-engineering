import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {auditCorpus,reviewedFull,baselineRule,selectFull} from '../scripts/full-prompt.mjs';
import {route,report} from '../scripts/router.mjs';
import {guided} from '../scripts/guided.mjs';
import {goal,trace} from '../validation/context-fixture.mjs';
const corpus=process.env.NEON_TEST_CORPUS||process.env.NEON_KNOWLEDGE_DIR;
const ready=corpus&&fs.existsSync(path.join(corpus,'knowledge-index.json.gz'));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const manifest=JSON.parse(fs.readFileSync(new URL('../catalog/compatibility-audit.json',import.meta.url)));
test('every one of 2513 pages has a unique audit row, disposition and hash; original content not bundled',()=>{
 assert.equal(manifest.pages,2513);assert.equal(manifest.rows.length,2513);assert.equal(new Set(manifest.rows.map(x=>x.id)).size,2513);
 assert.equal(Object.values(manifest.counts).reduce((a,b)=>a+b,0),2513);
 assert.equal(manifest.counts['reference-data'],656);assert.equal(manifest.rows.filter(r=>['tool-description','tool-parameter'].includes(r.kind)).length,373);
 for(const row of manifest.rows){assert.ok(row.reason&&row.status&&/^[a-f0-9]{64}$/.test(row.sourceSha256)&&/^[a-f0-9]{64}$/.test(row.draftSha256));if(row.layer)assert.ok(row.adaptedSha256);else assert.equal(row.adaptedSha256,null);}
});
test('recompute compatibility audit on every verified page and baseline from exact full bodies',{skip:!ready},()=>{
 assert.deepEqual(auditCorpus(corpus),manifest);const b=baselineRule(corpus);assert.ok(b);assert.deepEqual(b.pages.map(x=>x.id),['K0920','K0921','K1029','K1031','K1153','K1184','K1239','K1157','K1249','K1023','K1209','K1193','K1226','K2061','K0835']);assert.match(b.text,/trigger: always_on/);
 for(const x of b.pages){const p=reviewedFull(x.id,corpus);assert.ok(b.text.includes(p.body));assert.equal(sha(p.body),x.sha256);}
 assert.ok(!b.text.includes('${'));
 const adapted=reviewedFull('K0815',corpus);assert.match(adapted.body,/native code search or rg through run_command/);assert.match(adapted.body,/return shape/);
 assert.equal(reviewedFull('K1001',corpus),null); // templated grader is not an agent-wide prompt
 assert.equal(reviewedFull('K0055',corpus).adapted,true);
 assert.match(reviewedFull('K0055',corpus).body,/Code inspection alone is not runtime confirmation/);
 assert.equal(reviewedFull('K0917',corpus).adapted,false);
});
test('invalid corpus, wrong role, no permission, duplicates and insufficient budget abstain',{skip:!ready},t=>{
 const old=process.env.NEON_PROMPT_MODE;process.env.NEON_PROMPT_MODE='full';t.after(()=>{if(old===undefined)delete process.env.NEON_PROMPT_MODE;else process.env.NEON_PROMPT_MODE=old;});
 const w={revision:1},ro={explicitReadOnly:true};
 assert.equal(selectFull('api-runtime',w,ro,{base:corpus}),null);
 assert.equal(selectFull('wrapper-contract',w,ro,{base:corpus}),null); // no observed diff
 assert.equal(selectFull('context-boundary',w,ro,{base:corpus,already:['caller']}),null);
 assert.equal(selectFull('context-boundary',w,ro,{base:corpus,maxTokens:20}),null);
 assert.equal(reviewedFull('K0815','/ nonexistent'),null);
 const full=selectFull('context-boundary',w,ro,{base:corpus});
 assert.ok(full.text.includes(reviewedFull(full.id,corpus).body));assert.equal(full.sha256,reviewedFull(full.id,corpus).sha256);
});
test('native read-only audit delivers complete reviewed pages, with correct provenance and no forced tools or Stop continuation',{skip:!ready},t=>{
 const old=process.env.NEON_PROMPT_MODE,oldKb=process.env.NEON_KNOWLEDGE_DIR;process.env.NEON_PROMPT_MODE='full';process.env.NEON_KNOWLEDGE_DIR=corpus;
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'neon-full-'));
 t.after(()=>{fs.rmSync(base,{recursive:true,force:true});if(old===undefined)delete process.env.NEON_PROMPT_MODE;else process.env.NEON_PROMPT_MODE=old;if(oldKb===undefined)delete process.env.NEON_KNOWLEDGE_DIR;else process.env.NEON_KNOWLEDGE_DIR=oldKb;});
 const go=(hookEventName,e={})=>route({hookEventName,conversationId:'full-prompt-fixture',rootConversationId:'full-prompt-fixture',lastUserInput:goal,initialNumSteps:0,...e},base);
 let i=0,steps=[];const pre=()=>{const r=go('PreInvocation',{invocationNum:i++});steps.push(...(r.injectSteps??[]));};
 go('SessionStart');pre();
 for(const [focus,name,args,result] of trace){go('PostToolUse',{toolCall:{name:'update_focus',args:{focus}},result:'Focus updated'});go('PostToolUse',{toolCall:{name,args},result});pre();}
 for(let j=0;j<3;j++)pre();
 const row=report(base)[0],methods=steps.filter(x=>x.systemMessage.metadata.fullPrompt);
 console.log('FULL_AUDIT_REPLAY',JSON.stringify({full:row.context.fullPrompts,estimatedTokens:row.estimatedTokens,budget:row.companionBudget,modules:row.modules,knowledgeCalls:row.knowledge.calls}));
 assert.ok(methods.length>=4);assert.equal(methods.length,row.context.fullPrompts.length);assert.equal(new Set(methods.map(x=>x.systemMessage.metadata.fullPrompt.group)).size,methods.length);
 for(const {systemMessage:s} of methods){const p=reviewedFull(s.metadata.fullPrompt.id,corpus);assert.ok(s.systemMessage.includes(p.body));assert.equal(s.metadata.fullPrompt.sha256,sha(p.body));}
 assert.ok(row.context.fullPrompts.some(x=>x.group==='simplification'));assert.ok(row.context.fullPrompts.some(x=>x.group==='efficiency'));assert.ok(row.context.fullPrompts.some(x=>x.group==='caller'));
 assert.equal(row.work.editCount,0);assert.equal(row.knowledge.calls,0);assert.equal(row.semantic.attempts,guided()?1:0);assert.equal(row.trace.post,0);assert.deepEqual(go('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true}),{});
 assert.ok(!JSON.stringify(row).includes('Review the requested code for reuse'));
});
test('ordinary nonengineering prompt receives no dynamic corpus pages',{skip:!ready},t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'neon-full-casual-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const go=(hookEventName,e={})=>route({hookEventName,conversationId:'non-engineering',lastUserInput:'Расскажи смешную историю',initialNumSteps:0,...e},base);
 go('SessionStart');assert.deepEqual(go('PreInvocation',{invocationNum:0}),{});assert.deepEqual(go('Stop',{terminationReason:'NO_TOOL_CALL'}),{});assert.deepEqual(report(base)[0].context.fullPrompts,[]);
});

test('review batch 01 preserves native roles, source trust and permission boundaries',{skip:!ready},()=>{
 const b=baselineRule(corpus);
 assert.match(b.text,/Only use project instructions designated by the native host/);
 assert.match(b.text,/Do not route around a deny rule by switching tools/);
 assert.match(b.text,/If the request is unrelated to it, answer normally/);
 for(const id of ['K1019','K1129','K1149','K1148','K1158','K1087','K1273']){
  const p=reviewedFull(id,corpus);assert.equal(p.layer,'manual');assert.equal(p.manual,true);assert.equal(p.triggers.length,0);
 }
 assert.match(reviewedFull('K1158',corpus).body,/read_file.*edit_file/);
 assert.match(reviewedFull('K1273',corpus).body,/if the cause is confirmed/i);
 for(const id of ['K0981','K1073','K1230','K1039','K0998','K0954','K0970','K1060','K1192','K1236','K1229']){
  assert.equal(reviewedFull(id,corpus),null);
 }
});

test('review batch 02 keeps resource access, native permission and source verification scoped',{skip:!ready},()=>{
 const b=baselineRule(corpus);
 assert.match(b.text,/Reach|being reachable does not make them provided/);
 assert.match(b.text,/Make the scope of any requested approval explicit/);
 for(const id of ['K1178','K1118','K1257','K1261']){
  const p=reviewedFull(id,corpus);assert.equal(p.layer,'manual');assert.equal(p.triggers.length,0);
 }
 assert.match(reviewedFull('K1178',corpus).body,/read_url_content/);
 assert.match(reviewedFull('K1261',corpus).body,/Never turn certificate checks off/);
 for(const id of ['K1278','K1286','K1264','K0969','K0926','K0989','K1065','K1123','K1130','K1269','K0980'])assert.equal(reviewedFull(id,corpus),null);
});

test('review batches 03 and 04: no unsupported permission, role or event assertions; real cwd changes activate native path method',{skip:!ready},()=>{
 const b=baselineRule(corpus);
 assert.match(b.text,/Delegate only when the payoff clearly exceeds that overhead/);
 assert.match(b.text,/Stop only the programs that you started/);
 const gather=reviewedFull('K0832',corpus);assert.equal(gather.layer,'manual');assert.match(gather.body,/valid but empty, report that/);assert.match(gather.body,/not consent to review unrelated local work/);
 const target=reviewedFull('K0830',corpus);assert.equal(target.layer,'manual');assert.match(target.body,/remote fetch is authorized/);
 for(const id of ['K1895','K1475','K1622','K1883','K2073','K1296','K0952','K1095','K0922','K1062','K1182'])assert.equal(reviewedFull(id,corpus),null);
 const full=selectFull('cwd-changed',{revision:1,cwdChange:{seq:1}},{explicitReadOnly:true},{base:corpus});
 assert.equal(full.id,'K2136');assert.match(full.text,/reconfirm the directory and repository/);
 assert.equal(selectFull('cwd-changed',{revision:1},{explicitReadOnly:true},{base:corpus,already:['cwd-reconfirm']}),null);
});

test('review batch 05: uncertain check evidence and interrupted effects stay separate',{skip:!ready},()=>{
 const full=selectFull('check-unknown',{revision:1,verification:{status:'unknown',revision:1}},{},{base:corpus});
 assert.equal(full.id,'K1456');assert.match(full.text,/report it as unverified/);
 const interrupted=reviewedFull('K2074',corpus);assert.equal(interrupted.layer,'manual');assert.match(interrupted.body,/respect any actual refusal or user cancellation/);
 for(const id of ['K1431','K1423','K2059','K1505','K2091','K1944'])assert.equal(reviewedFull(id,corpus),null);
});

test('review batches 06-09: native edit conflict and missing check use full scoped instructions',{skip:!ready},()=>{
 const w={revision:2,turnStartRevision:1,lastEdit:{revision:2}};
 const conflict=selectFull('edit-conflict',w,{},{base:corpus});assert.equal(conflict.id,'K1909');
 assert.match(conflict.text,/do not repeat the write/);assert.match(conflict.text,/still-authorized targeted change/);
 const verify=selectFull('check-needed',w,{},{base:corpus});assert.equal(verify.id,'K1434');
 assert.match(verify.text,/Report unrelated pre-existing failures separately/);assert.match(verify.text,/keep every legitimate input working/);
 assert.equal(selectFull('check-needed',w,{explicitReadOnly:true},{base:corpus}),null);
 assert.equal(selectFull('check-needed',w,{planOnly:true},{base:corpus}),null);
 assert.equal(selectFull('check-needed',w,{},{base:corpus,maxTokens:20}),null);
 for(const id of ['K1293','K1979','K2052','K1585','K1910','K1458','K1492'])assert.equal(reviewedFull(id,corpus).layer,'manual');
 for(const id of ['K2094','K1315','K2080','K1321','K1807','K1847','K2096'])assert.equal(reviewedFull(id,corpus),null);
});

test('review batches 10-11: similar complete and partial saved-output variants are mutually exclusive',{skip:!ready},t=>{
 const b=baselineRule(corpus);assert.match(b.text,/read-deny rules remain denied through Git/);
 const cases=[
  [{saved:true,partialSaved:false},'K1568'],
  [{saved:false,partialSaved:true},'K1983'],
  [{saved:true,partialSaved:true},'K1983'],
  [{saved:false,partialSaved:false},null]
 ];
 for(const [truncate,expected] of cases){
  const found=selectFull('saved-output',{truncate},{},{base:corpus});assert.equal(found?.id??null,expected);
 }
 const old=process.env.NEON_KNOWLEDGE_DIR;process.env.NEON_KNOWLEDGE_DIR=corpus;
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'neon-output-variants-'));
 t.after(()=>{fs.rmSync(base,{recursive:true,force:true});if(old===undefined)delete process.env.NEON_KNOWLEDGE_DIR;else process.env.NEON_KNOWLEDGE_DIR=old;});
 for(const [name,meta,expected] of [['complete',{truncated:true,savedOutput:true},'K1568'],['partial',{truncated:true,savedPartial:true},'K1983'],['ambiguous',{truncated:true,savedOutput:true,savedPartial:true},'K1983']]){
  const go=(hookEventName,e={})=>route({hookEventName,conversationId:'native-output-'+name,rootConversationId:'native-output-'+name,lastUserInput:'Inspect code read-only',initialNumSteps:0,...e},base);
  go('SessionStart');go('PreInvocation',{invocationNum:0});
  go('PostToolUse',{toolCall:{name:'read_file',args:{path:'src/main.go'}},result:'output excerpt',resultMetadata:meta});
  const found=(go('PreInvocation',{invocationNum:1}).injectSteps??[]).map(x=>x.systemMessage?.metadata?.fullPrompt).filter(x=>x?.id=== 'K1568'||x?.id==='K1983');
  assert.deepEqual(found.map(p=>p.id),[expected]);
 }
 for(const id of ['K1378','K2012','K1601','K2022'])assert.equal(reviewedFull(id,corpus).layer,'manual');
 for(const id of ['K1616','K1308','K1545','K0073','K2013'])assert.equal(reviewedFull(id,corpus),null);
});

test('review batches 12-16: scoped methods retain evidence without role impersonation or unsafe browser shortcuts',{skip:!ready},()=>{
 const w={revision:1,sensitive:{seq:1,kind:'shell',outcome:'proposed'}};
 assert.equal(selectFull('risky-observed',w,{},{base:corpus,maxTokens:1200}),null);
 const full=selectFull('risky-observed',w,{},{base:corpus,maxTokens:1600});assert.equal(full.id,'K1040');
 assert.match(full.text,/Do not stash, commit, reset, clean or overwrite/);
 assert.match(full.text,/cannot override native permission/);
 const web=reviewedFull('K0879',corpus);assert.equal(web.layer,'manual');assert.doesNotMatch(web.body,/--no-sandbox|xargs -r kill|set-cookie/);
 assert.match(web.body,/do not kill its listener/);assert.match(web.body,/console errors and network outcomes/);
 const tui=reviewedFull('K0883',corpus);assert.equal(tui.layer,'manual');assert.match(tui.body,/fresh unique session you own/);
 for(const id of ['K0129','K0141','K0056','K0022','K0049','K1736','K1735','K0803','K0992','K0122','K0121'])assert.equal(reviewedFull(id,corpus).layer,'manual');
 for(const id of ['K0033','K0090','K0861','K1071','K0857','K0943','K0958','K1846','K1616'])assert.equal(reviewedFull(id,corpus),null);
});

test('review batch 17: retained specialized requests never force tool alternatives or weaken native permissions',{skip:!ready},()=>{
 for(const id of ['K1460','K2139','K1935','K1838','K0839'])assert.equal(reviewedFull(id,corpus).layer,'manual');
 assert.match(reviewedFull('K2139',corpus).body,/never route around the refusal/);
 assert.match(reviewedFull('K1935',corpus).body,/Do not blindly rewrite/);
 assert.match(reviewedFull('K0839',corpus).body,/only when the user explicitly includes them/);
 for(const id of ['K1299','K1367','K2095','K1266','K1628'])assert.equal(reviewedFull(id,corpus),null);
});

test('review batch 18: newly observed diagnostics are not causal proof; file integrity check is scoped',{skip:!ready},()=>{
 const full=selectFull('new-diagnostics',{revision:2,diagnostic:{seq:1}},{},{base:corpus});assert.equal(full.id,'K1833');
 assert.match(full.text,/newly observed, not necessarily newly introduced/);assert.match(full.text,/compare relevant revisions or checks/);
 for(const id of ['K1627','K1816'])assert.equal(reviewedFull(id,corpus).layer,'manual');
 assert.match(reviewedFull('K1627',corpus).body,/current bytes and destination match the user/);
 for(const id of ['K0825','K2095','K1310','K1916','K2024','K0102'])assert.equal(reviewedFull(id,corpus),null);
});

test('review batches 19-21: actual denial subtype selects one complete native rule and preserves original encoding',{skip:!ready},t=>{
 const old=process.env.NEON_KNOWLEDGE_DIR;process.env.NEON_KNOWLEDGE_DIR=corpus;
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'neon-refusal-variants-'));
 t.after(()=>{fs.rmSync(base,{recursive:true,force:true});if(old===undefined)delete process.env.NEON_KNOWLEDGE_DIR;else process.env.NEON_KNOWLEDGE_DIR=old;});
 const cases=[
 ['rm','run_command',{command:'rm -rf ./generated'},'K1589'],
 ['git-rm','run_command',{command:'git rm src/old.go'},'K1589'],
 ['delete','delete_file',{path:'src/old.go'},'K1589'],
 ['dry','run_command',{command:'git clean -n'},'K1540'],
 ['read','read_file',{path:'private.md'},'K1540'],
 ['complex','run_command',{command:'echo hi && rm -rf ./generated'},'K1540']
 ];
 for(const [name,tool,args,expected] of cases){
  const go=(hookEventName,e={})=>route({hookEventName,conversationId:'refusal-'+name,rootConversationId:'refusal-'+name,lastUserInput:'Inspect the repository',initialNumSteps:0,...e},base);
  go('SessionStart');go('PreInvocation',{invocationNum:0});
  go('PostToolUse',{toolCall:{name:tool,args},result:{code:'permission_denied',error:'permission denied'},decision:'deny',isError:true});
  const rows=(go('PreInvocation',{invocationNum:1}).injectSteps??[]).map(x=>x.systemMessage?.metadata?.fullPrompt).filter(x=>x?.id==='K1589'||x?.id==='K1540');
  assert.deepEqual(rows.map(x=>x.id),[expected]);
 }
 const enc=selectFull('encoding-refusal',{revision:1,encoding:{seq:1}},{},{base:corpus});assert.equal(enc.id,'K1620');assert.match(enc.text,/Never delete or overwrite the original/);
 const mcp=selectFull('mcp-connection',{mcpFailure:{seq:1}},{},{base:corpus});assert.equal(mcp.id,'K1764');assert.match(mcp.text,/connection failure, not a missing capability/);
 for(const id of ['K1470','K1974','K2056','K1648','K1870','K1759','K2042','K2044','K1670'])assert.equal(reviewedFull(id,corpus).layer,'manual');
 for(const id of ['K2008','K1872','K1864','K0085','K0968','K1798','K2068','K1252'])assert.equal(reviewedFull(id,corpus),null);
});

test('review batches 23-27: specialized complete methods preserve applicability, scope and native permissions',{skip:!ready},()=>{
 const ids=['K1142','K1208','K1766','K0914','K1138','K1867','K1000','K1457','K1558','K1096','K0862','K0057','K1581','K0840','K1185','K1677','K1879','K0048','K1971','K2043','K1903','K1844','K0004'];
 for(const id of ids){const p=reviewedFull(id,corpus);assert.equal(p.layer,'manual',id);assert.deepEqual(p.triggers,[],id);assert.doesNotMatch(p.body,/\$\{/,id);const audit=manifest.rows.find(x=>x.id===id);assert.equal(sha(p.body),audit.adaptedSha256,id);}
 assert.match(reviewedFull('K0057',corpus).body,/explicitly asks to fix findings/);
 assert.match(reviewedFull('K0840',corpus).body,/only if the user requested or explicitly accepts that fallback/);
 assert.match(reviewedFull('K1766',corpus).body,/Do not ask the user for authorization codes, tokens, or callback URLs/);
 assert.match(reviewedFull('K1903',corpus).body,/preserve the original bytes/);
 assert.match(reviewedFull('K1000',corpus).body,/When unsure, it is not a match/);
 assert.match(reviewedFull('K0048',corpus).body,/explicitly authorizes posting to the verified GitLab MR/);
 assert.match(reviewedFull('K1096',corpus).body,/Do not bypass sandbox protection/);
 assert.match(reviewedFull('K0004',corpus).body,/after its last change/);
 for(const id of ['K0852','K0115','K1875','K1280','K1428','K1447','K0854','K0868','K1268'])assert.equal(reviewedFull(id,corpus),null,id);
});

test('review batches 28-32: complete specialized source adaptations are scoped and renderable, never implicitly activated',{skip:!ready},()=>{
 const ids=['K2125','K0827','K1285','K2041','K0142','K0860','K1859','K1861','K0074','K0843','K2047','K0127','K0899','K2030','K0050','K0047','K2086','K0831','K1134','K1151','K1076'];
 for(const id of ids){const p=reviewedFull(id,corpus);assert.equal(p.layer,'manual',id);assert.deepEqual(p.triggers,[],id);assert.doesNotMatch(p.body,/\$\{/,id);assert.equal(sha(p.body),manifest.rows.find(x=>x.id===id).adaptedSha256,id);}
 assert.equal(reviewedFull('K0827',corpus).group,reviewedFull('K0839',corpus).group);
 assert.match(reviewedFull('K0827',corpus).body,/do not move it onto the calling line/);
 assert.match(reviewedFull('K0074',corpus).body,/Do not block native turn completion/);
 assert.match(reviewedFull('K2041',corpus).body,/do not restore, switch off hooks, or repeat the merge without user authorization/);
 assert.match(reviewedFull('K0860',corpus).body,/Only estimate money or effective cost when the applicable provider pricing and cache weights are verified/);
 assert.match(reviewedFull('K0050',corpus).body,/distinguish unverified hypotheses from actual findings/);
 assert.match(reviewedFull('K2086',corpus).body,/preserving concurrent edits/);
 assert.match(reviewedFull('K1151',corpus).body,/not proof it is still active/);
 for(const id of ['K1899','K1437','K0964','K1578','K1486','K1054','K0035','K0002','K0052','K0906'])assert.equal(reviewedFull(id,corpus),null,id);
});

test('review batches 33-38: scoped full methods for native configuration, review and authorized Git actions',{skip:!ready},()=>{
 const ids=['K1320','K0093','K0094','K0133','K0036','K0912','K0913','K1950','K1093','K0826','K0820','K0822','K0054'];
 for(const id of ids){const p=reviewedFull(id,corpus);assert.equal(p.layer,'manual',id);assert.deepEqual(p.triggers,[],id);assert.doesNotMatch(p.body,/\$\{/,id);assert.equal(sha(p.body),manifest.rows.find(x=>x.id===id).adaptedSha256,id);}
 assert.equal(reviewedFull('K0826',corpus).group,reviewedFull('K0822',corpus).group);assert.equal(reviewedFull('K0054',corpus).group,reviewedFull('K0822',corpus).group);
 assert.match(reviewedFull('K0054',corpus).body,/Do not label it as a true confirmed issue/);
 assert.match(reviewedFull('K1320',corpus).body,/do not work from memory/);
 assert.match(reviewedFull('K0094',corpus).body,/Do not push without explicit user authorization/);
 assert.match(reviewedFull('K0913',corpus).body,/Do not claim it is live solely from quiet output or a synthetic test/);
 assert.match(reviewedFull('K1950',corpus).body,/If a later fetch changes the SHA, re-review before applying/);
 assert.match(reviewedFull('K0820',corpus).body,/working-tree\/diff copy is material under review/);
 for(const id of ['K0053','K0062','K1271','K1898','K0095','K1876','K0908','K0058'])assert.equal(reviewedFull(id,corpus),null,id);
});


test('final corpus review has no unresolved pages, and similar automatic methods use actual scope and evidence',{skip:!ready},()=>{
 assert.equal(manifest.rows.filter(x=>x.status.startsWith('requires-')).length,0);
 assert.equal(manifest.counts['baseline-reviewed'],15);assert.equal(manifest.counts['dynamic-reviewed'],46);assert.equal(manifest.counts['manual-reviewed'],165);
 const w={revision:1,diff:{revision:1,added:true,removed:false,wrapper:true}};
 for(const [event,t,id] of [['scope-inspect',{explicitReadOnly:true},'K0067'],['scope-inspect',{planOnly:true},'K0083'],['context-finding',{},'K0055'],['review-verdict',{},'K0833'],['review-output',{},'K0823'],['wrapper-contract',{},'K0817']])assert.equal(selectFull(event,w,t,{base:corpus,maxTokens:2200})?.id,id,event);
 assert.match(reviewedFull('K0833',corpus).body,/Do not count plausible items as established findings/);
 assert.match(reviewedFull('K1028',corpus).body,/dynamic references and relevant checks establish/);
 for(const id of ['K0119','K0877','K0893','K0919'])assert.equal(reviewedFull(id,corpus).layer,'manual');
 for(const id of ['K1202','K0143','K1015','K0863','K0905','K0046','K1203'])assert.equal(reviewedFull(id,corpus),null);
});
