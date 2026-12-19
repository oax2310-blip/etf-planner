const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = ['repo-security.js','gold-estimate.js','data-validation.js','price-collection.js','price-chart.js','futures-holdings.js','sync.js'].map(f=>fs.readFileSync(require('node:path').join(__dirname, '../js',f), 'utf8')).join('\n');

test('동기화의 slimPrices 결과는 검증된 금 추정가만 보관하고 없는 문서로 갱신하면 제거한다',()=>{
  const h=harness({connect:false}),at='2026-11-06T10:12:00+09:00';
  const estimate={close:81.52,at,baseDate:'2026-11-05',baseClose:80,source:'GC=F',check:'PAXG-USD',changePct:1.9,checkPct:1.9};
  h.context.raw={updatedAt:at,stocks:{GLDM:{kind:'해외',asOf:'2026-11-05',close:80,ma:{'25일선':82},estimate},
    GLD:{kind:'해외',asOf:'2026-11-05',close:80,ma:{},estimate:{...estimate,at:'bad'}}},futures:{}};
  vm.runInContext('acceptPlannerPrices({},raw,"fake-etag")',h.context);
  const read=()=>JSON.parse(h.items.get('etf-planner-prices'));
  assert.equal(read().stocks.GLDM.estimate.close,81.52);assert.equal(read().stocks.GLDM.close,80);
  assert.equal(read().stocks.GLD.estimate,undefined);
  delete h.context.raw.stocks.GLDM.estimate;
  vm.runInContext('acceptPlannerPrices({},raw,"new-etag")',h.context);
  assert.equal(read().stocks.GLDM.estimate,undefined);
});

test('플래너 시세 acceptPlannerPrices는 상태를 검증하고 상태 없는 문서로 받으면 제거한다',()=>{
  const h=harness({connect:false}),at='2026-11-06T10:12:00+09:00';
  const status={at,ran:true,computed:0,holds:{source:1},streak:1,since:at,last:{code:'source',at}};
  h.context.raw={updatedAt:at,stocks:{},futures:{},goldEstimateStatus:status};
  const accept=()=>vm.runInContext('acceptPlannerPrices({},raw,"fake-etag")',h.context);
  const read=()=>JSON.parse(h.items.get('etf-planner-prices'));
  accept();assert.deepEqual(read().goldEstimateStatus,status);
  h.context.raw.goldEstimateStatus={...status,computed:-1};accept();assert.equal(read().goldEstimateStatus,undefined);
  delete h.context.raw.goldEstimateStatus;accept();assert.equal(read().goldEstimateStatus,undefined);
});
const pricesSource = fs.readFileSync(require('node:path').join(__dirname, '../js/ma-ladder.js'), 'utf8') + '\n;\n' + fs.readFileSync(require('node:path').join(__dirname, '../js/prices.js'), 'utf8'); // 브라우저처럼 시세 채우기(prices.js)도 함께
if (!source.includes('async function syncNow(')) throw Error('동기화 구현을 찾지 못했습니다.');

const REPO = 'me/data';
const FILE = `/repos/${REPO}/contents/etf-planner-data.json`;
const PRICE_FILE = `/repos/${REPO}/contents/etf-planner-prices.json`;
const CHART_KEY = 'etf-planner-purchase-charts';
const REPO_KEY = 'etf-planner-data-repo';
const TOKEN_KEY = 'etf-planner-github-token';
const empty = () => ({plans: [], futures: {positions: []}, actions: {}});
const snap = value => JSON.stringify({plans: value.plans, futures: value.futures, actions: value.actions});
const splitRecord=extra=>({id:'example-split',ticker:'TEST',from:1,to:3,exDate:'2026-02-03',appliedAt:'2026-02-03T01:02:03.000Z',planner:true,assets:false,...extra});
const detectedSplit=()=>({id:'TEST:2026-11-05:1:3',ticker:'TEST',from:1,to:3,kind:'split',exDate:'2026-11-05',basisThrough:'2026-11-04',detectedAt:'2026-11-05T12:00:00Z'});
const b64 = text => Buffer.from(text, 'utf8').toString('base64').replace(/(.{60})/g, '$1\n');

// 가짜 GitHub API: 파일 sha가 다르면 409로 거절한다(실제 GitHub과 같은 동시 저장 보호).
// 시세 파일(prices)은 있으면 ETag와 함께 돌려주고, 같은 ETag로 물으면 304. priceStatus를 주면 시세 파일 요청만 그 상태로 실패.
function harness({local = empty(), remote = null, base = '', hadStoredState = true, stored = {}, connect = true, isPrivate = true, failStatus = 0, prices = null, priceStatus = 0, includeHistory = false, historyEvents = [], fetcher = null, timeout = AbortSignal.timeout, allocation = null, assetRecord = null, realLeave = false, items: sharedItems = null, server: sharedServer = null} = {}) {
  const items = sharedItems || new Map(Object.entries(stored)); // items·server를 넘기면 같은 브라우저의 다른 페이지처럼 기기 기록·저장소를 함께 쓴다
  if (connect) {
    items.set('etf-planner-data-repo', REPO);
    items.set('etf-planner-github-token', 'test-token');
    items.set('etf-planner-collection-request-token','fake-issues-token');
    items.set('etf-planner-collection-data-repo',REPO);
    if (base) items.set('etf-planner-sync-base:' + REPO, base);
  }
  const elements = new Map(), intervals = [], windowOn = {}, storageErrors = [], leave=[];
  let version = 1;
  const server = sharedServer || {file: remote ? {sha: 'sha-1', text: JSON.stringify(remote, null, 2)} : null, writes: 0, requests: 0, auth: [], puts: [], beforePut: null,
    prices: prices && {etag: '"p1"', text: JSON.stringify(prices)}, priceStatus, priceAsks: [], dispatches: [], requestId: '',assetRecord};
  const element = name => {
    if (!elements.has(name)) elements.set(name, {textContent: '', value: '', placeholder: '', hidden: false, click(){return this.onclick?.();},showModal() { this.open = true; }, close() { this.open = false; if (this.onclose) this.onclose(); }, replaceChildren(...children) { this.children = children; }});
    return elements.get(name);
  };
  const reply = (status, body, headers = {}) => ({ok: status >= 200 && status < 300, status, headers: {get: name => headers[name.toLowerCase()] ?? null}, async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); }});
  const context = vm.createContext({
    pageLeave:{register:handler=>leave.push(handler)},
    navigator:{onLine:true}, state: structuredClone(local), STORAGE_KEY: 'test-state', hadStoredState,
    localStorage: {getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)), removeItem: key => items.delete(key)},
    $: element, $$:()=>[], esc:value=>String(value??""), document: {on: {}, addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }, hidden: false, createElement: () => ({children: [], append(...c) { this.children.push(...c); }})},
    console:{error:error=>storageErrors.push(error)},Date, URLSearchParams, JSON, TextEncoder, TextDecoder, Uint8Array, String, btoa, atob, AbortController,AbortSignal:{timeout},crypto:require('node:crypto').webcrypto,
    setTimeout: (fn,ms) => {if(ms===5000)queueMicrotask(fn);return 1;}, clearTimeout() {}, setInterval:fn=>intervals.push(fn), addEventListener:(type,fn)=>(windowOn[type]??=[]).push(fn),
    normalize() {}, render() {}, id: () => 'test-id', confirm: () => false,
    async fetch(url, options = {}) {
      server.requests++; server.auth.push(options.headers?.Authorization);
      assert.equal(options.cache, 'no-store', '캐시된 응답을 쓰면 다른 기기 변경을 놓친다');
      if (failStatus) return reply(failStatus, {message: 'fail'});
      const path = new URL(url).pathname;
      if(path==='/repos/oax2310-blip/etf-planner-data/issues'){
        assert.equal(options.method,'POST');const body=JSON.parse(options.body);server.dispatches.push(body);server.requestId=JSON.parse(body.body).request_id;
        return reply(201,{number:123});
      }
      if(path==='/repos/oax2310-blip/etf-planner-data/issues/123')return reply(200,{state:'open'});
      if (path === `/repos/${REPO}`) return reply(200, {private: isPrivate});
      if(assetRecord&&path===`/repos/${REPO}/contents/etf-planner-assets.json`){
        assert.equal(options.method??'GET','GET');
        return reply(200,{sha:'fixture-asset',encoding:'base64',content:b64(JSON.stringify(server.assetRecord))});
      }
      if (includeHistory && path === `/repos/${REPO}/contents/etf-planner-alert-state.json`) return reply(200, {history:historyEvents});
      if (path === PRICE_FILE) {
        assert.equal(options.method ?? 'GET', 'GET', '시세 파일은 읽기만 한다');
        server.priceAsks.push(options.headers?.['If-None-Match'] ?? null);
        if (server.priceStatus) return reply(server.priceStatus, {message: 'fail'});
        if (!server.prices) return reply(404, {message: 'Not Found'});
        if (options.headers?.['If-None-Match'] === server.prices.etag) return reply(304, '');
        const doc=JSON.parse(server.prices.text);
        return reply(200, server.requestId?{...doc,collectionRequests:[{id:server.requestId,failed:false}]}:doc, {etag: server.prices.etag});
      }
      if (path !== FILE) throw Error(`예상하지 못한 요청: ${url}`);
      if (options.method === 'PUT') {
        if (server.beforePut) { const hook = server.beforePut; server.beforePut = null; hook(); }
        const body = JSON.parse(options.body);
        server.puts.push(body);
        if ((server.file && body.sha !== server.file.sha) || (!server.file && body.sha)) return reply(409, {message: 'sha mismatch'});
        server.file = {sha: `sha-${++version}`, text: Buffer.from(body.content, 'base64').toString('utf8')};
        server.writes++;
        return reply(server.writes === 1 && !body.sha ? 201 : 200, {content: {sha: server.file.sha}});
      }
      if (!server.file) return reply(404, {message: 'Not Found'});
      return reply(200, {sha: server.file.sha, encoding: 'base64', content: b64(server.file.text)});
    }
  });
  if(allocation)context.assetStore={doc:{allocation},prices:JSON.parse(items.get('test-asset-etag')||'null'),acceptPrices(cfg,doc,etag){
    this.prices=doc?{repo:cfg.repo,etag,scheduledCollectionAt:context.priceScheduleStamp(doc.scheduledCollectionAt),collectionSkips:context.priceCollectionSkips(doc.collectionSkips),collectionSkipsAt:null,usdCalendarDisputedDays:doc.usdCalendarDisputedDays??[],usdCalendarEvidenceAt:{}}:null;items.set('test-asset-etag',JSON.stringify(this.prices));
  }};
  if(fetcher){const request=context.fetch;context.fetch=(url,options)=>fetcher(url,options,request);}
  if(includeHistory)for(const name of ['alert-history-store.js','alert-history.js'])vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../js',name),'utf8'),context);
  vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../js/split-auto.js'),'utf8'),context);
  if(realLeave)vm.runInContext(fs.readFileSync(require("node:path").join(__dirname,"../js/page-leave.js"),"utf8"),context);
  vm.runInContext(source, context);
  vm.runInContext(pricesSource, context);
  vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '../js/assets-calc.js'), 'utf8'), context); // 충돌 자동 병합(mergeThreeWay)
  if(assetRecord)vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../js/assets-store.js'),'utf8'),context);
  vm.runInContext('var restored = startSync();', context); // js/start.js처럼 모든 파일을 불러온 뒤 시작
  const remoteData = () => server.file && JSON.parse(server.file.text);
  const fire = (type, event = {}) => (windowOn[type] || []).forEach(fn => fn(event));
  return {context, server, items, elements, intervals, storageErrors, remoteData, fire, leave, restored: () => vm.runInContext('restored', context), run: () => vm.runInContext('syncNow()', context), status: () => element('syncStatus').textContent};
}
test('save는 기기 저장 예외를 알리고 메모리 입력·동기화 예약·이름표 갱신을 유지하며 다음 저장 성공 때 회복한다',async()=>{
  const local={...empty(),plans:[{id:'fake-plan',note:'이전 가상 메모'}]},raw=JSON.stringify(local);
  const h=harness({local,remote:local,base:snap(local),stored:{'test-state':raw}});await h.restored();
  const write=h.context.localStorage.setItem,error=new DOMException('synthetic quota exceeded','QuotaExceededError');
  let remembered=0,scheduled=0;
  h.context.stockNames={remember:()=>remembered++};h.context.setTimeout=()=>{scheduled++;return 1;};
  h.context.localStorage.setItem=(key,value)=>{if(key==='test-state')throw error;return write(key,value);};
  const state=h.context.state;state.plans[0].note='방금 쓴 가상 메모';
  assert.doesNotThrow(()=>vm.runInContext('save()',h.context));
  assert.equal(h.context.state,state);assert.equal(h.context.state.plans[0].note,'방금 쓴 가상 메모');assert.equal(h.items.get('test-state'),raw);
  assert.equal(vm.runInContext('sync.localFailed',h.context),true);assert.equal(h.storageErrors[0],error);
  assert.equal(h.elements.get('localSaveWarning').hidden,false);assert.equal(h.elements.get('plannerLocalSaveWarning').hidden,false);
  assert.equal(scheduled,1);assert.equal(remembered,1);
  assert.throws(()=>vm.runInContext('storePlanner({...state,plans:[]})',h.context),{name:'QuotaExceededError'});
  assert.equal(h.context.state,state);
  h.context.localStorage.setItem=write;vm.runInContext('save()',h.context);
  assert.equal(vm.runInContext('sync.localFailed',h.context),false);assert.equal(JSON.parse(h.items.get('test-state')).plans[0].note,'방금 쓴 가상 메모');
  assert.equal(h.elements.get('localSaveWarning').hidden,true);
  assert.doesNotMatch(h.items.get('test-state'),/localFailed/);
});
test('플래너·자산 경고는 각각 표시하고 두 실패가 겹치면 두 줄과 기존 백업 버튼을 유지한다',async()=>{
  const h=harness({connect:false});await h.restored();assert.equal(h.elements.get('localSaveWarning').hidden,true);
  h.context.assetStore={localSaveFailed:true};h.context.renderLocalSaveWarning();
  assert.equal(h.elements.get('localSaveWarning').hidden,false);assert.equal(h.elements.get('plannerLocalSaveWarning').hidden,true);assert.equal(h.elements.get('assetLocalSaveWarning').hidden,false);
  h.context.setLocalSaveFailed(true);
  assert.equal(h.elements.get('plannerLocalSaveWarning').hidden,false);assert.equal(h.elements.get('assetLocalSaveWarning').hidden,false);
  assert.equal(h.elements.get('plannerLocalSaveMessage').textContent,'이 기기 브라우저에 기록을 저장하지 못했습니다(저장 공간 부족 등). 페이지를 닫기 전에 JSON 백업을 받아 두세요.');
  assert.equal(h.elements.get('assetLocalSaveMessage').textContent,'분할매수·자산 기록을 이 기기 브라우저에 저장하지 못했습니다. JSON 백업을 받아 두세요.');
  assert.equal(h.elements.get('plannerLocalSaveExport').textContent,'JSON 백업');assert.equal(h.elements.get('assetLocalSaveExport').textContent,'분할매수·자산 JSON 백업');
  let plannerExports=0,assetExports=0;h.elements.get('exportBtn').onclick=()=>plannerExports++;h.elements.set('purchaseExport',{click:()=>assetExports++});
  h.elements.get('plannerLocalSaveExport').click();h.elements.get('assetLocalSaveExport').click();assert.equal(plannerExports,1);assert.equal(assetExports,1);
  vm.runInContext('save()',h.context);assert.equal(h.elements.get('plannerLocalSaveWarning').hidden,true);assert.equal(h.elements.get('localSaveWarning').hidden,false);
  h.context.assetStore.localSaveFailed=false;h.context.renderLocalSaveWarning();assert.equal(h.elements.get('localSaveWarning').hidden,true);
});
test('기기에 이미 있는 자산으로 원복하면 플래너의 경고와 독립적으로 자산 백업 조언을 거둔다',async()=>{
  const h=harness({connect:false});await h.restored();
  h.context.assetStore={localSaveFailed:true,localBackupNeeded:true};
  const visible=id=>!h.elements.get(id).hidden;
  for(const [planner,asset] of [[false,true],[false,false],[true,true],[true,false]]){
    h.context.assetStore.localBackupNeeded=asset;
    h.context.setLocalSaveFailed(planner);
    assert.equal(visible('assetLocalSaveWarning'),asset);
    assert.equal(visible('plannerLocalSaveWarning'),planner);
    assert.equal(visible('localSaveWarning'),asset||planner);
    assert.equal(h.context.assetStore.localSaveFailed,true);
  }
});
const waitFor = async (check) => { for (let i = 0; i < 200 && !check(); i++) await Promise.resolve(); };
const timeoutMessage='GitHub 응답이 늦어 동기화를 멈췄습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.';
const abortPending=signal=>new Promise((resolve,reject)=>{
  if(signal.aborted)reject(signal.reason);
  else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
});
function githubClock(){
  const requests=[];
  return {requests,timeout(ms){const controller=new AbortController();requests.push({ms,controller});return controller.signal;},
    expire(signal){const request=requests.find(r=>r.controller.signal===signal);assert.equal(request?.ms,30000);request.controller.abort(new DOMException('synthetic request details','TimeoutError'));}};
}

test('끝나지 않는 GitHub 요청은 30초 제한으로 busy와 시세 버튼 잠금을 풀고 다음 자동 동기화를 허용한다',async()=>{
  const clock=githubClock();let signal,held=true;
  const h=harness({timeout:clock.timeout,fetcher:(url,options,next)=>{
    if(held){signal=options.signal;return abortPending(signal);}
    return next(url,options);
  }});
  assert.equal(vm.runInContext('sync.busy',h.context),true);
  for(const id of ['refreshPricesBtn','refreshPricesDialogBtn'])assert.equal(h.elements.get(id).disabled,true);
  clock.expire(signal);await h.restored();
  assert.equal(h.status(),'이 기기 저장됨 · '+timeoutMessage);
  assert.equal(vm.runInContext('sync.busy',h.context),false);
  for(const id of ['refreshPricesBtn','refreshPricesDialogBtn'])assert.equal(h.elements.get(id).disabled,false);
  held=false;h.intervals[0]();await waitFor(()=>!vm.runInContext('sync.busy',h.context));
  assert.match(h.status(),/^동기화 완료/);assert.equal(h.server.writes,1);
});

test('GitHub TypeError는 원문 대신 네트워크 안내를 표시하고 수동 재동기화를 허용한다',async()=>{
  let offline=true;
  const h=harness({fetcher:(url,options,next)=>{if(offline)throw new TypeError('synthetic token/repository details');return next(url,options);}});
  await h.restored();
  assert.equal(h.status(),'이 기기 저장됨 · 네트워크 연결을 확인해 주세요.');
  assert.equal(vm.runInContext('sync.busy',h.context),false);
  offline=false;await h.elements.get('syncNow').onclick();await waitFor(()=>!vm.runInContext('sync.busy',h.context));
  assert.match(h.status(),/^동기화 완료/);
});

for(const method of ['json','text'])test(`GitHub ${method} 본문을 읽는 동안에도 제한 신호와 시간 초과 안내를 유지한다`,async()=>{
  const clock=githubClock();let signal,reading=false;
  const h=harness({remote:empty(),timeout:clock.timeout,fetcher:async(url,options,next)=>{
    const response=await next(url,options),path=new URL(url).pathname;
    if(method==='json'&&path===`/repos/${REPO}`){response.json=()=>{reading=true;signal=options.signal;return abortPending(signal);};}
    if(method==='text'&&path===FILE){
      if(options.headers.Accept==='application/vnd.github.raw+json')response.text=()=>{reading=true;signal=options.signal;return abortPending(signal);};
      else response.json=async()=>({sha:'sha-1'});
    }
    return response;
  }});
  await waitFor(()=>reading);assert.equal(reading,true);assert.equal(vm.runInContext('sync.busy',h.context),true);
  clock.expire(signal);await h.restored();
  assert.equal(h.status(),'이 기기 저장됨 · '+timeoutMessage);
  assert.equal(vm.runInContext('sync.busy',h.context),false);assert.equal(h.server.writes,0);
});

test('시세 text 본문의 시간 초과를 JSON 형식 오류로 바꾸지 않고 기록 동기화와 버튼 잠금을 마친다',async()=>{
  const clock=githubClock(),h=harness({remote:empty(),timeout:clock.timeout});await h.restored();
  const fetch=h.context.fetch;let signal;
  h.context.fetch=async(url,options)=>{
    const response=await fetch(url,options);
    if(new URL(url).pathname===PRICE_FILE){response.status=200;response.ok=true;response.text=()=>{signal=options.signal;return abortPending(signal);};}
    return response;
  };
  const work=h.run();await waitFor(()=>!!signal);assert.ok(signal);clock.expire(signal);await work;
  assert.equal(h.elements.get('priceStatus').textContent,'시세 확인 실패 · '+timeoutMessage);
  assert.match(h.status(),/^동기화 완료/);assert.equal(vm.runInContext('sync.busy',h.context),false);
  assert.equal(h.elements.get('refreshPricesBtn').disabled,false);
});

test('gh는 호출자 신호와 헤더를 보존하고 AbortError를 같은 시간 초과 안내로 바꾼다',async()=>{
  const clock=githubClock(),h=harness({timeout:clock.timeout});await h.restored();
  const controller=new AbortController(),before=clock.requests.length;let captured;
  h.context.callerSignal=controller.signal;h.context.fetch=(url,options)=>{captured=options;return abortPending(options.signal);};
  const request=vm.runInContext('gh("/repos/"+sync.repo,{signal:callerSignal,headers:{Accept:"application/vnd.github.raw+json","If-None-Match":"synthetic-etag"}})',h.context);
  assert.equal(captured.signal,controller.signal);assert.equal(clock.requests.length,before);
  assert.equal(captured.cache,'no-store');assert.equal(captured.redirect,undefined);
  assert.equal(captured.headers.Accept,'application/vnd.github.raw+json');assert.equal(captured.headers['If-None-Match'],'synthetic-etag');
  assert.equal(captured.headers['X-GitHub-Api-Version'],'2022-11-28');assert.equal(captured.headers.Authorization,'Bearer test-token');
  controller.abort(new DOMException('synthetic request details','AbortError'));
  await assert.rejects(request,{message:timeoutMessage});
});

for(const status of [409,422])test(`PUT 반영 후 시간 초과가 나도 다음 동기화의 SHA 충돌(${status}) 경로로 회복한다`,async()=>{
  const clock=githubClock(),old=empty(),local={...empty(),plans:[{id:'mine'}]};let signal,held=true;
  const h=harness({local,remote:old,base:snap(old),timeout:clock.timeout,fetcher:async(url,options,next)=>{
    const response=await next(url,options);
    if(options.method==='PUT'&&held&&response.ok){held=false;signal=options.signal;return abortPending(signal);}
    if(response.status===409)return {...response,status};
    return response;
  }});
  await waitFor(()=>!!signal);assert.ok(signal);assert.equal(h.server.writes,1);assert.deepEqual(h.remoteData().plans,local.plans);
  clock.expire(signal);await h.restored();
  assert.equal(h.status(),'이 기기 저장됨 · '+timeoutMessage);assert.equal(vm.runInContext('sync.busy',h.context),false);
  assert.equal(h.items.get('etf-planner-sync-base:'+REPO),snap(old),'성공 응답을 받기 전에는 동기화 기준을 올리지 않는다');
  h.context.state.plans.push({id:'mine-next'});
  h.server.beforePut=()=>{h.server.file={sha:'sha-concurrent',text:JSON.stringify({...empty(),plans:[{id:'mine'},{id:'concurrent'}]})};};
  await h.run();
  assert.match(h.status(),/다른 기기 저장 확인/);assert.equal(vm.runInContext('sync.again',h.context),true);assert.equal(vm.runInContext('sync.busy',h.context),false);
  await h.run();
  assert.match(h.status(),/^동기화 완료/);assert.equal(h.server.writes,2);
  assert.deepEqual(h.remoteData().plans.map(p=>p.id).sort(),['concurrent','mine','mine-next']);
  assert.equal(h.items.get('etf-planner-sync-base:'+REPO),vm.runInContext('dataSnapshot()',h.context));
});

test('악성·잘못된 백업은 현재 기록·복구본·원격 저장을 변경하기 전에 거부한다',async()=>{
  const local={...empty(),plans:[{id:'original',stages:2,note:'보존할 가상 메모'}]};
  for(const bad of [
    {...empty(),plans:[{stages:'<img src=x onerror="synthetic()">'}]},
    {...empty(),plans:[{stages:2,holdings:'not-a-list'}]},
    {...empty(),futures:{positions:[null]}},
    JSON.parse('{"plans":[],"futures":{},"__proto__":{"polluted":true}}')
  ]){
    const h=harness({local,connect:false,stored:{'test-state':JSON.stringify(local),'etf-planner-sync-recovery':'existing recovery'}});
    const alerts=[];h.context.alert=message=>alerts.push(message);const before=[...h.items];
    const file={files:[{text:async()=>JSON.stringify(bad)}],value:'synthetic.json'};
    await h.elements.get('importInput').onchange({target:file});
    assert.deepEqual(h.context.state,local);assert.deepEqual([...h.items],before);assert.equal(h.server.writes,0);
    assert.match(alerts[0],/복원 실패/);assert.equal(file.value,'');
  }
});

test('정상 옛 백업을 가져오고 저장·동기화·내려받기·재복원해도 선택 필드와 체결을 보존한다',async()=>{
  const incoming={...empty(),plans:[{id:'legacy',stages:'2',checked:[true,false],holdings:[{name:'예시',shares:4}],note:'문자 < > & 메모',fills:{0:{plannedQty:2,qty:2,price:100}}}],rebuy:{items:[{id:'r',stages:[{name:'25분봉',price:100}],cuts:[null]}]}};
  const h=harness({connect:false});h.context.alert=()=>{};h.context.confirm=()=>true;
  const restore=async value=>h.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(value)}],value:'backup.json'}});
  await restore(incoming);assert.deepEqual(JSON.parse(h.items.get('test-state')),incoming);
  let downloaded;h.context.downloadJson=value=>{downloaded=JSON.parse(JSON.stringify(value));};h.elements.get('exportBtn').onclick();
  delete downloaded.exportedAt;assert.deepEqual(downloaded,incoming);
  h.items.set('etf-planner-data-repo',REPO);h.items.set('etf-planner-github-token','test-token');h.context.loadConfig();await h.run();
  assert.deepEqual(h.remoteData(),incoming);await restore(downloaded);assert.deepEqual(JSON.parse(h.items.get('test-state')),incoming);
});

test('JSON 복원은 백업 시각·계획 수를 보여 주고 확인해야 바꾸며, 바꾸기 전 기록을 복구본 목록에 남긴다',async()=>{
  const local={...empty(),plans:[{id:'now',stages:2},{id:'now2',stages:2}]},backup={...empty(),plans:[{id:'old',stages:2}],exportedAt:'2026-09-01T05:20:00Z'};
  const h=harness({local,connect:false,stored:{'test-state':JSON.stringify(local)}}),asked=[],alerts=[];h.context.alert=m=>alerts.push(m);
  const restore=async(value,answer)=>{h.context.confirm=m=>{asked.push(m);return answer;};await h.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(value)}],value:'backup.json'}});};
  await restore(backup,false);
  assert.match(asked[0],/백업 파일: 2026\. 9\. 1\..* 백업 · 계획 1개 · 달러선물 0개 월물/);assert.match(asked[0],/지금 기록: 계획 2개/);
  assert.deepEqual(h.context.state,local);assert.equal(h.items.get('etf-planner-sync-recovery'),undefined,'취소하면 아무것도 바꾸지 않는다');assert.equal(alerts.length,0);
  await restore(backup,true);
  assert.deepEqual(JSON.parse(h.items.get('test-state')).plans,backup.plans);assert.equal(JSON.parse(h.items.get('test-state')).exportedAt,undefined,'백업 시각은 기록에 넣지 않는다');
  const kept=JSON.parse(h.items.get('etf-planner-sync-recovery'));
  assert.equal(kept.length,1);assert.deepEqual(kept[0].plans,local.plans);assert.equal(kept[0].recoveryReason,'JSON 복원 전 이 기기 기록');
  // 받은 복구본은 그대로 다시 복원할 수 있다
  await restore(kept[0],true);assert.deepEqual(JSON.parse(h.items.get('test-state')).plans,local.plans);
  assert.equal(JSON.parse(h.items.get('test-state')).recoveryReason,undefined);
});

test('복구본은 최근 5개까지 목록으로 남기고 옛 한 개 형식도 이어 받으며, 항목마다 내려받을 수 있다',async()=>{
  const old={...empty(),plans:[{id:'legacy-recovery'}],recoveryReason:'옛 복구본',exportedAt:'2026-10-01T00:00:00Z'};
  const h=harness({connect:false,stored:{'etf-planner-sync-recovery':JSON.stringify(old)}});
  const box=h.elements.get('syncRecoveryList');assert.equal(box.hidden,false);assert.equal(box.children.length,2,'제목 + 옛 복구본 1개');
  for(let i=0;i<6;i++)h.context.backupRecord(JSON.stringify({...empty(),plans:[{id:'r'+i}]}),'시험 보관');
  const list=JSON.parse(h.items.get('etf-planner-sync-recovery'));
  assert.deepEqual(list.map(r=>r.plans[0].id),['r1','r2','r3','r4','r5'],'오래된 것부터 지운다');
  assert.equal(box.children.length,6);assert.match(box.children[1].textContent,/시험 보관 · 계획 1개/);
  let downloaded;h.context.downloadJson=v=>{downloaded=v;};box.children[1].children[0].onclick();assert.equal(downloaded.plans[0].id,'r5','맨 위가 최근 것');
  // 저장 공간이 모자라면 오래된 복구본을 줄여서라도 남기고, 하나도 못 남기면 예외(덮어쓰기 중단)
  const setItem=h.context.localStorage.setItem;h.context.localStorage.setItem=(k,v)=>{if(k==='etf-planner-sync-recovery'&&JSON.parse(v).length>2)throw Error('full');setItem(k,v);};
  h.context.backupRecord(JSON.stringify({...empty(),plans:[{id:'r6'}]}),'시험 보관');
  assert.deepEqual(JSON.parse(h.items.get('etf-planner-sync-recovery')).map(r=>r.plans[0].id),['r5','r6']);
  h.context.localStorage.setItem=()=>{throw Error('full');};
  assert.throws(()=>h.context.backupRecord(JSON.stringify(empty()),'시험 보관'),/full/);
});

test('잘못된 원격 JSON은 이 기기의 기록·동기화 기준·원격 기록을 보존하고 오류를 표시한다',async()=>{
  const local={...empty(),plans:[{id:'local',stages:2}]};
  const remote={...empty(),plans:[{id:'malicious',stages:'<img src=x onerror="synthetic()">'}]};
  const h=harness({local,remote,base:snap(local),stored:{'test-state':JSON.stringify(local)}});await h.restored();
  assert.equal(h.server.writes,0);assert.deepEqual(h.context.state,local);assert.equal(h.items.get('test-state'),JSON.stringify(local));
  assert.equal(h.items.get('etf-planner-sync-base:'+REPO),snap(local));assert.deepEqual(h.remoteData(),remote);
  assert.match(h.status(),/기록 형식/);
  assert.throws(()=>h.context.applyRemote(JSON.stringify(remote)),/기록 형식/);assert.deepEqual(h.context.state,local);
});

test('백업 복원·원격 적용 중 브라우저 저장이 실패하면 메모리의 기존 기록도 유지한다',async()=>{
  const local={...empty(),plans:[{id:'original',stages:2}]},incoming={...empty(),plans:[{id:'new',stages:2}]};
  const h=harness({local,connect:false,stored:{'test-state':JSON.stringify(local)}}),before=[...h.items];
  h.context.localStorage.setItem=()=>{throw Error('synthetic storage full');};h.context.alert=()=>{};h.context.confirm=()=>true;
  await h.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(incoming)}],value:'backup.json'}});
  assert.deepEqual(h.context.state,local);assert.deepEqual([...h.items],before);
  assert.throws(()=>h.context.applyRemote(JSON.stringify(incoming)),/synthetic storage full/);
  assert.deepEqual(h.context.state,local);assert.deepEqual([...h.items],before);
});

const historyEvent = (eventId,extra={}) => ({eventId,ticker:'TEST',line:'분할매수 2차',ruleId:'trade:buy:one:round',name:'예제 ETF',price:101,ma:100,currency:'USD',condition:'up',trigger:'reach',occurredAt:'2026-10-14T01:00:00Z',observedAt:'2026-10-14T00:59:59Z',...extra});
test('새 발송 이력은 기존 비공개 플래너 파일과 JSON 백업·복원으로 왕복한다',async()=>{
  const local=empty(),h=harness({local,remote:local,base:snap(local),includeHistory:true,historyEvents:[historyEvent('new')]});
  await h.restored();assert.equal(h.remoteData().alertHistory.items[0].id,'new');assert.equal(h.remoteData().alertHistory.items[0].price,101);
  const saved=JSON.parse(h.items.get('test-state'));assert.deepEqual(saved.alertHistory,h.remoteData().alertHistory);assert.deepEqual(h.remoteData().plans,[]);
  h.context.markAlertHistoryRead('new');await h.run();assert.ok(h.remoteData().alertHistory.items[0].readAt);
  const file={files:[{text:async()=>JSON.stringify(h.remoteData())}],value:'backup.json'};
  h.context.alert=()=>{};await h.elements.get('importInput').onchange({target:file});assert.equal(file.value,'');assert.equal(h.context.state.alertHistory.items[0].id,'new');
});
test('기기별 읽음·삭제·새 알림만 달라도 거래 충돌 없이 병합하고 삭제 이력은 재발송 파일에서 살리지 않는다',async()=>{
  const local={...empty(),alertHistory:{items:[{...historyEvent('one'),id:'one',readAt:'2026-10-14T02:00:00Z'}],deletedIds:['deleted']}},remote={...empty(),alertHistory:{items:[{...historyEvent('two'),id:'two'},{...historyEvent('deleted'),id:'deleted'}],deletedIds:[]}};
  const h=harness({local,remote,base:snap(empty()),includeHistory:true,historyEvents:[historyEvent('deleted')]});await h.restored();
  assert.equal(vm.runInContext("sync.blocked",h.context),false);assert.deepEqual(h.remoteData().alertHistory.items.map(item=>item.id).sort(),['one','two']);assert.ok(h.remoteData().alertHistory.items.find(item=>item.id==='one').readAt);
  assert.deepEqual(h.remoteData().alertHistory.deletedIds,['deleted']);
});
test('알림 클릭이 먼저 도착해도 원격 플래너 파일에서 복원되는 내역을 읽음으로 유지한다',async()=>{
  const remote={...empty(),alertHistory:{items:[{...historyEvent('remote'),id:'remote'}],deletedIds:[]}},h=harness({remote,includeHistory:true,hadStoredState:false});
  h.context.noteAlertHistoryRead('remote');await h.restored();assert.ok(h.context.state.alertHistory.items[0].readAt);assert.ok(h.remoteData().alertHistory.items[0].readAt);
});

test('알림 조건과 휴대폰 구독을 다른 기기에서 손실 없이 가져온다', async () => {
  const local=empty(), remote={...empty(),alerts:{rules:[{id:'rule-1',ticker:'AAA',period:60,unit:'일선',tolerancePct:0.5,enabled:true}],subscriptions:[{id:'device-1',subscription:{endpoint:'https://fcm.googleapis.com/test-only',keys:{p256dh:'fake-public-key',auth:'fake-auth'}}}]}};
  const h=harness({local,remote,base:snap(local)});
  await h.restored();
  assert.deepEqual(JSON.parse(h.items.get('test-state')).alerts,remote.alerts);
  assert.deepEqual(JSON.parse(vm.runInContext('dataSnapshot()',h.context)).alerts,remote.alerts);
  assert.equal(h.server.writes,0);
});

test('알림을 설정한 기기는 새 빈 기기로 취급하지 않는다', async () => {
  const alerts={rules:[{id:'alert-1',ticker:'AAA',period:20,unit:'주선',tolerancePct:0.5,enabled:true}]};
  const h=harness({local:{...empty(),alerts}});
  await h.restored();
  assert.deepEqual(h.remoteData().alerts,alerts);
  assert.equal(vm.runInContext('isBlank(dataSnapshot())',h.context),false);
});

test('시세를 기다리는 달러선물 자동 매수 설정도 빈 기기로 보지 않고 다른 기기로 보낸다', async () => {
  const local=empty();local.futures.buyPlan={startLine:'32일선',endPrice:1380,contracts:7,units:['선','일선','개월선']};
  const h=harness({local});await h.restored();
  assert.equal(vm.runInContext('isBlank(dataSnapshot())',h.context),false);
  assert.deepEqual(h.remoteData().futures.buyPlan,local.futures.buyPlan);
  const other=harness({remote:h.remoteData(),hadStoredState:false});await other.restored();
  assert.deepEqual(JSON.parse(other.items.get('test-state')).futures.buyPlan,local.futures.buyPlan);
});

test('달러 손절·재매수만 설정한 기기도 빈 기기로 보지 않고 체결 기록을 다른 기기로 보낸다', async () => {
  const local=empty();local.futures.rebuy={lowPrice:1400,floorPrice:1300,contracts:20,cuts:[{contracts:3,price:1399.7,targetPrice:1400}],stages:[{name:'25분봉',price:0,done:true,contracts:1,execPrice:1399.8}],notify:{buys:true}};
  const h=harness({local});await h.restored();
  assert.equal(vm.runInContext('isBlank(dataSnapshot())',h.context),false);
  assert.deepEqual(h.remoteData().futures.rebuy,local.futures.rebuy);
  const other=harness({remote:h.remoteData(),hadStoredState:false});await other.restored();
  assert.deepEqual(JSON.parse(other.items.get('test-state')).futures.rebuy,local.futures.rebuy);
});

test('달러선물 회차별 알림 선택과 미입력 회차를 다른 기기에 그대로 보낸다', async () => {
  const local=empty();local.futures.levels=[{days:25,price:1400,contracts:3,notify:true,tranches:[
    {slot:0,completed:false,notify:false},{slot:1,completed:false,notify:true},{slot:2,completed:false},
  ]}];
  const h=harness({local});await h.restored();
  assert.deepEqual(h.remoteData().futures.levels,local.futures.levels);
  const other=harness({remote:h.remoteData(),hadStoredState:false});await other.restored();
  assert.deepEqual(JSON.parse(other.items.get('test-state')).futures.levels,local.futures.levels);
});

test('기존 기기에서 처음 연결하면 현재 기록을 저장소에 올린다', async () => {
  const local = {plans: [{id: 'abc'}], futures: {positions: []}, actions: {}};
  const h = harness({local});
  await h.restored();
  assert.equal(h.server.writes, 1, h.status());
  assert.deepEqual(h.remoteData(), local);
  assert.equal(h.server.puts[0].sha, undefined);
  assert.match(h.status(), /동기화 완료/);
});

test('페이지를 열면 버튼 없이 다른 기기에서 바꾼 기록을 가져온다', async () => {
  const local = empty();
  const remote = {plans: [{id: 'other-device'}], futures: {positions: []}, actions: {}};
  const h = harness({local, remote, base: snap(local)});
  await h.restored();
  assert.equal(h.server.writes, 0);
  assert.deepEqual(JSON.parse(h.items.get('test-state')).plans, remote.plans);
  assert.ok(h.server.auth.every(a => a === 'Bearer test-token'));
});

test('아무것도 입력하지 않은 새 기기는 묻지 않고 저장소 기록을 가져온다', async () => {
  const remote = {plans: [{id: 'saved'}], futures: {positions: []}, actions: {}};
  const h = harness({remote});
  await h.restored();
  assert.equal(h.server.writes, 0);
  assert.equal(h.elements.get('conflictDialog')?.open, undefined);
  assert.deepEqual(JSON.parse(h.items.get('test-state')).plans, remote.plans);
});

test('저장소가 그대로인 동안 이 기기 수정만 현재 sha로 올린다', async () => {
  const old = empty();
  const local = {plans: [{id: 'buy'}], futures: {positions: []}, actions: {}};
  const h = harness({local, remote: old, base: snap(old)});
  await h.restored();
  assert.equal(h.server.writes, 1);
  assert.equal(h.server.puts[0].sha, 'sha-1');
  assert.deepEqual(h.remoteData().plans, local.plans);
});

test('양쪽이 같은 칸을 다르게 바꾸면 겹친 곳과 함께 묻고, 나중에 결정하면 어느 쪽도 덮어쓰지 않는다', async () => {
  const old = {plans: [{id: 'p', note: '처음'}], futures: {positions: []}, actions: {}};
  const local = {plans: [{id: 'p', note: '이 기기'}], futures: {positions: []}, actions: {}};
  const remote = {plans: [{id: 'p', note: '저장소'}], futures: {positions: []}, actions: {}};
  const h = harness({local, remote, base: snap(old)});
  const work = h.restored();
  await waitFor(() => h.elements.get('conflictLater')?.onclick);
  h.elements.get('conflictLater').onclick();
  await work;
  assert.equal(h.server.writes, 0);
  assert.deepEqual(h.remoteData().plans, remote.plans);
  assert.match(h.status(), /이 기기에만/);
  assert.match(h.elements.get('conflictMessage').textContent, /같은 곳\(분할매도\)을 다르게 고쳤습니다\. 이 기기: 계획 1개/);
});

test('양쪽이 지난 동기화 뒤 서로 다른 칸만 바꿨으면 묻지 않고 합쳐 올린다', async () => {
  const old = {plans: [{id: 'a', note: ''}, {id: 'b', note: ''}, {id: 'gone'}], futures: {positions: [{month: '202612', contracts: 2}], targetPrice: 1480}, actions: {}};
  const local = structuredClone(old), remote = structuredClone(old);
  local.plans[0].note = '이 기기 메모'; local.plans.push({id: 'new-device'}); local.futures.targetPrice = 1500;
  remote.plans[1].note = '저장소 메모'; remote.plans.splice(2, 1); remote.alerts = {rules: [{id: 'r', ticker: 'AAA', period: 20, unit: '일선', enabled: true}]};
  const h = harness({local, remote, base: snap(old)});
  await h.restored();
  assert.equal(h.elements.get('conflictDialog')?.open, undefined, h.status());
  const saved = h.remoteData();
  assert.deepEqual(saved.plans.map(p => [p.id, p.note]), [['a', '이 기기 메모'], ['b', '저장소 메모'], ['new-device', undefined]], '저장소가 지운 계획은 지우고 이 기기가 만든 계획은 남긴다');
  assert.equal(saved.futures.targetPrice, 1500); assert.deepEqual(saved.alerts, remote.alerts);
  assert.deepEqual(JSON.parse(h.items.get('test-state')).plans, saved.plans); assert.match(h.status(), /동기화 완료/);
  assert.equal(h.items.get('etf-planner-sync-base:' + REPO), vm.runInContext('dataSnapshot()', h.context));
  assert.equal(h.server.writes, 1); assert.equal(h.items.get('etf-planner-sync-recovery'), undefined, '겹치지 않으면 보관하지 않는다');
});

test('달러선물 보유처럼 함께 바뀌는 칸을 양쪽이 고쳤으면 합치지 않고 저장소를 기본으로 묻는다', async () => {
  const old = {plans: [], futures: {positions: [{month: '202612', contracts: 4, settlementPrice: 1450}], baselinePnl: 0}, actions: {}};
  const local = structuredClone(old), remote = structuredClone(old);
  local.futures.positions[0].contracts = 3; local.futures.baselinePnl = -500000; // 이 기기: 손절 체크(보유·정산손익)
  remote.futures.positions[0].contracts = 6; // 저장소: 보유 직접 수정
  const h = harness({local, remote, base: snap(old)});
  const work = h.restored();
  await waitFor(() => h.elements.get('keepRemote')?.onclick);
  assert.match(h.elements.get('conflictMessage').textContent, /같은 곳\(달러선물\)/);
  h.elements.get('keepRemote').onclick(); await work;
  assert.deepEqual(JSON.parse(h.items.get('test-state')).futures, remote.futures, '겹치면 한쪽 기록 전체를 쓴다(보유·정산손익을 섞지 않음)');
  assert.deepEqual(JSON.parse(h.items.get('etf-planner-sync-recovery')).at(-1).futures, local.futures);
});

test('입력 칸에서 쓰는 중이면 다른 기기 기록 적용을 미루고, 칸에서 나오면 이어서 맞춘다', async () => {
  const local = {plans: [{id: 'p', note: ''}], futures: {positions: []}, actions: {}};
  const remote = {plans: [{id: 'p', note: ''}, {id: 'other-device'}], futures: {positions: []}, actions: {}};
  const h = harness({local, remote, base: snap(local)}), doc = h.context.document;
  doc.activeElement = {tagName: 'TEXTAREA', closest: () => null}; // 메모를 쓰는 중(아직 저장 전)
  await h.restored();
  assert.deepEqual(h.context.state.plans, local.plans, '쓰는 동안 화면 기록을 바꾸지 않는다');
  assert.equal(h.server.writes, 0); assert.match(h.status(), /입력 중 · 끝나면 동기화/);
  doc.on.focusout.forEach(fn => fn({relatedTarget: {tagName: 'INPUT', type: 'number', closest: () => null}}));
  assert.equal(vm.runInContext('sync.waitTyping', h.context), true, '다른 입력 칸으로 옮기면 계속 미룬다');
  doc.activeElement = null; doc.on.focusout.forEach(fn => fn({relatedTarget: null}));
  assert.equal(vm.runInContext('sync.waitTyping', h.context), false);
  await h.run();
  assert.deepEqual(h.context.state.plans.map(p => p.id), ['p', 'other-device']); assert.match(h.status(), /동기화 완료/);
  // 동기화 창의 연결 칸·체크박스는 입력 중으로 보지 않는다
  const h2 = harness({local, remote, base: snap(local)});
  h2.context.document.activeElement = {tagName: 'INPUT', type: 'password', closest: sel => sel === '#syncDialog'};
  await h2.restored(); assert.deepEqual(h2.context.state.plans.map(p => p.id), ['p', 'other-device']);
  const h3 = harness({local, remote, base: snap(local)});
  h3.context.document.activeElement = {tagName: 'INPUT', type: 'checkbox', closest: () => null};
  await h3.restored(); assert.deepEqual(h3.context.state.plans.map(p => p.id), ['p', 'other-device']);
});

test('입력 중에도 이 기기 수정만 올리는 경우는 미루지 않는다', async () => {
  const old = empty(), local = {plans: [{id: 'mine'}], futures: {positions: []}, actions: {}};
  const h = harness({local, remote: old, base: snap(old)});
  h.context.document.activeElement = {tagName: 'TEXTAREA', closest: () => null};
  await h.restored();
  assert.deepEqual(h.remoteData().plans, local.plans); assert.equal(vm.runInContext('sync.waitTyping', h.context), false);
});

test('저장소 기록을 고르면 이 기기 기록을 복구용으로 남긴다', async () => {
  const local = {plans: [{id: 'device'}], futures: {positions: []}, actions: {}};
  const remote = {plans: [{id: 'repo'}], futures: {positions: []}, actions: {}};
  const h = harness({local, remote});
  const work = h.restored();
  await waitFor(() => h.elements.get('keepRemote')?.onclick);
  h.elements.get('keepRemote').onclick();
  await work;
  assert.deepEqual(JSON.parse(h.items.get('test-state')).plans, remote.plans);
  assert.deepEqual(JSON.parse(h.items.get('etf-planner-sync-recovery')).at(-1).plans, local.plans);
  assert.equal(h.server.writes, 0);
});

test('이 기기 기록을 고르면 저장소 기록을 복구용으로 남기고 올린다', async () => {
  const local = {plans: [{id: 'device'}], futures: {positions: []}, actions: {}};
  const remote = {plans: [{id: 'repo'}], futures: {positions: []}, actions: {}};
  const h = harness({local, remote});
  const work = h.restored();
  await waitFor(() => h.elements.get('keepLocal')?.onclick);
  h.elements.get('keepLocal').onclick();
  await work;
  assert.deepEqual(h.remoteData().plans, local.plans);
  assert.deepEqual(JSON.parse(h.items.get('etf-planner-sync-recovery')).at(-1).plans, remote.plans);
});

test('올리는 순간 다른 기기가 먼저 저장했으면(409) 덮어쓰지 않는다', async () => {
  const old = empty();
  const local = {plans: [{id: 'mine'}], futures: {positions: []}, actions: {}};
  const h = harness({local, remote: old, base: snap(old)});
  h.server.beforePut = () => { h.server.file = {sha: 'sha-other', text: JSON.stringify({plans: [{id: 'other'}], futures: {positions: []}, actions: {}})}; };
  await h.restored();
  assert.equal(h.server.writes, 0);
  assert.deepEqual(h.remoteData().plans, [{id: 'other'}]);
  assert.equal(vm.runInContext('sync.again', h.context), true);
  assert.match(h.status(), /다른 기기 저장 확인/);
});

test('공개 저장소에는 기록을 올리지 않는다', async () => {
  const h = harness({local: {plans: [{id: 'private'}], futures: {positions: []}, actions: {}}, isPrivate: false});
  await h.restored();
  assert.equal(h.server.writes, 0);
  assert.match(h.status(), /공개 저장소/);
});

test('토큰이 틀리면(401) 기록은 기기에 남기고 반복 요청하지 않는다', async () => {
  const h = harness({local: {plans: [{id: 'keep'}], futures: {positions: []}, actions: {}}, failStatus: 401});
  await h.restored();
  assert.equal(h.server.writes, 0);
  assert.match(h.status(), /토큰/);
  assert.equal(vm.runInContext('sync.failed', h.context), true);
  assert.equal(JSON.parse(vm.runInContext('dataSnapshot()', h.context)).plans[0].id, 'keep');
});

test('처음 연결한 저장소가 예전 저장소와 다르면 묻기 전에는 올리지 않는다', async () => {
  const h = harness({local: {plans: [{id: 'personal'}], futures: {positions: []}, actions: {}}, stored: {'etf-planner-last-data-repo': 'me/old'}});
  await h.restored();
  assert.equal(h.server.writes, 0);
  assert.match(h.status(), /다른 저장소 확인 전/);
});

test('한글 기록이 저장소를 거쳐도 그대로 돌아온다', async () => {
  const local = {plans: [{id: 'k', title: '달러선물 월물교체 · ₩ −1,000원', note: '메모 ✓'}], futures: {positions: []}, actions: {}};
  const h = harness({local});
  await h.restored();
  assert.deepEqual(h.remoteData(), local);
  const other = harness({remote: h.remoteData()});
  await other.restored();
  assert.deepEqual(JSON.parse(other.items.get('test-state')).plans, local.plans);
});

test('연결하지 않은 기기는 아무 요청도 하지 않는다', async () => {
  const h = harness({connect: false, local: {plans: [{id: 'solo'}], futures: {positions: []}, actions: {}}});
  await h.restored();
  assert.equal(h.server.requests, 0);
});

test('원본 corporateActions를 별도 검증·보관하고 필드 없는 현재 형식 캐시는 ETag 없이 한 번 다시 읽는다',async()=>{
  const raw={updatedAt:'2026-11-05T12:00:00Z',stocks:{},futures:{},fx:{},corporateActions:[detectedSplit(),{...detectedSplit(),id:'forged'}]};
  const h=harness({prices:raw,stored:{'etf-planner-prices':JSON.stringify({format:5,etag:'"p1"',stocks:{},futures:{},fx:{}})}});
  await h.restored();assert.equal(h.server.priceAsks[0],null);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(plannerCorporateActions())',h.context)),[detectedSplit()]);
  assert.equal(JSON.parse(h.items.get('etf-planner-prices')).corporateActions,undefined);
  assert.deepEqual(JSON.parse(h.items.get('etf-planner-corporate-actions')).items,[detectedSplit()]);
  await h.run();assert.equal(h.server.priceAsks.at(-1),'"p1"');
  h.server.prices={etag:'"p2"',text:JSON.stringify({...raw,corporateActions:[]})};await h.run();
  assert.equal(vm.runInContext('plannerCorporateActions().length',h.context),0);assert.equal(Object.hasOwn(h.context.state,'splitLog'),false);
});

test('연결할 때 fine-grained 토큰(github_pat_)만 저장하고 classic 토큰은 거부한다', async () => {
  const fine = 'github_pat_' + 'A1'.repeat(20), issues = 'github_pat_' + 'B2'.repeat(20);
  for (const [data, request, saved] of [['ghp_' + 'x'.repeat(36), '', false], [fine, 'ghp_' + 'y'.repeat(36), false], [fine, fine, false], [fine, issues, true]]) {
    const h = harness({connect: false});
    await h.restored();
    const el = name => h.context.$(name);
    el('dataRepo').value = REPO; el('githubToken').value = data; el('collectionToken').value = request;
    el('connectRepo').onclick();
    assert.equal(h.items.get('etf-planner-github-token') === data, saved, h.status());
    assert.equal(h.items.has('etf-planner-collection-request-token'), saved);
    if (!saved) { assert.match(h.status(), /github_pat_|각각 발급/); assert.equal(h.server.requests, 0, '거부한 토큰으로 요청하지 않는다'); }
  }
});

test('연결 해제하면 이 기기에서 토큰을 지운다', async () => {
  const h = harness({remote: empty(), base: snap(empty())});
  await h.restored();
  h.elements.get('disconnectRepo').onclick();
  assert.equal(h.items.has('etf-planner-github-token'), false);
  assert.equal(vm.runInContext('connected()', h.context), false);
  assert.match(h.status(), /이 기기에만/);
});

test('동기화 상태가 바뀌면 알림 버튼을 갱신하고 해제 직후에는 연결 경고를 지울 수 있다', async () => {
  const h = harness({remote: empty(), base: snap(empty())});
  await h.restored();
  const connections=[];
  h.context.renderPushConnectionStatus=()=>connections.push(vm.runInContext('connected()',h.context));
  vm.runInContext('syncBadge()',h.context);
  assert.deepEqual(connections,[true]);
  h.elements.get('disconnectRepo').onclick();
  assert.deepEqual(connections,[true,false],'설정 창을 열지 않아도 해제된 연결 상태로 알림 버튼을 다시 그린다');
});

test('손절 후 재매수 기록도 저장소에 올리고 다른 기기에서 가져온다', async () => {
  const local = {plans: [], futures: {positions: []}, actions: {}, rebuy: {name: '니프티50', lowPrice: 10000, cuts: [{shares: 5, price: 9900}]}};
  const h = harness({local});
  await h.restored();
  assert.equal(h.server.writes, 1, h.status());
  assert.deepEqual(h.remoteData().rebuy, local.rebuy);
  const other = harness({remote: h.remoteData()});
  await other.restored();
  assert.equal(other.server.writes, 0);
  assert.deepEqual(JSON.parse(other.items.get('test-state')).rebuy, local.rebuy);
});

test('손절 후 재매수 기록이 없으면 스냅샷이 예전 형식과 같다', async () => {
  const h = harness({remote: empty(), base: snap(empty())});
  await h.restored();
  assert.equal(vm.runInContext('dataSnapshot()', h.context), snap(empty()));
  assert.equal(h.server.writes, 0);
});

test('손절 후 재매수만 입력한 기기는 빈 기기로 보지 않고 저장소 기록으로 덮어쓰기 전에 묻는다', async () => {
  const local = {...empty(), rebuy: {lowPrice: 10000}};
  const remote = {plans: [{id: 'repo'}], futures: {positions: []}, actions: {}};
  const h = harness({local, remote});
  const work = h.restored();
  await waitFor(() => h.elements.get('conflictLater')?.onclick);
  h.elements.get('conflictLater').onclick();
  await work;
  assert.equal(h.server.writes, 0);
  assert.deepEqual(vm.runInContext('state.rebuy', h.context), local.rebuy);
});

// 시세 자동 채우기(데이터 저장소 etf-planner-prices.json). 종목 코드·가격은 모두 가짜 값.
const AT = '2026-09-30T13:28:09+09:00';
const PRICES = {updatedAt: AT, stocks: {AAA: {kind: '해외', market: 'NAS', asOf: '2026-09-29', close: 130.5, ma: {'60일선': 120.4567, '25개월선': 90.1}, daily: [['2026-09-29', 1, 2, 0, 130.5, 10]]}}, futures: {}};
const CHART_PRICES={...PRICES,purchaseCharts:{FAKEA:{daily:['2026-09-28,102,105,101,103,0','2026-09-29,103,106,102,104,']},
  FAKEB:{daily:['2026-09-28,111,113,109,110,','2026-09-29,110,111,108,110,']} }};

test('readPrices는 기존 ETag 뒤에 생긴 분할매수 계획의 봉만 받아 기기에 따로 둔다',async()=>{
  const local=empty(),a={ticker:'FAKEA'},b={ticker:'FAKEB'},allocation={groups:[{items:[a,b]}]};
  const h=harness({local,remote:local,base:snap(local),prices:CHART_PRICES,allocation});await h.restored();
  await h.run();
  assert.deepEqual(h.server.priceAsks,[null,'"p1"']);assert.equal(h.items.has(CHART_KEY),false);
  a.buyPlan={};
  await h.run();
  assert.equal(h.server.priceAsks.at(-1),null,'기존 시세 ETag가 같아도 새 계획의 봉은 받아야 함');
  const cached=()=>JSON.parse(h.items.get(CHART_KEY));
  assert.deepEqual(cached().entries.FAKEA.daily,[['2026-09-28',102,105,101,103],['2026-09-29',103,106,102,104]]);
  assert.deepEqual(Object.keys(cached().entries),['FAKEA']);
  assert.equal(JSON.parse(h.items.get('etf-planner-prices')).purchaseCharts,undefined);
  assert.equal(h.remoteData().purchaseCharts,undefined);assert.equal(h.server.writes,0);
  await h.run();assert.equal(h.server.priceAsks.at(-1),'"p1"');
  b.buyPlan={};delete a.buyPlan;
  await h.run();assert.equal(h.server.priceAsks.at(-1),null);assert.deepEqual(Object.keys(cached().entries),['FAKEB']);
  const reopened=harness({local,items:h.items,server:h.server,allocation});await reopened.restored();
  assert.equal(vm.runInContext('plannerPurchaseHistory("FAKEB").daily.length',reopened.context),2);
  assert.equal(h.server.priceAsks.at(-1),'"p1"','다시 열어도 유효한 기기 캐시 사용');
  delete b.buyPlan;
  await reopened.run();assert.equal(h.items.has(CHART_KEY),false,'계획을 지우면 다음 시세 확인 때 봉도 제거한다');
});

test('봉만 바뀌어도 다시 그리며 가져오기 실패에는 마지막 봉을 쓰고 404는 캐시에서 지운다',async()=>{
  const allocation={groups:[{items:[{ticker:'FAKEA',buyPlan:{}}]}]},local=empty();
  const h=harness({local,remote:local,base:snap(local),prices:CHART_PRICES,allocation});await h.restored();
  let redraws=0;h.context.render=()=>redraws++;
  const next=structuredClone(CHART_PRICES);next.purchaseCharts.FAKEA.daily[1]='2026-09-29,103,106,102,105,';
  h.server.prices={etag:'"p2"',text:JSON.stringify(next)};await h.run();
  const last=()=>vm.runInContext('plannerPurchaseHistory("FAKEA")?.daily?.at(-1)?.[4]',h.context);
  assert.equal(last(),105);assert.equal(redraws,1);
  h.server.priceStatus=503;await h.run();assert.equal(last(),105);assert.equal(redraws,1);
  h.server.priceStatus=404;await h.run();assert.equal(last(),undefined);assert.equal(h.items.has(CHART_KEY),false);assert.equal(redraws,2);
});

test('차트 캐시 저장 공간이 부족해도 기기 캐시가 비어 있는 복귀에서 메모리 봉을 표시한다',async()=>{
  const local=empty(),allocation={groups:[{items:[{ticker:'FAKEA',buyPlan:{}}]}]};
  const h=harness({local,remote:local,base:snap(local),prices:CHART_PRICES,allocation});
  failStorageWrites(h,[CHART_KEY]);await h.restored();
  assert.equal(h.items.has(CHART_KEY),false);assert.ok(h.items.get('etf-planner-prices'));
  assert.equal(vm.runInContext('plannerPurchaseHistory("FAKEA").daily.length',h.context),2);
  h.fire('pageshow',{persisted:true});
  assert.equal(vm.runInContext('plannerPurchaseHistory("FAKEA")?.daily.length',h.context),2);
  assert.match(h.status(),/^동기화 완료/);assert.equal(h.server.writes,0);
});

async function sharedChartPrices(fetcher){
  const assetRecord={version:1,allocation:{groups:[{id:'g',name:'가상 계좌',items:[{id:'a',ticker:'FAKEA',name:'가상 종목',shares:2,averagePrice:95,buyPlan:{stages:[{id:'s',price:95,shares:1,done:true,actual:1}]}}]}]}};
  const raw={...CHART_PRICES,stocks:{FAKEA:{kind:'해외',asOf:'2026-09-29',close:104,ma:{}}}};
  const h=harness({connect:false,assetRecord,prices:raw,fetcher,stored:{'etf-planner-assets-v1':JSON.stringify(assetRecord),['etf-planner-assets-sync-base:'+REPO]:JSON.stringify(assetRecord)}});
  await h.restored();
  const run=code=>vm.runInContext(code,h.context);
  run('assetStore.start(readPlannerAssetPrices)');
  h.items.set('etf-planner-data-repo',REPO);h.items.set('etf-planner-github-token','test-token');run('loadConfig()');
  await run('readPrices()');
  return {h,run,raw};
}

function nextChartPrices(raw,close){
  const next=structuredClone(raw);
  next.stocks.FAKEA.close=close;next.purchaseCharts.FAKEA.daily[1]=`2026-09-29,103,${close+3},102,${close},`;
  return next;
}

test('시세 저장 실패 뒤 복귀해도 옛 기기 캐시가 최신 메모리 봉을 덮지 않는다',async()=>{
  const {h,run,raw}=await sharedChartPrices(),old=h.items.get(CHART_KEY);
  const recover=failStorageWrites(h,[CHART_KEY]);
  h.server.prices={etag:'"p2"',text:JSON.stringify(nextChartPrices(raw,120))};await run('readPrices()');
  const latest=()=>run('plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4]');
  assert.equal(h.items.get(CHART_KEY),old);
  assert.equal(latest(),120);assert.equal(run('assetStore.prices.stocks.FAKEA.close'),120);
  h.fire('pageshow',{persisted:true});
  assert.equal(latest(),120);
  recover();
});

async function chartPlanDuringPriceRead({reply=304,planFirst=true,changeRepo=false,retryStatus=0,changeRepoOnRetry=false,roundTripOnRetry=false,hideOnRetry=false}={}){
  let assetReply,priceReply,holdAssets=false,holdPrice=false,current;
  const {h,run,raw}=await sharedChartPrices(async(url,options,request)=>{
    const path=new URL(url).pathname;
    const result=await request(url,options);
    if(holdAssets&&path.endsWith('/etf-planner-assets.json')){
      holdAssets=false;return new Promise(resolve=>{assetReply=()=>resolve(result);});
    }
    if(holdPrice&&path===PRICE_FILE){holdPrice=false;return new Promise(resolve=>{priceReply=()=>resolve(result);});}
    return result;
  });
  const allocation=h.server.assetRecord.allocation;
  allocation.groups[0].items.push({...allocation.groups[0].items[0],id:'b',ticker:'FAKEB'});
  holdAssets=true;const assets=run('assetStore.sync()');
  await waitFor(()=>assetReply);
  if(reply===200)h.server.prices={etag:'"p2"',text:JSON.stringify(nextChartPrices(raw,120))};
  if(reply===404||reply===503)h.server.priceStatus=reply;
  holdPrice=true;const planner=run('readPrices()');
  await waitFor(()=>priceReply);
  if(!planFirst){priceReply();await planner;}
  assetReply();await waitFor(()=>run('plannerChartTickers().includes("FAKEB")'));
  const switchRepo=()=>{h.items.set('etf-planner-data-repo','other/fixture');h.fire('storage',{key:'etf-planner-data-repo'});};
  if(changeRepo)switchRepo();
  if(retryStatus)h.server.priceStatus=retryStatus;
  if(hideOnRetry)h.context.document.hidden=true;
  if(changeRepoOnRetry||roundTripOnRetry){
    const releaseFirst=priceReply;priceReply=null;holdPrice=true;releaseFirst();
    await waitFor(()=>priceReply);switchRepo();
    if(roundTripOnRetry){
      h.items.set(REPO_KEY,REPO);h.fire('storage',{key:REPO_KEY});
      h.server.priceStatus=0;
      h.server.prices={etag:'"new"',text:JSON.stringify(nextChartPrices(raw,130))};
      current=run('readPrices()');
    }
    priceReply();
  }else if(planFirst)priceReply();
  await Promise.all([assets,planner,current]);
  return {h,run,separate:current!==planner};
}

test('새 계획이 보류 중인 304 요청에 합쳐지면 무조건부 조회로 새 봉을 확보한다',async()=>{
  const {h,run}=await chartPlanDuringPriceRead();
  assert.deepEqual(h.server.priceAsks.slice(1),['"p1"','"p1"',null]);
  assert.equal(run('plannerPurchaseHistory("FAKEB")?.daily.at(-1)[4]'),110);
});

test('조건부 304 뒤 탭이 이미 숨었으면 자동 무조건부 시세 재조회는 보내지 않는다',async()=>{
  const {h}=await chartPlanDuringPriceRead({hideOnRetry:true});
  assert.deepEqual(h.server.priceAsks.slice(1),['"p1"','"p1"']);
});

test('공유 시세 응답 순서와 200·404·503·저장소 변경에서 현재 계획과 시세를 맞춘다',async()=>{
  const pendingPlan=await chartPlanDuringPriceRead({planFirst:false});
  assert.deepEqual(pendingPlan.h.server.priceAsks.slice(1),['"p1"','"p1"',null]);
  assert.equal(pendingPlan.run('plannerPurchaseHistory("FAKEB").daily.at(-1)[4]'),110);
  const accepted=await chartPlanDuringPriceRead({reply:200});
  assert.deepEqual(accepted.h.server.priceAsks.slice(1),['"p1"','"p1"']);
  assert.equal(accepted.run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),120);
  assert.equal(accepted.run('plannerPurchaseHistory("FAKEB").daily.at(-1)[4]'),110);
  const acceptedBeforePlan=await chartPlanDuringPriceRead({reply:200,planFirst:false});
  assert.deepEqual(acceptedBeforePlan.h.server.priceAsks.slice(1),['"p1"','"p1"',null]);
  assert.equal(acceptedBeforePlan.run('plannerPurchaseHistory("FAKEB").daily.at(-1)[4]'),110);
  const missing=await chartPlanDuringPriceRead({reply:404});
  assert.deepEqual(missing.h.server.priceAsks.slice(1),['"p1"','"p1"']);
  assert.equal(missing.h.items.has(CHART_KEY),false);assert.equal(missing.run('assetStore.prices'),null);
  const failed=await chartPlanDuringPriceRead({reply:503});
  assert.deepEqual(failed.h.server.priceAsks.slice(1),['"p1"','"p1"']);
  assert.equal(failed.run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),104);
  assert.equal(failed.run('plannerPurchaseHistory("FAKEB")'),undefined);
  failed.h.server.priceStatus=0;await failed.run('readPrices()');
  assert.equal(failed.h.server.priceAsks.at(-1),null);assert.equal(failed.run('plannerPurchaseHistory("FAKEB").daily.at(-1)[4]'),110);
  const switched=await chartPlanDuringPriceRead({changeRepo:true});
  assert.deepEqual(switched.h.server.priceAsks.slice(1),['"p1"','"p1"']);
  assert.equal(switched.run('plannerPurchaseHistory("FAKEB")'),null);
  assert.equal(JSON.parse(switched.h.items.get(CHART_KEY)).repo,REPO);
});

test('304 뒤 추가 조회는 실패 응답을 한 번 처리하고 저장소가 바뀌면 늦은 응답을 버린다',async()=>{
  for(const retryStatus of [404,503]){
    const {h,run}=await chartPlanDuringPriceRead({retryStatus});
    assert.deepEqual(h.server.priceAsks.slice(1),['"p1"','"p1"',null]);
    assert.equal(run('plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4]'),retryStatus===503?104:undefined);
    assert.equal(run('plannerPurchaseHistory("FAKEB")?.daily.at(-1)[4]'),undefined);
  }
  const {h,run}=await chartPlanDuringPriceRead({changeRepoOnRetry:true});
  assert.deepEqual(h.server.priceAsks.slice(1),['"p1"','"p1"',null]);
  assert.equal(run('plannerPurchaseHistory("FAKEB")'),null);
  assert.equal(JSON.parse(h.items.get(CHART_KEY)).entries.FAKEB,undefined);
  const lateMissing=await chartPlanDuringPriceRead({retryStatus:404,changeRepoOnRetry:true});
  assert.deepEqual(lateMissing.h.server.priceAsks.slice(1),['"p1"','"p1"',null]);
  assert.equal(lateMissing.h.items.has(CHART_KEY),true);
  assert.equal(JSON.parse(lateMissing.h.items.get(CHART_KEY)).repo,REPO);
});

test('304 추가 조회 도중 저장소를 왕복해도 이전 200·404·503 대신 새 시세를 쓴다',async()=>{
  for(const retryStatus of [0,404,503]){
    const {h,run,separate}=await chartPlanDuringPriceRead({retryStatus,roundTripOnRetry:true});
    assert.equal(separate,true);
    assert.deepEqual(h.server.priceAsks.slice(1),['"p1"','"p1"',null,null]);
    assert.equal(run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),130);
    assert.equal(run('plannerPurchaseHistory("FAKEB").daily.at(-1)[4]'),110);
    assert.equal(run('assetStore.prices.stocks.FAKEA.close'),130);
    assert.equal(run('priceReadMessage').includes('503'),false);
  }
});

test('저장 실패가 있어도 토큰·저장소 전환과 다른 탭의 실제 캐시 변경을 구분한다',async()=>{
  const {h,run,raw}=await sharedChartPrices(),read=()=>run('plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4]');
  failStorageWrites(h,[CHART_KEY]);
  h.server.prices={etag:'"p2"',text:JSON.stringify(nextChartPrices(raw,120))};await run('readPrices()');
  h.items.set('etf-planner-github-token','new-fixture-token');h.fire('storage',{key:'etf-planner-github-token'});
  assert.equal(read(),120);
  h.items.set('etf-planner-data-repo','other/fixture');h.fire('pageshow',{persisted:true});
  assert.equal(read(),undefined);
  h.items.set('etf-planner-data-repo',REPO);h.fire('pageshow',{persisted:true});
  assert.equal(read(),120);
  const changed=JSON.parse(h.items.get(CHART_KEY));changed.etag='"p3"';changed.entries.FAKEA.daily[1].splice(2,3,135,102,130);
  h.items.set(CHART_KEY,JSON.stringify(changed));h.fire('storage',{key:CHART_KEY});
  assert.equal(read(),130);h.fire('pageshow',{persisted:true});assert.equal(read(),130);
  h.items.delete(CHART_KEY);h.fire('storage',{key:CHART_KEY});assert.equal(read(),undefined);
  h.items.set(CHART_KEY,JSON.stringify(changed));h.fire('pageshow',{persisted:true});assert.equal(read(),130,'놓친 저장 이벤트는 복귀에서 받는다');
  h.items.delete(CHART_KEY);h.fire('pageshow',{persisted:true});assert.equal(read(),undefined,'놓친 삭제 이벤트도 복귀에서 반영한다');
});

test('차트 캐시 삭제가 실패한 404 뒤 복귀해도 이전 봉이 살아나지 않는다',async()=>{
  const {h,run}=await sharedChartPrices(),old=h.items.get(CHART_KEY);
  const remove=h.context.localStorage.removeItem;
  h.context.localStorage.removeItem=key=>{if(key===CHART_KEY)throw Error('fixture remove failed');remove(key);};
  h.server.priceStatus=404;await run('assetStore.sync()');
  assert.equal(h.items.get(CHART_KEY),old);assert.equal(run('assetStore.prices'),null);
  h.fire('pageshow',{persisted:true});assert.equal(run('plannerPurchaseHistory("FAKEA")'),null);
  h.context.localStorage.removeItem=remove;await run('readPrices()');
  h.fire('pageshow',{persisted:true});assert.equal(run('plannerPurchaseHistory("FAKEA")'),null);assert.equal(h.items.has(CHART_KEY),false);
});

test('404에서 확인한 다른 탭의 캐시는 삭제 실패 뒤 살아나지 않고 이후 변경은 받는다',async()=>{
  const {h,run}=await sharedChartPrices();
  const other=JSON.parse(h.items.get(CHART_KEY));
  other.etag='"p2"';h.items.set(CHART_KEY,JSON.stringify(other));
  const remove=h.context.localStorage.removeItem;
  h.context.localStorage.removeItem=key=>{if(key===CHART_KEY)throw Error('fixture remove failed');remove(key);};
  h.server.priceStatus=404;await run('assetStore.sync()');
  h.fire('storage',{key:CHART_KEY});h.fire('pageshow',{persisted:true});
  assert.equal(run('plannerPurchaseHistory("FAKEA")'),null);
  assert.equal(JSON.parse(h.items.get(CHART_KEY)).etag,'"p2"');
  other.etag='"p3"';h.items.set(CHART_KEY,JSON.stringify(other));
  h.fire('storage',{key:CHART_KEY});
  assert.equal(run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),104);
});

async function pricesWithFailedChartWrite({emptyDisk=false,fetcher}={}){
  const context=await sharedChartPrices(fetcher);
  const {h,run,raw}=context;
  if(emptyDisk){h.items.delete(CHART_KEY);h.fire('storage',{key:CHART_KEY});}
  const recover=failStorageWrites(h,[CHART_KEY]);
  h.server.prices={etag:'"p2"',text:JSON.stringify(nextChartPrices(raw,120))};
  await run('readPrices()');
  return {...context,recover};
}

test('캐시 저장이 회복되면 일반 304에서 기기에 재기록해 새 페이지도 최신 봉을 읽는다',async()=>{
  for(const emptyDisk of [false,true]){
    const {h,run,recover}=await pricesWithFailedChartWrite({emptyDisk});
    const disk=h.items.get(CHART_KEY);
    assert.equal(JSON.parse(disk??'null')?.entries.FAKEA.daily.at(-1)[4],emptyDisk?undefined:104);
    await run('readPrices()'); // 304 동안 저장 실패가 계속되는 경우
    assert.equal(h.items.get(CHART_KEY),disk);
    assert.equal(run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),120);
    recover();await run('readPrices()');
    assert.deepEqual(h.server.priceAsks.slice(-2),['"p2"','"p2"']);
    assert.equal(JSON.parse(h.items.get(CHART_KEY)??'null')?.entries.FAKEA.daily.at(-1)[4],120);
    const reopened=harness({connect:false,items:h.items,assetRecord:h.server.assetRecord,server:h.server});
    assert.equal(vm.runInContext('plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4]',reopened.context),120);
    await reopened.restored();
  }
});

test('304 저장 재시도는 다른 탭에서 먼저 갱신하거나 지운 기기 캐시를 덮지 않는다',async()=>{
  for(const remove of [false,true]){
    for(const eventDelivered of [false,true]){
      let release,hold=false;
      const {h,run,recover}=await pricesWithFailedChartWrite({fetcher:async(url,options,request)=>{
        const response=await request(url,options);
        if(hold&&new URL(url).pathname===PRICE_FILE&&response.status===304){
          hold=false;return new Promise(resolve=>{release=()=>resolve(response);});
        }
        return response;
      }});
      const replacement=JSON.parse(h.items.get(CHART_KEY));
      replacement.etag='"p3"';replacement.entries.FAKEA.daily.at(-1).splice(2,3,135,102,130);
      recover();hold=true;
      const pending=run('readPrices()');await waitFor(()=>release);
      if(remove)h.items.delete(CHART_KEY);else h.items.set(CHART_KEY,JSON.stringify(replacement));
      if(eventDelivered)h.fire('storage',{key:CHART_KEY});
      // 저장 이벤트를 받은 경우 필요한 추가 조회가 실패해도 다른 탭의 변경을 유지한다.
      h.server.priceStatus=503;release();await pending;
      assert.equal(run('plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4]'),remove?undefined:130);
      assert.equal(h.items.get(CHART_KEY),remove?undefined:JSON.stringify(replacement));
    }
  }
});

async function chartChangedBeforeFailedWrite({peerTag,observeBeforeFailure=false,collect=false}={}){
  let release,hold=false;
  const {h,run,raw}=await sharedChartPrices(async(url,options,request)=>{
    const response=await request(url,options);
    if(hold&&new URL(url).pathname===PRICE_FILE&&response.status===200){
      hold=false;return new Promise(resolve=>{release=()=>resolve(response);});
    }
    return response;
  });
  const doc=nextChartPrices(raw,120),etag='"p2"';
  h.server.prices={etag,text:JSON.stringify(doc)};
  h.context.peerPrices=peerTag===etag?doc:nextChartPrices(raw,130);
  const disk=peerTag&&run(`JSON.stringify(purchaseChartData.extract(peerPrices,${JSON.stringify(REPO)},${JSON.stringify(peerTag)},["FAKEA","FAKEB"]))`);
  const previous=h.items.get(CHART_KEY);
  const observe=()=>h.fire('storage',{key:CHART_KEY,oldValue:previous,newValue:disk??null});
  if(collect){
    h.items.set('etf-planner-collection-request-token','fake-issues-token');
    h.items.set('etf-planner-collection-data-repo',REPO);
    h.items.set('etf-planner-sync-base:'+REPO,run('dataSnapshot()'));
    run('loadConfig()');
  }
  hold=true;const work=collect?h.elements.get('refreshPricesBtn').onclick():run('assetStore.sync()');
  await waitFor(()=>release);
  if(disk)h.items.set(CHART_KEY,disk);else h.items.delete(CHART_KEY);
  if(observeBeforeFailure)observe();
  const recover=failStorageWrites(h,[CHART_KEY]);
  release();await work;
  return {h,run,recover,observe,disk};
}

test('시세 저장 실패 전에 다른 탭이 바꾼 같은 ETag의 캐시와 삭제를 일반 304가 되돌리지 않는다',async()=>{
  for(const peerTag of ['"p2"',undefined]){
    for(const notification of ['storage','pageshow','after304']){
      const {h,run,recover,observe,disk}=await chartChangedBeforeFailedWrite({peerTag});
      if(notification==='storage')observe();
      if(notification==='pageshow')h.fire('pageshow',{persisted:true});
      recover();
      // 돌아온 응답이 304라면 보류한 쓰기로 기기 값을 다시 만들면 안 된다.
      h.server.priceStatus=304;await run('readPrices()');
      if(notification==='after304')observe();
      assert.equal(h.items.get(CHART_KEY),disk,`${peerTag??'삭제'} · ${notification}`);
      assert.equal(run('plannerPurchaseHistory("FAKEB")?.daily.at(-1)[4]'),peerTag?110:undefined);
      assert.equal(run('plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4]'),peerTag?120:undefined);
      assert.equal(run('assetStore.prices.stocks.FAKEA.close'),120);
    }
  }
});

test('200을 기다리는 동안 이미 이벤트로 적용한 다른 ETag의 캐시는 저장 실패에도 유지한다',async()=>{
  const {h,run,recover,disk}=await chartChangedBeforeFailedWrite({peerTag:'"p3"',observeBeforeFailure:true});
  assert.equal(run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),130);
  assert.equal(run('plannerPurchaseHistory("FAKEB").daily.at(-1)[4]'),110);
  assert.equal(run('plannerPurchaseQuoteState(assetStore.prices)'),'separate');
  recover();h.server.priceStatus=304;await run('readPrices()');
  assert.equal(h.items.get(CHART_KEY),disk);
});

test('즉시 수집도 저장 실패 전에 적용한 다른 탭 캐시를 유지한다',async()=>{
  const {h,run,disk}=await chartChangedBeforeFailedWrite({peerTag:'"p3"',observeBeforeFailure:true,collect:true});
  assert.equal(h.server.dispatches.length,1);
  assert.equal(run('assetStore.prices.stocks.FAKEA.close'),120);
  assert.equal(run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),130);
  assert.equal(h.items.get(CHART_KEY),disk);
});

async function collectionAfterOwnChartWrite({direct=false}={}){
  let release,hold=false;
  const {h,run,raw}=await sharedChartPrices(async(url,options,request)=>{
    const response=await request(url,options);
    if(hold&&new URL(url).pathname===PRICE_FILE&&response.status===200){
      hold=false;return new Promise(resolve=>{release=()=>resolve(response);});
    }
    return response;
  });
  h.items.set('etf-planner-collection-request-token','fake-issues-token');
  h.items.set('etf-planner-collection-data-repo',REPO);
  h.items.set('etf-planner-sync-base:'+REPO,run('dataSnapshot()'));
  run('loadConfig()');
  const p1=h.items.get(CHART_KEY);
  const prices=(etag,close)=>({etag,text:JSON.stringify(nextChartPrices(raw,close))});
  const p3=prices('"p3"',130);
  h.server.prices=p3;hold=true;const collecting=h.elements.get('refreshPricesBtn').onclick();
  await waitFor(()=>release);
  h.server.prices=prices('"p2"',120);
  await run(direct?'readPlannerAssetPrices(assetStore.config())':'assetStore.sync()');
  assert.equal(run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),120);
  assert.equal(JSON.parse(h.items.get(CHART_KEY)).entries.FAKEA.daily.at(-1)[4],120);
  const p2=h.items.get(CHART_KEY);
  const finish=async()=>{
    const recover=failStorageWrites(h,[CHART_KEY]);
    h.server.prices=p3;release();await collecting;
    return recover;
  };
  return {h,run,raw,finish,p1,p2};
}

test('같은 탭이 즉시 수집 도중 p2를 저장해도 실패한 p3는 복귀와 일반 304에서 복구된다',async()=>{
  for(const direct of [true,false]){
    const {h,run,finish,p2}=await collectionAfterOwnChartWrite({direct});
    const recover=await finish();
    const quoteAndHistory=()=>JSON.parse(run('JSON.stringify([plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4],assetStore.prices.stocks.FAKEA.close,plannerPurchaseQuoteState(assetStore.prices),plannerChartWritePending])'));
    const closing=quoteAndHistory();
    h.fire('pageshow',{persisted:true});
    const restored=quoteAndHistory();
    h.server.priceStatus=503;await run('readPrices()');
    const unavailable=quoteAndHistory();
    h.server.priceStatus=0;
    await run('readPrices()'); // 304에서 저장이 계속 실패해도 메모리에 남긴다.
    const failed=quoteAndHistory();
    assert.equal(h.items.get(CHART_KEY),p2);
    recover();
    await run('readPrices()');
    assert.deepEqual({closing,restored,failed,unavailable,requests:h.server.priceAsks.slice(-3)},{
      closing:[130,130,'same',true],restored:[130,130,'same',true],
      failed:[130,130,'same',true],unavailable:[130,130,'same',true],
      requests:['"p3"','"p3"','"p3"']
    });
    assert.equal(JSON.parse(h.items.get(CHART_KEY)).entries.FAKEA.daily.at(-1)[4],130);
    assert.deepEqual(quoteAndHistory(),[130,130,'same',false]);
  }
});

test('같은 탭의 p2 저장 뒤 다른 탭의 갱신·삭제가 있으면 실패한 즉시 수집 쓰기로 되돌리지 않는다',async()=>{
  for(const peer of ['same-tag','other-tag','delete','original']){
    for(const beforeFailure of [true,false]){
      const {h,run,raw,finish,p1,p2}=await collectionAfterOwnChartWrite();
      h.context.peerPrices=nextChartPrices(raw,peer==='same-tag'?120:140);
      const etag=peer==='same-tag'?'"p2"':'"p4"';
      const other=peer==='delete'?null:peer==='original'?p1:
        run(`JSON.stringify(purchaseChartData.extract(peerPrices,${JSON.stringify(REPO)},${JSON.stringify(etag)},["FAKEA","FAKEB"]))`);
      if(other===null)h.items.delete(CHART_KEY);else h.items.set(CHART_KEY,other);
      const notify=()=>h.fire('storage',{key:CHART_KEY,oldValue:p2,newValue:other});
      if(beforeFailure)notify();
      const recover=await finish();
      const first=peer==='delete'?undefined:peer==='original'?104:peer==='same-tag'?120:140;
      const extra=peer==='same-tag'||peer==='other-tag'?110:undefined;
      assert.equal(run('plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4]'),first);
      assert.equal(run('plannerPurchaseHistory("FAKEB")?.daily.at(-1)[4]'),extra);
      assert.equal(run('plannerChartWritePending'),false);
      assert.equal(run('assetStore.prices.stocks.FAKEA.close'),130);
      h.fire('pageshow',{persisted:true});
      assert.equal(run('plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4]'),first);
      recover();h.server.priceStatus=304;await run('readPrices()');
      if(!beforeFailure)notify();
      assert.equal(h.items.get(CHART_KEY)??null,other,`${peer} · ${beforeFailure}`);
      assert.equal(run('plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4]'),first);
    }
  }
});

test('같은 ETag의 다른 탭 캐시와 새 계획을 적용하면 후속 실제 조건부 304에서 쓰기 없이 유지한다',async()=>{
  const {h,run,recover,disk}=await chartChangedBeforeFailedWrite({peerTag:'"p2"'});
  const allocation=h.server.assetRecord.allocation;
  allocation.groups[0].items.push({...allocation.groups[0].items[0],id:'b',ticker:'FAKEB'});
  h.items.set('etf-planner-assets-v1',JSON.stringify(h.server.assetRecord));
  h.fire('storage',{key:'etf-planner-assets-v1'});
  recover();
  const set=h.context.localStorage.setItem;
  const writes=[];
  h.context.localStorage.setItem=(key,value)=>{if(key===CHART_KEY)writes.push(value);set(key,value);};
  await run('readPrices()');
  assert.equal(h.server.priceAsks.at(-1),'"p2"');
  assert.equal(run('plannerPurchaseHistory("FAKEB").daily.at(-1)[4]'),110);
  assert.equal(h.items.get(CHART_KEY),disk);
  assert.deepEqual(writes,[]);
});

test('연결 왕복 뒤에는 새 요청을 공유하고 이전 조회의 200·404·503은 무효다',async()=>{
  for(const [key,intermediate] of [[REPO_KEY,'other/fixture'],[TOKEN_KEY,'other-fixture-token'],[TOKEN_KEY,null]]){
    for(const status of [200,404,503]){
      let release,hold=false,newReply;
      const {h,run,raw}=await sharedChartPrices(async(url,options,request)=>{
        const response=await request(url,options);
        if(hold&&new URL(url).pathname===PRICE_FILE){
          hold=false;return new Promise(resolve=>{release=()=>resolve(response);});
        }
        if(release&&new URL(url).pathname===PRICE_FILE&&response.status===304)
          return new Promise(resolve=>{newReply=()=>resolve(response);});
        return response;
      });
      const prior=h.server.prices;
      if(status===200)h.server.prices={etag:'"old"',text:JSON.stringify(nextChartPrices(raw,120))};
      else h.server.priceStatus=status;
      hold=true;
      const old=run('readPrices()');
      assert.equal(run('readPrices()'),old);
      await waitFor(()=>release);
      const original=h.items.get(key);
      if(intermediate===null)h.items.delete(key);else h.items.set(key,intermediate);
      h.fire('storage',{key,oldValue:original,newValue:intermediate});
      h.items.set(key,original);h.fire('storage',{key,oldValue:intermediate,newValue:original});
      h.server.prices=prior;h.server.priceStatus=0;
      const current=run('readPrices()'),runningSync=run('assetStore.sync()');
      const separate=current!==old;
      await waitFor(()=>newReply);assert.ok(newReply);
      const oldReply=release;release=null;newReply();oldReply();await Promise.all([old,current,runningSync]);
      assert.equal(separate,true);
      assert.deepEqual(h.server.priceAsks,[null,'"p1"','"p1"']);
      assert.equal(run('plannerPurchaseHistory("FAKEA")?.daily.at(-1)[4]'),104);
      assert.equal(run('assetStore.prices.stocks.FAKEA.close'),104);
      assert.equal(run('priceReadMessage').includes('503'),false);
    }
  }
});

test('설정 storage 이벤트가 늦게 도착해도 이미 시작한 이전 시세 요청을 무효화한다',async()=>{
  let release,hold=false;
  const {h,run}=await sharedChartPrices(async(url,options,request)=>{
    const response=await request(url,options);
    if(hold&&new URL(url).pathname===PRICE_FILE){
      hold=false;return new Promise(resolve=>{release=()=>resolve(response);});
    }
    return response;
  });
  hold=true;h.server.priceStatus=404;
  const old=run('readPrices()');await waitFor(()=>release);
  // 두 디스크 변경보다 늦게 두 알림이 도착하므로 앱은 설정을 다시 읽을 때 이미 A를 본다.
  h.fire('storage',{key:REPO_KEY,oldValue:REPO,newValue:'other/fixture'});
  h.fire('storage',{key:REPO_KEY,oldValue:'other/fixture',newValue:REPO});
  h.server.priceStatus=0;
  const current=run('readPrices()');release();await Promise.all([old,current]);
  assert.notEqual(current,old);
  assert.equal(run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),104);
});

test('실제 자산 동기화와 플래너의 동시 시세 확인은 한 응답의 봉과 평가 시세를 쓴다',async()=>{
  let held,intercept=false;
  const {h,run,raw}=await sharedChartPrices((url,options,request)=>{
    if(intercept&&!held&&new URL(url).pathname===PRICE_FILE)return new Promise(resolve=>{held=()=>resolve(request(url,options));});
    return request(url,options);
  });
  const next=structuredClone(raw);next.stocks.FAKEA.close=105;next.purchaseCharts.FAKEA.daily[1]='2026-09-29,103,106,102,105,';
  h.server.prices={etag:'"p2"',text:JSON.stringify(next)};
  intercept=true;
  const planner=run('readPrices()'),assets=run('assetStore.sync()');
  // 자산 동기화도 비공개 저장소 확인을 마치고 시세 요청까지 도달하게 한다.
  await new Promise(resolve=>setImmediate(resolve));assert.ok(held);held();intercept=false;
  await Promise.all([planner,assets]);
  assert.deepEqual(h.server.priceAsks,[null,'"p1"'],'같은 탭에서 하나의 시세 요청만 보낸다');
  assert.deepEqual(JSON.parse(run('JSON.stringify([assetStore.prices.stocks.FAKEA.close,plannerPurchaseHistory("FAKEA").daily.at(-1)[4],plannerPurchaseQuoteState(assetStore.prices)])')),[105,105,'same']);
});

test('실제 자산 동기화의 503·304는 마지막 자료를 유지하고 404는 양쪽을 비운다',async()=>{
  const {h,run}=await sharedChartPrices();
  h.server.priceStatus=503;await run('assetStore.sync()');
  h.server.priceStatus=0;await run('readPrices()');
  assert.equal(h.server.priceAsks.at(-1),'"p1"');assert.equal(run('plannerPurchaseQuoteState(assetStore.prices)'),'same');
  h.server.priceStatus=404;await run('assetStore.sync()');
  assert.equal(run('assetStore.prices'),null);assert.equal(h.items.has(CHART_KEY),false);
  assert.equal(run('plannerPurchaseQuoteState(assetStore.prices)'),'missing');
});

test('짝이 다른 자산 시세 캐시는 구분하고 기존 ETag로 304를 받기 전에 다시 맞춘다',async()=>{
  const {h,run,raw}=await sharedChartPrices();
  h.context.otherQuotes=structuredClone(raw);h.context.otherQuotes.stocks.FAKEA.close=120;
  // 별도 자산 화면이 저장한 시세를 읽은 상태를 실제 자산 시세 적용 함수로 만든다.
  run('assetStore.acceptPrices(assetStore.config(),otherQuotes,"p2")');
  assert.equal(run('plannerPurchaseQuoteState(assetStore.prices)'),'separate');
  h.server.priceStatus=503;await run('readPrices()');
  assert.equal(run('assetStore.prices.stocks.FAKEA.close'),120);
  assert.equal(run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),104);
  h.server.priceStatus=0;await run('readPrices()');
  assert.deepEqual(h.server.priceAsks,[null,null,null]);
  assert.equal(run('plannerPurchaseQuoteState(assetStore.prices)'),'same');
  assert.equal(run('assetStore.prices.stocks.FAKEA.close'),104);
});

test('다른 기기의 새 완료 계획을 적용하면 같은 ETag에서도 그 계획 봉을 받아 이어서 표시한다',async()=>{
  const {h,run}=await sharedChartPrices();
  const allocation=h.server.assetRecord.allocation;
  allocation.groups[0].items.push({...allocation.groups[0].items[0],id:'b',ticker:'FAKEB'});
  await run('assetStore.sync()');
  assert.deepEqual(h.server.priceAsks,[null,'"p1"',null]);
  assert.equal(run('plannerPurchaseHistory("FAKEB").daily.at(-1)[4]'),110);
  assert.equal(h.server.assetRecord.purchaseCharts,undefined);
  h.context.state.tab='buys';h.items.set('etf-planner-data-repo','new/fixture');h.fire('pageshow',{persisted:true});
  assert.equal(run('plannerPurchaseHistory("FAKEB")'),null);assert.equal(run('plannerPurchaseQuoteState(assetStore.prices)'),'missing');
});
const plan = extra => ({id: 'p1', ticker: 'AAA', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 100, endPrice: 80, stages: 30, ...extra});
const withPlan = p => ({plans: [p], futures: {positions: []}, actions: {}});
const filledPlan = extra => plan({endPrice: 90.1, ...extra, auto: {at: AT, endPrice: 90.1}}); // 시작 기준가는 직접 정하는 값이라 채우지 않는다
const statePlan = h => JSON.parse(vm.runInContext('dataSnapshot()', h.context)).plans[0];

function failStorageWrites(h,keys,when=()=>true){
  const write=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(key,value)=>{if(keys.includes(key)&&when(key,value))throw new DOMException('synthetic quota exceeded','QuotaExceededError');return write(key,value);};
  return ()=>{h.context.localStorage.setItem=write;};
}
test('기기 저장 실패 중 연속 수정은 메모리 기준으로 충돌 없이 올라가고 회복 때만 저장된 기준을 맞춘다',async()=>{
  const local=withPlan(plan({note:'이전 가상 메모'})),raw=JSON.stringify(local),base=snap(local);
  const h=harness({local,remote:local,base,stored:{'test-state':raw}});await h.restored();
  const recover=failStorageWrites(h,['test-state']);
  for(const note of ['첫 가상 수정','두 번째 가상 수정']){
    h.context.state.plans[0].note=note;vm.runInContext('save()',h.context);await h.run();
    assert.equal(h.remoteData().plans[0].note,note);assert.equal(h.items.get('test-state'),raw);
    assert.equal(h.items.get('etf-planner-sync-base:'+REPO),base);assert.equal(vm.runInContext('sync.localFailed',h.context),true);
    assert.equal(h.elements.get('conflictDialog')?.open,undefined);assert.match(h.status(),/^동기화 완료/);
  }
  assert.equal(h.server.writes,2);
  const memoryBase=vm.runInContext('sync.base',h.context);recover();vm.runInContext('save()',h.context);
  assert.equal(vm.runInContext('sync.localFailed',h.context),false);assert.equal(h.items.get('etf-planner-sync-base:'+REPO),memoryBase);
  assert.equal(JSON.parse(h.items.get('test-state')).plans[0].note,'두 번째 가상 수정');
});
test('저장 실패 뒤 옛 기록·옛 기준으로 다시 열면 새 원격 기록을 받아 옛 값으로 덮어쓰지 않는다',async()=>{
  const local=withPlan(plan({note:'옛 가상 기록'})),h=harness({local,remote:local,base:snap(local),stored:{'test-state':JSON.stringify(local)}});await h.restored();
  failStorageWrites(h,['test-state']);h.context.state.plans[0].note='새 가상 기록';vm.runInContext('save()',h.context);await h.run();
  const writes=h.server.writes,reopened=harness({local:JSON.parse(h.items.get('test-state')),items:h.items,server:h.server});await reopened.restored();
  assert.equal(reopened.context.state.plans[0].note,'새 가상 기록');assert.equal(h.server.writes,writes);assert.equal(reopened.elements.get('conflictDialog')?.open,undefined);
});
test('기기 기록 저장이 회복되어도 기준 쓰기가 실패하면 경고를 유지하고 나중에 함께 회복한다',async()=>{
  const local=withPlan(plan()),h=harness({local,remote:local,base:snap(local),stored:{'test-state':JSON.stringify(local)}});await h.restored();
  const write=h.context.localStorage.setItem;failStorageWrites(h,['test-state']);
  h.context.state.plans[0].note='가상 수정';vm.runInContext('save()',h.context);await h.run();
  h.context.localStorage.setItem=write;const recover=failStorageWrites(h,['etf-planner-sync-base:'+REPO]);vm.runInContext('save()',h.context);
  assert.equal(vm.runInContext('sync.localFailed',h.context),true);assert.equal(h.items.get('etf-planner-sync-base:'+REPO),snap(local));
  recover();vm.runInContext('save()',h.context);assert.equal(vm.runInContext('sync.localFailed',h.context),false);
  assert.equal(h.items.get('etf-planner-sync-base:'+REPO),vm.runInContext('sync.base',h.context));
});
test('시세 채움 뒤 기기 저장 실패도 메모리 시세 기록 업로드를 계속하고 복구본·시세 캐시를 지우지 않는다',async()=>{
  const local=withPlan(plan()),recovery='[{"recoveryReason":"가상 보관"}]';
  const h=harness({local,remote:local,base:snap(local),prices:PRICES,stored:{'test-state':JSON.stringify(local),'etf-planner-sync-recovery':recovery}});
  failStorageWrites(h,['test-state']);await h.restored();
  assert.deepEqual(h.remoteData().plans[0],filledPlan());assert.equal(h.server.writes,1);assert.match(h.status(),/^동기화 완료/);
  assert.equal(vm.runInContext('sync.localFailed',h.context),true);assert.equal(h.items.get('etf-planner-sync-base:'+REPO),snap(local));
  assert.equal(h.items.get('etf-planner-sync-recovery'),recovery);assert.ok(h.items.get('etf-planner-prices'));
});
test('알림내역 정렬의 기기 저장 실패도 메모리 알림내역을 비교하고 업로드한다',async()=>{
  const local=withPlan(plan()),h=harness({local,remote:local,base:snap(local),stored:{'test-state':JSON.stringify(local)},includeHistory:true,historyEvents:[historyEvent('fake-history')]});
  failStorageWrites(h,['test-state']);await h.restored();
  assert.equal(h.remoteData().alertHistory.items[0].id,'fake-history');assert.equal(h.server.writes,1);assert.match(h.status(),/^동기화 완료/);
  assert.equal(vm.runInContext('sync.localFailed',h.context),true);assert.equal(h.items.get('etf-planner-sync-base:'+REPO),snap(local));
});
test('원격 적용의 기기 저장 실패는 state를 바꾸거나 이어서 업로드하지 않는다',async()=>{
  const local=withPlan(plan({note:'기존 가상 기록'})),remote=withPlan(plan({note:'받을 가상 기록'}));
  const h=harness({local,remote,base:snap(local),stored:{'test-state':JSON.stringify(local)}});failStorageWrites(h,['test-state']);await h.restored();
  assert.equal(h.context.state.plans[0].note,'기존 가상 기록');assert.equal(h.server.writes,0);assert.deepEqual(h.remoteData(),remote);
  assert.equal(vm.runInContext('sync.localFailed',h.context),true);assert.match(h.status(),/^이 기기 저장 실패/);
});
test('JSON 복원의 기기 저장 실패는 성공 안내·업로드 없이 원래 state를 유지한다',async()=>{
  const local=withPlan(plan()),h=harness({local,remote:local,base:snap(local),stored:{'test-state':JSON.stringify(local)}});await h.restored();
  failStorageWrites(h,['test-state']);const messages=[];h.context.alert=message=>messages.push(message);h.context.confirm=()=>true;
  const incoming=withPlan(plan({note:'복원할 가상 기록'}));await h.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(incoming)}],value:'fake.json'}});
  assert.deepEqual(h.context.state,local);assert.equal(h.server.writes,0);assert.equal(messages.length,1);assert.match(messages[0],/^복원 실패:/);
  assert.equal(vm.runInContext('sync.localFailed',h.context),true);
});
for(const key of ['etf-planner-last-data-repo','etf-planner-sync-base:'+REPO])test(`markSynced의 ${key} 쓰기 실패는 업로드 성공을 실패로 바꾸지 않는다`,async()=>{
  const local=withPlan(plan()),h=harness({local,remote:local,base:snap(local),stored:{'test-state':JSON.stringify(local)}});await h.restored();
  h.context.state.plans[0].note='올릴 가상 기록';vm.runInContext('save()',h.context);failStorageWrites(h,[key]);await h.run();
  assert.equal(h.server.writes,1);assert.equal(h.remoteData().plans[0].note,'올릴 가상 기록');assert.equal(vm.runInContext('sync.failed',h.context),false);
  assert.equal(vm.runInContext('sync.localFailed',h.context),true);assert.match(h.status(),/^동기화 완료/);
  await h.run();assert.equal(vm.runInContext('sync.localFailed',h.context),true,'동기화 성공만으로는 경고를 지우지 않는다');
});

test('시세 파일의 이동평균으로 기준가를 채우고 저장소에도 올린다', async () => {
  const local = withPlan(plan());
  const h = harness({local, remote: local, base: snap(local), prices: PRICES});
  await h.restored();
  assert.deepEqual(statePlan(h), filledPlan());
  assert.equal(h.server.writes, 1, h.status());
  assert.deepEqual(h.remoteData().plans[0], filledPlan());
  assert.match(h.status(), /동기화 완료/);
  const cached = JSON.parse(h.items.get('etf-planner-prices'));
  assert.equal(cached.stocks.AAA.daily, undefined, '봉 기록은 이 기기에 두지 않는다');
  assert.deepEqual(cached.stocks.AAA.closes, {D: [130.5], W: [130.5]}, '종가만 둔다(새로 고른 기준선 계산용)');
  assert.equal(cached.etag, '"p1"');
  assert.match(h.elements.get('priceStatus').textContent, /종목 1개/);
});

test('시세 줄에 비트코인(BTC-USD) 달러 가격을 보여 주고 종목 수에서는 뺀다', async () => {
  const local = withPlan(plan());
  const btc = {kind: '코인', market: 'Coinbase', asOf: '2026-09-30', close: 65432.1, ma: {'60일선': 60000}, daily: [['2026-09-30', 1, 2, 0, 65432.1, 3]]};
  const h = harness({local, remote: local, base: snap(local), prices: {...PRICES, stocks: {...PRICES.stocks, 'BTC-USD': btc}}});
  await h.restored();
  const text = h.elements.get('priceStatus').textContent;
  assert.match(text, /종목 1개/);
  assert.match(text, /비트코인 \$65,432\.10 \(2026-09-30 UTC/);
  assert.deepEqual(statePlan(h), filledPlan(), '비트코인이 있어도 다른 종목 채우기는 같다');
});

test('다른 기기가 같은 시세로 먼저 채워 올렸어도 이 기기 수정과 기록 차이 창이 뜨지 않는다', async () => {
  const before = withPlan(plan());
  const local = withPlan(plan({note: '이 기기 메모'}));
  const h = harness({local, remote: withPlan(filledPlan()), base: snap(before), prices: PRICES});
  await h.restored();
  assert.equal(h.elements.get('conflictDialog')?.open, undefined, h.status());
  assert.equal(h.server.writes, 1);
  assert.deepEqual(h.remoteData().plans[0], {...plan({note: '이 기기 메모'}), endPrice: 90.1, auto: {at: AT, endPrice: 90.1}});
});

test('다른 기기 기록을 가져올 때도 시세를 채우고, 채운 기록을 올린다', async () => {
  const before = withPlan(plan());
  const remote = withPlan(plan({note: '다른 기기 메모'}));
  const h = harness({local: before, remote, base: snap(before), prices: PRICES});
  await h.restored();
  assert.deepEqual(statePlan(h), {...plan({note: '다른 기기 메모'}), endPrice: 90.1, auto: {at: AT, endPrice: 90.1}});
  assert.equal(h.server.writes, 1);
  assert.deepEqual(h.remoteData().plans[0], statePlan(h));
});

test('다른 기기에서 저장한 USD 계획의 직접 환율은 현물값이 바뀔 때 갱신한다', async () => {
  const remote=withPlan(plan({fx:1475,endPrice:90.1,auto:{at:AT,endPrice:90.1,fx:1400}}));
  const prices={...PRICES,fx:{USDKRW:{kind:'현물환율',asOf:'2026-09-30',close:1400,ma:{}}}};
  const h=harness({remote,hadStoredState:false,prices});
  await h.restored();
  assert.equal(statePlan(h).fx,1475);
  assert.equal(statePlan(h).auto.fx,1400);
  assert.equal(h.server.writes,0);

  for(const [etag,doc] of [
    ['"missing-fx"',{...prices,fx:{}}],
    ['"regressed-spot-date"',{...prices,updatedAt:'2026-09-30T13:30:00+09:00',
      fx:{USDKRW:{...prices.fx.USDKRW,asOf:'2026-09-29',close:1370}}}],
    ['"restored-same-fx"',prices],
    ['"older-fx"',{...prices,updatedAt:'2026-09-30T12:59:00+09:00',fx:{USDKRW:{...prices.fx.USDKRW,close:1370}}}],
  ]){
    h.server.prices={etag,text:JSON.stringify(doc)};await h.run();
    assert.equal(statePlan(h).fx,1475,etag);assert.equal(statePlan(h).auto.fx,1400,etag);
    assert.equal(h.server.writes,0,etag);
  }

  const next={...prices,updatedAt:'2026-09-30T14:10:00+09:00',fx:{USDKRW:{...prices.fx.USDKRW,close:1412.356}}};
  h.server.prices={etag:'"p2"',text:JSON.stringify(next)};
  await h.run();
  assert.equal(statePlan(h).fx,1412.36);
  assert.equal(statePlan(h).auto.fx,1412.36);
  assert.equal(h.server.writes,1);
  assert.deepEqual(h.remoteData().plans[0],statePlan(h));
});

test('직접 고친 기준가는 다음 시세 갱신까지 두고, 시세가 바뀌면 덮어쓴다(바뀌지 않은 시세는 304로 다시 받지 않음)', async () => {
  const local = withPlan(filledPlan({endPrice: 88}));
  const h = harness({local, remote: local, base: snap(local), prices: PRICES});
  await h.restored();
  assert.equal(statePlan(h).endPrice, 88);
  assert.equal(h.server.writes, 0);
  await h.run();
  assert.deepEqual(h.server.priceAsks, [null, '"p1"']);
  assert.equal(statePlan(h).endPrice, 88);
  const next = {...PRICES, updatedAt: '2026-09-30T14:10:00+09:00', stocks: {AAA: {...PRICES.stocks.AAA, ma: {'60일선': 125, '25개월선': 91}}}};
  h.server.prices = {etag: '"p2"', text: JSON.stringify(next)};
  await h.run();
  assert.deepEqual([statePlan(h).startPrice, statePlan(h).endPrice], [100, 91]);
  assert.deepEqual(statePlan(h).auto, {at: '2026-09-30T14:10:00+09:00', endPrice: 91});
  assert.equal(h.server.writes, 1);
  assert.equal(h.remoteData().plans[0].endPrice, 91);
});

test('이 기기에 둔 시세가 옛 형식(종가 없음)이면 ETag 없이 다시 받는다', async () => {
  const local = withPlan(filledPlan());
  const old = {updatedAt: AT, stocks: {AAA: {kind: '해외', asOf: '2026-09-29', close: 130.5, ma: PRICES.stocks.AAA.ma}}, futures: {}, etag: '"p1"'};
  const h = harness({local, remote: local, base: snap(local), prices: PRICES, stored: {'etf-planner-prices': JSON.stringify(old)}});
  await h.restored();
  assert.deepEqual(h.server.priceAsks, [null]);
  const cached = JSON.parse(h.items.get('etf-planner-prices'));
  assert.deepEqual([cached.format, cached.stocks.AAA.closes.D], [7, [130.5]]);
  await h.run();
  assert.deepEqual(h.server.priceAsks, [null, '"p1"'], '새 형식이면 다시 ETag로 묻는다');
  assert.equal(h.server.writes, 0);
});

test('현물 환율 도입으로 옛 시세 캐시를 다시 받고, 다른 기기와 같은 값으로 채워 충돌하지 않는다', async () => {
  const before = withPlan(plan({fx: 1398.2, auto: {at: AT, fx: 1398.2}}));
  const spot = {kind: '현물환율', asOf: '2026-09-30', close: 1388.456, ma: {}};
  const prices = {...PRICES, fx: {USDKRW: spot}};
  const filled = {...plan({fx: 1388.46}), endPrice: 90.1, auto: {at: AT, fx: 1388.46, endPrice: 90.1}};
  const oldCache = {...PRICES, format: 2, etag: '"p1"'};
  const h = harness({local: {...before, plans: [{...before.plans[0], note: '이 기기 메모'}]}, remote: withPlan(filled), base: snap(before),
    prices, stored: {'etf-planner-prices': JSON.stringify(oldCache)}});
  await h.restored();
  assert.deepEqual(h.server.priceAsks, [null], '시세 파일 ETag가 같아도 형식 2는 다시 받는다');
  assert.equal(h.elements.get('conflictDialog')?.open, undefined, h.status());
  assert.equal(statePlan(h).fx, 1388.46);
  assert.equal(statePlan(h).note, '이 기기 메모');
  assert.equal(h.server.writes, 1);
  const cached = JSON.parse(h.items.get('etf-planner-prices'));
  assert.deepEqual([cached.format, cached.fx.USDKRW], [7, spot]);
  assert.match(h.elements.get('priceStatus').textContent, /현물 환율 1388.46원/);
  await h.run();
  assert.deepEqual(h.server.priceAsks, [null, '"p1"']);
  assert.equal(h.server.writes, 1, '같은 현물 환율로 반복해서 저장하지 않는다');
});

test('늦게 읽은 옛 시세로는 다른 기기가 채운 새 시세를 되돌리지 않는다', async () => {
  const newer = withPlan(plan({endPrice: 91, auto: {at: '2026-10-01T09:10:00+09:00', endPrice: 91}}));
  const h = harness({local: newer, remote: newer, base: snap(newer), prices: PRICES});
  await h.restored();
  assert.equal(statePlan(h).endPrice, 91);
  assert.equal(h.server.writes, 0);
});

test('시세 파일을 읽지 못해도 기록 동기화는 그대로 하고 알림만 남긴다', async () => {
  const old = empty();
  const local = withPlan(plan());
  const h = harness({local, remote: old, base: snap(old), priceStatus: 500});
  await h.restored();
  assert.equal(h.server.writes, 1);
  assert.deepEqual(h.remoteData().plans[0], plan());
  assert.match(h.status(), /동기화 완료/);
  assert.match(h.elements.get('priceStatus').textContent, /시세 확인 실패/);
});

test('플래너 시세 실패·경고는 숨기지 않고 상태 줄과 주황 점으로 표시한다', () => {
  const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
  assert.match(html,/<div class="planner-price-refresh">\s*<button[\s\S]*?<\/button>\s*<p id="priceRefreshStatus" role="status"><\/p>\s*<\/div>/);
  const h=harness({connect:false}),status=h.elements.get('priceRefreshStatus'),dot=h.elements.get('priceRefreshDot');
  for(const message of ['시세 확인 실패 · 테스트 오류','데이터 저장소에 시세 파일이 없어 현재가를 채우지 않습니다.']){
    h.context.testMessage=message;vm.runInContext('priceStatus(testMessage)',h.context);
    assert.equal(status.hidden,false);assert.equal(status.className,'warning');assert.equal(status.textContent,message);
    assert.equal(dot.className,'price-refresh-dot warn');
  }
  vm.runInContext('priceStatus()',h.context);
  assert.equal(status.textContent,'');assert.equal(dot.className,'price-refresh-dot');
});

test('플래너 시세 수집 지연은 숨기지 않고 상태 줄과 주황 점으로 표시한다', () => {
  const h=harness({connect:false}),status=h.elements.get('priceRefreshStatus'),dot=h.elements.get('priceRefreshDot');
  vm.runInContext(`sync.repo='me/fake-data';sync.token='fake-token';
    priceData={updatedAt:new Date(Date.now()-10*3600000).toISOString(),stocks:{'BTC-USD':{kind:'코인',asOf:'2026-01-01',close:1}},futures:{}};priceStatus()`,h.context);
  assert.equal(status.hidden,false);assert.equal(status.className,'late');assert.equal(status.textContent,'수집 지연');
  assert.equal(dot.className,'price-refresh-dot warn');
});

test('플래너 수집 지연 판정에 지금 시세 문서를 넘긴다(비트코인이 없으면 주말 예약 없음으로 본다)', () => {
  const h=harness({connect:false});
  vm.runInContext(`sync.repo='me/fake-data';sync.token='fake-token';
    var lateCalls=[];priceCollectionLate=(...args)=>{lateCalls.push(args);return false;};
    priceData={updatedAt:'2026-10-24T06:41:00+09:00',stocks:{'360750':{kind:'국내',asOf:'2026-10-23',close:1}},futures:{}};priceStatus()`,h.context);
  assert.equal(vm.runInContext('lateCalls.length===1&&lateCalls[0][0]===priceData.updatedAt&&lateCalls[0][2]===priceData',h.context),true);
  assert.equal(h.elements.get('priceRefreshStatus').textContent,'');
});

test('플래너: 비트코인 첫 조회가 실패해 오류만 남은 시세 파일은 일요일에 지연을 표시하고 비트코인 키가 없으면 주말을 뺀다', () => {
  // 토 06:41 미국 마감 수집에서 다시 추가한 비트코인의 첫 조회가 실패(수집기 keep_old → {error})한 파일을 일 20:00에 연다.
  const sunday=Date.parse('2026-10-25T20:00:00+09:00');
  const FixedDate=class extends Date{constructor(...a){super(...(a.length?a:[sunday]));}static now(){return sunday;}};
  for(const [stocks,late] of [[{'360750':{kind:'국내',asOf:'2026-10-23',close:1},'BTC-USD':{error:'조회 실패'}},true],
    [{'360750':{kind:'국내',asOf:'2026-10-23',close:1}},false]]){
    const h=harness({connect:false}),status=h.elements.get('priceRefreshStatus');
    h.context.raw={updatedAt:'2026-10-24T06:41:00+09:00',stocks,futures:{}};
    vm.runInContext(`sync.repo='me/fake-data';sync.token='fake-token';acceptPlannerPrices({},raw,"fake-etag")`,h.context);
    assert.equal(vm.runInContext(`Object.hasOwn(priceData.stocks,'BTC-USD')`,h.context),late,'시세 축약(slimPrices)은 오류만 있는 항목의 키를 남긴다');
    h.context.Date=FixedDate;vm.runInContext('priceStatus()',h.context);
    assert.equal(status.className,late?'late':'',JSON.stringify(stocks));assert.equal(status.textContent,late?'수집 지연':'');
    const detail=h.elements.get('priceStatus').textContent;
    assert.equal(detail.includes('정기 수집이 예정보다 늦어지고 있습니다(NAS 예약 요청 지연·누락)'),late);
    assert.doesNotMatch(detail,/GitHub 예약/);
  }
});

test('동기화 연결 해제는 시세 기준 시각을 유지하고 수집 지연 문구와 주황 점을 지운다', async () => {
  const prices = {updatedAt: new Date(Date.now() - 10 * 3600000).toISOString(), stocks: {'BTC-USD': {kind: '코인', asOf: '2026-01-01', close: 1}}, futures: {}}; // 비트코인을 받는 동안: 요일과 무관하게 10시간은 지연
  const h = harness({remote: empty(), prices});
  await h.restored();

  const time = h.elements.get('priceRefreshTime');
  const status = h.elements.get('priceRefreshStatus');
  const dot = h.elements.get('priceRefreshDot');
  const displayedTime = time.textContent;
  assert.match(displayedTime, /\d{2}:\d{2} 시세 기준$/);
  assert.equal(status.textContent, '수집 지연');
  assert.equal(dot.className, 'price-refresh-dot warn');

  h.elements.get('disconnectRepo').click();

  assert.equal(time.textContent, displayedTime);
  assert.equal(status.textContent, '');
  assert.equal(dot.className, 'price-refresh-dot');
});

for(const [title,day,expected] of [['오늘',23,'10:24 시세 기준'],['지난 날짜',20,'11. 20. 10:24 시세 기준']]){
  test(`플래너 시세 기준 시각은 기기 기준 ${title}에 맞춰 날짜를 표시한다`, () => {
    const h=harness({connect:false}),now=new Date(2026,10,23,12).getTime();
    h.context.Date=class extends Date{constructor(...args){super(...(args.length?args:[now]));}};
    h.context.testUpdatedAt=new Date(2026,10,day,10,24).toISOString();
    vm.runInContext('priceData={updatedAt:testUpdatedAt,stocks:{},futures:{}};priceStatus()',h.context);
    assert.equal(h.elements.get('priceRefreshTime').textContent,expected);
    assert.equal(h.elements.get('priceRefreshStatus').textContent,'','경고가 없으면 시세 기준 한 줄만 표시');
  });
}

test('시세 즉시 불러오기는 수집을 요청한 뒤 새 결과로 기준가와 공유 시세를 반영한다', async () => {
  const local=withPlan(plan()),h=harness({local,remote:local,base:snap(local),prices:PRICES});
  await h.restored();
  const next={...PRICES,updatedAt:'2026-09-30T14:10:00+09:00',stocks:{AAA:{...PRICES.stocks.AAA,close:140,ma:{'25개월선':95}}}};
  h.server.prices={etag:'"p1"',text:JSON.stringify(next)}; // 서버의 ETag가 같아도 수동 조회는 실제 파일을 받는다.
  const accepted=[];h.context.assetStore={acceptPrices:(...args)=>accepted.push(args)};
  const requests=h.server.requests,writes=h.server.writes;
  await h.elements.get('refreshPricesBtn').onclick();
  assert.equal(h.server.requests,requests+3,'실제 수집을 요청하고 그 결과를 읽는다');
  assert.equal(h.server.dispatches.length,1);assert.equal(h.server.dispatches[0].title,'ETF price collection');
  assert.equal(h.server.priceAsks.at(-1),null);
  assert.equal(statePlan(h).endPrice,95);
  assert.equal(JSON.parse(h.items.get('test-state')).plans[0].endPrice,95);
  assert.equal(JSON.parse(h.items.get('etf-planner-prices')).stocks.AAA.close,140);
  assert.equal(accepted.length,1);assert.equal(accepted[0][1].stocks.AAA.close,140);
  assert.equal(h.server.writes,writes,'기록 업로드는 기존 동기화가 처리한다');
  assert.equal(h.elements.get('refreshPricesBtn').disabled,false);
  assert.match(h.elements.get('priceRefreshStatus').textContent,/시세 불러오기 완료.*최근 수집/);
});

test('새로 추가한 플래너 종목은 저장 대기 타이머보다 먼저 동기화한 뒤 수집한다',async()=>{
  const local=withPlan(plan()),h=harness({local,remote:local,base:snap(local),prices:PRICES});await h.restored();
  h.context.state.plans.push({...plan(),id:'new-plan',ticker:'BBB'});vm.runInContext('save()',h.context);
  const fetch=h.context.fetch;h.context.fetch=async(url,options)=>{
    if(url.endsWith('/issues'))assert.ok(h.remoteData().plans.some(p=>p.ticker==='BBB'),'수집 작업이 새 종목을 볼 수 있게 먼저 저장한다');
    return fetch(url,options);
  };
  await h.elements.get('refreshPricesBtn').onclick();assert.equal(h.server.dispatches.length,1);
  assert.match(h.elements.get('priceRefreshStatus').textContent,/시세 불러오기 완료/);
});

test('메인 시세 버튼도 공유 자산의 실제 ETF 시세 누락을 완료 대신 안내한다', async () => {
  const local=withPlan(plan()),h=harness({local,remote:local,base:snap(local),prices:PRICES});await h.restored();
  const message='시세 없음 1종목 (900002) · 다음 시세 수집 후 다시 불러와 주세요.';
  h.context.assetStore={acceptPrices(){},missingPriceMessage:message};
  const writes=h.server.writes;
  await h.elements.get('refreshPricesBtn').onclick();
  assert.equal(h.elements.get('priceRefreshStatus').textContent,message);
  assert.equal(h.elements.get('priceRefreshStatus').className,'warning');
  assert.doesNotMatch(h.elements.get('priceRefreshStatus').textContent,/불러오기 완료/);
  h.context.assetStore.missingPriceMessage='';
  await h.elements.get('refreshPricesBtn').onclick();
  assert.match(h.elements.get('priceRefreshStatus').textContent,/시세 불러오기 완료/);
  assert.equal(h.server.writes,writes);
});

test('시세 즉시 불러오기 실패는 마지막 시세·기준가를 유지하고 다시 누를 수 있다', async () => {
  const local=withPlan(plan()),h=harness({local,remote:local,base:snap(local),prices:PRICES});await h.restored();
  const cached=h.items.get('etf-planner-prices'),before=statePlan(h);
  h.server.priceStatus=500;
  await h.elements.get('refreshPricesDialogBtn').onclick();
  assert.equal(h.items.get('etf-planner-prices'),cached);assert.deepEqual(statePlan(h),before);
  assert.match(h.elements.get('priceRefreshStatus').textContent,/시세 확인 실패/);
  assert.equal(h.elements.get('refreshPricesBtn').disabled,false);
  h.server.priceStatus=0;await h.elements.get('refreshPricesBtn').onclick();
  assert.match(h.elements.get('priceRefreshStatus').textContent,/시세 불러오기 완료/);
});

test('시세 즉시 불러오기 중 중복 클릭과 자동 동기화는 조회를 겹치지 않는다', async () => {
  const h=harness({remote:empty(),base:snap(empty()),prices:PRICES});await h.restored();
  const fetch=h.context.fetch,requests=h.server.requests;let release;
  let held=false;h.context.fetch=async(...args)=>{if(!held){held=true;await new Promise(resolve=>release=resolve);}return fetch(...args);};
  const work=h.elements.get('refreshPricesBtn').onclick();
  assert.equal(h.elements.get('refreshPricesBtn').disabled,true);
  assert.equal(h.elements.get('refreshPricesDialogBtn').disabled,true);
  assert.equal(h.elements.get('refreshPricesBtn').ariaBusy,'true');
  assert.match(h.elements.get('priceRefreshLabel').textContent,/불러오는 중/);
  assert.equal(h.elements.get('priceRefreshStatus').hidden,false);
  assert.match(h.elements.get('priceRefreshStatus').textContent,/시세 수집 요청 중/);
  await h.elements.get('refreshPricesDialogBtn').onclick();await h.run();
  assert.equal(h.server.requests,requests);
  release();await work;
  assert.equal(h.server.requests,requests+3);
  assert.equal(h.elements.get('refreshPricesBtn').disabled,false);
  assert.equal(vm.runInContext('sync.again',h.context),true,'자동 동기화는 다음 순서로 대기한다');
});

test('연결 전 시세 버튼은 설정을 열고, 수집 결과가 없으면 마지막 시세를 유지한다', async () => {
  const off=harness({connect:false});await off.restored();
  await off.elements.get('refreshPricesBtn').onclick();
  assert.equal(off.server.requests,0);assert.equal(off.elements.get('syncDialog').open,true);
  assert.match(off.elements.get('priceRefreshStatus').textContent,/연결해 주세요/);
  const h=harness({remote:empty(),base:snap(empty()),prices:PRICES});await h.restored();
  const cached=h.items.get('etf-planner-prices');h.server.prices=null;await h.elements.get('refreshPricesBtn').onclick();
  assert.equal(h.items.get('etf-planner-prices'),cached);
  assert.match(h.elements.get('priceRefreshStatus').textContent,/수집 완료를 아직 확인하지 못했습니다/);
  assert.doesNotMatch(h.elements.get('priceRefreshStatus').textContent,/불러오기 완료/);
});

test('시세를 받는 동안 연결이 바뀌면 이전 저장소 응답을 적용하지 않는다', async () => {
  const h=harness({remote:empty(),base:snap(empty()),prices:PRICES});await h.restored();
  const cached=h.items.get('etf-planner-prices'),fetch=h.context.fetch;let release;
  h.context.fetch=async(...args)=>{await new Promise(resolve=>release=resolve);return fetch(...args);};
  const work=h.elements.get('refreshPricesBtn').onclick();
  vm.runInContext('sync.token=""',h.context);release();await work;
  assert.equal(h.items.get('etf-planner-prices'),cached);
  assert.match(h.elements.get('priceRefreshStatus').textContent,/연결 설정이 바뀌었습니다/);
});

test('연결을 왕복해도 이전 즉시 수집 결과를 플래너 시세로 적용하지 않는다',async()=>{
  const h=harness({remote:empty(),base:snap(empty()),prices:PRICES});await h.restored();
  const original=h.items.get('etf-planner-prices'),fetch=h.context.fetch;
  let release;
  h.server.prices={etag:'"old"',text:JSON.stringify({...PRICES,updatedAt:'2026-09-30T14:10:00+09:00'})};
  h.context.fetch=async(url,options)=>{
    const response=await fetch(url,options);
    if(new URL(url).pathname===PRICE_FILE)return new Promise(resolve=>{release=()=>resolve(response);});
    return response;
  };
  const pending=h.elements.get('refreshPricesBtn').onclick();
  await waitFor(()=>release);
  h.items.set(REPO_KEY,'other/fixture');h.fire('storage',{key:REPO_KEY});
  h.items.set(REPO_KEY,REPO);h.fire('storage',{key:REPO_KEY});
  release();await pending;
  assert.equal(h.items.get('etf-planner-prices'),original);
  assert.match(h.elements.get('priceRefreshStatus').textContent,/연결 설정이 바뀌었습니다/);
});

test('수동 시세 조회가 끝나도 입력 중인 메모를 다시 그려 지우지 않는다', async () => {
  const local=withPlan(plan()),h=harness({local,remote:local,base:snap(local),prices:PRICES});await h.restored();
  h.server.prices={etag:'"p2"',text:JSON.stringify({...PRICES,updatedAt:'2026-09-30T14:10:00+09:00'})};
  let renders=0;h.context.render=()=>renders++;h.context.document.activeElement={tagName:'TEXTAREA',value:'입력 중인 가상 메모'};
  await h.elements.get('refreshPricesBtn').onclick();
  assert.equal(renders,0);assert.equal(vm.runInContext('sync.redraw',h.context),true);
  h.context.document.activeElement=null;vm.runInContext('redrawIdle()',h.context);assert.equal(renders,1);
});

test('부분 손절·재매수 수량·고정 예정량·완료 상태는 기존 비공개 저장소로 왕복한다', async () => {
  const local={...empty(),rebuy:{items:[{id:'round-trip',name:'테스트 ETF',lowPrice:10000,shares:100,cuts:[{shares:3,price:9900,plannedShares:10,partial:true}],planned:[['25선',0]],stages:[{name:'25선',price:9900,buys:[{shares:1,price:9900,plannedShares:3,partial:true}]}]}]}};
  const h=harness({local});await h.restored();assert.deepEqual(h.remoteData().rebuy,local.rebuy);
  const other=harness({remote:h.remoteData(),hadStoredState:false});await other.restored();
  assert.deepEqual(JSON.parse(other.items.get('test-state')).rebuy,local.rebuy);assert.equal(other.server.writes,0);
  vm.runInContext('state.rebuy.items[0].cuts[0].shares=10;delete state.rebuy.items[0].cuts[0].partial;state.rebuy.items[0].stages[0].buys[0].shares=3;delete state.rebuy.items[0].stages[0].buys[0].partial;save();',other.context);
  await other.run();const final=harness({remote:other.remoteData(),hadStoredState:false});await final.restored();
  assert.deepEqual(JSON.parse(final.items.get('test-state')).rebuy,other.remoteData().rebuy);
  assert.equal(final.remoteData().rebuy.items[0].cuts[0].shares,10);assert.equal(final.remoteData().rebuy.items[0].stages[0].buys[0].shares,3);
  assert.equal(Object.hasOwn(final.remoteData().rebuy.items[0].stages[0].buys[0],'partial'),false);
});

test('60회 이후의 손절 설정·부분 체결 기록은 다른 기기로 그대로 복원된다', async()=>{
  const cuts=Array(100).fill(null);cuts[99]={shares:3,price:2000,plannedShares:10,partial:true};
  const local={...empty(),rebuy:{items:[{id:'long-rounds',name:'테스트 ETF',lowPrice:10000,shares:1000,stepPct:0.8,sellPct:1,steps:100,cuts,stages:[{name:'25선',price:2100}]}]}};
  const h=harness({local});await h.restored();assert.deepEqual(h.remoteData().rebuy,local.rebuy);
  const other=harness({remote:h.remoteData(),hadStoredState:false});await other.restored();assert.equal(other.server.writes,0);assert.deepEqual(JSON.parse(other.items.get('test-state')).rebuy,local.rebuy);
});

// 같은 브라우저의 여러 화면(탭·창·알림으로 다시 연 화면)은 state를 따로 들고 기기 기록·동기화 기준은 함께 쓴다.
const twoStages = (...ids) => ({...empty(), plans: ids.map(id => ({id, stages: 2, checked: [false, false]}))});
test('storage 알림을 놓친 옛 화면이 저장해도 다른 화면의 체결을 덮어쓰지 않고, 다시 열어도 저장소를 되돌리지 않는다', async () => {
  const start = twoStages('p1', 'p2');
  const old = harness({local: start, remote: start, base: snap(start), stored: {'test-state': JSON.stringify(start)}}); await old.restored();
  const fresh = harness({local: start, items: old.items, server: old.server}); await fresh.restored();
  vm.runInContext('state.plans[0].checked[0]=true;save()', fresh.context); await fresh.run();
  assert.deepEqual(old.remoteData().plans[0].checked, [true, false]);
  vm.runInContext('state.plans[1].checked[1]=true;save()', old.context); // 옛 화면에서 다른 계획을 체크(탭 이동 같은 저장도 같음)
  const stored = JSON.parse(old.items.get('test-state'));
  assert.deepEqual(stored.plans.map(p => p.checked), [[true, false], [false, true]], '기기 기록에 두 화면의 체결이 모두 남는다');
  assert.deepEqual(old.context.state.plans[0].checked, [true, false], '옛 화면도 합친 기록을 보인다');
  await old.run(); assert.deepEqual(old.remoteData().plans.map(p => p.checked), [[true, false], [false, true]]);
  const reopened = harness({local: JSON.parse(old.items.get('test-state')), items: old.items, server: old.server}); await reopened.restored();
  assert.deepEqual(reopened.remoteData().plans.map(p => p.checked), [[true, false], [false, true]], '다시 열어도 저장소의 체결을 되돌리지 않는다');
  assert.equal(vm.runInContext('sync.blocked', reopened.context), false);
});

test('다른 화면의 체결·알림 삭제는 storage 알림으로 바로 받고, 그 화면이 맞춘 동기화 기준으로 다음 변경을 겹친 칸으로 묻지 않는다', async () => {
  const start = {...twoStages('p1'), alertHistory: {items: [{...historyEvent('done'), id: 'done'}], deletedIds: []}};
  const old = harness({local: start, remote: start, stored: {'test-state': JSON.stringify(start)}, base: snap(start), includeHistory: true}); await old.restored();
  const fresh = harness({local: JSON.parse(old.items.get('test-state')), items: old.items, server: old.server, includeHistory: true}); await fresh.restored();
  vm.runInContext("state.plans[0].checked[0]=true;save();removeAlertHistory('done')", fresh.context);
  old.fire('storage', {key: 'test-state'});
  assert.deepEqual(old.context.state.plans[0].checked, [true, false]);
  assert.equal(old.context.state.alertHistory.items.length, 0, '지운 알림은 옛 화면에서도 사라진다');
  await fresh.run(); assert.deepEqual(old.remoteData().alertHistory.deletedIds, ['done']);
  const later = {...old.remoteData(), plans: [{...old.remoteData().plans[0], checked: [true, true]}]}; // 다른 기기가 이어서 2회차 체크
  old.server.file = {sha: 'sha-other', text: JSON.stringify(later, null, 2)};
  await old.run();
  assert.equal(vm.runInContext('sync.blocked', old.context), false, '이미 올린 1회차 체크를 겹친 칸으로 보지 않는다');
  assert.deepEqual(old.context.state.plans[0].checked, [true, true]);
  assert.deepEqual([...old.context.state.alertHistory.deletedIds], ['done']);
});

test('뒤로 가기로 복원한 화면은 다른 화면 기록을 받고, 바뀌지 않은 화면끼리는 저장을 주고받지 않는다', async () => {
  const start = twoStages('p1');
  const a = harness({local: start, remote: start, base: snap(start), stored: {'test-state': JSON.stringify(start)}}); await a.restored();
  const b = harness({local: start, items: a.items, server: a.server}); await b.restored();
  vm.runInContext("state.tab='futures';state.plans[0].checked[1]=true;save()", b.context);
  const written = a.items.get('test-state');
  a.fire('pageshow', {persisted: true});
  assert.deepEqual(a.context.state.plans[0].checked, [false, true]);
  assert.equal(a.items.get('test-state'), written, '동기화 항목이 같으면 다시 쓰지 않는다');
  a.fire('storage', {key: 'test-state'}); b.fire('storage', {key: 'test-state'});
  assert.equal(a.items.get('test-state'), written);
});

test('액면분할 이력은 업로드·다른 기기 수신·JSON 백업에 보존하며 없는 옛 이력은 만들지 않는다',async()=>{
  const data={...empty(),splitLog:[splitRecord()]},h=harness({local:data});await h.restored();
  assert.deepEqual(h.remoteData().splitLog,data.splitLog);
  assert.equal(vm.runInContext('isBlank(dataSnapshot())',h.context),false,'이력만 있는 기기도 빈 기록으로 덮어쓰지 않는다');
  const other=harness({local:empty(),remote:data});await other.restored();assert.deepEqual(other.context.state.splitLog,data.splitLog);
  let exported;other.context.downloadJson=value=>{exported=value;};other.elements.get('exportBtn').click();assert.deepEqual(exported.splitLog,data.splitLog);
  const old=harness({connect:false});assert.equal(Object.hasOwn(JSON.parse(vm.runInContext('dataSnapshot()',old.context)),'splitLog'),false);
});

test('서로 다른 기기의 분할 이력을 id별로 병합하고 같은 브라우저의 페이지에서도 보존한다',async()=>{
  const base=empty(),local={...base,splitLog:[splitRecord()]},remote={...base,splitLog:[splitRecord({id:'other-split',ticker:'TESTALT'})]};
  const h=harness({local,remote,base:snap(base)});await h.restored();
  assert.equal(h.remoteData().splitLog.length,2);assert.deepEqual(new Set(h.remoteData().splitLog.map(x=>x.id)),new Set(['example-split','other-split']));
  h.context.mine=local;h.context.theirs=remote;h.context.was=base;
  const merged=vm.runInContext('mergePlannerPages(mine,theirs,was,true)',h.context);
  assert.equal(merged.splitLog.length,2);
});

test('save(next)는 기기 저장 성공을 반환하고 실패한 새 사본으로 기존 state를 바꾸지 않는다',()=>{
  const h=harness({connect:false}),before=h.context.state,write=h.context.localStorage.setItem;
  h.context.candidate={...empty(),splitLog:[splitRecord()]};
  h.context.localStorage.setItem=(key,value)=>{if(key==='test-state')throw Error('synthetic quota');write(key,value);};
  assert.equal(vm.runInContext('save(candidate)',h.context),false);assert.equal(h.context.state,before);assert.equal(Object.hasOwn(h.context.state,'splitLog'),false);
  h.context.localStorage.setItem=write;assert.equal(vm.runInContext('save(candidate)',h.context),true);assert.equal(h.context.state.splitLog.length,1);
});

// 화면을 숨기거나 떠날 때 바로 올리기(flushPlanner). 이벤트는 핸들러가 기다리지 않으므로 sync.running이 풀릴 때까지 기다린다.
const hidePage = h => {const d=h.context.document;d.hidden=true;(d.on.visibilitychange||[]).forEach(fn=>fn());};
const syncIdle = async h => {for(let p;(p=vm.runInContext('sync.running',h.context));)await p;};
const leaveLocal = () => ({...empty(),plans:[{id:'fake-plan',note:'처음 가상 메모'}]});
const editNote = (h,note='방금 쓴 가상 메모') => {h.context.state.plans[0].note=note;vm.runInContext('save()',h.context);};

test('화면을 숨기면 대기 중인 이 기기 수정을 다시 읽지 않고 마지막 동기화 SHA로 한 번에 올린다',async()=>{
  const local=leaveLocal(),h=harness({local,remote:local,base:snap(local)});await h.restored();
  assert.equal(vm.runInContext('sync.baseSha',h.context),'sha-1');
  editNote(h);const before=h.server.requests;
  hidePage(h);await syncIdle(h);
  assert.equal(h.server.requests-before,1,'저장소 기록·시세·알림을 다시 읽지 않는다');
  assert.equal(h.server.puts.length,1);assert.equal(h.server.puts[0].sha,'sha-1');
  assert.equal(h.remoteData().plans[0].note,'방금 쓴 가상 메모');
  assert.equal(h.items.get('etf-planner-sync-base:'+REPO),vm.runInContext('dataSnapshot()',h.context));
  assert.equal(vm.runInContext('sync.baseSha',h.context),h.server.file.sha);
  assert.match(h.status(),/동기화 완료/);
});

test('숨김과 pagehide가 잇달아 와도 한 번만 올린다',async()=>{
  const local=leaveLocal(),h=harness({local,remote:local,base:snap(local)});await h.restored();
  editNote(h);hidePage(h);h.fire('pagehide',{persisted:false});await syncIdle(h);
  assert.equal(h.server.puts.length,1);assert.equal(h.server.writes,1);
});

test('다른 기기 기록 적용을 입력 중이라 미룬 뒤 숨겨도 최신 원격 SHA로 덮어쓰지 않는다',async()=>{
  const local={...empty(),plans:[{id:'p',note:''}]},h=harness({local,remote:local,base:snap(local)}),doc=h.context.document;await h.restored();
  h.server.file={sha:'sha-other',text:JSON.stringify({...empty(),plans:[{id:'p',note:''},{id:'other-device'}]})};
  doc.activeElement={tagName:'TEXTAREA',closest:()=>null};await h.run();
  assert.match(h.status(),/입력 중 · 끝나면 동기화/);assert.equal(vm.runInContext('sync.sha',h.context),'sha-other');
  h.context.state.plans[0].note='가상 메모';vm.runInContext('save()',h.context);
  hidePage(h);await syncIdle(h);
  assert.equal(h.server.puts.at(-1).sha,'sha-1','마지막 동기화 기준 SHA만 쓴다');
  assert.equal(h.server.writes,0);assert.deepEqual(h.remoteData().plans.map(p=>p.id),['p','other-device']);
  assert.equal(vm.runInContext('sync.again',h.context),true);assert.equal(vm.runInContext('sync.failed',h.context),false);
  assert.match(h.status(),/다른 기기 저장 확인/);
});

test('바뀐 것 없음·충돌 대기·저장소 확인 전·연결 안 됨이면 숨겨도 올리지 않는다',async()=>{
  const local=leaveLocal();
  const same=harness({local,remote:local,base:snap(local)});await same.restored();
  let n=same.server.requests;hidePage(same);await syncIdle(same);assert.equal(same.server.requests,n,'바뀐 것 없음');
  const blocked=harness({local,remote:local,base:snap(local)});await blocked.restored();
  vm.runInContext('sync.blocked=true',blocked.context);editNote(blocked);n=blocked.server.requests;hidePage(blocked);await syncIdle(blocked);
  assert.equal(blocked.server.requests,n,'충돌 대기');
  const fresh=harness({local,remote:local,base:snap(local)});await fresh.restored();
  vm.runInContext('loadConfig()',fresh.context);editNote(fresh);n=fresh.server.requests;hidePage(fresh);await syncIdle(fresh);
  assert.equal(fresh.server.requests,n,'다시 연결해 저장소 확인·기준 SHA가 없다');
  const off=harness({local,connect:false});await off.restored();editNote(off);hidePage(off);await syncIdle(off);
  assert.equal(off.server.requests,0,'연결 안 됨');
});

test('같은 브라우저의 다른 페이지가 맞춘 기준을 받으면 그 SHA를 모르므로 바로 올리지 않는다',async()=>{
  const local=leaveLocal(),h=harness({local,remote:local,base:snap(local)});await h.restored();
  editNote(h);h.items.set('etf-planner-sync-base:'+REPO,snap({...empty(),plans:[{id:'fake-plan',note:'다른 페이지 기준'}]}));
  hidePage(h);await syncIdle(h);
  assert.equal(h.server.puts.length,0);assert.equal(vm.runInContext('sync.baseSha',h.context),'');
});

test('진행 중인 동기화가 있으면 끝난 뒤 다시 판단해 두 번 올리지 않는다',async()=>{
  const local=leaveLocal(),h=harness({local,remote:local,base:snap(local)});await h.restored();
  editNote(h);const work=h.run();hidePage(h);await work;await syncIdle(h);
  assert.equal(h.server.puts.length,1);assert.equal(h.server.writes,1);assert.match(h.status(),/동기화 완료/);
});

test('바로 올린 뒤 응답을 받기 전에 끊겨도 다음 동기화는 묻지 않고 기준만 맞춘다',async()=>{
  let lose=false;const local=leaveLocal();
  const h=harness({local,remote:local,base:snap(local),fetcher:async(url,options,request)=>{const response=await request(url,options);if(lose&&options?.method==='PUT'){lose=false;throw new TypeError('Failed to fetch');}return response;}});
  await h.restored();editNote(h);lose=true;hidePage(h);await syncIdle(h);
  assert.equal(h.server.writes,1,'저장소에는 올라감');assert.equal(vm.runInContext('sync.failed',h.context),true);
  h.context.document.hidden=false;const puts=h.server.puts.length;await h.run();
  assert.equal(h.server.puts.length,puts,'저장소가 이미 이 기기 기록이라 다시 올리지 않는다');
  assert.notEqual(h.elements.get('conflictDialog')?.open,true,'충돌 창을 열지 않는다');
  assert.equal(h.items.get('etf-planner-sync-base:'+REPO),vm.runInContext('dataSnapshot()',h.context));assert.match(h.status(),/동기화 완료/);
});

test('플래너는 기존 flushPlanner를 등록하고 대기 중 수정만 바로 올린다',async()=>{
  const local=leaveLocal(),h=harness({local,remote:local,base:snap(local)});await h.restored();
  assert.equal(h.leave.length,1);const [handler]=h.leave;
  assert.equal(handler.flush,vm.runInContext('flushPlanner',h.context));assert.equal(handler.pending(),false);
  editNote(h);assert.equal(handler.pending(),true);const requests=h.server.requests;
  await handler.flush();assert.equal(h.server.requests-requests,1);
  assert.equal(h.remoteData().plans[0].note,'방금 쓴 가상 메모');assert.equal(handler.pending(),false);
});

test('플래너 충돌 대기·오류 상태는 수정·진행 중 요청이 있어도 이동 대기로 등록하지 않는다',async()=>{
  const local=leaveLocal(),h=harness({local,remote:local,base:snap(local)});await h.restored();editNote(h);
  for(const flag of ['blocked','failed']){
    vm.runInContext(`sync.${flag}=true;sync.busy=true`,h.context);
    assert.equal(h.leave[0].pending(),false,flag);
    vm.runInContext(`sync.${flag}=false;sync.busy=false`,h.context);
  }
  assert.equal(h.leave[0].pending(),true);
});

test('등록된 플래너 flush는 진행 중인 동기화가 끝날 때까지 기다리고 중복 업로드하지 않는다',async()=>{
  let release,hold=false;const local=leaveLocal();
  const h=harness({local,remote:local,base:snap(local),fetcher:async(url,options,request)=>{
    if(hold&&options?.method==='PUT'){hold=false;await new Promise(resolve=>release=resolve);}return request(url,options);
  }});
  await h.restored();editNote(h);hold=true;const work=h.run();
  for(let i=0;i<100&&!release;i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(release);
  let finished=false;const leaving=h.leave[0].flush().then(()=>finished=true);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);
  release();await work;await leaving;assert.equal(h.server.puts.length,1);assert.equal(h.leave[0].pending(),false);
});

test('백업·복구본 내려받기 파일 이름은 Asia/Seoul 기준 YYYY-MM-DD 날짜를 쓰고 잘못된 시각은 record로 대체한다',()=>{
  const records=[
    {...empty(),plans:[{id:'bad'}],recoveryReason:'시각 오류',exportedAt:'invalid'},
    {...empty(),plans:[{id:'kst'}],recoveryReason:'UTC 22시(한국 다음 날 07시)',exportedAt:'2026-11-07T22:00:00Z'}
  ];
  const h=harness({connect:false,stored:{'etf-planner-sync-recovery':JSON.stringify(records)}});
  const files=[];h.context.downloadJson=(value,name)=>files.push({value,name});
  // 지금 시각을 한국 2026-11-08 07:00으로 고정한다. UTC 날짜(11-07)를 쓰면 실패한다.
  const now=Date.parse('2026-11-07T22:00:00Z');h.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};
  h.elements.get('exportBtn').onclick();
  assert.equal(files[0].name,'etf-planner-backup-2026-11-08.json');
  assert.equal(files[0].value.exportedAt,'2026-11-07T22:00:00.000Z','JSON 안의 백업 시각은 UTC ISO 그대로');
  const box=h.elements.get('syncRecoveryList');
  box.children[1].children[0].onclick();
  box.children[2].children[0].onclick();
  assert.equal(files[1].name,'etf-planner-recovery-2026-11-08.json');
  assert.equal(files[2].name,'etf-planner-recovery-record.json');
});

test('읽지 않고 삭제한 도달 내역은 숨겨 두고 같은 카드 재방문 또는 시작 복원에서 records에 읽음을 보낸다',async()=>{
  for(const restart of [false,true]){
    const now=new Date(),id='c'.repeat(64),local={...empty(),tab:'plans'};
    const event={eventId:id,ruleId:'trade:plan:sample:1',ticker:'TEST',line:'분할매도 2회',
      condition:'up',trigger:'reach',occurredAt:now.toISOString(),body:'TEST 분할매도 2회 기준가 이상 도달 · 2개 회차 · 현재 120 · 기준 110'};
    const h=harness({local,remote:empty(),includeHistory:true,historyEvents:[event]});
    await h.restored();
    h.context.state.tab='plans';h.context.visitAlertCard('plan','TEST');
    h.context.removeAlertHistory(id);
    h.context.visitAlertCard('plan','TEST');
    await h.run();
    assert.equal(h.remoteData().alertHistory.items[0].readAt,undefined,'같은 카드의 다시 그리기는 읽음이 아니다');
    assert.deepEqual(Array.from(h.context.state.alertHistory.deletedIds),[id]);
    assert.equal(vm.runInContext('alertHistoryItems().length',h.context),0);
    const target=restart?harness({local:h.context.state,remote:h.remoteData(),includeHistory:true,
      historyEvents:[event],items:h.items,server:h.server}):h;
    await target.restored();
    class Later extends Date {static now(){return now.getTime()+5000;}}
    target.context.Date=Later;
    target.context.state.tab='plans';target.context.leaveAlertCard();target.context.visitAlertCard('plan','OTHER');
    assert.equal(target.context.state.alertHistory.items[0].readAt,undefined);
    target.context.visitAlertCard('plan','TEST');
    await target.run();
    assert.ok(target.remoteData().alertHistory.items.find(item=>item.id===id)?.readAt);
  }
});

test('느린 기기의 카드 방문은 방문 전에 받은 삭제만 확인하고 records에 즉시 읽음을 보낸다',async()=>{
  const id='e'.repeat(64),local={...empty(),tab:'plans'},day=new Date();
  const deleted=day.setUTCHours(5,10,0,0);
  const event={eventId:id,ruleId:'trade:plan:sample:1',ticker:'TEST',line:'분할매도 2회',
    condition:'up',trigger:'reach',occurredAt:new Date(deleted-2*60e3).toISOString(),
    body:'TEST 분할매도 2회 기준가 이상 도달 · 2개 회차 · 현재 120 · 기준 110'};
  let time=deleted;
  class DeviceDate extends Date {
    constructor(...args){super(...(args.length?args:[time]));}
    static now(){return time;}
  }
  const sender=harness({local,remote:empty(),includeHistory:true,historyEvents:[event]});
  sender.context.Date=DeviceDate;await sender.restored();
  sender.context.removeAlertHistory(id);await sender.run();
  const removed=sender.remoteData();
  assert.equal(removed.alertHistory.deletedAt[id],new Date(deleted).toISOString());
  assert.equal(removed.alertHistory.items.find(item=>item.id===id)?.readAt,undefined);

  for(const arrival of ['both','deletion only','neither']){
    time=deleted-60e3;
    const historyEvents=arrival==='deletion only'?[]:[event];
    const remote=arrival==='deletion only'?{...removed,alertHistory:{...removed.alertHistory,items:[]}}
      :arrival==='both'?removed:empty();
    const h=harness({local,remote,includeHistory:true,historyEvents});
    const c=h.context;c.Date=DeviceDate;await h.restored();c.state.tab='plans';
    const readAt=()=>h.remoteData().alertHistory.items.find(item=>item.id===id)?.readAt;
    const visit=()=>c.visitAlertCard('plan','TEST');
    assert.equal(c.state.alertHistory.deletedIds.includes(id),arrival!=='neither');
    let immediate=0;
    const schedule=c.scheduleSync;
    c.scheduleSync=delay=>{if(delay===0)immediate++;return schedule(delay);};
    visit();
    await h.run();
    assert.equal(readAt(),arrival==='both'?new Date(time).toISOString():undefined);
    assert.equal(immediate,arrival==='both'?1:0);

    if(arrival==='deletion only'){
      historyEvents.push(event);
      await h.run();
      assert.equal(readAt(),new Date(time).toISOString());
      assert.equal(immediate,1);
    }else if(arrival==='neither'){
      h.server.file={sha:'late-deletion',text:JSON.stringify(removed)};
      await h.run();
      assert.ok(c.state.alertHistory.deletedIds.includes(id));
      time=deleted+60e3;
      visit(); // Same card rendered with fresh prices.
      await h.run();
      assert.equal(readAt(),undefined);
      assert.equal(immediate,0);
      c.visitAlertCard('plan','OTHER');
      visit();
      await h.run();
      assert.equal(readAt(),new Date(time).toISOString());
      assert.equal(immediate,1);
    }
    assert.equal(vm.runInContext('alertHistoryItems().length',c),0);
  }
});

test('푸시 탭으로 남긴 읽음이 늦은 알림내역과 합쳐져 records에 올라간다',async()=>{
  const id='d'.repeat(64),historyEvents=[],h=harness({remote:empty(),includeHistory:true,historyEvents});
  await h.restored();
  h.context.noteAlertHistoryRead(id);
  historyEvents.push({eventId:id,ruleId:'trade:plan:sample:1',ticker:'TEST',line:'분할매도 2회',
    trigger:'reach',condition:'up',occurredAt:new Date().toISOString(),body:'TEST 분할매도 2회 기준가 이상 도달 · 1개 회차 · 현재'});
  await h.run();
  assert.ok(h.remoteData().alertHistory.items[0].readAt);
});

test('카드 onAt은 기록 동기화와 JSON 복원을 거쳐 그대로 보존된다',async()=>{
  const onAt='2026-10-05T10:03:05+09:00';
  const saved={...empty(),plans:[{id:'example',notify:{start:true,onAt}}],futures:{positions:[],notify:{levels:true,onAt},
    rebuy:{notify:{cuts:true,onAt}}},rebuy:{items:[{id:'sample',notify:{buys:true,onAt}}]}};
  const h=harness({remote:saved});
  await h.restored();
  assert.equal(h.context.state.plans[0].notify.onAt,onAt);
  assert.equal(h.context.state.futures.rebuy.notify.onAt,onAt);
  const imported={...saved,plans:[{id:'restored-plan',notify:{start:true,onAt}}]};
  h.context.confirm=()=>true;h.context.alert=()=>{};
  const change=h.elements.get('importInput').onchange;
  await change({target:{files:[{text:async()=>JSON.stringify(imported)}]}});
  await h.run();
  assert.equal(h.remoteData().plans[0].notify.onAt,onAt);
  assert.equal(h.remoteData().futures.notify.onAt,onAt);
  assert.equal(h.remoteData().futures.rebuy.notify.onAt,onAt);
  assert.equal(h.remoteData().rebuy.items[0].notify.onAt,onAt);
});

test('중지 기록이 없는 형식 5는 ETag 없이 다시 받고, 중지 맵만 바뀌어도 기록 쓰기 없이 갱신한다',async()=>{
  const local=empty(),old={format:5,etag:'"p1"',stocks:{},futures:{},fx:{},updatedAt:AT};
  const remembered={futures:{cutMark:{count:1,last:1,sold:3},since:'2026-09-30'}};
  const raw={updatedAt:AT,stocks:{},futures:{},fx:{},rebuyStops:remembered};
  const h=harness({local,remote:local,base:snap(local),prices:raw,stored:{'etf-planner-prices':JSON.stringify(old)}});
  await h.restored();
  assert.equal(h.server.priceAsks[0],null);
  const cached=()=>JSON.parse(h.items.get('etf-planner-prices'));
  assert.equal(cached().format,7);
  assert.deepEqual(cached().rebuyStops,remembered);
  const body=JSON.stringify(h.context.state);
  h.server.prices={etag:'"p2"',text:JSON.stringify({...raw,rebuyStops:{}})};await h.run();
  assert.equal(h.server.priceAsks.at(-1),'"p1"');
  assert.deepEqual(cached().rebuyStops,{});
  assert.equal(JSON.stringify(h.context.state),body);
  assert.equal(h.server.writes,0);
});

test('3차 재매수 초기화 표지가 원격 기록으로 동기화되고 다시 읽혀도 이전 체결과 섞이지 않는다',async()=>{
  const before={...empty(),rebuy:{items:[{id:'r3-sync-etf',ticker:'111111',cuts:[{shares:20,price:10000},{shares:20,price:10000}]}]}};
  before.futures.rebuy={cuts:[{contracts:8,price:1400},{contracts:8,price:1400}]};
  const reset=structuredClone(before);
  Object.assign(reset.rebuy.items[0],{stopEpoch:'sync-etf-01',cuts:[{shares:20,price:10450}]});
  Object.assign(reset.futures.rebuy,{stopEpoch:'sync-fut-02',cuts:[{contracts:8,price:1410}]});
  const h=harness({local:reset,remote:before,base:JSON.stringify(before)});
  await h.restored();
  const check=d=>{
    assert.deepEqual(d.rebuy.items[0],reset.rebuy.items[0]);
    assert.deepEqual(d.futures.rebuy,reset.futures.rebuy);
  };
  check(h.remoteData());
  const next=harness({local:before,remote:reset,base:JSON.stringify(before)});
  await next.restored();
  check(JSON.parse(JSON.stringify(next.context.state)));
  assert.equal(h.server.writes,1);
  assert.equal(next.server.writes,0);
});

test('4차: 실제 JSON 복원에서 items 생략·null인 옛 ETF는 stopEpoch를 모두 확인한다',async()=>{
  const h=harness({connect:false});await h.restored();
  h.context.confirm=()=>true;const messages=[];h.context.alert=text=>messages.push(text);
  const restore=h.elements.get('importInput').onchange;
  for(const items of [undefined,null]){
    const source={...empty(),rebuy:{id:'legacy-test',ticker:'111111',items,cuts:[]}};
    await restore({target:{files:[{text:async()=>JSON.stringify(source)}]}});
    assert.equal(h.context.state.rebuy.id,'legacy-test');
    assert.equal(h.context.state.rebuy.stopEpoch,undefined);
    const raw=h.items.get('test-state');
    source.rebuy.stopEpoch=7;
    await restore({target:{files:[{text:async()=>JSON.stringify(source)}]}});
    assert.match(messages.at(-1),/stopEpoch/);
    assert.equal(h.items.get('test-state'),raw);
  }
});

const restartSyncRead=source=>JSON.parse(JSON.stringify(source));
function restartSyncFixtures(action){
  const base={...empty(),futures:{positions:[{month:'202612',contracts:1,settlementPrice:1300}],
    baselinePnl:5000,auto:{at:'2026-12-06T01:00:00Z','25일선':1300},buyPlan:{startLine:'25일선',endPrice:1330,contracts:2,units:['일선']},
    levels:[{days:25,unit:'일선',price:1300,contracts:2,tranches:[
      {slot:0,completed:true,price:1300,executionPrice:1300,mergedMonth:'202612'},
      {slot:1,completed:false,price:1310}]}]}};
  function restarted(id){
    const doc=structuredClone(base),f=doc.futures;
    f.buyPlanArchive=[{id,archivedAt:'2026-12-08T08:30:00Z',buyPlan:structuredClone(f.buyPlan),
      rounds:[{line:'25일선',slot:0,executionPrice:1300,mergedMonth:'202612'}]}];
    f.buyPlanEpoch=id;f.buyPlan.contracts=1;
    f.levels[0].contracts=1;f.levels[0].tranches=[{slot:0,completed:false,price:1330}];
    return doc;
  }
  const changed=action==='both'?restarted('remote-epoch'):structuredClone(base),f=changed.futures;
  if(action==='fill'){
    Object.assign(f.levels[0].tranches[1],{completed:true,executionPrice:1310,mergedMonth:'202612'});
    f.positions=[{month:'202612',contracts:2,settlementPrice:1305}];
  }else if(action==='uncheck'){
    f.levels[0].tranches[0]={slot:0,completed:false,price:1300};f.positions=[];
  }else if(action==='cut'){
    f.positions=[];f.baselinePnl=-45000;
    f.rebuy={cuts:[{contracts:1,price:1295,month:'202612',settlementPrice:1300}]};
  }else if(action==='roll'){
    f.positions[0].month='202701';f.positions[0].settlementPrice=1302;f.baselinePnl=3000;
  }
  return {base,local:restarted('local-epoch'),changed};
}

test('달러선물 재시작 충돌: 두 기기에서 활성 회차·보유·손절·보관을 섞지 않는다',async()=>{
  for(const action of ['fill','uncheck','cut','roll','restart-only','both'])for(const reverse of [false,true]){
    const {base,local:restarted,changed}=restartSyncFixtures(action);
    const [local,remote]=reverse?[changed,restarted]:[restarted,changed];
    const installed=action==='restart-only'?restarted:action==='both'?remote:changed;
    const rejected=action==='both'?local:restarted;
    // 달러선물과 독립인 다른 계획/알림은 보통 병합 규칙을 계속 사용한다.
    local.plans=[{id:'other-plan',note:'로컬'}];
    remote.alerts={rules:[{id:'example-alert',ticker:'AAA',period:25,unit:'일선'}]};
    const h=harness({local,remote,base:snap(base),stored:{'test-state':JSON.stringify(local)}});
    await h.restored();
    assert.equal(h.elements.get('conflictDialog')?.open,undefined,action);
    assert.deepEqual(h.remoteData().futures,installed.futures,action);
    assert.deepEqual(JSON.parse(h.items.get('test-state')).futures,installed.futures,action);
    assert.deepEqual(h.remoteData().plans,local.plans);assert.deepEqual(h.remoteData().alerts,remote.alerts);
    const recovery=JSON.parse(h.items.get('etf-planner-sync-recovery')||'[]');
    const notice=vm.runInContext('futureBuyRestartNotice',h.context);
    if(action==='restart-only'){
      assert.equal(recovery.length,0);assert.equal(notice,'');
    }else{
      assert.equal(recovery.length,1);assert.deepEqual(recovery[0].futures,rejected.futures);
      assert.match(notice,/새로 시작을 취소했습니다/);
    }
  }
});

test('달러선물 재시작 충돌: 같은 기기 탭에서 양방향으로 기존 세대 체결·복구본을 남긴다',()=>{
  for(const action of ['fill','uncheck','cut','restart-only','both'])for(const reverse of [false,true])for(const method of ['absorb','save']){
    const {base,local:restarted,changed}=restartSyncFixtures(action),[local,disk]=reverse?[changed,restarted]:[restarted,changed];
    disk.actions={buyNote:'다른 탭의 메모'};
    const installed=action==='restart-only'?restarted:action==='both'?disk:changed;
    const h=harness({local:base,connect:false,stored:{'test-state':JSON.stringify(base)}});
    const notice=()=>vm.runInContext('futureBuyRestartNotice',h.context);
    h.context.state=structuredClone(local);h.items.set('test-state',JSON.stringify(disk));
    vm.runInContext(method==='absorb'?'absorbPlanner()':'save()',h.context);
    assert.deepEqual(restartSyncRead(h.context.state.futures),installed.futures,`${action} ${reverse} ${method}`);
    assert.deepEqual(JSON.parse(h.items.get('test-state')).futures,installed.futures);
    const backups=JSON.parse(h.items.get('etf-planner-sync-recovery')||'[]');
    if(action==='restart-only'){assert.equal(backups.length,0);assert.equal(notice(),'');}
    else{
      assert.equal(backups.length,1);assert.deepEqual(backups[0].futures,(action==='both'?local:restarted).futures);
      assert.match(notice(),/새로 시작을 취소했습니다/);
    }
  }
});

test('옛 JSON 전체 복원은 달러선물 보관 이력 대체를 확인하고 기존 이력을 복구본에 남긴다',async()=>{
  const {base,local}=restartSyncFixtures('fill'),h=harness({local,connect:false,stored:{'test-state':JSON.stringify(local)}});
  let message='';h.context.confirm=text=>(message=text,true);h.context.alert=()=>{};
  await h.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(base)}],value:'example.json'}});
  assert.match(message,/보관 이력이 없으면 화면에서 사라집니다/);
  assert.equal(h.context.state.futures.buyPlanArchive,undefined);
  assert.deepEqual(JSON.parse(h.items.get('etf-planner-sync-recovery'))[0].futures,local.futures);
});

test('달러선물 재시작 충돌: 복구본 쓰기 실패 시 옛 원본·재시작 기록을 덮어쓰지 않는다',async()=>{
  const {base,local,changed}=restartSyncFixtures('fill');
  const h=harness({local:base,connect:false,stored:{'test-state':JSON.stringify(base)}});
  h.context.state=structuredClone(local);h.items.set('test-state',JSON.stringify(changed));
  const restore=failStorageWrites(h,['etf-planner-sync-recovery']);
  assert.equal(vm.runInContext('save()',h.context),false);
  assert.deepEqual(restartSyncRead(h.context.state.futures),local.futures);
  assert.deepEqual(JSON.parse(h.items.get('test-state')).futures,changed.futures);
  restore();assert.equal(vm.runInContext('save()',h.context),true);
  assert.deepEqual(restartSyncRead(h.context.state.futures),changed.futures);
  assert.deepEqual(JSON.parse(h.items.get('etf-planner-sync-recovery'))[0].futures,local.futures);
});

test('달러선물 재시작은 더 늦은 자동 시세만 반영한 기기 탭·단독 원격과 합쳐도 유지된다',async()=>{
  const {base,local}=restartSyncFixtures('restart-only');
  const writer=harness({local:base,connect:false}),make=(doc,price,day)=>{
    writer.context.quoteDoc=structuredClone(doc);
    writer.context.prices={updatedAt:`2026-12-0${day}T01:00:00Z`,fx:{USDKRW:{kind:'현물환율',asOf:`2026-12-0${day}`,ma:{},close:price,closes:{D:Array(25).fill(price)}}}};
    assert.equal(vm.runInContext('fillPrices(quoteDoc,prices)',writer.context),true);
    return restartSyncRead(writer.context.quoteDoc);
  };
  const baseline=make(base,1301,7),restarted=make(local,1301,7),quote=make(baseline,1304,8),expected=make(restarted,1304,8);
  for(const reverse of [false,true])for(const route of ['tab-save','tab-absorb','remote']){
    const [mine,theirs]=reverse?[quote,restarted]:[restarted,quote];
    const remote=route==='remote';
    const original=remote?mine:baseline;
    const h=harness({local:original,connect:remote,remote:theirs,base:snap(baseline),stored:{'test-state':JSON.stringify(original)}});
    if(remote){
      await h.restored();
      assert.deepEqual(h.remoteData().futures,expected.futures,`${route} ${reverse}`);
    }else{
      h.context.state=structuredClone(mine);h.items.set('test-state',JSON.stringify(theirs));
      vm.runInContext(route==='tab-save'?'save()':'absorbPlanner()',h.context);
    }
    assert.deepEqual(restartSyncRead(h.context.state.futures),expected.futures,`${route} ${reverse}`);
    assert.equal(h.items.has('etf-planner-sync-recovery'),false);
    assert.equal(vm.runInContext('futureBuyRestartNotice',h.context),'');
  }
  // 자동 시세까지 갱신했어도 실제 체결·직접 편집을 섞으면 기존 세대 기록을 보호한다.
  for(const alter of [f=>f.levels[0].price=1305,f=>f.baselinePnl=4321,f=>f.positions[0].contracts=2,f=>f.levels[0].tranches[0].executionPrice=1299]){
    const edited=structuredClone(quote);alter(edited.futures);
    const h=harness({local:restarted,connect:false});
    h.context.fixture=[restarted,edited,baseline];
    const chosen=vm.runInContext('mergePlannerFutures(...fixture)',h.context);
    assert.deepEqual(restartSyncRead(chosen.value.futures),edited.futures);
    assert.deepEqual(restartSyncRead(chosen.futureRestartDiscarded.futures),restarted.futures);
  }
});

test('달러선물 재시작은 보유 0·마지막 손절 월물의 이동평균과 손절 단계 시세만 갱신해도 유지된다',()=>{
  const {base,local}=restartSyncFixtures('restart-only');
  for(const d of [base,local]){
    const f=d.futures;f.positions=[];
    f.rebuy={currentPrice:1295,floorLine:'32일선',floorPrice:1310,auto:{at:'2026-12-07T01:00:00Z','60일선':1350},
      cuts:[{month:'202612',contracts:1,price:1250,settlementPrice:1280}],
      stages:[{name:'60일선',price:1350}]};
    f.buyPlan.endLine='60일선';
  }
  const h=harness({local,connect:false}),quote=structuredClone(base),expected=structuredClone(local);
  h.context.values={base,local,quote,expected,prices:{updatedAt:'2026-12-08T01:00:00Z',
    fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-08',close:1301,ma:{},closes:{D:[...Array(28).fill((1355*60-1320*32)/28),...Array(7).fill((1320*32-1304*25)/7),...Array(25).fill(1304)]}}}}};
  const actual=vm.runInContext(`(()=>{
    const {base,local,quote,expected,prices}=values;
    fillPrices(quote,prices);fillPrices(expected,prices);
    return mergePlannerFutures(local,quote,base);
  })()`,h.context);
  assert.equal(quote.futures.levels[0].price,1304);
  assert.equal(quote.futures.rebuy.currentPrice,1301);
  assert.equal(quote.futures.rebuy.floorPrice,1320);
  assert.equal(actual.futureRestartDiscarded,undefined);
  assert.deepEqual(restartSyncRead(actual.value.futures),restartSyncRead(expected.futures));
});

test('달러선물 재시작: 현물 종료 2개월선과 같은 회차 시세는 탭·원격에서 보관과 재시작을 유지한다',async()=>{
  for(const retained of [false,true])for(const reverse of [false,true])for(const route of ['tab-save','tab-absorb','remote']){
    const {base,local}=restartSyncFixtures('restart-only');
    for(const {futures:f} of [base,local]){
      f.positions=[];
      f.rebuy={cuts:[{month:'202612',contracts:1,price:1250,settlementPrice:1280}]};
      Object.assign(f.buyPlan,{endLine:'2개월선',endPrice:1350,units:['일선','개월선']});
      f.levels.push({days:2,unit:'개월선',price:1350,contracts:0,tranches:[]});
      if(retained)f.auto={at:'2026-12-07T01:00:00Z','2개월선':1350,'buyPlanEnd:2개월선':1350};
    }
    const writer=harness({local:base,connect:false}),make=doc=>{
      writer.context.spotFixture={doc:structuredClone(doc),prices:{updatedAt:'2026-12-08T01:00:00Z',
        futures:{'202612':{asOf:'2026-12-08',close:1303,ma:{'25일선':1304}}},
        fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-08',close:1370,ma:{},closes:{M:[1350,1370],D:Array(25).fill(1304)}}}}};
      assert.equal(vm.runInContext('fillPrices(spotFixture.doc,spotFixture.prices)',writer.context),true);
      return restartSyncRead(writer.context.spotFixture.doc);
    };
    const quote=make(base),expected=make(local),label=`${route} ${reverse} ${retained}`;
    assert.equal(quote.futures.levels.find(l=>l.days===2&&l.unit==='개월선'&&!l.planEnd).price,retained?1360:1350,label);
    assert.equal(quote.futures.buyPlan.endPrice,1360,label);
    const [mine,theirs]=reverse?[quote,local]:[local,quote],remote=route==='remote',initial=remote?mine:base;
    const h=harness({local:initial,connect:remote,remote:theirs,base:snap(base),stored:{'test-state':JSON.stringify(initial)}});
    if(remote){
      await h.restored();
      assert.deepEqual(h.remoteData().futures,expected.futures,label);
    }else{
      h.context.state=structuredClone(mine);h.items.set('test-state',JSON.stringify(theirs));
      vm.runInContext(route==='tab-save'?'save()':'absorbPlanner()',h.context);
    }
    assert.deepEqual(restartSyncRead(h.context.state.futures),expected.futures,label);
    assert.equal(h.items.has('etf-planner-sync-recovery'),false,label);
    assert.equal(vm.runInContext('futureBuyRestartNotice',h.context),'',label);
  }
});

test('달러선물 재시작: 현물 월선·시선 종료값은 같은 이름의 회차 시세도 갱신한다',()=>{
  for(const [endLine,unit] of [['2개월선','개월선'],['60선','선']]){
    const {base,local}=restartSyncFixtures('restart-only');
    for(const {futures:f} of [base,local]){
      f.buyPlan={...f.buyPlan,endLine,endPrice:1350,units:['선','일선','개월선'],
        ...(unit==='선'?{startLine:'25선'}:{})};
      f.levels.push({days:parseInt(endLine),unit,price:1350,contracts:0,tranches:[]});
      f.auto={...f.auto,at:'2026-12-07T01:00:00Z',[endLine]:1350};
      if(unit==='선')f.levels.push({days:25,unit,price:1304,contracts:0,tranches:[]});
    }
    const h=harness({local,connect:false}),quoted=structuredClone(base),expected=structuredClone(local);
    h.context.values={base,local,quoted,expected,prices:{updatedAt:'2026-12-08T01:00:00Z',
      futures:{'202612':{asOf:'2026-12-08',close:1303,ma:{[endLine]:1365,'25일선':1304}}},
      fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-08',close:1370,ma:{'25선':1304,'60선':1365},closes:{M:[1360,1370],D:Array(25).fill(1304)}}}}};
    const actual=vm.runInContext(`(()=>{
      const {base,local,quoted,expected,prices}=values;
      fillPrices(quoted,prices);fillPrices(expected,prices);
      return mergePlannerFutures(local,quoted,base);
    })()`,h.context);
    assert.equal(quoted.futures.levels.find(l=>l.days===parseInt(endLine)&&l.unit===unit&&!l.planEnd).price,1365);
    assert.equal(quoted.futures.buyPlan.endPrice,1365);
    assert.equal(actual.futureRestartDiscarded,undefined);
    assert.deepEqual(restartSyncRead(actual.value.futures),restartSyncRead(expected.futures));
  }
});

test('증거금률 없는 옛 백업·입력된 백업은 실제 복원과 원격 동기화를 지나도 필드 유무를 보존한다',async()=>{
  const old=empty(),withRate={...old,futures:{...old.futures,marginRateRecord:[5,'2026-12-04T06:45:00.000Z']}};
  const h=harness({connect:false});h.context.alert=()=>{};h.context.confirm=()=>true;
  const restore=async value=>h.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(value)}],value:'backup.json'}});
  await restore(old);
  assert.equal(Object.hasOwn(JSON.parse(h.items.get('test-state')).futures,'marginRateRecord'),false);
  await restore(withRate);
  assert.deepEqual(JSON.parse(h.items.get('test-state')).futures.marginRateRecord,withRate.futures.marginRateRecord);
  assert.equal(vm.runInContext('isBlank(dataSnapshot())',h.context),false,'요율만 입력한 기기도 빈 기기로 취급하지 않는다');
  let backup;h.context.downloadJson=value=>{backup=JSON.parse(JSON.stringify(value));};h.elements.get('exportBtn').onclick();
  assert.deepEqual(backup.futures.marginRateRecord,withRate.futures.marginRateRecord);
  h.items.set('etf-planner-data-repo',REPO);h.items.set('etf-planner-github-token','test-token');h.context.loadConfig();await h.run();
  assert.deepEqual(h.remoteData().futures.marginRateRecord,withRate.futures.marginRateRecord);
  await restore(old);
  assert.equal(Object.hasOwn(JSON.parse(h.items.get('test-state')).futures,'marginRateRecord'),false);
});

test('락한 시세 계산 파일을 바꾸지 않고 플래너 캐시에 검증된 거래소 달력만 보존한다',()=>{
  const h=harness({connect:false});
  h.context.raw={updatedAt:'2026-12-04T07:00:00Z',stocks:{},futures:{},
    usdFuturesCalendar:{days:{'2026-12-04':false,'2026-12-07':true,'2026-02-30':true,'2027-12-05':true,other:false},unused:'not copied'}};
  const accept=repo=>{h.context.cfg={repo};vm.runInContext('acceptPlannerPrices(cfg,raw,"fake-calendar-etag")',h.context);return JSON.parse(h.items.get('etf-planner-prices'));};
  assert.deepEqual(accept(REPO).usdFuturesCalendar,{days:{'2026-12-04':false,'2026-12-07':true}});
  h.context.raw.usdFuturesCalendar={days:{'2026-12-07':false}};h.context.raw.updatedAt='2026-12-05T07:00:00Z';
  assert.deepEqual(accept(REPO).usdFuturesCalendar,{days:{'2026-12-04':false,'2026-12-07':false}});
  assert.deepEqual(accept('other/records').usdFuturesCalendar,{days:{'2026-12-07':false}});
});

test('재시작 충돌의 독립 증거금률 변경·삭제는 양쪽 순서 실제 동기화에서 따로 보존',async()=>{
  const initial=[5,'2026-12-01T00:00:00.000Z'],after=[6,'2026-12-08T00:00:00.000Z'];
  for(const action of ['fill','restart-only'])for(const reverse of [false,true])for(const clear of [false,true]){
    const {base,local:restarted,changed}=restartSyncFixtures(action);
    for(const doc of [base,restarted,changed])doc.futures.marginRateRecord=initial;
    const editing=(action==='fill'?restarted:changed).futures;
    if(clear)delete editing.marginRateRecord;else editing.marginRateRecord=after;
    const [local,remote]=reverse?[changed,restarted]:[restarted,changed];
    const h=harness({local,remote,base:snap(base),stored:{'test-state':JSON.stringify(local)}});
    await h.restored();
    const actual=h.remoteData().futures;
    const expected={...(action==='fill'?changed:restarted).futures};
    if(clear)delete expected.marginRateRecord;else expected.marginRateRecord=after;
    assert.deepEqual(actual,expected,`${action}, reverse=${reverse}, clear=${clear}`);
    assert.deepEqual(JSON.parse(h.items.get('test-state')).futures,expected);
    const notice=vm.runInContext('futureBuyRestartNotice',h.context);
    if(action==='fill')assert.match(notice,/새로 시작을 취소했습니다/);else assert.equal(notice,'');
  }
});

test('재시작·체결 경합에서 서로 바꾼 증거금률은 선택한 기기의 한 쌍을 적용',async()=>{
  for(const side of ['keepLocal','keepRemote'])for(const clear of [null,'local','remote']){
    const {base,local,changed:remote}=restartSyncFixtures('fill'),iso='2026-12-01T00:00:00.000Z';
    base.futures.marginRateRecord=[5,iso];
    local.futures.marginRateRecord=[6,'2026-12-03T00:00:00.000Z'];
    remote.futures.marginRateRecord=[7,'2026-12-05T00:00:00.000Z'];
    if(clear)delete (clear==='local'?local:remote).futures.marginRateRecord;
    const h=harness({local,remote,base:snap(base),stored:{'test-state':JSON.stringify(local)}});
    const running=h.restored();
    for(let i=0;i<40&&!h.elements.get(side)?.onclick;i++)await new Promise(resolve=>setImmediate(resolve));
    h.elements.get(side).onclick();
    await running;
    const expected=side==='keepRemote'?remote.futures.marginRateRecord:local.futures.marginRateRecord;
    for(const doc of [h.remoteData(),JSON.parse(h.items.get('test-state'))]){
      assert.deepEqual(doc.futures.marginRateRecord,expected);
      assert.equal(Object.hasOwn(doc.futures,'marginRateRecord'),expected!==undefined);
      assert.deepEqual(doc.futures.positions,remote.futures.positions,'기존 회차 보유 우선 규칙은 그대로');
      assert.equal(doc.futures.buyPlanEpoch,undefined);
    }
  }
});

test('플래너 일반 조회가 앞선 자산 404 이후 복구하고 304·오류는 기존 응답을 유지한다',async()=>{
  const {h,run,raw}=await sharedChartPrices();
  const month='202612',day='2026-12-10';
  const doc={...raw,updatedAt:day+'T02:00:00Z',futures:{[month]:{kind:'달러선물',asOf:day,close:1350,ma:{}}}};
  const remote=(etag,value)=>({etag,text:JSON.stringify(value)});
  const source=()=>run('futuresMarginPriceSource(priceData,assetStore.futuresPriceCache,assetStore.priceRepo)?.futures["202612"]?.close');
  h.server.prices=remote('"future"',doc);
  await run('readPrices()');
  assert.equal(source(),1350);
  run('assetStore.acceptPrices(assetStore.config(),null)');
  assert.equal(source(),undefined);
  h.server.priceStatus=503;await run('readPrices()');
  assert.equal(source(),undefined);
  h.server.priceStatus=0;await run('readPrices()');
  assert.equal(source(),1350,'같은 ETag라도 404 복구에는 원문이 필요');
  h.server.priceStatus=304;await run('readPrices()');
  assert.equal(source(),1350);
  h.server.priceStatus=404;await run('readPrices()');
  assert.equal(source(),undefined);
  assert.equal(run('assetStore.prices'),null);
  assert.equal(run('assetStore.futuresPriceCache.futuresFileMissing'),true);
});

test('다른 탭에서 새 응답을 받은 뒤 늦은 플래너 200·404는 양쪽 시세와 차트에 쓰지 않는다',async()=>{
  for(const status of [200,404]){
    let release,hold=false;
    const {h,run,raw}=await sharedChartPrices(async(url,options,request)=>{
      const response=await request(url,options);
      if(hold&&new URL(url).pathname===PRICE_FILE){
        hold=false;return new Promise(resolve=>{release=()=>resolve(response);});
      }
      return response;
    });
    const month='202612',day='2026-12-10';
    const doc=close=>({...raw,updatedAt:day+'T02:00:00Z',futures:{[month]:{kind:'달러선물',asOf:day,close,ma:{}}}});
    h.server.prices={etag:'"delayed"',text:JSON.stringify(doc(1300))};
    h.server.priceStatus=status===404?404:0;hold=true;
    const delayed=run('readPrices()');await waitFor(()=>release);
    h.server.priceStatus=0;h.server.prices={etag:'"fresh"',text:JSON.stringify(doc(1350))};
    const peer=harness({connect:true,items:h.items,server:h.server,assetRecord:h.server.assetRecord});
    await peer.restored();
    const caches=['etf-planner-prices','etf-planner-assets-prices',CHART_KEY],saved=caches.map(key=>h.items.get(key));
    assert.equal(JSON.parse(saved[0]).futures[month].close,1350);
    assert.equal(JSON.parse(saved[1]).futures[month].close,1350);
    release();await delayed;
    assert.deepEqual(caches.map(key=>h.items.get(key)),saved,`늦은 ${status}는 다른 탭이 확인한 같은 파일을 덮지 않음`);
  }
});

test('플래너 즉시수집의 늦은 결과는 읽기 시작 뒤 확인한 404를 되돌리지 않는다',async()=>{
  const {h,run,finish}=await collectionAfterOwnChartWrite();
  h.server.priceStatus=404;
  await run('readPrices()');
  assert.equal(run('assetStore.futuresPriceCache.futuresFileMissing'),true);
  const recover=await finish();
  assert.ok(!h.items.has('etf-planner-prices'));
  assert.equal(run('assetStore.futuresPriceCache.futuresFileMissing'),true);
  assert.equal(run('assetStore.prices'),null);
  recover();
  h.server.priceStatus=0;
  await h.elements.get('refreshPricesBtn').onclick();
  assert.equal(run('assetStore.prices.stocks.FAKEA.close'),130,'404 이후 새로 보낸 내 수집본 조회는 복구 가능');
});

test('같은 탭에서 수동 조회 뒤 시작한 자동 404가 더 늦게 끝나도 파일 없음으로 반영한다',async()=>{
  let release200,release404,hold200=false,hold404=false;
  const {h,run,raw}=await sharedChartPrices(async(url,options,request)=>{
    const response=await request(url,options);
    if(new URL(url).pathname===PRICE_FILE){
      if(hold200&&response.status===200){hold200=false;return new Promise(resolve=>{release200=()=>resolve(response);});}
      if(hold404&&response.status===404){hold404=false;return new Promise(resolve=>{release404=()=>resolve(response);});}
    }
    return response;
  });
  const month='202612',day='2026-12-10';
  const current={...raw,updatedAt:day+'T02:00:00Z',futures:{[month]:{kind:'달러선물',asOf:day,close:1350,ma:{}}}};
  h.items.set('etf-planner-collection-request-token','fake-issues-token');
  h.items.set('etf-planner-collection-data-repo',REPO);
  h.items.set('etf-planner-sync-base:'+REPO,run('dataSnapshot()'));
  run('loadConfig()');
  h.server.prices={etag:'"manual"',text:JSON.stringify(current)};
  hold200=true;
  const manual=h.elements.get('refreshPricesBtn').onclick();await waitFor(()=>release200);assert.ok(release200);
  h.server.priceStatus=404;hold404=true;
  const latest=run('readPrices()');await waitFor(()=>release404);assert.ok(release404);
  release200();await manual;
  assert.equal(JSON.parse(h.items.get('etf-planner-prices')).futures[month].close,1350);
  release404();await latest;
  assert.equal(h.items.has('etf-planner-prices'),false,'수동 조회보다 나중에 시작한 404는 유지한다');
  assert.equal(JSON.parse(h.items.get('etf-planner-assets-prices')).futuresFileMissing,true);
});
test('다른 탭에서 더 나중에 받은 404는 먼저 시작한 수동 응답을 대체한다',async()=>{
  let release200,release404,hold200=false;
  const {h,run,raw}=await sharedChartPrices(async(url,options,request)=>{
    const response=await request(url,options);
    if(new URL(url).pathname===PRICE_FILE){
      if(hold200&&response.status===200){hold200=false;return new Promise(resolve=>{release200=()=>resolve(response);});}
    }
    return response;
  });
  const month='202612',day='2026-12-10';
  const current={...raw,updatedAt:day+'T02:00:00Z',futures:{[month]:{kind:'달러선물',asOf:day,close:1350,ma:{}}}};
  h.items.set('etf-planner-collection-request-token','fake-issues-token');
  h.items.set('etf-planner-collection-data-repo',REPO);
  h.items.set('etf-planner-sync-base:'+REPO,run('dataSnapshot()'));
  run('loadConfig()');
  h.server.prices={etag:'"manual"',text:JSON.stringify(current)};
  const simulated=priceTestLocks();h.context.navigator={locks:simulated.locks};
  hold200=true;
  const manual=h.elements.get('refreshPricesBtn').onclick();await waitFor(()=>release200);assert.ok(release200);
  h.server.priceStatus=404;
  const peer=harness({connect:true,items:h.items,server:h.server,assetRecord:h.server.assetRecord,
    fetcher:async(url,options,request)=>{
      const response=await request(url,options);
      if(new URL(url).pathname===PRICE_FILE&&response.status===404)return new Promise(resolve=>{release404=()=>resolve(response);});
      return response;
    }});
  peer.context.navigator={locks:simulated.locks};
  const latest=peer.restored();await waitFor(()=>release404);assert.ok(release404);
  release200();await manual;
  assert.equal(JSON.parse(h.items.get('etf-planner-prices')).futures[month].close,1350);
  release404();await latest;
  assert.equal(h.items.has('etf-planner-prices'),false,'수동 조회보다 나중에 시작한 404는 유지한다');
  assert.equal(JSON.parse(h.items.get('etf-planner-assets-prices')).futuresFileMissing,true);
});
test('동일 시각 수동 응답을 고른 뒤에도 이미 확인한 더 나중 자동 200의 순서는 유지한다',async()=>{
  let release200,release404,hold200=false;
  const {h,run,raw}=await sharedChartPrices(async(url,options,request)=>{
    const response=await request(url,options);
    if(new URL(url).pathname===PRICE_FILE){
      if(hold200&&response.status===200){hold200=false;return new Promise(resolve=>{release200=()=>resolve(response);});}
    }
    return response;
  });
  const month='202612',day='2026-12-10';
  const current={...raw,updatedAt:day+'T02:00:00Z',futures:{[month]:{kind:'달러선물',asOf:day,close:1350,ma:{}}}};
  h.items.set('etf-planner-collection-request-token','fake-issues-token');
  h.items.set('etf-planner-collection-data-repo',REPO);
  h.items.set('etf-planner-sync-base:'+REPO,run('dataSnapshot()'));
  run('loadConfig()');
  h.server.prices={etag:'"manual"',text:JSON.stringify(current)};
  hold200=true;
  const manual=h.elements.get('refreshPricesBtn').onclick();await waitFor(()=>release200);assert.ok(release200);
  h.server.priceStatus=404;
  const peer=harness({connect:true,items:h.items,server:h.server,assetRecord:h.server.assetRecord,
    fetcher:async(url,options,request)=>{
      const response=await request(url,options);
      if(new URL(url).pathname===PRICE_FILE&&response.status===404)return new Promise(resolve=>{release404=()=>resolve(response);});
      return response;
    }});
  const latest=peer.restored();await waitFor(()=>release404);assert.ok(release404);
  h.server.priceStatus=0;
  h.server.prices={etag:'"ordinary-latest"',text:JSON.stringify(current)};
  const freshest=harness({connect:true,items:h.items,server:h.server,assetRecord:h.server.assetRecord});
  await freshest.restored();
  assert.equal(JSON.parse(h.items.get('etf-planner-prices')).etag,'"ordinary-latest"');
  release200();await manual;
  assert.equal(JSON.parse(h.items.get('etf-planner-prices')).futures[month].close,1350);
  release404();await latest;
  assert.equal(h.items.has('etf-planner-prices'),true,'수동 응답 표시는 이미 확인한 나중 자동 조회의 근거를 지우지 않는다');
  assert.ok(JSON.parse(h.items.get('etf-planner-assets-prices')).futures[month]);
});

const sharedPricesKey='etf-planner-assets-prices', plannerPricesKey='etf-planner-prices';
function priceTestLocks(){
  // 실제 잠금의 대기·해제만 흉내 낸다. 응답을 보류해도 다른 탭이 조회를 발행할 수 있어야 한다.
  let lockTail=Promise.resolve(),afterLock;
  const leases=new Set();
  const locks={query:async()=>({held:[...leases].map(name=>({name}))}),request(name,change){
    if(name.startsWith(sharedPricesKey+':read:')){
      assert.ok(!leases.has(name),'조회별 잠금 이름은 같은 출처에서 고유하다');
      leases.add(name);return Promise.resolve().then(change).finally(()=>leases.delete(name));
    }
    assert.equal(name,sharedPricesKey);
    const result=lockTail.then(change);
    lockTail=result.catch(()=>{});
    const after=afterLock;afterLock=null;
    return after?result.then(after):result;
  }};
  return {locks,afterNextLock:fn=>{afterLock=fn;}};
}
async function priceConfirmationTabs({skew=0,tabCount=3}={}){
  const {h,run,raw}=await sharedChartPrices();
  const month='202612',day='2026-12-10';
  const doc=close=>({...raw,updatedAt:day+'T02:00:00Z',futures:{[month]:{kind:'달러선물',asOf:day,close,ma:{}}}});
  const original={etag:'"current"',text:JSON.stringify(doc(1350))};
  h.server.prices=original;await run('readPrices()');
  const requests=[];
  const tabs=[];
  const {locks,afterNextLock}=priceTestLocks();
  for(let i=0;i<tabCount;i++){
    const tab=harness({connect:true,items:h.items,server:h.server,assetRecord:h.server.assetRecord,
      fetcher:async(url,options,request)=>{
        if(new URL(url).pathname!==PRICE_FILE)return request(url,options);
        const hold=requests[i]?.hold;
        const response=await request(url,options);
        requests[i]={etag:options.headers['If-None-Match'],status:response.status,hold:null};
        return hold?new Promise(resolve=>{requests[i].release=()=>resolve(response);}):response;
      }});
    await tab.restored();
    tab.context.navigator={locks};
    tabs.push(tab);
  }
  // 탭마다 실제 발행 순서가 다르도록 가짜 시계를 공유한다. 동일 ms에 우연히 묶이지 않게 한다.
  let clock=Date.now()+1000;
  for(const [i,tab] of tabs.entries())tab.context.Date=class extends Date{static now(){return clock-(i===1?skew:0);}};
  const issue=(i,route,status,hold=false)=>{
    clock+=100;
    h.server.priceStatus=status;requests[i]={hold};
    const tab=tabs[i],pending=route==='manual'?tab.elements.get('refreshPricesBtn').onclick():
      vm.runInContext(route==='assets'?'assetStore.sync()':route==='asset-manual'?'assetStore.refreshPrices()':'readPrices()',tab.context);
    return pending;
  };
  const cache=()=>{const {futuresIssued,...file}=JSON.parse(h.items.get(sharedPricesKey));return file;};
  const release=async i=>{await waitFor(()=>requests[i]?.release);requests[i].release();};
  const started=async i=>{await waitFor(()=>requests[i]?.release);};
  return {h,original,doc,requests,issue,release,started,cache,month,tabs,afterNextLock};
}

test('조건부 304는 양쪽 화면 네 조합에서 먼저 시작한 404·200을 차단한다',async()=>{
  for(const from of ['assets','planner'])for(const to of ['assets','planner'])for(const status of [404,200]){
    const f=await priceConfirmationTabs(),previous=f.cache();
    f.h.server.prices={etag:'"older-response"',text:JSON.stringify(f.doc(1230))};
    const earlier=f.issue(0,from,status===404?404:0,true);await f.started(0);
    f.h.server.prices=f.original;await f.issue(1,to,0);
    assert.deepEqual([f.requests[1].etag,f.requests[1].status],['"current"',304],`${from} → ${to}`);
    const confirmed=f.cache();
    await f.release(0);await earlier;
    assert.equal(f.cache()?.futures?.[f.month]?.close,1350,`${from} → ${to}, 늦은 ${status}`);
    assert.deepEqual(f.cache(),confirmed);
    assert.equal(confirmed.futuresRead,previous.futuresRead,'304는 파일 반영 시각을 바꾸지 않음');
    assert.ok(confirmed.futuresPoll>previous.futuresPoll,'조건부 304가 조회 순서를 남겨야 함');
    assert.ok(f.h.items.has(plannerPricesKey));
  }
});


test('확정된 304보다 오래된 304는 확인 순서를 되돌리지 않는다: 자산 304·404·304 경합',async()=>{
  const f=await priceConfirmationTabs();
  const old304=f.issue(0,'assets',0,true);await f.started(0);
  const old404=f.issue(1,'assets',404,true);await f.started(1);
  await f.issue(2,'assets',0);
  const confirmed=f.cache();
  await f.release(0);await old304;
  await f.release(1);await old404;
  assert.deepEqual(f.cache(),confirmed);
  assert.equal(f.cache().futures[f.month].close,1350);
});

test('공유 자산 캐시와 태그가 같아도 새 플래너 캐시와 일치하지 않는 304는 버린다',async()=>{
  const f=await priceConfirmationTabs();
  const restore=failStorageWrites(f.tabs[0],[sharedPricesKey],(_,raw)=>JSON.parse(raw).etag==='"planner-replacement"');
  f.h.server.prices={etag:'"planner-replacement"',text:JSON.stringify(f.doc(1400))};
  await f.issue(0,'planner',0);restore();
  const previous=f.cache();
  assert.equal(previous.etag,'"current"');
  const planner=JSON.parse(f.h.items.get(plannerPricesKey));
  assert.equal(planner.etag,'"planner-replacement"');
  assert.ok(planner.futuresRead>previous.futuresRead);
  await f.issue(1,'assets',304);
  assert.equal(f.requests[1].etag,'"current"');
  assert.deepEqual(f.cache(),previous);
});

test('거부된 플래너 304는 순서·봉은 유지하면서 이전 시세 확인 실패 안내를 걷는다',async()=>{
  const f=await priceConfirmationTabs(),tab=f.tabs[1];
  await f.issue(1,'planner',503);
  assert.match(tab.elements.get('priceStatus').textContent,/시세 확인 실패/);
  f.h.server.prices={etag:'"asset-replacement"',text:JSON.stringify(f.doc(1400))};
  await f.issue(0,'assets',0);
  const previous=f.cache(),chart=f.h.items.get(CHART_KEY);
  await f.issue(1,'planner',304);
  assert.deepEqual([f.requests[1].etag,f.requests[1].status],['"current"',304]);
  assert.deepEqual(f.cache(),previous);
  assert.equal(f.h.items.get(CHART_KEY),chart);
  assert.match(tab.elements.get('priceStatus').textContent,/시세 파일/);
  assert.doesNotMatch(tab.elements.get('priceStatus').textContent,/시세 확인 실패/);
});

test('304 뒤 무조건부로 다시 받은 304는 이전 요청 ETag를 확인한 것으로 기록하지 않는다',async()=>{
  const {h,run}=await chartPlanDuringPriceRead({retryStatus:304});
  const disk=JSON.parse(h.items.get(sharedPricesKey));
  assert.deepEqual(h.server.priceAsks.slice(1),['"p1"','"p1"',null]);
  assert.ok(disk.futuresPoll<disk.futuresIssued.order,'봉을 받으려 보낸 무조건부 응답은 새 확인 근거가 아님');
  assert.equal(run('plannerPurchaseHistory("FAKEB")'),undefined);
});

test('ETag 없는 파일의 무조건부 304는 저장 실패한 차트를 다시 쓰지 않는다',async()=>{
  const {h,run,raw}=await sharedChartPrices();
  const chart=h.items.get(CHART_KEY),recover=failStorageWrites(h,[CHART_KEY]);
  h.server.prices={etag:'',text:JSON.stringify(nextChartPrices(raw,120))};
  await run('readPrices(true)');recover();
  assert.equal(run('plannerCharts.etag'),'');
  assert.equal(run('plannerChartWritePending'),true);
  h.server.priceStatus=304;
  assert.equal(await run('readPrices()'),false);
  assert.equal(h.server.priceAsks.at(-1),null);
  assert.equal(h.items.get(CHART_KEY),chart);
  assert.equal(run('plannerChartWritePending'),true);
});

test('조회 예약을 저장 못해도 정상 캐시를 지우거나 실패한 조회를 확인하지 않는다',async()=>{
  const f=await priceConfirmationTabs({skew:150});
  const old=f.cache(),restore=failStorageWrites(f.tabs[1],[sharedPricesKey]);
  await f.issue(1,'planner',503);
  assert.deepEqual(f.cache(),old);
  await f.issue(1,'planner',0);
  assert.deepEqual(f.cache(),old,'디스크 쓰기 실패는 기존 파일을 지우지 않는다');
  const memory=()=>vm.runInContext('assetStore.prices.futuresPoll',f.tabs[1].context);
  f.tabs[1].fire('pageshow',{persisted:true});
  assert.ok(memory()<=old.futuresPoll,'발송하지 못한 조회는 재확인이 아님');
  restore();
  f.h.server.prices={etag:'"replacement"',text:JSON.stringify(f.doc(1420))};
  await f.issue(1,'planner',0);
  assert.equal(f.cache().futures[f.month].close,1420);
  await f.issue(1,'planner',404);
  assert.equal(f.cache().futuresFileMissing,true);
});

test('시세 발행 잠금 반환이 늦어도 실제 발송 순서대로 판단한다',async()=>{
  for(const from of ['assets','planner','asset-manual','manual'])for(const to of ['assets','planner'])
    for(const status of from.includes('manual')?[200]:[404,200]){
      const f=await priceConfirmationTabs({skew:150});
      let resume;
      f.afterNextLock(value=>new Promise(resolve=>{resume=()=>resolve(value);}));
      f.h.server.prices={etag:'"first"',text:JSON.stringify(f.doc(1230))};
      const delayed=f.issue(0,from,status===404?404:0,true);await waitFor(()=>resume);
      assert.ok(resume,'첫 잠금 작업을 완료한다');
      // 잠금 콜백은 끝났지만 호출자의 await는 아직 재개되지 않았다.
      const sentInLock=f.requests[0].status===status;
      f.h.server.prices=f.original;await f.issue(1,to,0);
      assert.equal(f.requests[1].status,304);
      const confirmed=f.cache();
      // 옛 구현이라면 이때 비로소 발송한다. 실제로 더 늦게 발송된 새 파일이어야 한다.
      f.h.server.prices={etag:'"newest"',text:JSON.stringify(f.doc(1420))};
      f.h.server.priceStatus=status===404?404:0;
      resume();await f.release(0);await delayed;
      assert.equal(sentInLock,true,`${from} → ${to} ${status}: 잠금을 풀기 전에 실제 파일 GET을 시작해야 한다`);
      if(!from.includes('manual'))assert.deepEqual(f.cache(),confirmed,'더 일찍 시작한 자동 응답은 늦어도 되돌리지 않는다');
    }
});

test('발송 순번 저장만 잠시 실패하면 네 조합에서 200·404를 보내지 않고 이후 정상 조회로 복구한다',async()=>{
  for(const from of ['assets','planner'])for(const to of ['assets','planner'])for(const status of [404,200]){
    const f=await priceConfirmationTabs({skew:150}),old=f.cache();
    let failures=0;
    const restore=failStorageWrites(f.tabs[0],[sharedPricesKey],(key,value)=>{
      const previous=JSON.parse(f.h.items.get(key));
      const next=JSON.parse(value);
      if(next.futuresIssued?.order===previous.futuresIssued?.order)return false;
      failures++;return failures===1;
    });
    f.h.server.prices={etag:'"stale"',text:JSON.stringify(f.doc(1230))};
    let settled=false;
    const first=f.issue(0,from,status===404?404:0,true).finally(()=>{settled=true;});
    await waitFor(()=>settled||f.requests[0]?.release);
    assert.equal(failures,1);restore();
    const sent=f.requests[0]?.status;
    f.h.server.prices=f.original;await f.issue(1,to,0);
    assert.equal(f.requests[1].status,304);
    const confirmed=f.cache();
    if(sent)await f.release(0);
    await first;
    assert.equal(sent,undefined,`${from} → ${to} ${status}: 공유되지 않은 발송 금지`);
    assert.deepEqual(f.cache(),confirmed);assert.ok(confirmed.futuresPoll>old.futuresPoll);
    f.h.server.prices={etag:'"recovered"',text:JSON.stringify(f.doc(1420))};
    await f.issue(0,from,0);
    assert.equal(f.cache().futures[f.month].close,1420);
  }
});

test('유효한 304의 공유 확인 쓰기가 실패하면 모든 탭 조합의 늦은 200·404를 보류한다',async()=>{
  for(const from of ['assets','planner'])for(const to of ['assets','planner'])for(const status of [404,200]){
    const f=await priceConfirmationTabs({skew:150}),old=f.cache(),chart=f.h.items.get(CHART_KEY);
    f.h.server.prices={etag:'"unverified-old"',text:JSON.stringify(f.doc(1230))};
    const waiting=f.issue(0,from,status===404?404:0,true);await f.started(0);
    let failed=0;
    const restore=failStorageWrites(f.tabs[1],[sharedPricesKey],(_,value)=>{
      if(JSON.parse(value).futuresPoll===old.futuresPoll)return false;
      failed++;return failed===1;
    });
    f.h.server.prices=f.original;await f.issue(1,to,0);restore();
    assert.deepEqual([f.requests[1].etag,f.requests[1].status],['"current"',304]);
    assert.equal(failed,1,'발행 예약은 성공하고 유효 304 확인 쓰기에만 실패');
    assert.deepEqual(f.cache(),old,'다른 탭이 보는 확인 번호나 파일은 아직 그대로');
    // 나중에 통신에 실패하더라도 아직 기록하지 못한 선행 확인의 근거는 지우지 않는다.
    await f.issue(2,'assets',503);
    await f.release(0);await waiting;
    assert.deepEqual(f.cache(),old,`${from} → ${to}: 늦은 ${status}`);
    assert.equal(f.h.items.get(CHART_KEY),chart);
    f.h.server.prices={etag:'"recovered"',text:JSON.stringify(f.doc(1420))};
    await f.issue(0,from,0);
    assert.equal(f.cache().futures[f.month].close,1420,'성공한 새 파일 조회로 복구');
    assert.deepEqual(JSON.parse(f.h.items.get(sharedPricesKey)).futuresIssued.pending,[]);
  }
});

test('자산 200·404 적용 쓰기에 실패해도 다른 탭의 늦은 파일이 먼저 확인한 캐시를 바꾸지 않는다',async()=>{
  for(const latest of [404,200]){
    const f=await priceConfirmationTabs(),old=f.cache();
    f.h.server.prices={etag:'"unverified-old"',text:JSON.stringify(f.doc(1230))};
    const waiting=f.issue(0,'planner',0,true);await f.started(0);
    const restore=failStorageWrites(f.tabs[1],[sharedPricesKey],(_,value)=>JSON.parse(value).futuresPoll!==old.futuresPoll);
    f.h.server.prices={etag:'"replacement"',text:JSON.stringify(f.doc(1420))};
    await f.issue(1,'assets',latest===404?404:0);restore();
    await f.release(0);await waiting;
    assert.deepEqual(f.cache(),old);
    const memory=vm.runInContext('assetStore.futuresPriceCache',f.tabs[1].context);
    if(latest===404)assert.equal(memory.futuresFileMissing,true);
    else assert.equal(memory.futures[f.month].close,1420);
    await f.issue(2,'planner',latest===404?404:0);
    if(latest===404)assert.equal(f.cache().futuresFileMissing,true);
    else assert.equal(f.cache().futures[f.month].close,1420);
  }
});

test('아직 진행 중인 새 조회가 뒤늦게 503으로 끝나도 앞서 도착한 유효 200·404를 반영한다',async()=>{
  for(const from of ['assets','planner'])for(const to of ['assets','planner'])for(const status of [404,200]){
    const f=await priceConfirmationTabs({skew:150});
    f.h.server.prices={etag:'"first-success"',text:JSON.stringify(f.doc(1420))};
    const first=f.issue(0,from,status===404?404:0,true);await f.started(0);
    const later=f.issue(1,to,503,true);await f.started(1);
    await f.release(0);await first;
    const applied=f.cache();
    if(status===404)assert.equal(applied.futuresFileMissing,true,`${from} → ${to}`);
    else assert.equal(applied.futures[f.month].close,1420,`${from} → ${to}`);
    await f.release(1);await later;
    assert.deepEqual(f.cache(),applied,'나중 조회의 503은 확인이 아님');
    assert.deepEqual(JSON.parse(f.h.items.get(sharedPricesKey)).futuresIssued.pending,[]);
  }
});

test('503의 미확정 순번 정리 쓰기만 한 번 실패해도 앞선 유효 200·404를 적용한다',async()=>{
  for(const from of ['assets','planner'])for(const to of ['assets','planner'])for(const status of [404,200]){
    const f=await priceConfirmationTabs({skew:150}),old=f.cache();
    f.h.server.prices={etag:'"first-success"',text:JSON.stringify(f.doc(1420))};
    const first=f.issue(0,from,status===404?404:0,true);await f.started(0);
    let trims=0;
    const restore=failStorageWrites(f.tabs[1],[sharedPricesKey],(key,value)=>{
      const before=JSON.parse(f.h.items.get(key)),next=JSON.parse(value);
      if(before.futuresIssued?.pending.length===2&&next.futuresIssued?.pending.length===1&&next.futuresPoll===old.futuresPoll){
        trims++;return trims===1;
      }
      return false;
    });
    await f.issue(1,to,503);restore();
    assert.ok(trims>=1,'503 번호 정리의 첫 쓰기만 실패');
    await f.release(0);await first;
    const current=f.cache();
    if(status===404)assert.equal(current.futuresFileMissing,true,`${from} → ${to}`);
    else assert.equal(current.futures[f.month].close,1420,`${from} → ${to}`);
  }
});

test('공유할 수 없었던 더 최신 200·404를 이전 수동 수집 영수증이 되돌리지 않는다',async()=>{
  for(const manual of ['asset-manual','manual'])for(const peer of ['assets','planner'])for(const latest of [404,200]){
    const f=await priceConfirmationTabs({skew:150}),old=f.cache();
    f.h.server.prices={etag:'"manual-older"',text:JSON.stringify(f.doc(1360))};
    const waiting=f.issue(0,manual,0,true);await f.started(0);
    const restore=failStorageWrites(f.tabs[1],[sharedPricesKey],(_,value)=>JSON.parse(value).futuresPoll!==old.futuresPoll);
    const newer={...f.doc(1420),updatedAt:'2026-12-10T03:00:00Z'};
    f.h.server.prices={etag:'"newer"',text:JSON.stringify(newer)};
    await f.issue(1,peer,latest===404?404:0);restore();
    await f.release(0);await waiting;
    assert.deepEqual(f.cache(),old,`${manual} → ${peer} ${latest}`);
    assertManualPriceDeferred(f,manual);
    await f.issue(2,'planner',latest===404?404:0);
    if(latest===404)assert.equal(f.cache().futuresFileMissing,true);
    else assert.equal(f.cache().futures[f.month].close,1420);
  }
});

test('시세 잠금이 한 번 거절되면 발송하지 않고 다음 정상 확인으로 복구한다',async()=>{
  for(const route of ['assets','planner']){
    const f=await priceConfirmationTabs(),old=f.cache();
    const locks=f.tabs[0].context.navigator.locks;
    f.tabs[0].context.navigator.locks={request:()=>Promise.reject(Error('synthetic lock failure'))};
    await f.issue(0,route,404);
    assert.equal(f.requests[0].status,undefined);
    assert.deepEqual(f.cache(),old);
    f.tabs[0].context.navigator.locks=locks;
    await f.issue(0,route,404);
    assert.equal(f.cache().futuresFileMissing,true);
  }
});

test('탭 시계가 뒤처져도 조건부 304는 네 조합에서 먼저 시작한 404·200을 차단한다',async()=>{
  for(const from of ['assets','planner'])for(const to of ['assets','planner'])for(const status of [404,200]){
    const f=await priceConfirmationTabs({skew:150}),previous=f.cache();
    f.h.server.prices={etag:'"older-response"',text:JSON.stringify(f.doc(1230))};
    const earlier=f.issue(0,from,status===404?404:0,true);await f.started(0);
    f.h.server.prices=f.original;await f.issue(1,to,0);
    assert.deepEqual([f.requests[1].etag,f.requests[1].status],['"current"',304],`${from} → ${to}`);
    const confirmed=f.cache();
    await f.release(0);await earlier;
    assert.equal(f.cache()?.futures?.[f.month]?.close,1350,`${from} → ${to}, 늦은 ${status}`);
    assert.deepEqual(f.cache(),confirmed);
    assert.equal(confirmed.futuresRead,previous.futuresRead,'304는 파일 반영 시각을 바꾸지 않음');
    assert.ok(confirmed.futuresPoll>previous.futuresPoll,'조건부 304가 조회 순서를 남겨야 함');
    assert.ok(f.h.items.has(plannerPricesKey));
  }
});

test('시계가 뒤처진 탭의 정상 후속 200·404는 네 조합에서 반영한다',async()=>{
  for(const from of ['assets','planner'])for(const to of ['assets','planner']){
    const f=await priceConfirmationTabs({skew:150});
    await f.issue(0,from,0);
    f.h.server.prices={etag:'"fresh"',text:JSON.stringify(f.doc(1420))};
    await f.issue(1,to,0);
    assert.equal(f.cache().futures[f.month].close,1420,`${from} → ${to}`);
    await f.issue(1,to,404);
    assert.equal(f.cache().futuresFileMissing,true,`${from} → ${to}`);
  }
});

test('조건부 304만 수동 200과 지연 자동 200·404 사이의 최신 확인을 남긴다',async()=>{
  for(const manual of ['asset-manual','manual'])for(const delayed of [404,200]){
    const f=await priceConfirmationTabs();
    f.h.server.prices={etag:'"manual"',text:JSON.stringify(f.doc(1360))};
    const waitingManual=f.issue(0,manual,0,true);await f.started(0);
    f.h.server.prices={etag:'"older-response"',text:JSON.stringify(f.doc(1230))};
    const waitingAuto=f.issue(1,'assets',delayed===404?404:0,true);await f.started(1);
    f.h.server.prices=f.original;await f.issue(2,'planner',0);
    assert.deepEqual([f.requests[2].etag,f.requests[2].status],['"current"',304]);
    await f.release(0);await waitingManual;
    assert.equal(f.cache().futures[f.month].close,1360);
    await f.release(1);await waitingAuto;
    assert.equal(f.cache()?.futures?.[f.month]?.close,1360,`${manual}, 늦은 ${delayed}`);
  }
});

test('조건부 304가 지연되는 동안 바뀐 200·404는 유지하고 실패는 확인 순서를 남기지 않는다',async()=>{
  for(const status of ['200','404','503','unconditional304']){
    const f=await priceConfirmationTabs(),previous=f.cache();
    if(status==='503'||status==='unconditional304'){
      const waiting=f.issue(0,'assets',404,true);await f.started(0);
      if(status==='unconditional304'){
        const key='etf-planner-assets-prices',raw=f.h.items.get(key);
        // 새로고침 여부 창의 강제 조회처럼 조건부를 보낼 수 없는 틀어진 캐시를 메모리에 둔다.
        f.h.items.set(key,JSON.stringify({...JSON.parse(raw),format:1}));
        const peer=harness({connect:false,items:f.h.items,server:f.h.server,assetRecord:f.h.server.assetRecord});
        f.h.server.priceStatus=304;await peer.restored();await vm.runInContext('assetStore.sync()',peer.context);
        assert.equal(f.h.server.priceAsks.at(-1),null);
        assert.equal(f.cache().futuresPoll,previous.futuresPoll);
      }else{
        await f.issue(1,'planner',503);
        assert.deepEqual(f.cache(),previous);
      }
      await f.release(0);await waiting;
      assert.equal(f.cache().futuresFileMissing,true,'실패나 무조건부 304는 옛 404를 막을 수 없음');
      continue;
    }
    const waiting=f.issue(0,'planner',0,true);await f.started(0);
    assert.deepEqual([f.requests[0].etag,f.requests[0].status],['"current"',304]);
    f.h.server.prices={etag:'"replacement"',text:JSON.stringify(f.doc(1400))};
    await f.issue(1,'assets',status==='404'?404:0);
    const current=f.cache();await f.release(0);await waiting;
    assert.deepEqual(f.cache(),current);
    if(status==='404')assert.equal(current.futuresFileMissing,true);
    else assert.equal(current.futures[f.month].close,1400);
  }
});

test('304 응답의 요청 ETag가 지금 공유 캐시와 다르면 뒤늦은 재확인으로 취급하지 않는다',async()=>{
  for(const route of ['planner','assets']){
    const f=await priceConfirmationTabs();
    f.h.server.prices={etag:'"replacement"',text:JSON.stringify(f.doc(1400))};
    await f.issue(0,'assets',0);
    const current=f.cache();
    await f.issue(1,route,304);
    assert.deepEqual([f.requests[1].etag,f.requests[1].status],['"current"',304],'다른 탭이 바꾼 ETag를 못 본 가짜 304');
    assert.deepEqual(f.cache(),current,'현재 공유 ETag가 다르면 조회 순서도 바꾸지 않음');
  }
});

test('앞선 유효 응답과 다음 503을 한 틱에 양쪽 순서로 받아도 확인된 파일만 적용한다',async()=>{
  for(const from of ['assets','planner'])for(const to of ['assets','planner'])for(const status of [404,200])for(const order of [[0,1],[1,0]]){
    const f=await priceConfirmationTabs({skew:150});
    f.h.server.prices={etag:'"earlier-valid"',text:JSON.stringify(f.doc(1420))};
    const first=f.issue(0,from,status===404?404:0,true);await f.started(0);
    const later=f.issue(1,to,503,true);await f.started(1);
    const tag=`${from} → ${to}: ${status}, 도착 ${order}`;
    assert.equal(f.requests[0].status,status,tag);assert.equal(f.requests[1].status,503,tag);
    for(const i of order)f.requests[i].release();
    await Promise.all([first,later]);
    if(status===404)assert.equal(f.cache().futuresFileMissing,true,tag);
    else assert.equal(f.cache().futures[f.month].close,1420,tag);
    assert.deepEqual(JSON.parse(f.h.items.get(sharedPricesKey)).futuresIssued.pending,[],tag);
  }
});

test('미확정 조회 32개 상한을 넘으면 먼저 보낸 응답을 보류하고 새 확인이 경계를 정리한다',async()=>{
  const f=await priceConfirmationTabs({tabCount:35}),before=f.cache();
  const issued=()=>JSON.parse(f.h.items.get(sharedPricesKey)).futuresIssued;
  const waiting=[],orders=[];
  for(let i=0;i<34;i++){
    waiting.push(f.issue(i,i%2?'assets':'planner',i===0?404:503,true));await f.started(i);
    assert.ok(f.requests[i].release,`${i}번 조회가 발송되어야 함`);
    orders.push(issued().order);
  }
  const overflow=issued();
  await f.release(0);await waiting[0];
  const afterOld=f.cache();
  f.h.server.prices=f.original;await f.issue(34,'assets',0);
  const afterConfirmation=issued(),confirmed=f.cache();
  for(let i=1;i<34;i++)f.requests[i].release();
  await Promise.all(waiting);
  assert.deepEqual(overflow.pending,orders.slice(2));
  assert.equal(overflow.uncertain,orders[1]);
  assert.deepEqual(afterOld,before,'잘린 미확정 번호보다 먼저 보낸 404는 보류');
  assert.equal(f.requests[34].status,304);
  assert.ok(confirmed.futuresPoll>orders.at(-1));
  assert.deepEqual(afterConfirmation.pending,[]);
  assert.equal(Object.hasOwn(afterConfirmation,'uncertain'),false);
  assert.deepEqual(f.cache(),confirmed,'나머지 503은 새 확인을 되돌리지 않는다');
});

function assertManualPriceDeferred(f,route){
  const tab=f.tabs[0];
  const message=route==='asset-manual'?vm.runInContext('assetStore.priceMessage',tab.context):tab.elements.get('priceRefreshStatus').textContent;
  assert.equal(vm.runInContext(route==='asset-manual'?'assetStore.priceRefreshing':'priceRefreshBusy',tab.context),false,route);
  assert.doesNotMatch(message,/시세 수집 (중|준비 중)/,route);
  assert.match(message,/수집 결과 반영을 보류/,route);
}

test('밀린 플래너 수동 조회는 같은 탭의 확인을 유지하고 자산 탭의 확인을 바로 따라간다',async t=>{
  for(const route of ['planner','assets'])for(const status of [200,404])await t.test(`${route} ${status}`,async()=>{
    const f=await priceConfirmationTabs(),tab=f.tabs[0],run=code=>vm.runInContext(code,tab.context);
    const notice=tab.elements.get('priceRefreshStatus'),detail=tab.elements.get('priceStatus');
    f.h.server.prices={etag:'"manual-older"',text:JSON.stringify(f.doc(1360))};
    const waiting=f.issue(0,'manual',0,true);await f.started(0);
    const releaseManual=f.requests[0].release;
    const newer={etag:'"newer"',text:JSON.stringify({...f.doc(1420),updatedAt:'2026-12-10T03:00:00Z'})};
    f.h.server.prices=status===404?null:newer;
    await f.issue(route==='planner'?0:1,route,0);
    assert.equal(f.requests[route==='planner'?0:1].status,status);
    assert.match(notice.textContent,/시세 수집 중/);
    const before=f.cache(),reads=f.h.server.priceAsks.length,requests=f.h.server.dispatches.length;
    if(route==='assets')assert.equal(run('priceData.etag'),'"current"');
    releaseManual();await waiting;
    assert.equal(run('priceRefreshBusy'),false);
    assert.equal(f.h.server.dispatches.length,requests,'맞춤은 수집 요청이 아닌 읽기만 수행');
    assert.equal(f.h.server.priceAsks.length-reads,route==='assets'?1:0);
    assert.doesNotMatch(notice.textContent,/반영을 보류|시세 수집 중/);
    if(status===404){
      assert.equal(run('priceData'),null);
      assert.equal(f.cache().futuresFileMissing,true);
      assert.equal(f.h.items.has(CHART_KEY),false);
      assert.match(detail.textContent,/시세 파일.*없어 현재가·기준가를 채우지 않습니다/);
      assert.equal(notice.textContent,detail.textContent);
    }else{
      assert.equal(run('priceData.etag'),newer.etag);
      assert.match(detail.textContent,/^시세 파일.*갱신/);
      assert.notEqual(notice.className,'warning');
      assert.ok(f.cache().futuresRead>=before.futuresRead);
      assert.equal(f.cache().etag,newer.etag);
    }
  });
});

// 수동 영수증을 먼저 잡고, 같은 함수가 이어서 요청한 GET의 실제 응답도 원하는 순서로 놓는다.
async function plannerCatchupRace(){
  const f=await priceConfirmationTabs(),tab=f.tabs[0],run=code=>vm.runInContext(code,tab.context);
  const setPrice=(etag,time,close)=>{
    f.h.server.prices={etag,text:JSON.stringify({
      ...f.doc(close),updatedAt:`2026-12-10T${time}:00:00Z`,
      stocks:{FAKEA:{kind:'해외',asOf:'2026-12-10',close,ma:{'25일선':close}}},
    })};
  };
  f.h.server.prices={etag:'"manual-older"',text:JSON.stringify(f.doc(1360))};
  const manual=f.issue(0,'manual',0,true);
  await f.started(0);assert.equal(typeof f.requests[0]?.release,'function');
  const releaseManual=f.requests[0].release;
  setPrice('"newer"','03',1420);
  await f.issue(1,'assets',0);
  const pauseNext=()=>{f.requests[0]={hold:true};};
  const reads=()=>f.h.server.priceAsks.length;
  const status=()=>tab.elements.get('priceRefreshStatus').textContent;
  const detail=()=>tab.elements.get('priceStatus').textContent;
  const startCatchup=async()=>{
    pauseNext();releaseManual();await f.started(0);
    assert.equal(typeof f.requests[0]?.release,'function');
    assert.equal(f.requests[0].status,200);
  };
  return {...f,tab,run,manual,setPrice,pauseNext,reads,status,detail,startCatchup,releaseManual};
}

test('플래너 수동 맞춤이 후속 확인에 밀리면 순서를 건너뛰지 않고 다시 확인한다',async t=>{
  for(const status of [304,404,200])await t.test(String(status),async()=>{
    const f=await plannerCatchupRace(),oldChart=f.h.items.get(CHART_KEY),start=f.reads();
    await f.startCatchup();
    if(status===404)f.h.server.prices=null;
    if(status===200)f.setPrice('"latest"','04',1450);
    await f.issue(1,'assets',0);
    assert.equal(f.requests[1].status,status);
    const confirmed=f.cache(),release=f.requests[0].release;
    f.pauseNext();release();await waitFor(()=>f.requests[0]?.release||!f.run('priceRefreshBusy'));
    const retry=f.requests[0]?.release;
    const beforeRetry={chart:f.h.items.get(CHART_KEY),cache:f.cache(),etag:f.run('priceData?.etag'),progress:f.status()};
    retry?.();await f.manual;
    assert.equal(f.reads()-start,3,'자산 조회 외에는 최초 맞춤 및 재확인만');
    assert.equal(typeof retry,'function');
    assert.deepEqual(beforeRetry.cache,confirmed,'밀린 응답은 최신 확인을 덮지 않음');
    assert.equal(beforeRetry.chart,oldChart);
    assert.equal(beforeRetry.etag,'"current"');
    assert.match(beforeRetry.progress,/시세 수집 중/);
    assert.equal(f.run('priceRefreshBusy'),false);
    if(status===404){
      assert.equal(f.run('priceData'),null);
      assert.equal(f.h.items.has(CHART_KEY),false);
      assert.match(f.detail(),/시세 파일.*없어 현재가·기준가를 채우지 않습니다/);
      assert.equal(f.status(),f.detail());
    }else{
      assert.equal(f.run('priceData.etag'),status===304?'"newer"':'"latest"');
      assert.match(f.detail(),/^시세 파일.*갱신/);
      assert.doesNotMatch(f.status(),/시세 확인 실패|보류/);
      assert.equal(JSON.parse(f.h.items.get(CHART_KEY)).etag,confirmed.etag);
    }
  });
});

test('두 번째 플래너 맞춤도 밀리면 최신 확인 종류에 맞게 알리고 더 요청하지 않는다',async t=>{
  for(const kind of ['삭제','파일'])await t.test(kind,async()=>{
    const f=await plannerCatchupRace(),oldChart=f.h.items.get(CHART_KEY);
    await f.startCatchup();
    f.setPrice('"intermediate"','04',1440);await f.issue(1,'assets',0);
    const first=f.requests[0].release;
    f.pauseNext();first();await waitFor(()=>f.requests[0]?.release||!f.run('priceRefreshBusy'));
    const retry=f.requests[0]?.release;
    if(kind==='삭제')f.h.server.prices=null;
    else f.setPrice('"latest"','05',1450);
    await f.issue(1,'assets',0);
    const confirmed=f.cache(),reads=f.reads();
    retry?.();await f.manual;
    assert.equal(typeof retry,'function');
    assert.equal(f.reads(),reads,'세 번째 요청 없음');
    assert.deepEqual(f.cache(),confirmed);
    assert.equal(f.h.items.get(CHART_KEY),oldChart);
    assert.equal(f.run('priceData.etag'),'"current"');
    assert.match(f.status(),kind==='삭제'?/최신 확인.*시세 파일 없음.*아직 반영/:/더 새 시세를 아직 불러오지 못했습니다/);
    assert.equal(f.detail(),f.status());
  });
});

test('최신 확인이 파일 없음이고 이 탭에 봉만 남았어도 GET으로 봉을 정리한다',async()=>{
  const f=await plannerCatchupRace();
  f.h.server.prices=null;await f.issue(1,'assets',0);
  f.run('priceData=null; localStorage.removeItem(PRICE_KEY)');
  assert.ok(f.run('plannerCharts?.entries?.FAKEA'));
  const reads=f.reads();
  f.releaseManual();await f.manual;
  assert.equal(f.reads()-reads,1);
  assert.equal(f.run('plannerCharts'),null);
  assert.equal(f.h.items.has(CHART_KEY),false);
  assert.match(f.status(),/시세 파일.*없어/);
});

test('플래너 맞춤 GET 중 연결이 바뀌면 옛 연결의 시세나 봉을 건드리지 않는다',async()=>{
  const f=await plannerCatchupRace(),oldChart=f.h.items.get(CHART_KEY),planner=f.h.items.get(plannerPricesKey);
  await f.startCatchup();
  const before=f.cache(),reads=f.reads();
  f.h.items.set(TOKEN_KEY,'another-test-token');
  await f.release(0);await f.manual;
  assert.match(f.status(),/^시세 확인 실패 · 연결 설정이 바뀌었습니다/);
  assert.equal(f.reads(),reads);
  assert.deepEqual(f.cache(),before);
  assert.equal(f.h.items.get(CHART_KEY),oldChart);
  assert.equal(f.h.items.get(plannerPricesKey),planner);
});

test('플래너 맞춤 GET으로 받은 기준가를 실제 계획에 채우고 기기에 저장한다',async()=>{
  const f=await plannerCatchupRace();
  f.run(`state.plans=[{id:"test-ma",ticker:"FAKEA",currency:"USD",startAuto:true,startLabel:"25일선",startPrice:98}]`);
  f.releaseManual();await f.manual;
  assert.equal(f.run('state.plans[0].startPrice'),1420);
  assert.equal(JSON.parse(f.h.items.get('test-state')).plans[0].startPrice,1420);
});

function addAutomaticPricePlan(f){
  f.run(`state.plans=[{id:"test-ma",ticker:"FAKEA",currency:"USD",startAuto:true,startLabel:"25일선",startPrice:98}]`);
}
function assertSavedAutomaticPrice(f,expected){
  assert.equal(f.run('state.plans[0].startPrice'),expected);
  const saved=f.h.items.get('test-state');
  assert.ok(saved,'현재 기준가를 기기에 저장해야 함');
  assert.equal(JSON.parse(saved).plans[0].startPrice,expected);
}

test('첫 맞춤으로 받은 기준가는 두 번째 조회가 실패하거나 밀려도 채우고 저장한다',async t=>{
  for(const ending of ['503','더 새 파일','파일 없음'])await t.test(ending,async()=>{
    const f=await plannerCatchupRace();
    addAutomaticPricePlan(f);
    await f.startCatchup();
    let confirmed,firstApplied=false;
    f.afterNextLock(async applied=>{
      assert.equal(f.run('priceData.etag'),'"newer"');
      assert.equal(f.run('state.plans[0].startPrice'),98,'첫 GET은 시세만 바꾸고 아직 채우지 않음');
      firstApplied=true;
      f.setPrice('"next"','04',1450);await f.issue(1,'assets',0);
      confirmed=f.cache();
      if(ending==='503')f.h.server.priceStatus=503;
      return applied;
    });
    const release=f.requests[0].release,reads=f.reads();
    f.pauseNext();release();
    await f.started(0);
    assert.equal(firstApplied,true);
    assert.equal(f.requests[0].status,ending==='503'?503:200);
    if(ending!=='503'){
      if(ending==='파일 없음')f.h.server.prices=null;
      else f.setPrice('"latest"','05',1470);
      await f.issue(1,'assets',0);
      confirmed=f.cache();
    }
    const newReads=f.reads();
    await f.release(0);await f.manual;
    assert.equal(newReads-reads,ending==='503'?2:3);
    assert.equal(f.reads(),newReads,'세 번째 맞춤 요청은 없음');
    assert.equal(f.run('priceData.etag'),'"newer"','실패하거나 밀린 04시 시세를 사용하지 않음');
    assert.equal(JSON.parse(f.h.items.get(CHART_KEY)).etag,'"newer"','첫 맞춤 봉을 유지');
    assert.deepEqual(f.cache(),confirmed,'더 새 자산 확인을 되돌리지 않음');
    assert.match(f.status(),ending==='503'?/시세 확인 실패.*503/:ending==='파일 없음'?/최신 확인: 시세 파일 없음/:/더 새 시세를 아직 불러오지 못했습니다/);
    assertSavedAutomaticPrice(f,1420);
  });
});

test('같은 탭의 최신 시세로 수동 조회가 밀리면 추가 GET 없이 기준가를 채우고 저장한다',async()=>{
  const f=await plannerCatchupRace();
  addAutomaticPricePlan(f);
  await f.issue(0,'planner',0);
  assert.equal(f.run('priceData.etag'),'"newer"');
  assert.equal(f.run('state.plans[0].startPrice'),98,'자동 조회 단독으로는 기준가를 채우지 않음');
  const reads=f.reads(),cache=f.cache(),chart=f.h.items.get(CHART_KEY);
  let redraws=0;f.tab.context.render=()=>redraws++;
  f.releaseManual();await f.manual;
  assert.equal(f.reads(),reads,'이미 최신 파일이라 GET이 추가되지 않음');
  assert.deepEqual(f.cache(),cache);
  assert.equal(f.h.items.get(CHART_KEY),chart);
  assert.match(f.detail(),/^시세 파일.*갱신/);
  assert.doesNotMatch(f.status(),/실패|보류/);
  assertSavedAutomaticPrice(f,1420);
  assert.ok(redraws>0,'GET 없이 기준가만 바뀌어도 다시 그림');
});

test('밀린 수동 종료에서 새 저장소 조회가 실패해도 이전 저장소의 기준가를 저장하지 않는다',async()=>{
  const f=await plannerCatchupRace();
  addAutomaticPricePlan(f);
  // 연결을 바꾼 뒤 메모리에 보존된 이전 저장소 시세의 실제 캐시 모양을 사용한다.
  f.tab.context.oldDocument={...f.doc(1300),stocks:{FAKEA:{kind:'해외',asOf:'2026-12-10',close:1350,ma:{'25일선':1350}}}};
  f.run(`acceptPlannerPrices({repo:"old/records",token:"test-token"},oldDocument,'"old-repo"')`);
  assert.equal(f.run('priceData.marginCalendarRepo'),'old/records');
  const before=f.h.items.get('test-state'),shared=f.cache();
  f.h.server.priceStatus=503;
  f.releaseManual();await f.manual;
  assert.match(f.status(),/시세 확인 실패.*503/);
  assert.equal(f.run('priceData.marginCalendarRepo'),'old/records');
  assert.equal(f.run('state.plans[0].startPrice'),98);
  assert.equal(f.h.items.get('test-state'),before);
  assert.deepEqual(f.cache(),shared);
});

test('플래너 캐시 자체를 쓰거나 지울 수 없으면 시세·봉과 실제 실패 안내를 보존한다',async t=>{
  for(const status of [200,404])await t.test(String(status),async()=>{
    const f=await plannerCatchupRace(),keys=f.tab.context.localStorage;
    if(status===404){f.h.server.prices=null;await f.issue(1,'assets',0);}
    const previous=f.cache(),chart=f.h.items.get(CHART_KEY),planner=f.h.items.get(plannerPricesKey);
    const method=status===200?'setItem':'removeItem',store=keys[method];
    keys[method]=(key,...args)=>{
      if(key===plannerPricesKey)throw Error('synthetic price cache failure');
      return store(key,...args);
    };
    f.releaseManual();await f.manual;
    assert.match(f.status(),/시세 확인 실패.*synthetic price cache failure/);
    if(status===404)assert.match(f.status(),/최신 확인.*시세 파일 없음/);
    assert.equal(f.detail(),f.status());
    assert.equal(f.run('priceData.etag'),'"current"');
    assert.equal(f.run('plannerCharts.etag'),'"current"');
    assert.deepEqual(f.cache(),previous);
    assert.equal(f.h.items.get(CHART_KEY),chart);
    assert.equal(f.h.items.get(plannerPricesKey),planner);
  });
});

test('플래너 수동 맞춤의 실패·잘못된 본문은 시세와 봉을 지우거나 성공으로 바꾸지 않는다',async t=>{
  for(const [label,status,document,reason] of [
    ['503',503,null,/503/],['종목 배열',0,{stocks:[]},/시세 파일 형식/],['종목 누락',0,{},/시세 파일 형식/],
  ])await t.test(label,async()=>{
    const f=await priceConfirmationTabs(),tab=f.tabs[0],run=code=>vm.runInContext(code,tab.context);
    f.h.server.prices={etag:'"manual"',text:JSON.stringify(f.doc(1360))};
    const manual=f.issue(0,'manual',0,true);await f.started(0);
    f.h.server.prices={etag:'"newer"',text:JSON.stringify({...f.doc(1420),updatedAt:'2026-12-10T03:00:00Z'})};
    await f.issue(1,'assets',0);
    const before=f.cache(),chart=f.h.items.get(CHART_KEY),planner=f.h.items.get(plannerPricesKey);
    f.h.server.priceStatus=status;
    if(document)f.h.server.prices={etag:'"malformed"',text:JSON.stringify(document)};
    await f.release(0);await manual;
    assert.equal(run('priceData.etag'),'"current"');
    assert.deepEqual(f.cache(),before);
    assert.equal(f.h.items.get(CHART_KEY),chart);
    assert.equal(f.h.items.get(plannerPricesKey),planner);
    const message=tab.elements.get('priceRefreshStatus').textContent;
    assert.match(message,/^시세 확인 실패/);
    assert.match(message,reason);
  });
});

test('다른 탭의 최신 파일에 맞추는 플래너 수동 종료는 앞선 미완료 조회를 기다리지 않는다',async()=>{
  const f=await priceConfirmationTabs(),tab=f.tabs[0],run=code=>vm.runInContext(code,tab.context);
  f.h.server.prices={etag:'"manual"',text:JSON.stringify(f.doc(1360))};
  const manual=f.issue(0,'manual',0,true);await f.started(0);
  const releaseManual=f.requests[0].release;
  const auto=f.issue(0,'planner',404,true);await f.started(0);
  const releaseAuto=f.requests[0].release;
  f.h.server.prices={etag:'"newer"',text:JSON.stringify({...f.doc(1420),updatedAt:'2026-12-10T03:00:00Z'})};
  await f.issue(1,'assets',0);
  releaseManual();
  await waitFor(()=>!run('priceRefreshBusy'));
  const finished=!run('priceRefreshBusy');
  const etag=run('priceData?.etag');
  releaseAuto();await Promise.all([auto,manual]);
  assert.equal(finished,true,'앞선 조회가 해제되기 전에 맞춤 완료');
  assert.equal(etag,'"newer"');
  assert.equal(run('priceData?.etag'),'"newer"','늦은 404가 새 파일을 되돌리지 않음');
});

test('플래너 수동 보류 판단 도중 연결이 바뀌면 캐시를 건드리지 않고 실패를 표시한다',async()=>{
  const f=await priceConfirmationTabs(),tab=f.tabs[0],run=code=>vm.runInContext(code,tab.context);
  const before=f.cache(),planner=f.h.items.get(plannerPricesKey),chart=f.h.items.get(CHART_KEY);
  run(`{
    const check=assetStore.priceReadUnclear;
    assetStore.priceReadUnclear=async (...args)=>{
      const unclear=await check(...args);
      localStorage.setItem(TOKEN_KEY,'another-test-token');
      return unclear;
    };
  }`);
  await f.issue(0,'manual',0);
  assert.match(tab.elements.get('priceRefreshStatus').textContent,/시세 확인 실패 · 연결 설정이 바뀌었습니다/);
  assert.deepEqual(f.cache(),before);
  assert.equal(f.h.items.get(plannerPricesKey),planner);
  assert.equal(f.h.items.get(CHART_KEY),chart);
});

test('자산 수동 수집의 사전 동기화 중 이전 실패 대신 준비 안내를 보여 준다',async()=>{
  const f=await priceConfirmationTabs(),tab=f.tabs[0],run=code=>vm.runInContext(code,tab.context);
  await f.issue(0,'assets',503);assert.match(run('assetStore.priceMessage'),/시세 확인 실패/);
  run('assetStore.recordsStatus("pending")');
  const waiting=f.issue(0,'asset-manual',0,true);
  assert.equal(run('assetStore.priceMessage'),'시세 수집 준비 중…');
  await f.started(0);await f.release(0);await waiting;
  assert.match(run('assetStore.priceMessage'),/시세 불러오기 완료/);
});

test('자산 수동 보류 판단의 잠금 조회 도중 연결이 바뀌면 실패를 표시한다',async()=>{
  const f=await priceConfirmationTabs(),tab=f.tabs[0],run=code=>vm.runInContext(code,tab.context);
  const before=f.cache(),chart=f.h.items.get(CHART_KEY);
  const manual=f.issue(0,'asset-manual',0,true);await f.started(0);
  const later=f.issue(1,'assets',503,true);await f.started(1);
  const locks=tab.context.navigator.locks;
  let checked=false;
  tab.context.navigator={locks:{...locks,query:async()=>{
    checked=true;
    f.h.items.set(TOKEN_KEY,'another-test-token');
    return locks.query();
  }}};
  await f.release(0);await manual;
  f.requests[1].release();await later;
  assert.equal(checked,true);
  assert.match(run('assetStore.priceMessage'),/시세 확인 실패 · 연결 설정이 바뀌었습니다/);
  assert.deepEqual(f.cache(),before);
  assert.equal(f.h.items.get(CHART_KEY),chart);
});

test('거부된 플래너 200·404는 순서·봉을 유지하면서 이전 시세 확인 실패 안내를 걷는다',async()=>{
  for(const staleStatus of [200,404]){
    const f=await priceConfirmationTabs(),tab=f.tabs[0],status=tab.elements.get('priceStatus');
    await f.issue(0,'planner',503);
    assert.match(status.textContent,/시세 확인 실패/);
    f.h.server.prices={etag:'"delayed"',text:JSON.stringify(f.doc(1230))};
    const waiting=f.issue(0,'planner',staleStatus===404?404:0,true);await f.started(0);
    assert.equal(f.requests[0].status,staleStatus);
    f.h.server.prices={etag:'"newer"',text:JSON.stringify(f.doc(1420))};
    await f.issue(1,'planner',0);
    const newest=f.cache(),chart=f.h.items.get(CHART_KEY),planner=f.h.items.get(plannerPricesKey);
    await f.release(0);assert.equal(await waiting,false);
    assert.deepEqual(f.cache(),newest);
    assert.equal(f.h.items.get(CHART_KEY),chart);assert.equal(f.h.items.get(plannerPricesKey),planner);
    assert.match(status.textContent,/시세 파일/);assert.doesNotMatch(status.textContent,/시세 확인 실패/);
  }
});

test('자산 수동 수집보다 새로 확인한 파일은 현재 자산 상태로 안내한다',async t=>{
  for(const status of [200,304,404])await t.test(String(status),async()=>{
    const f=await priceConfirmationTabs(),tab=f.tabs[0];
    const message=()=>vm.runInContext('assetStore.priceMessage',tab.context);
    const newer={etag:'"newer"',text:JSON.stringify({...f.doc(1420),updatedAt:'2026-12-10T03:00:00Z'})};
    // 304 자체가 최신 확인이 되는 경우: 후보 파일의 첫 확인은 수동 조회보다 이르다.
    if(status===304){f.h.server.prices=newer;await f.issue(1,'assets',0);}
    f.h.server.prices={etag:'"manual-older"',text:JSON.stringify(f.doc(1360))};
    const waiting=f.issue(0,'asset-manual',0,true);await f.started(0);
    assert.match(message(),/시세 수집 중/);
    const before=f.cache();
    f.h.server.prices=newer;await f.issue(1,'assets',status===404?404:0);
    assert.equal(f.requests[1].status,status);
    const confirmed=f.cache();
    assert.ok(confirmed.futuresPoll>before.futuresPoll);
    if(status===304)assert.equal(confirmed.futuresRead,before.futuresRead);
    await f.release(0);await waiting;
    assert.deepEqual(f.cache(),confirmed,'상태를 알리되 시세 반영 판단은 바꾸지 않는다');
    assert.equal(vm.runInContext('assetStore.priceRefreshing',tab.context),false);
    if(status===404){
      assert.equal(vm.runInContext('assetStore.prices',tab.context),null);
      assert.match(message(),/시세 파일이 없어 입력한 금액 그대로 계산/);
    }else{
      assert.equal(vm.runInContext('assetStore.prices.etag',tab.context),newer.etag);
      assert.equal(message(),'','별도 경고 대신 기본 시세 요약을 그린다');
    }
  });
});

test('플래너 자동 응답은 진행 중인 수동 안내 대신 일반 상태 줄만 갱신한다',async t=>{
  for(const [status,rejected] of [[200,false],[304,false],[404,false],[200,true],[404,true]])await t.test(`${status} ${rejected?'거절':'반영'}`,async()=>{
    const f=await priceConfirmationTabs(),tab=f.tabs[0],run=code=>vm.runInContext(code,tab.context);
    const statusLine=tab.elements.get('priceStatus'),notice=tab.elements.get('priceRefreshStatus');
    await f.issue(0,'planner',503);assert.match(statusLine.textContent,/시세 확인 실패/);
    f.h.server.prices={etag:'"manual"',text:JSON.stringify(f.doc(1360))};
    const manual=f.issue(0,'manual',0,true);await f.started(0);
    const releaseManual=f.requests[0].release,progress=notice.textContent;
    assert.match(progress,/시세 수집 중.*완료되면 자동으로/);
    f.h.server.prices=status===304?f.original:{etag:'"auto"',text:JSON.stringify(f.doc(1380))};
    const auto=f.issue(0,'planner',status===404?404:0,true);await f.started(0);
    assert.equal(f.requests[0].status,status);
    if(rejected){
      f.h.server.prices={etag:'"peer"',text:JSON.stringify(f.doc(1420))};
      await f.issue(1,'assets',0);
    }
    await f.release(0);const applied=await auto;
    const during=notice.textContent,reading=run('priceReadMessage'),wasBusy=run('priceRefreshBusy');
    if(rejected)assert.equal(applied,false);
    releaseManual();await manual;
    assert.equal(wasBusy,true);
    assert.doesNotMatch(reading,/시세 확인 실패/,'자동 실패 표시 정리는 별도로 유지');
    assert.equal(during,progress,'자동 조회는 수동 수집 진행 안내를 덮지 않는다');
    assert.equal(run('priceRefreshBusy'),false);
    if(status===404&&!rejected){
      assert.match(notice.textContent,/시세 파일.*없어 현재가·기준가를 채우지 않습니다/);
    }
    else assert.match(notice.textContent,/시세 불러오기 완료/);
  });
});

test('다른 탭의 시세 갱신 중에도 자산 수동 수집은 진행과 실제 종료 안내를 유지한다',async t=>{
  for(const scenario of ['200','304','404','공유 실패','수동 실패','연결 전환'])await t.test(scenario,async()=>{
    const f=await priceConfirmationTabs(),tab=f.tabs[0],run=code=>vm.runInContext(code,tab.context);
    const message=()=>run('assetStore.priceMessage');
    run('assetStore.start()');
    await waitFor(()=>!run('assetStore.status.busy'));assert.equal(run('assetStore.status.busy'),false);
    const events=[];tab.context.recordPriceEvent=kind=>events.push(kind);
    run('assetStore.subscribe(recordPriceEvent)');
    const newer={etag:'"newer"',text:JSON.stringify({...f.doc(1420),updatedAt:'2026-12-10T03:00:00Z'})};
    if(scenario==='304'){f.h.server.prices=newer;await f.issue(1,'assets',0);tab.fire('storage',{key:sharedPricesKey});}
    f.h.server.prices={etag:'"manual"',text:JSON.stringify(f.doc(1360))};
    const work=f.issue(0,'asset-manual',scenario==='수동 실패'?503:0,true);await f.started(0);
    const savedRelease=f.requests[0].release,progress=message();assert.match(progress,/시세 수집 중.*완료되면 자동으로/);
    events.length=0;
    const before=f.cache();
    f.h.server.prices=scenario==='200'?{etag:'"peer-same-time"',text:JSON.stringify(f.doc(1420))}:newer;
    if(scenario==='연결 전환'){
      f.h.items.set(REPO_KEY,'example/other');
      tab.fire('storage',{key:REPO_KEY});
    }else{
      const restore=scenario==='공유 실패'?failStorageWrites(f.tabs[1],[sharedPricesKey],(_,value)=>JSON.parse(value).futuresPoll!==before.futuresPoll):()=>{};
      await f.issue(1,scenario==='304'?'assets':'planner',scenario==='404'?404:0);restore();
      if(scenario==='304')assert.equal(f.requests[1].status,304);
      tab.fire('storage',{key:sharedPricesKey});
    }
    const during=message(),busy=run('assetStore.priceRefreshing'),quote=run('assetStore.prices?.futures?.["202612"]?.close');
    const fileChanged=events.includes('change'),pricesNotified=events.includes('prices');
    savedRelease();await work;
    assert.equal(busy,true);
    assert.equal(during,progress,'다른 탭의 시세 갱신은 진행 메시지를 지우지 않는다');
    assert.equal(run('assetStore.priceRefreshing'),false);
    if(scenario==='200'){
      assert.equal(quote,1420);assert.equal(fileChanged,true,'수동 진행 중에도 자산 화면을 다시 계산한다');
      assert.equal(pricesNotified,true,'시세 알림의 기존 구독자도 갱신한다');
      assert.equal(f.cache().etag,'"manual"');assert.match(message(),/시세 불러오기 완료/);
    }else if(scenario==='304'){
      assert.equal(quote,1420);assert.equal(fileChanged,false,'같은 파일의 재확인은 다시 계산하지 않는다');
      assert.equal(f.cache().etag,newer.etag);assert.equal(message(),'');
    }else if(scenario==='404'){
      assert.equal(quote,undefined);assert.equal(fileChanged,true);
      assert.equal(f.cache().futuresFileMissing,true);assert.match(message(),/시세 파일이 없어/);
    }else if(scenario==='공유 실패'){
      assert.deepEqual(f.cache(),before);assert.match(message(),/수집 결과 반영을 보류/);
    }else if(scenario==='수동 실패'){
      assert.equal(quote,1420);assert.equal(fileChanged,true);
      assert.match(message(),/시세 확인 실패.*503/);
    }else{
      assert.deepEqual(f.cache(),before);assert.match(message(),/연결 설정이 바뀌었습니다/);
    }
  });
});

const switchedPriceDoc=(price=1350)=>({
  updatedAt:'2026-12-10T03:00:00Z',
  stocks:{FAKEA:{kind:'해외',asOf:'2026-12-10',close:price,ma:{'25일선':price}}},
  fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:price,ma:{},daily:Array.from({length:25},(_,i)=>[new Date(Date.UTC(2026,11,10-24+i)).toISOString().slice(0,10),null,null,null,price,null])}},
  futures:{'202612':{kind:'달러선물',asOf:'2026-12-10',close:price+15,ma:{'25일선':price+15}}}
});
async function plannerPriceConnection({legacy=false}={}){
  const old='old/records',local=withPlan(plan({ticker:'FAKEA',startAuto:true,startLabel:'25일선',startPrice:98}));
  local.futures={positions:[{month:'202612',contracts:1,settlementPrice:1300}],auto:{at:'2026-12-09T01:00:00Z','25일선':1290},levels:[{days:25,unit:'일선',price:1290,contracts:1}]};
  local.rebuy={items:[{id:'fake-rebuy',ticker:'FAKEA',currentPrice:99,stages:[{name:'25일선',price:97}]}]};
  let offline=false,hold=false,release;
  const h=harness({connect:false,local,remote:local,prices:switchedPriceDoc(),
    stored:{'test-state':JSON.stringify(local),...(legacy?{[plannerPricesKey]:JSON.stringify({...switchedPriceDoc(),etag:'"p1"'})}:{})},
    fetcher:async(url,options,next)=>{
      if(url.endsWith('/etf-planner-prices.json')){
        if(offline)throw new TypeError('synthetic offline');
        if(hold)await new Promise(resolve=>release=resolve);
      }
      return next(url.replace('/repos/'+old,'/repos/'+REPO),options);
    }});
  const run=code=>vm.runInContext(code,h.context);
  const connect=repo=>{h.items.set(REPO_KEY,repo);h.fire('storage',{key:REPO_KEY});};
  h.items.set(TOKEN_KEY,'test-token');
  if(legacy){
    assert.equal(run('priceData?.stocks.FAKEA.close'),1350);
  }else{
    connect(old);await run('readPrices()');
    assert.equal(run('priceData?.marginCalendarRepo'),old);
  }
  return {...h,run,connect,old,setOffline:value=>offline=value,setHold:value=>hold=value,release:()=>release,local};
}
function confirmUnchangedAutomaticBasis(h,before){
  assert.equal(h.run('state.plans[0].startPrice'),98);
  assert.equal(h.items.get('test-state'),before);
  assert.equal(h.server.writes,0);
  assert.equal(h.remoteData().plans[0].startPrice,98);
  assert.equal(h.run('state.futures.levels[0].price'),1290);
  assert.equal(h.run('state.rebuy.items[0].currentPrice'),99);
  assert.equal(h.run('state.rebuy.items[0].stages[0].price'),97);
}

// 회귀로 충돌 창이 열려도 순서대로 닫아 고장 내기가 대기 상태로 멈추지 않게 한다.
async function syncAndDetectPriceConflict(h){
  const pending=h.run('syncNow()');
  await waitFor(()=>h.elements.get('conflictDialog')?.open||!h.run('sync.busy'));
  const conflict=h.elements.get('conflictDialog')?.open===true;
  if(conflict)h.elements.get('conflictDialog').close();
  await pending;
  return conflict;
}

test('정기 동기화는 다른 저장소의 시세로 기준가를 기기나 원격에 저장하지 않고 새 시세 조회 뒤 채운다',async t=>{
  for(const mode of ['503','network','404','legacy'])await t.test(mode,async()=>{
    const h=await plannerPriceConnection({legacy:mode==='legacy'}),before=h.items.get('test-state');
    h.connect(REPO);h.server.priceStatus=mode==='404'?404:503;h.setOffline(mode==='network');
    const conflict=await syncAndDetectPriceConflict(h);
    confirmUnchangedAutomaticBasis(h,before);
    assert.equal(conflict,false);
    assert.equal(h.run('priceData?.marginCalendarRepo'),mode==='404'||mode==='legacy'?undefined:h.old);
    h.setOffline(false);h.server.priceStatus=0;
    // 이전 캐시와 ETag가 같아도 새 저장소의 본문을 받아야 한다.
    h.server.prices.text=JSON.stringify(switchedPriceDoc(1420));
    await h.run('syncNow()');
    assert.deepEqual(h.server.priceAsks.slice(-1),[null]);
    assert.equal(h.run('priceData?.marginCalendarRepo'),REPO);
    assert.equal(h.run('state.plans[0].startPrice'),1420);
    assert.equal(JSON.parse(h.items.get('test-state')).plans[0].startPrice,1420);
    assert.equal(h.remoteData().plans[0].startPrice,1420);
    assert.equal(h.run('state.futures.levels[0].price'),1420);
    assert.equal(h.remoteData().futures.levels[0].price,1290,'현물 자동값만 달라진 선물 기록은 원격에서 유지');
    assert.equal(h.remoteData().rebuy.items[0].currentPrice,1420);
    assert.equal(h.remoteData().rebuy.items[0].stages[0].price,1420);
    assert.equal(h.server.writes,1);
  });
});

test('같은 저장소의 정기 동기화는 503과 조건부 304에서 마지막 시세로 자동 기준가를 채운다',async t=>{
  for(const status of [503,304])await t.test(String(status),async()=>{
    const h=await plannerPriceConnection();
    h.server.priceStatus=status===503?503:0;
    await h.run('syncNow()');
    assert.equal(h.server.priceAsks.at(-1),'"p1"');
    assert.equal(h.run('state.plans[0].startPrice'),1350);
    assert.equal(JSON.parse(h.items.get('test-state')).plans[0].startPrice,1350);
    assert.equal(h.remoteData().plans[0].startPrice,1350);
    assert.equal(h.server.writes,1);
  });
});

test('정기 동기화가 시세를 기다리는 동안 연결이 바뀌면 늦은 응답을 기준가로 저장하지 않는다',async()=>{
  const h=await plannerPriceConnection(),before=h.items.get('test-state');
  h.server.prices={etag:'"p2"',text:JSON.stringify(switchedPriceDoc(1420))};
  h.setHold(true);const pending=h.run('syncNow()');
  await waitFor(h.release);assert.ok(h.release());
  h.connect(REPO);h.release()();await pending;
  confirmUnchangedAutomaticBasis(h,before);
  assert.equal(h.run('priceData?.marginCalendarRepo'),h.old);
  assert.equal(h.run('priceData?.etag'),'"p1"');
});

test('새 저장소의 시세 조회가 실패하면 기기·원격 비교에도 이전 시세를 넣어 충돌을 만들지 않는다',async()=>{
  const h=await plannerPriceConnection(),before=h.items.get('test-state');
  h.connect(REPO);h.server.priceStatus=503;
  assert.equal(await syncAndDetectPriceConflict(h),false);
  assert.match(h.status(),/^동기화 완료/);
  confirmUnchangedAutomaticBasis(h,before);
});

test('저장소 전환 뒤 선물 병합 비교에 이전 시세를 채워 직접 수정과 재시작의 경합을 숨기지 않는다',async()=>{
  const {base,local,changed:remote}=restartSyncFixtures('restart-only');
  remote.futures.levels[0].price=1305;
  const h=harness({connect:false,local,remote,
    prices:{...switchedPriceDoc(),futures:{'202612':{kind:'달러선물',asOf:'2026-12-10',close:1360,ma:{'25일선':1360}}}},
    stored:{'test-state':JSON.stringify(local),['etf-planner-sync-base:'+REPO]:snap(base)},
    fetcher:(url,options,next)=>next(url.replace('/repos/old/records','/repos/'+REPO),options)});
  const connect=repo=>{h.items.set(REPO_KEY,repo);h.fire('storage',{key:REPO_KEY});};
  h.items.set(TOKEN_KEY,'test-token');connect('old/records');
  await vm.runInContext('readPrices()',h.context);
  assert.equal(vm.runInContext('priceData.futures["202612"].ma["25일선"]',h.context),1360);
  connect(REPO);h.server.priceStatus=503;await h.run();
  assert.deepEqual(h.remoteData().futures,remote.futures);
  assert.deepEqual(JSON.parse(h.items.get('test-state')).futures,remote.futures);
  assert.equal(JSON.parse(h.items.get('etf-planner-sync-recovery'))[0].futures.buyPlanEpoch,'local-epoch');
});

test('자산 탭이 같은 ETag의 새 저장소 시세를 먼저 받아도 플래너는 본문을 확인한다',async()=>{
  const assetRecord={version:1};
  const local=withPlan(plan({ticker:'FAKEA',startAuto:true,startLabel:'25일선',startPrice:98}));
  const h=harness({connect:false,local,remote:local,assetRecord,prices:switchedPriceDoc(),
    stored:{'test-state':JSON.stringify(local)},
    fetcher:(url,options,next)=>next(url.replace('/repos/old/records','/repos/'+REPO),options)});
  const run=code=>vm.runInContext(code,h.context);
  run('assetStore.start()');
  const connect=repo=>{h.items.set(REPO_KEY,repo);h.fire('storage',{key:REPO_KEY});};
  h.items.set(TOKEN_KEY,'test-token');connect('old/records');
  await run('readPrices()');
  assert.equal(run('priceData?.marginCalendarRepo'),'old/records');
  connect(REPO);
  h.server.prices.text=JSON.stringify(switchedPriceDoc(1420));
  const peer=harness({connect:false,assetRecord,prices:switchedPriceDoc(1420)});
  peer.context.localStorage=h.context.localStorage;
  await vm.runInContext('assetStore.sync()',peer.context);
  h.fire('storage',{key:sharedPricesKey});
  h.fire('storage',{key:run('splitAuto.key')});
  assert.equal(run('assetStore.prices?.repo'),REPO);
  assert.equal(run('assetStore.prices?.etag'),run('priceData.etag'));
  assert.equal(run('plannerChartTickers().length'),0);
  await h.run();
  assert.deepEqual(h.server.priceAsks.slice(-1),[null]);
  assert.equal(run('state.plans[0].startPrice'),1420);
  assert.equal(h.remoteData().plans[0].startPrice,1420);
  assert.equal(run('priceData?.marginCalendarRepo'),REPO);
});

const holidayDisputeDay='2026-12-31',holidayDisputeMonth='202701';
function holidayDisputeFile(raw,{marked=false,flag,official=true,stamp='2026-12-30T14:50:00+09:00'}={}){
  return {...raw,updatedAt:stamp,
    futures:{[holidayDisputeMonth]:{kind:'달러선물',asOf:'2027-01-04',close:1120,ma:{}}},
    usdFuturesCalendar:{days:{'2026-12-30':true,'2027-01-01':false,'2027-01-04':true,
      ...(flag===undefined?{}:{[holidayDisputeDay]:flag})}},
    usdFuturesSettlements:official?{[holidayDisputeDay]:{[holidayDisputeMonth]:1100}}:{},
    ...(marked?{usdCalendarDisputedDays:[holidayDisputeDay,'2026-12-32',false,'2026-04-01',holidayDisputeDay]}:{})};
}
const holidayDisputeSend=(h,tag,doc)=>{h.server.prices={etag:JSON.stringify(tag),text:JSON.stringify(doc)};};
function holidayDisputeRead(run,source,manual=false){
  return JSON.parse(run(`(()=>{
    const f={positions:[{month:"202701",contracts:1,settlementPrice:1000}],baselinePnl:33000,levels:[],
      marginRateRecord:[5,"2027-01-04T01:00:00.000Z"]};
    const raw=futuresPnlRaw(f);
    f.monthPnlCheck={month:"2026-12",raw};
    f.monthPnlStarts={"2027-01":{confirmed:true,raw,at:"2027-01-04T00:00:00.000Z",${manual?'settlements:{"202701":1095}':''}}};
    const q=${source};
    const now=Date.parse("2027-01-04T17:00:00+09:00");
    return JSON.stringify({day:futuresPnlMonthSession("2027-01",q?.usdFuturesCalendar,-1),
      prior:q?.usdFuturesCalendar?.days?.["2026-12-30"]??null,
      proof:q?.usdCalendarDisputedDays??null,
      start:futuresPnlAtStart(f,q,now),manual:futuresPnlManualMonths(f,q,now),
      pnl:futuresMarginContribution(f,q,now)});
  })()`));
}
const holidayDisputePlanner='plannerEditPrices()';
const holidayDisputeAssets='futuresMarginPriceSource(priceData,assetStore.futuresPriceCache,assetStore.priceRepo)';

test('달력 분쟁: 자산만 받은 새 분쟁도 플래너 편집의 월초 기준과 예비 입력을 막는다',async()=>{
  const {h,run,raw}=await sharedChartPrices();
  const open=holidayDisputeFile(raw,{flag:true,official:false,stamp:'2026-12-30T14:44:00+09:00'});
  holidayDisputeSend(h,'planner-open',open);
  await run('readPrices(true)');
  const before=holidayDisputeRead(run,holidayDisputePlanner);
  assert.equal(before.day,holidayDisputeDay);
  assert.deepEqual(before.manual,[holidayDisputeMonth],'분쟁 전에는 예비 정산가 입력 대상');
  h.context.assetOnlyDispute=holidayDisputeFile(raw,{marked:true,official:false});
  assert.equal(run(`assetStore.acceptPrices(assetStore.config(),assetOnlyDispute,'"asset-only-dispute"')`),true);
  assert.equal(run('priceData.etag'),'"planner-open"','플래너 시세는 아직 14:44 개장 파일');
  assert.equal(run('assetStore.futuresPriceCache.etag'),'"asset-only-dispute"','자산만 14:50 분쟁 파일 수락');
  const cached=holidayDisputeRead(run,'priceData');
  assert.equal(cached.day,holidayDisputeDay);
  assert.deepEqual(cached.manual,[holidayDisputeMonth]);
  const edit=holidayDisputeRead(run,holidayDisputePlanner);
  assert.equal(edit.day,null,'플래너 편집은 자산 캐시의 최신 분쟁을 합친다');
  assert.deepEqual(edit.manual,[],'다툼이 있는 거래일에는 예비 정산가를 입력하지 않는다');
  assert.deepEqual(edit.proof,[holidayDisputeDay]);
});

test('달력 분쟁: 공유 조회는 플래너·자산 중 한쪽만 증거가 빠져도 첫 요청에 새 본문을 받는다',async t=>{
  for(const [owner,cache,key] of [['플래너','priceData',plannerPricesKey],['자산','assetStore.prices',sharedPricesKey]])
    for(const field of ['usdCalendarDisputedDays','usdCalendarEvidenceAt'])await t.test(owner+' / '+field,async()=>{
      const {h,run,raw}=await sharedChartPrices();
      const tag='shared-migration';
      holidayDisputeSend(h,tag,holidayDisputeFile(raw,{flag:true,official:false,stamp:'2026-12-30T14:44:00+09:00'}));
      await run('readPrices(true)');
      // 정상 캐시가 304를 요청하는 경로를 먼저 확인해 나머지 ETag 조건은 모두 충족됐음을 보인다.
      let first=h.server.priceAsks.length;
      await run('assetStore.sync()');
      assert.deepEqual(h.server.priceAsks.slice(first),[JSON.stringify(tag)]);
      assert.equal(holidayDisputeRead(run,holidayDisputePlanner).day,holidayDisputeDay);
      const profile=new Map(h.items),legacy=JSON.parse(profile.get(key));
      delete legacy[field];
      profile.set(key,JSON.stringify(legacy));
      // 부팅 중 요청을 먼저 보내지 않도록 연결은 부팅 뒤 활성화한다. 두 캐시는 실제 스크립트가 기기 저장소에서 읽는다.
      const token=profile.get(TOKEN_KEY);
      profile.delete(TOKEN_KEY);
      const peer=harness({connect:false,assetRecord:h.server.assetRecord,items:profile,server:h.server});
      await peer.restored();
      const peerRun=code=>vm.runInContext(code,peer.context);
      peerRun('assetStore.start(readPlannerAssetPrices)');
      profile.set(TOKEN_KEY,token);
      peerRun('loadConfig()');
      const other=cache==='priceData'?'assetStore.prices':'priceData';
      assert.equal(peerRun(`Object.hasOwn(${cache},${JSON.stringify(field)})`),false);
      assert.equal(peerRun(`Object.hasOwn(${other},${JSON.stringify(field)})`),true);
      holidayDisputeSend(h,tag,holidayDisputeFile(raw,{marked:true,official:false}));
      first=h.server.priceAsks.length;
      await peerRun('assetStore.sync()');
      assert.deepEqual(h.server.priceAsks.slice(first),[null],owner+' 쪽 증거가 없으면 첫 요청부터 무조건부');
      for(const source of [holidayDisputePlanner,holidayDisputeAssets]){
        const renewed=holidayDisputeRead(peerRun,source);
        assert.equal(renewed.day,null);
        assert.deepEqual(renewed.proof,[holidayDisputeDay]);
        assert.deepEqual(renewed.manual,[]);
      }
      first=h.server.priceAsks.length;
      await peerRun('assetStore.sync()');
      assert.deepEqual(h.server.priceAsks.slice(first),[JSON.stringify(tag)],'증거를 받은 뒤에는 조건부 요청으로 복귀');
    });
});

test('달력 분쟁: 실제 시세 조회에서 따뜻한·새 기기의 플래너와 자산은 공식·예비 입력을 모두 기다린다',async t=>{
  for(const warm of [true,false])for(const assetFirst of [true,false])await t.test(`${warm?'기존 달력':'새 기기'} / ${assetFirst?'자산':'플래너'} 먼저`,async()=>{
    const {h,run,raw}=await sharedChartPrices();
    const old=holidayDisputeFile(raw,{flag:true}),reported=holidayDisputeFile(raw,{marked:true});
    if(warm){
      holidayDisputeSend(h,'open',old);await run('readPrices(true)');
      assert.equal(holidayDisputeRead(run,holidayDisputePlanner).day,holidayDisputeDay);
    }
    holidayDisputeSend(h,'dispute',reported);
    await run(assetFirst?'assetStore.sync()':'readPrices(true)');
    for(const source of [holidayDisputePlanner,holidayDisputeAssets]){
      const read=holidayDisputeRead(run,source);
      assert.equal(read.day,null);assert.equal(read.prior,true);
      assert.deepEqual(read.proof,[holidayDisputeDay]);
      assert.deepEqual(read.start,{reason:'월초 정산가 대기'});
      assert.equal(read.pnl.reason,'월초 정산가 대기');
      assert.deepEqual(read.manual,[]);
      const stored=holidayDisputeRead(run,source,true);
      assert.equal(stored.start.value,983000,'이미 입력한 명시적인 예비 정산값은 보존');
    }
    holidayDisputeSend(h,'partial',holidayDisputeFile(raw,{official:false}));
    await run(assetFirst?'readPrices(true)':'assetStore.sync()');
    for(const source of [holidayDisputePlanner,holidayDisputeAssets]){
      const read=holidayDisputeRead(run,source);
      assert.equal(read.day,null);assert.deepEqual(read.proof,[holidayDisputeDay]);assert.deepEqual(read.manual,[]);
    }
    holidayDisputeSend(h,'confirmed',holidayDisputeFile(raw,{flag:true,official:false,stamp:'2026-12-30T14:51:00+09:00'}));
    await run(assetFirst?'assetStore.sync()':'readPrices(true)');
    for(const source of [holidayDisputePlanner,holidayDisputeAssets]){
      const read=holidayDisputeRead(run,source);
      assert.equal(read.day,holidayDisputeDay);assert.deepEqual(read.proof,[]);
      // 플래너가 먼저 처리했든 자산이 먼저 처리했든 같은 달력에서만 수동 입력이 열린다.
      assert.deepEqual(read.manual,[holidayDisputeMonth]);
    }
  });
});

test('달력 분쟁: 예전 ETag 캐시에 무조건부 조회하고 현재 캐시는 304·오류로 되돌아가지 않는다',async t=>{
  for(const assetFirst of [true,false])await t.test(assetFirst?'자산':'플래너',async()=>{
    const {h,run,raw}=await sharedChartPrices();
    holidayDisputeSend(h,'same-etag',holidayDisputeFile(raw,{flag:true}));
    await run('readPrices(true)');
    run(`for (const cache of [priceData,assetStore.prices]) delete cache.usdCalendarDisputedDays;
      for (const key of ["etf-planner-prices","etf-planner-assets-prices"]){
        const c=JSON.parse(localStorage.getItem(key));delete c.usdCalendarDisputedDays;
        localStorage.setItem(key,JSON.stringify(c));
      }`);
    const read=assetFirst?'assetStore.sync()':'readPrices()';
    holidayDisputeSend(h,'same-etag',holidayDisputeFile(raw,{marked:true}));
    const first=h.server.priceAsks.length;
    await run(read);
    assert.equal(h.server.priceAsks[first],null,'예전 ETag는 첫 시세 요청부터 새 본문을 받음');
    assert.equal(holidayDisputeRead(run,holidayDisputeAssets).day,null);
    await run(read);assert.equal(h.server.priceAsks.at(-1),'"same-etag"');
    run(`for(const cache of [priceData,assetStore.prices])delete cache.usdCalendarEvidenceAt;
      for(const key of ["etf-planner-prices","etf-planner-assets-prices"]){
        const c=JSON.parse(localStorage.getItem(key));delete c.usdCalendarEvidenceAt;
        localStorage.setItem(key,JSON.stringify(c));
      }`);
    const migration=h.server.priceAsks.length;
    await run(read);
    assert.equal(h.server.priceAsks[migration],null,'기존 분쟁 배열만 남은 캐시도 원문부터 확인');
    h.server.priceStatus=503;await run(read);
    assert.equal(holidayDisputeRead(run,holidayDisputeAssets).day,null);
  });
});

test('달력 분쟁: 먼저 요청한 옛 응답과 연결 전환 전 응답을 버린다',async t=>{
  for(const changeRepo of [false,true])await t.test(changeRepo?'다른 연결':'교차 순서',async()=>{
    let hold=false,release;
    const {h,run,raw}=await sharedChartPrices(async(url,options,request)=>{
      const response=await request(url,options);
      if(hold&&new URL(url).pathname.endsWith('/contents/etf-planner-prices.json')){
        hold=false;return new Promise(resolve=>{release=()=>resolve(response);});
      }
      return response;
    });
    holidayDisputeSend(h,'old',holidayDisputeFile(raw,{flag:true}));
    hold=true;const pending=run('assetStore.sync()');await waitFor(()=>release);
    if(changeRepo){h.items.set(REPO_KEY,'other/fixture');h.fire('storage',{key:REPO_KEY});}
    holidayDisputeSend(h,'block',holidayDisputeFile(raw,{marked:true}));
    await run('readPrices(true)');
    release();await pending;
    assert.equal(holidayDisputeRead(run,holidayDisputePlanner).day,null);
    assert.equal(holidayDisputeRead(run,holidayDisputeAssets).day,null);
    if(changeRepo){
      holidayDisputeSend(h,'other',holidayDisputeFile(raw));
      h.items.set(REPO_KEY,REPO);h.fire('storage',{key:REPO_KEY});
      await run('readPrices(true)');
      assert.deepEqual(holidayDisputeRead(run,holidayDisputePlanner).proof,[],'다른 저장소의 분쟁 표식은 가져오지 않음');
    }
  });
});

test('달력 분쟁: 확인된 404는 시세만 지우고 불완전한 복구로는 날짜를 되살리지 않는다',async t=>{
  for(const asset404 of [true,false])await t.test(asset404?'자산 404':'플래너 404',async()=>{
    const {h,run,raw}=await sharedChartPrices();
    holidayDisputeSend(h,'open',holidayDisputeFile(raw,{flag:true}));
    await run('readPrices(true)');
    holidayDisputeSend(h,'dispute',holidayDisputeFile(raw,{marked:true}));
    await run('readPrices(true)');
    const deleteRead=asset404?'assetStore.sync()':'readPrices(true)';
    h.server.priceStatus=404;await run(deleteRead);await run(deleteRead);
    assert.equal(run('assetStore.futuresPriceCache.futuresFileMissing'),true);
    assert.deepEqual(holidayDisputeRead(run,'assetStore.futuresPriceCache').proof,[holidayDisputeDay]);
    if(!asset404)assert.equal(h.items.has('etf-planner-prices'),false);
    h.server.priceStatus=0;
    holidayDisputeSend(h,'partial',holidayDisputeFile(raw,{official:false}));
    await run(asset404?'readPrices(true)':'assetStore.sync()');
    assert.equal(holidayDisputeRead(run,holidayDisputeAssets).day,null);
    assert.deepEqual(holidayDisputeRead(run,holidayDisputeAssets).manual,[]);
    assert.deepEqual(holidayDisputeRead(run,holidayDisputeAssets).proof,[holidayDisputeDay]);
    holidayDisputeSend(h,'resolved',holidayDisputeFile(raw,{flag:true,official:false,stamp:'2026-12-30T14:51:00+09:00'}));
    await run('readPrices(true)');
    assert.deepEqual(holidayDisputeRead(run,holidayDisputeAssets).manual,[holidayDisputeMonth]);
  });
});

test('달력 분쟁: 교차 캐시의 승계 플래그는 해소 증거가 아니고, 새 원문 플래그만 해소한다',async()=>{
  const {h,run,raw}=await sharedChartPrices();
  const stamp=minute=>`2026-12-30T14:${minute}:00+09:00`;
  holidayDisputeSend(h,'open',holidayDisputeFile(raw,{flag:true,stamp:stamp(50)}));
  await run('readPrices(true)');
  const other=JSON.parse(h.items.get('etf-planner-prices'));
  holidayDisputeSend(h,'dispute',holidayDisputeFile(raw,{marked:true,stamp:stamp(40)}));
  await run('assetStore.sync()');
  assert.equal(holidayDisputeRead(run,holidayDisputePlanner).day,null,'자산만 받은 새 증거가 플래너에도 적용');
  assert.equal(holidayDisputeRead(run,holidayDisputeAssets).day,null,'나중 수집 시각의 선물 종가를 보여도 해당 날짜는 무효');
  // 별도 탭이 앞서 저장한 합쳐진 달력에는 남은 참값이 있지만 이 날짜를 명시한 새 원문은 없다.
  assert.equal(other.usdFuturesCalendar.days[holidayDisputeDay],true);
  h.context.other=other;
  assert.equal(holidayDisputeRead(run,'futuresMarginPriceSource(other,assetStore.futuresPriceCache,assetStore.priceRepo)').day,null,
    '같은 저장소의 더 새 응답이 분쟁을 명시하면 이전 종가 캐시가 그 날짜를 되살리지 않음');
  run(`other.futuresRead=futuresPriceReadStamp(assetStore.futuresPriceCache.futuresRead);
    other.futuresPoll=other.futuresRead;
    localStorage.setItem("etf-planner-prices",JSON.stringify(other));`);
  const inherited=holidayDisputeRead(run,'futuresCalendarEvidence(assetStore.futuresPriceCache, other)');
  assert.equal(inherited.day,null);
  assert.deepEqual(inherited.proof,[holidayDisputeDay]);
  holidayDisputeSend(h,'partial',holidayDisputeFile(raw,{official:false,stamp:stamp(41)}));
  await run('assetStore.sync()');
  assert.equal(holidayDisputeRead(run,holidayDisputePlanner).day,null);
  holidayDisputeSend(h,'recovered',holidayDisputeFile(raw,{flag:false,official:false,stamp:stamp(42)}));
  await run('assetStore.sync()');
  assert.deepEqual(JSON.parse(run('JSON.stringify(assetStore.futuresPriceCache.usdCalendarResolvedDays)')),{[holidayDisputeDay]:false});
  assert.equal(holidayDisputeRead(run,holidayDisputeAssets).day,'2026-12-30','응답이 그 날짜를 휴장으로 확정');
  holidayDisputeSend(h,'recovered-partial',holidayDisputeFile(raw,{official:false,stamp:stamp(43)}));
  await run('assetStore.sync()');
  assert.equal(holidayDisputeRead(run,holidayDisputeAssets).day,'2026-12-30');
});

test('달력 분쟁: 잘못된 수집 시각은 기존 분쟁을 해소하지 않는다',async t=>{
  const values=[['누락',undefined],['해석 실패','invalid'],['달력상 없는 날','2027-02-30T14:59:00+09:00'],
    ['문자열로 바뀌는 배열',['2026-12-30T14:59:00+09:00']]];
  for(const [mode,stamp] of values)await t.test(mode,async()=>{
    const {h,run,raw}=await sharedChartPrices();
    holidayDisputeSend(h,'open',holidayDisputeFile(raw,{flag:true,stamp:'2026-12-30T14:45:00+09:00'}));
    await run('readPrices(true)');
    assert.equal(holidayDisputeRead(run,holidayDisputePlanner).day,holidayDisputeDay);
    h.context.oldHolidayPlanner=JSON.parse(h.items.get('etf-planner-prices'));
    holidayDisputeSend(h,'dispute',holidayDisputeFile(raw,{marked:true}));
    await run('assetStore.sync()');
    assert.equal(holidayDisputeRead(run,holidayDisputePlanner).day,null);
    const malformed=holidayDisputeFile(raw,{flag:true});
    if(stamp===undefined)delete malformed.updatedAt;else malformed.updatedAt=stamp;
    const sleepy='futuresMarginPriceSource(oldHolidayPlanner,assetStore.futuresPriceCache,assetStore.priceRepo)';
    const stillDisputed=source=>{
      const read=holidayDisputeRead(run,source);
      assert.equal(read.day,null);
      assert.deepEqual(read.proof,[holidayDisputeDay]);
      assert.equal(read.pnl.reason,'월초 정산가 대기');
      assert.deepEqual(read.manual,[]);
    };
    holidayDisputeSend(h,'malformed-asset',malformed);await run('assetStore.sync()');
    stillDisputed(sleepy);
    holidayDisputeSend(h,'malformed-planner',malformed);await run('readPrices(true)');
    stillDisputed(holidayDisputePlanner);stillDisputed(holidayDisputeAssets);
    holidayDisputeSend(h,'valid-partial',holidayDisputeFile(raw,{official:false}));await run('assetStore.sync()');
    stillDisputed(holidayDisputeAssets);
    holidayDisputeSend(h,'valid-explicit',holidayDisputeFile(raw,{flag:true,official:false,stamp:'2026-12-30T14:51:00+09:00'}));await run('readPrices(true)');
    for(const source of [holidayDisputePlanner,holidayDisputeAssets]){
      const read=holidayDisputeRead(run,source);
      assert.equal(read.day,holidayDisputeDay);assert.deepEqual(read.proof,[]);
      assert.deepEqual(read.manual,[holidayDisputeMonth]);
    }
  });
});

test('달력 분쟁: 뒤늦게 새로 조회한 이전 수집본은 해소 근거가 아니다',async t=>{
  const when=minute=>`2026-12-30T14:${minute}:00+09:00`;
  for(const asset of [false,true])await t.test(asset?'자산 일반 조회':'플래너 일반 조회',async()=>{
    const {h,run,raw}=await sharedChartPrices();
    const read=asset?'assetStore.sync()':'readPrices(true)';
    holidayDisputeSend(h,'warm-44',holidayDisputeFile(raw,{flag:true,stamp:when(44)}));
    await run('readPrices(true)');
    holidayDisputeSend(h,'marked-50',holidayDisputeFile(raw,{marked:true,stamp:when(50)}));
    await run(read);
    for(const source of [holidayDisputePlanner,holidayDisputeAssets])assert.equal(holidayDisputeRead(run,source).day,null);
    holidayDisputeSend(h,'rollback-45',holidayDisputeFile(raw,{flag:true,stamp:when(45)}));
    await run(read);
    const cache=asset?'assetStore.futuresPriceCache':'priceData';
    assert.equal(run(cache+'.etag'),'"rollback-45"','이전 요청의 늦은 응답이 아니라 새 200으로 수신한 파일');
    const pending=source=>{
      const current=holidayDisputeRead(run,source);
      assert.equal(current.day,null);
      assert.deepEqual(current.proof,[holidayDisputeDay]);
      assert.equal(current.pnl.reason,'월초 정산가 대기');
      assert.deepEqual(current.manual,[]);
    };
    for(const source of [holidayDisputePlanner,holidayDisputeAssets])pending(source);
    holidayDisputeSend(h,'much-older',holidayDisputeFile(raw,{stamp:'2026-11-01T14:50:00+09:00'}));
    await run(read);
    assert.deepEqual(holidayDisputeRead(run,holidayDisputeAssets).proof,[holidayDisputeDay],
      '더 오래된 200도 분쟁의 보관 범위를 과거로 되돌리지 않음');
    holidayDisputeSend(h,'equal-50',holidayDisputeFile(raw,{flag:true,stamp:when(50)}));
    await run(read);
    for(const source of [holidayDisputePlanner,holidayDisputeAssets])pending(source);
    holidayDisputeSend(h,'recover-51',holidayDisputeFile(raw,{flag:true,stamp:when(51)}));
    await run(read);
    for(const source of [holidayDisputePlanner,holidayDisputeAssets])
      assert.equal(holidayDisputeRead(run,source).day,holidayDisputeDay);
    holidayDisputeSend(h,'old-dispute-50',holidayDisputeFile(raw,{marked:true,stamp:when(50)}));
    await run(read);
    for(const source of [holidayDisputePlanner,holidayDisputeAssets])
      assert.equal(holidayDisputeRead(run,source).day,holidayDisputeDay,'이미 해소된 날을 더 옛 분쟁이 닫지 않음');
  });
});

test('플래너 종료 이벤트는 실제 대기 표식을 유지하고 온라인에서 일반 병합으로 재시도한다',async()=>{
  let fail=false;const opts=[];
  const local=leaveLocal(),h=harness({local,remote:local,base:snap(local),realLeave:true,fetcher:async(url,options,request)=>{
    if(options.method==='PUT'){
      opts.push(options.keepalive);
      if(fail)throw new TypeError('synthetic connection interrupted');
    }
    return request(url,options);
  }});
  await h.restored();
  const queued=(repo=REPO)=>{h.context.checkRepoName=repo;return vm.runInContext('pageLeave.hasPending("planner",checkRepoName)',h.context);};
  const unload=()=>{let blocked=false;const event={preventDefault(){blocked=true;}};h.fire('beforeunload',event);return [blocked,event.returnValue];};
  assert.deepEqual(unload(),[false,undefined]);
  editNote(h);
  assert.equal(queued(),true);assert.equal(queued('another/fixture'),false);
  assert.deepEqual(unload(),[true,'']);
  assert.ok(vm.runInContext('sync.timer',h.context));
  fail=true;hidePage(h);h.fire('pagehide');
  assert.equal(vm.runInContext('sync.timer',h.context),null);
  await syncIdle(h);assert.deepEqual(opts,[true]);
  h.fire('pagehide');await syncIdle(h);assert.deepEqual(opts,[true],'실패 응답 뒤 종료 신호가 같은 기록을 다시 보내지 않는다');
  assert.equal(queued(),true);assert.deepEqual(unload(),[false,undefined]);
  assert.equal(JSON.parse(h.items.get('test-state')).plans[0].note,'방금 쓴 가상 메모');
  fail=false;assert.equal(h.context.document.hidden,true);h.fire('online');await syncIdle(h);
  assert.deepEqual(opts,[true,true]);assert.equal(queued(),false);
  assert.equal(h.remoteData().plans[0].note,'방금 쓴 가상 메모');
  editNote(h,'다음 가상 수정');h.context.navigator.onLine=false;
  hidePage(h);h.fire('pagehide');await syncIdle(h);
  assert.equal(queued(),true);assert.deepEqual(unload(),[false,undefined]);
  h.elements.get('disconnectRepo').click();assert.equal(queued(),false);
  assert.deepEqual(opts,[true,true]);
});

test('플래너 이전 전송 성공이 그동안 저장된 최신 대기 표시를 지우지 않는다',async()=>{
  const local=leaveLocal(),n=[];
  let hold=false,release;
  const h=harness({local,remote:local,base:snap(local),realLeave:true,fetcher:async(url,options,request)=>{
    if(options.method==='PUT'){
      n.push(options.keepalive);
      if(hold){hold=false;await new Promise(resolve=>release=resolve);}
    }
    return request(url,options);
  }});
  await h.restored();editNote(h,'먼저 쓴 가상 메모');hold=true;
  hidePage(h);
  for(let i=0;i<100&&!release;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.ok(release);editNote(h,'나중 가상 메모');h.fire('pagehide');release();await syncIdle(h);
  assert.equal(h.remoteData().plans[0].note,'먼저 쓴 가상 메모');
  assert.equal(vm.runInContext('pageLeave.hasPending("planner",sync.repo)',h.context),true);
  assert.deepEqual(n,[true]);
  h.context.document.hidden=false;h.fire('pageshow',{persisted:true});await syncIdle(h);
  assert.equal(h.remoteData().plans[0].note,'나중 가상 메모');
  assert.equal(vm.runInContext('pageLeave.hasPending("planner",sync.repo)',h.context),false);
});

test('이전 스냅샷의 성공은 다른 탭이 이미 저장한 메모의 대기열을 지우지 않는다',async()=>{
  const local=leaveLocal(),h=harness({local,remote:local,base:snap(local),realLeave:true});
  await h.restored();editNote(h,'이 탭의 가상 메모');
  const accepted=vm.runInContext('dataSnapshot()',h.context);
  const peer=JSON.parse(h.items.get('test-state'));peer.plans[0].note='다른 탭의 최신 가상 메모';
  h.items.set('test-state',JSON.stringify(peer));
  h.context.accepted=accepted;
  vm.runInContext('markSynced(accepted,"fake-published-sha")',h.context);
  assert.equal(vm.runInContext('pageLeave.hasPending("planner",sync.repo)',h.context),true);
  assert.equal(JSON.parse(h.items.get('test-state')).plans[0].note,peer.plans[0].note);
});

test('기기에 쓰지 못한 달러선물 메모는 브라우저 이탈 확인에서 보호한다',async()=>{
  const local=leaveLocal(),h=harness({local,connect:false,realLeave:true});await h.restored();vm.runInContext('save()',h.context);
  const put=h.context.localStorage.setItem;h.context.localStorage.setItem=(k,v)=>{if(k==='test-state')throw Error('synthetic quota');return put(k,v);};
  vm.runInContext('state.futures.note="메모리에만 남은 가상 메모";save()',h.context);
  const event={preventDefault(){this.blocked=true;}};h.fire('beforeunload',event);
  assert.equal(event.blocked,true);
  assert.equal(vm.runInContext('state.futures.note',h.context),'메모리에만 남은 가상 메모');
  assert.notEqual(JSON.parse(h.items.get('test-state')).futures.note,'메모리에만 남은 가상 메모');
  h.context.localStorage.setItem=put;vm.runInContext('save()',h.context);
  const cleared={preventDefault(){this.blocked=true;}};h.fire('beforeunload',cleared);assert.equal(cleared.blocked,undefined);
});

test('달러선물 메모는 저장 호출 전에도 이탈을 막고 입력 원복이나 저장 뒤에는 푼다',async()=>{
  const local=leaveLocal();local.futures.note='기기에 있는 가상 메모';
  const h=harness({local,connect:false,realLeave:true});await h.restored();
  const warned=()=>{const event={preventDefault(){this.blocked=true;}};h.fire('beforeunload',event);return event.blocked===true;};
  const draft=note=>{h.context.draft=note;vm.runInContext('state.futures.note=draft',h.context);}; // fNote.oninput의 실제 상태 전이
  assert.equal(warned(),false);
  draft('저장 전 가상 메모');assert.equal(warned(),true);
  assert.equal(vm.runInContext('plannerMemoryOnly()',h.context),true,'내부 이동에도 같은 보호를 전달한다');
  assert.equal(vm.runInContext('sync.localFailed',h.context),false);
  draft(local.futures.note);assert.equal(warned(),false);
  draft('저장할 가상 메모');await vm.runInContext('save()',h.context);assert.equal(warned(),false);
  assert.equal(h.server.requests,0);
});

test('분할매도·재매수·분할매수의 별도 메모 초안은 포커스나 재렌더 여부와 무관하게 보호한다',()=>{
  const h=harness({connect:false}),guard=h.leave[0];
  const fields=new Map();h.context.document.getElementById=id=>fields.get(id);
  h.context.rebuyPick=()=>({note:'이미 확정한 메모'});
  let otherCard=false;h.context.purchasePlanner={hasUnpersistedMemo:()=>otherCard};
  assert.equal(guard.unpersisted(),false);
  fields.set('planNote',{defaultValue:'',value:'매도 초안'});assert.equal(guard.unpersisted(),true);
  fields.delete('planNote');
  fields.set('rNote',{defaultValue:'예전 기본값',value:'이미 확정한 메모'});assert.equal(guard.unpersisted(),false);
  fields.get('rNote').value='재매수 초안';assert.equal(guard.unpersisted(),true);
  h.context.rebuyPick=()=>({note:'\n이미 확정한 메모'});
  fields.get('rNote').defaultValue=fields.get('rNote').value='이미 확정한 메모';assert.equal(guard.unpersisted(),false,'textarea의 첫 줄바꿈을 다시 렌더한 저장본');
  fields.delete('rNote');
  fields.set('purchaseMemo',{defaultValue:'',value:'매수대기 초안'});assert.equal(guard.unpersisted(),true);
  fields.delete('purchaseMemo');otherCard=true;assert.equal(guard.unpersisted(),true);
  otherCard=false;assert.equal(guard.unpersisted(),false);
});

test('다른 기기의 증권사 기간 이동과 손절 정정은 같은 정산 묶음에서 양방향으로 선택한다',()=>{
  const base=empty();
  base.futures={...base.futures,positions:[{month:'203101',contracts:2,settlementPrice:1100}],baselinePnl:5000,
    baselinePnlWindow:{start:'2030-01',asOf:'2030-12-20',amount:5000,carry:0,averages:[]}};
  const local=structuredClone(base),remote=structuredClone(base);
  local.futures.baselinePnlWindow={start:'2030-02',asOf:'2031-01-03',amount:3500,carry:1500,averages:[],
    months:{'2030-01':1500}};
  local.futures.positions[0].settlementPrice=1110;
  remote.futures.baselinePnl=4500;
  remote.futures.positions[0].contracts=1;
  remote.futures.rebuy={cuts:[{contracts:1,price:1099,settlementPrice:1100,month:'203101'}]};
  const h=harness({connect:false});h.context.fixture={local,remote,base};
  for(const [side,expected] of [[true,local],[false,remote]]){
    h.context.side=side;
    const result=vm.runInContext('mergePlannerFutures(fixture.local,fixture.remote,fixture.base,side)',h.context);
    assert.ok(result.conflicts.some(path=>path.join('.')==='futures.baselinePnl'));
    assert.equal(result.value.futures.baselinePnl,expected.futures.baselinePnl);
    assert.equal(JSON.stringify(result.value.futures.baselinePnlWindow),JSON.stringify(expected.futures.baselinePnlWindow));
    assert.equal(JSON.stringify(result.value.futures.positions),JSON.stringify(expected.futures.positions));
    assert.equal(JSON.stringify(result.value.futures.rebuy),JSON.stringify(expected.futures.rebuy));
    h.context.mergedWindow=result.value;vm.runInContext('externalData.planner(mergedWindow)',h.context);
  }
  h.context.windowOnly=JSON.stringify({plans:[],futures:{baselinePnl:0,positions:[],baselinePnlWindow:base.futures.baselinePnlWindow}});
  assert.equal(vm.runInContext('isBlank(windowOnly)',h.context),false);
});
test('옛 선물 기록은 같은 달러선물 JSON을 그대로 보존하고 동기화에서 기록을 만들지 않는다',()=>{
  const h=harness({connect:false}),base=empty();
  base.futures={targetPrice:1234,baselinePnl:-10,positions:[],levels:[],note:'가상'};
  h.context.fixture=base;
  const result=vm.runInContext('mergePlannerFutures(fixture,fixture,fixture,true)',h.context);
  assert.equal(JSON.stringify(result.value),JSON.stringify(base));
  assert.equal(result.conflicts.length,0);
});

test('실제 동기화 충돌 선택은 증권사 창과 손절 원값을 한 번만 저장하며 별도 탭 저장 중에도 원복한다',async()=>{
  for(const keep of ['keepLocal','keepRemote']){
    const base=empty();
    base.futures={...base.futures,positions:[{month:'203001',contracts:2,settlementPrice:1100}],baselinePnl:5000,
      baselinePnlWindow:{start:'2029-02',asOf:'2030-01-04',amount:5000,carry:0,averages:[]}};
    const local=structuredClone(base),remote=structuredClone(base);
    local.futures.baselinePnl=8000;local.futures.baselinePnlWindow.amount=8000;
    local.futures.positions[0].settlementPrice=1110;
    remote.futures.baselinePnl=-5000;remote.futures.positions[0].contracts=1;
    remote.futures.rebuy={cuts:[{contracts:1,price:1099,month:'203001',settlementPrice:1100}]};
    const h=harness({local,remote,base:snap(base),stored:{'test-state':JSON.stringify(local)}});
    const pending=h.restored();
    for(let i=0;i<40&&!h.elements.get(keep)?.onclick;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.ok(h.elements.get('conflictDialog')?.open);
    h.elements.get(keep).onclick();await pending;
    const expected=keep==='keepLocal'?local:remote;
    for(const doc of [h.remoteData(),JSON.parse(h.items.get('test-state'))]){
      assert.equal(doc.futures.baselinePnl,expected.futures.baselinePnl);
      assert.deepEqual(doc.futures.baselinePnlWindow,expected.futures.baselinePnlWindow);
      assert.deepEqual(doc.futures.positions,expected.futures.positions);
      assert.deepEqual(doc.futures.rebuy,expected.futures.rebuy);
    }
    h.context.stale=local;
    const bytes=h.items.get('test-state');
    assert.equal(await vm.runInContext('save(stale,"futures",()=>false)',h.context),false);
    assert.equal(h.items.get('test-state'),bytes);
  }
});

test('백업 실현손익의 보정 후 원값만 같으면 월초 확인을 유지하고 옛 형식은 선택 필드를 만들지 않는다',async()=>{
  const old=empty();
  old.futures={...old.futures,baselinePnl:4000,positions:[],levels:[],
    monthPnlCheck:{month:'2027-01',raw:{baselinePnl:4000,lots:[]}}};
  const newDoc=structuredClone(old);
  newDoc.futures.baselinePnl=6000;
  newDoc.futures.baselinePnlWindow={start:'2026-03',asOf:'2027-02-02',amount:6000,carry:0,adjustment:2000,averages:[]};
  const h=harness({local:old,connect:false,stored:{'test-state':JSON.stringify(old)}});
  h.context.confirm=()=>true;let warned=0;h.context.alert=()=>{warned++;};
  const restore=async value=>h.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(value)}],value:'backup.json'}});
  const saved=()=>JSON.parse(h.items.get('test-state')).futures;
  await restore(newDoc);
  assert.deepEqual(saved().monthPnlCheck,old.futures.monthPnlCheck);
  assert.deepEqual(saved().baselinePnlWindow,newDoc.futures.baselinePnlWindow);
  const invalid=structuredClone(newDoc);invalid.futures.baselinePnlWindow.asOf='2027-02-30';
  const warningsBefore=warned;await restore(invalid);assert.equal(warned,warningsBefore+1);
  assert.deepEqual(saved().baselinePnlWindow,newDoc.futures.baselinePnlWindow);
  await restore(old);assert.equal(Object.hasOwn(saved(),'baselinePnlWindow'),false);
  assert.deepEqual(saved().monthPnlCheck,old.futures.monthPnlCheck);
});

test('증권사 실현손익 수정과 다른 기기의 재매수 메모만 겹치면 자동으로 각각 보존한다',()=>{
  const base=empty(),w={start:'2029-02',asOf:'2030-01-20',amount:310,carry:0,averages:[]};
  base.futures={...base.futures,baselinePnl:310,baselinePnlWindow:w,
    positions:[{month:'203001',contracts:2,settlementPrice:1100}],rebuy:{cuts:[],note:'가상 메모'}};
  const local=structuredClone(base),remote=structuredClone(base);
  local.futures.baselinePnl=349;local.futures.baselinePnlWindow.amount=349;
  local.futures.positions[0].settlementPrice=1111;
  remote.futures.rebuy.note='다른 기기 메모';
  const h=harness({connect:false});h.context.fixture={local,remote,base};
  const merged=vm.runInContext('mergePlannerFutures(fixture.local,fixture.remote,fixture.base)',h.context);
  assert.equal(merged.conflicts.length,0);
  assert.equal(merged.value.futures.baselinePnl,349);
  assert.equal(merged.value.futures.baselinePnlWindow.amount,349);
  assert.equal(merged.value.futures.positions[0].settlementPrice,1111);
  assert.equal(merged.value.futures.rebuy.note,'다른 기기 메모');
});

test('달러선물 실현손익 경합의 양쪽 선택: 분할매수 체결·보유와 연결 기록이 다른 원본으로 섞이지 않는다',async()=>{
  const base=empty(),month='203001';
  const levels=[{days:25,unit:'일선',price:1100,confirmed:true,contracts:1,tranches:[{slot:0,price:1100,completed:false,executionPrice:null}]}];
  base.futures={...base.futures,baselinePnl:5000,positions:[{month,contracts:2,settlementPrice:1100}],levels,rebuy:{note:'기준 메모',cuts:[],stages:[]},
    baselinePnlWindow:{start:'2029-02',asOf:'2030-01-04',amount:5000,carry:0,averages:[[month,2,1100]]}};
  for(const keep of ['keepLocal','keepRemote'])for(const reverse of [false,true]){
    const payout=structuredClone(base),fill=structuredClone(base),f=fill.futures;
    payout.futures.baselinePnl=8000;payout.futures.baselinePnlWindow.amount=8000;
    payout.futures.note='독립 선물 메모';
    f.positions[0].contracts=3;
    Object.assign(f.levels[0].tranches[0],{completed:true,executionPrice:1100,mergedMonth:month,month});
    f.rebuy.note='독립 재매수 메모';
    const [local,remote]=reverse?[fill,payout]:[payout,fill],chosen=keep==='keepLocal'?local:remote;
    const h=harness({local,remote,base:snap(base),stored:{'test-state':JSON.stringify(local)}});
    h.context.fixture={local,remote,base,prefer:keep==='keepLocal'};
    const direct=vm.runInContext('mergePlannerFutures(fixture.local,fixture.remote,fixture.base,fixture.prefer)',h.context);
    assert.deepEqual(JSON.parse(JSON.stringify(direct.value.futures.levels)),chosen.futures.levels);
    const completion=h.restored();
    for(let i=0;i<40&&!h.elements.get(keep)?.onclick;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.ok(h.elements.get('conflictDialog')?.open);
    h.elements.get(keep).onclick();await completion;
    for(const result of [h.remoteData(),JSON.parse(h.items.get('test-state'))]){
      assert.equal(result.futures.baselinePnl,chosen.futures.baselinePnl);
      assert.deepEqual(result.futures.levels,chosen.futures.levels);
      assert.deepEqual(result.futures.positions,chosen.futures.positions);
      assert.equal(result.futures.note,'독립 선물 메모');
      assert.equal(result.futures.rebuy.note,'독립 재매수 메모');
    }
  }
});

test('정산 선택은 손절·재매수·보관·세대·월물교체까지 한 원본으로 보존하며 시세는 따로 반영한다',()=>{
  const {base,local:restarted}=restartSyncFixtures('restart-only'),month='202612';
  base.futures.baselinePnlWindow={start:'2026-01',asOf:'2026-12-15',amount:Number(base.futures.baselinePnl)||0,carry:0,averages:[]};
  const payout=structuredClone(base),changed=structuredClone(base);
  payout.futures.baselinePnl=25000;payout.futures.baselinePnlWindow.amount=25000;
  const r=changed.futures;
  r.positions=[{month,contracts:1,settlementPrice:1301}];
  r.rebuy={cuts:[{contracts:1,price:1290,settlementPrice:1300,month}],stages:[{name:'32일선',done:true,contracts:1,price:1301,execPrice:1301,month}]};
  r.rolls=[{from:month,to:'202701',contracts:1}];
  r.buyPlan=structuredClone(restarted.futures.buyPlan);
  r.buyPlanEpoch=restarted.futures.buyPlanEpoch;
  r.buyPlanArchive=structuredClone(restarted.futures.buyPlanArchive);
  const h=harness({connect:false}),auto=structuredClone(base);
  h.context.caseData={base,payout,changed,auto,prices:{updatedAt:'2026-12-16T01:00:00Z',fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-16',close:1301,ma:{},closes:{D:Array(25).fill(1304)}}}}};
  const results=vm.runInContext(`(()=>{
    const {base,payout,changed,auto,prices}=caseData;
    fillPrices(auto,prices);
    return {
      autoPrice:auto.futures.levels[0].price,
      clean:mergePlannerFutures(payout,auto,base,true,null),
      choices:[true,false].map(prefer=>mergePlannerFutures(payout,changed,base,prefer,null))
    };
  })()`,h.context);
  assert.equal(results.autoPrice,1304);
  assert.equal(results.clean.conflicts.length,0);assert.equal(results.clean.value.futures.levels[0].price,1304);
  assert.equal(results.clean.value.futures.baselinePnl,25000);
  for(const [i,want] of [payout,changed].entries()){
    const {value,conflicts}=results.choices[i];
    assert.ok(conflicts.some(p=>p.join('.')==='futures.baselinePnl'));
    for(const k of ['positions','rebuy','rolls','levels','buyPlan','buyPlanEpoch','buyPlanArchive','baselinePnlWindow']){
      assert.equal(JSON.stringify(value.futures[k]),JSON.stringify(want.futures[k]),k);
    }
  }
});

test('월초 수량 변경의 계속 보유 제외는 기기 저장·다른 평균가 입력 전에도 유지된다',()=>{
  const prior=empty(),now=Date.parse('2027-01-01T05:00:00Z');
  prior.futures={...prior.futures,baselinePnl:33000,levels:[],positions:[{month:'202701',contracts:3,settlementPrice:1010},{month:'202702',contracts:2,settlementPrice:1024}],
    baselinePnlWindow:{start:'2026-01',asOf:'2026-12-28',amount:33000,carry:0,averages:[['202701',3,1010],['202702',2,1024]]}};
  const h=harness({local:prior,connect:false,stored:{'test-state':JSON.stringify(prior)}});
  h.context.Date=class extends Date{static now(){return now;}};
  for(const quantity of [2,3]){
    h.context.quantity=quantity;
    assert.equal(vm.runInContext('state.futures.positions[0].contracts=quantity;save(undefined,"futures")',h.context),true);
    const stored=JSON.parse(h.items.get('test-state')).futures.baselinePnlWindow.opening;
    assert.deepEqual(stored,{month:'2027-01',lots:{'202701':[0,0],'202702':[2,0]}});
    assert.equal(JSON.stringify(h.context.state.futures.baselinePnlWindow.opening),JSON.stringify(stored));
  }
  const edits=vm.runInContext(`(()=>{
    const f=state.futures,next={...f,positions:f.positions.map((p,i)=>({...p,settlementPrice:i?1025:1020}))};
    return prepareFuturesWindowAverage(f,next,null).next.baselinePnlWindow.opening;
  })()`,h.context);
  assert.deepEqual(JSON.parse(JSON.stringify(edits)),{month:'2027-01',lots:{'202701':[0,0],'202702':[2,-20000]}});
});

test('월초 월물 삭제의 저장과 복구는 같은 보정 근거를 유지하고 실패·후속 변경은 원본을 덮지 않는다',()=>{
  const now=Date.parse('2027-01-01T05:00:00Z');
  for(const phase of ['unopened','pending','settled','disqualified','unsaved']){
    const prior=empty();
    prior.futures={baselinePnl:33000,levels:[],positions:[{month:'202701',contracts:3,settlementPrice:1010},{month:'202702',contracts:2,settlementPrice:1020}],
      baselinePnlWindow:{start:'2026-01',asOf:'2026-12-28',amount:33000,carry:0,averages:[['202701',3,1010],['202702',2,1020]]}};
    if(phase==="settled")Object.assign(prior.futures.baselinePnlWindow,{start:'2026-02',asOf:'2026-12-31',amount:25000,carry:8000,months:{'2026-01':8000},
      preserveMonth:true,opening:{month:'2027-01',lots:{'202701':[3,0],'202702':[2,0]}}});
    const carryDelta=phase==='pending'?-30000:0,eligible=phase==='disqualified'?0:3;
    if(phase==='pending'||phase==='disqualified')prior.futures.baselinePnlWindow.opening={month:'2027-01',lots:{'202701':[eligible,carryDelta],'202702':[2,0]}};
    if(phase==='unsaved')prior.futures.levels=[{price:1010,tranches:[{price:1010,completed:true,executionPrice:1010,mergedMonth:'202701'}]}];
    const h=harness({local:prior,connect:false,stored:{'test-state':JSON.stringify(prior)}});
    const go=code=>vm.runInContext(code,h.context),persist=()=>JSON.parse(h.items.get('test-state')).futures;
    h.context.Date=class extends Date{static now(){return now;}};
    vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../js/futures.js'),'utf8'),h.context);
    go('renderFutures=()=>{};$("addPosition").focus=$("undoFuturePosition").focus=()=>{}');
    const old=h.context.state.futures,write=h.context.localStorage.setItem;
    const fail=()=>{h.context.localStorage.setItem=(k,v)=>{if(k==='test-state')throw Error('test write failure');return write(k,v);};};
    const permit=()=>{h.context.localStorage.setItem=write;};
    const erase=()=>go('openFuturePositionDelete(0);$("confirmFuturePositionDelete").click()');
    fail();erase();
    assert.equal(h.context.state.futures,old);
    assert.deepEqual(persist().positions,prior.futures.positions);
    assert.equal(go('futurePositionUndo'),null);
    assert.equal(go('$("futurePositionDeleteDialog").open'),true);
    assert.match(go('$("futurePositionDeleteError").textContent'),/저장하지 못했습니다/);
    permit();
    if(phase==='unsaved'){
      go('$("futurePositionDeleteDialog").close()');
      fail();go('setFutureTrancheExec(state.futures,0,0,1013);save(undefined,"futures")');
      assert.equal(persist().positions[0].settlementPrice,1010);
      assert.equal(h.context.state.futures.positions[0].settlementPrice,1011);
      permit();erase();
    }else go('$("confirmFuturePositionDelete").click()');
    const removed=persist(),candidate={'202701':[0,carryDelta],'202702':[2,0]};
    assert.equal(go('canRestoreFuturePosition(state.futures,futurePositionUndo)'),true);
    assert.equal(removed.positions.length,1);
    assert.deepEqual(removed.baselinePnlWindow.opening.lots,candidate);

    fail();go('undoFuturePositionDeletion()');
    assert.deepEqual(persist(),removed);
    assert.equal(h.context.state.futures.positions.length,1);
    assert.equal(go('canRestoreFuturePosition(state.futures,futurePositionUndo)'),true,'실패한 실행 취소는 기회를 소비하지 않음');
    assert.match(go('$("futurePositionUndoError").textContent'),/저장하지 못했습니다/);
    permit();go('state.futures.note="가상 새 메모";save();undoFuturePositionDeletion()');
    const restored=structuredClone(prior.futures.positions);
    if(phase==='unsaved')restored[0].settlementPrice=1011;
    assert.deepEqual(persist().positions,restored);
    assert.equal(persist().note,'가상 새 메모');
    assert.deepEqual(persist().baselinePnlWindow.opening.lots,{'202701':[phase==='unsaved'?0:eligible,carryDelta],'202702':[2,0]});
    assert.equal(go('futurePositionUndo'),null);
    assert.equal(Object.hasOwn(persist(),'futureDeletionOpening'),false);

    erase();
    go('state.futures.positions[0].contracts=1;save(undefined,"futures")');
    const edited=persist();
    assert.equal(go('canRestoreFuturePosition(state.futures,futurePositionUndo)'),false);
    go('undoFuturePositionDeletion()');
    assert.deepEqual(persist(),edited);
  }
});

function settlementRestartFixtures(kind){
  const {base,local:restarted,changed:other}=restartSyncFixtures(kind==="different-restarts"?'both':'restart-only');
  base.futures.buyPlanEpoch='base-epoch';
  base.futures.buyPlanArchive=[{...structuredClone(restarted.futures.buyPlanArchive[0]),id:'base-epoch',archivedAt:'2026-12-01T08:30:00Z'}];
  restarted.futures.buyPlanArchive.unshift(...structuredClone(base.futures.buyPlanArchive));
  base.futures.baselinePnlWindow={start:'2026-01',asOf:'2026-12-15',amount:5000,carry:0,averages:[]};
  restarted.futures.baselinePnlWindow=structuredClone(base.futures.baselinePnlWindow);
  if(kind!=="different-restarts")other.futures.buyPlanEpoch=base.futures.buyPlanEpoch;
  other.futures.buyPlanArchive=[...structuredClone(base.futures.buyPlanArchive),...(other.futures.buyPlanArchive||[])];
  other.futures.baselinePnl=8000;
  other.futures.baselinePnlWindow={...base.futures.baselinePnlWindow,amount:8000};
  if(kind==="shared-restart"){
    // 두 기기가 같은 재시작을 이미 갖고 있지만 병합 기준은 그 재시작 전이다.
    for(const key of ['buyPlan','buyPlanEpoch','buyPlanArchive','levels'])other.futures[key]=structuredClone(restarted.futures[key]);
    restarted.futures.positions[0].contracts=2;
  }
  return {base,restarted,other};
}
function assertSettlementRestartRecovery(h,discarded){
  const recovery=JSON.parse(h.items.get('etf-planner-sync-recovery')||'[]');
  const reason=vm.runInContext('futureBuyRestartBackupReason',h.context);
  const notice=vm.runInContext('futureBuyRestartNotice',h.context);
  assert.deepEqual(recovery.filter(item=>item.recoveryReason===reason).map(item=>item.futures),discarded?[discarded.futures]:[]);
  if(discarded)assert.match(notice,/새로 시작을 취소했습니다/);
  else assert.equal(notice,'');
}

test('정산·달러선물 재시작 동기화는 충돌 선택으로 실제 버린 재시작만 백업·안내한다',async t=>{
  for(const kind of ['one-restart','different-restarts','shared-restart'])for(const reverse of [false,true])for(const side of ['local','remote'])await t.test(`${kind} ${reverse} ${side}`,async()=>{
    const {base,restarted,other}=settlementRestartFixtures(kind);
    const [local,remote]=reverse?[other,restarted]:[restarted,other];
    const [chosen,loser]=side==='local'?[local,remote]:[remote,local];
    const h=harness({local,remote,base:snap(base),stored:{'test-state':JSON.stringify(local)}});
    const completion=h.restored(),button=side==='local'?'keepLocal':'keepRemote';
    for(let i=0;i<40&&!h.elements.get(button)?.onclick;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.elements.get('conflictDialog')?.open,true);
    h.elements.get(button).onclick();await completion;
    assert.match(h.status(),/^동기화 완료/);
    assert.deepEqual(h.remoteData().futures,chosen.futures);
    assert.deepEqual(JSON.parse(h.items.get('test-state')).futures,chosen.futures);
    assertSettlementRestartRecovery(h,kind!=="shared-restart"&&loser.futures.buyPlanEpoch!==base.futures.buyPlanEpoch?loser:null);
  });
});

test('정산·달러선물 재시작 두 탭 저장은 채택 결과와 재시작 복구 기록이 일치한다',async t=>{
  for(const kind of ['one-restart','different-restarts','shared-restart'])for(const reverse of [false,true])for(const preferMine of [false,true])await t.test(`${kind} ${reverse} ${preferMine}`,()=>{
    const {base,restarted,other}=settlementRestartFixtures(kind);
    const [mine,theirs]=reverse?[other,restarted]:[restarted,other];
    const [chosen,loser]=preferMine?[mine,theirs]:[theirs,mine];
    const h=harness({local:base,connect:false,stored:{'test-state':JSON.stringify(base)}});
    h.context.fixture={mine,preferMine};
    h.items.set('test-state',JSON.stringify(theirs));
    assert.equal(vm.runInContext('storePlannerNow(fixture.mine,fixture.preferMine)',h.context),true);
    assert.deepEqual(restartSyncRead(h.context.state.futures),chosen.futures);
    assert.deepEqual(JSON.parse(h.items.get('test-state')).futures,chosen.futures);
    assertSettlementRestartRecovery(h,kind!=="shared-restart"&&loser.futures.buyPlanEpoch!==base.futures.buyPlanEpoch?loser:null);
  });
});


test('정산·달러선물 재시작 두 탭 수신은 공유 세대의 재시작을 취소하지 않는다',async t=>{
  for(const reverse of [false,true])await t.test(reverse?'다른 탭의 보유':'다른 탭의 정산',()=>{
    const {base,restarted,other}=settlementRestartFixtures('shared-restart');
    const [mine,theirs]=reverse?[other,restarted]:[restarted,other];
    const h=harness({local:base,connect:false,stored:{'test-state':JSON.stringify(base)}});
    h.context.state=structuredClone(mine);
    h.items.set('test-state',JSON.stringify(theirs));
    assert.equal(vm.runInContext('absorbPlanner()',h.context),true);
    assert.deepEqual(restartSyncRead(h.context.state.futures),theirs.futures);
    assert.deepEqual(JSON.parse(h.items.get('test-state')).futures,theirs.futures);
    assertSettlementRestartRecovery(h,null);
  });
});

test('늦은 월초 정산의 보정과 미확인 표식은 동기화 기기 순서와 백업 복원에서 금액과 함께 유지한다',async()=>{
  const base=empty(), month='2027-05', priorMonth='2027-04';
  base.futures={positions:[],levels:[],baselinePnl:1000,
    baselinePnlWindow:{start:'2026-05',asOf:'2027-04-29',amount:1000,carry:0,averages:[]},
    monthPnlCheck:{month:priorMonth,raw:{baselinePnl:1000,lots:[]}}};
  const late=structuredClone(base),memo=structuredClone(base);
  late.futures.baselinePnl=1300;
  late.futures.baselinePnlWindow={start:'2026-06',asOf:'2027-05-02',amount:1300,carry:0,months:{'2026-05':0},averages:[],unresolvedMonth:month};
  memo.futures.note='가상 메모';
  for(const reverse of [false,true]){
    const [local,remote]=reverse?[memo,late]:[late,memo];
    const h=harness({local,remote,base:snap(base),stored:{'test-state':JSON.stringify(local)}});
    await h.restored();
    for(const doc of [h.remoteData(),JSON.parse(h.items.get('test-state'))]){
      assert.equal(doc.futures.baselinePnl,1300);
      assert.equal(doc.futures.note,'가상 메모');
      assert.deepEqual(doc.futures.baselinePnlWindow,late.futures.baselinePnlWindow);
    }
  }
  const h=harness({local:base,connect:false,stored:{'test-state':JSON.stringify(base)}});
  h.context.confirm=()=>true;h.context.alert=message=>assert.equal(message,'백업을 복원했습니다.');
  await h.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(late)}],value:'backup.json'}});
  assert.deepEqual(JSON.parse(h.items.get('test-state')).futures.baselinePnlWindow,late.futures.baselinePnlWindow);
  h.context.month=month;
  assert.equal(vm.runInContext('futuresPnlAtStart(state.futures,null,Date.parse(month+"-05T00:00:00Z")).reason',h.context),'월 경계 정산손익 확인 필요');
});

test('같은 날 달력 누락 재입력의 보정과 확인 범위가 양쪽 동기화 순서와 백업 복원에서 함께 남는다',async()=>{
  const h0=harness({connect:false});
  const base=empty(),f={positions:[],levels:[],baselinePnl:1000,
    baselinePnlWindow:{start:'2026-05',asOf:'2027-04-29',amount:1000,carry:0,averages:[]},
    monthPnlCheck:{month:'2027-04',raw:{baselinePnl:1000,lots:[]}}};
  base.futures=f;
  h0.context.f=f;
  h0.context.clock=Date.parse('2027-05-03T04:00:00Z');
  h0.context.prices={updatedAt:'2027-05-03T04:00:00Z',usdFuturesCalendar:{days:{'2027-05-03':true}}};
  h0.context.ledger={years:[{year:2026,months:[{m:5,futures:100}]}]};
  h0.context.ledgerMonths=vm.runInNewContext(pricesSource+"\n;\n"+fs.readFileSync(require('node:path').join(__dirname,'../js/assets-calc.js'),'utf8')+'\n;ledgerMonths');
  const settlement=vm.runInContext(`(()=>{
    const first=prepareFuturesWindow(f,1200,ledger,prices,clock).next;
    return prepareFuturesWindow(first,1250,ledger,{...prices,usdFuturesCalendar:null},clock).next;
  })()`,h0.context);
  assert.equal(settlement.baselinePnl,1350);
  assert.equal(settlement.baselinePnlWindow.adjustment,350);
  assert.equal(settlement.baselinePnlWindow.beforeFirstSession.first,'2027-05-03');
  const edit={...base,futures:structuredClone(settlement)},memo=structuredClone(base);
  memo.futures.note='가상 메모';
  for(const reverse of [false,true]){
    const [local,remote]=reverse?[memo,edit]:[edit,memo];
    const h=harness({local,remote,base:snap(base),stored:{'test-state':JSON.stringify(local)}});
    await h.restored();
    for(const doc of [h.remoteData(),JSON.parse(h.items.get('test-state'))]){
      assert.equal(doc.futures.baselinePnl,1350);
      assert.equal(doc.futures.note,'가상 메모');
      assert.deepEqual(doc.futures.baselinePnlWindow,edit.futures.baselinePnlWindow);
    }
  }
  const h=harness({local:base,connect:false,stored:{'test-state':JSON.stringify(base)}});
  h.context.confirm=()=>true;h.context.alert=msg=>assert.equal(msg,'백업을 복원했습니다.');
  await h.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(edit)}],value:'backup.json'}});
  assert.deepEqual(JSON.parse(h.items.get('test-state')).futures.baselinePnlWindow,edit.futures.baselinePnlWindow);
});

test('이전 달 첫 거래일 근거가 다음 달 실제 보유·체결 저장으로 넘어가면 검증 가능한 새 월초만 남긴다',async()=>{
  const date=Date.parse('2027-06-01T03:00:00Z');
  const initial=empty();
  initial.futures={baselinePnl:1300,positions:[{month:'202706',contracts:3,settlementPrice:1020},{month:'202707',contracts:2,settlementPrice:1020}],
    levels:[{days:25,unit:'일선',price:1020,contracts:1,tranches:[{price:1020,completed:true,executionPrice:1020,mergedMonth:'202706'}]}],
    baselinePnlWindow:{start:'2026-06',asOf:'2027-05-02',amount:1200,carry:100,adjustment:300,months:{'2026-05':100},
      averages:[['202706',3,1020],['202707',2,1020]],beforeFirstSession:true}};
  for(const kind of ['quantity','average','delete','execution']){
    const h=harness({local:structuredClone(initial),connect:false,stored:{'test-state':JSON.stringify(initial)}});
    h.context.Date=class extends Date {static now(){return date;}};
    vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../js/futures.js'),'utf8'),h.context);
    const go=src=>vm.runInContext(src,h.context);
    const disk=()=>JSON.parse(h.items.get('test-state'));
    go('renderFutures=()=>{};$("addPosition").focus=$("undoFuturePosition").focus=()=>{}');
    const save={
      quantity:'save({...state,futures:{...state.futures,positions:state.futures.positions.map((p,i)=>i?p:{...p,contracts:2})}},"futures")',
      average:'save({...state,futures:prepareFuturesWindowAverage(state.futures,{...state.futures,positions:state.futures.positions.map((p,i)=>i?p:{...p,settlementPrice:1021})},null).next},"futures")',
      delete:'openFuturePositionDelete(0);$("confirmFuturePositionDelete").click()',
      execution:'setFutureTrancheExec(state.futures,0,0,1023);save(undefined,"futures")'
    }[kind];
    const write=h.context.localStorage.setItem;
    h.context.localStorage.setItem=(k,v)=>{if(k==='test-state')throw Error('test write failure');return write(k,v);};
    await go(save);
    assert.deepEqual(disk(),initial);
    h.context.localStorage.setItem=write;
    if(kind==='delete')await go('$("confirmFuturePositionDelete").click()');
    else await go(save);
    h.context.persisted=disk();
    assert.doesNotThrow(()=>go('externalData.planner(persisted)'),kind);
    const {baselinePnl,baselinePnlWindow:w}=disk().futures;
    assert.equal(baselinePnl,1300);
    assert.equal(w.adjustment,300);
    assert.equal(w.opening.month,'2027-06');
    assert.deepEqual(w.opening.lots['202706'],kind==='average'?[3,-30000]:[0,0]);
    assert.equal(w.beforeFirstSession,undefined);
    if(kind==='quantity'){
      const changed=disk(),memo=structuredClone(initial);
      memo.futures.note='다른 기기 메모';
      for(const reverse of [false,true]){
        const [local,remote]=reverse?[memo,changed]:[changed,memo];
        const pair=harness({local,remote,base:snap(initial),stored:{'test-state':JSON.stringify(local)}});
        await pair.restored();
        for(const doc of [pair.remoteData(),JSON.parse(pair.items.get('test-state'))]){
          assert.equal(doc.futures.note,'다른 기기 메모');
          assert.deepEqual(doc.futures.baselinePnlWindow,w);
        }
      }
      const backup=harness({local:initial,connect:false,stored:{'test-state':JSON.stringify(initial)}});
      backup.context.confirm=()=>true;backup.context.alert=msg=>assert.equal(msg,'백업을 복원했습니다.');
      await backup.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(changed)}],value:'backup.json'}});
      assert.deepEqual(JSON.parse(backup.items.get('test-state')).futures.baselinePnlWindow,w);
    }
    if(kind==='delete'){
      await go('undoFuturePositionDeletion()');
      h.context.persisted=disk();assert.doesNotThrow(()=>go('externalData.planner(persisted)'));
      assert.deepEqual(disk().futures.positions,initial.futures.positions);
      assert.deepEqual(disk().futures.baselinePnlWindow.opening.lots['202706'],[3,0]);
    }
  }
});

test('최초 당월 귀속의 고정 기준일은 기기 순서가 바뀌거나 백업을 복원해도 금액과 함께 남는다',async()=>{
  const base=empty();
  base.futures={positions:[],levels:[],baselinePnl:1300,
    baselinePnlWindow:{start:'2026-06',asOf:'2027-05-03',amount:1200,carry:100,months:{'2026-05':100},averages:[],adjustment:300,
      beforeFirstSession:{through:'2027-05-03',first:'2027-05-05'}}};
  const edited=structuredClone(base),memo=structuredClone(base);
  edited.futures.baselinePnl=1400;
  Object.assign(edited.futures.baselinePnlWindow,{amount:1300,asOf:'2027-05-07'});
  edited.futures.baselinePnlWindow.beforeFirstSession.attributedThrough='2027-05-05';
  memo.futures.note='다른 기기의 가상 메모';
  for(const reverse of [false,true]){
    const [local,remote]=reverse?[memo,edited]:[edited,memo];
    const h=harness({local,remote,base:snap(base),stored:{'test-state':JSON.stringify(local)}});
    await h.restored();
    for(const doc of [h.remoteData(),JSON.parse(h.items.get('test-state'))]){
      assert.equal(doc.futures.baselinePnl,1400);
      assert.equal(doc.futures.note,'다른 기기의 가상 메모');
      assert.deepEqual(doc.futures.baselinePnlWindow,edited.futures.baselinePnlWindow);
    }
  }
  const backup=harness({local:base,connect:false,stored:{'test-state':JSON.stringify(base)}});
  backup.context.confirm=()=>true;backup.context.alert=msg=>assert.equal(msg,'백업을 복원했습니다.');
  await backup.elements.get('importInput').onchange({target:{files:[{text:async()=>JSON.stringify(edited)}],value:'backup.json'}});
  assert.deepEqual(JSON.parse(backup.items.get('test-state')).futures.baselinePnlWindow,edited.futures.baselinePnlWindow);
});

test('옛 기기가 달러선물 자동 시세를 올려도 현물 기기는 같은 기록을 재게시하지 않고 직접 수정은 게시한다',async()=>{
  const make=(n)=>{
    const day='2026-12-16',at=day+`T0${n}:00:00Z`,fut=1320+n,spot=1340+n;
    const doc={...empty(),futures:{positions:[{month:'202612',contracts:1,settlementPrice:1300}],
      auto:{at,'2일선':fut},levels:[{days:2,unit:'일선',price:fut,contracts:0,tranches:[]}]}};
    const prices={updatedAt:at,stocks:{},fx:{USDKRW:{kind:'현물환율',asOf:day,close:spot,ma:{},
      daily:[['2026-12-15',null,null,null,spot,null],[day,null,null,null,spot,null]]}},
      futures:{'202612':{kind:'달러선물',asOf:day,close:fut,ma:{'2일선':fut}}}};
    return {doc,prices,spot};
  };
  const first=make(1),h=harness({local:first.doc,remote:first.doc,base:snap(first.doc),prices:first.prices});
  await h.restored();
  const price=()=>vm.runInContext('state.futures.levels[0].price',h.context);
  for(let i=1;i<=3;i++){
    const next=make(i);
    if(i>1){
      h.server.file={sha:'sha-old-'+i,text:JSON.stringify(next.doc)};
      h.server.prices={etag:'"old-'+i+'"',text:JSON.stringify(next.prices)};
      await h.run();
    }
    assert.equal(price(),next.spot);
    assert.equal(h.server.writes,0,'시세 차이만으로 공유 기록에 선물↔현물 값을 반복 저장하지 않는다');
    assert.equal(h.remoteData().futures.levels[0].price,next.doc.futures.levels[0].price);
  }
  vm.runInContext('state.futures.levels[0].price=1390;save()',h.context);
  await h.run();
  assert.equal(h.server.writes,1);
  assert.equal(h.remoteData().futures.levels[0].price,1390);
  assert.equal(h.remoteData().futures.positions[0].settlementPrice,1300);
});

test('플래너 원본 시세를 받아 휴장 예약을 캐시하고 시세 시각·가격은 갱신하지 않는다',()=>{
  const updatedAt='2026-12-24T21:40:40+00:00',scheduledCollectionAt='2026-12-25T21:40:40+00:00';
  const at=Date.parse('2026-12-27T20:00:00+09:00');
  const h=harness({connect:false});
  h.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
  h.context.raw={updatedAt,stocks:{'360750':{kind:'국내',close:1},SPY:{kind:'해외',close:1}},futures:{}};
  vm.runInContext(`sync.repo='me/fake-data';sync.token='fake-token';acceptPlannerPrices({repo:sync.repo},raw,"old")`,h.context);
  const time=h.elements.get('priceRefreshTime').textContent,status=h.elements.get('priceRefreshStatus');
  assert.equal(status.className,'late','옛 원본에는 완료 확인이 없음');
  h.context.raw.scheduledCollectionAt=scheduledCollectionAt;
  vm.runInContext(`acceptPlannerPrices({repo:sync.repo},raw,"normal")`,h.context);
  assert.equal(status.className,'');
  assert.equal(h.elements.get('priceRefreshTime').textContent,time);
  assert.equal(vm.runInContext('JSON.parse(localStorage.getItem(PRICE_KEY)).scheduledCollectionAt',h.context),scheduledCollectionAt);
  delete h.context.raw.scheduledCollectionAt;
  vm.runInContext(`acceptPlannerPrices({repo:sync.repo},raw,"older-manual",plannerChartDisk,0,true)`,h.context);
  assert.equal(status.className,'','늦게 적용된 수동 응답은 동시간 시세의 정기 완료 근거를 지우지 않음');
  vm.runInContext(`priceData.scheduledCollectionAt='2027-01-01T00:00:00+00:00'`,h.context);
  h.context.raw.scheduledCollectionAt=scheduledCollectionAt;
  vm.runInContext(`acceptPlannerPrices({repo:sync.repo},raw,"future-cache-manual",plannerChartDisk,0,true)`,h.context);
  assert.equal(vm.runInContext('JSON.parse(localStorage.getItem(PRICE_KEY)).scheduledCollectionAt',h.context),scheduledCollectionAt,'수동 응답이 기기 캐시의 미래 완료 시각을 이어받지 않음');
  delete h.context.raw.scheduledCollectionAt;
  h.context.raw.stocks['BTC-USD']={error:true};
  vm.runInContext(`acceptPlannerPrices({repo:sync.repo},raw,"btc")`,h.context);
  assert.equal(status.className,'late');
  assert.match(h.elements.get('priceStatus').textContent,/주말 비트코인 수집 예약/);
});

test('플래너 원본 시세의 휴장 목록으로 NAS가 건너뛴 휴장 시간을 수집 지연에서 뺀다',()=>{
  // 2026-12-25(금) 국내·미국 모두 휴장: 목요일 미국 장(12-24)의 06:40 마감 후 예약 뒤 월요일 09:30까지 NAS 요청이 없다.
  const at=Date.parse('2026-12-26T12:00:00+09:00'),collectionSkips={KR:['2026-12-25','2026-12-31'],US:['2026-12-25','2027-01-01']};
  const h=harness({connect:false});
  h.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
  const stamp='2026-12-24T21:40:40Z';
  h.context.raw={updatedAt:stamp,scheduledCollectionAt:stamp,stocks:{'360750':{kind:'국내',close:1},SPY:{kind:'해외',close:1}},futures:{}};
  vm.runInContext(`sync.repo='me/fake-data';sync.token='fake-token';acceptPlannerPrices({repo:sync.repo},raw,"old")`,h.context);
  const status=h.elements.get('priceRefreshStatus'),stored=()=>vm.runInContext('JSON.parse(localStorage.getItem(PRICE_KEY)).collectionSkips',h.context);
  assert.equal(status.className,'late','휴장 목록이 없는 옛 원본은 금요일 낮부터 지연');
  assert.equal(stored(),null);
  h.context.raw.collectionSkips=collectionSkips;
  vm.runInContext(`acceptPlannerPrices({repo:sync.repo},raw,"holiday")`,h.context);
  assert.equal(status.className,'','휴장으로 비는 시간은 지연이 아님');
  assert.deepEqual(stored(),collectionSkips);
  for(const bad of [{KR:['2026-12-25']},{KR:['2026-02-30'],US:[]},{KR:'2026-12-25',US:[]},{KR:[],US:[],X:[]}]){
    h.context.raw.collectionSkips=bad;
    vm.runInContext(`acceptPlannerPrices({repo:sync.repo},raw,"bad")`,h.context);
    assert.equal(status.className,'late',JSON.stringify(bad));assert.equal(stored(),null);
  }
  h.context.raw.collectionSkips=collectionSkips;h.context.raw.stocks['BTC-USD']={kind:'코인',close:1};
  vm.runInContext(`acceptPlannerPrices({repo:sync.repo},raw,"btc")`,h.context);
  assert.equal(status.className,'late','비트코인을 받는 동안에는 휴장 시간을 빼지 않음');
});

test('플래너 수동 응답의 완료 시각이 기기 시계보다 미래면 기기 캐시의 지난 완료 시각을 쓴다',()=>{
  const at=Date.parse('2026-12-22T20:00:00+09:00'),past='2026-12-22T10:40:40+00:00',future='2026-12-22T11:10:40+00:00';
  const h=harness({connect:false});
  h.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
  h.context.raw={updatedAt:'2026-12-22T06:40:40+09:00',scheduledCollectionAt:past,stocks:{'360750':{kind:'국내',close:1},SPY:{kind:'해외',close:1}},futures:{}};
  vm.runInContext(`sync.repo='me/fake-data';sync.token='fake-token';acceptPlannerPrices({repo:sync.repo},raw,"normal")`,h.context);
  const stored=()=>vm.runInContext('JSON.parse(localStorage.getItem(PRICE_KEY)).scheduledCollectionAt',h.context);
  assert.equal(stored(),past);
  h.context.raw={...h.context.raw,scheduledCollectionAt:future};
  vm.runInContext(`acceptPlannerPrices({repo:sync.repo},raw,"manual",plannerChartDisk,0,true)`,h.context);
  assert.equal(stored(),past,'기기 시계보다 미래인 응답 완료 시각 대신 지난 정기 완료 시각');
  assert.equal(h.elements.get('priceRefreshStatus').className,'','지연 표시 없음');
});

test('같은 ETag에서도 정기 완료 필드가 없는 옛 기기 캐시는 원본을 한 번 다시 읽는다',async()=>{
  for(const [route,cache] of [['planner','planner'],['planner','assets'],['assets','assets']]){
    const {h,run,raw}=await sharedChartPrices();
    const stamp='2026-12-18T21:40:40Z';
    h.server.prices={etag:'"p1"',text:JSON.stringify({...raw,scheduledCollectionAt:stamp})};
    const code=route==='planner'?'readPrices()':'assetStore.sync()';
    const key=cache==='planner'?plannerPricesKey:sharedPricesKey;
    const previous=JSON.parse(h.items.get(key));delete previous.scheduledCollectionAt;
    h.items.set(key,JSON.stringify(previous));
    if(cache==='planner')run('delete priceData.scheduledCollectionAt');
    else h.fire('storage',{key:sharedPricesKey});
    await run(code);
    assert.equal(h.server.priceAsks.at(-1),null,route+' reads old '+cache);
    assert.equal(JSON.parse(h.items.get(key)).scheduledCollectionAt,stamp);
    await run(code);
    assert.equal(h.server.priceAsks.at(-1),'"p1"','다음 조회는 다시 조건부');
  }
});

test('같은 ETag에서도 휴장 목록·판단 시각 필드가 없는 옛 기기 캐시는 원본을 한 번 다시 읽는다',async()=>{
  for(const field of ['collectionSkips','collectionSkipsAt'])for(const [route,cache] of [['planner','planner'],['planner','assets'],['assets','assets']]){
    const {h,run,raw}=await sharedChartPrices();
    const collectionSkips={KR:['2026-12-25'],US:['2026-12-25']};
    h.server.prices={etag:'"p1"',text:JSON.stringify({...raw,collectionSkips})};
    const code=route==='planner'?'readPrices()':'assetStore.sync()';
    const key=cache==='planner'?plannerPricesKey:sharedPricesKey;
    const previous=JSON.parse(h.items.get(key));delete previous[field];
    h.items.set(key,JSON.stringify(previous));
    if(cache==='planner')run('delete priceData['+JSON.stringify(field)+']');
    else h.fire('storage',{key:sharedPricesKey});
    await run(code);
    assert.equal(h.server.priceAsks.at(-1),null,route+' reads old '+cache);
    assert.deepEqual(JSON.parse(h.items.get(key)).collectionSkips,collectionSkips);
    assert.equal(JSON.parse(h.items.get(key)).collectionSkipsAt,null);
    await run(code);
    assert.equal(h.server.priceAsks.at(-1),'"p1"','다음 조회는 다시 조건부');
  }
});

test('플래너 즉시 수집이 늦게 응답해도 다른 자산 탭이 먼저 확인한 정기 완료 시각을 유지한다',async()=>{
  const {h,run,raw}=await sharedChartPrices(),stamp='2026-12-25T21:40:40Z';
  const at=Date.parse('2026-12-27T20:00:00+09:00');
  h.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
  h.context.response={...raw,updatedAt:'2026-12-24T21:40:40Z'};
  h.context.assetLatest={...h.context.response,scheduledCollectionAt:stamp};
  run('assetStore.acceptPrices(assetStore.config(),assetLatest,"asset-latest")');
  assert.equal(run('priceData.scheduledCollectionAt'),null,'플래너 메모리에서는 아직 못 읽음');
  run('acceptPlannerPrices(assetStore.config(),response,"manual",plannerChartDisk,0,true)');
  assert.equal(run('priceData.scheduledCollectionAt'),stamp);
  assert.equal(h.elements.get('priceRefreshStatus').className,'');
});

test('플래너 원본 시세 → 지연 상세와 버튼 제목은 일부 실패·즉시수집·주말 BTC를 구분한다',()=>{
  const prior='2026-12-18T19:00:30+00:00',weekend='2026-12-20T20:00+09:00';
  const raw={updatedAt:'2026-12-19T06:40:40+09:00',scheduledCollectionAt:prior,stocks:{TEST:{kind:'해외',close:1}},futures:{}};
  for(const [label,doc,now,uncertain,weekendHint] of [
    ['정기 일부 조회 실패',{...raw,fx:{USDKRW:{close:1300,asOf:'2026-12-18',stale:true}}},weekend,true,false],
    ['즉시수집 성공',{...raw,collectionRequests:[{id:'synthetic-request',failed:false}]},weekend,true,false],
    ['같은 완료 시각은 NAS 지연',{...raw,updatedAt:prior},weekend,false,false],
    ['미래 시세 시각은 NAS 지연',{...raw,updatedAt:'2026-12-20T20:05:00+09:00'},weekend,false,false], // 파일 시각이 지금보다 뒤면 일부 실패·즉시수집 근거로 보지 않음
    ['지금과 같은 시세 시각은 일부 실패·즉시수집',{...raw,updatedAt:'2026-12-20T20:00:00+09:00'},weekend,true,false],
    ['주말 BTC',{...raw,stocks:{'BTC-USD':{error:true}}},weekend,false,true],
    ['평일 BTC',{updatedAt:'2026-12-22T06:40:40+09:00',stocks:{'BTC-USD':{kind:'코인',close:1}},futures:{}},'2026-12-22T12:00+09:00',false,false],
  ]){
    const h=harness({connect:false}),at=Date.parse(now);
    h.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
    h.context.fixture=doc;h.context.manual=label==='즉시수집 성공';
    vm.runInContext(`sync.repo='me/fake-data';sync.token='fake-token';acceptPlannerPrices({repo:sync.repo},fixture,"fixture",plannerChartDisk,0,manual)`,h.context);
    assert.equal(h.elements.get('priceRefreshStatus').className,'late',label);
    for(const text of [h.elements.get('priceStatus').textContent,h.elements.get('refreshPricesBtn').title]){
      assert.equal(text.includes('일부 시세 조회 실패 또는 즉시수집'),uncertain,label);
      assert.equal(text.includes('NAS 예약 요청 지연·누락'),!uncertain,label);
      assert.equal(text.includes('주말 비트코인 수집 예약'),weekendHint,label);
    }
  }
});

test('같은 updatedAt의 늦은 수동 응답은 플래너·자산의 휴장 판단을 되돌리지 않는다',async t=>{
  const positive={KR:['2026-12-25'],US:[]},empty={KR:[],US:[]},other={KR:[],US:['2026-12-25']};
  for(const route of ['manual','asset-manual'])for(const [prior,current] of [[positive,empty],[empty,positive],[positive,other]])
    for(const dates of [true,false,"old-client"])await t.test(route+' '+JSON.stringify(current)+' dated '+dates,async()=>{
      const f=await priceConfirmationTabs({tabCount:2});
      const earlierAt='2026-12-10T02:00:01.000Z',currentAt='2026-12-10T02:00:02.000+00:00';
      const set=(tag,close,days,stamp)=>f.h.server.prices={etag:'"'+tag+'"',text:JSON.stringify({...f.doc(close),collectionSkips:days,...(dates===true?{collectionSkipsAt:stamp}:{})})};
      set('manual-old',1360,prior,earlierAt);
      const waiting=f.issue(0,route,0,true);await f.started(0);
      set('auto-current',1420,current,currentAt);await f.issue(1,'planner',0);
      if(dates==='old-client')for(const key of [sharedPricesKey,plannerPricesKey]){
        const cache=JSON.parse(f.h.items.get(key));delete cache.collectionSkipsAt;f.h.items.set(key,JSON.stringify(cache));
      }
      await f.release(0);await waiting;
      const asset=f.cache(),planner=JSON.parse(f.h.items.get(plannerPricesKey));
      assert.equal(asset.futures[f.month].close,1360,'정상 영수증·시세 반영은 그대로');
      for(const saved of [asset,planner]){
        assert.deepEqual(saved.collectionSkips,current);
        assert.equal(saved.collectionSkipsAt,dates===true?currentAt:dates==='old-client'&&route==='asset-manual'&&saved===planner?undefined:null);
      }
    });
});

test('휴장 판단은 최신 확인 파일 한 개 대신 같은 저장소 후보 전체를 쓰고 정기 완료 순서를 따로 보존한다',async t=>{
  for(const route of ['manual','asset-manual'])await t.test(route,async()=>{
    const f=await priceConfirmationTabs({tabCount:1});
    const t1='2026-12-10T02:01:00.000Z',t2='2026-12-10T02:02:00.000Z',t3='2026-12-10T02:03:00.000Z';
    const positive={KR:['2026-12-25'],US:[]},none={KR:[],US:[]};
    const p=JSON.parse(f.h.items.get(plannerPricesKey)),a=f.cache();
    // 기기 다른 화면/버전이 시세를 먼저 확인하거나 나중에 복귀하면 마지막 조회와 휴장 판단은 다른 캐시에 있을 수 있다.
    const first=Math.max(p.futuresRead,p.futuresPoll,a.futuresRead,a.futuresPoll)+1;
    Object.assign(p,{futuresRead:first,futuresPoll:first,collectionSkipsAt:t3,collectionSkips:none,scheduledCollectionAt:t2});
    Object.assign(a,{futuresRead:first+1,futuresPoll:first+1,collectionSkipsAt:t2,collectionSkips:positive,scheduledCollectionAt:t1});
    f.h.items.set(plannerPricesKey,JSON.stringify(p));f.h.items.set(sharedPricesKey,JSON.stringify(a));
    const set=(tag,pnl)=>f.h.server.prices={etag:'"'+tag+'"',text:JSON.stringify({...f.doc(1360),...pnl})};
    set('manual-delayed',{collectionSkips:positive,collectionSkipsAt:t1,scheduledCollectionAt:t1});
    await f.issue(0,route,0);
    assert.deepEqual(f.cache().collectionSkips,none);
    assert.equal(f.cache().collectionSkipsAt,t3);
    assert.equal(f.cache().scheduledCollectionAt,t2);
    // 더 늦게 발행했어도 섞어서는 안 되는 시각. 이번 응답의 휴장 판단만 최신인 경우 정상 반영.
    const newest='2026-12-10T02:04:00.000Z';
    set('manual-new',{collectionSkips:positive,collectionSkipsAt:newest,scheduledCollectionAt:t1});
    await f.issue(0,route,0);
    assert.deepEqual(f.cache().collectionSkips,positive);
    assert.equal(f.cache().collectionSkipsAt,newest);
    assert.equal(f.cache().scheduledCollectionAt,t2);
    set('manual-corrupt-time',{collectionSkips:none,collectionSkipsAt:'2026-02-30T12:00:00.000Z',scheduledCollectionAt:t3});
    await f.issue(0,route,0);
    assert.deepEqual(f.cache().collectionSkips,positive);
    assert.equal(f.cache().collectionSkipsAt,newest);
    assert.equal(f.cache().scheduledCollectionAt,t3);
  });
});

test('휴장 판단 무효 교체 또는 삭제·재생성에 이전 긍정 목록을 계속 붙이지 않는다',async t=>{
  for(const route of ['planner','assets'])await t.test(route,async()=>{
    const f=await priceConfirmationTabs({tabCount:2});
    const stamp='2026-12-10T02:03:00.000Z',positive={KR:['2026-12-25'],US:[]};
    const set=(tag,extra)=>f.h.server.prices={etag:'"'+tag+'"',text:JSON.stringify({...f.doc(1350),...extra})};
    set('old-holiday',{collectionSkips:positive,collectionSkipsAt:stamp});await f.issue(0,'planner',0);
    assert.deepEqual(f.cache().collectionSkips,positive);
    set('latest-invalid',{collectionSkips:{KR:['2026-02-30'],US:[]},collectionSkipsAt:stamp});await f.issue(1,route,0);
    assert.equal(f.cache().collectionSkips,null);assert.equal(f.cache().collectionSkipsAt,null);
    set('manual-invalid',{collectionSkips:null});await f.issue(0,'manual',0);
    assert.equal(f.cache().collectionSkips,null,'다른 탭의 이전 메모리 판단을 되살리지 않음');
    set('restored-holiday',{collectionSkips:positive,collectionSkipsAt:stamp});await f.issue(0,'planner',0);
    await f.issue(1,route,404);
    assert.equal(f.cache().futuresFileMissing,true);
    set('recreated',{collectionSkips:{KR:[],US:[]},collectionSkipsAt:'2026-12-10T02:02:00.000Z'});
    await f.issue(0,'manual',0);
    assert.deepEqual(f.cache().collectionSkips,{KR:[],US:[]});
    assert.equal(f.cache().collectionSkipsAt,'2026-12-10T02:02:00.000Z');
  });
});

test('이미 확인한 구파일 교체를 같은 시세 시각의 늦은 신파일 수동 응답으로 되돌리지 않는다',async t=>{
  for(const route of ['manual','asset-manual'])await t.test(route,async()=>{
    const f=await priceConfirmationTabs({tabCount:2});
    const holiday={KR:['2026-12-25'],US:[]},withdrawal={KR:[],US:[]};
    f.h.server.prices={etag:'"manual-dated"',text:JSON.stringify({...f.doc(1360),collectionSkips:holiday,collectionSkipsAt:'2026-12-10T02:01:00.000Z'})};
    const waiting=f.issue(0,route,0,true);await f.started(0);
    f.h.server.prices={etag:'"new-legacy-file"',text:JSON.stringify({...f.doc(1420),collectionSkips:withdrawal})};
    await f.issue(1,'planner',0);
    await f.release(0);await waiting;
    assert.equal(f.cache().futures[f.month].close,1360,'휴장 교체는 영수증과 정상 시세 반영을 막지 않음');
    assert.deepEqual(f.cache().collectionSkips,withdrawal);
    assert.equal(f.cache().collectionSkipsAt,null);
  });
});

test('늦은 수동 응답의 시세 ETag와 판단 시각을 구분해 304 또는 구파일 재확인을 선택한다',async t=>{
  for(const [manual,automatic] of [['manual','planner'],['asset-manual','assets']])for(const dated of [true,false])
    await t.test(manual+' '+dated,async()=>{
      const f=await priceConfirmationTabs({tabCount:2});
      const holiday={KR:['2026-12-25'],US:[]},withdrawal={KR:[],US:[]};
      const t1='2026-12-10T02:01:00.000Z',t2='2026-12-10T02:02:00.000Z';
      const older=dated?holiday:withdrawal,newer=dated?withdrawal:holiday;
      const replaced={etag:'"file-a"',text:JSON.stringify({...f.doc(1360),collectionSkips:older,scheduledCollectionAt:t1,...(dated?{collectionSkipsAt:t1}:{})})};
      f.h.server.prices=replaced;
      const waiting=f.issue(0,manual,0,true);await f.started(0);
      f.h.server.prices={etag:'"file-b"',text:JSON.stringify({...f.doc(1420),collectionSkips:newer,collectionSkipsAt:t2,scheduledCollectionAt:t2})};
      await f.issue(1,'planner',0);
      await f.release(0);await waiting;
      assert.equal(f.cache().etag,replaced.etag,'차트·시세가 실제로 받은 수동 파일의 ETag는 그대로');
      assert.deepEqual(f.cache().collectionSkips,newer);
      assert.equal(f.cache().collectionSkipsUnconfirmed,true);
      f.h.server.prices=replaced;
      await f.issue(0,automatic,0);
      assert.deepEqual([f.requests[0].etag,f.requests[0].status],[undefined,200]);
      assert.deepEqual(f.cache().collectionSkips,dated?newer:older);
      assert.equal(f.cache().collectionSkipsAt,dated?t2:null);
      assert.equal(f.cache().collectionSkipsUnconfirmed,undefined);
      assert.equal(f.cache().scheduledCollectionAt,t2,'같은 ETag에서 304 대신 읽어도 정기 확인은 되돌리지 않음');
      await f.issue(0,automatic,0);
      assert.deepEqual([f.requests[0].etag,f.requests[0].status],[replaced.etag,304]);
    });
});

test('자산 단독 삭제와 재생성 뒤에도 플래너의 삭제 이전 휴장 판단은 되살리지 않는다',async()=>{
  const f=await priceConfirmationTabs({tabCount:2});
  const holiday={KR:['2026-12-25'],US:[]},withdrawal={KR:[],US:[]};
  const first='2026-12-10T02:01:00.000Z',second='2026-12-10T02:02:00.000Z';
  const set=(tag,days,stamp)=>f.h.server.prices={etag:'"'+tag+'"',text:JSON.stringify({...f.doc(1350),collectionSkips:days,collectionSkipsAt:stamp})};
  set('old-holiday',holiday,second);await f.issue(0,'planner',0);
  await f.issue(1,'assets',404);
  assert.equal(f.cache().futuresFileMissing,true);
  set('recreated-file',withdrawal,first);await f.issue(1,'assets',0);
  assert.deepEqual(f.cache().collectionSkips,withdrawal);
  assert.deepEqual(JSON.parse(f.h.items.get(plannerPricesKey)).collectionSkips,holiday,'다른 플래너 탭의 캐시는 아직 살아 있음');
  await f.issue(0,'planner',0);
  assert.deepEqual(f.cache().collectionSkips,withdrawal);
  assert.equal(f.cache().collectionSkipsAt,first);
});

test('먼저 시작한 날짜 있는 수동 응답에 나중에 확인한 옛 파일 판단을 보존하면 정상 조회로 철회를 다시 확인한다',async t=>{
  for(const [manual,automatic] of [['manual','assets'],['asset-manual','planner']])await t.test(manual,async()=>{
    const f=await priceConfirmationTabs({tabCount:2});
    const holiday={KR:['2026-12-25'],US:[]},withdrawal={KR:[],US:[]};
    const stamp='2026-12-10T02:02:00.000Z';
    const replaced={etag:'"dated-withdrawal"',text:JSON.stringify({...f.doc(1360),collectionSkips:withdrawal,collectionSkipsAt:stamp})};
    f.h.server.prices=replaced;
    const waiting=f.issue(0,manual,0,true);await f.started(0);
    f.h.server.prices={etag:'"legacy-holiday"',text:JSON.stringify({...f.doc(1420),collectionSkips:holiday})};
    await f.issue(1,'planner',0);
    await f.release(0);await waiting;
    assert.deepEqual(f.cache().collectionSkips,holiday);
    assert.equal(f.cache().collectionSkipsUnconfirmed,true);
    f.h.server.prices=replaced;
    await f.issue(0,automatic,0);
    assert.deepEqual([f.requests[0].etag,f.requests[0].status],[undefined,200]);
    assert.deepEqual(f.cache().collectionSkips,withdrawal);
    assert.equal(f.cache().collectionSkipsAt,stamp);
    assert.equal(f.cache().collectionSkipsUnconfirmed,undefined);
  });
});

test('판단 시각이 같아 조회 순서로 고른 휴장 목록은 같은 ETag의 새 정상 200으로 확인한다',async()=>{
  const f=await priceConfirmationTabs({tabCount:2});
  const a={KR:[],US:['2026-12-25']},b={KR:['2026-12-25'],US:[]},stamp='2026-12-10T02:02:00.000Z';
  const file=(id,days)=>({etag:'"'+id+'"',text:JSON.stringify({...f.doc(1360),collectionSkips:days,collectionSkipsAt:stamp})});
  f.h.server.prices=file('tie-a',a);
  const waiting=f.issue(0,'manual',0,true);await f.started(0);
  f.h.server.prices=file('tie-b',b);await f.issue(1,'assets',0);
  await f.release(0);await waiting;
  assert.deepEqual(f.cache().collectionSkips,b);
  assert.equal(f.cache().collectionSkipsUnconfirmed,true);
  f.h.server.prices=file('tie-a',a);await f.issue(0,'planner',0);
  assert.equal(f.requests[0].status,200);
  assert.deepEqual(f.cache().collectionSkips,a);
  assert.equal(f.cache().collectionSkipsUnconfirmed,undefined);
  await f.issue(0,'planner',0);
  assert.equal(f.requests[0].status,304);
});

test('삭제 전에 진행 중이던 수동 GET은 파일 재생성 뒤에도 적용하지 않고 새 요청은 허용한다',async t=>{
  for(const manual of ['manual','asset-manual'])await t.test(manual,async()=>{
    const f=await priceConfirmationTabs({tabCount:2});
    const holiday={KR:['2026-12-25'],US:[]},withdrawal={KR:[],US:[]};
    const stamp1='2026-12-10T02:01:00.000Z',stamp2='2026-12-10T02:02:00.000Z',stamp3='2026-12-10T02:03:00.000Z';
    const set=(id,close,collectionSkips,collectionSkipsAt)=>f.h.server.prices={etag:'"'+id+'"',text:JSON.stringify({...f.doc(close),collectionSkips,collectionSkipsAt})};
    set('old-request',1360,holiday,stamp2);
    const waiting=f.issue(0,manual,0,true);await f.started(0);
    await f.issue(1,'assets',404);
    set('after-delete',1420,withdrawal,stamp1);
    await f.issue(1,'assets',0);
    await f.release(0);await waiting;
    assert.deepEqual(f.cache().collectionSkips,withdrawal);
    assert.equal(f.cache().collectionSkipsAt,stamp1);
    assert.equal(f.cache().futures[f.month].close,1420,'404 전의 수동 응답은 시세·판단 모두 적용하지 않음');
    set('fresh-manual',1460,holiday,stamp3);
    await f.issue(0,manual,0);
    assert.deepEqual(f.cache().collectionSkips,holiday);
    assert.equal(f.cache().collectionSkipsAt,stamp3);
    assert.equal(f.cache().futures[f.month].close,1460);
  });
});

test('404가 늦게 반영돼도 그 조회보다 뒤에 발행한 새 수동 GET은 정상 적용한다',async t=>{
  for(const manual of ['manual','asset-manual'])await t.test(manual,async()=>{
    const f=await priceConfirmationTabs({tabCount:2});
    const deleting=f.issue(1,'assets',404,true);await f.started(1);
    const withdrawal={KR:[],US:[]},stamp='2026-12-10T02:02:00.000Z';
    f.h.server.prices={etag:'"recreated-after-404-issue"',text:JSON.stringify({...f.doc(1460),collectionSkips:withdrawal,collectionSkipsAt:stamp})};
    const work=f.issue(0,manual,0,true);await f.started(0);
    await f.release(1);await deleting;
    assert.equal(f.cache().futuresFileMissing,true);
    await f.release(0);await work;
    assert.deepEqual(f.cache().collectionSkips,withdrawal);
    assert.equal(f.cache().collectionSkipsAt,stamp);
    assert.equal(f.cache().futures[f.month].close,1460);
  });
});

test('휴장 2차: 반복 304에서 최신 다른 화면 철회만 두 캐시로 반영한다',async t=>{
  for(const screen of ['planner','assets'])await t.test(screen,async()=>{
  const f=await priceConfirmationTabs({tabCount:2}),a={KR:['2026-12-25'],US:[]},b={KR:[],US:[]};
  const file=(id,days,stamp)=>({etag:'"'+id+'"',text:JSON.stringify({...f.doc(1360),collectionSkips:days,collectionSkipsAt:stamp})});
  const old=file('old-positive',a,'2026-12-10T02:01:00.000Z');
  f.h.server.prices=old;await f.issue(0,'planner',0);
  f.h.server.prices=file('new-withdrawn',b,'2026-12-10T02:02:00.000Z');await f.issue(1,'assets',0);
  f.h.server.prices=old;await f.issue(1,'assets',0);
  const before=JSON.parse(f.h.items.get(plannerPricesKey));
  for(let i=0;i<2;i++){
    await f.issue(0,screen,0);
    assert.equal(f.requests[0].status,304);
    if(screen==='assets')f.tabs[0].fire('storage',{key:plannerPricesKey});
    assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(priceData.collectionSkips)',f.tabs[0].context)),b);
    const p=JSON.parse(f.h.items.get(plannerPricesKey));
    assert.deepEqual(p.collectionSkips,b);
    assert.deepEqual(f.cache().collectionSkips,b);
    for(const k of ['futuresRead','updatedAt','scheduledCollectionAt','etag','stocks','futures'])assert.deepEqual(p[k],before[k],k);
  }
});
});

test('휴장 2차: 원본만 휴장 시각이 명시적으로 무효이면 정상 목록도 받지 않는다',async()=>{
  const {h,run,raw}=await sharedChartPrices();
  const days={KR:['2026-12-25'],US:[]};
  for(const [field,expected] of [[{},days],[{collectionSkipsAt:null},null],[{collectionSkipsAt:'2026-12-01T09:00:00Z'},null],
    [{collectionSkipsAt:'9999-01-01T00:00:00.000Z'},null],[{collectionSkipsAt:'2026-12-01T09:00:00.001+09:00'},null],
    [{collectionSkipsAt:'2026-12-01T09:00:00.001Z'},days]]){
    h.context.raw2={...raw,collectionSkips:days,...field};
    run('acceptPlannerPrices(assetStore.config(),raw2,"test")');
    for(const key of [plannerPricesKey,sharedPricesKey])assert.deepEqual(JSON.parse(h.items.get(key)).collectionSkips,expected);
  }
});

test('휴장 2차: 차트 ETag만 달라진 새 본문은 디스크에 적용하지만 전체 시세 변경 신호는 없다',async()=>{
  const {h,run,raw}=await sharedChartPrices();
  h.server.prices={etag:'"holiday-only"',text:JSON.stringify({...raw,collectionSkips:{KR:[],US:[]},collectionSkipsAt:'2026-12-01T09:00:00.001Z'})};
  assert.equal(await run('readPrices()'),false);
  assert.equal(JSON.parse(h.items.get(CHART_KEY)).etag,'"holiday-only"');
});

test('휴장 2차: 원본 UTC 밀리초 경계와 명시 무효를 자산 200 경로에서도 검사한다',async()=>{
  const f=await priceConfirmationTabs({tabCount:1}),days={KR:['2026-12-25'],US:[]};
  const now=Date.parse('2026-12-25T12:00:00.000Z'),tab=f.tabs[0];
  tab.context.Date=class extends Date{static now(){return now;}};
  for(const [i,field,expected] of [
    [0,{},days],[1,{collectionSkipsAt:'2026-12-25T12:00:00.000+00:00'},days],
    [2,{collectionSkipsAt:'2026-12-25T12:00:00.001Z'},null],[3,{collectionSkipsAt:null},null],
    [4,{collectionSkipsAt:'2026-12-25T12:00:00.00Z'},null]]){
    f.h.server.prices={etag:'"bounds-'+i+'"',text:JSON.stringify({...f.doc(1360),collectionSkips:days,...field})};
    await f.issue(0,'assets',0);
    assert.deepEqual(f.cache().collectionSkips,expected);
  }
});

test('휴장 2차: 304 쓰기 실패에도 이 탭의 최신 철회·확인 순서를 유지하고 다음 읽기에서 수렴한다',async t=>{
  for(const failKey of [plannerPricesKey,sharedPricesKey])await t.test(failKey,async()=>{
    const f=await priceConfirmationTabs({tabCount:2}),a={KR:['2026-12-25'],US:[]},b={KR:[],US:[]};
    const file=(id,days,stamp)=>({etag:'"'+id+'"',text:JSON.stringify({...f.doc(1360),collectionSkips:days,collectionSkipsAt:stamp})});
    const old=file('old-positive',a,'2026-12-10T02:01:00.000Z');
    f.h.server.prices=old;await f.issue(0,'planner',0);
    f.h.server.prices=file('new-withdrawn',b,'2026-12-10T02:02:00.000Z');await f.issue(1,'assets',0);
    f.h.server.prices=old;await f.issue(1,'assets',0);
    const prior=f.cache(),tab=f.tabs[0],restore=failStorageWrites(tab,[failKey],(_,value)=>failKey===plannerPricesKey||JSON.parse(value).futuresPoll>prior.futuresPoll);
    try{await f.issue(0,'planner',0);}finally{restore();}
    assert.equal(f.requests[0].status,304);
    assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(priceData.collectionSkips)',tab.context)),b);
    assert.ok(vm.runInContext('assetStore.prices.futuresPoll',tab.context)>prior.futuresPoll);
    await f.issue(0,'planner',0);
    assert.deepEqual(JSON.parse(f.h.items.get(plannerPricesKey)).collectionSkips,b);
    assert.deepEqual(f.cache().collectionSkips,b);
  });
});

test('휴장 2차: 다른 탭 차트 ETag만 바뀌면 화면을 다시 그리지 않는다',async()=>{
  const {h,run}=await sharedChartPrices();
  let renders=0;h.context.render=()=>{renders++;};
  run('state.tab="buys"');
  const original=JSON.parse(h.items.get(CHART_KEY)),changed={...original,etag:'"new-only-tag"'};
  h.items.set(CHART_KEY,JSON.stringify(changed));
  h.fire('storage',{key:CHART_KEY});
  assert.equal(run('plannerCharts.etag'),changed.etag);
  assert.equal(renders,0);
  changed.entries.FAKEA.daily[1][4]=103;
  h.items.set(CHART_KEY,JSON.stringify(changed));h.fire('storage',{key:CHART_KEY});
  assert.equal(run('plannerPurchaseHistory("FAKEA").daily.at(-1)[4]'),103);
  assert.equal(renders,1,'실제 봉 갱신은 그대로 그린다');
  h.items.delete(CHART_KEY);h.fire('storage',{key:CHART_KEY});
  assert.equal(renders,2,'실제 차트 제거는 그대로 그린다');
  h.items.set(CHART_KEY,JSON.stringify(original));h.fire('pageshow',{persisted:true});
  assert.equal(run('plannerCharts.etag'),original.etag,'복귀 때 놓친 캐시는 다시 읽는다');
});
