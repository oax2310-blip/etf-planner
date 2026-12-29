// 색 검증은 CSS 파서를 만들지 않고 실제 Chromium의 DOM·CSSOM으로 한다.
// Node 24 내장 도구만 사용. CHROMIUM_BIN 또는 설치된 Chrome/Chromium이 필요하다.
// 합성 HTML, 로컬 CSS만 넣고 외부 요청·문서의 앱 스크립트는 실행하지 않는다.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const root=path.join(__dirname,'../..');
function executable(){
  const candidates=process.env.CHROMIUM_BIN?[process.env.CHROMIUM_BIN]:['google-chrome','google-chrome-stable','chromium','chromium-browser','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ...[process.env.PROGRAMFILES,process.env['PROGRAMFILES(X86)'],process.env.LOCALAPPDATA].filter(Boolean).map(p=>path.join(p,'Google/Chrome/Application/chrome.exe'))];
  for(const bin of candidates){const r=spawnSync(bin,['--version'],{timeout:5000,encoding:'utf8'});if(r.status===0&&/Chrome|Chromium/i.test(r.stdout+r.stderr))return bin;}
  assert.fail('Chromium 시험에는 설치된 Chrome/Chromium 또는 CHROMIUM_BIN이 필요합니다.');
}
// Browser.close 응답과 실제 프로세스 종료는 별개다. 정상 종료를 먼저 기다려 소켓까지 정리하게 한다.
function ended(child){
  return new Promise(resolve=>{child.once('exit',resolve);child.once('error',()=>{if(child.pid===undefined)resolve();});});
}
async function finished(exit,ms){
  let timer;
  try{return await Promise.race([exit.then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),ms);})]);}
  finally{clearTimeout(timer);}
}
async function finishProcess(child,exit,requestClose){
  await requestClose().catch(()=>{});
  if(await finished(exit,4000))return;
  child.kill();
  if(await finished(exit,1500))return;
  child.kill('SIGKILL');
  if(!await finished(exit,1500))throw Error('Chromium 프로세스 종료 시간 초과');
}
async function withBrowser(fn){
  const bin=executable(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'planner-paint-'));
  // 강제 종료가 필요한 경우에도 다른 프로세스의 임시 파일에 닿지 않는다.
  const tmp=path.join(dir,'tmp');fs.mkdirSync(tmp);
  const args=['--headless','--remote-debugging-pipe','--disable-gpu','--disable-dev-shm-usage','--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND', '--user-data-dir='+path.join(dir,'profile'),'about:blank'];
  // 제한된 로컬 검토 컨테이너에서만 명시적으로 사용한다. CI 기본값은 sandbox를 유지한다.
  if(process.env.CHROMIUM_NO_SANDBOX==='1')args.unshift('--no-sandbox');
  const child=spawn(bin,args,{stdio:['ignore','ignore','pipe','pipe','pipe'],windowsHide:true,env:{...process.env,TMPDIR:tmp,TMP:tmp,TEMP:tmp}});
  const exit=ended(child);
  let serial=0,buffer='',failure=null,stderr='';
  const pending=new Map(),rejectAll=err=>{failure=err;for(const v of pending.values())v.reject(err);pending.clear();};
  child.stderr.on('data',b=>{stderr=(stderr+b.toString()).slice(-2000);});
  child.on('error',rejectAll);child.on('exit',(code,signal)=>rejectAll(Error('Chromium 종료 '+(code??signal)+': '+stderr)));
  child.stdio[4].setEncoding('utf8');child.stdio[4].on('data',chunk=>{
    buffer+=chunk;for(let at;(at=buffer.indexOf('\0'))>=0;){
      const packet=JSON.parse(buffer.slice(0,at));buffer=buffer.slice(at+1);
      if(!packet.id)continue;
      const v=pending.get(packet.id);if(!v)continue;pending.delete(packet.id);
      if(packet.error)v.reject(Error(v.method+': '+packet.error.message));else v.resolve(packet.result);
    }
  });
  const pipeError=e=>rejectAll(Error('Chromium 파이프: '+e.message+' '+stderr));
  child.stdio[3].on('error',pipeError);child.stdio[4].on('error',pipeError);
  const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    if(failure)return reject(failure);
    const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('Chromium 응답 시간 초과: '+method));},20000);
    pending.set(id,{method,resolve:v=>{clearTimeout(timer);resolve(v);},reject:e=>{clearTimeout(timer);reject(e);}});
    child.stdio[3].write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0');
  });
  try{
    // Headless에도 데스크톱 포인터가 있도록 시작 설정을 주고 PC·터치 탭을 분리한다.
    // touch emulation을 끄면 원래 포인터까지 없어지는 Chromium이 있어 같은 탭에서 바꾸지 않는다.
    const tabs=new Map();let active,fixture,generation=0;
    const send=(m,p)=>call(m,p,active.sessionId);
    async function select(touch){
      if(!tabs.has(touch)){
        const {targetId}=await call('Target.createTarget',{url:'about:blank'});
        const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
        active={sessionId,generation:0};
        tabs.set(touch,active);
        await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*']});
        await send('Page.enable');await send('DOM.enable');await send('CSS.enable');
      }else active=tabs.get(touch);
    }
    await select(false);
    const evaluate=async (f,arg)=>{
      const {result,exceptionDetails}=await send('Runtime.evaluate',{expression:'('+f.toString()+')('+JSON.stringify(arg??null)+')',returnByValue:true,awaitPromise:true});
      if(exceptionDetails)throw Error(exceptionDetails.exception?.description??exceptionDetails.text);
      return result.value;
    };
    const load=async ({html,theme,extraCss})=>{
      const source=fs.readFileSync(path.join(root,'index.html'),'utf8');
      const sheets=await evaluate(({source,html,theme})=>{
        const doc=new DOMParser().parseFromString(source,'text/html');
        const allLinks=[...doc.querySelectorAll('link[rel=stylesheet]')];
        for(const link of allLinks)if(/^https?:/i.test(link.getAttribute('href'))&&!/^https:\/\/cdn\.jsdelivr\.net\/gh\/orioncactus\/pretendard@/.test(link.getAttribute('href')))throw Error('외부 스타일시트는 시험에서 불러오지 않음: '+link.getAttribute('href'));
        const links=allLinks.filter(n=>!/^https?:/i.test(n.getAttribute('href')));
        const names=links.map(n=>n.getAttribute('href').split('?')[0]);
        links.forEach((link,i)=>{const style=doc.createElement('style');style.dataset.sheet=String(i);style.media=link.media;link.replaceWith(style);});
        doc.querySelectorAll('script,link,iframe,object,embed,meta[http-equiv]').forEach(n=>n.remove());
        doc.documentElement.dataset.theme=theme;
        // 실제 openTab('buys') 직후의 탭/화면 껍데기. 초기 분할매도 탭이 남으면 상위 선택자를 놓친다.
        for(const tab of doc.querySelectorAll('nav.tabs .tab[data-tab]')){
          const active=tab.dataset.tab==='buys';tab.classList.toggle('active',active);
          if(active)tab.setAttribute('aria-current','page');else tab.removeAttribute('aria-current');
          doc.getElementById(tab.dataset.tab+'View').classList.toggle('hidden',!active);
        }
        doc.getElementById('buysView').innerHTML=html;
        for(const attr of [...document.documentElement.attributes])document.documentElement.removeAttribute(attr.name);
        for(const attr of doc.documentElement.attributes)document.documentElement.setAttribute(attr.name,attr.value);
        document.documentElement.replaceChildren(...doc.documentElement.childNodes);
        return names;
      },{source,html,theme});
      const css=sheets.map(name=>{assert.match(name,/^css\/[\w-]+\.css$/,'로컬 CSS 파일만');return fs.readFileSync(path.join(root,name),'utf8');});
      await evaluate(({css,extraCss})=>{
        css.forEach((text,i)=>{document.querySelector('style[data-sheet="'+i+'"]').textContent=text;});
        const last=document.createElement('style');last.textContent=extraCss;document.head.append(last);
      },{css,extraCss});
      active.generation=generation;
    };
    const open=async (html,theme,extraCss='')=>{fixture={html,theme,extraCss};generation++;await load(fixture);};
    const env=async ({width=393,touch=true,media='screen'}={})=>{
      await select(touch);if(active.generation!==generation)await load(fixture);
      await send('Emulation.setDeviceMetricsOverride',{width,height:width===393?852:900,deviceScaleFactor:1,mobile:touch});
      if(touch)await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
      await send('Emulation.setEmulatedMedia',{media,features:[]});
      if(media==='screen')assert.ok(await evaluate(touch=>matchMedia(touch?'(hover:none) and (pointer:coarse)':'(hover:hover) and (pointer:fine)').matches,touch),'Chromium 포인터 미디어 판정 확인');
    };
    // 실제 DOM에서 노드 순서·속성·가상 요소를 읽는다. CSS 선택자 해석은 전부 Chromium에 맡긴다.
    const all=selector=>evaluate(s=>[...document.querySelectorAll(s)].map(n=>({attrs:Object.fromEntries([...n.attributes].map(a=>[a.name,a.value])),children:n.children.length})),selector);
    // 독립 기대 선언을 CSS 없는 문서에서 해석한다. 제품 CSS가 기대값 계산을 오염시키지 않는다.
    const normalize=specs=>evaluate(specs=>{
      const frame=document.createElement('iframe');frame.style.display='none';document.head.append(frame);
      try{
        const doc=frame.contentDocument,win=frame.contentWindow,dummy=doc.createElement('div');doc.body.append(dummy);
        const out=[];
        const bg=['background-color','background-image','background-position','background-repeat','background-size','background-attachment','background-origin','background-clip'];
        for(const spec of specs){
          dummy.removeAttribute('style');
          const names=[];
          for(const [k,v] of Object.entries(spec)){
            dummy.style.setProperty(k,v);
            if(!dummy.style.getPropertyValue(k))throw Error('잘못된 독립 기대값: '+k+' '+v);
            names.push(...(k==='background'?bg:[k]));
          }
          const computed=win.getComputedStyle(dummy),result=Object.fromEntries(names.map(k=>[k,computed.getPropertyValue(k)]));
          if('color' in spec)result['-webkit-text-fill-color']=computed.getPropertyValue('color');
          if('background' in spec)result['background-blend-mode']='normal';
          if('stroke' in spec)result['stroke-opacity']='1';
          if('fill' in spec)result['fill-opacity']='1';
          // SVG 프래그먼트 주소는 문서 위치가 아닌 같은 id를 그리는지 비교한다.
          if('stroke' in spec&&spec.stroke.startsWith('url('))result.stroke=spec.stroke;
          out.push(result);
        }
        return out;
      }finally{frame.remove();}
    },specs);
    const sample=checks=>evaluate(checks=>{
      // 테마·인쇄·상태 전환 직후의 보간색이 아니라 전환이 끝난 색을 본다. 무한 애니메이션은 숨기지 않는다.
      document.documentElement.getBoundingClientRect();
      for(const a of document.getAnimations())if(a instanceof CSSTransition)a.finish();
      return checks.map(({selector,index,pseudo,expected})=>{
      const n=document.querySelectorAll(selector)[index];if(!n)throw Error('요소 누락: '+selector+' '+index);
      const style=getComputedStyle(n,pseudo?'::'+pseudo:null);
      if(pseudo&&!Object.keys(expected).length)return {content:style.content};
      const actual=Object.fromEntries(Object.keys(expected).map(k=>[k,style.getPropertyValue(k)]));
      // 색에 영향을 주는 요소 자체/상위 요소의 효과도 함께 확인한다.
      const effects=[];for(let p=n;p;p=p.parentElement){
        const s=getComputedStyle(p);if(s.opacity!=='1'||s.filter!=='none'||s.mixBlendMode!=='normal'||s.animationName!=='none')effects.push([p.tagName,s.opacity,s.filter,s.mixBlendMode,s.animationName]);
      }
      if(pseudo&&(style.opacity!=='1'||style.filter!=='none'||style.mixBlendMode!=='normal'||style.animationName!=='none'))effects.push(['::'+pseudo,style.opacity,style.filter,style.mixBlendMode,style.animationName]);
      return {actual,effects};
    });},checks);
    function verify(check,got){
      if(check.pseudo&&!Object.keys(check.expected).length){assert.ok(['none','normal'].includes(got.content),check.label+' 가상 요소로 덧칠: '+got.content);return;}
      assert.deepEqual(got.actual,check.expected,check.label);
      assert.deepEqual(got.effects,[],check.label+' 색 효과');
    }
    const check=async (checks,options={})=>{
      await env(options);
      const expected=await normalize(checks.map(x=>x.want));
      const rows=checks.map((x,i)=>({...x,expected:expected[i]}));
      const got=await sample(rows);rows.forEach((x,i)=>verify(x,got[i]));
      if(!options.interactive)return;
      // 가리킴·누름·초점은 실제 CSS 상태를 강제한다. 같은 요소의 가상 요소는 한 번에 함께 본다.
      const {root:tree}=await send('DOM.getDocument',{depth:-1});
      const parents=new Map();function walk(n,parent){parents.set(n.nodeId,parent);for(const c of n.children??[])walk(c,n.nodeId);}walk(tree,null);
      const bySelector=new Map();
      for(const selector of new Set(rows.map(x=>x.selector))){
        const {nodeIds}=await send('DOM.querySelectorAll',{nodeId:tree.nodeId,selector});bySelector.set(selector,nodeIds);
      }
      const groups=new Map();for(const row of rows){const id=bySelector.get(row.selector)[row.index];assert.ok(id,row.label+' DOM id');if(!groups.has(id))groups.set(id,[]);groups.get(id).push(row);}
      for(const [id,group] of groups){
        const ancestors=[];for(let p=parents.get(id);p&&p!==tree.nodeId;p=parents.get(p))ancestors.push(p);
        const {selector,index}=group[0];
        const focusable=await evaluate(({selector,index})=>{const n=document.querySelectorAll(selector)[index];return n.tabIndex>=0&&!n.disabled;},{selector,index});
        const states=options.touch?[['active',...(focusable?['focus']:[])]]:[['hover'],['hover','active',...(focusable?['focus']:[])]];
        if(focusable)states.push(['focus','focus-visible']);
        for(const state of states){
          try{
            await Promise.all([send('CSS.forcePseudoState',{nodeId:id,forcedPseudoClasses:[...state,...(state.includes('focus')?['focus-within']:[])]}),...ancestors.map(nodeId=>send('CSS.forcePseudoState',{nodeId,forcedPseudoClasses:state.filter(s=>s==='hover'||s==='active').concat(state.includes('focus')?['focus-within']:[])}))]);
            const vals=await sample(group);group.forEach((x,i)=>verify({...x,label:x.label+' '+state.join('+')},vals[i]));
          }finally{await Promise.all([id,...ancestors].map(nodeId=>send('CSS.forcePseudoState',{nodeId,forcedPseudoClasses:[]})));}
        }
      }
    };
    return await fn({open,all,check,evaluate,env});
  }finally{
    try{await finishProcess(child,exit,()=>failure?Promise.reject(failure):call('Browser.close'));}
    finally{fs.rmSync(dir,{recursive:true,force:true});}
  }
}
module.exports={withBrowser,ended,finishProcess};
