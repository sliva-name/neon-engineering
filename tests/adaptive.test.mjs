import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {explicitFocus,operationFamily,surfaceOf} from '../scripts/focus-observation.mjs';
import {createWorld,beginWorldTurn,observeWorld,currentVerification} from '../scripts/world-state.mjs';
import {getActive} from '../scripts/event-context.mjs';import {companionLedger,limits} from '../scripts/budget.mjs';import {route,report} from '../scripts/router.mjs';
const corpus=process.env.NEON_TEST_CORPUS||process.env.NEON_KNOWLEDGE_DIR;
const ready=corpus&&fs.existsSync(path.join(corpus,'knowledge-index.json.gz'));
const w=()=>{const x=createWorld();beginWorldTurn(x,1);return x;};const t=(q='',extra={})=>({explicitFocus:explicitFocus(q),semantic:{state:'unrouted'},excluded:[],...extra});
const active=(world,turn=t())=>getActive(world,turn).map(x=>x.c.id).sort();
const op=(w,name,args={},result='updated',extra={})=>observeWorld(w,{toolCall:{name,args},result,...extra});
const cmd=(w,command,result='Command exited with code 0')=>op(w,'run_command',{command},result);
test('specific explicit engineering focus without model selection; casual, conceptual and unrelated prompts abstain',()=>{
 for(const q of ['hello','Что такое ревью кода?','review a restaurant','Расскажи о производительности телефона','Почему процессор горячий?','Не делай ревью кода','Переведи: review code','Что такое тестирование?'])assert.deepEqual(explicitFocus(q),[],q);
 assert.deepEqual(explicitFocus('проанализируй текущее состояние ревью'),['review']);
 assert.deepEqual(explicitFocus('Оптимизируй производительность сканирования БД'),['performance']);
 assert.deepEqual(explicitFocus('Упрости архитектуру проекта'),['simplify']);
 const x=w();assert.deepEqual(active(x,t('Проведи ревью кода')),[]);op(x,'web_search',{},'results');assert.deepEqual(active(x,t('Проведи ревью кода')),['external-input']);op(x,'read_file',{Path:'src/a.go'},'data');assert.ok(active(x,t('Проведи ревью кода')).includes('review-verdict'));assert.ok(!active(x,t('Что такое ревью кода?')).includes('review-verdict'));
 assert.ok(active(x,t('Оптимизируй производительность сканирования БД')).includes('performance-inspected'));
});
test('24 real edit observations trigger one dirty-epoch check reminder; a successful actual check retires it',()=>{
 const x=w();let keys=new Set();for(let i=0;i<24;i++){op(x,'edit_file',{Path:`src/f${i}.go`});for(const a of getActive(x,t()).filter(a=>a.c.id==='check-needed'||a.c.id==='edit-observed'))keys.add(a.match.key);}
 assert.equal(keys.size,2);assert.equal(x.revision,24);assert.equal(currentVerification(x),'not-current');assert.ok(active(x).includes('check-needed'));cmd(x,'go test ./...');assert.equal(currentVerification(x),'passed');assert.ok(!active(x).includes('check-needed'));op(x,'edit_file',{Path:'src/f.go'});assert.ok(active(x).includes('check-stale'));assert.ok(!active(x).includes('check-needed'));
});
test('docs-only, checks forbidden, inspect-only, test mutation, git stage, nonempty diff and benchmark distinguish conditions',()=>{
 let x=w();op(x,'edit_file',{Path:'README.md'});assert.deepEqual(active(x),['edit-observed']);
 x=w();op(x,'edit_file',{Path:'tests/foo.test.js'});assert.deepEqual(active(x),['check-needed','edit-observed','test-edit']);assert.ok(!active(x,t('',{suppressCheckReminder:true})).includes('check-needed'));assert.ok(!active(x,t('',{inspectOnly:true})).includes('check-needed'));
 x=w();cmd(x,'git add src/a.go');assert.deepEqual(active(x),['git-stage']);assert.equal(x.revision,0);
 x=w();cmd(x,'git diff','diff --git a/a b/a\n--- a/a\n+++ b/a\n-old\n+new');assert.ok(active(x).includes('diff-inspected'));assert.ok(!active(x,t('Проведи ревью кода')).includes('diff-inspected'));
 x=w();cmd(x,'go test -bench=. ./...');assert.deepEqual(active(x),['benchmark-observed']);assert.equal(currentVerification(x),'not-current');
 x=w();cmd(x,'echo go test -bench=.');assert.deepEqual(active(x),[]);
 x=w();op(x,'edit_file',{Path:'hooks.json'});assert.ok(active(x).includes('hook-config'));
});
test('similar diff rules select wrapper contract only on concrete added type; local API/UI actions require mutation',()=>{
 let x=w();cmd(x,'git diff','diff --git a/a b/a\n--- a/a\n+++ b/a\n+class FooProxy extends Base {');assert.ok(active(x).includes('wrapper-contract'));assert.ok(!active(x).includes('diff-inspected'));
 x=w();cmd(x,'git diff','diff --git a/a b/a\n--- a/a\n+++ b/a\n+// class FooProxy is hypothetical');assert.ok(active(x).includes('diff-inspected'));assert.ok(!active(x).includes('wrapper-contract'));
 x=w();cmd(x,'curl http://localhost:3000/api');assert.ok(!active(x).includes('api-runtime'));op(x,'edit_file',{Path:'src/a.go'});cmd(x,'curl http://localhost:3000/api');assert.ok(active(x).includes('api-runtime'));
 x=w();op(x,'edit_file',{Path:'src/a.ts'});op(x,'browser_navigate',{url:'https://example.invalid'},'ok');assert.ok(!active(x).includes('browser-validation'));op(x,'browser_navigate',{url:'http://localhost:3000/'},'ok');assert.ok(active(x).includes('browser-validation'));
});
test('rolling allowance is bounded and each new turn has fresh budget after 100 exhausted turns',()=>{
 const state={turnNo:0,consumed:39999};const budget=limits('deep');for(let i=1;i<=100;i++){state.turnNo=i;const b=companionLedger(state,budget);assert.ok(b.remaining>=b.perTurn,`turn ${i}`);b.row.tokens+=b.perTurn;assert.equal(companionLedger(state,budget).remaining,0);assert.ok(state.companionBudget.rows.length<=8);}
 assert.equal(state.consumed,39999);
});
const session=(testContext,{id='adaptive',q='Implement correction'}={})=>{
 process.env.NEON_KNOWLEDGE_DIR=corpus;const base=fs.mkdtempSync(path.join(os.tmpdir(),'neon-adaptive-'));testContext.after(()=>fs.rmSync(base,{recursive:true,force:true}));let input=q,step=0,inv=0;
 const fire=(hookEventName,e={})=>route({conversationId:id,rootConversationId:id,hookEventName,lastUserInput:input,initialNumSteps:step,...e},base);
 return {base,id,fire,q(v){input=v;step++;inv=0;},pre:()=>fire('PreInvocation',{invocationNum:inv++}),post:(name,args,result='updated',extra={})=>fire('PostToolUse',{toolCall:{name,args},result,...extra}),stop:()=>fire('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true}),get:()=>report(base)[0]};
};
const ids=r=>(r.injectSteps??[]).map(x=>x.systemMessage.metadata.ruleId).filter(Boolean).sort();
test('replay of user report: many edits, no intent, no repeated state dump or MCP prompt, rule retirement after check',{skip:!ready},tt=>{
 const f=session(tt);assert.deepEqual(f.pre(),{});f.post('read_file',{Path:'main.go'});assert.deepEqual(ids(f.pre()),['explore']);let got=[];
 for(let batch=0;batch<6;batch++){for(let i=0;i<4;i++)f.post('edit_file',{Path:`f${batch}_${i}.go`});got.push(...ids(f.pre()));}
 assert.deepEqual(got,['check-needed','edit-observed']);const before=f.get();assert.equal(before.world.revision,24);assert.ok(before.companionDelivery.overheadTokens/before.estimatedTokens<.25);assert.equal(before.knowledge.calls,0);assert.ok(!before.events.some(x=>x.kind==='world-delta'));
 f.post('run_command',{command:'go test ./...'},'Command exited with code 0');const result=f.pre();assert.deepEqual(ids(result),['check-passed']);assert.ok(result.injectSteps.some(x=>x.systemMessage.metadata.mode==='rule-retired'&&x.systemMessage.systemMessage.includes('check-needed')));assert.deepEqual(f.stop(),{});
 console.log('ADAPTIVE_REPLAY',JSON.stringify({revision:before.world.revision,ruleTokens:before.companionDelivery.ruleTokens,overheadTokens:before.companionDelivery.overheadTokens,estimatedTokens:before.estimatedTokens}));
});
test('upgraded existing 39999-token session still delivers new rules, with no reset of historical count',{skip:!ready},tt=>{
 const f=session(tt);f.pre();f.stop();const hash=crypto.createHash('sha256').update(f.id).digest('hex'),file=path.join(f.base,hash,'state.json');const state=JSON.parse(fs.readFileSync(file));state.consumed=39999;delete state.companionBudget;fs.writeFileSync(file,JSON.stringify(state));f.q('Fix second issue');f.pre();f.post('edit_file',{Path:'a.go'});assert.deepEqual(ids(f.pre()),['check-needed','edit-observed']);const row=f.get();assert.ok(row.estimatedTokens>39999);assert.ok(row.companionBudget.turnRemaining>0);assert.deepEqual(f.stop(),{});
});
test('report without latest includes all recorded sessions, not only ten',{skip:!ready},tt=>{
 const f=session(tt);for(let i=0;i<13;i++)route({conversationId:'all-'+i,hookEventName:'PreInvocation',lastUserInput:'hello',invocationNum:0},f.base);assert.equal(report(f.base).length,13);
});
