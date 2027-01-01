// A conservative syntax observer. No shell is executed. Do not use this as a
// permission checker or claim that arbitrary unrecognized commands are safe.
export function unwrapCommand(v){let c=typeof v==='string'?v:Array.isArray(v)?v.filter(x=>typeof x==='string').join(' '):'';if(c.length>24000)return c.slice(0,24000);c=c.trim();if(c.startsWith('"')&&c.endsWith('"'))try{const decoded=JSON.parse(c);if(typeof decoded==='string'&&decoded.length<=24000)c=decoded.trim();}catch{};return c;}
function segments(c){if(!c||c.length>=24000||/[\r\n`]|\$\(|\$\{|\$[A-Za-z0-9_]/.test(c))return null;let quote='',start=0,parts=[];for(let i=0;i<c.length;i++){const ch=c[i];if(quote){if(ch==='\\'&&quote==='"'){i++;continue;}if(ch===quote)quote='';continue;}if(ch==='"'||ch==="'"){quote=ch;continue;}if(ch==='\\')return null;if((ch==='&'&&c[i+1]==='&')||ch==='|'&&c[i+1]!=='|'){const p=c.slice(start,i).trim();if(!p||parts.length>=23)return null;parts.push({text:p,pipeNext:ch==='|'});if(ch==='&')i++;start=i+1;continue;}if(/[;&|<>#()]/.test(ch))return null;}if(quote)return null;const p=c.slice(start).trim();if(!p)return null;parts.push({text:p,pipeNext:false});return parts;}
const normalizeGit=c=>c.replace(/^git(?:\s+-C\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|]+))+\s+/i,'git ');
function metricsGet(c){const args=c.match(/"[^"\r\n]*"|'[^'\r\n]*'|[^\s]+/g)??[];let urls=0;
 for(let i=1;i<args.length;i++){const a=args[i].replace(/^(["'])(.*)\1$/,'$2');if(/^(?:-[fsS]+|--silent|--show-error|--fail)$/.test(a))continue;
  if(/^(?:--max-time|--connect-timeout|-m)$/.test(a)){if(!/^\d+(?:\.\d+)?$/.test(args[++i]??''))return false;continue;}
  if(/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/metrics$/i.test(a)){urls++;continue;}
  return false;
 }return urls===1;
}
function safeKind(raw){const c=normalizeGit(raw);if(/(?:^|\s)(?:--output(?:=|\s)|--output-file(?:=|\s)|--exec(?:=|\s)|--ext-diff\b|--textconv\b|--pre(?:=|\s)|--pre-glob(?:=|\s)|--replace(?:=|\s)|-o(?:\s|$)|-exec\b|-delete\b|--files-with-matches\s+--replace)/i.test(c))return null;
 if(/^git\s+(?:status|diff|show|log|grep|ls-files|rev-parse|branch\s+--show-current)\b/i.test(c))return 'repo';
 if(/^(?:cat|rg|grep|head|tail|ls|cut|wc|sort|uniq|pwd)(?:\s|$)/i.test(c))return /^(?:cat|rg|grep|ls)\b/i.test(c)?'repo':'filter';
 if(/^sed\s+-n\s+(?:'\d+(?:,\d+)?p'|"\d+(?:,\d+)?p"|\d+(?:,\d+)?p)\s+/.test(c))return 'repo';
 if(/^cd\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s]+)$/.test(c)||/^(?:echo|printf)(?:\s|$)/.test(c))return 'aux';
 // Only local, explicit GET to a metrics endpoint. Deny options that can
 // send data, follow redirects, select a method or write files.
 if(/^curl(?:\s|$)/.test(c)&&metricsGet(c))return 'metrics';
 return null;
}
export function inspectShell(c){const parts=segments(c);if(!parts)return {repo:false,metrics:false};const all=parts.map(x=>safeKind(x.text));if(all.some(x=>x===null))return {repo:false,metrics:false};return {repo:all.some((x,i)=>x==='repo'&&(i===0||!parts[i-1].pipeNext)),metrics:all.some((x,i)=>x==='metrics'&&(i===0||!parts[i-1].pipeNext))};}
export function metricSamples(text){return /^\s*[A-Za-z_:][A-Za-z0-9_:]*_[A-Za-z0-9_:]+(?:\{[^\r\n]*\})?\s+(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|NaN|[+-]Inf)(?:\s+\d+)?\s*$/m.test(text);}
