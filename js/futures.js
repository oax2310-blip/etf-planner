// 달러선물 계산·화면(현재가·매수 표·요약). 분할매수 계획 창은 futures-plan.js, 신저점 손절 후 재매수 화면은 futures-rebuy.js(이 순서로 불러온다).
// 시세는 prices.js, 단계는 ma-ladder.js, 손절·재매수 계산은 rebuy.js.
// DOM 없는 계산 호출을 위해 함수 밖에서 화면을 건드리지 않는다.
const monthOk = m => /^\d{6}$/.test(m) && Number(m.slice(4)) >= 1 && Number(m.slice(4)) <= 12;
// 달러선물 가격은 소수 첫째 자리까지만 보인다(기존 기록·계산값은 보존). fmtPrice는 글자, futureShown은 입력칸 값(futures-plan.js·futures-rebuy.js 공용).
const fmtPrice = v => Number(v).toLocaleString("ko-KR",{maximumFractionDigits:1});
const futureShown = v => Number.isFinite(Number(v)) ? moneyInputText(Math.round(Number(v)*10)/10) : "";
// 목표 환율 기준: 이평선을 고르면 그 이름을 targetLine에 저장(입력 때만)하고, 목표 환율은 그 선의 현재 값을 표시·수동 입력과 같은 0.1원 단위로 반올림해 따라간다(futureTargetOf).
// 고를 때 그 값을 targetPrice에도 저장해 선 시세가 없을 때·옛 버전 기기의 대체값으로 쓴다. 렌더·시세 갱신만으로는 targetPrice·targetLine을 바꾸거나 저장하지 않는다.
// 목표 환율을 직접 입력(양수만, 빈 값·0·음수는 저장하지 않음)하거나 '직접 입력'을 고르면 targetLine을 지워 그 숫자로 고정한다.
// 종료선과 같이 현물 이동평균만 사용한다. 없는 시세는 선택할 수 없다.
function futureTargetLines(prices,entry,f=null){
  const names=[...new Set([...MA_LINES,...Object.keys(fxEntry(prices)?.ma||{}),...(Array.isArray(f?.levels)?f.levels.map(futureLineName):[]),f?.targetLine].map(movingLineName).filter(Boolean))];
  return names.flatMap(name=>{const found=futureEndLineValue(prices,entry,name);return found&&Number.isFinite(found.value)&&found.value>0?[{name,...found}]:[];});
}
function futureTargetOf(f,prices=typeof priceData==="object"?priceData:null){
  const line=typeof f.targetLine==="string"&&f.targetLine?f.targetLine:"",value=line?futureSpotLine(futureDecisionEntry(prices),line):null;
  return value>0?priceRound(value,1):Number(f.targetPrice);
}
const nearestMonth = f => f.positions.filter(p=>Number(p.contracts)>0 && monthOk(String(p.month))).map(p=>String(p.month)).sort()[0] || "";
const sortPositions = f => f.positions.sort((a,b)=>String(a.month).localeCompare(String(b.month)));
// 보유 직접 입력만 검증한다. 불러온 옛 기록은 변경하지 않고 잘못된 필드를 하나씩 고칠 수 있게 둔다.
function futurePositionEdit(f,index,key,raw){
  const p=Number.isInteger(index)&&index>=0?f.positions[index]:null;
  if(!p||!["month","contracts","settlementPrice"].includes(key))return {ok:false,error:"수정할 보유 항목을 다시 확인해 주세요."};
  const text=String(raw??"").trim(),value=key==="month"?text:Number(text);
  let error="";
  if(key==="month"){
    if(!monthOk(text))error="월물은 YYYYMM 형식의 6자리와 01~12월을 입력해 주세요.";
    else if(f.positions.some((other,i)=>i!==index&&String(other.month)===text))error="같은 월물이 이미 있습니다. 기존 월물의 계약 수를 수정해 주세요.";
  }else if(key==="contracts"){
    if(!text||!Number.isSafeInteger(value)||value<0)error="계약 수는 0 이상의 정수로 입력해 주세요.";
  }else if(!text||!Number.isFinite(value)||value<=0)error="단순평균가는 0보다 큰 숫자로 입력해 주세요.";
  else if(value>Number.MAX_SAFE_INTEGER)error="단순평균가가 입력 가능한 범위를 초과했습니다.";
  if(error)return {ok:false,error};
  p[key]=value;return {ok:true};
}
// 삭제/복구는 보유 행만 바꾼다. 편입 매수·손절·재매수의 과거 월물과 누적 정산손익은 유지한다.
// 복구 가능 여부는 보유/체결 기준과 객체 참조로 확인한다. 메모·목표가·알림·수집 시세는 비교에서 뺀다.
function futurePositionFingerprint(f){
  const fill=x=>x?{contracts:x.contracts,price:x.price,targetPrice:x.targetPrice,execPrice:x.execPrice,month:x.month,settlementPrice:x.settlementPrice,legs:x.legs,manual:x.manual,done:x.done}:null;
  const completed=(f.levels||[]).flatMap((l,li)=>(l.tranches||[]).flatMap((t,ti)=>t.completed?[{li,ti,price:t.price,executionPrice:t.executionPrice,mergedMonth:t.mergedMonth,month:t.month}]:[]));
  const r=f.rebuy||{},buys=(r.stages||[]).flatMap((s,i)=>s.done?[{i,whole:fill(s)}]:s.buys?.some(Boolean)?[{i,buys:s.buys.map(fill)}]:[]);
  return JSON.stringify({positions:f.positions,baselinePnl:f.baselinePnl,baselinePnlWindow:f.baselinePnlWindow,completed,buyPlanEpoch:f.buyPlanEpoch,buyPlanArchive:f.buyPlanArchive,cuts:(r.cuts||[]).map(fill),buys,returns:(r.returns||[]).filter(x=>x?.done).map(fill)});
}
function deleteFuturePosition(f,index){
  if(!Number.isInteger(index)||index<0||!f.positions[index])return null;
  const position=JSON.parse(JSON.stringify(f.positions[index]));
  f.positions.splice(index,1);
  return {owner:f,index,position,after:futurePositionFingerprint(f)};
}
function canRestoreFuturePosition(f,record){return !!record&&!record.used&&record.owner===f&&record.after===futurePositionFingerprint(f);}
function restoreFuturePosition(f,record){
  if(!canRestoreFuturePosition(f,record))return false;
  f.positions.splice(record.index,0,JSON.parse(JSON.stringify(record.position)));record.used=true;return true;
}
// 화면에서만 마지막 삭제를 기억한다. 저장·동기화 필드는 추가하지 않고 새로고침하면 비운다.
let futurePositionUndo=null;
// 삭제와 실행 취소는 이미 저장된 보유 행의 이동이다. 공통 저장이 성공하기 전에는
// 화면 원본이나 실행 취소 기준을 확정하지 않는다.
function writeFuturePositionDraft(f,change,input,fresh,done){
  const before=JSON.stringify(f);
  const current=()=>state.futures===f&&JSON.stringify(f)===before&&fresh();
  let result;
  try{result=save({...state,futures:change},input,current);}catch{done(false);return;}
  if(result?.then)result.then(done,()=>done(false));else done(result);
}
function nextFuturePositionMonth(f,now=new Date()){
  let month=nearestMonth(f)||`${now.getFullYear()}${String(now.getMonth()+1).padStart(2,"0")}`;
  const used=new Set(f.positions.map(p=>String(p.month)));
  while(used.has(month)){const year=Number(month.slice(0,4)),m=Number(month.slice(4));month=m===12?`${year+1}01`:`${year}${String(m+1).padStart(2,"0")}`;}
  return month;
}
function futurePositionUndoNotice(f){
  if(!futurePositionUndo)return "";
  const can=canRestoreFuturePosition(f,futurePositionUndo),p=futurePositionUndo.position;
  return `<div class="future-position-undo" id="futurePositionUndoNotice" role="status"><p><b>${esc(p.month)} · ${esc(p.contracts)}계약</b> 보유를 삭제했습니다.</p><p class="hint">${can?"새로고침 전, 보유·체결 기록이 바뀌기 전까지 복구할 수 있습니다.":"보유·체결 기록이 변경되어 이 삭제는 실행 취소할 수 없습니다."}</p><div class="future-position-undo-actions"><button class="btn mini" id="undoFuturePosition" type="button"${can&&!futurePositionUndo.saving?"":" disabled"}>실행 취소</button><button class="btn mini ghost" id="dismissFuturePositionUndo" type="button">닫기</button></div><p class="future-position-error" id="futurePositionUndoError" role="alert"></p></div>`;
}
function openFuturePositionDelete(index){
  const f=state.futures,p=f.positions[index];if(!p)return;
  const before=futurePositionFingerprint(f),month=String(p.month),r=f.rebuy||{};
  const buys=(f.levels||[]).reduce((n,l)=>n+(l.tranches||[]).filter(t=>t.completed&&String(t.mergedMonth)===month).length,0);
  const archivedBuys=futureArchivedBuyPlans(f).reduce((n,plan)=>n+plan.rounds.filter(t=>t.mergedMonth===month).length,0);
  const cuts=(r.cuts||[]).filter(c=>c&&(String(c.month)===month||c.legs?.some(l=>String(l.month)===month))).length;
  const rebuys=(r.stages||[]).reduce((n,s)=>n+(s.done?(String(s.month)===month?1:0):(s.buys||[]).filter(b=>b&&String(b.month)===month).length),0)+(r.returns||[]).filter(x=>x?.done&&String(x.month)===month).length;
  const links=[buys?`매수 ${buys}회`:"",archivedBuys?`과거 보관 매수 ${archivedBuys}회`:"",cuts?`손절 ${cuts}회`:"",rebuys?`재매수 ${rebuys}회`:""].filter(Boolean).join(" · "),dialog=$("futurePositionDeleteDialog");
  dialog.innerHTML=`<div class="dialog-inner"><div class="dialog-head"><h2 id="futurePositionDeleteTitle">보유 월물을 삭제할까요?</h2></div><p class="sync-details"><b>${esc(month)} · ${esc(p.contracts)}계약</b>을 보유 수량·손익 계산에서 제외합니다.</p>${links?`<p class="warning">연결 기록: ${links}<br>완료·보관 매수와 손절·재매수 기록은 그대로 유지합니다.</p>`:""}<p class="hint">누적 정산손익은 바뀌지 않습니다. 삭제 후 실행 취소할 수 있지만 보유·체결 기록이 바뀌거나 새로고침하면 복구할 수 없습니다.</p><p class="future-position-error" id="futurePositionDeleteError" role="alert"></p><div class="dialog-foot"><button class="btn" id="cancelFuturePositionDelete" type="button" autofocus>취소</button><button class="btn danger" id="confirmFuturePositionDelete" type="button">보유 월물 삭제</button></div></div>`;
  $("cancelFuturePositionDelete").onclick=()=>dialog.close();
  const confirmButton=$("confirmFuturePositionDelete");
  confirmButton.onclick=()=>{
    const error=$("futurePositionDeleteError");
    if(state.futures!==f||futurePositionFingerprint(f)!==before){error.textContent="보유·체결 기록이 바뀌었습니다. 창을 닫고 다시 확인해 주세요.";confirmButton.disabled=true;return;}
    const draft={...f,positions:[...f.positions]},record=deleteFuturePosition(draft,index);
    if(!record)return;
    const stored=parsePlanner(plannerLocalRaw())?.futures;
    // 저장에 실패해 화면에만 남은 보유·체결은 복구할 월초 근거로 삼지 않는다.
    if(stored&&futurePositionFingerprint(stored)===before)
      record.opening=futuresDeletionOpeningProof(stored,record.position,futureBrokerPrices());
    error.textContent="";confirmButton.disabled=true;
    writeFuturePositionDraft(f,draft,"futures",()=>dialog.open&&$("confirmFuturePositionDelete")===confirmButton,saved=>{
      if(saved!==true){error.textContent="보유 월물 삭제를 저장하지 못했습니다. 기록을 확인한 뒤 다시 시도해 주세요.";confirmButton.disabled=false;return;}
      if(state.futures===draft){
        // 이 삭제가 만든 월초 근거까지 정상 저장된 정확한 상태를 기준으로 삼는다.
        record.after=futurePositionFingerprint(draft);
        futurePositionUndo=record;
      }
      dialog.close();renderFutures();$("undoFuturePosition")?.focus();
    });
  };
  dialog.showModal();
}
function bindFuturePositions(){
  $$("[data-pos]").forEach(el=>{
    const clear=()=>{el.removeAttribute("aria-invalid");el.setCustomValidity("");$(el.getAttribute("aria-describedby")).textContent="";};
    if(el.dataset.key==="settlementPrice")moneyInputValidate(el);
    el.oninput=()=>{clear();if(el.dataset.key==="settlementPrice")moneyInputValidate(el);};
    el.onchange=()=>{
      if(el.dataset.key==="settlementPrice"&&!moneyInputValidate(el)){el.reportValidity();return;}
      const f=state.futures,i=Number(el.dataset.pos),key=el.dataset.key,isAverage=key==="settlementPrice";
      // 정산 추적 중에는 저장에 실패한 월물·수량이 다음 평균가 입력의 보유 근거가 되면 안 된다.
      const guarded=!!f.baselinePnlWindow;
      const draft=guarded?{...f,positions:f.positions.map(p=>({...p}))}:f;
      const fail=message=>{el.setAttribute("aria-invalid","true");el.setCustomValidity(message);$(el.getAttribute("aria-describedby")).textContent=message;};
      const result=futurePositionEdit(draft,i,key,isAverage?moneyInputNumber(el.value):el.value);
      if(!result.ok){fail(result.error);return;}
      if(guarded){
        const restore=message=>{
          const value=state.futures.positions[i]?.[key];
          el.value=isAverage?futureShown(value):String(value??"");
          fail(message);
        };
        const prepared=isAverage?prepareFuturesWindowAverage(f,draft,futureBrokerPrices()):{next:draft};
        if(prepared.error){restore(prepared.error);return;}
        const evidence=JSON.stringify(f);
        saveFutureBrokerDraft(prepared.next,()=>state.futures===f&&JSON.stringify(f)===evidence,
          ()=>restore("보유 월물을 저장하지 못했습니다. 기록을 확인한 뒤 다시 입력해 주세요."));
        return;
      }
      clear();save(undefined,"futures");renderFutures();
    };
  });
  $$("[data-remove-pos]").forEach(b=>b.onclick=()=>openFuturePositionDelete(Number(b.dataset.removePos)));
  if($("undoFuturePosition"))$("undoFuturePosition").onclick=undoFuturePositionDeletion;
  if($("dismissFuturePositionUndo"))$("dismissFuturePositionUndo").onclick=()=>{futurePositionUndo=null;renderFutures();};
}
function undoFuturePositionDeletion(){
  const f=state.futures,record=futurePositionUndo;
  if(!canRestoreFuturePosition(f,record)){renderFutures();return;}
  if(record.saving)return;
  const draft={...f,positions:[...f.positions]};
  if(!restoreFuturePosition(draft,{...record,owner:draft}))return;
  record.saving=true;$("undoFuturePosition").disabled=true;
  const error=$("futurePositionUndoError");if(error)error.textContent="";
  const input=record.opening?{futureDeletionOpening:record.opening}:"futures";
  writeFuturePositionDraft(f,draft,input,()=>futurePositionUndo===record&&canRestoreFuturePosition(f,record),saved=>{
    record.saving=false;
    if(saved!==true){
      if(futurePositionUndo===record){
        const button=$("undoFuturePosition"),notice=$("futurePositionUndoError");
        if(button)button.disabled=!canRestoreFuturePosition(state.futures,record);
        if(notice)notice.textContent="보유 월물 복구를 저장하지 못했습니다. 기록을 확인한 뒤 다시 시도해 주세요.";
      }
      return;
    }
    if(futurePositionUndo===record)futurePositionUndo=null;
    renderFutures();
    const positions=$("futurePositions");if(positions){positions.open=true;if(typeof uiFolds==="object")uiFolds.set("future.positions",true);}
    $("addPosition")?.focus({preventScroll:true});
  });
}
function futurePositionAverageAfterAdd(pos,qty,price){
  const c=Number(pos?.contracts)||0;
  if(!c)return price; // 계약 0인 빈 행(평균가 생략·null 포함)은 기존 평균가를 곱하지 않고 새 체결가가 평균가가 된다
  return (Number(pos.settlementPrice)*c+price*qty)/(c+qty);
}
// 새 체결 편입·수량 증가 전 검증할 평균가(읽기 전용). 체결가나, 계약이 남은 보유의 단순평균가가 양수·유한이 아니거나,
// 보유 계약이 음수면 NaN(음수 계약과 합친 가중평균은 의미가 없다). 계약 0인 빈 행은 평균가를 쓰지 않고 price가 평균가다.
// 손절 되돌리기도 되돌릴 월물마다 판 시점 단순평균가를 price로 이 검증을 쓴다(futures-rebuy.js futureCutBackOk).
function futurePositionAverageAfterBuy(pos,qty,price){
  const contracts=Number(pos?.contracts);
  if(!validFuturePositionAverage(price)||contracts<0||contracts>0&&!validFuturePositionAverage(Number(pos.settlementPrice)))return NaN;
  return futurePositionAverageAfterAdd(pos,qty,price);
}
// 같은 월물은 계약 수 가중평균으로 합침; settlementPrice는 화면 '단순평균가'. 선형 손익이라 따로 둘 때와 기대손익이 같다.
function addToPosition(f, month, qty, price){
  const pos=f.positions.find(p=>String(p.month)===month);
  if(pos){pos.settlementPrice=futurePositionAverageAfterAdd(pos,qty,price);pos.contracts=(Number(pos.contracts)||0)+qty;}
  else f.positions.push({month, contracts:qty, settlementPrice:price});
  sortPositions(f);
}
// 평균가·체결가의 유효 범위: 0 < 값 ≤ Number.MAX_SAFE_INTEGER(백업·동기화 검증 js/data-validation.js와 같은 상한, 넘으면 업로드·복원이 거절된다).
const validFuturePositionAverage = value => Number.isFinite(value)&&value>0&&value<=Number.MAX_SAFE_INTEGER;
const futurePositionAverageWarning = "보유 단순평균가와 체결 환율을 확인하세요.";
// 거절 원인 안내(읽기 전용). 보유가 원인(행이 있고 계약이 음수이거나, 계약이 남았는데 단순평균가가 범위 밖)이면 보유를 고치게 하고,
// 기록된 체결가(price를 줄 때)가 원인이면 체결가 칸을 먼저 고치게 하며, 그 밖의 계산 거절은 기존 경고를 쓴다. 보유 → 체결가 순서(체결가 기록만 고치기는 보유가 정상일 때만 가능).
function futureHoldingBad(pos){const c=Number(pos?.contracts);return !!pos&&(c<0||c>0&&!validFuturePositionAverage(Number(pos.settlementPrice)));}
const futureExecPriceWarning="기록된 체결가가 비어 있거나 잘못돼 보유에 반영할 수 없습니다. 먼저 체결가 칸을 고친 뒤 다시 하세요.";
const futureOldPriceConfirm="기록된 체결가가 비어 있거나 잘못돼 보유 평균가를 맞출 수 없습니다. 보유는 그대로 두고 체결가 기록만 고칠까요?\n보유 단순평균가는 보유·계산 기준에서 계좌와 맞는지 확인하세요.";
function futureRejectMessage(f,month,price=null){
  if(futureHoldingBad(f.positions.find(p=>String(p.month)===String(month))))return `${month} 보유의 계약 수·단순평균가가 비어 있거나 잘못됐습니다. 보유·계산 기준에서 계좌와 맞게 고친 뒤 다시 하세요.`;
  return price!==null&&!validFuturePositionAverage(price)?futureExecPriceWarning:futurePositionAverageWarning;
}
// 원가 차감의 읽기 전용 계산. 계약을 전부 빼면 평균가 없이 행을 지울 수 있다.
// 일부만 뺄 때 체결가(price)가 양수·유한이 아니면(null·빈 값·0·음수·NaN) 평균가를 부풀리지 않도록 null로 거절한다.
function futurePositionAfterRemoval(pos,qty,price){
  const before=Number(pos?.contracts),contracts=before-qty;
  if(!(qty>0)||!Number.isFinite(contracts)||contracts<0)return null;
  if(contracts===0)return {contracts};
  if(!validFuturePositionAverage(price))return null;
  const settlementPrice=(Number(pos.settlementPrice)*before-price*qty)/contracts;
  return validFuturePositionAverage(settlementPrice)?{contracts,settlementPrice}:null;
}
function removeFromPosition(f, month, qty, price){
  const pos=f.positions.find(p=>String(p.month)===month),remaining=futurePositionAfterRemoval(pos,qty,price);
  if(!remaining)return false;
  applyFuturePositionRemoval(f,pos,remaining);
  return true;
}
function applyFuturePositionRemoval(f,pos,remaining){
  if(remaining.contracts===0)f.positions.splice(f.positions.indexOf(pos),1);
  else {pos.settlementPrice=remaining.settlementPrice;pos.contracts=remaining.contracts;}
}
// 환율 정정은 계약 수를 유지하면서 옛 체결 원가를 새 체결 원가로 바꾼다. 검증할 값은 정정 후 평균가다.
// 옛 체결가(oldPrice)나 보유 단순평균가가 양수·유한이 아니면(null·빈 값·0·음수·NaN) 정정 기준을 알 수 없어 NaN을 돌려 호출부가 거절하게 한다.
function futurePositionAverageAfterExecChange(pos,qty,oldPrice,price){
  if(!validFuturePositionAverage(oldPrice)||!validFuturePositionAverage(Number(pos.settlementPrice)))return NaN;
  const contracts=Number(pos.contracts);
  return (Number(pos.settlementPrice)*contracts-oldPrice*qty+price*qty)/contracts;
}
// 산 분할매수 회차의 체결가 수정: 편입한 월물에서 옛 체결가 1계약을 새 체결가로 바꿔 단순평균가를 맞춘다.
// 계획가(price)·편입 월물·알림은 그대로 두고 executionPrice만 고친다. 월물 밖 옛 매수는 기록만 고친다(손익은 futuresSummary가 체결가로 계산).
// false = 잘못된 값·산 회차 아님·단순평균가 계산 불가·편입 월물 보유 비정상(계약 음수 포함), "no-month" = 편입 월물이 보유에 없음(계약 0 포함)(월물교체 뒤는 보유를 직접 수정). 거절하면 기록을 유지한다.
// "old-price" = 기록된 체결가가 비어 있거나 잘못돼 평균가를 맞출 수 없음(보유는 정상). recordOnly로 다시 부르면 보유는 두고 체결가 기록만 고친다.
function setFutureTrancheExec(f, li, ti, text, recordOnly=false){
  const t=f.levels?.[li]?.tranches?.[ti], raw=String(text??"").trim(), n=Number(raw);
  if(!t?.completed||!raw||!validFuturePositionAverage(n)) return false;
  if(t.mergedMonth){
    const pos=f.positions.find(p=>String(p.month)===t.mergedMonth), c=Number(pos?.contracts)||0;
    if(c<1) return futureHoldingBad(pos)?false:"no-month"; // 행은 있는데 계약이 음수면 보유 비정상(futureRejectMessage)으로 거절
    const old=Number(t.executionPrice??t.price);
    if(!validFuturePositionAverage(old)&&!futureHoldingBad(pos)){if(!recordOnly)return "old-price";t.executionPrice=n;return;}
    const average=futurePositionAverageAfterExecChange(pos,1,old,n);
    if(!validFuturePositionAverage(average))return false;
    pos.settlementPrice=average;
  }
  t.executionPrice=n;
}
// 계획 계약 수를 바꿔도 체크한 계약은 남긴다. 줄일 땐 뒤쪽 미매수 계약부터 뺀다.
function resizeTranches(l, qty){
  l.tranches??=[];
  l.tranches.forEach((t,i)=>{if(t.completed)t.slot=futureTrancheSlot(l,t,i);});
  for(let i=l.tranches.length-1;i>=0&&l.tranches.length>qty;i--) if(!l.tranches[i].completed) l.tranches.splice(i,1);
  while(l.tranches.length<qty) l.tranches.push({price:l.price,completed:false,executionPrice:null});
  l.contracts=qty;
  rebalanceFutureTranches(l);
}
// 월물교체 장기 예상(표시용): 스프레드(원월물 − 근월물, 입력 없으면 −0.5원)가 음수면 매달 교체할 때마다 계약당 −스프레드 × 1만 달러 이득(계약 수·스프레드 고정).
// total = current + 누적 이득, investedExtra = 누적 이득 ÷ 투자금(계약 수 × 1만 달러 × 목표 환율, 투자금 양수·이득일 때만).
// futuresSummary 등 손익에 더하지 말 것(실제 교체 후 단순평균가를 고치면 이미 반영돼 이중 계산).
function rollSpreadOf(f){const v=f.rollSpread;return v===""||v==null||!Number.isFinite(Number(v))?-0.5:Number(v);}
function rollEstimate(f, contracts, current=0){
  const spread=rollSpreadOf(f), perContract=Math.round(-spread*contractSize), perRoll=perContract*contracts, invested=contracts*contractSize*(futureTargetOf(f)||0);
  return {spread,perContract,perRoll,invested,years:[1,2,3].map(years=>{const gain=perRoll*12*years;return {years,rolls:12*years,gain,total:current+gain,investedExtra:invested>0&&gain>0?gain/invested:null};})};
}
// 환율 N원(lossPrice, 없거나 0 이하면 1,320원) 도달 시 손익: 기대수익과 같은 계산(보유 월물 + 누적 정산손익 + 월물 밖 매수)에 가격만 바꾼다.
// rate = 보유분 손익(누적 정산손익 제외) ÷ 보유 계약 매수금액(계좌 잔고 수익률 기준).
// years(표시용) = rollEstimate와 같은 가정의 교체 이득을 더한 총 손익, offset = 이득 ÷ 손실(손실이고 이득일 때만).
function lossPriceOf(f){const v=f.lossPrice;return v===""||v==null||!(Number(v)>0)?1320:Number(v);}
function lossCheck(f){
  const price=lossPriceOf(f), s=futuresSummary(f,price), contracts=s.posContracts+s.legacyCount, pnl=s.current, held=futuresHeldProfit(f,s);
  return {price,pnl,held,contracts,invested:s.invested,avg:contracts?s.invested/(contracts*contractSize):null,rate:s.invested>0?held/s.invested:null,
    years:rollEstimate(f,contracts,pnl).years.map(y=>({...y,offset:pnl<0&&y.gain>0?y.gain/-pnl:null}))};
}
// 상단 환율 사다리 계산(화면 전용). futuresSummary·알림·수집 계산에 더하지 않고 저장 필드도 만들지 않는다.
// 미매수 분할매수 = 가격 있는 미체결 회차(가격은 futuresSummary와 같음). 체결 방향은 알림(trade-alerts.js)과 같다:
// 이동평균 종료 계획은 모든 회차, 그 밖은 이동평균선·종료가 회차가 환율 이상(up), 직접 입력 회차는 이하에서 체결.
function futureLadderBuys(f){
  return (f.levels||[]).flatMap((l,li)=>{const up=!!(f.buyPlan?.endLine||futureLineName(l)||l.planEnd);
    return (l.tranches||[]).map((t,ti)=>t.completed?null:{up,price:f.buyPlan?.endLine?Number(t.price)||0:futureTranchePrice(f.levels,li,t,ti)});}).filter(x=>x&&x.price>0);
}
// 남은 손절 = rebuy.js futureCutPlan 회차의 남은 계약(futureCutRest). 신저점 손절 기준이 없으면 빈 목록.
function futureLadderCuts(f){
  return typeof futureCutPlan==="function"?futureCutPlan(f).map(c=>({price:Number(c.price),qty:futureCutRest(c)})).filter(c=>c.qty>0&&c.price>0):[];
}
// 분할매수 반영 손익: 환율 price까지 가는 동안 도달하는 미매수 회차를 각 회차 가격에 1계약씩 산다고 본다(일괄 매수 아님).
// pnl = 그 환율의 기대손익(futuresSummary current) + Σ(price − 회차 가격) × 1만 달러, count = 체결 계약.
function futureLadderBuyPnl(f,price,buys=futureLadderBuys(f)){
  const hit=buys.filter(x=>x.up?price>=x.price:price<=x.price);
  return {pnl:futuresSummary(f,price).current+hit.reduce((s,x)=>s+(price-x.price)*contractSize,0),count:hit.length};
}
// 손절 반영 손익: 환율 price까지 내리는 동안 도달하는 손절 회차를 회차 환율에 청산한다고 본다. 실현손익은 누적 정산손익으로 옮겨질 뿐이라
// pnl = 기대손익 + Σ(회차 환율 − price) × 계약 × 1만 달러(손절 체크와 같은 계산), count = 손절 계약.
function futureLadderCutPnl(f,price,cuts=futureLadderCuts(f)){
  const hit=cuts.filter(c=>price<=c.price);
  return {pnl:futuresSummary(f,price).current+hit.reduce((s,c)=>s+(c.price-price)*c.qty*contractSize,0),count:hit.reduce((n,c)=>n+c.qty,0)};
}
// 손익분기: pnlAt(환율)이 0원 이상(반올림)이 되는 가장 낮은 환율을 0.1원 단위로 올린다. 위 손익은 환율이 오를수록 줄지 않으므로
// (보유·up 회차는 늘고, down 회차는 도달 전까지 0으로 이어짐) 0.1원~hi를 이분법으로 찾는다. hi에서도 손실이거나 0.1원에서 이미 이익이면 null.
function futureLadderBreakeven(pnlAt,hi){
  const ok=p=>pnlAt(p)>=-0.5;if(!ok(hi)||ok(0.1))return null;
  let lo=0.1;for(let i=0;i<60;i++){const m=(lo+hi)/2;if(ok(m))hi=m;else lo=m;}
  const p=Math.ceil(hi*10-1e-6)/10;return ok(p)?p:Math.round(p*10+1)/10;
}
// 사다리 행: 목표 환율·보유 평균·지금(now)·확인 환율(lossPrice)·손절 하단(남은 손절 중 가장 낮은 회차)과 손익분기 표시(보유만·분할매수)를 환율 높은 순으로.
// pnl = 그 환율의 기대손익. sub = 지금보다 높은 행은 분할매수 반영, 낮은 행은 손절 반영 손익(체결 계약 0이면 없음). 지금 행·손익분기는 sub 없음.
// 시세가 없으면 보유 평균을 기준으로 나누고, 그것도 없으면 체결이 있는 쪽을 쓴다.
function futureLadder(f,now=null){
  const s=futuresSummary(f),contracts=s.posContracts+s.legacyCount,avg=contracts?s.invested/(contracts*contractSize):null,buys=futureLadderBuys(f),cuts=futureLadderCuts(f);
  const held=p=>futuresSummary(f,p).current,buy=p=>futureLadderBuyPnl(f,p,buys),cut=p=>futureLadderCutPnl(f,p,cuts),ref=now>0?now:avg;
  const target=futureTargetOf(f),hi=Math.max(target||0,now||0,avg||0,...buys.map(x=>x.price))*2+1000,beHeld=contracts?futureLadderBreakeven(held,hi):null,beBuy=buys.length?futureLadderBreakeven(p=>buy(p).pnl,hi):null;
  const subOf=p=>{const b=buy(p),c=cut(p),dir=ref>0?p>ref?"buy":p<ref?"cut":"":b.count?"buy":"cut";
    return dir==="buy"&&b.count?{type:"buy",count:b.count,pnl:b.pnl}:dir==="cut"&&c.count?{type:"cut",count:c.count,pnl:c.pnl}:null;};
  const order=["target","be-held","be-buy","avg","now","check","floor"];
  const rows=[{kind:"target",price:target},...(avg?[{kind:"avg",price:avg,contracts}]:[]),...(now>0?[{kind:"now",price:now}]:[]),{kind:"check",price:lossPriceOf(f)},
    ...(cuts.length?[{kind:"floor",price:Math.min(...cuts.map(c=>c.price)),rounds:cuts.length}]:[])].map(r=>({...r,pnl:held(r.price),sub:r.kind==="now"?null:subOf(r.price)}));
  const marks=[...(beHeld!=null?[{kind:"be-held",price:beHeld}]:[]),...(beBuy!=null&&beBuy!==beHeld?[{kind:"be-buy",price:beBuy}]:[])];
  return {rows:[...rows,...marks].sort((a,b)=>b.price-a.price||order.indexOf(a.kind)-order.indexOf(b.kind)),beHeld,beBuy,unpriced:s.unpriced};
}
// 상단 환율 사다리 화면: 가는 세로선 하나에 작은 점으로 행을 놓고, 손익분기는 마름모 한 줄(지금과의 거리), 지금 행은 시세 시각(futureQuoteTime, 수집 날짜·시각은 위 '최근 수집'에 있음).
// 현재가는 현물 환율. 달러선물 시세는 체결 참고와 현재 보유 손익에만 쓴다.
// 아래 줄 손익은 회차 가격의 소수 때문에 끝자리가 흩어져 100원 단위로 반올림해 보인다(큰 숫자는 그대로).
// 확인 환율은 가격을 눌러 그 자리에서 고친다(#flossPrice 저장은 renderFutures). 시세가 없으면 지금 행 대신 futureQuote 안내를 보인다.
// 세로선은 목록 전체에 한 줄로 긋고, 첫·끝 행 점 중심(행 종류별 높이의 절반, CSS와 맞춤)에서 시작·끝낸다.
function futureLadderHtml(f,fe){
  const prices=typeof priceData==="object"?priceData:null, spot=futureDecisionEntry(prices),now=spot?Number(spot.close):null,{rows,unpriced}=futureLadder(futureSignalView(f,prices,"levels"),now),executionQuote=Number(fe?.close)||null;
  const sign=v=>`${Math.round(v)>0?"+":""}${won.format(Math.round(v))}`,half=r=>r?r.kind.startsWith("be-")?15:r.kind==="now"?30:26:0;
  const nowText=()=>`<span class="future-quote-time${spot.stale?" old":""}" title="한국투자증권 원·달러 현물 환율 · 실시간 시세가 아닙니다.">현물 · ${esc(spot.asOf)}${spot.stale?" · 지난 값":""}</span>`;
  const label=r=>r.kind==="now"?nowText():esc({target:"목표 환율",avg:`보유 평균 · ${r.contracts}계약`,check:"확인 환율",floor:`손절 하단 · ${r.rounds}회`}[r.kind]);
  const price=r=>r.kind==="check"?`<label class="future-tap-price future-ladder-edit" title="확인 환율 수정"><span class="price" aria-hidden="true">${fmtPrice(r.price)}원</span>${PENCIL}<input id="flossPrice" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" value="${moneyInputText(shown(r.price))}" aria-label="손익을 확인할 환율 (원)"></label>`:`${fmtPrice(r.price)}원`;
  const sub=x=>x?`<small>${x.type==="buy"?"분할매수":"손절"} ${x.count}계약 ${sign(Math.round(x.pnl/100)*100)}</small>`:"";
  const row=r=>{const pnl=r.kind==="now"?(executionQuote?futuresSummary(f,executionQuote).current:null):r.pnl;return r.kind.startsWith("be-")?`<div class="future-ladder-mark is-${r.kind}"><i></i><span><b>${fmtPrice(r.price)}원</b>손익분기 · ${r.kind==="be-held"?"보유만":"분할매수"}</span>${executionQuote?`<em title="선물 시세와의 거리">${r.price>executionQuote?"+":""}${(r.price-executionQuote).toFixed(1)}원</em>`:""}</div>`
    :`<div class="future-ladder-row is-${r.kind}"><i></i><div class="future-ladder-l"><b>${price(r)}</b><small>${label(r)}</small></div><div class="future-ladder-r"><strong${Math.round(pnl)<0?' class="neg"':""}>${pnl===null?"—":`${sign(pnl)}원`}</strong>${sub(r.sub)}</div></div>`;};
  return `<section class="card future-ladder" id="futureLadder"><div class="future-ladder-head"><h2>환율별 총손익</h2><span>누적 정산 포함</span></div>${futureQuote(f,spot)}${Number(fe?.close)>0?`<p class="hint" title="${esc(futureQuoteTime(fe,prices?.updatedAt).text)}">선물 ${fmtPrice(fe.close)}원 · 체결 참고 / 현재 보유 손익 기준</p>`:""}<div class="future-ladder-rows" style="--axis-top:${half(rows[0])}px;--axis-bottom:${half(rows.at(-1))}px">${rows.map(row).join("")}</div>${unpriced?`<p class="future-ladder-hint">가격 미입력 ${unpriced}계약은 분할매수 계산에서 뺍니다.</p>`:""}</section>`;
}
// 매수 완료는 기본 접기하되 정렬한 표 순서의 마지막 완료 1개(last-done)는 그릴 때마다 골라 남긴다. 펼침 상태도 저장·동기화하지 않는다.
let futureCompletedOpen=false; // 회차 펼침은 기기 화면 설정에만 저장

const FUTURE_QUOTE_DELAY_MIN = 60;
const FUTURE_QUOTE_NIGHT_DELAY_MIN = 90;
function futureSessionKind(at){
  const local=new Date(Number(at)+9*36e5),day=local.getUTCDay(),minute=local.getUTCHours()*60+local.getUTCMinutes();
  if(day>=1&&day<=5&&minute>=8*60+45&&minute<15*60+45)return "day";
  if((day>=1&&day<=5&&minute>=18*60)||(day>=2&&day<=6&&minute<6*60))return "night";
  return "";
}
// 환율 사다리 '지금' 행의 시세 시각(화면 전용, 시세 조회 없음). 시세 파일에는 체결 시각이 없어 파일 수집 시각(updatedAt)을 한국 시간으로 쓴다.
// 조회 실패(stale)면 기준일의 마지막 값, 기준일이 수집일보다 앞서면(휴장 등) 그날 종가로 표시한다.
// 일반 시세는 고정 UTC+9 기준 월~금 08:45~15:45, 월~금 18:00~다음 날 06:00만 거래시간으로 센다(종료 미포함).
// 금요일 야간장은 토요일 새벽까지이고 월요일 새벽은 장외다. 공개 앱에는 달력이 없어 휴장일·최종거래일 단축·특별 시간 변경은 구분하지 않는다.
// 장외에는 경과 시간과 관계없이 '장 마감'(delayed=false). 장중에는 수집 뒤 열린 시간만 합산해 현재 주간장 60분·야간장 90분 이상이면 '지연'.
// 최대 최근 14일을 분 경계로 나누어 실제로 겹친 거래시간을 합산하고 기준을 채우면 멈춘다. 경과 시간 표시는 실제 시간, old는 조회 실패·기준일 PRICE_STALE_DAYS일 초과 경고색이다.
function futureQuoteTime(fe, updatedAt, now=new Date()){
  const md=d=>`${Number(d.slice(5,7))}/${Number(d.slice(8,10))}`,at=Date.parse(updatedAt),old=!!fe.stale||priceOld(fe,now);
  const kst=at?new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(at):"";
  if(fe.stale)return {text:`조회 실패 · ${md(fe.asOf)} 기준 마지막 가격`,old,delayed:true};
  if(!kst||fe.asOf<kst.slice(0,10))return {text:`${md(fe.asOf)} ${kst?"종가 · 마지막 가격":"기준"}`,old,delayed:true};
  const min=Math.max(0,Math.floor((now-at)/6e4)),ago=min<1?"방금":min<60?`${min}분 전`:min<1440?`${Math.floor(min/60)}시간 전`:`${Math.floor(min/1440)}일 전`;
  const session=futureSessionKind(now),limit=(session==="night"?FUTURE_QUOTE_NIGHT_DELAY_MIN:FUTURE_QUOTE_DELAY_MIN)*6e4;
  let openTime=0;
  for(let start=Math.max(at,Number(now)-14*864e5);session&&start<now&&openTime<limit;){
    const end=Math.min((Math.floor(start/6e4)+1)*6e4,Number(now));
    if(futureSessionKind(start))openTime+=end-start;
    start=end;
  }
  const delayed=!!session&&openTime>=limit;
  return {text:`${md(kst)} ${kst.slice(11)} 수집 · ${ago}${!session?" · 장 마감":delayed?" · 지연":""}`,old,delayed};
}
// 현물 현재가 없음은 보유 월물과 무관하다.
function futureQuote(f,spot){
  return !spot||!(Number(spot.close)>0)?tradeQuoteLine({round:"현물 시세 없음 · 시세를 불러오면 표시합니다."}):"";
}
// 판단선 가격으로 체결을 기록하지 않는다. 실제 선물 체결가를 확인할 때만 보유·정산손익에 반영한다.
function futureConfirmExecution(prices,month){
  const quote=priceEntry(prices?.futures?.[month]);
  const suggested=quote&&!quote.stale&&Number(quote.close)>0?String(quote.close):"";
  const raw=prompt("실제 달러선물 체결가를 입력하세요. 현물 기준가는 체결가로 저장하지 않습니다.",suggested);
  if(raw===null)return null;
  const n=moneyInputNumber(raw);
  if(!validFuturePositionAverage(n)){alert("0보다 큰 선물 체결가를 입력하세요.");return null;}
  return n;
}
function futureBuyTable(f){
  // 도달 표시는 환율 사다리·알림과 같은 현물 시세와 futureLadderBuys의 방향을 쓴다. 완료·시세 없음·추가 매수 중지 상태는 제외하며 기록·알림 설정을 바꾸지 않는다.
  const prices=typeof priceData==="object"?priceData:null,current=Number(futureSignalPrice(prices));
  const view=futureSignalView(f,prices,"levels"),unconfirmed=view!==f,pending=futureDecisionPlanPending(f,view),near=priceMonth(f,typeof priceData==="object"?priceData:null),targetPrice=futureTargetOf(f),target=decimal.format(targetPrice),rows=f.levels.flatMap((l,li)=>(l.tranches||[]).map((t,ti)=>({l,li,t,ti}))),completed=rows.filter(x=>x.t.completed).length,auto=f.buyPlan?futureAutoBuyPlan(view):null;
  const allAlerts=typeof tradeCardSwitch==="function"?tradeCardSwitch("future",near,"달러선물 분할매수"):"";
  if(auto)rows.sort((a,b)=>Number(a.t.completed?(a.t.executionPrice??a.t.price):a.t.price)-Number(b.t.completed?(b.t.executionPrice??b.t.price):b.t.price)||a.li-b.li||a.ti-b.ti);
  const lastDone=rows.filter(x=>x.t.completed).at(-1);
  const row=x=>{
    const {l,li,t,ti}=x;
    const line=futureLineName(l),name=movingLineText(line||l.label||`추가 ${li+1}`),slot=futureTrancheSlot(l,t,ti),part=line?futureBuyPrices(f.levels,li).length>1?slot:0:ti,key=`${li}:${ti}`,price=Number(t.completed?(t.executionPrice??t.price):unconfirmed&&!pending?(f.buyPlan?.endLine?view.levels[li].tranches[ti].price:futureTranchePrice(view.levels,li,t,ti)):t.price),title=`${name} ${part+1}회차 ${ti+1}번째 계약`;
    const wait=(pending||unconfirmed&&!(price>0))&&!t.completed;
    const due=!wait&&!t.completed&&!(f.buyPlan?.endLine&&(auto?.error||auto?.waiting))&&Number.isFinite(current)&&current>0&&Number.isFinite(price)&&price>0&&(f.buyPlan?.endLine||line||l.planEnd?current>=price:current<=price);
    const tag=`<span class="future-buy-name">${esc(name)}</span><span class="tr-no">${part+1}</span>`,priceText=wait?"시세 대기":price>0?`${fmtPrice(price)}원`:"—";
    // 산 회차의 매수가는 체결가(점선)라 눌러서 그 자리에서 고친다(setFutureTrancheExec). 자동 배분의 미매수 회차는 계획 창에서 정한다.
    const execPart=`<label class="future-tap-price" title="${esc(title)} 체결가 수정"><span class="price" aria-hidden="true">${priceText}</span><input data-future-exec="${key}" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" value="${futureShown(price)}" aria-label="${esc(title)} 체결가"></label>`;
    const pricePart=t.completed?`<strong>${execPart}<span class="future-buy-qty"> · 1계약</span></strong>`:auto?`<strong>${priceText}<span class="future-buy-qty"> · 1계약</span></strong>`:`<label class="future-buy-price"><input data-tranche-price="${key}" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" value="${futureShown(price)}" aria-label="${esc(title)} 매수가">원<span class="future-buy-qty"> · 1계약</span></label>`;
    const monthPart=t.completed?t.mergedMonth?`<span class="future-buy-month-state" title="${esc(t.mergedMonth)} 보유 월물에 편입">${esc(t.mergedMonth)}</span>`:'<span class="future-buy-month-state outside" title="보유 월물 밖에서 따로 계산하는 예전 매수">월물 밖</span>':`<label class="future-buy-month"><input data-tranche-month="${key}" list="posMonths" inputmode="numeric" maxlength="6" placeholder="YYYYMM" title="합칠 보유 월물" value="${esc(t.month||near)}" aria-label="${esc(title)} 편입 월물"></label>`;
    return `<div class="future-buy-row${t.completed?" done":due?" due":""}${x===lastDone?" last-done":""}"><label class="check"><input type="checkbox" data-tranche-check="${key}"${t.completed?" checked":wait||f.buyPlan?.endLine&&(auto?.error||auto?.waiting)?" disabled":""} aria-label="${esc(title)} 매수 완료"><span class="future-buy-round"><b class="tr-name" title="${esc(title)}">${tag}</b>${due?'<small class="future-buy-due">도달</small>':""}</span></label><div class="future-buy-condition">${pricePart}<small>기대손익 ${price>0?money((targetPrice-price)*contractSize):"—"}</small></div>${monthPart}</div>`;
  };
  const count=rows.length,planned=Number(auto?.config?.contracts)||Number(f.buyPlan?.contracts)||count,done=planned>0&&completed===planned,summary=planned?`${done?"매수 완료":auto?.waiting?"추가 매수 대기":completed?"매수 진행":"매수 대기"} · ${completed}/${planned}계약`:"계획 미입력";
  const autoInfo=auto?.config?`<p class="purchase-ladder-line"><b>자동 배분</b> ${esc(movingLineText(auto.config.startLine))} → ${auto.config.endLine?`${esc(movingLineText(auto.config.endLine))}${futureEndSpot(prices,futuresEntry(prices,f),f.buyPlan)?"(현물)":""} · `:""}${fmtPrice(auto.config.endPrice)}원 · 총 ${planned}계약</p><div class="future-auto-breakdown">${futureAutoBreakdown(f)}</div>${auto.waiting?`<p class="hint future-auto-hint">${esc(auto.waiting)}</p>`:""}`:"";
  return `<section class="card future-buy-card" id="futureBuyCard"><div class="purchase-head"><div class="title-row"><h2>분할매수</h2><button class="btn icon-btn" id="editFuturePlan" type="button" aria-label="달러선물 분할매수 계획 수정" title="계획 수정">${PENCIL}</button></div>${autoInfo}${unconfirmed?'<p class="hint" id="futureLegacyLineNotice">옛 기준가는 보존합니다. 현물 시세가 없거나 회차가 달라지면 도달을 표시하지 않습니다. 계획 수정에서 기준을 확인해 주세요.</p>':""}<div class="purchase-progress"><span class="purchase-status${done?" done":""}">${summary}</span>${allAlerts}</div></div>
    ${f.buyPlan?.endLine&&auto?.error?`<p class="warning" role="alert">${esc(auto.error)}</p>`:""}<div class="future-buy-table${futureCompletedOpen?"":" hide-completed"}" id="futureBuyTable"><div class="future-buy-table-head"><span>기준선 · 회차</span><span>매수가 · 계약</span><span>월물</span></div>${completed?`<button class="completed-fold-bar" id="toggleCompletedFutureBuys" type="button" aria-expanded="${futureCompletedOpen}" aria-controls="futureBuyRows"><span>매수 완료 <b>${completed}계약</b></span><span class="completed-fold-action" data-completed-action>${futureCompletedOpen?"접기":"펼치기"}</span></button>`:""}<div id="futureBuyRows">${rows.map(row).join("")}</div>${done?'<div class="completed-fold-empty">모든 회차의 매수가 완료되었습니다.</div>':""}${!count?`<div class="empty"><h3>${auto?"매수 기준 대기":"매수 계획이 없습니다"}</h3><p>${auto?"시작선 시세가 채워지면 회차를 자동 배분합니다.":"계획 수정에서 시작·종료 기준과 총 계약 수를 입력하세요."}</p><button class="btn primary" type="button" id="startFuturePlan">계획 ${auto?"수정":"입력"}</button></div>`:""}</div>${planned?`<div class="future-buy-foot">목표 환율 ${target}원 기준 · 남은 ${planned-completed}계약</div>`:""}</section>`;
}

// 보관 체결은 읽기 전용이며, 활성 회차·보유·손절·알림의 입력으로 쓰지 않는다.
function futureArchivedBuyPlans(f){return Array.isArray(f.buyPlanArchive)?f.buyPlanArchive.filter(x=>Array.isArray(x?.rounds)):[];}
function futureBuyArchiveRows(plans){
  return `<p class="hint">읽기 전용 기록이며 현재 보유 수량에 더하지 않습니다.</p>${[...plans].reverse().map(plan=>{
    const date=new Date(plan.archivedAt);
    const day=Number.isFinite(+date)?date.toLocaleDateString("ko-KR"):"날짜 미확인";
    const start=plan.buyPlan?.startLine;
    return `<section class="future-auto-preview"><div class="future-auto-preview-head"><strong>${esc(day)} 보관${start?` · ${esc(movingLineText(start))} 시작`:""}</strong><span>${plan.rounds.length}계약</span></div><div class="future-auto-preview-table">
      <div class="future-auto-preview-row head"><span>기준선 · 회차</span><span>체결가</span><span>편입 월물</span></div>${plan.rounds.map(t=>`<div class="future-auto-preview-row"><span>${esc(movingLineText(t.line))} <small>${Number(t.slot)+1}차</small></span><span>${fmtPrice(t.executionPrice)}원</span><strong>${esc(t.mergedMonth)}</strong></div>`).join("")}</div></section>`;
  }).join("")}`;
}
function futureBuyArchiveCard(plans,open){
  if(!plans.length)return "";
  const count=plans.reduce((n,plan)=>n+plan.rounds.length,0);
  return `<details class="card future-position-settings" id="futureBuyArchive"${open?" open":""}><summary><strong>지난 매수 계획</strong><span>${plans.length}건 · ${count}계약</span></summary><div class="panel" id="futureBuyArchiveRows">${open?futureBuyArchiveRows(plans):""}</div></details>`;
}

// 월물교체는 계좌를 보고 보유 월물·단순평균가·누적 정산손익을 직접 수정(교체 실행 기능 없음).
// rollSpread·lossPrice는 입력 때만 저장, 비우면 delete. 현재 근월물 시세는 화면 전용.
// 누적 정산손익·스프레드는 음수가 흔해 '-'와 '.'이 있는 키패드(text + inputmode=numeric)를 쓴다. 삼성 키보드의 type=number 키패드에는 '-' 키가 없다.
// 목표 환율 기준 선택: '직접 입력'(고정)과 시세가 있는 이평선(추종). 저장된 선의 시세가 없으면 '시세 없음'으로 선택된 채 보이고 targetPrice를 쓴다.
function futureTargetSelect(f,fe){
  const lines=futureTargetLines(priceData,fe,f),line=typeof f.targetLine==="string"?f.targetLine:"",missing=line&&!lines.some(x=>x.name===line);
  const limit=missing&&futureFloorShort(futureDecisionEntry(priceData),line);
  const options=[`<option value=""${line?"":" selected"}>${lines.length||line?"직접 입력 (고정)":"직접 입력 · 이평선 시세 없음"}</option>`,
    ...lines.map(x=>`<option value="${esc(x.name)}"${x.name===line?" selected":""}>${esc(movingLineText(x.name))} 따라가기 · ${fmtPrice(x.value)}원${x.spot?" · 현물":""}</option>`),
    ...(missing?[`<option value="${esc(line)}" selected>${esc(movingLineText(line))} 따라가기 · ${limit?`계산 불가 · ${limit.max}까지`:"시세 없음"}</option>`]:[])];
  return `<select id="ftargetLine" aria-label="목표 환율 기준"${lines.length||line?"":" disabled"}>${options.join("")}</select>`;
}
const futureMarginHint="KRX 미국달러선물 위탁증거금률(스프레드 증거금률 아님)을 입력하세요. 비우면 자산 평가손익 합계에서 제외합니다.";
function futureMarginPresentation(record,calendar){
  const {spread,schedule}=futuresMarginWarnings(record,calendar);
  return {text:[spread,schedule].filter(Boolean).join(" · ")||futureMarginHint,canConfirm:!!schedule};
}
function futureMarginSetting(f,prices){
  const record=f.marginRateRecord,valid=typeof externalData==="object"&&externalData.futureMarginRateValid(record);
  const {text,canConfirm}=valid?futureMarginPresentation(record,prices?.usdFuturesCalendar):{text:futureMarginHint,canConfirm:false};
  const value=valid?record[0]:"";
  return `<div class="future-margin-field"><label class="field"><span>위탁증거금률 (%)</span><input id="fmarginRate" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-max="100" data-money-step="any" value="${esc(value)}" aria-describedby="fmarginHint"></label><button type="button" class="btn mini" id="fmarginConfirm"${canConfirm?"":" hidden"}>현재 값 재확인</button><p id="fmarginHint" class="hint">${text}</p></div>`;
}
// 정규장 종료 경계를 지난 열린 화면은 입력칸을 다시 그리지 않고 안내만 갱신한다.
function refreshFutureMarginHint(){
  const hint=$("fmarginHint");if(!hint||state.tab!=="futures")return;
  const {text,canConfirm}=futureMarginPresentation(state.futures.marginRateRecord,priceData?.usdFuturesCalendar);
  if(hint.textContent!==text)hint.textContent=text;
  $("fmarginConfirm").hidden=!canConfirm;
  if(typeof futuresPnlManualMonths!=="function")return;
  // 첫 거래일 수집 기한을 열린 창에서 넘겨도, 입력 중이거나 대화상자가
  // 열렸으면 폼을 다시 만들지 않는다.
  if($$("dialog[open]").length||document.activeElement?.matches?.("input,select,textarea,[contenteditable]"))return;
  const needed=futuresPnlManualMonths(state.futures,typeof plannerEditPrices==="function"?plannerEditPrices():priceData);
  const shown=[...$$("[data-month-settlement]")].map(input=>input.dataset.monthSettlement);
  if(needed.join()!==shown.join())renderFutures();
}
function setFutureMarginRate(f,input,now=new Date()){
  if(!moneyInputValidate(input)){input.reportValidity();return false;}
  const value=moneyInputNumber(input.value);
  if(value===null){
    if(f.marginRateRecord===undefined)return false;
    delete f.marginRateRecord;
    return true;
  }
  if(!(value>0&&value<=100)){
    input.setCustomValidity("0보다 크고 100 이하인 위탁증거금률을 입력하세요.");
    input.reportValidity();
    return false;
  }
  f.marginRateRecord=[value,now.toISOString()];
  return true;
}
function futureMonthPnlSetting(f,prices,now=Date.now()){
  if(typeof futuresPnlManualMonths!=="function")return "";
  const months=futuresPnlManualMonths(f,prices,now),start=f.monthPnlStarts?.[futuresPnlMonthNow(now)];
  if(!months.length)return "";
  return `<div class="future-month-pnl"><p class="hint">첫 거래일 자동 수집에 실패했습니다. 해당 월물의 첫 거래일 증권사 기준가 또는 전월 마지막 거래일 정산가를 입력하세요.</p>${months.map(m=>`<label class="field"><span>월초 정산가 입력 · ${esc(m)}</span><input data-month-settlement="${esc(m)}" type="text" inputmode="decimal" data-money data-money-min="0" data-money-max="1000000" data-money-step="any" value="${esc(moneyInputText(start?.settlements?.[m]))}"></label>`).join("")}</div>`;
}
const futureBrokerPrices=()=>typeof plannerPnlEvidence==="function"?plannerPnlEvidence():priceData;
const futureBrokerLedger=()=>typeof assetStore==="object"?assetStore.doc?.ledger:null;
function futureBrokerSameDay(f,amount,averages){
  const previous=f.baselinePnlWindow,prices=rows=>JSON.stringify(rows.map(([month,,price])=>[month,price]).sort());
  return !previous||!f.positions.some(p=>Number(p.contracts)>0)||amount===Number(futuresWindowDisplay(f))||
    prices(averages)!==prices(previous.averages)||
    confirm("단순평균가도 같은 날 값인가요? 증권사 실현손익과 보유 월물의 단순평균가가 같은 날 값인지 확인해 주세요.");
}
function editFutureBrokerPnl(f,value,input){
  const restore=(message="")=>{
    input.value=moneyInputText(futuresWindowDisplay(state.futures));input.setCustomValidity(message);
    if(message)input.reportValidity();
  };
  if(!moneyInputValidate(input)){const error=input.validationMessage;restore(error);return false;}
  const ledger=futureBrokerLedger(),prices=futureBrokerPrices();
  const amount=moneyInputNumber(value)??0,prepared=prepareFuturesWindow(f,amount,ledger,prices);
  if(prepared.missing){
    const [year,month]=prepared.missing.split("-");
    restore(`자산 월별 손익의 ${year}년 ${Number(month)}월 선물 손익을 먼저 넣어 주세요.`);return false;
  }
  if(prepared.error){restore(prepared.error);return false;}
  if(!futureBrokerSameDay(f,amount,prepared.next.baselinePnlWindow.averages)){restore();return false;}
  const expected=JSON.stringify(f),expectedWindow=JSON.stringify(prepared.next.baselinePnlWindow);
  const fresh=()=>{
    if(state.futures!==f||JSON.stringify(f)!==expected||futureBrokerLedger()!==ledger||
       (typeof assetStore==="object"&&typeof assetStore.tradeCurrent==="function"&&!assetStore.tradeCurrent()))return false;
    // 기기 쓰기 대기 중 기준일이 같아도 달력 정정·분쟁으로 귀속이 달라질 수 있다.
    const current=prepareFuturesWindow(f,amount,ledger,futureBrokerPrices()).next;
    return !!current&&JSON.stringify(current.baselinePnlWindow)===expectedWindow;
  };
  saveFutureBrokerDraft(prepared.next,fresh,restore);
  return false; // onEdit의 두 번째 저장은 하지 않는다.
}
function saveFutureBrokerDraft(futures,fresh,failed){
  const next={...state,futures};
  const done=saved=>{
    if(saved===true){if(!state.tab||state.tab==="futures")renderFutures();return;}
    failed("정산손익을 저장하지 못했습니다. 기록을 확인한 뒤 다시 입력해 주세요.");
  };
  try{
    externalData.planner(next);
    const result=save(next,"futures",fresh);
    if(result?.then)result.then(done,()=>done(false));else done(result);
  }catch{done(false);}
}

function renderFutures(){
  const f=state.futures;refreshFutureTrustedBuyPrices(f);const s=futuresSummary(f),target=decimal.format(futureTargetOf(f)),near=nearestMonth(f),months=[...new Set(f.positions.map(p=>String(p.month)).filter(monthOk))].sort();
  const detailKey={futurePositions:"future.positions",futureBuyArchive:"future.archive",futureRollDetails:"future.roll"};
  if(typeof uiFolds==="object")futureCompletedOpen=uiFolds.get("future.completed",false);
  const open=id=>(typeof uiFolds==="object"?uiFolds.get(detailKey[id],false):$(id)?.open)?' open':"",positionOpen=open("futurePositions"),archivePlans=futureArchivedBuyPlans(f);
  const restartNotice=typeof futureBuyRestartNotice==="string"?futureBuyRestartNotice:"";
  // 월물교체 장기 예상: 마우스 PC에서만 접기 없는 카드, 터치 기기는 접어 두고 펼침 상태를 유지한다(theme.js와 같은 기기 구분).
  // 목표 환율 기대수익(rollEstimate)과 확인 환율 손익(lossCheck, 손실 상쇄 비율)에 교체 이득을 더한 총손익을 연도별로 보인다.
  const desktop=typeof matchMedia==="function"&&matchMedia("(hover:hover) and (pointer:fine)").matches;
  const roll=rollEstimate(f,s.posContracts+s.legacyCount,s.current),fe=futuresEntry(priceData,f),loss=lossCheck(f),offsetText=o=>o==null?"":` · ${o>=1?"손실 전부 상쇄":`${Math.round(o*100)}% 상쇄`}`,extraText=y=>y.investedExtra==null?"":` · +${(y.investedExtra*100).toFixed(1)}%`;
  const years=(title,list,extra)=>`<p class="future-roll-title">${title}</p><div class="roll-est-years">${list.map(y=>`<div><small>${y.years}년 후${extra(y)}</small><strong>${money(y.total)}</strong></div>`).join("")}</div>`;
  const rollBody=`<div class="roll-est"><div class="roll-est-head"><label>스프레드<input id="frollSpread" type="text" inputmode="numeric" autocomplete="off" data-money data-money-step="any" value="${moneyInputText(shown(roll.spread))}" title="원월물 − 근월물 (원)">원</label><span>원월물 − 근월물</span></div>${years(`목표 ${target}원 기대수익 + 교체 이득`,roll.years,extraText)}${years(`확인 ${decimal.format(loss.price)}원 손익 + 교체 이득`,loss.years,y=>offsetText(y.offset))}</div>`;
  const rollHead=`<strong>월물교체 장기 예상</strong><span>스프레드 ${shown(roll.spread)}원 · 1년 ${roll.years[0].gain>0?"+":""}${money(roll.years[0].gain)}</span>`;
  const rollCard=desktop?`<section class="card future-roll" id="futureRollDetails"><div class="future-roll-head">${rollHead}</div>${rollBody}</section>`:`<details class="card future-roll" id="futureRollDetails"${open("futureRollDetails")}><summary class="future-roll-head">${rollHead}</summary>${rollBody}</details>`;
  const positions=`<details class="card future-position-settings" id="futurePositions"${positionOpen}><summary><strong>보유·계산 기준</strong><span>${s.posContracts}계약${near?` · 근월물 ${esc(near)}`:""}</span></summary><div class="panel future-panel"><div class="inline-fields future-target-fields"><label class="field"><span>목표 환율</span><input id="ftarget" type="text" inputmode="decimal" autocomplete="off" data-money data-money-step="0.1" value="${esc(moneyInputText(futureTargetOf(f)))}"></label><label class="field"><span>누적 정산손익 (원)</span><input id="fpnl" type="text" inputmode="numeric" autocomplete="off" data-money data-money-step="any" value="${esc(moneyInputText(futuresWindowDisplay(f)))}"></label><label class="field future-target-line"><span>목표 환율 기준</span>${futureTargetSelect(f,fe)}</label></div>${futureMarginSetting(f,priceData)}${futureMonthPnlSetting(f,typeof plannerEditPrices==="function"?plannerEditPrices():priceData)}<div class="future-panel-head" style="margin-top:18px"><h2>보유 월물</h2><button class="btn mini" id="addPosition" type="button">＋ 월물 추가</button></div><div class="positions">${f.positions.map((p,i)=>`<div class="position-row"><label>월물<input data-pos="${i}" data-key="month" value="${esc(p.month)}" inputmode="numeric" maxlength="6" required aria-describedby="futurePositionError${i}month"></label><label>계약 수<input data-pos="${i}" data-key="contracts" type="number" min="0" step="1" inputmode="numeric" required value="${esc(p.contracts)}" aria-describedby="futurePositionError${i}contracts"></label><label>단순평균가<input data-pos="${i}" data-key="settlementPrice" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" required value="${futureShown(p.settlementPrice)}" aria-describedby="futurePositionError${i}settlementPrice"></label><button class="remove" data-remove-pos="${i}" type="button" aria-label="${esc(p.month)} 보유 월물 삭제">삭제</button>${["month","contracts","settlementPrice"].map(key=>`<p class="future-position-error" id="futurePositionError${i}${key}" role="alert"></p>`).join("")}</div>`).join("")}</div></div></details>`;
  $("futuresView").innerHTML=`${restartNotice?`<div class="warning" id="futureBuyRestartNotice" role="status">${esc(restartNotice)}</div>`:""}<div class="future-top">${futureLadderHtml(f,fe)}${rollCard}</div>${futurePositionUndoNotice(f)}${positions}<div id="futureRebuyPanel" class="rebuy"></div>${s.legacyCount?`<div class="warning">월물 밖 매수 ${s.legacyCount}계약이 있습니다. 완료 회차를 펼쳐 체크를 풀고 월물을 지정한 뒤 다시 체크하면 보유 월물에 편입합니다. 이미 보유 월물에 직접 입력한 계약은 중복되지 않았는지 확인하세요.</div>`:""}${fe?priceWarning(fe,`달러선물 ${esc(near)}`):""}<datalist id="posMonths">${months.map(m=>`<option value="${m}">`).join("")}</datalist>${futureBuyTable(f)}${futureBuyArchiveCard(archivePlans,open("futureBuyArchive"))}<section class="card panel memo"><div class="memo-head"><h2>달러선물 메모</h2><span class="memo-count">${memoCount(f.note)}</span><button class="btn mini" id="fSave" type="button">저장</button></div><textarea id="fNote" maxlength="4000" aria-label="달러선물 메모">${esc(f.note||"")}</textarea></section>`;
  onEdit("[data-month-settlement]",(v,input)=>{
    if(!moneyInputValidate(input)){input.reportValidity();return false;}
    const value=moneyInputNumber(v);
    if(value!==null&&!externalData.futuresPnlPrice(value)){
      input.setCustomValidity("0보다 크고 1,000,000 이하인 정산가를 입력하세요.");input.reportValidity();return false;
    }
    const prices=typeof plannerEditPrices==="function"?plannerEditPrices():priceData;
    return setFuturesPnlManual(f,prices,input.dataset.monthSettlement,value);
  },renderFutures,()=>save());
  const archive=$("futureBuyArchive");
  const fillArchive=()=>{if(archive.open){const rows=$("futureBuyArchiveRows");if(!rows.childElementCount)rows.innerHTML=futureBuyArchiveRows(archivePlans);}};
  if(typeof uiFolds==="object"){
    uiFolds.bind(archive,detailKey.futureBuyArchive,fillArchive);
    uiFolds.bind($("futurePositions"),detailKey.futurePositions);
    if(!desktop)uiFolds.bind($("futureRollDetails"),detailKey.futureRollDetails);
  }else if(archive)archive.ontoggle=fillArchive;
  if(typeof bindTradeCardSwitch==="function")bindTradeCardSwitch("future",priceMonth(f,priceData),renderFutures);
  if(typeof visitAlertCard==="function")visitAlertCard("future",priceMonth(f,priceData));
  $("editFuturePlan").onclick=openFuturePlanDialog;if($("startFuturePlan"))$("startFuturePlan").onclick=openFuturePlanDialog;
  const completedToggle=$("toggleCompletedFutureBuys");if(completedToggle)completedToggle.onclick=()=>{futureCompletedOpen=!futureCompletedOpen;if(typeof uiFolds==="object")uiFolds.set("future.completed",futureCompletedOpen);$("futureBuyTable").classList.toggle("hide-completed",!futureCompletedOpen);completedToggle.setAttribute("aria-expanded",String(futureCompletedOpen));completedToggle.querySelector("[data-completed-action]").textContent=futureCompletedOpen?"접기":"펼치기";};
  $$("#futuresView input[data-money]").forEach(el=>moneyInputValidate(el));
  onEdit("#ftarget",(v,el)=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}v=moneyInputNumber(v);if(!(v>0))return false;f.targetPrice=v;delete f.targetLine;},renderFutures,()=>save(undefined,"futures"));onEdit("#fpnl",(v,el)=>editFutureBrokerPnl(f,v,el));
  onEdit("#fmarginRate",(_v,el)=>setFutureMarginRate(f,el),renderFutures);
  const marginConfirm=$("fmarginConfirm");
  if(marginConfirm)marginConfirm.onclick=()=>{if(setFutureMarginRate(f,$("fmarginRate")))save(undefined,"futures");renderFutures();};
  onEdit("#ftargetLine",value=>{if(!value){if(!f.targetLine)return false;f.targetPrice=futureTargetOf(f);delete f.targetLine;return;}const row=futureTargetLines(priceData,futuresEntry(priceData,f),f).find(row=>row.name===value);if(!row)return false;f.targetLine=row.name;f.targetPrice=priceRound(row.value,1);},renderFutures,()=>save(undefined,"futures"));
  onEdit("#flossPrice",(v,el)=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}v=moneyInputNumber(v);if(!(v>0))delete f.lossPrice;else f.lossPrice=v;},renderFutures,()=>save(undefined,"futures"));
  onEdit("#frollSpread",(v,el)=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}v=moneyInputNumber(v);if(v===null)delete f.rollSpread;else f.rollSpread=v;},renderFutures,()=>save(undefined,"futures"));$("fSave").onclick=()=>{f.note=$("fNote").value;save(undefined,"futures");renderFutures();};$("fNote").oninput=e=>f.note=e.target.value;
  $("addPosition").onclick=()=>{f.positions.push({month:nextFuturePositionMonth(f),contracts:0,settlementPrice:1});save(undefined,"futures");renderFutures();};
  bindFuturePositions();
  onEdit("[data-tranche-price]",(v,el)=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}const price=moneyInputNumber(v)??0;const [li,ti]=el.dataset.tranchePrice.split(":").map(Number),t=f.levels[li].tranches[ti];t.price=price;if(futureLineName(f.levels[li]))t.priceOverride=t.price;},renderFutures,()=>save(undefined,"futures"));
  onEdit("[data-future-exec]",(v,el)=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}const [li,ti]=el.dataset.futureExec.split(":").map(Number),t=f.levels[li].tranches[ti],n=moneyInputNumber(v);let done=setFutureTrancheExec(f,li,ti,n);
    if(done==="old-price"){if(!confirm(futureOldPriceConfirm))return false;done=setFutureTrancheExec(f,li,ti,n,true);}
    if(done==="no-month"){alert(`${t.mergedMonth} 보유 월물이 없어 체결가를 고치지 않았습니다. 월물을 교체했다면 보유·계산 기준에서 단순평균가를 직접 고치세요.`);return false;}
    if(done===false)alert(futureRejectMessage(f,t.mergedMonth));
    return done;},renderFutures,()=>save(undefined,"futures"));
  const monthOf=key=>(document.querySelector(`[data-tranche-month="${key}"]`)?.value||"").trim();
  onEdit("[data-tranche-month]",(v,el)=>{const [li,ti]=el.dataset.trancheMonth.split(":").map(Number);f.levels[li].tranches[ti].month=v.trim();});
  $$("[data-tranche-check]").forEach(input=>input.onchange=()=>{const key=input.dataset.trancheCheck,[li,ti]=key.split(":").map(Number),t=f.levels[li].tranches[ti];
    if(input.checked){const view=futureSignalView(f,typeof priceData==="object"?priceData:null,"levels");if(futureDecisionPlanPending(f,view)||view!==f&&!f.buyPlan?.endLine&&!(futureTranchePrice(view.levels,li,t,ti)>0)){input.checked=!!t.completed;return;}}
    if(input.checked&&f.buyPlan?.endLine){const plan=futureAutoBuyPlan(futureSignalView(f,typeof priceData==="object"?priceData:null,"levels"));if(t.completed||plan.error||plan.waiting||plan.completed>=plan.config.contracts){input.checked=!!t.completed;if(plan.error)alert(plan.error);return;}}
    if(input.checked){const month=monthOf(key);
      if(!monthOk(month)){alert("합칠 월물을 YYYYMM 형식으로 입력하세요. 예: 202611");input.checked=false;return;}
      const price=futureConfirmExecution(typeof priceData==="object"?priceData:null,month);
      if(price===null){input.checked=false;return;}
      const pos=f.positions.find(p=>String(p.month)===month);
      if(!validFuturePositionAverage(futurePositionAverageAfterBuy(pos,1,price))){alert(futureRejectMessage(f,month));input.checked=false;return;}
      const next=typeof futureNextCutPrice==="function"?futureNextCutPrice(f):null; // 체결 반영 전 표의 다음 손절 회차(futures-rebuy.js)
      addToPosition(f,month,1,price);t.completed=true;t.executionPrice=price;t.mergedMonth=month;t.month=month;
      if(typeof futureRestartOnBuy==="function")futureRestartOnBuy(f,next);} // 분할매수 체결로 보유가 늘면 손절 기준을 지금 보유로 다시 잡는다(futures-rebuy.js)
    else if(t.mergedMonth){const execP=Number(t.executionPrice??t.price),has=f.positions.some(p=>String(p.month)===t.mergedMonth&&Number(p.contracts)>=1);
      if(has&&!futurePositionAfterRemoval(f.positions.find(p=>String(p.month)===t.mergedMonth),1,execP)){input.checked=true;alert(futureRejectMessage(f,t.mergedMonth,execP));return;} // 계산할 수 없으면 확인 창 없이 거절(재매수 해제와 같음)
      if(has){if(!confirm(`${t.mergedMonth} 보유분에서 1계약(체결가 ${fmtPrice(execP)})을 빼고 단순평균가를 되돌릴까요?\n그 사이 이 월물의 단순평균가를 직접 고쳤다면, 되돌린 뒤 값을 확인하세요.`)){input.checked=true;return;}
        if(!removeFromPosition(f,t.mergedMonth,1,execP)){input.checked=true;alert(futureRejectMessage(f,t.mergedMonth,execP));return;}}
      else if(!confirm(`보유 월물에 ${t.mergedMonth}이(가) 없습니다(교체·삭제된 것으로 보입니다).\n체크만 해제하고 보유 월물은 직접 고칠까요?`)){input.checked=true;return;}
      t.completed=false;t.executionPrice=null;delete t.mergedMonth;}
    else{t.completed=false;t.executionPrice=null;}
    save(undefined,"futures");renderFutures();});
  renderFutureRebuy(f);
}
