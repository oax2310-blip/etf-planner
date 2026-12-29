// 화면에 그린 HTML의 요소마다, 페이지가 불러오는 CSS 전체에서 실제로 이기는 선언을 구한다.
// 선택자 글자로 규칙을 찾으면 같은 요소를 다른 선택자로 덮은 규칙을 놓치므로, 요소에 맞는지·우선순위·변수 상속을 계산한다.
// 이 저장소가 쓰는 문법만 안다. 판정에 필요한 요소에서 모르는 문법을 만나면 조용히 넘어가지 않고 실패한다.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'../..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n');

// ---- HTML → 요소 나무 ----
const VOID=new Set(['area','br','col','hr','img','input','link','meta','source','wbr']);
let count=0;
function parseHtml(html,parent){
  const stack=[parent];
  for(const m of html.matchAll(/<!--[\s\S]*?-->|<![^>]*>|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|[^<]+/g)){
    const [text,close,tag,attrs,self]=m,at=stack.at(-1);
    if(close){assert.equal(at.tag,close.toLowerCase(),`닫는 태그 </${close}>`);stack.pop();continue;}
    if(!tag){if(!text.startsWith('<')&&text)at.text=true;continue;}
    const node={tag:tag.toLowerCase(),attrs:{},parent:at,children:[],text:false,key:++count};
    for(const a of attrs.matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g))node.attrs[a[1].toLowerCase()]=a[2]??a[3]??a[4]??'';
    at.children.push(node);
    if(!self&&!VOID.has(node.tag))stack.push(node);
  }
  assert.equal(stack.length,1,'열린 태그가 모두 닫힘');
  return parent;
}
const walk=node=>node.children.flatMap(c=>[c,...walk(c)]);
const classes=node=>(node.attrs.class||'').split(/\s+/).filter(Boolean);

// ---- 선택자 ----
// 괄호·대괄호·따옴표 밖의 구분자로만 나눈다.
function split(text,isBreak){
  const out=[];let depth=0,quote='',from=0;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quote){if(c===quote)quote='';continue;}
    if(c==='"'||c==="'")quote=c;
    else if(c==='('||c==='[')depth++;
    else if(c===')'||c===']')depth--;
    else if(!depth&&isBreak(c)){out.push([text.slice(from,i),c]);from=i+1;}
  }
  out.push([text.slice(from),'']);
  return out;
}
const list=text=>split(text,c=>c===',').map(([s])=>s.trim());
const parsed=new Map();
// relative는 :has() 안의 선택자다. 맨 앞 빈 칸이 기준 요소이고, 결합자가 없으면 후손을 뜻한다.
function selector(text,relative=false){
  const key=(relative?'has ':'')+text;
  if(!parsed.has(key)){
    let source=text.trim().replace(/\s*([>+~])\s*/g,'$1').replace(/\s+/g,' ');
    if(relative&&!/^[>+~]/.test(source))source=' '+source;
    const parts=split(source,c=>' >+~'.includes(c));
    parsed.set(key,{compounds:parts.map(([s])=>compound(s)),links:parts.map(([,link])=>link)});
  }
  return parsed.get(key);
}
function compound(text){
  const out={scope:text==='',tests:[],pseudos:[],element:null};
  let rest=text;
  while(rest){
    let m;
    if((m=/^(\*|[a-z][\w-]*)/i.exec(rest)))out.tests.push(['tag',m[1].toLowerCase()]);
    else if((m=/^#([\w-]+)/.exec(rest)))out.tests.push(['id',m[1]]);
    else if((m=/^\.([\w-]+)/.exec(rest)))out.tests.push(['class',m[1]]);
    else if((m=/^\[([\w-]+)(?:([~^$*|]?=)["']?([^"'\]]*)["']?)?\]/.exec(rest)))out.tests.push(['attr',m[1],m[2],m[3]]);
    else if((m=/^::?(before|after)\b|^::([\w-]+)/.exec(rest)))out.element=m[1]||m[2];
    else if((m=/^:([\w-]+)/.exec(rest))){
      let end=m[0].length,arg=null;
      if(rest[end]==='('){let depth=0,i=end;do{if(rest[i]==='(')depth++;if(rest[i]===')')depth--;i++;}while(depth);arg=rest.slice(end+1,i-1);end=i;}
      out.pseudos.push([m[1],arg]);rest=rest.slice(end);continue;
    }else assert.fail(`모르는 선택자: ${text}`);
    rest=rest.slice(m[0].length);
  }
  return out;
}
const max=(a,b)=>{for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i]?a:b;return a;};
function specificity(text){
  const total=[0,0,0],add=v=>v.forEach((n,i)=>total[i]+=n);
  for(const c of selector(text).compounds){
    for(const [kind,value] of c.tests)add(kind==='id'?[1,0,0]:kind==='tag'?[0,0,value==='*'?0:1]:[0,1,0]);
    if(c.element)add([0,0,1]);
    for(const [name,arg] of c.pseudos)add(name==='where'?[0,0,0]:['is','not','has'].includes(name)?list(arg).map(specificity).reduce(max):[0,1,0]);
  }
  return total;
}
const inside=(node,target)=>{for(let at=target;at;at=at.parent)if(at===node)return true;return false;};
const siblings=node=>node.parent.children;
function pseudo(node,[name,arg],env){
  const index=()=>siblings(node).indexOf(node)+1;
  switch(name){
    case 'is':case 'where':return list(arg).some(s=>matches(node,s,env));
    case 'not':return !list(arg).some(s=>matches(node,s,env));
    case 'has':return list(arg).some(s=>(/^[+~]/.test(s)?siblings(node).slice(index()).flatMap(c=>[c,...walk(c)]):walk(node)).some(n=>matches(n,s,env,node)));
    case 'root':return node.tag==='html';
    case 'hover':case 'active':return !!env[name]&&inside(node,env[name]);
    case 'focus':case 'focus-visible':return env.focus===node;
    case 'focus-within':return !!env.focus&&inside(node,env.focus);
    case 'disabled':return 'disabled' in node.attrs;
    case 'checked':return 'checked' in node.attrs;
    case 'indeterminate':return false; // JS가 켜는 상태라 HTML에 없다
    case 'empty':return !node.children.length&&!node.text;
    case 'first-child':return index()===1;
    case 'last-child':return index()===siblings(node).length;
    case 'only-child':return siblings(node).length===1;
    case 'nth-child':{
      const m=/^(?:([+-]?\d*)n)?\s*([+-]?\s*\d+)?$/.exec(arg.trim());assert.ok(m&&arg.trim(),`모르는 순서: ${arg}`);
      const a=m[1]===undefined?0:Number(/\d/.test(m[1])?m[1]:m[1]+'1'),b=Number((m[2]||'0').replace(/\s/g,'')),n=index()-b;
      return a?n/a>=0&&Number.isInteger(n/a):n===0;
    }
    default:assert.fail(`모르는 상태 :${name}`);
  }
}
const ATTR={'=':(a,b)=>a===b,'~=':(a,b)=>a.split(/\s+/).includes(b),'^=':(a,b)=>!!b&&a.startsWith(b),'$=':(a,b)=>!!b&&a.endsWith(b),'*=':(a,b)=>!!b&&a.includes(b),'|=':(a,b)=>a===b||a.startsWith(b+'-')};
function simple(node,c,env,scope){
  if(c.scope)return node===scope;
  return c.tests.every(([kind,name,op,value])=>kind==='tag'?name==='*'||node.tag===name:kind==='id'?node.attrs.id===name:kind==='class'?classes(node).includes(name)
    :name in node.attrs&&(!op||ATTR[op](node.attrs[name],value)))&&c.pseudos.every(p=>pseudo(node,p,env));
}
function matches(node,text,env={},scope=null,element=null){
  const {compounds,links}=selector(text,!!scope);
  if(compounds.at(-1).element!==element)return false;
  const at=(n,i)=>{
    if(!n?.tag||!simple(n,compounds[i],env,scope))return false;
    if(!i)return true;
    const link=links[i-1];
    if(link==='>')return at(n.parent,i-1);
    if(link===' '){for(let p=n.parent;p;p=p.parent)if(at(p,i-1))return true;return false;}
    const before=siblings(n).slice(0,siblings(n).indexOf(n));
    return link==='+'?at(before.at(-1),i-1):before.some(s=>at(s,i-1));
  };
  return at(node,compounds.length-1);
}

// ---- CSS ----
function parseCss(css){
  const out=[],text=css.replace(/\/\*[\s\S]*?\*\//g,'');
  let from=0;const stack=[];
  for(const [token,i] of [...text.matchAll(/[{}]/g)].map(m=>[m[0],m.index])){
    const chunk=text.slice(from,i).trim();from=i+1;
    if(token==='{'){assert.equal(split(chunk,c=>c===';').length,1,`중괄호 없는 @문장이 든 CSS는 읽지 못함: ${chunk}`);assert.ok(stack.every(s=>s.head.startsWith('@')),`규칙 안에 규칙을 넣은 CSS는 읽지 못함: ${chunk}`);stack.push({head:chunk});continue;}
    const {head}=stack.pop();
    if(head.startsWith('@')||stack.some(s=>/^@(?:-webkit-)?keyframes/.test(s.head)))continue;
    const decls=split(chunk,c=>c===';').map(([d])=>d.trim()).filter(Boolean).map(d=>{
      const colon=d.indexOf(':'),name=d.slice(0,colon).trim(),raw=d.slice(colon+1).trim(),important=/\s*!important$/i.test(raw);
      return {name:name.startsWith('--')?name:name.toLowerCase(),value:raw.replace(/\s*!important$/i,''),important};
    });
    out.push({at:stack.map(s=>s.head),selectors:list(head),decls});
  }
  assert.equal(stack.length,0,'CSS 중괄호');
  return out;
}
const FEATURE={'max-width':(v,e)=>e.width<=parseFloat(v),'min-width':(v,e)=>e.width>=parseFloat(v),hover:(v,e)=>v===(e.touch?'none':'hover'),pointer:(v,e)=>v===(e.touch?'coarse':'fine'),
  'prefers-reduced-motion':v=>v==='no-preference','display-mode':v=>v==='browser'};
function applies(at,env){
  if(at.startsWith('@supports'))return true; // 지원 기준은 color-mix·subgrid를 아는 브라우저
  assert.match(at,/^@media/,`모르는 @규칙: ${at}`);
  return list(at.slice(6)).some(query=>query.split(/\s+and\s+/).every(part=>{
    const m=/^\(\s*([\w-]+)\s*:\s*([^)]+?)\s*\)$/.exec(part.trim());
    if(!m){assert.match(part.trim(),/^(?:screen|print|all)$/,`모르는 미디어: ${part}`);return part.trim()==='all'||part.trim()===env.media;}
    assert.ok(FEATURE[m[1]],`모르는 미디어: ${part}`);return FEATURE[m[1]](m[2],env);
  }));
}
const sheetCache=new Map();
const sheet=name=>{if(!sheetCache.has(name))sheetCache.set(name,parseCss(read(name)));return sheetCache.get(name);};
const declsOf=text=>parseCss(`x{${text}}`)[0].decls;

// 색이 달라 보이게 하는 속성. 배경 묶음(background)에 진 낱개 속성은 뺀다.
const PAINT=/^(?:all|color|fill|background(?:-[a-z]+)*|box-shadow|-webkit-text-fill-color|opacity|filter|mix-blend-mode|animation(?:-name)?)$/;

// into: {요소 id: 그 안에 넣을 HTML}. env 기본값은 393px 터치 화면, 아무것도 누르거나 가리키지 않은 상태.
// extraCss는 마지막에 붙여 볼 CSS다.
function openPage(file,into,theme,extraCss=''){
  const html=read(file),doc=parseHtml(html,{children:[]}),nodes=()=>walk(doc);
  for(const [id,inner] of Object.entries(into)){const host=nodes().find(n=>n.attrs.id===id);assert.ok(host,`#${id}`);host.children=[];host.attrs.class=classes(host).filter(c=>c!=='hidden').join(' ');parseHtml(inner,host);}
  nodes().find(n=>n.tag==='html').attrs['data-theme']=theme;
  // 외부 글꼴 CSS를 뺀 로컬 CSS를 페이지가 불러오는 순서대로 잇는다.
  const sheets=nodes().filter(n=>n.tag==='link'&&n.attrs.rel==='stylesheet'&&!/^https:/.test(n.attrs.href)).map(n=>n.attrs.href.replace(/\?.*/,''));
  const rules=[...sheets.flatMap(sheet),...parseCss(extraCss)].map((rule,order)=>({...rule,order}));
  const base={media:'screen',width:393,touch:true};
  // 이기는 순서: !important → style 속성 → 명시도 → 뒤에 적은 것
  const beats=(a,b)=>{const x=[+a.important,+a.inline,...a.spec,a.order,a.index],y=[+b.important,+b.inline,...b.spec,b.order,b.index];const i=x.findIndex((v,k)=>v!==y[k]);return i<0||x[i]>y[i];};
  const memo=new Map();
  function winners(node,env,element=null){
    const cache=[node.key,element,env.media,env.width,env.touch,env.hover?.key,env.active?.key,env.focus?.key].join();
    if(memo.has(cache))return memo.get(cache);
    const won={};
    const take=d=>{if(!won[d.name]||beats(d,won[d.name]))won[d.name]=d;};
    for(const rule of rules){
      const hit=rule.selectors.filter(s=>matches(node,s,env,null,element));
      if(!hit.length||!rule.at.every(at=>applies(at,env)))continue;
      const spec=hit.map(specificity).reduce(max);
      rule.decls.forEach((d,index)=>take({...d,inline:false,spec,order:rule.order,index}));
    }
    if(!element&&node.attrs.style)declsOf(node.attrs.style).forEach((d,index)=>take({...d,inline:true,spec:[0,0,0],order:0,index}));
    memo.set(cache,won);
    return won;
  }
  // 변수는 선언한 요소에서 풀어 물려준다. 가상 요소는 원래 요소에서 물려받는다.
  function variable(node,name,env,element,seen=[]){
    if(!node?.tag)return undefined;
    const own=winners(node,env,element)[name],here=[node.key,element,name].join();
    assert.ok(!own||!seen.includes(here),`변수 순환 ${name}`);
    if(own&&own.value!=='inherit')return resolve(node,own.value,env,element,[...seen,here]);
    return variable(element?node:node.parent,name,env,null,seen);
  }
  function resolve(node,value,env,element,seen=[]){
    let out=value;
    for(let i;(i=out.search(/\bvar\(/))>=0;){
      let depth=0,end=i+3;do{if(out[end]==='(')depth++;if(out[end]===')')depth--;end++;}while(depth);
      const args=split(out.slice(i+4,end-1),c=>c===','),name=args[0][0].trim(),rest=out.slice(i+4,end-1).slice(args[0][0].length+1).trim();
      const found=variable(node,name,env,element,seen);
      assert.ok(found!==undefined||args.length>1,`정하지 않은 변수 ${name}`);
      out=out.slice(0,i)+(found??resolve(node,rest,env,element,seen))+out.slice(end);
    }
    return out.replace(/\s+/g,' ').replace(/\s*,\s*/g,',').trim();
  }
  const all=text=>nodes().filter(n=>list(text).some(s=>matches(n,s,base)));
  return {
    all,
    one(text){const found=all(text);assert.equal(found.length,1,`${text} 요소 수`);return found[0];},
    // 요소에 적용돼 이긴 색 선언을 변수까지 풀어 돌려준다.
    paint(node,env={},element=null){
      const e={...base,...env},won=winners(node,e,element),group=won.background,out={};
      for(const [name,d] of Object.entries(won)){
        if(!PAINT.test(name)||group&&d!==group&&name.startsWith('background-')&&beats(group,d))continue;
        out[name]=resolve(node,d.value,e,element);
      }
      return out;
    },
  };
}
module.exports={openPage};
