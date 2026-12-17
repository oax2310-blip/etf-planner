const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const scope = 'https://example.test/etf-planner/';
const plain = value => JSON.parse(JSON.stringify(value));

function worker(clients=[]){
  const events={},calls={shown:[],opened:[],navigated:[],focused:0,closed:0,installed:0,claimed:0};
  const self={registration:{scope,showNotification:async(...args)=>calls.shown.push(args)},
    addEventListener:(name,fn)=>events[name]=fn,skipWaiting:async()=>calls.installed++,
    clients:{claim:async()=>calls.claimed++,matchAll:async()=>clients,
      openWindow:async url=>calls.opened.push(url)}};
  const ctx=vm.createContext({self,URL,URLSearchParams});
  ctx.importScripts=(...names)=>names.forEach(name=>vm.runInContext(source(name.split('?')[0]),ctx));
  vm.runInContext(source('push-sw.js'),ctx);
  const dispatch=async(name,value={})=>{let task;events[name]({...value,waitUntil:promise=>task=promise});await task;};
  const push=async payload=>{await dispatch('push',{data:{json:()=>payload}});return calls.shown.at(-1)[1];};
  const click=async data=>dispatch('notificationclick',{notification:{data,close:()=>calls.closed++}});
  return {ctx,calls,dispatch,push,click};
}

test('수신한 종목·기준선만 같은 사이트의 이동 주소에 담는다',async()=>{
  const {push,calls}=worker();
  const notice=await push({ticker:'brk/b',line:'분할매도 첫 매도',eventId:'event-1',ruleId:'trade:plan:origin:0',body:'가격 도달',url:'https://outside.test/',token:'private'});
  const url=new URL(notice.data.url);
  assert.equal(url.origin+url.pathname,scope);
  const params=new URLSearchParams(url.hash.slice(7));
  assert.equal(params.get('ticker'),'BRK/B');
  assert.equal(params.get('line'),'분할매도 첫 매도');
  assert.equal(params.get('rule'),'trade:plan:origin:0');
  assert.equal(notice.tag,'event-1');
  assert.doesNotMatch(JSON.stringify(calls.shown),/outside|private|token/);
  assert.equal((await push({ticker:'https://outside.test/'})).data.url,scope);
  assert.equal((await push({})).data.url,scope);
});

test('분할·병합 반영 요청은 검증한 actionId로 미리보기 query를 만들고 알림 클릭에도 보존한다',async()=>{
  for(const actionId of ['TEST:2026-11-05:1:3','TEST:2026-11-05:10:1','BRK/B:2026-11-05:1:3','T'.repeat(32)+':2026-11-05:1:1000']){
    const ticker=actionId.split(':')[0],{push,click,calls}=worker();
    const notice=await push({kind:'corporateAction',ticker,actionId,eventId:'a'.repeat(64),title:'액면분할 반영 요청',body:'가상 ETF 1→3 액면분할 감지',url:'https://outside.test/'});
    assert.equal(notice.data.url,scope+'index.html?split='+encodeURIComponent(actionId));await click(notice.data);
    assert.deepEqual(calls.opened,[notice.data.url]);assert.equal(notice.tag,'a'.repeat(64));
  }
});
test('열린 플래너에서도 분할 query로 이동한 뒤 포커스하고 자산 탭은 바꾸지 않는다',async()=>{
  const order=[],client={url:scope+'index.html',async navigate(url){order.push(url);return this;},async focus(){order.push('focus');}};
  const {push,click,calls}=worker([{url:scope+'assets.html',navigate(){throw Error('unrelated');}},client]);
  const notice=await push({kind:'corporateAction',ticker:'TEST',actionId:'TEST:2026-11-05:1:3'});await click(notice.data);
  assert.deepEqual(order,[notice.data.url,'focus']);assert.deepEqual(calls.opened,[]);
});
test('위조된 분할 id·날짜·비율과 외부·다른 경로·중복 split query를 미리보기로 열지 않는다',async()=>{
  for(const actionId of ['BTC-USD:2026-11-05:1:3','KS200:2026-11-05:1:3','TEST:2026-02-30:1:3','TEST:2026-11-05:01:3','TEST:2026-11-05:1:1','TEST:2026-11-05:1:1001','bad']){
    const {push}=worker(),notice=await push({kind:'corporateAction',ticker:actionId.split(':')[0],actionId});assert.equal(new URL(notice.data.url).searchParams.has('split'),false);
  }
  const id=encodeURIComponent('TEST:2026-11-05:1:3');
  for(const url of ['https://outside.test/index.html?split='+id,scope+'assets.html?split='+id,scope+'index.html?split='+id+'&split='+id]){
    const {click,calls}=worker();await click({url});assert.deepEqual(calls.opened,[scope]);
  }
});

test('열린 플래너를 알림 대상 주소로 이동한 뒤 포커스한다',async()=>{
  const order=[],client={url:scope+'index.html#rebuy',
    async navigate(url){order.push(['navigate',url]);return this;},async focus(){order.push(['focus']);}};
  const {push,click,calls}=worker([client]);
  const notice=await push({ticker:'TEST',line:'분할매수 2차'});
  await click(notice.data);
  assert.deepEqual(order,[['navigate',notice.data.url],['focus']]);
  assert.equal(calls.closed,1);
  assert.deepEqual(calls.opened,[]);
});

test('자산·시나리오·다른 사이트 탭을 바꾸지 않고 플래너를 연다',async()=>{
  const clients=['assets.html','valuation.html'].map(name=>({url:scope+name,navigate(){throw Error('unrelated tab');}}));
  clients.push({url:'https://outside.test/etf-planner/',navigate(){throw Error('outside');}});
  const {push,click,calls}=worker(clients),notice=await push({ticker:'BTC-USD',line:'60일선'});
  await click(notice.data);
  assert.deepEqual(calls.opened,[notice.data.url]);
});

test('닫힌 탭·이동 실패·잘못된 알림 주소는 안전한 플래너 주소로 연다',async()=>{
  for(const navigate of [async()=>null,async()=>{throw Error('closed');}]){
    const {push,click,calls}=worker([{url:scope,navigate}]),notice=await push({ticker:'TEST',line:'재매수 25선'});
    await click(notice.data);
    assert.deepEqual(calls.opened,[notice.data.url]);
  }
  for(const url of ['https://outside.test/','#alert?ticker=TEST',scope+'assets.html#alert?ticker=TEST']){
    const {click,calls}=worker();await click({url});assert.deepEqual(calls.opened,[scope]);
  }
});

test('연결한 기기도 새 서비스 워커로 갱신하고 기존 형식 알림은 플래너를 연다',async()=>{
  const {dispatch,click,calls}=worker();
  await dispatch('install');await dispatch('activate');await click({url:scope});
  assert.equal(calls.installed,1);assert.equal(calls.claimed,1);assert.deepEqual(calls.opened,[scope]);
});

function page(initial={},assets={}){
  const storage=new Map([['etf-exit-planner-standalone-v1',JSON.stringify({plans:[],futures:{positions:[],levels:[]},...initial})]]);
  const events={},assetListeners=[],frames=new Map(),calls={tabs:[],focused:[],scrolled:[],saves:0,selectedBuys:[]};
  const node=name=>({name,dataset:{},classList:{toggle(){},add(){},remove(){}},closest:()=>null,style:{setProperty(){}},
    isConnected:true,getClientRects:()=>[{}],getBoundingClientRect:()=>({top:240,height:60,bottom:60}),focus:()=>calls.focused.push(name),
    scrollIntoView:()=>calls.scrolled.push(name),addEventListener(){}});
  const nodes=Object.fromEntries(['plansView','buysView','futuresView','rebuyView','planMain','rebuyMain','alertForm','alertFormError','alertsDialog','futureRebuyPanel','futureBuyCard','frCuts','frBuys','rCuts','rBuys'].map(name=>[name,node(name)]));
  nodes.alertsDialog.showModal=()=>nodes.alertsDialog.open=true;nodes.alertsDialog.close=()=>nodes.alertsDialog.open=false;
  for(const name of ['frCuts','frBuys','rCuts','rBuys'])Object.assign(nodes[name],{open:false,querySelector:()=>null});
  const top=node('top');top.querySelector=()=>({offsetTop:20});
  const tabs=['plans','buys','futures','rebuy'].map(tab=>{const b=node(tab);b.dataset.tab=tab;b.addEventListener=(_,fn)=>b.onclick=fn;return b;});
  const cards=[],rules=[];
  const ctx=vm.createContext({URL,URLSearchParams,Intl,crypto:require('node:crypto').webcrypto,
    window:{isSecureContext:false},navigator:{},location:{hash:''},getComputedStyle:()=>({getPropertyValue:()=> '0px'}),
    requestAnimationFrame:fn=>{const key=frames.size+1;frames.set(key,fn);return key;},cancelAnimationFrame:key=>frames.delete(key),
    openCompletedSales:new Set(),futureCompletedOpen:false,
    document:{baseURI:scope,readyState:'complete',hidden:false,addEventListener:(name,fn)=>events[name]=fn,getElementById:name=>nodes[name]||null,querySelector:()=>top,
      querySelectorAll:sel=>sel==='.tab'||sel==='.tab[data-tab]'?tabs:sel==='[data-purchase-item]'?cards:sel==='[data-alert-rule]'?rules:[]},
    localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
    addEventListener:(name,fn)=>events[name]=fn,scrollY:80,scrollTo:options=>calls.scrolled.push(options),
    history:{replaceState:(_,__,hash)=>ctx.location.hash=hash},save:()=>calls.saves++,
    assetStore:{doc:assets,subscribe:fn=>assetListeners.push(fn)},
    renderPlans:()=>calls.tabs.push('plans'),renderRebuy:()=>calls.tabs.push('rebuy'),renderFutures:()=>calls.tabs.push('futures'),
    purchasePlanner:{select:(id,...extra)=>calls.selectedBuys.push(extra.length?[id,...extra]:id),render:()=>calls.tabs.push('buys')},futureRebuyExpanded:false,futureTableState:{cuts:{open:false},buys:{open:false}},priceData:null});
  for(const file of ['js/ma-ladder.js','js/futures-holdings.js','js/core.js','js/assets-calc.js','js/rebuy.js','js/alerts.js','js/alert-target.js','js/push.js'])vm.runInContext(source(file),ctx);
  const renderRebuy=ctx.renderRebuy;
  ctx.renderRebuy=()=>calls.tabs.push('rebuy');
  const state=()=>plain(vm.runInContext('state',ctx));
  const records=()=>{const s=state();return JSON.stringify({plans:s.plans,futures:s.futures,rebuy:s.rebuy,alerts:s.alerts});};
  const flush=()=>{const tasks=[...frames.values()];frames.clear();tasks.forEach(fn=>fn());};
  const open=target=>{ctx.location.hash=ctx.pushAlertHash(target);ctx.openPlannerLocation();flush();};
  return {ctx,calls,nodes,tabs,node,cards,rules,assetListeners,events,state,records,open,flush,renderRebuy};
}

test('처음 열린 페이지에서 알림 종목의 분할매도 계획을 선택하고 매매 기록·완료 회차 접기는 보존한다',()=>{
  const p=page({plans:[{id:'other',ticker:'OTHER'},{id:'target',ticker:'TEST'}],selectedPlan:'other'}),before=p.records();
  p.ctx.openCompletedSales.add('other');p.open({ticker:'TEST',line:'분할매도 첫 매도'});
  assert.equal(p.state().selectedPlan,'target');assert.equal(p.state().tab,'plans');
  assert.equal(p.ctx.location.hash,'#plans');assert.equal(p.records(),before);
  assert.deepEqual([...p.ctx.openCompletedSales],['other']);
  assert.deepEqual(p.calls.focused,['planMain']);
  p.ctx.location.hash=p.ctx.pushAlertHash({ticker:'OTHER',line:'분할매도 2회'});p.events.hashchange();p.flush();
  assert.equal(p.state().selectedPlan,'other');
});

test('국내 코드 접두사·대소문자·비트코인 별칭을 같은 종목으로 찾는다',()=>{
  for(const [stored,incoming] of [['A123456','123456'],['test','TEST'],['비트코인','BTC-USD']]){
    const p=page({plans:[{id:'target',ticker:stored}]});p.open({ticker:incoming,line:'분할매도 첫 매도'});
    assert.equal(p.state().selectedPlan,'target');assert.equal(p.ctx.location.hash,'#plans');
  }
});

test('재매수 종목을 바꾸고 옛 단일 종목 기록도 이전 없이 연다',()=>{
  const p=page({rebuy:{items:[{id:'other',ticker:'OTHER'},{id:'target',ticker:'TEST'}]},selectedRebuy:'other'}),before=p.records();
  vm.runInContext('rebuyFolds.set("target",{cuts:false,buys:false,complete:false});rebuyFolds.set("other",{cuts:true,buys:false,complete:false})',p.ctx);
  p.open({ticker:'TEST',line:'재매수 신저점 이탈'});
  assert.equal(p.state().selectedRebuy,'target');assert.equal(p.state().tab,'rebuy');
  assert.equal(p.records(),before);
  assert.deepEqual(plain(vm.runInContext('[...rebuyFolds]',p.ctx)),[['target',{cuts:false,buys:false,complete:false}],['other',{cuts:true,buys:false,complete:false}]]);
  const old=page({rebuy:{ticker:'TEST',name:'예제'}}),oldRecords=old.records();old.open({ticker:'TEST',line:'재매수 25선'});
  assert.equal(old.state().tab,'rebuy');assert.equal(old.records(),oldRecords);
});

test('분할매수 종목 카드로 이동하며 늦게 동기화된 자산 기록도 찾는다',async()=>{
  const p=page(),card=p.node('target');card.dataset.purchaseItem='target';p.cards.push(card);
  await p.ctx.initializePush();p.open({ticker:'TEST',line:'분할매수 2차'});
  assert.equal(p.state().tab,'buys');assert.match(p.ctx.location.hash,/^#alert\?/);assert.deepEqual(p.calls.focused,[]);
  p.ctx.assetStore.doc={allocation:{groups:[{items:[{id:'other',ticker:'OTHER',buyPlan:{}},{id:'target',ticker:'TEST',buyPlan:{}}]}]}};
  for(const fn of p.assetListeners)fn('change');p.flush();
  assert.equal(p.ctx.location.hash,'#buys');assert.deepEqual(p.calls.focused,['target']);
  assert.deepEqual(p.calls.selectedBuys,['target']);
  assert.deepEqual(plain(p.calls.scrolled),[{top:248,behavior:'instant'}]);
});

test('별도 기준선은 같은 종목 계획이나 계획 없는 종목의 알림 규칙을 연다',()=>{
  const p=page({plans:[{id:'target',ticker:'TEST'}]});p.open({ticker:'TEST',line:'60일선'});
  assert.equal(p.state().selectedPlan,'target');assert.equal(p.ctx.location.hash,'#plans');
  const a=page({alerts:{rules:[{id:'rule',ticker:'TEST',period:60,unit:'일선'}]}}),before=a.records();
  const rule=a.node('rule'),details={open:false};rule.dataset.alertRule='rule';rule.closest=()=>details;a.rules.push(rule);
  a.open({ticker:'TEST',line:'60일선'});
  assert.equal(a.nodes.alertsDialog.open,true);assert.equal(details.open,true);assert.deepEqual(a.calls.focused,['rule']);
  assert.equal(a.records(),before);
});

test('매수대기 알림은 같은 종목의 매도 계획 대신 해당 계좌 매수대기 카드로 이동한다',()=>{
  const assets={allocation:{groups:[{items:[{id:'one',ticker:'TEST',buyPlan:{wait:{line:'25개월선'}}},{id:'two',ticker:'TEST',buyPlan:{wait:{line:'25개월선'}}}]}]}};
  const p=page({plans:[{id:'sell',ticker:'TEST'}]},assets),card=p.node('two');card.dataset.purchaseItem='two';p.cards.push(card);
  const before=JSON.stringify(assets);p.open({ticker:'TEST',line:'매수대기 25개월선',ruleId:'trade:buy:two:wait'});
  assert.equal(p.state().tab,'buys');assert.equal(p.ctx.location.hash,'#buys');assert.deepEqual(p.calls.focused,['two']);assert.equal(JSON.stringify(assets),before);
  assert.deepEqual(p.calls.selectedBuys,['two']);
});

test('달러선물 손절·재매수 알림은 접힌 손절 영역만 펼치며 기록을 바꾸지 않는다',()=>{
  const p=page({futures:{positions:[],levels:[],rebuy:{}}}),before=p.records();p.open({ticker:'202612',line:'달러선물 신저점 손절 시작'});
  assert.equal(p.state().tab,'futures');assert.equal(p.ctx.futureRebuyExpanded,true);assert.equal(p.ctx.futureCompletedOpen,false);assert.equal(p.records(),before);
  const b=page({futures:{positions:[{month:'202612',contracts:1}],levels:[]}});b.open({ticker:'202612',line:'달러선물 분할매수 3회'});
  assert.equal(b.state().tab,'futures');assert.deepEqual(b.calls.focused,['futureBuyCard']);
  assert.equal(b.ctx.futureCompletedOpen,false,'완료 회차 접기는 그대로');assert.equal(b.ctx.futureRebuyExpanded,false);
});

test('지난 달러선물 세대의 알림은 보관이나 카드까지만 열고 현재 카드 방문을 만들지 않는다',()=>{
  const target={ticker:'202612',line:'달러선물 25일선'};
  for(const [id,archived,withArchive,node] of [
    ['trade:future:0:epoch:current',false,true,'futureBuyCard'],
    ['trade:future:0:epoch:previous',true,true,'futureBuyArchive'],
    ['trade:future:0',true,true,'futureBuyArchive'],
    ['',true,true,'futureBuyArchive'],
    ['trade:future:0:epoch:previous',true,false,'futureBuyCard'],
  ]){
    const p=page({futures:{positions:[{month:'202612',contracts:1}],levels:[],buyPlanEpoch:'current'}});
    vm.runInContext(source('js/trade-alerts.js'),p.ctx);
    if(withArchive)p.nodes.futureBuyArchive=p.node('futureBuyArchive');
    const holds=[];p.ctx.holdAlertCardVisits=kind=>holds.push(kind);
    const before=p.records();p.open({...target,ruleId:id});
    assert.deepEqual(p.calls.focused,[node]);
    assert.deepEqual(holds,archived?['future']:[]);
    assert.equal(p.records(),before);
    assert.equal(p.ctx.location.hash,'#futures');
  }
});
for(const entry of ['알림내역에서','푸시 해시로'])test(`${entry} 지난 달러선물 알림을 열고 손절·재매수를 접어도 현재 세대는 읽지 않는다`,()=>{
  const occurredAt=new Date().toISOString(),oldId='a'.repeat(64),newId='b'.repeat(64);
  const oldRule='trade:future:0:epoch:previous',newRule='trade:future:0:epoch:current';
  const event=(id,ruleId)=>({id,ruleId,ticker:'202612',line:'달러선물 25일선',trigger:'reach',body:'달러선물 · 1개 회차 · 현재 1400',occurredAt});
  const p=page({
    futures:{positions:[{month:'202612',contracts:1,settlementPrice:1350}],levels:[],buyPlanEpoch:'current',
      buyPlanArchive:[{id:'current',archivedAt:occurredAt,rounds:[{line:'25일선',slot:0,executionPrice:1300,mergedMonth:'202612'}]}]},
    alertHistory:{items:[event(oldId,oldRule),event(newId,newRule)],deletedIds:[newId],deletedAt:{[newId]:occurredAt}},
  });
  const button={dataset:{openHistory:oldId}},query=p.ctx.document.querySelectorAll;
  p.ctx.document.querySelectorAll=sel=>sel==='[data-open-history]'?[button]:query(sel);
  p.ctx.document.getElementById=name=>p.nodes[name]??=p.node(name);
  p.nodes.alertHistoryDialog={close(){}};
  for(const name of ['frCuts','frBuys'])p.nodes[name].querySelector=()=>p.node('summary');
  p.ctx.renderAlerts=()=>{};
  for(const file of ['money-input','data-validation','prices','trade-alerts','futures','futures-plan','futures-rebuy','alert-history-store','alert-history'])
    vm.runInContext(source(`js/${file}.js`),p.ctx);
  const before=p.records();
  if(entry==='알림내역에서'){p.ctx.renderAlertHistory();button.onclick();p.flush();}
  else p.open({...event(oldId,oldRule),eventId:oldId});
  assert.deepEqual(p.calls.focused,['futureBuyArchive']);
  assert.equal(p.records(),before);
  const read=id=>p.state().alertHistory.items.find(item=>item.id===id)?.readAt;
  assert.ok(read(oldId));
  assert.equal(read(newId),undefined);
  p.ctx.renderFutures();p.flush(); // 같은 화면의 후속 시세·동기화 렌더도 새 카드 방문이 아니다.
  assert.equal(read(newId),undefined);
  const panel=p.nodes.futureRebuyPanel,toggle=p.nodes.frToggle;
  assert.match(panel.innerHTML,/<button[^>]+id="frToggle" aria-expanded="true"/);
  assert.ok(vm.runInContext('alertHistoryVisits.has("future-rebuy:202612")',p.ctx),'지난 매수 방문 제한은 손절·재매수 카드에 적용하지 않는다');
  assert.equal(read(newId),undefined);
  toggle.onclick(); // 실제 renderFutureRebuy가 펼친 뒤 접기 버튼에 연결한 핸들러
  assert.match(panel.innerHTML,/<summary id="frToggle"/);
  p.ctx.renderFutures();p.flush();
  assert.equal(read(newId),undefined,'다른 카드 접기는 이번 세대의 삭제된 미읽음 알림을 읽지 않는다');
  p.tabs.find(x=>x.dataset.tab==='futures').onclick();p.flush();
  assert.ok(read(newId),'사용자가 달러선물 탭을 직접 열면 기존 읽음 정책을 따른다');
});
test('달러선물 탭 재진입과 같은 탭 재렌더 모두 재매수 섹션을 직접 접은 상태로 둔다',()=>{
  const p=page({futures:{positions:[],levels:[]}});
  p.ctx.renderAlerts=()=>{};
  p.ctx.document.getElementById=name=>p.nodes[name]??=p.node(name);
  for(const name of ['frCuts','frBuys'])p.ctx.document.getElementById(name).querySelector=()=>p.node('summary');
  for(const file of ['money-input','data-validation','prices','trade-alerts','futures','futures-plan','futures-rebuy'])
    vm.runInContext(source(`js/${file}.js`),p.ctx);
  const panel=p.ctx.document.getElementById('futureRebuyPanel'),toggle=p.ctx.document.getElementById('frToggle');
  p.ctx.openTab('futures');
  assert.match(panel.innerHTML,/<button[^>]+id="frToggle" aria-expanded="true"/);
  toggle.onclick();
  p.ctx.openTab('futures');
  assert.match(panel.innerHTML,/<summary id="frToggle"/);
  p.ctx.openTab('plans');p.ctx.openTab('futures');
  assert.match(panel.innerHTML,/<summary id="frToggle">/);
  toggle.onclick({preventDefault(){}});
  assert.match(panel.innerHTML,/<button[^>]+id="frToggle" aria-expanded="true">/);
  assert.match(panel.innerHTML,/<details[^>]+id="frCuts">/);
  assert.match(panel.innerHTML,/<details[^>]+id="frBuys">/);
});
function linkAlertRow(p,table,attr,value,{hidden=false,done=false}={}){
  const line=p.node('alert-row'),fold=p.node('fold');
  line.closest=sel=>sel==='#rebuyCutRest[hidden]'&&hidden?fold:sel==='details'?table:null;
  const input={disabled:false,closest:sel=>sel==='.purchase-row:not(.done)'&&!done?line:null};
  table.querySelector=sel=>sel===`[${attr}="${value}"]`?input:null;
  return line;
}

for(const [side,rule,table,other,attr,key] of [
  ['손절','trade:future-rebuy:cut:1','frCuts','frBuys','data-fcut','1'],
  ['재매수','trade:future-rebuy:buy:stage:3:2','frBuys','frCuts','data-fbuy','3:1'],
])test(`달러선물 ${side} 알림은 현재 도달하지 않은 접힌 표를 열고 그 회차로 이동한다`,()=>{
  const p=page({futures:{positions:[{month:'202612',contracts:8}],levels:[],
    rebuy:{currentPrice:1450,lowPrice:1400,floorPrice:1300,contracts:8,steps:2,sellPct:100,
      stages:[{name:'25선'},{name:'32선'},{name:'42선'},{name:'60선'}]}}}),before=p.records();
  for(const file of ['js/prices.js','js/trade-alerts.js'])vm.runInContext(source(file),p.ctx);
  linkAlertRow(p,p.nodes[table],attr,key);
  const kind=table==='frCuts'?'cuts':'buys',otherKind=kind==='cuts'?'buys':'cuts';
  // 손절의 반대쪽은 열어 두고 재매수의 반대쪽은 접어 둔다.
  const otherOpen=kind==='cuts';
  p.nodes[other].open=p.ctx.futureTableState[otherKind].open=otherOpen;
  // 복귀 뒤 다시 그릴 때까지는 표와 화면 초점을 건드리지 않는다.
  p.ctx.document.hidden=true;
  p.open({ticker:'202612',ruleId:rule,line:kind==='cuts'?'달러선물 손절 2회':'달러선물 재매수 60선 2차'});
  assert.equal(p.nodes[table].open,false);assert.deepEqual(p.calls.focused,[]);
  p.ctx.document.hidden=false;p.ctx.render();p.flush();
  assert.equal(p.nodes[table].open,true);assert.equal(p.nodes[other].open,otherOpen);
  assert.equal(p.ctx.futureTableState[kind].open,true);assert.equal(p.ctx.futureTableState[otherKind].open,otherOpen);
  assert.deepEqual(p.calls.focused,['alert-row']);
  assert.equal(p.calls.scrolled.length,1);
  assert.equal(p.ctx.location.hash,'#futures');assert.equal(p.records(),before);
});

test('알림 진입으로 연 달러선물 재매수 섹션과 지정 표는 이 기기의 다음 화면에도 열린 채 남는다',()=>{
  const p=page({futures:{positions:[{month:'202612',contracts:8}],levels:[],
    rebuy:{currentPrice:1450,lowPrice:1400,floorPrice:1300,contracts:8,steps:2,sellPct:100}}});
  for(const file of ['js/ui-folds.js','js/prices.js','js/trade-alerts.js','js/futures-rebuy.js'])vm.runInContext(source(file),p.ctx);
  p.ctx.setFutureRebuyExpanded(false);p.ctx.setFutureTableOpen("cuts",false);p.ctx.setFutureTableOpen("buys",false);
  linkAlertRow(p,p.nodes.frCuts,'data-fcut','1');
  p.open({ticker:'202612',ruleId:'trade:future-rebuy:cut:1',line:'달러선물 손절 2회'});
  const after=page(p.state());
  after.ctx.localStorage=p.ctx.localStorage;
  for(const file of ['js/ui-folds.js','js/futures-rebuy.js'])vm.runInContext(source(file),after.ctx);
  assert.equal(after.ctx.futureRebuyOpenNow([]),true);
  assert.equal(after.ctx.futureTableOpen("cuts",""),true);
  assert.equal(after.ctx.futureTableOpen("buys",""),false);
});

test('지난 월물의 달러선물 알림은 현재 월물의 같은 번호 대신 표까지만 이동한다',()=>{
  for(const [template,table,attr,row,line] of [
    ['cut:0','frCuts','data-fcut','0','달러선물 손절 1회'],
    ['buy:stage:0','frBuys','data-fbuy','0:0','달러선물 재매수 25선'],
  ])for(const [positionMonth,alertMonth,expectedRow] of [
    ['202703','202612',false],['202703','202703',true],
    [null,'202612',false],[null,'202701',true],
  ]){
    const p=page({futures:{positions:positionMonth?[{month:positionMonth,contracts:1}]:[],levels:[],
      rebuy:{lowPrice:1400,floorPrice:1300,contracts:8,steps:2,sellPct:100,stages:[{name:'25선',price:1320}],
        cuts:positionMonth?[]:[{contracts:4,month:'202612',price:1400}]}}});
    for(const file of ['js/prices.js','js/trade-alerts.js'])vm.runInContext(source(file),p.ctx);
    p.ctx.priceData={updatedAt:'2026-12-22T00:00:00Z'};
    linkAlertRow(p,p.nodes[table],attr,row);
    const before=p.records();
    p.open({ticker:alertMonth,ruleId:`trade:future-rebuy:${template}`,line});
    assert.equal(p.nodes[table].open,true);
    assert.deepEqual(p.calls.focused,[expectedRow?'alert-row':table],`${template} / ${positionMonth} / ${alertMonth}`);
    assert.equal(p.records(),before);
  }
});

test('같은 월물의 다른 달러선물 단계·재손절 표시 번호를 이전 알림의 회차로 강조하지 않는다',()=>{
  for(const [template,table,attr,row,line,expected] of [
    ['buy:stage:0','frBuys','data-fbuy','0:0','달러선물 재매수 25선','frBuys'],
    ['buy:stage:0','frBuys','data-fbuy','0:0','문구 없음','frBuys'],
    ['buy:stage:0','frBuys','data-fbuy','0:0','달러선물 재매수 60선','alert-row'],
    ['buy:stage:00','frBuys','data-fbuy','0:0','달러선물 재매수 60선','frBuys'],
    ['cut:0','frCuts','data-fcut','0','달러선물 손절 2회','frCuts'],
    ['cut:0','frCuts','data-fcut','0','달러선물 손절 1회','alert-row'],
  ]){
    const p=page({futures:{positions:[{month:'202612',contracts:8}],levels:[],
      rebuy:{lowPrice:1400,floorPrice:1300,contracts:8,steps:2,sellPct:100,stages:[{name:'60선',price:1320}]}}});
    for(const file of ['js/prices.js','js/trade-alerts.js'])vm.runInContext(source(file),p.ctx);
    linkAlertRow(p,p.nodes[table],attr,row);
    p.open({ticker:'202612',ruleId:`trade:future-rebuy:${template}`,line});
    assert.equal(p.nodes[table].open,true);
    assert.deepEqual(p.calls.focused,[expected],line);
  }
});

for(const [index,cuts,cutRestart] of [
  [0,[],undefined],
  [2,[{contracts:2,price:1430,targetPrice:1430},{contracts:2,price:1410,targetPrice:1410}],{at:2,rebought:0}],
])for(const line of ['', '문구 없음', '달러선물 손절 0회'])test(`달러선물 손절 문구가 잘못되면 표까지만 이동한다: cut:${index} / ${JSON.stringify(line)}`,()=>{
  const p=page({futures:{positions:[{month:'202612',contracts:8}],levels:[],
    rebuy:{lowPrice:1400,floorPrice:1300,contracts:8,steps:2,sellPct:100,cuts,cutRestart}}}),before=p.records();
  for(const file of ['js/prices.js','js/trade-alerts.js'])vm.runInContext(source(file),p.ctx);
  linkAlertRow(p,p.nodes.frCuts,'data-fcut',String(index));
  p.open({ticker:'202612',ruleId:`trade:future-rebuy:cut:${index}`,line});
  assert.equal(p.nodes.frCuts.open,true);
  assert.equal(p.nodes.frBuys.open,false);
  assert.deepEqual(p.calls.focused,['frCuts']);
  assert.equal(p.records(),before);
});

test('재손절의 발송 규칙은 앞선 기록 수만큼 밀린 실제 손절 줄을 강조한다',()=>{
  const f={positions:[{month:'202612',contracts:8}],levels:[],rebuy:{
    contracts:8,sellPct:100,steps:2,lowPrice:1400,floorPrice:1300,currentPrice:1450,
    cutRestart:{at:2,rebought:0},cuts:[{contracts:2,price:1430,targetPrice:1430},{contracts:2,price:1410,targetPrice:1410}],
    stages:[{name:'25선',price:1320}]
  }};
  for(const [index,round] of [[2,1],[3,2]]){
    const p=page({futures:f}),before=p.records();
    for(const file of ['js/prices.js','js/trade-alerts.js'])vm.runInContext(source(file),p.ctx);
    const rule=vm.runInContext(`buildTradeAlertRules(state,null,true).find(r=>r.id==="trade:future-rebuy:cut:${index}")`,p.ctx);
    assert.equal(rule.label,`달러선물 손절 ${round}회`);
    assert.equal(rule.ticker,'202612');
    linkAlertRow(p,p.nodes.frCuts,'data-fcut',String(index));
    p.open({ticker:rule.ticker,line:rule.label,ruleId:rule.id});
    assert.equal(p.nodes.frCuts.open,true);
    assert.deepEqual(p.calls.focused,['alert-row']);
    assert.equal(p.records(),before);
  }
});

test('일반 재매수 손절 알림은 선택한 종목의 숨은 미완료 손절만 펼친다',()=>{
  const p=page({rebuy:{items:[{id:'test:card',ticker:'TEST'},{id:'other',ticker:'TEST'}]}});
  const folds=vm.runInContext(`(()=>{
    const s={started:false,cuts:[],tranches:[]};
    return rebuyItems(state).map(r=>{const fold=rebuyFoldState(r,s);fold.tables.cuts.open=false;fold.tables.buys.open=false;return fold;});
  })()`,p.ctx);
  const [fold,other]=folds,before=p.records(),table=p.nodes.rCuts;
  const line=linkAlertRow(p,table,'data-cut','7',{hidden:true});
  line.closest=sel=>sel==='#rebuyCutRest[hidden]'&&!fold.rest?{}:sel==='details'?table:null;
  p.open({ticker:'TEST',ruleId:'trade:rebuy:test:card:cut:7',line:'재매수 손절 8회'});
  assert.equal(fold.rest,true);assert.deepEqual(p.calls.focused,[],'숨은 줄은 다시 그릴 때까지 기다린다');
  p.flush();
  assert.equal(p.state().selectedRebuy,'test:card');
  assert.equal(fold.tables.cuts.open,true);assert.equal(fold.tables.buys.open,false);
  assert.equal(fold.cuts,false);assert.equal(other.rest,false);assert.equal(other.tables.cuts.open,false);
  assert.deepEqual(p.calls.focused,['alert-row']);
  assert.equal(p.ctx.location.hash,'#rebuy');assert.equal(p.records(),before);
});

test('일반 재매수 알림의 이름·단계·회차가 맞을 때만 그 줄을 강조한다',()=>{
  for(const [name,done,wanted,i='0'] of [['60일선',false,'alert-row'],['25선',false,'rBuys'],['%FF',false,'rBuys'],['60일선',true,'rBuys'],['60일선',false,'rBuys','00']]){
    const p=page({rebuy:{id:'r',ticker:'TEST',stages:[{name:'60일선',price:100}]}});
    const before=p.records();
    linkAlertRow(p,p.nodes.rBuys,'data-tranche-done','0:2',{done});
    const nameKey=name==='%FF'?name:encodeURIComponent(name);
    p.open({ticker:'TEST',ruleId:`trade:rebuy:r:buy:${nameKey}:${i}:3`});
    assert.equal(p.nodes.rBuys.open,true);assert.equal(p.nodes.rCuts.open,false);
    assert.deepEqual(p.calls.focused,[wanted]);assert.equal(p.records(),before);
  }
});

test('옛 알림은 알려진 문구의 표만 열고, 해석할 수 없는 규칙은 표를 열지 않는다',()=>{
  const hold={futures:{positions:[],levels:[],rebuy:{}},rebuy:{id:'r',ticker:'TEST'}};
  for(const [ticker,line,ruleId,wanted] of [
    ['202612','달러선물 신저점 손절 시작','','frCuts'],
    ['202612','달러선물 손절 3회','','frCuts'],
    ['202612','달러선물 손절 0회','','futureRebuyPanel'],
    ['TEST','재매수 손절 0회','','rebuyMain'],
    ['202612','달러선물 재매수 25선 3차','','frBuys'],
    ['202612','달러선물 재매수 1단계','','frBuys'],
    ['202612','달러선물 재매수 종료가격','','frBuys'],
    ['202612','달러선물 재매수 기타 알림','','futureRebuyPanel'],
    ['TEST','재매수 신저점 이탈','','rCuts'],
    ['TEST','재매수 손절 2회','','rCuts'],
    ['TEST','재매수 25일선 2차','','rBuys'],
    ['TEST','재매수 기타 알림','','rebuyMain'],
    ['TEST','재매수 손절 2회','trade:rebuy:r:other','rebuyMain'],
    ['202612','달러선물 손절 2회','trade:future-rebuy:other','futureRebuyPanel'],
  ]){
    const p=page(hold);
    p.open({ticker,line,ruleId});
    assert.deepEqual(p.calls.focused,[wanted],line);
    assert.deepEqual(['frCuts','frBuys','rCuts','rBuys'].filter(n=>p.nodes[n].open),wanted.endsWith('Cuts')||wanted.endsWith('Buys')?[wanted]:[]);
  }
});

test('기록이 아직 없으면 기다리고 수동 탭 전환 뒤에는 알림으로 다시 이동하지 않는다',()=>{
  const p=page();p.open({ticker:'TEST',line:'분할매도 첫 매도'});
  assert.match(p.ctx.location.hash,/^#alert\?/);
  p.tabs.find(x=>x.dataset.tab==='rebuy').onclick();
  vm.runInContext('state.plans.push({id:"later",ticker:"TEST"})',p.ctx);p.ctx.render();
  assert.equal(p.state().tab,'rebuy');assert.equal(p.state().selectedPlan,null);
  p.open({ticker:'TEST',line:'분할매도 첫 매도'});assert.equal(p.state().selectedPlan,'later');
});

test('알림 규칙 ID가 있으면 같은 종목의 다른 계획과 구분한다',()=>{
  const p=page({plans:[{id:'one',ticker:'TEST'},{id:'two',ticker:'TEST'}],selectedPlan:'one'});
  p.open({ticker:'TEST',line:'분할매도 첫 매도',ruleId:'trade:plan:two:0'});
  assert.equal(p.state().selectedPlan,'two');
});


test('같은 코드의 다른 계좌가 먼저 복원되어도 정확한 ID가 도착할 때까지 기다린다',async()=>{
  const p=page({}, {allocation:{groups:[{items:[{id:'one',ticker:'TEST',buyPlan:{}}]}]}});
  const other=p.node('one');other.dataset.purchaseItem='one';p.cards.push(other);
  await p.ctx.initializePush();p.open({ticker:'TEST',line:'분할매수 2차',ruleId:'trade:buy:two:stage'});
  assert.match(p.ctx.location.hash,/^#alert\?/);assert.deepEqual(p.calls.selectedBuys,[]);assert.deepEqual(p.calls.focused,[]);
  p.ctx.assetStore.doc.allocation.groups.push({items:[{id:'two',ticker:'TEST',buyPlan:{}}]});
  const target=p.node('two');target.dataset.purchaseItem='two';p.cards.push(target);
  for(const fn of p.assetListeners)fn('change');p.flush();
  assert.deepEqual(p.calls.selectedBuys,['two']);assert.deepEqual(p.calls.focused,['two']);assert.equal(p.ctx.location.hash,'#buys');
});

test('ID 없는 옛 알림의 중복 코드와 삭제된 대상은 다른 종목으로 대체하지 않는다',()=>{
  for(const ruleId of ['', 'trade:plan:deleted:0']){
    const p=page({plans:[{id:'one',ticker:'TEST'},{id:'two',ticker:'TEST'}],selectedPlan:'one'});
    p.open({ticker:'TEST',line:'분할매도 첫 매도',ruleId});
    assert.match(p.ctx.location.hash,/^#alert\?/);assert.deepEqual(p.calls.focused,[]);
  }
});

test('종목 데이터가 있어도 렌더링된 카드가 없으면 목표를 소모하지 않는다',()=>{
  const p=page({}, {allocation:{groups:[{items:[{id:'target',ticker:'TEST',buyPlan:{}}]}]}});
  p.open({ticker:'TEST',line:'분할매수 2차',ruleId:'trade:buy:target:stage'});
  assert.match(p.ctx.location.hash,/^#alert\?/);assert.deepEqual(p.calls.focused,[]);
  const target=p.node('target');target.dataset.purchaseItem='target';p.cards.push(target);p.ctx.render();p.flush();
  assert.equal(p.ctx.location.hash,'#buys');assert.deepEqual(p.calls.focused,['target']);
});

test('로딩·화면 복귀·폰트 준비 후 현재 DOM을 측정하고 한 번 이동한다',async()=>{
  const p=page({plans:[{id:'target',ticker:'TEST'}]});await p.ctx.initializePush();
  p.ctx.document.readyState='loading';p.ctx.document.hidden=true;p.open({ticker:'TEST',line:'분할매도 첫 매도'});
  assert.match(p.ctx.location.hash,/^#alert\?/);assert.deepEqual(p.calls.focused,[]);
  p.ctx.document.readyState='complete';p.events.load();p.flush();assert.deepEqual(p.calls.focused,[]);
  let fontsReady;p.ctx.document.fonts={status:'loading',ready:new Promise(resolve=>fontsReady=resolve)};
  p.ctx.document.hidden=false;p.events.visibilitychange();p.flush();assert.deepEqual(p.calls.focused,[]);
  p.ctx.document.fonts.status='loaded';fontsReady();await Promise.resolve();p.flush();
  assert.equal(p.ctx.location.hash,'#plans');assert.deepEqual(p.calls.focused,['planMain']);
  p.events.visibilitychange();p.flush();assert.deepEqual(p.calls.focused,['planMain']);
});

test('렌더 직후 수동 메뉴 이동은 예약된 스크롤을 취소한다',()=>{
  const p=page({plans:[{id:'target',ticker:'TEST'}]});
  p.ctx.location.hash=p.ctx.pushAlertHash({ticker:'TEST',line:'분할매도 첫 매도'});p.ctx.openPlannerLocation();
  p.tabs.find(x=>x.dataset.tab==='rebuy').onclick();p.flush();
  assert.equal(p.state().tab,'rebuy');assert.deepEqual(p.calls.focused,[]);
});

test('ruleId의 메뉴와 legacy 재매수 ID를 라벨보다 우선한다',()=>{
  const p=page({rebuy:{ticker:'TEST'}}),before=p.records();
  p.open({ticker:'TEST',line:'분할매도 첫 매도',ruleId:'trade:rebuy:legacy-0:breakdown'});
  assert.equal(p.state().tab,'rebuy');assert.deepEqual(p.calls.focused,['rCuts']);assert.equal(p.records(),before);
  const r=page({plans:[{id:'plan',ticker:'TEST'}],alerts:{rules:[{id:'rule',ticker:'TEST',period:60,unit:'일선'}]}});
  const node=r.node('rule');node.dataset.alertRule='rule';r.rules.push(node);
  r.open({ticker:'TEST',line:'60일선',ruleId:'rule'});assert.equal(r.nodes.alertsDialog.open,true);assert.deepEqual(r.calls.focused,['rule']);
});

const rebuyAccount=(name,next,extra={})=>({ticker:'069500',name,lowPrice:11000,steps:1,
  cuts:[{shares:108,price:10000}],notify:{buys:true},stages:[
    {name:'25일선',done:true,price:8000,execPrice:8000,shares:10},{name:next,done:false,price:0}],...extra});

function rebuyAlertPage(rebuy,initial={}){
  const p=page({rebuy,...initial});
  for(const file of ['js/prices.js','js/trade-alerts.js'])vm.runInContext(source(file),p.ctx);
  p.ctx.priceData={updatedAt:'2026-10-05T01:00:00Z',stocks:{'069500':{kind:'국내',asOf:'2026-10-05',
    close:9500,ma:{'25일선':8000,'60일선':9000,'90일선':9200}}}};
  p.rule=owner=>vm.runInContext('buildTradeAlertRules(state,priceData)',p.ctx).find(r=>r.id.startsWith(`trade:rebuy:${owner}:`));
  p.picked=()=>vm.runInContext('rebuyPick().name',p.ctx);
  return p;
}

test('익명 재매수 목록의 규칙 순번은 재정렬·삭제 뒤에도 다른 계좌를 열지 않는다',()=>{
  const first=rebuyAccount('첫 계좌','60일선'),second=rebuyAccount('둘째 계좌','90일선'),
    kept=rebuyAccount('열려 있던 계좌','60일선',{ticker:'111111',id:'kept'});
  const p=rebuyAlertPage({items:[first,second,kept]},{tab:'rebuy',selectedRebuy:'kept'});
  const rule=p.rule('legacy-1');
  assert.equal(rule.id,'trade:rebuy:legacy-1:buy:90%EC%9D%BC%EC%84%A0:1');
  const target={ticker:rule.ticker,line:rule.label,ruleId:rule.id};
  const reorder='[state.rebuy.items[1],state.rebuy.items[0],state.rebuy.items[2]]';
  vm.runInContext(`state.rebuy.items=${reorder}`,p.ctx);
  p.open(target);
  assert.equal(p.picked(),'열려 있던 계좌','옛 두 번째 순번에 들어온 첫 계좌로 바꾸면 안 된다');
  assert.equal(p.ctx.applyPendingPushAlert(),false);

  vm.runInContext(`state.rebuy.items=${reorder}`,p.ctx);
  p.ctx.render();p.flush();
  assert.equal(p.picked(),'열려 있던 계좌','목록 순서가 돌아와도 확인되지 않은 이동은 보류한다');
  vm.runInContext('state.rebuy.items.splice(1,1)',p.ctx);
  p.ctx.render();p.flush();
  assert.equal(p.picked(),'열려 있던 계좌','삭제 뒤 옛 순번의 다른 종목으로 바꾸면 안 된다');
  assert.equal(p.state().selectedRebuy,'kept');
  assert.deepEqual(p.calls.focused,[]);
  assert.match(p.ctx.location.hash,/^#alert\?/);
});

test('재매수 알림은 옛 단일·이전 ID·실제 ID·규칙 ID 없는 유일 종목을 고른다',()=>{
  const first=rebuyAccount('첫 계좌','60일선'),second=rebuyAccount('둘째 계좌','90일선');
  const singleton=rebuyAlertPage(second),old=singleton.rule('legacy-0');
  const identified=rebuyAlertPage({items:[{...first,id:'first'},{...second,id:'second'}]});
  for(const [p,ruleId,selectedId] of [
    [singleton,old.id,null],
    [rebuyAlertPage({items:[{...second,id:'legacy-0'}]}),old.id,'legacy-0'],
    [identified,identified.rule('second').id,'second'],
    [rebuyAlertPage({items:[{...first,ticker:'111111'},second]}),'',null],
  ]){
    const records=p.records();
    p.open({ticker:second.ticker,line:old.label,ruleId});
    assert.equal(p.picked(),'둘째 계좌');
    assert.equal(p.state().selectedRebuy,selectedId);
    assert.deepEqual(p.calls.focused,['rBuys']);
    assert.equal(p.ctx.location.hash,'#rebuy');
    assert.equal(p.records(),records);
  }

  const delayed=rebuyAlertPage({items:[{...first,id:'first'}]});
  delayed.open({ticker:second.ticker,line:old.label,ruleId:identified.rule('second').id});
  assert.equal(delayed.state().tab,'plans');
  assert.deepEqual(delayed.calls.focused,[]);
  delayed.ctx.restoredRebuy={...second,id:'second'};
  vm.runInContext('state.rebuy.items.push(restoredRebuy)',delayed.ctx);
  delayed.ctx.render();delayed.flush();
  assert.equal(delayed.picked(),'둘째 계좌');
  assert.deepEqual(delayed.calls.focused,['rBuys']);
});

test('재매수 이동 보류는 탭이나 삭제 알림의 카드 방문을 바꾸지 않는다',()=>{
  const first=rebuyAccount('첫 계좌','60일선'),second=rebuyAccount('둘째 계좌','90일선'),
    explicit=rebuyAccount('이전한 계좌','90일선',{id:'legacy-0'});
  const id='a'.repeat(64),occurredAt=new Date().toISOString(),alertHistory={items:[{id,ticker:'069500',
    line:'재매수 60일선',ruleId:'trade:rebuy:legacy-0:buy:60%EC%9D%BC%EC%84%A0:1',
    occurredAt,trigger:'reach',body:'재매수 · 1개 회차 · 현재 9500'}],deletedIds:[id],deletedAt:{[id]:occurredAt}};
  for(const [items,owner] of [[[first,second],'legacy-1'],[[first,explicit],'legacy-0'],[[first],'legacy-0'],[[first,second],null]]){
    const p=rebuyAlertPage({items},{alertHistory});
    for(const file of ['js/alert-history-store.js','js/alert-history.js'])vm.runInContext(source(file),p.ctx);
    p.ctx.renderRebuy=()=>vm.runInContext('visitAlertCard("rebuy",rebuyPick().ticker)',p.ctx);
    const rule=owner?p.rule(owner):{ticker:'069500',label:'재매수 90일선',id:''};
    p.open({ticker:rule.ticker,line:rule.label,ruleId:rule.id});
    assert.equal(p.state().tab,'plans');
    vm.runInContext('state.tab="rebuy"',p.ctx); // 같은 탭으로 시작·복원하는 경우도 확인한다.
    p.ctx.render();p.flush();
    assert.equal(p.picked(),'첫 계좌');
    assert.equal(p.state().alertHistory.items[0].readAt,undefined);
    assert.equal(vm.runInContext('alertHistoryVisits.size',p.ctx),0);
    assert.deepEqual(p.calls.focused,[]);
    p.tabs.find(x=>x.dataset.tab==='rebuy').onclick();p.flush();
    assert.ok(p.state().alertHistory.items[0].readAt,'직접 탭을 열면 기존 방문 확인을 수행한다');
  }
});

function rebuySyncPage(items,tab='plans'){
  const occurredAt=new Date().toISOString(), id='f'.repeat(64);
  const alertHistory={items:[{id,ticker:'111111',line:'재매수 60일선',ruleId:'trade:rebuy:legacy-0:buy:60:1',
    occurredAt,trigger:'reach',body:'재매수 · 1개 회차 · 현재 9500'}],deletedIds:[id],deletedAt:{[id]:occurredAt}};
  const p=page({rebuy:{items},tab,alertHistory});
  const buttons=items.map((_,i)=>({...p.node(`rebuy-${i}`),dataset:{rebuy:String(i)}}));
  const query=p.ctx.document.querySelectorAll;
  p.ctx.document.querySelectorAll=sel=>['#rebuyList [data-rebuy]','[data-rebuy]'].includes(sel)?buttons:query(sel);
  p.ctx.document.getElementById=name=>p.nodes[name]??={...p.node(name),replaceChildren(){},querySelector:()=>null};
  Object.assign(p.ctx,{setTimeout:()=>1,clearTimeout(){},setInterval(){},matchMedia:()=>({matches:false}),renderRebuy:p.renderRebuy});
  for(const file of ['money-input','repo-security','data-validation','prices','price-chart','alert-history-store','alert-history','sync','member-link','member-go']){
    vm.runInContext(source(`js/${file}.js`),p.ctx);
  }
  const run=code=>vm.runInContext(code,p.ctx);
  return {...p,run,buttons,pick:()=>run('rebuyPick()?.ticker'),read:()=>p.state().alertHistory.items[0].readAt,
    apply:()=>run('applyRemote(snapshotOf(state))'),
    writeOtherTab:code=>run(`localStorage.setItem(STORAGE_KEY,JSON.stringify(${code}))`)};
}

const firstAnonymous=rebuyAccount('첫 종목','60일선',{ticker:'111111'});
const secondAnonymous=rebuyAccount('둘째 종목','90일선');
const oldRebuyAlert={ticker:'069500',line:'재매수 90일선'};

function followMember(p,id,initial=false,tab='rebuy'){
  p.ctx.location.hash=`#go?${new URLSearchParams({tab,id})}`;
  p.ctx.openPlannerLocation(initial);
}

test('재매수 편입 주소의 #0·#1 충돌은 실제 진입에서 이동·선택·강조·방문·읽음을 만들지 않는다',()=>{
  for(const id of ['#0','#1'])for(const sameTicker of [false,true])for(const reordered of [false,true]){
    const named={...firstAnonymous,id};
    const anonymous={...secondAnonymous,ticker:sameTicker?'111111':'069500'};
    const items=id==='#0'?[anonymous,named]:[named,anonymous];
    if(reordered)items.reverse();
    const p=rebuySyncPage(items);
    p.run('externalData.planner(JSON.parse(snapshotOf(state)))');
    followMember(p,id);
    p.flush();
    assert.equal(p.state().tab,'plans',`${id}, 같은 종목=${sameTicker}, 재정렬=${reordered}`);
    assert.equal(p.state().selectedRebuy,undefined);
    assert.deepEqual(p.calls.focused,[]);
    assert.deepEqual(p.calls.scrolled,[]);
    assert.equal(p.run('alertHistoryVisits.size'),0);
    assert.equal(p.read(),undefined);
    assert.equal(p.ctx.location.hash,'#plans');
    p.run('const incoming=JSON.parse(snapshotOf(state));incoming.rebuy.items.reverse();applyRemote(JSON.stringify(incoming))');
    p.flush();
    assert.equal(p.state().tab,'plans');
    assert.equal(p.state().selectedRebuy,undefined);
    assert.equal(p.run('alertHistoryVisits.size'),0);
    assert.equal(p.read(),undefined);
  }
});

test('모호한 편입 주소로 재매수 탭을 복원하면 늦은 동기화에도 읽지 않고 직접 선택하면 읽는다',()=>{
  const p=rebuySyncPage([{...firstAnonymous,id:'#1'},secondAnonymous],'rebuy');
  p.run('state.selectedRebuy="#1"');
  followMember(p,'#1',true);
  p.flush();
  assert.equal(p.state().tab,'rebuy');
  assert.equal(p.pick(),'111111');
  assert.equal(p.read(),undefined);
  p.apply();
  p.flush();
  assert.equal(p.run('alertHistoryVisits.size'),0);
  assert.equal(p.read(),undefined);
  assert.deepEqual(p.calls.focused,[]);
  p.buttons[0].onclick();
  assert.ok(p.read());
});

test('정상 편입 주소는 기록을 열고 뒤늦게 ID가 중복되면 다른 카드에 강조를 넘기지 않는다',()=>{
  const p=rebuySyncPage([firstAnonymous,{...secondAnonymous,id:'stable'}]);
  followMember(p,'stable');
  assert.equal(p.pick(),'069500');
  p.flush();
  assert.deepEqual(p.calls.focused,['rebuy-1']);
  assert.equal(p.read(),undefined);
  const late=rebuySyncPage([firstAnonymous,{...secondAnonymous,id:'stable'}]);
  followMember(late,'stable');
  late.run('const incoming=JSON.parse(snapshotOf(state));incoming.rebuy.items[0].id="stable";applyRemote(JSON.stringify(incoming))');
  late.flush();
  assert.deepEqual(late.calls.focused,[]);
  assert.deepEqual(late.calls.scrolled,[]);
  assert.equal(late.read(),undefined);
});

test('분할매도 편입 주소도 명시적 ID를 순번으로 해석하거나 중복 ID의 첫 카드를 방문하지 않는다',()=>{
  for(const id of ['#1','same']){
    const p=rebuySyncPage([firstAnonymous,secondAnonymous],'buys');
    const plans=[{id,ticker:'069500'},{ticker:'111111',...(id==='same'?{id}:{})}];
    p.run(`const incoming=JSON.parse(snapshotOf(state));incoming.plans=${JSON.stringify(plans)};applyRemote(JSON.stringify(incoming))`);
    const before=p.state().selectedPlan;
    followMember(p,id,false,'plans');
    p.flush();
    assert.equal(p.state().tab,'buys');
    assert.equal(p.state().selectedPlan,before);
    assert.deepEqual(p.calls.focused,[]);
    assert.equal(p.run('alertHistoryVisits.size'),0);
  }
});

test('익명 재매수 선택은 applyRemote·storePlanner·storage 병합의 객체 교체 뒤에도 유지된다',()=>{
  for(const source of ['푸시','목록']){
    const p=rebuySyncPage([firstAnonymous,secondAnonymous]);
    if(source==='푸시')p.open(oldRebuyAlert);
    else{
      p.ctx.openTab('rebuy');
      p.buttons[1].onclick();
    }
    assert.equal(p.pick(),'069500');
    assert.equal(p.ctx.location.hash.startsWith('#alert?'),false);
    p.run('const selectedBefore=rebuyPick()');
    p.apply();
    assert.equal(p.pick(),'069500','동기화는 다른 종목으로 넘어가지 않는다');
    assert.equal(p.run('rebuyPick()===selectedBefore'),false);
    assert.equal(p.read(),undefined);
    p.writeOtherTab('{...state,rebuy:{items:[state.rebuy.items[1],state.rebuy.items[0]]}}');
    p.events.storage({key:'etf-exit-planner-standalone-v1'});
    assert.equal(p.pick(),'069500','다른 탭에서 순서를 바꿔도 같은 카드가 열린다');
    p.writeOtherTab('{...state,actions:{fromOther:true}}');
    assert.equal(p.run('storePlanner(state)'),true);
    p.ctx.render();
    assert.equal(p.pick(),'069500');
    assert.equal(p.read(),undefined);
  }
});

test('자동으로 표시된 재매수 카드는 읽음을 만들지 않고 직접 선택 후 실제 저장·병합은 읽음을 유지한다',()=>{
  const p=rebuySyncPage([firstAnonymous,secondAnonymous],'rebuy');
  p.ctx.render();
  assert.equal(p.pick(),'111111','처음에는 첫 카드를 볼 수 있다');
  assert.equal(p.read(),undefined,'자동 표시만으로 확인하지 않은 알림을 읽음 처리하지 않는다');
  p.writeOtherTab('{...state,actions:{fromOther:true}}');
  p.buttons[0].onclick();
  assert.ok(p.read(),'직접 카드 선택은 읽음을 저장한다');
  assert.equal(p.pick(),'111111');
  assert.equal(p.run('JSON.parse(localStorage.getItem(STORAGE_KEY)).alertHistory.items[0].readAt'),p.read());
});

test('실제 읽음 저장이 다른 탭 자료와 병합돼도 확인한 익명 카드가 유지된다',()=>{
  const p=rebuySyncPage([firstAnonymous,secondAnonymous]);
  p.open(oldRebuyAlert);
  p.run('state.alertHistory.items[0].ticker="069500"; leaveAlertCard("rebuy"); const selectedBeforeRead=rebuyPick()');
  p.writeOtherTab('{...state,actions:{fromOther:true}}');
  p.ctx.render();
  assert.ok(p.read());
  assert.equal(p.run('rebuyPick()===selectedBeforeRead'),false,'읽음을 저장하는 중에 자료가 교체됐다');
  assert.equal(p.pick(),'069500');
  assert.equal(p.state().actions.fromOther,true);
  p.buttons[0].onclick();
  assert.equal(p.pick(),'111111','병합 뒤 그린 목록 버튼도 현재 기록을 선택한다');
});

test('선택한 익명 계좌가 사라지거나 같은 종목으로 바뀌면 다른 카드에 연결하지 않는다',()=>{
  const p=rebuySyncPage([firstAnonymous,secondAnonymous]);
  p.open(oldRebuyAlert);
  p.run('const original=rebuyPick(); state.rebuy.items.reverse()');
  assert.equal(p.pick(),'069500');
  p.run('applyRemote(JSON.stringify({...state,rebuy:{items:[state.rebuy.items[1],{...original,name:"다른 계좌"}]}}))');
  assert.equal(p.pick(),undefined);
  assert.match(p.nodes.rebuyMain.innerHTML,/목록에서 재매수 종목을 선택하세요/);
  assert.equal(p.read(),undefined);
  p.run('applyRemote(JSON.stringify({...state,rebuy:{items:[state.rebuy.items[0],original]}}))');
  assert.equal(p.pick(),undefined,'누락된 선택은 다른 동기화에서 자동 복구하지 않는다');
  p.buttons[0].onclick();
  assert.equal(p.pick(),'111111');
  assert.ok(p.read());
});

test('겹친 재매수 규칙 ID는 이동을 보류하고 규칙 ID 없는 유일한 종목은 정확한 카드만 연다',()=>{
  const first={...firstAnonymous,id:'second'}, second={...secondAnonymous,id:'second'};
  for(const wrong of [first,{...first,ticker:'069500'}]){
    const p=rebuySyncPage([wrong,second]);
    assert.equal(p.run('externalData.planner(JSON.parse(JSON.stringify(state))).rebuy.items.length'),2);
    p.open({...oldRebuyAlert,ruleId:'trade:rebuy:second:buy:90:1'});
    assert.equal(p.ctx.applyPendingPushAlert(),false);
    assert.equal(p.state().tab,'plans');
    assert.equal(p.state().selectedRebuy,undefined);
    assert.deepEqual(p.calls.focused,[]);
    assert.equal(p.read(),undefined);
  }
  const p=rebuySyncPage([first,second]);
  p.open(oldRebuyAlert);
  assert.equal(p.pick(),'069500');
  assert.equal(p.state().selectedRebuy,null,'충돌한 ID는 다음 시작의 선택으로 저장하지 않는다');
  p.apply();
  assert.equal(p.pick(),'069500');
  assert.equal(p.read(),undefined);
  const restored=rebuySyncPage([first,second],'rebuy');
  restored.run('state.selectedRebuy="second"');
  restored.ctx.render();
  assert.equal(restored.pick(),undefined,'복원한 ID만으로는 같은 ID의 두 종목을 구분할 수 없다');
  assert.equal(restored.read(),undefined);
});

test('포커스 실패로 닫힌 클라이언트는 새 플래너로 연다',async()=>{
  const {push,click,calls}=worker([{url:scope,async navigate(){return this;},async focus(){throw Error('closed');}}]);
  const notice=await push({ticker:'TEST',line:'분할매도 첫 매도'});await click(notice.data);
  assert.deepEqual(calls.opened,[notice.data.url]);
});

test('재알림을 누르면 같은 매매 단계(ruleId)로 이동하고 최초 알림 항목을 읽음 처리할 ID를 쓴다',async()=>{
  const first='a'.repeat(64),{push}=worker();
  const notice=await push({ticker:'069500',line:'분할매도 2회',eventId:'r'.repeat(64),alertKey:first,reminderCount:2,tradeReminder:true,ruleId:'trade:plan:origin:1',title:'매매 기준 재알림'});
  const params=new URLSearchParams(new URL(notice.data.url).hash.slice(7));
  assert.equal(params.get('rule'),'trade:plan:origin:1');assert.equal(params.get('event'),first);
  assert.equal(notice.tag,'r'.repeat(64));
  const plainNotice=await push({ticker:'069500',line:'분할매도 2회',eventId:'r'.repeat(64),alertKey:'not-hex',ruleId:'trade:plan:origin:1'});
  assert.equal(new URL(plainNotice.data.url).hash.includes('event='),true);
  assert.equal(new URLSearchParams(new URL(plainNotice.data.url).hash.slice(7)).get('event'),'r'.repeat(64));
});

const sellPlan=(id,ticker,title='계획',extra={})=>({id,ticker,title,currency:'KRW',startLabel:'60일선',endLabel:'25개월선',
  startPrice:10000,endPrice:8000,stages:2,checked:[false,false],holdings:[],valueKrw:null,fx:1350,note:'',...extra});

function planSyncPage({plans=[],tab='buys',selectedPlan=undefined,assets={},alertKind='plan',alertTicker='111111'}={}){
  const occurredAt=new Date().toISOString(), alertId='e'.repeat(64);
  const ruleId=alertKind==='buy'?'trade:buy:other:s1':'trade:plan:other:0';
  const line=alertKind==='buy'?'분할매수 1차':'분할매도 첫 매도';
  const alertHistory={items:[{id:alertId,ticker:alertTicker,line,ruleId,occurredAt,trigger:'reach',
    body:`${line} · 1개 회차 · 현재 9500`}],deletedIds:[alertId],deletedAt:{[alertId]:occurredAt}};
  const initial={plans,futures:{positions:[],levels:[]},tab,alertHistory,...(selectedPlan!==undefined?{selectedPlan}:{})};
  const storage=new Map([['etf-exit-planner-standalone-v1',JSON.stringify(initial)]]);
  const events={},assetListeners=[],frames=new Map(),calls={focused:[],scrolled:[]};
  const makeNode=(name='')=>({
    name,id:name,dataset:{},value:'',textContent:'',innerHTML:'',open:false,hidden:false,
    classList:{toggle(){},add(){},remove(){}},closest:()=>null,style:{setProperty(){}},
    isConnected:true,getClientRects:()=>[{}],getBoundingClientRect:()=>({top:240,height:60,bottom:60,width:200}),
    focus:()=>calls.focused.push(name),scrollIntoView:()=>calls.scrolled.push(name),
    addEventListener(){},getAttribute:()=>null,setAttribute(){},removeAttribute(){},setCustomValidity(){},
    replaceChildren(){},querySelector:()=>null,querySelectorAll:()=>[],
    showModal(){this.open=true;},close(){this.open=false;},
  });
  const nodes={};
  const getNode=name=>(nodes[name]||=makeNode(name));
  for(const n of ['plansView','buysView','futuresView','rebuyView','planList','planMain','rebuyList','rebuyMain',
    'alertForm','alertFormError','alertsDialog','futureRebuyPanel','futureBuyCard','planDialog','planForm',
    'addPlanBtn','deletePlanBtn','nameDialog','nameForm','syncBtn','closeSync','dataRepo','connectRepo',
    'syncNow','refreshPricesBtn','refreshPricesDialogBtn','disconnectRepo','exportBtn','importInput',
    'syncStatus','syncDialogStatus','priceRefreshTime','priceRefreshLabel','priceRefreshStatus',
    'priceRefreshDot','priceStatus','syncRecoveryList','githubToken','collectionToken',
    'localSaveWarning','plannerLocalSaveWarning','assetLocalSaveWarning','plannerLocalSaveMessage',
    'assetLocalSaveMessage','plannerLocalSaveExport','assetLocalSaveExport','purchaseDialog','purchaseForm',
    'purchaseSyncDialogStatus','purchaseRecovery','assetSyncNotice','purchaseExport','purchaseImport']){
    getNode(n);
  }
  nodes.planForm.elements={};
  nodes.nameForm.elements={cardName:makeNode('cardName')};
  nodes.nameDialog.querySelector=()=>makeNode('closeName');
  Object.assign(nodes.purchaseForm,{
    lineEnd:makeNode('lineEnd'),lineLastPeriod:makeNode('lineLastPeriod'),lineLastUnit:makeNode('lineLastUnit'),
    lineSet:makeNode('lineSet'),lineStartPeriod:makeNode('lineStartPeriod'),lineStartUnit:makeNode('lineStartUnit'),
    lineBudget:makeNode('lineBudget'),waitPeriod:makeNode('waitPeriod'),waitUnit:makeNode('waitUnit'),
    manualCurrency:makeNode('manualCurrency'),
  });
  const top=makeNode('top');top.querySelector=()=>({offsetTop:20});
  const tabs=['plans','buys','futures','rebuy'].map(t=>{const b=makeNode(t);b.dataset.tab=t;b.addEventListener=(_,fn)=>b.onclick=fn;return b;});
  let planButtons=[],purchaseButtons=[],purchaseCards=[];
  Object.defineProperty(nodes.planList,'innerHTML',{
    get(){return this._html||'';},
    set(v){
      this._html=v;planButtons=[];
      const re=/data-plan="([^"]*)"(?:\s+data-plan-index="(\d+)")?/g;
      let m,idx=0;
      while((m=re.exec(v))){const b=makeNode(`plan-${idx}:${m[1]}`);b.dataset.plan=m[1];if(m[2]!==undefined)b.dataset.planIndex=m[2];planButtons.push(b);idx++;}
    },
  });
  nodes.planList.querySelectorAll=sel=>sel==='[data-plan]'?planButtons:[];
  Object.defineProperty(nodes.buysView,'innerHTML',{
    get(){return this._html||'';},
    set(v){
      this._html=v;purchaseButtons=[];purchaseCards=[];
      let m,idx=0;
      const reSel=/data-purchase-select="([^"]*)"/g;
      while((m=reSel.exec(v))){const b=makeNode(`buy-${idx++}:${m[1]}`);b.dataset.purchaseSelect=m[1];purchaseButtons.push(b);}
      const reCard=/data-purchase-item="([^"]*)"/g;
      while((m=reCard.exec(v))){const c=makeNode(`buy-card:${m[1]}`);c.dataset.purchaseItem=m[1];purchaseCards.push(c);}
    },
  });
  const ctx=vm.createContext({
    URL,URLSearchParams,Intl,crypto:require('node:crypto').webcrypto,console,
    setTimeout:()=>1,clearTimeout(){},setInterval(){},
    window:{isSecureContext:false},navigator:{},location:{hash:'',href:''},
    matchMedia:()=>({matches:false}),
    getComputedStyle:()=>({getPropertyValue:()=>'0px',paddingTop:'0px'}),
    requestAnimationFrame:fn=>{const key=frames.size+1;frames.set(key,fn);return key;},
    cancelAnimationFrame:key=>frames.delete(key),
    document:{
      baseURI:scope,readyState:'complete',hidden:false,activeElement:null,
      addEventListener:(name,fn)=>{(events['doc:'+name]||=[]).push(fn);},
      getElementById:name=>getNode(name),
      querySelector:sel=>sel==='.top'?top:null,
      querySelectorAll:sel=>sel==='.tab'||sel==='.tab[data-tab]'||sel==='nav.tabs .tab[data-tab]'?tabs
        :sel==='[data-plan]'?planButtons:sel==='[data-purchase-select]'?purchaseButtons
        :sel==='[data-purchase-item]'?purchaseCards:[],
      createRange:()=>({selectNodeContents(){},getBoundingClientRect:()=>({width:10})}),
      createElement:()=>makeNode('el'),
    },
    localStorage:{
      getItem:k=>storage.has(k)?storage.get(k):null,
      setItem:(k,v)=>storage.set(k,String(v)),
      removeItem:k=>storage.delete(k),
    },
    addEventListener:(name,fn)=>{(events[name]||=[]).push(fn);},
    scrollY:80,scrollTo:opts=>calls.scrolled.push(opts),
    history:{replaceState:(_,__,h)=>{ctx.location.hash=h;}},
    assetStore:{
      doc:assets,prices:null,status:{state:'off'},localSaveFailed:false,recovery:()=>[],
      subscribe:fn=>assetListeners.push(fn),saveSection(){},start(){},refreshConfig(){},
    },
    allocLink:{line:()=>'',holding:()=>null,holdingsProfitLine:()=>'',holdingProfitLine:()=>'',holdingsProfit:()=>null,holdingProfit:()=>null,initialize(){}},
    itemSearch:{create:()=>({input:null,render(){},clear(){},focus(){}})},
    purchaseChartView:{mount:()=>()=>{}},
    stockNames:{
      planName:p=>p.title||p.ticker||'',titleParts:s=>({main:s,tag:''}),clashes:()=>()=>false,
      remember(){},lineText:s=>s,alertName:i=>i.name||i.ticker,alertKind:()=>({menu:'분할매도',text:'분할매도'}),
    },
    renderFutures(){},futureRebuyExpanded:false,
  });
  for(const f of ['ma-ladder','money-input','repo-security','data-validation','price-chart','futures-holdings','core','prices',
    'assets-calc','rebuy','trade-alerts','alerts','alert-target','alert-history-store','alert-history',
    'sync','plans','purchases','member-link','member-go','push']){
    vm.runInContext(source(`js/${f}.js`),ctx);
  }
  const run=code=>vm.runInContext(code,ctx);
  run('purchasePlanner.initialize()');
  const flush=()=>{const list=[...frames.values()];frames.clear();list.forEach(fn=>fn());};
  const state=()=>plain(run('state'));
  const stored=()=>JSON.parse(storage.get('etf-exit-planner-standalone-v1'));
  const read=(i=0)=>state().alertHistory.items[i]?.readAt;
  const storedRead=(i=0)=>stored().alertHistory.items[i]?.readAt;
  const emitStorage=nextObj=>{
    storage.set('etf-exit-planner-standalone-v1',JSON.stringify(nextObj));
    for(const fn of events.storage||[])fn({key:'etf-exit-planner-standalone-v1'});
  };
  return {ctx,run,flush,state,stored,read,storedRead,calls,tabs,nodes,
    planButtons:()=>planButtons,buyButtons:()=>purchaseButtons,assetListeners,emitStorage,
    applyPlans:nextPlans=>run(`const incoming=JSON.parse(snapshotOf(state));incoming.plans=${JSON.stringify(nextPlans)};applyRemote(JSON.stringify(incoming))`),
    openGo:(id,tabName='plans',initialFlag=false)=>{ctx.location.hash=`#go?${new URLSearchParams({tab:tabName,id})}`;ctx.openPlannerLocation(initialFlag);},
    openPush:target=>{ctx.location.hash=ctx.pushAlertHash(target);ctx.openPlannerLocation(false);flush();},
  };
}

test('분할매도 편입 링크 진입 뒤 늦은 동기화로 대상이 중복·삭제·교체돼도 다른 카드 방문과 readAt을 만들지 않는다',()=>{
  const base=[sellPlan('other','111111','첫 계획'),sellPlan('stable','069500','안정 계획')];
  const cases=[
    ['다른 종목 ID 중복',[sellPlan('stable','111111','첫 계획'),sellPlan('stable','069500','안정 계획')],'069500'],
    ['같은 종목 ID 중복',[sellPlan('stable','069500','A'),sellPlan('stable','069500','B')],undefined],
    ['대상 삭제 후 other만 남김',[sellPlan('other','111111','첫 계획')],undefined],
    ['같은 ID의 다른 종목 교체',[sellPlan('other','222222','첫 계획'),sellPlan('stable','111111','교체 계획')],undefined],
  ];
  for(const [label,nextPlans,expectedTicker] of cases){
    for(const afterFrame of [false,true]){
      const p=planSyncPage({plans:plain(base)});
      p.openGo('stable','plans');
      assert.equal(p.run('selected()?.ticker'),'069500',label);
      assert.equal(p.read(),undefined);
      if(afterFrame){p.flush();assert.deepEqual(p.calls.focused,['plan-1:stable']);p.calls.focused.length=0;p.calls.scrolled.length=0;}
      p.applyPlans(nextPlans);
      assert.equal(p.run('selected()?.ticker'),expectedTicker,`${label} (afterFrame=${afterFrame})`);
      assert.equal(p.read(),undefined,`${label}: 상태에 111111 readAt 생성 금지`);
      assert.equal(p.storedRead(),undefined,`${label}: 저장소에 111111 readAt 기록 금지`);
      p.flush();
      assert.deepEqual(p.calls.focused,[],`${label}: 잘못된 강조 금지`);
      assert.deepEqual(p.calls.scrolled,[],`${label}: 잘못된 스크롤 금지`);
      assert.equal(p.read(),undefined);
      assert.equal(p.storedRead(),undefined);
      // 대조군: 111111 카드를 직접 클릭하면 정상적으로 readAt이 저장된다.
      const idx=nextPlans.findIndex(x=>x.ticker==='111111');
      if(idx>=0){
        p.planButtons()[idx].onclick();
        assert.equal(p.run('selected()?.ticker'),'111111',`${label}: 직접 선택`);
        assert.ok(p.read(),`${label}: 직접 선택 후 readAt 생성`);
        assert.equal(p.storedRead(),p.read(),`${label}: 저장소에도 readAt 기록`);
      }
    }
  }
});

test('분할매도 선택은 storage·absorbPlanner·storePlanner·읽음 저장 중 객체 교체·앱 시작에서도 안전하다',()=>{
  const base=[sellPlan('other','111111','첫 계획'),sellPlan('stable','069500','안정 계획')];
  // 1) storage·absorbPlanner·storePlanner 객체 교체 및 삭제/중복 차단
  const p=planSyncPage({plans:plain(base)});
  p.openGo('stable','plans');p.flush();
  p.run('const beforeRef=selected()');
  p.emitStorage({...p.state(),plans:[sellPlan('stable','069500','안정 계획'),sellPlan('other','111111','첫 계획')]});
  assert.equal(p.run('selected()===beforeRef'),false,'storage로 객체 교체');
  assert.equal(p.run('selected()?.ticker'),'069500','재정렬 후에도 같은 계획 유지');
  assert.equal(p.read(),undefined);
  p.run(`localStorage.setItem(STORAGE_KEY,JSON.stringify({...state,actions:{fromTab:true}}));assertStore=storePlanner(state)`);
  assert.equal(p.run('assertStore'),true);
  p.ctx.render();
  assert.equal(p.run('selected()?.ticker'),'069500');
  assert.equal(p.read(),undefined);
  // absorbPlanner로 stable 삭제가 들어오면 other(111111)로 넘어가지 않는다.
  p.run(`localStorage.setItem(STORAGE_KEY,JSON.stringify({...state,plans:[state.plans[1]]}))`);
  assert.equal(p.run('absorbPlanner()'),true);
  p.ctx.render();
  assert.equal(p.run('selected()'),null);
  assert.equal(p.read(),undefined);
  assert.equal(p.storedRead(),undefined);

  // 2) 읽음 저장 중 다른 탭 자료와 병합돼 state.plans 객체가 교체돼도 현재 객체로 이어진다.
  const r=planSyncPage({plans:plain(base),alertTicker:'069500'});
  r.openGo('stable','plans');r.flush();
  r.run('state.alertHistory.items[0].readAt=undefined; leaveAlertCard("plan"); const beforeRead=selected()');
  r.run('localStorage.setItem(STORAGE_KEY,JSON.stringify({...state,actions:{fromOther:true}}))');
  r.ctx.renderPlans();
  assert.ok(r.read(),'069500 읽음 저장');
  assert.equal(r.run('selected()===beforeRead'),false,'읽음 저장 중 객체 교체');
  assert.equal(r.run('selected()?.ticker'),'069500');
  assert.equal(r.state().actions.fromOther,true);
  r.planButtons()[0].onclick();
  assert.equal(r.run('selected()?.ticker'),'111111','교체 뒤 그린 목록 버튼도 현재 계획을 선택한다');

  // 3) 앱 시작: 저장된 selectedPlan이 삭제·중복됐거나 미지정 복수 계획이면 자동 표시로 readAt을 만들지 않는다.
  for(const [plans,selectedPlan,expected] of [
    [[sellPlan('other','111111')], 'stable', null],
    [[sellPlan('same','111111'),sellPlan('same','069500')], 'same', null],
    [[sellPlan('other','111111'),sellPlan('stable','069500')], null, '111111'],
  ]){
    const s=planSyncPage({plans,tab:'plans',selectedPlan});
    s.ctx.openPlannerLocation(true);s.flush();
    assert.equal(s.run('selected()?.ticker??null'),expected);
    assert.equal(s.read(),undefined,'앱 시작 자동 표시만으로 readAt 금지');
    s.applyPlans(plans);
    assert.equal(s.read(),undefined,'시작 직후 늦은 동기화에서도 readAt 금지');
    s.planButtons()[0].onclick();
    assert.ok(s.read(),'직접 선택하면 readAt 생성');
  }
});

test('분할매도 푸시는 중복 ID·규칙 ID 없는 중복 종목을 보류하고, 유일 종목·직접 목록 선택·늦은 동기화 해소·정상 ID를 정확히 처리한다',()=>{
  const sameDiff=[sellPlan('same','111111','첫 계획'),sellPlan('same','069500','둘째 계획')];
  const sameTicker=[sellPlan('same','069500','A'),sellPlan('same','069500','B')];
  // 1) 다른 종목·같은 종목의 중복 ID 푸시는 이동·선택·강조·방문 보류
  for(const [label,plans] of [['다른 종목 중복 ID',sameDiff],['같은 종목 중복 ID',sameTicker]]){
    const p=planSyncPage({plans:plain(plans),tab:'buys'});
    const target={ticker:'069500',line:'분할매도 첫 매도',ruleId:'trade:plan:same:0'};
    assert.equal(p.ctx.pushAlertDestination(target),null,label);
    p.openPush(target);
    assert.equal(p.ctx.applyPendingPushAlert(),false,label);
    assert.equal(p.state().tab,'buys',`${label}: 탭 이동 보류`);
    assert.deepEqual(p.calls.focused,[],`${label}: 강조 보류`);
    assert.equal(p.read(),undefined,`${label}: readAt 미생성`);
    assert.equal(p.storedRead(),undefined);
    // 이미 분할매도 탭에 있어도 보류 푸시 중에는 방문을 차단한다.
    p.run('state.tab="plans"');p.ctx.render();p.flush();
    assert.equal(p.read(),undefined,`${label}: 같은 탭 렌더에서도 readAt 미생성`);
    assert.deepEqual(p.calls.focused,[]);
  }

  // 2) 규칙 ID 없는 유일 종목(충돌 ID 보유)은 069500만 열고 충돌 ID를 selectedPlan에 저장하지 않는다.
  const noRuleUnique=planSyncPage({plans:plain(sameDiff),tab:'buys'});
  noRuleUnique.openPush({ticker:'069500',line:'분할매도 첫 매도',ruleId:''});
  assert.equal(noRuleUnique.state().tab,'plans');
  assert.equal(noRuleUnique.run('selected()?.ticker'),'069500');
  assert.equal(noRuleUnique.state().selectedPlan,null,'충돌 ID는 저장하지 않는다');
  assert.deepEqual(noRuleUnique.calls.focused,['planMain']);
  assert.equal(noRuleUnique.read(),undefined);
  noRuleUnique.applyPlans(plain(sameDiff));
  assert.equal(noRuleUnique.run('selected()?.ticker'),'069500','동기화 후에도 069500 유지');
  assert.equal(noRuleUnique.read(),undefined);

  // 3) 규칙 ID 없는 중복 종목은 보류
  const noRuleDup=planSyncPage({plans:[sellPlan('a','069500'),sellPlan('b','069500')],tab:'buys'});
  noRuleDup.openPush({ticker:'069500',line:'분할매도 첫 매도',ruleId:''});
  assert.equal(noRuleDup.state().tab,'buys');
  assert.deepEqual(noRuleDup.calls.focused,[]);

  // 4) 직접 목록 선택: 중복 ID에서 둘째(069500) 클릭 시 069500만, 첫째(111111) 클릭 시 111111 방문·readAt 생성
  const direct=planSyncPage({plans:plain(sameDiff),tab:'plans'});
  direct.openPush({ticker:'069500',line:'분할매도 첫 매도',ruleId:'trade:plan:same:0'});
  assert.equal(direct.read(),undefined);
  direct.planButtons()[1].onclick();
  assert.equal(direct.run('selected()?.ticker'),'069500');
  assert.equal(direct.read(),undefined,'둘째 클릭으로 첫째(111111)를 방문하지 않는다');
  direct.planButtons()[0].onclick();
  assert.equal(direct.run('selected()?.ticker'),'111111');
  assert.ok(direct.read(),'첫째(111111) 직접 클릭은 보류 푸시를 해제하고 readAt을 저장한다');
  assert.equal(direct.storedRead(),direct.read());

  // 5) 늦은 동기화로 중복 ID가 해소되면 보류 중이던 푸시가 정확히 069500으로 이동한다.
  const late=planSyncPage({plans:plain(sameDiff),tab:'buys'});
  late.openPush({ticker:'069500',line:'분할매도 첫 매도',ruleId:'trade:plan:same:0'});
  assert.equal(late.state().tab,'buys');
  assert.equal(late.read(),undefined);
  late.applyPlans([sellPlan('other','111111','첫 계획'),sellPlan('same','069500','둘째 계획')]);
  late.flush();
  assert.equal(late.state().tab,'plans');
  assert.equal(late.run('selected()?.ticker'),'069500');
  assert.equal(late.state().selectedPlan,'same');
  assert.deepEqual(late.calls.focused,['planMain']);
  assert.equal(late.read(),undefined);

  // 6) 정상 명시적 ID 이동
  const normal=planSyncPage({plans:[sellPlan('other','111111'),sellPlan('stable','069500')],tab:'buys'});
  normal.openPush({ticker:'069500',line:'분할매도 첫 매도',ruleId:'trade:plan:stable:0'});
  assert.equal(normal.state().tab,'plans');
  assert.equal(normal.run('selected()?.ticker'),'069500');
  assert.equal(normal.state().selectedPlan,'stable');
  assert.deepEqual(normal.calls.focused,['planMain']);
  assert.equal(normal.read(),undefined);

  // 7) 이미 확정 선택된 111111 분할매도 탭에서 보류 푸시가 들어와도 pushAllowsAlertCardVisit이 방문을 차단한다.
  const held=planSyncPage({plans:[sellPlan('other','111111')],tab:'plans',selectedPlan:'other'});
  held.openPush({ticker:'069500',line:'분할매도 첫 매도',ruleId:'trade:plan:missing:0'});
  assert.equal(held.run('selected()?.ticker'),'111111');
  assert.equal(held.read(),undefined,'보류 푸시 중에는 기존 확정 분할매도 카드도 방문하지 않는다');
  assert.equal(held.storedRead(),undefined);
  held.planButtons()[0].onclick();
  assert.ok(held.read(),'직접 선택 시 보류 푸시가 해제되고 readAt이 기록된다');
});

test('분할매수 편입 링크와 푸시도 대상 삭제·교체·중복 ID에서 다른 종목의 readAt을 만들지 않는다',()=>{
  const mkAssets=items=>({version:1,allocation:{groups:[{id:'g1',name:'계좌1',items}]}});
  const buyItem=(id,ticker,name)=>({id,ticker,name,buyPlan:{stages:[{id:'s1',price:10000,amount:10}]}});
  // 1) 편입 링크 진입 후 늦은 자산 동기화로 삭제·중복·교체
  for(const [label,nextItems] of [
    ['삭제',[buyItem('other','111111','A')]],
    ['다른 종목 ID 중복',[buyItem('stable','111111','A'),buyItem('stable','069500','B')]],
    ['교체',[buyItem('other','222222','A'),buyItem('stable','111111','B')]],
  ]){
    const p=planSyncPage({tab:'plans',alertKind:'buy',assets:mkAssets([buyItem('other','111111','A'),buyItem('stable','069500','B')])});
    p.openGo('stable','buys');
    assert.equal(p.read(),undefined,label);
    p.ctx.assetStore.doc=mkAssets(nextItems);
    for(const fn of p.assetListeners)fn('change');
    p.flush();
    assert.deepEqual(p.calls.focused,[],`${label}: 잘못된 강조 차단`);
    assert.equal(p.read(),undefined,`${label}: 111111 readAt 생성 금지`);
    assert.equal(p.storedRead(),undefined);
    const idx=nextItems.findIndex(x=>x.ticker==='111111');
    p.buyButtons()[idx].onclick();
    assert.ok(p.read(),`${label}: 직접 선택 대조군 readAt 생성`);
  }

  // 2) 분할매수 중복 ID 푸시 보류 및 직접 목록 선택
  const dupAssets=mkAssets([buyItem('same','111111','A'),buyItem('same','069500','B')]);
  const q=planSyncPage({tab:'plans',alertKind:'buy',assets:dupAssets});
  const buyTarget={ticker:'069500',line:'분할매수 1차',ruleId:'trade:buy:same:s1'};
  assert.equal(q.ctx.pushAlertDestination(buyTarget),null);
  q.openPush(buyTarget);
  assert.equal(q.state().tab,'plans');
  assert.deepEqual(q.calls.focused,[]);
  assert.equal(q.read(),undefined);
  q.ctx.openTab('buys');
  q.buyButtons()[1].onclick();
  assert.equal(q.run('purchasePlanner.picked()?.ticker'),'069500');
  assert.equal(q.read(),undefined);
  q.buyButtons()[0].onclick();
  assert.equal(q.run('purchasePlanner.picked()?.ticker'),'111111');
  assert.ok(q.read());
});
