import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fullMethodsResponse} from '../scripts/specialized-methods.mjs';
import {reviewedFull} from '../scripts/full-prompt.mjs';
import {parseKnowledgeResult,knowledgeToolName} from '../scripts/knowledge.mjs';
import {estimate} from '../scripts/budget.mjs';
import {route,report} from '../scripts/router.mjs';
const root=new URL('../',import.meta.url),file=name=>new URL(name,root).pathname;
const read=name=>JSON.parse(fs.readFileSync(file(name),'utf8'));
const corpus=process.env.NEON_TEST_CORPUS||process.env.NEON_KNOWLEDGE_DIR;
const ready=corpus&&fs.existsSync(path.join(corpus,'knowledge-index.json.gz'));
const meta=r=>JSON.parse(r.content[0].text.split('\n')[0].slice(13));
const items=r=>{const tail=r.content[0].text.split('\n').at(-1);return tail.startsWith('[')?JSON.parse(tail):[];};
const lookup=(query,extra={},base=corpus)=>fullMethodsResponse({query,phase:'inspect',mode:'inspect',...extra},base,{semantic:false});
test('all manual methods have explicit effect classification; unreviewed sources cannot be selected',()=>{
 const manual=read('catalog/full-prompt-review.json').dynamic.filter(x=>x.manual).map(x=>x.id).sort();
 const classes=read('catalog/specialized-scope.json').classes;
 assert.deepEqual(Object.keys(classes).sort(),manual);
 assert.equal(classes.K0094,'commit');assert.equal(classes.K0093,'pull-request');assert.equal(classes.K0056,'review-post');assert.equal(classes.K0048,'review-post');assert.equal(classes.K0912,'config');assert.equal(classes.K0822,'read');
});
test('whole verified methods instead of snippets, exact scope and similar variant, no padding',{skip:!ready},t=>{
 const old=process.env.NEON_PROMPT_MODE;process.env.NEON_PROMPT_MODE='full';t.after(()=>{if(old===undefined)delete process.env.NEON_PROMPT_MODE;else process.env.NEON_PROMPT_MODE=old;});
 const cases=[
 ['MCP server requires authentication authorization','K1766',{}],
 ['PDF form layout table checkbox','K1867',{}],
 ['defensive security review privilege boundaries data exposure','K0119',{}],
 ['plugin eval ablation negative controls grader calibration','K0877',{}],
 ['GitLab CI status head manual job expired required checks','K0893',{}],
 ['workflow authoring pipeline barrier independent stages','K0919',{}],
 ['nested repo merge risk','K2047',{}],
 ['token usage accounting cache weights','K0860',{}],
 ['maximum effort three state verifier gap sweep','K0054',{}],
 ['extra-deep review wrapper forwarding language pitfalls','K0822',{}],
 ['native hook synthetic verification live event matcher','K0913',{mode:'edit',action:'config'}],
 ['Antigravity configuration hooks schema','K0912',{mode:'edit',action:'config'}],
 ['git commit staged diff after pre-commit hook failure','K0094',{mode:'edit',action:'commit'}],
 ['GitLab merge request authorized review comment','K0048',{mode:'edit',action:'review-post'}]
 ];
 for(const [q,expected,args] of cases){const r=lookup(q,args);assert.equal(r.isError,false,q);const got=items(r);assert.equal(got.length,1,q);assert.equal(got[0].id,expected,q);const p=reviewedFull(expected,corpus);assert.equal(got[0].body,p.body,q);assert.equal(got[0].sha256,p.sha256,q);assert.equal(got[0].applicability,p.reason,q);assert.equal(meta(r).fullSources[0].id,expected);assert.doesNotMatch(got[0].body,/\$\{/);assert.ok(estimate(r.content[0].text)<=2200);}
 for(const q of ['tell me a joke','Расскажи смешную историю','git commit staged diff after pre-commit hook failure'])assert.deepEqual(items(lookup(q)),[],q);
 assert.deepEqual(items(lookup('MCP server requires authentication authorization',{excludeGroups:['mcp-authentication']})).filter(x=>x.group==='mcp-authentication'),[]);
 const small=lookup('native hook synthetic verification live event matcher',{mode:'edit',action:'config',maxTokens:200});assert.deepEqual(items(small),[]);assert.equal(meta(small).reason,'budget-too-small');
 const similar=items(lookup('maximum effort three state verifier gap sweep wrapper forwarding',{limit:3}));assert.equal(similar.filter(x=>x.group==='high-recall-review-candidates').length,1);
 assert.equal(lookup('git commit',{mode:'inspect',action:'commit'}).isError,true);
 assert.equal(lookup('git commit',{unexpected:true}).isError,true);
 process.env.NEON_PROMPT_MODE='compact';assert.deepEqual(items(lookup('MCP server requires authentication authorization')),[]);
});
test('tampered source cannot be returned as a reviewed full method',{skip:!ready},t=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'neon-full-tamper-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 fs.copyFileSync(path.join(corpus,'knowledge-index.json.gz'),path.join(d,'knowledge-index.json.gz'));fs.mkdirSync(path.join(d,'system-prompts'));
 const row=read('catalog/compatibility-audit.json').rows.find(x=>x.id==='K1766');fs.writeFileSync(path.join(d,row.path),fs.readFileSync(path.join(corpus,row.path),'utf8')+'\nmodified');
 assert.deepEqual(items(lookup('MCP server requires authentication authorization',{},d)),[]);
});
test('native MCP stdio lookup and hook report distinguish full source from excerpt without raw query/body retention',{skip:!ready},t=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'neon-full-stdio-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 const q='MCP server requires authentication authorization';const args={query:q,phase:'failure',mode:'inspect',toolSummary:'Lookup actual issue'};
 const call=spawnSync(process.execPath,[file('scripts/focus-server.mjs')],{input:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'neon_full_methods',arguments:args}})+'\n',encoding:'utf8',timeout:20000,env:{...process.env,NEON_PROMPT_MODE:'full',NEON_KNOWLEDGE_DIR:corpus,XDG_CACHE_HOME:d}});
 assert.equal(call.status,0,call.stderr);const r=JSON.parse(call.stdout).result;assert.equal(r.isError,false);const parsed=parseKnowledgeResult(r,'neon_full_methods');assert.equal(parsed.fullSources.length,1);const id=parsed.fullSources[0].id,p=reviewedFull(id,corpus);assert.equal(items(r)[0].body,p.body);assert.deepEqual(parsed.sources,[]);
 const m=meta(r);m.fullSources[0].sha256='0'.repeat(64);assert.equal(parseKnowledgeResult('NEON_KB_META '+JSON.stringify(m),'neon_full_methods'),null);
 assert.equal(parseKnowledgeResult(r.content[0].text.split('\n').slice(0,2).join('\n'),'neon_full_methods'),null,'metadata without body is not delivery');
 const bad=items(r);bad[0].body+=' modified';assert.equal(parseKnowledgeResult(r.content[0].text.split('\n').slice(0,2).join('\n')+'\n'+JSON.stringify(bad),'neon_full_methods'),null,'changed body not verified');
 const toolCall={name:'mcp_neon-engineering_focus_neon_full_methods',args,id:'specialized-lookup'};
 assert.equal(knowledgeToolName(toolCall.name,args),'neon_full_methods');assert.equal(knowledgeToolName('call_mcp_tool',{ServerName:'neon-engineering_focus',ToolName:'neon_full_methods'}),'neon_full_methods');
 const go=(hookEventName,e={})=>route({hookEventName,conversationId:'full-optional',rootConversationId:'full-optional',lastUserInput:'Diagnose a specific issue',initialNumSteps:0,...e},d);
 go('SessionStart');assert.ok(!(go('PreInvocation',{invocationNum:0}).injectSteps??[]).some(x=>x.systemMessage.metadata.mode==='request'));go('PostToolUse',{toolCall,result:r.content[0].text});
 const row=report(d)[0];assert.equal(row.knowledge.calls,1);assert.deepEqual(row.knowledge.sources,[]);assert.deepEqual(row.knowledge.fullSources,parsed.fullSources);assert.ok(!JSON.stringify(row).includes(q));assert.ok(!JSON.stringify(row).includes(p.body));assert.equal(row.context.fullPrompts.length,0);assert.deepEqual(go('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true}),{});
});
test('actual local multilingual encoder selects full adapted method and abstains for unrelated requests',{skip:!ready||process.env.NEON_TEST_SEMANTIC!=='1'},async t=>{
 const {encodeQueryAsync,closeSemanticWorker,validVector}=await import('../scripts/semantic.mjs');
 const {reviewedSemanticStatus}=await import('../scripts/reviewed-semantic.mjs');
 t.after(closeSemanticWorker);
 assert.deepEqual(reviewedSemanticStatus(),{ready:true,pages:165,rows:411});
 for(const [query,id] of [
  ['Подскажи, куда уходят токены текущей сессии, сколько на контекст и кеш.','K0860'],
  ['The text extracted from my PDF form lost the checkbox marks and column alignment.','K1867'],
  ['Расскажи смешную историю',null],
  ['Tell me a joke',null]
 ]){
  const vector=await encodeQueryAsync(query);assert.ok(validVector(vector));
  const result=fullMethodsResponse({query,phase:'inspect',mode:'inspect'},corpus,{semantic:true,queryVector:vector});
  assert.equal(meta(result).ranking,'hybrid-reviewed-e5');
  assert.equal(items(result)[0]?.id??null,id,query);
  if(id)assert.equal(items(result)[0].body,reviewedFull(id,corpus).body);
 }
});
