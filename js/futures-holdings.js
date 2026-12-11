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
// 확인 값 없는 첫 도입·옛 앱 편집 등은 이번 달만 닫는다. 다음 달까지 입력이 같으면
// 이번 확인 값이 그 다음 달의 출발점이 된다. 12월 시작점은 승인된 수동 이관만 인정한다.
function futuresPnlCapture(before,next,now=Date.now(),explicit=false){
  const prev=futuresPnlRaw(before),raw=futuresPnlRaw(next),month=futuresPnlMonthNow(now);
  if(!next||month<FUTURES_PNL_FIRST_MONTH||!raw||!explicit&&futuresPnlMatch(prev,raw))return next;
  const check=before?.monthPnlCheck;
  const trusted=futuresPnlMatch(check?.raw,prev)&&check.month<=month&&!(check.month===month&&check.blocked);
  const unchanged=futuresPnlMatch(prev,raw);
  if(unchanged&&trusted)return next;
  const result={...next,monthPnlCheck:{month,raw,...(!trusted?{blocked:true}:{})}};
  if(!unchanged&&trusted&&month>FUTURES_PNL_FIRST_MONTH&&!next.monthPnlStarts?.[month]){
    const starts={...next.monthPnlStarts,[month]:{at:new Date(now).toISOString(),raw:prev}};
    result.monthPnlStarts=Object.fromEntries(Object.entries(starts).sort(([a],[b])=>b.localeCompare(a)).slice(0,3));
  }
  return result;
}
// 복원은 월초 입력 원값의 사본을 되살리는 동작이다. 파일 자체는 현재 보유나
// 과거 평가를 확인한 증거가 아니다. 기존에 확정한 월별 시작점·수동값은 먼저 보존한다.
function futuresPnlRestore(before,restored,now=Date.now()){
  const result={...restored},month=futuresPnlMonthNow(now);
  const local=externalData.futuresPnlFieldsValid({monthPnlStarts:before?.monthPnlStarts})?before?.monthPnlStarts||{}:{};
  const starts={...local};
  for(const key of Object.keys(restored.monthPnlStarts||{}).sort().reverse()){
    if(Object.keys(starts).length>=3)break;
    if(key<=month&&!Object.hasOwn(starts,key))starts[key]=restored.monthPnlStarts[key];
  }
  delete result.monthPnlStarts;delete result.monthPnlCheck;
  if(Object.keys(starts).length)result.monthPnlStarts=starts;
  const raw=futuresPnlRaw(before),check=before?.monthPnlCheck,added=!local[month]&&starts[month];
  // 같은 현재 보유만으로 다른 월초 원값이나 새로운 수동 정산가까지 승인하지 않는다.
  const known=!added||futuresPnlMatch(futuresPnlBasis(before,month)?.basis,added.raw)&&!added.settlements;
  if(check&&known&&externalData.futuresPnlFieldsValid(before)&&futuresPnlMatch(check.raw,raw)&&
     futuresPnlMatch(raw,futuresPnlRaw(restored)))result.monthPnlCheck=check;
  return result;
}
// 병합에서 먼저 캡처한 월초 원값을 하나로 유지한다. 명시적인 예비 입력 수정/삭제는
// 같은 달·원값의 시작점이면 만든 시각이 달라도 3-way로 합친다. 시작점을 아예
// 받지 못한 기기는 수정·삭제 의사를 표시하지 않은 것으로 본다.
function futuresPnlMerge(next,local,remote,base,preferLocal){
  if(!next)return next;
  const startsOf=f=>f&&externalData.futuresPnlFieldsValid(f)?f.monthPnlStarts||{}:{};
  const l=startsOf(local),r=startsOf(remote),b=startsOf(base);
  const months=[...new Set([...Object.keys(l),...Object.keys(r),...Object.keys(b)])].sort().reverse();
  const nowMonth=futuresPnlMonthNow(Date.now());
  const observed=f=>f?.monthPnlCheck&&externalData.futuresPnlFieldsValid(f)&&
    futuresPnlMatch(f.monthPnlCheck.raw,futuresPnlRaw(f));
  const localBasis=futuresPnlBasis(local,nowMonth),remoteBasis=futuresPnlBasis(remote,nowMonth);
  const commonBasis=futuresPnlBasis(base,nowMonth),raw=futuresPnlRaw(next);
  const starts={};
  for(const month of months){
    if(Object.keys(starts).length>=3)break;
    const candidates=[b[month],r[month],l[month]].filter(Boolean);
    const active=month===nowMonth;
    // 공통 기록은 수정·삭제를 비교하는 출발점일 뿐 곧 월초의 증거는 아니다.
    // 복원만 한 값이 먼저 게시돼도, 확인된 당월 원값(또는 미편집 상태)을 우선한다.
    const common=active?commonBasis?.start:b[month];
    const confirmed=active?[remoteBasis?.start,localBasis?.start].filter(Boolean):[];
    const implicit=active&&!common&&!confirmed.length&&[remoteBasis,localBasis]
      .find(view=>view&&!view.start&&futuresPnlMatch(raw,view.basis));
    // 확인된 미편집 보유에는 시작점이 필요 없다. 미확인 후보 중 이른 값에
    // 예비값이 없어도 다른 후보의 예비값이 이 뒤에 합쳐질 수 있으므로 건너뛴다.
    if(implicit)continue;
    const pool=confirmed.length?confirmed:candidates;
    const first=common??pool.reduce((a,x)=>x.at<a.at?x:a);
    const same=x=>futuresPnlMatch(x?.raw,first.raw);
    const baseValues=same(b[month])?b[month].settlements||{}:{};
    // 확인된 공통 시작점이 없으면, 다른 쪽의 미확인 입력은 새 변경으로 보지 않는다.
    // 공통 기록 자체는 예비값의 실제 수정·삭제를 비교하는 데 계속 쓴다.
    const compared=!common&&confirmed.length>0;
    const valuesL=same(l[month])&&(!compared||localBasis?.start)?l[month].settlements||{}:baseValues;
    const valuesR=same(r[month])&&(!compared||remoteBasis?.start)?r[month].settlements||{}:baseValues;
    const settlements={};
    for(const key of new Set([...Object.keys(baseValues),...Object.keys(valuesL),...Object.keys(valuesR)])){
      const a=valuesL[key],d=valuesR[key],prior=baseValues[key],value=a===prior?d:d===prior||preferLocal?a:d;
      if(value!==undefined)settlements[key]=value;
    }
    starts[month]={at:first.at,raw:first.raw,...(Object.keys(settlements).length?{settlements}:{})};
  }
  const result={...next};
  delete result.monthPnlStarts;delete result.monthPnlCheck;
  if(Object.keys(starts).length)result.monthPnlStarts=starts;
  const checks=[remote,local].flatMap(f=>{
    const c=f?.monthPnlCheck;
    if(!observed(f)||!futuresPnlMatch(c.raw,raw))return [];
    const merged=starts[nowMonth],own=f.monthPnlStarts?.[nowMonth];
    // 다른 쪽 확인 값이 복원한 새 기준을 저절로 승인하지 않도록 한다.
    if(merged&&!futuresPnlMatch(own?.raw,merged.raw)&&
       (own||merged.settlements||!futuresPnlMatch(futuresPnlBasis(f,nowMonth)?.basis,merged.raw)))return [];
    return [c];
  });
  const check=checks.sort((a,b)=>b.month.localeCompare(a.month)||Number(!!b.blocked)-Number(!!a.blocked))[0];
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
  if(!f?.monthPnlCheck||!externalData.futuresPnlFieldsValid(f))return null;
  const raw=futuresPnlRaw(f),check=f.monthPnlCheck,start=f.monthPnlStarts?.[month];
  if(month<FUTURES_PNL_FIRST_MONTH||!futuresPnlMatch(raw,check?.raw)||check.month>month||
      check.month===month&&check.blocked||!start&&(month===FUTURES_PNL_FIRST_MONTH||check.month===month))return null;
  const basis=start?.raw||raw;
  return externalData.futuresPnlRawValid(basis)&&basis.lots.every(l=>l.month)?{basis,start}:null;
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
  const start={at:view.start?.at??new Date(now).toISOString(),raw:view.basis};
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
