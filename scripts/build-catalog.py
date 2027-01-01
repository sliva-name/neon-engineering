#!/usr/bin/env python3
"""Build a traceable inventory from a checked-out public catalog. This does not import prompt bodies."""
import argparse, csv, hashlib, json, re
from collections import Counter
from pathlib import Path
BASE = Path(__file__).resolve().parents[1]
GROUPS = ('agent-prompt', 'system-prompt', 'system-reminder', 'tool-description', 'tool-parameter', 'skill', 'data')
# These are source-specific facilities, not engineering instructions to give Neon.
NATIVE_ONLY = re.compile(r'^(?:artifact|claude (?:code|tag|approvals|desktop|in chrome|api)|steward|mcp events|mcpevents|codehost|sdk|cowork|managed agent|voice|teleport|self[- ]?cron|mobile|channel|o(?:auth|tel)|opentelemetry|usage limit|rate limit|billing|subscription|account|onboarding|insights|session title|coding session title|rename auto|feedback|workspace picker|marketplace|attached machine|linked (?:mac|computer)|attached image|app reply|cloud container|cloud session|cloud child|chapter marking|send.to.project|voice call|sidebar plan|selectedelements|switchmodel|token usage|prompt suggestion|buddy pet|status.line|model changed|brief mode|language preference|emoji avoidance|pronouns|output style|original games|feedback|external relay|queued messages|queued notifications|desktop model|project upload|file send|email file|sendusermessage|read app message|look up a previously|attached file notice|diskless|slack|send to existing|project relay|staged file|malformed attachment|file reference|workspace picker|attached project|inherited context in the current folder|plan sent to ultraplan|ultraplan|app task list|attachment refusal|session title)', re.I)
SCHEMA = re.compile(r'\b(?:event schema|control request|wire contract|named (?:object )?field|settings? field|setting description|output schema|protocol field|schema description|parameter definition)\b',re.I)

def build(source, commit):
    mods=json.loads((BASE/'modules/library.json').read_text())
    patterns=[(m['id'],re.compile(m['sourcePattern'],re.I)) for m in mods]
    curated=json.loads((BASE/'catalog/curated-families.json').read_text())
    known={m['id'] for m in mods}
    assert all(set(v)<=known for v in curated['mapped'].values())
    files=sorted((source/'system-prompts').glob('*.md'))
    if not files: raise SystemExit('No source prompt pages')
    rows=[]
    for f in files:
        raw=f.read_bytes(); text=raw.decode('utf-8')
        meta=text.split('-->',1)[0]
        name=re.search(r'^name:\s*(.+)$',meta,re.M)
        desc=re.search(r'^description:\s*(.+)$',meta,re.M)
        version=re.search(r'^ccVersion:\s*(.+)$',meta,re.M)
        title=name.group(1).strip('"') if name else f.stem
        title=title.split(':',1)[-1].strip()
        summary=desc.group(1).strip('"') if desc else ''
        category=next((x for x in GROUPS if f.name.startswith(x+'-')),'unknown')
        # Automatic candidate selection by title/description. Metadata is never injected as instructions.
        candidates=[]
        for mid,p in patterns:
            if p.search(title): candidates.append((mid,2))
            elif p.search(summary): candidates.append((mid,1))
        candidates.sort(key=lambda t:(-t[1],t[0]))
        matches=[mid for mid,_ in candidates[:4]]
        if category=='data':
            disposition='reference_only'; reason='Reference/settings material; never a direct runtime instruction.'; matches=[]
        elif NATIVE_ONLY.search(title) or SCHEMA.search(title):
            disposition='platform_specific'; reason='Source-harness integration or schema; do not inject into Neon.'; matches=[]
        elif category in ('tool-description','tool-parameter'):
            disposition='native_tool_adapter'; reason='Antigravity owns tool schema; mapped only to independent tool-behavior guidance.' if matches else 'Use documented Antigravity tool schema, not this foreign definition.'
        elif matches:
            disposition='mapped_candidate'; reason='Automatic thematic mapping to original modules; per-page semantic equivalence not certified.'
        else:
            disposition='manual_review'; reason='No sufficiently clear mapping from metadata; excluded from runtime pending review.'
        key=f.stem[len(category)+1:]
        if key in curated['mapped'] and category not in ('data','tool-description','tool-parameter'):
            disposition='curated_candidate'; matches=curated['mapped'][key]; reason='Explicit thematic adaptation decision; runtime uses original module, not source wording.'
        elif key in curated['excluded'] and category not in ('data','tool-description','tool-parameter'):
            disposition='platform_specific'; matches=[]; reason='Explicitly excluded source-specific UI, session, or integration behavior.'
        rows.append(dict(path='system-prompts/'+f.name,kind=category,source_version=version.group(1).strip('"') if version else '',sha256=hashlib.sha256(raw).hexdigest(),disposition=disposition,modules=matches,reason=reason))
    counts=dict(sorted(Counter(x['disposition'] for x in rows).items()))
    groups=dict(sorted(Counter(x['kind'] for x in rows).items()))
    by_mod=dict(sorted(Counter(m for x in rows for m in x['modules']).items()))
    report=dict(source='https://github.com/Piebald-AI/claude-code-system-prompts',commit=commit,catalog_version='2.1.350',count=len(rows),categories=groups,dispositions=counts,matched_modules=by_mod,method='Automated metadata classification; not a claim of manual review or equivalent behavior. Original source bodies are not shipped.')
    return report, rows

def main():
    p=argparse.ArgumentParser();p.add_argument('source',type=Path);p.add_argument('--commit',required=True);p.add_argument('--expected',type=int,default=2513);args=p.parse_args()
    report,rows=build(args.source,args.commit)
    if len(rows)!=args.expected: raise SystemExit(f'Expected {args.expected} pages, got {len(rows)}')
    target=BASE/'catalog';target.mkdir(exist_ok=True)
    (target/'index.json').write_text(json.dumps({'report':report,'entries':rows},ensure_ascii=False,separators=(',',':'))+'\n')
    (target/'summary.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    with (target/'index.csv').open('w',newline='',encoding='utf-8-sig') as f:
        writer=csv.DictWriter(f,fieldnames=list(rows[0]));writer.writeheader()
        for row in rows: writer.writerow({**row,'modules':' | '.join(row['modules'])})
    print(json.dumps(report,indent=2))
if __name__=='__main__':main()
