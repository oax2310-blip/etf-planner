const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {renderedRows}=require('./helpers/last-done.cjs');
const {cssRule}=require('./helpers/css-rule.cjs');
const {withBrowser}=require('./helpers/browser-paint.cjs');
const visibleText=html=>html.replace(/<[^>]*>/g,'');
const averageNotice=/보유 포함 예상 평단|지난 평단 ·|예상 평단 ·|data-completed-average|bp-avg-dot estimated/;
const historyGroups=r=>Array.from(r.ctx.historyGroups||[]);
const missingHistory=r=>r.ctx.historyModel.some((row,i)=>row.done&&!r.ctx.historyPast[i]);
const historicalValue=(r,i)=>historyGroups(r).find(p=>p.i===i);
const estimatedValue=(r,i)=>{
  const point=historicalValue(r,i);
  return point?.estimated?`${point.label} 추정 평단 · ${point.text}`:undefined;
};
const roundedWon=value=>`${Math.round(value).toLocaleString('ko-KR')}원`;

// 실제 렌더·입력 핸들러와 자산 반영 코드를 함께 실행한다. DOM은 입력값·이벤트를 담는 최소 대역이다.
function setup({currency='KRW',budget=8.9,price=10000,end=price,legacy=false,manual=false,manualShares=8,manualAmount=8.9,ma=null,names=['25선'],wait=null,tracking=false,trackingPrice=10000,trackingCurrency='KRW',missingTracking=false,manualTrackingPrice=null,fx=1000,bitcoin=false,realStore=false,storageFailure=false,dismissed=null,cachedPrices=false,interactiveFocus=false,completionHistory=false,seed=null,snapshotWrites=null,locks=null,changeOnDetach=false,inspectAverage=null,inspectCurveSide=null,fixturePrices=null,foldStorage=null}={}){
  const ticker=bitcoin?'BTC-USD':currency==='USD'?'AAA':'111111',item={id:'a',name:'테스트 종목',ticker,shares:bitcoin?0.01:legacy?19:10,amount:0,
    buyPlan:wait?{wait:{line:wait},notify:{stages:true}}:manual?{stages:[{id:'s',price,...(manualShares===null?{}:{shares:manualShares}),amount:manualAmount}]}:{lines:{names,...(end===null?{}:{end}),budget}}};
  if(currency==='USD')item.buyPlan.currency='USD';
  if(tracking){item.tradeTicker=trackingCurrency==='USD'?'BBB':'222222';if(manualTrackingPrice!==null){item.tradePrice=manualTrackingPrice;item.tradePriceAt='2026-01-02T00:00:00Z';}}
  const doc={version:1,allocation:{total:100,classes:[],cash:[],groups:[{id:'g',name:'테스트 계좌',items:[item]}]}};
  if(seed)seed(doc,item);
  if(legacy){item.buyPlan.buys={end:{actual:8.9,price}};doc.allocation.trades={'buy:a:end':{qty:null,price,value:8.9,items:[{id:'a',shares:9}]}};}
  const prices={fx:{close:fx,asOf:'2026-01-02'},stocks:{[ticker]:{kind:bitcoin?'코인':currency==='USD'?'해외':'국내',close:price,asOf:'2026-01-02',...(ma?{ma}:{})}},futures:{}};
  if(tracking&&!missingTracking)prices.stocks[item.tradeTicker]={kind:trackingCurrency==='USD'?'해외':'국내',close:trackingPrice,asOf:'2026-01-02'};
  if(fixturePrices)Object.assign(prices.stocks,fixturePrices);
  const elements=new Map(),rendered=new Map(),classList={add(){},remove(){},toggle(){}};
  let chartParts=new Map();
  const inputListeners=[],documentEvents=new Map();let htmlWrites=0;
  function element(){return {dataset:{},attrs:{},events:{},children:[],value:'',classList,validationMessage:'',
    setAttribute(k,v){this.attrs[k]=String(v);},getAttribute(k){return this.attrs[k]??null;},
    setCustomValidity(message){this.validationMessage=message;},checkValidity(){return !this.validationMessage;},reportValidity(){this.reported=true;return this.checkValidity();},
    setSelectionRange(){},matches(selector){return selector==='input[data-money]'&&Object.hasOwn(this.attrs,'data-money');},
    contains(node){return this===node||(rendered.get(this)||[]).includes(node)||this.children.some(child=>child.contains(node));},
    closest(selector){return selector==='.link-row'?{classList}:null;},append(child){this.children.push(child);},focus(){if(interactiveFocus)document.activeElement=this;},textContent:'',addEventListener(type,fn){this.events[type]=fn;},showModal(){this.open=true;},close(){this.open=false;},querySelectorAll:selector=>document.querySelectorAll(selector),querySelector:selector=>document.querySelectorAll(selector)[0]};}
  // innerHTML로 그린 input·button을 기억해 querySelectorAll로 찾는다. 검색 칸(item-search.js)이 만든 요소도 id로 찾는다.
  function capturing(e){
    let chart=null;
    const find=e.querySelector;
    e.querySelector=selector=>selector==='[data-purchase-price-chart]'?chart:find(selector);
    let html='';Object.defineProperty(e,'innerHTML',{get:()=>html,set(value){
      html=value;htmlWrites++;
      // Chromium의 입력 노드 제거 중 change/blur 순서를 따르는 선택적 DOM 대역.
      const active=document.activeElement;
      if(changeOnDetach&&e.id==='buysView'&&rendered.get(e)?.includes(active)){
        document.activeElement=document.body;
        if(active.value!==(active.attrs.value??''))active.onchange?.();
        active.onblur?.();
      }
      rendered.set(e,[...value.matchAll(/<(input|button)\b([^>]*)>/g)].map(match=>{
        const [,tag,attrs]=match;
        const node=element();if(interactiveFocus)node.tagName=tag.toUpperCase();node.checked=/(?:^|\s)checked(?:\s|$)/.test(attrs);node.disabled=/(?:^|\s)disabled(?:\s|$)/.test(attrs);
        node.attrs=Object.fromEntries([...attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([,key,val])=>[key,val??'']));
        node.value=node.attrs.value||'';
        node.click=()=>{if(!node.disabled)node.onclick?.();};
        for(const [key,val] of Object.entries(node.attrs))if(key.startsWith('data-'))node.dataset[key.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())]=val;
        if(node.attrs.id)elements.set(node.attrs.id,node);
        node.remove=()=>{node.removed=true;const outer=value.slice(match.index).match(/^<button\b[^>]*>[\s\S]*?<\/button>/)?.[0];if(outer)html=html.replace(outer,'');};
        return node;
      }));
      if(e.id==='buysView'){
        if(chart)chart.isConnected=false;
        chart=null;chartParts=new Map();
        const markup=value.match(/<section class="card purchase-price-chart"[\s\S]*?<\/section>/)?.[0];
        if(markup){
          chartParts=new Map([...markup.matchAll(/\sdata-chart-([\w-]+)(?=[\s>])/g)].map(([,name])=>{
            const node=rendered.get(e).find(child=>Object.hasOwn(child.attrs,`data-chart-${name}`))||element(),classes=new Set();
            Object.assign(node,{style:{},classList:{contains:c=>classes.has(c),toggle:(c,yes)=>yes?classes.add(c):classes.delete(c)}});
            return [name,node];
          }));
          const plot=chartParts.get('plot');plot.clientWidth=276;plot.getBoundingClientRect=()=>({left:16,width:plot.clientWidth});
          chart={isConnected:true,ownerDocument:document,querySelector:s=>chartParts.get(s.slice(12,-1)),querySelectorAll:document.querySelectorAll.bind(document)};
        }
      }
    }});
    return e;
  }
  const document={body:element(),createElement(){const e=capturing(element());let id='';Object.defineProperty(e,'id',{get:()=>id,set(v){id=v;elements.set(v,e);}});return e;},getElementById(id){
    if(!elements.has(id)){const node=element();node.id=id;elements.set(id,capturing(node));}
    return elements.get(id);
  },addEventListener(type,fn){if(type==='input')inputListeners.push(fn);else if(interactiveFocus){if(!documentEvents.has(type))documentEvents.set(type,[]);documentEvents.get(type).push(fn);}},removeEventListener(){},
  querySelector(selector){return this.querySelectorAll(selector.replace(/^\[data-purchase-price-chart\] /,''))[0];},querySelectorAll(selector){
    const staticMoney=selector==='input[data-money]'?[purchaseForm?.lineBudget,purchaseForm?.lineEnd].filter(Boolean):[];
    return [...staticMoney,...[...rendered.values()].flat().filter(node=>selector.split(',').some(s=>{
      const attrs=[...s.matchAll(/\[([\w-]+)(?:="?([^"\]]+)"?)?\]/g)];
      return !node.removed&&attrs.length&&attrs.every(([,key,value])=>Object.hasOwn(node.attrs,key)&&(value===undefined||node.attrs[key]===value));
    }))];}};
  const purchaseForm=document.getElementById('purchaseForm');
  const accountForm=document.getElementById('purchaseAccountForm');for(const name of ['group','accountName'])accountForm[name]=element();
  document.getElementById('purchaseLinkForm').item=element();
  for(const name of ['item','mode','waitPeriod','waitUnit','lineStartPeriod','lineStartUnit','lineSet','lineTarget','lineEnd','lineLastPeriod','lineLastUnit','lineBudget','manualCurrency','cardName','note'])purchaseForm[name]=element();
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  for(const name of ['lineBudget','lineEnd']){
    const tag=html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))[0],node=purchaseForm[name];
    node.attrs=Object.fromEntries([...tag.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([,key,value])=>[key,value??'']));node.dataset.money='';
  }
  const dialog=document.getElementById('purchaseDialog');dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;};
  const listeners=new Set(),store={doc,prices,status:{state:'off'},saveSection(){},saveAllocationTrade:change=>change(),recovery:()=>[],start(){},subscribe:fn=>listeners.add(fn)};
  let warningRenders=0;
  const alerts=[],toasts=[],renameDialogs=[],ctx={document,AbortController,assetStore:store,renderLocalSaveWarning:()=>warningRenders++,priceData:prices,PENCIL:'',id:()=>'',alert:text=>alerts.push(text),openNameDialog:(id,options)=>renameDialogs.push({id,...options}),priceText:(v,cur)=>`${cur==='USD'?'$':'₩'}${v}`,
    tradeAlertToggle:(on,attrs)=>`<label><input type="checkbox" ${attrs}${on?' checked':''}></label>`,esc:v=>String(v),$:document.getElementById.bind(document),$$:document.querySelectorAll.bind(document),setTimeout:()=>1,clearTimeout(){},matchMedia:()=>({matches:false}),state:{tab:'buys'}};
  const appendToBody=document.body.append;
  document.body.append=function(child){
    if(child.className==='link-toast'){
      let content=child.textContent;
      Object.defineProperty(child,'textContent',{get:()=>content,set:value=>{content=value;toasts.push(value);}});
    }
    return appendToBody.call(this,child);
  };
  const storage=new Map([['etf-planner-assets-v1',JSON.stringify(doc)]]);
  if(foldStorage?.raw)storage.set('etf-planner-ui-folds-v1',foldStorage.raw);
  if(cachedPrices)storage.set('etf-planner-assets-prices',JSON.stringify(prices));
  if(dismissed)storage.set('etf-planner-purchase-note-dismissed',JSON.stringify(dismissed));
  let clock=Date.parse("2026-12-07T13:00:00Z");
  if(completionHistory)ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}};
  ctx.localStorage={getItem:key=>{if(storageFailure)throw Error('storage read blocked');return storage.get(key)??null;},setItem:(key,value)=>{snapshotWrites?.(key,value);if(key==='etf-planner-ui-folds-v1'&&foldStorage)foldStorage.raw=value;if(storageFailure)throw Error('storage write blocked');storage.set(key,String(value));},removeItem:key=>storage.delete(key)};
  if(realStore)Object.assign(ctx,{setInterval(){},addEventListener(){}});
  if(locks)ctx.navigator={locks};
  if(inspectAverage)ctx.inspectAverage=inspectAverage;
  if(inspectCurveSide)ctx.inspectCurveSide=inspectCurveSide;
  const code=['gold-estimate.js','money-input.js','ma-ladder.js','prices.js','futures-holdings.js','price-chart.js','price-chart-view.js','data-validation.js','assets-calc.js',...(completionHistory?['purchase-history.js','split-adjust.js']:[]),...(realStore?[...(locks?['trade-storage.js']:[]),'price-collection.js','assets-store.js']:[]),'alloc-link.js','rebuy.js','stock-names.js','item-search.js',...(foldStorage?['ui-folds.js']:[]),'purchases.js'].map(f=>{
    let source=fs.readFileSync(path.join(__dirname,'../js',f),'utf8');
    // 계산·시각 판정 결과는 렌더 입구에서 그대로 읽는다. 표식/안내 제거 이후에도 기존 계산 회귀를 유지한다.
    if(f==='purchases.js')source=source.replace('return {render:renderPurchases,','globalThis.curveForTest=purchaseCurveCard;return {render:renderPurchases,').replace('    const historicalOf=', `    globalThis.historyModel=rows;globalThis.historyPast=past;globalThis.historyReason=estimated?.reason;globalThis.historyGroups=[];
    const historicalOf=`).replace('  const nextX=future[0]?.x', `  globalThis.historyGroups=pts.flatMap(({pastIndex:i})=>past[i]?[{...past[i],i,label:rows[i].label,text:avgPt(past[i].v,past[i].exact)}]:[]);
  const nextX=future[0]?.x`).replace('    const chartCard=', `    globalThis.forecastReason=avg.reason;
    const chartCard=`);
    // 기존 충돌 검사도 같은 후보를 막으므로 SVG와 함께 실제 keepSide 분기·판정을 관찰한다.
    // 테스트 VM에 관찰만 연결하며 검사 순서나 반환값은 바꾸지 않는다.
    if(f==='purchases.js'&&inspectCurveSide){
      const side='const side=Math.sign(point.y-averageYAt(point.x));',candidate=/const sameSide=b=>([^;]+);/;
      assert.ok(source.includes(side));assert.match(source,candidate);
      source=source.replace(side,'inspectCurveSide.check?.(point);'+side).replace(candidate,
        'const sameSide=b=>{const accepted=$1;inspectCurveSide.candidate?.(point,b,accepted);return accepted;};');
    }
    // 테스트 VM에서만 실제 렌더가 받은 평단 결과를 읽는다. 반환값과 앱 소스는 변경하지 않는다.
    return f==='purchases.js'&&inspectAverage?source.replace('return {render:renderPurchases,',
      'const originalAverage=purchaseAverages;purchaseAverages=args=>{const value=originalAverage(args);inspectAverage(value);return value;};\nreturn {render:renderPurchases,'):source;
  }).join('\n;\n');
  const api=vm.runInNewContext(`${code}\n;({purchasePlanner,purchaseLineSelection,purchaseAlertRules,syncPurchaseTargets,purchaseAllocationSummary,allocationSummary,assetStore,allocLink,purchaseChartData,rebuyAssetBuyFill,split:typeof splitPreview==='function'&&{splitPreview,applySplit,appendSplitLog}})`,ctx);
  const chartRepo='fake/quotes',chartData=api.purchaseChartData;
  ctx.plannerPurchaseHistory=ticker=>chartData.forTicker(chartData.parse(storage.get(chartData.key)),chartRepo,ticker);
  ctx.plannerPurchaseQuoteState=()=>"same";
  ctx.readPlannerAssetPrices=()=>false;
  ctx.ResizeObserver=class{observe(){}disconnect(){}};
  const before=JSON.stringify(doc);api.purchasePlanner.render();assert.equal(JSON.stringify(doc),before,'화면을 여는 것만으로 기록을 바꾸지 않음');
  function change(selector,value){const node=document.querySelectorAll(selector)[0];assert.ok(node,selector);if(typeof value==='boolean')node.checked=value;else node.value=String(value);node.onchange();}
  return {ctx,doc,item,prices,planner:api.purchasePlanner,summary:()=>api.purchaseAllocationSummary(api.assetStore.doc.allocation,api.assetStore.prices,api.assetStore.doc.allocation.groups[0].items[0]),valuation:id=>api.allocationSummary(api.assetStore.doc.allocation,api.assetStore.prices).items.get(id)?.value,purchaseLines:()=>api.purchaseLineSelection(item.buyPlan,prices.stocks[ticker]),rebuyAssetBuyFill:api.rebuyAssetBuyFill,split:api.split,at:iso=>{clock=Date.parse(iso);},dispatch:type=>documentEvents.get(type)?.forEach(fn=>fn({type})),store:api.assetStore,link:api.allocLink,storage,htmlWrites:()=>htmlWrites,warningRenders:()=>warningRenders,change,alerts,toasts,names:renameDialogs,form:purchaseForm,edit:()=>document.querySelectorAll('[data-purchase-edit]')[0].onclick(),submit:()=>purchaseForm.onsubmit({preventDefault(){}}),rules:()=>api.purchaseAlertRules(doc,prices),sync:before=>api.syncPurchaseTargets(before,doc.allocation,prices),render:api.purchasePlanner.render,initialize:api.purchasePlanner.initialize,emit:(type='change')=>listeners.forEach(fn=>fn(type)),element:document.getElementById.bind(document),html:()=>document.getElementById('buysView').innerHTML,input:selector=>document.querySelectorAll(selector)[0],inputs:selector=>document.querySelectorAll(selector),type(node,value){node.value=value;inputListeners.forEach(fn=>fn({target:node}));node.oninput?.();},
    chartPart:name=>chartParts.get(name),chartSource(raw){storage.set(chartData.key,JSON.stringify(chartData.extract(raw,chartRepo,'fake-etag',[item.ticker])));}};
}

for(const completed of [[],[2],[0,2]])test(`분할매수 완료 ${completed.length}회: 부분 체결과 옛 기록을 유지하면서 완료 줄을 전부 접는다`,()=>{
  const r=setup({manual:true,price:20000});
  r.item.buyPlan.stages=Array.from({length:5},(_,i)=>({id:`fake-${i}`,price:10000+i*100,shares:8,amount:8,date:`2026-01-0${i+1}`,
    ...(completed.includes(i)?{done:true,actual:8}:i===3?{shares:3,plannedShares:8,partial:true,actual:3}:{})}));
  const before=JSON.stringify(r.doc);r.render();
  const rows=renderedRows(r.html(),'purchaseTable','data-stage');
  assert.equal(rows.length,5);assert.deepEqual(rows.filter(row=>row.classes.includes('done')).map(row=>row.key),completed.map(String));
  assert.ok(rows.every(row=>!row.classes.includes('last-done')&&!row.classes.includes('exec-pending')));
  for(const row of rows.filter(row=>row.classes.includes('done')))assert.doesNotMatch(row.html,/<time\b|2026-01-/);
  assert.match(rows.find(row=>row.key==='4').html,/2026-01-05/,'미체결 회차의 예정일 유지');
  assert.ok(rows.find(x=>x.key==='3').classes.includes('partial'));
  assert.equal(JSON.stringify(r.doc),before,'회차를 다시 그려도 자산·체결 JSON은 같다');
});

test('매수 창의 총 금액·직접 목표가는 숫자로 저장·재표시하고 저장 직전 음수·형식 오류를 막는다',()=>{
  const r=setup({budget:10,end:20000});r.store.saveSection=()=>r.storage.set('etf-planner-assets-v1',JSON.stringify(r.doc));r.initialize();r.edit();
  assert.equal(r.form.lineEnd.value,'20,000');r.type(r.form.lineBudget,'12345');r.type(r.form.lineEnd,'1354.91');
  assert.equal(r.form.lineBudget.value,'12,345');assert.equal(r.form.lineEnd.value,'1,354.91');r.submit();
  const saved=JSON.parse(r.storage.get('etf-planner-assets-v1')).allocation.groups[0].items[0].buyPlan;
  assert.equal(saved.lines.budget,12345);assert.equal(saved.lines.end,1354.91);
  r.edit();assert.equal(r.form.lineBudget.value,'12,345');assert.equal(r.form.lineEnd.value,'1,354.91');
  const before=r.storage.get('etf-planner-assets-v1');
  for(const [name,valid] of [['lineBudget','12,345'],['lineEnd','1,354.91']]){
    for(const invalid of ['-1','1e3','잘못된 금액']){
      r.form[name].value=invalid;r.submit();assert.equal(r.storage.get('etf-planner-assets-v1'),before,name);assert.ok(r.form[name].validationMessage,name);assert.equal(r.form[name].reported,true);
    }
    r.type(r.form[name],valid);
  }
});

test('총 매수 금액 다시 계산은 큰 자동 예산도 쉼표로 넣고 오류 상태를 지운다',()=>{
  const r=setup();r.doc.allocation.total=24710;r.item.target=50;r.initialize();r.render();r.edit();
  r.type(r.form.lineBudget,'-1');assert.ok(r.form.lineBudget.validationMessage);
  r.element('lineBudgetReset').onclick();assert.equal(r.form.lineBudget.value,'12,345');assert.equal(r.form.lineBudget.validationMessage,'');r.submit();assert.equal(r.item.buyPlan.lines.budget,12345);
});

test('평균선 목표·매수대기의 숨긴 금액칸은 검사하지 않으며 기존 숫자·기록을 유지한다',()=>{
  const r=setup();r.initialize();r.edit();r.type(r.form.lineEnd,'-1');
  r.form.lineLastUnit.value='선';r.form.lineLastPeriod.value='25';r.form.lineLastUnit.onchange();
  assert.equal(r.form.lineEnd.disabled,true);assert.equal(r.form.lineEnd.hidden,true);r.submit();assert.equal(r.item.buyPlan.lines.end,undefined);assert.deepEqual(r.alerts,[]);
  r.edit();r.type(r.form.lineBudget,'-1');r.form.mode.value='wait';r.form.lineLastUnit.onchange();
  assert.equal(r.form.lineBudget.disabled,true);r.submit();assert.equal(r.item.buyPlan.wait.line,'25개월선');assert.equal(r.item.buyPlan.lines,undefined);assert.deepEqual(r.alerts,[]);
});

test('기존 회차 가격·예정액은 쉼표 입력과 자동 재계산을 숫자로 저장하며 수량 칸은 number를 유지한다',()=>{
  const r=setup({manual:true,manualShares:10000});r.store.saveSection=()=>r.storage.set('etf-planner-assets-v1',JSON.stringify(r.doc));r.edit();
  const input=key=>r.inputs('[data-purchase-field]').find(x=>x.dataset.purchaseField===key);
  for(const key of ['price','amount']){assert.equal(input(key).attrs.type,'text');assert.equal(input(key).attrs['data-money-min'],'0');assert.equal(input(key).attrs['data-money-step'],'any');}
  assert.equal(input('shares').attrs.type,'number');assert.equal(input('shares').attrs.min,'0');assert.equal(input('shares').attrs.step,'1');
  r.type(input('price'),'1354.91');assert.equal(input('price').value,'1,354.91');assert.equal(input('amount').value,'1,354.91','가격 × 수량 자동 계산');
  r.type(input('amount'),'12345');assert.equal(input('amount').value,'12,345');r.submit();
  const saved=JSON.parse(r.storage.get('etf-planner-assets-v1')).allocation.groups[0].items[0].buyPlan.stages[0];
  assert.equal(saved.price,1354.91);assert.equal(saved.amount,12345);assert.equal(saved.shares,10000);
  r.edit();assert.equal(input('price').value,'1,354.91');assert.equal(input('amount').value,'12,345');
  const before=r.storage.get('etf-planner-assets-v1');
  for(const key of ['price','amount']){
    const valid=input(key).value;r.type(input(key),'-1');r.submit();assert.equal(r.storage.get('etf-planner-assets-v1'),before);assert.ok(input(key).validationMessage);r.type(input(key),valid);
  }
});

// 실제 파일 입력 핸들러·검증기·저장소를 함께 실행하며 확인과 복원의 순서를 기록한다.
function goldFixture({ticker='GLDM',section='금(골드)',close=81.52}={}){
  const r=setup({currency:'USD',price:80,end:85,ma:{'25선':81,'32선':84},names:['25선','32선'],tracking:true});
  const raw=r.prices.stocks.AAA,at=new Date().toISOString();
  Object.assign(r.item,{ticker,section});
  r.prices.updatedAt=at;r.prices.stocks[ticker]={...raw,asOf:'2026-11-05',estimate:{close,at,baseDate:'2026-11-05',baseClose:80,source:'GC=F',check:'PAXG-USD',changePct:1.9,checkPct:1.9}};
  r.render();return r;
}

test('금 분할매수 카드·미리보기는 추정가로 도달을 판단하고 실제 종가·원천·시각을 함께 표시한다',()=>{
  const r=goldFixture(),before=JSON.stringify(r.doc);
  assert.match(r.html(),/한국장 추정 <b>\$81.52<\/b> · 금선물 기준 · \d\d:\d\d/);
  assert.match(r.html(),/실제 종가 \$80/);assert.match(r.html(),/도달 1회/);
  assert.equal(r.prices.stocks.GLDM.close,80);
  r.edit();assert.match(r.element('lineResult').innerHTML,/한국장 추정/);
  assert.match(r.element('linePreview').innerHTML,/class="due"/);
  assert.equal(JSON.stringify(r.doc),before,'표시·미리보기는 기록을 변경하지 않는다');
});

test('추정가 없는 문서는 기존 종가로 돌아가고 금 소분류의 목록 밖 티커는 미적용을 안내한다',()=>{
  const r=goldFixture();delete r.prices.stocks.GLDM.estimate;r.render();
  assert.doesNotMatch(r.html(),/한국장 추정|도달 1회/);
  const outside=goldFixture({ticker:'GDX'});assert.match(outside.html(),/금 추정 미적용\(실물 금 ETF 아님\)/);
  assert.doesNotMatch(outside.html(),/한국장 추정/);
  const unrelated=goldFixture({section:'금커버드콜'});assert.doesNotMatch(unrelated.html(),/한국장 추정|금 추정 미적용/);
});

test('금 카드·계획 창은 오류→연속 보류→이번 보류 순서로 경고 하나만 표시한다',()=>{
  const r=goldFixture(),at=r.prices.updatedAt;
  const status={at,ran:true,computed:0,holds:{current:1},streak:3,since:at,last:{code:'current',at},lastError:{code:'refresh',at}};
  r.prices.goldEstimateStatus=status;r.render();
  assert.match(r.html(),/class="warning">한국장 금 추정 오류\(수집 계산\)/);assert.doesNotMatch(r.html(),/3회 연속 보류|한국장 추정 <b>/);
  r.edit();assert.match(r.element('lineResult').innerHTML,/class="warning">한국장 금 추정 오류/);
  delete status.lastError;r.render();assert.match(r.html(),/class="warning">한국장 금 추정 3회 연속 보류/);
  status.streak=2;r.render();assert.match(r.html(),/class="gold-estimate hint">이번 수집 금 추정 보류 · 최근 30분 시세 없음/);
  status.holds={unknown:1};r.render();assert.doesNotMatch(r.html(),/금 추정 오류|이번 수집 금 추정 보류|연속 보류/);
  r.item.section='현금';status.holds={current:1};r.render();assert.doesNotMatch(r.html(),/이번 수집 금 추정 보류/);
});

function setupImport(confirmed=true,extra={}){
  const r=setup({realStore:true,...extra}),events=[],confirmations=[],restore=r.store.restore;
  r.ctx.confirm=message=>{events.push('confirm');confirmations.push(message);return confirmed;};
  r.store.restore=incoming=>{events.push('restore');return restore(incoming);};
  r.initialize();
  return {...r,events,confirmations,snapshot:()=>({doc:JSON.stringify(r.store.doc),storage:[...r.storage],html:r.html()}),import:async text=>{
    const input=r.element('purchaseImport');input.files=[{text:async()=>text}];input.value='synthetic-backup.json';
    await input.onchange({target:input});assert.equal(input.value,'');
  }};
}

for(const [label,text,error] of [
  ['예약 필드','{"allocation":{},"__proto__":{"note":"synthetic-private-value"}}',/예약된 필드/],
  ['정리로 사라지는 숫자 범위 초과','{"allocation":{},"extra":9007199254740992}',/숫자 범위/],
  ['구역 안 숫자 범위 초과','{"allocation":{"total":9007199254740992}}',/숫자 범위/],
  ['정리로 덮이는 목록 구조','{"allocation":{"groups":"synthetic-private-value"}}',/allocation\.groups/],
  ['잘못된 구역 구조','{"allocation":{},"ledger":[]}',/ledger/],
  ['빈 백업','{"version":1}',/분할매수·자산 백업 형식/],
  ['지원하지 않는 버전','{"version":2,"allocation":{}}',/분할매수·자산 백업 형식/],
  ['JSON 문법 오류','synthetic-private-value',/JSON 파일 형식/]
])test(`분할매수 JSON 복원: ${label}는 확인 전에 거부하고 기록·화면·보관을 유지한다`,async()=>{
  const r=setupImport(),before=r.snapshot();await r.import(text);
  assert.deepEqual(r.events,[],'확인 창과 restore를 모두 호출하지 않아야 한다');
  assert.deepEqual(r.snapshot(),before);assert.equal(r.store.recovery().length,0);
  assert.equal(r.alerts.length,1);assert.match(r.alerts[0],/^복원 실패: /);assert.match(r.alerts[0],error);
  assert.doesNotMatch(r.alerts[0],/synthetic-|9007199254740992/,'파일 내용을 오류 문구에 넣지 않는다');
});

test('분할매수 JSON 복원: 정상 백업은 기존 섹션 문구로 확인한 뒤 복원하고 이전 기록을 보관한다',async()=>{
  const r=setupImport(),before=JSON.parse(JSON.stringify(r.store.doc)),incoming=JSON.parse(JSON.stringify(before));
  const item=incoming.allocation.groups[0].items[0];item.name='복원한 가상 종목';item.shares='17';
  item.buyPlan.buys={end:{shares:7,price:10000}};item.compatibleField={note:'가상 호환 필드'};
  incoming.ledger={years:[]};incoming.savings={actual:[],scenarios:[]};incoming.installments={price:100};
  incoming.exportedAt='2026-01-02T00:00:00Z';
  await r.import(JSON.stringify(incoming));
  assert.deepEqual(r.events,['confirm','restore']);
  assert.deepEqual(r.confirmations,['분할매수·자산 배분·월별 손익·저축 계획·할부 계산 기록을 이 파일로 바꿀까요? 지금 기록은 이 기기에 보관합니다.']);
  assert.deepEqual(r.alerts,['복원했습니다.']);
  const saved=JSON.parse(r.storage.get('etf-planner-assets-v1'));
  for(const section of ['allocation','ledger','savings','installments']){
    const {savedAt,...data}=saved[section];assert.ok(savedAt);assert.deepEqual(data,incoming[section]);
  }
  assert.equal(saved.exportedAt,undefined,'정리한 구역만 저장소로 넘긴다');
  assert.equal(r.store.recovery().length,1);assert.deepEqual(JSON.parse(JSON.stringify(r.store.recovery()[0].data)),before.allocation);
  assert.match(r.html(),/복원한 가상 종목/);
});

test('분할매수 JSON 복원: 정상 백업도 확인을 취소하면 기록·화면·보관을 유지한다',async()=>{
  const r=setupImport(false),before=r.snapshot();await r.import(JSON.stringify(r.store.doc));
  assert.deepEqual(r.events,['confirm']);assert.deepEqual(r.alerts,[]);assert.deepEqual(r.snapshot(),before);
});

test('분할매수는 첫 로딩·저장 실패/회복 알림에 경고를 갱신하고 동기화 완료 뒤에도 기기 저장 실패를 표시한다',()=>{
  const r=setup();r.initialize();assert.equal(r.warningRenders(),1);
  assert.match(r.element('purchaseSyncDialogStatus').textContent,/이 기기에만 저장 중/);
  r.store.localSaveFailed=true;r.emit('local-save');
  assert.equal(r.warningRenders(),2);assert.equal(r.element('purchaseSaveStatus').textContent,'이 기기 저장 실패');
  // 저장 실패 플래그가 그대로면 별도 local-save 이벤트 없이 change만 전달된다.
  r.emit('change');
  assert.equal(r.warningRenders(),3);assert.equal(r.element('purchaseSaveStatus').textContent,'이 기기 저장 실패');
  assert.equal(r.element('purchaseSyncDialogStatus').textContent,'분할매수·자산: 이 기기 저장 실패');
  for(const state of ['off','error','choose','pending','busy','done']){
    r.store.status={state,at:'가상 시각',message:'가상 오류'};r.emit('status');
    assert.equal(r.element('purchaseSaveStatus').textContent,'이 기기 저장 실패');
  }
  r.store.localSaveFailed=false;r.emit('local-save');
  assert.equal(r.warningRenders(),4);assert.equal(r.element('purchaseSaveStatus').textContent,'동기화 완료 · 가상 시각');
});

// 회차표 부분 체결 줄: 회차 칸 아래 남은 수량과 같은 줄의 누적 체결 입력값
const partialRow=(filled,left)=>new RegExp(`<small>남은 ${left}주</small>[\\s\\S]*?value="${filled}"`);
// 매수대기 진행 카드(purchases.js waitCard) 부분
const waitCard=r=>{const html=r.html();return html.slice(html.indexOf('<section class="card buy-track buy-wait"'),html.indexOf('<div class="control-grid">'));};
// 계획 진행 카드(purchases.js statusCard)의 상태 칩과 완료/전체 회차
const summaryCard=r=>{const html=r.html();return html.slice(html.indexOf('<section class="card bp-sum'),html.indexOf('<div class="section-heading">'));};
const countText=(done,count)=>new RegExp(`<span class="bp-count[^"]*">${done} / ${count}회 완료 \\(${count?Math.round(done/count*100):0}%\\)`);
function linkedAccounts(r,{ticker=r.item.ticker,tradeTicker='333333',price=20000}={}){
  const other={id:'b',name:'다른 계좌 ETF',ticker,tradeTicker,shares:5},zero={id:'c',name:'보유량 0인 ETF',ticker:r.item.ticker,tradeTicker:r.item.tradeTicker,shares:0};
  r.doc.allocation.groups.push({id:'g2',name:'추가 계좌',items:[other,zero]});
  r.prices.stocks[tradeTicker]={kind:'국내',close:price,asOf:'2026-01-02'};
  r.render();
  return {other,zero,move:(id,direction)=>{const b=r.inputs('[data-purchase-priority]').find(x=>x.dataset.purchasePriority===id&&Number(x.dataset.purchaseDirection)===direction);assert.ok(b);b.onclick();},ids:()=>Array.from(r.html().matchAll(/data-purchase-holding="([^"]+)"/g),m=>m[1])};
}

test('매수 화살표는 연결 계좌 순서와 매수 반영 대상·계획 주수를 함께 바꾸고 되돌리기·다시 그리기는 보유 기록을 보존한다',()=>{
  const r=setup({tracking:true,budget:12}),{other,zero,move,ids}=linkedAccounts(r),before=JSON.stringify(r.doc),groups=JSON.stringify(r.doc.allocation.groups.map(g=>({id:g.id,items:g.items.map(({buyPlan,...it})=>it)})));
  assert.deepEqual(ids(),['a','b','c']);assert.match(r.html(),/purchase-qty">12주</);
  move('a',-1);assert.equal(JSON.stringify(r.doc),before,'첫 항목 경계는 저장하지 않음');
  move('b',-1);assert.deepEqual(ids(),['b','a','c']);assert.deepEqual(Array.from(r.item.buyPlan.buyPriority),['b','a','c']);assert.match(r.html(),/purchase-qty">6주</);
  assert.doesNotMatch(r.html(),/매수 반영 대상<\/b>|실제 매수 <b>/,'보유 목록 아래 반영 대상·실제 매수 안내는 두지 않음');assert.match(buyTargetLine(r),/<b class="purchase-target-name">다른 계좌 ETF<\/b><b class="buy-target-held">보유 5주<\/b><small class="buy-target-info"><span class="cut">추가 계좌<\/span><span>·<\/span><span>333333<\/span><span>·<\/span><span>회당 /);
  assert.equal(JSON.stringify(r.doc.allocation.groups.map(g=>({id:g.id,items:g.items.map(({buyPlan,...it})=>it)}))),groups);assert.equal(other.buyPlan,undefined);assert.equal(zero.shares,0);assert.equal(r.doc.allocation.trades,undefined);
  r.edit();assert.match(r.element('linePreview').innerHTML,/6주/);assert.match(r.element('purchaseTargetInfo').innerHTML,/매수 반영 대상<\/b> 자산 배분 › 추가 계좌 › 다른 계좌 ETF/);assert.match(r.element('purchaseTrackingInfo').innerHTML,/실제 매수 <b>333333<\/b>/);r.submit();assert.deepEqual(ids(),['b','a','c']);
  const ordered=JSON.stringify(r.doc);r.render();assert.equal(JSON.stringify(r.doc),ordered,'조회만으로 순서를 다시 저장하지 않음');
  assert.doesNotMatch(r.html(),/순서 초기화|resetPurchasePriority/,'순서 초기화 버튼 없이 화살표로 되돌림');
  move('a',-1);assert.deepEqual(ids(),['a','b','c']);assert.deepEqual(Array.from(r.item.buyPlan.buyPriority),['a','b','c']);assert.match(r.html(),/purchase-qty">12주</);
  assert.equal(JSON.stringify(r.doc.allocation.groups.map(g=>({id:g.id,items:g.items.map(({buyPlan,...it})=>it)}))),groups);assert.equal(r.doc.allocation.trades,undefined);
});

test('부분·완료 회차는 첫 반영 계좌·가격·수량을 유지하고 우선순위 변경은 미체결 회차에만 반영한다',()=>{
  const r=setup({tracking:true,budget:60,end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':20000}}),{other,move}=linkedAccounts(r);
  move('b',-1);
  const first=r.inputs('[data-purchase-buy-shares]')[0],key=first.dataset.key,planned=Number(first.attrs.max);first.value='2';first.onchange();
  const record=JSON.stringify(r.item.buyPlan.buys[key]),trade=JSON.stringify(r.doc.allocation.trades['buy:a:'+key]);assert.equal(other.shares,7);assert.equal(r.item.shares,10);assert.equal(r.item.buyPlan.buys[key].tradeTargetId,'b');
  move('a',-1);assert.equal(JSON.stringify(r.item.buyPlan.buys[key]),record);assert.equal(JSON.stringify(r.doc.allocation.trades['buy:a:'+key]),trade);
  const fresh=r.inputs('[data-purchase-buy-shares]').find(x=>x.dataset.key!==key),freshKey=fresh.dataset.key;fresh.value='1';fresh.onchange();
  assert.equal(r.item.shares,11);assert.equal(other.shares,7);assert.equal(r.item.buyPlan.buys[freshKey].tradeTargetId,'a');
  const partial=r.inputs('[data-purchase-buy-shares]').find(x=>x.dataset.key===key);partial.value=String(planned);partial.onchange();assert.equal(other.shares,5+planned);assert.equal(r.item.shares,11);assert.equal(r.item.buyPlan.buys[key].tradePrice,20000);
  r.change(`[data-purchase-buy-shares][data-key="${freshKey}"]`,0);
  const done=r.inputs('[data-purchase-buy]').find(x=>x.dataset.key===key);assert.equal(done.checked,true);done.checked=false;done.onchange();assert.equal(other.shares,5);assert.equal(r.item.shares,10);assert.equal(r.doc.allocation.trades?.['buy:a:'+key],undefined);
});

test('회차표: 새 체결이 들어갈 회차의 계좌·ETF가 같으면 표 위 매수 종목 한 줄로 올리고, 다른 계좌로 체결한 회차만 그 회차 아래에 계좌를 보인다',()=>{
  const r=setup({tracking:true,budget:60,end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':20000}});
  const target=()=>(r.html().match(/class="purchase-check-target"/g)||[]).length,before=JSON.stringify(r.doc);
  assert.equal(target(),1);assert.match(buyTargetLine(r),/<b class="purchase-target-name">테스트 종목<\/b><b class="buy-target-held">보유 10주<\/b><small class="buy-target-info"><span class="cut">테스트 계좌<\/span><span>·<\/span><span>222222<\/span><span>·<\/span><span>회당 /);assert.doesNotMatch(r.html(),/purchase-sub">[^<]*테스트 계좌/,'같은 계좌·ETF는 회차마다 반복하지 않음');
  assert.doesNotMatch(r.html(),/purchase-table-head|>매수 종목</);assert.doesNotMatch(r.html(),/class="m-head"|누적 체결 <input/);
  r.render();assert.equal(JSON.stringify(r.doc),before,'표 모양만 바꾸고 기록은 그대로');
  const {move}=linkedAccounts(r);move('b',-1);const first=r.inputs('[data-purchase-buy-shares]')[0];first.value='1';first.onchange();move('a',-1);
  assert.equal(target(),1,'다른 계좌로 체결한 부분 체결이 있어도 새 체결 회차 기준으로 올림');assert.match(buyTargetLine(r),/<b class="purchase-target-name">테스트 종목<\/b><b class="buy-target-held">보유 10주<\/b><small class="buy-target-info"><span class="cut">테스트 계좌<\/span><span>·<\/span><span>222222<\/span>/);
  assert.match(r.html(),/purchase-sub">추가 계좌 · 다른 계좌 ETF · 333333<\/small>/,'부분 체결의 남은 예상액은 아래 줄 대신 상태 칸');assert.match(r.html(),/<div class="status partial"><span class="status-sr">부분 체결 · 남은 예상 <\/span>약 [\d.,]+만원<\/div>/);assert.doesNotMatch(r.html(),/purchase-sub">[^<]*테스트 계좌/,'새 체결 회차는 계좌를 반복하지 않음');
});

const buyTargetLine=r=>r.html().match(/<div class="purchase-check-target">[\s\S]*?<\/div>/)?.[0].replace(/>\s+</g,'><')||'';

test('매수 종목: 이름 옆 현재 보유는 새 체결 계좌를 따르고 체결·취소 뒤 갱신되며 렌더는 기록을 바꾸지 않는다',()=>{
  const r=setup({tracking:true,budget:12}),{other,move}=linkedAccounts(r);move('b',-1);
  assert.match(buyTargetLine(r),/<b class="purchase-target-name">다른 계좌 ETF<\/b><b class="buy-target-held">보유 5주<\/b>/);
  r.change('[data-purchase-buy-shares]',2);assert.equal(other.shares,7);
  assert.match(buyTargetLine(r),/buy-target-held">보유 7주<\/b>/);assert.equal(r.item.shares,10);
  const before=JSON.stringify([r.doc,r.ctx.state]);r.render();assert.equal(JSON.stringify([r.doc,r.ctx.state]),before);
  r.change('[data-purchase-buy-shares]',0);assert.match(buyTargetLine(r),/buy-target-held">보유 5주<\/b>/);
});

test('매수 종목: 금액 보유는 평가액, 비트코인은 BTC로 보이고 그룹이 비면 코드에 cut·빈 구분점을 붙이지 않는다',()=>{
  for(const shares of [null,undefined]){
    const r=setup({tracking:true});r.item.shares=shares;r.item.amount=12.34;r.doc.allocation.groups[0].name='';
    const before=JSON.stringify(r.doc);r.render();assert.equal(JSON.stringify(r.doc),before);
    const line=buyTargetLine(r);assert.match(line,/buy-target-held">평가 12.3만원<\/b>/);
    assert.match(line,/<small class="buy-target-info"><span>222222<\/span><span>·<\/span><span>회당 /);assert.doesNotMatch(line,/class="cut"|<span><\/span>/);
  }
  const btc=setup({bitcoin:true,currency:'USD',price:80000});assert.match(buyTargetLine(btc),/buy-target-held">보유 0.01 BTC<\/b>/);
  const r=setup({tracking:true});r.item.name='가상 <ETF>';r.doc.allocation.groups[0].name='가상 <계좌>';r.render();
  assert.match(buyTargetLine(r),/<b class="purchase-target-name">가상 &lt;ETF&gt;<\/b>/);assert.match(buyTargetLine(r),/<span class="cut">가상 &lt;계좌&gt;<\/span>/);
});

test('매수 종목: 삭제된 반영 계좌의 옛 체결은 보유를 생략하며 렌더로 기록을 채우지 않는다',()=>{
  const r=setup({tracking:true});r.item.buyPlan.buys={end:{shares:3,plannedShares:3,actual:3,price:10000,tradeTicker:'222222',tradeTargetId:'gone'}};
  const before=JSON.stringify(r.doc);r.render();assert.equal(JSON.stringify(r.doc),before);
  const line=buyTargetLine(r);assert.match(line,/<b class="purchase-target-name">222222<\/b>/);assert.doesNotMatch(line,/buy-target-held|buy-target-info/);
});

test('회차표 기준가: 원화 여섯 자리부터 글자를 줄이고(long) 다섯 자리·달러 가격은 그대로 둔다',()=>{
  const real=(v,cur)=>cur==='USD'?`$${v}`:`${Math.round(v).toLocaleString('ko-KR')}원`,html=options=>{const r=setup(options);r.ctx.priceText=real;r.render();return r.html();};
  const krw=html({budget:60,end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':20000}});
  assert.match(krw,/<span class="price">10,000원<\/span>/);assert.match(krw,/<span class="price">13,333원<\/span>/);
  assert.match(html({budget:600,end:null,names:['25일선','32일선'],ma:{'25일선':100000,'32일선':200000}}),/<span class="price long">100,000원<\/span>/);
  assert.match(html({currency:'USD',price:57.61}),/<span class="price">\$57\.61<\/span>/);
});

test('회차표: 실제 ETF 코드를 넣기 전에 같은 계좌로 완료한 회차가 있어도 매수 종목을 표 위 한 줄로 올리고 어느 회차에도 계좌를 반복하지 않는다',()=>{
  const r=setup({tracking:true,budget:60,end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':20000}});
  const done=r.inputs('[data-purchase-buy]')[0],key=done.dataset.key;done.checked=true;done.onchange();assert.equal(r.item.buyPlan.buys[key].tradeTicker,'222222');
  delete r.item.buyPlan.buys[key].tradeTicker;const before=JSON.stringify(r.doc);r.render();assert.equal(JSON.stringify(r.doc),before,'옛 기록을 다시 그려도 필드를 만들지 않음');
  assert.equal((r.html().match(/class="purchase-check-target"/g)||[]).length,1);assert.match(buyTargetLine(r),/<b class="purchase-target-name">테스트 종목<\/b><b class="buy-target-held">보유 [\d,]+주<\/b><small class="buy-target-info"><span class="cut">테스트 계좌<\/span><span>·<\/span><span>222222<\/span><span>·<\/span><span>회당 /);
  assert.doesNotMatch(r.html(),/purchase-sub">[^<]*(테스트 계좌|222222)/,'옛 완료 회차·미체결 회차 모두 계좌·코드를 반복하지 않음');
});

test('같은 ETF 코드의 다른 계좌도 화살표로 직접 바꾸며, 기록한 회차의 이어 사기·되팔기·취소는 처음 산 계좌가 아니라 지금 1순위 계좌에 바뀐 양만 반영한다',()=>{
  const r=setup(),{other,move}=linkedAccounts(r,{tradeTicker:'111111'});delete other.tradeTicker;r.render();
  move('b',-1);r.change('[data-purchase-buy-shares]',3);assert.equal(other.shares,8);assert.equal(r.item.shares,10);assert.equal(r.item.buyPlan.buys.end.tradeTargetId,'b');
  assert.equal(r.doc.allocation.trades['buy:a:end'].items.length,1);assert.equal(r.doc.allocation.trades['buy:a:end'].items[0].id,'b');
  move('a',-1);r.change('[data-purchase-buy-shares]',8);assert.equal(other.shares,8,'처음 산 계좌는 그대로');assert.equal(r.item.shares,15,'늘린 5주는 1순위 계좌');assert.equal(r.item.buyPlan.buys.end.tradeTargetId,'a');
  assert.equal(JSON.stringify(r.doc.allocation.trades['buy:a:end'].items.map(e=>[e.id,e.shares])),'[["b",3],["a",5]]');assert.equal(r.doc.allocation.trades['buy:a:end'].qty,8);
  r.change('[data-purchase-buy-shares]',6);assert.equal(r.item.shares,13,'줄인 2주도 1순위 계좌에서');assert.equal(other.shares,8);
  move('b',-1);r.change('[data-purchase-buy-shares]',0);assert.equal(other.shares,2,'취소는 지금 1순위 계좌에서 누적 6주를 뺌');assert.equal(r.item.shares,13);assert.equal(r.item.buyPlan.buys,undefined);assert.equal(r.doc.allocation.trades,undefined);
});

test('같은 종목 코드의 다른 계좌 줄로 사도 예상·잔액·→ 없이 계획 줄로 살 때와 같은 수량·모양으로 보인다',()=>{
  const r=setup({budget:60,end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':20000}}),{other,move}=linkedAccounts(r);delete other.tradeTicker;r.render();
  const qty=()=>Array.from(r.html().matchAll(/purchase-qty">([^<]+)</g),m=>m[1]),before=qty();assert.ok(before.length>2,'회차가 그려짐');
  assert.match(buyTargetLine(r),/<b class="purchase-target-name">테스트 종목<\/b><b class="buy-target-held">보유 10주<\/b><small class="buy-target-info"><span class="cut">테스트 계좌<\/span><span>·<\/span><span>111111<\/span>/);assert.doesNotMatch(r.html().slice(r.html().indexOf('id="purchaseTable"')),/예상 |잔액 /);
  move('b',-1);assert.deepEqual(qty(),before,'같은 코드라 수량 계산은 그대로');
  assert.match(buyTargetLine(r),/<b class="purchase-target-name">다른 계좌 ETF<\/b><b class="buy-target-held">보유 5주<\/b><small class="buy-target-info"><span class="cut">추가 계좌<\/span><span>·<\/span><span>111111<\/span>/);assert.doesNotMatch(r.html().slice(r.html().indexOf('id="purchaseTable"')),/예상 |잔액 |purchase-sub">[^<]*111111/,'다른 계좌 줄이라는 이유로 회차마다 예상·잔액·코드를 반복하지 않음');
  r.edit();assert.doesNotMatch(r.element('linePreview').innerHTML,/ →/);assert.match(r.element('linePreview').innerHTML,/ · 매수 \d+주/);
});

test('같은 종목 코드의 다른 계좌 줄을 고르면 새 계획 대신 기존 계획을 열고, 이미 있는 중복 계획은 경고만 한다',()=>{
  const r=setup(),{other,zero}=linkedAccounts(r,{tradeTicker:'111111'});delete other.tradeTicker;
  const lone={id:'d',name:'다른 종목',ticker:'444444',shares:1};r.doc.allocation.groups[1].items.push(lone);r.initialize();r.render();
  const list=()=>r.element('purchaseItemList').innerHTML,pick=id=>r.element('purchaseItemList').onclick({target:{closest:sel=>sel==='[data-pick]'?{dataset:{pick:id}}:null}});
  r.element('addPurchase').onclick();assert.equal(r.element('purchaseTitle').textContent,'새 분할매수 계획');
  for(const id of ['a','b','c'])assert.match(list(),new RegExp(`data-pick="${id}"[^>]*>.*?<em>계획 있음</em>`),id);
  assert.doesNotMatch(list(),/data-pick="d"[^>]*>.*?<em>계획 있음<\/em>/);
  const before=JSON.stringify(r.doc);pick('b');assert.equal(r.element('purchaseTitle').textContent,'분할매수 계획 수정');assert.equal(r.form.item.value,'a','같은 종목 계획을 연다');
  r.submit();assert.equal(other.buyPlan,undefined);assert.equal(zero.buyPlan,undefined);assert.equal(JSON.stringify(r.doc.allocation.groups.map(g=>g.items.map(x=>x.id))),JSON.stringify(JSON.parse(before).allocation.groups.map(g=>g.items.map(x=>x.id))));
  r.element('addPurchase').onclick();r.form.item.value='c';r.alerts.length=0;r.submit();assert.match(r.alerts[0],/같은 종목의 다른 계좌 줄에 분할매수 계획이 있습니다/);assert.equal(zero.buyPlan,undefined,'저장 직전에도 중복 계획을 막음');
  assert.doesNotMatch(r.html(),/class="warning">같은 종목/);
  other.buyPlan={lines:{names:['25선'],end:10000,budget:5}};r.render();assert.match(r.html(),/class="warning">같은 종목의 다른 계좌 줄\(다른 계좌 ETF\)에도 분할매수 계획이 있어 예산과 알림이 겹칩니다/);
  r.element('addPurchase').onclick();pick('b');assert.equal(r.form.item.value,'b','계획이 있는 줄은 자기 계획을 연다');
});

// 자산 배분 줄·그룹 삭제의 계획 이전(assets.js keepBuyPlans)을 같은 기록에 실행한다. 함수만 떼어 같은 계산 코드(linkTicker·assetTradeTicker)로 돌린다.
const assetsSource=fs.readFileSync(path.join(__dirname,'../js/assets.js'),'utf8');
const assetsFn=(name,ctx)=>{const i=assetsSource.indexOf(`function ${name}(`);return vm.runInContext(`(${assetsSource.slice(i,assetsSource.indexOf('\n}\n',i)+2)})`,ctx);};
const keepBuyPlansIn=ctx=>assetsFn('keepBuyPlans',ctx);

test('계획이 붙은 줄을 지우면 계획·체결 기록·알림 설정을 같은 코드의 다음 우선순위 줄로 옮기고 체결·취소를 이어 간다',()=>{
  const r=setup({budget:60,end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':20000}}),{other,zero,move}=linkedAccounts(r);delete other.tradeTicker;r.item.buyPlan.notify={stages:true};r.render();
  const first=r.inputs('[data-purchase-buy]')[0],doneKey=first.dataset.key;first.checked=true;first.onchange();assert.equal(r.item.buyPlan.buys[doneKey].tradeTargetId,'a');
  move('b',-1);const second=r.inputs('[data-purchase-buy-shares]').find(x=>x.dataset.key!==doneKey),partKey=second.dataset.key;second.value='1';second.onchange();assert.equal(other.shares,6);
  const plan=r.item.buyPlan,keep=keepBuyPlansIn(r.ctx),alloc=r.doc.allocation,before=JSON.stringify(r.doc);
  const dry=keep(alloc,new Set([r.item]),true);assert.equal(JSON.stringify(r.doc),before,'확인 문구 계산은 기록을 바꾸지 않음');assert.equal(JSON.stringify(dry.moved.map(m=>[m.from.id,m.to.id])),'[["a","b"]]');assert.equal(dry.lost.length,0);
  keep(alloc,new Set([r.item]));alloc.groups[0].items=alloc.groups[0].items.filter(x=>x!==r.item);r.render();
  assert.equal(other.buyPlan,plan);assert.equal(r.item.buyPlan,undefined);assert.equal(zero.buyPlan,undefined);assert.deepEqual(Array.from(plan.buyPriority),['b','c'],'지운 줄은 우선순위에서 뺌');
  assert.deepEqual(Object.keys(alloc.trades).sort(),[`buy:b:${doneKey}`,`buy:b:${partKey}`].sort(),'체결 반영 키를 새 줄 id로 옮김');
  assert.match(r.html(),/data-purchase-item="b"/);assert.match(r.html(),/purchase-sub">삭제한 계좌에서 체결</);assert.doesNotMatch(r.html(),/반영 계좌가 없어졌습니다/,'완료 회차는 경고 대신 체결 계좌만 알림');
  const ids=r.rules().map(x=>x.id);assert.ok(ids.length>0);assert.ok(ids.every(id=>id.startsWith('trade:buy:b:')),'알림 ID는 새 줄 id');assert.ok(!ids.includes(`trade:buy:b:${doneKey}`),'완료 회차 알림 없음');
  const part=r.inputs('[data-purchase-buy-shares]').find(x=>x.dataset.key===partKey);part.value='2';part.onchange();assert.equal(other.shares,7,'부분 체결 회차를 같은 계좌로 이어 체결');assert.equal(alloc.trades[`buy:b:${partKey}`].items[0].id,'b');
  r.change(`[data-purchase-buy-shares][data-key="${partKey}"]`,0);
  const doneShares=plan.buys[doneKey].shares,done=r.inputs('[data-purchase-buy]').find(x=>x.dataset.key===doneKey);done.checked=false;done.onchange();assert.equal(plan.buys?.[doneKey],undefined);assert.equal(alloc.trades?.[`buy:b:${doneKey}`],undefined,'지운 계좌의 체결도 취소할 수 있음');
  assert.equal(other.shares,Math.max(0,5-doneShares),'되팔기는 지금 1순위 계좌에서(모자라면 0까지)');
});

test('일부만 산 계좌 줄을 지워도 같은 코드의 1순위 계좌로 이어 사고, 실제 매수 코드가 다른 1순위 계좌로는 잇지 않는다',()=>{
  const r=setup({budget:60,end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':20000}}),{other,zero,move}=linkedAccounts(r),alloc=r.doc.allocation,keep=keepBuyPlansIn(r.ctx);
  const first=r.inputs('[data-purchase-buy-shares]')[0],key=first.dataset.key;first.value='1';first.onchange();assert.equal(r.item.shares,11);
  keep(alloc,new Set([r.item]));alloc.groups[0].items=[];r.render();assert.ok(zero.buyPlan,'실제 매수 코드가 같은 줄로 계획 이전');
  const box=()=>r.inputs('[data-purchase-buy]').find(x=>x.dataset.key===key),part=()=>r.inputs('[data-purchase-buy-shares]').find(x=>x.dataset.key===key);
  assert.match(r.html(),/purchase-sub">삭제한 계좌에서 일부 체결</);assert.equal(box().disabled,false);
  move('b',-1);assert.match(r.html(),/반영 계좌가 없어졌습니다\. 0을 입력하면/,'1순위가 다른 ETF(333333)면 이어 사지 않음');assert.equal(box().disabled,true);
  const p=part();p.value='3';p.onchange();assert.equal(other.shares,5);assert.equal(zero.shares,0);assert.equal(zero.buyPlan.buys[key].shares,1);
  move('c',-1);const q=part();q.value='3';q.onchange();assert.equal(zero.shares,2,'같은 코드 1순위 계좌로 이어 산 2주');assert.equal(other.shares,5);assert.equal(zero.buyPlan.buys[key].tradeTargetId,'c');
  assert.doesNotMatch(r.html(),/삭제한 계좌에서 일부 체결/);assert.equal(JSON.stringify(alloc.trades[`buy:c:${key}`].items.map(e=>[e.id,e.shares])),'[["a",1],["c",2]]');
});

test('되팔기로 뺄 1순위 계좌 보유량이 모자라면 0까지만 빼고 알린다',()=>{
  const r=setup(),made=[],create=r.ctx.document.createElement;r.ctx.document.createElement=t=>{const e=create(t);made.push(e);return e;};
  const {other,move}=linkedAccounts(r,{tradeTicker:'111111'});delete other.tradeTicker;r.render();
  r.change('[data-purchase-buy-shares]',8);assert.equal(r.item.shares,18);other.shares=2;move('b',-1);
  r.change('[data-purchase-buy-shares]',0);assert.equal(other.shares,0);assert.equal(r.item.shares,18,'처음 산 계좌는 그대로');assert.equal(r.doc.allocation.trades,undefined);
  assert.match(made.map(e=>e.textContent).join('|'),/다른 계좌 ETF −2주 · 보유량이 모자라 일부만 뺐습니다/);
});

test('대표 계좌 줄을 지우면 목표 비중을 같은 그룹·소분류의 같은 코드 줄(계획을 받는 줄 우선)로 옮겨 종목 목표 합계를 유지한다',()=>{
  const r=setup(),{other,zero}=linkedAccounts(r,{tradeTicker:'111111'});delete other.tradeTicker;const alloc=r.doc.allocation,keep=keepBuyPlansIn(r.ctx),targets=assetsFn('keepTargets',r.ctx);
  const isa={id:'isa',name:'대표 계좌',ticker:'A111111',shares:3,target:21,section:'소분류'},pen={id:'pen',name:'연금 계좌',ticker:'111111',shares:1,section:'소분류'},odd={id:'odd',name:'다른 소분류',ticker:'111111',shares:1};
  alloc.groups[1].items.push(isa,pen,odd);r.item.target=4;
  const one=new Set([isa]),dry=targets(alloc,one,keep(alloc,one,true).moved,true);assert.equal(dry.map(x=>`${x.from.id}>${x.to.id}:${x.target}`).join(),'isa>pen:21','같은 그룹·소분류 줄로만');assert.equal(isa.target,21,'확인 문구 계산은 기록을 바꾸지 않음');
  targets(alloc,one,keep(alloc,one).moved);assert.equal(pen.target,21);assert.equal(isa.target,undefined);assert.equal(other.target,undefined);assert.equal(odd.target,undefined);alloc.groups[1].items=alloc.groups[1].items.filter(x=>x!==isa);
  pen.target=10;other.target=11;other.section='소분류';const two=new Set([other]);targets(alloc,two,[]);assert.equal(pen.target,21,'받는 줄 목표에 더해 합계 유지');assert.equal(other.target,undefined);
  const plan=r.item.buyPlan;const host=new Set([r.item]);r.item.section='소분류';alloc.groups[0].items.push(pen);alloc.groups[1].items=alloc.groups[1].items.filter(x=>x!==pen);
  const moved=keep(alloc,host).moved;targets(alloc,host,moved);assert.equal(moved[0].to.id,'pen');assert.equal(pen.buyPlan,plan);assert.equal(pen.target,25,'계획을 받는 줄로 목표도 옮김');
  const lone=new Set([zero]);zero.target=5;assert.equal(targets(alloc,lone,[],true).map(x=>x.to.id).join(),'odd','소분류가 없는 줄끼리도 같은 소분류');
  zero.section='다른 소분류';assert.equal(targets(alloc,lone,[]).length,0,'같은 그룹·소분류에 같은 코드 줄이 없으면 옮기지 않음');assert.equal(zero.target,5);
});

test('계획 이전은 기준·실제 매수 코드가 모두 같은 줄로만 하고, 남는 줄에 이미 계획이 있거나 옮길 줄이 없으면 계획도 지운다',()=>{
  const r=setup(),{other,zero}=linkedAccounts(r),alloc=r.doc.allocation,keep=keepBuyPlansIn(r.ctx);
  assert.equal(keep(alloc,new Set([r.item]),true).moved.map(m=>m.to.id).join(),'c','실제 매수 코드가 다른 연결 줄(333333)은 건너뜀');
  zero.buyPlan={lines:{names:['25선'],end:10000,budget:5}};const dup=keep(alloc,new Set([r.item]),true);assert.equal(`${dup.moved.length}:${dup.lost.map(x=>x.id)}`,'0:a','같은 종목에 남는 계획이 있으면 옮기지 않음');
  const group=new Set(alloc.groups[1].items),both=keep(alloc,group,true);assert.equal(`${both.moved.length}:${both.lost.map(x=>x.id)}`,'0:c','그룹째 지우면 그룹 밖 계획 줄이 있어 지움');
  delete zero.buyPlan;r.item.ticker='A111111';const trades={'buy:a:end':{items:[{id:'a',shares:1}]},'buy:ab:end':{items:[]}};alloc.trades=trades;
  keep(alloc,new Set([r.item,other]));assert.ok(zero.buyPlan,'국내 코드 A 접두는 같은 코드');assert.deepEqual(Object.keys(trades).sort(),['buy:ab:end','buy:c:end'],'다른 줄 id로 시작하는 키는 그대로');assert.equal(zero.buyPlan.buyPriority,undefined,'빈 우선순위는 저장하지 않음');
  const solo=setup(),lost=keepBuyPlansIn(solo.ctx)(solo.doc.allocation,new Set([solo.item]));assert.equal(`${lost.moved.length}:${lost.lost.length}`,'0:1');assert.ok(solo.item.buyPlan,'옮기지 않은 계획은 줄과 함께 지워지도록 그대로 둠');
});

test('수량 입력에서 바로 화살표를 누르면 체결은 기존 계좌에 저장하고 한 번의 클릭으로 다음 대상을 바꾼다',()=>{
  const r=setup({tracking:true,budget:12}),{other,move}=linkedAccounts(r);move('b',-1);
  const arrow=r.inputs('[data-purchase-priority]').find(x=>x.dataset.purchasePriority==='a'&&x.dataset.purchaseDirection==='-1');
  tapFocusedPurchaseEdit(r,arrow,'[data-purchase-buy-shares]',2);
  assert.deepEqual(Array.from(r.item.buyPlan.buyPriority),['a','b','c']);assert.equal(r.item.buyPlan.buys.end.tradeTargetId,'b');assert.equal(other.shares,7);assert.equal(r.item.shares,10);assert.match(r.html(),/부분 체결/);
});

test('기존 직접 입력 회차도 계좌·ETF를 바꾸고 추가 체결은 고정하며 취소하면 원래 기준 수량과 선택 필드를 복원한다',()=>{
  const r=setup({tracking:true,manual:true}),{other,move}=linkedAccounts(r),original=JSON.stringify(r.item.buyPlan.stages);
  move('b',-1);assert.match(r.html(),/purchase-qty">4주</);r.change('[data-purchase-shares]',2);assert.equal(other.shares,7);assert.equal(r.item.shares,10);assert.equal(r.item.buyPlan.stages[0].sourceShares,8);assert.equal(r.item.buyPlan.stages[0].tradeTargetId,'b');
  move('a',-1);r.change('[data-purchase-shares]',4);assert.equal(other.shares,9);assert.equal(r.item.shares,10);r.change('[data-purchase-done]',false);
  assert.equal(other.shares,5);assert.equal(JSON.stringify(r.item.buyPlan.stages),original);assert.equal(r.doc.allocation.trades,undefined);
});

test('선택한 ETF의 시세·환율을 기다리며 입력·알림·미리보기도 같은 수량을 쓰고 다른 계좌 시세로 대체하지 않는다',()=>{
  const r=setup({tracking:true,budget:10}),{move}=linkedAccounts(r);r.item.buyPlan.notify={stages:true};delete r.prices.stocks['333333'];move('b',-1);
  assert.equal(r.input('[data-purchase-buy]').disabled,true);assert.match(buyTargetLine(r),/<b class="purchase-target-name">다른 계좌 ETF<\/b><b class="buy-target-held">보유 5주<\/b><small class="buy-target-info"><span class="cut">추가 계좌<\/span><span>·<\/span><span>333333<\/span>/);assert.match(r.html(),/<small class="purchase-sub">수량 계산 불가 · 실제 매수 ETF의 현재가와 필요한 환율을 확인하세요/);assert.doesNotMatch(r.html(),/purchase-qty">10주</);
  r.prices.stocks['333333']={kind:'해외',close:20,asOf:'2026-01-02'};r.doc.allocation.groups[1].items[0].tradeTicker='BBB';r.prices.stocks.BBB=r.prices.stocks['333333'];r.prices.fx=null;r.render();assert.equal(r.input('[data-purchase-buy]').disabled,true);
  r.prices.fx={close:1000};r.render();assert.match(r.html(),/purchase-qty">5주</);assert.equal(r.rules().length,1);
  r.prices.stocks.BBB.close=200;r.render();assert.match(r.html(),/purchase-qty">0주</);assert.equal(r.input('[data-purchase-buy]').disabled,true);assert.equal(r.rules().length,0);
});

test('다른 투자 대상·중복·삭제된 우선순위 id는 제외하고 없어진 체결 계좌를 다른 계좌로 바꿔 반영하지 않는다',()=>{
  const r=setup({tracking:true,budget:12}),{other,move,ids}=linkedAccounts(r);r.doc.allocation.groups[1].items.push({id:'x',name:other.name,ticker:'444444',shares:99});
  r.item.buyPlan.buyPriority=['x','b','b','missing','a'];const before=JSON.stringify(r.doc);r.render();assert.deepEqual(ids(),['b','a','c']);assert.equal(JSON.stringify(r.doc),before);
  r.change('[data-purchase-buy-shares]',2);assert.equal(other.shares,7);r.doc.allocation.groups[1].items=r.doc.allocation.groups[1].items.filter(x=>x.id!=='b');r.render();assert.deepEqual(ids(),['a','c']);
  const saved=JSON.stringify(r.doc);r.change('[data-purchase-buy-shares]',3);assert.equal(JSON.stringify(r.doc),saved);assert.equal(r.item.shares,10);r.change('[data-purchase-buy-shares]',0);assert.equal(r.item.shares,10);assert.equal(r.item.buyPlan.buys,undefined);
});

test('매수대기에서도 계획 종목 순서를 바꿔 저장하고 돌파 계획으로 수정해도 그 대상과 기존 보유량을 유지한다',()=>{
  const r=setup({tracking:true,wait:'25일선',ma:{'25일선':10000}}),{other,move}=linkedAccounts(r);move('b',-1);assert.match(r.html(),/다른 계좌 ETF<\/strong><span class="sale-holding-tag">계획 종목/);assert.equal(r.inputs('[data-purchase-buy]').length,0);
  r.edit();r.form.mode.value='lines';r.form.lineStartUnit.value='일선';r.form.lineSet.value='day';r.form.lineBudget.value='10';r.form.lineLastUnit.value='';r.form.lineEnd.value='10000';r.submit();assert.equal(r.alerts.length,0);assert.deepEqual(Array.from(r.item.buyPlan.buyPriority),['b','a','c']);assert.match(r.html(),/purchase-qty">5주</);assert.equal(other.shares,5);assert.equal(r.item.shares,10);assert.equal(r.doc.allocation.trades,undefined);
});

test('연결 보유 목록은 추종 ETF·실제 코드 보유 계좌 모두를 보여 주고 보유량·체결·시세 변경도 그대로 읽는다',()=>{
  const r=setup({tracking:true,budget:10}),other={id:'b',name:'다른 계좌 <보유>',ticker:'111111',tradeTicker:'333333',shares:5},direct={id:'c',name:'직접 보유 계좌',ticker:'A222222',shares:20},unrelated={id:'x',name:r.item.name,ticker:'444444',shares:50};
  r.doc.allocation.groups.push({id:'g2',name:'다른 계좌',items:[other,direct,unrelated]});r.prices.stocks['333333']={kind:'국내',close:30000,asOf:'2026-01-02'};r.prices.stocks.A222222={kind:'국내',close:10000,asOf:'2026-01-02'};
  const before=JSON.stringify(r.doc);r.render();r.initialize();
  const ids=()=>Array.from(r.html().matchAll(/data-purchase-holding="([^"]+)"/g),m=>m[1]);assert.deepEqual(ids(),['a','b','c']);
  assert.equal((r.html().match(/data-purchase-holding=/g)||[]).length,3);assert.match(r.html(),/다른 계좌 &lt;보유&gt;/);assert.match(r.html(),/<span class="bp-weight">45\.0% \/ /);assert.equal(JSON.stringify(r.doc),before);
  r.change('[data-purchase-buy-shares]',7);assert.match(r.html(),/<span class="bp-weight">52\.0% \/ /);assert.match(r.html(),/보유 17주/);assert.equal(other.shares,5);assert.equal(direct.shares,20);
  r.change('[data-purchase-buy-shares]',0);assert.equal(JSON.stringify(r.doc),before);
  other.shares=10;r.emit();assert.match(r.html(),/<span class="bp-weight">60\.0% \/ /);
  r.prices.stocks['333333'].close=40000;r.emit();assert.match(r.html(),/<span class="bp-weight">70\.0% \/ /);
});
test('연결 보유 목록은 금액 보유를 주수로 오인하지 않고 0주·시세 누락·매수대기에서도 조회만 한다',()=>{
  const r=setup({wait:'25일선'});delete r.item.shares;r.item.amount=7;r.prices.stocks={};
  r.doc.allocation.groups[0].items.push({id:'b',name:'0주 보유',ticker:'111111',shares:0,amount:99},{id:'c',name:'시세 대기 계좌',ticker:'111111',shares:3},{id:'d',name:'소수 보유 계좌',ticker:'111111',shares:.125});
  const before=JSON.stringify(r.doc);r.render();assert.match(r.html(),/금액으로 보유 관리/);assert.match(r.html(),/보유 0주/);assert.match(r.html(),/보유 3주 · 시세 대기/);assert.match(r.html(),/보유 0\.125주 · 시세 대기/);assert.match(r.html(),/평가 대기/);assert.match(r.html(),/전체 계좌 4개 항목 · 현재 7%/);
  assert.doesNotMatch(r.html(),/보유 7주|NaN|undefined|data-purchase-buy=/);assert.equal(JSON.stringify(r.doc),before);
});

// 분할매수 계좌 펼침의 계좌 줄 + 합계 손익 줄. 합계 줄(allocLink.holdingsProfitLine)은 분할매도 연결 보유 카드가 쓰므로 같은 입력으로 직접 확인한다.
const linkedProfit=r=>{r.ctx.__alloc=r.doc.allocation;return vm.runInContext('allocLink.holdingsProfitLine(__alloc.groups.flatMap(g=>g.items),allocationSummary(__alloc,assetStore.prices).fx)',r.ctx);};
const purchaseLinkedCard=r=>r.html().match(/<div class="bp-acc">[\s\S]*?<div class="bp-acc-actions">/)[0]+linkedProfit(r);
test('연결 보유 손익은 itemProfit의 평균가·현재가로 합산하고 이익 색·손익률을 표시하며 기록을 바꾸지 않는다',()=>{
  const r=setup({price:10166,end:12000});Object.assign(r.item,{shares:84,averagePrice:10000});
  r.ctx.priceText=(v,cur)=>cur==='USD'?`$${v.toFixed(2)}`:`${new Intl.NumberFormat('ko-KR').format(v)}원`;
  const before=JSON.stringify(r.doc);r.render();const card=purchaseLinkedCard(r);
  assert.match(card,/<button class="bp-acc-sum bp-acc-toggle"[^>]*><span class="sr-only">[^<]+<\/span><span class="bp-acc-value"><b>[^<]+<\/b><\/span><span class="bp-acc-sum-r"><span class="bp-acc-sum-pl profit-gain" title="평균매수가·수량·현재가가 있는 보유 1개 중 1개 합산">\+1.4만원<\/span><small class="profit-gain">\(\+1\.7%\)<\/small><\/span><\/button>/,'맨 윗줄: 평가액·합산 손익(현재 비중은 비중 알약에만)');
  assert.match(card,/class="sale-linked-profit" title="평균매수가·수량·현재가가 있는 보유 1개 중 1개 합산">손익 <b class="profit-gain">\+1.4만원<\/b> <b class="profit-gain">\+1.66%<\/b>/);
  assert.match(card,/<div class="bp-acc-pl"><b class="profit-gain">\+1.4만원<\/b><small class="profit-gain">\+1.66%<\/small><\/div>/);
  assert.equal(JSON.stringify(r.doc),before);
});
test('연결 보유 손익은 손실을 파랑으로 표시하고 0으로 반올림되는 금액은 부호·색을 뺀다',()=>{
  const r=setup({price:9800,end:12000});r.item.averagePrice=10000;r.render();
  assert.match(purchaseLinkedCard(r),/손익 <b class="profit-loss">−0.2만원<\/b> <b class="profit-loss">−2%<\/b>/);
  for(const [close,tone,rate] of [[10001,'gain','+0.01'],[9999,'loss','−0.01']]){
    r.prices.stocks['111111'].close=close;r.render();
    assert.ok(purchaseLinkedCard(r).includes(`손익 <b class="">0만원</b> <b class="profit-${tone}">${rate}%</b>`));
  }
});
test('연결 보유 손익은 평균매수가 미입력·시세 대기와 일부만 합산한 1/2개를 구분한다',()=>{
  const r=setup();r.render();assert.match(purchaseLinkedCard(r),/평균매수가 미입력/);assert.doesNotMatch(purchaseLinkedCard(r),/class="sale-linked-profit"/);
  const other={id:'b',name:'가상 다른 계좌',ticker:'111111',shares:5};r.doc.allocation.groups[0].items.push(other);
  r.item.averagePrice=9000;r.render();assert.match(purchaseLinkedCard(r),/ · 1\/2개<\/span>/);assert.match(purchaseLinkedCard(r),/보유 2개 중 1개 합산/);
  delete r.prices.stocks['111111'];r.render();assert.match(purchaseLinkedCard(r),/<div class="bp-acc-pl"><b class="bp-muted">시세 대기<\/b><\/div>/);assert.doesNotMatch(purchaseLinkedCard(r),/class="sale-linked-profit"/);
  r.item.shares=0;delete other.shares;other.amount=5;r.render();assert.doesNotMatch(purchaseLinkedCard(r),/bp-acc-pl|평균매수가 미입력/,'0주·금액 관리 항목은 손익 칸을 만들지 않음');
});
test('연결 보유 달러 손익은 현재 환율로 원화 환산하고 매입금액 합으로 손익률을 가중한다',()=>{
  const r=setup({currency:'USD',price:110,fx:1200});r.item.averagePrice=100;r.doc.allocation.cashFx=2500;
  r.doc.allocation.groups[0].items.push({id:'b',name:'가상 원화 추종 ETF',ticker:'AAA',tradeTicker:'111111',shares:10,averagePrice:10000});
  r.prices.stocks['111111']={kind:'국내',close:10100,asOf:'2026-01-02'};r.render();const card=purchaseLinkedCard(r);
  assert.match(card,/현재 환율 1,200원으로 환산 · 환차손익 제외/);
  assert.match(card,/손익 <b class="profit-gain">\+12.1만원<\/b> <b class="profit-gain">\+9.31%<\/b>/);
  assert.match(card,/bp-acc-pl"><b class="profit-gain">\+12만원<\/b><small class="profit-gain">\+10%<\/small>/);
});
test('연결 보유 달러 환율이 없으면 손익률만 보이고 달러는 합계에서 제외한다',()=>{
  const r=setup({currency:'USD',price:110,fx:null});r.item.averagePrice=100;r.render();
  assert.match(purchaseLinkedCard(r),/bp-acc-pl"><b class="bp-muted">환율 대기<\/b><small class="profit-gain">\+10%<\/small>/);
  assert.doesNotMatch(purchaseLinkedCard(r),/class="sale-linked-profit"/);
  r.doc.allocation.groups[0].items.push({id:'b',name:'가상 원화 추종 ETF',ticker:'AAA',tradeTicker:'111111',shares:10,averagePrice:10000});
  r.prices.stocks['111111']={kind:'국내',close:10100,asOf:'2026-01-02'};r.render();
  assert.match(purchaseLinkedCard(r),/환율 없음 · 달러 종목 합산 제외/);assert.match(purchaseLinkedCard(r),/\+0.1만원<\/b> <b class="profit-gain">\+1%<\/b> · 1\/2개 · 환율 없음/);
});
test('연결 보유 원화 평균가 비트코인은 itemProfit의 원화 손익을 다시 환산하지 않는다',()=>{
  const r=setup({bitcoin:true,currency:'USD',price:100,fx:1000});Object.assign(r.item,{shares:1,averagePrice:90000,averageCurrency:'KRW'});r.render();
  assert.match(purchaseLinkedCard(r),/bp-acc-pl"><b class="profit-gain">\+1만원<\/b><small class="profit-gain">\+11.11%<\/small>/);
  r.prices.fx=null;r.render();assert.match(purchaseLinkedCard(r),/bp-acc-pl"><b class="bp-muted">환율 대기<\/b><\/div>/);assert.doesNotMatch(purchaseLinkedCard(r),/class="sale-linked-profit"/);
});
test('계획을 지우면 반영 기록도 지우고, 같은 종목의 새 계획에서 같은 회차를 체크해도 이전 체결 수량을 빼지 않는다',()=>{
  const r=setup();r.ctx.confirm=()=>true;const box=()=>r.input('[data-purchase-buy]');
  assert.equal(box().dataset.key,'end');box().checked=true;box().onchange();assert.equal(r.item.shares,18);assert.ok(r.doc.allocation.trades['buy:a:end']);
  r.edit();r.element('purchaseDelete').onclick();assert.equal(r.item.buyPlan,undefined);assert.equal(r.item.shares,18,'삭제는 보유량을 되돌리지 않음');assert.equal(r.doc.allocation.trades,undefined);
  r.item.buyPlan={lines:{names:['25선'],end:10000,budget:8.9}};r.render();
  box().checked=true;box().onchange();assert.equal(r.item.shares,26);assert.equal(JSON.stringify(r.doc.allocation.trades['buy:a:end'].items.map(e=>[e.id,e.shares])),'[["a",8]]');
  box().checked=false;box().onchange();assert.equal(r.item.shares,18,'새 체결 취소는 새로 더한 양만 되돌림');
  // 이미 남아 있는 지운 계획의 기록(체결 기록이 없는 회차)은 되돌리지 않고 새 기록으로 바꾼다
  r.doc.allocation.trades={'buy:a:end':{label:'지운 계획',at:'2026-01-01',qty:8,items:[{id:'a',shares:8}]},'buy:a:25선:0':{label:'지운 계획',at:'2026-01-01',qty:3,items:[{id:'a',shares:3}]}};r.render();
  const fill=r.input('[data-purchase-buy-shares]');fill.value='5';fill.onchange();
  assert.equal(r.item.shares,23);assert.equal(r.doc.allocation.trades['buy:a:end'].qty,5);assert.ok(r.doc.allocation.trades['buy:a:25선:0'],'다른 회차 기록은 그 회차를 체크할 때까지 그대로');
  const more=r.input('[data-purchase-buy-shares]');more.value='8';more.onchange();assert.equal(r.item.shares,26,'이어 사기는 차이만 더함');
});
test('분할매도와 같은 메모 저장은 현재 계획만 수정하고 체결·보유량을 보존하며 비운 필드는 삭제한다',()=>{
  const r=setup({tracking:true});r.change('[data-purchase-buy-shares]',3);
  const buys=JSON.stringify(r.item.buyPlan.buys),trades=JSON.stringify(r.doc.allocation.trades),shares=r.item.shares;
  const note=r.element('purchaseMemo');note.value='매수 메모 <확인>';note.oninput();assert.equal(r.element('purchaseMemoCount').textContent,'10 / 4,000자');assert.equal(r.item.buyPlan.note,undefined);
  r.element('savePurchaseNote').onclick();assert.equal(r.item.buyPlan.note,'매수 메모 <확인>');assert.match(r.html(),/매수 메모 &lt;확인&gt;/);
  r.element('purchaseMemo').value='';r.element('savePurchaseNote').onclick();assert.equal(Object.hasOwn(r.item.buyPlan,'note'),false);
  assert.equal(JSON.stringify(r.item.buyPlan.buys),buys);assert.equal(JSON.stringify(r.doc.allocation.trades),trades);assert.equal(r.item.shares,shares);
});
test('카드 이름·계획 수정은 자산 종목 이름과 보유량을 유지하고 PC 연필·터치 길게 누르기로 같은 이름 창을 연다',()=>{
  const r=setup({tracking:true}),before=JSON.stringify(r.doc),select=r.input('[data-purchase-select]');
  select.ontouchstart({touches:[{clientX:0,clientY:0}]});select.ontouchmove({touches:[{clientX:20,clientY:0}]});select.oncontextmenu({preventDefault(){}});assert.equal(r.names.length,0,'스크롤은 이름 창을 열지 않음');
  select.ontouchstart({touches:[{clientX:0,clientY:0}]});select.oncontextmenu({preventDefault(){}});assert.equal(r.names.length,1);assert.equal(JSON.stringify(r.doc),before);
  r.names[0].onSave('내 매수 계획');assert.equal(r.item.buyPlan.cardName,'내 매수 계획');assert.match(r.html(),/<strong>내 매수 계획<\/strong>/);assert.equal(r.item.name,'테스트 종목');assert.equal(r.item.shares,10);
  r.input('[data-purchase-rename]').onclick();assert.equal(r.names.at(-1).cardName,'내 매수 계획');r.names.at(-1).onSave('');assert.equal(Object.hasOwn(r.item.buyPlan,'cardName'),false);assert.equal(JSON.stringify(r.doc),before);
  r.edit();r.form.cardName.value='계획 창 이름';r.submit();assert.equal(r.item.buyPlan.cardName,'계획 창 이름');r.edit();assert.equal(r.form.cardName.value,'계획 창 이름');
  r.form.cardName.value='';r.submit();assert.equal(Object.hasOwn(r.item.buyPlan,'cardName'),false);assert.equal(r.item.name,'테스트 종목');
});

test('분할매수 목록: 카드 이름이 없으면 종목명을 굵게·코드를 아래 줄에, 같은 이름의 다른 코드는 모바일에도 코드 줄을 보이고 카드 이름은 그대로 둔다',()=>{
  const r=setup(),card=id=>new RegExp(`<button class="([^"]*)" type="button" data-purchase-select="${id}"[^>]*>(.*?)</button>`).exec(r.html())?.slice(1).join(' | ')||'';
  assert.match(card('a'),/<strong>테스트 종목<\/strong><span class="plan-count[^"]*">.*<span class="plan-title">111111<\/span>/);
  assert.doesNotMatch(card('a'),/show-code/);
  r.input('[data-purchase-rename]').onclick();assert.equal(r.names.at(-1).name,'테스트 종목','이름 창도 비웠을 때 보일 종목명');
  r.doc.allocation.groups.push({id:'g2',name:'다른 계좌',items:[{id:'b',name:'테스트 종목',ticker:'222222',amount:5,buyPlan:{lines:{names:['25선'],budget:5}}},{id:'c',name:'',ticker:'333333',amount:5,buyPlan:{lines:{names:['25선'],budget:5}}}]});
  r.render();assert.match(card('a'),/^plan-item active show-code \| <span class="plan-row"><strong>테스트 종목<\/strong>.*<span class="plan-title">111111<\/span>/);assert.match(card('b'),/^plan-item show-code \|.*<span class="plan-title">222222<\/span>/);
  assert.match(card('c'),/^plan-item \| <span class="plan-row"><strong>333333<\/strong><span class="plan-count/,'종목 이름이 없으면 코드');
  r.item.buyPlan.cardName='내 매수 카드';const before=JSON.stringify(r.doc);r.render();
  assert.match(card('a'),/^plan-item active \|.*<strong>내 매수 카드<\/strong><span class="plan-count[^"]*">.*<span class="plan-title">테스트 종목<\/span>/,'카드 이름이 중복되지 않으면 모바일 보조 줄은 숨김');
  assert.equal(JSON.stringify(r.doc),before,'목록을 그려도 기록은 그대로');
  // 사례 A: 중복 카드 이름 + 서로 다른 종목명 → 실제 종목명으로 구분
  r.doc.allocation.groups[1].items[0].name='다른 ETF 종목';r.doc.allocation.groups[1].items[0].buyPlan.cardName='내 매수 카드';r.render();
  assert.match(card('a'),/^plan-item active show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">테스트 종목<\/span>/,'사례 A: 다른 코드에 같은 카드 이름이면 종목명으로 구분');
  assert.match(card('b'),/^plan-item show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">다른 ETF 종목<\/span>/);
  // 사례 B: 중복 카드 이름 + 동일한 종목명 → 종목 코드로 구분
  r.doc.allocation.groups[1].items[0].name='테스트 종목';r.render();
  assert.match(card('a'),/^plan-item active show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">111111<\/span>/,'사례 B: 중복 카드 이름에 종목명까지 같으면 종목 코드로 구분');
  assert.match(card('b'),/^plan-item show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">222222<\/span>/);
  // 사례 C: 중복 카드 이름 + 종목명도 카드 이름과 동일 → 종목 코드로 구분
  r.item.name='내 매수 카드';r.doc.allocation.groups[1].items[0].name='내 매수 카드';r.render();
  assert.match(card('a'),/^plan-item active show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">111111<\/span>/,'사례 C: 카드 이름과 종목명이 모두 같아도 종목 코드로 구분');
  assert.match(card('b'),/^plan-item show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">222222<\/span>/);
  // 코드 대체 후 연쇄 재충돌(3개·4개, 정순·역순): 개수·순서와 무관하게 각자의 종목 코드로 구분, 비충돌 종목은 종목명 유지
  r.doc.allocation.groups[1].items[0].name='111111';
  r.doc.allocation.groups[1].items[1]={id:'c',name:'222222',ticker:'333333',amount:5,buyPlan:{cardName:'내 매수 카드',lines:{names:['25선'],budget:5}}};
  r.doc.allocation.groups[1].items.push({id:'d',name:'333333',ticker:'444444',amount:5,buyPlan:{cardName:'내 매수 카드',lines:{names:['25선'],budget:5}}},{id:'e',name:'구분되는 ETF',ticker:'555555',amount:5,buyPlan:{cardName:'내 매수 카드',lines:{names:['25선'],budget:5}}});
  r.render();
  assert.match(card('a'),/^plan-item active show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">111111<\/span>/,'4개 연쇄 충돌 A');
  assert.match(card('b'),/^plan-item show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">222222<\/span>/,'4개 연쇄 충돌 B');
  assert.match(card('c'),/^plan-item show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">333333<\/span>/,'4개 연쇄 충돌 C');
  assert.match(card('d'),/^plan-item show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">444444<\/span>/,'4개 연쇄 충돌 D');
  assert.match(card('e'),/^plan-item show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">구분되는 ETF<\/span>/,'같은 카드 이름이라도 종목명으로 구분되면 종목명 유지');
  r.doc.allocation.groups.reverse();r.doc.allocation.groups[0].items.reverse();r.render();
  assert.match(card('a'),/<span class="plan-title">111111<\/span>/,'역순 배치 A');
  assert.match(card('b'),/<span class="plan-title">222222<\/span>/,'역순 배치 B');
  assert.match(card('c'),/<span class="plan-title">333333<\/span>/,'역순 배치 C');
  assert.match(card('d'),/<span class="plan-title">444444<\/span>/,'역순 배치 D');
  assert.match(card('e'),/<span class="plan-title">구분되는 ETF<\/span>/,'역순 배치 비충돌 E');
  r.doc.allocation.groups[0].items.reverse();r.doc.allocation.groups.reverse();r.doc.allocation.groups[1].items.splice(1);
  // 카드 이름이 있는 항목과 없는 항목 사이의 표시 이름 충돌
  r.doc.allocation.groups[1].items[0].name='내 매수 카드';delete r.doc.allocation.groups[1].items[0].buyPlan.cardName;r.render();
  assert.match(card('a'),/^plan-item active show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">111111<\/span>/,'카드 이름 있는 항목과 없는 항목이 같은 표시 이름이면 둘 다 구분');
  assert.match(card('b'),/^plan-item show-code \|.*<strong>내 매수 카드<\/strong>.*<span class="plan-title">222222<\/span>/);
  // 중복 해소 시 불필요한 보조 표시 제거
  r.item.name='테스트 종목';r.doc.allocation.groups[1].items[0].name='다른 ETF 종목';r.render();
  assert.doesNotMatch(card('a'),/show-code/,'중복이 해소되면 다시 숨김');
  assert.match(card('a'),/<span class="plan-title">테스트 종목<\/span>/,'중복 해소 후 PC 보조 줄은 원래 종목명');
});
test('분할매수 제목: 이름 끝 괄호는 꼬리표로 보이고 목록·자산 종목 이름은 그대로 둔다',()=>{
  const r=setup();r.item.name='테스트 종목(연저펀)';const before=JSON.stringify(r.doc);r.render();
  assert.match(r.html(),/<h1[^>]*><button class="bp-title-btn"[^>]*><span class="bp-title-text">테스트 종목 <span class=\"title-tag\">연저펀<\/span><\/span><span class="bp-dd" aria-hidden="true">▾<\/span><\/button><\/h1>/);
  assert.match(r.html(),/<strong>테스트 종목\(연저펀\)<\/strong>/,'목록 카드는 전체 이름');
  assert.equal(JSON.stringify(r.doc),before,'화면 표시만 바꾸고 기록은 그대로');
});
test('분할매수 제목·목록 카드·이름 창은 매수 우선순위 첫 종목(매수 반영 대상) 이름을 따르고 카드 이름·기록은 그대로 둔다',()=>{
  const r=setup();r.item.name='테스트 종목(연저펀)';const {move}=linkedAccounts(r);r.doc.allocation.groups[1].items[0].name='테스트 종목(ISA)';r.render();
  const card=()=>/data-purchase-select="a"[^>]*>(.*?)<\/button>/.exec(r.html())?.[1]||'';
  assert.match(r.html(),/<h1[^>]*><button class="bp-title-btn"[^>]*><span class="bp-title-text">테스트 종목 <span class=\"title-tag\">연저펀<\/span><\/span><span class="bp-dd" aria-hidden="true">▾<\/span><\/button><\/h1>/,'순서를 바꾸지 않으면 계획을 둔 종목');
  const items=()=>JSON.stringify(r.doc.allocation.groups.flatMap(g=>g.items.map(({buyPlan,...it})=>it))),before=items();move('b',-1);
  assert.match(r.html(),/<h1[^>]*><button class="bp-title-btn"[^>]*><span class="bp-title-text">테스트 종목 <span class=\"title-tag\">ISA<\/span><\/span><span class="bp-dd" aria-hidden="true">▾<\/span><\/button><\/h1>/,'매수 반영 대상이 바뀌면 제목도');
  assert.match(r.html(),/aria-label="테스트 종목\(ISA\) 분할매수 계획 수정"/);assert.match(card(),/<strong>테스트 종목\(ISA\)<\/strong>/,'목록 카드도 같은 이름');
  r.input('[data-purchase-rename]').onclick();assert.equal(r.names.at(-1).name,'테스트 종목(ISA)','이름 창의 기본 이름도 같은 종목');
  assert.equal(r.item.name,'테스트 종목(연저펀)');assert.equal(items(),before,'자산 종목 이름·보유량은 그대로');assert.deepEqual(Array.from(r.item.buyPlan.buyPriority),['b','a','c'],'저장은 화살표의 순서뿐');
  r.item.buyPlan.cardName='내 카드';r.render();assert.match(card(),/<strong>내 카드<\/strong>.*<span class="plan-title">테스트 종목\(ISA\)<\/span>/,'카드 이름이 있으면 아래 줄에 반영 대상 종목 이름');
  assert.match(r.html(),/<h1[^>]*><button class="bp-title-btn"[^>]*><span class="bp-title-text">내 카드<\/span><span class="bp-dd" aria-hidden="true">▾<\/span><\/button><\/h1>/,'카드 이름이 있으면 제목도 계획 이름');
  assert.match(r.html(),/aria-label="내 카드 분할매수 계획 수정"/);
  r.item.buyPlan.cardName='미국방산(ITA)';r.render();
  assert.match(r.html(),/<h1[^>]*><button class="bp-title-btn"[^>]*><span class="bp-title-text">미국방산 <span class=\"title-tag\">ITA<\/span><\/span><span class="bp-dd" aria-hidden="true">▾<\/span><\/button><\/h1>/,'계획 이름 끝 괄호도 제목 꼬리표로');
  move('a',-1);delete r.item.buyPlan.cardName;r.render();assert.match(r.html(),/<h1[^>]*><button class="bp-title-btn"[^>]*><span class="bp-title-text">테스트 종목 <span class=\"title-tag\">연저펀<\/span><\/span><span class="bp-dd" aria-hidden="true">▾<\/span><\/button><\/h1>/,'카드 이름을 비우면 매수 반영 대상 종목 이름');
  const w=setup({wait:'25개월선'});w.item.buyPlan.cardName='미국30년국채';w.render();
  assert.match(w.html(),/<div class="title-row"><h1><button class="bp-title-btn"[^>]*><span class="bp-title-text">미국30년국채<\/span><span class="bp-dd" aria-hidden="true">▾<\/span><\/button><\/h1>/,'매수대기 제목도 카드 이름 우선');
});
test('분할매수 요약 카드: 현재가 옆에 다음 회차까지 %를, 제목 줄에 완료/전체 회차(부분 체결 개수 따로)를 두고 매수대기는 기존 시세 줄을 쓴다',()=>{
  const price=r=>(r.html().match(/<div class="bp-price">.*?<\/div>/)||[''])[0];
  const usd=setup({currency:'USD',price:57.61,ma:{'42일선':57.71,'60일선':57.9},names:['42일선','60일선'],end:null,budget:5000});
  assert.equal(price(usd),'<div class="bp-price"><strong class="bp-now">$57.61</strong><span class="bp-next">다음 42일선 1차 +0.17%</span></div>');
  assert.match(usd.html(),countText(0,4));
  const manual=setup({manual:true,price:10500});assert.match(price(manual),/<strong class="bp-now">₩10500<\/strong><span class="bp-badge due"><i class="bp-pulse"><\/i>도달 1회 · 미체결<\/span>/);assert.match(manual.html(),countText(0,1));
  assert.match(setup({legacy:true}).html(),/<span class="bp-count done">1 \/ 1회 완료 \(100%\)<\/span>/,'완료 회차 수는 목록 카드(1/1)와 같은 표기');
  const r=setup({manual:true,price:10500});
  r.item.buyPlan.stages=[{id:'s1',price:10000,shares:8,amount:8,done:true,actual:8},{id:'s2',price:10200,shares:3,plannedShares:8,amount:8.2,partial:true,actual:3.06},{id:'s3',price:10400,shares:8,amount:8.4}];r.render();
  assert.match(r.html(),/<span class="bp-count">1 \/ 3회 완료 \(33%\)<small> · 부분 1<\/small><\/span>/,'부분 체결은 완료에 넣지 않고 개수만 덧붙임');
  const line=r=>(r.html().match(/<p class="quote-line">.*?<\/p>/)||[''])[0];
  assert.equal(line(setup({wait:'25선',ma:{'25선':9800}})),'<p class="quote-line"><strong class="quote-now">₩10000</strong><span class="quote-state">매수대기</span><span class="quote-round">25선까지 기다립니다.</span></p>');
});
test('분할매수 현재·목표·회차는 모든 계좌 기준으로 표시하고 계좌 변경 알림에도 갱신한다',()=>{
  const r=setup({budget:50,tracking:true});r.item.target=40;
  const other={id:'b',name:'같은 ETF의 다른 계좌',ticker:'A222222',amount:15};
  r.doc.allocation.groups.push({id:'g2',name:'다른 계좌',items:[other,{id:'x',name:r.item.name,ticker:'333333',amount:50}]});
  const before=JSON.stringify(r.doc);r.render();r.initialize();assert.equal(JSON.stringify(r.doc),before);
  assert.match(visibleText(r.html()),/목표 40% · 목표까지 15만원/);assert.match(visibleText(r.html()),/25\.0% \/ 40%/);assert.doesNotMatch(r.html(),/<b>자산 배분<\/b>|전체 계좌 · 현재/,'제목 아래 줄은 꼬리표·계좌 글자 없이 현재 비중부터');assert.match(r.html(),/purchase-qty">15주</);
  other.amount=20;r.emit();assert.match(visibleText(r.html()),/목표 40% · 목표까지 10만원/);assert.match(visibleText(r.html()),/30\.0% \/ 40%/);assert.match(r.html(),/purchase-qty">10주</);
  r.prices.stocks['222222'].close=20000;r.emit();assert.match(visibleText(r.html()),/목표 40% · 목표 도달/);assert.match(visibleText(r.html()),/40\.0% \/ 40%/);assert.equal(r.inputs('[data-purchase-buy]').length,0);assert.equal(r.rules().length,0);
  r.doc.allocation.total=200;r.emit();assert.match(visibleText(r.html()),/목표 40% · 목표까지 40만원/);assert.match(visibleText(r.html()),/20\.0% \/ 40%/);assert.match(r.html(),/purchase-qty">20주</);assert.equal(r.item.buyPlan.lines.budget,50);
});
test('분할매수 계획 창의 기본 목표·다시 계산·미리보기는 전체 계좌 합을 쓰고 체결은 고른 계좌에만 반영한다',()=>{
  const r=setup({budget:50,tracking:true});r.doc.allocation.groups[0].target=40;
  const other={id:'b',ticker:'111111',tradeTicker:'222222',amount:15};r.doc.allocation.groups[0].items.push(other);
  r.initialize();r.edit();assert.equal(r.form.lineTarget.value,'','상위 그룹 목표만 있으면 물려받지 않음');assert.match(r.element('lineTargetNote').innerHTML,/목표가 없습니다/);
  r.item.section='공통';other.section='공통';r.doc.allocation.groups[0].sections=[{name:'공통',target:40}];
  r.element('purchaseDialog').close();r.edit();assert.equal(r.form.lineTarget.value,40,'소분류 목표를 읽기 전용으로 표시');assert.match(r.element('lineTargetNote').innerHTML,/소분류 목표.*assets\.html#alloc/);
  assert.match(r.element('purchasePicked').innerHTML,/선택 항목 10%.*전체 계좌 25%/);
  r.element('lineBudgetReset').onclick();assert.equal(r.form.lineBudget.value,'15');assert.match(r.element('lineBudgetNote').textContent,/전체 계좌 보유 25만원/);assert.match(r.element('linePreview').innerHTML,/15주/);
  r.submit();assert.equal(r.item.buyPlan.lines.budget,15);r.change('[data-purchase-buy]',true);
  assert.equal(r.item.shares,25);assert.equal(other.amount,15);assert.equal(r.doc.allocation.trades['buy:a:end'].items[0].id,'a');assert.match(visibleText(r.html()),/목표 40%/);assert.match(visibleText(r.html()),/40\.0% \/ 40%/);
  r.change('[data-purchase-buy]',false);assert.equal(r.item.shares,10);assert.equal(other.amount,15);assert.match(r.html(),/<span class="bp-weight">25\.0% \/ 40%<\/span>/);
});

test('자산 배분 목표 21%→21.5%: 분할매수 제목·총 매수 금액·회차·알림·계획 창이 함께 바뀌고 체결 기록은 그대로 둔다',()=>{
  const r=setup({budget:200,end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':20000}});
  r.doc.allocation.total=1000;r.item.target=21;r.item.buyPlan.lines.target=21;r.item.buyPlan.notify={stages:true};r.initialize();r.render();
  assert.match(visibleText(r.html()),/목표 21% · 목표까지 200만원/);assert.match(r.html(),/bp-weight">1(?:\.0)?% \/ /);
  const first=r.inputs('[data-purchase-buy-shares]')[0];first.value='10';first.onchange();assert.equal(r.item.shares,20);
  const buys=JSON.stringify(r.item.buyPlan.buys),trades=JSON.stringify(r.doc.allocation.trades),rules=r.rules().length,before=JSON.parse(JSON.stringify(r.doc.allocation));
  const open=()=>r.inputs('[data-purchase-buy-shares]').filter(x=>!x.attrs.value||x.attrs.value==='0').map(x=>Number(x.attrs.max)).reduce((n,v)=>n+v,0),planned=open();
  r.item.target=21.5;assert.deepEqual([...r.sync(before)],['a']);r.emit();
  assert.equal(r.item.buyPlan.lines.budget,205,'21.5% × 1,000만원 − 보유 20만원 + 체결 10만원');assert.equal(Object.hasOwn(r.item.buyPlan.lines,'target'),false);
  assert.match(visibleText(r.html()),/목표 21\.5% · 목표까지 195만원/);assert.match(r.html(),/bp-weight">2(?:\.0)?% \/ /);
  assert.ok(open()>planned,'미체결 회차 수량이 새 목표만큼 늘어남');assert.equal(r.rules().length,rules);
  assert.equal(JSON.stringify(r.item.buyPlan.buys),buys,'부분 체결 기록 유지');assert.equal(JSON.stringify(r.doc.allocation.trades),trades,'자산 반영 기록 유지');
  r.edit();assert.equal(r.form.lineTarget.value,21.5);assert.equal(r.form.lineBudget.value,'205');assert.match(r.element('lineBudgetNote').textContent,/목표 21\.5%/);assert.doesNotMatch(r.element('lineBudgetNote').textContent,/직접 고친 금액/);
  r.submit();assert.equal(Object.hasOwn(r.item.buyPlan.lines,'target'),false,'계획 창 저장은 목표를 계획에 따로 저장하지 않음');assert.equal(r.item.buyPlan.lines.budget,205);assert.equal(JSON.stringify(r.item.buyPlan.buys),buys);
});
test('계획 창 목표는 자산 배분 목표를 읽기만 하고 옛 계획 목표는 자산 배분 목표가 없을 때만 유지한다',()=>{
  const r=setup({budget:50});r.item.buyPlan.lines.target=30;r.initialize();r.render();
  assert.match(r.html(),/목표 30% \(계획 목표\)/);
  r.edit();assert.equal(r.form.lineTarget.value,30);assert.match(r.element('lineTargetNote').innerHTML,/옛 목표/);r.submit();assert.equal(r.item.buyPlan.lines.target,30,'자산 배분 목표가 없으면 기존 목표 유지');
  r.item.target=25;r.render();assert.match(visibleText(r.html()),/목표 25% · 목표까지/);assert.doesNotMatch(r.html(),/계획 목표/);
  r.edit();assert.equal(r.form.lineTarget.value,25);assert.match(r.element('lineTargetNote').innerHTML,/종목 목표.*분할매도·재매수와 함께/);
  assert.equal(r.form.lineBudget.value,'50','기존 계획의 저장 예산은 창을 열어도 바꾸지 않음');
  r.submit();assert.equal(Object.hasOwn(r.item.buyPlan.lines,'target'),false,'자산 배분 목표가 있으면 옛 목표를 지워 중복 저장을 없앰');assert.equal(r.item.buyPlan.lines.budget,50);
  delete r.item.target;r.edit();assert.equal(r.form.lineTarget.value,'');assert.match(r.element('lineTargetNote').innerHTML,/목표가 없습니다/);
});
test('계획 창을 연 동안 다른 탭에서 목표가 바뀌면 고치지 않은 총 매수 금액은 새 금액을 유지하고 직접 고친 금액은 저장한다',()=>{
  const r=setup({budget:200});r.doc.allocation.total=1000;r.item.target=21;r.initialize();r.render();
  r.edit();assert.equal(r.form.lineBudget.value,'200');
  const before=JSON.parse(JSON.stringify(r.doc.allocation));r.item.target=21.5;r.sync(before);assert.equal(r.item.buyPlan.lines.budget,205);
  r.submit();assert.equal(r.item.buyPlan.lines.budget,205,'창에 남은 옛 금액으로 되돌리지 않음');
  r.edit();r.form.lineBudget.value='150';r.form.lineBudget.oninput();r.submit();assert.equal(r.item.buyPlan.lines.budget,150,'직접 고친 금액은 그대로 저장');
});
test('시작선 150시선: 앞선 시선은 제외하고 선택한 시선부터 3등분·수량·도달 알림을 만든다',()=>{
  const names=['25선','32선','42선','60선','80선','125선','150선','25일선','32일선'];
  const r=setup({names,end:null,budget:100,price:9000,ma:{'25선':8000,'125선':9000,'150선':10000,'25일선':13000,'32일선':16000}});
  r.edit();r.form.lineSet.value='all';r.form.lineStartPeriod.value='150';r.form.lineStartUnit.value='선';r.form.lineLastPeriod.value='32';r.form.lineLastUnit.value='일선';r.submit();
  assert.equal(r.item.buyPlan.lines.startLine,'150선');
  assert.deepEqual(Array.from(r.item.buyPlan.lines.names),['150선','25일선','32일선']);
  assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),['150선:0','150선:1','150선:2','25일선:0','25일선:1','25일선:2','32일선:0']);
  assert.doesNotMatch(r.html(),/purchase-qty">0주<|25선<span|125선<span/);
  r.item.buyPlan.notify={stages:true};const rules=r.rules();assert.equal(rules[0].targetPrice,10000);assert.equal(rules[1].targetPrice,11000);assert.equal(rules[2].targetPrice,12000);assert.equal(rules.length,7);
  r.edit();assert.equal(r.form.lineStartPeriod.value,150);assert.equal(r.form.lineStartUnit.value,'선');assert.equal(r.form.lineLastPeriod.value,32);assert.equal(r.form.lineLastUnit.value,'일선');
  const before=JSON.stringify(r.item.buyPlan);r.submit();assert.equal(JSON.stringify(r.item.buyPlan),before);
});

test('시작선: 시·일·주·월마다 1~400 기간을 선택하고 기본 목록에 없는 기간도 종목에 저장한다',()=>{
  for(const [unit,set] of [['선','hour'],['일선','day'],['주선','week'],['개월선','month']])for(const period of [1,20,150,400]){
    const r=setup({names:[`25${unit}`,`32${unit}`],end:null,budget:100,ma:{[`150${unit}`]:10000,[`${period}${unit}`]:9000}});
    r.edit();r.form.lineSet.value=set;r.form.lineStartPeriod.value=String(period);r.form.lineStartUnit.value=unit;r.form.lineLastPeriod.value=String(Math.max(150,period));r.form.lineLastUnit.value=unit;r.submit();
    assert.equal(r.alerts.length,0);assert.equal(r.item.buyPlan.lines.names[0],`${period}${unit}`);
    assert.ok(r.item.buyPlan.lines.names.every(n=>parseInt(n)>=period));
    assert.ok(r.inputs('[data-purchase-buy]').length>0);
    r.edit();assert.equal(r.form.lineSet.value,set);assert.equal(r.form.lineStartPeriod.value,period);assert.equal(r.form.lineStartUnit.value,unit);
  }
});

test('시작선 변경: 완료·부분 체결 가격과 수량·잔량·자산 반영 기록을 보존하고 다른 종목은 바꾸지 않는다',()=>{
  const r=setup({names:['25선','32선','150선'],end:null,budget:100,price:9000,ma:{'25선':10000,'32선':13000,'150선':16000}});
  const other={id:'b',name:'다른 종목',ticker:'222222',shares:3,buyPlan:{lines:{names:['25주선','32주선'],budget:10}}};r.doc.allocation.groups[0].items.push(other);
  r.change('[data-purchase-buy-shares]',7);
  const complete=r.inputs('[data-purchase-buy]').find(x=>x.dataset.key==='32선:0');complete.checked=true;complete.onchange();
  const before=JSON.stringify({buys:r.item.buyPlan.buys,trades:r.doc.allocation.trades,shares:r.item.shares,other});
  r.edit();r.form.lineSet.value='hour';r.form.lineStartPeriod.value='150';r.form.lineStartUnit.value='선';r.form.lineLastPeriod.value='150';r.form.lineLastUnit.value='선';r.submit();
  assert.equal(JSON.stringify({buys:r.item.buyPlan.buys,trades:r.doc.allocation.trades,shares:r.item.shares,other}),before);
  const keys=r.inputs('[data-purchase-buy]').map(x=>x.dataset.key);assert.deepEqual(keys,['25선:0','32선:0','150선:0']);
  assert.match(r.html(),/부분 체결/);assert.match(r.html(),/<small> · 부분 1<\/small>/);assert.match(r.html(),/매수 완료 <b>1 \/ \d+회/);
  r.edit();r.form.lineStartPeriod.value='25';r.submit();
  assert.equal(JSON.stringify({buys:r.item.buyPlan.buys,trades:r.doc.allocation.trades,shares:r.item.shares,other}),before);
  assert.equal(r.inputs('[data-purchase-buy]').filter(x=>x.dataset.key==='25선:0').length,1);
});

test('시작선 시세 대기: 목표가가 있어도 새 매수·알림을 만들지 않고 기존 체결만 유지한다',()=>{
  const r=setup({names:['25선','150선'],budget:100,end:20000,ma:{'25선':10000}});
  r.change('[data-purchase-buy-shares]',7);const before=JSON.stringify({buys:r.item.buyPlan.buys,trades:r.doc.allocation.trades,shares:r.item.shares});
  r.edit();r.form.lineSet.value='hour';r.form.lineStartPeriod.value='150';r.form.lineStartUnit.value='선';r.submit();
  assert.equal(r.inputs('[data-purchase-buy]').length,1);assert.match(r.html(),/매수 시작 이동평균선 150시선의 시세를 기다리는 중/);
  assert.equal(JSON.stringify({buys:r.item.buyPlan.buys,trades:r.doc.allocation.trades,shares:r.item.shares}),before);
  r.prices.stocks['111111'].ma['150선']=16000;r.render();assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),['25선:0','150선:0','end']);
});

test('잘못된 시작선 기간은 저장하지 않고 기존 계획·체결을 보존한다',()=>{
  for(const value of ['', '0','401','1.5']){
    const r=setup(),before=JSON.stringify(r.doc);r.edit();r.form.lineStartPeriod.value=value;r.submit();
    assert.equal(JSON.stringify(r.doc),before);assert.match(r.alerts[0],/1~400의 정수/);
  }
});

test('마지막 매수선 직접 입력: 기본 목록에 없는 40일선까지 계획·수량·알림을 만들고 다시 열어 유지한다',()=>{
  const r=setup({names:['25일선','32일선'],end:null,budget:100,price:9000,ma:{'25일선':10000,'32일선':13000,'40일선':16000,'42일선':19000}});
  r.edit();r.form.lineLastPeriod.value='40';r.form.lineLastUnit.value='일선';r.submit();
  assert.equal(r.alerts.length,0);assert.deepEqual(Array.from(r.item.buyPlan.lines.names),['25일선','32일선','40일선']);
  assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),['25일선:0','25일선:1','25일선:2','32일선:0','32일선:1','32일선:2','40일선:0']);
  assert.match(r.html(),/class="bp-t blue" text-anchor="end">₩16000<\/text>/);assert.match(r.html(),/>40일<\/button><\/div>(?:<p class="bp-average-note">[^<]+<\/p>)?<\/section>/);assert.doesNotMatch(r.html(),/42일선<span|purchase-qty">0주</);
  r.item.buyPlan.notify={stages:true};assert.equal(r.rules().length,7);assert.equal(r.rules().at(-1).targetPrice,16000);
  r.edit();assert.equal(r.form.lineLastPeriod.value,40);assert.equal(r.form.lineLastUnit.value,'일선');assert.equal(r.form.lineSet.value,'day');
  const before=JSON.stringify(r.item.buyPlan);r.submit();assert.equal(JSON.stringify(r.item.buyPlan),before);
  r.edit();r.form.lineLastPeriod.value='60';r.prices.stocks['111111'].ma['60일선']=22000;r.submit();
  assert.deepEqual(Array.from(r.item.buyPlan.lines.names),['25일선','32일선','42일선','60일선'],'종료선을 늘리면 기존 단계 묶음의 중간선도 포함');
});

test('마지막 매수선: 시·일·주·월 모두 1~400 직접 입력과 시작·종료 동일 선을 지원한다',()=>{
  for(const [unit,set] of [['선','hour'],['일선','day'],['주선','week'],['개월선','month']])for(const period of [1,20,150,400]){
    const r=setup({names:[`1${unit}`],end:null,budget:50,price:9000,ma:{[`1${unit}`]:10000,[`${period}${unit}`]:13000}});
    r.edit();r.form.lineSet.value=set;r.form.lineLastPeriod.value=String(period);r.form.lineLastUnit.value=unit;r.submit();
    assert.equal(r.alerts.length,0);assert.equal(r.item.buyPlan.lines.names.at(-1),`${period}${unit}`);
    assert.ok(r.item.buyPlan.lines.names.every(n=>parseInt(n)<=period));
    assert.equal(r.inputs('[data-purchase-buy]').at(-1).dataset.key,`${period}${unit}:0`);
    if(period===1)assert.equal(r.inputs('[data-purchase-buy]').length,1);
    r.edit();assert.equal(r.form.lineLastPeriod.value,period);assert.equal(r.form.lineLastUnit.value,unit);
  }
});

test('마지막 매수선은 단계 묶음 밖의 단위도 종료점으로 포함하고 150시선부터 해당 선까지 계산한다',()=>{
  const r=setup({names:['25선','150선'],end:null,budget:100,price:9000,ma:{'150선':10000,'20일선':13000,'25일선':16000}});
  r.edit();r.form.lineSet.value='hour';r.form.lineStartPeriod.value='150';r.form.lineLastPeriod.value='20';r.form.lineLastUnit.value='일선';r.submit();
  assert.equal(r.alerts.length,0);assert.deepEqual(Array.from(r.item.buyPlan.lines.names),['150선','20일선']);
  assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),['150선:0','150선:1','150선:2','20일선:0']);
});

test('종료선 변경: 완료·부분 체결·잔량·자산·다른 종목 기록을 유지하고 종료선 시세가 없으면 기다린다',()=>{
  const r=setup({names:['25일선','32일선','42일선'],end:null,budget:100,price:9000,ma:{'25일선':10000,'32일선':13000,'42일선':16000}});
  r.change('[data-purchase-buy-shares]',7);const complete=r.inputs('[data-purchase-buy]').find(x=>x.dataset.key==='32일선:0');complete.checked=true;complete.onchange();
  const other={id:'b',name:'다른 종목',ticker:'222222',shares:5,buyPlan:{lines:{names:['25개월선','32개월선'],budget:10}}};r.doc.allocation.groups[0].items.push(other);
  const before=JSON.stringify({buys:r.item.buyPlan.buys,trades:r.doc.allocation.trades,shares:r.item.shares,other});
  r.edit();r.form.lineLastPeriod.value='40';r.submit();
  assert.equal(JSON.stringify({buys:r.item.buyPlan.buys,trades:r.doc.allocation.trades,shares:r.item.shares,other}),before);
  assert.match(r.html(),/마지막 목표 40일선의 시세를 기다리는 중/);assert.match(r.html(),/부분 체결/);
  assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),['25일선:0','32일선:0']);
  r.prices.stocks['111111'].ma['40일선']=15000;r.render();assert.ok(r.inputs('[data-purchase-buy]').some(x=>x.dataset.key==='40일선:0'));
  r.edit();r.form.lineLastPeriod.value='25';r.submit();
  assert.equal(JSON.stringify({buys:r.item.buyPlan.buys,trades:r.doc.allocation.trades,shares:r.item.shares,other}),before);
  assert.deepEqual(Array.from(r.item.buyPlan.lines.names),['25일선']);
});

test('잘못된 종료선 기간·시작선보다 앞선 종료선은 저장하지 않으며 마지막 목표가 직접 입력이면 종료선 입력을 쓰지 않는다',()=>{
  for(const value of ['', '0','401','1.5']){
    const r=setup({names:['25일선','32일선'],end:null}),before=JSON.stringify(r.doc);r.edit();r.form.lineLastPeriod.value=value;r.submit();
    assert.equal(JSON.stringify(r.doc),before);assert.match(r.alerts[0],/마지막 목표 평균선 기간은 1~400/);
  }
  for(const [period,unit] of [['20','일선'],['400','선']]){
    const r=setup({names:['25일선','32일선'],end:null}),before=JSON.stringify(r.doc);r.edit();r.form.lineLastPeriod.value=period;r.form.lineLastUnit.value=unit;r.submit();
    assert.equal(JSON.stringify(r.doc),before);assert.match(r.alerts[0],/시작선과 같거나 뒤/);
  }
  const r=setup({names:['25일선','32일선']}),before=JSON.stringify(r.item.buyPlan);r.edit();r.form.lineLastPeriod.value='';r.submit();
  assert.equal(r.alerts.length,0);assert.equal(JSON.stringify(r.item.buyPlan),before);
});

test('계획 목록: 선택한 계획만 표시하고 체결은 그 종목에만 반영하며 선택·새로 그리기는 기록을 바꾸지 않는다',()=>{
  const r=setup(),other={id:'b',name:'다른 종목',ticker:'222222',shares:3,buyPlan:{lines:{names:['25선'],end:10000,budget:5}}};
  r.doc.allocation.groups.push({id:'g2',name:'다른 계좌',items:[other]});r.prices.stocks['222222']={kind:'국내',close:10000,asOf:'2026-01-02'};
  const before=JSON.stringify(r.doc);r.render();
  assert.equal(r.inputs('[data-purchase-select]').length,2);assert.match(r.html(),/data-purchase-item="a"/);assert.doesNotMatch(r.html(),/data-purchase-item="b"/);
  r.inputs('[data-purchase-select]').find(x=>x.dataset.purchaseSelect==='b').onclick();
  assert.match(r.html(),/data-purchase-item="b"/);assert.doesNotMatch(r.html(),/data-purchase-item="a"/);assert.equal(JSON.stringify(r.doc),before);
  assert.equal(r.inputs('[data-purchase-select]').find(x=>x.dataset.purchaseSelect==='b').attrs['aria-pressed'],'true');
  r.change('[data-purchase-buy-shares]',2);assert.equal(other.shares,5);assert.equal(r.item.shares,10);assert.equal(r.item.buyPlan.buys,undefined);
  r.render();assert.match(r.html(),/data-purchase-item="b"/);assert.match(r.html(),/부분 체결/);
  delete other.buyPlan;r.render();assert.match(r.html(),/data-purchase-item="a"/);assert.doesNotMatch(r.html(),/data-purchase-item="b"/);
  delete r.item.buyPlan;r.render();assert.match(r.html(),/계획 없음/);assert.match(r.html(),/아직 분할매수 계획이 없습니다/);
  r.doc.allocation.groups=[];r.render();assert.match(r.html(),/분할매수할 종목을 추가하세요/);assert.match(r.html(),/id="addPurchase"/);
});

test('기간 순서가 섞여도 회차표·도달 칩·편집 미리보기에는 실제 기준가가 낮은 순서로 표시한다',()=>{
  const r=setup({budget:100,end:null,names:['25일선','32일선','60개월선','80개월선'],price:11000,ma:{'25일선':14000,'32일선':12000,'60개월선':9000,'80개월선':15000}});
  const before=JSON.stringify({doc:r.doc,prices:r.prices}),card=()=>summaryCard(r);
  const rows=Array.from(r.ctx.historyModel);
  assert.deepEqual(rows.map(r=>r.price),rows.map(r=>r.price).sort((a,b)=>a-b));
  assert.equal(rows[0].line.key,'60개월선:0');
  assert.match(card(),/도달 [1-9]회 · 미체결/);assert.doesNotMatch(card(),/최고 체결 기준가 이하/);
  r.edit();
  assert.match(r.element('lineResult').innerHTML,new RegExp(`<b>${rows.length}회</b>`));
  assert.match(r.element('linePreview').innerHTML,/60월선 1차/);
  assert.equal(JSON.stringify({doc:r.doc,prices:r.prices}),before,'렌더·계획 미리보기는 입력 기록을 바꾸지 않는다');
});

test('목표가 없이 마지막 선까지 사면 마지막 선 가격 이상인 앞 선은 회차·알림에서 빼고 카드와 계획 창에 안내한다',()=>{
  const r=setup({budget:100,end:null,names:['25일선','32일선','60개월선','80개월선'],price:11000,ma:{'25일선':14000,'32일선':12000,'60개월선':9000,'80개월선':10000}});
  const before=JSON.stringify({doc:r.doc,prices:r.prices}),card=()=>summaryCard(r);
  assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),['60개월선:0','60개월선:1','60개월선:2','80개월선:0'],'마지막 선 위의 25일선·32일선은 넣지 않는다');
  assert.match(card(),/<button[^>]*class="buy-track-note muted purchase-note-dismiss"[^>]*>마지막 목표 80월선\(₩10000\)보다 이미 위에 있는 25일선·32일선은 매수 회차에서 뺐습니다\.<\/button>/);
  assert.doesNotMatch(card(),/현재가가 이미 위에 있는 뒤 단계/);
  r.edit();
  assert.match(r.element('lineResult').innerHTML,/<small>마지막 목표 80월선\(₩10000\)보다 이미 위에 있는 25일선·32일선은 매수 회차에서 뺐습니다\.<\/small>/);
  assert.doesNotMatch(r.element('linePreview').innerHTML,/25일선|32일선/);
  assert.equal(JSON.stringify({doc:r.doc,prices:r.prices}),before,'안내만 붙이고 계획·시세는 바꾸지 않는다');
  const many=setup({budget:100,end:null,names:['25일선','32일선','42일선','60일선','80일선','60개월선'],price:9000,ma:{'25일선':12000,'32일선':12500,'42일선':13000,'60일선':13500,'80일선':14000,'60개월선':10000}});
  assert.match(many.html(),/마지막 목표 60월선\(₩10000\)보다 이미 위에 있는 25일선·32일선·42일선 등 5개 선은 매수 회차에서 뺐습니다\./,'많으면 앞 3개와 개수만');
  const target=setup({budget:100,end:15000,names:['25일선','32일선','60개월선','80개월선'],price:11000,ma:{'25일선':14000,'32일선':12000,'60개월선':9000,'80개월선':10000}});
  assert.doesNotMatch(target.html(),/매수 회차에서 뺐습니다/,'마지막 목표 가격을 직접 넣으면 기존처럼 그 가격 아래 회차를 모두 쓴다');
});

test('직접 입력의 다음 회차는 기존처럼 현재가에 가장 가까운 미도달 가격을 사용한다',()=>{
  const r=setup({manual:true,price:11000});
  r.item.buyPlan.stages=[{id:'a',price:14000,shares:8,amount:20},{id:'b',price:12000,shares:8,amount:20},{id:'c',price:16000,shares:8,amount:20}];r.render();
  assert.match(r.html(),/<span class="bp-next">다음 2차 \+9\.1%<\/span>/);
});

test('요약 카드: 진행 막대는 완료와 도달·부분 체결을 이어 칠하고, 도달 미체결 회차만 체결 대기 상자에 [체결] 버튼으로 보인다',()=>{
  // 25일선 3회(10000·12000·14000) + 32일선 1회(16000)
  const card=summaryCard,r=setup({budget:100,end:null,names:['25일선','32일선'],price:9000,ma:{'25일선':10000,'32일선':16000}});
  assert.match(card(r),/<strong class="bp-now">₩9000<\/strong><span class="bp-next">다음 25일선 1차 \+11\.1%<\/span>/);
  assert.match(card(r),/<div class="bp-bar" role="img" aria-label="4회 중 0회 완료"><i class="" style="width:0\.00%"><\/i><\/div>/);
  assert.match(card(r),countText(0,4));assert.doesNotMatch(card(r),/bp-due|buy-track-note|data-purchase-act/);
  assert.doesNotMatch(r.html(),/계산 요약|purchase-summary|남은 매수 금액|class="card panel memo"/,'돌파 계획은 계산 요약·메모 카드 없이 계좌 펼침 안 메모 줄만 둔다');assert.match(r.html(),/<div class="bp-memo"><span class="bp-memo-text is-empty">메모 없음<\/span>/);
  const before=JSON.stringify(r.doc);r.prices.stocks['111111'].close=12500;r.render();
  assert.match(card(r),/<span class="bp-badge due"><i class="bp-pulse"><\/i>도달 2회 · 미체결<\/span>/);
  assert.match(card(r),/aria-label="4회 중 0회 완료, 도달 2회"><i class="warm" style="width:50\.00%;--edge:0\.0%"><\/i>/,'도달 2회만큼 따뜻한 구간');
  assert.match(card(r),/<div class="bp-due" role="group" aria-label="기준가 도달 · 체결 대기"><div class="bp-due-row">/,'제목 줄 없이 지금 체결할 회차부터 시작하고 이름은 보조 기술에만');
  assert.deepEqual(Array.from(card(r).matchAll(/<div class="bp-due-row"><div><b><i class="bp-pulse"><\/i>([^<]+) <em>(\d+주)<\/em><\/b><small>약 [^<·]+ · <span>기준가 (\S+)보다 <i>([^<]+)<\/i><\/span><\/small>/g),m=>m.slice(1)),[['25일선 1차','25주','₩10000','+25%']]);
  assert.match(card(r),/<div class="bp-due-later"><p><span>이어서 체결할 1회<\/span><span>\d+주 · 약 [^<]+<\/span><\/p><p><span><b>25일선 2차<\/b> ₩12000<\/span><b>\d+주<\/b><\/p><\/div>/);
  assert.deepEqual(Array.from(card(r).matchAll(/data-purchase-act="a" data-key="([^"]+)"([^>]*)>/g),m=>[m[1],/disabled/.test(m[2])]),[['25일선:0',false]],'순서가 안 된 회차에는 버튼을 두지 않는다');
  assert.match(card(r),/<p class="bp-due-foot">그다음 <b>25일선 3차 ₩14000<\/b> · \+12% 남음<\/p>/);
  assert.match(card(r),/<div class="bp-tip (?:[lcr](?: below)?|s[lr])"[^>]*><b>₩12500<\/b>/,'기본 말풍선은 현재가');assert.match(card(r),/class="bp-core warn"/,'강조 회차가 도달이면 표식은 주황');assert.match(card(r),/<button class="bp-x first"[^>]*>25일<\/button>/,'칩: ·다음 없음');
  assert.match(card(r),/<button class="bp-x last"[^>]*>32일<\/button>/);
  assert.equal(JSON.stringify(r.doc),before,'화면 표시만 하고 기록은 바꾸지 않는다');
  r.change('[data-purchase-buy-shares]',1);
  assert.match(card(r),/도달 1회 · 미체결/,'부분 체결 회차는 도달 수에 다시 세지 않는다');assert.match(card(r),/<small> · 부분 1<\/small>/);
  const warmWidth=Number(card(r).match(/aria-label="4회 중 0회 완료, 도달 1회, 부분 체결 1회"><i class="warm" style="width:([\d.]+)%;--edge:0\.0%">/)[1]);
  assert.ok(warmWidth>25&&warmWidth<50,`도달 1회 + 부분 체결 비율만큼 칠함: ${warmWidth}%`);
  assert.match(card(r),/<p class="buy-track-note">25일선 1차 부분 체결 · 1주 체결, \d+주 남음<\/p>/);
  assert.deepEqual(Array.from(card(r).matchAll(/data-purchase-act="a" data-key="([^"]+)"/g),m=>m[1]),['25일선:1'],'부분 체결 회차는 대기 상자에 넣지 않음');
});
test('요약 카드: 비트코인 달러 가격은 회차표처럼 센트 없이, 체결·남은 수량은 막대 아래 한 줄에 둔다',()=>{
  const card=summaryCard,r=setup({bitcoin:true,currency:'USD',price:77432.08,budget:1000,end:null,names:['25일선','32일선'],ma:{'25일선':81359.52,'32일선':87415.25}}),before=JSON.stringify(r.doc);
  assert.match(card(r),/<strong class="bp-now">\$77,432<\/strong><span class="bp-next">다음 25일선 1차 \+5\.1%<\/span>/);
  assert.match(card(r),/<span class="bp-shares">체결 <b>0 BTC<\/b> · 남은 <b>0\.\d+ BTC<\/b><\/span>/);
  assert.match(card(r),/<div class="bp-tip [^"]+"[^>]*><b>\$77,432<\/b>/,'범위 밖 현재가도 센트 없이 표시');
  assert.match(card(r),/<path d="M12\.0 83\.0[^"]+" class="bp-line"/,'현재가가 첫 기준가 앞에서 곡선에 이어짐');
  assert.match(card(r),/text-anchor="start">\$81,360<\/text>/,'별도 시작 기준가는 유지');assert.match(card(r),/class="bp-t blue" text-anchor="end">\$87,415<\/text>/);
  assert.equal(JSON.stringify(r.doc),before,'화면 표시만 바꾼다');
  const stock=setup({currency:'USD',price:90.5,budget:100,end:null,names:['25일선'],ma:{'25일선':100.25}});
  assert.match(card(stock),/<span class="bp-shares">체결 <b>0주<\/b> · 남은 <b>\d+주<\/b><\/span>/);assert.doesNotMatch(card(stock),/bp-chart/,'기준가 지점이 하나면 곡선 카드를 만들지 않는다');
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8');
  assert.match(css,/\.bp-next\{[^}]*white-space:nowrap/);
});
test('계획 목록: 매수대기의 시세 대기·도달 상태를 표시하고 회차 수를 만들지 않는다',()=>{
  const r=setup({wait:'25일선',ma:{'25일선':10000}});
  const progress=()=>r.html().match(/<span class="plan-count[^"]*">(.*?)<\/span>/)[1];
  assert.equal(progress(),'도달');r.prices.stocks['111111'].close=11000;r.render();assert.equal(progress(),'대기');
  delete r.prices.stocks['111111'].ma;r.render();assert.equal(progress(),'시세 대기');assert.equal(r.item.shares,10);assert.equal(r.item.buyPlan.buys,undefined);
});

test('분할매수 시세 대기에도 전체 알림을 켜 두면 시세 도착 후 같은 회차에 적용한다',()=>{
  const r=setup({end:null,names:['25일선','32일선']});
  assert.equal(r.inputs('[data-purchase-buy]').length,0);assert.equal(r.rules().length,0);
  const [on]=r.inputs('[data-purchase-alert-all]');assert.equal(r.inputs('[data-purchase-alert-all]').length,1);
  assert.equal(on.getAttribute('aria-checked'),'false');assert.equal(on.dataset.on,'on');on.onclick();
  assert.equal(r.item.buyPlan.notify.stages,true);assert.equal(r.rules().length,0);assert.equal(r.item.shares,10);
  r.prices.stocks['111111'].ma={'25일선':10000,'32일선':11000};r.render();
  assert.ok(r.inputs('[data-purchase-buy]').length>0);assert.equal(r.rules().length,r.inputs('[data-purchase-buy]').length);
  assert.equal(r.item.buyPlan.buys,undefined);assert.equal(r.doc.allocation.trades,undefined);
  const [off]=r.inputs('[data-purchase-alert-all]');assert.equal(off.getAttribute('aria-checked'),'true');assert.equal(off.dataset.on,'off');off.onclick();assert.equal(r.rules().length,0);
});

for(const manual of [false,true])test(`분할매수 ${manual?'직접 입력':'이동평균선 돌파'}의 옛 혼합 알림은 ON이고 클릭으로 예외를 지운다`,()=>{
  const r=setup({manual,budget:60,end:17000,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':16000}});
  const plan=r.item.buyPlan;
  if(manual)plan.stages.push({id:'s2',price:16000,shares:8,amount:12.8});
  plan.notify={stages:true};
  if(manual)plan.stages[0].notify=false;else plan.notify.keys={'25일선:0':false};
  const before=JSON.stringify(plan);
  r.render();
  assert.equal(JSON.stringify(plan),before);
  const toggle=()=>r.input('[data-purchase-alert-all]');
  assert.equal(r.inputs('[data-purchase-alert-all]').length,1);
  assert.equal(r.inputs('[data-purchase-alert]').length,0);
  assert.equal(toggle().getAttribute('aria-checked'),'true');
  toggle().onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(plan.notify)),{stages:false});
  assert.ok(plan.stages?.every(stage=>stage.notify===undefined)??true);
  assert.equal(r.rules().length,0);
  toggle().onclick();
  const stamp=plan.notify.onAt;
  assert.ok(Number.isFinite(Date.parse(stamp)));
  assert.ok(r.rules().length>1);
  assert.ok(r.rules().every(rule=>rule.onAt===stamp));
  toggle().onclick();
  assert.equal(plan.notify.onAt,stamp);
});

for(const mode of ['wait','lines','manual'])test(`분할매수 ${mode}는 기준가가 비어도 켜 둔 설정을 OFF로 저장한다`,()=>{
  const r=setup({currency:'USD',wait:mode==='wait'?'60일선':null,manual:mode==='manual',
    names:['25일선','60일선'],end:null,budget:100}),plan=r.item.buyPlan,ticker=r.item.ticker;
  const stamp='2026-10-05T01:01:00Z';
  delete plan.currency; // 시세에서 통화를 읽던 옛 계획도 대기 중 바꿀 수 있다.
  delete r.prices.stocks[ticker];
  plan.notify={stages:false,onAt:stamp};
  if(mode==='manual'){
    plan.stages[0].price=null;
    plan.stages[0].notify=true;
    plan.stages.push({id:'complete',price:100,done:true,notify:true});
  }else plan.notify.keys={[mode==='wait'?'wait':'60일선:0']:true};
  const snapshot=JSON.stringify(r.doc),switch_=()=>r.input('[data-purchase-alert-all]');
  const count=()=>vm.runInContext('purchasePlanner.alertCount()',r.ctx);
  r.render();
  assert.equal(JSON.stringify(r.doc),snapshot);
  assert.equal(r.rules().length,0);
  assert.equal(switch_().getAttribute('aria-checked'),'true');
  assert.equal(count(),1);
  switch_().onclick();
  assert.equal(switch_().getAttribute('aria-checked'),'false');
  assert.equal(count(),0);
  assert.deepEqual(JSON.parse(JSON.stringify(plan.notify)),{stages:false,onAt:stamp});
  assert.ok(plan.stages?.every(stage=>stage.notify===undefined)??true);
  r.prices.stocks[ticker]={kind:'해외',asOf:'2026-10-05',close:125,ma:{'25일선':100,'60일선':120}};
  if(mode==='manual')plan.stages[0].price=110;
  r.render();
  assert.equal(r.rules().length,0);
});

test('분할매수 대기 중 같은 종목의 미완료 계좌를 하나만 세고 함께 끈다',()=>{
  const r=setup({manual:true});
  const first=r.item.buyPlan,second={id:'second',ticker:r.item.ticker,name:'테스트 계좌',buyPlan:{stages:[
    {id:'open',price:null,amount:10,notify:true}],notify:{stages:false}}};
  first.stages[0].done=true;first.stages[0].notify=true;
  r.doc.allocation.groups.push({id:'other',name:'다른 계좌',items:[second]});
  r.render();
  const switch_=()=>r.input('[data-purchase-alert-all]');
  assert.equal(switch_().getAttribute('aria-checked'),'true');
  assert.equal(vm.runInContext('purchasePlanner.alertCount()',r.ctx),1);
  switch_().onclick();
  assert.equal(switch_().getAttribute('aria-checked'),'false');
  assert.equal(first.stages[0].notify,undefined);
  assert.equal(second.buyPlan.stages[0].notify,undefined);
});

test('예산을 모두 쓴 돌파 계획은 완료 카드와 편집 미리보기에서 재편입을 안내하지 않는다',()=>{
  const r=setup({budget:100,names:['25일선','50일선'],end:null,price:12000,ma:{'25일선':10000,'50일선':12000},seed(doc,item){
    item.buyPlan.lines.startLine='25일선';
    item.buyPlan.buys={'50일선:0':{price:12000,shares:83,plannedShares:83,actual:100}};
    item.buyPlan.notify={stages:true};
  }});
  const before=JSON.stringify(r.doc),notice=/현재 범위의 최고 체결 기준가 이하/;
  r.edit();
  assert.doesNotMatch(r.html(),notice);
  assert.doesNotMatch(r.element('lineResult').innerHTML,notice);
  assert.equal(r.input('[data-purchase-alert-all]').getAttribute('aria-checked'),'false');
  assert.equal(r.rules().length,0);
  assert.equal(JSON.stringify(r.doc),before);
});

test('확정 잔량만 남은 돌파 계획은 체결을 유지하고 새 예산 간격을 안내하지 않는다',()=>{
  const r=setup({budget:120,names:['25일선','50일선'],end:null,price:12000,ma:{'50일선':12000},seed(doc,item){
    item.buyPlan.notify={stages:true};
  }});
  r.change('[data-purchase-buy-shares][data-key="50일선:0"]',50);
  const fill=r.item.buyPlan.buys['50일선:0'];
  assert.deepEqual([fill.shares,fill.plannedShares,fill.actual,fill.plannedActual],[50,100,60,120]);
  r.prices.stocks[r.item.ticker].ma['25일선']=10000;r.render();r.edit();
  const notice=/예산에 맞춰 회차 간격을 넓혀|현재 범위의 최고 체결 기준가 이하/;
  assert.doesNotMatch(r.html(),notice);
  assert.doesNotMatch(r.element('lineResult').innerHTML,notice);
  assert.match(r.element('lineResult').innerHTML,/부분 체결 1회/);
  assert.deepEqual(Array.from(r.rules(),x=>[x.id,!!x.hidden]),[['trade:buy:a:50일선:0',false]]);
});

test('여러 숨김 회차는 각각의 안분액이 아니라 숨김 규칙 설정대로 스위치를 표시하고 끌 수 있다',()=>{
  const r=setup({budget:100,names:['25일선','50일선','60일선','80일선'],end:null,price:62000,ma:{
    '25일선':50000,'50일선':55000,'60일선':58000,'80일선':65000
  },seed(doc,item){
    item.buyPlan.buys={'80일선:0':{price:65000,shares:14,plannedShares:14,actual:90}};
    item.buyPlan.notify={stages:true};
  }});
  const switch_=()=>r.input('[data-purchase-alert-all]');
  assert.equal(r.rules().filter(x=>x.hidden).length,9);
  assert.equal(switch_().getAttribute('aria-checked'),'true');
  assert.equal(switch_().dataset.on,'off');
  switch_().onclick();
  assert.equal(switch_().getAttribute('aria-checked'),'false');
  assert.equal(r.rules().length,0);
  const quote=r.prices.stocks[r.item.ticker];quote.ma['25일선']=67000;quote.ma['80일선']=75000;
  r.render();assert.ok(r.input('[data-purchase-buy-shares][data-key="25일선:0"]'),'시세가 오른 회차가 다시 편입된다');
  assert.equal(r.rules().length,0,'기준가가 다시 올라온 뒤에도 끈 설정 유지');
});

test('마지막 이평선 시세가 빠져도 미체결 목표가가 있으면 분할매수 알림을 표시한다',()=>{
  const r=setup({names:['25일선','60일선'],ma:{'25일선':9000},budget:50,end:15000});
  const plan=r.item.buyPlan,quote=r.prices.stocks[r.item.ticker];
  plan.lines.startLine='25일선';
  plan.buys=Object.fromEntries([['25일선:0',9000],['25일선:1',10000],['25일선:2',11000],['60일선:0',12000]]
    .map(([key,price])=>[key,{shares:1,price,actual:price/10000}]));
  plan.notify={stages:false,keys:{end:true}};
  const switch_=()=>r.input('[data-purchase-alert-all]').getAttribute('aria-checked');
  const count=()=>vm.runInContext('purchasePlanner.alertCount()',r.ctx);
  const openRows=()=>vm.runInContext(`purchaseLineRows(assetStore.doc.allocation.groups[0].items[0].buyPlan,
    priceData.stocks['${r.item.ticker}']).filter(row=>!row.done).map(row=>row.key).join(',')`,r.ctx);

  for(const ma of [{'25일선':9000},{'25일선':9000,'60일선':12000}]){
    quote.ma=ma;r.render();
    assert.equal(openRows(),'end');
    assert.deepEqual(Array.from(r.rules(),rule=>rule.id),['trade:buy:a:end']);
    assert.equal(switch_(),'true');
    assert.equal(count(),1);
  }

  delete quote.ma['60일선'];
  plan.buys.end={shares:1,price:15000,actual:1.5};r.render();
  assert.equal(openRows(),'');
  assert.equal(r.rules().length,0);
  assert.equal(switch_(),'false');
  assert.equal(count(),0);
});

test('실제 ETF를 매수하는 계획은 환율이 들어간 자산 평가로 미체결 회차와 알림 스위치를 함께 판정한다',()=>{
  for(const [ticker,kind] of [['EXAMPLE','해외'],['111111','국내'],['BTC-USD','코인']]){
    const currency=kind==='국내'?'KRW':'USD';
    const r=setup({currency,tracking:true,trackingPrice:10000,fx:1000,names:['125일선'],
      ma:{'125일선':60},price:50,budget:20,end:64});
    const allocation=r.doc.allocation, initialTicker=r.item.ticker;
    r.prices.stocks[ticker]={...r.prices.stocks[initialTicker],kind};
    r.item.ticker=ticker;r.item.target=20;
    delete allocation.total;
    allocation.groups[0].items.push({id:'foreign',ticker:'ANOTHER',shares:100});
    r.prices.stocks.ANOTHER={kind:'해외',asOf:'2026-01-02',close:50,ma:{}};
    r.ctx.priceData={...r.prices,format:6,fx:{USDKRW:{close:1000,asOf:'2026-01-02',kind:'현물환율'}}};
    const toggle=()=>r.input('[data-purchase-alert-all]');
    r.render();
    assert.ok(r.inputs('[data-purchase-buy]').some(input=>!input.disabled),ticker);
    assert.equal(toggle().getAttribute('aria-checked'),'false',ticker);
    toggle().onclick();
    assert.equal(r.item.buyPlan.notify.stages,true,ticker);
    assert.ok(r.rules().some(rule=>!rule.hidden),ticker);
    assert.equal(toggle().getAttribute('aria-checked'),'true',ticker);
    assert.equal(vm.runInContext('purchasePlanner.alertCount()',r.ctx),1,ticker);
    toggle().onclick();
    assert.equal(toggle().getAttribute('aria-checked'),'false',ticker);
    assert.equal(r.rules().length,0,ticker);
  }
});

test('비트코인(BTC-USD) 이동평균선 돌파: 시선 없이 일선·주선·월선으로 나누고 0.00000001 BTC 단위·달러 알림을 만들며 매수대기는 막는다',()=>{
  const ma={'25일선':70000,'32일선':72000,'25주선':80000,'25개월선':90000};
  const r=setup({bitcoin:true,currency:'USD',price:60000,ma,budget:1000,end:null,names:['25일선']}),other={id:'k',name:'국내 종목',ticker:'111111',shares:1};
  delete r.item.buyPlan;r.doc.allocation.groups[0].items.push(other);r.initialize();r.render();
  const option=(value,textContent)=>({value,textContent,disabled:false,dataset:{}});
  r.form.lineStartUnit.options=[option('선','시선 · 60분봉'),option('일선','일선')];r.form.lineLastUnit.options=[option('선','시선 · 60분봉'),option('개월선','월선')];
  r.form.lineSet.options=[option('all','시선 + 일선 + 주선 + 월선'),option('hour','시선 · 60분봉만'),option('day','일선만'),option('legacy','시선 + 일선')];
  const pick=id=>r.element('purchaseItemList').onclick({target:{closest:sel=>sel==='[data-pick]'?{dataset:{pick:id}}:null}}),label=()=>r.form.lineSet.options.map(o=>`${o.value}:${o.textContent}:${o.disabled}`);
  r.element('addPurchase').onclick();pick('a');
  assert.equal(r.form.lineStartUnit.value,'일선','새 비트코인 계획의 기본 시작선은 시선 대신 일선');assert.equal(r.form.lineSet.value,'all');
  assert.deepEqual(label(),['all:일선 + 주선 + 월선:false','hour:시선 · 60분봉만:true','day:일선만:false','legacy:시선 + 일선:true']);
  assert.equal(r.form.lineStartUnit.options[0].disabled,true);assert.equal(r.form.lineLastUnit.options[0].disabled,true);
  r.form.lineLastPeriod.value='25';r.form.lineBudget.value='1000';r.submit();assert.deepEqual(r.alerts,[]);
  const plan=r.item.buyPlan;assert.equal(plan.currency,'USD');assert.equal(plan.lines.startLine,'25일선');
  assert.deepEqual(Array.from(plan.lines.names),['25일선','32일선','42일선','60일선','80일선','125일선','150일선','25주선','32주선','42주선','60주선','80주선','125주선','150주선','25개월선']);
  assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),['25일선:0','25일선:1','25일선:2','32일선:0','32일선:1','32일선:2','25주선:0','25주선:1','25주선:2','25개월선:0']);
  assert.match(r.html(),/class="purchase-table[^"]* btc" id="purchaseTable"/);
  const qty=Array.from(r.html().matchAll(/class="purchase-qty">([\d.]+)<\/div>/g),m=>m[1]);assert.equal(qty.length,10);
  assert.ok(qty.every(q=>Number(q)>0&&Number(q)<1&&/^0\.\d{1,8}$/.test(q)),qty.join());
  plan.notify={stages:true};const rules=r.rules();assert.equal(rules.length,10);
  assert.deepEqual([rules[0].ticker,rules[0].quoteKind,rules[0].condition,rules[0].targetPrice,rules[0].label],['BTC-USD','코인','up',70000,'분할매수 25일선 1차']);
  assert.equal(rules[9].targetPrice,90000);
  r.edit();assert.equal(r.form.lineSet.value,'all');assert.equal(r.form.lineStartUnit.value,'일선');const before=JSON.stringify(plan);r.submit();assert.equal(JSON.stringify(r.item.buyPlan),before,'다시 저장해도 같은 계획');
  r.alerts.length=0;r.edit();r.form.lineStartUnit.value='선';r.submit();assert.match(r.alerts[0],/비트코인은 60분봉\(시선\)을 수집하지 않습니다/);assert.equal(JSON.stringify(r.item.buyPlan),before);
  r.alerts.length=0;r.edit();r.form.lineLastUnit.value='선';r.submit();assert.match(r.alerts[0],/비트코인은 60분봉\(시선\)을 수집하지 않습니다/);assert.equal(JSON.stringify(r.item.buyPlan),before);
  r.alerts.length=0;r.edit();r.form.mode.value='wait';r.submit();assert.match(r.alerts[0],/매수대기는 .*비트코인 제외/);assert.equal(JSON.stringify(r.item.buyPlan),before);
  r.form.mode.value='lines';r.element('purchaseDialog').close();r.element('addPurchase').onclick();pick('k'); // 저장하지 못한 창은 열려 있어 닫아야 추가를 누를 수 있다
  assert.deepEqual(label(),['all:시선 + 일선 + 주선 + 월선:false','hour:시선 · 60분봉만:false','day:일선만:false','legacy:시선 + 일선:false'],'국내·미국 종목은 시선을 그대로 고른다');
  assert.equal(r.form.lineStartUnit.options[0].disabled,false);
});

test('매수대기: 선 위에서 기다리고 선에 닿거나 내려가면 도달하며 보유량·체결 회차는 바꾸지 않는다',()=>{
  const r=setup({currency:'USD',wait:'25개월선',price:110,ma:{'25개월선':100}}),before=JSON.stringify(r.doc);
  // 매수대기 진행 카드(purchases.js waitCard): 왼쪽이 낮은 가격인 띠(왼쪽 선·오른쪽 현재가), 가운데 상태 칩·선까지 남은 하락 %, 맨 아래 알림 스위치. 계산 요약 카드는 두지 않는다.
  assert.match(waitCard(r),/<div class="buy-wait-track next"[^>]*><i><\/i><\/div><div class="buy-track-row"><div class="buy-track-end"><b>\$100<\/b><small>25월선<\/small><\/div>/,'대기 중엔 낮은 가격인 선이 왼쪽');
  assert.match(waitCard(r),/<span class="buy-track-chip">매수대기<\/span><\/div><div class="buy-track-count next"><b>-9\.1%<\/b><\/div><small>25월선까지 하락<\/small>/,'선 ÷ 현재가 − 1');
  assert.match(waitCard(r),/<div class="buy-track-end r"><b>\$110<\/b><small>현재가<\/small><\/div>/);
  assert.match(waitCard(r),/<div class="buy-wait-alert"><button[^>]*aria-checked="true" data-purchase-alert-all="a"[^>]*>알림<\/button>/);
  assert.doesNotMatch(r.html(),/기준선 도달|계산 요약|purchase-summary|purchase-metrics|기준선과 간격/);assert.doesNotMatch(waitCard(r),/buy-track-note/);
  assert.equal(r.input('[data-purchase-buy]'),undefined);assert.equal(r.input('[data-purchase-shares]'),undefined);
  assert.equal(r.rules()[0].label,'매수대기 25개월선');
  assert.match(r.html(),/25월선까지 기다립니다/);assert.doesNotMatch(r.html(),/25개월선/,'화면 글자는 N월선, 규칙 이름·기록은 N개월선');assert.equal(r.item.buyPlan.wait.line,'25개월선');assert.equal(r.rules()[0].condition,'down');assert.equal(r.rules()[0].targetPrice,100);
  for(const [close,gap,caption] of [[100,'0%','도달'],[90,'-10%','아래']]){r.prices.stocks.AAA.close=close;r.render();
    assert.match(waitCard(r),new RegExp(`<div class="buy-wait-track due crossed"[^>]*><i></i></div><div class="buy-track-row"><div class="buy-track-end"><b>\\$${close}</b><small>현재가</small></div>`),'도달하면 현재가가 선 왼쪽으로 넘어간다');
    assert.match(waitCard(r),new RegExp(`<span class="buy-track-chip warn">기준선 도달</span></div><div class="buy-track-count due"><b>${gap}</b></div><small>25월선 ${caption}</small></div><div class="buy-track-end r"><b>\\$100</b><small>25월선</small>`),'도달 뒤에는 현재가 ÷ 선 − 1');}
  assert.equal(JSON.stringify(r.doc),before);assert.equal(r.item.shares,10);
  r.input('[data-purchase-alert-all]').onclick();assert.equal(r.rules().length,0);assert.equal(r.item.buyPlan.notify.stages,false);
  r.input('[data-purchase-alert-all]').onclick();assert.equal(r.rules().length,1);
});

test('매수대기: 이동평균 시세가 없으면 도달·알림을 만들지 않으며 새 선 값은 같은 알림을 갱신한다',()=>{
  const r=setup({wait:'25개월선'});assert.equal(r.rules().length,0);
  assert.match(waitCard(r),/<div class="buy-wait-track wait"[^>]*><i><\/i><\/div><div class="buy-track-row"><div class="buy-track-end"><b>—<\/b><small>25월선<\/small><\/div><div class="buy-track-main"><div class="buy-track-chips"><span class="buy-track-chip muted">시세 대기<\/span><\/div><\/div><div class="buy-track-end r"><b>₩10000<\/b><small>현재가<\/small>/,'시세 대기에는 가운데 %·안내 글자를 비운다');
  assert.match(waitCard(r),/<button[^>]*class="buy-track-note muted purchase-note-dismiss"[^>]*>선택한 이동평균선의 시세를 기다리는 중입니다\./);assert.doesNotMatch(waitCard(r),/buy-track-count/);
  r.prices.stocks['111111'].ma={'25개월선':9000};r.render();const first=r.rules()[0];
  r.prices.stocks['111111'].ma['25개월선']=9500;r.render();assert.equal(r.rules()[0].targetPrice,9500);assert.equal(r.rules()[0].revision,first.revision);
  r.item.buyPlan.wait.line='60일선';r.prices.stocks['111111'].ma['60일선']=9500;r.render();assert.notEqual(r.rules()[0].revision,first.revision);
  r.prices.stocks['111111'].kind='해외';r.render();assert.equal(r.rules().length,0);assert.doesNotMatch(r.html(),/기준선 도달/);
  r.item.ticker='';r.render();assert.match(waitCard(r),/<button[^>]*class="buy-track-note muted purchase-note-dismiss"[^>]*>자산 배분에서 국내·미국 시세 종목 코드를 확인하세요\.<\/button><\/section>/);assert.doesNotMatch(waitCard(r),/buy-wait-alert|data-purchase-alert/,'알림을 켤 수 없으면 스위치 줄을 뺀다');
});

test('분할매수 설정: 기존 목표 가격 계획의 사용자 지정 단계는 다시 저장해도 늘리지 않는다',()=>{
  const r=setup({names:['25일선','32일선']}),before=JSON.stringify(r.item.buyPlan);
  r.edit();assert.equal(r.form.lineSet.value,'custom');assert.equal(JSON.stringify(r.item.buyPlan),before);
  r.submit();assert.equal(JSON.stringify(r.item.buyPlan),before);
});

test('기존 사용자 지정 단계의 순서와 짧아지는 기간도 시작선을 그대로 두면 변경하지 않는다',()=>{
  const r=setup({names:['60일선','25일선','150선']}),before=JSON.stringify(r.item.buyPlan);
  r.edit();assert.equal(r.form.lineSet.value,'custom');r.submit();assert.equal(JSON.stringify(r.item.buyPlan),before);
});

test('분할매수 설정: 목표 가격을 비우면 필드를 지우고 종료 평균선만 저장하며 기존 부분 체결은 유지한다',()=>{
  const r=setup({budget:50,price:14000,names:['25선','32선'],ma:{'25선':10000,'32선':13000}});
  r.change('[data-purchase-buy-shares]',7);const record=JSON.stringify(r.item.buyPlan.buys);
  r.edit();r.form.lineEnd.value='';r.form.lineLastPeriod.value='32';r.form.lineLastUnit.value='선';r.submit();
  assert.equal(Object.hasOwn(r.item.buyPlan.lines,'end'),false);assert.deepEqual(Array.from(r.item.buyPlan.lines.names),['25선','32선']);
  assert.equal(JSON.stringify(r.item.buyPlan.buys),record);assert.equal(r.item.shares,17);assert.match(r.html(),/<small>남은 3주<\/small>/);
});

test('분할매수 설정: 목표 가격 없는 계획을 다시 열어 종료선을 늘리거나 마지막 목표를 직접 입력 가격으로 바꿀 수 있다',()=>{
  const r=setup({end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':13000,'42일선':16000}}),before=JSON.stringify(r.item.buyPlan);
  r.edit();assert.equal(r.form.lineEnd.value,'');assert.equal(r.form.lineLastPeriod.value,32);assert.equal(r.form.lineLastUnit.value,'일선');assert.equal(r.form.lineSet.value,'day');
  assert.equal(JSON.stringify(r.item.buyPlan),before);
  r.form.lineLastPeriod.value='42';r.form.lineLastUnit.value='일선';r.submit();assert.deepEqual(Array.from(r.item.buyPlan.lines.names),['25일선','32일선','42일선']);
  r.edit();r.form.lineLastUnit.value='';r.form.lineEnd.value='18000';r.submit();assert.equal(r.item.buyPlan.lines.end,18000);assert.match(r.html(),/목표가/);
});

test('마지막 목표: 직접 입력 가격 계획도 단위 선택을 숨기지 않아 주선으로 바꾸고, 평균선 계획은 직접 입력 가격으로 되돌린다',()=>{
  const day=['25일선','32일선','42일선','60일선','80일선','125일선','150일선'];
  const r=setup({names:day,end:20000,budget:100,price:9000,ma:{'25일선':10000,'32일선':11000,'42일선':12000,'60일선':13000,'80일선':14000,'125일선':15000,'150일선':16000,'60주선':18000}});
  r.initialize();r.change('[data-purchase-buy-shares]',7);
  const record=()=>JSON.stringify({buys:r.item.buyPlan.buys,trades:r.doc.allocation.trades,shares:r.item.shares}),kept=record();
  r.edit();assert.equal(r.form.lineLastUnit.value,'');assert.equal(r.form.lineEnd.value,'20,000');
  assert.equal(r.form.lineEnd.hidden,false);assert.equal(r.form.lineLastPeriod.hidden,true);assert.equal(r.form.lineLastPeriod.disabled,true);assert.equal(r.form.lineLastUnit.disabled,false,'목표 가격이 있어도 마지막 목표 단위를 고를 수 있음');
  r.form.lineLastPeriod.value='60';r.form.lineLastUnit.value='주선';r.form.lineLastUnit.onchange();
  assert.equal(r.form.lineLastPeriod.hidden,false);assert.equal(r.form.lineEnd.hidden,true);assert.equal(r.form.lineEnd.disabled,true);
  assert.equal(r.element('lineEndNote').textContent,'60주선 ₩18000 · 현재가 ₩9000 · 01-02');
  r.submit();assert.equal(r.alerts.length,0);
  assert.equal(Object.hasOwn(r.item.buyPlan.lines,'end'),false);assert.deepEqual(Array.from(r.item.buyPlan.lines.names),[...day,'60주선']);
  assert.equal(record(),kept,'기존 부분 체결·자산 반영은 그대로');assert.equal(r.inputs('[data-purchase-buy]').at(-1).dataset.key,'60주선:0');assert.doesNotMatch(r.html(),/목표가/);
  r.edit();assert.equal(r.form.lineLastPeriod.value,60);assert.equal(r.form.lineLastUnit.value,'주선');assert.equal(r.form.lineEnd.value,'');
  const before=JSON.stringify(r.item.buyPlan);r.form.lineLastUnit.value='';r.form.lineLastUnit.onchange();assert.equal(r.form.lineEnd.hidden,false);
  r.submit();assert.match(r.alerts[0],/마지막 목표 가격은 0보다 크게/);assert.equal(JSON.stringify(r.item.buyPlan),before,'가격을 비운 직접 입력은 저장하지 않음');
  r.form.lineEnd.value='15500';r.submit();assert.equal(r.item.buyPlan.lines.end,15500);assert.deepEqual(Array.from(r.item.buyPlan.lines.names),day);
  assert.equal(record(),kept);assert.match(r.html(),/목표가/);
});

test('목표 가격 없는 분할매수: 마지막 평균선까지 표시하고 순차 체결·추가·취소를 자산에 반영한다',()=>{
  const r=setup({end:null,budget:40,price:9000,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':13000}});
  assert.match(r.html(),/class="bp-t blue" text-anchor="end">₩13000<\/text>/);assert.match(r.html(),/>32일<\/button><\/div>(?:<p class="bp-average-note">[^<]+<\/p>)?<\/section>/);assert.doesNotMatch(r.html(),/목표가|NaN|undefined/);
  assert.equal(r.inputs('[data-purchase-buy]').length,4);
  r.change('[data-purchase-buy-shares]',7);assert.equal(r.item.shares,17);assert.match(r.html(),/<small>남은 3주<\/small>/);
  r.change('[data-purchase-buy]',true);assert.equal(r.item.shares,20);
  for(let i=0;i<3;i++){
    const input=r.inputs('[data-purchase-buy]').find(x=>!x.checked);assert.ok(input);input.checked=true;input.onchange();
  }
  assert.match(r.html(),countText(4,4));assert.equal(r.item.shares,45);
  assert.equal(r.item.buyPlan.buys['32일선:0'].shares,8,'앞 회차의 내림 잔액도 마지막 선 예산에 배분');
  assert.equal(r.item.buyPlan.lines.end,undefined);
  for(let i=0;i<4;i++){const input=r.inputs('[data-purchase-buy]').filter(x=>x.checked).at(-1);input.checked=false;input.onchange();}
  assert.equal(r.item.shares,10);assert.equal(r.item.buyPlan.buys,undefined);assert.equal(r.doc.allocation.trades,undefined);
});

test('목표 가격 없는 분할매수: 마지막 선의 시세를 기다리는 동안 목표가나 체결 회차를 만들지 않는다',()=>{
  const r=setup({end:null,budget:40,names:['25일선','32일선'],ma:{'25일선':10000}});
  assert.match(r.html(),/마지막 목표 32일선의 시세를 기다리는 중/);
  assert.doesNotMatch(r.html(),/목표가|NaN|남은 0주/);assert.equal(r.inputs('[data-purchase-buy]').length,0);
  assert.equal(r.item.buyPlan.lines.end,undefined);assert.equal(r.item.shares,10);
  r.prices.stocks['111111'].ma['32일선']=13000;r.render();assert.equal(r.inputs('[data-purchase-buy]').length,4);
});

test('분할매수: 표시한 8주를 저장·반영하고 기존 금액 기록이 있어도 주수로만 수정한다',()=>{
  for(const options of [{},{currency:'USD',price:10}]){
    const r=setup(options);
    assert.match(r.html(),/purchase-qty">8주</);assert.doesNotMatch(r.html(),/약 8주/);
    r.change('[data-purchase-buy]',true);
    assert.equal(r.item.buyPlan.buys.end.shares,8);assert.equal(r.item.buyPlan.buys.end.actual,8);
    assert.equal(r.item.shares,18);assert.equal(r.doc.allocation.trades['buy:a:end'].qty,8);
    assert.equal(r.input('[data-purchase-buy-actual]'),undefined,'별도 체결금액 입력이 필요하지 않음');
    r.item.buyPlan.buys.end.actual=8.95;r.doc.allocation.trades['buy:a:end'].value=8.95;r.render();
    assert.equal(r.item.shares,18,'옛 금액 기록을 불러와도 보유 주수는 유지');
    r.change('[data-purchase-buy-shares]',7);
    assert.equal(r.item.shares,17);assert.equal(r.doc.allocation.trades['buy:a:end'].items[0].shares,7);
    r.change('[data-purchase-buy-shares]',7.5);
    assert.equal(r.item.shares,17,'주식 소수 수량은 저장·반영하지 않음');
    r.change('[data-purchase-buy-shares]','');assert.equal(r.item.shares,17);
    r.change('[data-purchase-buy]',false);
    assert.equal(r.item.shares,10,'수량·금액을 수정한 뒤 취소해도 원래 보유량으로 복원');
    assert.equal(r.item.buyPlan.buys,undefined);assert.equal(r.doc.allocation.trades,undefined);
  }
});

test('분할매수: 옛 9주 반영 기록을 표시하고 실제 체결 수량 8주로 수정하면 1주를 되돌린다',()=>{
  const r=setup({legacy:true});assert.match(r.html(),/purchase-qty">9주<\/div>[\s\S]*?value="9"/);
  assert.equal(r.item.buyPlan.buys.end.shares,undefined,'기존 기록을 자동 변경하지 않음');
  r.change('[data-purchase-buy-shares]',8);
  assert.equal(r.item.buyPlan.buys.end.shares,8);assert.equal(r.item.shares,18);
  assert.equal(r.doc.allocation.trades['buy:a:end'].items[0].shares,8);
  assert.equal(r.input('[data-purchase-buy-actual]'),undefined);assert.equal(r.item.shares,18);
  r.change('[data-purchase-buy]',false);assert.equal(r.item.shares,10);
});

test('분할매수: 1주도 살 수 없는 예산은 0주로 표시하고 체크로 보유량을 늘리지 않는다',()=>{
  const r=setup({budget:0.9});assert.match(r.html(),/purchase-qty">0주</);assert.equal(r.input('[data-purchase-buy]').disabled,true);
  r.change('[data-purchase-buy]',true);assert.equal(r.item.shares,10);assert.equal(r.item.buyPlan.buys,undefined);
  r.item.buyPlan.notify={stages:true};assert.equal(r.rules().length,0,'총예산으로도 살 수 없는 회차는 매수 알림을 보내지 않는다');
});

test('고가주 분할매수: 회차·미리보기·합계·알림을 종료선까지 분산하고 순차 체결·취소에도 같은 간격을 유지한다',()=>{
  const names=['25일선','32일선','42일선','60일선','80일선'];
  for(const currency of ['KRW','USD']){
    const scale=currency==='KRW'?100000:100,ma=Object.fromEntries(names.map((n,i)=>[n,(i+1)*scale]));
    const r=setup({currency,end:null,budget:150,price:scale*.8,names,ma});r.item.buyPlan.notify={stages:true};r.render();
    const keys=names.map(n=>`${n}:0`),before=JSON.stringify(r.doc);
    assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),keys);
    assert.equal(r.rules().length,5);assert.match(r.html(),countText(0,5));assert.match(r.html(),/남은 <b>5주<\/b>/);
    assert.doesNotMatch(r.html(),/purchase-qty">0주<|· 매수 0주|1주를 살 수 없습니다/);assert.match(r.html(),/회차 간격을 넓혀/);
    r.edit();assert.equal(JSON.stringify(r.doc),before,'미리보기만으로 기록을 바꾸지 않는다');
    r.element('purchaseDialog').close();assert.equal((r.html().match(/purchase-qty">1주</g)||[]).length,5);
    for(let i=0;i<keys.length;i++){
      const input=r.inputs('[data-purchase-buy]').find(x=>!x.checked);assert.equal(input.dataset.key,keys[i]);
      input.checked=true;input.onchange();
      assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),keys);
      assert.equal(r.item.shares,11+i);assert.equal(r.rules().filter(rule=>!rule.hidden).length,4-i);
      assert.doesNotMatch(r.html(),/purchase-qty">0주<|· 매수 0주|1주를 살 수 없습니다/);
    }
    assert.match(r.html(),countText(5,5));
    for(let i=0;i<keys.length;i++){const input=r.inputs('[data-purchase-buy]').filter(x=>x.checked).at(-1);input.checked=false;input.onchange();}
    assert.equal(r.item.shares,10);assert.equal(r.item.buyPlan.buys,undefined);assert.equal(r.doc.allocation.trades,undefined);
    assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),keys);
  }
});

test('고가주 분할매수: 총예산이 모든 회차의 1주 가격 합계이면 회차를 줄이지 않는다',()=>{
  const r=setup({end:null,budget:100,price:90000,names:['25일선','32일선'],ma:{'25일선':100000,'32일선':400000}});
  assert.equal(r.inputs('[data-purchase-buy]').length,4);assert.ok(r.inputs('[data-purchase-buy]').every(x=>!x.disabled));
  assert.equal((r.html().match(/purchase-qty">1주</g)||[]).length,4);
  assert.doesNotMatch(r.html(),/purchase-qty">0주<|회차 간격을 넓혀/);
});

test('추종 ETF 분할매수: 기준 가격이 아닌 실제 ETF 가격으로 회차 수를 정하고 알림도 같은 회차만 사용한다',()=>{
  const names=['25일선','32일선','42일선','60일선','80일선'],ma=Object.fromEntries(names.map((n,i)=>[n,(i+1)*10]));
  for(const trackingCurrency of ['KRW','USD']){
    const r=setup({currency:'USD',tracking:true,trackingCurrency,trackingPrice:trackingCurrency==='KRW'?300000:300,end:null,budget:150,price:8,names,ma});
    r.item.buyPlan.notify={stages:true};r.render();
    const keys=names.map(n=>`${n}:0`);
    assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),keys);assert.equal(r.rules().length,5);
    assert.ok(r.inputs('[data-purchase-buy]').every(x=>!x.disabled));assert.match(r.html(),/남은 <b>5주<\/b>/);
    r.change('[data-purchase-buy]',true);assert.equal(r.item.shares,11);assert.equal(r.item.buyPlan.buys[keys[0]].actual,30);
    assert.deepEqual(r.inputs('[data-purchase-buy]').map(x=>x.dataset.key),keys);assert.equal(r.rules().length,4);
    r.change('[data-purchase-buy]',false);assert.equal(r.item.shares,10);
  }
});

test('고가주 분할매수: 예산을 줄여 회차 간격을 넓혀도 부분 체결의 원래 3주와 잔량 2주를 유지한다',()=>{
  const names=['25일선','32일선','42일선','60일선','80일선'],ma=Object.fromEntries(names.map((n,i)=>[n,(i+1)*100000]));
  const r=setup({end:null,budget:500,price:80000,names,ma});r.change('[data-purchase-buy-shares]',1);
  assert.equal(r.item.buyPlan.buys['25일선:0'].plannedShares,3);assert.equal(r.item.shares,11);
  r.item.buyPlan.lines.budget=150;r.render();
  assert.match(r.html(),partialRow(1,2));
  assert.equal(r.item.buyPlan.buys['25일선:0'].price,100000);assert.equal(r.item.buyPlan.buys['25일선:0'].plannedActual,30);
  assert.equal(r.inputs('[data-purchase-buy]').at(-1).dataset.key,'80일선:0');assert.doesNotMatch(r.html(),/purchase-qty">0주<|· 매수 0주|1주를 살 수 없습니다/);
  r.change('[data-purchase-buy-shares]',3);assert.equal(r.item.shares,13);
  r.change('[data-purchase-buy]',false);assert.equal(r.item.shares,10);
});

test('추종 ETF 분할매수: 부분 체결 뒤 실제 ETF 가격이 급등해도 고정 잔량과 켜 둔 알림을 보존한다',()=>{
  const r=setup({currency:'USD',price:100,budget:135,tracking:true,trackingPrice:15000,fx:1350});
  r.item.buyPlan.notify={stages:true};r.change('[data-purchase-buy-shares]',70);
  r.prices.stocks['222222'].close=1000000;r.render();
  assert.match(r.html(),partialRow(70,20));assert.equal(r.item.shares,80);
  assert.equal(r.item.buyPlan.buys.end.tradePrice,15000);assert.equal(r.rules().length,1,'이미 고정한 부분 체결의 알림은 현재 ETF 가격과 무관하게 유지');
});

// 가상 기존 보유 5주·평균가 90, 새 회차 10주·가격 100. 실제 자산 반영·저장·회차 입력을 모두 거친다.
function averageFixture({manual=false,currency='KRW',shares=5,average=90,...options}={}){
  const budget=currency==='USD'?100:0.1,r=setup({manual,currency,price:100,budget,manualShares:10,manualAmount:budget,...options});
  r.item.shares=shares;if(average===null)delete r.item.averagePrice;else r.item.averagePrice=average;
  const writes=[];r.store.saveSection=section=>{assert.equal(section,'allocation');writes.push(JSON.parse(JSON.stringify(r.doc)));};r.render();
  return Object.assign(r,{writes,buy:()=>r.change(manual?'[data-purchase-done]':'[data-purchase-buy]',true),fill:n=>r.change(manual?'[data-purchase-shares]':'[data-purchase-buy-shares]',n),cancel:()=>r.change(manual?'[data-purchase-done]':'[data-purchase-buy]',false),
    record:()=>r.doc.allocation.trades?.[manual?'buy:a:s':'buy:a:end'],execution:()=>manual?r.item.buyPlan.stages[0]:r.item.buyPlan.buys?.end});
}
const nearAverage=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8,`${actual} ≈ ${expected}`);

test('분할매수 5주@90 + 10주@100 → 체결가 110 수정 → 취소를 계좌 평균가에 반영한다',()=>{
  for(const manual of [false,true]){
    const r=averageFixture({manual});r.buy();
    assert.equal(r.item.shares,15);nearAverage(r.item.averagePrice,1450/15);assert.equal(r.record().items[0].execPrice,100);
    assert.equal(Object.hasOwn(r.record().items[0],'avgFresh'),false);
    const expected={...r.execution()},holding=r.item.shares;assert.equal(expected.execPending,true);delete expected.execPending;
    const execution=JSON.stringify(expected);
    r.change('[data-purchase-exec]',110);nearAverage(r.item.averagePrice,1550/15);assert.equal(r.record().items[0].execPrice,110);assert.equal(r.item.shares,holding);
    const withoutPrice={...r.execution()};delete withoutPrice.execPrice;assert.equal(JSON.stringify(withoutPrice),execution,'체결가만 바뀌고 회차 기준가·금액·수량은 유지');
    assert.equal(r.writes.at(-1).allocation.groups[0].items[0].averagePrice,r.item.averagePrice);
    assert.match(r.ctx.document.body.children.at(-1).textContent,/평균매수가 맞춤/);
    r.cancel();assert.equal(r.item.shares,5);nearAverage(r.item.averagePrice,90);assert.equal(r.record(),undefined);
  }
});

test('회차보다 적은 5주만 남은 뒤 가격을 고치면 남은 보유의 평균가는 새 체결가다',()=>{
  const r=averageFixture();r.buy();r.item.shares=5;r.render();
  r.change('[data-purchase-exec]',110);assert.equal(r.item.shares,5);assert.equal(r.item.averagePrice,110);assert.equal(r.record().items[0].execPrice,110);
});

test('보유 0에서 처음 만든 평균가는 avgFresh로 표시하고 취소 때 삭제한다',()=>{
  for(const manual of [false,true])for(const emptyShares of [0,undefined]){
    const r=averageFixture({manual,shares:0,average:null});if(emptyShares===undefined)delete r.item.shares;r.render();
    r.fill(4);assert.equal(r.item.averagePrice,100);assert.equal(r.record().items[0].avgFresh,true);
    r.change('[data-purchase-exec]',110);assert.equal(r.item.averagePrice,110);r.fill(7);assert.equal(r.record().items[0].avgFresh,true);
    r.fill(0);assert.equal(Object.hasOwn(r.item,'averagePrice'),false);assert.equal(r.record(),undefined);
    if(emptyShares===undefined)assert.equal(Object.hasOwn(r.item,'shares'),false);
  }
});

test('기존 보유에 평균가가 없으면 새 체결·가격·수량 수정·취소에도 평균가와 표식을 만들지 않는다',()=>{
  const r=averageFixture({average:null});r.buy();
  assert.equal(Object.hasOwn(r.item,'averagePrice'),false);assert.equal(Object.hasOwn(r.record().items[0],'execPrice'),false);
  r.item.averagePrice=95;r.render();r.change('[data-purchase-exec]',110);r.fill(6);
  assert.equal(r.item.averagePrice,95,'나중에 평균가를 직접 넣어도 표식 없는 기존 회차는 보호');assert.equal(Object.hasOwn(r.record().items[0],'execPrice'),false);
  r.cancel();assert.equal(r.item.shares,5);assert.equal(r.item.averagePrice,95);
});

test('이 기능 전 표식 없는 옛 체결은 가격·수량 정정·취소 시 평균가를 바꾸지 않는다',()=>{
  const r=averageFixture();r.item.shares=15;
  r.item.buyPlan.buys={end:{price:100,shares:10,plannedShares:10,actual:0.1}};
  r.doc.allocation.trades={'buy:a:end':{qty:10,price:100,value:0.1,items:[{id:'a',shares:10}]}};r.render();
  const before=JSON.stringify(r.doc);r.render();assert.equal(JSON.stringify(r.doc),before,'조회는 표식 생성 없음');
  r.change('[data-purchase-exec]',110);r.fill(6);assert.equal(r.item.averagePrice,90);assert.equal(Object.hasOwn(r.record().items[0],'execPrice'),false);
  r.link.rescale('buy:a:end',{qty:3,price:100,execPrice:110,currency:'KRW',value:0.03});assert.equal(r.item.averagePrice,90);
  r.cancel();assert.equal(r.item.averagePrice,90);
});

test('부분 체결 수량 증감은 평균가를 맞추고 직접 고친 평균가를 다음 A0로 쓴다',()=>{
  const r=averageFixture();
  for(const n of [4,7,2,10]){r.fill(n);assert.equal(r.item.shares,5+n);nearAverage(r.item.averagePrice,(450+n*100)/(5+n));}
  r.item.averagePrice=120;r.render();r.change('[data-purchase-exec]',110);
  nearAverage(r.item.averagePrice,(15*120-10*100+10*110)/15);
  r.cancel();nearAverage(r.item.averagePrice,(15*120-10*100)/5);
});

test('기존 매입분을 뺀 평균가가 양수가 아니면 A0를 쓰고 기존 보유 0이면 새 체결가를 쓴다',()=>{
  const r=averageFixture();r.buy();r.item.averagePrice=50;r.render();
  r.link.rescale('buy:a:end',{qty:10,price:100,execPrice:100,currency:'KRW',value:0.1});assert.equal(r.item.averagePrice,50);
  r.change('[data-purchase-exec]',110);assert.equal(r.item.averagePrice,90);
  const all=averageFixture({shares:0});all.buy();all.item.averagePrice=120;all.render();
  all.link.rescale('buy:a:end',{qty:10,price:100,execPrice:100,currency:'KRW',value:0.1});assert.equal(all.item.averagePrice,120);
  all.change('[data-purchase-exec]',110);assert.equal(all.item.averagePrice,110);
});

function averageDialog(r){
  const other={id:'b',name:'가상 두 번째 계좌',ticker:r.item.ticker,shares:2,averagePrice:80};r.doc.allocation.groups[0].items.push(other);r.render();
  // 새 분할매수의 고정 대상만 풀어 실제 check → openDialog → finish → apply를 검사한다.
  const check=r.link.check;r.link.check=o=>check({...o,targetId:null});r.link.initialize();
  return {other,submit:()=>r.element('linkForm').events.submit({preventDefault(){}})};
}

test('비동기 계좌 선택 뒤 두 계좌의 평균가·체결 표식을 각각 저장하고 rescale도 각각 계산한다',()=>{
  const r=averageFixture(),{other,submit}=averageDialog(r),before=JSON.stringify(r.doc);r.buy();
  assert.equal(r.element('linkDialog').open,true);assert.equal(JSON.stringify(r.doc),before,'계좌 선택 전에는 원본 불변');
  const inputs=r.inputs('[data-link-n]');inputs[0].value='4';inputs[1].value='6';submit();
  assert.equal(r.element('linkDialog').open,false);assert.equal(r.item.shares,9);assert.equal(other.shares,8);
  nearAverage(r.item.averagePrice,850/9);assert.equal(other.averagePrice,95);assert.equal(r.record().items.length,2);
  for(const e of r.record().items)assert.equal(e.execPrice,100);
  r.change('[data-purchase-exec]',110);nearAverage(r.item.averagePrice,890/9);assert.equal(other.averagePrice,102.5);
  r.link.rescale('buy:a:end',{qty:5,price:100,execPrice:110,currency:'KRW',value:0.05});
  assert.equal(r.item.shares,7);assert.equal(other.shares,5);nearAverage(r.item.averagePrice,670/7);assert.equal(other.averagePrice,98);
  const saved=r.writes.at(-1).allocation.groups[0].items;assert.equal(saved[0].averagePrice,r.item.averagePrice);assert.equal(saved[1].averagePrice,98);
  r.link.uncheck('buy:a:end',{currency:'KRW'});nearAverage(r.item.averagePrice,90);nearAverage(other.averagePrice,80);
});

test('계좌 선택 창 취소·반영 안 함은 보유·평균가·표식을 바꾸지 않는다',()=>{
  for(const skip of [false,true]){
    const r=averageFixture(),{other}=averageDialog(r),before=JSON.stringify(r.doc);r.buy();
    if(skip)r.element('linkSkip').onclick();else r.element('linkDialog').events.close();
    assert.equal(r.item.shares,5);assert.equal(r.item.averagePrice,90);assert.equal(other.shares,2);assert.equal(other.averagePrice,80);assert.equal(r.record(),undefined);
    if(skip){assert.ok(r.execution());r.change('[data-purchase-exec]',110);assert.equal(r.item.averagePrice,90);}
    else assert.equal(JSON.stringify(r.doc),before);
  }
});

test('1순위 변경 후 shift로 이어 사면 새 계좌만 평균가를 맞춘다',()=>{
  const r=averageFixture(),{other,move}=linkedAccounts(r,{tradeTicker:'111111',price:100});delete other.tradeTicker;other.averagePrice=80;r.render();
  r.fill(4);const original=r.item.averagePrice;nearAverage(original,850/9);
  move('b',-1);r.fill(7);assert.equal(r.item.shares,9);assert.equal(r.item.averagePrice,original);assert.equal(other.shares,8);assert.equal(other.averagePrice,87.5);
  const byId=Object.fromEntries(r.record().items.map(e=>[e.id,e]));assert.equal(byId.a.execPrice,100);assert.equal(byId.b.execPrice,100);
  r.fill(5);assert.equal(r.item.averagePrice,original);nearAverage(other.averagePrice,500/6);
});

test('매도 뒤 회차보다 보유가 적어도 다른 1순위 계좌로 이어 사면 기존 계좌 평균가·표식을 유지한다',()=>{
  for(const markedPrice of [100,100+Number.EPSILON*100]){
    const r=averageFixture({budget:0.12}),{other,move}=linkedAccounts(r,{tradeTicker:'111111',price:100});
    delete other.tradeTicker;other.shares=0;r.render();r.fill(10);
    const average=r.item.averagePrice;nearAverage(average,1450/15);
    r.record().items[0].execPrice=markedPrice;const marked=JSON.stringify(r.record().items[0]);
    r.item.shares=5;r.render();move('b',-1);r.fill(12);
    assert.equal(r.item.shares,5);assert.equal(r.item.averagePrice,average);
    const byId=Object.fromEntries(r.record().items.map(e=>[e.id,e]));assert.equal(JSON.stringify(byId.a),marked,'부동소수 오차 이내의 같은 몫은 표식도 유지');
    assert.equal(other.shares,2);assert.equal(other.averagePrice,100);assert.equal(byId.b.execPrice,100);assert.equal(byId.b.avgFresh,true);
    const saved=r.writes.at(-1).allocation.groups[0].items;
    assert.equal(saved[0].averagePrice,average);assert.equal(r.writes.at(-1).allocation.trades['buy:a:end'].items[1].avgFresh,true);
  }
});

test('추종 ETF는 기준가 대신 실제 매수 tradePrice로 평균가를 계산한다',()=>{
  const r=averageFixture({currency:'USD',tracking:true,trackingPrice:20,budget:0.02,average:18});r.buy();
  assert.equal(r.execution().price,100);assert.equal(r.execution().tradePrice,20);assert.equal(r.record().items[0].execPrice,20);nearAverage(r.item.averagePrice,290/15);
  const before=JSON.stringify(r.doc);r.render();assert.equal(JSON.stringify(r.doc),before);
  r.change('[data-purchase-exec]',22);nearAverage(r.item.averagePrice,310/15);r.cancel();nearAverage(r.item.averagePrice,18);
});

test('달러 평균가·체결은 달러로 맞추고 비트코인 원화 평균가와 금액 관리·환산 항목은 제외한다',()=>{
  const usd=averageFixture({currency:'USD'});usd.buy();nearAverage(usd.item.averagePrice,1450/15);usd.cancel();nearAverage(usd.item.averagePrice,90);
  for(const krw of [false,true]){
    const r=averageFixture({manual:true,bitcoin:true,currency:'USD',shares:0.01,manualShares:0.01,manualAmount:0.1});if(krw)r.item.averageCurrency='KRW';r.render();r.buy();
    if(krw){assert.equal(r.item.averagePrice,90);assert.equal(Object.hasOwn(r.record().items[0],'execPrice'),false);}
    else{assert.equal(r.item.averagePrice,95);assert.equal(r.record().items[0].execPrice,100);}
    r.change('[data-purchase-exec]',110);assert.equal(r.item.averagePrice,krw?90:100);
  }
  const money=averageFixture();delete money.item.shares;money.item.amount=100;money.item.base=100;money.render();money.buy();
  assert.equal(money.item.averagePrice,90);assert.equal(Object.hasOwn(money.record().items[0],'execPrice'),false);
  const converted=averageFixture();converted.item.tradeTicker='222222';converted.prices.stocks['222222']={kind:'국내',close:100};
  converted.link.check({ticker:'111111',trade:{sign:1,qty:10,price:100,execPrice:110,currency:'KRW'},picks:[{id:'a',unit:'shares',n:10}],commit:()=> 'buy:a:end'});
  assert.equal(converted.item.averagePrice,90);assert.equal(converted.record().items[0].converted,true);assert.equal(Object.hasOwn(converted.record().items[0],'execPrice'),false);
});

test('분할매도·손절 반영은 새 체결·정정·취소 모두 평균가를 유지한다',()=>{
  for(const prefix of ['sell','cut']){
    const r=averageFixture(),key=`${prefix}:example:0`,trade={sign:-1,qty:2,price:100,execPrice:110,currency:'KRW'};
    r.link.check({ticker:'111111',trade,picks:[{id:'a',unit:'shares',n:2}],commit:()=>key});
    assert.equal(r.item.averagePrice,90);assert.equal(Object.hasOwn(r.doc.allocation.trades[key].items[0],'execPrice'),false);
    r.link.rescale(key,{...trade,qty:1});assert.equal(r.item.averagePrice,90);r.link.uncheck(key,trade);assert.equal(r.item.averagePrice,90);
  }
});

test('표식 없는 돌파 회차는 체결가만 숫자로 저장하고 기준가·금액·자산·알림은 유지한다',()=>{
  for(const completed of [false,true]){
    const r=setup({budget:10});
    assert.equal(r.input('[data-purchase-exec]'),undefined,'미체결은 체결가 입력 없음');
    if(completed)r.change('[data-purchase-buy]',true);else r.change('[data-purchase-buy-shares]',7);
    r.item.averagePrice=8000;r.item.buyPlan.notify={stages:true};r.render();
    const b=r.item.buyPlan.buys.end,before=JSON.parse(JSON.stringify(r.doc)),rules=JSON.stringify(r.rules()),sections=[];
    delete before.allocation.groups[0].items[0].buyPlan.buys.end.execPending;
    r.store.saveSection=section=>{sections.push(section);r.storage.set('etf-planner-assets-v1',JSON.stringify(r.doc));};
    const input=r.input('[data-purchase-exec]');
    assert.equal(input.value,'10,000');assert.equal(input.attrs.type,'text');assert.equal(input.attrs.inputmode,'decimal');
    r.type(input,'9876.54');assert.equal(input.value,'9,876.54');input.onchange();
    assert.equal(b.execPrice,9876.54);assert.deepEqual(sections,['allocation']);
    assert.equal(JSON.parse(r.storage.get('etf-planner-assets-v1')).allocation.groups[0].items[0].buyPlan.buys.end.execPrice,9876.54);
    const withoutExec=JSON.parse(JSON.stringify(r.doc));delete withoutExec.allocation.groups[0].items[0].buyPlan.buys.end.execPrice;
    assert.deepEqual(withoutExec,before,'체결가와 확인 대기 외 기록은 불변');
    assert.equal(JSON.stringify(r.rules()),rules);assert.equal(b.price,10000);assert.equal(r.item.averagePrice,8000);
    assert.match(r.html(),/future-tap-price purchase-exec-price/);assert.match(r.html(),/aria-hidden="true">₩9876\.54<\/span>/,'한 줄 회차표의 체결가는 금액만');
    const saved=JSON.stringify(r.doc);r.render();r.render();assert.equal(JSON.stringify(r.doc),saved,'조회는 체결가를 만들거나 바꾸지 않음');
  }
});

test('돌파·직접 입력의 체결가는 빈칸·기본값 입력 때 선택 필드를 삭제한다',()=>{
  for(const manual of [false,true]){
    const r=setup({manual}),record=()=>manual?r.item.buyPlan.stages[0]:r.item.buyPlan.buys.end;
    r.change(manual?'[data-purchase-shares]':'[data-purchase-buy-shares]',4);
    assert.equal(Object.hasOwn(record(),'execPrice'),false);
    for(const reset of ['', '10,000']){
      r.change('[data-purchase-exec]','12,345.67');assert.equal(record().execPrice,12345.67);
      r.change('[data-purchase-exec]',reset);assert.equal(Object.hasOwn(record(),'execPrice'),false);
      assert.equal(r.input('[data-purchase-exec]').value,'10,000');
    }
  }
});

test('체결가 0·음수·문자·숫자 형식 오류는 저장하지 않고 기존 값으로 다시 그린다',()=>{
  for(const manual of [false,true]){
    const r=setup({manual});r.change(manual?'[data-purchase-shares]':'[data-purchase-buy-shares]',4);
    r.change('[data-purchase-exec]',9999);const before=JSON.stringify(r.doc),sections=[];r.store.saveSection=s=>sections.push(s);
    for(const value of ['0','-1','문자','1e3','Infinity']){
      const input=r.input('[data-purchase-exec]');input.value=value;input.onchange();
      assert.equal(JSON.stringify(r.doc),before,value);assert.equal(input.reported,true,value);
      assert.equal(r.input('[data-purchase-exec]').value,'9,999',value);
    }
    assert.deepEqual(sections,[]);
  }
});

test('체결 수량 추가·정정은 체결가를 유지하고 0·체크 해제는 체결가도 지운다',()=>{
  for(const manual of [false,true])for(const cancel of ['zero','uncheck']){
    const r=setup({manual,manualShares:10,budget:10}),shares=manual?'[data-purchase-shares]':'[data-purchase-buy-shares]',done=manual?'[data-purchase-done]':'[data-purchase-buy]',record=()=>manual?r.item.buyPlan.stages[0]:r.item.buyPlan.buys.end;
    r.change(shares,4);r.change('[data-purchase-exec]',10100);
    for(const qty of [6,10,3]){r.change(shares,qty);assert.equal(record().execPrice,10100);}
    r.change(done,true);assert.equal(record().execPrice,10100);
    if(cancel==='zero')r.change(shares,0);else r.change(done,false);
    assert.equal(r.item.shares,10);assert.equal(r.input('[data-purchase-exec]'),undefined);
    if(manual){assert.equal(record().shares,10);assert.equal(Object.hasOwn(record(),'execPrice'),false);}
    else assert.equal(r.item.buyPlan.buys,undefined);
  }
});

test('추종 ETF 체결가 기본값·통화는 첫 체결의 tradePrice·tradeCurrency를 따른다',()=>{
  for(const manual of [false,true]){
    const r=setup({manual,currency:'USD',price:100,budget:135,manualShares:10,manualAmount:135,tracking:true,trackingPrice:15000});
    r.change(manual?'[data-purchase-shares]':'[data-purchase-buy-shares]',60);
    const b=manual?r.item.buyPlan.stages[0]:r.item.buyPlan.buys.end;
    assert.equal(b.price,100);assert.equal(b.tradePrice,15000);assert.equal(r.input('[data-purchase-exec]').value,'15,000');
    assert.match(r.html(),/aria-hidden="true">₩15000<\/span>/);assert.match(r.input('[data-purchase-exec]').attrs['aria-label'],/222222 1주.*KRW/);
    const actual=b.actual,held=r.item.shares;r.change('[data-purchase-exec]',15100);
    assert.equal(b.execPrice,15100);assert.equal(b.actual,actual);assert.equal(r.item.shares,held);
    r.change('[data-purchase-exec]','15,000');assert.equal(Object.hasOwn(b,'execPrice'),false,'기준가 100이 아닌 실제 매수 기본값');
  }
  const r=setup({tracking:true,trackingPrice:20,trackingCurrency:'USD',budget:10});r.change('[data-purchase-buy-shares]',2);
  assert.match(r.html(),/aria-hidden="true">\$20<\/span>/,'원화 계획의 달러 체결가도 금액만');assert.match(r.input('[data-purchase-exec]').attrs['aria-label'],/BBB 1주.*USD/);
});

test('달러 회차는 원화 환산 줄을 체결가로 대체하고 비트코인 체결가는 1 BTC 가격을 보인다',()=>{
  const r=setup({currency:'USD',price:90,end:120,budget:100,ma:{'25선':100}}),blocks=()=>[...r.html().matchAll(/<div class="stage-price">([\s\S]*?)<\/div>/g)].map(m=>m[1]);
  assert.ok(blocks().length>1);assert.ok(blocks().every(b=>b.includes('class="krw"')));
  r.change('[data-purchase-buy-shares]',1);
  assert.match(blocks()[0],/aria-hidden="true">\$100<\/span>/);assert.doesNotMatch(blocks()[0],/class="krw"/);
  assert.ok(blocks().slice(1).every(b=>b.includes('class="krw"')));
  const btc=setup({manual:true,bitcoin:true,currency:'USD',price:90000.12,manualShares:0.00012345,manualAmount:1});
  btc.change('[data-purchase-shares]','0.00006');
  assert.match(btc.html(),/purchase-table[^"\n]* btc"/);assert.match(btc.html(),/체결 \$90000\.12/);
  assert.match(btc.input('[data-purchase-exec]').attrs['aria-label'],/BTC-USD 1 BTC/);
  assert.equal(btc.input('[data-purchase-exec]').value,'90,000.12');btc.change('[data-purchase-exec]','90,012.34');
  assert.equal(btc.item.buyPlan.stages[0].execPrice,90012.34);assert.equal(btc.item.shares,0.01006);
  assert.match(btc.html(),/purchase-qty"><small class="qty-left">남은<\/small>0\.00006345/);
});

test('분할매수 직접 입력: 체결 주수만 입력하고 금액은 자동 계산한다',()=>{
  const r=setup({manual:true});r.change('[data-purchase-done]',true);assert.equal(r.item.shares,18);
  assert.equal(r.input('[data-purchase-actual]'),undefined);
  r.change('[data-purchase-shares]',7);assert.equal(r.item.shares,17);
  assert.equal(r.item.buyPlan.stages[0].actual,7.7875);
  r.change('[data-purchase-done]',false);assert.equal(r.item.shares,10);
});

test('비트코인 회차표는 매수·체결을 한 칸에 쌓고 수량은 BTC 소수 그대로, 부분 체결은 남은 BTC, 기준가 칸은 센트 없이 보인다',()=>{
  const r=setup({bitcoin:true,currency:'USD',manual:true,price:60000.5,manualShares:0.00036134,manualAmount:2.16804}),html=r.html();
  assert.match(html,/class="purchase-table[^"]* btc" id="purchaseTable"/);
  assert.doesNotMatch(html,/purchase-table-head/);
  assert.match(html,/<span class="price">\$60,001<\/span><span class="krw">≈ ₩60,000,500/,'기준가 칸은 센트를 빼고 반올림, 원화 환산은 원래 가격');
  assert.match(html,/class="purchase-qty">0\.00036134<\/div>\s*<div class="purchase-fill"><input type="number" min="0" max="0\.00036134" step="1e-8" inputmode="decimal" data-purchase-shares="a"[^>]*누적 체결 수량 \(BTC\)"/);
  r.change('[data-purchase-shares]','0.00012');assert.equal(r.item.shares,0.01012);assert.equal(r.item.buyPlan.stages[0].shares,0.00012);
  assert.match(r.html(),/<small>부분 체결<\/small>[\s\S]*?class="purchase-qty"><small class="qty-left">남은<\/small>0\.00024134<\/div>[\s\S]*?value="0\.00012"/);
  assert.doesNotMatch(setup({manual:true}).html(),/ btc"|qty-left|매수 \/ 체결/,'주식 회차표는 그대로');
});

test('분할매수: 체크 전 10주 중 7주를 기록하면 7주만 반영하고 잔량 3주를 유지한다',()=>{
  for(const options of [{budget:10},{budget:10,currency:'USD',price:10}]){
    const r=setup(options);r.change('[data-purchase-buy-shares]',7);
    assert.equal(r.item.buyPlan.buys.end.plannedShares,10);assert.equal(r.item.buyPlan.buys.end.shares,7);
    assert.equal(r.item.shares,17);assert.equal(r.doc.allocation.trades['buy:a:end'].qty,7);
    assert.match(r.html(),partialRow(7,3));
    assert.match(r.html(),countText(0,1));assert.match(r.html(),/<small> · 부분 1<\/small>/);
    assert.equal(r.input('[data-purchase-buy]').checked,false);assert.equal(r.input('[data-purchase-buy]').indeterminate,true);
    r.change('[data-purchase-buy-shares]',9);assert.equal(r.item.shares,19,'추가 2주만 반영');
    assert.match(r.html(),/<small>남은 1주<\/small>/);
    r.change('[data-purchase-buy]',true);assert.equal(r.item.shares,20,'마지막 1주만 반영');
    assert.equal(r.input('[data-purchase-buy]').checked,true);assert.match(r.html(),countText(1,1));
    r.change('[data-purchase-buy-shares]',0);assert.equal(r.item.shares,10);
    assert.equal(r.item.buyPlan.buys,undefined);assert.equal(r.doc.allocation.trades,undefined);
  }
});

test('분할매수: 완료 후 수량을 줄이면 부분 체결로 돌아가고 잘못된 입력은 자산을 바꾸지 않는다',()=>{
  const r=setup();r.change('[data-purchase-buy]',true);r.change('[data-purchase-buy-shares]',7);
  assert.match(r.html(),/<small>남은 1주<\/small>/);assert.equal(r.input('[data-purchase-buy]').checked,false);
  for(const value of [9,7.5,-1,'',Infinity]){r.change('[data-purchase-buy-shares]',value);assert.equal(r.item.shares,17);}
  r.change('[data-purchase-buy]',true);assert.equal(r.item.shares,18);
  r.change('[data-purchase-buy]',false);assert.equal(r.item.shares,10);
});

test('분할매수: 시세가 바뀌고 원래 단계가 사라져도 부분 체결 잔량과 예산을 보존한다',()=>{
  const r=setup({budget:50,price:14000,ma:{'25선':10000,'32선':13000},names:['25선','32선']});
  r.change('[data-purchase-buy-shares]',7);
  assert.equal(r.item.buyPlan.buys['25선:0'].plannedShares,10);
  r.prices.stocks['111111'].ma={'25선':15000,'32선':16000};r.render();
  assert.match(r.html(),partialRow(7,3));
  assert.equal(r.item.buyPlan.buys['25선:0'].price,10000,'원래 회차 가격도 유지');
  r.change('[data-purchase-buy-shares]',10);assert.equal(r.item.shares,20);
});

test('분할매수 직접 입력: 부분 체결·추가 체결·체크 취소가 원래 계획 수량을 보존한다',()=>{
  const r=setup({manual:true,manualShares:10,manualAmount:10});
  r.change('[data-purchase-shares]',7);assert.equal(r.item.shares,17);
  assert.equal(r.item.buyPlan.stages[0].plannedShares,10);assert.equal(r.item.buyPlan.stages[0].partial,true);
  assert.equal(r.item.buyPlan.stages[0].done,undefined);assert.match(r.html(),/<small>남은 3주<\/small>/);
  r.change('[data-purchase-done]',true);assert.equal(r.item.shares,20);
  assert.equal(r.item.buyPlan.stages[0].done,true);assert.equal(r.item.buyPlan.stages[0].partial,undefined);
  r.change('[data-purchase-done]',false);assert.equal(r.item.shares,10);
  assert.equal(r.item.buyPlan.stages[0].shares,10);assert.equal(r.item.buyPlan.stages[0].plannedShares,undefined);
});

test('분할매수 금액 계획도 예정액·가격으로 주수를 계산해 체결 7주와 잔량 3주를 기록한다',()=>{
  const r=setup({manual:true,manualShares:null,manualAmount:10});
  assert.match(r.html(),/purchase-qty">10주</);assert.equal(r.input('[data-purchase-actual]'),undefined);
  r.change('[data-purchase-shares]',7);assert.equal(r.item.shares,17);
  assert.equal(r.item.buyPlan.stages[0].plannedShares,10);assert.equal(r.item.buyPlan.stages[0].actual,7);
  assert.match(r.html(),partialRow(7,3));
  r.change('[data-purchase-done]',true);assert.equal(r.item.shares,20);
  r.change('[data-purchase-shares]',8);assert.equal(r.item.shares,18);
  assert.match(r.html(),/<small>남은 2주<\/small>/);
  r.change('[data-purchase-shares]',0);assert.equal(r.item.shares,10);
});

test('직접 입력 매수: 기준가가 없으면 체결을 막고 기존 체결 취소는 허용한다',()=>{
  for(const price of [null,0]){
    const r=setup({manual:true,manualShares:10,manualAmount:10});r.item.buyPlan.stages[0].price=price;r.render();
    assert.equal(r.input('[data-purchase-done]').disabled,true);assert.equal(r.input('[data-purchase-shares]').disabled,true);
    const before=JSON.stringify(r.doc);r.change('[data-purchase-done]',true);r.change('[data-purchase-shares]',7);
    assert.equal(JSON.stringify(r.doc),before);assert.match(r.html(),/기준가 대기/);
  }
  const r=setup({manual:true,manualShares:10,manualAmount:10});r.change('[data-purchase-shares]',7);
  delete r.item.buyPlan.stages[0].price;r.render();r.change('[data-purchase-shares]',0);
  assert.equal(r.item.shares,10);assert.equal(r.doc.allocation.trades,undefined);assert.equal(r.item.buyPlan.stages[0].partial,undefined);
});

test('직접 입력 매수: 예정액이 없으면 가격·수량·환율로 체결 금액을 계산하고 환율이 없으면 보유량을 바꾸지 않는다',()=>{
  for(const currency of ['KRW','USD'])for(const amount of [null,0]){
    const r=setup({currency,manual:true,price:currency==='USD'?10:10000,manualShares:10,manualAmount:amount});
    r.change('[data-purchase-shares]',7);assert.equal(r.item.shares,17);assert.equal(r.item.buyPlan.stages[0].actual,7);
    assert.match(r.html(),/<small>남은 3주<\/small>/);r.change('[data-purchase-done]',true);assert.equal(r.item.buyPlan.stages[0].actual,10);
    r.change('[data-purchase-done]',false);assert.equal(r.item.shares,10);assert.equal(r.doc.allocation.trades,undefined);
  }
  const r=setup({currency:'USD',manual:true,manualShares:10,manualAmount:null,fx:null});
  assert.equal(r.input('[data-purchase-shares]').disabled,true);assert.match(r.html(),/원\/달러 환율/);
  const before=JSON.stringify(r.doc);r.change('[data-purchase-shares]',7);r.change('[data-purchase-done]',true);assert.equal(JSON.stringify(r.doc),before);
});

test('매수 수량을 계산할 수 없으면 직접 핸들러를 호출해도 체결하지 않고 수량 없는 옛 기록도 0으로 취소한다',()=>{
  const r=setup({currency:'USD',price:100,tracking:true,missingTracking:true});const before=JSON.stringify(r.doc);
  r.change('[data-purchase-buy]',true);assert.equal(JSON.stringify(r.doc),before);
  r.item.buyPlan.buys={end:{actual:8.9,price:100}};r.render();
  assert.match(r.html(),/체결 수량 미입력/);r.change('[data-purchase-buy-shares]',0);
  assert.equal(r.item.buyPlan.buys,undefined);assert.equal(r.item.shares,10);assert.equal(r.doc.allocation.trades,undefined);
});

test('미국 ETF 추종: 실제 ETF 90주를 표시하고 부분 체결·추가 체결·취소에 같은 단위를 쓴다',()=>{
  const r=setup({currency:'USD',price:100,budget:135,tracking:true,trackingPrice:15000,fx:1350});
  assert.match(r.html(),/purchase-qty">90주</);assert.match(buyTargetLine(r),/<b class="purchase-target-name">테스트 종목<\/b><b class="buy-target-held">보유 10주<\/b><small class="buy-target-info"><span class="cut">테스트 계좌<\/span><span>·<\/span><span>222222<\/span><span>·<\/span><span>회당 ₩1350000<\/span><\/small><small class="purchase-target-balance">잔액 ₩0<\/small>/);assert.match(r.html(),/잔액 ₩0/);
  r.item.buyPlan.notify={stages:true};assert.equal(r.rules()[0].ticker,'AAA');assert.equal(r.rules()[0].targetPrice,100);
  r.change('[data-purchase-buy-shares]',60);
  const b=r.item.buyPlan.buys.end;assert.equal(b.shares,60);assert.equal(b.plannedShares,90);assert.equal(b.price,100);assert.equal(b.tradePrice,15000);assert.equal(b.tradeTicker,'222222');assert.equal(b.tradeCurrency,'KRW');assert.equal(b.actual,90);assert.equal(r.item.shares,70);
  assert.equal(r.doc.allocation.trades['buy:a:end'].price,15000,'반영 기록도 실제 ETF 가격');
  r.prices.stocks.AAA.close=200;r.prices.stocks['222222'].close=30000;r.prices.fx.close=1500;r.render();
  assert.match(r.html(),/<small>남은 30주<\/small>/);assert.equal(b.tradePrice,15000,'첫 체결 시 가격 고정');
  r.change('[data-purchase-buy]',true);assert.equal(r.item.shares,100);assert.equal(r.item.buyPlan.buys.end.actual,135);
  r.change('[data-purchase-buy]',false);assert.equal(r.item.shares,10);assert.equal(r.item.buyPlan.buys,undefined);
});

test('추종 ETF: 예산 내림·잔액·가격 누락·직접 입력·해외 추종 ETF 환율을 처리한다',()=>{
  const r=setup({currency:'USD',price:100,budget:100,tracking:true,trackingPrice:12300});
  assert.match(r.html(),/purchase-qty">81주</);assert.match(r.html(),/회당 ₩996300/);assert.match(r.html(),/잔액 ₩3700/);
  const missing=setup({currency:'USD',price:100,tracking:true,missingTracking:true});
  assert.match(missing.html(),/수량 계산 불가/);assert.equal(missing.input('[data-purchase-buy]').disabled,true);
  missing.change('[data-purchase-buy]',true);assert.equal(missing.item.shares,10);
  const manualPrice=setup({currency:'USD',price:100,budget:100,tracking:true,missingTracking:true,manualTrackingPrice:12300});
  assert.match(manualPrice.html(),/purchase-qty">81주</);manualPrice.edit();assert.match(manualPrice.element('purchaseTrackingInfo').innerHTML,/현재가 ₩12300 <small[^>]*>직접 입력/);
  const small=setup({currency:'USD',price:100,budget:0.9,tracking:true});assert.match(small.html(),/purchase-qty">0주</);assert.equal(small.input('[data-purchase-buy]').disabled,true);
  const foreign=setup({currency:'USD',price:100,budget:10,tracking:true,trackingCurrency:'USD',trackingPrice:20,fx:1000});
  assert.match(foreign.html(),/purchase-qty">5주</);foreign.change('[data-purchase-buy]',true);assert.equal(foreign.item.shares,15);assert.equal(foreign.item.buyPlan.buys.end.tradeCurrency,'USD');assert.equal(foreign.item.buyPlan.buys.end.actual,10);
});

test('추종 ETF 직접 입력: 기준 수량 10주와 실제 계획 90주를 구분하고 취소 때 원래 입력을 복원한다',()=>{
  for(const manualShares of [10,null]){
    const r=setup({currency:'USD',price:100,manual:true,manualShares,manualAmount:135,tracking:true,trackingPrice:15000,fx:1350});
    assert.match(r.html(),/purchase-qty">90주</);r.change('[data-purchase-shares]',63);assert.equal(r.item.shares,73);
    const b=r.item.buyPlan.stages[0];assert.equal(b.plannedShares,90);assert.equal(b.actual,94.5);assert.equal(b.sourceShares,manualShares);assert.equal(b.tradePrice,15000);
    r.prices.stocks['222222'].close=30000;r.render();assert.match(r.html(),/<small>남은 27주<\/small>/);
    r.change('[data-purchase-done]',true);assert.equal(r.item.shares,100);assert.equal(b.actual,135);
    r.change('[data-purchase-done]',false);assert.equal(r.item.shares,10);assert.equal(b.shares,manualShares??undefined);assert.equal(b.tradeTicker,undefined);assert.equal(b.sourceShares,undefined);
  }
});

test('같은 미국 티커를 추종해도 다른 실제 ETF 계좌에 주수를 더하지 않는다',()=>{
  const r=setup({currency:'USD',price:100,budget:135,tracking:true,trackingPrice:15000,fx:1350});
  const other={id:'b',name:'다른 추종 ETF',ticker:'AAA',tradeTicker:'333333',shares:20};r.doc.allocation.groups[0].items.push(other);
  r.prices.stocks['333333']={kind:'국내',close:30000,asOf:'2026-01-02'};r.render();r.change('[data-purchase-buy]',true);
  assert.equal(r.item.shares,100);assert.equal(other.shares,20);
});

test('추종 ETF: 같은 이름·코드의 기존 보유 계좌가 여럿이어도 계획에서 고른 항목에만 체결·추가·취소한다',()=>{
  const r=setup({currency:'USD',price:100,budget:135,tracking:true,trackingPrice:15000,fx:1350});
  const other={id:'b',name:r.item.name,ticker:'AAA',tradeTicker:'222222',shares:20},direct={id:'c',name:'같은 ETF 직접 보유',ticker:'222222',shares:30},source={id:'ref',name:'기준 미국 ETF',ticker:'AAA',shares:5};
  r.doc.allocation.groups.push({id:'other',name:'다른 계좌',items:[other,direct,source]});
  const before=JSON.stringify(r.doc);r.render();assert.equal(JSON.stringify(r.doc),before,'대상 표시만으로 기존 보유 기록을 바꾸지 않음');
  r.edit();const target=()=>r.element('purchaseTargetInfo').innerHTML;
  assert.match(target(),/매수 반영 대상<\/b> 자산 배분 › 테스트 계좌 › 테스트 종목/);assert.match(target(),/현재 보유 <b[^>]*>10주<\/b> · 체결 주수를 더합니다/);
  r.element('purchaseDialog').close();r.change('[data-purchase-buy-shares]',60);
  assert.equal(r.item.shares,70);assert.deepEqual([other.shares,direct.shares,source.shares],[20,30,5]);
  assert.equal(r.doc.allocation.trades['buy:a:end'].items.length,1);assert.equal(r.doc.allocation.trades['buy:a:end'].items[0].id,'a');
  r.item.name='바뀐 종목 이름';r.doc.allocation.groups[0].items=[];r.doc.allocation.groups[1].items.push(r.item);r.render();
  r.edit();assert.match(target(),/매수 반영 대상<\/b> 자산 배분 › 다른 계좌 › 바뀐 종목 이름/);
  r.element('purchaseDialog').close();r.change('[data-purchase-buy]',true);assert.equal(r.item.shares,100);assert.deepEqual([other.shares,direct.shares,source.shares],[20,30,5]);
  r.change('[data-purchase-buy]',false);assert.equal(r.item.shares,10);assert.deepEqual([other.shares,direct.shares,source.shares],[20,30,5]);assert.equal(r.doc.allocation.trades,undefined);
});

test('추종 ETF: 금액으로 관리하는 기존 항목은 평가액을 표시하고 체결 금액만 더했다가 복원한다',()=>{
  const r=setup({currency:'USD',price:100,budget:135,tracking:true,trackingPrice:15000,fx:1350});
  delete r.item.shares;r.item.amount=100;r.item.base=15000;r.render();
  r.edit();assert.match(r.element('purchaseTargetInfo').innerHTML,/현재 평가액 <b>100만원<\/b> · 체결 금액을 더합니다/);
  r.element('purchaseDialog').close();r.change('[data-purchase-buy-shares]',60);assert.equal(r.item.amount,190);assert.equal(r.item.shares,undefined);
  assert.equal(r.doc.allocation.trades['buy:a:end'].items[0].amount,90);
  r.change('[data-purchase-buy]',true);assert.equal(r.item.amount,235);assert.equal(r.item.base,15000);
  r.change('[data-purchase-buy]',false);assert.equal(r.item.amount,100);assert.equal(r.item.shares,undefined);
});

const dismissedPurchaseNoteKey='etf-planner-purchase-note-dismissed';
const purchaseNote=(r,kind)=>r.inputs('[data-purchase-note]').find(n=>n.dataset.noteKind===kind);
const dismissedPurchaseNotes=r=>JSON.parse(r.storage.get(dismissedPurchaseNoteKey)||'{}');
const dismissPurchaseNote=(r,kind)=>{purchaseNote(r,kind).onclick();r.element('purchaseNoteConfirm').onclick();};
test('매수 안내 닫기는 요소만 지우고 다시 그리기·새 페이지에서도 같은 조건을 숨긴다',()=>{
  const r=setup(),note=purchaseNote(r,'noKnown'),before=JSON.stringify(r.doc),stored=r.storage.get('etf-planner-assets-v1'),writes=r.htmlWrites();
  assert.equal(note.attrs.type,'button');assert.equal(note.attrs.title,'눌러서 닫기');assert.doesNotMatch(r.html(),/purchase-note-close|×/);
  note.onclick();assert.equal(r.element('purchaseNoteDialog').open,true);assert.equal(note.removed,undefined);assert.deepEqual(dismissedPurchaseNotes(r),{});
  r.element('purchaseNoteConfirm').onclick();assert.equal(r.element('purchaseNoteDialog').open,false);assert.equal(note.removed,true);assert.equal(r.htmlWrites(),writes,'닫을 때 화면을 다시 그리지 않음');assert.doesNotMatch(r.html(),/이동평균 시세를 기다리는 중입니다/);
  assert.deepEqual(dismissedPurchaseNotes(r),{a:{noKnown:JSON.stringify('noKnown')}});r.render();assert.equal(purchaseNote(r,'noKnown'),undefined);
  assert.equal(JSON.stringify(r.doc),before);assert.equal(r.storage.get('etf-planner-assets-v1'),stored,'자산·계획·동기화 문서는 저장하지 않음');
  const reopened=setup({dismissed:dismissedPurchaseNotes(r)});assert.equal(purchaseNote(reopened,'noKnown'),undefined);
});
test('안내 닫기 확인창에서 취소하면 유지하고 닫기를 눌러도 다른 안내는 남긴다',()=>{
  const r=setup({wait:'25일선'});r.item.ticker='';r.render();
  const line=purchaseNote(r,'waitLine'),ticker=purchaseNote(r,'waitTicker'),writes=r.htmlWrites();
  line.onclick();r.element('purchaseNoteCancel').onclick();
  assert.equal(r.element('purchaseNoteDialog').open,false);assert.equal(line.removed,undefined);assert.equal(ticker.removed,undefined);assert.deepEqual(dismissedPurchaseNotes(r),{});
  dismissPurchaseNote(r,'waitLine');assert.equal(line.removed,true);assert.equal(ticker.removed,undefined);assert.equal(purchaseNote(r,'waitTicker'),ticker);
  assert.equal(r.htmlWrites(),writes);assert.deepEqual(Object.keys(dismissedPurchaseNotes(r).a),['waitLine']);
});
test('닫기 확인 중 다시 그려도 같은 안내만 지우고 조건이 바뀐 안내는 남긴다',()=>{
  const r=setup({wait:'25일선'});purchaseNote(r,'waitLine').onclick();r.render();const redrawn=purchaseNote(r,'waitLine');
  r.element('purchaseNoteConfirm').onclick();assert.equal(redrawn.removed,true);assert.equal(purchaseNote(r,'waitLine'),undefined);
  r.item.buyPlan.wait.line='32일선';r.render();purchaseNote(r,'waitLine').onclick();r.item.buyPlan.wait.line='42일선';r.render();
  const changed=purchaseNote(r,'waitLine');r.element('purchaseNoteConfirm').onclick();
  assert.equal(changed.removed,undefined);assert.equal(purchaseNote(r,'waitLine'),changed);assert.deepEqual(dismissedPurchaseNotes(r),{});
});
test('뺀 선 안내는 가격만 바뀌면 계속 숨기고 빠진 선 목록이 바뀌면 다시 표시한다',()=>{
  const r=setup({budget:100,end:null,names:['25일선','32일선','60개월선','80개월선'],price:11000,ma:{'25일선':14000,'32일선':12000,'60개월선':9000,'80개월선':10000}});
  dismissPurchaseNote(r,'aboveLast');assert.deepEqual(JSON.parse(dismissedPurchaseNotes(r).a.aboveLast),['25일선','32일선']);
  for(const key of Object.keys(r.prices.stocks['111111'].ma))r.prices.stocks['111111'].ma[key]*=1.1;
  r.render();assert.equal(purchaseNote(r,'aboveLast'),undefined,'가격은 sig에 넣지 않음');
  r.prices.stocks['111111'].ma['32일선']=10000;r.render();assert.ok(purchaseNote(r,'aboveLast'));assert.match(r.html(),/이미 위에 있는 25일선은 매수 회차에서 뺐습니다/);assert.equal(dismissedPurchaseNotes(r).a,undefined);
});
test('이전 체결 이하 안내는 시세 종가 변화와 무관하며 빠진 선 목록이 바뀌면 다시 표시한다',()=>{
  const r=setup({budget:100,end:null,names:['25일선','32일선','60개월선','80개월선'],price:11000,
    ma:{'25일선':10000,'32일선':9000,'60개월선':12000,'80개월선':15000}});
  r.item.buyPlan.buys={'60개월선:0':{price:12000,shares:1,plannedShares:1,actual:1.2}};r.render();
  const sig=()=>JSON.parse(dismissedPurchaseNotes(r).a.skipped);
  dismissPurchaseNote(r,'skipped');assert.ok(sig().includes('32일선'));
  r.prices.stocks['111111'].close=11500;r.render();assert.equal(purchaseNote(r,'skipped'),undefined);
  r.prices.stocks['111111'].ma['32일선']=13000;r.render();assert.ok(purchaseNote(r,'skipped'));assert.equal(dismissedPurchaseNotes(r).a,undefined);
});

test('매수 안내 조건이 사라졌다 돌아오면 같은 sig도 다시 표시한다',()=>{
  const r=setup();dismissPurchaseNote(r,'noKnown');r.prices.stocks['111111'].ma={'25선':9000};r.render();
  assert.equal(purchaseNote(r,'noKnown'),undefined);assert.deepEqual(dismissedPurchaseNotes(r),{});
  r.prices.stocks['111111'].ma={};r.render();assert.ok(purchaseNote(r,'noKnown'));
});
test('선택하지 않은 매수 계획의 안내도 조건 변경·계획 삭제 때 닫기 기록을 정리한다',()=>{
  const r=setup(),other={id:'b',name:'가상 대기 종목',ticker:'222222',shares:5,buyPlan:{wait:{line:'60일선'}}};
  r.doc.allocation.groups[0].items.push(other);r.prices.stocks['222222']={kind:'국내',close:10000,asOf:'2026-01-02'};r.render();
  const select=id=>r.inputs('[data-purchase-select]').find(n=>n.dataset.purchaseSelect===id).onclick();
  select('b');dismissPurchaseNote(r,'waitLine');select('a');assert.ok(dismissedPurchaseNotes(r).b);
  r.prices.stocks['222222'].ma={'60일선':9000};r.render();assert.equal(dismissedPurchaseNotes(r).b,undefined);
  r.prices.stocks['222222'].ma={};r.render();select('b');assert.ok(purchaseNote(r,'waitLine'));
  dismissPurchaseNote(r,'waitLine');select('a');delete other.buyPlan;r.render();assert.equal(dismissedPurchaseNotes(r).b,undefined);
});
test('시세 대기 안내 sig는 시작선·마지막 선·시세 없는 선 목록과 예산만 구분한다',()=>{
  const start=setup({names:['25일선','32일선'],end:15000});start.item.buyPlan.lines.startLine='25일선';start.render();dismissPurchaseNote(start,'waitingStart');
  assert.equal(JSON.parse(dismissedPurchaseNotes(start).a.waitingStart),'25일선');start.item.buyPlan.lines.startLine='32일선';start.render();assert.ok(purchaseNote(start,'waitingStart'));
  const last=setup({names:['25일선','32일선'],end:null});dismissPurchaseNote(last,'waitingLast');assert.equal(JSON.parse(dismissedPurchaseNotes(last).a.waitingLast),'32일선');
  last.item.buyPlan.lines.names.push('42일선');last.render();assert.ok(purchaseNote(last,'waitingLast'));
  const missing=setup({names:['25일선','32일선','42일선'],end:15000,ma:{'25일선':10000}});dismissPurchaseNote(missing,'missing');
  assert.deepEqual(JSON.parse(dismissedPurchaseNotes(missing).a.missing),['32일선','42일선']);missing.prices.stocks['111111'].ma['32일선']=11000;missing.render();assert.ok(purchaseNote(missing,'missing'));
  const spaced=setup({names:['25일선','32일선','42일선'],budget:3,end:20000,price:9000,ma:{'25일선':10000,'32일선':12000,'42일선':15000}});dismissPurchaseNote(spaced,'spaced');
  assert.deepEqual(JSON.parse(dismissedPurchaseNotes(spaced).a.spaced),[3,['25일선','32일선','42일선']]);spaced.item.buyPlan.lines.budget=4;spaced.render();assert.ok(purchaseNote(spaced,'spaced'));
});
test('매수대기 두 안내는 기준선·종목 코드가 달라지면 다시 표시하고 하단 주석은 유지한다',()=>{
  const r=setup({wait:'25일선'});dismissPurchaseNote(r,'waitLine');r.render();assert.equal(purchaseNote(r,'waitLine'),undefined);assert.match(r.html(),/class="footnote">현재가가 25일선 이하가 되면/);
  r.item.buyPlan.wait.line='60일선';r.render();assert.ok(purchaseNote(r,'waitLine'));assert.equal(dismissedPurchaseNotes(r).a,undefined);
  r.item.ticker='';r.render();dismissPurchaseNote(r,'waitTicker');assert.equal(JSON.parse(dismissedPurchaseNotes(r).a.waitTicker),'');r.render();assert.equal(purchaseNote(r,'waitTicker'),undefined);
  r.item.ticker='가상 <코드>';r.render();assert.ok(purchaseNote(r,'waitTicker'));assert.doesNotMatch(r.html(),/가상 <코드>/);
});
test('localStorage 읽기·쓰기 예외에도 안내 닫기와 조건 초기화는 현재 페이지 메모리에서 동작한다',()=>{
  const r=setup({storageFailure:true});assert.doesNotThrow(()=>dismissPurchaseNote(r,'noKnown'));r.render();assert.equal(purchaseNote(r,'noKnown'),undefined);
  r.prices.stocks['111111'].ma={'25선':9000};assert.doesNotThrow(()=>r.render());r.prices.stocks['111111'].ma={};r.render();assert.ok(purchaseNote(r,'noKnown'));assert.equal(r.storage.has(dismissedPurchaseNoteKey),false);
});
test('분할매수 화면 JSON 백업·보관 기록 파일 이름은 한국 날짜를 쓴다',()=>{
  const r=setup(),now=Date.parse('2026-11-07T22:00:00Z'),files=[];
  r.ctx.Date=class extends Date{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};
  r.ctx.downloadJson=(value,name)=>files.push({value,name});r.initialize();
  r.element('purchaseExport').onclick();r.element('purchaseRecovery').onclick();
  assert.deepEqual(files.map(f=>f.name),['etf-planner-assets-2026-11-08.json','etf-planner-assets-recovery-2026-11-08.json']);
  assert.equal(files[0].value.exportedAt,'2026-11-07T22:00:00.000Z');
});

test('분할매수 계좌 추가는 같은 종목의 0주 계좌만 만들고 계획·보유·평균가·목표·체결을 복사하지 않는다',()=>{
  const r=setup();r.item.name='가상 ETF (H) (ISA)';r.item.target=20;r.item.averagePrice=500;r.item.note='가상 메모';r.item.section='가상 분류';r.render();
  const before=JSON.stringify(r.doc);r.element('purchaseAccountAdd').onclick();
  const f=r.element('purchaseAccountForm');assert.equal(f.group.value,'g');assert.equal(r.element('purchaseAccountDialog').open,true);
  r.element('purchaseAccountCancel').onclick();assert.equal(JSON.stringify(r.doc),before);
  r.element('purchaseAccountAdd').onclick();f.accountName.value='연금저축';f.onsubmit({preventDefault(){}});
  const added=r.doc.allocation.groups[0].items[1];assert.ok(added.id&&added.id!==r.item.id);
  assert.equal(added.name,'가상 ETF (H) (연금저축)');assert.equal(added.ticker,r.item.ticker);assert.equal(added.section,r.item.section);assert.equal(added.shares,0);
  for(const key of ['buyPlan','target','averagePrice','note','amount'])assert.equal(added[key],undefined,key);
  assert.equal(r.item.shares,10);assert.equal(r.item.target,20);assert.equal((r.html().match(/data-purchase-holding=/g)||[]).length,2);
  r.element('purchaseAccountAdd').onclick();f.accountName.value='연금저축';f.onsubmit({preventDefault(){}});assert.equal(r.doc.allocation.groups[0].items.length,2);assert.match(r.alerts.at(-1),/이미 있습니다/);
});

test('계좌 목표 비중은 기존 저장·예산 갱신을 쓰며 잘못된 값은 거부하고 빈 선택 필드는 지운다',()=>{
  const r=setup({realStore:true,cachedPrices:true});
  r.change('[data-purchase-target]',25);
  let saved=JSON.parse(r.storage.get('etf-planner-assets-v1')).allocation.groups[0].items[0];
  assert.equal(saved.target,25);assert.equal(saved.buyPlan.lines.budget,15,'목표 25만원 − 현재 10만원');
  for(const value of [-1,101,'Infinity','잘못된 비중']){const before=r.storage.get('etf-planner-assets-v1');r.change('[data-purchase-target]',value);assert.equal(r.storage.get('etf-planner-assets-v1'),before);}
  r.change('[data-purchase-target]','');saved=JSON.parse(r.storage.get('etf-planner-assets-v1')).allocation.groups[0].items[0];assert.equal(Object.hasOwn(saved,'target'),false);assert.equal(saved.shares,10);
});

test('분할매수에서 대표 계좌 삭제는 확인 후 기존 계획·체결 키·목표를 남은 같은 종목으로 이전한다',()=>{
  const r=setup({legacy:true});const a=r.doc.allocation,other={id:'b',name:'가상 ETF (연금저축)',ticker:r.item.ticker,shares:0};a.groups[0].items.push(other);r.item.target=20;r.render();
  assert.equal(r.inputs('[data-purchase-account-delete]').length,0);r.element('purchaseAccountDeleteToggle').onclick();
  const before=JSON.stringify(r.doc),plan=r.item.buyPlan;r.ctx.confirm=()=>false;r.inputs('[data-purchase-account-delete]')[0].onclick();assert.equal(JSON.stringify(r.doc),before);
  let message='';r.ctx.confirm=text=>{message=text;return true;};r.inputs('[data-purchase-account-delete]')[0].onclick();
  assert.match(message,/현재 보유량을 자산 배분에서도 삭제/);assert.match(message,/기록은 같은 종목의 남은 계좌로/);
  assert.equal(a.groups[0].items.length,1);assert.equal(other.buyPlan,plan);assert.equal(other.target,20);assert.equal(other.shares,0,'삭제한 계좌의 보유는 복사하지 않음');
  assert.ok(a.trades['buy:b:end']);assert.equal(a.trades['buy:a:end'],undefined);assert.match(r.html(),/data-purchase-item="b"/);
});

test('마지막 계좌 삭제는 계획도 삭제된다는 확인을 거치고 새 계좌 추가 취소는 기록을 만들지 않는다',()=>{
  const r=setup();r.element('purchaseAccountDeleteToggle').onclick();let message='';r.ctx.confirm=text=>{message=text;return true;};r.inputs('[data-purchase-account-delete]')[0].onclick();assert.match(message,/계획도 삭제됩니다/);assert.equal(r.doc.allocation.groups[0].items.length,0);assert.match(r.html(),/계획 없음/);
});

test('코드 없는 옛 수동 계획은 계좌 추가를 막고 입력 위치를 안내하며 기존 기록을 보존한다',()=>{
  for(const codes of [{},{ticker:'',tradeTicker:' '},{ticker:'  '}]){
    const r=setup({manual:true});delete r.item.ticker;Object.assign(r.item,codes);r.render();
    const before=JSON.stringify(r.doc),saved=r.storage.get('etf-planner-assets-v1');let writes=0;r.store.saveSection=()=>writes++;
    assert.equal(r.element('purchaseAccountAdd').disabled,true);
    assert.match(r.html(),/id="purchaseAccountAdd"[^>]*aria-describedby="purchaseAccountHint"/);
    assert.match(r.html(),/href="assets.html#alloc">자산 배분<\/a>에서 종목 코드 또는 실제 매수 ETF 코드를 먼저 입력/);
    r.element('purchaseAccountAdd').onclick();
    assert.ok(!r.element('purchaseAccountDialog').open);assert.equal(r.alerts.length,0,'disabled 버튼은 경고나 창을 열지 않음');
    assert.equal(JSON.stringify(r.doc),before);assert.equal(r.storage.get('etf-planner-assets-v1'),saved);assert.equal(writes,0);
  }
});

test('계좌 추가 창을 연 뒤 코드가 사라져도 제출 때 다시 검사해 연결 없는 계좌를 저장하지 않는다',()=>{
  const r=setup({manual:true});r.element('purchaseAccountAdd').onclick();assert.equal(r.element('purchaseAccountDialog').open,true);
  const f=r.element('purchaseAccountForm');f.accountName.value='연금저축';delete r.item.ticker;
  const before=JSON.stringify(r.doc),saved=r.storage.get('etf-planner-assets-v1');let writes=0;r.store.saveSection=()=>writes++;
  f.onsubmit({preventDefault(){}});
  assert.equal(JSON.stringify(r.doc),before);assert.equal(r.storage.get('etf-planner-assets-v1'),saved);assert.equal(writes,0);
  assert.equal(r.element('purchaseAccountDialog').open,true);assert.match(r.alerts.at(-1),/코드를 먼저 입력/);
});

test('기준 코드 없이 실제 매수 코드만 있는 기존 계획도 새 계좌가 연결되어 비중 편집·삭제할 수 있다',()=>{
  const r=setup({manual:true});delete r.item.ticker;r.item.tradeTicker='222222';r.prices.stocks['222222']={kind:'국내',close:10000,asOf:'2026-01-02'};r.render();
  assert.equal(r.element('purchaseAccountAdd').disabled,false);r.element('purchaseAccountAdd').onclick();
  const f=r.element('purchaseAccountForm');f.accountName.value='연금저축';f.onsubmit({preventDefault(){}});
  const added=r.doc.allocation.groups[0].items[1];assert.equal(added.tradeTicker,'222222');assert.equal(added.ticker,undefined);assert.equal(added.shares,0);
  assert.equal(r.inputs('[data-purchase-target]').length,1);assert.equal((r.html().match(/data-purchase-holding=/g)||[]).length,2);assert.doesNotMatch(r.html(),/id="purchaseAccountHint"/);
  const target=r.input('[data-purchase-target]');target.value='5';target.onchange();assert.equal(r.item.target,5);assert.equal(added.target,undefined);assert.match(visibleText(r.html()),/목표 5%/);
  r.element('purchaseAccountDeleteToggle').onclick();
  r.ctx.confirm=()=>true;r.inputs('[data-purchase-account-delete]')[1].onclick();assert.equal(r.doc.allocation.groups[0].items.length,1);assert.ok(r.item.buyPlan);assert.equal(r.item.target,5);
});

function tradeOnlyAccounts(){
  const r=setup({manual:true});delete r.item.ticker;Object.assign(r.item,{name:'가상 ETF (ISA)',tradeTicker:'222222',target:20,section:'가상 분류'});
  r.item.buyPlan.buyPriority=['a','b'];
  const other={id:'b',name:'가상 ETF (연금저축)',tradeTicker:'222222',shares:0,target:5,section:'가상 분류'};
  r.doc.allocation.groups[0].items.push(other);r.doc.allocation.trades={'buy:a:s':{label:'가상 체결',items:[{id:'a',shares:1}]}};
  r.render();return {r,other};
}

test('tradeTicker 단독 대표 계좌 삭제는 계획·체결 키·합산 목표를 남은 같은 계좌로 이전한다',()=>{
  const {r,other}=tradeOnlyAccounts(),plan=r.item.buyPlan,before=JSON.stringify(r.doc);let message='';
  r.element('purchaseAccountDeleteToggle').onclick();
  assert.deepEqual(r.inputs('[data-purchase-account-delete]').map(x=>x.dataset.purchaseAccountDelete),['a','b']);
  r.ctx.confirm=text=>{message=text;return false;};r.inputs('[data-purchase-account-delete]')[0].onclick();
  assert.equal(JSON.stringify(r.doc),before);assert.match(message,/계획과 체결 기록은 같은 종목의 남은 계좌로/);assert.match(message,/목표 비중은 같은 그룹·소분류/);
  r.ctx.confirm=()=>true;r.inputs('[data-purchase-account-delete]')[0].onclick();
  assert.equal(other.buyPlan,plan);assert.equal(other.target,25);assert.equal(other.shares,0);assert.equal(r.doc.allocation.groups[0].items.length,1);
  assert.ok(r.doc.allocation.trades['buy:b:s']);assert.equal(r.doc.allocation.trades['buy:a:s'],undefined);assert.equal(r.doc.allocation.trades['buy:b:s'].items[0].id,'a');
  assert.deepEqual([...plan.buyPriority],['b']);assert.match(r.html(),/data-purchase-item="b"/);
});

test('tradeTicker 단독 비대표 계좌 삭제도 같은 그룹·소분류의 대표 계좌에 목표를 합산한다',()=>{
  const {r,other}=tradeOnlyAccounts(),plan=r.item.buyPlan,trades=JSON.stringify(r.doc.allocation.trades);let message='';
  r.element('purchaseAccountDeleteToggle').onclick();
  r.ctx.confirm=text=>{message=text;return true;};r.inputs('[data-purchase-account-delete]')[1].onclick();
  assert.match(message,/목표 비중은 같은 그룹·소분류/);assert.equal(r.item.target,25);assert.equal(other.target,undefined);assert.equal(r.item.buyPlan,plan);
  assert.equal(JSON.stringify(r.doc.allocation.trades),trades);assert.deepEqual(r.doc.allocation.groups[0].items.map(it=>it.id),['a']);
});

test('tradeTicker 단독 이전은 다른 실제 코드·기준 코드·소분류를 섞지 않고 목표의 그룹 범위를 유지한다',()=>{
  const {r,other}=tradeOnlyAccounts(),a=r.doc.allocation,removed=new Set([r.item]);
  const odd={id:'odd',tradeTicker:'999999',shares:0,target:3,section:r.item.section};a.groups[0].items.splice(1,0,odd);
  assert.equal(r.link.keepBuyPlans(a,removed,true).moved[0].to,other);
  assert.equal(r.link.keepTargets(a,removed,[],true)[0].to,other);
  other.section='다른 분류';assert.equal(r.link.keepTargets(a,removed,[],true).length,0);
  a.groups[0].items=a.groups[0].items.filter(it=>it!==other);a.groups.push({id:'g2',name:'다른 그룹',items:[other]});other.section=r.item.section;
  assert.equal(r.link.keepBuyPlans(a,removed,true).moved[0].to,other);assert.equal(r.link.keepTargets(a,removed,[],true).length,0,'그룹 밖 목표는 합산하지 않음');
  other.ticker='222222';assert.equal(r.link.keepBuyPlans(a,removed,true).moved.length,0,'기준 코드가 다른 쌍은 계획을 옮기지 않음');
  delete other.ticker;other.tradeTicker='999999';assert.equal(r.link.keepBuyPlans(a,removed,true).moved.length,0);
});

test('동명 계좌 추가는 기준·실제 코드 쌍으로 중복을 판단해 다른 실제 매수 종목을 허용한다',()=>{
  for(const ticker of [undefined,'111111']){
    const r=setup({manual:true});delete r.item.ticker;Object.assign(r.item,{name:'가상 ETF (ISA)',tradeTicker:'222222',...(ticker?{ticker}:{})});
    r.doc.allocation.groups[0].items.push({id:'odd',name:'가상 ETF (연금저축)',tradeTicker:'999999',shares:0,...(ticker?{ticker}:{})});r.render();
    r.element('purchaseAccountAdd').onclick();const f=r.element('purchaseAccountForm');f.accountName.value='연금저축';f.onsubmit({preventDefault(){}});
    assert.equal(r.doc.allocation.groups[0].items.length,3);assert.equal(r.doc.allocation.groups[0].items[2].tradeTicker,'222222');
    r.element('purchaseAccountAdd').onclick();f.accountName.value='연금저축';const before=JSON.stringify(r.doc);f.onsubmit({preventDefault(){}});
    assert.equal(JSON.stringify(r.doc),before);assert.match(r.alerts.at(-1),/이미 있습니다/);
  }
});

test('공백 계좌명은 안내 후 이름 칸에 포커스를 두고 저장하지 않으며 올바른 이름으로 다시 제출할 수 있다',()=>{
  const r=setup();r.element('purchaseAccountAdd').onclick();const f=r.element('purchaseAccountForm');let focused=0;f.accountName.focus=()=>focused++;
  f.accountName.value='   ';const before=JSON.stringify(r.doc);let writes=0;r.store.saveSection=()=>writes++;f.onsubmit({preventDefault(){}});
  assert.equal(JSON.stringify(r.doc),before);assert.equal(writes,0);assert.equal(r.element('purchaseAccountDialog').open,true);assert.match(r.alerts.at(-1),/계좌 이름/);assert.equal(focused,1);
  f.accountName.value='연금저축';f.onsubmit({preventDefault(){}});assert.equal(r.doc.allocation.groups[0].items.length,2);assert.equal(writes,1);
});

function accountPointerEvents(r){
  const events=new Map(),timers=[],add=r.ctx.document.addEventListener;
  r.ctx.document.addEventListener=(type,fn)=>{add(type,fn);const list=events.get(type)||[];list.push(fn);events.set(type,list);};
  r.ctx.addEventListener=(type,fn)=>{if(type==='blur')events.set(type,[...events.get(type)||[],fn]);}; // 창의 포커스 상실
  r.ctx.setTimeout=fn=>{timers.push(fn);return timers.length;};r.initialize();
  return {fire:type=>(events.get(type)||[]).forEach(fn=>fn()),flush:()=>{while(timers.length)timers.shift()();}};
}

test('목표 비중 터치의 초점 이동을 막고 pointerup 타이머 뒤 click에서도 직접 blur 저장 후 추가 창을 연다',()=>{
  const r=setup(),events=accountPointerEvents(r),button=r.element('purchaseAccountAdd'),input=r.input('[data-purchase-target]'),before=r.html();let prevented=0,writes=0;
  input.value='25';r.ctx.document.activeElement=input;input.blur=()=>{r.ctx.document.activeElement=null;input.onchange();};r.store.saveSection=()=>writes++;
  button.onpointerdown({button:0,preventDefault(){prevented++;}});assert.equal(prevented,1);assert.equal(r.item.target,undefined);
  events.fire('pointerup');events.flush();assert.equal(r.html(),before);assert.equal(r.element('purchaseAccountAdd'),button);
  button.onclick();assert.equal(r.item.target,25);assert.equal(writes,1);assert.equal(r.element('purchaseAccountDialog').open,true);
});

test('목표 비중 입력 직후 추가 버튼의 한 번 탭은 비중 저장과 계좌 창 열기를 모두 수행한다',()=>{
  const r=setup(),events=accountPointerEvents(r),button=r.element('purchaseAccountAdd'),before=r.html();let writes=0;
  r.store.saveSection=()=>{writes++;r.storage.set('etf-planner-assets-v1',JSON.stringify(r.doc));};
  assert.equal(typeof button.onpointerdown,'function');button.onpointerdown({button:0});r.change('[data-purchase-target]',25);
  assert.equal(JSON.parse(r.storage.get('etf-planner-assets-v1')).allocation.groups[0].items[0].target,25);assert.equal(r.html(),before,'blur 저장 동안 눌린 버튼 DOM을 유지');assert.equal(r.element('purchaseAccountAdd'),button);
  events.fire('pointerup');assert.equal(r.element('purchaseAccountAdd'),button,'pointerup에서도 click 대상은 유지');button.onclick();events.flush();assert.equal(r.element('purchaseAccountDialog').open,true);assert.equal(writes,1);assert.match(r.html(),/data-purchase-target="a" value="25"/);
  r.element('purchaseAccountCancel').onclick();r.change('[data-purchase-target]',26);assert.match(r.html(),/data-purchase-target="a" value="26"/,'클릭 후 잠금 해제');
});

for(const accept of [false,true])test(`목표 비중 입력 직후 삭제 버튼의 한 번 탭은 비중 저장과 확인창 ${accept?'승인':'취소'} 동작을 모두 수행한다`,()=>{
  const {r,other}=tradeOnlyAccounts();delete r.item.target;r.render();
  r.element('purchaseAccountDeleteToggle').onclick();
  const events=accountPointerEvents(r),button=r.inputs('[data-purchase-account-delete]')[1],before=r.html();let confirmations=0,writes=0;
  r.store.saveSection=()=>{writes++;r.storage.set('etf-planner-assets-v1',JSON.stringify(r.doc));};r.ctx.confirm=()=>{confirmations++;assert.equal(other.target,8);return accept;};
  assert.equal(typeof button.onpointerdown,'function');button.onpointerdown({button:0});const input=r.input('[data-purchase-target]');input.value='8';input.onchange();
  assert.equal(JSON.parse(r.storage.get('etf-planner-assets-v1')).allocation.groups[0].items[1].target,8);assert.equal(r.html(),before);
  events.fire('pointerup');assert.equal(r.inputs('[data-purchase-account-delete]')[1],button,'확인창을 열 click 전까지 버튼 유지');button.onclick();events.flush();assert.equal(confirmations,1);assert.equal(writes,accept?2:1);
  assert.equal(r.doc.allocation.groups[0].items.length,accept?1:2);assert.equal(r.item.target,accept?8:undefined);assert.ok(r.item.buyPlan);
  if(!accept)assert.match(r.html(),/data-purchase-target="a" value="8"/,'취소해도 blur로 저장한 값은 다시 표시');
  r.change('[data-purchase-target]',30);assert.match(r.html(),/data-purchase-target="a" value="30"/,'확인창이 닫히면 평소처럼 다시 그림');
});

for(const event of ['pointerup','pointercancel','blur'])test(`계좌 버튼의 ${event} 뒤 클릭이 없어도 미룬 비중 표시를 복구하고 다음 입력을 그린다`,()=>{
  const r=setup(),events=accountPointerEvents(r),button=r.element('purchaseAccountAdd'),before=r.html();
  assert.equal(typeof button.onpointerdown,'function');button.onpointerdown({button:0});r.change('[data-purchase-target]',25);assert.equal(r.html(),before);
  events.fire(event);events.flush();assert.match(r.html(),/data-purchase-target="a" value="25"/);assert.ok(!r.element('purchaseAccountDialog').open);
  r.change('[data-purchase-target]',26);assert.match(r.html(),/data-purchase-target="a" value="26"/);
});

test('분할매수 인라인 목표 비중과 계좌 버튼은 44px 터치 영역과 인라인 입력 규칙을 확보한다',()=>{
  const parseTopRules=source=>{
    const clean=source.replace(/\/\*[\s\S]*?\*\//g,''),rules=new Map();
    let depth=0,start=0,sel='',quote='';
    for(let i=0;i<clean.length;i++){
      const ch=clean[i];
      if(quote){if(ch==='\\')i++;else if(ch===quote)quote='';continue;}
      if(ch==='"'||ch==="'"){quote=ch;continue;}
      if(ch==='{'){if(depth===0){sel=clean.slice(start,i).trim();start=i+1;}depth++;}
      else if(ch==='}'){
        depth--;
        if(depth===0){
          if(sel&&!sel.startsWith('@')){
            const decls=Object.fromEntries(clean.slice(start,i).split(';').map(p=>p.trim()).filter(Boolean).map(part=>{const k=part.indexOf(':');assert.ok(k>0,part);return [part.slice(0,k).trim(),part.slice(k+1).trim()];}));
            rules.set(sel,{...(rules.get(sel)||{}),...decls});
          }
          start=i+1;
        }
      }
    }
    assert.equal(depth,0,'CSS 중괄호 쌍 일치');
    return rules;
  };
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8'),rules=parseTopRules(css),rule=selector=>{const r=rules.get(selector);assert.ok(r,selector);return r;};
  const appRules=parseTopRules(fs.readFileSync(path.join(__dirname,'../css/app.css'),'utf8')),btnRule=appRules.get('.btn');
  assert.ok(btnRule&&btnRule.border,'css/app.css 최상위 .btn 규칙의 border 필요');
  const borderMatch=btnRule.border.match(/^(\d+(?:\.\d+)?)px(?=\s|$)/);assert.ok(borderMatch,`css/app.css .btn border px 굵기 필요: ${btnRule.border}`);
  const borderWidth=Number(borderMatch[1]);
  const px=v=>{const m=String(v||'').match(/^(-?\d+(?:\.\d+)?)px$/);assert.ok(m,`px 값 필요: ${v}`);return Number(m[1]);};
  const checkTouchHeight=(btn,before,label)=>{
    const minH=px(btn['min-height']),parts=String(before.inset||'').trim().split(/\s+/);
    assert.ok(parts.length>=1&&parts.length<=4,`${label} inset`);
    const topRaw=parts[0],bottomRaw=parts.length>=3?parts[2]:parts[0];assert.equal(topRaw,bottomRaw,`${label} 상하 inset 대칭`);
    const insetV=topRaw==='0'?0:px(topRaw);assert.ok(insetV<=0,`${label} inset 확장`);
    const touchH=minH-2*borderWidth+2*Math.abs(insetV);
    assert.ok(touchH>=44,`${label}: ${minH} - 2*${borderWidth} + 2*${Math.abs(insetV)} = ${touchH}px < 44px`);
  };
  for(const legacy of ['.purchase-account-edit','.purchase-target-toggle','.purchase-target-fields'])assert.equal(css.includes(legacy),false,`옛 목표 편집 규칙(${legacy})은 남기지 않음`);
  const inline=rule('.purchase-target-inline'),inlineBefore=rule('.purchase-target-inline::before');
  assert.equal(inline.position,'relative');assert.equal(inline.display,'inline-flex');
  assert.equal(inlineBefore.inset,'-13px -4px','글자 줄 ~19.5px + 위아래 inset 13px×2 = 터치 영역 44px 이상');
  assert.match(rule('.purchase-target-inline .target-display')['border-bottom']||'',/dashed/);
  assert.equal(rule('.purchase-target-inline .target-display')['pointer-events'],'none');
  assert.equal(rule('.purchase-target-inline .target-editor').position,'absolute');assert.equal(rule('.purchase-target-inline .target-editor').opacity,'0');
  assert.equal(rule('.purchase-target-inline:focus-within .target-display').display,'none');
  assert.equal(rule('.purchase-target-inline:focus-within .target-editor').position,'static');assert.equal(rule('.purchase-target-inline:focus-within .target-editor').opacity,'1');
  assert.equal(rule('.purchase-target-inline:focus-within .target-editor::before').content,'"목표"');
  assert.equal(rule('.purchase-target-inline:focus-within .target-editor::after').content,'"%"');
  assert.equal(rule('.purchase-target-inline:focus-within::before').display,'none');
  const sizeBox=rule('.purchase-target-size'),sizeAfter=rule('.purchase-target-size::after'),sizeInput=rule('.purchase-target-size>input');
  assert.equal(sizeBox.display,'inline-grid');assert.equal(sizeBox['min-width'],'4.2ch');
  assert.equal(sizeAfter.content,'attr(data-value)');assert.equal(parseFloat(sizeAfter['font-size']),13.5);
  assert.equal(parseFloat(sizeInput['font-size']),13.5);assert.equal(sizeInput.width,'0');assert.equal(sizeInput['min-width'],'100%');
  assert.match(css,/\.purchase-target-size>input::-webkit-inner-spin-button/);
  assert.equal(rule('.purchase-target-hint').display,'none');
  assert.equal(rule('.alloc-link:has(.purchase-target-inline:focus-within)+.purchase-target-hint').display,'block');
  assert.equal(rule('.bp-meta:has(.purchase-target-inline:focus-within)+.purchase-target-hint').display,'block','돌파·직접 입력 요약 카드: 목표 입력이 .bp-meta 안에 있고 안내는 그 다음 형제');
  assert.match(css,/\.purchase-target-inline:hover \.target-display\{border-bottom-color:var\(--accent\)\}/);
  const add=rule('#purchaseAccountAdd'),addBefore=rule('#purchaseAccountAdd::before');assert.equal(add.width,'max-content');assert.equal(parseFloat(add['min-height']),32);
  assert.equal(addBefore.inset,'-7px 0','외형 32px − 위아래 테두리 2px + inset 7px×2 = 터치 영역 44px');checkTouchHeight(add,addBefore,'#purchaseAccountAdd');
  const toggle=rule('#purchaseAccountDeleteToggle'),toggleBefore=rule('#purchaseAccountDeleteToggle::before');assert.equal(toggle.width,'max-content');assert.ok(parseFloat(toggle['min-width'])>=44);assert.equal(parseFloat(toggle['min-height']),32);
  assert.equal(toggleBefore.inset,'-7px 0','외형 32px − 위아래 테두리 2px + inset 7px×2 = 터치 영역 44px');checkTouchHeight(toggle,toggleBefore,'#purchaseAccountDeleteToggle');
  const del=rule('.purchase-account-delete'),delBefore=rule('.purchase-account-delete::before');assert.ok(parseFloat(del['min-width'])>=44);assert.equal(parseFloat(del['min-height']),28);
  assert.equal(delBefore.inset,'-9px 0','외형 28px − 위아래 테두리 2px + inset 9px×2 = 터치 영역 44px');checkTouchHeight(del,delBefore,'.purchase-account-delete');
});

// 기본 초점 이동이 차단됐으면 실제 터치처럼 pointerup의 타이머가 먼저 끝나도 change는 click 안의 blur까지 일어나지 않는다.
function tapFocusedPurchaseEdit(r,button,selector,value,events=accountPointerEvents(r)){
  const input=r.input(selector),before=r.html();assert.ok(input,selector);r.type(input,String(value));r.ctx.document.activeElement=input;
  input.blur=()=>{r.ctx.document.activeElement=null;input.onchange();};let prevented=0;
  button.onpointerdown({button:0,preventDefault(){prevented++;}});assert.equal(prevented,1,'편집 입력의 기본 초점 이동 차단');
  events.fire('pointerup');events.flush();assert.equal(r.html(),before,'합성 click 전에는 편집값을 저장·렌더하지 않음');assert.equal(r.element('buysView').contains(button),true,'click 대상 버튼 유지');
  button.onclick();events.flush();return events;
}
function partialPointerFixture(kind='shares'){
  const r=setup({manual:kind==='shares'}),other={id:'b',name:'가상 두 번째 계좌',ticker:r.item.ticker,shares:0};r.doc.allocation.groups[0].items.push(other);r.render();
  const shares=kind==='shares'?'[data-purchase-shares]':'[data-purchase-buy-shares]';r.change(shares,1);
  return {r,other,selector:kind==='exec'?'[data-purchase-exec]':shares,record:()=>kind==='shares'?r.item.buyPlan.stages[0]:r.item.buyPlan.buys.end};
}
for(const field of ['target','shares'])for(const direction of [-1,1])test(`편집 입력 ${field} 뒤 ${direction<0?'↑':'↓'} 터치는 저장과 우선순위 이동을 한 번에 수행한다`,()=>{
  const {r,record}=partialPointerFixture('shares'),selector=field==='target'?'[data-purchase-target]':'[data-purchase-shares]',value=field==='target'?33:2;
  const button=r.inputs('[data-purchase-priority]').find(x=>x.dataset.purchasePriority===(direction<0?'b':'a')&&Number(x.dataset.purchaseDirection)===direction);
  tapFocusedPurchaseEdit(r,button,selector,value);
  assert.deepEqual([...r.item.buyPlan.buyPriority],['b','a']);assert.ok(r.html().indexOf('data-purchase-holding="b"')<r.html().indexOf('data-purchase-holding="a"'));
  if(field==='target')assert.equal(r.item.target,33);else{assert.equal(record().shares,2);assert.equal(r.item.shares,12);assert.equal(record().tradeTargetId,'a','순위 변경 전의 체결 대상에 저장');}
});
for(const kind of ['shares','buy-shares','exec'])for(const action of ['add','delete','toggle'])test(`편집 입력 ${kind} 뒤 계좌 ${action} 터치는 입력을 저장하고 동작을 한 번 실행한다`,()=>{
  const {r,selector,record}=partialPointerFixture(kind);let confirmations=0;r.ctx.confirm=()=>{confirmations++;return false;};
  if(action==='delete')r.element('purchaseAccountDeleteToggle').onclick();
  const button=action==='add'?r.element('purchaseAccountAdd'):action==='delete'?r.inputs('[data-purchase-account-delete]')[1]:r.element('purchaseAccountDeleteToggle');
  tapFocusedPurchaseEdit(r,button,selector,kind==='exec'?9999:2);
  assert.equal(kind==='exec'?record().execPrice:record().shares,kind==='exec'?9999:2);
  assert.equal(!!r.element('purchaseAccountDialog').open,action==='add');assert.equal(confirmations,action==='delete'?1:0);
  if(action==='toggle'){assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'true');assert.equal(r.inputs('[data-purchase-account-delete]').length,2);}
});
for(const action of ['add','delete','toggle','priority'])test(`목표 검증 실패 뒤 ${action} 동작은 진행하지 않고 정상 재입력 뒤에는 실행한다`,()=>{
  for(const value of ['200','-1','잘못된 값']){
    const {r}=partialPointerFixture('shares');if(action==='delete')r.element('purchaseAccountDeleteToggle').onclick();
    const button=()=>action==='add'?r.element('purchaseAccountAdd'):action==='delete'?r.inputs('[data-purchase-account-delete]')[1]:action==='toggle'?r.element('purchaseAccountDeleteToggle'):r.inputs('[data-purchase-priority]').find(x=>x.dataset.purchasePriority==='b'&&x.dataset.purchaseDirection==='-1');
    const before=JSON.stringify(r.doc);let confirmations=0;r.ctx.confirm=()=>{confirmations++;return false;};
    const events=tapFocusedPurchaseEdit(r,button(),'[data-purchase-target]',value);
    assert.match(r.alerts.at(-1),/목표 비중은 0~100/);assert.equal(JSON.stringify(r.doc),before,'잘못된 값을 저장하거나 순위를 바꾸지 않음');assert.ok(!r.element('purchaseAccountDialog').open);assert.equal(confirmations,0);
    if(action==='toggle')assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'false');
    tapFocusedPurchaseEdit(r,button(),'[data-purchase-target]',33,events);assert.equal(r.item.target,33);
    if(action==='priority')assert.deepEqual([...r.item.buyPlan.buyPriority],['b','a']);
    else if(action==='add')assert.equal(r.element('purchaseAccountDialog').open,true);
    else if(action==='toggle')assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'true');
    else assert.equal(confirmations,1);
  }
});
for(const kind of ['shares','buy-shares','exec'])test(`편집 입력 ${kind} 검증 실패도 후속 버튼 동작을 차단한다`,()=>{
  for(const action of ['add','delete','toggle','priority'])for(const value of kind==='exec'?[0,-1,'문자','1e3']:[999,1.5,-1,'문자']){
    const {r,selector}=partialPointerFixture(kind);if(action==='delete')r.element('purchaseAccountDeleteToggle').onclick();
    const button=action==='add'?r.element('purchaseAccountAdd'):action==='delete'?r.inputs('[data-purchase-account-delete]')[1]:action==='toggle'?r.element('purchaseAccountDeleteToggle'):r.inputs('[data-purchase-priority]').find(x=>x.dataset.purchasePriority==='b'&&x.dataset.purchaseDirection==='-1');
    const before=JSON.stringify(r.doc);let confirmations=0;r.ctx.confirm=()=>{confirmations++;return false;};
    tapFocusedPurchaseEdit(r,button,selector,value);
    assert.equal(JSON.stringify(r.doc),before);assert.ok(!r.element('purchaseAccountDialog').open);assert.equal(confirmations,0);
    if(action==='toggle')assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'false');
  }
});
for(const action of ['add','delete','toggle','priority'])test(`계좌 선택 창이 열린 수량 입력 뒤 ${action} 동작은 겹쳐 실행하지 않는다`,()=>{
  const r=setup({manual:true});r.doc.allocation.groups[0].items.push({id:'b',name:'가상 두 번째 계좌',ticker:r.item.ticker,shares:0});r.render();
  if(action==='delete')r.element('purchaseAccountDeleteToggle').onclick();
  // 기존 계좌 선택 테스트와 같이 고정 대상만 풀어 실제 check → openDialog를 실행한다. 선택 전에는 체결 commit이 일어나지 않는다.
  const check=r.link.check;r.link.check=o=>check({...o,targetId:null});r.link.initialize();let confirmations=0;r.ctx.confirm=()=>{confirmations++;return false;};
  const button=action==='add'?r.element('purchaseAccountAdd'):action==='delete'?r.inputs('[data-purchase-account-delete]')[1]:action==='toggle'?r.element('purchaseAccountDeleteToggle'):r.inputs('[data-purchase-priority]').find(x=>x.dataset.purchasePriority==='b'&&x.dataset.purchaseDirection==='-1'),before=JSON.stringify(r.doc);
  tapFocusedPurchaseEdit(r,button,'[data-purchase-shares]',2);
  assert.equal(r.element('linkDialog').open,true);assert.ok(!r.element('purchaseAccountDialog').open);assert.equal(confirmations,0);assert.equal(JSON.stringify(r.doc),before);
  if(action==='toggle')assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'false');
});
test('disabled 계좌 버튼·화살표는 편집 입력의 초점이나 후속 동작을 가로채지 않는다',()=>{
  const {r}=partialPointerFixture('shares'),input=r.input('[data-purchase-target]');input.value='33';r.ctx.document.activeElement=input;let blurs=0,prevented=0;input.blur=()=>blurs++;
  for(const button of [r.element('purchaseAccountAdd'),r.element('purchaseAccountDeleteToggle'),r.inputs('[data-purchase-priority]')[0]]){
    button.disabled=true;button.onpointerdown({button:0,preventDefault(){prevented++;}});button.onclick();
  }
  assert.equal(blurs,0);assert.equal(prevented,0);assert.equal(r.item.target,undefined);assert.ok(!r.element('purchaseAccountDialog').open);
  assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'false');
});

test('분할매수 본문 밖 입력은 같은 data 속성이 있어도 계좌 버튼이 blur 저장하지 않는다',()=>{
  const r=setup(),input=r.ctx.document.createElement('input');input.dataset.purchaseTarget='a';input.value='33';r.ctx.document.body.append(input);r.ctx.document.activeElement=input;let blurs=0,prevented=0;input.blur=()=>blurs++;
  const button=r.element('purchaseAccountAdd');button.onpointerdown({button:0,preventDefault(){prevented++;}});button.onclick();
  assert.equal(blurs,0);assert.equal(prevented,0);assert.equal(r.item.target,undefined);assert.equal(r.element('purchaseAccountDialog').open,true);
});


test('요약 카드의 비중 트랙과 배지는 같은 전체 계좌 비중을 읽고 목표 차이를 표시한다',()=>{
  const r=setup();
  r.doc.allocation.total=1000;
  r.item.target=20;
  const other={id:'b',name:'가상 연결 계좌',ticker:r.item.ticker,shares:0,amount:0};
  r.doc.allocation.groups[0].items.push(other);
  for(const [shares,target,tone,progress,badge,gap] of [
    [110,20,'',60,'12.0% / 20%','목표까지 <b>80만원</b>'],
    [170,20,' weight-near',90,'18.0% / 20%','목표까지 <b>20만원</b>'],
    [179,21,' weight-near',90,'18.9% / 21%','목표까지 <b>21만원</b>'],
    [190,20,' weight-near',100,'20.0% / 20%','목표 도달'],
    [205,20,' weight-over',100,'21.5% / 20%','목표 +1.5% 초과'],
    [0,0,' weight-over',100,'1.0% / 0%','목표 +1.0% 초과'],
  ]){
    other.shares=shares;r.item.target=target;r.render();
    const html=r.html();
    assert.ok(html.includes(`class="card bp-sum${tone}"`));
    const fill=html.match(/class="bp-weight-track has-target" style="--bp-weight-progress:([\d.]+)%"/);
    assert.ok(fill&&Math.abs(Number(fill[1])-progress)<1e-9);
    assert.ok(html.includes(`<span class="bp-weight">${badge}</span>`));
    assert.ok(html.includes(`<span class="bp-gap">${gap}</span>`));
  }
  delete r.item.target;r.render();
  assert.match(r.html(),/class="bp-weight-track" style="--bp-weight-progress:0%"/);
  assert.match(r.html(),/<span class="bp-weight">1\.0% \/ —<\/span>/);
  assert.doesNotMatch(r.html(),/<span class="bp-gap">/);
  assert.equal(r.inputs('[data-purchase-target]').length,1);
});

test('요약 카드 비중이 목표와 같은 금액이면 비중 환산 오차와 무관하게 민트·100%·목표 도달로 표시한다',()=>{
  const r=setup({manual:true});
  r.doc.allocation.total=1000;
  for(const target of [7,14,28,29,55,56,57,58]){
    r.item.target=target;
    r.item.shares=target*10; // 1주가 1만원인 시세
    r.render();
    const html=summaryCard(r);
    assert.match(html,/class="card bp-sum weight-near"/,`목표 ${target}% 색`);
    assert.match(html,/--bp-weight-progress:100%"/,`목표 ${target}% 달성률`);
    assert.match(html,/<span class="bp-gap">목표 도달<\/span>/,`목표 ${target}% 문구`);
    assert.match(html,/<span class="bp-gap-desktop"> · 목표 도달<\/span>/);
  }
});

test('비중 요약은 PC·폰 공통 그리드에서 보이고 기존 회차·목표 줄은 숨긴다',()=>{
  const css='css/purchases.css';
  const display=selector=>cssRule(css,selector).display;
  for(const [selector,value] of [
    ['.bp-overview','grid'],['.bp-weight-track','block'],['.bp-weight','inline-block'],
    ['.bp-weight-scope','block'],['.bp-meta-line','flex'],['.bp-gap','block'],
    ['.bp-overview :is(.bp-count,.bp-bar,.bp-gap-desktop,.target-display)','none'],
    ['.bp-goal .purchase-target-inline:focus-within .bp-weight','none'],
  ])assert.equal(display(selector),value,selector);
  assert.equal(cssRule(css,'.bp-weight-track').height,'3px');
  assert.match(cssRule(css,'.bp-weight-track.has-target::before').background,/^radial-gradient/);
  assert.equal(cssRule(css,'.bp-weight-track::after').width,'var(--bp-weight-progress)');
  assert.equal(cssRule(css,':root[data-theme=dark] .bp-sum','@media screen')['--bp-weight-gap'],'#93c5fd');
  assert.equal(cssRule(css,'.bp-dd','@media(min-width:701px)').display,'none');
  assert.equal(cssRule(css,'.bp-goal .purchase-target-inline:hover .bp-weight',
    '@media(min-width:701px) and (hover:hover) and (pointer:fine)')['text-decoration'],'underlinedashed');
  const r=setup();
  assert.match(r.html(),/class="purchase-fold-label">매수 완료/);
});

test('매수대기 제목의 공통 비중·목표 입력은 요약 카드 전용 숨김의 영향을 받지 않는다',()=>{
  const r=setup({wait:'25선',ma:{'25선':9800}});
  r.doc.allocation.total=1000;r.item.target=20;r.render();
  const html=r.html();
  assert.match(html,/class="alloc-link"[^>]*><span>현재 1% \/ <label class="purchase-target-inline"/);
  assert.match(html,/class="target-display">목표 20%<\/span>/);
  assert.doesNotMatch(html,/class="bp-(overview|weight|weight-track)\b/);
  assert.equal(r.inputs('[data-purchase-target]').length,1);
});

test('요약 카드 목표 범위는 소분류·기존 계획만 표시하고 종목 목표와 목표 미입력에는 표시하지 않는다',()=>{
  for(const manual of [true,false]){
    const r=setup({manual});
    r.doc.allocation.total=1000;
    const group=r.doc.allocation.groups[0];
    r.item.section='가상 소분류';
    group.sections=[{name:r.item.section,target:5}];
    if(!manual)r.item.buyPlan.lines.target=5;

    r.item.target=5;
    r.render();
    assert.doesNotMatch(summaryCard(r),/class="bp-weight-scope"/);
    assert.match(summaryCard(r),/<span class="target-display">목표 5%<\/span>/);

    delete r.item.target;
    r.render();
    assert.match(summaryCard(r),/<small class="bp-weight-scope">소분류 목표<\/small>/);
    assert.match(summaryCard(r),/<span class="target-display">목표 5% \(소분류\)<\/span>/);

    delete group.sections;
    if(!manual){
      r.render();
      assert.match(summaryCard(r),/<small class="bp-weight-scope">계획 목표<\/small>/);
      assert.match(summaryCard(r),/<span class="target-display">목표 5% \(계획 목표\)<\/span>/);
      delete r.item.buyPlan.lines.target;
    }
    r.render();
    assert.doesNotMatch(summaryCard(r),/class="bp-weight-scope"/);
    assert.match(summaryCard(r),/<span class="bp-weight">1\.0% \/ —<\/span>/);
  }
});

test('요약 카드 비중의 실제 소액 미달은 0만원 없이, 소액 초과는 초과로 표시한다',()=>{
  const r=setup({manual:true});
  r.doc.allocation.total=1000;
  r.item.target=20;
  delete r.item.shares;
  for(const [amount,tone,gap] of [
    [199.96,'weight-near','목표까지 <b>0.1만원 미만</b>'],
    [199.6,'weight-near','목표까지 <b>0.4만원</b>'],
    [200.04,'weight-over','목표 0.1% 미만 초과'],
  ]){
    r.item.amount=amount;
    r.render();
    const html=summaryCard(r);
    assert.ok(html.includes(`class="card bp-sum ${tone}"`),`보유액 ${amount}만원 색`);
    assert.ok(html.includes(`<span class="bp-gap">${gap}</span>`),`보유액 ${amount}만원 문구`);
    assert.match(html,/<span class="bp-gap-desktop"> · 목표 도달<\/span>/);
  }
});

test('제목의 목표 인라인 입력은 추가 버튼·중복 문구 없이 그 자리에서 열리고 입력·Enter·Escape를 처리한다',()=>{
  const r=setup();r.item.target=18.75;r.render();const before=JSON.stringify(r.doc);let writes=0;r.store.saveSection=()=>writes++;
  const src=fs.readFileSync(path.join(__dirname,'../js/purchases.js'),'utf8');
  for(const legacy of ['purchaseTargetToggle','purchaseTargetFields','purchaseTargetDone','purchaseTargetEditingId'])assert.equal(src.includes(legacy),false,legacy);
  assert.match(r.html(),/<p class="alloc-link bp-goal"[^>]*><span><label class="purchase-target-inline" title="목표 비중 수정"><span class="bp-weight">10\.0% \/ 18\.8%<\/span><span class="target-display">목표 18\.8%<\/span><span class="target-editor"><span class="purchase-target-size" data-value="18\.75"><input type="number" min="0" max="100" step="any" inputmode="decimal" enterkeyhint="done" data-purchase-target="a" value="18\.75" placeholder="0~100" aria-label="테스트 종목 목표 비중 \(%\)" aria-describedby="purchaseTargetHint">/);
  assert.match(r.html(),/<small class="purchase-target-hint" id="purchaseTargetHint">0~100% · 비우면 종목 목표 비움 · 바깥 탭·Enter 저장<\/small>/);
  assert.match(visibleText(r.html()),/목표 18\.8% · (?:목표까지|목표 도달|목표 초과)/);
  assert.doesNotMatch(visibleText(r.html()),/목표 18\.8%목표|%%/);
  assert.doesNotMatch(r.html().split('id="purchaseLinkedHoldings"')[1],/data-purchase-target=/,'연결 계좌 줄에는 비중 입력을 중복 표시하지 않는다');

  const x=r.input('[data-purchase-target]');
  x.parentNode={dataset:{value:'18.75'}};
  r.type(x,'5');assert.equal(x.parentNode.dataset.value,'5','oninput이 너비 맞춤 data-value를 갱신');
  r.type(x,'');assert.equal(x.parentNode.dataset.value,'0~100','빈 입력 시 placeholder 폭 유지');

  let blurred=0,prevented=0;
  x.blur=()=>{blurred++;x.onchange();};
  x.value='33';x.parentNode.dataset.value='33';
  x.onkeydown({key:'Escape',preventDefault(){prevented++;}});
  assert.equal(prevented,1);assert.equal(blurred,1);assert.equal(x.value,'18.75');assert.equal(x.parentNode.dataset.value,'18.75');
  assert.equal(JSON.stringify(r.doc),before,'Escape 뒤 onchange가 이어져도 저장하지 않음');assert.equal(writes,0);

  x.onkeydown({key:'Enter',preventDefault(){prevented++;}});
  assert.equal(prevented,2);assert.equal(blurred,2);assert.equal(writes,0,'바꾸지 않은 Enter는 저장하지 않음');

  const x2=r.input('[data-purchase-target]');let savedBlurred=0;
  x2.value='25';x2.blur=()=>{savedBlurred++;x2.onchange();};
  x2.onkeydown({key:'Enter',preventDefault(){prevented++;}});
  assert.equal(savedBlurred,1);assert.equal(r.item.target,25);assert.equal(writes,1);
  assert.match(visibleText(r.html()),/목표 25%/);
  assert.match(r.html(),/<span class="purchase-target-size" data-value="25">/);
});

test('소분류·계획·미입력 상태마다 맥락 placeholder와 1줄 안내를 표시하고 상위 그룹 목표는 물려받지 않는다',()=>{
  const {r,other}=tradeOnlyAccounts();delete other.target;r.doc.allocation.groups[0].target=60;r.render();
  const trades=JSON.stringify(r.doc.allocation.trades),plan=JSON.stringify(r.item.buyPlan);let writes=0,confirms=0;
  r.store.saveSection=()=>writes++;r.ctx.confirm=()=>{confirms++;return false;};
  assert.equal(r.inputs('[data-purchase-target]').length,1);assert.equal(r.input('[data-purchase-target]').attrs.placeholder,'0~100');
  r.change('[data-purchase-target]',18.75);
  assert.equal(confirms,0,'한 계좌만 목표를 가진 경우 통합 확인 없이 저장');
  assert.match(visibleText(r.html()),/목표 18\.8%/);
  assert.equal(r.item.target,18.75);assert.equal(other.target,undefined);assert.equal(r.doc.allocation.groups[0].target,60);
  assert.equal(JSON.stringify(r.doc.allocation.trades),trades);assert.equal(JSON.stringify(r.item.buyPlan),plan);assert.equal(writes,1);
  r.change('[data-purchase-target]','18.750');assert.equal(writes,1,'같은 수치 재입력은 중복 저장하지 않음');
  r.change('[data-purchase-target]','');assert.equal(Object.hasOwn(r.item,'target'),false);assert.equal(Object.hasOwn(other,'target'),false);assert.equal(writes,2);
  assert.match(visibleText(r.html()),/목표 미입력/);assert.doesNotMatch(visibleText(r.html()),/목표 60%/);
  assert.equal(r.doc.allocation.groups[0].target,60,'저장된 그룹 목표는 바꾸지 않음');
  assert.equal(r.input('[data-purchase-target]').value,'');
  assert.equal(r.input('[data-purchase-target]').attrs.placeholder,'0~100');
  assert.match(r.html(),/class="purchase-target-size" data-value="0~100"/);
  assert.match(r.html(),/id="purchaseTargetHint">0~100% · 비우면 종목 목표 비움 · 바깥 탭·Enter 저장<\/small>/);
  r.change('[data-purchase-target]','');assert.equal(writes,2,'이미 빈 목표를 다시 비워도 중복 저장하지 않음');

  r.doc.allocation.groups[0].sections=[{name:'가상 분류',target:5}];
  r.render();
  assert.match(visibleText(r.html()),/목표 5% \(소분류\)/);
  assert.equal(r.input('[data-purchase-target]').attrs.placeholder,'소분류 5');
  assert.match(r.html(),/class="purchase-target-size" data-value="소분류 5"/);
  assert.match(r.html(),/id="purchaseTargetHint">0~100% · 비우면 표시된 소분류 목표 유지 · 바깥 탭·Enter 저장<\/small>/);
  r.doc.allocation.groups[0].items.push({id:'otherTicker',name:'다른 종목',ticker:'888888',shares:0});
  r.render();
  assert.match(visibleText(r.html()),/목표 5% \(소분류\)/);
  assert.equal(r.input('[data-purchase-target]').attrs.placeholder,'소분류 5');

  delete r.doc.allocation.groups[0].sections;
  r.doc.allocation.groups[0].items=r.doc.allocation.groups[0].items.filter(x=>x.id!=='otherTicker');
  r.item.buyPlan={lines:{names:['25선'],budget:8.9,target:30}};r.render();
  assert.match(visibleText(r.html()),/목표 30% \(계획 목표\)/);
  assert.equal(r.input('[data-purchase-target]').attrs.placeholder,'계획 30');
  assert.match(r.html(),/id="purchaseTargetHint">0~100% · 비우면 기존 계획 목표 유지 · 바깥 탭·Enter 저장<\/small>/);

  delete r.doc.allocation.groups[0].target;delete r.item.buyPlan.lines.target;r.render();
  assert.match(visibleText(r.html()),/목표 미입력/);
  assert.equal(r.input('[data-purchase-target]').attrs.placeholder,'0~100');
  assert.match(r.html(),/class="purchase-target-size" data-value="0~100"/);
});

test('기존 여러 계좌에 나뉜 목표는 합계로 열고 Escape는 확인창 없이 합계를 복원하며 확인 뒤에만 한 계좌로 통합·비운다',()=>{
  const {r,other}=tradeOnlyAccounts();r.doc.allocation.groups[0].target=60;r.item.target=0.1;other.target=0.2;r.render();
  const before=JSON.stringify(r.doc),trades=JSON.stringify(r.doc.allocation.trades),plan=JSON.stringify(r.item.buyPlan);let writes=0;const prompts=[];
  r.store.saveSection=()=>writes++;r.ctx.confirm=text=>{prompts.push(text);return false;};
  assert.equal(r.inputs('[data-purchase-target]').length,1);
  assert.match(r.html(),/id="purchaseTargetHint">0~100% · 계좌 2개 합계\(수정 시 통합 확인\) · 바깥 탭·Enter 저장<\/small>/);
  const input=r.input('[data-purchase-target]');assert.equal(input.value,'0.3','소수 오차 없이 합계 표시');
  input.parentNode={dataset:{value:'0.3'}};
  let blurred=0;input.blur=()=>{blurred++;input.onchange();};
  r.type(input,'99');assert.equal(input.parentNode.dataset.value,'99');
  input.onkeydown({key:'Escape',preventDefault(){}});
  assert.equal(blurred,1);assert.equal(input.value,'0.3');assert.equal(input.parentNode.dataset.value,'0.3');
  assert.equal(prompts.length,0,'Escape 뒤 blur onchange에서 다계좌 통합 확인창이 뜨지 않음');
  assert.equal(writes,0);assert.equal(JSON.stringify(r.doc),before);
  r.change('[data-purchase-target]',23.75);
  assert.equal(prompts.length,1);assert.match(prompts[0],/한 계좌\(23\.8%\)로 합치고 나머지 계좌의 목표 입력은 비울까요/);
  assert.equal(JSON.stringify(r.doc),before,'확인 취소 시 기존 계좌별 목표 보존');assert.equal(writes,0);assert.equal(r.input('[data-purchase-target]').value,'0.3');
  r.ctx.confirm=text=>{prompts.push(text);return true;};r.change('[data-purchase-target]',23.75);
  assert.equal(r.item.target,23.75);assert.equal(Object.hasOwn(other,'target'),false);assert.equal(r.doc.allocation.groups[0].target,60);
  assert.equal(JSON.stringify(r.doc.allocation.trades),trades);assert.equal(JSON.stringify(r.item.buyPlan),plan);assert.equal(writes,1);
  assert.match(visibleText(r.html()),/목표 23\.8%/);
  r.change('[data-purchase-target]',30);assert.equal(prompts.length,2,'통합 뒤 재수정에는 확인창을 다시 띄우지 않음');assert.equal(r.item.target,30);
});

test('다른 그룹에 나뉜 기존 목표 통합 확인에는 그룹·소분류 합계 이동을 알리고 전체 비우기도 확인 후 지운다',()=>{
  const {r,other}=tradeOnlyAccounts();
  r.doc.allocation.groups[0].items=r.doc.allocation.groups[0].items.filter(x=>x!==other);
  r.doc.allocation.groups.push({id:'g2',name:'다른 그룹',items:[other]});r.render();
  const before=JSON.stringify(r.doc),prompts=[];let writes=0;r.store.saveSection=()=>writes++;
  r.ctx.confirm=text=>{prompts.push(text);return false;};r.change('[data-purchase-target]',25);
  assert.match(prompts[0],/그룹·소분류 목표 합계도 이 계좌 쪽으로 모입니다/);assert.equal(JSON.stringify(r.doc),before);assert.equal(writes,0);
  r.change('[data-purchase-target]','');assert.match(prompts[1],/목표 비중을 모두 비울까요/);assert.equal(JSON.stringify(r.doc),before);
  r.ctx.confirm=text=>{prompts.push(text);return true;};r.change('[data-purchase-target]','');
  assert.equal(Object.hasOwn(r.item,'target'),false);assert.equal(Object.hasOwn(other,'target'),false);assert.equal(writes,1);assert.match(visibleText(r.html()),/목표 미입력/);
  assert.equal(r.input('[data-purchase-target]').attrs.placeholder,'0~100');
});

test('다른 계좌 한 곳만 가진 목표·비대표 다계좌 목표·0% 목표도 기존 보유 계좌 기준으로 수정하고 Escape로 복원한다',()=>{
  const {r,other}=tradeOnlyAccounts();delete r.item.target;other.target=0;r.render();let writes=0,confirms=0;
  r.store.saveSection=()=>writes++;r.ctx.confirm=()=>{confirms++;return false;};
  const x=r.input('[data-purchase-target]');assert.equal(x.value,'0');
  x.blur=()=>x.onchange();x.value='12';x.onkeydown({key:'Escape',preventDefault(){}});assert.equal(x.value,'0');assert.equal(other.target,0);assert.equal(writes,0);
  r.change('[data-purchase-target]',12.5);
  assert.equal(confirms,0);assert.equal(other.target,12.5);assert.equal(Object.hasOwn(r.item,'target'),false);assert.equal(writes,1);
  const third={id:'c',name:'가상 ETF (IRP)',tradeTicker:'222222',shares:0,target:2.5,section:'가상 분류'};
  r.doc.allocation.groups[0].items.push(third);r.render();
  assert.equal(r.input('[data-purchase-target]').value,'15');
  r.ctx.confirm=()=>true;r.change('[data-purchase-target]',18);
  assert.equal(other.target,18,'계획 계좌가 비어 있어도 목표가 있던 첫 계좌로 통합');assert.equal(Object.hasOwn(r.item,'target'),false);assert.equal(Object.hasOwn(third,'target'),false);assert.equal(writes,2);
  r.change('[data-purchase-target]','');assert.equal(Object.hasOwn(other,'target'),false);assert.equal(writes,3);
});

test('다른 계획·매수대기 전환에서도 해당 종목의 목표 인라인을 표시하고 범위 밖·형식 오류는 저장하지 않는다',()=>{
  const r=setup(),next={id:'next',name:'다른 계획',ticker:'222222',target:12,buyPlan:{wait:{line:'25선'}}};
  r.prices.stocks['222222']={kind:'국내',close:10000,asOf:'2026-01-02'};
  r.doc.allocation.groups[0].items.push(next);r.render();
  let writes=0;r.store.saveSection=()=>writes++;const before=JSON.stringify(r.doc);
  for(const bad of ['-0.1','100.1','abc']){
    const x=r.input('[data-purchase-target]');x.value=bad;if(bad==='abc')x.validity={valid:false};
    x.onchange();assert.match(r.alerts.at(-1),/목표 비중은 0~100/);assert.equal(writes,0);assert.equal(JSON.stringify(r.doc),before);
  }
  r.inputs('[data-purchase-select]').find(x=>x.dataset.purchaseSelect==='next').onclick();
  assert.equal(r.input('[data-purchase-target]').dataset.purchaseTarget,'next');
  assert.equal(r.input('[data-purchase-target]').value,'12');
  assert.match(visibleText(r.html()),/현재 [^/]+ \/ 목표 12%/);
  r.change('[data-purchase-target]',15);
  assert.equal(next.target,15);assert.equal(r.item.target,undefined);assert.equal(writes,1);
});

function trackToggleFocus(r){
  const get=r.ctx.document.getElementById,log=[];
  r.ctx.document.getElementById=id=>{
    const node=get(id);
    if(id==='purchaseAccountDeleteToggle'&&node&&!node._focusTracked){node._focusTracked=true;node.focus=opts=>log.push({node,opts});}
    return node;
  };
  return log;
}

test('연결된 계좌 목록은 기본 상태에서 행 삭제 버튼을 숨기고 바닥글 토글로만 삭제 모드를 전환한다',()=>{
  for(const wait of [null,'25선']){
    const r=setup(wait?{wait}:{});
    r.doc.allocation.groups[0].items.push({id:'b',name:'테스트 종목 (연금저축)',ticker:r.item.ticker,shares:0});
    r.render();
    const focusLog=trackToggleFocus(r);
    const beforeDoc=JSON.stringify(r.doc),beforeStorage=r.storage.get('etf-planner-assets-v1');
    let writes=0;r.store.saveSection=()=>writes++;

    // 기본(일반) 모드: 행 삭제 UI 없음, 우선순위 화살표 표시, 바닥글 토글은 off
    assert.equal(r.inputs('[data-purchase-priority]').length,4);
    assert.equal(r.inputs('[data-purchase-account-delete]').length,0);
    assert.doesNotMatch(r.html(),/purchase-account-delete["\s>]/);
    assert.match(r.html(),wait?/class="purchase-account-actions"/:/class="bp-acc-actions"/);
    assert.match(r.html(),/id="purchaseLinkedHoldings"[^>]*aria-label="매수 우선순위"/);
    assert.match(r.html(),wait?/화살표로 계획 종목의 우선순위를 바꿉니다\./:/aria-label="1순위 · 매수 반영 대상"/);
    const offBtn=r.element('purchaseAccountDeleteToggle');
    assert.equal(offBtn.getAttribute('aria-pressed'),'false');
    assert.equal(offBtn.getAttribute('aria-controls'),'purchaseLinkedHoldings');
    assert.equal(offBtn.getAttribute('aria-label'),'계좌 삭제');
    assert.doesNotMatch(offBtn.getAttribute('class'),/\bactive\b/);
    assert.match(r.html(),/<button[^>]*id="purchaseAccountDeleteToggle"[^>]*>(?:계좌 )?삭제<\/button>/);

    // 토글 ON: 삭제 모드 진입, 저장 없음, 포커스를 새 토글 버튼으로 복원
    offBtn.onclick();
    assert.equal(JSON.stringify(r.doc),beforeDoc);
    assert.equal(r.storage.get('etf-planner-assets-v1'),beforeStorage);
    assert.equal(writes,0);
    assert.equal(r.inputs('[data-purchase-priority]').length,0);
    assert.deepEqual(r.inputs('[data-purchase-account-delete]').map(x=>x.dataset.purchaseAccountDelete),['a','b']);
    assert.match(r.html(),/id="purchaseLinkedHoldings"[^>]*aria-label="연결 계좌 삭제"/);
    assert.match(r.html(),/삭제할 계좌를 누르세요\. 확인 후 자산 배분에서도 삭제됩니다\./);
    const onBtn=r.element('purchaseAccountDeleteToggle');
    assert.equal(onBtn.getAttribute('aria-pressed'),'true');
    assert.equal(onBtn.getAttribute('aria-label'),'계좌 삭제 완료');
    assert.match(onBtn.getAttribute('class'),/\bactive\b/);
    assert.match(r.html(),/<button[^>]*id="purchaseAccountDeleteToggle"[^>]*>완료<\/button>/);
    assert.equal(focusLog.length,1);
    assert.equal(focusLog[0].node,onBtn);
    assert.deepEqual({...focusLog[0].opts},{preventScroll:true});

    // 토글 OFF: 일반 모드 복귀, 저장 없음, 포커스 유지
    onBtn.onclick();
    assert.equal(JSON.stringify(r.doc),beforeDoc);
    assert.equal(writes,0);
    assert.equal(r.inputs('[data-purchase-priority]').length,4);
    assert.equal(r.inputs('[data-purchase-account-delete]').length,0);
    assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'false');
    assert.match(r.html(),/<button[^>]*id="purchaseAccountDeleteToggle"[^>]*>(?:계좌 )?삭제<\/button>/);
    assert.equal(focusLog.length,2);
    assert.equal(focusLog[1].node,r.element('purchaseAccountDeleteToggle'));
    assert.deepEqual({...focusLog[1].opts},{preventScroll:true});
  }
});

test('계좌 삭제 모드는 비대표 계좌 삭제·추가 취소에서 유지되고 계좌 추가 완료·다른 계획 전환·대표 삭제 시 해제된다',()=>{
  const r=setup();
  r.doc.allocation.groups[0].items.push(
    {id:'b',name:'테스트 종목 (연금저축)',ticker:r.item.ticker,shares:0},
    {id:'c',name:'테스트 종목 (퇴직연금)',ticker:r.item.ticker,shares:0},
    {id:'otherPlan',name:'다른 종목',ticker:'222222',shares:3,buyPlan:{wait:{line:'25선'}}}
  );
  r.prices.stocks['222222']={kind:'국내',close:10000,asOf:'2026-01-02'};
  r.render();
  const focusLog=trackToggleFocus(r);
  r.ctx.confirm=()=>true;

  // 1) 삭제 모드 진입 후 비대표('b') 삭제 → 삭제 모드 유지 및 새 완료 버튼 포커스
  r.element('purchaseAccountDeleteToggle').onclick();
  assert.equal(focusLog.length,1);
  r.inputs('[data-purchase-account-delete]')[1].onclick();
  assert.deepEqual(r.inputs('[data-purchase-account-delete]').map(x=>x.dataset.purchaseAccountDelete),['a','c']);
  assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'true');
  assert.equal(focusLog.length,2);
  assert.equal(focusLog[1].node,r.element('purchaseAccountDeleteToggle'));
  assert.deepEqual({...focusLog[1].opts},{preventScroll:true});

  // 2) 계좌 추가 창 열기 후 취소 → 삭제 모드 유지; 새 계좌 제출 → 삭제 모드 해제 및 화살표 복귀
  r.element('purchaseAccountAdd').onclick();
  r.element('purchaseAccountCancel').onclick();
  assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'true');
  assert.equal(r.inputs('[data-purchase-account-delete]').length,2);
  r.element('purchaseAccountAdd').onclick();
  const f=r.element('purchaseAccountForm');
  f.accountName.value='신규계좌';
  f.onsubmit({preventDefault(){}});
  assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'false');
  assert.equal(r.inputs('[data-purchase-account-delete]').length,0);
  assert.equal(r.inputs('[data-purchase-priority]').length,6);

  // 3) 다른 계획으로 이동했다 돌아오면 삭제 모드 해제
  r.element('purchaseAccountDeleteToggle').onclick();
  assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'true');
  r.inputs('[data-purchase-select]').find(x=>x.dataset.purchaseSelect==='otherPlan').onclick();
  assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'false');
  assert.equal(r.inputs('[data-purchase-account-delete]').length,0);
  r.inputs('[data-purchase-select]').find(x=>x.dataset.purchaseSelect==='a').onclick();
  assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'false');

  // 4) 대표('a') 삭제 → 계획이 남은 계좌('c')로 옮겨지며 삭제 모드 해제
  r.element('purchaseAccountDeleteToggle').onclick();
  r.inputs('[data-purchase-account-delete]')[0].onclick();
  assert.match(r.html(),/data-purchase-item="c"/);
  assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'false');
  assert.equal(r.inputs('[data-purchase-account-delete]').length,0);
  assert.ok(r.inputs('[data-purchase-priority]').length>=2);

  // 5) 마지막 계좌까지 모두 삭제되면 화면에 없는 토글 버튼에 포커스를 주지 않는다
  r.inputs('[data-purchase-select]').find(x=>x.dataset.purchaseSelect==='otherPlan').onclick();
  r.element('purchaseAccountDeleteToggle').onclick();
  const countBefore=focusLog.length;
  r.inputs('[data-purchase-account-delete]')[0].onclick();
  assert.equal(focusLog.length,countBefore,'계획이 없어진 뒤 분리된 토글 버튼에 focus()를 호출하지 않음');
  for(const item of r.doc.allocation.groups[0].items.slice()){
    if(!item.buyPlan)continue;
    r.render();
    r.element('purchaseAccountDeleteToggle').onclick();
    const beforeLast=focusLog.length;
    while(r.inputs('[data-purchase-account-delete]').length){
      r.inputs('[data-purchase-account-delete]')[0].onclick();
      if(r.inputs('[data-purchase-account-delete]').length===0)assert.equal(focusLog.length,beforeLast,'마지막 계좌 삭제 후에도 focus()를 호출하지 않음');
      else r.element('purchaseAccountDeleteToggle').onclick();
    }
  }
  assert.match(r.html(),/계획 없음/);
});

test('분할매수 본문 밖 입력은 계좌 삭제 토글과 행 삭제 버튼 터치에도 blur 저장되지 않는다',()=>{
  const r=setup();
  r.doc.allocation.groups[0].items.push({id:'b',name:'테스트 종목 (연금저축)',ticker:r.item.ticker,shares:0});
  r.render();
  const outside=r.ctx.document.createElement('input');
  outside.dataset.purchaseTarget='a';outside.value='33';
  r.ctx.document.body.append(outside);
  let blurs=0,prevented=0;outside.blur=()=>blurs++;
  r.ctx.document.activeElement=outside;
  const toggle=r.element('purchaseAccountDeleteToggle');
  toggle.onpointerdown({button:0,preventDefault(){prevented++;}});
  toggle.onclick();
  assert.equal(blurs,0);assert.equal(prevented,0);assert.equal(r.item.target,undefined);
  assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'true');
  let confirms=0;r.ctx.confirm=()=>{confirms++;return false;};
  const del=r.inputs('[data-purchase-account-delete]')[1];
  del.onpointerdown({button:0,preventDefault(){prevented++;}});
  del.onclick();
  assert.equal(blurs,0);assert.equal(prevented,0);assert.equal(r.item.target,undefined);assert.equal(confirms,1);
});

// ---------- 요약 카드·곡선 카드·계좌 펼침 ----------
const docWithoutTime=r=>JSON.stringify(r.doc).replace(/"at":"[^"]+"/g,'');
const dueButton=(r,key)=>r.inputs('[data-purchase-act]').find(x=>/\bbp-act-btn\b/.test(x.attrs.class)&&(key===undefined||x.dataset.key===key));
test('도달 상자의 [체결]은 해당 회차 체크박스와 같은 기록을 남긴다',()=>{
  const opts={budget:100,end:null,names:['25일선','32일선'],price:12500,ma:{'25일선':10000,'32일선':16000}};
  const viaButton=setup(opts),viaBox=setup(opts),box=(r,key)=>r.inputs('[data-purchase-buy]').find(x=>x.dataset.key===key);
  for(const key of ['25일선:0','25일선:1']){
    const action=dueButton(viaButton,key);assert.ok(action,'도달한 회차의 체결 버튼');
    action.onclick();const b=box(viaBox,key);b.checked=true;b.onchange();
    assert.equal(docWithoutTime(viaButton),docWithoutTime(viaBox),'회차와 자산 원장이 같음');
    assert.ok(viaButton.doc.allocation.trades[`buy:a:${key}`]);
  }
  assert.equal(viaButton.inputs('[data-purchase-act]').length,0,'아직 도달하지 않은 다음 회차는 바로 체결 버튼 없음');
  const manualButton=setup({manual:true}),manualBox=setup({manual:true});
  dueButton(manualButton).onclick();
  const m=manualBox.input('[data-purchase-done]');m.checked=true;m.onchange();
  assert.equal(docWithoutTime(manualButton),docWithoutTime(manualBox));
  assert.equal(manualButton.item.buyPlan.stages[0].done,true);
});

test('진행 대기·부분 체결·완료 화면의 회차표는 하단 버튼 줄 없이 끝난다',()=>{
  const r=setup({manual:true,manualShares:4});
  r.prices.stocks['111111'].close=10500;r.render();
  const noDock=()=>{
    assert.doesNotMatch(r.html(),/\bbp-(?:dock|main|sub)\b|data-purchase-(?:focus|exec-focus|new)\b/);
    assert.match(r.html(),/id="purchaseRows"[\s\S]*?<\/section>\s*<\/div>/);
    assert.ok(r.element('addPurchase').onclick,'저장된 계획의 ＋ 추가 유지');
  };
  assert.match(r.html(),/purchase-row next/);noDock();assert.equal(r.inputs('[data-purchase-act]').length,0);
  r.change('[data-purchase-shares]',2);
  assert.match(r.html(),/purchase-row partial/);noDock();
  r.change('[data-purchase-shares]',4);
  assert.match(r.html(),/purchase-row done exec-pending/);
  r.input('[data-purchase-exec-confirm]').onclick();assert.match(r.html(),/모든 회차의 매수가 완료되었습니다/);noDock();
  r.element('addPurchase').onclick();assert.match(r.alerts.at(-1),/모든 종목에 분할매수 계획이 있습니다/);
  r.doc.allocation.groups[0].items.push({id:'n',name:'새 종목',ticker:'222222',shares:0});r.render();
  r.element('addPurchase').onclick();assert.equal(r.element('purchaseTitle').textContent,'새 분할매수 계획');
});
const sampleChart=(ticker,close=12000)=>({stocks:{[ticker]:{weekly:[['2026-01-02',close-200,close+100,close-300,close-100,0],['2026-01-09',close+100,close+200,close-100,close,0]],
  monthly:[['2025-12-01',close+100,close+200,close-300,close-100,0],['2026-01-01',close-100,close+100,close-200,close,0]]}},
  purchaseCharts:{[ticker]:{daily:[`2026-01-08,${close-200},${close+100},${close-300},${close-100},`,`2026-01-09,${close+100},${close+200},${close-100},${close},`]}}});
function completePriceChartPlan(r){
  r.item.buyPlan.stages=[{id:'s1',price:10000,execPrice:8000,shares:2,amount:2,actual:2,done:true},{id:'s2',price:12000,shares:3,amount:3.6,actual:3.6,done:true}];
  r.render();
}

test('완료 화면만 가격 차트를 그리고 요약 완료 상자를 없앤다',()=>{
  const r=setup({manual:true,price:12000});
  r.item.buyPlan.stages=[{id:'s1',price:10000,shares:2,amount:2},{id:'s2',price:12000,shares:3,amount:3.6}];
  r.render();const progress=r.html();
  assert.match(progress,/class="card bp-chart"/);
  r.chartSource(sampleChart(r.item.ticker));r.render();
  assert.equal(r.html(),progress,'봉을 받아도 매수 중 HTML은 그대로');
  r.change('[data-purchase-done]',true);
  assert.match(r.html(),/class="card bp-chart"/,'일부 체결은 회차 곡선');
  assert.doesNotMatch(r.html(),/purchase-price-chart|price-chart-fallback/);
  r.inputs('[data-purchase-done]')[1].checked=true;r.inputs('[data-purchase-done]')[1].onchange();
  assert.match(r.html(),/class="bp-badge ok">✓ 매수 완료/);
  assert.match(r.html(),/class="card purchase-price-chart"/);
  assert.doesNotMatch(r.html(),/class="bp-done"|class="card bp-chart"|price-chart-fallback/);
  assert.match(r.chartPart('marks').innerHTML,/price-chart-candle up body/);
  assert.match(r.chartPart('marks').innerHTML,/price-chart-candle down body/);
  r.change('[data-purchase-done]',false);
  assert.match(r.html(),/class="card bp-chart"/,'체결 취소 뒤 회차 곡선 복귀');
  assert.doesNotMatch(r.html(),/purchase-price-chart|price-chart-fallback/);
});

test('완료 화면의 회차 곡선은 카드 아래에 준비 중인 이유와 미수신일 때만 수집 안내를 표시한다',()=>{
  const r=setup({manual:true,price:12000}),ticker=r.item.ticker;
  r.item.averagePrice=10400;completePriceChartPlan(r);
  const curve=()=>r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)?.[0];
  const notice=()=>curve()?.match(/<p class="price-chart-fallback">([^<]+)<\/p><\/section>$/)?.[1];
  const waiting='가격 차트 준비 중 · 아직 받지 않음 · 다음 시세 수집 뒤 표시됩니다';
  assert.equal(notice(),waiting);
  const withoutNotice=()=>curve().replace(/<p class="price-chart-fallback">[^<]+<\/p>/,'');
  const unchanged=withoutNotice();
  const listed={stocks:{[ticker]:{}},purchaseCharts:{[ticker]:{incompleteHistory:true,daily:['2026-01-09,12000,12100,11900,12000,']}}};
  r.chartSource(listed);r.render();
  assert.equal(notice(),waiting);
  listed.purchaseCharts[ticker]={...listed.purchaseCharts[ticker],incompleteHistory:false,historyCheckedAt:'2026-01-09T08:00:00Z'};
  r.chartSource(listed);r.render();
  assert.equal(notice(),'가격 차트 준비 중 · 봉이 너무 적음(상장 직후)');
  listed.purchaseCharts[ticker].daily=[];
  listed.purchaseCharts[ticker].incompleteHistory=true;
  listed.stocks[ticker].weekly=[['2026-01-09',12000,12100,11900,12000,0]];
  r.chartSource(listed);r.render();
  assert.equal(notice(),'가격 차트 준비 중 · 봉이 너무 적음(상장 직후)','일봉을 기다려도 확인된 주봉 부족을 표시');
  r.chartSource({stocks:{}});r.render();
  assert.equal(notice(),'가격 차트 준비 중 · 시세 파일에 종목 없음');
  assert.doesNotMatch(r.html(),/class="card purchase-price-chart"|class="bp-done"/);
  assert.equal(withoutNotice(),unchanged);
  assert.ok(Math.abs(curveTipAverage(r)-10400)<1e-8,'현재 보유의 완료 평단');
  const before=JSON.stringify(r.doc);
  r.render();assert.equal(JSON.stringify(r.doc),before);
  r.item.buyPlan.stages[1].tradePrice=11000;r.render();
  assert.ok(Math.abs(curveTipAverage(r)-10400)<1e-8,'옛 체결의 표시가만 바꿔도 현재 보유 평단은 변하지 않음');
});

test('완료 회차의 기준가가 하나뿐이면 요약 카드에서 가격 차트 준비 중인 이유를 읽는다',()=>{
  const r=setup({manual:true});
  r.change('[data-purchase-done]',true);
  assert.doesNotMatch(r.html(),/class="card bp-chart"/);
  const summary=r.html().match(/<section class="card bp-sum complete"[^>]*>[\s\S]*?<\/section>/)?.[0];
  assert.match(summary,/<p class="price-chart-fallback">가격 차트 준비 중 · 아직 받지 않음 · 다음 시세 수집 뒤 표시됩니다<\/p><\/section>$/);
});

test('가격 차트는 계좌 합산 손익률의 원래 값으로 평단을 환산하고 빠진 계좌가 있으면 선을 숨긴다',()=>{
  const r=setup({manual:true,price:12000}),ticker=r.item.ticker;
  r.chartSource(sampleChart(ticker));
  r.item.averagePrice=8000;
  completePriceChartPlan(r);
  const label=()=>r.chartPart('average-name').textContent;
  assert.equal(label(),'계좌 평단 8,000원','같은 종목 단일 계좌의 평균매수가와 같음');
  assert.match(r.chartPart('graph').getAttribute('aria-label'),/ · 계좌 평단 8,000원$/);
  assert.equal(r.chartPart('average').classList.contains('unavailable'),false);
  assert.match(r.chartPart('average').style.top,/px$/);
  const other={id:'other',name:'가상 추종 종목',ticker,tradeTicker:'222222',shares:5,averagePrice:16000};
  r.doc.allocation.groups[0].items.push(other);
  r.prices.stocks['222222']={kind:'국내',close:18000,asOf:'2026-01-09'};r.render();
  assert.equal(r.link.holdingsProfit([r.item,other],r.prices.fx.close).rate,31.25);
  assert.match(r.html(),/\(\+31\.3%\)/,'계좌 상자는 소수 첫째 자리로 표시');
  assert.equal(label(),'평단 9,143원','차트 현재가 12,000 ÷ (1 + 31.25/100)을 원 단위로 표시');
  const graphName=r.chartPart('graph').getAttribute('aria-label');
  assert.match(graphName,/ · 평단 9,143원$/);
  assert.doesNotMatch(graphName,/환산|계좌 평단/);
  delete other.averagePrice;r.render();
  assert.equal(label(),'평단 정보없음');assert.equal(r.chartPart('average').classList.contains('unavailable'),true);
  assert.equal(r.chartPart('average').style.top,'');
  delete r.item.averagePrice;r.render();assert.equal(label(),'평단 정보없음','합산값 null');
  r.item.averagePrice=8000;other.averagePrice=16;other.tradeTicker='FAKEETF';
  r.prices.stocks.FAKEETF={kind:'해외',close:18,asOf:'2026-01-09'};r.prices.fx=null;r.render();
  assert.equal(label(),'평단 정보없음','환율이 없어서 달러 보유 제외');
});

test('일봉이 아직 없어도 받은 주봉으로 시작하며 달러 차트 평단 이름표는 원화로 표시한다',()=>{
  const r=setup({manual:true,currency:'USD',price:120,fx:1300.123}),ticker=r.item.ticker;
  r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',117,125,116,118,''],['2026-01-09',118,121,115,120,'']]}}});
  r.item.averagePrice=80;completePriceChartPlan(r);
  assert.equal(r.input('[data-chart-unit=daily]').disabled,true);
  assert.equal(r.input('[data-chart-unit=weekly]').getAttribute('aria-pressed'),'true');
  assert.equal(r.input('[data-chart-unit=monthly]').disabled,true);
  assert.match(r.chartPart('axis').innerHTML,/현재가 \$120\.00/);
  assert.equal(r.chartPart('average-name').textContent,'계좌 평단 104,010원');
  r.prices.fx=null;r.render();assert.equal(r.chartPart('average-name').textContent,'평단 정보없음');
});

test('오래된 봉도 상단 기준일 없이 표시하되 지난 시세와 조회 실패는 안내 줄에서 알린다',()=>{
  const r=setup({manual:true,price:12000}),ticker=r.item.ticker;
  const quote=r.prices.stocks[ticker],note=()=>r.chartPart('quote-note');
  let now=new Date(2026,0,13,12).getTime();
  r.ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[now]));}};
  quote.asOf='2026-01-09';
  r.chartSource(sampleChart(ticker));
  completePriceChartPlan(r);
  const storage=[...r.storage],doc=JSON.stringify(r.doc),svg=()=>r.chartPart('marks').innerHTML,press=selector=>r.input(selector).onclick();
  assert.match(r.html(),/class="card purchase-price-chart"/);
  assert.match(r.html(),/class="price-chart-header">\s*<div class="price-chart-units"[^>]*>[\s\S]*?<\/div>\s*<div class="price-chart-legend" data-chart-legend><\/div>\s*<\/div>/);
  assert.doesNotMatch(r.html(),/price-chart-fallback|class="card bp-chart"|price-warn|data-chart-(?:menu|mode|options|basis)\b/);
  assert.equal(note().textContent,'지난 봉 · 01.09 기준 · 현재가 2026-01-09 기준 · 지난 시세');
  assert.equal(note().hidden,false);
  assert.ok(note().classList.contains('old'));
  quote.asOf='2026-01-13';r.render();
  assert.match(note().textContent,/^지난 봉 · 01\.09 기준.*봉과 갱신 시점 다름$/,'현재가가 최신이어도 오래된 봉을 알림');
  assert.ok(note().classList.contains('old'));
  quote.asOf='2026-01-09';
  now=new Date(2026,0,12,12).getTime();r.render();
  assert.equal(note().hidden,true,'정확히 3일 지난 시세에는 경고 없음');
  assert.equal(note().classList.contains('old'),false);
  quote.stale=true;r.render();
  assert.equal(note().textContent,'현재가 2026-01-09 기준 · 조회 실패','기준일이 최근이어도 조회 실패를 알림');
  assert.equal(note().hidden,false);
  assert.ok(note().classList.contains('old'));
  delete quote.stale;
  quote.asOf='2026-01-08';r.render();
  assert.equal(note().textContent,'현재가 2026-01-08 기준 · 지난 시세 · 봉과 갱신 시점 다름','봉이 최근이어도 오래된 현재가를 알림');
  assert.ok(note().classList.contains('old'));
  quote.asOf='2026-01-09';r.render();
  assert.equal(note().hidden,true);
  assert.equal(note().classList.contains('old'),false);
  assert.match(r.chartPart('legend').innerHTML,/25일 종가 단순이동평균/);
  assert.match(svg(),/price-chart-candle/);
  press('[data-chart-unit=weekly]');assert.match(r.chartPart('legend').innerHTML,/60주 종가 단순이동평균/);
  assert.match(svg(),/price-chart-candle/);
  press('[data-chart-unit=monthly]');assert.match(r.chartPart('legend').innerHTML,/120개월 종가 단순이동평균/);
  assert.equal(r.chartPart('quote-note').hidden,true,'같은 달 최신 일봉의 시세는 갱신 시점 차이가 없음');
  assert.match(svg(),/price-chart-candle/);
  assert.match(svg(),/price-chart-ma ma120/);
  assert.match(r.chartPart('graph').getAttribute('aria-label'),/^월봉 캔들 차트/);
  assert.match(r.chartPart('axis').innerHTML,/class="price-chart-current up"[^>]*><span class="price-chart-current-value">12,000</);
  r.render();
  assert.equal(r.input('[data-chart-unit=monthly]').getAttribute('aria-pressed'),'true','같은 화면 다시 그리기');
  r.prices.stocks[ticker].close=11000;r.render();
  assert.match(r.chartPart('axis').innerHTML,/class="price-chart-current down below"[^>]*>.*11,000</);
  assert.deepEqual([...r.storage],storage);assert.equal(JSON.stringify(r.doc),doc);
});

test('봉의 지난 시세와 별도 현재가의 조회 실패가 겹치면 각각의 날짜와 원인을 표시한다',()=>{
  const r=setup({manual:true,price:12000}),ticker=r.item.ticker;
  r.ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[2026,0,15,12]));}};
  Object.assign(r.prices.stocks[ticker],{asOf:'2026-01-14',stale:true});
  r.chartSource(sampleChart(ticker));
  r.ctx.plannerPurchaseQuoteState=()=>"separate";
  completePriceChartPlan(r);
  const note=r.chartPart('quote-note');
  assert.equal(note.textContent,'지난 봉 · 01.09 기준 · 현재가 2026-01-14 기준 · 조회 실패 · 봉과 갱신 시점 다름');
  assert.ok(note.classList.contains('old'));
});

for(const {label,unit,today,bars,dailyDates,earlierQuote} of [
  {label:'주봉',unit:'weekly',today:'2026-11-30',bars:['2026-11-20','2026-11-27'],dailyDates:['2026-11-23','2026-11-24'],earlierQuote:'2026-11-26'},
  {label:'월봉',unit:'monthly',today:'2026-12-01',bars:['2026-10-30','2026-11-30'],dailyDates:['2026-11-24','2026-11-25'],earlierQuote:'2026-11-29'}
])test(`${label} 표기일보다 앞선 같은 기간 일봉은 기준일에 쓰지 않는다`,()=>{
  const r=setup({manual:true,price:12000}),ticker=r.item.ticker,quote=r.prices.stocks[ticker];
  r.ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[`${today}T12:00:00`]));}};
  quote.asOf=bars.at(-1);
  const daily=dailyDates.map(date=>`${date},11900,12100,11800,12000,0`);
  const series=bars.map(date=>[date,11800,12200,11700,12000,0]);
  r.chartSource({stocks:{[ticker]:{[unit]:series}},purchaseCharts:{[ticker]:{incompleteHistory:true,daily}}});
  completePriceChartPlan(r);
  assert.equal(r.input('[data-chart-unit=daily]').disabled,false,'유효한 일봉 두 개는 불완전 이력에서도 남음');
  r.input(`[data-chart-unit=${unit}]`).onclick();
  const note=()=>r.chartPart('quote-note');
  assert.equal(note().textContent,'','표기일과 같은 최신 현재가에 경고나 시점 차이 없음');
  assert.equal(note().hidden,true);
  assert.equal(note().classList.contains('old'),false);
  quote.asOf=earlierQuote;r.render();
  assert.match(note().textContent,/봉과 갱신 시점 다름$/,'현재가가 봉 표기일보다 이르면 같은 기간이어도 안내');
});

test('월봉의 경과일은 다음 달 일봉이 생겨도 해당 월의 마지막 일봉을 기준으로 판단한다',()=>{
  const r=setup({manual:true,price:12000}),ticker=r.item.ticker,quote=r.prices.stocks[ticker];
  let day=1;
  r.ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[2026,11,day,12]));}};
  quote.asOf='2026-12-01';
  const daily=['2026-11-30','2026-12-01'].map(date=>`${date},11900,12100,11800,12000,0`);
  const monthly=['2026-10-01','2026-11-01'].map(date=>[date,11800,12200,11700,12000,0]);
  r.chartSource({stocks:{[ticker]:{monthly}},purchaseCharts:{[ticker]:{daily}}});
  completePriceChartPlan(r);
  r.input('[data-chart-unit=monthly]').onclick();
  const note=()=>r.chartPart('quote-note');
  for(day of [1,3]){
    quote.asOf=`2026-12-0${day}`;r.render();
    assert.equal(note().textContent,`현재가 ${quote.asOf} 기준 · 봉과 갱신 시점 다름`);
    assert.equal(note().classList.contains('old'),false);
  }
  day=4;quote.asOf='2026-12-04';r.render();
  assert.match(note().textContent,/^지난 봉 · 11\.30 기준/);
  assert.ok(note().classList.contains('old'));
});

test('일봉이 부족할 때 주봉 시작일로 경과일을 단정하지 않는다',()=>{
  const r=setup({manual:true,price:12000}),ticker=r.item.ticker,quote=r.prices.stocks[ticker];
  let day=0;
  r.ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[2026,11,day,12]));}};
  quote.asOf='2026-11-27';
  const weekly=['2026-11-16','2026-11-23'].map(date=>[date,11800,12200,11700,12000,0]);
  r.chartSource({stocks:{[ticker]:{weekly}},purchaseCharts:{[ticker]:{incompleteHistory:true,daily:['2026-11-27,11900,12100,11800,12000,0']}}});
  completePriceChartPlan(r);
  assert.equal(r.input('[data-chart-unit=daily]').disabled,true);
  assert.equal(r.input('[data-chart-unit=weekly]').getAttribute('aria-pressed'),'true');
  const note=()=>r.chartPart('quote-note');
  assert.equal(note().hidden,true,'3일 전 현재가가 같은 주에 있고 더 오래된 주봉이라는 근거가 없음');
  day=1;r.render();
  assert.equal(note().textContent,'현재가 2026-11-27 기준 · 지난 시세','4일 전 현재가에만 경고');
  day=2;quote.asOf='2026-12-02';r.render();
  assert.equal(note().textContent,'현재가 2026-12-02 기준 · 봉과 갱신 시점 다름');
  assert.equal(note().classList.contains('old'),false,'주봉 기간 종료 후 3일까지는 경고 없음');
  day=3;quote.asOf='2026-12-03';r.render();
  assert.match(note().textContent,/^지난 봉 · 11\.23 주봉/,'기간 종료 후 4일에는 주봉을 식별해 경고');
  assert.ok(note().classList.contains('old'));
});

test('현재가 방향색은 현재가 시점보다 앞선 봉과 비교하고 비교할 봉이 없으면 중립이다',()=>{
  const r=setup({manual:true,price:100000}),ticker=r.item.ticker,quote=r.prices.stocks[ticker];
  const rows=[['2026-11-24',110000],['2026-11-25',100000],['2026-11-27',91000],['2026-11-30',90000]];
  const daily=rows.map(([date,close])=>`${date},${close},${close+100},${close-100},${close},0`);
  r.chartSource({stocks:{},purchaseCharts:{[ticker]:{daily}}});
  quote.asOf='2026-11-25';
  completePriceChartPlan(r);
  const axis=()=>r.chartPart('axis').innerHTML;
  assert.match(axis(),/class="price-chart-current down"/);
  quote.asOf='2026-11-24';r.render();
  assert.match(axis(),/class="price-chart-current flat"/);
  quote.asOf='2026-12-01';r.render();
  assert.match(axis(),/class="price-chart-current up"/);
});

test('가격축은 범위 밖 현재가를 축 눈금과 구분하고 봉·평단에 맞춘 가격 범위를 유지한다',()=>{
  const r=setup({manual:true,price:150}),ticker=r.item.ticker;
  const now=new Date(2026,0,13,12).getTime();
  r.ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[now]));}};
  r.chartSource({stocks:{[ticker]:{}},purchaseCharts:{[ticker]:{daily:['2026-01-08,96,110,95,103,','2026-01-09,103,109,98,107,']}}});
  r.item.averagePrice=100;completePriceChartPlan(r);
  const axis=()=>r.chartPart('axis').innerHTML,svg=()=>r.chartPart('marks').innerHTML;
  const grid=svg(),avg=r.chartPart('average').style.top;
  assert.match(grid,/M0 8\.00H276.*M0 122\.00H276/,'봉 가격 범위의 양 끝에 격자 유지');
  assert.match(axis(),/style="top:122\.00px">95</);
  assert.equal(avg,'84.00px');
  assert.match(axis(),/above" style="top:8\.00px" aria-label="현재가 150 · 범위 위"/);
  assert.match(axis(),/<span class="price-chart-current-value">150<\/span><span class="price-chart-current-arrow" aria-hidden="true">↑<\/span>/);
  r.prices.stocks[ticker].close=80;r.render();
  assert.match(axis(),/below" style="top:122\.00px" aria-label="현재가 80 · 범위 아래"/);
  assert.match(axis(),/<span class="price-chart-current-value">80<\/span><span class="price-chart-current-arrow" aria-hidden="true">↓<\/span>/);
  assert.match(axis(),/style="top:8\.00px">110</);
  assert.equal(svg(),grid);assert.equal(r.chartPart('average').style.top,avg);
  r.prices.stocks[ticker].close=105;r.render();
  assert.match(axis(),/style="top:46\.00px" aria-label="현재가 105"/);
  r.ctx.plannerPurchaseQuoteState=()=>"separate";r.render();
  assert.match(r.chartPart('quote-note').textContent,/현재가 2026-01-02 기준 · 지난 시세 · 봉과 갱신 시점 다름/);
  delete r.prices.stocks[ticker];r.render();
  assert.doesNotMatch(axis(),/price-chart-current/);
  assert.equal(r.chartPart('quote-note').textContent,'지난 봉 · 01.09 기준 · 현재가 정보없음');
  assert.equal(r.chartPart('average-name').textContent,'평단 정보없음');
});

test('가격축 눈금이 현재가에 가려 하나만 남으면 간격을 줄이고 겹치는 눈금만 뺀다',()=>{
  const r=setup({manual:true,price:12000}),ticker=r.item.ticker;
  const weeks=low=>({stocks:{[ticker]:{weekly:[['2026-01-02',8300,13000,low,11200,0],['2026-01-09',11200,12800,9100,12000,0]]}}});
  r.chartSource(weeks(8100));completePriceChartPlan(r);
  const ticks=()=>[...r.chartPart('axis').innerHTML.matchAll(/class="price-chart-tick" style="top:([\d.]+)px">([^<]+)<\/span>/g)];
  const axis=r.chartPart('axis').innerHTML;
  const markY=Number(axis.match(/class="price-chart-current [^"]+" style="top:([\d.]+)px"/)[1]);
  assert.match(axis,/aria-label="현재가 12,000"/);
  assert.deepEqual(ticks().map(([,y,text])=>text),['13,000','11,000','10,000','9,000']);
  const grid=r.chartPart('marks').innerHTML.match(/class="price-chart-grid" d="([^"]+)"/)[1];
  for(const [,y] of ticks()){
    assert.ok(Math.abs(Number(y)-markY)>=18);
    assert.ok(grid.includes(`M0 ${y}H276`));
  }
  r.chartSource(weeks(7800));r.render();
  assert.deepEqual(ticks().map(([,y,text])=>text),['10,000','8,000'],'두 눈금이 남으면 간격 유지');
});

test('달러 가격축은 횡보와 표기 반올림이 필요한 작은 가격 범위에도 다른 값의 눈금을 두 개 이상 표시한다',()=>{
  const r=setup({manual:true,currency:'USD',price:1000}),ticker=r.item.ticker;
  for(const high of [1000,1000.001]){
    r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',1000,high,1000,1000,0],['2026-01-09',1000,high,1000,1000,0]]}}});
    completePriceChartPlan(r);
    const axis=r.chartPart('axis').innerHTML;
    const labels=[...axis.matchAll(/class="price-chart-tick"[^>]*>([^<]+)<\/span>/g)].map(([,label])=>label);
    assert.ok(new Set(labels).size>=2,axis);
  }
});

test('원화는 좁은 가격 범위에서도 정수로 표시하고 현재가와 같은 숫자의 눈금을 생략한다',()=>{
  const r=setup({manual:true,price:1000.014}),ticker=r.item.ticker;
  const render=(low,high)=>{
    r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',low,high,low,low,0],['2026-01-09',low,high,low,high,0]]}}});
    completePriceChartPlan(r);
    return r.chartPart('axis').innerHTML;
  };
  const narrow=render(1000.001,1000.019);
  assert.match(narrow,/aria-label="현재가 1,000"/);
  assert.doesNotMatch(narrow,/price-chart-tick/,'모두 현재가와 같은 원 단위면 눈금 글자만 숨김');
  assert.match(r.chartPart('marks').innerHTML,/class="price-chart-grid" d="M0 /);
  const wide=render(994.45,1004.49);
  const ticks=[...wide.matchAll(/class="price-chart-tick"[^>]*>([^<]+)<\/span>/g)].map(([,text])=>text);
  assert.ok(ticks.length>=2);
  assert.ok(ticks.every(text=>/^[\d,]+$/.test(text)&&text!=='1,000'));
  r.prices.stocks[ticker].close=1004.495;r.render();
  assert.match(r.chartPart('axis').innerHTML,/aria-label="현재가 1,004 · 범위 위"/);
  assert.doesNotMatch(r.chartPart('axis').innerHTML,/class="price-chart-tick"[^>]*>1,004<\/span>/);
});

for(const [low,high,price,minTicks] of [[9995.3,10004.7,10000,2],[99.2,100.8,99.21,1],[9995,10005,10000,2]])
  test(`원화 눈금 숫자와 격자가 실제 정수 가격에 놓인다 (${low}~${high})`,()=>{
    const r=setup({manual:true,price}),ticker=r.item.ticker;
    r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',low,high,low,low,0],['2026-01-09',low,high,low,high,0]]}}});
    completePriceChartPlan(r);
    const marks=r.chartPart('marks').innerHTML;
    const [,top,bottom]=marks.match(/class="price-chart-candle [^"]+ wick" d="M[\d.]+ ([\d.]+)V([\d.]+)/).map(Number);
    const grid=[...marks.matchAll(/M0 ([\d.]+)H276/g)].map(([,y])=>y);
    const ticks=[...r.chartPart('axis').innerHTML.matchAll(/class="price-chart-tick" style="top:([\d.]+)px">([\d,]+)<\/span>/g)];
    const priceAt=y=>high-(Number(y)-top)/(bottom-top)*(high-low);
    assert.ok(ticks.length>=minTicks,'표시 가능한 눈금이 모두 빠지면 안 됨');
    for(const [,y,label] of ticks){
      const shown=Number(label.replaceAll(',',''));
      assert.ok(Math.abs(shown-priceAt(y))<.01,`${label} 눈금의 실제 가격 ${priceAt(y)}`);
      assert.ok(grid.includes(y),'표시된 눈금 위치에 격자선이 있음');
    }
    assert.ok(grid.every(y=>Math.abs(priceAt(y)-Math.round(priceAt(y)))<.01),'격자선도 정수 가격에 놓임');
  });

test('긴 정밀도 눈금이 가격축의 너비를 정하고 날짜는 플롯 열에 놓인다',()=>{
  const low=1234567.890123,high=1234567.890456;
  const r=setup({manual:true,currency:'USD',price:1234567.8902}),ticker=r.item.ticker;
  r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',low,high,low,low,0],['2026-01-09',low,high,low,high,0]]}}});
  completePriceChartPlan(r);
  assert.match(r.chartPart('axis').innerHTML,/class="price-chart-tick"[^>]*>\$1,234,567\.89045<\/span>/);
  assert.match(r.html(),/data-chart-axis><\/div>\s*<div[^>]*data-chart-dates[^>]*><\/div><\/div>/,'날짜 줄은 그래프 그리드 안에 위치');
  const css='css/purchases.css';
  assert.equal(cssRule(css,'.price-chart-graph')['grid-template-columns'],'minmax(0,1fr)max-content');
  assert.equal(cssRule(css,'.price-chart-tick,.price-chart-current').position,'relative','숫자 너비가 축 열의 크기에 포함');
  assert.equal(cssRule(css,'.price-chart-tick,.price-chart-current')['grid-area'],'1/1','눈금과 현재가가 같은 칸에 배치');
  assert.equal(cssRule(css,'.price-chart-tick,.price-chart-current')['justify-self'],'start','현재가와 눈금 숫자가 같은 위치에서 시작');
  assert.equal(cssRule(css,'.price-chart-current')['font-weight'],'435');
  assert.equal(cssRule(css,'.price-chart-axis')['padding-inline'],'2px','세로선에서 숫자 시작점까지 2px');
  assert.equal(cssRule(css,'.price-chart-current-value::before').inset,'.75px-.75px','좌우와 위아래를 맞추고 세로선과 띄움');
  assert.equal(cssRule(css,'.price-chart-quote-note.old').color,'var(--warn)');
  assert.equal(cssRule(css,'.price-chart-dates')['margin-right'],undefined,'그리드 밖 축 너비를 별도로 빼지 않음');
  assert.equal(cssRule(css,'.price-chart-dates')['padding-top'],'3px','플롯 하한의 20px 평단 라벨이 플롯 밖으로 2px 내려와도 날짜와 분리');
});

test('달러 범위 밖 현재가와 다른 값의 눈금에 같은 숫자를 쓰지 않는다',()=>{
  const r=setup({manual:true,currency:'USD',price:1000.006}),ticker=r.item.ticker;
  for(const [side,low,high,close] of [['아래',1000.0061,1000.018,1000.006],['위',1000.002,1000.0149,1000.01499]]){
    r.prices.stocks[ticker].close=close;
    r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',low,high,low,low,0],['2026-01-09',low,high,low,high,0]]}}});
    completePriceChartPlan(r);
    const axis=r.chartPart('axis').innerHTML;
    assert.ok(axis.includes(`aria-label="현재가 $1,000.01 · 범위 ${side}"`));
    const ticks=[...axis.matchAll(/class="price-chart-tick"[^>]*>([^<]+)<\/span>/g)].map(([,text])=>text);
    assert.ok(ticks.length>=2);
    assert.ok(!ticks.includes('$1,000.01'),'현재가 숫자와 같은 눈금 없음');
  }
});

test('정밀도를 높인 가격축에서 범위 안 현재가와 다른 값의 눈금은 같은 숫자로 표시하지 않는다',()=>{
  const low=1000,high=1000.00001,quote=1000.000003;
  const r=setup({manual:true,currency:'USD',price:quote}),ticker=r.item.ticker;
  r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',low,high,low,low,0],['2026-01-09',low,high,low,high,0]]}}});
  completePriceChartPlan(r);
  const axis=()=>r.chartPart('axis').innerHTML;
  assert.match(axis(),/>\$1,000<\/span>/,'하한 눈금 $1,000');
  assert.match(axis(),/aria-label="현재가 \$1,000\.000003"/);
  r.prices.stocks[ticker].close=1001.2345678;r.render();
  assert.match(axis(),/aria-label="현재가 \$1,001\.23 · 범위 위"/,'범위 밖 현재가는 기존 표시 정밀도');
});

for(const [scenario,low,high,quote,currentText,tickText] of [
  ['소수점',1000.001,1000.019,1000.014,'$1,000.014','$1,000.01'],
  ['하한 근처',1000.002,1000.005,1000.0021,'$1,000.0021','$1,000.004'],
  ['축약 표기',10000100,10001900,10001400,'$1.00014E7','$1.0001E7'],
  ['지수 표기',.001001,.001019,.001014,'$1.014E-3','$1.01E-3']
])test(`달러 가격축 눈금이 두 개 이상이어도 현재가와 표시가 같으면 정밀도를 높인다 (${scenario})`,()=>{
  const r=setup({manual:true,currency:'USD',price:quote}),ticker=r.item.ticker;
  r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',low,high,low,low,0],['2026-01-09',low,high,low,high,0]]}}});
  completePriceChartPlan(r);
  assert.equal(r.chartPart('average-name').textContent,'평단 정보없음');
  const axis=r.chartPart('axis').innerHTML;
  const [,y,current]=axis.match(/class="price-chart-current [^"]+" style="top:([\d.]+)px" aria-label="현재가 ([^"]+)"/);
  const ticks=[...axis.matchAll(/class="price-chart-tick" style="top:([\d.]+)px">([^<]+)<\/span>/g)];
  const labels=ticks.map(([, ,text])=>text);
  assert.ok(labels.length>=2);
  assert.ok(ticks.every(([,pos])=>Math.abs(Number(pos)-Number(y))>=18),'현재가와 눈금 사이 거리');
  assert.ok(labels.includes(tickText),`현재가와 값이 다른 눈금 ${tickText}`);
  assert.ok(!labels.includes(current),`현재가 ${current}와 같은 글자의 눈금 없음`);
  assert.equal(current,currentText);
});

test('가격축에서 현재가가 눈금과 같은 값이거나 표시가 이미 구분되면 기존 표시 정밀도를 쓴다',()=>{
  const r=setup({manual:true,currency:'USD',price:10000}),ticker=r.item.ticker;
  const render=(low,high,close)=>{
    r.prices.stocks[ticker].close=close;
    r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',low,high,low,low,0],['2026-01-09',low,high,low,high,0]]}}});
    completePriceChartPlan(r);
    return r.chartPart('axis').innerHTML;
  };
  const ticks=axis=>[...axis.matchAll(/class="price-chart-tick"[^>]*>([^<]+)<\/span>/g)].map(([,label])=>label);
  const onTick=render(8000.125,12000.125,10000);
  assert.match(onTick,/aria-label="현재가 \$10,000\.00"/);
  assert.deepEqual(ticks(onTick),['$12,000.00','$11,000.00','$9,000.00']);
  const alreadyDistinct=render(1000.001,1000.019,1000.001);
  assert.match(alreadyDistinct,/aria-label="현재가 \$1,000\.00"/);
  assert.deepEqual(ticks(alreadyDistinct),['$1,000.02','$1,000.01']);
});

for(const [scenario,low,high,highText] of [
  ['A',9999999.000000002,9999999.000000006,'$9,999,999.000000006'],
  ['B',1000.0000000000003,1000.0000000000019,'$1,000.0000000000019']
])test(`가격축의 극소 범위 ${scenario}에서 고유 격자와 겹치지 않는 눈금을 그린다`,()=>{
  const r=setup({manual:true,currency:'USD',price:low}),ticker=r.item.ticker;
  r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',low,high,low,low,0],['2026-01-09',low,high,low,high,0]]}}});
  completePriceChartPlan(r);
  const axis=r.chartPart('axis').innerHTML;
  const ticks=[...axis.matchAll(/class="price-chart-tick" style="top:([\d.]+)px">([^<]+)<\/span>/g)];
  const positions=ticks.map(([,y])=>Number(y)),labels=ticks.map(([, ,text])=>text);
  const grid=[...r.chartPart('marks').innerHTML.matchAll(/M0 ([\d.]+)H276/g)].map(([,y])=>y);
  assert.ok(ticks.length>=2,'서로 다른 두 눈금 이상');
  assert.equal(new Set(labels).size,labels.length,'다른 눈금 값은 구분해서 표시');
  assert.equal(labels[0],highText,'상한을 포함해 눈금을 선택');
  assert.match(axis,/class="price-chart-current [^"]+" style="top:122\.00px"/,'현재가는 원래 가격 범위의 하한');
  assert.ok(positions.every((y,i)=>i===0||y-positions[i-1]>=15-1e-9),'인접 눈금 사이 15px 이상');
  assert.ok(positions.every(y=>Math.abs(122-y)>=18),'현재가에서 18px 이상');
  assert.ok(ticks.every(([,y])=>grid.includes(y)),'표시한 눈금의 격자 위치');
  assert.equal(new Set(grid).size,grid.length,'같은 좌표의 격자 명령은 한 번만');
});

test('가운데 값을 표현할 수 없는 가격 범위는 표시 여백을 주고 현재가의 범위 위·아래를 유지한다',()=>{
  const low=1000,high=1000.0000000000001;
  const r=setup({manual:true,currency:'USD',price:low}),ticker=r.item.ticker;
  r.chartSource({stocks:{[ticker]:{weekly:[['2026-01-02',low,high,low,low,0],['2026-01-09',low,high,low,high,0]]}}});
  completePriceChartPlan(r);
  const axis=()=>r.chartPart('axis').innerHTML;
  const ticks=[...axis().matchAll(/class="price-chart-tick" style="top:([\d.]+)px">([^<]+)<\/span>/g)];
  const marker=Number(axis().match(/class="price-chart-current [^"]+" style="top:([\d.]+)px" aria-label="현재가 \$1,000"/)[1]);
  assert.ok(new Set(ticks.map(([,,text])=>text)).size>=2);
  assert.ok(ticks.every(([,y])=>Math.abs(Number(y)-marker)>=18));
  const before=[...r.storage];
  for(const [quote,edge,y] of [[1000.0000000000002,'위',8],[999.9999999999999,'아래',122]]){
    r.prices.stocks[ticker].close=quote;r.render();
    assert.ok(axis().includes(`top:${y.toFixed(2)}px" aria-label="현재가 $1,000.00 · 범위 ${edge}"`));
  }
  assert.deepEqual([...r.storage],before,'시세·계획 저장 데이터 유지');
});

test('플롯 첫 가로 이동은 체결가를 한 번 저장하고 재렌더 뒤에도 이동 범위를 유지한다',()=>{
  const r=setup({manual:true});
  const rows=Array.from({length:120},(_,i)=>new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10)+',9800,10300,9700,10000,');
  r.chartSource({stocks:{},purchaseCharts:{[r.item.ticker]:{daily:rows}}});completePriceChartPlan(r);
  const dates=()=>r.chartPart('dates').innerHTML;
  const action=(reverse=false,keepPlot=false)=>{
    const plot=r.chartPart('plot'),event=x=>({targetTouches:[{clientX:x,clientY:60}],cancelable:true,preventDefault(){}});
    plot.events.touchstart(event(reverse?220:35));plot.events.touchmove(event(145));plot.events.touchmove(event(reverse?35:220));
    if(keepPlot)assert.equal(r.chartPart('plot'),plot,'손가락 이동 중 플롯 유지');
    plot.events.touchend({targetTouches:[]});
  };
  const edit=value=>{
    const input=r.input('[data-purchase-exec]');r.type(input,value);r.ctx.document.activeElement=input;
    input.blur=()=>{r.ctx.document.activeElement=null;input.onchange();};
  };
  const before=dates();let writes=0;r.store.saveSection=()=>writes++;
  edit('8050');action(false,true);
  assert.equal(writes,1);assert.equal(r.item.buyPlan.stages[0].execPrice,8050);
  const moved=dates();assert.notEqual(moved,before);r.render();assert.equal(dates(),moved);
  edit('0');action(true);assert.equal(writes,1);assert.equal(dates(),moved);
  r.element('linkDialog').open=true;action(true);assert.equal(writes,1);assert.equal(dates(),moved);
});

test('체결가 편집을 끝내는 터치로 가격 차트의 봉 단위를 바꾼다',()=>{
  const r=setup({manual:true});r.chartSource(sampleChart(r.item.ticker));completePriceChartPlan(r);
  tapFocusedPurchaseEdit(r,r.input('[data-chart-unit=weekly]'),'[data-purchase-exec]',8100);
  assert.equal(r.item.buyPlan.stages[0].execPrice,8100);
  assert.equal(r.input('[data-chart-unit=weekly]').getAttribute('aria-pressed'),'true');
  assert.match(r.chartPart('marks').innerHTML,/price-chart-candle/);
});
test('계좌 상자: 연결 대상이 있으면 라벨 없이 금액부터, 없으면 기존 안내를 유지한다',()=>{
  const r=setup();assert.match(r.html(),/<button class="bp-acc-sum bp-acc-toggle"[^>]*><span class="sr-only">[^<]+<\/span><span class="bp-acc-value"><b>/);
  // 자산에 있는 계획은 자기 계좌도 연결 대상이다. 대상이 비어 있는 방어 분기를 따로 재현한다.
  r.ctx.purchaseTargets=()=>[];r.render();
  assert.match(r.html(),/<button class="bp-acc-sum bp-acc-toggle"[^>]*><span class="sr-only">연결 계좌 및 설정<\/span><b>연결된 계좌 없음<\/b><\/button>/);
});
const curveAverage=r=>Number(r.html().match(/(?:>최종 |최종 평단\(보유 포함\) <b>)[₩$]([\d.]+)/)?.[1]);
const curveTipAverage=r=>Number(r.html().match(/class="bp-tip[^"]*"[^>]*><b>[^<]+<\/b><span>[₩$]([\d.]+)/)?.[1]);
test('같은 누적 원장의 단번·교차 매수는 최초 시각 기준 추정으로만 표시한다',()=>{
  function run(interleaved,crossDay){
    const r=setup({manual:true,currency:'USD',price:120,fx:1000});
    Object.assign(r.item,{shares:1,averagePrice:100});
    r.item.buyPlan.stages=[{id:'first',price:100,shares:2,amount:20,tradeCurrency:'USD'},{id:'second',price:130,shares:1,amount:13,tradeCurrency:'USD'},{id:'waiting',price:150,shares:1,amount:15}];
    r.item.buyPlan.notify={stages:true};
    let now;
    r.ctx.Date=class extends Date{
      constructor(...args){super(...(args.length?args:[now]));}
      static now(){return now;}
    };
    const fill=(hour,round,shares)=>{
      now=Date.parse(`2026-01-${crossDay?hour:'02'}T${hour}:00:00Z`);
      r.render();r.change(`[data-purchase-shares][data-stage="${round}"]`,shares);
      return r.item.averagePrice;
    };
    assert.equal(fill(13,0,interleaved?1:2),100);
    assert.equal(fill(14,1,1),interleaved?110:107.5);
    if(interleaved)assert.equal(fill(15,0,2),107.5);
    const saved=JSON.stringify(r.doc),rules=JSON.stringify(r.rules()),ledger=JSON.stringify(r.doc.allocation.trades);
    assert.equal(missingHistory(r),false);
    assert.equal(historyGroups(r).filter(p=>p.estimated).length,2);
    const start=Number(r.html().match(/<path d="M([\d.]+)[^"]+" class="bp-avg"/)?.[1]);
    const basis=r.html().match(/<path d="([^"]+)" class="bp-line"/)[1].match(/-?[\d.]+/g).map(Number);
    assert.equal(start,basis[0],'점선은 첫 완료값부터 이어진다');
    assert.equal(curveAverage(r),116);
    assert.equal(curveTipAverage(r),107.5);
    for(const i of [0,1]){
      r.input(`[data-curve-pick="${i}"]`).onclick();
      assert.match(r.html(),i===0?/<span>\$100<\/span>/:/<span>\$107\.5<\/span>/);
    }
    r.input('[data-curve-pick="2"]').onclick();assert.equal(curveTipAverage(r),116);
    assert.equal(JSON.stringify(r.doc),saved);assert.equal(JSON.stringify(r.rules()),rules);
    return ledger;
  }
  for(const crossDay of [false,true])assert.equal(run(true,crossDay),run(false,crossDay),'같은 날과 서로 다른 날 모두 원장으로 완료 순서를 구분할 수 없다');
});

test('보유 포함 예상 평단: 계획 전 보유와 이미 반영한 완료 회차는 포함하고 완료분을 다시 더하지 않는다',()=>{
  const r=setup({manual:true,price:12000});
  Object.assign(r.item,{shares:12,averagePrice:9500});
  r.item.buyPlan.stages=[
    {id:'older',price:6000,execPrice:6000,shares:2,actual:1.2,done:true},
    {id:'first',price:9000,shares:2,actual:1.8,done:true},
    {id:'next',price:12000,shares:3,amount:3.6}
  ];r.doc.allocation.trades={
    'buy:a:older':{at:'2026-01-01T10:00:00Z',price:6000,items:[{id:'a',shares:2}]},
    'buy:a:first':{at:'2026-01-02T10:00:00Z',price:9000,items:[{id:'a',shares:2}]}
  };r.item.buyPlan.notify={stages:true};r.render();
  const saved=JSON.stringify(r.doc),rules=JSON.stringify(r.rules());
  assert.equal(curveAverage(r),10000,'12주×9500원 + 3주×12000원, 완료 회차 금액·수량을 별도로 더하지 않음');
  for(const i of [0,1]){r.input(`[data-curve-pick="${i}"]`).onclick();assert.ok(Number.isNaN(curveTipAverage(r)));}
  assert.doesNotMatch(r.html(),/r="2\.6" class="bp-avg-dot"/);
  assert.equal(missingHistory(r),true);
  r.input('[data-curve-pick="2"]').onclick();assert.equal(curveTipAverage(r),10000);
  assert.equal(JSON.stringify(r.doc),saved);assert.equal(JSON.stringify(r.rules()),rules);
});

test('재구성할 수 없으면 지난 점·칩 평단만 숨기고 현재와 남은 회차 계산은 유지한다',()=>{
  const r=setup({manual:true,price:11000});
  Object.assign(r.item,{shares:10,averagePrice:9000});
  r.item.buyPlan.stages=[
    {id:'first',price:6000,shares:2,actual:1.2,done:true},
    {id:'next',price:12000,shares:5,amount:6}
  ];
  const check=()=>{
    r.render();assert.equal(missingHistory(r),true);
    assert.equal(curveTipAverage(r),9000);assert.equal(curveAverage(r),10000);
    assert.match(r.html(),/class="bp-avg"/);assert.doesNotMatch(r.html(),/r="2\.6" class="bp-avg-dot"/);
    const chip=r.input('[data-curve-pick="0"]');chip.onclick();assert.ok(Number.isNaN(curveTipAverage(r)));r.input('[data-curve-pick="0"]').onclick();
  };
  const rec={at:'2026-01-02T12:00:00Z',price:6000,items:[{id:'a',shares:10}]};
  r.doc.allocation.trades={'buy:a:first':rec};check();
  rec.items[0].shares=2;rec.at='';check();
  rec.at='2026-01-02T12:00:00';check();
  rec.at='2026-02-30T12:00:00Z';check();
  rec.at='2026-01-02T12:00:00Z';rec.price=null;check();
  rec.price=6000;rec.items[0].shares=null;check();
  rec.items[0].shares=2;rec.currency='USD';check();
  delete rec.currency;check();
});

for(const currency of ['KRW','USD'])test(`동일 종목 직접 입력의 남은 수량은 예전 예정액·환율로 다시 추정하지 않는다 (${currency})`,()=>{
  const usd=currency==='USD',r=setup({manual:true,currency,fx:1000,price:usd?110:11000});
  Object.assign(r.item,{shares:10,averagePrice:usd?100:8000});
  r.item.buyPlan.stages=usd?[{id:'first',price:100,shares:2,amount:26},{id:'next',price:120,shares:2,amount:31.2}]
    :[{id:'first',price:10000,shares:4,amount:10},{id:'next',price:12000,shares:4,amount:4.8}];
  r.render();
  assert.equal(curveAverage(r),usd?102.85:9333);
  assert.match(r.html(),usd?/남은 <b>4주<\/b>/:/남은 <b>8주<\/b>/);
});

test('곡선 평단만 원·센트 아래를 절삭하고 정확한 단위 경계는 보존한다',()=>{
  for(const [currency,price,unrounded,shown] of [['KRW',9000,8000.99,8000],['KRW',8000,7999.999999999999,7999],['USD',120,100.129,100.12],['USD',120,100.12,100.12],['USD',120,100.18,100.18],['USD',100.12,100.11999999999998,100.11],['USD',0.009,0.009,0]]){
    const r=setup({manual:true,currency,price,fx:1000});
    r.item.averagePrice=unrounded;
    const stages=r.item.buyPlan.stages=[
      {id:'first',price,shares:1,actual:1,done:true},{id:'next',price:price+1,shares:1,actual:1,done:true}
    ];
    r.render();const saved=JSON.stringify(r.doc);
    assert.equal(curveTipAverage(r),shown);assert.equal(curveAverage(r),shown);
    assert.equal(r.item.averagePrice,unrounded);assert.equal(stages[0].price,price);
    assert.equal(JSON.stringify(r.doc),saved,'표시 계산은 원장의 정밀도를 변경하지 않는다');
  }
});

test('동일 코드 여러 계좌의 정확한 센트 평단이 수익률 역산 오차로 한 센트 낮아지지 않는다',()=>{
  const r=setup({manual:true,currency:'USD',price:120,fx:1000});
  Object.assign(r.item,{shares:5,averagePrice:100.15});
  r.doc.allocation.groups[0].items.push({id:'b',ticker:'AAA',name:'가상 둘째 계좌',shares:5,averagePrice:100.21});
  r.item.buyPlan.stages=[{id:'first',price:100,shares:1,actual:10,done:true},{id:'next',price:105,shares:1,actual:10.5,done:true}];
  r.doc.allocation.trades={
    'buy:a:first':{at:'2026-01-01T12:00:00Z',price:100,items:[{id:'a',shares:1}]},
    'buy:a:next':{at:'2026-01-02T12:00:00Z',price:105,items:[{id:'a',shares:1}]}
  };
  r.render();assert.equal(curveTipAverage(r),100.18);assert.equal(curveAverage(r),100.18);
  r.input('[data-curve-pick="1"]').onclick();assert.ok(Number.isNaN(curveTipAverage(r)));
});

test('곡선의 현재·최종 평단은 가중 합산의 정확한 센트 경계만 보존한다',()=>{
  for(const [second,shown] of [[100.07,100.04],[100.06999999999998,100.03]]){
    const r=setup({manual:true,currency:'USD',price:120,fx:1000});
    Object.assign(r.item,{shares:1,averagePrice:100.01});
    r.doc.allocation.groups[0].items.push({id:'b',ticker:'AAA',name:'가상 둘째 계좌',shares:1,averagePrice:second});
    r.item.buyPlan.stages=[{id:'first',price:100,shares:1,actual:10,done:true},{id:'next',price:105,shares:1,actual:10.5,done:true}];
    const saved=JSON.stringify(r.doc);r.render();
    assert.equal(curveTipAverage(r),shown);assert.equal(curveAverage(r),shown);
    assert.match(r.html(),new RegExp('최종 (?:평단\\(보유 포함\\) <b>)?\\$'+shown.toFixed(2).replace('.','\\.')));
    assert.equal(JSON.stringify(r.doc),saved);
  }
});

test('곡선 예정 회차의 잔량 평단은 원·센트 근소한 미달과 정확한 경계를 구분한다',()=>{
  for(const [currency,market,avg,basis,next,shown] of [
    ['USD',120,100.01,100.07,100.04,100.04],
    ['USD',120,100.01,100.06999999999998,100.04,100.03],
    ['KRW',10000,7999.1,8000.9,8000,8000],
    ['KRW',10000,7999.1,8000.899999999999,8000,7999]
  ]){
    const r=setup({manual:true,currency,price:market,fx:1473.83});
    Object.assign(r.item,{shares:1,averagePrice:avg});
    r.item.buyPlan.stages=[{id:'first',price:basis,shares:1},{id:'next',price:next,shares:1}];
    r.render();assert.equal(curveAverage(r),shown);
    r.input('[data-curve-pick="0"]').onclick();assert.equal(curveTipAverage(r),shown);
  }
});

test('곡선 환산 현재·예정 평단도 정확한 센트만 보존하고 과거는 추정하지 않는다',()=>{
  for(const [avg,shown] of [[10004,100.04],[10003.999999999998,100.03]]){
    const r=setup({manual:true,currency:'USD',price:120,tracking:true,trackingPrice:12000,fx:1000});
    Object.assign(r.item,{shares:10,averagePrice:avg});
    r.item.buyPlan.stages=[{id:'first',price:100.04,shares:2,actual:2,done:true},{id:'next',price:100.04,amount:1.2}];
    r.doc.allocation.trades={'buy:a:first':{at:'2026-01-01T12:00:00Z',price:100.04,items:[{id:'a',shares:2,converted:true,execPrice:10000}]}};
    r.render();assert.equal(curveTipAverage(r),shown);assert.equal(curveAverage(r),shown);
    r.input('[data-curve-pick="0"]').onclick();assert.ok(Number.isNaN(curveTipAverage(r)));
  }
});

test('옛 추적 ETF 부분 체결의 표시와 좌표는 같은 저장 잔량 예산을 쓴다',()=>{
  const r=setup({manual:true,currency:'USD',price:120,tracking:true,trackingPrice:20000,fx:1000});
  Object.assign(r.item,{shares:10,averagePrice:18000});
  r.item.buyPlan.stages=[
    {id:'first',price:100,plannedShares:10,amount:10,partial:true,tradeTicker:'222222',tradeCurrency:'KRW',tradePrice:20000},
    {id:'next',price:120,amount:4}
  ];
  r.doc.allocation.trades={'buy:a:first':{at:'2026-01-02T12:00:00Z',qty:4,value:4,price:100,items:[{id:'a',shares:4,converted:true}]}};
  r.render();
  assert.equal(curveAverage(r),106.66,'옛 직접 기록은 실제액과 원본 체결수량이 없으면 기존 저장 예정액으로 잔량 예산을 계산');
  assert.match(r.html(),/<path d="[^"]+62\.7" class="bp-avg"/);
  r.item.buyPlan.stages[0].shares=4;
  r.render();assert.equal(curveAverage(r),107.69);
  assert.match(r.html(),/<path d="[^"]+59\.5" class="bp-avg"/);
});

test('동일 종목만 수량으로 더하고 다른 ETF 회차의 실행 예정액 환산은 유지한다',()=>{
  const r=setup({currency:'USD',manual:true,tracking:true,trackingPrice:20000,fx:1000,price:120});
  Object.assign(r.item,{shares:10,averagePrice:18000});
  r.item.buyPlan.stages=[
    {id:'first',price:100,shares:2,plannedShares:5,actual:26,amount:65,partial:true,tradeTicker:'AAA',tradeCurrency:'USD',tradePrice:100},
    {id:'next',price:120,amount:25}
  ];r.render();
  assert.equal(curveAverage(r),108);
  assert.doesNotMatch(r.html(),/환산 (?:\$|최종 평단)/);
});

test('옛 추적 ETF 부분 체결에서 실제 코드 누락을 같은 종목의 주수로 읽지 않는다',()=>{
  const r=setup({currency:'USD',manual:true,tracking:true,trackingPrice:20000,fx:1000,price:120});
  Object.assign(r.item,{shares:10,averagePrice:18000});
  r.item.buyPlan.stages=[
    {id:'first',price:100,shares:2,plannedShares:5,actual:4,amount:10,partial:true},
    {id:'next',price:120,amount:4}
  ];
  const row={id:'a',shares:2,converted:true};
  r.doc.allocation.trades={'buy:a:first':{qty:2,value:4,price:20000,items:[row]}};
  const verify=()=>{r.render();assert.equal(curveAverage(r),107.69);};
  verify();
  delete row.converted;verify(); // 명시적인 대상 계좌의 실제 ETF가 다르다.
  r.item.buyPlan.stages[0].tradeTicker='222222';verify();
});

test('돌파 부분 체결의 같은 코드 잔여 수량과 기준가가 예정액과 달라도 그대로 더한다',()=>{
  const r=setup({currency:'USD',budget:150,fx:1000,price:100,end:120,ma:{'25선':100}});
  r.item.averagePrice=80;
  r.item.buyPlan.buys={'25선:0':{actual:26,price:100,plannedShares:5,plannedActual:65,shares:2},end:{actual:120,price:120,shares:10,plannedShares:10}};
  r.render();
  assert.equal(curveAverage(r),84.61,'10주×80달러에 3주×100달러만 더한다');
});

test('계획 전 보유를 포함한 각 예상 평단의 숫자·정확 분수와 실제 SVG 점선 좌표가 일치한다',()=>{
  let avg;
  const r=setup({manual:true,price:11000,inspectAverage:value=>{avg=value;},seed(_doc,it){
    Object.assign(it,{shares:10,averagePrice:8000});
    it.buyPlan.stages=[{id:'first',price:10000,shares:4,amount:4},{id:'next',price:12000,shares:5,amount:6}];
  }});
  // 8만원/10주에 4만원/4주, 이어서 6만원/5주. 계산 값은 표시용 원 단위 절삭 전 값이다.
  assert.equal(avg.now,8000);
  assert.deepEqual(Array.from(avg.at),[120000/14,180000/19]);
  assert.equal(avg.end,180000/19);
  assert.deepEqual(Array.from(avg.exact.at,pair=>Array.from(pair)),[[60000n,7n],[180000n,19n]]);
  assert.deepEqual(Array.from(avg.exact.end),[180000n,19n]);
  const d=r.html().match(/<path d="([^"]+)" class="bp-avg"/)[1];
  const points=d.split(/(?=[MC])/).map(segment=>segment.match(/-?[\d.]+/g).slice(-2).map(Number));
  // 폭 325에서 현재/두 회차 X는 12/24/301. 8,000~12,000을 Y=83~22로 선형 대응한 값.
  assert.deepEqual(points,[[12,83],[24,74.3],[301,60.5]]);
  assert.equal(curveAverage(r),9473);
});

test('보유가 명시적 0주인 첫 계획은 옛 평균가·금액을 쓰지 않고 남은 회차만 더한다',()=>{
  const r=setup({manual:true,price:11000});
  Object.assign(r.item,{shares:0,averagePrice:5000,amount:20});
  r.item.buyPlan.stages=[{id:'first',price:10000,shares:4,amount:4},{id:'next',price:12000,shares:6,amount:7.2}];
  r.render();assert.equal(curveAverage(r),11200);assert.match(r.html(),/class="bp-avg"/);
});

test('부분 체결 예상 평단은 실제 보유에 들어간 수량을 빼고 남은 몫만 더한다',()=>{
  const r=setup({manual:true,price:10000});
  Object.assign(r.item,{shares:10,averagePrice:8000});
  r.item.buyPlan.stages=[
    {id:'first',price:10000,shares:4,plannedShares:10,amount:10,actual:4,partial:true},
    {id:'next',price:12000,shares:4,amount:4.8}
  ];r.render();assert.equal(curveAverage(r),9400);
  r.input('[data-curve-pick="0"]').onclick();assert.equal(curveTipAverage(r),8750);
  delete r.item.buyPlan.stages[0].actual;r.render();assert.equal(curveAverage(r),9400,'예전 부분 체결에 실제액이 없을 때 총 예정액을 체결액으로 보지 않음');
  delete r.item.buyPlan.stages[0].plannedShares;r.render();
  assert.match(r.ctx.forecastReason,/남은 회차의 수량 또는 예상 금액을 확인/);
  assert.doesNotMatch(r.html(),/class="bp-avg"|4주 체결, 0주 남음/,'실제액·계획 수량이 모두 없으면 체결 수량을 목표량으로 추정하지 않음');
});

test('원화 추적 ETF와 달러 계좌를 합친 평단은 완료 캔들과 같은 환산 기준을 쓴다',()=>{
  const r=setup({currency:'USD',manual:true,tracking:true,trackingPrice:20000,fx:1000,price:120});
  Object.assign(r.item,{shares:10,averagePrice:18000});
  r.doc.allocation.groups[0].items.push({id:'usd',ticker:'AAA',name:'가상 달러 계좌',shares:2,averagePrice:100});
  r.item.buyPlan.stages=[{id:'first',price:100,actual:18,done:true},{id:'next',price:120,amount:25}];
  r.render();
  assert.equal(curveTipAverage(r),103.63,'원화 추적 ETF와 달러 보유의 합산 수익률을 역산');
  assert.equal(curveAverage(r),109.41,'실제 예상액 24만원을 달러 기준가와 같은 단위로 반영');
  assert.doesNotMatch(r.html(),/환산 (?:\$|최종 평단)/);
  r.item.buyPlan.stages[1].done=true;r.render();assert.equal(curveAverage(r),103.63);
  r.ctx.plannerPurchaseQuoteState=()=>'same';
  r.chartSource({purchaseCharts:{AAA:{daily:['2026-01-01,115,120,110,115,','2026-01-02,115,121,110,120,']}}});r.render();
  assert.equal(r.chartPart('average-name').textContent,'평단 103,636원');
});

test('보유 합산에서 한 계좌라도 빠지거나 회차 가격·시세·환율이 없으면 이유를 계산하되 선과 안내는 숨긴다',()=>{
  const r=setup({currency:'USD',manual:true,fx:1000,price:120});
  Object.assign(r.item,{shares:10,averagePrice:100});
  const other={id:'other',ticker:'AAA',name:'가상 둘째 계좌',shares:4};
  r.doc.allocation.groups[0].items.push(other);
  r.item.buyPlan.stages=[{id:'first',price:100,shares:2,amount:20},{id:'next',price:120,shares:2,amount:24}];
  const blocked=message=>{r.render();assert.doesNotMatch(r.html(),/class="bp-avg"|지난 평단 ·|예상 평단 ·/);assert.match(r.ctx.forecastReason,message);};
  blocked(/연결 계좌의 평균매수가/);
  Object.assign(other,{shares:null,amount:12,averagePrice:100});blocked(/연결 계좌의 보유 수량/);
  other.shares=4;r.render();assert.match(r.html(),/class="bp-avg"/);
  r.prices.fx.close=null;blocked(/원\/달러 환율/);
  r.prices.fx.close=1000;
  const quote=r.prices.stocks.AAA;delete r.prices.stocks.AAA;blocked(/연결 계좌의 현재 시세/);
  r.prices.stocks.AAA=quote;
  r.item.buyPlan.stages.push({id:'last',price:130,shares:2,amount:26}); // 두 기준가 점은 남겨 곡선의 오류 안내를 확인한다.
  r.item.buyPlan.stages[1].price=null;blocked(/남은 회차의 기준가/);
});

test('옛 돌파 완료 회차에 수량만 보충하면 금액·기준가를 보존하고 평단선을 복구한다',()=>{
  const r=setup({currency:'USD',price:100,budget:80,end:100,ma:{'25선':80},fx:1300});
  r.item.averagePrice=88;
  const old={actual:8.9,price:100};
  r.item.buyPlan.buys={'25선:0':{actual:20,price:80,shares:2},end:{...old}};
  r.render();
  assert.deepEqual(r.item.buyPlan.buys.end,old,'열기만 하면 기록 불변');
  const input='[data-purchase-buy-shares][data-key="end"]';
  assert.equal(r.input(input).value,'');
  let saved=0;r.store.saveSection=()=>saved++;
  assert.doesNotThrow(()=>r.change(input,3));
  const b=r.item.buyPlan.buys.end;
  assert.deepEqual(JSON.parse(JSON.stringify(b)),{...old,shares:3,plannedShares:3,plannedActual:8.9,next:null});
  assert.equal(saved,1);
  assert.equal(r.item.shares,10);assert.equal(r.doc.allocation.trades,undefined);
  assert.match(r.html(),/class="bp-avg-dot"/);
  assert.doesNotMatch(r.html(),/체결 수량을 입력/);
});

for(const [partial,planned] of [[false,null],[false,8],[true,8]])test(`옛 직접 입력 ${partial?'부분 체결':'완료 회차'}(계획 ${planned??'미기록'})의 금액·기준가를 보존하며 수량을 보충한다`,()=>{
  const r=setup({currency:'USD',manual:true,fx:1300,price:130});
  r.item.averagePrice=88;
  const old={id:'first',price:100,amount:8.9,actual:3.75,...(planned===null?{}:{plannedShares:planned}),...(partial?{partial:true}:{done:true})};
  r.item.buyPlan.stages=[{...old},{id:'next',price:120,shares:3,amount:46.8}];r.item.buyPlan.notify={stages:true};r.render();
  const rules=JSON.stringify(r.rules());
  assert.deepEqual(r.item.buyPlan.stages[0],old);
  if(partial){assert.match(r.html(),/체결 수량을 입력/);assert.doesNotMatch(r.html(),/class="bp-avg"/);}
  else assert.match(r.html(),/class="bp-avg"/,'완료 회차의 미기록 수량을 보유와 이중으로 요구하지 않음');
  r.change('[data-purchase-shares][data-stage="0"]',3);
  assert.deepEqual(r.item.buyPlan.stages[0],{...old,shares:3});
  assert.equal(JSON.stringify(r.rules()),rules,'옛 완료 회차를 미완료·알림 대상으로 되돌리지 않음');
  assert.equal(r.item.shares,10);assert.equal(r.doc.allocation.trades,undefined);
  assert.match(r.html(),/class="bp-avg"/);
});
test('옛 직접 부분 체결에 수량만 보충할 때 예정액을 체결액으로 저장하지 않는다',()=>{
  const r=setup({manual:true,price:11000});
  Object.assign(r.item,{shares:10,averagePrice:8000});
  const old={id:'first',price:10000,plannedShares:10,amount:10,partial:true};
  r.item.buyPlan.stages=[{...old},{id:'next',price:12000,shares:4,amount:4.8}];r.render();
  r.change('[data-purchase-shares][data-stage="0"]',4);
  assert.deepEqual(r.item.buyPlan.stages[0],{...old,shares:4});
  assert.equal(r.item.shares,10);assert.equal(r.doc.allocation.trades,undefined);
  const path=r.html().match(/<path d="([^"]+)" class="bp-avg"/)[1].match(/[+-]?[\d.]+/g).map(Number).filter((_,i)=>!(i%2));
  assert.ok(path.every((x,i)=>!i||x>=path[i-1]),'좁은 현재점과 첫 잔량 사이에서 점선이 뒤로 감기지 않음');
  assert.equal(curveAverage(r),9400,'남은 6주에 예정액 6만원만 더한다');
  r.change('[data-purchase-shares][data-stage="0"]',5);
  assert.deepEqual(r.item.buyPlan.stages[0],{...old,shares:5},'반복 정정에도 예정액에서 실제액을 유추하지 않음');
  assert.equal(curveAverage(r),9368);
});

test('실제액을 아는 옛 완료 회차는 수량을 거듭 보충해도 실제액·완료·알림·보유를 유지한다',()=>{
  const r=setup({manual:true,price:11000});r.item.averagePrice=8000;
  const old={id:'first',price:10000,plannedShares:10,amount:10,actual:4,done:true};
  r.item.buyPlan.stages=[{...old},{id:'next',price:12000,shares:4,amount:4.8}];r.item.buyPlan.notify={stages:true};
  r.render();const rules=JSON.stringify(r.rules()),input='[data-purchase-shares][data-stage="0"]';
  for(const shares of [4,5,3]){
    r.change(input,shares);assert.deepEqual(r.item.buyPlan.stages[0],{...old,shares});
    assert.equal(r.item.shares,10);assert.equal(r.item.averagePrice,8000);
    assert.equal(r.doc.allocation.trades,undefined);assert.equal(JSON.stringify(r.rules()),rules);
  }
  r.change(input,0);assert.equal(r.item.buyPlan.stages[0].done,undefined,'명시적 0은 기존 취소');
  assert.ok(r.rules().some(rule=>rule.id==='trade:buy:a:first'));
});

test('옛 돌파 완료 회차의 반복 수량 정정에서 연결되지 않은 금액 원장을 그대로 둔다',()=>{
  const r=setup({price:10500,budget:100,end:12000,ma:{'25선':9000}});r.item.averagePrice=8000;
  r.item.buyPlan.buys={end:{price:12000,actual:9}};r.item.buyPlan.notify={stages:true};
  r.doc.allocation.trades={'buy:a:end':{qty:null,value:9,price:12000,items:[{id:'a',amount:9}]}};
  r.render();const rules=JSON.stringify(r.rules()),ledger=JSON.stringify(r.doc.allocation.trades);
  for(const n of [3,2,4]){
    const input='[data-purchase-buy-shares][data-key="end"]';
    assert.equal(r.input(input).attrs.max,undefined,'수량만 보충한 완료 회차의 수량으로 다음 정정을 제한하지 않음');
    r.change(input,n);
    assert.deepEqual(JSON.parse(JSON.stringify(r.item.buyPlan.buys.end)),{price:12000,actual:9,shares:n,plannedShares:n,plannedActual:9,next:null});
    assert.equal(JSON.stringify(r.doc.allocation.trades),ledger);assert.equal(JSON.stringify(r.rules()),rules);
    assert.equal(r.item.shares,10);
  }
});

test('계획 상한이 없는 옛 완료 회차는 나중의 수량까지 상한을 만들지 않는다',()=>{
  const r=setup({manual:true,price:11000});
  const old={id:'first',price:10000,actual:4,done:true};
  r.item.buyPlan.stages=[{...old},{id:'next',price:12000,shares:4,amount:4.8}];r.item.buyPlan.notify={stages:true};
  const input='[data-purchase-shares][data-stage="0"]';r.render();const rules=JSON.stringify(r.rules());
  for(const shares of [4,5,3,6]){
    assert.equal(r.input(input).attrs.max,undefined);
    r.change(input,shares);assert.deepEqual(r.item.buyPlan.stages[0],{...old,shares});
    assert.equal(JSON.stringify(r.rules()),rules);
    assert.equal(r.item.shares,10);assert.equal(r.doc.allocation.trades,undefined);
  }
});

test('실제액이 없는 옛 완료 회차를 연속으로 고쳐도 완료와 알림 상태를 유지한다',()=>{
  const r=setup({manual:true,price:11000});
  const old={id:'first',price:10000,plannedShares:10,amount:10,done:true};
  r.item.buyPlan.stages=[{...old},{id:'next',price:12000,shares:4,amount:4.8}];r.item.buyPlan.notify={stages:true};r.render();
  const rules=JSON.stringify(r.rules());
  for(const shares of [4,5]){
    r.change('[data-purchase-shares][data-stage="0"]',shares);
    assert.deepEqual(r.item.buyPlan.stages[0],{...old,shares});
    assert.equal(JSON.stringify(r.rules()),rules);
  }
});

test('옛 직접 부분 체결의 연결 수량을 고칠 때 확인된 원장 금액만 사용한다',()=>{
  const r=setup({manual:true,price:11000});
  Object.assign(r.item,{shares:10,averagePrice:8000});
  const old={id:'first',price:10000,shares:4,plannedShares:10,amount:10,partial:true,tradeTargetId:'a'};
  r.item.buyPlan.stages=[{...old},{id:'next',price:12000,shares:4,amount:4.8}];
  const rec={at:'2026-01-02T09:00:00Z',qty:3,value:4,price:10000,items:[{id:'a',shares:4,execPrice:10000}]};
  r.doc.allocation.trades={'buy:a:first':rec};
  const input='[data-purchase-shares][data-stage="0"]';
  r.render();const before=JSON.stringify(r.doc);r.change(input,5);
  assert.equal(JSON.stringify(r.doc),before,'원장의 누적 주수와 다르면 양쪽 보존');
  rec.qty=4;r.render();r.change(input,5);
  assert.equal(r.item.buyPlan.stages[0].actual,5,'회차 전체 예정액 10만원이 아니라 기존 체결 원가 4만원을 비례');
  assert.equal(r.item.shares,11);
  assert.ok(Math.abs(r.item.averagePrice-90000/11)<1e-8);
  assert.equal(r.doc.allocation.trades['buy:a:first'].qty,5);
  assert.equal(r.doc.allocation.trades['buy:a:first'].value,5);
});

test('추적 ETF의 원장 몫이 0주로 내림됐어도 실제 반영 정정 경로를 유지한다',()=>{
  const r=setup({currency:'USD',manual:true,tracking:true,trackingPrice:20000,fx:1000,price:120});
  r.item.buyPlan.stages=[{id:'first',price:100,tradeTicker:'222222',tradePrice:20000,tradeCurrency:'KRW',
    shares:2,plannedShares:5,actual:4,done:true,tradeTargetId:'a'}];
  r.doc.allocation.trades={'buy:a:first':{at:'2026-01-02T10:00:00Z',price:20000,qty:2,value:4,items:[{id:'a',shares:0,converted:true,exact:0.6}]}};
  r.render();r.change('[data-purchase-shares][data-stage="0"]',4);
  const rec=r.doc.allocation.trades['buy:a:first'],row=r.item.buyPlan.stages[0];
  assert.equal(row.actual,8);assert.equal(row.shares,4);assert.equal(row.partial,true);
  assert.equal(r.item.shares,11);assert.equal(rec.qty,4);assert.equal(rec.value,8);assert.equal(rec.items[0].shares,1);
});

test('옛 직접 입력 수량을 보충해도 기존 금액 계좌와 원장의 다른 반영액은 건드리지 않는다',()=>{
  const r=setup({currency:'USD',manual:true,fx:1300,price:130,realStore:true});
  const alloc=r.store.doc.allocation,item=alloc.groups[0].items[0];
  item.amount=12;delete item.shares;
  item.buyPlan.stages=[{id:'first',price:100,actual:3.75,done:true},{id:'next',price:120,shares:3,amount:46.8}];
  alloc.trades={'buy:a:first':{qty:null,price:100,value:5,items:[{id:'a',amount:5}]}};
  const ledger=JSON.stringify(alloc.trades);r.render();
  r.change('[data-purchase-shares][data-stage="0"]',3);
  const saved=JSON.parse(r.storage.get('etf-planner-assets-v1')).allocation,updated=saved.groups[0].items[0];
  assert.deepEqual(updated.buyPlan.stages[0],{id:'first',price:100,actual:3.75,done:true,shares:3});
  assert.equal(updated.amount,12);assert.equal(JSON.stringify(saved.trades),ledger);
});

test('계획 수량 없는 옛 추적 ETF 부분 체결의 실제 수량을 보충해도 목표와 완료 상태를 추정하지 않는다',()=>{
  const r=setup({currency:'USD',manual:true,tracking:true,trackingPrice:18000,fx:1000,price:130});
  const old={id:'first',price:100,actual:8.9,amount:20,tradeTicker:'222222',tradePrice:18000,tradeCurrency:'KRW',partial:true};
  r.item.buyPlan.stages=[{...old},{id:'next',price:120,shares:20,amount:36}];r.item.buyPlan.notify={stages:true};
  r.render();const rules=JSON.stringify(r.rules()),input='[data-purchase-shares][data-stage="0"]';
  assert.equal(r.input(input).attrs.max,undefined,'기준 종목의 금액·환율로 실제 ETF 최대 수량을 짐작하지 않음');
  for(const shares of [5,6,4]){r.change(input,shares);assert.deepEqual(r.item.buyPlan.stages[0],{...old,shares});}
  assert.equal(r.input(input).attrs.max,undefined);assert.equal(JSON.stringify(r.rules()),rules);
  assert.match(r.html(),/남은 수량 미확인/);
  assert.doesNotMatch(r.html(),/남은 예상 ₩0|class="bp-avg"/,'남은 수량·평단은 계속 모르는 상태');
});

test('계좌 상자: 맨 윗줄은 평가액·합산 손익을 보여 주는 펼침 버튼, 펼치면 계좌마다 종목·꼬리표·수량·평가액과 오른쪽 손익, [⇅]일 때만 우선순위 화살표를 보이며 펼침·모드는 저장하지 않는다',()=>{
  const r=setup();r.doc.allocation.groups[0].items.push({id:'b',name:'테스트 종목 (연금저축)',ticker:r.item.ticker,shares:3,averagePrice:9000});r.render();
  const before=JSON.stringify(r.doc),toggle=()=>r.element('purchaseAccountToggle'),list=()=>r.html().split('id="purchaseLinkedHoldings"')[1].split('bp-acc-actions')[0];let writes=0;r.store.saveSection=()=>writes++;
  assert.match(r.html(),/id="purchaseAccountDrawer" hidden>/);assert.equal(toggle().getAttribute('aria-expanded'),'false');assert.doesNotMatch(r.html(),/id="purchaseAccountSort"/,'접혀 있으면 ⇅ 없음');
  assert.match(r.html(),/<div class="bp-acc-main"><button class="bp-acc-sum bp-acc-toggle" type="button" id="purchaseAccountToggle" data-purchase-accounts="[^"]+" aria-expanded="false" aria-controls="purchaseAccountDrawer"[^>]*><span class="sr-only">연결 계좌 및 설정<\/span><span class="bp-acc-value"><b>[^<]+만원<\/b><\/span><span class="bp-acc-sum-r"><span class="bp-acc-sum-pl profit-gain" title="[^"]*보유 2개 중 1개 합산">\+0\.3만원<\/span><small class="profit-gain">\(\+11\.1%\)<\/small><\/span><\/button><\/div>/,'맨 윗줄 한 줄 전체가 펼침 버튼(설정 버튼 없음)');assert.doesNotMatch(r.html(),/>설정 <span|bp-acc-label|bp-acc-chev|>보유<\/small>/,'설정 버튼·보유 라벨·펼침 표시 없음');
  toggle().onclick();assert.match(r.html(),/id="purchaseAccountDrawer">/);assert.equal(toggle().getAttribute('aria-expanded'),'true');assert.equal(r.element('purchaseAccountSort').getAttribute('aria-pressed'),'false');
  assert.match(r.html(),/<button[^>]*id="purchaseAccountToggle"[^>]*><span class="sr-only">연결 계좌 및 설정<\/span>/,'펼쳐도 같은 접근성 이름으로 시작');
  assert.match(list(),/<span class="bp-acc-name">테스트 종목<\/span><span class="bp-acc-tag">연금저축<\/span><\/div><div class="bp-acc-l2">3주 · [^<]+만원<\/div><\/div><div class="bp-acc-ctrl" hidden>[\s\S]*?<\/div><div class="bp-acc-pl"><b class="profit-gain">\+0\.3만원<\/b><small class="profit-gain">\+11\.11%<\/small><\/div>/);
  assert.match(list(),/<div class="bp-acc-pl"><b class="bp-muted">평균매수가 미입력<\/b><\/div>/);assert.doesNotMatch(list(),/평균 /,'계좌 줄에는 평균가 글자를 넣지 않음');
  r.element('purchaseAccountSort').onclick();assert.equal(r.element('purchaseAccountSort').getAttribute('aria-pressed'),'true');
  assert.doesNotMatch(list(),/bp-acc-ctrl" hidden|bp-acc-pl/,'⇅ 모드에서는 손익 대신 화살표');assert.match(r.html(),/맨 위 계좌에 새 회차의 체결을 반영합니다\./);
  r.element('purchaseAccountDeleteToggle').onclick();assert.equal(r.inputs('[data-purchase-account-delete]').length,2);assert.doesNotMatch(r.html(),/id="purchaseAccountSort"/,'삭제 모드에서는 ⇅ 없음');
  r.element('purchaseAccountDeleteToggle').onclick();assert.match(list(),/bp-acc-ctrl" hidden/,'삭제 모드로 넘어가면 순서 바꾸기도 끝남');
  r.element('purchaseAccountSort').onclick();toggle().onclick();assert.match(r.html(),/id="purchaseAccountDrawer" hidden>/);r.element('purchaseAccountToggle').onclick();
  assert.match(list(),/bp-acc-ctrl" hidden/,'접으면 순서 바꾸기도 끝남');
  r.element('purchaseAccountDeleteToggle').onclick();toggle().onclick();r.element('purchaseAccountToggle').onclick();
  assert.equal(r.inputs('[data-purchase-account-delete]').length,0,'접으면 삭제 모드도 끝남');
  assert.equal(JSON.stringify(r.doc),before);assert.equal(writes,0,'펼침·모드는 저장하지 않음');
});
test('계좌 상자: 포커스 설명은 손익 툴팁과 같고 합산할 보유가 없으면 설명 연결도 없다',()=>{
  const r=setup();r.item.averagePrice=9000;
  r.doc.allocation.groups[0].items.push({id:'b',name:'테스트 종목 (연금저축)',ticker:r.item.ticker,shares:3});r.render();
  const toggle=()=>r.element('purchaseAccountToggle'),tip='평균매수가·수량·현재가가 있는 보유 2개 중 1개 합산';
  const assertDescription=()=>{
    assert.equal(toggle().getAttribute('aria-describedby'),'purchaseAccountProfitDescription');
    assert.equal(r.html().match(/id="purchaseAccountProfitDescription">([^<]+)<\/p>/)?.[1],tip);
    assert.equal(r.html().match(/class="bp-acc-sum-pl[^"]*" title="([^"]+)"/)?.[1],tip);
  };
  assertDescription();toggle().onclick();assertDescription();
  delete r.item.averagePrice;r.render();
  assert.equal(toggle().getAttribute('aria-describedby'),null);
  assert.doesNotMatch(r.html(),/purchaseAccountProfitDescription|bp-acc-sum-pl/);
});
test('메모는 계좌 · 설정 펼침 안의 한 줄로 첫 줄만 보이고 [편집 ›]에서 그 자리에서 고쳐 저장하며, 취소는 저장하지 않는다',()=>{
  const r=setup();r.item.buyPlan.note='<첫> 줄\n둘째 줄';r.render();let writes=0;const save=r.store.saveSection;r.store.saveSection=x=>{writes++;return save(x);};
  assert.match(r.html(),/<span class="bp-memo-text">메모: &lt;첫&gt; 줄<\/span>/,'첫 줄만, 이스케이프');assert.match(r.html(),/id="purchaseMemoEditor" hidden>/);
  r.element('purchaseMemoEdit').onclick();assert.match(r.html(),/<div class="bp-memo" hidden>/);assert.match(r.html(),/id="purchaseAccountDrawer">/,'편집하면 펼침도 열림');
  r.element('purchaseMemo').value='바뀐 메모';r.element('purchaseMemoCancel').onclick();assert.equal(writes,0);assert.equal(r.item.buyPlan.note,'<첫> 줄\n둘째 줄','취소는 저장하지 않음');
  r.element('purchaseMemoEdit').onclick();r.element('purchaseMemo').value='바뀐 메모';r.element('savePurchaseNote').onclick();
  assert.equal(r.item.buyPlan.note,'바뀐 메모');assert.equal(writes,1);assert.match(r.html(),/<span class="bp-memo-text">메모: 바뀐 메모<\/span>/);assert.match(r.html(),/id="purchaseMemoEditor" hidden>/,'저장하면 닫힘');
  r.element('purchaseMemoEdit').onclick();r.element('purchaseMemo').value='  ';r.element('savePurchaseNote').onclick();assert.equal(Object.hasOwn(r.item.buyPlan,'note'),false,'비우면 필드를 지움');
});
test('분할매수 접기: 확인한 완료가 한 줄만 있어도 펼칠 수 있고 편집 대기는 접힘 밖에 남는다',()=>{
  const r=setup({manual:true});
  const fold=()=>r.input('[data-purchase-fold]');
  assert.equal(fold().disabled,true,'완료 0회');
  r.change('[data-purchase-done]',true);
  assert.equal(fold().disabled,true,'미확인 완료 1회');
  assert.equal(r.item.buyPlan.stages[0].execPending,true);
  assert.doesNotMatch(r.html(),/completed-fold-empty/,'미확인 줄이 보이는 동안 빈 본문 안내 없음');
  r.input('[data-purchase-exec-confirm]').onclick();
  assert.equal(Object.hasOwn(r.item.buyPlan.stages[0],'execPending'),false);
  assert.equal(fold().disabled,false,'접혀 있는 완료 1회');
  assert.equal(fold().getAttribute('aria-expanded'),'false');
  assert.match(r.html(),/<p class="completed-fold-empty">모든 회차의 매수가 완료되었습니다\.<\/p><\/div>/);
  assert.match(r.html(),/<div class="status done">체결<\/div>/);
  const before=JSON.stringify(r.doc);
  fold().querySelector=()=>({});fold().onclick();r.render();
  assert.equal(fold().getAttribute('aria-expanded'),'true');
  assert.equal(JSON.stringify(r.doc),before,'펼침의 저장 없음');
  r.change('[data-purchase-done]',false);
  assert.equal(fold().disabled,true);
  assert.equal(fold().getAttribute('aria-expanded'),'false');
});

test('분할매수 전 회차가 완료된 옛 기록: 접힌 본문에는 완료 안내만 있고 새 확인 기록을 만들지 않는다',()=>{
  const r=setup({manual:true,seed(_doc,it){
    it.buyPlan.stages=Array.from({length:36},(_,i)=>({id:`old-${i}`,done:true,price:10000,shares:1,actual:1}));
  }});
  const before=JSON.stringify(r.doc),fold=r.input('[data-purchase-fold]');
  assert.equal(fold.disabled,false);
  assert.match(r.html(),/class="purchase-table hide-completed/);
  assert.match(r.html(),/<p class="completed-fold-empty">모든 회차의 매수가 완료되었습니다\.<\/p>/);
  assert.equal(r.inputs('[data-purchase-exec-confirm]').length,0);
  assert.match(r.html(),/매수 완료 <b>36 \/ 36회/);
  assert.equal(JSON.stringify(r.doc),before);
});
test('분할매수 예산 미입력: 진행률 대신 예산 입력 대기와 입력 안내를 표시한다',()=>{
  const r=setup({budget:0,end:12000,ma:{'25일선':10000}});
  delete r.item.buyPlan.lines.budget;r.render();
  assert.match(r.html(),/<p class="purchase-fold-wait">예산 입력 대기<\/p>/);
  assert.match(r.html(),/id="purchaseRows"><div class="empty">계획에 매수 금액을 입력하면 회차가 표시됩니다\./);
  assert.equal(r.input('[data-purchase-fold]'),undefined);
  assert.doesNotMatch(r.html(),/매수 완료 <b>0 \/ 0회/);
});
test('분할매수 시세 대기: 회차 시세 대기를 표시하고 기준가가 들어오면 진행률을 표시한다',()=>{
  const r=setup({budget:60,end:null,names:['25일선','32일선']});
  assert.match(r.html(),/<p class="purchase-fold-wait">회차 시세 대기<\/p>/);
  assert.match(r.html(),/id="purchaseRows"><div class="empty">기준가가 준비되면 매수 회차가 표시됩니다\./);
  assert.equal(r.input('[data-purchase-fold]'),undefined);
  assert.doesNotMatch(r.html(),/매수 완료 <b>0 \/ 0회/);
  r.prices.stocks['111111'].ma={'25일선':10000,'32일선':16000};r.render();
  assert.doesNotMatch(r.html(),/purchase-fold-wait/);
  assert.match(r.html(),/매수 완료 <b>0 \/ [1-9]\d*회/);
  assert.equal(r.input('[data-purchase-fold]').disabled,true,'완료 0회에는 비활성화');
});
test('돌파 완료 확인 대기는 연속 체결 모두 표시하고 체결가를 저장한 회차만 접는다',()=>{
  const r=setup({budget:100,end:null,names:['25일선','32일선'],price:20000,ma:{'25일선':10000,'32일선':16000}});
  const keys=r.inputs('[data-purchase-buy]').map(x=>x.dataset.key);
  for(const key of keys)r.change(`[data-purchase-buy][data-key="${key}"]`,true);
  assert.ok(keys.length>1);
  assert.equal(r.inputs('[data-purchase-exec-confirm]').length,keys.length);
  assert.equal(r.input('[data-purchase-fold]').disabled,true);
  for(const key of keys)assert.equal(r.item.buyPlan.buys[key].execPending,true);
  const key=keys[0],x=r.inputs('[data-purchase-exec]').find(e=>e.dataset.key===key);
  x.value='8640';x.onchange();
  assert.equal(r.item.buyPlan.buys[key].execPrice,8640);
  assert.equal(Object.hasOwn(r.item.buyPlan.buys[key],'execPending'),false);
  assert.equal(r.inputs('[data-purchase-exec-confirm]').length,keys.length-1);
  assert.match(r.toasts.at(-1),/^체결가 8,640원 반영/);
  const css='css/purchases.css';
  assert.equal(cssRule(css,'.purchase-table.hide-completed .purchase-row.done:not(.last-done)').display,'none','다른 회차표의 공통 접기');
  assert.equal(cssRule(css,'#purchaseTable.hide-completed .purchase-row.done:not(.exec-pending)').display,'none','완료 회차는 접으면 숨김');
  assert.equal(cssRule(css,'#purchaseTable.hide-completed .purchase-row.done.exec-pending').display,'grid','확인 대기는 공통 숨김을 덮어씀');
  assert.equal(r.input('[data-purchase-fold]').getAttribute('aria-expanded'),'false');
});

for(const kind of ['default','empty'])test(`직접 입력 완료 확인 대기: ${kind}로 저장하면 체결가와 확인 표시를 함께 삭제한다`,()=>{
  const r=setup({manual:true});
  r.change('[data-purchase-shares]',1);
  r.change('[data-purchase-exec]','8390');
  assert.equal(r.item.buyPlan.stages[0].execPending,undefined,'부분 정정은 확인 대기를 만들지 않음');
  r.change('[data-purchase-shares]',8);
  assert.equal(r.item.buyPlan.stages[0].execPrice,8390);
  assert.equal(r.item.buyPlan.stages[0].execPending,true,'앞서 수정해도 잔량 완료는 다시 확인');
  r.change('[data-purchase-exec]',kind==='default'?'10000':'');
  const stage=r.item.buyPlan.stages[0];
  assert.equal(Object.hasOwn(stage,'execPrice'),false);
  assert.equal(Object.hasOwn(stage,'execPending'),false);
  assert.equal(r.inputs('[data-purchase-exec-confirm]').length,0);
  assert.match(r.toasts.at(-1),/^체결가 10,000원 반영/);
});

test('가격 확인: 버튼과 값 변경 없는 Enter는 기존 체결가·완료점·계좌·원장 보존, Escape와 바깥 blur는 미확인 유지',()=>{
  for(const how of ['button','Enter']){
    const r=completionSetup({interactiveFocus:true});
    fillCompletion(r,0,1);
    r.change('[data-purchase-exec][data-stage="0"]','98');
    fillCompletion(r,0,2);
    const x=r.input('[data-purchase-exec][data-stage="0"]'),button=r.input('[data-purchase-exec-confirm]');
    assert.ok(button.getAttribute('aria-label').includes('$98'));
    const current=()=>JSON.parse(JSON.stringify(r.store.doc.allocation)),before=current(),s=before.groups[0].items[0].buyPlan.stages[0];
    assert.ok(s.completionSnapshot);assert.equal(s.execPending,true);assert.equal(s.execPrice,98);
    let starting=x.value,blurs=0;
    const focus=()=>{r.ctx.document.activeElement=x;x.blur=()=>{
      ++blurs;r.ctx.document.activeElement=r.ctx.document.body;
      if(x.value!==starting)x.onchange();
    };};
    focus();x.blur();
    assert.deepEqual(current(),before,'그대로 바깥 blur는 확정되지 않음');
    focus();x.value='97';x.onkeydown({key:'Escape',preventDefault(){},stopPropagation(){}});
    assert.equal(x.value,starting);assert.deepEqual(current(),before);
    focus();
    if(how==='Enter')x.onkeydown({key:'Enter',preventDefault(){}});
    else button.onclick();
    delete s.execPending;const after=current();
    before.savedAt=after.savedAt;
    assert.deepEqual(after,before);
    assert.equal(blurs,3);assert.equal(r.inputs('[data-purchase-exec-confirm]').length,0);
    assert.equal(r.input('[data-purchase-fold]').disabled,false);
  }
});

test('편집한 같은 체결가 칸에서 가격 확인 버튼을 누르면 blur 한 번만 저장한다',()=>{
  let writes=0;
  const r=completionSetup({interactiveFocus:true,snapshotWrites:key=>{if(key===completionAssetKey)writes++;}});
  fillCompletion(r,0,2);
  writes=0;
  const input=r.input('[data-purchase-exec]'),button=r.input('[data-purchase-exec-confirm]');
  input.value='104.25';r.ctx.document.activeElement=input;
  input.blur=()=>{r.ctx.document.activeElement=r.ctx.document.body;input.onchange();};
  button.onclick();
  assert.equal(writes,1);
  assert.equal(snapshotStage(r.store.doc,0).execPrice,104.25);
  assert.equal(Object.hasOwn(snapshotStage(r.store.doc,0),'execPending'),false);
  assert.match(r.toasts.at(-1),/^체결가 \$104\.25 반영/);
});

test('실제 잠금 경로의 저장 실패나 원장 보호 거절 때는 확인 대기가 보존되고 성공 토스트가 없다',()=>{
  let fail=false;
  const r=completionSetup({snapshotWrites:key=>{if(fail&&key===completionAssetKey)throw Error('합성 저장 실패');}});
  fillCompletion(r,0,2);const saved=r.storage.get(completionAssetKey);
  fail=true;r.toasts.length=0;
  r.change('[data-purchase-exec]','104.25');
  assert.equal(r.storage.get(completionAssetKey),saved);
  assert.equal(snapshotStage(r.store.doc,0).execPending,true);
  assert.equal(snapshotStage(r.store.doc,0).execPrice,undefined);
  assert.equal(r.inputs('[data-purchase-exec-confirm]').length,1);
  assert.ok(!r.toasts.some(t=>/^체결가 .* 반영/.test(t)));
  r.input('[data-purchase-exec-confirm]').onclick();
  assert.equal(r.storage.get(completionAssetKey),saved);
  assert.equal(snapshotStage(r.store.doc,0).execPending,true);
  const rejected=setup({manual:true,price:100,manualShares:2,manualAmount:0.02});
  const buy='buy:a:s',cut='cut:example:1',again='rebuy:example:25선:1';
  const reflect=(key,sign,qty,price)=>rejected.link.check({key,ticker:rejected.item.ticker,targetId:rejected.item.id,
      trade:{sign,qty,price,currency:'KRW'},commit:()=>key});
  const at=(key,hour)=>rejected.doc.allocation.trades[key].at=`2026-12-04T${hour}:00:00Z`;
  rejected.item.shares=0;delete rejected.item.averagePrice;rejected.render();
  rejected.change('[data-purchase-shares]',2);at(buy,'09');
  reflect(cut,-1,2,100);at(cut,'10');
  rejected.item.shares=1;delete rejected.item.averagePrice;
  reflect(again,1,1,80);at(again,'11');
  rejected.render();const before=JSON.stringify(rejected.doc);
  assert.equal(rejected.item.buyPlan.stages[0].execPending,true);
  rejected.toasts.length=0;rejected.change('[data-purchase-exec]','75');
  assert.equal(JSON.stringify(rejected.doc),before);
  assert.equal(rejected.inputs('[data-purchase-exec-confirm]').length,1);
  assert.ok(!rejected.toasts.some(t=>/^체결가 .* 반영/.test(t)));
});

test('완료 취소·일부 취소는 확인 대기를 지우고, 옛 완료의 수량 보충은 만들지 않는다',()=>{
  for(const manual of [false,true]){
    const r=setup({manual}),done=manual?'[data-purchase-done]':'[data-purchase-buy]',qty=manual?'[data-purchase-shares]':'[data-purchase-buy-shares]';
    const fill=()=>manual?r.item.buyPlan.stages[0]:r.item.buyPlan.buys?.end;
    r.change(done,true);assert.equal(fill().execPending,true);
    r.change(qty,1);assert.equal(Object.hasOwn(fill(),'execPending'),false);
    r.change(done,true);assert.equal(fill().execPending,true);
    r.change(done,false);assert.equal(fill()?.execPending,undefined);
  }
  const r=setup({manual:true,seed(_doc,it){it.buyPlan.stages=[{id:'s',price:10000,done:true,actual:8}];}});
  r.change('[data-purchase-shares]',8);
  assert.equal(r.item.buyPlan.stages[0].shares,8);
  assert.equal(Object.hasOwn(r.item.buyPlan.stages[0],'execPending'),false);
});
test('반영 계좌가 없어진 부분 체결 회차와 계획 수량을 모르는 회차는 체크박스로 전량 체결할 수 없다',()=>{
  const r=setup({budget:100,end:null,names:['25일선','32일선'],price:12500,ma:{'25일선':10000,'32일선':16000}}),{move}=linkedAccounts(r);move('b',-1);
  const x=r.inputs('[data-purchase-buy-shares]').find(x=>x.dataset.key==='25일선:0');x.value='1';x.onchange();assert.equal(r.item.buyPlan.buys['25일선:0'].tradeTargetId,'b');
  r.doc.allocation.groups[1].items=r.doc.allocation.groups[1].items.filter(x=>x.id!=='b');r.render();
  const box=r.inputs('[data-purchase-buy]').find(x=>x.dataset.key==='25일선:0'),act=dueButton(r,'25일선:0');
  assert.equal(box.disabled,true);assert.equal(act,undefined,'이미 일부 체결한 회차는 도달 상자에 따로 나오지 않음');
  const m=setup({manual:true,price:10500});
  m.item.buyPlan.stages=[{id:'s1',price:10000,shares:8,amount:8,done:true,actual:8},{id:'s2',partial:true,actual:3.06},{id:'s3',price:10400,shares:8,amount:8.4}];
  m.doc.allocation.trades={'buy:a:s2':{qty:3,price:10200,value:3.06,items:[{id:'a',shares:3}]}};m.render();
  const unknown=m.inputs('[data-purchase-done]').find(x=>x.dataset.stage==='1'),before=JSON.stringify(m.doc);
  assert.ok(unknown);unknown.checked=true;unknown.onchange();
  assert.equal(JSON.stringify(m.doc),before,'계획 수량을 모르면 기존 부분 체결을 유지');
  assert.equal(m.inputs('[data-purchase-done]').find(x=>x.dataset.stage==='1').checked,false);
  assert.match(m.html(),/계획에 매수 가격·수량을 입력하면 남은 수량을 계산합니다/);
  const over=setup({manual:true,price:10500});over.item.buyPlan.stages=[{id:'s1',price:10200,shares:10,plannedShares:8,amount:8.2,partial:true,actual:10.2},{id:'s2',price:10400,shares:8,amount:8.4}];over.render();
  assert.match(over.html(),/10주 체결, 0주 남음/,'옛 기록에서 체결이 계획보다 많아도 음수를 쓰지 않음');
});
test('계좌 상자를 접으면 메모 편집도 닫혀 다시 펼치면 메모 한 줄로 보인다',()=>{
  const r=setup();r.item.buyPlan.note='메모';r.render();
  r.element('purchaseMemoEdit').onclick();assert.match(r.html(),/id="purchaseMemoEditor">/);
  r.element('purchaseAccountToggle').onclick();r.element('purchaseAccountToggle').onclick();
  assert.match(r.html(),/id="purchaseMemoEditor" hidden>/);assert.match(r.html(),/<div class="bp-memo"><span class="bp-memo-text">메모: 메모<\/span>/);
});
test('미체결 회차에 수량을 입력한 직후(blur 전) [체결]을 누르면 blur 뒤 최신 회차 상태로 잔량만 더해 중복 가산하지 않는다',()=>{
  const a=setup(),planned=Number(a.input('[data-purchase-buy-shares]').attrs.max),start=a.item.shares;
  tapFocusedPurchaseEdit(a,dueButton(a),'[data-purchase-buy-shares]',3);
  assert.equal(a.item.shares,start+planned,`보유 ${start} + 계획 ${planned}주만 더함(중복 가산 없음)`);assert.equal(a.input('[data-purchase-buy]').checked,true);
  assert.equal(a.doc.allocation.trades['buy:a:end'].qty,planned,'자산 반영 기록도 계획 수량 한 번');
});
test('부분 체결 회차를 0으로 취소한 뒤 회차표 체크박스로 계획 수량만큼 다시 체결한다',()=>{
  const b=setup();b.change('[data-purchase-buy-shares]',3);const startB=b.item.shares-3,plannedB=Number(b.input('[data-purchase-buy-shares]').attrs.max);
  b.change('[data-purchase-buy-shares]',0);
  assert.equal(b.item.shares,startB);assert.equal(b.doc.allocation.trades?.['buy:a:end'],undefined);
  const box=b.input('[data-purchase-buy]');box.checked=true;box.onchange();
  assert.equal(b.item.shares,startB+plannedB);assert.equal(b.input('[data-purchase-buy]').checked,true);
});
test('목표 비중을 바꾼 직후(blur 전) [체결]을 누르면 바뀐 목표로 다시 계산한 계획 수량만큼 체결한다',()=>{
  const c=setup({realStore:true,cachedPrices:true,budget:200,end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':20000}});c.doc.allocation.total=1000;c.item.target=21;c.item.buyPlan.lines.target=21;c.initialize();c.render();
  const saved=()=>JSON.parse(c.storage.get('etf-planner-assets-v1')).allocation.groups[0].items[0];
  const startC=Number(c.input('[data-purchase-buy-shares]').attrs.max)&&saved().shares,oldPlanned=Number(c.inputs('[data-purchase-buy-shares]')[0].attrs.max);
  tapFocusedPurchaseEdit(c,dueButton(c),'[data-purchase-target]',30);
  const item=saved(),newPlanned=item.buyPlan.buys['25일선:0'].plannedShares;assert.equal(item.target,30);assert.notEqual(newPlanned,oldPlanned,'목표가 바뀌어 계획 수량이 달라지는 경우');
  assert.equal(item.shares,startC+newPlanned,'옛 계획 수량이 아니라 새 계획 수량으로 체결');
});
test('요약 카드의 목표 안내(#purchaseTargetHint)는 목표 입력을 감싼 .bp-meta의 바로 다음 형제다',()=>{
  const r=setup();assert.match(r.html(),/<div class="bp-meta">[\s\S]*?data-purchase-target="a"[\s\S]*?<\/p><\/div><small class="purchase-target-hint" id="purchaseTargetHint">/);
});
test('기준가가 없는 부분 체결 회차가 강조여도 곡선 점으로 쓰지 않고, 기준가 있는 점이 둘보다 적으면 곡선 카드를 만들지 않는다',()=>{
  const r=setup({manual:true,price:10500});r.item.buyPlan.stages=[{id:'s1',price:null,shares:3,plannedShares:10,partial:true,actual:3},{id:'s2',price:12000,shares:10,amount:12}];r.render();
  assert.doesNotMatch(r.html(),/bp-chart|₩null|NaN|undefined/);
  r.item.buyPlan.stages.push({id:'s3',price:13000,shares:10,amount:13});r.render();
  assert.match(r.html(),/class="card bp-chart"/);assert.doesNotMatch(r.html(),/₩null|NaN/);assert.match(r.html(),/<div class="bp-tip [^"]+"[^>]*><b>₩10500<\/b>/,'기준가 없는 강조 회차는 점으로 쓰지 않고, 말풍선은 현재가');
});
test('부분 체결과 도달 미체결이 함께 있으면 곡선 말풍선은 부분 체결 회차를 가리킨다',()=>{
  const r=setup({budget:100,end:null,names:['25일선','32일선'],price:12500,ma:{'25일선':10000,'32일선':16000}});
  const x=r.inputs('[data-purchase-buy-shares]').find(x=>x.dataset.key==='25일선:0');x.value='1';x.onchange();
  r.inputs('[data-curve-pick]').find(x=>x.dataset.curvePick==='0').onclick();const tip=r.html().match(/<div class="bp-tip[^"]*"[^>]*>[\s\S]*?<\/div>/)[0];assert.match(tip,/<b>₩10000<\/b>/,'25일선 지점은 부분 체결 회차(1차) 가격');assert.doesNotMatch(tip,/₩12000/);
});
test('계좌 펼침이 열린 채 대표 계좌를 지워 계획이 옮겨 가도 펼침이 열려 있다',()=>{
  const r=setup();r.doc.allocation.groups[0].items.push({id:'b',name:'테스트 종목 (연금저축)',ticker:r.item.ticker,shares:0});r.render();
  r.element('purchaseAccountToggle').onclick();r.element('purchaseAccountDeleteToggle').onclick();r.ctx.confirm=()=>true;
  r.inputs('[data-purchase-account-delete]').find(x=>x.dataset.purchaseAccountDelete==='a').onclick();
  assert.equal(r.doc.allocation.groups[0].items.length,1);assert.ok(r.doc.allocation.groups[0].items[0].buyPlan,'계획은 남은 계좌로');
  assert.match(r.html(),/id="purchaseAccountDrawer">/,'펼침 유지');assert.equal(r.element('purchaseAccountToggle').getAttribute('aria-expanded'),'true');
});
test('대표 계좌를 지우면 삭제 모드·메모 편집을 끝내고 펼침만 새 대표 계좌로 이어 둔다',()=>{
  const r=setup();r.doc.allocation.groups[0].items.push({id:'b',name:'테스트 종목 (연금저축)',ticker:r.item.ticker,shares:0});r.render();
  r.element('purchaseAccountToggle').onclick();r.element('purchaseMemoEdit').onclick();r.element('purchaseAccountDeleteToggle').onclick();r.ctx.confirm=()=>true;
  assert.match(r.html(),/id="purchaseMemoEditor">/);assert.equal(r.inputs('[data-purchase-account-delete]').length,2);
  r.inputs('[data-purchase-account-delete]').find(x=>x.dataset.purchaseAccountDelete==='a').onclick();
  assert.match(r.html(),/id="purchaseAccountDrawer">/,'펼침 유지');assert.equal(r.inputs('[data-purchase-account-delete]').length,0,'삭제 모드 종료');
  assert.equal(r.element('purchaseAccountDeleteToggle').getAttribute('aria-pressed'),'false');assert.match(r.html(),/id="purchaseMemoEditor" hidden>/,'메모 편집 종료');
  // 지운 id가 다시 계획을 가진 대표 계좌로 돌아와도(같은 id 재사용) 옛 메모 편집·삭제 모드가 살아나지 않는다.
  r.doc.allocation.groups[0].items.find(x=>x.buyPlan).id='a';r.render();
  assert.equal(r.inputs('[data-purchase-account-delete]').length,0,'옛 삭제 모드 없음');assert.match(r.html(),/id="purchaseMemoEditor" hidden>/,'옛 메모 편집 없음');
});
test('현재가가 기준가와 같은 도달 회차는 부호 없이 "현재가와 같음"으로 보인다',()=>{
  const r=setup();assert.match(r.html(),/<span>기준가 ₩10000 · <i>현재가와 같음<\/i><\/span><\/small>/);assert.doesNotMatch(r.html(),/보다 <i>[+−-]0%/);
  r.prices.stocks['111111'].close=10100;r.render();assert.match(r.html(),/기준가 ₩10000보다 <i>\+1%<\/i>/);
});
test('0에 가까운 손익은 반올림한 값으로 계좌 상자에서 "−0%"·"−0만원"을 보이지 않는다',()=>{
  const r=setup({price:9998,end:12000});Object.assign(r.item,{shares:84,averagePrice:10000});r.render();
  assert.match(r.html(),/<span class="bp-acc-sum-pl ?" title="[^"]*">0만원<\/span><small class="">\(0%\)<\/small>/,'−0.02%·−168원: 0%·0만원, 중립 색');
  r.prices.stocks['111111'].close=9990;r.render();assert.match(r.html(),/<small class="profit-loss">\(−0\.1%\)<\/small>/,'반올림해 0이 아니면 부호와 손실 색 유지');
});
test('부분 체결 뒤 목표 비중을 낮춰도 회차표 체크박스는 기록에 저장된 계획 수량으로 잔량을 체결한다',()=>{
  const c=setup({realStore:true,cachedPrices:true,budget:200,end:null,names:['25일선','32일선'],ma:{'25일선':10000,'32일선':20000}});c.doc.allocation.total=1000;c.item.target=21;c.item.buyPlan.lines.target=21;c.initialize();c.render();
  const saved=()=>JSON.parse(c.storage.get('etf-planner-assets-v1')).allocation.groups[0].items[0];c.change('[data-purchase-buy-shares]',1);
  const start=saved().shares,planned=saved().buyPlan.buys['25일선:0'].plannedShares;assert.equal(saved().buyPlan.buys['25일선:0'].shares,1);
  c.change('[data-purchase-target]',1);
  const box=c.inputs('[data-purchase-buy]').find(x=>x.dataset.key==='25일선:0');box.checked=true;box.onchange();
  const b=saved().buyPlan.buys['25일선:0'];assert.equal(saved().target,1);assert.equal(b.plannedShares,planned,'기록의 계획 수량 유지');assert.equal(b.shares,planned,'잔량까지 체결(0주 취소 아님)');assert.equal(saved().shares,start+planned-1);
});
test('편집 입력 포커스(blur 전)에서 메모 [편집 ›]·[취소]·[저장]을 눌러도 입력 저장 뒤 버튼 동작을 한 번에 수행한다',()=>{
  const b=setup();b.element('purchaseAccountToggle').onclick();
  tapFocusedPurchaseEdit(b,b.element('purchaseMemoEdit'),'[data-purchase-target]',34);
  assert.equal(b.item.target,34);assert.match(b.html(),/id="purchaseMemoEditor">/,'메모 편집 열림');
  // 작성 중 메모는 다른 입력의 blur 저장으로 다시 그려도 남고, 그 상태에서 [저장]하면 작성한 메모를 저장한다.
  const memo=b.element('purchaseMemo');memo.value='작성 중 메모';memo.oninput();b.render();assert.match(b.html(),/<textarea id="purchaseMemo"[^>]*>작성 중 메모<\/textarea>/,'재렌더 뒤에도 작성 중 메모');
  tapFocusedPurchaseEdit(b,b.element('savePurchaseNote'),'[data-purchase-target]',35);
  assert.equal(b.item.target,35);assert.equal(b.item.buyPlan.note,'작성 중 메모');assert.match(b.html(),/id="purchaseMemoEditor" hidden>/,'저장 뒤 닫힘');
  b.element('purchaseMemoEdit').onclick();assert.match(b.html(),/<textarea id="purchaseMemo"[^>]*>작성 중 메모<\/textarea>/,'다시 열면 저장된 메모');
  b.element('purchaseMemo').value='버릴 메모';b.element('purchaseMemo').oninput();
  tapFocusedPurchaseEdit(b,b.element('purchaseMemoCancel'),'[data-purchase-target]',36);
  assert.equal(b.item.target,36);assert.equal(b.item.buyPlan.note,'작성 중 메모','취소는 저장하지 않음');assert.match(b.html(),/id="purchaseMemoEditor" hidden>/);
  b.element('purchaseMemoEdit').onclick();assert.match(b.html(),/<textarea id="purchaseMemo"[^>]*>작성 중 메모<\/textarea>/,'취소한 초안은 남지 않음');
});
test('계획을 삭제하면 그 종목의 인라인 메모 편집 상태·초안을 지워, 같은 종목의 새 계획은 빈 메모·닫힌 편집칸으로 시작한다',()=>{
  const r=setup();r.element('purchaseAccountToggle').onclick();r.element('purchaseMemoEdit').onclick();
  const memo=r.element('purchaseMemo');memo.value='옛 계획 초안';memo.oninput();assert.match(r.html(),/id="purchaseMemoEditor">/);
  r.ctx.confirm=()=>true;r.edit();r.element('purchaseDelete').onclick();assert.equal(r.item.buyPlan,undefined);
  r.element('addPurchase').onclick();r.element('purchaseItemList').onclick({target:{closest:sel=>sel==='[data-pick]'?{dataset:{pick:'a'}}:null}});assert.equal(r.form.item.value,'a');assert.equal(r.form.note.value,'','새 계획 창의 메모 칸은 빈칸');r.form.lineBudget.value='100';r.alerts.length=0;r.submit();assert.deepEqual(r.alerts,[]);
  assert.ok(r.item.buyPlan,'같은 종목으로 새 계획');assert.equal(Object.hasOwn(r.item.buyPlan,'note'),false,'새 계획 메모 없음');
  assert.match(r.html(),/id="purchaseMemoEditor" hidden>/,'편집칸 닫힘');assert.doesNotMatch(r.html(),/옛 계획 초안/);
  r.element('purchaseMemoEdit').onclick();assert.match(r.html(),/<textarea id="purchaseMemo"[^>]*><\/textarea>/,'다시 열어도 빈 메모');
  // 계획 창을 거치지 않고 같은 종목에 계획이 다시 생겨도(예: 다른 기기 동기화) 옛 편집 상태·초안이 살아나지 않는다.
  const o=setup(),plan=JSON.stringify(o.item.buyPlan);o.element('purchaseAccountToggle').onclick();o.element('purchaseMemoEdit').onclick();
  const om=o.element('purchaseMemo');om.value='옛 계획 초안';om.oninput();o.ctx.confirm=()=>true;o.edit();o.element('purchaseDelete').onclick();
  o.item.buyPlan=JSON.parse(plan);o.render();assert.match(o.html(),/id="purchaseMemoEditor" hidden>/,'동기화로 생긴 계획: 편집칸 닫힘');assert.doesNotMatch(o.html(),/옛 계획 초안/);
});
test('인라인 메모 초안이 있으면 계획 수정 창의 메모 칸이 그 초안으로 시작하고, 창 저장은 인라인 편집을 닫고 초안을 지우며, 창 취소는 초안을 남긴다',()=>{
  const r=setup();r.element('purchaseAccountToggle').onclick();r.element('purchaseMemoEdit').onclick();
  const memo=r.element('purchaseMemo');memo.value='인라인 초안';memo.oninput();
  r.edit();assert.equal(r.form.note.value,'인라인 초안','창의 메모 칸이 초안으로 시작');
  r.element('purchaseDialog').close();r.render();assert.match(r.html(),/id="purchaseMemoEditor">/,'창 취소: 인라인 편집 유지');assert.match(r.html(),/<textarea id="purchaseMemo"[^>]*>인라인 초안<\/textarea>/,'창 취소: 초안 유지');
  assert.equal(Object.hasOwn(r.item.buyPlan,'note'),false,'취소는 저장하지 않음');
  r.edit();assert.equal(r.form.note.value,'인라인 초안');r.form.note.value='창에서 쓴 메모';r.submit();
  assert.equal(r.item.buyPlan.note,'창에서 쓴 메모');assert.match(r.html(),/id="purchaseMemoEditor" hidden>/,'창 저장: 인라인 편집 닫힘');assert.match(r.html(),/메모: 창에서 쓴 메모/);
  r.element('purchaseMemoEdit').onclick();assert.match(r.html(),/<textarea id="purchaseMemo"[^>]*>창에서 쓴 메모<\/textarea>/,'창 저장 뒤 옛 초안 없음');
  r.edit();assert.equal(r.form.note.value,'창에서 쓴 메모','초안 없이 편집만 열려 있으면 저장된 메모');
});
test('분할매수 메모 상한은 계획 창과 매수대기·돌파·직접 입력 메모 칸 모두 4,000자여서, 메모 칸에서 저장한 긴 메모가 계획 창 저장을 막지 않고 고치지 않은 긴 메모도 그대로 남는다',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),start=html.indexOf('id="purchaseForm"'),form=html.slice(start,html.indexOf('</form>',start));
  assert.ok(start>0);assert.equal(form.match(/<textarea name="note"[^>]*>/)[0],'<textarea name="note" maxlength="4000">','계획 창 메모 상한은 4,000자(브라우저는 고친 값이 상한을 넘으면 제출을 막음)');
  for(const [kind,opts] of [['매수대기',{wait:'25일선',ma:{'25일선':10000}}],['돌파',{}],['직접 입력',{manual:true}]]){
    const r=setup(opts);assert.match(r.html(),/<textarea id="purchaseMemo"[^>]*\bmaxlength="4000"/,`${kind} 메모 칸 상한은 4,000자`);
  }
  const r=setup(),long='가'.repeat(3000);r.item.buyPlan.note=long;r.render();
  r.edit();assert.equal(r.form.note.value,long,'계획 창은 긴 메모를 그대로 채움');r.form.note.value=long.slice(1);r.submit();
  assert.equal(r.item.buyPlan.note,long.slice(1),'계획 창에서 고친 긴 메모 저장');
  const over='나'.repeat(4001);r.item.buyPlan.note=over;r.render();r.edit();r.form.cardName.value='새 이름';r.submit();
  assert.equal(r.item.buyPlan.note,over,'상한을 넘는 옛 메모도 고치지 않으면 자르지 않고 보존');assert.equal(r.item.buyPlan.cardName,'새 이름');
});
test('계획을 삭제하면 계좌 펼침·순서 바꾸기·완료 회차 펼침도 지워, 같은 종목의 새 계획(창으로 만들거나 동기화로 복원)은 기본 상태로 시작한다',()=>{
  const opts={budget:100,end:null,names:['25일선','32일선'],price:12500,ma:{'25일선':10000,'32일선':16000}};
  const completeFirstTwo=r=>{
    const keys=r.inputs('[data-purchase-buy]').slice(0,2).map(x=>x.dataset.key);
    for(const key of keys)r.change(`[data-purchase-buy][data-key="${key}"]`,true);
    r.input('[data-purchase-exec-confirm]').onclick();
    assert.equal(r.input('[data-purchase-fold]').disabled,false);
  };
  const arm=r=>{r.doc.allocation.groups[0].items.push({id:'b',name:'테스트 종목 (연금저축)',ticker:r.item.ticker,shares:3});r.render();
    completeFirstTwo(r);
    const fold=r.input('[data-purchase-fold]');fold.querySelector=()=>({});fold.onclick();r.render();
    r.element('purchaseAccountToggle').onclick();r.element('purchaseAccountSort').onclick();
    assert.match(r.html(),/id="purchaseAccountDrawer">/);assert.equal(r.element('purchaseAccountSort').getAttribute('aria-pressed'),'true');assert.doesNotMatch(r.html(),/hide-completed/,'완료 회차 펼침');
    r.ctx.confirm=()=>true;r.edit();r.element('purchaseDelete').onclick();assert.equal(r.item.buyPlan,undefined);};
  const fresh=r=>{assert.match(r.html(),/id="purchaseAccountDrawer" hidden>/,'계좌 상자 접힘');assert.doesNotMatch(r.html(),/id="purchaseAccountSort"/,'순서 바꾸기 버튼 없음(접힘)');
    r.element('purchaseAccountToggle').onclick();assert.equal(r.element('purchaseAccountSort').getAttribute('aria-pressed'),'false','펼쳐도 순서 바꾸기 꺼짐');assert.match(r.html(),/class="bp-acc-ctrl" hidden><button[^>]*data-purchase-direction=/,'우선순위 화살표 숨김');assert.doesNotMatch(r.html(),/class="bp-acc-ctrl"><button[^>]*data-purchase-direction=/);};
  const sync=setup(opts),plan=JSON.stringify(sync.item.buyPlan);arm(sync);sync.item.buyPlan=JSON.parse(plan);sync.render();fresh(sync);
  completeFirstTwo(sync);assert.match(sync.html(),/hide-completed/,'완료 회차 접힘으로 시작');
  const made=setup(opts);arm(made);made.element('addPurchase').onclick();made.element('purchaseItemList').onclick({target:{closest:sel=>sel==='[data-pick]'?{dataset:{pick:'a'}}:null}});
  made.form.lineBudget.value='100';made.alerts.length=0;made.submit();assert.deepEqual(made.alerts,[]);assert.ok(made.item.buyPlan,'창으로 새 계획');fresh(made);
});
test('편집 입력 포커스(blur 전)에서 [계획 수정]을 눌러도 입력 저장 뒤 계획 수정 창을 한 번에 연다',()=>{
  for(const [selector,value] of [['[data-purchase-target]',33],['[data-purchase-buy-shares]',1]]){
    const r=setup();r.element('purchaseAccountToggle').onclick();const dialog=r.element('purchaseDialog');dialog.open=false;
    const button=r.inputs('[data-purchase-edit]').find(x=>r.element('buysView').contains(x));assert.ok(button,'[계획 수정]');
    tapFocusedPurchaseEdit(r,button,selector,value);
    if(selector==='[data-purchase-target]')assert.equal(r.item.target,33,'목표 저장');else assert.equal(r.item.buyPlan.buys.end.shares,1,'체결 수량 저장');
    assert.equal(dialog.open,true,'계획 수정 창 열림');assert.equal(r.element('purchaseTitle').textContent,'분할매수 계획 수정');
  }
});
test('곡선 카드: 횡보형(같은 기준가) 다회차는 누적 평단의 부동소수점 오차에도 가운데 수평선으로 그리고 말풍선을 SVG 안에 둔다',()=>{
  const ys=(html,cls)=>{const d=html.match(new RegExp(`<path d="([^"]+)" class="${cls}[" ]`))[1].match(/-?[\d.]+/g).map(Number);return d.filter((_,i)=>i%2===1);};
  const cases=[...[3,4,5,6].map(n=>({opts:{currency:'USD',manual:true,price:100.1},n,price:100.1,shares:1})),{opts:{bitcoin:true,manual:true,price:95000},n:5,price:95000,shares:0.0003}];
  for(const {opts,n,price,shares} of cases){
    const r=setup(opts);r.item.buyPlan.stages=Array.from({length:n},(_,i)=>({id:`s${i}`,price,shares,amount:price*shares*1000/1e4}));r.item.shares=0;if(opts.currency==='USD')r.item.buyPlan.currency='USD';r.render();const html=r.html();
    const line=ys(html,'bp-line'),avg=ys(html,'bp-avg');assert.ok(avg.length,`${n}회차: 평단 곡선`);
    for(const y of [...line,...avg])assert.equal(y.toFixed(1),'52.5',`${price}×${n}회차: y ${y}`);
    const vh=Number(html.match(/<svg class="bp-svg" viewBox="0 0 \d+ (\d+)"/)[1]),ty=Number(html.match(/<div class="bp-tip[^"]*" style="left:[\d.]+%;top:([\d.]+)%"/)[1]);assert.ok(Math.abs(ty-52.5/vh*100)<.1,`말풍선 기준 ${ty}%는 표식 높이(헤드룸 안)`);
  }
});
test('곡선 카드 x축: 360px 화면(축 너비 296px) 기준으로도 표시한 눈금 글자가 서로 겹치지 않는다',()=>{
  const tw=t=>[...t].reduce((n,ch)=>n+(/[가-힣]/.test(ch)?12:ch==="·"?4:7),0)+18;
  const check=(html,label)=>{const ticks=[...html.matchAll(/<button class="(bp-x[^"]*)"[^>]* style="left:([\d.]+)%">([^<]+)<\/button>/g)].map(m=>{const c=Number(m[2])/100*296,wd=tw(m[3]),a=/\bfirst\b/.test(m[1])?.25:/\blast\b/.test(m[1])?.75:.5;return [c-wd*a,c+wd*(1-a),m[3]];});
    for(let i=1;i<ticks.length;i++)assert.ok(ticks[i-1][1]<=ticks[i][0],`${label}: '${ticks[i-1][2]}'·'${ticks[i][2]}' 296px에서 겹치지 않음`);return ticks.length;};
  const five=setup({manual:true,price:12000});five.item.buyPlan.stages=Array.from({length:5},(_,i)=>({id:`s${i}`,price:10000-i*500,shares:8,amount:8}));five.render();assert.match(five.html(),/>1차<\/button>/);check(five.html(),'5회차 1차 강조');
  for(const done of [4,5,6,7]){const ten=setup({manual:true,price:12000});ten.item.buyPlan.stages=Array.from({length:10},(_,i)=>({id:`s${i}`,price:10000-i*300,shares:8,amount:8,...(i<done?{done:true,actual:8}:{})}));ten.render();assert.ok(check(ten.html(),`10회차 완료 ${done}`)>=2);}
});
test('계좌 상자 글자: 0 < |손익률| < 0.005%는 펼침 행과 합계 줄 모두 부호·색 없는 0%로 보인다',()=>{
  for(const close of [99998,100004]){
    const r=setup({price:close,end:120000});Object.assign(r.item,{shares:10,averagePrice:100000});r.element('purchaseAccountToggle').onclick();
    const pl=r.html().match(/<div class="bp-acc-pl">[\s\S]*?<\/div>/)[0];assert.match(pl,/<small class="">0%<\/small>/,`${close}: 펼침 행 0%`);assert.doesNotMatch(pl,/[+−]0%|profit-(?:gain|loss)">[+−]?0%/);
    const line=linkedProfit(r);assert.match(line,/<b class="">0%<\/b>/,`${close}: 합계 줄 0%`);assert.doesNotMatch(line,/[+−]0%/);
  }
  const r=setup({price:99990,end:120000});Object.assign(r.item,{shares:10,averagePrice:100000});r.element('purchaseAccountToggle').onclick();assert.match(r.html(),/<small class="profit-loss">−0\.01%<\/small>/,'반올림해 0이 아니면 부호·색 유지');
});
test('계좌 펼침 행: 오른쪽 손익 자리에 같은 대기 문구가 보이면 왼쪽에서 빼고, 오른쪽이 다른 안내면 왼쪽 대기 문구를 남긴다',()=>{
  const rowOf=(r,id)=>r.html().split(`data-purchase-holding="${id}"`)[1].split('class="bp-acc-row')[0].split('bp-acc-actions')[0];
  const quote=setup(),{other}=linkedAccounts(quote);other.averagePrice=19000;delete quote.prices.stocks['333333'];quote.element('purchaseAccountToggle').onclick();
  const q=rowOf(quote,'b');assert.match(q,/<div class="bp-acc-l2">5주 · 평가 대기<\/div>/,'왼쪽: 시세 대기 뺌');assert.match(q,/<div class="bp-acc-pl"><b class="bp-muted">시세 대기<\/b><\/div>/);assert.equal(q.split('시세 대기').length-1,1,'한 행에 한 번');
  delete other.averagePrice;quote.render();const n=rowOf(quote,'b');assert.match(n,/<div class="bp-acc-l2">5주 · 평가 대기 · 시세 대기<\/div>/,'오른쪽이 평균매수가 미입력이면 왼쪽 대기 문구 유지');assert.match(n,/평균매수가 미입력/);
  const fx=setup({currency:'USD',price:110,fx:null});fx.item.averagePrice=100;fx.element('purchaseAccountToggle').onclick();
  const f=rowOf(fx,'a');assert.equal(f.split('환율 대기').length-1,1,'환율 대기 한 번');assert.match(f,/<b class="bp-muted">환율 대기<\/b><small class="profit-gain">\+10%<\/small>/);assert.doesNotMatch(f,/bp-acc-l2">[^<]*환율 대기/);
});
test('회차표 상태 칸: 대기 회차는 기준가까지 남은 %를 다음 회차 표시와 같은 값으로, 계산할 수 없으면 대기로 둔다',()=>{
  const status=r=>renderedRows(r.html(),'purchaseTable','data-key').map(row=>row.html.match(/<div class="status[^"]*">([\s\S]*?)<\/div>/)[1].replace('<span class="status-sr">대기 · 기준가까지 </span>','~'));
  const r=setup({budget:100,end:null,names:['25일선','32일선'],price:11900,ma:{'25일선':10000,'32일선':16000}});
  assert.deepEqual(Array.from(status(r)),['도달','~+0.84%','~+17.6%','~+34.5%']);
  assert.match(summaryCard(r),/· \+0\.84% 남음/);
  delete r.prices.stocks['111111'].close;r.render();assert.ok(status(r).every(text=>text==='대기'),'현재가가 없으면 대기');
  const poor=setup({budget:.5,end:null,names:['25일선'],price:9000,ma:{'25일선':10000}});assert.ok(status(poor).every(text=>text==='대기'),'살 수 없는 회차는 대기');
});
test('취소 순서 안내는 완료 막대 아래 한 번: 막힌 회차가 접혀 안 보이면 숨기고, 체결가 확인 대기·부분 체결로 보이면 남긴다',()=>{
  const css='css/purchases.css';
  assert.equal(cssRule(css,'#purchaseTable.hide-completed .purchase-order-note:not(.keep)').display,'none');
  const note=r=>r.html().match(/<\/button>\s*<p class="([^"]+)">취소는 가장 높은 체결 회차부터 할 수 있어요\.<\/p>\s*<div id="purchaseRows">/)?.[1];
  const r=orderLadderFixture();for(const key of ['25일선:0','25일선:1'])r.change(orderBox(key),true);
  assert.match(r.html(),/hide-completed/);assert.equal(note(r),'purchase-order-note keep','가격 확인 전인 완료 회차는 접어도 보인다');
  r.input('[data-purchase-exec-confirm][data-key="25일선:0"]').onclick();
  assert.equal(note(r),'purchase-order-note','막힌 회차가 접히면 안내도 접힌다');
});
test('도달 미체결 상자: 환율이 없어 기록할 수 없는 회차는 회차표와 같이 비활성 버튼으로 남긴다',()=>{
  const r=setup({manual:true,currency:'USD',price:100,fx:null});r.item.buyPlan.stages=[{id:'s1',price:100,shares:8}];r.render();
  const button=()=>r.html().match(/<button class="btn bp-act-btn"[^>]*>/)[0];
  assert.match(button(),/ disabled>/);
  r.item.buyPlan.stages[0].amount=112;r.render();assert.doesNotMatch(button(),/ disabled>/);
});
test('도달 미체결 상자: 수량이 있는 직접 입력 회차도 회차마다 예정액을 보인다',()=>{
  const r=setup({manual:true,price:10000});r.item.buyPlan.stages=[{id:'s1',price:10000,shares:8,amount:8},{id:'s2',price:9000,shares:8,amount:7.2}];r.render();
  const rows=()=>Array.from(r.html().matchAll(/<div class="bp-due-row">[\s\S]*?<\/button><\/div>/g),m=>m[0]);
  assert.equal(rows().length,1);assert.match(rows()[0],/<em>8주<\/em><\/b><small>약 [^<·]*80[,]?000[^<·]* · <span>기준가 \S+ · <i>현재가와 같음<\/i>/,'8주 · 약 80,000원');
  r.prices.stocks['111111'].close=9000;r.render();
  assert.equal(rows().length,2,'직접 입력은 순서 제한이 없어 두 회차 모두 버튼을 둔다');assert.ok(rows().every(html=>!/ disabled>/.test(html)));
  r.item.buyPlan.stages.push({id:'s3',price:8000,shares:8,amount:6.4});r.prices.stocks['111111'].close=8900;r.render();assert.match(r.html(),/−11%<\/i>/);assert.match(r.html(),/· −10\.1% 남음/,'같은 상자의 빼기 기호가 같다');r.item.buyPlan.stages.pop();r.prices.stocks['111111'].close=9000;r.render();
  assert.ok(rows().some(html=>/약 [^<·]*72[,]?000/.test(html)));assert.ok(rows().some(html=>/보다 <i>−10%<\/i>/.test(html)));assert.doesNotMatch(r.html(),/bp-due-later/);
});
test('보유 평단이 있으면 수량 없는 옛 완료 회차를 건너뛰고, 남은 회차에 수량이 없으면 평단을 계산하지 않는다',()=>{
  const r=setup({currency:'USD',manual:true,price:130,fx:1000});
  r.item.averagePrice=100;
  r.item.buyPlan.stages=[{id:'s1',price:100,amount:10,done:true},{id:'s2',price:120,shares:10,amount:120}];r.render();
  assert.equal(curveAverage(r),110);
  delete r.item.buyPlan.stages[1].shares;r.item.buyPlan.stages[1].amount=null;r.render();
  assert.doesNotMatch(r.html(),/class="bp-avg"/);assert.match(r.ctx.forecastReason,/남은 회차의 수량 또는 예상 금액/);
});
test('계좌 버튼 CSS: [＋ 계좌 추가]·[삭제]의 ID 규칙은 패딩·글자색을 매수대기 카드(.purchase-linked)에만 주고, 돌파·직접 입력(.bp)은 .bp-pill을 따른다',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8');
  for(const id of ['purchaseAccountAdd','purchaseAccountDeleteToggle']){
    const bare=[...css.matchAll(new RegExp(`(^|[},\\n])\\s*#${id}(?:[.:][\\w-]+)*\\{([^}]*)\\}`,'g'))].map(m=>m[2]);
    assert.ok(bare.length,`#${id} 규칙`);for(const body of bare)assert.doesNotMatch(body,/(?:^|;)\s*(?:padding|color|background|border-color)\s*:/,`#${id} 단독 규칙에 패딩·색 없음`);
  }
  assert.match(css,/\.purchase-linked #purchaseAccountAdd,\.purchase-linked #purchaseAccountDeleteToggle\{padding:5px 10px\}/);
  assert.match(css,/\.purchase-linked #purchaseAccountDeleteToggle\.active\{background:var\(--accent-soft\);border-color:var\(--accent-line\);color:var\(--accent\)\}/);
  const dark=css.indexOf(':root[data-theme=dark] .bp .bp-pill{'),active=css.indexOf('.bp .bp-pill.purchase-account-delete-toggle.active{');assert.ok(dark>=0&&active>dark,'.bp 삭제 모드 규칙은 다크 .bp-pill 뒤(같은 명시도)');
});
test('좁은 폭·고액: 현재가와 계좌 금액도 줄바꿈하고, 손익 묶음이 가용 폭보다 크면 안에서도 줄을 넘긴다',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8');
  assert.match(css,/\.bp-price\{display:flex;flex-wrap:wrap;/);
  const now=css.match(/\.bp-now\{[^}]*\}/)[0],sum=css.match(/\.bp-acc-sum\{[^}]*\}/)[0],profit=css.match(/\.bp-acc-sum-r\{[^}]*\}/)[0];
  assert.match(now,/min-width:\s*0\s*(?:;|\})/,'현재가는 가용 폭에 맞춰 줄일 수 있음');
  assert.match(now,/max-width:100%;/,'현재가는 카드 안쪽 폭 이내');
  assert.match(now,/overflow-wrap:anywhere/,'긴 현재가는 숫자 안에서도 줄바꿈');
  assert.doesNotMatch(now,/white-space:nowrap/,'현재가 줄바꿈 허용');
  assert.match(sum,/flex-wrap:wrap;/,'계좌 요약은 항목별 줄바꿈');
  assert.match(sum,/overflow-wrap:anywhere/,'긴 계좌 금액은 숫자 안에서도 줄바꿈');
  assert.doesNotMatch(sum,/white-space:nowrap|overflow:hidden/,'계좌 요약 줄바꿈 허용 및 잘림 방지');
  assert.match(profit,/display:inline-flex;/,'손익 금액과 손익률을 한 묶음으로 배치');
  assert.match(profit,/max-width:100%;/,'손익 묶음은 계좌 요약 폭 이내');
  assert.match(profit,/flex-wrap:wrap;/,'폭을 넘는 손익 묶음은 내부 줄바꿈');
  assert.doesNotMatch(profit,/white-space:nowrap/,'손익 텍스트 줄바꿈 허용');
  const r=setup({price:10166,end:12000});Object.assign(r.item,{shares:84,averagePrice:10000});r.render();
  assert.match(r.html(),/<span class="bp-acc-sum-r"><span class="bp-acc-sum-pl profit-gain"[^>]*>\+1.4만원<\/span><small class="profit-gain">\(\+1\.7%\)<\/small><\/span>/,'손익 금액·손익률 한 묶음');
});
test('수익 색(bp-gain): 매수 중이고 요약 상자에 보이는 합산 손익률이 0보다 클 때만 붙는다',()=>{
  const r=setup({price:10000,end:12000}),cls=()=>r.html().match(/<div data-purchase-item="a" class="([^"]*)">/)[1];
  const shown=()=>r.html().match(/<span class="bp-acc-sum-r">[\s\S]*?<small class="([^"]*)">\(([^)]*)\)<\/small>/)?.slice(1);
  Object.assign(r.item,{shares:100});r.render();
  assert.equal(shown(),undefined);assert.equal(cls(),'bp','평균매수가가 없어 손익을 계산할 수 없음');
  r.item.averagePrice=10000;
  // 같은 화면에서 시세만 바뀌어도 다시 그릴 때마다 새 손익률로 판단한다.
  for(const [price,tone,text,want] of [
    [10170,'profit-gain','+1.7%','bp bp-gain'],[9830,'profit-loss','−1.7%','bp'],[10000,'','0%','bp'],
    [10004,'','0%','bp'],[10005,'profit-gain','+0.1%','bp bp-gain'],[9996,'','0%','bp'],[9995,'profit-loss','−0.1%','bp'],
  ]){
    r.prices.stocks['111111'].close=price;r.render();
    assert.deepEqual(shown(),[tone,text],`${price}원 손익률`);
    assert.equal(cls(),want,`${price}원 ${text}`);
  }
});
test('수익 색(bp-gain): 일부만 체결했으면 붙고 매수를 모두 마치면 수익이어도 붙지 않는다',()=>{
  const r=setup({manual:true,price:10500}),cls=()=>r.html().match(/<div data-purchase-item="a" class="([^"]*)">/)[1];
  Object.assign(r.item,{shares:16,averagePrice:9500});
  const done=(id,price)=>({id,price,shares:8,amount:price*8/1e4,done:true,actual:price*8/1e4});
  r.item.buyPlan.stages=[done('s1',10000),{id:'s2',price:9000,shares:8,amount:7.2}];r.render();
  assert.match(r.html(),/<small class="profit-gain">\(\+10\.5%\)<\/small>/);
  assert.equal(cls(),'bp bp-gain','1 / 2회');
  r.item.buyPlan.stages[1]={id:'s2',price:9000,shares:3,plannedShares:8,amount:7.2,partial:true,actual:2.7};r.render();
  assert.match(r.html(),/부분 체결/);assert.equal(cls(),'bp bp-gain','둘째 회차 부분 체결');
  r.item.buyPlan.stages[1]=done('s2',9000);r.render();
  assert.match(r.html(),/✓ 매수 완료/);assert.match(r.html(),/<small class="profit-gain">\(\+10\.5%\)<\/small>/,'수익은 그대로');
  assert.equal(cls(),'bp','2 / 2회');
});
test('모바일: 저장된 계획 목록은 종목 이름(▾)을 누르면 아래 창으로 열리고 계획 선택·바깥 탭으로 닫으며 PC에서는 옆 목록으로 초점을 옮긴다',()=>{
  const r=setup();r.doc.allocation.groups[0].items.push({id:'k',name:'다른 종목',ticker:'222222',shares:1,buyPlan:{stages:[{id:'s',price:100,shares:1,amount:0.01}]}});r.render();
  const layout=()=>r.html().match(/<div class="layout([^"]*)">/)[1],toggle=()=>r.element('purchasePlansToggle');
  assert.match(r.html(),/<h1 class="bp-name"><button class="bp-title-btn" type="button" id="purchasePlansToggle" data-purchase-plans aria-expanded="false" aria-controls="purchasePlans"><span class="bp-title-text">테스트 종목<\/span><span class="bp-dd" aria-hidden="true">▾<\/span><\/button><\/h1>/);
  assert.match(r.html(),/<aside class="side card" id="purchasePlans"/);assert.equal(layout(),' has-plans','계획이 있으면 모바일에서 옆 목록을 숨김(CSS)');
  const before=JSON.stringify(r.doc);let focused=null;for(const b of r.inputs('[data-purchase-select]'))b.focus=()=>{focused=b.dataset.purchaseSelect;};
  toggle().onclick();assert.equal(layout(),' has-plans','PC: 목록을 펼치지 않음');assert.equal(focused,'a','PC: 옆 목록의 선택된 계획으로 초점');
  r.ctx.matchMedia=()=>({matches:true});toggle().onclick();assert.equal(layout(),' has-plans plans-open','모바일: 계획 목록 창을 연다');assert.equal(toggle().getAttribute('aria-expanded'),'true');
  assert.ok(r.element('purchasePlansBackdrop').onclick,'바깥 배경');r.element('purchasePlansBackdrop').onclick();assert.equal(layout(),' has-plans','바깥 탭으로 닫힘');
  toggle().onclick();r.inputs('[data-purchase-select]').find(x=>x.dataset.purchaseSelect==='k').onclick();assert.equal(layout(),' has-plans','계획을 고르면 닫힘');assert.match(r.html(),/data-purchase-select="k"[^>]*aria-pressed="true"/);
  toggle().onclick();toggle().onclick();assert.equal(layout(),' has-plans','다시 누르면 닫힘');
  assert.equal(JSON.stringify(r.doc),before,'목록 열고 닫기는 기록을 바꾸지 않음');
  const w=setup({wait:'25개월선'});assert.match(w.html(),/<div class="title-row"><h1><button class="bp-title-btn"[^>]*id="purchasePlansToggle"/,'매수대기 제목도 같은 버튼');
  const empty=setup();delete empty.item.buyPlan;empty.render();assert.doesNotMatch(empty.html(),/has-plans/,'계획이 없으면 옆 목록(＋ 추가)을 그대로 보임');
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8');
  assert.match(css,/@media\(max-width:700px\)\{#buysView \.layout\.has-plans\{position:relative\}#buysView \.layout\.has-plans>\.side\{display:none\}\}/);
  assert.match(css,/\n\.plan-sheet\{[^}]*position:fixed;/);assert.match(css,/@media\(min-width:701px\)\{\.bp-dd\{display:none\}/);
});
test('계좌 목록은 음각 상자 밖(요약 카드 폭)에 펼치고, 메모 없음은 전역 .empty와 겹치지 않는 클래스를 쓰며, 곡선은 실제 폭(393px이면 325)으로 그린다',()=>{
  const r=setup();r.element('purchaseAccountToggle').onclick();
  assert.match(r.html(),/<div class="bp-acc"><div class="bp-acc-main">[\s\S]*?<\/button><\/div><\/div><div class="bp-acc-drawer" id="purchaseAccountDrawer">/,'상자에는 맨 윗줄만');
  assert.match(r.html(),/<span class="bp-memo-text is-empty">메모 없음<\/span>/);assert.doesNotMatch(r.html(),/class="(?:[^"]*\s)?empty(?:\s[^"]*)?">메모 없음/,'전역 .empty 클래스 없음');
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8');assert.match(css,/\.bp-memo-text\.is-empty\{/);
  const c=setup({budget:100,end:null,names:['25일선','32일선'],price:9000,ma:{'25일선':10000,'32일선':16000}});assert.match(c.html(),/<svg class="bp-svg" viewBox="0 0 325 \d+"/);
});
const curveFixture=()=>{
  const r=setup({budget:100,end:null,names:['25일선','80일선','32주선','25개월선'],price:12080,completionHistory:true,ma:{'25일선':10692,'80일선':11000,'32주선':11882,'25개월선':12700}});
  for(const key of r.inputs('[data-purchase-buy]').map(x=>x.dataset.key).filter(k=>/^(25일선|80일선)/.test(k))){const x=r.inputs('[data-purchase-buy]').find(b=>b.dataset.key===key);if(!x.checked){x.checked=true;x.onchange();}}
  for(const fill of Object.values(r.item.buyPlan.buys))delete fill.completionSnapshot; // 같은 원장 시각이라 추정도 하지 않는 위치 검증용
  r.item.averagePrice=11000;r.render();
  const chart=()=>r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)[0],chip=label=>r.inputs('[data-curve-pick]').find(x=>new RegExp(`^${label}`).test(r.html().match(new RegExp(`data-curve-pick="${x.dataset.curvePick}"[^>]*>([^<]+)<`))[1]));
  const tip=()=>chart().match(/<div class="bp-tip ([lcr]|s[lr])(?: below| front)?" style="left:([\d.]+)%;top:([\d.]+)%"><b>([^<]+)<\/b>(?:<span>([^<]+)<\/span>)?/);
  return {r,chart,chip,tip};
};
// 실제로 그린 카드와 페이지 CSS를 Chromium에 넣어 화면에 적용되는 색·효과를 본다. CSS 해석을 모사하지 않는다.
// 확정한 색은 앱 공통 색(--text-3·--warn)까지 CSS와 독립된 기대값으로 둔다(선택자별 규칙은 tests/buys-colors.test.cjs가 본다).
const BUY_COLORS={
  light:{loss:{line:'#3d6be0',text:'#2f5bd6',gap:'#2f5bd6'},gain:{line:'#d93a5c',text:'#c12547',gap:'#c12547'},done:'#13a36b',near:'#13a36b',rest:'#6f798c',picked:line=>line,
    due:'#b92a17',mark:'#e64a35',act:'#fff',box:['rgba(230,74,53,.14)','rgba(230,74,53,.05)','rgba(230,74,53,.17)'],warn:['#b25a06','#fdf3e4'],
    area:{done:'color-mix(in srgb,#13a36b 17%,transparent)',loss:'color-mix(in srgb,#3d6be0 15%,transparent)',gain:'rgba(217,58,92,.13)'},
    fill:{loss:'rgba(74,136,245,.75),rgba(36,211,158,.75)',gain:'rgba(217,58,92,.75),rgba(207,122,69,.75)'},glow:{loss:'rgba(36,211,158,.13)',gain:'rgba(217,58,92,.13)'}},
  dark:{loss:{line:'#5b8cff',text:'#6694ff',gap:'#93c5fd'},gain:{line:'#ff5f7e',text:'#ff5f7e',gap:'#ff5f7e'},done:'#34d399',near:'#46dba0',rest:'#7d8798',picked:line=>`color-mix(in srgb,${line} 70%,#fff)`,
    due:'#ff6f5c',mark:'#ff6f5c',act:'#210d09',box:['rgba(255,111,92,.12)','rgba(255,111,92,.04)','rgba(255,111,92,.15)'],warn:['#f0a43a','rgba(240,164,58,.12)'],
    area:{done:'rgba(57,208,139,.22)',loss:'rgba(57,119,246,.28)',gain:'rgba(255,95,126,.24)'},
    fill:{loss:'rgba(74,136,245,.75),rgba(36,211,158,.75)',gain:'rgba(255,95,126,.75),rgba(255,180,140,.75)'},glow:{loss:'rgba(36,211,158,.13)',gain:'rgba(255,95,126,.13)'}},
};
const mixed=(color,percent)=>`color-mix(in srgb,${color} ${percent}%,transparent)`;
// 요소마다 휴대폰·PC·인쇄, 실제 CSS 가리킴·누름·초점 상태를 본다. 인쇄는 라이트 팔레트다.
const colorStates=[['휴대폰',{width:393,touch:true,interactive:true}],['PC',{width:1280,touch:false,interactive:true}],['인쇄',{media:'print',width:794,touch:false}]];
async function assertBuyPaint(browser,theme,checks){
  for(const [state,env] of colorStates){
    const c=BUY_COLORS[env.media==='print'?'light':theme];
    await browser.check(checks.map(({want,label,...target})=>({...target,want:want(c,env.media==='print'),label:label+' · '+theme+' '+state})),env);
  }
}
test('회차 알약의 글자·바탕 실제 Chromium 색: 두 테마 × 손실·수익 × 도달·대기 × 누른 회차, 누른 채 시세 갱신',async()=>withBrowser(async browser=>{
  const seen=new Set();
  for(const picked of ['32주',null,'25일','80일','25월']){
    const {r,chip}=curveFixture();
    if(picked)chip(picked).onclick();
    // 회차를 누른 채로 손익 부호와 도달 여부만 바꿔 다시 그린다.
    for(const [average,price] of [[13000,11500],[11000,11500],[11000,12080],[13000,12080]]){
      r.item.averagePrice=average;r.prices.stocks['111111'].close=price;r.render();
      const tone=price>average?'gain':'loss';
      for(const theme of ['light','dark']){
        await browser.open(r.html(),theme);const chips=await browser.all('.bp-xaxis>button'),checks=[];
        assert.equal(chips.length,4);
        for(const [i,name] of ['25일','80일','32주','25월'].entries()){
          const chosen=name===picked,done=i<2,reached=name==='32주'&&price===12080;
          assert.equal(chips[i].attrs['aria-pressed'],String(chosen),`${name} 선택`);
          const want=c=>{
            const line=done?c.done:c[tone].line;
            if(!chosen)return {color:done?c.done:c.rest,background:'none'};
            return {color:done||reached?line:c.picked(line),background:mixed(line,done?18:reached?20:24)};
          };
          const target={selector:'.bp-xaxis>button',index:i,label:`${name} ${picked??'안 누름'} ${tone} ${price}원`};
          checks.push({...target,want});
          // 글자는 버튼이 직접 갖고, 가상 요소로 덧칠하지 않는다.
          assert.equal(chips[i].children,0);
          for(const layer of ['before','after'])checks.push({...target,pseudo:layer,want:()=>({})});
          seen.add([theme,tone,done?'완료':reached?'도달':'예정',chosen].join());
        }
        await assertBuyPaint(browser,theme,checks);
      }
    }
  }
  assert.equal(seen.size,24,'테마 2 × 손익 2 × 상태 3 × 누름 2');
}));
test('도달 상자·그래프·비중 막대·다음 회차 실제 Chromium 색: 두 테마 × 손실·수익 × 비중 상태',async()=>withBrowser(async browser=>{
  const checked=new Set();
  const look=async(r,tone,weight)=>{
    for(const theme of ['light','dark']){
      await browser.open(r.html(),theme);const one=async selector=>{const nodes=await browser.all(selector);assert.equal(nodes.length,1,selector);return nodes[0];};
      const sum=await one('.bp-sum');
      assert.equal((await one('.bp')).attrs.class,tone==='gain'?'bp bp-gain':'bp');
      assert.equal(/weight-(\w+)/.exec(sum.attrs.class)?.[1]??'',weight);
      const over=weight==='over',weightText=c=>over?'#fb7185':weight==='near'?c.near:c[tone].text;
      const progress=/--bp-weight-progress:([\d.]+%)/.exec((await one('.bp-weight-track')).attrs.style)[1];
      const table=[
        ['.bp-badge.due',c=>({color:c.due,background:c.box[2]})],
        ['.bp-pulse',c=>({background:c.mark,'box-shadow':`0 0 0 3px ${mixed(c.mark,22)}`})],
        ['.bp-due',c=>({background:`linear-gradient(180deg,${c.box[0]},${c.box[1]})`})],
        ['.bp-due-row b, .bp-due-row small i, .bp-due-foot b',c=>({color:c.due})],
        ['.bp-act-btn',c=>({color:c.act,background:c.due})],
        ['.purchase-row.due',c=>({background:c.warn[1],'box-shadow':`inset 3px 0 ${c.warn[0]}`})],
        ['.bp-next',c=>({color:c[tone].text})],
        ['.bp-goal',c=>({color:weightText(c)})],
        ['.bp-weight',c=>({background:mixed(weightText(c),10)})],
        ['.bp-gap b',c=>({color:c[tone].gap})],
        ['.bp-line',()=>({stroke:'url("#bpStroke")',fill:'none'})],
        ['.bp-core',c=>({fill:c[tone].line})],
        ['.bp-halo',c=>({fill:mixed(c[tone].line,30)})],
        ['.bp-t.blue',c=>({fill:c[tone].line})],
        ['.bp-t.mint',c=>({fill:c.done})],
        ['.bp-area-done',c=>({background:`linear-gradient(${c.area.done},transparent)`})],
        ['.bp-area-next',c=>({background:`linear-gradient(${c.area[tone]},transparent)`})],
        ['.purchase-fold-fill',()=>({background:tone==='gain'?'linear-gradient(90deg,rgba(36,211,158,.14),rgba(36,211,158,.30))':'linear-gradient(90deg,rgba(90,135,255,.24) 0%,rgba(60,211,159,.26) 100%)'})],
        ['.bp-weight-track',c=>({background:over?'linear-gradient(90deg,#ef4444,#f43f5e)':`linear-gradient(90deg,${c.fill[tone]})`}),'after'],
        ['.bp-weight-track',c=>({background:`radial-gradient(ellipse 94% 100% at calc(18% + ${progress} * .32) 0%,${over?'rgba(244,63,94,.22)':c.glow[tone]},transparent)`}),'before'],
      ];
      const checks=[];
      for(const [selector,want,pseudo] of table){const nodes=await browser.all(selector);for(let index=0;index<nodes.length;index++){checks.push({selector,index,want,pseudo,label:`${selector} ${tone} ${weight||'보통'}`});checked.add([theme,tone,weight,selector,pseudo].join());}}
      // 렌더 함수가 고른 색 역할은 기존 곡선 시험에서 별도로 검증한다. 여기서는 각 stop의 실제 색을 고정 팔레트와 비교한다.
      const stops=await browser.all('#bpStroke stop');
      if((await browser.all('.bp-line')).length)assert.ok(stops.length>=2,'곡선 stop 수');
      for(const [index,stop] of stops.entries()){
        const role=/stop-color:var\(--bpc-(mint|blue|orange)\)/.exec(stop.attrs.style)?.[1];assert.ok(role,'곡선 stop 색 역할');
        checks.push({selector:'#bpStroke stop',index,want:c=>({'stop-color':role==='mint'?c.done:c[tone].line,'stop-opacity':'1'}),label:'곡선 stop '+index});
      }
      await assertBuyPaint(browser,theme,checks);
    }
  };
  for(const [target,weight] of [[10,''],[7.5,'near']])for(const [average,tone] of [[13000,'loss'],[11000,'gain']])for(const price of [11500,12080]){
    const {r}=curveFixture();r.doc.allocation.total=1000;Object.assign(r.item,{target,averagePrice:average});r.prices.stocks['111111'].close=price;r.render();await look(r,tone,weight);
  }
  // 비중 초과는 수익이어도 빨강이다.
  for(const [average,tone] of [[11000,'loss'],[9500,'gain']]){
    const r=setup({manual:true,price:10500});r.doc.allocation.total=1000;Object.assign(r.item,{shares:16,averagePrice:average,target:1});
    r.item.buyPlan.stages=[{id:'s1',price:10000,shares:8,amount:8,done:true,actual:8},{id:'s2',price:9000,shares:8,amount:7.2}];r.render();await look(r,tone,'over');
  }
  for(const theme of ['light','dark'])for(const tone of ['loss','gain'])for(const [weight,count] of [['',20],['near',14],['over',12]])
    assert.equal([...checked].filter(k=>k.startsWith([theme,tone,weight,''].join())).length,count,`${theme} ${tone} ${weight||'보통'}: 화면에 나와 확인한 항목 수`);
}));
test('계좌를 펼친 다크 화면도 인쇄만 라이트 색으로 돌아간다',async()=>withBrowser(async browser=>{
  const {r}=curveFixture();r.doc.allocation.total=1000;Object.assign(r.item,{target:10,averagePrice:13000});r.prices.stocks['111111'].close=11500;r.render();r.element('purchaseAccountToggle').onclick();
  for(const note of ['', '합성 메모'])for(const theme of ['light','dark']){
    r.item.buyPlan.note=note;r.render();
    await browser.open(r.html(),theme);
    const checks=[
      ['.bp-gap b',{color:'#2f5bd6'}],
      ['.bp-acc-row.lead .bp-acc-rank',{color:'#2f5bd6',background:'color-mix(in srgb,#3d6be0 38%,transparent)'}],
      ['.bp-pill:not(.accent)',{color:'#4a5468',background:'#fff','border-top-color':'#d2d7e0'}],
      ['.bp-pill.accent',{color:'#2f5bd6',background:'#fff','border-top-color':'#d2d7e0'}],
      ['.bp-memo',{background:'rgba(128,128,128,.05)','border-top-color':'rgba(15,23,41,.06)'}],
      ['.bp-memo-text',{color:note?'#4a5468':'#6f798c'}]
    ];
    const rows=[];for(const [selector,want] of checks){const nodes=await browser.all(selector);assert.ok(nodes.length,selector);for(let index=0;index<nodes.length;index++)rows.push({selector,index,want,label:theme+' 인쇄 '+selector});}
    const darkScreen={
      '.bp-gap b':{color:'#93c5fd'},
      '.bp-acc-row.lead .bp-acc-rank':{color:'#dfe8ff',background:'color-mix(in srgb,#5282ff 38%,transparent)'},
      '.bp-pill:not(.accent)':{color:'#c7d0e0',background:'linear-gradient(180deg,#212736,#171c27)','border-top-color':'rgba(255,255,255,.09)'},
      '.bp-pill.accent':{color:'#749eff',background:'linear-gradient(180deg,#212736,#171c27)','border-top-color':'rgba(82,130,255,.28)'},
      '.bp-memo':{background:'rgba(255,255,255,.03)','border-top-color':'rgba(255,255,255,.05)'},
      '.bp-memo-text':{color:'#8c96a8'}
    };
    await browser.check(rows.map(row=>({...row,label:theme+' 화면 '+row.selector,want:theme==='dark'?darkScreen[row.selector]:row.want})),{width:393,touch:true});
    await browser.check(rows,{width:794,touch:false,media:'print'});
  }
}));
test('시세 갱신으로 기준선 순서가 바뀌어도 선택한 곡선 칩은 같은 회차를 보여 준다',()=>{
  const r=setup({price:9000,end:16000,budget:100,names:['25일선','55일선'],
    ma:{'25일선':10000,'55일선':13000}});
  const chip=()=>r.inputs('[data-curve-pick]').find(b=>b.attrs['aria-pressed']==='true');
  const first=r.input('[data-curve-pick="0"]');first.onclick();
  assert.equal(chip()?.dataset.curveRow,'buy:a:25일선:0');
  Object.assign(r.prices.stocks['111111'].ma,{'25일선':14000,'55일선':10000});r.render();
  assert.equal(chip()?.dataset.curvePick,'1');
  assert.equal(chip()?.dataset.curveRow,'buy:a:25일선:0');
  assert.match(r.html(),/<div class="bp-tip [^"]+"[^>]*><b>₩14000<\/b>/);
  chip().onclick();
  assert.equal(chip(),undefined);
});
test('이동평균선 곡선 카드는 제목을 숨긴다',()=>{
  const {chart}=curveFixture();
  assert.match(chart(),/^<section class="card bp-chart" aria-label="회차 기준가 곡선"><button class="bp-chart-reset" type="button" data-curve-reset="a" aria-label="현재가 보기"><\/button><div class="bp-plot">/);
  assert.doesNotMatch(chart(),/이평선 기준가|<h2\b/);
  assert.doesNotMatch(chart(),/완료 시 평단|현재 ₩|bp-legend|bp-stamp|bp-chart-sub|<line /,'완료 시 평단·현재가·범례·시세 기준·세로 보조선 없음');
  const vh=Number(chart().match(/<svg class="bp-svg" viewBox="0 0 325 (\d+)"/)[1]),lowY=Math.max(...chart().match(/<path d="([^"]+)" class="bp-line"/)[1].match(/-?[\d.]+/g).map(Number).filter((_,i)=>i%2===1)),fin=Number((chart().match(/y="([\d.]+)" class="bp-t mint" text-anchor="end">최종/)||[0,0])[1]);
  assert.ok(vh<=Math.ceil(Math.max(83+8,fin+3))&&vh>=Math.max(lowY+8,fin+3)-.5,`높이 ${vh}: 가장 낮은 점(${lowY.toFixed(1)}) 또는 '최종' 글자(${fin}) 바로 아래까지(빈 곳 없음)`);
  const ys=chart().match(/<path d="([^"]+)" class="bp-line"/)[1].match(/-?[\d.]+/g).map(Number).filter((_,i)=>i%2===1);
  assert.ok(ys.every(y=>y>=22-.05&&y<=83+.05),`기준가 곡선은 세로 22~83: ${Math.min(...ys)}~${Math.max(...ys)}`);
});
test('곡선 카드 기본: 현재가와 현재 보유 평단을 같은 가로 위치에 두고 도달이면 주황',()=>{
  const {r,chart,tip}=curveFixture(),[,align,left,top,price,avg]=tip();
  assert.ok(['c','sl','sr'].includes(align),`위(가운데) 또는 카드 상단 근처면 옆: ${align}`);assert.equal(price,'₩12080','윗줄 현재가(접두어 없음)');assert.ok(avg&&!/현재|평균|평단/.test(avg),'아랫줄 예상 평단(접두어 없음)');
  const xs=chart().match(/<path d="([^"]+)" class="bp-line"/)[1].match(/-?[\d.]+/g).map(Number).filter((_,i)=>i%2===0),pX=[24,116.3,208.7,301].map(x=>x/325*100);
  assert.ok(Number(left)>0&&Number(left)<pX[2],`현재가는 남은 첫 32주 회차 앞: ${left}%`);assert.ok(xs.length>0);
  assert.match(chart(),/class="bp-core warn"/,'강조 회차(32주)가 도달이면 주황');assert.doesNotMatch(chart(),/bp-x[^"]* sel/,'칩 강조 없음');
  assert.equal((chart().match(/r="3\.6" class="bp-avg-dot"/g)||[]).length,2,'현재 보유와 최종의 점');
  assert.match(chart(),/text-anchor="start">₩10692<\/text>/);assert.match(chart(),/text-anchor="end">₩12700<\/text>/);
  r.ctx.priceText=roundedWon;r.render(); // 위치를 확인할 때는 플래너와 같이 원 단위로 반올림한다.
  assert.match(chart(),/>최종 [\d,]+원<\/text>/);
});
test('곡선 카드 칩: 누르면 그 회차 기준가·예상 평단을 보이고, 같은 칩이나 카드의 다른 곳을 누르면 현재가로 돌아온다',()=>{
  const {r,chart,chip,tip}=curveFixture(),before=JSON.stringify(r.doc);
  chip('25일').onclick();let t=tip();assert.deepEqual([t[1],t[4]],['l','₩10692'],'첫 회차: 왼쪽 정렬');assert.doesNotMatch(chart(),/text-anchor="start">₩10692/,'시작 글자 숨김');assert.match(chart(),/text-anchor="end">₩12700/);
  assert.match(chart(),/<button class="bp-x first done sel mint"[^>]*aria-pressed="true" aria-label="25일 기준가 보기 · 매수 완료"[^>]*>25일<\/button>/,'완료 회차 칩은 민트');
  chip('32주').onclick();t=tip();assert.deepEqual([t[1],t[4]],['c','₩11882'],'중간 회차: 가운데');assert.match(chart(),/<button class="bp-x sel warn"[^>]*>32주<\/button>/,'도달 강조 회차 칩은 주황');
  assert.match(chart(),/text-anchor="start">₩10692/);assert.match(chart(),/text-anchor="end">₩12700/);
  chip('25월').onclick();t=tip();assert.deepEqual([t[1],t[4]],['sl','₩12700'],'끝 회차: 위쪽 여백이 좁아 표식 왼쪽에 둠');assert.doesNotMatch(chart(),/text-anchor="end">₩12700/,'끝 글자 숨김');assert.match(chart(),/<button class="bp-x last sel blue"[^>]*>25월<\/button>/,'예정 회차 칩은 파랑');
  chip('25월').onclick();assert.equal(tip()[4],'₩12080','같은 칩을 다시 누르면 현재가');assert.doesNotMatch(chart(),/ sel /);
  chip('80일').onclick();assert.equal(tip()[4],'₩11000');r.input('[data-curve-reset]').onclick();assert.equal(tip()[4],'₩12080','카드의 다른 곳을 누르면 현재가');assert.doesNotMatch(chart(),/aria-pressed="true"/);
  assert.equal(JSON.stringify(r.doc),before,'고르기·돌아오기는 기록을 바꾸지 않음');
  chip('32주').onclick();r.ctx.confirm=()=>true;const plan=JSON.stringify(r.item.buyPlan);r.edit();r.element('purchaseDelete').onclick();r.item.buyPlan=JSON.parse(plan);r.render();assert.equal(tip()[4],'₩12080','같은 종목에 계획이 다시 생기면 현재가부터');assert.doesNotMatch(r.html(),/ sel (?:mint|warn|blue)/,'계획을 지우면 고른 회차도 지움');
});
test('직접 입력 곡선 카드에서 회차를 바꾸거나 현재가로 돌아가도 제목과 저장 기록을 유지한다',()=>{
  const r=setup({manual:true,price:9500,interactiveFocus:true});r.item.shares=0;
  r.item.buyPlan.stages=[{id:'s1',price:10000,shares:8,amount:8},{id:'s2',price:9000,shares:8,amount:7.2}];
  r.doc.allocation.trades={'buy:previous:s1':{qty:1,price:8000,value:0.8,items:[{id:'a',shares:1}]}};
  const before=JSON.stringify(r.doc),storageKey='etf-planner-assets-v1';
  r.storage.set(storageKey,before);
  let saves=0;
  r.store.saveSection=()=>{saves++;};
  r.render();

  const chip=k=>r.input(`[data-curve-pick="${k}"]`);
  const view=r.element('buysView'),query=view.querySelector;
  view.querySelector=selector=>{
    const button=query(selector);
    if(button)button.focus=()=>{r.ctx.document.activeElement=button;};
    return button;
  };
  const assertState=(price,pressed,average)=>{
    const chart=r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)[0];
    assert.match(chart,/<h2 class="bp-chart-title">회차 기준가<\/h2>/);
    const tip=chart.match(/<div class="bp-tip [^"]+"[^>]*><b>([^<]+)<\/b><span>([^<]+)<\/span>/);
    assert.equal(tip?.[1],`₩${price}`);
    if(average!==undefined)assert.equal(tip?.[2],`₩${average}`);
    assert.deepEqual(r.inputs('[data-curve-pick]').map(b=>b.attrs['aria-pressed']),pressed);
  };

  assertState(9500,['false','false']);
  r.ctx.document.activeElement=chip(0);
  chip(0).onclick();assertState(10000,['true','false'],10000);
  assert.equal(r.ctx.document.activeElement,chip(0),'다시 그린 뒤 같은 회차 칩에 초점 유지');
  chip(1).onclick();assertState(9000,['false','true'],9500);
  chip(1).onclick();assertState(9500,['false','false']);
  chip(0).onclick();
  const reset=()=>r.input('[data-curve-reset]');
  r.ctx.document.activeElement=reset();
  reset().onclick();assertState(9500,['false','false']);
  assert.equal(r.ctx.document.activeElement,reset(),'현재가 버튼에 초점 유지');
  assert.equal(saves,0);
  assert.equal(r.storage.get(storageKey),before);
  assert.equal(JSON.stringify(r.doc),before);
});
test('곡선 카드 겹: 위 자리 말풍선(z-index 1)은 곡선 SVG(z-index 2) 아래, 옆·아래 자리(z-index 3)는 위에 놓이고 곡선 면은 카드 배경 위에 완료·예정 색을 그린다',()=>{
  const {chart}=curveFixture(),c=chart();
  assert.match(c,/<div class="bp-plot"><div class="bp-tip (?:[lcr](?: below)?|s[lr])"[^>]*>[\s\S]*?<\/div><div class="bp-area"/,'DOM에서 말풍선이 곡선 면보다 먼저 나옴');
  const area = c.match(/<div class="bp-area" aria-hidden="true" style="clip-path:url\(#bpAreaClip\);--bp-area-top:[\d.]+%;--bp-area-start:([\d.]+)%;--bp-area-end:([\d.]+)%">([\s\S]*?)<\/div><svg/);
  assert.ok(area,'곡선 아래 배경은 SVG 앞의 별도 HTML 면');
  assert.match(area[3],/<span class="bp-area-done"><\/span>\s*<span class="bp-area-next"><\/span>/,'완료 면과 예정 면을 차례로 그림');
  assert.ok((Number(area[2])-Number(area[1]))*325/100>=40,'두 면이 최소 40px에 걸쳐 이어짐');
  const areaPath=c.match(/<clipPath id="bpAreaClip" clipPathUnits="objectBoundingBox"><path transform="scale\(([^ ]+) ([^ ]+)\)" d="([^"]+)"/);
  const [width,height]=c.match(/viewBox="0 0 (\d+) (\d+)"/).slice(1).map(Number);
  assert.deepEqual(areaPath.slice(1,3).map(Number),[1/width,1/height],'그래프 폭·높이로 잘라낸 면을 맞춤');
  const curve=c.match(/<path d="([^"]+)" class="bp-line"/)[1];
  assert.ok(areaPath[3].startsWith(curve+' L'),'차트 면은 실제 기준가 곡선을 따라 잘림');
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8');
  assert.match(css,/:root\[data-theme=dark\] \.bp \.bp-chart\{--bpc-bg:#111520;--bpc-line:#22293d;--bpc-mint:#34d399;--bpc-orange:var\(--bpc-blue\);--bpc-blue:#5b8cff;--bpc-done-top:rgba\(57,208,139,\.22\);--bpc-next-top:rgba\(57,119,246,\.28\);--bpc-tip-top:#252f49;--bpc-tip-bot:#161d30;--bpc-tip-line:rgba\(255,255,255,\.16\);--bpc-tip-text:#f8fafc;--bpc-title:#f8fafc\}/);
  assert.match(css,/\.bp \.card\.bp-chart\{background:var\(--bpc-bg\);border:1px solid var\(--bpc-line\);border-radius:20px;padding:14px 18px 11px\}/);
  assert.match(css,/\.bp-plot\{position:relative;margin-top:10px;margin-bottom:2px\}/);
  assert.match(css,/\.bp-plot \.bp-svg\{position:relative;z-index:2;/,'곡선 SVG는 z-index 2');
  assert.match(css,/\.bp-area\{position:absolute;inset:0;z-index:2;pointer-events:none;background:var\(--bpc-bg\)\}/,'밑면은 카드와 같은 CSS 배경');
  assert.match(css,/\.bp-area>span\{[^}]+background:linear-gradient\(var\(--bp-area-color\),transparent\);[^}]+mask-image:var\(--bp-area-mask\)/);
  assert.match(css,/\.bp-area-done\{[^}]+linear-gradient\(to right,#000 var\(--bp-area-start\),transparent var\(--bp-area-end\)\)/);
  assert.match(css,/\.bp-area-next\{[^}]+linear-gradient\(to right,transparent var\(--bp-area-start\),#000 var\(--bp-area-end\)\)/);
  assert.match(css,/\.bp-tip\{position:absolute;z-index:1;/,'위 자리 말풍선은 z-index 1');
  assert.match(css,/\.bp-tip\.below\{z-index:3;/,'아래 자리 말풍선은 z-index 3');
  assert.match(css,/\.bp-tip\.sl,\.bp-tip\.sr\{z-index:3\}/,'양옆 자리 말풍선은 z-index 3');
  assert.match(css,/\.bp-tip\{[^}]*border-radius:10px;background:linear-gradient\(180deg,var\(--bpc-tip-top\) 0%,var\(--bpc-tip-bot\) 100%\);box-shadow:inset 0 1px 0 rgba\(255,255,255,\.18\)/);
  assert.doesNotMatch(css.match(/\.bp-tip\{[^}]*\}/)[0],/opacity|backdrop-filter/,'반투명 없음');assert.match(css,/\.bp-avg\{[^}]*stroke-dasharray:4 4;/);
  assert.match(css,/\.bp-tip b\{font-size:12px;font-weight:800;/);assert.match(css,/\.bp-tip span\{font-size:11px;font-weight:600;/);
});
test('곡선 카드: 앞 회차 건너뛰고 둘째를 부분 체결해도 선과 면에 완료 색이 없다',()=>{
  const r=setup({manual:true,price:10500,completionHistory:true,seed(_doc,it){
    Object.assign(it,{shares:3,averagePrice:10500});
    it.buyPlan.stages=[10000,9000,8000].map((price,i)=>({id:`s${i}`,price,shares:4}));
  }});
  r.change('[data-purchase-shares][data-stage="1"]',1);
  assert.equal(r.item.buyPlan.stages[1].partial,true);
  assert.ok(r.item.buyPlan.stages.every(s=>!s.done));
  const c=r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)[0];
  const gradient=c.match(/<linearGradient id="bpStroke"[^>]*>(.*?)<\/linearGradient>/s)[1];
  assert.match(gradient,/^<stop offset="0\.0%" style="stop-color:var\(--bpc-blue\)/);
  assert.match(gradient,/var\(--bpc-orange\)/,'부분 체결 지점 강조 유지');
  assert.doesNotMatch(gradient,/--bpc-mint/);
  assert.doesNotMatch(c,/class="bp-area-done"/);
  assert.match(c,/class="bp-area-next"/);
});
test('곡선 카드: 둘째만 완료하고 셋째 부분 체결 시 첫 구간은 예정이고 둘째만 완료 색이다',()=>{
  const r=setup({manual:true,price:10500,completionHistory:true,seed(_doc,it){
    Object.assign(it,{shares:3,averagePrice:10500});
    it.buyPlan.stages=[10000,9000,8000,7000].map((price,i)=>({id:`s${i}`,price,shares:4}));
  }});
  r.change('[data-purchase-shares][data-stage="1"]',4);
  r.change('[data-purchase-shares][data-stage="2"]',1);
  assert.deepEqual(Array.from(r.item.buyPlan.stages,s=>s.done?'완료':s.partial?'부분':'미체결'),['미체결','완료','부분','미체결']);
  const c=r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)[0];
  const gradient=c.match(/<linearGradient id="bpStroke"[^>]*>(.*?)<\/linearGradient>/s)[1];
  const stops=[...gradient.matchAll(/offset="([\d.]+)%" style="stop-color:var\(--bpc-(\w+)\)/g)].map(([,x,t])=>[Number(x),t]);
  const around=x=>[stops.findLast(([o])=>o<=x)?.[1],stops.find(([o])=>o>=x)?.[1]];
  assert.match(c,/<path d="M12\.0 [^"]+" class="bp-line"/);
  assert.deepEqual(around(0),['blue','blue'],'첫 회차와 왼쪽 현재가 연장 선분');
  assert.deepEqual(around(100/3),['mint','mint'],'둘째 완료 기준가');
  assert.deepEqual(around(200/3),['orange','orange'],'셋째 부분 체결 강조');
  assert.deepEqual(around(100),['blue','blue'],'넷째 미체결');
  const mask=(kind)=>c.match(new RegExp(`class="bp-area-${kind}" style="--bp-area-mask:linear-gradient\\(to right,([^"]+)\\)"`))?.[1];
  assert.match(mask('done')??'',/^transparent 0\.000%,transparent [\d.]+%,#000 [\d.]+%,#000 [\d.]+%,transparent [\d.]+%,transparent 100\.000%$/,'완료 면은 둘째 주변 밴드 한 개');
  assert.equal(mask('next'),mask('done').replace(/transparent|#000/g, v=>v==='transparent'?'#000':'transparent'),'선의 완료/예정 경계를 면에도 같은 위치로 적용');
});
test('저장된 계획 검색: 계획이 둘 이상이면 검색 칸을 두고 이름·계좌·코드로 거르며(띄어 쓴 단어 모두 포함), 결과가 없으면 안내하고 다시 그려도 검색어를 유지한다',()=>{
  const r=setup();assert.doesNotMatch(r.html(),/id="purchasePlanSearch"/,'계획이 하나면 검색 칸 없음');
  r.doc.allocation.groups.push({id:'g2',name:'ISA',items:[{id:'k',name:'가상 미국배당 ETF',ticker:'458730',shares:1,buyPlan:{stages:[{id:'s',price:100,shares:1,amount:0.01}]}},{id:'m',name:'가상 국내 ETF',ticker:'069500',shares:1,buyPlan:{stages:[{id:'s',price:100,shares:1,amount:0.01}]}}]});r.render();
  assert.match(r.html(),/<label class="plan-search"><span aria-hidden="true">⌕<\/span><input type="search" id="purchasePlanSearch" value="" placeholder="종목·계좌·코드 검색" aria-label="저장된 계획 검색"/);
  const cells=()=>Object.fromEntries([...r.html().matchAll(/<div class="plan-cell" data-plan-search="([^"]*)"><button class="plan-item[^"]*"[^>]*data-purchase-select="([^"]+)"/g)].map(m=>[m[2],m[1]]));
  assert.match(cells().k,/가상 미국배당 etf/);assert.match(cells().k,/isa/);assert.match(cells().k,/458730/);
  const hidden=new Map(),search=r.element('purchasePlanSearch'),none=r.element('purchasePlanNone');
  const orig=r.ctx.document.querySelectorAll;r.ctx.document.querySelectorAll=sel=>sel==='[data-plan-search]'?Object.entries(cells()).map(([id,words])=>{const o={dataset:{planSearch:words},set hidden(v){hidden.set(id,v);}};return o;}):orig(sel);
  search.value='미국 isa';search.oninput();assert.deepEqual([...hidden].filter(([,h])=>!h).map(([id])=>id),['k'],'두 단어를 모두 포함하는 계획만');assert.equal(none.hidden,true);
  search.value='없는계획';search.oninput();assert.deepEqual([...hidden].filter(([,h])=>!h).map(([id])=>id),[]);assert.equal(none.hidden,false,'결과 없음 안내');
  r.ctx.document.querySelectorAll=orig;r.render();assert.match(r.html(),/id="purchasePlanSearch" value="없는계획"/,'다시 그려도 검색어 유지');
});
test('곡선 카드 하락형: 끝 가격과 최종 평단은 두 점의 바깥쪽을 우선하고, 끝 회차를 골라도 최종 평단은 빈자리에 표시한다',()=>{
  const r=setup({manual:true,price:11750});r.item.shares=0;r.item.buyPlan.stages=[12000,11500,11000,10500,10000].map((price,i)=>({id:`s${i}`,price,shares:8,amount:price*8/1e4}));r.render();
  const html=()=>r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)[0];
  const d=html().match(/<path d="([^"]+)" class="bp-line"/)[1].match(/-?[\d.]+/g).map(Number),endY=d.at(-1),avgEnd=Number(html().match(/<circle cx="[\d.]+" cy="([\d.]+)" r="3\.6" class="bp-avg-dot"\/><text/)[1]);
  const endLabel=Number(html().match(/<text x="325\.0" y="([\d.]+)" class="bp-t blue" text-anchor="end">₩10000<\/text>/)[1]),fin=Number(html().match(/<text x="325\.0" y="([\d.]+)" class="bp-t mint" text-anchor="end">최종 /)[1]);
  assert.ok(avgEnd<endY,'하락형: 평단 끝점이 위');assert.ok(endLabel>endY,`끝 가격은 끝점 아래(${endLabel} > ${endY})`);assert.ok(fin<avgEnd,`'최종'은 평단 점 위(${fin} < ${avgEnd})`);
  r.inputs('[data-curve-pick]').at(-1).onclick();
  assert.doesNotMatch(html(),/>₩10000<\/text>/,'끝 회차를 골라 끝 가격 숨김');
  const picked=Number(html().match(/y="([\d.]+)" class="bp-t mint" text-anchor="end">최종 /)?.[1]);
  assert.ok(Number.isFinite(picked)||html().includes('최종 평단(보유 포함)'),'말풍선 위치에 맞춰 최종 값을 잃지 않는다');
  assert.match(html(),/r="3\.6" class="bp-avg-dot"/,'평단 점은 남김');
  assert.match(html(),/<text x="2\.0" y="10\.0" class="bp-t mint" text-anchor="start">₩12000<\/text>/,'하락형 시작 가격은 점 위(22-12=10)');
  r.inputs('[data-curve-pick]')[0].onclick();assert.doesNotMatch(html(),/text-anchor="start">₩12000</,'시작 회차 선택 시 시작 글자 숨김');
});
for(const current of [13200,13250])test(`완료 곡선의 원장이 없으면 현재 점만 두고 최종 평단 ${current}원 시세에서도 유지한다`,()=>{
  const r=setup({manual:true,price:current});
  r.ctx.priceText=roundedWon;r.item.averagePrice=13600;
  r.item.buyPlan.stages=[14400,13500,12900].map((price,i)=>({
    id:`s${i}`,price,shares:1,amount:price/1e4,actual:price/1e4,done:true
  }));
  r.render();const html=()=>r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)[0];
  const check=()=>{assert.match(html(),/13,600원/);assert.equal(missingHistory(r),true);
    assert.equal((html().match(/class="bp-avg-dot"/g)||[]).length,1);};
  check();r.input('[data-curve-pick="0"]').onclick();check();
  assert.doesNotMatch(html(),/text-anchor="start">14,400원<\/text>/,'첫 회차 자체 가격은 숨김');
  r.input('[data-curve-pick="2"]').onclick();check();assert.doesNotMatch(html(),/text-anchor="end">12,900원<\/text>/);
});
test('긴 최종 평단은 원장이 없어도 현재 점과 함께 전체 숫자를 표시한다',()=>{
  const r=setup({manual:true,price:9500000000});
  r.ctx.priceText=roundedWon;r.item.averagePrice=9696374667;
  r.item.buyPlan.stages=[9999990000,9832345000,9256789000].map((price,i)=>({
    id:`s${i}`,price,shares:1,amount:price/1e4,actual:price/1e4,done:true
  }));
  r.render();assert.match(r.html(),/9,696,374,667원/);
  assert.match(r.html(),/class="bp-avg-dot"/);assert.equal(missingHistory(r),true);
});

test('곡선의 시작 가격도 이어지는 기준가 선과 겹치면 점 위의 열린 자리로 옮긴다',()=>{
  const r=setup({manual:true,price:12300});
  r.ctx.priceText=roundedWon;
  r.item.buyPlan.stages=[11900,12900,12000,12900,11900].map((price,i)=>({
    id:`s${i}`,price,shares:1,amount:price/1e4,actual:price/1e4,done:true
  }));
  r.render();
  const svg=r.html().match(/<svg class="bp-svg"[\s\S]*?<\/svg>/)[0];
  const firstY=Number(svg.match(/<path d="M[\d.]+ ([\d.]+)[^"]+" class="bp-line"/)[1]);
  const labelY=Number(svg.match(/<text x="2\.0" y="([\d.]+)" class="bp-t mint" text-anchor="start">11,900원<\/text>/)?.[1]);
  assert.ok(labelY<firstY-12,`시작 가격 글자가 겹친 기본 자리보다 위에 보임 (${labelY}, 시작점 ${firstY})`);
});

test('곡선 카드: 현재가 표식이 시작 가격의 기본 자리를 덮으면 피하고, 첫 회차를 고르면 숨긴다',()=>{
  const r=setup({manual:true,price:10300});r.item.buyPlan.stages=[10000,10600,10200,11000,10800,11500].map((price,i)=>({id:`s${i}`,price,shares:8,amount:price*8/1e4}));r.render();
  const html=()=>r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)[0],cx=Number(html().match(/<circle cx="([\d.]+)" cy="[\d.]+" r="12" class="bp-halo/)[1]);
  assert.ok(cx<60,`현재가 10300은 시작점(10000) 바로 옆: ${cx}`);
  const labelY=()=>Number(html().match(/y="([\d.]+)" class="bp-t mint" text-anchor="start">₩10000<\/text>/)?.[1]);
  assert.ok(labelY()<59,'시작 가격은 표식보다 위로 이동');
  for(const row of r.item.buyPlan.stages.slice(0,3))Object.assign(row,{done:true,actual:row.amount});
  r.prices.stocks['111111'].close=11300;r.render();
  const far=Number(html().match(/<circle cx="([\d.]+)" cy="[\d.]+" r="12" class="bp-halo/)[1]);
  assert.ok(far>120&&labelY()>59,'완료·예정 사이로 표식이 옮겨가면 시작 가격은 기준점 가까이에 표시');
  r.inputs('[data-curve-pick]')[0].onclick();
  assert.doesNotMatch(html(),/text-anchor="start">₩10000</,'시작 회차 선택 시 숨김');
});
// 모바일 계획 목록 창: 종류별 계획을 일부러 섞은 순서(자산 배분 순서)로 넣는다.
function planSheetSetup(){
  const r=setup({manual:true,seed(doc,it){
    it.buyPlan.stages=[{id:'a1',price:9000,shares:1},{id:'a2',price:8000,shares:1}];
    const add=(id,name,ticker,buyPlan,extra={})=>({id,name,ticker,shares:1,buyPlan,...extra});
    doc.allocation.groups[0].items.unshift(add('goal','목표 채운 ETF','100001',{stages:[{id:'g',price:100,shares:1,done:true,actual:.01}]},{target:0,shares:1000}));
    doc.allocation.groups[0].items.push(
      add('full','다 산 ETF','100002',{stages:[{id:'f',price:100,shares:1,done:true,actual:.01}]}),
      add('dip','기다리는 ETF','100003',{wait:{line:'25선'}}),
      add('up','오르는 ETF','100004',{stages:[{id:'u1',price:100,shares:1,done:true,actual:.01},{id:'u2',price:105,shares:1},{id:'u3',price:110,shares:1}]}),
      add('none','시세 없는 ETF','100005',{stages:[{id:'n',price:100,shares:1}]}),
      add('due','살 차례 ETF','100006',{stages:[{id:'d1',price:120,shares:1},{id:'d2',price:110,shares:1},{id:'d3',price:90,shares:1}]}),
      add('hit','선에 닿은 ETF','100007',{wait:{line:'25선'}}),
      add('part','일부 체결 ETF','100008',{stages:[{id:'p1',price:120,shares:1,plannedShares:3,partial:true,actual:.01},{id:'p2',price:80,shares:1}]}));
  }});
  const quote=(close,ma)=>({kind:'국내',close,asOf:'2026-01-02',...(ma?{ma:{'25선':ma}}:{})});
  Object.assign(r.prices.stocks,{100001:quote(100),100002:quote(100),100003:quote(1000,980),100004:quote(102),100006:quote(100),100007:quote(950,980),100008:quote(100)});
  r.ctx.matchMedia=()=>({matches:true});r.render();
  const sheet=()=>r.html().match(/<section class="plan-sheet[\s\S]*?<\/section>/)?.[0];
  const cells=()=>[...sheet().matchAll(/<div class="plan-cell" data-plan-search="[^"]*" data-plan-group="(\w+)"(?: style="--ps-fill:([\d.]+)%")?><button class="ps-row([^"]*)"[^>]*data-purchase-select="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)].map(([,group,fill,cls,id,body])=>({group,fill:Number(fill||0),cls,id,text:visibleText(body.replace(/<\/(?:strong|em|span|b)>/g,'$&|')).split('|').map(t=>t.trim()).filter(Boolean)}));
  return {r,sheet,cells,open:()=>r.element('purchasePlansToggle').onclick(),pick:id=>r.inputs('[data-purchase-select]').find(b=>b.dataset.purchaseSelect===id)};
}
test('모바일 계획 목록 창: 살 차례 → 기준가에 가까운 순 → 완료로 보이고, 줄마다 도달·남은 %·다음 회차·대기 선을 적으며 기록과 PC 목록은 그대로다',()=>{
  const {r,sheet,cells,open}=planSheetSetup(),before=JSON.stringify(r.doc);assert.equal(sheet(),undefined,'닫혀 있으면 그리지 않음');
  const side=()=>r.html().match(/<aside class="side card"[\s\S]*?<\/aside>/)?.[0],pc=side();assert.ok(pc);
  open();assert.equal(side(),undefined,'창이 열리면 같은 id의 옆 목록은 그리지 않음');
  assert.deepEqual(cells().map(c=>c.id),['due','hit','dip','up','a','part','none','goal','full']);
  assert.deepEqual(Object.fromEntries(cells().map(c=>[c.id,[c.group,...c.text]])),{
    due:['due','살 차례 ETF','1·2차 · 0/3회','2회 도달'],hit:['due','선에 닿은 ETF','25선 도달','도달'],
    dip:['wait','기다리는 ETF','25선까지 기다림','−2%','내리면 매수'],up:['run','오르는 ETF','다음 2차 · 1/3회','+2.9%','오르면 매수'],
    a:['run','테스트 종목','다음 1차 · 0/2회','−10%','내리면 매수'],part:['run','일부 체결 ETF','다음 2차 · 0/2회 · 부분 체결 1회','−20%','내리면 매수'],
    none:['run','시세 없는 ETF','0/1회','시세 대기'],goal:['done','목표 채운 ETF','보는 중','목표 도달'],full:['done','다 산 ETF','매수 완료']});
  assert.deepEqual(Object.fromEntries(cells().filter(c=>c.fill).map(c=>[c.id,c.fill])),{up:33.3},'카드 윗줄은 다 산 회차의 비율이고 부분 체결은 세지 않음');
  assert.match(sheet(),/id="purchaseSheetCount">9</);assert.equal(r.element('purchaseMain').inert,true,'뒤 화면은 누르거나 초점을 둘 수 없음');
  r.element('purchasePlansBackdrop').onclick();assert.equal(sheet(),undefined);assert.equal(side(),pc,'닫으면 옆 목록은 같은 모양');assert.equal(r.element('purchaseMain').inert,false);
  assert.equal(JSON.stringify(r.doc),before,'열고 닫기는 기록과 순서를 바꾸지 않음');
  r.ctx.matchMedia=()=>({matches:false});open();assert.equal(sheet(),undefined,'PC에서는 창을 열지 않음');
});
test('모바일 계획 목록 창: 도달 회차는 같은 선의 3회까지 묶어 적고, 그보다 많거나 선이 섞이면 첫 회차와 나머지 수로 적는다',()=>{
  const {r,cells,open}=planSheetSetup(),plan=r.doc.allocation.groups[0].items.find(it=>it.id==='due').buyPlan;
  const text=n=>{plan.stages=Array.from({length:n},(_,i)=>({id:`d${i}`,price:120,shares:1}));r.render();return cells().find(c=>c.id==='due').text.slice(1);};
  open();assert.deepEqual(text(1),['1차 · 0/1회','1회 도달']);assert.deepEqual(text(3),['1·2·3차 · 0/3회','3회 도달']);assert.deepEqual(text(4),['1차 외 3회 · 0/4회','4회 도달']);
  const w=setup({names:['25일선','50일선'],end:null,budget:4800,price:10001,ma:{'25일선':10000,'50일선':13000}}),names=close=>{w.prices.stocks['111111'].close=close;w.render();return visibleText(w.html().match(/<span class="ps-sub">[\s\S]*?<\/span>/)[0]);};
  w.ctx.matchMedia=()=>({matches:true});w.element('purchasePlansToggle').onclick();
  assert.equal(names(10001),'25일선 1차 · 0/4회');assert.equal(names(12500),'25일선 1·2·3차 · 0/4회');assert.equal(names(13000),'25일선 1차 외 3회 · 0/4회','선이 섞임');
  w.item.buyPlan.buys=Object.fromEntries([0,1].map(i=>[`25일선:${i}`,{done:true,price:10000+i*1000,shares:1,actual:1}]));assert.equal(names(13000),'25일선 3차 외 1회 · 2/4회','둘이어도 선이 다르면 묶지 않음');
  assert.match(w.html(),/data-plan-group="due" style="--ps-fill:50\.0%"/,'살 차례여도 완료 비율을 보임');
});
test('모바일 계획 목록 창: 화면 순서가 자산 배분 순서와 달라도 누른 줄의 계획을 열고 길게 누르면 그 계획의 이름을 바꾼다',()=>{
  for(const id of ['due','hit','dip','up','a','part','none','goal','full']){
    const {r,sheet,open,pick}=planSheetSetup();open();
    pick(id).oncontextmenu({preventDefault(){}});pick(id).ontouchstart({touches:[{clientX:0,clientY:0}]});pick(id).oncontextmenu({preventDefault(){}});
    assert.equal(r.names.map(d=>d.id).join(),id);
    pick(id).ontouchend({preventDefault(){}});pick(id).onclick();
    assert.equal(sheet(),undefined,'고르면 닫힘');assert.match(r.html(),new RegExp(`class="plan-item active[^>]*data-purchase-select="${id}"`),id);
  }
});
test('모바일 계획 목록 창의 도달·다음 회차는 계획을 열었을 때 요약 카드와 같다',()=>{
  const {r,cells,open,pick}=planSheetSetup();open();const list=Object.fromEntries(cells().map(c=>[c.id,c.text]));
  for(const id of ['due','up','a','part']){
    pick(id).onclick();const badge=visibleText(r.html().match(/<strong class="bp-now">[^<]*<\/strong>(<span[\s\S]*?<\/span>)/)[1]),row=list[id].join(' ');
    const due=badge.match(/도달 (\d+)회/);if(due)assert.ok(row.includes(`${due[1]}회 도달`),`${badge} / ${row}`);
    else{const [,label,gap]=badge.match(/^다음 (.+) (\S+%)$/);assert.ok(row.includes(`다음 ${label} ·`)&&row.includes(gap),`${badge} / ${row}`);}
    open();
  }
});
test('모바일 계획 목록 창: 거르기는 있는 묶음만 보이고, 검색 중에는 모든 계획에서 찾으며, 닫으면 처음 상태로 돌아간다',()=>{
  const {r,sheet,open}=planSheetSetup();open();
  const chips=()=>[...sheet().matchAll(/data-plan-filter="(\w+)" aria-pressed="(\w+)">([^<]*)<b>(\d+)</g)].map(([,key,on,label,n])=>`${label.trim()} ${n}${on==='true'?'*':''}`);
  assert.deepEqual(chips(),['전체 9*','살 차례 2','진행 4','대기 1','완료 2']);
  const hidden=new Map(),orig=r.ctx.document.querySelectorAll;
  r.ctx.document.querySelectorAll=sel=>sel==='[data-plan-search]'?[...(sheet()||'').matchAll(/data-plan-search="([^"]*)" data-plan-group="(\w+)"[^>]*><button[^>]*data-purchase-select="([^"]+)"/g)].map(([,words,group,id])=>({dataset:{planSearch:words,planGroup:group},set hidden(v){hidden.set(id,v);}})):orig(sel);
  const shown=()=>[...hidden].filter(([,h])=>!h).map(([id])=>id),filter=key=>r.inputs('[data-plan-filter]').find(b=>b.dataset.planFilter===key).onclick();
  filter('due');assert.deepEqual(shown(),['due','hit']);assert.equal(chips()[1],'살 차례 2*');
  const search=r.element('purchasePlanSearch');search.value='etf 오르는';search.oninput();assert.deepEqual(shown(),['up'],'거르던 묶음 밖에서도 찾음');
  assert.equal(r.element('purchaseSheetName').textContent,'검색 결과');assert.equal(r.element('purchaseSheetCount').textContent,'1');
  r.element('purchasePlanClear').onclick();assert.deepEqual(shown(),['due','hit'],'지우면 거르던 묶음으로');assert.equal(r.element('purchaseSheetName').textContent,'분할매수');assert.equal(r.element('purchaseSheetCount').textContent,'9');
  r.prices.stocks['100006'].close=130;r.prices.stocks['100007'].close=990;r.render();assert.equal(chips()[0],'전체 9*','거르던 묶음이 비면 전체로');assert.ok(!chips().some(c=>c.startsWith('살 차례')));
  filter('done');r.element('purchaseSheetClose').onclick();open();assert.equal(chips()[0],'전체 9*');assert.match(sheet(),/id="purchasePlanSearch" value=""/);
});
test('모바일 계획 목록 창: 다시 그려도 보던 위치를 유지하고 움직임은 열 때 한 번이며, 손잡이·끌어내리기·뒤로 가기(CloseWatcher)·＋ 추가로 닫힌다',()=>{
  const {r,sheet,open}=planSheetSetup(),watchers=[];r.element('purchasePlans').style={};
  r.ctx.CloseWatcher=class{constructor(){this.live=true;watchers.push(this);}destroy(){this.live=false;}};
  open();assert.match(sheet(),/class="plan-sheet enter"/);const body=r.element('purchaseSheetBody');body.scrollTop=140;body.onscroll();r.render();
  assert.match(sheet(),/class="plan-sheet"/,'다시 그릴 때는 움직이지 않음');assert.equal(r.element('purchaseSheetBody').scrollTop,140);
  r.element('purchaseSheetClose').onclick();assert.equal(sheet(),undefined);assert.equal(watchers[0].live,false,'닫으면 뒤로 가기 감시도 끝냄');
  open();assert.equal(r.element('purchaseSheetBody').scrollTop,0,'새로 열면 맨 위');
  watchers[1].onclose();assert.equal(sheet(),undefined,'뒤로 가기');watchers[0].onclose();assert.equal(sheet(),undefined);
  const drag=(...ys)=>{const head=r.element('purchaseSheetHead');head.ontouchstart({touches:[{clientY:100}]});for(const y of ys)head.ontouchmove({touches:[{clientY:y}],cancelable:true,preventDefault(){}});head.ontouchend();};
  open();drag(160);assert.ok(sheet(),'조금 끌면 제자리');assert.equal(r.element('purchasePlans').style.transform,'');drag(300,150);assert.ok(sheet(),'되돌리면 제자리');drag(300);assert.equal(sheet(),undefined,'많이 끌면 닫힘');
  open();r.element('purchaseSheetClose').onpointerdown({button:0,preventDefault(){}});drag(300);assert.equal(sheet(),undefined,'손잡이를 누른 상태에서 끌어도 그리기를 미루지 않고 닫힘');
  open();r.element('addPurchase').onclick();assert.equal(sheet(),undefined,'추가 창 뒤에 목록 창을 남기지 않음');
});
test('모바일 계획 목록 창: 알림·자산 배분에서 계획을 고르거나 다른 탭으로 가면 닫히고 뒤로 가기 감시도 끝난다',()=>{
  const {r,sheet,open}=planSheetSetup(),watchers=[];r.ctx.CloseWatcher=class{constructor(){this.live=true;watchers.push(this);}destroy(){this.live=false;}};
  const item=id=>r.doc.allocation.groups[0].items.find(it=>it.id===id);
  for(const go of [()=>r.planner.select('up'),()=>r.planner.selectRecord(item('due')),()=>r.planner.closePlans()]){
    open();assert.ok(sheet());go();assert.equal(watchers.at(-1).live,false);r.render();assert.equal(sheet(),undefined);
  }
  assert.match(r.html(),/class="plan-item active[^>]*data-purchase-select="due"/);
});
test('모바일 계획 목록 창: 키보드가 가린 높이만큼 올리고, 확대 중에는 올리지 않으며, 계획 이름은 글자로만 넣는다',()=>{
  const {r,sheet,open}=planSheetSetup();r.item.name='<img src=x> & "ETF"';const style=new Map();
  r.element('purchasePlans').style={setProperty:(k,v)=>style.set(k,v)};r.ctx.innerHeight=852;r.ctx.visualViewport={height:552,offsetTop:20,scale:1,addEventListener(){}};
  open();assert.deepEqual([...style],[['--ps-keyboard','280px'],['--ps-shift','20px']]);assert.match(sheet(),/<strong>&lt;img src=x&gt; &amp; &quot;ETF&quot;<\/strong>/);
  r.ctx.visualViewport={height:426,offsetTop:200,scale:2,addEventListener(){}};r.render();assert.deepEqual([...style],[['--ps-keyboard','0px'],['--ps-shift','0px']]);
});
test('CSS: 분할매수 스타일시트는 괄호 짝이 맞아 모바일 전용 블록이 닫히고, 그 뒤 규칙(.bp-count·.bp-chart 등)은 모든 폭에 적용된다',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8');let depth=0;const top=new Set();
  for(let i=0;i<css.length;i++){const ch=css[i];if(ch==='{'){if(depth===0)top.add(css.slice(css.lastIndexOf('}',i)+1,i).trim().split('\n').pop());depth++;}else if(ch==='}'){depth--;assert.ok(depth>=0,`닫는 괄호가 많음(${i})`);}}
  assert.equal(depth,0,'괄호 짝');
  for(const sel of ['.bp-count','.bp-plot','.bp-tip','.bp-xaxis'])assert.ok([...top].some(s=>s===sel||s.startsWith(sel+'{')||s===sel),`${sel}은 최상위 규칙`);
  assert.equal((css.match(/\n\.plan-sheet\{/g)||[]).length,1,'계획 목록 창 선언은 하나');assert.doesNotMatch(css,/plans-open>\.side/,'이름 아래로 펼치던 옛 규칙은 남지 않음');
});
test('곡선 카드: 그래프는 실제 폭(px)으로 그리며, 말풍선·곡선 면·SVG 아래의 칩 줄은 .bp-plot 밖에 둔다',()=>{
  const {r,chart}=curveFixture();assert.match(chart(),/<\/svg><\/div><div class="bp-xaxis">/,'.bp-plot은 SVG 뒤에서 닫힘');
  const view=r.element('buysView'),orig=view.querySelector;let renders=0;const html0=r.html();
  for(const w of [290,600]){view.querySelector=sel=>sel==='.bp-plot'?{clientWidth:w}:orig?.call(view,sel);r.render();
    assert.match(chart(),new RegExp(`<svg class="bp-svg" viewBox="0 0 ${w} \\d+"`),`실제 폭 ${w}px로 다시 그림`);
    const xs=chart().match(/<path d="([^"]+)" class="bp-line"/)[1].match(/-?[\d.]+/g).map(Number).filter((_,i)=>i%2===0);assert.ok(Math.abs(xs.at(-1)-(w-24))<.1,'끝점은 오른쪽 24px 안');}
  view.querySelector=orig;assert.ok(html0.length>0);
});
test('곡선 카드: 강조 회차에 기준가가 없으면 선·면을 마지막 완료 지점(없으면 처음)에서 같이 나눈다',()=>{
  const r=setup({manual:true,price:12500});r.item.buyPlan.stages=[{id:'s0',price:11000,shares:5,amount:5.5,done:true,actual:5.5},{id:'s1',price:null,shares:3,plannedShares:10,partial:true,actual:3},{id:'s2',price:12000,shares:10,amount:12},{id:'s3',price:13000,shares:10,amount:13}];r.render();
  const c=r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)[0],x0=Number(c.match(/<path d="M([\d.]+) [^"]+" class="bp-line"/)[1]);
  assert.match(c,/<linearGradient id="bpStroke"[^>]*><stop offset="0\.0%" style="stop-color:var\(--bpc-mint\);stop-opacity:1"\/><stop offset="0\.0%" style="stop-color:var\(--bpc-mint\);stop-opacity:1"\/><stop offset="6\.0%" style="stop-color:var\(--bpc-blue\);stop-opacity:1"\/>/,'선: 마지막 완료 지점(첫 점)까지 민트, 그 뒤 파랑');
  {const [a1,a2]=c.match(/--bp-area-start:(-?[\d.]+)%;--bp-area-end:([\d.]+)%/).slice(1).map(Number),width=Number(c.match(/viewBox="0 0 (\d+) \d+"/)[1]);
    assert.ok(Math.abs((a1+a2)*width/200-x0)<.2,'면: 같은 지점에서 나눔(경계 가운데)');}
  r.item.buyPlan.stages[0]={id:'s0',price:11000,shares:5,amount:5.5};r.render();const d=r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)[0];
  assert.match(d,/<linearGradient id="bpStroke"[^>]*><stop offset="0\.0%" style="stop-color:var\(--bpc-blue\);stop-opacity:1"\/><stop offset="100\.0%" style="stop-color:var\(--bpc-blue\);stop-opacity:1"\/>/,'완료가 없으면 선도 모두 파랑(면과 같음)');
});
test('저장된 계획 검색: 계획을 고르면 검색어를 지워 다시 열 때 모든 계획이 보인다',()=>{
  const r=setup();r.doc.allocation.groups.push({id:'g2',name:'ISA',items:[{id:'k',name:'가상 미국배당 ETF',ticker:'458730',shares:1,buyPlan:{stages:[{id:'s',price:100,shares:1,amount:0.01}]}}]});r.render();
  const s=r.element('purchasePlanSearch');s.value='배당';s.oninput();r.render();assert.match(r.html(),/id="purchasePlanSearch" value="배당"/);
  r.inputs('[data-purchase-select]').find(x=>x.dataset.purchaseSelect==='k').onclick();assert.match(r.html(),/id="purchasePlanSearch" value=""/,'고르면 검색어 지움');
});

test('새 평단 뒤 옛 분할매수는 가격·수량·취소 입력에서 자산과 원본을 함께 보존한다',()=>{
  for(const manual of [false,true])for(const newer of ['buy','rebuy'])for(const action of ['price','qty','zero','uncheck']){
    const r=setup({manual,price:100,budget:0.1,manualShares:8,manualAmount:0.08});
    const shares=manual?'[data-purchase-shares]':'[data-purchase-buy-shares]';
    const done=manual?'[data-purchase-done]':'[data-purchase-buy]';
    const key=manual?'buy:a:s':'buy:a:end',next=newer==='buy'?'buy:a:current':'rebuy:example:25선:0';
    r.item.shares=0;delete r.item.averagePrice;r.render();
    r.change(shares,2);
    r.doc.allocation.trades[key].at='2026-12-04T09:00:00Z';
    assert.equal(r.doc.allocation.trades[key].items[0].avgFresh,true);
    r.item.shares=0;delete r.item.averagePrice;
    r.link.check({key:next,ticker:r.item.ticker,trade:{sign:1,qty:1,price:100,currency:'KRW'},commit:()=>next});
    r.doc.allocation.trades[next].at='2026-12-04T10:00:00Z';
    assert.deepEqual([r.item.shares,r.item.averagePrice,r.doc.allocation.trades[next].items[0].avgFresh],[1,100,true]);
    r.item.shares=3;r.render();const before=JSON.stringify(r.doc),writes=[];
    r.store.saveSection=s=>writes.push(s);
    if(action==='price')r.change('[data-purchase-exec]',80);
    if(action==='qty')r.change(shares,3);
    if(action==='zero')r.change(shares,0);
    if(action==='uncheck')r.change(done,false);
    assert.equal(JSON.stringify(r.doc),before,JSON.stringify({manual,newer,action}));
    assert.deepEqual(writes,[]);
  }
});

test('반영 계좌를 옮긴 옛 회차의 수량 입력은 새 평단 있는 다음 반영 계좌로 섞이지 않는다',()=>{
  const r=averageFixture({budget:0.12}),{other,move}=linkedAccounts(r,{tradeTicker:'111111',price:100});
  delete other.tradeTicker;other.shares=0;r.render();
  r.fill(4);r.doc.allocation.trades['buy:a:end'].at='2026-12-04T09:00:00Z';
  const next='rebuy:example:25선:0';
  r.link.check({key:next,ticker:other.ticker,targetId:other.id,trade:{sign:1,qty:1,price:100,currency:'KRW'},commit:()=>next});
  r.doc.allocation.trades[next].at='2026-12-04T10:00:00Z';
  assert.deepEqual([other.shares,other.averagePrice,r.doc.allocation.trades[next].items[0].avgFresh],[1,100,true]);
  move('b',-1);
  const before=JSON.stringify(r.doc),writes=r.writes.length;
  r.fill(6);r.cancel();
  assert.equal(JSON.stringify(r.doc),before);
  assert.equal(r.writes.length,writes);
  r.change('[data-purchase-exec]',110);
  nearAverage(r.item.averagePrice,890/9);
  assert.deepEqual([other.shares,other.averagePrice],[1,100],'직접 변경된 원래 계좌만 정정');
});

test('직접 호출된 체결가·이동 연동도 새 시작점이 있는 현재 원장을 바꾸지 않는다',()=>{
  const r=averageFixture({budget:0.12,shares:0,average:null});
  r.fill(2);
  const key='buy:a:end',next='rebuy:example:25선:0';
  r.doc.allocation.trades[key].at='2026-12-04T09:00:00Z';
  r.item.shares=0;delete r.item.averagePrice;
  r.link.check({key:next,ticker:r.item.ticker,targetId:r.item.id,trade:{sign:1,qty:1,price:100,currency:'KRW'},commit:()=>next});
  r.doc.allocation.trades[next].at='2026-12-04T10:00:00Z';
  r.item.shares=3;
  const before=JSON.stringify(r.doc),writes=r.writes.length;
  const updated={sign:1,qty:2,price:100,execPrice:80,currency:'KRW',value:0.02};
  assert.equal(r.link.reprice(key,updated),false);
  assert.equal(r.link.shift({key,ticker:r.item.ticker,targetId:r.item.id,trade:updated,total:{qty:4,value:0.04}}),false);
  assert.equal(JSON.stringify(r.doc),before);
  assert.equal(r.writes.length,writes);
});

test('분할매수 일부 수량을 줄여도 0주·음수 배정이 된 계좌의 최초 평단 경계를 보존한다',()=>{
  for(const qty of [2,1]){
    const r=averageFixture({budget:10.8,price:9000,shares:2,average:12000}),
      {other,move}=linkedAccounts(r,{tradeTicker:'111111',price:9000});
    delete other.tradeTicker;
    const old='rebuy:old:25선:0',key='buy:a:end',next='buy:separate:next';
    r.link.check({key:old,ticker:r.item.ticker,targetId:r.item.id,trade:{sign:1,qty:2,price:9000,currency:'KRW'},commit:()=>old});
    r.doc.allocation.trades[old].at='2026-12-04T09:00:00Z';
    assert.deepEqual([r.item.shares,r.item.averagePrice],[4,10500]);
    r.item.shares=0;delete r.item.averagePrice;r.render();
    r.fill(1);r.doc.allocation.trades[key].at='2026-12-04T10:00:00Z';
    assert.equal(r.record().items[0].avgFresh,true);
    move(other.id,-1);r.fill(3);
    r.link.check({key:next,ticker:r.item.ticker,targetId:r.item.id,trade:{sign:1,qty:2,price:9000,currency:'KRW'},commit:()=>next});
    r.doc.allocation.trades[next].at='2026-12-04T11:00:00Z';
    const holdings=other.shares;
    move(r.item.id,-1);r.fill(qty);
    assert.deepEqual([r.item.shares,r.item.averagePrice,other.shares],[qty,9000,holdings]);
    const a=r.record().items.find(row=>row.id===r.item.id);
    assert.deepEqual([a?.shares,a?.execPrice,a?.avgFresh],[qty-2,9000,true]);
    assert.equal(vm.runInContext('externalData.assets',r.ctx)(r.doc).allocation.trades[key].items[0].avgFresh,true);
    const before=JSON.stringify(r.doc),writes=r.writes.length;
    assert.equal(r.link.rescale(old,{sign:1,qty:2,price:8000,currency:'KRW',ticker:r.item.ticker}),false);
    r.cancel();
    assert.equal(JSON.stringify(r.doc),before);
    assert.equal(r.writes.length,writes);
  }
});

test('옛 재매수의 0주 배정에 다시 반영할 몫이 있으면 새 최초 분할매수 취소 전 양쪽을 보호한다',()=>{
  for(const exact of [null,0.333333333333]){
    const r=averageFixture({budget:0.12,shares:0,average:null}),old='rebuy:example:25선:0',next='buy:separate:1',key='buy:a:end';
    const b={id:'other-exact',ticker:r.item.ticker,name:'가상 B',shares:8,averagePrice:120};
    r.doc.allocation.groups[0].items.push(b);
    r.link.check({key:old,ticker:r.item.ticker,trade:{sign:1,qty:3,price:90,currency:'KRW',ticker:r.item.ticker},
      picks:[{id:r.item.id,unit:'shares',n:1},{id:b.id,unit:'shares',n:2}],commit:()=>old});
    r.doc.allocation.trades[old].at='2026-12-04T08:00:00Z';
    const t={sign:1,qty:1,price:90,currency:'KRW',ticker:r.item.ticker};
    assert.equal(r.link.rescale(old,t),true);
    const row=r.doc.allocation.trades[old].items[0];
    assert.equal(row.shares,0);assert.ok(row.exact>0);
    if(exact===null)delete row.exact;
    delete row.avgFresh; // 이전 버전에서 평단 시작점 없이 반올림된 반영 행.
    r.render();r.fill(1);
    r.doc.allocation.trades[key].at='2026-12-04T09:00:00Z';
    assert.equal(r.doc.allocation.trades[key].items[0].avgFresh,true);
    r.link.check({key:next,ticker:r.item.ticker,targetId:r.item.id,trade:{sign:1,qty:1,price:110,currency:'KRW'},commit:()=>next});
    r.doc.allocation.trades[next].at='2026-12-04T10:00:00Z';
    assert.deepEqual([r.item.shares,r.item.averagePrice],[2,105]);
    const before=JSON.stringify(r.doc),writes=r.writes.length;
    r.cancel();
    if(exact===null){
      assert.equal(r.doc.allocation.trades[key],undefined);
      assert.deepEqual([r.item.shares,r.item.averagePrice],[1,110]);
    }else{
      assert.equal(JSON.stringify(r.doc),before);
      assert.equal(r.writes.length,writes);
    }
  }
});

test('exact가 없는 옛 분할매수 0주 평단 표식도 다시 반영할 수 있어 새 경계 취소를 막는다',()=>{
  for(const manual of [false,true]){
    const r=averageFixture({manual,manualShares:8,manualAmount:7.2,budget:10.8,price:9000,shares:0,average:null});
    const {other,move}=linkedAccounts(r,{tradeTicker:'111111',price:9000});
    delete other.tradeTicker;r.render();
    const old=manual?'buy:a:s':'buy:a:end';
    r.fill(1);r.doc.allocation.trades[old].at='2026-12-04T09:00:00Z';
    move(other.id,-1);r.fill(3);
    move(r.item.id,-1);r.fill(2);
    const row=r.doc.allocation.trades[old].items.find(x=>x.id===r.item.id);
    assert.deepEqual([row.shares,row.avgFresh,row.execPrice,Object.hasOwn(row,'exact')],[0,true,9000,false]);
    const next='rebuy:newer:25선:0',later='buy:separate:1';
    for(const [key,qty,hour] of [[next,1,'10'],[later,2,'11']]){
      r.link.check({key,ticker:r.item.ticker,targetId:r.item.id,trade:{sign:1,qty,price:8000,currency:'KRW'},commit:()=>key});
      r.doc.allocation.trades[key].at=`2026-12-04T${hour}:00:00Z`;
    }
    assert.deepEqual([r.item.shares,r.item.averagePrice,r.doc.allocation.trades[next].items[0].avgFresh],[3,8000,true]);
    const before=JSON.stringify(r.doc),writes=r.writes.length;let commits=0;
    assert.equal(r.link.uncheck(next,{ticker:r.item.ticker,currency:'KRW'},false,()=>{commits++;return next;}),false);
    r.fill(3);
    assert.equal(commits,0);
    assert.equal(JSON.stringify(r.doc),before);
    assert.equal(r.writes.length,writes);
  }
});

test('분할매도 전 분할매수 편집은 잔여 평단에서 시작한 재매수 보유를 덮어쓰지 않는다',()=>{
  for(const manual of [false,true])for(const mode of ['price','qty','zero','uncheck','next-fill','no-sale','other-qty','other-fresh','other-price','shift-price']){
    const r=setup({price:9000,manual,manualShares:8,manualAmount:7.2});
    const shares=manual?'[data-purchase-shares]':'[data-purchase-buy-shares]',done=manual?'[data-purchase-done]':'[data-purchase-buy]';
    const old=manual?'buy:a:s':'buy:a:end',cut='cut:example:1',again='rebuy:example:25선:1';
    const at=(key,hour)=>r.doc.allocation.trades[key].at='2026-12-04T'+hour+':00:00Z';
    const reflect=(key,sign,qty,price)=>r.link.check({key,ticker:r.item.ticker,targetId:r.item.id,
      trade:{sign,qty,price,currency:'KRW',ticker:r.item.ticker},commit:()=>key});
    Object.assign(r.item,{shares:2,averagePrice:12000});r.render();r.change(shares,2);at(old,'09');
    assert.deepEqual([r.item.shares,r.item.averagePrice],[4,10500]);
    if(mode!=='no-sale'){
      reflect(cut,-1,4,10000);at(cut,'10');
      assert.deepEqual([r.item.shares,r.item.averagePrice],[0,10500]);
    }
    if(mode==='other-fresh')delete r.item.averagePrice;
    reflect(again,1,1,8000);at(again,'11');
    const mark=r.doc.allocation.trades[again].items[0];
    assert.deepEqual([mark.execPrice,mark.avgFresh],[8000,mode==='other-fresh'?true:undefined]);
    let other;
    if(mode.startsWith('other-')||mode==='shift-price'){
      const account=linkedAccounts(r,{tradeTicker:r.item.ticker,price:9000});
      other=account.other;delete other.tradeTicker;other.averagePrice=12000;
      r.render();account.move('b',-1);
    }
    r.render();
    const before=JSON.stringify(r.doc),writes=[];
    r.store.saveSection=s=>writes.push(s);
    if(mode==='price'||mode==='no-sale'||mode==='other-price')r.change('[data-purchase-exec]',7500);
    if(mode==='qty'||mode==='other-qty'||mode==='other-fresh')r.change(shares,3);
    if(mode==='zero')r.change(shares,0);
    if(mode==='uncheck')r.change(done,false);
    if(mode==='next-fill')reflect('buy:a:new',1,1,10000);
    if(mode==='shift-price'){
      assert.equal(r.link.shift({key:old,ticker:r.item.ticker,targetId:other.id,
        trade:{sign:1,qty:1,price:9000,execPrice:7500,currency:'KRW'},total:{qty:3,value:2.7}}),false);
    }
    const label=JSON.stringify({manual,mode});
    if(['price','qty','zero','uncheck','other-price','shift-price'].includes(mode)){
      assert.deepEqual([r.item.shares,r.item.averagePrice],[1,8000],label);
      assert.equal(JSON.stringify(r.doc),before,label);
      assert.deepEqual(writes,[],label);
    }else if(mode==='other-qty'||mode==='other-fresh'){
      assert.deepEqual([r.item.shares,r.item.averagePrice,other.shares,other.averagePrice],[1,8000,6,11500],label);
      const saved=r.doc.allocation.trades[old].items.find(x=>x.id===r.item.id);
      assert.equal(JSON.stringify(saved),JSON.stringify(JSON.parse(before).allocation.trades[old].items.find(x=>x.id===r.item.id)),label);
    }else if(mode==='next-fill'){
      assert.deepEqual([r.item.shares,r.item.averagePrice],[2,9000],label);
    }else{
      assert.deepEqual([r.item.shares,r.item.averagePrice],[5,9400],label);
    }
  }
});

test('이동 분할매수에서 일부 평단 표식만 있어도 전량 매도 뒤 재매수 원가를 보호한다',()=>{
  for(const manual of [false,true])for(const mixed of [false,true]){
    const r=setup({price:9000,manual,manualShares:8,manualAmount:7.2});
    const field=manual?'[data-purchase-shares]':'[data-purchase-buy-shares]',old=manual?'buy:a:s':'buy:a:end';
    r.item.shares=2;delete r.item.averagePrice;
    const {other,move}=linkedAccounts(r,{tradeTicker:r.item.ticker,price:9000});
    delete other.tradeTicker;other.averagePrice=12000;r.render();
    move('b',-1);r.change(field,1);
    r.doc.allocation.trades[old].at='2026-12-04T09:00:00Z';
    move('a',-1);r.change(field,3);
    move('b',-1);r.change(field,mixed?1:2);
    const trades=r.doc.allocation.trades,rows=trades[old].items;
    assert.deepEqual([rows.find(x=>x.id===r.item.id).shares,rows.find(x=>x.id===r.item.id).execPrice],[2,undefined]);
    assert.equal(rows.some(x=>x.execPrice===9000),mixed);
    const reflect=(key,sign,qty,price,hour)=>{
      r.link.check({key,ticker:r.item.ticker,picks:[{id:r.item.id,unit:'shares',n:qty}],trade:{sign,qty,price,currency:'KRW'},commit:()=>key});
      r.doc.allocation.trades[key].at='2026-12-04T'+hour+':00:00Z';
    };
    r.item.averagePrice=11000;
    reflect('cut:other:0',-1,4,10000,'10');
    reflect('rebuy:other:25선:0',1,1,8000,'11');
    assert.deepEqual([r.item.shares,r.item.averagePrice,r.doc.allocation.trades['rebuy:other:25선:0'].items[0].avgFresh],[1,8000,undefined]);
    r.render();const before=JSON.stringify(r.doc),writes=[];
    r.store.saveSection=s=>writes.push(s);r.change('[data-purchase-exec]',7500);
    assert.deepEqual([r.item.shares,r.item.averagePrice],[1,8000]);
    if(mixed){assert.equal(JSON.stringify(r.doc),before);assert.deepEqual(writes,[]);}
    else{
      const purchase=manual?r.item.buyPlan.stages[0]:r.item.buyPlan.buys.end;
      assert.equal(purchase.execPrice,7500);assert.equal(JSON.stringify(r.doc.allocation.trades),JSON.stringify(JSON.parse(before).allocation.trades));
    }
  }
});

test('재매수 체결가 표식 없이 새 보유에 합산한 뒤에도 옛 분할매수 편집은 양쪽 기록을 보호한다',()=>{
  for(const manual of [false,true])for(const tracking of [false,true])for(const currentAverage of [80,undefined])for(const mode of ['price','qty','cancel']){
    const r=setup({price:100,manual,budget:0.1,manualShares:8,manualAmount:0.08,tracking,trackingPrice:100});
    const shares=manual?'[data-purchase-shares]':'[data-purchase-buy-shares]';
    const old=manual?'buy:a:s':'buy:a:end',cut='cut:example:1',again='rebuy:example:25선:1';
    const at=(key,hour)=>r.doc.allocation.trades[key].at='2026-12-04T'+hour+':00:00Z';
    const reflect=(key,sign,qty,price)=>r.link.check({key,ticker:r.item.ticker,targetId:r.item.id,
      trade:{sign,qty,price,currency:'KRW'},commit:()=>key});
    r.item.shares=0;delete r.item.averagePrice;r.render();r.change(shares,2);at(old,'09');
    reflect(cut,-1,2,100);at(cut,'10');
    r.item.shares=1;delete r.item.averagePrice;
    reflect(again,1,1,tracking?100:80);at(again,'11');
    const mark=r.doc.allocation.trades[again].items[0];
    assert.deepEqual([r.item.shares,mark.execPrice,mark.avgFresh,mark.converted],[2,undefined,undefined,tracking?true:undefined]);
    if(currentAverage!==undefined)r.item.averagePrice=currentAverage;
    r.render();
    const before=JSON.stringify(r.doc),writes=[];r.store.saveSection=k=>writes.push(k);
    if(mode==='price')r.change('[data-purchase-exec]',75);
    else r.change(shares,mode==='qty'?3:0);
    const label=JSON.stringify({manual,tracking,currentAverage,mode});
    assert.deepEqual([r.item.shares,r.item.averagePrice],[2,currentAverage],label);
    assert.equal(JSON.stringify(r.doc),before,label);
    assert.deepEqual(writes,[],label);
  }
});

test('분할매수 가격 정정에서 실제 원가 영향이 없는 음수 배정 계좌는 보호 검사 대상으로 삼지 않는다',()=>{
  for(const manual of [false,true])for(const later of ['a','b']){
    const r=setup({price:9000,manual,manualShares:8,manualAmount:7.2});
    const shares=manual?'[data-purchase-shares]':'[data-purchase-buy-shares]',old=manual?'buy:a:s':'buy:a:end';
    const {other,move}=linkedAccounts(r,{tradeTicker:r.item.ticker,price:9000});
    delete other.tradeTicker;other.averagePrice=12000;
    Object.assign(r.item,{shares:2,averagePrice:12000});r.render();
    move('b',-1);r.change(shares,1);
    r.doc.allocation.trades[old].at='2026-12-04T09:00:00Z';
    move('a',-1);r.change(shares,3);
    move('b',-1);r.change(shares,1);
    const rows=r.doc.allocation.trades[old].items;
    assert.deepEqual([rows.find(x=>x.id==='a').shares,rows.find(x=>x.id==='b').shares],[2,-1]);
    assert.deepEqual([r.item.shares,r.item.averagePrice],[4,10500]);
    const target=later==='a'?r.item:other;
    const reflect=(key,sign,qty,price,hour)=>{
      r.link.check({key,ticker:target.ticker,picks:[{id:target.id,unit:'shares',n:qty}],
        trade:{sign,qty,price,currency:'KRW'},commit:()=>key});
      r.doc.allocation.trades[key].at='2026-12-04T'+hour+':00:00Z';
    };
    reflect('cut:other:0',-1,target.shares,10000,'10');
    reflect('rebuy:other:25선:0',1,1,8000,'11');
    assert.deepEqual([target.shares,target.averagePrice],[1,8000]);
    r.render();const before=JSON.stringify(r.doc),writes=[];
    r.store.saveSection=k=>writes.push(k);
    r.change('[data-purchase-exec]',7500);
    const label=JSON.stringify({manual,later});
    if(later==='a'){
      assert.equal(JSON.stringify(r.doc),before,label);assert.deepEqual(writes,[],label);
    }else{
      assert.deepEqual([r.item.shares,r.item.averagePrice,other.shares,other.averagePrice],[4,9750,1,8000],label);
      assert.equal(JSON.stringify(r.doc.allocation.trades[old].items.find(x=>x.id==='b')),JSON.stringify(rows.find(x=>x.id==='b')),label);
    }
  }
});

test('우선순위 이동 뒤 비추종 분할매수 정정 거절 시 계획도 바꾸지 않는다',()=>{
  for(const manual of [false,true])for(const qty of [0,2]){
    const r=setup({price:9000,manual,manualShares:8,manualAmount:7.2});
    const field=manual?'[data-purchase-shares]':'[data-purchase-buy-shares]',key=manual?'buy:a:s':'buy:a:end';
    const {other,zero,move}=linkedAccounts(r,{tradeTicker:r.item.ticker,price:9000});
    delete other.tradeTicker;
    Object.assign(other,{shares:8,averagePrice:12000});
    Object.assign(r.item,{shares:2,averagePrice:12000});r.render();
    move('b',-1);r.change(field,1);
    r.doc.allocation.trades[key].at='2026-12-04T09:00:00Z';
    move('a',-1);r.change(field,3);
    move('b',-1);r.change(field,1);
    assert.deepEqual(Array.from(r.doc.allocation.trades[key].items,row=>[row.id,row.shares]).sort(),[['a',2],['b',-1]]);
    const next='rebuy:other:25선:0';
    r.link.check({key:next,ticker:r.item.ticker,picks:[{id:'b',unit:'shares',n:1}],
      trade:{sign:1,qty:1,price:8000,currency:'KRW'},commit:()=>next});
    r.doc.allocation.trades[next].at='2026-12-04T10:00:00Z';
    zero.tradeTicker='222222';r.render();
    move('c',-1);move('c',-1);
    assert.equal(r.item.buyPlan.buyPriority[0],'c');
    const before=JSON.stringify(r.doc),writes=[];
    r.store.saveSection=k=>writes.push(k);r.change(field,qty);
    assert.equal(JSON.stringify(r.doc),before,JSON.stringify({manual,qty}));
    assert.deepEqual(writes,[]);
  }
});

for(const manual of [false,true])for(const kind of ['zero-residue','existing','converted'])for(const edit of ['reduce','zero','uncheck']){
  const label=`${manual?'직접 입력':'이동평균선'} / ${kind} / ${edit}`;
  test(`뒤 재매수를 소급 차감하지 않는다: ${label}`,()=>{
    const r=averageFixture({manual,budget:7.2,manualAmount:7.2,manualShares:8,price:9000,shares:5,average:12000});
    const {other,move}=linkedAccounts(r,{tradeTicker:r.item.ticker,price:9000});
    delete other.tradeTicker;
    other.shares=kind==='existing'?2:0;other.averagePrice=15000;r.render();
    r.fill(2);
    assert.deepEqual(Array.from(r.record().items,row=>row.id),['a'],label);
    r.record().at='2026-12-04T09:00:00Z';
    const next='rebuy:example:25선:0',ticker=kind==='converted'?'222222':other.ticker;
    assert.equal(r.link.check({key:next,ticker,trade:{sign:1,qty:2,price:9000,currency:'KRW'},
      picks:[{id:other.id,unit:'shares',n:2}],commit:()=>next}),true,label);
    const rec=r.doc.allocation.trades[next];
    rec.at='2026-12-04T10:00:00Z';
    assert.equal(rec.items[0].avgFresh,undefined,label);
    assert.equal(!!rec.items[0].converted,kind==='converted',label);
    move(other.id,-1);
    const before=JSON.stringify(r.doc),writes=r.writes.length;
    if(edit==='uncheck')r.cancel();else r.fill(edit==='reduce'?1:0);
    assert.equal(other.shares,kind==='existing'?4:2,`${label}: 후속 재매수로 생긴 보유를 차감하지 않음`);
    assert.equal(JSON.stringify(r.doc),before,`${label}: 체결 원본과 두 계좌·원장을 모두 보존`);
    assert.equal(r.writes.length,writes,label);
    let commits=0;
    assert.equal(r.link.uncheck(next,{ticker,currency:'KRW'},false,()=>{commits++;return next;}),true,label);
    assert.equal(commits,1,label);
    assert.equal(other.shares,kind==='existing'?2:0,label);
  });
}

test('옛 회차의 새 1순위 계좌에도 2→3주 이어 사기와 선행 재매수 뒤 감량은 정상 반영한다',()=>{
  for(const edit of ['increase','earlier-rebuy']){
    const r=averageFixture({budget:7.2,price:9000,shares:5,average:12000});
    const {other,move}=linkedAccounts(r,{tradeTicker:r.item.ticker,price:9000});
    delete other.tradeTicker;other.averagePrice=15000;r.render();
    r.fill(2);r.record().at='2026-12-04T09:00:00Z';
    const next='rebuy:example:25선:0';
    assert.equal(r.link.check({key:next,ticker:other.ticker,trade:{sign:1,qty:2,price:9000,currency:'KRW'},
      picks:[{id:other.id,unit:'shares',n:2}],commit:()=>next}),true);
    r.doc.allocation.trades[next].at=edit==='increase'?'2026-12-04T10:00:00Z':'2026-12-04T08:00:00Z';
    move(other.id,-1);const qty=edit==='increase'?3:1;
    r.fill(qty);
    assert.equal(r.execution().shares,qty);
    assert.equal(other.shares,7+qty-2);
  }
});

test('새 우선 계좌의 재매수가 동시각이거나 시각 불명이면 소급 차감하지 않는다',()=>{
  for(const at of ['2026-12-04T18:00:00+09:00','옛 시각 불명']){
    const r=averageFixture({budget:7.2,price:9000}),{other,move}=linkedAccounts(r,{tradeTicker:r.item.ticker,price:9000});
    delete other.tradeTicker;r.render();r.fill(2);r.record().at='2026-12-04T09:00:00Z';
    const next='rebuy:example:25선:0';
    assert.equal(r.link.check({key:next,ticker:other.ticker,trade:{sign:1,qty:2,price:9000,currency:'KRW'},
      picks:[{id:other.id,unit:'shares',n:2}],commit:()=>next}),true);
    r.doc.allocation.trades[next].at=at;
    move(other.id,-1);
    const before=JSON.stringify(r.doc),writes=r.writes.length;
    r.cancel();
    assert.equal(JSON.stringify(r.doc),before,at);
    assert.equal(r.writes.length,writes,at);
  }
});

test('평단 경계로 남은 0주 행은 뒤 재매수 수량을 소급 차감할 근거가 아니다',()=>{
  const r=averageFixture({budget:7.2,price:9000}),{other,move}=linkedAccounts(r,{tradeTicker:r.item.ticker,price:9000});
  delete other.tradeTicker;other.shares=0;r.render();
  move(other.id,-1);r.fill(1);r.record().at='2026-12-04T09:00:00Z';
  move(r.item.id,-1);r.fill(3);
  move(other.id,-1);r.fill(2);
  const row=r.record().items.find(e=>e.id===other.id);
  assert.deepEqual([row.shares,row.avgFresh,other.shares],[0,true,0]);
  other.shares=1;delete other.averagePrice; // 이후 평단 없이 개별 보유 수량을 입력한 옛 기록
  const next='rebuy:example:25선:0';
  assert.equal(r.link.check({key:next,ticker:other.ticker,trade:{sign:1,qty:1,price:9000,currency:'KRW'},
    picks:[{id:other.id,unit:'shares',n:1}],commit:()=>next}),true);
  r.doc.allocation.trades[next].at='2026-12-04T10:00:00Z';
  assert.equal(r.doc.allocation.trades[next].items[0].avgFresh,undefined);
  r.render();
  const before=JSON.stringify(r.doc),writes=r.writes.length;
  r.fill(1);r.cancel();
  assert.equal(other.shares,2);
  assert.equal(JSON.stringify(r.doc),before);
  assert.equal(r.writes.length,writes);
});

test('뒤 재매수가 있는 1순위 계좌는 해당 옛 회차의 실제 반영 주수까지만 차감할 수 있다',()=>{
  const r=averageFixture({budget:7.2,price:9000}),{other,move}=linkedAccounts(r,{tradeTicker:r.item.ticker,price:9000});
  delete other.tradeTicker;other.averagePrice=15000;r.render();
  move(other.id,-1);r.fill(1);r.record().at='2026-12-04T09:00:00Z';
  move(r.item.id,-1);r.fill(3);
  const next='rebuy:example:25선:0';
  assert.equal(r.link.check({key:next,ticker:other.ticker,trade:{sign:1,qty:2,price:10000,currency:'KRW'},
    picks:[{id:other.id,unit:'shares',n:2}],commit:()=>next}),true);
  r.doc.allocation.trades[next].at='2026-12-04T10:00:00Z';
  move(other.id,-1);
  const before=JSON.stringify(r.doc),writes=r.writes.length;
  r.fill(1);
  assert.equal(other.shares,8);
  assert.equal(JSON.stringify(r.doc),before);
  assert.equal(r.writes.length,writes);
  r.fill(2);
  assert.equal(r.execution().shares,2);
  assert.equal(other.shares,7);
  assert.equal(r.record().items.some(e=>e.id===other.id),false);
});

test('분할매수도 시각 없는 최초 원장과 현재 평단이 다르면 정정·취소하지 않는다',()=>{
  for(const manual of [false,true])for(const mismatch of [false,true]){
    const r=averageFixture({manual,shares:0,average:null,price:9000,budget:7.2,manualAmount:7.2});
    r.fill(2);
    assert.equal(r.record().items[0].avgFresh,true);
    r.record().at='legacy-invalid';
    if(mismatch)r.item.averagePrice=11000;
    const before=JSON.stringify(r.doc),writes=r.writes.length;
    assert.equal(vm.runInContext('externalData.assets',r.ctx)(r.doc),r.doc);
    r.change('[data-purchase-exec]',8000);
    if(mismatch){
      assert.equal(JSON.stringify(r.doc),before);
      r.fill(0);
      assert.equal(JSON.stringify(r.doc),before);
      assert.equal(r.writes.length,writes);
    }else{
      assert.equal(r.item.averagePrice,8000);
      r.fill(0);
      assert.equal(r.item.shares,0);
      assert.equal(r.record(),undefined);
    }
  }
});

test('시각 없는 최초 비트코인 매수도 1사토시 차이를 다른 보유로 구분한다',()=>{
  for(const manual of [false,true])for(const shares of [0.004,0.00400001]){
    const r=averageFixture({manual,bitcoin:true,currency:'USD',budget:500,manualAmount:500,manualShares:0.01,
      price:10000,shares:0,average:null});
    r.fill(0.004);
    assert.equal(r.record().items[0].avgFresh,true);
    r.record().at='legacy-invalid';
    r.item.shares=shares;r.render();
    const before=JSON.stringify(r.doc),writes=r.writes.length;
    r.change('[data-purchase-exec]',8000);
    if(shares===0.004){
      assert.equal(r.item.averagePrice,8000);
      r.cancel();
      assert.equal(r.item.shares,0);
    }else{
      assert.equal(JSON.stringify(r.doc),before);
      r.cancel();
      assert.equal(JSON.stringify(r.doc),before);
      assert.equal(r.writes.length,writes);
    }
  }
});

function amountShiftRebuy(manual,later){
  const r=averageFixture({manual,price:9000,budget:7.2,manualAmount:7.2,manualShares:8});
  const {other,move}=linkedAccounts(r,{tradeTicker:r.item.ticker,price:9000});
  delete other.tradeTicker;delete other.shares;other.amount=10;r.render();
  r.fill(2);r.record().at='2026-12-04T09:00:00Z';
  const next='rebuy:card:25선:0';
  const rebuy=()=>{
    assert.equal(r.link.check({key:next,ticker:other.ticker,trade:{sign:1,qty:2,price:9000,currency:'KRW',value:1.8},
      picks:[{id:other.id,unit:'amount',n:1.8}],commit:()=>next}),true);
    r.doc.allocation.trades[next].at=later?'2026-12-04T10:00:00Z':'2026-12-04T08:00:00Z';
  };
  return {r,other,next,move,rebuy};
}

for(const manual of [false,true])for(const input of ['reduce','zero','uncheck']){
  test(`금액 계좌의 뒤 재매수는 소급 차감하지 않는다: ${manual?'직접 입력':'이동평균선'} / ${input}`,()=>{
    const {r,other,next,move,rebuy}=amountShiftRebuy(manual,true);
    rebuy();assert.equal(other.amount,11.8);
    move(other.id,-1);
    const before=JSON.stringify(r.doc),writes=r.writes.length;
    if(input==='uncheck')r.cancel();else r.fill(input==='zero'?0:1);
    assert.equal(other.amount,11.8);
    assert.equal(JSON.stringify(r.doc),before);
    assert.equal(r.writes.length,writes);
    assert.equal(r.link.uncheck(next,{ticker:other.ticker,currency:'KRW'}),true);
    assert.equal(other.amount,10);
  });
}

test('금액 계좌는 이어 사기, 기존에 반영한 금액 이내, 선행 재매수 뒤 감량을 유지한다',()=>{
  for(const manual of [false,true]){
    const {r,other,move,rebuy}=amountShiftRebuy(manual,true);
    move(other.id,-1);
    r.fill(3);
    assert.equal(other.amount,10.9);
    rebuy();r.render();
    assert.equal(other.amount,12.7);
    const before=JSON.stringify(r.doc);
    r.fill(1);assert.equal(JSON.stringify(r.doc),before,'기존 0.9만원을 넘는 차감은 보류');
    r.fill(2);assert.equal(other.amount,11.8,'기존에 반영한 0.9만원까지만 차감');
    assert.equal(r.execution().shares,2);
    r.fill(3);assert.equal(other.amount,12.7,'후속 재매수가 있어도 이어 사기 허용');

    const old=amountShiftRebuy(manual,false);
    old.rebuy();old.move(old.other.id,-1);
    old.r.fill(1);
    assert.equal(old.other.amount,10.9);
    assert.equal(old.r.execution().shares,1);
  }
});

test('뒤 재매수 금액은 같은 시각·숫자 시각이어도 계좌의 소급 차감 근거가 되지 않는다',()=>{
  for(const at of ['2026-12-04T18:00:00+09:00',0]){
    const {r,other,next,move,rebuy}=amountShiftRebuy(false,true);
    rebuy();r.doc.allocation.trades[next].at=at;
    move(other.id,-1);
    const before=JSON.stringify(r.doc),writes=r.writes.length;
    r.cancel();
    assert.equal(JSON.stringify(r.doc),before,String(at));
    assert.equal(r.writes.length,writes,String(at));
  }
});

test('비트코인이 아닌 회차표는 한 줄: 달러 원화는 만·억 축약, 부분 체결은 목표 알약 비율과 상태 칸 남은 예상액',()=>{
  const krw=fx=>{const r=setup({currency:'USD',price:90,end:120,budget:100,ma:{'25선':100},fx});return /<span class="krw">([^<]+)<\/span>/.exec(r.html())[1];};
  assert.deepEqual([0.5,138,1380,999990,1e6].map(krw),['≈50원','≈1.4만','≈13.8만','≈9,999.9만','≈1억'],'1만 원 미만은 원, 1억 원부터 억(9,999.95만 원 이상도 억)');
  const r=setup({currency:'USD',price:90,end:120,budget:100,ma:{'25선':100},fx:1380}),row=()=>r.html().match(/<div class="purchase-row[^"]*partial[^"]*"[\s\S]*?<div class="status[\s\S]*?<\/div>/)?.[0]||'';
  r.change('[data-purchase-buy-shares]',1);
  assert.match(row(),/^<div class="purchase-row line partial next" style="--fill:33\.3%">/,'체결 1주 / 목표 3주');
  assert.match(row(),/<div class="purchase-qty">3주<\/div>/,'알약 글자는 목표 수량');
  assert.match(row(),/<div class="status partial"><span class="status-sr">부분 체결 · 남은 예상 <\/span>약 27\.6만원<\/div>/,'체결액 13.8만원 × 남은 2주 ÷ 체결 1주');
  assert.match(row(),/aria-hidden="true">\$100<\/span>/,'체결가는 금액만');
  r.change('[data-purchase-buy-shares]',3);
  assert.doesNotMatch(r.html(),/style="--fill:|남은 예상/,'완료하면 알약·남은 예상액을 지운다');
  const btc=setup({manual:true,bitcoin:true,currency:'USD',price:90000.12,manualShares:0.00012345,manualAmount:1});btc.change('[data-purchase-shares]','0.00006');
  assert.match(btc.html(),/<div class="status partial">부분 체결<\/div>/,'비트코인 표는 기존 상태 글자');assert.doesNotMatch(btc.html(),/--fill:/);
});

test('분할매수 회차표 CSS: 수량 글자 위 투명 입력은 누를 때만 보이고 다음 대기 회차는 강조하지 않는다',()=>{
  const css='css/purchases.css',sel='#purchaseTable:not(.btc) ';
  assert.equal(cssRule(css,`${sel}.purchase-fill input`).opacity,'0');
  assert.equal(cssRule(css,`${sel}.purchase-fill input:focus`).opacity,'1');
  assert.equal(cssRule(css,`${sel}.purchase-row:has(.purchase-fill input:focus) .purchase-qty`).visibility,'hidden');
  assert.equal(cssRule(css,`${sel}.purchase-row>:is(.purchase-qty,.purchase-fill)`)['grid-column'],'3','수량과 입력은 같은 칸');
  assert.match(cssRule(css,`${sel}.purchase-row.partial .purchase-qty`).background,/var\(--fill,0%\)/);
  assert.equal(cssRule(css,`${sel}.purchase-round small`).display,'none');
  const pill=cssRule(css,`${sel}.purchase-row.partial .purchase-qty`),qty=cssRule(css,`${sel}.purchase-qty`);
  assert.equal(pill['margin-right'],'-5px','알약 오른쪽 여백만큼 내보내 글자 끝을 다른 회차 수량과 맞춘다');assert.match(pill.padding,/^0 ?5px$/);assert.equal(pill['font-size'],undefined,'알약 글씨는 다른 회차 수량과 같은 크기');assert.equal(qty['font-size'],'13px');
  assert.equal(cssRule(css,`${sel}.purchase-row>.check input:indeterminate`).width,'13px','부분 체결 − 상자는 13px');
  assert.equal(qty['border-bottom'],'1.5pxsolidtransparent','체결 회차도 점선 회차와 같은 밑줄 두께로 줄 높이를 맞춘다');assert.equal(pill['border-bottom'],'0','알약은 밑줄 없이 18px');
  assert.equal(cssRule(css,`${sel}.purchase-row:has(.purchase-fill input:not(:disabled)):not(.done,.partial) .purchase-qty`)['border-bottom-style'],'dashed');
  assert.match(cssRule(css,`${sel}.purchase-fill input`).inset,/^-6px-6px-6px-4px$/,'투명 입력은 열 밖으로 5px 나온 알약 끝까지 덮는다(오른쪽 -6px)');
  assert.match(cssRule(css,'#purchaseTable.no-alert:not(.btc) .purchase-row').padding,/^9\.5px ?8px$/,'체결·대기 줄 41px');
  assert.equal(cssRule(css,'#purchaseTable.no-alert:not(.btc) .purchase-row:is(.due,.partial)')['padding-top'],'8px','도달·부분 체결 카드 38px');
  assert.equal(cssRule(css,`${sel}.purchase-row:is(.due,.partial)+.purchase-row:is(.due,.partial)`)['margin-top'],'4px','연달은 카드 사이 간격');
  // 비트코인 표는 기존 디자인(다음 회차 파란 글자, 부분 체결 줄만 기본 강조)을 유지한다: 회차표의 도달·부분 체결·다음 회차 규칙은 모두 .btc 또는 :not(.btc)로 나뉘어야 한다.
  const selectors=[...fs.readFileSync(path.join(__dirname,'..',css),'utf8').replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap(m=>m[1].split(',')).map(x=>x.trim()).filter(x=>/^#purchaseTable\b/.test(x)&&/\.purchase-row(?::is\([^)]*\b(?:due|partial)\b|\.(?:due|partial|next)\b)/.test(x));
  assert.ok(selectors.length>=4,selectors.join('\n'));
  assert.deepEqual(selectors.filter(x=>!/^#purchaseTable(?:\.no-alert)?(?::not\(\.btc\)|\.btc)/.test(x)),[],'비트코인 표에 새 카드·간격이 번지지 않음');
  assert.equal(cssRule(css,'#purchaseTable.btc .purchase-row.next .purchase-round').color,'var(--planner-blue)','비트코인 표 다음 회차 파란 글자 유지');
  assert.deepEqual(selectors.filter(x=>/\.next \.purchase-round$/.test(x)),['#purchaseTable.btc .purchase-row.next .purchase-round'],'비트코인이 아닌 표는 다음 회차를 강조하지 않음');
});

test('비트코인이 아닌 회차표의 남은 예상액은 반올림으로 단위가 바뀌어도 원을 붙이고, 여러 부분 체결은 안내에 회차별 남은 수량을 적는다',()=>{
  // 체결 1주 · 남은 2주인 회차의 체결 금액(actual, 만 원)만 바꿔 다시 그린다: 남은 예상액 = actual × 2.
  const left=actual=>{const r=setup({currency:'USD',price:90,end:120,budget:100,ma:{'25선':100},fx:1380});r.change('[data-purchase-buy-shares]',1);r.item.buyPlan.buys['25선:0'].actual=actual;r.render();return /status-sr">부분 체결 · 남은 예상 <\/span>([^<]+)<\/div>/.exec(r.html())?.[1];};
  assert.deepEqual([0.49998,0.499975,0.5].map(left),['약 1만원','약 1만원','약 1만원'],'9,999.6원·9,999.5원 → 1만원(반올림으로 단위가 바뀌어도 원을 함께 붙임)');
  assert.deepEqual([0.49995,0.4].map(left),['약 9,999원','약 8,000원'],'1만 원 미만은 원 단위 그대로');
  assert.deepEqual([4999.95,4999.975,499999.5].map(left),['약 9,999.9만원','약 1억원','약 100억원'],'억 경계도 원을 붙임(99억 9,999만 원은 약 100억원)');
  const r=setup({currency:'USD',price:90,end:120,budget:200,names:['25선','50선'],ma:{'25선':95,'50선':100},fx:1380}),note=()=>[...r.html().matchAll(/<p class="buy-track-note">([^<]*)<\/p>/g)].map(m=>m[1]);
  r.change('[data-purchase-buy-shares][data-key="25선:0"]',1);
  assert.deepEqual(note(),['25선 1차 부분 체결 · 1주 체결, 2주 남음']);
  r.change('[data-purchase-buy-shares][data-key="50선:0"]',1);
  assert.deepEqual(note(),['부분 체결 2회 · 25선 1차 2주 남음 · 50선 1차 1주 남음'],'회차표는 남은 수량 대신 알약·남은 예상액을 보이므로 안내에 남은 수량');
  const btc=setup({manual:true,bitcoin:true,currency:'USD',price:90000.12,manualShares:0.00012345,manualAmount:1});btc.change('[data-purchase-shares]','0.00006');
  assert.match(btc.html(),/<p class="buy-track-note">1차 부분 체결 · 0\.00006 BTC 체결, 0\.00006345 BTC 남음<\/p>/,'비트코인 한 회차 안내는 기존 그대로');
  const u=setup({manual:true,manualShares:null,manualAmount:10}),st=u.item.buyPlan.stages[0];delete st.price;Object.assign(st,{actual:4,partial:true});u.render();
  assert.match(u.html(),/<p class="buy-track-note">1차 부분 체결 · 계획에 매수 가격·수량을 입력하면 남은 수량을 계산합니다<\/p>/,'남은 수량을 계산할 수 없으면 회차표로 보내지 않고 필요한 입력을 안내');
  assert.doesNotMatch(u.html(),/회차표에서/);
});

test('분할매수 회차표 PC: 보유 포함 평단 등 보조 줄을 가격 옆 열로 올려 한 회차를 한 줄로 보이고, 폰·비트코인 표는 그대로 둔다',()=>{
  const css='css/purchases.css',PC='@media(min-width:701px)',row='#purchaseTable.no-alert:not(.btc) .purchase-row';
  const cols=cssRule(css,row,PC)['grid-template-columns'];
  assert.match(cols,/^minmax\(var\(--check-round\),1fr\)minmax\(80px,auto\)minmax\(0,1\.3fr\)minmax\(58px,\.7fr\)minmax\(84px,\.6fr\)$/,'회차·수량·상태 비율은 그대로, 가격은 내용 폭, 보조 열이 남는 폭');
  assert.equal(cssRule(css,`${row}>:is(.purchase-qty,.purchase-fill)`,PC)['grid-column'],'4','수량과 투명 입력은 보조 열 다음 같은 칸');
  const sub=cssRule(css,`${row}>.purchase-sub`,PC);
  assert.equal(sub['grid-column'],'3');assert.equal(sub['grid-row'],'1','보조 줄이 첫 줄로 올라온다');
  assert.equal(cssRule(css,'.purchase-sub')['grid-column'],'2/-1','폰은 기존처럼 아래 줄 전체');
  assert.match(cssRule(css,row)['grid-template-columns'],/^minmax\(var\(--check-round\),1fr\)minmax\(0,1\.3fr\)minmax\(58px,\.7fr\)minmax\(84px,\.6fr\)$/,'폰(기본) 열은 그대로');
  assert.equal(cssRule(css,'#purchaseTable:not(.btc) .purchase-row>:is(.purchase-qty,.purchase-fill)')['grid-column'],'3','폰은 수량이 셋째 칸');
  const src=fs.readFileSync(path.join(__dirname,'..',css),'utf8').replace(/\/\*[\s\S]*?\*\//g,''),pc=src.slice(src.indexOf('@media(min-width:701px){\n  #purchaseTable.no-alert'));
  assert.doesNotMatch(pc.slice(0,pc.indexOf('\n}')),/\.btc\b(?!\))/,'비트코인 표 규칙은 건드리지 않는다');
  // 실제 회차 줄: 보유 포함 평단은 순서 안내가 아닌 보조 줄(.purchase-sub)로 그려져 PC 규칙을 받는다.
  const r=setup({currency:'USD',manual:true,tracking:true,price:120,trackingPrice:15000,realStore:true,cachedPrices:true,completionHistory:true,seed(doc,it){
    it.shares=0;
    doc.allocation.groups[0].items.push({id:'deleted-later',ticker:'AAA',tradeTicker:'222222',shares:2,averagePrice:12000});
    it.buyPlan.stages=[
      {id:'first',price:100,shares:1,done:true,actual:1,tradeTargetId:'deleted-later',completionSnapshot:['2026-12-07T13:00:00.000Z',[
        ['deleted-later','222222','KRW',2,12000]]]},
      {id:'second',price:130,shares:1},
    ];
  }});
  const avgSub=[...r.html().matchAll(/<small class="([^"]*)">[^<]*보유 포함 평단/g)].map(m=>m[1]);
  assert.ok(avgSub.length>0,'보유 포함 평단 줄이 그려진다');
  assert.ok(avgSub.every(c=>c==='purchase-sub'),avgSub.join(','));
});

test('분할매수 부분 체결: 긴 예상액은 수량과 독립된 상태 열에 표시한다',()=>{
  const css=cssRule('css/purchases.css','#purchaseTable.no-alert:not(.btc) .purchase-row');
  assert.match(css['grid-template-columns'],/minmax\(84px,\.6fr\)$/,'393px 실측: 약 9,999.9만원의 글자 폭은 약 78px');
});

test('분할매수 부분 체결: 계산할 수 없는 회차는 필요한 입력을 안내하고 비트코인 문구는 유지한다',()=>{
  const r=setup({manual:true}),p=r.item.buyPlan;
  p.stages=[{id:'s',price:10000,shares:1,plannedShares:3,actual:1,partial:true},{id:'missing',actual:4,partial:true}];
  r.render();
  assert.match(r.html(),/부분 체결 2회 · 1차 2주 남음 · 2차 계획에 매수 가격·수량을 입력하면 남은 수량을 계산합니다/);
  const btc=setup({manual:true,bitcoin:true,currency:'USD'});btc.item.buyPlan.stages=[{id:'missing',actual:4,partial:true}];btc.render();
  assert.match(btc.html(),/1차 부분 체결 · 남은 수량은 아래 회차표에서 확인하세요/);
});

test('분할매수: 다른 입력값을 반영하며 표를 다시 그려도 첫 수량 터치가 같은 회차로 이어진다',()=>{
  const r=setup({manual:true});
  r.change('[data-purchase-shares]',2);
  const q=r.input('[data-purchase-shares]'),prev=r.input('[data-purchase-exec]');
  r.ctx.document.activeElement=prev;
  prev.value='10,500';
  let focused=null,prevented=0;
  prev.blur=()=>{
    r.ctx.document.activeElement=null;
    prev.onchange();
    const live=r.input('[data-purchase-shares]');
    assert.notEqual(live,q);
    live.focus=()=>{
      focused=live;
      r.ctx.document.activeElement=live;
    };
  };
  q.onpointerdown({button:0,preventDefault(){prevented++;}});q.onclick();
  assert.equal(prevented,1);assert.equal(focused,r.input('[data-purchase-shares]'));
  assert.equal(r.item.buyPlan.stages[0].execPrice,10500);
  const live=r.input('[data-purchase-shares]');
  assert.equal(r.ctx.document.activeElement,live,'새 DOM의 수량 입력에 실제로 초점이 있음을 먼저 확인');
  const before=r.htmlWrites();
  live.blur=()=>assert.fail('같은 수량 입력을 누르면 이미 있는 초점을 해제하지 않는다');
  live.onpointerdown({button:0,preventDefault(){assert.fail('이미 같은 입력이면 기본 터치를 대체하지 않는다');}});
  live.onclick();
  assert.equal(r.ctx.document.activeElement,live);
  assert.equal(r.htmlWrites(),before,'같은 수량을 누르는 것만으로 표를 다시 그리지 않는다');
});

test('분할매수: 부분 체결가만 정정해도 남은 예상액의 원장 금액 기준은 그대로다',()=>{
  const r=setup({manual:true,manualShares:4,manualAmount:4,price:10000});
  r.change('[data-purchase-shares]',2);
  const status=()=>r.html().match(/남은 예상 <\/span>([^<]+)/)?.[1];
  assert.equal(status(),'약 2만원');
  r.change('[data-purchase-exec]','12,000');
  assert.equal(status(),'약 2만원');
  assert.equal(r.item.buyPlan.stages[0].actual,2);
  assert.equal(r.item.buyPlan.stages[0].execPrice,12000);
});

test('분할매수: 긴 기준가와 체결가는 줄을 쪼개지 않고 비트코인 체결가 스타일은 유지한다',()=>{
  const r=setup({manual:true,manualShares:4,manualAmount:80000,price:123456789});
  r.change('[data-purchase-shares]',2);
  assert.match(r.html(),/<span class="price xlong" aria-hidden="true">₩123456789<\/span>/);
  const b=setup({manual:true,bitcoin:true,currency:'USD',price:90000.12,manualShares:0.00012345,manualAmount:1});
  b.change('[data-purchase-shares]','0.00006');
  assert.match(b.html(),/<span class="price" aria-hidden="true">체결 /);
  assert.equal(cssRule('css/purchases.css','#purchaseTable:not(.btc) .stage-price .price.xlong')['white-space'],'nowrap');
});

function touchAfterPurchaseSave({manual=true,exec=false,from="first",initialTarget}={}){
  const r=setup({manual,manualShares:4,manualAmount:4,price:9500,end:12000,ma:{'25선':10000},budget:20,interactiveFocus:true});
  if(manual)r.item.buyPlan.stages.push({id:'later',price:10000,shares:4,amount:4},{id:'newest',price:9000,shares:4,amount:4});
  if(from==='target'||initialTarget!==undefined)r.item.target=initialTarget??10;
  r.render();
  r.change(manual?'[data-purchase-shares][data-stage="0"]':'[data-purchase-buy-shares][data-key="25선:0"]',1);
  r.initialize();r.render();
  const source=from==='target'?'[data-purchase-target]':from==='price'?'[data-purchase-exec][data-stage="0"]':
    manual?'[data-purchase-shares][data-stage="1"]':'[data-purchase-buy-shares][data-key="end"]';
  const selector=exec?(manual?'[data-purchase-exec][data-stage="0"]':'[data-purchase-exec][data-key="25선:0"]'):
    (manual?'[data-purchase-shares][data-stage="0"]':'[data-purchase-buy-shares][data-key="25선:0"]');
  let resolve,saveCalls=0;
  r.store.saveSection=()=>{saveCalls++;return new Promise(done=>{resolve=done;});};
  const edit=r.input(source),target=r.input(selector),document=r.ctx.document;
  assert.ok(target,'목적 입력·버튼');
  assert.ok(edit,r.inputs('[data-purchase-buy-shares]').map(x=>x.dataset.key).join(','));
  edit.focus();
  edit.blur=()=>{document.activeElement=document.body;edit.onchange();};
  const event={button:0,preventDefault(){event.prevented=true;}};
  function tap(value=1){edit.value=String(value);target.onpointerdown(event);target.onclick();assert.equal(event.prevented,true);}
  async function finish(ok=true,change,emit=false){
    const next=structuredClone(r.store.doc);
    change?.(next.allocation.groups[0].items[0],next.allocation.groups[0].items);
    r.store.doc=next;if(emit)r.emit();
    resolve(ok);await new Promise(done=>setImmediate(done));
  }
  return {...r,document,target,selector,tap,finish,edit,saveCalls:()=>saveCalls};
}

for(const manual of [true,false])for(const exec of [true,false]){
  test(`분할매수 ${manual?'직접':'돌파'} 첫 체결 비동기 저장 뒤 첫 ${exec?'체결가':'수량'} 터치는 새 회차 입력으로 이어진다`,async()=>{
    const r=touchAfterPurchaseSave({manual,exec});
    r.tap();r.target.onclick();assert.equal(r.saveCalls(),1,'중복 click은 최초 체결을 재실행하지 않는다');
    assert.equal(r.document.activeElement,r.document.body,'저장 중 교체될 옛 입력에 초점을 주지 않는다');
    await r.finish();
    const live=r.input(r.selector);
    assert.notEqual(live,r.target,'실제 allocLink.check의 저장 후 redraw를 통과');
    assert.equal(r.document.activeElement,live,'방금 누른 종류·회차의 새 입력에 초점');
    const writes=r.htmlWrites();
    live.onpointerdown({button:0,preventDefault(){assert.fail('같은 입력의 기본 터치 동작을 가로채지 않는다');}});
    live.onclick();
    assert.equal(r.document.activeElement,live);
    assert.equal(r.htmlWrites(),writes);
    assert.equal(r.saveCalls(),1);
  });
}

test('분할매수 비동기 첫 체결 실패나 계획 교체, 계좌 모달 동안에는 늦게 초점을 주지 않는다',async()=>{
  for(const scenario of ['failed','replaced','same key replaced','duplicate id','modal','new focus','wrong tab','next pointer','next key']){
    const r=touchAfterPurchaseSave({exec:true});
    r.tap();
    const other=r.element('unrelated');
    if(scenario==='new focus')other.focus();
    if(scenario==='modal')r.element('linkDialog').showModal();
    if(scenario==='wrong tab')r.ctx.state.tab='plans';
    if(scenario==='next pointer')r.dispatch('pointerdown');
    if(scenario==='next key')r.dispatch('keydown');
    await r.finish(scenario!=='failed',scenario==='replaced'?item=>{item.buyPlan.stages[0].id='different';}:
      scenario==='same key replaced'?item=>{item.buyPlan.stages[0]={...item.buyPlan.stages[0],price:8000};}:
      scenario==='duplicate id'?(item,items)=>{items.push({id:item.id,ticker:'222222',shares:0});}:undefined);
    assert.equal(r.document.activeElement,scenario==='new focus'?other:r.document.body,scenario);
  }
});

test('분할매수 수량 거절 뒤에는 체결가를 터치해도 초점을 옮기거나 저장하지 않는다',()=>{
  const r=touchAfterPurchaseSave({exec:true});
  r.tap(5);
  assert.equal(r.document.activeElement,r.document.body);
  assert.equal(r.saveCalls(),0);
  assert.equal(r.item.buyPlan.stages[1].partial,undefined);
});

for(const exec of [false,true]){
  test(`분할매수 목표 비중 저장 뒤에 첫 ${exec?'체결가를':'수량을'} 입력하면 둘 다 보존한다`,async()=>{
    const r=touchAfterPurchaseSave({exec,from:'target'});
    r.tap(20);
    assert.equal(r.document.activeElement,r.document.body,'저장 전에는 옛 입력으로 보내지 않음');
    await r.finish(true,null,true);
    const live=r.input(r.selector);
    assert.equal(r.document.activeElement,live);
    r.change(r.selector,exec?12000:2);
    await r.finish();
    const item=r.store.doc.allocation.groups[0].items[0];
    assert.equal(item.target,20);
    assert.equal(item.buyPlan.stages[0][exec?'execPrice':'shares'],exec?12000:2);
  });
}
test('분할매수 목표 비중 저장으로 돌파 예산이 바뀌면 늦은 초점을 옛 회차로 주지 않는다',async()=>{
  const r=touchAfterPurchaseSave({manual:false,from:'target',initialTarget:18});
  r.tap(20);
  await r.finish(true,item=>{item.buyPlan.lines.budget=30;},true);
  assert.equal(r.store.doc.allocation.groups[0].items[0].target,20);
  assert.equal(r.document.activeElement,r.document.body);
});

test('분할매수 체결가 정정 저장 후 직접 누른 최신 수량 입력으로 옮긴다',async()=>{
  const r=touchAfterPurchaseSave({from:'price'});
  r.tap(10500);
  assert.equal(r.document.activeElement,r.document.body);
  await r.finish(true,null,true);
  assert.equal(r.document.activeElement,r.input(r.selector));
  r.change(r.selector,2);
  await r.finish();
  const rows=r.store.doc.allocation.groups[0].items[0].buyPlan.stages;
  assert.equal(rows[0].shares,2);
  assert.equal(rows[0].execPrice,10500);
});

test('분할매수: 첫 체결 대기 중 새로 입력한 회차도 blur 뒤 최신 기록에 한 번만 저장한다',async()=>{
  for(const replace of [false,true]){
    const r=touchAfterPurchaseSave({exec:true}),selector='[data-purchase-shares][data-stage="2"]';
    r.tap();r.dispatch('pointerdown');
    const active=r.input(selector),writes=r.htmlWrites();
    active.focus();active.value='3';
    await r.finish(true,replace?item=>{item.buyPlan.stages[2].price=8000;}:null,true);
    assert.equal(r.document.activeElement,active);
    assert.equal(r.input(selector),active,'입력 중인 DOM 유지');
    assert.equal(active.value,'3');
    assert.equal(r.htmlWrites(),writes);
    r.document.activeElement=r.document.body;active.onchange();
    if(replace){
      assert.equal(r.saveCalls(),1);
      assert.match(r.alerts.at(-1),/회차나 계획이 변경/);
    }else{
      assert.equal(r.saveCalls(),2);
      await r.finish();
      const [first,later,last]=r.store.doc.allocation.groups[0].items[0].buyPlan.stages;
      assert.deepEqual([first.shares,later.shares,last.shares],[1,1,3]);
      assert.equal(last.partial,true);
      assert.equal(r.store.doc.allocation.trades['buy:a:newest'].qty,3);
    }
  }
});

test('분할매수 최초 반영 함수가 false 또는 undefined를 반환하면 첫 터치가 다음 입력에 초점을 주지 않는다',()=>{
  for(const result of [false,undefined]){
    const r=touchAfterPurchaseSave({exec:true});
    const check=r.link.check;
    let calls=0;
    if(result===false){
      let prepare=0;
      r.ctx.tradeStorage={pending:()=>++prepare===2,message:'합성 저장 대기'};
      r.link.check=o=>{calls++;assert.equal(check(o),false);return false;};
    }else{
      // 계산에 사용한 대상이 반영 때 사라진 경우의 계좌 조회 결과만 주입한다.
      r.ctx.tradeRows=()=>[];
      r.link.check=o=>{calls++;const applied=check(o);assert.equal(applied,undefined);return applied;};
    }
    r.tap();
    assert.equal(calls,1);
    assert.equal(r.document.activeElement,r.document.body,String(result));
    assert.equal(r.saveCalls(),0);
  }
});

async function chainPurchaseFocus({exec=false,replace=null}={}){
  const r=touchAfterPurchaseSave({exec}),src='[data-purchase-shares][data-stage="2"]';
  r.tap();
  r.dispatch('pointerdown');
  const pending=r.input(src);
  pending.focus();pending.value='3';
  await r.finish(true,replace,true);
  assert.equal(r.document.activeElement,pending,'먼저 저장한 회차가 완료돼도 새 편집은 남긴다');
  assert.equal(pending.value,'3');
  assert.equal(r.saveCalls(),1);
  pending.blur=()=>{r.document.activeElement=r.document.body;pending.onchange();};
  r.dispatch('pointerdown');
  const tap={button:0,preventDefault(){tap.prevented=true;}};
  r.target.onpointerdown(tap);
  assert.equal(tap.prevented,true);
  r.target.onclick();
  assert.equal(r.saveCalls(),2,'3주 입력을 최신 문서에 한 번만 저장하기 시작한다');
  assert.equal(r.document.activeElement,r.document.body,'저장 중 옛 DOM에는 초점을 주지 않는다');
  return r;
}

for(const kind of ['수량','체결가']){
  test(`분할매수 이어지는 첫 터치: 밀린 3주 저장 뒤 ${kind}의 최신 입력과 저장을 잇는다`,async()=>{
    const exec=kind==='체결가',r=await chainPurchaseFocus({exec});
    await r.finish(true,null,true);
    assert.equal(r.document.activeElement,r.input(r.selector),'저장에 쓴 최신 계획에서 목적 칸을 찾는다');
    assert.equal(r.store.doc.allocation.trades['buy:a:newest'].qty,3);
    r.change(r.selector,exec?12000:2);
    await r.finish(true,null,true);
    const a=r.store.doc.allocation;
    assert.equal(a.groups[0].items[0].buyPlan.stages[0][exec?'execPrice':'shares'],exec?12000:2);
    assert.equal(a.trades['buy:a:newest'].qty,3);
    assert.equal(r.saveCalls(),3);
  });
}

test('분할매수 이어지는 첫 터치: 저장 전 목적 회차의 교체는 3주 저장만 하고 초점을 보류한다',async()=>{
  for(const sameKey of [true,false]){
    const r=await chainPurchaseFocus({replace:item=>{
      if(sameKey)item.buyPlan.stages[0].price=9000;
      else item.buyPlan.stages[0].id='replacement';
    }});
    await r.finish(true,null,true);
    assert.equal(r.document.activeElement,r.document.body);
    assert.equal(r.store.doc.allocation.trades['buy:a:newest'].qty,3);
    assert.equal(r.saveCalls(),2);
  }
});

test('분할매수 이어지는 첫 터치: 두 번째 저장 실패·중복 ID·모달·새 터치가 생기면 초점을 보류한다',async()=>{
  for(const condition of ['failed','duplicate','modal','pointer']){
    const r=await chainPurchaseFocus({exec:true});
    if(condition==='modal')r.element('linkDialog').showModal();
    if(condition==='pointer')r.dispatch('pointerdown');
    await r.finish(condition!=='failed',condition==='duplicate'?(it,items)=>items.push({id:it.id,ticker:'222222',shares:0}):null,true);
    assert.equal(r.document.activeElement,r.document.body,condition);
    assert.equal(r.saveCalls(),2);
  }
});

async function targetAfterFirstFill({exec=false,replace=null,value='15'}={}){
  const r=touchAfterPurchaseSave({exec,initialTarget:10}),selector='[data-purchase-target]';
  r.tap();
  r.dispatch('pointerdown');
  const pending=r.input(selector);
  pending.focus();pending.value=value;
  await r.finish(true,(item,items)=>{
    // 실제 원장 저장의 새 문서를 흉내 내고, 처음 그린 계획에는 반영하지 않는다.
    item.buyPlan.stages[1].execPrice=10050;
    replace?.(item,items);
  },true);
  assert.equal(r.document.activeElement,pending,'첫 체결 완료 뒤에도 편집 중인 목표 입력 유지');
  assert.equal(pending.value,value);
  assert.equal(r.store.doc.allocation.trades['buy:a:later'].qty,1);
  assert.equal(r.saveCalls(),1);
  pending.blur=()=>{r.document.activeElement=r.document.body;pending.onchange();};
  return {r,pending};
}

for(const kind of ['그냥 확정','수량','체결가']){
  test(`분할매수: 첫 체결 대기 중 입력한 목표를 확정할 때(${kind}) 최신 문서에 한 번 저장한다`,async()=>{
    const exec=kind==='체결가';
    const {r,pending}=await targetAfterFirstFill({exec});
    if(kind==='그냥 확정')pending.blur();
    else{
      r.target.onpointerdown({button:0,preventDefault(){}});
      r.target.onclick();
    }
    assert.deepEqual(r.alerts,[]);
    assert.equal(r.saveCalls(),2);
    assert.equal(r.document.activeElement,r.document.body);
    await r.finish(true,null,true);
    assert.equal(r.store.doc.allocation.groups[0].items[0].target,15);
    assert.equal(r.store.doc.allocation.trades['buy:a:later'].qty,1);
    if(kind==='그냥 확정')return;
    assert.equal(r.document.activeElement,r.input(r.selector));
    r.change(r.selector,exec?12000:2);await r.finish(true,null,true);
    assert.equal(r.store.doc.allocation.groups[0].items[0].buyPlan.stages[0][exec?'execPrice':'shares'],exec?12000:2);
    assert.equal(r.saveCalls(),3);
  });
}

test('분할매수: 목표 편집의 최신 계좌·계획·목표가 달라졌거나 소유자가 모호하면 저장하지 않는다',async()=>{
  for(const replace of [
    item=>{item.target=12;},
    item=>{item.buyPlan.stages[0].price=9000;},
    (item,items)=>{items.push({id:item.id,ticker:'222222',shares:0});},
    (item,items)=>{items.push({id:'b',name:'새 목표 계좌',ticker:item.ticker,shares:0,target:5});},
  ]){
    const {r,pending}=await targetAfterFirstFill({replace});
    const before=JSON.stringify(r.store.doc);
    pending.blur();
    assert.equal(r.saveCalls(),1);
    assert.equal(JSON.stringify(r.store.doc),before);
    assert.match(r.alerts.at(-1),/목표 비중이나 계획이 변경/);
  }
});

test('분할매수: 최신 문서로 목표 편집을 옮겨도 입력 범위와 실패 뒤 초점 보호를 유지한다',async()=>{
  const invalid=await targetAfterFirstFill({value:'101'});
  invalid.pending.blur();
  assert.equal(invalid.r.saveCalls(),1);
  assert.match(invalid.r.alerts.at(-1),/목표 비중은 0~100 사이/);
  const {r}=await targetAfterFirstFill({exec:true});
  r.target.onpointerdown({button:0,preventDefault(){}});
  r.target.onclick();
  assert.equal(r.saveCalls(),2);
  await r.finish(false,null,true);
  assert.equal(r.document.activeElement,r.document.body);
});

test('분할매수: 최신 목표를 저장하는 동안 목적 회차가 바뀌면 초점을 보류한다',async()=>{
  const {r}=await targetAfterFirstFill({exec:true});
  r.target.onpointerdown({button:0,preventDefault(){}});
  r.target.onclick();
  assert.equal(r.saveCalls(),2);
  await r.finish(true,item=>{item.buyPlan.stages[0].price=9000;},true);
  assert.equal(r.store.doc.allocation.groups[0].items[0].target,15);
  assert.equal(r.document.activeElement,r.document.body);
});

test('분할매수: 목표 편집은 저장하되 먼저 바뀐 목적 회차의 옛 입력에 초점을 주지 않는다',async()=>{
  const {r}=await targetAfterFirstFill({exec:true,replace:item=>{item.buyPlan.stages[0].execPrice=11000;}});
  r.target.onpointerdown({button:0,preventDefault(){}});
  r.target.onclick();
  assert.equal(r.saveCalls(),2);
  await r.finish(true,null,true);
  assert.equal(r.store.doc.allocation.groups[0].items[0].target,15);
  assert.equal(r.store.doc.allocation.groups[0].items[0].buyPlan.stages[0].execPrice,11000);
  assert.equal(r.document.activeElement,r.document.body);
});

test('곡선 후속: 다른 선이 강조돼도 일부만 완료한 다회차 묶음 칩은 첫 미완료 기준가와 평단을 보인다',()=>{
  const r=setup({budget:100,price:9500,end:null,names:['25일선','80일선','32주선'],
    ma:{'25일선':10000,'80일선':12000,'32주선':15000}});
  r.item.averagePrice=8000;
  r.item.buyPlan.buys={
    '25일선:0':{price:10000,actual:2,plannedActual:4,shares:2,plannedShares:4},
    '80일선:0':{price:12000,actual:1.2,shares:1,plannedShares:1},
  };
  r.render();
  const input=k=>r.inputs('[data-purchase-buy-shares]').find(x=>x.dataset.key===k);
  const qty=Number(input('80일선:1').attrs.max);
  assert.ok(qty>0&&Number(input('80일선:2').attrs.max)>0);
  assert.match(r.html(),/class="bp-core warn"/,'다른 선의 부분 체결이 강조됨');
  const chip=r.input('[data-curve-pick="1"]'),before=JSON.stringify(r.doc);
  chip.onclick();
  assert.match(r.html(),/class="bp-tip[^"]*"[^>]*><b>₩13000<\/b><span>₩(\d+)<\/span>/);
  const expected=Math.floor((10*8000+2*10000+qty*13000)/(12+qty));
  assert.equal(curveTipAverage(r),expected,'완료분은 중복하지 않고 말풍선 기준가에 해당하는 회차까지 합산');
  assert.equal(JSON.stringify(r.doc),before);
});

test('곡선 후속: 마지막 미완료 다회차 묶음의 칩 평단은 전역 최종 평단과 구분한다',()=>{
  const r=setup({budget:100,price:9500,end:null,names:['25일선','80일선','32주선'],
    ma:{'25일선':10000,'80일선':12000,'32주선':15000}});
  r.item.averagePrice=8000;
  r.item.buyPlan.buys={
    '25일선:0':{price:10000,actual:2,plannedActual:4,shares:2,plannedShares:4},
    '32주선:0':{price:11999,actual:1.5,shares:1,plannedShares:1,next:null}
  };
  r.render();
  const open=r.inputs('[data-purchase-buy]').filter(x=>!x.checked).map(x=>x.dataset.key);
  assert.deepEqual(open,['25일선:0','80일선:0','80일선:1','80일선:2']);
  const before=JSON.stringify(r.doc);
  assert.equal(curveAverage(r),12285,'전역 최종 평단은 80일선 3차까지 포함한다');
  const chip=r.inputs('[data-curve-pick]').find(field=>/^80일 기준가/.test(field.getAttribute('aria-label')));
  assert.match(chip.getAttribute('aria-label'),/^80일 기준가와 보유 포함 평단 보기/);
  chip.onclick();
  assert.match(r.html(),/class="bp-tip[^"]*"[^>]*><b>₩12000<\/b>/);
  assert.equal(curveTipAverage(r),10842,'칩은 대표 회차인 80일선 1차까지의 평단을 표시한다');
  assert.equal(curveAverage(r),12285,'칩을 골라도 전역 최종 평단은 그대로다');
  assert.equal(JSON.stringify(r.doc),before);
});

test('곡선 후속: 다른 티커 단서가 없어도 0주로 내림된 환산 원장의 정확 수량을 인식한다',()=>{
  const r=setup({currency:'USD',manual:true,fx:1000,price:120});
  r.item.averagePrice=80;
  r.item.buyPlan.stages=[
    {id:'first',price:100,shares:2,plannedShares:5,actual:4,amount:10,partial:true},
    {id:'next',price:120,shares:3,amount:3.6}
  ];
  const row={id:'a',shares:0,converted:true,exact:.5};
  r.doc.allocation.trades={'buy:a:first':{qty:2,price:20000,value:4,items:[row]}};
  r.render();
  assert.equal(curveAverage(r),89.7,'환산 잔량은 주수가 아닌 남은 체결 금액 6만원으로 더함');
  assert.doesNotMatch(r.html(),/환산 (?:\$|최종 평단)/);
  for(const exact of [undefined,0]){
    row.exact=exact;r.render();
    assert.equal(curveAverage(r),91.25,'정확 수량이 없는 0주 원장은 환산 근거가 아님');
  }
});

test('곡선 후속: 기준가가 하나뿐이면 예상 평단 안내를 숨기고 완료 가격 차트 안내는 유지한다',()=>{
  const r=setup({manual:true});
  assert.doesNotMatch(r.html(),/class="card bp-chart"|bp-average-note/);
  r.change('[data-purchase-done]',true);
  assert.doesNotMatch(r.html(),/class="card bp-chart"|예상 평단 ·/);
  assert.match(r.html(),/class="price-chart-fallback">가격 차트 준비 중/);
  r.change('[data-purchase-done]',false);
  r.item.buyPlan.stages[0]={id:'s',price:10000,partial:true,shares:1,actual:1};
  r.render();
  assert.doesNotMatch(r.html(),/class="card bp-chart"|bp-average-note|price-chart-fallback/);
});

test('곡선 후속: 비트코인 기준가와 평단은 정수 달러, 평단의 1달러 미만은 올리지 않는다',()=>{
  const r=setup({bitcoin:true,currency:'USD',manual:true,price:60000.5,fx:1000});
  r.ctx.priceText=(v,c)=>c==='USD'?'$'+v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):roundedWon(v);
  r.item.averagePrice=50000.99;
  r.item.buyPlan.stages=[{id:'first',price:60000.5,shares:.01},{id:'next',price:70000.91,shares:.01}];
  const before=JSON.stringify(r.doc);r.render();
  const card=()=>r.html().match(/<section class="card bp-chart"[\s\S]*?<\/section>/)[0];
  const tip=()=>card().match(/class="bp-tip[^"]*"[^>]*><b>([^<]+)<\/b><span>([^<]+)<\/span>/)?.slice(1);
  assert.deepEqual(tip(),['$60,001','$50,000']);
  assert.match(card(),/(?:최종 |최종 평단\(보유 포함\) <b>)\$60,000</);
  r.input('[data-curve-pick="0"]').onclick();
  assert.deepEqual(tip(),['$60,001','$55,000']);
  r.input('[data-curve-pick="1"]').onclick();
  assert.deepEqual(tip(),['$70,001','$60,000']);
  assert.equal(JSON.stringify(r.doc),before);
});

const completionAssetKey='etf-planner-assets-v1';
const snapshotStage=(doc,i)=>doc.allocation.groups[0].items[0].buyPlan.stages[i];
function assertInvalidated(snapshot){
  assert.equal(snapshot,undefined,'실측 스냅샷 필드를 삭제한다');
}
function completionSetup(extra={}){
  return setup({currency:'USD',manual:true,price:135,realStore:true,cachedPrices:true,completionHistory:true,seed(_doc,it){
    it.shares=1;it.averagePrice=100;
    it.buyPlan.stages=[{id:'first',price:100,shares:2},{id:'second',price:130,shares:1},{id:'third',price:140,shares:1}];
  },...extra});
}
const fillCompletion=(r,i,n)=>r.change(`[data-purchase-shares][data-stage="${i}"]`,n);
const completedAt=(r,h)=>r.at(`2026-12-07T${h}:00:00Z`);

test('엮인 부분 체결과 완료: 실제 저장 뒤 과거 점은 1차 $107.50, 2차 $110.00이고 원장의 첫 시각은 보존',()=>{
  const seen=[],r=completionSetup({snapshotWrites:(key,value)=>{if(key===completionAssetKey)seen.push(JSON.parse(value));}});
  const saved=()=>JSON.parse(r.storage.get(completionAssetKey));
  fillCompletion(r,0,1);
  assert.equal(snapshotStage(saved(),0).completionSnapshot,undefined);
  completedAt(r,14);fillCompletion(r,1,1);
  assert.deepEqual(snapshotStage(saved(),1).completionSnapshot,['2026-12-07T14:00:00.000Z',[['a','AAA','USD',3,110]]]);
  completedAt(r,15);fillCompletion(r,0,2);
  assert.deepEqual(snapshotStage(saved(),0).completionSnapshot,['2026-12-07T15:00:00.000Z',[['a','AAA','USD',4,107.5]]]);
  assert.deepEqual(snapshotStage(saved(),1).completionSnapshot,['2026-12-07T14:00:00.000Z',[['a','AAA','USD',3,110]]]);
  assert.equal(saved().allocation.trades['buy:a:first'].at,'2026-12-07T13:00:00.000Z');
  assert.equal(seen.length,3,'회차·계좌·완료점은 별도 저장을 하지 않는다');
  assert.equal(historicalValue(r,0)?.text,'$107.5');
  assert.equal(historicalValue(r,1)?.text,'$110');
  assert.equal(missingHistory(r),false,'모든 완료점이 있으면 안내하지 않음');
  r.input('[data-curve-pick="0"]').onclick();
  assert.match(r.html(),/class="bp-tip [^"]+"[^>]*><b>\$100<\/b><span>\$107\.5<\/span>/);
});

test('과거 가격 정정 뒤의 점은 원장 추정만 표시하고 완료를 취소한 점은 숨긴다',()=>{
  const r=completionSetup({seed(_doc,it){
    it.shares=1;it.averagePrice=100;
    it.buyPlan.stages=[{id:'first',price:100,shares:1,tradeCurrency:'USD'},{id:'second',price:130,shares:1,tradeCurrency:'USD'},{id:'third',price:140,shares:1}];
  }});
  r.at('2026-12-09T13:00:00Z');fillCompletion(r,0,1);
  r.at('2026-12-10T14:00:00Z');fillCompletion(r,1,1);
  const saved=()=>JSON.parse(r.storage.get(completionAssetKey));
  assert.ok(snapshotStage(saved(),0).completionSnapshot);
  assert.ok(snapshotStage(saved(),1).completionSnapshot);
  r.change('[data-purchase-exec][data-stage="0"]',90);
  assertInvalidated(snapshotStage(saved(),0).completionSnapshot);
  assertInvalidated(snapshotStage(saved(),1).completionSnapshot);
  assert.ok(estimatedValue(r,0));
  assert.ok(estimatedValue(r,1));
  r.change('[data-purchase-done][data-stage="1"]',false);
  assert.equal(snapshotStage(saved(),1).done,undefined);
  assert.equal(snapshotStage(saved(),1).completionSnapshot,undefined);
  const before=r.storage.get(completionAssetKey);r.render();
  assert.equal(r.storage.get(completionAssetKey),before);
  assert.ok(estimatedValue(r,0));
  assert.equal(estimatedValue(r,1),undefined);
});

test('완료 저장에 실패하면 완료·원장·과거 점이 모두 남지 않으며 다시 입력으로만 저장한다',()=>{
  let fail=false;
  const r=completionSetup({snapshotWrites:key=>{if(fail&&key===completionAssetKey)throw Error('합성 저장 실패');}});
  const before=r.storage.get(completionAssetKey);
  fail=true;fillCompletion(r,0,2);
  assert.equal(r.storage.get(completionAssetKey),before);
  assert.equal(r.store.doc.allocation.trades,undefined);
  assert.equal(snapshotStage(r.store.doc,0).done,undefined);
  assert.equal(historyGroups(r).length,0);
  fail=false;completedAt(r,14);fillCompletion(r,0,2);
  assert.equal(snapshotStage(r.store.doc,0).completionSnapshot[0],'2026-12-07T14:00:00.000Z');
  assert.ok(r.store.doc.allocation.trades['buy:a:first']);
});

test('이평선 목표가 한 번에 완료는 저장한 과거 점을 가지되 옛 완료와 알림 자료에는 점을 소급하지 않는다',()=>{
  const r=setup({price:10000,end:10000,budget:5,realStore:true,cachedPrices:true,completionHistory:true,seed(_doc,it){
    it.averagePrice=8000;it.shares=10;
  }});
  r.change('[data-purchase-buy][data-key="end"]',true);
  const a=r.store.doc.allocation,it=a.groups[0].items[0],b=it.buyPlan.buys.end;
  assert.ok(b.completionSnapshot);
  assert.equal(b.completionSnapshot[0],'2026-12-07T13:00:00.000Z');
  assert.equal(b.completionSnapshot[1][0][3],it.shares);
  assert.equal(b.completionSnapshot[1][0][4],it.averagePrice);
  assert.equal(a.trades['buy:a:end'].at,b.completionSnapshot[0]);
  const reload=setup({price:10000,end:10000,budget:5,realStore:true,cachedPrices:true,completionHistory:true,seed(doc){
    Object.assign(doc,JSON.parse(JSON.stringify(r.store.doc)));
  }});
  assert.equal(JSON.stringify(reload.store.doc),JSON.stringify(r.store.doc));
});

test('완료 기록의 환산은 거래 당시 실제 ETF 데이터를 쓰며 계좌가 사라져도 당시 평단을 유지한다',()=>{
  const r=setup({currency:'USD',manual:true,tracking:true,price:120,trackingPrice:15000,realStore:true,cachedPrices:true,completionHistory:true,seed(doc,it){
    it.shares=0;
    doc.allocation.groups[0].items.push({id:'deleted-later',ticker:'AAA',tradeTicker:'222222',shares:2,averagePrice:12000});
    it.buyPlan.stages=[
      {id:'first',price:100,shares:1,done:true,actual:1,tradeTargetId:'deleted-later',completionSnapshot:['2026-12-07T13:00:00.000Z',[
        ['deleted-later','222222','KRW',2,12000]]]},
      {id:'second',price:130,shares:1},
    ];
  }});
  assert.match(r.html(),/보유 포함 평단 \$96/);
  assert.doesNotMatch(r.html(),/환산 보유 포함 평단/);
  assert.equal(historicalValue(r,0)?.converted,true);
  const a=r.store.doc.allocation;
  a.groups[0].items.pop();r.store.saveSection('allocation');r.render();
  assert.match(r.html(),/보유 포함 평단 \$96/);
  assert.doesNotMatch(r.html(),/환산 보유 포함 평단/);
  assert.equal(historicalValue(r,0)?.converted,true);
  assert.ok(historicalValue(r,0));
  assert.ok(snapshotStage(r.store.doc,0).completionSnapshot);
});

test('완료 평단은 자동 시세가 없는 동일 ETF·계좌의 직접 입력 시세로 환산한다',()=>{
  const r=setup({currency:'USD',manual:true,tracking:true,price:120,missingTracking:true,manualTrackingPrice:10000,completionHistory:true,seed(_doc,it){
    it.shares=4;it.averagePrice=11000;
    it.buyPlan.stages=[
      {id:'first',price:100,shares:2,done:true,actual:1.8,tradeTicker:'222222',tradePrice:8500,tradeCurrency:'KRW',
        completionSnapshot:['2026-12-07T13:00:00.000Z',[['a','222222','KRW',2,9000]]]},
      {id:'second',price:130,shares:1},
    ];
  }});
  const before=JSON.stringify(r.doc);
  const shows=value=>{
    const html=r.html();
    assert.ok(html.includes(`보유 포함 평단 $${value}<`),`회차의 보유 포함 평단 $${value}`);
    assert.equal(historicalValue(r,0)?.text,`$${value}`);
  };
  shows(108); // 120 × 9,000 ÷ 10,000. 현재 계좌의 평균가 11,000과 당시 체결가 8,500은 쓰지 않는다.
  r.prices.stocks['222222']={kind:'국내',close:12000,asOf:'2026-01-02'};r.render();
  shows(90); // 같은 코드의 유효 자동 시세가 직접 입력보다 우선한다.
  r.prices.stocks['222222']={kind:'해외',close:12000,asOf:'2026-01-02'};r.render();
  shows(108); // 국내 ETF에 잘못 붙은 해외 시세는 유효한 자동 시세가 아니다.
  assert.equal(JSON.stringify(r.doc),before,'표시와 시세 변경은 기록을 수정하지 않는다');
});

test('완료 평단에는 다른 코드·계좌의 직접 입력 시세나 불명확한 동일 ID를 쓰지 않는다',()=>{
  const r=setup({currency:'USD',manual:true,tracking:true,price:120,missingTracking:true,manualTrackingPrice:10000,completionHistory:true,seed(doc,it){
    it.shares=0;
    doc.allocation.groups[0].items.push({id:'b',ticker:'AAA',tradeTicker:'222222',tradePrice:12000,shares:0});
    it.buyPlan.stages=[
      {id:'first',price:100,shares:2,done:true,actual:1.8,tradeTicker:'222222',tradePrice:8500,tradeCurrency:'KRW',
        completionSnapshot:['2026-12-07T13:00:00.000Z',[['b','222222','KRW',2,9000]]]},
      {id:'second',price:130,shares:1},
    ];
  }});
  const items=r.doc.allocation.groups[0].items,b=items[1];
  const shows=()=>assert.match(r.html(),/보유 포함 평단 \$90</);
  const hides=()=>{assert.ok(!historyGroups(r).some(p=>p.converted));assert.doesNotMatch(r.html(),/<small class="purchase-sub">[^<]*보유 포함 평단/);};
  shows();
  b.tradeTicker='333333';r.render();hides();
  b.tradeTicker='222222';items.push({...b});r.render();hides();
  items.pop();b.tradePrice=0;r.render();hides();
  items.pop();r.render();hides();
  r.prices.stocks['222222']={kind:'국내',close:12000,asOf:'2026-01-02'};r.render();shows();
});

test('완료점과 실제 ETF 수동 시세의 분할 선택이 다르면 다른 단위를 섞지 않는다',()=>{
  for(const skip of [false,true]){
    const r=setup({manual:true,currency:'USD',tracking:true,missingTracking:true,manualTrackingPrice:10000,price:120,realStore:true,cachedPrices:true,completionHistory:true,seed(doc,it){
      it.shares=0;
      it.buyPlan.stages=[
        {id:'first',price:100,shares:2,plannedShares:2,actual:2,done:true,tradeTargetId:'b',tradeTicker:'222222',tradeCurrency:'KRW',tradePrice:10000,
          completionSnapshot:['2026-12-07T12:00:00.000Z',[['b','222222','KRW',2,9000]]]},
        {id:'next',price:140,shares:1,amount:2},
      ];
      doc.allocation.groups[0].items.push({id:'b',ticker:'AAA',tradeTicker:'222222',tradePrice:10000,tradePriceAt:'2026-12-07T09:00:00.000Z',shares:2,averagePrice:9000});
    }});
    const show108=()=>assert.match(r.html(),/보유 포함 평단 \$108</);
    show108();
    const opt={ticker:'222222',from:1,to:2,exDate:'2026-12-08'},before=r.store.doc;
    const plan=r.split.splitPreview(r.ctx.state,before,opt);
    const key=plan.items.find(it=>it.id==='b').key;
    const result=r.split.applySplit(r.ctx.state,before,plan,skip?{items:{[key]:false}}:{});
    const appliedAt='2026-12-08T12:00:00.000Z';
    assert.equal(r.store.saveSection('allocation',result.assetsDoc.allocation),true);
    r.ctx.state=r.split.appendSplitLog(r.ctx.state,{id:'unit',...opt,appliedAt,planner:false,assets:true,assetsTrades:result.assetsTrades});
    r.render();
    const account=r.store.doc.allocation.groups[0].items[1];
    assert.equal(account.tradePrice,skip?10000:5000);
    assert.deepEqual(JSON.parse(JSON.stringify(snapshotStage(r.store.doc,0).completionSnapshot[1][0])),['b','222222','KRW',4,4500]);
    assert.ok(!historyGroups(r).some(p=>p.converted));assert.doesNotMatch(r.html(),/<small class="purchase-sub">[^<]*보유 포함 평단/);
    for(const bad of ['2026-12-08T22:00:00','2026-12-08','2027-02-30T12:00:00Z']){
      account.tradePriceAt=bad;r.render();
      assert.ok(!historyGroups(r).some(p=>p.converted));assert.doesNotMatch(r.html(),/<small class="purchase-sub">[^<]*보유 포함 평단/);
    }
    if(!skip){
      account.tradePriceAt='2026-12-08T21:01:00+09:00';
      r.render();show108();
    }
    const cfg={repo:'fake/quotes',token:'synthetic-not-live'};
    r.storage.set('etf-planner-data-repo',cfg.repo);r.storage.set('etf-planner-github-token',cfg.token);
    r.store.acceptPrices(cfg,{stocks:{AAA:{kind:'해외',close:120,asOf:'2026-12-08'},'222222':{kind:'국내',close:5000,asOf:'2026-12-08'}},fx:{USDKRW:{close:1000}}});
    r.render();show108();
  }
});

test('실제 ETF 분할에서 완료 체결 제외: 옛 단위 스냅샷을 보존하되 새 시세로 $192 평단을 그리지 않는다',()=>{
  for(const include of [false,true]){
    const at='2026-12-07T13:00:00.000Z';
    const photo=[at,[['a','222222','KRW',10,12000]]];
    const r=setup({currency:'USD',manual:true,tracking:true,price:120,trackingPrice:15000,realStore:true,cachedPrices:true,completionHistory:true,seed(_doc,it){
      it.shares=10;it.averagePrice=12000;
      it.buyPlan.stages=[{id:'first',price:100,shares:10,plannedShares:10,done:true,actual:12,tradeTicker:'222222',tradePrice:12000,tradeCurrency:'KRW',completionSnapshot:photo},{id:'second',price:130,shares:1}];
    }});
    assert.match(r.html(),/보유 포함 평단 \$96/);
    const input={ticker:'222222',from:1,to:2,exDate:'2026-12-08'},base=r.store.doc;
    const prev=r.split.splitPreview(r.ctx.state,base,input);
    const result=r.split.applySplit(r.ctx.state,base,prev,{trades:{'buy:a:first':include}});
    r.ctx.state=r.split.appendSplitLog(result.plannerData,{...input,id:'split-example',appliedAt:'2026-12-08T01:00:00.000Z',
      planner:result.plannerChanged,assets:result.assetsChanged,plannerTrades:result.plannerTrades,assetsTrades:result.assetsTrades});
    assert.equal(r.store.saveSection('allocation',result.assetsDoc.allocation),true);
    r.store.prices.stocks['222222'].close=7500;r.render();
    assert.equal(snapshotStage(r.store.doc,0).completionSnapshot[1][0][3],include?20:10);
    if(include)assert.match(r.html(),/보유 포함 평단 \$96/);
    else{
      assert.doesNotMatch(r.html(),/data-completed-average=|보유 포함 평단 \$192/);
      assert.equal(missingHistory(r),true);
    }
  }
});

test('계좌 삭제만으로 완료 평단은 유지하되 이후 그 계좌의 옛 매수 체결가를 고치면 뒤의 점도 숨긴다',()=>{
  const r=completionSetup({seed(doc,it){
    it.shares=1;it.averagePrice=100;it.buyPlan.buyPriority=['b','a'];
    it.buyPlan.stages=[{id:'first',price:100,shares:2},{id:'second',price:130,shares:1},{id:'third',price:140,shares:1}];
    doc.allocation.groups[0].items.push({id:'b',ticker:'AAA',shares:1,averagePrice:100,name:'별도 예시'});
  }});
  fillCompletion(r,0,2);completedAt(r,14);fillCompletion(r,1,1);
  assert.equal(snapshotStage(r.store.doc,1).completionSnapshot[1].find(r=>r[0]==='b')[4],107.5);
  r.store.doc.allocation.groups[0].items.pop();r.store.saveSection('allocation');r.render();
  assert.ok(historicalValue(r,1));
  completedAt(r,15);r.change('[data-purchase-exec][data-stage="0"]',90);
  assert.equal(snapshotStage(r.store.doc,0).execPrice,90);
  assertInvalidated(snapshotStage(r.store.doc,1).completionSnapshot);
  assert.doesNotMatch(r.html(),/data-completed-average/);
});

test('다른 탭 때문에 새 완료점을 숨긴 뒤 저장도 실패하면 메모리에 완료나 원장이 남지 않는다',()=>{
  let fail=false;
  const r=completionSetup({snapshotWrites:key=>{if(fail&&key===completionAssetKey)throw Error('합성 저장 실패');},seed(doc,it){
    it.shares=1;it.averagePrice=100;
    it.buyPlan.stages=[{id:'first',price:100,shares:2},{id:'second',price:130,shares:1}];
    doc.allocation.groups[0].items.push({id:'b',ticker:'AAA',shares:1,averagePrice:80});
  }});
  const other=JSON.parse(r.storage.get(completionAssetKey));
  other.allocation.groups[0].items[1].shares=5;
  const read=r.ctx.localStorage.getItem;
  let concurrent=false;
  r.ctx.localStorage.getItem=key=>{
    if(!concurrent&&key===completionAssetKey&&snapshotStage(r.store.doc,0).completionSnapshot){
      concurrent=true;r.storage.set(key,JSON.stringify(other));fail=true;
    }
    return read(key);
  };
  fillCompletion(r,0,2);
  assert.ok(concurrent,'완료점 생성 뒤 저장 전 다른 탭의 기록이 들어옴');
  assert.equal(snapshotStage(r.store.doc,0).done,undefined);
  assert.equal(r.store.doc.allocation.trades,undefined);
  assert.equal(r.store.doc.allocation.groups[0].items[0].shares,1);
  assert.deepEqual(JSON.parse(r.storage.get(completionAssetKey)),other);
});

for(const obstruction of ['다른 탭 저장','복구 불가 표식','쓰기 실패','게시 시간 초과'])test(`잠금 대기 중 ${obstruction}: 실패한 완료는 메모나 다시 열기로 확정되지 않는다`,async()=>{
  let hold=false,queue=[],fail=false;
  const locks={request(_name,_options,fn){
    return hold?new Promise((resolve,reject)=>queue.push(()=>{try{resolve(fn({}));}catch(e){reject(e);}})):fn({});
  }};
  const release=()=>{hold=false;for(const next of queue.splice(0))next();};
  const r=completionSetup({locks,snapshotWrites:key=>{if(fail&&key===completionAssetKey)throw Error('합성 저장 실패');}});
  const before=r.storage.get(completionAssetKey),original=JSON.parse(before);
  const noFill=doc=>{
    assert.equal(doc.allocation.groups[0].items[0].shares,1);
    assert.equal(snapshotStage(doc,0).done,undefined);
    assert.equal(snapshotStage(doc,0).completionSnapshot,undefined);
    assert.equal(doc.allocation.trades,undefined);
  };
  hold=true;
  const input=r.input('[data-purchase-shares][data-stage="0"]');
  input.value='2';const saved=input.onchange();
  assert.equal(typeof saved?.then,'function');
  if(obstruction==='다른 탭 저장'){
    original.allocation.groups[0].items.push({id:'amount',ticker:'AAA',amount:10});
    r.storage.set(completionAssetKey,JSON.stringify(original));
    r.store.absorbLocal();
  }else if(obstruction==='복구 불가 표식'){
    r.storage.set('etf-planner-linked-trade',JSON.stringify({version:2,entries:[]}));
  }else if(obstruction==='게시 시간 초과'){
    r.storage.set('etf-planner-linked-trade:revision','publish-timeout:example');
  }
  noFill(r.store.doc);
  fail=obstruction!=='게시 시간 초과';
  release();assert.equal(await saved,false);
  noFill(r.store.doc);noFill(JSON.parse(r.storage.get(completionAssetKey)));
  r.storage.delete('etf-planner-linked-trade');fail=false;
  r.store.doc.allocation.groups[0].items[0].buyPlan.note='합성 메모';
  assert.equal(await r.store.saveSection('allocation'),true);
  const disk=JSON.parse(r.storage.get(completionAssetKey));
  noFill(disk);
  assert.equal(disk.allocation.groups[0].items[0].buyPlan.note,'합성 메모');
  assert.equal(disk.allocation.groups[0].items.length,original.allocation.groups[0].items.length);
});

test('완료는 잠금 안에서 되돌릴 수 있는 저널을 먼저 정리한 뒤 같은 원장·평단을 한 번 저장한다',async()=>{
  let resolve,job,wait=false;
  const locks={request(_name,_options,fn){return wait?new Promise(r=>{resolve=r;job=()=>fn({});}):fn({});}};
  const r=completionSetup({locks});
  const raw=r.storage.get(completionAssetKey),key='etf-planner-linked-trade';
  wait=true;
  const input=r.input('[data-purchase-shares][data-stage="0"]');
  input.value='2';const saved=input.onchange();
  r.storage.set(key,JSON.stringify({version:3,entries:[{name:key,before:null},{name:completionAssetKey,before:raw,after:raw+' '}]}));
  r.storage.set(completionAssetKey,raw+' ');
  wait=false;resolve(job());
  assert.equal(await saved,true);
  assert.equal(r.storage.has(key),false);
  const disk=JSON.parse(r.storage.get(completionAssetKey));
  assert.equal(disk.allocation.groups[0].items[0].shares,3);
  assert.equal(disk.allocation.trades['buy:a:first'].qty,2);
  assert.equal(snapshotStage(disk,0).completionSnapshot[1][0][3],3);
});

test('잠금 안에서 원본이 달라졌으면 작성 중인 메모를 덮거나 옛 완료를 확정하지 않는다',async()=>{
  let queued,release;
  const locks={request(_name,_options,fn){return new Promise(resolve=>{release=()=>resolve(fn({}));});}};
  const r=completionSetup({locks}),input=r.input('[data-purchase-shares][data-stage="0"]');
  input.value='2';const saved=input.onchange();queued=release;
  assert.equal(typeof queued,'function');
  r.store.doc.allocation.groups[0].items[0].buyPlan.note='뒤에 작성한 합성 메모';
  queued();
  assert.equal(await saved,false);
  assert.equal(r.store.doc.allocation.groups[0].items[0].buyPlan.note,'뒤에 작성한 합성 메모');
  assert.equal(r.store.doc.allocation.groups[0].items[0].shares,1);
  assert.equal(snapshotStage(r.store.doc,0).completionSnapshot,undefined);
  assert.match(r.alerts.at(-1),/기록이 바뀌었습니다/);
});

for(const edit of ['취소','수량','체결가'])test(`완료 ${edit} 편집이 잠금 안에서 반려되면 메모를 저장해도 기존 완료점·계좌·원장이 남는다`,async()=>{
  let held=false,release;
  const locks={request(_name,_options,fn){return held?new Promise(resolve=>{release=()=>resolve(fn({}));}):fn({});}};
  const r=completionSetup({locks}),journal='etf-planner-linked-trade';
  fillCompletion(r,0,2);
  const before=r.storage.get(completionAssetKey);
  assert.ok(snapshotStage(JSON.parse(before),0).completionSnapshot);
  held=true;
  const field=r.input(`[data-purchase-${edit==='취소'?'done':edit==='수량'?'shares':'exec'}][data-stage="0"]`);
  if(edit==='취소')field.checked=false;else field.value=edit==='수량'?'1':'90';
  const saving=field.onchange();
  assert.equal(JSON.stringify(r.store.doc),before);
  r.storage.set(journal,JSON.stringify({version:2,entries:[]}));
  held=false;release();
  assert.equal(await saving,false);
  assert.equal(JSON.stringify(r.store.doc),before);
  assert.equal(r.storage.get(completionAssetKey),before);
  r.storage.delete(journal);
  r.store.doc.allocation.groups[0].items[0].buyPlan.note='합성 메모';
  assert.equal(await r.store.saveSection('allocation'),true);
  const saved=JSON.parse(r.storage.get(completionAssetKey));
  assert.equal(saved.allocation.groups[0].items[0].buyPlan.note,'합성 메모');
  delete saved.allocation.groups[0].items[0].buyPlan.note;
  assert.deepEqual(saved.allocation.trades,JSON.parse(before).allocation.trades);
  assert.deepEqual(saved.allocation.groups[0].items,JSON.parse(before).allocation.groups[0].items);
  // 정상 재입력에서는 이전에 저장된 완료 평단과 보유를 기존 규칙대로 변경한다.
  r.render();
  const retry=r.input(`[data-purchase-${edit==='취소'?'done':edit==='수량'?'shares':'exec'}][data-stage="0"]`);
  if(edit==='취소')retry.checked=false;else retry.value=edit==='수량'?'1':'90';
  await retry.onchange();
  const updated=snapshotStage(JSON.parse(r.storage.get(completionAssetKey)),0).completionSnapshot;
  if(edit==='체결가')assertInvalidated(updated);
  else assert.equal(updated,undefined);
});

test('계획 삭제가 잠금 안에서 반려되면 기존 체결·평단은 다음 메모 저장에도 남는다',async()=>{
  let held=false,release;
  const locks={request(_name,_options,fn){return held?new Promise(resolve=>{release=()=>resolve(fn({}));}):fn({});}};
  const r=completionSetup({locks}),journal='etf-planner-linked-trade';
  r.ctx.confirm=()=>true;
  fillCompletion(r,0,2);r.edit();
  const before=r.storage.get(completionAssetKey);
  held=true;const deleted=r.element('purchaseDelete').onclick();
  assert.equal(JSON.stringify(r.store.doc),before);
  r.storage.set(journal,JSON.stringify({version:2,entries:[]}));
  held=false;release();
  assert.equal(await deleted,false);
  assert.equal(r.element('purchaseDialog').open,true);
  assert.equal(JSON.stringify(r.store.doc),before);
  r.storage.delete(journal);
  r.store.doc.allocation.groups[0].items[0].buyPlan.note='합성 메모';
  assert.equal(await r.store.saveSection('allocation'),true);
  assert.ok(snapshotStage(JSON.parse(r.storage.get(completionAssetKey)),0).completionSnapshot);
  assert.equal(await r.element('purchaseDelete').onclick(),true);
  assert.equal(JSON.parse(r.storage.get(completionAssetKey)).allocation.groups[0].items[0].buyPlan,undefined);
});

test('열어 둔 설정을 저장해도 다른 탭에서 취소한 완료 평단·체결·원장이 돌아오지 않는다',()=>{
  const r=completionSetup();
  fillCompletion(r,0,2);r.edit();
  const stored=JSON.parse(r.storage.get(completionAssetKey)),live=stored.allocation.groups[0].items[0];
  assert.ok(live.buyPlan.stages[0].completionSnapshot);
  live.shares=1;
  live.buyPlan.stages[0]={id:'first',price:100,shares:2};
  delete stored.allocation.trades;
  r.storage.set(completionAssetKey,JSON.stringify(stored));r.store.absorbLocal();
  r.form.note.value='합성 메모';assert.equal(r.submit(),false);
  assert.match(r.alerts.at(-1),/편집 중 체결 기록이 바뀌었습니다/);
  assert.equal(JSON.parse(r.storage.get(completionAssetKey)).allocation.groups[0].items[0].buyPlan.note,undefined);
  r.element('purchaseDialog').close();r.render();r.edit();r.form.note.value='합성 메모';r.submit();
  const saved=JSON.parse(r.storage.get(completionAssetKey));
  assert.equal(saved.allocation.groups[0].items[0].buyPlan.note,'합성 메모');
  assert.deepEqual(snapshotStage(saved,0),live.buyPlan.stages[0]);
  assert.equal(saved.allocation.groups[0].items[0].shares,1);
  assert.equal(saved.allocation.trades,undefined);
});

test('완료 평단이 있어도 다른 탭 변경 없이 계획 창의 예정 가격과 메모를 저장한다',()=>{
  const r=completionSetup();r.initialize();fillCompletion(r,0,2);r.edit();
  const prev=JSON.parse(r.storage.get(completionAssetKey));
  r.type(r.input('[data-purchase-field="price"][data-stage="1"]'),'140');
  r.form.note.value='합성 메모';
  assert.equal(r.submit(),true);
  const saved=JSON.parse(r.storage.get(completionAssetKey));
  assert.equal(snapshotStage(saved,1).price,140);
  assert.equal(snapshotStage(saved,1).amount,14);
  assert.equal(saved.allocation.groups[0].items[0].buyPlan.note,'합성 메모');
  assert.deepEqual(snapshotStage(saved,0).completionSnapshot,snapshotStage(prev,0).completionSnapshot);
});

test('완료 기록이 있는 계획 창은 저장 잠금을 기다릴 때 추가 입력과 중복 제출을 막는다',async()=>{
  let held=false,release,count=0;
  const locks={request(_name,_options,fn){return held?new Promise(resolve=>{count++;release=()=>resolve(fn({}));}):fn({});}};
  const r=completionSetup({locks});fillCompletion(r,0,2);r.edit();r.form.note.value='합성 메모';
  held=true;const saved=r.submit(),dialog=r.element('purchaseDialog');
  assert.equal(r.form.inert,true);
  assert.equal(r.submit(),false);
  assert.equal(r.element('purchaseDelete').onclick(),false);
  assert.equal(count,1);
  held=false;release();
  assert.equal(await saved,true);
  assert.equal(r.form.inert,false);
  assert.equal(dialog.open,false);
  assert.equal(JSON.parse(r.storage.get(completionAssetKey)).allocation.groups[0].items[0].buyPlan.note,'합성 메모');
});

function asyncCompletionSetup(extra={}){
  return completionSetup({interactiveFocus:true,price:135,
    locks:{request(_name,_options,fn){return Promise.resolve().then(()=>fn({}));}},...extra});
}
function focusCompletion(r,index,value){
  const field=r.input(`[data-purchase-shares][data-stage="${index}"]`);
  field.focus();field.value=String(value);
  let saved;
  field.blur=()=>{r.ctx.document.activeElement=r.ctx.document.body;saved=field.onchange();};
  return {field,saved:()=>saved};
}
function tapCompletionAction(button,checkbox=false){
  button.onpointerdown?.({button:0,preventDefault(){}});
  if(checkbox){button.checked=true;return button.onchange();}
  return button.onclick();
}
const flushedCompletion=()=>new Promise(resolve=>setImmediate(resolve));

for(const path of ['memo','due','dialog','alert','checkbox'])test(`단일 탭 잠금: 첫 완료 blur 다음 ${path}는 새 기록에서 동작한다`,async()=>{
  const r=asyncCompletionSetup();r.initialize();
  const edit=r.element('purchaseMemoEdit');if(path==='memo'&&edit.dataset.purchaseMemo!==undefined)edit.onclick();
  const selector={due:'[data-purchase-act][data-stage="1"]',dialog:'[data-purchase-edit]',alert:'[data-purchase-alert-all]',checkbox:'[data-purchase-done][data-stage="1"]'}[path];
  const button=path==='memo'?r.element('savePurchaseNote'):r.input(selector);
  assert.ok(button,path);
  if(path==='memo')r.type(r.element('purchaseMemo'),'합성 연속 메모');
  const first=focusCompletion(r,0,2);
  // 체크박스·알림은 수정 전 코드에서 기본 초점 이동으로 먼저 blur된다.
  if(!button.onpointerdown)first.field.blur();
  const action=tapCompletionAction(button,path==='checkbox');
  await first.saved();await action;await flushedCompletion();
  if(path==='dialog'){
    assert.equal(r.element('purchaseDialog').open,true);
    r.form.note.value='합성 창 메모';assert.equal(await r.submit(),true);
  }
  const saved=JSON.parse(r.storage.get(completionAssetKey)),it=saved.allocation.groups[0].items[0];
  assert.equal(it.shares,path==='due'||path==='checkbox'?4:3);
  assert.equal(it.buyPlan.stages[0].done,true);
  assert.equal(it.buyPlan.stages[0].completionSnapshot[1][0][3],3);
  assert.equal(saved.allocation.trades['buy:a:first'].qty,2);
  if(path==='memo'||path==='dialog')assert.equal(it.buyPlan.note,path==='memo'?'합성 연속 메모':'합성 창 메모');
  if(path==='alert')assert.equal(it.buyPlan.notify.stages,true);
  if(path==='due'||path==='checkbox'){
    assert.equal(it.buyPlan.stages[1].done,true);
    assert.equal(it.buyPlan.stages[1].completionSnapshot[1][0][3],4);
    assert.equal(saved.allocation.trades['buy:a:second'].qty,1);
  }
  assert.deepEqual(r.alerts,[]);
});

// 회차표 버튼은 공통 경로(bindPurchaseAccountAction)로만 연결한다. onclick에 바로 붙은 버튼은 편집하던 값이 저장되며 새로 그려져 첫 누르기를 잃는다.
const VIEW_KEY='etf-exit-planner-standalone-v1';
function viewActionSetup(extra={}){
  const r=asyncCompletionSetup({seed(doc,it){
    it.shares=1;it.averagePrice=100;it.buyPlan.note='옛 메모';
    it.buyPlan.stages=[{id:'first',price:100,shares:2,done:true,actual:200},{id:'second',price:130,shares:1},{id:'third',price:140,shares:1}];
  },...extra});
  r.initialize();
  const calls=[],label={},real=r.link.viewAction;
  r.link.viewAction=(run,saves)=>{fold();calls.push({saves:!!saves,qty:JSON.parse(r.storage.get(completionAssetKey)).allocation.trades?.['buy:a:second']?.qty??0});return real(run,saves);};
  const fold=()=>{const b=r.input('[data-purchase-fold]');b.querySelector=()=>label;return b;};
  return {r,calls,fold,opened:()=>fold().getAttribute('aria-expanded')==='true'&&label.textContent==='접기',saved:()=>JSON.parse(r.storage.get(completionAssetKey)).allocation};
}
const viewButtons={
  펼치기:{button:k=>k.fold(),done:k=>k.opened()},
  '계좌 상자':{button:k=>k.r.element('purchaseAccountToggle'),done:k=>/id="purchaseAccountDrawer">/.test(k.r.html())},
  '메모 취소':{before:k=>{k.r.element('purchaseMemoEdit').onclick();k.r.type(k.r.element('purchaseMemo'),'버릴 메모');},button:k=>k.r.element('purchaseMemoCancel'),done:k=>/id="purchaseMemoEditor" hidden>/.test(k.r.html())},
};
for(const [name,view] of Object.entries(viewButtons))for(const fresh of [true,false])test(`수량을 고치던 중 처음 누른 ${name}는 저장이 한 번 끝난 뒤 새 화면에서 한 번 실행되고 보기 변경으로 알린다${fresh?'(플래너 원본이 그사이 바뀜)':''}`,async()=>{
  let writes=0;const k=viewActionSetup({snapshotWrites(key){if(key===completionAssetKey)writes++;}}),{r}=k;
  view.before?.(k);k.calls.length=0;writes=0;
  if(fresh)r.storage.set(VIEW_KEY,'{"version":1}'); // 새 브라우저의 첫 플래너 저장. 체결 저장 안에서 합쳐지며 곧바로 다시 그리려 한다
  const edit=focusCompletion(r,1,1),button=view.button(k),draws=r.htmlWrites();let prevented=0;
  assert.equal(view.done(k),false);
  assert.equal(typeof button.onpointerdown,'function');button.onpointerdown({button:0,preventDefault(){prevented++;}});
  assert.equal(prevented,1,'누르는 동안 초점을 옮기지 않아 저장과 다시 그리기가 버튼을 바꾸지 않는다');
  r.store.absorbLocal();assert.equal(r.htmlWrites(),draws,'누르는 동안 들어온 기록도 뗀 뒤에 그린다');
  const first=button.onclick(),again=button.onclick();
  assert.equal(k.calls.length,0,'저장이 끝나기 전에는 실행하지 않는다');
  await edit.saved();await first;await again;await flushedCompletion();
  assert.equal(view.done(k),true);assert.deepEqual(k.calls,[{saves:false,qty:1}],'저장이 끝난 뒤 한 번만, 보기 변경으로');
  const a=k.saved();assert.equal(writes,1);assert.equal(a.groups[0].items[0].shares,2);assert.deepEqual(Object.keys(a.trades),['buy:a:second']);assert.equal(a.groups[0].items[0].buyPlan.note,'옛 메모');
  assert.deepEqual(r.alerts,[]);
});
for(const [why,run] of [
  ['입력 오류',{value:'-3'}],['저장 실패',{fail:true}],['저장을 기다리는 동안 다른 탭으로 옮김',{during:r=>{r.ctx.state.tab='sell';},qty:1}],
  ['저장을 기다리는 동안 창이 열림',{during:r=>{r.element('purchaseDialog').open=true;},qty:1}],['누르기가 취소됨',{cancel:true}]])
  for(const [name,view] of Object.entries(viewButtons))test(`수량을 고치던 중 누른 ${name}: ${why}이면 실행하지 않고 다음 누르기는 실행한다`,async()=>{
  let fail=false;const k=viewActionSetup({snapshotWrites(key){if(fail&&key===completionAssetKey)throw Error('synthetic write failure');}}),{r}=k;
  view.before?.(k);k.calls.length=0;fail=!!run.fail;
  const edit=focusCompletion(r,1,run.value??1),button=view.button(k);button.onpointerdown({button:0,preventDefault(){}});
  if(run.cancel){r.dispatch('pointercancel');assert.equal(r.ctx.document.activeElement,edit.field,'고치던 값은 그대로');edit.field.blur();await edit.saved();}
  else{const action=button.onclick();run.during?.(r);await edit.saved();await action;}
  await flushedCompletion();
  assert.equal(view.done(k),false);assert.deepEqual(k.calls,[]);
  assert.equal(k.saved().trades?.['buy:a:second']?.qty??0,run.qty??(run.cancel?1:0));
  fail=false;r.ctx.state.tab='buys';r.element('purchaseDialog').open=false;r.ctx.document.activeElement=r.ctx.document.body;r.render();
  const next=view.button(k);next.onpointerdown({button:0,preventDefault(){}});await next.onclick();await flushedCompletion();
  assert.equal(view.done(k),true);assert.equal(k.calls.length,1);
});
// 고치던 바로 그 줄의 [체결]·체크는 잔량까지 체결한다(위 '미체결 회차에 수량을 입력한 직후'와 같은 규칙). 수량을 저장하면 줄이 부분 체결로 바뀌어 [체결]이 사라지고 체크의 표시도 달라진다.
for(const mode of ['직접 입력','이동평균선'])for(const how of ['체결','체크'])for(const [prior,qty] of how==='체결'?[[0,2],[0,'전량']]:[[0,2],[2,3],[0,'전량']])for(const locked of [true,false])test(`${mode} 회차의 수량을 고치던 중(${prior} → ${qty}) 같은 줄의 ${how==='체결'?'[체결]을':'체크를'} 누르면 수량을 저장한 뒤 잔량까지 한 번만 체결한다${locked?'':'(저장이 바로 끝남)'}`,async()=>{
  const line=mode==='이동평균선',writes=[]; // 부분 체결 줄에는 [체결] 버튼이 없다
  const r=asyncCompletionSetup({...(locked?{}:{locks:undefined}),...(line?{manual:false,currency:'KRW',price:10000}:{}),snapshotWrites(key,value){if(key===completionAssetKey)writes.push(JSON.parse(value));},seed(doc,it){
    it.shares=1;it.averagePrice=100;if(!line)it.buyPlan.stages=[{id:'first',price:140,shares:4},{id:'second',price:130,shares:1}];
  }});
  r.initialize();const shares=line?'[data-purchase-buy-shares]':'[data-purchase-shares]',done=line?'[data-purchase-buy]':'[data-purchase-done]';
  const planned=Number(r.input(shares).attrs.max);assert.ok(planned>=4,`계획 ${planned}`);
  let saved;const edit=value=>{const field=r.input(shares);field.focus();field.value=String(value);field.blur=()=>{r.ctx.document.activeElement=r.ctx.document.body;saved=field.onchange();};return field;};
  if(prior){edit(prior).blur();await saved;await flushedCompletion();}
  edit(qty==='전량'?planned:qty);
  const button=how==='체결'?r.input('[data-purchase-act]'):r.input(done);assert.ok(button);writes.length=0;
  button.onpointerdown({button:0,preventDefault(){}});if(how==='체크')button.checked=true;
  const action=how==='체크'?button.onchange():button.onclick();await saved;await action;await flushedCompletion();
  const a=JSON.parse(r.storage.get(completionAssetKey)).allocation;assert.equal(a.groups[0].items[0].shares,1+planned);
  assert.deepEqual(Object.values(a.trades).map(x=>x.qty),[planned],'원장은 한 건, 계획 수량 한 번');assert.equal(r.input(done).checked,true);
  assert.deepEqual(writes.map(doc=>doc.allocation.groups[0].items[0].shares),qty==='전량'?[1+planned]:[1+qty,1+planned],'수량 저장 뒤 잔량');assert.deepEqual(r.alerts,[]);
});
test('수량 저장이 실패하거나 거부되거나 취소되면 같은 줄의 [체결]·체크도 실행하지 않는다',async()=>{
  for(const how of ['체결','체크'])for(const why of ['실패','초과','다른 곳','다른 탭']){
    let fail=false;const r=asyncCompletionSetup({snapshotWrites(key){if(fail&&key===completionAssetKey)throw Error('synthetic write failure');}});r.initialize();fail=why==='실패';
    const first=focusCompletion(r,0,why==='초과'?3:1),button=how==='체결'?r.input('[data-purchase-act]'):r.input('[data-purchase-done]'),start=1;
    const action=tapCompletionAction(button,how==='체크');if(why==='다른 곳')r.dispatch('pointerdown');if(why==='다른 탭')r.ctx.state.tab='sell';
    await first.saved();await action;await flushedCompletion();
    const kept=['다른 곳','다른 탭'].includes(why);assert.equal(JSON.parse(r.storage.get(completionAssetKey))?.allocation.groups[0].items[0].shares??start,kept?2:start,`${how} ${why}`);
  }
});
test('회차 이름을 눌러도 체크를 직접 누른 것과 같은 순서로 실행해 거부된 수량 뒤에 체결하지 않는다',()=>{
  const code=require('node:fs').readFileSync(require('node:path').join(__dirname,'../js/purchases.js'),'utf8').match(/function bindPurchaseAccountAction\([\s\S]*?\n\}\n/)[0];let edit={};const log=[];
  const ctx=vm.createContext({focusedPurchaseEdit:()=>edit,purchaseAccountAction:()=>()=>log.push('체크')});vm.runInContext('let purchasePointerDown=false;'+code,ctx);
  const label={},box={closest:s=>s==='label'?label:null,click(){log.push('체크 칸 누름');label.onclick({target:box,preventDefault(){assert.fail('체크 칸의 누르기는 막지 않는다');}});}};
  ctx.bindPurchaseAccountAction(box,()=>{},{checkbox:true});let stopped=0;const name=()=>label.onclick({target:{},preventDefault(){stopped++;}});
  name();assert.deepEqual([log.splice(0),stopped],[['체크 칸 누름'],1],'초점을 옮기는 기본 동작 대신 체크 칸을 누른다');
  box.disabled=true;name();box.disabled=false;edit=null;name();assert.deepEqual([log,stopped],[[],1],'막혔거나 고치던 칸이 없으면 그대로 둔다');
  const button={closest(){assert.fail();}};ctx.bindPurchaseAccountAction(button,()=>{},{});button.onclick();assert.deepEqual(log,['체크']);
});
for(const [name,bad] of [['숫자가 아닌 글자(change가 나지 않음)',{badInput:true}],['검증 안내가 뜬 값',{customError:true}]])for(const partial of [false,true])test(`${name} 뒤에 누른 체크는 체결하지 않고 표시도 되돌린다${partial?'(부분 체결)':''}`,async()=>{
  const r=asyncCompletionSetup();r.initialize();const saved=()=>r.storage.get(completionAssetKey);
  if(partial){const edit=focusCompletion(r,0,1);edit.field.blur();await edit.saved();await flushedCompletion();}
  const before=saved(),box=r.input('[data-purchase-done][data-stage="0"]'),field=r.input('[data-purchase-shares][data-stage="1"]');
  field.defaultValue=field.value;
  for(let n=0;n<2;n++){
    field.focus();if(bad.customError)field.value='1.0e2';field.validity={...bad};
    field.blur=()=>{r.ctx.document.activeElement=field;}; // 안내를 띄우며 초점이 칸으로 돌아와 다시 그리기가 미뤄진 상태
    box.type='checkbox';box.isConnected=true;box.indeterminate=false;await tapCompletionAction(box,true);await flushedCompletion();
    assert.equal(saved(),before);assert.equal(box.checked,false);assert.equal(box.indeterminate,partial);
  }
  field.blur=()=>{r.ctx.document.activeElement=r.ctx.document.body;};field.value=field.defaultValue;field.validity={badInput:false,customError:!!bad.customError};
  await tapCompletionAction(r.input('[data-purchase-done][data-stage="0"]'),true);await flushedCompletion();assert.notEqual(saved(),before,'고치지 않은 칸 뒤의 체크는 그대로 체결한다');
});
for(const locked of [true,false])test(`완료 회차의 수량을 줄이던 중 같은 줄의 체크를 해제하면 고친 수량을 부분 체결로 지킨다${locked?'':'(저장이 바로 끝남)'}`,async()=>{
  const r=asyncCompletionSetup(locked?{}:{locks:undefined});r.initialize();
  const all=focusCompletion(r,0,2);all.field.blur();await all.saved();await flushedCompletion();const saved=()=>JSON.parse(r.storage.get(completionAssetKey)).allocation;assert.equal(saved().groups[0].items[0].shares,3);
  const edit=focusCompletion(r,0,1),box=r.input('[data-purchase-done]');assert.equal(box.checked,true);box.onpointerdown({button:0,preventDefault(){}});box.checked=false;
  const action=box.onchange();await edit.saved();await action;await flushedCompletion();
  assert.equal(saved().groups[0].items[0].shares,2);assert.equal(saved().trades['buy:a:first'].qty,1);assert.equal(saved().groups[0].items[0].buyPlan.stages[0].partial,true);
  const off=r.input('[data-purchase-done]');off.checked=true;await off.onchange();await flushedCompletion();const clear=r.input('[data-purchase-done]');clear.checked=false;await clear.onchange();await flushedCompletion();
  assert.equal(saved().groups[0].items[0].shares,1,'완료 회차의 해제는 그대로 전체 취소');assert.equal(saved().trades?.['buy:a:first'],undefined);
});
// 카드 길게 누르기: 500ms 타이머나 contextmenu로 이름 창을 연다. 이름 창을 닫으면 브라우저가 열 때의 초점으로 되돌리므로, 창은 고치던 칸이 확정되고 새로 그린 뒤에 열려야 한다.
function holdSetup(fresh,extra={}){
  const k=viewActionSetup({...extra,seed(doc,it){
    it.shares=1;it.averagePrice=100;it.buyPlan.note='옛 메모';
    it.buyPlan.stages=[{id:'first',price:100,shares:2,done:true,actual:200},{id:'second',price:130,shares:3},{id:'third',price:140,shares:1}];
    doc.allocation.groups[0].items.push({...JSON.parse(JSON.stringify(it)),id:'b',name:'다른 계획',ticker:'222222'});
  }}),{r}=k,timers=new Map(),opens=[];let seq=0;
  r.ctx.setTimeout=(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;};r.ctx.clearTimeout=id=>timers.delete(id);
  r.ctx.openNameDialog=(id,options)=>{const active=r.ctx.document.activeElement;opens.push({options,active,html:r.html(),close(){r.ctx.document.activeElement=active;}});};
  if(fresh)r.storage.set(VIEW_KEY,'{"version":1}'); // 새 브라우저의 첫 플래너 저장
  const elapse=ms=>{for(const [id,t] of [...timers])if(t.ms===ms&&timers.delete(id))t.fn();},events=[];
  const card=id=>r.inputs('[data-purchase-select]').find(node=>node.dataset.purchaseSelect===id),e=type=>({touches:[{clientX:5,clientY:5}],cancelable:true,preventDefault(){events.push(type);}});
  const press=id=>{const b=card(id);r.dispatch('pointerdown');b.onpointerdown({button:0,preventDefault(){}});b.ontouchstart(e('start'));return b;};
  const lift=b=>{r.dispatch('pointerup');b.ontouchend(e('end'));elapse(0);};
  return {...k,opens,events,e,card,press,lift,elapse};
}
for(const fresh of [true,false])for(const id of ['a','b'])for(const qty of [1,3])for(const by of ['500ms','contextmenu'])test(`수량을 고치던 중 ${id==='a'?'같은':'다른'} 계획 카드를 길게 누르면(${by}) 저장하고 새로 그린 뒤 이름 창을 한 번 연다: ${qty===3?'전량':'부분'} 체결${fresh?'(플래너 원본이 그사이 바뀜)':''}`,async()=>{
  let writes=0;const h=holdSetup(fresh,{snapshotWrites(key){if(key===completionAssetKey)writes++;}}),{r}=h;writes=0;
  const edit=focusCompletion(r,1,qty),b=h.press(id);assert.equal(h.opens.length,0);
  if(by==='500ms')h.elapse(500);else b.oncontextmenu(h.e('menu'));
  b.oncontextmenu(h.e('menu'));h.elapse(500);assert.ok(h.events.length&&h.events.every(x=>x==='menu'),'휴대폰의 길게 누르기 메뉴는 막는다');
  assert.equal(h.opens.length,0,'저장이 끝나기 전에는 창을 열지 않는다');
  await edit.saved();await flushedCompletion();h.lift(b);assert.equal(h.events.at(-1),'end','창을 연 뒤 손을 뗄 때의 클릭은 막는다');await flushedCompletion();
  assert.equal(h.opens.length,1);assert.deepEqual(h.calls,[{saves:false,qty}]);const [open]=h.opens;
  assert.notEqual(open.active,edit.field,'창을 닫을 때 돌아갈 초점이 고치던 칸이면 저장한 결과를 그리지 못한다');
  assert.match(open.html,/class="plan-item active[^>]*data-purchase-select="a"/,'고른 계획은 그대로');if(qty===1)assert.match(open.html,/부분 체결/);
  open.close();h.elapse(0);assert.equal(r.html(),open.html,'창을 닫은 화면은 창을 열 때 이미 최신이다');r.render();assert.equal(r.html(),open.html,'다시 그려도 같은 화면');
  const a=h.saved();assert.equal(writes,1);assert.equal(a.groups[0].items[0].shares,1+qty);assert.deepEqual(Object.keys(a.trades),['buy:a:second']);assert.equal(!!a.groups[0].items[0].buyPlan.stages[1].done,qty===3);
  assert.equal(a.groups[0].items[0].buyPlan.note,'옛 메모');
  open.options.onSave('새 이름');await flushedCompletion();const items=h.saved().groups[0].items;assert.equal(items.find(x=>x.id===id).buyPlan.cardName,'새 이름');assert.equal(items.find(x=>x.id!==id).buyPlan.cardName,undefined);assert.equal(items[0].shares,1+qty);
  assert.deepEqual(r.alerts,[]);
});
for(const [why,run] of [
  ['입력 오류',{value:'-3'}],['저장 실패',{fail:true}],['저장을 기다리는 동안 다른 탭으로 옮김',{during:h=>{h.r.ctx.state.tab='sell';},qty:1}],
  ['저장을 기다리는 동안 창이 열림',{during:h=>{h.r.element('purchaseDialog').open=true;},qty:1}],['저장을 기다리는 동안 다른 곳을 누름',{during:h=>{h.r.dispatch('pointerdown');},qty:1}],
  ['저장을 기다리는 동안 터치가 취소됨',{during:(h,b)=>{b.ontouchcancel();},qty:1}],['저장을 기다리는 동안 다른 수량 칸으로 옮김',{during:h=>{h.r.input('[data-purchase-shares][data-stage="2"]').focus();},qty:1}],
  ['500ms 전에 터치가 취소됨',{before:(h,b)=>{b.ontouchcancel();}}],['500ms 전에 화면을 굴림',{before:(h,b)=>{b.ontouchmove({touches:[{clientX:5,clientY:20}],cancelable:true,preventDefault(){assert.fail('스크롤은 막지 않는다');}});}}],
  ['500ms 전에 손을 뗌',{before:(h,b)=>{b.ontouchend(h.e('end'));assert.deepEqual(h.events,[],'짧은 누르기의 클릭은 막지 않는다');}}]])test(`수량을 고치던 중 카드 길게 누르기: ${why}이면 이름 창을 열지 않고 다음 길게 누르기는 연다`,async()=>{
  let fail=false;const h=holdSetup(false,{snapshotWrites(key){if(fail&&key===completionAssetKey)throw Error('synthetic write failure');}}),{r}=h;fail=!!run.fail;
  const edit=focusCompletion(r,1,run.value??1),b=h.press('b');run.before?.(h,b);h.elapse(500);
  if(run.before){assert.equal(r.ctx.document.activeElement,edit.field,'고치던 값은 그대로');assert.equal(edit.saved(),undefined);edit.field.blur();}
  run.during?.(h,b);await edit.saved();await flushedCompletion();
  assert.equal(h.opens.length,0);assert.deepEqual(h.calls,[]);assert.equal(h.saved().trades?.['buy:a:second']?.qty??0,run.qty??(run.before?1:0));
  fail=false;r.ctx.state.tab='buys';r.element('purchaseDialog').open=false;r.ctx.document.activeElement=r.ctx.document.body;r.dispatch('pointercancel');r.render();
  h.press('b');h.elapse(500);await flushedCompletion();assert.equal(h.opens.length,1);
});
test('카드를 누르는 동안 다른 탭의 기록이 들어오면 길게 누르기는 새 기록으로 그린 뒤 그 기록의 이름 창을 연다',async()=>{
  const h=holdSetup(false),{r}=h,b=h.press('b'),doc=JSON.parse(r.storage.get(completionAssetKey)||JSON.stringify(r.store.doc)),items=doc.allocation.groups[0].items;
  items[0].shares=7;items[1].buyPlan.cardName='다른 탭 이름';r.storage.set(completionAssetKey,JSON.stringify(doc));const draws=r.htmlWrites();r.store.absorbLocal();
  assert.equal(r.htmlWrites(),draws,'누르는 동안에는 그리지 않는다');h.elapse(500);await flushedCompletion();
  assert.equal(h.opens.length,1);assert.equal(h.opens[0].options.cardName,'다른 탭 이름');assert.match(h.opens[0].html,/다른 탭 이름/);const html=h.opens[0].html;r.render();assert.equal(r.html(),html);
});
test('메모를 쓰던 중 카드를 길게 눌러도 초안과 초점을 지키고 이름 창을 연다',async()=>{
  const h=holdSetup(false),{r}=h;r.element('purchaseMemoEdit').onclick();const memo=r.element('purchaseMemo');memo.tagName='TEXTAREA';r.type(memo,'쓰던 메모');memo.focus();const html=r.html();
  const b=h.press('b');h.elapse(500);b.oncontextmenu(h.e('menu'));await flushedCompletion();
  assert.equal(h.opens.length,1,'타이머와 길게 누르기 메뉴가 함께 와도 한 번');assert.equal(h.opens[0].active,memo);assert.equal(r.html(),html,'메모 칸을 새로 그리지 않는다');h.opens[0].close();h.elapse(0);
  assert.equal(r.ctx.document.activeElement,memo);assert.equal(memo.value,'쓰던 메모');assert.equal(h.saved().groups[0].items[0].buyPlan.note,'옛 메모');
});
test('값이 같아 저장 없이 바로 다시 그려진 편집 뒤에도 펼치기는 새 버튼과 표에 함께 반영된다',async()=>{
  const k=viewActionSetup(),{r}=k;r.store.doc.allocation.groups[0].items[0].target=20;r.render();
  const target=r.input('[data-purchase-target]');target.focus();target.value='20.0';target.blur=()=>{r.ctx.document.activeElement=r.ctx.document.body;target.onchange();};
  const button=k.fold();button.onpointerdown({button:0,preventDefault(){}});button.onclick();
  assert.notEqual(r.input('[data-purchase-fold]'),button,'눌러서 새로 그려짐');
  assert.equal(k.opened(),true);assert.deepEqual(k.calls.map(call=>call.saves),[false]);
  r.render();assert.equal(k.fold().getAttribute('aria-expanded'),'true');
});
test('회차표의 버튼은 모두 공통 경로로 연결하고, 체결을 저장하는 버튼만 저장으로 알린다',()=>{
  const manual=setup({realStore:true,cachedPrices:true,manual:true,interactiveFocus:true,seed(doc,it){
    it.shares=5;it.averagePrice=100;it.buyPlan.note='메모';it.buyPlan.stages=[{id:'s1',price:12000,shares:1,done:true,actual:1,execPending:true},{id:'s2',price:11000,shares:1,done:true,actual:1},{id:'s3',price:10500,shares:1},{id:'s4',price:9000,shares:1}];
    const copy=()=>JSON.parse(JSON.stringify(it));doc.allocation.groups[0].items.push({...copy(),id:'b',name:'다른 계획',ticker:'222222'},{...copy(),id:'c',name:'둘째 계좌',buyPlan:undefined});
  }}),lines=setup({interactiveFocus:true}),saves=new Set(),views=new Set();
  manual.initialize();manual.element('purchaseAccountToggle').onclick();manual.element('purchaseMemoEdit').onclick();
  for(const r of [manual,lines]){
    const names=attrs=>[...attrs.matchAll(/ (?:id="([^"]+)"|(data-[\w-]+)(?=[=\s]|$))/g)].map(([,id,data])=>id||data),shown=[...r.html().matchAll(/<button\b([^>]*)>/g)].filter(([,attrs])=>!/ disabled(?:[\s=]|$)/.test(attrs)).map(([,attrs])=>names(attrs)[0]);
    assert.ok(shown.length>=8&&shown.every(Boolean),shown.join());
    let now;r.link.viewAction=(run,flag)=>{(flag?saves:views).add(now);};
    for(const name of new Set(shown)){
      if(name==='purchasePlansBackdrop')continue; // 편집하던 칸이 있으면 목록이 열려 있지 않으므로, 목록 바깥을 눌러 닫는 배경은 예외다
      const nodes=name.startsWith('data-')?r.inputs(`[${name}]`).filter(node=>node.tagName==='BUTTON'&&!node.disabled):[r.element(name)];assert.ok(nodes.length,name);
      for(const node of nodes){assert.equal(typeof node.onpointerdown,'function',name+'는 공통 경로로 연결한다');now=name;node.onclick();}
    }
    for(const node of r.inputs('[type="checkbox"]'))if(node.onchange){now='체크 '+Object.keys(node.attrs).find(key=>key.startsWith('data-'));node.onchange();}
  }
  assert.deepEqual([...saves].sort(),['data-purchase-act','data-purchase-exec-confirm','체크 data-purchase-buy','체크 data-purchase-done']);
  for(const key of ['data-purchase-fold','data-purchase-select','data-purchase-rename','data-purchase-note','purchaseAccountToggle','purchaseMemoCancel','savePurchaseNote','addPurchase'])assert.ok(views.has(key),key+' '+[...views]);
});
test('다른 계획을 그렸을 때만 보던 끝을 잊는다: 목록·알림·동기화로 바뀐 계획',()=>{
  const r=setup({realStore:true,manual:true,interactiveFocus:true,seed(doc,it){doc.allocation.groups[0].items.push({...JSON.parse(JSON.stringify(it)),id:'b',name:'다른 계획',ticker:'222222'});}});
  let left=0;r.link.leaveView=()=>{left++;};r.initialize();r.render();assert.equal(left,0,'같은 계획');
  const pick=id=>r.inputs('[data-purchase-select]').find(node=>node.dataset.purchaseSelect===id).onclick();
  pick('b');assert.equal(left,1,'목록');pick('b');assert.equal(left,1,'같은 계획을 다시 고름');
  r.planner.select('a');r.render();assert.equal(left,2,'푸시 알림·편입 이동');
  r.store.doc.allocation.groups[0].items.splice(0,1);r.render();assert.equal(left,3,'다른 기기에서 삭제됨');
});

for(const input of ['수량','메모'])test(`이미 켜진 쓰기 실패에서 다시 실패해도 편집 중인 ${input} DOM을 버리지 않고 다음 알림·메모를 저장한다`,async()=>{
  let fail=true;
  const r=asyncCompletionSetup({snapshotWrites(key){if(key===completionAssetKey&&fail)throw Error('synthetic write failure');}});
  r.initialize();
  const first=focusCompletion(r,0,2);first.field.blur();assert.equal(await first.saved(),false);
  assert.equal(r.store.localSaveFailed,true);
  const retry=focusCompletion(r,0,2);retry.field.blur();
  const other=input==='메모'?r.element('purchaseMemo'):r.input('[data-purchase-shares][data-stage="1"]');
  if(input==='메모')other.tagName='TEXTAREA';
  other.focus();const renders=r.htmlWrites();
  assert.equal(await retry.saved(),false);assert.equal(r.ctx.document.activeElement,other);
  assert.equal(r.htmlWrites(),renders,'편집 중인 입력 DOM을 교체하지 않는다');
  r.ctx.document.activeElement=r.ctx.document.body;fail=false;
  await r.input('[data-purchase-alert-all]').onclick();await flushedCompletion();
  assert.equal(r.store.localSaveFailed,false);
  const edit=r.element('purchaseMemoEdit');if(edit.dataset.purchaseMemo!==undefined)edit.onclick();
  r.type(r.element('purchaseMemo'),'복구한 합성 메모');
  await r.element('savePurchaseNote').onclick();await flushedCompletion();
  const it=JSON.parse(r.storage.get(completionAssetKey)).allocation.groups[0].items[0];
  assert.equal(it.buyPlan.note,'복구한 합성 메모');
  assert.equal(it.buyPlan.notify.stages,true);
  assert.equal(it.shares,1);
  assert.equal(it.buyPlan.stages[0].completionSnapshot,undefined);
});

test('계획 창 저장이 잠금 대기 30초를 넘으면 편집과 Esc가 풀리고 늦은 요청은 저장되지 않는다',async()=>{
  let held=false,late,signal,expire;
  const locks={request(_name,opts,fn){
    if(!held)return Promise.resolve().then(()=>fn({}));
    if(opts.ifAvailable)return Promise.resolve().then(()=>fn(null));
    signal=opts.signal;
    return new Promise((resolve,reject)=>{late=()=>{try{resolve(fn({}));}catch(error){reject(error);}};});
  }};
  const r=asyncCompletionSetup({locks});
  r.ctx.AbortController=AbortController;
  r.ctx.setTimeout=(fn,delay)=>{if(delay===30000)expire=fn;return 1;};
  r.initialize();const fill=focusCompletion(r,0,2);fill.field.blur();assert.equal(await fill.saved(),true);
  const before=r.storage.get(completionAssetKey);
  r.edit();r.form.note.value='늦게 저장되면 안 되는 합성 메모';held=true;
  const saving=r.submit(),dialog=r.element('purchaseDialog');
  assert.equal(r.form.inert,true);assert.equal(dialog.attrs['aria-busy'],'true');
  let cancelled=false;
  const escape=()=>dialog.events.cancel({preventDefault(){cancelled=true;}});
  escape();assert.equal(cancelled,true);
  await flushedCompletion();
  assert.equal(typeof expire,'function','잠금 대기에 실제 시간 제한이 예약되었다');
  expire();assert.equal(await saving,false);
  assert.equal(signal.aborted,true);
  assert.equal(r.form.inert,false);assert.equal(dialog.attrs['aria-busy'],'false');
  cancelled=false;escape();assert.equal(cancelled,false);
  assert.equal(dialog.open,true);
  assert.match(r.alerts.at(-1),/동기화 응답이 늦어 체결 저장을 보류/);
  assert.equal(r.store.localSaveFailed,false);
  held=false;late?.();await flushedCompletion();
  assert.equal(r.storage.get(completionAssetKey),before);
  r.form.note.value='다시 저장한 합성 메모';assert.equal(await r.submit(),true);
  assert.equal(JSON.parse(r.storage.get(completionAssetKey)).allocation.groups[0].items[0].buyPlan.note,'다시 저장한 합성 메모');
});

test('선행 저장이 실패하면 대기 중 클릭을 실행하지 않으며 잠금 해제 뒤 먼저 시도한 체결·메모도 남지 않는다',async()=>{
  const r=asyncCompletionSetup({snapshotWrites(key){if(key===completionAssetKey)throw Error('synthetic quota');}});
  r.initialize();
  const first=focusCompletion(r,0,2),action=tapCompletionAction(r.input('[data-purchase-edit]'));
  assert.equal(await first.saved(),false);assert.equal(await action,false);
  assert.equal(r.element('purchaseDialog').open,undefined);
  assert.equal(JSON.parse(r.storage.get(completionAssetKey)).allocation.groups[0].items[0].shares,1);
});

test('선행 완료를 기다리던 버튼은 사용자가 새 입력으로 이동하면 그 뒤에 창을 열지 않는다',async()=>{
  let held=false,release;
  const r=asyncCompletionSetup({locks:{request(_key,options,fn){
    if(!held)return Promise.resolve().then(()=>fn({}));
    if(options.ifAvailable)return Promise.resolve().then(()=>fn(null));
    return new Promise(resolve=>{release=()=>resolve(fn({}));});
  }}});
  r.ctx.AbortController=AbortController;r.initialize();held=true;
  const first=focusCompletion(r,0,2),action=tapCompletionAction(r.input('[data-purchase-edit]'));
  await flushedCompletion();assert.equal(typeof release,'function');
  r.dispatch('pointerdown');
  const next=r.input('[data-purchase-shares][data-stage="1"]');next.focus();next.value='1';
  held=false;release();assert.equal(await first.saved(),true);assert.equal(await action,false);
  assert.equal(r.element('purchaseDialog').open,undefined);
  assert.equal(r.ctx.document.activeElement,next);assert.equal(next.value,'1');
  assert.equal(JSON.parse(r.storage.get(completionAssetKey)).allocation.groups[0].items[0].shares,3);
});

for(const failure of [false,true])test(`Tab으로 확정한 두 수량은 선행 저장 ${failure?'실패 시 다음을 보류':'성공 뒤 순서대로 반영'}한다`,async()=>{
  let held=false,release,writes=0;
  const r=asyncCompletionSetup({locks:{request(_key,opts,fn){
    if(!held)return Promise.resolve().then(()=>fn({}));
    if(opts.ifAvailable)return Promise.resolve().then(()=>fn(null));
    return new Promise((resolve,reject)=>{const job=()=>{try{resolve(fn({}));}catch(e){reject(e);}};if(!release)release=job;else{
      const prior=release;release=()=>{prior();job();};
    }});
  }},snapshotWrites(k){if(k===completionAssetKey&&++writes===1&&failure)throw Error('synthetic quota');}});
  r.ctx.AbortController=AbortController;r.initialize();held=true;
  const first=focusCompletion(r,0,2);first.field.blur();
  const second=focusCompletion(r,1,1);second.field.blur();
  await flushedCompletion();assert.equal(typeof release,'function');
  held=false;release();await first.saved();await second.saved();await flushedCompletion();
  const disk=JSON.parse(r.storage.get(completionAssetKey)),it=disk.allocation.groups[0].items[0];
  assert.equal(it.shares,failure?1:4);
  assert.equal(writes,failure?1:2,'두 번째 저장은 성공 뒤에만 한 번 진행');
  if(failure)assert.equal(disk.allocation.trades,undefined);
  else{
    assert.equal(it.buyPlan.stages[0].completionSnapshot[1][0][3],3);
    assert.equal(it.buyPlan.stages[1].completionSnapshot[1][0][3],4);
    assert.equal(disk.allocation.trades['buy:a:first'].qty,2);
    assert.equal(disk.allocation.trades['buy:a:second'].qty,1);
    assert.deepEqual(r.alerts,[]);
  }
});

test('두 번째 확정값은 세 번째 초안의 입력 노드를 바꾸지 않고 저장한다',async()=>{
  let held=false,release,writes=0;
  const r=asyncCompletionSetup({changeOnDetach:true,locks:{request(_key,opts,fn){
    if(!held)return Promise.resolve().then(()=>fn({}));
    if(opts.ifAvailable)return Promise.resolve().then(()=>fn(null));
    return new Promise(resolve=>{release=()=>resolve(fn({}));});
  }},snapshotWrites(key){if(key===completionAssetKey)writes++;}});
  r.ctx.AbortController=AbortController;r.initialize();held=true;
  const first=focusCompletion(r,0,2);first.field.blur();
  const second=focusCompletion(r,1,1);second.field.blur();
  const third=focusCompletion(r,2,1);third.field.type="text";
  await flushedCompletion();assert.equal(typeof release,'function');held=false;release();
  await first.saved();await second.saved();await flushedCompletion();
  const fresh=r.input('[data-purchase-shares][data-stage="2"]');
  assert.equal(fresh,third.field);
  assert.equal(r.ctx.document.activeElement,fresh);
  assert.equal(fresh.value,'1');
  assert.equal(writes,2,'DOM 교체가 보존한 세 번째 초안을 확정하지 않음');
  third.field.blur();await third.saved();
  const saved=JSON.parse(r.storage.get(completionAssetKey));
  assert.equal(writes,3,'복원한 입력은 사용자가 칸을 나올 때 한 번만 확정');
  assert.equal(saved.allocation.groups[0].items[0].shares,5);
  assert.equal(saved.allocation.trades['buy:a:third'].qty,1);
});

test('연결 계좌 안내는 접으면 키보드 초점에서만, 펼치면 초점을 옮겨도 보인다',()=>{
  const css='css/purchases.css',hint='.bp-acc-profit-description';
  assert.equal(cssRule(css,hint).display,'none');
  assert.equal(cssRule(css,'.bp-acc:has(.bp-acc-toggle:is(:focus-visible,[aria-expanded="true"]))+'+hint).display,'block');
});

for(const partial of ['소수점만','기존 수치 뒤 소수점'])test(`편집 중인 숫자 입력(${partial})은 직접 칸을 떠날 때까지 같은 노드를 유지한다`,async()=>{
  let held=false,release,writes=0;
  const r=asyncCompletionSetup({changeOnDetach:true,locks:{request(_key,opts,fn){
    if(!held)return Promise.resolve().then(()=>fn({}));
    if(opts.ifAvailable)return Promise.resolve().then(()=>fn(null));
    return new Promise(resolve=>{release=()=>resolve(fn({}));});
  }},snapshotWrites(k){if(k===completionAssetKey)writes++;}});
  r.ctx.AbortController=AbortController;r.initialize();held=true;
  const first=focusCompletion(r,0,2);first.field.blur();
  const second=focusCompletion(r,1,1);second.field.blur();
  const bad=partial==='소수점만',third=focusCompletion(r,2,bad?'':'0');
  third.field.type='number';
  third.field.validity={badInput:bad};
  await flushedCompletion();held=false;release();await first.saved();await flushedCompletion();
  assert.equal(r.input('[data-purchase-shares][data-stage="2"]'),third.field);
  assert.equal(r.ctx.document.activeElement,third.field);
  assert.equal(third.field.validity.badInput,bad);
  assert.equal(await second.saved(),true);
  assert.equal(writes,2,'진행 중인 숫자와 별개로 두 번째 확정은 이미 저장');
  third.field.validity.badInput=false;
  third.field.value='1';third.field.blur();assert.equal(await third.saved(),true);
  const saved=JSON.parse(r.storage.get(completionAssetKey));
  assert.equal(writes,3);
  assert.deepEqual(Object.values(saved.allocation.trades).map(t=>t.qty),[2,1,1]);
});

test('한글 조합 중인 메모는 확인 전 글자와 입력 노드를 잠금 해제 뒤에도 유지한다',async()=>{
  let held=false,release;
  const r=asyncCompletionSetup({changeOnDetach:true,locks:{request(_key,opts,fn){
    if(!held)return Promise.resolve().then(()=>fn({}));
    if(opts.ifAvailable)return Promise.resolve().then(()=>fn(null));
    return new Promise(resolve=>{release=()=>resolve(fn({}));});
  }}});
  r.ctx.AbortController=AbortController;r.initialize();held=true;
  const first=focusCompletion(r,0,2);first.field.blur();
  const second=focusCompletion(r,1,1);second.field.blur();
  const memo=r.element('purchaseMemo');memo.tagName='TEXTAREA';r.element('buysView').append(memo);
  memo.focus();memo.value='ㅎ';
  await flushedCompletion();held=false;release();await first.saved();await flushedCompletion();
  assert.equal(r.ctx.document.activeElement,memo);
  assert.equal(await second.saved(),true);
  assert.equal(memo.value,'ㅎ');
  memo.value='한';
  assert.equal(r.store.doc.allocation.groups[0].items[0].shares,4);
});

function legacyCurveLedger({tracking=false,average=15500,holdings=4,mixed=false,edit=()=>{}}={}){
  return setup({currency:tracking?'USD':'KRW',manual:true,price:tracking?90:8000,tracking,trackingPrice:12400,completionHistory:true,seed(doc,it){
    it.shares=holdings;it.averagePrice=average;
    const at=day=>`2026-02-0${day}T08:00:00.000Z`;
    const trade=(day,shares,price,extra={})=>({at:at(day),qty:Math.abs(shares),price,currency:'KRW',items:[{id:'a',shares,...extra}]});
    it.buyPlan.stages=[
      {id:'first',price:tracking?100:10000,plannedShares:1,shares:1,done:true,actual:1},
      {id:'second',price:tracking?115:11500,plannedShares:1,shares:1,done:true,actual:1.6},
      {id:'next',price:tracking?130:13000,shares:2}
    ];
    if(tracking)for(const stage of it.buyPlan.stages.slice(0,2))Object.assign(stage,{tradeTicker:'222222',tradeCurrency:'KRW'});
    const trades=doc.allocation.trades={
      'buy:a:second':trade(4,1,18000,{execPrice:16000}),
      'buy:a:first':trade(1,1,14000),
      'buy:later:0':{...trade(5,2,16000),currency:'KRW'}
    };
    if(mixed){
      trades['buy:another:0']={...trade(1,1,20000),currency:'KRW'};
      trades['buy:another:0'].at='2026-02-02T01:00:00.000Z';
      trades['sell:another:0']=trade(2,-1,90000);
      trades['rebuy:another:0']={...trade(3,1,18000),currency:'KRW'};
      delete trades['buy:later:0'];
      trades['buy:a:second'].at='2026-02-04T17:00:00+09:00';
    }
    edit(doc,it,trades);
  }});
}
test('옛 완료 곡선은 0주부터 누적한 체결 원가를 추정하고 칩에도 표시한다',()=>{
  const r=legacyCurveLedger({average:15504.65}); // 기록 원가 ₩15500보다 0.03% 차이는 허용
  const before=JSON.stringify(r.doc),html=r.html();
  assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩14000');
  assert.equal(estimatedValue(r,1),'2차 추정 평단 · ₩15000');
  assert.doesNotMatch(html,averageNotice);
  assert.equal(missingHistory(r),false);
  r.input('[data-curve-pick="0"]').onclick();
  assert.match(r.html(),/<span>₩14000<\/span>/);
  assert.equal(JSON.stringify(r.doc),before);
});
test('기존 보유의 원가를 역산하고 중간 매도는 평단을 유지하며 다른 계획의 재매수도 반영한다',()=>{
  // 기존 2주×12,000 → 첫 매수 1주×14,000 → 다른 매수 1주×20,000 → 1주 매도
  // → 재매수 1주×18,000 → 1주×16,000. 매도를 빼면 첫 완료 시점의 보유 원가가 달라진다.
  const r=legacyCurveLedger({holdings:5,average:15500,mixed:true});
  assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩12666');
  assert.equal(estimatedValue(r,1),'2차 추정 평단 · ₩15500');
});
test('옛 원장 추정의 최종 평단 오차, 분할, 거래 시각·수량·계좌 근거 부족을 구분한다',()=>{
  const options=[
    {average:15508},
    {edit(_d,_it,t){t['buy:a:first'].at='2026-02-30T08:00:00.000Z';}},
    {edit(_d,_it,t){delete t['buy:a:first'].items[0].shares;}},
    {edit(_d,_it,t){t['buy:a:first'].items[0].converted=true;}},
    {edit(_d,_it,t){t['buy:a:first'].at=t['buy:a:second'].at;}},
    {edit(_d,_it,t){t['buy:a:first'].items[0].shares=9;}}
  ];
  for(const option of options){
    const r=legacyCurveLedger(option);
    assert.ok(!historyGroups(r).some(p=>p.estimated));
    assert.equal(missingHistory(r),true);
  }
  const r=legacyCurveLedger();
  r.ctx.state.splitLog=[{ticker:'111111',exDate:'2026-02-03',appliedAt:'2026-02-03T08:00:00.000Z',from:1,to:2}];
  r.render();
  assert.ok(!historyGroups(r).some(p=>p.estimated));
  assert.equal(missingHistory(r),true);
});
test('추정 환산은 실측과 같은 가격축을 쓰고 유효한 실측 스냅샷을 덮지 않는다',()=>{
  const r=legacyCurveLedger({tracking:true,edit(_doc,it){
    it.buyPlan.stages[0].completionSnapshot=['2026-02-01T08:00:00.000Z',[['a','222222','KRW',1,12400]]];
  }});
  assert.equal(historicalValue(r,0)?.text,'$90');
  assert.equal(estimatedValue(r,1),'2차 추정 평단 · $108.87');
  assert.equal(historicalValue(r,1)?.converted,true);
  assert.equal(estimatedValue(r,0),undefined);
  r.input('[data-curve-pick="1"]').onclick();
  assert.match(r.html(),/<span>\$108\.87<\/span>/);
  assert.doesNotMatch(r.html(),/환산 추정 평단|<span>환산 /);
});

test('매수만 있으면 진행 중 부분 체결 뒤의 완료점도 현재 원장으로 추정한다',()=>{
  const r=legacyCurveLedger({holdings:5,average:15600,edit(_doc,it,trades){
    it.buyPlan.stages[2]={id:'next',price:13000,shares:1,plannedShares:2,partial:true,actual:1.6};
    trades['buy:a:next']={at:'2026-02-03T08:00:00Z',qty:1,price:16000,currency:'KRW',items:[{id:'a',shares:1}]};
  }});
  assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩14000');
  assert.equal(estimatedValue(r,1),'2차 추정 평단 · ₩15333');
  assert.equal(missingHistory(r),false);
});

test('예전 부분 체결의 실측을 정정하면 첫 원장 시각의 추정으로만 표시한다',()=>{
  const r=completionSetup({seed(_doc,it){
    it.shares=0;
    it.buyPlan.stages=[{id:'first',price:100,shares:2,tradeCurrency:'USD'},{id:'second',price:130,shares:1}];
  }});
  r.at('2026-12-04T08:00:00Z');fillCompletion(r,0,1);
  r.at('2026-12-09T08:00:00Z');fillCompletion(r,0,2);
  assert.ok(snapshotStage(r.store.doc,0).completionSnapshot);
  assert.match(r.store.doc.allocation.trades['buy:a:first'].at,/2026-12-04/);
  r.at('2026-12-10T08:00:00Z');r.change('[data-purchase-exec][data-stage="0"]',110);
  assertInvalidated(snapshotStage(r.store.doc,0).completionSnapshot);
  r.change('[data-purchase-exec][data-stage="0"]','');
  const restored=JSON.parse(r.storage.get(completionAssetKey));
  const mark=snapshotStage(restored,0).completionSnapshot;
  assert.equal(snapshotStage(restored,0).execPrice,undefined);
  assert.match(restored.allocation.trades['buy:a:first'].at,/2026-12-04/);
  assertInvalidated(mark);
  const reload=setup({manual:true,currency:'USD',price:105,realStore:true,cachedPrices:true,completionHistory:true,seed(doc){
    doc.allocation=structuredClone(restored.allocation);
  }});
  assert.ok(estimatedValue(reload,0));
  assert.equal(reload.storage.get(completionAssetKey),JSON.stringify(restored),'새로고침으로 추정 기록을 저장하지 않음');
  reload.at('2026-12-11T08:00:00Z');
  reload.change('[data-purchase-done][data-stage="0"]',false);
  assert.equal(snapshotStage(reload.store.doc,0).completionSnapshot,undefined);
  fillCompletion(reload,0,2);
  assert.equal(snapshotStage(reload.store.doc,0).completionSnapshot[0],'2026-12-11T08:00:00.000Z');
  assert.ok(historicalValue(reload,0),'취소 뒤 새 완료 스냅샷은 정상 표시');
});

test('옛 체결 원장에 증감이 있으면 미입력·음수 보유를 실제 0주로 역산하지 않는다',()=>{
  for(const shares of [undefined,-1,0]){
    const r=setup({manual:true,price:9000,seed(doc,it){
      it.shares=shares;
      it.buyPlan.stages=[
        {id:'first',price:10000,shares:1,done:true,actual:1},
        {id:'second',price:12000,shares:1}
      ];
      doc.allocation.trades={
        'buy:a:first':{at:'2026-02-01T10:00:00Z',qty:1,price:10000,currency:'KRW',items:[{id:'a',shares:1}]},
        'sell:example:0':{at:'2026-02-04T10:00:00Z',qty:1,price:13000,items:[{id:'a',shares:-1}]}
      };
    }});
    const before=JSON.stringify(r.doc);r.render();
    assert.equal(estimatedValue(r,0),shares===0?'1차 추정 평단 · ₩10000':undefined);
    assert.equal(JSON.stringify(r.doc),before);
  }
});

test('뒤의 부분 체결과 중간 매도가 순서를 잃으면 기초 원가의 역산으로 앞 완료점도 만들지 않는다',()=>{
  const r=setup({manual:true,price:21000,completionHistory:false,seed(_doc,it){
    it.shares=4;it.averagePrice=10000;
    it.buyPlan.stages=[{id:'first',price:16000,shares:1,amount:1.6},
      {id:'second',price:20000,shares:2,amount:4},{id:'next',price:22000,shares:1,amount:2.2}];
  }});
  const timer=day=>{
    const now=Date.parse(`2026-02-0${day}T08:00:00.000Z`);
    r.ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
  };
  const fill=(day,idx,qty)=>{timer(day);r.change(`[data-purchase-shares][data-stage="${idx}"]`,qty);};
  fill(1,0,1);assert.equal(r.item.averagePrice,11200);
  r.doc.allocation.trades['buy:a:first'].currency='KRW';
  fill(2,1,1);timer(3);
  const key='sell:example:0';
  r.link.check({key,ticker:'111111',targetId:'a',ownId:'a',label:'가상 매도',saveSource:true,
    trade:{sign:-1,qty:1,price:15000,value:1.5,currency:'KRW'},commit:()=>key});
  assert.equal(r.doc.allocation.trades[key].items[0].shares,-1);
  r.doc.allocation.trades['buy:a:second'].currency='KRW';r.render();
  assert.equal(estimatedValue(r,0),undefined,'열린 부분 체결과 매도가 섞이면 추정 제외');
  fill(4,1,2);
  r.doc.allocation.trades['buy:a:second'].currency='KRW';r.render();
  assert.equal(r.item.shares,6);
  assert.match(r.doc.allocation.trades['buy:a:second'].at,/2026-02-02/);
  assert.match(estimatedValue(r,0),/^1차 추정 평단/,'완료된 뒤 추정은 현재 원장으로만 계산');
});

test('이평선의 원본 체결 통화도 직접 입력과 같은 규칙으로 대조한다',()=>{
  for(const [planCurrency,tradeCurrency,expected] of [['KRW','KRW',true],['KRW','USD',false],['KRW',undefined,true],['USD',undefined,false],['USD','KRW',true]]){
    const tracking=planCurrency==='USD',price=tracking?100:10000;
    const r=setup({currency:planCurrency,tracking,trackingPrice:12400,price,end:price*1.8,budget:100,names:['25선'],ma:{'25선':price},seed(doc,it){
      it.shares=1;it.averagePrice=10000;
      it.buyPlan.buys={'25선:0':{price,tradePrice:10000,tradeTicker:tracking?'222222':'111111',tradeCurrency,
        tradeTargetId:'a',shares:1,plannedShares:1,actual:1}};
      doc.allocation.trades={'buy:a:25선:0':{at:'2026-02-01T08:00:00Z',qty:1,price:10000,value:1,
        items:[{id:'a',shares:1,execPrice:10000,avgFresh:true}]}};
    }});
    assert.equal(historyGroups(r).some(p=>p.estimated),expected,[planCurrency,tradeCurrency].join('/'));
  }
});

test('다른 계획의 체결은 원장에 통화가 없어도 원본 계획과 대조한다',()=>{
  for(const [currency,expected] of [['USD',undefined],['KRW','1차 추정 평단 · ₩12666']]){
    const r=setup({manual:true,price:8000,seed(doc,it){
      it.shares=2;it.averagePrice=12000;
      it.buyPlan.stages=[{id:'first',price:14000,shares:1},{id:'next',price:18000,shares:1}];
      doc.allocation.groups[0].items.push({id:'other',name:'가상 다른 계획',ticker:'111111',
        buyPlan:{currency,stages:[{id:'s',price:currency==='USD'?100:16000,shares:1}]}});
    }});
    const setAt=day=>{
      const now=Date.parse(`2026-02-0${day}T08:00:00Z`);
      r.ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
    };
    setAt(1);r.change('[data-purchase-shares][data-stage="0"]',1);
    r.doc.allocation.trades['buy:a:first'].currency='KRW';r.render();
    assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩12666');
    const key='buy:other:s',price=currency==='USD'?100:16000,other=r.doc.allocation.groups[0].items.find(it=>it.id==='other');
    setAt(2);
    r.link.check({key,ticker:'111111',targetId:'a',ownId:'a',label:'가상 다른 계획 체결',saveSource:true,
      trade:{sign:1,qty:1,price,execPrice:price,value:2,currency},
      commit:()=>{Object.assign(other.buyPlan.stages[0],{done:true,actual:2,tradeTargetId:'a'});return key;}});
    const rec=r.doc.allocation.trades[key];
    assert.equal(rec.qty,1);assert.equal(rec.items[0].shares,1);
    assert.equal(rec.tradeCurrency,undefined);assert.equal(rec.currency,undefined);
    assert.equal(other.buyPlan.stages[0].tradeCurrency,undefined);
    assert.equal(r.item.shares,4);
    if(currency==='USD')assert.equal(r.item.averagePrice,12666.6666667);
    // 다른 계획도 같은 국내 종목을 직접 사면 통화 기록이 필요 없다. 달러 계획과
    // 모순되는 경우는 원장의 통화 유무와 상관없이 제외한다.
    r.render();assert.equal(estimatedValue(r,0),expected);
    rec.currency='KRW';
    const before=JSON.stringify(r.doc);
    r.render();
    assert.equal(estimatedValue(r,0),expected);
    if(!expected)assert.equal(missingHistory(r),true);
    assert.equal(JSON.stringify(r.doc),before);
  }
});

test('재매수 원장 통화는 같은 원본 카드의 처리 규칙 또는 명시 통화로 확인한다',()=>{
  for(const mode of ['source','sourceMismatch','ledger','unknown','mutable','badTicker']){
    const r=legacyCurveLedger();
    const rec=r.doc.allocation.trades['buy:later:0'];
    delete r.doc.allocation.trades['buy:later:0'];
    // 같은 계좌에 다른 계획의 반영이 생긴 시점부터도 앞의 두 회차는 독립적으로 역산한다.
    r.item.shares=2;r.item.averagePrice=15000;
    const at=Date.parse('2026-02-05T08:00:00Z');
    r.ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[at]));}static now(){return at;}};
    const ticker=mode==='sourceMismatch'?'AAA':'111111',fill={shares:2,price:16000};
    const source={id:'example',ticker,stages:[{name:'25선',buys:[fill]}]};
    if(mode.startsWith('source')||mode==='mutable')r.ctx.state.rebuy={items:[source]};
    const key='rebuy:example:25선:0';
    r.link.check({key,ticker:'111111',targetId:'a',ownId:'a',label:'가상 재매수',saveSource:true,
      trade:r.rebuyAssetBuyFill(source,fill),commit:()=>key});
    const reflected=r.doc.allocation.trades[key];
    assert.equal(reflected.qty,rec.qty);assert.equal(reflected.items[0].shares,2);
    assert.equal(reflected.currency,undefined);
    if(mode==='source')reflected.ticker='111111';
    if(mode==='badTicker')reflected.ticker=['111111'];
    if(mode==='ledger'||mode==='sourceMismatch')reflected.currency='KRW';
    const before=JSON.stringify(r.doc);
    r.render();
    assert.equal(estimatedValue(r,0),['source','ledger'].includes(mode)?'1차 추정 평단 · ₩14000':undefined,mode);
    assert.equal(JSON.stringify(r.doc),before);
  }
});

test('종목을 원화에서 달러로 바꿔도 옛 통화 미확인 체결을 달러로 재해석하지 않는다',()=>{
  for(const stored of [undefined,'KRW']){
    const r=setup({manual:true,price:120,seed(doc,it){
      it.shares=1;it.averagePrice=100;
      it.buyPlan.stages=[{id:'first',price:100,shares:1,done:true,actual:.01},{id:'next',price:180,shares:1}];
      doc.allocation.trades={'buy:a:first':{at:'2026-02-01T08:00:00Z',qty:1,price:100,value:.01,currency:stored,
        items:[{id:'a',shares:1,execPrice:100,avgFresh:true}]}};
    }});
    assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩100');
    // 자산 편집은 코드와 시세만 바꾸고 과거 원장은 그대로 보존한다.
    const ledger=JSON.stringify(r.doc.allocation.trades);
    r.item.ticker='AAA';r.prices.stocks.AAA={kind:'해외',close:120,asOf:'2026-01-02'};
    for(const planCurrency of [undefined,'USD']){
      r.item.buyPlan.currency=planCurrency;r.render();
      assert.equal(estimatedValue(r,0),undefined);
      assert.equal(missingHistory(r),true);
      assert.equal(JSON.stringify(r.doc.allocation.trades),ledger);
    }
  }
});

test('봉이 없는 완료 계획은 과거 추정점을 곡선에, 봉이 있으면 기존 차트와 함께 회차표에 둔다',()=>{
  const r=legacyCurveLedger({edit(_doc,it){it.buyPlan.stages.pop();}});
  const before=JSON.stringify(r.doc),html=r.html();
  assert.match(html,/class="card bp-chart"/);
  assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩14000');
  assert.equal(estimatedValue(r,1),'2차 추정 평단 · ₩15000');
  assert.equal(missingHistory(r),false);
  r.chartSource(sampleChart(r.item.ticker));r.render();
  assert.match(r.html(),/data-purchase-price-chart/);
  assert.doesNotMatch(r.html(),/class="card bp-chart"/);
  assert.match(r.html(),/보유 포함 평단 ₩15000/,'봉 차트를 바꾸지 않고 회차표에서 평단을 표시한다');
  assert.equal(JSON.stringify(r.doc),before);
});

test('옛 N분봉 재매수 키도 정규화한 키와 같이 원본 종목·통화를 대조한다',()=>{
  for(const [name,sourceName] of [['25분봉','25분봉'],['25선','25분봉'],['25분봉','25선']]){
    for(const ticker of ['AAA','111111']){
      const r=setup({manual:true,price:8000,seed(doc,it){
        it.shares=3;it.averagePrice=12000;
        it.buyPlan.stages=[{id:'first',price:14000,shares:1,done:true,actual:1.4},{id:'next',price:18000,shares:1}];
        doc.allocation.trades={
          'buy:a:first':{at:'2026-02-01T08:00:00Z',qty:1,price:14000,currency:'KRW',items:[{id:'a',shares:1}]},
          [`rebuy:with:colon:${name}:0`]:{at:'2026-02-02T08:00:00Z',qty:1,price:100,currency:'KRW',items:[{id:'a',shares:1}]},
        };
      }});
      r.ctx.state.rebuy={items:[{id:'with:colon',ticker,stages:[{name:sourceName,buys:[{shares:1,price:100}]}]}]};
      const before=JSON.stringify([r.doc,r.ctx.state]);r.render();
      assert.equal(estimatedValue(r,0),ticker==='AAA'?undefined:'1차 추정 평단 · ₩17950',`${name}·${ticker}`);
      assert.equal(JSON.stringify([r.doc,r.ctx.state]),before);
    }
  }
});

for(const exact of [true,false])test(`옛 분할매도 수량 정정은 0주·다계좌 반올림 흔적(exact=${exact})이 있어 최초 at 뒤 평단을 추정하지 않는다`,()=>{
  const r=setup({currency:'USD',manual:true,tracking:true,trackingPrice:10000,fx:1000,price:100,completionHistory:true,seed(doc,it){
    Object.assign(it,{shares:3,averagePrice:10000});
    it.buyPlan.stages=[{id:'first',price:100,shares:1,done:true,actual:1.4,tradeTicker:'222222',tradePrice:14000,tradeCurrency:'KRW'},
      {id:'second',price:120,shares:1,done:true,actual:2,tradeTicker:'222222',tradePrice:20000,tradeCurrency:'KRW'},
      {id:'next',price:130,amount:4}];
    doc.allocation.groups[0].items.push({id:'z',ticker:'222222',name:'가상 Z',shares:2,averagePrice:10000});
  }});
  const check=(day,key,sign,qty,price,picks)=>{
    r.at(`2026-02-0${day}T08:00:00Z`);
    assert.equal(r.link.check({key,ticker:'222222',trade:{sign,qty,price,value:qty*price/1e4,currency:'KRW'},
      picks,commit:()=>key}),true);
  };
  const pick=(id,n)=>({id,unit:'shares',n});
  const key='sell:example:0';
  check(1,'buy:a:first',1,1,14000,[pick('a',1)]);
  check(2,key,-1,2,9000,[pick('a',1),pick('z',1)]);
  check(3,'buy:a:second',1,1,20000,[pick('a',1)]);
  for(const [day,k] of [[1,'buy:a:first'],[2,key],[3,'buy:a:second']])
    r.doc.allocation.trades[k].at=`2026-02-0${day}T08:00:00Z`;
  const accounts=r.doc.allocation.groups[0].items;
  assert.equal(accounts.reduce((n,it)=>n+it.shares,0),5);
  assert.equal(accounts.reduce((n,it)=>n+it.shares*it.averagePrice,0)/5,12600);
  assert.equal(r.link.rescale(key,{sign:-1,qty:1,price:9000,value:.9,currency:'KRW'}),true);
  const sale=r.doc.allocation.trades[key];
  assert.equal(sale.at,'2026-02-02T08:00:00Z');
  assert.deepEqual(Array.from(sale.items,({id,shares,exact})=>[id,shares,exact]),[['a',-1,-.5],['z',0,-.5]]);
  if(!exact)for(const row of sale.items)delete row.exact; // exact를 저장하지 않은 옛 다계좌 행도 보호
  const before=JSON.stringify(r.doc),rules=JSON.stringify(r.rules());
  r.render();
  assert.deepEqual([estimatedValue(r,0),estimatedValue(r,1)],[undefined,undefined],
    '정정 뒤 보유 수량 합계가 맞아도 현재 원가를 최초 at의 완료 평단으로 소급하지 않음');
  assert.equal(missingHistory(r),true);
  assert.equal(JSON.stringify(r.doc),before);
  assert.equal(JSON.stringify(r.rules()),rules);
});

for(const inputShares of [1,2])test(`옛 손절 원장의 단일 반올림 행은 ${inputShares===1?'0주라도':'음수라도'} 수량 정정 시각을 증명하지 못한다`,()=>{
  const r=setup({manual:true,price:8000,completionHistory:true,seed(doc,it){
    it.shares=2;it.averagePrice=10000;
    it.buyPlan.stages=[{id:'first',price:14000,shares:1,done:true,actual:1.4},
      {id:'second',price:16000,shares:1,done:true,actual:1.6},{id:'next',price:18000,shares:1}];
  }});
  const trade=(day,key,sign,qty,price,n)=>{
    assert.equal(r.link.check({key,ticker:'111111',trade:{sign,qty,price,value:qty*price/1e4,currency:'KRW'},
      picks:[{id:'a',unit:'shares',n}],commit:()=>key}),true);
    const rec=r.doc.allocation.trades[key];
    rec.at=`2026-02-0${day}T08:00:00Z`;rec.currency='KRW';
    return rec;
  };
  const key='cut:rounding:0';
  trade(1,'buy:a:first',1,1,14000,1);
  trade(2,key,-1,3,9000,inputShares);
  assert.equal(r.link.rescale(key,{sign:-1,qty:1,price:9000,value:.9,currency:'KRW'}),true);
  const cut=r.doc.allocation.trades[key];
  assert.equal(cut.at,'2026-02-02T08:00:00Z');
  assert.equal(cut.items.length,1);
  assert.equal(cut.items[0].shares,inputShares===1?0:-1);
  assert.ok(cut.items[0].exact<0&&cut.items[0].exact!==cut.items[0].shares);
  trade(3,'buy:a:second',1,1,16000,1);
  r.render();
  assert.equal(estimatedValue(r,0),undefined,'양수 기초 원가는 반올림 흔적과 뒤 매수를 지나 역산하지 않는다');
  assert.equal(estimatedValue(r,1),undefined);
  assert.equal(missingHistory(r),true);
});

test('옛 손절 원본 cuts의 부분 체결과 원장 키가 일치할 때만 이후 평단 추정을 막는다',()=>{
  const r=setup({manual:true,price:8000,completionHistory:true,seed(doc,it){
    Object.assign(it,{shares:3,averagePrice:12800});
    it.buyPlan.stages=[{id:'first',price:14000,shares:1,done:true,actual:1.4},
      {id:'second',price:16000,shares:1,done:true,actual:1.6},{id:'next',price:18000,shares:1}];
    doc.allocation.trades={
      'buy:a:first':{at:'2026-02-01T08:00:00Z',qty:1,currency:'KRW',price:14000,items:[{id:'a',shares:1}]},
      'cut:with:colon:1':{at:'2026-02-02T08:00:00Z',qty:1,price:9000,items:[{id:'a',shares:-1}]},
      'buy:a:second':{at:'2026-02-03T08:00:00Z',qty:1,currency:'KRW',price:16000,items:[{id:'a',shares:1}]}
    };
  }});
  const source={id:'with:colon',ticker:'111111',cuts:[{shares:1,price:8000,plannedShares:3,partial:true},{shares:1,price:9000,plannedShares:1}]};
  r.ctx.state.rebuy={items:[source]};
  r.render();
  assert.match(estimatedValue(r,0),/^1차 추정 평단/);
  assert.equal(estimatedValue(r,1),'2차 추정 평단 · ₩12800','다른 손절 회차의 부분 체결은 무관');
  Object.assign(source.cuts[1],{partial:true,plannedShares:2});
  r.render();
  assert.equal(estimatedValue(r,0),undefined,'기초 원가를 현재에서 역산하므로 앞 완료점도 불확실');
  assert.equal(estimatedValue(r,1),undefined);
  assert.equal(missingHistory(r),true);
});

test('다른 계좌에서 나눠 체결한 옛 회차를 계획 이전 뒤 단일 최초 체결로 역산하지 않는다',()=>{
  const r=setup({currency:'USD',manual:true,tracking:true,trackingPrice:10000,price:100,fx:1000,completionHistory:true,seed(doc,a){
    const plan=a.buyPlan;
    delete a.buyPlan;a.shares=0;
    plan.buyPriority=['a','z'];
    plan.stages=[{id:'first',price:100,amount:1},{id:'second',price:100,amount:2},{id:'third',price:100,amount:2},{id:'next',price:130,amount:1}];
    doc.allocation.groups[0].items.push({id:'z',name:'가상 두 번째 계좌',ticker:a.ticker,tradeTicker:a.tradeTicker,shares:0,buyPlan:plan});
  }});
  const allocation=r.doc.allocation,[a,z]=allocation.groups[0].items,plan=z.buyPlan;
  const fill=(day,index,qty,quote,priority)=>{
    r.at(`2026-12-0${day}T08:00:00Z`);
    r.prices.stocks['222222'].close=quote;plan.buyPriority=priority;r.render();fillCompletion(r,index,qty);
  };
  fill(1,0,1,10000,['a','z']);
  fill(2,1,1,10000,['z','a']);
  fill(3,2,1,20000,['a','z']);
  assert.equal(a.shares,2);assert.equal(a.averagePrice,15000,'3차 완료 시 살아남은 계좌의 실제 환산 평단은 $150');
  fill(4,1,2,10000,['a','z']);
  assert.deepEqual([a.shares,z.shares],[3,1],'나머지 1주는 실제 shift로 다른 계좌에 반영');
  const second=allocation.trades['buy:z:second'];
  assert.equal(second.qty,2);
  assert.match(second.at,/2026-12-02/,'누적 매수 원장은 최초 부분 체결 시각을 보존');
  assert.deepEqual(Array.from(second.items,x=>[x.id,x.shares]),[['z',1],['a',1]]);
  for(const stage of plan.stages)delete stage.completionSnapshot; // 도입 전 옛 완료 문서
  const kept=r.link.keepBuyPlans(allocation,new Set([z]));
  assert.equal(kept.moved[0].to,a);
  allocation.groups[0].items=allocation.groups[0].items.filter(it=>it!==z);
  assert.equal(allocation.trades['buy:z:second'],undefined);
  assert.deepEqual(Array.from(allocation.trades['buy:a:second'].items,x=>[x.id,x.shares]),[['z',1],['a',1]]);
  r.render();
  assert.equal(estimatedValue(r,0),'1차 추정 평단 · $100','불확실한 누적보다 앞선 단일 완료는 남긴다');
  assert.equal(historicalValue(r,0)?.converted,true);
  assert.equal(estimatedValue(r,2),undefined,'옛 원장으로 $133.33의 취약한 3차 평단을 표시하지 않는다');
  assert.equal(missingHistory(r),true);
});

test('계획을 이전한 옛 원장의 전체 수량을 일부 계좌 증감으로 대신하지 않는다',()=>{
  for(const [whole,other,expected] of [
    [2,null,undefined], // 원래 총량만 남고 지운 계좌 행은 없음
    [1,{id:'removed',shares:0},undefined], // 이전 전 다계좌 원장은 0주 행까지 일부 반영일 수 있음
    [1,null,'2차 추정 평단 · ₩15000'], // 단일 항목·단일 수량인 옛 기록은 유지
  ]){
    const r=legacyCurveLedger({edit(_doc,_it,trades){
      const first=trades['buy:a:first'];first.qty=whole;
      if(other)first.items.push(other);
    }});
    assert.equal(estimatedValue(r,1),expected);
  }
});
function legacyZeroSale({key='cut:rounding:0',qty=1,items=[{id:'a',shares:0,exact:-.333333333333}],averagePrice=12888.8888889}={}){
  const r=setup({manual:true,price:8000,completionHistory:true,seed(doc,it){
    // 2주@10000 → 매수 1주@14000 → 손절 1주 → 매수 1주@16000.
    // 옛 편집으로 손절 반영 1주를 되돌렸지만 평단은 정정 전 12888.8888889 그대로인 백업.
    Object.assign(it,{shares:4,averagePrice});
    it.buyPlan.stages=[{id:'first',price:14000,shares:1,done:true,actual:1.4},
      {id:'second',price:16000,shares:1,done:true,actual:1.6},{id:'next',price:18000,shares:1}];
    doc.allocation.trades={
      'buy:a:first':{at:'2026-02-01T08:00:00Z',qty:1,currency:'KRW',price:14000,items:[{id:'a',shares:1}]},
      [key]:{at:'2026-02-02T08:00:00Z',qty,price:9000,items},
      'buy:a:second':{at:'2026-02-03T08:00:00Z',qty:1,currency:'KRW',price:16000,items:[{id:'a',shares:1}]}
    };
  }});
  r.render();
  return r;
}

test('옛 백업에서 0주로 정정한 손절도 뒤 매수와 섞이면 이전 원가 대조에 쓰지 않는다',()=>{
  const r=legacyZeroSale();
  assert.equal(estimatedValue(r,0),undefined);
  assert.equal(estimatedValue(r,1),undefined);
  assert.equal(missingHistory(r),true);
});

for(const side of ['cut','sell']){
  for(const [name,qty,items] of [
    ['삭제 계좌',1,[{id:'a',shares:0},{id:'removed',shares:-1}]],
    ['계좌 단위 초과',2,[{id:'a',shares:0}]],
    ['계좌 체결량과 실제 증감 불일치',1,[{id:'a',shares:0,qty:1}]]
  ]){
    test(`옛 ${side} 0주 원장: ${name} 근거도 이전 평단 역산을 막는다`,()=>{
      const r=legacyZeroSale({key:`${side}:rounding:0`,qty,items});
      assert.equal(estimatedValue(r,0),undefined,'11851원으로 오염된 최초 추정점을 표시하지 않는다');
      assert.equal(estimatedValue(r,1),undefined);
      assert.equal(missingHistory(r),true);
    });
  }
}
test('불확실성 근거 없는 0주 행은 정상적인 이전·이후 추정점을 막지 않는다',()=>{
  for(const entry of [{id:'a',shares:0},{id:'a',shares:0,qty:0}]){
    const r=legacyZeroSale({items:[entry],averagePrice:12500});
    assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩11333');
    assert.equal(estimatedValue(r,1),'2차 추정 평단 · ₩12500');
    assert.equal(missingHistory(r),false);
  }
});

for(const side of ['buy','rebuy']){
  test(`옛 ${side} 0주 원장도 뒤 매도와 섞이면 이전 평단 역산을 막는다`,()=>{
    const r=legacyZeroSale({items:[{id:'a',shares:-1}],averagePrice:12888.8888889});
    r.item.shares=3;
    const trades=r.doc.allocation.trades;
    trades[`${side}:rounding:0`]={at:'2026-02-02T07:00:00Z',qty:2,currency:'KRW',price:12000,
      items:[{id:'a',shares:0}]};
    r.render();
    assert.equal(estimatedValue(r,0),undefined,'불확실한 0주 매수도 뒤 매도와 엮이면 기초 원가의 근거가 아니다');
    assert.equal(estimatedValue(r,1),undefined);
    assert.equal(missingHistory(r),true);
  });
}

test('재매수 별칭은 콜론으로 끝나는 조각이 아니라 단계명 전체만 정규화한다',()=>{
  const r=legacyCurveLedger({edit(_doc,it,trades){
    Object.assign(it,{shares:4,averagePrice:14500});
    delete trades['buy:later:0'];
    trades['sell:example:0']={at:'2026-02-02T12:00:00Z',qty:1,price:14000,items:[{id:'a',shares:-1}]};
    trades['rebuy:with:colon:사용자:25분봉:0']={at:'2026-02-02T08:00:00Z',qty:1,currency:'KRW',price:16000,items:[{id:'a',shares:1}]};
  }});
  assert.ok(estimatedValue(r,1),'실제 원가 모순이나 부분 표시가 없을 때는 추정');
  r.ctx.state.rebuy={items:[{id:'with:colon',ticker:'111111',stages:[
    {name:'사용자:25분봉',buys:[{shares:1,price:16000,plannedShares:2,partial:true}]}
  ]}]};
  r.render();
  assert.equal(estimatedValue(r,0),undefined);
  assert.equal(estimatedValue(r,1),undefined);
});

test('옛 분할매도 부분 체결은 단일 1주 원장이어도 앞 평단을 역산하지 않는다',()=>{
  const r=setup({manual:true,price:8000,seed(doc,it){
    Object.assign(it,{shares:5,averagePrice:13100});
    it.buyPlan.stages=[{id:'first',price:14000,shares:1,done:true,actual:1.4},
      {id:'second',price:20000,shares:1,done:true,actual:2},{id:'next',price:22000,shares:1}];
    doc.allocation.trades={
      'buy:a:first':{at:'2026-02-01T08:00:00Z',qty:1,currency:'KRW',price:14000,items:[{id:'a',shares:1}]},
      'sell:with:colon:1':{at:'2026-02-02T08:00:00Z',qty:1,price:9000,items:[{id:'a',shares:-1}]},
      'buy:a:second':{at:'2026-02-03T08:00:00Z',qty:1,currency:'KRW',price:20000,items:[{id:'a',shares:1}]}
    };
  }});
  // 다른 회차가 미완료여도 현재 원장의 회차가 실제 완료라면 기존 1주 재생을 유지한다.
  const sale={id:'with:colon',checked:[false,true],fills:{0:{plannedQty:3,qty:1},1:{plannedQty:1,qty:1}}};
  r.ctx.state.plans=[sale];r.render();
  assert.equal(estimatedValue(r,1),'2차 추정 평단 · ₩13100');
  for(const [checked,fill] of [
    [false,{plannedQty:3,qty:1}],
    [true,{plannedQty:1,qty:1,execution:{plannedQty:3,qty:1}}],
    [true,{plannedQty:1,qty:1,execution:{plannedQty:1,qty:1,rows:[{plannedQty:3,qty:1}]}}],
    [true,{plannedValue:3,value:1}],
  ]){
    sale.checked[1]=checked;sale.fills[1]=fill;r.render();
    assert.equal(estimatedValue(r,0),undefined);
    assert.equal(estimatedValue(r,1),undefined);
  }
});

function multiShareHistory({tracking=false,have=false,count=3,sale=false,edit=()=>{}}={}){
  const expected=[];
  const r=setup({manual:true,currency:tracking?'USD':'KRW',tracking,trackingPrice:10000,price:tracking?100:8000,completionHistory:true,seed(doc,a){
    const b={id:'b',name:'테스트 계좌 B',ticker:a.ticker,shares:7,averagePrice:7000};
    if(have){doc.allocation.groups[0].items.push(b);a.buyPlan.buyPriority=['a','b'];}
    a.shares=have?4:0;
    a.averagePrice=have?8500:0;
    const trades=doc.allocation.trades={},stages=a.buyPlan.stages=[];
    for(let i=0;i<count;i++){
      const account=have&&i%2?b:a,qty=sale&&i===0?1:5+i%18,price=10000+i*100;
      const label='test-'+i;
      account.averagePrice=(account.shares*account.averagePrice+qty*price)/(account.shares+qty);
      account.shares+=qty;
      const date=new Date(Date.UTC(2026,tracking?11:1,(tracking?9:1)+i)).toISOString();
      const fill={id:label,price:tracking?100+i:price,plannedShares:qty,shares:qty,done:true,actual:qty*price/1e4,
        ...(tracking?{tradeTicker:'222222',tradeCurrency:'KRW',tradePrice:price-250,execPrice:price}:{})};
      stages.push(fill);
      trades['buy:a:'+label]={at:date,qty,price:tracking?price-250:price,currency:'KRW',items:[{id:account.id,shares:qty,avgFresh:!have&&i===0,...(tracking?{execPrice:price}:{})}]};
      const holdings=have?[a,b]:[a];
      const average=holdings.reduce((sum,x)=>sum+x.averagePrice*x.shares,0)/holdings.reduce((sum,x)=>sum+x.shares,0);
      expected.push(tracking?average/100:average);
      if(sale&&i===1){
        stages[1]={...fill,done:false,partial:true,plannedShares:qty+1};
        trades['sell:synthetic:0']={at:date.replace('T00:','T12:'),qty:1,price:12000,items:[{id:a.id,shares:-1}]};
        a.shares--;
      }
    }
    stages.push({id:'next',price:tracking?180:18000,amount:12,shares:2});
    edit(doc,a,trades);
  }});
  return {r,expected};
}
const checkMultiHistory=(r,expected)=>expected.forEach((value,i)=>{
  const usd=r.item.buyPlan.currency==='USD',n=(Math.floor(value*(usd?100:1)+1e-9)/(usd?100:1));
  assert.equal(estimatedValue(r,i),`${i+1}차 추정 평단 · ${usd?'$':'₩'}${n}`);
  assert.equal(!!historicalValue(r,i)?.converted,usd);
});
test('최초 0주 환산 계획에서 기준가와 다른 실체결가로 14개 평단을 복원한다',()=>{
  const {r,expected}=multiShareHistory({tracking:true,count:14});
  checkMultiHistory(r,expected);
  assert.equal(missingHistory(r),false);
});
test('여러 주 매수만 있는 옛 원장: 양수 기초 보유 두 계좌의 36개 점과 현재 평단이 일치한다',()=>{
  const {r,expected}=multiShareHistory({have:true,count:36});
  checkMultiHistory(r,expected);
  assert.equal(estimatedValue(r,35),`36차 추정 평단 · ₩${Math.floor(expected.at(-1))}`);
  assert.equal(missingHistory(r),false);
});
test('현재 부분 체결과 같은 계좌 매도가 섞이면 0주에서 안전한 앞 회차만 표시한다',()=>{
  const {r}=multiShareHistory({sale:true});
  assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩10000');
  assert.equal(estimatedValue(r,1),undefined);
  assert.equal(estimatedValue(r,2),undefined);
  assert.equal(missingHistory(r),true);
});
test('여러 주를 사도 다른 계좌의 매도와 서로 순서를 막지 않는다',()=>{
  const {r}=multiShareHistory({have:true,edit(_doc,a,trades){
    trades['sell:synthetic:0']={at:'2026-02-01T12:00:00Z',qty:1,price:12000,items:[{id:'b',shares:-1}]};
    // 둘째 체결 전에 다른 계좌에서만 1주를 팔았다. 그 계좌 원가로 재계산.
    const b=_doc.allocation.groups[0].items[1];
    b.shares--;
    b.averagePrice=(6*7000+6*10100)/12;
    assert.equal(a.shares,16);
  }});
  assert.match(estimatedValue(r,0),/^1차 추정 평단/);
  assert.match(estimatedValue(r,2),/^3차 추정 평단/);
});
test('여러 주 매수도 불일치·동시각·분할·평단 대조를 통과해야 표시한다',()=>{
  for(const fail of ['amount','average','same-at','split']){
    const {r}=multiShareHistory({edit(_doc,it,trades){
      if(fail==='amount')trades['buy:a:test-0'].qty=6;
      if(fail==='average')it.averagePrice*=1.001;
      if(fail==='partial')it.buyPlan.stages[0].done=false,it.buyPlan.stages[0].partial=true,it.buyPlan.stages[0].plannedShares=6;
      if(fail==='same-at')trades['buy:a:test-1'].at=trades['buy:a:test-0'].at;
    }});
    if(fail==='split'){r.ctx.state.splitLog=[{ticker:'111111',appliedAt:'2026-02-02T12:00:00Z',from:1,to:2}];r.render();}
    assert.ok(!historyGroups(r).some(p=>p.estimated),fail);
    assert.equal(missingHistory(r),true,fail);
  }
});

test('완료한 이평선 묶음의 마지막 완료점 하나와 칩 말풍선이 같은 회차를 가리킨다',()=>{
  const r=setup({budget:100,price:8500,end:null,names:['25일선','80일선'],
    ma:{'25일선':10000,'80일선':13000},completionHistory:true,seed(doc,it){
      it.shares=3;it.averagePrice=11000;
      it.buyPlan.buys={};doc.allocation.trades={};
      for(let i=0;i<3;i++){
        const key='25일선:'+i,price=10000+i*1000;
        it.buyPlan.buys[key]={price,actual:price/1e4,shares:1,plannedShares:1};
        doc.allocation.trades['buy:a:'+key]={at:`2026-02-0${i+1}T08:00:00Z`,qty:1,price,currency:'KRW',items:[{id:'a',shares:1}]};
      }
    }});
  assert.equal(historyGroups(r).length,1);
  assert.match(estimatedValue(r,2),/추정 평단 · ₩11000/);
  const before=JSON.stringify(r.doc);
  r.input('[data-curve-pick="0"]').onclick();
  assert.match(r.html(),/<b>₩12000<\/b><span>₩11000<\/span>/);
  assert.equal(JSON.stringify(r.doc),before);
});

test('완료 묶음은 마지막 완료를 읽고 미완료가 남으면 칩은 대표 회차의 예상 평단을 읽는다',()=>{
  let computed;
  const r=setup({budget:100,price:8500,end:null,names:['25일선','80일선'],
    ma:{'25일선':10000,'80일선':13000},completionHistory:true,inspectAverage:value=>computed=value,seed(_doc,it){
      const snapshot=(day,price)=>[`2026-02-0${day}T08:00:00.000Z`,[['a','111111','KRW',1,price]]];
      it.averagePrice=10000;
      it.buyPlan.buys={
        '25일선:0':{price:10000,actual:1,shares:1,plannedShares:1,completionSnapshot:snapshot(3,10300)},
        '25일선:1':{price:11000,actual:1.1,shares:1,plannedShares:1,completionSnapshot:snapshot(2,11100)},
        '25일선:2':{price:12000,actual:1.2,shares:1,plannedShares:1,completionSnapshot:snapshot(1,11900)}
      };
    }});
  assert.equal(historicalValue(r,0)?.text,'₩10300');
  assert.equal(historicalValue(r,1),undefined);
  r.input('[data-curve-pick="0"]').onclick();
  assert.match(r.html(),/<b>₩10000<\/b><span>₩10300<\/span>/);
  delete r.item.buyPlan.buys['25일선:2'];
  r.render();
  const chip=r.input('[data-curve-pick="0"]');
  assert.match(chip.getAttribute('aria-label'),/기준가와 보유 포함 평단 보기$/);
  assert.ok(r.inputs('[data-purchase-buy]').some(x=>x.dataset.key==='25일선:2'&&!x.checked));
  assert.ok(computed.at[2]>0);
  assert.equal(curveTipAverage(r),Math.floor(computed.at[2]),'미완료 칩에 완료 실측이 아닌 열린 회차의 예상 평단을 표시');
  assert.doesNotMatch(r.html(),/<b>₩10000<\/b><span>₩10300<\/span>/);
  r.change('[data-purchase-exec][data-key="25일선:0"]',12000);
  assert.match(r.html(),/보유 포함 평단 ₩11100/,'둘째 회차의 유효한 스냅샷 값 자체는 보존');
  assert.equal(historyGroups(r).length,0,'마지막 회차의 평단을 모르면 앞 회차 실측점으로 대신하지 않음');
  assert.doesNotMatch(r.html(),/<span>₩10300<\/span>/);
});

test('옛 완료 체결가를 정정했지만 원장에 적용되지 않았으면 이전 평단을 추정하지 않는다',()=>{
  const r=setup({manual:true,price:9000,completionHistory:true,seed(doc,it){
    Object.assign(it,{shares:4,averagePrice:10000});
    it.buyPlan.stages=[{id:'first',price:10000,shares:4,plannedShares:4,done:true,actual:4,tradeCurrency:'KRW'},
      {id:'next',price:12000,shares:1}];
    doc.allocation.trades={'buy:a:first':{at:'2026-02-01T08:00:00Z',qty:4,price:10000,currency:'KRW',value:4,items:[{id:'a',shares:4}]}};
  }});
  assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩10000');
  r.change('[data-purchase-exec][data-stage="0"]',11000);
  assert.equal(r.item.buyPlan.stages[0].execPrice,11000);
  assert.equal(r.doc.allocation.trades['buy:a:first'].items[0].execPrice,undefined,'옛 보유 원가 자동 정정 계약은 유지');
  assert.equal(estimatedValue(r,0),undefined);
  assert.equal(missingHistory(r),true);
});

test('여러 단위 체결의 원장 대조에서 BTC 1사토시 불일치를 오차로 받아들이지 않는다',()=>{
  for(const [planned,total,shares,visible] of [
    [1e-8,1e-8,1e-8,true],[2e-8,2e-8,2e-8,true],
    [2e-8,2e-8,1e-8,false],[3e-8,3e-8,2e-8,false],[2e-8,1e-8,1e-8,false]
  ]){
    const r=setup({manual:true,currency:'USD',bitcoin:true,price:35000,completionHistory:true,seed(doc,it){
      Object.assign(it,{shares,averagePrice:30000});
      it.buyPlan.stages=[{id:'first',price:30000,shares:planned,plannedShares:planned,done:true,
        actual:planned*30000/10,tradeCurrency:'USD'},{id:'next',price:45000,shares:1e-8}];
      doc.allocation.trades={'buy:a:first':{at:'2026-02-01T08:00:00Z',qty:total,price:30000,currency:'USD',
        items:[{id:'a',shares,execPrice:30000,avgFresh:true}]}};
    }});
    assert.equal(!!estimatedValue(r,0),visible,`${planned}/${total}/${shares}`);
  }
});

test('이평선 완료 체결가를 정정했다 원복하면 실측은 지우고 추정만 표시한다',()=>{
  const at='2026-12-09T08:00:00.000Z';
  const r=setup({budget:100,price:8500,end:null,names:['25일선','80일선'],
    ma:{'25일선':10000,'80일선':13000},completionHistory:true,seed(doc,it){
      Object.assign(it,{shares:2,averagePrice:10000});
      const key='25일선:0';
      it.buyPlan.buys={[key]:{price:10000,actual:2,shares:2,plannedShares:2,tradeCurrency:'KRW',
        completionSnapshot:[at,[['a','111111','KRW',2,10000]]]}};
      doc.allocation.trades={['buy:a:'+key]:{at:'2026-12-04T08:00:00Z',qty:2,price:10000,currency:'KRW',
        items:[{id:'a',shares:2,execPrice:10000,avgFresh:true}]}};
    }});
  assert.ok(historicalValue(r,0));
  const edit='[data-purchase-exec][data-key="25일선:0"]';
  r.change(edit,11000);r.change(edit,'');
  assertInvalidated(r.item.buyPlan.buys['25일선:0'].completionSnapshot);
  assert.ok(estimatedValue(r,0));
});

test('두 기기의 실제 수정·원복과 재완료 병합에서 채택된 새 원장에 맞는 스냅샷을 표시한다',()=>{
  const first='2026-12-04T15:00:00.000Z',at='2026-12-09T15:00:00.000Z',
    fresh='2026-12-11T15:00:00.000Z',edit='2026-12-12T15:00:00.000Z';
  const boot=allocation=>setup({manual:true,currency:'USD',tracking:true,trackingPrice:10000,fx:100,price:95,
    completionHistory:true,realStore:true,cachedPrices:true,seed(doc,it){
      if(allocation){doc.allocation=structuredClone(allocation);return;}
      it.shares=0;it.buyPlan.stages=[{id:'snapshot',price:100,amount:2},{id:'next',price:120,amount:1}];
    }});
  const save=r=>JSON.parse(r.storage.get(completionAssetKey));
  const start=boot();
  start.at(first);fillCompletion(start,0,1);
  start.at(at);fillCompletion(start,0,2);
  const base=save(start);
  assert.equal(snapshotStage(base,0).completionSnapshot[0],at);
  const left=boot(base.allocation),right=boot(base.allocation);
  left.at(edit);
  left.change('[data-purchase-exec][data-stage="0"]',11000);
  left.change('[data-purchase-exec][data-stage="0"]','');
  const older=save(left);assertInvalidated(snapshotStage(older,0).completionSnapshot);
  right.at(fresh);
  right.change('[data-purchase-done][data-stage="0"]',false);
  fillCompletion(right,0,2);
  const newer=save(right);
  const before=JSON.stringify([older,newer,base]);
  for(const [l,r] of [[older,newer],[newer,older]]){
    Object.assign(start.ctx,{l,r,base});
    const merged=structuredClone(vm.runInContext('externalData.assets(purchaseHistory.merge(l,r,base).doc)',start.ctx));
    assert.equal(merged.allocation.trades['buy:a:snapshot'].at,fresh);
    assert.deepEqual(snapshotStage(merged,0).completionSnapshot,snapshotStage(newer,0).completionSnapshot);
    assert.equal(historicalValue(boot(merged.allocation),0)?.converted,true);
  }
  assert.equal(JSON.stringify([older,newer,base]),before);
  // 취소가 아니라 누적 수량을 내려 부분으로 재개한 경우에는 실제 입력에서도
  // 최초 at이 남는다. 한 기기의 실측은 있지만 병합에서 기존 무효화를 넘길 증거는 아니다.
  for(const storedAt of [first,undefined,'malformed']){
    const olderBase=structuredClone(base),olderLocal=structuredClone(older);
    for(const doc of [olderBase,olderLocal]){
      const trade=doc.allocation.trades['buy:a:snapshot'];
      if(storedAt===undefined)delete trade.at;
      else trade.at=storedAt;
    }
    const resumed=boot(olderBase.allocation);
    resumed.at(fresh);fillCompletion(resumed,0,1);fillCompletion(resumed,0,2);
    const sameLedgerTime=save(resumed);
    if(storedAt===first)assert.equal(snapshotStage(sameLedgerTime,0).completionSnapshot[0],fresh);
    else assertInvalidated(snapshotStage(sameLedgerTime,0).completionSnapshot);
    assert.equal(sameLedgerTime.allocation.trades['buy:a:snapshot'].at,storedAt);
    Object.assign(start.ctx,{l:olderLocal,r:sameLedgerTime,base:olderBase});
    const uncertain=vm.runInContext('externalData.assets(purchaseHistory.merge(l,r,base).doc)',start.ctx);
    assertInvalidated(snapshotStage(uncertain,0).completionSnapshot);
  }

});

test('확인된 완료 시각만 묶음의 더 늦은 실측점과 칩을 고른다',()=>{
  const r=setup({currency:'USD',budget:100,price:85,end:null,names:['25일선','80일선'],
    ma:{'25일선':100,'80일선':160},completionHistory:true,seed(doc,it){
      it.averagePrice=110;
      doc.allocation.trades={'buy:a:25일선:0':{at:'2026-02-01T08:00:00.000Z',qty:1,price:100,items:[{id:'a',shares:1}]}};
      it.buyPlan.buys={
        '25일선:0':{price:100,actual:10,shares:1,plannedShares:1,
          completionSnapshot:['2026-02-01T08:00:00.000Z',[['a','AAA','USD',1,100]]]},
        '25일선:1':{price:120,actual:12,shares:1,plannedShares:1,
          completionSnapshot:['2026-02-02T08:00:00.000Z',[['a','AAA','USD',2,110]]]},
        '25일선:2':{price:115,actual:11.5,shares:1,plannedShares:1,
          completionSnapshot:['2026-01-31T08:00:00.000Z',[['a','AAA','USD',1,109]]]}
      };
    }});
  assert.deepEqual(historyGroups(r).map(p=>p.i),[2]);
  r.input('[data-curve-pick="0"]').onclick();
  assert.match(r.html(),/<b>\$120<\/b><span>\$110<\/span>/);
  r.item.buyPlan.buys['25일선:0'].completionSnapshot=['2026-02-02T08:00:00.000Z',[['a','AAA','USD',1,100]]];
  r.render();
  assert.equal(historyGroups(r).length,0,'마지막 시각이 같으면 순서 불명');
  delete r.item.buyPlan.buys['25일선:0'].completionSnapshot;
  r.render();
  assert.equal(historyGroups(r).length,0,'실제 완료 순서를 모르면 다른 회차를 대신 표시하지 않음');
});

test('실제 이평선 체결가 정정 뒤 다음 실측은 행에 보존하되 묶음 완료 순서는 단정하지 않는다',()=>{
  const at='2026-12-09T08:00:00.000Z',later='2026-12-10T08:00:00.000Z',
    first='25일선:0',second='25일선:1';
  const open=allocation=>setup({currency:'USD',budget:52,price:85,end:null,names:['25일선','80일선'],
    ma:{'25일선':100,'80일선':160},realStore:true,cachedPrices:true,completionHistory:true,seed(doc,it){
      if(allocation){doc.allocation=structuredClone(allocation);return;}
      Object.assign(it,{shares:1,averagePrice:100});
      it.buyPlan.buys={[first]:{price:100,actual:10,shares:1,plannedShares:1,tradeCurrency:'USD',
        completionSnapshot:[at,[['a','AAA','USD',1,100]]]}};
      doc.allocation.trades={['buy:a:'+first]:{at,qty:1,price:100,currency:'USD',items:[{id:'a',shares:1,execPrice:100,avgFresh:true}]}};
    }});
  const r=open();
  r.at('2026-12-09T09:00:00Z');
  r.change(`[data-purchase-exec][data-key="${first}"]`,102);
  r.change(`[data-purchase-exec][data-key="${first}"]`,'');
  r.at(later);
  r.change(`[data-purchase-buy][data-key="${second}"]`,true);
  const record=JSON.parse(r.storage.get(completionAssetKey)),buys=record.allocation.groups[0].items[0].buyPlan.buys;
  assertInvalidated(buys[first].completionSnapshot);
  assert.equal(buys[second].completionSnapshot[0],later);
  assert.equal(buys[second].completionSnapshot[1][0][3],2);
  assert.equal(buys[second].completionSnapshot[1][0][4],110);
  const fresh=open(record.allocation),before=fresh.storage.get(completionAssetKey);
  assert.match(fresh.html(),/보유 포함 평단 \$110/);
  assert.equal(historyGroups(fresh).length,0);
  fresh.input('[data-curve-pick="0"]').onclick();
  assert.doesNotMatch(fresh.html(),/<b>\$120<\/b><span>\$110<\/span>/);
  assert.equal(fresh.storage.get(completionAssetKey),before);
});

test('원장 소실·재유입·충돌·혼합에서는 실측을 삭제하고 중간점으로 대체하지 않는다',()=>{
  const old='2026-12-09T15:00:00.000Z',mid='2026-12-10T15:00:00.000Z',late='2026-12-11T15:00:00.000Z',
    first='25일선:0',second='25일선:1',key='buy:a:'+first;
  const photo=[late,[['a','AAA','USD',2,99]]];
  const boot=allocation=>setup({currency:'USD',budget:100,price:85,end:null,names:['25일선','80일선'],
    ma:{'25일선':100,'80일선':160},completionHistory:true,realStore:true,cachedPrices:true,seed(doc,it){
      if(allocation){doc.allocation=structuredClone(allocation);return;}
      Object.assign(it,{shares:2,averagePrice:99});
      it.buyPlan.buys={
        [first]:{price:100,actual:10,shares:1,plannedShares:1,tradeCurrency:'USD'},
        [second]:{price:120,actual:12,shares:1,plannedShares:1,tradeCurrency:'USD',
          completionSnapshot:[mid,[['other-account','AAA','USD',2,110]]]}
      };
      doc.allocation.trades={
        [key]:{at:old,qty:1,price:100,value:10,items:[{id:'a',shares:1,execPrice:100}]},
        ['buy:a:'+second]:{at:mid,qty:1,price:120,value:12,items:[{id:'a',shares:1}]}
      };
    }});
  const start=boot(),base=JSON.parse(start.storage.get(completionAssetKey));
  const fill=d=>d.allocation.groups[0].items[0].buyPlan.buys[first];
  const check=doc=>{
    const open=boot(doc.allocation),before=open.storage.get(completionAssetKey);
    assert.match(open.html(),/보유 포함 평단 \$110/,'중간 회차의 유효한 행 실측은 보존');
    assert.equal(historyGroups(open).length,0,'중간 완료를 최신으로 표시하지 않음');
    open.input('[data-curve-pick="0"]').onclick();
    assert.doesNotMatch(open.html(),/<b>\$120<\/b><span>\$110<\/span>/);
    assert.equal(open.storage.get(completionAssetKey),before,'재로딩 렌더는 저장하지 않음');
  };
  const merge=(l,r,base)=>{
    Object.assign(start.ctx,{l,r,base});
    return vm.runInContext('externalData.assets(purchaseHistory.merge(l,r,base).doc)',start.ctx);
  };
  for(const mode of ['absent','absent-no-photo','older','mixed']){
    const left=structuredClone(base),right=structuredClone(base);
    left.allocation.savedAt='2026-12-12T15:00:00.000Z';
    right.allocation.savedAt=late;
    if(mode==='absent'||mode==='absent-no-photo')delete left.allocation.trades[key];
    if(mode==='older')left.allocation.trades[key].at='2026-12-09T16:00:00.000Z';
    if(mode==='mixed')left.allocation.trades[key].items[0].execPrice=101;
    if(mode!=='absent-no-photo')fill(right).completionSnapshot=photo;
    if(mode==='older'||mode==='mixed')right.allocation.trades[key].at=late;
    for(const [l,r] of [[left,right],[right,left]]){
      const merged=merge(l,r,base);
      assertInvalidated(fill(merged).completionSnapshot);
      check(merged);
      if(mode==='older'||mode==='mixed')continue;
      assert.equal(merged.allocation.trades?.[key],undefined);
      const oldClient=structuredClone(base);
      oldClient.allocation.savedAt='2026-12-13T15:00:00.000Z';
      fill(oldClient).completionSnapshot=[old,[['a','AAA','USD',1,100]]];
      for(const [x,y] of [[merged,oldClient],[oldClient,merged]]){
        const replay=merge(x,y,merged);
        assert.equal(replay.allocation.trades[key].at,old);
        assertInvalidated(fill(replay).completionSnapshot);
        check(replay);
        const noBase=merge(x,y,undefined);
        assertInvalidated(fill(noBase).completionSnapshot);
        const point=boot(noBase.allocation).ctx.historyPast[0];
        assert.ok(!point||point.estimated===true,'공통 기준 없이 다시 읽은 평단은 없거나 원장 추정이어야 한다');
      }
    }
  }
});

test('실제 잔량 입력은 첫 원장 시각을 유지하지만 취소 뒤 다시 채우면 새 원장 시각을 쓴다',()=>{
  const start='2026-12-11T14:00:00.000Z',later='2026-12-11T16:00:00.000Z',key='buy:a:part';
  const r=setup({manual:true,price:9000,realStore:true,cachedPrices:true,completionHistory:true,seed(_doc,it){
    it.shares=0;
    it.buyPlan.stages=[{id:'part',price:10000,shares:2},{id:'next',price:12000,shares:1}];
  }});
  const saved=()=>JSON.parse(r.storage.get(completionAssetKey));
  r.at(start);fillCompletion(r,0,1);
  assert.equal(saved().allocation.trades[key].at,start);
  assert.equal(snapshotStage(saved(),0).partial,true);
  const initial=structuredClone(saved());
  r.at(later);fillCompletion(r,0,2);
  assert.equal(saved().allocation.trades[key].at,start);
  assert.equal(snapshotStage(saved(),0).completionSnapshot[0],later);
  r.change('[data-purchase-done][data-stage="0"]',false);
  assert.equal(saved().allocation.trades?.[key],undefined);
  fillCompletion(r,0,2);
  assert.equal(saved().allocation.trades[key].at,later);
  assert.equal(snapshotStage(saved(),0).completionSnapshot[0],later);
  assert.equal(initial.allocation.trades[key].at,start);
});

test('옛 백업을 복원한 실제 잔량 입력이 기존분 가격을 바꾸면 다른 완료의 실측을 삭제한다',async()=>{
  const at='2026-12-11T14:00:00.000Z',middle='2026-12-11T15:00:00.000Z',
    later='2026-12-11T16:00:00.000Z',key='buy:a:part',target='buy:a:target';
  const boot=()=>setup({manual:true,price:9500,realStore:true,cachedPrices:true,completionHistory:true,seed(_doc,it){
    it.shares=0;it.buyPlan.stages=[{id:'part',price:11000,shares:2},{id:'target',price:12000,shares:1}];
  }});
  for(const execPrice of [10000,11000]){
    const r=boot(),saved=()=>JSON.parse(r.storage.get(completionAssetKey));
    r.at(at);fillCompletion(r,0,1);
    const input=saved();
    input.allocation.trades[key].items[0].execPrice=execPrice;
    input.allocation.groups[0].items[0].averagePrice=execPrice;
    const before=JSON.stringify(input);
    assert.equal(await r.store.restore(input),true);
    assert.equal(JSON.stringify(input),before,'옛 백업 원본 그대로');
    r.render();
    const base=saved();
    r.at(later);fillCompletion(r,0,2);
    const left=saved(),right=structuredClone(base);
    assert.equal(left.allocation.trades[key].at,at);
    assert.equal(left.allocation.trades[key].items[0].execPrice,11000);
    assert.equal(snapshotStage(left,0).price,snapshotStage(base,0).price);
    assert.equal(snapshotStage(left,0).execPrice,snapshotStage(base,0).execPrice);
    right.allocation.savedAt=middle;
    // 양쪽 현재 보유를 맞춰 다른 회차 원가 정정만 격리한다.
    const holdings=left.allocation.groups[0].items[0];
    for(const d of [base,right])Object.assign(d.allocation.groups[0].items[0],
      {shares:holdings.shares,averagePrice:holdings.averagePrice});
    const photo=[middle,[['a','111111','KRW',holdings.shares,holdings.averagePrice]]];
    Object.assign(snapshotStage(right,1),{done:true,shares:1,plannedShares:1,actual:1.2,completionSnapshot:photo});
    right.allocation.trades[target]={at:middle,qty:1,price:12000,value:1.2,items:[{id:'a',shares:1,execPrice:12000}]};
    for(const [l,remote] of [[left,right],[right,left]]){
      Object.assign(r.ctx,{l,remote,base});
      const out=vm.runInContext('externalData.assets(purchaseHistory.merge(l,remote,base).doc)',r.ctx);
      assert.equal(out.allocation.trades[key].items[0].execPrice,11000);
      assert.deepEqual(structuredClone(snapshotStage(out,1).completionSnapshot),execPrice===10000?undefined:photo);
    }
  }
});

test('두 번 분할하고 동기화해도 원장과 함께 보정한 실측은 새 체결인 것처럼 삭제하지 않는다',()=>{
  const r=completionSetup(),at='2026-12-07T13:00:00.000Z';
  r.at(at);fillCompletion(r,0,2);
  const base=JSON.parse(r.storage.get(completionAssetKey)),other=structuredClone(base);
  other.allocation.memo='독립 메모';
  let changed=structuredClone(base);
  for(const [to,exDate] of [[2,'2026-12-11'],[3,'2026-12-12']]){
    const spec={ticker:'AAA',from:1,to,exDate};
    changed=structuredClone(r.split.applySplit(r.ctx.state,changed,r.split.splitPreview(r.ctx.state,changed,spec),{}).assetsDoc);
  }
  changed.allocation.savedAt='2026-12-12T15:00:00.000Z';
  const goal=snapshotStage(changed,0).completionSnapshot;
  assert.deepEqual(goal,[at,[['a','AAA','USD',18,16.6667]],['AAA:2026-12-11:1:2','AAA:2026-12-12:1:3']]);
  for(const [left,right] of [[other,changed],[changed,other]]){
    Object.assign(r.ctx,{left,right,base});
    const doc=vm.runInContext('externalData.assets(purchaseHistory.merge(left,right,base).doc)',r.ctx);
    assert.deepEqual(structuredClone(snapshotStage(doc,0).completionSnapshot),goal);
    assert.equal(doc.allocation.memo,'독립 메모');
    assert.equal(doc.allocation.trades['buy:a:first'].qty,12);
  }
});

test('분할 병합은 쓰기 경로와 동일한 순서의 곱셈으로 경계 가격을 대조한다',()=>{
  const r=completionSetup(),at='2026-12-07T13:00:00.000Z';
  r.at(at);fillCompletion(r,0,2);
  const base=JSON.parse(r.storage.get(completionAssetKey));
  snapshotStage(base,0).completionSnapshot[1][0][4]=10.0025;
  const spec={ticker:'AAA',from:1,to:10,exDate:'2026-12-11'};
  const split=structuredClone(r.split.applySplit(r.ctx.state,base,r.split.splitPreview(r.ctx.state,base,spec),{}).assetsDoc);
  split.allocation.savedAt='2026-12-12T15:00:00.000Z';
  assert.equal(snapshotStage(split,0).completionSnapshot[1][0][4],1.0003);
  Object.assign(r.ctx,{split,base});
  const doc=vm.runInContext('externalData.assets(purchaseHistory.merge(split,base,base).doc)',r.ctx);
  assert.deepEqual(structuredClone(snapshotStage(doc,0).completionSnapshot),snapshotStage(split,0).completionSnapshot);
});

test('양쪽에서 분할을 다른 횟수만큼 적용하면 실제 연결되는 중간 분할만 통과시킨다',()=>{
  const r=completionSetup(),at='2026-12-07T13:00:00.000Z',key='buy:a:first';
  r.at(at);fillCompletion(r,0,2);
  const base=JSON.parse(r.storage.get(completionAssetKey));
  const apply=(d,to,exDate)=>{
    const spec={ticker:'AAA',from:1,to,exDate};
    return structuredClone(r.split.applySplit(r.ctx.state,d,r.split.splitPreview(r.ctx.state,d,spec),{}).assetsDoc);
  };
  const middle=apply(base,2,'2026-12-11'),last=apply(middle,3,'2026-12-12');
  last.allocation.savedAt='2026-12-13T15:00:00.000Z';
  middle.allocation.savedAt='2026-12-12T15:00:00.000Z';
  const goal=snapshotStage(last,0).completionSnapshot;
  assert.deepEqual(goal,[at,[['a','AAA','USD',18,16.6667]],['AAA:2026-12-11:1:2','AAA:2026-12-12:1:3']]);
  for(const [kind,ok,edit] of [
    ['0→2',true,()=>structuredClone(base)],
    ['1→2',true,()=>structuredClone(middle)],
    ['2→2',true,()=>structuredClone(last)],
    ['가격 위조',false,()=>{const d=structuredClone(middle);snapshotStage(d,0).completionSnapshot[1][0][4]=51;return d;}],
    ['순서 불일치',false,()=>apply(base,3,'2026-12-12')],
    ['중간 원장의 최초 시각 불일치',false,()=>{const d=structuredClone(middle);d.allocation.trades[key].at='2026-12-07T12:00:00.000Z';return d;}],
    ['취소 후 남은 기록',false,()=>{const d=structuredClone(middle);delete snapshotStage(d,0).completionSnapshot;return d;}]
  ]){
    const peer=edit();
    for(const [left,right] of [[last,peer],[peer,last]]){
      const original=JSON.stringify([left,right,base]);
      Object.assign(r.ctx,{left,right,base});
      const doc=vm.runInContext('externalData.assets(purchaseHistory.merge(left,right,base).doc)',r.ctx);
      assert.equal(doc.allocation.trades[key].qty,12,kind);
      assert.equal(snapshotStage(doc,0).shares,12,kind);
      assert.deepEqual(structuredClone(snapshotStage(doc,0).completionSnapshot),ok?goal:undefined,kind);
      assert.equal(JSON.stringify([left,right,base]),original);
    }
  }
});

test('옛 오프셋 원장은 백업 복원과 재로딩에서 표시를 보존하고 새 체결은 UTC를 기록한다',async()=>{
  const r=completionSetup(),at='2026-12-09T15:00:00.000Z',offset='2026-12-10T00:00:00+09:00';
  r.at(at);fillCompletion(r,0,2);
  const existing=JSON.parse(r.storage.get(completionAssetKey)),key='buy:a:first';
  assert.equal(existing.allocation.trades[key].at,at,'일반 입력은 ISO UTC');
  existing.allocation.trades[key].at=offset;
  const copy=JSON.stringify(existing);
  assert.equal(await r.store.restore(existing),true);
  assert.equal(JSON.stringify(existing),copy,'백업 원본을 다시 쓰지 않음');
  const restored=JSON.parse(r.storage.get(completionAssetKey));
  assert.equal(restored.allocation.trades[key].at,offset);
  assert.deepEqual(snapshotStage(restored,0).completionSnapshot,snapshotStage(existing,0).completionSnapshot);
  const opened=completionSetup({seed(doc){doc.allocation=structuredClone(restored.allocation);}});
  assert.equal(historicalValue(opened,0)?.estimated,undefined);
  assert.ok(historicalValue(opened,0));
  assert.equal(JSON.parse(opened.storage.get(completionAssetKey)).allocation.trades[key].at,offset);
});

test('환산 매수 분할은 실제 종목의 원장과 회차 수량을 바꾸되 계획 기준가는 유지한다',()=>{
  const r=completionSetup({currency:'USD',manual:true,tracking:true,price:120,trackingPrice:15000,realStore:true,cachedPrices:true,completionHistory:true,seed(doc,it){
    Object.assign(it,{shares:3,averagePrice:12000});
    it.buyPlan.stages=[
      {id:'first',price:100,shares:2,plannedShares:2,done:true,actual:2.4,tradeTicker:'222222',tradePrice:12000,
        tradeCurrency:'KRW',tradeTargetId:'a',completionSnapshot:['2026-12-07T13:00:00.000Z',[['a','222222','KRW',3,12000]]]},
      {id:'next',price:140,shares:1}];
    doc.allocation.trades={'buy:a:first':{at:'2026-12-07T13:00:00.000Z',price:12000,qty:2,value:2.4,
      items:[{id:'a',shares:2,execPrice:12000}]}};
  }});
  const base=JSON.parse(r.storage.get(completionAssetKey)),spec={ticker:'222222',from:1,to:2,exDate:'2026-12-08'};
  const converted=structuredClone(r.split.applySplit(r.ctx.state,base,r.split.splitPreview(r.ctx.state,base,spec),{}).assetsDoc);
  converted.allocation.savedAt='2026-12-09T15:00:00.000Z';
  assert.equal(snapshotStage(converted,0).price,100);
  assert.equal(snapshotStage(converted,0).shares,4);
  assert.equal(converted.allocation.trades['buy:a:first'].items[0].execPrice,6000);
  for(const [l,rhs] of [[base,converted],[converted,base]]){
    Object.assign(r.ctx,{l,rhs,base});
    const doc=vm.runInContext('externalData.assets(purchaseHistory.merge(l,rhs,base).doc)',r.ctx);
    assert.deepEqual(structuredClone(snapshotStage(doc,0).completionSnapshot),snapshotStage(converted,0).completionSnapshot);
  }
});

function directLegacyHistory({currency='KRW',holdings=0,bars=false,wrongCurrency=false,exec=false,averageError=0,amountOnly=false,conflictingPrice=false,otherCode=false}={}){
  const usd=currency==='USD',p1=usd?100:10000,p2=usd?120:12000,actualPrice=exec?p1*1.05:p1;
  const first=wrongCurrency?100000:actualPrice, avg=(holdings*p1+3*(conflictingPrice?p1:actualPrice)+5*p2)/(holdings+8);
  const r=setup({manual:true,currency,price:p1*.9,completionHistory:true,seed(doc,it){
    if(amountOnly){delete it.shares;it.amount=10;}else it.shares=holdings+8;
    it.averagePrice=avg*(1+averageError);
    it.buyPlan.stages=[
      {id:'first',price:p1,shares:3,plannedShares:3,done:true,actual:3*first*(usd&&!wrongCurrency?1000:1)/1e4,...(exec?{execPrice:first}:{})},
      {id:'second',price:p2,shares:5,plannedShares:5,done:true,actual:5*p2*(usd?1000:1)/1e4},
      {id:'next',price:p2*2,amount:10,shares:2}];
    doc.allocation.trades={
      'buy:a:first':{at:'2026-02-03T00:30:00+09:00',qty:3,price:wrongCurrency?first:p1,
        ...(otherCode?{ticker:'BBB'}:{}),
        items:[{id:'a',shares:3,...(conflictingPrice?{execPrice:p1}:{})}]},
      'buy:a:second':{at:'2026-02-03T20:00:00Z',qty:5,price:p2,items:[{id:'a',shares:5}]}
    };
  }});
  if(bars){
    r.chartSource({purchaseCharts:{AAA:{daily:[
      '2026-02-02,100,105,100,102,1000','2026-02-03,120,121,120,120,1000'
    ]}}});
    r.render();
  }
  return r;
}

test('옛 국내 직접 기록은 통화 없이 0주와 양수 보유부터 여러 주 평단을 그린다',()=>{
  for(const holdings of [0,20]){
    const r=directLegacyHistory({holdings}),before=JSON.stringify(r.doc);
    assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩10000');
    assert.equal(estimatedValue(r,1),`2차 추정 평단 · ₩${Math.floor((holdings*10000+90000)/(holdings+8))}`);
    assert.equal(JSON.stringify(r.doc),before);
  }
});

test('옛 해외 직접 기록은 뉴욕 거래일 일봉의 경계를 사용하고 범위 밖 원화 가격은 제외한다',()=>{
  for(const wrongCurrency of [false,true]){
    const r=directLegacyHistory({currency:'USD',holdings:100,bars:true,wrongCurrency}),before=JSON.stringify(r.doc);
    assert.equal(estimatedValue(r,0),wrongCurrency?undefined:'1차 추정 평단 · $100');
    assert.equal(r.ctx.historyReason==='통화 근거 없음',wrongCurrency);
    assert.equal(JSON.stringify(r.doc),before);
  }
  const r=directLegacyHistory({currency:'USD',holdings:100});
  assert.equal(estimatedValue(r,0),undefined);
  assert.match(r.ctx.historyReason,/통화 근거 없음/);
});

test('일봉에 들어맞아도 옛 원화 결제액이 반증하면 해외 평단을 표시하지 않는다',()=>{
  const validate=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../js/data-validation.js'),'utf8')+';externalData.assets');
  for(const holdings of [0,20])for(const bars of [false,true])for(const mode of ['both','round','ledger','round-disagrees','ledger-disagrees','neither','explicit-usd','explicit-krw']){
    const r=directLegacyHistory({currency:'USD',holdings,bars});
    for(const i of [0,1]){
      const row=r.item.buyPlan.stages[i],rec=r.doc.allocation.trades[i?'buy:a:second':'buy:a:first'];
      const krw=row.price*row.shares/1e4;
      if(['both','round','round-disagrees','explicit-usd','explicit-krw'].includes(mode))row.actual=krw;
      if(['ledger','ledger-disagrees'].includes(mode)){
        if(mode==='ledger')delete row.actual;
        rec.value=krw;
      }
      if(mode==='both')rec.value=krw;
      if(mode==='round-disagrees')rec.value=krw*1200;
      if(mode==='neither')rec.value=krw*1200; // 회차는 1,000배, 원장은 1,200배: 어느 쪽도 1:1 원화 근거가 아님
      if(mode.startsWith('explicit-'))rec.currency=mode.slice(-3).toUpperCase();
    }
    const before=JSON.stringify(r.doc);
    assert.doesNotThrow(()=>validate(r.doc));
    r.render();
    const accepted=mode==='explicit-usd'||mode==='neither'&&(bars||holdings===0);
    const label=[holdings,bars,mode].join('/');
    assert.equal(estimatedValue(r,0),accepted?'1차 추정 평단 · $100':undefined,label);
    assert.equal(estimatedValue(r,1),accepted?`2차 추정 평단 · $${Math.trunc((holdings*100+900)/(holdings+8)*100)/100}`:undefined,label);
    if(!accepted)assert.match(r.ctx.historyReason,mode==='explicit-krw'?/체결 통화 또는 종목 불일치/:/통화 근거 없음/,label);
    assert.equal(JSON.stringify(r.doc),before,label);
  }
});

test('다계좌 원화 결제액 반증은 계좌별 실제 수량과 체결가의 합계로 확인한다',()=>{
  const validate=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../js/data-validation.js'),'utf8')+';externalData.assets');
  for(const [bars,holdings,mode] of [[true,0,'both'],[true,10,'both'],[false,0,'both'],[true,10,'actual'],[true,10,'value'],[true,10,'neither'],[true,10,'explicit']]){
    const r=setup({manual:true,currency:'USD',price:95,completionHistory:true,seed(d,it){
      it.shares=holdings+4;it.averagePrice=(holdings*101+3*100+125)/(holdings+4);
      it.buyPlan.buyPriority=['a','b'];
      d.allocation.groups[0].items.push({id:'b',ticker:'AAA',shares:holdings+2,averagePrice:(holdings*102+2*120)/(holdings+2)});
      const krw=.054,valid=54;
      it.buyPlan.stages=[
        {id:'one',price:108,shares:5,plannedShares:5,done:true,tradeTargetId:'a',actual:['both','actual','explicit'].includes(mode)?krw:valid},
        {id:'two',price:125,shares:1,plannedShares:1,done:true,actual:12.5,tradeTargetId:'a',tradeCurrency:'USD'},
        {id:'three',price:140,shares:1}
      ];
      d.allocation.trades={
        'buy:a:one':{at:'2026-02-02T16:00:00Z',qty:5,price:108,value:['both','value','explicit'].includes(mode)?krw:valid,
          ...(mode==='explicit'?{currency:'USD'}:{}),items:[{id:'a',shares:3,execPrice:100},{id:'b',shares:2,execPrice:120}]},
        'buy:a:two':{at:'2026-02-03T16:00:00Z',qty:1,price:125,value:12.5,currency:'USD',items:[{id:'a',shares:1,execPrice:125}]}
      };
    }});
    if(bars){
      r.chartSource({purchaseCharts:{AAA:{daily:['2026-02-02,100,125,98,102,1000','2026-02-03,125,130,121,128,1000']}}});
      r.render();
    }
    assert.doesNotThrow(()=>validate(r.doc));
    const allowed=mode==='neither'||mode==='explicit', label=[bars,holdings,mode].join('/');
    assert.equal(!!estimatedValue(r,0),allowed,label);
    assert.equal(!!estimatedValue(r,1),allowed,label);
    if(!allowed)assert.match(r.ctx.historyReason,/통화 근거 없음/,label);
  }
});

test('단일 계좌의 원화 반증은 일치하는 주문 수량과 실제 반영 수량을 모두 대조한다',()=>{
  const validate=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../js/data-validation.js'),'utf8')+';externalData.assets');
  for(const mode of ['actual-total','ledger-total','actual-reflected','valid-usd','declared-usd']){
    const r=setup({manual:true,currency:'USD',price:95,completionHistory:true,seed(d,it){
      it.shares=12;it.averagePrice=(10*105+100+120)/12;
      it.buyPlan.stages=[
        {id:'one',price:100,shares:1,plannedShares:1,done:true,actual:10,tradeTargetId:'a',tradeCurrency:'USD'},
        {id:'two',price:120,shares:2,plannedShares:2,done:true,actual:mode==='actual-total'?.024:mode==='actual-reflected'?.012:24,tradeTargetId:'a'},
        {id:'three',price:140,shares:1}
      ];
      d.allocation.trades={
        'buy:a:one':{at:'2026-02-02T16:00:00Z',qty:1,price:100,value:10,currency:'USD',items:[{id:'a',shares:1,execPrice:100}]},
        'buy:a:two':{at:'2026-02-03T16:00:00Z',qty:2,price:120,value:mode==='ledger-total'?.024:24,...(mode==='declared-usd'?{currency:'USD'}:{}),items:[{id:'a',shares:1,execPrice:120}]}
      };
    }});
    r.chartSource({purchaseCharts:{AAA:{daily:['2026-02-02,100,125,98,102,1000','2026-02-03,125,130,119,128,1000']}}});
    r.render();
    assert.doesNotThrow(()=>validate(r.doc));
    const allowed=mode==='valid-usd'||mode==='declared-usd';
    assert.equal(!!estimatedValue(r,0),allowed,mode);
    assert.equal(estimatedValue(r,1),undefined,'원장 반영 수량과 주문 수량이 다른 회차의 순서는 여전히 불명');
    if(!allowed)assert.match(r.ctx.historyReason,/통화 근거 없음/,mode);
  }
});

test('옛 해외 직접 기록은 일봉이 없어도 독립적인 0주 시작 평단 대조를 통과하면 표시한다',()=>{
  const r=directLegacyHistory({currency:'USD'});
  assert.equal(estimatedValue(r,0),'1차 추정 평단 · $100');
  assert.equal(estimatedValue(r,1),'2차 추정 평단 · $112.5');
  const mismatch=directLegacyHistory({currency:'USD',averageError:.001});
  assert.equal(estimatedValue(mismatch,0),undefined);
  assert.match(mismatch.ctx.historyReason,/원장 평단과 계좌 평단 0\.1% 차이 · 체결가 입력 필요/);
  const wrongTicker=directLegacyHistory({currency:'USD',bars:true,otherCode:true});
  assert.equal(estimatedValue(wrongTicker,0),undefined);
});

test('단일 계좌의 옛 원장에 실체결가가 없으면 회차 가격을 쓰고 두 실제 가격이 다르면 제외한다',()=>{
  const r=directLegacyHistory({exec:true});
  assert.equal(estimatedValue(r,0),'1차 추정 평단 · ₩10500');
  assert.equal(estimatedValue(r,1),'2차 추정 평단 · ₩11437');
  const conflict=directLegacyHistory({exec:true,conflictingPrice:true});
  assert.equal(estimatedValue(conflict,0),undefined);
  assert.match(conflict.ctx.historyReason,/원장과 회차 체결가 불일치/);
});

test('지난 평단을 못 그리면 0.05% 초과 평단 차이와 수량 없는 금액 관리 이유를 구분한다',()=>{
  const mismatch=directLegacyHistory({averageError:.001});
  assert.equal(estimatedValue(mismatch,0),undefined);
  assert.match(mismatch.ctx.historyReason,/원장 평단과 계좌 평단 0\.1% 차이 · 체결가 입력 필요/);
  const near=directLegacyHistory({averageError:.000501});
  assert.equal(estimatedValue(near,0),undefined);
  assert.match(near.ctx.historyReason,/원장 평단과 계좌 평단 0\.05% 초과/);
  const amount=directLegacyHistory({amountOnly:true});
  assert.equal(estimatedValue(amount,0),undefined);
  assert.match(amount.ctx.historyReason,/수량 없는 금액 관리 계좌/);
});

test('지난 평단선이 밀집한 카드에서 현재가 말풍선을 칩보다 위의 빈 아래 자리에 배치한다',()=>{
  const names=Array.from({length:10},(_,i)=>`${10+i*5}일선`),ma=Object.fromEntries(names.map((n,i)=>[n,9950+i*30]));
  const r=setup({budget:30000,end:null,price:9500,names,ma,completionHistory:true,seed(doc,it){
    const alt={id:'b',ticker:'111111',shares:500,averagePrice:10010};
    doc.allocation.groups[0].items.push(alt);it.buyPlan.buyPriority=['a','b'];
    it.shares=400;it.averagePrice=10030;
    it.buyPlan.buys={};doc.allocation.trades={};
    for(let i=0;i<30;i++){
      const a=i%2?alt:it, shares=5+i%18, price=10000+i%10;
      const line=names[Math.floor(i/3)],key=`${line}:${i%3}`;
      a.averagePrice=(a.shares*a.averagePrice+shares*price)/(a.shares+shares);a.shares+=shares;
      it.buyPlan.buys[key]={price:ma[line]+i%3,actual:shares*price/1e4,shares,plannedShares:shares};
      doc.allocation.trades[`buy:a:${key}`]={at:new Date(Date.UTC(2026,5,1+i)).toISOString(),qty:shares,price,items:[{id:a.id,shares}]};
    }
  }});
  const html=r.html();
  assert.equal(historyGroups(r).filter(p=>p.estimated).length,10);
  assert.match(html,/<div class="bp-tip [lcr] below"/);
  const h=Number(html.match(/class="bp-svg" viewBox="0 0 325 (\d+)"/)?.[1]);
  assert.ok(h>130,'말풍선과 칩 줄 사이에 공간을 확보');
  const before=JSON.stringify(r.doc);
  r.input('[data-curve-pick="9"]').onclick(); // 가격이 가장 높은 마지막 완료 묶음
  const selected=r.html(),tip=selected.match(/class="bp-tip [lcr] below" style="[^"]*top:([\d.]+)%/);
  assert.ok(tip,'55일선 말풍선을 점 위가 아니라 아래의 빈 자리로 이동');
  const height=Number(selected.match(/class="bp-svg" viewBox="0 0 325 (\d+)"/)?.[1]);
  const maxDot=Math.max(...[...selected.matchAll(/cy="([\d.]+)" r="3\.6" class="bp-avg-dot/g)].map(match=>Number(match[1])+3.6));
  assert.ok(Number(tip[1])*height/100+17>maxDot,'말풍선 본체가 평단점 아래에 놓임');
  assert.match(selected,/<span>₩10014<\/span>/);
  assert.equal(JSON.stringify(r.doc),before);
});

test('기준가 묶음 하나로 곡선과 봉이 없으면 평단 안내를 회차표에 만들지 않는다',()=>{
  const r=setup({manual:true,currency:'USD',price:95,completionHistory:true,seed(doc,it){
    it.shares=3;it.averagePrice=100;
    it.buyPlan.stages=[{id:'first',price:100,shares:3,plannedShares:3,done:true,actual:.03}];
    doc.allocation.trades={'buy:a:first':{at:'2026-02-02T16:00:00Z',qty:3,price:100,value:.03,items:[{id:'a',shares:3}]}};
  }});
  const check=()=>{
    const html=r.html();
    assert.doesNotMatch(html,/class="card bp-chart"|data-purchase-price-chart|예상 평단 ·/);
    assert.doesNotMatch(html,averageNotice);
    assert.equal(r.ctx.historyReason,"통화 근거 없음");
  };
  check();
  r.item.buyPlan.stages.push({id:'next',shares:2,amount:5}); // 두 회차여도 유효한 기준가는 하나
  r.render();check();
  r.item.buyPlan.stages[1].price=110;r.render();
  assert.match(r.html(),/class="card bp-chart"/);
  assert.doesNotMatch(r.html(),averageNotice);
  assert.doesNotMatch(r.html(),/id="purchaseTable"[\s\S]*지난 평단 · 통화 근거 없음/);
});

test('완료 계획이 봉 차트로 전환돼도 회차표에 제외 안내를 만들지 않는다',()=>{
  const r=directLegacyHistory({currency:'USD',holdings:100,bars:true,wrongCurrency:true});
  r.item.buyPlan.stages.pop();r.render();
  assert.match(r.html(),/data-purchase-price-chart/,'봉 차트는 그대로 유지');
  assert.doesNotMatch(r.html(),averageNotice);
  assert.equal(r.ctx.historyReason,"통화 근거 없음");
});

test('해외 통화 대조는 현재 보유로 이어지는 마지막 0주 이후에만 쓴다',()=>{
  for(const missing of ['first','second']){
    const r=setup({manual:true,currency:'USD',price:95,completionHistory:true,seed(doc,it){
      it.shares=2;it.averagePrice=120;
      it.buyPlan.stages=[
        {id:'first',price:100,shares:2,plannedShares:2,done:true,actual:20},
        {id:'second',price:120,shares:2,plannedShares:2,done:true,actual:24},
        {id:'next',price:130,shares:1}
      ];
      doc.allocation.trades={
        'buy:a:first':{at:'2026-02-02T16:00:00Z',qty:2,price:100,...(missing==='first'?{}:{currency:'USD'}),items:[{id:'a',shares:2,avgFresh:true}]},
        'sell:other:0':{at:'2026-02-03T16:00:00Z',qty:2,price:110,items:[{id:'a',shares:-2}]},
        'buy:a:second':{at:'2026-02-04T16:00:00Z',qty:2,price:120,...(missing==='second'?{}:{currency:'USD'}),items:[{id:'a',shares:2,avgFresh:true}]}
      };
    }});
    assert.equal(estimatedValue(r,0),missing==='second'?'1차 추정 평단 · $100':undefined);
    assert.equal(estimatedValue(r,1),missing==='second'?'2차 추정 평단 · $120':undefined);
  }
});

test('다계좌 완료 순서가 불확실해도 원화 결제액 반증은 앞 평단의 역산을 막는다',()=>{
  for(const wonOf of ['actual','value','neither']){
    const r=setup({manual:true,currency:'USD',price:95,completionHistory:true,seed(doc,it){
      it.shares=14;it.averagePrice=(10*105+4*100)/14;
      it.buyPlan.buyPriority=['a','b'];
      doc.allocation.groups[0].items.push({id:'b',ticker:'AAA',shares:12,averagePrice:(10*102+2*120)/12});
      it.buyPlan.stages=[
        {id:'first',price:100,shares:1,plannedShares:1,done:true,actual:10,tradeCurrency:'USD'},
        {id:'second',price:108,execPrice:100,shares:5,plannedShares:5,done:true,actual:wonOf==='actual'?.054:54},
        {id:'next',price:140,shares:1}
      ];
      doc.allocation.trades={
        'buy:a:first':{at:'2026-02-02T16:00:00Z',qty:1,currency:'USD',price:100,items:[{id:'a',shares:1,execPrice:100}]},
        'buy:a:second':{at:'2026-02-03T16:00:00Z',qty:5,price:108,value:wonOf==='value'?.054:54,
          items:[{id:'a',shares:3,execPrice:100},{id:'b',shares:2,execPrice:120}]}
      };
    }});
    r.chartSource({purchaseCharts:{AAA:{daily:['2026-02-02,100,125,98,102,1000','2026-02-03,100,121,99,120,1000']}}});
    const before=JSON.stringify(r.doc);r.render();
    assert.equal(!!estimatedValue(r,0),wonOf==='neither',wonOf);
    assert.equal(estimatedValue(r,1),undefined,wonOf);
    if(wonOf!=='neither')assert.match(r.ctx.historyReason,/통화 근거 없음/,wonOf);
    assert.equal(JSON.stringify(r.doc),before);
  }
});

test('옛 원장 행 체결가가 0이어도 유효한 상위 원장 체결가와 회차의 충돌을 확인한다',()=>{
  for(const rowExec of [undefined,0,110,105]){
    const r=setup({manual:true,currency:'USD',price:95,completionHistory:true,seed(doc,it){
      it.shares=12;it.averagePrice=(1000+100+110)/12;
      it.buyPlan.stages=[
        {id:'first',price:100,shares:1,plannedShares:1,done:true,actual:10,tradeCurrency:'USD'},
        {id:'second',price:105,execPrice:105,shares:1,plannedShares:1,done:true,actual:10.5,tradeCurrency:'USD'},
        {id:'next',price:140,shares:1}
      ];
      doc.allocation.trades={
        'buy:a:first':{at:'2026-02-02T16:00:00Z',qty:1,currency:'USD',price:100,items:[{id:'a',shares:1,execPrice:100}]},
        'buy:a:second':{at:'2026-02-03T16:00:00Z',qty:1,currency:'USD',price:105,execPrice:110,
          items:[{id:'a',shares:1,...(rowExec===undefined?{}:{execPrice:rowExec})}]}
      };
    }});
    const before=JSON.stringify(r.doc);
    if(rowExec===105){
      assert.match(estimatedValue(r,1),/2차 추정 평단/,'유효한 계좌 행 단가가 상위 단가보다 우선');
    }else{
      assert.equal(estimatedValue(r,0),'1차 추정 평단 · $100',rowExec);
      assert.equal(estimatedValue(r,1),undefined,rowExec);
      assert.match(r.ctx.historyReason,/원장과 회차 체결가 불일치/);
    }
    assert.equal(JSON.stringify(r.doc),before);
  }
});

test('체결가 없는 옛 원장에서 가격 0은 유효한 기준 가격을 가리지 않는다',()=>{
  const r=directLegacyHistory({currency:'USD'});
  const rec=r.doc.allocation.trades['buy:a:first'];
  Object.assign(rec,{currency:'USD',execPrice:0,tradePrice:0});rec.items[0].execPrice=0;
  const before=JSON.stringify(r.doc);r.render();
  assert.equal(estimatedValue(r,0),'1차 추정 평단 · $100');
  assert.equal(JSON.stringify(r.doc),before);
});

test('계좌별 매입원가가 불명확한 다계좌 원장은 앞 회차 평단 역산에도 쓰지 않는다',()=>{
  const validate=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../js/data-validation.js'),'utf8')+';externalData.assets');
  for(const [initial,mode,explicit,won] of [
    [10,'known',false,false],[10,'known',true,false],[10,'missing',false,false],[10,'missing',true,false],
    [10,'zero',false,false],[10,'upper',false,false],[10,'no-round',false,false],[10,'both-missing',false,false],
    [10,'missing',false,true],[0,'missing',false,false],[10,'measured',false,false],
  ]){
    const r=setup({manual:true,currency:'USD',price:95,completionHistory:true,seed(doc,it){
      it.shares=initial+4;it.averagePrice=(initial*105+400)/it.shares;
      it.buyPlan.buyPriority=['a','b'];
      doc.allocation.groups[0].items.push({id:'b',ticker:'AAA',shares:initial+2,averagePrice:(initial*102+240)/(initial+2)});
      it.buyPlan.stages=[
        {id:'first',price:100,shares:1,plannedShares:1,done:true,actual:10,tradeCurrency:'USD',
          ...(mode==='measured'?{completionSnapshot:['2026-02-02T16:00:00.000Z',[['a','AAA','USD',11,1150/11],['b','AAA','USD',10,102]]]}:{})},
        {id:'second',price:108,...(mode==='no-round'||mode==='both-missing'?{}:{execPrice:100}),
          shares:5,plannedShares:5,done:true,actual:won?.054:54},
        {id:'next',price:140,shares:1}
      ];
      doc.allocation.trades={
        'buy:a:first':{at:'2026-02-02T16:00:00Z',qty:1,currency:'USD',price:100,items:[{id:'a',shares:1,execPrice:100}]},
        'buy:a:second':{at:'2026-02-03T16:00:00Z',qty:5,price:108,value:54,
          ...(explicit?{currency:'USD'}:{}),...(mode==='upper'?{execPrice:108,tradePrice:108}:{}),
          items:[{id:'a',shares:3,...(mode==='both-missing'?{}:{execPrice:100})},
            {id:'b',shares:2,...(mode==='known'?{execPrice:120}:mode==='zero'?{execPrice:0}:{})}]}
      };
    }});
    r.chartSource({purchaseCharts:{AAA:{daily:['2026-02-02,100,125,98,102,1000','2026-02-03,100,121,99,120,1000']}}});
    const before=JSON.stringify(r.doc),label=[initial,mode,explicit,won].join('/');
    assert.doesNotThrow(()=>validate(r.doc));
    r.render();
    const html=r.html();
    assert.equal(estimatedValue(r,0),mode==='known'?'1차 추정 평단 · $103.33':undefined,label);
    assert.equal(estimatedValue(r,1),undefined,label);
    if(mode!=='known')assert.match(r.ctx.historyReason,/계좌별 체결가 미확인/,label);
    if(mode==='measured')assert.equal(historicalValue(r,0)?.text,'$103.33');
    assert.equal(JSON.stringify(r.doc),before);
  }
});

test('완전한 다계좌 원장의 원화 결제액 대조는 원장 총수량 표식과 독립적이다',()=>{
  for(const [qty,linked,explicit,won] of [[undefined,true,false,true],[6,true,false,true],[5,false,false,true],
    [5,false,false,false],[undefined,true,false,false],[6,true,false,false],[5,false,true,true]]){
    const r=setup({manual:true,currency:'USD',price:95,completionHistory:true,seed(doc,it){
      it.shares=14;it.averagePrice=1450/14;
      if(linked){
        it.buyPlan.buyPriority=['a','b'];
        doc.allocation.groups[0].items.push({id:'b',ticker:'AAA',shares:12,averagePrice:105});
      }
      it.buyPlan.stages=[
        {id:'first',price:100,shares:1,plannedShares:1,done:true,actual:10,tradeCurrency:'USD'},
        {id:'second',price:108,shares:5,plannedShares:5,done:true,actual:won?(linked?.054:.05):54},
        {id:'next',price:140,shares:1}
      ];
      doc.allocation.trades={
        'buy:a:first':{at:'2026-02-02T16:00:00Z',qty:1,currency:'USD',price:100,items:[{id:'a',shares:1,execPrice:100}]},
        'buy:a:second':{at:'2026-02-03T16:00:00Z',...(qty!==undefined?{qty}:{}),price:108,
          ...(explicit?{currency:'USD'}:{}),items:[{id:'a',shares:3,execPrice:100},{id:'b',shares:2,execPrice:120}]}
      };
    }});
    r.chartSource({purchaseCharts:{AAA:{daily:['2026-02-02,100,125,98,102,1000','2026-02-03,100,121,99,120,1000']}}});
    const before=JSON.stringify(r.doc),label=[qty,linked,explicit,won].join('/');
    r.render();
    if(explicit||linked&&!won)assert.ok(estimatedValue(r,0),label);
    else{
      assert.equal(estimatedValue(r,0),undefined,label);
      assert.match(r.ctx.historyReason,/통화 근거 없음/,label);
    }
    assert.equal(JSON.stringify(r.doc),before);
  }
});

test('유효한 실측·원장 스냅샷의 환율·시세·분할 제외는 곡선·봉·차트 없음에서 안내를 만들지 않는다',()=>{
  for(const [source,missing] of [['estimated','fx'],['estimated','quote'],['measured','fx'],['measured','split']]){
    for(const view of ['곡선','봉','차트 없음']){
      const r=legacyCurveLedger({tracking:true});
      if(source==='measured'){
        for(const b of r.item.buyPlan.stages.filter(s=>s.done)){
          const rec=r.doc.allocation.trades['buy:a:'+b.id];
          b.completionSnapshot=[rec.at,[['a','222222','KRW',1,14000],['empty','222222','KRW',0,null]]];
        }
        r.doc.allocation.trades={};
      }
      if(view!=='곡선')r.item.buyPlan.stages.pop();
      if(view==='봉')r.chartSource(sampleChart(r.item.ticker,500));
      if(view==='차트 없음')r.item.buyPlan.stages.pop();
      if(missing==='fx')r.prices.fx.close=null;
      if(missing==='quote')delete r.prices.stocks['222222'];
      if(missing==='split')r.ctx.state.splitLog=[{ticker:'222222',exDate:'2026-02-07',appliedAt:'2026-02-07T08:00:00.000Z',from:1,to:2}];
      const before=JSON.stringify(r.doc),label=[source,missing,view].join('/');
      r.render();
      const html=r.html();
      assert.equal(html.includes('class="card bp-chart"'),view==='곡선',label);
      assert.equal(html.includes('data-purchase-price-chart'),view==='봉',label);
      assert.doesNotMatch(html,/data-completed-average=/,label);
      assert.doesNotMatch(html,averageNotice,label);
      assert.ok(r.ctx.historyPast.every(x=>!x),label);
      assert.equal(JSON.stringify(r.doc),before);
    }
  }
});

for(const [kind,reason] of [
  ['평균매수가 미입력','계좌 평균매수가 미입력'],
  ['금액 관리','수량 없는 금액 관리 계좌'],
  ['다계좌 일부 평균매수가 미입력','계좌 평균매수가 미입력'],
  ['다계좌 일부 금액 관리','수량 없는 금액 관리 계좌']
]){
  test('불완전한 실측 스냅샷은 실제 평단 복원 사유를 바꾸지 않는다: '+kind,()=>{
    const r=setup({manual:true,completionHistory:true,seed(doc,it){
      it.shares=5;
      it.buyPlan.stages=[{id:'first',price:10000,shares:1},{id:'next',price:12000,shares:1}];
      if(kind==='금액 관리'){
        delete it.shares;it.amount=5;
      }else if(kind.startsWith('다계좌')){
        it.averagePrice=10000;it.buyPlan.buyPriority=['a','b'];
        doc.allocation.groups[0].items.push({id:'b',ticker:'111111',...(kind.endsWith('금액 관리')?{amount:5}:{shares:2})});
      }
    }});
    r.change('[data-purchase-done][data-stage="0"]',true);
    const snapshot=r.item.buyPlan.stages[0].completionSnapshot;
    assert.ok(snapshot,kind);
    r.ctx.captured=snapshot;
    assert.equal(vm.runInContext('externalData.purchaseCompletion(captured)',r.ctx),true,kind);
    const accounts=structuredClone(snapshot[1]);
    assert.deepEqual(accounts,kind==='금액 관리'?[['a','111111','KRW',null,null]]:
      kind.startsWith('다계좌')?[['a','111111','KRW',6,10000],['b','111111','KRW',kind.endsWith('금액 관리')?null:2,null]]:
      [['a','111111','KRW',6,null]],kind);
    assert.equal(r.ctx.historyReason,reason,kind);
    assert.doesNotMatch(r.html(),averageNotice,kind);
    assert.equal(historyGroups(r).length,0,kind);
  });
}

test('0주 실측 스냅샷은 평균 계산의 근거가 아니며 구체적인 원장 제외 사유를 유지한다',()=>{
  const r=legacyCurveLedger({holdings:0,edit(doc,it){
    it.buyPlan.stages[0].completionSnapshot=['2026-02-01T08:00:00.000Z',[['a','111111','KRW',0,null]]];
  }});
  assert.equal(r.ctx.historyReason,'원장과 계좌 수량 불일치');
  assert.doesNotMatch(r.html(),averageNotice);
  assert.equal(historyGroups(r).length,0);
});

function curvePath(html,cls='bp-avg'){
  return Array.from(html.matchAll(new RegExp(`<path d="([^"]+)" class="${cls}"`,'g')),m=>m[1]);
}
function curveKnots(d){
  return Array.from(d.matchAll(/([MC])([^MC]+)/g),m=>m[2].trim().split(/\s+/).map(Number).slice(-2));
}

function singleAverageHistory({gap=false,noPast=false,late=false,blocked=false}={}){
  return setup({manual:true,price:8000,completionHistory:true,seed(_doc,it){
    Object.assign(it,{shares:6,averagePrice:11000});
    it.buyPlan.stages=[10000,11000,12000,14000,16000].map((price,i)=>{
      const done=late?i===0||i===2:i<3;
      const recorded=done?{done,plannedShares:2,actual:price*2/1e4}:{};
      if(done&&!noPast&&!(gap&&i===1))recorded.completionSnapshot=[
        `2026-02-0${i+1}T08:00:00.000Z`,[['a','111111','KRW',2*(i+1),13500-500*i]]
      ];
      return {id:`test-${i}`,price:blocked&&i===4?null:price,shares:2,...recorded};
    });
  }});
}

test('평단 점선 하나가 지난 값·현재·예상을 x순으로 잇고 빈 완료 값은 건너뛴다',()=>{
  for(const [flags,indices] of [[{},[0,1,2]],[{gap:true},[0,2]],[{noPast:true},[]],[{late:true},[0]]]){
    const r=singleAverageHistory(flags),html=r.html(),paths=curvePath(html);
    const x=Array.from({length:5},(_,i)=>Number((24+277*i/4).toFixed(1))),next=flags.late?1:3;
    const current=Number(html.match(/<circle cx="([\d.]+)" [^>]*class="bp-core /)[1]);
    assert.equal(paths.length,1);
    assert.equal((paths[0].match(/M/g)||[]).length,1,'빈 회차도 선을 나누지 않는다');
    const path=curveKnots(paths[0]);
    assert.deepEqual(path.map(p=>p[0]),[...indices.map(i=>x[i]),current,...x.slice(next).filter((_,i)=>!(flags.late&&i===1))]);
    assert.ok(path.every(([v],i)=>!i||path[i-1][0]<v));
    assert.equal((html.match(/class="bp-avg-dot"/g)||[]).length,2,'현재와 최종 점만 남김');
    assert.doesNotMatch(html,averageNotice);
    assert.match(html,/role="img" aria-label="5개 지점의 기준가 곡선과 보유 포함 평단"/);
    if(flags.late){
      r.input('[data-curve-pick="2"]').onclick();
      assert.match(r.html(),/<b>₩12000<\/b><span>₩12500<\/span>/,'예상 시작 뒤 완료점은 선에 놓지 않아도 칩 값은 읽는다');
    }
  }
  const blocked=singleAverageHistory({blocked:true});
  assert.match(blocked.ctx.forecastReason,/남은 회차의 기준가/);
  assert.equal(curvePath(blocked.html()).length,0,'실측을 읽어도 계산 불가면 점선을 그리지 않는다');
  assert.doesNotMatch(blocked.html(),averageNotice);
});

test('환산 완료 칩·현재·예상이 같은 가격축에 놓이고 말풍선에 추정/완료를 붙이지 않는다',()=>{
  const r=legacyCurveLedger({tracking:true});
  const verify=()=>{
    const html=r.html(),[d]=curvePath(html),p=curveKnots(d);
    assert.equal(p.length,4);
    // 원가 14,000 / 15,000 / 현재 15,500, 실제 ETF 현재가 12,400원과 계획 현재가 $90.
    const values=[14000,15000,15500].map(v=>90*v/r.prices.stocks['222222'].close);
    const lo=90,hi=Math.max(130,...values),y=v=>Number((83-61*(v-lo)/(hi-lo)).toFixed(1));
    assert.deepEqual(p.slice(0,3).map(x=>x[1]),values.map(y));
    assert.match(html,/<b>\$90<\/b><span>\$/);
    r.input('[data-curve-pick="0"]').onclick();
    assert.match(r.html(),new RegExp('<b>\\$100<\\/b><span>\\$'+String(Math.floor(values[0]*100)/100).replace('.','\\.')+'<\\/span>'));
    assert.match(r.input('[data-curve-pick="0"]').getAttribute('aria-label'),/기준가와 보유 포함 평단 보기/);
    r.input('[data-curve-pick="2"]').onclick();
    assert.match(r.html(),/<b>\$130<\/b><span>\$[\d.]+<\/span>/);
    assert.doesNotMatch(r.html(),averageNotice);
    r.input('[data-curve-pick="2"]').onclick();
  };
  verify();
  r.prices.stocks['222222'].close=11500;r.render();
  verify(); // 체결일 비율이라면 현재 실제 ETF 시세가 바뀌어도 지난 좌표가 이 식을 따르지 않는다.
});

test('옛 자산 백업으로 불러온 원장으로 선을 연결해도 기록이나 알림 규칙을 다시 쓰지 않는다',async()=>{
  const src=legacyCurveLedger();
  const backup=JSON.stringify(src.doc),r=setupImport(true,{cachedPrices:true,manual:true,completionHistory:true,price:8000});
  await r.import(backup);
  const saved=r.storage.get(completionAssetKey),rules=JSON.stringify(r.rules());
  assert.ok(r.events.includes('restore'));
  r.render();
  assert.equal(curveKnots(curvePath(r.html())[0]).length,4);
  r.input('[data-curve-pick="0"]').onclick();
  assert.match(r.html(),/<span>₩14000<\/span>/);
  assert.equal(r.storage.get(completionAssetKey),saved);
  assert.equal(JSON.stringify(r.rules()),rules);
  assert.equal(JSON.stringify(src.doc),backup);
});

function curveLayoutFixture({basis,prices,now,current,past,plotW}){
  const rows=prices.map((price,i)=>({price,done:i<past.length,label:`${i+1}차`}));
  return {id:'fixture',rows,lines:true,focus:rows[past.length],complete:false,cur:'KRW',now,
    avg:{now:current,at:basis,end:basis.at(-1)},past:past.map((v,i)=>({v,at:i})),pastAt:past.map((_,i)=>i),
    plotW,rowPt:v=>v.toLocaleString('ko-KR')+'원',fallback:'',isWarn:()=>false,groupDone:rows=>rows.every(r=>r.done)};
}

test('기준가 시작 글자는 기본 자리가 막혀도 평단선 반대편으로 넘어가지 않는다',()=>{
  const render=setup().ctx.curveForTest;
  const fixture=curveLayoutFixture({prices:[94000,101333,108667,116000],past:[],now:96820,current:117000,
    basis:[117000,116700,116400,116100],plotW:323});
  const labelY=html=>Number(html.match(/<text x="2\.0" y="([\d.]+)" class="bp-t mint" text-anchor="start">94,000원<\/text>/)?.[1]);
  const html=render(fixture);
  assert.match(html,/class="bp-avg"/);
  const avgStartY=Number(html.match(/<path d="M[\d.]+ ([\d.]+)[^"]+" class="bp-avg"/)[1]);
  const shifted=labelY(html);
  assert.ok(Number.isNaN(shifted)||shifted-12>=avgStartY,'막힌 시작 가격을 평단선 위에 놓지 않음');

  const noAverage=render({...fixture,past:[],avg:null});
  assert.doesNotMatch(noAverage,/class="bp-avg"/);
  const firstY=83; // 이 입력에서 최저 기준가는 가격축 맨 아래에 놓인다.
  assert.ok(labelY(noAverage)<firstY-12,'평단선이 없으면 기존처럼 기본 자리 위로 이동');
});

test('기준가 끝 글자만 평단선 반대편의 대체 자리를 거부한다',()=>{
  const render=setup().ctx.curveForTest;
  const fixture=curveLayoutFixture({prices:[10000,12000,14000],past:[11000,12000],now:13200,current:12500,
    basis:[null,null,12725],plotW:323});
  const html=render({...fixture,pastAt:[null,null]});
  assert.doesNotMatch(html,/<text [^>]+text-anchor="end">14,000원<\/text>/);
  assert.match(html,/<text [^>]+text-anchor="start">10,000원<\/text>/);
  assert.match(html,/<text [^>]+>최종 ₩12725<\/text>/);
});

test('기준가 시작 글자의 기본 자리는 평단선 반대편이어도 같은 쪽 검사를 건너뛴다',()=>{
  const checked=[];
  const {ctx}=setup({inspectCurveSide:{check:point=>checked.push(point.x)}});
  checked.length=0;
  const html=ctx.curveForTest(curveLayoutFixture({prices:[13600,7400,7600],past:[14100,7600],now:8300,current:5000,
    basis:[null,null,13500],plotW:323}));
  const startY=Number(html.match(/<path d="M24\.0 ([\d.]+)[^"]+" class="bp-line"/)?.[1]);
  const averageY=Number(html.match(/<path d="M24\.0 ([\d.]+)[^"]+" class="bp-avg"/)?.[1]);
  const labelY=Number(html.match(/<text x="2\.0" y="([\d.]+)" class="bp-t mint" text-anchor="start">13,600원<\/text>/)?.[1]);
  assert.equal(labelY,Number((startY-12).toFixed(1)),'기본 위치 그대로 표시');
  assert.ok(startY>averageY&&labelY+4<averageY,'기준가 점은 점선 아래, 기본 글자 상자는 위');
  assert.ok(!checked.includes(24),'기본 자리에는 같은 쪽 검사를 실행하지 않음');
});

test('옮긴 기준가 글자는 가운데가 비어도 폭 전체에서 평단선의 같은 쪽이어야 한다',()=>{
  const decisions=[];
  const {ctx}=setup({inspectCurveSide:{candidate:(point,box,accepted)=>{
    if(point.x===24&&Math.round((box[1]+12)*10)===418)decisions.push(accepted);
  }}});
  decisions.length=0;
  // 후보 아랫변 45.8px: 가운데 평단선은 약 58.6px 아래지만 글자 폭 안의 절점은 약 42.3px까지 올라온다.
  const html=ctx.curveForTest(curveLayoutFixture({prices:[17000,13000,7000,7000,17000],past:[11000],now:13000,current:15000,
    basis:[null,8000,19000,13000,14000],plotW:240}));
  assert.ok(decisions.length,'실제 자리 탐색이 후보를 검사함');
  assert.ok(decisions.every(accepted=>!accepted),'가운데가 비어도 폭 안에서 선을 넘는 후보는 거부');
  assert.doesNotMatch(html,/<text x="2\.0" y="41\.8" class="bp-t mint" text-anchor="start">17,000원<\/text>/);
});

test('말풍선은 과거 평단 경로를 피하고 최종 레이블 자리가 없으면 최종 값을 아래에 남긴다',()=>{
  const render=setup().ctx.curveForTest;
  const fixture=curveLayoutFixture({prices:[12738,4334,22284],past:[19917,6002],now:9422,current:12861,
    basis:[null,null,19928.25],plotW:287});
  fixture.avg.converted=true;
  const html=render(fixture);
  assert.doesNotMatch(html,/환산/,'환산된 평단도 말풍선과 최종 안내에 접두어를 붙이지 않는다');
  assert.match(html,/class="bp-tip sr"/,'왼쪽 후보는 지난 구간과 겹친다');
  assert.doesNotMatch(html,/>최종 [^<]+<\/text>/);
  assert.match(html,/class="bp-average-note">최종 평단\(보유 포함\) <b>₩19928<\/b>/);
  assert.doesNotMatch(html,averageNotice);
});

const crowdedCurveLayout=()=>curveLayoutFixture({prices:[15225,24696,12741,24309,19075],past:[11852,14597],now:16706,current:5039,
  basis:[null,null,5765.603773584906,11461.941176470587,13070.886597938144],plotW:255});

test('평단과 기준가 사이에 말풍선을 놓을 자리가 없으면 불투명 SVG 면 앞으로 올린다',()=>{
  const render=setup().ctx.curveForTest;
  const html=render(crowdedCurveLayout());
  assert.match(html,/class="bp-tip c front"/);
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8');
  assert.match(css,/\.bp-tip\.front\{z-index:3\}/);
});

test('선택한 미완료 칩도 피할 자리가 없으면 말풍선을 SVG 앞으로 올린다',()=>{
  const render=setup().ctx.curveForTest;
  const html=render({...crowdedCurveLayout(),pick:2});
  assert.match(html,/data-curve-pick="2" [^>]*aria-pressed="true"/);
  assert.match(html,/<div class="bp-tip c front"[^>]*><b>12,741원<\/b><span>₩5765<\/span>/);
});

test('보유 0주로 모두 완료한 곡선은 지난 평단선만 그리고 최종 표시를 만들지 않는다',()=>{
  const r=setup({manual:true,price:11000,completionHistory:true,seed(_doc,it){
    Object.assign(it,{shares:0,averagePrice:null});
    it.buyPlan.stages=[9000,12000].map((price,i)=>({
      id:`closed-${i}`,price,shares:1,plannedShares:1,actual:price/1e4,done:true,
      completionSnapshot:[`2026-02-0${i+1}T08:00:00.000Z`,[['a','111111','KRW',i+1,[9000,10500][i]]]]
    }));
  }});
  const html=r.html(),paths=curvePath(html);
  assert.equal(paths.length,1);
  assert.equal(curveKnots(paths[0]).length,2,'지난 두 평단만 연결한다');
  assert.doesNotMatch(html,/최종|NaN|bp-avg-dot/);
});

const orderLadderFixture=options=>setup({budget:100,end:null,names:['25일선','32일선'],price:17000,
  ma:{'25일선':10000,'32일선':16000},...options});
const orderBox=key=>`[data-purchase-buy][data-key="${key}"]`;
const orderQty=key=>`[data-purchase-buy-shares][data-key="${key}"]`;
const orderKeys=r=>r.inputs('[data-purchase-buy]').map(field=>field.dataset.key);
test('[체결]·[가격 확인]을 빠르게 두 번 눌러도 한 회차만 처리하고, 0.35초 간격으로 이어 누르면 차례로 처리한다',()=>{
  const act=r=>r.input('[data-purchase-act]'),confirm=r=>r.input('[data-purchase-exec-confirm]'),filled=r=>Object.keys(r.item.buyPlan.buys||{}),pending=r=>r.inputs('[data-purchase-exec-confirm]').length;
  for(const gap of [60,120,250]){
    const r=orderLadderFixture();act(r).onclick({timeStamp:1000});act(r).onclick({timeStamp:1000+gap});act(r).onclick({timeStamp:1000+gap*2});
    assert.deepEqual(filled(r),['25일선:0'],`${gap}ms 간격 체결`);
    act(r).onclick({timeStamp:2000});assert.deepEqual(filled(r),['25일선:0','25일선:1'],'잠시 뒤에는 다음 회차를 체결');
    // 종류가 다른 버튼은 막지 않는다.
    confirm(r).onclick({timeStamp:2050});assert.equal(pending(r),1,'체결 직후 가격 확인');
    confirm(r).onclick({timeStamp:2050+gap});assert.equal(pending(r),1,`${gap}ms 간격 가격 확인`);
  }
  const r=orderLadderFixture();for(let i=0;i<3;i++)act(r).onclick({timeStamp:1000+350*i});
  assert.deepEqual(filled(r),['25일선:0','25일선:1','25일선:2'],'이어서 체결');
  for(let i=0;i<3;i++)confirm(r).onclick({timeStamp:5000+350*i});
  assert.equal(pending(r),0,'이어서 가격 확인');
});
// 두 종류 모두 시간 간격만 다르도록 각각 새 기록에서 300ms의 양쪽·정각을 비교한다.
test('[체결]·[가격 확인]은 299ms에는 막고 300ms부터 허용한다',()=>{
  for(const [gap,want] of [[299,1],[300,2],[301,2]]){
    const fill=orderLadderFixture(),act=r=>r.input('[data-purchase-act]'),confirm=r=>r.input('[data-purchase-exec-confirm]');
    act(fill).onclick({timeStamp:1000});act(fill).onclick({timeStamp:1000+gap});
    assert.deepEqual(Object.keys(fill.item.buyPlan.buys||{}),['25일선:0','25일선:1'].slice(0,want),`체결 ${gap}ms`);
    const price=orderLadderFixture();
    for(const at of [1000,1500])act(price).onclick({timeStamp:at});
    assert.equal(price.inputs('[data-purchase-exec-confirm]').length,2,'확인할 두 회차');
    confirm(price).onclick({timeStamp:2000});confirm(price).onclick({timeStamp:2000+gap});
    assert.equal(price.inputs('[data-purchase-exec-confirm]').length,2-want,`가격 확인 ${gap}ms`);
  }
});
// 실제 제품의 글자와 CSS를 그대로 쓰고 Chromium에서 잰 자연 폭으로 줄이 넘어가는 조건을 만든다.
// 시스템 글꼴 차이로 393px의 특정 예시가 우연히 한 줄에 들어가도 줄바꿈 보호를 검증한다.
test('도달 비교 문장은 실제 Chromium에서 앞 금액과 함께 들어가거나 묶음째 다음 줄로 간다',async()=>withBrowser(async browser=>{
  const r=orderLadderFixture({price:153400,budget:4800,ma:{'25일선':123400,'32일선':196000}});
  r.doc.allocation.total=99999;r.ctx.priceText=roundedWon;r.render();
  for(const theme of ['dark','light']){
    await browser.open(r.html(),theme);await browser.env({width:393,touch:true});
    const got=await browser.evaluate(()=>{
      const small=document.querySelector('.bp-due-row small'),phrase=small.querySelector('span'),prefix=small.firstChild;
      const rects=node=>{
        const out=[],walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
        for(let n=node.nodeType===Node.TEXT_NODE?node:walker.nextNode();n; n=walker.nextNode()){
          const range=document.createRange();range.selectNodeContents(n);
          for(const box of range.getClientRects())if(box.width&&box.height)out.push(box);
        }
        return out;
      };
      const width=node=>{const boxes=rects(node);return Math.max(...boxes.map(b=>b.right))-Math.min(...boxes.map(b=>b.left));};
      // 같은 줄의 글꼴·굵기가 달라 실제 글자 상자 높이가 1px 달라도, 줄 자체는 같다.
      const lines=node=>{
        const top=small.getBoundingClientRect().top,step=parseFloat(getComputedStyle(small).lineHeight);
        return [...new Set(rects(node).map(b=>Math.floor(((b.top+b.bottom)/2-top)/step)))];
      };
      const position=()=>({prefix:lines(prefix),phrase:lines(phrase)});
      const saved=small.style.cssText;
      try{
        // 폭 측정용으로만 한 줄을 만들고, 실제 배치 판정에서는 제품의 줄바꿈 규칙을 되돌린다.
        small.style.width='max-content';small.style.whiteSpace='nowrap';
        const a=width(prefix),b=width(phrase);
        small.style.cssText=saved;
        small.style.width=Math.ceil(a+b+4)+'px';
        const wide=position();
        small.style.width=Math.ceil(Math.max(a,b)+Math.min(a,b)/2)+'px';
        const narrow=position();
        return {a,b,wide,narrow,whiteSpace:getComputedStyle(phrase).whiteSpace};
      }finally{small.style.cssText=saved;}
    });
    assert.ok(got.a>0&&got.b>0,`${theme}: 금액·비교 문장을 실제로 잼`);
    assert.equal(got.wide.prefix.length,1,theme);assert.deepEqual(got.wide.phrase,got.wide.prefix,`${theme}: 한 줄에 들면 같은 줄`);
    assert.equal(got.narrow.prefix.length,1,theme);assert.equal(got.narrow.phrase.length,1,`${theme}: 비교 문장이 잘리지 않음`);
    assert.ok(got.narrow.phrase[0]>got.narrow.prefix[0],`${theme}: 비교 문장 전체가 다음 줄`);
    assert.equal(got.whiteSpace,'nowrap',`${theme}: 실제 적용된 줄바꿈 보호`);
  }
}));
// 시험 브라우저는 외부 글꼴을 받지 않고 한글 글꼴이 없을 수도 있어, 한글을 더 넓은 W로 바꿔 어절 길이를 넉넉하게 잡고 겹침·넘침만 본다(글자 크기·줄 수는 보지 않는다).
test('도달 상자·회차표 상태 칸·취소 안내·계좌 상자 실제 Chromium 배치: 393px 터치에서 겹치거나 넘치지 않는다',async()=>withBrowser(async browser=>{
  const layout=()=>browser.evaluate(()=>{
    const walk=document.createTreeWalker(document.getElementById('buysView'),NodeFilter.SHOW_TEXT);
    for(let n;(n=walk.nextNode());)n.data=n.data.replace(/[가-힣]/g,'W');
    // 눈에 보이는 글자의 실제 영역. 화면 낭독용 글자는 뺀다.
    const ink=root=>{
      const out=[],texts=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      for(let n;(n=texts.nextNode());){
        if(n.parentElement.closest('.sr-only,.status-sr'))continue;
        const range=document.createRange();range.selectNodeContents(n);
        for(const r of range.getClientRects())if(r.width&&r.height)out.push({left:r.left,right:r.right,top:r.top,bottom:r.bottom,text:n.data.trim()});
      }
      return out;
    };
    const box=n=>n.getBoundingClientRect(),bad=[],round=v=>Math.round(v*10)/10;
    const inside=(root,name)=>{const r=box(root);for(const t of ink(root))if(t.left<r.left-.5||t.right>r.right+.5)bad.push(`${name} 넘침: ${t.text} ${round(t.left)}~${round(t.right)} / ${round(r.left)}~${round(r.right)}`);};
    const apart=(a,b,name)=>{for(const x of a)for(const y of b)if(x.left<y.right-.5&&y.left<x.right-.5&&x.top<y.bottom-.5&&y.top<x.bottom-.5)bad.push(`${name} 겹침: ${x.text??''} ${round(x.left)}~${round(x.right)} / ${y.text??''} ${round(y.left)}~${round(y.right)}`);};
    const due=document.querySelector('.bp-due');
    if(due)inside(due,'도달 상자');
    for(const row of document.querySelectorAll('.bp-due-row'))apart(ink(row.firstElementChild),[box(row.querySelector('.bp-act-btn'))],'회차 글자와 [체결]');
    for(const n of document.querySelectorAll('.bp-due-row small span')){
      const small=n.closest('small'),top=box(small).top,step=parseFloat(getComputedStyle(small).lineHeight);
      const tops=new Set(ink(n).map(t=>Math.floor(((t.top+t.bottom)/2-top)/step)));if(tops.size!==1)bad.push(`기준가 비교가 ${tops.size}줄로 끊김: ${n.textContent}`);}
    for(const line of document.querySelectorAll('.bp-due-later>p'))apart(ink(line.firstElementChild),ink(line.lastElementChild),'이어서 목록');
    let status=0;
    for(const row of document.querySelectorAll('.purchase-row')){
      if(!row.getClientRects().length)continue;
      const cell=row.querySelector('.status');inside(row,'회차 줄');apart(ink(cell),ink(row.querySelector('.purchase-qty')),'상태와 수량');status+=ink(cell).length?1:0;
    }
    const account=document.querySelector('.bp-acc-sum');inside(account,'계좌 상자');
    apart(ink(account.querySelector('.bp-acc-value')),ink(account.querySelector('.bp-acc-sum-r')??document.createElement('i')),'평가액과 손익');
    const note=[...document.querySelectorAll('.purchase-order-note')].filter(n=>n.getClientRects().length);
    for(const n of note)inside(n,'취소 안내');
    return {bad,status,buttons:document.querySelectorAll('.bp-act-btn').length,later:document.querySelectorAll('.bp-due-later>p+p').length,note:note.length,page:document.documentElement.scrollWidth-innerWidth};
  });
  const look=async(name,r,want)=>{
    await browser.open(r.html(),'dark');await browser.env({width:393,touch:true});
    const {bad,status,page,...seen}=await layout();
    assert.deepEqual(bad,[],name);assert.ok(status>0,`${name}: 상태 칸을 실제로 봄`);assert.ok(page<=0,`${name}: 가로 스크롤 ${page}px`);assert.deepEqual(seen,want,name);
  };
  const held=r=>{Object.assign(r.item,{averagePrice:9000});r.ctx.priceText=roundedWon;r.render();return r;};
  await look('도달 여러 회',held(orderLadderFixture()),{buttons:1,later:2,note:0});
  await look('도달 1회와 대기',held(orderLadderFixture({price:10500})),{buttons:1,later:0,note:0});
  const big=orderLadderFixture({budget:999999});big.doc.allocation.total=9999990;big.item.shares=500000;
  await look('99억 원대 금액',held(big),{buttons:1,later:2,note:0});
  // 비교 문장만 보면 한 줄에 들지만 앞 금액과 합치면 넘치는 길이: %만 떨어지지 않고 묶음째 넘어간다.
  const split=orderLadderFixture({price:153400,budget:4800,ma:{'25일선':123400,'32일선':196000}});split.doc.allocation.total=99999;
  await look('비교 문장이 넘어가는 길이',held(split),{buttons:1,later:1,note:0});
  const manual=setup({manual:true,price:9000});manual.item.buyPlan.stages=[{id:'s1',price:10000,shares:8,amount:8},{id:'s2',price:9000,shares:8,amount:7.2}];
  await look('직접 입력 2회',held(manual),{buttons:2,later:0,note:0});
  const done=held(orderLadderFixture());for(const key of ['25일선:0','25일선:1'])done.change(orderBox(key),true);
  await look('체결가 확인 대기',done,{buttons:1,later:1,note:1});
  for(const key of ['25일선:0','25일선:1'])done.input(`[data-purchase-exec-confirm][data-key="${key}"]`).onclick();
  assert.match(done.html(),/hide-completed/);await look('완료 접힘',done,{buttons:1,later:1,note:0});
  await browser.evaluate(()=>document.getElementById('purchaseTable').classList.remove('hide-completed'));
  const open=await layout();assert.deepEqual([open.bad,open.note],[[],1],'완료 펼침');
}));
test('돌파 체결은 낮은 도달 회차부터 기록하고 완료·0주 취소는 높은 기록부터 허용한다',()=>{
  const r=orderLadderFixture(), high='32일선:0', low='25일선:0', rest=['25일선:1','25일선:2',high];
  assert.deepEqual(orderKeys(r),[low,...rest]);
  assert.equal(r.input(orderBox(high)).disabled,true);
  assert.equal(r.input(orderQty(high)).disabled,true);
  assert.doesNotMatch(r.html(),/purchase-order-note/,'취소가 막힌 회차가 없으면 안내도 없다');
  const blockedRow=renderedRows(r.html(),'purchaseTable','data-key').find(row=>row.key===high);
  assert.match(blockedRow.html,/<label class="check" title="더 낮은 도달 회차부터 체결하세요\."/);
  assert.equal(r.input('[data-purchase-act][data-key="25일선:1"]'),undefined,'체결 대기 상자의 뒤 회차에는 버튼이 없다');
  assert.match(r.html(),/이어서 체결할 3회/);assert.match(r.html(),/<p class="bp-due-more">외 1회는 아래 회차표에서 체결하세요<\/p>/,'상자에는 합쳐서 3회까지');
  const before=JSON.stringify(r.doc);
  r.change(orderBox(high),true); // disabled UI 외에 실제 핸들러도 거부
  r.change(orderQty(high),1);
  assert.equal(JSON.stringify(r.doc),before);
  assert.equal(r.alerts.filter(text=>text.includes('더 낮은 도달')).length,1);
  for(const [i,key] of [low,...rest].entries()){
    assert.equal(r.input(orderBox(key)).disabled,false);
    r.change(orderBox(key),true);
    assert.ok(r.item.buyPlan.buys[key],key);
    assert.deepEqual(orderKeys(r),[low,...rest],i);
  }
  const filled=JSON.stringify(r.doc);
  assert.equal(r.input(orderBox(low)).disabled,true);
  assert.equal(r.html().split('취소는 가장 높은 체결 회차부터 할 수 있어요.').length-1,1,'취소 순서 안내는 회차마다 되풀이하지 않는다');
  assert.ok(renderedRows(r.html(),'purchaseTable','data-key').every(row=>!/purchase-order-note/.test(row.html)));
  r.change(orderBox(low),false);r.change(orderQty(low),0);
  assert.equal(JSON.stringify(r.doc),filled);
  assert.equal(r.alerts.filter(text=>text.includes('가장 높은 체결')).length,1);
  for(const key of [high,'25일선:2','25일선:1',low]){
    r.change(orderBox(key),false);
    assert.equal(r.item.buyPlan.buys?.[key],undefined);
  }
  assert.equal(r.item.shares,10);
});

test('돌파 표만 범위 밖 옛 체결을 맨 위에 모으고 접으면 옛 완료가 모두 숨겨진다',()=>{
  const outside='25선:0', inside='25일선:0', partial='25선:1';
  const r=orderLadderFixture({price:9500,seed(_doc,it){
    it.buyPlan.buys={
      [inside]:{price:10000,shares:1,plannedShares:1,actual:1},
      [outside]:{price:19000,shares:1,plannedShares:1,actual:1.9},
      [partial]:{price:18000,shares:1,plannedShares:2,actual:1.8,partial:true},
    };
  }});
  const calc=r.purchaseLines().rows, keys=Array.from(calc,row=>row.key), prices=Array.from(calc,row=>row.price);
  assert.deepEqual(prices,prices.slice().sort((a,b)=>a-b));
  assert.ok(keys.indexOf(inside)<keys.indexOf(outside));
  assert.deepEqual(Array.from(r.ctx.historyModel,row=>row.line.key),keys,'렌더 계산·곡선 입력은 가격순을 유지한다');
  const table=()=>renderedRows(r.html(),'purchaseTable','data-key');
  assert.deepEqual(table().map(row=>row.key),[partial,outside,...keys.filter(key=>key!==outside&&key!==partial)]);
  assert.ok(table().every(row=>!row.classes.includes('last-done')&&!row.classes.includes('exec-pending')));
  assert.ok(table()[0].classes.includes('partial'),'범위 밖 부분 체결의 상태는 유지');
  assert.match(r.html(),/class="purchase-table hide-completed/);
  assert.equal(r.input('[data-purchase-fold]').disabled,false);
});

test('높은 미도달·숫자 체결도 낮은 도달 회차를 건너뛸 수 없지만 부분 체결의 계속 입력은 허용한다',()=>{
  const r=orderLadderFixture({price:10500}), high='32일선:0';
  const snapshot=JSON.stringify(r.doc);
  const waitingRow=renderedRows(r.html(),'purchaseTable','data-key').find(row=>row.key===high);
  assert.match(waitingRow.html,/<div class="status"><span class="status-sr">대기 · 기준가까지 <\/span>\+52\.4%<\/div>/);
  assert.doesNotMatch(waitingRow.html,/purchase-order-note/);
  r.change(orderQty(high),1);
  assert.equal(JSON.stringify(r.doc),snapshot);
  assert.match(r.alerts.at(-1),/낮은 도달/);

  const partial=orderLadderFixture();
  partial.change(orderQty('25일선:0'),1);
  const open=partial.item.buyPlan.buys['25일선:0'];
  assert.ok(open.plannedShares>1);
  partial.change(orderQty('25일선:0'),2);
  assert.equal(partial.item.buyPlan.buys['25일선:0'].shares,2);
  assert.equal(partial.input(orderQty(high)).disabled,true);
  // 옛 기록에는 낮은 회차가 부분 체결인 동안 위 회차가 끝난 경우가 있다.
  // 낮은 기록의 0주 취소만 금지하고 남은 몫의 양수 정정은 그대로 허용한다.
  partial.item.buyPlan.buys[high]={price:16000,shares:1,plannedShares:1,actual:1.6};
  partial.render();
  partial.change(orderQty('25일선:0'),0);
  assert.equal(partial.item.buyPlan.buys['25일선:0'].shares,2);
  assert.match(partial.alerts.at(-1),/가장 높은 체결/);
  partial.change(orderQty('25일선:0'),3);
  assert.equal(partial.item.buyPlan.buys['25일선:0'].shares,3);
});

for(const action of ['complete','partial'])test(`잠금 대기 중 더 낮은 회차가 도달하면 이전 ${action} 입력은 저장하지 않는다`,async()=>{
  let held=false;const queue=[];
  const locks={request(_name,options,fn){
    if(!held)return fn({});
    if(options.ifAvailable)return fn(null);
    return new Promise((resolve,reject)=>queue.push(()=>{try{resolve(fn({}));}catch(error){reject(error);}}));
  }};
  const r=orderLadderFixture({realStore:true,cachedPrices:true,completionHistory:true,locks,price:9500});
  r.ctx.AbortController=AbortController;
  const key='32일선:0', raw=r.storage.get('etf-planner-assets-v1');
  assert.equal(r.input(orderBox(key)).disabled,false);
  held=true;if(action==='complete')r.change(orderBox(key),true);else r.change(orderQty(key),1);
  for(let i=0;i<15;i++)await Promise.resolve();
  assert.ok(queue.length,'기준가가 바뀌기 전에 실제 잠금 대기');
  Object.assign(r.prices.stocks['111111'],{close:10500,asOf:'2026-01-03'});
  held=false;queue.splice(0).forEach(release=>release());
  for(let i=0;i<20;i++)await Promise.resolve();
  assert.equal(r.storage.get('etf-planner-assets-v1'),raw);
  assert.equal(r.store.doc.allocation.groups[0].items[0].buyPlan.buys,undefined);
  assert.match(r.alerts.at(-1),/더 낮은 도달/);
});

test('잠금 대기 중 같은 회차의 기준가·예정 수량이 바뀌면 완료·부분 입력을 저장하지 않는다',async()=>{
  for(const action of ['full','partial']){
    let held=false;const queue=[];
    const locks={request(_name,opts,fn){
      if(!held)return fn({});
      if(opts.ifAvailable)return fn(null);
      return new Promise((res,rej)=>queue.push(()=>{try{res(fn({}));}catch(e){rej(e);}}));
    }};
    const r=setup({budget:100,end:null,names:['25일선','32일선'],price:9500,ma:{'25일선':10000,'32일선':16000},
      realStore:true,cachedPrices:true,completionHistory:true,locks});
    r.ctx.AbortController=AbortController;
    const key='32일선:0',box=`[data-purchase-buy][data-key="${key}"]`,qty=`[data-purchase-buy-shares][data-key="${key}"]`;
    const start=r.input(qty).getAttribute('max');assert.ok(+start>1);assert.equal(r.input(qty).disabled,false);
    held=true;
    if(action==='full')r.change(box,true);else r.change(qty,1);
    for(let i=0;i<20;i++)await Promise.resolve();
    assert.ok(queue.length,action);
    r.prices.stocks['111111'].ma['32일선']=20000;
    r.render();const refreshed=r.input(qty).getAttribute('max');assert.notEqual(refreshed,start);
    held=false;queue.splice(0).forEach(release=>release());
    for(let i=0;i<35;i++)await Promise.resolve();
    const saved=JSON.parse(r.storage.get('etf-planner-assets-v1'));
    const item=saved.allocation.groups[0].items[0];
    assert.equal(item.buyPlan.buys?.[key],undefined,action);
    assert.equal(saved.allocation.trades?.['buy:a:'+key],undefined,action);
    assert.ok(r.alerts.some(message=>message.includes('기준가나 예정 수량이 바뀌었습니다')),action);
  }
});

test('분리된 두 시세 캐시에서 최신 종가를 현재가·도달 표시·체결 제한에 공통으로 쓴다',()=>{
  for(const sameDay of [false,true])for(const swap of [false,true]){
    const r=setup({budget:100,end:null,names:['25일선','32일선'],price:swap?9500:10500,
      ma:{'25일선':10000,'32일선':16000}});
    r.prices.stocks['111111'].asOf=swap?'2026-12-08':'2026-12-09';
    r.prices.updatedAt=swap?'2026-12-09T01:00:00Z':'2026-12-09T02:00:00Z';
    r.ctx.priceData=structuredClone(r.prices);
    Object.assign(r.ctx.priceData.stocks['111111'],{close:swap?10500:9500,asOf:swap?'2026-12-09':'2026-12-08'});
    r.ctx.priceData.updatedAt=swap?'2026-12-09T02:00:00Z':'2026-12-09T01:00:00Z';
    if(sameDay)r.ctx.priceData.stocks['111111'].asOf=r.prices.stocks['111111'].asOf='2026-12-09';
    r.render();
    const high='[data-purchase-buy-shares][data-key="32일선:0"]',low='[data-purchase-buy-shares][data-key="25일선:0"]';
    const disabled=r.input(high).disabled,raw=r.html().match(/<strong class="bp-now">([^<]+)<\/strong>/)?.[1],due=r.html().includes('기준가 도달 · 체결 대기');
    r.change(high,1);
    assert.equal(raw,'₩10500');
    assert.equal(disabled,true);
    assert.equal(due,true);
    assert.equal(r.input(low)?.disabled,false);
    assert.equal(r.item.buyPlan.buys?.['32일선:0'],undefined);
  }
});

test('새로 고른 실제 시세를 추종 ETF 현재 평단 환산에도 사용한다',()=>{
  const r=setup({currency:'USD',tracking:true,trackingPrice:10000,price:95,budget:1000,end:null,
    names:['25일선','32일선'],ma:{'25일선':100,'32일선':160},seed(_d,it){it.shares=10;it.averagePrice=12000;}});
  r.prices.stocks.AAA.asOf='2026-01-02';
  r.ctx.priceData=structuredClone(r.prices);
  Object.assign(r.ctx.priceData.stocks.AAA,{close:105,asOf:'2026-01-03'});
  r.render();
  assert.match(r.html(),/<div class="bp-tip[^"]*"[^>]*><b>\$105<\/b><span>\$126<\/span>/);
});

test('이동평균 계획 편집의 현재가·기준일·도달은 메인과 같은 최신 캐시를 쓴다',()=>{
  for(const sameDay of [false,true])for(const plannerNew of [false,true]){
    const r=setup({budget:100,end:null,names:['25일선','32일선'],price:plannerNew?9500:10500,
      ma:{'25일선':10000,'32일선':16000}});
    const asset=r.prices.stocks['111111'];
    asset.asOf=sameDay||!plannerNew?'2026-12-09':'2026-12-08';
    r.prices.updatedAt=plannerNew?'2026-12-09T01:00:00Z':'2026-12-09T02:00:00Z';
    r.ctx.priceData=structuredClone(r.prices);
    Object.assign(r.ctx.priceData.stocks['111111'],{close:plannerNew?10500:9500,asOf:sameDay||plannerNew?'2026-12-09':'2026-12-08'});
    r.ctx.priceData.updatedAt=plannerNew?'2026-12-09T02:00:00Z':'2026-12-09T01:00:00Z';
    const before=JSON.stringify(r.doc);
    r.render();
    assert.match(r.html(),/<strong class="bp-now">₩10500<\/strong>/);
    assert.equal(r.input('[data-purchase-buy-shares][data-key="32일선:0"]').disabled,true);
    r.edit();
    assert.equal(r.element('purchaseDialog').open,true);
    assert.equal(r.element('lineEndNote').textContent,'32일선 ₩16000 · 현재가 ₩10500 · 12-09');
    assert.match(r.element('linePreview').innerHTML,/<span class="due"><b>25일선 1차<\/b>/);
    assert.equal(JSON.stringify(r.doc),before);
  }
});

test('이동평균 계획 편집은 한쪽 시세만 있으면 그 시세를, 없으면 도달 없음을 보여 준다',()=>{
  for(const which of ['asset','planner','none']){
    const r=setup({currency:'USD',tracking:true,trackingPrice:10000,price:105,budget:1000,end:170,
      names:['25일선','32일선'],ma:{'25일선':100,'32일선':160},seed(_d,it){it.shares=10;it.averagePrice=12000;}});
    r.ctx.priceData=structuredClone(r.prices);
    if(which==='asset')delete r.ctx.priceData.stocks.AAA.close;
    else delete r.prices.stocks.AAA;
    if(which==='none')delete r.ctx.priceData.stocks.AAA.close;
    r.render();r.edit();
    const note=r.element('lineEndNote').textContent,preview=r.element('linePreview').innerHTML;
    if(which==='none'){
      assert.match(r.html(),/<strong class="bp-now">시세 대기<\/strong>/);
      assert.equal(note,'');assert.doesNotMatch(preview,/class="due"/);
    }else{
      assert.match(r.html(),/<strong class="bp-now">\$105<\/strong>/);
      assert.match(note,/현재가 \$105 · 01-02$/);
      assert.match(preview,/<span class="due"><b>25일선 1차<\/b> \$100/);
      assert.match(r.html(),/<span>\$126<\/span>/);
    }
  }
});

test('금 추정가가 있는 새 플래너 시세를 편집 상단과 도달 표시에 같이 쓰고 실제 종가는 유지한다',()=>{
  const r=goldFixture(),fresh=structuredClone(r.prices);
  r.ctx.priceData=fresh;
  Object.assign(r.prices.stocks.GLDM,{close:78,asOf:'2026-11-04'});
  delete r.prices.stocks.GLDM.estimate;
  r.render();r.edit();
  assert.match(r.html(),/<strong class="bp-now">\$81.52<\/strong>/);
  assert.match(r.element('lineEndNote').textContent,/현재가 \$81.52 · 11-05$/);
  assert.match(r.element('linePreview').innerHTML,/<span class="due"><b>25선 1차<\/b>/);
  assert.match(r.element('lineResult').innerHTML,/실제 종가 \$80/);
  assert.equal(fresh.stocks.GLDM.close,80);
});

test('자산 시세와 저장 통화가 없는 옛 해외 돌파 계획도 플래너의 유효한 달러 시세를 쓴다',()=>{
  const r=setup({currency:'USD',price:105,budget:1000,end:170,
    names:['25일선','32일선'],ma:{'25일선':100,'32일선':160}});
  r.ctx.priceData=structuredClone(r.prices);
  delete r.prices.stocks.AAA;delete r.item.buyPlan.currency;
  const before=JSON.stringify(r.doc);
  r.render();r.edit();
  assert.match(r.html(),/<strong class="bp-now">\$105<\/strong>/);
  assert.match(r.element('lineEndNote').textContent,/현재가 \$105 · 01-02$/);
  assert.match(r.element('linePreview').innerHTML,/<span class="due"><b>25일선 1차<\/b> \$100/);
  assert.equal(JSON.stringify(r.doc),before);
});

test('자산 실제 종가가 새로우면 옛 플래너 금 추정가를 현재가 안내나 도달 판정에 쓰지 않는다',()=>{
  const r=goldFixture();
  r.ctx.priceData=structuredClone(r.prices);
  Object.assign(r.prices.stocks.GLDM,{close:79,asOf:'2026-11-06'});
  delete r.prices.stocks.GLDM.estimate;
  r.render();r.edit();
  assert.match(r.html(),/<strong class="bp-now">\$79<\/strong>/);
  assert.match(r.element('lineEndNote').textContent,/현재가 \$79 · 11-06$/);
  assert.doesNotMatch(r.element('linePreview').innerHTML,/class="due"/);
  assert.doesNotMatch(r.html()+r.element('lineResult').innerHTML,/<p class="gold-estimate">한국장 추정/);
});

test('같은 날짜·종가라도 최신 자산 시세에 옛 한국장 금 추정가를 덧붙이지 않는다',()=>{
  const r=goldFixture();
  r.ctx.priceData=structuredClone(r.prices);
  r.prices.updatedAt=new Date(Date.parse(r.ctx.priceData.updatedAt)+60*1000).toISOString();
  delete r.prices.stocks.GLDM.estimate;
  r.render();r.edit();
  assert.match(r.html(),/<strong class="bp-now">\$80<\/strong>/);
  assert.match(r.element('lineEndNote').textContent,/현재가 \$80 · 11-05$/);
  assert.doesNotMatch(r.element('linePreview').innerHTML,/class="due"/);
  assert.doesNotMatch(r.html()+r.element('lineResult').innerHTML,/<p class="gold-estimate">한국장 추정/);
});

test('계획 편집 중 시세가 도착하면 입력을 보존하고 열린 미리보기의 가격·기준일·도달을 갱신한다',()=>{
  const r=setup({budget:100,end:null,names:['25일선','32일선'],price:9500,
    ma:{'25일선':10000,'32일선':16000}});
  r.initialize();r.edit();
  r.form.lineBudget.value='77';r.form.lineBudget.oninput();
  assert.match(r.element('lineEndNote').textContent,/현재가 ₩9500 · 01-02$/);
  assert.doesNotMatch(r.element('linePreview').innerHTML,/class="due"/);
  const before=JSON.stringify(r.doc);
  r.ctx.priceData=structuredClone(r.prices);
  Object.assign(r.ctx.priceData.stocks['111111'],{close:10500,asOf:'2026-01-03'});
  r.emit('change');
  assert.match(r.element('lineEndNote').textContent,/현재가 ₩10500 · 01-03$/);
  assert.match(r.element('linePreview').innerHTML,/<span class="due"><b>25일선 1차<\/b>/);
  assert.equal(r.form.lineBudget.value,'77');
  assert.equal(JSON.stringify(r.doc),before);
});

test('돌파 범위 밖의 옛 기록은 취소 순서의 기준이 아니며 자체 취소도 막지 않는다',()=>{
  for(const viaQty of [false,true]){
    const r=orderLadderFixture(),lowest='25일선:0',highest='32일선:0',olderHigh='25선:0',olderLow='32선:0';
    const fill=(price)=>({price,shares:1,plannedShares:1,actual:price/10000});
    r.item.buyPlan.buys={[lowest]:fill(10000),[highest]:fill(16000),[olderHigh]:fill(20000),[olderLow]:fill(7000)};
    r.render();
    const cancel=key=>r.change(viaQty?orderQty(key):orderBox(key),viaQty?0:false);
    assert.equal(r.input(orderBox(lowest)).disabled,true);
    cancel(lowest);
    assert.ok(r.item.buyPlan.buys[lowest],'범위 안 더 높은 기록이 있으면 막는다');
    assert.equal(r.input(orderBox(highest)).disabled,false);
    assert.equal(r.input(orderBox(olderLow)).disabled,false);
    cancel(olderLow);
    assert.equal(r.item.buyPlan.buys[olderLow],undefined);
    cancel(highest);
    assert.equal(r.item.buyPlan.buys[highest],undefined);
    assert.ok(r.item.buyPlan.buys[olderHigh],'옛 체결은 별도 취소 전까지 저장 그대로');
    cancel(lowest);
    assert.equal(r.item.buyPlan.buys[lowest],undefined);
  }
});


test('돌파 카드와 편집 창은 지난 회차 안내에 현재 범위를 명시한다',()=>{
  const r=orderLadderFixture({seed(_doc,item){
    item.buyPlan.lines.startLine='25일선';
    item.buyPlan.buys={
      '25일선:1':{price:12000,shares:1,plannedShares:1,actual:1.2},
      '25선:0':{price:20000,shares:1,plannedShares:1,actual:2}
    };
  }});
  const notice=/현재 범위의 최고 체결 기준가 이하/;
  assert.match(r.html(),notice);
  r.edit();
  assert.match(r.element('lineResult').innerHTML,notice);
});

test('가격 확인 저장 잠금 대기 중 다른 화면이 바꾼 회차는 옛 버튼으로 확정하지 않는다',async()=>{
  let held=false,release;const writes=[];
  const r=asyncCompletionSetup({locks:{request(_name,_options,run){
    return held?new Promise(resolve=>{release=()=>resolve(run({}));}):Promise.resolve().then(()=>run({}));
  }},snapshotWrites:(key,value)=>{if(key===completionAssetKey)writes.push(JSON.parse(value));}});
  const quantity=r.input('[data-purchase-shares][data-stage="0"]');
  quantity.value='2';assert.equal(await quantity.onchange(),true);
  assert.equal(snapshotStage(r.store.doc,0).execPending,true);
  writes.length=0;held=true;
  const saved=r.input('[data-purchase-exec-confirm]').onclick();
  await flushedCompletion();assert.equal(typeof release,'function');
  const latest=JSON.parse(r.storage.get(completionAssetKey));
  snapshotStage(latest,0).execPrice=109; // 다른 기기의 새 기록으로 저장 후보를 교체
  r.storage.set(completionAssetKey,JSON.stringify(latest));
  held=false;release();
  assert.equal(await saved,false);
  assert.ok(writes.every(doc=>snapshotStage(doc,0).execPending===true&&snapshotStage(doc,0).execPrice===109),'기존 흡수 보존 외에 확인 쓰기는 없어야 함');
  assert.equal(snapshotStage(r.store.doc,0).execPending,true);
  assert.equal(snapshotStage(r.store.doc,0).execPrice,109);
  assert.equal(r.inputs('[data-purchase-exec-confirm]').length,1);
});

test('비동기 체결가 blur 뒤 가격 확인 버튼은 사라진 동작을 다시 실행하지 않는다',async()=>{
  let writes=0;
  const r=asyncCompletionSetup({snapshotWrites:key=>{if(key===completionAssetKey)writes++;}});
  const qty=r.input('[data-purchase-shares]');qty.value='2';assert.equal(await qty.onchange(),true);
  writes=0;
  const price=r.input('[data-purchase-exec]');price.focus();price.value='104.25';
  price.blur=()=>{r.ctx.document.activeElement=r.ctx.document.body;price.onchange();};
  await tapCompletionAction(r.input('[data-purchase-exec-confirm]'));
  assert.equal(writes,1);
  assert.equal(snapshotStage(r.store.doc,0).execPrice,104.25);
  assert.equal(Object.hasOwn(snapshotStage(r.store.doc,0),'execPending'),false);
});

test('이탈용 분할매수 메모 판정은 다른 카드를 열어도 초안을 지키고 원복·저장·취소면 푼다',()=>{
  const r=setup({manual:true,seed:(doc,item)=>{
    item.buyPlan.note='저장된 메모';
    doc.allocation.groups[0].items.push({...structuredClone(item),id:'second',ticker:'222222'});
  }});
  const js=expr=>vm.runInContext(expr,r.ctx);
  const pending=()=>js('purchasePlanner.hasUnpersistedMemo()');
  const write=value=>{const field=r.element('purchaseMemo');field.value=value;field.oninput();};
  const choose=id=>{js(`purchasePlanner.select(${JSON.stringify(id)})`);r.render();};
  const open=()=>{if(!/id="purchaseAccountDrawer">/.test(r.html()))r.element('purchaseAccountToggle').onclick();r.element('purchaseMemoEdit').onclick();};
  assert.equal(pending(),false);
  open();write('남겨 둔 첫 카드 초안');assert.equal(pending(),true);
  choose('second');assert.equal(pending(),true,'열린 화면에 입력칸이 없어도 초안은 남아 있다');
  choose('a');assert.match(r.html(),/남겨 둔 첫 카드 초안/);
  write('저장된 메모');assert.equal(pending(),false);
  write('취소할 초안');r.element('purchaseMemoCancel').onclick();assert.equal(pending(),false);
  open();write('새로 저장할 메모');r.element('savePurchaseNote').onclick();
  assert.equal(r.item.buyPlan.note,'새로 저장할 메모');assert.equal(pending(),false);
});

const linkAssetKey='etf-planner-assets-v1';
function purchaseLinkPage({mode='breakout', candidate={}, extras=[], setupOptions={}, quoteKind='국내'}={}){
  const r=setup({realStore:true,cachedPrices:true,...(mode==='manual'?{manual:true}:{wait:mode==='wait'?'25선':null}),...setupOptions,
    fixturePrices:{'333333':{kind:quoteKind,close:20000,asOf:'2026-01-02'},'222222':{kind:'국내',close:25000,asOf:'2026-01-02'}},
    seed:(d,item)=>{
      item.target=25;
      d.allocation.groups.push({id:'other',name:'가상 계좌',items:[
        {id:'b',name:'연결 후보',ticker:'333333',shares:2,base:15000,target:10,note:'예시 메모',...candidate},...extras]});
    }});
  const form=r.element('purchaseLinkForm'), dialog=r.element('purchaseLinkDialog'), submit=r.element('purchaseLinkSubmit');
  return {...r,linkForm:form,dialog,save:()=>form.onsubmit({preventDefault(){}}),
    open:()=>{r.element('purchaseAccountAdd').onclick();r.element('purchaseAccountLinkOpen').onclick();assert.equal(dialog.open,true);},
    select:(id='b')=>{form.item.value=id;form.item.onchange();},
    candidate:()=>r.store.doc.allocation.groups[1].items.find(x=>x.id==='b'),
    preview:()=>r.element('purchaseLinkPreview').innerHTML, submit,
    stored:()=>r.storage.get(linkAssetKey)};
}

for(const mode of ['breakout','manual','wait'])test(`기존 항목 연결: ${mode} 카드에서 연결·취소하고 계좌 합계가 2개가 된다`,async()=>{
  const r=purchaseLinkPage({mode,candidate:{ticker:'BBB',tradeTicker:'333333',averagePrice:18000}}), before=r.stored();
  assert.deepEqual(Array.from(r.summary().rows,r=>r.it.id),['a']);
  r.open();r.select();assert.match(r.preview(),/전체 계좌 2개.*목표 35%/);
  r.element('purchaseLinkCancel').onclick();assert.equal(r.stored(),before);
  r.open();r.select();assert.equal(await r.save(),true);assert.equal(r.dialog.open,false);
  assert.deepEqual(Array.from(r.summary().rows,r=>r.it.id),['a','b']);
  assert.equal(r.candidate().ticker,'111111');
  assert.equal(r.candidate().tradeTicker,'333333');
  assert.equal(r.candidate().averagePrice,18000);
  if(mode==='breakout')assert.equal(r.store.doc.allocation.groups[0].items[0].buyPlan.lines.budget,21,'35만원 목표 − 14만원 평가액');
  if(mode!=='wait'){
    if(mode==='breakout')r.element('purchaseAccountSort').onclick?.();
    const up=r.inputs('[data-purchase-priority]').find(x=>x.dataset.purchasePriority==='b'&&x.dataset.purchaseDirection==='-1'&&!x.disabled);
    assert.ok(up);up.onclick();
    const next=r.input(mode==='manual'?'[data-purchase-done][data-stage="0"]':'[data-purchase-buy][data-key="end"]');
    assert.ok(next);next.checked=true;await next.onchange();
    assert.equal(r.store.doc.allocation.groups[0].items[0].shares,10);
    assert.ok(r.candidate().shares>2);
  }
});

test('기존 항목 연결: 실제 코드가 없던 금액 종목의 거래 코드·평가액·기준가를 보존하고 수동 시세를 정리한다',async()=>{
  const r=purchaseLinkPage({candidate:{shares:undefined,amount:3,tradePrice:25000,tradePriceAt:'2026-01-01T00:00:00Z'}}), value=r.valuation('b');
  r.open();r.select();assert.equal(await r.save(),true);
  assert.equal(r.candidate().tradeTicker,'333333');assert.equal(r.candidate().base,15000);
  assert.equal(r.candidate().amount,3);assert.equal(r.candidate().note,'예시 메모');assert.equal(r.valuation('b'),value);
  assert.equal(Object.hasOwn(r.candidate(),'tradePrice'),false);assert.equal(Object.hasOwn(r.candidate(),'tradePriceAt'),false);
});

for(const [name,options,reason] of [
  ['별도 계획',{candidate:{buyPlan:{stages:[{id:'else',price:1000}]}}},/분할매수 계획 있음/],
  ['이전 연결에 다른 계획',{extras:[{id:'c',ticker:'333333',buyPlan:{stages:[{id:'else',price:1000}]}}]},/다른 계획과 겹침/],
  ['기존 연결의 기준 코드만 공유',{candidate:{ticker:'BBB',tradeTicker:'333333'},extras:[{id:'c',ticker:'BBB',buyPlan:{stages:[{id:'else',price:1000}]}}]},/다른 계획과 겹침/],
  ['새 연결에 다른 계획',{extras:[{id:'c',ticker:'222222',buyPlan:{stages:[{id:'else',price:1000}]}}],setupOptions:{tracking:true}},/다른 계획과 겹침/],
  ['코드 없음',{candidate:{ticker:''}},/코드 없음/],
  ['지원하지 않는 코드',{candidate:{ticker:'BTC-USD'}},/지원하지 않는 코드/],
  ['중복 ID',{extras:[{id:'b',ticker:'444444'}]},/ID 확인 필요/],
  ['빈 ID',{candidate:{id:''}},/ID 확인 필요/],
  ['평가액 차이',{quoteKind:'지수'},/평가액 달라짐/]
])test(`기존 항목 연결 거부: ${name}`,async()=>{
  const r=purchaseLinkPage(options),before=r.stored();r.open();
  assert.match(r.linkForm.item.innerHTML,new RegExp(`<option value="[^"]*" disabled>[^<]*${reason.source}`));
  r.select();assert.equal(r.submit.disabled,true);await r.save();assert.equal(r.stored(),before);
});

for(const change of ['edit','delete'])test(`기존 항목 연결: 미리보기 뒤 다른 탭 ${change} 뒤 첫 저장 보류, 재확인 후 적용`,async()=>{
  const r=purchaseLinkPage();r.open();r.select();
  const other=JSON.parse(r.stored()),items=other.allocation.groups[1].items;
  if(change==='edit')items[0].note='다른 탭 메모';else items.pop();
  const remote=JSON.stringify(other);r.storage.set(linkAssetKey,remote);
  await r.save();assert.equal(r.stored(),remote);assert.equal(r.dialog.open,true);
  assert.match(r.alerts.at(-1),/동기화로 연결 내용이 바뀌었습니다/);
  if(change==='edit'){
    assert.equal(await r.save(),true);assert.equal(r.candidate().note,'다른 탭 메모');
  }else assert.equal(r.submit.disabled,true);
});

test('기존 항목 연결: 실제 체결 ETF는 그대로 두고 분할매도와 재매수 연결 변경을 표시한다',()=>{
  const r=purchaseLinkPage({candidate:{ticker:'BBB',tradeTicker:'333333'}});
  r.ctx.state.plans=[{ticker:'BBB',title:'가상 매도'},{ticker:'111111',title:'새로운 매도'},{ticker:'333333',title:'유지하는 매도'}];
  r.ctx.state.rebuy={items:[{ticker:'BBB',name:'가상 재매수'}]};
  r.open();r.select();
  assert.match(r.preview(),/가상 매도.*연결이 끊깁니다/);
  assert.match(r.preview(),/가상 재매수.*연결이 끊깁니다/);
  assert.match(r.preview(),/새로운 매도.*연결됩니다/);
  assert.doesNotMatch(r.preview(),/유지하는 매도/);
});

test('기존 항목 연결: 기기 쓰기 실패 시 원본과 열린 창을 보존하고 재시도할 수 있다',async()=>{
  let fail=true;
  const r=purchaseLinkPage({setupOptions:{snapshotWrites:key=>{if(fail&&key===linkAssetKey)throw Error('test failed write');}}}),before=r.stored();
  r.open();r.select();assert.equal(await r.save(),false);
  assert.equal(r.dialog.open,true);assert.equal(r.stored(),before);assert.equal(r.candidate().ticker,'333333');
  assert.match(r.alerts.at(-1),/연결을 저장하지 못했습니다/);
  fail=false;assert.equal(await r.save(),true);assert.equal(r.candidate().ticker,'111111');
});

test('기기 접기: 실제 매수 회차/계좌 핸들러 → 새 읽기 → 불가능해진 회차 접기 초기화',()=>{
  const foldStorage={},opts={manual:true,foldStorage};
  let r=setup(opts);
  const fold=()=>r.input('[data-purchase-fold]');
  const accounts=()=>r.element('purchaseAccountToggle');
  r.change('[data-purchase-done]',true);r.input('[data-purchase-exec-confirm]').onclick();
  const plan=JSON.stringify(r.item.buyPlan);
  assert.equal(fold().getAttribute('aria-expanded'),'false');
  assert.equal(accounts().getAttribute('aria-expanded'),'false');
  accounts().onclick();
  fold().querySelector=()=>({});fold().onclick();
  assert.equal(JSON.stringify(r.item.buyPlan),plan);
  const seed=(_doc,item)=>{item.buyPlan=JSON.parse(plan);};
  r=setup({...opts,seed});
  assert.equal(fold().getAttribute('aria-expanded'),'true');
  assert.equal(accounts().getAttribute('aria-expanded'),'true');
  const empty=setup(opts);
  assert.equal(empty.input('[data-purchase-fold]').disabled,true);
  r=setup({...opts,seed});
  assert.equal(fold().getAttribute('aria-expanded'),'false');
  assert.equal(accounts().getAttribute('aria-expanded'),'true');
});

test('기기 접기: 대표 계좌 삭제로 계획을 옮긴 뒤 같은 기기에서 다시 열기',()=>{
  const foldStorage={},r=setup({foldStorage});
  r.doc.allocation.groups[0].items.push({id:'b',name:'가상 계좌',ticker:r.item.ticker,shares:0});r.render();
  r.element('purchaseAccountToggle').onclick();r.element('purchaseAccountDeleteToggle').onclick();r.ctx.confirm=()=>true;
  r.inputs('[data-purchase-account-delete]').find(x=>x.dataset.purchaseAccountDelete==='a').onclick();
  const keys=JSON.parse(foldStorage.raw);
  assert.equal(keys['purchase.accounts.a'],undefined);
  assert.equal(keys['purchase.accounts.b'],true);
  const n=setup({foldStorage,seed:(doc)=>{doc.allocation.groups[0].items=JSON.parse(JSON.stringify(r.doc.allocation.groups[0].items));}});
  assert.equal(n.element('purchaseAccountToggle').getAttribute('aria-expanded'),'true');
});

test('기기 접기: 실제 자산 쓰기에 실패하면 대표 계좌의 접기 키를 이동하거나 지우지 않는다',()=>{
  const foldStorage={},r=setup({foldStorage,realStore:true,seed:(_doc,item)=>{item.buyPlan.lines.budget=10;}});
  r.doc.allocation.groups[0].items.push({id:'b',name:'가상 계좌',ticker:r.item.ticker,shares:0});
  r.store.saveSection('allocation');r.render();
  r.element('purchaseAccountToggle').onclick();r.element('purchaseAccountDeleteToggle').onclick();r.ctx.confirm=()=>true;
  const original=r.ctx.localStorage.setItem;
  const before=r.ctx.localStorage.getItem('etf-planner-assets-v1');
  r.ctx.localStorage.setItem=(key,value)=>{if(key==='etf-planner-assets-v1')throw Error('quota');return original(key,value);};
  r.inputs('[data-purchase-account-delete]').find(x=>x.dataset.purchaseAccountDelete==='a').onclick();
  assert.equal(r.ctx.localStorage.getItem('etf-planner-assets-v1'),before);
  assert.equal(r.store.localSaveFailed,true);
  const keys=JSON.parse(foldStorage.raw);
  assert.equal(keys['purchase.accounts.a'],true);
  assert.equal(keys['purchase.accounts.b'],undefined);
});

test("목표 비중을 고친 뒤 첫 평단알림 터치로 입력과 설정을 모두 저장한다",async()=>{
  const r=setup({realStore:true,manual:true,interactiveFocus:true,seed:(_,it)=>{
    it.averagePrice=10000;it.buyPlan.stages[0].done=true;
  }});
  r.ctx.crypto=require("node:crypto").webcrypto;
  const input=r.input("[data-purchase-target]"),button=r.input("[data-purchase-avg-drop]");
  input.value="25";r.ctx.document.activeElement=input;
  input.blur=()=>{r.ctx.document.activeElement=null;input.onchange();};
  let prevented=false;
  button.onpointerdown({button:0,preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  await button.onclick();
  const item=JSON.parse(r.storage.get("etf-planner-assets-v1")).allocation.groups[0].items[0];
  assert.equal(item.target,25);
  assert.equal(item.buyPlan.avgDrop.enabled,true);
  assert.equal(r.input("[data-purchase-avg-drop]").getAttribute("aria-checked"),"true");
});

const savedPurchaseRow=(r,id='a')=>{
  const button=r.html().split('<button class="plan-item').slice(1).map(part=>part.split('</button>')[0])
    .find(part=>part.includes(`data-purchase-select="${id}"`));
  assert.ok(button,`저장된 계획 행: ${id}`);
  const [,tone,label,unit]=button.match(/<span class="plan-count([^"]*)">([^<]+)(<span class="plan-unit">회<\/span>)?/);
  const title=button.match(/ title="([^"]*)"/)[1];
  assert.ok(title.endsWith(` · ${label}${unit?'회 완료':''}`),title);
  return {label,unit:!!unit,due:tone===' due',bar:button.match(/<span class="plan-bar"><i style="width:(\d+)%"/)?.[1]};
};

test('저장된 계획 목표 비중: 직접 입력·돌파 완료의 미달/동일/초과와 갱신',()=>{
  for(const manual of [true,false]){
    const r=setup({manual,legacy:!manual});
    if(manual)Object.assign(r.item.buyPlan.stages[0],{done:true,actual:8});
    const expectedRounds={label:'1/1',unit:true,due:false,bar:'100'};
    for(const [target,shares,met] of [[20,19,false],[19,19,true],[18,19,true],[19,18.998,false]]){
      r.item.target=target;r.item.shares=shares;r.render();
      const before=JSON.stringify(r.doc), rules=JSON.stringify(r.rules());
      assert.deepEqual(savedPurchaseRow(r),met?{label:'목표 도달',unit:false,due:false,bar:'100'}:expectedRounds);
      r.render();
      assert.equal(JSON.stringify(r.doc),before);
      assert.equal(JSON.stringify(r.rules()),rules);
    }
    r.item.target=15;r.item.shares=19;r.render();assert.equal(savedPurchaseRow(r).label,'목표 도달');
    delete r.item.target;r.render();assert.deepEqual(savedPurchaseRow(r),expectedRounds);
    r.item.target=0;r.render();assert.equal(savedPurchaseRow(r).label,'목표 도달');
    r.item.shares=0;delete r.doc.allocation.total;r.render();assert.deepEqual(savedPurchaseRow(r),expectedRounds);
    r.doc.allocation.total=1000;r.item.shares=290;r.item.target=29;r.render();
    assert.equal(savedPurchaseRow(r).label,'목표 도달','환산 오차 허용');
  }
});

test('저장된 계획 목표 비중: 실제 회차 진행/부분/취소, 무회차와 매수대기 우선',()=>{
  const r=setup({manual:true});
  r.item.target=5;
  const stage=r.item.buyPlan.stages[0];
  r.render();assert.deepEqual(savedPurchaseRow(r),{label:'0/1',unit:true,due:false,bar:'0'});
  r.change('[data-purchase-shares][data-stage="0"]',1);
  assert.ok(r.item.buyPlan.stages[0].partial);
  assert.equal(savedPurchaseRow(r).label,'0/1');
  Object.assign(r.item.buyPlan.stages[0],{done:true,shares:8,actual:8});delete r.item.buyPlan.stages[0].partial;
  r.render();assert.equal(savedPurchaseRow(r).label,'목표 도달');
  r.item.buyPlan.stages[0]={...stage,done:false};r.render();assert.equal(savedPurchaseRow(r).label,'0/1');
  r.item.buyPlan.stages=[];
  r.render();assert.deepEqual(savedPurchaseRow(r),{label:'목표 도달',unit:false,due:false,bar:'0'});
  r.item.target=50;r.render();assert.equal(savedPurchaseRow(r).label,'시세 대기');

  const line=setup({end:null,budget:0});
  line.item.target=50;line.render();assert.equal(savedPurchaseRow(line).label,'예산 대기');
  line.item.buyPlan.lines.budget=8.9;line.render();assert.equal(savedPurchaseRow(line).label,'시세 대기');
  delete line.item.target;line.item.buyPlan.lines.target=5;line.render();
  assert.equal(savedPurchaseRow(line).label,'목표 도달','옛 계획 목표');

  const wait=setup({wait:'25선',ma:{'25선':9800}});
  wait.item.target=0;wait.render();
  assert.deepEqual(savedPurchaseRow(wait),{label:'대기',unit:false,due:false,bar:undefined});
  wait.prices.stocks['111111'].close=9800;wait.render();
  assert.deepEqual(savedPurchaseRow(wait),{label:'도달',unit:false,due:true,bar:undefined});
  delete wait.prices.stocks['111111'].ma;wait.render();
  assert.deepEqual(savedPurchaseRow(wait),{label:'시세 대기',unit:false,due:false,bar:undefined});
});

test('저장된 계획 목표 비중: 연결 종목 산정과 선택·검색·시세 갱신은 행별 독립',()=>{
  const r=setup({manual:true,tracking:true});
  r.item.target=8;r.item.section='묶음';
  Object.assign(r.item.buyPlan.stages[0],{done:true,actual:8});
  const donePlan=()=>({stages:[{id:'done',price:10000,amount:1,shares:1,done:true,actual:1}]});
  const linked={id:'linked',name:'연결 매수 종목',ticker:'222222',shares:10,target:11,section:'묶음'};
  const other={id:'other',name:r.item.name,ticker:'333333',amount:1,target:12,buyPlan:donePlan()};
  const wait={id:'wait',name:'대기 비교군',ticker:'444444',amount:10,target:0,buyPlan:{wait:{line:'25선'}}};
  const open={id:'open',name:'진행 비교군',ticker:'555555',amount:10,target:0,buyPlan:{stages:[{id:'open',price:10000,amount:1,shares:1}]}};
  r.doc.allocation.groups.push({id:'other-group',name:'비교 계좌',items:[linked,other,wait,open]});
  r.render();
  const labels=()=>['a','other','wait','open'].map(id=>savedPurchaseRow(r,id).label);
  assert.equal(r.summary().rows.length,2,'두 코드가 겹쳐도 계좌별 한 번만 포함');
  assert.deepEqual(labels(),['목표 도달','1/1','시세 대기','0/1']);
  const search=r.element('purchasePlanSearch');r.type(search,'비교군');
  assert.deepEqual(labels(),['목표 도달','1/1','시세 대기','0/1']);
  r.inputs('[data-purchase-select]').find(button=>button.dataset.purchaseSelect==='other').onclick();
  assert.deepEqual(labels(),['목표 도달','1/1','시세 대기','0/1']);
  r.prices.stocks['222222'].close=8000;r.render();
  assert.deepEqual(labels(),['1/1','1/1','시세 대기','0/1']);
  delete linked.target;delete r.item.target;
  r.doc.allocation.groups[0].sections=[{name:'묶음',target:8}];
  r.doc.allocation.groups[1].sections=[{name:'묶음',target:7}];
  r.render();
  assert.equal(r.summary().scope,'section');
  assert.equal(savedPurchaseRow(r).label,'목표 도달');
});

test('모바일 추종 ETF 달러 가격의 실제 터치만 수량 입력 보정을 취소한다',()=>{
  const r=setup({currency:'USD',tracking:true,trackingPrice:400,fx:1350,price:10500,
    ma:{'125개월선':10862.19},names:['125개월선'],end:11000,budget:990000});
  assert.match(r.html(),/\$10,?862\.19/);
  assert.match(r.html(),/12,375,000주/);
  const qty=r.inputs('[data-purchase-buy-shares]').find(x=>!x.disabled);
  assert.equal(typeof qty?.ontouchend,'function');
  const rawPriceHit={},rawQtyHit={};
  let actualHit=rawPriceHit,mobile=true,conversion=true,hits=0,cancels=0;
  const price={contains:hit=>hit===rawPriceHit};
  qty.closest=sel=>sel==='.purchase-row'?{querySelector:sel=>{
    assert.equal(sel,'.stage-price:has(>.krw)');return conversion?price:null;
  }}:null;
  r.ctx.matchMedia=sel=>{assert.equal(sel,'(max-width:700px)');return {matches:mobile};};
  r.ctx.document.elementFromPoint=(x,y)=>{assert.deepEqual([x,y],[185,660]);hits++;return actualHit;};
  const touch=(overrides={})=>qty.ontouchend({cancelable:true,touches:[],changedTouches:[{clientX:185,clientY:660}],
    preventDefault:()=>cancels++,...overrides});
  touch();assert.deepEqual([hits,cancels],[1,1],'보정된 수량 타깃보다 실제 가격 터치 좌표를 우선');
  actualHit=rawQtyHit;touch();assert.deepEqual([hits,cancels],[2,1],'수량 직접 터치는 유지');
  actualHit=rawPriceHit;mobile=false;touch();assert.deepEqual([hits,cancels],[2,1]);
  mobile=true;conversion=false;touch();assert.deepEqual([hits,cancels],[2,1]);
  conversion=true;touch({touches:[{}]});touch({changedTouches:[{},{}]});touch({cancelable:false});
  assert.deepEqual([hits,cancels],[2,1],'멀티터치와 취소 불가 제스처는 건드리지 않음');
});

test('모바일 달러 가격 탭은 기존 편집을 저장하되 보정된 수량 칸은 열지 않는다',async()=>{
  for(const field of ['수량','목표 비중']){
    const r=setup({currency:'USD',tracking:true,trackingPrice:400,fx:1350,price:10500,
      ma:{'125개월선':10862.19},names:['125개월선'],end:11000.99,budget:990000,realStore:true,cachedPrices:true,interactiveFocus:true});
    const [first,goal]=r.inputs('[data-purchase-buy-shares]');
    const edit=field==='수량'?first:r.input('[data-purchase-target]');
    const priceNode={},qtyNode={};
    let rawHit=qtyNode,blurCount=0,prevented=0,result;
    const stored=()=>JSON.parse(r.storage.get('etf-planner-assets-v1')).allocation.groups[0].items[0];
    const value=field==='수량'?'1':'33';
    const saved=it=>field==='수량'?it.buyPlan.buys?.['125개월선:0']?.shares:it.target;
    r.ctx.matchMedia=()=>({matches:true});
    r.ctx.document.elementFromPoint=()=>rawHit;
    goal.closest=sel=>sel==='.purchase-row'?{querySelector:()=>({contains:hit=>hit===priceNode})}:null;
    edit.focus();edit.value=value;
    edit.blur=()=>{blurCount++;assert.equal(prevented,1,'저장은 보정 클릭을 취소한 뒤');r.ctx.document.activeElement=null;result=edit.onchange();};
    const end=()=>goal.ontouchend({cancelable:true,touches:[],changedTouches:[{clientX:185,clientY:660}],preventDefault:()=>prevented++});
    end();assert.equal(blurCount,0,'수량 쪽 직접 터치는 별도 경로');
    assert.notEqual(saved(stored()),Number(value));
    goal.onpointerdown({button:0,preventDefault(){}});
    rawHit=priceNode;end();
    await result;
    assert.equal(saved(stored()),Number(value),field+' 변경값을 실제 저장 경로로 한 번 확정');
    goal.onclick();
    assert.equal(blurCount,1);assert.equal(prevented,1);
    assert.equal(r.ctx.document.activeElement,null,'보정된 수량 칸으로 포커스하지 않음');
  }
});

function keyboardPurchaseSetup({fail=false,bitcoin=false}={}){
  let held=false,resume;
  const key='etf-planner-assets-v1',timers=[];
  const r=setup({realStore:true,cachedPrices:true,interactiveFocus:true,bitcoin,price:9400,end:16000,ma:{'25선':10000,'32일선':13000},
    budget:40,names:['25선','32일선'],snapshotWrites(name){if(name===key&&(typeof fail==='function'?fail():fail))throw Error('synthetic write failure');},locks:{
      request(_name,options,fn){
        if(!held)return Promise.resolve().then(()=>fn({}));
        if(options.ifAvailable)return Promise.resolve().then(()=>fn(null));
        return new Promise(resolve=>{resume=()=>resolve(fn({}));});
      }
    }});
  const {document}=r.ctx,focusin=[],find=document.querySelector.bind(document);
  document.querySelector=sel=>sel==='dialog[open]'
    ?['purchaseDialog','linkDialog'].map(id=>r.element(id)).find(dialog=>dialog.open):find(sel);
  const listen=document.addEventListener.bind(document);
  document.addEventListener=(type,fn,options)=>{if(type==='focusin')focusin.push(fn);listen(type,fn,options);};
  const nativeFocus=(x,relatedTarget)=>{
    document.activeElement=x;
    for(const fn of focusin)fn({type:'focusin',target:x,relatedTarget});
  };
  const table={querySelectorAll:sel=>document.querySelectorAll(sel),contains:x=>r.element('buysView').contains(x)};
  const query=document.querySelectorAll.bind(document);
  document.querySelectorAll=sel=>query(sel).map(x=>{
    if(x.dataset.purchaseShares===undefined&&x.dataset.purchaseBuyShares===undefined&&x.dataset.purchaseExec===undefined)return x;
    if(!x.getClientRects){
      x.tabIndex=0;x.getClientRects=()=>x.hiddenForTest?[]:[{}];
      x.closest=sel=>sel==='#purchaseTable.btc'?bitcoin?table:null:sel==='#purchaseTable:not(.btc)'&&!bitcoin?table:null;
      x.focus=opts=>{x.focuses=(x.focuses||0)+1;x.focusOptions=opts;document.activeElement=x;};
      x.select=()=>{x.selectedValue=x.value;};
    }
    return x;
  });
  r.ctx.setTimeout=(fn,delay)=>{if(!delay)timers.push(fn);return 1;};
  r.initialize();
  const fields=()=>r.inputs('[data-purchase-buy-shares]'),same=k=>fields().find(x=>x.dataset.key===k);
  const stored=()=>JSON.parse(r.storage.get(key)).allocation.groups[0].items[0];
  const qty=k=>stored().buyPlan.buys?.[k]?.shares;
  const settle=async()=>{await new Promise(resolve=>setImmediate(resolve));while(timers.length)timers.shift()();};
  function tab(field,{value=1,shiftKey=false,isComposing=false,changed=true,native=null}={}){
    field.focus();
    if(changed)field.value=String(value);
    const e={key:'Tab',shiftKey,isComposing,preventDefault(){assert.fail('Tab 기본 동작을 막지 않는다');}};
    r.dispatch('keydown');field.onkeydown?.(e);
    if(native)nativeFocus(native,field);else document.activeElement=document.body;
    return changed?field.onchange():undefined;
  }
  return {r,document,fields,same,stored,qty,settle,tab,nativeFocus,hold(){held=true;},release(){held=false;assert.equal(typeof resume,'function');resume();},setExternalTarget(){const x=JSON.parse(r.storage.get(key));x.allocation.groups[0].items[0].target=19;r.storage.set(key,JSON.stringify(x));}};
}

test('돌파 회차 수량 저장 후 Tab·Shift+Tab은 같은 키의 새 입력을 한 번만 포커스한다',async()=>{
  const k=keyboardPurchaseSetup(),[first,next]=k.fields(),a=first.dataset.key,b=next.dataset.key;
  const saving=k.tab(first);assert.equal(k.qty(a),undefined);assert.equal(k.document.activeElement,k.document.body);
  assert.equal(await saving,true);const live=k.same(b);assert.notEqual(live,next);
  const rendered=k.r.htmlWrites();await k.settle();
  assert.equal(k.qty(a),1);assert.equal(k.document.activeElement,live);assert.equal(live.focuses,1);assert.equal(live.focusOptions.preventScroll,true);
  assert.equal(k.r.htmlWrites(),rendered,'포커스를 위해 추가로 그리지 않는다');
  const prev=k.same(a);assert.equal(await k.tab(live,{shiftKey:true}),true);await k.settle();
  assert.equal(k.qty(b),1);assert.notEqual(k.same(a),prev);assert.equal(k.document.activeElement,k.same(a));assert.equal(k.same(a).focuses,1);
});

test('회차 Tab 저장 실패 때는 목적 입력을 포커스하지 않는다',async()=>{
  const k=keyboardPurchaseSetup({fail:true}),[first,next]=k.fields();
  assert.equal(await k.tab(first),false);await k.settle();
  assert.equal(k.qty(first.dataset.key),undefined);assert.equal(k.document.activeElement,k.document.body);
  assert.equal(next.focuses,undefined,'저장 성공 확인 전 옛 입력을 포커스하지 않음');
});

for(const reason of ['다른 탭 기록','새 포커스','포인터 조작','모달','다른 탭 화면','목적지 비활성'])test(`회차 Tab 저장 대기 뒤 ${reason}이면 포커스를 되찾지 않는다`,async()=>{
  const k=keyboardPurchaseSetup(),[first,next]=k.fields(),key=next.dataset.key;
  k.hold();const saving=k.tab(first);await k.settle();
  assert.equal(k.document.activeElement,k.document.body);assert.equal(next.focuses,undefined);
  assert.equal(k.qty(first.dataset.key),undefined);
  const other=k.r.element('purchaseSaveStatus');
  if(reason==='다른 탭 기록')k.setExternalTarget();
  if(reason==='새 포커스')other.focus();
  if(reason==='포인터 조작')k.r.dispatch('pointerdown');
  if(reason==='모달')k.r.element('purchaseDialog').showModal();
  if(reason==='다른 탭 화면')k.r.ctx.state.tab='plans';
  k.release();
  assert.equal(await saving,reason!=='다른 탭 기록');
  if(reason==='목적지 비활성')k.same(key).disabled=true;
  await k.settle();
  if(reason==='다른 탭 기록'){assert.equal(k.stored().target,19);assert.equal(k.qty(first.dataset.key),undefined);}
  assert.equal(k.document.activeElement,reason==='새 포커스'?other:k.document.body);
});

for(const mode of ['목적지 없음','값 그대로','한글 조합','BTC'])test(`회차 Tab: ${mode}이면 원래 순서를 건드리지 않는다`,async()=>{
  const k=keyboardPurchaseSetup({bitcoin:mode==='BTC'}),fields=k.fields();
  const field=mode==='목적지 없음'?fields.at(-1):fields[0];
  const saved=k.tab(field,{changed:mode!=='값 그대로',isComposing:mode==='한글 조합'});
  await saved;await k.settle();
  assert.equal(k.document.activeElement,k.document.body,'새 포커스를 만들지 않음');
});

for(const reason of ['계획 변경','중복 ID','목적지 숨김'])test(`회차 Tab 저장 성공 직후라도 ${reason}이면 포커스를 복구하지 않는다`,async()=>{
  const k=keyboardPurchaseSetup(),[first,next]=k.fields(),key=next.dataset.key;
  assert.equal(await k.tab(first),true);assert.equal(k.qty(first.dataset.key),1);
  const items=k.r.store.doc.allocation.groups[0].items;
  if(reason==='계획 변경')items[0].buyPlan.note='동시에 변경된 합성 계획';
  if(reason==='중복 ID')items.push(structuredClone(items[0]));
  if(reason==='목적지 숨김')k.same(key).hiddenForTest=true;
  await k.settle();assert.equal(k.document.activeElement,k.document.body);
});

test('복구한 수량은 바로 다음 숫자로 교체하고 원장과 보유에도 그 수량만 더한다',async()=>{
  const k=keyboardPurchaseSetup(),[a,b]=k.fields(),initial=k.stored().shares;
  await k.tab(a);await k.settle();
  const next=k.same(b.dataset.key);
  assert.equal(k.document.activeElement,next);
  assert.equal(next.selectedValue,next.value,'숫자 입력 전 기존 수량 전체를 선택');
  const typed=next.selectedValue===next.value?'1':'1'+next.value;
  assert.equal(await k.tab(next,{value:typed}),true);await k.settle();
  assert.equal(k.qty(b.dataset.key),1);
  const allocation=JSON.parse(k.r.storage.get('etf-planner-assets-v1')).allocation;
  assert.equal(allocation.trades['buy:a:'+b.dataset.key].qty,1);
  assert.equal(k.stored().shares,initial+2);
});

test('Shift+Tab으로 복구한 체결가는 기존 값과 이어 붙지 않는다',async()=>{
  const k=keyboardPurchaseSetup(),[first]=k.fields(),key=first.dataset.key;
  assert.equal(await k.tab(first),true);await k.settle();
  assert.equal(await k.tab(k.same(key),{value:2,shiftKey:true}),true);await k.settle();
  const price=k.r.inputs('[data-purchase-exec]').find(x=>x.dataset.key===key);
  assert.equal(k.document.activeElement,price);
  assert.equal(price.selectedValue,price.value,'숫자 입력 전 기존 체결가 전체를 선택');
  assert.equal(await k.tab(price,{value:price.selectedValue===price.value?'11200':'11200'+price.value}),true);
  assert.equal(k.stored().buyPlan.buys[key].execPrice,11200);
  const allocation=JSON.parse(k.r.storage.get('etf-planner-assets-v1')).allocation;
  assert.equal(allocation.trades['buy:a:'+key].qty,2);
});

for(const field of ['수량','체결가'])test(`같은 숫자로 표기만 바꾼 ${field} Tab은 저장해도 초점을 복구하지 않는다`,async()=>{
  const k=keyboardPurchaseSetup(),[first]=k.fields(),key=first.dataset.key;
  assert.equal(await k.tab(first),true);await k.settle();
  const input=field==='수량'?k.same(key):k.r.inputs('[data-purchase-exec]').find(x=>x.dataset.key===key);
  assert.equal(await k.tab(input,{value:field==='수량'?'01':input.value+'.0'}),true,'기존 저장 경로는 보존');
  await k.settle();assert.equal(k.document.activeElement,k.document.body);
});

for(const when of ['Tab 전','저장 뒤 타이머 전'])test(`같은 종목의 외부 이름 변경이 ${when}이면 Tab 초점을 복구하지 않는다`,async()=>{
  const k=keyboardPurchaseSetup(),[first]=k.fields(),key='etf-planner-assets-v1';
  const rename=()=>{
    const d=JSON.parse(k.r.storage.get(key));
    d.allocation.groups[0].items[0].name='다른 화면에서 변경한 합성 이름';
    k.r.storage.set(key,JSON.stringify(d));k.r.store.absorbLocal();
  };
  if(when==='Tab 전'){first.focus();rename();}
  assert.equal(await k.tab(first),true); // 이름 변경은 수량 자체의 정정을 막지 않는다.
  if(when==='저장 뒤 타이머 전')rename();
  await k.settle();assert.equal(k.document.activeElement,k.document.body);
  assert.equal(k.stored().name,'다른 화면에서 변경한 합성 이름');
});

test('자기 저장으로 DOM이 남아도 기본 Shift+Tab으로 도착한 체결가를 바로 정정할 수 있다',async()=>{
  const k=keyboardPurchaseSetup(),[first]=k.fields(),key=first.dataset.key;
  await k.tab(first);await k.settle();
  const price=k.r.inputs('[data-purchase-exec]').find(x=>x.dataset.key===key),qty=k.same(key);
  assert.equal(await k.tab(qty,{value:2,shiftKey:true,native:price}),true);
  await k.settle();assert.equal(k.document.activeElement,price);
  assert.equal(await k.tab(price,{value:'11200'}),true);
  assert.equal(k.stored().buyPlan.buys[key].execPrice,11200);
  assert.equal(k.qty(key),2);
});

for(const moved of [false,true])test(`실제 캡처 focusin은 ${moved?'나중 사용자 이동을 취소':'같은 Shift+Tab의 기본 초점만 허용'}한다`,async()=>{
  const k=keyboardPurchaseSetup(),[first]=k.fields(),key=first.dataset.key;
  await k.tab(first);await k.settle();
  const price=k.r.inputs('[data-purchase-exec]').find(x=>x.dataset.key===key),qty=k.same(key);
  const saving=k.tab(qty,{value:2,shiftKey:true,native:price});
  if(moved)k.nativeFocus(k.r.element('purchaseSaveStatus'),price);
  // 다시 그리며 기본 이동으로 얻었던 입력이 제거되는 브라우저 순서.
  k.document.activeElement=k.document.body;
  assert.equal(await saving,true);await k.settle();
  assert.equal(k.document.activeElement,moved?k.document.body:k.r.inputs('[data-purchase-exec]').find(x=>x.dataset.key===key));
});

test('저장 뒤 바뀌지 않은 체결가를 Tab으로 지나 원래 수량 칸에 돌아와도 연속 정정된다',async()=>{
  const k=keyboardPurchaseSetup(),[first]=k.fields(),key=first.dataset.key;
  await k.tab(first);await k.settle();
  const price=k.r.inputs('[data-purchase-exec]').find(x=>x.dataset.key===key),qty=k.same(key);
  assert.equal(await k.tab(qty,{value:2,shiftKey:true,native:price}),true);
  await k.settle();
  k.tab(price,{changed:false,native:qty});await k.settle();
  assert.equal(k.document.activeElement,qty);
  assert.equal(await k.tab(qty,{value:3}),true,'현재 문서의 이전 자기 저장을 바탕으로 정정');
  assert.equal(k.qty(key),3);
});

for(const scenario of ['같은 탭 성공','다른 탭 변경','쓰기 실패'])test(`잠금 해제 전 수량→체결가→수량의 세 정정: ${scenario}`,async()=>{
  let fail=false,writes=0;
  const key='etf-planner-assets-v1',k=keyboardPurchaseSetup({fail:()=>{writes++;return fail;}});
  const [first]=k.fields(),row=first.dataset.key,ledgerKey='buy:a:'+row,holding=k.stored().shares;
  assert.equal(await k.tab(first),true);await k.settle();
  const [qty,after]=k.fields(),price=k.r.inputs('[data-purchase-exec]').find(x=>x.dataset.key===row);
  const before=writes,priceFocuses=price.focuses??0,qtyFocuses=qty.focuses??0;
  k.hold();
  const a=k.tab(qty,{value:2,shiftKey:true,native:price});
  await k.settle(); // 첫 요청이 실제 저장 잠금에서 기다린다.
  assert.equal(k.document.activeElement,price);
  const b=k.tab(price,{value:'11200',native:qty});
  assert.equal(k.document.activeElement,qty);
  const c=k.tab(qty,{value:3,native:after});
  assert.equal(k.document.activeElement,after);
  await k.settle();
  assert.equal(writes,before,'잠금 해제 전에 세 변경이 모두 대기');
  assert.equal(k.qty(row),1);
  if(scenario==='다른 탭 변경')k.setExternalTarget();
  if(scenario==='쓰기 실패')fail=true;
  k.release();
  const success=scenario==='같은 탭 성공';
  assert.deepEqual(await Promise.all([a,b,c]),[success,success,success]);
  await k.settle();
  const allocation=JSON.parse(k.r.storage.get(key)).allocation;
  assert.equal(k.qty(row),success?3:1);
  assert.equal(k.stored().buyPlan.buys[row].execPrice,success?11200:undefined);
  assert.equal(allocation.trades[ledgerKey].qty,success?3:1);
  assert.equal(k.stored().shares,holding+(success?3:1));
  assert.equal(writes-before,success?3:scenario==='쓰기 실패'?1:0);
  if(scenario==='다른 탭 변경')assert.equal(k.stored().target,19);
  assert.equal(price.focuses,priceFocuses+1,'편집을 시작한 포커스 외에 뒤늦게 돌아가지 않음');
  assert.equal(qty.focuses,qtyFocuses+2,'두 수량 편집 외의 초점 이동 없음');
});

for(const [input,same] of [['02',true],['1',false]])test(`잠금 중 재입력: ${same?'저장할 수량과 같은 표기는 이동하지 않음':'화면 최초 수량과 같아도 대기한 저장과 다르면 이동'}`,async()=>{
  const k=keyboardPurchaseSetup(),[first]=k.fields(),row=first.dataset.key;
  assert.equal(await k.tab(first),true);await k.settle();
  const [qty,after]=k.fields(),price=k.r.inputs('[data-purchase-exec]').find(x=>x.dataset.key===row);
  k.hold();
  const a=k.tab(qty,{value:2,shiftKey:true,native:price});
  await k.settle();
  k.tab(price,{changed:false,native:qty});
  const b=k.tab(qty,{value:input,native:after});
  assert.equal(k.qty(row),1,'두 입력 모두 앞서 기록한 값이 바뀌기 전에 끝남');
  k.release();
  assert.deepEqual(await Promise.all([a,b]),[true,true],'같은 숫자 표기의 기존 저장은 유지');
  k.document.activeElement=k.document.body;
  await k.settle();
  assert.equal(k.qty(row),same?2:1);
  assert.equal(k.document.activeElement,same?k.document.body:k.same(after.dataset.key),'화면 최초값 대신 실제 직전 저장 수량으로 판단');
});

for(const reason of ['같은 탭 성공','외부 기록','쓰기 실패'])test(`잠금 대기 중 다음 회차 체크박스를 거쳐 돌아온 체결가: ${reason}`,async()=>{
  let fail=false,writes=0;
  const key='etf-planner-assets-v1',k=keyboardPurchaseSetup({fail:()=>{writes++;return fail;}});
  const [first]=k.fields(),row=first.dataset.key,holding=k.stored().shares;
  assert.equal(await k.tab(first),true);await k.settle();
  const [qty,next]=k.fields(),price=k.r.inputs('[data-purchase-exec]').find(x=>x.dataset.key===row);
  const check=k.r.inputs('[data-purchase-buy]').find(x=>x.dataset.key===next.dataset.key);
  const before=writes,nextFocuses=next.focuses;
  k.hold();
  const a=k.tab(qty,{value:2,native:check});
  await k.settle();
  assert.equal(k.document.activeElement,check,'Tab의 기본 목적지는 예정된 수량 입력이 아닌 체크박스');
  k.tab(check,{changed:false,shiftKey:true,native:qty});
  k.tab(qty,{changed:false,shiftKey:true,native:price});
  assert.equal(k.document.activeElement,price);
  const b=k.tab(price,{value:'11200',native:qty});
  assert.equal(writes,before);
  assert.equal(k.qty(row),1);
  if(reason==='외부 기록')k.setExternalTarget();
  if(reason==='쓰기 실패')fail=true;
  k.release();
  const ok=reason==='같은 탭 성공';
  assert.deepEqual(await Promise.all([a,b]),[ok,ok]);
  await k.settle();
  const allocation=JSON.parse(k.r.storage.get(key)).allocation;
  assert.equal(k.qty(row),ok?2:1);
  assert.equal(k.stored().buyPlan.buys[row].execPrice,ok?11200:undefined);
  assert.equal(allocation.trades['buy:a:'+row].qty,ok?2:1);
  assert.equal(k.stored().shares,holding+(ok?2:1));
  assert.equal(writes-before,ok?2:reason==='쓰기 실패'?1:0);
  assert.equal(next.focuses,nextFocuses,'다른 회차에 초점을 되살리지 않음');
});

test('자기 회차 저장은 그사이 기준가가 바뀐 다른 회차의 옛 입력을 승인하지 않는다',async()=>{
  const k=keyboardPurchaseSetup(),[first]=k.fields(),row=first.dataset.key;
  assert.equal(await k.tab(first),true);await k.settle();
  const [qty,native]=k.fields(),other='32일선:0',next=k.same(other),after=k.same('end');
  k.hold();
  const a=k.tab(qty,{value:2,native});
  await k.settle();
  const b=k.tab(next,{value:1,native:after});
  Object.assign(k.r.store.prices.stocks['111111'].ma,{'32선':14600,'32일선':14600});
  Object.assign(k.r.prices.stocks['111111'].ma,{'32선':14600,'32일선':14600});
  k.release();
  assert.deepEqual(await Promise.all([a,b]),[true,false]);
  await k.settle();
  assert.equal(k.qty(row),2);
  assert.equal(k.qty(other),undefined);
  const ledger=JSON.parse(k.r.storage.get('etf-planner-assets-v1')).allocation.trades;
  assert.equal(ledger['buy:a:'+row].qty,2);
  assert.equal(ledger['buy:a:'+other],undefined);
});

test('창에서 확인해 끝나는 계좌·이름·안내·계획 변경도 보기 변경으로 알린다',async()=>{
  const watch=r=>{const real=r.link.viewAction,seen=[];r.link.viewAction=(run,saves)=>{const before=r.html(),value=real(run,saves);seen.push({saves:!!saves,changed:r.html()!==before});return value;};
    return async(name,open,confirm)=>{open();seen.length=0;await confirm();await flushedCompletion();assert.ok(seen.some(x=>x.changed),name+' '+JSON.stringify(seen));assert.ok(seen.every(x=>!x.saves),name);return seen.length;};};
  const event={preventDefault(){}},r=setup(),told=watch(r);r.ctx.confirm=()=>true;
  await told('안내 닫기',()=>purchaseNote(r,'noKnown').onclick(),()=>r.element('purchaseNoteConfirm').onclick());
  await told('이름',()=>r.input('[data-purchase-rename]').onclick(),()=>r.names.at(-1).onSave('새 이름'));
  await told('계좌 추가',()=>r.element('purchaseAccountAdd').onclick(),()=>{r.element('purchaseAccountForm').accountName.value='연금저축';r.element('purchaseAccountForm').onsubmit(event);});
  await told('계획 저장',()=>{r.edit();r.form.note.value='새 메모';},()=>r.submit());
  await told('계획 삭제',()=>r.edit(),()=>r.element('purchaseDelete').onclick());
  // 완료 기록이 있으면 창의 저장·삭제가 잠금 안에서 끝난 뒤 닫힌다.
  const a=asyncCompletionSetup(),later=watch(a);a.ctx.confirm=()=>true;a.initialize();fillCompletion(a,0,2);await flushedCompletion();
  await later('잠금 뒤 계획 저장',()=>{a.edit();a.form.note.value='새 메모';},()=>{const saved=a.submit();assert.equal(typeof saved?.then,'function');assert.equal(a.element('purchaseDialog').open,true,'저장을 기다리는 동안 열려 있음');return saved;});
  await later('잠금 뒤 계획 삭제',()=>a.edit(),()=>a.element('purchaseDelete').onclick());
  // 대표 계좌를 지우면 저장이 끝난 뒤 접기 상태를 새 대표로 옮기며 한 번 더 그린다.
  const d=asyncCompletionSetup({foldStorage:{},seed(doc,it){it.shares=1;it.averagePrice=100;it.buyPlan.stages=[{id:'first',price:100,shares:2}];doc.allocation.groups[0].items.push({id:'b',name:'둘째 계좌',ticker:it.ticker,shares:0});}}),moved=watch(d);d.ctx.confirm=()=>true;d.initialize();
  assert.equal(await moved('계좌 삭제',()=>{d.element('purchaseAccountToggle').onclick();d.element('purchaseAccountDeleteToggle').onclick();},()=>d.inputs('[data-purchase-account-delete]').find(x=>x.dataset.purchaseAccountDelete==='a').onclick()),2);
  const l=purchaseLinkPage(),linked=watch(l);
  await linked('계좌 연결',()=>{l.open();l.select();},()=>l.save());
});
