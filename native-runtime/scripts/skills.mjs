import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Only installed, enumerated plugin files can become instructions. Never read a tool-supplied path.
const root = fileURLToPath(new URL('../skills/', import.meta.url));
// A universal policy is separate from specialist IDs and their completion status.
export const baseline={name:'neon-scope',module:'task-scope'};
export const skills = [
  ['triage','triage','triage'], ['architecture','arch-review','architecture-review'],
  ['review','review','review'], ['security','security','security-review'],
  ['debug','debug','debugging'], ['plan','plan','planning'],
  ['simplify','refactor','refactor'], ['performance','performance','performance'],
  ['db','database','database'], ['api','api','api'], ['ui','ui','ui'],
  ['verify','verify','test-strategy'], ['config','configuration','configuration'],
  ['release','release','release'], ['research','research','research'],
  ['context','context','context-management'], ['workflow','automation','automation']
].map(([key,tag,module]) => ({name:'neon-'+key,tag,module}));
export const byModule = new Map(skills.map(s=>[s.module,s]));
export function localBody(skill) {
  const dir=path.join(root,skill.name), file=path.join(dir,'SKILL.md');
  if (fs.lstatSync(root).isSymbolicLink() || fs.lstatSync(dir).isSymbolicLink() || !fs.lstatSync(file).isFile()) return null;
  const source=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
  const end=source.indexOf('\n---\n',4);
  if(!source.startsWith('---\n') || end<0 || !source.slice(4,end).split('\n').includes('name: '+skill.name))return null;
  return source.slice(end+5).trim() || null;
}
export function readSkill(file) {
  if(typeof file!=='string')return;
  const normalized=file.replaceAll('\\','/');
  return skills.find(s=>normalized===path.join(root,s.name,'SKILL.md').replaceAll('\\','/'))?.name;
}
