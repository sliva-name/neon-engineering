"""Structural and catalog checks; not a substitute for the real Antigravity validator."""
from pathlib import Path
import csv, json, re, hashlib, collections
import yaml
root=Path(__file__).resolve().parents[1]
manifest=json.loads((root/'plugin.json').read_text())
assert manifest['$schema']=='https://antigravity.google/schemas/v1/plugin.json'
assert re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*',manifest['name'])
assert manifest['version']=='0.15.2'
def frontmatter(p):
 text=p.read_text(encoding='utf-8')
 assert text.startswith('---\n'),p
 section,body=text[4:].split('\n---\n',1);result=yaml.safe_load(section)
 assert isinstance(result,dict) and body.strip(),p
 return result
for p in (root/'rules').glob('*.md'):
 if p.name=='AGENTS.md':assert p.read_text().strip();continue
 m=frontmatter(p);assert m['trigger']==('always_on' if p.name=='neon-full-baseline.md' else 'manual')
for p in (root/'skills').glob('*/SKILL.md'):
 m=frontmatter(p);assert m['name']==p.parent.name and m.get('description')
for p in (root/'agents').glob('*.md'):
 m=frontmatter(p);assert m['name']==p.stem and m.get('description')
 assert m['subagent'] is True and m['mainAgent'] is False
 assert m['commandExecutionPolicy']=='off' and m['inheritMcp'] is False
 assert set(m['tools'])=={'read_file','send_message'}
focus=json.loads((root/'mcp_config.json').read_text())['mcpServers']['focus']
assert focus['args']==['${PLUGIN_ROOT}/scripts/focus-server.mjs']
assert set(focus['tools'])=={'neon_intent','neon_status','neon_knowledge_candidates','neon_knowledge_search','neon_knowledge_read','neon_knowledge_raw','neon_knowledge_expand','neon_knowledge_accept','neon_event_context','neon_full_methods'}
assert all(v.get('eager') is (name=='neon_intent') for name,v in focus['tools'].items())
hooks=json.loads((root/'hooks.json').read_text())
for group in hooks.values():
 assert group['enabled'] is True
 for event,handlers in group.items():
  if event=='enabled':continue
  assert event in {'SessionStart','PreInvocation','PreToolUse','PostToolUse','Stop'}
  if event in ('PreToolUse','PostToolUse'):
   for entry in handlers:re.compile(entry['matcher'])
   handlers=[h for entry in handlers for h in entry['hooks']]
  for h in handlers:assert h['type']=='command' and h['command']=='node ./scripts/router.mjs' and 0<h['timeout']<=60
mods=json.loads((root/'modules/library.json').read_text()); byid={m['id'] for m in mods}
assert len(mods)==len(byid)==68
for m in mods:
 assert m['layer'] in {'task','phase','tool','recovery'} and m['when'] and len(m['text'])>50
 re.compile(m['sourcePattern'],re.I)
data=json.loads((root/'catalog/index.json').read_text());rows=data['entries'];rep=data['report']
assert rep['count']==len(rows)==len({r['path'] for r in rows})==2513
assert rep['dispositions']==dict(collections.Counter(r['disposition'] for r in rows))
assert rep['categories']==dict(collections.Counter(r['kind'] for r in rows))
for row in rows:
 assert row['path'].startswith('system-prompts/') and re.fullmatch(r'[a-f0-9]{64}',row['sha256'])
 assert set(row['modules'])<=byid
 if row['disposition'] in ('mapped_candidate','curated_candidate'):assert row['modules']
 if row['disposition'] in ('platform_specific','reference_only'):assert not row['modules']
assert json.loads((root/'catalog/summary.json').read_text())==rep
with (root/'catalog/index.csv').open(encoding='utf-8-sig',newline='') as f:
 csv_rows=list(csv.DictReader(f));assert len(csv_rows)==len(rows) and {r['path'] for r in csv_rows}=={r['path'] for r in rows}
review=json.loads((root/'catalog/full-prompt-review.json').read_text())
audit=json.loads((root/'catalog/compatibility-audit.json').read_text())
assert audit['pages']==len(audit['rows'])==2513
assert not any(r['status'].startswith('requires-') for r in audit['rows'])
assert json.loads((root/'catalog/full-review-queue.json').read_text())['remaining']==0
assert audit['counts']['baseline-reviewed']==len(review['baseline'])==15
assert audit['counts']['dynamic-reviewed']==sum(not x.get('manual') for x in review['dynamic'])==46
assert audit['counts']['manual-reviewed']==sum(bool(x.get('manual')) for x in review['dynamic'])==165
assert set(json.loads((root/'catalog/specialized-scope.json').read_text())['classes'])=={x['id'] for x in review['dynamic'] if x.get('manual')}
import hashlib
semantic=json.loads((root/'catalog/semantic-reviewed-v1.json').read_text())
vectors=(root/'catalog/semantic-reviewed-v1.f32').read_bytes()
assert semantic['manualPages']==165 and semantic['dim']==384 and len(semantic['rows'])==411
assert len(vectors)==len(semantic['rows'])*384*4 and hashlib.sha256(vectors).hexdigest()==semantic['sha256']
assert {r['id'] for r in semantic['rows']}=={x['id'] for x in review['dynamic'] if x.get('manual')}
assert (root/'SOURCE-LICENSE').is_file()
assert len(list((root/'skills').glob('*/SKILL.md')))==18
assert len(list((root/'agents').glob('*.md')))==6
assert not list(root.rglob('system-prompts'))
print('Validated manifest, rules, 18 skills, 6 agents, 5 hooks, 68 modules, 2513 unique catalog entries.')
