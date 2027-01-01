import fs from 'node:fs';

const profiles = {
  compact:  {perInvocation:850,  perConversation:4800,  maxModules:5, reserve:950,  fullSkills:0},
  balanced: {perInvocation:1400, perConversation:9600,  maxModules:7, reserve:1400, fullSkills:1},
  deep:     {perInvocation:2100, perConversation:40000, maxModules:9, reserve:1800, fullSkills:4}
};
export const profileNames=Object.keys(profiles);
export function limits(name) {
  if(!Object.hasOwn(profiles,name))throw new Error('Unknown profile');
  return Object.freeze({...profiles[name],profile:name,maxEvents:128,finishReserve:240});
}
export function configuredProfile(){
  try {
    const name=process.env.NEON_PROFILE || JSON.parse(fs.readFileSync(new URL('../settings.json',import.meta.url),'utf8')).profile;
    if(Object.hasOwn(profiles,name))return name;
  } catch {}
  return 'balanced';
}
export const estimate = t => Math.ceil(Buffer.byteLength(t,'utf8')/3)+24;
const protectedIds=new Set(['failure-recovery','retry-budget','verify-checkpoint','edit-checkpoint','permissions','read-only','review-verification','tool-output-validation']);
export function allowance(id,budget) {
  return budget.perConversation-(protectedIds.has(id)?budget.finishReserve:budget.reserve);
}

// Companion budget is a bounded rolling allowance, not a lifetime token quota.
// Historical counters are retained for reporting; no assumption about host compaction.
const companionProfiles={compact:{turn:1100,window:8800},balanced:{turn:1900,window:15200},deep:{turn:2800,window:22400}};
export function companionLedger(state,budget){
 const original=companionProfiles[budget.profile]??companionProfiles.balanced,full=(process.env.NEON_PROMPT_MODE??(()=>{try{return JSON.parse(fs.readFileSync(new URL('../settings.json',import.meta.url),'utf8')).promptMode}catch{return 'compact'}})())==='full',config=full&&budget.profile==='deep'?{turn:6200,window:49600}:original,turn=state.turnNo??0;
 const old=state.companionBudget?.rows??[];
 const rows=old.filter(x=>Number.isSafeInteger(x.turn)&&x.turn>turn-8&&x.turn<=turn&&Number.isFinite(x.tokens)&&x.tokens>=0).slice(-8);
 let row=rows.find(x=>x.turn===turn);if(!row){row={turn,tokens:0};rows.push(row);}
 state.companionBudget={rows};
 const used=rows.reduce((n,x)=>n+x.tokens,0);
 return {perTurn:config.turn,windowLimit:config.window,windowTurns:8,turnUsed:row.tokens,windowUsed:used,turnRemaining:Math.max(0,config.turn-row.tokens),windowRemaining:Math.max(0,config.window-used),remaining:Math.max(0,Math.min(config.turn-row.tokens,config.window-used)),row};
}
