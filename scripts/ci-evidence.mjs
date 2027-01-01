// Bounded, evidence-based CI diagnostics; never execute or persist input text.
// A signature is evidence only when associated with a matching check command.
const clean=s=>String(s??'').replace(/\x1b\[[0-9;]*m/g,'');
const limit=s=>typeof s==='string'?(s.length>48000?s.slice(0,24000)+'\n'+s.slice(-24000):s):'';
export function isCheckInformation(command){
 if(/\s(?:--help|-h|--version|--collect-only|--co|--dry-run)(?:\s|$)/i.test(command)||/^go\s+test\b.*\s-list(?:[=\s]|$)/i.test(command))return true;
 if(!/\s-v(?:\s|$)/i.test(command))return false;
 // -v is verbose for these test commands; for other commands retain fail-closed.
 return !/^(?:go\s+test\b|pytest\b|python3?(?:\s+-[Bq])*\s+-m\s+(?:pytest|unittest)\b|(?:phpunit|jest|vitest)\b|cargo\s+test\b)/i.test(command);
}
export function checkFamily(command){
 if(isCheckInformation(command))return null;
 if(/^(?:php\s+)?(?:\.\/)?vendor\/bin\/pint\b.*(?:^|\s)--test(?:\s|$)/i.test(command))return 'pint';
 if(/^make\s+(?:ci|coverage|test|check|lint)(?:\s|$)/i.test(command)&&!/\s(?:--dry-run|--just-print|--question|-n|-q)(?:\s|$)/i.test(command))return 'make';
 if(/^go\s+test(?:\s|$)/i.test(command))return 'go-test';
 if(/^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:lint|typecheck|type-check|build)(?:\s|$)|(?:ruff|eslint|tsc)\b)/i.test(command))return 'static';
 if(/^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|(?:pytest|vitest|jest|phpunit)\b|python3?(?:\s+-[Bq])*\s+-m\s+(?:pytest|unittest)\b|node\s+--test\b|cargo\s+test\b|composer\s+test\b|dotnet\s+test\b)/i.test(command))return 'test';
 return null;
}
export function ciDiagnosis(family,raw){
 if(!family)return null;
 const s=clean(limit(raw));
 // A failed assertion and a coverage shortfall are different causes. Require
 // the explicit gate failure plus a numerically unmet threshold.
 const cov=/^\s*(?:total\s+)?Coverage:\s*(\d+(?:\.\d+)?)%\s*\(min\s+(\d+(?:\.\d+)?)%\)/im.exec(s);
 const gate=/^\s*Coverage below\s+(\d+(?:\.\d+)?)%/im.exec(s);
 if(['make','go-test','test'].includes(family)&&cov&&gate&&+cov[1]<+cov[2]&&+cov[2]<=100&&+gate[1]===+cov[2])return 'coverage';
 if((family==='pint'||family==='make')&&/^\s*FAIL\s+[^\r\n]*\b[1-9]\d*\s+style issues?\b/im.test(s))return 'style';
 if(['make','go-test','test','static'].includes(family)&&/(?:^\s*--- FAIL:|^\s*not ok\s+\d+\b|^\s*FAILED\s+\S+::|^\s*Tests:\s+[^\r\n]*[1-9]\d*\s+failed\b|^\s*FAIL\s+\S+\s+\d+(?:\.\d+)?s\s*$)/im.test(s))return 'tests';
 if(['make','go-test','test','static'].includes(family)&&/(?:^\s*FAIL\s+\S+\s+\[build failed\]|^\s*error\[E\d+\]:|^\S+\(\d+,\d+\):\s*error TS\d+:|^\S+\.go:\d+:\d+:\s*(?:undefined:|cannot use|syntax error|imported and not used))/im.test(s))return 'build';
 if(/(?:^\s*(?:make(?:\[\d+\])?:\s*)?[^\r\n]*:\s*command not found\s*$|^\s*(?:Error:\s*)?(?:dial tcp[^\r\n]*: connect: connection refused|connection refused|could not connect to server|no such host)\b|^\s*Error:\s*Cannot find module\b)/im.test(s))return 'environment';
 return null;
}
// Pasted shell transcripts are reported historical evidence, not executed tools.
// Require a command boundary plus a recognizable check and diagnostic signature.
// The caller passes the same conservative shell parser used for live checks.
export function reportedCi(input,resolve){
 const s=clean(limit(input)),lines=s.split(/\r?\n/);const rows=[];let current=null,body=[];
 const flush=()=>{if(current){const kind=ciDiagnosis(current.family,body.join('\n'));if(kind&&!rows.some(x=>x.kind===kind&&x.family===current.family))rows.push({kind,family:current.family,fingerprint:current.fingerprint});}body=[];};
 for(const line of lines){const match=/^\s*\$\s+(.+)$/.exec(line);if(match){flush();current=resolve(match[1]);}else if(current)body.push(line);}
 flush();return rows.slice(0,8);
}
