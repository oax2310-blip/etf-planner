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
  const raw={baselinePnl:Number(f.baselinePnl)||0,lots};
  return externalData.futuresPnlRawValid(raw)?raw:null;
}
function futuresPnlKey(raw){
  if(!raw)return null;
  return JSON.stringify([raw.baselinePnl,raw.lots.map(l=>JSON.stringify([l.month,l.contracts,l.price])).sort()]);
}
const futuresPnlMatch=(left,right)=>!!left&&!!right&&futuresPnlKey(left)===futuresPnlKey(right);
const futuresPnlVerifiedStart=start=>start?.confirmed===true;
const futuresPnlStartsOf=f=>externalData.futuresPnlFieldsValid({monthPnlStarts:f?.monthPnlStarts})?f?.monthPnlStarts||{}:{};
function futuresPnlCurrentCheck(f,raw=futuresPnlRaw(f)){
  const check=f?.monthPnlCheck;
  return check&&externalData.futuresPnlFieldsValid({monthPnlCheck:check})&&futuresPnlMatch(check.raw,raw)?check:null;
}
// 전월의 확인 기록은 같은 원값이 유지되면 당월에도 유효하다. 당월 차단만 당월을 닫는다.
const futuresPnlCheckUsable=(check,month)=>!!check&&check.month<=month&&!(check.month===month&&check.blocked);
function futuresPnlBasisForCheck(raw,check,month,start){
  if(month<FUTURES_PNL_FIRST_MONTH||!futuresPnlCheckUsable(check,month)||
      (start?!futuresPnlVerifiedStart(start):month===FUTURES_PNL_FIRST_MONTH||check.month===month))return null;
  const basis=start?.raw||raw;
  return externalData.futuresPnlRawValid(basis)&&basis.lots.every(l=>l.month)?{basis,start}:null;
}
// 변경된 원값만 확인 이력을 기록한다. 12월 시작점은 승인된 수동 이관만 인정한다.
function futuresPnlCapture(before,next,now=Date.now()){
  const prev=futuresPnlRaw(before),raw=futuresPnlRaw(next),month=futuresPnlMonthNow(now);
  if(!next||month<FUTURES_PNL_FIRST_MONTH||!raw||futuresPnlMatch(prev,raw))return next;
  const check=futuresPnlCurrentCheck(before,prev);
  const trusted=futuresPnlCheckUsable(check,month);
  const result={...next,monthPnlCheck:{month,raw,...(!trusted?{blocked:true}:{})}};
  // 당월 확인값만으로는 예전의 미확인 월초를 확정할 수 없다.
  if(trusted&&check.month<month&&month>FUTURES_PNL_FIRST_MONTH&&!futuresPnlVerifiedStart(next.monthPnlStarts?.[month])){
    const starts={...next.monthPnlStarts,[month]:{at:new Date(now).toISOString(),raw:prev,confirmed:true}};
    result.monthPnlStarts=Object.fromEntries(Object.entries(starts).sort(([a],[b])=>b.localeCompare(a)).slice(0,3));
  }
  return result;
}
// 파일은 현재 보유나 과거 평가를 확인한 증거가 아니다. 이 기기의 시작점은
// 유지하고, 파일에서 가져온 원값·수동값에는 확정 표식을 붙이지 않는다.
function futuresPnlRestore(before,restored,now=Date.now()){
  const result={...restored},month=futuresPnlMonthNow(now);
  const local=futuresPnlStartsOf(before);
  const starts={...local};
  for(const key of Object.keys(restored.monthPnlStarts||{}).sort().reverse()){
    if(Object.keys(starts).length>=3)break;
    if(key<=month&&!Object.hasOwn(starts,key)){
      const start={...restored.monthPnlStarts[key]};
      delete start.confirmed;
      starts[key]=start;
    }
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
  const starts={};
  for(const month of months){
    if(Object.keys(starts).length>=3)break;
    const candidates=[b[month],r[month],l[month]].filter(Boolean);
    const confirmed=candidates.filter(futuresPnlVerifiedStart);
    // 신뢰된 미편집 보유의 암묵적 월초는 복원한 미확인 월초보다 우선한다.
    if(!confirmed.length&&month===nowMonth&&[local,remote].some(f=>{
      const view=futuresPnlBasis(f,month);
      return view&&!view.start&&futuresPnlMatch(raw,view.basis);
    }))continue;
    const pool=confirmed.length?confirmed:candidates;
    const first=futuresPnlVerifiedStart(b[month])?b[month]:pool.reduce((a,x)=>x.at<a.at?x:a);
    const same=x=>futuresPnlVerifiedStart(x)===futuresPnlVerifiedStart(first)&&futuresPnlMatch(x?.raw,first.raw);
    const baseValues=same(b[month])?b[month].settlements||{}:{};
    const valuesL=same(l[month])?l[month].settlements||{}:baseValues;
    const valuesR=same(r[month])?r[month].settlements||{}:baseValues;
    const settlements={};
    for(const key of new Set([...Object.keys(baseValues),...Object.keys(valuesL),...Object.keys(valuesR)])){
      const a=valuesL[key],d=valuesR[key],prior=baseValues[key],value=a===prior?d:d===prior||preferLocal?a:d;
      if(value!==undefined)settlements[key]=value;
    }
    const {settlements:unused,...point}=first;
    starts[month]={...point,...(Object.keys(settlements).length?{settlements}:{})};
  }
  const result={...next};
  delete result.monthPnlStarts;delete result.monthPnlCheck;
  if(Object.keys(starts).length)result.monthPnlStarts=starts;
  const checks=[remote,local].map(f=>futuresPnlCurrentCheck(f)).filter(c=>c&&futuresPnlMatch(c.raw,raw));
  // 선택된 보유·시작점으로 당월 계산에 쓰이는 확인을 먼저 고른다. 같은 순위끼리만 최근 월을 우선한다.
  const usable=c=>!!futuresPnlBasisForCheck(raw,c,nowMonth,starts[nowMonth]);
  const check=checks.sort((a,b)=>Number(usable(b))-Number(usable(a))||
    b.month.localeCompare(a.month)||Number(!!a.blocked)-Number(!!b.blocked))[0];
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
  if(!f?.monthPnlCheck||!externalData.futuresPnlFieldsValid({monthPnlStarts:f.monthPnlStarts}))return null;
  const raw=futuresPnlRaw(f);
  return futuresPnlBasisForCheck(raw,futuresPnlCurrentCheck(f,raw),month,f.monthPnlStarts?.[month]);
}
// 예비 입력은 달력으로 첫 정규장(유일한 자동 수집 기회)이 끝났음을
// 증명할 때만 보인다. 늦게 도착한 공식 값은 입력값보다 항상 우선한다.
function futuresPnlManualMonths(f,prices,now=Date.now()){
  const month=futuresPnlMonthNow(now),view=futuresPnlBasis(f,month);
  const first=futuresPnlMonthSession(month,prices?.usdFuturesCalendar,1);
  const prior=futuresPnlMonthSession(month,prices?.usdFuturesCalendar,-1);
  if(!view||month<=FUTURES_PNL_FIRST_MONTH||!first||!prior||now<Date.parse(first+"T16:30:00+09:00"))return [];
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
  if(!view)return {reason:"이번 달 기준 없음"};
  const {basis,start}=view,day=futuresPnlMonthSession(month,prices?.usdFuturesCalendar,-1);
  const official=day?futuresPnlSettlements(prices?.usdFuturesSettlements)[day]:null;
  let value=basis.baselinePnl;
  for(const lot of basis.lots){
    const price=official?.[lot.month]??start?.settlements?.[lot.month];
    if(!externalData.futuresPnlPrice(price))return {reason:"월초 정산가 대기"};
    value+=(price-lot.price)*lot.contracts*FUTURE_CONTRACT_SIZE;
  }
  return {value};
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
    const cost=s.invested*rate/100;
    if(!s.validHoldings||!(cost>0&&Number.isFinite(cost)))return {contracts,reason:"보유 단순평균가 확인 필요",check};
    const start=futuresPnlAtStart(view,prices,now);
    if(start.reason)return {contracts,reason:start.reason,check};
    const profit=s.current-start.value;
    if(!Number.isFinite(profit))return {contracts,reason:"보유 단순평균가 확인 필요",check};
    return {contracts,cost,profit,rate,day,check,quoteDay:quote.asOf,quoteStale:quote.stale===true||priceOld(quote,new Date(now))};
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
