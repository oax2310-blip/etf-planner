// 달러선물 재시작에 가상 계약·가격만 사용한다. 동기화 API·DOM·기기 저장소만 대역이다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../js',name),'utf8');
const sources=['repo-security.js','gold-estimate.js','data-validation.js','price-collection.js','price-chart.js','trade-storage.js','ma-ladder.js','prices.js','assets-calc.js','futures.js','sync.js'];
const KEY='fixture-planner',RECOVERY='etf-planner-sync-recovery';
const fixture=()=>({plans:[],actions:{},futures:{
  targetPrice:1500,baselinePnl:12345,positions:[{month:'202612',contracts:3,settlementPrice:1280}],
  note:'가상 메모',notify:{levels:true},rebuy:{currentPrice:1325,cuts:[{contracts:1,price:1250,month:'202612'}]},
  buyPlan:{startLine:'25일선',endPrice:1360,contracts:3,units:['일선']},
  levels:[{days:25,unit:'일선',price:1300,contracts:2,notify:false,tranches:[
    {slot:0,price:1300,completed:true,executionPrice:1299.5,mergedMonth:'202612',notify:false},
    {slot:1,price:1310,completed:false,priceOverride:1309,notify:false}]},
    {days:32,unit:'일선',price:1330,contracts:0,tranches:[]}]
}});
function harness({enabled=true,initial=fixture()}={}){
  const disk=new Map([[KEY,JSON.stringify(initial)]]),elements=new Map(),errors=[];
  let queue=null,failKey=null,now=Date.now(),lastTimer=0;
  const timers=new Map(),advance=ms=>{now+=ms;for(const [id,item] of timers)if(item.at<=now){timers.delete(id);item.fn();}};
  class ClockDate extends Date{static now(){return now;}}
  const element=name=>{
    if(!elements.has(name))elements.set(name,{value:'',textContent:'',style:{},children:[],append(){},focus(){},
      classList:{toggle(){}},replaceChildren(){},querySelectorAll:()=>[],showModal(){this.open=true;},close(){this.open=false;this.onclose?.();}});
    return elements.get(name);
  };
  const context=vm.createContext({
    state:structuredClone(initial),STORAGE_KEY:KEY,hadStoredState:true,id:()=>'example-epoch',crypto:require('node:crypto').webcrypto,
    navigator:{locks:{request(_k,options,cb){
      if(!queue)return Promise.resolve(cb({}));
      if(options.ifAvailable)return Promise.resolve(cb(null));
      return new Promise((resolve,reject)=>{
        const {signal}=options,finish=()=>{signal?.removeEventListener('abort',abort);if(!signal?.aborted)resolve(cb({}));};
        const abort=()=>{const i=queue?.indexOf(finish);if(i>=0)queue.splice(i,1);reject(signal.reason);};
        if(signal?.aborted)return abort();
        signal?.addEventListener('abort',abort,{once:true});queue.push(finish);
      });
    }}},
    $:element,$$:selector=>selector==='[data-future-auto-unit]'?[{dataset:{futureAutoUnit:'일선'},checked:true}]:[],document:{addEventListener(){},createElement:element},addEventListener(){},
    localStorage:{getItem:k=>disk.get(k)??null,setItem(k,v){if(k===failKey)throw Error('synthetic quota');disk.set(k,String(v));},removeItem:k=>disk.delete(k)},
    Date:ClockDate,setTimeout(fn,ms){const id=++lastTimer;timers.set(id,{fn,ms,at:now+ms});return id;},clearTimeout:id=>timers.delete(id),setInterval(){},normalize(){},render(){},console:{error:e=>errors.push(e)},AbortController,confirm(){return true;},
    esc:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    moneyInputText:value=>String(value??''),moneyInputValidate:()=>true
  });
  for(const file of sources)vm.runInContext(read(file),context,{filename:file});
  const plan=read('futures-plan.js');
  if(enabled)assert.match(plan,/const futureBuyRestartEnabled=false;/,'출시 전 기본값은 비활성');
  vm.runInContext(enabled?plan.replace('const futureBuyRestartEnabled=false;', 'const futureBuyRestartEnabled=true;'):plan,context,{filename:'futures-plan.js'});
  const run=script=>vm.runInContext(script,context);
  return {run,context,disk,element,errors,timers,advance,open:()=>run('openFuturePlanDialog()'),fail:k=>{failKey=k;},hold:()=>{queue=[];},
    release:()=>{const q=queue;queue=null;for(const f of q)f();}};
}
function intent(h,contracts=4){
  const c=h.context,f=c.state.futures;
  const draft={autoEnabled:true,restart:true,restartBase:JSON.stringify({futures:f})};
  const config={...f.buyPlan,contracts};
  const preview=h.run('futureBuyRestartReview')(c.futureAutoBuyPlan(c.futureBuyRestartSource(f,config,h.run('priceData'))));
  return {draft,config,preview,save:()=>c.commitFutureBuyRestart(draft,config,preview,()=>true)};
}
const readDisk=(h,k)=>JSON.parse(h.disk.get(k)??'null');

test('재시작은 완료만 보관하고 같은 시작선부터 새 계약을 배정하며 보유·평단·손절 기록을 보존한다',async()=>{
  const h=harness(),{context:c}=h,old=structuredClone(c.state.futures),{save}=intent(h);
  assert.equal(c.futureAutoBuyPlan(old).rows.some(r=>r.key==='25일선:0'),false);
  assert.deepEqual(c.state.futures,old,'미리보기 원본 불변');
  assert.equal(await save(),true);
  const f=readDisk(h,KEY).futures,entry=f.buyPlanArchive[0];
  assert.equal(f.buyPlanEpoch,entry.id);
  assert.match(entry.archivedAt,/^\d{4}-\d\d-\d\dT.+Z$/);
  assert.deepEqual(entry.buyPlan,old.buyPlan);
  assert.deepEqual(entry.rounds,[{line:'25일선',slot:0,executionPrice:1299.5,mergedMonth:'202612'}]);
  assert.equal(f.levels[0].tranches.some(t=>t.slot===0&&!t.completed),true);
  assert.equal(f.levels.flatMap(l=>l.tranches).length,4);
  assert.ok(f.levels.every(l=>l.notify===undefined&&l.tranches.every(t=>!t.completed&&t.notify===undefined&&t.priceOverride===undefined)));
  for(const key of ['positions','baselinePnl','rebuy','targetPrice','notify','note'])assert.deepEqual(f[key],old[key],key);
  assert.deepEqual(readDisk(h,RECOVERY)[0].futures,old);
});

test('새로 매수할 1계약은 종료가만 사용한다',async()=>{
  const h=harness();
  assert.equal(await intent(h,1).save(),true);
  const tranches=readDisk(h,KEY).futures.levels.flatMap(l=>l.tranches);
  assert.equal(tranches.length,1);
  assert.equal(tranches[0].price,1360);
  assert.equal(tranches[0].completed,false);
});

test('월물 밖 완료 기록과 수동 모드에서 재시작을 막고 원본과 복구 목록을 쓰지 않는다',async()=>{
  const initial=fixture();delete initial.futures.levels[0].tranches[0].mergedMonth;
  const h=harness({initial}),{draft,save}=intent(h),before=h.disk.get(KEY);
  assert.match(await save(),/월물 밖/);
  draft.autoEnabled=false;assert.equal(await save(),false);
  assert.equal(h.disk.get(KEY),before);
  assert.equal(h.disk.get(RECOVERY),undefined);
});

test('기기 백업/저장 실패 시 이전 계획 유지, 같은 초안 재시도 뒤 복구·보관 각 한 건',async()=>{
  const h=harness(),{save}=intent(h),before=h.disk.get(KEY);
  h.fail(RECOVERY);
  assert.match(await save(),/보관하지 못/);
  assert.equal(h.disk.get(KEY),before);
  assert.equal(h.disk.get(RECOVERY),undefined);
  h.fail(KEY);
  for(let j=0;j<2;j++)assert.match(await save(),/저장하지 못/);
  assert.equal(h.disk.get(KEY),before);
  assert.equal(h.run('state.futures.buyPlanArchive'),undefined);
  assert.equal(readDisk(h,RECOVERY).length,1);
  h.fail(null);assert.equal(await save(),true);
  assert.equal(readDisk(h,KEY).futures.buyPlanArchive.length,1);
  assert.equal(readDisk(h,RECOVERY).length,1);
  assert.match(await save(),/기록이 바뀌었습니다/);
  assert.equal(readDisk(h,KEY).futures.buyPlanArchive.length,1);
});

test('잠금을 기다리는 중 다른 탭에 완료 기록이 들어오면 재시작 저장을 거부한다',async()=>{
  const h=harness(),{save}=intent(h);
  h.hold();const pending=save();
  const incoming=readDisk(h,KEY);
  incoming.futures.positions[0].contracts++;
  incoming.futures.levels[0].tranches[1]={
    slot:1,price:1310,completed:true,executionPrice:1310,mergedMonth:'202612'
  };
  h.disk.set(KEY,JSON.stringify(incoming));
  h.release();
  assert.match(await pending,/기록이 바뀌었습니다/);
  assert.deepEqual(readDisk(h,KEY),incoming);
  assert.equal(h.disk.get(RECOVERY),undefined);
});

test('열어 둔 창에서 시세만 달라지면 원본을 바꾸지 않고 새 배분 확인을 요구한다',async()=>{
  const h=harness(),{draft,config,save}=intent(h),before=h.disk.get(KEY);
  h.context.nextQuote={stocks:{},updatedAt:'2026-11-02T02:00:00Z',futures:{'202612':{kind:'달러선물',asOf:'2026-11-02',close:1370,ma:{'25일선':1320,'32일선':1340}}}};
  h.run('priceData=nextQuote');
  assert.match(await save(),/시세가 바뀌어/);
  assert.equal(h.disk.get(KEY),before);
  assert.equal(h.disk.get(RECOVERY),undefined);
  const {context:c}=h,plan=c.futureAutoBuyPlan(c.futureBuyRestartSource(c.state.futures,config,h.run('priceData')));
  const preview=h.run('futureBuyRestartReview')(plan);
  assert.equal(await c.commitFutureBuyRestart(draft,config,preview,()=>true),true);
  const f=readDisk(h,KEY).futures;
  assert.equal(f.levels[0].tranches[0].price,1320);
  assert.equal(f.rebuy.currentPrice,1325,'재시작 때 손절 시세도 쓰지 않는다');
});

test('계획 창 비활성 또는 옛 회차 진입 차단, 켠 기능에서 자동 모드 확인 문구',()=>{
  const off=harness({enabled:false});off.open();
  assert.doesNotMatch(off.element('futurePlanDialog').innerHTML,/id="futurePlanRestart"/);
  assert.equal(intent(off).save(),false,'비활성 상태에서는 직접 저장 경로도 막는다');
  const old=fixture();delete old.futures.levels[0].tranches[0].mergedMonth;
  const blocked=harness({initial:old});blocked.open();
  assert.match(blocked.element('futurePlanDialog').innerHTML,/월물 밖 매수 기록/);
  assert.doesNotMatch(blocked.element('futurePlanDialog').innerHTML,/id="futurePlanRestart"/);
  const enabled=harness();enabled.open();
  assert.match(enabled.element('futurePlanDialog').innerHTML,/id="futurePlanRestart"/);
  enabled.element('futurePlanRestart').onclick();
  assert.match(enabled.element('futurePlanDialog').innerHTML,/기존 보유 계약·단순평균가·정산손익·손절 계획/);
  assert.match(enabled.element('futurePlanDialog').innerHTML,/1계약이면 종료가에 배정됩니다/);
});

test('확인 창 저장은 실제 핸들러에서 중복 제출을 막고 닫힌 초안은 확정하지 않는다',async()=>{
  for(const close of [false,true]){
    const h=harness();h.open();h.run('renderFutures=()=>{}');
    h.element('futurePlanRestart').onclick();
    const form=h.element('futurePlanForm'),dialog=h.element('futurePlanDialog');
    const submit=()=>form.onsubmit({preventDefault(){}});
    h.hold();submit();submit();
    assert.equal(h.element("futurePlanBody").inert,true);
    if(close)dialog.close();
    h.release();await new Promise(setImmediate);
    assert.equal(h.element("futurePlanBody").inert,false);
    const archive=readDisk(h,KEY).futures.buyPlanArchive;
    if(close){assert.equal(archive,undefined);assert.equal(h.disk.get(RECOVERY),undefined);}
    else{assert.equal(archive.length,1);assert.equal(readDisk(h,RECOVERY).length,1);assert.equal(dialog.open,false);}
  }
});

test('이미 동기화한 보관 항목을 유지하면서 직전 세대를 새 항목에 연결한다',async()=>{
  const initial=fixture();initial.futures.buyPlanEpoch='older-fixture';
  const archive={id:'older-fixture',archivedAt:'2026-10-02T01:00:00Z',rounds:[{line:'32일선',slot:1,executionPrice:1280,mergedMonth:'202612'}]};
  initial.futures.buyPlanArchive=[archive];
  const h=harness({initial});
  assert.equal(await intent(h).save(),true);
  const [saved,next]=readDisk(h,KEY).futures.buyPlanArchive;
  assert.deepEqual(saved,archive);
  assert.equal(next.previousEpoch,archive.id);
});

test('보관 목록은 접힌 읽기 전용이고 월물 삭제에는 활성 체결과 보관 체결을 구분한다',async()=>{
  const h=harness();
  assert.equal(await intent(h).save(),true);
  const f=h.context.state.futures;
  f.levels[0].tranches[0].completed=true;
  f.levels[0].tranches[0].mergedMonth='202612';
  f.buyPlanArchive[0].rounds[0].line='<x>';
  const plans=h.context.futureArchivedBuyPlans(f),closed=h.context.futureBuyArchiveCard(plans,false);
  assert.match(closed,/<details [^>]*id="futureBuyArchive">/);
  assert.doesNotMatch(closed,/1299|1,299/);
  const open=h.context.futureBuyArchiveCard(plans,true);
  assert.match(open,/&lt;x&gt;/);
  assert.match(open,/1,299.5원/);
  assert.doesNotMatch(open,/<(?:input|button)\b/);
  h.context.openFuturePositionDelete(0);
  assert.match(h.element('futurePositionDeleteDialog').innerHTML,/매수 1회 · 과거 보관 매수 1회 · 손절 1회/);
  const gone=h.context.deleteFuturePosition(f,0);
  assert.equal(h.context.canRestoreFuturePosition(f,gone),true);
  f.buyPlanEpoch='newer-fixture';
  assert.equal(h.context.restoreFuturePosition(f,gone),false);
  f.buyPlanEpoch='example-epoch';
  f.buyPlanArchive[0].rounds[0].executionPrice++;
  assert.equal(h.context.restoreFuturePosition(f,gone),false);
  assert.equal(f.buyPlanArchive[0].rounds[0].mergedMonth,'202612');
});

test('직접 설정에서 기준선 추가는 현재 모바일 계획 창의 시세를 채운다',()=>{
  const h=harness();h.open();
  h.context.nextQuote={stocks:{},updatedAt:'2026-11-02T02:00:00Z',futures:{'202612':{kind:'달러선물',asOf:'2026-11-02',close:1370,ma:{'42일선':1350}}}};
  h.run('priceData=nextQuote');
  h.element('futurePlanMode').onchange({target:{value:'manual'}});
  h.element('newLevelUnit').value='일선';h.element('newLevelPeriod').value='42';
  h.element('addLevel').onclick();
  assert.equal(h.run('futurePlanDraft.levels.at(-1).price'),1350);
  assert.equal(h.run('state.futures.levels.length'),2,'추가 버튼은 초안만 바꾼다');
});

test('오래된 일반 편집 창은 storage 이벤트 없이 다른 탭에서 바꾼 같은 설정의 세대를 취소하지 못한다',async()=>{
  const h=harness(),other=harness();
  h.open();
  h.run('futurePlanDraft.levels[0].price+=50');
  assert.equal(await intent(other,3).save(),true);
  const restarted=other.disk.get(KEY);
  assert.deepEqual(JSON.parse(restarted).futures.buyPlan,fixture().futures.buyPlan,'같은 설정으로 다시 시작한 경우를 검증한다');
  h.hold();
  h.element('futurePlanForm').onsubmit({preventDefault(){}});
  h.disk.set(KEY,restarted);
  h.release();await new Promise(setImmediate);
  assert.equal(h.disk.get(KEY),restarted);
  assert.equal(h.run('state.futures.buyPlanEpoch'),'example-epoch');
  assert.match(h.element('futurePlanError').textContent,/새로 시작한 기록/);
  assert.equal(h.element('futurePlanDialog').open,true);
});

test('일반 편집과 새로 시작 모두 잠금 대기가 30초를 넘으면 나중에 저장하지 않는다',async()=>{
  for(const enabled of [false,true]){
    const h=harness({enabled});h.open();h.run('renderFutures=()=>{}');
    if(enabled)h.element('futurePlanRestart').onclick();else h.run('futurePlanDraft.levels[0].price+=50');
    const form=h.element('futurePlanForm'),dialog=h.element('futurePlanDialog'),before=h.disk.get(KEY);
    h.hold();form.onsubmit({preventDefault(){}});await new Promise(setImmediate);
    assert.equal(h.element('futurePlanBody').inert,true);
    assert.equal(h.element('submitFuturePlan').disabled,true);
    assert.deepEqual([...h.timers.values()].map(x=>x.ms),[30000]);
    h.advance(30001);await new Promise(setImmediate);
    assert.equal(dialog.open,true);
    assert.equal(h.element('futurePlanBody').inert,false);
    assert.equal(h.element('submitFuturePlan').disabled,false);
    assert.match(h.element('futurePlanError').textContent,/시간이 초과/);
    h.release();await new Promise(setImmediate);
    assert.equal(h.disk.get(KEY),before);assert.equal(h.disk.get(RECOVERY),undefined);
    form.onsubmit({preventDefault(){}});await new Promise(setImmediate);
    assert.notEqual(h.disk.get(KEY),before);assert.equal(dialog.open,false);
  }
});

test('잠금 대기 중 취소하면 잠금이 풀려도 일반 편집과 새로 시작을 저장하지 않는다',async()=>{
  for(const enabled of [false,true]){
    const h=harness({enabled});h.open();h.run('renderFutures=()=>{}');
    if(enabled)h.element('futurePlanRestart').onclick();else h.run('futurePlanDraft.levels[0].price+=50');
    const form=h.element('futurePlanForm'),dialog=h.element('futurePlanDialog'),before=h.disk.get(KEY);
    h.hold();form.onsubmit({preventDefault(){}});await new Promise(setImmediate);
    const cancel=h.element('cancelFuturePlan');
    assert.equal(h.element('futurePlanBody').inert,true);
    assert.notEqual(cancel.disabled,true);cancel.onclick();assert.equal(dialog.open,false);
    h.release();await new Promise(setImmediate);
    assert.equal(h.disk.get(KEY),before);assert.equal(h.disk.get(RECOVERY),undefined);
  }
});
