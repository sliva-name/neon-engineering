import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {route,report} from '../scripts/router.mjs';
function session(t,q,quality=false){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'scope-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const call=(hookEventName,data)=>route({conversationId:'parent',cwd:'/tmp/sandbox',lastUserInput:q,hookEventName,...data},base,quality);
 const start=text=>{q=text;call('PreInvocation',{invocationNum:0,initialNumSteps:1})};
 start(q);
 const pre=(name,args)=>call('PreToolUse',{toolCall:{name,args}});
 return {start,write:Path=>pre('write_file',{Path}),edit:TargetFile=>pre('edit_file',{TargetFile}),redirect:()=>pre('run_command',{CommandLine:'echo hello > result.txt'}),number:()=>report(base)[0].turn};
}
const bb='[bb system] @thread:review completed: reviewer was read-only. Ничего не трогай.';
test('folder exclusion permits target writes but keeps excluded directory closed',t=>{
 const s=session(t,'Работай в /tmp/sandbox (файлы в /path/to/other-repo не трогай, коммиты не делай). Реализуй фичу и тесты.');
 assert.deepEqual(s.write('src/a.js'),{});assert.deepEqual(s.edit('b.js'),{});
 assert.equal(s.write('/path/to/other-repo/a.js').decision,'deny');
});
test('plan is writable but code and unrelated docs remain blocked',t=>{
 const s=session(t,'Создай план рефакторинга в docs/plan.md',true);
 assert.deepEqual(s.write('/tmp/sandbox/docs/plan.md'),{});assert.deepEqual(s.edit('docs/plan.md'),{});
 for(const p of ['docs/notes.md','src/a.js','../plan.md','plan.md'])assert.equal(s.write(p).decision,'deny');
 assert.equal(s.redirect().decision,'deny');
});
test('parent writable scope survives BB completion',t=>{
 const s=session(t,'Обнови код');s.start(bb);assert.deepEqual(s.redirect(),{});assert.deepEqual(s.edit('a.js'),{});assert.equal(s.number(),1);
});
test('parent read-only survives BB completion without quoted restrictions',t=>{
 const s=session(t,'Только анализ, ничего не трогай.');s.start('[bb system] @thread:child completed: done');
 assert.equal(s.redirect().decision,'deny');assert.equal(s.write('a.js').decision,'deny');
});
test('quoted reports and code samples are not global vetoes',t=>{
 for(const q of ['Ошибка «read-only». Внеси правку','Исправь "read-only" в UI','Лог: `read-only`. Обнови код','> read-only\nИсправь ошибку','Пример:\n```\nread-only\n```\nИзмени код'])assert.deepEqual(session(t,q).write('a.js'),{},q);
});
test('default plan, named deliverable and explicit veto',t=>{
 assert.deepEqual(session(t,'Составь план рефакторинга').write('PLAN.md'),{});
 assert.deepEqual(session(t,'Напиши план в `docs/roadmap.md`').write('docs/roadmap.md'),{});
 for(const q of ['Составь план, ничего не трогай.','Создай план без изменений','Составь план в чате','Read-only. Создай план','Составь план, не записывай файлы'])assert.equal(session(t,q).write('PLAN.md').decision,'deny',q);
});
test('scoped veto never swallows an independent global directive',t=>{
 for(const q of ['Файлы в /tmp/a не трогай, ничего не меняй.','В логах «read-only». Не меняй файлы.','Только анализ.','Не трогай, просто изучи.','Файлы не трогай.'])assert.equal(session(t,q).write('a.js').decision,'deny',q);
});

test('quoted path with spaces and sibling prefix',t=>{
 const s=session(t,'Файлы в «/tmp/example folder» не трогай, измени соседний проект.');
 assert.equal(s.edit('/tmp/example folder/app.js').decision,'deny');
 assert.deepEqual(s.write('/tmp/example folder2/app.js'),{});
 assert.deepEqual(session(t,'Напиши план в "docs/my plan.md"').write('docs/my plan.md'),{});
});
test('quality preflight still applies independently after local exclusions',t=>{
 const s=session(t,'Файлы в /tmp/other не трогай, реализуй фичу и тесты.',true);
 assert.match(s.write('src/a.js').reason,/before implementation/);
 assert.deepEqual(s.write('tests/a.test.js'),{});
});
