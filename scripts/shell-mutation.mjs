// Bounded static observation, NOT a shell interpreter or security sandbox.
// Unknown/dynamic grammar is not classified as a proven mutation or as safe.
// In particular an fd duplication (2>&1) is not a filesystem write.
const mutate=/^(?:apply_patch|rm|mv|cp|touch|mkdir|rmdir|install|truncate|unlink|chmod|chown)$/i;
const gitWrite=/^(?:commit|merge|rebase|reset|clean|switch|checkout|apply|cherry-pick|revert|add|rm|mv|stash|restore|push)$/i;
function tokenize(c){
 if(!c||c.length>=24000||/\0/.test(c))return null;
 const tokens=[];let word='',started=false,quote='',dynamic=false;
 const flush=()=>{if(started){tokens.push({type:'word',value:word,dynamic});word='';started=false;dynamic=false;}};
 const emit=(type,value)=>{flush();tokens.push({type,value});};
 for(let i=0;i<c.length;i++){
  const ch=c[i],next=c[i+1];
  if(quote){
   if(ch===quote){quote='';continue;}
   if(quote==='"'&&ch==='\\'&&i+1<c.length){word+=c[++i];continue;}
   if(quote==='"'&&(ch==='\x60'||ch==='$'&&next==='('))return tokens;
   if(quote==='"'&&ch==='$')dynamic=true;
   word+=ch;continue;
  }
  if(ch==="'"||ch==='"'){quote=ch;started=true;continue;}
  if(ch==='\\'){if(i+1>=c.length)return null;started=true;word+=c[++i];continue;}
  if(!started&&ch==='['&&next==='['&&/\s/.test(c[i+2]??'')){flush();return tokens;}
  if(ch==='\x60'||ch==='$'&&next==='('||ch==='('||ch===')'||ch==='<'&&next==='<'||ch==='>'&&next==='('||ch==='<'&&next==='('){flush();return tokens;}
  if(ch==='#'&&!started){while(i+1<c.length&&c[i+1]!=='\n')i++;continue;}
  if(ch==='\n'||/[;&|]/.test(ch)){
   if(ch==='&'&&next==='>'){emit('output','&>');i++;if(c[i+1]==='>')i++;continue;}
   if((ch==='&'||ch==='|')&&next===ch||ch==='|'&&next==='&')i++;
   emit('separator',ch);continue;
  }
  if(ch==='>'||ch==='<'){
   if(started&&/^\d+$/.test(word)){word='';started=false;dynamic=false;}
   let op=ch;
   if(next==='>'&&ch==='>'||next==='|'&&ch==='>'||next==='&'||next==='>'&&ch==='<'){op+=next;i++;}
   emit(op==='>&'||op==='<&'?'duplicate':op==='<'?'input':'output',op);continue;
  }
  if(/\s/.test(ch)){flush();continue;}
  if(ch==='$')dynamic=true;
  started=true;word+=ch;
 }
 if(quote)return null;flush();return tokens;
}
function commandMutation(args){
 if(!args.length||args[0].dynamic)return {mutation:false,risky:false};
 let words=args.map(x=>x.value);
 while(words.length&&/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))words.shift();
 const head=words[0]?.split('/').at(-1)??'';
 if(mutate.test(head))return {mutation:true,risky:/^(?:rm|mv|chmod|chown|unlink|truncate)$/i.test(head)};
 if(head==='tee')return {mutation:words.slice(1).some(x=>!x.startsWith('-')&&x!=='/dev/null'),risky:false};
 if(head==='sed'){for(const opt of words.slice(1)){if(!opt.startsWith('-')||opt==='--')break;if(/^(?:-[^-]*i|--in-place(?:=|$))/.test(opt))return {mutation:true,risky:false};}}
 if(head==='git'){
  let i=1;while(['-C','-c','--git-dir','--work-tree'].includes(words[i]))i+=2;
  if(gitWrite.test(words[i]??''))return {mutation:true,risky:/^(?:push|reset|rebase|clean|merge|checkout)$/i.test(words[i])};
 }
 return {mutation:false,risky:false};
}
export function observeShellMutation(c){
 const tokens=tokenize(c);if(!tokens)return {mutation:false,risky:false};
 let args=[],mutation=false,risky=false;
 const finish=()=>{const r=commandMutation(args);mutation||=r.mutation;risky||=r.risky;args=[];};
 for(let i=0;i<tokens.length;i++){
  const t=tokens[i];
  if(t.type==='separator'){finish();continue;}
  if(t.type==='word'){args.push(t);continue;}
  const target=tokens[i+1];if(target?.type!=='word')continue;
  i++;
  // fd close/duplication never writes file data; >& filename is Bash shorthand
  // for redirecting stdout+stderr to a file, not descriptor duplication.
  if(t.type==='input'||t.type==='duplicate'&&(/^\d+$|^-$/.test(target.value)||t.value==='<&'))continue;
  if(target.dynamic||target.value!=='/dev/null')mutation=true;
 }
 finish();return {mutation,risky};
}
