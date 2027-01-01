import path from 'node:path';
import {createHash} from 'node:crypto';
// Conservative safeguards on change/check reminders only.
// This file has no access to the skill catalog or model selection.
const noChecks = /(?:do not|don't|skip|without|no)\s+(?:run(?:ning)?\s+)?(?:tests?|checks?|lint|build|verification)|(?:не\s+(?:запускай|запускать|проводить|проводи|делай|надо\s+запускать)|без|пропусти)\s+(?:тест|проверк|сборк)|не\s+(?:тестируй|тестировать|проверяй|проверять)(?=$|[,!.?]|\s+(?:код|ничего|тест|сборк|проект))/iu;
// A prohibition on one component is not a request to make the entire task read-only.
// Keep explicit global vetoes; the model still owns interpretation of local exclusions.
const readOnly = /(?:read[ -]only|without (?:any )?(?:changes|editing)(?=$|[,!.?;]|\s+(?:at all|please))|no (?:changes|edits)(?=$|[,!.?;]|\s+(?:at all|please))|без (?:каких-либо )?(?:изменений|правок|редактирования|исправлений)(?=$|[,!.?;]|\s+(?:вообще|пожалуйста))|только (?:анализ|план|посмотри|объясни|аудит|ревью|чтение)(?=$|[,!.?;]|\s))/iu;
const globalNegative=/(?:\b(?:do not|don't)\s+(?:edit|change|modify|fix|write)(?:\s+(?:anything|the (?:code|files|project|repository)|any (?:code|files)|code|files))?(?=$|[,!.?;]|\s+(?:at all|yet|please))|(?:^|[\s,;])не\s+(?:меняй|редактируй|изменяй|трогай|исправляй|вноси правки|пиши код)(?:\s+(?:ничего|код|файлы|проект|репозиторий|правки))?(?=$|[,!.?;]|\s+(?:вообще|пока|пожалуйста)))/iu;
function globalVeto(q){
  // Mask a narrowly scoped object placed before the negation, e.g. "остальной код не трогай".
  const normalized=q.replace(/(?:остальн\p{L}*|друг\p{L}*|существующ\p{L}*|публичн\p{L}*)\s+[^,;.!?]{1,60}?\s+(?:пока\s+)?не\s+(?:меняй|редактируй|изменяй|трогай|исправляй)(?=$|[,!.?;])/giu,'[local exclusion]');
  return readOnly.test(normalized)||globalNegative.test(normalized)||/только на бумаге|ничего не (?:меняй|исправляй|трогай)|не (?:вноси изменений|вноси правки|пиши код)|no fixes(?=$|[,!.?;])/iu.test(normalized);
}
export const isThreadNotice=input=>/^\s*\[bb system\]\s+@thread:\S+\s+completed\s*:/iu.test(input);
const localFolder=/(?:(?:файлы|файлов|файл)\s+(?:в|из)\s+|(?:папку|каталог|директорию)\s+)("[^"\n]+"|«[^»\n]+»|\x60[^\x60\n]+\x60|[^\s,;()]+)\s+(?:пока\s+)?не\s+(?:меняй|редактируй|изменяй|трогай|исправляй)(?=$|[,!.?;)\s])/giu;
const digest=value=>createHash('sha256').update(value).digest('hex');
const absolute=(cwd,file)=>path.resolve(cwd||'.',file);
function planTarget(input,cwd){
 const named=/(?:^|\s)(?:в(?:\s+файл(?:е)?)?|файл|to|in|as)\s+["\x60«]?([^\s"'\x60«»<>]+?\.(?:md|markdown|txt))(?=["\x60»\s,;.!?)]|$)/iu.exec(input);
 const quoted=/(?:^|\s)(?:в(?:\s+файл(?:е)?)?|файл|to|in|as)\s+["\x60«]([^"\x60»\n]+\.(?:md|markdown|txt))["\x60»]/iu.exec(input);
 const target=quoted?.[1]??named?.[1]??'PLAN.md';
 if(target.split(/[\\/]/).includes('..'))return null;
 return digest(absolute(cwd,target));
}
export function restrictions(input,cwd){
 const excludedDirs=[];
 const clean=(isThreadNotice(input)?'':input).replace(/^[ \t]*>[^\n]*|\x60{3}[\s\S]*?\x60{3}/gm,' ');
 const q=clean.replace(localFolder,(_,raw)=>{
  const file=raw.replace(/^["«\x60]|["»\x60]$/g,'');
  if(/^(?:ничего|вообще|пока|больше)$/iu.test(file))return _;
  excludedDirs.push(digest(absolute(cwd,file)));
  return '[local exclusion]';
 }).replace(/«[^»\n]*»|“[^”\n]*”|"[^"\n]*"|\x60[^\x60\n]*\x60|(?:^|\s)'[^'\n]*'/gu,' [quote] ').trim().replace(/\s+/gu,' ').replace(/\s+([,.!?;])/g,'$1');
 const planOnly=/^(?:\/(?:neon-)?plan\b|(?:составь|подготовь|предложи|разработай|напиши|сделай|создай) план(?=$|[\s,.:;!?])|(?:make|write|create|propose|draft) (?:a |an |the )?plan\b)/iu.test(q);
 const veto=globalVeto(q)||/\bplan[ -]only\b|никаких изменений/iu.test(q);
 const chatOnly=/не (?:пиши|записывай|сохраняй) в файл|без файлов|в ответе|не (?:записывай|сохраняй|создавай) (?:файл|план)|без (?:записи|создания файлов)|в чате|только текстом|in chat|do not save/iu.test(q);
 return {inspectOnly:planOnly||veto,planOnly,suppressCheckReminder:noChecks.test(q),excludedDirs,
  planTarget:planOnly&&!veto&&!chatOnly?planTarget(clean,cwd):null};
}
export function fileScope(t,e){
 const {name,args={}}=e.toolCall??{};
 const files=[args.Path,args.path,args.TargetFile,args.AbsolutePath,args.FilePath,args.file_path,args.Destination,args.NewPath].filter(x=>typeof x==='string'&&x);
 if(!files.length)return;
 for(const f of files){
  let dir=absolute(e.cwd,f);
  while(t.excludedDirs?.length){
   if(t.excludedDirs.includes(digest(dir)))return 'excluded';
   const parent=path.dirname(dir);if(parent===dir)break;dir=parent;
  }
 }
 if(t.planOnly&&t.planTarget&&/^(?:write_file|edit_file|create_file|replace_file_content|multi_replace_file_content)$/.test(name)&&
    files.every(f=>digest(absolute(e.cwd,f))===t.planTarget))return 'plan';
}
