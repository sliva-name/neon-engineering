import {route,report} from './router.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'neon-replay-'));
try{
  const prompt='дублирование';
  for(const [goal,skills] of [['no_skills',[]],['clarify',[]],['diagnose',['neon-debug']],['refactoring',['neon-simplify']],['missing',[]]]){
    const send=(hookEventName,patch={})=>route({conversationId:goal,initialNumSteps:0,lastUserInput:prompt,hookEventName,...patch},dir);
    const pre=i=>(send('PreInvocation',{invocationNum:i}).injectSteps||[]).map(x=>x.systemMessage.metadata);
    assert.deepEqual(pre(0).map(x=>x.moduleId),['intent-request']);
    if(goal!=='missing')send('PostToolUse',{toolCall:{name:'mcp_neon-engineering_focus_neon_intent',args:{goal,skills,mode:'inspect',scope:'local'}}});
    send('PostToolUse',{toolCall:{name:'read_file',args:{Path:'query.sql'}}});
    const received=[...new Set([1,2,3,4].flatMap(pre).filter(x=>x.skill).map(x=>x.skill))];
    assert.deepEqual(received,skills);
    console.log(JSON.stringify({simulation:goal,received}));
  }
  assert.equal(report(dir).length,5);
}finally{fs.rmSync(dir,{recursive:true,force:true});}
