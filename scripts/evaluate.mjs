// Score external decisions separately from the gate. No raw titles required.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseIntent} from './intent.mjs';
import {skills} from './skills.mjs';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const labels=read(process.argv[2]||new URL('../validation/history/holdout-061.json',import.meta.url));
const choices=read(process.argv[3]||new URL('../validation/decisions-070.json',import.meta.url));
const decisions=new Map(choices.map(({hash,plan})=>[hash,parseIntent(plan)]));
assert.ok(labels.length>0&&decisions.size===choices.length&&labels.length===choices.length);
const seen=new Set(), misses=[];
let hits=0,previousMisses=0,recovered=0,clarify=0,empty=0,chosen=0;
for(const {hash,expected,delivered} of labels){
  assert.ok(/^[a-f0-9]{64}$/.test(hash)&&!seen.has(hash));
  seen.add(hash);
  const plan=decisions.get(hash);assert.ok(plan,'Missing or invalid plan for '+hash);
  const id='neon-'+expected;
  assert.ok(skills.some(x=>x.name===id));
  const hit=plan.skills.includes(id);
  if(hit)hits++;else misses.push({hash,expected:id,goal:plan.goal,selected:plan.skills});
  if(delivered&&!delivered.includes(expected)){previousMisses++;if(hit)recovered++;}
  chosen+=plan.skills.length;
  if(plan.goal==='clarify')clarify++;
  if(plan.goal==='no_skills')empty++;
}
console.log(JSON.stringify({rows:labels.length,hits,previousMisses,recovered,clarify,empty,chosen,misses},null,2));
