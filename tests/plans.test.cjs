const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

// 가짜 시세·수량만 사용한다. 실제 분할매도 파일의 실시간 입력과 저장 핸들러도 실행한다.
function load(foldStorage){
  const inputListeners=[],writes=[],nodes=new Map(),node=name=>{
    if(!nodes.has(name)){const classes=new Set();nodes.set(name,{value:'',attrs:{},dataset:{},style:{},readOnly:false,textContent:'',events:{},validityMessage:'',
      addEventListener(kind,handler){this.events[kind]=handler;},getAttribute(key){return this.attrs[key]??null;},setCustomValidity(message){this.validityMessage=message;},
      matches(selector){return selector==='input[data-money]'&&Object.hasOwn(this.attrs,'data-money');},setSelectionRange(){},
      reportValidity(){this.reported=true;return !this.validityMessage;},
      querySelectorAll:()=>[],querySelector:()=>node('close'),classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);},contains:name=>classes.has(name)},open:false,close(){this.open=false;},showModal(){this.open=true;},focus(){},append(){}});}
    return nodes.get(name);
  };
  const fields=Object.fromEntries(Object.entries({ticker:'비트코인',title:'테스트 계획',cardName:'',currency:'USD',shares:'0.01234567',
    fx:'1000',startUnit:'',startN:'60',startLabel:'직접',startPrice:'60000',endLabel:'',endN:'25',endUnit:'개월선',endPrice:'50000',stages:'3',salePct:'100',valueKrw:''})
    .map(([key,value])=>[key,Object.assign(node('field:'+key),{value,name:key})]));
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  for(const name of ['fx','startPrice','endPrice','valueKrw']){
    const tag=html.match(new RegExp(`<input name="${name}"[^>]*>`))[0];
    fields[name].attrs=Object.fromEntries([...tag.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([,key,value])=>[key,value??'']));
    fields[name].defaultValue=fields[name].attrs.value??'';
  }
  const form=node('planForm');form.elements=fields;form.reportValidity=()=>Object.values(fields).every(f=>f.disabled||f.readOnly||!f.validityMessage&&(!f.required||String(f.value??'')!==''));
  form.reset=()=>{for(const [key,value] of Object.entries({ticker:'',title:'',cardName:'',currency:'USD',shares:'',fx:fields.fx.defaultValue,startUnit:'',startN:'60',startLabel:'60일선',startPrice:'',endLabel:'',endN:'25',endUnit:'개월선',endPrice:'',stages:'30',salePct:'100',valueKrw:''}))fields[key].value=value;};
  const ctx=vm.createContext({$:node,$$:()=>[],addEventListener(){},document:{body:{append(){}},addEventListener(type,fn){if(type==='input')inputListeners.push(fn);},querySelectorAll:selector=>selector==='input[data-money]'?Object.values(fields).filter(x=>x.matches(selector)):[],createElement(){const e={value:'',dataset:{},classList:{add(){},remove(){}},setAttribute(){},append(){},focus(){}};let id='';Object.defineProperty(e,'id',{get:()=>id,set(v){id=v;nodes.set(v,e);}});return e;}},state:{plans:[],futures:{positions:[]}},save(){writes.push(JSON.stringify(ctx.state));},render(){},setTimeout(){},clearTimeout(){},
    won:new Intl.NumberFormat('ko-KR',{maximumFractionDigits:0}),decimal:new Intl.NumberFormat('ko-KR',{maximumFractionDigits:1}),
    priceData:{updatedAt:'2026-10-02T12:00:00Z',stocks:{'BTC-USD':{kind:'코인',asOf:'2026-10-02',close:60000,ma:{'25개월선':50000}},
      BTC:{kind:'해외',asOf:'2026-10-02',close:30,ma:{}}}},
    id:()=> 'test-plan',priceText:v=>String(v),fxText:v=>String(v),esc:v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),FormData:class{constructor(f){this.fields=f.elements;}get(key){return this.fields[key]?.disabled?null:this.fields[key]?.value;}}});
  if(foldStorage)ctx.localStorage={getItem:()=>foldStorage.raw??null,setItem:(_key,value)=>{foldStorage.raw=value;}};
  for(const file of [...(foldStorage?['ui-folds.js']:[]),'money-input.js','ma-ladder.js','prices.js','assets-calc.js','data-validation.js','stock-names.js','item-search.js','plans.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file),'utf8'),ctx);
  // 미연결 테스트는 그대로 두고 체결 대역에는 실제 alloc-link.js의 표시 함수를 함께 넣는다.
  const link=vm.runInContext(`(()=>{${fs.readFileSync(path.join(__dirname,'../js/alloc-link.js'),'utf8')}\n;return allocLink;})()`,ctx);
  const api=vm.runInContext('({sharesAt,sharesLeft,hasPlanShares,planQuantity,planQuote,planLive,planSalePct,saleShares,stagePrice,stageWorth,planTrade,planLink,planStageProgress,recordPlanFill,planQuantityProgress,planSourceQuantityProgress,planSaleExecution,planSaleAccountView,recordPlanQuantity,planSaleRow,planLinkedSaleSchedule,movePlanSalePriority,recordPlanGroupFill,planAllocOptions,fillPlanAllocTicker,openPlanDialog,applyTrade,revertTrade,rescaleTrade})',ctx);
  return {ctx,api,link,fields,node,writes,submit:()=>form.events.submit({target:form,preventDefault(){}}),type(name,value){const input=fields[name];input.value=value;input.form=form;inputListeners.forEach(fn=>fn({target:input}));form.events.input({target:input});}};
}

test('매도 창의 환율·시작가·종료가·평가액은 쉼표로 입력하고 숫자로 저장·재표시한다',()=>{
  const r=load();r.ctx.priceData=null;
  Object.assign(r.fields.ticker,{value:'AAA'});r.fields.shares.value='';r.fields.endUnit.value='';r.fields.endLabel.value='직접 종료';
  const values={fx:['1354.91','1,354.91',1354.91],startPrice:['12345','12,345',12345],endPrice:['1354.91','1,354.91',1354.91],valueKrw:['12345','12,345',12345]};
  for(const [name,[raw,shown]] of Object.entries(values)){r.type(name,raw);assert.equal(r.fields[name].value,shown,name);}
  r.submit();const saved=r.ctx.state.plans[0];
  for(const [name,[,,value]] of Object.entries(values)){assert.equal(saved[name],value,name);assert.equal(typeof saved[name],'number');}
  const snapshot=JSON.stringify(saved);r.api.openPlanDialog(saved);
  for(const [name,[,shown]] of Object.entries(values))assert.equal(r.fields[name].value,shown,name);
  assert.equal(JSON.stringify(saved),snapshot,'창을 여는 동안 기록·필드를 만들지 않는다');
  for(const [name,[,shown]] of Object.entries(values)){
    for(const invalid of ['잘못된 금액','1e3','Infinity']){
      if(name==='fx')r.type(name,invalid);else r.fields[name].value=invalid;r.submit();assert.equal(JSON.stringify(saved),snapshot,name);assert.ok(r.fields[name].validityMessage,name);
    }
    r.type(name,shown);
  }
});

test('자동 평균선·보유 평가액도 쉼표를 표시하며 평가액은 숫자로 계산한다',()=>{
  const r=load();r.fields.ticker.value='111111';r.fields.currency.value='KRW';r.fields.shares.value='1000';r.fields.startUnit.value='일선';
  r.ctx.priceData.stocks['111111']={kind:'국내',asOf:'2026-10-02',close:123450,ma:{'60일선':12345,'25개월선':11000}};
  r.api.planLive(['start','end']);
  assert.equal(r.fields.startPrice.value,'12,345');assert.equal(r.fields.endPrice.value,'11,000');assert.equal(r.fields.valueKrw.value,'12,345');
  r.fields.shares.value='';r.api.planLive();assert.equal(r.fields.valueKrw.value,'','자동 평가액으로 직접 입력을 덮어쓰지 않는다');
});

const planSpot=(close,asOf='2026-10-02')=>({USDKRW:{kind:'현물환율',close,asOf,ma:{}}});
const fxIsAuto=r=>r.fields.fx.classList.contains('auto-filled');
function assertFxDisplay(r,auto,note=''){
  assert.equal(fxIsAuto(r),auto);
  assert.equal(r.node('planFxAuto').hidden,!auto);
  assert.equal(r.node('planFxNote').textContent,note);
}
function enterNewPlanDetails(r){
  r.type('ticker','AAA');r.type('title','가상 ETF');r.type('startPrice','100');
}
function openPlanWithFx(close){
  const r=load();
  if(close!==undefined)r.ctx.priceData.fx=planSpot(close);
  r.api.openPlanDialog();
  enterNewPlanDetails(r);
  return r;
}

test('현물 자동 표시는 환율 칸 이름 안의 숨겨진 공용 태그로 시작한다',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  assert.match(html,/<span id="planFxLabel">달러\/원 환율<small class="auto-tag" id="planFxAuto" hidden>\(자동\)<\/small><\/span>/);
});

test('분할매도 자동 환율만 별도 배경과 불투명한 글자색으로 표시한다',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../css/app.css'),'utf8');
  const rule=css.match(/#planFxField\s+input\.auto-filled\s*\{([^}]+)\}/)?.[1]??'';
  assert.match(rule,/\bcolor:\s*color-mix\(in srgb,\s*var\(--text-3\) 45%,\s*var\(--text-2\)\)/);
  assert.match(rule,/\bopacity:\s*1\s*(?:;|$)/);
  assert.match(rule,/\bbackground-color:\s*var\(--surface-2\)/);
});

test('새 USD 계획의 현물 환율은 수정 가능한 회색 값으로 열리고 숫자와 기존 auto 표시로 저장된다',()=>{
  const r=load();r.ctx.priceData.fx=planSpot(1402.456);r.api.openPlanDialog();
  assert.equal(r.fields.fx.value,'1,402.46');
  assert.equal(r.fields.fx.readOnly,false);assert.equal(r.fields.fx.required,false);assert.equal(r.fields.fx.disabled,false);
  assert.equal(r.node('planFxField').hidden,false);
  assertFxDisplay(r,true);
  enterNewPlanDetails(r);r.submit();
  const p=r.ctx.state.plans[0],saved=JSON.parse(r.writes[0]).plans[0];
  assert.equal(saved.fx,1402.46);assert.equal(saved.auto.fx,1402.46);
  assert.equal(r.ctx.fillPrices({plans:[p]},r.ctx.priceData),false);
});

test('환율 칸을 비우면 포커스를 벗어날 때 현물이 돌아오고, 빈 칸에서 바로 저장해도 현물로 저장한다',()=>{
  const r=openPlanWithFx(1402.46);
  r.type('fx','');assert.equal(r.fields.fx.value,'','비운 뒤 새 숫자를 입력할 수 있다');
  r.node('planForm').events.focusout({target:r.fields.fx});
  assert.equal(r.fields.fx.value,'1,402.46');assertFxDisplay(r,true);
  r.type('fx','');r.submit();
  assert.equal(r.ctx.state.plans[0]?.fx,1402.46);
  assert.equal(r.ctx.state.plans[0]?.auto.fx,1402.46);
});

test('환율을 직접 바꾸면 바로 회색과 안내가 사라지고 현물값으로 돌리면 돌아온다',()=>{
  const r=openPlanWithFx(1402.46);
  r.type('fx','1510.25');assertFxDisplay(r,false);
  r.type('fx','1402.460');assertFxDisplay(r,true);
  r.type('fx','1510.25');r.ctx.priceData.fx=planSpot(1450.82);
  r.type('ticker','BBB');r.type('currency','KRW');r.type('currency','USD');
  assert.equal(r.fields.fx.value,'1,510.25');assert.equal(fxIsAuto(r),false);
  r.submit();
  const p=r.ctx.state.plans[0];assert.equal(p.fx,1510.25);assert.equal(p.auto.fx,1450.82);
});

test('종목 코드·통화 변경은 직접 고치지 않은 환율을 최신 현물로 갱신한다',()=>{
  const r=openPlanWithFx(1402.46);
  r.ctx.priceData.fx=planSpot(1450.82,'2026-10-03');r.type('ticker','BBB');
  assert.equal(r.fields.fx.value,'1,450.82');assertFxDisplay(r,true);
  r.type('currency','KRW');r.ctx.priceData.fx=planSpot(1460.2,'2026-10-04');r.type('currency','USD');
  assert.equal(r.fields.fx.value,'1,460.2');assertFxDisplay(r,true);
});

test('현물 없는 새 USD 계획은 빈 환율이나 0을 거부하고 양수 환율을 입력하면 저장한다',()=>{
  const r=openPlanWithFx();
  assert.equal(r.fields.fx.value,'');assert.equal(r.fields.fx.required,true);assert.equal(fxIsAuto(r),false);
  assertFxDisplay(r,false,'현물 시세 대기 · 직접 입력');
  r.submit();assert.equal(r.writes.length,0);
  for(const invalid of ['0','-10',' ']){
    r.type('fx',invalid);r.submit();assert.equal(r.writes.length,0,invalid);
  }
  r.type('fx','1490');r.submit();
  const p=r.ctx.state.plans[0];assert.equal(p.fx,1490);assert.equal(p.auto,undefined);
});

test('옛 USD 계획과 체결 잠금 계획은 저장된 환율로 열리고 현물과 같을 때만 회색이다',()=>{
  const r=openPlanWithFx();r.type('fx','1481');r.submit();
  const p=r.ctx.state.plans[0];p.checked[0]=true;
  const before=JSON.stringify(p);
  r.api.openPlanDialog(p);
  assert.equal(r.fields.fx.value,'1,481');assert.equal(fxIsAuto(r),false);
  assert.equal(r.fields.ticker.readOnly,true);assert.equal(r.fields.fx.readOnly,false);
  assert.equal(JSON.stringify(p),before);
  r.ctx.priceData.fx=planSpot(1400);r.api.openPlanDialog(p);
  assert.equal(r.fields.fx.value,'1,481');assertFxDisplay(r,false);
  r.ctx.priceData.fx=planSpot(1481);r.api.openPlanDialog(p);
  assert.equal(r.fields.fx.value,'1,481');assertFxDisplay(r,true);r.submit();
  assert.equal(p.fx,1481);assert.equal(p.checked[0],true);assert.equal(p.auto,undefined);
});

test('KRW 편집은 환율을 숨기고 검증을 빼며 저장된 양수 환율을 보존한다',()=>{
  const r=openPlanWithFx();
  r.type('fx','실패');assert.ok(r.fields.fx.validityMessage);
  r.type('currency','KRW');
  assert.equal(r.node('planFxField').hidden,true);assert.equal(r.fields.fx.required,false);assert.equal(r.fields.fx.disabled,true);
  assertFxDisplay(r,false);
  r.submit();const p=r.ctx.state.plans[0];assert.equal(p.fx,1354.91);
  r.ctx.priceData.fx=planSpot(1400);r.api.openPlanDialog(p);r.fields.fx.value='';r.submit();
  assert.equal(p.currency,'KRW');assert.equal(p.fx,1354.91);
  r.api.openPlanDialog(p);r.type('currency','USD');assert.equal(r.fields.fx.value,'1,400');
  r.submit();assert.equal(p.fx,1400);assert.equal(p.auto.fx,1400,'통화 전환 저장은 auto를 다시 표시한다');
});

test('기존 KRW 환율은 양수 숫자로 저장하고 무효한 값에만 현물 또는 기본값을 쓴다',()=>{
  const cases=[[1350,1350],['1350',1350],[0,null],[-1,null],[null,null],[undefined,null]];
  for(const spot of [undefined,1400])for(const [old,wanted] of cases){
    const r=openPlanWithFx(spot);r.type('currency','KRW');r.submit();
    const p=r.ctx.state.plans[0];assert.equal(p.fx,spot??1354.91,'신규');
    if(old===undefined)delete p.fx;else p.fx=old;
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state)',r.ctx),'옛 기록의 읽기는 유지');
    p.checked[0]=true;
    r.api.openPlanDialog(p);r.submit();
    const saved=JSON.parse(r.writes.at(-1)).plans[0];
    assert.equal(saved.fx,wanted??spot??1354.91,`${spot}/${old}`);assert.equal(saved.checked[0],true);
    r.api.openPlanDialog(p);assert.equal(r.fields.fx.value,new Intl.NumberFormat('en-US').format(saved.fx));
  }
});

test('옛 USD 환율의 직접 수정은 동일 재수신·시세 누락·다른 기기에 보존되고 새 현물에만 갱신된다',()=>{
  for(const existing of [undefined,{at:'2026-10-01T12:00:00Z',startPrice:107,endPrice:87}]){
    const r=openPlanWithFx();r.type('fx','1481');r.submit();
    const p=r.ctx.state.plans[0];p.checked[0]=true;p.fills={0:{qty:1,price:100}};p.endPrice=88;
    if(existing)p.auto={...existing};
    r.ctx.priceData.fx=planSpot(1400);
    r.api.openPlanDialog(p);r.type('fx','1510');r.submit();
    const raw=r.writes.at(-1);assert.equal(p.fx,1510);
    assert.equal(p.auto?.fx,1400);assert.equal(p.auto?.at,r.ctx.priceData.updatedAt);
    if(existing)assert.deepEqual([p.auto.startPrice,p.auto.endPrice],[107,87]);
    r.api.openPlanDialog(p);assert.equal(r.fields.fx.value,'1,510');assert.equal(fxIsAuto(r),false);
    const other=load();assert.equal(other.ctx.pricedSnapshot(raw,r.ctx.priceData),raw,'다른 기기의 동일 시세');
    assert.equal(other.ctx.pricedSnapshot(raw,{...r.ctx.priceData,fx:{}}),raw,'누락');
    const old={...r.ctx.priceData,updatedAt:'2026-10-02T11:59:59Z',fx:planSpot(1377)};
    assert.equal(other.ctx.pricedSnapshot(raw,old),raw,'오래된 시세');
    const fresh={...r.ctx.priceData,updatedAt:'2026-10-03T12:00:00Z',fx:planSpot(1412.356,'2026-10-03')};
    const updated=JSON.parse(other.ctx.pricedSnapshot(raw,fresh)).plans[0];
    assert.equal(updated.fx,1412.36);assert.equal(updated.auto.fx,1412.36);
    assert.equal(updated.checked[0],true);assert.deepEqual(updated.fills,p.fills);
  }
});

test('환율을 수정할 때 기준 시각보다 오래된 시세는 표식으로 저장하지 않는다',()=>{
  const r=openPlanWithFx();r.type('fx','1481');r.submit();
  const p=r.ctx.state.plans[0];p.endPrice=88;p.auto={at:'2026-10-03T12:00:00Z',endPrice:87};
  r.ctx.priceData.fx=planSpot(1400);r.api.openPlanDialog(p);r.type('fx','1510');r.submit();
  assert.equal(p.fx,1510);assert.deepEqual({...p.auto},{at:'2026-10-03T12:00:00Z',endPrice:87});
  assert.equal(r.ctx.fillPrices({plans:[p]},r.ctx.priceData),false);
});

test('옛 USD 환율의 숫자 문자열은 저장 때만 숫자로 바꾸고 수치가 같으면 직접 수정으로 표시하지 않는다',()=>{
  for(const fx of ['1481',1481])for(const edited of [false,true]){
    const r=openPlanWithFx();r.type('fx','1481');r.submit();
    const p=r.ctx.state.plans[0];p.fx=fx;
    r.ctx.priceData.fx=planSpot(1400);
    r.api.openPlanDialog(p);
    if(edited)r.type('fx','1510');
    r.submit();
    assert.equal(r.writes.length,2);
    assert.equal(JSON.parse(r.writes.at(-1)).plans[0].fx,edited?1510:1481);
    assert.equal(p.auto?.fx,edited?1400:undefined);
    assert.equal(p.auto?.at,edited?r.ctx.priceData.updatedAt:undefined);
    assert.equal(r.ctx.fillPrices({plans:[p]},r.ctx.priceData),!edited);
    assert.equal(p.fx,edited?1510:1400);
  }
});

test('종목 또는 기준선을 바꿔 저장해도 과거 시세로 자동 기준 시각을 되돌리지 않는다',()=>{
  for(const currency of ['USD','KRW'])for(const changed of ['ticker','endN']){
    const r=openPlanWithFx();r.type('currency',currency);r.type('fx','1510');r.submit();
    const p=r.ctx.state.plans[0],at='2026-10-03T12:00:00Z',kind=currency==='USD'?'해외':'국내';
    p.auto={at,fx:1400,endPrice:82};p.endPrice=81;
    if(currency==='KRW')p.ticker='111111';
    r.ctx.priceData.fx=planSpot(1377);
    for(const code of [p.ticker,currency==='USD'?'BBB':'222222'])
      r.ctx.priceData.stocks[code]={kind,close:100,asOf:'2026-10-02',ma:{'25개월선':76,'26개월선':75}};
    r.api.openPlanDialog(p);
    const value=changed==='ticker'?(currency==='USD'?'BBB':'222222'):'26';
    r.type(changed,value);r.submit();
    assert.equal(r.writes.length,2);
    assert.equal(changed==='ticker'?p.ticker:p.endLabel,changed==='ticker'?value:'26개월선');
    assert.equal(p.auto?.at,at);
    assert.equal(p.auto?.fx,currency==='USD'?1400:undefined);
    const saved=JSON.stringify(p);
    assert.equal(r.ctx.fillPrices({plans:[p]},r.ctx.priceData),false);
    assert.equal(JSON.stringify(p),saved,'과거 스냅샷이 환율과 기준가를 다시 쓰지 않는다');
  }
});

test('현물이 없을 때 종목을 바꿔도 기존 현물 기준을 유지하고 복구된 같은 시세에는 덮어쓰지 않는다',()=>{
  const r=openPlanWithFx(1400);r.type('fx','1510');r.submit();
  const p=r.ctx.state.plans[0];assert.equal(p.auto.fx,1400);
  r.ctx.priceData={...r.ctx.priceData,updatedAt:'2026-10-03T12:00:00Z',fx:{},
    stocks:{BBB:{kind:'해외',close:100,asOf:'2026-10-03',ma:{'25개월선':80}}}};
  r.api.openPlanDialog(p);r.type('ticker','BBB');r.submit();
  assert.equal(r.writes.length,2);assert.equal(p.ticker,'BBB');
  assert.equal(p.fx,1510);assert.equal(p.auto?.fx,1400);
  assert.equal(p.auto?.at,r.ctx.priceData.updatedAt);assert.equal(p.auto?.endPrice,80);
  r.ctx.priceData.fx=planSpot(1400,'2026-10-03');
  assert.equal(r.ctx.fillPrices({plans:[p]},r.ctx.priceData),false);assert.equal(p.fx,1510);
  r.ctx.priceData={...r.ctx.priceData,updatedAt:'2026-10-04T12:00:00Z',fx:planSpot(1412.356,'2026-10-04')};
  assert.equal(r.ctx.fillPrices({plans:[p]},r.ctx.priceData),true);assert.equal(p.fx,1412.36);
});

test('원화에서 비트코인 코드를 입력하면 통화가 USD로 고정되고 현물 환율을 채운다',()=>{
  const r=openPlanWithFx();r.type('currency','KRW');r.ctx.priceData.fx=planSpot(1400);
  r.type('ticker','비트코인');
  assert.equal(r.fields.currency.value,'USD');assert.equal(r.fields.currency.disabled,true);
  assert.equal(r.fields.fx.value,'1,400');assert.equal(fxIsAuto(r),true);assert.equal(r.node('planFxField').hidden,false);
  r.submit();assert.equal(r.ctx.state.plans[0].currency,'USD');assert.equal(r.ctx.state.plans[0].fx,1400);
});

test('자동 기준가는 시세 없이 저장·수정하고 두 기준가를 채운 뒤에만 체결할 수 있다',()=>{
  const {ctx,api,fields,node,submit,type}=load();type('fx','1000');ctx.priceData=null;
  fields.ticker.value='AAA';fields.shares.value='10';fields.startUnit.value='일선';fields.startPrice.value='';fields.endPrice.value='';
  api.planLive();assert.equal(fields.startPrice.required,false);assert.equal(fields.endPrice.required,false);
  assert.equal(node('startNote').textContent,'다음 시세 수집 때 자동');assert.equal(node('endNote').textContent,'다음 시세 수집 때 자동');
  submit();assert.equal(ctx.state.plans.length,1);
  const p=ctx.state.plans[0];assert.equal(p.startAuto,true);assert.equal('startPrice' in p,false);assert.equal('endPrice' in p,false);
  assert.equal(api.stagePrice(p,0),null);assert.equal(api.stagePrice(p,2),null);
  assert.match(api.planSaleRow(p,0,''),/data-stage="0"[^>]* disabled/);
  assert.match(api.planSaleRow(p,0,''),/data-sale-filled="0"[^>]* disabled/);
  api.recordPlanQuantity(p,0,1,()=>{});assert.equal(p.fills,undefined);assert.equal(p.checked[0],false);
  api.openPlanDialog(p);assert.equal(fields.startPrice.value,'');assert.equal(fields.endPrice.value,'');
  const prices={updatedAt:'2026-10-09T01:00:00Z',stocks:{AAA:{kind:'해외',asOf:'2026-10-09',close:105,ma:{'60일선':110}}}};
  assert.equal(ctx.fillPrices({plans:[p]},prices),true);assert.equal(p.startPrice,110);assert.equal(api.stagePrice(p,1),null);
  api.recordPlanQuantity(p,0,1,()=>{});assert.equal(p.fills,undefined);
  prices.stocks.AAA.ma['25개월선']=90;
  assert.equal(ctx.fillPrices({plans:[p]},prices),true);assert.equal(p.endPrice,90);assert.equal(api.stagePrice(p,1),100);
  api.recordPlanQuantity(p,0,1,()=>{});assert.equal(p.fills[0].qty,1);assert.equal(p.fills[0].price,110);
});

test('시작 기준선이 직접이면 시작 기준가만 필수이며 자동 모드와 전환해도 검증을 갱신한다',()=>{
  const {ctx,api,fields,submit,type}=load();type('fx','1000');ctx.priceData=null;
  fields.ticker.value='AAA';fields.shares.value='10';fields.startPrice.value='';fields.endPrice.value='';
  submit();assert.equal(ctx.state.plans.length,0);assert.equal(fields.startPrice.required,true);assert.equal(fields.endPrice.required,false);
  fields.startUnit.value='주선';api.planLive();assert.equal(fields.startPrice.required,false);
  fields.startUnit.value='';api.planLive();assert.equal(fields.startPrice.required,true);
  fields.startPrice.value='100';submit();const p=ctx.state.plans[0];assert.equal(p.startPrice,100);assert.equal('endPrice' in p,false);assert.equal('startAuto' in p,false);
});

test('이미 있는 자동 시세는 빈 칸을 바로 채우고 직접 고친 기준가는 같은 시세에서 유지한다',()=>{
  const {ctx,api,fields,submit,type}=load();type('fx','1000');
  ctx.priceData={updatedAt:'2026-10-09T01:00:00Z',stocks:{AAA:{kind:'해외',asOf:'2026-10-09',close:105,ma:{'60일선':110,'25개월선':90}}}};
  fields.ticker.value='AAA';fields.shares.value='10';fields.startUnit.value='일선';fields.startPrice.value='';fields.endPrice.value='';
  api.planLive();assert.equal(fields.startPrice.value,'110');assert.equal(fields.endPrice.value,'90');
  type('startPrice','107');type('endPrice','87');submit();const p=ctx.state.plans[0];
  assert.equal(p.startPrice,107);assert.equal(p.endPrice,87);assert.equal(ctx.fillPrices({plans:[p]},ctx.priceData),false);
  api.openPlanDialog(p);delete ctx.priceData.stocks.AAA.ma['60일선'];type('startPrice','');submit();
  assert.equal('startPrice' in p,false);assert.equal('startPrice' in p.auto,false);
  ctx.priceData.stocks.AAA.ma['60일선']=110;assert.equal(ctx.fillPrices({plans:[p]},ctx.priceData),true);assert.equal(p.startPrice,110);
});

test('평가액만 있는 계획의 빈 자동 기준가는 회차 금액을 0으로 계산하지 않는다',()=>{
  const {ctx,api,fields,submit,type}=load();type('fx','1000');ctx.priceData=null;
  fields.ticker.value='AAA';fields.shares.value='';fields.valueKrw.value='100';fields.startUnit.value='일선';fields.startPrice.value='';fields.endPrice.value='';
  submit();const p=ctx.state.plans[0];assert.equal(api.stageWorth(p,null),null);assert.equal(api.planQuantityProgress(p,0).target,null);
  api.recordPlanQuantity(p,0,1,()=>{});assert.equal(p.fills,undefined);
});

function linkedPlanDialog(){
  const r=load(),allocation={classes:[],cash:[],cashFx:1200,groups:[
    {id:'a',name:'가상 계좌 A',items:[{id:'domestic-a',name:'가상 국내 ETF',ticker:'A123456',shares:10},
      {id:'tracking-a',name:'가상 추종 ETF',ticker:'aaa',tradeTicker:'111111',shares:8},
      {id:'coin',name:'가상 비트코인',ticker:'비트코인',shares:0.12345678},
      {id:'no-code',name:'코드 없음',amount:10},{id:'invalid-code',name:'잘못된 코드',ticker:'??'}]},
    {id:'b',name:'가상 계좌 B',items:[{id:'domestic-b',name:'가상 국내 ETF',ticker:'123456',shares:5},
      {id:'tracking-b',name:'가상 추종 ETF',ticker:'AAA',tradeTicker:'222222',amount:20},
      {id:'direct',name:'가상 직접 보유 ETF',ticker:'AAA',shares:3}]}
  ]};
  const quote=(kind,close)=>({kind,close,asOf:'2026-10-09',ma:{'25개월선':close*.8}});
  Object.assign(r.ctx.priceData.stocks,{'123456':quote('국내',10000),AAA:quote('해외',100)});
  r.ctx.priceData.fx={USDKRW:quote('현물환율',1500)};
  r.ctx.assetStore={doc:{version:1,allocation},prices:{fx:{close:1200},stocks:{...r.ctx.priceData.stocks,'111111':quote('국내',10000),'222222':quote('국내',20000)}}};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/alloc-link.js'),'utf8'),r.ctx);
  return {...r,allocation};
}

// 검색 칸(item-search.js)의 목록 행·'변경' 누르기: 가짜 요소의 onclick에 closest가 그 속성을 찾는 대상을 넘긴다.
const clickIn=(el,attr,dataset={})=>el.onclick({target:{closest:sel=>sel.split(',').includes(`[${attr}]`)?{dataset}:null}});
const optionCount=html=>(html.match(/data-pick=/g)||[]).length;

test('분할매도 추가 창은 코드 입력 전부터 연결 종목을 검색 목록으로 보여 주고 같은 기준 코드를 한 번만 표시한다',()=>{
  const r=linkedPlanDialog(),before=JSON.stringify([r.ctx.state,r.allocation]);r.api.openPlanDialog();
  assert.equal(r.fields.ticker.value,'');assert.equal(r.node('planAllocHold').hidden,true);
  const options=r.api.planAllocOptions();assert.deepEqual(Array.from(options,o=>o.ticker),['123456','AAA','BTC-USD']);
  assert.equal(options[0].accounts.size,2);assert.equal(options[1].accounts.size,2);
  assert.equal(r.node('planSearchBox').hidden,false);assert.equal(r.node('planPicked').hidden,true);
  const list=r.node('planItemList').innerHTML;assert.equal(optionCount(list),3);assert.match(list,/2개 계좌/);assert.match(list,/가상 계좌 A, 가상 계좌 B/);
  assert.equal(r.fields.ticker.readOnly,false,'고르기 전에는 종목 코드를 직접 입력할 수 있다');
  assert.equal(JSON.stringify([r.ctx.state,r.allocation]),before,'창을 열어도 원본 기록은 바꾸지 않는다');
});

test('검색해서 고르면 국내 코드·통화·여러 계좌 수량·기준가를 채우고 코드 칸을 잠그며 저장 전에는 자산과 계획을 바꾸지 않는다',()=>{
  const r=linkedPlanDialog();r.api.openPlanDialog();const before=JSON.stringify([r.ctx.state,r.allocation]),assetsBefore=JSON.stringify(r.allocation);
  const search=r.node('planSearch');search.value='가상 국내';r.node('planForm').events.input({target:search});search.oninput();
  assert.equal(r.fields.ticker.value,'','검색어 입력은 계획 칸을 다시 계산하지 않는다');
  assert.equal(optionCount(r.node('planItemList').innerHTML),1,'띄어 쓴 낱말이 모두 들어간 종목만');
  search.onkeydown({key:'Enter',preventDefault(){}});
  assert.equal(r.fields.ticker.value,'123456');assert.equal(r.fields.title.value,'가상 국내 ETF');
  assert.equal(r.fields.currency.value,'KRW');assert.equal(r.fields.currency.disabled,false);
  assert.equal(Number(r.fields.shares.value),15);assert.equal(r.ctx.moneyInputNumber(r.fields.valueKrw.value),15);
  assert.equal(r.node('planFxField').hidden,true);assert.equal(r.fields.fx.required,false);
  assert.equal(r.ctx.moneyInputNumber(r.fields.endPrice.value),8000);
  assert.equal(r.fields.startPrice.value,'','직접 시작 기준가는 새로 만들지 않는다');
  assert.equal(r.node('planPicked').hidden,false);assert.equal(r.node('planSearchBox').hidden,true);
  assert.match(r.node('planPicked').innerHTML,/가상 국내 ETF/);assert.match(r.node('planPicked').innerHTML,/data-repick/);
  assert.equal(r.fields.ticker.readOnly,true,'고른 동안 종목 코드는 잠근다');
  clickIn(r.node('planPicked'),'data-repick');
  assert.equal(r.node('planSearchBox').hidden,false);assert.equal(r.fields.ticker.readOnly,false);assert.equal(r.fields.ticker.value,'123456','변경은 입력한 값을 지우지 않는다');
  clickIn(r.node('planItemList'),'data-pick',{pick:'123456'});assert.equal(r.node('planPicked').hidden,false);
  assert.equal(JSON.stringify([r.ctx.state,r.allocation]),before);
  r.fields.startPrice.value='11000';r.submit();assert.equal(r.ctx.state.plans.length,1);
  const p=r.ctx.state.plans[0];assert.equal(p.ticker,'123456');assert.equal(p.currency,'KRW');assert.equal(p.holdings[0].shares,15);
  assert.equal(p.fx,1500,'새 원화 계획에는 현물 환율을 저장한다');
  assert.equal(p.valueKrw,null);assert.equal(JSON.stringify(r.allocation),assetsBefore,'계획 저장은 자산 보유량을 바꾸지 않는다');
});

test('환율을 비우고 포커스를 벗어나도 자산 검색 결과 버튼을 다시 만들지 않아 곧바로 고를 수 있다',()=>{
  const r=linkedPlanDialog();r.api.openPlanDialog();
  const search=r.node('planSearch'),list=r.node('planItemList'),form=r.node('planForm');
  search.value='AAA';search.oninput();
  assert.equal(optionCount(list.innerHTML),1);assert.match(list.innerHTML,/data-pick="AAA"/);
  let html=list.innerHTML,renders=0;
  Object.defineProperty(list,'innerHTML',{get:()=>html,set:value=>{html=value;renders++;}});
  r.type('fx','');
  assert.equal(r.fields.fx.value,'');
  form.events.focusout({target:r.fields.fx});
  assert.equal(r.fields.fx.value,'1,500');
  assert.equal(renders,0,'같은 HTML이어도 다시 쓰면 누르던 버튼이 사라진다');
  clickIn(list,'data-pick',{pick:'AAA'});
  assert.equal(r.fields.ticker.value,'AAA');assert.equal(r.fields.title.value,'가상 추종 ETF');
  assert.equal(r.fields.fx.value,'1,500');assert.equal(fxIsAuto(r),true);
});

test('수정 창은 목록에 있는 종목을 고른 상태로 열고 이미 계획이 있는 종목을 표시한다',()=>{
  const r=linkedPlanDialog(),p={id:'old',ticker:'AAA',title:'기존 계획',currency:'USD',holdings:[{shares:3}],startLabel:'직접',endLabel:'25개월선',startPrice:110,endPrice:80,stages:2,valueKrw:null,fx:1200,checked:[false,false]};
  r.ctx.state.plans=[p];r.api.openPlanDialog(p);
  assert.equal(r.node('planPicked').hidden,false);assert.match(r.node('planPicked').innerHTML,/가상 추종 ETF/);assert.equal(r.fields.ticker.readOnly,true);
  clickIn(r.node('planPicked'),'data-repick');assert.doesNotMatch(r.node('planItemList').innerHTML,/계획 있음/,'수정 중인 계획은 제외');
  r.api.openPlanDialog();assert.match(r.node('planItemList').innerHTML,/data-pick="AAA"[^>]*>.*?<em>계획 있음<\/em>/);
});

test('추종 ETF와 직접 보유를 함께 불러올 때 기준 종목과 달러 통화를 쓰고 거래 단위가 다른 주수를 합치지 않는다',()=>{
  const r=linkedPlanDialog();r.api.openPlanDialog();r.api.fillPlanAllocTicker('123456');r.api.fillPlanAllocTicker('AAA');
  assert.equal(r.fields.ticker.value,'AAA');assert.equal(r.fields.currency.value,'USD');assert.equal(r.fields.shares.value,'');
  assert.equal(r.fields.valueKrw.readOnly,false);assert.equal(r.ctx.moneyInputNumber(r.fields.valueKrw.value),64,'추종 ETF 8만원+20만원과 직접 보유 36만원');
  assert.equal(r.ctx.moneyInputNumber(r.fields.endPrice.value),80);r.fields.startPrice.value='110';r.submit();
  const p=r.ctx.state.plans[0];assert.equal(p.ticker,'AAA');assert.equal(p.holdings.length,0);assert.equal(p.valueKrw,64);assert.equal(p.valueBase,100);
});

test('자산 배분에서 달러 종목을 고르면 현물 환율을 채우고 다시 고를 때 직접 수정값을 유지한다',()=>{
  const r=linkedPlanDialog();delete r.ctx.priceData.fx;r.api.openPlanDialog();
  r.api.fillPlanAllocTicker('AAA');
  assert.equal(r.fields.fx.value,'','자산 배분의 환율로 현물 시세를 대신하지 않는다');
  assert.equal(r.fields.fx.required,true);assert.equal(fxIsAuto(r),false);
  r.ctx.priceData.fx=planSpot(1501.25);r.api.fillPlanAllocTicker('AAA');
  assert.equal(r.fields.fx.value,'1,501.25');assertFxDisplay(r,true);
  r.type('fx','1550');r.api.fillPlanAllocTicker('123456');r.api.fillPlanAllocTicker('AAA');
  assert.equal(r.fields.fx.value,'1,550');assertFxDisplay(r,false);
});

test('연결 비트코인은 소수 수량과 USD 고정을 유지하고 다른 종목을 고르면 통화를 다시 선택할 수 있다',()=>{
  const r=linkedPlanDialog();r.api.openPlanDialog();r.api.fillPlanAllocTicker('BTC-USD');
  assert.equal(r.fields.ticker.value,'BTC-USD');assert.equal(r.fields.currency.value,'USD');assert.equal(r.fields.currency.disabled,true);
  assert.equal(Number(r.fields.shares.value),0.12345678);assert.equal(r.fields.shares.step,'0.00000001');
  r.api.fillPlanAllocTicker('123456');assert.equal(r.fields.currency.value,'KRW');assert.equal(r.fields.currency.disabled,false);assert.equal(r.fields.shares.step,'1');
});

test('연결 종목이 없으면 수동 입력을 유지하고 맞는 종목이 없을 때 검색어를 종목 코드로 넘기며 목록 글자는 HTML로 해석하지 않는다',()=>{
  const r=linkedPlanDialog();r.allocation.groups=[];r.api.openPlanDialog();
  assert.match(r.node('planItemList').innerHTML,/자산 배분에 불러올 종목이 없습니다/);assert.match(r.node('planAllocPickerHint').textContent,/자산 배분에 종목과 코드/);
  r.fields.ticker.value='MANUAL';r.api.fillPlanAllocTicker('AAA');assert.equal(r.fields.ticker.value,'MANUAL');
  r.fields.ticker.value='';const search=r.node('planSearch');search.value='spyy';search.oninput();
  assert.match(r.node('planItemList').innerHTML,/‘spyy’ 종목 코드로 직접 입력/);
  search.onkeydown({key:'Enter',preventDefault(){}});assert.equal(r.fields.ticker.value,'spyy');assert.equal(search.value,'');assert.equal(r.fields.ticker.readOnly,false);
  r.allocation.groups=[{id:'a',name:'<b>계좌',items:[{id:'x',ticker:'AAA',name:'<img onerror="bad">',shares:2}]}];r.api.planLive();
  assert.match(r.node('planItemList').innerHTML,/&lt;img/);assert.doesNotMatch(r.node('planItemList').innerHTML,/<img|<b>/);
  search.value='<i>';search.oninput();assert.match(r.node('planItemList').innerHTML,/‘&lt;i&gt;’/);assert.doesNotMatch(r.node('planItemList').innerHTML,/<i>/);
});

test('매도 완료 체크와 부분 체결 기록이 있으면 종목을 고른 상태로 고정하고 연결 종목 선택으로 계획 보유량을 바꿀 수 없다',()=>{
  for(const [ticker,recorded] of [['123456',{checked:[true,false]}],['123456',{checked:[false,false],fills:{0:{plannedQty:5,qty:2,price:10000}}}],['MANUAL',{checked:[true,false]}]]){
    const r=linkedPlanDialog(),p={id:'locked',ticker,title:'기존 계획',currency:'KRW',holdings:[{shares:10}],startLabel:'직접',endLabel:'25개월선',startPrice:11000,endPrice:8000,stages:2,valueKrw:null,fx:1200,...recorded};
    r.ctx.state.plans=[p];r.api.openPlanDialog(p);const before=JSON.stringify([r.fields.ticker.value,r.fields.shares.value,r.fields.title.value,p,r.allocation]);
    assert.equal(r.node('planSearchBox').hidden,true);assert.equal(r.node('planPicked').hidden,false);assert.doesNotMatch(r.node('planPicked').innerHTML,/data-repick/);
    assert.match(r.node('planPicked').innerHTML,ticker==='MANUAL'?/MANUAL · 직접 입력/:/가상 국내 ETF/);
    r.api.fillPlanAllocTicker('AAA');
    assert.equal(JSON.stringify([r.fields.ticker.value,r.fields.shares.value,r.fields.title.value,p,r.allocation]),before);
  }
});

test('주식 정수 배분을 유지하고 비트코인은 최소 단위 합계가 보유 수량과 같다',()=>{
  const {api}=load();
  assert.deepEqual(Array.from({length:3},(_,i)=>api.sharesAt(10,i,3)),[4,3,3]);
  for(const [shares,stages] of [[0.01234567,3],[0.12345678,30],[2.00000001,250],[0.00000001,250],[21000000,250]]){
    const units=Array.from({length:stages},(_,i)=>Math.round(api.sharesAt(shares,i,stages,8)*1e8));
    assert.equal(units.reduce((s,n)=>s+n,0),Math.round(shares*1e8));
    assert.ok(Math.max(...units)-Math.min(...units)<=1);
    assert.ok(units.every(n=>n>=0));
  }
});

test('완료 체크의 남은 비트코인 수량을 정확히 빼고 전량 완료 시 0으로 표시한다',()=>{
  const {api}=load(),p={ticker:'BTC-USD',holdings:[{shares:0.01234567}],stages:3,checked:[false,false,false]};
  assert.equal(api.sharesLeft(p),0.01234567);
  p.checked[1]=true;assert.equal(api.sharesLeft(p),0.00823045);
  p.checked.fill(true);assert.equal(api.sharesLeft(p),0);
  assert.equal(api.planQuantity(0.00000001,p),'0.0001 미만 BTC');
  assert.equal(api.planQuantity(0.01234567,p),'0.0123 BTC');
  assert.equal(api.planQuantity(12,{ticker:'BTC'}),'12주');
});

test('비트코인 소수점 입력은 평가액을 계산하고 원래 정밀도로 BTC-USD에 저장한다',()=>{
  const {api,ctx,fields,node,submit,type}=load();type('fx','1000');fields.currency.value='KRW';fields.endPrice.value='1';api.planLive();
  assert.equal(fields.currency.value,'USD');assert.equal(fields.currency.disabled,true);
  assert.equal(fields.endPrice.value,'50,000','USD로 전환한 뒤 달러 기준가를 채운다');
  assert.equal(fields.shares.step,'0.00000001');assert.equal(fields.shares.inputMode,'decimal');
  assert.equal(node('sharesLabel').textContent,'보유 수량 (BTC)');assert.equal(fields.valueKrw.readOnly,true);
  assert.equal(Number(fields.valueKrw.value),74.1);
  submit();assert.equal(ctx.state.plans.length,1);
  const p=ctx.state.plans[0];assert.equal(p.ticker,'BTC-USD');assert.equal(p.currency,'USD');assert.equal(p.holdings[0].shares,0.01234567);assert.equal(p.valueKrw,null);
  assert.equal(p.valueBase,undefined);
  assert.equal(api.planQuote('비트코인','USD').kind,'코인');assert.equal(api.planQuote('BTC-USD','KRW'),null);
  assert.equal(api.planQuote('BTC','USD').kind,'해외');
});

test('정밀도 초과·잘못된 수량은 저장을 막고 수정하면 정상적으로 저장한다',()=>{
  const {ctx,fields,api,submit}=load();
  for(const shares of [0.000000001,0.012345678,Infinity,-1,NaN])assert.equal(api.hasPlanShares('BTC-USD',shares),false);
  fields.shares.value='0.012345678';submit();assert.equal(ctx.state.plans.length,0);assert.match(fields.shares.validityMessage,/8자리/);
  fields.ticker.value='AAA';fields.shares.value='1.5';submit();assert.equal(ctx.state.plans.length,0);assert.match(fields.shares.validityMessage,/정수/);
  assert.equal(fields.shares.step,'1');assert.equal(fields.shares.inputMode,'numeric');
  fields.shares.value='10';fields.currency.value='KRW';submit();assert.equal(ctx.state.plans[0].holdings[0].shares,10);
  assert.equal(fields.currency.disabled,false);assert.equal(ctx.state.plans[0].currency,'KRW','일반 종목의 원화 선택은 유지한다');
  assert.equal(fields.shares.validityMessage,'');
});

test('수량을 비운 평가액 계획은 직접 입력과 현재 시세 기준 가격을 저장한다',()=>{
  const {ctx,fields,submit,type}=load();fields.shares.value='';fields.valueKrw.value='100';type('fx','1000');submit();
  const p=ctx.state.plans[0];assert.equal(p.holdings.length,0);assert.equal(p.valueKrw,100);assert.equal(p.valueBase,60000);
});

test('매도 비중은 보유 수량을 최소 단위로 내림해 그만큼만 회차에 나누고 나머지는 남긴다',()=>{
  const {api}=load();
  assert.equal(api.planSalePct({}),100);assert.equal(api.planSalePct({salePct:100}),100);assert.equal(api.planSalePct({salePct:50}),50);
  for(const v of [0,-5,101,33.5,'abc',null])assert.equal(api.planSalePct({salePct:v}),100,'잘못된 값은 전량으로 본다');
  assert.equal(api.saleShares(15,{ticker:'AAA',salePct:50}),7,'주식은 정한 비중보다 더 팔지 않게 내림');
  assert.equal(api.saleShares(15,{ticker:'AAA'}),15);
  assert.equal(api.saleShares(0.01234567,{ticker:'BTC-USD',salePct:50}),0.0061);
  const p={ticker:'AAA',salePct:50,holdings:[{shares:15}],stages:3,checked:[false,false,false]};
  assert.deepEqual(Array.from({length:3},(_,i)=>api.sharesAt(api.saleShares(15,p),i,3)),[3,2,2]);
  p.checked.fill(true);assert.equal(api.sharesLeft(p),8,'계획을 다 끝내도 매도하지 않은 수량은 남는다');
  const btc={ticker:'BTC-USD',salePct:30,holdings:[{shares:0.01234567}],stages:3,checked:[true,true,true]};
  assert.equal(api.sharesLeft(btc),0.00864197,'남긴 수량은 보유 − 매도(0.0037037 BTC)로 소수점 오차 없이');
  const value={ticker:'AAA',valueKrw:300,valueBase:100,startPrice:100,stages:3,salePct:50};
  assert.equal(api.stageWorth(value,100),50,'평가액만 넣은 계획은 평가액의 비중만 나눈다');
});

test('수정 창의 매도 비중은 100%면 저장하지 않고 아래면 저장하며 매도·남김 수량을 보여 준다',()=>{
  const {ctx,api,fields,node,submit,type}=load();type('fx','1000');
  fields.ticker.value='AAA';fields.shares.value='15';fields.salePct.value='50';api.planLive();
  assert.equal(node('saleNote').textContent,'7주 매도 · 8주 남김');
  submit();assert.equal(ctx.state.plans[0].salePct,50);
  vm.runInContext('editingId=state.plans[0].id',ctx);fields.salePct.value='100';api.planLive();assert.equal(node('saleNote').textContent,'');
  submit();assert.equal(ctx.state.plans.length,1);assert.equal('salePct' in ctx.state.plans[0],false,'100%는 필드를 지운다');
  vm.runInContext('editingId=state.plans[0].id',ctx);fields.salePct.value='';submit();assert.equal('salePct' in ctx.state.plans[0],false,'비우면 전량');
});

test('매도 비중이 잘못됐거나 매도할 수량이 없으면 저장을 막는다',()=>{
  const {ctx,fields,api,submit,type}=load();type('fx','1000');fields.ticker.value='AAA';
  for(const v of ['0','101','12.5']){fields.salePct.value=v;submit();assert.equal(ctx.state.plans.length,0);assert.match(fields.salePct.validityMessage,/1~100/);}
  fields.shares.value='1';fields.salePct.value='50';submit();assert.equal(ctx.state.plans.length,0);assert.match(fields.salePct.validityMessage,/매도할 수량/);
  fields.shares.value='';fields.valueKrw.value='100';api.planLive();assert.equal(fields.salePct.validityMessage,'');
  submit();assert.equal(ctx.state.plans[0].salePct,50);
});

test('자산 배분 연동: 회차 체결은 매도 비중을 적용한 회차 수량 × 회차 기준가, 평가액만 넣은 계획은 회차 매도액',()=>{
  const {api}=load(), plain=v=>JSON.parse(JSON.stringify(v));
  const shares={ticker:'005380',currency:'KRW',holdings:[{name:'테스트',shares:10}],stages:3,startPrice:300,endPrice:200,checked:[false,false,false],salePct:50};
  assert.deepEqual(plain(api.planTrade(shares,0)),{sign:-1,qty:2,price:300,currency:'KRW',value:null},'10주의 50% = 5주를 3회로(2·2·1)');
  assert.deepEqual(plain(api.planTrade(shares,2)),{sign:-1,qty:1,price:200,currency:'KRW',value:null});
  const btc={ticker:'BTC-USD',currency:'USD',holdings:[{shares:0.01234567}],stages:3,startPrice:60000,endPrice:50000,checked:[false,false,false]};
  assert.equal(api.planTrade(btc,1).qty,0.0041);
  const value={ticker:'SOXX',currency:'USD',holdings:[],valueKrw:300,valueBase:100,stages:3,startPrice:100,endPrice:80,checked:[false,false,false]};
  assert.deepEqual(plain(api.planTrade(value,2)),{sign:-1,qty:null,price:80,currency:'USD',value:80},'300만원 ÷ 3회 × 80/100');
  let committed=0,drawn=0;
  api.planLink('check',{commit:()=>{committed++;return 'k';},redraw:()=>{drawn++;}});
  assert.deepEqual([committed,drawn,api.planLink('line','SOXX'),api.planLink('holding','SOXX')],[1,1,'',null],'자산 배분 연동이 없으면 체크만');
});

function partialSale({bitcoin=false,valueOnly=false}={}){
  const {api,ctx,link}=load(),ticker=bitcoin?'BTC-USD':'111111',qty=bitcoin?0.02:20;
  const p={id:'sale',title:'가상 매도 계획',ticker,currency:'KRW',holdings:valueOnly?[]:[{shares:qty}],valueKrw:valueOnly?20:null,startPrice:10000,endPrice:9000,stages:2,checked:[false,false]};
  const it={id:'asset',ticker,...(valueOnly?{amount:20}:{shares:qty})},alloc={groups:[{items:[it]}]},prices={stocks:{[ticker]:{kind:bitcoin?'코인':'국내',close:10000,asOf:'2026-01-02'}}};
  ctx.state.plans=[p];ctx.assetStore={doc:{allocation:alloc},prices,saveSection(){}};ctx.allocLink={...link,
    check(o){const key=o.commit();if(key)api.applyTrade(alloc,prices,key,o.trade,o.label,[{id:it.id,unit:valueOnly?'amount':'shares',n:valueOnly?o.trade.value:o.trade.qty}]);o.redraw?.();}
  };
  return {api,ctx,p,it,alloc,prices,fill:n=>api.recordPlanFill(p,0,n,()=>{}),fillQuantity:n=>api.recordPlanQuantity(p,0,n,()=>{})};
}

function accountSale(){
  const harness=load(),{api,ctx,link}=harness,p={id:'sale',title:'가상 기준 ETF',ticker:'AAA',currency:'USD',fx:1500,holdings:[{shares:4}],startPrice:100,endPrice:90,stages:2,checked:[false,false],sellAccountId:'isa',sellTargetId:'isa-etf'};
  const isa={id:'isa-etf',name:'가상 추종 ETF',ticker:'111111',shares:100},pension={id:'pension-etf',name:'가상 추종 ETF',ticker:'222222',shares:80},alloc={groups:[{id:'isa',name:'예시 ISA',items:[isa]},{id:'pension',name:'예시 연저펀',items:[pension]}]};
  const prices={fx:{close:1500},stocks:{'111111':{kind:'국내',close:10000,asOf:'2026-10-08'},'222222':{kind:'국내',close:15000,asOf:'2026-10-08'}}};
  ctx.priceData.stocks.AAA={kind:'해외',close:100,asOf:'2026-10-08'};
  ctx.state.plans=[p];ctx.assetStore={doc:{allocation:alloc},prices,saveSection(){}};ctx.allocLink={...link,
    check(o){assert.equal(o.ownId,o.targetId);const key=o.commit();if(key)api.applyTrade(alloc,prices,key,{...o.trade,ticker:o.ticker},o.label,o.picks||[{id:o.targetId,unit:'shares',n:o.trade.qty}]);o.redraw?.();}
  };
  return {...harness,p,isa,pension,alloc,prices,fill:(i,n)=>api.recordPlanQuantity(p,i,n,()=>{})};
}

test('옛 단일 ETF 완료 기록은 검증된 원장에서만 실제 주수를 읽는다',()=>{
  for(const mode of ['verified','no-count','amount','identical-exact','wrong-id','wrong-ticker','wrong-row-ticker','duplicate-id','duplicate-plan','multiple','positive','mismatch','converted','split-basis','split-log','no-ledger']){
    const {p,api,ctx,alloc,isa,fill,prices}=accountSale(),key='sell:sale:0';
    prices.stocks['111111'].close=20000;fill(0,3);fill(0,15);
    assert.equal(p.fills[0].execution.plannedQty,15);
    assert.equal(p.checked[0],true);
    delete p.fills[0].execution.qty;
    const rec=alloc.trades[key],row=rec.items[0];
    if(mode==='no-count')delete rec.qty;
    if(mode==='amount'){delete isa.shares;isa.amount=17;rec.items=[{id:isa.id,amount:-3,qty:15}];}
    if(mode==='identical-exact')row.exact=-15;
    if(mode==='wrong-id')row.id='pension-etf';
    if(mode==='wrong-ticker')isa.ticker='222222';
    if(mode==='wrong-row-ticker')row.ticker='222222';
    if(mode==='duplicate-id')alloc.groups[1].items.push({...isa});
    if(mode==='duplicate-plan')ctx.state.plans.push({...p});
    if(mode==='multiple')rec.items.push({id:'pension-etf',shares:-1});
    if(mode==='positive')row.shares=15;
    if(mode==='mismatch')rec.qty=14;
    if(mode==='converted')row.converted=true;
    if(mode==='split-basis')rec.splitBasis={qty:15,planner:[]};
    if(mode==='split-log')ctx.state.splitLog=[{ticker:'111111',appliedAt:'2099-01-01T00:00:00Z',assets:true}];
    if(mode==='no-ledger')delete alloc.trades;
    const before=JSON.stringify([p,alloc]);
    const progress=api.planQuantityProgress(p,0),html=api.planSaleRow(p,0);
    if(['verified','no-count','amount','identical-exact'].includes(mode)){
      assert.equal(progress.amount,15,mode);assert.match(html,/class="purchase-qty">15주<\/div>/);
    }else{
      assert.equal(progress.amount,null,mode);assert.equal(progress.remaining,null,mode);
      assert.match(html,/수량 미확인/);assert.doesNotMatch(html,/NaN|data-sale-filled="/);
      fill(0,0);fill(0,3);
    }
    assert.equal(JSON.stringify([p,alloc]),before,mode);
  }
});

test('옛 완료 ETF의 혼합 원장·관리 단위 불일치·다른 exact는 정정과 취소를 차단한다',()=>{
  for(const mode of ['mixed','wrong-unit','opposite-unit','exact','amount-exact']){
    const {p,ctx,api,alloc,isa,prices,fill,link}=accountSale(),key='sell:sale:0';
    prices.stocks['111111'].close=20000;fill(0,15);
    assert.equal(p.checked[0],true);
    delete p.fills[0].execution.qty;
    const rec=alloc.trades[key],row=rec.items[0];
    if(mode==='mixed'){isa.amount=7;row.amount=3;}
    if(mode==='wrong-unit')rec.items=[{id:isa.id,amount:-3,qty:15}];
    if(mode==='opposite-unit'){delete isa.shares;isa.amount=17;}
    if(mode==='exact')row.exact=-14;
    if(mode==='amount-exact'){delete isa.shares;isa.amount=17;rec.items=[{id:isa.id,amount:-3,qty:15,exact:-2.99}];}
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx),mode);
    ctx.allocLink=link;
    const before=JSON.stringify([p,alloc]);
    assert.equal(api.planQuantityProgress(p,0).amount,null,mode);
    assert.match(api.planSaleRow(p,0),/수량 미확인/);
    assert.doesNotMatch(api.planSaleRow(p,0),/NaN|data-sale-filled="/);
    assert.match(api.planSaleRow(p,0),/data-stage="0" checked disabled/);
    fill(0,10);fill(0,0);
    assert.equal(JSON.stringify([p,alloc]),before,mode);
  }
});

test('옛 완료 ETF의 정상 금액 원장은 합계 없이도 원본 불변 조회 후 정정과 취소가 된다',()=>{
  const {p,ctx,api,alloc,isa,prices,fill,link}=accountSale(),key='sell:sale:0';
  prices.stocks['111111'].close=20000;fill(0,15);
  delete p.fills[0].execution.qty;
  delete isa.shares;isa.amount=17;
  const rec=alloc.trades[key];rec.items=[{id:isa.id,amount:-3,qty:15}];delete rec.qty;delete rec.value;
  ctx.allocLink=link;
  const before=JSON.stringify([p,alloc]);assert.equal(api.planQuantityProgress(p,0).amount,15);
  assert.equal(JSON.stringify([p,alloc]),before);
  fill(0,10);assert.equal(p.fills[0].execution.qty,10);assert.equal(isa.amount,18);
  assert.equal(alloc.trades[key].items[0].qty,10);assert.equal(alloc.trades[key].items[0].amount,-2);
  fill(0,0);assert.equal(isa.amount,20);assert.equal(alloc.trades,undefined);assert.equal(p.fills,undefined);
});

test('옛 완료 ETF 금액 원장은 실제 증감과 별개로 실행의 정정 근거를 검증한다',()=>{
  for(const mode of ['correct','wrong-value','negative-value','wrong-price','missing-value','missing-all','different-delta','locked-usd-fx']){
    const {p,ctx,api,alloc,isa,prices,fill,link}=accountSale(),key='sell:sale:0';
    delete isa.shares;isa.amount=200;prices.stocks['111111'].close=20000;
    if(mode==='different-delta')isa.base=10000;
    if(mode==='locked-usd-fx'){
      isa.ticker='OTHER';prices.stocks.OTHER={kind:'해외',close:20,asOf:'2026-10-08'};
      p.fx=1000;prices.fx.close=1000;p.holdings=[{shares:6}];
    }
    ctx.allocLink.check=o=>{
      const k=o.commit();assert.equal(k,key);
      api.applyTrade(alloc,prices,k,{...o.trade,ticker:o.ticker},o.label,[{id:isa.id,unit:'amount',n:o.trade.value,qty:o.trade.qty}]);
    };
    fill(0,15);
    assert.equal(p.checked[0],true,mode);
    const rec=alloc.trades[key],scaled=mode==='different-delta';
    assert.equal(rec.value,30,mode);assert.equal(rec.items[0].amount,scaled?-15:-30,mode);
    assert.equal(isa.amount,scaled?185:170,mode);
    delete p.fills[0].execution.qty;
    if(mode==='wrong-value')rec.value=15;
    if(mode==='negative-value')rec.value=-30;
    if(mode==='wrong-price'){delete rec.value;rec.price=10000;}
    if(mode==='missing-value')delete rec.value;
    if(mode==='missing-all'){delete rec.qty;delete rec.value;delete rec.price;}
    if(mode==='locked-usd-fx')p.fx=1200;
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx),mode);
    ctx.allocLink=link;
    const before=JSON.stringify([p,alloc]),unknown=['wrong-value','negative-value','wrong-price'].includes(mode);
    assert.equal(api.planQuantityProgress(p,0).amount,unknown?null:15,mode);
    assert.match(api.planSaleRow(p,0),unknown?/수량 미확인/:/15주/);
    assert.equal(JSON.stringify([p,alloc]),before,mode);
    fill(0,10);
    if(!unknown){
      assert.equal(p.fills[0].execution.qty,10);assert.equal(alloc.trades[key].items[0].qty,10);
      assert.equal(alloc.trades[key].items[0].amount,scaled?-10:-20,mode);
      assert.equal(isa.amount,scaled?190:180,mode);
    }
    fill(0,0);
    if(unknown)assert.equal(JSON.stringify([p,alloc]),before,mode);
    else{assert.equal(isa.amount,200,mode);assert.equal(alloc.trades,undefined);assert.equal(p.fills,undefined);}
  }
});

test('원장 합계 수량·금액이 없는 옛 단일 ETF도 검증된 주수로 정정하고 취소한다',()=>{
  const {p,ctx,api,alloc,isa,prices,fill,link}=accountSale(),key='sell:sale:0';
  prices.stocks['111111'].close=20000;fill(0,15);
  assert.equal(p.checked[0],true);
  delete p.fills[0].execution.qty;
  delete alloc.trades[key].qty;delete alloc.trades[key].value;
  ctx.allocLink=link;
  const before=JSON.stringify([p,alloc]);
  assert.equal(api.planQuantityProgress(p,0).amount,15);
  assert.equal(JSON.stringify([p,alloc]),before);
  fill(0,10);
  assert.equal(p.fills[0].execution.qty,10);assert.equal(alloc.trades[key].qty,10);
  assert.equal(alloc.trades[key].items[0].shares,-10);assert.equal(isa.shares,90);
  fill(0,0);assert.equal(p.checked[0],false);assert.equal(p.fills,undefined);
  assert.equal(alloc.trades,undefined);assert.equal(isa.shares,100);
});

test('옛 ETF 정정은 원장 주수와 저장된 기준 예정·누적 값이 맞을 때만 기준 기록을 다시 쓴다',()=>{
  for(const mode of ['missing-source','wrong-source','missing-source-price','outer-price-missing-and-stage','strings-source','value-plan','missing-outer','wrong-outer','over-holdings','missing-prices','missing-prices-and-stage','wrong-price','no-actual-price','missing-value-target']){
    const {p,ctx,api,alloc,isa,prices,fill,link}=accountSale(),key='sell:sale:0';
    prices.stocks['111111'].close=20000;
    const byValue=['value-plan','missing-value-target'].includes(mode);
    if(byValue)Object.assign(p,{holdings:[],valueKrw:60,valueBase:100});
    fill(0,15);assert.equal(p.checked[0],true,mode);
    const old=p.fills[0],e=old.execution;
    delete e.qty;
    if(mode==='missing-source'||mode==='value-plan')delete e.sourceQty;
    if(mode==='wrong-source')e.sourceQty=20;
    if(mode==='missing-source-price')delete e.sourcePrice;
    if(mode==='strings-source'){old.plannedQty='2';old.qty='2';old.price='100';}
    if(mode==='missing-outer')delete old.plannedQty;
    if(mode==='wrong-outer')old.qty=1;
    if(mode==='over-holdings'){old.plannedQty=20;old.qty=20;}
    if(['missing-prices','missing-prices-and-stage'].includes(mode)){delete e.sourcePrice;delete old.price;}
    if(['outer-price-missing-and-stage','missing-prices-and-stage'].includes(mode)){delete old.price;p.startPrice=null;}
    if(mode==='wrong-price')e.sourcePrice=110;
    if(mode==='no-actual-price')delete e.price;
    if(mode==='missing-value-target')delete old.plannedValue;
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx),mode);
    ctx.allocLink=link;
    const before=JSON.stringify([p,alloc]);
    const progress=api.planQuantityProgress(p,0),html=api.planSaleRow(p,0);
    assert.equal(progress.amount,15,mode);assert.match(html,/class="purchase-qty">15주<\/div>/,mode);
    assert.equal(JSON.stringify([p,alloc]),before,mode);
    const allowed=['missing-source','wrong-source','missing-source-price','outer-price-missing-and-stage','strings-source','value-plan'].includes(mode);
    if(allowed){
      assert.match(html,/data-sale-filled="0"/,mode);assert.doesNotMatch(html,/data-sale-filled="0"[^>]* disabled/,mode);
      fill(0,10);
      assert.equal(p.fills[0].price,100,mode);assert.equal(p.fills[0].execution.sourcePrice,100,mode);
      if(byValue){
        assert.equal(p.fills[0].plannedValue,30,mode);assert.equal(p.fills[0].value,20,mode);
      }else{
        assert.equal(p.fills[0].plannedQty,2,mode);assert.equal(p.fills[0].qty,20/15,mode);
        assert.equal(p.fills[0].execution.sourceQty,2,mode);assert.equal(api.sharesLeft(p),2.66666667,mode);
      }
      assert.equal(alloc.trades[key].items[0].shares,-10,mode);assert.equal(isa.shares,90,mode);
    }else{
      assert.match(html,/수량 정정 불가/,mode);assert.doesNotMatch(html,/data-sale-filled="0"/,mode);
      assert.match(html,/data-stage="0" checked aria-label/,mode);
      fill(0,10);assert.equal(JSON.stringify([p,alloc]),before,mode);
    }
    fill(0,0);assert.equal(p.fills,undefined,mode);assert.equal(alloc.trades,undefined,mode);assert.equal(isa.shares,100,mode);
  }
});

test('옛 ETF 기준 보유 검증은 다른 회차의 예정과 실제 기록까지 확인한다',()=>{
  for(const mode of ['normal','other-recorded','other-open','other-unknown','other-overfill']){
    const {p,ctx,api,alloc,isa,prices,fill,link}=accountSale(),key='sell:sale:0';
    prices.stocks['111111'].close=20000;fill(0,15);
    if(mode!=='other-open')fill(1,13);
    delete p.fills[0].execution.qty;
    if(['other-recorded','other-open'].includes(mode)){p.fills[0].plannedQty=4;p.fills[0].qty=4;}
    if(mode==='other-unknown')delete p.fills[1].plannedQty;
    if(mode==='other-overfill')p.fills[1].qty=3;
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx),mode);
    ctx.allocLink=link;
    const before=JSON.stringify([p,alloc]);
    assert.equal(api.planQuantityProgress(p,0).amount,15,mode);
    assert.match(api.planSaleRow(p,0),/15주/,mode);
    assert.equal(JSON.stringify([p,alloc]),before,mode);
    fill(0,10);
    if(mode==='normal'){
      assert.equal(p.fills[0].plannedQty,2);assert.equal(p.fills[0].qty,20/15);assert.equal(api.sharesLeft(p),0.93333333);
      assert.equal(alloc.trades[key].items[0].shares,-10);assert.equal(isa.shares,77);
    }else{
      assert.match(api.planSaleRow(p,0),/수량 정정 불가/,mode);
      assert.equal(JSON.stringify([p,alloc]),before,mode);
    }
    fill(0,0);
    assert.equal(p.fills?.[0],undefined,mode);assert.equal(alloc.trades?.[key],undefined,mode);
    assert.equal(isa.shares,mode==='other-open'?100:87,mode);
  }
});

test('복원 정정과 잔여량은 다른 회차의 같은 기준 수량을 검증·합산한다',()=>{
  const modes=['outer-zero','actual-zero','strings','direct-zero','direct-partial','legacy-check','untouched',
    'group-strings','group-zero','group-wrong-total','direct-zero-ledger','hidden-execution-ledger','open-ledger','split-rounded','split-unproven','split-zero'];
  for(const mode of modes){
    const {p,ctx,api,alloc,isa,prices,fill,link}=accountSale();
    prices.stocks['111111'].close=20000;fill(0,15);
    const direct=['direct-zero','direct-partial','legacy-check','untouched','group-zero'].includes(mode);
    if(!direct)fill(1,13);
    const first=p.fills[0];delete first.execution.qty;
    if(mode==='direct-zero'){p.checked[1]=true;p.fills[1]={price:90,plannedQty:0,qty:0};}
    if(mode==='direct-partial')p.fills[1]={price:90,plannedQty:'2',qty:'1'};
    if(mode==='legacy-check')p.checked[1]=true;
    if(mode==='group-zero'){
      p.checked[1]=true;p.fills[1]={price:90,plannedQty:0,qty:0,execution:{group:true,plannedQty:0,qty:0,rows:[{targetId:isa.id,plannedQty:0,qty:0}]}};
    }
    const other=p.fills[1];
    if(mode==='outer-zero'){first.plannedQty=4;first.qty=4;other.plannedQty=0;other.qty=0;}
    if(mode==='actual-zero')other.qty=0;
    if(mode==='direct-zero-ledger'){first.plannedQty=4;first.qty=4;p.fills[1]={price:90,plannedQty:0,qty:0};}
    if(mode==='hidden-execution-ledger'){other.execution.qty=0;other.qty=0;}
    if(mode==='open-ledger')delete p.fills[1];
    if(mode==='strings'||mode==='group-strings'){other.plannedQty='2';other.qty='1.7333333333333334';}
    if(mode.startsWith('group-')&&mode!=='group-zero'){
      // 통합 실행의 각 계좌 원장이 따로 남는다. 총액과 총 주수만 같은 대조는 별도로 검증한다.
      const rec=alloc.trades['sell:sale:1'];
      rec.items=[{id:isa.id,shares:-8},{id:'pension-etf',shares:-5}];
      isa.shares+=5;alloc.groups[1].items[0].shares-=5;
      if(mode==='group-wrong-total')other.qty=1.6; // 행 합계와 맞아도 실행 헤더가 다르면 증거가 아니다.
      other.execution={group:true,sourcePrice:90,plannedQty:15,qty:13,rows:[
        {targetId:isa.id,plannedQty:10,qty:8},{targetId:'pension-etf',plannedQty:5,qty:mode==='group-wrong-total'?4:5}
      ]};
    }
    if(mode.startsWith('split-')){
      other.qty=mode==='split-zero'?0:1.733333;
      if(mode!=='split-unproven')ctx.state.splitLog=[{id:'split-sibling',ticker:'AAA',from:3,to:2,exDate:'2026-10-09',
        appliedAt:'2099-01-01T00:00:00Z',planner:true,assets:false,plannerTrades:['sell:sale:1'],assetsTrades:[]}];
    }
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx),mode);
    ctx.allocLink=link;
    const before=JSON.stringify([p,alloc]),otherBefore=JSON.stringify(p.fills?.[1]);
    assert.equal(api.planQuantityProgress(p,0).amount,15,mode);
    assert.equal(JSON.stringify([p,alloc]),before,mode);
    const blocked=['outer-zero','actual-zero','group-wrong-total','direct-zero-ledger','hidden-execution-ledger','open-ledger','split-unproven','split-zero'].includes(mode);
    if(blocked)assert.match(api.planSaleRow(p,0),/수량 정정 불가/,mode);
    fill(0,10);
    if(blocked)assert.equal(JSON.stringify([p,alloc]),before,mode);
    else{
      assert.equal(p.fills[0].qty,20/15,mode);
      const left={strings:0.93333333,'group-strings':0.93333333,'split-rounded':0.93333367,
        'direct-zero':2.66666667,'group-zero':2.66666667,'direct-partial':1.66666667,'legacy-check':0.66666667,untouched:2.66666667};
      assert.equal(api.sharesLeft(p),left[mode],mode);
      assert.equal(isa.shares,direct?90:mode==='group-strings'?82:77,mode);
    }
    assert.equal(JSON.stringify(p.fills?.[1]),otherBefore,mode+' 원본 표현 유지');
    fill(0,0);
    assert.equal(p.fills?.[0],undefined,mode);assert.equal(alloc.trades?.['sell:sale:0'],undefined,mode);
    assert.equal(isa.shares,direct?100:mode.startsWith('group-')?92:87,mode);
  }
});

test('옛 BTC 평가액 ETF 정정은 당시 근거로 정확한 예약을 유지하고 중복 sourceQty를 쓰지 않는다',()=>{
  for(const mode of ['wrong-source','no-fixed-rate','exact-boundary']){
    const {p,ctx,api,alloc,isa,prices,fill,link}=accountSale(),key='sell:sale:0',edge=mode==='exact-boundary';
    const stages=edge?8:30;
    Object.assign(p,{ticker:'BTC-USD',holdings:[],valueKrw:edge?9.6:10,valueBase:60000,startPrice:60000,endPrice:50000,fx:1000,stages,checked:Array(stages).fill(false)});
    prices.stocks['111111'].close=edge?4000:1000;fill(0,3);
    assert.equal(p.checked[0],true,mode);
    delete p.sellTargetId;delete p.sellAccountId;
    const f=p.fills[0];delete f.execution.qty;f.execution.sourceQty=0.002;
    if(mode==='no-fixed-rate')delete f.execution.fx;
    if(edge){
      f.plannedValue=0.1;f.value=0.1;
      for(let i=1;i<6;i++){
        p.fills[i]={plannedValue:0.1,value:0.1,price:60000,execution:{ticker:'111111',sourcePrice:60000,fx:1000,plannedQty:3,qty:3}};
        p.checked[i]=true;
      }
    }
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx),mode);
    ctx.allocLink=link;
    const before=JSON.stringify([p,alloc]);
    assert.equal(api.planQuantityProgress(p,0).amount,3,mode);
    assert.equal(JSON.stringify([p,alloc]),before,mode);
    fill(0,2);
    if(mode==='no-fixed-rate'){
      assert.match(api.planSaleRow(p,0),/수량 정정 불가/);
      assert.equal(JSON.stringify([p,alloc]),before,mode);
    }else{
      const prior=api.planSourceQuantityProgress(p,0),expected=edge?1/60000:0.00005555555555555555;
      assert.equal(prior.target,expected,mode);assert.equal(prior.amount,expected*(2/3),mode);
      assert.equal(Object.hasOwn(p.fills[0].execution,'sourceQty'),false);
      const open=Array.from({length:stages-(edge?6:1)},(_,i)=>api.planQuantityProgress(p,i+(edge?6:1)).target);
      assert.equal(open.reduce((n,q)=>n+Math.round(q*1e8),0)/1e8,edge?0.0015:0.0016,mode);
      assert.equal(alloc.trades[key].items[0].shares,-2);assert.equal(isa.shares,98);
    }
    fill(0,0);assert.equal(p.fills?.[0],undefined,mode);assert.equal(alloc.trades,undefined,mode);assert.equal(isa.shares,100,mode);
  }
});

test('옛 단일 ETF의 문자열 주수는 조회만으로 바뀌지 않고 완료·누적 입력·취소에 쓰인다',()=>{
  for(const [target,amount] of [['15','1'],['15',1],[15,'1']]){
    const {p,ctx,api,isa,alloc,fill,prices}=accountSale(),key='sell:sale:0';
    prices.stocks['111111'].close=20000;fill(0,1);Object.assign(p.fills[0].execution,{plannedQty:target,qty:amount});
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx));
    const before=JSON.stringify([p,alloc]),progress=api.planQuantityProgress(p,0);
    assert.equal(progress.target,15);assert.equal(progress.amount,1);
    assert.match(api.planSaleRow(p,0),/남은 14주/);
    assert.equal(JSON.stringify([p,alloc]),before);
    fill(0,progress.target);
    assert.equal(p.checked[0],true);assert.equal(alloc.trades[key].qty,15);assert.equal(isa.shares,85);
    fill(0,2);assert.equal(p.checked[0],false);assert.equal(alloc.trades[key].qty,2);assert.equal(isa.shares,98);
    fill(0,0);assert.equal(p.fills,undefined);assert.equal(alloc.trades,undefined);assert.equal(isa.shares,100);
  }
});

test('평가액 BTC의 옛 ETF 체결 주수는 기준 BTC 예약량에 들어가지 않는다',()=>{
  const r=accountSale(),{p,ctx,api,prices,isa,alloc}=r;
  Object.assign(p,{id:'btc',ticker:'BTC-USD',holdings:[],valueKrw:10,valueBase:60000,startPrice:60000,endPrice:50000,fx:1000,stages:30,checked:Array(30).fill(false)});
  prices.stocks['111111'].close=1000;
  r.fill(0,1);
  const fill=p.fills[0],key='sell:btc:0';
  assert.equal(fill.execution.plannedQty,3);assert.equal(fill.execution.sourceQty,0.00005555555555555555);
  assert.equal(fill.plannedValue,1/3);assert.equal(fill.value,1/9);
  assert.equal(alloc.trades[key].qty,1);assert.equal(isa.shares,99);
  delete p.sellAccountId;delete p.sellTargetId;
  assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx));
  const before=JSON.stringify([p,alloc]);
  const open=()=>Array.from({length:29},(_,i)=>api.planQuantityProgress(p,i+1).target);
  const total=()=>open().reduce((n,q)=>n+Math.round(q*1e8),0)/1e8;
  assert.equal(total(),0.0016);
  assert.equal(open().filter(q=>q===0.0001).length,16);
  assert.equal(JSON.stringify([p,alloc]),before,'읽기만으로 기록을 바꾸지 않는다');
  assert.equal(api.planSourceQuantityProgress(p,0).target,fill.execution.sourceQty);
  const oldSourceQty=fill.execution.sourceQty;
  delete fill.execution.sourceQty;
  assert.equal(total(),0.0016,'옛 실행에 기준 예정량이 없으면 저장된 예정액으로만 환산');
  fill.execution.sourceQty=oldSourceQty;
  assert.equal(api.planQuantityProgress(p,0).remaining,2,'연결을 제거해도 옛 회차는 ETF 단위');
  assert.match(api.planSaleRow(p,0),/남은 2주[\s\S]*class="purchase-qty">3주<\/div>/);
  assert.doesNotMatch(api.planSaleRow(p,0),/[23] BTC/);
  r.fill(0,3);assert.equal(p.checked[0],true);assert.equal(isa.shares,97);assert.equal(alloc.trades[key].qty,3);assert.equal(total(),0.0016);
  r.fill(0,0);assert.equal(p.fills,undefined);assert.equal(alloc.trades,undefined);assert.equal(isa.shares,100);
  assert.equal(Array.from({length:30},(_,i)=>api.planQuantityProgress(p,i).target).filter(q=>q===0.0001).length,16);
});

test('옛 ETF 기준 체결 비율과 예약량은 자동·직접 환율 변경과 정정 뒤에도 고정된다',()=>{
  const r=accountSale(),{p,ctx,api,prices,isa,alloc}=r;
  Object.assign(p,{id:'btc',ticker:'BTC-USD',holdings:[],valueKrw:10,valueBase:60000,startLabel:'직접',endLabel:'직접',startPrice:60000,endPrice:50000,fx:1000,stages:30,checked:Array(30).fill(false)});
  prices.stocks['111111'].close=1000;
  r.fill(0,1);delete p.sellTargetId;delete p.sellAccountId;
  const source=p.fills[0].execution.sourceQty,sourceRow=()=>api.planSourceQuantityProgress(p,0);
  const openTotal=()=>Array.from({length:29},(_,i)=>api.planQuantityProgress(p,i+1).target).reduce((n,q)=>n+Math.round(q*1e8),0)/1e8;
  assert.equal(sourceRow().amount,source*(1/3));
  r.fill(0,3);assert.equal(sourceRow().amount,source);
  const recorded=()=>JSON.stringify([p.fills,alloc]),full=recorded(),setSpot=(rate,day)=>{
    ctx.priceData={...ctx.priceData,updatedAt:`2026-10-${day}T12:00:00Z`,fx:planSpot(rate,`2026-10-${day}`)};
    vm.runInContext('fillPrices(state,priceData)',ctx);
    assert.equal(p.fx,rate);
  };
  setSpot(949,'03');
  assert.equal(sourceRow().amount,source);
  assert.equal(openTotal(),0.0017);assert.equal(recorded(),full);
  api.openPlanDialog(p);r.type('fx','1100');r.submit();
  assert.equal(p.fx,1100);assert.equal(sourceRow().amount,source);
  assert.equal(openTotal(),0.0014);assert.equal(recorded(),full);
  r.fill(0,2);assert.equal(sourceRow().amount,source*(2/3));assert.equal(isa.shares,98);
  const partial=recorded();
  setSpot(948,'04');assert.equal(sourceRow().amount,source*(2/3));assert.equal(openTotal(),0.0017);
  assert.equal(recorded(),partial);
  r.fill(0,0);assert.equal(alloc.trades,undefined);assert.equal(isa.shares,100);assert.equal(p.fills,undefined);
});

test('기준 근거가 일부 없는 옛 ETF는 당시 환율을 우선하고 없을 때만 현재 환율로 추정한다',()=>{
  const {p,api}=accountSale();
  Object.assign(p,{ticker:'BTC-USD',holdings:[],valueKrw:10,valueBase:60000,startPrice:60000,endPrice:50000,fx:949,stages:30,checked:Array(30).fill(false)});
  delete p.sellAccountId;delete p.sellTargetId;
  const execution={sourcePrice:60000,fx:1000,plannedQty:3,qty:1,ticker:'111111'};
  p.fills={0:{plannedValue:1/3,value:1/9,price:60000,execution}};
  const source=()=>api.planSourceQuantityProgress(p,0);
  const savedTarget=source().target;
  assert.equal(savedTarget,(1/3)*1e4/60000000);assert.equal(source().amount,savedTarget*(1/3));
  p.fx=1100;assert.equal(source().target,savedTarget);
  delete execution.qty;
  assert.equal(source().amount,0.00001852,'비율 근거 없으면 당시 금액과 환율을 사용');
  delete execution.fx;
  assert.notEqual(source().target,savedTarget,'당시 환율도 없으면 현재 환율 추정');
  p.fx=949;execution.sourceQty=1/18000;p.fills[0].value=1/3;
  assert.equal(source().amount,execution.sourceQty,'저장된 기준 예정량을 넘어 추정하지 않는다');
});

test('옛 ETF 기준량을 당시 금액으로 복원할 때 사토시 미만도 초과 배정을 막는다',()=>{
  const {p,api}=accountSale();
  Object.assign(p,{ticker:'BTC-USD',holdings:[],valueKrw:9.6,valueBase:60000,startPrice:60000,endPrice:50000,fx:1000,stages:4,checked:Array(4).fill(false)});
  delete p.sellAccountId;delete p.sellTargetId;
  const e={sourcePrice:60000,fx:1000,plannedQty:3,qty:1,ticker:'111111'};
  p.fills={0:{plannedValue:0.600006,value:0.200002,price:60000,execution:e}};
  const sum=()=>[1,2,3].reduce((n,i)=>n+Math.round(api.planQuantityProgress(p,i).target*1e4),0);
  assert.equal(api.planSourceQuantityProgress(p,0).target,0.000100001);
  assert.equal(sum(),14);
  p.fills[0].plannedValue=0.6;assert.equal(sum(),15);
});

function legacyBtcValueReservation(stages, plannedValues){
  const r=accountSale(),{p,ctx,api}=r;
  Object.assign(p,{ticker:'BTC-USD',holdings:[],valueKrw:9.6,valueBase:60000,startPrice:60000,endPrice:50000,fx:1000,stages,checked:Array.from({length:stages},(_,i)=>i<plannedValues.length)});
  delete p.sellAccountId;delete p.sellTargetId;
  p.fills=Object.fromEntries(plannedValues.map((plannedValue,i)=>[i,{plannedValue,value:plannedValue,price:60000,execution:{sourcePrice:60000,fx:1000,plannedQty:3,qty:3,ticker:'111111'}}]));
  const saved=JSON.stringify(p),sum=()=>Array.from({length:stages-plannedValues.length},(_,i)=>api.planQuantityProgress(p,i+plannedValues.length).target).reduce((n,q)=>n+Math.round(q*1e4),0);
  assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state)',ctx));
  return {...r,saved,sum};
}
test('옛 ETF 백업의 숫자 문자열은 숫자 금액과 같은 단위로 예약한다',()=>{
  for(const plannedValue of ['0.6',0.6]){
    const r=legacyBtcValueReservation(4,[plannedValue]);
    r.p.checked[0]=false;r.p.fills[0].execution.qty=1;
    r.p.fills[0].value=typeof plannedValue==='string'?'0.2':0.2;
    const before=JSON.stringify(r.p);
    assert.equal(r.sum(),15);
    assert.equal(JSON.stringify(r.p),before,'읽는 동안 백업 표현을 바꾸지 않는다');
  }
});
test('옛 ETF 예약량은 정확한 분수로 합쳐 실제 경계를 넘을 때만 배정을 줄인다',()=>{
  const r=legacyBtcValueReservation(8,Array(6).fill(0.1));
  assert.equal(r.sum(),15,'1/60000 BTC 여섯 개는 정확히 0.0001');
  assert.equal(JSON.stringify(r.p),r.saved);
  r.p.fills[0].plannedValue='0.10000000000000002';
  assert.equal(r.sum(),14,'정확한 합계가 경계를 넘으면 배정 단위를 하나 줄인다');
});

test('옛 ETF 기준 예정량의 사토시 미만은 합친 뒤 배정 경계를 판단한다',()=>{
  const {p,api}=accountSale();
  Object.assign(p,{ticker:'BTC-USD',holdings:[],valueKrw:9.6,valueBase:60000,startPrice:60000,endPrice:50000,fx:1000,stages:4,checked:[false,false,false,false]});
  delete p.sellTargetId;delete p.sellAccountId;
  const fill=sourceQty=>({plannedValue:0.3,value:0.1,price:60000,execution:{sourceQty,sourcePrice:60000,plannedQty:3,qty:1,ticker:'111111'}});
  p.fills={0:fill(0.0000500049),1:fill(0.0000499951)};
  const available=()=>[2,3].reduce((n,i)=>n+Math.round(api.planQuantityProgress(p,i).target*1e4),0);
  assert.equal(available(),15,'기준 예정량 합이 정확히 0.0001 BTC면 0.0015 BTC 배정');
  p.fills[1].execution.sourceQty=0.0000499952;
  assert.equal(available(),14,'합이 경계를 넘으면 초과 배정하지 않음');
});

test('실행 없는 옛 BTC 평가액 기록은 확인된 BTC 원장만 수량으로 읽는다',()=>{
  const {api,p,alloc,prices,it}=partialSale({bitcoin:true});
  p.holdings=[];p.valueKrw=0.2;p.valueBase=10000;
  p.fills={0:{plannedValue:0.1,value:0.00002,price:10000}};
  api.applyTrade(alloc,prices,'sell:sale:0',{ticker:'BTC-USD',sign:-1,qty:0.00004,price:10000,currency:'KRW'},'가상 매도',[{id:it.id,unit:'shares',n:0.00004}]);
  assert.equal(api.planSourceQuantityProgress(p,0).amount,0.00004);
  alloc.trades['sell:sale:0'].items[0].converted=true;
  assert.equal(api.planSourceQuantityProgress(p,0).amount,0.00002);
  delete alloc.trades['sell:sale:0'].items[0].converted;
  it.tradeTicker='111111';
  assert.equal(api.planSourceQuantityProgress(p,0).amount,0.00002);
});

test('매도 계좌 선택: 기준 2주를 기존 계좌 ETF 30주로 환산하고 부분 체결·추가·취소를 해당 항목에만 반영한다',()=>{
  const r=accountSale(),before=JSON.stringify([r.p,r.alloc]);
  assert.equal(r.api.planQuantityProgress(r.p,0).target,30);assert.equal(r.api.planSaleExecution(r.p,0).ticker,'111111');assert.equal(JSON.stringify([r.p,r.alloc]),before);
  r.fill(0,12);assert.equal(r.isa.shares,88);assert.equal(r.pension.shares,80);assert.equal(r.p.checked[0],false);
  assert.equal(r.api.planQuantityProgress(r.p,0).remaining,18);assert.equal(r.api.sharesLeft(r.p),3.2,'기준 수량 환산도 소수부를 보존');
  assert.equal(r.alloc.trades['sell:sale:0'].items[0].id,'isa-etf');assert.equal(r.alloc.trades['sell:sale:0'].qty,12);
  r.prices.stocks['111111'].close=20000;r.ctx.priceData.stocks.AAA.close=200;r.p.fx=2000;r.p.startPrice=200;
  assert.equal(r.api.planQuantityProgress(r.p,0).target,30);assert.equal(r.p.fills[0].execution.price,10000);
  for(const n of [31,1.5,-1,NaN]){r.fill(0,n);assert.equal(r.isa.shares,88);}
  r.fill(0,30);assert.equal(r.isa.shares,70);assert.equal(r.p.checked[0],true);assert.equal(r.pension.shares,80);
  r.fill(0,0);assert.equal(r.isa.shares,100);assert.equal(r.p.fills,undefined);assert.equal(r.alloc.trades,undefined);
});

test('평가액 추종 ETF 매도: 회차당 기준 ETF 1주 미만이어도 실제 ETF 주수로 환산한 뒤 내림한다',()=>{
  const r=accountSale();Object.assign(r.p,{holdings:[],valueKrw:300,valueBase:100,stages:30,checked:Array(30).fill(false)});r.isa.shares=1000;
  const before=JSON.stringify([r.p,r.alloc]);
  assert.equal(r.api.planSourceQuantityProgress(r.p,0).target,0,'기준 ETF를 직접 팔면 정수 주수로 내림');
  assert.deepEqual(Array.from({length:30},(_,i)=>r.api.planQuantityProgress(r.p,i).target),Array(30).fill(10),'10만원씩 30회 → 실제 ETF 10주씩');
  assert.ok(Math.abs(r.api.planSaleExecution(r.p,0).sourceQty-2/3)<1e-12);
  assert.equal(JSON.stringify([r.p,r.alloc]),before,'조회로 저장 기록을 바꾸지 않는다');
  r.ctx.priceData.stocks.AAA.close=120;
  assert.equal(r.api.planQuantityProgress(r.p,0).target,12,'기준 현재가를 반영');
  delete r.ctx.priceData.stocks.AAA;
  assert.equal(r.api.planQuantityProgress(r.p,0).target,10,'시세가 없으면 회차 기준가로 환산');
  assert.equal(r.api.planQuantityProgress(r.p,29).target,9);
  r.p.salePct=50;assert.equal(r.api.planQuantityProgress(r.p,0).target,5);
  r.isa.shares=3;assert.equal(r.api.planQuantityProgress(r.p,0).target,3,'보유량 한도 유지');
  delete r.prices.stocks['111111'];assert.equal(r.api.planQuantityProgress(r.p,0).target,null,'실제 ETF 시세 없이는 계산하지 않는다');
});

test('평가액 추종 ETF 매도: 부분 체결·수량 고정·추가 체결·취소가 실제 ETF 주수로 동작한다',()=>{
  const r=accountSale();Object.assign(r.p,{holdings:[],valueKrw:20,valueBase:100});
  assert.equal(r.api.planQuantityProgress(r.p,0).target,10);
  r.fill(0,4);assert.equal(r.isa.shares,96);assert.equal(r.pension.shares,80);assert.equal(r.p.checked[0],false);
  assert.equal(r.p.fills[0].value,4);assert.equal(r.api.planQuantityProgress(r.p,0).remaining,6);
  r.ctx.priceData.stocks.AAA.close=200;r.prices.stocks['111111'].close=20000;r.p.fx=2000;r.p.startPrice=200;
  assert.equal(r.api.planQuantityProgress(r.p,0).target,10);assert.equal(r.p.fills[0].execution.price,10000);
  r.fill(0,10);assert.equal(r.isa.shares,90);assert.equal(r.p.checked[0],true);
  r.fill(0,0);assert.equal(r.isa.shares,100);assert.equal(r.p.fills,undefined);assert.equal(r.alloc.trades,undefined);
});

test('연결된 직접 보유 종목은 실제 보유량을 쓰고 옛 체결 기록은 기준 ETF 단위를 유지한다',()=>{
  const r=accountSale();Object.assign(r.p,{holdings:[],valueKrw:20,valueBase:100});r.isa.ticker='AAA';
  assert.equal(r.api.planQuantityProgress(r.p,0).target,50,'연결된 실제 보유 100주를 2회로 나눈다');
  r.isa.ticker='111111';r.p.checked[0]=true;
  assert.equal(r.api.planQuantityProgress(r.p,0).target,0,'옛 완료 회차는 기준 ETF 단위 유지');
  r.p.checked[0]=false;delete r.p.sellTargetId;delete r.p.sellAccountId;
  assert.equal(r.api.planQuantityProgress(r.p,0).target,0);
});

test('계좌를 바꿔도 이미 체결한 회차는 원래 계좌에 남고 새 회차만 새 계좌 ETF를 사용한다',()=>{
  const r=accountSale();r.fill(0,12);r.p.sellAccountId='pension';r.p.sellTargetId='pension-etf';
  assert.equal(r.api.planQuantityProgress(r.p,0).execution.targetId,'isa-etf');assert.equal(r.api.planQuantityProgress(r.p,1).target,20,'환산은 두 ETF의 현재가를 사용하고 회차 기준가는 유지');
  r.fill(1,9);assert.equal(r.pension.shares,71);assert.equal(r.isa.shares,88);
  r.fill(0,30);assert.equal(r.isa.shares,70);assert.equal(r.pension.shares,71);
  r.fill(0,0);r.fill(1,0);assert.equal(r.isa.shares,100);assert.equal(r.pension.shares,80);
});

test('매도 ETF 시세·보유 부족·계좌 미선택·삭제를 처리하고 일반 기준 ETF 기록을 바꾸지 않는다',()=>{
  const r=accountSale();r.isa.shares=5;assert.equal(r.api.planQuantityProgress(r.p,0).target,5);assert.equal(r.api.planSaleExecution(r.p,0).capped,true);
  r.isa.shares=0;assert.equal(r.api.planQuantityProgress(r.p,0).target,0);r.fill(0,1);assert.equal(r.p.fills,undefined);
  r.isa.shares=100;delete r.prices.stocks['111111'];assert.equal(r.api.planQuantityProgress(r.p,0).target,null);r.fill(0,1);assert.equal(r.isa.shares,100);
  r.isa.ticker='AAA';r.isa.tradeTicker='111111';r.isa.tradePrice=10000;r.isa.tradePriceAt='2026-10-08';assert.equal(r.api.planQuantityProgress(r.p,0).target,50);
  delete r.p.sellTargetId;assert.equal(r.api.planQuantityProgress(r.p,0).target,50,'기준 티커가 연결됐으면 계좌 선택 없이 포함');
  delete r.p.sellAccountId;assert.equal(r.api.planQuantityProgress(r.p,0).target,50);
  r.isa.ticker='111111';assert.equal(r.api.planQuantityProgress(r.p,0).target,2,'연결 없는 기존 계획은 그대로');
  r.p.sellTargetId='gone';assert.equal(r.api.planQuantityProgress(r.p,0).target,null);
  r.p.checked[0]=true;assert.equal(r.api.planQuantityProgress(r.p,0).target,2,'옛 완료 회차는 기준 ETF 단위 유지');
});

test('분할매도: 계획 10주 중 7주만 체결하면 7주만 빼고 3주는 미완료로 남긴다',()=>{
  const {api,p,it,alloc,fill}=partialSale();const before=JSON.stringify(p);api.planStageProgress(p,0);assert.equal(JSON.stringify(p),before);
  fill(7);assert.equal(it.shares,13);assert.equal(api.sharesLeft(p),13);assert.equal(p.checked[0],false);
  assert.equal(p.fills[0].plannedQty,10);assert.equal(api.planStageProgress(p,0).remaining,3);
  assert.equal(alloc.trades['sell:sale:0'].qty,7);
  fill(9);assert.equal(it.shares,11,'추가 2주만 차감');
  fill(10);assert.equal(it.shares,10);assert.equal(p.checked[0],true);
  fill(7);assert.equal(it.shares,13,'완료 체결량 정정도 차이만 복원');assert.equal(p.checked[0],false);
  fill(0);assert.equal(it.shares,20);assert.equal(api.sharesLeft(p),20);
  assert.equal(p.fills,undefined);assert.equal(alloc.trades,undefined);
});

test('분할매도: 부분 체결 뒤 가격이 바뀌어도 원래 주문 수량·가격을 유지한다',()=>{
  const {api,p,it,fill}=partialSale();fill(7);p.startPrice=20000;
  assert.equal(api.planStageProgress(p,0).remaining,3);assert.equal(api.planStageProgress(p,0).trade.price,10000);
  for(const n of [11,7.5,-1,NaN,Infinity]){fill(n);assert.equal(it.shares,13);}
  fill(10);assert.equal(it.shares,10);
  const small={...p,holdings:[{shares:1}],stages:3,checked:[false,false,false]};delete small.fills;
  assert.equal(api.planStageProgress(small,1).target,0,'수량 0주 회차와 보유량 미입력은 구분');
});

test('분할매도: 비트코인 네 자리 체결·잔량·취소를 자산 배분에 정확히 처리한다',()=>{
  const {api,p,it,fill}=partialSale({bitcoin:true});fill(0.007);
  assert.equal(it.shares,0.013);assert.equal(api.sharesLeft(p),0.013);assert.equal(api.planStageProgress(p,0).remaining,0.003);
  fill(0.00701);assert.equal(it.shares,0.013,'최소 단위보다 작은 수량은 거부');
  fill(0.01);assert.equal(it.shares,0.01);assert.equal(p.checked[0],true);
  fill(0);assert.equal(it.shares,0.02);
});

test('분할매도: 옛 BTC 잔량 완료와 취소를 사토시 단위로 자산 배분에 반영한다',()=>{
  const {api,p,it,alloc,prices,fillQuantity}=partialSale({bitcoin:true});
  p.fills={0:{plannedQty:0.01004321,qty:0.01001321,price:10000}};
  api.applyTrade(alloc,prices,'sell:sale:0',{sign:-1,qty:0.01001321,price:10000,currency:'KRW'},'가상 매도',[{id:it.id,unit:'shares',n:0.01001321}]);
  assert.equal(it.shares,0.00998679);
  fillQuantity(0.01004321);
  assert.equal(it.shares,0.00995679);
  assert.equal(alloc.trades['sell:sale:0'].qty,0.01004321);
  assert.equal(p.checked[0],true);
  fillQuantity(0);
  assert.equal(it.shares,0.02);
  assert.equal(p.fills,undefined);
});

test('옛 직접 BTC 체결의 숫자/문자열 혼합도 보유·평가액 두 계획에서 실제 원장을 완료하고 취소한다',()=>{
  for(const valued of [false,true])for(const [plannedQty,qty] of [
    ['0.01004321','0.01001321'],[0.01004321,'0.01001321'],['0.01004321',0.01001321]
  ]){
    const {api,ctx,p,it,alloc,prices,fillQuantity}=partialSale({bitcoin:true});
    if(valued)Object.assign(p,{holdings:[],valueKrw:0.02,valueBase:10000});
    p.notify={start:true};
    p.fills={0:{plannedQty,qty,price:10000,...(valued?{plannedValue:'0.01004321',value:'0.01001321'}:{})}};
    const key='sell:sale:0';
    api.applyTrade(alloc,prices,key,{sign:-1,qty:0.01001321,price:10000,currency:'KRW'},'가상 매도',[{id:it.id,unit:'shares',n:0.01001321}]);
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx));
    for(const f of ['rebuy.js','trade-alerts.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',f),'utf8'),ctx);
    const alert=()=>vm.runInContext('buildTradeAlertRules(state,null).some(r=>r.id==="trade:plan:sale:0")',ctx);
    assert.equal(alert(),true);
    const before=JSON.stringify([p,alloc]);
    assert.equal(api.planQuantityProgress(p,0).remaining,0.00003);
    assert.equal(JSON.stringify([p,alloc]),before,'읽기만 해서는 기존 백업이 바뀌지 않는다');
    fillQuantity(0.01002321);assert.equal(JSON.stringify([p,alloc]),before,'저장된 값과 다른 새 8자리 값은 거절');
    fillQuantity(0.01004321);
    assert.equal(alloc.trades[key].qty,0.01004321);
    assert.equal(it.shares,0.00995679);assert.equal(p.checked[0],true);assert.equal(alert(),false);
    fillQuantity(0);
    assert.equal(alloc.trades,undefined);assert.equal(it.shares,0.02);assert.equal(p.fills,undefined);assert.equal(alert(),true);
  }
});

test('분할매도: 평가액만 있는 계획도 부분 체결액과 남은 금액을 분리한다',()=>{
  const {api,p,it,fill}=partialSale({valueOnly:true});fill(7);
  assert.equal(it.amount,13);assert.equal(api.planStageProgress(p,0).remaining,3);assert.equal(p.checked[0],false);
  p.startPrice=20000;assert.equal(api.planStageProgress(p,0).target,10,'첫 체결 때 예정액도 고정');
  fill(10);assert.equal(it.amount,10);assert.equal(p.checked[0],true);
  fill(0);assert.equal(it.amount,20);
});

test('분할매도: 연결된 금액 보유 항목도 실제 ETF 주수로 입력하고 금액을 자동 계산한다',()=>{
  const {api,p,it,fillQuantity}=partialSale({valueOnly:true});
  assert.equal(api.planQuantityProgress(p,0).target,10);
  fillQuantity(7);assert.equal(it.amount,13);assert.equal(p.fills[0].execution.qty,7);assert.equal(p.fills[0].execution.plannedQty,10);
  assert.equal(api.planQuantityProgress(p,0).remaining,3);assert.equal(p.checked[0],false);
  assert.match(api.planSaleRow(p,0,''),/누적 체결 수량 \(주\)/);assert.doesNotMatch(api.planSaleRow(p,0,''),/금액 \(만원\)/);
  p.fx=2000;fillQuantity(10);assert.equal(it.amount,10);assert.equal(p.checked[0],true);
  fillQuantity(0);assert.equal(it.amount,20);
  p.startPrice=18000;
  assert.equal(api.planQuantityProgress(p,0).target,10,'매도 기준가 변경으로 실제 보유량을 다시 환산하지 않는다');
  fillQuantity(10);assert.equal(p.checked[0],true);assert.equal(it.amount,10);
});

function groupSale({stages=7,a=53,b=34,native=0,salePct=100}={}){
  const r=accountSale();Object.assign(r.p,{holdings:[],valueKrw:12,stages,checked:Array(stages).fill(false),salePct});
  Object.assign(r.isa,{ticker:'AAA',tradeTicker:'111111',shares:a});Object.assign(r.pension,{ticker:'AAA',tradeTicker:'111111',shares:b});
  r.native={id:'direct',name:'가상 직접 보유',ticker:'AAA',shares:native};r.alloc.groups.push({id:'direct-account',name:'예시 일반 계좌',items:[r.native]});
  r.member=(i,id,n)=>r.api.recordPlanGroupFill(r.p,i,new Map([[id,n]]),false,()=>{});
  r.finish=i=>{const e=r.api.planSaleExecution(r.p,i);r.api.recordPlanGroupFill(r.p,i,new Map(e.rows.map(row=>[row.targetId,row.plannedQty])),true,()=>{});};
  return r;
}

function detachedGroupSale({filled=4,stageCount=1}={}){
  const r=groupSale({a:4,b:15,stages:stageCount}),notices=[],questions=[];
  r.ctx.allocLink=r.link;
  r.ctx.toast=message=>notices.push(message);r.ctx.alert=message=>notices.push(message);
  let confirmAnswer=true;
  r.ctx.confirm=message=>{questions.push(message);return confirmAnswer;};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/linked-records.js'),'utf8'),r.ctx);
  const key='sell:sale:0';
  r.member(0,r.isa.id,filled);
  const snap=()=>JSON.stringify([r.p,r.alloc]);
  const executionRow=()=>r.p.fills?.[0]?.execution?.rows.find(row=>row.targetId===r.isa.id);
  const ledgerRow=()=>r.alloc.trades?.[key]?.items.find(row=>row.id===r.isa.id);
  const deleteAccount=()=>{r.alloc.groups[0].items=[];};
  return {...r,key,notice:notices,questions,snap,executionRow,ledgerRow,deleteAccount,setConfirm:v=>{confirmAnswer=v;}};
}
test('삭제된 통합 매도 행의 실행·원장을 보존하며 다른 계좌의 추가·정정·개별 취소를 저장한다',()=>{
  const r=detachedGroupSale();
  const original=[r.executionRow(),r.ledgerRow()].map(JSON.stringify);
  assert.equal(r.isa.shares,0);
  r.deleteAccount();
  for(const [n,held] of [[5,10],[3,12],[0,15]]){
    r.member(0,r.pension.id,n);
    assert.equal(r.pension.shares,held,'현재 계좌에만 차이를 반영한다');
    assert.deepEqual([r.executionRow(),r.ledgerRow()].map(JSON.stringify),original);
    assert.deepEqual(r.alloc.groups[0].items,[]);
    assert.equal(r.p.fills[0].execution.rows.find(x=>x.targetId===r.pension.id).qty,n);
    const pair={planner:r.ctx.state,assets:{allocation:r.alloc}};
    r.ctx.fixture=pair;assert.doesNotThrow(()=>vm.runInContext('linkedRecords.assertPaired(fixture)',r.ctx));
  }
});
test('삭제된 통합 매도 행을 바꾸면 안내하고 기록을 보존한다',()=>{
  const r=detachedGroupSale();
  r.deleteAccount();
  const before=r.snap();
  for(const n of [3,0,NaN])r.member(0,r.isa.id,n);
  assert.equal(r.snap(),before);
  assert.ok(r.notice.some(s=>s.includes('삭제된 자산 항목')));
  assert.equal(r.questions.length,0,'한 계좌 수정은 전체 취소 확인으로 대체하지 않는다');
});
test('통합 매도 전체 체크는 삭제된 계좌를 늘리지 않고 남은 계좌만 채운다',()=>{
  for(const qty of [4,2]){
    const r=detachedGroupSale({filled:qty});
    r.deleteAccount();
    const retained=[r.executionRow(),r.ledgerRow()].map(JSON.stringify);
    r.finish(0);
    assert.equal(r.pension.shares,0);
    assert.equal(r.p.checked[0],qty===4);
    assert.deepEqual([r.executionRow(),r.ledgerRow()].map(JSON.stringify),retained);
    if(qty===2)assert.ok(r.notice.some(s=>s.includes('잔량')));
  }
});
test('삭제 계좌가 있는 회차 전체 취소는 명시 확인하고 남은 계좌만 되돌린다',()=>{
  const r=detachedGroupSale();
  r.member(0,r.pension.id,5);
  r.deleteAccount();
  const before=r.snap();
  r.setConfirm(false);
  r.api.recordPlanQuantity(r.p,0,0,()=>{});
  assert.equal(r.snap(),before);
  assert.match(r.questions.at(-1),/삭제된 자산 항목/);
  r.setConfirm(true);
  r.api.recordPlanQuantity(r.p,0,0,()=>{});
  assert.equal(r.p.fills,undefined);assert.equal(r.p.checked[0],false);
  assert.equal(r.alloc.trades?.[r.key],undefined);
  assert.deepEqual(r.alloc.groups[0].items,[]);assert.equal(r.pension.shares,15);
});

test('삭제된 계좌의 원장이 한 행이라도 확인되지 않으면 통합 반영을 저장하지 않는다',()=>{
  for(const mode of ['orphan','duplicate','duplicate-live-id']){
    const r=detachedGroupSale();
    r.deleteAccount();
    if(mode==='orphan')r.alloc.trades[r.key].items.push({id:'other-deleted',shares:-1});
    if(mode==='duplicate')r.alloc.trades[r.key].items.push({...r.ledgerRow()});
    if(mode==='duplicate-live-id')r.alloc.groups[0].items.push({...r.pension});
    const snap=r.snap();r.member(0,r.pension.id,5);
    assert.equal(r.snap(),snap,mode);assert.ok(r.notice.length,mode);
  }
});
test('없는 계좌의 보존 행은 새 적용에 쓰지 않고 비어 있던 반영은 만들지 않는다',()=>{
  const r=detachedGroupSale();
  r.deleteAccount();
  // 구형 기록: 플래너 체결만 있는 행(자산 반영 없음).
  delete r.alloc.trades[r.key];
  const saved=JSON.stringify(r.executionRow());
  r.member(0,r.pension.id,2);
  assert.equal(r.pension.shares,13);
  assert.equal(JSON.stringify(r.executionRow()),saved);
  assert.ok(!r.ledgerRow());
  assert.equal(r.alloc.trades[r.key].qty,6);
});
test('삭제 계좌의 과거 원장은 같은 행만 병합하며 전체 회차 취소 외의 새 반영·이동·정정을 차단한다',()=>{
  const r=detachedGroupSale(),key=r.key,otherKey='sell:sale:1';
  r.deleteAccount();
  const base={allocation:JSON.parse(JSON.stringify(r.alloc))};
  base.allocation.trades[otherKey]={at:'2026-10-15T00:00:00Z',qty:3,items:[{id:r.isa.id,shares:-3}]};
  const change=()=>JSON.parse(JSON.stringify(base));
  const merge=(local,remote=base)=>{r.ctx.fixtures=[local,remote,base];return vm.runInContext('mergeAssets(...fixtures)',r.ctx).doc;};
  const live=change(),snapshot=JSON.stringify(base.allocation.trades[key].items[0]);
  live.allocation.groups[1].items[0].shares-=2;
  live.allocation.trades[key].qty+=2;
  live.allocation.trades[key].items.push({id:r.pension.id,shares:-2});
  const merged=merge(live);
  assert.equal(merged.allocation.groups[1].items[0].shares,13);
  assert.equal(merged.allocation.groups[0].items.length,0);
  assert.equal(JSON.stringify(merged.allocation.trades[key].items[0]),snapshot);
  const cancelled=change();delete cancelled.allocation.trades[key];
  assert.equal(merge(cancelled).allocation.trades[key],undefined);
  assert.ok(merge(cancelled).allocation.trades[otherKey]);
  for(const mode of ['new','quantity','swap','timestamp','dropped-row','changed-other-side']){
    const bad=change(),remote=change();
    const k=bad.allocation.trades[key];
    if(mode==='new')bad.allocation.trades['sell:sale:2']={qty:1,items:[{id:r.isa.id,shares:-1}]};
    if(mode==='quantity')k.items[0].shares-=1;
    if(mode==='swap'){k.items[0].shares--;bad.allocation.trades[otherKey].items[0].shares++;}
    if(mode==='timestamp')k.at='2026-10-16T00:00:00Z';
    if(mode==='dropped-row')k.items=[];
    if(mode==='changed-other-side'){delete bad.allocation.trades[key];remote.allocation.trades[key].items[0].shares--;}
    assert.throws(()=>merge(bad,remote),/보유량을 함께 맞출 수 없어/,mode);
  }
});

test('삭제 계좌의 양쪽 동일 변경도 이전 원장과 출처별로 대조한다',()=>{
  const r=detachedGroupSale({stageCount:2});
  const copy=x=>JSON.parse(JSON.stringify(x)), otherKey='sell:sale:1';
  r.deleteAccount();
  const planner=copy(r.ctx.state),base={version:1,allocation:copy(r.alloc)};
  const trades=base.allocation.trades;
  trades[otherKey]=copy(trades[r.key]);
  planner.plans[0].fills[1]=copy(planner.plans[0].fills[0]);
  const validate=vm.runInContext('(assets,planner)=>{externalData.assets(assets);linkedRecords.assertPaired({assets,planner});}',r.ctx);
  const merge=vm.runInContext('(l,r,b,c)=>purchaseHistory.merge(l,r,b,c).doc',r.ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/purchase-history.js'),'utf8'),r.ctx);
  const alter=d=>{const next=copy(base);next.allocation.trades[r.key].items[0].shares+=d;next.allocation.trades[otherKey].items[0].shares-=d;return next;};
  const total=doc=>Object.values(doc.allocation.trades).flatMap(t=>t.items).reduce((n,row)=>n+(row.shares||0),0);
  const changed=alter(1),different=alter(-1);
  assert.equal(total(changed),total(base));
  assert.doesNotThrow(()=>validate(changed,planner),'형식과 체결 총량 검증만으로는 출처별 반영량이 확인되지 않는다');
  const selected=vm.runInContext('(doc,keys)=>new Map(keys.map(k=>[k,doc.allocation.trades?.[k]]))',r.ctx);
  const snapshots=[base,changed,different].map(JSON.stringify);
  for(const picks of [undefined,selected(changed,[r.key,otherKey]),selected(changed,[])])for(const [left,right] of [[changed,base],[base,changed],[changed,copy(changed)],[changed,different]]){
    assert.throws(()=>merge(left,right,base,picks),/보유량을 함께 맞출 수 없어/);
  }
  assert.deepEqual([base,changed,different].map(JSON.stringify),snapshots,'거부한 기록을 건드리지 않는다');
  const live=copy(base);
  live.allocation.groups[1].items[0].shares--;
  live.allocation.trades[r.key].qty++;
  live.allocation.trades[r.key].items.push({id:r.pension.id,shares:-1});
  const cancelled=copy(live);delete cancelled.allocation.trades[r.key];cancelled.allocation.groups[1].items[0].shares++;
  for(const doc of [base,live,cancelled]){
    const basis=doc===cancelled?live:base;
    for(const picks of [undefined,selected(doc,[r.key]),selected(doc,[])]){
      const result=merge(doc,copy(doc),basis,picks);
      assert.deepEqual(copy(result.allocation.trades),doc.allocation.trades);
      assert.equal(result.allocation.groups[0].items.length,0);
      assert.equal(result.allocation.groups[1].items[0].shares,doc.allocation.groups[1].items[0].shares);
    }
  }
});

test('매도 보유 목록은 실제 ETF 평가액과 전체 자산 비중을 표시하며 계획 환율·우선순위·체결로 보유 기록을 덮어쓰지 않는다',()=>{
  const r=groupSale({a:10,b:5,native:2,stages:3});r.pension.tradeTicker='222222';r.alloc.total=100;
  r.prices.fx.close=1200;r.ctx.priceData.stocks.AAA.close=50;r.prices.stocks.AAA={kind:'해외',close:50,asOf:'2026-10-08'};
  const before=JSON.stringify([r.p,r.alloc]),view=r.api.planSaleAccountView(r.p);assert.match(view,/<strong>29.5만원<\/strong>/);assert.match(view,/전체 계좌 3개 항목 · 현재 29.5%/);assert.match(view,/<strong>12만원<\/strong><small>12%<\/small>/);assert.match(view,/<strong>7.5만원<\/strong><small>7.5%<\/small>/);assert.equal(JSON.stringify([r.p,r.alloc]),before);
  r.p.fx=2500;r.api.movePlanSalePriority(r.p,r.native.id,-1,()=>{});r.api.movePlanSalePriority(r.p,r.native.id,-1,()=>{});assert.match(r.api.planSaleAccountView(r.p),/<strong>29.5만원<\/strong>/);
  r.member(0,r.native.id,1);const saved=JSON.stringify([r.p,r.alloc]);assert.match(r.api.planSaleAccountView(r.p),/현재 23.5%/);assert.equal(JSON.stringify([r.p,r.alloc]),saved,'조회가 고정 회차·보유량을 바꾸지 않음');
  r.api.recordPlanQuantity(r.p,0,0,()=>{});assert.match(r.api.planSaleAccountView(r.p),/현재 29.5%/);
  r.alloc.total=200;assert.match(r.api.planSaleAccountView(r.p),/현재 14.8%/);
});

test('분할매도 연결 카드 손익은 실제 자산 시세·평균가와 자산 환율로 합산하고 화면 조회로 기록을 바꾸지 않는다',()=>{
  const r=groupSale({a:10,b:5,native:2});r.alloc.total=100;r.isa.averagePrice=9000;r.pension.averagePrice=8000;r.native.averagePrice=40;
  r.prices.fx.close=1200;r.prices.stocks.AAA={kind:'해외',close:50,asOf:'2026-10-08'};r.p.fx=2500;
  r.ctx.priceText=(v,cur)=>cur==='USD'?`$${v.toFixed(2)}`:`${new Intl.NumberFormat('ko-KR').format(v)}원`;
  const before=JSON.stringify([r.p,r.alloc]),view=r.api.planSaleAccountView(r.p);
  assert.match(view,/<div class="sale-linked-overview"><p class="hint sale-linked-summary">/);
  assert.match(view,/보유 3개 중 3개 합산 · 달러 종목은 현재 환율 1,200원으로 환산 · 환차손익 제외/);
  assert.match(view,/손익 <b class="profit-gain">\+4.4만원<\/b> <b class="profit-gain">\+19.47%<\/b>/);
  assert.match(view,/평균 9,000원 · 손익 <b class="profit-gain">\+1만원<\/b> <b class="profit-gain">\+11.11%<\/b>/);
  assert.match(view,/평균 \$40 · 손익 <b class="profit-gain">\+2.4만원<\/b> <b class="profit-gain">\+25%<\/b>/);
  assert.equal(JSON.stringify([r.p,r.alloc]),before);
  for(const [value,shown]of [[40.26,'40.3'],[1234.95,'1,235'],[0.04,'0.04']]){r.native.averagePrice=value;assert.match(r.api.planSaleAccountView(r.p),new RegExp(`평균 \\$${shown} · 손익`),String(value));}
});
test('분할매도 연결 손익은 평균가 미입력·손실과 환율 없는 달러의 제외 개수를 표시한다',()=>{
  const r=groupSale({a:10,b:5,native:2});r.isa.averagePrice=12000;r.native.averagePrice=40;
  r.prices.stocks.AAA={kind:'해외',close:50,asOf:'2026-10-08'};r.prices.fx=null;
  const view=r.api.planSaleAccountView(r.p);
  assert.match(view,/평균매수가 미입력/);assert.match(view,/손익 환율 대기 <b class="profit-gain">\+25%<\/b>/);
  assert.match(view,/손익 <b class="profit-loss">−2만원<\/b> <b class="profit-loss">−16.67%<\/b> · 1\/3개 · 환율 없음/);
});

test('매도 보유 목록은 시세·환율 누락을 평가 대기로 표시하며 금액 보유의 평가액을 예정 주수로 대체하지 않는다',()=>{
  const r=groupSale({a:10,b:5,native:2});r.alloc.total=100;r.prices.stocks.AAA={kind:'해외',close:50,asOf:'2026-10-08'};delete r.prices.stocks['111111'];r.prices.fx=null;
  let view=r.api.planSaleAccountView(r.p);assert.match(view,/시세 대기/);assert.match(view,/환율 대기/);assert.match(view,/<strong>평가 대기<\/strong><small>—<\/small>/);
  delete r.isa.shares;r.isa.amount=7.26;r.prices.stocks['111111']={kind:'국내',close:20000,asOf:'2026-10-08'};r.prices.fx={close:1200};
  const before=JSON.stringify([r.p,r.alloc]);view=r.api.planSaleAccountView(r.p);assert.match(view,/금액으로 보유 관리/);assert.match(view,/<strong>7.3만원<\/strong><small>7.3%<\/small>/);assert.equal(JSON.stringify([r.p,r.alloc]),before);
});

test('옛 단일 매도 계좌 선택 화면에도 평가액·전체 자산 비중을 보여 주고 조회로 반영 계좌를 바꾸지 않는다',()=>{
  const r=accountSale();r.alloc.total=200;const before=JSON.stringify([r.p,r.alloc]),view=r.api.planSaleAccountView(r.p);
  assert.match(view,/id="saleAccount"/);assert.match(view,/평가액 100만원 · 전체 자산의 50%/);assert.equal(JSON.stringify([r.p,r.alloc]),before);
});

test('통합 매도: 여러 계좌의 같은 ETF 주수 전체를 균등 배분하고 평가액·선택 계좌로 제한하지 않는다',()=>{
  const r=groupSale(),before=JSON.stringify([r.p,r.alloc]),targets=Array.from({length:7},(_,i)=>r.api.planQuantityProgress(r.p,i).target);
  assert.equal(targets.reduce((n,v)=>n+v,0),87);assert.ok(Math.max(...targets)-Math.min(...targets)<=1);
  const schedule=r.api.planLinkedSaleSchedule(r.p);
  assert.equal(schedule.rows.find(x=>x.targetId===r.isa.id).planned.reduce((n,v)=>n+v,0),53);
  assert.equal(schedule.rows.find(x=>x.targetId===r.pension.id).planned.reduce((n,v)=>n+v,0),34);
  assert.equal(JSON.stringify([r.p,r.alloc]),before,'조회·화면 계산으로 저장 필드를 만들지 않는다');
  r.p.fx=2000;r.ctx.priceData.stocks.AAA.close=250;r.prices.stocks['111111'].close=20000;r.p.valueKrw=1;
  assert.deepEqual(Array.from({length:7},(_,i)=>r.api.planQuantityProgress(r.p,i).target),targets);
  assert.match(r.api.planSaleAccountView(r.p),/87주 보유/);assert.doesNotMatch(r.api.planSaleAccountView(r.p),/id="saleAccount"/);
  for(let i=0;i<7;i++)r.finish(i);
  assert.deepEqual([r.isa.shares,r.pension.shares,r.native.shares],[0,0,0]);assert.ok(r.p.checked.every(Boolean));
});

test('통합 매도: 계좌별 부분 체결·정정·전체 완료·취소가 해당 계좌에 정확히 반영된다',()=>{
  const r=groupSale(),i=4,e=r.api.planSaleExecution(r.p,i),a=e.rows.find(x=>x.targetId===r.isa.id).plannedQty,b=e.rows.find(x=>x.targetId===r.pension.id).plannedQty;
  r.member(i,r.isa.id,3);assert.deepEqual([r.isa.shares,r.pension.shares],[50,34]);assert.equal(r.p.checked[i],false);
  assert.deepEqual(JSON.parse(JSON.stringify(r.alloc.trades[`sell:sale:${i}`].items.map(x=>[x.id,x.shares]))),[[r.isa.id,-3]]);
  r.member(i,r.pension.id,2);assert.deepEqual([r.isa.shares,r.pension.shares],[50,32]);
  r.member(i,r.isa.id,1);assert.deepEqual([r.isa.shares,r.pension.shares],[52,32]);
  const locked=r.api.planSaleExecution(r.p,i);r.p.fx=2000;r.prices.stocks['111111'].close=30000;r.p.startPrice=150;
  assert.equal(r.api.planSaleExecution(r.p,i).rows.find(x=>x.targetId===r.isa.id).price,locked.rows.find(x=>x.targetId===r.isa.id).price);
  r.finish(i);assert.deepEqual([r.isa.shares,r.pension.shares],[53-a,34-b]);assert.equal(r.p.checked[i],true);
  assert.equal(Array.from({length:7},(_,i)=>r.api.planQuantityProgress(r.p,i).target).reduce((n,v)=>n+v,0),87,'고정 회차와 남은 회차의 합계 보존');
  r.api.recordPlanQuantity(r.p,i,0,()=>{});assert.deepEqual([r.isa.shares,r.pension.shares],[53,34]);assert.equal(r.p.fills,undefined);assert.equal(r.alloc.trades,undefined);
});

test('통합 매도 우선순위: 앞 계좌를 소진한 뒤 다음 계좌로 넘어가고 변경은 보유 자산을 바꾸지 않는다',()=>{
  const r=groupSale(),before=JSON.stringify(r.alloc),first=r.api.planSaleExecution(r.p,0);
  assert.deepEqual(Array.from(first.rows,x=>x.plannedQty),[13,0,0]);
  const boundary=r.api.planSaleExecution(r.p,4);assert.deepEqual(Array.from(boundary.rows,x=>x.plannedQty),[3,10,0]);
  r.api.movePlanSalePriority(r.p,r.pension.id,-1,()=>{});
  assert.deepEqual(Array.from(r.p.sellPriority),[r.pension.id,r.isa.id,r.native.id]);
  const view=r.api.planSaleAccountView(r.p);assert.match(view,/연결된 전체 보유 종목/);assert.doesNotMatch(view,/순서 초기화|resetSalePriority/,'순서 초기화 버튼 없이 화살표로 되돌림');
  assert.equal(JSON.stringify(r.alloc),before,'순서를 바꾸는 동작은 자산·체결 기록을 바꾸지 않는다');
  assert.deepEqual(Array.from(r.api.planSaleExecution(r.p,0).rows,x=>x.plannedQty),[13,0,0]);
  assert.equal(r.api.planSaleExecution(r.p,0).rows[0].targetId,r.pension.id);
  assert.deepEqual(Array.from(r.api.planSaleExecution(r.p,2).rows,x=>x.plannedQty),[9,4,0]);
  for(let i=0;i<7;i++)r.finish(i);
  assert.deepEqual([r.isa.shares,r.pension.shares],[0,0]);
});

test('통합 매도 우선순위: 매도 비중은 같은 코드의 합계에 적용하고 우선 계좌부터 목표를 채운다',()=>{
  const r=groupSale({a:11,b:11,native:5,salePct:50,stages:3});
  assert.deepEqual(Array.from(r.api.planLinkedSaleSchedule(r.p).rows,x=>x.quota),[11,0,2]);
  r.api.movePlanSalePriority(r.p,r.pension.id,-1,()=>{});
  assert.deepEqual(Array.from(r.api.planLinkedSaleSchedule(r.p).rows,x=>x.quota),[11,0,2]);
  assert.deepEqual(Array.from(r.api.planSaleExecution(r.p,0).rows,x=>[x.targetId,x.plannedQty]),[[r.pension.id,5],[r.isa.id,0],[r.native.id,0]]);
  for(let i=0;i<3;i++)r.finish(i);
  assert.deepEqual([r.isa.shares,r.pension.shares,r.native.shares],[11,0,3]);
});

test('통합 매도 우선순위: 일부 체결 후 순서를 바꿔도 고정 회차와 매도 비중의 합계를 보존한다',()=>{
  const r=groupSale({a:11,b:11,salePct:50,stages:3});r.member(0,r.isa.id,2);
  const locked=JSON.stringify(r.p.fills[0]),assets=JSON.stringify(r.alloc);
  r.api.movePlanSalePriority(r.p,r.pension.id,-1,()=>{});
  assert.equal(JSON.stringify(r.p.fills[0]),locked);assert.equal(JSON.stringify(r.alloc),assets);
  const schedule=r.api.planLinkedSaleSchedule(r.p);
  assert.equal(schedule.rows.find(x=>x.targetId===r.isa.id).quota,4);
  assert.equal(schedule.rows.find(x=>x.targetId===r.pension.id).quota,7);
  assert.equal(Array.from({length:3},(_,i)=>r.api.planQuantityProgress(r.p,i).target).reduce((a,b)=>a+b,0),11);
  for(let i=0;i<3;i++)r.finish(i);
  assert.deepEqual([r.isa.shares,r.pension.shares],[7,4]);
  for(let i=0;i<3;i++)r.api.recordPlanQuantity(r.p,i,0,()=>{});
  assert.deepEqual([r.isa.shares,r.pension.shares],[11,11]);
});

test('통합 매도 우선순위: 실제 ETF 코드가 달라도 전체 종목을 한 순서로 배정한다',()=>{
  const r=groupSale({a:20,b:15,native:5,stages:4});r.pension.tradeTicker='222222';
  r.api.movePlanSalePriority(r.p,r.native.id,-1,()=>{});r.api.movePlanSalePriority(r.p,r.native.id,-1,()=>{});
  r.api.movePlanSalePriority(r.p,r.pension.id,-1,()=>{});
  const planned=Array.from({length:4},(_,i)=>Array.from(r.api.planSaleExecution(r.p,i).rows,x=>x.plannedQty));
  assert.deepEqual(planned,[[5,5,0],[0,10,0],[0,0,10],[0,0,10]]);
  for(let i=0;i<4;i++)r.finish(i);
  assert.deepEqual([r.isa.shares,r.pension.shares,r.native.shares],[0,0,0]);
});

test('통합 매도 우선순위: 새 연결 종목은 마지막에 추가하며 삭제·중복 id와 이름 변경에도 자산 id 순서를 유지한다',()=>{
  const r=groupSale();r.p.sellPriority=['removed',r.pension.id,r.pension.id,r.isa.id];
  r.isa.name=r.pension.name='같은 종목 이름';r.alloc.groups[0].name=r.alloc.groups[1].name='같은 계좌 이름';
  const extra={id:'new',name:'새 보유',ticker:'AAA',tradeTicker:'111111',shares:6};r.alloc.groups.unshift({id:'new-account',items:[extra]});
  const before=JSON.stringify(r.p),rows=r.api.planLinkedSaleSchedule(r.p).rows;
  assert.deepEqual(Array.from(rows,x=>x.targetId),[r.pension.id,r.isa.id,extra.id,r.native.id]);
  assert.equal(rows.find(x=>x.targetId===extra.id).planned.reduce((a,b)=>a+b,0),6);
  assert.equal(JSON.stringify(r.p),before,'불러온 순서는 조회할 때 수정하지 않는다');
  r.api.movePlanSalePriority(r.p,r.pension.id,-1,()=>{});assert.equal(JSON.stringify(r.p),before,'첫 종목의 올리기는 저장하지 않는다');
});

test('통합 매도 우선순위: 경계 회차에서 한 계좌의 잔량만 체결해도 다음 계좌와 완료 상태를 유지한다',()=>{
  const r=groupSale(),e=r.api.planSaleExecution(r.p,4),first=e.rows.find(x=>x.targetId===r.isa.id);
  r.member(4,first.targetId,first.plannedQty);
  assert.deepEqual([r.isa.shares,r.pension.shares],[50,34]);assert.equal(r.p.checked[4],false);
  const pending=r.api.planSaleExecution(r.p,4).rows.find(x=>x.targetId===r.pension.id);
  r.member(4,pending.targetId,pending.plannedQty);assert.equal(r.p.checked[4],true);
  r.member(4,first.targetId,0);assert.deepEqual([r.isa.shares,r.pension.shares],[53,24]);assert.equal(r.p.checked[4],false);
});

test('통합 매도: 나중에 직접 매수한 기준 종목과 다른 계좌의 추종 ETF도 미체결 회차에 자동 포함한다',()=>{
  const r=groupSale();r.member(0,r.isa.id,3);const locked=JSON.stringify(r.p.fills[0].execution);
  r.native.shares=5;
  r.extra={id:'new-account-etf',name:'추가 계좌 ETF',ticker:'AAA',tradeTicker:'111111',shares:9};r.alloc.groups.push({id:'new',name:'추가 계좌',items:[r.extra]});
  const schedule=r.api.planLinkedSaleSchedule(r.p);
  assert.equal(schedule.rows.find(x=>x.targetId===r.native.id).planned.reduce((n,v)=>n+v,0),5);
  assert.equal(schedule.rows.find(x=>x.targetId===r.extra.id).planned.reduce((n,v)=>n+v,0),9);
  assert.equal(JSON.stringify(r.p.fills[0].execution),locked,'이미 체결한 회차의 계좌·계획은 바꾸지 않는다');
  r.finish(0);for(let i=1;i<7;i++)r.finish(i);
  assert.deepEqual([r.isa.shares,r.pension.shares,r.native.shares,r.extra.shares],[0,0,0,0]);
});

test('통합 매도: 같은 ETF 여러 계좌의 매도 비중을 한 번 내림하고 다른 기준 티커는 제외한다',()=>{
  const r=groupSale({a:11,b:11,native:5,salePct:50,stages:3});r.alloc.groups.push({id:'other',items:[{id:'other-etf',ticker:'BBB',tradeTicker:'111111',shares:10}]});
  const schedule=r.api.planLinkedSaleSchedule(r.p);
  assert.equal(schedule.rows.filter(x=>x.ticker==='111111').reduce((n,r)=>n+r.quota,0),11,'계좌별 5주+5주가 아니라 합계 22주의 50%');
  assert.equal(schedule.rows.find(x=>x.targetId===r.native.id).quota,2);
  assert.equal(schedule.rows.some(x=>x.targetId==='other-etf'),false);
  for(let i=0;i<3;i++)r.finish(i);
  assert.equal(r.isa.shares+r.pension.shares,11);assert.equal(r.native.shares,3);assert.equal(r.alloc.groups.at(-1).items[0].shares,10);
});

test('통합 매도: 가격·환율 누락은 체결을 막고 보유량 초과·종목 삭제는 추가 차감을 막는다',()=>{
  const r=groupSale({native:5}),e=r.api.planSaleExecution(r.p,0),a=e.rows.find(x=>x.targetId===r.isa.id).plannedQty;
  for(const n of [a+1,1.5,-1,NaN])r.member(0,r.isa.id,n);assert.equal(r.p.fills,undefined);
  delete r.prices.stocks['111111'];r.member(0,r.isa.id,1);assert.equal(r.isa.shares,53);assert.equal(r.p.fills,undefined);
  r.p.fx=0;r.member(6,r.native.id,1);assert.equal(r.native.shares,5);
  r.p.fx=1500;r.prices.stocks['111111']={kind:'국내',close:10000,asOf:'2026-10-08'};r.member(0,r.isa.id,3);
  r.isa.shares=1;r.member(0,r.isa.id,a);assert.equal(r.isa.shares,1,'추가 체결이 실제 남은 보유량보다 크면 막는다');
  r.alloc.groups[0].items=[];r.finish(0);assert.equal(r.pension.shares,34,'삭제된 체결 계좌가 있는 전체 체크는 다른 계좌도 바꾸지 않는다');
});

test('통합 매도: 수량 없는 회차도 완료할 수 있고 전량 완료 뒤 취소하면 원래 계좌에 복원된다',()=>{
  const r=groupSale({a:2,b:1,stages:7});for(let i=0;i<7;i++)r.finish(i);
  assert.ok(r.p.checked.every(Boolean));assert.equal(r.isa.shares+r.pension.shares,0);
  for(let i=0;i<7;i++)r.api.recordPlanQuantity(r.p,i,0,()=>{});
  assert.deepEqual([r.isa.shares,r.pension.shares],[2,1]);assert.equal(r.alloc.trades,undefined);
});

test('통합 매도: 옛 단일 계좌 체결은 유지하고 아직 체결하지 않은 회차부터 전체 계좌 잔량을 나눈다',()=>{
  const r=accountSale();r.fill(0,12);const old=JSON.stringify(r.p.fills[0]);
  Object.assign(r.isa,{ticker:'AAA',tradeTicker:'111111'});Object.assign(r.pension,{ticker:'AAA',tradeTicker:'222222'});
  assert.equal(r.api.planQuantityProgress(r.p,0).target,30);assert.equal(JSON.stringify(r.p.fills[0]),old);
  const next=r.api.planSaleExecution(r.p,1);assert.equal(next.rows.find(x=>x.targetId===r.isa.id).plannedQty,70);assert.equal(next.rows.find(x=>x.targetId===r.pension.id).plannedQty,80);
  r.fill(0,30);r.api.recordPlanQuantity(r.p,1,150,()=>{});assert.deepEqual([r.isa.shares,r.pension.shares],[0,0]);
});

test('분할매도: 수량 없는 옛 금액 체결도 이미 차감한 주수를 읽고 차이만 정정한다',()=>{
  const {api,p,it,alloc,prices,fillQuantity}=partialSale({valueOnly:true});
  delete it.amount;it.shares=20;
  p.fills={0:{plannedValue:10,value:7.58,price:10000}};
  api.applyTrade(alloc,prices,'sell:sale:0',{sign:-1,value:7.58,price:10000,currency:'KRW'},'옛 체결',[{id:'asset',unit:'shares',n:8}]);
  const before=JSON.stringify(alloc);assert.equal(api.planQuantityProgress(p,0).amount,8);assert.equal(JSON.stringify(alloc),before);
  fillQuantity(9);assert.equal(it.shares,11,'이미 차감한 8주에서 추가 1주만 차감');
  fillQuantity(0);assert.equal(it.shares,20);
});

test('통합 매도 회차표는 진행 카드와 같은 기준으로 도달 회차를 표시하고 부분 체결 회차는 부분 체결로 둔다',()=>{
  const r=groupSale(),quote=r.ctx.priceData.stocks.AAA={kind:'해외',close:96,asOf:'2026-10-08',ma:{}}; // 회차 기준가 100 · 98.33 · 96.67 · 95 …(하락 매도)
  const rows=()=>Array.from({length:7},(_,i)=>r.api.planSaleRow(r.p,i,'')),state=html=>html.map(h=>h.match(/^<div class="purchase-row ?([^"]*)"/)[1]);
  const before=JSON.stringify([r.p,r.alloc]);let html=rows();
  assert.deepEqual(state(html),['due','due','due','','','','']);
  assert.match(html[0],/aria-label="1회 전체 계좌 매도 완료"><span class="purchase-round"><b>1회<\/b><small>도달<\/small><\/span><\/label>/);
  assert.match(html[0],/<div class="status due">도달<\/div>/);
  assert.match(html[3],/aria-label="4회 전체 계좌 매도 완료"><span class="purchase-round"><b>4회<\/b><\/span><\/label>/);assert.match(html[3],/<div class="status">대기<\/div>/);
  assert.equal(JSON.stringify([r.p,r.alloc]),before,'회차표를 그려도 기록은 그대로');
  const row=r.api.planSaleExecution(r.p,0).rows.find(x=>x.plannedQty>1);r.member(0,row.targetId,1);html=rows();
  assert.deepEqual(state(html),['partial','due','due','','','','']);assert.doesNotMatch(html[0],/도달/);
  quote.close=101;assert.deepEqual(state(rows()),['partial','','','','','','']);
});

test('통합 매도 회차표는 분할매수 회차표처럼 한 줄에 입력칸 하나를 두고, 매도 종목은 지금 매도 중인 종목만 표 위에 두며 여러 계좌로 나눈 회차만 작은 줄로 보인다',()=>{
  const fn=(r,name)=>vm.runInContext(name,r.ctx),table=r=>{const infos=Array.from({length:r.p.stages},(_,i)=>fn(r,'planSaleRowInfo')(r.p,i)),sellers=fn(r,'planSaleSellers')(infos);return {infos,sellers,head:fn(r,'planSellerHead')(sellers,r.p),rows:infos.map(x=>r.api.planSaleRow(r.p,x.i,sellers,x))};};
  const keys=sellers=>Array.from(sellers,h=>h.key);
  const r=groupSale(),before=JSON.stringify([r.p,r.alloc]);let {infos,sellers,head,rows}=table(r);const split=infos.findIndex(x=>x.members.length>1);
  assert.deepEqual(keys(sellers),['isa-etf'],'다음 회차를 파는 계좌만 표 위에');assert.equal(split,4,'경계 회차는 두 계좌로 나뉜다');
  assert.equal(head,'<div class="purchase-buy-target"><span>매도 종목</span><div><div class="buy-target-name"><b>가상 추종 ETF</b><span class="buy-target-held">보유 53주</span></div><small class="buy-target-info"><span class="cut">예시 ISA</span><span> · </span><span>111111</span><span> · </span><span>10000</span></small></div></div>');
  assert.equal((rows[0].match(/<input type="number"/g)||[]).length,1);assert.match(rows[0],/<div class="purchase-fill"><input type="number"[^>]*data-sale-member="isa-etf" data-sale-stage="0"/);
  assert.doesNotMatch(rows.join(''),/purchase-sub/,'뒤 계좌가 팔 미체결 회차에도 회차마다 계좌를 더하지 않는다');
  assert.match(r.api.planSaleRow(r.p,0,''),/<small class="purchase-sub">예시 ISA · 가상 추종 ETF · 111111<\/small>/,'매도 종목 줄이 없으면 회차마다 계좌');
  assert.match(r.api.planSaleRow(r.p,6,''),/<small class="purchase-sub">예시 연저펀 · 가상 추종 ETF · 111111<\/small>/);
  assert.doesNotMatch(rows.join(''),/잔량 체결|sale-member-complete|실제 매도 합계/,'체크가 잔량 체결을 대신한다');
  assert.equal((rows[split].match(/<div class="sale-member-line">/g)||[]).length,2);assert.match(rows[split],/<b>예시 ISA<\/b><small>가상 추종 ETF<\/small>/);assert.match(rows[split],/<div class="purchase-fill"><\/div>/,'나눈 회차의 줄 입력칸은 비우고 계좌마다 입력');
  assert.equal((rows[split].match(/data-sale-member="/g)||[]).length,2);
  assert.equal(JSON.stringify([r.p,r.alloc]),before,'회차표를 그려도 기록은 그대로');
  r.isa.name='가상 추종 ETF(ISA)';r.pension.name='가상 추종 ETF (연저펀)';r.api.movePlanSalePriority(r.p,r.pension.id,-1,()=>{});({sellers,head,rows}=table(r));
  assert.deepEqual(keys(sellers),['pension-etf'],'순서를 바꾸면 표 위 종목도 바뀐다');assert.match(head,/<b>가상 추종 ETF \(연저펀\)<\/b><span class="buy-target-held">보유 34주<\/span><\/div><small class="buy-target-info"><span class="cut">예시 연저펀<\/span><span> · <\/span><span>111111<\/span><span> · <\/span><span>10000<\/span><\/small>/);
  assert.doesNotMatch(rows.join(''),/purchase-sub/,'회차 안에 계좌 이름을 더하지 않는다');
  assert.match(rows[2],/<b>연저펀<\/b><small>예시 연저펀 · 가상 추종 ETF<\/small>.*<b>ISA<\/b><small>예시 ISA · 가상 추종 ETF<\/small>/,'나눈 회차 줄은 이름 끝 괄호를 굵게 보여 잘려도 구분');
  r.finish(0);r.finish(1);({sellers,head}=table(r));
  assert.deepEqual(keys(sellers),['pension-etf','isa-etf'],'다음 회차를 두 계좌로 나눴으면 두 계좌 모두 우선순위 순서로');
  assert.equal(head,`<div class="purchase-buy-target many"><span>매도 종목</span><ol class="sale-sellers"><li><div class="buy-target-name"><b>가상 추종 ETF (연저펀)</b><span class="buy-target-held">보유 ${r.pension.shares}주</span></div><small class="buy-target-info"><span class="cut">예시 연저펀</span><span> · </span><span>111111</span><span> · </span><span>10000</span></small></li><li><div class="buy-target-name"><b>가상 추종 ETF(ISA)</b><span class="buy-target-held">보유 ${r.isa.shares}주</span></div><small class="buy-target-info"><span class="cut">예시 ISA</span><span> · </span><span>111111</span><span> · </span><span>10000</span></small></li></ol></div>`);
  r.finish(2);({sellers,rows}=table(r));
  assert.deepEqual(keys(sellers),['isa-etf'],'앞 계좌를 다 팔면 다음 계좌로');
  assert.match(rows[0],/<small class="purchase-sub">예시 연저펀 · 가상 추종 ETF \(연저펀\) · 111111<\/small>/,'지금 매도 중이 아닌 종목으로 체결한 회차만 회차 아래 작은 줄');
  assert.doesNotMatch(rows.slice(3).join(''),/purchase-sub/);
  const one=groupSale({b:0}),oneTable=table(one),oneSeller=oneTable.sellers[0];
  assert.deepEqual([oneTable.sellers.length,oneSeller.name,oneSeller.account,oneSeller.ticker],[1,'가상 추종 ETF','예시 ISA','111111'],'모든 회차를 한 계좌가 팔면 표 위 매도 종목 한 줄');
  assert.equal(fn(one,'planSellerText')(oneSeller),'예시 ISA · 111111 · 10000');
  assert.doesNotMatch(oneTable.rows[0],/purchase-sub|sale-member-line/,'회차마다 계좌·종목을 반복하지 않는다');assert.match(oneTable.rows[0],/<div class="purchase-qty">\d+주<\/div><div class="purchase-fill"><input/);
});

test('매도 종목: 이름 옆 보유는 체결 뒤 현재 수량으로 바뀌며 한 계좌·여러 계좌를 그려도 기록을 바꾸지 않는다',()=>{
  const r=groupSale(),head=()=>{
    const before=JSON.stringify([r.ctx.state,r.alloc]),html=vm.runInContext('(p)=>planSellerHead(planSaleSellers(Array.from({length:p.stages},(_,i)=>planSaleRowInfo(p,i))),p)',r.ctx)(r.p);
    assert.equal(JSON.stringify([r.ctx.state,r.alloc]),before);return html;
  };
  assert.match(head(),/<div class="buy-target-name"><b>가상 추종 ETF<\/b><span class="buy-target-held">보유 53주<\/span><\/div>/);
  r.member(0,r.isa.id,1);assert.equal(r.isa.shares,52);assert.match(head(),/buy-target-held">보유 52주<\/span>/);
  for(let i=0;i<4;i++)r.finish(i);
  const many=head();assert.match(many,/purchase-buy-target many/);
  assert.equal((many.match(/class="buy-target-name"/g)||[]).length,2);
  assert.match(many,new RegExp(`buy-target-held">보유 ${r.isa.shares}주</span>`));assert.match(many,/buy-target-held">보유 34주<\/span>/);
});

test('직접 입력 매도 종목: 체결 뒤 보유가 진행 카드의 남은 수량과 같고 렌더는 기준 수량·체결 기록을 바꾸지 않는다',()=>{
  for(const [ticker,shares,sold,left] of [['AAA',100,30,'70주'],['BTC-USD',0.0123,0.003,'0.0093 BTC']]){
    const {ctx,api,node}=load(),p={id:'direct-sale',ticker,title:'가상 직접 입력 ETF',currency:'USD',holdings:[{name:'가상 직접 입력 ETF',shares}],startPrice:100,endPrice:80,stages:2,checked:[false,false],fx:1000,note:''};
    Object.assign(ctx,{PENCIL:'',memoCount:()=>'',onEdit(){}});
    ctx.document.createRange=()=>({selectNodeContents(){},getBoundingClientRect:()=>({width:0})});
    ctx.state.plans=[p];ctx.state.selectedPlan=p.id;
    const draw=()=>{const before=JSON.stringify(p);ctx.renderPlans();assert.equal(JSON.stringify(p),before,'render 전후 계획 JSON 동일');return node('planMain').innerHTML;};
    const held=html=>html.match(/class="buy-target-held">보유 ([^<]+)<\/span>/)?.[1];
    assert.equal(held(draw()),api.planQuantity(shares,p),'체결 전에는 기준 수량 전체를 보유');
    api.recordPlanQuantity(p,0,sold,()=>{});const html=draw();
    assert.equal(held(html),left);assert.equal(api.planQuantity(api.sharesLeft(p),p),left);
    const card=html.match(/<section class="card buy-track sale-track"[\s\S]*?<\/section>/)?.[0]||'';
    assert.ok(card.includes(`남은 ${left}`),'진행 카드와 표 위 보유 수량이 같다');
    assert.equal(p.holdings[0].shares,shares,'계획의 기준 수량은 유지');
  }
});

test('매도 종목: 직접 입력·비트코인의 수량 서식과 수량 없음·금액 관리·빈 계좌의 설명을 유지한다',()=>{
  const {ctx}=load(),head=vm.runInContext('planSellerHead',ctx),seller={key:'',name:'가상 <ETF>',account:'',ticker:'AAA'},p={ticker:'AAA',holdings:[{shares:120}]};
  let before=JSON.stringify([seller,p]);assert.match(head([seller],p),/<b>가상 &lt;ETF&gt;<\/b><span class="buy-target-held">보유 120주<\/span>/);assert.equal(JSON.stringify([seller,p]),before);
  assert.match(head([seller],p),/<small class="buy-target-info"><span>AAA<\/span><\/small>/);assert.doesNotMatch(head([seller],p),/class="cut"|<span> · <\/span>/);
  assert.match(head([{...seller,ticker:'BTC-USD'}],{ticker:'BTC-USD',holdings:[{shares:0.0123}]}),/buy-target-held">보유 0.0123 BTC<\/span>/);
  for(const shares of [null,undefined])assert.doesNotMatch(head([seller],{holdings:[{shares}]}),/buy-target-held/);
  assert.doesNotMatch(head([seller],{holdings:[],valueKrw:100}),/buy-target-held/);
  assert.doesNotMatch(head([{...seller,key:'gone'}],p),/buy-target-held/,'연결 키가 없으면 직접 입력 보유로 대신하지 않음');
  const live={...seller,account:'가상 <계좌>',ticker:'<CODE>',live:true,price:10000,currency:'KRW',manual:true,stale:true};before=JSON.stringify([live,p]);
  const html=head([live],p);assert.match(html,/<span class="cut">가상 &lt;계좌&gt;<\/span><span> · <\/span><span>&lt;CODE&gt;<\/span><span> · <\/span><span>10000<\/span><span> · <\/span><span>직접 입력<\/span><span> · <\/span><span>지난 시세<\/span>/);assert.equal(JSON.stringify([live,p]),before);
  assert.doesNotMatch(head([{...seller,ticker:'가상 <ETF>'}],p),/buy-target-info/,'설명이 없으면 small도 생략');
});

test('분할매도 제목·목록 카드 이름: 자산 배분에서 고른 종목 이름이면 매도 우선순위 맨 위 종목을 따르고 직접 쓴 계획 이름·기록은 그대로 둔다',()=>{
  const r=groupSale(),shown=()=>vm.runInContext('planShownName',r.ctx)(r.p);
  r.isa.name='가상 추종 ETF(ISA)';r.pension.name='가상 추종 ETF (연저펀)';r.p.title=r.isa.name;
  assert.equal(shown(),'가상 추종 ETF(ISA)','순서를 바꾸지 않으면 자산 목록 순서의 첫 종목');
  const assets=JSON.stringify(r.alloc);r.api.movePlanSalePriority(r.p,r.pension.id,-1,()=>{});
  assert.equal(shown(),'가상 추종 ETF (연저펀)','매도 우선 종목이 바뀌면 제목도');assert.equal(r.p.title,'가상 추종 ETF(ISA)','계획 이름 기록은 그대로');assert.equal(JSON.stringify(r.alloc),assets);
  r.pension.shares=0;assert.equal(shown(),'가상 추종 ETF(ISA)','보유 0이라 목록에서 빠진 종목은 건너뛴다');
  r.p.title='내가 쓴 계획';assert.equal(shown(),'내가 쓴 계획','직접 쓴 계획 이름은 그대로');
});

test('통합 매도 진행 카드는 여러 계좌의 회차 체결을 합쳐 부분 체결 칸과 안내로 보이고 기록을 바꾸지 않는다',()=>{
  const r=groupSale();r.ctx.PENCIL='';
  const row=r.api.planSaleExecution(r.p,0).rows.find(x=>x.plannedQty>1);r.member(0,row.targetId,1);
  const before=JSON.stringify([r.p,r.alloc]),total=r.api.planQuantityProgress(r.p,0).target;
  const card=vm.runInContext('planTrackCard',r.ctx)(r.p,{status:'진행 중',value:'',valueTitle:'',startText:'',fxAuto:'',px:null,label:'전체 계좌 계획 진행'});
  assert.match(card,new RegExp(`<i class="partial" style="--left:${Math.round((total-1)/total*100)}%"></i>`));
  assert.match(card,new RegExp(`<p class="buy-track-note">1회 부분 체결 · 1주 매도, ${total-1}주 남음</p>`));
  assert.match(card,/aria-label="전체 계좌 계획 진행"/);
  assert.equal(JSON.stringify([r.p,r.alloc]),before,'카드를 그려도 체결·보유 기록은 그대로');
});

test('통합 매도 정정은 새 반영 계좌의 평단 경계를 검사하고 그대로 남긴 행은 건너뛴다',()=>{
  for(const recordedSale of [false,true])for(const [add,prefix] of [[true,'buy'],[true,'rebuy'],[false,'buy'],[false,'rebuy']]){
    const r=load();r.ctx.allocLink=r.link;
    const ticker='111111',a={id:'a-example',name:'가상 A',ticker,shares:4,averagePrice:12000},
      b={id:'b-example',name:'가상 B',ticker,shares:4,averagePrice:15000};
    const p={id:'old-group',title:'가상 기존 통합매도',ticker,currency:'KRW',holdings:[],stages:1,startPrice:10000,endPrice:10000,checked:[false]};
    const allocation={groups:[{id:'g-a',name:'계좌 A',items:[a]},{id:'g-b',name:'계좌 B',items:[b]}]};
    const prices={stocks:{[ticker]:{kind:'국내',close:10000,asOf:'2026-12-03'}}},writes=[];
    r.ctx.state.plans=[p];r.ctx.assetStore={doc:{allocation},prices,saveSection:s=>writes.push(s)};
    const record=pairs=>r.api.recordPlanGroupFill(p,0,new Map(pairs),false,()=>{});
    record(add?[[a.id,1]]:[[a.id,1],[b.id,1]]);
    const key='sell:old-group:0';allocation.trades[key].at='2026-12-04T09:00:00Z';
    assert.equal(allocation.trades[key].items.some(row=>row.id===b.id),!add);
    const newer=add?b:a;
    if(recordedSale){
      const cut='cut:other-plan:0';
      r.link.check({key:cut,ticker,targetId:newer.id,trade:{sign:-1,qty:newer.shares,price:10000,currency:'KRW'},commit:()=>cut});
      allocation.trades[cut].at='2026-12-04T09:30:00Z';
    }else{newer.shares=0;delete newer.averagePrice;}
    const next=prefix+':'+newer.id+':new';
    r.link.check({key:next,ticker,targetId:newer.id,trade:{sign:1,qty:1,price:9000,currency:'KRW'},commit:()=>next});
    allocation.trades[next].at='2026-12-04T10:00:00Z';
    assert.equal(allocation.trades[next].items[0].avgFresh,recordedSale?undefined:true);
    const before=JSON.stringify([p,allocation]),saved=writes.length,kept=JSON.stringify(allocation.trades[key].items.find(row=>row.id===a.id));
    record([[b.id,add?1:2]]);
    if(add){
      assert.equal(JSON.stringify([p,allocation]),before);
      assert.equal(writes.length,saved);
    }else{
      assert.deepEqual([a.shares,a.averagePrice,b.shares],[1,9000,2]);
      assert.equal(JSON.stringify(allocation.trades[key].items.find(row=>row.id===a.id)),kept);
      assert.equal(p.fills[0].execution.rows.find(row=>row.targetId===b.id).qty,2);
      assert.equal(writes.length,saved+1);
    }
  }
});

test('빈 계좌 선택의 통합 매도 되돌림도 새 평단이 있으면 원본 변경 전에 거절한다',()=>{
  const r=load(),ticker='111111',id='account-example',key='sell:old-group:0';
  const item={id,name:'가상 ETF',ticker,shares:1,averagePrice:9000},writes=[];
  const allocation={groups:[{id:'g',name:'가상 계좌',items:[item]}],trades:{
    [key]:{at:'2026-12-04T09:00:00Z',items:[{id,shares:-1}]},
    'buy:account-example:new':{at:'2026-12-04T10:00:00Z',items:[{id,shares:1,execPrice:9000,avgFresh:true}]}
  }};
  r.ctx.assetStore={doc:{allocation},prices:null,saveSection:s=>writes.push(s)};
  const before=JSON.stringify(allocation);let commits=0;
  r.link.check({key,ticker,group:true,picks:[],trade:{sign:-1},commit:()=>{commits++;return key;}});
  assert.equal(JSON.stringify(allocation),before);
  assert.equal(commits,0);
  assert.deepEqual(writes,[]);
});

test('통합매도 원본도 새 계좌의 이후 매수가 있으면 기록하지 않는다',()=>{
  for(const mode of ['later-rebuy','manual-zero','zero-row','no-later']){
    const r=load();r.ctx.allocLink=r.link;
    const ticker='111111',a={id:'a',name:'가상 A',ticker,shares:4,averagePrice:12000},
      b={id:'b',name:'가상 B',ticker,shares:2,averagePrice:15000};
    const p={id:'grp',title:'가상 통합매도',ticker,currency:'KRW',holdings:[{shares:6}],stages:1,startPrice:12000,endPrice:12000,checked:[false]};
    const allocation={groups:[{id:'g-a',items:[a]},{id:'g-b',items:[b]}]};
    const prices={stocks:{[ticker]:{kind:'국내',close:12000,asOf:'2026-12-04'}}},writes=[];
    r.ctx.state.plans=[p];r.ctx.assetStore={doc:{allocation},prices,saveSection:s=>writes.push(s)};
    const record=(id,n)=>r.api.recordPlanGroupFill(p,0,new Map([[id,n]]),false,()=>{});
    const key='sell:grp:0';record(a.id,1);allocation.trades[key].at='2026-12-04T09:00:00Z';
    assert.equal(p.fills[0].execution.qty,1);
    if(mode==='zero-row')allocation.trades[key].items.push({id:'b',shares:0,qty:1});
    if(mode==='manual-zero'||mode==='zero-row')b.shares=0;
    if(mode!=='no-later'){
      const buy='rebuy:b:25선:0';
      r.link.check({key:buy,ticker,targetId:b.id,trade:{sign:1,qty:1,price:9000,currency:'KRW'},commit:()=>buy});
      allocation.trades[buy].at='2026-12-04T10:00:00Z';
      assert.equal(allocation.trades[buy].items[0].avgFresh,undefined);
    }
    const before=JSON.stringify([p,allocation]),assetWrites=writes.length,sourceWrites=r.writes.length;
    record(b.id,1);
    if(mode==='no-later'){
      assert.equal(b.shares,1);
      assert.equal(p.fills[0].execution.qty,2);
    }else{
      assert.equal(JSON.stringify([p,allocation]),before,mode);
      assert.equal(writes.length,assetWrites);
      assert.equal(r.writes.length,sourceWrites);
    }
  }
});
test('6차: 다른 회차의 양수 실행과 반영 원장이 맞지 않으면 복원 정정만 막는다',()=>{
  for(const mode of ['single-conflict','direct-conflict']){
    const {p,ctx,api,alloc,isa,prices,fill,link}=accountSale(),key='sell:sale:0';
    prices.stocks['111111'].close=20000;fill(0,15);fill(1,13);
    delete p.fills[0].execution.qty;
    if(mode==='single-conflict'){p.fills[1].execution.qty=1;p.fills[1].qty=2/15;}
    else p.fills[1]={price:90,plannedQty:2,qty:1};
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx),mode);
    ctx.allocLink=link;
    const before=JSON.stringify([p,alloc]);
    fill(0,10);
    assert.equal(api.planQuantityProgress(p,0).amount,15,mode);
    assert.match(api.planSaleRow(p,0),/수량 정정 불가/,mode);
    assert.equal(isa.shares,72,mode);
    assert.equal(JSON.stringify([p,alloc]),before,mode);
    fill(0,0);
    assert.equal(p.fills[0],undefined,mode);
    assert.equal(alloc.trades[key],undefined,mode);
    assert.equal(alloc.trades['sell:sale:1'].items[0].shares,-13,mode);
    assert.equal(isa.shares,87,mode);
  }
});

test('6차: 같은 회차 원장을 직접·단일·통합 체결 각각의 단위로 검증한다',()=>{
  for(const mode of ['direct-match','direct-converted','direct-split','direct-wrong-split','single-fake-row-qty','single-zero-ledger','single-amount','single-split','single-wrong-split',
    'group-matched','group-per-account-conflict','group-split','group-wrong-split','group-missing','group-rounded-zero']){
    const {p,ctx,api,alloc,isa,pension,prices,fill,link}=accountSale(),otherKey='sell:sale:1';
    prices.stocks['111111'].close=20000;fill(0,15);
    ctx.allocLink=link;
    delete p.fills[0].execution.qty;
    const native={id:'native',ticker:'AAA',shares:100};
    alloc.groups[1].items.push(native);
    const rec=()=>alloc.trades[otherKey];
    const shares=(it,n)=>api.applyTrade(alloc,prices,otherKey,{sign:-1,qty:n,price:20000},'예시 매도',
      [{id:it.id,unit:'shares',n}]);
    if(mode.startsWith('direct-')){
      const split=mode.endsWith('-split');
      if(mode==='direct-converted'){
        Object.assign(native,{ticker:'AAA',tradeTicker:'333333'});
        api.applyTrade(alloc,prices,otherKey,{sign:-1,ticker:'AAA',qty:2,price:90},'직접 환산 예시',
          [{id:native.id,unit:'shares',n:13}]);
        assert.equal(rec().items[0].converted,true);
      }else shares(native,2);
      rec().price=split?45:90;
      p.fills[1]={price:90,plannedQty:'2',qty:split?'1':'2'};
      p.checked[1]=!split;
    }else if(mode.startsWith('single-')){
      if(mode==='single-amount'){pension.amount=200;delete pension.shares;}
      p.sellTargetId=pension.id;p.sellAccountId='pension';
      const n=mode==='single-amount'?13:12,planned=20;
      p.fills[1]={price:90,plannedQty:2,qty:2*n/planned,execution:{targetId:pension.id,ticker:'222222',
        price:15000,currency:'KRW',plannedQty:planned,qty:n,sourcePrice:90}};
      if(mode==='single-amount')api.applyTrade(alloc,prices,otherKey,{sign:-1,qty:n,price:15000,value:19.5},'금액 예시',
        [{id:pension.id,unit:'amount',n:19.5,qty:n}]);
      else {
        shares(pension,mode==='single-fake-row-qty'?13:n);
        if(mode==='single-fake-row-qty'){rec().qty=n;rec().items[0].qty=n;}
        if(mode==='single-zero-ledger'){p.fills[1].execution.qty=0;p.fills[1].qty=0;}
        if(mode.endsWith('-split')){p.fills[1].execution.qty=n/2;p.fills[1].execution.plannedQty=planned/2;rec().price=15000;p.fills[1].execution.price=30000;}
      }
    }else{
      const r=mode==='group-rounded-zero'?7:5,q=8;
      api.applyTrade(alloc,prices,otherKey,{sign:-1,qty:q+r,price:20000},'통합 예시',[
        {id:isa.id,unit:'shares',n:q},{id:pension.id,unit:'shares',n:mode==='group-rounded-zero'?0:r}
      ]);
      if(mode==='group-rounded-zero')rec().items.push({id:pension.id,shares:0,qty:r});
      if(mode==='group-per-account-conflict'){rec().items[0].shares=-7;rec().items[1].shares=-6;}
      if(mode==='group-missing')delete alloc.trades[otherKey];
      const first=mode.endsWith('-split')?q/2:q,firstTarget=mode.endsWith('-split')?5:10;
      p.fills[1]={price:90,plannedQty:2,qty:2*((first+r)/(firstTarget+10)),execution:{
        group:true,sourcePrice:90,plannedQty:firstTarget+10,qty:first+r,rows:[
        {targetId:isa.id,ticker:'111111',unit:'shares',plannedQty:firstTarget,qty:first},
        {targetId:pension.id,ticker:'222222',unit:'shares',plannedQty:10,qty:r}
      ]}};
    }
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/linked-records.js'),'utf8'),ctx);
    if(mode.endsWith('-split')){
      const ticker=mode.startsWith('direct-')?'AAA':mode.startsWith('group-')?'111111':'222222';
      const to=1,from=mode.includes('wrong')?3:2;
      ctx.state.splitLog=[{id:'scoped-split',ticker,from,to,exDate:'2026-12-08',appliedAt:'2099-01-01T00:00:00Z',
        planner:true,assets:false,plannerTrades:[otherKey],assetsTrades:[]}];
    }
    const before=JSON.stringify([p,alloc]),other=JSON.stringify(p.fills[1]);
    assert.equal(api.planQuantityProgress(p,0).amount,15,mode);
    assert.equal(JSON.stringify([p,alloc]),before,mode);
    fill(0,10);
    if(mode.includes('conflict')||mode.includes('wrong')||mode==='group-missing'||mode==='single-fake-row-qty'||mode==='single-zero-ledger'){
      assert.equal(JSON.stringify([p,alloc]),before,mode);
      assert.match(api.planSaleRow(p,0),/수량 정정 불가/,mode);
    }else assert.equal(p.fills[0].execution.qty,10,mode);
    assert.equal(JSON.stringify(p.fills[1]),other,mode);
    fill(0,0);
    assert.equal(p.fills[0],undefined,mode);
  }
});

test('7차: 직접 입력량과 보유 한도·사용자가 고른 반영량을 구분한다',()=>{
  for(const mode of ['capped','selected','selected-more','header-conflict','header-conflict-matching-delta','no-header-exact']){
    const {p,ctx,api,alloc,isa,prices,fill,link}=accountSale(),key='sell:sale:1';
    prices.stocks['111111'].close=20000;fill(0,15);
    const native={id:'native',name:'가상 기준 ETF 계좌',ticker:'AAA',shares:mode==='capped'?1:100};
    alloc.groups[1].items.push(native);
    ctx.allocLink={...link,check(o){
      const k=o.commit();
      if(k)api.applyTrade(alloc,prices,k,{...o.trade,ticker:o.ticker},o.label,[
        {id:native.id,unit:'shares',n:mode==='selected-more'?3:mode==='selected'||mode==='header-conflict'?1:2}
      ]);
    }};
    api.recordPlanFill(p,1,2,()=>{});
    assert.equal(alloc.trades[key].qty,2,mode);
    assert.equal(alloc.trades[key].items[0].shares,mode==='selected-more'?-3:['no-header-exact','header-conflict-matching-delta'].includes(mode)?-2:-1,mode);
    if(mode.startsWith('header-conflict'))alloc.trades[key].qty=1;
    if(mode==='no-header-exact')delete alloc.trades[key].qty;
    delete p.fills[0].execution.qty;
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/linked-records.js'),'utf8'),ctx);
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx),mode);
    if(!mode.startsWith('header-conflict'))assert.doesNotThrow(()=>vm.runInContext('linkedRecords.assertPaired({planner:state,assets:assetStore.doc})',ctx),mode);
    ctx.allocLink=link;
    const sibling=JSON.stringify([p.fills[1],alloc.trades[key],native]),before=JSON.stringify([p,alloc]);
    fill(0,10);
    if(mode.startsWith('header-conflict'))assert.equal(JSON.stringify([p,alloc]),before,mode);
    else {
      assert.equal(isa.shares,90,mode);
      assert.equal(api.sharesLeft(p),0.66666667,mode);
    }
    assert.equal(JSON.stringify([p.fills[1],alloc.trades[key],native]),sibling,mode);
  }
});

test('7차: 통합 논리 수량보다 큰 실제 차감을 분할 근거 없이 인정하지 않는다',()=>{
  for(const mode of ['none','unrelated','excluded','before','split-too-small','split-chain','scoped','legacy','rounded','capped','amount']){
    const {p,ctx,api,alloc,isa,pension,prices,fill,link}=accountSale(),key='sell:sale:1';
    prices.stocks['111111'].close=20000;fill(0,15);
    const allocatedSplit=['split-too-small','split-chain','scoped','legacy'].includes(mode);
    const amount=mode==='amount',qty=mode==='split-chain'?3.6:['scoped','legacy'].includes(mode)?7.8:mode==='rounded'?1.6:1;
    const delta=mode==='split-too-small'?130:mode==='split-chain'?6:['rounded','amount'].includes(mode)?2:mode==='capped'?0:13;
    if(mode==='split-too-small')pension.shares=200;
    if(amount){pension.amount=200;delete pension.shares;}
    const account=['none','unrelated','excluded','before'].includes(mode)?isa:pension;
    const row={id:account.id,...(amount?{amount:-delta}:{shares:-delta}),qty};
    alloc.trades[key]={qty,price:15000,value:qty*1.5,at:'2026-12-07T10:00:00Z',items:[row]};
    if(amount)account.amount-=delta;else account.shares-=delta;
    p.fills[1]={price:90,plannedQty:2,qty:2*(qty/15),execution:{group:true,sourcePrice:90,plannedQty:15,qty,rows:[
      {targetId:account.id,ticker:account.ticker,unit:amount?'amount':'shares',price:15000,currency:'KRW',plannedQty:15,qty}
    ]}};
    if(['unrelated','excluded','before','scoped','legacy','split-too-small','split-chain'].includes(mode)){
      ctx.state.splitLog=[{id:'proof',ticker:mode==='unrelated'?'AAA':account.ticker,from:1,to:mode.startsWith('split-')?2:13,exDate:'2026-12-07',
        appliedAt:mode==='before'?'2026-12-06T10:00:00Z':'2026-12-08T10:00:00Z',planner:allocatedSplit,assets:true,
        ...(mode==='legacy'?{}:{plannerTrades:allocatedSplit?[key]:[],assetsTrades:mode==='excluded'?[]:[key]})}];
      if(mode==='split-chain')ctx.state.splitLog.push({...ctx.state.splitLog[0],id:'second-proof',to:3,
        exDate:'2026-12-08',appliedAt:'2026-12-09T10:00:00Z'});
    }
    delete p.fills[0].execution.qty;
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/linked-records.js'),'utf8'),ctx);
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc);linkedRecords.assertPaired({planner:state,assets:assetStore.doc})',ctx),mode);
    ctx.allocLink=link;
    const before=JSON.stringify([p,alloc]),sibling=JSON.stringify([p.fills[1],alloc.trades[key]]);
    assert.equal(api.planQuantityProgress(p,0).amount,15,mode);
    const badLedger=['none','unrelated','excluded','before','split-too-small'].includes(mode);
    const ledgerMatches=vm.runInContext('(p,i)=>{const row=planSaleFill(p,i),e=row.execution;return planSiblingLedgerMatches(p,i,row,e,planSiblingExecutionTotals(p,i,e));}',ctx);
    assert.equal(ledgerMatches(p,1),!badLedger,mode);
    // 이 합성 소수 값들은 계좌 증감에는 허용 범위지만, 가능한 정수 누적 입력까지 보여 주지는 않는다.
    const noIntegerInput=['split-chain','scoped','legacy','rounded'].includes(mode);
    fill(0,10);
    if(badLedger||noIntegerInput){
      assert.equal(JSON.stringify([p,alloc]),before,mode);
      assert.match(api.planSaleRow(p,0),/수량 정정 불가/,mode);
    }else assert.equal(isa.shares,90,mode);
    assert.equal(JSON.stringify([p.fills[1],alloc.trades[key]]),sibling,mode);
    fill(0,0);assert.equal(isa.shares,account===isa?87:100,mode);
  }
});

function historicalGroupSale(mode){
  const h=accountSale(),{p,ctx,api,isa,pension,prices,fill,link}=h,key='sell:sale:1';
  prices.stocks['111111'].close=20000;fill(0,15);
  Object.assign(isa,{ticker:'AAA',tradeTicker:'111111'});
  Object.assign(pension,{ticker:'AAA',tradeTicker:'222222'});
  delete p.sellTargetId;delete p.sellAccountId;
  for(const file of ['linked-records.js','split-adjust.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file),'utf8'),ctx);
  ctx.allocLink=link;
  const isaFill=mode==='double-reverse'?1:5,pensionFill=mode==='double-reverse'?6:mode==='fraction-sum'?9:8;
  api.recordPlanGroupFill(p,1,new Map([[isa.id,isaFill],[pension.id,pensionFill]]),false,()=>{});
  const initial=p.fills[1],originalQty=isaFill+pensionFill,originalAmount=2*(originalQty/165);
  assert.deepEqual([initial.execution.plannedQty,initial.execution.qty,initial.qty],[165,originalQty,originalAmount],mode);
  for(const rec of Object.values(ctx.assetStore.doc.allocation.trades))rec.at='2026-12-01T10:00:00Z';
  const split=vm.runInContext('(p,a,e,s)=>{const r=applySplit(p,a,splitPreview(p,a,e),s);return [appendSplitLog(r.plannerData,{...e,planner:r.plannerChanged,assets:r.assetsChanged,plannerTrades:r.plannerTrades,assetsTrades:r.assetsTrades}),r.assetsDoc]}',ctx);
  const pOnly={groups:{allocation:false,trades:false}},aOnly={groups:{plans:false,rebuy:false}};
  const step=(ticker,from,to,selection={})=>{
    const n=(ctx.state.splitLog?.length||0)+2,day=String(n).padStart(2,'0');
    [ctx.state,ctx.assetStore.doc]=split(ctx.state,ctx.assetStore.doc,{id:'actual-split-'+day,ticker,from,to,exDate:'2026-12-'+day,appliedAt:'2026-12-'+day+'T10:00:00Z'},selection);
  };
  if(mode==='assets-only')step('222222',1,2,aOnly);
  else if(mode==='planner-only')step('222222',1,2,pOnly);
  else if(mode==='sequential'){step('222222',1,2,pOnly);step('222222',1,2,aOnly);}
  else if(mode==='chain'){step('222222',3,1);step('222222',2,3);}
  else if(mode==='reverse'||mode==='reverse-reference'){step('222222',3,1);if(mode==='reverse-reference')step('AAA',1,2);}
  else if(mode==='reference'){step('222222',1,2);step('AAA',1,2);}
  else if(mode==='reference-only')step('AAA',1,2);
  else if(mode==='double-reverse'){
    step('111111',7,1,{trades:{'sell:sale:0':false}});
    step('222222',7,1);
  }
  else if(mode==='fraction-sum'){
    step('111111',2,1,{trades:{'sell:sale:0':false}});
    step('222222',2,3);
  }
  else if(mode==='after-edit'){
    step('222222',1,2);
    api.recordPlanGroupFill(ctx.state.plans[0],1,new Map([[isa.id,6],[pension.id,10]]),false,()=>{});
    assert.equal(ctx.state.plans[0].fills[1].qty,2*(16/245),mode);
    step('222222',2,3);
  }else if(mode==='distinct-steps'){
    step('222222',1,2);
    step('111111',1,2,{trades:{'sell:sale:0':false}});
  }
  else step('222222',1,2);
  return {...h,p:ctx.state.plans[0],alloc:ctx.assetStore.doc.allocation,key,originalAmount};
}

test('8차: 실제 통합 체결·구성 ETF 분할 뒤 기존 기준 체결을 보존한다',()=>{
  for(const mode of ['both','planner-only','assets-only','sequential','chain','reference','after-edit','distinct-steps','mismatch','unscoped','excluded','asset-only-log']){
    const {ctx,p,alloc,api,key,originalAmount}=historicalGroupSale(mode);
    if(['both','mismatch','unscoped','excluded','asset-only-log'].includes(mode)){
      assert.deepEqual([p.fills[1].execution.plannedQty,p.fills[1].execution.qty],[245,21],mode);
      assert.deepEqual(Array.from(alloc.trades[key].items,r=>r.shares),[-5,-16],mode);
    }
    if(mode==='mismatch')p.fills[1].qty=originalAmount+0.001;
    if(mode==='unscoped')delete ctx.state.splitLog[0].plannerTrades;
    if(mode==='excluded')ctx.state.splitLog[0].plannerTrades=[];
    if(mode==='asset-only-log'){ctx.state.splitLog[0].planner=false;ctx.state.splitLog[0].plannerTrades=[];}
    delete p.fills[0].execution.qty;
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc)',ctx),mode);
    if(!['unscoped','excluded','asset-only-log'].includes(mode))
      assert.doesNotThrow(()=>vm.runInContext('linkedRecords.assertPaired({planner:state,assets:assetStore.doc})',ctx),mode);
    const sibling=JSON.stringify([p.fills[1],alloc.trades[key]]),before=JSON.stringify([p,alloc]);
    const out=()=>ctx.assetStore.doc.allocation.groups[0].items[0].shares,initialShares=out();
    const oldQty=p.fills[1].qty;
    assert.equal(api.planQuantityProgress(p,0).amount,15,mode);
    const block=['mismatch','unscoped','excluded','asset-only-log'].includes(mode);
    api.recordPlanQuantity(p,0,10,()=>{});
    if(block){
      assert.equal(out(),80,mode);
      assert.equal(JSON.stringify([p,ctx.assetStore.doc.allocation]),before,mode);
    }else{
      assert.equal(out(),initialShares+5,mode);
      const left=Number((p.holdings[0].shares-p.fills[0].qty-oldQty).toFixed(8));
      assert.equal(api.sharesLeft(p),left,mode);
      if(mode==='both')assert.deepEqual([out(),left],[85,2.50909091]);
    }
    assert.equal(JSON.stringify([p.fills[1],ctx.assetStore.doc.allocation.trades[key]]),sibling,mode);
    api.recordPlanQuantity(p,0,0,()=>{});
    assert.equal(out(),initialShares+15,mode);
  }
});

test('9차: 현재 비율도 실제 통합 입력과 같은 계좌별 정수 증거가 있어야 한다',()=>{
  for(const mode of ['valid','synthetic-current','valid-reference','synthetic-reference','valid-reference-only','synthetic-mixed-epoch','synthetic-integer-total','valid-double-reverse','synthetic-double-reverse']){
    const ref=mode.includes('reference');
    const scenario=mode==='valid-reference-only'?'reference-only':ref?'reverse-reference':
      mode==='synthetic-mixed-epoch'?'distinct-steps':mode==='synthetic-integer-total'?'fraction-sum':
      mode.endsWith('double-reverse')?'double-reverse':'reverse';
    const {ctx,p,alloc,api,isa,pension,key,originalAmount}=historicalGroupSale(scenario);
    const other=p.fills[1],e=other.execution;
    if(scenario.startsWith('reverse')){
      assert.deepEqual([e.plannedQty,e.qty],[111.666667,7.666667],mode);
      assert.deepEqual(Array.from(alloc.trades[key].items,r=>r.shares),[-5,-2.666667],mode);
    }
    const siblingBefore=JSON.stringify([p,alloc]);
    if(scenario.startsWith('reverse'))for(const n of [5,6]){
      api.recordPlanGroupFill(p,1,new Map([[isa.id,n],[pension.id,2.666667]]),false,()=>{});
      assert.equal(JSON.stringify([p,ctx.assetStore.doc.allocation]),siblingBefore,mode);
    }
    if(['synthetic-current','synthetic-integer-total','synthetic-double-reverse'].includes(mode))other.qty=other.plannedQty*(e.qty/e.plannedQty);
    if(mode==='synthetic-integer-total'){
      assert.deepEqual(Array.from(e.rows,r=>r.qty),[2.5,13.5]);
      assert.equal(e.qty,16);
    }
    if(mode==='synthetic-reference')other.qty=Number((other.plannedQty*(e.qty/e.plannedQty)).toFixed(6));
    if(mode==='synthetic-mixed-epoch')other.qty=2*(18/250); // ISA만 분할된 가상의 시점은 순차 기록 어디에도 없다.
    if(mode==='valid')assert.equal(other.qty,originalAmount,mode);
    delete p.fills[0].execution.qty;
    const before=JSON.stringify([p,alloc]),sibling=JSON.stringify([other,alloc.trades[key]]);
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc);linkedRecords.assertPaired({planner:state,assets:assetStore.doc})',ctx),mode);
    const held=()=>ctx.assetStore.doc.allocation.groups[0].items[0].shares,initialHeld=held();
    assert.equal(api.planQuantityProgress(p,0).amount,15,mode);
    api.recordPlanQuantity(p,0,10,()=>{});
    if(mode.startsWith('synthetic')){
      assert.equal(held(),initialHeld,mode);
      assert.equal(JSON.stringify([p,ctx.assetStore.doc.allocation]),before,mode);
      assert.match(api.planSaleRow(p,0),/수량 정정 불가/,mode);
    }else {
      assert.equal(held(),initialHeld+5,mode);
      if(mode==='valid'){assert.equal(held(),85);assert.equal(api.sharesLeft(p),2.50909091);}
      if(ref)assert.equal(api.sharesLeft(p),5.01818133,mode);
    }
    assert.equal(JSON.stringify([p.fills[1],ctx.assetStore.doc.allocation.trades[key]]),sibling,mode);
    api.recordPlanQuantity(p,0,0,()=>{});
    assert.equal(held(),initialHeld+15,mode);
    assert.equal(JSON.stringify([p.fills[1],ctx.assetStore.doc.allocation.trades[key]]),sibling,mode);
  }
});

test('9차: 앞 회차의 소수 예약은 대상 회차 입력 전의 근거만 인정한다',()=>{
  for(const priorSplit of [false,true])for(const corrupt of [false,true]){
    const {p,ctx,api,isa,pension,prices,fill,link}=accountSale();
    p.stages=3;p.checked=[false,false,false];p.holdings[0].shares=6;
    const third={...isa,id:'third',ticker:'333333'};
    ctx.assetStore.doc.allocation.groups.push({id:'third-group',name:'예시 세 번째 계좌',items:[third]});
    prices.stocks['333333']={...prices.stocks['111111'],close:20000};
    p.sellTargetId='third';p.sellAccountId='third-group';fill(0,15);
    Object.assign(isa,{ticker:'AAA',tradeTicker:'111111'});Object.assign(pension,{ticker:'AAA',tradeTicker:'222222'});
    delete p.sellTargetId;delete p.sellAccountId;
    for(const file of ['linked-records.js','split-adjust.js'])
      vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file),'utf8'),ctx);
    ctx.allocLink=link;
    const get=()=>ctx.state.plans[0],tr=i=>ctx.assetStore.doc.allocation.trades['sell:sale:'+i];
    const fillGroup=(i,a,b)=>api.recordPlanGroupFill(get(),i,new Map([[isa.id,a],[pension.id,b]]),false,()=>{});
    const split=vm.runInContext('(p,a,e)=>{const r=applySplit(p,a,splitPreview(p,a,e));return [appendSplitLog(r.plannerData,{...e,planner:r.plannerChanged,assets:r.assetsChanged,plannerTrades:r.plannerTrades,assetsTrades:r.assetsTrades}),r.assetsDoc]}',ctx);
    const step=(ticker,day)=>{[ctx.state,ctx.assetStore.doc]=split(ctx.state,ctx.assetStore.doc,{id:'history-'+day,ticker,
      from:7,to:1,exDate:'2026-12-'+day,appliedAt:'2026-12-'+day+'T10:00:00Z'});};
    tr(0).at='2026-12-01T10:00:00Z';fillGroup(1,1,0);tr(1).at='2026-12-02T10:00:00Z';
    if(priorSplit)step('111111','03');
    fillGroup(2,1,6);tr(2).at='2026-12-04T10:00:00Z';
    const initial=get().fills[2].execution;
    assert.deepEqual(Array.from(initial.rows,r=>Number(r.plannedQty.toFixed(6))),
      priorSplit?[1.142857,79.857143]:[10,80]);
    if(!priorSplit)step('111111','05');
    step('222222','06');
    const target=get(),row=target.fills[2],e=row.execution;
    if(corrupt)row.qty=row.plannedQty*(e.qty/e.plannedQty);
    delete target.fills[0].execution.qty;
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc);linkedRecords.assertPaired({planner:state,assets:assetStore.doc})',ctx));
    const before=JSON.stringify([target,ctx.assetStore.doc.allocation]);
    const siblings=()=>JSON.stringify([target.fills[1],target.fills[2],tr(1),tr(2)]),original=siblings();
    const held=()=>ctx.assetStore.doc.allocation.groups[2].items[0].shares;
    assert.equal(api.planQuantityProgress(target,0).amount,15);
    api.recordPlanQuantity(target,0,10,()=>{});
    if(corrupt)assert.equal(JSON.stringify([target,ctx.assetStore.doc.allocation]),before);
    assert.equal(held(),corrupt?85:90);
    assert.equal(siblings(),original);
    api.recordPlanQuantity(target,0,0,()=>{});
    assert.equal(held(),100);
    assert.equal(siblings(),original);
  }
});

function priorReservationSale(mode){
  const {p,ctx,api,isa,pension,prices,fill,link}=accountSale();
  p.stages=mode==='fraction-chain'?4:3;p.checked=Array(p.stages).fill(false);p.holdings[0].shares=p.stages*2;
  if(mode==='fraction-chain')pension.shares=92;
  const third={...isa,id:'third',ticker:'333333'};
  ctx.assetStore.doc.allocation.groups.push({id:'third-group',name:'예시 세 번째 계좌',items:[third]});
  prices.stocks['333333']={...prices.stocks['111111'],close:20000};
  if(mode.startsWith('fractional-'))isa.shares=107;
  if(['fractional-amount','fractional-base','fractional-late','fractional-base-late'].includes(mode)){
    delete pension.shares;pension.amount=120;
    if(mode.startsWith('fractional-base')){pension.base=15000;prices.stocks['222222'].close=16000;}
  }
  p.sellTargetId='third';p.sellAccountId='third-group';fill(0,15);
  Object.assign(isa,{ticker:'AAA',tradeTicker:'111111'});Object.assign(pension,{ticker:'AAA',tradeTicker:'222222'});
  delete p.sellTargetId;delete p.sellAccountId;
  for(const file of ['linked-records.js','split-adjust.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file),'utf8'),ctx);
  ctx.allocLink=link;
  const get=()=>ctx.state.plans[0],tr=i=>ctx.assetStore.doc.allocation.trades['sell:sale:'+i];
  const fillGroup=(i,a,b)=>api.recordPlanGroupFill(get(),i,new Map([[isa.id,a],[pension.id,b]]),false,()=>{});
  const split=vm.runInContext('(p,a,e,s)=>{const r=applySplit(p,a,splitPreview(p,a,e),s);return [appendSplitLog(r.plannerData,{...e,planner:r.plannerChanged,assets:r.assetsChanged,plannerTrades:r.plannerTrades,assetsTrades:r.assetsTrades}),r.assetsDoc]}',ctx);
  const step=(ticker,day,from,to,selection={})=>{[ctx.state,ctx.assetStore.doc]=split(ctx.state,ctx.assetStore.doc,{id:'history-'+day,ticker,
    from,to,exDate:'2026-12-'+day,appliedAt:'2026-12-'+day+'T10:00:00Z'},selection);};
  tr(0).at='2026-12-01T10:00:00Z';fillGroup(1,(mode.startsWith('fraction')||mode==='actual-fraction')?1:3,0);tr(1).at='2026-12-02T10:00:00Z';
  const priorSymbol=mode==='zero'?'222222':'111111';
  step(priorSymbol,'03',mode.startsWith('fraction')?7:3,1);
  const reserved=get().fills[1].execution.rows.find(r=>r.ticker===priorSymbol);
  if(mode==='zero'){
    assert.deepEqual([reserved.plannedQty,reserved.qty],[0,0]);
    assert.deepEqual(Array.from(ctx.state.splitLog[0].plannerTrades),['sell:sale:1']);
    assert.deepEqual(Array.from(ctx.state.splitLog[0].assetsTrades),[]);
  }else if(mode==='integer')assert.deepEqual([reserved.plannedQty,reserved.qty],[30,1]);
  else if(mode==='actual-fraction')assert.deepEqual([reserved.plannedQty,reserved.qty],[30,0.333333]);
  else if(mode==='fraction-chain')assert.deepEqual([reserved.plannedQty,reserved.qty],[9.142857,0.142857]);
  else assert.deepEqual([reserved.plannedQty,reserved.qty],[mode.startsWith('fractional-')?13.428571:12.857143,0.142857]);
  fillGroup(2,1,6);tr(2).at='2026-12-04T10:00:00Z';
  const original=get().fills[2];
  if(mode.startsWith('fractional-'))assert.equal(Number(original.execution.plannedQty.toFixed(6)),81.571429);
  else if(mode!=='actual-fraction'&&mode!=='fraction-chain')assert.equal(original.execution.plannedQty,mode==='zero'?36:mode==='integer'?83:81);
  assert.equal(original.qty,original.plannedQty*(7/original.execution.plannedQty));
  if(mode==='fraction-chain'){
    assert.deepEqual(Array.from(original.execution.rows,r=>[Number(r.plannedQty.toFixed(6)),r.qty]),[[4.857143,1],[44.142857,6]]);
    fillGroup(3,0,6);tr(3).at='2026-12-05T10:00:00Z';
    assert.deepEqual(Array.from(get().fills[3].execution.rows,r=>[r.plannedQty,r.qty]),[[0,0],[47.857143,6]]);
    step('111111','06',7,1);step('222222','07',7,1);
  }else{
    if(mode!=='fraction')step('111111','05',7,1);
    step('222222','06',7,1);
  }
  const alloc=ctx.assetStore.doc.allocation;
  if(mode.endsWith('-late')){
    const account=alloc.groups[1].items[0],base=account.base;
    const rec=api.applyTrade(alloc,prices,'buy:example:late',{sign:1,qty:1,price:105000,value:10.5},
      '가상 후속 매수',[{id:account.id,unit:'amount',n:10.5,qty:1}]);
    assert.ok(rec.items[0].amount>0);
    assert.equal(account.base,base);
    rec.at='2026-12-07T10:00:00Z';
  }
  return {ctx,p:get(),api,tr,alloc};
}

test('10차: 0주와 정수 예약은 소수 예정량의 근거가 아니다',()=>{
  for(const mode of ['zero','integer','fraction','actual-fraction'])for(const corrupt of [false,true]){
    const {ctx,p,alloc,api,tr}=priorReservationSale(mode),row=p.fills[2],e=row.execution;
    if(mode==='zero')assert.deepEqual([e.plannedQty,e.qty],[5.142857,1]);
    if(mode==='integer')assert.deepEqual([e.plannedQty,e.qty],[11.857142,1]);
    if(corrupt)row.qty=row.plannedQty*(e.qty/e.plannedQty);
    delete p.fills[0].execution.qty;
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc);linkedRecords.assertPaired({planner:state,assets:assetStore.doc})',ctx),mode);
    const held=()=>ctx.assetStore.doc.allocation.groups[2].items[0].shares;
    const sibling=()=>JSON.stringify([p.fills[1],p.fills[2],tr(1),tr(2)]);
    const before=JSON.stringify([p,alloc]),same=sibling();
    assert.equal(api.planQuantityProgress(p,0).amount,15,mode);
    api.recordPlanQuantity(p,0,10,()=>{});
    if(corrupt)assert.equal(JSON.stringify([p,ctx.assetStore.doc.allocation]),before,mode);
    assert.equal(held(),corrupt?85:90,mode);
    assert.equal(sibling(),same,mode);
    api.recordPlanQuantity(p,0,0,()=>{});
    assert.equal(held(),100,mode);
    assert.equal(sibling(),same,mode);
  }
});

test('11차: 소수 예약과 같은 순차 배정에서 나올 수 있는 예정량만 정정에 쓴다',()=>{
  for(const mode of ['fraction-double','fractional-total','fractional-amount','fractional-base','fractional-late','fractional-base-late'])for(const corrupt of [false,true]){
    const {ctx,p,alloc,api,tr}=priorReservationSale(mode),row=p.fills[2],e=row.execution;
    if(mode==='fraction-double'){
      assert.deepEqual(Array.from(e.rows,r=>[r.plannedQty,r.qty]),[[0.163265,0.142857],[11.408163,0.857143]]);
      assert.deepEqual([e.plannedQty,e.qty,row.qty],[11.571428,1,0.1728395061728395]);
    }
    if(corrupt)row.qty=row.plannedQty*(e.qty/e.plannedQty);
    delete p.fills[0].execution.qty;
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc);linkedRecords.assertPaired({planner:state,assets:assetStore.doc})',ctx));
    const before=JSON.stringify([p,alloc]);
    const sibling=()=>JSON.stringify([p.fills[1],p.fills[2],tr(1),tr(2)]),same=sibling();
    const held=()=>ctx.assetStore.doc.allocation.groups[2].items[0].shares;
    assert.equal(api.planQuantityProgress(p,0).amount,15);
    api.recordPlanQuantity(p,0,10,()=>{});
    if(corrupt)assert.equal(JSON.stringify([p,ctx.assetStore.doc.allocation]),before);
    assert.equal(held(),corrupt?85:90);
    if(!corrupt&&mode==='fraction-double')assert.equal(api.sharesLeft(p),4.47160494);
    assert.equal(sibling(),same);
    api.recordPlanQuantity(p,0,0,()=>{});
    assert.equal(held(),100);
    assert.equal(sibling(),same);
  }
});

test('연쇄 소수 예약: 4회차의 최초 배정은 먼저 체결한 3회차의 소수 예약을 재생한다',()=>{
  for(const corrupt of [null,2,3]){
    const {ctx,p,api,tr}=priorReservationSale('fraction-chain');
    if(corrupt!==null){
      const row=p.fills[corrupt],{qty,plannedQty}=row.execution;
      const altered=corrupt===2?row.qty+0.000001:row.plannedQty*(qty/plannedQty);
      assert.notEqual(altered,row.qty);
      row.qty=altered;
    }
    delete p.fills[0].execution.qty;
    assert.doesNotThrow(()=>vm.runInContext('externalData.planner(state);externalData.assets(assetStore.doc);linkedRecords.assertPaired({planner:state,assets:assetStore.doc})',ctx));
    const doc=()=>ctx.assetStore.doc.allocation;
    const held=()=>doc().groups[2].items[0].shares;
    const siblings=()=>JSON.stringify([p.fills[1],p.fills[2],p.fills[3],tr(1),tr(2),tr(3)]);
    const before=JSON.stringify([p,doc()]),same=siblings();
    assert.equal(held(),85);
    assert.equal(api.planQuantityProgress(p,0).amount,15);
    assert.equal(JSON.stringify([p,doc()]),before,'조회 불변');
    api.recordPlanQuantity(p,0,10,()=>{});
    assert.equal(held(),corrupt===null?90:85);
    if(corrupt===null){
      assert.equal(tr(0).qty,10);
      assert.equal(api.sharesLeft(p),6.09895611);
    }else assert.equal(JSON.stringify([p,doc()]),before,'정정 거절 시 원본 불변');
    assert.equal(siblings(),same);
    api.recordPlanQuantity(p,0,0,()=>{});
    assert.equal(held(),100);
    assert.equal(tr(0),undefined);
    assert.equal(siblings(),same);
  }
});

test('기기 접기: 분할매도 완료 버튼이 다시 열기에서 복원되고 지운 계획 키는 정리된다',()=>{
  const foldStorage={};
  const show=()=>{
    const {ctx,api,node,writes}=load(foldStorage);
    const p={id:'folding-sale',ticker:'AAA',title:'가상 ETF',currency:'USD',holdings:[{name:'가상 ETF',shares:100}],startPrice:100,endPrice:80,stages:2,checked:[false,false],fx:1000,note:''};
    Object.assign(ctx,{PENCIL:'',memoCount:()=>'',onEdit(){}});
    ctx.document.createRange=()=>({selectNodeContents(){},getBoundingClientRect:()=>({width:0})});
    ctx.state.plans=[p];ctx.state.selectedPlan=p.id;
    api.recordPlanQuantity(p,0,50,()=>{});
    ctx.renderPlans();
    return {ctx,node,writes,p};
  };
  const a=show(),read=r=>r.node('planMain').innerHTML;
  assert.match(read(a),/id="toggleCompletedSales"[^>]+aria-expanded="false"/);
  a.node('toggleCompletedSales').setAttribute=function(k,v){this.attrs[k]=v;};
  const priorWrites=a.writes.length;a.node('toggleCompletedSales').onclick();
  assert.equal(a.writes.length,priorWrites);
  const b=show();
  assert.match(read(b),/id="toggleCompletedSales"[^>]+aria-expanded="true"/);
  b.ctx.state.plans=[];b.ctx.renderPlans();
  assert.deepEqual(JSON.parse(foldStorage.raw),{});
});
