import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {route,report} from '../scripts/router.mjs';
import {createWorld,beginWorldTurn,observeWorld,observeReportedCi,currentCi,currentVerification,classifyTool} from '../scripts/world-state.mjs';
import {getActive} from '../scripts/event-context.mjs';
const corpus=process.env.NEON_TEST_CORPUS||process.env.NEON_KNOWLEDGE_DIR;
const ready=corpus&&fs.existsSync(path.join(corpus,'knowledge-index.json.gz'));
const go='cd consumers/go && make ci',pint='php vendor/bin/pint --test';
const cov='ok  scan-data-chunks-consumer/internal/access 4.220s coverage: 55.7% of statements\nok  scan-data-chunks-consumer/internal/scandb 0.118s coverage: 68.2% of statements\nCoverage: 48.3% (min 50%)\nCoverage below 50% — run: go tool cover -func=cover.out\nmake: *** [Makefile:21: ci] Error 1';
const style='  ..................⨯...\n  ─────────────────── PSR 12\n    FAIL   ......................................... 582 files, 6 style issues\n  ⨯ database/migrations/example.php new_with_parentheses';
const probe=`for i in $(seq 1 30); do python3 -c "import socket;s=socket.socket();s.settimeout(1);s.connect(('rabbitmq',5672));s.close()" 2>/dev/null && break; sleep 2; done`;
const pasted='$ '+probe+'\n$ '+go+'\n'+cov+'\n\nCI не проходит.\n\n$ '+pint+'\n'+style;
const run=(w,command,result,exitCode,extra={})=>observeWorld(w,{toolCall:{name:'run_command',args:{command}},result,exitCode,...extra});
const world=()=>{const w=createWorld();beginWorldTurn(w,1);return w;};
const rules=w=>getActive(w,{semantic:{state:'unrouted'},excluded:[]}).map(x=>x.c.id).sort();
const causes=w=>currentCi(w).map(x=>[x.kind,x.source]).sort();
test('real user-pasted CI report selects two evidence-specific rules before any model intent or shell execution',()=>{
 const w=world();observeReportedCi(w,pasted);assert.deepEqual(causes(w),[['coverage','reported'],['style','reported']]);assert.deepEqual(rules(w),['ci-coverage','ci-style']);assert.equal(w.phase,'start');assert.equal(currentVerification(w),'not-current');assert.equal(w.lastFailure,null);assert.equal(w.turnFacts,0);
 const serialized=JSON.stringify(w);for(const raw of ['rabbitmq','scan-data-chunks-consumer','example.php','48.3','make ci'])assert.ok(!serialized.includes(raw));
});
test('nonzero make ci chain with explicit coverage gate is failed, never a failed test assertion',()=>{
 const w=world();run(w,go,cov,2);assert.equal(currentVerification(w),'failed');assert.equal(w.lastFailure.cause,'coverage');assert.deepEqual(rules(w),['ci-coverage']);
 run(w,pint,{stdout:style,exitCode:1},undefined);assert.equal(w.lastFailure.cause,'style');assert.deepEqual(rules(w),['ci-coverage','ci-style']);assert.deepEqual(causes(w),[['coverage','observed'],['style','observed']]);
});
test('reported and observed evidence deduplicate; successful exact rerun only retires its own cause',()=>{
 const w=world();observeReportedCi(w,pasted);run(w,go,cov,2);assert.deepEqual(causes(w),[['coverage','observed'],['style','reported']]);run(w,go,'all checks passed',0);assert.deepEqual(causes(w),[['style','reported']]);assert.equal(currentVerification(w),'passed');run(w,pint,'PASS',0);assert.deepEqual(causes(w),[]);
});
test('new code revision retires obsolete failure rules; re-observation activates new evidence',()=>{
 const w=world();run(w,go,cov,2);observeWorld(w,{toolCall:{name:'edit_file',args:{}},result:'updated'});assert.deepEqual(causes(w),[]);assert.equal(currentVerification(w),'not-current');run(w,go,cov,2);assert.deepEqual(causes(w),[['coverage','observed']]);
});
test('ambiguous compound and precondition failures cannot be treated as code failures',()=>{
 for(const c of [probe,'cd missing && make ci','npm test && echo done','npm test | tee log']){const w=world();run(w,c,'Command exited with code 1',1);assert.equal(w.lastFailure,null,c);assert.notEqual(w.phase,'failure',c);assert.ok(w.unattributed,c);assert.notEqual(currentVerification(w),'passed',c);}
});
test('clear test, compiler and environmental failures select separate rules',()=>{
 for(const [command,output,kind] of [['go test ./...','--- FAIL: TestItem (0.01s)','tests'],['go test ./...','FAIL example [build failed]','build'],['make ci','sh: go: command not found','environment']]){const w=world();run(w,command,output,1);assert.deepEqual(rules(w),['ci-'+kind]);assert.equal(w.lastFailure.cause,kind);}
});
test('negative controls: no classification from arbitrary output, masked shell, dry-run, help or unmet coverage without failure marker',()=>{
 for(const [command,output] of [['echo npm test',cov],['cat ci.log',cov],['make ci --dry-run',cov],['php vendor/bin/pint --help',style],['make ci || true',cov],['cd x && make ci && npm test',cov],['echo fake && make ci',cov],['make ci && ls missing',cov],['make ci','Coverage: 48.3% (min 50%)'],['make ci','Coverage: 51% (min 50%)\nCoverage below 50%']]){const w=world();run(w,command,output,1);assert.deepEqual(causes(w),[],command);}
 for(const q of ['Coverage: 48.3% (min 50%)\nCoverage below 50%','Как работает make ci?','$ echo make ci\n'+cov,'$ make ci\nCoverage: 48.3% (min 50%)']){const w=world();observeReportedCi(w,q);assert.deepEqual(causes(w),[],q);}
 const w=world();run(w,go,cov,0);assert.deepEqual(causes(w),[]);assert.equal(currentVerification(w),'unknown');
});
test('changing host cwd retires stale diagnostic facts',()=>{const w=world();run(w,go,cov,2,{cwd:'/one'});assert.equal(causes(w).length,1);run(w,'pwd','/two',0,{cwd:'/two'});assert.deepEqual(causes(w),[]);assert.equal(currentVerification(w),'not-current');});
test('hook lifecycle with pinned corpus delivers exactly two specialized rules without MCP or stop continuation',{skip:!ready},t=>{
 process.env.NEON_KNOWLEDGE_DIR=corpus;const base=fs.mkdtempSync(path.join(os.tmpdir(),'neon-ci-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const emit=(hookEventName,e={})=>route({conversationId:'ci-fixture',rootConversationId:'ci-fixture',hookEventName,lastUserInput:pasted,initialNumSteps:1,...e},base);
 const ids=r=>(r.injectSteps??[]).map(x=>x.systemMessage.metadata.ruleId).filter(Boolean).sort();
 emit('SessionStart');assert.deepEqual(ids(emit('PreInvocation',{invocationNum:0})),['ci-coverage','ci-style']);
 let row=report(base)[0];assert.equal(row.work.checkAttempted,false);assert.equal(row.work.failures,0);assert.equal(row.world.verification,'not-current');assert.equal(row.semantic.attempts,0);
 emit('PostToolUse',{toolCall:{name:'run_command',args:{command:probe}},exitCode:1,result:'timeout'});assert.deepEqual(ids(emit('PreInvocation',{invocationNum:1})),[]);
 row=report(base)[0];assert.equal(row.work.failures,0);assert.ok(row.events.some(e=>e.kind==='shell-failure-unattributed'));
 emit('PostToolUse',{toolCall:{name:'run_command',args:{command:go}},exitCode:2,result:cov});assert.deepEqual(ids(emit('PreInvocation',{invocationNum:2})),[]); // no duplicate on reported -> observed
 row=report(base)[0];assert.equal(row.work.checkAttempted,true);assert.equal(row.world.verification,'failed');assert.equal(row.world.failed.cause,'coverage');assert.equal(row.work.failures,1);assert.equal(row.knowledge.calls,0);assert.deepEqual(emit('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true}),{});assert.equal(report(base)[0].work.finished,true);
});
