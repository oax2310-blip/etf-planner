// 분할매수 탭 배경·상자 색 흐름: css/purchases.css의 세 블록과 js/purchases.js의 purchaseFlowStops·syncPurchaseFlow·watchPurchaseFlow를 함께 본다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

const read=file=>readFileSync(join(__dirname,'..',file),'utf8').replace(/\r\n/g,'\n');
const css=read('css/purchases.css'),js=read('js/purchases.js');
const mark=(label,edge)=>`/* ${label}: ${edge} */`;
const BACK='분할매수 탭 배경 흐름',FLOW='분할매수 제목 줄·상자 색 흐름',TABLE='분할매수 체크 한 상자';
function block(label){
  const start=mark(label,'시작'),end=mark(label,'끝');
  assert.equal(css.split(start).length,2,start);
  assert.equal(css.split(end).length,2,end);
  assert.ok(css.indexOf(start)<css.indexOf(end));
  return css.slice(css.indexOf(start)+start.length,css.indexOf(end)).replace(/\/\*[\s\S]*?\*\//g,'');
}
// 규칙마다 감싼 @규칙을 함께 돌려준다.
function rulesOf(source){
  const out=[],stack=[];let text='';
  for(const c of source){
    if(c==='{'){stack.push(text.trim());text='';}
    else if(c==='}'){
      const head=stack.pop();
      if(!head.startsWith('@'))out.push({at:stack.join(' '),selector:head,body:text.trim()});
      text='';
    }else text+=c;
  }
  assert.equal(stack.length,0);
  return out;
}
const V=':where(#buysView)',DARK=':root[data-theme=dark] ',MIX='@supports (background:color-mix(in srgb,#000 50%,#fff))';
const both=sel=>`${V} .bp ${sel},${DARK}${V} .bp ${sel}`;
const one=(rules,at,selector)=>{
  const found=rules.map((rule,index)=>({...rule,index})).filter(rule=>rule.at===at&&rule.selector===selector);
  assert.equal(found.length,1,`${at} ${selector}`);
  return found[0];
};
const variables=body=>Object.fromEntries(body.split(';').filter(Boolean).map(part=>{const i=part.indexOf(':');return [part.slice(0,i),part.slice(i+1)];}));

test('탭 배경 블록은 상자 색 흐름 바로 앞에서 분할매수 탭이 열렸을 때만 적용한다',()=>{
  assert.ok(css.includes(mark(BACK,'끝')+'\n'+mark(FLOW,'시작')));
  assert.deepEqual(rulesOf(block(BACK)),[
    {at:'',selector:':root:has(#buysView:not(.hidden))',body:'background:#f1f2f5'},
    {at:'',selector:':root:has(#buysView:not(.hidden)) body',body:'background:linear-gradient(180deg,var(--bg) 0%,var(--bg) 20%,#f1f2f5 100%)'},
    {at:'@media screen',selector:':root[data-theme=dark]:has(#buysView:not(.hidden))',body:'background:#08090d'},
    {at:'@media screen',selector:':root[data-theme=dark]:has(#buysView:not(.hidden)) body',body:'background:linear-gradient(180deg,var(--bg) 0%,var(--bg) 20%,#08090d 100%)'}
  ]);
});

// 세 상자는 투명 테두리 1px이 있어 border-box가 없으면 그라데이션이 반복돼 맨 아랫줄에 윗색이 나온다.
test('상자 흐름은 테마별 세 색과 기본 비율을 두고 단색 뒤 @supports에서만 그라데이션으로 바꾼다',()=>{
  const rules=rulesOf(block(FLOW));
  assert.deepEqual(variables(one(rules,'',`${V} .bp`).body),{'--bp-flow-top':'#ffffff','--bp-flow-mid':'#f6f7f9','--bp-flow-end':'#f1f2f5',
    '--bp-flow-hold':'25%','--bp-flow-f1':'.385','--bp-flow-f2':'.635','--bp-flow-a0':'.41','--bp-flow-a1':'.585'});
  const dark=one(rules,'@media screen',`${DARK}${V} .bp`);
  assert.deepEqual(variables(dark.body),{'--bp-flow-top':'#111520','--bp-flow-mid':'#0b0d14','--bp-flow-end':'#08090d'});
  assert.equal(dark.index,rules.findIndex(rule=>rule.at==='@media screen'),'다크 블록 맨 앞');
  const mix=f=>`color-mix(in srgb,var(--bp-flow-mid) calc(var(--bp-flow-${f}) * 100%),var(--bp-flow-top))`;
  assert.deepEqual(variables(one(rules,MIX,`${V} .bp`).body),{'--bp-flow-c1':mix('f1'),'--bp-flow-c2':mix('f2'),'--bp-flow-ca0':mix('a0'),'--bp-flow-ca1':mix('a1')});
  assert.equal(one(rules,MIX,both('.card.bp-sum')).body,
    'background:linear-gradient(180deg,var(--bp-flow-top) 0%,var(--bp-flow-top) var(--bp-flow-hold),var(--bp-flow-c1) 100%) border-box');
  assert.equal(one(rules,MIX,both('.card:is(.bp-chart,.purchase-price-chart)')).body,'background:linear-gradient(180deg,var(--bp-flow-c1),var(--bp-flow-c2)) border-box');
  assert.equal(one(rules,MIX,`${V} .bp .bp-area`).body,'background:linear-gradient(180deg,var(--bp-flow-ca0),var(--bp-flow-ca1))');
  const first=rules.findIndex(rule=>rule.at===MIX);
  assert.ok(rules.slice(first).every(rule=>rule.at===MIX),'@supports는 블록 끝');
  for(const color of ['#111520','#0e121b','#fbfbfc'])
    assert.ok(rules.slice(0,first).some(rule=>[`background:${color}`,`--bpc-bg:${color}`].includes(rule.body)),`미지원 브라우저용 ${color}`);
});

test('체크 상자는 다크 단색 뒤에서 60% 중간색을 지나 배경 끝색으로 스며든다',()=>{
  const rules=rulesOf(block(TABLE)),solid=one(rules,'@media screen',`${DARK}${V} .bp #purchaseTable`),flow=one(rules,MIX,both('#purchaseTable'));
  assert.equal(solid.body,'background:#0c0f16');
  assert.equal(flow.index,solid.index+1);
  assert.equal(flow.body,'background:linear-gradient(180deg,var(--bp-flow-c2) 0%,var(--bp-flow-mid) 60%,var(--bp-flow-end) 100%) border-box');
});

test('탭 배경 끝색은 테마마다 체크 상자 끝색과 같다',()=>{
  const back=rulesOf(block(BACK)),flow=rulesOf(block(FLOW));
  for(const [at,root,sel] of [['',':root',`${V} .bp`],['@media screen',':root[data-theme=dark]',`${DARK}${V} .bp`]]){
    const end=variables(one(flow,at,sel).body)['--bp-flow-end'],page=`${root}:has(#buysView:not(.hidden))`;
    assert.equal(one(back,at,page).body,`background:${end}`);
    assert.ok(one(back,at,page+' body').body.endsWith(`,${end} 100%)`));
  }
});

// 실제 함수 본문을 잘라 실행한다. DOM은 높이·위치만 있는 가짜 노드를 연결한다.
const from=js.indexOf('function purchaseFlowStops('),to=js.indexOf('// 행 계산은 화면과 잠금 대기 뒤 ');
assert.ok(from>0&&to>from);
function load(view=null,extra={}){
  const context={el:id=>id==='buysView'?view:null,...extra};
  vm.runInNewContext(js.slice(from,to)+';globalThis.api={purchaseFlowStops,syncPurchaseFlow,watchPurchaseFlow};',context);
  return context.api;
}
const stopsOf=input=>{const value=load().purchaseFlowStops(input);return value&&{...value};};
const round=v=>Math.round(v*1e4)/1e4;

test('비율은 불빛 94px 아래부터 체크 상자 60%까지의 실제 높이로 정한다',()=>{
  const got=stopsOf({sum:380,mid:246,table:360,areaTop:.1,areaBottom:.8}),span=380-94+246+360*.6;
  const f1=(380-94)/span,f2=(380-94+246)/span;
  assert.deepEqual(got,{hold:round(94/380*100),f1:round(f1),f2:round(f2),a0:round(f1+(f2-f1)*.1),a1:round(f1+(f2-f1)*.8)});
  assert.ok(got.f1<got.a0&&got.a0<got.a1&&got.a1<got.f2&&got.f2<1);
  const wide=stopsOf({sum:380,mid:246,table:360,areaTop:-.2,areaBottom:1.3});
  assert.deepEqual([wide.a0,wide.a1],[wide.f1,wide.f2],'곡선 면 위치는 상자 안으로 제한');
  const none=stopsOf({sum:380,mid:246,table:360});
  assert.deepEqual([none.a0,none.a1],[none.f1,none.f2],'곡선 면이 없는 완료 가격 차트');
});

test('짧은 요약은 60%까지만 유지하고 곡선 상자가 없으면 두 경계가 같다',()=>{
  const got=stopsOf({sum:100,table:200});
  assert.deepEqual(got,{hold:60,f1:.25,f2:.25,a0:.25,a1:.25});
});

test('잴 수 없는 높이는 비율을 만들지 않는다',()=>{
  for(const input of [{sum:0,mid:246,table:360},{sum:380,mid:246,table:0},{sum:NaN,table:360},{sum:380,table:NaN},{sum:380,mid:NaN,table:360},{sum:380,mid:-1,table:360}])
    assert.equal(stopsOf(input),null,JSON.stringify(input));
});

test('화면을 새로 그리고 곡선 폭까지 맞춘 뒤 흐름을 잰다',()=>{
  const render=js.slice(js.indexOf('function renderPurchases('));
  const call=render.indexOf('\n  watchPurchaseFlow();\n');
  assert.ok(call>render.indexOf('view.innerHTML=')&&call>render.indexOf('purchasePlotFixing=true'));
  assert.ok(call<render.indexOf('visitAlertCard("buy"'));
  assert.equal(js.split('watchPurchaseFlow();').length,2,'호출은 한 곳');
});

function fakeView({mid='bp-chart',area=true}={}){
  const writes=[],values=new Map();
  const node=(selectors,top,height)=>({top,height,matches:list=>list.split(',').some(sel=>selectors.includes(sel)),
    getBoundingClientRect(){return {top:this.top,height:this.height,bottom:this.top+this.height};},querySelector:()=>null});
  const sum=node(['.card.bp-sum'],10,380),curve=node([`.card.${mid}`],404,246),heading=node(['.section-heading'],664,30),table=node(['#purchaseTable'],700,360);
  const plot=node(['.bp-area'],404+24.6,172.2);
  if(area)curve.querySelector=sel=>sel==='.bp-area'?plot:null;
  const bp={children:[sum,curve,heading,table],style:{getPropertyValue:name=>values.get(name)??'',setProperty(name,value){writes.push(name);values.set(name,value);}}};
  return {view:{querySelector:sel=>sel==='.bp'?bp:null},bp,sum,curve,table,plot,values,writes};
}

test('잰 비율을 .bp에 쓰고 같은 값이거나 숨은 동안에는 다시 쓰지 않는다',()=>{
  const fake=fakeView(),api=load(fake.view);
  const expected=(table=360)=>{const {hold,...rest}=stopsOf({sum:380,mid:246,table,areaTop:.1,areaBottom:.8});
    return {'--bp-flow-hold':`${hold}%`,...Object.fromEntries(Object.entries(rest).map(([key,value])=>[`--bp-flow-${key}`,String(value)]))};};
  api.syncPurchaseFlow();
  assert.deepEqual(Object.fromEntries(fake.values),expected());
  assert.equal(fake.writes.length,5);
  api.syncPurchaseFlow();
  assert.equal(fake.writes.length,5,'같은 높이');
  fake.table.height=0;api.syncPurchaseFlow();
  assert.equal(fake.writes.length,5,'숨은 탭');
  assert.deepEqual(Object.fromEntries(fake.values),expected());
  fake.table.height=900;api.syncPurchaseFlow();
  assert.deepEqual(Object.fromEntries(fake.values),expected(900),'회차 펼치기');
});

test('완료 가격 차트도 가운데 상자로 재고, 계획이 없으면 아무것도 하지 않는다',()=>{
  const fake=fakeView({mid:'purchase-price-chart',area:false});
  load(fake.view).syncPurchaseFlow();
  const {f1,f2}=stopsOf({sum:380,mid:246,table:360});
  assert.deepEqual(['f1','a0','f2','a1'].map(key=>fake.values.get(`--bp-flow-${key}`)),[f1,f1,f2,f2].map(String));
  assert.doesNotThrow(()=>load({querySelector:()=>null}).watchPurchaseFlow());
  assert.doesNotThrow(()=>load().watchPurchaseFlow());
});

test('다시 그릴 때마다 관찰자 하나로 옛 상자를 놓고 새 상자의 높이 변화를 따라간다',()=>{
  const fake=fakeView(),made=[];
  class ResizeObserver{
    constructor(callback){this.callback=callback;this.targets=[];made.push(this);}
    disconnect(){this.targets=[];}
    observe(target){this.targets.push(target);}
  }
  const api=load(fake.view,{ResizeObserver});
  api.watchPurchaseFlow();api.watchPurchaseFlow();
  assert.equal(made.length,1);
  assert.equal(made[0].targets.length,4);
  for(const box of [fake.sum,fake.curve,fake.table,fake.plot])assert.ok(made[0].targets.includes(box));
  const before=fake.values.get('--bp-flow-f1');
  fake.table.height=900;made[0].callback();
  assert.notEqual(fake.values.get('--bp-flow-f1'),before);
  fake.bp.children=[];api.watchPurchaseFlow();
  assert.equal(made[0].targets.length,0,'계획이 없어지면 옛 상자를 놓는다');
});
