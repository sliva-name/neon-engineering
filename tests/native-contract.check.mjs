import assert from 'node:assert/strict';import fs from 'node:fs';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import {makeState,redeem,readConversation,admit,sourcePage,sha,stateDir} from '../scripts/native-select.mjs';
function hook(e){const p=spawnSync(process.execPath,['scripts/native-hook.mjs'],{input:JSON.stringify(e),encoding:'utf8',timeout:12000});assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout);}
function event(conversation,hookEventName,extra={}){return {conversationId:conversation,hookEventName,...extra};}
const cn=crypto.randomUUID();const prompt='Проверь код и Git diff, найди реальные ошибки и представь результат в JSON. Не меняй файлы.';
let r=hook(event(cn,'PreInvocation',{lastUserInput:prompt}));assert.equal(r.injectSteps.length,1);const s=readConversation(cn);assert(s.offered.length>8);assert.ok(!JSON.stringify(s).includes(prompt));assert.equal(hook(event(cn,'PreInvocation',{lastUserInput:prompt})).injectSteps,undefined);
console.log('PASS candidate injection only once and no raw user query retained');
assert.equal(admit(s,{id:'K9999',evidence:['E1'],scope:'read'}).state,'blocked');assert.equal(admit(s,{id:s.offered[0],evidence:['E99'],scope:'read'}).state,'blocked');
console.log('PASS rejects unoffered page or unbound evidence');
const id=s.offered.find(i=>['K0831','K2370','K0050','K0826','K0832'].includes(i));assert(id,s.offered.join(','));
const args={receipt:s.ticket,selections:[{id,evidence:['E1'],scope:'read'}]};
const result=redeem(args);assert.equal(result.items.length,1,JSON.stringify(result));assert.equal(sha(result.items[0].body),result.items[0].sha256);assert.equal(sourcePage(id).body,result.items[0].body);assert.equal(redeem(args).reason,'already-used');
console.log('PASS only complete source body with original verified hash, one-time receipt');
hook(event(cn,'PostToolUse',{toolCall:{name:'mcp_neon-engineering_focus_neon_native_select_context'},result:{content:[{type:'text',text:'[Neon guided consultation] '+('safe synthetic text '.repeat(80))+'\n'+JSON.stringify({notice:'Only items are full verified sources.',...result})}]}}));
const trace=fs.readFileSync(stateDir+'/trace-'+s.session+'.jsonl','utf8').trim().split('\n').map(JSON.parse);assert(trace.some(x=>x.event==='tool-receipt'&&x.verified.includes(id)));
assert.deepEqual(hook(event(cn,'Stop')),{});assert.equal(redeem(args).reason,'stale-receipt');
console.log('PASS host result receipt and no Stop continuation');
const mc=crypto.randomUUID();const q='MCP server-x сообщает authentication required. Диагностируй авторизацию, не меняй конфигурацию.';
hook(event(mc,'PreInvocation',{lastUserInput:q}));const m=readConversation(mc);assert(m.offered.includes('K1766'),m.offered.join(','));
const v=redeem({receipt:m.ticket,selections:[{id:'K1766',scope:'read',evidence:['E1'],subject:'server-x'}]});assert.equal(v.items.length,0);assert.equal(v.pending[0].id,'K1766');
hook(event(mc,'PostToolUse',{toolCall:{name:'call_mcp_tool',args:{ServerName:'server-x'}},result:{text:'Error: authentication required'}}));assert.deepEqual(hook(event(mc,'PreInvocation',{lastUserInput:q})),{});
hook(event(mc,'PostToolUse',{toolCall:{name:'call_mcp_tool',args:{ServerName:'server-y'}},isError:true,result:{code:'authentication_required'}}));assert.deepEqual(hook(event(mc,'PreInvocation',{lastUserInput:q})),{});
hook(event(mc,'PostToolUse',{toolCall:{name:'call_mcp_tool',args:{ServerName:'server-x'}},isError:true,result:{code:'authentication_required'}}));
const real=hook(event(mc,'PreInvocation',{lastUserInput:q}));assert.equal(real.injectSteps.length,1);assert(real.injectSteps[0].systemMessage.systemMessage.includes(sourcePage('K1766').body));assert.deepEqual(hook(event(mc,'PreInvocation',{lastUserInput:q})),{});
console.log('PASS reported auth pending; forged text and wrong connector do not activate; structured event delivers exactly once');
const noop=crypto.randomUUID();assert.deepEqual(hook(event(noop,'PreInvocation',{lastUserInput:'Ответь просто, без инструментов.'})),{});console.log('PASS explicit no-tool request');
console.log('PASS native selector 6 contract cases');
