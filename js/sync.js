// 플래너 저장·GitHub 동기화·JSON 백업/복원. 시세 채우기는 prices.js, 분할매수·자산 기록은 assets-store.js.
// core.js 이름을 새로 사용하면 가짜 core 값으로 불러오는 tests/sync.test.cjs도 맞춘다.
const initialSnapshot = dataSnapshot();
const DATA_FILE = "etf-planner-data.json";
const DEFAULT_DATA_REPO = repoSecurity.defaultData;
// assets-store.js·valuation.js도 같은 키를 읽는다(시나리오는 etf-planner-scenarios.json); 이름 변경은 함께 적용.
const REPO_KEY = "etf-planner-data-repo";
const TOKEN_KEY = "etf-planner-github-token"; // 토큰은 기기별 localStorage 전용(Contents 읽기·쓰기).
const SYNC_BASE_KEY = "etf-planner-sync-base:";
const LAST_REPO_KEY = "etf-planner-last-data-repo";
const RECOVERY_KEY = "etf-planner-sync-recovery";
const PRICE_FILE = "etf-planner-prices.json"; // 데이터 저장소 Actions(KIS 시세 수집)가 올리는 시세 파일. 읽기만 한다(채우는 규칙은 prices.js)
const PRICE_KEY = "etf-planner-prices"; // 마지막으로 읽은 시세(채우기·표시에 쓰는 값과 ETag만). 이 기기에만 두고 동기화 기록에는 넣지 않는다
let priceData = null; try { priceData = JSON.parse(localStorage.getItem(PRICE_KEY) || "null"); if (!priceData?.stocks || !priceData.futures) priceData = null; } catch {}
if(priceData&&typeof goldEstimate==="object")priceData=goldEstimate.attachStatus(priceData,priceData);
let plannerActionsCache=typeof splitAuto==="object"?splitAuto.load(localStorage):null;
function plannerCorporateActions(){return typeof splitAuto==="object"?splitAuto.cached(plannerActionsCache,sync.repo||localStorage.getItem(REPO_KEY),priceData?.etag)||[]:[];}
let plannerChartDisk={value:readPlannerChartDisk()??null,local:false};
let plannerCharts=purchaseChartData.parse(plannerChartDisk.value),plannerChartWritePending=false;
function readPlannerChartDisk(){
  try{return localStorage.getItem(purchaseChartData.key);}catch{return undefined;}
}
function applyPlannerChartDisk(snapshot){
  plannerChartDisk=snapshot;
  plannerCharts=purchaseChartData.parse(snapshot.value);
  plannerChartWritePending=false;
  return true;
}
function reloadPlannerChartCache(disk=readPlannerChartDisk()){
  // 같은 기기 값은 다시 적용하지 않는다. 저장 실패로 최신 봉이나 삭제 결과가 메모리에만 남을 수 있다.
  if(disk===undefined||disk===plannerChartDisk.value)return false;
  return applyPlannerChartDisk({value:disk,local:false});
}
function writePlannerChartDisk(serialized,previous=plannerChartDisk){
  plannerChartWritePending=false;
  try{
    if(serialized===null)localStorage.removeItem(purchaseChartData.key);else localStorage.setItem(purchaseChartData.key,serialized);
    plannerChartDisk={value:serialized,local:true};
  }catch{
    // 이 탭이 쓴 값은 새 기준으로 삼고, 요청 이후 다른 탭에서 반영한 값은 보존한다.
    if(reloadPlannerChartCache())return true;
    if(plannerChartDisk!==previous&&!plannerChartDisk.local)return applyPlannerChartDisk(plannerChartDisk);
    plannerChartWritePending=serialized!==null;
  }
  return false;
}
const plannerChartContent=cache=>JSON.stringify([cache?.repo??null,cache?.entries??{}]);
function retryPlannerChartWrite(repo,etag){
  if(!plannerChartWritePending||plannerCharts?.repo!==repo||plannerCharts.etag!==etag)return false;
  const disk=readPlannerChartDisk();
  if(disk===undefined)return false;
  // storage 이벤트가 아직 도착하지 않았어도 다른 탭에서 바꾼 캐시를 우선한다.
  const before=plannerChartContent(plannerCharts);
  if(!reloadPlannerChartCache(disk))writePlannerChartDisk(JSON.stringify(plannerCharts));
  return before!==plannerChartContent(plannerCharts);
}
const plannerChartTickers=()=>purchaseChartData.plannedTickers(typeof assetStore==="undefined"?null:assetStore.doc?.allocation);
const plannerPurchaseHistory=ticker=>purchaseChartData.forTicker(plannerCharts,sync.repo,ticker);
function plannerPurchaseQuoteState(quotes){
  if(!quotes||quotes.repo&&quotes.repo!==sync.repo)return "missing";
  return quotes.repo===plannerCharts?.repo&&quotes.etag&&quotes.etag===plannerCharts.etag?"same":"separate";
}
let plannerPriceRead=null,plannerConnectionRevision=0;
let priceRefreshBusy=false, priceReadMessage="";
const noPlannerPriceFile="데이터 저장소에 시세 파일(etf-planner-prices.json)이 없어 현재가·기준가를 채우지 않습니다.";
// stored: 이 페이지가 마지막으로 읽거나 쓴 플래너 기록 원문(같은 브라우저의 다른 페이지가 그 뒤 저장했는지 비교, storePlanner·absorbPlanner).
// baseSha: base와 내용이 같은 저장소 파일 SHA(markSynced에서만 정함, 떠날 때 바로 올리기 flushPlanner 전용). sha는 충돌 대기·입력 중 보류 때도 최신 원격 값으로 바뀌므로 대신 쓰지 않는다.
// running: 진행 중인 syncNow·flushPlanner가 끝나면 풀리는 Promise(없으면 null).
const plannerTradeStorage=typeof tradeStorage==="object"?tradeStorage:null;
const plannerLocalRaw=()=>typeof readPlannerLocal==="function"?readPlannerLocal():localStorage.getItem(STORAGE_KEY);
let linkedTrade=null;
const sync = {token:"",repo:"",sha:"",base:"",baseSha:"",running:null,busy:false,again:false,blocked:false,failed:false,localFailed:false,checked:false,timer:null,redraw:false,waitTyping:false,stored:plannerLocalRaw()};
let tradeWaiting=0, plannerStatus="";
// 순서는 plans → futures → actions → rebuy → alerts → alertHistory → splitLog(readRemote도 같음). 미입력 선택 필드는 JSON에서 빠진다.
// tab·selectedPlan·selectedRebuy는 이 기기에만; 시세 캐시·화면 상태도 동기화 밖.
function snapshotOf(d){return JSON.stringify({plans:d.plans,futures:d.futures,actions:d.actions,rebuy:d.rebuy,alerts:d.alerts,alertHistory:d.alertHistory,splitLog:d.splitLog});} // 맨 위 initialSnapshot보다 먼저 쓰이므로 함수 선언
function dataSnapshot(){return snapshotOf(state);}
const repoOk = r => /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(r);
const connected = () => !!(sync.token && sync.repo);
const plannerOnline=()=>typeof navigator!=="object"||navigator.onLine!==false;
const plannerLeaveState=()=>{if(typeof pageLeave==="object")pageLeave.notifySyncState?.();};
function markPlannerPending(){
  if(connected()&&typeof pageLeave==="object")pageLeave.markPending?.("planner",sync.repo);
}
function hasPlannerPending(){
  return connected()&&typeof pageLeave==="object"&&!!pageLeave.hasPending?.("planner",sync.repo);
}
function clearPlannerTimer(){clearTimeout(sync.timer);sync.timer=null;}
let plannerResumeRunning=null,plannerResumeVisible=false;
const plannerCanResume=()=>plannerOnline()&&!sync.blocked&&
  (hasPlannerPending()||typeof assetStore==="object"&&assetStore.resumePending?.());
function resumePlanner(){
  if(plannerResumeRunning){
    if(!document.hidden)plannerResumeVisible=true;
    return plannerResumeRunning;
  }
  plannerResumeRunning=(async()=>{
    if(sync.running)await sync.running;
    if(!plannerCanResume())return;
    if(sync.running)return sync.running;
    if(!document.hidden)return syncNow();
    // 연결 복구는 종료 재전송과 분리하되, 숨은 탭에서는 충돌 창과 시세 조회를 열지 않는다.
    plannerHideAttempt=null;
    await flushPlanner({keepalive:true});
    if(plannerResumeVisible&&!document.hidden&&plannerCanResume())return syncNow();
  })().finally(()=>{plannerResumeRunning=null;plannerResumeVisible=false;});
  return plannerResumeRunning;
}
// 빈 기기만 처음 연결 때 자동 수신. rebuy·alerts가 있으면 비어 있지 않다.
// 옛 futures.rolls·targetProfit·actions도 이 판정에 보존한다(화면·계산에 다시 넣지 않음).
const isBlank = json => {const d=JSON.parse(json),f=d.futures||{},a=d.actions||{},al=a.allocation||{};return !(d.plans||[]).length&&!(f.positions||[]).length&&!(f.rolls||[]).length&&!Number(f.baselinePnl)&&f.baselinePnlWindow===undefined&&!Number(f.targetProfit)&&!f.note&&!f.rebuy&&!f.buyPlan&&!f.marginRateRecord&&!(f.buyPlanArchive||[]).length&&!(f.levels||[]).some(l=>Number(l.contracts)>0||Number(l.price)>0)&&!(a.buys||[]).some(b=>b.completed||b.actualKrw)&&!(a.adobeSales||[]).some(s=>s.completed||s.plannedShares||s.soldShares||s.priceUsd)&&!a.buyNote&&!a.adobeNote&&!al.completed&&!al.note&&!al.targetNasdaqPct&&!al.targetCoveredCallPct&&!d.rebuy&&!d.alerts&&!(d.splitLog||[]).length;};
function syncStatus(message){plannerStatus=message;renderSyncStatus();syncBadge();plannerLeaveState();}
function renderSyncStatus(){
  const message=tradeWaiting?"체결 저장 대기 중…":plannerStatus;
  $("syncStatus").textContent=message;$("syncDialogStatus").textContent=message;$("syncBtn").title=message;
}
// 동기화 버튼 아이콘 상태: off(연결 안 됨, 회전 아이콘 대신 빨간 ! 표시) · busy(도는 중) · ok(초록 점) · warn(주황 점, 확인 필요)
function syncBadge(){$("syncBtn").className="btn mini sync-btn "+(!connected()?"off":sync.failed||sync.blocked?"warn":sync.busy?"busy":"ok");priceRefreshControls();if(typeof renderPushConnectionStatus==="function")renderPushConnectionStatus();if(typeof splitDialog==="object")splitDialog.updateStatus();}
function priceRefreshControls(){
  for(const key of ["refreshPricesBtn","refreshPricesDialogBtn"]){const btn=$(key);btn.disabled=sync.busy||priceRefreshBusy;btn.ariaBusy=String(priceRefreshBusy);}
  const label=priceRefreshBusy?"시세 불러오는 중…":"시세 즉시 불러오기";
  $("priceRefreshLabel").textContent=label;$("refreshPricesDialogBtn").textContent=label;
}
function showPriceRefreshStatus(message,tone=""){
  const status=$("priceRefreshStatus");status.className=tone;status.textContent=message;
  $("priceRefreshDot").className=tone?"price-refresh-dot warn":"price-refresh-dot";
}
function scheduleSync(delay=1500){
  if(!connected())return;
  if(!sync.localFailed&&dataSnapshot()!==sync.base)markPlannerPending();
  if(sync.blocked||!plannerOnline())return;
  clearPlannerTimer();
  sync.timer=setTimeout(()=>{sync.timer=null;syncNow(false,document.hidden?{keepalive:true}:undefined);},delay);
}
// 같은 브라우저의 여러 페이지(탭·창·뒤로 가기로 복원한 화면·알림으로 다시 연 화면)는 state를 따로 들고 기기 기록(STORAGE_KEY)과 동기화 기준(SYNC_BASE_KEY)은 함께 쓴다.
// 옛 state를 가진 페이지가 그대로 덮어쓰면 다른 페이지의 체결·알림 삭제가 기기 기록에서 사라지고, 다음에 열 때 더 새 동기화 기준과 비교해 이 기기에서 지운 수정으로 보고
// 저장소까지 되돌린다(서버는 미완료 회차로 보고 재알림). 그래서 쓰기 전(storePlanner)·받을 때(absorbPlanner) 다른 페이지 기록과 합친다.
const PLANNER_FIELDS=["plans","futures","actions","rebuy","alerts","alertHistory","splitLog"]; // snapshotOf의 동기화 항목
const parsePlanner=text=>{try{const value=text?JSON.parse(text):null;return value&&typeof value==="object"&&!Array.isArray(value)?value:null;}catch{return null;}};
// 접기 키 정리는 화면의 낙관적 목록이 아니라 이 페이지가 확인한 기기 저장본만 따른다.
let plannerFoldRaw,plannerFoldDoc;
function plannerFoldSnapshot(){
  if(sync.localFailed||linkedTrade)return null;
  let raw;
  try{if(plannerTradeStorage?.pending())return null;raw=plannerLocalRaw();}catch{return null;}
  if(raw!==sync.stored)return null; // 다른 탭이 저장했다면 정상 병합·재렌더를 기다린다.
  if(raw!==plannerFoldRaw){plannerFoldRaw=raw;plannerFoldDoc=parsePlanner(raw);}
  return plannerFoldDoc;
}
// 새 계획·보관·보유·손절을 한쪽 기록으로 고른다. 선행 세대를 바꾼 쪽보다 기존 세대의 체결을 우선한다.
// 양쪽이 다시 시작했다면 이미 저장된 상대 쪽을 우선하고, 버리는 쪽은 기기 복구본에 남긴다.
let futureBuyRestartNotice="";
const futureBuyRestartBackupReason="달러선물 새로 시작 취소 전 기록";
const copyPlannerFutures=f=>JSON.parse(JSON.stringify(f));
const orderedPlannerFutures=f=>JSON.stringify(f,(_,v)=>v&&typeof v==="object"&&!Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])):v);
// 게시가 아닌 화면·계산에는 늘 실제 현물 결과를 쓴다. 시세 부족으로 판정이 멈췄을 때
// 다른 필드를 고친 게시가 기존 회차의 중지 이력 근거까지 지우지 않도록, 같은 계획의
// 자동값을 실제 시세 투영으로 대조한 뒤 입증된 누락만 원격 사본에 유지한다.
function preserveUnavailableFutureBuyPlan(chosen,raw,prices){
  if(!raw.buyPlan?.endLine||!chosen.buyPlan?.endLine||!Array.isArray(raw.levels)||!Array.isArray(chosen.levels)||
    raw.buyPlanEpoch!==chosen.buyPlanEpoch||
    priceMonth(raw,prices)!==priceMonth(chosen,prices))return chosen;
  const same=(a,b)=>orderedPlannerFutures(a)===orderedPlannerFutures(b);
  // 알림 켜기/끄기는 값 복원과 별개다. 현재 선택의 스위치와 재설정 시각은 그대로 둔다.
  const scope=f=>{
    // 기기 normalize는 옛 기록 끝에 기본 빈 선을 붙인다. 비교만 같은 모양으로 만들고 원래 회차 번호는 바꾸지 않는다.
    const view={levels:[...f.levels]};ensureFutureMovingLines(view);
    return [view.levels.map(({notify,...l})=>({...l,...(Array.isArray(l.tranches)?{
      tranches:l.tranches.map(({notify,...t})=>t)
    }:{})})),f.buyPlan,f.auto];
  };
  const oldShape=copyPlannerFutures(raw),projected=copyPlannerFutures(raw);
  if(!fillPrices({futures:projected},prices)||!same(scope(chosen),scope(projected)))return chosen;
  const oldPlan=futureAutoBuyPlan(raw),newPlan=futureAutoBuyPlan(projected);
  if(!newPlan.error&&!newPlan.waiting)return chosen;
  const quoteAt=Date.parse(prices.updatedAt),oldPaused=oldPlan.error||oldPlan.waiting;
  const evidence=oldPaused?futurePausedBuyPlanEvidence(raw,quoteAt):null;
  if(oldPaused&&!evidence)return chosen;
  const next=copyPlannerFutures(chosen),spot=futureDecisionEntry(prices);let lost=false;
  if(oldShape.levels.length!==projected.levels.length)return chosen;
  const matchValue=(row,actual,wire,field,key,line,derived)=>{
    const value=Number(row[field]);
    if(!derived||projected.auto?.[key]!==actual[field]||typeof actual[field]!=="number")return;
    row[field]=actual[field];
    // 확인한 양수는 새 값을 그대로 둔다. 표시용 0으로 바뀐 자동값만 옛 값을 원격에 남긴다.
    if(value>0&&actual[field]===0&&!(futureSpotLine(spot,line)>0)){
      wire[field]=value;
      (next.auto||={})[key]=value;lost=true;
    }
  };
  oldShape.levels.forEach((l,i)=>{
    const line=futureLineName(l);
    if(line&&next.levels[i])matchValue(l,projected.levels[i],next.levels[i],"price",line,line,Number(raw.auto?.[line])===Number(l.price));
  });
  const end=oldShape.buyPlan.endLine;
  if(end)matchValue(oldShape.buyPlan,projected.buyPlan,next.buyPlan,"endPrice",`buyPlanEnd:${end}`,end,true);
  oldShape.auto=projected.auto;
  // 원본과 현재 스냅샷의 회차·수량·완료·사용자 가격 설정이 같은 경우만 복원한다.
  if(!lost||!same(scope(oldShape),scope(projected)))return chosen;
  const reproduces=wire=>{
    if(evidence&&futurePausedBuyPlanEvidence(wire,quoteAt)?.priorEnd!==evidence.priorEnd)return false;
    const check=copyPlannerFutures(wire);fillPrices({futures:check},prices);
    return same(scope(check),scope(chosen));
  };
  if(reproduces(next))return next;
  if(!evidence)return chosen;
  // 다른 선의 최신 양수와 섞어 교차 근거가 사라지면 이미 확인한 원격의 자동가를 한 묶음으로 남긴다.
  // 편집값은 보존하며 바로 위와 똑같이 재투영할 수 있을 때만 이 게시 사본을 쓴다.
  const held=copyPlannerFutures(chosen);
  raw.levels.forEach((l,i)=>{if(held.levels[i])held.levels[i].price=l.price;});
  held.buyPlan.endPrice=raw.buyPlan.endPrice;held.auto=raw.auto;
  return reproduces(held)?held:chosen;
}
// 옛 탭은 같은 MA 자동 칸에 선물값을 쓴다. 화면과 원격의 차이가 전부 시세뿐이면 원격을 다시 쓰지 않는다.
function preserveRemoteFutureSignals(chosen,raw,prices){
  if(!chosen?.futures||!raw?.futures||!prices)return chosen;
  if(orderedPlannerFutures(chosen.futures)===orderedPlannerFutures(raw.futures))return chosen;
  const projected=copyPlannerFutures(raw.futures);
  if(!fillPrices({futures:projected},prices))return chosen;
  if(orderedPlannerFutures(projected)===orderedPlannerFutures(chosen.futures))return {...chosen,futures:raw.futures};
  const futures=preserveUnavailableFutureBuyPlan(chosen.futures,raw.futures,prices);
  return futures===chosen.futures?chosen:{...chosen,futures};
}
// 다른 기기가 더 새 시세를 받았다면 이 기기의 캐시만으로는 base를 같은 값으로 채울 수 없다.
// 기록에 남은 자동값으로 기존 시세 반영 함수를 재생한다. 전체 결과가 같을 때만 시세 갱신으로 인정한다.
function replayPlannerFuturesQuotes(source,observed){
  const next=copyPlannerFutures(source);
  const replay=(f,mark,line,close)=>{
    if(typeof mark?.at!=="string"||!Number.isFinite(Date.parse(mark.at)))return;
    fillFutureSignals(f,mark.at,line,close,false);
  };
  const endLine=next.buyPlan?.endLine,{rebuy,...plan}=next;
  replay(plan,observed.auto,(name,end)=>end
    ?(endLine===observed.buyPlan?.endLine?observed.auto?.[`buyPlanEnd:${name}`]:null)
    :observed.auto?.[name]);
  if(rebuy){
    const marks=observed.rebuy?.auto,floor=autoKey(rebuy.floorLine);
    replay({rebuy},marks,(name,end,isFloor)=>isFloor&&name===floor?marks?.floorPrice:marks?.[autoMark(name)],marks?.currentPrice);
    plan.rebuy=rebuy;
  }
  return Object.assign(next,plan);
}
// 월물 보유와 계획의 체결/회차 세대·보관·손절·재매수·교체를 따로 선택하면
// 완료 표시는 남지만 수량이 빠질 수 있다. 실제 정산 또는 체결이 경합할 때만 같이 선택한다.
const plannerFutureAccountKeys=["baselinePnl","baselinePnlWindow","positions","levels","buyPlan","buyPlanEpoch","buyPlanArchive","rebuy","rolls","auto"];
function plannerFutureAccount(f,keys=plannerFutureAccountKeys){
  const fields=Object.fromEntries(keys.filter(k=>Object.hasOwn(f,k)).map(k=>[k,f[k]]));
  if(fields.rebuy&&typeof fields.rebuy==="object"){
    const {note,...body}=fields.rebuy;fields.rebuy=body;
  }
  return fields;
}
function plannerSettlementPair(l,r,b){
  const was=orderedPlannerFutures(plannerFutureAccount(b));
  const windowChanged=f=>orderedPlannerFutures(f.baselinePnlWindow)!==orderedPlannerFutures(b.baselinePnlWindow);
  const changed=f=>{
    const actual=orderedPlannerFutures(plannerFutureAccount(f));
    return actual!==was&&actual!==orderedPlannerFutures(plannerFutureAccount(replayPlannerFuturesQuotes(b,f)));
  };
  return windowChanged(l)&&changed(r)||windowChanged(r)&&changed(l);
}
function plannerSelectedFutureQuotes(winner,other,prices){
  if(winner.buyPlanEpoch!==other.buyPlanEpoch||priceMonth(winner,prices)!==priceMonth(other,prices))return winner;
  const newer=(a,b)=>Number.isFinite(Date.parse(a?.at))&&(!Number.isFinite(Date.parse(b?.at))||Date.parse(a.at)>Date.parse(b.at));
  const auto=newer(other.auto,winner.auto)?other.auto:undefined;
  const rebuyAuto=newer(other.rebuy?.auto,winner.rebuy?.auto)?other.rebuy.auto:undefined;
  return auto||rebuyAuto?replayPlannerFuturesQuotes(winner,{auto,buyPlan:other.buyPlan,rebuy:{auto:rebuyAuto}}):winner;
}
// 증거금률 삭제도 수정과 같은 선택지다. 공용 병합은 보통 삭제보다 수정을 남기므로
// 이 선택 필드만 병합 중 null로 대조하고, 결과·백업에는 기존대로 필드 없이 남긴다.
function mergePlannerFields(local,remote,base,preferLocal,prices,pair=plannerSettlementPair(local.futures,remote.futures,base.futures)){
  const withMargin=doc=>({...doc,futures:{...doc.futures,marginRateRecord:doc.futures.marginRateRecord??null}});
  const useWindow=[local,remote,base].some(d=>d.futures.baselinePnlWindow!==undefined);
  const keys=pair?plannerFutureAccountKeys:["baselinePnl","baselinePnlWindow"];
  const pack=doc=>{
    const built=withMargin(doc);
    if(useWindow)for(const key of keys)delete built.futures[key];
    if(pair&&Object.hasOwn(doc.futures.rebuy??{},"note"))built.futures.rebuy={note:doc.futures.rebuy.note};
    return built;
  };
  const result=mergeThreeWay(pack(local),pack(remote),pack(base),preferLocal);
  if(useWindow){
    const bundle=doc=>orderedPlannerFutures(plannerFutureAccount(doc.futures,keys));
    const b=mergeThreeWay(bundle(local),bundle(remote),bundle(base),preferLocal);
    const side=[local,remote,base].find(doc=>bundle(doc)===b.value);
    const winner=pair?plannerSelectedFutureQuotes(side.futures,side===local?remote.futures:local.futures,prices):side.futures;
    const note=result.value.futures.rebuy?.note;
    if(pair)delete result.value.futures.rebuy;
    for(const key of keys)if(Object.hasOwn(winner,key))result.value.futures[key]=winner[key];
    if(pair&&result.value.futures.rebuy){
      const rebuy={...result.value.futures.rebuy};delete rebuy.note;
      if(note!==undefined)rebuy.note=note;
      result.value.futures.rebuy=rebuy;
    }
    if(b.conflicts.length){
      result.conflicts.push(["futures","baselinePnl"]);
      if(pair)result.futureSettlementPaired=true;
      // 정산을 선택하지 않은 것과 분할매수 재시작을 버린 것은 다르다.
      const loser=side===local?remote:local;
      if(pair&&loser.futures.buyPlanEpoch!==winner.buyPlanEpoch&&
        (loser.futures.buyPlanEpoch??null)!==(base.futures.buyPlanEpoch??null))result.futureRestartDiscarded=loser;
    }
  }
  if(result.value.futures.marginRateRecord===null){
    const futures={...result.value.futures};delete futures.marginRateRecord;
    result.value={...result.value,futures};
  }
  return result;
}
function withPlannerMonthPnl(next,local,remote,base,preferLocal){
  if(typeof futuresPnlMerge!=="function"||!next?.futures)return next;
  return {...next,futures:futuresPnlMerge(next.futures,local?.futures,remote?.futures,base?.futures,preferLocal)};
}
function mergePlannerFutures(local,remote,base,preferLocal,prices=plannerPricesForRecords(sync.repo)){
  if(typeof futuresPnlMerge!=="function")return mergePlannerFuturesCore(local,remote,base,preferLocal,prices);
  const withoutPnl=doc=>{
    if(!doc?.futures)return doc;
    const futures={...doc.futures};delete futures.monthPnlCheck;delete futures.monthPnlStarts;
    return {...doc,futures};
  };
  const result=mergePlannerFuturesCore(withoutPnl(local),withoutPnl(remote),withoutPnl(base),preferLocal,prices);
  if(result.futureRestartDiscarded)result.futureRestartDiscarded=result.futureRestartDiscarded.futures.buyPlanEpoch===local.futures.buyPlanEpoch?local:remote;
  return {...result,value:withPlannerMonthPnl(result.value,local,remote,base,preferLocal)};
}
function mergePlannerFuturesCore(local,remote,base,preferLocal,prices){
  const l=local?.futures,r=remote?.futures,b=base?.futures,epoch=f=>f?.buyPlanEpoch??null;
  if(!l||!r||!b)return mergeThreeWay(local,remote,base,preferLocal);
  const pair=plannerSettlementPair(l,r,b);
  if(pair||epoch(l)===epoch(r))return mergePlannerFields(local,remote,base,preferLocal,prices,pair);
  // 기본 기준선 추가 또는 같은 시세 반영만으로는 오래된 탭이 거래를 편집한 것으로 보지 않는다.
  const comparable=f=>{
    const doc={plans:[],futures:copyPlannerFutures(f)};
    // 요율 입력은 체결·손절·계획 변경이 아니므로 다른 기기의 재시작을 취소하지 않는다.
    delete doc.futures.marginRateRecord;
    normalize(doc);fillPrices(doc,prices);
    return doc.futures;
  };
  const before=comparable(b),was=orderedPlannerFutures(before);
  const changed=f=>{
    if(epoch(f)!==epoch(b))return true;
    const current=comparable(f),actual=orderedPlannerFutures(current);
    return actual!==was&&actual!==orderedPlannerFutures(replayPlannerFuturesQuotes(before,current));
  };
  const localChanged=changed(l),remoteChanged=changed(r);
  const keepLocal=!remoteChanged||localChanged&&epoch(l)===epoch(b),winner=keepLocal?l:r;
  const futures=localChanged!==remoteChanged?replayPlannerFuturesQuotes(winner,keepLocal?r:l):winner;
  // 재시작 경합의 보유·계획은 기존대로 한 원본을 쓰고, 독립적인 요율 쌍은 별도로 병합한다.
  const withMargin=source=>{
    const next={...futures};
    if(Object.hasOwn(source,"marginRateRecord"))next.marginRateRecord=source.marginRateRecord;
    else delete next.marginRateRecord;
    return next;
  };
  const result=mergePlannerFields({...local,futures:withMargin(l)},{...remote,futures:withMargin(r)},base,preferLocal,prices,false);
  if(!localChanged||!remoteChanged)return result;
  return {...result,futureRestartDiscarded:keepLocal?remote:local};
}
function backupFutureBuyRestart(discarded){
  if(!discarded)return;
  const snapshot=snapshotOf(discarded);
  if(!recoveryList().some(item=>item.recoveryReason===futureBuyRestartBackupReason&&snapshotOf(item)===snapshot))
    backupRecord(snapshot,futureBuyRestartBackupReason);
}
function announceFutureBuyRestart(discarded){
  if(discarded)futureBuyRestartNotice="다른 기기에 달러선물 변경이 있어 새로 시작을 취소했습니다. 확인 뒤 다시 시작하세요.";
}
// mine(이 페이지)에 theirs(다른 페이지)를 합친다. base는 이 페이지가 마지막으로 읽거나 쓴 기록(없으면 null). 동기화 항목은 기기 간 병합과 같은 mergeThreeWay
// (겹친 칸은 preferMine 쪽), 알림내역은 합집합(alertHistoryStore.merge: 삭제·읽음 유지), 탭·선택 계획 같은 화면 상태는 이 페이지 값. 원본은 바꾸지 않는다.
function mergePlannerPages(mine,theirs,base,preferMine,out={}){
  const view=d=>{if(!d)return undefined;const copy=JSON.parse(JSON.stringify(d));normalize(copy);return JSON.parse(snapshotOf(copy));};
  const m=mergePlannerFutures(JSON.parse(snapshotOf(mine)),view(theirs),view(base),preferMine),merged=m.value||{},next={...mine};
  out.discarded=m.futureRestartDiscarded;
  for(const key of PLANNER_FIELDS){if(merged[key]===undefined)delete next[key];else next[key]=merged[key];}
  if((mine.alertHistory||theirs?.alertHistory)&&typeof alertHistoryStore==="object")next.alertHistory=alertHistoryStore.merge(mine.alertHistory,theirs?.alertHistory);
  normalize(next);return next;
}
// 기기 기록에 쓴다. 다른 페이지가 그사이 쓴 기록이 있으면 합친 뒤 쓰고 true. 브라우저 저장이 실패하면 예외를 던지고 state도 바꾸지 않는다.
function withPlannerStorage(change){
  if(!plannerTradeStorage)return change();
  return plannerTradeStorage.runLocalWrite(change);
}
function storePlanner(next,preferMine=true,expected){
  return withPlannerStorage(()=>{
    if(plannerTradeStorage)checkPlannerStorage(expected);
    return storePlannerNow(next,preferMine);
  });
}
function storePlannerNow(next,preferMine,input){
  plannerTradeStorage?.requireReady();
  const raw=plannerLocalRaw(),theirs=raw!==null&&raw!==sync.stored?parsePlanner(raw):null;
  const original=next;
  if(input)next=preparePlannerInput(next,sync.stored,input);
  const restart={};
  if(theirs)next=mergePlannerPages(next,theirs,parsePlanner(sync.stored),preferMine,restart);
  backupFutureBuyRestart(restart.discarded);
  const text=JSON.stringify(next);localStorage.setItem(STORAGE_KEY,text);sync.stored=text;
  // 이미 그린 선물 입력의 처리기는 원본 객체를 참조한다. 성공한 캡처만 그
  // 객체에 반영하고, 다른 탭 병합일 때만 기존 경로대로 원본과 화면을 교체한다.
  const captured=!theirs&&next!==original;
  if(captured){
    if(next.futures.monthPnlCheck)original.futures.monthPnlCheck=next.futures.monthPnlCheck;
    if(next.futures.baselinePnlWindow!==original.futures.baselinePnlWindow)original.futures.baselinePnlWindow=next.futures.baselinePnlWindow;
    if(next.futures.monthPnlStarts)original.futures.monthPnlStarts=next.futures.monthPnlStarts;
    next=original;
  }
  state=next;
  if(dataSnapshot()!==sync.base)markPlannerPending();
  announceFutureBuyRestart(restart.discarded);return !!theirs||captured;
}
// 다른 페이지가 저장한 기록을 받는다(storage 알림·화면 복귀·뒤로 가기 복원·알림으로 이동·동기화 직전). 겹친 칸은 나중에 쓴 다른 페이지 값. 받았으면 true.
// 동기화 항목이 받은 기록과 같으면 다시 쓰지 않는다(페이지끼리 저장을 주고받지 않게). 기기 기록과 같아진 뒤에는 기기의 동기화 기준도 받아
// 기록·기준의 짝을 맞춘다(다른 페이지가 이미 올린 변경을 겹친 칸으로 묻지 않게).
function absorbPlanner(){
  if(linkedTrade)return false;
  if(plannerTradeStorage?.pending()&&!plannerTradeStorage.recover()){
    plannerTradeStorage.run(()=>{if(plannerTradeStorage.recover()&&absorbPlanner())redrawIdle();});
    return false;
  }
  const raw=plannerLocalRaw(),theirs=raw!==null&&raw!==sync.stored?parsePlanner(raw):null;
  if(theirs){
    const restart={},next=mergePlannerPages(state,theirs,parsePlanner(sync.stored),false,restart),copy=JSON.parse(raw);normalize(copy);
    // 복구본 없이는 두 탭 가운데 어느 쪽의 재시작도 버리지 않는다.
    try{backupFutureBuyRestart(restart.discarded);}catch(error){console.error(error);setLocalSaveFailed(true);return false;}
    sync.stored=raw;
    if(snapshotOf(next)!==snapshotOf(copy)){
      if(plannerTradeStorage){state=next;withPlannerStorage(()=>savePlannerNow(next));}
      else try{storePlanner(next);setLocalSaveFailed(false);}catch(error){setLocalSaveFailed(true);throw error;}
    }else state=next;
    announceFutureBuyRestart(restart.discarded);
    sync.redraw=true;
  }
  const base=!sync.localFailed&&sync.repo&&plannerLocalRaw()===sync.stored?localStorage.getItem(SYNC_BASE_KEY+sync.repo):null;
  if(base){if(base!==sync.base)sync.baseSha="";sync.base=base;} // 다른 페이지가 맞춘 기준이면 그 SHA를 모르므로 바로 올리기를 쓰지 않는다
  return !!theirs;
}
// 저장할 때 알림 글자용 종목 이름표(stock-names.js)도 이 기기에만 다시 만든다. 동기화 기록에는 넣지 않는다. 다른 페이지 기록을 합쳤으면 이 작업이 끝난 뒤 다시 그린다.
// 실패 중에는 기기 기록과 기준의 옛 짝을 남긴다. 실제 기록 저장이 회복된 뒤에만 메모리 기준도 쓴다.
function setLocalSaveFailed(failed){
  if(!failed&&sync.localFailed&&connected()){
    try{localStorage.setItem(SYNC_BASE_KEY+sync.repo,sync.base);}catch(error){console.error(error);failed=true;}
  }
  sync.localFailed=failed;
  renderLocalSaveWarning();
}
// 플래너 저장 실패와 공유 자산 백업 권고는 독립적이다. 백업은 기존 버튼과 같은 메모리 기록을 내려받는다.
function renderLocalSaveWarning(){
  const box=$("localSaveWarning");if(!box)return;
  const assetsNeedBackup=typeof assetStore!=="undefined"&&(assetStore.localBackupNeeded??assetStore.localSaveFailed);
  $("plannerLocalSaveWarning").hidden=!sync.localFailed;$("assetLocalSaveWarning").hidden=!assetsNeedBackup;
  $("plannerLocalSaveMessage").textContent="이 기기 브라우저에 기록을 저장하지 못했습니다(저장 공간 부족 등). 페이지를 닫기 전에 JSON 백업을 받아 두세요.";
  $("assetLocalSaveMessage").textContent="분할매수·자산 기록을 이 기기 브라우저에 저장하지 못했습니다. JSON 백업을 받아 두세요.";
  $("plannerLocalSaveExport").textContent="JSON 백업";$("assetLocalSaveExport").textContent="분할매수·자산 JSON 백업";
  $("plannerLocalSaveExport").onclick=()=>$("exportBtn").click();$("assetLocalSaveExport").onclick=()=>$("purchaseExport").click();
  box.hidden=!sync.localFailed&&!assetsNeedBackup;
}
// 월초 확정은 시세 파일 수집 시각(실제 시각의 하한)을 근거로 쓴다. 자산 화면이 같은 저장소의
// 시세 파일을 더 최근에 받았으면 그 수집 시각을 쓴다. 둘 다 같은 파일의 수집 시각이라 하한이다.
function plannerPnlEvidence(){
  const repo=plannerEditRepo(),planner=plannerEditPrices();
  const assets=repo&&typeof assetStore!=="undefined"&&assetStore.prices?.repo===repo?assetStore.prices:null;
  const at=p=>typeof futuresPnlProvenAt==="function"&&futuresPnlProvenAt(p)||-Infinity;
  return at(assets)>at(planner)?assets:planner;
}
function preparePlannerInput(next,before,input){
  if(typeof futuresPnlCapture!=="function"||!next.futures)return next;
  const parsed=parsePlanner(before),now=Date.now(),prices=plannerPnlEvidence();
  const tracked=typeof trackFuturesWindowOpening==="function"?trackFuturesWindowOpening(parsed?.futures,next.futures,prices,now):next.futures;
  const restored=input?.futureDeletionOpening?restoreFuturesDeletionOpening(tracked,input.futureDeletionOpening,prices,now):tracked;
  const futures=futuresPnlCapture(parsed?.futures,restored,now,prices);
  return futures===next.futures?next:{...next,futures};
}
function save(next,input,stillCurrent){
  if(linkedTrade){linkedTrade.planner=next??state;linkedTrade.input=input;return true;}
  const expected=stillCurrent?sync.stored:undefined;
  return withPlannerStorage(()=>{
    if(stillCurrent&&(expected!==sync.stored||expected!==plannerLocalRaw()||!stillCurrent()))return false;
    return savePlannerNow(next??state,input);
  });
}
function savePlannerNow(next,input){
  let merged=false,stored=false;
  try{plannerTradeStorage?.requireReady();merged=storePlannerNow(next,true,input);stored=true;setLocalSaveFailed(false);}catch(error){console.error(error);setLocalSaveFailed(true);}
  afterPlannerSave(merged);
  return stored;
}
function afterPlannerSave(merged=false){
  // 비동기 잠금을 기다렸다 저장한 경우, 화면을 다시 그리지 않아도 접기 키는 저장 성공 뒤 정리한다.
  if(typeof uiFolds==="object"){
    if(typeof pruneSaleFolds==="function")pruneSaleFolds();
    if(typeof pruneRebuyFolds==="function")pruneRebuyFolds(rebuyItems(state));
  }
  if(merged){sync.redraw=true;Promise.resolve().then(()=>{if(sync.redraw)redrawIdle();});}
  if(connected()&&!plannerTradeStorage?.pending()&&dataSnapshot()!==sync.base)scheduleSync();
  if(typeof stockNames==="object")stockNames.remember();
}
// 연동 체결을 준비하는 동안 일반 저장·동기화·성공 안내는 보류한다. 이미 입력 중이던 다른 값은 원복본에 포함한다.
function saveLinkedTrade(change){
  if(typeof assetStore.stageTrade!=="function")return change();
  if(!plannerTradeStorage){
    alert("체결 저장을 준비하지 못했습니다. 페이지를 새로고침해 주세요.");return false;
  }
  const raw=sync.stored, allocation=assetStore.tradeStamp();
  let warning="";
  const result=plannerTradeStorage.saveWhenReady(()=>{
    if(!plannerTradeStorage.recover()){warning=plannerTradeStorage.message;return false;}
    if(raw!==plannerLocalRaw()||allocation!==assetStore.tradeStamp()||!assetStore.tradeCurrent()){
      absorbPlanner();assetStore.absorbLocal();
      warning="다른 화면에서 기록이 바뀌었습니다. 확인한 뒤 체결을 다시 입력해 주세요.";return false;
    }
    return saveLinkedTradeNow(change,raw,()=>{warning=plannerTradeStorage.message;});
  },waiting=>{tradeWaiting+=waiting?1:-1;renderSyncStatus();plannerLeaveState();});
  const finish=saved=>{if(warning)alert(warning);return saved;};
  return result?.then?result.then(saved=>{sync.redraw=true;redrawIdle();return finish(saved);},error=>{
    if(error.message===plannerTradeStorage.unavailable)warning=error.message;
    else{
      if(error.message!==plannerTradeStorage.deferred)console.error(error);
      warning=plannerTradeStorage.deferred;
    }
    return finish(false);
  }):finish(result);
}
function saveLinkedTradeNow(change,raw,warn){
  const before=JSON.parse(JSON.stringify(state)), draft={notices:[]};
  let assets,stored=false;
  linkedTrade=draft;
  try{
    assets=assetStore.stageTrade(change);
    if(!assets.result||!draft.planner)return false;
    if(!assets.after){linkedTrade=null;stored=true;return save(draft.planner,draft.input);}
    if(draft.input)draft.planner=preparePlannerInput(draft.planner,raw);
    const after=JSON.stringify(draft.planner);
    const committed=plannerTradeStorage.commit([{name:STORAGE_KEY,before:raw,after},{name:assets.name,before:assets.before,after:assets.after}]);
    if(!committed){
      setLocalSaveFailed(true);assetStore.tradeSaveFailed();warn();return false;
    }
    state=draft.planner;sync.stored=committed[0];assets.after=committed[1];stored=true;
  }finally{
    linkedTrade=null;
    if(!stored)state=before;
  }
  setLocalSaveFailed(false);
  assetStore.acceptTrade(assets);
  afterPlannerSave();
  draft.notices.forEach(show=>show());
  return assets.result;
}
function afterLinkedTrade(show){if(linkedTrade)linkedTrade.notices.push(show);else show();}
// 복구본: 덮어쓰기(충돌 선택·JSON 복원) 전 기록을 이 기기에 최근 RECOVERY_LIMIT개까지 목록으로 남긴다(옛 한 개 형식도 목록으로 읽음).
// 각 항목은 그대로 JSON 복원할 수 있는 플래너 기록 + recoveryReason·exportedAt. 저장 공간이 모자라면 오래된 것부터 줄이고, 하나도 못 남기면 예외로 덮어쓰기를 멈춘다.
const RECOVERY_LIMIT = 5;
function recoveryList(){try{const v=JSON.parse(localStorage.getItem(RECOVERY_KEY)||"null");return (Array.isArray(v)?v:v?[v]:[]).filter(x=>x&&typeof x==="object"&&!Array.isArray(x));}catch{return [];}}
function backupRecord(json,reason){
  const list=[...recoveryList(),{...JSON.parse(json),recoveryReason:reason,exportedAt:new Date().toISOString()}];
  for(let n=Math.min(RECOVERY_LIMIT,list.length);;n--){try{localStorage.setItem(RECOVERY_KEY,JSON.stringify(list.slice(-n)));break;}catch(error){if(n<=1)throw error;}}
  renderRecovery();
}
const recordSummary = d => {const pos=Array.isArray(d?.futures?.positions)?d.futures.positions:[],n=pos.reduce((t,p)=>t+(Number(p?.contracts)>0?Number(p.contracts):0),0);return `계획 ${Array.isArray(d?.plans)?d.plans.length:0}개 · 달러선물 ${pos.length}개 월물${n?` ${n}계약`:""}`;};
const recordTime = at => {const t=Date.parse(at);return t?new Date(t).toLocaleString("ko-KR",{year:"numeric",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"";};
// 동기화 창의 복구본 목록(최근 것부터). 글자는 textContent로만 넣는다.
function renderRecovery(){
  const box=$("syncRecoveryList"),list=recoveryList().reverse();box.hidden=!list.length;
  box.replaceChildren(...(list.length?[Object.assign(document.createElement("p"),{className:"sync-details",textContent:`플래너 보관 기록 (이 기기에만 최근 ${RECOVERY_LIMIT}개까지 · 내려받아 JSON 파일 복원으로 되돌릴 수 있음)`})]:[]),...list.map(r=>{
    const row=Object.assign(document.createElement("p"),{className:"sync-details sync-recovery-row",textContent:`${recordTime(r.exportedAt)||"시각 없음"} · ${typeof r.recoveryReason==="string"?r.recoveryReason:"보관한 기록"} · ${recordSummary(r)} `});
    row.append(Object.assign(document.createElement("button"),{type:"button",className:"btn mini",textContent:"내려받기",onclick:()=>downloadJson(r,`etf-planner-recovery-${backupFileDay(r.exportedAt)||"record"}.json`)}));
    return row;
  }));
}
function downloadJson(value,name){const blob=new Blob([JSON.stringify(value,null,2)],{type:"application/json"}),a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
const toB64 = text => {const bytes=new TextEncoder().encode(text);let bin="";for(let i=0;i<bytes.length;i+=0x8000)bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));return btoa(bin);};
const fromB64 = b64 => repoSecurity.decodeBase64Text(b64);
function checkPlannerStorage(expected){
  const current=plannerTradeStorage.requireReady();
  if(expected!==undefined&&current!==expected)throw Object.assign(Error("다른 탭의 체결 기록이 바뀌었습니다."),{stale:true});
  return current;
}
async function gh(path,options={},expected,dispatch){
  const cfg={repo:sync.repo,token:sync.token};
  const beforeSend=()=>{if(sync.repo!==cfg.repo||sync.token!==cfg.token)throw Error("동기화 연결이 바뀌었습니다.");};
  const send=signal=>repoSecurity.dataRequest(cfg,path,signal?{...options,signal}:options);
  if(plannerTradeStorage)return plannerTradeStorage.request(send,{expected,write:options.method==="PUT",beforeSend,dispatch});
  const start=()=>{beforeSend();return {response:send()};};
  return (dispatch?await dispatch(start):start()).response;
}
// 업로드 전 비공개 저장소인지 확인하고 공개 저장소면 거부한다.
async function checkRepo(expected){
  const cfg={repo:sync.repo,token:sync.token};
  const send=()=>repoSecurity.checkPrivateDataRepo(cfg,{
    notFound:`저장소 ${cfg.repo}를 찾을 수 없습니다. 이름과 토큰에 고른 저장소를 확인해 주세요.`,
    publicRepo:`${cfg.repo}는 공개 저장소라 기록을 올리지 않았습니다. 비공개 저장소를 지정해 주세요.`
  });
  await (plannerTradeStorage?plannerTradeStorage.request(send,{expected}):send());
  if(cfg.repo===sync.repo&&cfg.token===sync.token)sync.checked=true;
}
async function readRemote(expected){
  const path=`/repos/${sync.repo}/contents/${DATA_FILE}`,response=await gh(path,{},expected);
  if(response.status===404)return {sha:"",snapshot:null};
  if(!response.ok)throw Error(`기록 읽기 실패 (${response.status})`);
  const meta=await response.json();
  let text=meta.encoding==="base64"&&meta.content?fromB64(meta.content):null;
  if(text===null){const raw=await gh(path,{headers:{Accept:"application/vnd.github.raw+json"}},expected);if(!raw.ok)throw Error(`기록 읽기 실패 (${raw.status})`);text=await raw.text();}
  let data;try{data=JSON.parse(text);}catch{throw Error("저장소의 기록 파일을 읽을 수 없습니다. 자동으로 덮어쓰지 않았습니다.");}
  externalData.planner(data);
  if(!data.actions)throw Error("저장소의 기록 파일 형식을 확인할 수 없습니다. 자동으로 덮어쓰지 않았습니다.");
  return {sha:meta.sha,snapshot:snapshotOf(data)};
}
// SHA로 다른 기기의 선행 저장(409/422)을 감지해 다시 읽는다.
async function writeRemote(snapshot,sha,expected,options){
  if(plannerTradeStorage?.pending())throw Error(plannerTradeStorage.message);
  const body={message:`기록 동기화 ${new Date().toISOString()}`,content:toB64(JSON.stringify(externalData.planner(JSON.parse(snapshot)),null,2)+"\n"),...(sha?{sha}:{})};
  const response=await gh(`/repos/${sync.repo}/contents/${DATA_FILE}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),...(options?.keepalive===true?{keepalive:true}:{})},expected);
  if(response.status===409||response.status===422){const error=Error("다른 기기가 먼저 저장했습니다. 다시 확인합니다.");error.stale=true;throw error;}
  if(!response.ok)throw Error(`기록 저장 실패 (${response.status})`);
  const result=await response.json();sync.sha=result.content?.sha||"";
  return result;
}
// 연결을 바꿔도 표시 캐시는 남을 수 있다. 기록을 채우거나 비교할 때는 출처가 확인된 시세만 쓴다.
function plannerPricesForRecords(repo){return repo&&priceData?.marginCalendarRepo===repo?priceData:null;}
// 저장소 없는 기기 전용 편집은 기존 캐시를 쓴다. 새 설정은 storage 이벤트가 오기 전에도 적용한다.
const plannerEditRepo=()=>localStorage.getItem(REPO_KEY)||"";
// 열린 초안은 저장소 이름이 돌아와도 연결을 바꾸기 전 초안과 구분한다.
const plannerEditScope=()=>JSON.stringify([plannerEditRepo(),plannerConnectionRevision]);
function plannerEditPrices(){
  const repo=plannerEditRepo(),current=repo?plannerPricesForRecords(repo):priceData;
  if(!current||!repo||typeof assetStore==="undefined")return current;
  return futuresCalendarEvidence(current,assetStore.latestPriceFile?.({repo}));
}
// 시세 파일 읽기: ETag로 바뀌었을 때만 받는다(안 바뀌면 304, 이 기기에 둔 시세가 옛 형식(PRICE_FORMAT)이면 다시 받음). 실패해도 동기화는 계속하고 지난 시세를 쓴다. 시세가 바뀌었으면 true.
// 플래너 탭 안에서는 자산 동기화도 같은 시세 요청을 기다린다. 한 응답에서 봉과 평가 시세를 함께 반영한다.
function readPrices(force=false,expected,allowed=()=>force||!document.hidden){
  if(!allowed())return false;
  const repo=sync.repo,token=sync.token;
  if(!force&&plannerPriceRead?.repo===repo&&plannerPriceRead.token===token)return plannerPriceRead.result;
  const request={repo,token};plannerPriceRead=request;
  const same=()=>plannerPriceRead===request&&sync.repo===repo&&sync.token===token&&localStorage.getItem(REPO_KEY)===repo&&localStorage.getItem(TOKEN_KEY)===token;
  return request.result=fetchPlannerPrices(request,force,same,expected,allowed);
}
function readPlannerAssetPrices(cfg,previousDoc){
  if(cfg.repo!==sync.repo||cfg.token!==sync.token)return false;
  if(previousDoc&&JSON.stringify(purchaseChartData.plannedTickers(previousDoc.allocation))===JSON.stringify(plannerChartTickers()))return false;
  return readPrices();
}
// 종가·월물·차트가 같은 파일에서 왔으므로, 뒤늦게 도착한 응답은 캐시를 쓰거나 지우기 전에 막는다.
function plannerPriceReadCurrent(cfg,read){
  return typeof assetStore==="undefined"||!assetStore.priceReadCurrent||assetStore.priceReadCurrent(cfg,read);
}
async function fetchPlannerPrices(cfg,force,same,expected,allowed){
  const chartDiskAtRequest=plannerChartDisk,assets=typeof assetStore==="undefined"?null:assetStore;
  let read,ticket,applied=false;
  try{
    // 옛 캐시·새 분할매수 종목은 304에서 봉을 받지 못한다. 다른 저장소 캐시도 ETag가 같으면 새 본문과 출처를 확인할 수 없으므로 조건부 조회하지 않는다.
    const etag=priceData?.etag,chartCovered=()=>purchaseChartData.covers(plannerCharts,cfg.repo,etag,plannerChartTickers());
    const dispatch=start=>{
      if(!allowed())throw Object.assign(Error(),{priceDeferred:true});
      if(assets?.dispatchPriceRead)
        return assets.dispatchPriceRead(cfg,same,value=>{
          ticket=value;read=cfg.read=ticket.read;
          if(!allowed())throw Object.assign(Error(),{priceDeferred:true});
          return start();
        },allowed);
      read=cfg.read=futuresPriceReadStamp(futuresPriceReadOf(priceData));return start();
    };
    const assetCovered=!assets||assets.prices?.repo===cfg.repo&&assets.prices.etag===etag&&!assets.prices.collectionSkipsUnconfirmed&&
      Object.hasOwn(assets.prices,"scheduledCollectionAt")&&Object.hasOwn(assets.prices,"collectionSkips")&&Object.hasOwn(assets.prices,"collectionSkipsAt")&&Array.isArray(assets.prices.usdCalendarDisputedDays)&&Object.hasOwn(assets.prices,"usdCalendarEvidenceAt");
    const deletion=priceScheduleDeletedThrough(assets?.connectedPriceCaches?.(cfg)??[]);
    const conditional=!force&&etag&&plannerPricesForRecords(cfg.repo)&&priceData.format===PRICE_FORMAT&&(!deletion||futuresPriceReadOf(priceData,true)>deletion)&&!priceData.collectionSkipsUnconfirmed&&Object.hasOwn(priceData,"scheduledCollectionAt")&&Object.hasOwn(priceData,"collectionSkips")&&Object.hasOwn(priceData,"collectionSkipsAt")&&Object.hasOwn(priceData,"usdFuturesCalendar")&&Object.hasOwn(priceData,"usdFuturesSettlements")&&Object.hasOwn(priceData,"futuresPnlCollectedAt")&&Array.isArray(priceData.usdCalendarDisputedDays)&&Object.hasOwn(priceData,"usdCalendarEvidenceAt")&&chartCovered()&&assetCovered&&(typeof splitAuto!=="object"||splitAuto.cached(plannerActionsCache,cfg.repo,etag)!==null);
    const path=`/repos/${cfg.repo}/contents/${PRICE_FILE}`,headers={Accept:"application/vnd.github.raw+json"};
    let requestTag=conditional?etag:"";
    let response=await gh(path,{headers:requestTag?{...headers,"If-None-Match":requestTag}:headers},expected,dispatch);
    if(!same())return false;
    // 요청을 공유하는 동안 원격 계획이 추가될 수 있다. 200은 수신 시점의 계획으로 추출하고 304는 한 번만 다시 받는다.
    if(response.status===304&&conditional&&!chartCovered()){
      await assets?.discardPriceRead?.(cfg,ticket);ticket=null;
      if(!same()||!allowed())return false;
      requestTag="";
      response=await gh(path,{headers},expected,dispatch);
      if(!same())return false;
    }
    const text=response.status!==304&&response.status!==404&&response.ok?await response.text():null;
    const apply=async outcome=>{
      applied=true;
      if(!same())return false;
      if(response.status===304){
        if(requestTag&&(!plannerPriceReadCurrent(cfg,read)||assets?.confirmPriceRead&&
          !assets.confirmPriceRead(cfg,requestTag,read,response.headers?.get?.("ETag"),priceData,next=>{priceData=next;}))){priceStatus();return false;}
        outcome.confirmed=!!requestTag;
        const chartsChanged=requestTag&&chartCovered()&&retryPlannerChartWrite(cfg.repo,requestTag);
        priceStatus();return !!chartsChanged;
      }
      if(response.status===404){
        if(!plannerPriceReadCurrent(cfg,read)||await assets?.priceReadUnclear?.(cfg,read)||!same()){
          if(same())priceStatus();return false;
        }
        outcome.confirmed=true;
        const calendarProof=plannerPricesForRecords(cfg.repo);
        // 시세 키를 지울 수 없으면 메모리와 봉을 먼저 지우지 않는다.
        localStorage.removeItem(PRICE_KEY);
        let had=!!priceData||plannerCharts?.repo===cfg.repo;
        if(plannerCharts?.repo===cfg.repo)plannerCharts=null;
        const disk=readPlannerChartDisk();
        if(purchaseChartData.parse(disk)?.repo===cfg.repo){
          plannerChartDisk={value:disk,local:true}; // 404로 무효화한 기기 값은 삭제 실패 뒤에도 다시 적용하지 않는다.
          had=writePlannerChartDisk(null)||had;
        }
        priceData=null;if(typeof splitAuto==="object")plannerActionsCache=splitAuto.remember(localStorage,cfg.repo,"",null);if(typeof assetStore!=="undefined")assetStore.acceptPrices(cfg,null,"",true,read,{calendarProof});if(typeof refreshOpenPlanQuotes==="function")refreshOpenPlanQuotes();priceStatus(noPlannerPriceFile);if(typeof splitNotices==="object")splitNotices.render();return had;
      }
      if(!response.ok)throw Error(`시세 읽기 실패 (${response.status})`);
      let doc;try{doc=JSON.parse(text);}catch{throw Error("시세 파일을 읽을 수 없습니다.");}
      if(!same()||!plannerPriceReadCurrent(cfg,read)||await assets?.priceReadUnclear?.(cfg,read)||!same()){
        if(same())priceStatus();return false;
      }
      if(!doc?.stocks||typeof doc.stocks!=="object"||Array.isArray(doc.stocks))throw Error("시세 파일 형식을 확인할 수 없습니다.");
      outcome.confirmed=true;
      return acceptPlannerPrices(cfg,doc,response.headers?.get?.("ETag")||"",chartDiskAtRequest,read);
    };
    return await (assets?.finishPriceRead?assets.finishPriceRead(cfg,ticket,apply):apply({confirmed:false}));
  }catch(error){if(same()&&!error?.priceDeferred)priceStatus(`시세 확인 실패 · ${error.message}`);return false;}
  finally{if(!applied)await assets?.discardPriceRead?.(cfg,ticket);if(plannerPriceRead===cfg)plannerPriceRead=null;}
}
function acceptPlannerPrices(cfg,doc,etag,chartDiskAtRequest=plannerChartDisk,read=futuresPriceReadStamp(futuresPriceReadOf(priceData)),manual=false){
  if(!manual&&!plannerPriceReadCurrent(cfg,read))return false;
  const assets=typeof assetStore==="undefined"?null:assetStore;
  const applied=assets?.priceReadStamp?.(cfg)??futuresPriceReadStamp(futuresPriceReadOf(priceData));
  const observed=manual?Math.max(read,assets?.latestPriceRequest?.(cfg)??0):read;
  // 원본에서 검증한 차트용 봉은 이 기기에 따로 둔다. prices.js의 축약 결과는 기존대로 사용한다.
  const sameCalendar=priceData?.marginCalendarRepo===cfg.repo?priceData:null,slim=keepNewerFx(slimPrices(doc),sameCalendar),
    calendar=futuresCalendarSnapshot(doc.usdFuturesCalendar,sameCalendar?.usdFuturesCalendar,doc.updatedAt,doc.usdCalendarDisputedDays,
      assets?.latestPriceFile?.(cfg),sameCalendar),
    priceSchedule=priceScheduleSnapshot(doc,read,manual,[sameCalendar,...(assets?.connectedPriceCaches?.(cfg)??[assets?.latestPriceFile?.(cfg)])],etag),
    next={...(typeof goldEstimate==="object"?goldEstimate.attach(slim,doc):slim),...calendar,...priceSchedule,
      futuresPnlCollectedAt:typeof futuresPnlProofStamp==="function"?futuresPnlProofStamp(doc.updatedAt):null,
      usdFuturesSettlements:typeof futuresPnlSettlements==="function"?futuresPnlSettlements(doc.usdFuturesSettlements):{},marginCalendarRepo:cfg.repo,futuresRead:applied,futuresPoll:observed,etag},plain=d=>JSON.stringify({...d,etag:"",futuresRead:undefined,futuresPoll:undefined,scheduledCollectionAt:undefined,collectionSkips:undefined,collectionSkipsAt:undefined,collectionSkipsUnconfirmed:undefined,collectionSkipsRead:undefined,collectionSkipsReset:undefined,priceDeletedThrough:undefined}),changed=!priceData||plain(priceData)!==plain(next);
  const before=JSON.stringify(plannerCorporateActions());
  const tickers=plannerChartTickers(),charts=tickers.length?purchaseChartData.extract(doc,cfg.repo,etag,tickers):null;
  const previous=plannerCharts?.repo===cfg.repo?plannerCharts?.entries:null;
  const chartsChanged=JSON.stringify(previous||{})!==JSON.stringify(charts?.entries||{});
  const chartSourceChanged=plannerCharts?.repo!==charts?.repo;
  const saveCharts=chartsChanged||chartSourceChanged||plannerCharts?.etag!==charts?.etag;
  // 주 시세 캐시 쓰기가 실패하면 시세·봉을 섞거나 이 응답의 기준가를 채우지 않는다.
  localStorage.setItem(PRICE_KEY,JSON.stringify(next));
  plannerCharts=charts;
  if(typeof splitAuto==="object")plannerActionsCache=splitAuto.remember(localStorage,cfg.repo,etag,doc);
  priceData=next;
  const assetsChanged=typeof assetStore!=="undefined"&&assetStore.acceptPrices(cfg,doc,etag,true,read,{manual,applied,priceSchedule});
  const serialized=charts?JSON.stringify(charts):null;
  const priorToWrite=plannerChartContent(plannerCharts);
  if(saveCharts||serialized!==plannerChartDisk.value)writePlannerChartDisk(serialized,chartDiskAtRequest);
  const diskChanged=priorToWrite!==plannerChartContent(plannerCharts);
  if(typeof refreshOpenPlanQuotes==="function")refreshOpenPlanQuotes();
  priceStatus();if(typeof splitNotices==="object")splitNotices.render();return changed||assetsChanged||chartsChanged||chartSourceChanged||diskChanged||before!==JSON.stringify(plannerCorporateActions());
}
// 저장 대기 중인 종목을 먼저 동기화한 뒤 실제 수집을 요청한다. 수집 결과가 확인되기 전에는 마지막 시세를 유지한다.
async function refreshPrices(){
  if(sync.busy||priceRefreshBusy)return;
  if(!connected()){priceStatus("먼저 동기화 설정에서 데이터 저장소와 토큰을 연결해 주세요.");$("syncDialog").showModal();return;}
  const repo=sync.repo,token=sync.token,revision=plannerConnectionRevision;
  const same=()=>revision===plannerConnectionRevision&&sync.repo===repo&&sync.token===token
    &&localStorage.getItem(REPO_KEY)===repo&&localStorage.getItem(TOKEN_KEY)===token;
  priceRefreshBusy=true;priceRefreshControls();showPriceRefreshStatus("시세 수집 준비 중…");
  try{
    if(dataSnapshot()!==sync.base&&!sync.blocked)await syncNow(true);
    if(sync.blocked||sync.failed)throw Error("먼저 기록 동기화를 완료한 뒤 시세를 수집해 주세요.");
    if(typeof assetStore!=="undefined"&&assetStore.status?.state==="pending"){
      await assetStore.sync();if(assetStore.status.state==="error")throw Error("먼저 분할매수·자산 기록 동기화를 완료한 뒤 시세를 수집해 주세요.");
    }
    if(!same())throw Error("연결 설정이 바뀌었습니다. 다시 시세를 불러와 주세요.");
    const chartDiskAtRequest=plannerChartDisk;
    const cfg={repo,token},assets=typeof assetStore==="undefined"?null:assetStore;
    const dispatch=send=>{
      const issue=ticket=>({ticket,response:send()});
      return assets?.dispatchPriceRead?assets.dispatchPriceRead(cfg,same,issue):issue({read:futuresPriceReadStamp(futuresPriceReadOf(priceData))});
    };
    const result=await collectPricesNow(cfg,showPriceRefreshStatus,same,dispatch,ticket=>assets?.discardPriceRead?.(cfg,ticket));
    const checkConnection=()=>{
      if(!same())throw Error("연결 설정이 바뀌었습니다. 다시 시세를 불러와 주세요.");
    };
    const apply=async outcome=>{
      checkConnection();
      const superseded=assets?.manualPriceReadCurrent&&!assets.manualPriceReadCurrent(cfg,result.doc,result.read);
      const unclear=await assets?.priceReadUnclear?.(cfg,result.read);
      checkConnection();
      if(unclear){priceStatus(priceCollectionDeferred,false,true);return;}
      if(superseded)return true;
      // 내 파일 조회보다 먼저 나간 요청만 취소한다. 나중에 발행한 조회는 404나 파일 교체를 확인할 수 있다.
      if(plannerPriceRead?.read<=result.read)plannerPriceRead=null;
      outcome.confirmed=true;if(acceptPlannerPrices(cfg,result.doc,result.etag,chartDiskAtRequest,result.read,true))sync.redraw=true;
      if(fillPrices(state,plannerPricesForRecords(repo))){save();sync.redraw=true;}
      if(!priceReadMessage){
        const message=(typeof assetStore!=="undefined"?assetStore.missingPriceMessage:"")||result.message;
        priceStatus(message,!message,true);
      }
    };
    const superseded=await (assets?.finishPriceRead?assets.finishPriceRead(cfg,result.ticket,apply):apply({confirmed:false}));
    if(superseded){
      const outOfDate=file=>file&&(file.futuresFileMissing?!!priceData||plannerCharts?.repo===repo:
        !priceData||priceData.marginCalendarRepo!==repo||futuresPriceReadOf(file)>futuresPriceReadOf(priceData));
      checkConnection();
      let file=assets.latestPriceFile(cfg),failure="";
      // 첫 조회가 다른 탭 확인에 밀리면 한 번만 다시 읽는다. 같은 ETag의 304여도
      // 늦은 응답의 순서는 올려 주지 않고, 기준가·봉을 포함한 원본을 새 순번으로 받는다.
      // 네트워크 대기는 반영 잠금 밖에서 하고, 실패한 조회를 무조건 반복하지 않는다.
      for(let attempt=0;attempt<2&&outOfDate(file);attempt++){
        const applied=await readPrices(true);
        checkConnection();
        if(applied)sync.redraw=true;
        file=assets.latestPriceFile(cfg);
        if(priceReadMessage&&priceReadMessage!==noPlannerPriceFile){failure=priceReadMessage;break;}
      }
      // 종료 안내와 별개로, 이 탭이 현재 저장소에서 실제 반영한 시세로만 계획 기준가를 채운다.
      if(fillPrices(state,plannerPricesForRecords(repo))){save();sync.redraw=true;}
      if(outOfDate(file)&&file.futuresFileMissing){
        priceStatus(`${failure||"시세 확인 실패"} · 최신 확인: 시세 파일 없음. 이 탭에 아직 반영하지 못했습니다.`,false,true);
        return;
      }
      if(failure||outOfDate(file)){
        priceStatus(failure||"시세 확인 실패 · 더 새 시세를 아직 불러오지 못했습니다.",false,true);
        return;
      }
      priceStatus(priceData?undefined:noPlannerPriceFile,false,true);
    }
  }catch(error){priceStatus(`시세 확인 실패 · ${error.message}`,false,true);}
  finally{priceRefreshBusy=false;syncBadge();if(sync.redraw)redrawIdle();if(sync.again&&!sync.blocked)scheduleSync(300);}
}
// 시세 줄: 종목 수(비트코인 제외)·달러선물 월물 수·현물 환율·비트코인(BTC-USD, 달러) 현재가
function priceStatus(message,completed=false,refreshResult=false){const d=priceData,at=Date.parse(d?.updatedAt),fx=fxEntry(d),btc=btcEntry(d),stocks=Object.values(d?.stocks||{}).filter(e=>e?.kind!=="코인").length;
  const now=new Date(),updated=Number.isFinite(at)?new Date(at):null;
  const late=!message&&connected()&&priceCollectionLate(d?.updatedAt,now,d); // 정기 수집이 늦어짐(예약 실행 누락·지연) — price-collection.js
  const lateReason=late?priceCollectionLateReason(d,now):"",weekendHint=late?priceCollectionWeekendHint(d,now):"";
  const day=updated&&updated.toDateString()!==now.toDateString()?`${updated.toLocaleDateString("ko-KR",{month:"numeric",day:"numeric"})} `:"";
  const time=updated?.toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  $("priceRefreshTime").textContent=updated?`${day}${time} 시세 기준`:"시세 기준 대기";
  $("refreshPricesBtn").title=message||(late?`시세 즉시 불러오기 · 수집 지연 · ${lateReason}${weekendHint?` · ${weekendHint}`:""}`:"시세 즉시 불러오기");
  priceReadMessage=message||"";
  const recent=updated?` · 최근 수집 ${updated.toLocaleString("ko-KR",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})}`:"";
  const success=completed?`시세 불러오기 완료${recent}`:"";
  const notice=message||(late?`${success?`${success} · `:""}수집 지연`:success);
  // 자동 조회는 시세 상세·오류만 갱신한다. 버튼 옆 안내는 수동 요청의 진행·최종 결과가 맡는다.
  if(!priceRefreshBusy||refreshResult)showPriceRefreshStatus(notice,message?"warning":late?"late":"");
  $("priceStatus").textContent=message||(d?`시세 파일${at?` ${new Date(at).toLocaleString("ko-KR",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})} 갱신`:""} · 종목 ${stocks}개 · 달러선물 ${Object.keys(d.futures).length}개 월물 · ${fx?`현물 환율 ${priceRound(fx.close,2)}원 (${fx.asOf}${fx.stale?" · 조회 실패":""}${priceOld(fx)?" · 지난 시세":""})`:"현물 환율 없음(기존 값 유지)"}${btc?` · 비트코인 $${priceRound(btc.close,2).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} (${btc.asOf} UTC${btc.stale?" · 조회 실패":""}${priceOld(btc)?" · 지난 시세":""})`:""}. 현재가·이동평균선 기준가·달러 계획 환율을 자동으로 채웁니다.${late?` ${lateReason} 그동안 시세와 알림도 늦을 수 있으며, 시세 즉시 불러오기로 바로 받을 수 있습니다.`:""}${weekendHint?` ${weekendHint}`:""}`:"");}
// 입력 중인 칸(글자·숫자·선택, 동기화 창의 연결 칸은 제외). 다른 기기 기록을 적용하면 화면을 다시 그리며 저장하지 않은 입력이 지워지고
// 그 칸의 저장 버튼도 바뀌기 전 기록에 묶이므로, 적용(자동 병합·충돌 창 포함)은 칸에서 나올 때까지 미루고 focusout에서 다시 동기화한다.
function typingIn(el){return !!el&&(el.tagName==="TEXTAREA"||el.tagName==="SELECT"||el.tagName==="INPUT"&&!["checkbox","radio","button","submit","file"].includes(el.type))&&!el.closest?.("#syncDialog");}
function holdForTyping(){if(!typingIn(document.activeElement))return false;sync.waitTyping=true;syncStatus("입력 중 · 끝나면 동기화");return true;}
// 시세가 바뀌어 다시 그릴 때 입력 중인 칸이 있으면 다음 동기화까지 미룬다(쓰던 메모·숫자가 지워지지 않게).
function redrawIdle(){
  const el=document.activeElement;
  if(typeof refreshOpenPlanQuotes==="function")refreshOpenPlanQuotes(el);
  if(el&&/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))return;
  sync.redraw=false;render();
}
function markSynced(snapshot,sha){
  sync.base=snapshot;if(sha!==undefined)sync.sha=sha;sync.baseSha=sync.sha; // 호출부는 읽은 파일 그대로(sha 전달)이거나 방금 올린 파일(writeRemote가 sha 갱신)이다
  if(!sync.localFailed)try{localStorage.setItem(SYNC_BASE_KEY+sync.repo,snapshot);}catch(error){console.error(error);setLocalSaveFailed(true);}
  try{localStorage.setItem(LAST_REPO_KEY,sync.repo);}catch(error){console.error(error);setLocalSaveFailed(true);}
  // 다른 탭이나 진행 중 입력이 더 최신이면 기준만 기록하고 재전송 표식은 보존한다.
  if(connected()&&!sync.localFailed&&dataSnapshot()===snapshot&&plannerLocalRaw()===sync.stored&&typeof pageLeave==="object"){
    pageLeave.clearPending?.("planner",sync.repo);
  }
  syncStatus(`동기화 완료 · ${new Date().toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit"})}`);
}
// 병합: 원격에 rebuy·alerts가 없으면 이 기기 값 유지. 빈 목록도 지우려면 {items:[]}·{rules:[]}로 저장.
// 기기 기록에 쓰기 직전 다른 페이지가 저장한 칸은 그 페이지 값을 둔다(storePlanner).
function applyRemote(snapshot,expected){
  const install=()=>{
    if(plannerTradeStorage)checkPlannerStorage(expected);
    const incoming=externalData.planner(JSON.parse(snapshot)),next={...state,...incoming};normalize(next);
    try{storePlannerNow(next,false);setLocalSaveFailed(false);}catch(error){setLocalSaveFailed(true);throw error;}
    if(typeof refreshOpenPlanQuotes==="function")refreshOpenPlanQuotes();
    render();
  };
  return plannerTradeStorage?plannerTradeStorage.run(install):install();
}
// 충돌 창: 겹친 곳(overlap = mergeThreeWay 경로, 없으면 지난 동기화 기준이 없는 기기)과 양쪽 계획·월물 수. 저장소 기록을 기본(첫 버튼)으로 둔다.
const CONFLICT_AREAS={plans:"분할매도",futures:"달러선물",rebuy:"재매수",alerts:"알림 설정",actions:"이전 기록",alertHistory:"알림내역",splitLog:"액면분할 이력"};
function chooseConflict(local,remote,overlap=[]){return new Promise(resolve=>{
  const dialog=$("conflictDialog"),summary=json=>recordSummary(JSON.parse(json)),areas=[...new Set(overlap.map(path=>CONFLICT_AREAS[path[0]]||"기타"))].join("·");
  $("conflictMessage").textContent=`${areas?`두 기기에서 같은 곳(${areas})을 다르게 고쳤습니다.`:"이 기기와 저장소의 기록이 다릅니다(지난 동기화 기준이 없는 기기)."} 이 기기: ${summary(local)} / 저장소: ${summary(remote)}.`;
  let done=false;const finish=value=>{if(done)return;done=true;dialog.close();resolve(value);};
  $("keepLocal").onclick=()=>finish("local");$("keepRemote").onclick=()=>finish("remote");$("conflictLater").onclick=()=>finish("later");
  dialog.onclose=()=>finish("later");dialog.showModal();
});}
function installRecords(cfg,next,expected,assetMerge){
  return plannerTradeStorage.run(()=>{
    recordsSync.verify(expected);
    const planner={...state,...next.planner};normalize(planner);
    fillPrices({futures:planner.futures},plannerPricesForRecords(cfg.repo));
    const beforePlanner=plannerLocalRaw(),beforeAssets=tradeStorage.read(recordsSync.localKeys.assets);
    const plannerChanged=dataSnapshot()!==snapshotOf(planner),assetChanged=!recordsSync.same(next.assets,assetStore.doc);
    const changes=[];
    if(plannerChanged)changes.push({name:STORAGE_KEY,before:beforePlanner,after:JSON.stringify(planner)});
    if(assetChanged)changes.push({name:recordsSync.localKeys.assets,before:beforeAssets,after:JSON.stringify(next.assets)});
    const written=changes.length?tradeStorage.commit(changes):[];
    if(!written){setLocalSaveFailed(true);assetStore.tradeSaveFailed();throw Error(tradeStorage.message);}
    if(plannerChanged){state=planner;sync.stored=written[0];sync.redraw=true;}
    // 현재 기기에 두 문서를 반영한 뒤 원격 기준도 한 키에 함께 기록한다.
    recordsSync.markBase(cfg,next);
    setLocalSaveFailed(false);
    markSynced(snapshotOf(planner),"");
    assetStore.acceptRecords(cfg,assetChanged?next.assets:null,written.at(-1),assetMerge);
    sync.blocked=false;
    return true;
  });
}
// 요청 옵션은 시작 시 정하되, 별도 조회나 선택을 띄울 수 있는지는 사용하는 순간 다시 판단한다.
const plannerForeground=options=>options?.keepalive!==true&&!document.hidden;
function syncPlannerRecords(beforePriceCollection=false,skipPrices=false,options){
  if(!connected()||sync.blocked||!plannerOnline())return;
  if(sync.running)return sync.running;
  if(priceRefreshBusy&&beforePriceCollection!==true){sync.again=true;return;}
  const revision=plannerConnectionRevision,cfg={repo:sync.repo,token:sync.token},same=()=>revision===plannerConnectionRevision&&sync.repo===cfg.repo&&sync.token===cfg.token;
  cfg.current=same;
  const priceWork=()=>!skipPrices&&plannerForeground(options);
  sync.busy=true;sync.again=false;sync.failed=false;sync.waitTyping=false;clearPlannerTimer();
  sync.running=Promise.resolve().then(async()=>{
    syncStatus("동기화 확인 중…");assetStore.recordsStatus("busy");
    const capture=()=>plannerTradeStorage.run(()=>{
      checkPlannerStorage();absorbPlanner();assetStore.absorbLocal();
      if(sync.localFailed||assetStore.localSaveFailed)throw Error(tradeStorage.message);
      return recordsSync.stamp();
    });
    const opening=await capture();
    if(priceWork()){
      const [pricesChanged]=await Promise.all([
        readPrices(false,opening[0]),
        typeof readPushConfig==="function"?readPushConfig(opening[0]):null,
        typeof readAlertHistory==="function"?readAlertHistory(opening[0]):null
      ]);
      if(pricesChanged)sync.redraw=true;
    }
    const expected=await capture();
    if(!same())return;
    const local={planner:JSON.parse(dataSnapshot()),assets:JSON.parse(JSON.stringify(assetStore.doc))};
    const base={planner:recordsSync.base(cfg,"planner"),assets:recordsSync.base(cfg,"assets")};
    let assetMerge,restartDiscarded;
    await recordsSync.run(cfg,expected,async raw=>{
      restartDiscarded=undefined;
      if(!same())return null;
      if(raw.planner)externalData.planner(raw.planner);
      if(raw.assets)externalData.assets(raw.assets);
      const remote={planner:raw.planner,assets:cleanAssets(raw.assets)};
      if(!remote.planner){
        const last=localStorage.getItem(LAST_REPO_KEY);
        if(last&&last!==cfg.repo&&!plannerForeground(options))return null; // 새 저장소 동의는 보이는 화면에서만 받는다.
        if(last&&last!==cfg.repo&&!confirm(`이전에 쓰던 저장소(${last})와 다릅니다. 이 기기 기록을 ${cfg.repo}에 새로 저장할까요?`)){
          sync.blocked=true;syncStatus("다른 저장소 확인 전 · 이 기기에만 저장 중");return null;
        }
      }
      const prices=plannerPricesForRecords(cfg.repo);
      let l=pricedSnapshot(snapshotOf(local.planner),prices),r=remote.planner?pricedSnapshot(snapshotOf(remote.planner),prices):null;
      let b=base.planner?pricedSnapshot(snapshotOf(base.planner),prices):null;
      if(typeof alignAlertHistorySnapshots==="function")({local:l,remote:r,base:b}=alignAlertHistorySnapshots(l,r,b,false));
      const L={...local,planner:JSON.parse(l)},R={...remote,planner:r?JSON.parse(r):null},B={...base,planner:b?JSON.parse(b):null};
      const units=linkedRecords.overlap(L,R,B);
      const assetContent=assets=>assets?cleanAssets(JSON.parse(JSON.stringify(assets))):null;
      const initialAssets=R.assets&&!B.assets&&ASSET_SECTIONS.some(section=>L.assets?.[section]&&R.assets[section]&&
        !recordsSync.same({...L.assets[section],savedAt:""},{...R.assets[section],savedAt:""}));
      const noPlannerBase=R.planner&&!B.planner&&l!==r&&!isBlank(l)&&!(!hadStoredState&&l===initialSnapshot);
      const merged=R.planner&&B.planner?mergePlannerFutures(L.planner,R.planner,B.planner,undefined,prices):null;
      const overlaps=[...(merged?.conflicts||[]),...units.conflicts];
      let side;
      if(noPlannerBase||initialAssets||overlaps.length){
        if(!plannerForeground(options)){syncStatus("기록 차이 확인 필요 · 다음 접속에서 다시 확인합니다.");return null;}
        if(holdForTyping())return null;
        sync.blocked=true;syncStatus("기록 차이 확인 필요 · 자동 저장 대기");
        side=await chooseConflict(l,r||l,overlaps);
        if(!same())return null;
        if(side==="later"){syncStatus("기록 차이 확인 전 · 이 기기에만 저장 중");return null;}
        // 현재 선택에는 답했다. 게시가 경합해 다시 판단할 때는 최신 충돌로 새로 확인한다.
        sync.blocked=false;
        recordsSync.verify(expected);
        backupRecord(side==="local"?r||l:l,side==="local"?"이 기기 기록을 선택하기 전 저장소 기록":"저장소 기록을 선택하기 전 이 기기 기록");
      }
      if(!same())return null;
      const selectedMerge=merged&&side==="remote"?mergePlannerFutures(L.planner,R.planner,B.planner,false,prices):merged;
      const source=!R.planner?L.planner:!B.planner&&side?(side==="local"?L.planner:R.planner):selectedMerge?.value??R.planner;
      restartDiscarded=selectedMerge?.futureRestartDiscarded;
      const chosen=R.planner&&!B.planner?withPlannerMonthPnl(source,L.planner,R.planner,B.planner,side==="local"):source;
      const planner=JSON.parse(JSON.stringify(chosen)), choices=units.select(planner,side);
      const assetBasis=initialAssets?(side==="local"?R.assets:L.assets):B.assets;
      const linkedBasis=[L.assets,R.assets,B.assets].every(assets=>assets?.allocation);
      assetMerge=(typeof purchaseHistory==="object"?purchaseHistory.merge:mergeAssets)(assetContent(L.assets),assetContent(R.assets),assetContent(assetBasis),linkedBasis?choices:undefined,
        linkedBasis&&linkedRecords.detachedSaleTransition?.(B,L,R));
      // 보유량을 대조할 기준이 없으면 선택한 반영 기록 전부가 들어 있는 한쪽 자산 배분만 쓴다.
      if(!linkedBasis&&choices.size){
        const sources=side?[side==="local"?L:R]:L.assets?.allocation?[L,R]:[R,L];
        const chosen=sources.find(({assets})=>[...choices].every(([key,value])=>recordsSync.same(assets?.allocation?.trades?.[key],value)));
        if(!chosen)throw Error("체결 기록과 같은 쪽에서 보유량을 확인할 수 없어 동기화를 보류했습니다.");
        const allocation=chosen.assets?.allocation;
        if(allocation)assetMerge.doc.allocation=assetContent({allocation}).allocation;else delete assetMerge.doc.allocation;
      }
      if(priceWork()&&assetMerge.doc.allocation&&fillBases(assetMerge.doc.allocation,assetStore.prices))assetMerge.doc.allocation.savedAt=new Date().toISOString();
      const changesLocal=!recordsSync.same(L.planner,planner)||!recordsSync.same(L.assets,assetMerge.doc);
      if(changesLocal&&holdForTyping())return null;
      const next={planner:preserveRemoteFutureSignals(planner,raw.planner,prices),assets:assetMerge.doc};
      await linkedRecords.assertPairedForSync(next,{base:B,remote:R},()=>recordsSync.verify(expected));
      if(!same()||(changesLocal&&holdForTyping()))return null;
      if(restartDiscarded)await plannerTradeStorage.run(()=>{recordsSync.verify(expected);backupFutureBuyRestart(restartDiscarded);});
      return next;
    },async (next,stamp)=>{
      if(!same())return false;
      const installed=await installRecords(cfg,next,stamp,assetMerge);
      if(installed&&restartDiscarded){announceFutureBuyRestart(restartDiscarded);sync.redraw=true;}
      return installed;
    },options);
  }).catch(error=>{
    if(!same())return;
    if(error.stale){sync.again=true;syncStatus("다른 기기 저장 확인 중…");}
    else{sync.failed=true;syncStatus(`${sync.localFailed?"이 기기 저장 실패":"이 기기 저장됨"} · ${error.message}`);}
    assetStore.recordsStatus("error",error.message);
  }).finally(()=>{
    sync.running=null;sync.busy=false;syncBadge();plannerLeaveState();if(sync.redraw)redrawIdle();
    if(typeof renderPushSetup==="function")renderPushSetup();
    if(sync.again&&!sync.blocked&&!sync.failed&&!sync.waitTyping)scheduleSync(300);
  });
  return sync.running;
}
async function syncNow(beforePriceCollection=false,options){
  if(typeof recordsSync==="object")return syncPlannerRecords(beforePriceCollection,options?.keepalive===true,options);
  if(!connected()||!plannerOnline())return;
  if(sync.running){sync.again=true;return sync.running;}
  if(sync.busy||(priceRefreshBusy&&beforePriceCollection!==true)){sync.again=true;return;}
  const repo=sync.repo,token=sync.token,same=()=>sync.repo===repo&&sync.token===token;
  let finish;sync.running=new Promise(resolve=>finish=resolve);
  sync.busy=true;sync.again=false;sync.failed=false;sync.waitTyping=false;clearPlannerTimer();syncStatus("동기화 확인 중…");
  try{
    const expected=plannerTradeStorage?await plannerTradeStorage.run(()=>{const revision=checkPlannerStorage();absorbPlanner();return revision;}):(absorbPlanner(),undefined);
    const current=()=>!plannerTradeStorage||!plannerTradeStorage.pending()&&plannerTradeStorage.revision()===expected;
    const verify=()=>{if(!current())throw Object.assign(Error("다른 탭의 체결 기록이 바뀌었습니다."),{stale:!plannerTradeStorage.pending()});};
    if(!sync.checked){await checkRepo(expected);if(!same())return;}
    const {sha,snapshot:raw}=await readRemote(expected);if(!same())return;
    verify();
    if(plannerForeground(options)&&await readPrices(false,expected))sync.redraw=true;
    if(!same())return;
    verify();
    if(plannerForeground(options)&&typeof readPushConfig==="function")await readPushConfig(expected);
    if(!same())return;
    verify();
    if(plannerForeground(options)&&typeof readAlertHistory==="function")await readAlertHistory(expected);
    if(!same())return;
    verify();absorbPlanner();
    const prices=plannerPricesForRecords(repo);
    if(plannerForeground(options)&&fillPrices(state,prices)){
      try{await storePlanner(state,true,expected);setLocalSaveFailed(false);}catch(error){if(error.stale||!current())throw error;console.error(error);setLocalSaveFailed(true);}
      sync.redraw=true;
    }
    sync.sha=sha;
    // 로컬·원격·base를 같은 시세로 채운 뒤 비교(시세 갱신만으로 충돌 창이 뜨지 않음). settle은 채운 원격 값도 저장.
    let remote=pricedSnapshot(raw,prices),local=dataSnapshot(),base=pricedSnapshot(sync.base,prices),merged=null;
    if(typeof alignAlertHistorySnapshots==="function"){
      const align=()=>{if(plannerTradeStorage)checkPlannerStorage(expected);return alignAlertHistorySnapshots(dataSnapshot(),remote,base);};
      ({local,remote,base}=plannerTradeStorage?await plannerTradeStorage.run(align):align());
    }
    const publishSnapshot=json=>raw?snapshotOf(preserveRemoteFutureSignals(JSON.parse(json),JSON.parse(raw),prices)):json;
    const settle=async json=>{verify();const actual=publishSnapshot(json);if(actual===raw)markSynced(json,sha);else{await writeRemote(actual,sha,expected,options);if(!same())return;markSynced(json);}sync.blocked=false;};
    if(remote===local)await settle(local);
    else if(remote===null){
      const last=localStorage.getItem(LAST_REPO_KEY);
      if(last&&last!==repo&&!plannerForeground(options))return;
      if(last&&last!==repo&&!confirm(`이전에 쓰던 저장소(${last})와 다릅니다. 이 기기 기록을 ${repo}에 새로 저장할까요?`)){
        sync.blocked=true;syncStatus("다른 저장소 확인 전 · 이 기기에만 저장 중");return;
      }
      await writeRemote(local,"",expected,options);if(!same())return;markSynced(local);sync.blocked=false;
    }
    else if(local===base||(!base&&(isBlank(local)||(!hadStoredState&&local===initialSnapshot)))){if(holdForTyping())return;await applyRemote(remote,expected);await settle(remote);}
    else if(remote===base)await settle(local);
    else if(base&&!(merged=mergePlannerFutures(JSON.parse(local),JSON.parse(remote),JSON.parse(base),undefined,prices)).conflicts.length){
      // 양쪽이 지난 동기화 뒤 서로 다른 칸만 바꿨으면 묻지 않고 합친다(계획·알림·재매수 종목은 항목별, 달러선물 보유·손절처럼 함께 바뀌는 칸은 겹치면 묻는다).
      const json=snapshotOf(merged.value);if(holdForTyping())return;
      backupFutureBuyRestart(merged.futureRestartDiscarded);
      await applyRemote(json,expected);await settle(json);
      if(merged.futureRestartDiscarded){announceFutureBuyRestart(merged.futureRestartDiscarded);sync.redraw=true;}
    }
    else{
      if(holdForTyping())return;
      if(!plannerForeground(options)){syncStatus("기록 차이 확인 필요 · 다음 접속에서 다시 확인합니다.");return;}
      sync.blocked=true;syncStatus("기록 차이 확인 필요 · 자동 저장 대기");
      const choice=await chooseConflict(local,remote,merged?.conflicts);
      if(!same())return;
      if(choice==="local"||choice==="remote")sync.blocked=false;
      verify();
      const selectSettlement=merged?.futureRestartDiscarded||merged?.futureSettlementPaired;
      const selectedMerge=choice==="remote"&&selectSettlement
        ?mergePlannerFutures(JSON.parse(local),JSON.parse(remote),JSON.parse(base),false,prices):merged;
      const restartDiscarded=selectedMerge?.futureRestartDiscarded;
      const selectFutures=json=>{
        const selected=JSON.parse(json);
        if(selectSettlement)selected.futures=selectedMerge.value.futures;
        return snapshotOf(withPlannerMonthPnl(selected,JSON.parse(local),JSON.parse(remote),base?JSON.parse(base):null,choice==="local"));
      };
      if(choice==="remote"){backupRecord(dataSnapshot(),"저장소 기록을 선택하기 전 이 기기 기록");backupFutureBuyRestart(restartDiscarded);const chosen=selectFutures(remote);await applyRemote(chosen,expected);await settle(chosen);}
      else if(choice==="local"){
        const latest=await readRemote(expected);if(latest.snapshot!==raw)throw Error("선택하는 동안 저장소 기록이 바뀌었습니다. 다시 동기화해 주세요.");
        if(!same())return;
        backupRecord(raw,"이 기기 기록을 선택하기 전 저장소 기록");
        const current=selectFutures(dataSnapshot());backupFutureBuyRestart(restartDiscarded);
        await writeRemote(publishSnapshot(current),latest.sha,expected,options);if(!same())return;
        if(current!==dataSnapshot())await applyRemote(current,expected);
        markSynced(current);sync.blocked=false;
      }
      else syncStatus("기록 차이 확인 전 · 이 기기에만 저장 중");
      if(restartDiscarded&&["local","remote"].includes(choice)){announceFutureBuyRestart(restartDiscarded);sync.redraw=true;}
    }
  }catch(error){if(error.stale){sync.again=true;syncStatus("다른 기기 저장 확인 중…");}else{sync.failed=true;syncStatus(`${sync.localFailed?"이 기기 저장 실패":"이 기기 저장됨"} · ${error.message}`);}}
  finally{sync.running=null;finish();sync.busy=false;syncBadge();plannerLeaveState();if(sync.redraw)redrawIdle();if(typeof renderPushSetup==="function")renderPushSetup();if(sync.failed||sync.waitTyping)return;if(sync.again&&!sync.blocked)scheduleSync(300);else if(connected()&&!sync.blocked&&dataSnapshot()!==sync.base)scheduleSync();}
}
// 화면을 숨기거나 떠날 때(visibilitychange hidden·pagehide) 이 기기 수정만 바로 올린다. 일반 동기화처럼 저장소 기록·시세·알림을 먼저 읽지 않고 PUT 한 번.
// sha는 baseSha만 쓴다: 저장소가 그대로면 '저장소=기준, 이 기기만 수정'이라 일반 동기화도 이 기기 기록을 올린다. 그 뒤 다른 기기가 저장했으면
// GitHub가 409/422로 거절해 덮어쓰지 않고, 일반 동기화(sync.again → 다시 확인, 화면 복귀)가 기존 병합·충돌 확인 규칙으로 맞춘다.
// 충돌 대기·저장소 확인 전·기준 SHA 없음·바뀐 것 없음이면 올리지 않는다. 진행 중인 동기화가 있으면 끝난 뒤 다시 판단한다(두 이벤트가 와도 PUT 한 번).
// 올렸는데 페이지가 닫혀 응답을 못 받으면 다음 동기화가 저장소=이 기기 기록으로 보고 기준만 맞춘다. 올렸으면 true.
function plannerLeavePending(){return !plannerTradeStorage?.pending()&&connected()&&!sync.blocked&&(sync.busy||dataSnapshot()!==sync.base);}
let plannerHideAttempt=null;
async function flushPlanner(options){
  clearPlannerTimer(); // 숨김과 pagehide가 연달아 와도 디바운스 요청을 남기지 않는다.
  if(connected()&&!sync.localFailed&&dataSnapshot()!==sync.base)markPlannerPending();
  if(options?.keepalive&&connected()&&plannerOnline()&&!sync.blocked&&!sync.localFailed){
    const stamp=JSON.stringify([sync.repo,dataSnapshot(),localStorage.getItem(STORAGE_KEY),
      typeof assetStore==="object"?assetStore.leaveSnapshot?.():null]);
    if(plannerHideAttempt===stamp)return sync.running;
    plannerHideAttempt=stamp;
  }
  if(sync.running)return sync.running;
  if(plannerTradeStorage?.pending()||!connected()||!plannerOnline()||sync.blocked||sync.localFailed)return false;
  if(typeof recordsSync==="object"){
    if(assetStore.localSaveFailed)return false;
    const assetsPending=assetStore.leavePending?.()||assetStore.status.state==="pending"||
      (typeof pageLeave==="object"&&pageLeave.hasPending?.("assets",sync.repo));
    if(dataSnapshot()===sync.base&&!assetsPending&&!hasPlannerPending())return false;
    return syncPlannerRecords(false,true,options);
  }
  if(!sync.checked||!sync.baseSha)return false;
  const repo=sync.repo,token=sync.token,same=()=>sync.repo===repo&&sync.token===token;
  let finish;sync.running=new Promise(resolve=>finish=resolve);
  let sent=false;
  try{
    const prepare=()=>{
      if(!same()||plannerTradeStorage?.pending()||sync.blocked)return null;
      absorbPlanner();
      const local=dataSnapshot();if(local===sync.base||!sync.baseSha)return null;
      return {local,sha:sync.baseSha,expected:plannerTradeStorage?.revision()};
    };
    const write=plannerTradeStorage?await plannerTradeStorage.run(prepare):prepare();
    if(!write)return false;
    sync.busy=true;sync.failed=false;syncStatus("동기화 확인 중…");
    await writeRemote(write.local,write.sha,write.expected,options);
    if(same())markSynced(write.local);
    sent=true;
  }catch(error){
    if(!same())return false;
    if(error.stale){sync.again=true;syncStatus("다른 기기 저장 확인 중…");}
    else{sync.failed=true;syncStatus(`${sync.localFailed?"이 기기 저장 실패":"이 기기 저장됨"} · ${error.message}`);}
  }finally{
    sync.running=null;finish();sync.busy=false;syncBadge();plannerLeaveState();
    if(!sync.failed){if(sync.again&&!sync.blocked)scheduleSync(300);else if(connected()&&!sync.blocked&&dataSnapshot()!==sync.base)scheduleSync();}
  }
  return sent;
}
function loadConfig(connectionChanged=false){
  const repo=localStorage.getItem(REPO_KEY)||"",token=localStorage.getItem(TOKEN_KEY)||"";
  if(connectionChanged||repo!==sync.repo||token!==sync.token){
    plannerPriceRead=null;
    plannerConnectionRevision++;
  }
  if((!repo||!token)&&sync.repo&&typeof pageLeave==="object"){
    pageLeave.clearPending?.("planner",sync.repo);
    pageLeave.clearPending?.("assets",sync.repo);
    pageLeave.clearPending?.("scenarios",sync.repo);
  }
  sync.repo=repo;sync.token=token;sync.base=repo?localStorage.getItem(SYNC_BASE_KEY+repo)||"":"";
  sync.sha="";sync.baseSha="";sync.checked=false;sync.blocked=false;plannerLeaveState();
}
function reloadPlannerPriceContext(connectionChanged=false,chartStorageEvent=false){
  const prior=plannerChartContent(plannerCharts);
  const configChanged=sync.repo!==(localStorage.getItem(REPO_KEY)||"")||sync.token!==(localStorage.getItem(TOKEN_KEY)||"");
  if(connectionChanged||configChanged){loadConfig(connectionChanged);scheduleSync(300);}
  reloadPlannerChartCache();
  if(state.tab==="buys"&&(!chartStorageEvent||configChanged||prior!==plannerChartContent(plannerCharts))){sync.redraw=true;redrawIdle();}
}
function refreshTokenField(){$("githubToken").placeholder=localStorage.getItem(TOKEN_KEY)?"저장됨 · 바꿀 때만 붙여넣기":"github_pat_로 시작하는 값";}
function refreshCollectionTokenField(){$("collectionToken").placeholder=localStorage.getItem(repoSecurity.tokenKey)?"저장됨 · 바꿀 때만 붙여넣기":"github_pat_로 시작하는 Issues 전용 토큰";}
$("syncBtn").onclick=()=>$("syncDialog").showModal();
$("closeSync").onclick=()=>$("syncDialog").close();
$("dataRepo").value=localStorage.getItem(REPO_KEY)||DEFAULT_DATA_REPO;
renderRecovery();
$("connectRepo").onclick=()=>{
  if(sync.busy){syncStatus("현재 동기화가 끝나면 다시 눌러 주세요.");return;}
  const repo=$("dataRepo").value.trim(),token=$("githubToken").value.trim()||localStorage.getItem(TOKEN_KEY)||"";
  if(!repoOk(repo)){syncStatus("데이터 저장소를 '아이디/저장소이름' 형식으로 입력해 주세요.");return;}
  try{repoSecurity.assertDataRepo(repo);}catch(error){syncStatus(error.message);return;}
  if(!token){syncStatus("GitHub 토큰을 붙여넣어 주세요.");return;}
  const collectionToken=$("collectionToken").value.trim()||(localStorage.getItem(repoSecurity.repoKey)===repo?localStorage.getItem(repoSecurity.tokenKey)||"":"");
  try{repoSecurity.assertTokens(token,collectionToken);}catch(error){syncStatus(error.message);return;}
  if(collectionToken){localStorage.setItem(repoSecurity.tokenKey,collectionToken);localStorage.setItem(repoSecurity.repoKey,repo);}
  $("collectionToken").value="";refreshCollectionTokenField();
  localStorage.setItem(REPO_KEY,repo);localStorage.setItem(TOKEN_KEY,token);$("githubToken").value="";
  const repoChanged=sync.repo!==repo;
  clearTimeout(sync.timer);loadConfig();refreshTokenField();if(repoChanged&&state.tab==="buys"){sync.redraw=true;redrawIdle();}syncNow();
};
$("syncNow").onclick=()=>{sync.blocked=false;if(connected())syncNow();else syncStatus("먼저 저장소와 토큰으로 연결해 주세요.");};
$("refreshPricesBtn").onclick=refreshPrices;$("refreshPricesDialogBtn").onclick=refreshPrices;
$("disconnectRepo").onclick=()=>{clearTimeout(sync.timer);localStorage.removeItem(TOKEN_KEY);localStorage.removeItem(repoSecurity.tokenKey);localStorage.removeItem(repoSecurity.repoKey);loadConfig();refreshTokenField();refreshCollectionTokenField();syncStatus("이 기기에만 저장 중");priceStatus();};
// 열 때(startSync)·45초마다·탭 복귀 시 동기화. 숨긴 화면과 미해결 충돌은 주기 동기화를 멈춘다.
// 숨기거나 떠날 때(앱 전환·화면 끔·다른 페이지로 이동)는 대기 중인 이 기기 수정을 바로 올린다(flushPlanner). 입력 칸을 강제로 확정하지는 않는다
// (일부 칸은 확정할 때 확인·계좌 선택 창을 열어, 숨긴 화면에서 입력이 취소될 수 있음).
setInterval(()=>{if(connected()&&!sync.blocked&&!document.hidden)syncNow();},45000);
document.addEventListener("visibilitychange",()=>{
  if(document.hidden){flushPlanner({keepalive:true});return;}
  plannerHideAttempt=null;
  if(absorbPlanner())redrawIdle();
  if(connected()&&!sync.blocked&&plannerOnline()){
    if(hasPlannerPending()||assetStore.resumePending?.())return resumePlanner();
    if(!sync.running)return syncNow();
  }
});
addEventListener("pagehide",()=>{flushPlanner({keepalive:true});});
addEventListener("online",()=>{if(absorbPlanner())redrawIdle();resumePlanner();});
function plannerMemoryOnly(){
  const durable=parsePlanner(sync.stored)||parsePlanner(initialSnapshot);
  // 달러선물 메모는 입력 시 메모리에 먼저 반영하고, 저장 버튼은 별도로 누른다.
  if((state.futures?.note??"")!==(durable?.futures?.note??""))return true;
  return sync.localFailed&&dataSnapshot()!==(durable?snapshotOf(durable):initialSnapshot);
}
// HTML의 textarea는 CRLF를 LF로 바꾸고 마크업 첫 줄바꿈 하나를 삼킨다.
function plannerNoteDraft(field,note){
  const raw=String(note??"").replace(/\r\n?/g,"\n");
  return field.value!==raw&&!(field.defaultValue===field.value&&field.value===raw.replace(/^\n/,""));
}
function plannerUnpersisted(){
  if(plannerMemoryOnly())return true;
  const field=id=>document.getElementById?.(id);
  const plan=field("planNote"),rebuy=field("rNote"),purchase=field("purchaseMemo");
  if(plan&&plan.value!==plan.defaultValue)return true;
  if(rebuy&&plannerNoteDraft(rebuy,typeof rebuyPick==="function"?rebuyPick()?.note:rebuy.defaultValue))return true;
  if(typeof purchasePlanner==="object"&&purchasePlanner.hasUnpersistedMemo?.())return true;
  return !!purchase&&!field("purchaseMemoEditor")&&purchase.value!==purchase.defaultValue; // 매수대기 메모
}
if(typeof pageLeave==="object")pageLeave.register({
  pending:()=>!sync.failed&&plannerLeavePending(),flush:flushPlanner,
  dirty:()=>plannerUnpersisted()||plannerOnline()&&!sync.failed&&!sync.localFailed&&plannerLeavePending(),
  unpersisted:plannerUnpersisted,
  closeFailure:()=>sync.localFailed?"local":sync.failed||sync.blocked||sync.waitTyping?"remote":null,
  // 실패 표시는 실제 재시도가 시작될 때 지워진다. 예약이 있으면 그 결과까지 기다린다.
  settling:()=>plannerOnline()&&connected()&&!sync.waitTyping&&!sync.localFailed&&!sync.blocked&&!!sync.timer,
  syncing:()=>plannerOnline()&&!sync.failed&&!sync.localFailed&&!sync.blocked&&connected()&&!!(sync.busy||sync.running),
});
// 같은 브라우저의 다른 페이지가 저장하면 바로 받고, 그 알림을 받지 못했을 수 있는 뒤로 가기 복원 때도 받는다(그 밖의 놓친 저장은 화면 복귀·동기화 직전에 받음).
addEventListener("storage",e=>{if((e.key===STORAGE_KEY||e.key===plannerTradeStorage?.key)&&absorbPlanner())redrawIdle();});
addEventListener("storage",e=>{if(typeof splitAuto==="object"&&(e.key===splitAuto.key||e.key===null)){plannerActionsCache=splitAuto.load(localStorage);if(typeof splitNotices==="object")splitNotices.render();}});
addEventListener("storage",e=>{
  if(e.storageArea&&e.storageArea!==localStorage)return;
  if(e.key===PRICE_KEY&&plannerPricesForRecords(sync.repo)){
    let cache;try{cache=JSON.parse(localStorage.getItem(PRICE_KEY));}catch{return;}
    if(cache?.marginCalendarRepo!==sync.repo||cache.etag!==priceData.etag||futuresPriceReadOf(cache)!==futuresPriceReadOf(priceData))return;
    const holiday=priceHolidayReconcile([priceData,cache,...(typeof assetStore==="undefined"?[]:assetStore.connectedPriceCaches?.({repo:sync.repo})??[])]);
    if(holiday){priceData={...priceData,...holiday};priceStatus();}
  }
  if(e.key===purchaseChartData.key)reloadPlannerPriceContext(false,true);
  // 두 설정 변경이 연달아 도착하면 읽은 값이 이미 처음과 같을 수 있다.
  else if(e.key===REPO_KEY||e.key===TOKEN_KEY||e.key===null)reloadPlannerPriceContext(true);
});
addEventListener("pageshow",e=>{if(e.persisted){plannerHideAttempt=null;if(absorbPlanner())redrawIdle();reloadPlannerPriceContext();resumePlanner();}});
document.addEventListener("focusout",e=>{
  if(!typingIn(e.relatedTarget)){
    if(sync.waitTyping){sync.waitTyping=false;scheduleSync(300);}
    if(sync.redraw&&state.tab==="futures")setTimeout(()=>{if(sync.redraw)redrawIdle();},0);
  }
}); // 입력 칸에서 나오면 미룬 동기화를 이어 간다
loadConfig();refreshTokenField();refreshCollectionTokenField();
$("exportBtn").onclick=()=>downloadJson({...state,exportedAt:new Date().toISOString()},`etf-planner-backup-${backupFileDay(Date.now())}.json`);
// JSON 복원: 검사 → 백업 시각·계획 수를 보여 주고 확인 → 지금 기록을 복구본에 남긴 뒤 바꾼다(남기지 못하면 바꾸지 않음). 백업·복구본의 시각·사유는 기록에 넣지 않는다.
$("importInput").onchange=async e=>{const file=e.target.files?.[0];if(!file)return;try{
  const {exportedAt,recoveryReason,...incoming}=externalData.planner(JSON.parse(await file.text())),at=recordTime(exportedAt);
  const archiveWarning=(state.futures.buyPlanArchive?.length||incoming.futures.buyPlanArchive?.length)?"\n달러선물의 지난 매수 계획도 이 파일의 기록으로 바뀝니다. 파일에 보관 이력이 없으면 화면에서 사라집니다.":"";
  if(confirm(`이 백업으로 플래너 기록을 바꿀까요?\n백업 파일: ${at?`${at} 백업`:"백업 시각 없음"} · ${recordSummary(incoming)}\n지금 기록: ${recordSummary(state)}${archiveWarning}\n지금 기록은 이 기기에 보관합니다(동기화 창에서 내려받기).`)){
    backupRecord(dataSnapshot(),"JSON 복원 전 이 기기 기록");const next={...state,...incoming};normalize(next);
    if(typeof futuresPnlRestore==="function")next.futures=futuresPnlRestore(state.futures,next.futures);
    try{await storePlanner(next);setLocalSaveFailed(false);}catch(error){setLocalSaveFailed(true);throw error;}
    if(connected()&&dataSnapshot()!==sync.base)scheduleSync();if(typeof stockNames==="object")stockNames.remember();
    render();alert("백업을 복원했습니다.");
  }}catch(err){alert(`복원 실패: ${err.message}`);}e.target.value="";};
renderLocalSaveWarning();
function startSync(){ priceStatus();return connected()?syncNow():Promise.resolve(); } // js/start.js에서 부름(모든 파일을 불러온 뒤 시세 표시·동기화 시작)
