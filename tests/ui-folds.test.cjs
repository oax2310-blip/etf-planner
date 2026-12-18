const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../js/ui-folds.js'),'utf8');
const key='etf-planner-ui-folds-v1';
function storage(initial){
  const raw=new Map(initial?[['etf-planner-ui-folds-v1',initial]]:[]);
  return {raw,getItem:k=>raw.get(k)??null,setItem:(k,v)=>raw.set(k,v)};
}
const open=(localStorage,extra={})=>vm.runInNewContext(source+'\n;uiFolds',{localStorage,...extra});

test('접기 기본값, 손상·모르는 키, 기기 기록과 분리',()=>{
  const ls=storage('{"future.completed":false,"future.positions":"true","rebuy.plan.cuts.open":3,"rebuy.plan.cuts.due":"bad","future.rebuy.seen":"[123]","unknown":true}');
  ls.raw.set('etf-exit-planner-standalone-v1','unchanged');
  const f=open(ls);
  assert.equal(f.get('future.completed',true),false);
  assert.equal(f.get('asset.savings.year.2026',true),true);
  assert.equal(f.get('future.positions',false),false);
  assert.equal(f.get('rebuy.plan.cuts.open',true),true);
  assert.equal(f.get('unknown',false),false);
  assert.equal(f.get('rebuy.plan.cuts.due','2'),'2');
  assert.equal(f.get('future.rebuy.seen','[]'),'[]');
  f.set('asset.savings.year.2026',false);
  f.set('purchase.accounts.some%20id',true);
  f.set('rebuy.plan.buys.open','auto');
  assert.equal(open(ls).get('asset.savings.year.2026',true),false);
  assert.equal(open(ls).get('purchase.accounts.some%20id',false),true);
  assert.equal(open(ls).get('rebuy.plan.buys.open',false),'auto');
  assert.equal(Object.hasOwn(JSON.parse(ls.raw.get(key)),'unknown'),false);
  assert.equal(ls.raw.get('etf-exit-planner-standalone-v1'),'unchanged');
  for(const broken of ['{','null','[]','42'])assert.equal(open(storage(broken)).get('future.completed',false),false);
});

test('두 탭 잠금과 최신 키 병합: 접기 삭제·이동도 다른 영역을 유지',async()=>{
  const ls=storage();let tail=Promise.resolve(),release;
  const locks={request(_key,fn){return tail=tail.then(fn);}};
  locks.request(key,()=>new Promise(resolve=>{release=resolve;}));
  const a=open(ls,{navigator:{locks}}),b=open(ls,{navigator:{locks}});
  a.prune('asset.card.group.',['asset.card.group.fictional']);
  a.set('asset.card.group.fictional',true);
  b.set('future.positions',true);
  b.set('purchase.accounts.before',false);
  assert.equal(b.get('future.positions',false),true,'잠금을 기다리는 자기 탭에서는 즉시 반영');
  await Promise.resolve();release();await tail;
  assert.equal(a.get('future.positions',false),true,'기존 탭에서도 새 값을 읽음');
  assert.equal(b.get('asset.card.group.fictional',false),true);
  b.prune('asset.card.group.',[]); // It has not seen the new group in its older asset record.
  assert.equal(b.get('asset.card.group.fictional',false),true);
  b.move('purchase.accounts.before','purchase.accounts.after');
  a.prune('asset.card.group.',[]);
  await tail;
  assert.deepEqual(JSON.parse(ls.raw.get(key)),{'future.positions':true,'purchase.accounts.after':false});
});

test('저장 오류 때 메모리로 폴백하며 기존 다른 영역을 덮지 않는다',()=>{
  const ls=storage('{"future.positions":true}');
  let broken=true;
  const f=open({...ls,setItem:(k,v)=>{if(broken)throw Error('quota');ls.setItem(k,v);}});
  f.set('future.completed',true);
  assert.equal(f.get('future.completed',false),true);
  assert.equal(open(ls).get('future.completed',false),false);
  broken=false;f.set('future.roll',true);
  assert.deepEqual(JSON.parse(ls.raw.get(key)),{'future.positions':true,'future.completed':true,'future.roll':true});
});

test('시나리오 실제 data-ui-fold와 toggle: 초기 이벤트·제거된 노드는 저장하지 않음',()=>{
  const html=fs.readFileSync(require.resolve('../valuation.html'),'utf8');
  const nodes=[...html.matchAll(/<details data-ui-fold="([^"]+)"/g)].map(([,uiFold])=>({dataset:{uiFold},open:false,isConnected:true,addEventListener(_type,fn){this.toggle=fn;}}));
  const ls=storage(),document={querySelectorAll:()=>nodes};
  open(ls,{document});
  for(const node of nodes){node.toggle();assert.equal(node.open,false);}
  assert.equal(ls.raw.has(key),false);
  for(const node of nodes){node.open=true;node.toggle();}
  for(const node of nodes)node.open=false;
  open(ls,{document});
  assert.ok(nodes.every(node=>node.open));
  const [node]=nodes;node.isConnected=false;node.open=false;node.toggle();
  assert.equal(open(ls).get(node.dataset.uiFold,false),true);
});

test('구형 ID에 짝 없는 문자가 있어도 렌더링 키가 실패하거나 문자 ID와 충돌하지 않음',()=>{
  const f=open(storage());
  const broken=f.id('legacy\ud800key'), literal=f.id('legacy%ud800key');
  assert.notEqual(broken,literal);
  f.set('sale.completed.'+broken,true);
  assert.equal(f.get('sale.completed.'+broken,false),true);
});

test('네이티브 summary 클릭은 바로 저장하고 제목 안의 편집 버튼은 접기를 바꾸지 않음',()=>{
  const ls=storage(),f=open(ls),handlers={};
  const detail={open:false,querySelector:()=>({addEventListener:(_kind,handler)=>{handlers.click=handler;}}),addEventListener(){},isConnected:true};
  f.bind(detail,'future.positions');
  const click=target=>handlers.click({target:{closest:()=>target},preventDefault(){}});
  click({});assert.equal(detail.open,false);
  click(null);assert.equal(detail.open,true);assert.equal(open(ls).get('future.positions',false),true);
  click(null);assert.equal(detail.open,false);assert.equal(open(ls).get('future.positions',true),false);
});

test('브라우저 탭 복귀는 다른 탭에서 바뀐 상태가 있을 때만 다시 읽는다',()=>{
  const ls=storage(),events={},docEvents={};
  const document={hidden:false,querySelectorAll:()=>[],addEventListener:(name,fn)=>{docEvents[name]=fn;}};
  const a=open(ls,{document,addEventListener:(name,fn)=>{events[name]=fn;}}),b=open(ls);
  a.get('future.positions',false);
  const seen=[];
  a.onReturn(()=>seen.push(a.get('future.positions',false)));
  events.pageshow({persisted:true});
  b.set('future.positions',true);
  docEvents.visibilitychange();events.pageshow({persisted:true});
  assert.deepEqual(seen,[true]);
});

for(const event of ['pageshow','visibilitychange'])for(const readBeforeReturn of [false,true]){
  test(`시나리오 복귀: ${event}, 먼저 읽기=${readBeforeReturn}, storage 이벤트 없이 두 접기 경로 복원`,()=>{
    const html=fs.readFileSync(require.resolve('../valuation.html'),'utf8');
    const script=fs.readFileSync(require.resolve('../js/valuation.js'),'utf8');
    const mobile=script.slice(script.indexOf('const restoreValuationMobileFolds=[];'),script.indexOf('document.querySelectorAll("[data-mirror]")'));
    const [,uiFold]=html.match(/<details data-ui-fold="([^"]+)"/);
    const controls=[...html.matchAll(/class="mobile-fold"[^>]*aria-controls="([^"]+)"/g)].map(([,id])=>id);
    assert.equal(controls.length,6);
    const buttons=controls.map(id=>{
      const attrs=new Map([['aria-controls',id],['aria-expanded','false']]);
      return {getAttribute:key=>attrs.get(key),setAttribute:(key,value)=>attrs.set(key,value),addEventListener(){}};
    });
    const bodies=new Map(controls.map(id=>[id,{classList:{toggle(_class,value){this.open=value;}}}]));
    const detail={dataset:{uiFold},open:false,addEventListener(){}};
    const events={},on=(name,fn)=>(events[name]??=[]).push(fn);
    const document={hidden:false,addEventListener:on,querySelectorAll:sel=>sel==='.mobile-fold'?buttons:[detail]};
    const ls=storage(),ctx=vm.createContext({localStorage:ls,document,el:id=>bodies.get(id),addEventListener:on});
    vm.runInContext(source+'\n;'+mobile,ctx);
    const change=open(ls);
    for(const value of [true,false]){
      for(const id of controls)change.set('scenario.'+id,value);
      change.set(uiFold,value);
      if(readBeforeReturn)assert.equal(vm.runInContext(`uiFolds.get(${JSON.stringify(uiFold)})`,ctx),value);
      events[event].forEach(fn=>fn({persisted:true}));
      assert.equal(detail.open,value);
      for(const [i,id] of controls.entries()){
        assert.equal(buttons[i].getAttribute('aria-expanded'),String(value),id);
        assert.equal(bodies.get(id).classList.open,value,id);
      }
    }
  });
}

test('플래너 복귀 중 입력을 유지하고 마지막 입력칸에서 나온 뒤에만 접기 복원',()=>{
  const read=file=>fs.readFileSync(require.resolve(file),'utf8');
  const boot=read('../js/start.js').split('\n').filter(line=>!line.startsWith('allocLink.')&&!line.startsWith('if(typeof goldEstimate')).join('\n');
  const sync=read('../js/sync.js'),redraw=sync.slice(sync.indexOf('function redrawIdle(){'),sync.indexOf('function markSynced('));
  const ls=storage(),events={},on=(name,fn)=>(events[name]??=[]).push(fn),tasks=[];
  const input={tagName:'INPUT',value:'작성 중'},next={tagName:'TEXTAREA'};
  const document={activeElement:input,hidden:false,addEventListener:on,querySelectorAll:()=>[]};
  const seen=[],ctx=vm.createContext({localStorage:ls,document,addEventListener:on,setInterval(){},setTimeout:fn=>tasks.push(fn),sync:{},refreshFutureMarginHint(){}});
  ctx.render=()=>seen.push(vm.runInContext('uiFolds.get("future.positions",false)',ctx));
  vm.runInContext(source+'\n'+redraw+'\n'+boot,ctx);
  open(ls).set('future.positions',true);
  events.pageshow.forEach(fn=>fn({persisted:true}));
  assert.deepEqual(seen,[],'포커스가 남아 있으면 입력을 유지한다');
  const leave=element=>{
    document.activeElement=element;
    for(const fn of events.focusout||[])fn({relatedTarget:element});
    tasks.splice(0).forEach(fn=>fn());
  };
  leave(next);assert.deepEqual(seen,[]);assert.equal(input.value,'작성 중');
  leave(null);assert.deepEqual(seen,[true]);
  leave(null);assert.deepEqual(seen,[true],'후속 초점 이동에 중복 렌더하지 않는다');
});

for(const event of ['pageshow','visibilitychange']){
  function returning(ls,extra={}){
    const events={};
    const on=(name,fn)=>(events[name]??=[]).push(fn);
    const document={hidden:false,querySelectorAll:()=>[],addEventListener:on};
    const folds=open(ls,{document,addEventListener:on,...extra}),seen=[];
    folds.onReturn(()=>seen.push([folds.get('future.positions',false),folds.get('future.archive',false)]));
    const resume=()=>events[event].forEach(fn=>fn({persisted:true}));
    return {folds,seen,resume};
  }
  test(`${event}: 다른 탭 변경 없이 자체 저장만 했으면 돌아와도 다시 그리지 않음`,()=>{
    const ls=storage(),{folds,seen,resume}=returning(ls);
    folds.set('future.positions',true);
    assert.equal(open(ls).get('future.positions',false),true);
    resume();resume();
    assert.deepEqual(seen,[]);
  });
  test(`${event}: 자체 입력이 먼저 읽은 다른 탭 변경은 돌아올 때 반영`,()=>{
    const ls=storage(),{folds,seen,resume}=returning(ls);
    open(ls).set('future.archive',true);
    folds.set('future.positions',true);
    resume();resume();
    assert.deepEqual(seen,[[true,true]]);
  });
  test(`${event}: 자체 저장의 잠금 대기 중 다른 탭 변경도 돌아올 때 반영`,async()=>{
    const ls=storage();let release,ready;
    const wait=new Promise(resolve=>{release=resolve;});
    const locks={request(_key,flush){ready=wait.then(flush);return ready;}};
    const {folds,seen,resume}=returning(ls,{navigator:{locks}});
    folds.set('future.positions',true);
    open(ls).set('future.archive',true);
    release();await ready;
    resume();resume();
    assert.deepEqual(seen,[[true,true]]);
  });
}

for(const event of ['pageshow','visibilitychange'])test(`${event}: 이미 복원한 값의 늦은 storage 이벤트는 한 번 더 그리지 않음`,()=>{
  const ls=storage(),listeners={};
  const on=(name,fn)=>(listeners[name]??=[]).push(fn);
  const document={hidden:false,querySelectorAll:()=>[],addEventListener:on};
  const a=open(ls,{document,addEventListener:on}),b=open(ls),seen=[];
  a.onReturn(()=>seen.push(a.get('future.positions',false)));
  const resume=()=>listeners[event].forEach(fn=>fn({persisted:true}));
  const storageEvent=(oldValue,newValue,storageKey=key)=>{
    for(const fn of listeners.storage??[])fn({key:storageKey,newValue,oldValue,storageArea:ls});
  };
  b.set('future.positions',true);
  resume(); // 저장값을 먼저 읽은 뒤 외부 이벤트가 지연 도착
  storageEvent(null,ls.raw.get(key));resume();
  assert.deepEqual(seen,[true]);
  const old=ls.raw.get(key);
  b.set('future.positions',false);storageEvent(old,ls.raw.get(key));resume();
  assert.deepEqual(seen,[true,false],'실제 새 변경은 반영');
  ls.raw.clear();storageEvent(null,null,null);resume();
  assert.deepEqual(seen,[true,false,false],'storage.clear()로 문서가 사라지면 기본값으로 복원');
});

test('옛 분할매도 접기 키에는 정해진 화면용 ID와 불리언만 허용한다',()=>{
  const good='sale.legacy-completed.abc-123', name='sale.legacy-completed.raw-name-extra',badValue='sale.legacy-completed.abc-456';
  const ls=storage(JSON.stringify({[good]:true,[name]:true,[badValue]:'true'})),f=open(ls);
  assert.equal(f.get(good,false),true);
  assert.equal(f.get(name,false),false);
  assert.equal(f.get(badValue,false),false);
  f.set('future.positions',true);
  assert.deepEqual(JSON.parse(ls.raw.get(key)),{[good]:true,'future.positions':true});
});
