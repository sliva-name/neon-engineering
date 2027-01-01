// Reviewed contextual full pages are only an opt-in native catalog, not
// automatic prompt injection or an ordinary MCP search expansion.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
import {commit} from './knowledge.mjs';
const pluginRoot=fileURLToPath(new URL('../',import.meta.url));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const allowedScope=new Set(['read','local-edit','transfer','config','delegate','monitor','skill','memory','process','commit','push','review','publish','pull-request']);
export function contextualCatalog(root=pluginRoot){
 const data=JSON.parse(fs.readFileSync(path.join(root,'catalog/native-contextual-recipes.json'),'utf8'));
 if(data.schema!==1||data.commit!==commit||!Array.isArray(data.groups)||!Array.isArray(data.entries)||data.entries.length>1500)throw Error('invalid contextual catalog');
 const entries=new Map();
 for(const x of data.entries){
  if(!/^K[0-9]{4}$/.test(x.id)||entries.has(x.id)||!validHash(x.sourceSha256)||!validHash(x.sourceBodySha256)||!validHash(x.adaptedSha256)||!allowedScope.has(x.scopeClass)||typeof x.group!=='string'||!x.group||typeof x.positiveCondition!=='string'||!x.positiveCondition.trim()||typeof x.negativeCondition!=='string'||!x.negativeCondition.trim()||!Array.isArray(x.edits)||x.edits.some(e=>!Array.isArray(e)||e.length!==2||typeof e[0]!=='string'||!e[0]||typeof e[1]!=='string'))throw Error('invalid contextual recipe '+x.id);
  entries.set(x.id,x);
 }
 const seen=new Set(),names=new Set();
 for(const g of data.groups){
  if(!/^neon-original-context-[a-z0-9-]+$/.test(g.name)||names.has(g.name)||!allowedScope.has(g.scope)||!Array.isArray(g.ids)||!g.ids.length||!Array.isArray(g.groups))throw Error('invalid contextual group');
  names.add(g.name);
  for(const id of g.ids){const x=entries.get(id);if(!x||seen.has(id)||x.scopeClass!==g.scope||!g.groups.includes(x.group))throw Error('invalid contextual membership '+id);seen.add(id);}
 }
 if(seen.size!==entries.size)throw Error('missing contextual member');
 return {groups:data.groups,entries};
}
export function renderContextual(x,base,root=pluginRoot){
 const index=JSON.parse(fs.readFileSync(path.join(root,'catalog/index.json'),'utf8'));
 const e=index.entries[Number(x.id.slice(1))-1];if(!e||e.sha256!==x.sourceSha256)throw Error('contextual source mismatch '+x.id);
 const dir=path.join(base,'system-prompts'),file=path.join(base,e.path);
 if(fs.lstatSync(base).isSymbolicLink()||fs.lstatSync(dir).isSymbolicLink()||!path.resolve(file).startsWith(path.resolve(dir)+path.sep))throw Error('invalid contextual source path');
 const st=fs.lstatSync(file);if(!st.isFile()||st.size>200000)throw Error('invalid contextual source');
 const raw=fs.readFileSync(file);
 let body=raw.toString('utf8').replace(/^<!--\s*\n[\s\S]*?\n-->\s*/,'').trim();
 if(sha(raw)!==x.sourceSha256||sha(body)!==x.sourceBodySha256)throw Error('contextual source checksum');
 for(const [before,after] of x.edits){if(body.split(before).length!==2)throw Error('stale contextual edit '+x.id);body=body.replace(before,after);}
 if(body.includes('${')||sha(body)!==x.adaptedSha256)throw Error('contextual body mismatch '+x.id);
 return {id:x.id,body,sha256:x.adaptedSha256,originalSha256:x.sourceSha256,reason:x.positiveCondition,negative:x.negativeCondition,group:x.group,layer:'contextual'};
}
