// 자산 현황 화면의 공통 도구·탭·자산 배분(투자구성 포함). 월별 손익·저축 계획·할부는 assets-ledger.js·assets-savings.js·assets-installments.js, 동기화 표시·첫 화면은 assets-start.js(이 순서로 불러온다).
// 기능 규칙은 해당 함수 주석, 계산·기록은 assets-calc.js·assets-store.js, 공통 작업 규칙은 AGENTS.md.
const A_UI_KEY = "etf-planner-assets-ui";
const A_STALE_DAYS = 3; // 시세 기준일이 이보다 오래되면 ‘갱신 필요’ 배지(js/prices.js PRICE_STALE_DAYS와 같음)
const el = id => document.getElementById(id), all = sel => document.querySelectorAll(sel);
const escA = v => String(v ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[ch]));
const noteLineA = v => escA(String(v ?? "").replace(/\s+/g," ").trim());
const nfFixed1 = new Intl.NumberFormat("ko-KR",{minimumFractionDigits:1,maximumFractionDigits:1});
const nf0 = new Intl.NumberFormat("ko-KR",{maximumFractionDigits:0}), nf1 = new Intl.NumberFormat("ko-KR",{maximumFractionDigits:1}), nf2 = new Intl.NumberFormat("ko-KR",{maximumFractionDigits:2}), nfShares = new Intl.NumberFormat("ko-KR",{maximumFractionDigits:8});
const man = v => `${nf1.format(Math.round((Number(v)||0)*10)/10)}만원`;
const wonA = v => `${nf0.format(Math.round(Number(v)||0))}원`;
const pc = v => v===null||v===undefined||!Number.isFinite(Number(v)) ? "—" : `${(Math.abs(v)<1?nf2:nf1).format(Number(v))}%`;
// 원 → '2억 1,615만원'(만원 아래 반올림)
function eok(v){ if(v===null||v===undefined||!Number.isFinite(Number(v)))return "—"; const m=Math.round(Math.abs(v)/1e4), s=v<0?"−":"";
  if(m>=1e4){const e=Math.floor(m/1e4),r=m%1e4;return `${s}${nf0.format(e)}억${r?` ${nf0.format(r)}만원`:"원"}`;} return m?`${s}${nf0.format(m)}만원`:wonA(v); }
const PEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v ?? d; } catch { return d; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const newId = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
const numIn = moneyInputNumber;
const moneyAttrs = 'type="text" inputmode="decimal" autocomplete="off" data-money';
const moneyText = v => escA(moneyInputText(v));
// 음수가 될 수 있는 칸(손익·순자산·증가율 등)은 inputmode=numeric. 삼성 키보드는 소수 키패드(decimal)·type=number 키패드에 '-' 키가 없고, numeric 키패드에는 '-'와 '.'이 모두 있다(실기기 확인).
const signedMoneyAttrs = moneyAttrs.replace('inputmode="decimal"','inputmode="numeric"');
// 쉼표 없는 비율(%) 칸은 pattern으로 숫자가 아닌 값을 막아 type=number처럼 onChange가 저장하지 않게 한다.
const signedNumAttrs = 'type="text" inputmode="numeric" autocomplete="off" pattern="-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)"';

let doc=assetStore.doc, prices=assetStore.prices;
// 고른 탭·연도·시나리오는 이 기기 etf-planner-assets-ui에만 저장하고 동기화하지 않는다.
const ui = {tab:"alloc", year:null, scenario:null, ...readJson(A_UI_KEY, {})};
const setUi = patch => { Object.assign(ui, patch); writeJson(A_UI_KEY, ui); };
// 바꾼 구역의 savedAt을 새로 찍고 저장 → 잠시 뒤 동기화
function saveSection(section){return assetStore.saveSection(section);}

// ---------- 탭 ----------
const TABS = ["strategy","alloc","ledger","savings","installments"];
function openTab(tab){
  if(!TABS.includes(tab))tab="alloc";
  const returningToAlloc=tab==="alloc"&&ui.tab!==tab&&Boolean(doc.allocation);
  setUi({tab});
  if(returningToAlloc&&typeof refreshAllocBenchmarks==="function")refreshAllocBenchmarks();
  all("nav.tabs .tab[data-tab]").forEach(b=>{ const active=b.dataset.tab===tab; b.classList.toggle("active",active); if(active)b.setAttribute("aria-current","page"); else b.removeAttribute("aria-current"); });
  TABS.forEach(t=>el(t+"View").classList.toggle("hidden",t!==tab));
  document.querySelector(".price-refresh").classList.toggle("hidden",tab==="installments");
  render();
}
function render(){ if(ui.tab==="alloc"||ui.tab==="strategy") renderAlloc(ui.tab); if(ui.tab==="ledger") renderLedger(); if(ui.tab==="savings") renderSavings(); if(ui.tab==="installments") renderInstallments(); }
// 시세·동기화로 다시 그릴 때 입력 중인 칸이 있으면 미룬다(쓰던 값이 지워지지 않게)
let redrawLater = false, allocTotalSaving = false, allocIndexGesture = null;
let canceledAllocIndexPointer=null;
const isAssetEditor=element=>element&&/^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName)&&!element.closest("dialog");
function redrawIdle(){
  if(allocTotalSaving)return; // the edit schedules its own redraw after focus moves
  // 합계 쓰기가 끝났다는 비동기 알림도 마우스를 누른 버튼을 교체하지 않는다.
  if(allocPointerHeld){redrawLater=true;afterPointerRelease(()=>{if(redrawLater)redrawIdle();});return;}
  const active=document.activeElement;
  if(isAssetEditor(active)||(ui.tab==="alloc"&&allocIndexGesture)){ redrawLater=true; return; }
  redrawLater=false;
  const refocusIndex=ui.tab==="alloc"&&active?.matches?.("button.alloc-index-pill");
  render();
  if(refocusIndex)el("allocView").querySelector("button.alloc-index-pill")?.focus({preventScroll:true});
}
// 합계 입력의 포커스가 빠질 때 안내 숨김·미룬 다시 그리기는 누르던 버튼의 click이 끝난 뒤에 한다.
// 터치는 pointerup 뒤 같은 작업에서 mousedown→포커스 이동→click, 마우스는 pointerup 때 click이 온다.
let allocPointerHeld=false; const allocAfterPointer=[];
function afterPointerRelease(fn){ if(allocPointerHeld)allocAfterPointer.push(fn); else setTimeout(fn,0); }
function releaseAllocPointer(){ allocPointerHeld=false; const run=allocAfterPointer.splice(0); if(run.length)setTimeout(()=>run.forEach(fn=>fn()),0); }
document.addEventListener("pointerdown",e=>{if(e.isPrimary)allocPointerHeld=true;},true);
for(const type of ["pointerup","pointercancel"])document.addEventListener(type,e=>{if(e.isPrimary)releaseAllocPointer();},true);
addEventListener("blur",releaseAllocPointer);
document.addEventListener("focusout",e=>{
  const hint=e.target?.id==="allocTotal"?el("allocTotalHint"):null;
  hint?.classList.add("hold");
  afterPointerRelease(()=>{hint?.classList.remove("hold"); if(redrawLater)redrawIdle();});
});
// 네이티브 click이 끝날 때까지 같은 버튼을 유지한다. hit test는 터치의 암묵 캡처와 무관한 실제 해제 위치다.
function releaseAllocIndexGesture(e){
  const gesture=allocIndexGesture;
  if(!gesture||gesture.ending)return;
  if(e.type!=="blur"){
    if(gesture.kind==="key"?e.type!=="keyup"||e.key!==" ":e.pointerId!==gesture.id)return;
  }
  gesture.ending=true;
  gesture.canceled=e.type==="blur"||e.type==="pointercancel"||
    (e.type==="pointerup"&&!gesture.button.contains(document.elementFromPoint(e.clientX,e.clientY)));
  // 지연된 터치 click의 대상은 재렌더 뒤의 새 버튼일 수도 있어 포인터 ID로 취소를 기억한다.
  if(gesture.kind==="pointer"&&gesture.canceled)canceledAllocIndexPointer=gesture.id;
  // 터치 click은 pointerup 뒤 별도 태스크에서 오기도 한다. 클릭이 없을 때만 대기 상한을 쓴다.
  setTimeout(()=>finishAllocIndexGesture(gesture),gesture.touch&&!gesture.canceled?400:0);
}
function finishAllocIndexGesture(gesture){
  if(allocIndexGesture!==gesture)return;
  allocIndexGesture=null;
  if(redrawLater)setTimeout(()=>{if(redrawLater)redrawIdle();},0);
}
document.addEventListener("pointerup",releaseAllocIndexGesture,true);
document.addEventListener("pointercancel",releaseAllocIndexGesture,true);
document.addEventListener("keyup",releaseAllocIndexGesture,true);
addEventListener("blur",releaseAllocIndexGesture);
// 칸 공통: 바뀌면 set(값, 칸) → false가 아니면 저장 → 다시 그림
const onChange = (sel, section, set) => all(sel).forEach(x=>x.onchange=()=>{ if(!x.validity.valid)return; if(set(x.value,x)!==false) saveSection(section); render(); });
function emptyCard(title, text, button){ return `<div class="card empty assets-empty"><h2>${title}</h2><p>${text}</p>${button}</div>`; }
const priceDays = asOf => { const [y,m,d]=String(asOf).split("-").map(Number), n=new Date(); return Math.round((Date.UTC(n.getFullYear(),n.getMonth(),n.getDate())-Date.UTC(y,m-1,d))/864e5); };
function quoteText(q){
  if(!q)return "";
  const days=q.asOf?priceDays(q.asOf):NaN, status=q.stale?"갱신 실패":!Number.isFinite(days)||days>A_STALE_DAYS?"갱신 필요":"";
  const detail=q.stale?"시세 갱신에 실패해 이전 가격을 표시합니다.":Number.isFinite(days)?`시세가 ${A_STALE_DAYS}일 넘게 갱신되지 않았습니다.`:"시세 기준일을 확인할 수 없습니다.";
  return `${q.currency==="USD"?`$${nf2.format(q.close)}`:wonA(q.close)}${q.manual?' <span class="quote-source">직접 입력</span>':""}${status?` <span class="quote-status" title="${escA(detail+(q.asOf?` 마지막 시세: ${q.asOf}`:""))}"><span aria-hidden="true">!</span> ${status}</span>`:""}`;
}
const profitColorA = value => value>0?"profit-gain":value<0?"profit-loss":"";
// 손익률은 소수 둘째 자리로 보이므로 그 자리에서 반올림한 값으로 부호·색을 정한다(분할매수·분할매도 alloc-link.js profitRate·profitColor와 같음). 손익 금액 색은 그대로.
const profitRound2A = value => typeof value==="number"?Math.sign(value)*Math.round(Math.abs(value)*100)/100||0:value;
const profitRateColorA = value => profitColorA(profitRound2A(value));
// 원화 손익을 화면의 만원(소수 첫째 자리)으로 표시할 때, 서로 같은 절댓값은 양쪽 방향에서 같게 반올림한다.
const profitManRoundA = value => Math.sign(value)*Math.round(Math.abs(value)/1e4*10)/10||0;
const profitManSignedA = amount => `${amount>0?"+":amount<0?"−":""}${man(Math.abs(amount))}`;
// 평균매수가 표시: 달러는 소수 첫째 자리까지(반올림해 0이면 원래 자릿수), 원화·기타는 profitMoneyA와 같다. 저장값은 바꾸지 않는다.
const averageMoneyA = (value,currency) => currency==="USD"?`$${(Math.round(value*10)>0?nf1:nfShares).format(value)}`:profitMoneyA(value,currency);
const profitMoneyA = (value,currency,signed=false) => value===null?"—":`${signed&&value>0?"+":value<0?"−":""}${currency==="USD"?`$${nf2.format(Math.abs(value))}`:currency==="KRW"?wonA(Math.abs(value)):nfShares.format(Math.abs(value))}`;
const profitRateA = value => {if(value===null)return "—";value=profitRound2A(value);return `${value>0?"+":value<0?"−":""}${nf2.format(Math.abs(value))}%`;};
// 합계 카드만: 긴 수익률은 한국어 큰 수 단위로 줄이고, 원래 표시는 툴팁과 화면 낭독기에 보존한다.
const profitCompactRateFormatA=new Intl.NumberFormat("ko-KR",{notation:"compact",maximumSignificantDigits:7});
function profitTotalRateA(rate){
  const full=profitRateA(rate), color=profitRateColorA(rate);
  if(full.length<=14)return `<b class="${color}">${full}</b>`;
  const magnitude=Math.abs(profitRound2A(rate)), digits=magnitude<1e16?7:4;
  const short=digits===7?profitCompactRateFormatA.format(magnitude):magnitude.toExponential(digits-1);
  const sign=rate<0?"−":"+", rounded=Number(magnitude.toPrecision(digits))!==magnitude;
  return `<b class="${color}" title="${full}"><span class="sr-only">${full}</span><span aria-hidden="true">${rounded?"≈":""}${sign}${short}%</span></b>`;
}
function profitResultA(p){
  return `<span>평가손익 <b class="${profitColorA(p.profit)}">${p.profit===null?p.shares===null?"수량 미입력":p.fx===null?"환율 대기":"시세 대기":profitMoneyA(p.profit,p.currency,true)}</b></span><span>손익률 <b class="${profitRateColorA(p.rate)}">${profitRateA(p.rate)}</b></span>`;
}
const zeroHoldingA = unit => `<span class="asset-profit-result">보유 0${unit}</span>`;
// 자산 배분 종목 줄의 짧은 손익: '손익 −$1,746.36 −11.42%'(평가손익·손익률). 계산할 수 없으면 수량 미입력·시세 대기·환율 대기를 보인다.
function profitLineA(p){
  if(p.profit===null)return `<span class="asset-profit-result">${p.shares===null?"수량 미입력":p.fx===null?"환율 대기":"시세 대기"}</span>`;
  const title=p.currentPriceKRW!==undefined?`Coinbase 달러 시세 $${nf2.format(p.q.close)} × 현재 환율 ${nf2.format(p.fx)}원 = ${wonA(p.currentPriceKRW)} 기준 · 국내 거래소 원화 시세와 차이가 날 수 있음`:"평가손익 · 손익률";
  return `<span class="asset-profit-result" title="${escA(title)}">손익 <b class="${profitColorA(p.profit)}">${profitMoneyA(p.profit,p.currency,true)}</b><b class="${profitRateColorA(p.rate)}">${profitRateA(p.rate)}</b></span>`;
}
// 화면의 전체 보유 손익만 원화로 합친다. 달러 손익에는 현재 환율(assetFx)을 적용하며 환차손익은 제외한다.
// 원화 평균가 코인은 이미 KRW이므로 다시 환산하지 않는다. 환율이 필요한 보유가 있으면 일부 원화만 전체 합계로 표시하지 않는다. 저장·공유 계산은 바꾸지 않는다.
// 기준 총자산(base)은 만원 단위다. 기존 원화 손익을 그대로 쓰되 계산 가능한 종목과 양수 분모가 있을 때만 계산한다.
function profitTotalA(summary,fx,futures,base){
  const include=!!futures&&!futures.reason,eligible=summary.eligible+(include?1:0),count=summary.count+(futures?1:0);
  const missingFx=!plus(fx)&&(summary.currencies.has("USD")||[...summary.items.values()].some(p=>p.fx===null&&p.shares>0&&p.averagePrice>0));
  if(missingFx)return {profit:null,assetRate:null,missingFx:true,eligible,count};
  let profit=0;
  for(const row of summary.currencies.values()){
    const factor=row.currency==="USD"?fx:1;
    profit+=row.profit*factor;
  }
  if(include)profit+=futures.profit;
  const assetRate=summary.eligible>0&&plus(base)?finite((profit/1e4)/base*100):null;
  return {profit:eligible?profit:null,assetRate,missingFx:false,eligible,count};
}

// ---------- 자산 배분 ----------
// 검색(이름·티커·실제 ETF 코드·그룹·소분류)은 메모리에만 두고 화면 목록만 거른다. 입력칸을 다시 만들지 않아 한글 조합·포커스를 유지하며 기록·합계는 바꾸지 않는다.
let allocQuery = "";
// 편입 계산은 실패해도 자산 배분 화면을 막지 않는다.
let memberRaw = null,memberPriceRaw=null;
const plannerRaw = () => memberLink.plannerRaw();
function memberInfo(a){ memberRaw=plannerRaw(); memberPriceRaw=memberLink.plannerPriceRaw?.(); try{ return memberLink.collect(a,prices); }catch{ return null; } }
// 플래너에서 분할매도·재매수를 추가·삭제하면(다른 탭의 저장·동기화, 뒤로 가기·화면 복귀 포함) 마지막으로 그린 뒤 바뀐 경우에만 편입 표시를 다시 그린다.
function memberRefresh(){ if(ui.tab==="alloc"&&memberRaw!==null&&(plannerRaw()!==memberRaw||memberLink.plannerPriceRaw?.()!==memberPriceRaw))redrawIdle(); }
addEventListener("storage",e=>{ if(e.key===memberLink.PLANNER_KEY||e.key===memberLink.PRICE_KEY||e.key===null||typeof tradeStorage==="object"&&e.key===tradeStorage.key)memberRefresh(); });
addEventListener("pageshow",memberRefresh);
document.addEventListener("visibilitychange",()=>{if(!document.hidden){memberRefresh();refreshAssetMarginHint();}});
// 그룹·현금·메모·투자구성 분류는 기본 접기. 사용자 선택은 투자 기록이 아닌 기기 UI에만 둔다.
const allocCardFoldKey=key=>`asset.card.${key.startsWith("group:")?`group.${uiFolds.id(key.slice(6))}`:key}`;
const allocCardIsOpen=key=>uiFolds.get(allocCardFoldKey(key),false);
const rememberAllocCard=(key,open)=>uiFolds.set(allocCardFoldKey(key),open);
const strategyClassFoldKey=id=>"asset.class."+uiFolds.id(id);
const strategyClassIsOpen=id=>uiFolds.get(strategyClassFoldKey(id),false);
// details를 다시 그릴 때 생기는 최초 toggle은 다른 탭의 더 최신 선택을 덮지 않는다.
const boundAssetFoldDetails=new WeakSet();
function bindAssetDetailFold(detail,changed){
  let open=detail.open;
  detail.ontoggle=()=>{
    if(detail.open===open)return;
    open=detail.open;
    changed(open);
  };
  if(!boundAssetFoldDetails.has(detail)){
    uiFolds.clickSummary(detail,()=>detail.ontoggle());
    boundAssetFoldDetails.add(detail);
  }
}
// 이 분류에 합산되는 그룹: 그룹 분류가 같거나, 소분류 지정으로 종목 일부가 이 분류에 들어오는 그룹(기록 순서).
function classGroups(a,id){ return (a?.groups||[]).filter(g=>g.classId===id||(g.items||[]).some(it=>sectionClassId(a,g,it.section)===id)); }
// 투자구성 → 자산 배분: 이 분류의 그룹 카드(현금 분류면 현금 카드도)를 펼치고 화면에서 가장 위의 카드로 옮긴다.
// 검색어는 비워 모든 카드가 보이게 한다. 카드 펼침만 기기에 저장한다. 고정된 윗줄(.top)이 가리지 않게 보이는 높이만큼 띄운다.
function showClassInAlloc(id,keyboard=false){
  const a=doc.allocation,c=a?.classes.find(x=>x.id===id);if(!c)return;
  const groups=classGroups(a,id);
  for(const g of groups)rememberAllocCard(`group:${g.id}`,true);
  if(c.cash)rememberAllocCard("cash",true);
  allocQuery="";openTab("alloc");history.replaceState(null,"","#alloc");
  const cards=[...groups.map(g=>el(`allocGroup-${encodeURIComponent(g.id)}`)?.closest(".group-card")),c.cash?el("allocCashBody")?.closest(".cash-card"):null].filter(Boolean);
  if(!cards.length){scrollTo(0,0);return;}
  const card=cards.reduce((x,y)=>y.getBoundingClientRect().top<x.getBoundingClientRect().top?y:x), block=card.closest(".alloc-class");
  const target=block?.dataset.classBlock===id&&block.querySelector(".group-card")===card?block:card;
  const bar=document.querySelector(".top"), stuck=bar?bar.offsetHeight+Math.min(0,parseFloat(getComputedStyle(bar).top)||0):0;
  scrollTo(0,Math.max(0,target.getBoundingClientRect().top+scrollY-stuck-12));
  if(keyboard)card.querySelector("[data-alloc-fold]")?.focus({preventScroll:true});
}
function setAllocCardOpen(button,open){
  const body=el(button.getAttribute("aria-controls"));if(!body)return;
  body.hidden=!open;button.setAttribute("aria-expanded",String(open));
  const action=open?"접기":"펼치기";
  button.querySelector("[data-alloc-fold-action]").textContent=action;
  button.setAttribute("aria-label",`${button.dataset.foldLabel} ${action}`);
}
// 전체 버튼은 실제 상세의 펼침 상태를 따른다. 검색의 임시 펼침도 반영하되 기록·저장은 바꾸지 않는다.
function updateAllocFoldAll(){
  const buttons=all("[data-alloc-fold-all]");if(!buttons.length)return;
  const folds=[...el("allocView").querySelectorAll("[data-alloc-fold]")];
  const open=folds.length>0&&folds.every(b=>b.getAttribute("aria-expanded")==="true");
  buttons.forEach(button=>{
    button.textContent=open?"전체 접기":"전체 펼치기";
    button.setAttribute("aria-expanded",String(open));
  });
}
const allocSearchText = v => String(v??"").normalize("NFKC").toLowerCase().replace(/\s+/g,"");
function filterAllocItems(){
  const input=el("allocSearch"), list=el("allocItems"); if(!input||!list)return;
  allocQuery=input.value;
  const terms=allocQuery.normalize("NFKC").trim().split(/\s+/).filter(Boolean).map(allocSearchText), matches=new Set();
  let count=0;
  for(const g of doc.allocation.groups)for(const it of g.items){
    count++;
    const hay=[it.name,it.ticker,it.tradeTicker,g.name,it.section].map(allocSearchText);
    if(terms.every(term=>hay.some(text=>text.includes(term))))matches.add(it.id);
  }
  list.querySelectorAll("[data-alloc-item]").forEach(row=>row.classList.toggle("hidden",!matches.has(row.dataset.allocItem)));
  const futures=list.querySelector(".alloc-futures-block"), futuresMatch=!!futures&&terms.every(term=>"달러선물".includes(term));
  if(futures){count++;futures.classList.toggle("hidden",!futuresMatch);}
  list.querySelectorAll(".asset-section, .group-card:not(.alloc-futures-card), .alloc-class:not(.alloc-futures-block)").forEach(box=>box.classList.toggle("hidden",!!terms.length&&!box.querySelector(".asset-row:not(.hidden)")));
  // 검색 중에는 일치한 그룹을 펼쳐 종목을 보여 주고, 검색을 비우면 직접 고른 접힘 상태로 돌아간다.
  list.querySelectorAll("[data-alloc-fold]").forEach(button=>setAllocCardOpen(button,terms.length?!button.closest(".group-card").classList.contains("hidden"):allocCardIsOpen(button.dataset.allocFold)));
  const found=matches.size+(futuresMatch?1:0);
  el("allocSearchStatus").textContent=terms.length?`검색 결과 ${found} / ${count}개 종목`:`전체 ${count}개 종목`;
  el("allocSearchClear").classList.toggle("hidden",!allocQuery);
  el("allocGroupsEmpty")?.classList.toggle("hidden",!!terms.length);
  el("allocSearchEmpty").classList.toggle("hidden",!terms.length||found>0);
  updateAllocFoldAll();
}
// 자산 배분 목표 대비(그룹·종목): 현재 비중 − 목표 비중(%p)을 소수 첫째 자리로 반올림해 '+3.0%'·'-2.0%'처럼 표시한다(음수 반올림도 0에서 먼 쪽).
// 표시한 값이 ±1.0%p 이내면 기본 색, 넘으면 초과(over)·미달(under) 색. 진행 중인 분할매수·분할매도 종목(trading)은 차이가 커도 경고 색 없이 muted로 둔다.
// 종목 목표가 같은 코드·실제 ETF로 연결된 다른 계좌까지 덮으면(purchaseAllocationSummary 행이 둘 이상, 목표가 종목 목표의 합)
// 그 종목 혼자가 아니라 연결 계좌 합계 비중과 연결 목표(분할매수 '전체 계좌'와 같은 기준)를 비교해 '합계 N%'와 함께 표시한다.
// 그룹은 차이가 1.0%p를 넘어도 모든 종목이 회색(gray)이면 muted: 목표 대비가 ±1.0%p 이내이거나 매수중·매도중인 종목.
// 목표 없는 종목은 매수중·매도중이거나, 목표 있는 연결 계좌의 합계 비교가 회색이거나, 비중이 0.0%일 때만 회색이다(어느 목표에도 들지 않은 보유는 그룹 차이로 남긴다).
// 투자구성 분류 줄은 기존 목표까지·목표 초과 금액(gap)을 유지한다. 계산·저장 값은 바꾸지 않는다.
const ALLOC_GAP_LIMIT = 1;
function allocTargetGap(cur, target, trading=false){
  if(finite(target)===null||!Number.isFinite(cur))return null;
  const raw=cur-target, d=Math.sign(raw)*Math.round(Math.abs(raw)*10+1e-9)/10||0, off=Math.abs(d)>ALLOC_GAP_LIMIT;
  return {d, text:`${d>0?"+":""}${nfFixed1.format(d)}%`, state:off&&!trading?d>0?"over":"under":"", muted:off&&trading};
}
// 투자구성은 지역·큰 분류 합계, 자산 배분은 그룹별 종목·현금. 큰 분류(classes) → 그룹(groups) → 종목(items, 소분류 section은 그룹 안 작은 제목).
function assetFutureMarginPrices(){return futuresMarginPriceSource(memberLink.readPriceDoc(),assetStore.futuresPriceCache??prices,assetStore.priceRepo);}
let allocProfitMonth="";
function refreshAssetMarginHint(){
  if(ui.tab==="alloc"&&allocProfitMonth&&allocProfitMonth!==futuresPnlMonthNow(Date.now()))redrawIdle();
  const hint=ui.tab==="alloc"&&el("allocFuturesMarginCheck");if(!hint)return;
  const record=memberLink.readFutures()?.marginRateRecord,
    warning=futuresMarginWarning(record,assetFutureMarginPrices()?.usdFuturesCalendar);
  const text=hint.querySelector("span");
  if(text.textContent!==warning)text.textContent=warning;
  hint.hidden=!warning;
}
// 원래 제외 사유(계산 결과)는 수정하지 않고 자산 카드의 표시 문구만 바꾼다.
const allocFuturesReasonText = new Map([
  ["증거금률 입력 필요","증거금률 입력 필요"],
  ["보유 단순평균가 확인 필요","단순평균가 확인 필요"],
  ["시세 대기","손익 계산 대기"],
  ["월초 정산가 대기","손익 계산 대기"],
  ["이번 달 기준 없음","이번 달 손익 계산 불가"]
]);
function allocFuturesCard(f,s){
  if(!f)return "";
  const months=[...f.byMonth.entries()].sort(([a],[b])=>a.localeCompare(b)), monthNumbers=months.map(([m])=>m.slice(4));
  const holdings=months.map(([m,n])=>{
    const mm=m.slice(4),label=!m?"월물 미확인":monthNumbers.filter(x=>x===mm).length>1?`${m.slice(0,4)}년 ${Number(mm)}월물`:`${Number(mm)}월물`;
    return `${label} ${nfShares.format(n)}`;
  });
  if(f.legacyCount)holdings.push(`월물 밖 ${nf0.format(f.legacyCount)}`);
  if(holdings.length)holdings[holdings.length-1]+="계약";
  if(f.price!==null)holdings.push(`${nf2.format(f.price)}원`);
  const staleDay=f.quoteStale&&/^\d{4}-(\d{2})-(\d{2})$/.exec(f.quoteDay);
  if(staleDay)holdings.push(`지난 시세 ${Number(staleDay[1])}/${Number(staleDay[2])}`);
  // 노출·증거금은 참고 표시만 한다. 원 단위 금액을 일반 종목과 같은 만원 기준 비중으로 환산한다.
  // 위탁증거금 줄 끝에 작은 글씨로 붙여 카드를 두 줄로 둔다(줄이 모자라면 비율 묶음만 다음 줄로, css/assets.css .alloc-futures-weights).
  const weights=[f.price===null?"시세 대기":`달러 노출 ${pc(s.pct(f.contracts*FUTURE_CONTRACT_SIZE*f.price/1e4))}`];
  if(f.cost!==undefined)weights.push(`증거금 ${pc(s.pct(f.cost/1e4))}`);
  const amount=f.reason?0:profitManRoundA(f.profit), rate=f.reason?null:f.profit/f.cost*100;
  const result=f.reason?escA(allocFuturesReasonText.get(f.reason)??f.reason):
    `이번 달 <b class="${profitColorA(amount)}">${profitManSignedA(amount)}</b><b class="${profitRateColorA(rate)}">${profitRateA(rate)}</b>`;
  return `<section class="card group-card alloc-futures-card"><div class="group-head">
    <div class="title-row"><h3>달러선물</h3><a class="btn icon-btn" href="index.html#futures" aria-label="달러선물 수정" title="달러선물 수정">${PEN}</a></div>
    <p><b>${f.cost===undefined?"—":man(f.cost/1e4)}</b> · 위탁증거금 <small class="group-target alloc-futures-weights">· ${weights.join(" · ")}</small></p>
    <div class="group-sub"><small class="group-target">${escA(holdings.join(" · "))}</small><span class="group-profit">${result}</span></div>
  </div></section>`;
}
// 조각 좌표는 검증된 수익률로 계산한다. 화면 설정만 바꾸며 금액·막대·키보드 포커스는 그대로 둔다.
function allocIndexDisplay(index, gap){
  const name=index.key==="sp500"?"S&P 500":index.key==="nasdaq"?"NASDAQ":"금", value=gap?index.diff:index.monthly;
  const rounded=Math.abs(value)<.005?0:value, unit=gap?"%p":"%";
  const amount=Math.abs(rounded);
  const full=`${rounded<0?"−":rounded>0?"+":""}${pct2(amount).slice(0,-1)}${unit}`;
  // 아주 큰 값은 막대 자리를 모두 차지하지 않도록 축약하고, 정확한 소수 둘째 자리 값은 그대로 전한다.
  const text=amount>=1e9?`${rounded<0?"−":"+"}${amount.toExponential(2)}${unit}`:full;
  const description=gap?`내 수익률과 ${name} 차이 ${full}, 누르면 지수 수익률 표시`
    :`${name} 이번 달 수익률 ${full}, 누르면 내 수익률과의 차이 표시`;
  // 62px 숫자 칸은 두 자리 %p까지만 자간을 좁힌다. 더 긴 값은 줄이지 않고 칸을 확보한다.
  const compact=gap&&text.length===8&&amount<100?" compact":"";
  return {name,text,description,full,style:profitColorA(rounded)+compact};
}
function allocIndexHtml(index, mine){
  const enabled=index.diff!==null, gap=enabled&&ui.allocIndexGap===true;
  const display=allocIndexDisplay(index,gap), bar=allocBenchmarkSegments(mine,index.monthly);
  const tag=enabled?"button":"div";
  const control=enabled?` type="button" aria-pressed="${gap}" aria-label="${escA(display.name)} 수익률 비교" aria-describedby="allocIndexValue"`:"";
  const reserve=(enabled?[allocIndexDisplay(index,false),allocIndexDisplay(index,true)]:[display])
    .map(x=>`<span class="alloc-index-reserve ${x.style}" aria-hidden="true">${escA(x.text)}</span>`).join("");
  const pieces=bar.segments.map(({kind,left,width})=>`<i class="alloc-index-piece ${kind}" style="left:${left.toFixed(3)}%;width:${width.toFixed(3)}%"></i>`).join("");
  const zero=bar.zero===null?"":`<i class="alloc-index-zero" style="left:${bar.zero.toFixed(3)}%"></i>`;
  // 버튼 이름과 눌림 상태는 별개다. 정확한 현재 값은 바깥 설명에서 읽고 토글 때 갱신한다.
  const description=enabled?`<span id="allocIndexValue" class="sr-only" role="status" aria-atomic="true">${escA(display.description)}</span>`:"";
  const source=index.key==="nasdaq"?"지수: Nasdaq, Inc.(FRED·Yahoo Finance) · 환율: Yahoo Finance":"시세·환율: Yahoo Finance";
  return `<${tag} class="alloc-index-pill"${control} title="${source}"><span class="alloc-index-name">${escA(display.name)}</span><span class="alloc-index-track" aria-hidden="true">${pieces}${zero}</span><span class="alloc-index-numbers">${reserve}<b class="alloc-index-value ${display.style}"${enabled?' aria-hidden="true"':""}${display.text===display.full?"":` title="${escA(display.full)}"`}>${escA(display.text)}</b></span></${tag}>${description}`;
}
function bindAllocIndex(view,index){
  const button=index&&index.diff!==null?view.querySelector("button.alloc-index-pill"):null;
  if(!button)return;
  const description=el("allocIndexValue");
  const activeEditor=()=>{
    const active=document.activeElement;
    return isAssetEditor(active)&&view.contains(active)?active:null;
  };
  button.onpointerdown=e=>{
    if(e.button!==0||e.isPrimary===false)return;
    canceledAllocIndexPointer=null;
    allocIndexGesture={kind:"pointer",id:e.pointerId,button,touch:e.pointerType==="touch"};
    // click이 먼저 실행되어야 이후 편집 저장이 이 버튼을 바꿔도 토글을 잃지 않는다.
    if(activeEditor())e.preventDefault();
  };
  button.onkeydown=e=>{
    if(e.key===" "&&!e.repeat)allocIndexGesture={kind:"key",button};
  };
  button.onblur=()=>{
    if(allocIndexGesture?.button===button&&allocIndexGesture.kind==="key")releaseAllocIndexGesture({type:"blur"});
  };
  button.onclick=e=>{
    if(e?.detail>0&&canceledAllocIndexPointer!==null&&(e.pointerId==null||e.pointerId===canceledAllocIndexPointer))return;
    const gesture=allocIndexGesture?.button===button?allocIndexGesture:null;
    const editor=activeEditor();
    const gap=ui.allocIndexGap!==true;
    setUi({allocIndexGap:gap});
    const display=allocIndexDisplay(index,gap), value=button.querySelector(".alloc-index-value");
    button.setAttribute("aria-pressed",String(gap));
    description.textContent=display.description;
    value.textContent=display.text;
    value.className=`alloc-index-value ${display.style}`;
    if(value.setAttribute&&display.text!==display.full)value.setAttribute("title",display.full);
    else value.removeAttribute?.("title");
    if(gesture)finishAllocIndexGesture(gesture);
    editor?.blur();
  };
}
// 억·만원·원 환산의 부동소수점 오차만 무시한다. 실제 1원(0.0001만원) 차이는 보존한다.
function sameAllocationTotal(a,b){
  return a===b||Number.isFinite(a)&&Number.isFinite(b)&&
    Math.abs(a-b)<=Math.min(Math.max(Math.abs(a),Math.abs(b))*Number.EPSILON*2,1e-8);
}
function renderAlloc(tab="alloc"){
  const a=doc.allocation, view=el(tab+"View"), strategy=tab==="strategy";
  el((strategy?"alloc":"strategy")+"View").innerHTML=""; // 같은 입력칸 id가 두 화면에 남지 않게
  if(!assetStore.localSaveFailed){
    uiFolds.prune("asset.card.group.",(a?.groups||[]).map(g=>allocCardFoldKey(`group:${g.id}`)));
    uiFolds.prune("asset.class.",(a?.classes||[]).map(c=>strategyClassFoldKey(c.id)));
  }
  if(!a){ view.innerHTML=emptyCard("자산 배분 기록이 없습니다","데이터 저장소에 etf-planner-assets.json이 있으면 동기화할 때 불러옵니다. 동기화 창의 JSON 복원으로 넣거나 새로 시작할 수 있습니다.",`<button class="btn primary" id="startAlloc" type="button">새로 시작</button>`);
    el("startAlloc").onclick=()=>{ doc.allocation={savedAt:"",total:null,cashFx:null,memo:"",classes:[{id:newId(),region:"미국",name:"주식"},{id:newId(),region:"국내",name:"주식"},{id:newId(),region:"해외",name:"중국"},{id:newId(),region:"현금",name:"현금",cash:true}],groups:[],cash:[]}; saveSection("allocation"); render(); }; return; }
  const s=allocationSummary(a,prices), profits=allocationProfitSummary(a,prices), rows=[...s.items.values()], live=rows.filter(r=>r.how!=="amount").length, count=rows.length, reviewed=a.groups.some(g=>g.items.some(it=>it.done));
  const now=Date.now();
  if(!strategy&&typeof futuresPnlMonthNow==="function")allocProfitMonth=futuresPnlMonthNow(now);
  const futureRecord=strategy?null:memberLink.readFutures?.(), futures=futureRecord?futuresMarginContribution(futureRecord,assetFutureMarginPrices(),now):null;
  const futureCard=allocFuturesCard(futures,s);
  const hasKrwBtcAverage=[...profits.items.values()].some(p=>p.currentPriceKRW!==undefined),profitTotal=profitTotalA(profits,s.fx,futures,s.base);
  const hasBenchmarkLoader=!strategy&&typeof loadLedgerBenchmarks==="function";
  if(hasBenchmarkLoader)loadLedgerBenchmarks();
  const index=hasBenchmarkLoader&&ledgerBenchmarksReady()&&profitTotal.eligible>0?allocBenchmarkComparison(sp500Data,goldData,profitTotal.assetRate,allocProfitMonth,nasdaqData,usdKrwData,ledgerRepresentativeId()):null;
  // 카드 아래에는 설명 대신 지금 상태를 알리는 안내만 둔다(사용자 결정: 계산 기준 설명은 표시하지 않음).
  const indexWaiting=!index&&profitTotal.eligible>0;
  const futureIncluded=futures&&!futures.reason;
  const profitNotes=[indexWaiting?"지수 자료 반영 전":"",profitTotal.missingFx?"달러 보유를 환산할 환율이 없어 전체 원화 합계와 손익률을 기다립니다.":"",
    futures?.reason?"달러선물은 손익 계산 전이라 이번 합계에서 빠짐":""].filter(Boolean).map(text=>`<span>${text}</span>`).join("")
    +(futures?`<span id="allocFuturesMarginCheck"${futures.check?"":" hidden"}><span>${escA(futures.check||"")}</span></span>`:"");
  const cashPct=pc(s.pct(s.cash));
  const usd=a.cash.filter(c=>c.currency==="USD").reduce((t,c)=>t+(finite(c.amount)||0)*(c.minus?-1:1),0);
  // 달러 환율 안내. 현물 환율은 기준일을 '현물 M/D'로 붙인다. 기준일이 없거나 형식이 깨졌으면 날짜 대신 '기준일 없음',
  // A_STALE_DAYS보다 오래됐으면 '갱신 필요' 경고 꼬리표를 붙인다(종목 시세 quoteText와 같은 기준). 직접 넣은 환율(cashFx)은 경고 대상이 아니다.
  const fxSpot=plus(prices?.fx?.close), fxAsOf=/^\d{4}-\d{2}-\d{2}$/.test(String(prices?.fx?.asOf))?prices.fx.asOf:"", fxDays=fxAsOf?priceDays(fxAsOf):NaN;
  const fxFlag=(text,detail)=>`<span class="quote-status" title="${escA(detail)}"><span aria-hidden="true">!</span> ${text}</span>`;
  const fxWarn=!fxSpot?"":!Number.isFinite(fxDays)?fxFlag("기준일 없음","현물 환율 기준일을 확인할 수 없습니다. 오래된 환율일 수 있습니다."):fxDays>A_STALE_DAYS?fxFlag("갱신 필요",`현물 환율이 ${A_STALE_DAYS}일 넘게 갱신되지 않았습니다. 마지막 기준일: ${fxAsOf}`):"";
  const fxText=s.fx?`<span class="nowrap">환율 ${nf2.format(s.fx)}원${fxSpot?` (현물${fxAsOf?` ${Number(fxAsOf.slice(5,7))}/${Number(fxAsOf.slice(8))}`:""})${fxWarn}`:" (직접 넣은 값)"}</span>`:"환율 없음", fxNote=`달러 ${fxText}`;
  const gap=(t,v)=>{ if(finite(t)===null)return ""; const d=t/100*s.base-v; return Math.abs(d)<.5?`<span class="gap ok">목표 도달</span>`:d>0?`<span class="gap up">목표까지 +${man(d)}</span>`:`<span class="gap over">목표 초과 ${man(-d)}</span>`; };
  const gapHtml=(g,{why="매수중·매도중 종목이라",basis="현재 비중 − 목표 비중"}={})=>{ if(!g)return "";
    const tip=`목표 대비 ${g.text}p (${basis})${g.state==="over"?" · 목표 초과":g.state==="under"?" · 목표 미달":g.muted?` · ${why} 경고 색을 쓰지 않습니다`:" · 1.0%p 이내"}`;
    return `<b class="target-gap${g.state?` ${g.state}`:""}" title="${escA(tip)}">${g.text}</b>`; };
  const bar=(cur,t)=>{ const top=Math.max(cur,finite(t)||0,.01); return `<span class="bar" aria-hidden="true"><i style="width:${Math.min(100,cur/top*100)}%"></i>${finite(t)!==null?`<em style="left:${Math.min(100,t/top*100)}%"></em>`:""}</span>`; };
  const foldButton=(key,id,label,title)=>{const open=allocCardIsOpen(key);return `<button class="alloc-fold" type="button" data-alloc-fold="${escA(key)}" data-fold-label="${escA(label)}" aria-expanded="${open}" aria-controls="${escA(id)}" aria-label="${escA(label)} ${open?"접기":"펼치기"}">${title}<span class="alloc-fold-action" data-alloc-fold-action>${open?"접기":"펼치기"}</span></button>`;};
  const foldAllButton=(id,extra="")=>`<button class="btn mini${extra}" type="button" id="${id}" data-alloc-fold-all aria-expanded="false" aria-controls="allocItems allocCashBody allocMemoBody">전체 펼치기</button>`;
  const classLabels=new Map(s.regions.flatMap(r=>r.classes.map(c=>[c.id,`${r.name} · ${c.name}`])));
  // 투자구성 분류 줄을 누르면 아래에 이 분류에 합산되는 그룹·종목과 현금을 펼친다(읽기 전용, 펼침은 기기 UI에 보관).
  // 종목은 allocationSummary와 같은 sectionClassId 기준: 소분류를 다른 분류로 지정한 종목은 그 분류에, 나머지는 그룹 분류에 넣는다.
  // 그룹 분류가 이 분류면 종목이 없어도 그룹을 보이고, 일부 소분류만 들어오면 '일부 소분류'로 표시한다. 순서는 자산 배분 기록 순서 그대로.
  // 현금 분류는 현금 목록을 자산 배분 현금 줄처럼 보인다(빼는 항목은 '차감'과 − 금액).
  const classMembers=c=>{
    // 표시만: 알려진 계좌 표기가 든 끝 괄호를 숨긴다. (H)·(합성) 같은 상품 구분은 보존하며 저장 이름은 고치지 않는다.
    const memberLabel=name=>{
      let text=String(name??"").trim(), match;
      while((match=text.match(/^(.*\S)\s*[（(]([^()（）]+)[)）]\s*$/su))&&/(?:ISA|IRP|퇴직금|퇴직연금|연저펀|연금저축(?:펀드)?|연금|일반(?:계좌)?|위탁(?:계좌)?|종합(?:계좌)?|계좌)$/u.test(match[2].normalize("NFKC").replace(/\s+/g,"").toUpperCase()))text=match[1].trimEnd();
      return text;
    };
    // 이 분류·그룹 안에서 실제 거래 코드와 계좌 표기를 뺀 이름이 같은 항목만 합친다. 코드는 linkTicker로 정규화한다.
    // 이름도 함께 보는 이유: 실제 ETF 코드가 없는 옛 추종 ETF와 기준 미국 ETF는 ticker만 같을 수 있다. 코드 없는 옛 항목은 이름으로만 묶는다.
    // 평가액은 allocationSummary의 반올림 전 값을 더한 뒤 한 번만 표시하고, 목표는 입력된 값만 합한다(전부 없으면 null, 0% 유지).
    const memberRows=items=>{
      const merged=new Map();
      for(const it of items){
        const name=memberLabel(it.name), code=linkTicker(assetTradeTicker(it)), key=JSON.stringify([code,name.normalize("NFKC").toUpperCase().replace(/\s+/g,"")||it.id]);
        if(!merged.has(key))merged.set(key,{name,value:0,target:null,sections:new Set()});
        const row=merged.get(key), target=finite(it.target);
        row.value+=s.items.get(it.id)?.value||0;
        if(target!==null)row.target=(row.target??0)+target;
        if(it.section)row.sections.add(it.section);
      }
      return [...merged.values()];
    };
    const groups=classGroups(a,c.id).map(g=>{const items=g.items.filter(it=>sectionClassId(a,g,it.section)===c.id);return {g,items,rows:memberRows(items)};});
    const memberName=(name,sub)=>`<span class="class-member-name" title="${escA([name,sub].filter(Boolean).join(" · "))}"><span class="class-member-label">${escA(name)}</span>${sub?`<small>${escA(sub)}</small>`:""}</span>`;
    const line=(name,sub,value,target,sign="")=>`<div class="class-member">${memberName(name,sub)}<span class="class-member-val">${sign}${man(value)}</span><span class="class-member-pct">${sign}${pc(s.pct(value))}${target!==null?` <small>/ 목표 ${pc(target)}</small>`:""}</span></div>`;
    const head=(name,value,part="")=>`<div class="class-member-head"><b>${escA(name)}</b>${part}<span>${man(value)} · ${pc(s.pct(value))}</span></div>`;
    const blocks=groups.map(({g,items,rows})=>{
      const sum=items.reduce((n,it)=>n+(s.items.get(it.id)?.value||0),0), part=items.length<g.items.length?'<small class="class-member-part" title="나머지 소분류는 다른 투자구성 분류에 합산합니다.">일부 소분류</small>':"";
      return `<div class="class-member-group">${head(g.name,sum,part)}${rows.map(row=>line(row.name,[...row.sections].join(" · "),row.value,row.target)).join("")||'<p class="class-member-empty">종목 없음</p>'}</div>`;
    });
    if(c.cash)blocks.push(`<div class="class-member-group">${head("현금",s.cash)}${a.cash.map(x=>line(x.name,[x.place,x.minus?"차감":""].filter(Boolean).join(" · "),Math.abs(cashValue(x,s.fx)),null,x.minus?"−":"")).join("")||'<p class="class-member-empty">현금 항목 없음</p>'}</div>`);
    const count=groups.reduce((n,x)=>n+x.rows.length,0), tag=`${escA(c.name)} 분류`;
    return `<div class="class-members" id="classMembers-${escA(encodeURIComponent(c.id))}" role="region" aria-label="${tag} 편입 목록"${strategyClassIsOpen(c.id)?"":" hidden"}>
      ${blocks.join("")||'<p class="class-member-empty">편입된 그룹·종목이 없습니다. 자산 배분의 그룹 수정 창에서 이 분류를 고르면 여기에 표시됩니다.</p>'}
      <div class="class-members-foot"><span>${groups.length?`그룹 ${groups.length}개 · 종목 ${count}개`:""}${c.cash?`${groups.length?" · ":""}현금 ${a.cash.length}개`:""}</span>${blocks.length?`<button class="btn mini" type="button" data-class-go="${escA(c.id)}" aria-label="${tag}를 자산 배분에서 보기">자산 배분에서 보기</button>`:""}<button class="btn mini ghost" type="button" data-class="${escA(c.id)}" aria-label="${tag} 수정">분류 수정</button></div></div>`;
  };
  const regionCards=s.regions.map(r=>`<div class="card region-card"><div class="region-head"><h3>${escA(r.name)}</h3><b>${man(r.value)}</b><span>${pc(s.pct(r.value))}${r.target!==null?` <small>/ 목표 ${pc(r.target)}</small>`:""}</span></div>
    ${r.classes.map(c=>{const v=s.classes.get(c.id)||0,cur=s.pct(v),t=s.targets.classes.get(c.id),open=strategyClassIsOpen(c.id);return `<div class="class-item"><button class="class-row" type="button" data-class-toggle="${escA(c.id)}" aria-expanded="${open}" aria-controls="classMembers-${escA(encodeURIComponent(c.id))}" title="편입 종목 ${open?"접기":"펼치기"}"><span class="class-name">${escA(c.name)}${c.cash?` <small>현금</small>`:""}</span><span class="class-val">${man(v)}</span><span class="class-pct">${pc(cur)}<small>${t.target!==null?`목표 ${pc(t.target)}${t.linked?" · 합산":""}`:"목표 없음"}</small></span><span class="class-fold" aria-hidden="true"></span>${bar(cur,t.target)}${gap(t.target,v)}</button>${classMembers(c)}</div>`;}).join("")}</div>`).join("");
  // 분할매수·분할매도·재매수 편입 표시(읽기 전용, member-link.js). 계산이 실패해도 자산 배분 화면은 그대로 그린다.
  const members=strategy?null:memberInfo(a);
  const memberChips=it=>{
    const m=members?.items.get(it.id);if(!m||memberLink.TABS.every(({key})=>!m[key].length))return "";
    return `<span class="alloc-links" role="group" aria-label="${escA(it.name)} 플래너 편입 상태">${memberLink.TABS.map(({key,name})=>{
      const list=m[key];
      if(!list.length)return "";
      const kind=key==="plans"?"sell":"buy";
      const guess=list.some(x=>x.how==="name"||x.how==="fuzzy"), many=list.length>1;
      const href=memberLink.href(key,list[0].id), tag=href?"a":"span";
      const tip=`${name} 탭 · ${list.map(x=>x.label).join(" · ")}${href?(many?" (눌러서 첫 번째로 이동)":" (눌러서 이동)"):" · 이동할 계좌를 확인할 수 없습니다."}${guess?" · 이름이 비슷해 같은 종목으로 추정했습니다. 확인하세요.":""}`;
      return `<${tag} class="alloc-chip on ${kind}${guess?" guess":""}"${href?` href="${escA(href)}"`:""} title="${escA(tip)}" aria-label="${escA(`${name} 편입됨${many?` ${list.length}개`:""}${guess?" 추정":""}${href?`, 누르면 ${name} 탭으로 이동`: ", 이동할 계좌를 확인할 수 없음"}`)}"><span aria-hidden="true">✓</span>${name}${many?`<b class="chip-count">${list.length}</b>`:""}${guess?'<i class="chip-guess">추정</i>':""}</${tag}>`;
    }).join("")}</span>`;
  };
  const memberPanel=()=>{
    if(!members)return "";
    const rows=a.groups.flatMap(g=>g.items.map(it=>({g,it}))), nameOf=(x,dup)=>escA(dup.get(x.it.name)>1?`${x.it.name} (${x.g.name})`:x.it.name);
    const tabs=memberLink.TABS.map(({key,name})=>{
      const miss=rows.filter(x=>!members.items.get(x.it.id)[key].length), dup=new Map();
      for(const x of miss)dup.set(x.it.name,(dup.get(x.it.name)||0)+1);
      return {key,name,have:rows.length-miss.length,miss:miss.map(x=>nameOf(x,dup))};
    });
    const tabName=key=>memberLink.TABS.find(t=>t.key===key).name;
    return `<details class="card alloc-members" id="allocMembers"${uiFolds.get("asset.member",false)?" open":""}><summary><b>플래너 편입 점검</b><span>${tabs.map(t=>`${t.name} ${t.have}/${rows.length}`).join(" · ")}${members.guesses.length?` · 추정 ${members.guesses.length}건`:""}</span></summary><div class="alloc-members-body">
      ${tabs.map(t=>`<p><b>${t.name} 미편입 ${t.miss.length}개</b>${t.miss.length?`<span>${t.miss.join(" · ")}</span>`:""}</p>`).join("")}
      <p><b>이름으로 추정해 연결한 ${members.guesses.length}건</b>${members.guesses.length?`<span>${members.guesses.map(g=>`${escA(g.item.name)} ↔ ${tabName(g.tab)} ‘${escA(g.label)}’ (${memberLink.HOW_TEXT[g.how]})`).join(" · ")}</span>`:"<span>없음 — 모두 종목 코드로 연결됐습니다.</span>"}</p>
      ${members.unlinked.length?`<p><b>자산 배분과 연결되지 않은 플래너 항목 ${members.unlinked.length}건</b><span>${members.unlinked.map(u=>`${tabName(u.tab)} ‘${escA(u.label)}’`).join(" · ")}</span></p>`:""}
      <small>종목 코드가 같으면(기준·실제 매수 코드, 대소문자·국내 A 접두 무시) 같은 종목으로 봅니다. 코드로 못 찾은 항목만 이름으로 맞추고, 그 경우 ‘추정’으로 표시합니다.</small></div></details>`;
  };
  // 매수중·매도중: 끝나지 않은 분할매수·분할매도에 편입된 종목(member-link.js trading). 색은 목표 대비 경고 색과 따로 정한다.
  const tradeBadge=(list,kind,text,tab)=>list.length?`<span class="trade-state ${kind}" title="${escA(`${tab} 진행 중 · ${list.map(x=>x.label).join(" · ")}${list.every(x=>x.how==="name"||x.how==="fuzzy")?" · 이름이 비슷해 같은 종목으로 추정했습니다":""}`)}">${text}</span>`:"";
  const tradeOf=it=>memberLink.trading(members?.items.get(it.id)), busy=it=>{ const tr=tradeOf(it); return tr.buy.length>0||tr.sell.length>0; };
  // 종목 목표 대비(종목 줄과 그룹 판단이 함께 쓴다): html = 줄에 넣을 차이, gray = 경고 색이 없는지(위 allocTargetGap 주석).
  const itemGaps=new Map(), itemGap=it=>{ if(itemGaps.has(it.id))return itemGaps.get(it.id);
    const cur=s.pct(s.items.get(it.id).value), t=finite(it.target), trading=busy(it), link=purchaseAllocationSummary(a,prices,it,null,s), linked=link.rows.length>1&&link.scope==="item";
    const g=linked?allocTargetGap(link.pct,link.target,trading):allocTargetGap(cur,t,trading);
    const html=t===null?"":linked?`<span class="gap-line"><small>합계 ${pc(link.pct)}</small>${gapHtml(g,{basis:`연결 계좌 ${link.rows.length}개 합계 ${pc(link.pct)} − 목표 ${pc(link.target)}`})}</span>`:gapHtml(g);
    const out={html,gray:g?g.state==="":trading||allocTargetGap(cur,0).d===0};itemGaps.set(it.id,out);return out; };
  // 종목 줄(위에서 아래로): 이름·평가액 → 코드·보유(수량 × 현재가)·현재/목표 비중 → 편입 칩·메모·목표 대비 → 평균매수가·손익(평균매수가를 넣은 종목만).
  // 플래너에 편입된 탭 칩만 보이고 미편입은 위 '플래너 편입 점검'에서 확인한다.
  const itemRow=it=>{ const r=s.items.get(it.id), p=profits.items.get(it.id), cur=s.pct(r.value), t=finite(it.target), stock=prices?.stocks?.[assetTradeTicker(it)], trade=tradeOf(it);
    const code=tracksETF(it)?`<span title="${escA(`기준 ${String(it.ticker).toUpperCase()} → 매수 ${assetTradeTicker(it)}`)}">기준 ${escA(String(it.ticker).toUpperCase())} → ${escA(assetTradeTicker(it))}</span>`:it.ticker&&String(it.ticker).toUpperCase()!==String(it.name).trim().toUpperCase()?escA(String(it.ticker).toUpperCase()):"";
    const unit=linkStep(it)<1?" BTC":"주";
    const hold=r.how==="shares"?`<span class="how holding">${nfShares.format(it.shares)}${unit}${r.q?` × ${quoteText(r.q)}`:""}</span>`:[quoteText(r.q),finite(it.shares)!==null?`${nfShares.format(it.shares)}${unit}`:"",r.how==="ratio"?`<span class="how live">입력 ${man(it.amount)} ${r.value>=it.amount?"+":"−"}${pc(Math.abs(r.value/it.amount-1)*100)}</span>`:it.ticker&&prices?stock?.error?'<span class="how quote-status"><span aria-hidden="true">!</span> 시세 조회 실패</span>':'<span class="how">시세 대기</span>':""].filter(Boolean).join(" · ");
    const meta=[code,hold].filter(Boolean).join(" · "), chips=memberChips(it),
      avgAlert=typeof purchaseAvgDropButton==="function"?purchaseAvgDropButton(a,it.id,prices,true):"";
    return `<div class="asset-row${it.done?" done":""}" data-alloc-item="${escA(it.id)}"><label class="check" title="점검완료 · 직접 표시, 계산에 영향 없음"><input type="checkbox" data-done="${escA(it.id)}"${it.done?" checked":""} aria-label="${escA(it.name)} 점검완료 (직접 표시)"></label>
      <div class="asset-body"><button class="asset-name" type="button" data-item="${escA(it.id)}"><strong>${escA(it.name)}${tradeBadge(trade.buy,"buy","매수중","분할매수")}${tradeBadge(trade.sell,"sell","매도중","분할매도")}</strong></button>
      <span class="asset-val">${man(r.value)}</span>${meta?`<small class="asset-meta">${meta}</small>`:""}<span class="asset-pct"><span>현재 ${pc(cur)}</span>${t!==null?`<small>목표 ${pc(t)}</small>${itemGap(it).html}`:""}</span>
      ${chips||it.note?`<div class="asset-extra">${chips}${it.note?`<p class="asset-note" title="${escA(it.note)}"><span class="alloc-note-label">메모</span>${noteLineA(it.note)}</p>`:""}</div>`:""}
      ${p.shares===0?`<div class="asset-profit">${zeroHoldingA(unit)}</div>`:p.averagePrice===null?(avgAlert?`<div class="asset-profit">${avgAlert}</div>`:""):`<div class="asset-profit"><span class="average-price-value">${avgAlert||"평균매수가"} ${averageMoneyA(p.averagePrice,p.currency)}</span>${profitLineA(p)}</div>`}</div></div>`; };
  // 그룹 손익은 검색·소분류 유무와 무관하게 이 그룹의 전체 종목 목록만 allocationProfitSummary의 통화별 원래 단위 합계로 계산한다.
  // 환율은 평가액과 같은 s.fx(assetFx: 시세 파일의 현물 환율, 없으면 직접 넣은 cashFx)를 쓴다.
  // 달러 평균가 보유는 매수 당시 환율 기록이 없어 매입금액·손익 모두 현재 환율로 원화 환산하며 환차손익은 제외한다. 원화 평균가 코인은 이미 원화이므로 다시 환산하지 않는다. 손익률은 합산 손익 ÷ 합산 매입금액 × 100.
  // 환율이 없으면 달러는 합산에서 빼고 보유 개수(count)에만 남긴다. 계산 가능한 보유가 0개면 화면에 안내도 표시하지 않는다.
  const groupProfitSummary=items=>{
    const p=allocationProfitSummary({cashFx:a.cashFx,groups:[{items}]},prices);
    let cost=0,profit=0,eligible=0,missingFx=false;
    for(const row of p.currencies.values()){
      if(row.currency==="USD"&&!s.fx){missingFx=true;continue;}
      const fx=row.currency==="USD"?s.fx:row.currency==="KRW"?1:null;if(fx===null)continue;
      cost+=row.cost*fx;profit+=row.profit*fx;eligible+=row.count;
    }
    return {profit,cost,rate:cost>0?profit/cost*100:null,eligible,count:p.count,missingFx,hasUsd:p.currencies.has("USD")};
  };
  // 손익 금액은 man과 같은 만원 소수 첫째 자리로 반올림한다. 0으로 표시되는 금액은 부호·색을 없애고 손익률은 기존 표시를 유지한다.
  const groupProfitLine=p=>{
    if(!p.eligible)return "";
    const amount=profitManRoundA(p.profit);
    const tip=[`평균매수가·수량·현재가가 있는 보유 ${p.count}개 중 ${p.eligible}개 합산`];
    if(p.missingFx)tip.push("환율 없음 · 달러 종목 합산 제외");
    else if(p.hasUsd)tip.push(`달러 종목은 현재 환율 ${nf2.format(s.fx)}원으로 환산 · 환차손익 제외`);
    return `<span class="group-profit" title="${escA(tip.join(" · "))}">손익 <b class="${profitColorA(amount)}">${profitManSignedA(amount)}</b><b class="${profitRateColorA(p.rate)}">${profitRateA(p.rate)}</b>${p.eligible<p.count?` · ${p.eligible}/${p.count}개`:""}${p.missingFx?" · 환율 없음":""}</span>`;
  };
  const groupCard=g=>{ const v=s.groups.get(g.id)||0, target=s.targets.groups.get(g.id),t=target.target, plain=g.items.filter(it=>!it.section), names=[...new Set([...(g.sections||[]).map(x=>x.name),...g.items.map(it=>it.section).filter(Boolean)])];
    const sec=name=>{const meta=(g.sections||[]).find(x=>x.name===name)||{},sv=s.section(g.id,name),st=s.targets.section(g.id,name),cid=sectionClassId(a,g,name),classLabel=cid!==g.classId?classLabels.get(cid):"";const avgAlert=typeof purchaseAvgDropSectionButton==="function"?purchaseAvgDropSectionButton(a,g.id,name,prices):"";return `<div class="sub-head${avgAlert?" has-avg-alert":""}">${avgAlert?'<div class="sub-head-summary">':""}<b>${escA(name)}</b><span>${man(sv)} · ${pc(s.pct(sv))}${st.target!==null?` / 목표 ${pc(st.target)}${st.linked?" · 종목 합산":""}`:""}</span>${classLabel?`<small class="sub-class">투자구성 · ${escA(classLabel)}</small>`:""}${meta.note?`<small title="${escA(meta.note)}">${noteLineA(meta.note)}</small>`:""}${avgAlert?`</div>${avgAlert}`:""}</div>`;};
    const key=`group:${g.id}`,bodyId=`allocGroup-${encodeURIComponent(g.id)}`,profit=groupProfitLine(groupProfitSummary(g.items));
    const amountLine=`<p><b>${man(v)}</b> · ${pc(s.pct(v))}${t!==null?` / 목표 ${pc(t)} · <span class="group-gap">목표 대비 ${gapHtml(allocTargetGap(s.pct(v),t,g.items.length>0&&g.items.every(it=>itemGap(it).gray)),{why:"종목마다 1.0%p 이내이거나 매수중·매도중이라"})}</span>`:""}</p>`;
    return `<section class="card group-card"><div class="group-head"><div class="title-row"><h3>${foldButton(key,bodyId,`${g.name} 상세`,`<span>${escA(g.name)}</span>`)}</h3><button class="btn icon-btn" type="button" data-group="${escA(g.id)}" aria-label="${escA(g.name)} 그룹 수정" title="그룹 수정">${PEN}</button></div>
      ${t!==null?`${amountLine}<div class="group-sub"><small class="group-target">목표 금액 ${man(t/100*s.base)}${target.linked?" · 하위 합산":""}</small>${profit}</div>`:`<div class="group-sub">${amountLine}${profit}</div>`}</div>
      <div class="alloc-fold-body" id="${escA(bodyId)}"${allocCardIsOpen(key)?"":" hidden"}>
      ${g.note?`<p class="group-note" title="${escA(g.note)}"><span class="alloc-note-label">메모</span>${noteLineA(g.note)}</p>`:""}
      ${plain.map(itemRow).join("")}${names.map(n=>`<div class="asset-section">${sec(n)}${g.items.filter(it=>it.section===n).map(itemRow).join("")}</div>`).join("")}
      ${g.items.length?"":`<p class="group-empty">종목 없음</p>`}<div class="group-foot"><button class="btn mini ghost" type="button" data-add-item="${escA(g.id)}">＋ 종목</button></div></div></section>`; };
  // 연속한 같은 분류만 묶는다. 중국 블록만 마지막 인도 블록 바로 뒤로 옮기고, 나머지 순서와 저장 기록은 유지한다.
  const detailBlocks=[];
  for(const g of a.groups){
    const prev=detailBlocks[detailBlocks.length-1];
    if(prev&&prev.classId===g.classId)prev.groups.push(g);
    else detailBlocks.push({classId:g.classId,label:classLabels.get(g.classId)||"분류 없음",groups:[g]});
  }
  const overseasClasses=s.regions.find(r=>r.name==="해외")?.classes||[];
  const chinaIds=new Set(overseasClasses.filter(c=>c.name==="중국").map(c=>c.id));
  const indiaIds=new Set(overseasClasses.filter(c=>c.name==="인도").map(c=>c.id));
  const chinaBlocks=detailBlocks.filter(b=>chinaIds.has(b.classId));
  const otherBlocks=detailBlocks.filter(b=>!chinaIds.has(b.classId));
  const india=otherBlocks.map(b=>indiaIds.has(b.classId)).lastIndexOf(true);
  if(india>=0&&chinaBlocks.length){
    otherBlocks.splice(india+1,0,...chinaBlocks);
    detailBlocks.splice(0,detailBlocks.length,...otherBlocks);
  }
  const detail=detailBlocks.map(b=>`<div class="alloc-class" data-class-block="${escA(b.classId)}"><div class="class-label">${escA(b.label)}</div>${b.groups.map(groupCard).join("")}</div>`).join("");
  const cashRows=a.cash.map(c=>`<button class="cash-row" type="button" data-cash="${escA(c.id)}"><span class="cash-place">${escA(c.place||"")}</span><strong>${escA(c.name)}${c.minus?` <small>차감</small>`:""}</strong><span class="cash-amt">${c.currency==="USD"?`$${nf2.format(finite(c.amount)||0)}`:wonA(c.amount)}</span><b>${c.minus?"−":""}${man(Math.abs(cashValue(c,s.fx)))}</b></button>`).join("");
  // 기준을 비웠을 때 보이는 합계(placeholder)는 화면의 다른 금액처럼 만원 소수 첫째 자리로 반올림한다.
  const totalText=allocationTotalText(a.total), totalPlaceholder=allocationTotalText(Math.round(s.grand*10)/10);
  // 맨 위 요약(투자구성·자산 배분 공통): 기준 총자산(수정) · 지역 구성 막대 · 합계와 시세·환율 안내.
  // 막대 전체 = 기준 총자산과 지역 합계 중 큰 값. 칸 너비는 금액 비례이고 칸 안 숫자는 지역 카드와 같은 기준 총자산 대비 %(반올림)다.
  // 평가액이 0 이하인 지역은 그리지 않고, 기준이 합계보다 크면 남은 만큼 '기준까지' 칸을 둔다. 막대의 5% 미만인 칸은 숫자를 넣지 않고, 그보다 넓어도 좁은 칸의 숫자는 CSS(@container)가 숨긴다.
  // 지역 색은 순위가 아니라 지역에 고정한다: ASSET_REGIONS 순서대로 1~6, 그 밖의 지역은 나온 순서대로 7·8, 더 많으면 중립색(region-x). 색 값은 css/assets.css --region-N.
  const regionClass=(()=>{ let extra=ASSET_REGIONS.length; const map=new Map();
    for(const r of s.regions){ const i=ASSET_REGIONS.indexOf(r.name), n=i>=0?i+1:++extra; map.set(r.name,n<=8?`region-${n}`:"region-x"); }
    return name=>map.get(name); })();
  const barParts=s.regions.filter(r=>r.value>0), barFilled=barParts.reduce((n,r)=>n+r.value,0), barRest=Math.max(0,s.base-barFilled), barWhole=barFilled+barRest;
  const barCell=(cls,name,value)=>{ const p=s.pct(value), text=`${Math.round(p)}%`;
    return `<i class="${cls}" style="flex:${Math.round(value*100)/100}" title="${escA(`${name} ${man(value)} · ${pc(p)}`)}">${value/barWhole>=.05?`<span${text.length<3?' class="s"':""}>${text}</span>`:""}</i>`; };
  // 범례는 막대 칸과 같은 색 바탕의 꼬리표(이름 + 기준 대비 %)를 칸 순서대로 둔다. 숫자를 넣지 못한 좁은 칸도 여기서 이름과 비중을 읽는다.
  // 작은 색 점을 쓰지 않는 이유: 삼성 인터넷처럼 브라우저가 페이지 색을 강제로 어둡게 바꾸면 큰 바탕과 작은 점을 서로 다르게 바꿔 막대와 범례 색이 어긋난다.
  const barKey=(cls,name,value)=>`<li class="${cls}">${escA(name)}<b>${pc(s.pct(value))}</b></li>`;
  const regionBar=barFilled>0?`<div class="region-bar" role="img" aria-label="${escA(`지역 구성: ${[...barParts.map(r=>`${r.name} ${pc(s.pct(r.value))}`),...(barRest>0?[`기준까지 ${pc(s.pct(barRest))}`]:[])].join(", ")}`)}">${barParts.map(r=>barCell(regionClass(r.name),r.name,r.value)).join("")}${barRest>0?barCell("rest","기준까지",barRest):""}</div>
      <ul class="region-legend" aria-hidden="true">${barParts.map(r=>barKey(regionClass(r.name),r.name,r.value)).join("")}${barRest>0?barKey("rest","기준까지",barRest):""}</ul>`:"";
  const totalDiff=s.grand-s.base, totalGap=!plus(a.total)?"기준 미입력 · 합계 기준":Math.abs(totalDiff)<.05?"기준과 같음":`기준보다 ${man(Math.abs(totalDiff))} ${totalDiff<0?"적음":"많음"}`;
  view.innerHTML=`<div class="heading alloc-heading"><h1>${strategy?"투자구성":"자산 배분"}</h1></div>
    <section class="card alloc-summary" aria-label="자산 요약"><div class="alloc-summary-head"><label for="allocTotal">기준 총자산</label><span>투자 ${man(s.invest)} · 현금 ${man(s.cash)}</span></div>
      <label class="metric-edit alloc-total-edit"><span class="alloc-total-size" data-value="${escA(totalText||totalPlaceholder)}"><input id="allocTotal" type="text" enterkeyhint="done" autocomplete="off" spellcheck="false" value="${totalText}" placeholder="${totalPlaceholder}" aria-describedby="allocTotalHint"></span>${PEN}</label>
      <small class="alloc-total-hint" id="allocTotalHint">억·만원으로 입력 · 숫자만 넣으면 만원 · 비우면 종목 + 현금 합계 기준</small>
      ${regionBar}
      <p class="alloc-summary-note"><span>종목 + 현금 합계 ${man(s.grand)} · ${totalGap}</span><span>시세 반영 ${live} / ${count}개 · ${usd?`달러 $${nf2.format(usd)} · ${fxText}`:fxNote}</span></p></section>
    ${strategy?"":`<section class="card alloc-profit" aria-label="보유 평가손익 합계"><div class="alloc-profit-head"><h2>보유 평가손익</h2><span>${futureIncluded?"원화 합산 · 달러선물 포함":hasKrwBtcAverage?"원화 합산 · 평균매수가 통화 기준":"원화 합산 · 환차손익 제외"}</span></div><div class="alloc-profit-totals">${profitTotal.eligible||profitTotal.missingFx?`<span class="alloc-profit-label">원화 합계</span><div class="alloc-profit-values"><strong class="${profitColorA(profitTotal.profit)}">${profitTotal.missingFx?"환율 대기":profitMoneyA(profitTotal.profit,"KRW",true)}</strong><div class="alloc-profit-rate"><span class="sr-only">총자산 대비</span>${profitTotalRateA(profitTotal.assetRate)}</div></div>`:'<p class="hint">종목별 평균매수가와 보유 수량을 입력하면 합산 손익을 확인할 수 있습니다.</p>'}</div>${index?allocIndexHtml(index,profitTotal.assetRate):""}${profitNotes?`<p class="hint alloc-profit-notes">${profitNotes}</p>`:""}</section>`}
    ${strategy?`<div class="section-heading"><h2>배분 개요</h2><span>지역별 합계와 목표 · 목표 합계 ${pc(s.regions.some(r=>r.target!==null)?s.regions.reduce((n,r)=>n+(r.target??0),0):null)}</span><button class="btn mini" type="button" id="addClass">＋ 분류</button></div>
    <div class="region-grid">${regionCards||`<div class="card empty">분류가 없습니다</div>`}</div>
    <p class="footnote">목표 비중은 자산 배분의 종목에서 수정하면 소분류·그룹·분류에 자동 합산됩니다. 모든 목표 비중은 기준 총자산 대비입니다. 하위 목표가 하나라도 있으면 그 합계를 쓰고, 전부 비어 있으면 직접 입력한 목표를 씁니다. 목표 없는 종목 ${a.groups.reduce((n,g)=>n+g.items.filter(it=>finite(it.target)===null).length,0)}개.</p>`:`<div class="section-heading"><h2>종목별</h2><span>그룹 ${a.groups.length}개 · 종목 ${count+(futures?1:0)}개</span><div class="alloc-actions"><button class="btn mini" type="button" id="clearAllocDone" title="검색 결과와 관계없이 모든 종목의 점검완료를 해제합니다."${reviewed?"":" disabled"}>점검완료 일괄해제</button><button class="btn mini" type="button" id="addGroup">＋ 그룹</button></div></div>
    ${memberPanel()}
    <div class="alloc-search"><label class="field"><span>종목 검색</span><input id="allocSearch" type="search" value="${escA(allocQuery)}" placeholder="종목명 · 코드 · 그룹 · 소분류" autocomplete="off" spellcheck="false" enterkeyhint="search" aria-controls="allocItems" aria-describedby="allocSearchStatus"></label><button class="btn hidden" id="allocSearchClear" type="button">초기화</button><div class="alloc-search-meta"><p class="hint" id="allocSearchStatus" role="status" aria-live="polite" aria-atomic="true"></p>${foldAllButton("toggleAllocAllMobile"," alloc-fold-all-mobile")}</div></div>
    <div id="allocItems">${detail||(!futureCard?`<div class="card empty" id="allocGroupsEmpty">그룹이 없습니다</div>`:"")}${futureCard?`<div class="alloc-class alloc-futures-block"><div class="class-label">선물</div>${futureCard}</div>`:""}</div>
    <div class="card empty assets-empty hidden" id="allocSearchEmpty"><h2>검색 결과가 없습니다</h2><p>종목명이나 코드를 확인하거나 검색어를 줄여보세요.</p></div>
    <div class="section-heading"><h2>현금</h2><span>${fxNote}</span><button class="btn mini" type="button" id="addCash">＋ 현금</button></div>
    <section class="card cash-card"><div class="cash-total">${foldButton("cash","allocCashBody","현금 상세",`<span>합계</span><b><span>${man(s.cash)}</span><small class="cash-pct" title="기준 총자산 대비 비중">(${cashPct})</small></b>`)}</div><div class="alloc-fold-body" id="allocCashBody"${allocCardIsOpen("cash")?"":" hidden"}>${cashRows||`<p class="group-empty">현금 항목 없음</p>`}</div></section>
    <p class="footnote">금액은 만원 단위, 비중은 기준 총자산 대비입니다. 종목 이름을 눌러 목표를 수정하세요. 체크는 점검을 끝냈다는 직접 표시입니다. 달러선물 카드의 비중은 참고용이며 자산 합계에 넣지 않습니다. 이번 달 손익만 보유 평가손익 합계에 더합니다.</p>`}
    <section class="card panel memo assets-memo"><div class="memo-head"><h2>${strategy?'<label for="allocMemo">배분 메모</label>':foldButton("memo","allocMemoBody","배분 메모","<span>배분 메모</span>")}</h2></div><div class="alloc-fold-body" id="allocMemoBody"${strategy||allocCardIsOpen("memo")?"":" hidden"}><textarea id="allocMemo" aria-label="배분 메모" maxlength="4000">${escA(a.memo||"")}</textarea></div></section>`;
  bindAllocIndex(view,index);
  view.querySelectorAll("[data-alloc-fold]").forEach(button=>{
    // 입력 저장으로 화면이 다시 그려져 클릭이 사라지지 않게, 접힘을 먼저 바꾼 뒤 포커스를 옮긴다.
    // 터치·마우스(e.detail>0)로 누르면 초점을 옮기지 않는다. 옮기면 키보드 초점 테두리가 남는다.
    button.onpointerdown=e=>{if(e.button===0)e.preventDefault();};
    button.onclick=e=>{
      const open=button.getAttribute("aria-expanded")!=="true",key=button.dataset.allocFold;
      rememberAllocCard(key,open);
      setAllocCardOpen(button,open);
      updateAllocFoldAll();
      if(document.activeElement!==button)document.activeElement?.blur();
      if(!e?.detail)[...view.querySelectorAll("[data-alloc-fold]")].find(b=>b.dataset.allocFold===key)?.focus({preventScroll:true});
    };
  });
  view.querySelectorAll("[data-alloc-fold-all]").forEach(toggleAll=>{
    toggleAll.onpointerdown=e=>{if(e.button===0)e.preventDefault();};
    toggleAll.onclick=e=>{
      const folds=[...view.querySelectorAll("[data-alloc-fold]")];
      const open=!folds.every(b=>b.getAttribute("aria-expanded")==="true");
      folds.forEach(button=>{
        const key=button.dataset.allocFold;
        rememberAllocCard(key,open);
        setAllocCardOpen(button,open);
      });
      updateAllocFoldAll();
      if(document.activeElement!==toggleAll)document.activeElement?.blur();
      if(!e?.detail)el(toggleAll.id)?.focus({preventScroll:true});
    };
  });
  const totalInput=el("allocTotal");
  const totalDraftValue=value=>{const n=parseAllocationTotal(value);return Number.isNaN(n)?n:plus(n);};
  const totalDraftOptions={parse:totalDraftValue,equal:sameAllocationTotal};
  assetStore.trackInputDraft?.(totalInput,totalDraftOptions);
  let cancelingTotal=false;
  totalInput.oninput=()=>{totalInput.setCustomValidity("");totalInput.parentNode.dataset.value=totalInput.value||totalPlaceholder;};
  totalInput.onchange=()=>{if(cancelingTotal)return;const n=parseAllocationTotal(totalInput.value);
    if(Number.isNaN(n)){totalInput.setCustomValidity("0 이상의 금액을 억·만원 단위로 입력하세요. 숫자만 넣으면 만원입니다.");totalInput.reportValidity();return;}
    const next=plus(n);
    assetStore.trackInputDraft?.(totalInput,{...totalDraftOptions,reset:true});
    if(!sameAllocationTotal(next,doc.allocation.total??null)){
      doc.allocation.total=next;
      allocTotalSaving=!strategy;
      try{saveSection("allocation");}finally{allocTotalSaving=false;}
    }
    if(strategy){afterPointerRelease(()=>{if(ui.tab==="strategy")render();});return;}
    afterPointerRelease(()=>{
      if(ui.tab!=="alloc")return;
      const nextFocus=document.activeElement?.id;
      // If still editing, typing must not be overwritten. Otherwise redraw after the native focus/click transition.
      redrawIdle();
      if(!redrawLater&&nextFocus&&document.activeElement?.id!==nextFocus)
        document.getElementById(nextFocus)?.focus({preventScroll:true});
    });
  };
  totalInput.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return;
    if(e.key==="Enter"){e.preventDefault();totalInput.blur();}
    if(e.key==="Escape"){
      e.preventDefault();
      // 입력을 지우거나 요소를 교체하기 전에 취소한다. blur의 change가 저장으로 이어지지 않아야 한다.
      cancelingTotal=true;
      try{
        totalInput.value=allocationTotalText(doc.allocation.total);
        totalInput.oninput();
        totalInput.blur();
      }finally{cancelingTotal=false;}
    }
  };
  assetStore.trackInputDraft?.(el("allocMemo"));
  onChange("#allocMemo","allocation",v=>{a.memo=v;});
  onChange("[data-done]","allocation",(v,x)=>{const it=findItem(x.dataset.done)?.it;if(!it)return false;if(x.checked)it.done=true;else delete it.done;});
  // 검색 결과와 관계없이 모든 그룹의 점검완료만 해제하고, 바뀐 기록이 있을 때 한 번 저장한다.
  const clearDone=el("clearAllocDone");
  if(clearDone)clearDone.onclick=()=>{
    let changed=false;
    for(const g of doc.allocation?.groups||[])for(const it of g.items)if(it.done){delete it.done;changed=true;}
    if(changed){saveSection("allocation");render();}
  };
  if(typeof bindPurchaseAvgDropButtons==="function")bindPurchaseAvgDropButtons(view,()=>redrawIdle());
  all("[data-item]").forEach(b=>b.onclick=()=>openItem(b.dataset.item));
  all("[data-add-item]").forEach(b=>b.onclick=()=>openItem(null,b.dataset.addItem));
  all("[data-group]").forEach(b=>b.onclick=()=>openGroup(b.dataset.group));
  all("[data-class]").forEach(b=>b.onclick=()=>openClass(b.dataset.class));
  // 분류 줄 펼치기: 입력 저장으로 다시 그려져 클릭이 사라지지 않게 자산 배분 접기 버튼과 같이 누를 때 초점을 옮기지 않는다.
  view.querySelectorAll("[data-class-toggle]").forEach(b=>{
    b.onpointerdown=e=>{if(e.button===0)e.preventDefault();};
    b.onclick=()=>{const id=b.dataset.classToggle,open=b.getAttribute("aria-expanded")!=="true",body=el(b.getAttribute("aria-controls"));
      uiFolds.set(strategyClassFoldKey(id),open);
      b.setAttribute("aria-expanded",String(open));b.title=`편입 종목 ${open?"접기":"펼치기"}`;if(body)body.hidden=!open;};
  });
  view.querySelectorAll("[data-class-go]").forEach(b=>b.onclick=e=>showClassInAlloc(b.dataset.classGo,!e?.detail));
  all("[data-cash]").forEach(b=>b.onclick=()=>openCash(b.dataset.cash));
  if(el("addGroup"))el("addGroup").onclick=()=>openGroup(null); if(el("addClass"))el("addClass").onclick=()=>openClass(null); if(el("addCash"))el("addCash").onclick=()=>openCash(null);
  const panel=el("allocMembers");if(panel)bindAssetDetailFold(panel,open=>uiFolds.set("asset.member",open));
  const search=el("allocSearch");
  if(search){
    const clear=()=>{search.value="";filterAllocItems();search.focus();};
    search.oninput=filterAllocItems;
    search.onkeydown=e=>{if(e.key==="Escape"&&!e.isComposing){e.preventDefault();clear();}};
    el("allocSearchClear").onclick=clear;
    filterAllocItems();
  }
}
function findItem(id){ for(const g of doc.allocation?.groups||[]){ const it=g.items.find(x=>x.id===id); if(it) return {g,it}; } return null; }
const dlg = id => el(id);
all("dialog [data-close]").forEach(b=>b.onclick=()=>b.closest("dialog").close());
const assetDialogWrites=new WeakMap();
const clearAssetDialogWrite=form=>assetDialogWrites.get(form)?.();
// 저장 대기 중에는 편집 영역과 쓰기 버튼만 잠근다. 닫기·취소는 초안을 폐기한다.
function saveAssetDialog(form,dialogId,persist,after=render){
  if(assetDialogWrites.has(form))return;
  const dialog=dlg(dialogId), submit=form.onsubmit, request=new AbortController();
  const grid=form.querySelector?.(".dialog-grid"), previousInert=grid?.inert;
  const status=form.querySelector?.("[data-asset-save-status]");
  const actions=[...(form.querySelectorAll?.(".dialog-foot button:not([data-close])")||[])].filter(button=>!button.disabled);
  let allowClose;
  const cancel=event=>{
    if(event.type==="beforetoggle"?event.newState==="closed":!dialog.open)reset();
  };
  const reset=()=>{
    if(assetDialogWrites.get(form)!==reset)return;
    assetDialogWrites.delete(form);
    request.abort();
    if(status)status.textContent="";
    if(grid)grid.inert=!!previousInert;
    actions.forEach(button=>{button.disabled=false;});
    dialog.removeEventListener?.("beforetoggle",cancel);
    dialog.removeEventListener?.("close",cancel);
    allowClose?.();
  };
  const isCurrent=()=>assetDialogWrites.get(form)===reset&&dialog.open&&form.onsubmit===submit;
  const onWait=waiting=>{if(status&&isCurrent())status.textContent=waiting?"저장 대기 중…":"";};
  assetDialogWrites.set(form,reset);
  if(grid)grid.inert=true;
  actions.forEach(button=>{button.disabled=true;});
  dialog.addEventListener?.("beforetoggle",cancel);
  dialog.addEventListener?.("close",cancel);
  allowClose=typeof pageLeave==="object"?pageLeave.allowDraftClose?.(dialog):null;
  const fail=error=>{
    doc=assetStore.doc;
    if(isCurrent())alert(error?.message||"자산 기록이 바뀌었거나 저장하지 못했습니다. 입력을 확인한 뒤 다시 저장하세요.");
  };
  const settle=saved=>{
    if(!isCurrent())return;
    if(!saved){fail();return;}
    doc=assetStore.doc;
    dialog.close();
    after();
  };
  let saved;
  try{saved=persist(isCurrent,request.signal,onWait);}catch(error){try{fail(error);}finally{reset();}return;}
  if(saved?.then)return saved.then(settle,fail).finally(reset);
  try{settle(saved);}finally{reset();}
}
function saveAllocationDialog(form,dialogId,edit,after){
  return saveAssetDialog(form,dialogId,(isCurrent,signal,onWait)=>assetStore.saveSectionEdit("allocation",edit,isCurrent,signal,onWait),after);
}
const setNum = (obj, key, v) => { const n=numIn(v); if(n===null) delete obj[key]; else obj[key]=n; };
const setText = (obj, key, v) => { const t=String(v??"").trim(); if(t) obj[key]=t; else delete obj[key]; };
// 분할매수 계획은 한 줄(buyPlan)에 저장하지만 같은 종목 코드의 계좌 줄 전체가 함께 쓴다. 줄·그룹 삭제로 계획이 붙은 줄이 빠지면 기준 코드·실제 매수 코드가 같은
// 남는 줄 중 매수 우선순위(buyPriority, 없으면 계획 줄 → 자산 목록 순서)가 가장 앞선 줄로 계획을 옮긴다. 체결 반영 키 'buy:줄 id:회차'도 새 줄 id로 바꾸고
// 기준 코드가 없고 실제 코드만 있는 줄도 두 코드 쌍이 같은 줄로 옮긴다.
// 우선순위에서 지운 줄 id를 뺀다(알림 ID trade:buy:줄 id:…도 새 줄 id가 된다). 남는 같은 종목 줄에 이미 계획이 있거나(중복) 옮길 줄·코드가 없으면 계획도 지운다.
// dry면 기록을 바꾸지 않고 {moved:[{from,to}], lost:[줄]}만 돌려준다(삭제 확인 문구용).
function keepBuyPlans(alloc, removed, dry=false){
  return allocLink.keepBuyPlans(alloc, removed, dry);
}
// 다른 탭이 커밋 직후 이전 ID를 먼저 정리해도 이동 전 선택을 복원한다.
function assetPurchaseFoldTransfer(result){
  const moves=[],lost=[];
  for(const kind of ["accounts","completed"]){
    const key=id=>"purchase."+kind+"."+uiFolds.id(id);
    for(const {from,to} of result.moved)moves.push([key(from.id),key(to.id),uiFolds.get(key(from.id),undefined)]);
    for(const item of result.lost)lost.push(key(item.id));
  }
  return ()=>{for(const entry of moves)uiFolds.move(...entry);for(const key of lost)uiFolds.remove(key);};
}
// 같은 종목의 목표 비중은 대표 계좌 줄 하나에 둔다. 목표가 있는 줄을 지우면 같은 그룹·소분류에 남는 같은 기준 코드 줄로 목표를 옮긴다
// (기준 코드가 모두 비었으면 같은 실제 매수 코드로 구분한다).
// (분할매수 계획이 있거나 옮겨 갈 줄이 우선, 없으면 자산 목록 순서). 받는 줄에 목표가 있으면 더해 종목 목표 합계를 유지한다. 옮길 줄이 없으면 목표도 함께 지운다.
// moved는 keepBuyPlans가 돌려준 계획 이전 목록. dry면 기록을 바꾸지 않고 [{from,to,target}]만 돌려준다.
function keepTargets(alloc, removed, moved, dry=false){
  return allocLink.keepTargets(alloc, removed, moved, dry);
}
// storage 알림이 아직 도착하지 않았어도 입력 창의 저장·삭제는 현재 기록에 반영한다.
function allocationForWrite(){
  assetStore.absorbLocal();
  doc=assetStore.doc;
  return doc.allocation;
}
function openItem(id, groupId){
  const a=doc.allocation, found=id?findItem(id):null, it=found?.it||{}, f=el("itemForm");
  clearAssetDialogWrite(f);
  el("itemTitle").textContent=found?"종목 수정":"새 종목";
  f.group.innerHTML=a.groups.map(g=>`<option value="${escA(g.id)}">${escA(g.name)}</option>`).join("");
  f.group.value=found?.g.id||groupId||a.groups[0]?.id||"";
  const fillSections=()=>{const g=doc.allocation.groups.find(x=>x.id===f.group.value);el("sectionList").innerHTML=[...new Set([...(g?.sections||[]).map(x=>x.name),...(g?.items||[]).map(x=>x.section).filter(Boolean)])].map(n=>`<option value="${escA(n)}">`).join("");};
  fillSections();
  f.name.value=it.name||""; f.section.value=it.section||""; f.ticker.value=it.ticker||""; f.shares.value=it.shares??""; f.target.value=it.target??""; f.done.checked=!!it.done; f.note.value=it.note||"";
  f.tradeTicker.value=it.tradeTicker||"";
  const input=f.elements.averagePrice, currencyInput=f.elements.averageCurrency, keys=["name","section","ticker","tradeTicker","shares","target","note","averagePrice","averageCurrency"];
  // 입력칸은 원화 정수·달러 소수 첫째 자리까지 반올림해 보인다(반올림해 0이 되면 원래 값). draftItem은 고친 칸만 반영하므로 손대지 않으면 저장된 정밀값과 미리보기 손익을 그대로 쓴다.
  const average=plus(it.averagePrice), averageCurrency=itemProfit(it,prices,assetFx(prices,a)).currency, averageDigits=averageCurrency==="KRW"?0:averageCurrency==="USD"?1:null;
  const averageShown=average!==null&&averageDigits!==null?Number(average.toFixed(averageDigits)):null;
  input.value=moneyInputText(averageShown>0?averageShown:average);input.setCustomValidity("");
  currencyInput.value=it.averageCurrency==="KRW"?"KRW":"";
  const initial=Object.fromEntries(keys.map(k=>[k,f.elements[k].value])), initialDone=f.done.checked, initialGroup=f.group.value;
  const initialShares=it.shares, initialAverage=it.averagePrice, initialAverageCurrency=it.averageCurrency;
  const initialTradeTicker=linkTicker(assetTradeTicker(it));
  let averageTouched=false, averageCleared=false, clearedForNewHolding=false;
  const updateEmptyHoldingAverage=()=>{
    if(initialShares!==0||average===null||averageTouched)return;
    const shares=numIn(f.shares.value);
    if(shares>0){input.value="";averageCleared=clearedForNewHolding=true;}
    else if(averageCleared&&(shares===0||f.shares.value.trim()==="")){
      input.value=initial.averagePrice;averageCleared=false;
    }
  };
  // 창을 연 뒤 동기화·체결이 갱신한 값은 보존하고 실제로 고친 입력만 최신 종목에 반영한다. 미리보기는 저장하지 않는다.
  const draftItem=current=>{
    const draft={...current};
    for(const key of keys)if(!found||f.elements[key].value!==initial[key]||key==="averagePrice"&&clearedForNewHolding&&averageTouched){
      const value=f.elements[key].value;
      if(["shares","target","averagePrice"].includes(key))setNum(draft,key,value);
      else if(key==="name")draft.name=value.trim()||"이름 없음";
      else setText(draft,key,["ticker","tradeTicker"].includes(key)?value.toUpperCase():value);
    }
    if(!found||f.done.checked!==initialDone){if(f.done.checked)draft.done=true;else delete draft.done;}
    if(linkTicker(draft.tradeTicker)!==linkTicker(current.tradeTicker)){delete draft.tradePrice;delete draft.tradePriceAt;}
    return draft;
  };
  const preview=()=>{
    const alloc=doc.allocation;if(!alloc)return;
    const current=id?findItem(id):null, draft=draftItem(current?.it||{});
    const value=moneyInputNumber(input.value), moneyValid=moneyInputValidate(input), invalid=!moneyValid||input.value.trim()!==""&&!plus(value);
    const invalidMessage=value>Number.MAX_SAFE_INTEGER?"평균매수가가 입력 가능한 범위를 초과했습니다.":"평균매수가를 0보다 큰 숫자로 입력하세요.";
    input.setCustomValidity(invalid?invalidMessage:"");
    const p=itemProfit(draft,prices,assetFx(prices,alloc)), coin=purchaseQuoteKind(assetTradeTicker(draft))==="코인", unit=linkStep(draft)<1?" BTC":"주";
    const currency=p.currency==="USD"?"달러 (USD)":p.currency==="KRW"?"원 (KRW)":"종목 통화";
    currencyInput.hidden=!coin;
    el("averagePriceLabel").textContent=`평균매수가 (${currency} · 1${unit} 기준)`;
    el("averagePriceHint").textContent=p.shares===0&&(initialShares!==0&&f.shares.value!==initial.shares||averageTouched)?"보유 0주로 저장하면 평균매수가는 남기지 않습니다.":averageCleared?"0주 때 남은 평균매수가를 비웠습니다. 새 평균매수가를 입력하세요.":coin?"선택한 통화의 1 BTC 평균매수가를 입력하세요. 비우고 저장하면 삭제됩니다.":"실제 보유 종목의 통화로 입력하세요. 비우고 저장하면 삭제됩니다.";
    const converted=p.currentPriceKRW!==undefined?` · ${p.currentPriceKRW===null?p.fx===null?"환율 대기":"원화 환산 대기":`원화 환산 ${wonA(p.currentPriceKRW)}`}`:"";
    el("averagePriceHolding").innerHTML=`<span>보유 수량 <b>${p.shares===null?"미입력":`${nfShares.format(p.shares)}${unit}`}</b></span><span>현재가 <b>${p.q?quoteText(p.q):"시세 대기"}${converted}</b></span>`;
    el("averagePricePreview").innerHTML=invalid?`<p class="hint">${invalidMessage}</p>`:p.shares===0?zeroHoldingA(unit):
      p.averagePrice===null?'<p class="hint">평균매수가를 입력하면 손익을 계산합니다.</p>':profitResultA(p);
    const groups=alloc.groups.map(g=>({...g,items:g.items.map(x=>x.id===id?draft:x)}));
    if(!id)groups.find(g=>g.id===f.group.value)?.items.push(draft);
    const code=linkTicker(assetTradeTicker(draft)), key=p.q&&p.currency!==p.q.currency?`${code}:${p.currency}`:code, total=allocationProfitSummary({cashFx:alloc.cashFx,groups},prices).tickers.get(key);
    const same=groups.flatMap(g=>g.items).filter(x=>linkTicker(assetTradeTicker(x))===code&&itemProfit(x,prices,assetFx(prices,alloc)).currency===p.currency&&(plus(x.shares)||finite(x.shares)===null&&plus(x.amount))).length;
    const totalNode=el("averagePriceTotal");totalNode.hidden=!(total&&same>1);
    totalNode.innerHTML=total&&same>1?`<span>같은 종목 전체 계좌 · 계산 가능 ${total.count} / ${same}개</span><div class="profit-result">${profitResultA(total)}</div>`:"";
    const target=el("itemPurchaseTarget"), group=alloc.groups.find(g=>g.id===(f.group.value!==initialGroup?f.group.value:current?.g.id||f.group.value));
    target.hidden=!tracksETF(draft);target.textContent=`매수 반영 대상 · 자산 배분 › ${group?.name||"그룹 선택"} › ${draft.name||"종목 이름 입력"}${p.shares!==null?` · 현재 보유 ${nfShares.format(p.shares)}${unit}`:""}`;
  };
  input.oninput=()=>{averageTouched=true;averageCleared=false;preview();};
  currencyInput.onchange=preview;f.tradeTicker.oninput=preview;f.ticker.oninput=preview;f.name.oninput=preview;
  f.shares.oninput=()=>{updateEmptyHoldingAverage();preview();};
  f.group.onchange=()=>{fillSections();preview();};preview();
  // 플래너에서 체크로 반영한 체결(allocation.trades — 규칙은 assets-calc.js '플래너 체결 → 자산 배분 연동'): 이 종목에 더하거나 뺀 양. 체크를 풀면 플래너가 되돌린다.
  // 시간대 표기와 관계없이 실제 시각이 최신인 순서. 같은 시각과 무효 시각끼리는 원장 순서를 유지한다.
  const trades=Object.values(a.trades&&typeof a.trades==="object"?a.trades:{}).flatMap(t=>{
    const entries=(Array.isArray(t?.items)?t.items:[]).filter(e=>found&&e.id===it.id);
    if(!entries.length)return [];
    const at=t.at, time=typeof at==="string"&&at.trim()?Date.parse(at):NaN;
    const when=Number.isFinite(time)?time:-Infinity;
    return entries.map(e=>({t,e,when}));
  }).sort((x,y)=>x.when===y.when?0:y.when-x.when);
  el("itemTrades").hidden=!trades.length;
  el("itemTrades").open=false; // 종목 창을 열 때마다 접는다. 저장·동기화에는 넣지 않는다.
  el("itemTrades").innerHTML=trades.length?`<summary><span>플래너 체크로 반영한 체결 <small>${trades.length}건</small></span></summary><p class="hint">체크를 풀면 되돌립니다. 최근 20건까지 표시합니다.</p><ul>${trades.slice(0,20).map(({t,e,when})=>{const d=finite(e.shares)?e.shares:e.amount,sign=d<0?"−":"+";
    return `<li><b>${escA(t.label||"체결")}</b><span>${sign}${finite(e.shares)?`${nf2.format(Math.abs(d))}주`:`${man(Math.abs(d))}${it.base?" (입력 금액)":""}`}</span><small>${escA(Number.isFinite(when)?t.at.slice(5,10).replace("-","/"):"")}</small></li>`;}).join("")}</ul>`:"";
  el("itemDelete").hidden=!found;
  el("itemDelete").onclick=()=>{
    if(assetDialogWrites.has(f))return;
    const a=allocationForWrite(), current=findItem(id);
    if(!current){alert("이 보유 항목은 이미 삭제되었습니다.");dlg("itemDialog").close();return;}
    const {g,it}=current;
    const removed=new Set([it]),keep=keepBuyPlans(a,removed,true);
    if(keep.blocked){alert("계좌 또는 체결 기록을 구분할 수 없어 삭제를 보류했습니다.");return;}
    const to=keep.moved[0]?.to, goal=keepTargets(a,removed,keep.moved,true)[0], code=linkTicker(it.ticker), trade=linkTicker(assetTradeTicker(it)), twins=!!(code||trade)&&a.groups.some(g=>g.items.some(x=>x!==it&&linkTicker(x.ticker)===code&&(code||linkTicker(assetTradeTicker(x))===trade)));
    const notes=[to?`분할매수 계획과 체결 기록은 같은 종목의 '${to.name}' 줄로 옮겨 유지합니다.`:"",goal?`목표 비중 ${pc(goal.target)}는 '${goal.to.name}' 줄로 옮깁니다.`:twins&&finite(it.target)!==null?`이 줄의 목표 비중 ${pc(it.target)}는 함께 지워집니다.`:""].filter(Boolean);
    if(!confirm(`'${it.name}' 종목${keep.lost.length?"과 분할매수 계획":""}을 삭제할까요?${notes.map(n=>`\n${n}`).join("")}`)) return;
    assetStore.absorbLocal?.();
    if(assetStore.doc.allocation!==a){alert("자산 기록이 바뀌었습니다. 수정 창을 다시 열어 주세요.");return;}
    let foldTransfer;
    saveAllocationDialog(f,"itemDialog",alloc=>{
      const group=alloc.groups.find(x=>x.id===g.id), item=group?.items.find(x=>x.id===id);
      if(!item)return false;
      const removed=new Set([item]), result=keepBuyPlans(alloc,removed);
      if(result.blocked)return false;
      foldTransfer=assetPurchaseFoldTransfer(result);
      keepTargets(alloc,removed,result.moved);group.items=group.items.filter(x=>x!==item);
      return true;
    },()=>foldTransfer?.());
  };
  f.onsubmit=e=>{
    e.preventDefault();if(assetDialogWrites.has(f))return;
    const a=allocationForWrite();
    preview();if(!input.checkValidity()){input.reportValidity();return;}
    const current=id?findItem(id):null;
    if(id&&!current){alert("이 보유 항목이 삭제되어 저장하지 않았습니다.");dlg("itemDialog").close();return;}
    if(!a?.groups.length){alert("먼저 그룹을 추가하세요.");return;}
    // 빈 수량으로 저장하는 것은 0주를 유지하는 것과 다르다. 표시 복원은 하되, 수량 미입력으로 돌아가며
    // 0주에만 남아 있던 값을 다음 양수 입력에 넘기지는 않는다. 실제로 보유를 수동 정리한 경우
    // 다음 체결이 새 평단으로 시작할 수 있도록 이전 평균가를 지운다(자동 매도·취소의 잔여값은 변경하지 않는다).
    const sharesEdited=f.shares.value!==initial.shares, submittedShares=numIn(f.shares.value);
    const manualZero=submittedShares===0&&(averageTouched||sharesEdited&&initialShares!==0);
    const discardZeroAverage=manualZero||averageCleared||initialShares===0&&average!==null&&!averageTouched&&f.shares.value.trim()==="";
    const addingShares=sharesEdited&&submittedShares>0;
    const becameEmpty=current?.it.shares===0&&initialShares!==0&&!averageTouched&&addingShares;
    const basisChanged=current&&(current.it.shares!==initialShares||current.it.averagePrice!==initialAverage||
      current.it.averageCurrency!==initialAverageCurrency);
    if(current&&(averageTouched||sharesEdited)&&(linkTicker(assetTradeTicker(current.it))!==initialTradeTicker||
      itemProfit(current.it,prices,assetFx(prices,a)).currency!==averageCurrency)){
      alert("실제 거래 종목 또는 평균매수가 통화가 바뀌었습니다. 수정 창을 다시 열어 주세요.");return;
    }
    if(becameEmpty||(discardZeroAverage||initialShares===0&&!averageTouched&&addingShares)&&basisChanged){
      alert("보유 수량 또는 평균매수가가 바뀌었습니다. 수정 창을 다시 열어 주세요.");return;
    }
    const target=current?.it||{id:newId(),amount:0}, draft=draftItem(target), tradeTicker=draft.tradeTicker||"", sourceKind=purchaseQuoteKind(draft.ticker),tradeKind=purchaseQuoteKind(tradeTicker);
    if(tradeTicker&&(!["국내","해외"].includes(sourceKind)||!["국내","해외"].includes(tradeKind))){alert("기준 티커와 실제 매수 ETF에 국내 종목 코드 또는 미국 심볼을 넣으세요.");f.tradeTicker.focus();return;}
    const g=a.groups.find(x=>x.id===(f.group.value!==initialGroup?f.group.value:current?.g.id||f.group.value));
    if(!g){alert("선택한 그룹이 삭제되었습니다. 그룹을 다시 선택하세요.");return;}
    // 체결된 분할매수의 기준 티커를 바꿔도 옛 회차 기준가는 변환하지 않는다.
    const tickerMessage=typeof goldEstimate==="object"?goldEstimate.tickerChangeMessage(target,draft):"";
    if(tickerMessage&&!confirm(tickerMessage))return;
    if(discardZeroAverage)delete draft.averagePrice;
    if(draft.averageCurrency!=="KRW"||(!discardZeroAverage&&!plus(draft.averagePrice))||purchaseQuoteKind(assetTradeTicker(draft))!=="코인")delete draft.averageCurrency;
    // 금액·기존 수동 시세는 입력란 제거와 관계없이 유지한다. 평가 기준가는 보유량·코드를 실제 수정할 때만 갱신한다.
    const marketFields=x=>JSON.stringify([x.amount,x.ticker,x.tradeTicker,x.shares]);
    if(!current||marketFields(target)!==marketFields(draft))resetBase(draft,prices,a);
    if(!current||JSON.stringify(target)!==JSON.stringify(draft)||current.g!==g){
      saveAllocationDialog(f,"itemDialog",alloc=>{
        const dest=alloc.groups.find(x=>x.id===g.id), source=current&&alloc.groups.find(x=>x.id===current.g.id);
        const item=current?source?.items.find(x=>x.id===id):{id:draft.id};
        if(!dest||!item)return false;
        for(const key of Object.keys(item))if(!Object.hasOwn(draft,key))delete item[key];Object.assign(item,JSON.parse(JSON.stringify(draft)));
        if(source&&source!==dest)source.items=source.items.filter(x=>x!==item);
        if(!dest.items.includes(item))dest.items.push(item);
        return true;
      });
      return;
    }
    dlg("itemDialog").close();render();
  };
  dlg("itemDialog").showModal();
}
function openGroup(id){
  const a=doc.allocation, g=id?a.groups.find(x=>x.id===id):null, f=el("groupForm");
  // 중국 분류가 없는 옛 기록에도 선택지를 보이되, 저장할 때 이미 해외·중국 분류가 생겼으면 새로 만들지 않고 재사용한다.
  let tempChina=null;
  const buildClasses=alloc=>{
    const list=allocationClassList(alloc), existingChina=list.find(c=>c.region==="해외"&&c.name==="중국")||null;
    if(existingChina)tempChina=null;
    else{
      const india=list.findIndex(c=>c.region==="해외"&&c.name==="인도");
      tempChina=tempChina||{id:newId(),region:"해외",name:"중국"};
      list.splice(india<0?list.length:india+1,0,tempChina);
    }
    return {list,existingChina};
  };
  let classes=buildClasses(a).list;
  const optionHtml=(c,picked)=>`<option value="${escA(c.id)}"${c.id===picked?" selected":""}>${escA(c.region||"기타")} · ${escA(c.name)}</option>`;
  const renderGroupSelect=cid=>{
    const picked=cid&&classes.some(c=>c.id===cid)?cid:"";
    f.classId.innerHTML=`${picked?"":'<option value="">분류 없음 · 다시 고르세요</option>'}${classes.map(c=>optionHtml(c,picked)).join("")}`;
    f.classId.value=picked;
  };
  const secOptions=(picked,extra="")=>`${extra}<option value="">그룹 분류 따름</option>${classes.map(c=>optionHtml(c,picked)).join("")}`;
  el("groupTitle").textContent=g?"그룹 수정":"새 그룹";
  const targets=allocationTargets(a), target=g?targets.groups.get(g.id):{target:null,linked:false};
  const initialGroupPicked=g?(g.classId&&classes.some(c=>c.id===g.classId)?g.classId:""):classes[0].id;
  let groupBaseClassId=initialGroupPicked, userGroupClassPicked=false, groupCleared=false;
  f.name.value=g?.name||""; renderGroupSelect(initialGroupPicked); f.target.value=target.target??""; f.target.disabled=target.linked; f.note.value=g?.note||"";
  el("groupTargetHint").textContent=target.linked?"종목·소분류 목표의 합계입니다. 종목별에서 수정하면 자동 반영됩니다.":"하위 목표가 없을 때만 직접 입력합니다. 기준 총자산 대비입니다.";
  const names=g?[...new Set([...(g.sections||[]).map(x=>x.name),...g.items.map(x=>x.section).filter(Boolean)])]:[];
  const makeSentinel=tag=>{
    let v=`__ep_${tag}_${newId()}`;
    while(classes.some(c=>c.id===v)||a.classes.some(c=>c.id===v))v+="_";
    return v;
  };
  const initialSections=names.map(n=>{
    const t=targets.section(g.id,n), cid=sectionClassId(a,g,n), picked=cid&&cid!==g.classId?cid:"";
    return {name:n,target:t.target,linked:t.linked,targetText:String(t.target??""),classId:picked,userClassPicked:false,allowFollowAfterWarn:false,warnedDeleted:false,clearedValue:makeSentinel("cleared"),deletedValue:makeSentinel("deleted")};
  });
  const removedSections=new Set(), groupDialog=dlg("groupDialog");

  const hasSectionItems=(group,name)=>group?.items.some(it=>it.section===name);
  const sectionDeleteHint="종목의 소분류를 먼저 바꾸세요.";
  el("sectionTargets").innerHTML=names.length?`<span>소분류 목표 비중 (%) · 투자구성 분류</span>${initialSections.map((s,i)=>`<div class="sub-target" data-sec-row="${i}"><label class="sub-target-name"><span data-sec-label="${i}">${escA(s.name)}${s.linked?" · 종목 합산":""}</span><input data-sec="${i}" type="number" min="0" max="100" step="any" inputmode="decimal" value="${s.target??""}"${s.linked?" disabled":""} aria-label="${escA(s.name)} 목표 비중 (%)"></label><label class="sub-target-class"><span>투자구성 분류</span><select data-sec-class="${i}" aria-label="${escA(s.name)} 투자구성 분류">${secOptions(s.classId)}</select></label><div class="sub-target-actions"><small data-sec-remove-hint="${i}" id="groupSecRemoveHint${i}" aria-live="polite">${hasSectionItems(g,s.name)?sectionDeleteHint:""}</small><button class="btn mini ghost" type="button" data-sec-remove="${i}" aria-label="${escA(s.name)} 삭제" aria-describedby="groupSecRemoveHint${i}" aria-pressed="false"${hasSectionItems(g,s.name)?" disabled":""}>삭제</button></div></div>`).join("")}`:"";
  initialSections.forEach((s,i)=>{
    const input=f.querySelector(`[data-sec="${i}"]`), select=f.querySelector(`[data-sec-class="${i}"]`), label=f.querySelector(`[data-sec-label="${i}"]`);
    if(input){input.value=s.targetText;input.disabled=s.linked;}
    if(select){select.innerHTML=secOptions(s.classId);select.value=s.classId;}
    if(label)label.textContent=`${s.name}${s.linked?" · 종목 합산":""}`;
  });
  const paintSectionRemoval=(i,group)=>{
    const name=names[i], checked=removedSections.has(name), occupied=hasSectionItems(group,name);
    const button=f.querySelector(`[data-sec-remove="${i}"]`), hint=f.querySelector(`[data-sec-remove-hint="${i}"]`);
    const input=f.querySelector(`[data-sec="${i}"]`), select=f.querySelector(`[data-sec-class="${i}"]`);
    if(button){
      button.disabled=!!occupied&&!checked;
      button.textContent=checked?"삭제 취소":"삭제";
      button.setAttribute("aria-label",`${name} ${button.textContent}`);
      button.setAttribute("aria-pressed",String(checked));
    }
    if(hint)hint.textContent=checked?"저장하면 삭제됩니다.":occupied?sectionDeleteHint:"";
    if(input)input.disabled=checked||initialSections[i].linked;
    if(select)select.disabled=checked;
    f.querySelector(`[data-sec-row="${i}"]`)?.classList?.toggle("pending-removal",checked);
  };
  names.forEach((name,i)=>{
    const button=f.querySelector(`[data-sec-remove="${i}"]`);
    if(!button)return;
    paintSectionRemoval(i,g);
    button.onclick=()=>{
      if(assetDialogWrites.has(f)||button.disabled)return;
      if(removedSections.has(name))removedSections.delete(name);else removedSections.add(name);
      paintSectionRemoval(i,doc.allocation?.groups.find(x=>x.id===id));
    };
  });
  const refreshClassSelects=(alloc,groupCid,sectionCids,warnedDeleted=new Set())=>{
    const prevTempId=tempChina?.id, built=buildClasses(alloc);
    classes=built.list;
    const mapCid=cid=>prevTempId&&built.existingChina&&cid===prevTempId?built.existingChina.id:cid;
    const latestG=id?alloc?.groups.find(x=>x.id===id):null;
    const prevGroupTemp=mapCid(groupCid);
    const groupUntouched=!groupCleared&&!userGroupClassPicked&&groupCid===groupBaseClassId;
    const latestGroupCid=latestG?.classId&&classes.some(c=>c.id===latestG.classId)?latestG.classId:"";
    if(groupUntouched){
      groupBaseClassId=latestG?latestGroupCid:groupBaseClassId;
      userGroupClassPicked=false;
      renderGroupSelect(latestG?latestGroupCid:prevGroupTemp);
    }else{
      const validGroup=prevGroupTemp&&classes.some(c=>c.id===prevGroupTemp);
      groupCleared=!validGroup;
      groupBaseClassId=validGroup?(latestG?latestGroupCid:groupBaseClassId):"";
      userGroupClassPicked=!!validGroup;
      renderGroupSelect(validGroup?prevGroupTemp:"");
    }
    const latestTargets=latestG?allocationTargets(alloc):null;
    const latestSet=new Set(latestG?[...(latestG.sections||[]).map(x=>x.name),...latestG.items.map(x=>x.section).filter(Boolean)]:[]);
    initialSections.forEach((s,i)=>{
      // 사용자가 고친 선택은 유지하고, 고치지 않았을 때만 최신 분류로 맞춘다.
      // 지워진 선택은 사라진 소분류 충돌·타 탭 최신 분류 유무에 따라 창별 임시값으로 구분해 실제 분류 ID·자동 비우기와 섞이지 않게 한다.
      const raw=sectionCids[i], isDeletedVal=raw===s.deletedValue, isClearedVal=raw===s.clearedValue, wasSpecial=isDeletedVal||isClearedVal;
      const hasLatest=latestSet.has(s.name), wasRevived=hasLatest&&s.warnedDeleted;
      const resolvedFollow=!hasLatest&&s.allowFollowAfterWarn&&raw==="";
      const userTouched=!wasSpecial&&!resolvedFollow&&(s.userClassPicked||raw!==s.classId);
      const untouched=!userTouched&&!wasSpecial;
      const latestCid=hasLatest?sectionClassId(alloc,latestG,s.name):"";
      const latestPicked=latestCid&&latestCid!==latestG.classId?latestCid:"";
      const prevClassId=s.classId;
      s.classId=hasLatest?latestPicked:(resolvedFollow?"":(prevClassId&&classes.some(c=>c.id===prevClassId)?prevClassId:""));
      if(wasRevived){
        const lt=latestTargets.section(latestG.id,s.name), input=f.querySelector(`[data-sec="${i}"]`), label=f.querySelector(`[data-sec-label="${i}"]`);
        const wasLocked=s.linked||!!input?.disabled, hasLatestTarget=lt.linked||lt.target!==null;
        s.target=lt.target; s.linked=lt.linked; s.targetText=String(lt.target??"");
        if(input){input.disabled=lt.linked;if(wasLocked||hasLatestTarget)input.value=s.targetText;}
        if(label)label.textContent=`${s.name}${lt.linked?" · 종목 합산":""}`;
      }
      if(hasLatest){
        s.allowFollowAfterWarn=false;
        s.warnedDeleted=false;
      }else if(warnedDeleted.has(s.name)){
        s.allowFollowAfterWarn=true;
        s.warnedDeleted=true;
      }
      const select=f.querySelector(`[data-sec-class="${i}"]`);
      if(!select)return;
      if(untouched){
        s.userClassPicked=false;
        const picked=hasLatest?(latestPicked&&classes.some(c=>c.id===latestPicked)?latestPicked:""):s.classId;
        select.innerHTML=secOptions(picked);
        select.value=picked;
        return;
      }
      const mapped=wasSpecial?"":mapCid(raw);
      const validChoice=!wasRevived&&((hasLatest&&mapped===""&&!wasSpecial)||(mapped&&classes.some(c=>c.id===mapped)));
      if(validChoice){
        s.userClassPicked=hasLatest;
        select.innerHTML=secOptions(mapped);
        select.value=mapped;
        return;
      }
      if(!hasLatest&&(wasSpecial||userTouched)){
        s.userClassPicked=false;
        select.innerHTML=secOptions("",`<option value="${escA(s.deletedValue)}">삭제된 소분류 · 그룹 분류 따름 선택</option>`);
        select.value=s.deletedValue;
        return;
      }
      if(hasLatest&&latestPicked){
        s.classId=s.clearedValue;
        s.userClassPicked=false;
        select.innerHTML=secOptions("",`<option value="${escA(s.clearedValue)}">${wasRevived?"다른 탭에서 다시 추가됨":"선택 삭제됨"} · 저장 시 최신 분류 유지</option>`);
        select.value=s.clearedValue;
        return;
      }
      s.userClassPicked=false;
      select.innerHTML=secOptions("");
      select.value="";
    });
  };
  el("groupDelete").hidden=!g;
  el("groupDelete").onclick=()=>{
    if(assetDialogWrites.has(f))return;
    const a=allocationForWrite(), g=a?.groups.find(x=>x.id===id);
    if(!g){alert("이 그룹은 이미 삭제되었습니다.");dlg("groupDialog").close();return;}
    const removed=new Set(g.items), keep=keepBuyPlans(a,removed,true);
    if(keep.blocked){alert("계좌 또는 체결 기록을 구분할 수 없어 삭제를 보류했습니다.");return;}
    const notes=[keep.moved.length?`분할매수 계획은 같은 종목의 다른 계좌 줄로 옮겨 유지합니다: ${keep.moved.map(m=>`${m.from.name} → ${m.to.name}`).join(", ")}`:"",keep.lost.length?`분할매수 계획도 함께 삭제됩니다: ${keep.lost.map(x=>x.name).join(", ")}`:""].filter(Boolean);
    if(!confirm(`'${g.name}' 그룹${g.items.length?`과 종목 ${g.items.length}개`:""}를 삭제할까요?${notes.map(n=>`\n${n}`).join("")}`)) return;
    assetStore.absorbLocal?.();
    if(assetStore.doc.allocation!==a){alert("자산 기록이 바뀌었습니다. 수정 창을 다시 열어 주세요.");return;}
    let foldTransfer;
    saveAllocationDialog(f,"groupDialog",alloc=>{
      const group=alloc.groups.find(x=>x.id===id);
      if(!group)return false;
      const result=keepBuyPlans(alloc,new Set(group.items));
      if(result.blocked)return false;
      foldTransfer=assetPurchaseFoldTransfer(result);
      alloc.groups=alloc.groups.filter(x=>x!==group);
      return true;
    },()=>foldTransfer?.());
  };
  clearAssetDialogWrite(f);
  const submitGroup=f.onsubmit=e=>{
    e.preventDefault();
    if(assetDialogWrites.has(f))return;
    const a=allocationForWrite(), g=id?a?.groups.find(x=>x.id===id):null;
    if(id&&!g){alert("이 그룹이 삭제되어 저장하지 않았습니다. 입력한 내용은 이 창에서 확인할 수 있습니다.");return;}
    if(!a){alert("자산 배분 기록이 삭제되어 저장하지 않았습니다.");return;}
    // 창을 연 뒤 이 소분류에 종목이 연결된 경우 그룹 전체를 저장하지 않는다.
    const occupied=[...removedSections].filter(name=>hasSectionItems(g,name));
    if(occupied.length){
      for(const name of occupied){removedSections.delete(name);paintSectionRemoval(names.indexOf(name),g);}
      alert("다른 화면에서 종목이 추가되어 저장하지 않았습니다. "+sectionDeleteHint);
      return;
    }
    // 창을 열 때 있던 분류가 그사이 삭제됐으면 그룹·분류·소분류를 바꾸기 전에 저장을 막는다(미리 만든 임시 해외·중국만 예외).
    // 막은 뒤에는 최신 분류 목록으로 선택지를 다시 채우고, 지워진 분류를 골랐던 칸만 비운다. 기존 id의 앞뒤 공백은 그대로 비교·저장한다.
    const currentClasses=allocationClassList(a), groupCid=String(f.classId.value??"");
    const sectionCids=names.map((_,i)=>String(f.querySelector(`[data-sec-class="${i}"]`)?.value??""));
    const latestSectionNames=new Set(g?[...(g.sections||[]).map(x=>x.name),...g.items.map(x=>x.section).filter(Boolean)]:[]);
    const existingChina=tempChina?currentClasses.find(c=>c.region==="해외"&&c.name==="중국"):null;
    const latestGroupClassId=g?.classId??"";
    const groupValidInLatest=cid=>!!(cid&&(currentClasses.some(x=>x.id===cid)||(tempChina&&!existingChina&&cid===tempChina.id)));
    const groupChanged=userGroupClassPicked||groupCid!==groupBaseClassId;
    const effectiveGroupCid=!groupCid?"":(groupChanged?groupCid:(g?(groupValidInLatest(latestGroupClassId)?latestGroupClassId:""):groupCid));
    const targetChanged=i=>{
      const init=initialSections[i], input=f.querySelector(`[data-sec="${i}"]`), rawTarget=String(input?.value??"");
      return !(input?.disabled||init.linked)&&(numIn(rawTarget)!==init.target||(init.target===null&&rawTarget.trim()!==""));
    };
    const classChanged=i=>{
      const init=initialSections[i], raw=sectionCids[i], hasLatest=latestSectionNames.has(names[i]);
      if(raw===init.deletedValue)return true;
      if(raw===init.clearedValue)return !hasLatest;
      if(!hasLatest&&init.allowFollowAfterWarn&&raw==="")return false;
      return init.userClassPicked||raw!==init.classId;
    };
    const secChanged=i=>!removedSections.has(names[i])&&(targetChanged(i)||classChanged(i));
    const deletedSections=names.filter((n,i)=>!latestSectionNames.has(n)&&secChanged(i));
    const revivedSections=names.filter((n,i)=>!removedSections.has(n)&&latestSectionNames.has(n)&&(initialSections[i].warnedDeleted||sectionCids[i]===initialSections[i].deletedValue));
    const activeSectionCids=sectionCids.filter((cid,i)=>!removedSections.has(names[i])&&latestSectionNames.has(names[i])&&cid!==initialSections[i].clearedValue&&cid!==initialSections[i].deletedValue);
    const deleted=[];
    for(const cid of [effectiveGroupCid,...activeSectionCids]){
      if(!cid||cid===tempChina?.id||currentClasses.some(x=>x.id===cid)||deleted.some(x=>x.id===cid))continue;
      const prev=classes.find(x=>x.id===cid);
      if(prev)deleted.push(prev);
    }
    if(deleted.length||deletedSections.length||revivedSections.length){
      const messages=[];
      if(deleted.length){
        const labels=deleted.map(c=>`'${c.region||"기타"} · ${c.name}'`).join(", ");
        messages.push(`선택한 큰 분류(${labels})가 삭제되어 저장하지 않았습니다. 다른 분류를 고른 뒤 다시 저장하세요.`);
      }
      if(deletedSections.length){
        const labels=deletedSections.map(n=>`'${n}'`).join(", ");
        messages.push(`수정한 소분류(${labels})가 삭제되어 저장하지 않았습니다. 입력한 내용은 이 창에서 확인할 수 있습니다.`);
      }
      if(revivedSections.length){
        const labels=revivedSections.map(n=>`'${n}'`).join(", ");
        messages.push(`소분류(${labels})가 다른 탭에서 다시 추가되었거나 이전 선택이 삭제되었습니다. 선택을 확인한 뒤 다시 저장하세요.`);
      }
      alert(messages.join("\n"));
      refreshClassSelects(a,groupCid,sectionCids,new Set(deletedSections));
      return;
    }
    if(!effectiveGroupCid){
      alert("큰 분류를 고르세요.");
      refreshClassSelects(a,groupCid,sectionCids,new Set(deletedSections));
      return;
    }
    const resolveClassId=cid=>tempChina&&cid===tempChina.id?(existingChina?.id||tempChina.id):cid;
    const nextClasses=a.classes.map(c=>({...c}));
    const ensureClass=cid=>{
      const c=currentClasses.find(x=>x.id===cid)||(tempChina&&!existingChina&&cid===tempChina.id?tempChina:null), stored=nextClasses.find(x=>x.id===cid);
      if(c){if(stored)Object.assign(stored,c);else nextClasses.push(c);}
    };
    const t=g?{...g}:{id:newId(),items:[]};
    t.name=f.name.value.trim()||"이름 없음"; t.classId=resolveClassId(effectiveGroupCid); if(!f.target.disabled)setNum(t,"target",f.target.value); setText(t,"note",f.note.value);
    ensureClass(t.classId);
    if(g){
      // 창에 없던 소분류 설정은 방금 읽은 기록에서 그대로 가져오고, 이미 없어진 소분류는 다시 만들지 않는다.
      // 사용자가 소분류 목표·분류를 고치지 않았으면 다른 탭이 저장한 최신 목표·분류를 유지한다.
      const old=t.sections||[], currentNames=[...new Set([...old.map(s=>s.name),...names.filter(n=>latestSectionNames.has(n))])];
      if(currentNames.length){
        t.sections=currentNames.filter(n=>!removedSections.has(n)).map(n=>{
          const i=names.indexOf(n), prev=old.find(x=>x.name===n);
          if(i<0)return prev;
          const o={...prev,name:n}, input=f.querySelector(`[data-sec="${i}"]`), rawCid=sectionCids[i], touchedClass=classChanged(i);
          const validChoice=rawCid&&(classes.some(x=>x.id===rawCid)||currentClasses.some(x=>x.id===rawCid));
          const prevLatestCid=prev&&currentClasses.some(x=>x.id===prev.classId)&&prev.classId!==latestGroupClassId?prev.classId:"";
          const effectiveRaw=touchedClass?(validChoice?rawCid:""):prevLatestCid;
          const cid=resolveClassId(effectiveRaw);
          if(!input.disabled&&targetChanged(i))setNum(o,"target",input.value);
          if(cid&&cid!==t.classId&&(currentClasses.some(x=>x.id===cid)||tempChina&&!existingChina&&cid===tempChina.id)){ensureClass(cid);o.classId=cid;}else delete o.classId;
          return o;
        });
      }
      if(!t.sections?.length)delete t.sections;
    }
    const explicit=(g?.sections||[]).filter(s=>removedSections.has(s.name)).map(s=>s.name);
    const automatic=(t.sections||[]).filter(s=>!hasSectionItems(t,s.name)&&s.target==null&&!s.classId&&!s.note).map(s=>s.name);
    const apply=(alloc,safeAuto=new Set(automatic))=>{
      alloc.classes=nextClasses;
      if(g){
        const current=alloc.groups.find(x=>x.id===id);
        const {items,...settings}=t;
        const sections=settings.sections?.filter(s=>!safeAuto.has(s.name));
        if(sections?.length)settings.sections=sections;else delete settings.sections;
        // 그룹 편집본에서 비운 선택 필드는 삭제까지 반영한다. 종목은 편집 대상이 아니다.
        for(const key of Object.keys(current))if(key!=="items"&&!Object.hasOwn(settings,key))delete current[key];
        Object.assign(current,settings);
      }else alloc.groups.push(t);
      return true;
    };
    if(!(explicit.length||automatic.length))return saveAllocationDialog(f,"groupDialog",apply);
    // 원격 확인과 기기 저장에 성공하기 전에는 삭제·일반 편집 모두 미확정이다.
    return saveAssetDialog(f,"groupDialog",(isCurrent,signal,onWait)=>assetStore.saveGroupSectionEdit(id,{explicit,automatic},
      (allocation,safeAuto)=>apply(allocation,safeAuto)&&saveSection("allocation"),isCurrent,signal,onWait));
  };
  dlg("groupDialog").showModal();
}
function openClass(id){
  const a=doc.allocation, c=id?a.classes.find(x=>x.id===id):null, f=el("classForm");
  clearAssetDialogWrite(f);
  const classes=allocationClassList(a), display=classes.find(x=>x.id===id);
  el("classTitle").textContent=c?"큰 분류 수정":"새 큰 분류";
  el("regionList").innerHTML=[...new Set([...ASSET_REGIONS,...classes.map(x=>x.region).filter(Boolean)])].map(r=>`<option value="${escA(r)}">`).join("");
  const target=c?allocationTargets(a).classes.get(c.id):{target:null,linked:false};
  f.name.value=display?.name||""; f.region.value=display?.region||""; f.target.value=target.target??""; f.target.disabled=target.linked; f.cash.checked=!!c?.cash;
  // 현금 합계는 한 분류에만 더한다(둘 이상이면 지역 합계에 현금이 겹침). 다른 분류에 있으면 체크할 때 그 분류에서 옮긴다고 알린다.
  const cashHint=el("classCashHint"), showCashHint=()=>{
    const current=doc.allocation, cashOwner=current?.classes.find(x=>x.cash&&x.id!==id);
    cashHint.hidden=!(cashOwner&&f.cash.checked);
    cashHint.textContent=cashOwner?`저장하면 '${allocationClassList(current).find(x=>x.id===cashOwner.id)?.name||cashOwner.name}' 분류에 더하던 현금 합계를 이 분류로 옮깁니다.`:"";
  };
  f.cash.onchange=showCashHint; showCashHint();
  el("classTargetHint").textContent=target.linked?"그룹 목표의 합계입니다. 종목별에서 수정하면 자동 반영됩니다.":"하위 목표가 없을 때만 직접 입력합니다. 기준 총자산 대비입니다.";
  el("classDelete").hidden=!c;
  el("classDelete").onclick=()=>{
    if(assetDialogWrites.has(f))return;
    const a=allocationForWrite(), c=a?.classes.find(x=>x.id===id);
    if(!c){alert("이 큰 분류는 이미 삭제되었습니다.");dlg("classDialog").close();return;}
    const usedGroups=a.groups.filter(g=>g.classId===c.id).length;
    const usedSections=a.groups.reduce((n,g)=>n+(g.sections||[]).filter(s=>s.classId===c.id&&g.classId!==c.id).length,0);
    if(usedGroups||usedSections){
      const what=[usedGroups?`그룹 ${usedGroups}개`:"",usedSections?`소분류 ${usedSections}개`:""].filter(Boolean).join("·");
      alert(`이 분류에 ${what}가 있습니다. ${usedGroups&&usedSections?"그룹·소분류를 다른 분류로 옮기거나 지운 뒤":usedGroups?"그룹을 다른 분류로 옮기거나 지운 뒤":"소분류를 다른 분류로 옮긴 뒤"} 삭제하세요.`);return;
    }
    if(!confirm(`'${c.name}' 분류를 삭제할까요?`))return;
    saveAllocationDialog(f,"classDialog",alloc=>{alloc.classes=alloc.classes.filter(x=>x.id!==id);return true;});
  };
  f.onsubmit=e=>{
    e.preventDefault();if(assetDialogWrites.has(f))return;
    const a=allocationForWrite(), c=id?a?.classes.find(x=>x.id===id):null;
    if(id&&!c){alert("이 큰 분류가 삭제되어 저장하지 않았습니다. 입력한 내용은 이 창에서 확인할 수 있습니다.");return;}
    if(!a){alert("자산 배분 기록이 삭제되어 저장하지 않았습니다.");return;}
    const t=c?{...c}:{id:newId()};
    t.name=f.name.value.trim()||"이름 없음"; t.region=f.region.value.trim()||"기타"; if(!f.target.disabled)setNum(t,"target",f.target.value);
    if(f.cash.checked)t.cash=true;else delete t.cash;
    saveAllocationDialog(f,"classDialog",alloc=>{
      const i=alloc.classes.findIndex(x=>x.id===id);
      if(t.cash)alloc.classes.forEach(x=>{delete x.cash;});
      if(i>=0)alloc.classes[i]=t;else alloc.classes.push(t);
      return true;
    });
  };
  dlg("classDialog").showModal();
}
function openCash(id){
  const a=doc.allocation, c=id?a.cash.find(x=>x.id===id):null, f=el("cashForm");
  clearAssetDialogWrite(f);
  el("cashTitle").textContent=c?"현금 수정":"새 현금 항목";
  f.place.value=c?.place||""; f.name.value=c?.name||""; f.amount.value=moneyInputText(c?.amount);moneyInputValidate(f.amount); f.currency.value=c?.currency||"KRW"; f.minus.checked=!!c?.minus;
  el("cashDelete").hidden=!c;
  el("cashDelete").onclick=()=>{
    if(assetDialogWrites.has(f))return;
    const a=allocationForWrite(), c=a?.cash.find(x=>x.id===id);
    if(!c){alert("이 현금 항목은 이미 삭제되었습니다.");dlg("cashDialog").close();return;}
    if(!confirm(`'${c.name}' 항목을 삭제할까요?`))return;
    saveAllocationDialog(f,"cashDialog",alloc=>{alloc.cash=alloc.cash.filter(x=>x.id!==id);return true;});
  };
  f.onsubmit=e=>{
    e.preventDefault();if(assetDialogWrites.has(f))return;if(!moneyInputValidate(f.amount)){f.amount.reportValidity();return;}
    const a=allocationForWrite(), c=id?a?.cash.find(x=>x.id===id):null;
    if(id&&!c){alert("이 현금 항목이 삭제되어 저장하지 않았습니다. 입력한 내용은 이 창에서 확인할 수 있습니다.");return;}
    if(!a){alert("자산 배분 기록이 삭제되어 저장하지 않았습니다.");return;}
    const t=c?{...c}:{id:newId()};
    setText(t,"place",f.place.value); t.name=f.name.value.trim()||"이름 없음"; t.amount=moneyInputNumber(f.amount.value)??0; t.currency=f.currency.value==="USD"?"USD":"KRW"; if(f.minus.checked) t.minus=true; else delete t.minus;
    saveAllocationDialog(f,"cashDialog",alloc=>{
      const i=alloc.cash.findIndex(x=>x.id===id);
      if(i>=0)alloc.cash[i]=t;else alloc.cash.push(t);
      return true;
    });
  };
  dlg("cashDialog").showModal();
}
