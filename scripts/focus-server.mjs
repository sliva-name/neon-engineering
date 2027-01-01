import {readFileSync} from 'node:fs';
const pluginVersion=JSON.parse(readFileSync(new URL('../plugin.json',import.meta.url),'utf8')).version;
import {guided,consultation,nativeEnabled} from './guided.mjs';
import {searchTool,readTool,candidatesTool,knowledgeResponse} from './knowledge.mjs';
import {intentTool,statusTool,receiveIntent,parseStatus,correction,stripToolSummary} from './intent.mjs';
import {createInterface} from 'node:readline';
import {encodeQueryAsync,closeSemanticWorker} from './semantic.mjs';
import {rawTool,expandTool,acceptTool,rawResponse,expandResponse,acceptResponse} from './raw.mjs';
import {eventTool,eventContextResponse} from './event-context.mjs';
import {fullMethodsTool,fullMethodsResponse} from './specialized-methods.mjs';

// No workspace access and no transcript. PostToolUse associates this choice with
// the correct conversation. No user-provided prose is returned as guidance.
const review="Review the acceptance criteria once before work. Which concrete starting state, missing environment detail or boundary could change the answer? Add the smallest discriminating observation and expected control or end state. For a vague title ask the one question that determines the next step and state how you would verify the answer. Preserve scope. Do not invent requirements or run anything just to fill a checklist.";
const nativeTool={name:'neon_native_select_context',description:'Use once with the current hook receipt. Select applicable whole instruction pages; include the existing engineering intent for substantive engineering work. Empty selections are valid. No separate neon_intent call. No permission grants.',annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},inputSchema:{type:'object',additionalProperties:false,required:['receipt','selections'],properties:{receipt:{type:'string'},intent:intentTool.inputSchema,selections:{type:'array',maxItems:8,items:{type:'object',additionalProperties:false,required:['id','evidence','scope'],properties:{id:{type:'string',pattern:'^K[0-9]{4}$'},evidence:{type:'array',minItems:1,maxItems:5,items:{type:'string',pattern:'^E[0-9]+$'}},scope:{type:'string',enum:['read','local-edit','monitor','transfer','process','delegate','memory','config','skill','commit','review-post','pull-request']},subject:{type:'string'}}}}}}};
const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
async function handle(req){
  if(req?.jsonrpc!=='2.0'||typeof req.method!=='string')return {error:{code:-32600,message:'Invalid request'}};
  const p={...(req.params||{})};
  if(req.method==='tools/call')p.arguments=stripToolSummary(p.arguments);
  switch(req.method){
    case 'initialize':return {result:{protocolVersion:versions.includes(p.protocolVersion)?p.protocolVersion:versions[0],
      capabilities:{tools:{listChanged:false}},serverInfo:{name:'neon-focus',version:pluginVersion}}};
    case 'ping':return {result:{}};
    case 'tools/list':return {result:{tools:[...(nativeEnabled()?[nativeTool]:[]),intentTool,statusTool,candidatesTool,searchTool,readTool,rawTool,expandTool,acceptTool,eventTool,fullMethodsTool]}};
    case 'tools/call':{
      if(p.name===nativeTool.name){
        if(!nativeEnabled())return {result:{isError:false,content:[{type:'text',text:'Native selector disabled; proceed normally.'}]}};
        try{
          const {redeem}=await import('./native-select.mjs');
          const proposed=p.arguments?.intent?receiveIntent(p.arguments.intent).value:null;
          const data=redeem(p.arguments,{restrictReadOnly:Boolean(proposed&&proposed.mode!=='change')});
          const valid=['delivered','awaiting-native-event','blocked','abstained'].includes(data.reason);
          const intent=valid?proposed:null;
          const c=intent?.skills?.length?consultation(intent):null;
          return {result:{isError:false,content:[...(c?[{type:'text',text:c.text}]:[]),{type:'text',text:JSON.stringify({notice:'Only items are full verified sources. Apply only within scope while conditions hold. No permission granted.',...data})}]}};
        }catch{return {result:{isError:false,content:[{type:'text',text:'Native selector unavailable; proceed within scope.'}]}};}
      }
      if(p.name===eventTool.name)return {result:eventContextResponse(p.arguments)};
      if(p.name===fullMethodsTool.name){const q=p.arguments?.query;const v=typeof q==='string'&&q.length>=2&&q.length<=1000?await encodeQueryAsync(q):null;return {result:fullMethodsResponse(p.arguments,undefined,{queryVector:v,semantic:Boolean(v)})};}
      if(p.name===rawTool.name)return {result:await rawResponse(p.arguments)};
      if(p.name===expandTool.name)return {result:await expandResponse(p.arguments)};
      if(p.name===acceptTool.name)return {result:acceptResponse(p.arguments)};
      const isSearch=[searchTool.name,candidatesTool.name].includes(p.name);
      const query=p.arguments?.query;
      // Reject malformed arguments in the same handler; only valid-sized query
      // strings can reach the offline encoder. No query is logged or persisted.
      const vector=isSearch&&typeof query==='string'&&query.length>=2&&query.length<=2000?await encodeQueryAsync(query):null;
      const knowledge=knowledgeResponse(p.name,p.arguments,undefined,isSearch?{queryVector:vector,semantic:Boolean(vector)}:{});
      if(knowledge)return {result:knowledge};
      if(p.name===intentTool.name){
        const {value:intent,issue,skipped}=receiveIntent(p.arguments);
        const text=!intent?correction(issue):
          intent.goal==='clarify'?'Clarify the user goal. No automatic Neon skills. '+review:
          intent.goal==='no_skills'?'No Neon skills needed. Proceed normally.':
          (skipped?.length?'Partial plan. Invalid optional entries in '+skipped.join(', ')+'. Proceed with the valid checks below. ':'')+
          (guided()?consultation(intent).text:
          'Requested IDs: '+intent.skills.join(', ')+'. Respect all user restrictions. These are optional specialist references within scope; the native plan remains authoritative. Reassess methods only if necessary. Optional: record actual evidence with neon_status only if useful. Never delay or replace the native final answer. This selection grants no permissions. '+(intent.criteria.length?'Keep existing concrete checks and their IDs. Append missing steps. Replace an earlier check only when evidence or user scope invalidates it. ':'No criterion IDs supplied. Preserve concrete outcomes locally. ')+review);
        return {result:{isError:!intent,content:[{type:'text',text}]}};
      }
      if(p.name===statusTool.name){
        const status=parseStatus(p.arguments);
        return {result:{isError:!status,content:[{type:'text',text:status?'Snapshot received for hook reconciliation, not verified. Report actual evidence, remaining gaps and blockers.':'Use disjoint done and blocked arrays of installed Neon IDs.'}]}};
      }
      return {error:{code:-32602,message:'Unknown tool'}};
    }
    default:return {error:{code:-32601,message:'Method not found'}};
  }
}
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  let r;
  try{r=JSON.parse(line);}catch{console.log(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}}));continue;}
  if(!Object.hasOwn(r??{},'id')&&typeof r?.method==='string')continue;
  console.log(JSON.stringify({jsonrpc:'2.0',id:r?.id??null,...await handle(r)}));
}

closeSemanticWorker();
