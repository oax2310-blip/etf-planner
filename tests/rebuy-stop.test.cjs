const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=['ma-ladder','prices','rebuy','trade-alerts','assets-calc'].map(f=>fs.readFileSync(path.join(__dirname,'../js',f+'.js'),'utf8')).join('\n;\n');
const load=()=>{const ctx=vm.createContext({});vm.runInContext(source,ctx);Object.assign(ctx,vm.runInContext('({etfRebuyReached,futureRebuyReached})',ctx));return ctx;};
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
  futures:fx==null?{}:{'202612':{kind:'달러선물',asOf:date,close:fx,ma:{'25선':1320,'60선':1370}}},
  ...(rebuyStops===undefined?{}:{rebuyStops})});
const rules=(ctx,d,p,quiet)=>plain(ctx.buildTradeAlertRules(d,p,quiet));
const buys=rs=>rs.filter(x=>/^trade:(?:rebuy:[^:]+|future-rebuy):buy:/.test(x.id));
const fields=s=>plain([s.plan,s.planKeys,s.rest,s.cycle??null,s.tranches.map(({paused,...x})=>x)]);
const state=(ctx,r,p,q,i=0)=>ctx.rebuySummary(r,ctx.rebuyStopHistory(p,q).etf(r,i));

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
  assert.deepEqual(plain(prior),{'etf:synthetic':{cutMark:{count:1,last:1,sold:20},since:date,ticker:'111111'}});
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
  r.cuts.push({shares:11,price:10100});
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
