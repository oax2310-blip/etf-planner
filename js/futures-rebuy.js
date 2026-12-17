// 달러선물 신저점 손절 후 재매수 화면. 계산은 rebuy.js(futureRebuySummary 등), 달러선물 화면은 futures.js.
// 손절·재매수 계산은 rebuy.js에 둔다(비공개 시세 수집 작업도 같은 함수를 사용). 아래 보유 반영은 화면 쪽에서만 하며 계산 함수는 기록만 읽는다.
// 실행 전·진행 중·완료 모두 섹션 전체를 기본으로 펼쳐 두고, 접으면 한 줄로 상태를 보여 준다(futureRebuyFoldLine). 매매 시점(futureCutDue·futureBuyDue)이나
// 보유 미반영·체결 초과 경고가 새로 생기면 펼친다(futureRebuyOpenNow). 펼치기·접기로 고른 상태는 다음에 새 매매 시점·경고가 생길 때까지 유지한다.
// 접힌 줄 전체와 펼친 제목(왼쪽 화살표)을 누르면 펼치고 접는다. 접힌 줄은 '보유·계산 기준'과 같은 details 카드다(배경 있는 button은 삼성 인터넷 다크 색 변환에서 혼자 밝아짐). 화면 상태는 이 기기에서만 기억하고 기록·동기화에는 넣지 않는다. 손절·재매수 알림으로 이동하면 push.js가 펼친다.
let futureRebuyExpanded=true,futureRebuySeen=[],futureRebuyUnlinkedSeen=null;
// 펼친 화면의 '1. 분할 손절'·'2. 반등 단계별 재매수' 표도 그 표의 회차가 매매 시점(futureCutDue·futureBuyDue)일 때만 기본으로 펼친다. 사용자가 기본과 다르게 열거나 접은 상태와
// 표 안에서 체크·입력한 뒤의 열린 상태는 다시 그려도 유지하고(기기 화면 설정, 기록·동기화 안 함), 다른 회차가 새로 매매 시점이 되면 기본으로 돌린다.
const futureTableState={cuts:{open:null,due:""},buys:{open:null,due:""}};
let futureCutsOpen=false,futureBuysOpen=false,futureBuyStagesOpen=false; // 손절 완료·재매수 완료 회차와 '다른 단계' 펼침(기기 화면 설정, 기록·동기화 안 함)
// 화면의 손절 회차 번호: 이어서 새 손절이면 이번 계획의 회차(round), 아니면 k. k − 1은 언제나 cuts 위치(체크·알림 키)다.
const futureCutNo = c => c.round??c.k;
const futureRebuyPauseText = s => rebuyPauseText(s,s.ready?s.cuts:[],futureCutNo);
// 손절 표에 보일 회차: 기준이 갖춰지면(ready) 기록 없는 0계약 회차는 뺀다(ETF rebuyVisibleCuts와 같은 방식). 계산·알림(rebuy.js futureCutPlan,
// trade-alerts.js)은 회차를 그대로 두며, 0계약 회차는 이미 남은 손절(futureCutRest)이 0이라 도달·알림·다음 회차에서 빠진다.
// k는 cuts 위치라 남은 회차의 번호는 그대로이고 기록한 회차는 체결 0계약이어도 보인다. 'N분할'·'1회 계획' 안내는 빼기 전 회차 수(s.cuts.length)다.
function futureCutsShown(cuts,ready){return ready?cuts.filter(c=>c.recorded||c.qty>0):cuts;}
const FUTURE_CUT_AUTO_STEPS = 60; // 손절 분할 횟수 '자동'의 저장 값(최대 분할 횟수). rebuy.js futureCutPlan이 손절 목표 계약 수로 줄인다.
// 손절 시점인 다음 손절 회차(현물 환율 ≤ 회차 환율). 재매수 뒤에도 이어 가며 기준 미입력·현물 환율 없음이면 null.
// 잠금·표시용 현재 환율은 실제 현물 시세가 없으면 옛 자동 선물값을 다시 쓰지 않는다.
function futureRebuySpotNow(r,prices){
  if(prices)return Number(futureSignalPrice(prices))||0;
  const saved=Number(r.currentPrice)||0;
  return saved>0&&saved!==Number(r.auto?.currentPrice)?saved:0;
}
function futureCutDue(s,cur){const c=s.ready?s.cuts.find(x=>futureCutRest(x)>0):null;return c&&cur>0&&cur<=c.price?c:null;}
const futureRebuyPriceStop=()=>rebuyStopHistory(null,typeof priceData==="undefined"?null:priceData).future;
// 재매수 시점인 첫 재매수 회차(직접 분할의 방향·중지 판정을 포함).
function futureBuyDue(s,cur){return s.tranches.find(y=>futureRebuyReached(y,cur))||null;}
// 섹션을 지금 펼칠지(keys: 지금의 매매 시점 회차·경고 키). 앞 화면에 없던 키가 생기면 접어 둔 상태보다 우선해 펼친다.
function futureRebuyFoldGet(key,fallback){
  return typeof uiFolds==="object"?uiFolds.get("future.rebuy."+key,fallback):fallback;
}
function futureRebuyFoldSet(key,value){
  if(typeof uiFolds==="object")uiFolds.set("future.rebuy."+key,value);
  return value;
}
function setFutureRebuyExpanded(open){futureRebuyExpanded=futureRebuyFoldSet("expanded",open);}
function futureRebuySeenKeys(){
  try{
    const keys=JSON.parse(futureRebuyFoldGet("seen",""));
    if(Array.isArray(keys)&&keys.length<=6&&keys.every(k=>typeof k==="string"&&/^(?:cut:[1-9]\d*|buy:\d+:\d+|unlinked-cut|unlinked-buy|over|range)$/.test(k)))return keys;
  }catch{}
  return futureRebuySeen;
}
function setFutureRebuySeen(keys){
  futureRebuySeen=keys;futureRebuyFoldSet("seen",JSON.stringify(keys));
}
function futureRebuyOpenNow(keys,unlinked=null){
  futureRebuyExpanded=futureRebuyFoldGet("expanded",futureRebuyExpanded);
  const seen=futureRebuySeenKeys();
  // 같은 미반영 경고의 계약 수가 달라지는 것은 현재 페이지에서만 알아차린다.
  // 새 페이지에는 데이터 수량이 아닌 경고 종류만 남겨, 같은 경고로 다시 펼쳐지지 않게 한다.
  const changedWarning=unlinked&&futureRebuyUnlinkedSeen&&["cuts","buys"].some(k=>unlinked[k]>0&&futureRebuyUnlinkedSeen[k]>0&&unlinked[k]!==futureRebuyUnlinkedSeen[k]);
  futureRebuyUnlinkedSeen=unlinked;
  if(!futureRebuyExpanded&&(changedWarning||keys.some(k=>!seen.includes(k))))setFutureRebuyExpanded(true);
  if(keys.join()!==seen.join())setFutureRebuySeen(keys);
  else futureRebuySeen=keys;
  return futureRebuyExpanded;
}
// kind 표를 지금 펼칠지(key: 매매 시점 회차, 없으면 ""). 사용자가 고른 상태만 새 회차까지 유지한다.
function setFutureTableOpen(kind,open){
  futureTableState[kind].open=open;futureRebuyFoldSet(kind+".open",open??"auto");
}
function futureTableOpen(kind,key){
  const t=futureTableState[kind],open=futureRebuyFoldGet(kind+".open",t.open);
  t.open=typeof open==="boolean"?open:null;
  t.due=futureRebuyFoldGet(kind+".due",t.due);
  if(key!==t.due){
    if(key)setFutureTableOpen(kind,null);
    t.due=futureRebuyFoldSet(kind+".due",key);
  }
  return t.open??!!key;
}
function bindFutureTable(kind,box,key){
  const t=futureTableState[kind];
  let shown=t.open??!!key;
  box.ontoggle=()=>{
    if(box.isConnected===false||box.open===shown)return; // 새로 그린 open 속성의 초기 toggle은 사용자 입력이 아니다.
    shown=box.open;setFutureTableOpen(kind,shown);
  };
  if(typeof uiFolds==="object")uiFolds.clickSummary(box,box.ontoggle);
  box.addEventListener("change",()=>{setFutureTableOpen(kind,true);},true); // 다시 그리기보다 먼저 저장한다.
}

// 손절·재매수 체크는 보유 월물·누적 정산손익에 반영한다(분할매수 체크의 월물 편입과 같은 방식).
// 손절: 판 계약 수 이상 남은 가장 가까운 월물에서 빼고, 남은 계약의 단순평균가는 그대로 둔다.
//   실현 손익 round((체결 환율 − 판 시점 단순평균가) × 계약 × 1만)을 누적 정산손익에 더하고 기록에 month·settlementPrice를 남긴다.
// 재매수: 시세 월물(prices.js priceMonth — 보유 근월물, 없으면 마지막 손절 월물이며 그 최종거래일부터 다음 월물)에 체결 환율로 편입(가중평균)하고 기록에 month를 남긴다.
// 재매수 해제·계약 수·체결 환율 수정은 기록한 월물에만 반영한다. 손절을 해제하면 손절로 다 판 월물도 되살린다.
// 손절 계약을 늘리다 다른 월물에서도 팔면 기록에 월물별 내역 legs [{month, contracts, settlementPrice}]를 남기고(입력 때만, 한 월물이면 만들지 않음),
// 줄이거나 해제할 때 마지막에 판 월물부터 그 월물의 판 시점 단순평균가로 되돌린다. month는 마지막에 판 월물, settlementPrice는 계약 가중평균이다.
// 손절 계약 수는 분할매도처럼 회차의 누적 체결(체결 칸)이고, 회차 계획보다 적으면 부분 체결로 남은 계약을 그 회차에 둔다(futureCutPlan).
// month 없는 기록(연동 전 체크·보유 월물이 없을 때 체크)은 계산에 넣지 않고 '보유 월물에 반영'을 누를 때만 반영한다(직접 고친 보유와 중복 방지).
// '직접 반영함'을 누르면 그 기록에 manual을 남겨 안내·반영 대상에서 뺀다(보유 월물·누적 정산손익은 그대로). 체크를 해제하면 기록과 함께 지운다.
const futureRebuyOpen=x=>!!x&&typeof x==="object"&&!x.month&&!x.manual&&futureRebuyQty(x.contracts)>0;
const futureCutPnl=rec=>Math.round(((Number(rec.price)||Number(rec.targetPrice))-Number(rec.settlementPrice))*futureRebuyQty(rec.contracts)*contractSize);
const addFuturePnl=(f,v)=>{f.baselinePnl=(Number(f.baselinePnl)||0)+v;};
// 손절 기록의 손익을 다시 계산할 수 있는지(읽기 전용): 실현 손익(futureCutPnl)과 월물별 판 시점 단순평균가가 유한해야 한다.
// 판 시점 평균가·체결 환율이 생략·NaN인 기록(외부 JSON)을 되돌리거나 계약 수를 바꾸면 누적 정산손익이 NaN이 되므로 바꾸기 전에 거절한다(detach 포함).
// 범위(양수·상한)는 보유에 합칠 월물만 futureCutBackOk가 본다(detach로 보유에 없는 월물은 손익만 되돌린다).
const futureCutPnlOk=rec=>Number.isFinite(futureCutPnl(rec))&&futureCutLegs(rec).every(l=>Number.isFinite(l.settlementPrice));
const futureCutRecordWarning="손절 기록의 판 시점 단순평균가나 체결 환율이 비어 있거나 잘못돼 누적 정산손익을 맞출 수 없습니다. 보유 월물·누적 정산손익은 계좌와 맞게 직접 고치세요.";
// 손절 기록이 판 월물별 계약(사본): legs가 있으면 legs, 없으면 month·settlementPrice 하나.
const futureCutLegs=rec=>Array.isArray(rec?.legs)&&rec.legs.length?rec.legs.map(l=>({month:String(l.month),contracts:futureRebuyQty(l.contracts),settlementPrice:Number(l.settlementPrice)}))
  :rec?.month?[{month:String(rec.month),contracts:futureRebuyQty(rec.contracts),settlementPrice:Number(rec.settlementPrice)}]:[];
// 되돌릴 n계약을 마지막에 판 월물부터 고른다(사본).
const futureCutBack=(rec,n)=>futureCutLegs(rec).reverse().map(l=>{const take=Math.min(l.contracts,n);n-=take;return {...l,contracts:take};}).filter(l=>l.contracts>0);
// 기록에 월물별 계약을 맞춘다: 남은 월물이 둘 이상이면 legs, 하나면 legs를 지운다. month는 마지막에 판 월물(시세 월물 prices.js priceMonth도 이 값을 쓴다).
function setFutureCutLegs(rec,legs){
  const left=legs.filter(l=>l.contracts>0),qty=left.reduce((n,l)=>n+l.contracts,0);
  if(qty)rec.settlementPrice=left.reduce((n,l)=>n+l.settlementPrice*l.contracts,0)/qty;
  if(left.length)rec.month=left.at(-1).month;
  if(left.length>1)rec.legs=left;else delete rec.legs;
}
const futureHeld=(f,month)=>f.positions.some(p=>String(p.month)===month);
// qty계약 이상 남은 보유 월물(prefer 우선, 없으면 가장 가까운 월물). 없으면 "".
function futureHeldMonth(f,qty,prefer){
  const months=f.positions.filter(p=>monthOk(String(p.month))&&(Number(p.contracts)||0)>=qty).map(p=>String(p.month)).sort();
  return months.includes(prefer)?prefer:months[0]||"";
}
// 보유에서 변경할 수 있는 재매수 기록 월물. 계약을 늘릴 때도 기록 월물이 보유에 있어야 한다(qty=0).
function futureRebuyHeldMonth(f,recordedMonth,qty){
  const month=String(recordedMonth);
  if(!monthOk(month))return "";
  const pos=f.positions.find(p=>String(p.month)===month);
  return pos&&Number(pos.contracts)>=qty?month:"";
}
function sellFromPosition(f,month,qty){
  const i=f.positions.findIndex(p=>String(p.month)===month),c=Number(f.positions[i]?.contracts)||0;if(i<0||c<qty)return false;
  if(c===qty)f.positions.splice(i,1);else f.positions[i].contracts=c-qty;
  return true;
}
function linkFutureCut(f,rec){
  const qty=futureRebuyQty(rec.contracts),month=qty?futureHeldMonth(f,qty):"",avg=Number(f.positions.find(p=>String(p.month)===month)?.settlementPrice);
  if(!month||!validFuturePositionAverage(avg))return false; // 상한 초과·비유한 평균가는 업로드·복원이 거절되는 기록을 만든다
  if(!Number.isFinite(futureCutPnl({...rec,settlementPrice:avg})))return false; // 체결 환율·목표가 없는 기록(외부 JSON)은 누적 정산손익이 NaN이 되므로 바꾸지 않는다
  rec.month=month;rec.settlementPrice=avg;sellFromPosition(f,month,qty);addFuturePnl(f,futureCutPnl(rec));
  return true;
}
// detach: 되돌릴 월물이 보유에 없을 때(월물교체 등) 그 월물에는 판 계약을 되돌리지 않고 손익만 되돌린다(보유는 직접 수정). 보유에 있는 월물은 되돌린다.
// 되돌릴 legs를 보유에 합칠 수 있는지(읽기 전용, 바꾸기 전에 모두 검사). 넣을 월물마다 futurePositionAverageAfterBuy가 유효해야 한다:
// 보유 계약이 음수이거나 계약이 남은 보유의 단순평균가·leg 단순평균가가 범위 밖이면 false. detach면 보유에 없는 월물은 넣지 않으므로 보지 않는다.
function futureCutBackOk(f,legs,detach=false){
  return legs.every(l=>detach&&!futureHeld(f,l.month)||validFuturePositionAverage(futurePositionAverageAfterBuy(f.positions.find(p=>String(p.month)===l.month),l.contracts,l.settlementPrice)));
}
function unlinkFutureCut(f,rec,detach=false){for(const l of futureCutLegs(rec))if(!detach||futureHeld(f,l.month))addToPosition(f,l.month,l.contracts,l.settlementPrice);addFuturePnl(f,-futureCutPnl(rec));}
// fill = [기록, 가격 필드](futureFillRec): 새 기록 buys[t].price, 옛 통째 기록은 단계의 execPrice.
// 편입 월물이 없으면 "unlinked", 편입 뒤 평균가가 잘못되면 false(보유·체결 모두 그대로).
function linkFutureRebuy(f,[rec,key]){
  const qty=futureRebuyQty(rec.contracts),price=Number(rec[key]),month=priceMonth(f,typeof priceData==="object"?priceData:null);
  if(!qty||!(price>0)||!month)return "unlinked";
  const pos=f.positions.find(p=>String(p.month)===month);
  if(!validFuturePositionAverage(futurePositionAverageAfterBuy(pos,qty,price)))return false;
  addToPosition(f,month,qty,price);rec.month=month;
  return true;
}
// 화면 확인용 읽기 전용 재매수 기록(futureFillRec와 같은 위치, 기록을 옮기거나 만들지 않음).
function futureFillOf(f,i,t){const x=futureRebuyStages(futureRebuyOf(f))[i];return !x?null:x.done?(t===0?[x,"execPrice"]:null):Array.isArray(x.buys)&&x.buys[t]?[x.buys[t],"price"]:null;}
// 손절 체크·해제: false = 기록 규칙 위반, "unlinked" = 판 계약 수만큼 남은 보유 월물이 없어 기록만 함.
// 부분 체결 회차를 체크하면 계획 계약까지 채운다(setFutureCutCount와 같은 반영). detach는 unlinkFutureCut 주석.
function setFutureCutChecked(f,i,on,detach=false,executionPrice=null){
  const cuts=futureRebuyOf(f).cuts,old=Array.isArray(cuts)?cuts[i]:null;
  if(on&&old){const c=futureRebuySummary(f).cuts.find(x=>x.k===i+1);return !c||c.done||setFutureCutCount(f,i,String(c.plannedQty))===false?false:old.month?true:"unlinked";}
  if(!on&&old?.month&&(!futureCutPnlOk(old)||!futureCutBackOk(f,futureCutLegs(old),detach)))return false; // 되돌릴 수 없으면 기록·보유·정산손익 모두 그대로
  if(setFutureCutDone(f,i,on,executionPrice)===false)return false;
  if(on)return linkFutureCut(f,f.rebuy.cuts[i])||"unlinked";
  if(old?.month)unlinkFutureCut(f,old,detach);
}
// 체결 칸(회차 누적 체결 계약) 수정: 0·빈칸은 체크 해제, 기록 없는 회차는 새 체결(부분 체결 포함)로 근월물에 반영한다(linkFutureCut).
// 늘린 계약은 기록의 month(마지막에 판 월물, 모자라면 늘린 계약 수만큼 남은 가장 가까운 월물)에서 그 월물 단순평균가로 빼고 그 월물의 판 계약에 더한다(다른 월물이면 legs).
// 줄인 계약은 마지막에 판 월물부터 그 월물의 판 시점 단순평균가로 되돌린다(detach면 보유에 없는 월물은 손익만, unlinkFutureCut 주석).
// 기록의 settlementPrice는 월물별 계약 가중평균으로 고쳐 실현 손익을 맞춘다.
function setFutureCutCount(f,i,text,detach=false,executionPrice=null){
  const rec=(futureRebuyOf(f).cuts||[])[i],old=futureRebuyQty(rec?.contracts),t=String(text).trim(),qty=t===""?0:Number(t);
  if(!Number.isInteger(qty)||qty<0)return false;
  if(!qty)return rec?setFutureCutChecked(f,i,false,detach):undefined;
  if(!rec){if(setFutureCutQty(f,i,t,executionPrice)===false)return false;return linkFutureCut(f,f.rebuy.cuts[i])||"unlinked";}
  if(!rec.month)return setFutureCutQty(f,i,t);
  const legs=futureCutLegs(rec),back=qty<old?futureCutBack(rec,old-qty):[];
  const sell=qty>old?futureHeldMonth(f,qty-old,rec.month):"",avg=Number(f.positions.find(p=>String(p.month)===sell)?.settlementPrice),before=futureCutPnl(rec);
  if(qty!==old&&!futureCutPnlOk(rec)||qty>old&&!validFuturePositionAverage(avg)||!futureCutBackOk(f,back,detach)||setFutureCutQty(f,i,t)===false)return false;
  if(qty>old){
    sellFromPosition(f,sell,qty-old);const leg=legs.find(l=>l.month===sell);
    if(leg){leg.settlementPrice=(leg.settlementPrice*leg.contracts+avg*(qty-old))/(leg.contracts+qty-old);leg.contracts+=qty-old;}else legs.push({month:sell,contracts:qty-old,settlementPrice:avg});
  }else for(const b of back){
    if(!detach||futureHeld(f,b.month))addToPosition(f,b.month,b.contracts,b.settlementPrice);
    legs.find(l=>l.month===b.month).contracts-=b.contracts;
  }
  if(qty===old)return; // 같은 계약 수("02" 등)는 보유·손익을 바꾸지 않는다(손익을 계산할 수 없는 기록에서 NaN 방지)
  setFutureCutLegs(rec,legs);
  addFuturePnl(f,futureCutPnl(rec)-before);
}
// 보유에 반영한 기록(month)은 손익을 다시 계산할 수 없으면(futureCutPnlOk) 체결 환율·누적 정산손익을 바꾸지 않고 false.
function setFutureCutPrice(f,i,text){
  const n=Number(text),cur=futureRebuyOf(f).cuts?.[i];
  if(!cur||!Number.isFinite(n)||n<=0||cur.month&&(!futureCutPnlOk(cur)||!Number.isFinite(futureCutPnl({...cur,price:n}))))return false;
  const rec=editFutureRebuy(f).cuts[i],before=rec.month?futureCutPnl(rec):0;rec.price=n;
  if(rec.month)addFuturePnl(f,futureCutPnl(rec)-before);
}
// 재매수 체크·해제. 기록 월물이 없거나 계약이 부족하면 detach일 때만 체크를 푼다(보유는 직접 수정).
// 부분 체결 회차를 체크하면 남은 계약까지 채운다(setFutureBuyCount와 같은 반영 — 보유에는 더한 계약만 넣는다).
function setFutureBuyChecked(f,i,t,on,detach=false,executionPrice=null,prices=undefined){
  if(on){
    const basis=prices===undefined?f:futureSignalView(f,prices,"stages");
    const part=futureRebuySummary(basis).tranches.find(y=>y.i===i&&y.t===t&&y.partial);
    if(part)return part.amount<1||setFutureBuyCount(f,i,t,String(part.qty+part.amount))===false?false:futureFillOf(f,i,t)?.[0]?.month?true:"unlinked"; // 늘린 재매수는 setFutureBuyCount가 다시 짠다
    // 공용 계산이 만든 체결 수량·환율을 사용하되, 평균가를 확인할 때까지 체결 기록은 사본에만 둔다.
    const draft={...f,rebuy:JSON.parse(JSON.stringify(futureRebuyOf(f)))},next=futureNextCutPrice(f); // 체결 전 표의 다음 회차
    if(setFutureBuyDone(draft,i,t,true,executionPrice,basis)===false)return false;
    const linked=linkFutureRebuy(draft,futureFillRec(draft,i,t));
    if(linked===false)return false;
    f.rebuy=draft.rebuy;futureRestartOnBuy(f,next);
    return linked;
  }
  const fill=futureFillOf(f,i,t),rec=fill?.[0],qty=futureRebuyQty(rec?.contracts),price=Number(rec?.[fill?.[1]]),month=futureRebuyHeldMonth(f,rec?.month,qty);
  if(!rec||rec.month&&!month&&!detach)return false;
  const pos=month?f.positions.find(p=>String(p.month)===month):null,remaining=futurePositionAfterRemoval(pos,qty,price);
  if(month&&!remaining)return false;
  if(setFutureBuyDone(f,i,t,false)===false)return false;
  if(remaining)applyFuturePositionRemoval(f,pos,remaining);
  const st=futureRebuyOf(f).stages[i];delete st.month;delete st.manual; // 옛 통째 기록은 해제 후에도 단계가 남는다
}
// 재매수를 늘리면 futureRestartOnBuy로 지금 보유 기준 손절을 다시 짠다(이탈 전 계약 수 자동일 때).
function setFutureBuyCount(f,i,t,text){
  const fill=futureFillOf(f,i,t),rec=fill?.[0],before=futureRebuyQty(rec?.contracts),next=futureNextCutPrice(f); // next: 체결 전 표의 다음 회차
  if(!rec?.month){const done=setFutureBuyQty(f,i,t,text);if(done!==false&&Number(text)>before)futureRestartOnBuy(f,next);return done;}
  const delta=Number(text)-futureRebuyQty(rec.contracts),month=futureRebuyHeldMonth(f,rec.month,Math.max(0,-delta));
  if(!month)return false;
  const pos=f.positions.find(p=>String(p.month)===month),price=Number(rec[fill[1]]);
  const remaining=delta<0?futurePositionAfterRemoval(pos,-delta,price):null;
  if(delta<0&&!remaining)return false;
  if(delta>0&&!validFuturePositionAverage(futurePositionAverageAfterBuy(pos,delta,price)))return false; // 체결가·보유 단순평균가가 0 이하·비유한이면 거절
  if(setFutureBuyQty(f,i,t,text)===false)return false;
  if(delta>0){addToPosition(f,month,delta,price);futureRestartOnBuy(f,next);}else if(remaining)applyFuturePositionRemoval(f,pos,remaining);
}
// "old-price" = 연결 기록의 기존 체결 환율이 비어 있거나 잘못돼 평균가를 맞출 수 없음(보유는 정상, 아무것도 바꾸지 않음).
// recordOnly로 다시 부르면 보유는 두고 체결 환율 기록만 고친다(setFutureTrancheExec와 같음).
function setFutureBuyExec(f,i,t,text,recordOnly=false){
  const fill=futureFillOf(f,i,t),rec=fill?.[0],n=Number(text);
  if(!rec||!validFuturePositionAverage(n))return false; // 0 이하·비유한·상한 초과는 미연동 기록도 거절
  if(!rec.month)return setFutureBuyPrice(f,i,t,text);
  const qty=futureRebuyQty(rec.contracts),old=Number(rec[fill[1]]),month=futureRebuyHeldMonth(f,rec.month,qty);
  if(!qty||!month)return false;
  const pos=f.positions.find(p=>String(p.month)===month);
  if(!validFuturePositionAverage(old)&&!futureHoldingBad(pos))return recordOnly?setFutureBuyPrice(f,i,t,text)===false?false:undefined:"old-price";
  // 보유 전량이든 일부든 분할매수(setFutureTrancheExec)와 같이 현재 평균가에서 옛 체결 원가를 새 체결 원가로 바꾼 평균가를 검증한다.
  const average=futurePositionAverageAfterExecChange(pos,qty,old,n);
  if(!validFuturePositionAverage(average)||setFutureBuyPrice(f,i,t,text)===false)return false;
  pos.settlementPrice=average;
}
// month·manual 없는 손절·재매수 계약 수(화면 안내용, 읽기 전용).
function futureRebuyUnlinked(f){
  const r=futureRebuyOf(f),qty=x=>futureRebuyOpen(x)?futureRebuyQty(x.contracts):0;
  return {cuts:(Array.isArray(r.cuts)?r.cuts:[]).reduce((n,c)=>n+qty(c),0),buys:futureRebuyStages(r).reduce((n,x)=>n+(x.done?qty(x):(Array.isArray(x.buys)?x.buys:[]).reduce((m,b)=>m+qty(b),0)),0)};
}
// month·manual 없는 기록을 손절 → 재매수 순서로 반영한 사본. 하나라도 반영할 수 없으면 null(원본은 그대로).
function futureRebuyLinked(f){
  const g=JSON.parse(JSON.stringify(f)),r=editFutureRebuy(g);
  if(!r.cuts.every(c=>!futureRebuyOpen(c)||linkFutureCut(g,c)))return null;
  const fills=r.stages.flatMap(x=>x.done?[[x,"execPrice"]]:(Array.isArray(x.buys)?x.buys:[]).map(b=>[b,"price"]));
  return fills.every(fill=>!futureRebuyOpen(fill[0])||linkFutureRebuy(g,fill)===true)?g:null;
}
// '직접 반영함': month·manual 없는 기록에 manual만 남긴다.
function markFutureRebuyManual(f){
  const r=editFutureRebuy(f);
  [...r.cuts,...r.stages.flatMap(x=>x.done?[x]:Array.isArray(x.buys)?x.buys:[])].forEach(x=>{if(futureRebuyOpen(x))x.manual=true;});
}
// 손절 기준 수정 창(제목 옆 연필)에서 바꾼 칸 {키: 입력 글자}만 setFutureRebuyField로 저장한다(안 바꾼 칸은 필드를 만들지 않음).
// 신저점>하단, 손절 목표(이탈 전 계약 × 비중)≥판 계약은 칸끼리 서로 검사하므로 사본에 순서를 바꿔 적용해 보고 처음 통과한 사본을 돌려준다.
// 하나도 통과하지 못하면 null(원본은 그대로). 호출하는 쪽이 f.rebuy를 사본의 rebuy로 바꾼다.
// 하단선(floorLine)은 먼저 적용한다(새 선을 고르면 하단 가격을 지워 시세를 기다리므로 신저점 검사가 옛 하단에 걸리지 않음).
// 이번 손절 계획에 체결이 있는데 신저점을 바꾸거나 비우거나 고정한 이탈 전 계약 수를 비우면 이어서 새 손절로 적용한다(futureRebuyEditBase).
// 손절 기록이 있는 계획에서 비운 신저점 칸은 적용하지 않는다(futureLowKept): 이어서 새 손절이면 futureRestartCuts가 신저점을 정하고, 아니면 저장된 신저점을 그대로 둔다.
function applyFutureRebuyEdits(f,edits){
  const base=futureRebuyEditBase(f,edits);
  if(futureLowKept(f,edits)){edits={...edits};delete edits.lowPrice;}
  for(const prices of [["lowPrice","floorPrice"],["floorPrice","lowPrice"]])for(const goal of [["contracts","sellPct"],["sellPct","contracts"]]){
    const g=JSON.parse(JSON.stringify(base));
    if(["floorLine",...prices,...goal,"steps","currentPrice"].every(key=>!Object.hasOwn(edits,key)||setFutureRebuyField(g,key,String(edits[key]))!==false))return g;
  }
  return null;
}
// 저장할 수 없을 때 창에 보일 이유(values = 창의 모든 칸 글자, 하단선을 골랐으면 floorLine과 그 선의 시세 floorPrice).
// autoLow = 다시 짤 때 자동으로 옮긴 새 신저점(futureRestartCuts, 신저점을 직접 입력하지 않았을 때만).
// keptLow = 신저점 칸을 비웠지만 적용하지 않아(futureLowKept) 그대로 남는 신저점(옮기지 않았을 때만). 창의 신저점 칸은 비어 0이므로 하단 검사는 이 값으로 한다.
function futureRebuyEditError(f,values,autoLow=0,keptLow=0){
  const n=key=>Number(values[key])||0,sold=futureCutRecords(futureRebuyOf(f)).reduce((m,c)=>m+futureRebuyQty(c?.contracts),0);
  if(autoLow>0&&n("floorPrice")>0&&autoLow<=n("floorPrice"))return `다시 짤 때 자동으로 정한 새 신저점 ${fmtPrice(autoLow)}원이 손절 하단 이하라 저장할 수 없습니다. 신저점을 직접 입력하면 저장할 수 있습니다.`;
  if(keptLow>0&&n("floorPrice")>0&&keptLow<=n("floorPrice"))return values.floorLine?futureFloorAbove(values.floorLine,n("floorPrice")):`손절 하단은 그대로 두는 신저점 ${fmtPrice(keptLow)}원보다 낮게 입력하세요.`;
  if(n("lowPrice")>0&&n("floorPrice")>0&&n("lowPrice")<=n("floorPrice"))return values.floorLine?futureFloorAbove(values.floorLine,n("floorPrice")):"손절 하단은 신저점 환율보다 낮게 입력하세요.";
  const pct=String(values.sellPct??"").trim()===""?50:Number(values.sellPct);
  if(sold&&futureCutGoal(f,pct,String(values.contracts??"").trim()===""?futureRebuyAutoHold(f):n("contracts"))<sold)return `손절 목표(이탈 전 계약 수 × 손절 비중)가 이미 손절한 ${sold}계약보다 작아집니다.`;
  return "이탈 전 계약 수는 정수로, 분할 횟수는 1~60으로, 손절 비중은 0~100%로 입력하세요.";
}
// 하단선 시세가 신저점 환율 이상일 때 창에 보일 이유(line = 하단선 이름, floor = 그 선의 시세).
const futureFloorAbove=(line,floor)=>`손절 하단 ${movingLineText(line)}(${fmtPrice(floor)}원)이 신저점 환율 이상입니다. 더 긴 선이나 직접 가격을 고르세요.`;
// 손절 기준 수정의 적용 기준: 이번 손절 계획에 체결 기록이 있고 신저점을 다른 값으로 바꾸면 새 하락으로 보고 이어서 새 손절 사본(futureRestartCuts)을,
// 아니면 원본을 돌려준다. 이탈 전 계약 수를 함께 고치지 않았으면 고정 값을 지워 지금 보유 기준(자동)으로 다시 센다.
// 직접 입력해 둔 이탈 전 계약 수를 비워도 같다: 이번 손절의 미복원 계약(재매수로 되찾을지 모르는 계약)을 손절 기준에 넣지 않고 지금 보유로 다시 짠다.
// 저장된 신저점을 비워도 같다: 신저점을 지우지 않고 다음 미체결 손절 회차 환율(futureNextCut, 없으면 그대로)을 새 신저점으로 이어서 다시 짠다.
// 이어서 새 손절로 다시 짠 뒤 새 회차 체결이 없으면(지난 손절 기록만 있음) 비운 신저점으로 다시 짜지 않고 저장된 신저점을 그대로 둔다
// (같은 칸을 다시 비울 때마다 신저점이 한 회차씩 내려가지 않게, futureLowKept). 손절 기록이 전혀 없으면 비운 신저점은 그대로 지운다(아직 손절을 시작하지 않은 계획).
function futureRebuyEditBase(f,edits){
  const low=Object.hasOwn(edits,"lowPrice")?Number(edits.lowPrice):0,r=futureRebuyOf(f),cleared=Object.hasOwn(r,"contracts")&&Object.hasOwn(edits,"contracts")&&String(edits.contracts).trim()==="";
  const lowCleared=futureLowCleared(edits)&&Number(r.lowPrice)>0;
  return (low>0&&low!==Number(r.lowPrice)||lowCleared||cleared)&&futureCutRecords(r).some(Boolean)?futureRestartCuts(f,!Object.hasOwn(edits,"contracts")):f;
}
// 바꾼 칸에 신저점을 비운(0 또는 빈 글자) 값이 들어 있는지. 창은 비운 금액 칸을 0으로 넘긴다(dialogEdits).
const futureLowCleared = edits => Object.hasOwn(edits,"lowPrice")&&!(Number(edits.lowPrice)>0);
// 비운 신저점 칸을 적용하지 않을지: 저장된 신저점이 있고 지난 손절을 포함한 손절 기록(cuts 전체, 이어서 새 손절의 at 앞 포함)이 있으면 true.
const futureLowKept = (f,edits) => {const r=futureRebuyOf(f);return futureLowCleared(edits)&&Number(r.lowPrice)>0&&Array.isArray(r.cuts)&&r.cuts.some(Boolean);};
// 이어서 새 손절 사본: 지난 손절·재매수 기록, 평균 손절가, 재매수 기준·고정 계획, 알림 설정은 그대로 두고
// cutRestart = {at: 마지막 손절 기록 다음 cuts 위치, rebought: 지금까지 재매수한 계약}을 저장한다(rebuy.js futureCutRestart). 지난 미체결 손절 회차는 끝난다.
// 회차 환율(targetPrice)이 없는 지난 기록은 지금 회차 환율을 남겨 평균 손절가가 바뀌지 않게 한다. auto면 이탈 전 계약 수를 지워 자동으로 센다.
// 신저점은 다음 미체결 손절 회차 환율로 옮겨, 새 회차가 이미 지난 환율(현물 환율 위)부터 다시 시작하지 않게 한다(futureNextCutPrice, 없거나 하단 이하면 그대로).
// 신저점을 직접 바꾼 수정은 이 사본 위에 적용되므로 입력한 신저점이 우선한다.
// next를 넘기면 그 값을 새 신저점으로 쓴다(체결로 다시 짤 때 체결 반영 전 표의 다음 회차 환율, futureRestartOnBuy). 생략하면 지금 계획에서 구한다.
function futureRestartCuts(f,auto,next){
  const g=JSON.parse(JSON.stringify(f)),plan=futureCutPlan(f),r=editFutureRebuy(g);if(next===undefined)next=futureNextCutPrice(f,plan);
  if(next)r.lowPrice=next;
  r.cuts.forEach((c,i)=>{const row=plan.find(x=>x.k===i+1);if(c&&!(Number(c.targetPrice)>0)&&row?.price>0)c.targetPrice=row.price;});
  r.cutRestart={at:r.cuts.reduce((n,c,i)=>c?i+1:n,0),rebought:futureRebought(r)}; // 체결 기록 기준 재매수 합계(rebuy.js futureRebought, 자동 기준과 같은 기준)
  if(auto)delete r.contracts;
  // 지난 계획의 미체결 회차(at 이상)에 둔 회차별 알림 예외는 새 계획 회차에 이어지지 않게 지운다(새 회차는 손절 알림 전체 설정을 따름).
  const o=r.notify?.cutsOverrides;
  if(o&&typeof o==="object"){for(const k of Object.keys(o))if(Number(k)>=r.cutRestart.at)delete o[k];if(!Object.keys(o).length)delete r.notify.cutsOverrides;}
  return g;
}
// 다시 짤 때의 새 신저점 {price(소수 둘째 자리), current}: 마지막 체결 회차 뒤에서 계약이 배정된 첫 미체결 회차의 환율이 하단보다 높으면 그 환율(current false).
// 남은 회차가 하단 회차뿐이고 현물 환율이 하단과 기존 신저점 사이면 현물 환율과 하단의 중간(current true): 첫 회차가 현물 환율보다 낮아
// 다시 짠 직후 손절 시점이 되지 않는다(현물 환율 그대로 쓰면 첫 회차가 바로 도래). 둘 다 아니면 null(신저점 그대로).
// 후보 회차는 마지막으로 체결한 회차 뒤의 미체결 회차다(건너뛰고 체결했으면 건너뛴 앞 회차는 새 계획에서 빠짐).
// 마지막 체결 회차 뒤에 남은 미체결 회차가 없을 때(손절 목표를 모두 체결했거나 마지막 회차가 부분 체결로 남음, 남은 계약은 새 계획에서 끝남)도 하단 회차뿐일 때와 같은 경로다.
// 남은 회차가 하단 회차뿐(또는 없음)인데 현물 환율이 하단 이하면 신저점을 옮기지 않아(null) 새 회차가 모두 바로 손절 시점이 된다(하단을 이미 뚫어 남은 손절을 모두 실행할 때로 봄).
// 후보 회차 환율이 이미 현물 환율 이상이면(도달했는데 아직 체결 안 함) 새 첫 회차도 바로 손절 시점이 된다.
// mid<cur: 현물 환율이 하단 + 0.01원 이내면 반올림한 중간값이 현물 환율과 같아져 바로 도래하므로 옮기지 않는다.
function futureNextCut(f,plan=futureCutPlan(f)){
  const last=plan.reduce((n,x)=>x.recorded?Math.max(n,x.k):n,0),r=futureRebuyOf(f),c=plan.find(x=>x.k>last&&!x.recorded&&x.qty>0),floor=Number(r.floorPrice)||0,low=Number(r.lowPrice)||0,cur=Number(r.currentPrice)||0,p=c?Math.round(c.price*100)/100:0;
  if(!(floor>0))return null;
  if(p>floor)return {price:p,current:false};
  const mid=Math.round((cur+floor)/2*100)/100;
  return cur>floor&&(!low||cur<low)&&mid>floor&&mid<cur?{price:mid,current:true}:null;
}
const futureNextCutPrice = (f,plan) => futureNextCut(f,plan)?.price??null;
// 분할매수·재매수 체결로 보유가 늘면(이탈 전 계약 수 자동일 때만) 그 시점 보유로 손절 기준을 다시 잡는다: 이번 손절 계획에 체결이 있으면
// 이어서 새 손절(futureRestartCuts)로 그 손절을 지난 손절로 넘기고(평균 손절가·재매수는 그대로) 다음 미체결 회차부터 지금 보유 기준으로 다시 나눈다.
// 그래서 미복원 계약은 손절 기준에서 빠지고, 재매수로 되찾으면 그때 다시 기준에 들어간다. 이탈 전 계약 수를 직접 입력해 둔 기록은 바꾸지 않는다.
// next = 체결을 반영하기 전에 구한 새 신저점(futureNextCutPrice). 체결로 보유가 늘면 목표·회차 수가 바뀌어 다음 회차 환율도 달라지므로,
// 호출하는 쪽이 체결 전 표에서 보이던 환율을 넘긴다.
function futureRestartOnBuy(f,next){
  const r=futureRebuyOf(f);if(!f?.rebuy||Object.hasOwn(r,"contracts")||!futureCutRecords(r).some(Boolean))return;
  f.rebuy=futureRestartCuts(f,true,next).rebuy;
}
function futureNewStopBase(f,renewEpoch=true){
  const currentPrice=futureRebuyOf(f).currentPrice;
  return {...f,rebuy:{...(Number(currentPrice)>0?{currentPrice}:{}),...(renewEpoch?{stopEpoch:newRebuyStopEpoch()}:{})}};
}
// 손절 하단 칸: 숫자 + 단위(원 = 직접 가격, 일선·주선·월선 = 그 기간의 하단선). 선을 고르면 숫자는 기간(1~400)이고 아래 작은 글씨에 그 선의 지금 시세를 보인다.
// 하단선은 setFutureRebuyField('floorLine')로 저장하며, 직접 가격 칸은 선을 고른 동안 비활성이라 바꾼 칸에 들어가지 않는다.
const futureRebuyEditPrices=()=>typeof plannerEditPrices==="function"?plannerEditPrices():priceData;
const futureRebuyEditScope=()=>typeof plannerEditScope==="function"?plannerEditScope():"";
function openFutureRebuyDialog(startNew=false){
  const scope=futureRebuyEditScope();
  const previous=state.futures,old=futureRebuySummary(previous),unlinked=startNew?futureRebuyUnlinked(previous):null;
  const previousJson=startNew?JSON.stringify({futures:previous}):null;
  let archivedSnapshot=null;
  const f=startNew?futureNewStopBase(previous,false):previous,r=futureRebuyOf(f),s=startNew?futureRebuySummary(f):old,fe=futureDecisionEntry(futureRebuyEditPrices()),locked=futureRebuyLocked(f),dialog=$("futureRebuyDialog"),opt=v=>Number(v)>0?futureShown(v):"";
  const field=(key,label,value,attrs,off=false)=>`<label class="field"><span>${label}</span><input data-fr-field="${key}" ${key.endsWith("Price")?'type="text" inputmode="decimal" autocomplete="off" data-money':'type="number"'} ${attrs} value="${key.endsWith("Price")?moneyInputText(value):value}"${off?" disabled":""}></label>`;
  const floorLine=futureFloorLine(r.floorLine),floorUnits=[["","원"],["선","시선 · 60분봉"],["일선","일선"],["주선","주선"],["개월선","월선"]];
  const floorField=`<div class="field future-floor"><span>손절 하단</span><div class="hold-input"><input data-fr-field="floorPrice" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" value="${opt(r.floorPrice)}" aria-label="손절 하단 (원)"${floorLine?" hidden disabled":""}><input id="frFloorPeriod" type="number" min="1" max="400" step="1" inputmode="numeric" value="${parseInt(floorLine)||60}" required aria-label="손절 하단 이동평균 기간"${floorLine?"":" hidden disabled"}><select id="frFloorUnit" aria-label="손절 하단 단위">${floorUnits.map(([v,label])=>`<option value="${v}"${movingLineUnit(floorLine)===v?" selected":""}>${label}</option>`).join("")}</select></div><small id="frFloorPrice"></small></div>`;
  // 분할 횟수: 자동 = steps 60(futureCutPlan 회차 수 = min(60, 분할 횟수, 손절 목표)라 목표 60계약까지 회차마다 1계약). 새 필드 없이 최대값으로 저장하고, 60이면 자동으로 연다.
  // 자동인 동안 숫자 칸은 비활성이라 바꾼 칸에 들어가지 않고, 저장할 때 자동으로 바꿨을 때만 steps 60을 넣는다. 비어 있는 옛 기록은 지금처럼 직접 10회.
  const stepsAuto=futureRebuyQty(r.steps)===FUTURE_CUT_AUTO_STEPS,stepsField=`<div class="field future-steps"><span>분할 횟수</span><div class="hold-input"><input data-fr-field="steps" type="number" min="1" max="60" step="1" inputmode="numeric" value="${stepsAuto?"":futureRebuyQty(r.steps)||10}" aria-label="분할 횟수"${stepsAuto?" disabled":""}><select id="frStepsMode" aria-label="분할 횟수 방식"><option value="auto"${stepsAuto?" selected":""}>자동</option><option value="direct"${stepsAuto?"":" selected"}>직접</option></select></div><small id="frStepsNote"></small></div>`;
  const hasUnlinked=unlinked&&(unlinked.cuts>0||unlinked.buys>0),restartable=!startNew&&futureCutRecords(r).some(Boolean); // 신저점을 바꾸거나 비우거나 고정한 이탈 전 계약 수를 비우면 이어서 새 손절
  const lowKeep=!startNew&&!restartable&&futureLowKept(f,{lowPrice:0}); // 지난 손절 기록만 있으면 신저점을 비워도 그대로 둔다
  const restartHold=restartable?futureRebuyAutoHold(futureRestartCuts(f,true)):0,autoHold=restartable&&Object.hasOwn(r,"contracts")?restartHold:futureRebuyAutoHold(f); // 칸을 비웠을 때의 자동 값
  const hint=locked?"남은 손절 회차만 다시 나눕니다. 평균 손절가·재매수는 그대로입니다.":"",autoNote=" 이탈 전 계약 수를 비우면 보유로 자동 계산합니다."; // 손절 기준 수정 창 아래 안내(짧게)
  dialog.innerHTML=`<form id="futureRebuyForm" class="dialog-inner" novalidate><div class="dialog-head"><h2 id="futureRebuyTitle">${startNew?"새 손절 계획":"손절 기준 수정"}</h2><button class="btn ghost" type="button" data-close-future-rebuy>닫기</button></div>
    ${startNew?`<p class="hint">이전 계획 · 손절 ${old.sold}계약 · 재매수 ${old.rebought}계약 · 미복원 ${old.rest}계약</p>
    <p class="hint">평균 손절가까지 새로 시작합니다(이어 가려면 손절 기준 수정에서 신저점만 바꾸세요). 기존 체결은 이 기기에 보관하고 미복원 수량은 넘기지 않습니다. 보유·정산손익은 그대로, 알림은 꺼진 채 시작합니다.</p>
    ${hasUnlinked?'<p class="future-plan-error">보유 미반영 체결이 있습니다. 계좌와 대조하고 보유 월물에 반영하거나 직접 반영으로 표시하세요.</p>':""}
    <button class="btn mini ghost" id="frBackup" type="button">플래너 JSON 백업</button>`:s.started?"":'<p class="hint">신저점부터 하단까지 고르게 나눠 비중만큼 손절합니다. 하단은 가격이나 일·주·월선으로 정합니다.</p>'}
    <div class="dialog-grid">${field("lowPrice","신저점 환율 (원)",opt(r.lowPrice),'data-money-min="0" data-money-step="any"')}${floorField}${field("contracts","이탈 전 계약 수",Object.hasOwn(r,"contracts")?futureRebuyQty(r.contracts):"",`min="0" step="1" inputmode="numeric" placeholder="자동 · ${autoHold}계약"`)}${field("sellPct","손절 비중 (%)",shown(s.sellPct),'min="0" max="100" step="any" inputmode="decimal"')}${stepsField}${fe?"":field("currentPrice","현물 환율 (원)",opt(r.currentPrice),'data-money-min="0" data-money-step="any" placeholder="시세 없음"',false)}</div>
    ${startNew?'<p class="hint"><output id="frNewGoal" aria-live="polite"></output></p>':""}
    <p class="hint">${restartable||lowKeep?'<span id="frRestartNote" hidden>지금 보유 기준으로 손절 회차를 1회부터 다시 짭니다. 평균 손절가·재매수는 그대로입니다.</span>':""}<span id="frHintBase">${hint}</span>${autoNote}${s.cuts.length===1?" 1회 계획은 하단에서 손절합니다.":""}${fe?"":" 시세가 없어 현물 환율은 직접 넣습니다."}</p>
    <p class="future-plan-error" id="futureRebuyError" role="alert"></p><div class="dialog-foot">${!startNew&&locked?'<button class="btn ghost" id="frNewPlan" type="button">새 손절 계획</button>':""}<button class="btn" type="button" data-close-future-rebuy>취소</button><button class="btn primary" id="frSubmit" type="submit"${hasUnlinked?" disabled":""}>${startNew?"보관하고 시작":"저장"}</button></div></form>`;
  const inputs=[...dialog.querySelectorAll("[data-fr-field]")],initial=Object.fromEntries(inputs.map(el=>[el.dataset.frField,el.value])),error=$("futureRebuyError");
  const price=dialog.querySelector('[data-fr-field="floorPrice"]'),period=$("frFloorPeriod"),unit=$("frFloorUnit"),floorNote=$("frFloorPrice");
  const chosenLine=()=>unit.value?futureFloorLine(`${Number(period.value)}${unit.value}`):"";
  const lineValue=line=>priceRound(futureSpotLine(futureDecisionEntry(futureRebuyEditPrices()),line),2)??(!futureRebuyEditPrices()&&line===floorLine?Number(r.floorPrice)||0:0); // 시세를 이미 받아 선이 없으면 옛 하단으로 회차를 계산하지 않는다.
  const syncFloor=()=>{
    const ma=!!unit.value,line=chosenLine(),v=line?lineValue(line):0;
    price.hidden=ma;price.disabled=ma;period.hidden=!ma;period.disabled=!ma;
    const entry=futureDecisionEntry(futureRebuyEditPrices()),last=line===floorLine&&v>0&&!(priceRound(futureSpotLine(entry,line),2)>0),short=!(v>0)&&futureFloorShort(entry,line); // 마지막 값 표시 중 / 현물의 봉이 모자라 계산할 수 없음
    floorNote.textContent=!ma?"":!line?"기간은 1~400으로 입력하세요.":v>0?`${movingLineText(line)} ${last?"시세 없음 · 마지막 값 ":""}${fmtPrice(v)}원`
      :short?`${movingLineText(line)}은 현물 봉 ${short.have}개로 계산할 수 없습니다 · ${short.max}까지 고를 수 있습니다`:`${movingLineText(line)} 시세 대기`;
    floorNote.classList.toggle("warn",last||!!short);
  };
  inputs.filter(el=>el.hasAttribute("data-money")&&!el.disabled&&!el.hidden).forEach(el=>moneyInputValidate(el));
  syncFloor();
  if(!startNew&&locked)$("frNewPlan").onclick=()=>openFutureRebuyDialog(true);
  // 신저점을 다른 값으로 바꾸면 안내를 보이고, 이탈 전 계약 수를 고치지 않았으면 칸을 비워 이어서 새 손절 뒤의 자동 기준(지금 보유)을 보인다.
  // 고정한 이탈 전 계약 수를 비워도 같은 안내를 보이되, 신저점을 그대로 두면 다음 미체결 회차 환율이 새 신저점이 된다고 알린다.
  // 저장된 신저점을 비우면 바꾼 것과 같이 칸을 비워 자동 기준을 보이고, 다음 미체결 회차 환율이 새 신저점이 된다고 알린다(futureRebuyEditBase).
  // 비우기만 했는데 옮길 회차가 없으면(futureNextCut null) 신저점은 그대로 둔다고 알린다. 지난 손절 기록만 있으면(lowKeep) 비워도 신저점을 그대로 둔다고만 알린다.
  const field$=key=>inputs.find(el=>el.dataset.frField===key),lowInput=field$("lowPrice"),holdInput=field$("contracts"),holdShown=[holdInput.value,holdInput.placeholder];
  const nextCut=restartable?futureNextCut(f):null;let holdTouched=false; // 비우기만 하면 이 환율이 새 신저점(futureRestartCuts)
  const syncRestart=()=>{
    if(lowKeep){$("frRestartNote").hidden=moneyInputNumber(lowInput.value)>0;$("frRestartNote").textContent="지난 손절 기록이 있어 신저점을 비워도 지우지 않고 그대로 둡니다. ";return;} // 끝 공백: 뒤에 보이는 frHintBase(손절 기록이 있어 locked 안내)와 띄운다
    if(!restartable)return;const v=moneyInputNumber(lowInput.value),cleared=!(v>0)&&Number(r.lowPrice)>0,moved=v>0&&v!==Number(r.lowPrice)||cleared; // 비워도 이어서 새 손절(자동 신저점)
    if(!holdTouched)[holdInput.value,holdInput.placeholder]=moved?["",`자동 · ${restartHold}계약`]:holdShown;
    const on=moved||Object.hasOwn(r,"contracts")&&holdInput.value.trim()==="";$("frRestartNote").hidden=!on;$("frHintBase").hidden=on; // 고정 값을 비워도 이어서 새 손절
    $("frRestartNote").textContent=`${on&&(!moved||cleared)?nextCut?`${nextCut.current?"현물 환율과 하단의 중간":"다음 손절 회차"} ${fmtPrice(nextCut.price)}원을 신저점으로 삼아, `:"신저점은 그대로 두고, ":""}지금 보유 기준으로 손절 회차를 1회부터 다시 짭니다. 평균 손절가·재매수는 그대로입니다.`;
  };
  if(startNew)$("frBackup").onclick=()=>$("exportBtn").click();
  dialog.querySelectorAll("[data-close-future-rebuy]").forEach(b=>b.onclick=()=>dialog.close());
  const updateGoal=()=>{
    if(!startNew)return;
    const value=key=>inputs.find(el=>el.dataset.frField===key).value;
    const contracts=value("contracts")===""?futureRebuyAutoHold(f):Number(value("contracts")),pct=value("sellPct")===""?50:Number(value("sellPct")),steps=$("frStepsMode").value==="auto"?FUTURE_CUT_AUTO_STEPS:Number(value("steps")),goal=futureCutGoal(f,pct,contracts);
    $("frNewGoal").textContent=Number.isInteger(contracts)&&contracts>0&&pct>=0&&pct<=100&&Number.isInteger(steps)&&steps>=1&&steps<=60&&goal>0?`새 계획 · 손절 목표 ${goal}계약 · ${Math.min(goal,steps)}회`:"새 계획 · 손절 목표 1계약 이상 필요";
  };
  // 창에 입력한 값으로 저장했을 때 바뀌는 칸 {키: 입력 글자}(저장과 같은 규칙). 자동인 동안 분할 횟수 숫자 칸은 비활성이라 들어가지 않는다.
  const dialogEdits=()=>{
    const edits=Object.fromEntries(inputs.filter(el=>!el.disabled&&!el.hidden&&el.value!==initial[el.dataset.frField]).map(el=>[el.dataset.frField,el.hasAttribute("data-money")?(moneyInputNumber(el.value)??0):el.value])),line=chosenLine();
    if(line!==floorLine)edits.floorLine=line;
    if(stepsMode.value==="auto"&&!stepsAuto)edits.steps=String(FUTURE_CUT_AUTO_STEPS);
    // 이탈 전 계약 수를 직접 같은 값으로 다시 넣었으면, 신저점을 바꿔 이어서 새 손절이 될 때(자동으로 바뀔 때)만 그 값을 고정으로 넘긴다(비웠다가 같은 값을 다시 넣으면 변경 없음). 값이 처음과 같으면 그 밖에는 편집으로 보지 않는다.
    if(!startNew&&holdTouched&&holdInput.value===initial.contracts&&futureRebuyEditBase(state.futures,edits)!==state.futures)edits.contracts=holdInput.value;
    return edits;
  };
  // 자동으로 저장했을 때의 손절 표 미리 계산: 저장과 같이 applyFutureRebuyEdits(이어서 새 손절 포함)·fillPrices(하단선 시세)를 사본에 적용해 rebuy.js futureCutPlan을 돌린다.
  // {cuts, rounds, goal}: cuts는 손절 표에 보일 회차(futureCutsShown: 기록 없는 0계약 회차를 뺌), rounds는 빼기 전 회차 수(카드 'N분할'과 같은 값).
  // 신저점·하단(하단선 시세 대기 포함)·손절 목표로 아직 표를 만들 수 없거나 저장할 수 없는 입력이면 cuts 없음.
  // kept: 저장했을 때 이번 손절 계획의 체결 기록이 남는지(futureRebuyEditBase: 이어서 새 손절이면 1회부터 다시 짜므로 false).
  const autoCutPreview=()=>{
    const edits={...dialogEdits(),steps:String(FUTURE_CUT_AUTO_STEPS)},kept=futureCutRecords(futureRebuyOf(futureRebuyEditBase(f,edits))).some(Boolean),g=applyFutureRebuyEdits(f,edits);if(!g)return {kept};
    fillPrices({futures:g},futureRebuyEditPrices());
    const low=Number(g.rebuy.lowPrice)||0,floor=Number(g.rebuy.floorPrice)||0,goal=futureCutGoal(g);
    const all=futureCutPlan(g);return low>floor&&floor>0&&goal>0?{goal,cuts:futureCutsShown(all,true),rounds:all.length,kept}:{kept};
  };
  // 자동이면 숫자 칸 자리에 저장 뒤 카드의 'N분할'과 같은 회차 수(0계약 회차를 빼기 전) 'N회'를 보인다. 안내는 손절 목표가 60계약을 넘으면 경고,
  // 손절 표에 보일 남은 회차(완료 아닌 회차)에 1계약이 아닌 회차가 있으면(부분 체결 회차의 남은 계약, 모든 회차 체결 뒤 하단 추가 회차 등) 표를 따른다고, 아니면 1계약씩이라고 알린다.
  // 표를 만들 수 없으면(신저점·하단 미입력, 하단선 시세 대기, 저장할 수 없는 입력) 입력한 이탈 전 계약 수·손절 비중으로 손절 목표를 어림한다.
  // 이때 저장 뒤에도 이번 계획의 체결 기록이 남으면 회차·배분이 그 기록에 달려 어림할 수 없으므로 회차 칸을 비우고 표를 따른다고 알린다.
  // 체결 기록이 없거나 이어서 새 손절이면 회차를 1회부터 나누므로 min(60, 손절 목표)회 · 1계약씩이 저장 뒤 표와 같다.
  const stepsInput=field$("steps"),stepsMode=$("frStepsMode"),stepsNote=$("frStepsNote");let stepsDirect=stepsInput.value||"10";
  const syncSteps=()=>{
    const auto=stepsMode.value==="auto";stepsInput.disabled=auto;
    if(!auto){stepsInput.placeholder="";stepsNote.textContent="";stepsNote.classList.remove("warn");return;}
    const preview=autoCutPreview(),plan=preview.cuts?preview:null;let goal=plan?.goal||0;
    if(!plan){
      const low=moneyInputNumber(lowInput.value),hold=holdInput.value.trim()===""?(restartable&&(low>0&&low!==Number(r.lowPrice)||!(low>0)&&Number(r.lowPrice)>0)?restartHold:autoHold):Number(holdInput.value);
      const pct=field$("sellPct").value.trim()===""?50:Number(field$("sellPct").value);goal=Number.isInteger(hold)&&hold>0&&pct>=0&&pct<=100?futureCutGoal(f,pct,hold):0;
    }
    const rounds=plan?plan.rounds:preview.kept?0:Math.min(goal,FUTURE_CUT_AUTO_STEPS),uneven=plan?plan.cuts.some(c=>!c.done&&futureCutRest(c)!==1):preview.kept;
    stepsInput.placeholder=rounds>0?`${rounds}회`:"";
    stepsNote.textContent=goal>FUTURE_CUT_AUTO_STEPS?`목표 ${goal}계약 · 일부 회차 2계약`:uneven?"체결한 회차가 있어 남은 회차는 표를 따릅니다":"회차마다 1계약씩 손절";
    stepsNote.classList.toggle("warn",goal>FUTURE_CUT_AUTO_STEPS);
  };
  stepsMode.onchange=()=>{error.textContent="";if(stepsMode.value==="auto"){stepsDirect=stepsInput.value||stepsDirect;stepsInput.value="";}else stepsInput.value=stepsDirect;syncSteps();updateGoal();};
  syncSteps();updateGoal();
  inputs.forEach(el=>el.oninput=()=>{error.textContent="";if(el===holdInput)holdTouched=true;if(el===lowInput||el===holdInput)syncRestart();syncSteps();updateGoal();});
  period.oninput=unit.onchange=()=>{error.textContent="";syncFloor();syncSteps();};
  const submitRebuy=()=>{
    if(hasUnlinked||!dialog.open&&typeof withPlannerStorage==="function")return;
    if(futureRebuyEditScope()!==scope){error.textContent="연결 설정이 바뀌었습니다. 창을 닫고 다시 열어 주세요.";return;}
    const prices=futureRebuyEditPrices();
    const open=inputs.filter(el=>!el.disabled&&!el.hidden),invalid=[...open,period].find(el=>!el.disabled&&!el.hidden&&((el.hasAttribute("data-money")&&!moneyInputValidate(el))||!el.checkValidity()));if(invalid){invalid.reportValidity();return;}
    const edits=dialogEdits(),line=chosenLine();
    if(!startNew&&!Object.keys(edits).length){dialog.close();return;}
    if(startNew){
      try{absorbPlanner();}catch{error.textContent="최신 기록을 읽지 못했습니다. 다시 시도하세요.";return;}
      // 창을 연 기록에 최신 시세를 채운 결과와 일치하면 시세 갱신으로 보고, 보유·체결·설정의 변경은 계속 막는다.
      const currentJson=JSON.stringify({futures:state.futures});
      if(currentJson!==previousJson&&currentJson!==pricedSnapshot(previousJson,prices)){
        error.textContent="달러선물 기록이 바뀌었습니다. 보유·체결·설정이 바뀌었거나 최신 시세만으로 변경을 확인할 수 없습니다. 새 계획을 다시 열어 확인하세요.";return;
      }
    }
    const latest=state.futures,base=startNew?futureNewStopBase(latest):latest,g=applyFutureRebuyEdits(base,edits);
    const editBase=futureRebuyEditBase(base,edits),autoLow=editBase!==base&&!(Number(edits.lowPrice)>0)&&Number(futureRebuyOf(editBase).lowPrice)!==Number(futureRebuyOf(base).lowPrice)?Number(futureRebuyOf(editBase).lowPrice)||0:0; // 실제로 자동 이동했을 때만
    const keptLow=!autoLow&&futureLowKept(base,edits)?Number(futureRebuyOf(editBase).lowPrice)||0:0; // 비운 신저점 칸을 적용하지 않아 그대로 남는 신저점
    if(!g){error.textContent=futureRebuyEditError(editBase,{...Object.fromEntries(inputs.map(el=>[el.dataset.frField,el.hasAttribute("data-money")?(moneyInputNumber(el.value)??0):el.value])),...(line?{floorLine:line,floorPrice:String(lineValue(line)||"")}:{})},autoLow,keptLow);return;}
    const priced=prices&&Object.keys(edits).some(key=>key!=="currentPrice");if(priced)fillPrices({futures:g},prices);
    const gl=futureFloorLine(g.rebuy.floorLine),floor=Number(g.rebuy.floorPrice)||0; // 새로 고른 하단선·신저점은 지금 시세로 하단이 신저점보다 낮은지 확인한다
    if(gl&&(Object.hasOwn(edits,"floorLine")||Object.hasOwn(edits,"lowPrice"))&&floor>0&&Number(g.rebuy.lowPrice)>0&&floor>=Number(g.rebuy.lowPrice)){error.textContent=futureFloorAbove(gl,floor);return;}
    if(startNew){
      if(!(Number(g.rebuy.lowPrice)>0)||(!gl&&!(floor>0))||futureCutGoal(g)<1){error.textContent="신저점과 손절 하단을 정하고 손절 목표를 1계약 이상 입력하세요.";return;}
      // 이전 체결이 든 원본을 먼저 보관. 새 계획은 보유 월물·손익을 건드리지 않고, 저장이 성공해야 화면을 바꾼다.
      const snapshot=dataSnapshot();
      if(snapshot!==archivedSnapshot){
        try{backupRecord(snapshot,"새 달러선물 손절 계획 시작 전");}catch{error.textContent="이전 계획을 보관하지 못했습니다. 저장 공간을 확인하세요.";return;}
        archivedSnapshot=snapshot;
      }
      if(!save({...state,futures:{...latest,rebuy:g.rebuy}},"futures")){error.textContent="새 계획을 저장하지 못했습니다. 이전 계획을 유지합니다.";return;}
      setFutureRebuySeen([]);dialog.close();renderFutures();return;
    }
    latest.rebuy=g.rebuy;if(priced)fillPrices({futures:latest},prices);
    save(undefined,"futures");dialog.close();renderFutures();
  };
  $("futureRebuyForm").onsubmit=e=>{
    e.preventDefault();
    if(typeof withPlannerStorage==="function")return withPlannerStorage(submitRebuy);
    return submitRebuy();
  };
  dialog.showModal();
}
// 분할매수와 같은 기간·시간축 입력 및 회차 미리보기. 초안은 사본에만 적용하고 저장할 때 최신 체결 기록에 시작선·종료가격만 반영한다.
const futureRebuyStageText = stage => stage.directRebuy?`직접 ${stage.directRound}회`:stage.rebuyEnd?"종료가격":movingLineText(stage.name);
const futureRebuyLineText = name => movingLineUnit(name)==="선"?`${parseInt(name)}시간선`:movingLineText(name);
const futureRebuyModeField = direct => `<label class="field"><span>재매수 방식</span><select id="futureRebuyMode"><option value="average"${direct?"":" selected"}>이동평균선 분할</option><option value="direct"${direct?" selected":""}>직접 분할</option></select></label>`;
function openFutureRebuyStartDialog(mode){
  if(mode!=="average"&&futureRebuyOf(state.futures).directPlan)return openFutureDirectRebuyDialog();
  const scope=futureRebuyEditScope(),dialog=$("futureRebuyStartDialog"),f=state.futures,r=futureRebuyOf(f),initial=movingLineName(r.startLine)||movingLineName(futureRebuyStages(r)[0]?.name)||"25선";
  const initialLine=movingLineName(r.endLine),initialEnd=initialLine||(Number(r.endPrice)>0?Number(r.endPrice):""),kind=initialLine?movingLineUnit(initialLine):initialEnd?"direct":"auto";
  const units=[["선","시선 · 60분봉"],["일선","일선"],["주선","주선"],["개월선","월선"]],endUnits=[["direct","직접 가격"],...units,["auto","평균 손절 환율 · 자동"]];
  const options=(list,value)=>list.map(([key,label])=>`<option value="${key}"${value===key?" selected":""}>${label}</option>`).join("");
  dialog.innerHTML=`<form id="futureRebuyStartForm" class="dialog-inner" novalidate><div class="dialog-head"><h2 id="futureRebuyStartTitle">재매수 기준 수정</h2><button class="btn mini ghost" type="button" data-close-rebuy-start>닫기</button></div>
    ${futureRebuyModeField(false)}<div class="future-auto-grid"><div class="field future-auto-start"><span>시작 기준선</span><div class="hold-input"><input id="futureRebuyStartPeriod" type="number" min="1" max="400" step="1" inputmode="numeric" value="${parseInt(initial)}" required aria-label="재매수 시작 이동평균 기간"><select id="futureRebuyStartUnit" aria-label="재매수 시작 이동평균 시간축">${options(units,movingLineUnit(initial))}</select></div><small id="futureRebuyStartPrice"></small></div>
    <div class="field future-auto-start"><span>종료 기준</span><div class="hold-input"><input id="futureRebuyEndPrice" type="number" inputmode="decimal" value="${initialLine?parseInt(initialLine):esc(initialEnd)}" aria-label="재매수 종료 기준 값"><select id="futureRebuyEndUnit" aria-label="재매수 종료 기준 단위">${options(endUnits,kind)}</select></div><small id="futureRebuyStartLimit"></small></div></div>
    <p class="hint future-auto-hint">종료 기준을 직접 가격 또는 시선·일선·주선·월선으로 고르세요. 선택한 종료선의 도달 회차까지 남은 계약을 나누고, 종료 기준 뒤의 회차와 평균 손절 환율 위 회차는 제외합니다. 기존 체결은 그대로 둡니다.</p>
    <div id="futureRebuyStartPreview" class="future-auto-preview" aria-live="polite"></div>
    <p class="future-plan-error" id="futureRebuyStartError" role="alert"></p><div class="dialog-foot"><button class="btn" type="button" data-close-rebuy-start>취소</button><button class="btn primary" type="submit">저장</button></div></form>`;
  const period=$("futureRebuyStartPeriod"),unit=$("futureRebuyStartUnit"),end=$("futureRebuyEndPrice"),endUnit=$("futureRebuyEndUnit"),error=$("futureRebuyStartError");
  $("futureRebuyMode").onchange=()=>openFutureDirectRebuyDialog();
  let lastKind=kind,directValue=initialLine?"":initialEnd,lineValue=String(parseInt(initialLine)||Math.max(25,parseInt(initial)));
  const line=()=>movingLineName(`${Number(period.value)}${unit.value}`);
  const endChoice=()=>endUnit.value==="auto"?"":endUnit.value==="direct"?(moneyInputNumber(end.value)??""):`${Number(end.value)}${endUnit.value}`;
  const syncEnd=()=>{
    const mode=endUnit.value,direct=mode==="direct",auto=mode==="auto";
    end.disabled=auto;end.required=!direct&&!auto;end.setCustomValidity("");
    end.type=direct?"text":"number";end.inputMode=direct?"decimal":"numeric";
    if(direct){end.setAttribute("autocomplete","off");end.setAttribute("data-money","");end.setAttribute("data-money-min","0.0001");end.setAttribute("data-money-step","any");for(const attr of ["min","max","step"])end.removeAttribute(attr);end.value=moneyInputText(end.value);moneyInputValidate(end);}
    else{for(const attr of ["data-money","data-money-min","data-money-step","autocomplete"])end.removeAttribute(attr);end.min="1";end.step="1";if(auto)end.removeAttribute("max");else end.max="400";}
    end.placeholder=auto?"자동":direct?"가격 (원)":"기간 (1~400)";end.setAttribute("aria-label",direct?"재매수 종료가격 (원)":"재매수 종료 이동평균 기간");
  };
  const update=()=>{
    error.textContent="";
    const latest=state.futures,spot=futureDecisionEntry(futureRebuyEditPrices()),g=futureRebuyWithStart(latest,line(),spot,endChoice());
    if(!g){$("futureRebuyStartPreview").innerHTML='<p class="hint">기간은 1~400으로, 종료선은 시작선과 같거나 뒤로 선택하세요. 종료 기준가는 시작 기준가 이상이어야 합니다.</p>';return;}
    const s=futureRebuySummary(futureSignalView(g,futureRebuyEditPrices(),"stages")),start=s.stages[s.active[0]],rows=s.tranches.filter(x=>!x.done&&x.amount>0);
    $("futureRebuyStartPrice").textContent=Number(start?.price)>0?`시작 기준가 ${fmtPrice(start.price)}원`:`시작 기준선 · ${futureUnavailableLine(spot,line())}`;
    $("futureRebuyStartLimit").textContent=s.endLine?s.waitingEnd?`${futureRebuyLineText(s.endLine)} · ${futureUnavailableLine(spot,s.endLine)}`:`종료 기준가 ${fmtPrice(s.endPrice)}원`:s.endPrice?"직접 입력한 가격에서 종료":s.sellAvg>0?`자동 기준 ${fmtPrice(s.sellAvg)}원`:"손절 체결 후 자동 계산";
    const hint=s.rangeError|| (s.waitingStart?"선택한 시작선의 시세를 기다립니다.":s.waitingEnd?"선택한 종료선의 시세를 기다립니다. 시세가 채워지면 해당 선의 도달 회차까지 계산합니다.":!s.sold?"손절하면 판 계약만큼 선택한 범위에 재매수 회차를 나눕니다.":!s.rest?"판 계약을 모두 재매수했습니다.":"");
    $("futureRebuyStartPreview").innerHTML=`<div class="future-auto-preview-head"><strong>${esc(futureRebuyLineText(line()))}${s.endLine?` → ${esc(futureRebuyLineText(s.endLine))}`:"부터 재매수"}</strong><span>${rows.length}회 · 남은 ${s.rest}계약</span></div>${s.above&&!hint?`<p class="hint">평균 손절 ${fmtPrice(s.sellAvg)}원 위 ${s.tranches.filter(x=>x.above).length}회 · ${s.above}계약은 제외합니다.</p>`:""}${hint?`<p class="hint">${hint}</p>`:`<div class="future-auto-preview-table"><div class="future-auto-preview-row head"><span>기준선 · 회차</span><span>재매수 환율</span><span>계약 수</span></div>${rows.map(x=>`<div class="future-auto-preview-row"><span>${esc(s.stages[x.i].rebuyEnd?"종료가격":futureRebuyLineText(s.stages[x.i].name))}${x.i===s.endIndex?' <small>종료</small>':` <small>${x.t+1}차</small>`}</span><span>${x.price>0?`${x.est?"≈":""}${fmtPrice(x.price)}원`:"시세 대기"}</span><strong>${x.amount}계약</strong></div>`).join("")}</div>`}`;
  };
  period.oninput=end.oninput=unit.onchange=update;
  endUnit.onchange=()=>{if(lastKind==="direct")directValue=end.value;else if(lastKind!=="auto")lineValue=end.value;lastKind=endUnit.value;end.type=lastKind==="direct"?"text":"number";end.value=lastKind==="auto"?"":lastKind==="direct"?directValue:lineValue;syncEnd();update();};
  dialog.querySelectorAll("[data-close-rebuy-start]").forEach(b=>b.onclick=()=>dialog.close());
  $("futureRebuyStartForm").onsubmit=e=>{
    e.preventDefault();if(futureRebuyEditScope()!==scope){error.textContent="연결 설정이 바뀌었습니다. 창을 닫고 다시 열어 주세요.";return;}
    const invalid=[period,end].find(el=>!el.disabled&&!el.hidden&&((el.hasAttribute("data-money")&&!moneyInputValidate(el))||!el.checkValidity()));if(invalid){invalid.reportValidity();return;}
    const latest=state.futures,summary=futureRebuySummary(latest);
    if(!futureRebuyOf(latest).directPlan&&line()===initial&&endChoice()===initialEnd&&!summary.rangeError&&!summary.waitingEnd){dialog.close();return;}
    const g=futureRebuyWithStart(latest,line(),futureDecisionEntry(futureRebuyEditPrices()),endChoice());
    if(!g){error.textContent="기간은 1~400, 종료선은 시작선과 같거나 뒤로 선택하세요. 종료 기준가는 시작 기준가 이상이어야 합니다.";return;}
    latest.rebuy=g.rebuy;save(undefined,"futures");dialog.close();setFutureRebuyExpanded(true);setFutureTableOpen("buys",true);renderFutures();
  };
  syncEnd();update();dialog.showModal();
}
function openFutureDirectRebuyDialog(){
  const dialog=$("futureRebuyStartDialog"),r=futureRebuyOf(state.futures),s=futureRebuySummary(state.futures),p=r.directPlan,cur=futureRebuySpotNow(r,futureRebuyEditPrices());
  const qty=p?Math.min(s.rest,Math.max(0,p.contracts-(s.directBought||0)))||s.rest:s.rest,value=v=>v>0?esc(shown(v)):"";
  dialog.innerHTML=`<form id="futureDirectRebuyForm" class="dialog-inner" novalidate><div class="dialog-head"><h2 id="futureRebuyStartTitle">재매수 기준 수정</h2><button class="btn mini ghost" type="button" data-close-rebuy-start>닫기</button></div>
    ${futureRebuyModeField(true)}<p class="hint future-direct-basis">손절 평균 <b>${s.sellAvg?`${fmtPrice(s.sellAvg)}원`:"—"}</b> · 현재 <b>${cur?`${fmtPrice(cur)}원`:"—"}</b> · 미복원 <b>${s.rest}계약</b></p>
    <div class="future-auto-grid future-direct-grid"><label class="field"><span>시작 환율 (원)</span><input id="futureDirectStart" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0.01" data-money-step="0.01" required value="${moneyInputText(value(p?.startPrice||cur))}"></label><label class="field"><span>종료 환율 (원)</span><input id="futureDirectEnd" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0.01" data-money-step="0.01" required value="${moneyInputText(value(p?.endPrice))}"></label>
    <label class="field"><span>분할 횟수</span><input id="futureDirectRounds" type="number" min="1" max="60" step="1" inputmode="numeric" required value="${p?.rounds||Math.min(3,qty)||1}"></label><label class="field"><span>이번 복원 계약 수</span><input id="futureDirectQty" type="number" min="1" max="${s.rest}" step="1" inputmode="numeric" required value="${value(qty)}"></label>
    <label class="field future-direct-condition"><span>매수 조건</span><select id="futureDirectCondition"><option value="up"${p?.condition==="down"?"":" selected"}>올라오면 매수 · 환율 이상</option><option value="down"${p?.condition==="down"?" selected":""}>내려오면 매수 · 환율 이하</option></select></label></div>
    <p class="hint future-auto-hint">손절 평균가 위 회차는 저장해도 매수·알림에서 제외합니다. 선택한 계약만 새 계획에 배분하고 기존 체결은 보존합니다. 나머지 계약은 대기로 남습니다.</p>
    <div id="futureRebuyStartPreview" class="future-auto-preview" aria-live="polite"></div><p class="future-plan-error" id="futureRebuyStartError" role="alert"></p><div class="dialog-foot"><button class="btn" type="button" data-close-rebuy-start>취소</button><button class="btn primary" type="submit" id="futureDirectSave">저장</button></div></form>`;
  const ids=["futureDirectStart","futureDirectEnd","futureDirectRounds","futureDirectQty","futureDirectCondition"],inputs=ids.map(id=>$(id)),error=$("futureRebuyStartError");
  const values=()=>({startPrice:moneyInputNumber(inputs[0].value)??0,endPrice:moneyInputNumber(inputs[1].value)??0,rounds:inputs[2].value,contracts:inputs[3].value,condition:inputs[4].value});
  const initial=JSON.stringify(values());
  const update=()=>{
    error.textContent="";const valid=inputs.slice(0,2).map(el=>moneyInputValidate(el)).every(Boolean),latest=futureRebuySummary(state.futures),v=values(),g=valid&&futureRebuyWithDirect(state.futures,v);$("futureDirectSave").disabled=!g;
    if(!g){$("futureRebuyStartPreview").innerHTML=`<p class="hint">${!latest.rest?"손절 후 남은 미복원 계약이 있어야 설정할 수 있습니다.":Number(v.contracts)>latest.rest?`이번 복원 계약 수는 미복원 ${latest.rest}계약 이하여야 합니다.`:Number(v.rounds)>Number(v.contracts)?"분할 횟수는 이번 복원 계약 수 이하여야 합니다.":Number(v.startPrice)>0&&Number(v.endPrice)>0&&Number(v.rounds)>=1&&Number(v.rounds)<=60&&(v.condition==="down"?Number(v.startPrice)>=Number(v.endPrice):Number(v.startPrice)<=Number(v.endPrice))?"기존 체결을 포함한 재매수 단계는 80개까지입니다. 분할 횟수를 줄여 주세요.":v.condition==="down"?"시작·종료 환율을 입력하세요. 내려오면 매수는 종료 환율을 시작 환율 이하로 정하세요.":"시작·종료 환율을 입력하세요. 올라오면 매수는 종료 환율을 시작 환율 이상으로 정하세요."}</p>`;return;}
    const view=futureRebuySummary(g,futureRebuyPriceStop()),rows=view.tranches.filter(x=>!x.done&&x.amount>0),now=futureRebuySpotNow(futureRebuyOf(state.futures),futureRebuyEditPrices()),due=rows.filter(x=>futureRebuyReached(x,now)).length;
    $("futureRebuyStartPreview").innerHTML=`<div class="future-auto-preview-head"><strong>직접 ${rows.length}회 · 이번 ${v.contracts}계약</strong><span>대기 ${view.unplannedRest}계약</span></div>${view.above?`<p class="hint">손절 평균 ${fmtPrice(view.sellAvg)}원 위 ${view.tranches.filter(x=>x.above).length}회 · ${view.above}계약은 제외합니다.</p>`:""}${due?`<p class="hint future-direct-due">현물 환율에서 이미 ${due}개 회차가 도달 상태입니다. 시작 환율과 매수 조건을 확인하세요.</p>`:""}<div class="future-auto-preview-table"><div class="future-auto-preview-row head"><span>회차</span><span>재매수 환율</span><span>계약 수</span></div>${rows.map(x=>`<div class="future-auto-preview-row"><span>${esc(futureRebuyStageText(view.stages[x.i]))}</span><span>${fmtPrice(x.price)}원 ${v.condition==="down"?"이하":"이상"}</span><strong>${x.amount}계약</strong></div>`).join("")}</div>`;
  };
  inputs.forEach(el=>{el.oninput=update;el.onchange=update;});
  $("futureRebuyMode").onchange=()=>openFutureRebuyStartDialog("average");
  dialog.querySelectorAll("[data-close-rebuy-start]").forEach(b=>b.onclick=()=>dialog.close());
  $("futureDirectRebuyForm").onsubmit=e=>{
    e.preventDefault();const invalid=inputs.find(el=>!el.disabled&&!el.hidden&&((el.hasAttribute("data-money")&&!moneyInputValidate(el))||!el.checkValidity()));if(invalid){invalid.reportValidity();return;}
    const latest=state.futures,now=futureRebuySummary(latest);
    if(futureRebuyOf(latest).directPlan&&now.directBought===0&&initial===JSON.stringify(values())){dialog.close();return;}
    const g=futureRebuyWithDirect(latest,values());if(!g){error.textContent="미복원 계약 수·환율·분할 횟수를 확인하세요. 기존 체결을 포함한 재매수 단계는 80개까지 설정할 수 있습니다.";return;}
    latest.rebuy=g.rebuy;save(undefined,"futures");dialog.close();renderFutures();
  };
  update();dialog.showModal();
}
// 맨 위 보유 카드(화면 표시만, 기록을 바꾸지 않음): 이탈 전 계약 수만큼 칸(1칸 = 1계약)을 처음 보유(초록) · 재매수로 다시 채운 칸(파랑) · 손절로 빈 칸 순서로 그린다.
// 손절하면 오른쪽부터 비고 재매수하면 빈 칸이 다시 채워진다(빈 칸·파랑은 판 계약 수까지). 손절 목표 밖(최소 유지) 칸은 흐리게 둔다.
// 말풍선은 다음에 비거나 채워질 칸(그 회차 계약 수만큼)을 가리킨다. 손절 도달을 먼저 표시하고, 재매수 중에는 다음 재매수 회차를 보여 주되 남은 손절도 계속 확인한다.
// 손절 시점(현물 환율 ≤ 회차 환율)·재매수 시점(현물 환율 ≥ 회차 환율)은 주황. toggle은 신저점 이탈 알림 스위치, trText는 재매수 회차 이름(이스케이프됨).
function futureRebuyTrack(r,s,cur,toggle,trText,fe=null){
  const hold=s.cells,sold=Math.min(s.cutSold,hold),back=Math.min(s.cutRebought,sold),green=hold-sold,filled=green+back,keep=Math.max(0,hold-s.goal),low=Number(r.lowPrice)||0; // 칸 수 = cells(rebuy.js futureRebuySummary)
  const cutPx=v=>`${decimal.format(v)}원`,px2=v=>`${fmtPrice(v)}원`;
  const pct=p=>{const g=(p/cur-1)*100;return `${g>0?"+":""}${new Intl.NumberFormat("ko-KR",{maximumFractionDigits:Math.abs(g)<1?2:1}).format(g)}%`;},gap=p=>cur>0&&p>0?pct(p):"";
  const nextCut=s.ready?s.cuts.find(c=>futureCutRest(c)>0):null,nextTr=s.tranches.find(x=>!x.paused&&!x.done&&x.amount>0);
  const cutDue=futureCutDue(s,cur),buyDue=futureBuyDue(s,cur),showCut=cutDue||(!buyDue&&(!s.started||!nextTr)?nextCut:null),cutQty=showCut?futureCutRest(showCut):0;
  const buyIf=x=>futureRebuyCondition(x)==="down"?"이하":"이상",trPx=x=>Number(x.price)>0?`${x.est?"≈":""}${px2(Number(x.price))}`:"기준가 없음";
  let from=-1,to=-1,bub="",due=false,buy=false;
  if(showCut){from=Math.max(0,filled-cutQty);to=filled;due=!!cutDue;
    bub=due?`손절 시점 · ${futureCutNo(showCut)}회 <b>${cutPx(showCut.price)}</b> ${cutQty}계약`:`${futureCutNo(showCut)===1&&!showCut.recorded?"신저점 이탈 시 1회":`다음 손절 ${futureCutNo(showCut)}회`} <b>${cutPx(showCut.price)}</b>${cutQty>1||showCut.partial?` · ${showCut.partial?"남은 ":""}${cutQty}계약`:""} ${gap(showCut.price)}`;}
  // 빈 칸이 없는데 재매수가 남았으면(이어서 새 손절 전의 미복원 계약) 칸 묶음 없이 말풍선만 마지막 칸에 둔다.
  else if(nextTr){buy=true;if(filled<hold){from=filled;to=Math.min(hold,filled+nextTr.amount);}const p=Number(nextTr.price)||0;due=futureRebuyReached(nextTr,cur);
    bub=`${due?"재매수 시점":"다음 재매수"} ${trText(nextTr)} <b>${trPx(nextTr)}</b>${s.direct?` ${buyIf(nextTr)}`:""} ${due?`${nextTr.amount}계약`:gap(p)}`;}
  const [chipCls,chipText]=!s.ready?["muted",s.rebuyPaused?"재매수 중지":"기준 확인 필요"]:cutDue||buyDue?["warn",cutDue?"손절 시점":"재매수 시점"]:s.rebuyPaused?["muted","재매수 중지"]:s.started&&!s.rest?[nextCut?"muted":"done",nextCut?"손절 대기":"재매수 완료"]
    :s.above&&!nextTr&&(s.started||!nextCut)?["muted","재매수 제외"]:s.direct&&!s.directRest?["muted","이번 계획 완료"]:s.started?["","재매수 진행 중"]:s.sold?nextCut?["","손절 진행 중"]:["","재매수 대기"]:cur>0&&cur<low?["warn","신저점 이탈"]:["muted",cur>0?"신저점 위 대기":"손절 대기"];
  const cell=i=>`<i class="${i<green?i<keep?"h keep":"h":i<filled?"r":"s"}${!buy&&due&&i>=from&&i<to?" due":""}"></i>`,cells=Array.from({length:hold},(_,i)=>i);
  // 다음 회차 칸은 한 묶음(.fr-next)으로 감싸 테두리(손절)·점선(재매수)을 한 번만 그린다(계약이 많아 칸이 좁아도 겹치지 않음).
  const strip=from<0?cells.map(cell).join(""):`${cells.slice(0,from).map(cell).join("")}<span class="fr-next${buy?" buy":""}${due?" due":""}" style="flex:${to-from}">${cells.slice(from,to).map(cell).join("")}</span>${cells.slice(to).map(cell).join("")}`;
  const x=from<0?(buy&&hold?Math.round((hold-0.5)/hold*1e4)/100:0):Math.round((from+to)/2/hold*1e4)/100,dense=hold>60?" tight":hold>30?" dense":"";
  const gapChip=p=>gap(p)?` <span class="fr-gap${p>cur?" up":""}">${gap(p)}</span>`:"";
  const bought=s.tranches.filter(t=>t.done&&t.qty>0&&t.execPrice>0),bq=bought.reduce((n,t)=>n+t.qty,0),buyAvg=bq?bought.reduce((n,t)=>n+t.qty*t.execPrice,0)/bq:0,sellAvg=s.sellAvg?px2(s.sellAvg):"";
  const floorWait=s.goal>0?futureFloorWait(r,fe):null;
  const cutTail=s.started&&nextCut?` · 다시 ${cutPx(nextCut.price)} 이하면 손절 ${futureCutNo(nextCut)}회`:"",aboveText=s.above?`평균 손절 위 ${s.above}계약 제외`:"";
  const note=s.rebuyPaused?futureRebuyPauseText(s):(!s.ready?floorWait?floorWait.long:"신저점 환율·손절 하단·이탈 전 계약 수·손절 비중을 제목 옆 연필에서 확인하세요."
    :s.direct?`직접 분할 ${r.directPlan.contracts}계약 중 ${s.directBought}계약 체결 · ${aboveText?`${aboveText}${s.unplannedRest?` · 계획 밖 대기 ${s.unplannedRest}계약`:""}`:`계획 밖 대기 ${s.unplannedRest}계약`}`
    :s.started&&!s.rest?`손절 ${s.sold}계약 → 재매수 ${s.rebought}계약${sellAvg?` · 평균 손절 ${sellAvg}`:""}${buyAvg?` → 재매수 ${px2(buyAvg)}`:""}`
    :s.started||s.sold&&!nextCut?`손절 ${s.sold}계약${nextCut?"":" 완료"}${sellAvg?` · 평균 ${sellAvg}`:""}${aboveText?` · ${aboveText}`:""}`
    :s.sold?`재매수: ${nextTr?`${trText(nextTr)} <b>${trPx(nextTr)}</b> ${buyIf(nextTr)} ${nextTr.amount}계약${gapChip(Number(nextTr.price)||0)}`:aboveText||"반등 신호가 나오면 판 계약만 되삽니다"}`
    :"손절하면 칸이 오른쪽부터 비고, 재매수하면 빈 칸이 다시 채워집니다.")+(s.ready?cutTail:"");
  const legend=`<div class="fr-legend"><span>처음 보유 <b>${green}</b>${keep&&green?`<small> · 최소 유지 ${Math.min(keep,green)}</small>`:""}</span><span class="r">재매수 <b>${back}</b></span><span class="s">손절로 빈 칸 <b>${sold-back}</b></span></div>`;
  const track=hold?`${bub?`<div class="fr-bub-row" style="--x:${x}%"><span class="fr-bub${due?" due":""}">${bub}</span><span class="fr-arrow${due?" due":""}"></span></div>`:""}<div class="fr-cells${dense}" role="img" aria-label="이탈 전 ${hold}계약 중 보유 ${s.held}계약 · 손절 ${sold}계약 · 재매수 ${back}계약">${strip}</div>${legend}`:"";
  return `<section class="card fr-track" aria-label="보유 계약"><div class="fr-track-body"><div class="fr-track-top"><div><strong>보유 계약</strong><span class="buy-track-chip${chipCls?` ${chipCls}`:""}">${chipText}</span></div><div class="fr-count"><b>${s.held}</b><span>/ ${hold}계약</span></div></div>${track}<p class="fr-note">${hold?note:"이탈 전 계약 수를 넣으면 보유 계약 칸이 생깁니다."}</p></div>
    <div class="fr-track-foot"><span>손절 평균가 <b>${sellAvg||"—"}</b></span>${toggle}</div></section>`;
}
// 하단선(floorLine)을 골랐지만 손절 회차를 나눌 수 없는 이유 {short 짧은 글자, long 안내 문장}. 신저점이 없거나 나눌 수 있으면 null. 화면 글자만 만든다.
// fe(현물 환율)를 주면 봉이 모자라 계산할 수 없는 선인지도 알린다(futureFloorShort).
// 선 이름은 futureFloorLine이 '숫자+시·일·주·월선'으로 정규화한 값만 쓰므로 HTML에 그대로 넣어도 된다(접힌 줄·보유 카드도 같음).
function futureFloorWait(r,fe=null){
  const line=futureFloorLine(r.floorLine),floor=Number(r.floorPrice)||0,low=Number(r.lowPrice)||0,name=movingLineText(line);
  if(!line||!(low>0)||floor>0&&floor<low)return null;
  const short=!(floor>0)&&futureFloorShort(fe,line);
  return floor>0?{short:`하단 ${name}이 신저점 이상`,long:`손절 하단 ${name}(${fmtPrice(floor)}원)이 신저점 환율 이상이라 손절 회차를 나눌 수 없습니다. 제목 옆 연필에서 하단을 다시 정하세요.`}
    :short?{short:`하단 ${name} 계산 불가 · ${short.max}까지`,long:`현물 환율은 봉이 ${short.have}개뿐이라 손절 하단 ${name}을 계산할 수 없습니다. 제목 옆 연필에서 ${short.max} 이하로 고르거나 직접 가격을 넣으세요.`}
    :{short:`하단 ${name} 시세 대기`,long:`손절 하단 ${name}의 시세를 기다립니다. 현물 환율 시세가 채워지면 손절 회차를 나눕니다.`};
}
// 하단선을 고른 기록인데 받은 시세 파일에 그 선 값이 없으면 true(시세를 받기 전·직접 하단은 false). 손절 회차·알림은 저장한 마지막 하단을 그대로 쓰고 화면에만 알린다.
function futureFloorStale(f,r){
  const line=futureFloorLine(r.floorLine);
  return !!line&&Number(r.floorPrice)>0&&typeof priceData==="object"&&!!priceData&&!(priceRound(futureSpotLine(futureDecisionEntry(priceData),line),2)>0);
}
// 접힌 한 줄 {text, due}: 상태 · 다음 손절·재매수 환율 · 보유 계약(실행 뒤). 폰(393px) 한 줄에 들도록 회차·단계 이름·계약 수·현물 환율은 넣지 않는다
// (펼치면 보이고, 현물 환율은 화면 맨 위에 있음). 손절·재매수 시점과 실행 전 신저점 이탈은 주황(due). 진행 상태 이름은 보유 계약 카드 칩과 같다.
function futureRebuyFoldLine(r,s,cur,locked,cutDue,buyDue,fe=null){
  const px=v=>Number(v)>0?`${fmtPrice(v)}원`:"—",cutAt=c=>`${decimal.format(c.price)}원 이하`;
  const trAt=x=>Number(x.price)>0?`${x.est?"≈":""}${fmtPrice(x.price)}원 ${futureRebuyCondition(x)==="down"?"이하":"이상"}`:"기준가 없음";
  const low=Number(r.lowPrice)||0,broken=!locked&&s.ready&&cur>0&&cur<low,nextCut=s.ready?s.cuts.find(c=>futureCutRest(c)>0):null,nextTr=s.tranches.find(x=>!x.paused&&!x.done&&x.amount>0);
  const held=locked&&s.cells?` · 보유 ${s.held}/${s.cells}`:"",floorLine=futureFloorLine(r.floorLine),floorWait=s.goal>0?futureFloorWait(r,fe):null;
  const line=cutDue?`<b>손절 시점</b> · ${cutAt(cutDue)}`:buyDue?`<b>재매수 시점</b> · ${trAt(buyDue)}`
    :s.rebuyPaused?`<b>재매수 중지</b> · ${futureRebuyPauseText(s)}`:!s.goal&&s.hold>0?"손절 목표 0계약 · 펼쳐서 비중을 확인하세요":!s.ready?floorWait?`${floorWait.short} · 펼쳐서 확인하세요`:"기준 미입력 · 펼쳐서 기준을 넣으세요"
    :broken?`<b>신저점 이탈</b> · 다음 손절 ${nextCut?cutAt(nextCut):"없음"}`
    :!locked?`실행 전 · ${px(low)} → ${floorLine?movingLineText(floorLine):px(r.floorPrice)} · 최대 ${s.goal}계약`
    :s.started&&!s.rest?nextCut?`손절 대기 · ${cutAt(nextCut)}`:"재매수 완료"
    :s.above&&!nextTr&&(s.started||!nextCut)?`재매수 제외 · ${nextCut?`손절 ${cutAt(nextCut)}`:`평균 손절 ${px(s.sellAvg)} 위`}`
    :nextCut&&(!s.started||!nextTr)?`손절 진행 중 · ${cutAt(nextCut)}`
    :s.direct&&!s.directRest?`이번 계획 완료 · 대기 ${s.unplannedRest}계약`
    :`${s.started?"재매수 진행 중":"재매수 대기"} · ${nextTr?trAt(nextTr):`남은 ${s.rest}계약`}`;
  return {text:line+held,due:!!(cutDue||buyDue||broken)};
}
function renderFutureRebuy(f){
  const fe=futureDecisionEntry(typeof priceData==="object"?priceData:null); // 하단선 봉 부족 안내(futureFloorShort)
  const r=futureRebuyOf(f),cur=futureRebuySpotNow(r,typeof priceData==="object"?priceData:null),view=futureSignalView(f,typeof priceData==="object"?priceData:null,"stages"),s=futureRebuySummary(view,futureRebuyPriceStop(),cur),locked=futureRebuyLocked(f),pctText=shown(s.sellPct),opt=v=>Number(v)>0?futureShown(v):"",px=v=>Number(v)>0?`${fmtPrice(v)}원`:"—";
  const cutPx=v=>Number(v)>0?`${decimal.format(v)}원`:"—";
  const nextTr=s.tranches.find(x=>!x.paused&&!x.done&&x.amount>0);
  const trName=x=>`<span class="tr-name">${esc(futureRebuyStageText(s.stages[x.i]))}${s.stages[x.i].done||s.stages[x.i].rebuyEnd||s.stages[x.i].directRebuy?"":`<span class="tr-no">${x.t+1}</span>`}</span>`,trText=x=>`${esc(futureRebuyStageText(s.stages[x.i]))}${s.stages[x.i].done||s.stages[x.i].rebuyEnd||s.stages[x.i].directRebuy?"":` ${x.t+1}회차`}`;
  const cutDue=futureCutDue(s,cur),buyDue=futureBuyDue(s,cur),cutKey=cutDue?String(cutDue.k):"",buyKey=buyDue?`${buyDue.i}:${buyDue.t}`:"";
  const un=futureRebuyUnlinked(f),unText=[un.cuts?`손절 ${un.cuts}계약`:"",un.buys?`재매수 ${un.buys}계약`:""].filter(Boolean).join("·");
  const cutsOpen=futureTableOpen("cuts",cutKey),buysOpen=futureTableOpen("buys",buyKey);
  futureCutsOpen=futureRebuyFoldGet("cuts",futureCutsOpen);
  futureBuysOpen=futureRebuyFoldGet("buys",futureBuysOpen);
  futureBuyStagesOpen=futureRebuyFoldGet("stages",futureBuyStagesOpen);
  if(!futureRebuyOpenNow([cutKey&&`cut:${cutKey}`,buyKey&&`buy:${buyKey}`,un.cuts&&"unlinked-cut",un.buys&&"unlinked-buy",(s.overSold||s.overBought)&&"over",s.rangeError&&"range"].filter(Boolean),un)){
    const {text,due}=futureRebuyFoldLine(r,s,cur,locked,cutDue,buyDue,fe);
    $("futureRebuyPanel").innerHTML=`<section class="future-rebuy folded"><details class="card rebuy-fold${due?" due":""}"><summary id="frToggle"><strong>신저점 손절<span class="hide-mobile"> 후 재매수</span></strong><span class="fold-summary" title="${esc(text.replace(/<[^>]+>/g,""))}">${text}</span></summary></details></section>`;
    $("frToggle").onclick=e=>{e.preventDefault();setFutureRebuyExpanded(true);renderFutures();};
    return;
  }
  // 재매수 계산은 futureRebuySummary와 공유한다. 선택한 시작선·시간축 순서와 보존한 체결 인덱스로 표·알림을 연결한다.
  // 분할 손절 표는 분할매도 회차표(purchases.css .purchase-table)와 같다: 회차(아래 남은 계약·도달) · 손절 환율 · 계약(회차 계획) · 체결(누적 체결 계약 입력) · 알림 · 상태(PC만).
  // 체크는 남은 계약까지 완료, 체결 칸은 실제 누적 체결이며 계획보다 적으면 부분 체결(체크 '−')로 그 회차에 남는다.
  // 회차마다 한 줄: 체결한 회차의 손절 환율 칸은 실제 체결 환율(점선, 눌러서 그 자리에서 수정)이다. 반영한 월물은 '손절 완료' 띠에 모아 보이고,
  // 기록한 월물이 지금 보유에 없거나(월물교체 등) 보유에 반영하지 못한 회차만 환율 아래 작은 주황 줄을 둔다. 직접 반영함은 표시하지 않는다.
  // 완료 회차는 '손절 완료' 띠로 접되 표 순서의 마지막 완료 1개(last-done)는 그릴 때마다 골라 남긴다(futureCutsOpen, 화면 상태). 재매수 뒤에도 미완료 회차·부분 체결의 남은 계약을 표시한다.
  const cutRecs=Array.isArray(r.cuts)?r.cuts:[],heldMonth=m=>futureHeld(f,m);
  const cutWarn=rec=>{if(!rec?.month)return rec&&!rec.manual?"보유 미반영":"";const gone=futureCutLegs(rec).map(l=>l.month).filter(m=>!heldMonth(m));return gone.length?`${esc(gone.join("·"))} 보유 없음`:"";};
  // 점선 환율(눌러서 그 자리에서 수정): attrs = 입력칸 data 속성, value = 기록한 값(빈 칸이면 글자 text만 보임)
  const tapPrice=(text,attrs,value,label)=>`<label class="future-tap-price" title="${label} 수정"><span class="price" aria-hidden="true">${text}</span><input ${attrs} type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" value="${moneyInputText(value)}" aria-label="${label}"></label>`;
  const cutDone=s.cuts.filter(c=>c.done),lastDoneCut=cutDone.at(-1);
  const cutMonths=[...new Set(s.cuts.filter(c=>c.recorded).flatMap(c=>futureCutLegs(cutRecs[c.k-1]).map(l=>l.month)).filter(m=>m&&heldMonth(m)))].sort();
  const cutsShown=futureCutsShown(s.cuts,s.ready),cutRows=cutsShown.map(c=>{
    const i=c.k-1,no=futureCutNo(c),rest=futureCutRest(c),due=s.ready&&rest>0&&cur>0&&cur<=c.price,state=c.done?"done":c.partial?"partial":due?"due":"",blocked=!c.recorded&&!c.qty;
    const flag=c.partial?`남은 ${rest}`:due?"도달":"",rec=cutRecs[i],warn=c.recorded?cutWarn(rec):"";
    const price=c.recorded?`${tapPrice(cutPx(c.execPrice||c.price),`data-fcut-price="${i}"`,opt(c.execPrice),`${no}회 손절 체결 환율`)}${warn?`<span class="krw future-row-warn">${warn}</span>`:""}`:`<span class="price">${cutPx(c.price)}</span>`;
    return `<div class="purchase-row${state?` ${state}`:""}${c===lastDoneCut?" last-done":""}"><label class="check" title="남은 계약까지 손절 완료"><input type="checkbox" data-fcut="${i}"${c.done?" checked":""}${c.partial?' data-fcut-partial="true" aria-checked="mixed"':""}${blocked?" disabled":""} aria-label="${no}회 손절 완료"><span class="purchase-round"><b>${no}회</b>${flag?`<small>${flag}</small>`:""}</span></label>
      <div class="stage-price">${price}</div><div class="purchase-qty">${c.recorded?c.plannedQty:c.qty}계약</div><div class="purchase-fill"><input type="number" min="0" step="1" inputmode="numeric" data-fcut-qty="${i}" value="${c.recorded?c.qty:""}" placeholder="0"${blocked?" disabled":""} aria-label="${no}회 손절 누적 체결 계약 수"></div>
      <div class="status${state?` ${state}`:""}">${c.done?"손절 완료":c.partial?"부분 체결":due?"손절 시점":"대기"}</div></div>`;
  }).join("")||'<div class="empty">기준을 입력하면 손절 회차가 계산됩니다.</div>';
  // 반등 단계별 재매수 표도 분할 손절 표와 같다: 회차마다 한 줄(단계·회차 · 재매수 환율 · 계약 · 체결 · 알림 · 상태(PC만)).
  // 배분한(또는 산) 회차가 있는 단계만 표에 두고, 단계 첫 회차 줄의 환율(점선)이 그 단계 기준 환율이며 알림 스위치도 그 줄에 둔다.
  // 평균 손절 환율 위(배분한 뒤 뺀 회차 above 포함)·추정 환율·계획 밖 회차는 흐린 '제외' 줄, 배정 0인 회차는 흐린 줄. 산 회차는 환율 칸이 체결 환율(점선)이고 체결 칸에서 계약 수를 고친다.
  // 평균 손절 위로 뺀 회차만 있는 단계는 알림을 보내지 않으므로 알림 스위치를 두지 않는다.
  // 반영 월물은 '재매수 완료' 띠에 모으고 보유에 없는 월물·미반영만 작은 주황 줄. 배분 없는 단계와 첫 회차를 산 단계의 기준 환율·알림은
  // 맨 아래 '다른 단계' 띠를 펼쳐 고친다(futureBuyStagesOpen). 완료 회차는 접혀도 표 순서의 마지막 완료 1개(last-done)를 그릴 때마다 골라 남기며, 펼침 상태(futureBuysOpen)는 이 기기에서만 기억한다.
  const buyDone=s.tranches.filter(x=>x.done),fillRec=x=>futureFillOf(f,x.i,x.t)?.[0];
  const buyMonths=[...new Set(buyDone.map(x=>fillRec(x)?.month).filter(m=>m&&heldMonth(m)))].sort();
  const stageName=i=>esc(futureRebuyStageText(s.stages[i])),basePx=i=>Number(s.stages[i].price)>0?px(s.stages[i].price):s.est[i]?`≈${px(s.est[i])}`:"기준가";
  const baseInput=i=>s.stages[i].rebuyEnd||s.stages[i].directRebuy?`<span class="price">${basePx(i)}</span>`:tapPrice(basePx(i),`data-fbuy-price="${i}"`,opt(s.stages[i].price),`${stageName(i)} 기준 환율`);
  const order=[...s.stageOrder,...s.stages.map((_,i)=>i).filter(i=>!s.stageOrder.includes(i))];
  const groups=order.map(i=>{const own=s.tranches.filter(y=>y.i===i);return {i,own,rows:[...own,...s.skipped.filter(y=>y.i===i).map(y=>({...y,skip:true}))].sort((a,b)=>a.t-b.t)};});
  const used=s.sold?groups.filter(g=>g.own.some(y=>y.done||y.amount>0||y.above)):[],others=groups.filter(g=>!s.stages[g.i].directRebuy&&(!used.includes(g)||g.rows[0]?.done));
  const lastDoneBuy=used.flatMap(g=>g.rows).filter(y=>y.done&&!y.skip&&!y.above).at(-1);
  const buyRow=(g,y,k)=>{
    const i=g.i,skip=y.skip||y.above,due=!skip&&futureRebuyReached(y,cur),nextUp=y===nextTr,dim=skip||!y.done&&!y.partial&&!y.amount,state=y.done?"done":y.partial?"partial":due?"due":"",bought=y.done||y.partial,rec=bought?fillRec(y):null,warn=rec?cutWarn(rec):"";
    const price=bought?`${tapPrice(px(y.execPrice||y.price),`data-fbuy-exec="${i}:${y.t}"`,opt(y.execPrice),`${trText(y)} 재매수 체결 환율`)}${warn?`<span class="krw future-row-warn">${warn}</span>`:""}`
      :s.stages[i].directRebuy?`<span class="price">${px(y.price)}</span><span class="krw">${futureRebuyCondition(y)==="down"?"이하":"이상"}</span>`:k===0?baseInput(i):`<span class="price">${y.price>0?`${y.est?"≈":""}${px(y.price)}`:"—"}</span>`;
    const why=y.above?"평균 손절 환율 위":y.skip?y.est?"추정 환율이라 제외":s.endPrice&&y.price>=s.endPrice?"종료가격 범위 밖":!s.endPrice&&s.sellAvg&&y.price>s.sellAvg?"평균 손절 환율 위":"계획 밖":"";
    return `<div class="purchase-row${state?` ${state}`:""}${y.paused?" rebuy-paused":""}${y===lastDoneBuy?" last-done":""}${dim?" future-buy-dim":""}"${why?` title="${why}"`:""}><label class="check" title="재매수 완료"><input type="checkbox" data-fbuy="${i}:${y.t}"${y.done?" checked":""}${y.partial?' data-fbuy-partial="true" aria-checked="mixed"':""}${dim?" disabled":""} aria-label="${trText(y)} 재매수 완료"><span class="purchase-round"><b>${trName(y)}</b>${skip?'<small class="future-buy-skip">제외</small>':y.partial?`<small${y.paused?' class="rebuy-pause-label"':""}>남은 ${y.amount}${y.paused?" · 중지":""}</small>`:y.paused?'<small class="rebuy-pause-label">중지</small>':due?"<small>도달</small>":""}</span></label>
      <div class="stage-price">${price}</div><div class="purchase-qty">${dim?"—":`${y.done?y.qty:y.partial?y.qty+y.amount:y.amount}계약`}</div><div class="purchase-fill">${bought?`<input type="number" min="1" step="1" inputmode="numeric" data-fbuy-qty="${i}:${y.t}" value="${y.qty}" aria-label="${trText(y)} 재매수 계약 수">`:""}</div>
      <div class="status${y.paused?"":state?` ${state}`:due||nextUp?" due":""}">${y.done?"재매수 완료":y.paused?"중지":y.partial?"부분 체결":due?"재매수 시점":nextUp?"다음 신호":skip?"안 삼":dim?"배분 없음":"대기"}</div></div>`;
  };
  const otherRow=g=>`<div class="purchase-row future-buy-dim"><label class="check"><input type="checkbox" disabled aria-label="${stageName(g.i)} 배분 없음"><span class="purchase-round"><b><span class="tr-name">${stageName(g.i)}</span></b></span></label><div class="stage-price">${baseInput(g.i)}</div><div class="purchase-qty">—</div><div class="purchase-fill"></div><div class="status">${used.includes(g)?"진행 중":"배분 없음"}</div></div>`;
  const buyRows=used.map(g=>g.rows.map((y,k)=>buyRow(g,y,k)).join("")).join("")||`<div class="empty">${s.sold?"재매수할 회차가 없습니다.":"손절하면 판 계약만큼 재매수 회차를 나눕니다."}</div>`;
  // 제목 아래 기준 한 줄: 신저점 → 하단 · 이탈 전 계약 · 비중 · 실제 회차 수(손절 목표보다 많은 분할은 줄어듦) · 최소 유지(있을 때만)
  // 기준 입력은 제목 옆 연필(openFutureRebuyDialog). 현물 환율은 화면 맨 위 시세·보유 카드에 보이므로, 입력 칸은 현물 시세가 없을 때만 그 창에 둔다.
  // 하단선(floorLine)을 고르면 하단 자리에 선 이름과 시세로 채운 하단 환율을 보인다(시세 대기·신저점 이상이면 그 이유). 나중에 그 선 시세가 빠지면 마지막 값임을 주황 글자로 알린다.
  // 평균 손절 위로 뺀 계약(s.above)은 표 머리에 수를, 표 아래에 이유를 보인다(손익분기는 futures.js 환율 사다리가 분할매수만 반영).
  const aboveSpan=s.above?`<span>평균 손절 ${px(s.sellAvg)} 위 제외 <b>${s.above}계약</b></span>`:"";
  const buyPlanHeader=s.direct?`<div class="future-rebuy-start"><span>직접 분할 <b>${px(r.directPlan.startPrice)} → ${px(r.directPlan.endPrice)}</b></span><span>${r.directPlan.rounds}회 · ${r.directPlan.contracts}계약 · ${r.directPlan.condition==="down"?"내려오면 매수":"올라오면 매수"}</span><span>계획 밖 대기 <b>${s.unplannedRest}계약</b></span>${aboveSpan}</div>`:`<div class="future-rebuy-start"><span>시작 기준선 <b>${esc(futureRebuyLineText(movingLineName(r.startLine)||movingLineName(s.stages[0]?.name)||"25선"))}</b></span>${s.endLine?`<span>종료 기준 <b>${esc(futureRebuyLineText(s.endLine))}</b> · ${s.waitingEnd?"시세 대기":px(s.endPrice)}</span>`:s.endPrice?`<span>종료가격 <b>${px(s.endPrice)}</b></span>`:""}<span>${s.waitingStart?"시작선 시세 대기":"이전 단계 미체결 제외"}</span>${aboveSpan}</div>`;
  const floorLine=futureFloorLine(r.floorLine),floorWait=s.goal>0?futureFloorWait(r,fe):null,floorPx=floorLine?`${esc(movingLineText(floorLine))} ${cutPx(r.floorPrice)}`:cutPx(r.floorPrice);
  const basis=s.ready?`<span class="quote-state">${cutPx(r.lowPrice)} → ${floorPx}</span>${futureFloorStale(f,r)?'<span class="future-floor-stale">시세 없음 · 마지막 값</span>':""}<span>이탈 전 ${s.hold}계약 · ${pctText}% · ${s.cuts.length}분할${s.hold>s.goal?` · 최소 ${s.hold-s.goal}계약 유지`:""}</span>`:`<span>${floorWait?.short||"기준 미입력"} · 이탈 전 ${s.hold}계약 · ${pctText}%</span>`;
  $("futureRebuyPanel").innerHTML=`<section class="future-rebuy"><p class="hint">도달 기준 · 원·달러 현물</p><div class="section-heading"><div class="title-row"><h2><button class="fr-fold-title" type="button" id="frToggle" aria-expanded="true">신저점 손절 후 재매수</button></h2><button class="btn icon-btn" id="frEdit" type="button" aria-label="손절 기준 수정" title="손절 기준 수정">${PENCIL}</button></div><span class="future-rebuy-basis">${basis}</span>${typeof tradeCardSwitch==="function"?tradeCardSwitch("future-rebuy",priceMonth(f,priceData),"달러선물 재매수"):""}</div>
    ${futureRebuyTrack(r,s,cur,"",trText,fe)}
    ${s.rangeError?`<div class="warning">${esc(s.rangeError)}</div>`:""}${s.overSold||s.overBought?'<div class="warning">체결 기록이 손절 목표 또는 판 계약 수를 넘습니다. 실제 체결 수량을 확인하세요.</div>':""}${unText?`<div class="warning">${unText}이 보유 월물·누적 정산손익에 반영되지 않았습니다(연동 전 체크 또는 반영할 보유 월물이 없던 체크). 계좌 기준으로 이미 직접 고쳤다면 '직접 반영함'을 누르세요. <button class="btn mini" type="button" id="frLink">보유 월물에 반영</button> <button class="btn mini" type="button" id="frManual">직접 반영함</button></div>`:""}
    <details class="future-rebuy-details" id="frCuts"${cutsOpen?" open":""}><summary><h2>1. 분할 손절</h2><span>${s.doneCuts} / ${cutsShown.length}회 완료</span></summary><section class="card table-card purchase-table sale-table future-cut-table${futureCutsOpen?"":" hide-completed"} no-alert" id="frCutTable"><div class="purchase-table-head"><span>회차</span><span>손절 환율</span><span>계약</span><span>체결</span><span>상태</span></div>${s.restart&&s.sold>s.cutSold?`<div class="stop-note">이전 손절 ${s.sold-s.cutSold}계약은 평균 손절가·재매수에 포함됩니다.</div>`:""}${cutDone.length?`<button class="completed-fold-bar" id="toggleFutureCuts" type="button" aria-expanded="${futureCutsOpen}" aria-controls="frCutRows"><span>손절 완료 <b>${cutDone.length}회 · ${cutDone.reduce((n,c)=>n+c.qty,0)}계약</b>${cutMonths.length?` · ${cutMonths.map(esc).join("·")} 반영`:""}</span><span class="completed-fold-action" data-completed-action>${futureCutsOpen?"접기":"펼치기"}</span></button>`:""}<div id="frCutRows">${cutRows}</div>${cutDone.length&&cutDone.length===cutsShown.length?'<div class="completed-fold-empty">모든 회차의 손절이 완료되었습니다.</div>':""}${s.started&&s.cuts.some(c=>futureCutRest(c)>0)?'<div class="stop-note">재매수 후에도 회차 환율 이하로 다시 내려오면 남은 손절을 이어갑니다.</div>':""}</section></details>
    <details class="future-rebuy-details" id="frBuys"${buysOpen?" open":""}><summary><h2>2. 반등 단계별 재매수</h2><button class="btn icon-btn" id="frBuyEdit" type="button" aria-label="재매수 기준 수정" title="재매수 기준 수정">${PENCIL}</button><span>잔여 ${s.rest}계약 · ${s.doneTranches} / ${s.tranches.length}회</span></summary><section class="card table-card purchase-table sale-table future-rebuy-table${futureBuysOpen?"":" hide-completed"} no-alert" id="frBuyTable">${buyPlanHeader}${s.rebuyPaused?`<div class="stop-note">재매수 중지 · ${futureRebuyPauseText(s)}</div>`:""}<div class="purchase-table-head"><span>회차</span><span>재매수 환율</span><span>계약</span><span>체결</span><span>상태</span></div>${buyDone.length?`<button class="completed-fold-bar" id="toggleFutureBuys" type="button" aria-expanded="${futureBuysOpen}" aria-controls="frBuyRows"><span>재매수 완료 <b>${buyDone.length}회 · ${buyDone.reduce((n,x)=>n+x.qty,0)}계약</b>${buyMonths.length?` · ${buyMonths.map(esc).join("·")} 반영`:""}</span><span class="completed-fold-action" data-completed-action>${futureBuysOpen?"접기":"펼치기"}</span></button>`:""}<div id="frBuyRows">${buyRows}</div>${s.direct&&!s.directRest&&s.rest&&!s.above?`<div class="completed-fold-empty">이번 계획을 완료했습니다. 대기 ${s.unplannedRest}계약은 재매수 기준에서 새 계획을 정하세요.</div>`:""}${buyDone.length&&!s.rest&&s.tranches.every(x=>x.done||!x.amount)?'<div class="completed-fold-empty">판 계약을 모두 재매수했습니다.</div>':""}${s.above?`<div class="stop-note">평균 손절 환율 ${px(s.sellAvg)} 위 회차는 사지 않고 알림도 보내지 않습니다. 환율별 총손익의 손익분기도 재매수 없이 분할매수만 반영합니다.</div>`:""}${others.length?`<button class="completed-fold-bar future-stage-bar" id="toggleFutureStages" type="button" aria-expanded="${futureBuyStagesOpen}" aria-controls="frStageRows"><span>다른 단계 <b>${others.length}개</b> · 기준 환율</span><span class="completed-fold-action" data-completed-action>${futureBuyStagesOpen?"접기":"펼치기"}</span></button><div id="frStageRows"${futureBuyStagesOpen?"":" hidden"}>${others.map(otherRow).join("")}</div>`:""}<div class="future-rebuy-foot"><button class="btn mini ghost" id="frTimeframes" type="button">＋ 시·일·주·월선 추가</button></div></section></details></section>`;
  if(typeof bindTradeCardSwitch==="function")bindTradeCardSwitch("future-rebuy",priceMonth(f,priceData),renderFutures);
  if(typeof visitAlertCard==="function")visitAlertCard("future-rebuy",priceMonth(f,priceData));
  $("frTimeframes").onclick=()=>{const r=editFutureRebuy(f),stages=completeMovingStages(r.stages);if(stages.length>80){alert("재매수 단계는 80개까지 설정할 수 있습니다.");return;}r.stages=stages;fillPrices({futures:f},futureRebuyEditPrices());save(undefined,"futures");renderFutures();};

  $("frToggle").onclick=()=>{setFutureRebuyExpanded(false);if(typeof leaveAlertCard==="function")leaveAlertCard("future-rebuy");renderFutures();};
  bindFutureTable("cuts",$("frCuts"),cutKey);bindFutureTable("buys",$("frBuys"),buyKey);
  for(const id of ["frCuts","frBuys"])$(id).querySelector("summary").addEventListener("click",e=>{if(e.target.closest("button"))e.preventDefault();}); // 제목 줄의 알림 버튼은 표를 접지 않는다
  const buyFold=$("toggleFutureBuys");if(buyFold)buyFold.onclick=()=>{futureBuysOpen=futureRebuyFoldSet("buys",!futureBuysOpen);$("frBuyTable").classList.toggle("hide-completed",!futureBuysOpen);buyFold.setAttribute("aria-expanded",String(futureBuysOpen));buyFold.querySelector("[data-completed-action]").textContent=futureBuysOpen?"접기":"펼치기";};
  const stageFold=$("toggleFutureStages");if(stageFold)stageFold.onclick=()=>{futureBuyStagesOpen=futureRebuyFoldSet("stages",!futureBuyStagesOpen);$("frStageRows").hidden=!futureBuyStagesOpen;stageFold.setAttribute("aria-expanded",String(futureBuyStagesOpen));stageFold.querySelector("[data-completed-action]").textContent=futureBuyStagesOpen?"접기":"펼치기";};
  const cutFold=$("toggleFutureCuts");if(cutFold)cutFold.onclick=()=>{futureCutsOpen=futureRebuyFoldSet("cuts",!futureCutsOpen);$("frCutTable").classList.toggle("hide-completed",!futureCutsOpen);cutFold.setAttribute("aria-expanded",String(futureCutsOpen));cutFold.querySelector("[data-completed-action]").textContent=futureCutsOpen?"접기":"펼치기";};
  $("frEdit").onclick=()=>openFutureRebuyDialog();$("frBuyEdit").onclick=openFutureRebuyStartDialog;
  // 판 계약을 되돌릴 때(체크 해제·체결 칸 줄임) 되돌릴 월물(마지막에 판 월물부터, futureCutBack) 확인: false = 그 월물로 되돌림,
  // true = 보유에 없는 월물은 두고 기록·누적 정산손익만(unlinkFutureCut 주석), null = 취소.
  // 월물이 모두 보유에 있으면 해제만 묻는다. 없는 월물이 있으면 손절로 모두 판 월물인지(되살림) 월물교체인지(보유는 직접 수정) 차례로 묻는다.
  const cutBack=(i,qty)=>{
    const rec=futureRebuyOf(f).cuts?.[i],back=futureRebuyQty(rec?.contracts)-qty;if(!rec?.month||back<=0)return false;
    const legs=futureCutBack(rec,back),sell=Number(rec.price)||Number(rec.targetPrice),pnl=money(Math.round(legs.reduce((n,l)=>n+(sell-l.settlementPrice)*l.contracts,0)*contractSize));
    const list=legs.map(l=>`${l.month} ${l.contracts}계약(단순평균가 ${fmtPrice(l.settlementPrice)}원)`).join(", "),gone=legs.filter(l=>!heldMonth(l.month)).map(l=>l.month).join("·");
    if(!gone)return qty>0||confirm(`${list}을 보유분에 되돌리고 누적 정산손익에서 이 손절 손익 ${pnl}을 뺄까요?\n그 사이 보유 월물·누적 정산손익을 직접 고쳤다면 되돌린 뒤 값을 확인하세요.`)?false:null;
    if(confirm(`${gone} 월물이 지금 보유에 없습니다.\n손절로 이 월물을 모두 팔았다면 확인을 누르세요. ${list}을 보유에 되돌리고(없는 월물은 다시 만들고) 누적 정산손익에서 이 손절 손익 ${pnl}을 뺍니다.`))return false;
    return confirm(`월물을 교체했다면 확인을 누르세요. 보유에 없는 ${gone}은 그대로 두고 손절 기록과 누적 정산손익(이 손절 손익 ${pnl}을 뺌)만 고칩니다.\n교체한 월물의 계약 수·단순평균가는 계좌를 보고 직접 고치세요.`)?true:null;
  };
  const cutFail="계약 수는 0 이상 정수로, 손절 목표와 재매수 기록 사이에서 입력하세요. 재매수 후에도 남은 손절을 기록할 수 있으며, 보유 월물에 더 뺄 계약이 없으면 늘릴 수 없습니다.";
  // 손절 기록의 손익을 계산할 수 없어 거절했으면(futureCutPnlOk) 계약 수 안내 대신 손절 기록 안내를 보인다.
  const cutFailMessage=i=>{const rec=futureRebuyOf(f).cuts?.[i];return rec?.month&&!futureCutPnlOk(rec)?futureCutRecordWarning:cutFail;};
  const cutUnlinked="판 계약 수만큼 남은 보유 월물(단순평균가 포함)이 없어 손절 기록만 했습니다. 보유 월물을 확인한 뒤 '보유 월물에 반영'을 누르세요.";
  $$("[data-fcut-partial],[data-fbuy-partial]").forEach(input=>{input.indeterminate=true;});
  // 되돌릴 보유가 잘못돼 합칠 수 없으면 확인 창 전에 거절한다(보유에 없는 월물은 확인 뒤 함수가 다시 검사).
  const cutBackBlocked=(i,qty)=>{
    const rec=futureRebuyOf(f).cuts?.[i],back=futureRebuyQty(rec?.contracts)-qty;if(!rec?.month||back<=0)return false;
    if(!futureCutPnlOk(rec)){alert(futureCutRecordWarning);return true;}
    const legs=futureCutBack(rec,back);if(futureCutBackOk(f,legs,true))return false;
    const bad=legs.find(l=>futureHoldingBad(f.positions.find(p=>String(p.month)===l.month)));
    alert(bad?futureRejectMessage(f,bad.month):futurePositionAverageWarning);return true;
  };
  $$("[data-fcut]").forEach(input=>input.onchange=()=>{const i=Number(input.dataset.fcut);
    if(!input.checked&&cutBackBlocked(i,0)){renderFutures();return;}
    const detach=input.checked?false:cutBack(i,0);
    if(detach===null){renderFutures();return;}
    const fresh=input.checked&&!futureRebuyOf(f).cuts?.[i],executionPrice=fresh?futureConfirmExecution(futureRebuyEditPrices(),priceMonth(f,futureRebuyEditPrices())):null;
    if(fresh&&executionPrice===null){renderFutures();return;}
    const done=setFutureCutChecked(f,i,input.checked,detach,executionPrice);
    if(done===false)alert(cutFailMessage(i));else{save(undefined,"futures");if(done==="unlinked")alert(cutUnlinked);}
    renderFutures();});
  onEdit("[data-fcut-qty]",(v,el)=>{const i=Number(el.dataset.fcutQty),t=v.trim(),qty=t===""?0:Number(t);
    if(!Number.isInteger(qty)||qty<0){alert(cutFail);return false;}
    if(cutBackBlocked(i,qty))return false;
    const detach=cutBack(i,qty);if(detach===null)return false;
    const fresh=qty>0&&!futureRebuyOf(f).cuts?.[i],executionPrice=fresh?futureConfirmExecution(futureRebuyEditPrices(),priceMonth(f,futureRebuyEditPrices())):null;
    if(fresh&&executionPrice===null)return false;
    const done=setFutureCutCount(f,i,t,detach,executionPrice);if(done===false){alert(cutFailMessage(i));return false;}if(done==="unlinked")alert(cutUnlinked);},renderFutures,()=>save(undefined,"futures"));
  $$("#futureRebuyPanel input[data-money]").forEach(el=>moneyInputValidate(el));
  onEdit("[data-fcut-price]",(v,el)=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}const i=Number(el.dataset.fcutPrice),done=setFutureCutPrice(f,i,moneyInputNumber(v));
    if(done===false&&futureRebuyOf(f).cuts?.[i]?.month&&!futureCutPnlOk(futureRebuyOf(f).cuts[i]))alert(futureCutRecordWarning);return done;},renderFutures,()=>save(undefined,"futures"));
  const trKey=v=>String(v).split(":").map(Number);
  $$("[data-fbuy]").forEach(input=>input.onchange=()=>{const [i,t]=trKey(input.dataset.fbuy),fill=futureFillOf(f,i,t),rec=fill?.[0];let detach=false;
    if(!input.checked&&rec?.month){const qty=futureRebuyQty(rec.contracts),month=futureRebuyHeldMonth(f,rec.month,qty);
      if(month&&!futurePositionAfterRemoval(f.positions.find(p=>String(p.month)===month),qty,Number(rec[fill[1]]))){alert(futureRejectMessage(f,month,Number(rec[fill[1]])));renderFutures();return;}
      if(month?!confirm(`${month} 보유분에서 재매수 ${qty}계약(체결 환율 ${fmtPrice(rec[fill[1]])}원)을 빼고 단순평균가를 되돌릴까요?\n그 사이 이 월물의 단순평균가를 직접 고쳤다면, 되돌린 뒤 값을 확인하세요.`):!(detach=confirm(`기록한 ${rec.month} 월물이 없거나 보유 계약이 부족합니다.\n보유를 그대로 두고 재매수 체크만 해제할까요?`))){renderFutures();return;}}
    const fresh=input.checked&&!rec,executionPrice=fresh?futureConfirmExecution(futureRebuyEditPrices(),priceMonth(f,futureRebuyEditPrices())):null;
    if(fresh&&executionPrice===null){renderFutures();return;}
    const done=setFutureBuyChecked(f,i,t,input.checked,detach,executionPrice,futureRebuyEditPrices());
    // 부분 체결 회차(기록 월물 있음)는 체크도 기록 월물·기록 체결가로 반영하므로 그 기준으로 안내한다(setFutureBuyChecked → setFutureBuyCount).
    if(done===false){const msg=input.checked&&!rec?.month?futureRejectMessage(f,priceMonth(f,typeof priceData==="object"?priceData:null)):futureRejectMessage(f,rec?.month,Number(rec?.[fill?.[1]]));
      alert(input.checked&&msg===futurePositionAverageWarning?`판 계약 수와 배분된 재매수 수량을 확인하세요. ${msg}`:msg);}
    else{save(undefined,"futures");if(done==="unlinked")alert("보유 월물이 없어 재매수 기록만 했습니다. 보유 월물을 입력한 뒤 '보유 월물에 반영'을 누르세요.");}
    renderFutures();});
  onEdit("[data-fbuy-qty]",(v,el)=>{const [i,t]=trKey(el.dataset.fbuyQty);if(setFutureBuyCount(f,i,t,v)===false){const fill=futureFillOf(f,i,t),rec=fill?.[0],msg=rec?.month?futureRejectMessage(f,rec.month,Number(rec[fill[1]])):futurePositionAverageWarning;
    alert(msg===futurePositionAverageWarning?`계약 수는 1 이상 정수로, 판 계약 수 안에서 입력하세요. 기록한 월물의 보유 계약을 확인하세요. ${msg}`:msg);return false;}},renderFutures,()=>save(undefined,"futures"));
  onEdit("[data-fbuy-price]",(v,el)=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}const n=moneyInputNumber(v)??0;const r=editFutureRebuy(f),stage=r.stages[Number(el.dataset.fbuyPrice)];stage.price=n;markFutureManualLine(r,autoKey(stage.name),n);},renderFutures,()=>save(undefined,"futures"));
  onEdit("[data-fbuy-exec]",(v,el)=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}const [i,t]=trKey(el.dataset.fbuyExec),n=moneyInputNumber(v);
    let done=setFutureBuyExec(f,i,t,n);
    if(done==="old-price"){if(!confirm(futureOldPriceConfirm))return false;done=setFutureBuyExec(f,i,t,n,true);}
    if(done===false){const rec=futureFillOf(f,i,t)?.[0],bad=futureHoldingBad(f.positions.find(p=>String(p.month)===String(rec?.month)));
      alert(rec?.month&&!bad&&!futureRebuyHeldMonth(f,rec.month,futureRebuyQty(rec.contracts))?"체결 환율과 기록한 월물의 보유 계약을 확인하세요.":rec?.month?futureRejectMessage(f,rec.month):futurePositionAverageWarning);return false;}
  },renderFutures,()=>save(undefined,"futures"));
  if($("frLink"))$("frLink").onclick=()=>{const g=futureRebuyLinked(f),held=x=>x.positions.reduce((n,p)=>n+(Number(p.contracts)||0),0);
    // 체결 환율·목표가 없는 미연동 손절(외부 JSON)은 누적 정산손익을 계산할 수 없어 반영하지 않는다(linkFutureCut).
    const noPrice=(futureRebuyOf(f).cuts||[]).some(c=>futureRebuyOpen(c)&&!Number.isFinite(Number(c.price)||Number(c.targetPrice)));
    if(!g){const msg=futureRejectMessage(f,priceMonth(f,typeof priceData==="object"?priceData:null));alert(noPrice?futureCutRecordWarning:msg===futurePositionAverageWarning?`반영할 월물과 보유 계약을 확인하세요. ${msg}`:msg);return;}
    if(!confirm(`보유 ${held(f)}계약 → ${held(g)}계약, 누적 정산손익 ${money(Number(f.baselinePnl)||0)} → ${money(g.baselinePnl)}으로 고칩니다.\n계좌 기준으로 이미 직접 고쳤다면 취소하고 '직접 반영함'을 누르세요.`))return;
    f.positions=g.positions;f.baselinePnl=g.baselinePnl;f.rebuy=g.rebuy;save(undefined,"futures");renderFutures();};
  if($("frManual"))$("frManual").onclick=()=>{if(!confirm(`${unText}을 계좌 기준으로 직접 고친 것으로 표시하고 이 안내를 닫을까요?\n보유 월물·누적 정산손익은 바꾸지 않습니다.`))return;markFutureRebuyManual(f);save(undefined,"futures");renderFutures();};
}
