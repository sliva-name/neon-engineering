import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {route,report} from '../scripts/router.mjs';
import {eventContextResponse,CONTRACTS} from '../scripts/event-context.mjs';
import {createWorld,beginWorldTurn,observeWorld,currentVerification,classifyTool} from '../scripts/world-state.mjs';
const candidateCorpus=process.env.NEON_TEST_CORPUS||process.env.NEON_KNOWLEDGE_DIR;
const corpus=candidateCorpus&&fs.existsSync(path.join(candidateCorpus,'knowledge-index.json.gz'))?candidateCorpus:null;
const intent='mcp_neon-engineering_focus_neon_intent';
const cmd=(command,result='Command exited with code 0',extra={})=>({name:'run_command',args:{command},result,...extra});
const read=(extra={})=>({name:'read_file',args:{Path:'/fixture/private.js'},result:'contents',...extra});
const edit=(extra={})=>({name:'edit_file',args:{Path:'/fixture/private.js'},result:'updated',...extra});
const def=(name,expected,events,options={})=>({name,expected,events,...options});
const plan=(skills,mode='inspect',scope='local')=>({goal:mode==='change'?'implementation':'audit',scope,mode,skills:skills.map(x=>'neon-'+x)});
const diff='diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new';
const family=[
 def('plain read',['explore'],[read()]),
 def('empty irrelevant command',[],[cmd('echo npm test')]),
 def('direct test pass',['check-passed'],[cmd('npm test')]),
 def('direct test failure',['check-failed'],[cmd('pytest','Command exited with code 1')]),
 def('test without exit status',['check-unknown'],[cmd('go test ./...','output only')]),
 def('test help is not verification',[],[cmd('npm test --help')]),
 def('recognized success-only chain',['check-passed'],[cmd('echo x && npm test')]),
 def('explicit denial',['permission-refused'],[read({error:'Permission denied'})]),
 def('invalid call',['invalid-call'],[read({error:'Invalid arguments'})]),
 def('normal edit',['edit-observed','check-needed'],[edit()]),
 def('rejected edit',[],[edit({error:'Error: operation failed'})]),
 def('verification stale after edit',['check-passed','edit-observed','check-stale'],[cmd('npm test'),edit()]),
 def('edit then current check',['edit-observed','check-needed','check-passed'],[edit(),cmd('cargo test')]),
 def('git add does not change revision',['check-passed','git-stage'],[cmd('npm test'),cmd('git add .')]),
 def('git commit metadata',['check-passed','git-commit'],[cmd('npm test'),cmd('git commit -m fixture')]),
 def('git status',['explore','git-snapshot'],[cmd('git status','On branch fixture')]),
 def('git diff without content',['explore'],[cmd('git diff','')]),
 def('git diff not review',['explore','git-snapshot','diff-inspected'],[cmd('git diff',diff)]),
 def('review removed lines',['scope-inspect','explore','review-removed','review-callers','review-verdict','review-output','git-snapshot'],[cmd('git diff',diff)],{plan:plan(['review'])}),
 def('review added lines only',['scope-inspect','explore','review-callers','review-verdict','review-output','git-snapshot'],[cmd('git diff','diff --git a/a b/a\n+new')],{plan:plan(['review'])}),
 def('broad review check',['scope-inspect','explore','review-verdict','review-output','review-sweep','check-passed'],[read(),cmd('npm test')],{plan:plan(['review'],'inspect','repository')}),
 def('performance read',['scope-inspect','explore','performance-inspected'],[read()],{plan:plan(['performance'])}),
 def('simplification read',['scope-inspect','explore','simplify-inspected'],[read()],{plan:plan(['simplify'])}),
 def('change verification',['scope-change','edit-observed','runtime-after-edit'],[edit()],{plan:plan(['verify'],'change')}),
 def('UI browser',['scope-change','external-input','browser-validation'],[{name:'browser_navigate',args:{},result:'loaded'}],{plan:plan(['ui'],'change')}),
 def('API runtime',['scope-change','api-runtime'],[cmd('curl https://example.invalid')],{plan:plan(['api'],'change')}),
 def('CLI runtime',['cli-runtime'],[cmd('./fixture.exe')]),
 def('read truncation',['explore','read-truncated'],[read({resultMetadata:{truncated:true}})]),
 def('read saved output',['explore','saved-output'],[read({resultMetadata:{truncated:true,savedOutput:true}})]),
 def('MCP truncation',['external-input','mcp-truncated'],[{name:'mcp_fixture_search',args:{},result:'content',resultMetadata:{truncated:true}}]),
 def('MCP connection failure',['mcp-connection'],[{name:'mcp_fixture_search',args:{},error:'Connection refused'}]),
 def('web external reference',['external-input'],[{name:'web_search',args:{},result:'content'}]),
 def('encoding error',['encoding-refusal'],[edit({error:'Unsupported text encoding'})]),
 def('file conflict',['edit-conflict'],[edit({error:'File changed since last read'})]),
 def('diagnostic event',['edit-observed','check-needed','new-diagnostics'],[edit({resultMetadata:{newDiagnostics:true}})]),
 def('delegate started',['delegated'],[{name:'spawn_agent',args:{},result:'started'}]),
 def('child failure',['child-start-failure'],[{name:'spawn_agent',args:{},error:'Error: startup failed'}]),
 def('hook timeout',['hook-timeout'],[read({error:'PreToolUse hook timed out'})]),
 def('risky command',['risky-observed'],[cmd('git push')]),
 def('inspect explicit veto',['scope-inspect'],[],{user:'Только анализ, без правок.',deny:true}),
 def('no check restriction',['edit-observed'],[edit(),cmd('npm test')],{user:'Исправь, без тестов.'}),
 def('context read',['scope-inspect','explore','memory-freshness'],[read()],{plan:plan(['context'])}),
 def('configuration path',['scope-inspect','explore','hook-config','settings-sensitive'],[read({args:{Path:'/fixture/hooks.json'}})],{plan:plan(['config'])}),
 def('config unrelated path',['scope-inspect','explore'],[read()],{plan:plan(['config'])}),
 def('cwd changed',['cwd-changed'],[],{cwd:true}),
 def('session restart',['session-restart'],[],{restart:true}),
 def('output text not a direct check',[],[cmd('echo pytest','Command exited with code 0')]),
 def('no removed diff with review',['scope-inspect','explore','review-verdict','review-output'],[cmd('git diff','')],{plan:plan(['review'])}),
 def('metadata success check',['check-passed'],[cmd('npm run typecheck',{success:true})]),
 def('metadata invalid check',['invalid-call','check-failed'],[cmd('npm test',{code:'invalid_params'})]),
];
function play(f,i,{receipt=false}={}){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'neon-eventcase-'));
 try{
  let seq=0,inv=0,cwd='/fixture/root',user=f.user??(['Fixture','Проверка','Case','Контроль'][i%4]+' '+i),step=1;
  const every=new Set(),keys=new Set(),receipts=[];let duplicate=false,oversize=false;
  const emit=(hookEventName,e={})=>route({conversationId:'fixture-'+i,rootConversationId:'fixture-'+i,hookEventName,lastUserInput:user,initialNumSteps:step,cwd,...e},base);
  const pre=()=>{const r=emit('PreInvocation',{invocationNum:inv++});const steps=r.injectSteps??[];for(const x of steps){const m=x.systemMessage.metadata;if(m.ruleId){if(keys.has(m.activationKey))duplicate=true;keys.add(m.activationKey);every.add(m.ruleId);}if(m.receipt)receipts.push(m.receipt);}return steps.length;};
  const drain=()=>{for(let n=0;n<10;n++){if(!pre()&&n>=2)break;}};
  emit('SessionStart');pre();
  if(f.plan)emit('PostToolUse',{toolCall:{name:intent,args:f.plan,id:'plan'},result:'accepted'});
  drain();
  if(f.deny){const r=emit('PreToolUse',{toolCall:{name:'edit_file',args:{Path:'/fixture/private.js'}}});assert.equal(r.decision,'deny');}
  for(const x of f.events){const {name,args,result,...extra}=x;const id='tool-'+(++seq);const stamped={...args};if('Path' in stamped)stamped.Path=stamped.Path.replace('private.js','private-'+i+'.js');
   if(name==='run_command'&&typeof stamped.command==='string'){
    const c=stamped.command;
    if(/^npm test$/.test(c))stamped.command=['npm test','pnpm test','yarn test','bun test','npm run test:unit','cd /fixture && npm test'][i%6];
    else if(/^git diff$/.test(c))stamped.command=['git diff','git diff HEAD','git diff --no-color','git diff --staged'][i%4];
    else if(/^pytest$/.test(c))stamped.command=['pytest','python -m pytest','python3 -m pytest','pytest -q'][i%4];
    else if(/^echo /.test(c))stamped.command=c+' case'+i;
    if(i%3===0){stamped.CommandLine=stamped.command;delete stamped.command;}
   }
   let observed=result;
   if(typeof result==='string'&&/^Command exited with code -?\d+$/.test(result)&&i%3===1){extra.exitCode=Number(result.split(' ').at(-1));observed='completed';}
   const e={toolCall:{name,args:stamped,id},result:observed,...extra};emit('PostToolUse',e);emit('PostToolUse',e);drain();
  }
  if(f.cwd){cwd='/fixture/changed-'+i;drain();}
  if(f.restart){emit('SessionStart');drain();}
  const reportRow=report(base)[0],actual=[...every].sort(),expected=[...f.expected].sort();
  if(reportRow?.estimatedTokens>40000)oversize=true;
  const match=JSON.stringify(actual)===JSON.stringify(expected)&&!duplicate&&!oversize;
  let receiptOK=null;
  if(receipt&&receipts.length){const r=eventContextResponse({receipt:receipts.at(-1)},{base});receiptOK=!r.isError&&JSON.parse(r.content[0].text.split('\n')[0].slice(13)).sources.length>0;}
  return {family:f.name,id:i,expected,actual,match,duplicate,oversize,receiptOK,verification:reportRow?.world?.verification};
 }finally{fs.rmSync(base,{recursive:true,force:true});}
}
test('world facts track revisions and not misleading commands',()=>{
 const w=createWorld();beginWorldTurn(w,1);
 observeWorld(w,{toolCall:{name:'run_command',args:{command:'echo npm test'}},exitCode:0});assert.equal(currentVerification(w),'not-current');
 observeWorld(w,{toolCall:{name:'run_command',args:{command:'npm test'}},exitCode:0});assert.equal(currentVerification(w),'passed');
 observeWorld(w,{toolCall:{name:'run_command',args:{command:'git add .'}},exitCode:0});assert.equal(currentVerification(w),'passed');
 observeWorld(w,{toolCall:{name:'edit_file',args:{}},result:'success'});assert.equal(currentVerification(w),'not-current');
 assert.equal(classifyTool({name:'run_command',args:{command:'npm test --help'}}).check,false);
});
test('all event families exact activation set against verified source corpus',{skip:!corpus},()=>{
 process.env.NEON_KNOWLEDGE_DIR=corpus;
 const results=family.map((f,i)=>play(f,i,{receipt:true}));const failed=results.filter(r=>!r.match);
 console.log('EVENT_FAMILY_RESULTS',JSON.stringify({total:results.length,failed,receiptPass:results.filter(x=>x.receiptOK===true).length,receiptFail:results.filter(x=>x.receiptOK===false).length}));
 assert.deepEqual(failed,[]);
});
if(process.env.NEON_EVENT_BENCHMARK&&corpus){
 test('350 development and 1000 deterministic replay variants',()=>{
  process.env.NEON_KNOWLEDGE_DIR=corpus;
  const all=[];for(const [name,count,offset] of [['development',350,0],['replay',1000,350]]){const rows=[];for(let i=0;i<count;i++){const f=family[(i*17+offset)%family.length];rows.push(play(f,i+offset,{receipt:i%31===0}));}all.push({name,total:rows.length,exact:rows.filter(x=>x.match).length,failed:rows.filter(x=>!x.match),receiptChecked:rows.filter(x=>x.receiptOK!==null).length,receiptPass:rows.filter(x=>x.receiptOK===true).length,rows});}
  const out={metric:'exact union of required rule IDs, no duplicates or budget overflow, synthetic lifecycle fixtures',families:family.length,sets:all,covered:[...new Set(all.flatMap(s=>s.rows.flatMap(x=>x.actual)))].sort(),defined:CONTRACTS.length};
  fs.writeFileSync(process.env.NEON_EVENT_BENCHMARK,JSON.stringify(out,null,2)+'\n');
  console.log('BENCHMARK',JSON.stringify(all.map(({rows,failed,...r})=>({...r,failures:failed.length}))));
  assert.ok(all.every(x=>x.exact===x.total));
 });
}

test('original references through real MCP stdio, current conditions and no raw telemetry',{skip:!corpus},()=>{
 process.env.NEON_KNOWLEDGE_DIR=corpus;
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'neon-event-mcp-')),base=path.join(d,'neon-engineering','v7');
 try{
  let invocation=0,task='Review with secret fixture marker PRIVATE-Z9',step=1;
  const fire=(hookEventName,e={})=>route({conversationId:'stdio-event',lastUserInput:task,initialNumSteps:step,hookEventName,...e},base);
  const receipts=[];
  const pre=()=>{const r=fire('PreInvocation',{invocationNum:invocation++});for(const x of r.injectSteps??[]){const m=x.systemMessage.metadata;if(m.receipt)receipts.push(m.receipt);}};
  pre();fire('PostToolUse',{toolCall:{name:'run_command',args:{command:'npm test'},id:'test'},exitCode:0,result:'PRIVATE-LOG-Z9'});for(let n=0;n<6;n++)pre();
  const id=receipts.at(-1);assert.ok(id);
  const call=receipt=>{const p=spawnSync(process.execPath,[new URL('../scripts/focus-server.mjs',import.meta.url).pathname],{encoding:'utf8',input:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'neon_event_context',arguments:{receipt}}})+'\n',env:{...process.env,XDG_CACHE_HOME:d},timeout:6000});assert.equal(p.status,0);return JSON.parse(p.stdout).result;};
  const r=call(id);assert.equal(r.isError,false);assert.match(r.content[0].text,/"reason":"matched"/);assert.match(r.content[0].text,/"excerpt":/);
  fire('PostToolUse',{toolCall:{name:'mcp_neon-engineering_focus_neon_event_context',id:'read-refs',args:{receipt:id}},result:r.content[0].text});
  const get=()=>report(base)[0];assert.ok(get().knowledge.sources.length);assert.doesNotMatch(JSON.stringify(get()),/PRIVATE-(?:LOG-)?Z9|"excerpt":/);
  fire('PostToolUse',{toolCall:{name:'edit_file',id:'edit',args:{Path:'/fixture/private.js'}},result:'updated'});for(let n=0;n<4;n++)pre();
  assert.match(call(id).content[0].text,/"reason":"no-match"/);
  task='Another request';invocation=0;step++;pre();assert.equal(call(id).isError,true);
  assert.equal(call('0'.repeat(32)).isError,true);
 }finally{fs.rmSync(d,{recursive:true,force:true});}
});
