// 시세 자동 채우기·캐시 형식·기준일 표시. 파일 읽기와 priceData는 sync.js.
// 대상/기준선 변경은 데이터 저장소 scripts/kis_prices.py도 수정(plans[].ticker·rebuy.items[].ticker/옛 rebuy.ticker·보유 월물 수집).
// 화면 없는 계산/테스트에서도 읽으므로 함수 밖에서 DOM을 건드리지 않는다.
const PRICE_STALE_DAYS = 3; // 시세 기준일이 이보다 오래되면 경고
const PRICE_FORMAT = 7; // slimPrices 형식을 바꾸면 증가; 옛 캐시는 ETag 없이 다시 받는다(sync.js readPrices). 7: 현물 D·W·M 및 시간축별 시세 상태
// 기준선 이름 → 시세 파일 ma 이름. 데이터 저장소 scripts/kis_prices.py의 LABEL_RE·ma_name과 같게("60 일선"→"60일선", "12달선"→"12개월선")
function maKey(label){ const m=/(\d{1,3})\s*(일|주|개월|월|달)\s*선/.exec(String(label||"")); return m&&Number(m[1])>=1?`${Number(m[1])}${{일:"일선",주:"주선",개월:"개월선",월:"개월선",달:"개월선"}[m[2]]}`:""; }
// 60분봉 종가 N개 평균('N선', 옛 'N분봉') → ma['N선']; scripts/kis_prices.py HOUR_RE와 같은 이름.
// KIS 분봉을 여러 수집에 나눠 받으므로 짧은 N선부터 채워질 수 있다.
function hourKey(label){ const m=/^\s*([1-9]\d{0,2})\s*(?:선|시선|분봉)\s*$/.exec(String(label||"")); return m?`${Number(m[1])}선`:""; }
const autoKey = label => maKey(label)||hourKey(label); // 시세로 채우는 기준선(N일선·N주선·N개월선·N선)
const autoMark = name => autoKey(name)||String(name); // 시선·월선 별칭도 같은 자동 기준가 키를 사용한다.
const priceEntry = e => e&&typeof e==="object"&&/^\d{4}-\d{2}-\d{2}$/.test(e.asOf)&&e.ma&&typeof e.ma==="object" ? e : null;
const stockEntry = (prices, ticker) => priceEntry(prices?.stocks?.[String(ticker||"").trim().toUpperCase()]);
const fxEntry = prices => { const e=priceEntry(prices?.fx?.USDKRW); return e?.kind==="현물환율"&&Number.isFinite(Number(e.close))&&Number(e.close)>0?e:null; };
const BTC_KEY = "BTC-USD";
// 분할매도에서 '비트코인'도 받되 저장할 때는 수집 스크립트와 같은 BTC-USD로 둔다. BTC는 미국 ETF 심볼이므로 바꾸지 않는다.
const planTicker = ticker => { const t=String(ticker||"").trim().toUpperCase();return t==="비트코인"?BTC_KEY:t; };
// 미국 종목 코드(영문 심볼)인지: 재매수 통화(rebuy.js rebuyUsd)와 채울 시세 종류. 데이터 저장소 scripts/kis_prices.py classify와 같은 구분
//   (국내는 6자리·A/Q+6자리 코드와 코스피200 지수 KS200. BTC-USD도 영문이라 true지만 시세 종류가 '코인'이라 재매수에는 채우지 않음).
const isKospi200Ticker = ticker => String(ticker||"").trim().toUpperCase()==="KS200";
const usTicker = ticker => { const t=String(ticker||"").trim().toUpperCase(); return !isKospi200Ticker(t)&&/^[A-Z][A-Z0-9.\-/]{0,11}$/.test(t)&&!/^[AQ]\d{6}$/.test(t); };
// 국내 주식은 원 단위, 미국 종목·코스피200 지수는 소수 둘째 자리까지 채운다.
const quoteDigits = (ticker, currency) => currency==="USD"||isKospi200Ticker(ticker)?2:0;
const isBitcoinTicker = ticker => planTicker(ticker)===BTC_KEY;
const planQuoteKind = (ticker, currency) => currency==="KRW"?"국내":isBitcoinTicker(ticker)?"코인":"해외";
// BTC-USD: Coinbase 달러·UTC 일봉, 주말 포함 매 수집(kind '코인', kis_prices.py CRYPTO).
// 동기화 시세 줄·직접 추가 알림·달러 분할매도에 사용; ETF 재매수 자동 채우기는 제외.
const btcEntry = prices => { const e=stockEntry(prices,BTC_KEY); return e?.kind==="코인"&&Number(e.close)>0?e:null; };
// 시세 통화: 해외 종목·비트코인은 달러, 그 밖(국내)은 원화
const quoteCurrency = e => e?.kind==="해외"||e?.kind==="코인" ? "USD" : "KRW";
// 달러선물 시세·알림 월물: 보유 근월물(계약 수 > 0인 가장 가까운 월물, futures.js nearestMonth와 같음).
// 손절로 보유를 모두 팔았으면 마지막 손절 기록의 월물(futures.rebuy.cuts[].month)을 쓰고, 시세 파일 수집 시각(prices.updatedAt, KST 날짜)이
// 그 월물의 셋째 월요일(최종거래일) 당일부터는 다음 월물로 넘긴다(공휴일로 앞당겨진 최종거래일은 따지지 않음). prices가 없으면 넘기지 않는다.
// 비공개 수집기 kis_prices.py targets·rebuy_month가 같은 규칙으로 시세를 받는다(바꾸면 함께).
function priceMonth(f, prices=null){
  const ok=m=>typeof m==="string"&&/^\d{4}(0[1-9]|1[0-2])$/.test(m);
  const held=(Array.isArray(f?.positions)?f.positions:[]).filter(p=>Number(p.contracts)>0&&/^\d{4}(0[1-9]|1[0-2])$/.test(String(p.month))).map(p=>String(p.month)).sort()[0];
  if(held)return held;
  const cuts=f?.rebuy&&typeof f.rebuy==="object"&&Array.isArray(f.rebuy.cuts)?f.rebuy.cuts:[];
  let month=cuts.filter(c=>c&&typeof c==="object"&&ok(c.month)).at(-1)?.month||"";
  const at=Date.parse(prices?.updatedAt);if(!month||!Number.isFinite(at))return month;
  const today=new Date(at+9*36e5).toISOString().slice(0,10);
  for(let n=0;n<24;n++){
    const y=Number(month.slice(0,4)),m=Number(month.slice(4)),first=new Date(Date.UTC(y,m-1,1)).getUTCDay();
    if(today<`${month.slice(0,4)}-${month.slice(4)}-${String(1+(8-first)%7+14).padStart(2,"0")}`)break;
    month=m===12?`${y+1}01`:`${y}${String(m+1).padStart(2,"0")}`;
  }
  return month;
}
const futuresEntry = (prices, f) => priceEntry(prices?.futures?.[priceMonth(f,prices)]);
// 봉 기록(daily·weekly·monthly)에서 종가만 오래된 것부터: {D 일봉, W 주봉, M 월봉}. 주봉이 없으면(N주선을 쓰는 계획이 아직 없으면)
// 일봉을 주(월~일)마다 묶어 그 주 마지막 종가로 만든다. cols는 시세 파일 columns(없으면 스크립트 기본 date·open·high·low·close·volume).
function barCloses(e, cols){
  const at=(name,i)=>Array.isArray(cols)&&cols.includes(name)?cols.indexOf(name):i, ci=at("close",4), di=at("date",0);
  const rows=key=>(Array.isArray(e[key])?e[key]:[]).filter(b=>Array.isArray(b)&&Number(b[ci])>0), out={};
  const daily=rows("daily"), weekly=rows("weekly"), monthly=rows("monthly");
  if(daily.length)out.D=daily.map(b=>Number(b[ci]));
  if(weekly.length)out.W=weekly.map(b=>Number(b[ci]));
  else{const w=[];let last=null;for(const b of daily){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b[di]));if(!m)continue;const t=Date.UTC(m[1],m[2]-1,m[3]),k=t-(new Date(t).getUTCDay()+6)%7*864e5;
    if(k===last)w[w.length-1]=Number(b[ci]);else{w.push(Number(b[ci]));last=k;}} if(w.length)out.W=w;}
  if(monthly.length)out.M=monthly.map(b=>Number(b[ci]));
  return Object.keys(out).length?out:null;
}
// 현물 주·월선은 기준일을 포함하는 연속 봉 꼬리만 쓴다. 빈 주를 일봉으로 추정하지 않는다.
function fxCloses(e, cols){
  const at=(name,i)=>Array.isArray(cols)&&cols.includes(name)?cols.indexOf(name):i, ci=at("close",4), di=at("date",0);
  const period=(s,unit)=>{
    if(!rebuyStopDateValid(s))return NaN;
    const t=Date.parse(s);
    return unit==="M"?Number(s.slice(0,4))*12+Number(s.slice(5,7)):(t-(new Date(t).getUTCDay()+6)%7*864e5)/6048e5;
  };
  const out={};
  for(const [unit,key] of [["D","daily"],["W","weekly"],["M","monthly"]]){
    const rows=Array.isArray(e[key])?e[key]:[], values=[];
    let want=period(e.asOf,unit),before=null;
    for(let i=rows.length-1;i>=0&&values.length<150;i--){
      const b=rows[i],v=Number(b?.[ci]);
      if(!Array.isArray(b)||!Number.isFinite(v)||!(v>0)||!rebuyStopDateValid(b[di])||
        (unit==="D"?before?b[di]>=before:b[di]!==e.asOf:period(b[di],unit)!==want))break;
      values.unshift(v);before=b[di];want--;
    }
    if(values.length&&Number(e.close)>0){values[values.length-1]=Number(e.close);out[unit]=values;}
  }
  return Object.keys(out).length?out:null;
}
const REBUY_STOP_LIMIT = 1024;
const rebuyStopEpochValid = v => typeof v==="string"&&/^[a-z0-9][a-z0-9-]{7,63}$/.test(v);
const rebuyStopKeyValid = key => key==="futures"||/^etf:(?=\S)[^\u0000-\u001f\u007f]{1,256}$/u.test(key);
const rebuyStopTickerValid = ticker => typeof ticker==="string"&&/^(?:[A-Z0-9][A-Z0-9./-]{0,11})?$/.test(ticker);
function rebuyStopDateValid(s){
  if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
  const stamp=Date.parse(s);
  return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===s;
}
// 분할 이력은 마지막 손절 슬롯의 단위를 대조할 때만 쓴다. 선물과 옛 표지에는 없다.
function cleanRebuyCutUnits(units){
  if(!Array.isArray(units)||units.length>200)return null;
  const ids=new Set(),out=[];
  for(const step of units){
    if(!Array.isArray(step)||step.length!==4)return null;
    const [id,from,to,uncertain]=step;
    if(typeof id!=="string"||!id.trim()||id.length>128||ids.has(id)||![from,to].every(n=>Number.isInteger(n)&&n>=1&&n<=1000)||from===to||typeof uncertain!=="boolean")return null;
    ids.add(id);out.push([id,from,to,uncertain]);
  }
  return out;
}
// 외부 시세의 중지 표지는 전부 검증하고 필요한 값만 복사한다. 형식 오류는 시세 자체를 버리지 않고 중지 기록만 무시한다.
function cleanRebuyStops(raw){
  const record=x=>x&&typeof x==="object"&&!Array.isArray(x);
  if(!record(raw))return null;
  const keys=Object.keys(raw),out=Object.create(null);
  if(keys.length>REBUY_STOP_LIMIT)return null;
  for(const key of keys){
    const entry=raw[key],mark=entry?.cutMark;
    if(!rebuyStopKeyValid(key)||!record(entry)||!rebuyStopDateValid(entry.since)||!record(mark)||
      Object.hasOwn(entry,"stopEpoch")&&!rebuyStopEpochValid(entry.stopEpoch)||
      !Number.isSafeInteger(mark.count)||!Number.isSafeInteger(mark.last)||!Number.isSafeInteger(mark.sold)||
      mark.count<1||mark.last<mark.count||mark.last>10000||mark.sold<mark.count||
      Object.hasOwn(mark,"lastQty")&&(!Number.isSafeInteger(mark.lastQty)||mark.lastQty<1||mark.lastQty>mark.sold)||
      (key==="futures"?Object.hasOwn(entry,"ticker"):!rebuyStopTickerValid(entry.ticker)))return null;
    const units=Object.hasOwn(entry,"cutUnits")?key==="futures"?null:cleanRebuyCutUnits(entry.cutUnits):undefined;
    const fractional=Object.hasOwn(entry,"cutShares");
    if(units===null||fractional&&(!units||!Number.isFinite(entry.cutShares)||entry.cutShares<=0||Math.max(1,Math.floor(entry.cutShares))!==mark.lastQty||entry.cutShares===mark.lastQty))return null;
    out[key]={...(units?{cutUnits:units}:{}),...(fractional?{cutShares:entry.cutShares}:{}),cutMark:{count:mark.count,last:mark.last,sold:mark.sold,...(Object.hasOwn(mark,"lastQty")?{lastQty:mark.lastQty}:{})},since:entry.since,...(entry.stopEpoch?{stopEpoch:entry.stopEpoch}:{}),...(key==="futures"?{}:{ticker:entry.ticker})};
  }
  return out;
}
// 채우기·표시 값만 남김(종목/선물 D·W·M 종가와 현물 환율 D·W·M 종가는 closes, 원본 봉은 버림). 형식이 다르면 오류.
function slimPrices(doc){
  if(!doc||typeof doc!=="object"||!doc.stocks||typeof doc.stocks!=="object")throw Error("시세 파일 형식을 확인할 수 없습니다.");
  const pick=(group,bars)=>Object.fromEntries(Object.entries(group&&typeof group==="object"?group:{}).filter(([,e])=>e&&typeof e==="object")
    .map(([k,e])=>{const closes=bars&&bars(e,doc.columns);return [k,{kind:e.kind,asOf:e.asOf,close:e.close,ma:e.ma,...(closes?{closes}:{}),...(e.stale?{stale:true}:{}),...(e.maAsOf?{maAsOf:e.maAsOf}:{}),...(e.maStale?{maStale:true}:{}),...Object.fromEntries(["weeklyStale","monthlyStale","hourlyStale"].filter(key=>e[key]===true).map(key=>[key,true]))}];}));
  const rebuyStops=cleanRebuyStops(doc.rebuyStops);
  return {format:PRICE_FORMAT,updatedAt:String(doc.updatedAt||""),stocks:pick(doc.stocks,barCloses),futures:pick(doc.futures,barCloses),fx:pick(doc.fx,fxCloses),...(rebuyStops?{rebuyStops}:{})};
}
// N일·N주·N개월선: ma 우선, 없으면 closes 단순평균(진행 중 주·월 봉 포함, 스크립트처럼 소수 넷째 자리). 봉 부족은 null.
// N선(60분봉)은 시세 파일 ma 값만(이 기기에는 60분봉을 두지 않음).
function maValue(e, label){
  const hour=hourKey(label);if(e&&hour)return Number(e.ma[hour])>0?Number(e.ma[hour]):null;
  const key=maKey(label);if(!e||!key)return null;
  if(Number(e.ma[key])>0)return Number(e.ma[key]);
  const n=parseInt(key),c=e.closes?.[{일선:"D",주선:"W",개월선:"M"}[key.slice(String(n).length)]];
  if(!Array.isArray(c)||c.length<n)return null;
  let sum=0;for(const v of c.slice(-n))sum+=Number(v);
  return sum>0?Math.round(sum/n*1e4)/1e4:null;
}
// 달러선물의 판단선은 현물 전용. 옛 125개월선은 같은 기준일에 계산된 값만 허용한다.
function futureSpotLine(e,line){
  if(!e||e.kind!=="현물환율"||e.stale)return null;
  const hour=hourKey(line),key=maKey(line);
  if(hour)return !e.hourlyStale?maValue(e,hour):null;
  if(!key)return null;
  if(key.endsWith("주선")&&e.weeklyStale||key.endsWith("개월선")&&e.monthlyStale)return null;
  const n=parseInt(key),unit=key.endsWith("개월선")?"M":key.endsWith("주선")?"W":"D",closes=e.closes?.[unit];
  if(Array.isArray(closes)&&closes.length>=n)return maValue({...e,ma:{}},key);
  return unit==="D"&&!closes||unit==="M"&&n===125&&e.maAsOf===e.asOf&&!e.maStale?maValue(e,key):null;
}
function futureDecisionEntry(prices){return fxEntry(prices);}
const futureSignalPrice = prices => {const e=fxEntry(prices);return e&&!e.stale?Number(e.close):null;};
// 현물의 해당 단위 봉 수가 부족하면 받은 범위만 알려 준다.
// 실제 받은 봉 개수만 안내한다. 수집기 제한이나 거래소 상장 기간을 추정하지 않는다.
function futureUnavailableLine(fe,line){
  const short=futureFloorShort(fe,line);return short?`계산 불가 · ${short.max}까지`:"현물 시세 없음";
}
function futureFloorShort(fe,line){
  if(!fe)return null;
  const unit=movingLineUnit(line),n=parseInt(line),c=fe.closes?.[{일선:"D",주선:"W",개월선:"M"}[unit]],hours=unit==="선"?Object.keys(fe.ma||{}).filter(k=>hourKey(k)&&Number(fe.ma[k])>0).map(k=>parseInt(k)):[];
  const have=unit==="선"?Math.max(0,...hours):c?.length||0;
  return have>0&&n>have?{have,max:movingLineText(`${have}${unit}`)}:null;
}
function futureEndLineValue(prices, entry, line){
  const value=futureSpotLine(fxEntry(prices),line);
  return value>0?{value,spot:true}:null;
}
// 수동 값은 자동 표식과 다른 양수다. 옛 자동 값은 같은 시각에도 현물로 다시 계산하며
// 봉이 없으면 그 회차를 판단에 쓰지 않도록 지운다(기존 필드·완료 체결은 유지).
const futureAutoValue=(owner,key,current,v)=>Number(current)>0&&Number(owner.auto?.[key])!==Number(current)?null:(v??(Number(current)>0?0:null));
// 이전 앱은 이름 있는 선에 자동값·직접값을 모두 표식 없이 저장했다.
const futureUnmarkedLine=(owner,key,value)=>Number(value)>0&&!Object.hasOwn(owner?.auto||{},key);
// 직접 다시 확인한 값은 기존 자동 표식과 다르게 유지한다. 새 필드나 값의 변환은 없다.
function markFutureManualLine(owner,key,value){
  if(key&&value>0)(owner.auto||={})[key]=0;
}
// 옛 값은 편집·백업·동기화에 그대로 남겨 둔다. 판단할 때만 현물로 읽고 없으면 비운다.
// 표식이 없다는 이유로 자동 모드 밖의 명시적인 가격이나 완료 체결을 수정하지 않는다.
const futureHasUnmarkedLevel=f=>(Array.isArray(f?.levels)?f.levels:[]).some(l=>futureLineName(l)&&futureUnmarkedLine(f,futureLineName(l),l.price));
function futureHasUnmarkedPlan(f){
  const start=movingLineName(f.buyPlan?.startLine),startUnit=movingLineUnit(start);
  if(!start)return false;
  return f.levels.some(l=>{
    const name=futureLineName(l),unit=movingLineUnit(name);
    return name&&futureUnmarkedLine(f,name,l.price)&&(name===start||unit&&Array.isArray(f.buyPlan.units)&&f.buyPlan.units.includes(unit)&&MA_UNITS.indexOf(unit)>=MA_UNITS.indexOf(startUnit));
  });
}

// 저장할 회차가는 자신의 선과 보간에 쓰는 다음 선 모두 확인될 때만 다시 계산한다.
function refreshFutureTrustedBuyPrices(f){
  if(!futureHasUnmarkedLevel(f))return refreshFutureBuyPrices(f);
  if(f.buyPlan?.endLine)return;
  for(const [i,l] of f.levels.entries()){
    const name=futureLineName(l),next=nextFutureLine(f.levels,i);
    const uncertain=name&&(futureUnmarkedLine(f,name,l.price)||next&&futureUnmarkedLine(f,next.name,next.level.price));
    for(const [j,t] of (l.tranches||[]).entries()){
      if(!Number.isInteger(t.slot)||t.slot<0||t.slot>2)t.slot=futureTrancheSlot(l,t,j);
      if(!t.completed&&(!uncertain||Number(t.priceOverride)>0))t.price=futureTranchePrice(f.levels,i,t,j);
    }
  }
}
function futureSignalView(f,prices,parts="both"){
  if(!f)return f;
  const marked=(part)=>parts==="both"||parts===part;
  const spot=futureDecisionEntry(prices),quote=n=>priceRound(futureSpotLine(spot,n),2)||0,end=f.buyPlan?.endLine;
  // 게시용으로 남긴 자동 근거는 오래된 문서가 시세 채우기를 건너뛰어도 부족한 봉을 대신하지 않는다.
  const older=!!end&&!!prices&&Date.parse(f.auto?.at)>Date.parse(prices.updatedAt);
  const needsQuote=(l,n)=>n&&(futureUnmarkedLine(f,n,l.price)||older&&l.price>0&&Number(f.auto?.[n])===Number(l.price)&&!quote(n));
  const levels=marked("levels")&&(older&&!quote(end)||(Array.isArray(f.levels)?f.levels:[]).some(l=>needsQuote(l,futureLineName(l))));
  const stages=marked("stages")&&(Array.isArray(f.rebuy?.stages)?f.rebuy.stages:[]).some(x=>x&&autoKey(x.name)&&futureUnmarkedLine(f.rebuy,autoMark(x.name),x.price));
  if(!levels&&!stages)return f;
  const out=JSON.parse(JSON.stringify(f));
  if(levels){
    for(const l of out.levels||[]){const n=futureLineName(l);if(needsQuote(l,n)){l.price=quote(n);(out.auto||={})[n]=l.price;}}
    if(end){if(!older||!quote(end))out.buyPlan.endPrice=quote(end);applyFutureAutoBuyPlan(out);}
    else refreshFutureBuyPrices(out);
  }
  if(stages)for(const x of out.rebuy.stages)if(x&&autoKey(x.name)&&futureUnmarkedLine(f.rebuy,autoMark(x.name),x.price)){x.price=quote(x.name);(out.rebuy.auto||={})[autoMark(x.name)]=x.price;}
  return out;
}
// 저장된 회차와 다르면 미리보기만 보여 준다. 알림과 체크에 새 회차 번호를 먼저 배정하지 않는다.
function futureDecisionPlanPending(source,view){
  if(view===source||!source.buyPlan)return false;
  const plan=futureAutoBuyPlan(view);
  if(plan.error||plan.waiting)return true;
  if(!source.buyPlan.endLine)return false;
  const identity=f=>f.levels.map(l=>[futureLineName(l),!!l.planEnd,(l.tranches||[]).map((t,i)=>[futureTrancheSlot(l,t,i),!!t.completed,t.priceOverride??null])]);
  return JSON.stringify(identity(source))!==JSON.stringify(identity(view));
}
// 시세 파일의 게시 시각이 더 늦어도 현물 자체의 기준일은 되돌리지 않는다.
function keepNewerFx(prices,previous){
  const next=fxEntry(prices),old=fxEntry(previous)??previous?.fxRemembered;
  if(!old)return prices;
  // 시세 파일에 현물이 없는 동안에는 수동 환율 편집이 가능해야 한다. 기준일 보호용으로만 기억한다.
  if(!next)return {...prices,fxRemembered:old};
  return next.asOf<old.asOf?{...prices,fx:{...prices.fx,USDKRW:{...old,stale:true}}}:prices;
}
const priceRound = (v, digits) => Number(v)>0 ? Math.round(Number(v)*10**digits)/10**digits : null;
// rows = [auto 키, 값, 넣기]. null·지난 자동값과 같은 시세는 건너뛰고 새 시세만 직접 입력값을 덮어쓴다.
// auto.at보다 오래된 시세는 거부. 같은 기록 + 같은 시세는 기기와 무관하게 같은 결과(syncNow 충돌 비교의 전제).
function fillMarked(obj, at, rows){
  const prev=obj.auto&&typeof obj.auto==="object"?obj.auto:null;
  if(prev&&(Date.parse(prev.at)||0)>(Date.parse(at)||0))return false;
  const mark={at,...prev};let hit=false;
  for(const [key,value,put,force] of rows){ if(value==null||mark[key]===value&&!force)continue; mark[key]=value; put(value); hit=true; }
  if(hit)obj.auto={...mark,at};
  return hit;
}
// 시세 회차 갱신과 저장 시세 표식 재생은 같은 변환을 적용한다.
function fillFutureSignals(f,at,line,close,clearMissing=true){
  const missing=clearMissing?0:null,round=value=>value===0?0:priceRound(value,2);let changed=false;
  if(f&&Array.isArray(f.levels)){
    const rows=f.levels.flatMap(l=>{
      const name=futureLineName(l);if(!name||!clearMissing&&line(name)==null)return [];
      return [[name,futureAutoValue(f,name,l.price,round(line(name))),v=>l.price=v,!(Number(l.price)>0)&&line(name)>0]];
    });
    if(f.buyPlan?.endLine)rows.push([`buyPlanEnd:${f.buyPlan.endLine}`,round(line(f.buyPlan.endLine,true))??(Number(f.buyPlan.endPrice)>0?missing:null),v=>f.buyPlan.endPrice=v]);
    const filled=fillMarked(f,at,rows);
    if(filled){refreshFutureTrustedBuyPrices(f);if(f.buyPlan&&!futureHasUnmarkedPlan(f))applyFutureAutoBuyPlan(f);}
    changed=filled||changed;
  }
  if(f?.rebuy&&typeof f.rebuy==="object"&&!Array.isArray(f.rebuy)){
    const r=f.rebuy,stages=Array.isArray(r.stages)?r.stages:[],floor=autoKey(r.floorLine);
    changed=fillMarked(r,at,[["currentPrice",round(close)??(Number(r.auto?.currentPrice)>0?missing:null),v=>r.currentPrice=v],...(floor?[["floorPrice",round(line(floor,false,true))??(Number(r.floorPrice)>0?missing:null),v=>r.floorPrice=v]]:[]),
      ...stages.filter(x=>x&&autoKey(x.name)&&(clearMissing||line(x.name)!=null)).map(x=>[autoMark(x.name),futureAutoValue(r,autoMark(x.name),x.price,round(line(x.name))),v=>x.price=v])])||changed;
  }
  return changed;
}
// data = {plans,futures,rebuy}(state/원격 기록); 바꾼 칸이 있으면 true. 채우기 대상:
// plans: 통화에 맞는 stocks 종료 MA; 시작 MA는 startAuto=true만('직접'/옛 auto.startPrice는 안 씀).
// 달러 계획 환율은 보유 선물과 무관한 fx.USDKRW 현물; 없으면 기존 값 유지.
// futures: 현물 환율 시세와 MA 구간으로 판단선을 채운다. 보유·체결 월물의 선물 시세는 futuresEntry에서 따로 읽는다.
// 이동평균 종료가가 잘못되면 이전 회차·직접 수정값은 유지하며 화면·알림에서 추가 매수를 막는다.
// futures.rebuy가 있을 때만 현재가·자동 단계도 현물로 채움. 손절 하단선(floorLine: 시·일·주·월)을 고른 기록만 floorPrice도 채운다.
// 선물 재매수 신저점·이탈 전 계약 수와 하단선이 없는 하단은 직접 입력. ETF rebuy.items(옛 단일 종목도)은 국내 원/해외 달러만.
// 분할매도·선물 현재가와 분할매도 평가액(planWorth)은 화면 전용. 단계 MA가 null이면 직접 입력값 유지.
function fillPrices(data, prices){
  if(!prices||!data)return false;
  const at=String(prices.updatedAt||"");let changed=false;
  const f=data.futures, spot=fxEntry(prices),fx=spot&&!spot.stale?priceRound(spot.close,2):null;
  for(const p of Array.isArray(data.plans)?data.plans:[]){
    if(!p||typeof p!=="object")continue;
    const usd=p.currency!=="KRW", e=stockEntry(prices,planTicker(p.ticker)), ok=e?.kind===planQuoteKind(p.ticker,p.currency), ma=label=>ok?priceRound(maValue(e,label),quoteDigits(p.ticker,usd?"USD":"KRW")):null;
    changed=fillMarked(p,at,[...(p.startAuto===true?[["startPrice",ma(p.startLabel),v=>p.startPrice=v]]:[]),["endPrice",ma(p.endLabel),v=>p.endPrice=v],...(usd?[["fx",fx,v=>p.fx=v]]:[])])||changed;
  }
  changed=fillFutureSignals(f,at,name=>futureSpotLine(spot,name),futureSignalPrice(prices))||changed;
  const rb=data.rebuy, items=rb&&typeof rb==="object"?(Array.isArray(rb.items)?rb.items:[rb]):[];
  for(const r of items){
    const re=r&&typeof r==="object"?stockEntry(prices,r.ticker):null;
    if(!re||re.kind!==(usTicker(r.ticker)?"해외":"국내"))continue; // 국내 종목은 원, 미국 종목은 달러(센트까지)
    const stages=Array.isArray(r.stages)?r.stages:[], digits=quoteDigits(r.ticker,quoteCurrency(re));
    changed=fillMarked(r,at,[["currentPrice",priceRound(re.close,digits),v=>r.currentPrice=v],
      ...stages.filter(x=>x&&autoKey(x.name)).map(x=>[autoMark(x.name),priceRound(maValue(re,x.name),digits),v=>x.price=v])])||changed;
  }
  return changed;
}
// 동기화 기록(JSON 문자열)에 시세를 채운 결과. 바꿀 칸이 없으면 받은 문자열 그대로.
function pricedSnapshot(json, prices){ if(!json||!prices)return json; const d=JSON.parse(json); return fillPrices(d,prices)?JSON.stringify(d):json; }
// 시세 기준일이 오늘(이 기기 날짜)보다 며칠 전인지
function priceAge(asOf, now=new Date()){ const [y,m,d]=String(asOf).split("-").map(Number); return Math.round((Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())-Date.UTC(y,m-1,d))/864e5); }
const priceOld = (e, now) => priceAge(e.asOf,now)>PRICE_STALE_DAYS;
// 작게 표시하는 시세 기준일. 오래됐거나 마지막 조회에 실패(stale)했으면 경고색
function priceStamp(e, now=new Date()){
  if(!priceEntry(e))return "";
  const days=priceAge(e.asOf,now), old=days>PRICE_STALE_DAYS;
  return `<small class="price-date${old||e.stale?" old":""}" title="시세 기준일 ${e.asOf}${e.stale?" · 마지막 조회 실패, 지난 값":""}">시세 ${Number(e.asOf.slice(5,7))}/${Number(e.asOf.slice(8))} 기준${old?` · ${days}일 전`:""}${e.stale?" · 조회 실패":""}</small>`;
}
// 기준일이 PRICE_STALE_DAYS일 넘게 지났으면 경고(what은 화면에 넣을 수 있게 이스케이프한 이름)
function priceWarning(e, what, now=new Date()){
  if(!priceEntry(e)||!priceOld(e,now))return "";
  return `<div class="warning price-warn">${what} 시세 기준일이 ${e.asOf}로 ${priceAge(e.asOf,now)}일 지났습니다. 자동으로 채운 현재가·기준가가 옛 값일 수 있으니 데이터 저장소 Actions의 ‘KIS 시세 수집’ 실행 결과를 확인하세요.</div>`;
}
