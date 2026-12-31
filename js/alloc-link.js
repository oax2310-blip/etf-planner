// 플래너 체결의 자산 배분 연결 화면·계좌 선택·결과 알림. 계산은 assets-calc.js, 기록·동기화는 assetStore.
// 기능 규칙은 해당 함수 주석, 공통 작업 규칙은 AGENTS.md.
const allocLink = (()=>{
const allocOf=()=>assetStore.doc?.allocation||null;
// 백업은 원형을 보존하되, 원장 계산은 비어 있지 않은 문자열만 시각으로 해석한다.
function tradeTime(at){return typeof at==="string"&&at.trim()?Date.parse(at):NaN;}
const hasTradeTime=at=>at!=null&&(typeof at!=="string"||!!at.trim());
const allAllocItems=a=>(a?.groups||[]).flatMap(g=>g.items||[]);
function uniqueAllocItem(a,id){
  if(typeof id!=="string"||!id.trim())return null;
  const matches=allAllocItems(a).filter(it=>it.id===id);
  return matches.length===1?matches[0]:null;
}
function tradeItemsUnique(a,rec){
  const items=Array.isArray(rec?.items)?rec.items:[];
  return items.every(e=>typeof e?.id==="string"&&e.id.trim()&&allAllocItems(a).filter(it=>it.id===e.id).length<=1);
}
// 원본이 바뀌기 전에 기존 반영과 새 계좌를 같은 기준으로 검사한다. 반영 기록 자체가 없는 옛 체결은 허용한다.
const tradeAccountsSafe=(a,keys,ids=[])=>keys.every(key=>tradeItemsUnique(a,a?.trades?.[key]))&&ids.every(id=>uniqueAllocItem(a,id));
function prepareTrade(key,ids=[]){
  assetStore.absorbLocal?.();
  if(typeof tradeStorage==="object"&&tradeStorage.pending()){toast(tradeStorage.message);return false;}
  const keys=Array.isArray(key)?key:[key],a=allocOf();
  if(tradeAccountsSafe(a,keys,ids))return true;
  toast("기존 체결 또는 자산 계좌를 구분할 수 없습니다. 기록을 확인해 주세요.");
  return false;
}
function buyKeyOwnerUnique(a,id){
  return !!uniqueAllocItem(a,id)&&!allAllocItems(a).some(it=>it.id!==id&&typeof it.id==="string"&&
    (it.id.startsWith(id+":")||id.startsWith(it.id+":")));
}
const nf1=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:1}), nf2=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:2}), nf8=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:8});
const man=v=>`${nf1.format(Math.round((Number(v)||0)*10)/10)}만원`, pc=v=>`${(Math.abs(v)<1?nf2:nf1).format(v)}%`;
const qty=(n,it)=>`${nf8.format(n)}${linkStep(it)<1?" BTC":"주"}`;
const sign=d=>d<0?"−":"+";
// 계좌 줄 삭제 시 자산 화면·분할매수가 같은 계획·체결 키·목표 이전 규칙을 쓴다. dry는 확인 문구용 읽기 전용이다.
// 계획은 기준·실제 코드 쌍이 같은 줄에만 옮긴다. 기준 코드가 없으면 실제 코드가 있는 동일 쌍도 허용하고, 두 코드 모두 없으면 옮기지 않는다.
function keepBuyPlans(alloc, removed, dry=false){
  const all=(alloc.groups||[]).flatMap(g=>g.items||[]), ids=new Set([...removed].map(it=>it.id)), taken=new Set(all.filter(it=>it.buyPlan&&!removed.has(it))), out={moved:[],lost:[]};
  const trades=alloc.trades||{},keys=Object.keys(trades),changes=[];
  const blocked=()=>({moved:[],lost:[],blocked:true});
  if([...removed].some(it=>!uniqueAllocItem(alloc,it.id)&&(it.buyPlan||keys.some(key=>
    key.startsWith(`buy:${it.id}:`)||Array.isArray(trades[key]?.items)&&trades[key].items.some(e=>e?.id===it.id)))))return blocked();
  for(const from of all.filter(it=>it.buyPlan&&removed.has(it))){
    const plan=from.buyPlan, code=linkTicker(from.ticker), trade=linkTicker(assetTradeTicker(from)), rank=new Map();
    for(const id of [...(Array.isArray(plan.buyPriority)?plan.buyPriority:[]),from.id])if(!rank.has(id))rank.set(id,rank.size);
    const prefix=`buy:${from.id}:`,linked=keys.filter(k=>k.startsWith(prefix));
    if(!buyKeyOwnerUnique(alloc,from.id)||!tradeAccountsSafe(alloc,linked))return blocked();
    const same=(code||trade)?all.filter(it=>!removed.has(it)&&linkTicker(it.ticker)===code&&linkTicker(assetTradeTicker(it))===trade):[];
    const to=same.some(it=>taken.has(it))?null:same.sort((x,y)=>(rank.get(x.id)??Infinity)-(rank.get(y.id)??Infinity))[0];
    if(!to){out.lost.push(from);continue;}
    const moves=linked.map(key=>[key,`buy:${to.id}:${key.slice(prefix.length)}`]);
    if(!buyKeyOwnerUnique(alloc,to.id)||keys.some(key=>key.startsWith(`buy:${to.id}:`)))return blocked();
    taken.add(to);out.moved.push({from,to});changes.push({from,to,plan,moves});
  }
  if(dry)return out;
  for(const {from,to,plan,moves} of changes){
    const order=Array.isArray(plan.buyPriority)?plan.buyPriority.filter(id=>!ids.has(id)):[];
    if(order.length)plan.buyPriority=order;else delete plan.buyPriority;
    to.buyPlan=plan;delete from.buyPlan;
    for(const [oldKey,newKey] of moves){trades[newKey]=trades[oldKey];delete trades[oldKey];}
  }
  return out;
}
// 목표는 같은 그룹·소분류의 같은 기준 코드끼리 합산한다. 기준 코드가 모두 비었을 때만 실제 코드로 구분한다.
function keepTargets(alloc, removed, moved, dry=false){
  const out=[];
  for(const g of alloc.groups||[])for(const from of g.items||[]){
    const target=finite(from.target), code=linkTicker(from.ticker), trade=linkTicker(assetTradeTicker(from));if(!removed.has(from)||target===null||!(code||trade))continue;
    const same=(g.items||[]).filter(it=>!removed.has(it)&&linkTicker(it.ticker)===code&&(code||linkTicker(assetTradeTicker(it))===trade)&&(it.section||"")===(from.section||""));
    const to=same.find(it=>it.buyPlan||moved.some(m=>m.to===it))||same[0];if(!to)continue;
    out.push({from,to,target});if(dry)continue;
    to.target=Math.round(((finite(to.target)||0)+target)*1e8)/1e8;delete from.target;
  }
  return out;
}
function summary(ticker, ownId=null){const a=allocOf();return a?linkSummary(a,assetStore.prices,ticker,ownId):null;}
// 계획 화면 한 줄: 현재 비중(연결 종목 합계) / 목표 비중 · 목표 도달(±0.5만원)·목표까지·목표 초과 금액. 분할매수 줄(purchases.js purchaseHeading)과 같은 글자이며 계좌별 금액은 title로만 보인다. 연결 종목이 없으면 빈 글자.
// 목표는 자산 배분 목표(linkSummary — 분할매수와 같은 규칙)를 그릴 때마다 읽으며, 자산 배분이 바뀌면 분할매도·재매수 화면이 다시 그린다(assetStore.subscribe).
function line(ticker, ownId=null){
  const s=summary(ticker,ownId);if(!s)return "";
  const names=s.rows.map(r=>`${r.it.name} ${man(r.value)}`).join("\n");
  const target=s.target!==null?` / 목표 ${pc(s.target)}${s.scope==="section"?" (소분류)":""}`:" · 목표 미입력";
  const gap=s.gap===null?"":Math.abs(s.gap)<.5?" · 목표 도달":s.gap>0?` · 목표까지 ${man(s.gap)}`:` · 목표 초과 ${man(-s.gap)}`;
  return `<p class="alloc-link" title="${esc(names)}"><span>현재 ${pc(s.pct)}${target}${gap}</span></p>`;
}
// 보유량 가져오기: linkSummary의 같은 거래 단위 수량 합(shares) 또는 평가액 합(value, 만원)과 설명(text). 연결 종목이 없으면 null.
function holding(ticker){
  const s=summary(ticker);if(!s)return null;
  const who=s.rows.length>1?`${s.rows.length}개 계좌`:s.rows[0].it.name;
  return {shares:s.shares,value:Math.round(s.value*10)/10,fx:s.fx,text:`${who} ${s.shares!==null?qty(s.shares,s.rows[0].it):man(s.value)}`};
}
// 연결 보유 카드의 화면 전용 손익. itemProfit의 실제 종목·평균가 통화를 그대로 사용한다.
// 그룹 손익(assets.js)처럼 양수 보유만 합산하고, 수량 없는 금액 보유는 전체 개수에만 넣는다.
// 달러 매입금액·손익은 화면 allocationSummary의 현재 환율로 원화 환산(환차손익 제외), 환율이 없으면 달러를 뺀다.
// 손익률은 합산 손익 ÷ 합산 매입금액. 만원 소수 첫째 자리에서 0이 되는 금액은 부호·색을 뺀다.
// 손익률은 소수 둘째 자리로 보이므로, 그 자리에서 반올림한 값으로 부호·색을 정한다(0 < |손익률| < 0.005%면 부호·색 없는 0%).
const profitRound2=v=>typeof v==="number"?Math.sign(v)*Math.round(Math.abs(v)*100)/100||0:v;
const profitColor=v=>{v=profitRound2(v);return v>0?"profit-gain":v<0?"profit-loss":"";};
const profitRate=v=>{if(v===null)return "—";v=profitRound2(v);return `${v>0?"+":v<0?"−":""}${nf2.format(Math.abs(v))}%`;};
const profitAmount=v=>Math.sign(v)*Math.round(Math.abs(v)/1e4*10)/10||0;
const profitMoney=v=>`<b class="${profitColor(v)}">${v>0?"+":v<0?"−":""}${man(Math.abs(v))}</b>`;
const profitPercent=v=>`<b class="${profitColor(v)}">${profitRate(v)}</b>`;
// 합산 손익 값: holdingsProfitLine(분할매도 연결 보유)과 분할매수 계좌 상자 맨 윗줄이 같은 값을 쓴다. 합산할 보유가 없으면 null.
const profitSigned=v=>`${v>0?"+":v<0?"−":""}${man(Math.abs(v))}`;
function holdingsProfit(items,fx){
  let count=0,eligible=0,cost=0,profit=0,missingFx=false,hasUsd=false;
  for(const it of items){
    const p=itemProfit(it,assetStore.prices,fx);
    if(!(p.shares>0||p.shares===null&&plus(it.amount)))continue;
    count++;
    if(!(p.shares>0&&p.cost>0&&p.profit!==null))continue;
    if(p.currency==="USD"){hasUsd=true;if(!plus(fx)){missingFx=true;continue;}}
    const rate=p.currency==="USD"?fx:p.currency==="KRW"?1:null;if(rate===null)continue;
    cost+=p.cost*rate;profit+=p.profit*rate;eligible++;
  }
  if(!eligible)return null;
  const tip=[`평균매수가·수량·현재가가 있는 보유 ${count}개 중 ${eligible}개 합산`];
  if(missingFx)tip.push("환율 없음 · 달러 종목 합산 제외");
  else if(hasUsd)tip.push(`달러 종목은 현재 환율 ${nf2.format(fx)}원으로 환산 · 환차손익 제외`);
  const amount=profitAmount(profit),rate=cost>0?profit/cost*100:null;
  return {count,eligible,missingFx,cost,amount,rate,amountText:profitSigned(amount),rateText:profitRate(rate),amountTone:profitColor(amount),rateTone:profitColor(rate),tip:tip.join(" · ")};
}
function holdingsProfitLine(items,fx){
  const t=holdingsProfit(items,fx);if(!t)return "";
  return `<span class="sale-linked-profit" title="${esc(t.tip)}">손익 ${profitMoney(t.amount)} ${profitPercent(t.rate)}${t.eligible<t.count?` · ${t.eligible}/${t.count}개`:""}${t.missingFx?" · 환율 없음":""}</span>`;
}
// 계좌 한 줄 손익 값: holdingProfitLine과 같은 계산(평균가 글자 없이). 보유 수량이 없거나 0이면 null,
// 손익을 셀 수 없으면 status(평균매수가 미입력·시세/환율 대기), 달러 환율이 없으면 status '환율 대기'와 현지 통화 손익률만.
function holdingProfit(it,fx){
  const p=itemProfit(it,assetStore.prices,fx);if(!(p.shares>0))return null;
  if(p.averagePrice===null)return {status:"평균매수가 미입력"};
  if(p.profit===null)return {status:`${p.q&&p.fx===null?"환율":"시세"} 대기`};
  const rate=p.currency==="USD"?plus(fx):1,rateInfo={rateText:profitRate(p.rate),rateTone:profitColor(p.rate)};
  if(rate===null)return {status:"환율 대기",...rateInfo};
  const amount=profitAmount(p.profit*rate);
  return {amountText:profitSigned(amount),amountTone:profitColor(amount),...rateInfo};
}
// 보유 수량이 없거나 0이면 줄을 만들지 않는다. 달러는 원화 손익과 현지 통화 손익률을 함께 보인다.
// 달러 평균가는 소수 첫째 자리까지(반올림해 0이면 원래 자릿수) 보인다. 원화는 정수.
function holdingProfitLine(it,fx){
  const p=itemProfit(it,assetStore.prices,fx);if(!(p.shares>0))return "";
  if(p.averagePrice===null)return '<small class="sale-holding-profit">평균매수가 미입력</small>';
  const averageText=p.currency==="USD"?`$${(Math.round(p.averagePrice*10)>0?nf1:nf8).format(p.averagePrice)}`:priceText(p.averagePrice,p.currency);
  const average=`평균 ${esc(averageText)}`,rate=p.currency==="USD"?plus(fx):1;
  const result=p.profit===null?`손익 ${p.q&&p.fx===null?"환율":"시세"} 대기`:rate===null?`손익 환율 대기 ${profitPercent(p.rate)}`:`손익 ${profitMoney(profitAmount(p.profit*rate))} ${profitPercent(p.rate)}`;
  return `<small class="sale-holding-profit">${average} · ${result}</small>`;
}
// ---------- 알림 줄 ----------
let toastEl=null,toastTimer=0,toastMotion=null,toastMoved=null,toastPress=null,toastPressAt=-Infinity,toastWait=false;
let toastSeen=null,toastEnd=false,toastHeld=false,toastTurn=false,toastSizes=null; // 끝을 보고 있는지: 아래 toastEnd 설명
// 분할매수 탭은 아래 여백이 좁아 페이지 끝의 마지막 회차·안내 글이 알림 자리에 온다. 떠 있는 동안만 알림 높이를 아래 여백에 더하고(--toast-lift, css/purchases.css),
// 페이지 끝을 보고 있을 때만 그만큼 올렸다가 사라질 때 되돌린다. 알림이 이어지면 올린 채로 두어 다시 움직이지 않는다.
const TOAST_GAP=4,TOAST_PAD=15; // 상자와 알림 사이 간격, 상자 안쪽 아래 여백(여기까지는 화면 밖이어도 마지막 줄이 다 보인다)
const TOAST_MOVE_MS=200,TOAST_AIM_MS=250,TOAST_REST_MS=700; // 올리고 내리는 시간, 옮겨진 자리를 보고 다시 겨누는 데 걸리는 시간, 이어 누르기가 끝났다고 보는 시간
// 분할매수 화면이 없는 페이지(자산)에서는 알림만 띄운다.
const toastRoot=()=>document.getElementById?.("buysView")&&document.documentElement||null;
const toastShown=()=>!!toastEl?.classList.contains("show");
const toastLastBox=()=>{const box=document.getElementById("purchaseMain")?.lastElementChild;return box?.getClientRects().length?box:null;};
const toastLift=()=>parseFloat(toastRoot().style.getPropertyValue("--toast-lift"))||0;
// 알림 때문에 내용을 옮기는 일은 모두 여기서 프레임마다 직접 한다. 브라우저의 부드러운 스크롤에 맡기면 누가 옮겼는지·언제 끝났는지 알 수 없고, 그동안 사용자의 휠도 무시된다.
// step(k)은 k(0~1)만큼 옮기고, 그만두려면 false를 돌려준다. 숨은 탭에서는 프레임이 오지 않으므로 바로 끝까지 옮긴다.
// 움직이기 전에 겨눈 누르기가 다른 회차에 닿지 않게, 실제로 옮긴 때(at)·자리(y)·거리(px)만 toastMoved에 적는다. 이때 이미 누르고 있었거나
// 그 뒤 TOAST_AIM_MS 안에 시작한 누르기는 어긋난 것(toastPress.stale)이라 클릭을 버린다. 사용자 스크롤·새 알림·떼는 신호로는 이 시간이 늘지 않는다.
function toastMove(step,instant){
  const start=performance.now();
  const run=toastMotion=finish=>{
    if(toastMotion!==run)return;
    const k=finish===true?1:Math.min(1,(performance.now()-start)/TOAST_MOVE_MS),before=scrollY;
    if(step(k*(2-k))===false||k===1)toastMotion=null;else requestAnimationFrame(run);
    const px=Math.abs(scrollY-before),now=performance.now();if(!px)return;
    toastSeen.y=scrollY;
    toastMoved={at:now,y:scrollY,px:px+(toastMoved&&now-toastMoved.at<TOAST_AIM_MS?toastMoved.px:0)};if(toastPress)toastPress.stale=true;
  };
  run(instant||document.hidden||matchMedia("(prefers-reduced-motion:reduce)").matches);
}
// 끝(마지막 회차)을 보고 있는지는 위치·크기나 누른 버튼으로 추측하지 않고, 배치를 바꾼 쪽이 누구인지로 정한다. 돌릴 때는 toastEnd만 본다.
// - 사용자가 스크롤함: 그 자리에서 다시 잰다. 한 화면에 다 들어와 내리지 않은 것(알림 높이만큼만 올라감)은 끝을 보러 간 것이 아니다.
// - 사용자가 보기를 바꿈(완료 회차 펼치기·접기, 계좌 상자, 메모, 계획 바꾸기): purchases.js가 그 동작을 viewAction으로 실행해 알려 준다. 실제로 높이가 바뀌었으면 그만둔다.
//   직접 스크롤하거나 체결을 저장하기 전에는 다시 켜지 않는다. 다른 계획이 그려지거나(leaveView) 다른 화면 탭으로 옮겨 회차표가 숨어도 그만둔다.
// - 그 밖은 모두 프로그램이 바꾼 것(저장 뒤 다시 그리기, 알림 없는 가격 확인·동기화, 그래프, 알림이 옮긴 것, 회전): 보고 있던 것이 그대로다. 저장이면 새 끝에 다시 맞춘다.
//   알림이 없을 때는 끌려갈 일이 없으므로, 바뀐 화면에서도 페이지 맨 끝에 닿아 있는지만 다시 본다(접거나 계획을 골라 짧아진 경우, 높이가 같은 계획).
// toastHeld는 누르기 직전에 마지막 줄이 보였고 그 뒤 스크롤하거나 보기를 바꾸지 않았는지다. 저장으로 줄이 늘어 밀려나도 올리려고 따로 적는다.
// toastSeen은 스크롤이 사용자가 한 것인지 가리려고 적어 둔 위치·폭·내용 높이다.
const toastVisible=()=>(toastLastBox()?.getBoundingClientRect().bottom??Infinity)<=innerHeight+TOAST_PAD;
const toastBottom=()=>Math.max(0,toastRoot().scrollHeight-innerHeight-toastLift()); // 알림이 늘린 여백을 뺀 페이지 끝
const toastHeight=()=>document.getElementById("buysView").getBoundingClientRect().height;
const toastMark=()=>{toastSeen={y:scrollY,width:innerWidth,height:toastHeight()};};
// 보기가 바뀌어 끝 따라가기를 그만둔다. 올리던 중이면 옛 화면에서 잰 만큼 더 올리지 않고, 바뀐 화면에서도 마지막 줄이 보일 때만 가려지는 만큼 새로 올린다.
const toastLeave=()=>{
  if(!toastSeen)return; // 화면을 지켜보지 않는 곳(아래 addEventListener 참고)
  toastEnd=toastHeld=toastTurn=false;
  if(toastRaising()){toastMotion=null;toastWait=true;requestAnimationFrame(toastFollow);}
  else requestAnimationFrame(toastLook); // 높이가 같은 계획으로 바뀌면 아래 감시가 울리지 않으므로 다 그린 뒤 여기서 다시 본다
};
// 알림이 없을 때는 페이지 맨 끝에 닿아 있는지만 본다.
const toastLook=()=>{if(!toastShown()&&toastLastBox())toastEnd=scrollY>=toastBottom()-1;};
// 회차표의 동작 하나를 실행한다(purchases.js viewAction). saves는 체결을 저장하는 동작으로, 그 자리에서 줄이 늘거나 줄어도 보기를 바꾼 것이 아니다.
function toastAct(run,saves=false){
  if(!toastSeen)return run();
  if(saves){toastEnd||=toastHeld&&scrollY>=toastLift()+1;return run();} // 알림이 뜨지 않는 저장(가격 확인)도 누르기 직전에 보던 끝을 이어 본다
  const before=toastHeight();
  try{return run();}finally{if(toastHeight()!==before)toastLeave();}
}
const toastRaising=()=>!!toastMotion&&toastShown(); // 알림이 떠 있는 동안의 이동은 올리는 것뿐이다
// 뒤 알림이 더 짧아도 떠 있는 동안에는 줄이지 않는다(내용이 다시 내려오지 않게).
const toastFit=()=>{if(toastShown())toastRoot().style.setProperty("--toast-lift",Math.max(toastLift(),toastEl.offsetHeight+TOAST_GAP)+"px");};
// 알림의 제자리(나타나는 움직임 제외)와 마지막 상자 끝을 비교해 덮이는 만큼만 올린다.
function toastRaise(instant,keep){
  const box=toastLastBox();if(!box||!toastShown())return;
  const by=box.getBoundingClientRect().bottom+TOAST_GAP-(innerHeight-(parseFloat(getComputedStyle(toastEl).bottom)||0)-toastEl.offsetHeight);
  const from=scrollY;let at=from;toastEnd=keep&&from+Math.max(0,by)>=toastLift()+1;if(by<1)return;
  toastMove(k=>{
    if(!toastLastBox()||scrollY<=at-1)return false; // 놓아 둔 자리보다 위면 사용자가 올린 것이고, 상자가 없으면 다른 탭으로 옮긴 것이다
    if(scrollY<from+by*k)scrollTo({top:from+by*k,behavior:"auto"});
    at=scrollY;
  },instant);
}
function toastFollow(){
  if(!toastWait)return;toastWait=false;
  if(!toastLastBox()||!toastShown())return;
  if(toastHeld||toastTurn||toastVisible())toastRaise(toastTurn,toastHeld||toastEnd);else toastEnd=false;
}
function toastLower(){
  const reset=()=>toastRoot().style.removeProperty("--toast-lift");
  const by=toastLastBox()?scrollY-toastBottom():0;toastTurn=false;
  if(by<1){reset();return;} // 늘린 여백에 걸치지 않았으면 되돌려도 움직이지 않는다
  toastMove(k=>{
    const y=toastBottom()+by*(1-k);if(toastLastBox()&&scrollY>y)scrollTo({top:y,behavior:"auto"}); // 그사이 사용자가 더 올렸으면 건드리지 않는다
    if(k===1)reset();
  });
}
if(typeof addEventListener==="function"&&toastRoot()){ // 화면 없이 계산만 불러오는 곳(테스트)에서는 붙이지 않는다
  const on=(types,run)=>types.forEach(type=>addEventListener(type,run,{capture:true,passive:true}));
  toastMark();
  on(["pointerdown","keydown","wheel"],event=>{
    if(!toastRaising())toastEnd&&=toastVisible(); // 누른 것만으로 켜지는 않는다. 올리는 중에는 마지막 줄이 아직 올라오지 않았을 수 있다
    toastHeld=toastEnd||toastVisible();
    toastTurn=false;if(event.type==="pointerdown"){toastPressAt=event.timeStamp;toastPress={stale:!!toastMoved&&event.timeStamp-toastMoved.at<TOAST_AIM_MS};} // 화면이 바빠 늦게 전해져도 누른 때로 판정
  });
  // 터치는 뗄 때 mousedown(입력 칸 초점)과 click이 뗀 자리로 온다. 키보드·보조 기기의 클릭(detail 0)은 자리를 겨눈 것이 아니라 그대로 둔다.
  for(const type of ["mousedown","click"])addEventListener(type,event=>{
    const press=event.detail?toastPress:null;if(event.detail&&type==="click")toastPress=null;
    if(press?.stale&&event.target.closest?.("#purchaseMain")){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  addEventListener("scroll",()=>{
    if(toastMoved&&toastMoved.y-scrollY>=toastMoved.px)toastMoved=null; // 알림이 옮긴 만큼 이상을 사용자가 직접 올렸으면 그 뒤의 누르기는 새로 겨눈 것이다
    // 코드가 옮긴 자리이거나 올리는 중에 더 내려간 것은 사용자가 보는 곳을 바꾼 것이 아니다. 폭·높이가 바뀌며 브라우저가 옮긴 것도 아니다(아래에서 새로 적는다).
    if(toastRaising()?scrollY>toastSeen.y-1:scrollY===toastSeen.y){toastSeen.y=scrollY;return;}
    if(toastSeen.width!==innerWidth||toastSeen.height!==toastHeight())return;
    toastSeen.y=scrollY;toastEnd=toastVisible()&&scrollY>=toastLift()+1;toastHeld=false;
  },{passive:true});
  document.addEventListener("visibilitychange",()=>{if(document.hidden){toastFollow();toastMotion?.(true);}}); // 탭을 떠날 때 끝내 돌아온 뒤에는 움직이지 않게 한다
  // 화면 회전: 끝까지 내려 보고 있었을 때만 새 폭의 끝에 다시 맞춘다. 한 화면에 다 들어와 내리지 않았던 경우(올린 만큼만 내려감)와 중간·맨 위는 그대로 둔다.
  // 맞추기는 아래 ResizeObserver가 한다. 그래프는 조금 뒤 새 폭으로 다시 그려지므로(purchases.js) 화면을 건드리기 전까지는 높이가 바뀔 때마다 맞춘다(toastTurn).
  addEventListener("resize",()=>{
    if(toastSeen.width===innerWidth){if(toastTurn)toastRaise(true,true);return;} // 돌린 뒤 높이만 또 바뀐 경우. 표 크기는 그대로라 아래 감시로는 알 수 없다
    if(toastShown()){toastMotion=null;toastTurn||=toastEnd;} // 옛 폭에서 잰 만큼 올리던 것은 그만둔다. 한 번 맞추기 시작했으면 화면을 건드리기 전까지 다시 돌려도 이어 간다
    toastEnd=toastTurn;toastHeld=false;toastMark();
  });
  // 탭 이동·화면 회전·다시 그리기로 줄 수나 표 높이가 바뀔 때. 화면을 다시 그리면 안쪽(#purchaseMain)은 새 요소로 바뀌므로 그대로 남는 #buysView를 본다.
  if(typeof ResizeObserver==="function"){
    toastSizes=new ResizeObserver(()=>{
      toastFit();
      if(!toastLastBox())toastLeave();
      else if(toastTurn)toastRaise(true,true);
      else toastLook();
      toastMark();
    });
    toastSizes.observe(document.getElementById("buysView"));
  }
}
// 이어 누르는 중(가격 확인을 연달아 누를 때 등)에 화면을 내리면 옮겨진 자리의 누르기가 버려지므로(toastPress.stale), 내려야 하는 경우에는 손을 멈출 때까지 알림을 그대로 둔다.
function toastHide(){
  const rest=toastRoot()&&toastLastBox()&&scrollY-toastBottom()>=1?toastPressAt+TOAST_REST_MS-performance.now():0;
  if(rest>0){toastTimer=setTimeout(toastHide,rest);return;}
  toastEl.classList.remove("show");if(toastRoot())toastLower();
}
function toast(text){
  if(!toastEl){toastEl=document.createElement("div");toastEl.className="link-toast";toastEl.setAttribute("role","status");document.body.append(toastEl);
    toastSizes?.observe(toastEl);}
  if(toastRoot()&&!toastShown())toastMotion=null; // 앞 알림이 사라져 내려오던 중이면 그만둔다
  toastEl.textContent=text;toastEl.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(toastHide,4500);
  if(toastRoot()){toastFit();toastWait=true;(document.hidden?setTimeout:requestAnimationFrame)(toastFollow);} // 체결 뒤 다시 그린 화면으로 잰다
}
// 반영 기록 설명: 종목 이름 + 바꾼 양(금액 종목은 지금 평가액 기준으로 환산). 셋 이상이면 개수만.
function describe(rec){
  const a=allocOf(), s=a?allocationSummary(a,assetStore.prices):null, list=(rec?.items||[]).map(e=>{
    const it=allocItemById(a,e.id);if(!it)return null;
    if(finite(e.shares)!==null)return `${it.name} ${sign(e.shares)}${qty(Math.abs(e.shares),it)}`;
    const v=s?.items.get(it.id)?.value||0, amt=finite(it.amount)||0, eq=Math.abs(e.amount)*(amt>0&&v>0?v/amt:1);
    return `${it.name} ${sign(e.amount)}${man(eq)}`;
  }).filter(Boolean);
  return list.length>2?`${list.length}개 계좌`:list.join(" · ");
}
// 분할매수·재매수('buy:'·'rebuy:') 반영 직전의 계좌별 S0(보유)·A0(현재 평균가)·q0(표식 수량)·q0*p0를 기억한다.
// 이미 반영됐는데 items[].execPrice가 하나도 없는 옛 회차는 건드리지 않는다. 조회·불러오기에서는 호출하지 않는다.
function buyAverageBefore(a,key){
  if(!a||typeof key!=="string"||!key.startsWith("buy:")&&!key.startsWith("rebuy:"))return null;
  const rec=a.trades?.[key],items=Array.isArray(rec?.items)?rec.items:[],rebuy=key.startsWith("rebuy:");
  if(rec&&!items.some(e=>plus(e?.execPrice)!==null))return null;
  const rows=new Map((a.groups||[]).flatMap(g=>(g.items||[]).map(it=>[it.id,{shares:finite(it.shares),average:plus(it.averagePrice),qty:0,cost:0,fresh:false}])));
  for(const e of items){
    const r=rows.get(e?.id),n=finite(e?.shares),p=plus(e?.execPrice);
    if(!r)continue;
    if(rebuy&&(e.converted||n===null||p===null))r.untracked=true; // 같은 회차라도 최초 합산하지 않은 계좌는 새로 합산하지 않는다.
    if(e.converted||n===null||p===null)continue;
    r.qty+=n;r.cost+=n*p;r.fresh||=e.avgFresh===true;
  }
  return rows;
}
// 반영 뒤 같은 계좌 항목의 평균가만 맞춘다. 수량·금액·기준가·예산은 바꾸지 않는다.
// 대상은 shares 반영·converted 아님·itemProfit의 통화 = 체결 통화. 금액 관리·비트코인 원화 평균가/달러 체결은 제외한다.
// 이 회차의 계좌 몫(수량·체결가)이 그대로면 평균가를 바꾸지 않는다. 표식도 유지하며 가격 합계 비교는 부동소수 오차를 허용한다.
// 빼기: S'=S0-q0>0이면 A'=(S0*A0-q0*p0)/S', 양의 유한수가 아니거나 S'<=0이면 A'=A0(q0=0도 A0).
// 더하기: q1은 반영 뒤 이 키의 계좌별 양수 순수량, Sb=max(0,S1-q1). q1>0이면 Sb>0일 때 (Sb*A'+q1*p1)/(Sb+q1), Sb=0이면 p1.
// p1=execPrice→tradePrice→price(호출부가 trade.execPrice로 전달). A' 없는 기존 보유는 건너뛰며, 첫 표식도 평균가가 있거나 기존 보유 0일 때만 붙인다.
// 취소(q1=0)는 A', 단 Sb=0이고 이 회차가 평균가를 처음 만든 avgFresh이면 averagePrice를 지운다.
// 0주에 남은 평균가는 손익 표시·합산에 쓰지 않고 다음 체결은 체결가로 시작하므로 취소 전 평균가를 별도 저장하지 않는다.
// 수량 미입력 계좌의 기존 평균가는 0주의 잔여값과 다르므로 재매수가 덮어쓰지 않는다.
// 양의 유한수만 유효숫자 12자리로 저장하고, 남은 반영 entry에 p1·avgFresh를 유지한다. 직접 수정한 평균가도 그때의 A0로 쓴다.
// 가격 정정·계좌 이동의 사전 점검도 실제 평단 반영과 같은 변경 항목을 읽는다.
function buyAverageChanges(a,key,before,trade){
  if(!before)return [];
  const items=Array.isArray(a.trades?.[key]?.items)?a.trades[key].items:[],after=new Map(),prices=assetStore.prices,fx=assetFx(prices,a),price=plus(trade?.execPrice??trade?.price);
  for(const e of items){if(!e||e.converted||finite(e.shares)===null)continue;const list=after.get(e.id)||[];list.push(e);after.set(e.id,list);}
  const changes=[];
  for(const [id,r] of before){
    const entries=after.get(id)||[],q1=Math.max(0,entries.reduce((n,e)=>n+finite(e.shares),0)),it=allocItemById(a,id);
    if(!it||r.untracked||!(r.qty>0||q1>0)||itemProfit(it,prices,fx).currency!==trade?.currency||q1>0&&price===null||
      key.startsWith("rebuy:")&&(r.shares===null&&r.average!==null||
        trade?.ticker&&linkTicker(assetTradeTicker(it))!==linkTicker(trade.ticker)))continue;
    const cost=q1*price;
    if(r.qty===q1&&Math.abs(r.cost-cost)<=Number.EPSILON*Math.max(Math.abs(r.cost),Math.abs(cost))*8)continue;
    const s1=finite(it.shares)||0,sb=Math.max(0,s1-q1);let average=r.average;
    if(r.qty>0&&r.shares-r.qty>0&&average!==null){const rest=(r.shares*average-r.cost)/(r.shares-r.qty);if(Number.isFinite(rest)&&rest>0)average=rest;}
    if(q1>0){
      if(sb>0&&average===null)continue;
      average=sb>0?(sb*average+q1*price)/(sb+q1):price;
      if(!Number.isFinite(average)||!(average>0))continue;
    }else if(sb===0&&r.fresh){
      if(Object.hasOwn(it,"averagePrice"))changes.push({id,it,clear:true,entries:[]});
      continue;
    }
    const value=average!==null&&Number.isFinite(average)&&average>0?Number(average.toPrecision(12)):null;
    const startFresh=q1>0&&(r.fresh||r.average===null&&sb===0);
    const changedEntries=q1>0?entries.filter(e=>e.execPrice!==price||startFresh&&e.avgFresh!==true):[];
    if(value!==null&&it.averagePrice!==value||changedEntries.length)changes.push({id,it,value,entries:changedEntries,price,startFresh});
  }
  return changes;
}
function matchBuyAverage(a,key,before,trade){
  const changes=buyAverageChanges(a,key,before,trade);
  for(const {it,value,clear,entries,price,startFresh} of changes){
    if(clear)delete it.averagePrice;
    else if(value!==null&&it.averagePrice!==value)it.averagePrice=value;
    for(const e of entries){e.execPrice=price;if(startFresh)e.avgFresh=true;}
  }
  return !!changes.length;
}
const saveTrade=(paired,change)=>paired&&typeof saveLinkedTrade==="function"?saveLinkedTrade(change):change();
const tradeToast=message=>typeof afterLinkedTrade==="function"?afterLinkedTrade(()=>toast(message)):toast(message);
const saveCompletedAllocation=(atomic,change)=>atomic&&typeof assetStore.saveAllocationTrade==="function"?assetStore.saveAllocationTrade(change,typeof atomic==="object"?atomic:undefined):change();
function savedAllocation(show){
  const done=ok=>{
    if(ok===false){toast("체결과 자산 기록을 함께 저장하지 못했습니다. 이 기기의 기록과 다른 탭을 확인해 주세요.");return false;}
    if(show){if(typeof assetStore.afterAllocationSave==="function")assetStore.afterAllocationSave(show);else show();}
    return true;
  };
  const saved=assetStore.saveSection("allocation");
  return saved?.then?saved.then(done):done(saved);
}
function redrawTrade(result,draw){
  if(result?.then)return result.then(value=>{draw?.();return value;});
  draw?.();return result;
}
// 같은 반영 연산을 사본에서 한 번만 수행한다. 출처 콜백은 검증 후 호출하고,
// 계좌 객체와 매수 계획을 바꾸지 않은 채 검증한 반영 필드와 원장 키만 옮긴다.
function editTrade(a,keys,trade,{ids=[],mode,commit,saveSource=false,operation,committedKey,afterApply,replaceReflection=false}){
  if(!tradeAccountsSafe(a,keys,ids))return false;
  if(!a){
    if(commit&&!commit())return false;
    afterApply?.(a);
    return !saveSource||savedAllocation();
  }
  const selected=new Set(keys),affected=new Set(ids);
  const rowsOf=rec=>Array.isArray(rec?.items)?rec.items:[];
  for(const key of selected)for(const row of rowsOf(a.trades?.[key]))affected.add(row.id);
  const pairs=new Map(),groups=(a.groups||[]).map(g=>({...g,items:(g.items||[]).map(it=>{
    if(!affected.has(it.id))return it;
    const copy={...it};pairs.set(it.id,{it,copy});return copy;
  })}));
  const trades={...a.trades};
  for(const key of selected){
    if(replaceReflection)delete trades[key];
    else if(trades[key])trades[key]={...trades[key],items:rowsOf(trades[key]).map(row=>({...row}))};
  }
  const draft={...a,groups,trades};
  const result=operation(draft);
  if(result===false)return false;
  if(!replaceReflection&&!allowTradeEdit(a,draft,selected,pairs,trade,mode))return false;
  if(commit&&!commit())return false;
  const targetKey=committedKey?.();
  if(targetKey&&!selected.has(targetKey)&&a.trades?.[targetKey])return false;
  for(const {it,copy} of pairs.values())for(const field of ["shares","amount","base","baseAt","averagePrice"]){
    if(Object.is(it[field],copy[field]))continue;
    if(Object.hasOwn(copy,field))it[field]=copy[field];else delete it[field];
  }
  for(const key of selected){
    const target=targetKey||key,entry=draft.trades?.[key];
    if(a.trades&&(target!==key||!entry))delete a.trades[key];
    if(entry){if(!a.trades)a.trades={};a.trades[target]=entry;}
  }
  if(a.trades&&!Object.keys(a.trades).length)delete a.trades;
  afterApply?.(a);
  return result?.save||saveSource?savedAllocation(result?.show):true;
}
function applyDraft(a,key, o, picks){
  const before=buyAverageBefore(a,key),previous=a.trades?.[key];
  const kept=o.group&&previous?new Set(picks.filter(p=>p.preserve).map(p=>p.id)):new Set();
  const unchanged=(previous?.items||[]).filter(row=>kept.has(row.id));
  // 분할 후 같게 남긴 행은 기존 계좌 증감을 되돌렸다가 다시 반올림하지 않는다.
  if(unchanged.length)a.trades[key]={...previous,items:previous.items.filter(row=>!kept.has(row.id))};
  let rec=applyTrade(a,assetStore.prices,key,{...o.trade,ticker:o.ticker},o.label,picks.filter(p=>!kept.has(p.id)));
  if(o.group&&(rec||previous)&&plus(o.trade?.qty)){
    if(!rec){
      rec={label:String(o.label||""),at:previous.at,qty:plus(o.trade.qty),price:plus(o.trade.price),value:plus(o.trade.value),items:[]};
      a.trades={...(a.trades||{}),[key]:rec};
    }
    if(previous)rec.at=previous.at;
    // shares·amount는 취소할 실제 증감이고 qty는 후속 분할에 쓸 계좌별 체결 환산량이다.
    const reflected=new Map([...rec.items,...unchanged].map(row=>[row.id,row]));
    rec.items=picks.map(({id,unit,qty})=>{
      const row=reflected.get(id);
      if(!row)return unit==="shares"?{id,shares:0,qty}:{id,amount:0,qty};
      if(kept.has(id)&&allocAccountAbsent(a,id))return row; // 이미 삭제된 계좌의 원장 행은 환산 메타까지 그대로 둔다.
      return unit!=="shares"||qty!==Math.abs(row.shares)?{...row,qty}:row;
    });
  }
  const average=matchBuyAverage(a,key,before,o.trade);
  const had=!!previous;
  return {save:!!rec||had,show:rec?()=>tradeToast(`자산 배분 반영 · ${describe(rec)}${average?" · 평균매수가 맞춤":""}`):null};
}
// ---------- 계좌 고르는 창 ----------
let pending=null; // 창에서 고르는 중인 체크 {o, rows}
const dialog=()=>$("linkDialog");
// 처음 고른 계좌: 같은 출처(prefer 키 앞부분 순서)의 가장 최근 반영 계좌 → 계획이 붙은 종목(ownId) → 지금 평가액이 가장 큰 계좌
// by = 고른 근거(맞은 prefer 순번, 'own', 'value'). 재매수 화면의 손절·재매수 계좌 줄(account)도 같은 결과를 보인다.
function preferredPick(rows, o){
  const trades=Object.entries(allocOf()?.trades||{});
  for(const [by,prefix] of (o.prefer||[]).entries()){
    // 타임스탬프가 무효면 유효한 반영보다 뒤로 둔다. 같은 시각이면 원장의 첫 기록을 유지한다.
    let hit=null, latest=-Infinity;
    for(const [key,rec] of trades){
      if(!key.startsWith(prefix)||!Array.isArray(rec?.items))continue;
      const when=tradeTime(rec.at);
      if(!hit||when>latest){hit=rec;latest=Number.isFinite(when)?when:-Infinity;}
    }
    const r=hit&&rows.filter(r=>hit.items.some(e=>e.id===r.it.id)).sort((x,y)=>y.value-x.value)[0];if(r)return {row:r,by};
  }
  const own=rows.find(r=>r.it.id===o.ownId);
  return own?{row:own,by:"own"}:{row:[...rows].sort((x,y)=>y.value-x.value)[0],by:"value"};
}
const preferred=(rows,o)=>preferredPick(rows,o).row;
// 체크하면 계좌 고르는 창이 먼저 고를 계좌(o = check의 {ticker, ownId?, prefer?}): {g, it, value(만원), by, count(연결 계좌 수)}. 연결 종목이 없으면 null. 읽기만 한다.
function account(o){
  const s=summary(o?.ticker,o?.ownId);if(!s)return null;
  const {row,by}=preferredPick(s.rows,o);return {g:row.g,it:row.it,value:row.value,by,count:s.rows.length};
}
// 체크한 회차를 반영한 자산 항목들 [{g, it, shares?, amount?}](지금 없는 항목은 뺌). 반영 기록이 없으면(반영 안 함·연동 전 체크) 빈 배열, 자산 배분이 없으면 null.
function reflected(key){
  const a=allocOf();if(!a)return null;
  const rec=a.trades?.[key];if(!Array.isArray(rec?.items))return [];
  const where=new Map((a.groups||[]).flatMap(g=>(g.items||[]).map(it=>[it.id,{g,it}])));
  return rec.items.map(e=>where.has(e?.id)?{...where.get(e.id),shares:finite(e.shares),amount:finite(e.amount)}:null).filter(Boolean);
}
function openDialog(o, rows){
  const d=dialog(), first=preferred(rows,o), buy=o.trade.sign>0, t=o.trade, rate=t.currency==="USD"?(summary(o.ticker,o.ownId)?.fx||0):1;
  const value=finite(t.value)??(finite(t.qty)&&finite(t.price)&&rate?t.qty*t.price*rate/1e4:null);
  pending={o,rows,accounts:rows.map(({g,it})=>tradeAccountIdentity(g,it)),reflection:tradeReflectionSnapshot(o.key)};
  $("linkWhat").textContent=[typeof movingLineText==="function"?movingLineText(o.label):o.label,finite(t.qty)?qty(t.qty,rows[0].it):"",value?`약 ${man(value)}`:""].filter(Boolean).join(" · ");
  $("linkHint").textContent=`어느 계좌에서 ${buy?"샀":"팔았"}나요? 계좌 이름을 누르면 그 계좌로 모두 반영합니다. 여러 계좌로 나눴으면 칸을 고치세요(주식은 주, 금액 종목은 지금 평가액 기준 만원).`;
  $("linkRows").innerHTML=rows.map((r,i)=>{const it=r.it, own=finite(it.shares)!==null?qty(finite(it.shares),it):"", n=r===first&&r.n!==null?r.n:"";
    return `<div class="link-row${n!==""?" picked":""}"><button type="button" class="link-pick" data-link-pick="${i}"><strong>${esc(it.name)}</strong><small>${[r.g.name,man(r.value),own].filter(Boolean).map(esc).join(" · ")}</small></button>
      <label class="link-n"><span aria-hidden="true">${buy?"+":"−"}</span><input ${r.unit==="shares"?`type="number" min="0" step="${r.step<1?"any":"1"}" inputmode="decimal"`:'type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any"'} data-link-n="${i}" value="${esc(r.unit==="shares"?n:moneyInputText(n))}" aria-label="${esc(it.name)} ${buy?"매수":"매도"} ${r.unit==="shares"?"수량":"금액(만원)"}"><span>${r.unit==="shares"?r.step<1?"BTC":"주":"만원"}</span></label></div>`;}).join("");
  const inputs=[...$$("[data-link-n]")], mark=()=>inputs.forEach(x=>x.closest(".link-row").classList.toggle("picked",moneyInputNumber(x.value)>0));
  inputs.forEach((x,i)=>{if(rows[i].unit!=="shares")moneyInputValidate(x);});
  $$("[data-link-pick]").forEach(b=>b.onclick=()=>{const i=Number(b.dataset.linkPick), r=rows[i];inputs.forEach((x,j)=>{const n=j===i&&r.n!==null?r.n:"";x.value=rows[j].unit==="shares"?n:moneyInputText(n);if(rows[j].unit!=="shares")moneyInputValidate(x);});mark();if(r.n===null)inputs[i].focus();});
  inputs.forEach(x=>x.oninput=mark);
  if(!d.open)d.showModal();
}
const tradeAccountIdentity=(g,it)=>JSON.stringify([g.id,it]);
function tradeReflectionSnapshot(key){
  const a=allocOf(),rec=a?.trades?.[key];
  const accounts=(Array.isArray(rec?.items)?rec.items:[]).map(e=>{
    const item=uniqueAllocItem(a,e?.id),group=item&&(a.groups||[]).find(g=>(g.items||[]).includes(item));
    return group?tradeAccountIdentity(group,item):null;
  });
  return JSON.stringify([rec,accounts]);
}
function pendingAccountsMatch(p,picks){
  const groups=allocOf()?.groups||[];
  return picks.every(({id})=>{
    const at=p.rows.findIndex(r=>r.it.id===id),item=uniqueAllocItem(allocOf(),id);
    const group=item&&groups.find(g=>(g.items||[]).includes(item));
    return !!group&&p.accounts[at]===tradeAccountIdentity(group,item);
  });
}
const allocAccountAbsent=(a,id)=>typeof id==="string"&&!!id.trim()&&!allAllocItems(a).some(it=>it.id===id);
// 통합 매도에서만, 같은 키에 이미 있는 유일한 원장 행을 보존하는 경우에 한해 삭제된 계좌를 새 반영 대상에서 뺀다.
function tradePickIds(a,o,picks){
  const ids=picks.map(p=>p.id);
  if(new Set(ids).size!==ids.length)return null;
  if(!o.group||!o.key.startsWith("sell:"))return ids;
  const detached=(a?.trades?.[o.key]?.items||[]).filter(row=>allocAccountAbsent(a,row.id));
  const retain=new Set(picks.filter(p=>p.preserve===true).map(p=>p.id));
  const missing=new Set(detached.map(row=>row.id));
  if(missing.size!==detached.length||detached.some(row=>!retain.has(row.id)))return null;
  const active=picks.filter(p=>!(retain.has(p.id)&&missing.has(p.id)));
  if(active.some(p=>p.ticker&&linkTicker(assetTradeTicker(uniqueAllocItem(a,p.id)))!==linkTicker(p.ticker)))return null;
  return active.map(p=>p.id);
}
function commitCheck(o,picks){
  return saveTrade(!o.saveSource,()=>saveCompletedAllocation(o.atomic,()=>{
    const a=allocOf(),ids=tradePickIds(a,o,picks);
    if(!ids||!tradeAccountsSafe(a,[o.key],ids)){toast("체결을 반영할 자산 계좌나 기존 반영을 구분할 수 없습니다.");return false;}
    if(!picks.length&&!(o.picks&&!o.saveSource&&a?.trades?.[o.key])){
      if(!o.commit())return false;
      o.afterApply?.(a);
      return !o.saveSource||savedAllocation();
    }
    // 옛 무명 카드는 출처가 최초 저장 시 명시적 키가 될 수 있다.
    let key=o.key;
    return editTrade(a,[o.key],o.trade,{ids,mode:picks.length?"apply":"undo",
      saveSource:o.saveSource,commit:()=>{key=o.commit();return key;},
      operation:draft=>picks.length?applyDraft(draft,o.key,o,picks):undoDraft(draft,o.key,o.trade),
      committedKey:()=>key,afterApply:o.afterApply,replaceReflection:o.replaceReflection===true});
  }));
}
// 창 닫기: picks가 배열이면(반영·반영 안 함) 체크(commit)하고 고른 계좌에 반영(빈 배열이면 체크만), null이면(취소·닫기·Esc) 체크하지 않고 다시 그린다.
function finish(picks){
  const p=pending;if(!p)return;
  if(picks){
    if(!prepareTrade(p.o.key,picks.map(x=>x.id)))return;
    if(p.reflection!==tradeReflectionSnapshot(p.o.key)||!pendingAccountsMatch(p,picks)){toast("체결을 반영할 계좌나 기존 반영이 변경되었습니다. 창을 닫고 다시 선택해 주세요.");return;}
  }
  pending=null;dialog().close();
  return redrawTrade(picks&&commitCheck(p.o,picks),p.o.redraw);
}
function initialize(){
  const d=dialog();if(!d)return;
  $("linkForm").addEventListener("submit",e=>{e.preventDefault();if(!pending)return;
    const inputs=[...$$("[data-link-n]")].filter(x=>!x.disabled&&!x.hidden);
    const invalid=inputs.find(x=>(pending.rows[Number(x.dataset.linkN)]?.unit!=="shares"&&!moneyInputValidate(x))||!x.checkValidity());
    if(invalid){invalid.reportValidity();return;}
    const picks=inputs.map(x=>{const r=pending.rows[Number(x.dataset.linkN)], n=r?.unit==="shares"?Number(x.value):moneyInputNumber(x.value);return r&&n>0?{id:r.it.id,unit:r.unit,n}:null;}).filter(Boolean);
    if(!picks.length){toast("반영할 계좌에 수량 또는 금액을 입력하세요.");return;}
    finish(picks);});
  $("linkSkip").onclick=()=>finish([]);
  d.querySelectorAll("[data-close-link]").forEach(b=>b.onclick=()=>finish(null));
  d.addEventListener("close",()=>{if(pending)finish(null);});
}
// ---------- 출처 화면이 부르는 함수 ----------
// 체크: o = {ticker, ownId?, targetId?, trade(assets-calc.js 체결), label, key, prefer?: [반영 키 앞부분…], commit: () => 출처 키 또는 false, saveSource?, redraw}
// 연결 종목이 없으면 체크만, 하나면 바로 반영, 여럿이거나 반영량을 계산할 수 없으면 linkDialog에서 계좌·양을 고른다.
// 통합 매도의 picks는 지정한 계좌별 누적량 그대로 반영한다. 기존 targetId는 해당 자산 항목에만 반영한다(추종 ETF 분할매수 등).
function check(o){
  if(!prepareTrade(o.key)){o.redraw?.();return false;}
  if(Array.isArray(o.picks)){
    const a=allocOf(),ids=tradePickIds(a,o,o.picks);
    if(!a||!ids||!tradeAccountsSafe(a,[o.key],ids)||o.picks.some(p=>!Number.isFinite(p.n)||p.n<0)){
      toast("체결을 반영할 자산 계좌나 기존 반영을 구분할 수 없습니다.");o.redraw?.();return false;
    }
    return redrawTrade(commitCheck(o,o.picks),o.redraw);
  }
  const a=allocOf(), size=plus(o.trade?.qty)||plus(o.trade?.value), rows=a&&size?tradeRows(a,assetStore.prices,o.ticker,o.trade,o.ownId).filter(r=>!o.targetId||r.it.id===o.targetId):[]; // 0주 회차는 체크만
  if(o.targetId&&size&&(!rows.length||!uniqueAllocItem(a,o.targetId))){toast("매수를 반영할 자산 항목을 다시 확인하세요.");o.redraw?.();return;}
  if(rows.length>1||rows.length===1&&rows[0].n===null){openDialog(o,rows);return;}
  if(!tradeAccountsSafe(a,[o.key],rows.map(r=>r.it.id))){toast("체결을 반영할 자산 계좌를 구분할 수 없습니다.");o.redraw?.();return false;}
  return redrawTrade(commitCheck(o,rows.map(r=>({id:r.it.id,unit:r.unit,n:r.n}))),o.redraw);
}
// 분할 이력은 반영한 체결 키만 저장하고 계좌 보유 행의 선택 여부는 저장하지 않는다.
function rebuyAverageSplitUncertain(it,rec){
  const at=tradeTime(rec.at), ticker=linkTicker(assetTradeTicker(it));
  return ticker&&typeof state==="object"&&Array.isArray(state.splitLog)&&state.splitLog.some(split=>
    split?.assets&&!split.dismissed&&linkTicker(split.ticker)===ticker&&!(tradeTime(split.appliedAt)<at));
}
function rebuyAverageRecoverable(a,key,snapshot,trade){
  if(!key.startsWith("rebuy:")||!snapshot)return true;
  const prices=assetStore.prices,fx=assetFx(prices,a);
  for(const [id,row] of snapshot){
    const it=uniqueAllocItem(a,id);
    if(!it||row.untracked||!(row.qty>0)||trade?.ticker&&linkTicker(assetTradeTicker(it))!==linkTicker(trade.ticker)||
        trade?.currency&&itemProfit(it,prices,fx).currency!==trade.currency)continue;
    const net=row.shares-row.qty,cost=row.shares*row.average-row.cost;
    const eps=Number.EPSILON*Math.max(1,row.shares,row.qty)*8;
    if(row.shares!==null&&net>=-eps&&(net<=eps||row.average!==null&&Number.isFinite(cost)&&cost>0))continue;
    toast("현재 보유 수량과 평균매수가로 이전 체결을 안전하게 되돌릴 수 없어 자동 변경을 중지했어요.");
    return false;
  }
  return true;
}
// 0주에서 새 평균가를 만든 분할매수·재매수의 avgFresh 표식은 해당 계좌의 시작점이다.
function isAccountAverageOrigin(key,row,includeBoundaryOnly=false){
  const qty=finite(row?.shares);
  // 0주 반올림 또는 우선 계좌 정정으로 음수가 되어도 경계는 남지만, 양수 원가 재생의 시작점은 아니다.
  return (key.startsWith("buy:")||key.startsWith("rebuy:"))&&row?.avgFresh===true&&!row.converted&&
    plus(row.execPrice)!==null&&(qty>0||includeBoundaryOnly&&qty!==null);
}
// 뒤 보유가 생겼는지는 원가 표식이 아닌 실제 계좌 증감이다. 매수·매도 편집이 같은 기준을 쓴다.
const reflectedBuyIncrease=(key,shares)=>shares>0&&(key.startsWith("buy:")||key.startsWith("rebuy:"));
// 이전 체결은 원가 표식이 없더라도 이미 자산에 반영한 보유 수량을 바꿀 수 있다.
function tradeEditEffects(a,draft,keys,pairs){
  const effects=[];
  for(const key of keys){
    const rec=a.trades?.[key];if(!rec)continue;
    const prior=rec.items||[],next=draft.trades?.[key]?.items||[];
    const ids=new Set([...prior,...next].map(row=>row.id));
    if(keys.size===1)for(const id of pairs.keys())ids.add(id);
    for(const id of ids){
      const pair=pairs.get(id);if(!pair)continue;
      const before=prior.filter(row=>row.id===id),after=next.filter(row=>row.id===id);
      const sum=(rows,field)=>rows.reduce((total,row)=>total+(finite(row[field])||0),0);
      const holdingChange=field=>keys.size===1?(finite(pair.copy[field])||0)-(finite(pair.it[field])||0):0;
      const holdingDelta=holdingChange("shares"),amountDelta=holdingChange("amount");
      const priorShares=sum(before,"shares"),shareChanged=priorShares!==sum(after,"shares")||holdingDelta!==0;
      const originRemoved=before.some(row=>isAccountAverageOrigin(key,row,true))&&!after.some(row=>isAccountAverageOrigin(key,row,true));
      const costChanged=before.filter(row=>plus(row.execPrice)!==null).some(row=>!after.some(part=>
        part.execPrice===row.execPrice&&part.avgFresh===row.avgFresh&&part.converted===row.converted))||
        after.some(row=>plus(row.execPrice)!==null&&!before.some(part=>
          part.execPrice===row.execPrice&&part.avgFresh===row.avgFresh&&part.converted===row.converted))||
        keys.size===1&&pair.it.averagePrice!==pair.copy.averagePrice;
      const sale=key.startsWith("sell:")||key.startsWith("cut:")||priorShares<0;
      // 금액 전용 원장은 소급 차감 검사에만 쓰고 주수·평균가 구간에는 넣지 않는다.
      const shareEffect=shareChanged||originRemoved||costChanged;
      if(shareEffect||amountDelta)effects.push({id,key,at:tradeTime(rec.at),timePresent:hasTradeTime(rec.at),sale,
        shareEffect,shareChanged,holdingDelta,priorShares,amountDelta,priorAmount:sum(before,"amount"),originRemoved,before,after,it:pair.it});
    }
  }
  return effects;
}
function exceedsBuyCredit(delta,prior){
  const credit=Math.max(0,prior),rounding=Number.EPSILON*Math.max(1,credit,-delta)*8;
  return -delta>credit+rounding;
}
function allowHoldingPeriod(trades,selected,effects){
  const byId=new Map(),removedById=new Map(),buyAfter=new Map(),unknownBuys=new Map(),laterBuys=new Map(),debits=new Map();
  // 둘 다 시각 필드가 없는 옛 원장은 이전 호환으로 둔다. 한쪽이라도 시각이
  // 기록됐다면 불명 순서는 매도 뒤 매수일 수 있으나 전량·원가 재생의 근거는 아니다.
  const mayBuyAfter=(id,at,timePresent)=>buyAfter.has(id)&&!(buyAfter.get(id)<at)||
    unknownBuys.has(id)&&(timePresent||unknownBuys.get(id));
  for(const effect of effects){
    const {id,at,key,it,before,originRemoved}=effect;
    if(key.startsWith("buy:")){
      // 옛 분할매수의 실제 반영량을 넘는 차감만 검사한다. 주수와 금액은 서로 다른 단위다.
      const shares=exceedsBuyCredit(effect.holdingDelta,effect.priorShares),amount=exceedsBuyCredit(effect.amountDelta,effect.priorAmount);
      if(shares||amount)debits.set(id,{at,shares,amount});
    }
    if(!effect.shareEffect)continue;
    const prior=byId.get(id)||[];prior.push(effect);byId.set(id,prior);
    if(originRemoved){
      const qty=before.filter(row=>isAccountAverageOrigin(key,row,true)).reduce((sum,row)=>sum+(finite(row.shares)||0),0);
      const removed=removedById.get(id)||[],held=finite(it.shares);
      removed.push({at,hasRemainder:qty<=0||held===null||held>qty});removedById.set(id,removed);
    }
  }
  if(!byId.size&&!removedById.size&&!debits.size)return true;
  for(const [key,rec] of trades){
    const at=tradeTime(rec?.at);
    for(const row of Array.isArray(rec?.items)?rec.items:[]){
      const removed=removedById.get(row?.id);
      const shares=finite(row?.shares),debit=debits.get(row?.id);
      if(debit&&!selected.has(key)&&key.startsWith("rebuy:")&&!(at<debit.at)&&
          (debit.shares&&shares>0||debit.amount&&finite(row?.amount)>0)){
        toast("이 계좌에 뒤 재매수가 있어 이전 분할매수에 반영한 수량이나 금액보다 더 뺄 수 없어요.");
        return false;
      }
      // 기존 입고 행의 0주는 정확 수량이 남아 있거나 첫 평단 표식으로 보존됐다면 다시 증감될 수 있다.
      if(removed&&!selected.has(key)&&(shares||shares===0&&(finite(row?.exact)||isAccountAverageOrigin(key,row,true))))for(const origin of removed){
        if(at>origin.at)origin.later=true;
        else origin.earlier=true;
      }
      const prior=byId.get(row?.id);
      if(!prior)continue;
      // 뒤 매수는 원가 표식과 관계없이 실제 반영한 계좌 수량으로 판단한다.
      // 환산 매수와 평단 공란도 보유를 쌓는다. 원가를 실제로 고칠지는 위의 같은 계산으로 판정한다.
      if(!selected.has(key)&&reflectedBuyIncrease(key,shares)){
        // 시각 불명 매수는 뒤에 있을 수 있다는 신호만 남긴다. 원가·수량 재생의 근거로 쓰지 않는다.
        if(Number.isFinite(at)){
          buyAfter.set(row.id,Math.max(buyAfter.get(row.id)??-Infinity,at));
          const buys=laterBuys.get(row.id)||[];buys.push({at,shares});laterBuys.set(row.id,buys);
        }else unknownBuys.set(row.id,unknownBuys.get(row.id)||hasTradeTime(rec?.at));
      }
      if(!isAccountAverageOrigin(key,row,true))continue;
      if(prior.some(old=>old.key!==key&&!(at<old.at))){
        toast("이 체결 뒤 계좌의 평균매수가가 새로 시작되어 이전 체결을 자동으로 바꿀 수 없어요.");
        return false;
      }
    }
  }
  for(const [key,rec] of trades){
    if(selected.has(key))continue;
    const at=tradeTime(rec?.at);
    for(const row of Array.isArray(rec?.items)?rec.items:[]){
      if(finite(row?.shares)<0&&mayBuyAfter(row.id,at,hasTradeTime(rec?.at))&&
          byId.get(row.id)?.some(old=>!(at<old.at)&&(old.shareChanged||!old.sale))){
        toast("이 체결 뒤 매도한 뒤 다시 산 보유가 있어 이전 체결을 지금 수량에 자동 반영할 수 없어요.");
        return false;
      }
    }
  }
  for(const {id,at,timePresent,sale,shareChanged,before,it} of effects){
    if(!sale||!shareChanged||!mayBuyAfter(id,at,timePresent))continue;
    const uncertain=!Number.isFinite(at)||unknownBuys.has(id);
    const hadSale=before.some(row=>finite(row.shares)<0);
    // 새 차감은 그 계좌에 당시 매도를 했다는 증거가 없다. 기존 배정은 옛
    // 평균가가 없고 전량 매도 증거도 없는 부분 체결만 종전 호환으로 남긴다.
    const bought=(laterBuys.get(id)||[]).reduce((sum,buy)=>sum+(buy.at>=at?buy.shares:0),0);
    const held=finite(it.shares);
    if(uncertain||!hadSale||held===null||held<=bought+1e-8||plus(it.averagePrice)!==null||accountSaleClosedHolding(it,id,at,trades)===true){
      toast("이 매도 뒤에 매수한 기록이 남아 이전 체결을 지금 수량에 자동 반영할 수 없어요.");
      return false;
    }
  }
  // 새 보유가 남아 있고 옛 체결도 남으면 이 경계를 지워 이전 평단을 다시 적용할 수 있다.
  if([...removedById.values()].some(origins=>origins.some(origin=>origin.earlier&&(origin.hasRemainder||origin.later)))){
    toast("이전 체결과 새 보유를 구분하는 평균매수가 기록이 필요해 자동 취소를 중지했어요.");
    return false;
  }
  return true;
}
function accountAverageAnchor(id,key,when,trades,includeTarget=false){
  let anchor=null;
  for(const [name,entry] of trades){
    const at=tradeTime(entry?.at);
    if(Number.isFinite(at)&&(at<when||includeTarget&&name===key&&at===when)&&(!anchor||at>anchor.at)&&
        Array.isArray(entry?.items)&&entry.items.some(row=>row?.id===id&&isAccountAverageOrigin(name,row)))anchor={at,key:name};
  }
  return anchor;
}
// 뒤 매수만으로 현재 수량·평단이 맞아도 부분 매도를 전량으로 볼 수 없다. 최초 보유부터 매도 직전까지만 수량을 재생한다.
function accountSaleClosedHolding(it,id,saleAt,trades){
  const origin=accountAverageAnchor(id,null,saleAt,trades);
  if(!origin||!it)return null; // 최초 원장 없이 저장된 옛 기록.
  if(rebuyAverageSplitUncertain(it,{at:new Date(origin.at).toISOString()}))return false;
  const timeline=[];
  for(const [key,rec] of trades){
    const at=tradeTime(rec?.at);
    if(at<origin.at||at>saleAt)continue;
    for(const row of Array.isArray(rec?.items)?rec.items:[]){
      if(row?.id!==id)continue;
      const qty=finite(row.shares);
      if(!Number.isFinite(at)||qty===null||key!==origin.key&&isAccountAverageOrigin(key,row,true))return false;
      if(qty)timeline.push({at,qty});
    }
  }
  timeline.sort((a,b)=>a.at-b.at);
  let held=0;
  for(let i=0;i<timeline.length;){
    const {at,qty}=timeline[i++];
    let sum=qty,allBuys=qty>0,count=1;
    while(timeline[i]?.at===at){
      const part=timeline[i++].qty;
      sum+=part;allBuys&&=part>0;count++;
    }
    // 시작·종료 지점의 동률 또는 매도가 섞인 동률은 순서가 필요하다. 그 밖의 양수 묶음은 순서와 무관하다.
    if(count>1&&(!allBuys||at===origin.at||at===saleAt))return false;
    const next=held+sum;
    const rounding=Number.EPSILON*8*Math.max(1,Math.abs(held),Math.abs(sum));
    if(at===saleAt)return sum<0&&held>0&&Math.abs(next)<=rounding;
    if(next< -rounding)return false;
    held=Math.abs(next)<=rounding?0:next;
  }
  return false;
}
function accountSaleBasisProof(a,id,key,trades,origin){
  const it=uniqueAllocItem(a,id),ticker=linkTicker(assetTradeTicker(it));
  if(!it||!ticker)return null;
  if(!origin){
    const target=trades.find(([name])=>name===key)?.[1];
    // 시각을 모르는 시작점은 순서를 재생할 수 없지만, 계좌 원장에 이 직접 매수 한 줄만 있으면 수량·원가를 대조할 수 있다.
    if(!target||Number.isFinite(tradeTime(target.at)))return null;
    const row=(target.items||[]).find(row=>row?.id===id&&isAccountAverageOrigin(key,row));
    if(!row)return null;
    let count=0;
    for(const [,entry] of trades)for(const part of Array.isArray(entry?.items)?entry.items:[]){
      if(part?.id===id&&++count>1)return false;
    }
    if(rebuyAverageSplitUncertain(it,target))return false;
    const held=finite(it.shares),average=plus(it.averagePrice),price=plus(row.execPrice);
    return held===finite(row.shares)&&average!==null&&
      Math.abs(average-price)<=Math.max(1,price)*1e-10;
  }
  const anchor=origin.at;
  if(rebuyAverageSplitUncertain(it,{at:new Date(anchor).toISOString()}))return false;
  const timeline=[];
  let seen=false;
  for(const [name,entry] of trades){
    const at=tradeTime(entry?.at);
    if(at<anchor)continue;
    for(const row of Array.isArray(entry?.items)?entry.items:[]){
      if(row?.id!==id)continue;
      const qty=finite(row.shares);
      if(qty===null||!Number.isFinite(at))return false;
      // 다시 생긴 시작점은 중간의 수동 정리가 원장에 없어도 앞 보유와 합치지 않는다.
      if(name!==origin.key&&isAccountAverageOrigin(name,row,true))return false;
      if(qty)timeline.push({name,at,qty,price:row.converted?null:plus(row.execPrice)});
      else if(name===key&&!row.converted&&plus(row.execPrice)!==null&&plus(row.exact)!==null)seen=true;
    }
  }
  timeline.sort((x,y)=>x.at-y.at);
  let held=0,average=0,previous=-Infinity;
  for(const {name,at,qty,price} of timeline){
    if(at===previous)return false;
    previous=at;
    const next=held+qty;
    if(next<=1e-6)return false; // 중간에 0주면 표식의 원가가 그 이후 보유에 이어졌는지 입증할 수 없다.
    if(qty>0){
      if(price===null)return false;
      average=Number(((held*average+qty*price)/next).toPrecision(12));
      if(!Number.isFinite(average)||average<=0)return false;
    }
    held=next;
    if(name===key)seen=true;
  }
  const actual=finite(it.shares),actualAverage=plus(it.averagePrice);
  return seen&&actual!==null&&Math.abs(actual-held)<=1e-6&&actualAverage!==null&&
    Math.abs(actualAverage-average)<=Math.max(1,average)*1e-10;
}
// 전량 매도 뒤 새 평단이 생기면 옛 보유의 평단은 기록만으로 복구할 수 없다.
function allowTradeEdit(a,draft,selected,pairs,trade,mode){
  if(!a.trades)return true;
  const trades=Object.entries(a.trades),edits=tradeEditEffects(a,draft,selected,pairs);
  if(!allowHoldingPeriod(trades,selected,edits))return false;
  const effects=edits.filter(edit=>edit.shareEffect);
  // 시각 없는 최초 평단 표식은 분할매수·재매수 모두 순서 재생 대신 실제 원가를 대조한다.
  for(const {id,key,at,before} of effects){
    if(!Number.isFinite(at)&&before.some(row=>isAccountAverageOrigin(key,row))&&
        accountSaleBasisProof(a,id,key,trades,null)!==true){
      toast("현재 보유 수량과 평균매수가가 원장과 달라 매수 체결을 자동으로 바꿀 수 없어요.");
      return false;
    }
  }
  if(!effects.length)return [...selected].every(key=>rebuyAverageRecoverable(a,key,buyAverageBefore(a,key),trade));
  const byKey=new Map();
  for(const effect of effects){
    if(!byKey.has(effect.key))byKey.set(effect.key,new Map());
    byKey.get(effect.key).set(effect.id,effect);
  }
  const undo=mode==="undo"||mode==="batch"||mode==="apply",batch=mode==="batch";
  const amendBuy=mode==="rescale"&&[...selected].some(key=>key.startsWith("rebuy:"));
  const resizeSale=effects.some(e=>e.sale&&e.shareChanged);
  const retainedBuyAllocations=new Set(),retainedBuyOrigins=new Set();
  for(const effect of effects)for(const row of effect.after){
    if(!row.converted&&finite(row.shares)>0&&plus(row.execPrice)!==null){
      retainedBuyAllocations.add(effect.id);
      if(row.avgFresh===true)retainedBuyOrigins.add(effect.id);
    }
  }
  const markedByAccount=new Map(),quantityEditsByAccount=new Map(),addsByAccount=new Map(),sellsByAccount=new Map(),latestSaleByAccount=new Map();
  if(!batch)for(const key of selected){
    if(!rebuyAverageRecoverable(a,key,buyAverageBefore(a,key),trade))return false;
  }
  for(const [key,rec] of trades){
    for(const row of Array.isArray(rec?.items)?rec.items:[]){
      const effect=byKey.get(key)?.get(row.id),shares=finite(row?.shares);
      const mark=key.startsWith("rebuy:")&&!row?.converted&&plus(row?.execPrice)!==null&&
        (shares>0||shares===0&&plus(row?.exact)!==null); // 계좌별 반올림 0주에도 기존 평단 변경의 근거는 남는다.
      // 처음엔 평균가를 합산하지 않았더라도 지금 남은 평균가가 있으면 옛 수량을 바꿀 때 쓰일 수 있다.
      const quantityEdit=!mark&&key.startsWith("rebuy:")&&selected.has(key)&&
        (undo&&shares>0&&effect?.shareChanged||amendBuy&&effect?.shareChanged)&&plus(uniqueAllocItem(a,row?.id)?.averagePrice)!==null;
      if(!shares&&!mark&&!quantityEdit)continue;
      const fill={key,when:tradeTime(rec.at),shares,price:row.converted?null:plus(row.execPrice)};
      if(shares<0){
        const last=latestSaleByAccount.get(row.id);
        latestSaleByAccount.set(row.id,{at:last?Math.max(last.at,fill.when):fill.when,count:(last?.count||0)+1});
        if(batch&&selected.has(key)){
          const rows=sellsByAccount.get(row.id)||[];
          rows.push(fill);sellsByAccount.set(row.id,rows);
        }
        continue;
      }
      if(shares>0){
        const adds=addsByAccount.get(row.id)||[];
        adds.push(fill);addsByAccount.set(row.id,adds);
      }
      if(selected.has(key)&&!effect)continue;
      if(quantityEdit){
        const edits=quantityEditsByAccount.get(row.id)||[];
        edits.push(fill);
        quantityEditsByAccount.set(row.id,edits);
      }
      if(!mark)continue;
      const it=uniqueAllocItem(a,row.id);
      if(!it)continue;
      if(selected.has(key)&&(!trade?.ticker||linkTicker(assetTradeTicker(it))===linkTicker(trade.ticker))&&
          rebuyAverageSplitUncertain(it,rec)){
        toast("분할 때 계좌 보유량과 재매수 체결을 함께 반영했는지 확인할 수 없어 자동 정정·취소를 중지했어요.");
        return false;
      }
      const rows=markedByAccount.get(row.id)||[];
      rows.push(fill);
      markedByAccount.set(row.id,rows);
    }
  }
  for(const [id,fills] of markedByAccount){
    for(const fill of fills){
      if(!selected.has(fill.key)||!Number.isFinite(fill.when))continue; // 시각 불명 최초 평단 표식은 위에서 대조했다.
      if(latestSaleByAccount.has(id))continue; // 기록된 매도가 있으면 그 경계의 별도 증거를 아래에서 확인한다.
      const origin=accountAverageAnchor(id,fill.key,fill.when,trades,true);
      if(accountSaleBasisProof(a,id,fill.key,trades,origin)===false){
        toast("현재 보유 수량과 평균매수가가 원장과 달라 재매수 체결을 자동으로 바꿀 수 없어요.");
        return false;
      }
    }
  }
  const retainedOrigins=new Map();
  // 남기는 매도가 검증된 새 평단보다 앞서고, 바꿀 매수도 그 시작점을 남겨 두면 옛 원가를 복원할 일이 없다.
  const retainedOrigin=(id,fills)=>{
    if(!retainedOrigins.has(id)){
      let first=Infinity;
      for(const fill of fills){
        if(!selected.has(fill.key))continue;
        const ownRetained=amendBuy&&selected.size===1&&retainedBuyOrigins?.has(id);
        const origin=accountAverageAnchor(id,fill.key,fill.when,trades,ownRetained);
        if(!origin||selected.has(origin.key)&&!ownRetained||accountSaleBasisProof(a,id,fill.key,trades,origin)!==true){first=-Infinity;break;}
        first=Math.min(first,origin.at);
      }
      retainedOrigins.set(id,Number.isFinite(first)?first:-Infinity);
    }
    return retainedOrigins.get(id);
  };
  const lastSaleClosed=new Map();
  const closedAtLatest=(it,id,at)=>{
    if(!lastSaleClosed.has(id))lastSaleClosed.set(id,accountSaleClosedHolding(it,id,at,trades));
    return lastSaleClosed.get(id);
  };
  const afterSale=(id,saleAt)=>(addsByAccount.get(id)||[]).filter(fill=>!(fill.when<saleAt));
  const matchesNewHolding=(it,saleAt,adds)=>{
    const bought=adds.reduce((sum,fill)=>sum+fill.shares,0),average=plus(it.averagePrice);
    return Number.isFinite(saleAt)&&bought>0&&Math.abs((finite(it.shares)??-1)-bought)<=1e-6&&
        average!==null&&adds.every(fill=>fill.when>saleAt&&fill.price!==null)&&
        Math.abs(average-adds.reduce((sum,fill)=>sum+fill.shares*fill.price,0)/bought)<=Math.max(1,average)*1e-10;
  };
  for(const [key,rec] of trades){
    const selectedSale=selected.has(key);
    for(const row of Array.isArray(rec?.items)?rec.items:[]){
      if(!(finite(row?.shares)<0)||selectedSale&&!byKey.get(key)?.get(row.id)?.shareChanged)continue;
      const saleAt=tradeTime(rec.at), it=uniqueAllocItem(a,row.id);
      if(!it)continue;
      const evidence=new Set([...(markedByAccount.get(row.id)||[]),...(quantityEditsByAccount.get(row.id)||[])]);
      // 일괄 초기화로 뒤 매수까지 없애더라도 기록과 무관한 현재 잔량의 원가를
      // 앞 전량 매도의 복원에 섞으면 안 된다. 이 경우에는 선택한 뒤 매수도 검증에 쓴다.
      if(batch&&selectedSale&&(plus(it.averagePrice)!==null||accountSaleClosedHolding(it,row.id,saleAt,trades)===true)){
        for(const fill of afterSale(row.id,saleAt)){
          if(selected.has(fill.key)&&reflectedBuyIncrease(fill.key,fill.shares))evidence.add(fill);
        }
      }
      const fills=[...evidence];
      if(!selectedSale&&fills.some(fill=>selected.has(fill.key)&&fill.when<saleAt)){
        toast("재매수 뒤에 매도한 수량이 있어 이전 평균매수가를 안전하게 맞출 수 없어 자동 변경을 중지했어요.");
        return false;
      }
      const later=fills.filter(fill=>!(fill.when<saleAt));
      const amend=amendBuy&&later.some(fill=>selected.has(fill.key));
      if(!undo&&!resizeSale&&!amend)continue;
      if(!fills.length||!selectedSale&&!later.some(fill=>selected.has(fill.key)))continue;
      if(!selectedSale&&retainedOrigin(row.id,fills)>saleAt)continue;
      // 새 avgFresh가 없어도 가장 가까운 매도가 실제 전량 매도이고 확인된 후속 매수만 정정한다면,
      // 앞선 매도까지 다시 복원할 필요는 없다. 취소·초기화에는 적용하지 않는다.
      const {at:latest,count}=latestSaleByAccount.get(row.id)||{at:saleAt,count:0};
      const currentlyPositive=fills.every(fill=>!selected.has(fill.key)||fill.shares>0);
      const keepsPositive=retainedBuyAllocations?.has(row.id)&&currentlyPositive;
      if(amend&&keepsPositive&&!selectedSale&&saleAt<latest&&fills.every(fill=>!selected.has(fill.key)||fill.when>latest&&
          (accountAverageAnchor(row.id,fill.key,fill.when,trades,true)?.at??-Infinity)<=latest)&&
          matchesNewHolding(it,latest,afterSale(row.id,latest))&&closedAtLatest(it,row.id,latest)===true)continue;
      const proof=accountSaleBasisProof(a,row.id,key,trades,accountAverageAnchor(row.id,key,saleAt,trades));
      const laterAdds=afterSale(row.id,saleAt),bought=laterAdds.reduce((sum,fill)=>sum+fill.shares,0);
      // 최초 원장 없는 옛 단일 매도만 이전 호환으로 둔다. 연속 매도에서는 후속 매수 합계만으로 전량을 추정하지 않는다.
      const fresh=saleAt===latest&&matchesNewHolding(it,saleAt,laterAdds)&&
        (closedAtLatest(it,row.id,latest)===true||count===1&&closedAtLatest(it,row.id,latest)===null);
      if(amend){
        if(proof===true||currentlyPositive&&fresh)continue;
        toast("매도 뒤 현재 보유 수량과 평균매수가를 원장으로 확인할 수 없어 재매수 체결 정정을 중지했어요.");
        return false;
      }
      // 함께 되돌리는 뒤의 매도는 이 앞선 매도에 도달하기 전에 보유에 복원된다.
      const held=(finite(it.shares)||0)-(sellsByAccount.get(row.id)||[]).reduce((sum,fill)=>
        sum+(fill.when>saleAt?fill.shares:0),0);
      // 뒤 매수가 일반 분할매수인 경우도 평단이 바뀔 수 있다. 0주에 남은 값은 옛 평단의 근거가 아니다.
      const roundedEvidence=later.some(fill=>fill.shares===0);
      if(!laterAdds.length&&held>0&&!roundedEvidence)continue;
      const remove=laterAdds.reduce((sum,fill)=>sum+(selected.has(fill.key)?fill.shares:0),0);
      // 같은 계좌에 새 평단의 근거가 남는다면 그 근거를 지우지 않는 매수 취소는 허용한다.
      if(!selectedSale&&held>remove&&later.some(fill=>fill.shares>0&&!selected.has(fill.key))&&
          (proof===true||fresh))continue;
      // 가격이 같거나 다르다는 사실이 아니라, 양쪽 기록에서 보유를 이어 왔음을 확인한다.
      if(held<=bought||!bought&&roundedEvidence||
          laterAdds.length&&proof!==true){
        toast("전량 매도 전 평균매수가를 복원할 수 없어 자동 되돌림을 중지했어요. 기록을 초기화할 때 보유량을 그대로 두는 선택은 가능합니다.");
        return false;
      }
      if(selectedSale&&laterAdds.some(fill=>!selected.has(fill.key))){
        toast("이 매도 뒤에 매수한 기록이 남아 평균매수가를 안전하게 복원할 수 없어요. 먼저 뒤의 매수를 되돌려 주세요.");
        return false;
      }
    }
  }
  return true;
}
// 체크를 풀었을 때 출처와 반영한 양을 함께 되돌린다.
function undoDraft(a,key,trade){
  const before=buyAverageBefore(a,key),rec=revertTrade(a,key);if(!rec)return {};
  const average=matchBuyAverage(a,key,before,trade);
  return {save:true,show:()=>tradeToast(`자산 배분 되돌림 · ${rec.items.map(e=>allocItemById(a,e.id)?.name).filter(Boolean).slice(0,2).join(" · ")||rec.label}${average?" · 평균매수가 맞춤":""}`)};
}
function uncheck(key,trade,saveSource=false,commit,atomic=false){
  return saveTrade(!!commit&&!saveSource,()=>saveCompletedAllocation(atomic,()=>editTrade(allocOf(),[key],trade,
    {mode:"undo",saveSource,commit,operation:a=>undoDraft(a,key,trade)})));
}
// 초기화의 기존 수량 되돌림 순서는 보존한다. 평균가만 별도 사본에서 최근 체결부터 풀어
// 손절 복원분이 이전 매수의 실제 기준 수량에 섞이지 않게 한다. 두 순서의 최종 수량이 다르면 저장 전에 중지한다.
function reverseRebuyAverage(a,keys,trade){
  const marked=new Set(keys), tracked=keys.some(k=>k.startsWith("rebuy:")&&
    Array.isArray(a.trades?.[k]?.items)&&a.trades[k].items.some(e=>plus(e?.execPrice)!==null));
  if(!tracked)return null;
  // UTC·오프셋 표기가 달라도 실제 시각으로 비교한다. 같은 시각은 원장의 역삽입 순서를 유지한다.
  const order=Object.keys(a.trades).filter(k=>marked.has(k)).reverse().map(key=>{
    const at=a.trades[key].at;
    return {key,when:tradeTime(at)};
  });
  if(order.some(row=>!Number.isFinite(row.when))){
    toast("기존 체결 시각을 확인할 수 없어 자동 되돌림을 중지했어요. 보유량을 그대로 두고 초기화할 수 있어요.");
    return false;
  }
  order.sort((x,y)=>y.when-x.when);
  const clone=()=>({...a,groups:(a.groups||[]).map(g=>({...g,items:(g.items||[]).map(it=>({...it}))})),trades:{...a.trades}});
  const draft=clone();
  for(const {key:k} of order){
    const before=buyAverageBefore(draft,k);
    if(!rebuyAverageRecoverable(draft,k,before,trade))return false;
    revertTrade(draft,k);
    matchBuyAverage(draft,k,before,trade);
  }
  const result=new Map(), original=allAllocItems(a);
  const established=clone();
  keys.forEach(key=>revertTrade(established,key));
  const restored=allAllocItems(established);
  for(const [i,it] of allAllocItems(draft).entries()){
    if(it.shares!==restored[i].shares){
      toast("체결 되돌림 순서에 따라 보유 수량이 달라져 자동 변경을 중지했어요. 보유량을 그대로 두고 초기화할 수 있어요.");
      return false;
    }
    if(it.averagePrice!==original[i].averagePrice)result.set(it.id,it);
  }
  return result;
}
// 초기화에서 보유량 유지 선택은 반영 키만 지운다.
function forget(keys,label,commit=()=>true,trade){
  if(!prepareTrade(keys))return false;
  const a=allocOf(),hit=[...new Set(keys)].filter(k=>a?.trades?.[k]);
  const revert=hit.length&&confirm(`자산 배분에 반영한 ${label} ${hit.length}건도 되돌릴까요?
취소하면 자산 배분 보유량은 지금 그대로 둡니다.`);
  if(!prepareTrade(keys)||allocOf()!==a)return false;
  return saveTrade(true,()=>{
    const current=allocOf();
    if(!revert){
      if(!commit())return false;
      if(hit.length){hit.forEach(k=>delete current.trades[k]);if(!Object.keys(current.trades).length)delete current.trades;}
      return !hit.length||savedAllocation();
    }
    return editTrade(current,hit,trade,{mode:"batch",commit,operation:draft=>{
      const averageOnly=trade?reverseRebuyAverage(draft,hit,trade):null;
      if(averageOnly===false)return false;
      hit.forEach(k=>revertTrade(draft,k));
      if(averageOnly)for(const [id,row] of averageOnly){
        const it=uniqueAllocItem(draft,id);
        if(Object.hasOwn(row,"averagePrice"))it.averagePrice=row.averagePrice;else delete it.averagePrice;
      }
      return {save:true,show:()=>tradeToast(`자산 배분 되돌림 · ${hit.length}건`)};
    }});
  });
}
// 수량·가격·금액 정정은 이미 반영한 양을 같은 비율로 맞춘다.
function rescale(key,trade,saveSource=false,commit,previousQty,afterApply,atomic=false){
  return saveTrade(!!commit&&!saveSource,()=>saveCompletedAllocation(atomic,()=>{
    const a=allocOf(),existing=a?.trades?.[key];
    if(existing?.items?.some(row=>allocAccountAbsent(a,row.id))){
      toast("삭제된 자산 항목에 반영한 기록이 있어 비율로 정정할 수 없습니다. 계좌와 기존 기록을 확인해 주세요.");return false;
    }
    const adjusted=existing&&(commit||saveSource&&key.startsWith("buy:"))&&typeof linkedRecords==="object"&&typeof state==="object"
      ?linkedRecords.tradeEditInAssets({planner:state,assets:{allocation:a}},key,trade):trade;
    if(!adjusted){toast("기존 체결의 분할 단위를 확인할 수 없습니다.");return false;}
    return editTrade(a,[key],adjusted,{mode:"rescale",commit,saveSource,afterApply,operation:draft=>{
      const entry=draft.trades?.[key];if(!entry)return {};
      const snapshot=buyAverageBefore(draft,key),before=JSON.stringify(entry);
      if(entry.qty==null&&previousQty>0)entry.qty=previousQty;
      const rec=rescaleTrade(draft,key,adjusted),average=matchBuyAverage(draft,key,snapshot,adjusted);
      if(adjusted.splitBasis)entry.splitBasis=adjusted.splitBasis;
      return {save:average||JSON.stringify(entry)!==before,show:rec||average?
        ()=>tradeToast(`자산 배분도 맞춤 · ${describe(rec||entry)}${average?" · 평균매수가 맞춤":""}`):null};
    }});
  }));
}
// 체결가만 고칠 때는 자산 수량을 재반영하지 않는다.
function reprice(key,trade,commit,atomic=false){
  return saveCompletedAllocation(atomic,()=>editTrade(allocOf(),[key],trade,{mode:"price",commit,saveSource:true,operation:draft=>{
    const average=matchBuyAverage(draft,key,buyAverageBefore(draft,key),trade);
    const price=plus(trade.execPrice),text=price===null?"미입력":trade.currency==="USD"?`$${moneyInputText(price)}`:`${moneyInputText(price)}원`;
    return {show:()=>toast(`체결가 ${text} 반영${average?" · 평균매수가 맞춤":""}`)};
  }}));
}
// 분할매수 기록 회차의 수량을 고치거나 취소할 때: 바뀐 양만 지금 매수 1순위 계좌(targetId)에 더하거나 뺀다(이어 사기·되팔기 모두 1순위 기준).
// 처음 반영한 계좌는 그대로 두고, 반영 기록 items에는 계좌별로 실제 더한 양을 합쳐 둔다. 뺄 보유량이 모자라면 0까지만 빼고 알린다.
// o = {key, ticker(회차 실제 코드), targetId, trade: 바뀐 양 {sign, qty, price, value, currency}, total: 새 누적 {qty, value}}. total이 0이면 기록을 지운다.
// 반영 기록이 없으면(처음에 '반영 안 함') 자산 배분은 그대로 둔다.
function shift(o,commit){return saveCompletedAllocation(o.atomic,()=>{
  const a=allocOf();
  return editTrade(a,[o.key],o.trade,{ids:a?.trades?.[o.key]?[o.targetId]:[],
    mode:plus(o.total?.qty)||plus(o.total?.value)?"shift":"undo",
    commit,saveSource:o.saveSource,afterApply:o.afterApply,operation:draft=>shiftDraft(draft,o)});
});}
function shiftDraft(a,o){
  const rec=a.trades?.[o.key];if(!rec)return {};
  const before=buyAverageBefore(a,o.key);
  const it=uniqueAllocItem(a,o.targetId), row=it&&(plus(o.trade?.qty)||plus(o.trade?.value))?tradeRows(a,assetStore.prices,o.ticker,o.trade,o.targetId).find(r=>r.it.id===it.id):null;
  if(!it)return false;
  const dir=o.trade?.sign<0?-1:1, items=Array.isArray(rec.items)?rec.items:[];let done=0,short=false,field="shares";
  const shareQty=row?.unit==="shares"&&!row.converted?plus(o.trade?.qty):null;
  const rawN=shareQty!==null?linkRound(shareQty,shareAdjustStep(it,shareQty)):row?.n;
  if(rawN){
    field=row.unit==="shares"?"shares":"amount";
    const existing=items.find(x=>x?.id===it.id&&finite(x[field])!==null&&!x.converted);
    const step=field==="shares"?shareHoldStep(it,it.shares,rawN,existing?.shares):0.01, s=field==="amount"?allocationSummary(a,assetStore.prices):null;
    const was=finite(it.amount)||0, v=s?.items.get(it.id)?.value||0, want=field==="shares"?rawN:rawN*(was>0&&v>0?was/v:1);
    const fresh=finite(it[field])===null;done=bumpField(it,field,dir*want,step);short=Math.abs(done)+step/2<want;
    if(done&&field==="amount"&&!(was>0)&&finite(it.shares)===null)resetBase(it,assetStore.prices,a);
    const e=done&&existing;
    if(e){e[field]=linkRound(e[field]+done,step);delete e.exact;if(e.fresh&&field==="shares"&&!(finite(it.shares)>0))delete it.shares;}else if(done)items.push({id:it.id,[field]:done,...(fresh&&field==="shares"?{fresh:true}:{})});
    // 반올림 전 양뿐 아니라 최초 평단의 0주 경계는 실제 수량 없이도 보존한다.
    rec.items=items.filter(x=>finite(x?.shares)||finite(x?.amount)||finite(x?.exact)||isAccountAverageOrigin(o.key,x,true));
  }
  if(!plus(o.total?.qty)&&!plus(o.total?.value)){delete a.trades[o.key];if(!Object.keys(a.trades).length)delete a.trades;}
  else Object.assign(rec,{qty:plus(o.total.qty),value:plus(o.total.value)});
  const average=matchBuyAverage(a,o.key,before,o.trade);
  return {save:true,show:()=>{
    if(done)toast(`자산 배분도 맞춤 · ${describe({items:[{id:it.id,[field]:done}]})}${short?" · 보유량이 모자라 일부만 뺐습니다":""}${average?" · 평균매수가 맞춤":""}`);
    else if(row?.n&&dir<0)toast(`자산 배분 · ${it.name} 보유량이 없어 빼지 못했습니다`);
  }};
}
return {prepareTrade,notice:toast,viewAction:toastAct,leaveView:toastLeave,buyKeyOwnerUnique,keepBuyPlans,keepTargets,line,holding,holdingsProfit,holdingsProfitLine,holdingProfit,holdingProfitLine,account,reflected,check,uncheck,forget,rescale,shift,reprice,initialize};
})();
