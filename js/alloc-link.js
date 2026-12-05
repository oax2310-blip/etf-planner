// 플래너 체결의 자산 배분 연결 화면·계좌 선택·결과 알림. 계산은 assets-calc.js, 기록·동기화는 assetStore.
// 기능 규칙은 해당 함수 주석, 공통 작업 규칙은 AGENTS.md.
const allocLink = (()=>{
const allocOf=()=>assetStore.doc?.allocation||null;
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
function prepareTrade(key,ids=[],averageEdit=false){
  assetStore.absorbLocal?.();
  if(typeof tradeStorage==="object"&&tradeStorage.pending()){toast(tradeStorage.message);return false;}
  const keys=Array.isArray(key)?key:[key],a=allocOf();
  if(tradeAccountsSafe(a,keys,ids))return !averageEdit||allowAverageEpochEdit(a,keys,ids,null,averageEdit==="remove",averageEdit?.price,averageEdit?.shift);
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
  return {count,eligible,missingFx,amount,rate,amountText:profitSigned(amount),rateText:profitRate(rate),amountTone:profitColor(amount),rateTone:profitColor(rate),tip:tip.join(" · ")};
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
let toastEl=null,toastTimer=0;
function toast(text){
  if(!toastEl){toastEl=document.createElement("div");toastEl.className="link-toast";toastEl.setAttribute("role","status");document.body.append(toastEl);}
  toastEl.textContent=text;toastEl.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>toastEl.classList.remove("show"),4500);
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
function savedAllocation(show){
  const done=ok=>{if(ok===false)return false;show?.();return true;};
  const saved=assetStore.saveSection("allocation");
  return saved?.then?saved.then(done):done(saved);
}
function redrawTrade(result,draw){
  if(result?.then)return result.then(value=>{draw?.();return value;});
  draw?.();return result;
}
function apply(key, o, picks){
  const a=allocOf();if(!a||!tradeAccountsSafe(a,[key],picks.map(p=>p.id)))return false;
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
      return unit!=="shares"||qty!==Math.abs(row.shares)?{...row,qty}:row;
    });
  }
  const average=matchBuyAverage(a,key,before,o.trade);
  const had=!!previous;
  if(!rec&&!had&&!o.saveSource)return true;
  return savedAllocation(rec?()=>tradeToast(`자산 배분 반영 · ${describe(rec)}${average?" · 평균매수가 맞춤":""}`):null);
}
// ---------- 계좌 고르는 창 ----------
let pending=null; // 창에서 고르는 중인 체크 {o, rows}
const dialog=()=>$("linkDialog");
// 처음 고른 계좌: 같은 출처(prefer 키 앞부분 순서)의 가장 최근 반영 계좌 → 계획이 붙은 종목(ownId) → 지금 평가액이 가장 큰 계좌
// by = 고른 근거(맞은 prefer 순번, 'own', 'value'). 재매수 화면의 손절·재매수 계좌 줄(account)도 같은 결과를 보인다.
function preferredPick(rows, o){
  const trades=Object.entries(allocOf()?.trades||{});
  for(const [by,prefix] of (o.prefer||[]).entries()){
    const hit=trades.filter(([k,t])=>k.startsWith(prefix)&&Array.isArray(t?.items)).sort((x,y)=>String(y[1].at).localeCompare(String(x[1].at)))[0];
    const r=hit&&rows.filter(r=>hit[1].items.some(e=>e.id===r.it.id)).sort((x,y)=>y.value-x.value)[0];if(r)return {row:r,by};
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
function commitCheck(o,picks){
  if(!tradeAccountsSafe(allocOf(),[o.key],picks.map(p=>p.id)))return false;
  return saveTrade(!o.saveSource,()=>{
    if((picks.length||!o.saveSource&&o.picks)&&allocOf()?.trades?.[o.key]){
      // 통합 매도 정정은 예전 시각을 유지한다. 새 반영 계좌도 검사하되 실제 증감이 보존되는 행은 건드리지 않는다.
      const kept=o.group?new Set(picks.filter(p=>p.preserve).map(p=>p.id)):null;
      const extraIds=o.group?picks.filter(p=>!p.preserve&&p.unit==="shares"&&p.n>0).map(p=>p.id):[];
      if(!allowRebuyAverageEdit(allocOf(),[o.key],o.trade,{undo:true,extraIds,kept}))return false;
    }
    const key=o.commit();if(!key)return false;
    if(picks.length)return apply(key,o,picks);
    if(o.saveSource)return savedAllocation();
    // 통합 매도의 누적량이 0이면 이전 반영을 되돌린다. 창의 '반영 안 함'은 그대로 둔다.
    if(o.picks&&allocOf()?.trades?.[key])return uncheck(key);
    return true;
  });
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
    const ids=o.picks.map(p=>p.id);
    if(!allocOf()||new Set(ids).size!==ids.length||!tradeAccountsSafe(allocOf(),[o.key],ids)||o.picks.some(p=>!Number.isFinite(p.n)||p.n<0)){o.redraw?.();return false;}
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
  const at=Date.parse(rec.at), ticker=linkTicker(assetTradeTicker(it));
  return ticker&&typeof state==="object"&&Array.isArray(state.splitLog)&&state.splitLog.some(split=>
    split?.assets&&!split.dismissed&&linkTicker(split.ticker)===ticker&&!(Date.parse(split.appliedAt)<at));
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
function allowAverageEpochEdit(a,keys,extraIds=[],kept=null,removeOrigin=false,priceTrade=null,shiftTrade=null){
  const byId=new Map(),removedById=new Map(),buyAfter=new Map(),selected=new Set(keys);
  let scansSaleSequence=false;
  for(const key of selected){
    const rec=a?.trades?.[key];
    if(!rec)continue;
    const proposed=priceTrade||shiftTrade;
    const affected=proposed?new Set(buyAverageChanges(a,key,buyAverageBefore(a,key),proposed).map(x=>x.id)):null;
    if(shiftTrade)for(const id of extraIds)affected.add(id);
    const ids=new Set(extraIds),at=Date.parse(rec.at),rows=Array.isArray(rec.items)?rec.items:[];
    // 통합 매도의 새 배정과 0주 환산 행은 기존 차감 없이 새 수량만 생기는 정정이다.
    // 호출부는 사본에서 수량이 실제 바뀌는 계좌 또는 통합 매도에서 새로 반영할 계좌만 넘긴다.
    const newSaleIds=extraIds.length&&(key.startsWith("sell:")||key.startsWith("cut:"))?new Set(extraIds.filter(id=>
      !rows.some(row=>row?.id===id&&finite(row.shares)<0))):null;
    for(const row of rows){
      const qty=finite(row?.shares);
      if(qty!==null&&!kept?.has(row.id)&&(qty!==0||plus(row.exact)!==null))ids.add(row.id);
      if(removeOrigin&&!kept?.has(row.id)&&isAccountAverageOrigin(key,row,true)){
        const removed=removedById.get(row.id)||[],held=finite(uniqueAllocItem(a,row.id)?.shares);
        removed.push({at,hasRemainder:qty<=0||held===null||held>qty});removedById.set(row.id,removed);
      }
    }
    for(const id of ids){
      if(affected&&!affected.has(id))continue;
      const prior=byId.get(id)||[],crossesLaterSale=key.startsWith("buy:")||newSaleIds?.has(id)===true;
      scansSaleSequence||=crossesLaterSale;
      prior.push({key,at,crossesLaterSale});byId.set(id,prior);
    }
  }
  if(!byId.size&&!removedById.size)return true;
  for(const [key,rec] of Object.entries(a.trades)){
    const at=Date.parse(rec?.at);
    for(const row of Array.isArray(rec?.items)?rec.items:[]){
      const removed=removedById.get(row?.id);
      const shares=finite(row?.shares);
      // 기존 입고 행의 0주는 정확 수량이 남아 있거나 첫 평단 표식으로 보존됐다면 다시 증감될 수 있다.
      if(removed&&!selected.has(key)&&(shares||shares===0&&(finite(row?.exact)||isAccountAverageOrigin(key,row,true))))for(const origin of removed){
        if(at>origin.at)origin.later=true;
        else origin.earlier=true;
      }
      const prior=byId.get(row?.id);
      if(!prior)continue;
      // 뒤 매수는 원가 표식과 관계없이 실제 반영한 계좌 수량으로 판단한다.
      // 환산 매수와 평단 공란도 보유를 쌓는다. 원가를 실제로 고칠지는 위의 같은 계산으로 판정한다.
      if(scansSaleSequence&&reflectedBuyIncrease(key,shares)&&Number.isFinite(at)){
        buyAfter.set(row.id,Math.max(buyAfter.get(row.id)??-Infinity,at));
      }
      if(!isAccountAverageOrigin(key,row,true))continue;
      if(prior.some(old=>old.key!==key&&!(at<old.at))){
        toast("이 체결 뒤 계좌의 평균매수가가 새로 시작되어 이전 체결을 자동으로 바꿀 수 없어요.");
        return false;
      }
    }
  }
  if(buyAfter.size)for(const [key,rec] of Object.entries(a.trades)){
    if(selected.has(key))continue;
    const at=Date.parse(rec?.at);
    for(const row of Array.isArray(rec?.items)?rec.items:[]){
      if(finite(row?.shares)<0&&buyAfter.get(row.id)>=at&&
          byId.get(row.id).some(old=>old.crossesLaterSale&&old.at<=at)){
        toast("이 체결 뒤 매도한 뒤 다시 산 보유가 있어 이전 체결을 지금 수량에 자동 반영할 수 없어요.");
        return false;
      }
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
    const at=Date.parse(entry?.at);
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
    const at=Date.parse(rec?.at);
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
  if(!it||!origin||!ticker)return null;
  const anchor=origin.at;
  if(rebuyAverageSplitUncertain(it,{at:new Date(anchor).toISOString()}))return false;
  const timeline=[];
  let seen=false;
  for(const [name,entry] of trades){
    const at=Date.parse(entry?.at);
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
function allowRebuyAverageEdit(a,keys,trade,{undo=false,resizeSale=false,batch=false,amendBuy=false,retainedBuyOrigins=null,retainedBuyAllocations=null,changedBuyIds=null,extraIds=[],kept=null}={}){
  if(!a?.trades)return true;
  const selected=new Set(keys), trades=Object.entries(a.trades);
  if(!allowAverageEpochEdit(a,keys.filter(key=>undo||resizeSale||key.startsWith("buy:")||key.startsWith("rebuy:")),extraIds,kept,undo))return false;
  const markedByAccount=new Map(),quantityEditsByAccount=new Map(),addsByAccount=new Map(),sellsByAccount=new Map(),latestSaleByAccount=new Map();
  if(!batch)for(const key of selected){
    if(!rebuyAverageRecoverable(a,key,buyAverageBefore(a,key),trade))return false;
  }
  for(const [key,rec] of trades){
    for(const row of Array.isArray(rec?.items)?rec.items:[]){
      const shares=finite(row?.shares);
      const mark=key.startsWith("rebuy:")&&!row?.converted&&plus(row?.execPrice)!==null&&
        (shares>0||shares===0&&plus(row?.exact)!==null); // 계좌별 반올림 0주에도 기존 평단 변경의 근거는 남는다.
      // 처음엔 평균가를 합산하지 않았더라도 지금 남은 평균가가 있으면 옛 수량을 바꿀 때 쓰일 수 있다.
      const quantityEdit=!mark&&key.startsWith("rebuy:")&&selected.has(key)&&
        (undo&&shares>0||amendBuy&&changedBuyIds?.has(row?.id))&&plus(uniqueAllocItem(a,row?.id)?.averagePrice)!==null;
      if(!shares&&!mark&&!quantityEdit)continue;
      const fill={key,when:Date.parse(rec.at),shares,price:row.converted?null:plus(row.execPrice)};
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
      if(selected.has(key)&&kept?.has(row.id))continue;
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
      if(!selected.has(fill.key))continue;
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
  const resizedSales=resizeSale?new Set(extraIds):null;
  for(const [key,rec] of trades){
    const selectedSale=selected.has(key);
    for(const row of Array.isArray(rec?.items)?rec.items:[]){
      // 이전에 0주였어도 사본에서 새 차감이 생기면 매도 구간을 확인한다.
      if(!(finite(row?.shares)<0||selectedSale&&resizedSales?.has(row?.id))||selectedSale&&kept?.has(row.id))continue;
      const saleAt=Date.parse(rec.at), it=uniqueAllocItem(a,row.id);
      if(!it)continue;
      const evidence=new Set([...(markedByAccount.get(row.id)||[]),...(quantityEditsByAccount.get(row.id)||[])]);
      if(selectedSale&&(undo||resizeSale)){
        const subsequent=afterSale(row.id,saleAt).filter(fill=>reflectedBuyIncrease(fill.key,fill.shares)&&!evidence.has(fill));
        // 단순히 원가가 없는 옛 부분 매도는 유지한다. 새 보유에 원가가 있거나 이전 원장이 전량 매도를
        // 증명하는 경우에는 표식 없이 들어온 수량도 매도 취소·정정으로 함께 바뀔 수 있다.
        if(subsequent.length&&(plus(it.averagePrice)!==null||accountSaleClosedHolding(it,row.id,saleAt,trades)===true)){
          for(const fill of subsequent)evidence.add(fill);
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
function uncheck(key,trade,saveSource=false,commit){
  if(!tradeAccountsSafe(allocOf(),[key]))return false;
  return saveTrade(!!commit,()=>{
    const a=allocOf();
    if(!allowRebuyAverageEdit(a,[key],trade,{undo:true}))return false;
    if(commit&&!commit())return false;
    if(!a?.trades?.[key])return !saveSource||savedAllocation();
    const before=buyAverageBefore(a,key),rec=revertTrade(a,key);if(!rec)return false;
    const average=matchBuyAverage(a,key,before,trade);
    return savedAllocation(()=>tradeToast(`자산 배분 되돌림 · ${rec.items.map(e=>allocItemById(a,e.id)?.name).filter(Boolean).slice(0,2).join(" · ")||rec.label}${average?" · 평균매수가 맞춤":""}`));
  });
}
// 초기화의 기존 수량 되돌림 순서는 보존한다. 평균가만 별도 사본에서 최근 체결부터 풀어
// 손절 복원분이 이전 매수의 실제 기준 수량에 섞이지 않게 한다. 두 순서의 최종 수량이 다르면 저장 전에 중지한다.
function reverseRebuyAverage(a,keys,trade){
  const marked=new Set(keys), tracked=keys.some(k=>k.startsWith("rebuy:")&&
    Array.isArray(a.trades?.[k]?.items)&&a.trades[k].items.some(e=>plus(e?.execPrice)!==null));
  if(!tracked)return null;
  const order=Object.keys(a.trades).filter(k=>marked.has(k)).reverse()
    .sort((x,y)=>String(a.trades[y].at).localeCompare(String(a.trades[x].at)));
  const clone=()=>({...a,groups:(a.groups||[]).map(g=>({...g,items:(g.items||[]).map(it=>({...it}))})),trades:{...a.trades}});
  const draft=clone();
  for(const k of order){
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
    if(revert&&!allowRebuyAverageEdit(current,hit,trade,{undo:true,batch:true}))return false;
    const averageOnly=revert&&trade?reverseRebuyAverage(current,hit,trade):null;
    if(averageOnly===false)return false;
    if(!commit())return false;
    if(revert){
      hit.forEach(k=>revertTrade(current,k));
      if(averageOnly)for(const [id,row] of averageOnly){
        const it=uniqueAllocItem(current,id);
        if(!it||it.shares!==row.shares)continue; // 보유량 부족으로 되돌림 순서의 결과가 다르면 평균가는 추정하지 않는다.
        if(Object.hasOwn(row,"averagePrice"))it.averagePrice=row.averagePrice;
        else delete it.averagePrice;
      }
    }else if(hit.length){hit.forEach(k=>delete current.trades[k]);if(!Object.keys(current.trades).length)delete current.trades;}
    return !hit.length||savedAllocation(revert?()=>tradeToast(`자산 배분 되돌림 · ${hit.length}건`):null);
  });
}
// 같은 체결 정정을 사본에 적용해 환산 매도의 실제 수량 변화와
// 재매수 자체의 최초 평단 표식이 반올림 후에도 양수로 남는 계좌를 확인한다.
function rescaleAveragePreview(a,key,record,trade,previousQty){
  const rows=Array.isArray(record?.items)?record.items:[];
  const ids=new Set(rows.filter(row=>finite(row?.shares)<0||finite(row?.shares)===0&&finite(row.exact)<0).map(row=>row.id));
  const rebuy=key.startsWith("rebuy:")&&rows.some(row=>finite(row?.shares)!==null);
  if(!ids.size&&!rebuy)return {};
  const affected=new Set(rows.map(row=>row?.id)),itemCopies=new Map();
  const groups=(a.groups||[]).map(g=>({...g,items:(g.items||[]).map(it=>{
    if(!affected.has(it.id))return it;
    const copy={...it};
    if(ids.has(it.id))itemCopies.set(it.id,{before:it.shares,copy});
    return copy;
  })}));
  const entry={...record,items:record.items.map(row=>({...row}))};
  if(entry.qty==null&&previousQty>0)entry.qty=previousQty;
  const draft={...a,groups,trades:{...a.trades,[key]:entry}};
  rescaleTrade(draft,key,trade);
  const changedSaleIds=[...itemCopies].filter(([, {before,copy}])=>before!==copy.shares).map(([id])=>id);
  const changed=new Set(changedSaleIds);
  // 원장 수량 비교에는 계좌별 반올림과 보유량 한도가 적용된 실제 반영량을 쓴다.
  const changedBuyIds=rebuy?new Set(rows.filter((row,i)=>finite(row?.shares)!==null&&
    row.shares!==entry.items[i]?.shares).map(row=>row.id)):null;
  const activeBuys=rebuy?entry.items.filter(row=>!row?.converted&&finite(row?.shares)>0&&plus(row?.execPrice)!==null):null;
  const sameZeroBuys=rebuy?new Set(rows.filter((row,i)=>finite(row?.shares)===0&&finite(entry.items[i]?.shares)===0).map(row=>row.id)):null;
  return {
    resizeSale:changed.size>0,extraIds:changedSaleIds,
    kept:ids.size?new Set(rows.map(row=>row?.id).filter(id=>!changed.has(id))):sameZeroBuys,
    changedBuyIds,retainedBuyAllocations:rebuy?new Set(activeBuys.map(row=>row.id)):null,
    retainedBuyOrigins:rebuy?new Set(activeBuys.filter(row=>row.avgFresh===true).map(row=>row.id)):null
  };
}
// 수량·가격·금액 정정은 이미 반영한 양을 같은 비율로 맞춘다.
function rescale(key,trade,saveSource=false,commit,previousQty){
  if(!tradeAccountsSafe(allocOf(),[key]))return false;
  return saveTrade(!!commit,()=>{
    const a=allocOf(),existing=a?.trades?.[key];
    const adjusted=existing&&(commit||saveSource&&key.startsWith("buy:"))&&typeof linkedRecords==="object"&&typeof state==="object"
      ?linkedRecords.tradeEditInAssets({planner:state,assets:{allocation:a}},key,trade):trade;
    if(!adjusted){toast("기존 체결의 분할 단위를 확인할 수 없습니다.");return false;}
    const preview=existing?rescaleAveragePreview(a,key,existing,adjusted,previousQty):{};
    if(!allowRebuyAverageEdit(a,[key],adjusted,{...preview,amendBuy:key.startsWith("rebuy:")}))return false;
    if(commit&&!commit())return false;
    if(!existing)return !saveSource||savedAllocation();
    const snapshot=buyAverageBefore(a,key),before=JSON.stringify(existing);
    if(existing.qty==null&&previousQty>0)existing.qty=previousQty;
    const rec=rescaleTrade(a,key,adjusted),average=matchBuyAverage(a,key,snapshot,adjusted);
    if(adjusted.splitBasis)existing.splitBasis=adjusted.splitBasis;
    if(!saveSource&&!average&&JSON.stringify(a.trades[key])===before)return true;
    return savedAllocation(rec||average?()=>tradeToast(`자산 배분도 맞춤 · ${describe(rec||a.trades[key])}${average?" · 평균매수가 맞춤":""}`):null);
  });
}
// 체결가만 고칠 때는 자산 수량을 재반영하지 않는다. 호출부가 바꾼 회차 execPrice도 평균가·표식과 같은 저장에 담는다.
function reprice(key,trade){
  const a=allocOf();if(!tradeAccountsSafe(a,[key])||!allowAverageEpochEdit(a,[key],[],null,false,trade))return false;
  const average=a&&matchBuyAverage(a,key,buyAverageBefore(a,key),trade);
  return savedAllocation(average?()=>toast("자산 배분도 맞춤 · 평균매수가 맞춤"):null);
}
// 분할매수 기록 회차의 수량을 고치거나 취소할 때(출처 기록을 저장한 뒤): 바뀐 양만 지금 매수 1순위 계좌(targetId)에 더하거나 뺀다(이어 사기·되팔기 모두 1순위 기준).
// 처음 반영한 계좌는 그대로 두고, 반영 기록 items에는 계좌별로 실제 더한 양을 합쳐 둔다. 뺄 보유량이 모자라면 0까지만 빼고 알린다.
// o = {key, ticker(회차 실제 코드), targetId, trade: 바뀐 양 {sign, qty, price, value, currency}, total: 새 누적 {qty, value}}. total이 0이면 기록을 지운다.
// 반영 기록이 없으면(처음에 '반영 안 함') 자산 배분은 그대로 둔다.
function shift(o){
  const a=allocOf(),rec=a?.trades?.[o.key];
  const remove=!plus(o.total?.qty)&&!plus(o.total?.value);
  if(!tradeAccountsSafe(a,[o.key],rec?[o.targetId]:[])||
    !allowAverageEpochEdit(a,[o.key],[o.targetId],null,remove,null,remove?null:o.trade))return false;
  if(!rec)return !o.saveSource||savedAllocation();
  const before=buyAverageBefore(a,o.key);
  const it=uniqueAllocItem(a,o.targetId), row=it&&(plus(o.trade?.qty)||plus(o.trade?.value))?tradeRows(a,assetStore.prices,o.ticker,o.trade,o.targetId).find(r=>r.it.id===it.id):null;
  if(!it)return;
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
  return savedAllocation(()=>{
    if(done)toast(`자산 배분도 맞춤 · ${describe({items:[{id:it.id,[field]:done}]})}${short?" · 보유량이 모자라 일부만 뺐습니다":""}${average?" · 평균매수가 맞춤":""}`);
    else if(row?.n&&dir<0)toast(`자산 배분 · ${it.name} 보유량이 없어 빼지 못했습니다`);
  });
}
return {prepareTrade,buyKeyOwnerUnique,keepBuyPlans,keepTargets,line,holding,holdingsProfit,holdingsProfitLine,holdingProfit,holdingProfitLine,account,reflected,check,uncheck,forget,rescale,shift,reprice,initialize};
})();
