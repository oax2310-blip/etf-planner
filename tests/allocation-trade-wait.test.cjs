const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const assetKey='etf-planner-assets-v1', revisionKey='etf-planner-linked-trade:revision';
const source=['trade-storage','repo-security','gold-estimate','ma-ladder','split-auto','data-validation','assets-calc',
  'price-collection','purchase-history','assets-store','split-dialog'].map(name=>fs.readFileSync(path.join(__dirname,'../js',name+'.js'),'utf8')).join('\n;\n');
const tick=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function fixture(){
  const original={version:1,allocation:{groups:[{id:'g',items:[{id:'a',ticker:'111111',shares:2}]}]}};
  const raw=JSON.stringify(original),storage=new Map([[assetKey,raw]]), timers=new Map(), queued=[], signals=[], probes=[];
  let busy=false, pauseProbe=false, time=0, timerId=0;
  const run=fn=>{busy=true;return Promise.resolve().then(()=>fn({name:'trade'})).finally(()=>busy=false);};
  function tab(){
    const callbacks=[], elements=new Map();
    let syncCalls=0;
    const el=id=>{
      if(!elements.has(id))elements.set(id,{open:true,addEventListener(){}});
      return elements.get(id);
    };
    const ctx={
      document:{getElementById:el},sync:{},priceRefreshBusy:false,
      recordsSync:{stamp:()=>[],base:()=>null,async run(){syncCalls++;}},
      Date:class extends Date{static now(){return time;}},
      setTimeout(fn,ms){timers.set(++timerId,{fn,at:time+ms});return timerId;},
      clearTimeout:id=>timers.delete(id),
      localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
      navigator:{locks:{request(_key,opts,fn){
        if(opts.signal)signals.push(opts.signal);
        if(!busy)return run(fn);
        if(opts.ifAvailable){
          if(pauseProbe)return new Promise(resolve=>probes.push(()=>resolve(fn(null))));
          return Promise.resolve().then(()=>fn(null));
        }
        return new Promise((resolve,reject)=>queued.push(()=>run(fn).then(resolve,reject)));
      }}},AbortController,crypto:require('node:crypto').webcrypto
    };
    const {store,trade,split}=vm.runInNewContext(source+'\n({store:assetStore,trade:tradeStorage,split:splitDialog})',ctx);
    split.initialize();
    const options={onWait:value=>callbacks.push(['wait',value]),onDeferred:()=>callbacks.push(['deferred'])};
    let edits=0;
    const save=()=>store.saveAllocationTrade(()=>{
      edits++;
      store.doc.allocation.groups[0].items[0].shares=3;
      return store.saveSection('allocation');
    },options);
    return {store,trade,storage,ctx,raw,queued,callbacks,signals,save,split,el,syncCalls:()=>syncCalls,edits:()=>edits,
      hold:()=>busy=true,release:async()=>{busy=false;if(queued.length)await queued.shift()();},
      pauseProbe:()=>pauseProbe=true,resumeProbe:()=>probes.shift()(),
      advance(ms){time+=ms;for(const [id,t] of [...timers])if(t.at<=time){timers.delete(id);t.fn();}},tab};
  }
  return tab();
}

test('queued allocation wait timeout aborts without executing even if an expired queued lock later calls back',async()=>{
  const h=fixture();
  h.hold();
  const result=h.save();
  await tick();
  assert.equal(h.queued.length,1);
  assert.equal(h.signals.length,1);
  h.advance(29999);await tick();
  assert.equal(h.signals[0].aborted,false);
  h.advance(1);await tick();
  assert.equal(await result,false);
  assert.equal(h.signals[0].aborted,true);
  assert.deepEqual(h.callbacks,[['wait',true],['wait',false],['deferred']]);
  assert.equal(h.store.localSaveFailed,false);
  await h.release();await tick();
  assert.equal(h.edits(),0);
  assert.equal(h.storage.get(assetKey),h.raw);
});

test('publish-timeout marker from another tab defers queued input without a local failure',async()=>{
  const h=fixture();
  h.hold();
  const result=h.save();await tick();
  h.storage.set(revisionKey,'publish-timeout:other-tab');
  await h.release();assert.equal(await result,false);
  assert.equal(h.edits(),0);
  assert.equal(h.store.localSaveFailed,false);
  assert.deepEqual(h.callbacks,[['wait',true],['wait',false],['deferred']]);
  assert.equal(h.storage.get(assetKey),h.raw);
  h.split.updateStatus();
  assert.equal(h.el('splitAssetsNotice').textContent,'');
  h.storage.set('etf-planner-data-repo','example/private-records');
  h.storage.set('etf-planner-github-token','fake-token');
  await h.store.sync(false,{skipPrices:true});
  assert.equal(h.syncCalls(),1,'실제 자산 동기화의 기기 저장 성공 조건을 통과한다');
});

test('same-tab write timeout still defers this edit when revision marker storage fails',async()=>{
  const h=fixture(), set=h.ctx.localStorage.setItem;
  let aborted, marker=0;
  h.ctx.localStorage.setItem=(key,value)=>{
    if(key===revisionKey){marker++;throw Error('synthetic revision marker write failure');}
    set(key,value);
  };
  const publishing=h.trade.request(signal=>{
    aborted=signal;
    return new Promise(()=>{});
  },{write:true});
  const timedOut=assert.rejects(publishing,error=>error.message===h.trade.deferred);
  await tick();
  h.advance(1000);
  const result=h.save();await tick();
  h.advance(29000);await timedOut;
  assert.equal(marker,1);
  assert.equal(aborted.aborted,true);
  assert.equal(h.storage.has(revisionKey),false);
  assert.equal(h.signals[0]?.aborted??false,false,'the queued edit deadline has not expired');
  await h.release();assert.equal(await result,false);
  assert.equal(h.edits(),0);
  assert.equal(h.store.localSaveFailed,false);
  assert.deepEqual(h.callbacks,[['wait',true],['wait',false],['deferred']]);
  assert.equal(h.storage.get(assetKey),h.raw);
});

test('a new save after deferral can complete, but an actual local write failure still records failure',async()=>{
  const h=fixture();
  h.hold();
  const result=h.save();await tick();
  h.storage.set(revisionKey,'publish-timeout:other-tab');
  await h.release();assert.equal(await result,false);
  assert.equal(await h.save(),true);
  assert.equal(h.store.localSaveFailed,false);
  assert.equal(JSON.parse(h.storage.get(assetKey)).allocation.groups[0].items[0].shares,3);

  const quota=fixture();
  const set=quota.ctx.localStorage.setItem;
  quota.ctx.localStorage.setItem=(key,value)=>{
    if(key===assetKey)throw Error('synthetic quota');
    set(key,value);
  };
  assert.equal(await quota.save(),false);
  assert.equal(quota.store.localSaveFailed,true);
  assert.deepEqual(quota.callbacks,[]);
  assert.equal(quota.storage.get(assetKey),quota.raw);
});


test('publication fence is captured at submission even if the initial availability probe stalls',async()=>{
  const h=fixture();
  h.hold();h.pauseProbe();
  const result=h.save();await tick();
  assert.equal(h.queued.length,0);
  h.storage.set(revisionKey,'publish-timeout:other-tab');
  h.resumeProbe();await tick();
  assert.equal(h.queued.length,1);
  await h.release();assert.equal(await result,false);
  assert.equal(h.edits(),0);
  assert.equal(h.store.localSaveFailed,false);
  assert.deepEqual(h.callbacks,[['wait',true],['wait',false],['deferred']]);
});


test('different-tab publisher still fences a queued editor when its own revision write is denied',async()=>{
  const a=fixture(), b=a.tab(), set=a.ctx.localStorage.setItem;
  a.ctx.localStorage.setItem=(key,value)=>{
    if(key===revisionKey)throw Error('publisher-only marker denial');
    set(key,value);
  };
  let signal;
  const job=a.trade.request(s=>{signal=s;return new Promise(()=>{});},{write:true});
  const timedOut=assert.rejects(job,error=>error.message===a.trade.deferred);
  await tick();a.advance(650);
  const save=b.save();await tick();
  assert.deepEqual(b.callbacks,[['wait',true]]);
  a.advance(29350);await timedOut;
  assert.equal(signal.aborted,true);
  assert.equal(a.storage.has(revisionKey),false);
  await a.release();
  assert.equal(await save,false);
  assert.equal(b.edits(),0);
  assert.equal(b.store.localSaveFailed,false);
  assert.equal(b.storage.get(assetKey),b.raw);
  assert.equal(await b.save(),true,'직접 다시 입력한 저장은 새로 진행한다');
});

test('successful 200 and confirmed 409/422 conflict responses do not defer an unchanged queued edit',async()=>{
  const a=fixture(), b=a.tab();
  for(const status of [200,409,422]){
    a.hold();a.pauseProbe();
    const save=b.save();await tick();
    const job=a.trade.request(()=>({status}),{write:true});
    await a.release();assert.equal((await job).status,status);
    a.resumeProbe();await tick();
    assert.equal(await save,true);
  }
  assert.equal(b.edits(),3);
  assert.equal(b.callbacks.filter(value=>value[0]==='deferred').length,0);
});

test('a later successful publisher cannot clear the failure witnessed by an earlier queued edit',async()=>{
  const a=fixture(), b=a.tab(), set=a.ctx.localStorage.setItem;
  a.ctx.localStorage.setItem=(key,value)=>{
    if(key===revisionKey)throw Error('synthetic revision write failure');
    set(key,value);
  };
  const first=a.trade.request(()=>new Promise(()=>{}),{write:true});
  const timedOut=assert.rejects(first,error=>error.message===a.trade.deferred);
  await tick();a.advance(650);a.pauseProbe();
  const save=b.save();await tick();
  a.advance(29350);await timedOut;
  assert.equal(a.storage.has(revisionKey),false);
  await assert.rejects(a.trade.request(()=>{throw Error('publish connection lost');},{write:true}),/publish connection lost/);
  assert.equal((await a.trade.request(()=>({status:409}),{write:true})).status,409);
  assert.equal((await a.trade.request(()=>({status:422}),{write:true})).status,422);
  a.resumeProbe();await tick();
  assert.equal(await save,false);
  assert.equal(b.edits(),0);
  assert.equal(b.store.localSaveFailed,false);
  assert.equal(await b.save(),true);
});

test('a lost cleanup stays conservative across reload, and failed fencing prevents starting a PUT',async()=>{
  const publicationKey='etf-planner-linked-trade:publication', a=fixture();
  const remove=a.ctx.localStorage.removeItem;
  a.ctx.localStorage.removeItem=key=>{
    if(key===publicationKey)throw Error('synthetic cleanup failure');
    remove(key);
  };
  const result=await a.trade.request(()=>({status:200}),{write:true});
  assert.equal(result.status,200);
  const reloaded=a.tab();
  assert.equal(await reloaded.save(),false);
  assert.equal(reloaded.edits(),0);
  assert.equal(reloaded.store.localSaveFailed,false);
  assert.equal(await reloaded.save(),true);

  const denied=fixture(), set=denied.ctx.localStorage.setItem;
  denied.ctx.localStorage.setItem=(key,value)=>{
    if(key===publicationKey)throw Error('synthetic fence write failure');
    set(key,value);
  };
  let requests=0;
  await assert.rejects(denied.trade.request(()=>{requests++;},{write:true}),error=>error.message===denied.trade.deferred);
  assert.equal(requests,0);
  assert.equal(await denied.tab().save(),true);
});

test('all already queued tabs defer even after the first one promotes the unresolved marker',async()=>{
  const a=fixture(), b=a.tab(), c=a.tab(), set=a.ctx.localStorage.setItem;
  a.ctx.localStorage.setItem=(key,value)=>{
    if(key===revisionKey)throw Error('synthetic revision write failure');
    set(key,value);
  };
  const job=a.trade.request(()=>new Promise(()=>{}),{write:true});
  const timedOut=assert.rejects(job,error=>error.message===a.trade.deferred);
  await tick();a.advance(650);
  const bSave=b.save(),cSave=c.save();await tick();
  a.advance(29350);await timedOut;
  await a.release();assert.equal(await bSave,false);
  await a.release();assert.equal(await cSave,false);
  assert.equal(b.edits()+c.edits(),0);
  assert.equal(await c.save(),true);
});

test('a malformed local publication fence defers once and then permits a fresh edit',async()=>{
  for(const raw of ['{broken','{}','["",null]','[null,{}]']){
    const h=fixture();
    h.storage.set('etf-planner-linked-trade:publication',raw);
    assert.equal(await h.save(),false);
    assert.equal(h.edits(),0);
    assert.equal(h.store.localSaveFailed,false);
    assert.equal(await h.save(),true);
    assert.equal(h.edits(),1);
  }
});

const publicationKey='etf-planner-linked-trade:publication';
const sendRecord=h=>vm.runInContext(`signal=>repoSecurity.dataRequest(
  {repo:"example/private-records",token:"synthetic"}, "/repos/example/private-records/git/refs/heads/main", {method:"PATCH",signal})`,h.ctx);
function startRejectedPublisher(h,kind){
  let reply,deny,sent=false;
  h.ctx.fetch=()=>{sent=true;return new Promise((resolve,reject)=>{reply=resolve;deny=reject;});};
  const send=sendRecord(h);
  const request=h.trade.request(kind==='stale-after-send'?async()=>{
    sent=true;return new Promise((_,reject)=>{deny=()=>reject(Object.assign(Error(kind),{stale:true}));});
  }:send,{write:true});
  const expected={401:/GitHub 토큰이 맞지/,403:/토큰 권한이 부족/,network:/네트워크 연결/, 'stale-after-send':/stale-after-send/};
  const done=assert.rejects(request,error=>kind==='timeout'?h.trade.isDeferred(error):expected[kind].test(error.message));
  return {done,sent:()=>sent,fail(){
    if(kind==='timeout')h.advance(30000);
    else if(kind==='401'||kind==='403')reply(new Response(null,{status:Number(kind)}));
    else deny(new TypeError("synthetic network drop"));
  }};
}
for(const kind of ['timeout','401','403','network','stale-after-send'])test(`published reject (${kind}) without an editor: the first new save succeeds`,async()=>{
  const a=fixture(),p=startRejectedPublisher(a,kind);
  await tick();assert.equal(p.sent(),true);
  p.fail();await p.done;
  const b=a.tab();
  assert.equal(await b.save(),true);
  const actual=JSON.parse(a.storage.get(publicationKey));
  assert.equal(actual[0],null);assert.equal(typeof actual[1],'string');
  assert.deepEqual(b.callbacks,[]);
  assert.equal(b.store.localSaveFailed,false);
});
for(const kind of ['timeout','network'])test(`published reject (${kind}): both waiting tabs defer, first new save succeeds`,async()=>{
  const a=fixture(),b=a.tab(),c=a.tab(),p=startRejectedPublisher(a,kind);
  await tick();a.advance(650);
  const bSave=b.save(),cSave=c.save();await tick();
  if(kind==='timeout')a.advance(29350);else p.fail();
  await p.done;
  await a.release();assert.equal(await bSave,false);
  await a.release();assert.equal(await cSave,false);
  assert.equal(b.edits()+c.edits(),0);
  assert.equal(await b.save(),true);
});

test('synchronous preflight rejection neither fences the request nor defers a queued edit',async()=>{
  const a=fixture(),b=a.tab();
  let calls=0,validated=false;
  a.hold();
  const denied=assert.rejects(a.trade.request(()=>{calls++;},{write:true,beforeSend(){
    validated=true;assert.equal(a.storage.has(publicationKey),false);
    throw Object.assign(Error('stale preflight'),{stale:true});
  }}),e=>e.stale===true);
  const waiting=b.save();await tick();
  await a.release();await denied;
  assert.equal(validated,true);
  assert.equal(calls,0);
  assert.equal(a.storage.has(publicationKey),false);
  await a.release();assert.equal(await waiting,true);
  assert.equal(b.callbacks.some(x=>x[0]==='deferred'),false);
});

test('if failing to settle a rejected send leaves an active fence, late editors still defer',async()=>{
  const a=fixture(),p=startRejectedPublisher(a,'network'),set=a.ctx.localStorage.setItem;
  await tick();
  a.ctx.localStorage.setItem=(k,v)=>{if(k===publicationKey)throw Error('synthetic settlement denial');return set(k,v);};
  p.fail();await p.done;
  assert.ok(JSON.parse(a.storage.get(publicationKey))[0]);
  const b=a.tab();
  assert.equal(await b.save(),false);
  assert.equal(await b.save(),true);
});

test('an editor that timed out before its publisher does not require the next explicit edit to promote the failure',async()=>{
  const a=fixture(),b=a.tab();
  a.hold();
  const p=startRejectedPublisher(a,'timeout');
  const expired=b.save();await tick();
  a.advance(1000);
  const release=a.release();await tick();assert.equal(p.sent(),true);
  a.advance(29000);assert.equal(await expired,false);
  a.advance(1000);await p.done;await release;
  await a.release();
  assert.equal(b.edits(),0);
  const fresh=a.tab();
  assert.equal(await fresh.save(),true);
  assert.deepEqual(fresh.callbacks,[]);
});

for(const status of [408,502])test(`ambiguous HTTP ${status} defers old editors without consuming the next explicit input`,async()=>{
  const a=fixture(),b=a.tab();
  let reply;
  a.ctx.fetch=()=>new Promise(resolve=>{reply=resolve;});
  const publication=a.trade.request(sendRecord(a),{write:true});
  await tick();const waiting=b.save();await tick();
  reply(new Response(null,{status}));
  assert.equal((await publication).status,status);
  await a.release();assert.equal(await waiting,false);
  assert.equal(b.edits(),0);
  assert.equal(await b.save(),true);
});
