// 플래너와 자산 배분의 달러선물 보유 계산(화면·저장 없음).
const FUTURE_CONTRACT_SIZE = 10000;
// 현재 기대손익 = (price−단순평균가)×계약×1만 + baselinePnl(누적 정산손익: 직접 입력 + 손절 체크 실현손익, futures-rebuy.js) + 월물 밖 옛 매수.
// 편입 매수는 월물에 이미 포함; 미매수 유효 가격만 projected에 추가. price 기본은 목표 환율, invested는 보유 매수금액.
function futuresSummary(f, price=futureTargetOf(f)){
  const tr=f.levels.flatMap((l,li)=>(l.tranches||[]).map((t,ti)=>({...t,price:f.buyPlan?.endLine?Number(t.price)||0:futureTranchePrice(f.levels,li,t,ti)}))), gainAt=p=>(price-Number(p))*FUTURE_CONTRACT_SIZE;
  const positions=f.positions.filter(p=>Number(p.contracts));
  const posContracts=positions.reduce((s,p)=>s+(Number(p.contracts)||0),0);
  const existing=(Number(f.baselinePnl)||0)+positions.reduce((s,p)=>s+gainAt(p.settlementPrice)*(Number(p.contracts)||0),0);
  const legacy=tr.filter(t=>t.completed&&!t.mergedMonth); // 이 기능 이전에 체크된 계약: 보유 월물 밖에서 따로 계산
  const legacyGain=legacy.reduce((s,t)=>s+gainAt(t.executionPrice??t.price),0);
  const open=tr.filter(t=>!t.completed&&Number(t.price)>0), unpriced=tr.filter(t=>!t.completed&&!(Number(t.price)>0)).length;
  const remaining=open.reduce((s,t)=>s+gainAt(t.price),0), current=existing+legacyGain;
  const priced=tr.map(t=>Number(t.completed?(t.executionPrice??t.price):t.price)).filter(p=>p>0);
  const invested=(positions.reduce((s,p)=>s+Number(p.settlementPrice)*(Number(p.contracts)||0),0)+legacy.reduce((s,t)=>s+Number(t.executionPrice??t.price),0))*FUTURE_CONTRACT_SIZE;
  const knownPrice=value=>Number.isFinite(Number(value))&&Number(value)>0;
  const validHoldings=positions.every(p=>Number(p.contracts)>0&&knownPrice(p.settlementPrice))&&
    legacy.every(t=>knownPrice(t.executionPrice??t.price));
  return {existing,current,remaining,projected:current+remaining,posContracts,invested,validHoldings,legacyCount:legacy.length,openCount:open.length,unpriced,avg:priced.length?priced.reduce((a,b)=>a+b,0)/priced.length:null,total:tr.length};
}
// 실현한 정산손익은 계좌 예수금에 이미 반영되므로 보유분에서 제외한다.
function futuresHeldProfit(f,s){return s.current-(Number(f.baselinePnl)||0);}

// 수집 시각은 서로 다른 수집본을 비교하고, 같은 수집 시각의 파일 교체와 404는
// 로컬 반영 순서로 판정한다. 조회 발행 순서는 늦은 응답을 막는 데 별도로 쓴다.
// 두 값은 기존 시세 캐시용이며 투자 기록에는 쓰지 않는다.
let futuresPriceReadOrder=0;
const futuresPriceReadOf=(cache,atRequest=false)=>atRequest&&Number.isFinite(cache?.futuresPoll)?cache.futuresPoll:
  Number.isFinite(cache?.futuresRead)?cache.futuresRead:0;
function futuresPriceReadStamp(after=0){
  const clock=typeof performance!=="undefined"?performance.timeOrigin+performance.now():NaN;
  return futuresPriceReadOrder=Math.max(Number.isFinite(clock)?clock:Date.now(),Math.max(after,futuresPriceReadOrder)+0.001);
}
function futuresMarginPriceSource(planner,assets,repo){
  if(repo&&planner?.marginCalendarRepo!==repo)planner=null;
  if(repo&&assets?.repo!==repo)assets=null;
  const observed=futuresPriceReadOf(assets),plannerRead=futuresPriceReadOf(planner);
  if(assets?.futuresFileMissing&&observed>0)return observed>=plannerRead?null:planner;
  if(!assets?.futures)return planner;
  if(!planner?.futures)return assets;
  const assetAt=Date.parse(assets.updatedAt),plannerAt=Date.parse(planner.updatedAt);
  const latest=observed>plannerRead?assets:planner;
  const selected=Number.isFinite(assetAt)&&(!Number.isFinite(plannerAt)||assetAt>plannerAt)?assets:
    Number.isFinite(plannerAt)&&(!Number.isFinite(assetAt)||plannerAt>assetAt)?planner:latest;
  return futuresCalendarEvidence(selected,latest);
}
function futuresMarginPriceEntries(doc){
  return Object.fromEntries(Object.entries(doc?.futures||{}).filter(([month,q])=>
    /^\d{4}(0[1-9]|1[0-2])$/.test(month)&&q?.kind==="달러선물"&&priceEntry(q)&&
    Number.isFinite(Number(q.close))&&Number(q.close)>0).map(([month,q])=>
    [month,{kind:q.kind,asOf:q.asOf,close:Number(q.close),ma:{},...(q.stale?{stale:true}:{})}]));
}

const FUTURES_PNL_FIRST_MONTH="2026-12";
const futuresPnlMonthNow=now=>futuresKstDay(now).slice(0,7);
const futuresWindowMonthOf=i=>`${String(Math.floor(i/12)).padStart(4,"0")}-${String(i%12+1).padStart(2,"0")}`;
function futuresWindowRange(now=Date.now(),prices=null){
  const at=Math.max(now,futuresPnlProvenAt(prices)||-Infinity),month=futuresPnlMonthNow(at);
  const start=futuresWindowMonthOf(externalData.futuresWindowIndex(month)-11);
  return {start,asOf:futuresKstDay(at-864e5),month};
}
const futuresWindowDisplay=f=>f.baselinePnlWindow?(Number(f.baselinePnl)||0)-f.baselinePnlWindow.carry:f.baselinePnl;
function futuresWindowAverages(f){
  return (f.positions||[]).map(p=>[String(p.month),Number(p.contracts),Number(p.settlementPrice)])
    .filter(([m,n,p])=>externalData.futuresPnlContract(m)&&Number.isSafeInteger(n)&&n>0&&externalData.futuresWindowAmount(p)&&p>0)
    .sort((a,b)=>a[0].localeCompare(b[0])||a[1]-b[1]||a[2]-b[2]);
}
// 월별 원장은 읽기만 한다. 연도 일괄 금액이 있는 해(0원도 포함)와 중복 연도는 출처로 쓰지 않는다.
function futuresWindowLedgerMonth(ledger,month){
  const years=(Array.isArray(ledger?.years)?ledger.years:[]).filter(y=>String(y?.year)===month.slice(0,4));
  if(years.length!==1||String(years[0].futures??"").trim()!=="")return null;
  const n=ledgerMonths(years[0]).get(Number(month.slice(5)))?.futures;
  const v=typeof n==="number"||typeof n==="string"&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(n.trim())?Number(n):null;
  return externalData.futuresWindowAmount(v)?v:null;
}
// 월초 첫 변경 전에 실제로 남아 있던 보유만 정산 평균가 보정의 후보가 된다.
// 마지막 #fpnl의 평균가는 확인창 전용이다. 전월에 고친 가격을 월초 입력으로 간주하지 않는다.
function futuresWindowOpening(f,range){
  const w=f?.baselinePnlWindow;
  if(!w||range.asOf.slice(0,7)>=range.month)return null;
  if(w.opening?.month===range.month)return w.opening;
  if(w.asOf>=range.asOf)return null;
  const held=futuresWindowAverages(f),lots={};
  for(const [m,n] of held)lots[m]=Object.hasOwn(lots,m)?[0,0]:[n,0];
  return {month:range.month,lots};
}
function withFuturesWindowOpening(f,opening){
  const previous=f.baselinePnlWindow,window={...previous,opening};
  // 지난 달의 확정 표식은 새 월의 (미확정) 직접 입력·체결에 따라오지 않는다.
  if(previous.opening?.month!==opening.month){
    delete window.preserveMonth;
    delete window.beforeFirstSession;
  }
  return {...f,baselinePnlWindow:window};
}
function futuresOpeningQuantities(f){
  const map=new Map();
  for(const p of f.positions||[])if(Number(p.contracts)>0){
    const month=String(p.month);map.set(month,(map.get(month)||0)+Number(p.contracts));
  }
  return map;
}
// 체결 근거는 실제 보유에 편입된 월물별로 비교한다. 순서·계획 보관·월물 밖 기록은
// 보유 변경이 아니다. 손절이 여러 월물에 걸치면 각 월물의 실제 legs를 비교한다.
function futuresOpeningExecutions(f,months){
  const executions=new Map(),r=f.rebuy||{};
  const add=(month,row)=>{
    const key=String(month);
    if(!months.has(key))return;
    if(!executions.has(key))executions.set(key,[]);
    executions.get(key).push(JSON.stringify(row));
  };
  const buy=t=>add(t.mergedMonth,["buy",Number(t.executionPrice??t.price)]);
  for(const l of f.levels||[])for(const t of l.tranches||[])if(t.completed)buy(t);
  for(const p of f.buyPlanArchive||[])for(const t of p.rounds||[])buy(t);
  for(const cut of r.cuts||[]){
    if(!cut)continue; // 아직 체결하지 않은 손절 회차
    const sold=Number(cut.price)||Number(cut.targetPrice);
    for(const leg of cut.legs?.length?cut.legs:[cut])
      add(leg.month,["cut",Number(leg.contracts),sold,Number(leg.settlementPrice)]);
  }
  const rebuy=(rec,price)=>add(rec.month,["rebuy",Number(rec.contracts),Number(price)]);
  for(const stage of r.stages||[]){
    if(stage.done)rebuy(stage,stage.execPrice);
    else for(const b of stage.buys||[])if(b)rebuy(b,b.price);
  }
  for(const rec of r.returns||[])if(rec?.done)rebuy(rec,rec.execPrice??rec.price);
  for(const [m,rows] of executions)executions.set(m,JSON.stringify(rows.sort()));
  return executions;
}
// 첫 실질 보유 변경 전의 월초 후보를 확정한다. 후보가 없거나 기존 후보가
// 그대로여도, 새 계약이 다음 입력에서 후보로 들어오지 않도록 빈 목록까지 보존한다.
// 확정 후에는 후보를 추가하지 않고, 해당 월물의 수량·체결 근거가 바뀌면 자격만 해제한다.
function trackFuturesWindowOpening(before,next,prices,now=Date.now()){
  if(!before?.baselinePnlWindow||!next?.baselinePnlWindow)return next;
  const opening=futuresWindowOpening(before,futuresWindowRange(now,prices));
  if(!opening)return next;
  const existing=next.baselinePnlWindow.opening;
  const recorded=existing?.month===opening.month;
  const live=recorded?existing:opening;
  const oldQty=futuresOpeningQuantities(before),newQty=futuresOpeningQuantities(next);
  const quantityChanged=new Set([...oldQty.keys(),...newQty.keys()].filter(m=>oldQty.get(m)!==newQty.get(m)));
  const months=new Set(Object.keys(live.lots).filter(m=>live.lots[m][0]>0));
  const oldExec=months.size?futuresOpeningExecutions(before,months):new Map();
  const newExec=months.size?futuresOpeningExecutions(next,months):new Map();
  const invalidated=[...months].filter(m=>quantityChanged.has(m)||oldExec.get(m)!==newExec.get(m));
  if(!invalidated.length&&(recorded||!quantityChanged.size))return next;
  const lots={...live.lots};
  // 이미 직접 입력한 보정분은 보존한다. 수량을 되돌려도 자격은 복구하지 않는다.
  for(const m of invalidated)lots[m]=[0,lots[m][1]];
  return withFuturesWindowOpening(next,{...live,lots});
}
// 현재 탭의 삭제 실행 취소로 증명된 한 월물만 같은 월초에 되살린다. 일반 수량 원복,
// 새 월물이나 이미 자격이 없었던 월물은 이 근거를 만들지 않는다.
function futuresDeletionOpeningProof(f,position,prices,now=Date.now()){
  const opening=futuresWindowOpening(f,futuresWindowRange(now,prices)),contract=String(position.month);
  const lot=opening?.lots[contract];
  return lot?.[0]>0&&lot[0]===Number(position.contracts)?{month:opening.month,contract,lot:[...lot]}:null;
}
function restoreFuturesDeletionOpening(f,proof,prices,now=Date.now()){
  if(!proof)return f;
  const opening=futuresWindowOpening(f,futuresWindowRange(now,prices));
  if(!opening||opening.month!==proof.month)return f;
  const row=opening.lots[proof.contract];
  if(!row||row[0]!==0||row[1]!==proof.lot[1]||
     futuresOpeningQuantities(f).get(proof.contract)!==proof.lot[0])return f;
  return withFuturesWindowOpening(f,{...opening,lots:{...opening.lots,[proof.contract]:proof.lot}});
}
function futuresOpeningAdjustment(next,delta,months,prices,month){
  if(!delta)return {next};
  // 같은 정산가로 전후를 비교하면 기존 월물 평균가 변경분은 (전−후)×수량뿐이다.
  // 그래도 해당 월물의 월초 정산이 확인되어야 적용한다. 신규/무관한 월물은 대조하지 않는다.
  const lots=months.map(m=>({month:m,contracts:1,price:1}));
  if(futuresPnlRawAtSettlement({baselinePnl:0,lots},next,prices,month).reason)return {error:"월초 정산가 대기"};
  const window={...next.baselinePnlWindow};
  const adjustment=(window.adjustment??0)+delta,valid=externalData.futuresWindowAmount;
  if(!valid(adjustment)||!valid(next.baselinePnl-adjustment))return {error:"정산손익 합계가 저장할 수 있는 범위를 넘었습니다."};
  if(adjustment)window.adjustment=adjustment;else delete window.adjustment;
  return {next:{...next,baselinePnlWindow:window}};
}
function prepareFuturesWindowAverage(f,next,prices,now=Date.now()){
  const w=f.baselinePnlWindow,range=futuresWindowRange(now,prices),opening=futuresWindowOpening(f,range);
  if(!opening)return {next};
  const applied=w.asOf===range.asOf&&w.preserveMonth,after=new Map(futuresWindowAverages(next).map(row=>[row[0],row]));
  const lots={...opening.lots},months=[];let total=0;
  for(const [m,n,p] of futuresWindowAverages(f)){
    const [eligible,pending]=lots[m]||[],target=after.get(m);
    if(!eligible||eligible!==n||target?.[1]!==n||target[2]===p)continue;
    const delta=(p-target[2])*n*FUTURE_CONTRACT_SIZE;
    if(!externalData.futuresWindowAmount(delta+pending))return {error:"정산손익 합계가 저장할 수 있는 범위를 넘었습니다."};
    total+=delta;months.push(m);
    if(!applied)lots[m]=[eligible,pending+delta];
  }
  if(!months.length)return {next};
  const draft=withFuturesWindowOpening(next,{...opening,lots});
  return applied?futuresOpeningAdjustment(draft,total,months,prices,range.month):{next:draft};
}
// 달력 근거는 누적 입력일과 별개다. through는 이미 이월 보정한 기준일,
// first는 당시 확인한 당월 첫 거래일이다. 옛 표식은 저장한 기준일까지의 증거만 있다.
function futuresWindowSessionProof(window,month){
  const saved=window?.beforeFirstSession;
  const proof=saved===true?{through:window.asOf}:saved;
  return typeof proof?.through==="string"&&proof.through.slice(0,7)===month?proof:null;
}
// 분쟁은 정보 누락이 아니다. 기록한 달력은 날짜별 최신 확인값과 분쟁 표식이
// 모두 없는 곳만 메운다. 읽기와 입력이 같은 우선순위를 사용한다.
function futuresWindowCalendarEvidence(prices){
  const days=prices?.usdFuturesCalendar?.days||{};
  const disputed=new Set(Array.isArray(prices?.usdCalendarDisputedDays)?prices.usdCalendarDisputedDays:[]);
  const observed=new Set([...Object.keys(days),...disputed]);
  const dayOf=day=>disputed.has(day)?"disputed":days[day]===true?"open":days[day]===false?"closed":"missing";
  return {observed,dayOf};
}
// 예전 표식은 최초 당월 입력의 기준일을 남기지 않았다. 최신 입력일로
// 소급 확대하지 않고, 당시 확인한 개장일 자체까지만 근거로 인정한다.
function futuresWindowAttributionBound(window,proof){
  return proof?.attributedThrough??(proof?.first&&proof.first<=window.asOf?proof.first:null);
}
function futuresWindowUncertain(f,month,prices){
  const w=f?.baselinePnlWindow,proof=futuresWindowSessionProof(w,month);
  if(w?.unresolvedMonth===month)return true;
  if(!proof)return false;
  const {observed,dayOf}=futuresWindowCalendarEvidence(prices);
  const bound=futuresWindowAttributionBound(w,proof);
  // 단순 누락은 저장 당시 개장을 무효로 하지 않는다. 휴장 정정·분쟁이면
  // 최초 당월 귀속 기준일까지의 다른 개장만 그 귀속을 뒷받침할 수 있다.
  let hasOpening=!bound||dayOf(proof.first)==="missing";
  for(const day of observed){
    if(typeof day!=="string"||day.slice(0,7)!==month)continue;
    const state=dayOf(day);
    if(day<=proof.through&&(state==="open"||state==="disputed"))return true;
    if(bound&&day>proof.through&&day<=bound&&state==="open")hasOpening=true;
  }
  return !hasOpening;
}
// 날짜를 순서대로 확인해 기준일까지 거래가 있었는지 판정한다. 기준일 뒤의
// 빈 날짜·분쟁은 이미 확인한 휴장 범위를 깨지 않지만, 첫 거래일 근거로 남기지도 않는다.
function futuresWindowInputSession(range,prices,proof){
  const {dayOf}=futuresWindowCalendarEvidence(prices);
  let established=!!proof;
  for(let t=Date.parse(range.month+"-01");;t+=FUTURE_DAY_MS){
    const day=futuresUtcDay(t);
    if(day.slice(0,7)!==range.month)break;
    const weekday=new Date(t).getUTCDay();
    let state=dayOf(day);
    if(state==="missing"){
      if(proof?.first===day)state="open";
      else if(proof&&(day<=proof.through||day<proof.first))state="closed";
      else if(weekday===0||weekday===6)continue;
    }
    if(state==="open")return {state:day<=range.asOf?"after":"before",first:day};
    if(state==="closed"){established=true;continue;}
    return {state:day>range.asOf&&established?"before":"unknown"};
  }
  return {state:established?"before":"unknown"};
}
// 과거 보정 근거의 유효성을 먼저 확인한 뒤 신규 입력의 범위를 따로 판정한다.
// 새 달 거래 전까지는 전월 몫만 있고, 거래 뒤에는 완전한 원장으로만 분리한다.
function futuresLateWindowOpening(f,range,ledger,prices,cashDelta,add){
  const old=f.baselinePnlWindow;
  if(!old)return {};
  if(futuresWindowUncertain(f,range.month,prices))return {unresolved:true};
  const prev=futuresWindowMonthOf(externalData.futuresWindowIndex(range.month)-1);
  const crossed=old.asOf.slice(0,7)<range.month;
  const calendar=prices?.usdFuturesCalendar;
  const proof=futuresWindowSessionProof(old,range.month);
  const bound=futuresWindowAttributionBound(old,proof);
  // 이미 당월로 귀속한 경우 위의 조회 검증을 통과한 같은 근거를 쓴다.
  // 이후 입력이 최초 상한을 밀거나 앞선 분쟁을 다시 확정할 필요는 없다.
  if(bound)return {proof:{...proof,attributedThrough:bound}};
  const session=futuresWindowInputSession(range,prices,proof);
  const beforeFirst=session.state==="before";
  if(!crossed&&!beforeFirst){
    if(proof&&session.state==="unknown")return {unresolved:true};
    return {proof:proof?{through:proof.through,first:session.first,attributedThrough:range.asOf}:null};
  }
  const sameHoldings=JSON.stringify(futuresWindowAverages(f))===JSON.stringify(old.averages);
  const noLocalSettlement=f.baselinePnl===add(old.amount,old.carry);
  if(beforeFirst&&sameHoldings&&noLocalSettlement){
    return {adjustment:cashDelta(),proof:{through:range.asOf,...(session.first?{first:session.first}:{})}};
  }
  if(!crossed)return {unresolved:true};
  const last=futuresPnlMonthSession(range.month,calendar,-1);
  const previousEnd=futuresUtcDay(Date.parse(range.month+"-01")-FUTURE_DAY_MS);
  if(old.asOf>=(last||previousEnd))return {};
  if(!sameHoldings||!noLocalSettlement)return {unresolved:true};
  let total=0;
  const start=externalData.futuresWindowIndex(old.start),end=externalData.futuresWindowIndex(prev);
  for(let i=start;i<=end;i++){
    const value=futuresWindowLedgerMonth(ledger,futuresWindowMonthOf(i));
    if(value===null)return {unresolved:true};
    total=add(total,value);
  }
  return {adjustment:add(total,-old.amount)};
}
// 기준은 처음 저장한 12개월부터 추적한다. 빠진 달의 원장만 더하고, 지난 원장 정정은
// 전체 누적에만 반영한다. 최근 36개 밖의 근거는 이월 합계에만 남긴다.
function prepareFuturesWindow(f,amount,ledger,prices,now=Date.now()){
  const range=futuresWindowRange(now,prices),valid=externalData.futuresWindowAmount;
  if(!externalData.futuresWindowMonth(range.start)||!valid(amount))return {error:"증권사 실현손익을 확인하세요."};
  const monthIndex=externalData.futuresWindowIndex,end=monthIndex(range.start),old=f.baselinePnlWindow;
  const oldEnd=old?monthIndex(old.start):end,limit=externalData.futuresWindowEvidenceLimit;
  if(end<oldEnd||old?.asOf>range.asOf)return {error:"기기 날짜가 마지막 실현손익 기준일보다 앞섭니다. 날짜를 확인하세요."};
  const past=old?.months||{},priorKeys=Object.keys(past).sort();
  const from=priorKeys.length?monthIndex(priorKeys[0]):oldEnd,retainFrom=Math.max(from,end-limit);
  const months={};let carry=old?.carry??0,correction=0;
  const add=(a,b)=>{const n=a+b;if(!valid(n))throw Error("정산손익 합계가 저장할 수 있는 범위를 넘었습니다.");return n;};
  try{
    for(let i=from;i<end;i++){
      const m=futuresWindowMonthOf(i),value=futuresWindowLedgerMonth(ledger,m);
      if(value===null)return {missing:m};
      if(i<oldEnd){
        const delta=add(value,-past[m]);carry=add(carry,delta);correction=add(correction,delta);
      }else carry=add(carry,value);
      if(i>=retainFrom)months[m]=value;
    }
    if(priorKeys.length<limit&&end-from<limit)carry=Object.values(months).reduce((sum,value)=>add(sum,value),0);
    const averages=futuresWindowAverages(f),baselinePnl=add(amount,carry);
    const next={...f,baselinePnl,baselinePnlWindow:{start:range.start,asOf:range.asOf,amount,carry,averages}};
    if(Object.keys(months).length)next.baselinePnlWindow.months=months;
    const adjustment=add(old?.adjustment??0,correction);
    if(adjustment)next.baselinePnlWindow.adjustment=adjustment;
    const opening=futuresWindowOpening(f,range);
    const cashDelta=()=>add(add(baselinePnl,-Number(f.baselinePnl)),-correction);
    if(opening){
      next.baselinePnlWindow.preserveMonth=true;
      const entries=Object.entries(opening.lots),pending=entries.reduce((sum,[,row])=>add(sum,row[1]),0);
      next.baselinePnlWindow.opening={...opening,lots:Object.fromEntries(entries.map(([m,[n]])=>[m,[n,0]]))};
      const baselineDelta=cashDelta();
      const proof=entries.filter(([,row])=>row[1]!==0||baselineDelta!==0&&row[0]>0).map(([m])=>m);
      return futuresOpeningAdjustment(next,add(baselineDelta,pending),proof,prices,range.month);
    }
    const late=futuresLateWindowOpening(f,range,ledger,prices,cashDelta,add);
    if(late.unresolved)next.baselinePnlWindow.unresolvedMonth=range.month;
    if(late.proof)next.baselinePnlWindow.beforeFirstSession=late.proof;
    return futuresOpeningAdjustment(next,late.adjustment??0,[],prices,range.month);
  }catch(error){return {error:error.message};}
}
// T를 만드는 입력만 정규화해 저장한다. 월물 순서·숫자 문자열 차이는 수정이 아니다.
function futuresPnlRaw(f){
  if(!f)return null;
  const lot=(m,contracts,price)=>({month:externalData.futuresPnlContract(String(m))?String(m):null,contracts,price:Number(price)});
  const lots=(f.positions||[]).filter(p=>Number(p.contracts)).map(p=>lot(p.month,Number(p.contracts),p.settlementPrice));
  (f.levels||[]).forEach((l,li)=>(l.tranches||[]).forEach((t,ti)=>{
    if(!t.completed||t.mergedMonth)return;
    const price=f.buyPlan?.endLine?Number(t.price)||0:futureTranchePrice(f.levels,li,t,ti);
    lots.push(lot(t.month,1,t.executionPrice??price));
  }));
  const raw={baselinePnl:(Number(f.baselinePnl)||0)-(f.baselinePnlWindow?.adjustment??0),lots};
  return externalData.futuresPnlRawValid(raw)?raw:null;
}
function futuresPnlKey(raw){
  if(!raw)return null;
  return JSON.stringify([raw.baselinePnl,raw.lots.map(l=>JSON.stringify([l.month,l.contracts,l.price])).sort()]);
}
const futuresPnlMatch=(left,right)=>!!left&&!!right&&futuresPnlKey(left)===futuresPnlKey(right);
const futuresPnlVerifiedStart=start=>start?.confirmed===true;
const futuresPnlDisputedStart=start=>start?.disputed===true;
const futuresPnlStartsOf=f=>externalData.futuresPnlFieldsValid({monthPnlStarts:f?.monthPnlStarts})?f?.monthPnlStarts||{}:{};
function futuresPnlCurrentCheck(f,raw=futuresPnlRaw(f)){
  const check=f?.monthPnlCheck;
  return check&&externalData.futuresPnlFieldsValid({monthPnlCheck:check})&&futuresPnlMatch(check.raw,raw)?check:null;
}
// 전월의 확인 기록은 같은 원값이 유지되면 당월에도 유효하다. 당월 차단만 당월을 닫는다.
const futuresPnlCheckUsable=(check,month)=>!!check&&check.month<=month&&!(check.month===month&&check.blocked);
// 전월 확인 뒤 보유가 그대로면 그 보유가 당월 월초 보유다. 확정 월초의 원값이 전월 확인과 다르면 서로
// 받지 못한 두 기기가 월 경계 앞뒤로 보유를 바꾼 것이라(충돌 창에서 원격 선택 등) 어느 쪽도 증거가 아니다.
const futuresPnlStartConflict=(check,month,start)=>!!check&&check.month<month&&start&&
  !futuresPnlMatch(start.raw,check.raw);
function futuresPnlBasisForCheck(raw,check,month,start){
  if(month<FUTURES_PNL_FIRST_MONTH||!futuresPnlCheckUsable(check,month)||futuresPnlStartConflict(check,month,start)||
      (start?!futuresPnlVerifiedStart(start):month===FUTURES_PNL_FIRST_MONTH||check.month===month))return null;
  const basis=start?.raw||raw;
  return externalData.futuresPnlRawValid(basis)&&basis.lots.every(l=>l.month)?{basis,start}:null;
}
// 시세 파일 updatedAt은 수집기(GitHub 서버)가 수집할 때 쓴 시각이라 실제 시각의 하한이다.
// 기기 시계는 앞서거나 늦을 수 있어 새 달이 시작됐다는 증거가 되지 못한다.
function futuresPnlTimestamp(value){
  if(typeof value!=="string")return NaN;
  const match=/^(?!0000)(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if(!match)return NaN;
  const day=Date.parse(match[1]+"T00:00:00Z");
  return Number.isFinite(day)&&futuresUtcDay(day)===match[1]?Date.parse(value):NaN;
}
// 옛 시세 캐시는 원본의 배열 등을 문자열로 바꿨으므로 새로 확인할 때까진 증거가 아니다.
const futuresPnlProofStamp=value=>Number.isFinite(futuresPnlTimestamp(value))?value:null;
const futuresPnlProvenAt=prices=>{
  if(!prices)return NaN;
  const cached=prices.format!==undefined||Object.hasOwn(prices,"repo")||Object.hasOwn(prices,"marginCalendarRepo");
  const stamp=cached?prices.futuresPnlCollectedAt:prices.updatedAt;
  return stamp===prices.updatedAt?futuresPnlTimestamp(stamp):NaN;
};
const futuresPnlProvenMonth=prices=>{const at=futuresPnlProvenAt(prices);return Number.isFinite(at)?futuresPnlMonthNow(at):"";};
// 변경된 원값만 확인 이력을 기록한다. 12월 시작점은 승인된 수동 이관만 인정한다.
// 기록할 달은 기기 달과 수집 시각의 달 중 늦은 달이다. 전월 확인으로 새 달 월초를 열 때는 수집 시각이
// 그달에 들어야 확정한다. 증거가 없으면 앞선 시계가 전월 말 변경을 새 달 월초로 삼을 수 있으므로
// 그달 확인을 차단으로 남기고 월초는 만들지 않는다(그달 손익은 '이번 달 기준 없음').
function futuresPnlCapture(before,next,now=Date.now(),prices=null){
  const prev=futuresPnlRaw(before),raw=futuresPnlRaw(next);
  const provenAt=futuresPnlProvenAt(prices),proven=futuresPnlProvenMonth(prices),device=futuresPnlMonthNow(now);
  const month=proven>device?proven:device;
  if(!next||month<FUTURES_PNL_FIRST_MONTH||!raw||futuresPnlMatch(prev,raw))return next;
  const check=futuresPnlCurrentCheck(before,prev);
  const existing=futuresPnlStartsOf(next)[month];
  // 격리된 달은 새 보유·수집 시각으로도 다시 열지 않는다.
  if(futuresPnlDisputedStart(existing))return {...next,monthPnlCheck:{month,raw,blocked:true}};
  // 당월 확인값만으로는 예전의 미확인 월초를 확정할 수 없다.
  const opens=!!check&&check.month<month&&month>FUTURES_PNL_FIRST_MONTH&&!futuresPnlVerifiedStart(existing);
  const trusted=futuresPnlCheckUsable(check,month)&&(!opens||proven>=month)&&
    !futuresPnlStartConflict(check,month,existing);
  const result={...next,monthPnlCheck:{month,raw,...(!trusted?{blocked:true}:{})}};
  if(trusted&&opens){
    // 저장 검증은 at의 KST 달이 키와 같기를 요구한다. 늦은 시계면 수집 시각을 쓴다.
    const starts={...next.monthPnlStarts,[month]:{at:new Date(Math.max(now,provenAt)).toISOString(),raw:prev,confirmed:true}};
    result.monthPnlStarts=Object.fromEntries(Object.entries(starts).sort(([a],[b])=>b.localeCompare(a)).slice(0,3));
  }
  return result;
}
// 백업은 확정 근거가 아니지만, 유효한 분쟁은 기기 시계가 늦어도 확정을 막는다.
function futuresPnlRestore(before,restored,now=Date.now()){
  const result={...restored},month=futuresPnlMonthNow(now);
  const starts={...futuresPnlStartsOf(before)},incoming=futuresPnlStartsOf(restored);
  for(const [key,start] of Object.entries(incoming)){
    if(futuresPnlDisputedStart(start)&&!futuresPnlDisputedStart(starts[key]))starts[key]=start;
  }
  // 신뢰를 무효화하는 표식도 병합과 같은 최근 3개월 범위에서 보관한다.
  const kept=Object.keys(starts).sort().reverse();
  for(const key of kept.slice(3))delete starts[key];
  for(const key of Object.keys(incoming).sort().reverse()){
    if(Object.keys(starts).length>=3)break;
    const start=incoming[key];
    if(key>month||Object.hasOwn(starts,key)||futuresPnlDisputedStart(start))continue;
    const copy={...start};
    delete copy.confirmed;
    starts[key]=copy;
  }
  delete result.monthPnlStarts;delete result.monthPnlCheck;
  if(Object.keys(starts).length)result.monthPnlStarts=starts;
  const raw=futuresPnlRaw(before),check=futuresPnlCurrentCheck(before,raw);
  if(check&&futuresPnlMatch(raw,futuresPnlRaw(restored)))result.monthPnlCheck=check;
  return result;
}
// 확정된 공통 월초는 후속 보유 수정이나 확인값 유실과 무관하게 보호한다.
// 예비값의 수정·삭제는 같은 신뢰 구분·같은 월·같은 원값에 대해서만 합친다.
function futuresPnlMerge(next,local,remote,base,preferLocal){
  if(!next)return next;
  const l=futuresPnlStartsOf(local),r=futuresPnlStartsOf(remote),b=futuresPnlStartsOf(base);
  const months=[...new Set([...Object.keys(l),...Object.keys(r),...Object.keys(b)])].sort().reverse();
  const nowMonth=futuresPnlMonthNow(Date.now()),raw=futuresPnlRaw(next);
  const observations=[local,remote].map(f=>({check:futuresPnlCurrentCheck(f),starts:futuresPnlStartsOf(f)}));
  const matching=observations.filter(({check})=>check&&futuresPnlMatch(check.raw,raw));
  const rankMonth=matching.reduce((m,{check})=>check.month>m?check.month:m,nowMonth);
  const starts={},disputed=new Map();
  for(const month of months){
    if(Object.keys(starts).length>=3)break;
    const candidates=[b[month],r[month],l[month]].filter(Boolean);
    const confirmed=candidates.filter(futuresPnlVerifiedStart);
    const quarantined=candidates.filter(futuresPnlDisputedStart);
    // 신뢰된 미편집 보유의 암묵적 월초는 복원한 미확인 월초보다 우선한다.
    if(!quarantined.length&&!confirmed.length&&month===nowMonth&&[local,remote].some(f=>{
      const view=futuresPnlBasis(f,month);
      return view&&!view.start&&futuresPnlMatch(raw,view.basis);
    }))continue;
    const pool=quarantined.length?quarantined:confirmed.length?confirmed:candidates;
    const earliest=points=>points.reduce((a,x)=>x.at<a.at||
      x.at===a.at&&JSON.stringify(x.raw)<JSON.stringify(a.raw)?x:a);
    // 공통 확정 원값은 보호한다. 원값이 같으면 이미 저장소에 있는 at을 유지하여
    // 각 기기가 자신의 공통 시각만 되살리는 반복 게시를 막는다.
    let first=!quarantined.length&&futuresPnlVerifiedStart(b[month])?b[month]:earliest(pool);
    if(futuresPnlVerifiedStart(first)){
      const active=observations.filter(({check,starts:s})=>check?.month===month&&!check.blocked&&
        futuresPnlVerifiedStart(s[month]));
      const own=active.filter(({check})=>futuresPnlMatch(check.raw,raw)).map(o=>o.starts[month]);
      // 서로 다른 당월 편집의 시작점은 선택된 최종 보유를 확인한 쪽에만 붙인다.
      if(active.length>1&&!futuresPnlMatch(active[0].starts[month].raw,active[1].starts[month].raw)&&own.length===1)first=own[0];
      const unproven=own.length>1&&!futuresPnlMatch(own[0].raw,own[1].raw);
      // 지금 비교하는 두 기록이 이 월초를 뒷받침한다고 주장할 때만 계보를 대조한다.
      // 다른 월의 확인 순위나 기기 시각은 과거에 보관한 기준을 바꾸는 근거가 아니다.
      const claimed=active.length||observations.some(o=>futuresPnlVerifiedStart(o.starts[month])&&
        o.check?.month<month&&futuresPnlMatch(o.check.raw,o.starts[month].raw)&&
        futuresPnlMatch(o.starts[month].raw,first.raw));
      const contradicted=claimed&&matching.map(o=>o.check).find(c=>futuresPnlStartConflict(c,month,first));
      if(unproven||contradicted)disputed.set(month,{month,contradicted});
    }
    if(!quarantined.length&&pool.includes(r[month])&&futuresPnlMatch(r[month].raw,first.raw))first=r[month];
    const same=x=>futuresPnlDisputedStart(x)===futuresPnlDisputedStart(first)&&
      futuresPnlVerifiedStart(x)===futuresPnlVerifiedStart(first)&&futuresPnlMatch(x?.raw,first.raw);
    const baseValues=same(b[month])?b[month].settlements||{}:{};
    const valuesL=same(l[month])?l[month].settlements||{}:baseValues;
    const valuesR=same(r[month])?r[month].settlements||{}:baseValues;
    const settlements={};
    for(const key of new Set([...Object.keys(baseValues),...Object.keys(valuesL),...Object.keys(valuesR)])){
      const a=valuesL[key],d=valuesR[key],prior=baseValues[key],value=a===prior?d:d===prior||preferLocal?a:d;
      if(value!==undefined)settlements[key]=value;
    }
    const {settlements:unused,...point}=first;
    // 다른 보유의 증거와 섞였으면 원값·예비값 사본만 남기고 확정 근거로 쓰지 않는다.
    if(disputed.has(month)){
      delete point.confirmed;
      point.disputed=true;
    }
    starts[month]={...point,...(Object.keys(settlements).length?{settlements}:{})};
  }
  const result={...next};
  delete result.monthPnlStarts;delete result.monthPnlCheck;
  if(Object.keys(starts).length)result.monthPnlStarts=starts;
  // 선택된 보유·시작점으로 계산에 쓰이는 확인을 먼저 고른다. 같은 순위끼리만 최근 월을 우선한다.
  // 순위는 이 기기 달과 후보 중 가장 늦은 달 가운데 늦은 쪽에서 매긴다. 월 경계에서 기기 시계가
  // 엇갈려도 두 기기가 같은 확인을 골라 번갈아 게시하지 않는다. 앞선 시계의 차단은 그달에 쓸 수
  // 없어 같은 원값의 앞 달 확인에 밀리고, 홀로 남은 미래 확인은 기록에 남아도 그달 전에는
  // futuresPnlCheckUsable이 계산·확인 근거로 쓰지 않는다.
  const usable=({check,starts:s})=>!!futuresPnlBasisForCheck(raw,check,rankMonth,starts[rankMonth])&&
    (check.month<rankMonth||futuresPnlVerifiedStart(s[rankMonth])&&futuresPnlMatch(s[rankMonth].raw,starts[rankMonth]?.raw));
  const ranked=matching.sort((a,b)=>Number(usable(b))-Number(usable(a))||
    b.check.month.localeCompare(a.check.month)||Number(!!a.check.blocked)-Number(!!b.check.blocked))[0];
  // 더 늦은 순위 월로 비교해도 분쟁이 난 달의 확인값은 다시 채택하지 않는다.
  const dispute=disputed.get(rankMonth)||disputed.get(ranked?.check.month);
  const check=dispute?.contradicted||(ranked&&(dispute||ranked.check.month===rankMonth&&!ranked.check.blocked&&
    futuresPnlVerifiedStart(starts[rankMonth])&&!usable(ranked)?
      {month:dispute?.month??rankMonth,raw,blocked:true}:ranked.check));
  if(check)result.monthPnlCheck=check;
  return result;
}
function futuresPnlSettlements(incoming){
  if(!incoming||typeof incoming!=="object"||Array.isArray(incoming))return {};
  const dates=Object.keys(incoming).filter(day=>/^\d{4}-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&futuresUtcDay(Date.parse(day))===day).sort().slice(-95);
  return Object.fromEntries(dates.flatMap(day=>{
    const quotes=incoming[day];
    if(!quotes||typeof quotes!=="object"||Array.isArray(quotes))return [];
    const values=Object.fromEntries(Object.entries(quotes).filter(([m,v])=>externalData.futuresPnlContract(m)&&externalData.futuresPnlPrice(v)).slice(0,250));
    return Object.keys(values).length?[[day,values]]:[];
  }));
}
// 월말·월초 휴장 날짜를 모르면 주중이라는 이유만으로 거래일로 추정하지 않는다.
function futuresPnlMonthSession(month,calendar,direction){
  const day0=Date.parse(month+"-01T00:00:00Z");
  let t=direction<0?day0-FUTURE_DAY_MS:day0;
  for(let i=0;i<31;i++,t+=direction*FUTURE_DAY_MS){
    const day=futuresUtcDay(t),week=new Date(t).getUTCDay(),open=calendar?.days?.[day];
    if(week===0||week===6)continue;
    if(open===true)return day;
    if(open!==false)return null;
  }
  return null;
}
function futuresPnlBasis(f,month){
  if(f?.baselinePnlWindow?.unresolvedMonth===month||!f?.monthPnlCheck||!externalData.futuresPnlFieldsValid({monthPnlStarts:f.monthPnlStarts}))return null;
  const raw=futuresPnlRaw(f);
  return futuresPnlBasisForCheck(raw,futuresPnlCurrentCheck(f,raw),month,f.monthPnlStarts?.[month]);
}
// 예비 입력은 달력으로 첫 정규장(유일한 자동 수집 기회)이 끝났음을
// 증명할 때만 보인다. 늦게 도착한 공식 값은 입력값보다 항상 우선한다.
// 시작점이 없으면 입력이 지금 보유로 새 월초를 확정하므로, 기기 시계와 별개로
// 수집 시각이 기기와 같은 달이면서 그달 첫 정규장 종료(16:30) 뒤여야 한다.
function futuresPnlManualMonths(f,prices,now=Date.now()){
  const month=futuresPnlMonthNow(now),view=futuresPnlBasis(f,month);
  const first=futuresPnlMonthSession(month,prices?.usdFuturesCalendar,1);
  const prior=futuresPnlMonthSession(month,prices?.usdFuturesCalendar,-1);
  const closed=first?Date.parse(first+"T16:30:00+09:00"):NaN;
  if(futuresWindowUncertain(f,month,prices)||!view||month<=FUTURES_PNL_FIRST_MONTH||!first||!prior||now<closed)return [];
  if(!view.start&&!(futuresPnlProvenMonth(prices)===month&&futuresPnlProvenAt(prices)>=closed))return [];
  const official=futuresPnlSettlements(prices?.usdFuturesSettlements)[prior]||{};
  return [...new Set(view.basis.lots.map(l=>l.month))].filter(m=>!Object.hasOwn(official,m)).sort();
}
function setFuturesPnlManual(f,prices,contract,value,now=Date.now()){
  if(!futuresPnlManualMonths(f,prices,now).includes(contract)||value!==null&&!externalData.futuresPnlPrice(value))return false;
  const month=futuresPnlMonthNow(now),view=futuresPnlBasis(f,month);
  const settlements={...view.start?.settlements};
  if(value===null){
    if(!Object.hasOwn(settlements,contract))return false;
    delete settlements[contract];
  }else settlements[contract]=value;
  const start={at:view.start?.at??new Date(now).toISOString(),raw:view.basis,confirmed:true};
  if(Object.keys(settlements).length)start.settlements=settlements;
  f.monthPnlStarts=Object.fromEntries(Object.entries({...f.monthPnlStarts,[month]:start}).sort(([a],[b])=>b.localeCompare(a)).slice(0,3));
  return true;
}
function futuresPnlAtStart(f,prices,now){
  const month=futuresPnlMonthNow(now),view=futuresPnlBasis(f,month);
  if(futuresWindowUncertain(f,month,prices))return {reason:"월 경계 정산손익 확인 필요"};
  if(!view)return {reason:"이번 달 기준 없음"};
  return futuresPnlRawAtSettlement(view.basis,f,prices,month,view.start);
}
function futuresPnlRawAtSettlement(basis,f,prices,month,start=futuresPnlStartsOf(f)[month]){
  const day=futuresPnlMonthSession(month,prices?.usdFuturesCalendar,-1);
  const official=day?futuresPnlSettlements(prices?.usdFuturesSettlements)[day]:null;
  let value=basis.baselinePnl;
  for(const lot of basis.lots){
    const price=official?.[lot.month]??start?.settlements?.[lot.month];
    if(!externalData.futuresPnlPrice(price))return {reason:"월초 정산가 대기"};
    value+=(price-lot.price)*lot.contracts*FUTURE_CONTRACT_SIZE;
  }
  return {value};
}

// 자산 배분 보유 평가손익 카드와 달러선물 줄에서 같은 한 번의 계산을 쓴다. 예수금·총자산·배분 비중은 바꾸지 않는다.
function futuresMarginContribution(f,prices,now=Date.now()){
  if(!f||typeof f!=="object")return null;
  // 오래된 플래너 기록을 읽기만 한다. 배열 기본값도 원본에는 쓰지 않는다.
  const view={...f,positions:Array.isArray(f.positions)?f.positions.filter(Boolean):[],levels:Array.isArray(f.levels)?f.levels.filter(Boolean):[]};
  try{
    const quote=futuresEntry(prices,view),price=Number(quote?.close),hasPrice=price>0&&Number.isFinite(price);
    const byMonth=new Map();let knownContracts=0;
    for(const p of view.positions){
      const n=Number(p.contracts);
      if(!(n>0&&Number.isFinite(n)))continue;
      const month=externalData.futuresPnlContract(String(p.month))?String(p.month):"";
      byMonth.set(month,(byMonth.get(month)||0)+n);knownContracts+=n;
    }
    // 월물 밖 옛 매수 기록이 깨지면 손익을 추측하지 않는다. 확인되는 보유 월물만 표시한다.
    let s=null;
    try{s=futuresSummary(view,hasPrice?price:0);}catch{}
    const contracts=s?s.posContracts+s.legacyCount:knownContracts;
    if(!(contracts>0))return null;
    const result={contracts,byMonth,legacyCount:s?.legacyCount??0,price:hasPrice?price:null,
      quoteDay:hasPrice?quote.asOf:"",quoteStale:hasPrice&&(quote.stale===true||priceOld(quote,new Date(now)))};
    const margin=externalData.futureMarginRateValid(f.marginRateRecord)?f.marginRateRecord:null;
    if(margin){
      const [rate,enteredAt]=margin,check=futuresMarginWarning(margin,prices?.usdFuturesCalendar,now),day=futuresKstDay(Date.parse(enteredAt));
      const cost=s?s.invested*rate/100:0;
      Object.assign(result,{rate,day,check,...(s?.validHoldings&&cost>0&&Number.isFinite(cost)?{cost}:{})});
    }
    if(!s)return {...result,reason:"보유 단순평균가 확인 필요"};
    if(!margin)return {...result,reason:"증거금률 입력 필요"};
    if(!hasPrice)return {...result,reason:"시세 대기"};
    if(result.cost===undefined)return {...result,reason:"보유 단순평균가 확인 필요"};
    let start;
    try{start=futuresPnlAtStart(view,prices,now);}catch{
      // 보유 합계에서 건너뛴 깨진 옛 매수도 월초 보유 확인에서는 증거가 되지 못한다.
      const {cost:unused,...known}=result;
      return {...known,reason:"보유 단순평균가 확인 필요"};
    }
    if(start.reason)return {...result,reason:start.reason};
    const profit=(s.current-(f.baselinePnlWindow?.adjustment??0))-start.value;
    if(!Number.isFinite(profit))return {...result,reason:"보유 단순평균가 확인 필요"};
    return {...result,profit};
  }catch{return null;}
}

const FUTURE_DAY_MS=864e5, FUTURE_KST_MS=9*36e5;
const futuresUtcDay=ms=>new Date(ms).toISOString().slice(0,10);
const futuresKstDay=ms=>futuresUtcDay(ms+FUTURE_KST_MS);
function futuresCalendarDay(day){
  return typeof day==="string"&&/^(?!0000)\d{4}-\d\d-\d\d$/.test(day)&&
    Number.isFinite(Date.parse(day))&&futuresUtcDay(Date.parse(day))===day;
}
function futuresCalendarTimestamp(value){
  if(typeof value!=="string")return NaN;
  const m=/^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  return m&&futuresCalendarDay(m[1])?Date.parse(value):NaN;
}
// 일반 누락은 이전 달력을 보존한다. 분쟁 표식과 해소의 순서는 HTTP 응답 순서나
// ETag가 아니라 그 날짜를 실제로 담은 수집본의 시각으로 판정한다.
function futuresCalendarSnapshot(incoming,previous,updatedAt,reported,latest,older,cachedOnly=false){
  const t=futuresCalendarTimestamp(updatedAt),fresh=!cachedOnly&&Number.isFinite(t);
  const first=fresh?futuresKstDay(t-93*FUTURE_DAY_MS):null,last=fresh?futuresKstDay(t+31*FUTURE_DAY_MS):null,days={};
  const valid=day=>futuresCalendarDay(day)&&(!fresh||day>=first&&day<=last);
  const flags=(map,check=valid)=>map&&typeof map==="object"&&!Array.isArray(map)?
    Object.entries(map).filter(([day,open])=>check(day)&&typeof open==="boolean"):[];
  const dates=(values,check=valid)=>Array.isArray(values)?values.filter(check):[];
  const evidence=new Map();
  const knownAt=(cache,day)=>{
    const at=cache?.usdCalendarEvidenceAt?.[day];
    if(Number.isFinite(at)&&Math.abs(at)<8.63e15)return at;
    const previousT=futuresCalendarTimestamp(cache?.updatedAt);
    return Number.isFinite(previousT)?previousT:-Infinity;
  };
  // 오래된 본문이 들어와도 기존 분쟁의 보관 범위를 과거로 되돌리지 않는다.
  let bound=t;
  if(fresh)for(const cache of [older,latest]){
    for(const day of dates(cache?.usdCalendarDisputedDays,futuresCalendarDay))bound=Math.max(bound,knownAt(cache,day));
    for(const [day] of flags(cache?.usdCalendarResolvedDays,futuresCalendarDay))bound=Math.max(bound,knownAt(cache,day));
  }
  const proofDay=day=>futuresCalendarDay(day)&&(!fresh||
    day>=futuresKstDay(bound-93*FUTURE_DAY_MS)&&day<=futuresKstDay(bound+31*FUTURE_DAY_MS));
  const remember=(day,open,at)=>{
    const previous=evidence.get(day);
    if(!previous||at>previous.at||at===previous.at&&(open===null||previous.open!==null))
      evidence.set(day,{open,at});
  };
  for(const cache of [older,latest]){
    for(const [day,open] of flags(cache?.usdCalendarResolvedDays,proofDay))remember(day,open,knownAt(cache,day));
    for(const day of dates(cache?.usdCalendarDisputedDays,proofDay))remember(day,null,knownAt(cache,day));
  }
  // 잘못된 수집 시각의 응답은 새 달력이나 증거를 공급하지 못한다.
  if(fresh||cachedOnly)for(const [day,open] of flags(previous?.days))days[day]=open;
  if(fresh){
    for(const [day,open] of flags(incoming?.days)){
      if(!evidence.has(day))days[day]=open;
      else if(t>evidence.get(day).at)remember(day,open,t);
    }
    // 같은 수집 시각 또는 같은 파일에서 둘 다 보고하면 분쟁이 우선한다.
    for(const day of dates(reported))remember(day,null,t);
  }
  if(fresh||cachedOnly)for(const [day,{open}] of evidence){
    if(open===null)delete days[day];
    else if(valid(day))days[day]=open;
  }
  const kept=[...evidence.keys()].sort().slice(-125),pending=kept.filter(day=>evidence.get(day).open===null);
  const confirmed=kept.filter(day=>evidence.get(day).open!==null).map(day=>[day,evidence.get(day).open]);
  const timestamps=kept.filter(day=>Number.isFinite(evidence.get(day).at)).map(day=>[day,evidence.get(day).at]);
  return {usdFuturesCalendar:Object.keys(days).length?{days}:null,usdCalendarDisputedDays:pending,
    usdCalendarEvidenceAt:Object.fromEntries(timestamps),
    ...(confirmed.length?{usdCalendarResolvedDays:Object.fromEntries(confirmed)}:{})};
}
// 종가나 정산가 선택은 그대로 두고, 다른 경로가 확인한 분쟁 날짜만 공유한다.
function futuresCalendarEvidence(selected,latest){
  if(!selected||!latest||selected===latest||
    !(selected.usdCalendarDisputedDays?.length||latest.usdCalendarDisputedDays?.length||
      latest.usdCalendarResolvedDays))return selected;
  const {usdCalendarResolvedDays:unused,...quote}=selected;
  return {...quote,...futuresCalendarSnapshot(null,selected.usdFuturesCalendar,null,null,latest,selected,true)};
}
// 1% 미만은 스프레드 요율 혼동 가능성만 안내한다. 정기조정과 별개이며 저장은 제한하지 않는다.
// 매월 첫 월요일(휴장이면 다음 거래일) 시행, 산출 적용은 직전 정규장 종료 15:45 KST.
// 시세 파일에 없는 평일은 거래일로 가정한다. 달력을 쓰지 못할 때는 직전 금요일이다.
function futuresMarginWarnings(record,calendar,now=Date.now()){
  if(!externalData.futureMarginRateValid(record)||!Number.isFinite(now))return {spread:"",schedule:""};
  const kst=new Date(now+FUTURE_KST_MS), y=kst.getUTCFullYear(),m=kst.getUTCMonth(),days=calendar?.days;
  const open=day=>{const w=new Date(day).getUTCDay();return w!==0&&w!==6&&days?.[futuresUtcDay(day)]!==false;};
  let latest=null;
  for(const offset of [-1,0,1]){
    const first=Date.UTC(y,m+offset,1), monday=first+(8-new Date(first).getUTCDay())%7*FUTURE_DAY_MS;
    let session=monday;
    for(let i=0;i<14&&!open(session);i++)session+=FUTURE_DAY_MS;
    if(!open(session))session=monday;
    let prior=session-FUTURE_DAY_MS;
    for(let i=0;i<14&&!open(prior);i++)prior-=FUTURE_DAY_MS;
    if(!open(prior))prior=monday-3*FUTURE_DAY_MS;
    const cutoff=prior+(15*60+45)*60e3-FUTURE_KST_MS;
    if(cutoff<=now&&(!latest||cutoff>latest.cutoff))latest={cutoff,month:new Date(first).getUTCMonth()+1};
  }
  const spread=record[0]<1?"스프레드 증거금률일 수 있습니다. KRX 위탁증거금률을 확인하세요":"";
  const schedule=latest&&Date.parse(record[1])<latest.cutoff?`증거금률 확인 필요(${latest.month}월 정기조정)`:"";
  return {spread,schedule};
}
function futuresMarginWarning(record,calendar,now=Date.now()){
  const {spread,schedule}=futuresMarginWarnings(record,calendar,now);
  return [spread,schedule].filter(Boolean).join(" · ");
}
