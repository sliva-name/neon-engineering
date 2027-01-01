import test from 'node:test';
// Historical orchestration contract, only available through explicit opt-in.
process.env.NEON_ORCHESTRATION='legacy';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {route,report,explain,LIMITS} from '../scripts/router.mjs';
import {parseIntent,parseStatus,semanticCall} from '../scripts/intent.mjs';
import {estimate} from '../scripts/budget.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const six=['triage','review','simplify','architecture','performance','verify'].map(s=>'neon-'+s);
const broad={goal:'comprehensive_refactoring',scope:'repository',mode:'change',skills:six};
const intent='mcp_neon-engineering_focus_neon_intent';
const status='mcp_neon-engineering_focus_neon_status';
const baseQ='нужно порефакторить или вылизать весь код.';
function session(t,q=baseQ){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'neon-intent-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let i=0;
  const send=(hookEventName,e={})=>route({conversationId:'test',lastUserInput:q,initialNumSteps:1,hookEventName,...e},dir);
  const post=(name,args,extra={})=>send('PostToolUse',{toolCall:{name,args},...extra});
  const get=()=>report(dir)[0];
  const pre=()=>{
    const a=send('PreInvocation',{invocationNum:i++}).injectSteps||[];
    assert.equal(get().budget.lastInvocation,a.reduce((n,x)=>n+estimate(x.systemMessage.systemMessage),0));
    assert.ok(get().budget.lastInvocation<=LIMITS.perInvocation);
    return a.map(x=>x.systemMessage.metadata);
  };
  return {dir,pre,post,get,send,stop:(patch={})=>send('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true,continuationActive:false,executionNum:0,...patch})};
}
test('MCP result selects stages, full bodies drain and a status accounts for every stage',t=>{
  const f=session(t);f.pre();f.post(intent,broad);
  assert.deepEqual(f.get().semantic.undelivered,six);
  const first=f.pre();
  assert.ok(first.some(s=>s.moduleId==='quality-pass'));
  f.post('read_file',{Path:'src/index.js'});
  for(let i=0;i<4;i++)f.pre();
  assert.deepEqual(f.get().semantic.undelivered,[]);
  if(LIMITS.profile==='deep')assert.deepEqual(new Set(f.get().skills.inline),new Set(six));
  f.post(status,{done:six.slice(0,5),blocked:[six[5]]});
  assert.deepEqual(f.get().semantic.open,six.slice(0,5));assert.deepEqual(f.get().semantic.blocked,['neon-verify']);
  f.post(status,{done:[],blocked:six});assert.deepEqual(f.get().semantic.open,[]);
  assert.deepEqual(f.stop(),{});
});
test('replan replaces provisional domains, is bounded, and clears old statuses',t=>{
  const f=session(t);f.pre();f.post(intent,broad);f.pre();
  f.post(status,{done:six,blocked:[]});
  f.post(intent,broad);assert.equal(f.get().semantic.revision,1);assert.deepEqual(f.get().semantic.open,six);assert.deepEqual(f.get().semantic.claimed,six);
  f.post(intent,{...broad,goal:'optimize',skills:['neon-performance','neon-verify','neon-db']});f.pre();
  assert.equal(f.get().semantic.revision,2);
  assert.deepEqual(f.get().semantic.open,['neon-performance','neon-verify','neon-db']);
  assert.ok(!f.get().skills.matched.includes('neon-architecture'));
  f.post(intent,{...broad,goal:'diagnose'});f.post(intent,broad);
  assert.equal(f.get().semantic.revision,3);assert.equal(f.get().semantic.intent.goal,'diagnose');
});
test('read-only, exclusions and plan mode survive direct, lazy and repeated choices',t=>{
  const f=session(t,'Вылизать весь код без правок, без тестов, не трогай БД');
  f.pre();
  f.post('call_mcp_tool',{ServerName:'neon-engineering_focus',ToolName:'neon_intent',Arguments:JSON.stringify({...broad,skills:['neon-debug'],exclude:['neon-performance','neon-db','neon-verify']})});
  f.post('read_file',{Path:'data.sql'});f.pre();
  f.post(intent,{...broad,skills:[...six,'neon-db']});f.pre();
  const r=f.get();assert.equal(r.semantic.effectiveMode,'inspect');assert.ok(r.work.readOnly);
  for(const n of ['neon-db','neon-performance','neon-verify']){
    assert.ok(!r.semantic.required.includes(n));assert.ok(!r.skills.matched.includes(n));
  }
  const p=explain('Составь план рефакторинга всего проекта','deep',undefined,broad);
  assert.equal(p.semantic.effectiveMode,'plan');assert.deepEqual(p.semantic.required,six);
  const pin=explain('/neon-db','deep',undefined,{...broad,exclude:['neon-db']});
  assert.ok(!pin.skills.matched.includes('neon-db'));
});
test('missing stages trigger only one reminder and edits invalidate prior claims',t=>{
  const f=session(t);f.pre();f.post(intent,broad);f.pre();f.post(status,{done:six,blocked:[]});
  f.post('edit_file',{Path:'src/a.js'});f.pre();assert.deepEqual(f.get().semantic.open,six);
  f.post('run_command',{CommandLine:'npm test'});f.pre();
  const s=f.stop();assert.equal(s.decision,'continue');assert.match(s.reason,/neon_status/);
  assert.ok(estimate(s.reason)<=LIMITS.finishReserve);assert.deepEqual(f.stop(),{});
});
test('wrong servers, failed calls, undeclared data and invalid IDs cannot change a plan or persist raw data',t=>{
  const f=session(t);f.pre();
  for(const a of [{...broad,goal:'SECRET'}, {...broad,path:'SECRET'},{...broad,skills:['neon-db','neon-db']},
    {...broad,skills:[...six,'neon-db'],exclude:['neon-db']},{...broad,skills:['SECRET']},{...broad,mode:'yes'},null]){
    assert.equal(parseIntent(a),null);f.post(intent,a);
  }
  f.post('mcp_other_neon_intent',broad);f.post(intent,broad,{result:'{"isError":true}'});
  f.post(intent,broad,{error:'SECRET'});assert.equal(f.get().semantic.state,'awaiting');
  assert.equal(semanticCall('call_mcp_tool',{ServerName:'other',ToolName:'neon_intent',Arguments:broad}),null);
  assert.ok(!fs.readFileSync(path.join(f.dir,fs.readdirSync(f.dir)[0],'state.json'),'utf8').includes('SECRET'));
});
test('real stdio server plus hook processes propagate typed plans and snapshots',t=>{
  const f=session(t),env={...process.env,XDG_CACHE_HOME:f.dir,NEON_PROFILE:'deep'};
  const run=(script,input)=>{
    const p=spawnSync(process.execPath,[path.join(root,'scripts',script)],{input,encoding:'utf8',env,timeout:5000});
    assert.equal(p.status,0);assert.equal(p.stderr,'');return p.stdout.trim();
  };
  const exec=e=>JSON.parse(run('router.mjs',JSON.stringify({conversationId:'stdio',lastUserInput:baseQ,initialNumSteps:1,...e})));
  const calls=[['tools/list',{}],['tools/call',{name:'neon_intent',arguments:broad}],
    ['tools/call',{name:'neon_status',arguments:{done:six,blocked:[]}}],
    ['tools/call',{name:'neon_intent',arguments:{...broad,raw:'SECRET'}}]];
  const results=run('focus-server.mjs',calls.map(([method,params],id)=>JSON.stringify({jsonrpc:'2.0',id,method,params})).join('\n')+'\n').split('\n').map(s=>JSON.parse(s).result);
  assert.deepEqual(results[0].tools.map(x=>x.name),['neon_intent','neon_status','neon_knowledge_candidates','neon_knowledge_search','neon_knowledge_read','neon_knowledge_raw','neon_knowledge_expand','neon_knowledge_accept','neon_event_context','neon_full_methods']);
  assert.ok(results[3].isError);assert.ok(!JSON.stringify(results).includes('SECRET'));
  const pre=n=>exec({hookEventName:'PreInvocation',invocationNum:n}).injectSteps?.map(s=>s.systemMessage.metadata)||[];
  assert.deepEqual(pre(0).map(x=>x.moduleId),['intent-request']);
  for(const i of [1,2]){
    assert.equal(results[i].isError,false);
    exec({hookEventName:'PostToolUse',toolCall:{name:i===1?intent:status,args:calls[i][1].arguments},result:results[i].content[0].text});
    const a=pre(i);
    if(i===1)assert.deepEqual(new Set(a.filter(x=>x.skill).map(x=>x.skill)),new Set(six));
  }
  const r=report(path.join(f.dir,'neon-engineering','v7'))[0];
  assert.equal(r.semantic.state,'model');assert.deepEqual(r.semantic.open,six);assert.deepEqual(r.semantic.done,[]);
  assert.equal(r.skills.inline.length,6);
});
test('deep continues past the old ceiling, stops before the reserve, never exceeds 40k',t=>{
  const f=session(t);
  const cli=event=>{
    const proc=spawnSync(process.execPath,[path.join(root,'scripts/router.mjs')],{
      env:{...process.env,XDG_CACHE_HOME:f.dir,NEON_PROFILE:'deep'},encoding:'utf8',
      input:JSON.stringify({conversationId:'cap-test',lastUserInput:'Исправь ошибку',...event})
    });
    assert.equal(proc.status,0);return JSON.parse(proc.stdout);
  };
  cli({hookEventName:'PreInvocation',invocationNum:0,initialNumSteps:0});
  const base=path.join(f.dir,'neon-engineering','v7');
  const statefile=path.join(base,fs.readdirSync(base)[0],'state.json');
  function seed(n){const data=JSON.parse(fs.readFileSync(statefile));data.consumed=n;fs.writeFileSync(statefile,JSON.stringify(data));}
  seed(14500);
  const choose=id=>cli({hookEventName:'PostToolUse',toolCall:{name:intent,args:{...broad,skills:[id]}}});
  choose('neon-db');
  const db=cli({hookEventName:'PreInvocation',invocationNum:1});
  assert.ok(db.injectSteps.some(s=>s.systemMessage.metadata.skill==='neon-db'));
  assert.ok(report(base)[0].estimatedTokens>14500);
  seed(38200);
  choose('neon-api');
  cli({hookEventName:'PreInvocation',invocationNum:2});
  assert.ok(report(base)[0].pending.some(m=>m.module==='api'&&m.reason==='reserved'));
  seed(39999);
  assert.deepEqual(cli({hookEventName:'Stop',terminationReason:'NO_TOOL_CALL',fullyIdle:true,executionNum:0,continuationActive:false}),{});
  const final=cli({hookEventName:'PreInvocation',lastUserInput:'другая задача',invocationNum:0,initialNumSteps:30});
  assert.deepEqual(final,{});
  assert.equal(report(base)[0].semantic.reason,'budget');
  assert.equal(report(base)[0].estimatedTokens,39999);
});
test('a normal early Stop can remind once, a valid late choice can still route',t=>{
  const f=session(t); f.pre();
  assert.equal(f.stop().decision,'continue');
  assert.deepEqual(f.pre(),[]);
  assert.equal(f.get().semantic.attempts,2);
  assert.deepEqual(f.get().skills.matched,[]);
  f.post(intent,broad);f.pre();
  assert.deepEqual(f.get().semantic.required,six);
  assert.deepEqual(f.stop(),{});
});
test('missing MCP, legacy focus, cancellation and repeated hooks never guess',t=>{
  const f=session(t); f.pre();
  f.post('mcp_neon-engineering_focus_neon_focus',{skills:six});
  f.post('call_mcp_tool',{ServerName:'neon-engineering_focus',ToolName:'neon_focus',Arguments:{skills:six}});
  assert.deepEqual(f.pre().map(x=>x.moduleId),['intent-request']);
  for(let i=0;i<5;i++)assert.deepEqual(f.pre(),[]);
  assert.deepEqual(f.stop(),{});assert.equal(f.get().semantic.state,'unrouted');
  for(const reason of ['USER_CANCELED','ERROR']){
    const g=session(t);g.pre();assert.deepEqual(g.stop({terminationReason:reason}),{});
  }
});
test('events for another message or a closed turn cannot seed a plan',t=>{
  const f=session(t);f.post(intent,broad);
  assert.equal(f.get(),undefined);f.pre();f.post(intent,broad,{lastUserInput:'previous'});
  assert.equal(f.get().semantic.state,'awaiting');
  f.stop({terminationReason:'USER_CANCELED'});f.post(intent,broad);
  assert.equal(f.get().semantic.state,'unrouted');
  const r=f.send('PreInvocation',{initialNumSteps:9,invocationNum:0});
  assert.equal(r.injectSteps[0].systemMessage.metadata.moduleId,'intent-request');
  assert.equal(f.get().turn,2);
});
test('tool events cannot add domains even with repeated failures and plan context',t=>{
  const f=session(t,'дублирование БД SQL performance verify /neon-review');
  f.pre();f.post('read_file',{Path:'db/query.sql'});
  f.post(intent,{...broad,goal:'diagnose',context:['auth','data','network'],skills:['neon-debug']});
  f.post('read_file',{Path:'src/ui/App.tsx'});
  f.post('run_command',{CommandLine:'npm test'},{error:'failed'});
  f.post('run_command',{CommandLine:'sqlite3'},{error:'failed'});
  const steps=Array.from({length:8},()=>f.pre()).flat();
  assert.deepEqual([...new Set(steps.filter(s=>s.skill).map(s=>s.skill))],['neon-debug']);
  assert.deepEqual(f.get().semantic.required,['neon-debug']);
  assert.ok(steps.filter(s=>s.moduleId==='semantic-recheck').length<=1);
});
test('failed MCP never promotes the proposed IDs and Stop does not loop',t=>{
  const f=session(t);f.pre();f.post(intent,broad,{result:{isError:true}});
  assert.deepEqual(f.stop(),{});assert.equal(f.get().semantic.reason,'tool-error');
  assert.deepEqual(f.get().skills.matched,[]);
});
test('status rejects contradictory or empty snapshots',()=>{
  for(const x of [{done:[],blocked:[]},{done:six,blocked:six},{done:['neon-unknown'],blocked:[]}]){
    assert.equal(parseStatus(x),null);
  }
});
test('skill read events are recorded only for known files and successful reads',t=>{
  const f=session(t);f.pre();
  const file=path.join(root,'skills','neon-db','SKILL.md');
  f.post('read_file',{Path:file},{error:'failed'});
  f.post('read_file',{Path:'/tmp/skills/neon-db/SKILL.md'});
  assert.deepEqual(f.get().skills.readFiles,[]);
  f.post('read_file',{Path:file});
  assert.deepEqual(f.get().skills.readFiles,['neon-db']);
  assert.deepEqual(f.get().skills.matched,[]);
});
test('the first nonempty plan loads the baseline once, including after a clarification',t=>{
  const f=session(t,'Приложение не открывается');
  f.pre();
  assert.equal(f.get().skills.baseline,null);
  f.post(intent,{goal:'clarify',scope:'local',mode:'inspect',skills:[]});
  assert.deepEqual(f.pre(),[]);assert.equal(f.get().skills.baseline,null);
  const plan={goal:'diagnose',scope:'subsystem',mode:'inspect',skills:['neon-debug'],context:['artifact','platform','network']};
  f.post(intent,plan);
  const first=f.pre();
  assert.equal(first[0].baseline,'neon-scope');
  assert.equal(first[0].mode,'inline');
  assert.equal(f.get().skills.baseline.name,'neon-scope');
  assert.deepEqual(f.get().semantic.required,['neon-debug']);
  f.post(intent,{...plan,skills:['neon-debug','neon-verify']});
  assert.ok(!f.pre().some(x=>x.baseline));
});
test('reading an installer and running a test do not change the specialist list',t=>{
  const f=session(t,'Update stalls on one machine only');
  f.pre();
  f.post(intent,{goal:'diagnose',mode:'inspect',scope:'subsystem',skills:['neon-debug'],context:['platform','network','artifact']});
  const steps=f.pre();
  f.post('read_file',{Path:'installer.nsh'});steps.push(...f.pre());
  f.post('run_command',{CommandLine:'npm run test:run'});steps.push(...f.pre(),...f.pre());
  const ids=steps.map(s=>s.moduleId);
  for(const id of ['task-scope','read-only','debugging','platform','artifact','network','repository-exploration','verify-checkpoint'])assert.ok(ids.includes(id),id);
  assert.deepEqual(f.get().skills.matched,['neon-debug']);
  assert.ok(f.get().work.readOnly);
  assert.ok(!ids.includes('implementation'));
});
const diagnostic={goal:'diagnose',scope:'subsystem',mode:'inspect',skills:['neon-debug'],context:['artifact','platform','network']};
const debugChecks=['timeline','counterproof','control','environment','installed'];
const claim={done:['neon-debug'],blocked:[],checked:debugChecks,target:['installed']};
const exercise=(t,q='Application stops during upgrade',plan=diagnostic)=>{
  const f=session(t,q);f.pre();f.post(intent,plan);
  for(let i=0;i<6;i++)f.pre();
  return f;
};
test('no events and bare or fabricated done cannot close a diagnosis',t=>{
  const f=exercise(t);
  assert.deepEqual(f.get().semantic.deliveredChecks,debugChecks);
  for(const payload of [{done:claim.done,blocked:[]},claim]){
    f.post(status,payload);
    assert.deepEqual(f.get().semantic.open,claim.done);
    assert.deepEqual(f.get().semantic.done,[]);
  }
  assert.equal(f.stop().decision,'continue');assert.deepEqual(f.stop(),{});
});
test('unit success and target attestation alone cannot close installed entry',t=>{
  const f=exercise(t);
  f.post('read_file',{Path:'src/index'},{result:'actual content'});
  const steps=Array.from({length:4},()=>f.pre()).flat();
  assert.equal(steps.filter(s=>s.moduleId==='semantic-recheck').length,1);
  f.post('run_command',{CommandLine:'npm run test:run'},{result:'Tests 16 passed'});
  f.post(status,claim);
  const c=f.get().semantic.coverage;
  assert.equal(c.filter(x=>x.state==='reported').length,4);
  assert.equal(c.find(x=>x.id==='installed').state,'missing-signal');
  assert.deepEqual(f.get().semantic.open,claim.done);
  f.post(status,{done:[],blocked:claim.done,checked:debugChecks.slice(0,4)});
  assert.equal(f.get().semantic.coverage.at(-1).state,'blocked');
  assert.deepEqual(f.get().semantic.done,[]);assert.deepEqual(f.stop(),{});
});
test('direct execution requires fresh explicit attestation and edits reset evidence',t=>{
  const f=exercise(t);
  f.post('read_file',{Path:'src/index'},{result:'code'});
  f.post(status,claim);
  f.post('run_command',{CommandLine:'"C:\\Program Files\\Demo.exe"'},{result:'Command exited with code 0.'});
  assert.equal(f.get().semantic.coverage.at(-1).state,'missing-signal');
  f.post(status,{...claim,target:[]});assert.equal(f.get().semantic.coverage.at(-1).state,'missing-target');
  f.post(status,claim);assert.deepEqual(f.get().semantic.done,claim.done);
  f.post('edit_file',{});f.post(status,claim);
  assert.deepEqual(f.get().semantic.done,[]);assert.deepEqual(f.get().semantic.observedEvidence,[]);
});
test('missing output, failed command, mixed test result and echo do not count as a run',t=>{
  const f=exercise(t);
  for(const [command,result] of [['npm test',''],['npm test','2 passed 1 failed'],['echo npm test','Tests 2 passed'],['npm test','2 passed\nCommand exited with code 1.'],['echo hi && npm test','2 passed']]){
    f.post('run_command',{command},{result});f.post(status,claim);
    assert.deepEqual(f.get().semantic.observedEvidence,[]);
  }
});
test('focus revision activates only requested methods and resets prior evidence',t=>{
  const f=exercise(t);
  f.post('read_file',{Path:'code'},{result:'code'});
  assert.equal(parseIntent({...diagnostic,focus:['secret']}),null);
  assert.equal(parseIntent({...diagnostic,skills:['neon-api'],focus:['lifecycle']}),null);
  f.post(intent,{...diagnostic,focus:['lifecycle','blind-spots','cross-contract']});
  assert.deepEqual(f.get().semantic.observedEvidence,[]);
  for(let i=0;i<5;i++)f.pre();
  assert.deepEqual(f.get().semantic.required,claim.done);
  assert.deepEqual(f.get().semantic.coverage.slice(5).map(x=>x.id),['ownership','boundary','second-pass']);
});
test('plan mode reports planned steps only, no execution implied',t=>{
  const f=exercise(t,'Составь план диагностики');
  f.post(status,{...claim,target:[]});
  assert.ok(f.get().semantic.coverage.every(c=>c.state==='planned'));
  assert.deepEqual(f.get().semantic.observedEvidence,[]);
});
test('forbidden tests stay blocked and foreign check ids cannot enter a snapshot',t=>{
  const f=exercise(t,'Без тестов');
  f.post(status,{...claim,checked:[...debugChecks,'measure']});
  assert.deepEqual(f.get().semantic.claimed,[]);
  f.post('run_command',{command:'./demo'},{result:'Exit code: 0'});
  assert.deepEqual(f.get().semantic.observedEvidence,[]);
  assert.equal(parseStatus({...claim,checked:[]}),null);
});
test('the full cleanup plan has traceable procedures from the frozen source sample',t=>{
  const f=exercise(t,baseQ,broad);
  const c=f.get().semantic.coverage;
  const refs=new Set(c.flatMap(r=>r.refs));
  for(const id of [2320,1014,1433,821,1279,1029,815,835,49,813,832,877,53,1027,820,48,827,825,833,122,56,2443,2366,123,54,814,818,57,1028,82,50])assert.ok(refs.has(id));
  assert.ok(c.every(r=>six.includes(r.owner)));
  if(LIMITS.profile==='deep')assert.ok(c.every(r=>r.delivered));
});
test('development entry or a test binary cannot attest to an installed build',t=>{
  const f=exercise(t);
  f.post('read_file',{Path:'src/index'},{result:'actual content'});
  for(const command of ['npm start','./test.exe','pnpm start','./mock']){
    f.post('run_command',{command},{result:'Exit code: 0'});
    f.post(status,claim);
    assert.deepEqual(f.get().semantic.open,claim.done);
    assert.equal(f.get().semantic.coverage.at(-1).state,'missing-signal');
  }
});

test('Antigravity toolSummary is discarded for direct and wrapped hook calls, without weakening validation',t=>{
  const summary='TRANSPORT-METADATA-ONLY';
  const f=session(t); f.pre();
  const annotated={...broad,toolSummary:summary};
  assert.deepEqual(semanticCall(intent,annotated).value,parseIntent(broad));
  assert.deepEqual(semanticCall('call_mcp_tool',{ServerName:'neon-engineering_focus',ToolName:'neon_intent',Arguments:JSON.stringify(annotated)}).value,parseIntent(broad));
  assert.equal(semanticCall(intent,{...annotated,extra:true}).value,null);
  assert.equal(semanticCall(intent,{...annotated,mode:'invalid'}).value,null);
  f.post(intent,annotated); f.pre();
  assert.deepEqual(f.get().semantic.intent,parseIntent(broad));
  f.post(status,{done:six,blocked:[],toolSummary:summary});
  assert.deepEqual(f.get().semantic.claimed,six);
  assert.doesNotMatch(JSON.stringify(f.get()),/TRANSPORT-METADATA-ONLY/);
});

test('real MCP stdio accepts only toolSummary transport metadata, still rejects extra or invalid fields',()=>{
  const summary='TRANSPORT-METADATA-ONLY';
  const entries=[
    ['neon_intent',{...broad,toolSummary:summary},false],
    ['neon_status',{done:six,blocked:[],toolSummary:summary},false],
    ['neon_intent',{...broad,toolSummary:summary,extra:true},true],
    ['neon_status',{done:six,blocked:[],toolSummary:summary,extra:true},true],
    ['neon_intent',{...broad,toolSummary:summary,mode:'invalid'},true]
  ];
  const input=entries.map(([name,args],id)=>JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})).join('\n')+'\n';
  const p=spawnSync(process.execPath,[path.join(root,'scripts/focus-server.mjs')],{input,encoding:'utf8',timeout:8000});
  assert.equal(p.status,0,p.stderr);
  const responses=p.stdout.trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(responses.length,entries.length);
  for(let i=0;i<entries.length;i++)assert.equal(responses[i].result.isError,entries[i][2]);
  assert.doesNotMatch(p.stdout,/TRANSPORT-METADATA-ONLY/);
});
