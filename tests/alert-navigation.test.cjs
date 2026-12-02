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
  const nodes=Object.fromEntries(['plansView','buysView','futuresView','rebuyView','planMain','rebuyMain','alertForm','alertFormError','alertsDialog','futureRebuyPanel','futureBuyCard'].map(name=>[name,node(name)]));
  nodes.alertsDialog.showModal=()=>nodes.alertsDialog.open=true;nodes.alertsDialog.close=()=>nodes.alertsDialog.open=false;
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
    purchasePlanner:{select:(id,...extra)=>calls.selectedBuys.push(extra.length?[id,...extra]:id),render:()=>calls.tabs.push('buys')},futureRebuyExpanded:false,priceData:null});
  for(const file of ['js/ma-ladder.js','js/core.js','js/assets-calc.js','js/rebuy.js','js/alerts.js','js/alert-target.js','js/push.js'])vm.runInContext(source(file),ctx);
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
  assert.equal(p.state().tab,'rebuy');assert.deepEqual(p.calls.focused,['rebuyMain']);assert.equal(p.records(),before);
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
    assert.deepEqual(p.calls.focused,['rebuyMain']);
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
  assert.deepEqual(delayed.calls.focused,['rebuyMain']);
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
  assert.equal(new URLSearchParams(new URL(plainNotice.data.url).hash.slice(7)).get('event'),'r'.repeat(64));
});
