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
  if(Number.isFinite(assetAt)&&(!Number.isFinite(plannerAt)||assetAt>plannerAt))return assets;
  if(Number.isFinite(plannerAt)&&(!Number.isFinite(assetAt)||plannerAt>assetAt))return planner;
  return observed>plannerRead?assets:planner;
}
function futuresMarginPriceEntries(doc){
  return Object.fromEntries(Object.entries(doc?.futures||{}).filter(([month,q])=>
    /^\d{4}(0[1-9]|1[0-2])$/.test(month)&&q?.kind==="달러선물"&&priceEntry(q)&&
    Number.isFinite(Number(q.close))&&Number(q.close)>0).map(([month,q])=>
    [month,{kind:q.kind,asOf:q.asOf,close:Number(q.close),ma:{},...(q.stale?{stale:true}:{})}]));
}

// 보유 평가손익 카드에만 쓰는 원화 값. 예수금·총자산·배분 비중은 바꾸지 않는다.
function futuresMarginContribution(f,prices,now=Date.now()){
  if(!f||typeof f!=="object")return null;
  // 오래된 플래너 기록을 읽기만 한다. 배열 기본값도 원본에는 쓰지 않는다.
  const view={...f,positions:Array.isArray(f.positions)?f.positions.filter(Boolean):[],levels:Array.isArray(f.levels)?f.levels.filter(Boolean):[]};
  try{
    const quote=futuresEntry(prices,view),price=Number(quote?.close),s=futuresSummary(view,Number.isFinite(price)?price:0);
    const contracts=s.posContracts+s.legacyCount;
    if(!(contracts>0))return null;
    const margin=externalData.futureMarginRateValid(f.marginRateRecord)?f.marginRateRecord:null;
    if(!margin)return {contracts,reason:"증거금률 입력 필요"};
    const [rate,enteredAt]=margin,check=futuresMarginWarning(margin,prices?.usdFuturesCalendar,now),day=futuresKstDay(Date.parse(enteredAt));
    if(!(price>0&&Number.isFinite(price)))return {contracts,reason:"시세 대기",check};
    const cost=s.invested*rate/100,profit=futuresHeldProfit(view,s);
    if(!s.validHoldings||!(cost>0&&Number.isFinite(cost)&&Number.isFinite(profit)))return {contracts,reason:"보유 단순평균가 확인 필요",check};
    return {contracts,cost,profit,rate,day,check,quoteDay:quote.asOf,quoteStale:quote.stale===true||priceOld(quote,new Date(now))};
  }catch{return null;}
}

const FUTURE_DAY_MS=864e5, FUTURE_KST_MS=9*36e5;
const futuresUtcDay=ms=>new Date(ms).toISOString().slice(0,10);
const futuresKstDay=ms=>futuresUtcDay(ms+FUTURE_KST_MS);
// 시세 파일의 KRX 달력은 날짜별 확정 상태다. 같은 날짜가 다시 오면 새 값을 우선한다.
// 캐시가 짧게 굴러가도 이미 받은 최근 달력으로 과거 조정일을 계속 확인한다.
function futuresMarginCalendar(incoming,previous,updatedAt){
  const t=Date.parse(updatedAt);
  if(!Number.isFinite(t))return null;
  const first=futuresKstDay(t-93*FUTURE_DAY_MS),last=futuresKstDay(t+31*FUTURE_DAY_MS), days={};
  for(const calendar of [previous,incoming]){
    const map=calendar?.days;
    if(!map||typeof map!=="object"||Array.isArray(map))continue;
    for(const [day,open] of Object.entries(map))
      if(typeof open==="boolean"&&/^\d{4}-\d\d-\d\d$/.test(day)&&day>=first&&day<=last&&
         Number.isFinite(Date.parse(day))&&futuresUtcDay(Date.parse(day))===day)days[day]=open;
  }
  return Object.keys(days).length?{days}:null;
}
// 매월 첫 월요일(휴장이면 다음 거래일) 시행, 산출 적용은 직전 정규장 종료 15:45 KST.
// 시세 파일에 없는 평일은 거래일로 가정한다. 달력을 쓰지 못할 때는 직전 금요일이다.
function futuresMarginWarning(record,calendar,now=Date.now()){
  if(!externalData.futureMarginRateValid(record)||!Number.isFinite(now))return "";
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
  return latest&&Date.parse(record[1])<latest.cutoff?`증거금률 확인 필요(${latest.month}월 정기조정)`:"";
}
