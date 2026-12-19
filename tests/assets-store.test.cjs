const {test}=require('node:test');
const assert=require('node:assert/strict');
// 조회 발행 예약은 파일 내용과 마지막 성공 확인을 바꾸지 않는다.
const priceFileCache=raw=>{
  const parsed=JSON.parse(raw??'null');
  if(!parsed)return parsed;
  const {futuresIssued,...file}=parsed;
  return file;
};
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'..'),KEY='etf-planner-assets-v1',BASE='etf-planner-assets-sync-base:example/private-data';
const fake=()=>({version:1,allocation:{savedAt:'2026-01-01',classes:[],cash:[],groups:[{id:'g',items:[{id:'a',amount:100,target:10,buyPlan:{stages:[{id:'s',amount:30}]}}]}]},ledger:{savedAt:'2026-01-01',years:[]}});
function setup(initial,fetcher,shared){
  const storage=shared||new Map(initial?[[KEY,JSON.stringify(initial)]]:[]),listeners=new Map();
  const collection={id:'',dispatches:[]},leave=[];
  storage.set('etf-planner-collection-request-token','fake-issues-token');
  storage.set('etf-planner-collection-data-repo','example/private-data');
  const pendingKey=(type,repo)=>'test-pending:'+type+':'+repo;
  const context={pageLeave:{register:handler=>leave.push(handler),
    markPending:(type,repo)=>storage.set(pendingKey(type,repo),'1'),
    clearPending:(type,repo)=>storage.delete(pendingKey(type,repo)),
    hasPending:(type,repo)=>storage.has(pendingKey(type,repo)),
  },localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
    TextEncoder,TextDecoder,btoa:s=>Buffer.from(s,'binary').toString('base64'),atob:s=>Buffer.from(s,'base64').toString('binary'),
    AbortController,AbortSignal,crypto:require('node:crypto').webcrypto,setTimeout:(fn,ms)=>{if(ms===5000)queueMicrotask(fn);return 1;},clearTimeout(){},setInterval(){},navigator:{onLine:true},document:{hidden:false,addEventListener:(type,fn)=>listeners.set(type,fn)},addEventListener:(type,fn)=>listeners.set(type,fn),
    async fetch(url,options){
      if(url.endsWith('/issues/123'))return new Response(JSON.stringify({state:'open'}));
      if(url.endsWith('/issues')){const body=JSON.parse(options.body);collection.id=JSON.parse(body.body).request_id;collection.dispatches.push(body);return new Response(JSON.stringify({number:123}),{status:201});}
      const r=await (fetcher||(()=>{throw Error('unexpected network call');}))(url,options);
      if(url.endsWith('/contents/etf-planner-prices.json')&&r.ok&&collection.id){
        try{const d=await r.clone().json();return new Response(JSON.stringify({...d,collectionRequests:[{id:collection.id,failed:false}]}),{status:r.status,headers:r.headers});}catch{}
      }
      return r;
    }};
  const code=['js/repo-security.js','js/gold-estimate.js','js/ma-ladder.js','js/prices.js','js/futures-holdings.js','js/split-auto.js','js/data-validation.js','js/assets-calc.js','js/price-collection.js','js/split-adjust.js','js/purchase-history.js','js/assets-store.js'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
  const store=vm.runInNewContext(`${code}\nassetStore`,context);
  return {store,storage,context,collection,leave,event:(key=KEY)=>listeners.get('storage')?.({key}),lifecycle:(type,event)=>listeners.get(type)?.(event),pageshow:persisted=>listeners.get('pageshow')?.({persisted})};
}
const clone=v=>JSON.parse(JSON.stringify(v));

test('자산 화면도 연결 왕복 뒤 늦은 404로 마지막 시세를 지우지 않는다',async()=>{
  const original=fake(),repoKey='etf-planner-data-repo';
  let started,release;
  const ready=new Promise(resolve=>{started=resolve;});
  const h=setup(original,async url=>{
    if(url.endsWith('/contents/etf-planner-prices.json'))return new Promise(resolve=>{release=()=>resolve(new Response(null,{status:404}));started();});
    if(url.endsWith('/contents/etf-planner-assets.json'))return contents(original);
    return json({private:true});
  });
  h.store.start();connect(h.storage);h.storage.set(BASE,JSON.stringify(original));
  h.store.acceptPrices(h.store.config(),{stocks:{FAKEA:{close:104}}},'"p1"');
  const pending=h.store.sync();
  await ready;
  h.storage.set(repoKey,'example/other-data');h.event(repoKey);
  h.storage.set(repoKey,'example/private-data');h.event(repoKey);
  release();await pending;
  assert.equal(h.store.prices?.stocks.FAKEA.close,104);
  assert.equal(JSON.parse(h.storage.get('etf-planner-assets-prices')??'null')?.stocks.FAKEA.close,104);
});

test('자산 시세 acceptPrices는 오류만 남은 비트코인 항목의 키를 남겨 주말 수집 지연 판정이 비트코인 수집 중으로 본다',()=>{
  const h=setup(),cfg={repo:'example/private-data',token:'fake-token'},sunday=new Date('2026-10-25T20:00:00+09:00');
  h.storage.set('etf-planner-data-repo',cfg.repo);h.storage.set('etf-planner-github-token',cfg.token);
  for(const [stocks,late] of [[{'360750':{kind:'국내',close:1,asOf:'2026-10-23'},'BTC-USD':{error:'조회 실패'}},true],[{'360750':{kind:'국내',close:1,asOf:'2026-10-23'}},false]]){
    h.store.acceptPrices(cfg,{updatedAt:'2026-10-24T06:41:00+09:00',stocks});
    assert.equal(Object.hasOwn(h.store.prices.stocks,'BTC-USD'),late);
    assert.equal(h.context.priceCollectionLate(h.store.prices.updatedAt,sunday,h.store.prices),late,JSON.stringify(stocks));
  }
});

test('자산 시세 acceptPrices와 초기 캐시는 검증된 goldEstimateStatus만 보존한다',()=>{
  const at='2026-11-06T10:12:00+09:00',status={at,ran:true,computed:0,holds:{base:1},streak:1,since:at,last:{code:'base',at}};
  const h=setup(),raw={updatedAt:at,stocks:{GLDM:{kind:'해외',close:80,asOf:'2026-11-05'}},goldEstimateStatus:status};
  h.storage.set('etf-planner-data-repo','example/private-data');h.storage.set('etf-planner-github-token','fake-token');
  assert.equal(h.store.acceptPrices({repo:'example/private-data',token:'fake-token'},raw),true);
  assert.deepEqual(clone(h.store.prices.goldEstimateStatus),status);assert.equal(h.store.prices.stocks.GLDM.close,80);
  const cached=setup(null,null,h.storage);assert.deepEqual(clone(cached.store.prices.goldEstimateStatus),status);
  raw.goldEstimateStatus={...status,holds:{attacker:1}};h.store.acceptPrices({repo:'example/private-data',token:'fake-token'},raw);
  assert.equal(h.store.prices.goldEstimateStatus,undefined);
  const invalidCache=JSON.parse(h.storage.get('etf-planner-assets-prices'));invalidCache.goldEstimateStatus={...status,at:'bad'};
  h.storage.set('etf-planner-assets-prices',JSON.stringify(invalidCache));assert.equal(setup(null,null,h.storage).store.prices.goldEstimateStatus,undefined);
});

test('기록 보정의 구역 교체는 저장에 성공해야 doc을 바꾸며 입력한 매수 금액을 다시 계산하지 않는다',()=>{
  const original=fake(),h=setup(original),replacement=clone(original.allocation);
  replacement.groups[0].items[0].shares=9;replacement.groups[0].items[0].buyPlan.stages[0].amount=17;
  const before=JSON.stringify(replacement);
  assert.equal(h.store.saveSection('allocation',replacement),true);
  assert.equal(h.store.doc.allocation.groups[0].items[0].shares,9);
  assert.equal(h.store.doc.allocation.groups[0].items[0].buyPlan.stages[0].amount,17);
  assert.equal(JSON.stringify(replacement),before,'호출부가 넘긴 사본도 바꾸지 않는다');
  assert.deepEqual(clone(h.store.doc.ledger),original.ledger);
  assert.equal(JSON.parse(h.storage.get(KEY)).allocation.groups[0].items[0].shares,9);
});

test('구역 교체 저장 실패는 메모리·브라우저 기록과 마지막 성공 기준을 보존한다',()=>{
  const original=fake(),h=setup(original),replacement=clone(original.allocation),write=h.context.localStorage.setItem;
  replacement.groups[0].items[0].shares=9;
  h.context.localStorage.setItem=(key,value)=>{if(key===KEY)throw Error('synthetic quota');write(key,value);};
  assert.equal(h.store.saveSection('allocation',replacement),false);
  assert.deepEqual(clone(h.store.doc),original);assert.deepEqual(JSON.parse(h.storage.get(KEY)),original);
  h.event();h.pageshow(true);assert.deepEqual(clone(h.store.doc),original);
  assert.equal(h.store.localSaveFailed,true);
  h.context.localStorage.setItem=write;
  assert.equal(h.store.saveSection('allocation',replacement),true);assert.equal(h.store.doc.allocation.groups[0].items[0].shares,9);
});
const milestoneDoc=()=>({...fake(),savings:{savedAt:'2026-01-01',startYear:2025,startAge:31,actual:[{ym:'2025-12',total:1000}],scenarios:[{id:'base',name:'가상 계획',salary:100}],milestoneRecord:{ym:'2031-01',age:37}}});
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const contents=doc=>json({sha:'remote-sha',encoding:'base64',content:Buffer.from(JSON.stringify(doc)).toString('base64')});
function connect(storage){storage.set('etf-planner-data-repo','example/private-data');storage.set('etf-planner-github-token','fake-test-token');}
const timeoutMessage='GitHub 응답이 늦어 동기화를 멈췄습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.';
const stalled=signal=>new Promise((resolve,reject)=>{if(signal.aborted)reject(signal.reason);else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
function fakeDeadline(context){
  const requests=[];
  context.AbortSignal={timeout(ms){assert.equal(ms,30000);const controller=new AbortController();requests.push(controller);return controller.signal;}};
  return {requests,expire:(name='TimeoutError')=>requests.at(-1).abort(new DOMException('synthetic request detail',name))};
}
async function waitFor(check){for(let i=0;i<100&&!check();i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(check(),'대기 중인 요청에 도달해야 한다');}

test('자산 저장 실패는 마지막 성공 기록을 유지해 storage·복귀 알림이 메모리 수정을 되돌리지 않는다',()=>{
  const original=fake(),h=setup(original),events=[];h.store.start();h.store.subscribe(type=>events.push(type));
  const setItem=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(key,value)=>{if(key===KEY)throw new DOMException('synthetic quota','QuotaExceededError');setItem(key,value);};
  assert.equal(h.store.localSaveFailed,false);
  assert.equal(Object.getOwnPropertyDescriptor(h.store,'localSaveFailed').set,undefined,'실패 상태는 읽기 전용이다');
  h.store.doc.allocation.groups[0].items[0].target=20;h.store.saveSection('allocation');
  assert.equal(h.store.localSaveFailed,true);assert.deepEqual(JSON.parse(h.storage.get(KEY)),original);
  h.event();h.pageshow(true);
  assert.equal(h.store.doc.allocation.groups[0].items[0].target,20);
  h.store.doc.allocation.groups[0].items[0].target=30;h.store.saveSection('allocation');h.event();
  assert.equal(h.store.doc.allocation.groups[0].items[0].target,30);
  assert.equal(h.store.recovery().length,0);assert.equal(h.store.notice,null);
  assert.equal(events.filter(type=>type==='local-save').length,1,'실패 상태가 바뀔 때만 알린다');
  h.context.localStorage.setItem=setItem;h.store.saveSection('allocation');
  assert.equal(h.store.localSaveFailed,false);assert.equal(JSON.parse(h.storage.get(KEY)).allocation.groups[0].items[0].target,30);
  assert.equal(events.filter(type=>type==='local-save').length,2);
});

test('자산 저장 실패 중 두 번 수정·동기화해도 옛 기기 기준을 유지하고 회복 시 메모리 기준을 저장한다',async()=>{
  const original=fake(),uploads=[],events=[];let remote=clone(original);
  const h=setup(original,async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json'))return new Response(null,{status:304});
    if(options.method==='PUT'){
      remote=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString());uploads.push(clone(remote));
      return json({content:{sha:`saved-${uploads.length}`}});
    }
    return contents(remote);
  });
  const recovery=JSON.stringify([{section:'ledger',data:{years:[]},keptAt:'2026-01-01'}]),cache=JSON.stringify({format:2,stocks:{}});
  h.storage.set(BASE,JSON.stringify(original));h.storage.set('etf-planner-assets-recovery',recovery);h.storage.set('etf-planner-assets-prices',cache);
  connect(h.storage);h.store.subscribe(type=>events.push(type));const setItem=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(key,value)=>{if(key===KEY)throw new DOMException('synthetic quota','QuotaExceededError');setItem(key,value);};
  for(const target of [20,30]){
    h.store.doc.allocation.groups[0].items[0].target=target;h.store.saveSection('allocation');await h.store.sync();
    assert.equal(h.store.status.state,'done');assert.equal(h.store.localSaveFailed,true,'업로드 성공으로 기기 저장 경고를 지우지 않는다');
    assert.equal(uploads.at(-1).allocation.groups[0].items[0].target,target);
    assert.deepEqual(JSON.parse(h.storage.get(KEY)),original);assert.deepEqual(JSON.parse(h.storage.get(BASE)),original);
    assert.equal(h.store.notice,null);assert.equal(h.storage.get('etf-planner-assets-recovery'),recovery);
  }
  assert.equal(uploads.length,2);assert.equal(events.filter(type=>type==='local-save').length,1);
  h.context.localStorage.setItem=setItem;h.store.saveSection('allocation');
  assert.equal(h.store.localSaveFailed,false);assert.deepEqual(JSON.parse(h.storage.get(BASE)),remote);
  assert.equal(events.filter(type=>type==='local-save').length,2);
  assert.equal(h.storage.get('etf-planner-assets-recovery'),recovery);assert.deepEqual(priceFileCache(h.storage.get('etf-planner-assets-prices')),priceFileCache(cache));
});

test('자산 기준 저장만 실패해도 업로드는 성공하고 다음 기기 저장에서 기준·경고를 회복한다',async()=>{
  const original=fake();let remote=clone(original),writes=0;
  const h=setup(original,async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json'))return new Response(null,{status:304});
    if(options.method==='PUT'){writes++;remote=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString());return json({content:{sha:'saved'}});}
    return contents(remote);
  });
  connect(h.storage);h.storage.set(BASE,JSON.stringify(original));const setItem=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(key,value)=>{if(key===BASE)throw new DOMException('synthetic quota','QuotaExceededError');setItem(key,value);};
  h.store.doc.allocation.groups[0].items[0].target=20;h.store.saveSection('allocation');await h.store.sync();
  assert.equal(writes,1);assert.equal(h.store.status.state,'done');assert.equal(h.store.localSaveFailed,true);
  assert.deepEqual(JSON.parse(h.storage.get(BASE)),original);
  h.store.saveSection('allocation');assert.equal(h.store.localSaveFailed,true,'기록만 쓰고 기준을 못 맞추면 경고를 유지한다');
  h.context.localStorage.setItem=setItem;h.store.saveSection('allocation');
  assert.equal(h.store.localSaveFailed,false);assert.deepEqual(JSON.parse(h.storage.get(BASE)),remote);
});

test('저장 실패 중 저장소를 바꿔도 각 메모리 기준을 따로 비교하고 회복 때 각 키에 저장한다',async()=>{
  const original=fake(),secondBase='etf-planner-assets-sync-base:example/other-data',remotes=new Map(['example/private-data','example/other-data'].map(repo=>[repo,clone(original)]));
  const h=setup(original,async(url,options)=>{
    const repo=new URL(url).pathname.split('/').slice(2,4).join('/');
    if(url.endsWith(`/repos/${repo}`))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json'))return new Response(null,{status:304});
    if(options.method==='PUT'){remotes.set(repo,JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString()));return json({content:{sha:'saved'}});}
    return contents(remotes.get(repo));
  });
  h.storage.set(BASE,JSON.stringify(original));h.storage.set(secondBase,JSON.stringify(original));connect(h.storage);
  const setItem=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(key,value)=>{if(key===KEY)throw new DOMException('synthetic quota','QuotaExceededError');setItem(key,value);};
  h.store.doc.allocation.groups[0].items[0].target=20;h.store.saveSection('allocation');await h.store.sync();
  h.storage.set('etf-planner-data-repo','example/other-data');
  h.store.doc.allocation.groups[0].items[0].target=30;h.store.saveSection('allocation');await h.store.sync();
  assert.equal(h.store.status.state,'done');assert.equal(h.store.notice,null);
  assert.deepEqual(JSON.parse(h.storage.get(BASE)),original);assert.deepEqual(JSON.parse(h.storage.get(secondBase)),original);
  h.context.localStorage.setItem=setItem;h.store.saveSection('allocation');
  assert.equal(h.store.localSaveFailed,false);
  assert.deepEqual(JSON.parse(h.storage.get(BASE)),remotes.get('example/private-data'));
  assert.deepEqual(JSON.parse(h.storage.get(secondBase)),remotes.get('example/other-data'));
});

test('자산 복원 중 기기 저장 실패는 원래 doc을 보존하고 지정한 오류를 던진다',()=>{
  const original=fake(),incoming=fake(),h=setup(original),events=[],observed=[];incoming.allocation.groups[0].items[0].target=20;
  h.store.subscribe(type=>{events.push(type);if(type==='local-save')observed.push(h.store.doc);});const before=h.store.doc,setItem=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(key,value)=>{if(key===KEY)throw new DOMException('synthetic quota','QuotaExceededError');setItem(key,value);};
  assert.throws(()=>h.store.restore(incoming),{message:'이 기기에 저장하지 못해 복원하지 않았습니다. 브라우저 저장 공간을 확인해 주세요.'});
  assert.equal(h.store.doc,before);assert.deepEqual(clone(h.store.doc),original);assert.deepEqual(JSON.parse(h.storage.get(KEY)),original);
  assert.equal(h.store.localSaveFailed,true);assert.equal(events.includes('change'),false);
  assert.equal(observed[0],before,'실패 이벤트에서 화면 구독자가 캐시한 doc도 복원 전 기록이다');
  assert.deepEqual(clone(observed[0]),original);
  h.context.localStorage.setItem=setItem;assert.equal(h.store.restore(incoming),true);
  assert.equal(h.store.localSaveFailed,false);assert.equal(observed[1],h.store.doc,'성공 이벤트에서는 저장한 새 기록을 받는다');
  assert.equal(observed[1].allocation.groups[0].items[0].target,20);
});

test('자산 동기화 fetch가 끝나지 않으면 30초 제한으로 busy를 풀고 다음 동기화를 시작한다',async()=>{
  for(const name of ['TimeoutError','AbortError']){
    let blocked=true,requests=0,writes=0;
    const original=fake(),h=setup(original,async(url,options)=>{
      requests++;
      if(blocked)return stalled(options.signal);
      if(url.endsWith('/repos/example/private-data'))return json({private:true});
      if(options.method==='PUT'){writes++;return json({content:{sha:'saved-sha'}});}
      return new Response(null,{status:404});
    });
    const deadline=fakeDeadline(h.context);connect(h.storage);
    const pending=h.store.sync();assert.equal(h.store.status.busy,true);assert.equal(requests,1);
    deadline.expire(name);await pending;
    assert.equal(h.store.status.busy,false);assert.equal(h.store.status.state,'error');assert.equal(h.store.status.message,timeoutMessage);
    assert.deepEqual(clone(h.store.doc),original);assert.deepEqual(JSON.parse(h.storage.get(KEY)),original);
    blocked=false;await h.store.sync();
    assert.equal(h.store.status.busy,false);assert.equal(h.store.status.state,'done');assert.equal(writes,1);assert.ok(requests>1);
  }
});

test('자산 동기화는 응답 헤더 뒤 json·text 본문이 멈춰도 같은 제한과 안내를 유지한다',async()=>{
  for(const method of ['json','text']){
    let reading=false;
    const h=setup(fake(),async(url,options)=>{
      if(url.endsWith('/repos/example/private-data')){
        const response=json({private:true});
        if(method==='json')response.json=()=>{reading=true;return stalled(options.signal);};
        return response;
      }
      if(url.endsWith('/etf-planner-prices.json'))return new Response(null,{status:404});
      if(options.headers.Accept==='application/vnd.github.raw+json'){
        const response=new Response('');response.text=()=>{reading=true;return stalled(options.signal);};return response;
      }
      return json({sha:'remote-sha'});
    });
    const deadline=fakeDeadline(h.context);connect(h.storage);const pending=h.store.sync();
    await waitFor(()=>reading);assert.equal(h.store.status.busy,true);assert.equal(deadline.requests.at(-1).signal.aborted,false);
    deadline.expire();await pending;
    assert.equal(h.store.status.busy,false);assert.equal(h.store.status.state,'error');assert.equal(h.store.status.message,timeoutMessage);
  }
});

test('자산 동기화의 fetch·본문 TypeError는 원문 대신 네트워크 연결 안내만 표시한다',async()=>{
  for(const method of ['fetch','json','text']){
    const fail=()=>{throw new TypeError('fake-test-token example/private-data');};
    const h=setup(fake(),async(url,options)=>{
      if(method==='fetch')fail();
      if(url.endsWith('/repos/example/private-data')){
        const response=json({private:true});if(method==='json')response.json=fail;return response;
      }
      if(url.endsWith('/etf-planner-prices.json'))return new Response(null,{status:404});
      if(options.headers.Accept==='application/vnd.github.raw+json'){const response=new Response('');response.text=fail;return response;}
      return json({sha:'remote-sha'});
    });
    fakeDeadline(h.context);connect(h.storage);await h.store.sync();
    assert.equal(h.store.status.busy,false);assert.equal(h.store.status.state,'error');assert.equal(h.store.status.message,'네트워크 연결을 확인해 주세요.');
  }
});

test('잘못된 자산 백업은 현재 종목·체결·복구본을 바꾸기 전에 거부한다',()=>{
  const original=fake(),h=setup(original),before=[...h.storage];
  const incoming=fake();incoming.allocation.groups[0].items[0].target='"><img src=x onerror="synthetic()">';
  assert.throws(()=>h.store.restore(incoming),/기록 형식/);assert.deepEqual(clone(h.store.doc),original);assert.deepEqual([...h.storage],before);
});

test('악성 자산 동기화 JSON은 기존 구역과 원격 데이터를 덮어쓰지 않는다',async()=>{
  const original=fake(),incoming=fake();incoming.allocation.groups[0].items='not-a-list';let writes=0;
  const h=setup(original,(url,options)=>{if(options?.method==='PUT')writes++;return url.endsWith('/repos/example/private-data')?json({private:true}):contents(incoming);});
  connect(h.storage);await h.store.sync();assert.equal(writes,0);assert.equal(h.store.status.state,'error');
  assert.deepEqual(clone(h.store.doc),original);assert.deepEqual(JSON.parse(h.storage.get(KEY)),original);
});

test('공유 자산 기록: 입력 없이 열면 기존 분할매수·목표·동기화 스냅샷을 바꾸지 않는다',()=>{
  const original=fake(),{store,storage}=setup(original);store.start();
  assert.deepEqual(JSON.parse(storage.get(KEY)),original);
  assert.equal(store.status.state,'off');
  assert.equal(storage.has(BASE),false);
});

test('종목별 시작 이동평균선은 기존 저장 키로 새로고침·백업·복원·동기화 후 유지하고 옛 체결과 다른 종목을 보존한다',async()=>{
  const original=fake(),item=original.allocation.groups[0].items[0];
  item.buyPlan={lines:{names:['25선','32선'],end:13000,budget:50},buys:{'25선:0':{shares:7,plannedShares:10,plannedActual:10,actual:7,price:10000}}};
  original.allocation.trades={'buy:a:25선:0':{qty:7,price:10000,value:7,items:[{id:'a',shares:7}]}};
  original.allocation.groups[0].items.push({id:'b',buyPlan:{lines:{names:['25주선'],budget:20}}});
  const first=setup(original);first.store.doc.allocation.groups[0].items[0].buyPlan.lines={names:['150선','20일선'],startLine:'150선',budget:50};first.store.saveSection('allocation');
  const saved=JSON.parse(first.storage.get(KEY)),second=setup(null,null,first.storage);second.store.start();
  assert.deepEqual(clone(second.store.doc),saved,'새로고침 후 전체 기록 유지');
  const plan=second.store.doc.allocation.groups[0].items[0].buyPlan;
  assert.equal(plan.lines.startLine,'150선');assert.deepEqual(clone(plan.buys),original.allocation.groups[0].items[0].buyPlan.buys);
  assert.equal(plan.lines.names.at(-1),'20일선','직접 입력한 종료선은 기존 names에 저장·복원');
  assert.deepEqual(clone(second.store.doc.allocation.trades),original.allocation.trades);
  assert.deepEqual(clone(second.store.doc.allocation.groups[0].items[1]),original.allocation.groups[0].items[1]);
  const restore=setup(fake());restore.store.restore(saved);assert.deepEqual(clone(restore.store.doc.allocation.groups),saved.allocation.groups);
  const remote=setup(null,url=>url.endsWith('/repos/example/private-data')?json({private:true}):contents(saved));connect(remote.storage);await remote.store.sync();
  assert.equal(remote.store.status.state,'done');
  assert.deepEqual(clone(remote.store.doc.allocation),saved.allocation);
});

test('저축 최단 기록: 조회는 생성·초기화하지 않고 더 빠른 기록의 명시적 저장만 허용한다',()=>{
  const original=milestoneDoc(),first=setup(original);first.store.start();
  assert.deepEqual(JSON.parse(first.storage.get(KEY)),original);
  for(const record of [{ym:'2032-01',age:38},{ym:'2031-01',age:99},{ym:'2031-13',age:37},null])assert.equal(first.store.saveSavingsMilestone(record),false);
  assert.deepEqual(JSON.parse(first.storage.get(KEY)),original);
  assert.equal(first.store.saveSavingsMilestone({ym:'2030-12',age:36,total:500000000,actual:false}),true);
  const saved=JSON.parse(first.storage.get(KEY));assert.deepEqual(saved.savings.milestoneRecord,{ym:'2030-12',age:36});
  assert.deepEqual(saved.savings.actual,original.savings.actual);assert.deepEqual(saved.savings.scenarios,original.savings.scenarios);
  assert.deepEqual(saved.allocation,original.allocation);assert.deepEqual(saved.ledger,original.ledger);
  const reloaded=setup(null,null,first.storage);reloaded.store.start();assert.deepEqual(clone(reloaded.store.doc.savings.milestoneRecord),saved.savings.milestoneRecord);
  const empty=milestoneDoc();delete empty.savings.milestoneRecord;const fresh=setup(empty);fresh.store.start();
  assert.equal(Object.hasOwn(fresh.store.doc.savings,'milestoneRecord'),false,'불러오기에서 개인 기준 기록을 기본값으로 만들지 않는다');
  assert.equal(fresh.store.saveSavingsMilestone({ym:'2032-04'}),true);assert.deepEqual(clone(fresh.store.doc.savings.milestoneRecord),{ym:'2032-04'});
});

test('저축 최단 기록: 다른 탭의 빠른 기록과 최신 입력을 유지하고 옛 백업 복원으로 기록이 늦어지지 않는다',()=>{
  const original=milestoneDoc(),first=setup(original),second=setup(null,null,first.storage);first.store.start();second.store.start();
  assert.equal(first.store.saveSavingsMilestone({ym:'2030-12',age:36}),true);
  second.store.doc.savings.scenarios[0].salary=200;second.store.saveSection('savings');first.event();
  assert.deepEqual(clone(first.store.doc.savings.milestoneRecord),{ym:'2030-12',age:36});assert.equal(first.store.doc.savings.scenarios[0].salary,200);
  assert.equal(second.store.saveSavingsMilestone({ym:'2031-01',age:37}),false);
  assert.equal(first.store.saveSavingsMilestone({ym:'2030-11',age:36}),true);
  assert.equal(second.store.saveSavingsMilestone({ym:'2030-10',age:36}),true,'이벤트를 아직 못 받은 탭도 최신 저장 데이터를 합친다');
  assert.equal(second.store.doc.savings.scenarios[0].salary,200);assert.deepEqual(JSON.parse(second.storage.get(KEY)).savings.milestoneRecord,{ym:'2030-10',age:36});
  assert.equal(second.store.restore(original),true);assert.deepEqual(clone(second.store.doc.savings.milestoneRecord),{ym:'2030-10',age:36});
  const earlier=clone(original);earlier.savings.milestoneRecord={ym:'2030-09',age:36};second.store.restore(earlier);
  assert.deepEqual(clone(second.store.doc.savings.milestoneRecord),earlier.savings.milestoneRecord);
});

test('저축 최단 기록: 브라우저 저장 실패 시 저장 성공으로 표시하거나 기존 기록을 바꾸지 않는다',()=>{
  const original=milestoneDoc(),{store,storage,context}=setup(original),before=storage.get(KEY);
  context.localStorage.setItem=()=>{throw Error('quota');};
  assert.equal(store.saveSavingsMilestone({ym:'2030-12',age:36}),false);
  assert.deepEqual(clone(store.doc),original);assert.equal(storage.get(KEY),before);assert.equal(store.status.state,'error');assert.match(store.status.message,/최단 기록.*저장하지 못했습니다/);
});

test('저축 최단 기록: 최신 가정과 더 빠른 기록을 비공개 저장소에 함께 동기화하고 재실행 후 보존한다',async()=>{
  const original=milestoneDoc(),remote=clone(original);remote.savings.savedAt='2099-01-01';remote.savings.scenarios[0].salary=300;
  let uploaded;const {store,storage}=setup(original,async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json'))return new Response(null,{status:404});
    if(options.method==='PUT'){uploaded=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString());return json({content:{sha:'new'}});}
    return contents(remote);
  });
  storage.set(BASE,JSON.stringify(original));connect(storage);
  assert.equal(store.saveSavingsMilestone({ym:'2030-12',age:36}),true);await store.sync();
  assert.equal(store.status.state,'done');assert.deepEqual(uploaded.savings.milestoneRecord,{ym:'2030-12',age:36});assert.equal(uploaded.savings.scenarios[0].salary,300);
  assert.deepEqual(uploaded.savings.actual,original.savings.actual);assert.deepEqual(uploaded.allocation,original.allocation);
  const reloaded=setup(uploaded);reloaded.store.start();assert.deepEqual(clone(reloaded.store.doc.savings.milestoneRecord),uploaded.savings.milestoneRecord);
});

test('무이자 조건은 따로 저장·동기화하며 저축 기록과 다른 페이지의 변경을 보존한다',async()=>{
  const original={...fake(),savings:{savedAt:'2026-01-01',actual:[],scenarios:[{id:'s',name:'기존 계획'}]}},first=setup(original),second=setup(null,null,first.storage);
  first.store.start();second.store.start();assert.equal(first.store.doc.installments,undefined);
  first.store.doc.installments={price:3600000,returnRate:3,netAssets:10000000,startYm:'2026-12',methods:{once:{discountRate:10,fixedDiscount:20000,fee:1000},m12:{months:18,rewardCap:5000},m36:{months:48,rewardsEnabled:false,discountEnabled:true,discountRate:1,discountCap:10000}}};first.store.saveSection('installments');second.event();
  assert.equal(second.store.doc.installments.price,3600000);
  assert.equal(second.store.doc.installments.methods.m12.months,18);assert.equal(second.store.doc.installments.methods.m36.months,48);
  assert.equal(second.store.doc.installments.startYm,'2026-12');
  assert.equal(second.store.doc.installments.netAssets,10000000);assert.equal(second.store.doc.installments.methods.m36.discountEnabled,true);
  assert.deepEqual(clone(first.store.doc.savings),original.savings);
  second.store.doc.allocation.groups[0].items[0].target=20;second.store.saveSection('allocation');first.event();
  assert.equal(first.store.doc.installments.methods.m36.rewardsEnabled,false);assert.equal(first.store.doc.allocation.groups[0].items[0].target,20);
  assert.equal(first.store.recovery().length,0);
  let uploaded;
  const synced=setup(clone(first.store.doc),async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json'))return new Response(null,{status:404});
    if(options.method==='PUT'){uploaded=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString());return json({content:{sha:'new'}});}
    return contents(original);
  });
  connect(synced.storage);synced.storage.set(BASE,JSON.stringify(original));await synced.store.sync(); // 이미 동기화하던 기기(기준 없이 처음 연결하면 고르게 한다)
  assert.equal(synced.store.status.state,'done');assert.equal(uploaded.installments.price,3600000);assert.deepEqual(uploaded.savings,original.savings);
  assert.deepEqual(uploaded.installments,clone(first.store.doc.installments));
  const reloaded=setup(uploaded);reloaded.store.start();assert.deepEqual(clone(reloaded.store.doc.installments),uploaded.installments);
  reloaded.store.doc.installments.methods.m12.months=6;reloaded.store.saveSection('installments');
  assert.equal(reloaded.store.restore(uploaded),true);
  assert.deepEqual(clone(reloaded.store.doc.installments.methods),uploaded.installments.methods);assert.equal(reloaded.store.doc.installments.startYm,'2026-12');
  assert.equal(reloaded.store.doc.installments.netAssets,10000000);
  for(const section of ['savings','allocation']){
    const {savedAt,...restored}=clone(reloaded.store.doc[section]),{savedAt:backupAt,...backup}=uploaded[section];
    assert.deepEqual(restored,backup,'복원 시 저장 시각만 갱신하고 다른 구역의 내용은 보존');
  }
});

test('저축 시나리오 삭제를 동기화하면서 실제 기록·별도 계산 조건·다른 구역의 입력을 보존한다',async()=>{
  const original={...fake(),savings:{savedAt:'2026-01-01',actual:[{ym:'2026-01',total:1000}],scenarios:[{id:'easy',name:'이지'},{id:'hard',name:'하드'},{id:'deleted',name:'삭제 대상'}]},installments:{savedAt:'2026-01-01',price:1000,returnRate:3}};
  const remote=clone(original);remote.savings.scenarios.pop();remote.savings.savedAt='2099-01-01';let uploaded;
  const {store,storage}=setup(original,async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json'))return new Response(null,{status:404});
    if(options.method==='PUT'){uploaded=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString());return json({content:{sha:'new'}});}
    return contents(remote);
  });
  storage.set(BASE,JSON.stringify(original));connect(storage);
  store.doc.allocation.groups[0].items[0].target=20;store.saveSection('allocation');await store.sync();
  assert.equal(store.status.state,'done');assert.deepEqual(clone(store.doc.savings),remote.savings);
  assert.deepEqual(uploaded.savings,remote.savings);assert.deepEqual(uploaded.installments,original.installments);
  assert.equal(uploaded.allocation.groups[0].items[0].target,20);assert.equal(store.recovery().length,0);
});

test('플래너와 자산 페이지의 변경을 같은 기록에서 맞추고 다른 구역과 체결 기록을 보존한다',()=>{
  const original=fake(),first=setup(original),second=setup(null,null,first.storage);first.store.start();second.store.start();
  first.store.doc.allocation.groups[0].items[0].buyPlan.stages[0].done=true;
  first.store.doc.allocation.groups[0].items[0].buyPlan.stages[0].actual=25;
  first.store.saveSection('allocation');second.event();
  assert.equal(second.store.doc.allocation.groups[0].items[0].buyPlan.stages[0].actual,25);
  assert.equal(second.store.recovery().length,0,'다른 페이지만 바꾼 기록은 충돌로 보관하지 않는다');
  second.store.doc.allocation.groups[0].items[0].target=12;
  second.store.saveSection('allocation');first.event();
  assert.equal(first.store.doc.allocation.groups[0].items[0].target,12);
  assert.equal(first.store.doc.allocation.groups[0].items[0].buyPlan.stages[0].actual,25);
  const newer={...clone(JSON.parse(first.storage.get(KEY))),ledger:{savedAt:'2099-01-01',years:[{year:2099,accounts:[],months:[]}]}};
  first.storage.set(KEY,JSON.stringify(newer));
  first.store.doc.allocation.groups[0].items[0].buyPlan.stages.push({id:'s2',amount:40});first.store.saveSection('allocation');
  assert.equal(JSON.parse(first.storage.get(KEY)).ledger.years[0].year,2099,'다른 구역의 더 최신 기록도 보존');
});

test('뒤로 가기로 복원한 페이지는 놓친 다른 페이지의 체결·보유량을 합친 뒤 저장해 되돌리지 않는다',()=>{
  const original=fake();original.allocation.groups[0].items[0].shares=900;
  const assets=setup(original),planner=setup(null,null,assets.storage);assets.store.start();planner.store.start();
  planner.store.doc.allocation.groups[0].items[0].shares=918;planner.store.saveSection('allocation'); // 자산 페이지는 storage 알림을 받지 못함(뒤로 가기 캐시)
  assert.equal(assets.store.doc.allocation.groups[0].items[0].shares,900);
  const stored=assets.storage.get(KEY);assets.pageshow(false);assert.equal(assets.store.doc.allocation.groups[0].items[0].shares,900,'새로 연 페이지(persisted 아님)는 그대로');
  assets.pageshow(true);assert.equal(assets.store.doc.allocation.groups[0].items[0].shares,918);assert.equal(assets.storage.get(KEY),stored,'합친 결과가 저장 기록과 같으면 다시 쓰지 않음');
  assets.store.doc.allocation.groups[0].items[0].target=12;assets.store.saveSection('allocation');
  const saved=JSON.parse(assets.storage.get(KEY)).allocation.groups[0].items[0];assert.deepEqual([saved.shares,saved.target],[918,12]);
  assets.pageshow(true);assert.equal(assets.store.recovery().length,0,'바뀐 것이 없으면 아무것도 하지 않음');
});
test('분할매수 저장도 공개 데이터 저장소에는 업로드하지 않는다',async()=>{
  let writes=0;const original=fake(),{store,storage}=setup(original,async(url,options)=>{if(options.method==='PUT')writes++;return json({private:false});});
  connect(storage);store.doc.allocation.groups[0].items[0].buyPlan.stages[0].done=true;store.saveSection('allocation');await store.sync();
  assert.equal(writes,0);assert.equal(store.status.state,'error');assert.match(store.status.message,/공개 저장소/);
  assert.equal(JSON.parse(storage.get(KEY)).allocation.groups[0].items[0].buyPlan.stages[0].done,true,'실패해도 기기 기록 유지');
});

test('자산 PUT 중 저장한 점검완료·입력은 전송 기준에 섞이지 않고 후속 동기화 한 번으로 보존된다',async()=>{
  for(const timerFired of [false,true]){
    const original=fake(),uploads=[],timers=new Map();let remote=clone(original),release,nextTimer=0;
    const h=setup(original,async(url,options)=>{
      if(url.endsWith('/repos/example/private-data'))return json({private:true});
      if(url.endsWith('/contents/etf-planner-prices.json'))return new Response(null,{status:404});
      if(options.method==='PUT'){
        remote=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString());uploads.push(clone(remote));
        if(uploads.length===1)await new Promise(resolve=>release=resolve);
        return json({content:{sha:`saved-${uploads.length}`}});
      }
      return contents(remote);
    });
    h.context.setTimeout=(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id;};
    h.context.clearTimeout=id=>timers.delete(id);
    connect(h.storage);h.storage.set(BASE,JSON.stringify(original));
    h.store.doc.allocation.groups[0].items[0].target=20;h.store.saveSection('allocation');
    const pending=h.store.sync();await waitFor(()=>release);
    const item=h.store.doc.allocation.groups[0].items[0];item.done=true;item.amount=120;h.store.saveSection('allocation');
    if(timerFired){const id=h.store.status.timer,task=timers.get(id);timers.delete(id);task.fn();}
    release();await pending;
    assert.equal(uploads.length,1);
    assert.equal(JSON.parse(h.storage.get(BASE)).allocation.groups[0].items[0].done,undefined,'전송하지 않은 체크를 기준에 넣지 않는다');
    assert.deepEqual(JSON.parse(h.storage.get(BASE)),uploads[0]);
    assert.deepEqual(clone(h.store.status.remote.doc),uploads[0],'원격 캐시도 실제 전송한 사본이다');
    assert.equal(h.store.doc.allocation.groups[0].items[0].done,true);
    assert.equal(h.store.status.state,'pending');assert.equal(timers.size,1,'기존 저장 예약과 후속 예약을 하나로 합친다');
    assert.equal(timers.get(h.store.status.timer).ms,300);
    await h.store.sync();
    assert.equal(uploads.length,2);assert.equal(timers.size,0,'직접 동기화해도 후속 예약이 중복 실행되지 않는다');
    for(const value of [h.store.doc,JSON.parse(h.storage.get(KEY)),remote]){
      const saved=value.allocation.groups[0].items[0];assert.equal(saved.done,true);assert.equal(saved.amount,120);assert.equal(saved.target,20);
    }
    assert.deepEqual(JSON.parse(h.storage.get(BASE)),remote);assert.equal(h.store.status.state,'done');
  }
});

test('분할매수 기기 간 동기화는 저장 중 409를 다시 병합하고 다른 구역을 덮어쓰지 않는다',async()=>{
  const original=fake();let remote=clone(original),writes=0;
  const {store,storage}=setup(original,async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/etf-planner-prices.json'))return new Response('',{status:404});
    if(options.method==='PUT'){
      writes++;
      if(writes===1){remote.ledger={savedAt:'2026-01-02',years:[{year:2026,accounts:[],months:[{m:1,pnl:100}]}]};return new Response('',{status:409});}
      remote=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString());return json({content:{sha:'saved-sha'}});
    }
    return contents(remote);
  });
  connect(storage);storage.set(BASE,JSON.stringify(original));
  const stage=store.doc.allocation.groups[0].items[0].buyPlan.stages[0];stage.done=true;stage.actual=25;store.saveSection('allocation');
  await store.sync();
  assert.equal(writes,2);assert.equal(store.status.state,'done');
  assert.equal(remote.allocation.groups[0].items[0].buyPlan.stages[0].actual,25);
  assert.equal(remote.ledger.years[0].months[0].pnl,100);
  assert.deepEqual(JSON.parse(storage.get(BASE)),remote);
});

test('자산 PUT 반영 뒤 본문 시간 초과가 나도 다음 동기화의 409·422에서 SHA를 다시 읽어 회복한다',async()=>{
  for(const conflict of [409,422]){
    const original=fake();let remote=clone(original),sha='sha-1',reading=false,staleRead=false;
    const puts=[],reads=[];
    const h=setup(original,async(url,options)=>{
      if(url.endsWith('/repos/example/private-data'))return json({private:true});
      if(url.endsWith('/etf-planner-prices.json'))return new Response(null,{status:404});
      if(options.method==='PUT'){
        const body=JSON.parse(options.body);puts.push(body);
        if(body.sha!==sha)return json({message:'sha mismatch'},conflict);
        remote=JSON.parse(Buffer.from(body.content,'base64').toString());sha='sha-'+(puts.length+1);
        const response=json({content:{sha}});
        if(puts.length===1)response.json=()=>{reading=true;return stalled(options.signal);};
        return response;
      }
      reads.push(options.headers['If-None-Match']);
      // PUT 응답을 잃은 뒤 이전 ETag의 304를 한 번 받으면 캐시의 옛 SHA로 저장을 시도하게 된다.
      if(reading&&!staleRead&&options.headers['If-None-Match']==='"etag-1"'){staleRead=true;return new Response(null,{status:304});}
      return new Response(JSON.stringify({sha,encoding:'base64',content:Buffer.from(JSON.stringify(remote)).toString('base64')}),{headers:{ETag:'"etag-1"'}});
    });
    const deadline=fakeDeadline(h.context);connect(h.storage);h.storage.set(BASE,JSON.stringify(original));
    let stage=h.store.doc.allocation.groups[0].items[0].buyPlan.stages[0];stage.done=true;stage.actual=25;h.store.saveSection('allocation');
    const pending=h.store.sync();await waitFor(()=>reading);assert.equal(remote.allocation.groups[0].items[0].buyPlan.stages[0].actual,25);
    deadline.expire();await pending;
    assert.equal(h.store.status.busy,false);assert.equal(h.store.status.message,timeoutMessage);assert.deepEqual(JSON.parse(h.storage.get(BASE)),original);
    stage=h.store.doc.allocation.groups[0].items[0].buyPlan.stages[0];stage.actual=26;h.store.saveSection('allocation');h.store.doc.allocation.savedAt='2099-01-01';
    await h.store.sync();
    assert.equal(h.store.status.busy,false);assert.equal(h.store.status.state,'done');assert.deepEqual(puts.map(body=>body.sha),['sha-1','sha-1','sha-2']);
    assert.deepEqual(reads,[undefined,'"etag-1"',undefined]);assert.equal(remote.allocation.groups[0].items[0].buyPlan.stages[0].actual,26);
    assert.deepEqual(JSON.parse(h.storage.get(BASE)),remote);
  }
});

test('두 기기가 동기화 사이에 다른 종목을 고쳐도 둘 다 올리고, 같은 칸만 나중 값을 쓰며 안내한다',async()=>{
  const original=fake();original.allocation.groups[0].items.push({id:'b',amount:200});
  const remote=clone(original);remote.allocation.savedAt='2026-01-03';remote.allocation.groups[0].items[1].note='다른 기기 메모';
  let uploaded;const {store,storage,context}=setup(original,async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json'))return new Response(null,{status:404});
    if(options.method==='PUT'){uploaded=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString());return json({content:{sha:'new'}});}
    return contents(remote);
  });
  connect(storage);storage.set(BASE,JSON.stringify(original));
  store.doc.allocation.groups[0].items[0].amount=150;store.saveSection('allocation');await store.sync();
  assert.equal(store.status.state,'done');assert.deepEqual(uploaded.allocation.groups[0].items.map(x=>[x.amount,x.note??'']),[[150,''],[200,'다른 기기 메모']]);
  assert.equal(store.recovery().length,0);assert.equal(store.notice,null);
  // 같은 칸(a 금액)을 저장소가 나중에 다르게 바꿨으면 그 값을 쓰고, 이 기기 값은 보관·안내한다
  storage.set(BASE,JSON.stringify(uploaded));Object.assign(remote,clone(uploaded));remote.allocation.savedAt='2099-01-01';remote.allocation.groups[0].items[0].amount=170;
  store.doc.allocation.groups[0].items[0].amount=160;store.saveSection('allocation');await store.sync();
  assert.equal(store.doc.allocation.groups[0].items[0].amount,170);assert.equal(store.recovery().at(-1).data.groups[0].items[0].amount,160);
  assert.equal(store.notice.kind,'merged');assert.equal(store.notice.count,1);
  const box={hidden:true,replaceChildren(...parts){this.parts=parts;}},buttons=[];
  context.document.createElement=tag=>{const node={tag,children:[],append(...kids){this.children.push(...kids);}};if(tag==='button')buttons.push(node);return node;};let downloaded=0;
  store.renderNotice(box,()=>downloaded++);
  assert.equal(box.hidden,false);assert.equal(box.parts[0].tag,'p');assert.match(box.parts[0].textContent,/변경이 겹친 1곳.*반영하지 않은 기록/);
  assert.equal(box.parts[1].className,'notice-actions','버튼은 글자 아래 줄에 모은다');assert.deepEqual(box.parts[1].children,buttons);assert.deepEqual(clone(buttons.map(b=>b.textContent)),['보관 기록 내려받기','확인']);
  buttons[0].onclick();buttons[1].onclick();assert.equal(downloaded,1);assert.equal(store.notice,null,'확인하면 안내를 지운다');
  store.renderNotice(box,()=>{});assert.equal(box.hidden,true);
});

test('처음 맞추는 저장소에 이 기기와 다른 기록이 있으면 합치지 않고 고른 쪽을 쓴다',async()=>{
  const repoDoc=fake();repoDoc.allocation.groups[0].items.push(...[2,3,4,5].map(n=>({id:'r'+n,amount:n})));
  for(const side of ['remote','local']){
    const local=fake();local.allocation.groups[0].items=[{id:'n1',amount:9}];local.installments={savedAt:'2026-01-01',price:1000};
    let writes=0,uploaded;const {store,storage}=setup(local,async(url,options)=>{
      if(url.endsWith('/repos/example/private-data'))return json({private:true});
      if(url.endsWith('/contents/etf-planner-prices.json'))return new Response(null,{status:404});
      if(options.method==='PUT'){writes++;uploaded=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString());return json({content:{sha:'new'}});}
      return contents(uploaded||repoDoc);
    });
    connect(storage);await store.sync();
    assert.equal(store.status.state,'choose');assert.equal(writes,0,'고르기 전에는 올리지 않는다');assert.equal(storage.get(BASE),undefined);
    assert.deepEqual(clone(store.notice),{kind:'choose',local:'자산 배분 종목 1개',remote:'자산 배분 종목 5개'},'내용이 같은 구역(월별 손익)은 묻지 않는다');
    store.doc.allocation.groups[0].items[0].amount=10;store.saveSection('allocation');await store.sync();
    assert.equal(store.status.state,'choose');assert.equal(writes,0,'고르기 전 수정도 이 기기에만 저장');
    assert.equal(await store.choose(side),true);
    assert.equal(store.status.state,'done');assert.equal(await store.choose(side),false,'이미 골랐으면 다시 고르지 않음');
    const ids=clone(store.doc.allocation.groups[0].items.map(x=>x.id));
    assert.deepEqual(ids,side==='remote'?['a','r2','r3','r4','r5']:['n1']);
    assert.equal(store.doc.installments.price,1000,'이 기기에만 있는 구역은 그대로');
    assert.equal(store.recovery().length,1);assert.deepEqual(clone(store.recovery()[0].data.groups[0].items.map(x=>x.id)),side==='remote'?['n1']:['a','r2','r3','r4','r5'],'고르지 않은 쪽은 보관');
    if(side==='local'){assert.deepEqual(uploaded.allocation.groups[0].items.map(x=>x.id),['n1']);}
  }
});

test('분할매수·자산 JSON 복원은 기존 기록을 보관하고 체결 기록까지 복원한다',()=>{
  const {store,storage}=setup(fake()),incoming=fake();incoming.allocation.groups[0].items[0].buyPlan.stages[0]={id:'s',amount:30,actual:20,done:true};
  assert.equal(store.restore(incoming),true);
  assert.equal(JSON.parse(storage.get(KEY)).allocation.groups[0].items[0].buyPlan.stages[0].actual,20);
  assert.equal(store.recovery().length,2);
  assert.equal(store.restore({version:2}),false);
});

test('즉시 읽은 공유 시세는 분할매수 평가에 반영하고 자산 기록·체결 내역은 보존한다',()=>{
  const original=fake(),{store,storage}=setup(original);connect(storage);
  const cfg=store.config(),events=[];store.subscribe(type=>events.push(type));
  const prices={updatedAt:'2026-01-02T07:00:00Z',stocks:{AAA:{kind:'해외',close:123,asOf:'2026-01-02',daily:[[1,2,3]]}},fx:{USDKRW:{close:1400,asOf:'2026-01-02'}}};
  assert.equal(store.acceptPrices(cfg,prices,'"p1"'),true);
  assert.equal(store.prices.stocks.AAA.close,123);assert.equal(store.prices.fx.close,1400);
  assert.equal(store.prices.stocks.AAA.daily,undefined);
  assert.ok(events.includes('change'));assert.deepEqual(clone(store.doc),original);
  assert.deepEqual(JSON.parse(storage.get(KEY)),original);assert.equal(storage.has(BASE),false);
  assert.equal(store.acceptPrices(cfg,prices,'"p2"'),false,'ETag만 바뀌면 평가 화면을 다시 그리지 않는다');
  assert.equal(store.prices.etag,'"p2"');
  assert.equal(store.acceptPrices({...cfg,token:'old-fake-token'},{...prices,stocks:{}},'"old"'),false);
  assert.equal(store.prices.stocks.AAA.close,123,'이전 연결 응답은 무시');
  assert.equal(store.acceptPrices(cfg,null),true);assert.equal(store.prices,null);
});

test('배당용 125개월선을 시세 캐시에 남기고 평균선만 바뀌어도 갱신을 알린다',()=>{
  const original=fake(),{store,storage}=setup(original);connect(storage);const cfg=store.config();
  const quote={updatedAt:'2026-01-02',stocks:{},fx:{USDKRW:{close:1800,asOf:'2026-01-02',ma:{'125개월선':1320,'125일선':1700},maAsOf:'2026-01-02'}}};
  store.acceptPrices(cfg,quote,'p1');
  assert.equal(store.prices.fx.ma['125개월선'],1320);assert.equal(store.prices.fx.close,1800);
  assert.equal(store.prices.fx.ma['125일선'],undefined);
  assert.equal(store.acceptPrices(cfg,{...quote,fx:{USDKRW:{...quote.fx.USDKRW,ma:{'125개월선':1340},maStale:true}}},'p2'),true);
  assert.equal(store.prices.fx.ma['125개월선'],1340);assert.equal(store.prices.fx.maAsOf,'2026-01-02');assert.equal(store.prices.fx.maStale,true);
  assert.deepEqual(JSON.parse(storage.get(KEY)),original,'평균선 수집은 개인 손익 기록을 바꾸지 않는다');
});

test('평균선을 버리던 옛 캐시는 ETag 없이 다시 받고 새 캐시는 ETag를 유지한다',async()=>{
  const original=fake(),storage=new Map([[KEY,JSON.stringify(original)],['etf-planner-assets-prices',JSON.stringify({repo:'example/private-data',etag:'same',stocks:{},fx:{close:1800}})]]);
  const asks=[],quote={updatedAt:'2026-01-02',stocks:{},fx:{USDKRW:{close:1800,asOf:'2026-01-02',ma:{'125개월선':1320}}}};
  const {store}=setup(null,async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json')){asks.push(options.headers);return asks.length===1?new Response(JSON.stringify(quote),{headers:{ETag:'same'}}):new Response(null,{status:304});}
    if(url.endsWith('/contents/etf-planner-assets.json'))return contents(original);
    throw Error('unexpected request');
  },storage);connect(storage);
  await store.sync();await store.sync();
  assert.equal(asks[0]['If-None-Match'],undefined);assert.equal(asks[1]['If-None-Match'],'same');
  assert.equal(store.prices.fx.ma['125개월선'],1320);assert.deepEqual(clone(store.doc),original);
});

test('월초 수집 시각만 없는 옛 자산 시세는 ETag 없이 다시 받고 새 캐시에서 ETag를 유지한다',async()=>{
  const original=fake(),cacheKey='etf-planner-assets-prices',etag='"same"';
  const updatedAt='2026-12-04T06:45:00Z',quote={updatedAt,stocks:{},
    fx:{USDKRW:{close:1400,asOf:'2026-12-04',ma:{'125개월선':1320}}}};
  const asks=[],fetcher=async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-assets.json'))return contents(original);
    if(!url.endsWith('/contents/etf-planner-prices.json'))throw Error('unexpected request');
    const sent=options.headers['If-None-Match'];
    asks.push(sent);
    return sent===etag?new Response(null,{status:304}):new Response(JSON.stringify(quote),{headers:{ETag:etag}});
  };
  const seed=setup(original,fetcher);
  connect(seed.storage);
  seed.store.acceptPrices(seed.store.config(),quote,etag);
  await seed.store.sync();
  assert.deepEqual(asks.splice(0),[etag],'나머지 캐시·ETag 조건은 이미 충족');
  const legacy=JSON.parse(seed.storage.get(cacheKey));
  assert.equal(legacy.futuresPnlCollectedAt,updatedAt);
  delete legacy.futuresPnlCollectedAt;
  seed.storage.set(cacheKey,JSON.stringify(legacy));
  const {store}=setup(null,fetcher,seed.storage);
  assert.equal(Object.hasOwn(store.prices,'futuresPnlCollectedAt'),false);
  await store.sync();
  assert.deepEqual(asks.splice(0),[undefined],'시각이 없는 캐시의 첫 요청에는 If-None-Match가 없다');
  assert.equal(store.prices.futuresPnlCollectedAt,updatedAt);
  assert.equal(JSON.parse(seed.storage.get(cacheKey)).futuresPnlCollectedAt,updatedAt);
  await store.sync();
  assert.deepEqual(asks,[etag],'수집 시각을 복원한 뒤 조건부 요청을 재사용');
  assert.deepEqual(clone(store.doc),original);
});

test('자산 단독 화면은 달력·정기 완료 증거가 빠진 옛 캐시를 첫 요청부터 무조건부로 갱신한다',async t=>{
  for(const field of ['usdCalendarDisputedDays','usdCalendarEvidenceAt','scheduledCollectionAt','collectionSkips','collectionSkipsAt'])await t.test(field,async()=>{
    const original=fake(),cacheKey='etf-planner-assets-prices',etag='"asset-migration"',day='2026-12-31';
    const asks=[],quote={updatedAt:'2026-12-30T14:50:00+09:00',scheduledCollectionAt:'2026-12-30T06:00:00Z',collectionSkips:{KR:['2026-12-31'],US:['2027-01-01']},stocks:{},
      usdFuturesCalendar:{days:{'2026-12-30':true,'2027-01-01':false,'2027-01-04':true}},usdCalendarDisputedDays:[day]};
    const fetcher=async(url,options)=>{
      if(url.endsWith('/repos/example/private-data'))return json({private:true});
      if(url.endsWith('/contents/etf-planner-assets.json'))return contents(original);
      if(!url.endsWith('/contents/etf-planner-prices.json'))throw Error('unexpected request');
      assert.equal(options.method??'GET','GET');
      const sent=options.headers['If-None-Match'];
      asks.push(sent);
      return sent===etag?new Response(null,{status:304}):new Response(JSON.stringify(quote),{headers:{ETag:etag}});
    };
    const seed=setup(original,fetcher);
    connect(seed.storage);
    const {usdCalendarDisputedDays,...open}=quote;
    seed.store.acceptPrices(seed.store.config(),{...open,updatedAt:'2026-12-30T14:44:00+09:00',
      usdFuturesCalendar:{days:{...open.usdFuturesCalendar.days,[day]:true}}},etag);
    await seed.store.sync();
    assert.deepEqual(asks.splice(0),[etag],'나머지 조건이 맞으면 자산 단독 경로도 304를 요청');
    const legacy=JSON.parse(seed.storage.get(cacheKey));
    assert.equal(legacy.usdFuturesCalendar.days[day],true);
    assert.equal(Object.hasOwn(legacy,field),true);
    delete legacy[field];
    seed.storage.set(cacheKey,JSON.stringify(legacy));
    // assets.html처럼 플래너 스크립트를 불러오지 않은 새 자산 탭에서 실제 readAssetPrices로 들어간다.
    const {store}=setup(null,fetcher,seed.storage);
    assert.equal(Object.hasOwn(store.prices,field),false);
    await store.sync();
    assert.deepEqual(asks.splice(0),[undefined],'옛 캐시는 첫 시세 요청에서 If-None-Match를 생략');
    assert.deepEqual(clone(store.prices.usdCalendarDisputedDays),[day]);
    assert.equal(store.prices.scheduledCollectionAt,quote.scheduledCollectionAt);
    assert.deepEqual(clone(store.prices.collectionSkips),quote.collectionSkips);
    assert.equal(store.prices.usdFuturesCalendar.days[day],undefined);
    assert.equal(store.prices.usdCalendarEvidenceAt[day],Date.parse(quote.updatedAt));
    await store.sync();
    assert.deepEqual(asks,[etag],'갱신한 자산 캐시는 조건부 요청 재사용');
    assert.deepEqual(clone(store.doc),original,'시세 확인은 기록을 고치지 않는다');
  });
});

test('자산 시세도 원본 감지 필드를 별도 보관하며 현재 형식 옛 캐시를 한 번 재조회하고 기록을 보존한다',async()=>{
  const original=fake(),detected={id:'TEST:2026-11-05:1:3',ticker:'TEST',kind:'split',from:1,to:3,exDate:'2026-11-05',basisThrough:'2026-11-04',detectedAt:'2026-11-05T12:00:00Z'};
  const storage=new Map([[KEY,JSON.stringify(original)],['etf-planner-assets-prices',JSON.stringify({format:2,repo:'example/private-data',etag:'same',stocks:{}})]]),asks=[];
  const quote={updatedAt:'2026-11-05T12:00:00Z',stocks:{},corporateActions:[detected,{...detected,to:'3'}]};
  const {store}=setup(null,async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json')){asks.push(options.headers);return asks.length===1?new Response(JSON.stringify(quote),{headers:{ETag:'same'}}):new Response(null,{status:304});}
    if(url.endsWith('/contents/etf-planner-assets.json'))return contents(original);
    throw Error('unexpected request');
  },storage);connect(storage);await store.sync();await store.sync();
  assert.equal(asks[0]['If-None-Match'],undefined);assert.equal(asks[1]['If-None-Match'],'same');
  assert.deepEqual(clone(store.corporateActions),[detected]);assert.equal(store.prices.corporateActions,undefined);
  assert.deepEqual(JSON.parse(storage.get('etf-planner-corporate-actions')).items,[detected]);assert.deepEqual(clone(store.doc),original);
  assert.equal(store.acceptPrices(store.config(),{...quote,corporateActions:[]},'next'),true);assert.deepEqual(clone(store.corporateActions),[]);
});

const quotes=close=>({updatedAt:'2026-01-02T07:00:00Z',stocks:{AAA:{kind:'해외',close,asOf:'2026-01-02'}},fx:{USDKRW:{close:1400,asOf:'2026-01-02'}}});
const priceReply=close=>new Response(JSON.stringify(quotes(close)),{headers:{ETag:'"same-etag"'}});
test('실제 ETF 시세가 없으면 파일을 읽어도 완료로 표시하지 않고 중복 계좌는 한 종목으로 안내한다',async()=>{
  const original=fake();original.allocation.groups[0].items=[
    {id:'a',ticker:'AAA',tradeTicker:'900002',shares:12,amount:0},
    {id:'b',ticker:'AAA',tradeTicker:'900002',shares:7,amount:0},
    {id:'zero',ticker:'AAA',tradeTicker:'900003',shares:0,amount:100},
  ];
  let doc=quotes(150);
  const {store,storage}=setup(original,async()=>json(doc));connect(storage);
  await store.refreshPrices();
  assert.match(store.priceMessage,/시세 없음 1종목.*900002/);assert.doesNotMatch(store.priceMessage,/불러오기 완료|900003/);
  await store.refreshPrices();assert.match(store.priceMessage,/시세 없음 1종목/,'같은 파일을 다시 읽어도 누락 상태를 숨기지 않는다');
  doc={...doc,stocks:{...doc.stocks,'900002':{kind:'국내',close:8000,asOf:'2026-01-02'}}};
  await store.refreshPrices();assert.match(store.priceMessage,/시세 불러오기 완료/);
  assert.deepEqual(JSON.parse(storage.get(KEY)),original,'시세 확인으로 주수·금액·체결 기록을 바꾸지 않는다');
});

test('자동 시세 조회 실패도 완료로 표시하지 않으며 유효한 직접 입력 가격은 평가 가능으로 처리한다',async()=>{
  const original=fake();original.allocation.groups[0].items=[{id:'a',ticker:'AAA',tradeTicker:'900002',shares:12,amount:0}];
  const doc={...quotes(150),stocks:{...quotes(150).stocks,'900002':{error:'fake quote failure'}}};
  const {store,storage}=setup(original,async()=>json(doc));connect(storage);
  await store.refreshPrices();assert.match(store.priceMessage,/시세 없음 1종목.*900002/);assert.doesNotMatch(store.priceMessage,/불러오기 완료/);
  store.doc.allocation.groups[0].items[0].tradePrice=8000;
  store.doc.allocation.groups[0].items[0].tradePriceAt='2026-01-02T00:00:00Z';
  await store.refreshPrices();assert.match(store.priceMessage,/시세 불러오기 완료/);
});

test('자산 시세 즉시 불러오기는 수집 결과를 반영하고 보유량·금액·체결 기록을 보존한다',async()=>{
  const original=fake(),asks=[],events=[],{store,storage,collection}=setup(original,async(url,options)=>{asks.push({url,options});return priceReply(150);});
  connect(storage);store.acceptPrices(store.config(),quotes(100),'"same-etag"');store.subscribe(type=>events.push(type));
  await store.refreshPrices();
  assert.equal(asks.length,1);assert.ok(asks[0].url.endsWith('/contents/etf-planner-prices.json'));
  assert.equal(collection.dispatches.length,1);assert.equal(collection.dispatches[0].title,'ETF price collection');
  assert.equal(asks[0].options.headers['If-None-Match'],undefined);assert.equal(asks[0].options.method,undefined);
  assert.equal(store.prices.stocks.AAA.close,150);assert.equal(store.prices.fx.close,1400);
  assert.equal(JSON.parse(storage.get('etf-planner-assets-prices')).stocks.AAA.close,150);
  assert.deepEqual(clone(store.doc),original);assert.deepEqual(JSON.parse(storage.get(KEY)),original);assert.equal(storage.has(BASE),false);
  assert.ok(events.includes('change'));assert.match(store.priceMessage,/시세 불러오기 완료.*최근 수집/);assert.equal(store.priceRefreshing,false);
  events.length=0;await store.refreshPrices();assert.ok(!events.includes('change'),'같은 시세면 평가 화면을 다시 그리지 않는다');
});

test('새 자산 종목의 저장 대기를 먼저 처리하고 동기화가 실패하면 수집을 요청하지 않는다',async()=>{
  const original=fake();let remote=clone(original);
  const h=setup(original,async(url,options)=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json'))return priceReply(150);
    if(options.method==='PUT'){remote=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64').toString());return json({content:{sha:'new-sha'}});}
    return contents(remote);
  });
  connect(h.storage);h.storage.set(BASE,JSON.stringify(original));h.store.doc.allocation.groups[0].items[0].ticker='AAA';h.store.saveSection('allocation');
  const fetch=h.context.fetch;h.context.fetch=async(url,options)=>{
    if(url.endsWith('/issues'))assert.equal(remote.allocation.groups[0].items[0].ticker,'AAA');
    return fetch(url,options);
  };
  await h.store.refreshPrices();assert.equal(h.collection.dispatches.length,1);assert.match(h.store.priceMessage,/시세 불러오기 완료/);
  const failed=setup(original,async()=>json({message:'failure'},500));connect(failed.storage);
  failed.store.saveSection('allocation');await failed.store.refreshPrices();assert.equal(failed.collection.dispatches.length,0);
  assert.match(failed.store.priceMessage,/먼저 자산 기록 동기화/);assert.equal(failed.store.priceRefreshing,false);
});

test('자산 수동 시세 조회 실패는 마지막 시세를 유지하고 다시 시도할 수 있다',async()=>{
  let reply=()=>new Response('',{status:500});
  const {store,storage}=setup(fake(),async()=>reply());connect(storage);store.acceptPrices(store.config(),quotes(100),'"cached"');
  const cached=storage.get('etf-planner-assets-prices'),original=storage.get(KEY);
  for(const failed of [()=>new Response('',{status:500}),()=>new Response('broken JSON'),()=>json({stocks:[]}),()=>{throw new TypeError('Failed to fetch');}]){
    reply=failed;await store.refreshPrices();assert.deepEqual(priceFileCache(storage.get('etf-planner-assets-prices')),priceFileCache(cached));assert.equal(store.prices.stocks.AAA.close,100);
    assert.match(store.priceMessage,/시세 확인 실패/);assert.equal(store.priceRefreshing,false);assert.equal(storage.get(KEY),original);
  }
  reply=()=>priceReply(150);await store.refreshPrices();assert.equal(store.prices.stocks.AAA.close,150);assert.match(store.priceMessage,/시세 불러오기 완료/);
});

test('자산 시세 수집은 연결 전 요청하지 않고 수집 결과가 없으면 마지막 시세를 유지한다',async()=>{
  let requests=0;const {store,storage}=setup(fake(),async()=>{requests++;return new Response('',{status:404});});
  await store.refreshPrices();assert.equal(requests,0);assert.match(store.priceMessage,/연결해 주세요/);
  connect(storage);store.acceptPrices(store.config(),quotes(100));const cached=storage.get('etf-planner-assets-prices');await store.refreshPrices();
  assert.equal(requests,60);assert.equal(store.prices.stocks.AAA.close,100);assert.deepEqual(priceFileCache(storage.get('etf-planner-assets-prices')),priceFileCache(cached));
  const issued=JSON.parse(storage.get('etf-planner-assets-prices')).futuresIssued;
  assert.deepEqual(issued.pending,[]);assert.equal(Object.hasOwn(issued,'uncertain'),false);
  assert.match(store.priceMessage,/수집 완료를 아직 확인하지 못했습니다/);assert.doesNotMatch(store.priceMessage,/불러오기 완료/);assert.equal(store.priceRefreshing,false);
});

test('자산 시세 수동 조회 중 중복 클릭과 자동 동기화는 요청을 겹치지 않는다',async()=>{
  let release,requests=0;const {store,storage}=setup(fake(),async()=>{requests++;await new Promise(resolve=>release=resolve);return priceReply(150);});connect(storage);
  const work=store.refreshPrices();assert.equal(store.priceRefreshing,true);assert.match(store.priceMessage,/수집/);
  await waitFor(()=>release);
  await store.refreshPrices();await store.sync();assert.equal(requests,1);assert.equal(store.status.again,true);
  release();await work;assert.equal(store.priceRefreshing,false);assert.equal(store.status.state,'pending');
  let finish;const syncing=setup(fake(),async()=>{await new Promise(resolve=>finish=resolve);return json({private:false});});connect(syncing.storage);
  const syncWork=syncing.store.sync();assert.equal(syncing.store.status.busy,true);
  await syncing.store.refreshPrices();assert.equal(syncing.store.priceRefreshing,false,'기록 동기화 중에는 시세 단독 조회를 시작하지 않는다');finish();await syncWork;
});

test('자산 수동 시세 조회 중 연결을 바꾸면 이전 시세·404·오류 응답은 적용하지 않는다',async()=>{
  for(const reply of [()=>priceReply(150),()=>new Response('',{status:404}),()=>new Response('',{status:500})]){
    let release;const {store,storage}=setup(fake(),async()=>{await new Promise(resolve=>release=resolve);return reply();});connect(storage);
    store.acceptPrices(store.config(),quotes(100),'"cached"');const cached=storage.get('etf-planner-assets-prices'),work=store.refreshPrices();
    for(let i=0;i<100&&!release;i++)await Promise.resolve(); // 즉시수집은 Issues 요청·상태 확인 뒤 시세 파일을 읽으므로 응답 대기 함수가 생길 때까지 기다린다(생기면 바로 멈춤).
    storage.set('etf-planner-github-token','different-fake-token');release();await work;
    assert.deepEqual(priceFileCache(storage.get('etf-planner-assets-prices')),priceFileCache(cached));assert.equal(store.prices.stocks.AAA.close,100);
    assert.match(store.priceMessage,/연결 설정이 바뀌었습니다/);assert.equal(store.priceRefreshing,false);
  }
});

test('storage 알림을 놓친 페이지의 자산 동기화도 다른 페이지 체결·보유량을 합친 뒤 올려 저장소를 되돌리지 않는다',async()=>{
  const original=fake();original.allocation.groups[0].items[0].shares=900;
  let remote=clone(original),version=1;
  const server=async(url,options={})=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json'))return new Response(null,{status:404});
    if(!url.endsWith('/contents/etf-planner-assets.json'))throw Error('unexpected network call');
    if(options.method==='PUT'){const body=JSON.parse(options.body);if(body.sha!==`v${version}`)return json({message:'conflict'},409);remote=JSON.parse(Buffer.from(body.content,'base64').toString());version++;return json({content:{sha:`v${version}`}});}
    return json({sha:`v${version}`,encoding:'base64',content:Buffer.from(JSON.stringify(remote)).toString('base64')});
  };
  const stale=setup(original,server);connect(stale.storage);stale.storage.set(BASE,JSON.stringify(original));
  const other=setup(null,server,stale.storage);await stale.store.sync();await other.store.sync();
  other.store.doc.allocation.groups[0].items[0].shares=918;other.store.saveSection('allocation');await other.store.sync(); // stale은 알림을 받지 못함
  assert.equal(remote.allocation.groups[0].items[0].shares,918);
  await stale.store.sync();
  assert.equal(remote.allocation.groups[0].items[0].shares,918,'옛 화면의 동기화가 저장소 보유량을 되돌리지 않는다');
  assert.equal(stale.store.doc.allocation.groups[0].items[0].shares,918);
  assert.equal(stale.store.recovery().length,0,'다른 페이지만 바꾼 기록은 충돌로 보관하지 않는다');
});

function assetLeaveHarness({base=true,remote=fake()}={}){
  const server={doc:clone(remote),version:1,prices:0,puts:[],hold:null,fail:false,onPut:null,keepalives:[],failPut:false,holdPut:null};
  const h=setup(fake(),async(url,options={})=>{
    if(url.endsWith('/repos/example/private-data'))return json({private:true});
    if(url.endsWith('/contents/etf-planner-prices.json')){server.prices++;return new Response(null,{status:404});}
    assert.ok(url.endsWith('/contents/etf-planner-assets.json'));
    if(server.hold){const hold=server.hold;server.hold=null;await hold();}
    if(server.fail)return json({message:'synthetic failure'},500);
    if(options.method==='PUT'){
      const body=JSON.parse(options.body);server.puts.push(body);server.keepalives.push(options.keepalive);
      if(server.onPut){const hook=server.onPut;server.onPut=null;hook();}
      if(server.holdPut){const hold=server.holdPut;server.holdPut=null;if(await hold())return json({message:'synthetic failure'},503);}
      if(server.failPut)return json({message:"synthetic failure"},503);
      if(body.sha!==`sha-${server.version}`)return json({message:'conflict'},409);
      server.doc=JSON.parse(Buffer.from(body.content,'base64').toString());server.version++;
      return json({content:{sha:`sha-${server.version}`}});
    }
    return json({sha:`sha-${server.version}`,encoding:'base64',content:Buffer.from(JSON.stringify(server.doc)).toString('base64')});
  });
  connect(h.storage);if(base)h.storage.set(BASE,JSON.stringify(fake()));
  return {h,server,handler:h.leave[0]};
}

test('공유 자산 저장자는 한 번 등록하고 이동 때 시세를 생략해 기존 SHA 쓰기로 대기를 올린다',async()=>{
  const {h,server,handler}=assetLeaveHarness();await h.store.sync();
  assert.equal(h.leave.length,1);assert.equal(handler.pending(),false);
  h.store.doc.allocation.groups[0].items[0].target=20;h.store.saveSection('allocation');
  assert.equal(handler.pending(),true);const prices=server.prices;
  await handler.flush();assert.equal(server.prices,prices);assert.equal(server.puts.length,1);
  assert.equal(server.puts[0].sha,'sha-1');assert.equal(server.doc.allocation.groups[0].items[0].target,20);
  assert.equal(handler.pending(),false);assert.deepEqual(JSON.parse(h.storage.get(BASE)),server.doc);
});

test('공유 자산 flush는 진행 중 동기화를 기다리고 중복 업로드하지 않는다',async()=>{
  const {h,server,handler}=assetLeaveHarness();await h.store.sync();
  h.store.doc.allocation.groups[0].items[0].target=20;h.store.saveSection('allocation');
  let release;server.hold=()=>new Promise(resolve=>release=resolve);
  const work=h.store.sync();await waitFor(()=>release);assert.equal(handler.pending(),true);
  let finished=false;const leaving=handler.flush().then(()=>finished=true);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);
  release();await work;await leaving;assert.equal(server.puts.length,1);assert.equal(handler.pending(),false);
});

test('공유 자산 이동 중 SHA가 달라지면 기존 재읽기·병합을 거쳐 다른 구역과 함께 올린다',async()=>{
  const {h,server,handler}=assetLeaveHarness();await h.store.sync();
  h.store.doc.allocation.groups[0].items[0].target=20;h.store.saveSection('allocation');
  server.onPut=()=>{server.doc.ledger={savedAt:'2026-01-02',years:[{year:2026,accounts:[],months:[{m:1,pnl:100}]}]};server.version++;};
  await handler.flush();assert.equal(server.puts.length,2);
  assert.equal(server.puts[0].sha,'sha-1');assert.equal(server.puts[1].sha,'sha-2');
  assert.equal(server.doc.allocation.groups[0].items[0].target,20);assert.equal(server.doc.ledger.years[0].months[0].pnl,100);
});

test('공유 자산의 선택 대기·오류는 미반영 상태를 보존하면서 진행 중 표시는 해제한다',async()=>{
  const different=fake();different.allocation.groups[0].items[0].target=30;
  const choice=assetLeaveHarness({base:false,remote:different});await choice.h.store.sync();
  choice.h.store.doc.allocation.groups[0].items[0].target=20;choice.h.store.saveSection('allocation');
  assert.equal(choice.h.store.status.choice,true);assert.ok(choice.h.store.status.timer);
  assert.equal(choice.handler.dirty(),false);assert.equal(choice.handler.syncing(),false);await choice.handler.flush();assert.equal(choice.server.puts.length,0);
  const failed=assetLeaveHarness();await failed.h.store.sync();
  let release;failed.server.fail=true;failed.server.hold=()=>new Promise(resolve=>release=resolve);
  const work=failed.h.store.sync();await waitFor(()=>release);
  let finished=false;const leaving=failed.handler.flush().then(()=>finished=true);
  failed.h.store.doc.allocation.groups[0].items[0].target=20;failed.h.store.saveSection('allocation');
  assert.equal(finished,false);release();await work;await leaving;
  assert.equal(failed.h.store.status.state,'error');assert.ok(failed.h.store.status.timer);
  assert.equal(failed.handler.dirty(),false);assert.equal(failed.handler.syncing(),false);assert.equal(failed.server.puts.length,0);
});

test('완료 평단과 원장은 동기화 SHA 재시도·다시 읽기에서 함께 유지되며 정정으로 지운 점은 돌아오지 않는다',async()=>{
  const {h,server,handler}=assetLeaveHarness();await h.store.sync();
  const it=()=>h.store.doc.allocation.groups[0].items[0];
  const key='buy:a:snapshot';
  const at='2026-12-07T15:00:00.000Z',completionSnapshot=[at,[['a','TEST','USD',2,100]]];
  it().shares=2;it().averagePrice=100;
  it().buyPlan={stages:[{id:'snapshot',done:true,price:100,shares:2,completionSnapshot}]};
  h.store.doc.allocation.trades={[key]:{at,qty:2,price:100,items:[{id:'a',shares:2,execPrice:100}]}};
  assert.equal(h.store.saveSection('allocation'),true);
  server.onPut=()=>{server.doc.ledger={years:[]};server.version++;};
  await handler.flush();
  assert.equal(server.puts.length,2);
  const plan=()=>server.doc.allocation.groups[0].items[0].buyPlan;
  assert.deepEqual(plan().stages[0].completionSnapshot,completionSnapshot);
  assert.equal(server.doc.allocation.trades[key].at,at);
  const reload=setup(null,null,h.storage);
  assert.deepEqual(clone(reload.store.doc.allocation.groups[0].items[0].buyPlan),plan());
  const corrected=it().buyPlan.stages[0];corrected.execPrice=95;
  delete corrected.completionSnapshot;
  h.store.doc.allocation.trades[key].items[0].execPrice=95;
  assert.equal(h.store.saveSection('allocation'),true);
  server.onPut=()=>{server.doc.allocation.groups[0].items[0].buyPlan.stages[0].note='다른 기기 메모';server.version++;};
  await handler.flush();
  assert.equal(server.puts.length,4);
  assert.equal(plan().stages[0].execPrice,95);
  assert.equal(plan().stages[0].note,'다른 기기 메모');
  assert.equal(plan().stages[0].completionSnapshot,undefined);
  assert.equal(server.doc.allocation.trades[key].items[0].execPrice,95);
});

test('실측 삭제의 실제 자산 병합: 같은 완료점은 복구하지 않고 새 완료와 취소를 구분한다',()=>{
  const h=setup(),ctx=vm.createContext(h.context);
  const at='2026-12-09T15:00:00.000Z',fresh='2026-12-11T15:00:00.000Z',photo=[at,[['a','TEST','USD',2,100]]],
    marker=[at,[['a','TEST','USD',null,null]]],newPhoto=[fresh,[['a','TEST','USD',2,99]]];
  const make=(snapshot,done=true)=>{
    const doc=fake(),i=doc.allocation.groups[0].items[0];
    Object.assign(i,{ticker:'TEST',shares:2,averagePrice:100});
    i.buyPlan={stages:[{id:'snapshot',done,price:100,shares:2,...(snapshot?{completionSnapshot:snapshot}:{})}]};
    return clone(doc);
  };
  const stage=doc=>doc.allocation.groups[0].items[0].buyPlan.stages[0];
  const check=(left,right,base,expected)=>{
    const before=JSON.stringify([left,right,base]);
    Object.assign(ctx,{left,right,base});
    const result=vm.runInContext('purchaseHistory.merge(left,right,base).doc',ctx);
    assert.equal(JSON.stringify([left,right,base]),before,'병합 중 원본 불변');
    vm.runInContext('externalData.assets(purchaseHistory.merge(left,right,base).doc)',ctx);
    assert.deepEqual(clone(stage(result)).completionSnapshot,expected);
  };
  const stale=make(photo);stale.allocation.groups[0].items[0].buyPlan.note='다른 기기 메모';
  check(make(marker),stale,make(photo),undefined);
  const staleEdited=make([at,[['a','TEST','USD',2,101]]]);
  staleEdited.allocation.savedAt='2026-12-12';
  assert.equal(stage(vm.runInContext('mergeAssets(staleEdited, invalid, original).doc',
    Object.assign(ctx,{staleEdited,invalid:make(marker),original:make(photo)}))).completionSnapshot[1][0][4],101,'일반 병합만 하면 같은 시각의 과거값이 살아남음');
  check(staleEdited,make(marker),make(photo),undefined);
  check(stale,make(marker),make(photo),undefined);
  check(make(),make(marker),make(photo),undefined);
  // 원장 없이는 실측을 보존하지 않는다.
  check(make(marker),make(newPhoto),make(marker),undefined);
  // 늦게 저장한 무효화가 구역 충돌을 이기더라도, 다른 기기에서 취소 후
  // 재완료한 원장까지 채택됐다면 해당 시각의 새 스냅샷과 함께 읽는다.
  const trade=(snap,savedAt,tradeAt)=>{
    const doc=make(snap);
    Object.assign(doc.allocation,{savedAt,trades:{'buy:a:snapshot':{at:tradeAt,qty:2,price:100,currency:'USD',
      items:[{id:'a',shares:2,execPrice:100,avgFresh:true}]}}});
    return doc;
  };
  const first='2026-12-04T15:00:00.000Z',originalTrade=trade(photo,at,first),
    invalidatedLater=trade(marker,'2026-12-12T15:00:00.000Z',first),completedAgain=trade(newPhoto,fresh,fresh);
  check(invalidatedLater,completedAgain,originalTrade,newPhoto);
  check(completedAgain,invalidatedLater,originalTrade,newPhoto);
  check(invalidatedLater,trade(newPhoto,fresh,first),originalTrade,undefined);
  const staleRestored=trade(photo,'2026-12-12T15:00:00.000Z',first),invalidatedBase=trade(marker,at,first);
  check(staleRestored,completedAgain,invalidatedBase,newPhoto);
  check(completedAgain,staleRestored,invalidatedBase,newPhoto);
  check(staleRestored,trade(newPhoto,fresh,first),invalidatedBase,undefined);
  check(make(marker),make(undefined,false),make(marker),undefined);
});

test('일반 병합이 이미 고른 재완료도 새 원장·회차·보유 대조를 우회하지 않는다',()=>{
  const ctx=vm.createContext(setup().context);
  const oldAt='2026-12-09T15:00:00.000Z',newAt='2026-12-11T15:00:00.000Z',
    firstAt='2026-12-04T15:00:00.000Z',marker=[oldAt,[['a','TEST','USD',null,null]]],
    photo=[newAt,[['a','TEST','USD',2,99]]],key='buy:a:s';
  const picked=doc=>doc.allocation.groups[0].items[0];
  const snap=doc=>picked(doc).buyPlan.stages[0].completionSnapshot;
  function make(snapshot,at,shares,averagePrice,savedAt){
    const doc=fake(),a=doc.allocation,i=picked(doc);
    Object.assign(i,{ticker:'TEST',shares,averagePrice,buyPlan:{currency:'USD',stages:[
      {id:'s',done:true,price:100,shares:2,plannedShares:2,actual:20,completionSnapshot:snapshot}
    ]}});
    Object.assign(a,{savedAt,trades:{[key]:{at,qty:2,price:100,items:[{id:'a',shares:2,execPrice:100}]}}});
    return clone(doc);
  }
  for(const mode of ['holding','old-ledger','local-time','invalid-day','offset','valid']){
    const prior=mode==='invalid-day'?['2026-02-27T15:00:00.000Z',marker[1]]:marker;
    const first=mode==='invalid-day'?'2026-02-25T15:00:00.000Z':firstAt;
    const base=make(prior,first,2,99,prior[0]);
    const old=make(prior,first,mode==='holding'?3:2,mode==='holding'?110:99,'2026-12-12T15:00:00.000Z');
    const time=mode==='old-ledger'?firstAt:mode==='local-time'?'2026-12-09T16:00:00':
      mode==='invalid-day'?'2026-02-30T16:00:00Z':mode==='offset'?'2026-12-12T00:00:00+09:00':newAt;
    const fresh=make(photo,time,2,99,newAt);
    for(const [local,remote] of [[old,fresh],[fresh,old]]){
      Object.assign(ctx,{local,remote,base});
      const raw=vm.runInContext('externalData.assets(mergeAssets(local,remote,base).doc)',ctx);
      assert.deepEqual(clone(snap(raw)),photo,'일반 병합 단계에서는 새 스냅샷을 고른다');
      assert.equal(raw.allocation.trades[key].at,time);
      if(mode==='holding')assert.deepEqual([picked(raw).shares,picked(raw).averagePrice],[3,110]);
      const before=JSON.stringify([local,remote,base]);
      const merged=vm.runInContext('externalData.assets(purchaseHistory.merge(local,remote,base).doc)',ctx);
      assert.equal(JSON.stringify([local,remote,base]),before,'원래 기기 자료와 공통 기준은 그대로');
      if(mode==='valid'||mode==='offset')assert.deepEqual(clone(snap(merged)),photo);
      else assert.equal(snap(merged),undefined,mode+': 검증되지 않은 실측을 삭제');
    }
  }
  // 서로 다른 실측의 시각과 원장이 똑같으면, 병합 보유가 $99 쪽과
  // 일치해도 그 쪽의 사진을 과거 사실로 확정하지 않는다.
  const tiedBase=make(marker,firstAt,2,100,oldAt);
  const tiedLeft=make(photo,newAt,2,99,'2026-12-12T15:00:00.000Z');
  const tiedRight=make([newAt,[['a','TEST','USD',2,98]]],newAt,2,98,newAt);
  for(const [local,remote] of [[tiedLeft,tiedRight],[tiedRight,tiedLeft]]){
    Object.assign(ctx,{local,remote,base:tiedBase});
    const merged=vm.runInContext('externalData.assets(purchaseHistory.merge(local,remote,base).doc)',ctx);
    assert.equal(picked(merged).averagePrice,99);
    assert.equal(snap(merged),undefined,'실측 충돌은 채택 보유만으로 풀지 않음');
  }
  for(const [at,visible,editedAt=at] of [
    ['2026-12-11T16:00:00',false],['2026-12-11T16:00:00Z',true],['2026-12-11T16:00:00+09:00',false],
    ['2026-12-11T16:00:00Z',false,'2026-12-11T14:00:00Z'],
    ['2026-12-11T14:00:00Z',false,'2026-12-11T16:00:00Z']
  ]){
    const base=make(marker,firstAt,2,99,oldAt),left=clone(base),right=make(photo,newAt,2,99,newAt);
    for(const [i,d] of [base,left,right].entries()){
      picked(d).buyPlan.stages.push({id:'other',done:true,price:100,shares:1,plannedShares:1,actual:10,...(i===1?{execPrice:101}:{})});
      d.allocation.trades['buy:a:other']={at:i===1?editedAt:at,qty:1,price:100,items:[{id:'a',shares:1}]};
    }
    Object.assign(ctx,{local:left,remote:right,base});
    const merged=vm.runInContext('externalData.assets(purchaseHistory.merge(local,remote,base).doc)',ctx);
    assert.equal(merged.allocation.trades[key].at,newAt);
    assert.equal(picked(merged).buyPlan.stages[1].execPrice,101);
    assert.equal(merged.allocation.trades['buy:a:other'].at,editedAt);
    assert.deepEqual(structuredClone(snap(merged)),visible?photo:undefined,at);
  }
});

test('잔량을 늘린 원장도 시각이 바뀌거나 불명이면 정정 전후 영향을 검사한다',()=>{
  const ctx=vm.createContext(setup().context);
  const old='2026-12-09T15:00:00.000Z',at='2026-12-11T15:00:00.000Z',
    after='2026-12-11T16:00:00Z',before='2026-12-11T14:00:00Z',
    marker=[old,[['a','TEST','USD',null,null]]],photo=[at,[['a','TEST','USD',2,99]]],
    key='buy:a:s',other='buy:a:other';
  const item=d=>d.allocation.groups[0].items[0],stages=d=>item(d).buyPlan.stages;
  const trade=(at,qty,execPrice=100)=>({at,qty,price:100,items:[{id:'a',shares:qty,execPrice}]});
  for(const [from,to,ok,execPrice=100] of [[before,before,false,110],[before,before,true],[after,before,false],[before,after,false],[after,'2026-12-11T16:00:00',false],
    ['2026-12-11T16:00:00','2026-12-11T16:00:00',false],[after,undefined,false],
    [after,after,true],[after,'2026-12-12T01:00:00+09:00',true],
    [after,'2026-12-11T16:30:00Z',true]]){
    const base=fake(),a=base.allocation;
    Object.assign(item(base),{ticker:'TEST',shares:2,averagePrice:99,buyPlan:{currency:'USD',stages:[
      {id:'s',done:true,price:100,shares:2,plannedShares:2,actual:20,completionSnapshot:marker},
      {id:'other',partial:true,price:100,shares:1,plannedShares:2,actual:10}
    ]}});
    Object.assign(a,{savedAt:old,trades:{[key]:trade(old,2),[other]:trade(from,1)}});
    const changed=clone(base),fresh=clone(base);
    Object.assign(stages(changed)[1],{done:true,shares:2,actual:20});delete stages(changed)[1].partial;
    changed.allocation.trades[other]=trade(to,2,execPrice);
    changed.allocation.savedAt='2026-12-12T15:00:00.000Z';
    fresh.allocation.savedAt=at;
    fresh.allocation.trades[key]=trade(at,2);
    stages(fresh)[0].completionSnapshot=photo;
    for(const [local,remote] of [[changed,fresh],[fresh,changed]]){
      const saved=JSON.stringify([local,remote,base]);
      Object.assign(ctx,{local,remote,base});
      const raw=vm.runInContext('externalData.assets(mergeAssets(local,remote,base).doc)',ctx);
      assert.deepEqual(clone(stages(raw)[0].completionSnapshot),photo);
      assert.deepEqual([raw.allocation.trades[key].at,raw.allocation.trades[other].at,stages(raw)[1].shares],[at,to,2]);
      const merged=vm.runInContext('externalData.assets(purchaseHistory.merge(local,remote,base).doc)',ctx);
      assert.deepEqual(structuredClone(stages(merged)[0].completionSnapshot),ok?photo:undefined,`${from} → ${to}`);
      assert.equal(JSON.stringify([local,remote,base]),saved);
    }
  }
});

test('동일 절대시각의 오프셋 표기만 달라도 같은 재완료 실측 충돌로 판정한다',()=>{
  const h=setup(),ctx=vm.createContext(h.context),key='buy:a:s';
  const utc='2026-12-11T15:00:00.000Z',offset='2026-12-12T00:00:00+09:00',old='2026-12-09T15:00:00.000Z';
  const item=d=>d.allocation.groups[0].items[0],fill=d=>item(d).buyPlan.stages[0];
  const make=(at,avg,stamp,photo=true)=>{
    const d=fake();
    Object.assign(item(d),{ticker:'TEST',shares:2,averagePrice:avg,buyPlan:{currency:'USD',stages:[
      {id:'s',done:true,shares:2,plannedShares:2,price:100,actual:20,
        ...(photo?{completionSnapshot:[utc,[['a','TEST','USD',2,avg]]]}:{})}
    ]}});
    Object.assign(d.allocation,{savedAt:stamp,trades:{[key]:{at,qty:2,price:100,items:[{id:'a',shares:2,execPrice:100}]}}});
    return d;
  };
  const base=make(old,100,old,false);
  base.allocation.trades[key].items[0].execPrice=95;
  for(const [rightAt,rightPrice,rightAvg,shown,reorder] of [
    [utc,100,98,false],[offset,100,98,false],[offset,100,98,false,true],[offset,100,99,true],
    ['2026-12-12T00:00:00.0000+09:00',100,98,false],['2026-12-12T00:00:00.0001+09:00',100,98,true],
    ['2026-12-11T15:00:00.001Z',100,98,true],[offset,101,98,true]
  ]){
    const left=make(utc,99,'2026-12-13T15:00:00.000Z'),right=make(rightAt,rightAvg,utc);
    right.allocation.trades[key].items[0].execPrice=rightPrice;
    if(reorder){
      const reversed=o=>Object.fromEntries(Object.entries(o).reverse());
      right.allocation.trades[key]=reversed(right.allocation.trades[key]);
      right.allocation.trades[key].items[0]=reversed(right.allocation.trades[key].items[0]);
    }
    for(const [l,r] of [[left,right],[right,left]]){
      const original=JSON.stringify([l,r,base]);
      Object.assign(ctx,{l,r,base});
      const raw=vm.runInContext('externalData.assets(mergeAssets(l,r,base).doc)',ctx);
      assert.equal(raw.allocation.trades[key].at,utc);
      assert.equal(raw.allocation.trades[key].items[0].execPrice,100);
      assert.equal(item(raw).averagePrice,99);
      const result=vm.runInContext('externalData.assets(purchaseHistory.merge(l,r,base).doc)',ctx);
      assert.equal(JSON.stringify([l,r,base]),original);
      assert.equal(result.allocation.trades[key].at,utc,'저장 시각 표현은 변경하지 않음');
      assert.deepEqual(structuredClone(fill(result).completionSnapshot),shown?clone(fill(left).completionSnapshot):undefined,
        `${rightAt}/${rightPrice}/${rightAvg}`);
    }
  }
});

test('자산 파일 새로 읽기는 근월물 선택용 시세·거래소 달력을 읽기 전용으로 보존',()=>{
  const h=setup(fake());
  const repo='example/personal-records',token='test-data-token';
  h.storage.set('etf-planner-data-repo',repo);
  h.storage.set('etf-planner-github-token',token);
  const day='2026-12-04';
  const good={kind:'달러선물',asOf:day,close:1450,ma:{'25일선':1400},stale:true,daily:[[day,1,2,3]]};
  h.store.acceptPrices({repo,token},{stocks:{},updatedAt:day+'T08:00:00Z',
    futures:{'202612':good,'202701':{...good,close:0},'202702':{...good,kind:'현물환율'}},usdFuturesCalendar:{days:{[day]:false}}},'a');
  const value=JSON.parse(h.storage.get('etf-planner-assets-prices'));
  assert.deepEqual(value.futures,{'202612':{kind:'달러선물',asOf:day,close:1450,ma:{},stale:true}});
  assert.deepEqual(value.usdFuturesCalendar,{days:{[day]:false}});
  assert.equal(h.storage.has('etf-exit-planner-standalone-v1'),false);
  assert.equal(h.storage.has('etf-planner-prices'),false);
});

const futureReadRepo='example/private-data', futureReadDay='2026-12-10', futureReadMonth='202612';
const futureFile=(months=[futureReadMonth,'202701'],updatedAt=futureReadDay+'T03:00:00Z')=>({
  updatedAt,stocks:{},futures:Object.fromEntries(months.map(month=>[month,{kind:'달러선물',close:1300,asOf:futureReadDay,ma:{}}])),
});
const futureCacheKey='etf-planner-assets-prices', plannerCacheKey='etf-planner-prices';
function seedFutureRead(h){
  connect(h.storage);
  const file=futureFile();
  h.storage.set(plannerCacheKey,JSON.stringify({...file,marginCalendarRepo:futureReadRepo,etag:'"old"'}));
  h.store.acceptPrices(h.store.config(),file,'"old"');
}
const projectedFutureRead=h=>vm.runInContext(
  "futuresMarginPriceSource(JSON.parse(localStorage.getItem('etf-planner-prices')),assetStore.futuresPriceCache??assetStore.prices,assetStore.priceRepo)",h.context);
function futureReadReply(mode){
  if(typeof mode==='number')return new Response(null,{status:mode});
  return new Response(JSON.stringify(mode),{headers:{ETag:'"response"'}});
}
test('실제 자산 자동 동기화는 같은 수집 시각의 파일 교체와 404를 실패·304·미조회와 구분한다',async()=>{
  const original=fake();
  for(const [which,reply,hasMonth] of [
    ['same timestamp',futureFile(['202701']),false],['404',404,false],
    ['304',304,true],['503',503,true],['older',futureFile(['202701'],'2026-12-09T03:00:00Z'),true],
  ]){
    const h=setup(original,async url=>url.endsWith('etf-planner-prices.json')?futureReadReply(reply):
      url.endsWith('etf-planner-assets.json')?contents(original):json({private:true}));
    seedFutureRead(h);h.storage.set(BASE,JSON.stringify(original));
    assert.ok(projectedFutureRead(h)?.futures[futureReadMonth],'미조회에서는 기존 시세 유지');
    const previous=h.storage.get(futureCacheKey),events=[];
    h.store.subscribe(type=>events.push(type));
    await h.store.sync();
    assert.equal(!!projectedFutureRead(h)?.futures[futureReadMonth],hasMonth,which);
    if(reply===304||reply===503){
      const {futuresPoll:confirmed,...unchanged}=priceFileCache(h.storage.get(futureCacheKey));
      const {futuresPoll:previousPoll,...previousFile}=priceFileCache(previous);
      assert.deepEqual(unchanged,previousFile);
      if(reply===304)assert.ok(confirmed>previousPoll);else assert.equal(confirmed,previousPoll);
      assert.ok(!events.includes('change'));
    }else if(!hasMonth){
      assert.ok(events.includes('change'));
      const reopened=setup(original,null,h.storage);
      assert.equal(!!projectedFutureRead(reopened)?.futures[futureReadMonth],false,'다시 열어도 이전 근월물 복구 금지');
    }
    if(reply===404)assert.equal(h.store.prices,null,'다른 자산 화면 시세 계약 유지');
  }
});

test('자산 수동 수집 응답도 같은 시각의 파일 교체를 반영하고 동일 ETag·동일 본문은 다시 그리지 않는다',async()=>{
  const replacement=futureFile(['202701']),h=setup(fake(),async()=>futureReadReply(replacement));
  seedFutureRead(h);
  await h.store.refreshPrices();
  assert.ok(!projectedFutureRead(h)?.futures[futureReadMonth]);
  assert.equal(h.collection.dispatches.length,1,'합성 수집 요청 경로');
  const events=[];h.store.subscribe(type=>events.push(type));
  await h.store.refreshPrices();
  assert.ok(!events.includes('change'));
  assert.ok(!projectedFutureRead(h)?.futures[futureReadMonth]);
});

test('자산 탭 요청이 엇갈려도 늦은 200·404가 나중 요청의 확인된 결과를 뒤집지 않는다',async()=>{
  for(const delayed of [200,404]){
    const original=fake(),remote=futureFile(delayed===200?['202701']:undefined);
    const answer=reply=>async url=>url.endsWith('etf-planner-prices.json')?reply():
      url.endsWith('etf-planner-assets.json')?contents(original):json({private:true});
    let release;
    const first=setup(original,answer(()=>new Promise(resolve=>{release=resolve;})));
    seedFutureRead(first);first.storage.set(BASE,JSON.stringify(original));
    const second=setup(original,answer(()=>futureReadReply(delayed===200?404:remote)),first.storage);
    const reading=first.store.sync();
    await waitFor(()=>release);
    await second.store.sync();
    const latest=first.storage.get(futureCacheKey);
    release(futureReadReply(delayed===200?futureFile():404));await reading;
    assert.equal(first.storage.get(futureCacheKey),latest,'늦게 끝난 옛 요청이 공용 캐시를 바꾸지 않음');
    assert.equal(!!projectedFutureRead(first)?.futures[futureReadMonth],delayed===404);
  }
});

test('저장소가 달라지면 다른 저장소의 시세와 404 기록을 섞지 않는다',()=>{
  const h=setup(fake());seedFutureRead(h);
  h.store.acceptPrices(h.store.config(),null);
  const repo='example/next-data';
  h.storage.set('etf-planner-data-repo',repo);
  h.storage.set(plannerCacheKey,JSON.stringify({...futureFile(),marginCalendarRepo:repo}));
  assert.ok(projectedFutureRead(h)?.futures[futureReadMonth],'이전 연결의 404는 새 연결을 가리지 않음');
  h.storage.set(plannerCacheKey,JSON.stringify({...futureFile(),marginCalendarRepo:futureReadRepo}));
  assert.equal(projectedFutureRead(h),null,'이전 연결의 플래너 시세도 사용하지 않음');
});

test('자산 즉시수집은 마지막 파일 요청 뒤 다른 탭이 확인한 404를 되돌리지 않는다',async()=>{
  const original=fake();
  let release,hold=true;
  const h=setup(original,async()=>hold?new Promise(resolve=>{release=resolve;}):futureReadReply(futureFile()));
  seedFutureRead(h);
  const pending=h.store.refreshPrices();await waitFor(()=>release);
  const peer=setup(original,async url=>url.endsWith('etf-planner-prices.json')?futureReadReply(404):
    url.endsWith('etf-planner-assets.json')?contents(original):json({private:true}),h.storage);
  await peer.store.sync();
  hold=false;release(futureReadReply(futureFile()));await pending;
  assert.equal(h.store.prices,null);
  assert.equal(projectedFutureRead(h),null);
  await h.store.refreshPrices();
  assert.ok(projectedFutureRead(h)?.futures[futureReadMonth],'404 이후 새로 읽은 정상 수집본 반영');
});

test('304의 조회 순서는 기기 시각이 뒤처진 새 탭에서도 다음 확인을 막지 않는다',async()=>{
  const original=fake(),h=setup(original,async url=>url.endsWith('etf-planner-prices.json')?futureReadReply(304):
    url.endsWith('etf-planner-assets.json')?contents(original):json({private:true}));
  seedFutureRead(h);h.storage.set(BASE,JSON.stringify(original));
  await h.store.sync();
  const confirmed=JSON.parse(h.storage.get(futureCacheKey));assert.ok(confirmed.futuresPoll>confirmed.futuresRead);
  const opened=setup(original,async url=>url.endsWith('etf-planner-prices.json')?futureReadReply(404):
    url.endsWith('etf-planner-assets.json')?contents(original):json({private:true}),h.storage);
  // 새 탭은 발행 순번의 메모리 상태를 공유하지 않는다. 벽시계가 뒤로 조정된 경우를 재현한다.
  opened.context.Date=class extends Date{static now(){return Math.floor(confirmed.futuresRead)-1000;}};
  await opened.store.sync();
  const missing=JSON.parse(h.storage.get(futureCacheKey));
  assert.equal(missing.futuresFileMissing,true);
  assert.ok(missing.futuresPoll>confirmed.futuresPoll);
});

test('304 확인 순서를 저장하지 못했더라도 페이지 복귀는 메모리의 더 최근 확인을 보존한다',async()=>{
  const original=fake();
  let status=200;
  const h=setup(original,async url=>url.endsWith('etf-planner-prices.json')?futureReadReply(status===200?futureFile():status):
    url.endsWith('etf-planner-assets.json')?contents(original):json({private:true}));
  h.store.start();seedFutureRead(h);h.storage.set(BASE,JSON.stringify(original));
  const old=JSON.parse(h.storage.get(futureCacheKey)),write=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(key,data)=>{if(key===futureCacheKey&&JSON.parse(data).futuresPoll!==old.futuresPoll)throw Error('가짜 저장 공간 부족');write(key,data);};
  status=304;await h.store.sync();
  const locallyConfirmed=h.store.futuresPriceCache.futuresPoll;
  assert.ok(locallyConfirmed>old.futuresPoll);
  assert.equal(JSON.parse(h.storage.get(futureCacheKey)).futuresPoll,old.futuresPoll);
  h.pageshow(true);
  assert.equal(h.store.futuresPriceCache.futuresPoll,locallyConfirmed);
  assert.ok(projectedFutureRead(h)?.futures[futureReadMonth]);
});

test('응답 ETag가 다르거나 통신 실패라면 확인 순서는 그대로다',async()=>{
  const original=fake();
  for(const failure of ['response-tag','network']){
    const h=setup(original,async(url,options)=>{
      if(!url.endsWith('etf-planner-prices.json'))return url.endsWith('etf-planner-assets.json')?contents(original):json({private:true});
      assert.equal(options.headers['If-None-Match'],'"old"');
      if(failure==='network')throw new TypeError('synthetic network failure');
      return new Response(null,{status:304,headers:{ETag:'"wrong"'}});
    });
    seedFutureRead(h);h.storage.set(BASE,JSON.stringify(original));
    const before=h.storage.get(futureCacheKey);
    await h.store.sync();
    assert.deepEqual(priceFileCache(h.storage.get(futureCacheKey)),priceFileCache(before));
  }
});

test('분할매수 가격 확인 삭제는 실제 3방향 동기화에서 메모·원장·완료점과 양방향으로 공존한다',()=>{
  const h=setup(),ctx=vm.createContext(h.context);
  for(const manual of [false,true]){
    const base=fake(),a=base.allocation,it=a.groups[0].items[0];
    const at='2026-12-09T15:00:00Z',photo=[at,[['a','TEST','KRW',2,10000]]],
      record={price:10000,execPrice:10000,shares:2,plannedShares:2,actual:2,execPending:true,completionSnapshot:photo};
    Object.assign(it,{ticker:'TEST',shares:2,averagePrice:10000});
    delete it.amount;
    it.buyPlan=manual?{stages:[{id:'s',done:true,...record}]}:{buys:{end:record}};
    const key=manual?'buy:a:s':'buy:a:end';
    a.trades={[key]:{at,price:10000,qty:2,value:2,items:[{id:'a',shares:2,execPrice:10000}]}};
    const item=doc=>doc.allocation.groups[0].items[0];
    const fill=doc=>manual?item(doc).buyPlan.stages[0]:item(doc).buyPlan.buys.end;
    const accepted=clone(base),other=clone(base);
    delete fill(accepted).execPending;
    item(other).buyPlan.note='별도 기기 메모';
    const original=JSON.stringify([base,accepted,other]);
    for(const [left,right] of [[accepted,other],[other,accepted]]){
      Object.assign(ctx,{left,right,base});
      for(const expr of ['mergeAssets(left,right,base)','purchaseHistory.merge(left,right,base)']){
        const m=vm.runInContext(expr,ctx);assert.equal(m.conflicts,0);
        assert.equal(Object.hasOwn(fill(m.doc),'execPending'),false);
        assert.equal(fill(m.doc).execPrice,record.execPrice);
        assert.deepEqual(clone(fill(m.doc).completionSnapshot),photo);
        assert.deepEqual(clone(m.doc.allocation.trades),a.trades);
        assert.equal(item(m.doc).buyPlan.note,'별도 기기 메모');
      }
    }
    assert.equal(JSON.stringify([base,accepted,other]),original);
  }
});

test('분할매수 가격 확인 백업 복원은 새 표시를 보존하고 옛 기록에 추가하지 않는다',()=>{
  for(const pending of [true,false]){
    const h=setup(fake()),incoming=fake(),item=incoming.allocation.groups[0].items[0];
    item.buyPlan={stages:[{id:'s',done:true,price:10000,shares:2,...(pending?{execPending:true}:{})}],
      buys:{end:{price:10000,shares:2,plannedShares:2,...(pending?{execPending:true}:{})}}};
    const before=JSON.stringify(incoming);
    h.store.restore(incoming);
    for(const value of [h.store.doc,JSON.parse(h.storage.get(KEY))]){
      const plan=value.allocation.groups[0].items[0].buyPlan;
      assert.equal(Object.hasOwn(plan.stages[0],'execPending'),pending);
      assert.equal(Object.hasOwn(plan.buys.end,'execPending'),pending);
    }
    assert.equal(JSON.stringify(incoming),before);
  }
});

test('숨김과 pagehide가 겹쳐도 자산은 시세 없이 keepalive PUT 한 번으로 보낸다',async()=>{
  const {h,server,handler}=assetLeaveHarness();h.store.start();await waitFor(()=>h.store.status.state==='done');
  h.store.doc.allocation.groups[0].items[0].target=42;h.store.saveSection('allocation');
  assert.equal(handler.pending(),true);assert.equal(handler.syncing(),false);
  const count=server.prices;
  h.context.document.hidden=true;
  const first=h.lifecycle('visibilitychange'),second=h.lifecycle('pagehide');
  assert.equal(h.store.status.timer,null);assert.equal(handler.syncing(),true);
  await Promise.all([first,second]);
  assert.deepEqual(server.keepalives,[true]);assert.equal(server.prices,count);
  assert.equal(server.doc.allocation.groups[0].items[0].target,42);assert.equal(handler.pending(),false);
});

test('오프라인에 남긴 자산 수정은 온라인 복귀 시 전송하고 연결 해제 시 대기를 지운다',async()=>{
  const {h,server,handler}=assetLeaveHarness();h.store.start();await waitFor(()=>h.store.status.state==='done');
  h.store.doc.allocation.groups[0].items[0].target=41;h.store.saveSection('allocation');
  h.context.navigator.onLine=false;h.lifecycle('offline');await h.lifecycle('pagehide');
  assert.equal(handler.dirty(),false);assert.equal(handler.syncing(),false);assert.equal(server.puts.length,0);
  const reloaded=setup(null,null,h.storage);
  assert.equal(reloaded.leave[0].dirty(),true,'미반영 표시는 탭을 다시 열어도 남는다');
  h.context.navigator.onLine=true;await h.lifecycle('online');
  assert.equal(server.doc.allocation.groups[0].items[0].target,41);assert.equal(handler.dirty(),false);
  h.store.doc.allocation.groups[0].items[0].target=43;h.store.saveSection('allocation');
  h.storage.delete('etf-planner-github-token');await h.store.refreshConfig();
  assert.equal(handler.dirty(),false);assert.equal(handler.syncing(),false);assert.equal(server.puts.length,1);
});


test('숨김 자산 전송이 503으로 끝나도 같은 변경을 pagehide에 재전송하지 않는다',async()=>{
  const {h,server}=assetLeaveHarness();h.store.start();await waitFor(()=>h.store.status.state==='done');
  h.store.doc.allocation.groups[0].items[0].target=49;h.store.saveSection('allocation');
  server.failPut=true;h.context.document.hidden=true;
  await h.lifecycle('visibilitychange');
  assert.equal(server.puts.length,1);assert.equal(h.store.status.state,'error');
  await h.lifecycle('pagehide');assert.equal(server.puts.length,1);
  server.failPut=false;await h.lifecycle('online');
  assert.equal(server.puts.length,2);assert.equal(server.doc.allocation.groups[0].items[0].target,49);
});

test('자산 화면은 503 응답 전에 온 온라인 복구를 기록하고 요청 종료 뒤 한 번 재전송한다',async()=>{
  const {h,server,handler}=assetLeaveHarness();h.store.start();await waitFor(()=>h.store.status.state==='done');
  let release;
  server.holdPut=()=>new Promise(resolve=>release=resolve);
  h.store.doc.allocation.groups[0].items[0].target=53;h.store.saveSection('allocation');
  h.context.document.hidden=true;
  const hidden=h.lifecycle('visibilitychange');await waitFor(()=>!!release);
  const closing=h.lifecycle('pagehide'),online1=h.lifecycle('online'),online2=h.lifecycle('online');
  assert.equal(server.puts.length,1);
  release(true);await Promise.all([hidden,closing,online1,online2]);
  assert.equal(server.puts.length,2);assert.deepEqual(server.keepalives,[true,true]);
  assert.equal(server.doc.allocation.groups[0].items[0].target,53);assert.equal(handler.pending(),false);
});

test('보이는 자산 조회 도중 숨기면 최초 충돌 선택은 화면 복귀까지 보류한다',async()=>{
  const other=fake();other.allocation.groups[0].items[0].target=64;
  const {h,server}=assetLeaveHarness({base:false,remote:other});
  let release;
  server.hold=()=>new Promise(resolve=>release=resolve);
  const first=h.store.sync();await waitFor(()=>!!release);
  h.context.document.hidden=true;release();await first;
  assert.equal(h.store.status.choice,false);
  assert.equal(server.puts.length,0);
  h.context.document.hidden=false;await h.store.sync();
  assert.equal(h.store.status.choice,true);
});

test('기기에 쓰지 못한 자산 값은 이탈에서 보호하고 대체값 원복이나 저장 성공 뒤에는 푼다',()=>{
  const h=setup(fake()),handler=h.leave[0],put=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(k,v)=>{if(k===KEY)throw Error('synthetic quota');return put(k,v);};
  h.store.doc.allocation.groups[0].items[0].target=77;
  assert.equal(h.store.saveSection('allocation'),false);
  assert.equal(handler.dirty(),true);assert.equal(handler.unpersisted(),true);assert.equal(handler.syncing(),false);
  assert.equal(h.store.doc.allocation.groups[0].items[0].target,77);
  h.context.localStorage.setItem=put;assert.equal(h.store.saveSection('allocation'),true);
  assert.equal(handler.unpersisted(),false);assert.equal(handler.dirty(),false);
  const candidate=clone(h.store.doc.allocation);candidate.groups[0].items[0].target=88;
  h.context.localStorage.setItem=(k,v)=>{if(k===KEY)throw Error('synthetic quota');return put(k,v);};
  assert.equal(h.store.saveSection('allocation',candidate),false);
  assert.equal(h.store.doc.allocation.groups[0].items[0].target,77);assert.equal(handler.unpersisted(),false);
});

test('할부 설정 입력은 change 전에도 보호하고 확정·원복한 값은 다시 묻지 않는다',()=>{
  const h=setup({...fake(),installments:{price:3500000,returnRate:3}}),handler=h.leave[0];
  vm.runInContext(fs.readFileSync(path.join(root,'js/money-input.js'),'utf8').split('document.addEventListener')[0],vm.createContext(h.context));
  const input={dataset:{installment:'price'},value:'3,500,000',validity:{badInput:false},defaultValue:'3,500,000'};
  let opened=true;
  h.context.document.querySelectorAll=selector=>{
    if(selector==='[data-asset-input-draft]')return [];
    assert.equal(selector,'#installment-settings-panel[open] input[data-installment]:not(:disabled)');
    return opened?[input]:[];
  };
  assert.equal(handler.dirty(),false);
  input.value='4700000';assert.equal(handler.dirty(),true);assert.equal(handler.unpersisted(),true);
  input.value='3500000';assert.equal(handler.dirty(),false,'쉼표 차이는 편집이 아니다');
  input.value='4,700,000';h.store.doc.installments.price=4700000;
  assert.equal(h.store.saveSection('installments'),true);
  assert.equal(handler.dirty(),false,'열린 창에서 defaultValue가 예전 값이어도 현재 기준이 맞으면 해제한다');
  input.value='5000000';opened=false;assert.equal(handler.dirty(),false,'이미 닫힌 편집창은 이탈을 막지 않는다');
});

test('기기 쓰기 실패 후 할부 값을 원복하면 저장 시각 차이만으로 경고하지 않는다',()=>{
  const initial={...fake(),installments:{price:3500000,returnRate:3,savedAt:'2026-12-01T00:00:00.000Z'}};
  const h=setup(initial),handler=h.leave[0];
  h.context.localStorage.setItem=()=>{throw Error('synthetic quota');};
  h.store.doc.installments.price=4700000;assert.equal(h.store.saveSection('installments'),false);
  assert.equal(handler.dirty(),true);
  h.store.doc.installments.price=3500000;assert.equal(h.store.saveSection('installments'),false);
  assert.notEqual(h.store.doc.installments.savedAt,initial.installments.savedAt);
  assert.equal(handler.dirty(),false);assert.equal(handler.unpersisted(),false);
});

test('실패한 할부 저장은 중첩 필드를 지웠다가 같은 값으로 복구해도 경고하지 않는다',()=>{
  const initial={...fake(),installments:{price:3500000,returnRate:3,years:3,methods:{once:{discountEnabled:true,discountRate:2,discountCap:50000}}}};
  const h=setup(initial), handler=h.leave[0];h.context.localStorage.setItem=()=>{throw Error('synthetic quota');};
  delete h.store.doc.installments.returnRate;delete h.store.doc.installments.methods.once.discountRate;
  assert.equal(h.store.saveSection('installments'),false);assert.equal(handler.dirty(),true);
  h.store.doc.installments.returnRate=3;h.store.doc.installments.methods.once.discountRate=2;
  assert.equal(h.store.saveSection('installments'),false);assert.equal(handler.dirty(),false);
  h.store.doc.installments.methods.once.discountRate=4;
  assert.equal(h.store.saveSection('installments'),false);assert.equal(handler.dirty(),true);
});

test('실패한 배분 메모와 저축 계획을 원복하면 구역 저장 시각만으로 경고하지 않는다',()=>{
  const initial={...fake(),savings:{savedAt:'2026-01-01',scenarios:[{id:'s',name:'처음'}],actual:[]}};
  initial.allocation.memo='처음';
  initial.allocation.groups[0].items[0].savedAt='2026-01-01T00:00:00.000Z';
  const h=setup(initial),handler=h.leave[0];
  h.context.localStorage.setItem=()=>{throw Error('synthetic quota');};
  for(const [section,target,key] of [
    ['allocation',()=>h.store.doc.allocation,'memo'],
    ['savings',()=>h.store.doc.savings.scenarios[0],'name']
  ]){
    target()[key]='바뀜';assert.equal(h.store.saveSection(section),false);
    assert.equal(handler.unpersisted(),true);
    target()[key]='처음';assert.equal(h.store.saveSection(section),false);
    assert.notEqual(h.store.doc[section].savedAt,initial[section].savedAt);
    assert.equal(handler.unpersisted(),false,section);assert.equal(handler.dirty(),false,section);
  }
  h.store.doc.allocation.groups[0].items[0].savedAt='2026-02-01T00:00:00.000Z';
  assert.equal(h.store.saveSection('allocation'),false);
  assert.equal(handler.dirty(),true,'구역 바로 아래가 아닌 기록 자체의 필드는 제외하지 않는다');
});

test('배분 합계 초안은 표시 단위가 아니라 저장할 기준 총자산으로 이탈을 판단한다',()=>{
  const initial=fake();initial.allocation.total=10009;
  const h=setup(initial),handler=h.leave[0];
  const input={value:'1억 9만원',setAttribute(){},validity:{valid:true}};
  h.context.document.querySelectorAll=selector=>selector==='[data-asset-input-draft]'?[input]:[];
  const readAssets=fs.readFileSync(path.join(root,'js/assets.js'),'utf8');
  const equalSource=readAssets.slice(readAssets.indexOf('function sameAllocationTotal('),readAssets.indexOf('function renderAlloc('));
  const equal=vm.runInContext(equalSource+'\nsameAllocationTotal',h.context);
  const parse=vm.runInContext('value=>{const n=parseAllocationTotal(value);return Number.isNaN(n)?n:plus(n);}',h.context);
  h.store.trackInputDraft(input,{parse,equal});
  for(const same of ['10009','100,090,000원','1.0009억','1억 9만']){input.value=same;assert.equal(handler.unpersisted(),false,same);}
  for(const change of ['100,090,001원','0','','잘못된 값']){input.value=change;assert.equal(handler.dirty(),true,change);}
  input.value='100090001원';h.store.trackInputDraft(input,{parse,equal});
  assert.equal(handler.dirty(),true,'재바인딩은 아직 확정하지 않은 값을 기준으로 삼지 않음');
  input.value='1억 9만원';assert.equal(handler.dirty(),false);
  input.value='0';h.store.doc.allocation.total=null;
  h.store.trackInputDraft(input,{parse,equal,reset:true});assert.equal(h.store.saveSection('allocation'),true);
  assert.equal(handler.dirty(),false);
  input.value='';assert.equal(handler.unpersisted(),false,'해제된 기준은 0과 빈칸이 같음');
});

test('할부의 앞선 쓰기가 끝나도 아직 change하지 않은 다른 입력은 저장됐다고 표시하지 않는다',async()=>{
  const h=setup({...fake(),installments:{price:100000,returnRate:3}});
  const read=f=>fs.readFileSync(path.join(root,f),'utf8');
  vm.runInContext(read('js/money-input.js').split('document.addEventListener')[0],h.context);
  const price={type:'text',dataset:{installment:'price'},value:'100,000'},rate={type:'text',dataset:{installment:'returnRate'},value:'3'};
  const handlers=new Map(),status={textContent:''};
  const dialog={open:true,querySelector:()=>status,addEventListener:(name,callback)=>handlers.set(name,callback),
    close(){this.open=false;}};
  h.context.document.querySelectorAll=selector=>selector.startsWith('#installment-settings-panel[open]')&&dialog.open?[price,rate]:[];
  h.context.el=()=>dialog;
  h.context.doc=h.store.doc;
  let release,fail=false;
  h.context.saveSection=section=>new Promise(resolve=>{release=()=>resolve(!fail&&h.store.saveSection(section));});
  const run=vm.runInContext(read('js/assets-installments.js')+'\n;({installmentEditorSession,updateInstallmentSaveLabel,installmentSaveLabel,saveInstallmentLocal,finishInstallmentEditor})',h.context);
  run.installmentEditorSession(dialog);run.updateInstallmentSaveLabel();
  const input=(el,value)=>{el.value=value;handlers.get('input')();};
  assert.equal(status.textContent,'이 기기에 저장됨');
  input(rate,'4');assert.match(status.textContent,/저장되지 않은 입력/);assert.equal(h.leave[0].unpersisted(),true);
  input(rate,'3.0');assert.equal(status.textContent,'이 기기에 저장됨');
  input(price,'120000');h.store.doc.installments.price=120000;
  const first=run.saveInstallmentLocal(),done=run.finishInstallmentEditor(dialog,{});
  assert.equal(status.textContent,'이 기기에 저장 중…');
  input(rate,'4');release();await first;await done;
  assert.equal(dialog.open,true);assert.equal(JSON.parse(h.storage.get(KEY)).installments.returnRate,3);
  assert.match(status.textContent,/저장되지 않은 입력/);
  input(rate,'3');assert.equal(status.textContent,'이 기기에 저장됨');
  input(rate,'4');h.store.doc.installments.returnRate=4;fail=true;
  const rejected=run.saveInstallmentLocal();release();await rejected;
  assert.equal(status.textContent,'이 기기에 저장하지 못했습니다');
  fail=false;
  const retry=run.finishInstallmentEditor(dialog,{});release();await retry;
  assert.equal(dialog.open,false);assert.equal(JSON.parse(h.storage.get(KEY)).installments.returnRate,4);
});

test('백업 권고는 실패 여부가 아니라 기기 기록과 다른 내용이 남아 있는지 따른다',()=>{
  const initial={...fake(),installments:{price:100000,returnRate:3}};
  const h=setup(initial),put=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(k,v)=>{if(k===KEY)throw Error('synthetic quota');return put(k,v);};
  const elements=new Map();
  h.context.el=id=>{
    if(!elements.has(id))elements.set(id,{});
    return elements.get(id);
  };
  const view=fs.readFileSync(path.join(root,'js/assets-start.js'),'utf8');
  h.context.testAssetStore=h.store;
  const draw=vm.runInContext('((assetStore)=>{const assetConfig=()=>assetStore.config();\n'+
    view.slice(view.indexOf('function setAssetSync(){'),view.indexOf('assetStore.subscribe('))+
    '\nreturn setAssetSync;})(testAssetStore)',h.context);
  const observed=[];h.store.subscribe(type=>{
    draw();if(type==='change')observed.push([h.store.localBackupNeeded,h.context.el('localSaveWarning').hidden]);
  });
  h.store.doc.installments.returnRate=8;assert.equal(h.store.saveSection('installments'),false);
  assert.equal(h.store.localBackupNeeded,true);
  h.store.doc.installments.returnRate=3;assert.equal(h.store.saveSection('installments'),false);
  assert.equal(h.store.localSaveFailed,true);
  assert.equal(h.store.localBackupNeeded,false);
  assert.equal(h.leave[0].unpersisted(),false);
  assert.equal(JSON.parse(h.storage.get(KEY)).installments.returnRate,3);
  assert.deepEqual(observed,[[true,false],[false,true]]);
  h.store.doc.allocation.memo='다른 미저장 변경';
  assert.equal(h.store.saveSection('allocation'),false);
  assert.equal(h.store.localBackupNeeded,true,'다른 구역에 저장 안 된 내용이 있으면 계속 권고');
});

test('월별 손익 원복은 저장 실패 상태를 유지하지만 저장 시각만 다르면 백업 권고와 이탈 보호를 해제한다',()=>{
  const initial=fake();
  initial.ledger.years=[{year:2026,accounts:[],months:[{m:1,total:120}]}];
  const h=setup(initial),handler=h.leave[0],put=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(k,v)=>{if(k===KEY)throw Error('synthetic quota');return put(k,v);};
  for(const [total,dirty] of [[130,true],[120,false],[0,true]]){
    h.store.doc.ledger.years[0].months[0].total=total;
    assert.equal(h.store.saveSection('ledger'),false);
    assert.notEqual(h.store.doc.ledger.savedAt,initial.ledger.savedAt);
    assert.equal(h.store.localSaveFailed,true);
    assert.equal(h.store.localBackupNeeded,dirty);
    assert.equal(handler.unpersisted(),dirty);
    assert.equal(handler.dirty(),dirty);
    assert.deepEqual(JSON.parse(h.storage.get(KEY)).ledger,initial.ledger);
  }
});

test('자산 원본 acceptPrices에서 화면 priceLine까지 휴장 완료 확인만 반영한다',()=>{
  const h=setup(),cfg={repo:'example/private-data',token:'fake-token'},at=Date.parse('2026-12-27T20:00:00+09:00');
  h.storage.set('etf-planner-data-repo',cfg.repo);h.storage.set('etf-planner-github-token',cfg.token);
  h.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',className:''});return nodes.get(id);};
  h.context.node=node;h.context.nf2=new Intl.NumberFormat('ko-KR');
  const head=fs.readFileSync(path.join(root,'js/assets-start.js'),'utf8').split('function setAssetSync()')[0];
  vm.runInNewContext('const el=node;let prices;'+head+'\nfunction paint(){prices=assetStore.prices;priceLine();}',h.context);
  const raw={updatedAt:'2026-12-24T21:40:40Z',stocks:{'360750':{kind:'국내',close:1},SPY:{kind:'해외',close:1}}};
  const status=node('priceRefreshStatus'),detail=node('assetPriceStatus');
  h.store.acceptPrices(cfg,raw,'old');h.context.paint();assert.equal(status.className,'late');
  const originalTime=status.textContent.replace(' · 수집 지연','');
  const stamp='2026-12-25T21:40:40+00:00';
  h.store.acceptPrices(cfg,{...raw,scheduledCollectionAt:stamp},'new');h.context.paint();
  assert.equal(status.className,'');assert.equal(status.textContent,originalTime);
  assert.equal(JSON.parse(h.storage.get('etf-planner-assets-prices')).scheduledCollectionAt,stamp);
  h.store.acceptPrices(cfg,raw,'older-manual',true,0,{manual:true});h.context.paint();
  assert.equal(status.className,'','늦게 읽은 수동 응답은 정기 완료 시각을 내리지 않음');
  h.store.futuresPriceCache.scheduledCollectionAt='2027-01-01T00:00:00+00:00';
  h.store.acceptPrices(cfg,{...raw,scheduledCollectionAt:stamp},'future-cache-manual',true,0,{manual:true});
  assert.equal(JSON.parse(h.storage.get('etf-planner-assets-prices')).scheduledCollectionAt,stamp,'수동 응답이 기기 캐시의 미래 완료 시각을 이어받지 않음');
  h.store.acceptPrices(cfg,{...raw,scheduledCollectionAt:stamp,stocks:{...raw.stocks,'BTC-USD':{error:true}}},'btc');h.context.paint();
  assert.equal(status.className,'late');assert.match(detail.textContent,/주말 비트코인 수집 예약/);
});

test('자산 원본의 휴장 목록으로 NAS가 건너뛴 휴장 시간을 화면 수집 지연에서 뺀다',()=>{
  // 2027-01-18(월) 미국만 휴장: 국내 16:40 마감 후 예약 뒤 다음 날 09:30까지 NAS 요청이 없다.
  const h=setup(),cfg={repo:'example/private-data',token:'fake-token'},at=Date.parse('2027-01-19T06:00:00+09:00');
  h.storage.set('etf-planner-data-repo',cfg.repo);h.storage.set('etf-planner-github-token',cfg.token);
  h.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',className:''});return nodes.get(id);};
  h.context.node=node;h.context.nf2=new Intl.NumberFormat('ko-KR');
  const head=fs.readFileSync(path.join(root,'js/assets-start.js'),'utf8').split('function setAssetSync()')[0];
  vm.runInNewContext('const el=node;let prices;'+head+'\nfunction paint(){prices=assetStore.prices;priceLine();}',h.context);
  const stamp='2027-01-18T07:40:40Z',raw={updatedAt:stamp,scheduledCollectionAt:stamp,stocks:{'360750':{kind:'국내',close:1},SPY:{kind:'해외',close:1}}};
  const status=node('priceRefreshStatus');
  h.store.acceptPrices(cfg,raw,'old');h.context.paint();assert.equal(status.className,'late','휴장 목록이 없으면 밤사이 지연');
  h.store.acceptPrices(cfg,{...raw,collectionSkips:{KR:[],US:['2027-01-18']}},'holiday');h.context.paint();
  assert.equal(status.className,'');
  assert.deepEqual(JSON.parse(h.storage.get('etf-planner-assets-prices')).collectionSkips,{KR:[],US:['2027-01-18']});
  h.store.acceptPrices(cfg,{...raw,collectionSkips:{KR:[],US:['2027-01-18'],extra:[]}},'bad');h.context.paint();
  assert.equal(status.className,'late','형식이 틀린 목록은 쓰지 않음');
  assert.equal(JSON.parse(h.storage.get('etf-planner-assets-prices')).collectionSkips,null);
});

test('자산 수동 응답의 완료 시각이 기기 시계보다 미래면 기기 캐시의 지난 완료 시각을 쓴다',()=>{
  const h=setup(),cfg={repo:'example/private-data',token:'fake-token'},at=Date.parse('2026-12-22T20:00:00+09:00');
  const past='2026-12-22T10:40:40+00:00',future='2026-12-22T11:10:40+00:00';
  h.storage.set('etf-planner-data-repo',cfg.repo);h.storage.set('etf-planner-github-token',cfg.token);
  h.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',className:''});return nodes.get(id);};
  h.context.node=node;h.context.nf2=new Intl.NumberFormat('ko-KR');
  const head=fs.readFileSync(path.join(root,'js/assets-start.js'),'utf8').split('function setAssetSync()')[0];
  vm.runInNewContext('const el=node;let prices;'+head+'\nfunction paint(){prices=assetStore.prices;priceLine();}',h.context);
  const raw={updatedAt:'2026-12-22T06:40:40+09:00',scheduledCollectionAt:past,stocks:{'360750':{kind:'국내',close:1},SPY:{kind:'해외',close:1}}};
  const stored=()=>JSON.parse(h.storage.get('etf-planner-assets-prices')).scheduledCollectionAt;
  h.store.acceptPrices(cfg,raw,'normal');h.context.paint();
  assert.equal(stored(),past);
  h.store.acceptPrices(cfg,{...raw,scheduledCollectionAt:future},'manual',true,0,{manual:true});h.context.paint();
  assert.equal(stored(),past,'기기 시계보다 미래인 응답 완료 시각 대신 지난 정기 완료 시각');
  assert.equal(node('priceRefreshStatus').className,'','지연 표시 없음');
});

test('자산 원본 시세 → 지연 상세와 제목은 일부 실패·즉시수집·주말 BTC를 구분한다',()=>{
  const prior='2026-12-18T19:00:30+00:00',weekend='2026-12-20T20:00+09:00';
  const raw={updatedAt:'2026-12-19T06:40:40+09:00',scheduledCollectionAt:prior,stocks:{TEST:{kind:'해외',close:1}}};
  for(const [label,doc,now,uncertain,weekendHint] of [
    ['정기 일부 조회 실패',{...raw,fx:{USDKRW:{close:1300,asOf:'2026-12-18',stale:true}}},weekend,true,false],
    ['즉시수집 성공',{...raw,collectionRequests:[{id:'synthetic-request',failed:false}]},weekend,true,false],
    ['같은 완료 시각은 NAS 지연',{...raw,updatedAt:prior},weekend,false,false],
    ['미래 시세 시각은 NAS 지연',{...raw,updatedAt:'2026-12-20T20:05:00+09:00'},weekend,false,false], // 파일 시각이 지금보다 뒤면 일부 실패·즉시수집 근거로 보지 않음
    ['지금과 같은 시세 시각은 일부 실패·즉시수집',{...raw,updatedAt:'2026-12-20T20:00:00+09:00'},weekend,true,false],
    ['주말 BTC',{...raw,stocks:{'BTC-USD':{error:true}}},weekend,false,true],
    ['평일 BTC',{updatedAt:'2026-12-22T06:40:40+09:00',stocks:{'BTC-USD':{kind:'코인',close:1}}},'2026-12-22T12:00+09:00',false,false],
  ]){
    const h=setup(),cfg={repo:'example/private-data',token:'fake-token'},at=Date.parse(now);
    h.storage.set('etf-planner-data-repo',cfg.repo);h.storage.set('etf-planner-github-token',cfg.token);
    h.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
    const nodes=new Map();
    h.context.node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',className:''});return nodes.get(id);};
    h.context.nf2=new Intl.NumberFormat('ko-KR');
    const head=fs.readFileSync(path.join(root,'js/assets-start.js'),'utf8').split('function setAssetSync()')[0];
    vm.runInNewContext('const el=node;let prices;'+head+'\nfunction paint(){prices=assetStore.prices;priceLine();}',h.context);
    h.store.acceptPrices(cfg,doc,'fixture',true,0,{manual:label==='즉시수집 성공'});
    h.context.paint();
    const status=nodes.get('priceRefreshStatus');
    assert.equal(status.className,'late',label);
    for(const text of [nodes.get('assetPriceStatus').textContent,status.title]){
      assert.equal(text.includes('일부 시세 조회 실패 또는 즉시수집'),uncertain,label);
      assert.equal(text.includes('NAS 예약 요청 지연·누락'),!uncertain,label);
      assert.equal(text.includes('주말 비트코인 수집 예약'),weekendHint,label);
    }
  }
});

test('다른 탭 휴장 판단 시각·목록만 바뀌면 자산 상단만 갱신하고 시세·계산 변경으로 알리지 않는다',()=>{
  const now=Date.parse('2027-01-19T06:00:00+09:00'),cacheKey='etf-planner-assets-prices';
  const h=setup(),date=class extends Date{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};
  h.context.Date=date;h.store.start();connect(h.storage);
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',className:''});return nodes.get(id);};
  h.context.node=node;h.context.nf2=new Intl.NumberFormat('ko-KR');
  const head=fs.readFileSync(path.join(root,'js/assets-start.js'),'utf8').split('function setAssetSync()')[0];
  vm.runInNewContext('const el=node;let prices;'+head+'\nfunction paint(){prices=assetStore.prices;priceLine();}',h.context);
  const stamp='2027-01-18T07:40:40Z',t1='2027-01-18T07:40:41.000Z',t2='2027-01-18T07:40:42.000Z',t3='2027-01-18T07:40:43.000+00:00';
  const raw={updatedAt:stamp,scheduledCollectionAt:stamp,stocks:{TEST:{kind:'해외',close:10}},collectionSkips:{KR:[],US:['2027-01-18']}};
  h.store.acceptPrices(h.store.config(),{...raw,collectionSkipsAt:t1},'"old"');
  h.context.paint();
  const status=node('priceRefreshStatus'),events=[];
  assert.equal(status.className,'');
  h.store.subscribe(kind=>{events.push(kind);if(kind==='prices')h.context.paint();});
  const peer=setup(null,null,h.storage);peer.context.Date=date;
  peer.store.acceptPrices(peer.store.config(),{...raw,collectionSkipsAt:t2},'"stamp-only"');
  h.event(cacheKey);
  assert.deepEqual(events.splice(0),['prices']);
  assert.equal(status.className,'');
  peer.store.acceptPrices(peer.store.config(),{...raw,collectionSkips:{KR:[],US:[]},collectionSkipsAt:t3},'"withdrawal"');
  h.event(cacheKey);
  assert.deepEqual(events.splice(0),['prices']);
  assert.equal(status.className,'late');
  assert.equal(h.store.prices.collectionSkipsAt,t3);
  peer.store.acceptPrices(peer.store.config(),{...raw,collectionSkips:{KR:[],US:[]},collectionSkipsAt:t3,stocks:{TEST:{kind:'해외',close:11}}},'"quotes-changed"');
  h.event(cacheKey);
  assert.deepEqual(events,['prices','change']);
  assert.equal(h.store.prices.stocks.TEST.close,11);
});


test("소분류 평단알림은 같은 계획의 합산 손익분기점과 설정만 공유한다",async()=>{
  const fixture=require("./purchase-avg-drop-fixture.json"),original=clone(fixture.assets);
  const g=original.allocation.groups[0],owner=g.items[0],linked=g.items[1];
  for(const item of g.items)item.section="채권";
  const unrelated={...clone(owner),id:"independent-plan",ticker:"TLT",tradeTicker:"TLT",section:"주요섹터"};
  delete unrelated.buyPlan.avgDrop;
  const independent={...clone(unrelated),id:"independent-second",ticker:"GLDM",tradeTicker:"GLDM"};
  const empty={id:"empty",ticker:"QQQ",shares:0,amount:0,section:"채권"};
  g.items.push(empty,unrelated,independent);
  const h=setup(original);h.store.start();
  const select=(section="채권",allocation=h.store.doc.allocation,prices=h.store.prices)=>h.context.purchaseAvgDropSection(allocation,g.id,section,prices);
  const read=id=>JSON.parse(h.storage.get(KEY)).allocation.groups[0].items.find(it=>it.id===id);
  const first=select();
  assert.equal(first.on,true);
  assert.equal(first.control.owner.id,owner.id);
  assert.equal(select("채권",h.store.doc.allocation,fixture.prices).control.observation.gap,fixture.expected.gap);
  assert.equal(select("주요섹터"),null,"서로 다른 계획의 설정을 합치지 않음");
  assert.equal(h.context.purchaseAvgDropControl(h.store.doc.allocation,unrelated.id,h.store.prices).owner.id,unrelated.id);
  const notWhole=clone(h.store.doc.allocation);
  notWhole.groups[0].items.find(it=>it.id===linked.id).section="별도 소분류";
  notWhole.groups[0].items.push({...clone(linked),id:"same-plan-extra",section:"채권"});
  assert.equal(select("채권",notWhole),null,"소분류 밖 연결 계좌까지 포함된 평단은 소분류 전체와 다름");
  const extraHolding=clone(h.store.doc.allocation);
  extraHolding.groups[0].items.find(it=>it.id===unrelated.id).section="채권";
  assert.equal(select("채권",extraHolding),null,"다른 계획의 보유를 빼고 소분류 전체로 표시하지 않음");
  assert.equal(await h.store.setPurchaseAvgDrop(linked.id,owner.id,first.control.setting.generation,false),true);
  assert.equal(select().on,false);
  assert.equal(await h.store.setSectionPurchaseAvgDrop(g.id,"채권",first.stamp),false,"오래된 소분류 스냅샷을 거부");
  const current=select(),persisted=h.storage.get(KEY),write=h.context.localStorage.setItem;
  h.context.localStorage.setItem=(key,value)=>{if(key===KEY)throw Error("합성 저장 실패");return write(key,value);};
  assert.equal(await h.store.setSectionPurchaseAvgDrop(g.id,"채권",current.stamp),false);
  assert.equal(h.storage.get(KEY),persisted);
  assert.equal(select().on,false);
  h.context.localStorage.setItem=write;
  assert.equal(await h.store.setSectionPurchaseAvgDrop(g.id,"채권",current.stamp),true);
  assert.equal(select().on,true);
  assert.equal(read(owner.id).buyPlan.avgDrop.enabled,true);
  assert.equal(read(linked.id).buyPlan,undefined,"연결 계좌에 별도 설정을 생성하지 않음");
  assert.equal(read(unrelated.id).buyPlan.avgDrop,undefined);
  assert.equal(read(independent.id).buyPlan.avgDrop,undefined);
});

test("시세 결측 중 완료 취소와 재완료, 백업 복원은 옛 ON을 되살리지 않는다",()=>{
  const original=clone(require("./purchase-avg-drop-fixture.json").assets);
  const owner=doc=>doc.allocation.groups[0].items[0],plan=owner(original).buyPlan;
  delete plan.stages;
  plan.lines={names:["25일선","32일선"],startLine:"25일선",budget:30};
  plan.buys={"32일선:0":{shares:1,plannedShares:1,price:100,actual:13}};
  const h=setup(original);h.store.start();
  const live=()=>owner(h.store.doc).buyPlan;
  const button=()=>h.context.purchaseAvgDropButton(h.store.doc.allocation,owner(original).id,null);
  assert.match(button(),/aria-checked="true"/);
  h.storage.set("etf-exit-planner-standalone-v1",JSON.stringify({plans:[]}));
  const before=live();h.store.absorbLocal();
  assert.equal(live(),before);
  delete live().buys;
  assert.equal(h.store.saveSection("allocation"),true);
  assert.equal(live().avgDrop.enabled,false);
  live().buys=clone(plan.buys);
  assert.equal(h.store.saveSection("allocation"),true);
  assert.equal(live().avgDrop.enabled,false);
  assert.equal(h.store.restore(original),true);
  assert.equal(live().avgDrop.enabled,false);
  const legacy=clone(original);delete owner(legacy).buyPlan.avgDrop;
  assert.equal(h.store.restore(legacy),true);
  assert.equal(live().avgDrop,undefined);
});

test("완료 OFF에서 ON과 전량 매도·완료 취소 병합은 양방향 모두 재매수 뒤에도 OFF",()=>{
  const base=clone(require("./purchase-avg-drop-fixture.json").assets);
  base.allocation.groups[0].items.pop();
  const owner=doc=>doc.allocation.groups[0].items[0];
  owner(base).buyPlan.avgDrop.enabled=false;
  for(const sold of [true,false])for(const swap of [true,false]){
    const a=clone(base),b=clone(base);
    Object.assign(owner(a).buyPlan.avgDrop,{enabled:true,generation:"2".repeat(36)});
    if(sold)owner(b).shares=0;else owner(b).buyPlan.stages[0].done=false;
    const {context}=setup(base);
    Object.assign(context,{base,left:swap?a:b,right:swap?b:a});
    const result=vm.runInContext("externalData.assets(purchaseHistory.merge(left,right,base).doc)",context);
    assert.equal(owner(a).buyPlan.avgDrop.enabled,true);
    assert.equal(owner(result).buyPlan.avgDrop.enabled,false);
    const h=setup(result);h.store.start();
    owner(h.store.doc).shares=2;owner(h.store.doc).buyPlan.stages[0].done=true;
    assert.equal(h.store.saveSection("allocation"),true);
    assert.equal(owner(JSON.parse(h.storage.get(KEY))).buyPlan.avgDrop.enabled,false);
  }
});

function avgDropButtonFixture(enabled=false){
  const data=clone(require('./purchase-avg-drop-fixture.json').assets);
  const group=data.allocation.groups[0];
  for(const row of group.items)row.section='채권';
  group.items[0].buyPlan.avgDrop={v:1,enabled,generation:'00000000-0000-4000-8000-000000000000'};
  const h=setup(data);h.store.start();
  const select=()=>h.context.purchaseAvgDropSection(h.store.doc.allocation,group.id,'채권',h.store.prices);
  const button=()=>{
    const html=h.context.purchaseAvgDropSectionButton(h.store.doc.allocation,group.id,'채권',h.store.prices);
    const attr=name=>html.match(new RegExp(name+'="([^"]*)"'))[1].replaceAll('&quot;','"');
    const attrs=new Map([['aria-checked',attr('aria-checked')]]);
    return {dataset:{avgAlertGroup:attr('data-avg-alert-group'),avgAlertSection:attr('data-avg-alert-section'),
      avgAlertStamp:attr('data-avg-alert-stamp')},disabled:false,title:'',
      setAttribute:(k,v)=>attrs.set(k,String(v)),getAttribute:k=>attrs.get(k)};
  };
  const disk=()=>JSON.parse(h.storage.get(KEY)), rows=doc=>doc.allocation.groups[0].items;
  return {...h,select,button,disk,rows,group};
}

test('입력 중 다른 탭의 소분류 ON은 표시와 세대를 함께 갱신해 첫 클릭으로 끈다',async()=>{
  const h=avgDropButtonFixture(),btn=h.button(),alerts=[];
  const selector=s=>s==='[data-avg-alert-group]'?[btn]:[];
  h.context.alert=message=>alerts.push(message);
  h.context.document.querySelectorAll=selector;
  h.context.document.activeElement={tagName:'INPUT'};
  let redraws=0;
  h.context.bindPurchaseAvgDropButtons({querySelectorAll:selector},()=>redraws++);
  const newer=h.disk(),gen1='00000000-0000-4000-8000-000000000001';
  h.rows(newer)[0].buyPlan.avgDrop={v:1,enabled:true,generation:gen1};
  h.storage.set(KEY,JSON.stringify(newer));h.store.absorbLocal();
  assert.equal(btn.getAttribute('aria-checked'),'true');
  assert.equal(btn.dataset.avgAlertStamp,h.select().stamp,'다른 탭의 새 세대를 사용');
  await btn.onclick();
  assert.deepEqual(alerts,[]);assert.equal(redraws,1);
  assert.equal(h.rows(h.disk())[0].buyPlan.avgDrop.enabled,false);
  assert.notEqual(h.rows(h.disk())[0].buyPlan.avgDrop.generation,gen1);
  assert.equal(h.rows(h.disk())[1].buyPlan,undefined);
  const noLongerGroup=h.disk();
  h.rows(noLongerGroup)[1].shares=0;
  h.storage.set(KEY,JSON.stringify(noLongerGroup));h.store.absorbLocal();
  assert.equal(h.select(),null);assert.equal(btn.dataset.avgAlertStamp,'');
  const before=h.storage.get(KEY);
  await btn.onclick();
  assert.equal(h.storage.get(KEY),before);assert.equal(alerts.length,1);
});

test('자산 평단 버튼의 주 포인터는 초점을 유지하고 플래너 연결 경로에는 손대지 않는다',()=>{
  const h=avgDropButtonFixture(),btn=h.button(),row={dataset:{purchaseAvgDrop:'fixture-actual'}};
  const view={querySelectorAll:s=>s==='[data-avg-alert-group]'?[btn]:[row]};
  h.context.bindPurchaseAvgDropButtons(view,()=>{});
  for(const b of [btn,row]){
    let canceled=0;
    b.onpointerdown({button:2,preventDefault:()=>canceled++});
    assert.equal(canceled,0);
    b.onpointerdown({button:0,preventDefault:()=>canceled++});
    assert.equal(canceled,1);
  }
  const planner={dataset:{purchaseAvgDrop:'fixture-actual'}},bound=[];
  h.context.bindPurchaseAvgDropButtons({querySelectorAll:s=>s==='[data-purchase-avg-drop]'?[planner]:[]},
    ()=>{},button=>bound.push(button));
  assert.deepEqual(bound,[planner]);assert.equal(planner.onpointerdown,undefined);
});

test('소분류 평단알림은 포커스 없는 정상 클릭에서 켜고 다시 끌 수 있다',async()=>{
  const h=avgDropButtonFixture(),alerts=[];
  h.context.alert=message=>alerts.push(message);
  for(const enabled of [true,false]){
    const btn=h.button();
    h.context.bindPurchaseAvgDropButtons({querySelectorAll:s=>s==='[data-avg-alert-group]'?[btn]:[]},()=>{});
    await btn.onclick();
    assert.equal(h.rows(h.disk())[0].buyPlan.avgDrop.enabled,enabled);
  }
  assert.deepEqual(alerts,[]);
});
