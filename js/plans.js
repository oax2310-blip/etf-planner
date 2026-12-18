// 분할매도 계산·목록·수정 창. 시세는 prices.js, 체결→자산 배분은 alloc-link.js·assets-calc.js.
// 주식은 1주, 비트코인 새 매도는 0.0001 BTC 단위의 정수로 균등 배분한다. 나머지는 회차에 고르게 넣어 합계가 계획 수량과 같도록 한다.
const sharesAt = (shares, stage, stages, digits=0) => { const scale=10**digits, units=Math.round(Number(shares)*scale), base=Math.floor(units/stages), extra=units%stages;return (base+Math.ceil((stage+1)*extra/stages)-Math.ceil(stage*extra/stages))/scale; };
const btcSaleDigits = 4;
const planShareDigits = p => isBitcoinTicker(p.ticker)?btcSaleDigits:0;
const planHoldingDigits = p => isBitcoinTicker(p.ticker)?8:0;
// 0.0001을 step 속성에 그대로 내보내도록 정수 배율로 나눈다.
const btcSaleUnit = 1 / 10**btcSaleDigits;
const btcSatoshis = shares => Math.round(Number(shares)*1e8);
function btcSaleDecimal(n){
  const [m,e=0]=String(n).split("e");
  return [BigInt(m.replace(".","")),(m.split(".")[1]?.length||0)-Number(e)];
}
function btcDecimalRatio(value){
  const [n,places]=btcSaleDecimal(value);
  return places<0?[n*10n**BigInt(-places),1n]:[n,10n**BigInt(places)];
}
function btcSaleGcd(a,b){
  while(b)[a,b]=[b,a%b];
  return a;
}
function btcReservedSats(fractions){
  let n=0n,d=1n;
  for(const value of fractions){
    const [v,q]=Array.isArray(value)?value:btcDecimalRatio(value);
    const common=btcSaleGcd(d,q);
    n=n*(q/common)+v*(d/common);d=d/common*q;
    const factor=btcSaleGcd(n,d);
    n/=factor;d/=factor;
  }
  return Number((n*100000000n+d-1n)/d);
}
const btcSaleDisplay = shares => Math.floor(btcSatoshis(shares)/(1e8 / 10**btcSaleDigits))/10**btcSaleDigits;
const btcSaleFormat = new Intl.NumberFormat("ko-KR",{maximumFractionDigits:btcSaleDigits});
const btcSaleQuantity = shares => shares>0&&btcSaleDisplay(shares)===0?"0.0001 미만":btcSaleFormat.format(btcSaleDisplay(shares));
const fractionalQuantity = new Intl.NumberFormat("ko-KR",{maximumFractionDigits:8});
const planQuantity = (shares, p) => isBitcoinTicker(p.ticker)?`${btcSaleQuantity(shares)} BTC`:`${won.format(shares)}주`;
const planReferenceQuantity = (shares, p) => isBitcoinTicker(p.ticker)?planQuantity(shares,p):`${fractionalQuantity.format(shares)}주`;
// 비트코인 회차표(화면 전용): 좁은 매도·체결 두 칸을 한 칸으로 합쳐 매도 수량(BTC 소수 4자리, 단위는 표 머리)을 체결 칸 위에 쌓아 보인다.
// 부분 체결 회차는 그 자리에 남은 수량을 보인다. 기준가 칸과 이평선 줄의 달러 가격은 센트를 빼고 반올림($79,031.03 → $79,031). 원화 환산 줄·알림·기록은 원래 값 그대로.
const planRowPrice = (v, p) => isBitcoinTicker(p.ticker)&&p.currency==="USD"?`$${won.format(v)}`:priceText(v,p.currency);
const hasPlanShares = (ticker, shares) => shares>0&&(isBitcoinTicker(ticker)?Number.isFinite(shares)&&Number.isSafeInteger(Math.round(shares*1e8))&&Number(shares.toFixed(8))===shares:Number.isSafeInteger(shares));
// 매도 비중(plans[].salePct, 1~99 정수 %): 보유 수량(또는 평가액만 넣은 계획은 평가액)의 이 비중만 회차에 나눠 팔고 나머지는 남긴다.
// 없으면 100%(전량) — 100이면 저장하지 않고 delete. 매도 수량은 최소 단위(1주·0.0001 BTC)로 내림해 정한 비중보다 더 팔지 않는다.
const planSalePct = p => { const v=Number(p?.salePct); return Number.isInteger(v)&&v>=1&&v<100?v:100; };
// 종료 기준선 없는 전액매도(plans[].endPct, 0<값<100): 종료 기준가 = 시작 기준가 × (1 − endPct/100)이고 매도 비중은 100%(salePct 없음), 시작 기준가는 직접 입력.
// endLabel은 '시작가 −N%'로 두어 시세 채우기(fillPrices — 이동평균 이름이 아니면 건너뜀)가 종료 기준가를 덮어쓰지 않게 한다.
// 종료 기준가는 시작 기준가·하락률을 입력할 때만 다시 계산해 저장하고, 회차·알림은 기존처럼 저장된 startPrice·endPrice로 계산한다.
const planEndPct = p => { const v=Number(p?.endPct); return Number.isFinite(v)&&v>0&&v<100?v:null; };
const pctEndPrice = (start, pct, ticker, currency) => priceRound(Number(start)*(1-pct/100), quoteDigits(ticker,currency));
const pctEndLabel = pct => `시작가 −${Math.round(pct*100)/100}%`;
// 보유는 사토시로 읽고 비중을 적용한 뒤 마지막에만 배정 단위로 내린다.
function btcSaleUnits(sats,p,scale,reserved=0){
  if(!Number.isSafeInteger(sats)||sats<=0||!Number.isSafeInteger(reserved)||reserved<0)return 0;
  const left=BigInt(sats)*BigInt(planSalePct(p))-100n*BigInt(reserved);
  return left>0n?Number(left/BigInt(100*1e8/scale)):0;
}
const saleShares = (shares, p, digits=planShareDigits(p)) => isBitcoinTicker(p.ticker)
  ?btcSaleUnits(btcSatoshis(shares),p,10**digits)/10**digits
  :Math.floor(Math.round(Number(shares))*planSalePct(p)/100);
// 자동 기준가가 비어 있으면 보간하지 않는다. 두 기준가가 모두 준비된 뒤 회차 가격을 계산한다.
const stagePrice = (plan, stage) => plan.startPrice>0&&plan.endPrice>0?plan.startPrice - (plan.startPrice - plan.endPrice) * stage / Math.max(plan.stages - 1, 1):null;
const DEFAULT_PLAN_FX = 1354.91;
const defaultPlan = (ticker, title, opts) => ({id:id(), ticker, title, currency:"USD", holdings:[], startLabel:"60일선", endLabel:"25개월선", startPrice:100, endPrice:80, stages:30, checked:Array(30).fill(false), valueKrw:null, fx:DEFAULT_PLAN_FX, note:"", ...opts});
let planSelection=null; // 현재 페이지의 분할매도 카드와 방문 근거. 기록에는 기존 selectedPlan만 쓴다.
function planById(list,id){
  if(typeof id!=="string"||!id)return null;
  const matches=list.filter(x=>x.id===id);
  return matches.length===1?matches[0]:null;
}
function planCardTicker(record){
  return typeof planTicker==="function"?planTicker(record?.ticker):typeof linkTicker==="function"?linkTicker(record?.ticker):String(record?.ticker||"").trim().toUpperCase();
}
function planCardMatches(list,record){
  const ticker=planCardTicker(record);
  if(!record?.id&&!ticker)return [];
  return list.filter(x=>planCardTicker(x)===ticker&&(!record.id?!x.id:x.id===record.id));
}
function rememberPlanCard(list,record,confirmed){
  planSelection=record?{record,confirmed,savedId:state.selectedPlan,unique:planCardMatches(list,record).length===1}
    :state.selectedPlan?{record:null,confirmed:false,savedId:state.selectedPlan,unique:false}:null;
  return record;
}
function selectPlanCard(record,confirmed=true){
  const list=Array.isArray(state.plans)?state.plans:[];
  state.selectedPlan=record?.id&&planById(list,record.id)===record?record.id:null;
  rememberPlanCard(list,record,confirmed);
}
function selected(){
  const list=Array.isArray(state.plans)?state.plans:[];
  if(planSelection&&planSelection.savedId===state.selectedPlan){
    const {record,confirmed,unique}=planSelection;
    if(record){
      if(list.includes(record))return rememberPlanCard(list,record,confirmed);
      const matches=unique?planCardMatches(list,record):[];
      const replacement=matches.length===1?matches[0]:null;
      if(replacement&&(record.id||JSON.stringify(replacement)===JSON.stringify(record))){
        return rememberPlanCard(list,replacement,confirmed);
      }
      planSelection.unique=false;
    }
    return null;
  }
  const record=state.selectedPlan?planById(list,state.selectedPlan):list[0]||null;
  return rememberPlanCard(list,record,!!state.selectedPlan||list.length===1);
}
// 계획 종목 시세(prices.js): 통화가 맞을 때만(국내=원화 계획, 해외·비트코인=달러 계획)
const planQuote = (ticker, currency, prices=priceData) => { const e=stockEntry(prices,planTicker(ticker));return e&&e.kind===planQuoteKind(ticker,currency)?e:null; };
// 평가액(만원) = 수량 × 현재가(달러 계획은 × 환율) ÷ 1만. 시세가 없으면 null. 화면에만 쓰고 저장하지 않는다(현재가처럼).
// 보유 수량이 있는 계획은 이 값만 쓰고 valueKrw(직접 입력한 평가액)는 보유 수량 없이 평가액만 있는 계획에만 쓴다.
const planWorth = (shares, close, currency, fx) => { const rate=currency==="KRW"?1:Number(fx); return shares>0&&Number(close)>0&&rate>0?shares*Number(close)*rate/1e4:null; };
// 평가액만 넣은 계획(보유 수량 없이 valueKrw)의 회차 금액(만원): 주수 계획처럼 회차마다 같은 수량을 판다고 보고 회차 기준가에 비례해 나눈다(같은 금액씩 나누지 않음).
// 수량 = 평가액 ÷ valueBase(평가액 저장 때 종목 시세, 옛 basisPrice와 별개). 없으면 지금 첫 매도 기준가로 나눈다.
const valueBasis = p => Number(p.valueBase)>0?Number(p.valueBase):Number(p.startPrice);
const stageWorth = (p, price) => { const b=valueBasis(p); return price==null?null:p.valueKrw*planSalePct(p)/100/p.stages*(b>0?price/b:1); };
// 남은 보유 수량: 부분 체결을 포함한 실제 매도 수량만 최소 단위 정수로 빼며, 매도 비중으로 남기는 수량도 포함한다.
const sharesLeft = p => { const scale=10**planHoldingDigits(p), held=p.holdings.reduce((s,h)=>s+Math.round(Number(h.shares||0)*scale),0);
  if(Object.values(p.fills||{}).some(f=>f.execution))return Number(Math.max(0,held/scale-Array.from({length:p.stages},(_,i)=>planStageProgress(p,i).qty||0).reduce((s,n)=>s+n,0)).toFixed(8));
  return Math.max(0,held-Array.from({length:p.stages},(_,i)=>Math.round((planStageProgress(p,i).qty||0)*scale)).reduce((s,n)=>s+n,0))/scale; };
// alloc-link.js(없으면 체크만): 같은 종목 코드 계좌 보유량을 줄이고 풀면 되돌림. 취소에 쓰는 키 'sell:계획 id:회차' 형식 유지.
function planLink(fn, ...args){
  if(fn==="uncheck"||fn==="rescale"){
    if(typeof allocLink==="object"&&allocLink.prepareTrade)return allocLink[fn](...args);
    const [key,trade,source,commit]=args;
    if(commit&&!commit())return false;
    return typeof allocLink==="object"?allocLink[fn]?.(key,trade,source):true;
  }
  if(typeof allocLink==="object")return allocLink[fn](...args);
  if(fn==="check"){args[0].commit();args[0].redraw?.();}
  return fn==="line"?"":null;
}
// 회차 체결(자산 배분 연동 — assets-calc.js 체결): 보유 수량 계획은 회차 매도 수량 합 × 회차 기준가, 평가액만 넣은 계획은 회차 매도액(stageWorth)만.
// 옛 checked-only 행은 저장된 수량이 없으므로 읽을 때에만 그때의 8자리 배분을 재현한다.
const oldBtcSaleQty = (p,i) => Number(p.holdings.reduce((n,h)=>n+sharesAt(saleShares(h.shares,p,8),i,p.stages,8),0).toFixed(8));
function btcSaleStageQty(p,i){
  const storedQty=j=>planSaleFill(p,j)?.plannedQty??(p.checked?.[j]?oldBtcSaleQty(p,j):null);
  const saved=storedQty(i);if(saved!==null)return saved;
  const sats=p.holdings.reduce((n,h)=>n+btcSatoshis(h.shares||0),0);
  return btcDistributedStageQty(p,i,btcSaleUnits(sats,p,1e8),storedQty);
}
function btcDistributedStageQty(p,i,saleSats,storedQty){
  const digits=planShareDigits(p),scale=10**digits,satsPerUnit=1e8/scale;
  const open=[],fractions=[];let reserved=0;
  for(let j=0;j<p.stages;j++){
    const saved=storedQty(j);
    if(saved===null)open.push(j);
    else if(Array.isArray(saved))fractions.push(saved);
    else {
      const sats=btcSatoshis(saved);
      if(Number.isFinite(saved)&&saved>0&&sats/1e8!==saved)fractions.push(saved);
      else reserved+=sats;
    }
  }
  // 옛 예정량(부분 체결 잔량 포함)을 먼저 예약하고, 남은 총량을 최소 단위로 내린 뒤 미체결 행에만 배정한다.
  // 옛 환산 기준량에 사토시 미만이 있으면 합쳐서 한 번만 올려 초과 배정을 막는다.
  if(fractions.length)reserved+=btcReservedSats(fractions);
  if(!Number.isSafeInteger(reserved)||reserved<0)return 0;
  const units=Math.floor(Math.max(0,saleSats-reserved)/satsPerUnit);
  // 보전되는 경우에는 기존 분포를 유지해, 체크 순서만으로 다른 회차가 달라지지 않게 한다.
  const total=Math.floor(saleSats/satsPerUnit)/scale,defaultUnits=open.reduce((n,j)=>n+Math.round(sharesAt(total,j,p.stages,digits)*scale),0);
  return defaultUnits===units?sharesAt(total,i,p.stages,digits):sharesAt(units/scale,open.indexOf(i),open.length,digits);
}
const planTrade = (p, i) => { const price=stagePrice(p,i), btc=isBitcoinTicker(p.ticker),valueOnly=p.valueKrw!=null&&!p.holdings.length;
  const qty=valueOnly?null:btc?btcSaleStageQty(p,i):p.holdings.reduce((n,h)=>n+sharesAt(saleShares(h.shares,p),i,p.stages),0);
  return {sign:-1,qty:qty||null,price,currency:p.currency,value:valueOnly?stageWorth(p,price):null}; };
// fills[회차]={plannedQty,qty,price} 또는 {plannedValue,value,price}: 첫 체결 때 예정량·가격 고정, 누적량·잔량 유지.
// 체크 전에도 입력 가능; checked는 전량 완료만. 옛 checked=true는 기존 전량 체결로 읽고 입력 때 새 필드로 저장.
function planStageProgress(p,i){
  const planned=planTrade(p,i),fill=planSaleFill(p,i),byValue=p.valueKrw!=null&&!p.holdings.length, target=byValue?fill?.plannedValue??planned.value:fill?.plannedQty??planned.qty??(p.holdings.length?0:null);
  const amount=byValue?fill?.value??(p.checked?.[i]?target:0):fill?.qty??(p.checked?.[i]?target:0), remaining=Number(Math.max(0,(target||0)-(amount||0)).toFixed(8));
  return {target,amount:amount||0,remaining,recorded:!!fill||!!p.checked?.[i],done:!!p.checked?.[i],byValue,
    qty:byValue?null:amount||0,trade:{...planned,price:fill?.price??planned.price,qty:byValue?null:amount||0,value:byValue?amount||0:null}};
}
function planTradeKeySafe(p){
  return !!p&&state.plans.includes(p)&&typeof p.id==="string"&&p.id.trim()!==""&&planById(state.plans,p.id)===p;
}
function planTradeKeyReadable(p){
  if(!p||typeof p.id!=="string"||!p.id.trim())return false;
  const matches=state.plans.filter(x=>x.id===p.id);
  return matches.length===0||matches.length===1&&matches[0]===p;
}
function uniquePlanSaleItem(targetId){
  if(typeof targetId!=="string"||!targetId.trim())return null;
  const matches=planSaleItems().filter(x=>x.it.id===targetId);
  return matches.length===1?matches[0]:null;
}
function warnDuplicatePlanTrade(){
  if(typeof alert==="function")alert("같은 ID이거나 ID가 없는 분할매도 계획이 있어 체결을 기록할 수 없습니다.");
}
function preparePlanTrade(p,i){
  if(typeof absorbPlanner==="function")absorbPlanner();
  if(!planTradeKeySafe(p)){warnDuplicatePlanTrade();return false;}
  return typeof allocLink!=="object"||!allocLink.prepareTrade||allocLink.prepareTrade(`sell:${p.id}:${i}`);
}
function livePlanTrade(p,snapshot){
  if(typeof absorbPlanner==="function")absorbPlanner();
  if(planTradeKeySafe(p)&&JSON.stringify(p)===snapshot)return true;
  if(typeof alert==="function")alert("체결을 시작한 계획이 바뀌었습니다. 카드를 확인하고 다시 입력해 주세요.");
  return false;
}
function planFillNotice(message){
  if(typeof toast==="function")toast(message);
  else if(typeof allocLink==="object"&&typeof allocLink.notice==="function")allocLink.notice(message);
  else if(typeof alert==="function")alert(message);
}
function rejectPlanFill(redraw,message){planFillNotice(message);redraw();return false;}
const planAccountAbsent=(allocation,id)=>typeof id==="string"&&!!id.trim()&&
  !(allocation?.groups||[]).some(g=>(g.items||[]).some(it=>it.id===id));
function planDetachedFill(p,i,key){
  const allocation=planSaleAssets(),reflection=allocation?.trades?.[key],execution=p.fills?.[i]?.execution;
  const ids=[...(reflection?.items||[]).map(row=>row.id),...(execution?.group?execution.rows:[execution]).filter(row=>row&&row.qty!==0).map(row=>row.targetId)];
  return {ids:[...new Set(ids.filter(id=>planAccountAbsent(allocation,id)))].sort(),reflection};
}
// 전체 취소는 사용자가 확인한 경우에만 삭제된 계좌의 기록도 지운다. 살아 있는 계좌만 되돌리며 삭제된 항목은 다시 만들지 않는다.
function cancelPlanFill(p,i,key,redraw){
  const snapshot=JSON.stringify(p),detached=planDetachedFill(p,i,key),signature=JSON.stringify(detached);
  if(detached.ids.length&&!(typeof confirm==="function"&&confirm("삭제된 자산 항목의 체결 기록도 이 회차에서 취소할까요? 삭제된 항목은 복구하지 않고, 남아 있는 계좌의 반영만 되돌립니다.")))return redraw();
  const result=planLink("uncheck",key,undefined,false,()=>{
    if(!livePlanTrade(p,snapshot))return false;
    if(JSON.stringify(planDetachedFill(p,i,key))!==signature)
      return rejectPlanFill(()=>{},"체결에 연결된 계좌나 반영 기록이 바뀌었습니다. 다시 확인해 주세요.");
    p.checked[i]=false;
    if(p.fills){delete p.fills[i];if(!Object.keys(p.fills).length)delete p.fills;}
    save();return key;
  });
  if(result?.then)return result.then(ok=>{redraw();return ok;});
  redraw();return result;
}
// 새 체결 입력은 네 자리. 옛 체결을 다시 저장하거나 체크로 잔량까지 끝낼 때만 저장된 8자리 값을 허용한다.
function validPlanFillShares(p,r,n){
  return hasPlanShares(p.ticker,n)&&(!isBitcoinTicker(p.ticker)||Number(n.toFixed(planShareDigits(p)))===n||r.recorded&&(n===r.amount||n===r.target));
}
// 누적 체결 입력·전량 체크 공통. 추가 체결은 기존 반영 키를 rescale해 차이만 반영하고, 0이면 기존 자산 반영을 되돌린다.
function recordPlanFill(p,i,n,redraw=renderPlans,quantity=null){
  if(!preparePlanTrade(p,i))return redraw();
  const r=planStageProgress(p,i),key=`sell:${p.id}:${i}`;
  if(!Number.isFinite(n)||n<0||n>0&&!(r.trade.price>0)||!quantity&&n>(r.target||0)||!r.byValue&&n>0&&!validPlanFillShares(p,r,n))return redraw();
  if(n===0&&!quantity?.qty)return cancelPlanFill(p,i,key,redraw);
  const fill={price:r.trade.price,...(r.byValue?{plannedValue:quantity?.plannedValue??r.target,value:n,...(quantity?{plannedQty:quantity.target,qty:quantity.qty}:{})}:{plannedQty:r.target,qty:n})},trade={...r.trade,...(r.byValue?{value:n,...(quantity?{qty:quantity.qty}:{})}:{qty:n})};
  const snapshot=JSON.stringify(p);
  const commit=()=>{if(!livePlanTrade(p,snapshot)||i>=p.stages)return false;p.fills={...(p.fills||{}),[i]:fill};p.checked[i]=quantity?quantity.qty>=quantity.target:n>=r.target;save();return key;};
  if(r.recorded){
    planLink("rescale",key,trade,false,commit,quantity?.previousQty);
    redraw();
  }
  else planLink("check",{key,ticker:planTicker(p.ticker),trade,label:`${p.title} ${i+1}회 매도`,prefer:[`sell:${p.id}:`],redraw,commit});
}
// 체결 입력은 수량만. 평가액만 있는 옛 계획도 회차 가격·환율로 계획 주수를 내림해 표시하고, 금액은 수량에서 자동 계산한다.
// 추종 ETF 환산(referenceOnly)은 기준 ETF 수량의 소수부를 유지하고, 실제 ETF 주수를 계산할 때만 내림한다.
// 평가액 전체를 기준가와 환율로 환산한다. 10진수 비율로 계산해 정확한 배정 단위 경계를 잃지 않는다.
// 전체 잔량 표시에서만 올림해 1 사토시 미만의 양수도 0과 구분한다(매도 배정에는 쓰지 않는다).
function btcValueSaleSats(p,rate,pct=planSalePct(p),roundUp=false){
  const factors=[p.valueKrw,pct,100,1e8,valueBasis(p),rate].map(Number);
  if(!factors.every(n=>Number.isFinite(n)&&n>0))return null;
  let top=1n,bottom=1n,places=0;
  factors.forEach((n,i)=>{
    const [digits,decimals]=btcSaleDecimal(n);
    if(i<4){top*=digits;places-=decimals;}else{bottom*=digits;places+=decimals;}
  });
  if(places>0)top*=10n**BigInt(places);
  if(places<0)bottom*=10n**BigInt(-places);
  const sats=Number(roundUp?(top+bottom-1n)/bottom:top/bottom);
  return Number.isSafeInteger(sats)?sats:null;
}
const planSaleRate = p => p.currency==="USD"?Number(p.fx):1;
function btcValueStageQty(p,i,rate){
  const sats=btcValueSaleSats(p,rate);
  if(sats===null)return null;
  const storedQty=j=>{
    if(!p.fills?.[j]&&!p.checked?.[j])return null;
    const fill=planSaleFill(p,j);
    // 옛 실행은 표시용 Number를 거치지 않고 정확한 기준 비율로 예약한다.
    if(fill?.execution)return btcExecutionSourceProgress(p,planStageProgress(p,j),fill,rate,true);
    const row=planSourceQuantityProgress(p,j);
    return Math.max(row.target??0,row.amount??0);
  };
  return btcDistributedStageQty(p,i,sats,storedQty);
}
// 백업 검증이 허용한 숫자 문자열은 읽을 때만 해석하고 원본 기록은 바꾸지 않는다.
function planStoredNumber(value){
  if(typeof value!=="number"&&(typeof value!=="string"||!value.trim()))return null;
  const n=Number(value);
  return Number.isFinite(n)&&n>=0?n:null;
}
// 기준 주수는 진행·잔여량·정정 검증에서 같은 읽기 전용 숫자 사본을 쓴다.
// BTC의 예약용 금액도 여기서 해석하며, 원본과 실제 ETF 실행은 그대로 둔다.
function planSaleFill(p,i){
  const fill=p.fills?.[i];if(!fill)return fill;
  return {...fill,plannedQty:planStoredNumber(fill.plannedQty),qty:planStoredNumber(fill.qty),
    ...(isBitcoinTicker(p.ticker)?{plannedValue:planStoredNumber(fill.plannedValue),value:planStoredNumber(fill.value)}:{})};
}
function btcHistoricalRatio(value,price,rate){
  value=planStoredNumber(value);price=planStoredNumber(price);rate=planStoredNumber(rate);
  if(value===null||!(price>0)||!(rate>0))return null;
  const [amount,a]=btcSaleDecimal(value),[basis,b]=btcSaleDecimal(price),[fx,c]=btcSaleDecimal(rate),shift=4+b+c-a;
  return shift>=0?[amount*10n**BigInt(shift),basis*fx]:[amount,basis*fx*10n**BigInt(-shift)];
}
function btcDisplayRatio(ratio){
  if(!ratio)return null;
  const [n,d]=ratio;
  const qty=Number(`${n*10n**40n/d}e-40`);
  return Number.isFinite(qty)?qty||(n>0n?Number.MIN_VALUE:0):null;
}
// 옛 실행은 기준 BTC와 실제 ETF 주수를 따로 둔다. 현재 계획 환율은 당시 환율이 없는 경우에만 쓴다.
function btcExecutionSourceProgress(p,r,fill,rate,reserveOnly=false){
  const e=fill.execution,originalRate=p.currency==="USD"?positivePlanFx(e.fx):1;
  const basis=plus(e.sourcePrice)??r.trade.price,historicalRate=originalRate??rate;
  const storedTarget=fill.plannedQty??planStoredNumber(e.sourceQty),storedAmount=fill.qty;
  const exact=storedTarget===null?btcHistoricalRatio(r.target,basis,historicalRate):null;
  if(reserveOnly&&exact){
    if(storedAmount!==null){
      const [n,d]=btcDecimalRatio(storedAmount);
      if(n*exact[1]>exact[0]*d)return storedAmount;
    }
    return exact;
  }
  const target=storedTarget??btcDisplayRatio(exact),n=planStoredNumber(e.qty),q=planStoredNumber(e.plannedQty);
  const ratio=n!==null&&q>0?Math.min(1,n/q):null;
  const estimated=Math.round((btcDisplayRatio(btcHistoricalRatio(r.amount,basis,historicalRate))??0)*1e8)/1e8;
  // 실제 체결 비율이 없는 옛 스냅샷은 기록된 예정량을 넘어 추정하지 않는다.
  const amount=storedAmount??(target===null?estimated:ratio===null?Math.min(target,estimated):target*ratio);
  return reserveOnly?Math.max(target??0,amount):planProgressInSource(r,target,amount);
}
function planProgressInSource(r,target,amount){
  return {...r,byValue:false,target,amount,remaining:target===null?null:Number(Math.max(0,target-amount).toFixed(8))};
}
function planSourceQuantityProgress(p,i,referenceOnly=false){
  const r=planStageProgress(p,i);if(!r.byValue)return r;
  const scale=10**(r.recorded?planHoldingDigits(p):planShareDigits(p)),rate=planSaleRate(p),price=r.trade.price,cost=price*rate;
  const fill=planSaleFill(p,i),btc=isBitcoinTicker(p.ticker);
  if(btc&&fill?.execution)return btcExecutionSourceProgress(p,r,fill,rate);
  const allocation=planSaleAssets(),rec=planTradeKeyReadable(p)?allocation?.trades?.[`sell:${p.id}:${i}`]:null,items=Array.isArray(rec?.items)?rec.items:[];
  // 실행이 없는 BTC 기록은 실제 매도 원장이 BTC로 확인되는 경우에만 수량을 읽는다.
  const assets=btc&&items.length?(allocation?.groups||[]).flatMap(g=>g.items||[]):[];
  const sameUnit=!btc||assets.length>0&&items.every(e=>{
    const matches=assets.filter(it=>it.id===e.id);
    return !e.converted&&matches.length===1&&isBitcoinTicker(assetTradeTicker(matches[0]));
  });
  const applied=!sameUnit?null:Number.isFinite(rec?.qty)?rec.qty:items.length&&items.every(e=>Number.isFinite(e.shares))?Math.abs(items.reduce((n,e)=>n+e.shares,0)):null;
  const target=fill?.plannedQty??(cost>0?referenceOnly?r.target*1e4/cost
    :btc&&!r.recorded?btcValueStageQty(p,i,rate):Math.floor(r.target*1e4/cost*scale+1e-9)/scale:null);
  const amount=fill?.qty??applied??(cost>0?Math.round(r.amount*1e4/cost*scale)/scale:0);
  return planProgressInSource(r,target,amount);
}
function planSaleAssets(){return typeof assetStore==="object"?assetStore.doc?.allocation:null;}
function planSaleItems(){return (planSaleAssets()?.groups||[]).flatMap(g=>(g.items||[]).filter(it=>["국내","해외"].includes(purchaseQuoteKind(assetTradeTicker(it)))).map(it=>({g,it})));}
function planSalePrices(){return {stocks:{...(typeof priceData==="object"?priceData?.stocks:{}),...(typeof assetStore==="object"?assetStore.prices?.stocks:{})}};}
// 같은 기준 티커에 연결된 모든 계좌와 직접 보유 종목을 한 계획으로 읽는다. 선택했던 계좌 필드는 옛 체결 호환용으로 유지한다.
// 조회로 기록을 만들지 않으며, 나중에 등록한 직접 보유·추종 ETF도 미체결 회차에 자동 포함한다(BTC는 기존 계산 유지).
function planLinkedSaleItems(p){
  if(isBitcoinTicker(p.ticker))return [];
  const ticker=linkTicker(p.ticker),priority=new Map();
  for(const key of Array.isArray(p.sellPriority)?p.sellPriority:[])if(typeof key==="string"&&!priority.has(key))priority.set(key,priority.size);
  return planSaleItems().filter(({it})=>linkTicker(it.ticker)===ticker||linkTicker(assetTradeTicker(it))===ticker)
    .sort((a,b)=>(priority.get(a.it.id)??priority.size)-(priority.get(b.it.id)??priority.size));
}
// 원장의 체결 환산액 단위는 만원. 계좌에 실제 반영된 amount 증감과는 별개다.
const planEtfExecutionValue = (e,n) => Number((n*e.price*(e.currency==="USD"?e.fx:1)/1e4).toFixed(8));
const planEtfHasExecutionQuote = e => planStoredNumber(e.price)>0&&
  (e.currency==="KRW"||e.currency==="USD"&&planStoredNumber(e.fx)>0);
function planEtfAmountBasis(e,rec,qty){
  if(!planEtfHasExecutionQuote(e))return false;
  const price=planStoredNumber(e.price);
  const value=planEtfExecutionValue(e,qty);
  // rescaleTrade는 금액 비율 → 주수×가격 비율 → 주수 비율 순서로 사용한다.
  // 합계가 없으면 검증된 주수로 이어가되, 저장된 값이 있으면 당시 실행 기준과 일치해야 한다.
  return Number.isFinite(value)&&value>0&&(rec.value==null||planStoredNumber(rec.value)===value)&&
    (rec.price==null||planStoredNumber(rec.price)===price);
}
// 옛 단일 ETF 완료 기록에 수량이 없으면 같은 회차·실제 계좌·종목의 매도 원장만 근거로 삼는다.
function planCompletedEtfQty(p,i,e){
  if(!p.checked?.[i]||!planTradeKeyReadable(p)||!(e.plannedQty>0)||typeof e.targetId!=="string"||!e.targetId.trim())return null;
  const key=`sell:${p.id}:${i}`,a=planSaleAssets(),rec=a?.trades?.[key],row=rec?.items?.[0],ticker=linkTicker(e.ticker);
  const matches=(a?.groups||[]).flatMap(g=>g.items||[]).filter(it=>it.id===e.targetId);
  if(!ticker||matches.length!==1||linkTicker(assetTradeTicker(matches[0]))!==ticker||
     rec?.items?.length!==1||row?.id!==e.targetId||row.converted||(row.ticker&&linkTicker(row.ticker)!==ticker)||rec.splitBasis)return null;
  const at=Date.parse(rec.at);
  if((state.splitLog||[]).some(s=>s&&!s.dismissed&&linkTicker(s.ticker)===ticker&&!(Date.parse(s.appliedAt)<at)&&
    (s.planner&&(!Array.isArray(s.plannerTrades)||s.plannerTrades.includes(key))||
     s.assets&&(!Array.isArray(s.assetsTrades)||s.assetsTrades.includes(key)))))return null;
  // 취소는 두 증감 필드를 모두 되돌리고, 정정은 exact가 있으면 그 값을 우선한다.
  // 실제 계좌와 맞는 단일 관리 단위이고 exact가 증감과 다르지 않을 때만 수량을 증명할 수 있다.
  const shares=finite(matches[0].shares),amount=finite(matches[0].amount);
  const qty=shares!==null&&shares>=0&&row.amount==null&&row.qty==null&&Number.isSafeInteger(row.shares)&&row.shares<0?-row.shares:
    shares===null&&amount!==null&&amount>=0&&row.shares==null&&Number.isFinite(row.amount)&&row.amount<0?planStoredNumber(row.qty):null;
  if(row.exact!=null&&finite(row.exact)!==(shares!==null?row.shares:row.amount))return null;
  if(!Number.isSafeInteger(qty)||qty<=0||qty>e.plannedQty||rec.qty!=null&&planStoredNumber(rec.qty)!==qty)return null;
  return shares!==null||planEtfAmountBasis(e,rec,qty)?qty:null;
}
function planStoredEtfExecution(p,i,stored){
  const execution={...stored,plannedQty:planStoredNumber(stored.plannedQty),qty:planStoredNumber(stored.qty),recorded:true};
  if(execution.qty===null&&(stored.qty==null||stored.qty===""))execution.qty=planCompletedEtfQty(p,i,execution);
  return execution;
}
// execution.group의 rows는 회차별 계좌·실제 코드·계획/누적 주수·가격을 고정한다. 옛 단일 execution·자산 반영 기록도 읽는다.
function planRecordedSaleRows(p,i){
  const e=p.fills?.[i]?.execution;
  if(e?.group)return e.rows;
  if(e)return [planStoredEtfExecution(p,i,e)];
  const rec=planTradeKeyReadable(p)?planSaleAssets()?.trades?.[`sell:${p.id}:${i}`]:null;
  return (rec?.items||[]).filter(r=>Number.isFinite(r.shares)&&r.shares<0).map(r=>({targetId:r.id,qty:-r.shares,plannedQty:-r.shares}));
}
function planSaleHolding(found,p){
  const prices=planSalePrices(),quote=assetTradeQuote(prices,found.it),q=quote?.kind===purchaseQuoteKind(assetTradeTicker(found.it))?quote:null,fx=Number(p.fx);
  const unit=finite(found.it.shares)!==null?"shares":"amount",value=itemValue(found.it,prices,fx).value,cost=q?krwPrice(q,fx):null;
  const held=unit==="shares"?Math.floor(Math.max(0,Number(found.it.shares))):!(value>0)?0:cost>0?Math.floor(value*1e4/cost+1e-9):null;
  return {targetId:found.it.id,ticker:assetTradeTicker(found.it),account:found.g.name,name:found.it.name,unit,held,
    price:q?.close??null,currency:q?.currency||"KRW",fx,asOf:q?.asOf||"",manual:!!q?.manual,stale:!!q?.stale};
}
// 실제 코드별 전체 보유량 × 매도 비중을 한 번만 내림한다. 현재 보유량에 실제 체결량을 더해 원래 수량을 복원하고 고정 회차의 계획량을 먼저 확보한다.
// 남은 목표는 sellPriority의 자산 id 순서(없으면 자산 목록 순서)로 계좌 보유량 한도까지 배정한다. 새 종목은 저장된 순서 뒤에 둔다.
// 전체 남은 매도 주수를 미체결 회차에 균등 분할하고 앞 계좌의 예정 물량을 소진한 뒤 다음으로 넘어간다. 경계 회차만 여러 계좌에 배정한다.
// 가격·환율은 주수 배분에 쓰지 않으며, 순서 변경은 부분 체결·완료 회차의 종목·계획량·가격을 바꾸지 않는다.
function planLinkedSaleSchedule(p){
  const items=planLinkedSaleItems(p);if(!items.length)return null;
  const recorded=Array.from({length:p.stages},(_,i)=>planRecordedSaleRows(p,i)),open=Array.from({length:p.stages},(_,i)=>i).filter(i=>!p.fills?.[i]&&!p.checked?.[i]);
  return planDistributeLinkedSale(p,items.map(found=>planSaleHolding(found,p)),recorded.flat(),open);
}
function planDistributeLinkedSale(p,holdings,recorded,open){
  const rows=holdings.map(row=>{const past=recorded.filter(r=>r.targetId===row.targetId),sold=past.reduce((n,r)=>n+(r.qty||0),0),reserved=past.reduce((n,r)=>n+(r.plannedQty||0),0);
    return {...row,sold,reserved,original:row.held===null?null:row.held+sold,quota:null,planned:Array(p.stages).fill(0)};});
  const groups=new Map();for(const row of rows){if(!groups.has(row.ticker))groups.set(row.ticker,[]);groups.get(row.ticker).push(row);}
  for(const group of groups.values()){
    if(group.some(r=>r.original===null))continue;
    const target=Math.floor(group.reduce((n,r)=>n+r.original,0)*planSalePct(p)/100+1e-9);
    let remaining=Math.max(0,target-group.reduce((n,r)=>n+r.reserved,0));
    for(const row of group){
      const amount=Math.min(remaining,Math.max(0,row.original-row.reserved));
      row.quota=row.reserved+amount;remaining-=amount;
    }
  }
  if(rows.some(r=>r.quota===null)){
    for(const row of rows.filter(r=>r.quota===null))for(const i of open)row.planned[i]=null;
  }else{
    const remaining=rows.map(r=>r.quota-r.reserved),total=remaining.reduce((n,v)=>n+v,0);
    for(let s=0;s<open.length;s++){
      let amount=sharesAt(total,s,open.length);
      rows.forEach((row,j)=>{const n=Math.min(amount,remaining[j]);row.planned[open[s]]=n;remaining[j]-=n;amount-=n;});
    }
  }
  return {rows,open};
}
function planLinkedSaleExecution(p,i){
  const stored=p.fills?.[i]?.execution;
  let rows;
  if(stored?.group){
    rows=stored.rows.map(row=>{const found=uniquePlanSaleItem(row.targetId);
      return row.qty||!found?{...row}:{...row,...planSaleHolding(found,p),plannedQty:row.plannedQty,qty:0};});
  }else{
    const schedule=planLinkedSaleSchedule(p);if(!schedule)return null;
    rows=schedule.rows.map(({sold,reserved,original,quota,planned,...row})=>({...row,plannedQty:planned[i],qty:0}));
  }
  const target=rows.some(r=>r.plannedQty===null)?null:rows.reduce((n,r)=>n+r.plannedQty,0);
  return {group:true,rows,sourcePrice:stored?.sourcePrice??stagePrice(p,i),plannedQty:target,qty:rows.reduce((n,r)=>n+r.qty,0),recorded:!!stored};
}
// 전체 체크는 살아 있는 계좌의 잔량만 채운다. 원래 계좌가 없고 누적량을 바꾸지 않으면 이전 행은 반영 대상이 아니라 보존 대상이다.
function recordPlanGroupFill(p,i,changes,complete=false,redraw=renderPlans){
  const fail=message=>rejectPlanFill(redraw,message);
  if(!Number.isSafeInteger(i)||i<0||i>=p?.stages)return fail("매도 회차가 바뀌었습니다. 다시 확인해 주세요.");
  if(!preparePlanTrade(p,i))return redraw();
  const e=planSaleExecution(p,i);
  if(!e?.group||!(e.sourcePrice>0))return fail("통합 매도 회차 또는 기준가를 확인할 수 없습니다.");
  const key=`sell:${p.id}:${i}`,allocation=planSaleAssets(),reflection=allocation?.trades?.[key],stored=p.fills?.[i]?.execution;
  const ids=new Set(e.rows.map(row=>row.targetId));
  if(ids.size!==e.rows.length||[...(changes?.keys()||[])].some(id=>!ids.has(id)))return fail("체결을 기록할 계좌를 구분할 수 없습니다.");
  const reflectedIds=(reflection?.items||[]).map(row=>row.id);
  if(reflectedIds.some(id=>!ids.has(id))||new Set(reflectedIds).size!==reflectedIds.length)
    return fail("기존 체결과 자산 반영의 계좌를 서로 확인할 수 없습니다.");
  const detached=new Set(e.rows.filter(row=>stored?.group&&planAccountAbsent(allocation,row.targetId)).map(row=>row.targetId));
  let unfinishedDetached=false,changed=false;
  const rows=e.rows.map(row=>{
    let qty=changes?.has(row.targetId)?changes.get(row.targetId):row.qty;
    if(complete&&detached.has(row.targetId)){unfinishedDetached||=row.qty<row.plannedQty;qty=row.qty;}
    changed||=qty!==row.qty;
    return {...row,qty};
  });
  if(rows.some((row,j)=>detached.has(row.targetId)&&row.qty!==e.rows[j].qty))
    return fail("삭제된 자산 항목의 체결 수량은 바꿀 수 없습니다. 필요하면 회차 전체를 취소하세요.");
  if(rows.some((r,j)=>!Number.isFinite(r.qty)||r.qty<0||r.plannedQty===null||r.qty>r.plannedQty||
    !Number.isSafeInteger(r.qty)&&(!detached.has(r.targetId)||r.qty!==e.rows[j].qty)))return fail("계좌별 예정 수량 안에서 주 단위로 체결 수량을 입력하세요.");
  if(unfinishedDetached&&!changed)return fail("삭제된 자산 항목의 잔량은 완료할 수 없습니다.");
  if(!complete&&!changed)return redraw();
  const qty=rows.reduce((n,r)=>n+r.qty,0);
  if(!qty&&!complete){
    if(reflection?.items?.some(row=>detached.has(row.id)))
      return fail("삭제된 자산 항목에 남은 반영 기록이 있습니다. ‘회차 취소’에서 확인 후 취소할 수 있습니다.");
    return cancelPlanFill(p,i,key,redraw);
  }
  const assetRows=reflection&&typeof linkedRecords==="object"
    ?linkedRecords.groupEditInAssets({planner:state,assets:{allocation}},key,rows):rows;
  if(!assetRows){
    const message="기존 체결의 분할 단위를 확인할 수 없습니다.";
    if(typeof alert==="function")alert(message);else planFillNotice(message);
    redraw();return false;
  }
  const picks=[];let value=0,assetQty=0;
  for(const [j,row] of rows.entries()){
    const n=assetRows[j].qty;
    const entry=reflection?.items?.find(r=>r.id===row.targetId);
    const old=Math.abs(entry?.shares??entry?.qty??(e.rows[j].qty||0)),preserve=!!entry&&row.qty===e.rows[j].qty;
    if(!row.qty&&!preserve)continue;
    const removed=detached.has(row.targetId),found=removed?null:uniquePlanSaleItem(row.targetId),held=found?planSaleHolding(found,p).held:null,rate=row.currency==="USD"?row.fx:1;
    const available=row.unit==="shares"&&reflection&&found&&finite(found.it.shares)!==null&&(hasShareFraction(n)||hasShareFraction(old))?Math.max(0,finite(found.it.shares)):held;
    if(!Number.isFinite(n)||n<0)return fail("기존 체결의 반영 수량을 확인할 수 없습니다.");
    if(!removed&&(!found||linkTicker(assetTradeTicker(found.it))!==linkTicker(row.ticker)))return fail("체결을 반영할 자산 항목이나 종목이 바뀌었습니다.");
    if(row.qty&&(!(row.price>0)||!(rate>0)))return fail("체결 가격 또는 환율을 확인할 수 없습니다.");
    if(!removed&&!preserve&&(available===null||n-old>available+1e-9))return fail("체결 수량이 계좌 보유량을 넘거나 보유량을 확인할 수 없습니다.");
    const amount=row.qty?row.qty*row.price*rate/1e4:0;value+=amount;assetQty+=n;
    if(!removed||preserve)picks.push({id:row.targetId,ticker:row.ticker,unit:row.unit,n:row.unit==="shares"?n:amount,qty:n,preserve,...(assetRows[j].fractionalSplit?{fractionalSplit:true}:{})});
  }
  const source=planStageProgress(p,i),ratio=e.plannedQty>0?qty/e.plannedQty:1;
  const fill={price:e.sourcePrice,...(source.byValue?{plannedValue:source.target,value:source.target*ratio}:{plannedQty:source.target,qty:(source.target||0)*ratio}),execution:{group:true,sourcePrice:e.sourcePrice,plannedQty:e.plannedQty,qty,rows:rows.map(({held,...row},j)=>stored?.group&&row.qty===stored.rows[j].qty&&detached.has(row.targetId)?stored.rows[j]:row)}};
  const snapshot=JSON.stringify(p);
  const commit=()=>{if(!livePlanTrade(p,snapshot))return false;p.fills={...(p.fills||{}),[i]:fill};p.checked[i]=rows.every(r=>r.qty>=r.plannedQty);save();return key;};
  const applied=planLink("check",{key,group:true,trade:{sign:-1,qty:assetQty?Number(assetQty.toFixed(6)):null,value:value||null,currency:"KRW"},picks,label:`${p.title} ${i+1}회 통합 매도`,redraw,commit});
  const finish=ok=>{if(ok&&unfinishedDetached)planFillNotice("남아 있는 계좌만 저장했습니다. 삭제된 계좌의 잔량은 완료하지 않았습니다.");return ok;};
  return applied?.then?applied.then(finish):finish(applied);
}
// 기존 자산 id에서 실제 ETF 코드·현재가를 읽고 기준 ETF 현재가×주수×환율을 실제 ETF 정수 주로 내림(보유량 한도).
// 기준 시세가 없으면 회차 기준가. 첫 체결 execution={targetId,ticker,account,name,price,currency,fx,sourceQty,sourcePrice,referencePrice,plannedQty,qty,…} 고정.
// execution.qty는 실제 ETF 주수, 바깥 fills.qty는 기준 수량 환산값. 기존 회차 추가/취소는 고정한 원래 자산 id에 반영.
function planSaleExecution(p,i){
  const stored=p.fills?.[i]?.execution;
  if(stored)return stored.group?planLinkedSaleExecution(p,i):planStoredEtfExecution(p,i,stored);
  if(planStageProgress(p,i).recorded)return null; // 옛 체결은 당시 기준 ETF 단위 유지
  const linked=planLinkedSaleExecution(p,i);if(linked)return linked;
  if(!p.sellTargetId)return null;
  const found=uniquePlanSaleItem(p.sellTargetId),quote=found&&assetTradeQuote(planSalePrices(),found.it),q=quote?.kind===purchaseQuoteKind(assetTradeTicker(found?.it))?quote:null,fx=Number(p.fx),price=q?krwPrice(q,fx):null;
  const same=found&&linkTicker(assetTradeTicker(found.it))===planTicker(p.ticker),source=planSourceQuantityProgress(p,i,!same);
  const sourceQuote=assetQuote(planSalePrices(),planTicker(p.ticker)),reference=sourceQuote?.kind===planQuoteKind(p.ticker,p.currency)?sourceQuote:null,referencePrice=Number(reference?.close)>0?Number(reference.close):source.trade.price;
  const sourceRate=p.currency==="USD"?fx:1,budget=source.target!==null&&sourceRate>0?source.target*referencePrice*sourceRate:null;
  const shares=found?finite(found.it.shares):null,value=found?itemValue(found.it,planSalePrices(),fx).value:null;
  const held=shares!==null?Math.floor(Math.max(0,shares)):price>0?Math.floor(Math.max(0,value||0)*1e4/price+1e-9):null;
  const converted=same?source.target:budget!==null&&price>0?Math.floor(budget/price+1e-9):null,plannedQty=converted!==null&&held!==null?Math.min(converted,held):null;
  return {targetId:p.sellTargetId,ticker:found?assetTradeTicker(found.it):"",account:found?.g.name||"삭제된 계좌",name:found?.it.name||"삭제된 종목",price:q?.close??null,currency:q?.currency||"KRW",asOf:q?.asOf||"",manual:!!q?.manual,stale:!!q?.stale,fx,sourceQty:source.target,sourcePrice:source.trade.price,referencePrice,referenceAsOf:reference?.asOf||"",plannedQty,qty:0,capped:converted!==null&&plannedQty<converted};
}
// 계좌별 실제 반영량을 읽는다. 금액 계좌는 금액 증감이 아니라 함께 남긴 체결 주수를 쓴다.
function planSiblingLedgerRows(rec,group){
  if(!Array.isArray(rec?.items)||!rec.items.length)return null;
  const accounts=(planSaleAssets()?.groups||[]).flatMap(g=>g.items||[]),rows=new Map();
  for(const row of rec.items){
    if(typeof row?.id!=="string"||!row.id.trim()||rows.has(row.id))return null;
    const matches=accounts.filter(it=>it.id===row.id),it=matches[0];
    if(matches.length!==1)return null;
    const ticker=linkTicker(assetTradeTicker(it));
    if(!ticker||row.ticker&&linkTicker(row.ticker)!==ticker)return null;
    const shares=finite(it.shares),amount=finite(it.amount);
    const delta=shares!==null?finite(row.shares):finite(row.amount),stated=planStoredNumber(row.qty);
    if(delta===null||delta>0||shares!==null&&(shares<0||row.amount!=null)||shares===null&&
       (amount===null||amount<0||row.shares!=null||row.converted)||row.qty!=null&&!(stated>0))return null;
    // 통합 원장은 실제 반영이 0으로 내림된 계좌도 명시적인 논리 체결량으로 보존한다.
    if(!group&&shares!==null&&stated!==null&&stated!==-delta)return null;
    const qty=stated??(shares!==null&&delta<0?-delta:null);
    if(delta===0&&!(group&&stated>0)&&!(finite(row.exact)<0))return null;
    rows.set(row.id,{ticker,qty,delta,it,shares:shares!==null,converted:!!row.converted});
  }
  return rows;
}
// 이미 저장된 회차에서만 쓴다. 수량이 다르면 기존 분할 대조가 설명할 수 있어야 한다.
// 원본을 수정하지 않고 이 회차만 대조하며, 통합 매도의 계좌별 증거도 빠짐없이 넘긴다.
function planSiblingSplitMatches(p,i,key,rec,rows,qty,actual,group){
  if(typeof linkedRecords!=="object"||!group&&!(actual>0))return false;
  try{
    const allocation=planSaleAssets();
    const fill=p.fills?.[i],execution=fill?.execution;
    const normalized=execution?{...fill,execution:{...execution,qty:actual,
      ...(group?{rows:execution.rows.map(r=>({...r,qty:planStoredNumber(r.qty)}))}:{})}}:{...fill,qty:actual};
    const plan={...p,fills:{...p.fills,[i]:normalized}};
    linkedRecords.assertPaired({planner:{...state,plans:[plan]},assets:{allocation:{...allocation,
      trades:{[key]:{...rec,qty,items:rows}}}}});
    return true;
  }catch{return false;}
}
// 수량 관리 통합 행은 선택한 논리 주수만 반영한다. 반올림은 올릴 수 있지만 보유 한도는 줄이기만 한다.
function planGroupedSaleDeltaMatches(key,rec,row){
  const step=linkStep(row.it),rounded=-linkRound(-row.qty,step);
  if(-row.delta<=Math.max(row.qty,rounded)+1e-8)return true;
  // 분할에서 논리량 보정이 생략되면 실제 증감만 배수만큼 커질 수 있다.
  // 각 자산 분할에서 두 값이 같이 변하거나 증감만 변하는 두 경우를 모두 덮는 상한이다.
  const at=Date.parse(rec.at);
  let expansion=1,allowance=step/2;
  for(const s of state.splitLog||[]){
    const applied=Date.parse(s?.appliedAt);
    if(!s?.assets||s.dismissed||linkTicker(s.ticker)!==row.ticker||
       !Number.isFinite(applied)||applied<at||Array.isArray(s.assetsTrades)&&!s.assetsTrades.includes(key)||
       !Number.isSafeInteger(s.from)||s.from<=0||!Number.isSafeInteger(s.to)||s.to<=0||s.from===s.to)continue;
    expansion*=Math.max(1,s.to/s.from);
    // 실제 증감과 논리량 각각의 분할 반올림을 모두 포함한다(수량 6자리).
    allowance+=1e-6;
  }
  return allowance>step/2&&-row.delta<=(row.qty+allowance)*expansion+1e-8;
}
function planSiblingLedgerMatches(p,i,progress,e,totals){
  const key=`sell:${p.id}:${i}`,rec=planSaleAssets()?.trades?.[key];
  if(!rec)return !e||totals.actual===0;
  const rows=planSiblingLedgerRows(rec,e?.group);
  if(!rows)return false;
  const rounded=values=>Number(values.reduce((n,v)=>n+v,0).toFixed(e?.group?6:8));
  const stated=planStoredNumber(rec.qty),sourceTicker=planTicker(p.ticker);
  if(!e){
    // 직접 입력·옛 체크의 rec.qty는 기준 입력량이다. 계좌 선택·보유 한도·환산으로 row 증감과 달라질 수 있다.
    const all=[...rows.values()];
    if(all.some(r=>linkTicker(r.it.ticker)!==sourceTicker&&r.ticker!==sourceTicker||
      r.shares&&r.converted===(r.ticker===sourceTicker)))return false;
    const comparable=all.every(r=>r.ticker===sourceTicker&&r.qty!==null);
    // 헤더가 빠진 옛 행에만 같은 종목의 실제 주수 합을 제한적인 대조 근거로 쓴다.
    const reflected=rec.qty!=null?stated:comparable?rounded(all.map(r=>r.qty)):null;
    if(!(progress.qty>0)||!(reflected>0))return false;
    return reflected===progress.qty||planSiblingSplitMatches(p,i,key,rec,rec.items,reflected,progress.qty,false);
  }
  const members=e.group?e.rows:[{targetId:e.targetId,ticker:e.ticker,qty:totals.actual}];
  const byId=new Map(members.map(r=>[r.targetId,r]));
  for(const [id,row] of rows){
    const member=byId.get(id);
    if(!member||row.converted||!(row.qty>0)||(!e.group||member.ticker)&&linkTicker(member.ticker)!==row.ticker||
       e.group&&(member.unit&&member.unit!==(row.shares?"shares":"amount")||
         row.shares&&!planGroupedSaleDeltaMatches(key,rec,row)))return false;
  }
  if(members.some(m=>planStoredNumber(m.qty)>0&&!rows.has(m.targetId)))return false;
  const reflected=rounded([...rows.values()].map(r=>r.qty));
  if(rec.qty!=null&&stated!==reflected)return false;
  const matches=members.every(m=>planStoredNumber(m.qty)===(rows.get(m.targetId)?.qty??0));
  if(matches&&reflected===Number(totals.actual.toFixed(e.group?6:8)))return true;
  const witnessed=e.group?rec.items.map(row=>({...row,qty:rows.get(row.id).qty})):rec.items;
  return planSiblingSplitMatches(p,i,key,rec,witnessed,reflected,totals.actual,e.group);
}
function planSiblingExecutionTotals(p,i,e){
  if(!e.group){
    const x=planStoredEtfExecution(p,i,e);
    return x.plannedQty===null||x.qty===null||x.qty>x.plannedQty?null:{planned:x.plannedQty,actual:x.qty};
  }
  if(!Array.isArray(e.rows)||!e.rows.length)return null;
  const ids=new Set();let planned=0,actual=0;
  for(const row of e.rows){
    const a=planStoredNumber(row?.qty),b=planStoredNumber(row?.plannedQty),id=row?.targetId;
    if(a===null||b===null||a>b||typeof id!=="string"||!id.trim()||ids.has(id))return null;
    ids.add(id);planned+=b;actual+=a;
  }
  // 분할 적용이 저장하는 실제 실행 합계는 수량 6자리다.
  if(Number(planned.toFixed(6))!==planStoredNumber(e.plannedQty)||
     Number(actual.toFixed(6))!==planStoredNumber(e.qty))return null;
  return {planned,actual};
}
// 통합 체결의 기준 비율은 마지막 입력 시점의 실제 ETF 주수로 만든다. 분할은 해당 종목 행만 바꾼다.
// 현재 행에서 분할 전 6자리 수량의 가능한 범위를 역산한다. 반올림의 정확한 경계에서는 양쪽을 포함한다.
const planGroupMicros=1000000n;
function planGroupMicroRange(value,planned=false){
  const n=planStoredNumber(value),grid=Number(planGroupMicros),u=Math.round(n*grid);
  // 순차 배정의 뺄셈 오차만 예정량에 허용한다. 실제 누적량은 입력 정수 또는 분할 6자리 그대로여야 한다.
  const noise=planned?8*Number.EPSILON*Math.max(1,n):0;
  return n!==null&&Number.isSafeInteger(u)&&Math.abs(u/grid-n)<=noise?[BigInt(u),BigInt(u)]:null;
}
function planGroupPreviousRange([lo,hi],from,to){
  const f=BigInt(from),d=2n*BigInt(to),lower=(2n*lo-1n)*f;
  return [lower<=0n?0n:(lower+d-1n)/d,((2n*hi+1n)*f)/d];
}
const planGroupFirstWhole=rail=>(rail[0]+planGroupMicros-1n)/planGroupMicros;
function planGroupRatioAtInput(rows,source){
  let plannedLo=0n,plannedHi=0n,actual=0n;
  for(const r of rows){
    const [lo,hi]=r.actual,[pLo,pHi]=r.planned;
    const min=(lo+planGroupMicros-1n)/planGroupMicros,max=(hi<pHi?hi:pHi)/planGroupMicros;
    // 마지막 누적 입력은 계좌별 정수였다. 역상이 복수거나 실제량보다 예정량이 작다면 확정할 수 없다.
    if(min!==max||pLo>pHi)return false;
    const floor=min*planGroupMicros;
    actual+=min;plannedLo+=floor>pLo?floor:pLo;plannedHi+=pHi;
  }
  const [qLo,qHi]=source.actual,[pLo,pHi]=source.planned;
  if(!Number.isSafeInteger(Number(plannedHi))||!(pLo>0)||!Number.isFinite(qHi+pHi))return false;
  if(actual===0n)return qLo===0;
  if(!(qHi>0))return false;
  const a=Number(actual),grid=Number(planGroupMicros),lo=Number(plannedLo),hi=Number(plannedHi);
  // 실제 누적량이 확정돼야 하고, 당시 예정량의 6자리 격자 위에서 저장 비율이 성립해야 한다.
  const first=a*pLo/qHi*grid,last=qLo>0?a*pHi/qLo*grid:hi;
  if(!Number.isFinite(first))return false;
  const epsilon=n=>Math.max(1,Math.abs(n))*Number.EPSILON*8;
  return Math.max(lo,Math.ceil(first-epsilon(first)))<=Math.min(hi,Math.floor(last+epsilon(last)));
}
function planGroupQtySplit(s,side,ticker,at){
  return s?.[side]&&!s.dismissed&&planTicker(s.ticker)===ticker&&Number.isFinite(Date.parse(s.appliedAt))&&Date.parse(s.appliedAt)>=at&&
    [s.from,s.to].every(n=>Number.isInteger(n)&&n>0&&n<=1000)&&s.from!==s.to;
}
function planGroupQuantityTrail(ticker,key,at,log,side="planner"){
  const path=[];
  for(let j=0;j<log.length;j++){
    const s=log[j],scope=s?.[`${side}Trades`];
    if(!planGroupQtySplit(s,side,ticker,at))continue;
    if(!Array.isArray(scope))return null;
    if(scope.includes(key))path.push(j);
  }
  return path;
}
function planGroupUndoPath(range,path,log){
  for(let i=path.length-1;i>=0;i--){
    const s=log[path[i]];
    range=planGroupPreviousRange(range,s.from,s.to);
    if(range[0]>range[1])return null;
  }
  return range;
}
function planGroupForwardPlan(n,path,log){
  const before=new Map();
  for(const j of path){
    before.set(j,planGroupMicroRange(n,true));
    const s=log[j];
    n=Number((n*(s.to/s.from)).toFixed(6)); // split-adjust.js 순서 그대로
  }
  const current=planGroupMicroRange(n,true);
  return current&&{before,current,n};
}
function planGroupUniqueWhole(range){
  if(!range)return null;
  const first=planGroupFirstWhole(range);
  return first===range[1]/planGroupMicros&&Number.isSafeInteger(Number(first))?Number(first):null;
}
const planGroupMicroNumber=u=>Number(u)/Number(planGroupMicros);
function planGroupQuantityAt(value,ticker,key,recordedAt,at,log,side,planned){
  const current=planGroupMicroRange(value,planned),path=planGroupQuantityTrail(ticker,key,recordedAt,log,side);
  if(!current||!path)return null;
  const later=path.filter(j=>Date.parse(log[j].appliedAt)>=at);
  const range=planGroupUndoPath(current,later,log);
  if(!range)return null;
  if(range[0]===range[1])return planGroupMicroNumber(range[0]);
  // 분할 전 정수와 실제 순방향 반올림이 알려진 경우에만 넓은 역상 범위를 좁힌다.
  const origin=planGroupUniqueWhole(planGroupUndoPath(current,path,log));
  if(origin===null||planGroupForwardPlan(origin,path,log)?.current[0]!==current[0])return null;
  return planGroupForwardPlan(origin,path.filter(j=>Date.parse(log[j].appliedAt)<at),log)?.n??null;
}
// 선행 통합 회차도 자체 최초 입력 시점에서 생산자를 재생한다. 후보 전체가 같은 예약으로 이어질 때만 쓴다.
function planGroupPriorReservations(p,i,key,recordedAt,at,log,history){
  const rows=planGroupExecutionRows(p.fills[i].execution);
  const candidates=planGroupReplayPlans(p,key,recordedAt,log,rows,history);
  let projected;
  for(const candidate of candidates){
    const quantities=candidate.map(plan=>{
      const next=[...plan.before].find(([n])=>Date.parse(log[n].appliedAt)>=at);
      return (next?next[1]:plan.current)?.[0]??null;
    });
    if(quantities.some((n,j)=>n===null||projected&&n!==projected[j]))return null;
    projected=quantities;
  }
  return projected?new Map(rows.map((r,j)=>[r.id,planGroupMicroNumber(projected[j])])):null;
}
function planGroupRecordedBefore(p,key,at,log,rows,history){
  const trades=planSaleAssets()?.trades||{},accounts=new Map(rows.map(r=>[r.id,r.ticker])),past=[],open=[];
  for(let i=0;i<p.stages;i++){
    const k=`sell:${p.id}:${i}`,t=Date.parse(trades[k]?.at);
    if(k===key||!p.fills?.[i]&&!p.checked?.[i]&&!trades[k]||t>at){open.push(i);continue;}
    if(!Number.isFinite(t)||t===at)return null;
    const execution=p.fills?.[i]?.execution,side=execution?"planner":"assets";
    const prior=[];
    for(const r of planRecordedSaleRows(p,i)){
      if(!accounts.has(r.targetId))continue;
      const ticker=planTicker(r.ticker||assetTradeTicker(uniquePlanSaleItem(r.targetId)?.it));
      if(!ticker||ticker!==accounts.get(r.targetId))return null;
      const plannedQty=planGroupQuantityAt(r.plannedQty,ticker,k,t,at,log,side,true);
      const qty=planGroupQuantityAt(r.qty,ticker,k,t,at,log,side,false);
      if(qty===null)return null;
      prior.push({targetId:r.targetId,plannedQty,qty});
    }
    if(execution?.group&&prior.some(r=>r.plannedQty===null)){
      const reservations=planGroupPriorReservations(p,i,k,t,at,log,history);
      if(!reservations)return null;
      // 같은 시점의 계좌별 배정 전체를 사용한다. 개별 역산값과 재생 후보를 섞지 않는다.
      for(const r of prior)r.plannedQty=reservations.get(r.targetId)??null;
    }
    if(prior.some(r=>r.plannedQty===null||r.qty>r.plannedQty))return null;
    past.push(...prior);
  }
  return {past,open};
}
function planGroupAmountHoldingAt(row,holding,at,log,events,key){
  const start=finite(holding.amount);
  if(start===null||start<0)return null;
  let amount=start;
  for(const {delta} of events.sort((a,b)=>b.t-a.t||b.ordinal-a.ordinal)){
    if(delta===null)return null;
    const before=Number((amount-delta).toFixed(8));
    // 보유 금액이 0이었던 뒤의 매수만 기준 원가를 초기화할 수 있다.
    if(before<0||delta>0&&before===0)return null;
    amount=before;
  }
  if(amount===0)return [0];
  const price=planStoredNumber(row.price),fx=row.currency==="KRW"?1:row.currency==="USD"?planStoredNumber(row.fx):null;
  const path=planGroupQuantityTrail(row.ticker,key,at,log);
  if(!(price>0)||!(fx>0)||!path)return null;
  const inversePrice=([lo,hi],s)=>[Math.max(0,(lo-0.00005)*s.to/s.from),(hi+0.00005)*s.to/s.from];
  let quote=[price,price];
  for(let j=path.length-1;j>=0;j--)quote=inversePrice(quote,log[path[j]]);
  const base=plus(holding.base);
  let bases=base?[[base,base]]:[quote.map(n=>n*fx)];
  if(base)for(let j=log.length-1;j>=0;j--){
    const s=log[j];
    if(!planGroupQtySplit(s,"assets",row.ticker,at))continue;
    bases=bases.flatMap(b=>[b,inversePrice(b,s)]);
    if(bases.length>128)return null;
  }
  const out=new Set();
  for(const [lo,hi] of bases){
    if(!(lo>0))return null;
    const low=Math.floor(amount*1e4/hi+1e-9),high=Math.floor(amount*1e4/lo+1e-9);
    if(!Number.isSafeInteger(high)||high-low>8)return null;
    for(let n=low;n<=high;n++)out.add(n);
    if(out.size>32)return null;
  }
  return out.size?[...out]:null;
}
function planGroupHoldingAt(row,at,log,key){
  const found=uniquePlanSaleItem(row.id),holding=found?.it,shares=finite(holding?.shares),trades=planSaleAssets()?.trades||{};
  if(!holding||planTicker(assetTradeTicker(holding))!==row.ticker||shares<0||
     row.unit!==(shares===null?"amount":"shares"))return null;
  const event=[];
  for(const [key,rec] of Object.entries(trades)){
    const matching=Array.isArray(rec.items)?rec.items.filter(r=>r?.id===row.id):[];
    if(!matching.length)continue;
    const t=Date.parse(rec.at);
    if(!Number.isFinite(t))return null;
    if(t<at)continue;
    const r=matching[0];
    if(matching.length!==1||r.ticker&&planTicker(r.ticker)!==row.ticker)return null;
    if(shares===null){
      if(r.shares!=null)return null;
      event.push({t,ordinal:event.length,delta:finite(r.amount)});continue;
    }
    const delta=finite(r.shares);
    if(delta===null||r.amount!=null)return null;
    const path=planGroupQuantityTrail(row.ticker,key,t,log,"assets");
    if(!path)return null;
    if(!path.length)event.push({t,lo:delta,hi:delta});
    else{
      const range=planGroupMicroRange(Math.abs(delta)),before=range&&planGroupUndoPath(range,path,log);
      if(!before)return null;
      const [lo,hi]=before.map(planGroupMicroNumber);
      event.push(delta<0?{t,lo:-hi,hi:-lo}:{t,lo,hi});
    }
  }
  if(shares===null)return planGroupAmountHoldingAt(row,holding,at,log,event,key);
  for(const s of log)if(planGroupQtySplit(s,"assets",row.ticker,at))event.push({t:Date.parse(s.appliedAt),split:s});
  event.sort((a,b)=>b.t-a.t||Number(!!b.split)-Number(!!a.split));
  let candidates=[[shares,shares]];
  for(const e of event){
    if(e.split){
      const scale=e.split.from/e.split.to;
      // 분할 이력에는 보유칸 선택 여부가 없다. 적용/제외 양쪽을 검증 가능한 후보로 두되 무제한 탐색은 하지 않는다.
      candidates=candidates.flatMap(([lo,hi])=>[[lo,hi],[Math.max(0,(lo-0.5e-6)*scale),(hi+0.5e-6)*scale]]);
      if(candidates.length>128)return null;
    }else candidates=candidates.map(([lo,hi])=>[Math.max(0,lo-e.hi),hi-e.lo]).filter(([lo,hi])=>lo<=hi);
  }
  const out=new Set();
  for(const [lo,hi] of candidates){
    const first=Math.floor(lo+1e-10),last=Math.floor(hi+1e-10);
    if(!Number.isSafeInteger(last)||last-first>8)return null;
    for(let n=first;n<=last;n++)out.add(n);
    if(out.size>32)return null;
  }
  return out.size?[...out]:null;
}
// 최초 배정의 실제 입력값으로 같은 분배 함수를 돌린다. 결과 행 전체가 현재 예정량을 재현해야 한다.
function planGroupReplayPlans(p,key,at,log,rows,history){
  if(history.has(key))return history.get(key);
  // 지목한 회차보다 먼저 입력된 회차만 재귀적으로 읽고, 한 정정에서 같은 회차는 한 번만 재생한다.
  history.set(key,[]);
  if(rows.some(r=>!r.ticker||!r.planned||!r.actual))return [];
  const inputs=planGroupRecordedBefore(p,key,at,log,rows,history);
  if(!inputs)return [];
  const index=Number(key.slice(key.lastIndexOf(":")+1)),paths=[],options=[];
  let combinations=1;
  for(const r of rows){
    const path=planGroupQuantityTrail(r.ticker,key,at,log),held=planGroupHoldingAt(r,at,log,key);
    if(!path||!held)return [];
    paths.push(path);options.push(held);combinations*=held.length;
    if(combinations>256)return [];
  }
  const plans=new Map();
  for(let n=0;n<combinations;n++){
    let pick=n;
    const holdings=rows.map((r,j)=>{
      const values=options[j],held=values[pick%values.length];pick=Math.floor(pick/values.length);
      return {targetId:r.id,ticker:r.ticker,held};
    });
    const replay=planDistributeLinkedSale(p,holdings,inputs.past,inputs.open).rows.map((r,j)=>{
      const initial=r.planned[index],forward=planGroupForwardPlan(initial,paths[j],log);
      return forward?.current[0]===rows[j].planned[0]?forward:null;
    });
    if(replay.every(Boolean)){
      const fingerprint=replay.map(plan=>[...plan.before.values()].map(range=>range[0].toString()).join(",")).join(";");
      plans.set(fingerprint,replay);
    }
  }
  const candidates=[...plans.values()];
  history.set(key,candidates);
  return candidates;
}
function planGroupWholePlan(rows,key,at,log){
  const projected=[];
  for(const r of rows){
    const path=planGroupQuantityTrail(r.ticker,key,at,log);
    if(!path)return null;
    const first=planGroupUniqueWhole(planGroupUndoPath(r.planned,path,log));
    if(first===null)return null;
    const result=planGroupForwardPlan(first,path,log);
    if(result?.current[0]!==r.planned[0])return null;
    projected.push(result.before);
  }
  return projected;
}
function planGroupExecutionRows(execution){
  return execution.rows.map(r=>({
    id:r.targetId,ticker:planTicker(r.ticker||assetTradeTicker(uniquePlanSaleItem(r.targetId)?.it)),
    unit:r.unit,price:r.price,currency:r.currency,fx:r.fx,planned:planGroupMicroRange(r.plannedQty,true),actual:planGroupMicroRange(r.qty)
  }));
}
function planGroupShareBasisAtInput(p,key,rec,row,history){
  const rows=planGroupExecutionRows(row.execution);
  if(rows.some(r=>!r.planned||!r.actual))return false;
  const source={planned:[row.plannedQty,row.plannedQty],actual:[row.qty,row.qty]};
  // 현재도 계좌별 정수 입력과 기준 비율을 모두 증명해야 한다.
  if(planGroupRatioAtInput(rows,source))return true;
  const at=Date.parse(rec?.at),basis=planTicker(p.ticker),byTicker=new Map(),log=state.splitLog||[];
  if(!Number.isFinite(at)||rows.some(r=>!r.ticker))return false;
  for(const r of rows){if(!byTicker.has(r.ticker))byTicker.set(r.ticker,[]);byTicker.get(r.ticker).push(r);}
  // 정수 기원이 확정되지 않으면 실제 배정 생산자가 만들어 낸 예정량 후보만 쓴다.
  const whole=planGroupWholePlan(rows,key,at,log);
  const plans=whole?[whole]:planGroupReplayPlans(p,key,at,log,rows,history).map(candidate=>candidate.map(plan=>plan.before));
  if(!plans.length)return false;
  const previous=([lo,hi],scale)=>[Math.max(0,(lo-0.5e-6)*scale),(hi+0.5e-6)*scale];
  let basisChanged=false;
  const scheduled=plans.map(()=>rows.map(r=>r.planned));
  for(let j=log.length-1;j>=0;j--){
    const s=log[j],ticker=planTicker(s?.ticker),members=byTicker.get(ticker);
    if((!members&&ticker!==basis)||!planGroupQtySplit(s,"planner",ticker,at))continue;
    if(!Array.isArray(s.plannerTrades))return false;
    if(!s.plannerTrades.includes(key))continue;
    const {from,to}=s;
    if(members){
      for(const r of members){
        r.actual=planGroupPreviousRange(r.actual,from,to);
        if(r.actual[0]>r.actual[1])return false;
      }
      for(const [k,plan] of plans.entries())for(let i=0;i<rows.length;i++){
        if(rows[i].ticker===ticker)scheduled[k][i]=plan[i].get(j);
      }
    }
    if(ticker===basis){
      if(!basisChanged&&(!planGroupMicroRange(row.plannedQty)||!planGroupMicroRange(row.qty)))return false;
      basisChanged=true;
      source.planned=previous(source.planned,from/to);source.actual=previous(source.actual,from/to);
    }
    // 한 생산 후보의 모든 계좌와 기준량을 같은 입력 시점에서 대조한다.
    if(scheduled.some(plan=>plan.every(Boolean)&&planGroupRatioAtInput(rows.map((r,i)=>({...r,planned:plan[i]})),source)))return true;
  }
  return false;
}
function planSiblingShareBasisMatches(p,i,row,history){
  const e=row.execution;
  if(!e)return planSiblingLedgerMatches(p,i,row,null,null);
  const totals=planSiblingExecutionTotals(p,i,e);
  if(!totals||totals.actual>0&&row.plannedQty===0||!planSiblingLedgerMatches(p,i,row,e,totals))return false;
  if(totals.planned===0)return e.group&&row.qty===row.plannedQty; // 통합 실행의 0주 회차 완료 규칙
  const key=`sell:${p.id}:${i}`,rec=planSaleAssets()?.trades?.[key];
  if(e.group)return planGroupShareBasisAtInput(p,key,rec,row,history);
  const scale=totals.actual/totals.planned,expected=row.plannedQty*totals.actual/totals.planned;
  if(row.qty===expected||row.qty===row.plannedQty*scale||
     totals.actual===totals.planned&&row.qty===row.plannedQty)return true;
  // 단일 ETF의 기준 종목 분할로 예정·누적이 각각 6자리에서 반올림된 기존 규칙.
  const at=Date.parse(rec?.at);
  const roundedBySplit=(state.splitLog||[]).some(s=>s&&!s.dismissed&&s.planner&&linkTicker(s.ticker)===planTicker(p.ticker)&&
    Array.isArray(s.plannerTrades)&&s.plannerTrades.includes(key)&&Number.isFinite(Date.parse(s.appliedAt))&&!(Date.parse(s.appliedAt)<at));
  return roundedBySplit&&row.qty===Number(row.qty.toFixed(6))&&row.plannedQty===Number(row.plannedQty.toFixed(6))&&
    Math.abs(row.qty-expected)<=(1+scale)*0.5e-6+Number.EPSILON*Math.max(1,expected);
}
// 보유 수량은 계획 전체가 공유한다. 옛 고정 회차와 아직 열려 있는 회차를 같은 기준 단위로 센다.
function planRecoveredShareBudget(p,i,target){
  const digits=planHoldingDigits(p),holdings=p.holdings.map(h=>planStoredNumber(h.shares)??0);
  const budget=digits?saleShares(holdings.reduce((n,x)=>n+x,0),p,digits):holdings.reduce((n,q)=>n+saleShares(q,p),0);
  let total=target;
  const history=new Map();
  for(let j=0;j<p.stages;j++){
    if(j===i)continue;
    const row=planSaleFill(p,j);
    if(!row){ // 대기 및 옛 체크-only
      const progress=planStageProgress(p,j);
      if(!planSiblingLedgerMatches(p,j,progress,null,null))return false;
      total+=progress.target??0;continue;
    }
    if(row.plannedQty===null||row.qty===null||row.qty>row.plannedQty||!planSiblingShareBasisMatches(p,j,row,history))return false;
    total+=row.plannedQty;
  }
  return Number.isFinite(total)&&Number(total.toFixed(8))<=budget;
}
// 원장에서 읽은 실제 주수는 표시·취소에는 충분하지만, 정정은 기준 체결까지 보존할 수 있어야 한다.
function planRecoveredEtfEditBasis(p,i,fill,e){
  if(!(e.qty>0)||!Number.isSafeInteger(e.plannedQty)||!planEtfHasExecutionQuote(e))return null;
  const byValue=p.valueKrw!=null&&!p.holdings.length;
  const target=planStoredNumber(byValue?fill.plannedValue:fill.plannedQty);
  const amount=planStoredNumber(byValue?fill.value:fill.qty);
  if(!(target>0)||amount===null||
     amount!==target*e.qty/e.plannedQty&&!(e.qty===e.plannedQty&&amount===target))return null;
  if(!byValue&&!planRecoveredShareBudget(p,i,target))return null;
  const storedPrice=planStoredNumber(fill.price),sourcePrice=planStoredNumber(e.sourcePrice);
  const present=value=>value!=null&&value!=="";
  if(present(fill.price)&&!(storedPrice>0)||present(e.sourcePrice)&&!(sourcePrice>0)||
     storedPrice>0&&sourcePrice>0&&storedPrice!==sourcePrice)return null;
  const price=storedPrice>0?storedPrice:sourcePrice;
  if(!(price>0))return null;
  const exactBtc=byValue&&isBitcoinTicker(p.ticker);
  // 저장 기준가·당시 환율이 없으면 현재 환율로 정정용 기준량을 추정하지 않는다.
  const rate=p.currency==="USD"?positivePlanFx(e.fx):p.currency==="KRW"?1:null;
  if(exactBtc&&!(btcDisplayRatio(btcHistoricalRatio(target,price,rate))>0))return null;
  return {byValue,target,price,exactBtc};
}
function planQuantityProgress(p,i){
  const raw=planSourceQuantityProgress(p,i),execution=planSaleExecution(p,i);
  if(execution){
    const fill=p.fills?.[i],recovered=!!execution.recorded&&!execution.group&&planStoredNumber(fill?.execution?.qty)===null;
    const editBasis=recovered&&execution.qty!==null?planRecoveredEtfEditBasis(p,i,fill,execution):null;
    return {...raw,execution,recovered,editBasis,trade:editBasis?{...raw.trade,price:editBasis.price}:raw.trade,
      target:execution.plannedQty,amount:execution.qty,
      remaining:execution.plannedQty===null||execution.qty===null?null:Math.max(0,execution.plannedQty-execution.qty)};
  }
  if(p.sellAccountId&&!p.sellTargetId&&!raw.recorded)return {...raw,target:null,remaining:null,pendingAccount:true};
  return raw;
}
function recordPlanExecution(p,i,n,redraw){
  if(!preparePlanTrade(p,i))return redraw();
  const r=planQuantityProgress(p,i),e=r.execution,key=`sell:${p.id}:${i}`;
  if(!e||e.qty===null||!Number.isSafeInteger(n)||n<0||e.plannedQty===null||n>e.plannedQty)return redraw();
  // 취소는 기준 수량이나 기준가를 다시 쓰지 않고 검증된 계좌 원장만 되돌린다.
  if(n===0)return cancelPlanFill(p,i,key,redraw);
  const source=r.recovered?r.editBasis:planStageProgress(p,i),sourcePrice=r.recovered?source?.price:e.sourcePrice;
  if(!uniquePlanSaleItem(e.targetId))return rejectPlanFill(redraw,"체결을 반영할 자산 항목이 없거나 계좌를 구분할 수 없습니다. 필요하면 회차 전체를 취소하세요.");
  if(!source||!(sourcePrice>0))return rejectPlanFill(redraw,"기존 체결의 기준 수량이나 가격을 확인할 수 없습니다.");
  const sourceQty=r.recovered&&!source.byValue?source.target:e.sourceQty;
  const trade={sign:-1,qty:n,price:e.price,currency:e.currency,value:planEtfExecutionValue(e,n)};
  const fill={price:sourcePrice,...(source.byValue?{plannedValue:source.target,value:source.target*n/e.plannedQty}:{plannedQty:sourceQty,qty:sourceQty*n/e.plannedQty}),
    execution:{...e,sourcePrice,sourceQty,qty:n}};delete fill.execution.recorded;
  // BTC 평가액은 보존된 금액·기준가·환율의 정확 분수로 예약한다. 오래된 중복 수량은 다시 저장하지 않는다.
  if(source.exactBtc)delete fill.execution.sourceQty;
  const snapshot=JSON.stringify(p);
  const commit=()=>{if(!livePlanTrade(p,snapshot))return false;p.fills={...(p.fills||{}),[i]:fill};p.checked[i]=n>=e.plannedQty;save();return key;};
  if(e.recorded){
    const previousQty=r.recovered?e.qty:undefined;
    planLink("rescale",key,trade,false,commit,previousQty);redraw();
  }
  else planLink("check",{key,ticker:e.ticker,ownId:e.targetId,targetId:e.targetId,trade,label:`${p.title} ${i+1}회 매도`,redraw,commit});
}
function recordPlanQuantity(p,i,n,redraw=renderPlans){
  if(!preparePlanTrade(p,i))return redraw();
  const execution=planSaleExecution(p,i);
  if(execution?.group){
    if(n===0)return cancelPlanFill(p,i,`sell:${p.id}:${i}`,redraw);
    if(n!==execution.plannedQty&&execution.rows.length!==1)return rejectPlanFill(redraw,"계좌별 누적 체결 칸에 수량을 입력하세요.");
    return recordPlanGroupFill(p,i,new Map(execution.rows.map(r=>[r.targetId,n===execution.plannedQty?r.plannedQty:n])),n!==0&&n===execution.plannedQty,redraw);
  }
  if(execution)return recordPlanExecution(p,i,n,redraw);
  if(p.sellAccountId&&!p.sellTargetId&&!planStageProgress(p,i).recorded)return redraw();
  const raw=planStageProgress(p,i);if(!raw.byValue)return recordPlanFill(p,i,n,redraw);
  const r=planQuantityProgress(p,i);if(!Number.isFinite(n)||n<0||r.target===null||n>r.target||n>0&&!validPlanFillShares(p,r,n))return redraw();
  const valueAt=qty=>Number((qty*r.trade.price*planSaleRate(p)/1e4).toFixed(8));
  return recordPlanFill(p,i,valueAt(n),redraw,{qty:n,target:r.target,previousQty:r.amount,...(isBitcoinTicker(p.ticker)&&!r.recorded?{plannedValue:valueAt(r.target)}:{})});
}
// 도달 = 완료 전 회차 중 현재가(통화가 맞는 계획 종목 시세)가 회차 기준가에 닿은 회차(종료가 시작보다 높으면 현재가 ≥ 기준가, 아니면 ≤ — trade-alerts.js 알림 방향과 같음).
// 계획 진행 카드(띠·칩·범례)와 회차표가 같은 기준을 쓴다. 회차표는 체결 기록이 없는 도달 회차만 줄 강조·회차 번호 아래·상태 칸에 '도달'로 보이고 부분 체결 회차는 부분 체결로 둔다.
const planNow = p => { const px=planQuote(p.ticker,p.currency); return Number(px?.close)>0?Number(px.close):null; };
const planStageDue = (p, r, now) => now!==null&&!r.done&&r.trade.price>0&&(Number(p.endPrice)>Number(p.startPrice)?now>=r.trade.price:now<=r.trade.price);
// 회차표는 분할매수 회차표(purchases.js row·css/purchases.css)와 같은 모양: 회차(아래 도달·남은 수량) · 기준가(달러면 원화 환산) · 매도 수량 · 누적 체결 입력 · 알림 · 상태(PC).
// 회차를 파는 종목(통합 매도의 계좌·종목, 계좌 선택 매도의 실제 ETF, 직접 입력의 보유 종목 하나) 중 지금 매도 중인 종목만 표 위 '매도 종목'에 둔다(planSaleSellers): 새 체결이 들어갈 회차
// (미체결 → 부분 체결 → 전체) 중 첫 회차의 종목이며, 그 회차를 여러 계좌로 나눴으면 그 계좌들을 우선순위 순서로 모두. 매도 우선순위를 바꾸거나 앞 계좌를 다 팔면 바뀐다.
// 표 위 줄이 있으면 미체결 회차에는 종목을 반복하지 않고(뒤 계좌가 팔 회차도 그 계좌 차례가 되면 표 위에 보임), 지금 매도 중이 아닌 종목으로 체결한 완료·부분 체결 회차만 회차 아래 작은 줄에 둔다.
// 이름 옆 보유는 연결 종목의 현재 shares(직접 입력 하나는 남은 수량(sharesLeft))를 읽기만 한다. 아래 계좌·코드·현재가·시세 안내는 한 줄이며 계좌만 말줄임, 여러 계좌도 같은 이름·설명 구조다.
// 한 회차를 여러 계좌로 나눈 통합 매도 회차는 계좌마다 작은 줄과 입력칸이며
// 줄 이름은 계좌(굵게)·종목 이름, 종목 이름 끝 괄호(예: '(연저펀)', 규칙은 stock-names.js titleParts)가 있으면 그 꼬리표를 굵게 해 좁은 칸에서 잘려도 구분한다. 체크는 모든 계좌의 잔량까지 완료, 입력·체크·알림 저장 키는 그대로.
function planSaleRowInfo(p,i){
  const r=planQuantityProgress(p,i),e=r.execution,group=!!e?.group,price=group?e.sourcePrice:r.trade.price,priced=price>0;
  const live=row=>priced&&row.price>0&&(row.currency!=="USD"||row.fx>0)&&planSaleItems().some(x=>x.it.id===row.targetId);
  const allocation=planSaleAssets(),removed=row=>!!e?.recorded&&planAccountAbsent(allocation,row.targetId);
  const members=group?e.rows.filter(row=>row.plannedQty!==0||row.qty).map(row=>({...row,valid:live(row),detached:removed(row)})):[];
  const seller=x=>({key:x.targetId,name:x.name,account:x.account,ticker:x.ticker,price:x.price,currency:x.currency,manual:x.manual,stale:x.stale,live:true});
  const own=p.holdings.length===1?p.holdings[0].name:p.valueKrw!=null&&!p.holdings.length?p.title:"";
  const holder=group?members.length>1?{many:true}:members.length?seller(members[0]):null:e?seller(e):r.pendingAccount||!own?null:{key:"",name:own,account:"",ticker:p.ticker};
  const detached=group?members.some(row=>row.detached):!!e&&removed(e);
  const candidates=group?members.filter(row=>!row.detached&&row.qty<row.plannedQty):[];
  return {i,r,e,group,price,priced,members,holder,detached,sellers:holder?.many?members.map(seller):holder?[holder]:[],
    ready:group&&priced&&e.rows.every(row=>row.plannedQty!==null&&(!row.plannedQty||removed(row)||live(row)))&&(!detached||candidates.length>0)};
}
function planSaleSellers(infos){
  const base=[infos.filter(x=>!x.r.recorded),infos.filter(x=>!x.r.done),infos].find(x=>x.length)||[],named=x=>x.sellers.filter(h=>String(h.name||"").trim());
  const now=base.find(x=>named(x).length);return now?named(now):[];
}
const planSellerText = (h,html=false) => {
  const parts=[h.account,h.ticker&&h.ticker!==h.name?h.ticker:"",...(h.live?[h.price>0?priceText(h.price,h.currency):"시세 대기",h.manual?"직접 입력":"",h.stale?"지난 시세":""]:[])].filter(Boolean);
  return html?parts.map((t,i)=>`<span${i===0&&h.account?' class="cut"':""}>${esc(t)}</span>`).join("<span> · </span>"):parts.join(" · ");
};
function planSellerHead(sellers,p){
  if(!sellers.length)return "";
  const line=h=>{const shares=h.key?finite(allocItemById(planSaleAssets(),h.key)?.shares):p?.holdings?.length===1&&finite(p.holdings[0].shares)!==null?sharesLeft(p):null,info=planSellerText(h,true);
    return `<div class="buy-target-name"><b>${esc(h.name)}</b>${shares!==null?`<span class="buy-target-held">보유 ${esc(planQuantity(shares,{ticker:h.ticker||p?.ticker}))}</span>`:""}</div>${info?`<small class="buy-target-info">${info}</small>`:""}`;};
  if(sellers.length===1)return `<div class="purchase-buy-target"><span>매도 종목</span><div>${line(sellers[0])}</div></div>`;
  return `<div class="purchase-buy-target many"><span>매도 종목</span><ol class="sale-sellers">${sellers.map(h=>`<li>${line(h)}</li>`).join("")}</ol></div>`;
}
function planSaleRow(p,i,sellers=[],info=planSaleRowInfo(p,i),lastDone=false){
  const {r,e,group,price,priced,members,holder,detached}=info,partial=r.recorded&&!r.done,due=!r.recorded&&planStageDue(p,r,planNow(p)),state=r.done?"done":partial?"partial":due?"due":"";
  const digits=e?0:planShareDigits(p),unit=digits?"BTC":"주",qty=n=>e?`${won.format(n)}주`:planQuantity(n,p),shown=r.done?r.amount:r.target;
  const unknownQty=e?.recorded&&!group&&r.amount===null,onlyCancel=r.recovered&&!unknownQty&&!r.editBasis;
  const left=digits&&partial&&r.remaining!==null,flag=partial?r.remaining!==null&&!left?`남은 ${qty(r.remaining)}`:"부분 체결":due?"도달":"",priceLabel=priced?planRowPrice(price,p):"—";
  const memberInput=m=>`<input type="number" min="0" max="${m.plannedQty}" step="1" inputmode="numeric" data-sale-member="${esc(m.targetId)}" data-sale-stage="${i}" value="${esc(m.qty)}" placeholder="0"${!m.valid||!m.plannedQty?" disabled":""} aria-label="${i+1}회 ${esc(m.account)} ${esc(m.name)} 매도 누적 체결 수량 (주)">`;
  const one=group&&members.length===1?members[0]:null;
  const narrowBtc=digits&&r.amount>0&&btcSaleDisplay(r.amount)===0, inputAmount=digits?btcSaleDisplay(r.amount):r.amount;
  const input=unknownQty||onlyCancel?"":group?one&&one.plannedQty!==null?memberInput(one):"":r.target!==null?`<input type="number" min="0" max="${r.target}" step="${digits?btcSaleUnit:"1"}" inputmode="${digits?"decimal":"numeric"}" data-sale-filled="${i}" value="${narrowBtc?"":esc(inputAmount)}" placeholder="${narrowBtc?"0.0001 미만":"0"}"${!priced||detached||e&&r.target===0?" disabled":""} aria-label="${i+1}회 매도 누적 체결 수량 (${unit})">`:"";
  const memberName=m=>{const t=stockNames.titleParts(m.name);return t.tag?[t.tag,[m.account,t.main].filter(Boolean).join(" · ")]:[m.account,m.name];};
  const lines=group&&members.length>1?members.map(m=>`<div class="sale-member-line"><span title="${esc(`${m.account} · ${m.name} (${m.ticker})`)}">${(([b,s])=>`<b>${esc(b)}</b><small>${esc(s)}</small>`)(memberName(m))}</span><span class="purchase-qty">${m.plannedQty===null?"—":`${won.format(m.plannedQty)}주`}</span><div class="purchase-fill">${m.plannedQty!==null?memberInput(m):""}</div></div>`).join(""):"";
  const listed=Array.isArray(sellers)&&sellers.length>0&&holder&&!holder.many&&(!r.recorded||sellers.some(h=>h.key===holder.key));
  const notes=[holder&&!holder.many&&!listed?[holder.account&&holder.name?`${holder.account} · ${holder.name}`:holder.name,holder.ticker&&holder.ticker!==holder.name?holder.ticker:""].filter(Boolean).join(" · "):"",
    detached?"삭제된 계좌의 체결은 유지됩니다.":"",group?r.target===null?"계좌별 보유량 확인 필요":r.target===0?"이번 회차 배정 없음":members.some(m=>m.plannedQty&&!m.valid&&!m.detached)?"실제 종목의 시세·환율·보유 기록을 확인하세요.":""
    :e?onlyCancel?"기준 체결 확인 필요 · 수량 정정 불가":e.plannedQty===null?"실제 ETF 가격·환율·보유량을 확인하세요.":e.capped?"보유량으로 제한":""
    :r.pendingAccount?"계좌의 보유 ETF를 먼저 선택하세요.":r.target===null?"보유량 입력 필요":!r.recorded&&!digits&&p.holdings.length>1?p.holdings.map(h=>`${h.name} ${planQuantity(sharesAt(saleShares(h.shares,p),i,p.stages,digits),p)}`).join(" · "):""].filter(Boolean);
  const disabled=unknownQty||!(detached&&r.done)&&(group?!info.ready:detached||!onlyCancel&&!priced||(e||r.pendingAccount)&&!(r.target>0));
  return `<div class="purchase-row${state?` ${state}`:""}${r.done&&lastDone?" last-done":""}"><label class="check" title="${group?"모든 연결 계좌의 잔량까지 매도 완료":"잔량까지 매도 완료"}"><input type="checkbox" data-stage="${i}"${r.done?" checked":""}${partial?' data-sale-partial="true" aria-checked="mixed"':""}${disabled?" disabled":""} aria-label="${i+1}회 ${group?"전체 계좌 ":""}매도 완료"><span class="purchase-round"><b>${i+1}회</b>${flag?`<small>${esc(flag)}</small>`:""}</span></label>
    <div class="stage-price"><span class="price${priceLabel.length>9?" xlong":priceLabel.length>7?" long":""}">${esc(priceLabel)}</span>${p.currency==="USD"?`<span class="krw">${priced?fxText(price*p.fx):"시세 대기"}</span>`:""}</div>
    <div class="purchase-qty">${unknownQty?"수량 미확인":left?`<small class="qty-left">남은</small>${esc(btcSaleQuantity(r.remaining))}`:shown===null?"—":digits?esc(btcSaleQuantity(shown)):esc(qty(shown))}</div><div class="purchase-fill">${input}</div>
    <div class="status${state?` ${state}`:""}">${r.done?"매도 완료":partial?"부분 체결":due?"도달":"대기"}</div>${notes.length?`<small class="purchase-sub">${esc(notes.join(" · "))}${detached&&r.recorded&&!r.done?` <button type="button" class="text-link" data-sale-cancel="${i}">회차 취소</button>`:""}</small>`:""}${lines}</div>`;
}
// 회차표 이평선 위치(화면 전용): 같은 간격·같은 수량의 회차는 그대로 두고, 지금 시세의 일선·주선·월선 중 시작·종료 기준가 사이에 있는 선을
// 그 선에 처음 닿거나 넘는 회차(하락 계획은 회차 기준가 ≤ 선, 상승은 ≥) 앞에 한 줄로 보인다. 시작·종료 기준선 자체와 60분봉 N선은 빼고,
// 같은 회차 앞의 선은 한 줄에 가까운 순서로 모은다. rows = planSaleRowInfo 목록(체결 회차는 첫 체결 가격). 계산·저장·알림에는 쓰지 않는다.
function planLineMarks(p,rows){
  const q=planQuote(p.ticker,p.currency),a=Number(p.startPrice),b=Number(p.endPrice),out=new Map();
  if(!q||!(a>0)||!(b>0)||a===b)return out;
  const up=b>a,skip=new Set([p.startLabel,p.endLabel].map(movingLineName).filter(Boolean)),digits=quoteDigits(p.ticker,p.currency);
  for(const name of MA_LINES){
    if(movingLineUnit(name)==="선"||skip.has(name))continue;
    const v=priceRound(maValue(q,name),digits),at=v>0&&(up?v>a&&v<b:v<a&&v>b)?rows.find(x=>x.priced&&(up?x.price>=v:x.price<=v)):null;
    if(at){if(!out.has(at.i))out.set(at.i,[]);out.get(at.i).push({name,price:v});}
  }
  for(const list of out.values())list.sort((x,y)=>up?x.price-y.price:y.price-x.price);
  return out;
}
// 선 줄의 done은 바로 다음 회차의 완료 상태. 접혀도 남기는 마지막 완료 회차 바로 위 선 줄은 last-done으로 함께 남긴다.
const planLineMark = (p,list,done,lastDone=false) => `<div class="sale-line-mark${done?" done":""}${done&&lastDone?" last-done":""}" role="note" aria-label="${esc(list.map(m=>`${movingLineText(m.name)} ${planRowPrice(m.price,p)}`).join(", "))} 위치">${list.map(m=>`<span><b>${esc(movingLineText(m.name))}</b>${esc(planRowPrice(m.price,p))}</span>`).join("")}</div>`;
function planSaleAccountView(p){
  if(isBitcoinTicker(p.ticker))return "";
  const schedule=planLinkedSaleSchedule(p),summary=allocationSummary(planSaleAssets(),typeof assetStore==="object"?assetStore.prices:null);
  if(schedule){
    const rows=schedule.rows.filter(r=>r.held!==0||r.sold),known=rows.every(r=>r.held!==null),total=rows.reduce((n,r)=>n+(r.held||0),0);
    // 보유 평가액·비중은 매수 목록과 같은 자산현황 기준. 남은 매도 주수·우선순위·체결의 계산과 기록에는 반영하지 않는다.
    const infos=new Map(rows.map(r=>[r.targetId,allocationHoldingInfo(allocItemById(planSaleAssets(),r.targetId),summary)])),valuation=allocationHoldingTotal(infos.values(),summary);
    return `<section class="card panel sale-account sale-linked"><div class="sale-linked-heading"><h2>연결된 전체 보유 종목</h2><strong>${valuation.valueText}</strong></div><div class="sale-linked-overview"><p class="hint sale-linked-summary">전체 계좌 ${rows.length}개 항목 · 현재 ${valuation.pctText} · ${known?`${won.format(total)}주 보유`:"보유량 확인 필요"}${valuation.pendingCount?` · 평가 대기 ${valuation.pendingCount}개`:""}</p>${allocLink.holdingsProfitLine(rows.map(r=>allocItemById(planSaleAssets(),r.targetId)),summary.fx)}</div><p class="hint sale-linked-policy">매도 우선순위 · 위에서부터 한 계좌씩 매도합니다.</p><div class="sale-linked-holdings" aria-label="매도 우선순위">${rows.map((r,j)=>{
      const it=allocItemById(planSaleAssets(),r.targetId),info=infos.get(r.targetId),path=[r.account,it.section,r.ticker].filter(Boolean).map(esc).join(" · "),remaining=r.quota===null?"계획 계산 대기":`계획 ${won.format(Math.max(0,r.quota-r.sold))}주`;
      return `<div class="sale-linked-holding" data-sale-priority-row="${esc(r.targetId)}"><span class="sale-priority-rank" aria-label="${j+1}순위">${j+1}</span><div class="sale-holding-details"><div class="sale-holding-title"><strong>${esc(r.name)}</strong>${j===0?'<span class="sale-holding-tag">매도 우선</span>':""}</div><small class="sale-holding-meta">${path} · <span title="남은 매도 계획">${remaining}</span></small><div class="sale-holding-stats"><small class="sale-holding-quantity">${info.quantityText}${info.pending?` · ${info.pending}`:""}</small><span class="sale-holding-value"><strong>${info.valueText}</strong><small>${info.pctText}</small></span></div>${allocLink.holdingProfitLine(it,summary.fx)}</div><div class="sale-priority-controls"><button class="btn sale-priority-move" type="button" data-sale-priority="${esc(r.targetId)}" data-sale-direction="-1"${j===0?" disabled":""} aria-label="${esc(r.account)} ${esc(r.name)} 매도 우선순위 올리기">↑</button><button class="btn sale-priority-move" type="button" data-sale-priority="${esc(r.targetId)}" data-sale-direction="1"${j===rows.length-1?" disabled":""} aria-label="${esc(r.account)} ${esc(r.name)} 매도 우선순위 내리기">↓</button></div></div>`;
    }).join("")||'<p class="hint">등록된 종목의 보유량이 0입니다.</p>'}</div></section>`;
  }
  const items=planSaleItems(),found=items.find(x=>x.it.id===p.sellTargetId),gid=found?.g.id||p.sellAccountId||"",groups=(planSaleAssets()?.groups||[]).filter(g=>items.some(x=>x.g.id===g.id));
  const choices=items.filter(x=>x.g.id===gid),info=found?`${found.g.name} › ${found.it.name} · 코드 ${assetTradeTicker(found.it)}${finite(found.it.shares)!==null?` · 보유 ${won.format(found.it.shares)}주`:" · 금액으로 보유 관리"}`:p.sellTargetId?"연결한 보유 종목이 없어졌습니다. 계좌·종목을 다시 고르세요.":gid?"이 계좌에서 실제 매도할 보유 ETF를 고르세요.":"ISA·연저펀 등 보유 계좌를 고르면 실제 ETF 코드와 회차별 매도 주수를 연결합니다.";
  const valuation=found?allocationHoldingInfo(found.it,summary):null;
  return `<section class="card panel sale-account"><h2>실제 매도 계좌 · ETF</h2><div class="sale-account-fields"><label class="field"><span>매도할 계좌·그룹</span><select id="saleAccount"><option value="">${esc(p.ticker)} 직접 매도</option>${groups.map(g=>`<option value="${esc(g.id)}"${g.id===gid?" selected":""}>${esc(g.name)}</option>`).join("")}</select></label>${gid?`<label class="field"><span>계좌에 보유한 ETF</span><select id="saleHolding"><option value="">보유 ETF 선택</option>${choices.map(({it})=>`<option value="${esc(it.id)}"${it.id===p.sellTargetId?" selected":""}>${esc(it.name)} · ${esc(assetTradeTicker(it))}${finite(it.shares)!==null?` · ${won.format(it.shares)}주 보유`:""}</option>`).join("")}</select></label>`:""}</div><p class="hint">${esc(info)}</p>${valuation?`<p class="hint sale-account-valuation">평가액 ${valuation.valueText} · 전체 자산의 ${valuation.pctText}${valuation.pending?` · ${valuation.pending}`:""}</p>`:""}<p class="hint">${esc(p.ticker)} 현재가 × 기준 주수${p.currency==="USD"?" × 환율":""} ÷ 실제 ETF 현재가로 정수 주수를 내림합니다. 기준 현재가가 없으면 회차 기준가를 사용합니다. 체결한 회차는 당시 계좌·ETF·수량을 유지합니다.${!groups.length?' <a href="assets.html#alloc">자산 배분에서 보유 계좌와 종목 코드를 등록하세요.</a>':""}</p></section>`;
}
// 전액매도 시점 표식: 종료 기준선 없이 하락률로 만든 계획(planEndPct)에만 계획 진행 카드의 다음 회차 줄 아래에 재매수 '손절 도달 기준'과 같은 한 줄로 보인다.
// 현재가가 시작 기준가 이하이면 전액매도 시점, 종료가 이하이면 하락 끝 도달. 현재가(통화가 맞는 계획 종목 시세)만 쓰며 시세가 없거나 지난 시세·조회 실패이면 판단하지 않는다.
// 휴대폰 알림은 첫 매도(1회)·회차 알림을 그대로 쓴다. 화면을 그려도 어떤 값도 저장하지 않는다.
function planFullSellState(p,planStatus){
  const pct=planEndPct(p);if(pct===null)return null;
  const start=Number(p.startPrice)>0?Number(p.startPrice):null,end=Number(p.endPrice)>0?Number(p.endPrice):null,px=planQuote(p.ticker,p.currency),cur=Number(px?.close)>0?Number(px.close):null,old=!!px&&(px.stale||priceOld(px));
  const finished=p.checked.length>0&&p.checked.every(Boolean),ok=start!==null&&end!==null&&cur!==null&&!old&&!finished,bottom=ok&&cur<=end,due=ok&&cur<=start;
  return {pct,start,end,due,
    label:start===null||end===null?"기준가 대기":finished?(isBitcoinTicker(p.ticker)&&planStatus==="계획 매도 완료"?planStatus:"전액매도 완료"):cur===null?"시세 대기":old?"지난 시세":bottom?"하락 끝 도달":due?"전액매도 시점":"대기"};
}
function planFullSellMark(p,status){
  const f=planFullSellState(p,status);if(!f)return "";
  const P=v=>v===null?"—":priceText(v,p.currency),hit=f.due;
  return `<div class="cut-milestones full-sell-mark" id="fullSellMark"><dl><div${hit?' class="due"':""}><dt>전액 매도<small>100%</small></dt><dd><strong>${f.end===null?"기준가 대기":`−${decimal.format(f.pct)}% · ${P(f.end)}`}</strong><small>시작 ${P(f.start)} · ${esc(p.stages)}회 분할 · <span class="full-sell-state${hit?" due":""}">${esc(f.label)}</span></small></dd></div></dl></div>`;
}
// sellPriority는 사용자가 순서를 바꿀 때만 저장한다. 계좌 이름·종목 코드가 같아도 자산 id로 구분하며 조회·체결에는 순서 필드를 만들지 않는다.
function movePlanSalePriority(p,targetId,direction,redraw=renderPlans){
  if(![-1,1].includes(direction))return;
  const schedule=planLinkedSaleSchedule(p);if(!schedule)return;
  const visible=schedule.rows.filter(r=>r.held!==0||r.sold),i=visible.findIndex(r=>r.targetId===targetId),next=visible[i+direction];
  if(i<0||!next)return;
  const ids=schedule.rows.map(r=>r.targetId),a=ids.indexOf(targetId),b=ids.indexOf(next.targetId);
  [ids[a],ids[b]]=[ids[b],ids[a]];p.sellPriority=ids;save();redraw();
}
function bindSalePriority(p){
  $$("#planMain [data-sale-priority]").forEach(el=>el.onclick=()=>{
    movePlanSalePriority(p,el.dataset.salePriority,Number(el.dataset.saleDirection));
    const buttons=[...$$("#planMain [data-sale-priority]")].filter(b=>b.dataset.salePriority===el.dataset.salePriority);
    (buttons.find(b=>!b.disabled&&b.dataset.saleDirection===el.dataset.saleDirection)||buttons.find(b=>!b.disabled))?.focus({preventScroll:true});
  });
}
// sellAccountId·sellTargetId는 계좌/ETF 선택 때만 저장. 변경은 새 회차에만 적용(execution이 있는 회차는 고정).
function bindSaleAccount(p){
  const select=$("saleAccount");if(!select)return;
  select.onchange=()=>{const gid=select.value;if(!gid){delete p.sellAccountId;delete p.sellTargetId;}else{p.sellAccountId=gid;const items=planSaleItems().filter(x=>x.g.id===gid),matches=items.filter(x=>linkTicker(x.it.ticker)===linkTicker(p.ticker)||linkTicker(assetTradeTicker(x.it))===linkTicker(p.ticker));const chosen=matches.length===1?matches[0]:items.length===1?items[0]:null;if(chosen)p.sellTargetId=chosen.it.id;else delete p.sellTargetId;}save();renderPlans();};
  const holding=$("saleHolding");if(holding)holding.onchange=()=>{const found=planSaleItems().find(x=>x.it.id===holding.value&&x.g.id===(p.sellAccountId||planSaleItems().find(x=>x.it.id===p.sellTargetId)?.g.id));if(found)p.sellTargetId=found.it.id;else delete p.sellTargetId;save();renderPlans();};
}
// 모바일 표 이름 말줄임: CSS 말줄임은 잘린 뒤 남는 여백이 '…' 오른쪽에 생겨 끝이 안 맞는다. 칸에 들어가는 만큼 글자를 잘라 '…'를 붙여
// 오른쪽 끝(수량·'매도량')에 붙인다. 같은 폭은 한 번만 계산. CSS text-overflow는 예비로 둔다.
function fitNames(){
  const range=document.createRange();
  for(const sel of [".one-sub",".m-head b"]){
    const els=[...$$(`#planMain ${sel}`)], memo=new Map();
    els.forEach(e=>e.textContent=e.dataset.full??=e.textContent);
    els.map(e=>[e,e.getBoundingClientRect().width,e.scrollWidth>e.clientWidth]).forEach(([e,box,over])=>{
      if(!box||!over) return;
      const key=Math.round(box*10);
      if(!memo.has(key)){
        const full=e.dataset.full, cut=m=>full.slice(0,m).trimEnd()+"…", fits=t=>{e.textContent=t;range.selectNodeContents(e);return range.getBoundingClientRect().width<=box-.5;};
        let lo=0,hi=full.length-1; while(lo<hi){const m=(lo+hi+1)>>1; if(fits(cut(m)))lo=m; else hi=m-1;}
        memo.set(key,cut(lo));
      }
      e.textContent=memo.get(key);
    });
  }
}
addEventListener("resize",fitNames);
// 화면 제목·목록 카드·이름 창에 보일 종목 이름: 계획 이름이 연결 종목 이름 중 하나이면(자산 배분에서 종목을 골라 채운 이름) 매도 우선순위 맨 위 종목(보유 목록의 '매도 우선')의 이름을 따른다.
// 분할매수 leadName과 같은 규칙. 직접 쓴 계획 이름은 그대로(stockNames.planName)이며 계획 이름·자산 종목 이름 기록은 바꾸지 않는다.
function planShownName(p){
  const name=stockNames.planName(p),title=String(p?.title||"").trim();
  if(!title||!planLinkedSaleItems(p).some(({it})=>String(it.name||"").trim()===title))return name;
  return String(planLinkedSaleSchedule(p)?.rows.find(r=>r.held!==0||r.sold)?.name||"").trim()||name;
}
// 저장된 계획 카드: 카드 이름(cardName)을 굵게, 없으면 종목명(planShownName: 계획 이름 → 같은 코드의 종목 이름 → 종목 코드). PC에서만 아래 작게 종목 코드.
// 모바일은 이름을 두 줄까지 보이고 아래 줄을 숨기되, 카드 이름 없이 같은 이름이 다른 코드에도 있으면 그 카드만 코드 줄을 보인다(.show-code). 저장된 cardName·title·ticker는 바꾸지 않는다.
// 카드 이름은 이름만 고치는 작은 창(nameDialog)으로도 바꾼다: 터치는 카드를 0.5초 누르고 있으면(손 떼기 전에) 열리고, 마우스(PC)는 카드 오른쪽 아래 연필(.plan-rename).
// 수정 창의 카드 이름 칸과 같은 값(비우면 cardName을 지워 종목명으로). 카드가 button이라 연필은 바깥(.plan-cell)에 둔다.
// 모바일 카드 한 줄·'회' 숨김. 상태는 실제 체결/완료 수로: 시작 전 → 진행 중 → 전량(비중<100이면 계획) 매도 완료.
// 옛 currentPrice·started·asOf·basisPrice는 값만 보존하며 계산·새 계획·수정 창에 쓰지 않는다.
// 완료 회차는 기본 접기하되 표 순서의 마지막 완료 1개(last-done)는 남긴다. 마지막 완료는 그릴 때마다 고르고, 계획별 펼침 상태도 거래 기록·동기화에는 저장하지 않는다.
// 완료 회차만 기기 화면 설정으로 저장한다.
const openCompletedSales=new WeakSet();
const saleFoldPrefix="sale.completed.", saleLegacyFoldPrefix="sale.legacy-completed.";
function saleLegacyFoldId(p){
  // 옛 백업의 ID 없는 카드에는 순번 대신 화면용 ID를 만든다. 실제 코드·제목·매매값은 기기 설정에 쓰지 않는다.
  const identity=JSON.stringify([typeof p.id==="string"?p.id.trim():"",planCardTicker(p),p.currency||"",p.title||""]);
  let a=0x811c9dc5,b=0x9e3779b9;
  for(let i=0;i<identity.length;i++){
    const c=identity.charCodeAt(i);
    a=Math.imul(a^c,0x01000193);b=Math.imul(b^c,0x5bd1e995);b^=b>>>13;
  }
  return (a>>>0).toString(36)+"-"+(b>>>0).toString(36);
}
function saleFoldKeys(plans){
  const ids=new Map(),candidates=new Map(),counts=new Map();
  for(const p of plans)if(typeof p.id==="string"&&p.id.trim())ids.set(p.id,(ids.get(p.id)||0)+1);
  for(const p of plans){
    const key=ids.get(p.id)===1?saleFoldPrefix+uiFolds.id(p.id):saleLegacyFoldPrefix+saleLegacyFoldId(p);
    candidates.set(p,key);counts.set(key,(counts.get(key)||0)+1);
  }
  // 같은 근거를 가진 카드는 순서·삭제에 따라 상태가 옮겨 가지 않게 현재 화면에서만 객체별로 유지한다.
  return new Map([...candidates].filter(([,key])=>counts.get(key)===1));
}
function pruneSaleFolds(){
  if(typeof uiFolds!=="object"||typeof sync==="object"&&sync.localFailed)return;
  const saved=typeof plannerFoldSnapshot==="function"?plannerFoldSnapshot():state;
  if(!saved)return;
  const keys=[...saleFoldKeys(Array.isArray(saved.plans)?saved.plans:[]).values()];
  for(const prefix of [saleFoldPrefix,saleLegacyFoldPrefix])uiFolds.prune(prefix,keys.filter(key=>key.startsWith(prefix)));
}
// 계획 진행 카드: 분할매수 진행 카드(purchases.js statusCard, CSS purchases.css .buy-track)와 같은 띠·양 끝·가운데 구성. 띠는 회차마다 한 칸이며 오른쪽이 1회다(CSS row-reverse).
// 매도라 처음에는 모든 칸이 가득 차 있고(남은 매도 초록) 매도 완료 회차는 오른쪽부터 빈 칸, 부분 체결은 남은 비율만큼만 채운다(도달·부분 주황, 다음 파랑).
// 도달은 회차표와 같은 기준(planStageDue)이다.
// 다음 = 회차표 순서로 첫 미완료·미도달 회차이고 현재가 이름표를 그 칸 앞에 둔다. 다음 회차가 없으면 현재가가 지난 기준가 회차 수만큼 뒤에 둔다.
// 오른쪽 끝은 첫 매도 기준가(카드에서 바로 수정)·시작선, 왼쪽 끝은 마지막 매도 기준가·종료선, 달러 계획은 원화 환산. 하락률 계획은 다음 회차 줄 아래 전액 매도 표식(planFullSellMark), 맨 아래 줄은 환율 수정과 첫 매도 알림.
// 계산 요약 카드는 두지 않는다(회차별 가격·수량은 아래 회차표, 매도 비중은 제목 아래 시세 줄). 화면 표시만 하며 기록에 필드를 만들지 않는다.
// 카드의 가격(현재가 이름표·왼쪽 끝·다음 회차)은 회차표와 같은 planRowPrice(비트코인 달러는 센트 없이)로 보인다. 첫 매도 기준가 입력칸은 저장값 그대로.
function planTrackCard(p,{status,value,valueTitle,startText,fxAuto,px,label}){
  const now=Number(px?.close)>0?Number(px.close):null,up=Number(p.endPrice)>Number(p.startPrice),usd=p.currency==="USD",done=p.checked.filter(Boolean).length,pt=v=>planRowPrice(v,p);
  const rows=Array.from({length:p.stages},(_,i)=>{const r=planQuantityProgress(p,i);return {i,r,price:r.trade.price>0?r.trade.price:null};});
  const due=x=>planStageDue(p,x.r,now);
  const next=now===null?null:rows.find(x=>!x.r.done&&x.price!==null&&!due(x))||null,priced=rows.some(x=>x.price!==null);
  const at=now===null||!priced?-1:next?next.i:rows.filter(x=>x.price!==null&&(up?x.price<=now:x.price>=now)).length;
  const nowTag=at<0?"":`<em class="buy-track-now ${at/rows.length<.18?"right":at/rows.length>.82?"left":"mid"}"><span>현재 <b>${pt(now)}</b></span></em>`;
  const left=x=>x.r.target>0&&x.r.remaining!==null?Math.round(x.r.remaining/x.r.target*100):50; // 부분 체결 칸에 남은 매도 비율만큼 채움
  const cell=x=>x.r.done?'<i class="sold"></i>':x.r.recorded?`<i class="partial" style="--left:${left(x)}%"></i>`:due(x)?'<i class="due"></i>':x===next?'<i class="next"></i>':'<i class="hold"></i>';
  const dueRows=rows.filter(x=>!x.r.recorded&&due(x)),partialRows=rows.filter(x=>x.r.recorded&&!x.r.done),qtyOf=(n,r)=>r.execution?`${won.format(n)}주`:planQuantity(Number(Math.max(0,n).toFixed(8)),p);
  const lineName=(name,fallback)=>movingLineName(name)?movingLineText(name):fallback,krw=v=>usd?`<small>${v>0?fxText(v*p.fx):"시세 대기"}</small>`:"";
  const startEdit=`<label class="metric-edit" title="첫 매도 기준가 — 눌러서 수정">${usd&&p.startPrice>0?"$":""}<input id="startPrice" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" placeholder="대기" value="${esc(moneyInputText(startText))}" aria-label="첫 매도 기준가">${usd||!(p.startPrice>0)?"":"원"}${PENCIL}</label>`;
  const ends=[`<div class="buy-track-end"><b>${p.endPrice>0?pt(p.endPrice):"—"}</b><small>${esc(lineName(p.endLabel,planEndPct(p)?pctEndLabel(planEndPct(p)):"마지막 매도"))}</small>${krw(p.endPrice)}</div>`,
    `<div class="buy-track-end r"><b>${startEdit}</b><small>${esc(lineName(p.startLabel,"첫 매도"))}</small>${krw(p.startPrice)}</div>`];
  const chips=`<span class="buy-track-chip${{"전량 매도 완료":" done","계획 매도 완료":" done","기준가 대기":" muted"}[status]||""}">${esc(status)}</span>${dueRows.length?`<span class="buy-track-chip warn">도달 ${dueRows.length}회</span>`:""}${partialRows.length?`<span class="buy-track-chip warn">부분 체결 ${partialRows.length}회</span>`:""}`;
  const main=`<div class="buy-track-main"><div class="buy-track-chips">${chips}</div><div class="buy-track-count"><b>${done}</b><span>/ ${esc(p.stages)}회</span></div></div>`;
  const notes=partialRows.length===1?(x=>[`${x.i+1}회 부분 체결 · ${x.r.target!==null&&x.r.remaining!==null?`${qtyOf(x.r.amount,x.r)} 매도, ${qtyOf(x.r.remaining,x.r)} 남음`:"남은 수량은 아래 회차표에서 확인하세요"}`])(partialRows[0]):partialRows.length?[`부분 체결 ${partialRows.length}회 · 아래 회차표에서 남은 수량을 확인하세요`]:[];
  const gap=next?(next.price/now-1)*100:null,gapText=gap===null?"":`${gap>0?"+":""}${new Intl.NumberFormat("ko-KR",{maximumFractionDigits:Math.abs(gap)<1?2:1}).format(gap)}%`;
  const legend=`${done?`<span class="sold">매도 ${done}</span>`:""}${partialRows.length?`<span class="partial">부분 ${partialRows.length}</span>`:""}${dueRows.length?`<span class="due">도달 ${dueRows.length}</span>`:""}${next?`<span class="next">다음 ${next.i+1}회 <b>${pt(next.price)}</b><em class="${gap>0?"up":gap<0?"down":""}">${gapText}</em></span>`:""}`;
  const fx=usd?`<label class="metric-edit fx-edit" title="${esc(fxAuto)}환율 — 눌러서 수정">환율 <input id="planFx" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" aria-label="달러/원 환율" value="${esc(moneyInputText(p.fx))}">${PENCIL}</label>`:"";
  const dense=p.stages>120?" tight":p.stages>60?" dense":"";
  return `<section class="card buy-track sale-track" aria-label="${esc(label)}"><div class="buy-track-cells${at<0?"":" with-now"}${dense}" role="img" aria-label="${esc(p.stages)}회 중 ${done}회 매도 완료${now!==null?`, 현재 ${pt(now)}`:""}">${rows.map(x=>(x.i===at?nowTag:"")+cell(x)).join("")}${at===rows.length?nowTag:""}</div>
    <div class="buy-track-row">${ends[0]}${main}${ends[1]}</div><p class="sale-track-sub"${valueTitle}>${value}</p>${notes.map(t=>`<p class="buy-track-note">${esc(t)}</p>`).join("")}${legend?`<div class="buy-track-legend">${legend}</div>`:""}${planFullSellMark(p,status)}${fx?`<div class="buy-wait-alert sale-track-foot">${fx}</div>`:""}</section>`;
}
function renderPlans(){
  const list=$("planList"), pencil=PENCIL;
  let p=selected();
  if(p&&planSelection?.confirmed&&typeof visitAlertCard==="function"){
    visitAlertCard("plan",planTicker(p.ticker));
    p=selected(); // 읽음 저장이 다른 탭 자료를 합쳤으면 현재 객체로 화면·버튼을 연결한다.
  }
  const plans=state.plans;
  pruneSaleFolds();
  const shownNames=new Map(plans.map(x=>[x,planShownName(x)])), auto=plans.filter(x=>!String(x.cardName||"").trim()).map(x=>({name:shownNames.get(x),code:x.ticker})), clash=stockNames.clashes(auto);
  list.innerHTML=plans.length?plans.map((x,i)=>{const n=x.checked.filter(Boolean).length, sub=String(x.ticker||"").trim(), card=String(x.cardName||"").trim(), main=card||shownNames.get(x), showCode=!card&&sub&&sub!==main&&clash(main), fullDue=planFullSellState(x)?.due===true;
    return `<div class="plan-cell"><button class="plan-item ${x===p?"active":""}${showCode?" show-code":""}" type="button" data-plan="${esc(x.id)}" data-plan-index="${i}" aria-pressed="${x===p}" aria-controls="planMain" title="${esc(main)}${sub&&sub!==main?` (${esc(sub)})`:""} · ${n} / ${esc(x.stages)}회 완료${fullDue?" · 전액매도 시점":""}"><span class="plan-row"><strong>${esc(main)}</strong><span class="plan-count${fullDue?" due":""}">${n}/${esc(x.stages)}<span class="plan-unit">회</span></span></span><span class="plan-title">${sub&&sub!==main?esc(sub):""}</span><span class="plan-bar"><i style="width:${Math.round(n/Math.max(x.stages,1)*100)}%"></i></span></button><button class="plan-rename" type="button" data-rename="${esc(x.id)}" data-rename-index="${i}" aria-label="${esc(main)} 카드 이름 변경" title="카드 이름 변경">${pencil}</button></div>`;}).join(""):"<div class='empty'>계획 없음</div>";
  list.querySelectorAll("[data-plan]").forEach((b,i)=>{const item=plans[b.dataset.planIndex!==undefined?Number(b.dataset.planIndex):i];
    b.onclick=()=>{if(!state.plans.includes(item))return;if(typeof clearPushAlertTarget==="function")clearPushAlertTarget();if(typeof leaveAlertCard==="function")leaveAlertCard("plan");selectPlanCard(item);save();renderPlans();const next=selected(),idx=state.plans.indexOf(next);if(idx>=0)[...list.querySelectorAll("[data-plan]")][idx]?.focus();};
    // 길게 누르기(터치만): 0.5초 또는 안드로이드 길게 누르기 메뉴(contextmenu) 중 먼저 오는 때에 이름 창을 연다. 10px 넘게 움직이면(스크롤) 취소.
    // 창을 연 뒤 손을 뗄 때의 클릭·움직임은 막는다(창 바깥을 누른 것으로 처리되거나 화면이 밀리지 않게).
    let timer=0,opened=false,x=0,y=0; const stop=()=>{clearTimeout(timer);timer=0;}, open=()=>{stop();opened=true;openNameDialog(item);};
    b.ontouchstart=e=>{({clientX:x,clientY:y}=e.touches[0]);opened=false;timer=setTimeout(open,500);};
    b.ontouchmove=e=>{const t=e.touches[0];if(opened){if(e.cancelable)e.preventDefault();}else if(timer&&Math.hypot(t.clientX-x,t.clientY-y)>10)stop();};
    b.ontouchcancel=stop;
    b.ontouchend=e=>{stop();if(opened){opened=false;e.preventDefault();}};
    b.oncontextmenu=e=>{if(timer){e.preventDefault();open();}else if(opened)e.preventDefault();};
  });
  list.querySelectorAll("[data-rename]").forEach((b,i)=>{const item=plans[b.dataset.renameIndex!==undefined?Number(b.dataset.renameIndex):i];b.onclick=()=>openNameDialog(item);});
  if(typeof keepPlanListView==="function")keepPlanListView(list,p?.id||null); // PC 목록 스크롤 위치 유지(core.js)
  const main=$("planMain");
  if(!p){main.innerHTML=`<div class='card empty'><h2>${plans.length?"목록에서 분할매도 계획을 선택하세요":"분할매도 계획을 추가하세요"}</h2></div>`;return;}
  const done=p.checked.filter(Boolean).length, shares=p.holdings.reduce((s,h)=>s+Number(h.shares||0),0), ready=stagePrice(p,0)!=null;
  const completedKey=typeof uiFolds==="object"?saleFoldKeys(plans).get(p):null;
  const completedOpen=completedKey?uiFolds.get(completedKey,false):openCompletedSales.has(p);
  const linkedSchedule=planLinkedSaleSchedule(p),linkedHeld=linkedSchedule?.rows.reduce((n,r)=>n+(r.held||0),0);
  const left=sharesLeft(p),started=done>0||Object.keys(p.fills||{}).length>0, pct=planSalePct(p);
  const startText=!(p.startPrice>0)?"":p.currency==="USD"&&Number.isInteger(Math.round(p.startPrice*1e6)/1e4)?Number(p.startPrice).toFixed(2):String(p.startPrice); // 달러는 소수 둘째 자리까지면 $80.00처럼
  const saleRows=Array.from({length:p.stages},(_,i)=>planSaleRowInfo(p,i)),lastDone=saleRows.filter(x=>x.r.done).at(-1),sellers=planSaleSellers(saleRows);
  const btcValueOnly=isBitcoinTicker(p.ticker)&&p.valueKrw!=null&&!p.holdings.length;
  const btcEstimate=btcValueOnly&&!saleRows.some(x=>x.r.execution||x.r.pendingAccount)?btcValueSaleSats(p,planSaleRate(p),100,true):null;
  const btcSold=btcEstimate===null?0:saleRows.reduce((n,x)=>n+btcSatoshis(x.r.amount),0);
  const btcLeft=btcEstimate===null?null:Math.max(0,btcEstimate-btcSold)/1e8;
  const notFullySold=pct<100||linkedHeld>0||isBitcoinTicker(p.ticker)&&(left>0||btcValueOnly&&(btcLeft!==0||!(btcSold>0)));
  const status=done===p.stages?notFullySold?"계획 매도 완료":"전량 매도 완료":started?"진행 중":ready?"시작 전":"기준가 대기";
  const px=planQuote(p.ticker,p.currency); // 시세: 기준일은 제목 위에 작게, 현재 가격은 제목 아래 공통 시세 줄 맨 앞에
  const fxe=planFxQuote(p), fxAuto=fxe&&p.auto?.fx===p.fx&&p.fx===priceRound(fxe.close,2)?`현물 USD/KRW(시세 ${fxe.asOf}${fxe.stale?" · 마지막 조회 실패":""}${priceOld(fxe)?" · 지난 시세":""})로 자동 · `:""; // 달러 계획 환율(prices.js)
  const worth=shares?planWorth(left,px?.close,p.currency,p.fx):null; // 평가액: 남은 수량 × 현재가(× 환율), 수량 없이 평가액만 넣은 계획은 그 값
  const value = linkedSchedule?`${linkedSchedule.rows.filter(r=>r.held||r.sold).length}개 보유 항목 · ${linkedSchedule.rows.some(r=>r.held===null)?"보유량 확인 필요":`현재 ${won.format(linkedHeld)}주 보유`}`:shares ? `${started?`매도 ${planQuantity(Number((shares-left).toFixed(8)),p)} · 남은 ${planQuantity(left,p)}`:`${planQuantity(shares,p)} 보유`}${worth!=null?` · 평가액 ₩${won.format(worth)}만원`:""}` : p.valueKrw!=null?`평가액 ₩${won.format(p.valueKrw)}만원${started&&btcLeft!==null?` · 예상 잔량 ${planQuantity(btcLeft,p)}`:""}`:"보유 수량 미입력";
  const head=stockNames.titleParts(planShownName(p)); // 이름 끝 괄호는 제목 꼬리표로(규칙은 stock-names.js titleParts)
  main.innerHTML=`<div class="heading plan-heading"><div><div class="eyebrow">${esc(p.ticker)}${px?` · ${priceStamp(px)}`:""}</div><div class="title-row"><h1>${esc(head.main)}${head.tag?` <span class="title-tag">${esc(head.tag)}</span>`:""}</h1><button class="btn icon-btn" id="editPlan" type="button" aria-label="계획 수정" title="계획 수정">${pencil}</button></div>${tradeQuoteLine({now:px&&Number(px.close)>0?priceText(Number(px.close),p.currency):"",state:planEndPct(p)?`시작 기준가부터 ${decimal.format(planEndPct(p))}% 하락까지`:`${esc(movingLineText(p.startLabel))} 이탈 후 ${esc(movingLineText(p.endLabel))}까지`,round:`${planEndPct(p)?"보유 전량 ":pct<100?`보유의 ${pct}%를 `:""}${esc(p.stages)}회 분할매도`})}${planLink("line",planTicker(p.ticker))}</div></div>${px?priceWarning(px,esc(p.ticker)):""}
    ${planSaleAccountView(p)}
    ${planTrackCard(p,{status,value:`${!linkedSchedule&&p.sellTargetId?`${esc(p.ticker)} 기준 `:""}${value}`,valueTitle:worth!=null&&!linkedSchedule?` title="${esc(`남은 ${planQuantity(left,p)} × 현재가 ${priceText(Number(px.close),p.currency)}${p.currency==="USD"?` × 환율 ${p.fx}`:""}`)}"`:"",startText,fxAuto,px,label:linkedSchedule?"전체 계좌 계획 진행":p.sellTargetId?"기준 ETF 계획 진행":"계획 진행"})}
    <div class="control-grid"><section class="card panel memo"><div class="memo-head"><h2>메모</h2><span id="memoCount" class="memo-count">${memoCount(p.note)}</span><button class="btn mini" id="saveNote">저장</button></div><textarea id="planNote" maxlength="4000" rows="3" aria-label="메모">${esc(p.note||"")}</textarea></section></div>
    <div class="section-heading"><h2>분할매도 체크</h2>${typeof tradeCardSwitch==="function"?tradeCardSwitch("plan",planTicker(p.ticker),"분할매도"):""}<span>${done} / ${esc(p.stages)}회 완료</span></div><section class="card table-card purchase-table sale-table${completedOpen?"":" hide-completed"} no-alert${isBitcoinTicker(p.ticker)?" btc":""}" id="saleTable">${planSellerHead(sellers,p)}<div class="purchase-table-head"><span>회차</span><span>기준가</span>${isBitcoinTicker(p.ticker)?`<span>매도 / 체결 <small>BTC${saleRows.some(x=>x.r.execution)?"·주":""}</small></span>`:"<span>매도</span><span>체결</span>"}<span>상태</span></div>${done?`<button class="completed-fold-bar" id="toggleCompletedSales" type="button" aria-expanded="${completedOpen}" aria-controls="saleRows"><span>매도 완료 <b>${done}회</b></span><span class="completed-fold-action" data-completed-action>${completedOpen?"접기":"펼치기"}</span></button>`:""}<div id="saleRows">${(marks=>saleRows.map(x=>(marks.has(x.i)?planLineMark(p,marks.get(x.i),x.r.done,x===lastDone):"")+planSaleRow(p,x.i,sellers,x,x===lastDone)).join(""))(planLineMarks(p,saleRows))}</div>${done===p.stages?'<div class="completed-fold-empty">모든 회차의 매도가 완료되었습니다.</div>':""}</section>`;
  const completedToggle=$("toggleCompletedSales");
  let visibleCompleted=completedOpen;
  if(completedToggle)completedToggle.onclick=()=>{
    const open=visibleCompleted=!visibleCompleted;if(completedKey)uiFolds.set(completedKey,open);
    if(open)openCompletedSales.add(p);else openCompletedSales.delete(p);
    $("saleTable").classList.toggle("hide-completed",!open);completedToggle.setAttribute("aria-expanded",String(open));completedToggle.querySelector("[data-completed-action]").textContent=open?"접기":"펼치기";
  };
  // 첫 매도 기준가·달러 환율은 수정 창과 같은 필드. 카드에서 Enter/blur 저장·Esc 취소; 0 이하·빈 값은 원복, 폭은 글자 수.
  bindSaleAccount(p);
  bindSalePriority(p);
  const inlineEdit=(id,text,key)=>{const el=$(id);if(!el)return;moneyInputValidate(el);const fit=()=>el.style.width=`${Math.max(3,el.value.length-(el.value.split(".").length-1)*.6)+.4}ch`; fit(); el.oninput=fit;
    el.onkeydown=e=>{if(e.key==="Enter")el.blur();if(e.key==="Escape"){el.value=moneyInputText(text);moneyInputValidate(el);fit();el.blur();}};
    onEdit("#"+id,v=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}v=moneyInputNumber(v);if(!(v>0)||v===p[key])return false;if(key==="fx"&&positivePlanFx(v)===null)return false;
      const prior=p[key];p[key]=v;if(key==="fx"&&v!==positivePlanFx(prior))markPlanManualFx(p);if(key==="startPrice"&&planEndPct(p))p.endPrice=pctEndPrice(v,planEndPct(p),p.ticker,p.currency);},renderPlans);};
  inlineEdit("startPrice",startText,"startPrice"); inlineEdit("planFx",String(p.fx),"fx");
  const note=$("planNote"); note.oninput=()=>$("memoCount").textContent=memoCount(note.value); $("saveNote").onclick=()=>{p.note=note.value;save();renderPlans();};
  // 체크는 잔량까지 전량 체결, 입력칸은 누적 실제 체결. 부분 체결은 중간 체크 상태로 표시하며 완료 수에는 넣지 않는다.
  $$("#planMain [data-stage]").forEach(el=>el.onchange=()=>{const i=Number(el.dataset.stage), pid=p.id, key=`sell:${pid}:${i}`;
    if(!el.checked)return recordPlanQuantity(p,i,0);
    const r=planQuantityProgress(p,i);if(r.execution?.group)return recordPlanGroupFill(p,i,new Map(r.execution.rows.map(row=>[row.targetId,row.plannedQty])),true);if(!(r.trade.price>0))return renderPlans();if(r.target>0)return recordPlanQuantity(p,i,r.target);if(r.target===null||r.execution||r.pendingAccount)return renderPlans();
    if(!preparePlanTrade(p,i))return renderPlans();
    const snapshot=JSON.stringify(p);
    planLink("check",{key,ticker:planTicker(p.ticker),trade:{...planTrade(p,i),qty:0,value:null},label:`${p.title} ${i+1}회 매도`,prefer:[`sell:${pid}:`],redraw:renderPlans,
      commit:()=>{if(!livePlanTrade(p,snapshot)||i>=p.checked.length)return false;
        // 새 BTC 0수량 체크와 수량 없이 저장된 옛 체크를 구별한다. 기존 fills 형식을 그대로 사용한다.
        if(isBitcoinTicker(p.ticker)&&!r.recorded){
          const source=planStageProgress(p,i);
          p.fills={...(p.fills||{}),[i]:{plannedQty:0,qty:0,price:r.trade.price,...(source.byValue?{plannedValue:0,value:0}:{})}};
        }
        p.checked[i]=true;save();return key;}});});
  onEdit("#planMain [data-sale-filled]",(v,el)=>{const i=Number(el.dataset.saleFilled),n=String(v).trim()===""?NaN:Number(v),r=planQuantityProgress(p,i);
    if(!r.execution&&isBitcoinTicker(p.ticker)&&r.amount>0&&n>0&&n===btcSaleDisplay(r.amount))return false;
    recordPlanQuantity(p,i,n);return false;});
  $$("#planMain [data-sale-cancel]").forEach(el=>el.onclick=()=>recordPlanQuantity(p,Number(el.dataset.saleCancel),0));
  onEdit("#planMain [data-sale-member]",(v,el)=>{recordPlanGroupFill(p,Number(el.dataset.saleStage),new Map([[el.dataset.saleMember,String(v).trim()===""?NaN:Number(v)]]));return false;});
  $$("#planMain [data-sale-partial]").forEach(el=>{el.indeterminate=true;});
  $("editPlan").onclick=()=>openPlanDialog(p);
  if(typeof bindTradeCardSwitch==="function")bindTradeCardSwitch("plan",planTicker(p.ticker),renderPlans);
  fitNames();
}
const planDialog=$("planDialog"); let editingId=null, editingPlan=null, editingSnap=null, dialogBase={}, dialogPriceEdits=new Set(), planDialogScope="";
const planEditPrices=()=>typeof plannerEditPrices==="function"?plannerEditPrices():priceData;
const samePlanDialogScope=()=>typeof plannerEditScope!=="function"||plannerEditScope()===planDialogScope;
function checkPlanDialogScope(){
  if(samePlanDialogScope())return true;
  alert("연결 설정이 바뀌었습니다. 창을 닫고 다시 열어 주세요.");return false;
}
// 환율 출처: 미편집(""), 직접 입력("manual"), 비워서 현물 선택("spot"). 포커스나 시세의 유무는 출처를 바꾸지 않는다.
let dialogFxSource="", dialogFxSeenSpot=null; // 자동으로 그린 초안은 옛 현물의 근거가 아니다.
function resolvePlanTarget(opened,openedId,snap){
  if(!opened)return null;
  if(state.plans.includes(opened))return opened;
  const matches=planCardMatches(state.plans,opened);
  if(matches.length!==1)return null;
  const candidate=matches[0];
  if(openedId)return planById(state.plans,openedId)===candidate?candidate:null;
  return snap&&JSON.stringify(candidate)===snap?candidate:null;
}
const editingTarget=()=>editingPlan?resolvePlanTarget(editingPlan,editingId,editingSnap):editingId?planById(state.plans,editingId):null;
// 자산 배분의 기준 종목을 코드별로 한 번씩 보여 준다. 추종 ETF는 기준 코드로 고르고 같은 코드의 모든 계좌를 합산한다.
// 창을 열거나 종목을 고르는 동안 원본 자산·계획은 바꾸지 않고, 저장할 때 기존 계획 필드에만 반영한다.
function planAllocOptions(){
  const options=new Map();
  for(const g of planSaleAssets()?.groups||[])for(const it of g.items||[]){
    const ticker=linkTicker(it.ticker||assetTradeTicker(it));if(!purchaseQuoteKind(ticker))continue;
    if(!options.has(ticker))options.set(ticker,{ticker,name:it.name||ticker,accounts:new Set(),groups:[],words:[ticker]});
    const o=options.get(ticker);o.accounts.add(g.id);if(g.name&&!o.groups.includes(g.name))o.groups.push(g.name);o.words.push(it.name,g.name,it.section,it.ticker,it.tradeTicker);
  }
  return [...options.values()];
}
function planAllocLocked(){const p=editingTarget();return !!p&&(p.checked.some(Boolean)||Object.keys(p.fills||{}).length>0);}
// 종목 검색(item-search.js, 분할매수 창과 공통). planPick = 고른 자산 배분 기준 코드(창에서만 사용). 고른 동안 종목 코드 칸은 잠그고 '변경'으로 다시 검색한다.
// 계획을 열 때 종목 코드가 목록에 있으면 고른 상태로 보여 준다. 목록에 없는 종목은 아래 칸에 직접 입력하며, 맞는 종목이 없을 때 검색어를 종목 코드로 넘길 수 있다.
let planPick=null, planPickerUi=null;
function planOptionInfo(o){
  const hold=planLink("holding",o.ticker), amount=!hold?"":hold.shares>0?`보유 ${planReferenceQuantity(hold.shares,o)}`:`평가액 ${decimal.format(hold.value)}만원`;
  return [o.ticker,o.groups.join(", "),o.accounts.size>1?`${o.accounts.size}개 계좌`:"",amount].filter(Boolean).join(" · ");
}
const planPicker=()=>planPickerUi||=itemSearch.create($("planItemSearch"),{id:"plan",label:"planItemLabel",empty:"자산 배분에 불러올 종목이 없습니다. 아래에 직접 입력하세요.",
  rows:()=>{const cur=editingTarget(),planned=new Set(state.plans.filter(p=>cur?p!==cur:p.id!==editingId).map(p=>linkTicker(p.ticker)));return planAllocOptions().map(o=>({id:o.ticker,name:o.name,info:planOptionInfo(o),badge:planned.has(o.ticker)?"계획 있음":"",words:o.words}));},
  current:()=>{
    const o=planPick&&planAllocOptions().find(x=>x.ticker===planPick);if(o)return {name:o.name,info:planOptionInfo(o)};
    const f=$("planForm").elements;return planAllocLocked()?{name:f.title.value||f.ticker.value,info:`${f.ticker.value} · 직접 입력`}:null;
  },
  locked:planAllocLocked,pick:ticker=>fillPlanAllocTicker(ticker),repick:()=>{planPick=null;planLive();},
  manual:{label:q=>`‘${q}’ 종목 코드로 직접 입력`,fill:q=>{const f=$("planForm").elements;f.ticker.value=q;planLive(["start","end"]);f.title.focus();}}});
function renderPlanAllocPicker(locked){
  const options=planAllocOptions();
  if(planPick&&!options.some(o=>o.ticker===planPick))planPick=null;
  planPicker().render();
  $("planAllocPickerHint").textContent=locked?"체결 기록이 있어 종목과 계획 보유량은 유지합니다.":options.length?"자산 배분 종목을 고르면 코드·이름·통화와 연결된 모든 계좌의 보유량을 가져옵니다. 목록에 없는 종목은 아래에 직접 입력하세요.":"자산 배분에 종목과 코드를 등록하면 여기에서 불러올 수 있습니다.";
}
function fillPlanAllocHolding(hold){
  const f=$("planForm").elements;
  if(hold.shares>0)f.shares.value=String(hold.shares);
  else{f.shares.value="";f.valueKrw.dataset.typed=moneyInputText(hold.value);if(!f.valueKrw.readOnly)f.valueKrw.value=moneyInputText(hold.value);}
}
function fillPlanAllocTicker(ticker){
  if(planAllocLocked())return;
  const option=planAllocOptions().find(o=>o.ticker===ticker),hold=option&&planLink("holding",ticker);if(!hold)return;
  const f=$("planForm").elements;planPick=ticker;
  f.ticker.value=ticker;f.title.value=option.name;f.currency.value=purchaseQuoteKind(ticker)==="국내"?"KRW":"USD";
  f.valueKrw.readOnly=false;f.valueKrw.value="";f.valueKrw.dataset.typed="";
  fillPlanAllocHolding(hold);planLive(["start","end"]);
}
// 수정 창 실시간 채우기: 종목 코드·통화·기준선을 바꾸면 그 기준선 이동평균(maValue)으로 기준가를 바로 바꾼다(시세에 없으면 창을 열 때 값).
// 기준선은 숫자 + 일선·주선·개월선(endN·endUnit → "25개월선", 데이터 저장소 수집 스크립트 LABEL_RE와 같은 이름). 기준가는 직접 고칠 수 있다(시세 우선 규칙 그대로).
// 시작 기준선은 '직접'(기본)이 더 있다: 이름만 적고 시작 기준가는 사용자가 정함(시세로 안 채움). 일·주·개월선을 고르면 plans[].startAuto=true(직접이면 delete)로
// 종료 기준가처럼 채운다(prices.js). 옛 기록(startAuto 없음)은 직접.
// 종료 '직접'은 이름·가격을 직접 입력하고 시세로 채우지 않는다. 이동평균 이름은 금지하며 endPct·maKey(endLabel)가 없으면 직접(별도 표식 없음).
// 평가액 칸: 보유 수량이 있으면 보유 수량 × 현재가(× 환율)로 자동(읽기 전용, 저장 안 함), 없으면 직접 입력(valueKrw — 평가액만 있는 계획).
// 자동 여부는 칸 이름 옆 .field-note, 긴 설명은 .dialog-help로 접는다. 제목 연필로 창을 열고 삭제는 창 아래 왼쪽.
const lineOf = (f, k) => `${Math.round(Number(f[k+"N"].value))||""}${f[k+"Unit"].value}`; // k: "start"·"end"
// 시작 기준선 칸: 직접이면 이름 칸, 일·주·개월선이면 숫자 칸(보이는 칸만 필수). 직접으로 바꾸면 이름은 고르던 기준선 이름으로 둔다.
function startMode(f, switched){const auto=!!f.startUnit.value;if(switched&&!auto&&f.startN.value)f.startLabel.value=`${Math.round(Number(f.startN.value))}${f.startUnit.dataset.last||"일선"}`;
  if(switched&&auto&&!f.startLabel.hidden){const m=/^(\d+)/.exec(maKey(f.startLabel.value));if(m)f.startN.value=m[1];}
  if(auto)f.startUnit.dataset.last=f.startUnit.value;f.startLabel.hidden=auto;f.startLabel.required=!auto;f.startN.hidden=!auto;f.startN.required=auto;}
// 직접에서는 남아 있는 하락률 소수가 숨긴 숫자 칸의 정수 검증에 걸리지 않게 비활성화한다.
function endMode(f){const auto=!!f.endUnit.value;f.endLabel.hidden=auto;f.endLabel.required=!auto;f.endN.hidden=!auto;f.endN.required=auto;f.endN.disabled=!auto;}
// 옛 저장값으로 허용한 숫자 문자열은 계획을 수정해 저장할 때만 숫자로 바꾼다.
function positivePlanFx(value){
  const n=typeof value==="number"||typeof value==="string"?Number(value):NaN;
  return n>0&&n<=Number.MAX_SAFE_INTEGER?n:null;
}
const planPriceTime = value => Date.parse(value)||0; // fillMarked와 같은 오래된 시세 판정
function planFxQuote(p,prices=priceData){
  const quote=fxEntry(prices);
  return quote&&positivePlanFx(priceRound(quote.close,2))!==null&&
    planPriceTime(p?.auto?.at)<=planPriceTime(prices?.updatedAt)?quote:null;
}
function markPlanManualFx(p,prices=planEditPrices()){
  const quote=planFxQuote(p,prices);
  if(!quote)return;
  // 방금 본 현물은 값과 함께 기록한다. 같은 스냅샷은 직접 입력을 유지하고,
  // 더 오래된 스냅샷은 다른 자동 기준가를 포함해 기존 시각 보호를 통과하지 못한다.
  p.auto={...p.auto,fx:priceRound(quote.close,2),at:String(prices.updatedAt||"")};
}
function planFxLive(fx,usd,protectValue,{target,prices,marks}){
  $("planFxField").hidden=!usd;
  fx.disabled=!usd;
  const entry=usd?planFxQuote(target,prices):null, spot=priceRound(entry?.close,2), hasSpot=spot!==null;
  const stored=positivePlanFx(target?.fx), mark=positivePlanFx(target?.auto?.fx);
  // 표식 없는 옛 USD 값은 같은 연결에서 현물과 일치함을 본 경우에만 이후 시세를 따른다.
  // 값의 출처만 남기며, 검증 실패가 그린 초안이나 최신 기록과 다른 값은 근거로 쓰지 않는다.
  if(!dialogFxSource&&target?.currency==="USD"&&mark===null){
    if(dialogFxSeenSpot!==stored)dialogFxSeenSpot=null;
    if(hasSpot&&spot===stored)dialogFxSeenSpot=spot;
  }
  const tracked=mark??(dialogFxSeenSpot===stored?dialogFxSeenSpot:null);
  const wantsSpot=dialogFxSource==="spot";
  const useSpot=hasSpot&&(wantsSpot||stored===null||target?.currency==="KRW"||tracked!==null&&tracked!==spot);
  fx.required=usd&&!hasSpot;
  if(usd&&!protectValue&&dialogFxSource!=="manual"){
    const value=moneyInputText(useSpot?spot:wantsSpot?null:stored);
    if(fx.value!==value)fx.value=value;
  }
  const value=moneyInputNumber(fx.value), valid=usd&&moneyInputValidate(fx);
  if(!usd)fx.setCustomValidity("");
  else if(valid&&fx.value!==""&&positivePlanFx(value)===null)fx.setCustomValidity("환율은 저장할 수 있는 범위의 양수로 입력해 주세요.");
  const auto=valid&&hasSpot&&value===spot;
  if(marks&&usd&&hasSpot&&(dialogFxSource==="manual"||useSpot))marks.fx=spot;
  fx.classList.toggle("auto-filled",auto);
  $("planFxAuto").hidden=!auto;
  $("planFxNote").textContent=usd&&!hasSpot?"현물 시세 대기 · 직접 입력":"";
  return value;
}
// 화면 갱신과 제출은 같은 저장 기록·시세로 미편집 기준가를 고른다.
function planAutoPrice(k,label,v,cleared,{target,prices,ticker,currency}){
  const key=k+"Price";
  const same=target&&planTicker(target.ticker)===ticker&&target.currency===currency&&
    (k!=="start"||target.startAuto===true)&&maKey(target[k+"Label"])===maKey(label);
  const fresh=v!=null&&planPriceTime(target?.auto?.at)<=planPriceTime(prices?.updatedAt);
  const useQuote=fresh&&(!same||target.auto?.[key]!==v||target[key]==null||cleared);
  // 같은 자동 표식의 시세로는 저장해 둔 직접값을 덮지 않는다.
  return {same,fresh,useQuote,value:useQuote?v:same?target[key]:dialogBase[k]};
}
function planAutoPriceNote(price,label,v,q,ticker){
  return v!=null&&moneyInputNumber(price.value)===v?`시세 ${Number(q.asOf.slice(5,7))}/${Number(q.asOf.slice(8))} 자동`:
    ticker&&maKey(label)&&v==null?"다음 시세 수집 때 자동":"";
}
// 평가액은 같은 수량·시세·표시 환율로 계산하며 수량 없는 직접 입력은 건드리지 않는다.
function refreshPlanWorth(f,q,currency,fx,held){
  const worth=held?planWorth(Number(f.shares.value),q?.close,currency,fx):null;
  if(held){
    const value=moneyInputText(worth!=null?Math.round(worth*10)/10:null);
    if(f.valueKrw.value!==value)f.valueKrw.value=value;
  }
  $("worthNote").textContent=worth!=null?"보유 수량 × 현재가 자동":"";
}
function refreshOpenPlanQuotes(active=document.activeElement){
  if(!planDialog.open||!samePlanDialogScope())return;
  const target=editingTarget();if(editingPlan&&!target)return;
  const f=$("planForm").elements, currency=f.currency.value, prices=planEditPrices(),ticker=planTicker(f.ticker.value);
  const q=planQuote(ticker,currency,prices),ctx={target,prices,ticker,currency};
  // 직접 입력·포커스는 값 쓰기만 막는다. 자동 표시와 필수 여부는 현재 시세를 따른다.
  if(currency==="USD")planFxLive(f.fx,true,active===f.fx,ctx);
  for(const k of ["start","end"]){
    const unit=f[k+"Unit"].value,key=k+"Price",price=f[key];
    if(!unit||unit==="pct")continue;
    const label=lineOf(f,k),v=q?priceRound(maValue(q,label),quoteDigits(f.ticker.value,currency)):null;
    if(active!==price&&!dialogPriceEdits.has(key)){
      const value=moneyInputText(planAutoPrice(k,label,v,false,ctx).value);
      if(price.value!==value)price.value=value;
      moneyInputValidate(price);
    }
    $(k+"Note").textContent=planAutoPriceNote(price,label,v,q,ticker);
  }
  refreshPlanWorth(f,q,currency,moneyInputNumber(f.fx.value),f.valueKrw.readOnly&&hasPlanShares(f.ticker.value,Number(f.shares.value)));
}
function planLive(fill=[],fxInput=false,submission=null){
  const f=$("planForm").elements, btc=isBitcoinTicker(f.ticker.value), changedCurrency=btc&&f.currency.value!=="USD";
  // 비트코인은 Coinbase 달러 시세만 사용한다. 원화 선택 상태에서 입력해도 조회 전에 USD로 바꾸고, 통화 선택은 고정한다.
  if(btc)f.currency.value="USD";f.currency.disabled=btc;
  if(changedCurrency)fill=["start","end"];
  const scopeOk=!planDialog.open||samePlanDialogScope();
  const quoteContext=submission??(scopeOk?{target:editingTarget(),prices:planEditPrices()}:{target:editingPlan,prices:null});
  const currency=f.currency.value,prices=quoteContext.prices,ticker=planTicker(f.ticker.value),q=planQuote(ticker,currency,prices);
  const protectFx=!submission&&(fxInput||planDialog.open&&document.activeElement===f.fx);
  const fx=planFxLive(f.fx,currency==="USD",protectFx,quoteContext);
  // 종료 '% 하락'(기준선 없음): 시작 기준가는 직접, 종료 기준가는 시작 기준가 × (1 − 하락률)로 자동(읽기 전용), 매도 비중은 100% 고정.
  const pctMode=f.endUnit.value==="pct", endPct=Number(f.endN.value);
  if(pctMode&&f.startUnit.value){f.startUnit.value="";startMode(f,true);}
  f.startUnit.disabled=pctMode;f.endPrice.readOnly=pctMode;
  Object.assign(f.endN,pctMode?{min:"0.1",max:"99.9",step:"any",inputMode:"decimal"}:{min:"1",max:"400",step:"1",inputMode:"numeric"});
  f.endN.setCustomValidity(pctMode&&!(endPct>0&&endPct<100)?"하락률은 0보다 크고 100보다 작게 입력해 주세요.":"");
  f.endLabel.setCustomValidity(!f.endUnit.value&&autoKey(f.endLabel.value)?"이동평균 기준선은 일선·주선·월선에서 고르세요.":"");
  $("endLineName").textContent=pctMode?"종료 하락률 (%) · 기준선 없음":"종료 기준선";
  if(pctMode)f.salePct.value="100";
  for(const k of ["start","end"]){
    const price=f[k+"Price"], note=$(k+"Note");
    price.required=!f[k+"Unit"].value;
    if(k==="end"&&pctMode){const start=moneyInputNumber(f.startPrice.value),v=start>0&&endPct>0&&endPct<100?pctEndPrice(start,endPct,f.ticker.value,currency):null;price.value=moneyInputText(v);note.textContent=v!=null?`시작 기준가 −${decimal.format(endPct)}% 자동`:"";continue;}
    if(price.required){note.textContent="";continue;}
    const label=lineOf(f,k), v=q?priceRound(maValue(q,label),quoteDigits(f.ticker.value,currency)):null;
    const key=k+"Price";
    if(submission){
      if(fill.includes(k))dialogPriceEdits.delete(key);
      const target=submission.target;
      const empty=price.value.trim()==="";
      const cleared=empty&&dialogPriceEdits.has(key);
      const {same,fresh,useQuote,value}=planAutoPrice(k,label,v,cleared,{target,prices,ticker,currency});
      if(fresh&&cleared)dialogPriceEdits.delete(key);
      const typed=dialogPriceEdits.has(key);
      if(!typed)price.value=moneyInputText(value);
      if(fresh&&(useQuote||typed))submission.marks[key]=v;
      else if(same&&!(typed&&empty)&&target.auto?.[key]!=null)submission.inherited[key]=target.auto[key];
    }else if(fill.includes(k)||price.value===""&&v!=null){
      dialogPriceEdits.delete(key);
      price.value=moneyInputText(v??dialogBase[k]);
    }
    note.textContent=planAutoPriceNote(price,label,v,q,ticker);
  }
  const shares=Number(f.shares.value), held=hasPlanShares(f.ticker.value,shares), el=f.valueKrw;
  f.shares.step=btc?"0.00000001":"1";f.shares.inputMode=btc?"decimal":"numeric";
  $("sharesLabel").textContent=btc?"보유 수량 (BTC)":"보유 수량 (주)";
  $("tickerNote").textContent=btc?"달러(USD) 자동":"";
  f.shares.setCustomValidity(f.shares.value!==""&&shares!==0&&!held?btc?"비트코인 수량은 소수점 8자리까지 입력해 주세요.":"보유 수량은 정수로 입력해 주세요.":"");
  if(held!==el.readOnly){if(held)el.dataset.typed=el.value;else el.value=moneyInputText(el.dataset.typed);el.readOnly=held;}
  el.placeholder=held?"시세 대기":"수량 없을 때";
  refreshPlanWorth(f,q,currency,fx,held);
  // 매도 비중: 비우면 100%(전량). 100% 아래면 매도·남길 수량(평가액만 넣은 계획은 매도 금액)을 칸 이름 옆에 보여 준다.
  const pctText=String(f.salePct.value).trim(), pct=pctText===""?100:Number(pctText), pctOk=Number.isInteger(pct)&&pct>=1&&pct<=100, plan={ticker:f.ticker.value,salePct:pct};
  const sale=held&&pctOk?saleShares(shares,plan):null, value=moneyInputNumber(el.value);
  f.salePct.setCustomValidity(!pctOk?"매도 비중은 1~100 사이 정수(%)로 입력해 주세요.":sale===0&&!(btc&&planAllocLocked())?(btc?"매도 수량이 0.0001 BTC 미만입니다.":"매도할 수량이 없습니다. 매도 비중을 올려 주세요."):"");
  $("saleNote").textContent=!pctOk||pct===100?"":sale?`${planQuantity(sale,plan)} 매도 · ${planQuantity(Math.round((shares-sale)*1e8)/1e8,plan)} 남김`:!held&&value>0?`약 ${decimal.format(value*pct/100)}만원 매도`:"";
  // 자산 배분 보유량 가져오기(alloc-link.js holding): 같은 종목 코드 계좌가 모두 수량이면 보유 수량 합, 아니면 평가액 합(만원). 매도 체크가 있으면 계획 기준 보유량이라 바꾸지 않는다.
  for(const name of ["startPrice","endPrice","valueKrw"])if(!f[name].disabled&&!f[name].hidden)moneyInputValidate(f[name]);
  if(fxInput)return; // 환율 입력으로 검색 결과·보유량 버튼을 다시 만들지 않는다.
  const hold=planLink("holding",planTicker(f.ticker.value)), box=$("planAllocHold"), locked=planAllocLocked();
  renderPlanAllocPicker(locked);
  for(const name of ["ticker","shares","stages","salePct"])f[name].readOnly=locked||name==="salePct"&&pctMode||name==="ticker"&&!!planPick;
  box.hidden=!hold;if(!hold)return;
  box.innerHTML=`자산 배분 ${esc(hold.text)} · ${locked?"체결 기록이 있어 계획 보유량은 그대로 둡니다":`<button class="text-link" type="button" id="planAllocFill">보유량 가져오기</button>`}`;
  if(!locked)$("planAllocFill").onclick=()=>{fillPlanAllocHolding(hold);planLive();};
}
$("planForm").addEventListener("input",e=>{if(e.target===planPicker().input)return;const n=e.target.name;if(n==="startUnit")startMode(e.target.form.elements,true);
  if(n==="endUnit")endMode(e.target.form.elements);
  if(n==="startPrice"||n==="endPrice")dialogPriceEdits.add(n);
  if(n==="fx")dialogFxSource=e.target.value.trim()?"manual":"spot";
  planLive(n==="ticker"||n==="currency"?["start","end"]:n==="startN"||n==="startUnit"?["start"]:n==="endN"||n==="endUnit"?["end"]:[],n==="fx");});
// 포커스를 벗어나면 시세 수신과 같은 표시 갱신을 쓰며 검색 결과는 그대로 둔다.
$("planForm").addEventListener("focusout",e=>{
  if(["fx","startPrice","endPrice"].includes(e.target.name))refreshOpenPlanQuotes(e.relatedTarget??null);
});
function openPlanDialog(p){planDialogScope=typeof plannerEditScope==="function"?plannerEditScope():"";editingPlan=p||null;editingId=p?.id||null;editingSnap=p?JSON.stringify(p):null; const form=$("planForm"), f=form.elements;form.reset();planPicker().clear();planPick=p&&planAllocOptions().some(o=>o.ticker===linkTicker(p.ticker))?linkTicker(p.ticker):null;$("dialogTitle").textContent=p?`${p.ticker} 계획 수정`:"새 분할매도 계획";$("deletePlanBtn").classList.toggle("hidden",!p);
  dialogFxSource="";dialogFxSeenSpot=null;f.valueKrw.readOnly=false;f.valueKrw.dataset.typed="";
  if(p){for(const [k,v] of Object.entries({ticker:p.ticker,title:p.title,cardName:p.cardName??"",currency:p.currency,startLabel:p.startLabel,startPrice:p.startPrice??"",endPrice:p.endPrice??"",stages:p.stages,valueKrw:p.valueKrw??"",fx:p.fx})){if(f[k])f[k].value=["fx","startPrice","endPrice","valueKrw"].includes(k)?moneyInputText(v):v;}f.shares.value=p.holdings[0]?.shares||"";f.salePct.value=planSalePct(p);
    const m=/^(\d+)(일선|주선|개월선)$/.exec(maKey(p.endLabel));f.endN.value=m?m[1]:"";f.endUnit.value=m?m[2]:"";if(planEndPct(p)){f.endN.value=planEndPct(p);f.endUnit.value="pct";}else if(!m)f.endLabel.value=p.endLabel??"";
    const s=p.startAuto&&/^(\d+)(일선|주선|개월선)$/.exec(maKey(p.startLabel));if(s){f.startN.value=s[1];f.startUnit.value=s[2];}}
  for(const name of ["fx","startPrice","endPrice","valueKrw"])f[name].value=moneyInputText(f[name].value);
  startMode(f);endMode(f);dialogBase={start:f.startPrice.value,end:f.endPrice.value};dialogPriceEdits.clear();planLive();planDialog.showModal();
  if(!p&&typeof matchMedia==="function"&&matchMedia("(hover:hover) and (pointer:fine)").matches)planPicker().focus();} // 새 계획은 분할매수 창처럼 PC에서만 검색 칸에
$("addPlanBtn").onclick=()=>openPlanDialog();
$("deletePlanBtn").onclick=()=>{
  if(!checkPlanDialogScope())return;
  const p=editingTarget();
  if(!p){if(editingPlan&&typeof alert==="function")alert("동기화에서 분할매도 계획이 바뀌었거나 삭제되어 삭제하지 않았습니다. 창을 닫고 다시 열어 주세요.");return;}
  if(!confirm(`${p.ticker} 계획을 삭제할까요?`)||!checkPlanDialogScope())return;
  state.plans=state.plans.filter(x=>x!==p);selectPlanCard(state.plans[0]||null,false);editingPlan=null;editingId=null;editingSnap=null;save();planDialog.close();render();
};
planDialog.querySelectorAll("[data-close-plan]").forEach(b=>b.onclick=()=>{editingPlan=null;editingId=null;editingSnap=null;planDialog.close();});
const nameDialog=$("nameDialog"); let namingId=null,namingPlan=null,namingSnap=null,namingSave=null; // 카드 이름만 고치는 창(규칙은 renderPlans 위 주석). 분할매수는 저장 콜백으로 자기 계획만 수정하고 비웠을 때 보일 이름(name)을 넘긴다.
function openNameDialog(pid,options=null){const obj=pid&&typeof pid==="object"?pid:null,p=options||obj||planById(state.plans,pid);if(!p||nameDialog.open)return;namingPlan=options?null:p;namingId=obj?obj.id:pid;namingSnap=options?null:JSON.stringify(p);namingSave=typeof options?.onSave==="function"?options.onSave:null;const input=$("nameForm").elements.cardName,shownName=options?String(options.name||"").trim():planShownName(p);$("nameTitle").textContent=`${shownName} 카드 이름`;input.value=p.cardName??"";input.placeholder=shownName;nameDialog.showModal();input.focus();input.select();}
nameDialog.querySelector("[data-close-name]").onclick=()=>{namingPlan=null;namingId=null;namingSnap=null;namingSave=null;nameDialog.close();};
$("nameForm").addEventListener("submit",e=>{
  e.preventDefault();
  const opened=namingPlan,openedId=namingId,openedSnap=namingSnap,v=String(e.target.elements.cardName.value).trim(),commit=namingSave;
  namingPlan=null;namingId=null;namingSnap=null;namingSave=null;nameDialog.close();
  if(commit){commit(v);return;}
  const p=resolvePlanTarget(opened,openedId,openedSnap);
  if(!p){if(opened&&typeof alert==="function")alert("동기화에서 분할매도 계획이 바뀌었거나 삭제되어 이름을 바꾸지 않았습니다. 창을 닫고 다시 열어 주세요.");return;}
  if(v===String(p.cardName||"").trim())return;
  if(v)p.cardName=v;else delete p.cardName;save();renderPlans();
});
// 저장: 종목·자동 기준선·통화를 바꿨거나 새 계획이면 auto를 지금 시세 기준으로 다시 표시한다(창에서 채운 값과 같음 — 창에서 직접 고친 기준가는 그 칸 시세가 다음에 바뀔 때까지 둠).
// 평가액만 넣은 계획은 평가액·종목·통화를 바꿨거나 새 계획일 때만 valueBase를 지금 시세로 다시 둔다(시세가 없으면 delete). 수량을 넣거나 평가액을 비우면 delete.
// 빈 자동 기준가는 저장하지 않고 다음 시세를 기다린다. 이전 auto 표시도 비워 같은 값의 시세가 다시 들어오면 채울 수 있게 한다.
$("planForm").addEventListener("submit",e=>{
  // planLive에서 최신 환율과 필수 상태를 맞춘 뒤 브라우저 검증을 실행한다.
  e.preventDefault();
  if(!checkPlanDialogScope())return;
  const old=editingTarget(),prices=planEditPrices();
  if(editingPlan&&!old){if(typeof alert==="function")alert("동기화에서 분할매도 계획이 바뀌었거나 삭제되어 저장하지 않았습니다. 창을 닫고 다시 열어 주세요.");return;}
  const submission={target:old,prices,marks:{},inherited:{}};
  planLive([],false,submission);if(!e.target.reportValidity())return;
  const f=new FormData(e.target), val=k=>String(f.get(k)||"").trim(), ticker=planTicker(val("ticker")), stages=Math.max(2,Math.min(250,Number(val("stages"))||30));
  const endPct=val("endUnit")==="pct"?Number(val("endN")):null, shares=Number(val("shares")), held=hasPlanShares(ticker,shares), endLabel=endPct?pctEndLabel(endPct):!val("endUnit")?val("endLabel"):lineOf(e.target.elements,"end"), startAuto=!endPct&&!!val("startUnit"), startLabel=startAuto?lineOf(e.target.elements,"start"):val("startLabel"), currency=val("currency")==="KRW"?"KRW":"USD", moved=old&&(old.ticker!==ticker||old.endLabel!==endLabel||old.currency!==currency||!!old.startAuto!==startAuto||startAuto&&old.startLabel!==startLabel);
  const valueKrw=held?null:moneyInputNumber(val("valueKrw")), locked=old&&(old.checked.some(Boolean)||Object.keys(old.fills||{}).length>0);
  if(locked&&(ticker!==old.ticker||currency!==old.currency||stages!==old.stages||shares!==Number(old.holdings[0]?.shares||0)||planSalePct({salePct:Number(val("salePct"))})!==planSalePct(old)||valueKrw!==(old.valueKrw??null))){
    alert("체결 기록이 있어 종목·통화·보유량·분할 횟수·매도 비중은 유지합니다. 체결 수량은 계획 화면에서 수정하세요.");return;
  }
  const rebase=valueKrw!=null&&(!old||old.valueKrw!==valueKrw||old.ticker!==ticker||old.currency!==currency), p=old||defaultPlan(ticker,val("title"),{});
  const priorAuto=p.auto,quote=planFxQuote(old,prices);
  const fx=currency==="USD"?positivePlanFx(moneyInputNumber(val("fx")))
    :positivePlanFx(old?.fx)??priceRound(quote?.close,2)??DEFAULT_PLAN_FX;
  if(fx===null)return;
  Object.assign(p,{ticker,title:val("title"),currency,startLabel,endLabel,startPrice:moneyInputNumber(val("startPrice")),endPrice:moneyInputNumber(val("endPrice")),stages,valueKrw,fx,holdings:locked?old.holdings:held?[{name:val("title"),shares}]:[],checked:Array.from({length:stages},(_,i)=>old?.checked?.[i]===true),note:old?.note||""});const cardName=val("cardName");if(cardName)p.cardName=cardName;else delete p.cardName;const salePct=planSalePct({salePct:Number(val("salePct"))});if(salePct<100)p.salePct=salePct;else delete p.salePct;if(startAuto)p.startAuto=true;else delete p.startAuto;if(endPct)p.endPct=endPct;else delete p.endPct;
  for(const key of ["startPrice","endPrice"])if(val(key)===""){delete p[key];if(p.auto)delete p.auto[key];}
  if(rebase||valueKrw==null){const base=valueKrw==null?null:priceRound(planQuote(ticker,currency,prices)?.close,currency==="KRW"?0:2);if(base)p.valueBase=base;else delete p.valueBase;} // 평가액 기준 가격(규칙은 stageWorth 위 주석)
  if(moved||!old){
    delete p.auto;
    // 기준선과 종목이 바뀌어도 과거 스냅샷을 새 자동 기준으로 삼지 않는다.
    if(planPriceTime(priorAuto?.at)>planPriceTime(prices?.updatedAt)){
      p.auto={at:priorAuto.at,...(currency==="USD"&&positivePlanFx(priorAuto.fx)!==null?{fx:priorAuto.fx}:{})};
    }else{
      const mark={...p,startAuto:false,endLabel:""};if(fillPrices({plans:[mark]},prices))p.auto=mark.auto;
      if(old&&currency==="USD"&&!quote&&positivePlanFx(priorAuto?.fx)!==null)p.auto={at:String(priorAuto.at||""),...p.auto,fx:priorAuto.fx};
    }
    if(Object.keys(submission.inherited).length)p.auto={at:String(priorAuto?.at||""),...p.auto,...submission.inherited};
  }
  // 가격과 표식은 이 제출에서 확인한 같은 시세로 저장한다. 검증 실패의 판단은 남기지 않는다.
  if(Object.keys(submission.marks).length)p.auto={...p.auto,...submission.marks,at:String(prices.updatedAt||"")};
  if(!old)state.plans.push(p);editingPlan=null;editingId=null;editingSnap=null;selectPlanCard(p);save();planDialog.close();render();});
// 자산 페이지에서 계좌·보유량 또는 실제 ETF 시세가 바뀌면 분할매도에도 반영한다. 입력 중에는 다시 그리지 않는다.
if(typeof assetStore==="object"&&typeof assetStore.subscribe==="function")assetStore.subscribe(type=>{
  if(!["change","prices"].includes(type)||state.tab!=="plans")return;
  const active=document.activeElement;if(active&&/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)&&active.type!=="checkbox")return;
  renderPlans();
});
