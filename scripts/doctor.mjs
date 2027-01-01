import {compilerRegistry,compilerIndexStatus} from '../native-runtime/scripts/compiler-index.mjs';
import {cards} from '../native-runtime/condition-engine.mjs';
import {guided,nativeEnabled} from './guided.mjs';
import {knowledgeStatus,parseKnowledgeResult} from './knowledge.mjs';
import {compatibilityStatus,baselineRule} from './full-prompt.mjs';
import {reviewedSemanticStatus} from './reviewed-semantic.mjs';
// Local, isolated round trip. Does not connect to a host, read transcripts or
// execute configuration-provided commands.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
export function doctor(root){
  const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
  const server=read('mcp_config.json').mcpServers?.focus;
  const config=server?.command==='node'&&server.args?.[0]==='${PLUGIN_ROOT}/scripts/focus-server.mjs'&&
    server.tools?.neon_intent?.eager===false&&server.tools?.neon_native_select_context?.eager===true&&server.tools?.neon_status?.eager===false&&['neon_knowledge_candidates','neon_knowledge_search','neon_knowledge_read','neon_knowledge_raw','neon_knowledge_expand','neon_knowledge_accept','neon_event_context','neon_full_methods'].every(id=>server.tools?.[id]?.eager===false);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'neon-doctor-'));
  const result={ok:false,version:read('plugin.json').version,node:process.version,config:Boolean(config),stdio:false,hook:false,liveClient:'not-tested',knowledge:knowledgeStatus()};
  result.compatibility=compatibilityStatus();
  const reg=compilerRegistry();
  result.nativeCatalog={...compilerIndexStatus(),corpusPages:reg.rows.length,counts:reg.summary,selectable:[...cards.values()].filter(c=>['available','conditional'].includes(c.status)).length,liveClient:'not-tested'};
  result.compatibility.reviewedSemanticIndex=reviewedSemanticStatus();
  const baseline=baselineRule();
  const file=path.join(root,'rules','neon-full-baseline.md');
  result.compatibility.installedBaseline=Boolean(baseline&&fs.existsSync(file)&&fs.readFileSync(file,'utf8')===baseline.text);
  try{
    const call=(script,items)=>{
      const r=spawnSync(process.execPath,[path.join(root,'scripts',script+'.mjs')],{
        input:items.map(x=>JSON.stringify(x)).join('\n')+'\n',timeout:12000,encoding:'utf8',env:{...process.env,XDG_CACHE_HOME:dir}});
      if(r.status!==0)throw Error();
      return r.stdout.trim().split('\n').map(line=>JSON.parse(line));
    };
    const plan={goal:'diagnose',scope:'local',mode:'inspect',skills:['neon-debug'],methods:['debug-retry'],output:'json',criteria:['C1']};
    const [hello,list,reply]=call('focus-server',[
      {id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'neon-doctor',version:'1'}}},
      {method:'notifications/initialized'},{id:2,method:'tools/list'},
      {id:3,method:'tools/call',params:{name:'neon_intent',arguments:plan}}
    ].map(obj=>({jsonrpc:'2.0',...obj})));
    result.stdio=hello.result?.serverInfo?.version===result.version&&['neon_intent','neon_status','neon_knowledge_candidates','neon_knowledge_search','neon_knowledge_read','neon_knowledge_raw','neon_knowledge_expand','neon_knowledge_accept','neon_event_context','neon_full_methods'].every(id=>list.result?.tools.some(t=>t.name===id))&&reply.result?.isError===false&&(!nativeEnabled()||list.result?.tools.some(t=>t.name==='neon_native_select_context'));
    if(!result.stdio)return result;
    const event=(hookEventName,data)=>call('router',[{hookEventName,conversationId:'diagnostic',lastUserInput:'Diagnose API failure after timeout. Output JSON only.',...data}])[0];
    const toolCall={name:'mcp_neon-engineering_focus_neon_intent',id:'local',args:plan};
    const first=event('PreInvocation',{invocationNum:0});
    event('PreToolUse',{toolCall});
    event('PostToolUse',{toolCall,result:reply.result.content[0].text});
    const second=event('PreInvocation',{invocationNum:1});
    if(process.env.NEON_ORCHESTRATION==='legacy'){
      result.hook=first.injectSteps?.[0]?.systemMessage.metadata.moduleId==='intent-request'&&
        second.injectSteps?.some(x=>x.systemMessage.metadata.skill==='neon-debug')===true;
    }else{
      const noRequests=out=>!(out.injectSteps??[]).some(x=>['intent-request','knowledge-request','checks'].includes(x.systemMessage.metadata.moduleId)||x.systemMessage.metadata.mode==='request');
      const stopped=event('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true,continuationActive:false,executionNum:0});
      const report=JSON.parse(spawnSync(process.execPath,[path.join(root,'scripts/router.mjs'),'--report','--latest'],{encoding:'utf8',timeout:12000,env:{...process.env,XDG_CACHE_HOME:dir}}).stdout);
      const expectedFirst=guided()?{injectSteps:(first.injectSteps??[]).filter(x=>x.systemMessage.metadata.moduleId!=='guided-intent')}:first;
      result.hook=noRequests(expectedFirst)&&noRequests(second)&&!stopped.decision&&report[0]?.work?.finished===true&&report[0]?.semantic?.intent?.goal==='diagnose';
      if(guided()){
        const g=report[0]?.guidance;
        result.guided=g?.requested===true&&g.format==='json'&&g.result==='exact-mcp-body'&&g.methods.includes('debug-retry')&&g.output==='json'&&
          first.injectSteps?.filter(x=>x.systemMessage.metadata.moduleId==='guided-intent').length===1&&
          !(second.injectSteps??[]).some(x=>x.systemMessage.metadata.moduleId==='guided-intent');
        result.hook=result.hook&&result.guided;
      }
      // Use a fresh conversation for the remaining knowledge and event probes.
      // Same ID is safe because Stop completed and invocation zero starts a new turn.
      event('PreInvocation',{invocationNum:0,initialNumSteps:2});
    }
    result.ok=result.config&&result.stdio&&result.hook;
    if(result.knowledge.ready){
      const args={query:'minimal change unnecessary abstraction',phase:'edit',limit:2};
      const response=call('focus-server',[{jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'neon_knowledge_search',arguments:args}}])[0].result;
      const parsed=parseKnowledgeResult(response,'neon_knowledge_search');
      result.knowledge.probe=!response.isError&&Boolean(parsed?.sources.length);result.knowledge.ranking=parsed?.ranking;result.knowledge.semanticProbe=parsed?.ranking==='hybrid-e5'&&parsed?.metadata===true;
      event('PostToolUse',{toolCall:{name:'mcp_neon-engineering_focus_neon_knowledge_search',id:'local-kb',args},result:response.content[0].text});
      const report=JSON.parse(spawnSync(process.execPath,[path.join(root,'scripts/router.mjs'),'--report','--latest','--checks'],{encoding:'utf8',timeout:6000,env:{...process.env,XDG_CACHE_HOME:dir}}).stdout);
      result.knowledge.hookObserved=report[0]?.knowledge?.sources?.length===parsed?.sources.length&&parsed.sources.length>0;
      result.ok=result.ok&&result.knowledge.probe&&result.knowledge.hookObserved&&(!result.knowledge.semanticReady||result.knowledge.semanticProbe);
      if(result.compatibility.mode==='full'){
        const fullArgs={query:'MCP server requires authentication authorization',phase:'failure',mode:'inspect',limit:1};
        const fullRead=call('focus-server',[{jsonrpc:'2.0',id:6,method:'tools/call',params:{name:'neon_full_methods',arguments:fullArgs}}])[0].result;
        const fullMeta=parseKnowledgeResult(fullRead,'neon_full_methods');
        result.compatibility.specializedProbe=!fullRead.isError&&fullMeta?.fullSources?.length===1;
        if(result.compatibility.specializedProbe){event('PostToolUse',{toolCall:{name:'mcp_neon-engineering_focus_neon_full_methods',id:'local-full',args:fullArgs},result:fullRead.content[0].text});
          const after=JSON.parse(spawnSync(process.execPath,[path.join(root,'scripts/router.mjs'),'--report','--latest'],{encoding:'utf8',timeout:6000,env:{...process.env,XDG_CACHE_HOME:dir}}).stdout);
          result.compatibility.specializedObserved=after[0]?.knowledge?.fullSources?.some(x=>x.id===fullMeta.fullSources[0].id&&x.sha256===fullMeta.fullSources[0].sha256)===true;}
        result.ok=result.ok&&result.compatibility.specializedProbe&&result.compatibility.specializedObserved;
      }
      if(process.env.NEON_EVENT_MODE!=='legacy'){
        event('PostToolUse',{toolCall:{name:'run_command',id:'event-fixture',args:{command:'npm test'}},exitCode:0,result:'Command exited with code 0'});
        let receipt=null;for(let i=2;i<8;i++){const out=event('PreInvocation',{invocationNum:i});for(const x of out.injectSteps??[])if(x.systemMessage.metadata.receipt)receipt=x.systemMessage.metadata.receipt;}
        result.eventProbe=false;
        if(receipt){const eventRead=call('focus-server',[{jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'neon_event_context',arguments:{receipt}}}])[0].result;
          const meta=parseKnowledgeResult(eventRead,'neon_event_context');result.eventProbe=!eventRead.isError&&meta?.ranking==='event-state'&&meta.sources.length>0;}
        result.ok=result.ok&&result.eventProbe;
      }
    }
    return result;
  }catch{return result;}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
}
