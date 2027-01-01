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
export function restrictions(input){
  const q=input.trim().replace(/\s+/gu,' ');
  const planOnly=/^(?:\/(?:neon-)?plan\b|(?:составь|подготовь|предложи|разработай|напиши|сделай|создай) план|(?:make|write|create|propose|draft) (?:a |an |the )?plan\b)/iu.test(q);
  const inspectOnly=planOnly||globalVeto(q);
  return {inspectOnly,planOnly,suppressCheckReminder:noChecks.test(q)};
}
