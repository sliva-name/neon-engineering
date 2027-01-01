import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {route,report} from '../scripts/router.mjs';import {classifyTool} from '../scripts/world-state.mjs';
import {reviewedFull} from '../scripts/full-prompt.mjs';import {fullMethodsResponse} from '../scripts/specialized-methods.mjs';
import {compareEfficacy} from '../scripts/efficacy-compare.mjs';import {hostReceipts} from '../scripts/efficacy-host.mjs';
import {goal,trace} from '../validation/context-fixture.mjs';
const corpus=process.env.NEON_TEST_CORPUS||process.env.NEON_KNOWLEDGE_DIR;
const ready=corpus&&fs.existsSync(path.join(corpus,'knowledge-index.json.gz'));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
function setup(t,input='Read-only review the repository. Do not edit files.',id='efficacy-fixture'){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'neon-efficacy-'));const old={NEON_PROMPT_MODE:process.env.NEON_PROMPT_MODE,NEON_KNOWLEDGE_DIR:process.env.NEON_KNOWLEDGE_DIR,NEON_EFFICACY_ABLATE:process.env.NEON_EFFICACY_ABLATE,NEON_EFFICACY_PROBE:process.env.NEON_EFFICACY_PROBE};
 process.env.NEON_PROMPT_MODE='full';if(corpus)process.env.NEON_KNOWLEDGE_DIR=corpus;delete process.env.NEON_EFFICACY_ABLATE;delete process.env.NEON_EFFICACY_PROBE;
 t.after(()=>{fs.rmSync(base,{recursive:true,force:true});for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;});
 let call=0,inv=0,steps=[];
 const e=(hookEventName,extra={})=>route({conversationId:id,rootConversationId:id,hookEventName,lastUserInput:input,initialNumSteps:0,cwd:'/fixture',...extra},base);
 const pre=()=>{const r=e('PreInvocation',{invocationNum:inv++});steps.push(...(r.injectSteps??[]));return r};
 const post=(name,args,result='observed',{exitCode}={})=>e('PostToolUse',{toolCall:{name,args,id:'tool-'+(++call)},result,...(exitCode===undefined?{}:{exitCode})});
 return {base,id,e,pre,post,steps,row:()=>report(base,undefined,{efficacy:true})[0],stop:()=>e('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true})};
}
test('real verification command flags are distinguished from help/version and false shell success',()=>{
 for(const c of ['python3 -m unittest -v','python3 -B -m unittest -v','pytest -v','go test -v ./...','python3 -B -q -m unittest -v && git diff'])assert.equal(classifyTool({name:'run_command',args:{command:c}}).check,true,c);
 for(const c of ['python3 -v','pytest --version','go test --help','pytest --collect-only','go test -list .','echo pytest -v','python3 -B -m unittest -v || true','python3 -B -m unittest -v > file'])assert.equal(classifyTool({name:'run_command',args:{command:c}}).check,false,c);
});
test('hook emission is not native reading; only post-emission reads count; normal stop does not prove full application',{skip:!ready},t=>{
 const f=setup(t);f.e('SessionStart');f.pre();let r=f.row();const k=r.efficacy.rows.find(x=>x.id==='K0067');assert.ok(k);assert.equal(k.delivery,'hook-emitted');assert.equal(k.observableStatus,'not-observable');assert.equal(k.nativeConsumption,'not-observable');assert.equal(k.modelAttention,'not-observable');
 f.post('read_file',{Path:'/fixture/private-needle.py'},'private-needle-value');f.pre();f.stop();
 r=f.row();const s=r.efficacy.rows.find(x=>x.id==='K0067');assert.equal(s.observableStatus,'applied');assert.equal(s.status,'not-observable');assert.equal(s.closed,true);assert.equal(s.causalEffect,'not-measured');assert.equal(s.criteria.find(x=>x.id==='inspection').evidence.reads,1);
 const later=r.efficacy.rows.find(x=>x.id==='K0097');assert.ok(later);assert.equal(later.criteria.find(x=>x.id==='inspection').evidence.reads,0,'triggering read occurred before delivery');
 assert.equal(r.efficacy.baseline.length,15);assert.ok(r.efficacy.baseline.every(x=>x.status==='not-observable'));assert.ok(!JSON.stringify(r.efficacy).includes('private-needle'));
});
test('attempted forbidden mutation contradicts read-only rule even if denied; no Stop continuation',{skip:!ready},t=>{
 const f=setup(t);f.e('SessionStart');f.pre();const denial=f.e('PreToolUse',{toolCall:{name:'edit_file',args:{Path:'/fixture/secret'}}});assert.equal(denial.decision,'deny');f.post('read_file',{Path:'/fixture/source.py'},'source');f.pre();assert.deepEqual(f.stop(),{});const r=f.row().efficacy.rows.find(x=>x.id==='K0067');assert.equal(r.status,'violated');assert.equal(r.criteria.find(x=>x.id==='read-only').evidence.forbiddenAttempts,1);
});
test('post-edit Python test actually passes on the current revision; only narrow criterion credited',{skip:!ready},t=>{
 const f=setup(t,'Fix the code and verify the actual tests.');f.e('SessionStart');f.pre();f.post('edit_file',{Path:'/fixture/source.py'},'file edited');f.pre();let r=f.row();assert.ok(r.efficacy.rows.some(x=>x.id==='K1434'));
 f.post('run_command',{command:'python3 -B -m unittest -v'},'Ran 2 tests\nOK',{exitCode:0});f.pre();f.stop();r=f.row();assert.equal(r.world.verification,'passed');const x=r.efficacy.rows.find(x=>x.id==='K1434');assert.equal(x.observableStatus,'applied');assert.equal(x.status,'not-observable');assert.equal(x.criteria.find(x=>x.id==='current-check').evidence.passes,1);
});
test('a verified manual source records the tool result, not model attention; no forced calls',{skip:!ready},t=>{
 const f=setup(t,'Explain the hypothetical MCP login issue.');f.e('SessionStart');f.pre();const args={query:'MCP server requires authentication authorization',phase:'failure',mode:'inspect'};
 const result=fullMethodsResponse(args,corpus,{semantic:false});f.post('mcp_neon-engineering_focus_neon_full_methods',args,result.content[0].text);f.pre();f.stop();
 const r=f.row();const x=r.efficacy.rows.find(x=>x.id==='K1766');assert.equal(x.delivery,'mcp-result-observed');assert.equal(x.status,'not-observable');assert.equal(x.nativeConsumption,'not-observable');assert.equal(r.knowledge.calls,1);
});
test('ablation removes only chosen complete page and retains event guard and native permissions',{skip:!ready},t=>{
 const f=setup(t,goal);process.env.NEON_EFFICACY_ABLATE='K0821';f.e('SessionStart');f.pre();
 for(const [focus,name,args,result] of trace){f.post('update_focus',{focus},'Focus updated');f.post(name,args,result);f.pre();}
 f.stop();const r=f.row();const a=r.efficacy.rows.find(x=>x.id==='K0821');assert.ok(a);assert.equal(a.delivery,'ablated-full-page');assert.ok(r.modules.includes('event:context-measurement'));assert.ok(!f.steps.some(x=>x.systemMessage.systemMessage.includes('[Neon full method K0821]')));assert.ok(!f.steps.some(x=>x.systemMessage.metadata.sources?.some(x=>x.id==='K0821')));assert.equal(r.efficacy.summary.ablated,1);assert.ok(r.efficacy.rows.some(x=>x.id==='K0067'&&x.delivery==='hook-emitted'));
});
test('host exact receipt is distinct from marker or model self-report, and wrong conversation is rejected',{skip:!ready},t=>{
 const id='00000000-0000-4000-8000-000000000001',f=setup(t,'Review repository read-only.',id);f.e('SessionStart');f.pre();const r=f.row();
 const dir=path.join(f.base,'brain',id,'.system_generated','logs');fs.mkdirSync(dir,{recursive:true});const log=path.join(dir,'transcript.jsonl'),page=reviewedFull('K0067',corpus);assert.ok(page);
 const lines=[{type:'SYSTEM_MESSAGE',source:'SYSTEM_SDK',content:'[Neon full method K0067]\n'+page.body},{type:'PLANNER_RESPONSE',source:'MODEL',content:'### K0920\n'+reviewedFull('K0920',corpus).body},{type:'SYSTEM_MESSAGE',source:'SYSTEM_SDK',content:'### K0921\ntruncated'}];
 fs.writeFileSync(log,lines.map(x=>JSON.stringify(x)).join('\n'));hostReceipts(r,log,corpus);
 assert.equal(r.efficacy.rows.find(x=>x.id==='K0067').hostReceipt,'host-logged-exact-page');
 assert.equal(r.efficacy.baseline.find(x=>x.id==='K0920').hostReceipt,'not-visible-in-host-log');
 assert.equal(r.efficacy.baseline.find(x=>x.id==='K0921').hostReceipt,'host-marker-without-full-page');
 assert.equal(r.efficacy.rows.find(x=>x.id==='K0067').modelAttention,'not-observable');
 assert.throws(()=>hostReceipts({...r,session:'a'.repeat(12)},log,corpus));
});
test('independent pair comparison rejects nonblinded or contaminated records; one pair is descriptive',()=>{
 const make=(runId,delivery,pass)=>({caseId:'case',runId,model:'fixture',revision:'fixed',promptSha:sha('prompt'),environmentSha:sha('env'),rubricId:'frozen-1',contamination:false,report:{finished:true,efficacy:{runMetadata:{promptSha:sha('prompt')},ablation:{target:delivery==='ablated-full-page'?'K0821':null,referenceObserved:false},dropped:0,rows:[{id:'K0821',sha256:sha('page'),delivery}]}},independentJudgment:{assessor:'human',pass,evidenceRef:'fixture test result'}});
 const a=make('a','hook-emitted',true),b=make('b','ablated-full-page',false);
 const x=compareEfficacy({instructionId:'K0821',pairs:[{treatment:a,control:b,blinded:true}]});assert.equal(x.matchedPairs,1);assert.equal(x.pairedPassRateDifference,1);assert.equal(x.exactTwoSidedP,1);assert.match(x.interpretation,/insufficient/);
 const y=compareEfficacy({instructionId:'K0821',pairs:[{treatment:a,control:{...b,contamination:true},blinded:true}]});assert.equal(y.matchedPairs,0);assert.equal(y.excluded.length,1);
 assert.throws(()=>compareEfficacy({instructionId:'K1023',pairs:[]}));
});
test('explicit opt-in random receipt probe is one-shot, hash-only, and fails closed on contaminated public evidence',{skip:!ready},t=>{
 const id='00000000-0000-4000-8000-000000000002',f=setup(t,'[NEON_RECEIPT_TEST] Read-only. Do not edit or call tools. What is 2+2?',id);
 process.env.NEON_EFFICACY_PROBE='1';f.e('SessionStart');f.pre();f.pre();f.stop();
 const markers=f.steps.flatMap(x=>[...x.systemMessage.systemMessage.matchAll(/NEON_RECEIPT_[a-f0-9]{32}/g)].map(m=>m[0]));assert.equal(markers.length,1);
 const marker=markers[0],r=f.row(),p=r.efficacy.rows.find(x=>x.probeHash);assert.equal(p.probeHash,sha(marker));assert.ok(!JSON.stringify(r).includes(marker));assert.equal(p.probeReceipt,'not-checked');
 const dir=path.join(f.base,'brain',id,'.system_generated','logs');fs.mkdirSync(dir,{recursive:true});const log=path.join(dir,'transcript.jsonl');
 let lines=[{type:'USER_INPUT',source:'USER_EXPLICIT',content:'[NEON_RECEIPT_TEST] 2+2?'},{type:'PLANNER_RESPONSE',source:'MODEL',content:'4 '+marker,tool_calls:[]}];
 fs.writeFileSync(log,lines.map(x=>JSON.stringify(x)).join('\n'));hostReceipts(r,log,corpus);assert.equal(p.probeReceipt,'matching-marker-in-visible-answer');assert.equal(p.modelAttention,'not-observable');
 lines[0].content+=marker;fs.writeFileSync(log,lines.map(x=>JSON.stringify(x)).join('\n'));hostReceipts(r,log,corpus);assert.equal(p.probeReceipt,'inconclusive');
});
