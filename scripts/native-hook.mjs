import {isThreadNotice} from './limits.mjs';
import {nativeEnabled} from './guided.mjs';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
let raw='';for await(const chunk of process.stdin)raw+=chunk;
const emit=(s)=>process.stdout.write(JSON.stringify(s)+'\n');
try{
 if(!nativeEnabled()){emit({});process.exit(0);}
 const e=JSON.parse(raw);const type=e.hookEventName??e.hook_event_name;const conversation=e.conversationId??e.session_id;
 if(type==='PreInvocation'&&isThreadNotice(e.lastUserInput??'')){emit({});process.exit(0);}
 if(typeof conversation!=='string'||!conversation||e.rootConversationId&&e.rootConversationId!==conversation){emit({});process.exit(0);}
 const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
 const dir=process.env.NEON_NATIVE_STATE_DIR||path.join(os.homedir(),'.gemini','config','neon-engineering-native-state');
 let previous=null;try{previous=JSON.parse(fs.readFileSync(path.join(dir,'s-'+hash(conversation)+'.json'),'utf8'));}catch{}
 if(type==='PreInvocation'&&previous&&!previous.finished&&previous.inputHash===hash(e.lastUserInput??'')&&!previous.pending?.length){emit({});process.exit(0);}
 if(type!=='PreInvocation'&&!previous){emit({});process.exit(0);}
 const {makeState,readConversation,saveConversation,logEvent,sourcePage,sha}=await import('./native-select.mjs');
 let s=readConversation(conversation);
 if(type==='SessionStart'){if(s&&!s.finished){s.finished=true;saveConversation(s);}emit({});}
 else if(type==='PreInvocation'){
  const input=e.lastUserInput??'';if(!input){emit({});}
  else if(!s||s.finished||s.inputHash!==sha(input)){
   const q=makeState(conversation,input,s);emit(q.packet?{injectSteps:[{systemMessage:{systemMessage:q.packet}}]}:{});
  }else{
   const fresh=[];for(const p of s.pending??[]){
    if(!p.subject||!p.requires.every(k=>s.observed[k+'\0'+p.subject]===true))continue;
    const page=sourcePage(p.id);if(!page||s.delivered.some(x=>x.id===p.id))continue;
    fresh.push(page);
   }
   if(fresh.length){s.pending=s.pending.filter(p=>!fresh.some(x=>x.id===p.id));s.delivered.push(...fresh.map(x=>({id:x.id,sha256:x.sha256})));saveConversation(s);logEvent(s,'event-delivery',{ids:fresh.map(x=>({id:x.id,sha256:x.sha256}))});emit({injectSteps:fresh.map(p=>({systemMessage:{systemMessage:'[Neon native verified event | '+p.id+' | '+p.sha256+'] Apply only while the matching current event holds. No permission granted.\n'+p.body}}))});}
   else emit({});
  }
 }else if(type==='PostToolUse'&&s&&!s.finished){
  const t=e.toolCall??{},r=e.result&&typeof e.result==='object'?e.result:{};const name=t.name??'';
  if(name.includes('neon_native_select_context')||(name==='call_mcp_tool'&&/^neon[-_]engineering_focus$/.test(String(t.args?.ServerName??'').replace(/^\"|\"$/g,''))&&String(t.args?.ToolName??'').replace(/^\"|\"$/g,'')==='neon_native_select_context')){
   // Verify that the result still contains the exact delivered source bodies.
   const inspect=(x,depth=0)=>{if(depth>10||!x)return [];if(typeof x==='string'){try{const y=JSON.parse(x);return inspect(y,depth+1);}catch{const pos=x.indexOf('{\"notice\"');if(pos>=0&&x.length<100000)try{return inspect(JSON.parse(x.slice(pos)),depth+1);}catch{}return [];}}if(Array.isArray(x))return x.flatMap(z=>inspect(z,depth+1));if(x.id&&x.sha256&&typeof x.body==='string')return [x];return Object.values(x).flatMap(z=>inspect(z,depth+1));};
   const verified=inspect(e.result).filter(p=>s.delivered.some(x=>x.id===p.id&&x.sha256===p.sha256)&&sha(p.body)===p.sha256).map(p=>p.id);
   logEvent(s,'tool-receipt',{verified:[...new Set(verified)],delivered:s.delivered.map(x=>x.id)});
  }else if(name==='call_mcp_tool'&&typeof t.args?.ServerName==='string'){
   const subject=t.args.ServerName;const error=e.isError===true||typeof e.error==='string'&&e.error.length>0;
   if(error&&['authentication_required','unauthorized','invalid_grant'].includes(r.code)){s.observed['host.mcp-authentication\0'+subject]=true;s.observed['host.mcp-connection-failed\0'+subject]=false;}
   else if(error&&r.code==='connection_failed')s.observed['host.mcp-connection-failed\0'+subject]=true;
   else if(!error&&(e.success===true||r.success===true)){s.observed['host.mcp-authentication\0'+subject]=false;s.observed['host.mcp-connection-failed\0'+subject]=false;}
   saveConversation(s);
  }
  emit({});
 }else if(type==='Stop'&&s){s.finished=true;saveConversation(s);logEvent(s,'completed',{spent:s.spent,delivered:s.delivered.map(x=>x.id),pending:s.pending.map(x=>x.id)});emit({});}
 else emit({});
}catch(err){process.stderr.write('Native selector hook fail-open: '+err.constructor.name+'\n');emit({});}
