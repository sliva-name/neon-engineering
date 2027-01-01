import test from 'node:test';
// Historical orchestration contract, only available through explicit opt-in.
process.env.NEON_ORCHESTRATION='legacy';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {knowledgeStatus,verifyCorpus,searchKnowledge,readKnowledge,knowledgeResponse,parseKnowledgeResult,knowledgeToolName,importCorpus} from '../scripts/knowledge.mjs';
import {route,report} from '../scripts/router.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const actual=process.env.NEON_TEST_CORPUS;
const source=process.env.NEON_TEST_CHECKOUT;
const temp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'neon-knowledge-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
test('missing corpus cannot pretend to retrieve source text',t=>{
  const base=path.join(temp(t),'absent');
  assert.equal(knowledgeStatus(base).ready,false);
  assert.equal(knowledgeStatus(base).expectedPages,2513);
  assert.equal(searchKnowledge('root cause',{base}).reason,'corpus-not-installed');
  assert.equal(knowledgeResponse('neon_knowledge_search',{query:'root cause',phase:'inspect'},base).isError,true);
});
test('MCP validates queries and forbids arbitrary paths, unknown IDs and extra keys',t=>{
  const base=temp(t);
  for(const a of [{query:'x',phase:'edit'},{query:'hello',phase:'unknown'},{query:'x'.repeat(2001),phase:'start'},{query:'root cause',phase:'start',limit:999},{query:'root cause',phase:'start',extra:true}])assert.equal(knowledgeResponse('neon_knowledge_search',a,base).isError,true);
  for(const a of [{sources:[{id:'../../etc/passwd',part:1}]},{sources:[{id:'K0000',part:1}]},{sources:[{id:'K0001',part:1,path:'/etc/passwd'}]},{sources:[{id:'K0001',part:0}]}])assert.equal(knowledgeResponse('neon_knowledge_read',a,base).isError,true);
  assert.equal(knowledgeResponse('neon_intent',{},base),null);
  assert.equal(knowledgeToolName('mcp_neon-engineering_focus_neon_knowledge_read',{}),'neon_knowledge_read');
  assert.equal(knowledgeToolName('call_mcp_tool',{ServerName:'external',ToolName:'neon_knowledge_read'}),null);
});
test('malformed telemetry and unrelated tool names cannot report retrieved sources',()=>{
  assert.equal(parseKnowledgeResult('NEON_KB_META {"tool":"neon_knowledge_read","sources":[{"id":"../../x","part":1}]}','neon_knowledge_read'),null);
  assert.equal(parseKnowledgeResult('NEON_KB_META {"tool":"neon_knowledge_search","sources":[]}','neon_knowledge_read'),null);
  assert.equal(parseKnowledgeResult('"test"','neon_knowledge_read'),null);
});
test('invalid or incomplete corpus import is atomic and private',t=>{
  const d=temp(t),dest=path.join(d,'dest'),src=path.join(d,'src');
  fs.mkdirSync(path.join(src,'system-prompts'),{recursive:true});
  assert.throws(()=>importCorpus(src,dest));
  assert.equal(fs.existsSync(dest),false);
  assert.deepEqual(fs.readdirSync(d),['src']);
});
test('full pinned corpus verifies all pages and contains actual retrieved chunks',{skip:!actual},()=>{
  const stat=verifyCorpus(actual);assert.equal(stat.integrity,true);assert.equal(stat.verifiedPages,2513);assert.ok(stat.indexedChunks>=2513);
  const hits=searchKnowledge('doing tasks no unnecessary additions premature abstraction',{base:actual,phase:'edit',scope:'all',limit:8}).hits;
  assert.ok(hits.some(h=>/Doing tasks.*unnecessary additions/i.test(h.title)));
  const row=hits.find(h=>/Doing tasks.*unnecessary additions/i.test(h.title));
  const result=readKnowledge([row],{base:actual});assert.equal(result.items.length,1);assert.match(result.items[0].excerpt,/abstraction/i);
  const r=knowledgeResponse('neon_knowledge_candidates',{query:'doing tasks no unnecessary additions premature abstraction',phase:'edit',limit:12},actual);
  const meta=parseKnowledgeResult(r,'neon_knowledge_candidates');assert.equal(meta.sources.length,0);assert.ok(meta.candidates.length>0);
  assert.doesNotMatch(r.content[0].text,/"excerpt":/);
  const full=knowledgeResponse('neon_knowledge_read',{sources:[{id:row.id,part:row.part}]},actual);
  assert.equal(parseKnowledgeResult(full,'neon_knowledge_read').sources[0].id,row.id);
  assert.match(full.content[0].text,/"excerpt":/);
});
test('actual phase routing and retrieval telemetry distinguish candidate selection and reads',{skip:!actual},t=>{
  const old=process.env.NEON_KNOWLEDGE_DIR,mode=process.env.NEON_EVENT_MODE;process.env.NEON_KNOWLEDGE_DIR=actual;process.env.NEON_EVENT_MODE='legacy';t.after(()=>{old===undefined?delete process.env.NEON_KNOWLEDGE_DIR:process.env.NEON_KNOWLEDGE_DIR=old;mode===undefined?delete process.env.NEON_EVENT_MODE:process.env.NEON_EVENT_MODE=mode;});
  const base=temp(t),msg={conversationId:'case',lastUserInput:'Diagnose a race condition without changes; PRIVATE-QUERY-123'};
  const fire=(hookEventName,data)=>route({...msg,hookEventName,...data},base);
  const pre=n=>fire('PreInvocation',{invocationNum:n});
  const tool=(name,args,result,id)=>fire('PostToolUse',{toolCall:{name,args,id},result});
  pre(0);
  tool('mcp_neon-engineering_focus_neon_intent',{goal:'diagnose',scope:'local',mode:'inspect',skills:['neon-debug']},'accepted','intent-1');
  const phase=x=>x.injectSteps?.filter(s=>s.systemMessage.metadata.mode==='knowledge-request').map(s=>s.systemMessage.metadata.phase)??[];
  assert.deepEqual(phase(pre(1)),['start']);
  const search={query:'code review verify confirmed plausible refuted',phase:'inspect'};
  const candidates=knowledgeResponse('neon_knowledge_candidates',search,actual);
  tool('mcp_neon-engineering_focus_neon_knowledge_candidates',search,candidates,'candidate-1');
  assert.equal(report(base)[0].knowledge.sources.length,0);
  const selection=parseKnowledgeResult(candidates,'neon_knowledge_candidates').candidates.slice(0,2);
  const args={sources:selection};
  const retrieved=knowledgeResponse('neon_knowledge_read',args,actual);
  tool('mcp_neon-engineering_focus_neon_knowledge_read',args,retrieved,'read-1');
  const row=report(base)[0];assert.equal(row.knowledge.sources.length,2);assert.equal(row.knowledge.calls,2);assert.ok(row.knowledge.observedTokens>0);
  assert.doesNotMatch(JSON.stringify(row),/PRIVATE-QUERY-123|code review verify confirmed plausible refuted|"excerpt":/);
  assert.equal(row.work.readOnly,true);
  tool('read_file',{Path:'/private/neon-test.js'},'function f() {}','file-1');
  assert.deepEqual(phase(pre(2)),['inspect']);
  fire('PostToolUse',{toolCall:{name:'run_command',args:{command:'pytest'},id:'failure-1'},result:'Command exited with code 1',error:'failure'});
  assert.deepEqual(phase(pre(3)),['failure']);
  assert.deepEqual(phase(pre(4)),['verify']);
  assert.equal(phase(pre(5)).length,0);
  assert.equal(report(base)[0].work.editCount,0);
});
test('real corpus MCP stdio protocol returns bounded source content',{skip:!actual},()=>{
  const r=spawnSync(process.execPath,[path.join(root,'scripts/focus-server.mjs')],{input:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'neon_knowledge_search',arguments:{query:'minimal change do not refactor beyond task',phase:'edit',limit:3}}})+'\n',encoding:'utf8',env:{...process.env,NEON_KNOWLEDGE_DIR:actual},timeout:6000});
  assert.equal(r.status,0);const out=JSON.parse(r.stdout).result;assert.equal(out.isError,false);
  assert.ok(parseKnowledgeResult(out,'neon_knowledge_search').sources.length>0);assert.ok(out.content[0].text.length<6500);
});
test('full import, checksum mismatch and symlink protection on actual corpus',{skip:!source},t=>{
  const d=temp(t),dest=path.join(d,'verified');const stat=importCorpus(source,dest);assert.equal(stat.ready,true);assert.equal(stat.indexedPages,2513);assert.equal(verifyCorpus(dest).integrity,true);
  const item=searchKnowledge('doing tasks no unnecessary additions',{base:dest,limit:8}).hits.find(x=>/unnecessary additions/i.test(x.title));assert.ok(item);
  const entry=readKnowledge([item],{base:dest}).items[0],file=path.join(dest,entry.path);
  fs.appendFileSync(file,'\nmutation\n');assert.equal(readKnowledge([item],{base:dest}).items.length,0);assert.equal(verifyCorpus(dest).integrity,false);
  fs.unlinkSync(file);fs.symlinkSync(path.join(source,entry.path),file);assert.equal(readKnowledge([item],{base:dest}).items.length,0);
});

test('real corpus MCP ignores toolSummary only; other unknown arguments remain invalid',{skip:!actual},()=>{
  const args={query:'minimal change do not refactor beyond task',phase:'edit',limit:3,toolSummary:'PRIVATE-TRANSPORT-METADATA'};
  const calls=[args,{...args,extra:true}].map((arguments_,id)=>JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name:'neon_knowledge_search',arguments:arguments_}})).join('\n')+'\n';
  const p=spawnSync(process.execPath,[path.join(root,'scripts/focus-server.mjs')],{input:calls,encoding:'utf8',env:{...process.env,NEON_KNOWLEDGE_DIR:actual},timeout:12000});
  assert.equal(p.status,0,p.stderr);
  const responses=p.stdout.trim().split('\n').map(s=>JSON.parse(s).result);
  assert.equal(responses[0].isError,false);
  assert.ok(parseKnowledgeResult(responses[0],'neon_knowledge_search').sources.length>0);
  assert.equal(responses[1].isError,true);
  assert.doesNotMatch(p.stdout,/PRIVATE-TRANSPORT-METADATA/);
});
