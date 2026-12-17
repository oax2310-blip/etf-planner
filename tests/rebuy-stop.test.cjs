const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=['ma-ladder','prices','rebuy','trade-alerts','assets-calc','futures-rebuy','data-validation','split-adjust'].map(f=>fs.readFileSync(path.join(__dirname,'../js',f+'.js'),'utf8')).join('\n;\n');
const load=()=>{const ctx=vm.createContext({});vm.runInContext(source,ctx);Object.assign(ctx,vm.runInContext('({etfRebuyReached,futureRebuyReached,splitPreview,applySplit,appendSplitLog})',ctx));return ctx;};
const plain=x=>JSON.parse(JSON.stringify(x)),date='2026-11-10',nextDate='2026-11-11';
const etf=(extra={})=>({id:'synthetic',ticker:'111111',name:'검증용 ETF',lowPrice:11000,shares:100,currentPrice:9900,stepPct:5,sellPct:20,steps:4,
  cuts:[{shares:20,price:10000}],stages:[{name:'125선',price:9400},{name:'200선',price:9900}],notify:{buys:true,cuts:true},...extra});
const fRecord=(extra={})=>({positions:[{month:'202612',contracts:20,settlementPrice:1500}],levels:[],rebuy:{
  lowPrice:1410,floorPrice:1250,contracts:30,sellPct:90,steps:3,currentPrice:1370,
  cuts:[{contracts:8,price:1400,targetPrice:1410,month:'202612'}],stages:[{name:'25선',price:1320},{name:'60선',price:1370}],
  notify:{buys:true,cuts:true},...extra}});
const data=r=>({rebuy:{items:[r]}});
const doc=(close=null,fx=null,rebuyStops)=>({updatedAt:date+'T02:00:00Z',
  stocks:close==null?{}:{'111111':{kind:'국내',asOf:date,close,ma:{'125선':9400,'200선':9900}}},
  fx:fx==null?{}:{USDKRW:{kind:'현물환율',asOf:date,close:fx,ma:{'25선':1320,'60선':1370}}},
  futures:fx==null?{}:{'202612':{kind:'달러선물',asOf:date,close:fx,ma:{'25선':1320,'60선':1370}}},
  ...(rebuyStops===undefined?{}:{rebuyStops})});
const rules=(ctx,d,p,quiet)=>plain(ctx.buildTradeAlertRules(d,p,quiet));
const buys=rs=>rs.filter(x=>/^trade:(?:rebuy:[^:]+|future-rebuy):buy:/.test(x.id));
const fields=s=>plain([s.plan,s.planKeys,s.rest,s.cycle??null,s.tranches.map(({paused,...x})=>x)]);
const state=(ctx,r,p,q,i=0)=>{const h=ctx.rebuyStopHistory(p,q);return ctx.rebuySummary(r,h.etf(r,i),h.split(i));};

test('ETF 현재가 상한은 상승 회차의 도달·일반/quiet 알림만 막고 배분·입력을 유지한다',()=>{
  const ctx=load(),r=etf(),d=data(r),old=plain(d),base=ctx.rebuySummary(r);
  const high=etf({currentPrice:10100}),view=ctx.rebuySummary(high);
  assert.equal(view.sellAvg,10000);
  assert.equal(view.rebuyPaused,true);
  assert.ok(view.tranches.some(x=>x.t===2&&x.price<=view.sellAvg&&x.paused));
  assert.ok(view.tranches.every(x=>!ctx.etfRebuyReached(x,high.currentPrice,view.stages[x.i])));
  assert.deepEqual(fields(view),fields(base));
  assert.ok(ctx.rebuyBuyRecord(high,0,0,'1'),'중지여도 실제 체결 입력 가능');
  for(const quiet of [false,true]){
    const normal=rules(ctx,d,doc(9900),quiet),stopped=rules(ctx,d,doc(10100),quiet);
    assert.ok(buys(normal).length>=3);
    assert.deepEqual(stopped,normal.filter(x=>!buys(normal).includes(x)));
  }
  assert.deepEqual(d,old);
  const disabled=data(etf({notify:{buys:false,cuts:true}}));
  assert.ok(buys(rules(ctx,disabled,doc(9900),true)).some(x=>x.notify===false));
  assert.equal(buys(rules(ctx,disabled,doc(10100),true)).length,0);
});

test('기억은 시세에만 남으며 ETF 재손절로 해제되고 다시 넘으면 새 시각의 중지가 생긴다',()=>{
  const ctx=load(),r=etf();
  r.stages[0].buys=[{shares:3,price:9400}];
  const d=data(r),initial=plain(d),prior=ctx.buildRebuyStops(d,doc(10100),null,date);
  assert.deepEqual(plain(prior),{'etf:synthetic':{cutMark:{count:1,last:1,sold:20,lastQty:20},since:date,ticker:'111111',cutUnits:[]}});
  const below=doc(9900,null,prior);
  assert.equal(state(ctx,r,d,ctx.slimPrices(below)).rebuyPaused,true);
  assert.deepEqual(plain(ctx.buildRebuyStops(d,below,prior,nextDate)),plain(prior));
  assert.deepEqual(d,initial);
  for(const quiet of [false,true])assert.equal(buys(rules(ctx,d,below,quiet)).length,0);
  const rec=ctx.rebuyCutRecord(r,1,'20',true);
  assert.equal(rec.afterLine,'125선');
  r.cuts.push(rec);
  assert.ok(ctx.rebuySummary(r).cycle,'기존 실제 재이탈 기록으로 새 계획');
  const live=etf(r);live.currentPrice=9900;
  const resumed=state(ctx,live,d,below);
  assert.equal(resumed.rebuyPaused,undefined);
  assert.ok(resumed.tranches.some(x=>ctx.etfRebuyReached(x,9900,resumed.stages[x.i])));
  for(const quiet of [false,true])assert.ok(buys(rules(ctx,d,below,quiet)).length>0);
  assert.deepEqual(plain(ctx.buildRebuyStops(d,below,prior,nextDate)),{});
  const again=ctx.buildRebuyStops(d,doc(10300),prior,nextDate);
  assert.equal(again['etf:synthetic'].since,nextDate);
  assert.equal(again['etf:synthetic'].cutMark.count,2);
  assert.ok(!buys(rules(ctx,d,doc(10300,null,again),true)).length);
});

test('중지 표지 전이: 원래 표지 유지, 정정·부분 삭제·복구는 유지, 전부 삭제나 신규 손절 후 평균 이하이면 해제',()=>{
  const ctx=load(),r=etf({cuts:[{shares:10,price:10000},{shares:10,price:10000}],currentPrice:10100});
  const get=()=>ctx.rebuySummary(r).stopState,mark=ctx.nextRebuyStop(null,get(),date);
  assert.ok(mark&&ctx.rebuyStopHeld(mark,get()));
  r.currentPrice=9900;
  assert.equal(ctx.nextRebuyStop(null,get(),date),null);
  assert.equal(ctx.nextRebuyStop(mark,get(),nextDate),mark);
  r.cuts[1]={shares:4,price:9900};
  assert.equal(ctx.nextRebuyStop(mark,get(),nextDate),mark);
  r.cuts.pop();
  assert.equal(ctx.nextRebuyStop(mark,get(),nextDate),mark);
  r.cuts.push({shares:10,price:10100});
  assert.equal(ctx.nextRebuyStop(mark,get(),nextDate),mark);
  r.cuts.push({shares:12,price:10000});
  assert.equal(ctx.nextRebuyStop(mark,get(),nextDate),null);
  r.currentPrice=10200;
  assert.equal(ctx.nextRebuyStop(mark,get(),nextDate).since,nextDate);
  r.cuts=[];
  assert.equal(ctx.nextRebuyStop(mark,get(),nextDate),null);
  assert.equal(ctx.rebuySummary(r,mark).rebuyPaused,undefined);
});

test('평균과 같음·시세 없음·미손절은 즉시 중지 아님; 부분 체결은 남은 몫만 중지; 하락은 기억일 때만 중지',()=>{
  const ctx=load(),r=etf();
  for(const currentPrice of [10000,0,undefined])assert.equal(ctx.rebuySummary(etf({currentPrice})).rebuyPaused,undefined);
  assert.equal(ctx.rebuySummary(etf({currentPrice:10100,cuts:[]})).rebuyPaused,undefined);
  const high=etf({currentPrice:10100});
  high.stages[0].buyCondition='down';
  high.stages[0].buys=[{shares:1,plannedShares:4,price:9400,partial:true}];
  const d=data(high),direct=ctx.rebuySummary(high),partial=direct.tranches.find(x=>x.partial);
  assert.equal(partial?.paused,undefined);
  assert.equal(partial?.qty,1);
  assert.ok(buys(rules(ctx,d,doc(10100),false)).some(x=>x.condition==='down'));
  const saved=ctx.buildRebuyStops(d,doc(10100),null,date),read=state(ctx,high,d,ctx.slimPrices(doc(9500,null,saved)));
  const rem=read.tranches.find(x=>x.partial);
  assert.ok(rem?.paused&&rem.qty===1&&rem.amount===partial.amount);
  assert.ok(ctx.rebuyBuyRecord(high,rem.i,rem.t,'2'));
  assert.ok(ctx.rebuySummary({...high,currentPrice:0},saved['etf:synthetic']).rebuyPaused,'시세가 사라져도 기억은 유지');
  for(const quiet of [false,true])assert.equal(buys(rules(ctx,d,doc(9500,null,saved),quiet)).length,0);
});

test('선물 이동평균 방식과 직접 분할은 기록 유지·새 손절 재개를 공유하고 하락 직접 분할은 즉시 판정만 제외한다',()=>{
  const ctx=load();
  for(const condition of [null,'up','down']){
    const base=fRecord(),f=condition?ctx.futureRebuyWithDirect(base,{startPrice:condition==='down'?1380:1320,endPrice:condition==='down'?1320:1380,rounds:2,contracts:6,condition}):base;
    assert.ok(f);
    const input={futures:f},normal=ctx.futureRebuySummary(f);
    f.rebuy.currentPrice=1410;
    const above=ctx.futureRebuySummary(f);
    assert.deepEqual(fields(above),fields(normal));
    assert.equal(!!above.rebuyPaused,condition!=='down');
    const mem=ctx.buildRebuyStops(input,doc(null,1410),null,date);
    assert.ok(mem.futures);
    for(const quiet of [false,true]){
      const before=buys(rules(ctx,input,doc(null,1410),quiet));
      assert.equal(before.length>0,condition==='down');
      assert.equal(buys(rules(ctx,input,doc(null,1370,mem),quiet)).length,0);
    }
    f.rebuy.currentPrice=1370;
    assert.ok(ctx.futureRebuySummary(f,mem.futures).rebuyPaused);
    f.rebuy.cutRestart={at:1,rebought:0};
    assert.ok(ctx.futureRebuySummary(f,mem.futures).rebuyPaused,'계획 전환만으로 재개하지 않는다');
    f.rebuy.cuts.push({contracts:4,price:1370,targetPrice:1390,month:'202612'});
    const resumed=ctx.futureRebuySummary(f,mem.futures);
    assert.equal(resumed.rebuyPaused,undefined);
    assert.equal(resumed.restart.at,1);
    assert.ok(resumed.tranches.some(x=>ctx.futureRebuyReached(x,1370)));
    for(const quiet of [false,true])assert.ok(buys(rules(ctx,input,doc(null,1370,mem),quiet)).length>0);
    assert.deepEqual(plain(ctx.buildRebuyStops(input,doc(null,1370),mem,nextDate)),{});
    assert.equal(ctx.buildRebuyStops(input,doc(null,1420),mem,nextDate).futures.since,nextDate);
  }
});

test('시세 중지 맵은 키·개수·날짜·수량·ETF 종목을 검증하고 저장 스냅샷 필드를 만들지 않는다',()=>{
  const ctx=load(),r=etf({id:undefined}),d=data(r);
  const mem=plain(ctx.buildRebuyStops(d,doc(10100),null,date)),good=mem['etf:legacy-0'];
  assert.ok(good);
  assert.deepEqual(plain(ctx.slimPrices(doc(9900,null,mem)).rebuyStops),mem);
  const bads=[[],{futures:{...good}},{'etf:':good},{'etf:x':{...good,ticker:'<bad>'}},
    {'etf:x':{...good,since:'2026-02-31'}},{'etf:x':{...good,cutMark:{count:2,last:1,sold:2}}},
    {'etf:x':{...good,cutMark:{...good.cutMark,sold:'20'}}},{'etf:x':{...good,cutMark:{...good.cutMark,last:10001}}},
    JSON.parse('{"__proto__":{}}'),Object.fromEntries(Array.from({length:1025},(_,i)=>['etf:'+i,good])),
    {...mem,unrelated:{since:date}}];
  for(const memory of bads){
    const low=doc(9900,null,memory),above=doc(10100,null,memory);
    assert.equal(ctx.slimPrices(low).rebuyStops,undefined);
    assert.ok(buys(rules(ctx,d,low,true)).length>0);
    assert.equal(buys(rules(ctx,d,above,true)).length,0);
    assert.ok(buys(rules(ctx,d,{...ctx.slimPrices(low),rebuyStops:memory},true)).length>0,'현재 형식을 주장해도 검증');
  }
  assert.equal(ctx.rebuyStopHistory(d,{rebuyStops:{'etf:legacy-0':{...good,ticker:'222222'}}}).etf(r,0),null);
  const collision=etf({id:'legacy-0'});
  assert.equal(ctx.rebuyStopHistory({rebuy:{items:[r,collision]}},{rebuyStops:mem}).etf(r,0),null);
  const snapshot=JSON.stringify(d);
  assert.equal(ctx.pricedSnapshot(snapshot,ctx.slimPrices(doc(null,null,mem))),snapshot);
  assert.deepEqual(plain(ctx.slimPrices(doc(null,null)).rebuyStops??null),null);
});

test('1차 ETF: 40→24주 정정은 유지, 실제 3회차 5주 손절 뒤 29주여도 재개·재중지',()=>{
  const ctx=load(),r=etf({cuts:[{shares:20,price:10000},{shares:20,price:10000}]}),d=data(r);
  r.stages[0].buys=[{shares:3,price:9400}];
  const at=(close,previous)=>{const p=doc(close,null,previous);p.stocks['111111'].ma['200선']=9800;return p;};
  const lock=ctx.buildRebuyStops(d,at(10100),null,date);
  const mark=lock['etf:synthetic'].cutMark;
  assert.deepEqual(plain(mark),{count:2,last:2,sold:40,lastQty:20});
  r.cuts[1].shares=4;r.currentPrice=9700;
  assert.deepEqual(plain(ctx.rebuySummary(r).stopState.cutMark),{count:2,last:2,sold:24,lastQty:4});
  assert.deepEqual(plain(ctx.buildRebuyStops(d,at(9700),lock,nextDate)),plain(lock),'정정만으로는 유지');
  r.cuts[1]=null;
  assert.deepEqual(plain(ctx.buildRebuyStops(d,at(9700),lock,nextDate)),plain(lock),'일부 삭제 유지');
  r.cuts[1]={shares:4,price:10000};
  assert.deepEqual(plain(ctx.buildRebuyStops(d,at(9700),lock,nextDate)),plain(lock),'삭제했던 슬롯 복구도 유지');
  r.cuts[2]=ctx.rebuyCutRecord(r,2,'5',true);
  const priced=plain(r);
  ctx.fillPrices(data(priced),ctx.slimPrices(at(9700,lock)));
  const view=state(ctx,priced,d,ctx.slimPrices(at(9700,lock)));
  assert.deepEqual(plain(view.stopState.cutMark),{count:3,last:3,sold:29,lastQty:5});
  assert.ok(Math.abs(view.sellAvg-9887.931)<.001);
  assert.equal(view.cycle.start,2);
  assert.equal(view.rebuyPaused,undefined);
  assert.ok(view.tranches.some(x=>ctx.etfRebuyReached(x,9700,view.stages[x.i])));
  for(const quiet of [false,true])assert.equal(buys(rules(ctx,d,at(9700,lock),quiet)).length,3);
  assert.deepEqual(plain(ctx.buildRebuyStops(d,at(9700),lock,nextDate)),{});
  assert.deepEqual(plain(ctx.buildRebuyStops(d,at(10100),lock,nextDate)['etf:synthetic'].cutMark),{count:3,last:3,sold:29,lastQty:5});
  for(const quiet of [false,true])assert.equal(buys(rules(ctx,d,at(10100,lock),quiet)).length,0);
});

test('1차 선물: 16→9계약 정정 뒤 cutRestart 신규 2계약으로 11계약이어도 이동평균·직접 분할 재개',()=>{
  const ctx=load();
  for(const condition of [null,'up','down']){
    const f=fRecord({cuts:[{contracts:8,price:1400,targetPrice:1410,month:'202612'},{contracts:8,price:1400,targetPrice:1330,month:'202612'}]});
    const planned=condition?ctx.futureRebuyWithDirect(f,{startPrice:condition==='down'?1370:1320,endPrice:condition==='down'?1320:1370,rounds:2,contracts:6,condition}):f;
    const r=planned.rebuy,d={futures:planned},prior=ctx.buildRebuyStops(d,doc(null,1410),null,date);
    assert.deepEqual(plain(prior.futures.cutMark),{count:2,last:2,sold:16,lastQty:8});
    r.cuts[1].contracts=1;r.cutRestart={at:2,rebought:0};
    assert.deepEqual(plain(ctx.buildRebuyStops(d,doc(null,1300),prior,nextDate)),plain(prior));
    assert.notEqual(ctx.setFutureCutQty(planned,2,'2'),false,'실제 누적 체결 입력으로 새 슬롯을 추가');
    r.cuts[2].price=1300;
    r.currentPrice=1300;
    const view=ctx.futureRebuySummary(planned,prior.futures);
    assert.deepEqual(plain(view.stopState.cutMark),{count:3,last:3,sold:11,lastQty:2});
    assert.ok(Math.abs(view.sellAvg-1381.818)<.001);
    assert.equal(view.restart.at,2);
    assert.equal(view.rebuyPaused,undefined);
    for(const quiet of [false,true]){
      assert.equal(buys(rules(ctx,d,doc(null,1300,prior),quiet)).length,condition?2:4);
      const high=buys(rules(ctx,d,doc(null,1420,prior),quiet)).length;
      assert.equal(high,condition==='down'?2:0);
    }
    assert.deepEqual(plain(ctx.buildRebuyStops(d,doc(null,1300),prior,nextDate)),{});
    const again=ctx.buildRebuyStops(d,doc(null,1420),prior,nextDate);
    assert.equal(again.futures.since,nextDate);
    assert.deepEqual(plain(again.futures.cutMark),{count:3,last:3,sold:11,lastQty:2});
    for(const quiet of [false,true])assert.equal(buys(rules(ctx,d,doc(null,1420,again),quiet)).length,0);
  }
});

test('1차 손절 표지: 삭제로 수량·회차 수가 줄어도 높은 신규 슬롯은 재개, 앞 슬롯 추가 체결·빈 슬롯 복원은 유지',()=>{
  const ctx=load(),r=etf({currentPrice:10100,cuts:[{shares:20,price:10000},null,{shares:20,price:10000,partial:true,plannedShares:30}]});
  const get=()=>ctx.rebuySummary(r).stopState,prior=ctx.nextRebuyStop(null,get(),date);
  r.currentPrice=9900;
  r.cuts[0]=ctx.rebuyCutRecord(r,0,'25',false);
  assert.equal(r.cuts[0].shares,25,'마지막이 아닌 슬롯의 수량만 늘어난다');
  assert.equal(ctx.nextRebuyStop(prior,get(),nextDate),prior);
  r.cuts[0]=ctx.rebuyCutRecord(r,0,'20',true);
  assert.equal(ctx.nextRebuyStop(prior,get(),nextDate),prior);
  r.cuts[1]={shares:3,price:10000};
  assert.equal(ctx.nextRebuyStop(prior,get(),nextDate),prior,'중지 당시 마지막 슬롯 이내의 기록은 신규인지 복원인지 알 수 없다');
  r.cuts[1]=null;r.cuts[2]=null;
  r.cuts[3]=ctx.rebuyCutRecord(r,3,'5',true);r.currentPrice=9750;
  assert.deepEqual(plain(get().cutMark),{count:2,last:4,sold:25,lastQty:5},'회차 수가 늘지 않더라도 더 뒤의 실제 신규 슬롯은 증거');
  assert.equal(ctx.nextRebuyStop(prior,get(),nextDate),null);
});

test('1차 신규 기억은 이번 파일의 양수 시세만 근거로 삼고 누락·0·오래된 시세에서 기존 기억은 유지',()=>{
  const ctx=load(),r=etf({currentPrice:10100}),f=fRecord({currentPrice:1410}),d={...data(r),futures:f};
  const high=doc(10100,1410),saved=ctx.buildRebuyStops(d,high,null,date);
  assert.ok(saved['etf:synthetic']&&saved.futures);
  const stale=plain(high),wrong=plain(high),invalid=plain(high);
  stale.stocks['111111'].stale=stale.fx.USDKRW.stale=true;
  wrong.stocks['111111'].kind='해외';wrong.fx.USDKRW.kind='국내';
  invalid.stocks['111111'].close=invalid.fx.USDKRW.close='14100';
  assert.deepEqual(plain(ctx.buildRebuyStops(d,doc(9900,1370),null,date)),{});
  for(const src of [null,doc(),doc(0,0),stale,wrong,invalid]){
    assert.deepEqual(plain(ctx.buildRebuyStops(d,src,null,nextDate)),{});
    assert.deepEqual(plain(ctx.buildRebuyStops(d,src,saved,nextDate)),plain(saved));
  }
  r.auto={at:'2026-11-12T02:00:00Z'};f.rebuy.auto={at:r.auto.at};
  assert.deepEqual(plain(ctx.buildRebuyStops(d,high,null,nextDate)),{});
  r.cuts.push({shares:4,price:9000});f.rebuy.cuts.push({contracts:1,price:1300,month:'202612'});
  assert.deepEqual(plain(ctx.buildRebuyStops(d,doc(0,0),saved,nextDate)),{},'새 슬롯은 시세 누락과 무관하게 기존 기억 해제; 새 기억은 만들지 않는다');
});

const round2Doc=(stock=9400,future=1330,memory)=>({
  updatedAt:date+'T02:00:00Z',
  stocks:{'111111':{kind:'국내',asOf:date,close:stock,ma:{'25선':9300,'60선':9600}}},
  fx:{USDKRW:{kind:'현물환율',asOf:date,close:future,ma:{'25선':1300,'60선':1350}}},
  futures:{'202612':{kind:'달러선물',asOf:date,close:future,ma:{'25선':1300,'60선':1350}}},
  ...(memory?{rebuyStops:memory}:{})
});
test('2차 A ETF: 중지 당시 10주인 마지막 손절 잔량을 채우면 UI·일반/quiet 및 기억 해제가 같은 판정을 쓴다',()=>{
  const ctx=load(),r=etf({currentPrice:10100,cuts:[{shares:20,price:10000},{shares:10,price:9450,partial:true,plannedShares:20}],
    stages:[{name:'25선',price:9300},{name:'60선',price:9600}]}),d=data(r);
  const memory=ctx.buildRebuyStops(d,round2Doc(10100,1410),null,date);
  const old=memory['etf:synthetic'],low=ctx.slimPrices(round2Doc(9400,1330,memory));
  assert.deepEqual(plain(old.cutMark),{count:2,last:2,sold:30,lastQty:10});
  const oldSnapshot=plain(d);
  r.currentPrice=9400;oldSnapshot.rebuy.items[0].currentPrice=9400;
  const before=state(ctx,r,d,low);
  assert.ok(before.rebuyPaused);
  assert.match(ctx.rebuyPauseText(before),/재손절 뒤 재개/);
  assert.equal(buys(rules(ctx,d,low,false)).length,0);
  assert.deepEqual(d,oldSnapshot,'표시와 규칙 계산은 Records를 바꾸지 않는다');
  r.cuts[1]=ctx.rebuyCutRecord(r,1,'20',true);
  const after=state(ctx,r,d,low);
  assert.equal(after.sellAvg,9725);
  assert.equal(after.rebuyPaused,undefined);
  assert.ok(after.tranches.some(x=>ctx.etfRebuyReached(x,9400,after.stages[x.i])));
  for(const quiet of [false,true])assert.equal(buys(rules(ctx,d,low,quiet)).length,4);
  assert.deepEqual(plain(ctx.buildRebuyStops(d,low,memory,nextDate)),{});
  const newer=ctx.buildRebuyStops(d,round2Doc(10100,1410),memory,nextDate);
  assert.equal(newer['etf:synthetic'].cutMark.lastQty,20);
  assert.equal(newer['etf:synthetic'].since,nextDate);
  for(const quiet of [false,true])assert.equal(buys(rules(ctx,d,round2Doc(10100,1410,newer),quiet)).length,0);
});
test('2차 A 선물: 마지막 손절 잔량을 실제 입력으로 채우면 이동평균·직접 상승/하락과 cutRestart에서 재개·재중지',()=>{
  const ctx=load();
  for(const mode of [null,'up','down']){
    const original=fRecord({currentPrice:1410,cuts:[{contracts:8,price:1400,targetPrice:1410},{contracts:3,price:1330,targetPrice:1330,partial:true,plannedQty:8}],
      stages:[{name:'25선',price:1300},{name:'60선',price:1350}],...(mode==='up'?{cutRestart:{at:1,rebought:0}}:{})});
    const f=mode?ctx.futureRebuyWithDirect(original,{startPrice:mode==='down'?1350:1300,endPrice:mode==='down'?1290:1350,rounds:2,contracts:6,condition:mode}):original;
    const r=f.rebuy,d={futures:f},memory=ctx.buildRebuyStops(d,round2Doc(10100,1410),null,date);
    const p=ctx.slimPrices(round2Doc(9400,1330,memory));
    assert.deepEqual(plain(memory.futures.cutMark),{count:2,last:2,sold:11,lastQty:3});
    r.currentPrice=1330;
    const before=ctx.futureRebuySummary(f,ctx.rebuyStopHistory(d,p).future);
    assert.ok(before.rebuyPaused);
    assert.match(ctx.rebuyPauseText(before),/재손절 뒤 재개/);
    assert.notEqual(ctx.setFutureCutQty(f,1,'8'),false);
    const after=ctx.futureRebuySummary(f,ctx.rebuyStopHistory(d,p).future);
    assert.equal(after.sellAvg,1365);
    assert.equal(after.rebuyPaused,undefined);
    assert.equal(after.restart?.at,mode==='up'?1:undefined);
    assert.ok(after.tranches.some(x=>ctx.futureRebuyReached(x,1330)));
    for(const quiet of [false,true])assert.ok(buys(rules(ctx,d,p,quiet)).length>0);
    assert.deepEqual(plain(ctx.buildRebuyStops(d,p,memory,nextDate)),{});
    const again=ctx.buildRebuyStops(d,round2Doc(10100,1410),memory,nextDate);
    assert.equal(again.futures.cutMark.lastQty,8);
    assert.equal(again.futures.since,nextDate);
    for(const quiet of [false,true])assert.equal(buys(rules(ctx,d,round2Doc(10100,1410,again),quiet)).length,0);
  }
});
test('2차 B: 같은 마지막 슬롯에서 기억 수량 이하는 유지, 옛 기억은 다음 새 슬롯만 해제',()=>{
  const ctx=load(),r=etf({currentPrice:10100,cuts:[{shares:20,price:10000},{shares:20,price:9450}]}),d=data(r);
  const mark=ctx.buildRebuyStops(d,round2Doc(10100,1410),null,date)['etf:synthetic'];
  const legacy={...mark,cutMark:{count:2,last:2,sold:40}};
  r.currentPrice=9400;
  r.cuts[1]=ctx.rebuyCutRecord(r,1,'4');
  assert.equal(r.cuts[1].plannedShares,20);
  assert.equal(ctx.nextRebuyStop(mark,ctx.rebuySummary(r,null,{index:0}).stopState,nextDate),mark);
  r.cuts[1]=null;
  assert.equal(ctx.nextRebuyStop(mark,ctx.rebuySummary(r,null,{index:0}).stopState,nextDate),mark);
  r.cuts[1]={shares:20,price:9450};
  assert.equal(ctx.nextRebuyStop(mark,ctx.rebuySummary(r,null,{index:0}).stopState,nextDate),mark);
  r.cuts[1]=ctx.rebuyCutRecord(r,1,'21',true);
  assert.equal(ctx.nextRebuyStop(mark,ctx.rebuySummary(r,null,{index:0}).stopState,nextDate),null);
  assert.equal(ctx.nextRebuyStop(legacy,ctx.rebuySummary(r,null,{index:0}).stopState,nextDate),legacy);
  r.cuts[2]=ctx.rebuyCutRecord(r,2,'5',true);
  assert.equal(ctx.nextRebuyStop(legacy,ctx.rebuySummary(r,null,{index:0}).stopState,nextDate),null);
});
test('2차 lastQty는 양수 정수이고 sold 이하여야 하며 검증된 필드만 형식 7 캐시에 남긴다',()=>{
  const ctx=load(),mark={count:2,last:2,sold:30,lastQty:10,unknown:true};
  const e={cutMark:mark,since:date};
  const raw=lastQty=>round2Doc(9400,1330,{futures:{...e,cutMark:{...mark,lastQty}},'etf:case':{...e,ticker:'111111'}});
  for(const bad of ['10',0,-1,31,0.5,null])assert.equal(ctx.slimPrices(raw(bad)).rebuyStops,undefined);
  const p=ctx.slimPrices(raw(10));
  assert.equal(p.format,7);
  assert.deepEqual(plain(p.rebuyStops.futures.cutMark),{count:2,last:2,sold:30,lastQty:10});
  delete e.cutMark.lastQty;
  assert.equal(ctx.slimPrices(round2Doc(9400,1330,{futures:e})).rebuyStops.futures.cutMark.lastQty,undefined);
});

test('3차 선물 새 계획의 첫 8계약은 수집기가 빈 기록을 보지 못해도 이전 16계약 기억을 무효로 본다',()=>{
  const ctx=load(),original=fRecord({currentPrice:1410,cuts:[{contracts:8,price:1400,targetPrice:1410},{contracts:8,price:1400,targetPrice:1330}]});
  const before={futures:original},hi=round2Doc(10100,1410),lo=round2Doc(9400,1330);
  const old=ctx.buildRebuyStops(before,hi,null,date);
  assert.equal(old.futures.cutMark.sold,16);
  const fresh=ctx.futureNewStopBase(original),d={futures:fresh};
  Object.assign(fresh.rebuy,{lowPrice:1410,floorPrice:1250,contracts:30,sellPct:90,steps:3,currentPrice:1330,
    stages:[{name:'25선',price:1300},{name:'60선',price:1350}],notify:{buys:true,cuts:true}});
  const empty=ctx.buildRebuyStops(d,lo,old,nextDate);
  assert.deepEqual(plain(empty),{});
  assert.notEqual(ctx.setFutureCutQty(fresh,0,'8'),false);
  assert.equal(ctx.futureRebuySummary(fresh).sellAvg,1410);
  for(const quiet of [false,true]){
    assert.equal(buys(rules(ctx,d,{...lo,rebuyStops:old},quiet)).length,4);
    assert.deepEqual(rules(ctx,d,{...lo,rebuyStops:old},quiet),rules(ctx,d,{...lo,rebuyStops:empty},quiet));
  }
  assert.deepEqual(plain(ctx.buildRebuyStops(d,lo,old,nextDate)),{});
  const epoch=fresh.rebuy.stopEpoch;
  assert.match(epoch,/^[a-z0-9-]{8,64}$/);
  assert.equal(original.rebuy.stopEpoch,undefined);
  assert.equal(ctx.futureNewStopBase(fresh,false).rebuy.stopEpoch,undefined,'preview does not issue a token');
  assert.notEqual(ctx.futureNewStopBase(fresh).rebuy.stopEpoch,epoch);
  const above=round2Doc(10100,1430);
  const newest=ctx.buildRebuyStops(d,above,old,nextDate);
  assert.equal(newest.futures.stopEpoch,epoch);
  assert.equal(newest.futures.cutMark.sold,8);
  assert.equal(newest.futures.since,nextDate);
  assert.deepEqual(plain(ctx.buildRebuyStops(d,lo,newest,nextDate)),plain(newest));
  for(const quiet of [false,true]){
    assert.equal(buys(rules(ctx,d,{...lo,rebuyStops:newest},quiet)).length,0);
    const tagged=buys(rules(ctx,d,lo,quiet)),untagged=buys(rules(ctx,{futures:{...fresh,rebuy:{...fresh.rebuy,stopEpoch:undefined}}},lo,quiet));
    assert.deepEqual(tagged.map(x=>x.id),untagged.map(x=>x.id));
    assert.ok(tagged.every((x,i)=>x.revision!==untagged[i].revision&&JSON.parse(x.revision).at(-1)===epoch));
  }
});

test('3차 동기화: 초기화한 세대와 다른 탭의 옛 수정은 레코드 단위로 충돌 처리한다',()=>{
  const ctx=load(),legacy=etf(),oldFuture=fRecord();
  const b={plans:[],futures:oldFuture,rebuy:{items:[legacy]}},l=plain(b),r=plain(b);
  const left=l.rebuy.items[0],right=r.rebuy.items[0];
  Object.assign(left,{stopEpoch:'fresh-etf-01',cuts:[{shares:20,price:10450}]});
  l.futures.rebuy=ctx.futureNewStopBase(oldFuture).rebuy;
  right.cuts[0].price=9950;right.note='다른 기기 메모';
  r.futures.rebuy.cuts[0].price=1395;r.futures.rebuy.lowPrice=1415;
  for(const prefer of [true,false]){
    const merged=plain(ctx.mergeThreeWay(l,r,b,prefer));
    assert.deepEqual(merged.conflicts,[['futures','rebuy'],['rebuy','items','synthetic']]);
    assert.deepEqual(merged.value,plain(prefer?l:r),'세대와 cuts·stages는 섞지 않는다');
  }
  const a=plain(b),c=plain(b);
  a.rebuy.items[0].note='같은 세대 메모';c.rebuy.items[0].currentPrice=9700;
  const good=ctx.mergeThreeWay(a,c,b);
  assert.deepEqual(plain(good.conflicts),[]);
  assert.equal(good.value.rebuy.items[0].note,'같은 세대 메모');
  assert.equal(good.value.rebuy.items[0].currentPrice,9700);
});

test('3차 태그가 없는 옛 백업·중지 맵은 호환하고 태그가 있는 백업과 시세는 검증·보존한다',()=>{
  const ctx=load(),p={plans:[],futures:fRecord(),rebuy:{items:[etf()]}},validate=vm.runInContext('externalData.planner',ctx);
  const hi=round2Doc(10100,1410),lo=round2Doc(9400,1330);
  const memory=ctx.buildRebuyStops(p,hi,null,date),original=JSON.stringify(p);
  assert.equal(validate(p),p);
  assert.equal(JSON.stringify(p),original,'옛 백업을 읽어도 필드를 만들지 않는다');
  assert.equal(buys(rules(ctx,p,{...lo,rebuyStops:memory},true)).length,0);
  p.rebuy.items[0].stopEpoch='fresh-etf-01';p.futures.rebuy.stopEpoch='fresh-future-02';
  const backup=JSON.stringify(p),restored=validate(JSON.parse(backup)),next=JSON.parse(ctx.pricedSnapshot(backup,ctx.slimPrices(lo)));
  assert.equal(next.rebuy.items[0].stopEpoch,restored.rebuy.items[0].stopEpoch);
  assert.equal(next.futures.rebuy.stopEpoch,restored.futures.rebuy.stopEpoch);
  const newMap=ctx.buildRebuyStops(restored,hi,memory,nextDate),cache=ctx.slimPrices({...lo,rebuyStops:newMap});
  assert.deepEqual(plain(cache.rebuyStops),plain(newMap));
  for(const stopEpoch of [null,5,'short','a b c d e','x'.repeat(65)]){
    const wrong=plain(p);wrong.rebuy.items[0].stopEpoch=stopEpoch;
    assert.throws(()=>validate(wrong),/stopEpoch/);
    const raw={...lo,rebuyStops:{...newMap,futures:{...newMap.futures,stopEpoch}}};
    assert.equal(ctx.slimPrices(raw).rebuyStops,undefined);
  }
  // 오래된 백업으로 돌아가도 새 세대의 시세 기억이 옛 계획에 붙지 않는다.
  assert.ok(buys(rules(ctx,JSON.parse(original),cache,true)).length>0);
});

test('4차: 액면분할은 중지를 풀지 않고, 병합 뒤 같은 슬롯 추가 손절은 새 단위로 비교한다',()=>{
  const ctx=load(),r=etf({cuts:[{shares:20,price:10000,partial:true,plannedShares:30}]});
  const initial=data(r),old=ctx.buildRebuyStops(initial,doc(10100),null,date);
  const adjust=(original,from,to,id,excluded=false)=>{
    const opt={ticker:'111111',from,to,exDate:date};
    const shown=ctx.splitPreview(original,{},opt);
    const a=ctx.applySplit(original,{},shown,excluded?{trades:{'cut:synthetic:0':false}}:{});
    return ctx.appendSplitLog(a.plannerData,{...opt,id,appliedAt:date+'T03:00:00Z',planner:a.plannerChanged,assets:false,plannerTrades:a.plannerTrades});
  };
  const doubled=adjust(initial,1,2,'forward');
  assert.equal(doubled.rebuy.items[0].cuts[0].shares,40);
  for(const quiet of [false,true]){
    assert.equal(buys(rules(ctx,doubled,doc(4700,null,old),quiet)).length,0);
  }
  assert.deepEqual(plain(ctx.buildRebuyStops(doubled,doc(4700),old,nextDate)),plain(old));
  const halved=adjust(initial,2,1,'reverse'),q=halved.rebuy.items[0],low=doc(18800,null,old);
  assert.equal(q.cuts[0].shares,10);
  assert.equal(buys(rules(ctx,halved,low,false)).length,0);
  const staleMemory=plain(old);delete staleMemory['etf:synthetic'].cutUnits;
  assert.equal(buys(rules(ctx,halved,doc(18800,null,staleMemory),true)).length,0,'당일 순서가 불명확한 순수 병합은 유지한다');
  q.cuts[0]=ctx.rebuyCutRecord(q,0,'15',true);
  assert.equal(q.cuts[0].shares,15);
  assert.deepEqual(plain(ctx.buildRebuyStops(halved,low,old,nextDate)),{});
  for(const quiet of [false,true])assert.ok(buys(rules(ctx,halved,low,quiet)).length>0);

  const skipped=adjust(initial,1,2,'skipped',true);
  assert.equal(skipped.rebuy.items[0].cuts[0].shares,20);
  const mark=ctx.buildRebuyStops(skipped,doc(10100),null,date)['etf:synthetic'];
  assert.deepEqual(plain(mark.cutUnits),[],'사용자가 제외한 슬롯은 환산하지 않는다');
});

test('4차: 소수 손절 주식에서 추가 체결 없는 후속 분할을 재손절로 오인하지 않는다',()=>{
  const ctx=load(),original=data(etf({cuts:[{shares:10.5,price:10000}]}));
  const memory=ctx.buildRebuyStops(original,doc(10100),null,date);
  assert.equal(memory['etf:synthetic'].cutShares,10.5);
  const opt={ticker:'111111',from:1,to:2,exDate:date};
  const a=ctx.applySplit(original,{},ctx.splitPreview(original,{},opt));
  const next=ctx.appendSplitLog(a.plannerData,{...opt,id:'fraction',appliedAt:date+'T03:00:00Z',planner:true,assets:false,plannerTrades:a.plannerTrades});
  assert.equal(next.rebuy.items[0].cuts[0].shares,21);
  assert.equal(buys(rules(ctx,next,doc(4700,null,memory),true)).length,0);
  assert.deepEqual(plain(ctx.buildRebuyStops(next,doc(4700),memory,nextDate)),plain(memory));
  const wrong=plain(memory);wrong['etf:synthetic'].cutShares=12.5;
  assert.equal(ctx.slimPrices(doc(4700,null,wrong)).rebuyStops,undefined);
});

test('4차: 파일 갱신일만 최신인 옛 종가는 새 기억 근거가 아니고, 유효 기억은 보존한다',()=>{
  const ctx=load(),all={...data(etf()),futures:fRecord()},high=doc(10100,1410);
  const good=ctx.buildRebuyStops(all,high,null,date);
  assert.equal(Object.keys(good).length,2);
  const stale=plain(high);
  stale.stocks['111111'].asOf=stale.fx.USDKRW.asOf='2026-10-10';
  assert.deepEqual(plain(ctx.buildRebuyStops(all,stale,null,date)),{});
  assert.deepEqual(plain(ctx.buildRebuyStops(all,stale,good,date)),plain(good));
  const weekend=plain(high);weekend.updatedAt='2026-11-09T02:00:00Z';
  weekend.stocks['111111'].asOf=weekend.fx.USDKRW.asOf='2026-11-06';
  assert.equal(Object.keys(ctx.buildRebuyStops(all,weekend,null,'2026-11-09')).length,2);
  const future=plain(high);future.stocks['111111'].asOf=future.fx.USDKRW.asOf=nextDate;
  assert.deepEqual(plain(ctx.buildRebuyStops(all,future,null,date)),{});
});

test('4차: 1주 미만으로 남았던 마지막 손절 슬롯의 분할은 신규 슬롯으로 보지 않는다',()=>{
  const ctx=load(),original=data(etf({cuts:[{shares:20,price:10000},{shares:0.5,price:10000}]}));
  const memory=ctx.buildRebuyStops(original,doc(10100),null,date);
  assert.equal(memory['etf:synthetic'].cutMark.last,2);
  assert.equal(memory['etf:synthetic'].cutShares,0.5);
  const opt={ticker:'111111',from:1,to:2,exDate:date};
  const a=ctx.applySplit(original,{},ctx.splitPreview(original,{},opt));
  const next=ctx.appendSplitLog(a.plannerData,{...opt,id:'under-one',appliedAt:date+'T03:00:00Z',planner:true,assets:false,plannerTrades:a.plannerTrades});
  assert.equal(next.rebuy.items[0].cuts[1].shares,1);
  assert.deepEqual(plain(ctx.buildRebuyStops(next,doc(4700),memory,nextDate)),plain(memory));
  assert.equal(buys(rules(ctx,next,doc(4700,null,memory),true)).length,0);
});

test('5차: 3차 실제 생성 기억을 읽어도 소수 주식은 신규 체결이 아니다',()=>{
  const ctx=load(),low=9400,markKey='etf:synthetic';
  // f0fd214의 buildRebuyStops에서 10,100원/평균 10,000원으로 생성한 형식 6 JSON을 고정한다.
  for(const [initial,lastQty] of [[[10.5],10],[[20,0.5],20]]){
    const r=etf({currentPrice:low,cuts:initial.map(shares=>({shares,price:10000})),stages:[{name:'25선',price:9300},{name:'60선',price:9600}]});
    const d=data(r),memory={[markKey]:{cutMark:{count:1,last:1,sold:lastQty,lastQty},since:date,ticker:'111111'}};
    const cached=ctx.slimPrices(round2Doc(low,1330,memory));
    assert.deepEqual(plain(cached.rebuyStops),memory);
    assert.ok(state(ctx,r,d,cached).rebuyPaused);
    for(const quiet of [false,true])assert.equal(buys(rules(ctx,d,cached,quiet)).length,0);
    assert.deepEqual(plain(ctx.buildRebuyStops(d,cached,memory,nextDate)),memory);
    const recordBefore=plain(d);
    assert.equal(state(ctx,r,d,cached).rebuyPaused,true);
    assert.deepEqual(d,recordBefore);
    r.cuts[0]=ctx.rebuyCutRecord(r,0,String(lastQty+1),true);
    assert.ok(buys(rules(ctx,d,cached,true)).length>0,'같은 슬롯 실제 정수 체결은 재개한다');
    r.cuts[0]={shares:initial[0],price:10000};
    r.cuts[1]=ctx.rebuyCutRecord(r,1,'5',true);
    assert.ok(buys(rules(ctx,d,cached,false)).length>0,'새 정수 슬롯은 재개한다');
    assert.deepEqual(plain(ctx.buildRebuyStops(d,cached,memory,nextDate)),{});
    const high=round2Doc(10100,1410);
    const renewed=ctx.buildRebuyStops(d,high,memory,nextDate);
    assert.ok(Array.isArray(renewed[markKey].cutUnits),'신선한 시세의 재중지는 새 형식을 기록한다');
    r.cuts=plain(recordBefore.rebuy.items[0].cuts);r.stopEpoch='round-five-reset';
    assert.ok(buys(rules(ctx,d,cached,true)).length>0,'명시적 새 계획에는 이전 기억을 적용하지 않는다');
  }
});

test('5차: 옛 기억이 놓친 0.5주 슬롯의 순수 분할과 실제 새 손절을 구분한다',()=>{
  const ctx=load(),r=etf({currentPrice:9400,cuts:[{shares:20,price:10000},{shares:0.5,price:10000}],
    stages:[{name:'25선',price:9300},{name:'60선',price:9600}]}),original=data(r);
  const memory={'etf:synthetic':{cutMark:{count:1,last:1,sold:20,lastQty:20},since:date,ticker:'111111'}};
  const opt={ticker:'111111',from:1,to:2,exDate:nextDate},a=ctx.applySplit(original,{},ctx.splitPreview(original,{},opt));
  const split=ctx.appendSplitLog(a.plannerData,{...opt,id:'legacy-forward',appliedAt:nextDate+'T03:00:00Z',planner:true,assets:false,plannerTrades:a.plannerTrades});
  const quote=round2Doc(4700,1330,memory);quote.stocks['111111'].ma={'25선':4650,'60선':4800};
  assert.equal(split.rebuy.items[0].cuts[1].shares,1);
  for(const quiet of [false,true])assert.equal(buys(rules(ctx,split,quote,quiet)).length,0);
  assert.deepEqual(plain(ctx.buildRebuyStops(split,quote,memory,nextDate)),memory);
  const card=split.rebuy.items[0];card.currentPrice=4700;
  card.cuts[1]=ctx.rebuyCutRecord(card,1,'5',true);
  assert.ok(buys(rules(ctx,split,quote,true)).length>0);
});

test('5차: 단일 ETF가 목록으로 이전되어도 옛 무명 카드에 적용한 분할만으로 중지가 풀리지 않는다',()=>{
  const ctx=load(),r=etf({stages:[{name:'25선',price:9300},{name:'60선',price:9600}]});
  delete r.id;
  const original={rebuy:r},memory=ctx.buildRebuyStops(original,round2Doc(10100,1410),null,date);
  assert.equal(memory['etf:legacy-0'].cutMark.lastQty,20);
  const opt={ticker:'111111',from:1,to:2,exDate:nextDate},applied=ctx.applySplit(original,{},ctx.splitPreview(original,{},opt));
  assert.deepEqual(plain(applied.plannerTrades),['cut:#0:0']);
  ctx.state=ctx.appendSplitLog(applied.plannerData,{...opt,id:'legacy-shape-split',appliedAt:nextDate+'T03:00:00Z',planner:true,assets:false,plannerTrades:applied.plannerTrades});
  ctx.editRebuyList();
  assert.equal(ctx.state.rebuy.items[0].id,'legacy-0');
  assert.equal(ctx.state.rebuy.items[0].cuts[0].shares,40);
  const low=round2Doc(4700,1330,memory);low.stocks['111111'].ma={'25선':4650,'60선':4800};
  for(const quiet of [false,true])assert.equal(buys(rules(ctx,ctx.state,low,quiet)).length,0);
  assert.deepEqual(plain(ctx.buildRebuyStops(ctx.state,low,memory,nextDate)),plain(memory));
});

const r6card=(extra={})=>etf({stages:[{name:'25선',price:9300},{name:'60선',price:9600}],
  cuts:[{shares:20,price:10000,partial:true,plannedShares:30}],...extra});
const r6memory=()=>({'etf:synthetic':{cutMark:{count:1,last:1,sold:20,lastQty:20},since:date,ticker:'111111'}});
const r6split=(ctx,d,from,to,id,day=nextDate,include=true)=>{
  const opt={ticker:'111111',from,to,exDate:day};
  const a=ctx.applySplit(d,{},ctx.splitPreview(d,{},opt),include?{}:{trades:{'cut:synthetic:0':false}});
  return ctx.appendSplitLog(a.plannerData,{...opt,id,appliedAt:day+'T03:00:00Z',planner:a.plannerChanged,assets:false,plannerTrades:a.plannerTrades});
};
const r6quote=(ratio,memory,close=9400/ratio)=>{
  const raw=round2Doc(close,1330,memory);
  raw.updatedAt=nextDate+'T08:00:00Z';
  raw.stocks['111111'].asOf=nextDate;
  raw.stocks['111111'].ma={'25선':9300/ratio,'60선':9600/ratio};
  return raw;
};
function r6check(ctx,d,raw,memory,paused){
  const cached=ctx.slimPrices(raw),r=d.rebuy.items[0];
  assert.deepEqual(plain(cached.rebuyStops),plain(memory));
  assert.equal(!!state(ctx,r,d,cached).rebuyPaused,paused);
  for(const input of [raw,cached])for(const quiet of [false,true]){
    assert.equal(buys(rules(ctx,d,input,quiet)).length,paused?0:4);
  }
  assert.deepEqual(plain(ctx.buildRebuyStops(d,raw,memory,nextDate)),paused?plain(memory):{});
}

test('6차: 옛 20주 기억은 분할만 유지하고 같은 회차 50주·15주 체결은 재개한다',()=>{
  const ctx=load(),memory=r6memory();
  for(const [from,to,pure,added] of [[1,2,40,50],[2,1,10,15]]){
    const d=r6split(ctx,data(r6card()),from,to,'later'),r=d.rebuy.items[0],raw=r6quote(to/from,memory);
    assert.equal(r.cuts[0].shares,pure);
    r6check(ctx,d,raw,memory,true);
    assert.match(ctx.rebuyPauseText(state(ctx,r,d,ctx.slimPrices(raw))),/재손절 뒤 재개/);
    r.cuts[0]=ctx.rebuyCutRecord(r,0,String(added),true);
    assert.equal(r.cuts[0].shares,added);
    r6check(ctx,d,raw,memory,false);
    const high=r6quote(to/from,memory,10100/(to/from)),renewed=ctx.buildRebuyStops(d,high,memory,nextDate);
    assert.equal(renewed['etf:synthetic'].cutMark.lastQty,added);
    assert.equal(renewed['etf:synthetic'].since,nextDate);
    r.stopEpoch='round-six-reset';
    r6check(ctx,d,raw,memory,false);
  }
});

test('6차: 기억 이후 새 별칭 이력만 불확실하게 보고 기억 속 이력은 ID 이전으로 바꾸지 않는다',()=>{
  const ctx=load();
  for(const id of [undefined,null,'']){
    const r=r6card({id});
    if(id===undefined)delete r.id;
    const doubled=r6split(ctx,{rebuy:r},1,2,'before-memory',date);
    const before=ctx.buildRebuyStops(doubled,r6quote(2,undefined,5050),null,date);
    assert.deepEqual(plain(doubled.splitLog[0].plannerTrades),[id===''?'cut::0':'cut:#0:0']);
    assert.deepEqual(plain(before['etf:legacy-0'].cutUnits),[['before-memory',1,2,false]]);
    ctx.state=doubled;ctx.editRebuyList();
    const d=ctx.state,card=d.rebuy.items[0],raw=r6quote(2,before);
    assert.equal(card.id,'legacy-0');
    assert.equal(card.cuts[0].shares,40);
    const oldMemory={'etf:legacy-0':r6memory()['etf:synthetic']};
    r6check(ctx,d,r6quote(2,oldMemory),oldMemory,true);
    r6check(ctx,d,raw,before,true);
    card.cuts[0]=ctx.rebuyCutRecord(card,0,'50',true);
    r6check(ctx,d,raw,before,false);
    // 기억에 없는 별칭은 이 카드의 적용을 확정하지 않되, 가능한 상한(40주)을 넘은 50주는 재개한다.
    const prior=ctx.buildRebuyStops({rebuy:r},round2Doc(10100,1410),null,date);
    assert.deepEqual(plain(prior['etf:legacy-0'].cutUnits),[]);
    r6check(ctx,d,r6quote(2,prior),prior,false);
    // 명시적 새 키의 후속 분할만 환산하고, 앞의 기억된 별칭 분할은 중복 적용하지 않는다.
    const again=r6split(ctx,d,2,1,'after-migration');
    assert.equal(again.rebuy.items[0].cuts[0].shares,25);
    r6check(ctx,again,r6quote(1,before),before,false);
  }
});

test('6차: 옛 기억의 날짜, 당일 접미사, 제외·불명 이력과 순차 소수 반올림으로 수량 범위를 확인한다',()=>{
  const ctx=load(),memory=r6memory();
  const held=(d,qty,expected)=>{
    const r=d.rebuy.items[0],raw=r6quote(1,memory,r.cuts[0].price*0.94);
    r.cuts[0].shares=qty;
    assert.equal(!!state(ctx,r,d,ctx.slimPrices(raw)).rebuyPaused,expected,JSON.stringify(d.splitLog));
  };
  // 한국 시각 기억일이 시작되기 1초 전: 그때 적용한 이력을 기억 수량에 또 곱하지 않는다.
  const pre=r6split(ctx,data(r6card({cuts:[{shares:10,price:20000}]})),1,2,'before','2026-11-09');
  pre.splitLog[0].appliedAt='2026-11-09T14:59:59Z';
  held(pre,20,true);held(pre,21,false);
  const sameDay=r6split(ctx,data(r6card()),2,1,'same-day',date);
  sameDay.splitLog[0].appliedAt='2026-11-09T15:00:00Z';
  held(sameDay,15,true);held(sameDay,21,false);
  // 당일 분할→병합: 순서상 첫 분할만으로 환산되는 경우는 없다.
  const back=r6split(ctx,r6split(ctx,data(r6card()),1,2,'same-day-up',date),2,1,'same-day-down',date);
  held(back,20,true);held(back,25,false);
  const excluded=r6split(ctx,data(r6card()),1,2,'excluded',nextDate,false);
  assert.deepEqual(plain(excluded.splitLog[0].plannerTrades),[]);
  held(excluded,20,true);held(excluded,21,false);
  const unknown=r6split(ctx,data(r6card()),2,1,'unknown');
  delete unknown.splitLog[0].plannerTrades;
  held(unknown,15,true);held(unknown,21,false);
  const adjacent=r6split(ctx,r6split(ctx,data(r6card({cuts:[{shares:20.9999999,price:10000}]})),11,1,'round-a'),1,9,'round-b');
  const r=adjacent.rebuy.items[0],rounded=r.cuts[0].shares;
  assert.equal(rounded,17.181819);
  held(adjacent,17.181819,true);held(adjacent,17.181820,false);
  r.cuts[0]=ctx.rebuyCutRecord(r,0,'18',true);
  assert.equal(r.cuts[0].shares,18);
  held(adjacent,18,false);
});

test('6차: 마지막 손절 삭제 뒤 재개 안내는 남은 회차 자체의 분할 이력을 쓴다',()=>{
  const ctx=load(),original=data(r6card({cuts:[{shares:20,price:10000},{shares:4,price:9450,partial:true,plannedShares:20}]}));
  const doubled=r6split(ctx,original,1,2,'known',nextDate,false),r=doubled.rebuy.items[0];
  const memory=ctx.buildRebuyStops(doubled,r6quote(2,undefined,11000),null,nextDate);
  assert.deepEqual(plain(memory['etf:synthetic'].cutUnits),[['known',1,2,false]]);
  r.cuts[1]=ctx.rebuyCutRecord(r,1,'0',true);
  // 두 번째 슬롯만 변환에서 제외된 별도 병합은 첫 슬롯 이력에만 속한다.
  const opt={ticker:'111111',from:2,to:1,exDate:'2026-11-12'};
  const a=ctx.applySplit(doubled,{},ctx.splitPreview(doubled,{},opt));
  const mixed=ctx.appendSplitLog(a.plannerData,{...opt,id:'first-only',appliedAt:'2026-11-12T03:00:00Z',planner:true,assets:false,plannerTrades:a.plannerTrades});
  const card=mixed.rebuy.items[0]; card.currentPrice=4700;
  const q=r6quote(2,memory);
  const s=state(ctx,card,mixed,ctx.slimPrices(q));
  assert.ok(s.rebuyPaused);
  assert.match(ctx.rebuyPauseText(s),/재손절 뒤 재개/);
  card.cuts[1]=ctx.rebuyCutRecord(card,1,String(s.cuts[1].qty),true);
  assert.equal(!!state(ctx,card,mixed,ctx.slimPrices(q)).rebuyPaused,false);
});

test('6차: 추가 손절 한도가 없거나 남은 계획보다 적으면 실제 가능한 수량으로만 재개를 안내한다',()=>{
  const ctx=load(),r=r6card({cuts:[{shares:90,price:10000},{shares:10,price:10000,partial:true,plannedShares:20}]}),d=data(r);
  r.currentPrice=9400;
  const memory=ctx.buildRebuyStops(d,round2Doc(10100,1410),null,date),p=round2Doc(9400,1330,memory);
  const note=()=>ctx.rebuyPauseText(state(ctx,r,d,p));
  assert.equal(ctx.rebuyCutRecord(r,1,'20',true),false);
  assert.match(note(),/추가로 손절할 수량이 없어 재개할 수 없음/);
  r.cuts[0].shares=85;
  assert.equal(ctx.rebuyCutRecord(r,1,'20',true),false);
  assert.match(note(),/손절 가능한 수량을 채우면 재개/);
  r.cuts[1]=ctx.rebuyCutRecord(r,1,'15');
  assert.equal(r.cuts[1].shares,15);
  assert.equal(!!state(ctx,r,d,p).rebuyPaused,false);
  const futures=fRecord({cuts:[{contracts:23,price:1400},{contracts:4,price:1400,partial:true,plannedQty:8}]});
  const fxDoc=round2Doc(9400,1410),fxMemory=ctx.buildRebuyStops({futures},fxDoc,null,date).futures;
  assert.equal(ctx.setFutureCutQty(futures,1,'8'),false);
  assert.match(ctx.rebuyPauseText(ctx.futureRebuySummary(futures,fxMemory)),/재개할 수 없음/);
  futures.rebuy.cuts[0].contracts=20;
  assert.match(ctx.rebuyPauseText(ctx.futureRebuySummary(futures,fxMemory)),/재손절 뒤 재개/,'선물 계획은 이미 실제 남은 목표 3계약으로 제한한다');
  assert.notEqual(ctx.setFutureCutQty(futures,1,'7'),false);
  assert.equal(!!ctx.futureRebuySummary(futures,fxMemory).rebuyPaused,false);
});

test('후속 1: 삭제 슬롯을 분할한 동일량으로 복원하면 중지, 다음 한 주에서 재개한다',()=>{
  const ctx=load(),original=data(r6card({sellPct:10,cuts:[{shares:20,price:10000},{shares:10,price:10000}]}));
  const memory=ctx.buildRebuyStops(original,round2Doc(10100,1410),null,date),raw=r6quote(2,memory);
  const unchanged=r6split(ctx,original,1,2,'with-slot');
  r6check(ctx,unchanged,raw,memory,true);
  original.rebuy.items[0].cuts.pop();
  const adjusted=r6split(ctx,original,1,2,'without-slot'),card=adjusted.rebuy.items[0];
  assert.deepEqual(plain(adjusted.splitLog[0].plannerTrades),['cut:synthetic:0']);
  card.currentPrice=4700;
  const view=state(ctx,card,adjusted,ctx.slimPrices(raw));
  assert.ok(view.rebuyPaused);
  assert.equal(view.cuts[1].qty,20);
  assert.match(ctx.rebuyPauseText(view),/2회 체결로는 재개하지 않음/);
  for(const [qty,paused] of [[20,true],[21,false]]){
    card.cuts[1]=ctx.rebuyCutRecord(card,1,String(qty),true);
    assert.equal(card.cuts[1].shares,qty);
    r6check(ctx,adjusted,raw,memory,paused);
  }
});

test('후속 2: 새 기억의 별칭·옛 무범위 분할은 가능한 수량 상한에서만 비교한다',()=>{
  const ctx=load();
  for(const mode of ['alias','no-scope']){
    const r=r6card();
    if(mode==='alias')delete r.id;
    const original=mode==='alias'?{rebuy:r}:data(r);
    const memory=ctx.buildRebuyStops(original,round2Doc(10100,1410),null,date);
    const raw=r6quote(2,memory),d=r6split(ctx,original,1,2,'new-step');
    if(mode==='alias'){ctx.state=d;ctx.editRebuyList();}
    else delete d.splitLog[0].plannerTrades;
    const card=d.rebuy.items[0];card.currentPrice=4700;
    assert.equal(card.cuts[0].shares,40);
    r6check(ctx,d,raw,memory,true);
    const view=state(ctx,card,d,ctx.slimPrices(raw));
    assert.match(ctx.rebuyPauseText(view),/재손절 뒤 재개/);
    for(const qty of [45,60]){
      card.cuts[0]=ctx.rebuyCutRecord(card,0,String(qty),true);
      assert.equal(card.cuts[0].shares,qty);
      r6check(ctx,d,raw,memory,false);
    }
    card.cuts[0]=ctx.rebuyCutRecord(card,0,'40',true);
    card.cuts[1]=ctx.rebuyCutRecord(card,1,'5',true);
    r6check(ctx,d,raw,memory,false);
  }
});

for(const [label,broken] of [
  ['현재 단위 목록 검증 실패','duplicate'],
  ['기억일 이전 이력이 이후에 등장','pre-after'],
  ['기억일 당일 이력이 이후에 등장','day-after']
]) test('후속 3: 옛 기억 '+label+'이면 비교하지 않고 유지한다',()=>{
  const ctx=load(),memory=r6memory(),raw=r6quote(1,memory);
  const original=data(r6card()),later=r6split(ctx,original,1,2,'later');
  const d=r6split(ctx,later,2,1,'second');
  const step=d.splitLog[1];
  if(broken==='duplicate')step.id=d.splitLog[0].id;
  else step.appliedAt=broken==='pre-after'?'2026-11-09T03:00:00Z':date+'T03:00:00Z';
  const r=d.rebuy.items[0];r.currentPrice=9400;
  r.cuts[0]=ctx.rebuyCutRecord(r,0,'50',true);
  assert.equal(r.cuts[0].shares,50);
  r6check(ctx,d,raw,memory,true);
  if(broken==='duplicate')step.id='restored';
  else step.appliedAt=nextDate+'T04:00:00Z';
  r6check(ctx,d,raw,memory,false);
});

test('후속 경계: 제외·확정·타 종목·기억 이전을 구별하고 불확실한 병합은 상한을 줄이지 않는다',()=>{
  const ctx=load(),original=data(r6card()),hi=round2Doc(10100,1410);
  const memory=ctx.buildRebuyStops(original,hi,null,date);
  function at(d,ratio,m,qty,paused){
    const raw=r6quote(ratio,m),r=d.rebuy.items[0];
    r.currentPrice=9400/ratio;
    r.cuts[0]=ctx.rebuyCutRecord(r,0,String(qty),true);
    assert.equal(r.cuts[0].shares,qty);
    r6check(ctx,d,raw,m,paused);
  }
  const excluded=r6split(ctx,original,1,2,'explicit-exclusion',nextDate,false);
  assert.deepEqual(plain(excluded.splitLog[0].plannerTrades),[]);
  // 새 기억은 제외와 삭제를 구별할 수 없으므로 선택적으로 환산한다. 옛 형식은 기존 21주 동작을 유지한다.
  at(plain(excluded),1,memory,21,true);
  at(plain(excluded),1,memory,41,false);
  at(plain(excluded),1,r6memory(),21,false);
  const pre=plain(excluded);pre.splitLog[0].appliedAt='2026-11-09T14:59:59Z';
  at(pre,1,memory,21,false);
  const foreign=plain(excluded);foreign.splitLog[0].ticker='222222';
  at(foreign,1,memory,21,false);
  const deferred=plain(excluded);deferred.splitLog[0].planner=false;deferred.splitLog[0].assets=true;
  at(deferred,1,memory,21,false);
  const confirmed=r6split(ctx,original,2,1,'confirmed');
  at(plain(confirmed),0.5,memory,10,true);
  at(plain(confirmed),0.5,memory,15,false);
  const uncertain=plain(confirmed);delete uncertain.splitLog[0].plannerTrades;
  at(plain(uncertain),0.5,memory,15,true);
  at(plain(uncertain),0.5,memory,21,false);
  const mixed=r6split(ctx,r6split(ctx,original,1,2,'ambiguous'),2,1,'known-follow-up');
  delete mixed.splitLog[0].plannerTrades;
  at(plain(mixed),1,memory,20,true);
  at(plain(mixed),1,memory,21,false);
});

test('후속 경계: 새 기억도 기록 순서가 날짜 경계를 거슬렀으면 누락 슬롯을 넘겨짚지 않는다',()=>{
  const ctx=load(),original=data(r6card({cuts:[{shares:20,price:10000},{shares:10,price:10000}]}));
  const memory=ctx.buildRebuyStops(original,round2Doc(10100,1410),null,date),raw=r6quote(1,memory);
  const halved=r6split(ctx,original,2,1,'known-after');
  halved.rebuy.items[0].cuts.pop();
  const d=r6split(ctx,halved,1,2,'missing-before','2026-11-09');
  assert.deepEqual(plain(d.splitLog[1].plannerTrades),['cut:synthetic:0']);
  const r=d.rebuy.items[0];r.currentPrice=9400;
  r.cuts[1]=ctx.rebuyCutRecord(r,1,'10',true);
  r6check(ctx,d,raw,memory,true);
  d.splitLog[1].appliedAt=nextDate+'T04:00:00Z';
  r6check(ctx,d,raw,memory,true);
  r.cuts[1]=ctx.rebuyCutRecord(r,1,'11',true);
  r6check(ctx,d,raw,memory,false);
});
