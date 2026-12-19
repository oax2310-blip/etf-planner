const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const base=fs.readFileSync("js/ma-ladder.js","utf8")+"\n"+fs.readFileSync("js/assets-calc.js","utf8");
function setup(){
  const settings={v:1,enabled:true,generation:"11111111-1111-4111-8111-111111111111"};
  const it={id:"owner",ticker:"SPY",shares:2,averagePrice:100,buyPlan:{currency:"USD",stages:[{id:"r",done:true,price:100,amount:1}],avgDrop:settings}};
  const adjust={id:"other",ticker:"SPY",tradeTicker:"VOO",shares:1,averagePrice:200};
  const alloc={groups:[{id:"g",items:[it]}]};
  const stocks={SPY:{close:105,kind:"해외",asOf:"2027-04-05"},VOO:{close:180,kind:"해외",asOf:"2027-04-05"}};
  const prices={stocks,fx:{close:1300}};
  const fn={};
  vm.runInNewContext(base+"\nObject.assign(fn,{purchaseAvgDropObservation,purchaseAvgDropControl,purchaseAvgDropRetire,mergeThreeWay});",{fn});
  return {it,adjust,alloc,prices,settings,...fn};
}
test("완료 기준, 단일 보유 평단, 동가와 다른 실제 가격축",()=>{
  const {it,alloc,prices,purchaseAvgDropObservation:read}=setup();
  assert.equal(read(alloc,it,prices).gap,5);
  prices.stocks.SPY.close=100;
  assert.equal(read(alloc,it,prices).gap,0);
  it.tradeTicker="VOO";it.averagePrice=190;
  const result=read(alloc,it,prices);
  assert.equal(result.current,180);
  assert.equal(result.quoteTicker,"VOO");
  assert.equal(result.gap,-10);
  it.buyPlan.stages[0].done=false;
  assert.equal(read(alloc,it,prices).state,"incomplete");
});
test("혼합: 모두 포함하고 수동 환율/누락/실패를 기다린다; 두 행은 같은 설정을 본다",()=>{
  const {it,alloc,adjust,prices,purchaseAvgDropObservation:read,purchaseAvgDropControl:control}=setup();
  alloc.groups[0].items.push(adjust);
  const result=read(alloc,it,prices);
  assert.equal(result.gap,-13000);
  assert.equal(result.mixed,true);
  assert.equal(control(alloc,"other",prices).owner,it);
  assert.equal(control(alloc,"owner",prices).setting,control(alloc,"other",prices).setting);
  assert.equal(read(alloc,it,prices,(_g,k)=>k!=="VOO").state,"waiting");
  alloc.cashFx=1300;delete prices.fx;
  assert.equal(read(alloc,it,prices).state,"waiting");
  alloc.groups[0].items.push({...adjust});assert.equal(control(alloc,"other",prices),null);
});
test("평단 수정은 갱신, 전량 매도와 완료 취소는 저장에서 OFF로 변경",()=>{
  for(const action of ["평단수정","매도","취소"]){
    const {alloc,prices,purchaseAvgDropRetire:retire,purchaseAvgDropObservation:read}=setup();
    const next=structuredClone(alloc),it=next.groups[0].items[0];
    if(action==="평단수정")it.averagePrice+=10;
    else if(action==="매도")it.shares=0;
    else it.buyPlan.stages[0].done=false;
    retire(alloc,next,prices);
    assert.equal(it.buyPlan.avgDrop.enabled,action==="평단수정");
    if(action==="평단수정")assert.notEqual(read(alloc,alloc.groups[0].items[0],prices).basis,read(next,it,prices).basis);
  }
});
test("ON/OFF 동시 변경에서 늦은 ON으로 부활하지 않는다",()=>{
  const {settings,mergeThreeWay:merge}=setup();
  const plan=avgDrop=>({buyPlan:{avgDrop}});
  const off={...settings,enabled:false}, on={...settings,generation:"22222222-2222-4222-8222-222222222222"};
  for(const prefer of [true,false]){
    assert.equal(merge(plan(on),plan(off),plan(settings),prefer).value.buyPlan.avgDrop,off);
    assert.equal(merge(plan(off),plan(on),plan(settings),prefer).value.buyPlan.avgDrop,off);
  }
});

test("수집기와 공유하는 합성 원본·관측 fixture의 가격과 부호",()=>{
  const fixture=require("./purchase-avg-drop-fixture.json");
  const {purchaseAvgDropObservation}=setup(),alloc=fixture.assets.allocation,owner=alloc.groups[0].items[0];
  const result=purchaseAvgDropObservation(alloc,owner,fixture.prices,(group,key,quote)=>
    JSON.stringify([quote?.kind,quote?.asOf,quote?.close])===JSON.stringify(fixture.evidence.quotes[group]?.[key]));
  for(const key of ["ticker","quoteTicker","currency","gap","state"])assert.equal(result[key],fixture.expected[key]);
  assert.ok(Math.abs(result.average-fixture.expected.average)<1e-12);
});

test("3주 소수 평단과 혼합 손익 상쇄는 수익이 아니다",()=>{
  const {it,alloc,adjust,prices,purchaseAvgDropObservation:read}=setup();
  it.shares=3;it.averagePrice=100.09;
  prices.stocks.SPY.close=100.09;
  assert.equal(read(alloc,it,prices).gap,0);
  prices.stocks.SPY.close=100.10;
  assert.ok(read(alloc,it,prices).gap>0);
  adjust.averagePrice=180.03;alloc.groups[0].items.push(adjust);
  assert.equal(read(alloc,it,prices).gap,0);
  prices.stocks.SPY.close=100.11;
  assert.ok(read(alloc,it,prices).gap>0);
});

test("옛 알림 해시는 실제 계좌 이전 뒤 같은 세대 하나만 선택한다",()=>{
  const {alloc,it,settings}=setup(),items=alloc.groups[0].items;
  const linked={id:"other",ticker:"SPY",shares:1,averagePrice:100};
  items.push(linked);it.shares=0;
  const ctx={assetStore:{doc:{allocation:alloc}},state:{plans:[]},rebuyItems:()=>[],URLSearchParams};
  const api=vm.runInNewContext(base+"\n"+["alloc-link","alert-target","push"].map(x=>fs.readFileSync("js/"+x+".js","utf8")).join("\n;")+
    "\n;({allocLink,pushAlertDestination,pushAlertHash,pushAlertTargetFromHash})",ctx);
  const hash=api.pushAlertHash({ticker:"SPY",ruleId:"avg-drop:owner:"+settings.generation,line:"평단 도달"});
  const find=()=>api.pushAlertDestination(api.pushAlertTargetFromHash(hash));
  assert.equal(find().buyRecord,it);
  assert.equal(api.allocLink.keepBuyPlans(alloc,new Set([it])).moved[0].to,linked);
  items.shift();
  assert.equal(find().buyRecord,linked);
  items.push({...linked,id:"duplicate"});
  assert.equal(find(),null);
  items.pop();linked.buyPlan.avgDrop={...settings,generation:"2".repeat(36)};
  assert.equal(find(),null);
});
