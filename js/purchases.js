// 플래너 분할매수 탭·계획 창. 회차표만 범위 밖 옛 체결을 앞으로 모으고 체결 순서 안내는 입력 제어에 둔다. 계산 기준은 assets-calc.js 분할매수 주석, 기록·동기화는 assetStore, 공통 작업 규칙은 AGENTS.md.
const purchasePlanner = (()=>{
const el=id=>document.getElementById(id), all=sel=>document.querySelectorAll(sel);
const escA=v=>String(v??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const nf1=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:1}),nf2=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:2}),nf8=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:8});
const fixed1=new Intl.NumberFormat("ko-KR",{minimumFractionDigits:1,maximumFractionDigits:1});
const man=v=>`${nf1.format(Math.round((Number(v)||0)*10)/10)}만원`;
const pc=v=>v===null||v===undefined||!Number.isFinite(Number(v))?"—":`${(Math.abs(v)<1?nf2:nf1).format(Number(v))}%`;
const PEN=PENCIL;
const numIn=moneyInputNumber;
const setNum=(obj,key,v)=>{const n=numIn(v);if(n===null)delete obj[key];else obj[key]=n;};
const setText=(obj,key,v)=>{const t=String(v??"").trim();if(t)obj[key]=t;else delete obj[key];};
let doc=assetStore.doc,prices=assetStore.prices,redrawLater=false,initialized=false,selectedPurchaseId=null,purchasePointerDown=false,purchaseEditRejected=false,purchaseAccountDeletingId=null,purchasePlansOpen=false,purchasePlanQuery="",purchasePlanGroup="all",purchaseSheetEnter=false,purchaseSheetTop=0,purchaseSheetWatcher=null,purchasePlotW=325,purchasePlotFixing=false; // purchasePlotW: 곡선 그래프의 실제 폭(px, 렌더 뒤 잰 값) // purchasePlansOpen: 모바일 제목 ▾로 연 계획 목록 창(화면 상태, purchasePlanGroup: 거르기 · purchaseSheetEnter: 방금 열어 올라오는 움직임 · purchaseSheetTop: 보던 위치 · purchaseSheetWatcher: 뒤로 가기·Esc)
// 완료 회차는 기본 접기하되 새 체결의 가격 확인이 남은 줄만 보인다. execPending은 회차 기록이며 펼침 상태는 저장하지 않는다.
let purchaseHandoff=null; // 회차표에서 저장을 기다리는 포커스 이동(화면 상태)
const purchaseRowInputs=new WeakMap(); // 그릴 때의 회차 근거. 다른 탭의 기록이 오면 새 입력과 대조한다.
let purchaseSavingTab=null,purchaseWritingRow=null,purchasePendingSave=null,purchaseActionRequest=null,purchaseActions=new Map();
const purchaseListRows=new WeakMap(); // 목록 행과 그린 당시의 계획 근거(화면 상태)
let purchaseListSession={}; // 외부 이동이나 다시 연 창에서 이전 목록의 늦은 누름을 받지 않는다
function trackPurchaseSave(result){
  if(!result?.then)return result;
  purchasePendingSave=result;
  const clear=()=>{if(purchasePendingSave===result)purchasePendingSave=null;};
  result.then(clear,clear);
  return result;
}
function rememberPurchaseSave(x,result,tab=null){
  const handoff=tab??purchaseHandoff;
  if(handoff?.edit===x){
    handoff.result=result;
    handoff.afterTabSave?.(result);
  }
  return trackPurchaseSave(result);
}
// blur로 확정한 값은 같은 탭의 앞선 저장 뒤에 실행한다. 기다리는 중 새로 쓴
// 값이나 브라우저 조합 문자열을 읽지 않도록 값은 change 이벤트에서 복사한다.
function bindPurchaseInput(x,read,commit){
  x.onchange=()=>{
    if(x.dataset.escaping)return;
    const value=read(),before=purchasePendingSave;
    if(value===undefined)return rejectPurchaseEdit();
    const tab=purchaseHandoff?.edit===x&&purchaseHandoff.afterTabSave?purchaseHandoff:null;
    if(tab)tab.value=value;
    const apply=()=>{
      if(!tab)return commit(value);
      // 잠금을 기다리는 중 후속 키가 와도 이 저장의 출처를 다음 Tab과 혼동하지 않는다.
      const previous=purchaseSavingTab;purchaseSavingTab=tab;
      try{tab.beforeTabSave();return commit(value);}finally{purchaseSavingTab=previous;}
    };
    const next=ok=>{
      if(ok===false)return false;
      if(assetStore.tradeCurrent?.()===false){assetStore.absorbLocal?.();alert("다른 화면에서 기록이 바뀌었습니다. 확인한 뒤 다시 입력해 주세요.");return rejectPurchaseEdit();}
      return apply();
    };
    return rememberPurchaseSave(x,before?before.then(next,()=>false):apply(),tab);
  };
}
let actPurchaseRow=null; // 가장 최근 renderPurchases의 [체결] 실행 함수(그 렌더의 rowData·fills를 쓴다)
const openCompletedPurchases=new Set(),openPurchaseAccounts=new Set(),sortingPurchaseAccounts=new Set(),editingPurchaseMemos=new Set(),purchaseMemoDrafts=new Map(),purchaseCurvePick=new Map(); // 순서 바꾸기·메모 편집·작성 중인 메모는 메모리에만 둔다.
let purchaseFoldMovePending=0;
const purchaseFoldWritesCurrent=()=>!purchaseFoldMovePending&&!assetStore.localSaveFailed&&assetStore.tradeCurrent?.()!==false;
const purchaseFoldKey=(kind,id)=>"purchase."+kind+"."+(typeof uiFolds==="object"?uiFolds.id(id):String(id));
const purchaseFoldOpen=(kind,id,memory)=>typeof uiFolds==="object"?uiFolds.get(purchaseFoldKey(kind,id),false):memory.has(id);
function setPurchaseFold(kind,id,memory,open){
  if(typeof uiFolds==="object")uiFolds.set(purchaseFoldKey(kind,id),open);
  if(open)memory.add(id);else memory.delete(id);
}
let priceChartState=null,unmountPriceChart=null;
let purchaseChartDragging=false;
const purchaseItems = () => (doc.allocation?.groups||[]).flatMap(g=>(g.items||[]).map(it=>({g,it})));
function findItem(id){for(const g of doc.allocation?.groups||[]){const it=g.items.find(x=>x.id===id);if(it)return {g,it};}return null;}
function findItemByRef(record){if(!record||typeof record!=="object")return null;for(const g of doc.allocation?.groups||[]){const it=(g.items||[]).find(x=>x===record);if(it)return {g,it};}return null;}
function uniqueItem(id){if(typeof id!=="string"||!id.trim())return null;const matches=purchaseItems().filter(({it})=>it.id===id);return matches.length===1?matches[0]:null;}
function purchaseTradeKeySafe(it){return !!it&&!!findItemByRef(it)&&allocLink.buyKeyOwnerUnique(doc.allocation,it.id);}
function warnDuplicatePurchaseTrade(){if(typeof alert==="function")alert("같은 ID이거나 ID가 없는 분할매수 종목이 있어 체결을 기록할 수 없습니다.");}
function resolveOpenedPurchase(opened){
  if(!opened)return null;
  doc=assetStore.doc;
  const live=findItemByRef(opened.record);
  if(live&&live.it.buyPlan)return live;
  const plans=purchaseItems().filter(({it})=>it.buyPlan);
  const matches=purchaseCardMatches(plans,opened.record);
  if(matches.length!==1)return null;
  const candidate=matches[0];
  if(opened.id)return uniqueItem(opened.id)?.it===candidate.it?candidate:null;
  return opened.raw&&JSON.stringify(candidate.it)===opened.raw?candidate:null;
}
// 회차표의 동작은 알림 줄에 알리며 실행한다(alloc-link.js toastEnd). 보기를 바꾸는 동작이면 화면을 돌려도 끝 회차로 끌고 가지 않는다. saves는 체결을 저장하는 동작.
const viewAction=(run,saves)=>typeof allocLink==="object"&&allocLink.viewAction?allocLink.viewAction(run,saves):run();
let drawnPurchase; // 마지막으로 그린 계획. 목록·창·알림·동기화 어느 쪽이든 다른 계획을 그렸으면 보기를 바꾼 것이다.
const render=()=>renderPurchases(),saveSection=section=>assetStore.saveSection(section);
const atomicPurchaseEdit=()=>typeof purchaseHistory==="object"&&purchaseHistory.hasCompletion(assetStore.doc.allocation);
// 입력 거부는 이번 blur 뒤의 버튼 동작을 막는 화면 상태다. 저장·동기화 기록에는 넣지 않는다.
const rejectPurchaseEdit=()=>{purchaseEditRejected=true;redrawIdle();return false;};
// 반영 키는 계획이 아니라 종목 id로 만든다('buy:종목 id:회차 키'). 계획을 지우거나 새 계획의 회차를 처음 체크할 때 그 키로 남은 이전 계획의 기록은 자산 배분을 되돌리지 않고 지운다(실제 체결은 보유량에 남김).
// 남겨 두면 같은 회차(예: 목표가 'end')를 새 계획에서 체크할 때 applyTrade가 이전 계획의 체결 수량을 먼저 빼서 보유량이 줄어든다.
const dropTrades=match=>{const a=doc.allocation,t=a?.trades;if(!t||typeof t!=="object")return;for(const k of Object.keys(t))if(match(k))delete t[k];if(!Object.keys(t).length)delete a.trades;};
const emptyCard=(title,text,button)=>`<div class="card empty purchase-empty"><h2>${title}</h2><p>${text}</p>${button}</div>`;
// 회차 통화는 저장값 우선. 돌파 계획은 시세 캐시가 비어도 종목 시장의 통화, 나머지는 기존 시세/계획 기본값을 쓴다.
const quoteOf=it=>assetQuote(prices,it?.ticker);
const planCurrency=(plan,it,lines=!!plan?.lines)=>{
  const kind=purchaseQuoteKind(it?.ticker);
  return plan?.currency||(lines&&kind?(kind==="국내"?"KRW":"USD"):quoteOf(it)?.currency||(tracksETF(it)&&kind==="해외"?"USD":"KRW"));
};
const purchaseExecutionCurrency=(plan,it,b)=>b?.tradeCurrency??planCurrency(plan,it);
const execBase=b=>b?.tradePrice??b?.price;
const targetsOf=(it,plan=it.buyPlan,s)=>purchaseTargets(doc.allocation,prices,it,plan,s);
// 화면 제목·목록 카드에 보일 이름: 카드 이름(cardName)이 있으면 우선 쓰고, 없으면 매수 우선순위 첫 항목(매수 반영 대상·매수대기의 계획 종목)의 이름(leadName). 계획·자산 이름은 바꾸지 않는다.
const itemName=it=>String(it?.name||"").trim()||String(it?.ticker||"").trim();
const leadName=(it,s)=>itemName(targetsOf(it,it.buyPlan,s)[0]?.it||it);
const planTitleName=(it,s)=>String(it?.buyPlan?.cardName||"").trim()||leadName(it,s);
// 매수 1순위 계좌. 기록한 회차의 이어 사기·되팔기(수량 늘리기·줄이기·0·체크 해제)도 처음 반영한 계좌가 아니라 이 계좌에 바뀐 양만 반영한다(alloc-link.js shift).
// 1순위 계좌의 실제 매수 코드가 회차 코드와 같고 기존 수량이 같은 단위일 때만 따른다. 옛 환산 수량·다른 코드·수량 미확인 회차는 처음 반영한 계좌를 고친다.
const leadOf=(it,plan=it.buyPlan)=>targetsOf(it,plan)[0]?.it||it;
const followsLead=(r,lead)=>!!r?.recorded&&r.shares!==null&&r.shares!==undefined&&!!lead&&linkTicker(assetTradeTicker(lead))===linkTicker(assetTradeTicker(r.tradeItem))&&
  !doc.allocation?.trades?.[r.key]?.items?.some(row=>row?.converted&&finite(row.shares)!==null);
const lineOptions=(it,plan=it.buyPlan)=>({item:it,target:leadOf(it,plan),allocation:doc.allocation,prices,fx:assetFx(prices,doc.allocation),currency:planCurrency(plan,it)});
// 다른 ETF로 사는지는 계획이 붙은 줄이 아니라 종목 코드로 판단한다. 같은 코드의 다른 계좌 줄은 같은 종목이라 예상·잔액·'→' 표시를 하지 않는다.
const otherCode=(it,code)=>!!code&&linkTicker(code)!==linkTicker(it?.ticker);
// 같은 종목(연결된 전체 계좌 줄, purchaseAllocationSummary)에 있는 분할매수 계획. 새 계획은 이 계획을 열어 한 종목에 계획이 둘 생기지 않게 한다(예산·알림 중복).
const linkedPlans=(it,s)=>purchaseAllocationSummary(doc.allocation,prices,it,it?.buyPlan,s).rows.filter(r=>r.it.buyPlan);
const perRoundText=rows=>{
  const amounts=rows.map(r=>finite(r.line?.amount??r.amount)).filter(v=>v!==null), min=Math.min(...amounts),max=Math.max(...amounts);
  return man(min)===man(max)?`회당 약 ${man(min)}`:`회당 ${man(min)}~${man(max)}`;
};
const unitOf=it=>linkStep(it);
const qtyNum=(v,it)=>(unitOf(it)<1?nf8:nf1).format(v), qtyUnit=it=>unitOf(it)<1?" BTC":"주", qtyText=(v,it)=>`${qtyNum(v,it)}${qtyUnit(it)}`;
// 비트코인 회차표(화면 전용): 좁은 매수·체결 두 칸을 한 칸으로 합쳐 매수 수량(BTC 소수 8자리, 단위는 표 머리)을 체결 칸 위에 쌓아 보이고, 부분 체결 회차는 그 자리에 남은 수량.
// 기준가 칸의 달러 가격은 센트를 빼고 반올림(renderPurchases rowPt). 원화 환산 줄·알림·기록은 원래 값 그대로.
const holdingQty=(v,it)=>`${nf8.format(v)}${qtyUnit(it)}`;
const wonAmount=v=>priceText(v*1e4,"KRW");
// 분할매수 회차표 한 줄 표시용 원화 축약(화면 전용, 원 단위 입력): 원 단위로 반올림한 값이 1만 원 이상이면 '10.1만', 표시값이 1억 이상이면 '1.2억'.
// 만·억 뒤에 붙일 글자(won, 예: '원')는 단위를 정한 이 함수에서 함께 붙여, 9,999.5원처럼 반올림으로 단위가 바뀌는 값도 '1만원'으로 맞춘다. 계산·기록·알림은 원래 값을 쓴다.
const shortWon=(v,won="")=>{const n=Math.round(Number(v)||0),m=Math.round(n/1e3)/10;return m>=1e4?`${nf1.format(Math.round(n/1e7)/10)}억${won}`:n>=1e4?`${nf1.format(m)}만${won}`:`${nf1.format(n)}원`;};
// 계획·회차 키는 처음 고른 항목에 유지하고 새 체결은 우선순위 첫 항목에 반영한다. 추가 체결·취소도 같은 코드면 지금 우선순위 첫 항목을 따른다(followsLead).
function targetInfo({g,it},s){
  const path=[g.name,it.section,it.name].filter(Boolean).map(escA).join(" › "), shares=finite(it.shares), byShares=shares!==null||!(finite(it.amount)>0);
  const holding=byShares?`현재 보유 <b class="purchase-target-quantity">${holdingQty(shares??0,it)}</b> · 체결 주수를 더합니다.`:`현재 평가액 <b>${man(s.items.get(it.id)?.value||0)}</b> · 체결 금액을 더합니다.`;
  return `<b>매수 반영 대상</b> 자산 배분 › ${path}<br>${holding}`;
}
function trackingInfo(it,target=it){
  if(!it||!target)return "";
  if(linkTicker(it.ticker)===linkTicker(assetTradeTicker(target)))return "";
  const q=assetTradeQuote(prices,target), fx=assetFx(prices,doc.allocation), date=q?.asOf?` ${escA(q.asOf.slice(5))} 기준`:"", old=q&&(q.stale||q.asOf&&priceAge(q.asOf)>PRICE_STALE_DAYS);
  const fxDate=plus(prices?.fx?.close)?prices.fx.asOf?` 현물 ${escA(prices.fx.asOf.slice(5))} 기준`:" 현물":" 직접 입력";
  return `기준 ${escA(it.ticker)} → 실제 매수 <b>${escA(assetTradeTicker(target))}</b>${q?` · 현재가 ${priceText(q.close,q.currency)} <small class="price-date${old?" old":""}">${q.manual?"직접 입력":"시세"}${date}${q.stale?" · 조회 실패":""}</small>`:" · 실제 ETF 가격 대기"}${fx?` · 환율 ${priceText(fx,"KRW")}<small class="price-date">${fxDate}</small>`:""}`;
}
// 옛 체결에 수량이 없으면 이미 자산 배분에 반영한 수량을 표시한다. 읽기만 할 때는 기록을 바꾸지 않는다.
const recordedShares=(key,b)=>{
  const rec=doc.allocation?.trades?.[key], qty=finite(b.shares)??finite(rec?.qty);
  if(qty!==null)return qty;
  const items=Array.isArray(rec?.items)?rec.items:[];
  return items.length&&items.every(e=>finite(e.shares)!==null)?Number(items.reduce((n,e)=>n+finite(e.shares),0).toFixed(8)):null;
};
// 금액 반영도 원장에 누적 주수와 실제 반영액이 함께 있을 때만 수량 정정의 근거가 된다.
const purchaseReflectionKnown=rec=>Array.isArray(rec?.items)&&(plus(rec.qty)!==null
  ?rec.items.some(row=>finite(row?.shares)>0||finite(row?.amount)>0||
    (finite(row?.shares)===0||finite(row?.amount)===0)&&plus(row?.exact)!==null)
  :rec.items.some(row=>finite(row?.shares)>0)&&rec.items.every(row=>finite(row?.shares)!==null&&!row?.converted));
// 이동평균선 돌파 계획의 시세: 메인 플래너가 읽은 시세 파일(sync.js priceData — 종목마다 ma 포함). 종목 코드 시장과 시세 종류가 같을 때만.
const priceDoc=()=>typeof priceData==="object"&&priceData?priceData:null;
// 같은 기준 티커의 금 분할매수는 화면 도달·순서 선택·미리보기 모두 추정가를 쓴다.
// 실제 시세/이평선/평가액은 유지하고 검증 실패·60분 경과·estimate 없음이면 기존 종가다.
const currentEntry=(e,it)=>{
  const current=typeof goldEstimate==="object"?goldEstimate.current(e,priceDoc(),it,doc.allocation):e;
  return current&&current!==e?{...current,goldEstimated:true}:current;
};
const currentQuote=it=>currentEntry(quoteOf(it),it);
const lineEntry=it=>{const e=stockEntry(priceDoc(),it?.ticker);return e&&e.kind===purchaseQuoteKind(it.ticker)?currentEntry(e,it):null;};
// 기준선·자산 시세 캐시의 날짜가 다를 수 있다. 표시·도달·체결 검사에서 같은 최신 종가를 쓴다.
const purchaseLineQuote=(entry,quote,currency)=>{
  const marketCurrency=entry?.kind==="국내"?"KRW":["해외","코인"].includes(entry?.kind)?"USD":null;
  const visible=quote?.currency===currency&&plus(quote.close)?quote:null;
  const plannerAt=Date.parse(priceDoc()?.updatedAt),assetAt=Date.parse(prices?.updatedAt);
  const newer=String(entry?.asOf??"")>String(visible?.asOf??"")||
    entry?.asOf===visible?.asOf&&Number.isFinite(assetAt)&&plannerAt>assetAt;
  return marketCurrency===currency&&plus(entry?.close)&&(!visible||newer)?{...entry,currency}:visible;
};
// 플래너의 금 추정가는 같은 스냅샷의 실제 종가에만 붙인다. 더 최신 자산 시세의 종가가 우연히 같아도 추정값을 옮기지 않는다.
const purchaseLineCurrentQuote=(it,entry,currency)=>{
  const asset=quoteOf(it),selected=purchaseLineQuote(entry,asset,currency);
  return selected&&selected===asset&&priceDoc()?.updatedAt===prices?.updatedAt?currentEntry(selected,it):selected;
};
const purchaseOrderHint={
  fill:"더 낮은 도달 회차부터 체결하세요.",
  clear:"가장 높은 체결 회차부터 취소하세요.",
  missing:"지금은 매수할 수 없는 회차입니다. 새 회차를 확인한 뒤 다시 입력해 주세요."
};
const purchaseOrderReason=(rows,target,now,action,lines)=>{
  if(!target)return purchaseOrderHint.missing;
  if(action==="fill"){
    if(!target.recorded&&now!==null&&rows.some(r=>!r.recorded&&r.plannedShares>0&&r.price>0&&r.price<=now&&r.price<target.price))
      return purchaseOrderHint.fill;
  }else{
    // 취소 순서는 현재 선택한 선·목표가만 비교한다. 범위 밖 옛 체결은 취소를 막지 않는다.
    const inScope=purchaseLineOrderScope(lines);
    if(target.recorded&&inScope(target.line)&&rows.some(r=>r.recorded&&inScope(r.line)&&r.price>0&&target.price>0&&r.price>target.price))
      return purchaseOrderHint.clear;
  }
  return "";
};
const skippedPurchaseText=rows=>`현재 범위의 최고 체결 기준가 이하인 ${skippedLineText(rows)} 회차는 뺐습니다. 기준가가 그 가격보다 올라가면 다시 넣습니다.`;
const goldNote=(it,shown)=>{
  if(typeof goldEstimate!=="object")return "";
  if(goldEstimate.unsupported(it))return '<p class="gold-estimate hint">금 추정 미적용(실물 금 ETF 아님)</p>';
  const issue=goldEstimate.notice(priceDoc(),it,doc.allocation);
  if(issue)return issue.kind==='hold'?`<p class="gold-estimate hint">${escA(issue.text)}</p>`:`<div class="warning">${escA(issue.text)}</div>`;
  const e=goldEstimate.info(priceDoc(),it,doc.allocation);if(!e||shown!==undefined&&!shown?.goldEstimated)return "";
  const time=new Date(e.at).toLocaleTimeString("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",hour12:false});
  return `<p class="gold-estimate">한국장 추정 <b>${priceText(e.close,"USD")}</b> · 금선물 기준 · ${escA(time)}<span>실제 종가 ${priceText(e.baseClose,"USD")}</span></p>`;
};
// 이동평균선 돌파는 국내·미국 종목과 비트코인(BTC-USD). 비트코인은 Coinbase UTC 일봉으로 일선·주선·월선만 수집하고 60분봉(시선)은 없다(hourless).
// 매수대기는 국내·미국만(서버 알림 assets-calc.js purchaseAlertRules의 매수대기가 코인을 제외).
const lineMarket=it=>!!purchaseQuoteKind(it?.ticker), waitMarket=it=>["국내","해외"].includes(purchaseQuoteKind(it?.ticker)), hourless=it=>purchaseQuoteKind(it?.ticker)==="코인";
const waitEntry=it=>{const e=lineEntry(it)||quoteOf(it);return waitMarket(it)&&e?.kind===purchaseQuoteKind(it.ticker)?e:null;};
const lineKnown=(lines,e)=>purchaseLineNames(lines).filter(n=>Number(e?.ma?.[n])>0);
const skippedLineText=rows=>[...new Set(rows.map(r=>movingLineText(r.line)))].join("·");
// 마지막 선보다 위라 뺀 선 안내: 많으면 앞 3개와 개수만 보인다(이스케이프는 호출부).
const aboveLastText=names=>{const t=names.map(movingLineText);return t.length>4?`${t.slice(0,3).join("·")} 등 ${t.length}개 선`:t.join("·");};
const aboveLastNote=(lines,entry,price)=>{const above=purchaseLinesAboveLast(lines,entry),names=purchaseLineNames(lines),last=names[names.length-1];
  return above.length?`마지막 목표 ${startText(last)}(${price(plus(entry?.ma?.[last]))})보다 이미 위에 있는 ${aboveLastText(above)}은 매수 회차에서 뺐습니다.`:"";};
// 단계 묶음(창의 '단계' 선택). 마지막 목표로 평균선을 고르면 그 선까지의 names만 저장해 수집 작업도 같은 선을 받는다.
const LINE_SETS={all:PURCHASE_LINES,hour:PURCHASE_LINES.filter(n=>movingLineUnit(n)==="선"),day:PURCHASE_LINES.filter(n=>movingLineUnit(n)==="일선"),week:PURCHASE_LINES.filter(n=>movingLineUnit(n)==="주선"),month:PURCHASE_LINES.filter(n=>movingLineUnit(n)==="개월선"),legacy:PURCHASE_LINES.filter(n=>["선","일선"].includes(movingLineUnit(n)))};
const lineSetOf=(names,extend=false)=>Object.keys(LINE_SETS).find(k=>LINE_SETS[k].join()===names.join())||["hour","day","week","month","legacy","all"].find(k=>{
  const range=purchaseLineRange(LINE_SETS[k],names[0]);
  const bounded=extend?purchaseLineRange(LINE_SETS[k],names[0],names[names.length-1]):[];
  return names.length&&(names.every((n,i)=>range[i]===n)&&(extend||names.length===range.length)||bounded.length===names.length&&names.every((n,i)=>bounded[i]===n));
})||"custom";
// 창에서 고른 단계 묶음의 선. 비트코인은 시선을 빼고 일선·주선·월선만 쓴다.
const lineSetNames=key=>{const names=LINE_SETS[key];return names&&hourless(pickedItem()?.it)?names.filter(n=>movingLineUnit(n)!=="선"):names;};
const startText=name=>movingLineUnit(name)==="선"?name.replace(/선$/,"시선"):movingLineText(name);
// 안내 닫기는 이 기기 전용이다. 읽기·쓰기가 막혀도 현재 페이지의 메모리 기록은 유지한다.
const DISMISSED_NOTE_KEY="etf-planner-purchase-note-dismissed";
const dismissedNotes=Object.create(null);
try{
  const saved=JSON.parse(localStorage.getItem(DISMISSED_NOTE_KEY)||"null");
  if(saved&&typeof saved==="object"&&!Array.isArray(saved))for(const [id,notes] of Object.entries(saved)){
    if(!notes||typeof notes!=="object"||Array.isArray(notes))continue;
    const row=Object.create(null);for(const [kind,sig] of Object.entries(notes))if(typeof sig==="string")row[kind]=sig;
    if(Object.keys(row).length)dismissedNotes[id]=row;
  }
}catch{}
const saveDismissedNotes=()=>{try{localStorage.setItem(DISMISSED_NOTE_KEY,JSON.stringify(dismissedNotes));}catch{}};
// 계획 하나의 현재 안내를 카드와 정리에서 함께 쓴다. sig에는 가격 대신 조건의 선 목록·예산·종목 코드만 넣는다.
function purchaseNotes(plan,it){
  const notes=[],add=(kind,condition,text)=>notes.push({kind,sig:JSON.stringify(condition??null),text});
  const cur=planCurrency(plan,it);
  if(plan.wait){
    const info=purchaseWaitInfo(plan,waitEntry(it)),alertable=purchaseAlertable(it);
    if(!info.price)add("waitLine",info.line,"선택한 이동평균선의 시세를 기다리는 중입니다. 다음 수집 후 표시하며, 봉이 부족하면 계산될 때까지 기다립니다.");
    if(!alertable)add("waitTicker",it.ticker||"","자산 배분에서 국내·미국 시세 종목 코드를 확인하세요.");
    return notes;
  }
  const lines=plan.lines;if(!lines)return notes;
  const entry=lineEntry(it),selection=purchaseLineSelection(plan,entry,lineOptions(it,plan)),buys=purchaseBuys(plan),skippedKeys=new Set(selection.skipped.map(r=>r.key));
  const names=purchaseLineNames(lines),known=lineKnown(lines,entry),missing=names.filter(n=>!known.includes(n)),last=names[names.length-1];
  const levels=purchaseLineLevels(lines,entry).filter(r=>!skippedKeys.has(r.key));
  if(selection.left>0&&selection.rows.some(r=>!r.done&&!buys[r.key])&&levels.filter(r=>!buys[r.key]).length>selection.rows.filter(r=>!buys[r.key]).length)add("spaced",[lines.budget,names],"예산에 맞춰 회차 간격을 넓혀 고르게 나눴습니다.");
  const above=purchaseLinesAboveLast(lines,entry);
  if(above.length)add("aboveLast",above,aboveLastNote(lines,entry,v=>priceText(v,cur)));
  if(selection.skipped.length)add("skipped",[...new Set(selection.skipped.map(r=>r.line))],skippedPurchaseText(selection.skipped));
  if(lines.startLine&&!known.includes(purchaseLineName(lines.startLine)))add("waitingStart",purchaseLineName(lines.startLine),`매수 시작 이동평균선 ${startText(lines.startLine)}의 시세를 기다리는 중입니다. 시세가 채워지면 선택한 시작선부터 매수 회차를 계산합니다.`);
  else if(!plus(lines.end)&&!known.includes(last))add("waitingLast",last,`마지막 목표 ${startText(last)||"선택한 선"}의 시세를 기다리는 중입니다. 시세가 채워지면 이 선의 도달 회차까지 매수 금액을 나눕니다.`);
  else if(!known.length)add("noKnown","noKnown","이동평균 시세를 기다리는 중입니다. 다음 수집 뒤 단계 회차가 보이고, 그 전에는 목표가 회차만 있습니다.");
  else if(missing.length)add("missing",missing,`아직 시세가 없는 단계 ${movingLineText(missing.join("·"))}는 건너뜁니다(60분봉 긴 선은 수집이 과거 봉을 받는 동안 며칠 걸릴 수 있음).`);
  return notes;
}
// 선택하지 않은 계획도 검사한다. 조건이 사라지거나 바뀌면 닫기 기록을 지워 같은 조건이 돌아올 때 다시 보인다.
function cleanDismissedNotes(current){
  let changed=false;
  for(const [id,saved] of Object.entries(dismissedNotes)){
    const notes=new Map((current.get(id)||[]).map(n=>[n.kind,n.sig]));
    for(const kind of Object.keys(saved))if(notes.get(kind)!==saved[kind]){delete saved[kind];changed=true;}
    if(!Object.keys(saved).length){delete dismissedNotes[id];changed=true;}
  }
  if(changed)saveDismissedNotes();
}
const purchaseNoteButtons=(it,notes)=>notes.filter(n=>dismissedNotes[it.id]?.[n.kind]!==n.sig).map(n=>`<button type="button" class="buy-track-note muted purchase-note-dismiss" data-purchase-note="${escA(it.id)}" data-note-kind="${escA(n.kind)}" title="눌러서 닫기">${escA(n.text)}</button>`).join("");
// 연결은 purchaseAllocationSummary와 같이 기준·실제 매수 코드 중 하나로 한다. 코드 없는 옛 계획은 유지하되 연결되지 않을 계좌를 새로 만들지 않는다.
const canAddPurchaseAccount=it=>!!(linkTicker(it?.ticker)||linkTicker(it?.tradeTicker));
const purchaseAccountCodeHint="자산 배분에서 종목 코드 또는 실제 매수 ETF 코드를 먼저 입력하세요.";
// 분할매도와 같은 보유 목록·상태·메모 순서(계산 요약 카드 없음). 조회는 계산에 쓰는 연결 항목 그대로 읽으며 보유 수량·자산 이름·계획 기록을 바꾸지 않는다. 계좌 삭제 모드는 화면 상태(purchaseAccountDeletingId)로만 유지한다.
function linkedHoldings({g,it},s){
  const wait=!!it.buyPlan.wait,canAdd=canAddPurchaseAccount(it),ordered=targetsOf(it,it.buyPlan,s),infos=new Map(ordered.map(r=>[r.it.id,allocationHoldingInfo(r.it,s)])),total=allocationHoldingTotal(infos.values(),s);
  const deleteMode=purchaseAccountDeletingId===it.id;
  const rows=ordered.map((r,j)=>{
    const selected=j===0,path=[r.g.name,r.it.section,assetTradeTicker(r.it)].filter(Boolean).map(escA).join(" · "),info=infos.get(r.it.id),tag=selected?(wait?"계획 종목":"매수 반영 대상"):"";
    const controls=deleteMode
      ?`<button class="btn purchase-account-delete" type="button" data-purchase-account-delete="${escA(r.it.id)}" aria-label="${escA(r.g.name)} ${escA(r.it.name)} 계좌 삭제">삭제</button>`
      :`<button class="btn sale-priority-move" type="button" data-purchase-priority="${escA(r.it.id)}" data-purchase-direction="-1"${j===0?" disabled":""} aria-label="${escA(r.g.name)} ${escA(r.it.name)} 매수 우선순위 올리기">↑</button><button class="btn sale-priority-move" type="button" data-purchase-priority="${escA(r.it.id)}" data-purchase-direction="1"${j===ordered.length-1?" disabled":""} aria-label="${escA(r.g.name)} ${escA(r.it.name)} 매수 우선순위 내리기">↓</button>`;
    return `<div class="sale-linked-holding purchase-linked-holding${selected?" selected":""}" data-purchase-holding="${escA(r.it.id)}"><span class="sale-priority-rank" aria-label="${j+1}순위">${j+1}</span><div class="sale-holding-details"><div class="sale-holding-title"><strong>${escA(r.it.name)}</strong>${tag?`<span class="sale-holding-tag">${tag}</span>`:""}</div><small class="sale-holding-meta">${path}</small><div class="sale-holding-stats"><small class="sale-holding-quantity">${info.quantityText}${info.pending?` · ${info.pending}`:""}</small><span class="sale-holding-value"><strong>${info.valueText}</strong><small>${info.pctText}</small></span></div>${allocLink.holdingProfitLine(r.it,s.fx)}</div><div class="sale-priority-controls">${controls}</div></div>`;
  }).join("");
  return `<section class="card panel sale-account sale-linked purchase-linked"><div class="sale-linked-heading"><h2>연결된 전체 보유 종목</h2><strong>${total.valueText}</strong></div><div class="sale-linked-overview"><p class="hint sale-linked-summary">전체 계좌 ${ordered.length}개 항목 · 현재 ${total.pctText}${total.pendingCount?` · 평가 대기 ${total.pendingCount}개`:""}</p>${allocLink.holdingsProfitLine(ordered.map(r=>r.it),s.fx)}</div><p class="hint sale-linked-policy">${deleteMode?"삭제할 계좌를 누르세요. 확인 후 자산 배분에서도 삭제됩니다.":wait?"화살표로 계획 종목의 우선순위를 바꿉니다.":"매수 우선순위 · 맨 위 종목에 새 회차의 체결을 반영합니다."}</p><div class="sale-linked-holdings" id="purchaseLinkedHoldings" aria-label="${deleteMode?"연결 계좌 삭제":"매수 우선순위"}">${rows}</div><div class="purchase-account-actions"><button class="btn mini" type="button" id="purchaseAccountAdd"${canAdd?"":' disabled aria-describedby="purchaseAccountHint"'}>＋ 계좌 추가</button><button class="btn mini purchase-account-delete-toggle${deleteMode?" active":""}" type="button" id="purchaseAccountDeleteToggle" aria-pressed="${deleteMode}" aria-controls="purchaseLinkedHoldings" aria-label="${deleteMode?"계좌 삭제 완료":"계좌 삭제"}">${deleteMode?"완료":"계좌 삭제"}</button></div>${canAdd?"":'<p class="hint" id="purchaseAccountHint"><a href="assets.html#alloc">자산 배분</a>에서 종목 코드 또는 실제 매수 ETF 코드를 먼저 입력하면 계좌를 추가할 수 있습니다.</p>'}</section>`;
}
// 같은 종목의 새 계좌만 추가한다. 보유량·평균가·목표·계획·체결은 복사하지 않고 기존 자산 항목 형식을 쓴다.
function openPurchaseAccount(target){
  doc=assetStore.doc;
  const found=target&&typeof target==="object"?findItemByRef(target):uniqueItem(target);if(!found?.it.buyPlan)return;
  if(!canAddPurchaseAccount(found.it)){alert(purchaseAccountCodeHint);return;}
  const opened={record:found.it,id:typeof found.it.id==="string"&&found.it.id?found.it.id:null,raw:JSON.stringify(found.it)};
  const f=el("purchaseAccountForm"),dialog=el("purchaseAccountDialog");
  f.accountName.value="";f.group.innerHTML=doc.allocation.groups.map(g=>`<option value="${escA(g.id)}">${escA(g.name)}</option>`).join("");f.group.value=found.g.id;
  f.onsubmit=e=>{e.preventDefault();
    const current=resolveOpenedPurchase(opened),g=doc.allocation.groups.find(g=>g.id===f.group.value),account=f.accountName.value.trim();
    if(!current?.it.buyPlan||!g){if(typeof alert==="function")alert("동기화에서 분할매수 계획이 바뀌었거나 삭제되어 계좌를 추가하지 않았습니다. 창을 닫고 다시 열어 주세요.");return;}
    if(!account){alert("계좌 이름을 입력해 주세요.");f.accountName.focus();return;}
    if(!canAddPurchaseAccount(current.it)){alert(purchaseAccountCodeHint);return;}
    const source=current.it,name=`${stockNames.titleParts(source.name).main} (${account})`;
    if(g.items.some(it=>it.name===name&&linkTicker(it.ticker)===linkTicker(source.ticker)&&linkTicker(assetTradeTicker(it))===linkTicker(assetTradeTicker(source)))){alert("같은 이름의 계좌가 이미 있습니다.");return;}
    const added={id:typeof crypto!=="undefined"&&crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random(),name,shares:0};
    for(const key of ["ticker","section","tradeTicker","tradePrice","tradePriceAt"])if(source[key]!==undefined)added[key]=source[key];
    g.items.push(added);purchaseAccountDeletingId=null;viewAction(()=>{saveSection("allocation");dialog.close();render();});
  };
  el("purchaseAccountCancel").onclick=()=>dialog.close();
  el("purchaseAccountLinkOpen").onclick=()=>{dialog.close();openPurchaseLink(opened);};
  dialog.showModal();
}
// 기존 항목 연결: 같은 지수를 다른 ETF로 보유한 자산 배분 항목(예: 다른 계좌의 다른 운용사 ETF)을 사용자가 골라 분할매수 계획과 묶는다.
// 연결 규칙(purchaseAllocationSummary의 코드 일치)은 그대로 두고, 고른 항목의 기준 티커만 계획의 연결 코드(기준 티커, 없으면 실제 매수 코드)로 바꾼다.
// 실제 보유 ETF(assetTradeTicker)·수량·평균가·금액 기준가(base)·목표·메모는 그대로다. 실제 매수 코드가 없던 항목은 기존 코드를 tradeTicker로 옮기고,
// 실제 매수 코드가 바뀌면 자산 화면 수정 창처럼 직접 시세(tradePrice·tradePriceAt)를 지운다. 새 필드는 만들지 않는다.
// 막는 경우: 계획 코드·실제 보유 코드가 국내 종목 코드·미국 심볼이 아님(자산 화면 수정 창과 같은 검사), 고른 항목이나 함께 묶이는 항목에 다른 분할매수 계획이 있음,
// 같은 ID 항목이 있음, 바꾼 뒤 그 항목의 평가액·손익 통화가 달라짐. 계획 목표는 연결 계좌 목표 합계(linkedAllocationTarget)가 되며 저장 때 syncPurchaseTargets가 맞춘다.
// 플래너 분할매도·재매수가 옛 기준 티커로만 이 항목과 이어져 있었다면(assets-calc.js linkedItems) 연결이 끊긴다고 미리 알린다.
const purchaseLinkCode=it=>String(it?.ticker||"").trim().toUpperCase()||String(it?.tradeTicker||"").trim().toUpperCase();
const purchaseLinkTradable=code=>["국내","해외"].includes(purchaseQuoteKind(code));
function plannerCodeRecords(){
  if(typeof state!=="object"||!state)return [];
  const plans=Array.isArray(state.plans)?state.plans:[],rb=state.rebuy,rebuys=Array.isArray(rb?.items)?rb.items:rb&&typeof rb==="object"?[rb]:[];
  return [...plans.filter(p=>p&&typeof p==="object").map(p=>({code:p.ticker,label:`분할매도 '${String(p.cardName||p.title||p.ticker||"이름 없음")}'`})),
    ...rebuys.filter(r=>r&&typeof r==="object").map(r=>({code:r.ticker,label:`재매수 '${String(r.name||r.ticker||"이름 없음")}'`}))];
}
// 결과 {error, short}(막힘: 창 안내·목록 꼬리표) 또는 {draft, added, lost, before, after, from, undo}.
function purchaseLinkResult(alloc,planIt,cand,quotes){
  const code=purchaseLinkCode(planIt),actual=assetTradeTicker(cand),fail=(short,error=short)=>({error,short});
  if(!code)return fail("계획 코드 없음","계획 종목에 코드가 없습니다.");
  if(!purchaseLinkTradable(code))return fail("계획 코드 미지원","이 계획의 기준 코드는 국내 종목 코드·미국 심볼이 아니라 다른 ETF 계좌를 연결할 수 없습니다.");
  if(!cand||cand===planIt)return fail("항목 없음","연결할 항목을 고르세요.");
  if(cand.buyPlan)return fail("분할매수 계획 있음","분할매수 계획이 있는 항목은 연결할 수 없습니다.");
  if(!actual)return fail("코드 없음","코드가 없는 항목입니다. 자산 배분에서 실제 보유 종목 코드를 먼저 입력하세요.");
  if(!purchaseLinkTradable(actual))return fail("지원하지 않는 코드","실제 보유 코드가 국내 종목 코드·미국 심볼이 아니라 연결할 수 없습니다.");
  const ids=new Map();
  for(const {items=[]} of alloc?.groups||[])for(const it of items)ids.set(it.id,(ids.get(it.id)||0)+1);
  const validId=it=>typeof it.id==="string"&&!!it.id.trim()&&ids.get(it.id)===1;
  const ambiguous=()=>fail("ID 확인 필요","같은 ID이거나 ID가 없는 항목이 있어 연결할 수 없습니다.");
  if(!validId(cand)||!validId(planIt))return ambiguous();
  const draft={...cand};draft.ticker=code;
  if(linkTicker(actual)===linkTicker(code))delete draft.tradeTicker;else if(!String(cand.tradeTicker||"").trim())draft.tradeTicker=actual;
  if(linkTicker(draft.tradeTicker)!==linkTicker(cand.tradeTicker)){delete draft.tradePrice;delete draft.tradePriceAt;}
  const after=JSON.parse(JSON.stringify(alloc)),swap=allocItemById(after,cand.id);
  for(const key of Object.keys(swap))if(!Object.hasOwn(draft,key))delete swap[key];Object.assign(swap,JSON.parse(JSON.stringify(draft)));
  const was=allocationSummary(alloc,quotes),now=allocationSummary(after,quotes),fx=assetFx(quotes,alloc);
  const oldProfit=itemProfit(cand,quotes,fx),newProfit=itemProfit(swap,quotes,fx);
  if(linkTicker(assetTradeTicker(swap))!==linkTicker(actual))return fail("실제 보유 코드 달라짐","실제로 보유한 종목 코드가 바뀌어 연결할 수 없습니다.");
  if(Math.abs((was.items.get(cand.id)?.value||0)-(now.items.get(cand.id)?.value||0))>1e-9||
    oldProfit.currency!==newProfit.currency||oldProfit.profit!==newProfit.profit)
    return fail("평가액 달라짐","기준 티커를 바꾸면 이 항목의 평가액이 달라져 연결할 수 없습니다. 자산 배분에서 실제 매수 ETF 코드를 확인하세요.");
  const before=purchaseAllocationSummary(alloc,quotes,planIt,planIt.buyPlan,was),plan=allocItemById(after,planIt.id),linked=purchaseAllocationSummary(after,quotes,plan,plan.buyPlan,now);
  if(!linked.rows.some(r=>r.it.id===cand.id))return fail("연결 안 됨","연결 코드가 맞지 않아 연결할 수 없습니다.");
  // 기존 연결망을 끊는 쪽과 새로 합쳐지는 쪽을 모두 확인한다.
  const source=purchaseAllocationSummary(alloc,quotes,cand,null,was);
  if([...before.rows,...source.rows,...linked.rows].some(r=>!validId(r.it)))return ambiguous();
  const other=[...source.rows,...linked.rows].find(r=>r.it.id!==planIt.id&&r.it.buyPlan);
  if(other)return fail("다른 계획과 겹침",`'${itemName(other.it)}'의 분할매수 계획과 같은 종목으로 묶여 연결할 수 없습니다.`);
  const known=new Set(before.rows.map(r=>r.it.id)),added=linked.rows.filter(r=>!known.has(r.it.id));
  const affects=(record,list)=>linkedItems(list,record.code).some(r=>r.it.id===cand.id);
  const lost=[],gained=[];
  for(const record of plannerCodeRecords()){
    const previously=affects(record,alloc),next=affects(record,after);
    if(previously&&!next)lost.push(record.label);
    if(!previously&&next)gained.push(record.label);
  }
  const from=String(cand.ticker||"").trim(),had=String(cand.tradeTicker||"").trim();
  const undo=!from?"기준 티커를 비우세요":had?`기준 티커를 원래 값(${from})으로 고치세요`:`기준 티커를 ${from}, 실제 매수 ETF를 빈칸으로 고치세요`;
  return {draft,added,lost,gained,before,after:linked,from:{ticker:from,actual},undo};
}
// 창을 연 뒤 다른 탭·기기의 기록이 오면 제출 때 다시 계산하고, 보여 준 안내와 다르면 저장하지 않고 새 안내를 보인다.
function openPurchaseLink(opened){
  const first=resolveOpenedPurchase(opened);if(!first){alert("동기화에서 분할매수 계획이 바뀌었거나 삭제되었습니다. 다시 열어 주세요.");return;}
  const f=el("purchaseLinkForm"),dialog=el("purchaseLinkDialog"),preview=el("purchaseLinkPreview"),submit=el("purchaseLinkSubmit");
  const status=el("purchaseLinkStatus");
  let shown=null,pending=null;
  const candidates=live=>{
    const linked=new Set(purchaseAllocationSummary(doc.allocation,prices,live.it,live.it.buyPlan).rows.map(r=>r.it.id));
    const rows=purchaseItems().filter(({it})=>!linked.has(it.id)).map(({g,it})=>({g,it,res:purchaseLinkResult(doc.allocation,live.it,it,prices)}));
    const groups=[...new Set([live.g,...rows.map(r=>r.g)])].filter(g=>rows.some(r=>r.g===g));
    return {rows,groups};
  };
  const inspect=()=>{
    doc=assetStore.doc;prices=assetStore.prices;
    const live=resolveOpenedPurchase(opened),picked=live?uniqueItem(f.item.value):null,res=live&&picked?purchaseLinkResult(doc.allocation,live.it,picked.it,prices):null;
    // 문구가 같아도 후보 속성·그룹 또는 정확한 합계가 달라졌다면 다시 확인한다.
    const rows=result=>result.rows.map(({g,it,value})=>[g.id,g.name,it,value]);
    const signature=res&&!res.error?JSON.stringify([live.g.id,live.it,picked.g.id,picked.it,res.draft,res.after.target,res.after.scope,res.after.base,res.lost,res.gained,rows(res.before),rows(res.after)]):null;
    return {live,picked,res,signature};
  };
  const show=()=>{
    const {live,picked,res,signature}=inspect();
    const lines=!live?["동기화에서 분할매수 계획이 바뀌었거나 삭제되었습니다. 창을 닫고 다시 열어 주세요."]:!picked?["연결할 항목을 고르세요."]:res.error?[res.error]:[
      `기준 티커 ${res.from.ticker||"없음"} → ${res.draft.ticker} · 실제 보유 ${res.from.actual} 그대로`,
      res.added.length>1?`함께 연결되는 항목: ${res.added.map(r=>`${r.g.name} ${itemName(r.it)}`).join(", ")}`:"",
      `연결 뒤 전체 계좌 ${res.after.rows.length}개 · 현재 ${pc(res.after.pct)}${res.after.target!==null?` · 목표 ${pc(res.after.target)}${res.after.scope==="item"&&res.after.rows.filter(r=>finite(r.it.target)!==null).length>1?"(연결 계좌 목표 합계)":""}`:" · 목표 없음"}`,
      res.after.assetTarget!==res.before.assetTarget&&live.it.buyPlan?.lines?"목표 비중이 바뀌어 저장할 때 총 매수 금액을 다시 계산합니다.":"",
      ...res.lost.map(label=>`플래너 ${label}은 기준 티커 ${res.from.ticker}로 이 항목과 이어져 있어 연결이 끊깁니다.`),
      ...res.gained.map(label=>`이 항목이 플래너 ${label}에도 연결됩니다.`),
      `되돌리려면 자산 배분에서 이 항목의 ${res.undo}.`].filter(Boolean);
    preview.innerHTML=lines.map(t=>`<p>${escA(t)}</p>`).join("");
    submit.disabled=!!pending||!signature;
    shown=signature;
  };
  const fill=()=>{
    doc=assetStore.doc;prices=assetStore.prices;
    const live=resolveOpenedPurchase(opened);if(!live)return show();
    const {rows,groups}=candidates(live),before=f.item.value,ok=rows.filter(r=>!r.res.error);
    f.item.innerHTML=`<option value="">${ok.length?"항목 선택":"연결할 수 있는 항목 없음"}</option>`+groups.map(g=>`<optgroup label="${escA(g.name)}">${rows.filter(r=>r.g===g).map(r=>
      `<option value="${escA(r.it.id)}"${r.res.error?" disabled":""}>${escA(itemName(r.it))} · ${escA(assetTradeTicker(r.it)||"코드 없음")}${r.res.error?` — ${escA(r.res.short)}`:""}</option>`).join("")}</optgroup>`).join("");
    f.item.value=ok.some(r=>r.it.id===before)?before:"";
    return show();
  };
  f.item.onchange=show;
  const changed=()=>{alert("동기화로 연결 내용이 바뀌었습니다. 바뀐 안내를 확인한 뒤 다시 눌러 주세요.");fill();};
  const cancel=()=>pending?.abort();
  dialog.onbeforetoggle=e=>{if(e.newState==="closed")cancel();};
  dialog.onclose=()=>{if(!dialog.open)cancel();};
  const submitLink=e=>{e.preventDefault();
    if(pending||!dialog.open||!shown)return;
    const reviewed=shown;
    assetStore.absorbLocal();
    if(inspect().signature!==reviewed)return changed();
    const request=new AbortController(), current=()=>!request.signal.aborted&&dialog.open&&f.onsubmit===submitLink;
    pending=request;f.item.disabled=true;submit.disabled=true;
    const allowClose=typeof pageLeave==="object"?pageLeave.allowDraftClose?.(dialog):null;
    const reset=()=>{
      allowClose?.();pending=null;
      if(f.onsubmit===submitLink){f.item.disabled=false;status.textContent="";if(dialog.open)show();}
    };
    const settle=saved=>{
      doc=assetStore.doc;
      if(!current())return false;
      if(!saved){
        if(inspect().signature!==reviewed)changed();
        else alert("연결을 저장하지 못했습니다. 기록과 저장 상태를 확인한 뒤 다시 시도해 주세요.");
        return false;
      }
      viewAction(()=>{dialog.close();render();});return true;
    };
    let saved;
    try{
      saved=assetStore.saveSectionEdit("allocation",()=>{
        const {picked,res,signature}=inspect();
        if(signature!==reviewed)return false;
        const it=picked.it;
        for(const key of Object.keys(it))if(!Object.hasOwn(res.draft,key))delete it[key];
        Object.assign(it,res.draft);return true;
      },current,request.signal,waiting=>{if(current())status.textContent=waiting?"저장 대기 중…":"";});
    }catch{saved=false;}
    if(saved?.then)return saved.then(settle,()=>settle(false)).finally(reset);
    try{return settle(saved);}finally{reset();}
  };
  f.onsubmit=submitLink;
  el("purchaseLinkCancel").onclick=()=>{cancel();dialog.close();};
  f.item.disabled=false;status.textContent="";f.item.value="";fill();dialog.showModal();
}
// 분할매수 화면의 목표·누적 수량·체결가만 버튼 동작 전에 저장한다. 창 안 입력 등 다른 편집은 가로채지 않는다.
function focusedPurchaseEdit(){
  const active=document.activeElement;
  return active&&el("buysView").contains(active)&&["purchaseTarget","purchaseShares","purchaseBuyShares","purchaseExec"].some(key=>active.dataset?.[key]!==undefined)?active:null;
}
// 터치의 합성 click은 pointerup 타이머 뒤에 올 수 있다. blur 저장이 끝나기 전에는
// 누른 동작을 실행하지 않는다. 복제 후에는 같은 카드·행이 있는 새 렌더의 동작만 쓴다.
// 회차표의 버튼은 모두 이 함수로 연결한다. onclick에 바로 붙이면 편집하던 값이 저장되며 버튼이 새로 그려져 누른 동작이 사라질 수 있다.
// 버튼의 동작은 보기 변경으로 알리고, 체결을 저장하는 버튼만 saves를 켠다(viewAction).
function bindPurchaseAccountAction(button,action,{checkbox=false,...options}={}){
  const press=checkbox?button.closest?.("label")||button:button;
  press.onpointerdown=e=>{if(!button.disabled&&e.button===0){purchasePointerDown=options.list?"list":true;if(focusedPurchaseEdit())e.preventDefault();}};
  // 이름을 누르면 브라우저가 체크보다 먼저 초점을 옮겨 고치던 칸을 확정하므로, 거부된 값인지 체크가 알 수 없다. 칸을 고치던 중에는 체크를 직접 누른 것과 같은 순서로 바꾼다.
  if(press!==button)press.onclick=e=>{if(e.target===button||button.disabled||!focusedPurchaseEdit())return;e.preventDefault();button.click();};
  button[checkbox?"onchange":"onclick"]=purchaseAccountAction(button,action,options);
}
// 도달 상자의 [체결]과 [가격 확인]은 누르면 사라지고 다음 회차의 같은 버튼이 그 자리에 온다. 실수로 빠르게 두 번 누른 것이 다음 회차에 닿지 않게,
// 같은 종류의 버튼을 PURCHASE_REPEAT_MS 안에 다시 누르면 버린다. 화면이 바빠 늦게 전해져도 누른 때로 재고, 코드가 부른 것(Enter 확인 등)은 막지 않는다.
const PURCHASE_REPEAT_MS=300;let purchaseTapped=null;
function ignoreRepeatTap(button,kind){
  const run=button.onclick;
  button.onclick=e=>{
    const at=e?.timeStamp,last=purchaseTapped;
    if(Number.isFinite(at)){purchaseTapped={kind,at};if(last?.kind===kind&&at>=last.at&&at-last.at<PURCHASE_REPEAT_MS)return;}
    return run();
  };
}
// 버튼 하나의 동작을 실행하는 함수를 만든다. 클릭이 아닌 길게 누르기도 이 함수로 실행한다(gesture로 구분). 동작을 바로 부르면 고치던 칸에 초점이 남은 채
// 창이 열리고, 창을 닫을 때 초점이 그 칸으로 돌아가 저장한 결과가 화면에 그려지지 않는다(redrawIdle).
// 고치던 바로 그 줄의 버튼은 수량을 저장하면 사라지거나(도달 상자의 [체결]) 표시가 달라진다(체크의 부분 체결). 그때는 새 렌더에서 같은 동작(does)을 하는 버튼으로 이어서 체결한다.
// 체크 해제는 잇지 않는다. 완료 회차의 수량을 줄인 직후 해제했으면 고친 수량(부분 체결)을 지킨다.
// 목록 조작의 대상은 보고 있던 상세 계획이 아니라 누른 행(선택·이름) 또는 목록 자체(닫기·추가·검색·거르기)다.
// 다시 그린 행은 같은 ID·종목이고 양쪽에서 ID가 유일할 때만 잇는다. 현재 화면에서 직접 고른 옛 무ID/중복 행은 기존 객체로 그대로 고른다.
function purchaseListTarget(record){
  return record?{record,id:record.id,ticker:purchaseCardTicker(record),unique:uniqueItem(record.id)?.it===record}:null;
}
function samePurchaseListTarget(target,record){
  if(!target||!record?.buyPlan||record.id!==target.id||purchaseCardTicker(record)!==target.ticker)return false;
  return target.id?target.unique&&uniqueItem(target.id)?.it===record:target.record===record;
}
function purchaseAccountAction(button,action,{read=()=>undefined,row,saves=false,gesture,does,list=false,target=null}={}){
  const owner=purchaseSelection?.record,boundDoc=doc,listTarget=list?purchaseListTarget(target):null,listSession=list?purchaseListSession:null;
  const key=JSON.stringify([button.id||button.getAttribute?.("id"),list?"목록":button.getAttribute?.("class"),button.dataset,row,gesture]);
  const entry={button,action,does,target};
  if(purchaseActions.has(key))purchaseActions.set(key,null);else purchaseActions.set(key,entry);
  return ()=>{
    if(button.disabled)return;
    purchasePointerDown=false;purchaseEditRejected=false;
    const request={list};purchaseActionRequest=request;
    const value=read();
    // 실행하지 않았는데 다시 그리지 않으면(거부된 칸에 초점이 돌아온 경우) 브라우저가 바꾼 체크를 되돌린다.
    const restore=()=>{if(button.type==="checkbox"&&button.isConnected){button.checked=!value;button.indeterminate=button.dataset.purchasePartial!==undefined;}};
    const allowed=()=>purchaseActionRequest===request&&!purchaseEditRejected&&state.tab==="buys"&&(!listSession||listSession===purchaseListSession)&&
      !el("linkDialog")?.open&&!el("purchaseDialog")?.open&&!document.querySelector("dialog[open]");
    const finish=(ok,waited)=>{
      try{
        if(ok===false||!allowed()||waited&&focusedPurchaseEdit()){restore();return false;}
        if(waited||boundDoc!==assetStore.doc){
          doc=assetStore.doc;
          if(!list){
            const live=pickPurchase()?.it;
            if(live!==owner&&(!owner?.id||!live||owner.id!==live.id||purchaseCardTicker(owner)!==purchaseCardTicker(live)||uniqueItem(owner.id)?.it!==live))return false;
          }
          render();
          const next=purchaseActions.has(key)||!does||!value?purchaseActions.get(key):[...purchaseActions.values()].find(other=>other?.does===does);
          if(!next||next.button.disabled||list&&purchaseActionRequest!==request||listTarget&&!samePurchaseListTarget(listTarget,next.target))return false;
          return trackPurchaseSave(viewAction(()=>next.action(value),saves));
        }
        // 저장할 것이 없는 편집(20 → 20.0)은 기다리지 않고 바로 다시 그린다. 같은 버튼이 새로 그려졌으면 그 버튼의 동작을 쓴다.
        const next=purchaseActions.get(key)||entry;
        if(list){
          if(next!==entry){if(listTarget&&!samePurchaseListTarget(listTarget,next.target))return false;}
          else if(button.isConnected===false||listTarget&&(!findItemByRef(target)||!target.buyPlan||target.id!==listTarget.id||purchaseCardTicker(target)!==listTarget.ticker||listTarget.unique&&uniqueItem(target.id)?.it!==target))return false;
        }
        return trackPurchaseSave(viewAction(()=>next.action(value),saves));
      }finally{
        if(purchaseActionRequest===request)purchaseActionRequest=null;
        if(redrawLater)redrawIdle();
      }
    };
    const edit=focusedPurchaseEdit(),refused=inputRefused(edit);
    edit?.blur();
    if(refused)rejectPurchaseEdit(); // 거부된 글자는 change가 나지 않을 수 있어 여기서도 거부한다
    const pending=purchasePendingSave;
    return pending?pending.then(ok=>finish(ok,true),()=>finish(false,true)):finish(undefined,false);
  };
}
// 가로 이동·핀치가 시작될 때 편집을 확정한다. 손가락을 떼기 전에는 플롯 DOM을 교체하지 않는다.
function startPurchaseChartInteraction(){
  const blocked=()=>el("linkDialog")?.open||el("purchaseDialog")?.open;
  if(blocked())return null;
  const finish=()=>{purchaseChartDragging=false;if(redrawLater)redrawIdle();};
  purchaseChartDragging=true;purchaseEditRejected=false;
  focusedPurchaseEdit()?.blur();
  if(purchaseEditRejected||blocked()){finish();return null;}
  return finish;
}
function bindPurchaseAccounts(it){
  bindPurchaseAccountAction(el("purchaseAccountAdd"),()=>openPurchaseAccount(it));
  bindPurchaseAccountAction(el("purchaseAccountDeleteToggle"),()=>{
    purchaseAccountDeletingId=purchaseAccountDeletingId===it.id?null:it.id;sortingPurchaseAccounts.delete(it.id);
    render();
    el("purchaseAccountDeleteToggle")?.focus({preventScroll:true});
  });
  all("[data-purchase-target]").forEach(x=>{
    const openedStamp=purchaseTargetStamp(it);
    const placeholder=()=>x.placeholder||x.getAttribute?.("placeholder")||"";
    x.oninput=()=>{if(x.parentNode?.dataset)x.parentNode.dataset.value=x.value||placeholder();};
    bindPurchaseInput(x,()=>{
      const value=x.value.trim(),n=Number(value);
      if(x.validity&&!x.validity.valid||value!==""&&(!Number.isFinite(n)||n<0||n>100)){alert("목표 비중은 0~100 사이로 입력하세요.");return;}
      return value;
    },value=>{
      doc=assetStore.doc;
      const original=findItemByRef(it),current=original||uniqueItem(x.dataset.purchaseTarget),n=Number(value);
      // 회차 체결로 문서가 복제돼도 대상 계획과 목표 계좌가 그대로면 같은 입력이다.
      if(!current?.it?.buyPlan||!original&&purchaseTargetStamp(current.it)!==openedStamp){
        alert("편집 중 목표 비중이나 계획이 변경되었습니다. 새 기록을 확인한 뒤 다시 입력해 주세요.");
        return rejectPurchaseEdit();
      }
      if(!original)refreshPurchaseHandoff(x);
      const {own,holder}=targetEditorState(current.it);if(!holder){rejectPurchaseEdit();return;}
      if(value===""&&!own.length||value!==""&&own.length===1&&finite(holder.it.target)===n){redrawIdle();return;}
      if(own.length>1){
        const split=own.map(r=>`${itemName(r.it)} ${pc(finite(r.it.target))}`).join(", ");
        const splitGroups=new Set([...own,holder].map(r=>`${r.g.id}\u0000${r.it.section||""}`)).size>1;
        const prompt=value===""?`연결된 계좌 ${own.length}개(${split})에 들어 있는 목표 비중을 모두 비울까요?`
          :`계좌 ${own.length}개에 나뉜 목표 비중(${split})을 '${itemName(holder.it)}' 한 계좌(${pc(n)})로 합치고 나머지 계좌의 목표 입력은 비울까요?${splitGroups?"\n자산 배분의 그룹·소분류 목표 합계도 이 계좌 쪽으로 모입니다.":""}`;
        if(!confirm(prompt)){rejectPurchaseEdit();return;}
      }
      if(value===""){for(const r of own)delete r.it.target;}
      else{holder.it.target=n;for(const r of own)if(r.it!==holder.it)delete r.it.target;}
      const saved=saveSection("allocation");
      if(saved===false)return rejectPurchaseEdit();
      redrawIdle();return saved;
    });
    x.onkeydown=e=>{
      if(e.key==="Enter"){e.preventDefault();x.blur?.();}
      if(e.key==="Escape"){
        e.preventDefault();
        const current=findItemByRef(it),saved=current?targetEditorState(current.it).value:"";
        x.dataset.escaping="1";x.value=saved;
        if(x.parentNode?.dataset)x.parentNode.dataset.value=saved||placeholder();
        x.blur?.();delete x.dataset.escaping;
      }
    };
  });
  const ordered=targetsOf(it);
  all("[data-purchase-account-delete]").forEach((b,idx)=>bindPurchaseAccountAction(b,()=>{
    const row=ordered[idx],found=(row&&row.it.id===b.dataset.purchaseAccountDelete?findItemByRef(row.it):null)||uniqueItem(b.dataset.purchaseAccountDelete);if(!found)return;
    assetStore.absorbLocal?.();doc=assetStore.doc;
    if(!findItemByRef(found.it)){warnDuplicatePurchaseTrade();return render();}
    const a=doc.allocation,removed=new Set([found.it]),keep=allocLink.keepBuyPlans(a,removed,true);
    if(keep.blocked){warnDuplicatePurchaseTrade();return;}
    const goals=allocLink.keepTargets(a,removed,keep.moved,true);
    const notes=[keep.moved.length?"분할매수 계획과 체결 기록은 같은 종목의 남은 계좌로 옮깁니다.":keep.lost.length?"연결할 계좌가 없어 분할매수 계획도 삭제됩니다.":"",goals.length?"목표 비중은 같은 그룹·소분류의 남은 계좌로 옮깁니다.":finite(found.it.target)!==null?"이 계좌의 목표 비중도 삭제됩니다.":""].filter(Boolean);
    if(!confirm(`'${found.it.name}' 계좌 항목과 현재 보유량을 자산 배분에서도 삭제할까요?\n${notes.join("\n")}`))return;
    assetStore.absorbLocal?.();doc=assetStore.doc;if(doc.allocation!==a){warnDuplicatePurchaseTrade();return render();}
    const result=allocLink.keepBuyPlans(a,removed);if(result.blocked){warnDuplicatePurchaseTrade();return;}
    allocLink.keepTargets(a,removed,result.moved);
    if(purchaseSelection?.record===found.it||selectedPurchaseId===found.it.id){if(result.moved[0]?.to)selectPurchaseRecord(result.moved[0].to,true);else selectPurchaseRecord(null,false);}
    const movedTo=result.moved[0]?.to.id;
    if(openPurchaseAccounts.delete(found.it.id)&&movedTo)openPurchaseAccounts.add(movedTo);
    const trackMove=typeof uiFolds==="object"&&found.it.id&&(movedTo||result.lost.length);
    const foldKinds=["accounts","completed"];
    const moveBefore=trackMove&&foldKinds.map(kind=>uiFolds.get(purchaseFoldKey(kind,found.it.id),undefined));
    if(trackMove)purchaseFoldMovePending++;
    // 대표 계좌(계획을 둔 계좌)를 지우면 삭제 모드는 끝낸다(기존 규칙). 지운 계좌 id의 화면 상태는 남기지 않는다.
    if(purchaseAccountDeletingId===found.it.id)purchaseAccountDeletingId=null;sortingPurchaseAccounts.delete(found.it.id);editingPurchaseMemos.delete(found.it.id);purchaseMemoDrafts.delete(found.it.id);
    found.g.items=found.g.items.filter(x=>x!==found.it);
    const finish=saved=>{
      if(!trackMove)return;
      purchaseFoldMovePending--;
      doc=assetStore.doc;
      if(saved===false||assetStore.localSaveFailed||uniqueItem(found.it.id)?.it.buyPlan)return;
      if(movedTo&&!uniqueItem(movedTo)?.it.buyPlan)return;
      foldKinds.forEach((kind,index)=>{
        const source=purchaseFoldKey(kind,found.it.id);
        if(movedTo)uiFolds.move(source,purchaseFoldKey(kind,movedTo),moveBefore[index]);else uiFolds.remove(source);
      });
      viewAction(render);
    };
    let saved;
    try{saved=saveSection("allocation");}catch(error){finish(false);throw error;}
    if(saved?.then)saved.then(finish,()=>finish(false));else finish(saved);
    render();
    if(purchaseAccountDeletingId&&purchaseAccountDeletingId===(purchaseSelection?.record?.id||selectedPurchaseId))el("purchaseAccountDeleteToggle")?.focus({preventScroll:true});
  }));
}
// 순서는 사용자가 화살표를 누를 때만 저장한다. 자산 배열·다른 계획·완료/부분 체결 회차는 그대로 두고 다음 매수 대상만 바꾼다.
function bindPurchasePriority(it){
  all("[data-purchase-priority]").forEach(b=>bindPurchaseAccountAction(b,()=>{
    const found=findItemByRef(it),direction=Number(b.dataset.purchaseDirection);if(!found?.it.buyPlan||![-1,1].includes(direction))return;
    const ids=targetsOf(found.it).map(r=>r.it.id);if(new Set(ids).size!==ids.length)return;
    const at=ids.indexOf(b.dataset.purchasePriority),next=at+direction;if(at<0||next<0||next>=ids.length)return;
    [ids[at],ids[next]]=[ids[next],ids[at]];found.it.buyPlan.buyPriority=ids;saveSection("allocation");render();
    const buttons=[...all("[data-purchase-priority]")].filter(x=>x.dataset.purchasePriority===b.dataset.purchasePriority);
    (buttons.find(x=>!x.disabled&&x.dataset.purchaseDirection===b.dataset.purchaseDirection)||buttons.find(x=>!x.disabled))?.focus({preventScroll:true});
  }));
}
// 옛 기록에는 반영 대상 id를 자동 추가하지 않는다. 첫 체결의 tradeTargetId 또는 allocation.trades의 항목으로 반영 계좌를 읽는다.
function recordedTarget(it,b,key){
  const entries=doc.allocation?.trades?.[key]?.items||[],targetId=b?.tradeTargetId||(entries.length===1?entries[0].id:null);
  const found=targetId?uniqueItem(targetId):null;
  return {targetId,found,tradeItem:{...(found?.it||it),...(b?.tradeTicker?{tradeTicker:b.tradeTicker}:{})}};
}
const noteCount=v=>`${String(v||"").length.toLocaleString("ko-KR")} / 4,000자`;
const memoPanel=it=>`<section class="card panel memo"><div class="memo-head"><h2>메모</h2><span id="purchaseMemoCount" class="memo-count">${noteCount(it.buyPlan.note)}</span><button class="btn mini" id="savePurchaseNote" type="button">저장</button></div><textarea id="purchaseMemo" maxlength="4000" rows="3" aria-label="분할매수 메모">${escA(it.buyPlan.note||"")}</textarea></section>`;
// 카드 이름은 계획에만 저장한다. 분할매도와 같은 이름 창·PC 연필·터치 길게 누르기를 사용하며 빈 이름은 필드를 지운다.
function openPurchaseName(target){
  doc=assetStore.doc;
  const found=target&&typeof target==="object"?findItemByRef(target):uniqueItem(target);if(!found?.it.buyPlan||typeof openNameDialog!=="function")return;
  const opened={record:found.it,id:typeof found.it.id==="string"&&found.it.id?found.it.id:null,raw:JSON.stringify(found.it)};
  openNameDialog(found.it.id,{name:leadName(found.it),cardName:found.it.buyPlan.cardName,onSave:value=>{
    const current=resolveOpenedPurchase(opened);
    if(!current?.it.buyPlan){if(typeof alert==="function")alert("동기화에서 분할매수 계획이 바뀌었거나 삭제되어 이름을 바꾸지 않았습니다. 창을 닫고 다시 열어 주세요.");return;}
    const plan=current.it.buyPlan;if(String(plan.cardName||"").trim()===value)return;
    setText(plan,"cardName",value);viewAction(()=>{saveSection("allocation");render();});
  }});
}
// ---------- 분할매수 ----------
// 계획은 종목 안에 두므로 이름·목표 변경과 그룹 이동이 그대로 연결된다. 창에서 고치는 동안은 복사본만 바꾸고 저장할 때 반영한다.
// 이동평균선 돌파(lines)·매수대기(wait)와 기존 직접 입력(stages). 새 계획은 돌파·대기만 선택하고 기존 회차 기록은 유지한다.
const purchaseMode = plan => plan?.wait?"wait":plan?.lines?"lines":Array.isArray(plan?.stages)?"manual":"lines";
// 목록 선택은 화면에만 유지한다. 알림·계획 저장도 같은 종목 id를 선택하며 자산·동기화 기록에는 필드를 추가하지 않는다.
let purchaseSelection=null; // 현재 페이지의 분할매수 카드와 방문 근거. 자산·동기화 기록에는 필드를 추가하지 않는다.
const purchaseById=(plans,id)=>{if(typeof id!=="string"||!id)return null;const matches=plans.filter(({it})=>it.id===id);return matches.length===1?matches[0]:null;};
const purchaseCardTicker=it=>linkTicker(it?.ticker);
const purchaseCardMatches=(plans,record)=>{
  const ticker=purchaseCardTicker(record);
  if(!record?.id&&!ticker)return [];
  return plans.filter(({it})=>purchaseCardTicker(it)===ticker&&(!record.id?!it.id:it.id===record.id));
};
function rememberPurchaseCard(plans,entry,confirmed){
  const record=entry?.it||null;
  purchaseSelection=record?{record,confirmed,savedId:selectedPurchaseId,unique:purchaseCardMatches(plans,record).length===1}
    :selectedPurchaseId?{record:null,confirmed:false,savedId:selectedPurchaseId,unique:false}:null;
  return entry||null;
}
function selectPurchaseRecord(record,confirmed=true){
  doc=assetStore.doc;
  const plans=purchaseItems().filter(({it})=>it.buyPlan);
  const entry=plans.find(({it})=>it===record)||null;
  selectedPurchaseId=entry?.it.id&&purchaseById(plans,entry.it.id)===entry?entry.it.id:null;
  rememberPurchaseCard(plans,entry,confirmed);
}
function selectPurchase(id){
  doc=assetStore.doc;
  const plans=purchaseItems().filter(({it})=>it.buyPlan);
  const entry=purchaseById(plans,id);
  if(entry){selectPurchaseRecord(entry.it,true);return;}
  selectedPurchaseId=typeof id==="string"&&id?id:null;
  purchaseSelection=null;
}
function pickPurchase(plans=purchaseItems().filter(({it})=>it.buyPlan)){
  if(purchaseSelection&&purchaseSelection.savedId===selectedPurchaseId){
    const {record,confirmed,unique}=purchaseSelection;
    if(record){
      const same=plans.find(({it})=>it===record);
      if(same)return rememberPurchaseCard(plans,same,confirmed);
      const matches=unique?purchaseCardMatches(plans,record):[];
      const replacement=matches.length===1?matches[0]:null;
      if(replacement&&(record.id||JSON.stringify(replacement.it)===JSON.stringify(record))){
        return rememberPurchaseCard(plans,replacement,confirmed);
      }
      // 선택했던 계획이 사라지거나 교체·중복되면 다른 카드에 확인된 방문을 넘기지 않고 미확인 표시로만 전환한다.
      return rememberPurchaseCard(plans,plans[0]||null,false);
    }
    return null;
  }
  const entry=selectedPurchaseId?purchaseById(plans,selectedPurchaseId):plans[0]||null;
  return rememberPurchaseCard(plans,entry,!!selectedPurchaseId||plans.length===1);
}
// 분할매도와 같은 제목·시세·자산 배분 순서. 자산 배분 줄은 연결된 전체 계좌 합계 비중(아래 보유 목록 요약과 같은 값)이라 꼬리표·계좌 글자 없이 쓰고, 목표 도달·까지·초과 글자는 분할매도·재매수 줄(alloc-link.js line)과 같다. 계획 선택·화면 표시로 저장 필드를 만들지 않는다. 목표 출처 표시는 alloc-link.js 줄과 같다(옛 계획 목표만 '계획 목표').
const TARGET_SCOPE={section:" (소분류)",plan:" (계획 목표)"};
const SUMMARY_TARGET_SCOPE={section:"소분류 목표",plan:"계획 목표"};
const targetSum=list=>Math.round(list.reduce((n,v)=>n+v,0)*1e8)/1e8;
// 목표를 누르면 같은 자리에서 곧바로 목표 [  ] % 인라인 입력칸과 1줄 안내가 열린다(추가·완료 버튼 없음).
// 한 계좌에만 목표가 있으면 그 항목(holder)을 수정하고, 비어 있으면 계획 항목(it)에 저장한다. 이미 두 계좌 이상에 나뉜 기존 기록은 합계를 표시하며 수정·비우기 전에 확인 후 holder 한 곳에 합치고 나머지 target을 지운다. 소분류·옛 목표를 임의로 바꾸지 않는다.
function targetEditorState(it,s=allocationSummary(doc.allocation,prices)){
  const rows=targetsOf(it,it?.buyPlan,s),own=rows.filter(r=>finite(r.it.target)!==null);
  const planRow=rows.find(r=>r.it===it)||findItem(it?.id)||rows[0];
  const holder=own.find(r=>r.it===it)||own[0]||planRow;
  const value=own.length?String(targetSum(own.map(r=>finite(r.it.target)))):"";
  return {rows,own,holder,value};
}
// 체결값(수량·체결가 등)은 목표 편집의 근거가 아니다. 목표 출처·계좌와 계획 설정만 대조한다.
function purchaseTargetStamp(it){
  const {rows,holder}=targetEditorState(it),{buys,stages,...settings}=it.buyPlan;
  const account=({g,it})=>[g.id,it.id,it.ticker,it.tradeTicker,it.section,it.name,it.target];
  return JSON.stringify([it.id,it.ticker,it.tradeTicker,settings,stages?.map(s=>[s.id,s.price,s.amount]),
    rows.map(account),holder&&account(holder)]);
}
function purchaseTargetInline(it,s,target,scope,weight=""){
  const {rows,own,holder,value}=targetEditorState(it,s),display=target!==null?`목표 ${pc(target)}${TARGET_SCOPE[scope]||""}`:"목표 미입력";
  const displayHtml=`${weight}<span class="target-display">${display}</span>`;
  if(!holder)return {control:weight?displayHtml:display,hint:""};
  const holderName=itemName(holder.it),itemTitle=stockNames.titleParts(holderName).main||holderName;
  const aria=rows.length>1?`${itemTitle} 전체 목표 비중 (%)`:`${holderName} 목표 비중 (%)`;
  const scopeLabel={section:"소분류",plan:"계획"}[scope];
  const placeholder=!own.length&&target!==null&&scopeLabel?`${scopeLabel} ${pc(target).replace(/%$/,"")}`:"0~100";
  const hintText=own.length>1?`0~100% · 계좌 ${own.length}개 합계(수정 시 통합 확인) · 바깥 탭·Enter 저장`
    :scope==="plan"?"0~100% · 비우면 기존 계획 목표 유지 · 바깥 탭·Enter 저장"
    :scope==="section"?"0~100% · 비우면 표시된 소분류 목표 유지 · 바깥 탭·Enter 저장"
    :"0~100% · 비우면 종목 목표 비움 · 바깥 탭·Enter 저장";
  return {
    control:`<label class="purchase-target-inline" title="목표 비중 수정">${displayHtml}<span class="target-editor"><span class="purchase-target-size" data-value="${escA(value||placeholder)}"><input type="number" min="0" max="100" step="any" inputmode="decimal" enterkeyhint="done" data-purchase-target="${escA(it.id)}" value="${escA(value)}" placeholder="${escA(placeholder)}" aria-label="${escA(aria)}" aria-describedby="purchaseTargetHint"></span></span></label>`,
    hint:`<small class="purchase-target-hint" id="purchaseTargetHint">${hintText}</small>`
  };
}
// 제목의 목표 줄·안내·경고 조각. 제목(매수대기)과 요약 카드(돌파·직접 입력)가 같은 값을 쓴다.
function purchaseTargetParts({g,it},s,entry=quoteOf(it),showSummaryWeight=false){
  const {pct,target,gap,scope,base}=purchaseAllocationSummary(doc.allocation,prices,it,it.buyPlan,s);
  const name=planTitleName(it,s),head=stockNames.titleParts(name); // 카드 이름이 있으면 계획 이름으로, 없으면 매수 반영 대상 종목 이름. 이름 끝 괄호는 제목 꼬리표로(규칙은 stock-names.js titleParts)
  const twin=linkedPlans(it,s).filter(r=>r.it!==it); // 새 계획 창이 막기 전에 만든 같은 종목의 중복 계획은 합치지 않고 알리기만 한다.
  const weight=showSummaryWeight?`<span class="bp-weight">${fixed1.format(pct)}% / ${pc(target)}</span>`:"";
  const weightScope=showSummaryWeight?SUMMARY_TARGET_SCOPE[scope]:"";
  const {control,hint}=purchaseTargetInline(it,s,target,scope,weight);
  const gapText=target===null?"":gap===null?"":Math.abs(gap)<.5?" · 목표 도달":gap>0?` · 목표까지 ${man(gap)}`:` · 목표 초과 ${man(-gap)}`;
  const targetText=target!==null?` / ${control}${gapText}`:` · ${control}`;
  const warnings=`${entry?priceWarning(entry,escA(it.ticker||it.name)):""}${twin.length?`<div class="warning">같은 종목의 다른 계좌 줄(${twin.map(r=>escA(r.it.name)).join(", ")})에도 분할매수 계획이 있어 예산과 알림이 겹칩니다. 하나만 남기고 삭제하세요.</div>`:""}`;
  return {pct,target,gap,base,name,head,control,hint,gapText,targetText,warnings,weightScope};
}
function purchaseHeading({g,it},s,quote,entry=quoteOf(it)){
  const {pct,name,head,hint,targetText,warnings}=purchaseTargetParts({g,it},s,entry);
  return `<div class="heading plan-heading"><div><div class="eyebrow">${escA(it.ticker||g.name)}${entry?` · ${priceStamp(entry)}`:""}</div><div class="title-row"><h1>${purchaseTitleButton(head)}</h1><button class="btn icon-btn" type="button" data-purchase-edit="${escA(it.id)}" aria-label="${escA(name)} 분할매수 계획 수정" title="계획 수정">${PEN}</button></div>${quote}${goldNote(it)}<p class="alloc-link" title="자산 배분 · 연결된 전체 계좌 합계 비중"><span>현재 ${pc(pct)}${targetText}</span></p>${hint}</div></div>${warnings}`;
}
// 매수대기 진행 카드: 돌파 계획의 진행 카드(statusCard)와 같은 띠·양 끝·가운데 구성. 띠는 왼쪽이 낮은 가격인 가격 축으로, 대기 중엔 왼쪽 선(○)·오른쪽 현재가(●)이고 띠의 화살표(‹)가 선 쪽(하락)을 가리킨다.
// 현재가가 선 이하로 내려오면 현재가가 선 왼쪽으로 넘어가고 양 끝 가격도 자리를 바꾼다(대기 파랑·도달 주황·시세 대기 회색).
// 가운데 %(시세 대기면 생략)는 대기 중이면 선까지 남은 하락(선 ÷ 현재가 − 1, 돌파 계획의 '다음 회차까지'와 같은 기준), 도달 뒤에는 선 대비 현재가(현재가 ÷ 선 − 1). 계산 요약 카드 없이 메모만 두고, 시세 대기·종목 코드 안내는 카드 아래쪽, 알림 스위치는 맨 아래 줄. 화면 표시만 하며 기록에 필드를 만들지 않는다.
function waitCard({g,it},s,notes){
  const plan=it.buyPlan, entry=waitEntry(it), info=purchaseWaitInfo(plan,entry), cur=planCurrency(plan,it), pt=v=>v?priceText(v,cur):"—", id=escA(it.id);
  const line=escA(movingLineText(info.line)||"기준선 미입력"), ready=info.gapPct!==null, gap=!ready?null:info.reached?info.gapPct:(info.price/info.current-1)*100;
  const status=!ready?"시세 대기":info.reached?"기준선 도달":"매수대기", tone=!ready?"wait":info.reached?"due":"next";
  const alertable=purchaseAlertable(it);
  const gapText=ready?`${gap>0?"+":""}${pc(gap)}`:"", caption=info.reached?`${line} ${info.gapPct<0?"아래":"도달"}`:`${line}까지 하락`;
  const end=(price,name,cls="")=>`<div class="buy-track-end${cls}"><b>${price}</b><small>${name}</small></div>`, low=info.reached?end(pt(info.current),"현재가"):end(pt(info.price),line), high=info.reached?end(pt(info.price),line," r"):end(pt(info.current),"현재가"," r");
  const card=`<section class="card buy-track buy-wait" aria-label="매수대기 진행"><div class="buy-wait-track ${tone}${info.reached?" crossed":""}" role="img" aria-label="${line} ${pt(info.price)} · 현재 ${pt(info.current)}${ready?` · ${caption} ${gapText}`:""}"><i></i></div><div class="buy-track-row">${low}<div class="buy-track-main"><div class="buy-track-chips"><span class="buy-track-chip${{due:" warn",wait:" muted"}[tone]||""}">${status}</span></div>${ready?`<div class="buy-track-count ${tone}"><b>${gapText}</b></div><small>${caption}</small>`:""}</div>${high}</div>${purchaseNoteButtons(it,notes)}${alertable?`<div class="buy-wait-alert">${purchaseCardSwitch(it,true)}</div>`:""}</section>`;
  return `<div data-purchase-item="${id}">${purchaseHeading({g,it},s,tradeQuoteLine({now:info.current?pt(info.current):"",state:"매수대기",round:`${line}까지 기다립니다.`}),entry)}${linkedHoldings({g,it},s)}
    ${card}
    <div class="control-grid">${memoPanel(it)}</div><p class="footnote">현재가가 ${escA(movingLineText(info.line)||"선택한 이동평균선")} 이하가 되면 알림을 받고 매수를 결정합니다. 같은 조건에 머무는 동안에는 알림을 반복하지 않으며, 대기만으로 보유량은 바뀌지 않습니다.</p></div>`;
}
// ---------- 분할매수 요약·곡선(이동평균선 돌파·직접 입력) ----------
// 매수대기 계획은 제목·연결 보유·대기 카드를 그대로 쓴다. 여기 화면은 표시만 하며 저장 기록에 필드를 만들지 않는다.
const bpSign=v=>v>0?"+":v<0?"−":"",bpRound1=v=>v===null?null:Math.sign(v)*Math.round(Math.abs(v)*10)/10||0; // 소수 첫째 자리로 보이는 값은 그 반올림 값으로 부호·색을 정한다(−0% 방지)
const bpShort=t=>String(t||"").replace(/(\d+)(일|주|월)선$/,"$1$2"); // x축 글자: 25일선 → 25일(시선·직접 이름은 그대로)
// 목록과 요약 카드의 목표 판정은 표시용 반올림이 아니라 비중 환산 오차만 허용한다.
function purchaseWeightComparison({pct,target,gap,base}){
  if(gap===null||!Number.isFinite(target)||!Number.isFinite(pct)||!(base>0))return null;
  const excess=pct-target,atTarget=Math.abs(excess)<=1e-12*Math.max(Math.abs(pct),Math.abs(target));
  return {excess,atTarget,over:excess>0&&!atTarget};
}
// 실제 초과는 로즈, 90%부터는 민트. 목표 0%는 보유가 있을 때만 트랙을 채운다.
// 매수대기 제목 줄의 0.5만원 도달 범위는 유지한다. 요약 카드에서 미달액이 0만원으로 반올림되면 0.1만원 미만으로 표시한다.
function purchaseWeightStatus(holding){
  const comparison=purchaseWeightComparison(holding);
  if(!comparison)return {tone:"",progress:0,text:""};
  const {excess,atTarget,over}=comparison,{pct,target,gap}=holding;
  const progress=target>0?(atTarget?100:Math.max(0,Math.min(pct/target*100,100))):over?100:0;
  const tone=over?" weight-over":(progress>=90-1e-9||atTarget)?" weight-near":"";
  const text=atTarget?"목표 도달"
    :over?(excess<.05?"목표 0.1% 미만 초과":`목표 +${fixed1.format(excess)}% 초과`)
    :`목표까지 <b>${gap<.05?"0.1만원 미만":man(gap)}</b>`;
  return {tone,progress,text};
}
// 메모 한 줄(계좌 · 설정 펼침 안): 첫 줄만 '메모: …'로 보이고 [편집 ›]을 누르면 그 자리에서 입력칸이 열린다(열림은 화면 상태).
// 입력칸·글자 수·저장 버튼은 기존 id(purchaseMemo·purchaseMemoCount·savePurchaseNote)를 그대로 써서 기존 저장(setText note)을 탄다.
// 모바일(700px 이하)에서는 저장된 계획 목록을 따로 두지 않고 종목 이름 안으로 넣는다: 이름(▾)을 누르면 아래에서 계획 목록 창(purchasePlanSheet)이 올라온다.
// PC에서는 옆 목록이 늘 보이므로 이름은 그 목록의 선택된 계획으로 초점을 옮긴다.
const purchaseTitleButton=(head)=>`<button class="bp-title-btn" type="button" id="purchasePlansToggle" data-purchase-plans aria-expanded="${purchasePlansOpen}" aria-controls="purchasePlans"><span class="bp-title-text">${escA(head.main)}${head.tag?` <span class="title-tag">${escA(head.tag)}</span>`:""}</span><span class="bp-dd" aria-hidden="true">▾</span></button>`;
const clearPurchaseMemoEdit=id=>{editingPurchaseMemos.delete(id);purchaseMemoDrafts.delete(id);}; // 인라인 메모 편집 상태·초안 정리(계획 삭제·계획 창 저장)
// 계획 삭제: 그 종목의 화면 상태(메모 편집·초안, 계좌 펼침·순서 바꾸기·삭제 모드, 완료 회차 펼침)를 모두 지워 같은 종목의 새 계획이 기본 상태로 시작하게 한다.
const clearPurchaseScreen=id=>{clearPurchaseMemoEdit(id);purchaseCurvePick.delete(id);openPurchaseAccounts.delete(id);sortingPurchaseAccounts.delete(id);openCompletedPurchases.delete(id);if(typeof uiFolds==="object")for(const kind of ["accounts","completed"])uiFolds.remove(purchaseFoldKey(kind,id));if(purchaseAccountDeletingId===id)purchaseAccountDeletingId=null;};
function purchaseMemoLine(it){
  const note=String(it.buyPlan.note||""),editing=editingPurchaseMemos.has(it.id),first=note.split(/\r?\n/).find(t=>t.trim())||"";
  const text=editing&&purchaseMemoDrafts.has(it.id)?purchaseMemoDrafts.get(it.id):note; // 편집 중 다시 그려도(다른 입력의 blur 저장 등) 작성 중 메모를 잃지 않는다
  return `<div class="bp-memo"${editing?" hidden":""}><span class="bp-memo-text${first?"":" is-empty"}">${first?`메모: ${escA(first)}`:"메모 없음"}</span><button class="btn bp-memo-edit" type="button" id="purchaseMemoEdit" data-purchase-memo="${escA(it.id)}" aria-expanded="${editing}" aria-controls="purchaseMemoEditor">편집 ›</button></div><div class="bp-memo-editor" id="purchaseMemoEditor"${editing?"":" hidden"}><textarea id="purchaseMemo" maxlength="4000" rows="3" aria-label="분할매수 메모">${escA(text)}</textarea><div class="bp-memo-foot"><span id="purchaseMemoCount" class="memo-count">${noteCount(text)}</span><button class="btn bp-pill" type="button" id="purchaseMemoCancel">취소</button><button class="btn bp-pill accent" id="savePurchaseNote" type="button">저장</button></div></div>`;
}
// 계좌 상자(음각): 맨 윗줄은 연결 계좌 평가액(현재 비중은 같은 카드의 비중 알약에만)과 합산 손익(alloc-link.js holdingsProfit, 한 줄에 들도록 손익률은 소수 첫째 자리)·(펼침 때) [⇅]. 상자를 누르면 펼친다(라벨·펼침 표시 없이 금액만 한 줄).
// 펼치면 계좌마다 왼쪽에 종목 이름·계좌 꼬리표와 '수량 · 평가액', 오른쪽에 손익 금액·손익률(alloc-link.js holdingProfit)을 둔다.
// [⇅] 순서 바꾸기 모드에서는 손익 자리에 우선순위 화살표(평소에는 hidden으로 숨김), 삭제 모드에서는 삭제 버튼이 온다. 펼침·순서 바꾸기 모드는 화면 상태로만 둔다.
// 화살표·계좌 추가·삭제·계획 수정은 기존 data 속성과 id를 그대로 써서 기존 동작(bindPurchasePriority·bindPurchaseAccounts)을 탄다.
function purchaseAccountBox(it,s,ordered,sum){
  const id=escA(it.id),canAdd=canAddPurchaseAccount(it),infos=new Map(ordered.map(r=>[r.it.id,allocationHoldingInfo(r.it,s)])),total=allocationHoldingTotal(infos.values(),s);
  const deleteMode=purchaseAccountDeletingId===it.id,sortMode=!deleteMode&&sortingPurchaseAccounts.has(it.id),open=deleteMode||purchaseFoldOpen("accounts",it.id,openPurchaseAccounts);
  const parts=r=>stockNames.titleParts(r.it.name),qty=r=>infos.get(r.it.id).quantityText.replace(/^보유 /,"");
  const sumRate=bpRound1(sum?.rate??null),sumTone=sumRate>0?"profit-gain":sumRate<0?"profit-loss":""; // 금액은 alloc-link가 0.1만원으로 반올림한 값
  const profitTip=escA(sum?.tip);
  const top=ordered.length?`<span class="bp-acc-value"><b>${total.valueText}</b></span>${sum?`<span class="bp-acc-sum-r"><span class="bp-acc-sum-pl ${sum.amountTone}" title="${profitTip}">${sum.amountText}</span><small class="${sumTone}">(${sumRate===null?"—":`${bpSign(sumRate)}${nf1.format(Math.abs(sumRate))}%`})</small></span>`:""}`:"<b>연결된 계좌 없음</b>";
  const profitOf=p=>{if(!p)return "";
    return `<div class="bp-acc-pl">${p.amountText?`<b class="${p.amountTone}">${p.amountText}</b>`:`<b class="bp-muted">${p.status}</b>`}${p.rateText?`<small class="${p.rateTone}">${p.rateText}</small>`:""}</div>`;};
  const rows=ordered.map((r,j)=>{
    const t=parts(r),info=infos.get(r.it.id),who=`${escA(r.g.name)} ${escA(r.it.name)}`,p=allocLink.holdingProfit(r.it,s.fx);
    const pending=info.pending&&!(!deleteMode&&!sortMode&&p&&!p.amountText&&p.status===info.pending)?info.pending:""; // 오른쪽 손익 자리에 같은 대기 문구가 보이면 왼쪽에서는 뺀다
    const right=deleteMode?`<div class="bp-acc-ctrl"><button class="btn bp-acc-del" type="button" data-purchase-account-delete="${escA(r.it.id)}" aria-label="${who} 계좌 삭제">삭제</button></div>`
      :`<div class="bp-acc-ctrl"${sortMode?"":" hidden"}><button class="btn bp-acc-move" type="button" data-purchase-priority="${escA(r.it.id)}" data-purchase-direction="-1"${j===0?" disabled":""} aria-label="${who} 매수 우선순위 올리기">↑</button><button class="btn bp-acc-move" type="button" data-purchase-priority="${escA(r.it.id)}" data-purchase-direction="1"${j===ordered.length-1?" disabled":""} aria-label="${who} 매수 우선순위 내리기">↓</button></div>${sortMode?"":profitOf(p)}`;
    return `<div class="bp-acc-row${j===0?" lead":""}" data-purchase-holding="${escA(r.it.id)}"><span class="bp-acc-rank" aria-label="${j+1}순위${j===0?" · 매수 반영 대상":""}">${j+1}</span><div class="bp-acc-body"><div class="bp-acc-l1"><span class="bp-acc-name">${escA(t.main||r.it.name)}</span><span class="bp-acc-tag">${escA(t.tag||r.g.name)}</span></div><div class="bp-acc-l2">${escA(qty(r))} · ${info.valueText}${pending?` · ${pending}`:""}</div></div>${right}</div>`;
  }).join("");
  const sort=open&&!deleteMode&&ordered.length>1?`<button class="btn bp-acc-sort${sortMode?" on":""}" type="button" id="purchaseAccountSort" data-purchase-sort="${id}" aria-pressed="${sortMode}" aria-controls="purchaseLinkedHoldings" aria-label="매수 우선순위 바꾸기">⇅</button>`:"";
  const drawer=`<div class="bp-acc-drawer" id="purchaseAccountDrawer"${open?"":" hidden"}>${deleteMode?'<p class="bp-acc-policy">삭제할 계좌를 누르세요. 확인 후 자산 배분에서도 삭제됩니다.</p>':sortMode?'<p class="bp-acc-policy sort">맨 위 계좌에 새 회차의 체결을 반영합니다.</p>':""}<div class="bp-acc-list" id="purchaseLinkedHoldings" aria-label="${deleteMode?"연결 계좌 삭제":"매수 우선순위"}">${rows}</div><div class="bp-acc-actions"><button class="btn bp-pill" type="button" id="purchaseAccountAdd"${canAdd?"":' disabled aria-describedby="purchaseAccountHint"'}>＋ 계좌 추가</button><button class="btn bp-pill purchase-account-delete-toggle${deleteMode?" active":""}" type="button" id="purchaseAccountDeleteToggle" aria-pressed="${deleteMode}" aria-controls="purchaseLinkedHoldings" aria-label="${deleteMode?"계좌 삭제 완료":"계좌 삭제"}">${deleteMode?"완료":"삭제"}</button><button class="btn bp-pill accent" type="button" data-purchase-edit="${id}" aria-label="${escA(planTitleName(it,s))} 분할매수 계획 수정">계획 수정</button></div>${canAdd?"":'<p class="hint" id="purchaseAccountHint"><a href="assets.html#alloc">자산 배분</a>에서 종목 코드 또는 실제 매수 ETF 코드를 먼저 입력하면 계좌를 추가할 수 있습니다.</p>'}${purchaseMemoLine(it)}</div>`;
  // 펼친 계좌 목록은 음각 상자 밖(요약 카드 폭 그대로)에 둔다. 상자에는 맨 윗줄만.
  // 맨 윗줄 전체가 펼침 버튼이다(따로 [설정] 버튼 없음). 버튼의 ::after가 음각 상자 전체를 덮어 상자 어디를 눌러도 펼치고, [⇅]은 그 위에 둔다.
  const profitDescription=sum?`<p class="hint bp-acc-profit-description" id="purchaseAccountProfitDescription">${profitTip}</p>`:"";
  return `<div class="bp-acc"><div class="bp-acc-main"><button class="bp-acc-sum bp-acc-toggle" type="button" id="purchaseAccountToggle" data-purchase-accounts="${id}" aria-expanded="${open}" aria-controls="purchaseAccountDrawer"${sum?' aria-describedby="purchaseAccountProfitDescription"':""}><span class="sr-only">연결 계좌 및 설정</span>${top}</button>${sort}</div></div>${profitDescription}${drawer}`;
}
// 같은 종목·통화·시세라면 수익률 역산과 같은 수량가중 평단을 원통화에서 구한다.
function purchaseNativeAverage(accounts,it,cur,now){
  const ticker=linkTicker(it.ticker);
  let shares=0,avg=null;
  for(const a of accounts){
    if(!ticker||a.ticker!==ticker||a.currency!==cur||a.quote!==now||!(a.shares>0&&a.avg>0))return null;
    const total=shares+a.shares;
    avg=avg===null?a.avg:avg+(a.avg-avg)*(a.shares/total);
    shares=total;
  }
  return shares>0?{shares,avg}:null;
}
// 점선 글자용 십진 분수만 따로 계산한다. 원본 숫자의 가장 짧은 십진값을 손실 없이 읽고,
// 경계 근처라고 값을 올리지 않는다. Number 계산·좌표·저장에는 이 값을 쓰지 않는다.
const curveDecimal=(()=>{
  const abs=n=>n<0n?-n:n,limit=1n<<4096n;
  function ratio(n,d){
    if(!d)return null;
    if(d<0n){n=-n;d=-d;}
    let a=abs(n),b=d;while(b){[a,b]=[b,a%b];}
    n/=a;d/=a;
    // 긴 원장에 서로 다른 분모가 계속 쌓여도 브라우저 작업량을 제한한다.
    // 초과하면 해당 표시만 기존 Number 절삭으로 돌아간다.
    return abs(n)<limit&&d<limit?[n,d]:null;
  }
  function read(v){
    const value=finite(v);if(value===null)return null;
    const [m,e="0"]=String(value).split("e"),places=(m.split(".")[1]?.length??0)-Number(e),n=BigInt(m.replace(".",""));
    return places>0?[n,10n**BigInt(places)]:[n*10n**BigInt(-places),1n];
  }
  const op=fn=>(a,b)=>a&&b?fn(...a,...b):null;
  return {read,zero:[0n,1n],
    add:op((a,b,c,d)=>ratio(a*d+b*c,b*d)),sub:op((a,b,c,d)=>ratio(a*d-b*c,b*d)),
    mul:op((a,b,c,d)=>ratio(a*c,b*d)),div:op((a,b,c,d)=>ratio(a*d,b*c))};
})();
function purchaseCurveAccount(it,fx){
  const p=itemProfit(it,prices,fx),{read,mul}=curveDecimal,exactShares=read(p.shares??0),quote=read(p.q?.close);
  return {ticker:linkTicker(assetTradeTicker(it)),shares:p.shares??0,avg:p.shares>0?p.averagePrice:null,
    quote:p.currentPriceKRW??p.q?.close??null,currency:p.currency,
    rate:p.currency==="USD"?plus(fx):p.currency==="KRW"?1:null,
    exactShares,exactCost:mul(exactShares,read(p.averagePrice)),exactQuote:p.fx?mul(quote,read(p.fx)):quote};
}
// 환산 수량 = 전체 원화 평가액 ÷ 계획 종목의 원화 현재가. 원가 ÷ 환산 수량은
// 완료 차트 수익률 역산과 같은 식이며, 같은 종목·통화·시세일 때는 실제 수량을 쓴다.
function purchaseCurveBasis(accounts,native,now,rate){
  const {read,zero,add,mul,div}=curveDecimal;let cost=zero,qty=zero;
  for(const a of accounts){
    const fx=read(a.rate),shares=a.exactShares;
    cost=add(cost,mul(a.exactCost,fx));
    qty=add(qty,native?shares:mul(mul(shares,a.exactQuote),fx));
  }
  return {cost,qty:native||!accounts.length?qty:div(qty,mul(read(now),read(rate)))};
}

// 완료 시점의 수량·원가를 그대로 두고 지금 시세로 환산한다. 자동 시세가 없으면 같은 ID·실제 종목의
// 현재 계좌에 있는 직접 입력 시세만 쓴다. 삭제·종목 변경·중복 ID가 있으면 다른 계좌의 직접 입력으로 대체하지 않는다.
function purchaseHistoricalQuote(id,code){
  const auto=assetQuote(prices,code),kind=purchaseQuoteKind(code);
  if(auto&&(!kind||auto.kind===kind))return auto;
  const account=uniqueItem(id)?.it;
  if(linkTicker(assetTradeTicker(account))!==linkTicker(code))return null;
  const quote=assetTradeQuote(prices,account);
  if(!quote?.manual)return null;
  // 체결 분할 선택은 계좌의 직접 시세 적용을 증명하지 않는다. 같은 코드의 분할보다 뒤에
  // 입력한 시각이 확인되지 않으면 자동 시세가 올 때까지 혼합 단위의 완료점은 그리지 않는다.
  const stamp=account.tradePriceAt,date=typeof stamp==="string"&&stamp.match(/^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/)?.[1];
  const day=date&&Date.parse(date),manualAt=Number.isFinite(day)&&new Date(day).toISOString().slice(0,10)===date?Date.parse(stamp):NaN;
  if(typeof state==="object"&&Array.isArray(state.splitLog)&&state.splitLog.some(row=>
    !row?.dismissed&&linkTicker(row?.ticker)===linkTicker(code)&&!(manualAt>Date.parse(row.appliedAt))))return null;
  return quote;
}
// 저장 검증이 허용하는 미입력 값과 0주만 있는 스냅샷은 평단 계산의 근거가 아니다.
function purchaseHistoricalHoldings(snapshot){
  if(!externalData.purchaseCompletion(snapshot))return null;
  const positions=snapshot[1];
  if(positions.some(row=>row[3]===null||row[3]>0&&row[4]===null))return null;
  const holdings=positions.filter(row=>row[3]>0);
  return holdings.length?holdings:null;
}
// 완료할 때 저장한 실제 계좌만 읽는다. 계좌를 옮기거나 지워도 현재 계좌에서 과거 수량을 다시 만들지 않는다.
function purchaseHistoricalAverage(snapshot,it,cur,now,fx){
  const holdings=purchaseHistoricalHoldings(snapshot);
  if(!holdings)return null;
  const [at,,units=[]]=snapshot,ticker=linkTicker(it.ticker);
  // 분할 적용에서 이 완료 기록을 제외하면 옛 단위가 남는다. 옛 수량·평단으로 새 시세를 환산하지 않는다.
  const required=new Map(), actual=new Set(holdings.map(([,code])=>linkTicker(code)));
  for(const row of typeof state==="object"&&Array.isArray(state.splitLog)?state.splitLog:[]){
    if(row?.dismissed||!actual.has(linkTicker(row?.ticker))||!(Date.parse(row.appliedAt)>=Date.parse(at)))continue;
    const key=`${linkTicker(row.ticker)}:${row.exDate}:${row.from}:${row.to}`;
    required.set(key,(required.get(key)||0)+1);
  }
  for(const key of units)if(required.has(key))required.set(key,required.get(key)-1);
  if([...required.values()].some(n=>n>0))return null;
  const {read,zero,add,mul,div}=curveDecimal;
  const native=holdings.every(([,code,currency])=>linkTicker(code)===ticker&&currency===cur);
  const planRate=native?1:cur==="USD"?plus(fx):1;
  if(!planRate||!native&&!(now>0))return null;
  let value=0,cost=0,quantity=zero,origin=zero;
  for(const [id,code,currency,shares,average] of holdings){
    const rate=native?1:currency==="USD"?plus(fx):1,q=native?null:purchaseHistoricalQuote(id,code);
    const quote=native?1:q?.currency===currency?q.close:q?.currency==="USD"&&currency==="KRW"&&code==="BTC-USD"&&fx?q.close*fx:null;
    if(!rate||!quote)return null;
    value+=shares*quote*rate;cost+=shares*average*rate;
    const exactQuote=native?read(1):q.currency===currency?read(q.close):mul(read(q.close),read(fx));
    quantity=add(quantity,mul(mul(read(shares),exactQuote),read(rate)));
    origin=add(origin,mul(mul(read(shares),read(average)),read(rate)));
  }
  const v=native?cost/value:now*cost/value,exact=mul(div(origin,quantity),read(native?1:now));
  return v>0&&Number.isFinite(v)?{v,exact,at,converted:!native}:null;
}
// 표시용 원장 재생: 같은 계좌의 실제 증감만 읽는다. 매수 원가는 체결가, 매도는 기존 평단으로 뺀다.
// 오래된 원장의 시각은 정정·잔량 반영에서 그대로 남을 수 있다. 부분 체결/반올림의 흔적이 있거나
// 순서가 모호하면 완료 시각으로 사용하지 않는다. 앱 밖 매매·수동 정정 또는 흔적 없는 분할 체결은 알 수 없다.
function purchaseEstimatedSnapshots(rows,items,fx,trades,splitLog){
  const snapshots=new Map(),result={snapshots,reason:"확인 가능한 체결 기록 부족"},plans=new Map(rows.map(r=>[r.key,r])),accounts=new Map(),events=new Map();
  // 부동소수점 오차만 허용한다. BTC 최소 단위 1사토시는 오차로 삼지 않는다.
  const shareMismatch=(a,x,y)=>Math.abs(x-y)>Math.min(1e-8,a.unit/2);
  const fail=reason=>{snapshots.clear();result.reason=reason;return result;};
  const currencyMissing="통화 근거 없음", currencyMismatch="체결 통화 또는 종목 불일치",
    quantityMismatch="원장과 계좌 수량 불일치", saleMixed="매도·손절이 섞여 완료 순서 미확인",
    priceMismatch="원장과 회차 체결가 불일치";
  if(plans.size!==rows.length)return fail("중복 회차 기록");
  for(const it of items){
    const p=itemProfit(it,prices,fx);
    if(accounts.has(it.id)||uniqueItem(it.id)?.it!==it)return fail("연결 계좌를 확인할 수 없음");
    if(p.shares===null&&plus(it.amount))return fail("수량 없는 금액 관리 계좌");
    if(!p.currency)return fail(currencyMissing);
    if(p.shares>0&&!p.averagePrice)return fail("계좌 평균매수가 미입력");
    accounts.set(it.id,{id:it.id,code:linkTicker(assetTradeTicker(it)),currency:p.currency,
      shares:p.shares,average:p.averagePrice,unit:unitOf(it),entries:[],actions:[]});
  }
  const sourceTrades=new Map(),rebuyPrefixes=new Set(),readRebuySources=new Set();
  const put=(key,source)=>sourceTrades.set(key,sourceTrades.has(key)?null:source);
  // 실제 체결과 같은 통화 우선순위로 모순을 확인한다. 회차에 원화로 저장한 추종 ETF를
  // 계획의 달러 기준가와 비교하지 않는다. 기록 통화가 없으면 같은 종목의 직접 매수만
  // 시장·일봉 또는 독립된 0주 시작 원가로 확인한다. 재매수·환산에는 이 예외를 적용하지 않는다.
  for(const {it} of purchaseItems()){
    const plan=it.buyPlan;if(!plan)continue;
    const prefix=`buy:${it.id}:`,origin=(b,partial)=>uniqueItem(it.id)?.it===it?
      {ticker:b?.tradeTicker,directCode:!tracksETF(it)?linkTicker(it.ticker):null,currency:purchaseExecutionCurrency(plan,it,b),
        recordedCurrency:b?.tradeCurrency,execPrice:plus(b?.execPrice),actual:plus(b?.actual),shares:plus(b?.shares),partial}:null;
    for(const [key,b] of Object.entries(purchaseBuys(plan)))
      put(prefix+key,origin(b,plus(b?.plannedShares)>(finite(b?.shares)??0)));
    for(const [i,b] of (Array.isArray(plan.stages)?plan.stages:[]).entries())
      if(purchaseStageRecorded(b))put(prefix+(b.id||`#${i}`),origin(b,!b.done));
  }
  // 매도 계획의 전체 완료는 checked이고, 남은 수량은 실제 ETF/통합 또는 기준
  // 수량·금액에 저장된다. 1주짜리 원장만으로 부분 체결의 최초 시각을 확정하지 않는다.
  if(typeof state==="object"&&Array.isArray(state?.plans)){
    const owners=new Map(),sales=state.plans.filter(p=>typeof p?.id==="string"&&p.id.trim());
    for(const p of sales)owners.set(p.id,(owners.get(p.id)||0)+1);
    const hasRemainder=(target,amount)=>plus(target)!==null&&finite(amount)!==null&&Number(amount)<Number(target);
    for(const p of sales)for(const [i,fill] of Object.entries(p.fills||{})){
      if(!fill||!/^\d+$/.test(i))continue;
      const e=fill.execution;
      const partial=p.checked?.[i]!==true||hasRemainder(e?.plannedQty,e?.qty)||
        hasRemainder(fill.plannedQty,fill.qty)||hasRemainder(fill.plannedValue,fill.value)||
        Array.isArray(e?.rows)&&e.rows.some(r=>hasRemainder(r?.plannedQty,r?.qty));
      put(`sell:${p.id}:${i}`,owners.get(p.id)===1?{partial}:null);
    }
  }
  // 재매수는 계좌의 통화가 아니라 원장 키가 가리키는 종목의 rebuyAssetBuyFill 계약을 쓴다.
  if(typeof state==="object"){
    const list=rebuyItems(state),owners=new Map();
    for(const r of list){const owner=rebuyTradeOwner(r);owners.set(owner,(owners.get(owner)||0)+1);}
    for(const r of list){
      const owner=rebuyTradeOwner(r),scope=rebuyAverageScope(r);
      const rebuyPrefix=`rebuy:${owner}:`;rebuyPrefixes.add(rebuyPrefix);
      const known=owners.get(owner)===1&&linkTicker(scope.ticker);
      for(const [i,cut] of (Array.isArray(r.cuts)?r.cuts:[]).entries())
        if(cut)put(`cut:${owner}:${i}`,known?{partial:cut.partial===true}:null);
      // 원장 키와 현재 원본 단계명을 같은 별칭으로 읽는다. 편집으로 단계명만 먼저
      // 정규화됐어도 연결되며, 다른 단계의 별칭 충돌은 put에서 모호한 키로 남긴다.
      for(const stage of Array.isArray(r.stages)?r.stages:[]){
        if(typeof stage?.name!=="string"||!stage.name)continue;
        const name=stageName(stage.name),fills=stage.done?[stage]:Array.isArray(stage.buys)?stage.buys:[];
        for(const [i,b] of fills.entries())if(b)put(`${rebuyPrefix}${name}:${i}`,
          known?{...scope,recordedCurrency:b.tradeCurrency,partial:b.partial===true}:null);
      }
    }
  }
  const time=value=>{
    const day=typeof value==="string"&&value.match(/^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/)?.[1];
    const parsed=day&&Date.parse(day);
    return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===day?Date.parse(value):NaN;
  };
  const dailyByCode=new Map();
  const tradingDay=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});
  const dailyBar=(code,at)=>{
    if(!dailyByCode.has(code)){
      const bars=plannerPurchaseHistory(code)?.daily;
      dailyByCode.set(code,new Map(Array.isArray(bars)?bars.map(bar=>[bar[0],bar]):[]));
    }
    const parts=Object.fromEntries(tradingDay.formatToParts(at).map(p=>[p.type,p.value]));
    return dailyByCode.get(code).get(`${parts.year}-${parts.month}-${parts.day}`);
  };
  for(const [key,rec] of Object.entries(trades||{})){
    const side=key.split(":",1)[0],buy=side==="buy"||side==="rebuy",sell=side==="sell"||side==="cut";
    const planRow=plans.get(key);
    if(!buy&&!sell)continue;
    const entries=Array.isArray(rec?.items)?rec.items:[],related=entries.filter(e=>accounts.has(e?.id));
    if(!related.length){
      if(planRow?.targetId&&accounts.has(planRow.targetId))return fail("연결 계좌의 체결 수량 기록 없음");
      continue;
    }
    let sourceKey=key;
    if(side==="rebuy"){
      const end=key.lastIndexOf(":"),matches=new Set(sourceTrades.has(key)?[key]:[]);
      // ID와 사용자 정의 이름 모두 콜론을 포함할 수 있다. 등록된 ID 뒤의 단계명
      // 전체만 정규화하고, 같은 원본과 연결되는 두 원장도 별개로 재생하지 않는다.
      for(let i=key.indexOf(":",6);i>=0&&i<end;i=key.indexOf(":",i+1)){
        const prefix=key.slice(0,i+1);
        if(!rebuyPrefixes.has(prefix))continue;
        const alias=prefix+stageName(key.slice(i+1,end))+key.slice(end);
        if(sourceTrades.has(alias))matches.add(alias);
      }
      if(matches.size>1)return fail("재매수 원장 연결이 중복됨");
      sourceKey=matches.values().next().value??key;
      if(sourceTrades.has(sourceKey)){
        if(readRebuySources.has(sourceKey))return fail("재매수 원장 연결이 중복됨");
        readRebuySources.add(sourceKey);
      }
    }
    const at=time(rec.at),seen=new Set(),source=sourceTrades.get(sourceKey);
    if(!Number.isFinite(at))return fail("체결 시각 미확인");
    if(source===null)return fail("회차와 원장 연결이 중복됨");
    let event=events.get(at);
    if(!event)events.set(at,event={at,keys:[],parts:[],uncertain:false});
    event.keys.push(key);
    // 누적 체결·정정 원장은 최초 시각을 유지할 수 있다. 삭제 계좌와 0주 행을 빼기 전
    // 원장으로 불확실성을 한 번 판정해 완료점 선택과 기초 원가 역산에 같이 쓴다.
    // 통합 원장에 체결량만 남고 실제 계좌 증감이 0인 행도 체결 시점을 증명하지 못한다.
    const qty=plus(rec.qty);
    const partial=!!(source?.partial||planRow?.recorded&&!planRow.done);
    const homogeneous=entries.length===related.length&&related.every(e=>accounts.get(e.id).unit===accounts.get(related[0].id).unit);
    const combined=related.reduce((sum,e)=>sum+Math.abs(finite(e.shares)??0),0);
    event.uncertain||=entries.length>1&&(!homogeneous||entries.some(e=>finite(e.shares)===0))||
      entries.some(e=>finite(e?.exact)!==null&&finite(e.exact)!==finite(e.shares)||
        finite(e?.shares)===0&&plus(e.qty)!==null);
    const multipleAccounts=entries.length>1,roundExec=buy?source?.execPrice:null;
    let paymentCost=0,orderCost=0;
    for(const entry of related){
      const a=accounts.get(entry.id),delta=finite(entry.shares);
      const rowExec=plus(entry.execPrice);
      // 취득 원가를 입증할 자료만 재생에 넘긴다. 하나의 계좌일 때만 상위·회차
      // 단가를 그 계좌에 귀속할 수 있다. 다계좌의 대표가는 개별 단가가 아니다.
      const ledgerExec=rowExec??(!multipleAccounts?plus(rec.execPrice):null);
      const price=ledgerExec??(!multipleAccounts?roundExec??plus(rec.tradePrice)??plus(rec.price):null);
      if(entry.converted)return fail("원장에 환산 수량 포함");
      if(seen.has(entry.id)||delta===null||finite(entry.amount)||buy&&delta<0||sell&&delta>0)return fail(quantityMismatch);
      seen.add(entry.id);
      // 합계와 계좌 증감의 불일치는 다주 체결 자체와 다르다. 0주에 단일 단위를
      // 기록한 옛 원장은 별도 정정 증거가 없으면 단순 미반영으로 남겨 둔다.
      if(qty!==null&&(combined?shareMismatch(a,qty,combined):qty>a.unit+1e-10))event.uncertain=true;
      // 기준가는 실제 체결가가 아니다. 회차와 계좌에 기록된 실제 가격이 모순될 때만 막는다.
      if(roundExec&&ledgerExec&&ledgerExec!==roundExec){event.uncertain=true;event.reason=priceMismatch;}
      // 0주로 남은 정정도 방향은 보존한다. 실제 증감 재생에는 넣지 않되, 뒤 반대
      // 거래와 섞이면 현재 원가를 그 앞까지 역산할 수 없다는 근거로만 쓴다.
      if(delta||finite(entry.exact)||event.uncertain)a.actions.push({event,buy,partial});
      if(!delta)continue;
      const codes=[source?.ticker,rec.ticker].filter(Boolean);
      // 재매수는 기록된 실제 코드 자체가 체결 통화를 정한다. 바뀔 수 있는 현재 카드의 코드와 구분한다.
      const rebuyCurrency=side==="rebuy"&&typeof rec.ticker==="string"&&purchaseQuoteKind(rec.ticker)?rebuyAverageScope({ticker:rec.ticker}).currency:null;
      const recorded=[source?.recordedCurrency,rec.tradeCurrency,rec.currency,rebuyCurrency].filter(cur=>cur!=null);
      let needsBasis=false;
      if(buy){
        if(!price)return fail(multipleAccounts?"계좌별 체결가 미확인":"체결가 미확인");
        if(codes.some(code=>typeof code!=="string"||linkTicker(code)!==a.code)||
          [...recorded,source?.currency].some(cur=>cur!=null&&cur!==a.currency))return fail(currencyMismatch);
        if(!recorded.length){
          const direct=side==="buy"&&source?.directCode===a.code,kind=purchaseQuoteKind(a.code);
          if(direct&&kind==="해외"&&a.currency==="USD"){
            paymentCost+=price*delta;
            // 단일 행에서는 회차와 원장이 같은 체결 총량을 기록했을 때만 그 총량의
            // 결제액도 대조한다. 실제 반영 수량 자체를 주문 수량으로 바꾸지는 않는다.
            if(entries.length===1&&qty!==null&&source.shares!==null&&!shareMismatch(a,qty,source.shares))
              orderCost=price*qty;
            const bar=dailyBar(a.code,at);
            // 장중 저가·고가를 포함한다. 시세 반올림을 위한 확대는 하지 않고 실수 연산 오차만 허용.
            const tol=bar?Number.EPSILON*4*bar[2]:0;
            if(bar&&(price<bar[3]-tol||price>bar[2]+tol))return fail(currencyMissing);
            needsBasis=!bar;
          }else if(!(direct&&kind==="국내"&&a.currency==="KRW"))return fail(currencyMissing);
        }
      }
      const part={a,delta,price,at,needsBasis,fresh:entry.avgFresh===true};
      a.entries.push(part);event.parts.push(part);
    }
    // 완료 순서·총수량 표식과 달리, 원화 결제액의 반증에는 실제 반영 행의 수량과
    // 단가를 쓴다. 미명시 해외 체결에서 원장 일부만 연결돼 있으면 전체 결제액과
    // 비교할 수 없으므로 통화를 추정하지 않는다. 현재 환율로 옛 금액을 역산하지 않는다.
    if(paymentCost>0){
      if(!homogeneous)return fail(currencyMissing);
      const wonValues=[source.actual,plus(rec.value)];
      if([paymentCost,orderCost].some(cost=>cost>0&&Number.isFinite(cost)&&wonValues.some(won=>
        won!==null&&Math.abs(won*1e4-cost)<=cost*0.0005)))return fail(currencyMissing);
    }
  }
  if(!accounts.size||!events.size)return result;
  const timeline=[...events.values()].sort((a,b)=>a.at-b.at);
  // 다른 키에 같은 시각이 기록된 경우 양쪽을 어느 순서로 반영했는지 모른다.
  if(timeline.some(e=>e.keys.length>1))return fail("같은 시각의 체결 순서 미확인");
  const shareZero=value=>Math.abs(value)<1e-9?0:value;
  for(const a of accounts.values()){
    a.actions.sort((x,y)=>x.event.at-y.event.at);
    // 아직 열린 부분 체결의 나머지 수량은 알 수 있다. 같은 계좌에 매도·손절이
    // 섞이면 누적 원장의 최초 시각만으로 원가를 재생할 수 없으므로 제외한다.
    const hasBuy=a.actions.some(p=>p.buy),hasSale=a.actions.some(p=>!p.buy);
    for(const p of a.actions)if(p.partial&&(p.buy?hasSale:hasBuy)){
      p.event.uncertain=true;p.event.reason=saleMixed;
    }
  }
  for(const a of accounts.values()){
    // 체결 증감이 있으면 미입력 수량이나 옛 음수를 현재 0주로 읽지 않는다.
    if(a.shares===null&&a.entries.length)return fail("계좌 보유 수량 미입력");
    a.shares??=0;
    const start=a.entries.reduce((min,p)=>Math.min(min,p.at),Infinity);
    if(splitLog.some(e=>!e?.dismissed&&linkTicker(e?.ticker)===a.code&&!(time(e.appliedAt)<start)))return fail("체결 이력에 액면분할·병합 포함");
    a.entries.sort((x,y)=>x.at-y.at);
    let shares=a.shares;
    for(let i=a.entries.length-1;i>=0;i--){
      const p=a.entries[i];p.after=shares;shares=shareZero(shares-p.delta);p.before=shares;
      if(!Number.isFinite(shares)||shares<0||p.fresh&&shares!==0)return fail(quantityMismatch);
    }
    // 확인할 체결이 마지막 0주 뒤에 있어야 현재 평단으로 통화를 대조할 수 있다.
    // 이미 통화를 확인한 체결의 청산은 그보다 뒤에 새로 쌓은 원가와 섞이지 않는다.
    const lastZero=a.entries.findLastIndex(p=>!p.after);
    if(a.entries.some((p,i)=>p.needsBasis&&(i<=lastZero||lastZero<0&&shares>0)))return fail(currencyMissing);
    let average=a.average;
    if(shares>0){
      // 여러 날에 걸친 증감을 최초 at 한 지점에 몰아 놓으면 그 뒤 반대 방향 거래의
      // 매수 원가·매도 시 보유 수량이 달라진다. 현재 평단에서 이렇게 역산하면 그보다
      // 앞선 완료점까지 오염된다. 최초 0주처럼 독립된 원가 기준이 없으면 포기한다.
      let uncertainBuy=false,uncertainSale=false;
      for(const {event,buy} of a.actions){
        if(buy){if(uncertainSale)return fail(saleMixed);uncertainBuy||=event.uncertain;}
        else {if(uncertainBuy)return fail(saleMixed);uncertainSale||=event.uncertain;}
      }
      // 0으로 청산되면 현재 평단에서 청산 전 원가를 역산할 수 없다. 최초 수량도 0이면
      // 아래 순방향 재생만으로 각 보유 구간을 복원할 수 있다.
      for(let i=a.entries.length-1;i>=0;i--){
        const p=a.entries[i];
        if(!p.before||!p.after||!(average>0))return fail("청산 전 평균매수가 미확인");
        if(p.delta>0)average=(p.after*average-p.delta*p.price)/p.before;
      }
      if(!(average>0)||!Number.isFinite(average))return fail("기초 매입원가를 확인할 수 없음");
    }else average=null;
    a.replayQty=shares;a.replayAverage=average;
  }
  let ambiguous=false;
  for(const event of timeline){
    for(const p of event.parts){
      const a=p.a,next=shareZero(a.replayQty+p.delta);
      if(next<0||shareMismatch(a,next,p.after))return fail(quantityMismatch);
      if(!next)a.replayAverage=null;
      else if(p.delta>0)a.replayAverage=(a.replayQty*(a.replayAverage??0)+p.delta*p.price)/next;
      a.replayQty=next;
      if(next>0&&(!(a.replayAverage>0)||!Number.isFinite(a.replayAverage)))return fail("매입원가를 확인할 수 없음");
    }
    // 배열의 첫 체결 시각보다 실제 완료가 늦을 수 있다. 확실한 순서 모순이나
    // 반대 거래와 섞일 가능성이 있는 시점부터는 실측 스냅샷만 쓴다.
    if(!ambiguous&&event.uncertain)result.reason=event.reason||"원장 정정·부분 체결의 순서 미확인";
    ambiguous||=event.uncertain;
    const r=plans.get(event.keys[0]),rec=trades[event.keys[0]];
    if(ambiguous||
      !r?.done||!event.parts.length||!r.targetId||!event.parts.some(p=>p.a.id===r.targetId)||
      event.parts.some(p=>p.delta<=0)||rec.items.length!==event.parts.length||
      !(r.shares>0)||shareMismatch(event.parts[0].a,plus(rec.qty)??Infinity,r.shares)||
      shareMismatch(event.parts[0].a,event.parts.reduce((sum,p)=>sum+p.delta,0),r.shares))continue;
    snapshots.set(r.key,[new Date(event.at).toISOString(),[...accounts.values()].map(a=>
      [a.id,a.code,a.currency,a.replayQty,a.replayQty>0?a.replayAverage:null])]);
  }
  // 수량은 저장 단위 안에서 대조한다. 독립된 원가 근거(최초 0주)가 있을 때 현재 평단과
  // 0.05% 넘게 차이 나면 원장이 모자라거나 직접 정정된 것으로 보고 숨긴다. 양수 최초 보유의
  // 원가는 현재 평단에서 역산하므로 이 대조만으로 외부 정정을 검출할 수는 없다.
  for(const a of accounts.values()){
    if(shareMismatch(a,a.replayQty,a.shares))return fail(quantityMismatch);
    const gap=a.shares>0?Math.abs(a.replayAverage-a.average)/a.average:0;
    if(gap>0.0005){
      const difference=gap*100<0.055?"0.05% 초과":`${nf2.format(gap*100)}% 차이`;
      return fail(`원장 평단과 계좌 평단 ${difference} · 체결가 입력 필요`);
    }
  }
  return result;
}
// 보유 포함 예상 평단(화면 전용): 완료 차트와 같은 합산 수익률로 현재 보유를 계획 종목 가격축에 놓는다.
// 원화 매입금액÷환산 평단(원/주)으로 보유 환산 수량을 시작하고, 회차마다 남은 원화 예정액÷원화 기준가만 더한다.
// 이미 반영한 완료·부분 체결분은 다시 더하지 않는다.
function purchaseAverages({rows,items,it,sum,now,cur,fx,trades}){
  if(!rows.length)return {};
  const rate=cur==="USD"?plus(fx):1;
  if(!rate)return {reason:"원/달러 환율이 필요합니다."};
  const holding=items.filter(account=>finite(account.shares)>0||finite(account.shares)===null&&plus(account.amount));
  const checkedBase=holding.length?purchaseChartData.averagePrice(now,sum):null;
  if(holding.length&&checkedBase===null&&(!sum||sum.eligible<sum.count)){
    if(holding.some(account=>!(finite(account.shares)>0)))return {reason:"연결 계좌의 보유 수량을 확인하세요."};
    if(holding.some(account=>!plus(account.averagePrice)))return {reason:"연결 계좌의 평균매수가를 입력하세요."};
    if(sum?.missingFx||!plus(fx)&&holding.some(account=>assetTradeQuote(prices,account)?.currency==="USD"))return {reason:"원/달러 환율이 필요합니다."};
    return {reason:"연결 계좌의 현재 시세를 확인하세요."};
  }
  if(holding.length&&checkedBase===null)return {reason:"계획 종목의 현재 시세를 확인하세요."};
  const {read,add,sub,mul,div}=curveDecimal,exactRate=read(rate);
  const accounts=holding.map(account=>purchaseCurveAccount(account,fx));
  const native=checkedBase===null?null:purchaseNativeAverage(accounts,it,cur,now);
  const base=native?.avg??checkedBase;
  let {cost:exactCost,qty:exactQty}=purchaseCurveBasis(accounts,native,now,rate);
  const exactAverage=()=>div(div(exactCost,exactQty),exactRate),exactNow=exactAverage(),exactAt=[];
  const tracksElsewhere=r=>{
    if(r.tradeTicker||!r.recorded)return otherCode(it,r.tradeTicker||assetTradeTicker(r.tradeItem));
    const reflected=trades?.[r.key]?.items;
    // 옛 체결의 코드가 빠져도 다른 단위로 반영한 원장을 동일 종목의 주수로 합치지 않는다.
    return Array.isArray(reflected)&&reflected.some(row=>row?.converted&&
      (finite(row.shares)>0||finite(row.shares)===0&&plus(row.exact)!==null))||
      !!r.found&&otherCode(it,assetTradeTicker(r.tradeItem));
  };
  const converted=holding.some(account=>otherCode(it,assetTradeTicker(account)))||rows.some(r=>!r.done&&tracksElsewhere(r));
  let cost=sum?.cost??0,qty=native?.shares??(base===null?0:cost/(base*rate)),added=false;const at=[];
  for(const r of rows){
    if(r.done){at.push(null);exactAt.push(null);continue;}
    if(!(r.price>0))return {reason:"남은 회차의 기준가를 확인하세요."};
    if(r.recorded&&!(r.shares>0))return {reason:"남은 수량을 계산하려면 체결 수량을 입력하세요."};
    if(r.plannedShares===null)return {reason:"남은 회차의 수량 또는 예상 금액을 확인하세요."};
    const left=Math.max(0,r.plannedShares-(r.shares||0));
    const exactLeft=sub(read(r.plannedShares),read(r.shares||0)),exactPrice=mul(read(r.price),exactRate);
    if(left>0)added=true;
    if(left>0&&!tracksElsewhere(r)){
      // 같은 종목은 회차표의 남은 수량 그대로다. 옛 원화 예산·환율로 수량을 역산하지 않는다.
      cost+=left*r.price*rate;qty+=left;
      exactCost=add(exactCost,mul(exactLeft,exactPrice));exactQty=add(exactQty,exactLeft);
    }else if(left>0){
      const oldStage=r.recorded&&r.stage&&plus(r.stage.actual)===null?r.stage:null;
      const amount=r.recorded?(oldStage?r.amount:r.actual*left/r.shares):r.fill?.actual??(r.amount>0?r.amount:left*r.price*rate/1e4);
      if(!(amount>0)||!Number.isFinite(amount))return {reason:"남은 회차의 예상 금액을 확인하세요."};
      cost+=amount*1e4;qty+=amount*1e4/(r.price*rate);
      let exactAmount;
      if(r.recorded){
        // 실제액이 없는 옛 직접 입력은 purchaseStageRemaining과 같은 원본 수량을 쓴다(원장 수량으로 대체하지 않음).
        exactAmount=oldStage?div(mul(read(oldStage.amount),sub(read(r.plannedShares),read(finite(oldStage.shares)||0))),read(r.plannedShares)):
          div(mul(read(r.actual),exactLeft),read(r.shares));
      }else{
        exactAmount=r.fill?.actual!=null||r.amount>0?read(amount):div(mul(exactLeft,exactPrice),read(1e4));
      }
      const exactWon=mul(exactAmount,read(1e4));
      exactCost=add(exactCost,exactWon);exactQty=add(exactQty,div(exactWon,exactPrice));
    }
    at.push(added?cost/qty/rate:base);exactAt.push(added?exactAverage():exactNow);
  }
  return {at,end:added?cost/qty/rate:base,now:base,converted,exact:{at:exactAt,end:added?exactAverage():exactNow,now:exactNow}};
}
// 표시에서만 원 미만·센트 미만을 버린다. 코인 곡선은 기준가와 같이 정수 달러로 표시하되 평단은 올리지 않는다.
// 계산과 좌표에서는 자르지 않는다.
function purchaseCurveAverageText(value,currency,exact,wholeDollar){
  const places=currency==="USD"&&!wholeDollar?2:0;
  const format=v=>wholeDollar?`$${nf1.format(v)}`:priceText(v,currency);
  if(exact&&exact[0]>=0n){
    const scale=places?100n:1n,units=exact[0]*scale/exact[1];
    if(units<=(1n<<51n))return format(Number(units)/Number(scale));
    if(wholeDollar)return `$${units.toLocaleString("en-US")}`;
    return places?`$${(units/scale).toLocaleString("en-US")}.${String(units%scale).padStart(2,"0")}`:`${units.toLocaleString("ko-KR")}원`;
  }
  // 값 자체의 가장 짧은 십진 표현을 자른다. 먼저 100을 곱하면 센트 경계가 반올림되어 바뀔 수 있다.
  const [mantissa,exponent="0"]=String(value).split("e"),[whole,fraction=""]=mantissa.split(".");
  const end=whole.length+Number(exponent)+places,digits=whole+fraction;
  const integer=end>0?Number(digits.slice(0,end).padEnd(end,"0")):0;
  return format(integer/(places?100:1));
}
// 곡선 카드(이평선·회차 기준가): 이동평균선 돌파는 선(단계)마다 점 하나(목표가는 따로), 직접 입력은 회차마다 점 하나를 계산 회차 순서로 같은 간격에 둔다.
// 강조 회차(부분 체결 → 도달 미체결 → 다음)가 있으면 그 회차, 아니면 기준가가 있는 첫 미완료 회차를 대표로 고른다.
// 미완료 기준가가 없으면 묶음의 첫 유효 기준가를 쓰고, 기준가가 있는 점이 둘보다 적으면 카드를 만들지 않는다.
// 화면: 곡선(세로 22~83px, 높이는 아래 글자 위치에 따라 91~111px)과 아래 회차 칩. 직접 입력 카드에는 제목도 둔다. 기본은 현재가를 곡선 위(강조 회차에 가까운 구간)에 둔다.
// 모두 완료된 묶음은 지난 평단이 있으면 마지막 완료 회차의 기준가를 선과 칩에 함께 쓴다. 그 밖에는 기존 대표 회차를 쓴다.
// 현재가는 지난·예정 평단 사이에서 실제 가격 높이의 곡선 교차점에 놓는다. 교차하지 않으면 표시 경로만 현재가를 지나게 한다.
// 다시 누르거나 카드의 다른 곳을 누르면 현재가로 돌아간다.
// 현재가와 선택한 완료·미완료 칩 모두 겹치지 않는 자리를 찾는다. 위 자리는 기본적으로 SVG 뒤에 두되,
// 다른 자리가 없고 본체가 면이나 평단 표시에 가리면 SVG 앞으로 올린다.
// 옆·아래 자리의 말풍선은 기존처럼 곡선 SVG 위에 둔다.
function purchaseCurveCard({id,rows,lines,focus,complete,rowPt,cur,now,avg,past,pastAt,wholeDollar,isWarn,groupDone,pick,plotW,fallback}){
  const groups=[],avgPt=(v,exact)=>purchaseCurveAverageText(v,cur,exact,wholeDollar);
  rows.forEach((r,i)=>{const key=r.line?(r.line.key==="end"?"end":r.line.line):`#${i}`;let gr=groups.at(-1);if(!gr||gr.key!==key)groups.push(gr={key,rows:[],idx:[]});gr.rows.push(r);gr.idx.push(i);});
  const pts=groups.map(gr=>{
    const k=gr.rows.indexOf(focus),open=gr.rows.findIndex(r=>!r.done&&r.price>0);
    const j=k>=0&&gr.rows[k].price>0?k:open>=0?open:gr.rows.findIndex(r=>r.price>0);
    const done=gr.idx.filter(i=>rows[i].done);
    // 실측의 시각은 완료 시각, 추정의 시각은 첫 원장 시각이다. 추정이 더
    // 이른 경우 다른 실측을 마지막으로 단정할 수 없어 묶음에서는 숨긴다.
    const latest=done.length&&done.every(i=>Number.isFinite(pastAt?.[i]))
      ?done.reduce((last,i)=>pastAt[i]>pastAt[last]?i:last):undefined;
    const pastIndex=latest!==undefined&&done.every(i=>i===latest||pastAt[i]<pastAt[latest])&&
      (past[latest]?.estimated||!done.some(i=>past[i]?.estimated))?latest:undefined;
    return j<0?null:{gr,row:gr.rows[j],i:gr.idx[j],pastIndex,focus:j===k};
  }).filter(Boolean);
  if(pts.length<2)return "";
  // viewBox 폭은 그래프의 실제 폭(px)이라 늘이거나 줄이지 않고 1:1로 그린다(곡선 22~83px, 높이는 아래 글자 위치에 따라 91~111px, 글자·말풍선 크기 그대로).
  // 가장 높은 점의 가격 글자는 그래프 맨 위에 둔다(TOP=22). 높이 H는 '최종' 글자(또는 가장 낮은 점·끝 가격 글자)가 끝나는 곳까지라 칩 줄 선에 붙는다.
  const titleBox=lines?null:[0,-22,118,-4]; // 직접 입력 카드의 제목 자리(그래프 위 4px 간격 위의 18px 줄)
  const tipTop=lines?-20:-34; // 카드 상단에서 말풍선이 쓸 수 있는 범위는 제목 유무에 따라 달라진다.
  const W=Math.max(240,Math.round(plotW||325)),L=24,R=24,TOP=22,BOT=83,n=pts.length,f=v=>v.toFixed(1);
  const X=k=>L+(W-L-R)*k/(n-1);
  // 주 곡선·회차 칩은 기존 묶음 위치를 유지한다. 같은 선에 속한 개별 예정 지점은 그 사이를 나눠 모두 표시한다.
  const rowX=i=>{
    const k=pts.findIndex(p=>p.i>=i);
    if(k===0)return pts[0].i===0?X(0):4+(X(0)-4)*i/pts[0].i;
    if(k<0){const last=pts.at(-1).i;return X(n-1)+(W-8-X(n-1))*(i-last)/(rows.length-1-last);}
    return X(k-1)+(X(k)-X(k-1))*(i-pts[k-1].i)/(pts[k].i-pts[k-1].i);
  };
  const future=avg?.at?rows.flatMap((r,i)=>!r.done&&avg.at[i]>0?[{x:rowX(i),v:avg.at[i],i}]:[]):[];
  const nextRow=rows.findIndex(r=>!r.done&&r.price>0);
  const nextX=future[0]?.x??(nextRow<0?W-4:rowX(nextRow));
  const pastOf=p=>groupDone(p.gr.rows)?past[p.pastIndex]:null;
  // 묶음의 x와 색 경계는 기존 인덱스로 유지하고, 기준가만 칩이 읽는 마지막 완료 회차와 일치시킨다.
  const basis=pts.map(p=>pastOf(p)&&rows[p.pastIndex].price>0?rows[p.pastIndex].price:p.row.price);
  // 지난 값이 비면 건너뛰고, 예정 구간 안의 완료 칩은 말풍선에서만 읽는다.
  // 셋 모두 계산이 준 현재 환산 비율 그대로 같은 가격축을 쓴다.
  const history=avg?.reason?[]:pts.flatMap((p,k)=>{const value=pastOf(p);return value&&X(k)<nextX?[{x:X(k),v:value.v}]:[];});
  const priorX=pts.reduce((x,p,k)=>p.row.done&&X(k)<nextX?Math.max(x,X(k)):x,history.at(-1)?.x??0);
  const middle=(priorX+nextX)/2,avgOf=(p,values=avg)=>p.row.done?null:values?.at?.[p.i]??null;
  const vals=[...basis,...history.map(p=>p.v),...future.map(p=>p.v),avg?.now,now].filter(v=>v>0),lo=Math.min(...vals),hi=Math.max(...vals),flat=!(hi-lo>Math.abs(hi)*1e-9);
  const Y=v=>flat?(TOP+BOT)/2:BOT-(BOT-TOP)*(v-lo)/(hi-lo);
  const ctrl=(list,k,monotone=false)=>{
    const a=list[Math.max(0,k-1)],b=list[k],c=list[k+1],e=list[Math.min(list.length-1,k+2)];
    const x1=b.x+(c.x-a.x)/6,x2=c.x-(e.x-b.x)/6,y1=b.y+(c.y-a.y)/6,y2=c.y-(e.y-b.y)/6;
    if(!monotone)return [b,{x:x1,y:y1},{x:x2,y:y2},c];
    // 평단점 간격은 불균등하다. 제어점을 구간 안에 두어 역방향 갈고리나 평단 범위 밖 과장이 생기지 않게 한다.
    const lo=Math.min(b.y,c.y),hi=Math.max(b.y,c.y),clampY=y=>Math.max(lo,Math.min(hi,y)),firstX=Math.min(c.x,x1);
    return [b,{x:firstX,y:clampY(y1)},{x:Math.max(firstX,x2),y:clampY(y2)},c];
  };
  const at=(q,t)=>{const u=1-t,w=[u*u*u,3*u*u*t,3*u*t*t,t*t*t];return {x:w.reduce((n,c,i)=>n+c*q[i].x,0),y:w.reduce((n,c,i)=>n+c*q[i].y,0)};};
  const segments=(list,monotone=false)=>list.slice(1).map((_,k)=>ctrl(list,k,monotone));
  const curve=(segments,fx=f)=>`M${fx(segments[0][0].x)} ${f(segments[0][0].y)}`+segments.map(q=>
    " C"+q.slice(1).map(p=>`${fx(p.x)} ${f(p.y)}`).join(" ")).join("");
  const main=basis.map((price,k)=>({x:X(k),y:Y(price)})),mainCurves=segments(main),lastP=main.at(-1);
  let current=null;
  if(now>0){
    const y=Y(now);
    let crossing=null;
    // 수평 구간은 중앙에 가까운 점을, 나머지는 y 극점으로 나눈 단조 구간에서 모든 교차를 찾는다.
    // 실제 구간 끝이 이분법의 부동소수점 오차 때문에 안쪽으로 들어온 것처럼 보이는 경우만 제외한다.
    const left=priorX,right=nextX,roundoff=Number.EPSILON*W*8;
    // 극점의 y를 접점으로 판정했으면 같은 오차를 부호 변화로 다시 세지 않는다.
    const yRoundoff=Number.EPSILON*BOT*8,side=dy=>Math.abs(dy)<=yRoundoff?0:Math.sign(dy);
    for(const q of mainCurves){
      if(q[3].x<left||q[0].x>right)continue;
      const sides=q.map(p=>side(p.y-y));
      if(sides.every(d=>d<0)||sides.every(d=>d>0))continue;
      const accept=x=>{if(x-left>roundoff&&right-x>roundoff&&(crossing===null||Math.abs(x-middle)<Math.abs(crossing-middle)))crossing=x;};
      if(sides.every(d=>d===0)){
        const l=Math.max(q[0].x,left),r=Math.min(q[3].x,right),x=Math.max(l,Math.min(r,middle));
        accept(x>left&&x<right?x:(l+r)/2);
        continue;
      }
      const d=q.slice(1).map((p,i)=>p.y-q[i].y),a=d[0]-2*d[1]+d[2],b=2*(d[1]-d[0]),c=d[0],disc=b*b-4*a*c;
      const turns=Math.abs(a)<1e-10?(Math.abs(b)<1e-10?[]:[-c/b]):disc<0?[]:[(-b-Math.sqrt(disc))/(2*a),(-b+Math.sqrt(disc))/(2*a)];
      const ts=[0,...turns.filter(t=>t>0&&t<1).sort((l,r)=>l-r),1];
      for(let i=1;i<ts.length;i++){
        let l=ts[i-1],r=ts[i];
        const ly=side(at(q,l).y-y),ry=side(at(q,r).y-y);
        if(!ly)accept(at(q,l).x);
        if(!ry)accept(at(q,r).x);
        if(ly*ry>=0)continue;
        for(let j=0;j<52;j++){const t=(l+r)/2;if((at(q,t).y-y)*ly>0)l=t;else r=t;}
        accept(at(q,(l+r)/2).x);
      }
    }
    // 중간 x에 다른 기준가 점이 있으면 0폭 구간이 생기지 않게 그 바로 옆에 놓는다.
    const x=crossing??(main.some(p=>Math.abs(p.x-middle)<.1)?middle+Math.min(.2,(right-middle)/2):middle);
    current={x,y};
    if(crossing===null){
      // 칩·색은 원래 main 배열을 보고, 교차가 없을 때 바뀐 구간만 범위가 제한된 제어점으로 그린다.
      const i=main.findIndex(p=>p.x>=current.x);
      if(i<0)mainCurves.push(ctrl([...main,current],main.length-1,true));
      else if(i===0)mainCurves.unshift(ctrl([current,...main],0,true));
      else{
        const drawn=[...main.slice(0,i),current,...main.slice(i)];
        mainCurves.splice(i-1,1,ctrl(drawn,i-1,true),ctrl(drawn,i,true));
      }
    }
  }
  const present=avg?.now>0?{x:current?.x??middle,v:avg.now}:null;
  const avgPts=[...history,...(present?[present]:[]),...future].map(p=>({x:p.x,y:Y(p.v)}));
  // 엄격한 순서를 0.1px 반올림이 지우는 경우에만 평단선과 표식의 x 자릿수를 늘린다.
  let digits=1;
  if(current)while(digits<15&&[priorX,nextX].some(x=>x.toFixed(digits)===current.x.toFixed(digits)))digits++;
  const fx=x=>x.toFixed(digits);
  const avgCurves=segments(avgPts,true),mainD=curve(mainCurves),avgD=avgCurves.length?curve(avgCurves,fx):"";
  const drawStart=mainCurves[0][0],drawEnd=mainCurves.at(-1)[3];
  const avgEnd=avg?.end>0?avgPts.at(-1)??null:null,flip=!!avgEnd&&avgEnd.y<lastP.y-1;
  let H=Math.ceil(Math.max(BOT+8,avgEnd&&!flip?avgEnd.y+28:0,flip?lastP.y+25:0)); // 아래 빈 곳 없이
  const ai=pts.findIndex(p=>p.focus),warn=ai>=0&&isWarn(focus),fa=ai<0?100:ai/(n-1)*100;
  // 시세 갱신으로 묶음 순서가 바뀌어도 사용자가 고른 회차 키를 따라간다.
  const picked=typeof pick==="string"?pts.findIndex(p=>p.gr.rows.some(row=>row.key===pick)):pick;
  const sel=Number.isInteger(picked)&&picked>=0&&picked<n?picked:null;
  const doneGroups=pts.map(p=>groupDone(p.gr.rows));
  const toneOf=k=>complete||doneGroups[k]?"mint":k===ai&&warn?"warn":"blue";
  // 선·면을 나누는 지점: 강조 지점, 강조 기준가가 없으면(기준가 없는 부분 체결 등) 마지막 완료 지점(없으면 -1 = 모두 예정).
  const cutK=ai>=0?ai:doneGroups.lastIndexOf(true),fc=cutK<0?0:cutK/(n-1)*100;
  // 선택한 칩은 주 곡선의 같은 기준가 점에, 현재가는 위에서 구한 가격축 위치에 놓는다.
  const mk=(()=>{
    if(sel!==null){
      const p=pts[sel],historical=pastOf(p);
      return {...main[sel],k:sel,price:basis[sel],avg:historical?.v??avgOf(p),exact:historical?.exact??avgOf(p,avg?.exact),converted:historical?.converted,historical:!!historical,tone:toneOf(sel)};
    }
    const base=ai>=0?ai:n-1,avgNow=avg?.now??avgOf(pts[base]),exact=avg?.now>0?avg.exact?.now:avgOf(pts[base],avg?.exact),tone=complete?"mint":warn?"warn":"blue";
    if(current){
      const k=main.findIndex(p=>Math.abs(p.x-current.x)<.05&&Math.abs(p.y-current.y)<.05);
      return {...current,k:k<0?null:k,price:now,avg:avgNow,exact,tone};
    }
    return {...main[base],k:base,price:basis[base],avg:avgNow,exact,tone:toneOf(base)};
  })();
  const st=(o,c,a=1)=>`<stop offset="${Math.max(0,Math.min(100,o)).toFixed(1)}%" style="stop-color:${c};stop-opacity:${a}"/>`; // 색은 style(CSS)로 넣어 var()를 모든 브라우저가 읽게 한다
  const mint="var(--bpc-mint)",blue="var(--bpc-blue)",orange="var(--bpc-orange)";
  // 첫 미완료 묶음 앞에 현재가를 이으면 첫 stop의 색이 그래프 왼쪽 여백까지 이어진다. 완료 면이 없는 이 구간에는 민트를 쓰지 않는다.
  // 뒤 묶음을 먼저 부분 체결해 강조해도, 실제 완료 묶음이 앞에 없으면 선과 면에 완료 색을 넣지 않는다.
  const firstOpen=doneGroups.indexOf(false),doneBefore=ai>0&&doneGroups.slice(0,ai).includes(true),startColor=doneBefore?mint:blue;
  // 완료 묶음이 미체결 뒤에 있거나 강조가 앞 미체결을 건너뛰면 단일 경계로 칠할 수 없다.
  // 이때는 완료 상태가 바뀌는 두 기준가의 중간에서 선과 면을 함께 나눈다.
  const separated=!complete&&firstOpen>=0&&(doneGroups.lastIndexOf(true)>firstOpen||firstOpen>0&&ai>firstOpen);
  const bands=separated?doneGroups.reduce((list,done,k)=>{
    if(k===0||done!==doneGroups[k-1]){
      const from=k===0?0:Math.round((k-.5)/(n-1)*1000)/10;
      if(k)list.at(-1).to=from;
      list.push({from,to:100,done});
    }
    return list;
  },[]):null;
  const bandStroke=({from,to,done})=>{
    if(done)return st(from,mint)+st(to,mint);
    if(!warn||fa<from||fa>to)return st(from,blue)+st(to,blue);
    // 부분 체결·도달 강조는 예정 밴드 안에서만 번진다.
    const before=fa>from?st(from,blue)+st(Math.max(from,fa-14),blue)+st(fa-Math.min(5,(fa-from)/2),orange):st(from,orange);
    const after=fa<to?st(fa+Math.min(5,(to-fa)/2),orange)+st(Math.min(to,fa+12),blue)+st(to,blue):st(to,orange);
    return before+after;
  };
  const stroke=bands?bands.map(bandStroke).join(""):complete?st(0,mint)+st(100,mint)
    :ai===0?(warn?st(0,orange)+st(5,orange)+st(12,blue)+st(100,blue):st(0,blue)+st(100,blue))
    :ai<0?(cutK<0?st(0,blue)+st(100,blue):st(0,mint)+st(fc,mint)+st(fc+6,blue)+st(100,blue))
    :warn?st(0,startColor)+st(fa-14,startColor)+st(fa-5,orange)+st(fa+5,orange)+st(fa+12,blue)+st(100,blue)
    :doneBefore?st(0,mint)+st(fa,mint)+st(fa+6,blue)+st(100,blue):st(0,blue)+st(100,blue);
  const split=complete?W:cutK>=0&&(ai<0||doneBefore)?main[cutK].x:main[0].x;
  // 브라우저 다크 색 변환이 카드와 곡선 아래 바탕을 모두 CSS 배경으로 처리하게 한다.
  // 완료·예정 색은 투명하게 옅어지며 경계 좌우 blend(px)에 걸쳐 이어진다.
  const blend=Math.min(36,(W-L-R)/(n-1)*.45);
  // 고정 글자: 시작 가격(시작점 위)·끝 가격(끝점 위)·'최종' 평단(평단 끝점 아래). 평단 끝점이 기준가 끝점보다 위면(하락형) 두 선 사이에서 부딪히지 않게
  // 끝 가격은 끝점 아래, '최종'은 평단 점 위로 바깥쪽에 둔다. 말풍선·표식·곡선·점이 글자 자리를 막으면 피한다.
  const textW=t=>[...t].reduce((w,ch)=>w+(/[가-힣]/.test(ch)?12:/[,.]/.test(ch)?3.6:7.2),0),hit=(a,b)=>a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3];
  // 현재가의 말풍선은 현재 보유 평단이다. 아직 살 분량이 들어간 곡선 위에 다른 값을 가리키는 점을 얹지 않는다.
  const avgMark=present&&present.x!==avgEnd?.x?{x:present.x,y:Y(present.v)}:null;
  const dotBoxes=[avgEnd,avgMark].filter(Boolean).map(({x,y})=>[x-3.6,y-3.6,x+3.6,y+3.6]);
  const curves=[...mainCurves,...avgCurves];
  const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
  // 베지어 곡선은 제어점의 범위 안에 있다. 글자 상자와 만나는 부분만 나눠 좁혀 간다.
  function curveHits(q,box,depth=0){
    const [l,t,r,bottom]=box;
    if(q.every(p=>p.x<l)||q.every(p=>p.x>r)||q.every(p=>p.y<t)||q.every(p=>p.y>bottom))return false;
    const inside=p=>p.x>=l&&p.x<=r&&p.y>=t&&p.y<=bottom;
    if(inside(q[0])||inside(q[3])||depth===8)return true;
    const [start,first,second,end]=q;
    const a=mid(start,first),b=mid(first,second),c=mid(second,end),left=mid(a,b),right=mid(b,c),center=mid(left,right);
    return curveHits([start,a,left,center],box,depth+1)||curveHits([center,right,c,end],box,depth+1);
  }
  const priceText=rowPt(mk.price),avgText=mk.avg>0?avgPt(mk.avg,mk.exact):"",tw=Math.max(textW(priceText)*1.07,textW(avgText)*.95)+24,th=avgText?37:24;
  const align=mk.k===0||mk.x-tw/2<0?"l":mk.k===n-1||mk.x+tw/2>W?"r":"c",tl=align==="l"?mk.x-16:align==="r"?mk.x+16-tw:mk.x-tw/2;
  const up=["up",[tl,mk.y-17-th,tl+tw,mk.y-12]],sl=["sl",[mk.x-16-tw,mk.y-th/2,mk.x-(sel===null?12:16),mk.y+th/2]],sr=["sr",[mk.x+(sel===null?12:16),mk.y-th/2,mk.x+16+tw,mk.y+th/2]],down=["down",[tl,mk.y+12,tl+tw,mk.y+17+th]];
  const candidates=[up,...(mk.x>W/2?[sl,sr]:[sr,sl]),down].filter(([,b])=>b[1]>=tipTop&&b[0]>=-4&&b[2]<=W+4&&(!titleBox||!hit(b,titleBox)));
  const haloBox=[mk.x-12,mk.y-12,mk.x+12,mk.y+12],clearHalo=b=>!hit(b,haloBox);
  let tipBox=null;
  const clear=b=>(!tipBox||!hit(b,tipBox))&&clearHalo(b);
  function placeLabel(positions,boxAt,clearText=clear,scanFits=()=>true){
    const [left,,right]=boxAt(0);
    const nearby=curves.filter(q=>!q.every(p=>p.x<left-2)&&!q.every(p=>p.x>right+2));
    const free=b=>clearText(b)&&!dotBoxes.some(dot=>hit(b,dot));
    const fits=y=>{
      const box=boxAt(y),[l,t,r,b]=box;
      return free(box)&&!nearby.some(q=>curveHits(q,[l-2,t-2,r+2,b+2])); // 선 두께와 좌표 반올림 여유
    };
    for(const [y] of positions){
      const baseline=Number(f(y));
      if(fits(baseline))return baseline;
    }
    // SVG에 쓰는 0.1px 단위로 바깥쪽부터 보고, 기본 자리 사이의 좁은 틈도 확인한다.
    let first=100,last=(H-3)*10; // 가격 글자의 최고 기본 위치(y=10)부터 회차 칩 위까지
    function scan(from,dir){
      const end=dir>0?last:first;
      for(let pos=from;dir*(end-pos)>=0;pos+=dir)if(scanFits(boxAt(pos/10))&&fits(pos/10))return pos/10;
      if(dir>0)last=from-1;else first=from+1;
    }
    for(const [y,dir] of positions){
      const from=dir>0?Math.max(first,Math.ceil(y*10)):Math.min(last,Math.floor(y*10));
      if(from<first||from>last)continue;
      const found=scan(from,dir);
      if(found!==undefined)return found;
    }
    return positions[0][1]>0?scan(last,-1):scan(first,1);
  }
  const txt=(x,y,t,cls,anchor)=>`<text x="${f(x)}" y="${f(y)}" class="${cls}" text-anchor="${anchor}">${t}</text>`;
  const startText=rowPt(basis[0]),endText=rowPt(basis.at(-1));
  const labelBox=(l,r)=>y=>[l,y-12,r,y+4]; // 12px Pretendard의 기준선 아래까지 포함한다.
  const startBox=labelBox(2,2+textW(startText)),endBox=labelBox(W-textW(endText),W);
  const finText=avgEnd?`최종 ${avgPt(avg.end,avg.exact?.end)}`:"",finBox=labelBox(W-textW(finText),W);
  // 평단 곡선은 구간마다 x와 y가 단조다. 범위 밖은 양 끝 높이를 계속 쓴다.
  function averageYAt(x){
    if(x<=avgPts[0].x)return avgPts[0].y;
    if(x>=avgPts.at(-1).x)return avgPts.at(-1).y;
    const q=avgCurves.find(q=>q[3].x>=x);
    let l=0,r=1;
    for(let i=0;i<32;i++){const m=(l+r)/2;if(at(q,m).x<x)l=m;else r=m;}
    return at(q,(l+r)/2).y;
  }
  function labels(keepBasisSide=false){
    const start=[[main[0].y-12,-1]],end=[flip?[lastP.y+22,1]:[lastP.y-12,-1]];
    let sy=mk.k===0?undefined:placeLabel(start,startBox);
    let ey=mk.k===n-1?undefined:placeLabel(end,endBox);
    let fy;
    if(avgEnd){
      const above=[avgEnd.y-11,-1],below=[Math.min(avgEnd.y+25,H-3),1];
      fy=placeLabel(flip?[above,below]:[below,above],finBox,
        b=>clear(b)&&(sy===undefined||!hit(b,startBox(sy)))&&(ey===undefined||!hit(b,endBox(ey))));
    }
    // 말풍선과 최종 평단의 기존 자리를 정한 뒤, 옮겨진 기준가 글자만 같은 쪽에서 다시 찾는다.
    if(keepBasisSide&&avgCurves.length){
      function keepSide(y,positions,boxAt,point){
        if(y===undefined||y===Number(f(positions[0][0])))return y;
        const side=Math.sign(point.y-averageYAt(point.x));
        if(!side)return y;
        const [l,,r]=boxAt(0);
        const heights=[averageYAt(l),averageYAt(r),...avgPts.filter(p=>l<p.x&&p.x<r).map(p=>p.y)];
        const edge=side>0?Math.max(...heights):Math.min(...heights);
        const sameSide=b=>side>0?b[1]>=edge:b[3]<=edge;
        return sameSide(boxAt(y))?y:placeLabel(positions,boxAt,b=>clear(b)&&(fy===undefined||!hit(b,finBox(fy))),sameSide);
      }
      sy=keepSide(sy,start,startBox,main[0]);
      ey=keepSide(ey,end,endBox,lastP);
    }
    return {sy,ey,fy};
  }
  // 위 자리에서 본체가 면의 영역에 들어가면, 곡선 자체와 만나지 않아도 면에 통째로 가릴 수 있다.
  function coversArea(box){
    const [l,t,r,b]=box,left=Math.max(l,drawStart.x),right=Math.min(r,drawEnd.x);
    if(left>=right||b<0||t>H)return false;
    if(mainCurves.some(q=>curveHits(q,box)))return true;
    const x=(left+right)/2,q=mainCurves.find(q=>q[3].x>=x);
    let a=0,z=1;
    for(let i=0;i<14;i++){const m=(a+z)/2;if(at(q,m).x<x)a=m;else z=m;}
    return b>=at(q,(a+z)/2).y;
  }
  let place=candidates[0]??down,front=false,tipShift=0,tipDrop=0;
  {
    // 현재가와 선택한 완료·미완료 칩 말풍선의 본체와 꼬리를 함께 검사한다. 고정 글자의 기존 자리를 먼저 존중하고,
    // 피할 수 있으면 평단·기준가 곡선과 점 모두를 피한다. 불가피한 위 자리는 면 앞으로 올린다.
    const initial=labels(),fixed=[[initial.sy,startBox],[initial.ey,endBox],[initial.fy,finBox]]
      .filter(([y])=>y!==undefined).map(([y,box])=>box(y));
    const options=candidates.map(candidate=>{
      const [side,box]=candidate,[l,t,r,b]=box,pad=[l-1.5,t-1.5,r+1.5,b+1.5]; // 평단점 테두리와 좌표 반올림까지
      const cover=side==="up"&&coversArea([l-1,t-1,r+1,b-5]); // 꼬리만 면에 닿는 기존 겹침은 유지
      const marks=dotBoxes.filter(dot=>hit(pad,dot)).length+avgCurves.filter(q=>curveHits(q,pad)).length;
      const texts=fixed.filter(label=>hit(pad,label)).length;
      const blocked=side!=="up"&&mainCurves.some(q=>curveHits(q,pad));
      return {candidate,cover,marks,texts,blocked,overflow:b>H};
    });
    const safe=options.filter(o=>!o.overflow&&!o.marks&&!o.blocked);
    const chosen=safe.find(o=>!o.cover&&!o.texts)??safe.find(o=>!o.cover)??safe.find(o=>!o.texts)??safe[0]??
      options.reduce((best,o)=>{
        const score=o=>Number(o.overflow)*1000+o.marks*20+o.texts*3+Number(o.cover||o.blocked);
        return !best||score(o)<score(best)?o:best;
      },null);
    // 지난 구간까지 포함한 평단 선이 위·옆을 막을 수 있다. 아래 후보가 안전하지만
    // 칩 줄에 닿으면 필요한 높이만 확보한다.
    const lower=!safe.length&&sel===null&&history.length&&options.find(o=>o.candidate===down&&o.overflow&&!o.marks&&!o.blocked);
    if(lower){place=down;H=Math.ceil(down[1][3]+3);}
    else if(!safe.length&&mk.historical){
      // 완료 칩에서는 먼저 아래의 빈 자리를 확인해 평단 선을 가리지 않는다.
      const [l,t,r,b]=down[1];
      tipShift=Math.max(-4-l,Math.min(0,W+4-r));
      const l2=l+tipShift,r2=r+tipShift;
      const limit=Math.max(0,Math.ceil(Math.max(H,...curves.flatMap(q=>q.map(p=>p.y)))+4-t));
      const clearBelow=offset=>{
        const box=[l2-2,t+offset-2,r2+2,b+offset+2];
        return !dotBoxes.some(dot=>hit(box,dot))&&!curves.some(q=>curveHits(q,box));
      };
      while(tipDrop<limit&&!clearBelow(tipDrop))tipDrop++;
      place=["down",[l2,t+tipDrop,r2,b+tipDrop]];
      H=Math.max(H,Math.ceil(place[1][3]+3));
    }
    else if(chosen){
      place=chosen.candidate;front=place[0]==="up"&&(chosen.cover||chosen.marks>0);
      if(chosen.overflow)H=Math.ceil(place[1][3]+3);
    }
    else{
      tipShift=Math.max(-4-down[1][0],Math.min(0,W+4-down[1][2]));
      if(tipShift)place=["down",down[1].map((v,i)=>i%2?v:v+tipShift)];
      H=Math.max(H,Math.ceil(place[1][3]+3));
    }
  }
  const area=`${mainD} L${f(drawEnd.x)} ${H} L${f(drawStart.x)} ${H}Z`;
  tipBox=place[1];
  const {sy,ey,fy}=labels(true);
  let marks="";
  const avgCaption=avgEnd&&fy===undefined?`<p class="bp-average-note">최종 평단(보유 포함) <b>${escA(avgPt(avg.end,avg.exact?.end))}</b></p>`:"";
  if(sy!==undefined)marks+=txt(2,sy,escA(startText),"bp-t mint","start");
  if(ey!==undefined)marks+=txt(W,ey,escA(endText),`bp-t ${complete?"mint":"blue"}`,"end");
  if(avgEnd){const e=avgEnd;
    marks+=`<circle cx="${fx(e.x)}" cy="${f(e.y)}" r="3.6" class="bp-avg-dot"/>`+(fy===undefined?"":txt(W,fy,escA(finText),"bp-t mint","end"));}
  if(avgMark)marks+=`<circle cx="${fx(avgMark.x)}" cy="${f(avgMark.y)}" r="3.6" class="bp-avg-dot"/>`;
  marks+=`<circle cx="${fx(mk.x)}" cy="${f(mk.y)}" r="12" class="bp-halo ${mk.tone}"/><circle cx="${fx(mk.x)}" cy="${f(mk.y)}" r="6.5" class="bp-core ${mk.tone}"/>`;
  const pos=`left:${((mk.x+tipShift)/W*100).toFixed(2)}%`;
  const tip=`<div class="bp-tip ${place[0]==="up"?align:place[0]==="down"?`${align} below`:place[0]}${front?" front":""}" style="${pos};top:${((mk.y+tipDrop)/H*100).toFixed(2)}%${tipShift?`;--bp-tip-arrow-shift:${f(-tipShift)}px`:""}"><b>${escA(priceText)}</b>${avgText?`<span>${escA(avgText)}</span>`:""}<i aria-hidden="true"></i></div>`;
  const label=p=>p.gr.key==="end"?"목표가":p.row.line?bpShort(movingLineText(p.row.line.line)):movingLineText(p.row.label);
  // x축 회차 칩(버튼): 고른 회차(없으면 강조) → 처음 → 끝 → 나머지 순으로, 그래프 실제 폭 기준 글자 너비를 어림해 이미 놓인 칩과 겹치지 않는 것만 둔다.
  const tick=k=>({k,done:groupDone(pts[k].gr.rows),text:label(pts[k])});
  const cw=W,tickW=t=>[...t].reduce((n,ch)=>n+(/[가-힣]/.test(ch)?12:7),0)+18;
  const span=t=>{const w=tickW(t.text),c=X(t.k)/W*cw,a=t.k===0?.25:t.k===n-1?.75:.5;return [c-w*a,c+w*(1-a)];};
  const shown=[];for(const k of [sel??ai,0,n-1,...pts.map((_,k)=>k)])if(k>=0&&!shown.some(t=>t.k===k)){const t=tick(k),[l,r]=span(t);if(shown.every(o=>{const [ol,or]=span(o);return r+4<=ol||or+4<=l;}))shown.push(t);}
  const ticks=shown.sort((a,b)=>a.k-b.k).map(t=>{
    const cls=["bp-x",t.k===0&&"first",t.k===n-1&&"last",t.done&&"done",t.k===sel&&`sel ${toneOf(t.k)}`].filter(Boolean).join(" ");
    return `<button class="${cls}" type="button" data-curve-pick="${t.k}" data-curve-plan="${escA(id)}" data-curve-row="${escA(t.k===sel&&typeof pick==="string"?pick:pts[t.k].row.key)}" aria-pressed="${t.k===sel}" aria-label="${escA(t.text)} 기준가${pastOf(pts[t.k])||avgOf(pts[t.k])>0?"와 보유 포함 평단":""} 보기${t.done?" · 매수 완료":""}" style="left:${(X(t.k)/W*100).toFixed(2)}%">${escA(t.text)}</button>`;
  }).join("");
  const areaTop=f(Math.min(...main.map(p=>p.y),current?.y??BOT)/H*100),areaStart=f((split-blend)/W*100),areaEnd=f((split+blend)/W*100);
  // 선 그라데이션의 경계는 기준가 범위(L~W-R), 면 마스크는 카드 폭 전체(0~W)의 백분율이다.
  const areaOffset=p=>p===0?0:p===100?100:(L+(W-L-R)*p/100)*100/W;
  const bandArea=(kind,wantDone)=>{
    const stops=bands.flatMap(({from,to,done})=>[from,to].map(x=>`${done===wantDone?"#000":"transparent"} ${areaOffset(x).toFixed(3)}%`));
    return `<span class="bp-area-${kind}" style="--bp-area-mask:linear-gradient(to right,${stops.join(",")})"></span>`;
  };
  const areaFill=`<div class="bp-area" aria-hidden="true" style="clip-path:url(#bpAreaClip);--bp-area-top:${areaTop}%;--bp-area-start:${areaStart}%;--bp-area-end:${areaEnd}%">
    ${bands?bandArea("done",true)+bandArea("next",false):`${split>main[0].x+.5?'<span class="bp-area-done"></span>':""}
    ${split<drawEnd.x-.5?'<span class="bp-area-next"></span>':""}`}
  </div>`;
  return `<section class="card bp-chart" aria-label="회차 기준가 곡선"><button class="bp-chart-reset" type="button" data-curve-reset="${escA(id)}" aria-label="현재가 보기"></button>${lines?"":'<h2 class="bp-chart-title">회차 기준가</h2>'}<div class="bp-plot">${tip}${areaFill}<svg class="bp-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${n}개 지점의 기준가 곡선${avgD?`과 보유 포함 평단`:""}"><defs><linearGradient id="bpStroke" gradientUnits="userSpaceOnUse" x1="${L}" x2="${W-R}" y1="0" y2="0">${stroke}</linearGradient><clipPath id="bpAreaClip" clipPathUnits="objectBoundingBox"><path transform="scale(${1/W} ${1/H})" d="${area}"/></clipPath></defs>${avgD?`<path d="${avgD}" class="bp-avg"/>`:""}<path d="${mainD}" class="bp-line" stroke="url(#bpStroke)"/>${marks}</svg></div><div class="bp-xaxis">${ticks}</div>${avgCaption}${fallback}</section>`;
}
// 상자 색 흐름(css/purchases.css "분할매수 제목 줄·상자 색 흐름"·"분할매수 체크 한 상자"). 요약 위 불빛 구간(hold, 짧은 요약은 60%) 아래부터
// 체크 상자 60% 지점까지를 1로 보고, 상자 경계(f1·f2)와 곡선 면 위·아래(a0·a1)의 위치를 실제 높이 비율로 구한다. 상자 사이 여백은 넣지 않는다.
// areaTop·areaBottom은 곡선 상자 안의 위치 비율(0~1). 잴 수 없는 높이(숨은 탭의 0 등)는 null이며 화면 값을 바꾸지 않는다.
function purchaseFlowStops({sum,mid=0,table,areaTop=null,areaBottom=null,hold=94}){
  if(!(sum>0&&table>0&&mid>=0))return null;
  const round=v=>Math.round(v*1e4)/1e4,keep=Math.min(hold,sum*.6),span=sum-keep+mid+table*.6;
  const f1=(sum-keep)/span,f2=(sum-keep+mid)/span;
  const at=(y,edge)=>mid>0&&Number.isFinite(y)?f1+(f2-f1)*Math.min(1,Math.max(0,y)):edge;
  return {hold:round(keep/sum*100),f1:round(f1),f2:round(f2),a0:round(at(areaTop,f1)),a1:round(at(areaBottom,f2))};
}
let purchaseFlowObserver=null;
function purchaseFlowBoxes(){
  const bp=el("buysView")?.querySelector?.(".bp"),boxes=[...(bp?.children??[])],find=sel=>boxes.find(x=>x.matches?.(sel))??null;
  const sum=find(".card.bp-sum"),mid=find(".card.bp-chart,.card.purchase-price-chart"),table=find("#purchaseTable");
  return sum&&table?{bp,sum,mid,table,area:mid?.querySelector?.(".bp-area")??null}:null;
}
function syncPurchaseFlow(){
  const boxes=purchaseFlowBoxes();if(!boxes)return;
  const rect=x=>x.getBoundingClientRect(),mid=boxes.mid?rect(boxes.mid):null,area=mid?.height>0&&boxes.area?rect(boxes.area):null;
  const inMid=y=>area?(y-mid.top)/mid.height:null;
  const stops=purchaseFlowStops({sum:rect(boxes.sum).height,mid:mid?.height??0,table:rect(boxes.table).height,areaTop:inMid(area?.top),areaBottom:inMid(area?.bottom)});
  if(!stops)return;
  const style=boxes.bp.style;
  for(const [key,value] of Object.entries({...stops,hold:`${stops.hold}%`})){
    const name=`--bp-flow-${key}`;
    if(style.getPropertyValue(name)!==String(value))style.setProperty(name,String(value));
  }
}
// 그릴 때마다 새 상자를 다시 관찰한다. 펼치기·글꼴 로드·폭 변경·탭 표시로 높이가 바뀌면 비율을 다시 잰다.
function watchPurchaseFlow(){
  syncPurchaseFlow();
  if(typeof ResizeObserver!=="function")return;
  purchaseFlowObserver??=new ResizeObserver(()=>syncPurchaseFlow());
  purchaseFlowObserver.disconnect();
  const boxes=purchaseFlowBoxes();
  if(boxes)for(const box of [boxes.sum,boxes.mid,boxes.table,boxes.area])if(box)purchaseFlowObserver.observe(box);
}
// 행 계산은 화면과 잠금 대기 뒤 실행할 확정 입력이 같이 쓴다. 이 함수는 DOM을 건드리지 않는다.
function purchaseRowsFor(it,s,selection,trade,cur){
  const plan=it.buyPlan,lines=plan.lines,target=targetsOf(it,plan,s)[0];
  return lines?selection.rows.map(r=>{
      const key=`buy:${it.id}:${r.key}`, b=purchaseBuys(plan)[r.key], fill=b?null:purchaseTrackingFill(r,it,prices,s.fx,cur,trade.target);
      const shares=b?recordedShares(key,b):0, plannedShares=b?finite(b.plannedShares)??shares:fill?.shares??null;
      const saved=b?recordedTarget(it,b,key):{targetId:target?.it.id,found:target,tradeItem:trade.target};
      const row={key,attr:`data-key="${escA(r.key)}"`,label:purchaseLineLabel(r),price:r.price,shares,plannedShares,amount:b?r.amount:fill?.actual??r.amount,done:r.done,execPending:r.done&&b?.execPending===true,recorded:!!b,actual:r.actual??0,line:r,fill,tradeTicker:b?.tradeTicker||fill?.tradeTicker,...saved};return row;})
      :(Array.isArray(plan.stages)?plan.stages:[]).map((x,i)=>{
        const key=`buy:${it.id}:${x.id||`#${i}`}`, recorded=purchaseStageRecorded(x), tracking=(tracksETF(it)||trade.target.id!==it.id)&&!recorded;
        // 옛 부분 체결에 계획 수량이 없으면 지금 기준가나 체결 수량으로 남은 목표를 만들지 않는다.
        const unknownTarget=!!x.partial&&plus(x.price)!==null&&finite(x.plannedShares)===null;
        const inferred=tracking?purchaseTrackingFill(x,it,prices,s.fx,cur,trade.target):!x.done&&!unknownTarget&&purchasePlannedShares(x)===null?purchaseFill(x,cur,s.fx,unitOf(it)):null;
        // 완료·미반영 기록에서 보충한 수량은 확인된 계획 상한이 아니다.
        const unknownDoneTarget=x.done&&finite(x.plannedShares)===null&&!purchaseReflectionKnown(doc.allocation?.trades?.[key]);
        const plannedShares=unknownTarget||unknownDoneTarget?null:tracking?inferred?.shares??null:purchasePlannedShares(x)??inferred?.shares??null, shares=recorded?recordedShares(key,x):0;
        const saved=recorded?recordedTarget(it,x,key):{targetId:target?.it.id,found:target,tradeItem:trade.target};
        const row={key,attr:`data-stage="${i}"`,label:`${i+1}차`,price:finite(x.price),shares,plannedShares,amount:purchaseStageRemaining(x),done:!!x.done,execPending:!!x.done&&x.execPending===true,recorded,actual:recorded?finite(x.actual)??Math.max(0,finite(x.amount)||0):0,stage:x,unknownTarget,fill:inferred,tradeTicker:x.tradeTicker||inferred?.tradeTicker,...saved};return row;});
}
// 현재가에서 기준가까지 남은 %(부호 포함). 요약 카드의 다음 회차, 회차표 상태 칸, 모바일 계획 목록이 같은 값을 쓴다.
const purchaseGapText=(price,now)=>{const gap=(price/now-1)*100;return `${bpSign(gap)}${(Math.abs(gap)<1?nf2:nf1).format(Math.abs(gap))}%`;};
// 현재가 기준 회차 상태(도달 판정과 다음 회차). 상세 화면과 모바일 계획 목록이 같은 판단을 쓴다.
// 다음 회차: 미완료·미도달이며 수량·가격이 있는 회차 중 이동평균선 돌파는 가격 순서의 첫 회차, 직접 입력은 현재가에 가장 가까운 가격.
function purchaseRoundState(rows,now,up,lines){
  const due=r=>now!==null&&!r.done&&r.plannedShares>0&&r.price>0&&(up?now>=r.price:now<=r.price);
  const upcoming=now!==null?rows.filter(r=>!r.done&&r.plannedShares>0&&r.price>0&&!due(r)):[];
  const next=lines?upcoming[0]:upcoming.sort((a,b)=>Math.abs(a.price-now)-Math.abs(b.price-now))[0];
  return {due,upcoming,next,dueRows:rows.filter(r=>!r.recorded&&due(r))};
}
// 도달 회차 이름: 같은 선(직접 입력은 전체)의 3회까지는 '125일선 1·2차'로 묶고, 그 밖에는 첫 회차와 나머지 수로 줄인다.
function purchaseDueNames(rows){
  const names=rows.map(r=>movingLineText(r.label)),parts=names.map(name=>/^(.*?)(\d+)차$/.exec(name));
  if(names.length>1&&names.length<=3&&parts.every(m=>m&&m[1]===parts[0][1]))return `${parts[0][1]}${parts.map(m=>m[2]).join("·")}차`;
  return `${names[0]}${names.length>1?` 외 ${names.length-1}회`:""}`;
}
// 모바일 계획 목록 한 줄에 쓸 상태. group: due 살 차례·run 진행·wait 매수대기·done 완료, rank: 기준가까지 가까운 순서, end: 오른쪽 내용의 종류.
function purchasePlanGlance(it,s,p,showGoal){
  const plan=it.buyPlan;
  if(plan.wait){
    const info=purchaseWaitInfo(plan,waitEntry(it)),line=movingLineText(info.line),waiting=line?`${line}까지 기다림`:"기준선 미입력";
    if(info.reached)return {group:"due",rank:0,sub:`${line} 도달`,end:"due",text:"도달"};
    if(info.gapPct===null)return {group:"wait",rank:Infinity,sub:waiting,end:"note",text:"시세 대기"};
    return {group:"wait",rank:Math.abs((info.price/info.current-1)*100),sub:waiting,end:"gap",text:purchaseGapText(info.price,info.current),way:"내리면 매수"};
  }
  if(showGoal)return {group:"done",rank:0,sub:"",end:"done",text:"목표 도달"};
  const count=p.count?`${p.done}/${p.count}회`:"",fill=p.count?p.done/p.count:0;
  if(p.count&&p.done===p.count)return {group:"done",rank:0,sub:"",end:"done",text:"매수 완료"};
  const lines=plan.lines,entry=lines?lineEntry(it):null,trade=lineOptions(it),cur=planCurrency(plan,it);
  const q=lines?purchaseLineCurrentQuote(it,entry,cur):currentQuote(it),now=q&&q.currency===cur?q.close:null,up=purchaseDirection(plan)==="up";
  const selection=lines?purchaseLineSelection(plan,entry,trade):{rows:[],skipped:[]},rows=purchaseRowsFor(it,s,selection,trade,cur);
  const {next,dueRows}=purchaseRoundState(rows,now,up,lines),partial=rows.filter(r=>r.recorded&&!r.done).length;
  const sub=(...parts)=>[...parts,count,partial?`부분 체결 ${partial}회`:""].filter(Boolean).join(" · ");
  if(dueRows.length)return {group:"due",rank:0,fill,sub:sub(purchaseDueNames(dueRows)),end:"due",text:`${dueRows.length}회 도달`};
  if(next)return {group:"run",rank:Math.abs((next.price/now-1)*100),fill,sub:sub(`다음 ${movingLineText(next.label)}`),end:"gap",text:purchaseGapText(next.price,now),way:next.price>=now?"오르면 매수":"내리면 매수"};
  return {group:"run",rank:Infinity,fill,sub:sub(),end:"note",text:lines&&!(lines.budget>0)?"예산 대기":now===null||!p.count?"시세 대기":"대기"};
}
const PLAN_GROUPS=[["all","전체"],["due","살 차례"],["run","진행"],["wait","대기"],["done","완료"]];
const PLAN_CHECK='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5 9.5 18 20 6.5"/></svg>';
// 모바일 계획 목록 창. 순서는 살 차례 → 기준가에 가까운 순 → 완료이고, 묶음 안에서는 자산 배분 순서를 유지한다. 저장된 순서는 바꾸지 않는다.
// PC 옆 목록과 같은 id(purchasePlans·addPurchase·purchasePlanSearch·purchaseList·purchasePlanNone·purchaseSaveStatus)를 써서 누르기·검색·저장 상태를 같은 코드로 잇는다.
function purchasePlanSheet(rows){
  const size=group=>group==="all"?rows.length:rows.filter(r=>r.glance.group===group).length;
  if(!size(purchasePlanGroup))purchasePlanGroup="all"; // 거르던 묶음이 시세로 비면 전체로 돌아간다
  const end=({end:kind,text,way})=>kind==="due"?`<b class="ps-pill"><i></i>${text}</b>`:kind==="done"?`<span class="ps-done">${PLAN_CHECK}${text}</span>`:kind==="gap"?`<b class="ps-gap">${text}</b><small>${way}</small>`:`<span class="ps-note">${text}</span>`;
  // 묶음(살 차례·완료 등)은 칸(.plan-cell)에만 적는다. 버튼의 클래스로 적으면 누르는 사이 기록이 바뀌었을 때 같은 버튼으로 이어지지 않는다(purchaseAccountAction의 key).
  const row=({it,name,code,words,title,active,glance})=>{
    const sub=[code,glance.sub].filter(Boolean).join(" · ");
    return `<div class="plan-cell" data-plan-search="${escA(words)}" data-plan-group="${glance.group}"${glance.fill?` style="--ps-fill:${(glance.fill*100).toFixed(1)}%"`:""}><button class="ps-row${active?" active":""}" type="button" data-purchase-select="${escA(it.id)}" aria-pressed="${active}" aria-controls="purchaseMain" title="${escA(title)}"><span class="ps-main"><span class="ps-name"><strong>${escA(name)}</strong>${active?'<em>보는 중</em>':""}</span>${sub?`<span class="ps-sub">${escA(sub).replace(/선 ([\d·]+)차/g,"선 <i>$1<s>차</s></i>")}</span>`:""}</span><span class="ps-end">${end(glance)}</span></button></div>`;
  };
  const chips=PLAN_GROUPS.filter(([key])=>size(key)).map(([key,label])=>`<button type="button" data-plan-filter="${key}" aria-pressed="${key===purchasePlanGroup}">${label} <b>${size(key)}</b></button>`).join("");
  return `<section class="plan-sheet${purchaseSheetEnter?" enter":""}" id="purchasePlans" role="dialog" aria-modal="true" aria-labelledby="purchaseSheetTitle" tabindex="-1">
    <div class="ps-head" id="purchaseSheetHead"><button class="ps-grab" type="button" id="purchaseSheetClose" aria-label="계획 목록 닫기"><i></i></button><div class="ps-title"><h2 id="purchaseSheetTitle"><span id="purchaseSheetName">분할매수</span> <b id="purchaseSheetCount">${rows.length}</b></h2><button class="ps-add" type="button" id="addPurchase" aria-label="새 분할매수 계획 추가">＋ 추가</button></div></div>
    <div class="ps-chips" role="group" aria-label="계획 거르기">${chips}</div>
    <div class="ps-body" id="purchaseSheetBody"><div id="purchaseList" class="ps-list">${rows.map(row).join("")}</div>${rows.length>1?'<p class="plan-none" id="purchasePlanNone" hidden>검색한 계획이 없습니다.</p>':""}<p class="hint purchase-save-status" id="purchaseSaveStatus" role="status"></p></div>
    <div class="ps-foot">${rows.length>1?`<label class="ps-search"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 3.5a7 7 0 1 0 0 14a7 7 0 1 0 0-14M15.8 15.8 21 21"/></svg><input type="search" id="purchasePlanSearch" value="${escA(purchasePlanQuery)}" placeholder="종목·계좌·코드 검색" aria-label="저장된 계획 검색" autocomplete="off" enterkeyhint="search"><button class="ps-clear" type="button" id="purchasePlanClear" aria-label="검색어 지우기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5 19 19M19 5 5 19"/></svg></button></label>`:""}</div></section>`;
}
// 검색어와 맞은 이름 글자를 <mark>로 감싼다. 이름은 글자로만 넣는다(HTML로 읽지 않음).
function markPlanName(cell,words){
  const box=cell.querySelector?.(".ps-name strong");if(!box?.replaceChildren)return;
  const name=box.textContent,low=name.toLowerCase(),hit=Array(name.length).fill(false);
  if(low.length===name.length)for(const w of words)for(let at=low.indexOf(w);at>=0;at=low.indexOf(w,at+1))hit.fill(true,at,at+w.length);
  const parts=[];for(let i=0;i<name.length;){let end=i+1;while(end<name.length&&hit[end]===hit[i])end++;
    const text=name.slice(i,end);if(hit[i]){const mark=document.createElement("mark");mark.textContent=text;parts.push(mark);}else parts.push(text);i=end;}
  box.replaceChildren(...parts);
}
// 창을 닫을 때 쓰는 화면 상태만 되돌린다(다시 그리기는 부른 쪽). 거르기·검색어·보던 위치는 다음에 열 때 처음부터 시작한다.
function endPurchasePlans(){
  purchasePlansOpen=false;purchaseListSession={};purchasePlanQuery="";purchasePlanGroup="all";purchaseSheetTop=0;
  const watcher=purchaseSheetWatcher;purchaseSheetWatcher=null;watcher?.destroy();
}
// 창이 열린 동안 초점은 창 안에만 둔다(aria-modal). Tab은 창의 처음과 끝을 잇고, 창 밖으로 간 초점은 창으로 되돌린다. 창 위에 뜬 대화상자(이름 변경 등)는 막지 않는다.
function keepPurchaseSheetFocus(e){
  if(!purchasePlansOpen||e.type==="keydown"&&e.key!=="Tab"||document.querySelector("dialog[open]"))return;
  const sheet=el("purchasePlans");if(!sheet?.contains)return;
  if(e.type==="focusin"){if(!sheet.contains(e.target))sheet.focus({preventScroll:true});return;}
  const stops=[...sheet.querySelectorAll("button,input")].filter(n=>n.getClientRects().length),at=stops.indexOf(document.activeElement);
  const next=e.shiftKey?at<=0&&stops.at(-1):(at<0||at===stops.length-1)&&stops[0];
  if(next){e.preventDefault();next.focus();}
}
// 열린 창을 다시 그리거나 PC 옆 목록으로 바꾸면 초점도 잇는다. 숨겨진 버튼·삭제되거나 모호해진 행에는 초점을 두지 않는다.
function purchaseSheetSpot(){
  const sheet=el("purchasePlans"),active=document.activeElement;if(!active||!sheet?.contains?.(active))return null;
  return {id:active.id,filter:active.dataset?.planFilter,target:purchaseListRows.get(active),scrollTop:el("purchaseSheetBody")?.scrollTop,from:active.selectionStart,to:active.selectionEnd};
}
function restorePurchaseSheetSpot(spot,fallback,desktop=false){
  const sheet=el("purchasePlans"),visible=n=>!!n&&(!n.getClientRects||n.getClientRects().length>0);
  // 모바일 목록은 보던 스크롤 위치를 우선한다. 정렬로 행이 목록의 가시 범위 밖에 갔으면 창에 초점을 둔다.
  const rowVisible=n=>{
    if(!visible(n))return false;
    if(desktop)return true;
    const body=el("purchaseSheetBody")?.getBoundingClientRect?.(),r=n.getBoundingClientRect?.();
    return !body||!r||r.bottom>body.top&&r.top<body.bottom;
  };
  let next=null;
  if(spot?.target){
    const rows=[...sheet.querySelectorAll("[data-purchase-select]")].filter(n=>rowVisible(n)&&samePurchaseListTarget(spot.target,purchaseListRows.get(n)?.record));
    if(rows.length===1)next=rows[0];
  }else if(spot?.id&&(!desktop||spot.id==="purchasePlanSearch"||spot.id==="addPurchase")){
    const control=el(spot.id);if(sheet?.contains?.(control)&&visible(control))next=control;
  }else if(!desktop&&spot?.filter)next=[...sheet.querySelectorAll("[data-plan-filter]")].find(n=>visible(n)&&n.dataset.planFilter===spot.filter);
  if(desktop&&spot?.target&&next){
    // 옆 목록의 스크롤만 옮겨 초점 행을 보이게 한다(keepPlanListView와 같은 경계). 페이지 스크롤은 건드리지 않는다.
    const list=el("purchaseList");
    if(list.scrollHeight>list.clientHeight){
      const box=list.getBoundingClientRect(),r=next.getBoundingClientRect(),pad=parseFloat(getComputedStyle(list).paddingTop)||0;
      if(r.top<box.top+pad)list.scrollTop-=box.top+pad-r.top;
      else if(r.bottom>box.bottom-pad)list.scrollTop+=r.bottom-box.bottom+pad;
    }
    const r=next.getBoundingClientRect?.();if(r&&typeof innerHeight==="number"&&(r.bottom<=0||r.top>=innerHeight))next=null;
  }
  (next||fallback)?.focus?.({preventScroll:true});
  if(next?.id==="purchasePlanSearch"&&spot.from!==null&&spot.from!==undefined)next.setSelectionRange?.(spot.from,spot.to);
}
// PC에서 좁힌 창을 넓히면 목록 창을 닫고 옆 목록으로 돌아간다(찾던 검색어와 초점은 그대로). 휴대폰을 가로로 돌려 넓어진 것은 닫지 않는다.
function leavePurchaseSheetOnPC(){
  if(!purchasePlansOpen||matchMedia("(max-width:700px)").matches||!matchMedia("(hover:hover) and (pointer:fine)").matches)return;
  const query=purchasePlanQuery,spot=purchaseSheetSpot();
  endPurchasePlans();purchasePlanQuery=query;purchasePointerDown=false;render();
  if(document.querySelector("dialog[open]"))return;
  restorePurchaseSheetSpot(spot,el("purchasePlansToggle")||el("addPurchase"),true);
}
// 화면 키보드가 올라오면 아래 검색칸이 가려지지 않게 창 아래를 키보드 위로 올린다. 두 손가락으로 확대한 동안은 키보드로 보지 않는다.
function fitPurchaseSheet(){
  const sheet=el("purchasePlans"),view=typeof visualViewport==="undefined"?null:visualViewport;
  if(!purchasePlansOpen||!view||!sheet?.style?.setProperty)return;
  const zoomed=view.scale>1.01,hidden=zoomed?0:Math.max(0,innerHeight-view.height-view.offsetTop);
  sheet.style.setProperty("--ps-keyboard",`${hidden>80?Math.round(hidden):0}px`);
  sheet.style.setProperty("--ps-shift",`${zoomed?0:Math.max(0,Math.round(view.offsetTop))}px`);
}
// 손잡이·제목을 아래로 끌면 창이 따라 내려오고, 90px 넘게 내리면 그 자리에서 닫는다.
function bindPurchaseSheetDrag(close){
  const head=el("purchaseSheetHead"),sheet=el("purchasePlans");if(!head||!sheet?.style)return;
  let from=null,dy=0;const reset=()=>{from=null;dy=0;sheet.style.transform="";};
  head.ontouchstart=e=>{if(e.touches.length===1)from=e.touches[0].clientY;else reset();};
  head.ontouchmove=e=>{if(from===null)return;dy=Math.max(0,e.touches[0].clientY-from);if(dy&&e.cancelable)e.preventDefault();sheet.style.transform=dy?`translateY(${dy}px)`:"";};
  head.ontouchcancel=reset;head.ontouchend=()=>{if(dy>90)close();else reset();};
}
function purchaseRowStamp(record,r){
  const plan=record.buyPlan,{stages,buys,...settings}=plan;
  return JSON.stringify([record.ticker,record.tradeTicker,settings,r.line?purchaseBuys(plan)[r.line.key]:r.stage,
    r.price,r.shares,r.plannedShares,r.actual,r.targetId,r.line?.next,r.fill,r.amount,doc.allocation?.trades?.[r.key]]);
}
function refreshPurchaseHandoff(edit,rows,record){
  const handoff=purchaseSavingTab??purchaseHandoff;
  if(handoff?.edit!==edit)return;
  const item=record??uniqueItem(handoff.target?.record?.id)?.it;
  if(!item?.buyPlan||!handoff.target){handoff.rebound=null;return;}
  if(!rows){
    const plan=item.buyPlan,trade=lineOptions(item),s=allocationSummary(doc.allocation,prices);
    rows=purchaseRowsFor(item,s,plan.lines?purchaseLineSelection(plan,lineEntry(item),trade):null,trade,planCurrency(plan,item));
  }
  const target=rows.find(r=>r.key===handoff.target.key);
  handoff.rebound=target&&purchaseRowStamp(item,target)===handoff.target.stamp?item:null;
}
function currentPurchaseEditRows(item,summary=allocationSummary(doc.allocation,prices)){
  const plan=item.buyPlan,trade=lineOptions(item);
  return purchaseRowsFor(item,summary,plan.lines?purchaseLineSelection(plan,lineEntry(item),trade):null,trade,planCurrency(plan,item));
}
function renderPurchases(replay,priorSheetSpot){
  if(!replay){
    if(typeof goldEstimate==="object")goldEstimate.check();
    // 터치·차트 조작 중에는 그리기를 미뤄 누른 버튼을 보존한다.
    if(purchasePointerDown||purchaseChartDragging){redrawLater=true;return;}
    redrawLater=false;purchaseActions=new Map();
  }
  doc=assetStore.doc;prices=assetStore.prices;
  if(!replay)refreshOpenPurchaseLines();
  const items=purchaseItems(),plans=items.filter(({it})=>it.buyPlan),rowData=new Map();
  if(!replay&&typeof uiFolds==="object"&&purchaseFoldWritesCurrent())for(const kind of ["accounts","completed"])
    uiFolds.prune("purchase."+kind+".",plans.map(({it})=>purchaseFoldKey(kind,it.id)));
  const selected=pickPurchase(plans),s=allocationSummary(doc.allocation,prices);
  if(replay){
    // 같은 탭의 앞 저장이 문서를 복제한 경우에도 최신 행과 원장으로만 반영한다.
    // 새 사용자의 입력·한글 조합은 실제 DOM을 한 번도 바꾸지 않아 보존된다.
    const {field,id,prior,value,priceEdit}=replay,it=uniqueItem(id)?.it,plan=it?.buyPlan;
    if(plan&&!plan.wait&&selected?.it===it){
      const rows=currentPurchaseEditRows(it,s);
      const key=inputKey(id,field,plan),r=rows.find(row=>row.key===key);
      if(r&&key===prior?.key&&purchaseRowStamp(it,r)===prior.stamp){
        refreshPurchaseHandoff(field,rows,it);
        return priceEdit?repriceFill(field,id,value):fillShares(id,r,value);
      }
    }
    alert("편집 중 회차나 계획이 변경되었습니다. 새 기록을 확인한 뒤 다시 입력해 주세요.");
    return rejectPurchaseEdit();
  }
  const view=el("buysView");
  const activeId=selected?.it.id&&purchaseById(plans,selected.it.id)===selected?selected.it.id:null;
  if(purchaseAccountDeletingId!==activeId)purchaseAccountDeletingId=null;
  if(priceChartState&&(priceChartState.id!==activeId||priceChartState.ticker!==selected?.it.ticker))priceChartState=null;
  let chartOptions=null;
  const summaries=plans.map(({it})=>purchaseSummary(it.buyPlan,lineEntry(it),lineOptions(it)));
  const currentNotes=new Map(plans.map(({it})=>[it.id,purchaseNotes(it.buyPlan,it)]));cleanDismissedNotes(currentNotes);
  const card=({g,it})=>{
    if(it.buyPlan.wait)return waitCard({g,it},s,currentNotes.get(it.id));
    const plan=it.buyPlan, lines=plan.lines, entry=lines?lineEntry(it):null, trade=lineOptions(it),p=purchaseSummary(plan,entry,trade), id=escA(it.id);
    const cur=planCurrency(plan,it), q=lines?purchaseLineCurrentQuote(it,entry,cur):currentQuote(it), now=q&&q.currency===cur?q.close:null, up=purchaseDirection(plan)==="up";
    const pt=v=>priceText(v,cur),kind=purchaseQuoteKind(it.ticker),wholeDollar=kind==="코인"&&cur==="USD",rowPt=v=>wholeDollar?`$${nf1.format(Math.round(v))}`:pt(v), alertable=purchaseAlertable(it);
    // 회차 줄(두 방식 공통 모양): 이동평균선 돌파는 키(data-key), 직접 입력은 순번(data-stage)으로 체크·체결을 저장한다.
    const selection=lines?purchaseLineSelection(plan,entry,trade):{rows:[],skipped:[]},skippedKeys=new Set(selection.skipped.map(r=>r.key));
    const availableLevels=lines?purchaseLineLevels(lines,entry).filter(r=>!skippedKeys.has(r.key)):[];
    const rows=purchaseRowsFor(it,s,selection,trade,cur);
    for(const r of rows)rowData.set(r.key,r);
    const orderNow=now,{due,upcoming,next,dueRows}=purchaseRoundState(rows,now,up,lines);
    const orderReason=(r,action)=>lines?purchaseOrderReason(rows,r,orderNow,action,lines):"";
    const priced=rows.some(r=>r.price>0);
    const budgetMissing=!!lines&&!(lines.budget>0),targetReached=!!lines&&p.remaining===0&&purchaseAllocationSummary(doc.allocation,prices,it,plan,s).buyable===0;
    const status=p.count&&p.done===p.count?"매수 완료":p.done||p.actual>0||rows.some(r=>r.recorded)?"진행 중":targetReached?"목표 도달":budgetMissing?"예산 확인 필요":!priced?"기준가 대기":"매수 전";
    const open=rows.filter(r=>!r.done);
    const sharesKnown=rows.length>0&&rows.every(r=>r.plannedShares!==null&&(!r.recorded||r.shares!==null)),filledShares=rows.reduce((n,r)=>n+(r.shares||0),0),remainingShares=open.reduce((n,r)=>n+Math.max(0,(r.plannedShares||0)-(r.shares||0)),0);
    const gapText=r=>purchaseGapText(r.price,now);
    const gap=next?(next.price/now-1)*100:0;
    const nextGap=now!==null&&next?{label:`다음 ${escA(movingLineText(next.label))}까지`,text:gapText(next),dir:gap>0?"up":gap<0?"down":""}:null;
    const names=lines?purchaseLineNames(lines):[],waitingLast=!!lines&&!plus(lines.end)&&!lineKnown(lines,entry).includes(names.at(-1));
    const partialCount=rows.filter(r=>r.recorded&&!r.done).length;
    // 회차표만 현재 범위 밖 체결을 맨 위로 모은다. 각 묶음 안의 순서와 계산·곡선·체결 대기 상자의 rows는 유지한다.
    const inScope=lines?purchaseLineOrderScope(lines):null;
    const oldRecord=r=>r.recorded&&!inScope(r.line);
    const tableRows=inScope?[...rows.filter(oldRecord),...rows.filter(r=>!oldRecord(r))]:rows;
    const completed=tableRows.filter(r=>r.done), canFold=completed.some(r=>!r.execPending);
    if(!canFold){
      openCompletedPurchases.delete(it.id);
      if(typeof uiFolds==="object"&&purchaseFoldWritesCurrent())uiFolds.remove(purchaseFoldKey("completed",it.id));
    }
    const completedOpen=canFold&&purchaseFoldOpen("completed",it.id,openCompletedPurchases);
    // 시세 대기·회차 간격 안내는 계획 진행 카드 아래쪽에 둔다(계산 요약 카드는 두지 않음).
    const waits=currentNotes.get(it.id);
    const alertOn=purchaseOnTickers().has(purchaseAlertTicker(it)),alertLine=purchaseCardSwitch(it,alertable,alertOn);
    // 새 체결이 들어갈 회차(미체결 → 없으면 부분 체결 → 모두 완료면 전체)의 계좌·ETF가 같으면 회차 위에 표시한다.
    // 보유는 새 체결이 반영될 계좌의 현재 수량·평가액을 읽기만 한다.
    // 미체결 회차의 예상액·잔액까지 같으면 '회당'으로 함께 올린다. 예상액·잔액은 실제 매수 코드가 계획 코드와 다를 때만 둔다(otherCode). 다른 계좌·ETF로 체결한 완료·부분 체결 회차만 회차 아래 작은 줄에 계좌를 둔다(실제 ETF 코드를 넣기 전에 같은 계좌로 체결한 옛 기록은 같은 계좌로 본다). 부분 체결의 남은 예상액은 회차마다 다르므로 비트코인 표는 회차 아래에, 그 밖의 표는 그 회차 상태 칸에 둔다(renderPurchases row leftText).
    const remainingOf=r=>r.plannedShares!==null?Number(Math.max(0,r.plannedShares-(r.shares||0)).toFixed(8)):null;
    const detailOf=r=>{
      const ticker=otherCode(it,r.tradeTicker)?r.tradeTicker:"",partial=r.recorded&&!r.done,remaining=remainingOf(r),expected=r.recorded?r.done?r.actual:r.shares>0&&remaining!==null?r.actual*remaining/r.shares:null:r.fill?.actual, remainder=ticker&&r.fill?.tradeTicker?Math.max(0,r.fill.budget-r.fill.actual):null;
      const amount=ticker?`${expected!==null&&expected!==undefined?`${r.done?"체결":partial?"남은 예상":"예상"} ${wonAmount(expected)}`:r.unknownTarget?"남은 수량 미확인":"가격 확인 필요"}${remainder!==null?` · 잔액 ${wonAmount(remainder)}`:""}`:"";
      return {group:r.found?r.found.g.name:"",name:r.found?r.found.it.name:"",ticker,amount};
    };
    const details=new Map(rows.map(r=>[r,detailOf(r)])),base=[rows.filter(r=>!r.recorded),open,rows].find(x=>x.length)||[],lead=base.length?details.get(base[0]):null;
    const sameTarget=(d,l)=>d.group===l.group&&d.name===l.name&&d.ticker===l.ticker,shared=lead&&(lead.name||lead.ticker)&&base.every(r=>sameTarget(details.get(r),lead))?lead:null;
    const openAmounts=new Set(rows.filter(r=>!r.recorded).map(r=>details.get(r).amount)),sharedAmount=shared&&openAmounts.size===1?[...openAmounts][0]:"";
    const summaryTarget=base.length?shared&&base[0].found:targetsOf(it,plan,s)[0];
    const heldItem=summaryTarget?.it,heldInfo=heldItem?allocationHoldingInfo(heldItem,s):null,heldText=heldInfo?heldInfo.shares!==null?heldInfo.quantityText:heldInfo.valuePending?"":`평가 ${heldInfo.valueText}`:"";
    const [expected, balance]=sharedAmount.replace(/^예상 /,"회당 ").split(" · ");
    const rowAmounts=new Set(base.map(r=>r.amount)),commonAmount=base[0]?.amount;
    const targetGroup=shared?shared.group:summaryTarget?.g.name||g.name;
    const targetCode=shared&&!shared.name?"":shared?.ticker||(heldItem?assetTradeTicker(heldItem):it.ticker);
    const targetMeta=[targetGroup,targetCode,expected||(shared&&rowAmounts.size===1&&commonAmount>0&&base.every(r=>r.plannedShares!==null)?`회당 ${wonAmount(commonAmount)}`:"")].filter(Boolean);
    const buyTarget=`<div class="purchase-check-target">
      <b class="purchase-target-name">${escA(shared?.name||shared?.ticker||heldItem?.name||it.name||it.ticker)}</b>${heldText?`<b class="buy-target-held">${escA(heldText)}</b>`:""}
      ${targetMeta.length?`<small class="buy-target-info">${targetMeta.map((t,i)=>`<span${i===0&&targetGroup?' class="cut"':""}>${escA(t)}</span>`).join("<span>·</span>")}</small>`:""}${balance?`<small class="purchase-target-balance">${escA(balance)}</small>`:""}
    </div>`;
    const assetQuoteNow=quoteOf(it),rawQuote=lines?purchaseLineQuote(stockEntry(priceDoc(),it.ticker),assetQuoteNow,cur):assetQuoteNow;
    const reference=rawQuote?.currency===cur?rawQuote.close:null;
    const accounts=targetsOf(it,plan,s),accountItems=accounts.map(r=>r.it);
    const measuredSnapshots=rows.map(r=>r.done?(r.line?purchaseBuys(plan)[r.line.key]:r.stage)?.completionSnapshot:null);
    const measured=measuredSnapshots.map(snapshot=>purchaseHistoricalAverage(snapshot,it,cur,reference,s.fx));
    const estimated=rows.some((r,i)=>r.done&&!measured[i])
      ?purchaseEstimatedSnapshots(rows,accountItems,s.fx,doc.allocation?.trades,typeof state==="object"&&Array.isArray(state.splitLog)?state.splitLog:[])
      :null;
    const past=rows.map((r,i)=>{
      if(!r.done)return null;
      if(measured[i])return measured[i];
      const value=purchaseHistoricalAverage(estimated?.snapshots.get(r.key),it,cur,reference,s.fx);
      return value?{...value,estimated:true}:null;
    });
    const pastAt=past.map(p=>Date.parse(p?.at));
    const historicalOf=new Map(rows.map((r,i)=>[r,past[i]]));
    const btcTable=rows.length>0&&rows.every(r=>unitOf(r.tradeItem)<1); // 모든 회차가 비트코인일 때만 수량·체결을 한 칸으로 쌓는다
    const row=r=>{
      const actualItem=r.tradeItem,reached=due(r), partial=r.recorded&&!r.done,missingTarget=!!r.targetId&&!r.found,follows=followsLead(r,trade.target),missingFx=!r.recorded&&!r.tradeTicker&&cur==="USD"&&!s.fx&&!(r.stage?.amount>0), blocked=!r.recorded&&(!(r.plannedShares>0)||!(r.price>0)||missingFx), remaining=remainingOf(r);
      // 부분 체결(비트코인 표 제외): 상태 칸에 남은 예상액을 '약 27만원'으로 두고, 목표 수량 알약을 체결 비율만큼 채운다.
      // 남은 예상액은 아래 줄 '남은 예상'(detailOf expected)과 같은 값: 체결 금액(actual, 원화 만 원) ÷ 체결 수량 × 남은 수량. 체결가(execPrice)를 정정해도 actual은 바뀌지 않으므로 이 값도 그대로다.
      const leftWon=partial&&!btcTable&&remaining!==null&&r.shares>0?r.actual*remaining/r.shares:null,leftText=leftWon===null?"":`약 ${shortWon(leftWon*1e4,"원")}`;
      const fillPct=partial&&!btcTable&&r.plannedShares>0&&r.shares!==null?Math.max(0,Math.min(100,r.shares/r.plannedShares*100)):null;
      const shown=r.done?r.shares:r.plannedShares, fallback=shown!==null?"":r.done?"체결 수량 미입력":r.stage?.condition||"수량 계산 불가";
      const krw=cur==="USD"?`<span class="krw">${r.price>0?s.fx?btcTable?`≈ ₩${nf1.format(Math.round(r.price*s.fx))}`:`≈${shortWon(r.price*s.fx)}`:"환율 대기":"시세 대기"}</span>`:"";
      const schedule=r.done?r.stage?.condition:r.price!==null?[r.stage?.condition,r.stage?.date].filter(Boolean).join(" · "):r.stage?.date||"날짜 미정";
      const note=missingTarget?r.done?"삭제한 계좌에서 체결":follows?"삭제한 계좌에서 일부 체결":"반영 계좌가 없어졌습니다. 0을 입력하면 이 회차의 체결을 취소합니다.":partial?remaining===null?"계획에 매수 가격·수량을 입력하세요.":"":blocked?missingFx?"자산 배분에 원/달러 환율을 입력하거나 현물 시세를 불러오세요.":r.plannedShares===0?`${r.line?"남은 총예산":"회차 예산"}으로 ${qtyText(unitOf(actualItem),actualItem)}를 살 수 없습니다.`:otherCode(it,assetTradeTicker(actualItem))?"실제 매수 ETF의 현재가와 필요한 환율을 확인하세요.":"계획에 매수 가격·수량을 입력하세요.":r.line?"":schedule, name=movingLineText(`${it.name} ${r.label}`);
      const b=r.line?purchaseBuys(plan)[r.line.key]:r.stage,execPrice=finite(b?.execPrice??execBase(b)),execCurrency=b?.tradeCurrency||cur;
      const execTicker=b?.tradeTicker||it.ticker,execTitle=`${name} · ${execTicker} ${linkTicker(execTicker)==="BTC-USD"?"1 BTC":"1주"} 회차 평균 체결가`;
      const execText=execPrice===null?"—":priceText(execPrice,execCurrency);
      const confirmPrice=r.execPending?`<button type="button" class="purchase-exec-confirm" data-purchase-exec-confirm="${id}" ${r.attr} aria-label="${escA(`${name} 체결가 ${execText} 가격 확인`)}">가격 확인</button>`:"";
      const exec=r.recorded?`<label class="future-tap-price purchase-exec-price" title="${escA(execTitle)} 수정"><span class="price${!btcTable&&execText.length>9?" xlong":""}" aria-hidden="true">${btcTable?"체결 ":""}${escA(execText)}</span><input data-purchase-exec="${id}" ${r.attr} type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" value="${escA(moneyInputText(execPrice))}" aria-label="${escA(execTitle)} (${escA(execCurrency)})"></label>`:"";
      const d=details.get(r),track=shared&&(sameTarget(d,shared)||r.recorded&&!d.ticker&&d.group===shared.group&&d.name===shared.name)?(partial&&!leftText||!r.recorded&&!sharedAmount)?d.amount:"":[d.group&&d.name?`${d.group} · ${d.name}`:"",d.ticker,leftText?"":d.amount].filter(Boolean).join(" · ");
      const blockedFill=orderReason(r,"fill"),blockedClear=orderReason(r,"clear");
      const historical=historicalOf.get(r),completedAverage=historical?`보유 포함 평단 ${purchaseCurveAverageText(historical.v,cur,historical.exact,wholeDollar)}`:"";
      const sub=[fallback,track,note,completedAverage].filter(Boolean).map(escA).join(" · "), left=btcTable&&partial&&remaining!==null,flag=partial?remaining!==null&&!left?`남은 ${qtyText(remaining,actualItem)}`:"부분 체결":reached?"도달":"";
      // 이동평균선 돌파 회차는 재매수처럼 단계 이름 + 회차 번호 칩(25선 [2]), 한 줄로 촘촘하게
      const tag=r.line?(r.line.key==="end"?"목표가":`${escA(movingLineText(r.line.line))}<span class="tr-no">${r.line.t+1}</span>`):escA(r.label);
      // 표 열: 회차(아래 도달·남은 수량) · 기준가(아래 체결가, 미체결 달러는 원화 환산) · 매수 수량 · 누적 체결 입력 · 상태. 입력의 저장 키는 그대로 쓴다.
      return `<div class="purchase-row${r.line?" line":""}${r.done?" done":partial?" partial":reached?" due":""}${r.execPending?" exec-pending":""}${r===next?" next":""}"${fillPct!==null?` style="--fill:${fillPct.toFixed(1)}%"`:""}><label class="check" title="${escA(blockedFill||(r.done?blockedClear:"")||"잔량까지 매수 완료")}"><input type="checkbox" ${r.line?"data-purchase-buy":"data-purchase-done"}="${id}" ${r.attr}${r.done?" checked":""}${partial?' data-purchase-partial="true" aria-checked="mixed"':""}${blocked||blockedFill||r.done&&blockedClear||missingTarget&&!r.done&&!follows?" disabled":""} aria-label="${escA(name)} 매수 완료"><span class="purchase-round"><b>${tag}</b>${flag?`<small>${escA(flag)}</small>`:""}</span></label>
        <div class="stage-price">${(t=>`<span class="price${t.length>9?" xlong":t.length>7?" long":""}">${escA(t)}</span>`)(r.price>0?rowPt(r.price):"—")}${exec||krw}</div>
        <div class="purchase-qty">${left?`<small class="qty-left">남은</small>${escA(qtyNum(remaining,actualItem))}`:shown===null?"—":escA(btcTable?qtyNum(shown,actualItem):qtyText(shown,actualItem))}</div>
        <div class="purchase-fill">${r.plannedShares!==null||r.unknownTarget||r.recorded&&!r.stage?.partial?`<input type="number" min="0" ${r.plannedShares!==null&&!(r.line&&r.done&&!purchaseReflectionKnown(doc.allocation?.trades?.[r.key]))?`max="${r.plannedShares}"`:""} step="${unitOf(actualItem)}" inputmode="${unitOf(actualItem)<1?"decimal":"numeric"}" ${r.line?"data-purchase-buy-shares":"data-purchase-shares"}="${id}" ${r.attr} value="${escA(r.shares??"")}" placeholder="0"${blocked||blockedFill?" disabled":""} aria-label="${escA(name)} 누적 체결 수량 (${qtyUnit(actualItem).trim()})">`:""}</div>
        <div class="status${r.done?" done":partial?" partial":reached?" due":""}">${r.done?confirmPrice||"체결":partial?leftText?`<span class="status-sr">부분 체결 · 남은 예상 </span>${escA(leftText)}`:"부분 체결":reached?"도달":upcoming.includes(r)?`<span class="status-sr">대기 · 기준가까지 </span>${gapText(r)}`:"대기"}</div>${sub?`<small class="purchase-sub">${sub}</small>`:""}</div>`;
    };
    const bounds=lines?availableLevels:rows,first=rows.find(r=>r.recorded)||bounds[0],last=waitingLast?null:bounds.at(-1);
    const mixedTickers=new Set(rows.map(r=>linkTicker(r.tradeTicker||assetTradeTicker(r.tradeItem)))).size>1;
    const summaryItem=rows[0]?.tradeItem||trade.target;
    const emptyText=targetReached?"전체 계좌 보유액이 목표 이상이라 추가 매수할 금액이 없습니다.":budgetMissing?"계획에 매수 금액을 입력하면 회차가 표시됩니다.":"기준가가 준비되면 매수 회차가 표시됩니다.";
    // 계획 진행 카드: 회차 띠(계산 회차 순서, 완료·부분 체결·도달·다음·대기 색) 위에 현재가 이름표, 양 끝은 첫·마지막 기준가와 선 이름(회차 번호 생략), 가운데 상태·완료 회차,
    // 그 아래 카드 너비 한 줄에 체결/남은 수량. 카드의 가격(이름표·양 끝·다음 회차)은 회차표와 같은 rowPt(비트코인 달러는 센트 없이)로 보인다.
    // 이름표는 다음 회차 칸 앞에 둔다. 다음 회차가 없으면 현재가가 지난(도달 방향) 기준가 회차 수만큼 뒤에 둔다. 화면 표시만 하며 기록에 필드를 만들지 않는다.
    const orderBlocked=rows.filter(r=>orderReason(r,"clear")); // 더 높은 체결이 있어 아직 취소할 수 없는 회차
    const partialRows=rows.filter(r=>r.recorded&&!r.done),qtyOf=(v,item)=>qtyText(Number(Math.max(0,v).toFixed(8)),item);
    const shareLine=!rows.length?emptyText:sharesKnown&&!mixedTickers?`체결 <b>${qtyOf(filledShares,summaryItem)}</b> · 남은 <b>${qtyOf(remainingShares,summaryItem)}</b>`:`부분 체결 ${partialCount}회 · 미완료 ${open.length}회`;
    // 도달 회차는 칩·띠·범례로만 표시하고 안내 문장은 부분 체결에만 둔다.
    // 부분 체결 안내: 한 회차면 체결·남은 수량. 여러 회차면 비트코인 표는 회차표 수량 칸에 '남은'이 보이므로 회차표로 안내하고,
    // 그 밖의 표는 회차표가 남은 수량 대신 목표 수량 알약·남은 예상액을 보이므로 회차마다 남은 수량을 여기에 적는다.
    // 남은 수량을 계산할 수 없으면(계획 수량 없음·옛 기록의 체결 수량 없음) 회차표에도 수량이 없으므로 필요한 입력을 안내한다.
    const leftOf=r=>{
      if(r.plannedShares!==null&&r.shares!==null)return "";
      if(btcTable)return "남은 수량은 아래 회차표에서 확인하세요";
      return r.plannedShares===null?"계획에 매수 가격·수량을 입력하면 남은 수량을 계산합니다":"누적 체결 수량을 입력하면 남은 수량을 계산합니다";
    };
    const notes=[partialRows.length===1?(r=>`${escA(movingLineText(r.label))} 부분 체결 · ${leftOf(r)||`${qtyOf(r.shares,r.tradeItem)} 체결, ${qtyOf(r.plannedShares-r.shares,r.tradeItem)} 남음`}`)(partialRows[0]):partialRows.length?btcTable?`부분 체결 ${partialRows.length}회 · 아래 회차표에서 남은 수량을 확인하세요`:`부분 체결 ${partialRows.length}회 · ${partialRows.map(r=>`${escA(movingLineText(r.label))} ${leftOf(r)||`${qtyOf(r.plannedShares-r.shares,r.tradeItem)} 남음`}`).join(" · ")}`:""].filter(Boolean);
    // 요약 카드 → 진행 중에는 회차 곡선, 완료 뒤에는 가격 차트(봉을 쓸 수 없으면 회차 곡선) → 회차표.
    // 강조 회차는 부분 체결 → 도달 미체결 → 다음 회차 순. 체결 대기 상자의 [체결]은 그 회차 체크박스와 같은 fillShares 경로를 탄다.
    const complete=p.count>0&&p.done===p.count,focus=partialRows[0]||dueRows[0]||next||null,pctDone=p.count?Math.round(p.done/p.count*100):0;
    const history=complete?plannerPurchaseHistory(it.ticker):null,unit=purchaseChartData.defaultPeriod(history);
    const sum=allocLink.holdingsProfit(accountItems,s.fx);
    const gain=!complete&&bpRound1(sum?.rate??null)>0; // 매수 중 수익: 요약 상자에 보이는 합산 손익률과 같은 반올림·부호(css .bp-gain)
    if(unit){
      priceChartState??={id:it.id,ticker:it.ticker,unit,ranges:{}};
      if(!Array.isArray(history[priceChartState.unit]))priceChartState.unit=unit;
      const quoteState=plannerPurchaseQuoteState(prices);
      const quote=quoteState==="missing"?null:quoteOf(it);
      chartOptions={history,quote,quoteSeparate:quoteState==="separate",currency:quote?.currency||(kind==="국내"?"KRW":"USD"),sum,
        mixed:accountItems.some(account=>otherCode(it,assetTradeTicker(account))),fx:s.fx,state:priceChartState};
    }
    const blockedOf=r=>r.plannedShares===null||!r.recorded&&(!(r.plannedShares>0)||!(r.price>0)||!r.tradeTicker&&cur==="USD"&&!s.fx&&!(r.stage?.amount>0))||!!r.targetId&&!r.found&&!r.done&&!followsLead(r,trade.target); // 회차표 체크박스(row)의 blocked·missingTarget과 같은 조건
    const isWarn=r=>!r.done&&(r.recorded||due(r)),label=r=>escA(movingLineText(r.label)),parts=purchaseTargetParts({g,it},s,unit?null:q,true);
    const weight=purchaseWeightStatus(parts);
    const badge=complete?'<span class="bp-badge ok">✓ 매수 완료</span>':dueRows.length?`<span class="bp-badge due"><i class="bp-pulse"></i>도달 ${dueRows.length}회 · 미체결</span>`:nextGap?`<span class="bp-next">다음 ${escA(movingLineText(next.label))} ${nextGap.text}</span>`:`<span class="bp-badge muted">${status}</span>`;
    // 진행 막대: 완료 + (도달 미체결 회차 수 + 부분 체결 비율). 완료 구간은 파랑→민트, 도달·부분 구간은 노랑→주황으로 이어진다(--edge가 경계).
    const warm=dueRows.length+partialRows.reduce((n,r)=>n+(r.plannedShares>0&&r.shares>0?Math.min(1,r.shares/r.plannedShares):0),0),fillN=Math.min(p.count,p.done+warm),edge=fillN>0?p.done/fillN*100:0;
    const bar=p.count?`<div class="bp-bar" role="img" aria-label="${p.count}회 중 ${p.done}회 완료${dueRows.length?`, 도달 ${dueRows.length}회`:""}${partialRows.length?`, 부분 체결 ${partialRows.length}회`:""}"><i class="${complete?"done":warm?"warm":""}" style="width:${(fillN/p.count*100).toFixed(2)}%${warm?`;--edge:${edge.toFixed(1)}%`:""}"></i></div>`:"";
    // 기준가와 현재가의 차이. 소수 첫째 자리에서 0이면 부호 없이 '같음'으로 둔다. 금액이 길면 이 묶음째 다음 줄로 넘긴다(%만 떨어지지 않게).
    const gapOf=r=>{const g=Math.abs((orderNow/r.price-1)*100),price=rowPt(r.price);return Math.round(g*10)===0?`<span>기준가 ${price} · <i>현재가와 같음</i></span>`:`<span>기준가 ${price}보다 <i>${up?"+":"−"}${nf1.format(g)}%</i></span>`;};
    // 도달 상자: 순서상 지금 체결할 수 있는 회차만 [체결]을 두고, 앞 회차를 먼저 체결해야 하는 회차는 '이어서' 목록에 둔다(합쳐서 3회까지).
    // 직접 입력은 순서 제한이 없어 모두 [체결]을 둔다. 수량·환율이 없어 막힌 회차는 회차표처럼 비활성 버튼으로 남긴다.
    const dueBox=dueRows.length?(()=>{
      const amtOf=r=>r.fill?.actual>0?r.fill.actual:r.amount>0?r.amount:null; // 반영 예정액, 없으면 회차 예정액(직접 입력의 수량 있는 회차)
      const total=list=>`${qtyOf(list.reduce((n,r)=>n+(r.plannedShares||0),0),list[0].tradeItem)}${list.every(r=>amtOf(r)!==null)?` · 약 ${wonAmount(list.reduce((n,r)=>n+amtOf(r),0))}`:""}`;
      const later=dueRows.filter(r=>orderReason(r,"fill")),ready=dueRows.filter(r=>!later.includes(r)),readyShown=ready.slice(0,3),laterShown=later.slice(0,3-readyShown.length),hidden=dueRows.length-readyShown.length-laterShown.length;
      const readyRow=r=>`<div class="bp-due-row"><div><b><i class="bp-pulse"></i>${label(r)} <em>${qtyOf(r.plannedShares||0,r.tradeItem)}</em></b><small>${amtOf(r)!==null?`약 ${wonAmount(amtOf(r))} · `:""}${gapOf(r)}</small></div><button class="btn bp-act-btn" type="button" data-purchase-act="${id}" ${r.attr}${blockedOf(r)?" disabled":""}>체결</button></div>`;
      const laterBox=laterShown.length?`<div class="bp-due-later"><p><span>이어서 체결할 ${later.length}회</span><span>${total(later)}</span></p>${laterShown.map(r=>`<p><span><b>${label(r)}</b> ${rowPt(r.price)}</span><b>${qtyOf(r.plannedShares||0,r.tradeItem)}</b></p>`).join("")}</div>`:"";
      return `<div class="bp-due" role="group" aria-label="기준가 도달 · 체결 대기">${readyShown.map(readyRow).join("")}${laterBox}${hidden?`<p class="bp-due-more">외 ${hidden}회는 아래 회차표에서 체결하세요</p>`:""}${next&&nextGap?`<p class="bp-due-foot">그다음 <b>${escA(movingLineText(next.label))} ${rowPt(next.price)}</b> · ${nextGap.text} 남음</p>`:""}</div>`;})():"";
    const fallback=complete&&!unit?`<p class="price-chart-fallback">${escA(purchaseChartData.fallbackMessage(history))}</p>`:"";
    const avg=unit?{}:purchaseAverages({rows,items:accountItems,it,sum,now:reference,cur,fx:s.fx,trades:doc.allocation?.trades});
    if(purchaseCurvePick.has(it.id)&&!rows.some(r=>r.key===purchaseCurvePick.get(it.id)))purchaseCurvePick.delete(it.id);
    const chartCard=unit?purchaseChartView.markup(history):
      purchaseCurveCard({id:it.id,rows,lines,focus,complete,rowPt,cur,now,avg,past,pastAt,wholeDollar,isWarn,groupDone:list=>list.every(r=>r.done),pick:purchaseCurvePick.get(it.id),plotW:purchasePlotW,fallback});
    const summary=`<section class="card bp-sum${complete?" complete":""}${weight.tone}" aria-label="계획 진행">
      <div class="bp-weight-track${parts.gap!==null?" has-target":""}" style="--bp-weight-progress:${weight.progress}%" aria-hidden="true"></div>
      <div class="bp-overview">
        <div class="bp-head"><h1 class="bp-name">${purchaseTitleButton(parts.head)}</h1>${p.count?`<span class="bp-count${complete?" done":""}">${p.done} / ${p.count}회 완료 (${pctDone}%)${partialCount?`<small> · 부분 ${partialCount}</small>`:""}</span>`:""}</div>
        <div class="bp-price"><strong class="bp-now">${now!==null?rowPt(now):"시세 대기"}</strong>${badge}</div>${bar}
        <div class="bp-meta"><div class="bp-meta-line"><span class="bp-shares">${shareLine}</span>${weight.text?`<span class="bp-gap">${weight.text}</span>`:""}</div><p class="alloc-link bp-goal" title="자산 배분 · 연결된 전체 계좌 합계 비중"><span>${parts.control}<span class="bp-gap-desktop">${parts.gapText}</span></span></p>${parts.weightScope?`<small class="bp-weight-scope">${parts.weightScope}</small>`:""}</div>${parts.hint}
      </div>${goldNote(it,lines?q:undefined)}${notes.map(t=>`<p class="buy-track-note">${t}</p>`).join("")}${purchaseNoteButtons(it,waits)}${dueBox}${purchaseAccountBox(it,s,accounts,sum)}${chartCard?"":fallback}</section>${parts.warnings}`;
    return `<div data-purchase-item="${id}" class="bp${gain?" bp-gain":""}">${summary}${chartCard}
      <div class="section-heading"><h2 id="purchaseCheckTitle">분할매수 체크</h2>${complete&&!alertOn&&typeof purchaseAvgDropButton==="function"?(purchaseAvgDropButton(doc.allocation,it.id,prices)||alertLine):alertLine}</div>
      <section class="purchase-table${completedOpen?"":" hide-completed"} no-alert${btcTable?" btc":""}" id="purchaseTable" aria-labelledby="purchaseCheckTitle">
        ${buyTarget}
        ${p.count?`<button class="completed-fold-bar" type="button" data-purchase-fold="${id}" aria-expanded="${completedOpen}" aria-controls="purchaseRows"${canFold?"":" disabled"}>
          <span class="purchase-fold-fill" style="width:${pctDone}%" aria-hidden="true"></span>
          <span class="purchase-fold-label">매수 완료 <b>${p.done} / ${p.count}회</b></span>
          <span class="purchase-fold-end"><b>${pctDone}%</b><span class="purchase-fold-arrow" aria-hidden="true"></span>${canFold?`<span class="sync-status" data-completed-action>${completedOpen?"접기":"펼치기"}</span>`:""}</span>
        </button>`:`<p class="purchase-fold-wait">${budgetMissing?"예산 입력 대기":targetReached?"목표 도달":"회차 시세 대기"}</p>`}
        ${orderBlocked.length?`<p class="purchase-order-note${orderBlocked.some(r=>!r.done||r.execPending)?" keep":""}">취소는 가장 높은 체결 회차부터 할 수 있어요.</p>`:""}
        <div id="purchaseRows">${tableRows.map(row).join("")||`<div class="empty">${emptyText}</div>`}${complete&&!completed.some(r=>r.execPending)?'<p class="completed-fold-empty">모든 회차의 매수가 완료되었습니다.</p>':""}</div>
      </section>
      </div>`;
  };
  // 카드 이름이 있으면 제목·목록 카드 모두 카드 이름을 굵게 보이고, 없으면 매수 반영 대상 종목 이름(leadName)을 쓴다. PC 아래 줄에 종목 코드(카드 이름이 있으면 종목 이름). 모바일은 같은 표시 이름이 다른 코드에도 있을 때만 보조 줄을 보인다(.show-code). 중복 카드 이름에서 종목명으로도 구분되지 않으면 종목 코드를 보조 표시로 쓴다.
  const leads=new Map(plans.map(({it})=>[it.id,leadName(it,s)])),autoName=it=>leads.get(it.id);
  const displayRows=plans.map(({it})=>{const card=String(it.buyPlan.cardName||"").trim(),code=String(it.ticker||"").trim(),name=card||autoName(it),sub=card?autoName(it):code;return {card,code,name,sub};});
  const clash=stockNames.clashes(displayRows.map(({name,code})=>({name,code})));
  displayRows.forEach(r=>{r.clashed=clash(r.name);if(r.card&&r.clashed&&r.code&&r.sub===r.name)r.sub=r.code;});
  for(let changed=true;changed;){
    changed=false;
    const subClash=stockNames.clashes(displayRows.map(({name,sub,code})=>({name:`${name}\0${sub}`,code})));
    displayRows.forEach(r=>{if(r.card&&r.clashed&&r.code&&r.sub!==r.code&&subClash(`${r.name}\0${r.sub}`)){r.sub=r.code;changed=true;}});
  }
  // 모바일 계획 목록 창은 열려 있을 때만 그린다(회차 계산은 이때만 한다). PC 옆 목록과 닫힌 상태는 그대로다.
  if(purchasePlansOpen&&!selected)endPurchasePlans(); // 동기화로 계획이 모두 없어지면 창을 닫는다(뒤로 가기 감시가 남지 않게)
  if(purchasePlansOpen&&plans.length<2)purchasePlanQuery=""; // 계획이 하나면 검색칸이 없으므로 남은 검색어로 숨기지 않는다
  const plansMobile=()=>typeof matchMedia==="function"&&matchMedia("(max-width:700px)").matches,sheetRows=!!selected&&purchasePlansOpen?[]:null;
  const list=plans.map(({g,it},i)=>{
    const p=summaries[i],wait=it.buyPlan.wait?purchaseWaitInfo(it.buyPlan,waitEntry(it)):null;
    const comparison=!wait&&(p.count===0||p.done===p.count)
      ?purchaseWeightComparison(purchaseAllocationSummary(doc.allocation,prices,it,it.buyPlan,s)):null;
    const showGoal=!!(comparison?.atTarget||comparison?.over),showCount=!wait&&!showGoal&&p.count>0;
    const progress=wait?wait.gapPct===null?"시세 대기":wait.reached?"도달":"대기"
      :showGoal?"목표 도달":showCount?`${p.done}/${p.count}`
      :it.buyPlan.lines&&!(it.buyPlan.lines.budget>0)?"예산 대기":"시세 대기",reached=!!wait?.reached;
    const context=[g.name,it.section,it.ticker].filter(Boolean).join(" · "),mode=wait?"매수대기":it.buyPlan.lines?"이동평균선 돌파":"직접 입력",{card,code,name,sub,clashed}=displayRows[i],showCode=!!sub&&sub!==name&&clashed;
    const words=[name,sub,autoName(it),g.name,it.section,it.ticker,it.name,mode].filter(Boolean).join(" ").toLowerCase();
    sheetRows?.push({it,name,code:showCode?sub:"",words,title:`${name}${card&&sub?` · ${sub}`:""} · ${context} · ${mode}`,active:it===selected?.it,glance:purchasePlanGlance(it,s,p,showGoal)});
    return `<div class="plan-cell" data-plan-search="${escA(words)}"><button class="plan-item${it===selected?.it?" active":""}${showCode?" show-code":""}" type="button" data-purchase-select="${escA(it.id)}" aria-pressed="${it===selected?.it}" aria-controls="purchaseMain" title="${escA(`${name}${card&&sub?` · ${sub}`:""} · ${context} · ${mode} · ${progress}${showCount?"회 완료":""}`)}"><span class="plan-row"><strong>${escA(name)}</strong><span class="plan-count${reached?" due":""}">${progress}${showCount?'<span class="plan-unit">회</span>':""}</span></span><span class="plan-title">${sub&&sub!==name?escA(sub):""}</span>${wait?"":`<span class="plan-bar"><i style="width:${Math.round(p.done/Math.max(p.count,1)*100)}%"></i></span>`}</button><button class="plan-rename" type="button" data-purchase-rename="${escA(it.id)}" aria-label="${escA(name)} 카드 이름 변경" title="카드 이름 변경">${PEN}</button></div>`;
  }).join("");
  const empty=plans.length?emptyCard("목록에서 분할매수 계획을 선택하세요","왼쪽 저장된 계획에서 확인할 종목을 고르세요.",""):items.length?emptyCard("아직 분할매수 계획이 없습니다","저장된 계획의 ＋ 추가를 눌러 종목과 매수 방식을 고르세요.",""):emptyCard("분할매수할 종목을 추가하세요","자산 배분에서 종목을 등록하면 목표 비중과 연결해 분할매수 계획을 만들 수 있습니다.",`<button class="btn primary" id="purchaseGoAlloc" type="button">자산 배분으로</button>`);
  if(sheetRows){const order={due:0,run:1,wait:1,done:2};sheetRows.sort((a,b)=>order[a.glance.group]-order[b.glance.group]||(a.glance.rank===b.glance.rank?0:a.glance.rank-b.glance.rank));}
  const shownItems=sheetRows?sheetRows.map(r=>r.it):plans.map(({it})=>it); // 화면에 그린 순서. 아래 목록 버튼은 이 순서로 잇는다
  const sheetSpot=sheetRows?(priorSheetSpot??purchaseSheetSpot()):null;
  unmountPriceChart?.();unmountPriceChart=null;
  view.innerHTML=`<div class="layout${selected?" has-plans":""}${selected&&purchasePlansOpen?" plans-open":""}">${sheetRows?purchasePlanSheet(sheetRows):`<aside class="side card" id="purchasePlans" aria-label="저장된 분할매수 계획"><div class="side-head"><h2>저장된 계획</h2><button class="btn primary mini" id="addPurchase" type="button" aria-label="새 분할매수 계획 추가">＋ 추가</button></div>${plans.length>1?`<label class="plan-search"><span aria-hidden="true">⌕</span><input type="search" id="purchasePlanSearch" value="${escA(purchasePlanQuery)}" placeholder="종목·계좌·코드 검색" aria-label="저장된 계획 검색" autocomplete="off" enterkeyhint="search"></label>`:""}<div id="purchaseList" class="plan-list">${list||"<div class='empty'>계획 없음</div>"}</div>${plans.length>1?'<p class="plan-none" id="purchasePlanNone" hidden>검색한 계획이 없습니다.</p>':""}<p class="hint purchase-save-status" id="purchaseSaveStatus" role="status"></p></aside>`}${selected&&purchasePlansOpen?'<button class="bp-plans-backdrop" type="button" id="purchasePlansBackdrop" tabindex="-1" aria-label="저장된 계획 목록 닫기"></button>':""}
    <section id="purchaseMain">${selected?card(selected):empty}</section></div>`;
  const drawn=selected?.it.id??null;if(drawnPurchase!==undefined&&drawnPurchase!==drawn&&typeof allocLink==="object")allocLink.leaveView?.();drawnPurchase=drawn;
  if(chartOptions){const host=view.querySelector("[data-purchase-price-chart]");if(host)unmountPriceChart=purchaseChartView.mount(host,chartOptions,bindPurchaseAccountAction,startPurchaseChartInteraction);}
  const plotNow=view.querySelector?.(".bp-plot")?.clientWidth; // 곡선 그래프 실제 폭이 그린 폭과 다르면(첫 렌더·화면 폭 변경) 그 폭으로 한 번 다시 그린다
  if(plotNow>0&&Math.abs(plotNow-purchasePlotW)>1&&!purchasePlotFixing){purchasePlotW=plotNow;purchasePlotFixing=true;try{return renderPurchases(undefined,sheetSpot);}finally{purchasePlotFixing=false;}}
  watchPurchaseFlow();
  if(selected&&purchaseSelection?.confirmed&&typeof visitAlertCard==="function")visitAlertCard("buy",selected.it.ticker);
  updateStatus();if(typeof keepPlanListView==="function")keepPlanListView(el("purchaseList"),activeId); // 새로 만든 목록도 보던 위치 유지(core.js)
  el("purchaseMain").inert=!!sheetRows; // 창이 열린 동안 뒤 화면은 누르거나 초점을 둘 수 없다
  // 계획 목록 창: 다시 그려도 보던 위치를 유지하고, 새로 열 때만 올라오는 움직임을 준다.
  // 손잡이를 누른 채 끌어 닫을 때도 바로 그린다. 누름 표시가 남으면 그리기가 미뤄지고, 검색칸에 초점이 있으면 창이 닫히지 않는다.
  const closePlans=()=>{endPurchasePlans();purchasePointerDown=false;render();el("purchasePlansToggle")?.focus?.({preventScroll:true});};
  if(sheetRows){
    const body=el("purchaseSheetBody");purchaseSheetEnter=false;
    if(body){body.scrollTop=sheetSpot?.target&&Number.isFinite(sheetSpot.scrollTop)?sheetSpot.scrollTop:purchaseSheetTop;purchaseSheetTop=body.scrollTop;body.onscroll=()=>{purchaseSheetTop=body.scrollTop;};}
    all("[data-plan-filter]").forEach(b=>bindPurchaseAccountAction(b,()=>{purchasePlanGroup=b.dataset.planFilter;purchaseSheetTop=0;render();[...all("[data-plan-filter]")].find(x=>x.dataset.planFilter===purchasePlanGroup)?.focus?.({preventScroll:true});},{list:true}));
    bindPurchaseAccountAction(el("purchaseSheetClose"),closePlans,{list:true});bindPurchaseSheetDrag(closePlans);
    el("purchasePlans").onkeydown=e=>{if(e.key==="Escape"&&!purchaseSheetWatcher){e.preventDefault();closePlans();}};
    fitPurchaseSheet();
  }
  bindPurchaseAccountAction(el("addPurchase"),()=>{if(purchasePlansOpen)closePlans();if(items.length)openPurchase(null);else location.href="assets.html#alloc";},{list:true});
  if(!items.length)el("purchaseGoAlloc").onclick=()=>{location.href="assets.html#alloc";};
  // 모바일 제목 ▾: 아래에서 계획 목록 창을 올린다. 편집 입력의 blur 저장 뒤 실행한다. 안드로이드 뒤로 가기와 Esc는 CloseWatcher가 있으면 창만 닫는다.
  const plansToggle=el("purchasePlansToggle");
  if(plansToggle?.dataset?.purchasePlans!==undefined)bindPurchaseAccountAction(plansToggle,()=>{
    if(!plansMobile()){const idx=plans.findIndex(({it})=>it===selected?.it);if(idx>=0)[...all("[data-purchase-select]")][idx]?.focus?.();return;}
    if(purchasePlansOpen){closePlans();return;}
    endPurchasePlans();purchasePlansOpen=purchaseSheetEnter=true;render();el("purchasePlans")?.focus?.({preventScroll:true});
    if(typeof CloseWatcher==="function"){const watcher=new CloseWatcher();purchaseSheetWatcher=watcher;watcher.onclose=()=>{if(purchaseSheetWatcher!==watcher)return;purchaseSheetWatcher=null;closePlans();};}
  },{list:true});
  // 저장된 계획 검색: 이름·카드 이름·계좌·종목 코드·방식으로 거른다(화면 상태, 다시 그리지 않고 칸만 숨김).
  // 창에서는 검색 중이면 거르기 대신 모든 계획에서 찾고, 제목에 찾은 수를, 이름에 맞은 글자를 표시한다.
  const planSearch=el("purchasePlanSearch"),filterPlans=()=>{const q=purchasePlanQuery.trim().toLowerCase().split(/\s+/).filter(Boolean),group=q.length||!sheetRows?"all":purchasePlanGroup;let shown=0;
    for(const c of all("[data-plan-search]")){const ok=q.every(w=>c.dataset.planSearch.includes(w))&&(group==="all"||c.dataset.planGroup===group);c.hidden=!ok;if(ok)shown++;if(sheetRows)markPlanName(c,q);}
    const none=el("purchasePlanNone");if(none)none.hidden=shown>0;
    if(sheetRows){el("purchasePlans").classList?.toggle("searching",q.length>0);el("purchaseSheetName").textContent=q.length?"검색 결과":"분할매수";el("purchaseSheetCount").textContent=String(q.length?shown:sheetRows.length);}};
  if(planSearch){planSearch.oninput=()=>{purchasePlanQuery=planSearch.value;filterPlans();};}
  if(planSearch||sheetRows)filterPlans();
  const planClear=sheetRows?el("purchasePlanClear"):null;if(planClear&&planSearch)bindPurchaseAccountAction(planClear,()=>{planSearch.value=purchasePlanQuery="";filterPlans();planSearch.focus?.();},{list:true});
  // 곡선 카드: 회차 칩을 누르면 그 회차를 보고, 같은 칩을 다시 누르거나 카드의 다른 곳을 누르면 현재가로 돌아간다(화면 상태).
  const renderCurveSelection=(button,key)=>{
    const hadFocus=document.activeElement===button;
    render();
    if(hadFocus)([...all("[data-curve-pick]")].find(chip=>chip.dataset.curveRow===key)
      ??view.querySelector("[data-curve-reset]"))?.focus({preventScroll:true});
  };
  all("[data-curve-pick]").forEach(b=>bindPurchaseAccountAction(b,()=>{
    const id=b.dataset.curvePlan,key=b.dataset.curveRow;
    if(!key)return;
    if(purchaseCurvePick.get(id)===key)purchaseCurvePick.delete(id);else purchaseCurvePick.set(id,key);
    renderCurveSelection(b,key);
  }));
  all("[data-curve-reset]").forEach(b=>bindPurchaseAccountAction(b,()=>{
    if(purchaseCurvePick.delete(b.dataset.curveReset))renderCurveSelection(b,null);
  }));
  const plansBackdrop=el("purchasePlansBackdrop");if(plansBackdrop)bindPurchaseAccountAction(plansBackdrop,closePlans,{list:true}); // 창 바깥을 누르면 닫는다
  all("[data-purchase-select]").forEach((b,i)=>{
    const item=shownItems[i];
    purchaseListRows.set(b,purchaseListTarget(item));
    bindPurchaseAccountAction(b,()=>{if(!item||!purchaseItems().some(({it})=>it===item&&it.buyPlan))return;if(typeof clearPushAlertTarget==="function")clearPushAlertTarget();if(typeof leaveAlertCard==="function")leaveAlertCard("buy");selectPurchaseRecord(item);endPurchasePlans();render();if(plansMobile()){el("purchasePlansToggle")?.focus?.({preventScroll:true});return;}const next=pickPurchase(),idx=purchaseItems().filter(({it})=>it.buyPlan).findIndex(({it})=>it===next?.it);if(idx>=0)[...all("[data-purchase-select]")][idx]?.focus?.();},{list:true,target:item});
    const rename=purchaseAccountAction(b,()=>openPurchaseName(item||b.dataset.purchaseSelect),{gesture:"hold",list:true,target:item});
    let timer=0,opened=false,x=0,y=0;const stop=()=>{clearTimeout(timer);timer=0;},open=()=>{stop();opened=true;rename();};
    b.ontouchstart=e=>{({clientX:x,clientY:y}=e.touches[0]);opened=false;timer=setTimeout(open,500);};
    b.ontouchmove=e=>{const t=e.touches[0];if(opened){if(e.cancelable)e.preventDefault();}else if(timer&&Math.hypot(t.clientX-x,t.clientY-y)>10)stop();};
    b.ontouchcancel=()=>{stop();if(opened)purchaseActionRequest=null;};b.ontouchend=e=>{stop();if(opened){opened=false;e.preventDefault();}};
    b.oncontextmenu=e=>{if(timer){e.preventDefault();open();}else if(opened)e.preventDefault();};
  });
  all("[data-purchase-rename]").forEach((b,i)=>{const item=plans[i]?.it;bindPurchaseAccountAction(b,()=>openPurchaseName(item||b.dataset.purchaseRename),{list:true,target:item});});
  // 거르기·검색과 목록 행 연결 뒤에 초점을 복원한다(숨겨지면 목록 창 자체로).
  if(sheetSpot)restorePurchaseSheetSpot(sheetSpot,el("purchasePlans"));
  all("[data-purchase-edit]").forEach(b=>bindPurchaseAccountAction(b,()=>openPurchase(selected&&b.dataset.purchaseEdit===String(selected.it.id??"")?selected.it:b.dataset.purchaseEdit))); // 편집 입력 blur 저장 뒤 최신 기록으로 창을 연다
  all("[data-purchase-note]").forEach(b=>bindPurchaseAccountAction(b,()=>{
    const id=b.dataset.purchaseNote,note=currentNotes.get(id)?.find(n=>n.kind===b.dataset.noteKind);if(!note)return;
    const dialog=el("purchaseNoteDialog");
    el("purchaseNoteCancel").onclick=()=>dialog.close();
    el("purchaseNoteConfirm").onclick=()=>{
      // 확인창을 연 동안 시세·계획이 바뀌었으면 새 조건의 안내는 닫지 않는다.
      const it=(selected&&id===String(selected.it.id??"")?findItemByRef(selected.it):uniqueItem(id))?.it,current=it?.buyPlan?purchaseNotes(it.buyPlan,it).find(n=>n.kind===note.kind):null;
      if(current?.sig===note.sig){
        (dismissedNotes[id]||=Object.create(null))[note.kind]=note.sig;saveDismissedNotes();
        viewAction(()=>all("[data-purchase-note]").forEach(n=>{if(n.dataset.purchaseNote===id&&n.dataset.noteKind===note.kind)n.remove();}));
      }
      dialog.close();
    };
    dialog.showModal();
  }));
  if(selected){
    bindPurchasePriority(selected.it);
    bindPurchaseAccounts(selected.it);
    // 계좌 상자 자체의 펼침만 기기에 기억한다. 접으면 계좌 삭제·순서 바꾸기·메모 편집도 끝낸다.
    const accountToggle=el("purchaseAccountToggle");
    if(accountToggle?.dataset?.purchaseAccounts!==undefined)bindPurchaseAccountAction(accountToggle,()=>{
      const id=selected.it.id,open=accountToggle.getAttribute("aria-expanded")!=="true";
      setPurchaseFold("accounts",id,openPurchaseAccounts,open);if(!open){sortingPurchaseAccounts.delete(id);editingPurchaseMemos.delete(id);purchaseMemoDrafts.delete(id);if(purchaseAccountDeletingId===id)purchaseAccountDeletingId=null;}
      render();el("purchaseAccountToggle")?.focus?.({preventScroll:true});
    });
    const accountSort=el("purchaseAccountSort");
    if(accountSort?.dataset?.purchaseSort!==undefined)bindPurchaseAccountAction(accountSort,()=>{
      const id=selected.it.id;if(sortingPurchaseAccounts.has(id))sortingPurchaseAccounts.delete(id);else sortingPurchaseAccounts.add(id);
      render();el("purchaseAccountSort")?.focus?.({preventScroll:true});
    });
    // 메모 버튼(편집 ›·취소·저장)도 다른 편집 입력의 blur 저장·재렌더 뒤에 실행해 클릭을 잃지 않는다. 저장은 그때의 최신 입력칸 값을 쓴다.
    // 돌파·직접 입력 계획의 메모 줄에서 편집 중인 메모는 purchaseMemoDrafts에 두어 재렌더에도 남긴다(저장·취소·접기·대표 계좌 삭제 때 지움).
    const note=el("purchaseMemo"),memoId=selected.it.id;note.oninput=()=>{el("purchaseMemoCount").textContent=noteCount(note.value);if(editingPurchaseMemos.has(memoId))purchaseMemoDrafts.set(memoId,note.value);};
    bindPurchaseAccountAction(el("savePurchaseNote"),value=>{const plan=findItemByRef(selected.it)?.it.buyPlan;if(!plan)return;editingPurchaseMemos.delete(memoId);purchaseMemoDrafts.delete(memoId);setText(plan,"note",value);const saved=saveSection("allocation");render();return saved;},{read:()=>el("purchaseMemo").value});
    // 돌파·직접 입력 계획의 메모 줄: [편집 ›]은 계좌 펼침 안에서 입력칸을 열고, 취소는 저장 없이 닫는다.
    const memoEdit=el("purchaseMemoEdit");
    if(memoEdit?.dataset?.purchaseMemo!==undefined){
      bindPurchaseAccountAction(memoEdit,()=>{editingPurchaseMemos.add(memoId);openPurchaseAccounts.add(memoId);render();el("purchaseMemo")?.focus?.();});
      bindPurchaseAccountAction(el("purchaseMemoCancel"),()=>{editingPurchaseMemos.delete(memoId);purchaseMemoDrafts.delete(memoId);render();el("purchaseMemoEdit")?.focus?.({preventScroll:true});});
    }
  }
  function activeFound(id){return selected&&id===String(selected.it.id??"")?findItemByRef(selected.it):uniqueItem(id);}
  function preparePurchaseTrade(it,key,ids=[]){
    if(typeof absorbPlanner==="function")absorbPlanner(); // 다른 탭에서 적용한 분할 이력을 정정 전에 읽는다.
    if(!allocLink.prepareTrade(key,ids))return false;
    doc=assetStore.doc;
    if(purchaseTradeKeySafe(it))return true;
    warnDuplicatePurchaseTrade();return false;
  }
  function planOf(id){return activeFound(id)?.it.buyPlan;}
  all("[data-purchase-fold]").forEach(b=>bindPurchaseAccountAction(b,()=>{
    const id=b.dataset.purchaseFold,open=b.getAttribute("aria-expanded")!=="true";setPurchaseFold("completed",id,openCompletedPurchases,open);
    el("purchaseTable").classList.toggle("hide-completed",!open);b.setAttribute("aria-expanded",String(open));b.querySelector("[data-completed-action]").textContent=open?"접기":"펼치기";
  }));
  // 회차의 누적 체결 수량을 저장·반영한다. 첫 체결 때 계획 수량을 고정하고, 추가 체결은 같은 반영 키의 총량을 맞춰 차이만 자산에 반영한다.
  // 반영 키: 'buy:종목 id:회차 키(이동평균선 돌파) 또는 회차 id(직접 입력)'. 수량 없는 옛 기록은 이미 반영한 수량을 먼저 읽고, 사용자가 고칠 때만 shares에 기록한다.
  function inputKey(id,x,plan){
    if(x.dataset.key!==undefined)return `buy:${id}:${x.dataset.key}`;
    const stage=plan?.stages?.[Number(x.dataset.stage)];
    return stage?`buy:${id}:${stage.id||`#${x.dataset.stage}`}`:"";
  }
  function buyTrade(it,plan,b={}){return {sign:1,qty:finite(b.shares),price:finite(b.tradePrice)??finite(b.price),execPrice:finite(b.execPrice??execBase(b)),currency:purchaseExecutionCurrency(plan,it,b),value:finite(b.actual)};}
  function inputRow(id,x){return rowData.get(inputKey(id,x,planOf(id)));}
  function oldBuy(plan,r){return r.line?purchaseBuys(plan)[r.line.key]:r.stage;}
  // 과거 완료 평단을 만들거나 무효화할 수 있는 체결 편집은 잠금 안의 사본에서만 진행한다.
  function redrawPurchaseEdit(){doc=assetStore.doc;redrawIdle();}
  function checkPurchaseOrder(item,key,action,expectedRow){
    if(!item.buyPlan?.lines)return true;
    doc=assetStore.doc;prices=assetStore.prices;
    const plan=item.buyPlan,entry=lineEntry(item),trade=lineOptions(item);
    const s=allocationSummary(doc.allocation,prices),rows=purchaseRowsFor(item,s,purchaseLineSelection(plan,entry,trade),trade,trade.currency);
    const row=rows.find(row=>row.key===key);
    const reason=purchaseOrderReason(rows,row,purchaseLineCurrentQuote(item,entry,trade.currency)?.close??null,action,plan.lines);
    if(!reason&&expectedRow!==undefined&&purchaseRowStamp(item,row)!==expectedRow){
      alert("잠금을 기다리는 동안 회차 기준가나 예정 수량이 바뀌었습니다. 확인한 뒤 다시 입력해 주세요.");
      return false;
    }
    if(reason)alert(reason);
    return !reason;
  }
  function purchaseEditSource(item,key,index,line,ids,atomic,orderAction,expectedRow){
    const plan=item.buyPlan,expected=JSON.stringify(plan),handoff=purchaseSavingTab??purchaseHandoff;
    const rowSave=purchaseWritingRow?.key===key&&purchaseWritingRow.id===item.id?purchaseWritingRow:null;
    const currentAtRequest=atomic?JSON.stringify(assetStore.doc):null;
    let written,deferred=false;
    const options=atomic?{onDeferred:()=>{deferred=true;alert(tradeStorage.deferred);}}:false;
    function change(edit){
      return ()=>{
        doc=assetStore.doc;
        const live=atomic?uniqueItem(item.id)?.it:item,next=live?.buyPlan,stage=line===undefined?next?.stages?.[index]:purchaseBuys(next)[line];
        // 같은 id가 다시 쓰였거나 계획 또는 회차가 바뀌었으면 옛 입력을 쓰지 않는다.
        if(!next||line===undefined&&!stage||!preparePurchaseTrade(live,key,ids)||
          live.buyPlan!==next||JSON.stringify(next)!==expected||orderAction&&!checkPurchaseOrder(live,key,orderAction,expectedRow))return false;
        if(rowSave){
          // 기존 잠금·출처 검사를 통과한 이 쓰기의 직전 행 서명만 받는다.
          const stamps=new Map(currentPurchaseEditRows(live).map(row=>[row.key,purchaseRowStamp(live,row)]));
          rowSave.inputs=rowSave.inputs.filter(([,basis])=>basis.stamp===stamps.get(basis.key));
          rowSave.written=live;
        }
        edit(next,stage);written=live;
        if(handoff?.afterTabSave||atomic&&handoff&&purchaseHandoff===handoff)handoff.committedPlan=live;
        return key;
      };
    }
    function report(ok){
      if(ok===false&&atomic&&!deferred&&!assetStore.localSaveFailed&&JSON.stringify(assetStore.doc)!==currentAtRequest)
        alert("다른 화면에서 기록이 바뀌었습니다. 확인한 뒤 체결을 다시 입력해 주세요.");
      return ok;
    }
    function finish(applied){
      if(applied===false)return rejectPurchaseEdit();
      if(atomic&&applied?.then)return applied.then(ok=>{redrawPurchaseEdit();return report(ok);});
      redrawIdle();return applied;
    }
    return {change,report,finish,options,get written(){return written;}};
  }
  // 누적 0·체크 해제는 체결과 자산 반영을 되돌린다. 추종 ETF 직접 입력은 sourceShares(원래 기준 티커 주수, null이면 원래 빈칸)를 복원한다.
  function clearFill(id,r){
    const found=activeFound(id),plan=found?.it.buyPlan;if(!plan||!r)return;
    if(!purchaseTradeKeySafe(found.it)){warnDuplicatePurchaseTrade();return render();}
    if(!checkPurchaseOrder(found.it,r.key,"clear"))return rejectPurchaseEdit();
    const trade=buyTrade(found.it,plan,oldBuy(plan,r)),lead=leadOf(found.it,plan),back=followsLead(r,lead)?{key:r.key,ticker:assetTradeTicker(r.tradeItem),targetId:lead.id,trade:{...trade,sign:-1,qty:r.shares,value:r.actual},total:{qty:0,value:0}}:null;
    const ids=back?[lead.id]:[];
    if(!preparePurchaseTrade(found.it,r.key,ids))return rejectPurchaseEdit();
    const atomic=!!r.line||atomicPurchaseEdit(),source=purchaseEditSource(found.it,r.key,plan.stages?.indexOf(r.stage),r.line?.key,ids,atomic,"clear");
    const commit=source.change((live,b)=>{
      if(r.line){const buys={...purchaseBuys(live)};delete buys[r.line.key];if(Object.keys(buys).length)live.buys=buys;else delete live.buys;}
      else{if(Object.hasOwn(b,"sourceShares")){if(finite(b.sourceShares)!==null)b.shares=b.sourceShares;else delete b.shares;}else if(finite(b.plannedShares)!==null)b.shares=b.plannedShares;for(const key of ["plannedShares","sourceShares","done","partial","actual","execPrice","tradeTicker","tradePrice","tradeCurrency","tradeTargetId","completionSnapshot","execPending"])delete b[key];}
    });
    const applied=back?allocLink.shift({...back,saveSource:true,atomic:source.options},commit):allocLink.uncheck(r.key,trade,true,commit,source.options);
    return source.finish(applied);
  }
  function writeFill(id,r,b,lead=null,quantityOnly=false){
    const found=activeFound(id),plan=found?.it.buyPlan;if(!plan)return render();
    const ids=lead?[lead.id]:[];
    if(!preparePurchaseTrade(found.it,r.key,ids))return rejectPurchaseEdit();
    const stageIndex=plan.stages?.indexOf(r.stage);
    const done=r.line?b.shares>=b.plannedShares:b.done===true, completed=!r.done&&!quantityOnly&&done;
    if(completed)b.execPending=true;
    else if(!done)delete b.execPending;
    const atomic=!!r.line||completed||atomicPurchaseEdit(),source=purchaseEditSource(found.it,r.key,stageIndex,r.line?.key,ids,atomic,"fill",r.line?purchaseRowStamp(found.it,r):undefined);
    const afterApply=completed&&typeof purchaseHistory==="object"?allocation=>{
      const written=source.written;
      const accounts=purchaseTargets(allocation,prices,written,written.buyPlan).map(row=>row.it);
      const saved=purchaseHistory.capture(accounts,prices,assetFx(prices,allocation));
      if(saved)(r.line?b:written.buyPlan.stages[stageIndex]).completionSnapshot=saved;
    }:undefined;
    // 다시 열린 회차나 이미 완료한 체결의 정정은 과거의 다른 시점으로 덮어쓰지 않는다.
    if(r.done&&r.shares!==b.shares||!r.done&&!completed)delete b.completionSnapshot;
    const commit=source.change((live,stage)=>{
      if(!r.recorded)dropTrades(k=>k===r.key); // 체결 기록이 없는 회차의 반영 기록은 지운 계획의 것(dropTrades 주석)
      if(r.line)live.buys={...purchaseBuys(live),[r.line.key]:b};
      else{delete stage.done;delete stage.partial;delete stage.completionSnapshot;delete stage.execPending;Object.assign(stage,b);}
    });
    // 반영을 확인할 수 없는 옛 기록의 수량 보충은 반영액 정정이 아니다. 기존 원장·계좌를 건드리지 않고 원본만 저장한다.
    if(quantityOnly){
      const change=()=>commit()?saveSection("allocation"):false;
      return source.finish(atomic&&assetStore.saveAllocationTrade?assetStore.saveAllocationTrade(change,source.options):change());
    }
    if(r.recorded){
      const t=buyTrade(found.it,plan,b),dq=(finite(b.shares)||0)-r.shares,dv=(finite(b.actual)||0)-(r.actual||0);
      return source.finish(lead?allocLink.shift({key:r.key,ticker:assetTradeTicker(r.tradeItem),targetId:lead.id,trade:{...t,sign:dq<0||!dq&&dv<0?-1:1,qty:Math.abs(dq),value:Math.abs(dv)},total:{qty:t.qty,value:t.value},saveSource:true,afterApply,atomic:source.options},commit)
        :allocLink.rescale(r.key,t,true,commit,r.line||finite(b.plannedShares)!==null?recordedShares(r.key,oldBuy(plan,r)):null,afterApply,source.options));
    }
    const applied=allocLink.check({key:r.key,saveSource:true,replaceReflection:true,ticker:b.tradeTicker||found.it.ticker,ownId:r.targetId||id,targetId:r.targetId||id,trade:buyTrade(found.it,plan,b),label:`${found.it.name} 분할매수 ${r.label}`,prefer:[`buy:${id}:`],redraw:redrawPurchaseEdit,commit,afterApply,atomic:source.options});
    // 계좌 선택 대기와 즉시 반영 거절 모두 다음 입력으로 이동하지 않는다.
    if(!applied)purchaseEditRejected=true;
    return atomic&&applied?.then?applied.then(source.report):applied;
  }
  // 체크 전에도 누적 주수만 입력한다(체결 금액 칸 없음). 기준가가 있어야 새 체결을 기록하고, 예정액이 없는 직접 입력은 가격·수량·환율로 금액을 계산한다.
  // 금액은 양수만 기록하며 잔량은 유지한다. 체크는 잔량까지 전부 체결한 상태만 표시한다. 0·체크 해제는 기준가 없이도 취소한다.
  function fillShares(id,r,n){
    const found=activeFound(id),plan=found?.it.buyPlan;if(!found||!r||n===null||n<0||(unitOf(r.tradeItem)===1?!Number.isSafeInteger(n):Number(n.toFixed(8))!==n))return rejectPurchaseEdit();
    if(!purchaseTradeKeySafe(found.it)){warnDuplicatePurchaseTrade();return rejectPurchaseEdit();}
    if(n===0)return clearFill(id,r);
    if(!checkPurchaseOrder(found.it,r.key,"fill"))return rejectPurchaseEdit();
    const lead=leadOf(found.it,plan),follow=followsLead(r,lead);
    if(!follow&&r.targetId&&!uniqueItem(r.targetId)){
      if(typeof allocLink==="object")allocLink.notice?.("체결을 반영할 자산 항목이 없거나 계좌를 구분할 수 없습니다.");return rejectPurchaseEdit();
    }
    if(follow&&!uniqueItem(lead.id))return rejectPurchaseEdit();
    if(!r.recorded&&!(r.plannedShares>0))return rejectPurchaseEdit();
    if(!(r.price>0))return rejectPurchaseEdit();
    const old=oldBuy(plan,r),fill=r.fill,qty=r.recorded?r.shares:0,rate=planCurrency(plan,found.it)==="USD"?assetFx(prices,doc.allocation):1;
    const ledger=r.recorded?doc.allocation?.trades?.[r.key]:null,reflected=purchaseReflectionKnown(ledger);
    const noActual=r.recorded&&!!r.stage&&plus(old?.actual)===null&&plus(old?.amount)!==null;
    const ledgerActual=noActual&&reflected&&finite(ledger.qty)===qty?plus(ledger.value):null;
    // 이미 반영한 수량을 고칠 때는 확인된 원장 원가만 쓴다. 불일치하면 원장과 계획 둘 다 그대로 둔다.
    if(noActual&&reflected&&ledgerActual===null)return rejectPurchaseEdit();
    const missingActual=noActual&&ledgerActual===null;
    // 원장으로 수량 반영을 확인할 수 없으면 완료·목표 미확인 체결은 반복 입력도 수량만 정정한다.
    // 한 번 수량을 보충한 옛 기록과 새로 '반영 안 함'을 선택한 기록은 별도 표식 없이 구분할 수 없다.
    const amountOnly=plus(old?.actual),quantityOnly=r.recorded&&!reflected&&
      (missingActual||amountOnly!==null&&(qty===null||r.done||r.unknownTarget));
    const target=r.line&&quantityOnly&&r.done?n:r.plannedShares??n;
    if(n>target||!(target>0))return rejectPurchaseEdit();
    const full=qty>0?(ledgerActual??r.actual)*target/qty:r.line?fill?.actual:r.fill?.actual??plus(old.actual)??plus(old.amount);
    const actual=missingActual?null:(quantityOnly?amountOnly:null)??(full!=null?full*n/target:r.price>0&&rate?n*r.price*rate/1e4:null);if(!missingActual&&!(actual>0))return rejectPurchaseEdit();
    const mapping=!quantityOnly&&fill?.tradeTicker?{tradeTicker:fill.tradeTicker,tradePrice:fill.tradePrice,tradeCurrency:fill.tradeCurrency}:{};
    const b={...old,...mapping,...(!r.recorded&&r.targetId?{tradeTargetId:r.targetId}:follow&&!quantityOnly?{tradeTargetId:lead.id}:{}),...(!r.unknownTarget&&!(quantityOnly&&r.done&&!r.line&&finite(old.plannedShares)===null)?{plannedShares:target}:{}),shares:n,...(missingActual?{}:{actual:quantityOnly?old.actual:Number(actual.toFixed(8))})};
    if(!r.line&&!r.recorded&&fill?.tradeTicker)b.sourceShares=finite(old.shares);
    if(r.line){b.price=old?.price??fill?.price??r.price;b.plannedActual=finite(old?.plannedActual)??(quantityOnly?amountOnly:null)??Number((full??actual).toFixed(8));b.next=old?.next??r.line.next??null;}
    else{delete b.done;delete b.partial;if(!r.unknownTarget&&((quantityOnly&&r.done)||n>=target))b.done=true;else b.partial=true;}
    return writeFill(id,ledgerActual===null?r:{...r,actual:ledgerActual},b,follow?lead:null,quantityOnly);
  }
  all("[data-purchase-done], [data-purchase-buy]").forEach(x=>{
    const id=x.dataset.purchaseDone||x.dataset.purchaseBuy,r=inputRow(id,x);
    bindPurchaseAccountAction(x,checked=>{
      const current=inputRow(id,x);if(!current||checked&&current.done)return render();
      if(!checked)return clearFill(id,current);
      if(current.plannedShares!==null)return fillShares(id,current,current.plannedShares);
      return render();
    },{checkbox:true,read:()=>x.checked,row:r?.key,saves:true,does:r&&`fill:${r.key}`});
  });
  const quantityInputSelector="[data-purchase-shares], [data-purchase-buy-shares]";
  const execInputSelector="[data-purchase-exec]";
  const inputOwner=x=>x.dataset.purchaseShares??x.dataset.purchaseBuyShares??x.dataset.purchaseExec;
  const rowEditSelector=`${quantityInputSelector}, ${execInputSelector}`;
  const canTabTo=x=>x&&!x.disabled&&x.tabIndex>=0&&x.getClientRects().length&&!x.closest("[inert]")&&x.checkVisibility?.({visibilityProperty:true})!==false;
  const matchingRecords=id=>(assetStore.doc.allocation?.groups||[]).flatMap(g=>g.items||[]).filter(it=>it.id===id);
  // 회차표에서 다른 입력을 직접 누르면 저장을 마친 뒤 같은 회차 키의 최신 입력으로 옮긴다.
  const planStamp=it=>JSON.stringify([it.ticker,it.tradeTicker,it.buyPlan]);
  const findRowInput=(selector,id,key)=>[...all(selector)].find(y=>inputOwner(y)===id&&!y.disabled&&purchaseRowInputs.get(y)?.key===key);
  function handoffRowFocus(edit,selector,id,key,record){
    const plan=record?.buyPlan,target=findRowInput(selector,id,key);
    const handoff={edit,target:purchaseRowInputs.get(target),destination:()=>purchaseRowInputs.get(findRowInput(selector,id,key))};purchaseHandoff=handoff;
    const discard=()=>{if(purchaseHandoff===handoff)purchaseHandoff=null;};
    const valid=()=>purchaseHandoff===handoff&&!purchaseEditRejected&&state.tab==="buys"&&
      !el("linkDialog")?.open&&!el("purchaseDialog")?.open&&!document.querySelector("dialog[open]");
    edit?.blur();
    if(!key||!plan||handoff.rebound===null||!valid()){discard();return;}
    if(redrawLater)render();
    const focus=()=>{
      const live=findRowInput(selector,id,key);
      discard();
      if(!live)return;
      live.focus({preventScroll:true});
    };
    const currentRows=()=>matchingRecords(record.id);
    const saved=handoff.result;
    if(saved?.then){
      const stamp=planStamp(handoff.rebound??record),noInput=()=>!document.activeElement||document.activeElement===document.body;
      if(!noInput()){discard();return;}
      saved.then(ok=>{
        const [fresh,...duplicates]=currentRows();
        if(ok===false||!valid()||duplicates.length||!fresh||planStamp(fresh)!==(handoff.committedPlan?planStamp(handoff.committedPlan):handoff.rebound?planStamp(handoff.rebound):stamp)||!noInput()){discard();return;}
        // 저장 알림을 받지 않은 환경에서도 새 입력을 그린 다음 이동한다.
        if(redrawLater||doc!==assetStore.doc)render();
        focus();
      },discard);
    }else{
      const [fresh,...duplicates]=currentRows();
      // 동기 저장은 그 자리에서 바뀐 DOM이 확정된다.
      if(activeFound(id)?.it===record&&record.buyPlan===plan||
        saved!==false&&!duplicates.length&&fresh?.buyPlan&&planStamp(fresh)===planStamp(handoff.committedPlan??handoff.rebound??record))focus();
      else discard();
    }
  }
  // Tab 기본 이동은 브라우저에 둔다. 같은 숫자의 표기 수정도 기존 저장은 그대로 한다.
  function rememberRowTab(x,e){
    if(e.key!=="Tab"||e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||
      state.tab!=="buys"||assetStore.tradeCurrent?.()===false)return;
    const prior=purchaseRowInputs.get(x),record=prior?.record;
    // 대기 중에는 앞 저장이 이 입력의 숫자 기준을 바꿀 수 있다. 그때는 저장 순서에서 다시 비교한다.
    if(!record?.buyPlan||!purchasePendingSave&&numIn(x.value)===prior.initial||uniqueItem(record.id)?.it!==record)return;
    const table=x.closest("#purchaseTable:not(.btc)");if(!table)return;
    const inputs=[...table.querySelectorAll(rowEditSelector)].filter(canTabTo),index=inputs.indexOf(x);
    const next=index<0?null:inputs[index+(e.shiftKey?-1:1)],bound=purchaseRowInputs.get(next);
    if(!bound||(bound.origin??bound.record)!==(prior.origin??record))return;
    const id=record.id,selector=next.dataset.purchaseExec!==undefined?execInputSelector:quantityInputSelector;
    const liveInput=()=>findRowInput(selector,id,bound.key);
    const row=bound.record===record?null:currentPurchaseEditRows(record).find(r=>r.key===bound.key);
    if(bound.record!==record&&!row)return;
    const target=row?{key:row.key,record,stamp:purchaseRowStamp(record,row)}:bound;
    purchaseEditRejected=false;
    let sourceAtSave;
    const handoff={edit:x,target,table,destination:()=>purchaseRowInputs.get(liveInput()),beforeTabSave(){
      // 이 값은 초점 복구에만 쓰며, 저장의 회차 검증은 입력 자체의 근거를 사용한다.
      const [latest,...duplicates]=matchingRecords(id),source=purchaseRowInputs.get(x),destination=purchaseRowInputs.get(next);
      if(duplicates.length||!latest?.buyPlan||source?.key!==prior.key||destination?.key!==bound.key||
        source.record!==latest&&destination.record!==latest)return;
      sourceAtSave=source;
      if(destination.record===latest)handoff.target=destination;
    },afterTabSave(result){
      const settled=ok=>{
        const [saved,...duplicates]=matchingRecords(id),written=handoff.committedPlan;
        if(ok!==true||!sourceAtSave||!written||duplicates.length||!saved||JSON.stringify(saved)!==JSON.stringify(written)||
          handoff.rebound===null||assetStore.tradeCurrent?.()===false||handoff.value===sourceAtSave.initial){discard();return;}
        const savedDoc=assetStore.doc,savedRaw=assetStore.leaveSnapshot?.(),savedItem=JSON.stringify(saved);
        // focusin 및 이미 예정된 redraw가 끝난 다음, 추가 렌더 없이 최신 입력만 찾는다.
        setTimeout(()=>{
          if(purchaseHandoff!==handoff)return;
          discard();
          if(purchaseEditRejected||state.tab!=="buys"||document.activeElement!==document.body||
            document.hasFocus?.()===false||document.querySelector("dialog[open]")||assetStore.doc!==savedDoc||
            assetStore.tradeCurrent?.()===false||assetStore.leaveSnapshot?.()!==savedRaw)return;
          const [fresh,...duplicates]=matchingRecords(id),live=liveInput();
          if(duplicates.length||!fresh?.buyPlan||JSON.stringify(fresh)!==savedItem||!canTabTo(live)||
            purchaseRowInputs.get(live)?.record!==fresh)return;
          live.focus({preventScroll:true});
          if(document.activeElement===live)live.select?.();
        },0);
      };
      (result?.then?result:Promise.resolve(result)).then(settled,discard);
    }};
    const discard=()=>{if(purchaseHandoff===handoff)purchaseHandoff=null;};
    purchaseHandoff=handoff;
    setTimeout(()=>{if(!("result" in handoff))discard();},0);
  }
  function bindRowInput(x,selector,read,priceEdit=false){
    const id=inputOwner(x),record=activeFound(id)?.it,plan=record?.buyPlan,r=inputRow(id,x);
    const key=r?.key,prior=plan&&key?{key,record,stamp:purchaseRowStamp(record,r),initial:numIn(x.value)}:null;
    if(prior)purchaseRowInputs.set(x,prior);
    bindPurchaseInput(x,read,value=>{
      const latest=purchaseRowInputs.get(x);
      const commit=()=>record&&(latest!==prior||!findItemByRef(record)||doc!==assetStore.doc)
        ?renderPurchases({field:x,id,prior:latest,value,priceEdit})
        :priceEdit?repriceFill(x,id,value):fillShares(id,r,value);
      const table=x.closest?.("#purchaseTable:not(.btc)");
      if(!table||!latest)return commit();
      const inputs=[...table.querySelectorAll(rowEditSelector)].flatMap(input=>{
        const basis=purchaseRowInputs.get(input);
        return basis?.record.id===id?[[input,basis]]:[];
      });
      const rowSave={id,key:latest.key,inputs},previous=purchaseWritingRow;
      purchaseWritingRow=rowSave;
      let result;
      try{result=commit();}finally{purchaseWritingRow=previous;}
      const publish=ok=>{
        // 초점과 별도로, 성공한 자기 저장과 최신 원본이 같은 경우만 그 행의 근거를 넘긴다.
        const [saved,...duplicates]=matchingRecords(id);
        if(ok!==true||!rowSave.written||duplicates.length||!saved?.buyPlan||assetStore.tradeCurrent?.()===false||
          JSON.stringify(saved)!==JSON.stringify(rowSave.written))return;
        doc=assetStore.doc;prices=assetStore.prices;
        const stamps=new Map(currentPurchaseEditRows(saved).map(row=>[row.key,purchaseRowStamp(saved,row)]));
        for(const [input,basis] of rowSave.inputs){
          const stamp=stamps.get(basis.key);
          // 다른 행은 서명이 고스란히 같은 경우에만 최신 문서 참조를 가진다.
          if(!stamp||purchaseRowInputs.get(input)!==basis||basis.key!==rowSave.key&&stamp!==basis.stamp)continue;
          purchaseRowInputs.set(input,{...basis,record:saved,stamp,origin:basis.origin??basis.record,initial:input===x?value:basis.initial});
        }
      };
      // 바로 뒤의 change가 시작되기 전에 저장 결과에 직접 이어서 근거를 갱신한다.
      if(result?.then)result.then(publish,()=>{});
      else publish(result);
      return result;
    });
    if(x.closest?.("#purchaseTable.btc"))return;
    x.onkeydown=e=>rememberRowTab(x,e);
    let pressedEdit=null;
    x.onpointerdown=e=>{
      const active=focusedPurchaseEdit();
      pressedEdit=!x.disabled&&e.button===0&&active!==x?active:null;
      if(pressedEdit){purchasePointerDown=true;e.preventDefault();}
    };
    x.onpointercancel=()=>{pressedEdit=null;};
    if(!priceEdit)x.ontouchend=e=>{
      if(!e.cancelable||e.touches.length||e.changedTouches.length!==1||
        !globalThis.matchMedia?.("(max-width:700px)")?.matches)return;
      // 가까운 입력으로 보정된 터치라도 원래 좌표가 이 행의 달러 가격 칸이면 수량 입력을 열지 않는다.
      const price=x.closest?.(".purchase-row")?.querySelector(".stage-price:has(>.krw)");
      const {clientX,clientY}=e.changedTouches[0];
      if(price?.contains(document.elementFromPoint(clientX,clientY))){
        pressedEdit=null;e.preventDefault();
        // 잘못 보정된 클릭만 취소하고, 바깥 탭의 기존 change·저장 경로는 유지한다.
        focusedPurchaseEdit()?.blur();
      }
    };
    x.onclick=()=>{
      const edit=pressedEdit;pressedEdit=null;if(!edit||edit!==focusedPurchaseEdit())return;
      purchasePointerDown=false;purchaseEditRejected=false;
      handoffRowFocus(edit,selector,id,key,record);
    };
  }
  all(quantityInputSelector).forEach(x=>bindRowInput(x,quantityInputSelector,()=>numIn(x.value)));
  all("[data-purchase-partial]").forEach(x=>{x.indeterminate=true;});
  // 도달 상자의 [체결]은 그 회차 체크박스를 켠 것과 같은 경로(잔량까지 체결)다.
  // 편집 입력의 blur 저장이 다시 그리면 이 렌더의 rowData는 옛 값이 된다. 그래서 버튼은 blur 뒤 가장 최근 렌더가 등록한 actPurchaseRow를 부른다.
  actPurchaseRow=(id,key,stageIndex)=>{
    const stage=key===undefined?planOf(id)?.stages?.[Number(stageIndex)]:null;
    const r=rowData.get(key!==undefined?`buy:${id}:${key}`:stage?`buy:${id}:${stage.id||`#${stageIndex}`}`:"");if(!r||r.done||r.plannedShares===null)return render();
    return fillShares(id,r,r.plannedShares);
  };
  all("[data-purchase-act]").forEach(b=>{const rowKey=inputKey(b.dataset.purchaseAct,b,planOf(b.dataset.purchaseAct));bindPurchaseAccountAction(b,()=>actPurchaseRow?.(b.dataset.purchaseAct,b.dataset.key,b.dataset.stage),
    {read:()=>true,row:rowKey,saves:true,does:`fill:${rowKey}`});ignoreRepeatTap(b,"fill");});
  // 체결가는 당시 실제 매수 종목(tradeTicker, 없으면 계획 종목) 1주·1 BTC의 회차 평균이며 통화는 tradeCurrency → 계획 통화다.
  // 표시는 execPrice → tradePrice → price. 입력 때만 양수를 execPrice에 저장하고 빈칸·기본값(tradePrice → price)은 delete한다.
  // 기준가·수량·배분용 금액·자산 보유는 재계산하지 않고 평균매수가만 allocLink.reprice로 맞춘다. 수량 정정은 기존 execPrice를 유지한다(fillShares의 old 복사).
  function readExecPrice(x){
    if(!moneyInputValidate(x)){x.reportValidity();return;}
    const n=numIn(x.value);if(n!==null&&n<=0){x.setCustomValidity("체결가는 0보다 큰 숫자로 입력해 주세요.");x.reportValidity();return;}
    return n;
  }
  const confirmButtons=new Map(),inputSlot=x=>x.dataset.key!==undefined?`line:${x.dataset.key}`:`stage:${x.dataset.stage}`;
  all("[data-purchase-exec-confirm]").forEach(button=>{
    const id=button.dataset.purchaseExecConfirm,r=inputRow(id,button),item=activeFound(id)?.it;
    const stamp=r&&item?purchaseRowStamp(item,r):null;
    if(r)confirmButtons.set(inputSlot(button),button);
    bindPurchaseAccountAction(button,()=>confirmExecPrice(button,id,r,stamp),{row:r?.key,saves:true});ignoreRepeatTap(button,"confirm");
  });
  all(execInputSelector).forEach(x=>{
    const original=x.value;
    bindRowInput(x,execInputSelector,()=>readExecPrice(x),true);
    const tabKeydown=x.onkeydown;
    x.onkeydown=e=>{
      if(e.key==="Tab")return tabKeydown?.(e);
      if(e.isComposing||e.defaultPrevented||!["Escape","Enter"].includes(e.key))return;
      e.preventDefault();
      if(e.key==="Escape"){
        e.stopPropagation();x.value=original;x.setCustomValidity("");
        x.dataset.escaping="1";try{x.blur();}finally{delete x.dataset.escaping;}
        return;
      }
      const price=readExecPrice(x);if(price===undefined)return;
      const button=confirmButtons.get(inputSlot(x));
      if(price!==numIn(original)||!button)return x.blur();
      // 값이 같은 Enter만 확인이다. 표시 형식만 바뀌어도 blur가 따로 저장하지 않게 한다.
      x.value=original;x.dataset.escaping="1";
      try{return button.onclick();}finally{delete x.dataset.escaping;}
    };
  });
  function confirmExecPrice(button,id,r,stamp){
    const item=activeFound(id)?.it,plan=item?.buyPlan;
    const index=Number(button.dataset.stage);
    if(!plan||!r?.execPending||inputKey(id,button,plan)!==r.key||
      !r.line&&plan.stages?.[index]!==r.stage||purchaseRowStamp(item,r)!==stamp)return false;
    // 가격·완료 스냅샷·원장을 건드리지 않는다. 변경 검증과 저장은 기존 체결 잠금 경로를 쓴다.
    const source=purchaseEditSource(item,r.key,index,r.line?.key,[],true);
    const commit=source.change((_plan,fill)=>{delete fill.execPending;});
    const change=()=>commit()?saveSection("allocation"):false;
    return source.finish(assetStore.saveAllocationTrade(change,source.options));
  }
  function repriceFill(x,id,n){
    const found=activeFound(id),plan=found?.it.buyPlan,b=x.dataset.key!==undefined?purchaseBuys(plan)[x.dataset.key]:plan?.stages?.[Number(x.dataset.stage)];
    if(!b||x.dataset.key===undefined&&!purchaseStageRecorded(b))return rejectPurchaseEdit();
    const key=`buy:${id}:${x.dataset.key??b.id??`#${x.dataset.stage}`}`;
    const execPrice=n===null||n===finite(execBase(b))?undefined:n,trade=buyTrade(found.it,plan,{...b,execPrice});
    if(!preparePurchaseTrade(found.it,key))return rejectPurchaseEdit();
    const atomic=b.execPending===true||atomicPurchaseEdit(),source=purchaseEditSource(found.it,key,Number(x.dataset.stage),x.dataset.key,[],atomic);
    const commit=source.change((_plan,fill)=>{
      if(!Object.is(fill.execPrice,execPrice))delete fill.completionSnapshot;
      if(execPrice===undefined)delete fill.execPrice;else fill.execPrice=execPrice;
      delete fill.execPending;
    });
    return source.finish(allocLink.reprice(key,trade,commit,source.options));
  }
  if(typeof bindPurchaseAvgDropButtons==="function")bindPurchaseAvgDropButtons(el("buysView"),redrawIdle,bindPurchaseAccountAction);
  all("[data-purchase-alert-all]").forEach(button=>bindPurchaseAccountAction(button,()=>{
    const item=selected&&button.dataset.purchaseAlertAll===String(selected.it.id??"")?findItemByRef(selected.it)?.it:uniqueItem(button.dataset.purchaseAlertAll)?.it;
    if(!item?.buyPlan)return;
    const on=button.dataset.on==="on",onAt=on?new Date().toISOString():null;
    for(const {it:planItem} of purchaseItems()){
      if(!planItem.buyPlan||purchaseAlertTicker(planItem)!==purchaseAlertTicker(item))continue;
      const plan=planItem.buyPlan,n={...plan.notify,stages:on};
      if(onAt)n.onAt=onAt;
      delete n.keys;plan.notify=n;(plan.stages||[]).forEach(stage=>delete stage.notify);
    }
    const saved=saveSection("allocation");render();return saved;
  }));
}
// ---------- 계획 창 ----------
// 종목은 검색 목록에서 고른다(이름·그룹·소분류·종목 코드, 띄어 쓴 낱말이 모두 들어간 종목). 이미 계획이 있는 종목을 고르면 그 계획을 연다. 수정할 때는 종목 고정.
// 새 방식은 이동평균선 돌파(기본)·매수대기. 기존 직접 입력을 포함해 체결 기록이 있으면 방식을 바꾸지 않는다.
let purchaseDraft=null,editing=null,editingOpened=null,budgetAuto=true,originalMode="lines",openedBudget=null,purchaseDialogSaving=false;
const form=()=>el("purchaseForm"), pickedItem=()=>editing?resolveOpenedPurchase(editingOpened):uniqueItem(form().item.value), mode=()=>form().mode.value;
const draftCurrency=()=>{const it=pickedItem()?.it;return purchaseDraft?.currency||quoteOf(it)?.currency||form().manualCurrency.value||"KRW";};
// 검색 목록·고른 종목 한 줄의 설명(이스케이프는 item-search.js).
function itemInfo({g,it},s){
  const v=s.items.get(it.id)?.value||0,t=finite(it.target),holding=purchaseAllocationSummary(doc.allocation,prices,it,it.buyPlan,s);
  return [g.name,it.section,tracksETF(it)?`${it.ticker} → ${assetTradeTicker(it)}`:it.ticker,finite(it.shares)!==null?`보유 ${holdingQty(finite(it.shares),it)}`:`평가액 ${man(v)}`,`선택 항목 ${pc(s.pct(v))}${t!==null?` / 목표 ${pc(t)}`:""}`,`전체 계좌 ${pc(holding.pct)}`].filter(Boolean).join(" · ");
}
// 검색 칸(item-search.js, 분할매도·재매수 창과 공통)은 처음 그릴 때 만든다.
let pickerUi=null;
const picker=()=>pickerUi||=itemSearch.create(el("purchaseItemSearch"),{id:"purchase",label:"purchaseItemLabel",empty:"자산 배분에 종목이 없습니다.",
  rows:()=>{const s=allocationSummary(doc.allocation,prices);return purchaseItems().map(r=>({id:r.it.id,name:r.it.name,info:itemInfo(r,s),badge:linkedPlans(r.it,s).length?"계획 있음":"",words:[r.it.name,r.g.name,r.it.section,r.it.ticker,r.it.tradeTicker]}));},
  current:()=>{const p=pickedItem();return p?{name:p.it.name,info:itemInfo(p,allocationSummary(doc.allocation,prices))}:null;},
  locked:()=>!!editing,pick:id=>pickPurchaseItem(id),repick:()=>{form().item.value="";renderDraft();}});
const renderPicker=()=>picker().render();
function pickPurchaseItem(itemId){
  const found=uniqueItem(itemId);if(!found)return;
  const plan=found.it.buyPlan?found:linkedPlans(found.it,allocationSummary(doc.allocation,prices))[0];if(plan){openPurchase(plan.it);return;}
  form().item.value=itemId;if(quoteOf(found.it))delete purchaseDraft.currency; // 시세가 있으면 그 통화(전에 고른 종목의 직접 선택은 버림)
  budgetAuto=true;renderDraft();
}
// 비트코인은 시선(60분봉) 단위와 '시선만'·'시선 + 일선' 단계를 고를 수 없게 하고, 이미 고른 값이면 일선(단계는 일선만)으로 옮긴다. 창 입력만 바꾸며 기록은 저장할 때.
function fitLineUnits(it){
  const f=form(),off=hourless(it),options=sel=>Array.from(sel?.options||[]);
  for(const sel of [f.lineStartUnit,f.lineLastUnit])options(sel).forEach(o=>{if(o.value==="선")o.disabled=off;});
  options(f.lineSet).forEach(o=>{if(["hour","legacy"].includes(o.value))o.disabled=off;if(o.value==="all"){o.dataset.label??=o.textContent;o.textContent=off?"일선 + 주선 + 월선":o.dataset.label;}});
  if(!off)return;
  for(const sel of [f.lineStartUnit,f.lineLastUnit])if(sel.value==="선")sel.value="일선";
  if(["hour","legacy"].includes(f.lineSet.value))f.lineSet.value="day";
}
const NO_HOUR="비트코인은 60분봉(시선)을 수집하지 않습니다. 일선·주선·월선을 고르세요.";
const hourPicked=it=>hourless(it)&&[lineStartDraft(),lineEndPriced()?"":lineLastDraft()].some(n=>movingLineUnit(n)==="선");
const renderDraft=()=>{
  renderPicker();const picked=pickedItem(),it=picked?.it;fitLineUnits(it);const info=el("purchaseTrackingInfo"),target=el("purchaseTargetInfo");
  const first=it?targetsOf(it,purchaseDraft)[0]:null,tracking=first?trackingInfo(it,first.it):"";
  info.hidden=mode()==="wait"||!tracking;target.hidden=mode()==="wait"||!first;info.innerHTML=tracking;target.innerHTML=first?targetInfo(first,allocationSummary(doc.allocation,prices)):"";
  el("purchaseLines").hidden=mode()!=="lines";el("purchaseWait").hidden=mode()!=="wait";el("purchaseManual").hidden=mode()!=="manual";
  form().waitPeriod.disabled=form().waitUnit.disabled=mode()!=="wait";
  el("purchasePlanHint").textContent=mode()==="wait"?"매수대기는 원하는 선까지 기다렸다가 알림을 받고 매수를 결정하는 전략입니다. 알림을 받으려면 동기화와 알림 탭의 기기 수신 설정을 연결하세요.":"체결은 카드에서 누적 주수로 기록합니다. 실제 산 주수만 자산 배분에 더하고 남은 주수는 계속 표시합니다.";
  renderLines();renderWait();renderPurchaseDraft();
};
function waitDraft(){
  const f=form(),n=numIn(f.waitPeriod.value);
  return {line:Number.isInteger(n)?purchaseLineName(`${n}${f.waitUnit.value}`):""};
}
function renderWait(){
  if(mode()!=="wait")return;
  const it=pickedItem()?.it,box=el("waitResult"),hint=t=>`<p>${t}</p>`;
  if(!it){box.innerHTML=hint("종목을 먼저 고르세요.");return;}
  if(!waitMarket(it)){box.innerHTML=hint(`<span class="ladder-error">매수대기는 자산 배분에서 국내·미국 시세 종목 코드를 넣은 종목만 쓸 수 있습니다(비트코인 제외).</span>`);return;}
  const wait=waitDraft();
  if(!wait.line){box.innerHTML=hint(`<span class="ladder-error">기준선 기간은 1~400의 정수로 넣으세요.</span>`);return;}
  const info=purchaseWaitInfo({wait},waitEntry(it)),cur=purchaseQuoteKind(it.ticker)==="국내"?"KRW":"USD";
  box.innerHTML=goldNote(it)+hint(`<b>${escA(movingLineText(info.line))}</b>${info.price?` · 기준가 <b>${priceText(info.price,cur)}</b>${info.current?` · 현재가 ${priceText(info.current,cur)}${info.reached?` <span class="purchase-due">기준선 도달</span>`:` · 선 위 +${nf2.format(info.gapPct)}%`}`:""}`:" · 기준선 시세 대기"}`)
    +hint(`<small>${info.price?"현재가가 이 선 이하가 되면 알립니다.":"저장하면 선택한 선의 시세를 수집합니다. 봉이 부족하면 계산될 때까지 기다립니다."} 매수 금액·목표 가격 없이 대기할 수 있습니다.</small>`);
}
// 이동평균선 돌파 설정: 총 매수 금액 = 자산 배분 목표 비중 × 기준 총자산 − 전체 계좌 평가액 + 이미 체결한 금액(assets-calc.js purchaseAutoBudget).
// 새 계획은 자동으로 채우고, 직접 고친 금액은 그대로 둔다('다시 계산'으로 되돌림). 미리보기 회차는 assets-calc.js purchaseLineRows(지금 이동평균).
// 목표 비중은 자산 배분이 단일 기준이라 창에서는 읽기만 하고 계획에 저장하지 않는다. 자산 배분에서 바꾸면 저장 때 총 매수 금액도 다시 계산한다(syncPurchaseTargets).
// 옛 계획 목표(lines.target)는 자산 배분에 목표가 없을 때만 그대로 두고, 자산 배분 목표가 있으면 저장할 때 지운다.
const legacyTarget=()=>finite(purchaseDraft?.lines?.target);
function draftHolding(it,s=allocationSummary(doc.allocation,prices)){const legacy=legacyTarget();return purchaseAllocationSummary(doc.allocation,prices,it,{lines:legacy!==null?{target:legacy}:{}},s);}
function targetNote(h){
  const link='<a href="assets.html#alloc">자산 배분</a>';
  if(!h||h.target===null)return `${link}에 목표가 없습니다. 목표를 넣거나 총 매수 금액을 직접 넣으세요.`;
  if(h.scope==="plan")return `이 계획에만 저장된 옛 목표입니다. ${link}에 목표를 넣으면 그 값을 따릅니다.`;
  const own=h.rows.filter(r=>finite(r.it.target)!==null).length;
  return `${h.scope==="section"?"소분류 목표":own>1?`연결 계좌 ${own}개 목표 합`:"종목 목표"} · ${link}에서 바꾸면 분할매도·재매수와 함께 바뀝니다.`;
}
// 마지막 목표: 시·일·주·월선을 고르면 그 선까지 names에 저장하고 end는 지운다. '직접 입력'(빈 값)이면 end에 목표 가격을 저장한다(비우면 저장 전에 막는다).
const lineEndPriced=()=>form().lineLastUnit.value==="";
function linesDraft(){
  const f=form(),priced=lineEndPriced(),end=priced?numIn(f.lineEnd.value):null,start=lineStartDraft(),names=draftLineNames(priced?null:lineLastDraft()),it=pickedItem()?.it;
  const explicit=!!purchaseDraft.lines?.startLine||!purchaseDraft.lines||start!==purchaseLineNames(purchaseDraft.lines)[0];
  const legacy=legacyTarget(),keep=legacy!==null&&!!it&&draftHolding(it).assetTarget===null;
  return {names,...(explicit&&start?{startLine:start}:{}),...(priced?{end}:{}),budget:numIn(f.lineBudget.value),...(keep?{target:legacy}:{})};
}
function lineStartDraft(){
  const f=form(),n=numIn(f.lineStartPeriod.value);
  return Number.isInteger(n)?purchaseLineName(`${n}${f.lineStartUnit.value}`):"";
}
function lineLastDraft(){
  const f=form(),n=numIn(f.lineLastPeriod.value);
  return Number.isInteger(n)?purchaseLineName(`${n}${f.lineLastUnit.value}`):"";
}
const draftLineNames=(last=null)=>{
  const old=purchaseLineNames(purchaseDraft.lines),start=lineStartDraft();
  if(form().lineSet.value==="custom"&&start===old[0]&&(last===null||last===old[old.length-1]))return old;
  return purchaseLineRange(lineSetNames(form().lineSet.value)||old,start,last);
};
function renderLines(){
  const f=form(), picked=pickedItem(), it=picked?.it, lines=mode()==="lines";
  const entry=lines?lineEntry(it):null,cur=lines?planCurrency(purchaseDraft,it,true):quoteOf(it)?.currency||"KRW";
  // 메인 카드·체결 제한과 같은 시세를 한 번 골라 편집 상단의 가격/날짜와 도달 판정에 함께 쓴다.
  const q=lines?purchaseLineCurrentQuote(it,entry,cur):currentQuote(it);
  const priced=lineEndPriced(), last=priced?"":lineLastDraft(), lastMa=last?plus(entry?.ma?.[last]):null;
  f.lineStartPeriod.disabled=f.lineStartUnit.disabled=f.lineLastUnit.disabled=!lines;
  f.lineLastPeriod.hidden=priced;f.lineLastPeriod.disabled=!lines||priced;
  f.lineEnd.hidden=!priced;f.lineEnd.disabled=!lines||!priced;f.lineEnd.placeholder=`목표 가격 (${cur==="USD"?"$":"원"})`;
  f.lineBudget.disabled=!lines;
  el("manualCurrencyField").hidden=!picked||!!q;
  const box=el("lineResult"), list=el("linePreview"), hint=t=>`<p class="hint">${t}</p>`;list.innerHTML="";
  el("lineEndNote").textContent=q?`${lastMa?`${startText(last)} ${priceText(lastMa,cur)} · `:""}현재가 ${priceText(q.close,cur)} · ${q.asOf.slice(5)}`:"";
  const s=allocationSummary(doc.allocation,prices),holding=draftHolding(it,s);
  f.lineTarget.value=picked&&holding.target!==null?holding.target:"";el("lineTargetNote").innerHTML=picked?targetNote(holding):"종목을 고르면 자산 배분 목표를 표시합니다.";
  if(!lines)return;
  if(!picked){box.innerHTML=hint("종목을 먼저 고르세요.");return;}
  if(!lineMarket(it)){box.innerHTML=`<p class="ladder-error">자산 배분에서 국내·미국 시세 종목 코드나 비트코인(BTC-USD)을 넣은 종목을 고르세요.</p>`;return;}
  const target=holding.target, value=holding.value;
  const spent=Object.values(purchaseBuys(purchaseDraft)).reduce((n,b)=>n+Math.max(0,finite(b?.actual)||0),0), goal=target!==null?target/100*s.base:null;
  const auto=purchaseAutoBudget(purchaseDraft,holding,target);
  if(budgetAuto&&auto!==null)f.lineBudget.value=moneyInputText(auto);
  const moneyValid=[f.lineBudget,...(priced?[f.lineEnd]:[])].map(x=>moneyInputValidate(x)).every(Boolean);
  if(!moneyValid){box.innerHTML=hint("금액과 가격의 입력 범위를 확인해 주세요.");return;}
  el("lineBudgetNote").textContent=goal===null?"자산 배분에 목표 비중을 넣으면 계산합니다":`목표 ${pc(target)} ${man(goal)} − 전체 계좌 보유 ${man(value)}${spent?` + 체결 ${man(spent)}`:""} = ${man(auto)}${numIn(f.lineBudget.value)!==auto?" · 직접 고친 금액":""}`;
  const draft=linesDraft(), {rows,skipped,left}=purchaseLineSelection({lines:draft,buys:purchaseDraft.buys},entry,{...lineOptions(it,purchaseDraft),currency:cur}), open=rows.filter(r=>!r.done), known=lineKnown(draft,entry);
  const skippedKeys=new Set(skipped.map(r=>r.key));
  const out=[];
  if(!lineStartDraft())out.push(`<span class="ladder-error">시작선 기간은 1~400의 정수로 넣으세요.</span>`);
  else if(hourPicked(it))out.push(`<span class="ladder-error">${NO_HOUR}</span>`);
  else if(draft.end!==undefined&&!(draft.end>0))out.push(`<span class="ladder-error">마지막 목표 가격은 0보다 크게 넣으세요.</span>`);
  else if(draft.end===undefined&&!lineLastDraft())out.push(`<span class="ladder-error">마지막 목표 평균선 기간은 1~400의 정수로 넣으세요.</span>`);
  else if(!draft.names.length)out.push(`<span class="ladder-error">마지막 목표 평균선은 시작선과 같거나 뒤에 있어야 합니다.</span>`);
  else if(!(draft.budget>0))out.push(`<span class="ladder-error">${goal!==null&&goal<=value?"지금 평가액이 목표 이상이라 더 살 금액이 없습니다.":"총 매수 금액을 넣으세요."}</span>`);
  else{
    const rate=cur==="USD"?s.fx:1, now=q?.close??null;
    const partial=open.filter(r=>r.remainingShares>0).length;
    out.push(`<b>${escA(startText(lineStartDraft()))}</b>부터 계산하고 기준가가 낮은 회차부터 매수합니다.`);
    if(draft.end===undefined)out.push(`<b>${escA(startText(draft.names[draft.names.length-1]))}</b>의 도달 회차까지 매수합니다.`);
    out.push(`<b>${open.length}회</b>${partial?` · 부분 체결 ${partial}회`:open.length?` · <b>${perRoundText(open)}</b>${cur==="USD"&&rate&&open.every(r=>r.amount===open[0].amount)?` <small>(약 ${priceText(open[0].amount*1e4/rate,"USD")})</small>`:""}`:""}${spent?` · 체결 ${man(spent)}`:""}`);
    if(left>0&&open.some(r=>!purchaseBuys(purchaseDraft)[r.key])&&purchaseLineLevels(draft,entry).filter(r=>!purchaseBuys(purchaseDraft)[r.key]&&!skippedKeys.has(r.key)).length>rows.filter(r=>!purchaseBuys(purchaseDraft)[r.key]).length)out.push('<small>예산에 맞춰 회차 간격을 넓혀 고르게 나눴습니다.</small>');
    const aboveNote=aboveLastNote(draft,entry,v=>priceText(v,cur));if(aboveNote)out.push(`<small>${escA(aboveNote)}</small>`);
    if(skipped.length)out.push(`<small>${escA(skippedPurchaseText(skipped))}</small>`);
    if(draft.startLine&&!known.includes(draft.startLine))out.push(`<small>시작 이동평균선의 시세를 기다립니다. 저장하면 선택한 선의 시세를 수집하고, 시세가 채워진 뒤 매수 회차를 계산합니다.</small>`);
    else if(draft.end===undefined&&!known.includes(draft.names[draft.names.length-1]))out.push(`<small>마지막 목표 평균선의 시세를 기다립니다. 저장하면 선택한 선의 시세를 수집하고, 시세가 채워진 뒤 매수 회차를 계산합니다.</small>`);
    else if(!known.length)out.push(`<small>${escA(it.ticker)}의 이동평균 시세가 아직 없습니다. 저장하면 다음 수집${hourless(it)?"":"(장중 30분마다)"}부터 이동평균을 받아 단계 회차가 채워지고, 그 전에는 목표가 회차만 있습니다.</small>`);
    const tradeTarget=targetsOf(it,purchaseDraft,s)[0]?.it||it;
    list.innerHTML=rows.map(r=>{const b=purchaseBuys(purchaseDraft)[r.key],fill=!r.done&&!b?purchaseTrackingFill(r,it,prices,s.fx,cur,tradeTarget):null,qty=r.plannedShares??fill?.shares,actualItem=b?recordedTarget(it,b,`buy:${it.id}:${r.key}`).tradeItem:tradeTarget;
      return `<span class="${r.done?"done":now!==null&&now>=r.price?"due":""}"><b>${escA(movingLineText(purchaseLineLabel(r)))}</b> ${r.price?priceText(r.price,cur):""}${r.done?" · 체결":qty!==null&&qty!==undefined?`${otherCode(it,assetTradeTicker(tradeTarget))?" →":" · 매수"} ${qtyText(qty,actualItem)}`:" · 수량 계산 불가"}</span>`;}).join("");
  }
  box.innerHTML=goldNote(it,q)+out.map(l=>`<p>${l}</p>`).join("");
}
function renderPurchaseDraft(){
  const stages=purchaseDraft.stages||[], it=pickedItem()?.it, cur=draftCurrency(), unit=unitOf(it);
  el("purchaseStageRows").innerHTML=stages.map((stage,i)=>tradeStageEditorCard(`${i+1}차${purchaseStageRecorded(stage)?`<small>${stage.done?"매수 완료":"부분 체결"}</small>`:""}`,
    `<label>${tracksETF(it)?"기준 티커 가격":"매수 가격"} (${cur==="USD"?"$":"원"})<input type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" data-purchase-field="price" data-stage="${i}" value="${escA(moneyInputText(finite(stage.price)))}"${purchaseStageRecorded(stage)?" readonly":""}></label>
    <label>${tracksETF(it)?purchaseStageRecorded(stage)?"실제 ETF 계획 수량":"기준 티커 수량":"계획 수량"} (${qtyUnit(it).trim()})<input type="number" min="0" step="${unit<1?"any":"1"}" inputmode="decimal" data-purchase-field="shares" data-stage="${i}" value="${purchasePlannedShares(stage)??""}"${purchaseStageRecorded(stage)?" readonly":""}></label>
    <label>예정액 (만원)<input type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" data-purchase-field="amount" data-stage="${i}" value="${escA(moneyInputText(finite(stage.amount)))}"${purchaseStageRecorded(stage)?" readonly":""}></label>
    <label class="date-field">매수 예정일<input type="date" data-purchase-field="date" data-stage="${i}" value="${escA(stage.date||"")}"></label>
    <label class="condition-field">매수 조건<input maxlength="100" placeholder="예: 기준가 도달" data-purchase-field="condition" data-stage="${i}" value="${escA(stage.condition||"")}"></label>`,
    `<button class="btn mini ghost" type="button" data-purchase-remove="${i}" aria-label="${i+1}차 회차 삭제">삭제</button>`,stage.done?"done":"")).join("");
  form().manualCurrency.disabled=stages.some(purchaseStageRecorded);
  // 가격·수량을 고치면 예정액 = 가격 × 수량(달러는 × 지금 환율)으로 맞춘다. 예정액만 따로 고쳐도 된다.
  all("[data-purchase-field]").forEach(x=>{
    x.disabled=mode()!=="manual";
    if(!x.disabled&&["price","amount"].includes(x.dataset.purchaseField))moneyInputValidate(x);
    x.oninput=()=>{const i=Number(x.dataset.stage),stage=stages[i],key=x.dataset.purchaseField;
    if(purchaseStageRecorded(stage)&&["amount","actual","price","shares"].includes(key))return;
    if(["price","amount"].includes(key)&&!moneyInputValidate(x))return;
    if(["amount","actual","price","shares"].includes(key))setNum(stage,key,x.value);else setText(stage,key,x.value);
    const rate=draftCurrency()==="USD"?assetFx(prices,doc.allocation):1;
    if((key==="price"||key==="shares")&&finite(stage.price)!==null&&finite(stage.shares)!==null&&rate){stage.amount=Math.round(stage.price*stage.shares*rate/100)/100;const a=el("purchaseStageRows").querySelector(`[data-purchase-field=amount][data-stage="${i}"]`);if(a){a.value=moneyInputText(stage.amount);moneyInputValidate(a);}}
  };});
  all("[data-purchase-remove]").forEach(b=>b.onclick=()=>{const i=Number(b.dataset.purchaseRemove);if(purchaseStageRecorded(stages[i])&&!confirm(`${i+1}차의 체결 기록과 잔량도 삭제할까요?`))return;stages.splice(i,1);renderPurchaseDraft();});
}
function openPurchase(target){
  if(purchaseDialogSaving)return;
  doc=assetStore.doc;prices=assetStore.prices;
  const found=target&&typeof target==="object"?findItemByRef(target):target?uniqueItem(target):null,f=form(),d=el("purchaseDialog"),s=allocationSummary(doc.allocation,prices);
  // 저장할 값을 복사한 뒤 잠금을 기다리는 동안 같은 창의 후속 입력을 받지 않는다.
  function finishDialogSave(change,finish){
    let deferred=false;
    const saved=assetStore.saveAllocationTrade(change,{onDeferred:()=>{deferred=true;}});
    const complete=ok=>{
      if(deferred){doc=assetStore.doc;alert(tradeStorage.deferred);return false;}
      return finish(ok);
    };
    if(!saved?.then)return complete(saved);
    purchaseDialogSaving=true;f.inert=true;d.setAttribute("aria-busy","true");
    return saved.then(complete,()=>complete(false)).finally(()=>{
      purchaseDialogSaving=false;f.inert=false;d.setAttribute("aria-busy","false");
    });
  }
  if(target&&!found){if(typeof alert==="function")alert("같은 ID이거나 삭제된 분할매수 종목이라 창을 열 수 없습니다.");return;}
  if(!found&&purchaseItems().every(({it})=>linkedPlans(it,s).length)){alert("모든 종목에 분할매수 계획이 있습니다. 종목 이름 옆 연필로 기존 계획을 수정하세요.");return;}
  editing=found;
  editingOpened=found?{record:found.it,id:typeof found.it.id==="string"&&found.it.id?found.it.id:null,raw:JSON.stringify(found.it)}:null;
  el("purchaseTitle").textContent=found?"분할매수 계획 수정":"새 분할매수 계획";
  f.item.value=found?.it.id||"";picker().clear();
  purchaseDraft=found?.it.buyPlan?JSON.parse(JSON.stringify(found.it.buyPlan)):{};
  const lines=purchaseDraft.lines;
  originalMode=purchaseMode(purchaseDraft);f.mode.value=originalMode;
  const waitLine=purchaseWaitLine(purchaseDraft)||"25개월선";
  f.waitPeriod.value=parseInt(waitLine);f.waitUnit.value=movingLineUnit(waitLine);
  f.lineSet.value=lineSetOf(purchaseLineNames(lines),!plus(lines?.end));f.lineEnd.value=moneyInputText(finite(lines?.end));f.lineBudget.value=moneyInputText(finite(lines?.budget));budgetAuto=!lines;openedBudget=finite(lines?.budget);
  const start=purchaseLineName(lines?.startLine)||purchaseLineNames(lines)[0]||PURCHASE_LINES[0];
  f.lineStartPeriod.value=parseInt(start);f.lineStartUnit.value=movingLineUnit(start);
  const names=purchaseLineNames(lines),last=names[names.length-1]||start;
  f.lineLastPeriod.value=parseInt(last);f.lineLastUnit.value=plus(lines?.end)?"":movingLineUnit(last);
  f.manualCurrency.value=purchaseDraft.currency||"KRW";
  // 인라인 메모 편집 중 쓴 초안(purchaseMemoDrafts)이 있으면 창의 메모 칸을 그 초안으로 시작한다. 창을 저장하면 인라인 편집을 닫고 초안을 지우며, 취소하면 그대로 둔다.
  const inlineNote=found&&editingPurchaseMemos.has(found.it.id)&&purchaseMemoDrafts.has(found.it.id)?purchaseMemoDrafts.get(found.it.id):null;
  f.cardName.value=purchaseDraft.cardName||"";f.note.value=inlineNote??purchaseDraft.note??"";renderDraft();
  el("purchaseDelete").hidden=!found;
  // 계획 삭제는 실제 체결로 바뀐 자산 보유량을 되돌리지 않고, 그 계획의 반영 기록만 함께 지운다(dropTrades). 그 종목의 화면 상태도 지운다(clearPurchaseScreen).
  el("purchaseDelete").onclick=()=>{
    if(purchaseDialogSaving)return false;
    assetStore.absorbLocal?.();
    const live=resolveOpenedPurchase(editingOpened);
    if(!live){if(typeof alert==="function")alert("동기화에서 분할매수 계획이 바뀌었거나 삭제되어 삭제하지 않았습니다. 창을 닫고 다시 열어 주세요.");return;}
    const openedDoc=doc,prefix=`buy:${live.it.id}:`,keys=Object.keys(doc.allocation?.trades||{}).filter(k=>k.startsWith(prefix));
    if(!purchaseTradeKeySafe(live.it)||!allocLink.prepareTrade(keys)||assetStore.doc!==openedDoc){warnDuplicatePurchaseTrade();return;}
    if(!confirm(`'${live.it.name}' 분할매수 계획과 체결 기록을 삭제할까요?`))return;
    if(!allocLink.prepareTrade(keys)||assetStore.doc!==openedDoc){warnDuplicatePurchaseTrade();return;}
    const id=live.it.id,finish=ok=>{
      doc=assetStore.doc;
      if(ok===false){alert("계획을 삭제하지 않았습니다. 기록과 저장 상태를 확인해 주세요.");return false;}
      clearPurchaseScreen(id);doc=assetStore.doc;editing=null;editingOpened=null;
      selectPurchaseRecord(purchaseItems().find(({it})=>it.buyPlan)?.it||null,false);viewAction(()=>{d.close();render();});return true;
    };
    if(atomicPurchaseEdit()&&assetStore.saveAllocationTrade){
      return finishDialogSave(()=>{
        doc=assetStore.doc;const current=uniqueItem(id)?.it;
        if(!current?.buyPlan||!d.open)return false;
        delete current.buyPlan;dropTrades(k=>k.startsWith(prefix));return saveSection("allocation");
      },finish);
    }
    delete live.it.buyPlan;dropTrades(k=>k.startsWith(prefix));saveSection("allocation");return finish(true);
  };
  f.onsubmit=e=>{e.preventDefault();if(purchaseDialogSaving)return false;assetStore.absorbLocal?.();doc=assetStore.doc;
    if(editing&&!resolveOpenedPurchase(editingOpened)){if(typeof alert==="function")alert("동기화에서 분할매수 계획이 바뀌었거나 삭제되어 저장하지 않았습니다. 창을 닫고 다시 열어 주세요.");return;}
    const item=pickedItem()?.it;if(!item){alert("분할매수할 종목을 고르세요.");picker().focus();return;}
    if(!editing&&linkedPlans(item,allocationSummary(doc.allocation,prices)).length){alert("같은 종목의 다른 계좌 줄에 분할매수 계획이 있습니다. 기존 계획을 수정하세요.");return;}
    const draft=purchaseDraft,openedPlan=editingOpened?.raw?JSON.parse(editingOpened.raw).buyPlan:null;
    const tracked=atomicPurchaseEdit()||typeof purchaseHistory==="object"&&purchaseHistory.planHasCompletion(openedPlan);
    // 예정 회차 편집은 보존하되, 창을 연 뒤 다른 탭에서 체결이 바뀌었다면 옛 사본 전체를 쓰지 않는다.
    if(tracked&&["stages","buys"].some(field=>JSON.stringify(openedPlan?.[field])!==JSON.stringify(item.buyPlan?.[field]))){
      alert("편집 중 체결 기록이 바뀌었습니다. 창을 다시 열어 최신 회차를 확인해 주세요.");return false;
    }
    if(mode()!==originalMode&&(Object.keys(purchaseBuys(draft)).length||(draft.stages||[]).some(purchaseStageRecorded))){alert("체결 기록이 있어 방식을 바꿀 수 없습니다.");return;}
    const invalid=[...d.querySelectorAll("input[data-money]")].find(x=>!x.disabled&&!x.hidden&&!x.closest("[hidden]")&&!moneyInputValidate(x));
    if(invalid){invalid.reportValidity();return;}
    if(mode()==="lines"){
      const kind=purchaseQuoteKind(item.ticker),l=linesDraft();
      if(!lineMarket(item)){alert("이동평균선 돌파는 자산 배분에서 국내·미국 시세 종목 코드나 비트코인(BTC-USD)을 넣은 종목만 쓸 수 있습니다.");return;}
      if(!lineStartDraft()){alert("시작선 기간은 1~400의 정수로 넣으세요.");f.lineStartPeriod.focus();return;}
      if(hourPicked(item)){alert(NO_HOUR);f.lineStartUnit.focus();return;}
      if(l.end!==undefined&&!(l.end>0)){alert("마지막 목표 가격은 0보다 크게 넣으세요.");f.lineEnd.focus();return;}
      if(l.end===undefined&&!lineLastDraft()){alert("마지막 목표 평균선 기간은 1~400의 정수로 넣으세요.");f.lineLastPeriod.focus();return;}
      if(!l.names.length){alert("마지막 목표 평균선은 시작선과 같거나 뒤에 있어야 합니다.");f.lineLastPeriod.focus();return;}
      if(!(l.budget>0)){alert("총 매수 금액을 넣으세요(자산 배분에 목표 비중을 넣으면 계산합니다).");f.lineBudget.focus();return;}
      // 창을 연 뒤 다른 탭·기기에서 자산 배분 목표가 바뀌어 다시 계산된 총 매수 금액은, 금액 칸을 고치지 않았으면 옛 값으로 덮어쓰지 않는다.
      const stored=finite(item.buyPlan?.lines?.budget);if(!budgetAuto&&l.budget===openedBudget&&stored!==null)l.budget=stored;
      draft.lines=l;delete draft.wait;delete draft.stages;delete draft.ladder;
      if(kind!=="국내")draft.currency="USD";else delete draft.currency;
    }else if(mode()==="wait"){
      if(!waitMarket(item)){alert("매수대기는 자산 배분에서 국내·미국 시세 종목 코드를 넣은 종목만 쓸 수 있습니다(비트코인 제외).");return;}
      const wait=waitDraft();if(!wait.line){alert("기준선 기간은 1~400의 정수로 넣으세요.");f.waitPeriod.focus();return;}
      draft.wait=wait;delete draft.lines;delete draft.stages;delete draft.buys;delete draft.ladder;
      if(purchaseQuoteKind(item.ticker)==="해외")draft.currency="USD";else delete draft.currency;
    }else{
      if(!draft.stages?.length){alert("기존 회차가 없습니다. 이동평균선 돌파 또는 매수대기를 선택하세요.");return;}
      delete draft.wait;delete draft.lines;delete draft.buys;delete draft.ladder;if(draft.notify){delete draft.notify.keys;if(!Object.keys(draft.notify).length)delete draft.notify;}
      if(draftCurrency()==="USD"&&draft.stages.some(x=>finite(x.price)!==null))draft.currency="USD";else delete draft.currency;
    }
    setText(draft,"cardName",f.cardName.value);setText(draft,"note",f.note.value);
    if(tracked&&assetStore.saveAllocationTrade){
      const id=item.id,opened=editingOpened,changes=JSON.parse(JSON.stringify(draft)),finish=ok=>{
        doc=assetStore.doc;
        if(ok===false){alert("계획을 저장하지 않았습니다. 최신 기록과 저장 상태를 확인해 주세요.");return false;}
        clearPurchaseMemoEdit(id);editing=null;editingOpened=null;selectPurchaseRecord(uniqueItem(id)?.it);viewAction(()=>{d.close();render();});return true;
      };
      return finishDialogSave(()=>{
        doc=assetStore.doc;const current=uniqueItem(id)?.it;
        if(!current||!d.open||editingOpened!==opened)return false;
        if(current.buyPlan?.avgDrop)changes.avgDrop=current.buyPlan.avgDrop;
        else delete changes.avgDrop;
        current.buyPlan=changes;return saveSection("allocation");
      },finish);
    }
    if(item.buyPlan?.avgDrop)draft.avgDrop=item.buyPlan.avgDrop;else delete draft.avgDrop;
    item.buyPlan=draft;clearPurchaseMemoEdit(item.id);if(editing)clearPurchaseMemoEdit(editing.it.id);editing=null;editingOpened=null;selectPurchaseRecord(item);viewAction(()=>{saveSection("allocation");d.close();render();});};
  if(!d.open)d.showModal();
  if(!found&&matchMedia("(hover:hover) and (pointer:fine)").matches)picker().focus();
}


function statusText(){const s=assetStore.status;return assetStore.localSaveFailed?"이 기기 저장 실패":{off:"이 기기에만 저장 중",pending:"잠시 후 동기화",busy:"동기화 확인 중…",done:`동기화 완료 · ${s.at}`,error:`이 기기 저장됨 · ${s.message}`,choose:"기록 선택 필요 · 이 기기에만 저장 중"}[s.state];}
function updateStatus(){
  const text=statusText();if(el("purchaseSaveStatus"))el("purchaseSaveStatus").textContent=text;
  el("purchaseSyncDialogStatus").textContent=`분할매수·자산: ${text}`;el("purchaseRecovery").hidden=!assetStore.recovery().length;
  assetStore.renderNotice?.(el("assetSyncNotice"),()=>el("purchaseRecovery").click());
}
// 시세가 들어오는 동안 열려 있는 돌파 창은 입력을 다시 만들지 않고 미리보기만 맞춘다.
function refreshOpenPurchaseLines(){
  if(purchaseDraft&&!purchaseDialogSaving&&el("purchaseDialog")?.open&&mode()==="lines")renderLines();
}
function redrawIdle(){
  if(state.tab!=="buys")return;const active=document.activeElement;
  if(el("purchaseDialog").open){refreshOpenPurchaseLines();redrawLater=true;return;}
  if(active&&/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)&&active.type!=="checkbox"){redrawLater=true;return;}
  redrawLater=false;render();
}
function initialize(){
  if(initialized)return;initialized=true;
  let resizeTimer=0;globalThis.addEventListener?.("resize",()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{const w=el("buysView")?.querySelector?.(".bp-plot")?.clientWidth;if(w>0&&Math.abs(w-purchasePlotW)>1)redrawIdle();},150);}); // 곡선 그래프 폭 맞춤
  el("purchaseDialog").querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>{if(!purchaseDialogSaving)el("purchaseDialog").close();});
  el("purchaseDialog").addEventListener("cancel",e=>{if(purchaseDialogSaving)e.preventDefault();});
  el("purchaseDialog").addEventListener("close",()=>{if(redrawLater)redrawIdle();});
  const f=form();picker();
  f.lineEnd.oninput=f.lineLastPeriod.oninput=()=>renderLines();f.lineLastUnit.onchange=()=>renderLines();
  f.lineSet.onchange=()=>{
    const names=lineSetNames(f.lineSet.value)||purchaseLineNames(purchaseDraft.lines);
    if(!names.some(n=>movingLineUnit(n)===f.lineStartUnit.value))f.lineStartUnit.value=movingLineUnit(names[0]);
    renderLines();
  };
  f.lineStartPeriod.oninput=()=>renderLines();
  f.lineStartUnit.onchange=()=>{
    const names=lineSetNames(f.lineSet.value)||purchaseLineNames(purchaseDraft.lines);
    if(!names.some(n=>movingLineUnit(n)===f.lineStartUnit.value))f.lineSet.value={선:"hour",일선:"day",주선:"week",개월선:"month"}[f.lineStartUnit.value];
    renderLines();
  };
  f.lineBudget.oninput=()=>{budgetAuto=false;renderLines();};
  el("lineBudgetReset").onclick=()=>{budgetAuto=true;renderLines();};
  f.waitPeriod.oninput=()=>renderWait();f.waitUnit.onchange=()=>renderWait();
  // 방식 바꾸기: 지금 방식에 체결 기록이 있으면 바꾸지 않는다(기록이 사라지지 않게).
  all("[name=mode]").forEach(x=>x.onchange=()=>{const kept=Object.keys(purchaseBuys(purchaseDraft)).length||(purchaseDraft.stages||[]).some(purchaseStageRecorded);
    if(kept&&x.value!==originalMode){alert("체결 기록이 있어 방식을 바꿀 수 없습니다. 기록을 지우려면 계획을 삭제하고 새로 만드세요.");f.mode.value=originalMode;return;}
    renderDraft();});
  f.manualCurrency.onchange=()=>{if(f.manualCurrency.value==="USD")purchaseDraft.currency="USD";else delete purchaseDraft.currency;renderPurchaseDraft();};
  // 늦게 끝난 저장이 다음 터치나 키보드 이동에서 얻은 초점을 되찾지 않는다.
  for(const event of ["pointerdown","keydown","focusin"])document.addEventListener(event,e=>{
    const handoff=purchaseHandoff;
    // 같은 Tab의 기본 초점만 예외로 둔다. 다음 입력 조작과 터치 경로는 기존대로 취소한다.
    if(event==="focusin"&&handoff?.afterTabSave&&!handoff.nativeFocus&&e.relatedTarget===handoff.edit&&handoff.table.contains(e.target))
      handoff.nativeFocus=e.target;
    else purchaseHandoff=null;
    if(event!=="focusin")purchaseActionRequest=null;
  },true);
  document.addEventListener("focusout",()=>setTimeout(()=>{if(redrawLater)redrawIdle();},0));
  if(typeof visualViewport!=="undefined"&&visualViewport)for(const type of ["resize","scroll"])visualViewport.addEventListener(type,fitPurchaseSheet);
  for(const event of ["keydown","focusin"])document.addEventListener(event,keepPurchaseSheetFocus);
  if(typeof matchMedia==="function")matchMedia("(max-width:700px)").addEventListener?.("change",leavePurchaseSheetOnPC);
  const releasePurchasePointer=()=>{if(!purchasePointerDown)return;purchasePointerDown=false;if(redrawLater)redrawIdle();};
  document.addEventListener("pointerup",()=>{if(purchasePointerDown)setTimeout(releasePurchasePointer,0);});
  document.addEventListener("pointercancel",releasePurchasePointer);
  globalThis.addEventListener?.("blur",releasePurchasePointer); // 다른 탭·창에서 떼면 pointerup이 오지 않아 미룬 다시 그리기가 남는다
  assetStore.subscribe(type=>{doc=assetStore.doc;prices=assetStore.prices;updateStatus();if((type==="local-save"||type==="change")&&typeof renderLocalSaveWarning==="function")renderLocalSaveWarning();if(type==="change")redrawIdle();});
  for(const key of ["connectRepo","syncNow","disconnectRepo"]){const button=el(key),previous=button.onclick;button.onclick=e=>{previous?.call(button,e);assetStore.refreshConfig();};}
  el("purchaseExport").onclick=()=>downloadJson({...assetStore.doc,exportedAt:new Date().toISOString()},`etf-planner-assets-${backupFileDay(Date.now())}.json`);
  el("purchaseRecovery").onclick=()=>downloadJson(assetStore.recovery(),`etf-planner-assets-recovery-${backupFileDay(Date.now())}.json`);
  el("purchaseImport").onchange=async e=>{const file=e.target.files?.[0];if(!file)return;
    try{const incoming=cleanAssets(externalData.assets(JSON.parse(await file.text())));if(!incoming||assetsBlank(incoming))throw Error("분할매수·자산 백업 형식이 아닙니다.");
      const names=ASSET_SECTIONS.filter(s=>incoming[s]).map(s=>({allocation:"분할매수·자산 배분",ledger:"월별 손익",savings:"저축 계획",installments:"할부 계산"}[s]));
      if(confirm(`${names.join("·")} 기록을 이 파일로 바꿀까요? 지금 기록은 이 기기에 보관합니다.`)){if((await assetStore.restore(incoming))===false)throw Error("이 기기에 저장하지 못해 복원하지 않았습니다.");alert("복원했습니다.");}}
    catch(error){alert(`복원 실패: ${error instanceof SyntaxError?"JSON 파일 형식을 확인해 주세요.":error.message}`);}e.target.value="";};
  updateStatus();if(typeof renderLocalSaveWarning==="function")renderLocalSaveWarning();assetStore.start(readPlannerAssetPrices);
}
const purchaseAlertTicker=it=>String(it?.ticker||"").trim().toUpperCase();
function purchaseAlertable(it){
  const kind=purchaseQuoteKind(it.ticker),plan=it.buyPlan;
  const currency=plan?.currency;
  return !!kind&&(!plan?.wait||waitMarket(it))&&(!currency||currency===(kind==="국내"?"KRW":"USD"));
}
function purchaseLinesConfigured(it,allocation,assetPrices){
  const plan=it.buyPlan,lines=plan.lines,quote=lineEntry(it),currency=planCurrency(plan,it);
  // 기준선은 플래너 시세에서, 보유 평가·환율·추종 ETF 주수는 회차표와 같은 자산 시세에서 읽는다.
  const target=purchaseTargets(allocation,assetPrices,it,plan)[0]?.it||it;
  const trade={item:it,allocation,prices:assetPrices,currency,target,fx:assetFx(assetPrices,allocation)};
  const {rows,skipped,left}=purchaseLineSelection(plan,quote,trade);
  const isOn=(r,hidden)=>purchaseAlertOn(plan,r)&&purchaseLineAlertEligible(r,hidden,trade);
  if(rows.some(r=>isOn(r,false))||skipped.some(r=>isOn(r,true)))return true;
  if(left<=0)return false;
  const names=purchaseLineNames(lines),ma=name=>plus(quote?.ma?.[name]),end=plus(lines.end);
  const waiting=!!(lines.startLine&&!ma(purchaseLineName(lines.startLine))||!end&&!ma(names.at(-1)));
  const buys=purchaseBuys(plan),pending=key=>!buys[key]&&purchaseAlertOn(plan,{key});
  if(waiting&&end&&pending("end"))return true;
  return names.some((name,i)=>{
    const price=ma(name),next=ma(names[i+1]);
    if(!waiting&&price&&next)return false;
    if((waiting||!price)&&pending(`${name}:0`))return true;
    return i<names.length-1&&(!price||!next||next>price)&&(pending(`${name}:1`)||pending(`${name}:2`));
  });
}
function purchaseOnTickers(){
  const assetPrices=assetStore.prices,allocation=assetStore.doc.allocation,tickers=new Set();
  for(const group of allocation?.groups||[])for(const it of group.items||[]){
    const plan=it.buyPlan;
    if(!plan||!it.id||!purchaseAlertable(it))continue;
    let on;
    if(plan.wait)on=!!purchaseWaitLine(plan)&&purchaseAlertOn(plan,{key:"wait"});
    else if(plan.lines)on=purchaseLinesConfigured(it,allocation,assetPrices);
    else on=(plan.stages||[]).some(s=>s.id&&!s.done&&purchaseAlertOn(plan,s));
    if(on)tickers.add(purchaseAlertTicker(it));
  }
  return tickers;
}
function purchaseCardSwitch(it,alertable,on=purchaseOnTickers().has(purchaseAlertTicker(it))){
  return `<button class="purchase-alert-switch" type="button" role="switch" aria-label="분할매수 알림" aria-checked="${on}" ${alertable?`data-purchase-alert-all="${escA(it.id)}" data-on="${on?"off":"on"}"`:`disabled title="휴대폰 알림은 자산 배분에서 시세 종목 코드를 넣으면 켤 수 있습니다"`}>알림</button>`;
}
// 떠나기 보호에는 초안 값이나 선택 상태를 넘기지 않는다. 화면에서 가린 카드의 편집도 확인한다.
function hasUnpersistedMemo(){
  if(!purchaseMemoDrafts.size)return false;
  const items=(assetStore.doc?.allocation?.groups||[]).flatMap(group=>group.items||[]);
  for(const [id,draft] of purchaseMemoDrafts){
    if(editingPurchaseMemos.has(id)&&items.some(item=>item.id===id&&item.buyPlan&&
      draft!==String(item.buyPlan.note??"").replace(/\r\n?/g,"\n")))return true;
  }
  return false;
}
// 알림·자산 배분에서 온 이동과 다른 탭은 목록 창을 닫는다. 창이 남으면 이동한 계획을 가리고, 뒤로 가기를 한 번 먹는다.
const closeSheet=()=>{
  const open=purchasePlansOpen,held=purchasePointerDown==="list";
  if(open)endPurchasePlans();else purchaseListSession={};
  if(open||held)purchasePointerDown=false;
  if(open||held||purchaseActionRequest?.list)purchaseActionRequest=null;
};
return {render:renderPurchases,closePlans:closeSheet,select:id=>{closeSheet();selectPurchase(id);},selectRecord:(...args)=>{closeSheet();selectPurchaseRecord(...args);},picked:()=>{doc=assetStore.doc;const entry=pickPurchase();return entry&&purchaseSelection?.confirmed?entry.it:null;},initialize,alertCount:()=>purchaseOnTickers().size,hasUnpersistedMemo};
})();
