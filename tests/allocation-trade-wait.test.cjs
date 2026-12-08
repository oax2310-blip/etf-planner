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
  const raw=JSON.stringify(original),storage=new Map([[assetKey,raw]]), timers=new Map(), queued=[], callbacks=[], signals=[], probes=[];
  const elements=new Map();
  const el=id=>{
    if(!elements.has(id))elements.set(id,{open:true,addEventListener(){}});
    return elements.get(id);
  };
  let busy=false, pauseProbe=false, time=0, timerId=0, syncCalls=0;
  const run=fn=>{busy=true;return Promise.resolve().then(()=>fn({name:'trade'})).finally(()=>busy=false);};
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
    advance(ms){time+=ms;for(const [id,t] of [...timers])if(t.at<=time){timers.delete(id);t.fn();}}};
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
