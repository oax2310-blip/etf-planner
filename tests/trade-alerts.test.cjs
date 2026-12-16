const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const code=['ma-ladder.js','prices.js','rebuy.js','trade-alerts.js'].map(f=>fs.readFileSync(path.join(__dirname,'../js',f),'utf8')).join('\n;\n');
const load=()=>{const ctx=vm.createContext({});vm.runInContext(code,ctx);return ctx;};
const plain=v=>JSON.parse(JSON.stringify(v));
const sale=(extra={})=>({id:'demo-sale',ticker:'AAA',currency:'USD',startPrice:100,endPrice:80,startLabel:'직접',endLabel:'25개월선',stages:3,checked:[],...extra});
const rebuy=(extra={})=>({id:'demo-rebuy',ticker:'TEST',lowPrice:10000,shares:1000,stepPct:1,sellPct:1,steps:3,cuts:[],currentPrice:9500,stages:[{name:'25분봉',price:9600,done:false},{name:'25일선',price:9700,done:false}],...extra});
const quote=(ma={},extra={})=>({updatedAt:'2026-10-03T01:00:00Z',stocks:{AAA:{kind:'해외',asOf:'2026-10-02',close:105,ma,...extra}},futures:{}});

test('KS200 재매수·분할매도 알림은 국내 지수와 소수 기준가를 사용한다',()=>{
  const ctx=load(),r=rebuy({ticker:'ks200',notify:{breakdown:true}}),p=sale({ticker:'KS200',currency:'KRW',startAuto:true,startLabel:'60일선',notify:{start:true}});
  const q={updatedAt:'2026-10-03T01:00:00Z',stocks:{KS200:{kind:'국내',asOf:'2026-10-02',close:321.45,ma:{'60일선':310.1234}}}};
  const data={plans:[p],rebuy:{items:[r]}},before=JSON.stringify(data);
  const rules=plain(ctx.buildTradeAlertRules(data,q));
  assert.deepEqual(rules.map(x=>[x.ticker,x.quoteKind]),[['KS200','국내'],['KS200','국내']]);
  assert.equal(rules[0].targetPrice,310.12);
  assert.equal(vm.runInContext('rebuyUsd({ticker:"KS200"})',ctx),false);
  assert.equal(JSON.stringify(data),before);
});

test('기존 기록은 알림 화면을 읽어도 변경되지 않고 새 알림은 OFF다',()=>{
  const ctx=load(),data={plans:[sale()],rebuy:{items:[rebuy()]}};
  const before=JSON.stringify(data);
  assert.deepEqual(plain(ctx.buildTradeAlertRules(data,quote())),[]);
  assert.equal(JSON.stringify(data),before);
});
test('첫 매도와 1회차가 같은 알림을 공유하고 전체 ON 후 개별 OFF·완료를 제외한다',()=>{
  const ctx=load(),p=sale();ctx.setTradePlanAll(p,true);ctx.setTradePlanAlert(p,1,false);
  let rules=plain(ctx.buildTradeAlertRules({plans:[p]},quote()));
  assert.deepEqual(rules.map(r=>[r.label,r.targetPrice,r.condition]),[['분할매도 첫 매도',100,'down'],['분할매도 3회',80,'down']]);
  p.checked[0]=true;rules=plain(ctx.buildTradeAlertRules({plans:[p]},quote()));assert.equal(rules.length,1);
  ctx.setTradePlanAll(p,false);assert.equal(ctx.buildTradeAlertRules({plans:[p]},quote()).length,0);
});
test('분할매도 부분 체결은 잔량 알림을 유지하고 첫 체결 기준가를 사용한다',()=>{
  const ctx=load(),p=sale({startPrice:110,notify:{start:true,sales:true},checked:[false,true,true],fills:{0:{plannedQty:10,qty:7,price:100}}});
  const before=JSON.stringify(p),rules=plain(ctx.buildTradeAlertRules({plans:[p]},quote()));
  assert.equal(rules.length,1);assert.equal(rules[0].targetPrice,100);assert.equal(rules[0].label,'분할매도 첫 매도');
  assert.equal(JSON.stringify(p),before,'알림 계산은 기록을 변경하지 않음');
  p.checked[0]=true;assert.equal(ctx.buildTradeAlertRules({plans:[p]},quote()).length,0);
});
test('빈 자동 기준가는 알림을 보간하지 않고 두 시세가 준비되면 정상 기준가를 사용한다',()=>{
  const ctx=load();
  for(const [startPrice,endPrice] of [[undefined,undefined],[null,80],[100,null],[0,80],[undefined,80],[100,undefined]]){
    const p=sale({startAuto:true,startLabel:'60일선',startPrice,endPrice,notify:{start:true,sales:true}}),before=JSON.stringify(p);
    assert.equal(ctx.buildTradeAlertRules({plans:[p]},quote()).length,0);
    assert.equal(JSON.stringify(p),before);
    const rules=plain(ctx.buildTradeAlertRules({plans:[p]},quote({'60일선':110,'25개월선':90})));
    assert.deepEqual(rules.map(r=>r.targetPrice),[110,100,90]);
  }
});
test('자동 기준가 대기 중에도 부분 체결의 고정 가격 알림은 유지한다',()=>{
  const ctx=load(),p=sale({startPrice:undefined,endPrice:undefined,notify:{start:true,sales:true},fills:{0:{plannedQty:10,qty:7,price:100}}});
  const rules=plain(ctx.buildTradeAlertRules({plans:[p]},quote()));assert.equal(rules.length,1);assert.equal(rules[0].targetPrice,100);
});
test('닫힌 화면의 자동 기준가·통화·보간은 시세 채우기와 같고 원본을 바꾸지 않는다',()=>{
  const ctx=load(),p=sale({startAuto:true,startLabel:'60일선',notify:{start:true,sales:true}}),data={plans:[p]},before=JSON.stringify(data);
  const rules=plain(ctx.buildTradeAlertRules(data,quote({'60일선':110,'25개월선':90})));
  assert.deepEqual(rules.map(r=>r.targetPrice),[110,100,90]);assert.equal(JSON.stringify(data),before);
  assert.equal(ctx.buildTradeAlertRules(data,quote({}, {kind:'국내'})).length,0);
  const krw=sale({currency:'KRW',startAuto:true,startLabel:'60일선',notify:{start:true}});
  assert.equal(ctx.buildTradeAlertRules({plans:[krw]},quote({'60일선':101.6},{kind:'국내'}))[0].targetPrice,102);
});
test('자동 시세 갱신은 같은 알림 이력, 직접 기준가 변경은 새 이력으로 판정한다',()=>{
  const ctx=load(),p=sale({startAuto:true,startLabel:'60일선',notify:{start:true}}),get=q=>plain(ctx.buildTradeAlertRules({plans:[p]},q))[0];
  const first=get(quote({'60일선':100,'25개월선':80})),second=get(quote({'60일선':101,'25개월선':81}));
  assert.notEqual(first.targetPrice,second.targetPrice);assert.equal(first.revision,second.revision);
  p.auto={at:'2026-10-03T01:00:00Z',startPrice:100,endPrice:80};p.startPrice=98;
  const overridden=get(quote({'60일선':100,'25개월선':80}));assert.equal(overridden.targetPrice,98);assert.notEqual(overridden.revision,first.revision);
  const later=get(quote({'60일선':101,'25개월선':81}));assert.equal(later.targetPrice,101);
});
test('비트코인 분할매도 알림은 BTC-USD 코인 시세와 자동 기준가를 사용한다',()=>{
  const ctx=load(),p=sale({ticker:'비트코인',startAuto:true,startLabel:'60일선',notify:{start:true,sales:true},checked:[false,true,false]}),q=quote();
  q.stocks['BTC-USD']={kind:'코인',asOf:'2026-10-02',close:61000,ma:{'60일선':60000,'25개월선':50000}};
  const before=JSON.stringify(p),rules=plain(ctx.buildTradeAlertRules({plans:[p]},q));
  assert.deepEqual(rules.map(r=>[r.ticker,r.quoteKey,r.quoteKind,r.targetPrice,r.condition]),[
    ['BTC-USD','BTC-USD','코인',60000,'down'],['BTC-USD','BTC-USD','코인',50000,'down'],
  ]);
  assert.equal(JSON.stringify(p),before);
  assert.equal(ctx.buildTradeAlertRules({plans:[{...p,currency:'KRW'}]},q).length,0);
  const etf=ctx.buildTradeAlertRules({plans:[{...p,ticker:'BTC'}]},q);
  assert.ok(etf.every(r=>r.quoteKind==='해외'&&r.ticker==='BTC'),'BTC 심볼은 미국 ETF로 남긴다');
});
test('원시 봉과 브라우저 종가 캐시로 계산한 기준가가 같다',()=>{
  const ctx=load(),p=sale({startAuto:true,startLabel:'2일선',endLabel:'직접',notify:{start:true}}),q=quote();
  q.stocks.AAA.daily=[['2026-10-01',0,0,0,98,0],['2026-10-02',0,0,0,102,0]];
  assert.deepEqual(plain(ctx.buildTradeAlertRules({plans:[p]},q)),plain(ctx.buildTradeAlertRules({plans:[p]},ctx.slimPrices(q))));
  assert.equal(ctx.buildTradeAlertRules({plans:[p]},q)[0].targetPrice,100);
});
test('달러선물은 현물 시세를 판단에 쓰고 보유 월물을 보존하며 매수 완료·OFF 일선을 제외한다',()=>{
  const ctx=load(),f={positions:[{month:'202611',contracts:2},{month:'202610',contracts:0},{month:'202612',contracts:1}],notify:{levels:true},levels:[{days:25,price:1,contracts:0,tranches:[]},{days:60,price:2,notify:false,tranches:[]},{days:80,price:3,contracts:1,tranches:[{completed:true}]}]},q=quote();
  q.futures['202611']={kind:'달러선물',asOf:'2026-10-02',close:1300,ma:{'25일선':1350.126}};
  q.fx={USDKRW:{kind:'현물환율',asOf:'2026-10-02',close:1320,ma:{'25일선':1350.126}}};
  f.auto={at:q.updatedAt,'25일선':1};
  const rules=plain(ctx.buildTradeAlertRules({futures:f},q));assert.equal(rules.length,1);assert.deepEqual([rules[0].ticker,rules[0].targetPrice,rules[0].quoteGroup,rules[0].quoteKey,rules[0].quoteKind],['202611',1350.13,'fx','USDKRW','현물환율']);
  f.positions=[];assert.equal(ctx.buildTradeAlertRules({futures:f},q).length,0);
});
// 회차·시세 모두 가상 데이터. 32일선은 25일선 구간의 끝 가격으로만 사용한다.
const futurePlan=(extra={})=>({positions:[{month:'202612',contracts:1}],levels:[
  {days:25,price:1400,contracts:3,tranches:[0,1,2].map(slot=>({slot,price:1400+slot*10,completed:false}))},
  {days:32,price:1430,contracts:0,tranches:[],notify:false},
],...extra});
test('달러선물 분할매수 세대는 일반·이동평균 종료의 ID와 서명만 바꾸고 손절/재매수는 유지한다',()=>{
  for(const buyPlan of [undefined,{startLine:'25일선',endLine:'42일선',endPrice:1440,contracts:3,units:['일선']}]){
    const ctx=load(),f=futurePlan({buyPlan,notify:{levels:true},rebuy:{
      stopEpoch:'example-stop',lowPrice:1300,floorPrice:1250,contracts:2,sellPct:100,steps:2,
      cuts:[],stages:[{name:'25일선',price:1301}],notify:{breakdown:true,cuts:true,buys:true},
    }});
    Object.assign(f.levels[0].tranches[1],{price:1415,priceOverride:1415});
    const get=()=>plain(ctx.buildTradeAlertRules({futures:f},null,true));
    const legacy=get(),expectedId='trade:future:0:2:manual:1415';
    assert.ok(legacy.some(rule=>rule.id===expectedId&&rule.targetPrice===1415));
    assert.ok(legacy.some(rule=>rule.id.startsWith('trade:future-rebuy:')));
    for(const invalid of [undefined,0,[],':old','epoch\n','a'.repeat(81)]){
      f.buyPlanEpoch=invalid;
      assert.deepEqual(get(),legacy);
    }
    for(const epoch of ['first-epoch','second_epoch']){
      f.buyPlanEpoch=epoch;
      f.buyPlanArchive=[{id:epoch,rounds:[{line:'25일선',slot:0,executionPrice:1400,mergedMonth:'202612'}]}];
      const before=JSON.stringify(f);
      assert.deepEqual(get(),legacy.map(rule=>rule.id.startsWith('trade:future:')?{
        ...rule,id:rule.id+':epoch:'+epoch,
        revision:JSON.stringify([...JSON.parse(rule.revision),['buyPlanEpoch',epoch]]),
      }:rule));
      assert.equal(JSON.stringify(f),before);
    }
    f.levels[0].tranches[1].completed=true;
    assert.ok(!get().some(rule=>rule.id.startsWith(expectedId)));
  }
});
test('달러선물 회차별 선택은 기존 기준선·전체 설정을 따르고 읽을 때 필드를 만들지 않는다',()=>{
  const ctx=load(),f=futurePlan(),l=f.levels[0],t=l.tranches[0],before=JSON.stringify(f);
  assert.equal(ctx.tradeFutureTrancheEnabled(f,l,t),false);
  assert.deepEqual(plain(ctx.buildTradeAlertRules({futures:f},null)),[]);
  assert.equal(JSON.stringify(f),before);
  f.notify={levels:true};assert.equal(ctx.tradeFutureTrancheEnabled(f,l,t),true);
  l.notify=false;assert.equal(ctx.tradeFutureTrancheEnabled(f,l,t),false);
  t.notify=true;assert.equal(ctx.tradeFutureTrancheEnabled(f,l,t),true);
  l.notify=true;t.notify=false;assert.equal(ctx.tradeFutureTrancheEnabled(f,l,t),false);
  const inherited=futurePlan({notify:{levels:true}}),snapshot=JSON.stringify(inherited);
  assert.deepEqual(plain(ctx.buildTradeAlertRules({futures:inherited},null)).map(r=>r.targetPrice),[1400,1410,1420]);
  assert.equal(JSON.stringify(inherited),snapshot);
});
test('달러선물 회차별 ON·OFF는 실제 발송 규칙만 고르고 기존 id·라벨·이력을 보존한다',()=>{
  const ctx=load(),f=futurePlan({notify:{levels:true}}),l=f.levels[0],before=plain(ctx.buildTradeAlertRules({futures:f},null));
  ctx.setTradeFutureTrancheAlert(l,1,false);
  assert.deepEqual(plain(ctx.buildTradeAlertRules({futures:f},null)),[before[0],before[2]]);
  assert.equal(Object.hasOwn(l,'notify'),false);assert.equal(Object.hasOwn(l.tranches[0],'notify'),false);
  l.notify=false;ctx.setTradeFutureTrancheAlert(l,1,true);
  assert.deepEqual(plain(ctx.buildTradeAlertRules({futures:f},null)),[before[1]],'기준선 OFF여도 직접 켠 회차는 보낸다');
  assert.equal(before[1].id,'trade:future:0:2');assert.equal(before[1].label,'달러선물 25일선 2차');
  l.tranches[1].completed=true;assert.equal(ctx.buildTradeAlertRules({futures:f},null).length,0);
  l.tranches[1].completed=false;assert.deepEqual(plain(ctx.buildTradeAlertRules({futures:f},null)),[before[1]],'완료 해제 시 기존 회차 선택으로 돌아간다');
});
test('달러선물 같은 가격의 여러 계약은 켠 미완료 계약이 있을 때 중복 없이 한 번 알린다',()=>{
  const ctx=load(),f=futurePlan(),l=f.levels[0];
  l.contracts=6;l.tranches=[0,0,1,1,2,2].map(slot=>({slot,completed:false,notify:false}));
  ctx.setTradeFutureTrancheAlert(l,2,true);ctx.setTradeFutureTrancheAlert(l,3,true);
  const get=()=>plain(ctx.buildTradeAlertRules({futures:f},null));
  assert.deepEqual(get().map(r=>r.id),['trade:future:0:2']);
  l.tranches[2].completed=true;assert.equal(get().length,1);
  ctx.setTradeFutureTrancheAlert(l,3,false);assert.equal(get().length,0);
  f.levels[1].price=0;ctx.setTradeFutureTrancheAlert(l,5,true);
  assert.deepEqual(get().map(r=>[r.id,r.targetPrice]),[['trade:future:0',1400]],'중간 가격이 없으면 기존 한 번 알림을 유지한다');
  l.days=0;l.label='가상 추가';
  assert.deepEqual(get().map(r=>[r.id,r.label,r.condition]),[['trade:future:0','달러선물 추가 1','down']]);
});
test('달러선물 회차별 직접 수정가는 알림 가격·이력에 반영하고 다른 회차는 유지한다',()=>{
  const ctx=load(),f=futurePlan({notify:{levels:true}}),l=f.levels[0],get=()=>plain(ctx.buildTradeAlertRules({futures:f},null));
  const before=get();Object.assign(l.tranches[1],{price:1415,priceOverride:1415});
  const snapshot=JSON.stringify(f),rules=get(),manual=rules.find(r=>r.targetPrice===1415);
  assert.deepEqual(rules.map(r=>r.targetPrice),[1400,1415,1420]);
  assert.equal(manual.label,'달러선물 25일선 2차');assert.equal(manual.condition,'up');
  assert.equal(manual.id,'trade:future:0:2:manual:1415');
  assert.deepEqual([rules[0],rules[2]],[before[0],before[2]]);
  assert.equal(JSON.stringify(f),snapshot,'알림을 계산해도 저장 기록은 바뀌지 않는다');
  Object.assign(l.tranches[1],{price:1416,priceOverride:1416});
  const changed=get().find(r=>r.targetPrice===1416);assert.notEqual(changed.revision,manual.revision);
  l.tranches[1].completed=true;assert.deepEqual(get(),[before[0],before[2]]);
});
test('달러선물 같은 회차의 기본가·수정가를 나누고 같은 가격은 ON 우선으로 한 번만 알린다',()=>{
  const ctx=load(),f=futurePlan(),l=f.levels[0];l.contracts=5;
  l.tranches=[{slot:1,notify:true},{slot:1,price:1415,priceOverride:1415,notify:false},{slot:1,price:1415,priceOverride:1415,notify:true},{slot:1,price:1410,priceOverride:1410,notify:true},{slot:1,price:1416,priceOverride:1416,notify:false}];
  const get=quiet=>plain(ctx.buildTradeAlertRules({futures:f},null,quiet));
  assert.deepEqual(get(false).map(r=>[r.id,r.targetPrice]),[['trade:future:0:2',1410],['trade:future:0:2:manual:1415',1415]]);
  assert.deepEqual(get(true).map(r=>[r.targetPrice,r.notify]),[[1410,undefined],[1415,undefined],[1416,false]]);
  l.tranches[2].completed=true;
  assert.deepEqual(get(false).map(r=>r.targetPrice),[1410]);
  assert.deepEqual(get(true).map(r=>[r.targetPrice,r.notify]),[[1410,undefined],[1415,false],[1416,false]]);
});
test('달러선물 다음 기준가가 없으면 기본 회차는 합치되 직접 수정가는 유지한다',()=>{
  const ctx=load(),f=futurePlan({notify:{levels:true}}),l=f.levels[0];f.levels[1].price=0;
  Object.assign(l.tranches[1],{price:1415,priceOverride:1415});
  const rules=plain(ctx.buildTradeAlertRules({futures:f},null));
  assert.deepEqual(rules.map(r=>[r.id,r.targetPrice]),[['trade:future:0',1400],['trade:future:0:manual:1415',1415]]);
  l.tranches[1].priceOverride=0;
  assert.deepEqual(plain(ctx.buildTradeAlertRules({futures:f},null)).map(r=>[r.id,r.targetPrice]),[['trade:future:0',1400]]);
});
test('달러선물 기준가 시세가 없어도 직접 입력한 회차 매수가로 알린다',()=>{
  const ctx=load(),f=futurePlan({notify:{levels:true}}),l=f.levels[0];l.price=0;
  Object.assign(l.tranches[1],{price:1415,priceOverride:1415});
  const rules=plain(ctx.buildTradeAlertRules({futures:f},null));
  assert.deepEqual(rules.map(r=>[r.id,r.targetPrice]),[['trade:future:0:manual:1415',1415]]);
  l.tranches[1].completed=true;assert.deepEqual(plain(ctx.buildTradeAlertRules({futures:f},null)),[]);
});
test('달러선물 직접 추가한 기준선도 회차에서 고친 가격을 사용하고 빈 옛 가격만 기준가를 따른다',()=>{
  const ctx=load(),f=futurePlan({notify:{levels:true}}),l=f.levels[0];l.days=0;l.unit='';l.label='가상 직접 매수';
  l.tranches=[{price:1400},{price:1415},{}];
  const get=()=>plain(ctx.buildTradeAlertRules({futures:f},null));
  assert.deepEqual(get().map(r=>[r.id,r.targetPrice,r.condition]),[['trade:future:0',1400,'down'],['trade:future:0:manual:1415',1415,'down']]);
  l.tranches[1].price=0;assert.deepEqual(get().map(r=>r.targetPrice),[1400]);
});
test('달러선물 전체 ON·OFF는 회차 예외를 지우고 체결·가격·다른 알림을 보존한다',()=>{
  const ctx=load(),f=futurePlan({notify:{levels:false,other:true}}),l=f.levels[0];
  l.notify=false;l.tranches[0].notify=false;l.tranches[1].notify=true;
  Object.assign(l.tranches[2],{completed:true,executionPrice:1419,mergedMonth:'202612',notify:false});
  const tranches=plain(l.tranches);tranches.forEach(t=>delete t.notify);
  ctx.setTradeLevelAll(f,true);
  assert.deepEqual(plain(l.tranches),tranches);assert.deepEqual(plain(f.notify),{levels:true,other:true});
  assert.ok(f.levels.every(x=>!Object.hasOwn(x,'notify')));
  assert.deepEqual(plain(ctx.buildTradeAlertRules({futures:f},null)).map(r=>r.targetPrice),[1400,1410,1430]);
  ctx.setTradeFutureTrancheAlert(l,0,true);ctx.setTradeLevelAll(f,false);
  assert.equal(ctx.buildTradeAlertRules({futures:f},null).length,0);assert.deepEqual(plain(l.tranches),tranches);
});
test('재매수의 이탈·회차 손절·단계 회차를 기존 배분에 연결하고 빈 추정가격을 제외한다',()=>{
  const ctx=load(),r=rebuy({notify:{breakdown:true,cuts:true,buys:true,deadlines:true},cuts:[{shares:10,price:9900}]});
  r.stages.push({name:'60분봉',price:0,done:false});
  const rules=plain(ctx.buildTradeAlertRules({rebuy:{items:[r]}},null));
  assert.ok(rules.some(x=>x.label==='재매수 신저점 이탈'&&x.condition==='below'));
  assert.ok(!rules.some(x=>x.label==='재매수 손절 1회'));
  assert.ok(rules.some(x=>x.label==='재매수 손절 2회'&&x.targetPrice===9800));
  assert.ok(!rules.some(x=>x.label.includes('기한')),'재매수 기한 알림은 없다');
  assert.deepEqual(rules.filter(x=>x.id.includes(':buy:')).map(x=>[x.label,Math.round(x.targetPrice*100)/100]),[['재매수 25선',9600],['재매수 25선 2차',9633.33],['재매수 25선 3차',9666.67],['재매수 25일선',9700]],
    '옛 이름 25분봉은 25선으로, 25선→25일선은 3회, 25일선은 다음 60선 기준가가 비어 한 번에(추정 회차는 알리지 않음)');
  assert.equal(rules.find(x=>x.label==='재매수 25선').id,'trade:rebuy:demo-rebuy:buy:25%EC%84%A0:0','1차는 예전 단계 알림과 같은 id(알림 이력 유지)');
  const s=ctx.rebuySummary(r);for(const x of rules.filter(x=>x.id.includes(':buy:')))assert.ok(s.plan[Number(x.id.split(':')[5])]>0);
  r.stages[0].buys=[{shares:5,price:9600}];r.splits=2;
  const after=plain(ctx.buildTradeAlertRules({rebuy:{items:[r]}},null)).map(x=>x.label);
  assert.deepEqual(after,['재매수 손절 2회','재매수 손절 3회','재매수 25선 2차','재매수 25선 3차','재매수 25일선'],'산 회차와 재매수 시작 뒤의 신저점 이탈은 제외하고 남은 손절(재이탈)은 유지');
});
test('재매수 시작 뒤 이탈은 멈추고 남은 손절은 유지하며 완료 단계·다 채운 기한·배분 없는 단계는 제외한다',()=>{
  const ctx=load(),r=rebuy({notify:{breakdown:true,cuts:true,buys:true,deadlines:true},cuts:[{shares:10,price:9900}]});
  r.stages[0]={name:'25분봉',price:9600,done:true,shares:11,execPrice:9600};
  assert.deepEqual(plain(ctx.buildTradeAlertRules({rebuy:{items:[r]}},null)).map(x=>x.label),['재매수 손절 2회','재매수 손절 3회'],'재이탈에 대비해 남은 손절만 알린다');
  r.stages[0].shares=2;
  const rules=plain(ctx.buildTradeAlertRules({rebuy:{items:[r]}},null));
  assert.ok(rules.every(x=>!x.label.includes('이탈')&&x.label!=='재매수 손절 1회'&&x.label!=='재매수 25선'));
  assert.ok(rules.some(x=>x.label==='재매수 손절 2회'));
  assert.ok(rules.some(x=>x.label==='재매수 25일선'));
  r.stages[1].price=11000;r.stages[0].done=false;
  assert.ok(!ctx.buildTradeAlertRules({rebuy:{items:[r]}},null).some(x=>x.label==='재매수 25일선'),'기본 범위 밖의 다음 평균선은 알리지 않는다');
  r.range={startLine:'25선',lastLine:'25일선',lastRound:3,names:['25선','25일선'],targetPct:100};
  const bounded=ctx.buildTradeAlertRules({rebuy:{items:[r]}},null);
  assert.ok(!bounded.some(x=>x.label==='재매수 25일선'),'최대 범위 안이어도 손절가 위의 다음 평균선은 알리지 않는다');
  assert.ok(bounded.some(x=>x.label==='재매수 25선'),'평균 손절가 이하 1회차는 알린다');
  assert.ok(!bounded.some(x=>x.id.includes(':buy:')&&x.targetPrice>9900),'실제 마지막 선의 후속 회차도 평균 손절가 위면 알리지 않는다');
  r.stages[1].price=9800;
  assert.ok(ctx.buildTradeAlertRules({rebuy:{items:[r]}},null).some(x=>x.label==='재매수 25일선'),'손절가 이하의 일반적인 다음 평균선은 정상 배분·알림한다');
});
// 데이터 저장소 scripts/ma_alerts.py의 TRADE_LABEL_RE와 같게 둔다 — 수집 작업은 라벨 하나라도 거부하면 연결 알림 전체를 보내지 않는다
const STAGE_LABEL='(?:[1-9]\\d{0,2}(?:일선|주선|개월선|분봉|단계|선)(?: [23]차)?)';
const TRADE_LABEL_RE=new RegExp(`^(?:분할매도 (?:첫 매도|[1-9]\\d{0,2}회)|달러선물 (?:[1-9]\\d{0,2}(?:선|일선|주선|개월선)(?: [23]차)?|추가 [1-9]\\d{0,2}|신저점 손절 시작|손절 [1-9]\\d?회|[1-9]\\d?회 손절 환율 복귀|재매수 ${STAGE_LABEL})|재매수 (?:신저점 이탈|손절 [1-9]\\d?회|[1-9]\\d?회 기한|${STAGE_LABEL}))$`);
test('재매수 단계 알림 이름은 N선·N일선, 직접 정한 이름은 N단계, 회차는 2차·3차로 수집 작업의 라벨 형식을 지킨다',()=>{
  const ctx=load(),notify={breakdown:true,cuts:true,buys:true,deadlines:true};
  const r=rebuy({notify,cuts:[{shares:10,price:9900}]});r.stages.push({name:'내 단계',price:9650,done:false});
  const f={positions:[{month:'202612',contracts:20}],levels:[],rebuy:{lowPrice:1400,floorPrice:1300,contracts:20,steps:3,currentPrice:1360,notify,
    cuts:[{contracts:9,price:1399.7,targetPrice:1400}],stages:[{name:'25분봉',price:1370},{name:'내 단계',price:1375},{name:'25일선',price:1380}]}};
  const before=JSON.stringify(f),rules=plain(ctx.buildTradeAlertRules({rebuy:{items:[r]},futures:f},null)),labels=rules.map(x=>x.label);
  assert.deepEqual(rules.filter(x=>x.id.includes(':buy:')).map(x=>x.label),['달러선물 재매수 25선','달러선물 재매수 25선 2차','달러선물 재매수 25선 3차','달러선물 재매수 2단계','달러선물 재매수 2단계 2차','달러선물 재매수 2단계 3차','달러선물 재매수 25일선',
    '재매수 25선','재매수 25선 2차','재매수 25선 3차','재매수 25일선','재매수 3단계']);
  assert.ok(labels.includes('달러선물 신저점 손절 시작')&&labels.includes('달러선물 손절 2회'));
  for(const label of labels)assert.match(label,TRADE_LABEL_RE);
  assert.equal(JSON.stringify(f),before,'알림 계산은 옛 이름 기록을 바꾸지 않는다');
});
test('시세로 채운 N선(60분봉) 단계는 이동평균만 움직이면 같은 알림 기준으로 보고 직접 고치면 새 기준으로 본다',()=>{
  const ctx=load(),r=rebuy({notify:{buys:true},cuts:[{shares:10,price:9900}],stages:[{name:'25분봉',price:0,done:false},{name:'25일선',price:9700,done:false}]});
  const doc=v=>({updatedAt:`2026-10-0${v}T01:00:00Z`,stocks:{TEST:{kind:'해외',asOf:'2026-10-02',close:9500,ma:{'25선':9600+v,'25일선':9700}}},futures:{}});
  const get=(data,q)=>plain(ctx.buildTradeAlertRules(data,q)).find(x=>x.label==='재매수 25선');
  const data={rebuy:{items:[r]}};ctx.fillPrices(data,doc(1));
  const first=get(data,doc(1)),second=get(data,doc(2));
  assert.deepEqual([first.targetPrice,second.targetPrice],[9601,9602]);
  assert.equal(first.revision,second.revision);
  r.stages[0].price=9650;
  assert.notEqual(get(data,null).revision,first.revision);
});
test('미국 종목 재매수 알림은 달러 시세(해외)로, 국내 코드는 국내 시세로 판정하고 종류가 다른 시세면 만들지 않는다',()=>{
  const ctx=load(),notify={breakdown:true};
  const us=rebuy({id:'us',ticker:'spy',notify}),kr=rebuy({id:'kr',ticker:'900001',notify});
  const q={updatedAt:'2026-10-03T01:00:00Z',stocks:{SPY:{kind:'해외',asOf:'2026-10-02',close:9500,ma:{}},'900001':{kind:'국내',asOf:'2026-10-02',close:9500,ma:{}}},futures:{}};
  const rules=plain(ctx.buildTradeAlertRules({rebuy:{items:[us,kr]}},q));
  assert.deepEqual(rules.map(x=>[x.ticker,x.quoteGroup,x.quoteKind]),[['SPY','stocks','해외'],['900001','stocks','국내']]);
  q.stocks.SPY.kind='코인';assert.deepEqual(plain(ctx.buildTradeAlertRules({rebuy:{items:[us]}},q)),[]);
});
test('종류별 전체 ON/OFF는 개별 예외를 초기화하며 알림에 수량·메모를 포함하지 않는다',()=>{
  const ctx=load(),r=rebuy({note:'private-memo',cuts:[{shares:10,price:9900}]});
  ctx.setTradeRebuyAll(r,'buys',true);ctx.setTradeRebuyAlert(r,'buys',0,false);
  assert.equal(ctx.buildTradeAlertRules({rebuy:{items:[r]}},null).filter(x=>x.id.includes(':buy:')).length,1);
  ctx.setTradeRebuyAll(r,'buys',true);const out=JSON.stringify(ctx.buildTradeAlertRules({rebuy:{items:[r]}},null));
  assert.ok(!out.includes('private-memo'));assert.ok(!out.includes('shares'));assert.ok(!out.includes('amount'));
  ctx.setTradeRebuyAll(r,'buys',false);assert.equal(ctx.buildTradeAlertRules({rebuy:{items:[r]}},null).length,0);
});
test('실제 완료 체크 핸들러가 회차 체결 기록을 저장하고 이탈 알림만 멈추며 남은 손절 알림은 유지한다',()=>{
  const ctx=load(),r=rebuy({notify:{breakdown:true,cuts:true,buys:true,deadlines:true},cuts:[{shares:10,price:9900}]}),input={dataset:{trancheDone:'0:0'},checked:true};
  ctx.state={rebuy:{items:[r]},selectedRebuy:r.id};ctx.$$=()=>[input];ctx.cents=v=>Math.round(v);let saved=0,redrawn=0;
  ctx.save=()=>saved++;ctx.renderRebuy=()=>redrawn++;ctx.alert=msg=>{throw Error(msg);};
  const source=fs.readFileSync(path.join(__dirname,'../js/rebuy.js'),'utf8'),start=source.indexOf('  $$("[data-tranche-done]").forEach('),end=source.indexOf('  onEdit("[data-stage-price]"',start);
  assert.ok(start>=0&&end>start);vm.runInContext(source.slice(start,end),ctx);
  input.onchange();assert.equal(r.stages[0].buys[0].price,9600);assert.ok(r.stages[0].buys[0].shares>0);assert.equal(saved,1);assert.equal(redrawn,1);
  let rules=ctx.buildTradeAlertRules(ctx.state,null);assert.ok(rules.every(x=>!x.label.includes('이탈')&&x.label!=='재매수 25선'));assert.ok(rules.some(x=>x.label==='재매수 손절 2회'));
  input.checked=false;input.onchange();assert.equal(r.stages[0].buys,undefined);
  rules=ctx.buildTradeAlertRules(ctx.state,null);assert.ok(rules.some(x=>x.label==='재매수 신저점 이탈'));
});

test('재매수 손절 알림은 60회 이후의 회차도 생성하고 완료 기록만 제외한다',()=>{
  const ctx=load(),r=rebuy({stepPct:0.8,sellPct:1,steps:100,notify:{cuts:true}}),data={rebuy:{items:[r]}},before=JSON.stringify(data);
  let rules=plain(ctx.buildTradeAlertRules(data,null));assert.equal(rules.length,100);
  assert.equal(rules.at(-1).id,'trade:rebuy:demo-rebuy:cut:99');assert.ok(Math.abs(rules.at(-1).targetPrice-2000)<1e-6);assert.equal(JSON.stringify(data),before);
  r.cuts[99]={shares:10,price:2000};rules=plain(ctx.buildTradeAlertRules(data,null));assert.equal(rules.length,99);assert.equal(rules.some(x=>x.id==='trade:rebuy:demo-rebuy:cut:99'),false);
});

test('quiet 계산은 알림을 끈 미완료 매매 회차를 notify:false로 더하고 켠 규칙·화면 계산은 그대로 둔다',()=>{
  const ctx=load(),p=sale({notify:{start:true},checked:[false,false,true]}),data={plans:[p]},before=JSON.stringify(data);
  const on=plain(ctx.buildTradeAlertRules(data,quote())),all=plain(ctx.buildTradeAlertRules(data,quote(),true));
  assert.deepEqual(on.map(r=>r.label),['분할매도 첫 매도']);
  assert.deepEqual(all.map(r=>[r.label,r.notify]),[['분할매도 첫 매도',undefined],['분할매도 2회',false]],'완료 회차는 quiet에도 넣지 않는다');
  assert.deepEqual(all[0],on[0],'켠 규칙은 quiet 여부와 관계없이 같은 모양');
  assert.equal(JSON.stringify(data),before,'quiet 계산도 기록을 바꾸지 않는다');
  ctx.setTradePlanAll(p,true);
  assert.deepEqual(all.map(({notify,...rule})=>rule),plain(ctx.buildTradeAlertRules(data,quote())),'알림을 켜고 꺼도 같은 id·기준·이력');
});
test('quiet 계산은 재매수 손절·재매수 회차만 더하고 체결로 끝나지 않는 신저점 이탈은 켤 때만 넣는다',()=>{
  const ctx=load(),r=rebuy({cuts:[{shares:10,price:9900}]}),data={rebuy:{items:[r]}},before=JSON.stringify(data);
  assert.deepEqual(plain(ctx.buildTradeAlertRules(data,null)),[]);
  const all=plain(ctx.buildTradeAlertRules(data,null,true));
  assert.ok(all.length>0&&all.every(x=>x.notify===false));
  assert.ok(!all.some(x=>x.label.includes('이탈')));assert.ok(!all.some(x=>x.label==='재매수 손절 1회'),'완료한 손절 회차는 제외');
  assert.ok(all.some(x=>x.label==='재매수 손절 2회')&&all.some(x=>x.label==='재매수 25선'));
  assert.equal(JSON.stringify(data),before,'quiet 계산도 기록을 바꾸지 않는다');
  ctx.setTradeRebuyAll(r,'cuts',true);ctx.setTradeRebuyAll(r,'buys',true);
  assert.deepEqual(all.map(({notify,...x})=>x),plain(ctx.buildTradeAlertRules(data,null)).filter(x=>!x.label.includes('이탈')));
});
test('달러선물 재매수 뒤에도 부분·새 손절 알림과 OFF 회차 재알림을 유지하고 요약에 센다',()=>{
  const ctx=load(),f={positions:[{month:'202612',contracts:8}],levels:[],rebuy:{lowPrice:1400,floorPrice:1300,contracts:8,steps:2,stages:[{name:'25선',price:1390}],notify:{breakdown:true,cuts:true,cutsOverrides:{1:false}}}},data={futures:f};
  ctx.setFutureCutQty(f,0,'1');
  const before=plain(ctx.buildTradeAlertRules(data,null)).find(x=>x.id==='trade:future-rebuy:cut:0');
  assert.notEqual(ctx.setFutureBuyDone(f,0,0,true),false);
  const snapshot=JSON.stringify(data),rules=plain(ctx.buildTradeAlertRules(data,null));
  assert.deepEqual(rules,[before],'신저점 시작만 끄고 미완료 회차의 id·환율·이력은 유지');
  const quiet=plain(ctx.buildTradeAlertRules(data,null,true));
  assert.deepEqual(quiet.map(x=>[x.id,x.notify]),[['trade:future-rebuy:cut:0',undefined],['trade:future-rebuy:cut:1',false]]);
  const target={innerHTML:''};Object.assign(ctx,{state:data,priceData:null,$:()=>target});ctx.renderTradeAlertSummary();
  assert.match(target.innerHTML,/달러선물 <b>1<\/b>/,'켜 둔 남은 손절을 요약 수에 포함');
  assert.equal(JSON.stringify(data),snapshot,'알림과 요약 계산은 저장 기록을 바꾸지 않는다');
  ctx.setFutureCutDone(f,0,true);
  assert.deepEqual(plain(ctx.buildTradeAlertRules(data,null)),[],'완료 손절은 제외하고 OFF 선택을 지킨다');
  assert.deepEqual(plain(ctx.buildTradeAlertRules(data,null,true)).map(x=>x.id),['trade:future-rebuy:cut:1']);
  ctx.setFutureCutDone(f,1,true);assert.deepEqual(plain(ctx.buildTradeAlertRules(data,null,true)),[]);
});

test('quiet 계산은 달러선물 계약 회차만 더하고 같은 가격에 켠 계약이 있으면 켠 규칙 하나로 둔다',()=>{
  const ctx=load(),f=futurePlan(),l=f.levels[0],get=()=>plain(ctx.buildTradeAlertRules({futures:f},null,true));
  assert.deepEqual(get().map(r=>[r.targetPrice,r.notify]),[[1400,false],[1410,false],[1420,false]],'계약 수 없는 옛 기준선은 quiet에 넣지 않는다');
  ctx.setTradeFutureTrancheAlert(l,1,true);
  assert.deepEqual(get().map(r=>[r.id,r.notify]),[['trade:future:0',false],['trade:future:0:2',undefined],['trade:future:0:3',false]]);
  l.contracts=6;l.tranches=[0,0,1,1,2,2].map(slot=>({slot,completed:false,notify:false}));l.tranches[3].notify=true;l.tranches[4].completed=l.tranches[5].completed=true;
  assert.deepEqual(get().map(r=>[r.id,r.notify]),[['trade:future:0',false],['trade:future:0:2',undefined]],'완료한 가격 회차는 제외');
});

test('카드 스위치는 유효 미완료 규칙 중 하나만 ON이어도 켜지고 두 계획의 예외를 함께 정리한다',()=>{
  const ctx=load(),a=sale({notify:{start:false,sales:false,saleOverrides:{1:true}}}),
    b=sale({id:'second',notify:{start:false,sales:true,saleOverrides:{2:false}}}),c=sale({id:'other',ticker:'BBB'});
  let checked=true,saves=0;
  const button={getAttribute:()=>String(checked)};
  Object.assign(ctx,{state:{plans:[a,b,c]},priceData:quote(),esc:String,$$:()=>[button],save:()=>saves++});
  const before=JSON.stringify(ctx.state);
  assert.match(ctx.tradeCardSwitch('plan','AAA','분할매도'),/aria-checked="true"/);
  assert.equal(JSON.stringify(ctx.state),before);
  ctx.bindTradeCardSwitch('plan','AAA',()=>{});
  button.onclick();
  assert.deepEqual(a.notify,{start:false,sales:false});
  assert.deepEqual(b.notify,{start:false,sales:false});
  checked=false;button.onclick();
  const stamp=a.notify.onAt;
  assert.ok(Number.isFinite(Date.parse(stamp)));
  assert.equal(b.notify.onAt,stamp);
  assert.equal(c.notify,undefined);
  checked=true;button.onclick();
  assert.equal(a.notify.onAt,stamp);
  assert.equal(b.notify.onAt,stamp);
  assert.equal(saves,3);
});

test('네 매매 카드에서 기준가 대기 중에도 저장된 ON을 한 번 눌러 OFF로 바꾼다',()=>{
  const stamp='2026-10-05T01:01:00Z';
  const salePlan=sale({startAuto:true,startLabel:'60일선',startPrice:null,endPrice:null,
    notify:{start:true,sales:true,onAt:stamp}});
  const future={positions:[{month:'202612',contracts:8}],buyPlan:{startLine:'25일선',endLine:'32일선',contracts:3,units:['일선']},
    levels:[{days:25,contracts:3,notify:false,tranches:[{slot:0,notify:true},{slot:1},{slot:2}]},{days:32,contracts:0}],
    notify:{levels:false,onAt:stamp},
    rebuy:{lowPrice:1400,floorLine:'25일선',contracts:8,steps:2,cuts:[],stages:[],
      notify:{cuts:false,cutsOverrides:{1:true},onAt:stamp}}};
  const etf=rebuy({lowPrice:120,shares:400,sellPct:5,stages:[{name:'25선',notify:true}],
    cuts:[{shares:100,price:120}],notify:{breakdown:false,cuts:false,buys:false,onAt:stamp}});
  const state={plans:[salePlan],futures:future,rebuy:{items:[etf]}};
  const missing={updatedAt:stamp,stocks:{},futures:{}};
  const recovered={updatedAt:'2026-10-05T01:03:00Z',stocks:{
    AAA:{kind:'해외',asOf:'2026-10-05',close:115,ma:{'60일선':100,'25개월선':120}},
    TEST:{kind:'해외',asOf:'2026-10-05',close:105,ma:{'25선':110}}},
    futures:{202612:{kind:'달러선물',asOf:'2026-10-05',close:1420,ma:{'25일선':1400,'32일선':1430}}}};
  for(const [kind,ticker,plan] of [['plan','AAA',salePlan],['future','202612',future],
    ['future-rebuy','202612',future.rebuy],['rebuy','TEST',etf]]){
    const ctx=load(),current=()=>ctx.tradeCardSwitch(kind,ticker,kind),selector=r=>r.id.startsWith(`trade:${kind}:`);
    const button={getAttribute:()=>String(current().includes('aria-checked="true"'))};
    Object.assign(ctx,{state,priceData:missing,esc:String,$$:()=>[button],save(){}});
    const before=JSON.stringify(state);
    assert.equal(ctx.buildTradeAlertRules(state,missing).filter(selector).length,0,kind);
    assert.match(current(),/aria-checked="true"/,kind);
    assert.equal(JSON.stringify(state),before,kind);
    ctx.bindTradeCardSwitch(kind,ticker,()=>{});
    button.onclick();
    assert.match(current(),/aria-checked="false"/,kind);
    assert.equal(plan.notify.onAt,stamp,kind);
    assert.ok(!Object.keys(plan.notify).some(key=>key.endsWith('Overrides')),kind);
    assert.equal(ctx.buildTradeAlertRules(state,recovered).filter(selector).length,0,kind);
  }
});

test('시세 대기 중 종료한 계좌와 계약은 묶음 스위치와 요약 개수에서 빠진다',()=>{
  const ctx=load(),target={innerHTML:''},first=sale({id:'a',checked:[true,true,true],notify:{start:true,sales:true}}),
    second=sale({id:'b',startPrice:null,endPrice:null,notify:{sales:false,saleOverrides:{2:true}}});
  const future=futurePlan({levels:[{days:25,contracts:1,tranches:[{completed:true,notify:true}]}],notify:{levels:true}});
  Object.assign(ctx,{state:{plans:[first,second],futures:future},priceData:{stocks:{}},esc:String,$:()=>target});
  assert.match(ctx.tradeCardSwitch('plan','AAA','분할매도'),/aria-checked="true"/);
  assert.match(ctx.tradeCardSwitch('future','202612','달러선물'),/aria-checked="false"/);
  ctx.renderTradeAlertSummary();
  assert.match(target.innerHTML,/분할매도 <b>1<\/b>/);
  second.checked=[false,false,true];
  assert.match(ctx.tradeCardSwitch('plan','AAA','분할매도'),/aria-checked="false"/);
  ctx.renderTradeAlertSummary();
  assert.match(target.innerHTML,/분할매도 <b>0<\/b>/);
});

test('선택적 onAt은 켜진 분할매도·선물·선물 재매수·재매수 규칙의 다른 출력을 바꾸지 않는다',()=>{
  const ctx=load(),f=futurePlan();
  ctx.setTradeLevelAll(f,true);
  const data={plans:[sale({notify:{start:true,sales:false}})],futures:{...f,
    rebuy:{lowPrice:1400,floorPrice:1300,contracts:8,steps:2,stages:[{name:'25선',price:1390}],notify:{breakdown:true,cuts:true}}},
    rebuy:{items:[rebuy({notify:{breakdown:true,cuts:true,buys:true}})]}};
  const baseline=plain(ctx.buildTradeAlertRules(data,null,true)),onAt='2026-10-06T01:01:00.000Z';
  for(const plan of [data.plans[0],data.futures,data.futures.rebuy,data.rebuy.items[0]])plan.notify.onAt=onAt;
  const result=plain(ctx.buildTradeAlertRules(data,null,true));
  assert.deepEqual(result.map(({onAt,...rule})=>rule),baseline);
  assert.deepEqual(new Set(result.filter(r=>r.notify!==false).map(r=>r.id.split(':')[1])),new Set(['plan','future','future-rebuy','rebuy']));
  for(const rule of result)assert.equal(rule.onAt,rule.notify===false?undefined:onAt);
});

test('선물과 두 재매수 스위치는 기존 예외를 걷고 ON 시각을 저장한다',()=>{
  const ctx=load(),f=futurePlan(),r=rebuy({notify:{cutsOverrides:{0:true},buysOverrides:{0:false}},stages:[{name:'25선',price:9900,notify:false}]});
  f.rebuy={notify:{cutsOverrides:{0:true},buysOverrides:{'stage:0':false}},stages:[]};
  f.levels[0].notify=false;f.levels[0].tranches[0].notify=true;
  let checked=false;
  const button={getAttribute:()=>String(checked)};
  Object.assign(ctx,{state:{futures:f,rebuy:{items:[r]}},$$:()=>[button],save(){}});
  for(const [kind,ticker,plan] of [['future','202612',f],['future-rebuy','202612',f.rebuy],['rebuy','TEST',r]]){
    ctx.bindTradeCardSwitch(kind,ticker,()=>{});
    checked=false;button.onclick();const stamp=plan.notify.onAt;
    assert.ok(Number.isFinite(Date.parse(stamp)));
    assert.ok(!Object.keys(plan.notify).some(key=>key.endsWith('Overrides')));
    checked=true;button.onclick();assert.equal(plan.notify.onAt,stamp);
  }
  assert.equal(f.levels[0].notify,undefined);
  assert.equal(f.levels[0].tranches[0].notify,undefined);
  assert.equal(r.stages[0].notify,undefined);
});

test('옛 단일 재매수 카드의 스위치는 목록으로 이전해도 기존 규칙과 알림 이동을 유지한다',()=>{
  const ctx=load(),ticker='069500',stamp='2026-10-05T01:03:00.000Z';
  const legacy={ticker,lowPrice:11000,steps:1,cuts:[{shares:108,price:10000}],notify:{buys:true},
    stages:[{name:'25일선',done:true,price:8000,execPrice:8000,shares:10},{name:'60일선',done:false,price:0}]};
  const state={rebuy:legacy},prices={updatedAt:stamp,stocks:{[ticker]:{kind:'국내',asOf:'2026-10-05',
    close:9500,ma:{'25일선':8000,'60일선':9000}}}};
  const saved=[],switchHtml=()=>ctx.tradeCardSwitch('rebuy',ticker,'재매수');
  const button={getAttribute:()=>String(switchHtml().includes('aria-checked="true"'))};
  Object.assign(ctx,{state,priceData:prices,esc:String,$$:()=>[button],id:()=>'new-id',
    Date:class extends Date{constructor(){super(stamp);}},assetStore:{doc:{}},save:()=>saved.push(plain(state))});
  for(const name of ['assets-calc.js','push.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',name),'utf8'),ctx);

  const [rule]=plain(ctx.buildTradeAlertRules(state,prices));
  assert.match(rule.id,/^trade:rebuy:legacy-0:buy:/);
  assert.equal(button.getAttribute(),'true');
  assert.equal(Object.hasOwn(legacy,'id'),false);
  ctx.bindTradeCardSwitch('rebuy',ticker,()=>{});
  button.onclick();
  assert.equal(button.getAttribute(),'false');
  button.onclick();
  assert.equal(button.getAttribute(),'true');

  assert.equal(saved[0].rebuy.items[0].id,'legacy-0');
  assert.equal(saved[0].rebuy.items[0].notify.buys,false);
  const stored=saved[1].rebuy.items[0];
  assert.deepEqual(stored.cuts,legacy.cuts);
  assert.deepEqual(stored.stages,legacy.stages);
  assert.equal(stored.notify.onAt,stamp);
  assert.deepEqual(plain(ctx.buildTradeAlertRules(saved[1],prices)),[{...rule,onAt:stamp}]);
  assert.equal(ctx.pushAlertDestination({ticker,ruleId:rule.id}).rebuyRecord,state.rebuy.items[0]);

  state.rebuy.items.unshift(legacy);
  assert.equal(ctx.pushAlertDestination({ticker,ruleId:rule.id}),null);
});
