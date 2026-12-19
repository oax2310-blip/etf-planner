// 자산 현황·플래너 분할매수의 공유 기록·시세·동기화. 구역 병합은 assets-calc.js mergeAssets, 공통 작업 규칙은 AGENTS.md.
const assetStore = (()=>{
const A_KEY="etf-planner-assets-v1", A_PLANNER_KEY="etf-exit-planner-standalone-v1", A_BASE_KEY="etf-planner-assets-sync-base:", A_RECOVERY_KEY="etf-planner-assets-recovery";
const A_PRICE_KEY="etf-planner-assets-prices", P_PRICE_KEY="etf-planner-prices", A_FILE="etf-planner-assets.json", A_PRICE_FILE="etf-planner-prices.json";
const A_NOTICE_KEY="etf-planner-assets-merge-notice"; // 다른 기기와 변경이 겹친 칸 수 {count, at}. 이 기기에만 두고 안내에서 '확인'하면 지운다
const A_PRICE_FORMAT=2; // 125개월 평균선을 버리던 옛 시세 캐시는 ETag 없이 한 번 다시 받는다.
const A_REPO_KEY="etf-planner-data-repo", A_TOKEN_KEY="etf-planner-github-token";
const linkedStorage=typeof tradeStorage==="object"?tradeStorage:null;
const assetRaw=()=>{try{return linkedStorage?linkedStorage.read(A_KEY):localStorage.getItem(A_KEY);}catch{return null;}};
const parseJson=(raw,d)=>{try{return JSON.parse(raw||"null")??d;}catch{return d;}};
const readJson=(k,d)=>{try{return parseJson(k===A_KEY?assetRaw():localStorage.getItem(k),d);}catch{return d;}};
const plannerRaw=()=>{try{return linkedStorage?linkedStorage.read(A_PLANNER_KEY):localStorage.getItem(A_PLANNER_KEY);}catch{return null;}};
let lastRaw=assetRaw(), lastPlannerRaw=plannerRaw();
const writeJson=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));return true;}catch{return false;}};
let doc=cleanAssets(parseJson(lastRaw,null))||{version:1}, prices=readPriceCache(), priceMessage="", priceRefreshBusy=false, started=false;
if(prices&&typeof goldEstimate==="object")prices=goldEstimate.attachStatus(prices,prices);
let actionsCache=typeof splitAuto==="object"?splitAuto.load(localStorage):null;
const corporateActions=()=>typeof splitAuto==="object"?splitAuto.cached(actionsCache,assetConfig()?.repo||localStorage.getItem(A_REPO_KEY),prices?.etag)||[]:[];
let lastLocal=JSON.parse(JSON.stringify(doc)); // 같은 브라우저의 다른 페이지가 바꾼 기록도 공통 기준으로 병합
const listeners=new Set(), emit=type=>listeners.forEach(fn=>fn(type));
let localSaveFailed=false, tradeDraft=null;
// 기기 기록을 쓰지 못한 동안에는 저장소별 마지막 동기화 기준도 메모리에만 둔다. 옛 기록과 새 기준이 저장소에 짝지어 남지 않게 한다.
const memoryBases=new Map();
function setLocalSaveFailed(failed){if(localSaveFailed!==failed){localSaveFailed=failed;emit("local-save");}}
function writeBase(repo,value){
  const copy=JSON.parse(JSON.stringify(value));
  if(localSaveFailed||!writeJson(A_BASE_KEY+repo,copy)){memoryBases.set(repo,copy);setLocalSaveFailed(true);}
  else memoryBases.delete(repo);
}
function acceptLocal(next,raw){
  doc=next;lastRaw=raw;lastPlannerRaw=plannerRaw();
  lastLocal=JSON.parse(JSON.stringify(doc));
  for(const [repo,base] of memoryBases)if(writeJson(A_BASE_KEY+repo,base))memoryBases.delete(repo);
  setLocalSaveFailed(memoryBases.size>0);
}
function withAssetStorage(change){
  if(!linkedStorage)return change();
  return linkedStorage.runLocalWrite(change);
}
function checkAssetStorage(expected){
  const current=linkedStorage.requireReady();
  if(expected!==undefined&&current!==expected)throw Object.assign(Error("다른 탭의 체결 기록이 바뀌었습니다."),{stale:true});
  return current;
}
function writeLocal(next=doc){
  const raw=JSON.stringify(next);
  try{
    linkedStorage?.requireReady();
    localStorage.setItem(A_KEY,raw);
  }catch{setLocalSaveFailed(true);return false;}
  acceptLocal(next,raw);return true;
}
function stageTrade(change){
  const previous=doc, draft={name:A_KEY,before:lastRaw};
  doc=JSON.parse(JSON.stringify(doc));tradeDraft=draft;
  try{draft.result=change();}
  finally{doc=previous;tradeDraft=null;}
  return draft;
}
// 완료 입력은 잠금을 기다리는 동안 원본을 고치지 않는다. 입력·계좌·원장을
// 검증한 동기 콜백을 한 번 실행한 뒤, 확정된 구역 한 개만 기기에 쓴다.
function saveAllocationTrade(change,{onWait=()=>{},onDeferred=()=>{},signal}={}){
  const requested=doc,expected=JSON.stringify(doc),raw=lastRaw;
  const failed=()=>{setLocalSaveFailed(true);return false;};
  const execute=()=>{
    if(signal?.aborted)return false;
    try{linkedStorage?.requireReady();}catch{return failed();}
    if(doc!==requested||JSON.stringify(doc)!==expected||raw!==lastRaw||raw!==assetRaw()){
      absorbLocal();
      return false;
    }
    const before=doc,draft={notices:[]};
    doc=JSON.parse(expected);tradeDraft=draft;
    let result;
    try{result=change();}
    catch{result=null;}
    finally{doc=before;tradeDraft=null;}
    if(result===null)return failed();
    if(!result||!draft.candidate)return false;
    if(raw!==assetRaw()||!writeLocal(draft.candidate))return failed();
    keepMerged(draft.merged);scheduleAssetSync(1500);emit("change");
    draft.notices.forEach(show=>show());
    return true;
  };
  const rejected=error=>{
    if(signal?.aborted)return false;
    if(!linkedStorage?.isDeferred(error))return failed();
    onDeferred();return false;
  };
  try{
    const saved=linkedStorage?linkedStorage.saveWhenReady(execute,onWait,signal):execute();
    return saved?.then?saved.catch(rejected):saved;
  }catch(error){return rejected(error);}
}
function writePurchaseAvgDrop(control,enabled){
  if(!control||(enabled&&!control.canEnable)||typeof globalThis.crypto?.randomUUID!=="function")return false;
  control.owner.buyPlan.avgDrop={v:1,enabled,generation:globalThis.crypto.randomUUID()};
  return saveSection("allocation");
}
function setPurchaseAvgDrop(rowId,ownerId,prior,enabled){
  return saveAllocationTrade(()=>{
    const control=purchaseAvgDropControl(doc.allocation,rowId,visiblePrices());
    if(!control||control.owner.id!==ownerId||control.setting?.generation!==prior)return false;
    return writePurchaseAvgDrop(control,enabled);
  });
}
function setSectionPurchaseAvgDrop(groupId,section,expected){
  return saveAllocationTrade(()=>{
    const selection=purchaseAvgDropSection(doc.allocation,groupId,section,visiblePrices());
    if(!selection||selection.stamp!==expected)return false;
    return writePurchaseAvgDrop(selection.control,!selection.on);
  });
}
// 편집 창을 닫기 전에는 입력을 격리된 초안에만 적용한다. 잠금 대기나 쓰기 실패는
// 조회 중인 구역과 저장본을 모두 보존하고, 저장 성공 때만 목표·원장 보정을 함께 확정한다.
function saveSectionEdit(section,edit,isCurrent,signal,onWait){
  const cfg=assetConfig();
  return saveAllocationTrade(()=>isCurrent()&&(cfg?sameConfig(cfg):!assetConfig())&&edit(doc[section])&&saveSectionNow(section),{signal,onWait});
}
// 명시 삭제는 원격에서 쓰는 소분류가 아니어야 한다. 빈 설정 자동 정리는 선택 사항으로,
// 원격 확인에 성공한 이름만 정리하고 나머지 그룹 편집은 기기에 저장한다.
async function saveGroupSectionEdit(groupId,{explicit,automatic},apply,isCurrent,signal,onWait){
  const expected=JSON.stringify(doc.allocation), cfg=assetConfig(), stamp=cfg?recordsSync.stamp():null;
  let safeAuto=cfg?new Set():new Set(automatic);
  const stillCurrent=()=>{
    if(!isCurrent()||expected!==JSON.stringify(doc.allocation)||(cfg?!sameConfig(cfg):!!assetConfig()))return false;
    // 원격 요청이 실패했다고 같은 탭·다른 탭의 기록 경합까지 읽기 실패로 넘기지 않는다.
    try{if(stamp)recordsSync.verify(stamp);}catch{return false;}
    return true;
  };
  if(cfg&&assetOnline()){
    try{
      await recordsSync.run(cfg,stamp,remote=>{
        const group=(remote.assets?externalData.assets(remote.assets):null)?.allocation?.groups?.find(g=>g.id===groupId);
        const occupied=new Set((group?.items||[]).map(it=>it.section));
        if(explicit.some(name=>occupied.has(name)))
          throw Error("다른 기기에서 이 소분류에 종목을 추가해 저장하지 않았습니다. 동기화한 뒤 종목의 소분류를 먼저 바꾸세요.");
        safeAuto=new Set(automatic.filter(name=>!occupied.has(name)));
        return null;
      },()=>{},{draftRead:{signal,onWait}});
    }catch(error){
      if(signal?.aborted)return false;
      if(error?.stale||linkedStorage?.isDeferred(error)||explicit.length)throw error;
      safeAuto.clear();
    }
  }else if(cfg&&explicit.length){
    throw Error("다른 기기의 종목을 확인할 수 없습니다. 온라인에서 다시 저장하세요.");
  }
  if(!stillCurrent())return false;
  return saveAllocationTrade(()=>{
    if(!stillCurrent())return false;
    const group=doc.allocation?.groups.find(g=>g.id===groupId);
    if(!group||group.items.some(it=>explicit.includes(it.section)||safeAuto.has(it.section)))return false;
    return apply(doc.allocation,safeAuto);
  },{signal,onWait});
}
function afterAllocationSave(show){
  if(tradeDraft?.notices)tradeDraft.notices.push(show);
  else show();
}
function acceptTrade(draft){
  acceptLocal(draft.candidate,draft.after);
  keepMerged(draft.merged);scheduleAssetSync(1500);emit("change");
}
const mergeWithPurchaseHistory=(...args)=>typeof purchaseHistory==="object"?purchaseHistory.merge(...args):mergeAssets(...args);
function mergeLocalAssets(mine,other,split,otherPlanner=plannerRaw()){
  const prepared=tradeDraft?.name===A_KEY&&split, before=prepared?split.before:parseJson(lastPlannerRaw,null);
  const proof=typeof linkedRecords==="object"?linkedRecords.detachedSaleTransition?.(
    {planner:before,assets:lastLocal},
    // 구역 저장은 원본이 준비되기 전에 호출된다. 명시 분할 쌍이 없으면 이쪽에는 원장 보존·취소만 허용한다.
    {planner:prepared?split.after:null,assets:mine},
    {planner:parseJson(otherPlanner,null),assets:other}):null;
  try{return mergeWithPurchaseHistory(mine,other,lastLocal,undefined,proof);}
  catch(error){setLocalSaveFailed(true);setAssetSync("error",error.message);return null;}
}
function saveSection(...args){
  if(tradeDraft)return saveSectionNow(...args);
  return withAssetStorage(()=>{
    if(linkedStorage&&!linkedStorage.recover()){setLocalSaveFailed(true);return false;}
    return saveSectionNow(...args);
  });
}
function saveSectionNow(section,replacement,split){
  // 기록 보정의 구역 교체는 저장 성공 전까지 doc을 바꾸지 않는다. 일반 입력·저장 실패 시 메모리 유지 동작은 보존한다.
  // 교체한 매수 예산은 복원·동기화처럼 다시 계산하지 않는다. false이면 호출부는 이전 구역을 그대로 사용할 수 있다.
  const replacing=arguments.length>1,next=replacing?{...doc,[section]:JSON.parse(JSON.stringify(replacement))}:doc;
  if(replacing)externalData.assets(next);
  // storage 알림이 아직 도착하지 않은 다른 페이지의 같은 구역 입력도 마지막으로 읽은 기록을 기준으로 합친다.
  // 직접 고친 구역에 먼저 저장 시각을 찍어 기존 충돌 선택·보관 규칙과 체결 보유량 합산을 그대로 쓴다.
  const latest=cleanAssets(readJson(A_KEY,null));
  // 자산 배분 목표가 바뀐 분할매수 계획은 같은 저장에서 옛 계획 목표·총 매수 금액을 맞춘다(assets-calc.js syncPurchaseTargets). 동기화·복원으로 받은 기록은 다시 계산하지 않는다.
  if(!replacing&&section==="allocation"&&next.allocation)syncPurchaseTargets(lastLocal.allocation,next.allocation,visiblePrices());
  if(!replacing&&section==="allocation"&&typeof purchaseHistory==="object")purchaseHistory.invalidate(lastLocal.allocation,next.allocation);
  if(section==="allocation")purchaseAvgDropRetire(lastLocal.allocation,next.allocation,visiblePrices());
  if(next[section])next[section].savedAt=new Date().toISOString();
  const checkCompletion=section==="allocation"&&typeof purchaseHistory==="object";
  const changedCompletion=value=>checkCompletion&&purchaseHistory.snapshotChanged(lastLocal.allocation,value.allocation);
  const requestedCompletion=changedCompletion(next);
  const failCompletion=changed=>{
    if(changed&&!replacing&&!tradeDraft)doc=JSON.parse(JSON.stringify(lastLocal));
    return false;
  };
  const merged=mergeLocalAssets(next,latest,split);
  if(!merged)return failCompletion(requestedCompletion);
  const candidate=JSON.parse(JSON.stringify(merged.doc));
  if(tradeDraft){
    Object.assign(tradeDraft,{merged,candidate,after:JSON.stringify(candidate)});return true;
  }
  const completionEdit=requestedCompletion||changedCompletion(candidate);
  if(linkedStorage?.pending()){setLocalSaveFailed(true);return failCompletion(completionEdit);}
  if(replacing||completionEdit){
    if(!writeLocal(candidate))return failCompletion(completionEdit);
  }else{doc=candidate;writeLocal();}
  keepMerged(merged);scheduleAssetSync(1500);emit("change");return replacing||!localSaveFailed;
}
// 저장 버튼을 누를 때만 기록을 갱신한다. 다른 탭의 최신 입력·최단 기록을 먼저 합치고, 브라우저 저장 실패 시 기존 상태를 유지한다.
function saveSavingsMilestone(record){
  return withAssetStorage(()=>saveSavingsMilestoneNow(record));
}
function saveSavingsMilestoneNow(record){
  const n=ymNum(record?.ym), latest=cleanAssets(readJson(A_KEY,null)), best=earlierSavingsRecord(doc.savings?.milestoneRecord,latest?.savings?.milestoneRecord);
  if(n===null||(best&&n>=ymNum(best.ym)))return false;
  const result=mergeLocalAssets(doc,latest), merged=result?.doc;if(!merged?.savings)return false;
  const age=finite(record.age), next={...merged,savings:{...merged.savings,milestoneRecord:{ym:record.ym,...(age!==null?{age}:{})},savedAt:new Date().toISOString()}};
  if(!writeLocal(next)){setAssetSync("error","최단 기록을 이 기기에 저장하지 못했습니다. 브라우저 저장 공간을 확인해 주세요.");return false;}
  keepMerged(result);scheduleAssetSync(1500);emit("change");return true;
}
const aSync = {busy:false, again:false, timer:null, checked:"", state:"off", message:"", at:"", remote:null, choice:false};
let assetLeaveRepo=assetConfig()?.repo||"";
const assetPendingFallback=new Set();
let assetHideAttempt=null,assetSyncRunning=null,assetResumeRunning=null,assetResumeVisible=false; // 진행 중인 syncAssets의 완료를 페이지 이동에서 기다린다(기기에 저장하지 않음).
let plannerPriceReader=null,assetPriceConnectionRevision=0;
function assetConfig(){ try { const repo=(localStorage.getItem(A_REPO_KEY)||"").trim(), token=localStorage.getItem(A_TOKEN_KEY)||""; return token&&/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo)?{repo,token}:null; } catch { return null; } }
// 플래너의 연결이 바뀌면 이전 저장소의 시세를 새 계획과 평가에 섞지 않는다.
const priceRepo=()=>localStorage.getItem(A_REPO_KEY)?.trim()||"";
const visiblePrices=()=>prices?.futuresFileMissing||prices?.repo&&priceRepo()&&prices.repo!==priceRepo()?null:prices;
// 발행 순번은 시세 파일·응답 확인과 별개다. 다른 탭에도 순번만 알리고 다시 그리지 않는다.
function readPriceCache(){
  const {futuresIssued,...cache}=readJson(A_PRICE_KEY,null)||{};
  return Object.keys(cache).length?cache:null;
}
const outstandingPriceReads=issued=>Array.isArray(issued?.pending)?issued.pending.filter(Number.isFinite):[];
function observedPriceReads(issued,through){
  if(!issued)return null;
  const pending=outstandingPriceReads(issued).filter(n=>n>through);
  const {uncertain,...rest}=issued;
  return {...rest,pending,...(uncertain>through?{uncertain}:{})};
}
function writePriceCache(cache){
  const issued=readJson(A_PRICE_KEY,null)?.futuresIssued;
  const next=issued?.repo===cache.repo?observedPriceReads(issued,futuresPriceReadOf(cache,true)):issued;
  return writeJson(A_PRICE_KEY,next?{...cache,futuresIssued:next}:cache);
}
const activePriceReads=new Set();
const priceReadLeaseName=(cfg,read)=>`${A_PRICE_KEY}:read:${cfg.repo}:${read}`;
async function priceReadUnclear(cfg,read){
  const issued=readJson(A_PRICE_KEY,null)?.futuresIssued;
  if(issued?.repo!==cfg.repo)return false;
  if(issued.uncertain>read)return true;
  const later=outstandingPriceReads(issued).filter(n=>n>read);
  if(!later.length)return false;
  const held=new Set(activePriceReads),locks=globalThis.navigator?.locks;
  try{for(const lock of (await locks?.query?.())?.held||[])held.add(lock.name);}catch{}
  // 아직 진행 중인 요청은 지금 도착한 유효 응답을 막지 않는다.
  return later.some(n=>!held.has(priceReadLeaseName(cfg,n)));
}
function settleUnobservedPriceRead(cfg,read){
  if(!Number.isFinite(read))return;
  const disk=readJson(A_PRICE_KEY,null),issued=disk?.futuresIssued;
  const pending=outstandingPriceReads(issued);
  if(issued?.repo!==cfg.repo||!pending.includes(read))return;
  const next={...disk,futuresIssued:{...issued,pending:pending.filter(n=>n!==read)}};
  // 일시적인 정리 쓰기 실패 때문에 503을 공유 실패한 확인으로 남기지 않는다.
  if(!writeJson(A_PRICE_KEY,next))writeJson(A_PRICE_KEY,next);
}
async function finishPriceRead(cfg,ticket,apply){
  if(!ticket)return withPriceCache(()=>apply({confirmed:false}));
  try{
    return await withPriceCache(async()=>{
      const outcome={confirmed:false};
      try{return await apply(outcome);}
      finally{
        if(!outcome.confirmed)settleUnobservedPriceRead(cfg,ticket.read);
        // 확인을 남기거나 비확인으로 정리한 뒤, 다음 반영 잠금에 진행 중으로 보이지 않도록 한다.
        await ticket.release();
      }
    });
  }finally{await ticket.release();}
}
async function discardPriceRead(cfg,ticket){
  if(ticket)try{await finishPriceRead(cfg,ticket,()=>false);}catch{}
}
function withPriceReadLease(cfg,read,start){
  const name=priceReadLeaseName(cfg,read),locks=globalThis.navigator?.locks;
  if(typeof locks?.request!=="function"||typeof locks.query!=="function"){
    activePriceReads.add(name);
    const release=()=>{activePriceReads.delete(name);};
    try{return start({read,release});}catch(error){release();throw error;}
  }
  return new Promise((resolve,reject)=>{
    let finish,ready;
    const life=new Promise(done=>finish=done);
    const release=()=>{finish();return ready;};
    ready=locks.request(name,()=>{
      try{resolve(start({read,release}));}catch(error){finish();reject(error);}
      return life;
    });
    ready.catch(reject);
  });
}
// 발송 시작과 캐시 반영만 직렬화한다. 실제 응답을 기다리는 동안은 잠그지 않는다.
function withPriceCache(change){
  const locks=globalThis.navigator?.locks;
  if(typeof locks?.request!=="function")return Promise.resolve().then(change);
  return locks.request(A_PRICE_KEY,change);
}
// start는 동기적으로 발송을 시작하고 응답 Promise는 객체로 감싼다.
// 순번이 기기에 공유되지 않으면 발송하지 않고, 기존 확인 시세는 그대로 둔다.
function dispatchPriceRead(cfg,current,start,allowed=()=>true){
  const verifyAllowed=()=>{if(!allowed())throw Object.assign(Error(),{priceDeferred:true});};
  return withPriceCache(()=>{
    verifyAllowed();
    if(!current())throw Error("연결 설정이 바뀌었습니다. 다시 시세를 불러와 주세요.");
    const disk=readJson(A_PRICE_KEY,null),issued=disk?.futuresIssued?.repo===cfg.repo?disk.futuresIssued:null;
    const order=priceReadStamp(cfg,Number.isFinite(issued?.order)?issued.order:0);
    const pending=[...outstandingPriceReads(issued),order];
    // 닫힌 탭과 복구 불가 쓰기로 남은 순번은 제한한다. 오래된 미확정도 확인으로 추정하지 않는다.
    const uncertain=Math.max(issued?.uncertain||0,...pending.splice(0,Math.max(0,pending.length-32)));
    return withPriceReadLease(cfg,order,ticket=>{
      verifyAllowed(); // 잠금 대기 후 실제 발송 전에는 다시 화면 상태를 확인한다.
      if(!current())throw Error("연결 설정이 바뀌었습니다. 다시 시세를 불러와 주세요.");
      if(!writeJson(A_PRICE_KEY,{...disk,futuresIssued:{repo:cfg.repo,order,pending,...(uncertain?{uncertain}:{})}}))
        throw Error("이 기기에 시세 조회 순서를 저장하지 못했습니다. 저장 공간을 확인한 뒤 다시 시도해 주세요.");
      return start(ticket);
    });
  });
}
function connectedPriceCaches(cfg){
  return [prices,readPriceCache(),readJson(P_PRICE_KEY,null)]
    .filter(cache=>(cache?.repo??cache?.marginCalendarRepo)===cfg.repo);
}
function priceReadStamp(cfg,after=0){
  return futuresPriceReadStamp(Math.max(after,...connectedPriceCaches(cfg).flatMap(cache=>
    [futuresPriceReadOf(cache),futuresPriceReadOf(cache,true)])));
}
// 동일 시각의 내 수집본을 표시하더라도 이미 확인한 나중 응답의 순서는 보존한다.
function latestPriceRequest(cfg){
  return Math.max(0,...connectedPriceCaches(cfg).map(cache=>futuresPriceReadOf(cache,true)));
}
function priceReadCurrent(cfg,read){
  const disk=readPriceCache(),planner=readJson(P_PRICE_KEY,null);
  // 플래너가 전달하는 동일 응답은 플래너 캐시에 이미 같은 순번으로 써 있을 수 있다.
  return !(disk?.repo===cfg.repo&&futuresPriceReadOf(disk,true)>=read||
    prices?.repo===cfg.repo&&futuresPriceReadOf(prices,true)>=read||
    planner?.marginCalendarRepo===cfg.repo&&futuresPriceReadOf(planner,true)>read);
}
// 내 요청 ID가 확인된 수집본은 그 사이 일반 조회와 날짜가 같아도 반영한다.
// 다만 실제 파일 조회 뒤에 확인한 삭제나 더 최신 수집본을 늦은 응답으로 되돌리지 않는다.
function manualPriceReadCurrent(cfg,doc,read){
  const deletion=priceScheduleDeletedThrough(connectedPriceCaches(cfg));
  if(deletion&&read<=deletion)return false;
  const incoming=Date.parse(doc.updatedAt),planner=readJson(P_PRICE_KEY,null);
  const stale=cache=>futuresPriceReadOf(cache,true)>=read&&(cache.futuresFileMissing||
    Number.isFinite(incoming)&&Date.parse(cache.updatedAt)>incoming);
  return ![prices,readPriceCache()].some(cache=>cache?.repo===cfg.repo&&stale(cache))&&
    !(planner?.marginCalendarRepo===cfg.repo&&stale(planner));
}
const priceCacheOrder=(a,b)=>futuresPriceReadOf(a)-futuresPriceReadOf(b)||
  futuresPriceReadOf(a,true)-futuresPriceReadOf(b,true);
// 플래너의 수동 종료는 축약 데이터를 복사하지 않고, 더 새 파일의 확인 여부만 읽는다.
function latestPriceFile(cfg){
  return connectedPriceCaches(cfg).reduce((latest,cache)=>!latest||priceCacheOrder(cache,latest)>0?cache:latest,null);
}
const assetPriceContent=p=>JSON.stringify(p?.futuresFileMissing?null:p&&{...p,etag:"",futuresRead:undefined,futuresPoll:undefined,scheduledCollectionAt:undefined,collectionSkips:undefined,collectionSkipsAt:undefined,collectionSkipsUnconfirmed:undefined,collectionSkipsRead:undefined,collectionSkipsReset:undefined,priceDeletedThrough:undefined});
function assetFuturesPriceView(cache,repo,planner=readJson(P_PRICE_KEY,null)){
  const selected=futuresMarginPriceSource(planner,cache,repo);
  return JSON.stringify([selected?.futures,selected?.usdFuturesCalendar,selected?.usdFuturesSettlements]);
}
function usePriceCache(cache){
  if(JSON.stringify(cache)===JSON.stringify(prices))return;
  const sameFile=p=>JSON.stringify(p&&{...p,futuresPoll:undefined});
  const changed=sameFile(cache)!==sameFile(prices);
  const meta=p=>JSON.stringify([p?.scheduledCollectionAt,p?.collectionSkips,p?.collectionSkipsAt,p?.collectionSkipsUnconfirmed,p?.collectionSkipsRead,p?.collectionSkipsReset,p?.priceDeletedThrough]);
  const scheduleOnly=changed&&meta(cache)!==meta(prices)&&assetPriceContent(cache)===assetPriceContent(prices)&&
    assetFuturesPriceView(cache,cache?.repo)===assetFuturesPriceView(prices,prices?.repo);
  const before=scheduleOnly?JSON.stringify(corporateActions()):null;
  prices=cache&&typeof goldEstimate==="object"?goldEstimate.attachStatus(cache,cache):cache;
  if(!changed)return; // 304는 순서만 공유하며 화면과 평가 데이터는 그대로 둔다.
  actionsCache=typeof splitAuto==="object"?splitAuto.load(localStorage):null;
  priceLine(prices?.futuresFileMissing?noAssetPriceFile:"");
  if(!scheduleOnly||before!==JSON.stringify(corporateActions()))emit("change");
}
function reloadPriceCache(){
  const disk=readPriceCache();
  if(disk?.repo&&priceRepo()&&disk.repo!==priceRepo())return;
  if(disk&&prices?.repo===disk.repo&&priceCacheOrder(disk,prices)<0)return;
  usePriceCache(disk);
}
// 성공한 조건부 조회는 시세 파일을 바꾸지 않고, 현재도 같은 ETag일 때만 순서를 확인한다.
// 플래너·자산이 공유하는 기존 캐시에 남겨 먼저 보낸 200/404의 역순 반영을 막는다.
function confirmPriceRead(cfg,etag,read,responseTag,plannerMemory,applyPlannerHoliday){
  if(!etag||responseTag&&etag!==responseTag||!sameConfig(cfg)||!priceReadCurrent(cfg,read))return false;
  const disk=readPriceCache(),planner=readJson(P_PRICE_KEY,null);
  const current=disk?.repo===cfg.repo&&(!prices||prices.repo!==cfg.repo||priceCacheOrder(disk,prices)>=0)?disk:prices;
  if(current?.repo!==cfg.repo||current.format!==A_PRICE_FORMAT||current.futuresFileMissing||current.collectionSkipsUnconfirmed||
    !Object.hasOwn(current,"futures")||!Object.hasOwn(current,"collectionSkipsAt")||current.etag!==etag)return false;
  if(planner?.marginCalendarRepo===cfg.repo&&planner.etag!==etag&&futuresPriceReadOf(planner)>=futuresPriceReadOf(current))return false;
  const sources=connectedPriceCaches(cfg);
  if(plannerMemory?.marginCalendarRepo===cfg.repo)sources.push(plannerMemory);
  const deletion=priceScheduleDeletedThrough(sources);
  if(deletion&&futuresPriceReadOf(current,true)<=deletion)return false;
  const holiday=priceHolidayReconcile(sources);
  const withHoliday=p=>holiday&&(JSON.stringify(p?.collectionSkips)!==JSON.stringify(holiday.collectionSkips)||
    p?.collectionSkipsAt!==holiday.collectionSkipsAt||p?.collectionSkipsRead!==holiday.collectionSkipsRead||
    (p?.collectionSkipsReset??-1)<(holiday.collectionSkipsReset??-1))?{...p,...holiday}:p;
  if(planner?.marginCalendarRepo===cfg.repo&&(!deletion||futuresPriceReadOf(planner,true)>deletion)){
    const updated=withHoliday(planner);
    if(updated!==planner)writeJson(P_PRICE_KEY,updated);
  }
  if(plannerMemory?.marginCalendarRepo===cfg.repo&&(!deletion||futuresPriceReadOf(plannerMemory,true)>deletion))
    applyPlannerHoliday?.(withHoliday(plannerMemory));
  const next={...withHoliday(current),futuresPoll:read};
  // 드문 로컬 저장 실패도 현재 탭의 응답 순서까지 되돌리지 않는다.
  if(writePriceCache(next))reloadPriceCache();else usePriceCache(next);
  return true;
}
const sameConfig=cfg=>{const current=assetConfig();return !!current&&current.repo===cfg.repo&&current.token===cfg.token;};
function currentAssetPriceConnection(cfg){
  const revision=assetPriceConnectionRevision;
  return ()=>revision===assetPriceConnectionRevision&&sameConfig(cfg);
}
const toB64A = text => { const bytes=new TextEncoder().encode(text); let bin=""; for(let i=0;i<bytes.length;i+=0x8000) bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000)); return btoa(bin); };
const fromB64A = b64 => repoSecurity.decodeBase64Text(b64);
async function aGh(cfg,path,options={},expected,dispatch){
  const send=signal=>repoSecurity.dataRequest(cfg,path,signal?{...options,signal}:options,{unauthorized:"GitHub 토큰이 맞지 않거나 만료됐습니다. 메인 플래너의 동기화 설정에서 새 토큰을 넣어 주세요."});
  return linkedStorage?linkedStorage.request(send,{expected,write:options.method==="PUT",dispatch}):
    dispatch?(await dispatch(()=>({response:send()}))).response:send();
}
let avgDropStatus=null, avgDropStatusRead=null;
function purchaseAvgDropServerStatus(owner,generation){
  const at=Date.parse(avgDropStatus?.updatedAt);
  if(avgDropStatus?.repo!==priceRepo()||!Number.isFinite(at)||at>Date.now()||Date.now()-at>24*60*60*1000)return null;
  return avgDropStatus.rows.find(row=>row.owner===owner&&row.generation===generation)?.state??null;
}
function refreshPurchaseAvgDropStatus(){
  const cfg=assetConfig();
  if(!cfg||typeof document!=="object"||document.hidden||avgDropStatusRead||
    !(doc.allocation?.groups||[]).some(g=>g.items.some(it=>purchaseAvgDropSetting(it.buyPlan?.avgDrop)?.enabled)))return;
  const prior=avgDropStatus?.repo===cfg.repo?avgDropStatus:null;
  const current=currentAssetPriceConnection(cfg);
  avgDropStatusRead=(async()=>{
    try{
      const r=await aGh(cfg,`/repos/${cfg.repo}/contents/etf-planner-push.json`,{headers:{
        Accept:"application/vnd.github.raw+json",...(prior?.etag?{"If-None-Match":prior.etag}:{})}});
      if(!current()||r.status===304)return;
      if(!r.ok)throw Error();
      const text=await r.text();
      if(text.length>100000)throw Error();
      const incoming=JSON.parse(text);
      const rows=incoming.version===1&&incoming.ready===true&&Array.isArray(incoming.averageDrop)?incoming.averageDrop.slice(0,200).filter(row=>
        row&&typeof row.owner==="string"&&row.owner.length<=128&&typeof row.generation==="string"&&
        ["armed","below","waiting","triggered","sent"].includes(row.state)):[];
      if(current())avgDropStatus={repo:cfg.repo,etag:r.headers.get("ETag")||"",updatedAt:incoming.updatedAt,rows};
    }catch{if(current())avgDropStatus=null;}
    finally{avgDropStatusRead=null;if(current())updatePurchaseAvgDropLabels();}
  })();
}
async function readAssetRemote(cfg,expected){
  const path=`/repos/${cfg.repo}/contents/${A_FILE}`, last=aSync.remote?.repo===cfg.repo?aSync.remote:null;
  const r=await aGh(cfg,path,{headers:last?.etag?{"If-None-Match":last.etag}:{}},expected); // 바뀌지 않았으면 304(요청 한도에 세지 않음)
  if(r.status===304&&last) return last;
  if(r.status===404) return (aSync.remote={repo:cfg.repo,sha:"",doc:null,etag:""});
  if(!r.ok) throw Error(`기록 읽기 실패 (${r.status})`);
  const meta=await r.json(); let text=meta.encoding==="base64"&&meta.content?fromB64A(meta.content):null;
  if(text===null){ const raw=await aGh(cfg,path,{headers:{Accept:"application/vnd.github.raw+json"}},expected); if(!raw.ok) throw Error(`기록 읽기 실패 (${raw.status})`); text=await raw.text(); }
  let data=null; try { data=cleanAssets(externalData.assets(JSON.parse(text))); } catch { data=null; }
  if(!data) throw Error(`저장소의 ${A_FILE} 형식을 확인할 수 없어 자동으로 덮어쓰지 않았습니다.`);
  return (aSync.remote={repo:cfg.repo,sha:meta.sha,doc:data,etag:r.headers.get("ETag")||""});
}
async function writeAssetRemote(cfg, data, sha, expected, keepalive=false){
  if(linkedStorage?.pending())throw Error(linkedStorage.message);
  const body={message:`자산 현황 동기화 ${new Date().toISOString()}`,content:toB64A(JSON.stringify(data,null,2)+"\n"),...(sha?{sha}:{})};
  const r=await aGh(cfg,`/repos/${cfg.repo}/contents/${A_FILE}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),...(keepalive?{keepalive:true}:{})},expected);
  if(r.status===409||r.status===422){ const e=Error("다른 기기가 먼저 저장했습니다."); e.stale=true; throw e; }
  if(!r.ok) throw Error(`기록 저장 실패 (${r.status})`);
  const res=await r.json(); aSync.remote={repo:cfg.repo,sha:res.content?.sha||"",doc:JSON.parse(JSON.stringify(data)),etag:""};
}
// 시세 파일은 ETag로 읽고 종가·환율만 이 기기에 둔다. 수동 조회(force)는 ETag 없이 다시 받으며 연결이 바뀐 뒤의 응답은 무시한다. 자산 종목은 kis_prices.py가 마감 후 하루 한 번 수집한다. 시세가 바뀌었으면 true.
const noAssetPriceFile="데이터 저장소에 시세 파일이 없어 입력한 금액 그대로 계산합니다.";
async function readAssetPrices(cfg,{force=false,expected,notify=false}={}){
  const current=currentAssetPriceConnection(cfg),allowed=()=>force||!document.hidden;
  if(!allowed())return false;
  let ticket,applied=false;
  try{
    const dispatch=start=>dispatchPriceRead(cfg,current,value=>{ticket=value;return start();},allowed);
    const etag=!force&&prices?.repo===cfg.repo&&prices.format===A_PRICE_FORMAT&&!prices.collectionSkipsUnconfirmed&&Object.hasOwn(prices,"scheduledCollectionAt")&&Object.hasOwn(prices,"collectionSkips")&&Object.hasOwn(prices,"collectionSkipsAt")&&Object.hasOwn(prices,"futures")&&Object.hasOwn(prices,"usdFuturesSettlements")&&Object.hasOwn(prices,"futuresPnlCollectedAt")&&Array.isArray(prices.usdCalendarDisputedDays)&&Object.hasOwn(prices,"usdCalendarEvidenceAt")&&prices.etag&&
      (typeof splitAuto!=="object"||splitAuto.cached(actionsCache,cfg.repo,prices.etag)!==null)?prices.etag:"";
    const r=await aGh(cfg,`/repos/${cfg.repo}/contents/${A_PRICE_FILE}`,{headers:{Accept:"application/vnd.github.raw+json",...(etag?{"If-None-Match":etag}:{})}},expected,dispatch);
    const d=r.status===304||r.status===404?null:r.ok?JSON.parse(await r.text()):null;
    return await finishPriceRead(cfg,ticket,async outcome=>{
      applied=true;const read=ticket.read;
      if(!current())return false;
      if(r.status===304){
        outcome.confirmed=confirmPriceRead(cfg,etag,read,r.headers?.get?.("ETag"));
        priceLine(prices?.futuresFileMissing?noAssetPriceFile:"");return false;
      }
      if(r.status===404){
        if(!priceReadCurrent(cfg,read)||await priceReadUnclear(cfg,read)||!current()){reloadPriceCache();return false;}
        outcome.confirmed=true;return acceptPrices(cfg,null,"",notify,read);
      }
      if(!r.ok)throw Error(`시세 읽기 실패 (${r.status})`);
      if(!d||!d.stocks||typeof d.stocks!=="object"||Array.isArray(d.stocks))throw Error("시세 파일 형식을 확인할 수 없습니다.");
      if(!priceReadCurrent(cfg,read)||await priceReadUnclear(cfg,read)||!current()){reloadPriceCache();return false;}
      outcome.confirmed=true;return acceptPrices(cfg,d,r.headers.get("ETag")||"",notify,read);
    });
  }catch(error){ if(current()&&!error?.priceDeferred)priceLine(`시세 확인 실패 · ${error.message}`); return false; }
  finally{if(!applied)await discardPriceRead(cfg,ticket);}
}
// 메인에서 즉시 읽은 시세 파일을 분할매수·자산 평가에도 반영한다. 연결 변경 뒤의 응답은 받지 않는다.
function acceptPrices(cfg,d,etag="",notify=true,read=priceReadStamp(cfg),confirmed={}){
  if(!sameConfig(cfg))return false;
  // 늦게 끝난 요청은 같은 저장소에서 이미 확인한 더 최신 응답을 되돌리지 않는다.
  if(!confirmed.manual&&!priceReadCurrent(cfg,read)){reloadPriceCache();return false;}
  const receipt={futuresRead:confirmed.applied??priceReadStamp(cfg),futuresPoll:confirmed.manual?Math.max(read,latestPriceRequest(cfg)):read};
  const before=JSON.stringify(corporateActions());
  const planner=readJson(P_PRICE_KEY,null),futureView=cache=>assetFuturesPriceView(cache,cfg.repo,planner);
  const prevFuture=futureView(prices);
  const sameCalendar=prices?.repo===cfg.repo?prices:null,latestCalendar=latestPriceFile(cfg);
  let next={repo:cfg.repo,...receipt,futuresFileMissing:true};
  if(!d){
    // 확인된 삭제는 시세를 지우되, 어느 날짜의 기존 증거가 무효였는지는 유지한다.
    const shared=confirmed.calendarProof;
    const keepShared=shared&&(!latestCalendar||priceCacheOrder(shared,latestCalendar)>=0);
    const source=keepShared?shared:latestCalendar,older=keepShared?latestCalendar:shared??sameCalendar;
    const checked=source?.updatedAt??older?.updatedAt;
    const {usdFuturesCalendar:unused,...proof}=futuresCalendarSnapshot(null,null,checked,null,source,older,true);
    if(proof.usdCalendarDisputedDays.length||proof.usdCalendarResolvedDays)next={...next,updatedAt:checked,...proof};
  }
  if(d){const priceSchedule=confirmed.priceSchedule??priceScheduleSnapshot(d,read,confirmed.manual,connectedPriceCaches(cfg),etag);
    const stocks={};for(const [k,e] of Object.entries(d.stocks||{})){if(!e||typeof e!=="object")continue;stocks[k]=Number(e.close)>0?{kind:e.kind,asOf:e.asOf,close:Number(e.close),...(e.stale?{stale:true}:{}),...(e.ma&&typeof e.ma==="object"&&!Array.isArray(e.ma)&&Object.keys(e.ma).length?{ma:e.ma}:{})}:{error:true};}
    const fx=d.fx?.USDKRW;next={format:A_PRICE_FORMAT,repo:cfg.repo,...receipt,etag,updatedAt:String(d.updatedAt||""),...priceSchedule,stocks,fx:fx&&Number(fx.close)>0?{close:Number(fx.close),asOf:fx.asOf,ma:{"125개월선":plus(fx.ma?.["125개월선"])},...(fx.maAsOf?{maAsOf:fx.maAsOf}:{}),...(fx.maStale?{maStale:true}:{}),...(fx.stale?{stale:true}:{})}:null};}
  if(d){
    next.futures=futuresMarginPriceEntries(d);
    next.futuresPnlCollectedAt=typeof futuresPnlProofStamp==="function"?futuresPnlProofStamp(d.updatedAt):null;
    next.usdFuturesSettlements=typeof futuresPnlSettlements==="function"?futuresPnlSettlements(d.usdFuturesSettlements):{};
    Object.assign(next,futuresCalendarSnapshot(d.usdFuturesCalendar,sameCalendar?.usdFuturesCalendar,d.updatedAt,d.usdCalendarDisputedDays,
      latestCalendar,sameCalendar));
  }
  // 원본 상태를 검증해 자산 페이지 축약 시세에도 붙인다. 평가 종가는 바꾸지 않는다.
  if(d&&typeof goldEstimate==="object")next=goldEstimate.attachStatus(next,d);
  if(typeof splitAuto==="object")actionsCache=splitAuto.remember(localStorage,cfg.repo,etag,d);
  const changed=assetPriceContent(prices)!==assetPriceContent(next)||prevFuture!==futureView(next);
  prices=next;writePriceCache(next);
  const actionsChanged=before!==JSON.stringify(corporateActions());
  priceLine(d?"":noAssetPriceFile);if((changed||actionsChanged)&&notify)emit("change");return changed||actionsChanged;
}
// 자동 갱신은 새 시세를 반영하되, 진행 중인 수동 수집의 안내는 덮지 않는다.
function priceLine(message="",manual=false){
  if(!priceRefreshBusy||manual)priceMessage=message;
  emit("prices");
}
// 평가에 필요한 실제 종목 시세가 없으면 파일을 읽었어도 완료로 표시하지 않는다.
// 같은 ETF의 여러 계좌는 한 번만 안내하며, 보유 수량 0·보유 금액 없음·직접 입력 가격은 제외한다. 기록은 바꾸지 않는다.
function missingPriceMessage(){
  const missing=new Set();
  for(const g of doc.allocation?.groups||[])for(const it of g.items||[]){
    if(finite(it.shares)===0||(!plus(it.shares)&&!plus(it.amount)))continue;
    const ticker=assetTradeTicker(it);
    if(ticker&&purchaseQuoteKind(ticker)&&!assetTradeQuote(prices,it))missing.add(ticker);
  }
  return missing.size?`시세 없음 ${missing.size}종목 (${[...missing].join(", ")}) · 다음 시세 수집 후 다시 불러와 주세요.`:"";
}
// 저장 대기 중인 자산 종목을 먼저 동기화하고 새 수집 결과를 받는다. 보유량·금액·체결 기록은 시세로 변경하지 않는다.
async function refreshPrices(){
  if(aSync.busy||priceRefreshBusy)return;
  const cfg=assetConfig();
  if(!cfg){priceLine("먼저 메인 플래너의 동기화 설정에서 데이터 저장소와 토큰을 연결해 주세요.");return;}
  const current=currentAssetPriceConnection(cfg);
  let ticket,applied=false;
  const manualPriceLine=message=>priceLine(message,true);
  priceRefreshBusy=true;manualPriceLine("시세 수집 준비 중…");
  try{
    if(aSync.timer||aSync.state==="pending"){
      await syncAssets(true);if(aSync.state==="error"||aSync.choice)throw Error("먼저 자산 기록 동기화를 완료한 뒤 시세를 수집해 주세요.");
    }
    if(!current())throw Error("연결 설정이 바뀌었습니다. 다시 시세를 불러와 주세요.");
    const result=await collectPricesNow(cfg,manualPriceLine,current,
      send=>dispatchPriceRead(cfg,current,ticket=>({ticket,response:send()})),ticket=>discardPriceRead(cfg,ticket));
    ticket=result.ticket;
    await finishPriceRead(cfg,ticket,async outcome=>{
      applied=true;
      if(!current())throw Error("연결 설정이 바뀌었습니다. 다시 시세를 불러와 주세요.");
      const superseded=!manualPriceReadCurrent(cfg,result.doc,result.read);
      const unclear=await priceReadUnclear(cfg,result.read);
      if(!current())throw Error("연결 설정이 바뀌었습니다. 다시 시세를 불러와 주세요.");
      if(superseded||unclear){
        // 플래너에는 확인한 응답도 자산 캐시에 공유되지 않았으면 보류를 알린다.
        reloadPriceCache();manualPriceLine(unclear?priceCollectionDeferred:prices?.futuresFileMissing?noAssetPriceFile:"");return;
      }
      outcome.confirmed=true;const changed=acceptPrices(cfg,result.doc,result.etag,false,result.read,{manual:true});
      if(changed)emit("change");
      manualPriceLine(missingPriceMessage()||result.message||`시세 불러오기 완료${prices?.updatedAt?` · 최근 수집 ${new Date(prices.updatedAt).toLocaleString("ko-KR",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})}`:""}`);
    });
  }catch(error){manualPriceLine(`시세 확인 실패 · ${error.message}`);}
  finally{if(!applied)await discardPriceRead(cfg,ticket);priceRefreshBusy=false;emit("prices");if(aSync.again)scheduleAssetSync(300,false);}
}
function setAssetSync(state, message=""){
  aSync.state=state; aSync.message=message;
  if(state==="done"){aSync.at=new Date().toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit"});refreshPurchaseAvgDropStatus();}
  emit("status");assetNotifyLeave();
}
function keepLost(lost){
  if(!lost.length)return; const list=readJson(A_RECOVERY_KEY,[]);
  lost.forEach(x=>list.push({...x,keptAt:new Date().toISOString()})); writeJson(A_RECOVERY_KEY,list.slice(-20)); emit("recovery");
}
function keepMerged({lost,conflicts}){
  keepLost(lost);
  if(conflicts){const prev=readJson(A_NOTICE_KEY,null);writeJson(A_NOTICE_KEY,{count:(prev?.count||0)+conflicts,at:new Date().toISOString()});emit("recovery");}
}
// 처음 맞추는 저장소(지난 동기화 기준 없음)에서 이 기기와 내용이 다른 구역(저장 시각은 빼고 비교). 이때는 합치지 않고 고를 때까지 기다린다(choose).
const bareSection=v=>JSON.stringify({...v,savedAt:""});
const differing=(a,b)=>ASSET_SECTIONS.filter(s=>a?.[s]&&b?.[s]&&bareSection(a[s])!==bareSection(b[s]));
const SUMMARY={allocation:v=>`자산 배분 종목 ${(v.groups||[]).reduce((n,g)=>n+(g.items||[]).length,0)}개`,ledger:v=>`월별 손익 ${(v.years||[]).reduce((n,y)=>n+(y.months||[]).length,0)}개월`,savings:v=>`저축 실적 ${(v.actual||[]).length}개월`,installments:()=>"할부 계산"};
// 고른 쪽을 쓴다: 다른 쪽을 지난 동기화 기준으로 두면 mergeAssets가 다른 구역은 고른 쪽을 택하고, 한쪽에만 있는 구역은 그대로 남긴다. 버린 쪽은 보관한다.
function choose(side){
  const cfg=assetConfig(),remote=aSync.remote?.repo===cfg?.repo?aSync.remote.doc:null;
  if(!aSync.choice||!cfg||!remote||!["local","remote"].includes(side))return false;
  const other=side==="local"?remote:doc;
  keepLost(differing(doc,remote).map(s=>({section:s,data:other[s]})));
  writeBase(cfg.repo,other);aSync.choice=false;return syncAssets().then(()=>true);
}
// 처음 연결 선택(choose)·겹친 칸 정리(merged) 안내. 두 화면(index.html·assets.html)이 같은 칸(#assetSyncNotice)에 쓰며, 글자는 숫자와 고정 문구뿐이다.
function notice(){
  const remote=aSync.choice?aSync.remote?.doc:null;
  if(remote){const list=differing(doc,remote),text=d=>list.map(s=>SUMMARY[s](d[s])).join(" · ");return {kind:"choose",local:text(doc),remote:text(remote)};}
  const n=readJson(A_NOTICE_KEY,null);return n?.count>0?{kind:"merged",count:n.count,at:n.at}:null;
}
function renderNotice(box,download){
  const n=notice(),btn=(text,fn)=>Object.assign(document.createElement("button"),{type:"button",className:"btn mini",textContent:text,onclick:fn});
  box.hidden=!n;if(!n)return;
  // 글자는 한 문단, 버튼은 그 아래 줄에 모은다(버튼이 글자 줄에 끼어 줄 간격이 벌어지지 않게).
  const show=(text,...buttons)=>{const p=Object.assign(document.createElement("p"),{textContent:text}),row=Object.assign(document.createElement("div"),{className:"notice-actions"});row.append(...buttons);box.replaceChildren(p,row);};
  if(n.kind==="choose")show(`분할매수·자산 기록이 이 기기와 저장소에서 다릅니다. 이 기기: ${n.local} / 저장소: ${n.remote}. 어느 쪽을 쓸까요? 고르지 않은 쪽은 이 기기에 보관합니다.`,
    btn("저장소 기록 사용",()=>choose("remote")),btn("이 기기 기록 사용",()=>choose("local")));
  else show(`다른 기기와 변경이 겹친 ${n.count}곳을 정리했습니다. 반영하지 않은 기록은 이 기기에 보관했습니다.`,btn("보관 기록 내려받기",download),btn("확인",()=>{localStorage.removeItem(A_NOTICE_KEY);emit("recovery");}));
}
function acceptRecords(cfg,next,raw,result){
  if(next){acceptLocal(next,raw);emit("change");}
  if(result)keepMerged(result);
  clearTimeout(aSync.timer);aSync.timer=null;
  writeBase(cfg.repo,next||doc);aSync.choice=false;
  if(sameConfig(cfg)&&assetBaseDurable(cfg.repo))assetClearPending(cfg.repo);
  setAssetSync("done");
}
// 시세·선택은 실제 사용할 때 가시성을 확인한다. 전송의 keepalive 설정과는 별개다.
const assetForeground=keepalive=>!keepalive&&!document.hidden;
async function syncAssetRecords(cfg,skipPrices,keepalive){
  const priceWork=()=>!skipPrices&&assetForeground(keepalive);
  cfg.current=currentAssetPriceConnection(cfg);
  const withLocal=()=>{
    checkAssetStorage();absorbLocal();
    if(localSaveFailed)throw Error(linkedStorage.message);
    return {expected:recordsSync.stamp(),local:JSON.parse(JSON.stringify(doc)),base:recordsSync.base(cfg,"assets")};
  };
  if(priceWork()){await linkedStorage.run(withLocal);if(priceWork())await readAssetPrices(cfg,{notify:true});}
  const {expected,local,base}=await linkedStorage.run(withLocal);
  let result;
  await recordsSync.run(cfg,expected,async remote=>{
    const A=remote.assets?cleanAssets(externalData.assets(remote.assets)):null;
    const plannerBase=recordsSync.base(cfg,"planner");
    const localPlanner=parseJson(expected[1],null);
    if(linkedRecords.overlap({assets:local,planner:localPlanner},{assets:A,planner:remote.planner},{assets:base,planner:plannerBase}).changed){
      throw Error("플래너 화면에서 체결과 자산 기록을 함께 동기화해 주세요.");
    }
    aSync.remote={repo:cfg.repo,doc:A};
    if(!base&&A&&differing(local,A).length){
      if(!assetForeground(keepalive)){setAssetSync("pending");return null;}
      aSync.choice=true;setAssetSync("choose");return null;
    }
    result=mergeWithPurchaseHistory(local,A,base,undefined,linkedRecords.detachedSaleTransition?.(
      {planner:plannerBase,assets:base},{planner:localPlanner,assets:local},{planner:remote.planner,assets:A}));
    if(priceWork()&&result.doc.allocation&&fillBases(result.doc.allocation,visiblePrices())){
      result.doc.allocation.savedAt=new Date().toISOString();
    }
    await linkedRecords.assertPairedForSync({planner:remote.planner,assets:result.doc},
      {base:{planner:plannerBase,assets:base},remote:{planner:remote.planner,assets:A}},()=>recordsSync.verify(expected));
    if(!cfg.current())return null;
    return {assets:A||!assetsBlank(result.doc)?result.doc:undefined};
  },(next,stamp)=>linkedStorage.run(()=>{
    recordsSync.verify(stamp);
    if(next.assets&& !recordsSync.same(next.assets,doc)){
      const before=assetRaw(),after=JSON.stringify(next.assets),committed=linkedStorage.commit([{name:A_KEY,before,after}]);
      if(!committed){setLocalSaveFailed(true);throw Error(linkedStorage.message);}
      if(next.assets)recordsSync.markBase(cfg,{assets:next.assets});
      acceptRecords(cfg,next.assets,committed[0],result);
    }else{
      if(next.assets)recordsSync.markBase(cfg,{assets:next.assets});
      acceptRecords(cfg,null,null,result);
    }
  }),{keepalive});
}
async function syncAssets(beforePriceCollection=false,{skipPrices=false,keepalive=false}={}){
  const priceWork=()=>!skipPrices&&assetForeground(keepalive);
  const cfg=assetConfig();
  if(!cfg){ clearTimeout(aSync.timer); aSync.timer=null; aSync.choice=false; if(assetDisconnected()){assetClearPending(assetLeaveRepo||priceRepo());assetLeaveRepo="";} setAssetSync("off"); return; }
  assetLeaveRepo=cfg.repo;
  if(!assetOnline()){clearTimeout(aSync.timer);aSync.timer=null;setAssetSync("error","네트워크 연결을 확인해 주세요.");return;}
  if(typeof syncPlannerRecords==="function"&&typeof recordsSync==="object")return syncPlannerRecords(beforePriceCollection,skipPrices,keepalive?{keepalive:true}:undefined);
  if(aSync.busy||(!keepalive&&priceRefreshBusy&&beforePriceCollection!==true)){ aSync.again=true; return; }
  let finish;assetSyncRunning=new Promise(resolve=>finish=resolve);
  aSync.busy=true; aSync.again=false; clearTimeout(aSync.timer); aSync.timer=null; setAssetSync("busy");
  try{
    if(typeof recordsSync==="object")return await syncAssetRecords(cfg,skipPrices,keepalive);
    const expected=linkedStorage?await linkedStorage.run(()=>checkAssetStorage()):undefined;
    if(aSync.checked!==cfg.repo){
      const send=()=>repoSecurity.checkPrivateDataRepo(cfg,{
        unauthorized:"GitHub 토큰이 맞지 않거나 만료됐습니다. 메인 플래너의 동기화 설정에서 새 토큰을 넣어 주세요.",
        notFound:`저장소 ${cfg.repo}를 찾을 수 없습니다.`,
        publicRepo:`${cfg.repo}는 공개 저장소라 기록을 올리지 않았습니다. 비공개 저장소를 지정해 주세요.`
      });
      await (linkedStorage?linkedStorage.request(send,{expected}):send());
      aSync.checked=cfg.repo;
    }
    const previousDoc=doc;
    let redraw=!priceWork()?false:await (plannerPriceReader?plannerPriceReader(cfg):readAssetPrices(cfg,{expected}));
    if(!sameConfig(cfg))return;
    for(let attempt=1;;attempt++){
      const remote=await readAssetRemote(cfg,expected);
      if(!sameConfig(cfg))return;
      const apply=()=>{
        if(linkedStorage)checkAssetStorage(expected);
        absorbLocal(); // storage 알림을 놓친 페이지도 다른 탭 체결을 합친 뒤 비교한다
        const base=cleanAssets(memoryBases.get(cfg.repo)||readJson(A_BASE_KEY+cfg.repo,null));
        if(!base&&remote.doc&&differing(doc,remote.doc).length){
          if(!assetForeground(keepalive)){setAssetSync("pending");return "choose";}
          aSync.choice=true;if(redraw)emit("change");setAssetSync("choose");return "choose";
        }
        aSync.choice=false;
        const result=mergeWithPurchaseHistory(doc,remote.doc,base),merged=result.doc;
        keepMerged(result);
        if(JSON.stringify(merged)!==JSON.stringify(doc)){doc=JSON.parse(JSON.stringify(merged));writeLocal();redraw=true;}
        const quotes=priceWork()?visiblePrices():null;
        if(doc.allocation&&quotes&&fillBases(doc.allocation,quotes)){doc.allocation.savedAt=new Date().toISOString();writeLocal();redraw=true;}
        if(remote.doc?JSON.stringify(doc)===JSON.stringify(remote.doc):assetsBlank(doc)){writeBase(cfg.repo,doc);return "done";}
        return JSON.parse(JSON.stringify(doc));
      };
      const outcome=await (linkedStorage?linkedStorage.run(apply):apply());
      if(outcome==="choose")return;
      if(outcome==="done")break;
      // PUT 중 입력으로 doc이 바뀌어도 실제 전송한 사본만 기준으로 남기고, 새 입력은 다음 동기화로 올린다.
      const sent=outcome;
      try{
        await writeAssetRemote(cfg,sent,remote.sha,expected,keepalive); writeBase(cfg.repo,sent);
        if(JSON.stringify(doc)!==JSON.stringify(sent))aSync.again=true;
        break;
      }
      catch(error){ if(!error.stale||attempt>=3||linkedStorage&&linkedStorage.revision()!==expected) throw error; aSync.remote=null; }
    }
    if(plannerPriceReader&&priceWork()&&doc!==previousDoc)redraw=(await plannerPriceReader(cfg,previousDoc))||redraw;
    if(!sameConfig(cfg))return;
    if(redraw) emit("change");
    if(!aSync.timer&&!aSync.again&&assetBaseDurable(cfg.repo))assetClearPending(cfg.repo);
    setAssetSync(aSync.timer||aSync.again?"pending":"done");
  }catch(error){ if(error.stale)aSync.again=true;setAssetSync("error",error?.name==="TypeError"&&/fetch|network|load/i.test(error.message)?"네트워크 연결을 확인해 주세요.":error?.message||String(error)); }
  finally{ assetSyncRunning=null;finish();aSync.busy=false; emit("status"); assetNotifyLeave(); if(aSync.again) scheduleAssetSync(300,false); }
}
function assetNotifyLeave(){
  if(typeof pageLeave==="object")pageLeave.notifySyncState?.();
}
function assetBaseDurable(repo){
  return !localSaveFailed&&assetRaw()===lastRaw&&JSON.stringify(readJson(A_BASE_KEY+repo,null))===JSON.stringify(doc);
}
function assetClearPending(repo){
  if(!repo)return;
  assetPendingFallback.delete(repo);
  if(typeof pageLeave==="object")pageLeave.clearPending?.("assets",repo);
  assetNotifyLeave();
}
function assetMarkPending(repo){
  assetLeaveRepo=repo;assetPendingFallback.add(repo);
  if(typeof pageLeave==="object")pageLeave.markPending?.("assets",repo);
  assetNotifyLeave();
}
const assetDisconnected=()=>{try{return !localStorage.getItem(A_TOKEN_KEY);}catch{return false;}};
const assetOnline=()=>typeof navigator==="undefined"||navigator.onLine!==false;
const assetHasPending=cfg=>!!cfg&&(typeof pageLeave==="object"&&typeof pageLeave.hasPending==="function"?
  pageLeave.hasPending("assets",cfg.repo):assetPendingFallback.has(cfg.repo));
const assetLeaveReady=(retry=false)=>!!assetConfig()&&assetOnline()&&!linkedStorage?.pending()&&!localSaveFailed&&!aSync.choice&&(retry||aSync.state!=="error");
const assetLeavePending=()=>assetLeaveReady()&&(assetHasPending(assetConfig())||!!(aSync.busy||aSync.timer||aSync.state==="pending"));
const assetLeaveSyncing=()=>assetLeaveReady()&&!!(aSync.busy||assetSyncRunning);
const assetUsesPlanner=()=>typeof syncPlannerRecords==="function"&&typeof recordsSync==="object";
const assetResumePending=()=>!linkedStorage?.pending()&&!localSaveFailed&&!aSync.choice&&assetHasPending(assetConfig());
function resumeAssets(){
  // 두 화면이 함께 있을 땐 모든 재개 신호를 하나의 원자 게시 소유자가 맡는다.
  if(assetUsesPlanner()&&typeof resumePlanner==="function")return resumePlanner();
  if(assetResumeRunning){
    if(!document.hidden)assetResumeVisible=true;
    return assetResumeRunning;
  }
  assetResumeRunning=(async()=>{
    if(assetSyncRunning)await assetSyncRunning;
    if(!assetOnline()||!assetResumePending())return;
    if(assetSyncRunning)return assetSyncRunning;
    const background=document.hidden;
    await syncAssets(false,{skipPrices:true,keepalive:background});
    if(background&&assetResumeVisible&&!document.hidden&&assetOnline()&&assetResumePending())
      return syncAssets(false,{skipPrices:true});
  })().finally(()=>{assetResumeRunning=null;assetResumeVisible=false;});
  return assetResumeRunning;
}
async function flushAssets({keepalive=false}={}){
  clearTimeout(aSync.timer);aSync.timer=null;
  const cfg=assetConfig();
  if(!cfg||!assetOnline()||linkedStorage?.pending()||aSync.choice)return;
  if(typeof flushPlanner==="function"&&assetUsesPlanner()){
    if(assetHasPending(cfg))return flushPlanner({keepalive});
    return;
  }
  if(keepalive&&assetHasPending(cfg)){
    const stamp=JSON.stringify([cfg.repo,assetRaw(),plannerRaw()]);
    if(assetHideAttempt===stamp)return assetSyncRunning;
    assetHideAttempt=stamp;
  }
  while(assetSyncRunning){await assetSyncRunning;if(aSync.state==="error"||aSync.choice)return;}
  if(assetHasPending(cfg))await syncAssets(false,{skipPrices:true,keepalive});
}
// change로 확정하는 입력을 렌더 시 표시값에 연결한다. 재바인딩만으로는
// 아직 확정하지 않은 값을 기준으로 삼지 않으며, DOM에서 없어진 입력은 보지 않는다.
const assetInputDrafts=new WeakMap();
function trackInputDraft(input,{numeric=false,parse,equal,reset=false}={}){
  if(reset||!assetInputDrafts.has(input)){
    assetInputDrafts.set(input,{value:input.value,numeric,parse,equal});
    input.setAttribute("data-asset-input-draft","");
  }
}
function assetInputDraft(){
  const fields=document.querySelectorAll?.("[data-asset-input-draft]")||[];
  for(const input of fields){
    if(input.disabled||input.readOnly||!assetInputDrafts.has(input))continue;
    if(input.validity?.badInput)return true;
    const {value:before,numeric,parse,equal}=assetInputDrafts.get(input),value=input.value;
    if(value===before)continue;
    if(parse){
      const a=parse(value),b=parse(before);
      if(equal?equal(a,b):a===b)continue;
    }
    if(numeric&&input.validity?.valid){
      const amount=moneyInputNumber(value);
      if(amount!==null&&amount===moneyInputNumber(before))continue;
    }
    return true;
  }
  return false;
}
function installmentInputDraft(){
  const fields=document.querySelectorAll?.("#installment-settings-panel[open] input[data-installment]:not(:disabled)")||[];
  const settings=doc.installments||(typeof INSTALLMENT_EXAMPLE==="object"?INSTALLMENT_EXAMPLE:null);
  for(const input of fields){
    if(input.type==="checkbox")continue; // 체크박스는 변경 이벤트와 함께 확정된다.
    const {installment:key,method}=input.dataset;
    const source=method?settings?.methods?.[method]:settings;
    const fallback=key==="months"?INSTALLMENT_TERMS.find(term=>term.id===method)?.months:
      key==="discountRate"||key==="discountCap"?0:"";
    const saved=settings?(source?.[key]??fallback):input.defaultValue;
    const value=input.value.trim(), original=String(saved??"");
    if(input.validity?.badInput)return true;
    if(key==="startYm"){if(value!==original)return true;continue;}
    if(value===original)continue;
    // 금액 표시(쉼표 등)만 다르거나 편집을 되돌렸으면 저장할 내용이 없다.
    const amount=moneyInputNumber(value);
    if(amount!==moneyInputNumber(original)||amount===null&&value)return true;
  }
  return false;
}
// 객체 필드 나열 순서는 저장 내용이 아니다. 배열 순서와 실제 값은 그대로 비교한다.
function assetLeaveEqual(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=="object"||typeof b!=="object"||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&assetLeaveEqual(a[key],b[key]));
}
function withoutAssetSectionStamp(section){
  if(!section)return section;
  const {savedAt,...value}=section;
  return value;
}
// 화면에 표시하는 저장 상태는 편집 중인 객체가 아니라 마지막 기기 기록과 비교한다.
const installmentUnpersisted=()=>!assetLeaveEqual(withoutAssetSectionStamp(doc.installments),withoutAssetSectionStamp(lastLocal.installments));
function assetMemoryOnly(){
  if(!localSaveFailed)return false;
  // 실패한 쓰기를 원복하면 해당 구역의 저장 시각만 다를 수 있다.
  // 구역 바로 아래의 메타 필드만 빼며 중첩된 기록 자체는 그대로 비교한다.
  const content=value=>{
    const copy={...value};
    for(const key of ASSET_SECTIONS){
      if(copy[key])copy[key]=withoutAssetSectionStamp(copy[key]);
    }
    return copy;
  };
  return !assetLeaveEqual(content(doc),content(lastLocal));
}
const assetUnpersisted=()=>assetInputDraft()||installmentInputDraft()||assetMemoryOnly();
if(typeof pageLeave==="object")pageLeave.register({pending:assetLeavePending,dirty:()=>assetUnpersisted()||assetLeavePending(),
  unpersisted:assetUnpersisted,syncing:assetLeaveSyncing,flush:flushAssets,
  closeFailure:()=>localSaveFailed?"local":aSync.state==="error"||aSync.choice?"remote":null,
  settling:()=>assetLeaveReady(true)&&!!aSync.timer});
function scheduleAssetSync(delay,mark=true){
  const cfg=assetConfig();if(!cfg)return;
  if(mark&&!localSaveFailed)assetMarkPending(cfg.repo);
  clearTimeout(aSync.timer);
  aSync.timer=setTimeout(()=>{
    aSync.timer=null;
    if(assetOnline())syncAssets(false,{skipPrices:document.hidden,keepalive:document.hidden});
  },delay);
  if(!aSync.busy&&!aSync.choice)setAssetSync("pending");else assetNotifyLeave();
}

function restore(incoming){
  return withAssetStorage(()=>restoreNow(incoming));
}
function restoreNow(incoming){
  if(linkedStorage&&!linkedStorage.recover())throw Error(linkedStorage.message);
  const next=cleanAssets(externalData.assets(JSON.parse(JSON.stringify(incoming))));if(!next||assetsBlank(next))return false;
  // 백업은 과거의 발송 세대를 되살리지 않는다. 복원을 마친 뒤 다시 켤 수 있다.
  for(const row of (next.allocation?.groups||[]).flatMap(g=>g.items||[])){
    const saved=purchaseAvgDropSetting(row.buyPlan?.avgDrop);
    if(saved?.enabled)row.buyPlan.avgDrop={...saved,enabled:false};
  }
  purchaseAvgDropRetire(doc.allocation,next.allocation,visiblePrices(),true);
  keepLost(ASSET_SECTIONS.filter(s=>next[s]&&doc[s]).map(s=>({section:s,data:doc[s]})));
  const latest=cleanAssets(readJson(A_KEY,null)), now=new Date().toISOString(), candidate={...doc};
  for(const s of ASSET_SECTIONS)if(next[s]){const record=s==="savings"?earlierSavingsRecord(doc[s]?.milestoneRecord,latest?.[s]?.milestoneRecord,next[s].milestoneRecord):null;candidate[s]={...next[s],...(record?{milestoneRecord:record}:{}),savedAt:now};}
  // 저장 실패 이벤트를 받는 화면도 복원 전 기록을 보게, 실제 저장에 성공한 뒤에만 doc을 바꾼다.
  if(!writeLocal(candidate))throw Error("이 기기에 저장하지 못해 복원하지 않았습니다. 브라우저 저장 공간을 확인해 주세요.");
  scheduleAssetSync(300);emit("change");return true;
}
function refreshConfig(){aSync.checked="";aSync.remote=null;return syncAssets();}
// 같은 브라우저의 다른 페이지가 저장한 기록을 합친다(storage 알림·뒤로 가기 복원·동기화 직전). 마지막으로 읽은 기록과 같으면 아무것도 하지 않는다.
// 합치지 않은 옛 기록으로 동기화하면 지난 동기화 기준(기기에 하나라 다른 페이지가 갱신)과 비교해 다른 페이지의 체결·보유량 변경을 지운 수정으로 보고 저장소까지 되돌린다.
function absorbLocal(){
  if(tradeDraft)return false;
  if(linkedStorage?.pending()&&!linkedStorage.recover()){
    linkedStorage.run(()=>{if(linkedStorage.recover())absorbLocal();});
    return false;
  }
  const raw=assetRaw(),peerPlanner=plannerRaw(),incoming=cleanAssets(parseJson(raw,null));
  if(!incoming||peerPlanner===lastPlannerRaw&&JSON.stringify(incoming)===JSON.stringify(lastLocal)){lastRaw=raw;return false;}
  const merged=mergeLocalAssets(doc,incoming,null,peerPlanner);
  if(!merged)return false;
  keepMerged(merged);
  // 플래너만 저장된 경우에도 병합 검사는 거치되, 값이 같은 자산 행의 입력 참조는 유지한다.
  if(raw!==lastRaw||peerPlanner===lastPlannerRaw||JSON.stringify(doc)!==JSON.stringify(merged.doc))doc=JSON.parse(JSON.stringify(merged.doc));
  if(JSON.stringify(doc)!==JSON.stringify(incoming)){
    if(!linkedStorage)writeLocal();
    else{
      lastRaw=raw;lastLocal=incoming;lastPlannerRaw=peerPlanner;
      withAssetStorage(()=>{
        if(!linkedStorage.recover()){setLocalSaveFailed(true);return false;}
        // 잠금을 기다리는 동안 다른 탭이 새 자료를 썼으면 그 변경도 합친다.
        if(assetRaw()!==lastRaw)return absorbLocal();
        return writeLocal();
      });
    }
  }else{lastRaw=raw;lastLocal=JSON.parse(JSON.stringify(doc));lastPlannerRaw=peerPlanner;}
  emit("change");return true;
}
// UI와 독립적이며 start()를 부를 때만 주기적 동기화를 시작한다.
function start(readPlannerPrices=null){
  if(started)return;started=true;plannerPriceReader=readPlannerPrices;
  setInterval(()=>{if(!document.hidden&&!aSync.busy&&assetConfig())syncAssets();},45000);
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden)return flushAssets({keepalive:true});
    assetHideAttempt=null;
    if(assetConfig()&&assetOnline()&&!aSync.choice)return assetResumePending()?resumeAssets():syncAssets();
  });
  addEventListener("pagehide",()=>flushAssets({keepalive:true}));
  addEventListener("offline",assetNotifyLeave);
  addEventListener("online",()=>{assetNotifyLeave();if(assetResumePending())return resumeAssets();});
  // 다른 페이지의 저장은 storage 알림으로 받고, 떠나 있는 동안 알림을 받지 못했을 수 있는 뒤로 가기 복원(pageshow persisted) 때 한 번 더 합친다(absorbLocal).
  addEventListener("storage",e=>{
    if(e.storageArea&&e.storageArea!==localStorage)return;
    if(typeof splitAuto==="object"&&(e.key===splitAuto.key||e.key===null)){actionsCache=splitAuto.load(localStorage);emit("prices");}
    if(e.key===A_KEY||e.key===linkedStorage?.key)absorbLocal();
    if(e.key===A_PRICE_KEY||e.key===null)reloadPriceCache();
    if(e.key===null||e.key===A_REPO_KEY||e.key===A_TOKEN_KEY){
      assetPriceConnectionRevision++;
      emit("change");refreshConfig();
    }
  });
  addEventListener("pageshow",e=>{if(e.persisted){assetHideAttempt=null;absorbLocal();reloadPriceCache();if(assetResumePending())return resumeAssets();}});
  absorbLocal();
  const quotes=visiblePrices();
  if(doc.allocation&&quotes&&fillBases(doc.allocation,quotes))saveSection("allocation");
  if(assetOnline())syncAssets();
}
return {get doc(){return doc;},get localSaveFailed(){return localSaveFailed;},get localBackupNeeded(){return assetMemoryOnly();},get prices(){return visiblePrices();},get futuresPriceCache(){return prices;},get priceRepo(){return priceRepo();},get corporateActions(){return corporateActions();},get priceMessage(){return priceMessage;},get missingPriceMessage(){return missingPriceMessage();},get priceRefreshing(){return priceRefreshBusy;},get status(){return {...aSync};},
  get notice(){return notice();},leavePending:assetLeavePending,resumePending:assetResumePending,config:assetConfig,trackInputDraft,installmentInputDraft,installmentUnpersisted,saveSection,saveGroupSectionEdit,saveSavingsMilestone,sync:syncAssets,start,refreshConfig,refreshPrices,restore,keepLost,dispatchPriceRead,finishPriceRead,discardPriceRead,priceReadUnclear,priceReadStamp,withPriceCache,latestPriceRequest,latestPriceFile,connectedPriceCaches,priceReadCurrent,confirmPriceRead,manualPriceReadCurrent,acceptPrices,choose,renderNotice,absorbLocal,
  purchaseAvgDropServerStatus,setPurchaseAvgDrop,setSectionPurchaseAvgDrop,stageTrade,acceptTrade,tradeStamp:()=>JSON.stringify([lastRaw,doc]),leaveSnapshot:assetRaw,saveAllocationTrade,saveSectionEdit,afterAllocationSave,tradeCurrent:()=>lastRaw===assetRaw(),tradeSaveFailed:()=>setLocalSaveFailed(true),
  recordsStatus:setAssetSync,acceptRecords,keepMerged,
  recovery:()=>readJson(A_RECOVERY_KEY,[]),subscribe:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);}};
})();


// 양쪽 화면은 같은 설정·계산을 읽고 같은 기기 저장 경로로만 바꾼다.
const escapeAvgDrop=v=>String(v??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
function purchaseAvgDropButton(allocation,rowId,prices,averageLabel=false){
  const control=purchaseAvgDropControl(allocation,rowId,prices);
  if(!control)return "";
  const on=control.setting?.enabled===true;
  const hint=purchaseAvgDropHint(control);
  return `<button class="${averageLabel?"asset-avg-alert-label":"purchase-avg-drop-switch"}" type="button" role="switch" aria-label="${averageLabel?"평균매수가 평단알림":"평단알림"}" aria-checked="${on}" title="${escapeAvgDrop(hint)}" aria-description="${escapeAvgDrop(hint)}" data-purchase-avg-drop="${encodeURIComponent(rowId)}">${averageLabel?"평균매수가":"평단알림"}</button>`;
}
// 소분류 토글은 일괄 변경이 아니라, 그 소분류의 보유 전체와 정확히 일치하는 한 계획의 별칭이다.
function purchaseAvgDropSection(allocation,groupId,section,prices){
  const groups=(allocation?.groups||[]).filter(group=>group.id===groupId);
  if(groups.length!==1||!section)return null;
  const held=item=>plus(item.shares)||finite(item.shares)===null&&plus(item.amount);
  const rows=groups[0].items.filter(item=>item.section===section&&held(item));
  if(rows.length<2)return null;
  const control=purchaseAvgDropControl(allocation,rows[0].id,prices);
  if(!control)return null;
  const linked=purchaseAvgDropIdentity(allocation,control.owner,prices)?.filter(held);
  // 다른 계획의 보유를 빼거나 다른 소분류의 보유까지 섞은 값을 소분류 평단으로 표시하지 않는다.
  if(!linked||linked.length!==rows.length||!rows.every(item=>linked.includes(item)))return null;
  const on=control.setting?.enabled===true;
  const stamp=JSON.stringify([control.owner.id,control.setting?.generation??null,on,rows.map(r=>r.id).sort()]);
  return {control,stamp,on};
}
function purchaseAvgDropSectionButton(allocation,groupId,section,prices){
  const selection=purchaseAvgDropSection(allocation,groupId,section,prices);
  if(!selection)return "";
  const label=escapeAvgDrop(`${section} 연결 계좌 합산 평단알림`);
  const hint=escapeAvgDrop(purchaseAvgDropHint(selection.control));
  return `<button class="purchase-avg-drop-switch section-avg-alert" type="button" role="switch" aria-checked="${selection.on}" aria-label="${label}" title="${hint}" aria-description="${hint}"
    data-avg-alert-group="${escapeAvgDrop(groupId)}" data-avg-alert-section="${escapeAvgDrop(section)}" data-avg-alert-stamp="${escapeAvgDrop(selection.stamp)}"></button>`;
}
function purchaseAvgDropStatusLabel(state){
  return {armed:"하향 도달 감시 중",below:"수익 구간 대기",waiting:"시세·보유 확인 대기",triggered:"도달 · 발송 확인 중",sent:"발송됨 · 다시 켜야 재설정"}[state]||"서버 확인 전";
}
function purchaseAvgDropHint(control){
  if(!control)return "";
  const {owner,setting,observation}=control;
  const basis=observation.mixed?"연결 계좌 합산 평단":"평균매수가";
  const money=observation.state==="ready"?new Intl.NumberFormat("ko-KR",{style:"currency",currency:observation.currency,maximumFractionDigits:2}).format(observation.average):"";
  const status=setting?.enabled?purchaseAvgDropStatusLabel(assetStore.purchaseAvgDropServerStatus?.(owner.id,setting.generation)):"꺼짐";
  return [basis,money,status].filter(Boolean).join(" · ");
}
// 다른 탭이 저장해도 입력 중인 칸은 다시 그리지 않는다. 표시와 누를 때 쓰는 기준(stamp)을 함께 최신 기록에 맞춘다.
assetStore.subscribe(type=>{
  if(type==="change"&&typeof document==="object"&&/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName))
    updatePurchaseAvgDropLabels();
});
function updatePurchaseAvgDropLabels(){
  document.querySelectorAll("[data-avg-alert-group]").forEach(button=>{
    const {avgAlertGroup,avgAlertSection}=button.dataset;
    const group=purchaseAvgDropSection(assetStore.doc.allocation,avgAlertGroup,avgAlertSection,assetStore.prices);
    const hint=purchaseAvgDropHint(group?.control);
    button.setAttribute("aria-checked",String(group?.on===true));
    button.dataset.avgAlertStamp=group?.stamp??"";
    button.title=hint;
    button.setAttribute("aria-description",hint);
  });
  document.querySelectorAll("[data-purchase-avg-drop]").forEach(button=>{
    const rowId=decodeURIComponent(button.dataset.purchaseAvgDrop),control=purchaseAvgDropControl(assetStore.doc.allocation,rowId,assetStore.prices);
    const hint=purchaseAvgDropHint(control);
    button.setAttribute("aria-checked",String(control?.setting?.enabled===true));
    button.title=hint;
    button.setAttribute("aria-description",hint);
  });
}
function bindPurchaseAvgDropButtons(view,redraw,bindAction){
  // 입력 중에는 포커스를 옮기지 않아 초안과 진행 중 저장을 건드리지 않는다(접기 버튼과 같음).
  const keepDraftFocus=e=>{if(e.button===0)e.preventDefault();};
  view?.querySelectorAll?.("[data-avg-alert-group]").forEach(button=>{
    button.onpointerdown=keepDraftFocus;
    button.onclick=async()=>{
      if(button.disabled)return;
      const {avgAlertGroup,avgAlertSection,avgAlertStamp}=button.dataset;
      button.disabled=true;
      try{
        const ok=await assetStore.setSectionPurchaseAvgDrop(avgAlertGroup,avgAlertSection,avgAlertStamp);
        if(!ok)alert("평단 도달 알림을 저장하지 못했습니다. 최신 기록과 기기 저장 상태를 확인해 주세요.");
      }finally{button.disabled=false;redraw();}
    };
  });
  view?.querySelectorAll?.("[data-purchase-avg-drop]").forEach(button=>{
    const rowId=decodeURIComponent(button.dataset.purchaseAvgDrop);
    const read=()=>{
      const control=purchaseAvgDropControl(assetStore.doc.allocation,rowId,assetStore.prices);
      const on=button.getAttribute("aria-checked")==="true";
      if(!control||on!==(control.setting?.enabled===true))return null;
      return {owner:control.owner.id,generation:control.setting?.generation,on};
    };
    const toggle=async request=>{
      if(button.disabled)return;
      if(!request)return redraw();
      button.disabled=true;
      try{
        const ok=await assetStore.setPurchaseAvgDrop(rowId,request.owner,request.generation,!request.on);
        if(!ok)alert("평단 도달 알림을 저장하지 못했습니다. 최신 기록과 기기 저장 상태를 확인해 주세요.");
        return ok;
      }finally{button.disabled=false;redraw();}
    };
    // 플래너 입력 저장이 카드를 다시 그려도 누른 시점의 소유자와 세대로만 실행한다.
    if(bindAction)bindAction(button,toggle,{read});
    else {
      button.onpointerdown=keepDraftFocus;
      button.onclick=()=>toggle(read());
    }
  });
}
