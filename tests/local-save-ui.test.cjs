const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');

// 실제 자산 기록 없이 공유 저장소의 상태 알림과 화면 초기화를 연결한다.
function assetsPage(failed=false,extra={}){
  const nodes=new Map(),listeners=[];
  const node=id=>{
    if(!nodes.has(id))nodes.set(id,{hidden:false,textContent:'',className:'',click(){return this.onclick?.();},showModal(){this.open=true;}});
    return nodes.get(id);
  };
  const store={doc:{version:1},prices:null,status:{state:'off'},localSaveFailed:failed,localBackupNeeded:failed,priceRefreshing:false,
    config:()=>null,recovery:()=>[],subscribe:fn=>listeners.push(fn),start(){}};
  const context=vm.createContext({assetStore:store,splitNotices:{initialize(){}},el:node,all:()=>[],doc:store.doc,prices:null,nf2:new Intl.NumberFormat('ko-KR'),
    location:{hash:'#alloc'},history:{replaceState(){}},openTab(){},updateLedgerDividendFx(){},redrawIdle(){},addEventListener(){},setInterval(){},refreshAssetMarginHint(){},scrollTo(){},priceCollectionLate:()=>false,priceCollectionLateReason:()=>"",priceCollectionWeekendHint:()=>"",...extra});
  for(const file of ['js/data-validation.js','js/assets-start.js'])vm.runInContext(read(file),context);
  return {store,node,context,emit:type=>listeners.forEach(fn=>fn(type))};
}

test('자산 경고는 첫 로딩·저장 실패·회복에 맞춰 바뀌며 기존 JSON 백업 버튼을 실행한다',()=>{
  const h=assetsPage();assert.equal(h.node('localSaveWarning').hidden,true);
  h.store.localSaveFailed=true;h.store.localBackupNeeded=true;h.emit('local-save');
  assert.equal(h.node('localSaveWarning').hidden,false);
  assert.equal(h.node('assetLocalSaveMessage').textContent,'자산 기록을 이 기기 브라우저에 저장하지 못했습니다(저장 공간 부족 등). 페이지를 닫기 전에 JSON 백업을 받아 두세요.');
  assert.equal(h.node('assetLocalSaveExport').textContent,'JSON 백업');
  let exports=0;h.node('exportBtn').onclick=()=>exports++;h.node('assetLocalSaveExport').click();assert.equal(exports,1);
  for(const state of ['off','error','choose','pending','busy','done']){
    h.store.status={state,at:'가상 시각',message:'가상 오류'};h.emit('status');
    assert.equal(h.node('localSaveWarning').hidden,false,'동기화 성공은 저장 경고를 지우지 않음');
    assert.equal(h.node('syncStatus').textContent,'이 기기 저장 실패');assert.equal(h.node('syncDialogStatus').textContent,'이 기기 저장 실패');
  }
  h.store.localBackupNeeded=false;h.emit('change');
  assert.equal(h.node('localSaveWarning').hidden,true,'기기에 남은 값으로 원복하면 백업 권고만 해제');
  assert.equal(h.node('syncStatus').textContent,'이 기기 저장 실패');
  h.store.localSaveFailed=false;h.emit('local-save');
  assert.equal(h.node('localSaveWarning').hidden,true);assert.equal(h.node('syncStatus').textContent,'동기화 완료 · 가상 시각');
  assert.equal(assetsPage(true).node('localSaveWarning').hidden,false,'이미 실패한 상태로 초기화해도 표시');
});

test('두 페이지의 저장 경고는 접히는 머리 밖 본문 처음에 있고 모든 탭이 같은 경고를 공유한다',()=>{
  for(const file of ['index.html','assets.html']){
    const html=read(file),headerEnd=html.indexOf('</header>'),main=html.indexOf('<main>'),warning=html.indexOf('id="localSaveWarning"'),firstView=html.search(/<section id="\w+View"/);
    assert.ok(headerEnd<main&&main<warning&&warning<firstView,file);
    assert.match(html,/<div id="localSaveWarning" class="save-warning" role="alert" hidden>/);
    assert.equal((html.match(/id="localSaveWarning"/g)||[]).length,1,file);
  }
  const html=read('index.html');
  for(const id of ['plannerLocalSaveWarning','plannerLocalSaveMessage','plannerLocalSaveExport','assetLocalSaveWarning','assetLocalSaveMessage','assetLocalSaveExport'])assert.ok(html.includes(`id="${id}"`),id);
  const css=read('css/app.css'),warningCss=css.slice(css.indexOf('.save-warning{'),css.indexOf('\n',css.indexOf('.save-warning{')));
  assert.deepEqual([...new Set([...warningCss.matchAll(/var\((--[^)]+)\)/g)].map(m=>m[1]))].sort(),['--warn','--warn-line']);
  assert.doesNotMatch(warningCss,/#[\da-f]{3,8}\b|rgb\(/i,'밝고 어두운 테마의 기존 경고 토큰만 사용');
});

test('자산 화면 JSON 백업·보관 기록 파일 이름은 한국 날짜를 쓴다',()=>{
  const now=Date.parse('2026-11-07T22:00:00Z'),names=[];
  const h=assetsPage(false,{Date:class extends Date{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}},
    Blob:class{},URL:{createObjectURL:()=>'blob:test',revokeObjectURL(){}},setTimeout:()=>1,
    document:{createElement:()=>({click(){names.push(this.download);}})}});
  h.node('exportBtn').click();h.node('downloadRecovery').click();
  assert.deepEqual(names,['etf-planner-assets-2026-11-08.json','etf-planner-assets-recovery-2026-11-08.json']);
});

test('자산 화면 수집 지연 판정에 지금 시세 문서를 넘긴다(비트코인이 없으면 주말 예약 없음으로 본다)',()=>{
  const calls=[],prices={updatedAt:'2026-10-24T06:41:00+09:00',stocks:{'360750':{kind:'국내',asOf:'2026-10-23',close:1}}};
  const h=assetsPage(false,{prices,priceCollectionLate:(...args)=>{calls.push(args);return true;}});
  h.store.config=()=>({repo:'me/fake-data'});
  h.context.priceLine('');
  assert.equal(calls.at(-1)[0],prices.updatedAt);assert.equal(calls.at(-1)[2],prices);
  assert.match(h.node('priceRefreshStatus').textContent,/수집 지연$/);assert.equal(h.node('priceRefreshStatus').className,'late');
});

test('자산 화면: 비트코인 첫 조회가 실패해 오류만 남은 시세는 일요일에 지연을 표시하고 비트코인 키가 없으면 주말을 뺀다',()=>{
  const sunday=Date.parse('2026-10-25T20:00:00+09:00');
  const FixedDate=class extends Date{constructor(...a){super(...(a.length?a:[sunday]));}static now(){return sunday;}};
  const lateContext=vm.createContext({});vm.runInContext(read('js/price-collection.js'),lateContext); // 실제 판정 함수
  // 자산 시세 캐시 모양: assets-store.js acceptPrices는 종가가 없는 항목을 {error:true}로 키와 함께 남긴다(assets-store.test.cjs).
  for(const [stocks,late] of [[{'360750':{kind:'국내',asOf:'2026-10-23',close:1},'BTC-USD':{error:true}},true],[{'360750':{kind:'국내',asOf:'2026-10-23',close:1}},false]]){
    const prices={updatedAt:'2026-10-24T06:41:00+09:00',stocks};
    const h=assetsPage(false,{prices,Date:FixedDate,priceCollectionLate:lateContext.priceCollectionLate,priceCollectionLateReason:lateContext.priceCollectionLateReason,priceCollectionWeekendHint:lateContext.priceCollectionWeekendHint});
    h.store.config=()=>({repo:'me/fake-data'});
    h.context.priceLine('');
    assert.equal(h.node('priceRefreshStatus').className,late?'late':'',JSON.stringify(stocks));
    assert.equal(/ · 수집 지연$/.test(h.node('priceRefreshStatus').textContent),late);
    assert.equal(h.node('assetPriceStatus').textContent.includes("주말 비트코인 수집 예약"),late);
  }
});
