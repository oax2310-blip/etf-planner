// 달러선물 분할매수 계획 창(기준선별 직접 설정·시작·종료 기준 자동 배분). 계산·화면은 futures.js.
// DOM 없는 계산 호출을 위해 함수 밖에서 화면을 건드리지 않는다. 수정 중인 초안은 화면 상태라 저장하지 않는다.
let futurePlanDraft=null;
const futurePlanEditPrices=()=>typeof plannerEditPrices==="function"?plannerEditPrices():priceData;
const futurePlanEditScope=()=>typeof plannerEditScope==="function"?plannerEditScope():"";
// 새 세대 매수 알림을 지원하는 고정 수집기 배포와 예약 검증을 끝낸 뒤 활성화했다.
const futureBuyRestartEnabled=true;
// 이동평균 시세 갱신은 사용자 설정 충돌로 취급하지 않는다.
function futurePlanConfigKey(plan){const config={...plan};if(config.endLine)delete config.endPrice;return JSON.stringify(config);}

// 수정 창에서 바꾼 기준가·계약 수·알림만 최신 구간에 적용한다. 그 사이 채워진 시세·체결·알림은 보존한다.
// 실패 시 원본을 건드리지 않으며, 이미 매수한 계약보다 줄이거나 같은 평균선을 중복 추가하지 않는다.
function applyFuturePlanEdits(f,base,edited,alertEdits=[],confirmedPrices=[]){
  if(!Array.isArray(base)||!Array.isArray(edited)||edited.length<base.length||edited.length>80)return false;
  const next={levels:JSON.parse(JSON.stringify(f.levels)),...(f.auto?{auto:{...f.auto}}:{}),...(f.buyPlan?.endLine?{buyPlan:f.buyPlan}:{})},changedNames=[];let changed=false;
  for(let i=0;i<edited.length;i++){
    const row=edited[i],price=Number(row.price),qty=Number(row.contracts),name=futureLineName(row);
    if(!Number.isFinite(price)||price<0||!Number.isInteger(qty)||qty<0||qty>100)return false;
    if(i>=base.length){
      if(next.levels.length>=80||name&&next.levels.some(l=>futureLineName(l)===name))return false;
      const added=JSON.parse(JSON.stringify(row));resizeTranches(added,qty);next.levels.push(added);
      if(name){changedNames.push(name);if(confirmedPrices.includes(i))markFutureManualLine(next,name,price);}changed=true;continue;
    }
    const original=base[i],oldName=futureLineName(original);
    if(name!==oldName||row.label!==original.label)return false;
    const index=oldName?next.levels.findIndex(l=>futureLineName(l)===oldName):next.levels.findIndex((l,j)=>j===i&&!futureLineName(l)&&l.label===original.label);
    if(index<0)return false;
    const level=next.levels[index];
    if(row.notify!==original.notify||alertEdits.includes(i)){
      if(typeof row.notify!=="boolean")return false;
      level.notify=row.notify;(level.tranches||[]).forEach(t=>delete t.notify);changed=true;
    }
    if(qty!==Number(original.contracts)){
      if(qty<(level.tranches||[]).filter(t=>t.completed).length)return false;
      resizeTranches(level,qty);changed=true;
    }
    if(price!==Number(original.price)||confirmedPrices.includes(i)&&oldName&&futureUnmarkedLine(f,oldName,price)){
      level.price=price;
      if(oldName){changedNames.push(oldName);if(confirmedPrices.includes(i))markFutureManualLine(next,oldName,price);}
      else (level.tranches||[]).forEach(t=>{if(!t.completed)t.price=price;});
      changed=true;
    }
  }
  if(changed){
    if(changedNames.length)refreshFutureBuyPrices(next,changedNames);
    refreshFutureBuyPrices(next);f.levels=next.levels;if(next.auto)f.auto=next.auto;
  }
  return true;
}

function openFuturePlanDialog(){
  const f=state.futures,base=JSON.parse(JSON.stringify(f.levels));
  const active=base.find(l=>Number(l.contracts)>0),unit=active?movingLineUnit(futureLineName(active)):"일선";
  const contracts=base.reduce((n,l)=>n+Number(l.contracts||0),0);
  futurePlanDraft={scope:futurePlanEditScope(),base,levels:JSON.parse(JSON.stringify(base)),unit,basePlan:futurePlanConfigKey(f.buyPlan),baseEpoch:f.buyPlanEpoch,
    restartBase:futureBuyRestartEnabled?JSON.stringify({futures:f}):null,autoEnabled:!!f.buyPlan||!contracts,autoDirty:false,quotedLevels:new Map(),confirmedPrices:new Set(),
    endMode:f.buyPlan?.endLine?"ma":"price",endLine:f.buyPlan?.endLine||"150일선",manualEndPrice:f.buyPlan?.endLine?(f.buyPlan.manualEndPrice??""):(f.buyPlan?.endPrice??""),
    auto:f.buyPlan?JSON.parse(JSON.stringify(f.buyPlan)):{startLine:futureLineName(active)||"25일선",endPrice:"",contracts:contracts||"",units:["선","일선","개월선"]}};
  renderFuturePlanDialog();$("futurePlanDialog").showModal();
}

// 새 시작선에는 확인된 이동평균 시세만 채운다. 미리보기·저장 준비는 원본 기록을 바꾸지 않는다.
// 이동평균 시작·종료가는 현물에서 읽는다. 봉이 없으면 해당 선을 계산할 수 없다.
function futureAutoSource(f,config,entry,at="",prices=null){
  const outdated=at&&(Date.parse(f.auto?.at)||0)>(Date.parse(at)||0);
  const levels=JSON.parse(JSON.stringify(f.levels)),name=movingLineName(config.startLine),spot=outdated?null:futureDecisionEntry(prices);
  if(name&&!levels.some(l=>futureLineName(l)===name))levels.push({days:parseInt(name),unit:movingLineUnit(name),price:0,confirmed:false,contracts:0,tranches:[]});
  const next={...f,levels},priceFields={levels,auto:f.auto?{...f.auto}:undefined};
  if(spot){fillFutureSignals(priceFields,at,n=>futureSpotLine(spot,n),null);if(priceFields.auto)next.auto=priceFields.auto;}
  const buyPlan={...config};
  if(config.endLine)buyPlan.endPrice=priceRound(futureSpotLine(spot,config.endLine),2)??(outdated&&f.buyPlan?.endLine===config.endLine?f.buyPlan.endPrice:0);
  return {...next,buyPlan};
}
function futureBuyRestartSource(f,config,prices){
  const levels=f.levels.map(l=>{const {notify:_notify,...line}=l;return {...line,contracts:0,tranches:[]};});
  // 같은 시세 채우기 규칙을 쓰되, 다른 보유·손익·손절 값에는 시세 갱신도 적용하지 않는다.
  const base={positions:f.positions,levels,auto:f.auto,...(f.rebuy?.cuts?{rebuy:{cuts:f.rebuy.cuts}}:{})};
  fillPrices({futures:base},prices);
  return futureAutoSource({...base,buyPlan:f.buyPlan},config,futuresEntry(prices,f),prices?.updatedAt,prices);
}
// 재배분 계산 후 확인할 시세가 없던 숫자는 옛 기록을 잃지 않도록 원래 칸에만 남긴다.
function keepFutureUnpricedOriginal(source,rawSource){
  for(const l of source.levels){
    const name=futureLineName(l),old=rawSource.levels.find(x=>futureLineName(x)===name);
    if(name&&futureUnmarkedLine(rawSource,name,old?.price)&&!(l.price>0)){l.price=old.price;delete source.auto[name];}
  }
}
function futureBuyRestartRounds(f){
  return f.levels.flatMap((l,li)=>(l.tranches||[]).flatMap((t,ti)=>t.completed?[{
    line:futureLineName(l)||String(l.label||`추가 ${li+1}`).trim()||`추가 ${li+1}`,
    slot:futureTrancheSlot(l,t,ti),executionPrice:Number(t.executionPrice??t.price),mergedMonth:String(t.mergedMonth??"")
  }]:[]));
}
const futureBuyRestartReview=plan=>JSON.stringify([plan.config,plan.rows]);
const futureBuyRestartLegacy="월물 밖 매수 기록이 남아 있어 새로 시작할 수 없습니다. 기존 체결의 편입 월물을 먼저 확인해 주세요.";
// 잠금 안에서 비교·기기 백업·확정까지 한다. 화면 초안의 개별 회차나 체결 취소 경로는 사용하지 않는다.
function saveFutureBuyPlanWhenReady(change){
  return typeof plannerTradeStorage==="object"&&plannerTradeStorage
    ?plannerTradeStorage.saveWhenReady(change,()=>{}):withPlannerStorage(change);
}
function commitFutureBuyRestart(draft,config,preview,isCurrent){
  if(!futureBuyRestartEnabled||!draft.autoEnabled||!draft.restart)return false;
  return saveFutureBuyPlanWhenReady(()=>{
    if(!isCurrent())return false;
    if(draft.scope!=null&&draft.scope!==futurePlanEditScope())return "연결 설정이 바뀌었습니다. 창을 닫고 다시 열어 주세요.";
    checkPlannerStorage();absorbPlanner();
    const f=state.futures,prices=futurePlanEditPrices(),current=JSON.stringify({futures:f});
    if(current!==draft.restartBase&&current!==pricedSnapshot(draft.restartBase,prices))
      return "달러선물 기록이 바뀌었습니다. 창을 닫고 다시 확인해 주세요.";
    const rounds=futureBuyRestartRounds(f);
    if(!rounds.length)return "보관할 완료 매수 회차가 없습니다.";
    if(rounds.some(t=>!t.mergedMonth))return futureBuyRestartLegacy;
    const rawSource=futureBuyRestartSource(f,config,prices),source=futureSignalView(rawSource,prices,"levels"),plan=futureAutoBuyPlan(source);
    if(plan.error||plan.waiting||plan.rows.reduce((n,r)=>n+r.contracts,0)!==plan.config.contracts||!applyFutureAutoBuyPlan(source))
      return plan.error||plan.waiting||"시작·종료 기준과 시세를 확인해 주세요. 이전 계획을 유지합니다.";
    if(futureBuyRestartReview(plan)!==preview)return "시세가 바뀌어 배분을 다시 계산했습니다. 미리보기를 확인하고 다시 저장해 주세요.";
    if(source!==rawSource)keepFutureUnpricedOriginal(source,rawSource);
    const snapshot=dataSnapshot();
    if(draft.restartId==null)draft.restartId=id();
    const archive={id:draft.restartId,archivedAt:new Date().toISOString(),...(f.buyPlanEpoch?{previousEpoch:f.buyPlanEpoch}:{}),
      ...(f.buyPlan?{buyPlan:JSON.parse(JSON.stringify(f.buyPlan))}:{}),rounds};
    const next={...state,futures:{...f,levels:source.levels,buyPlan:source.buyPlan,...(source.auto?{auto:source.auto}:{}),buyPlanEpoch:archive.id,buyPlanArchive:[...(f.buyPlanArchive||[]),archive]}};
    try{externalData.planner(next);}catch(error){return error.message;}
    if(draft.backedUp!==snapshot){
      try{backupRecord(snapshot,"새 달러선물 분할매수 계획 시작 전");}catch{return "이전 계획을 보관하지 못했습니다. 저장 공간을 확인해 주세요.";}
      draft.backedUp=snapshot;
    }
    return savePlannerNow(next)||"새 계획을 저장하지 못했습니다. 이전 계획을 유지합니다.";
  });
}

// 화면 표시용: 자동 종료선의 판단 기준은 현물이다.
function futureEndSpot(prices,fe,buyPlan){
  const v=buyPlan?.endLine?futureEndLineValue(prices,fe,buyPlan.endLine):null;
  return !!v?.spot&&priceRound(v.value,2)===Number(buyPlan.endPrice);
}
function futureEndLineShort(fe,buyPlan,prices=null){
  const name=movingLineName(buyPlan?.endLine),short=name&&!(Number(buyPlan.endPrice)>0)&&futureFloorShort(futureDecisionEntry(prices),name);
  if(!short)return null;
  const text=movingLineText(name);
  return {short:`${text} 계산 불가 · ${short.max}까지`,long:`현물 환율의 봉이 ${short.have}개뿐이라 종료 ${text}을 계산할 수 없습니다. ${short.max} 이하로 고르거나 종료가격을 직접 입력하세요.`};
}

function futureAutoBreakdown(f){
  const groups=new Map();
  for(const l of f.levels){
    if(!(Number(l.contracts)>0))continue;
    const name=futureLineName(l),unit=movingLineUnit(name),key=l.planEnd?"end":unit||"manual";
    if(!groups.has(key))groups.set(key,{names:[],rounds:new Set(),contracts:0});
    const group=groups.get(key),tranches=l.tranches||[];
    if(name)group.names.push(name);
    group.contracts+=tranches.length;
    tranches.forEach((t,i)=>group.rounds.add(`${name||l.label}:${futureTrancheSlot(l,t,i)}`));
  }
  const labels={선:"시선",일선:"일선",주선:"주선",개월선:"월선",end:"종료가",manual:"기존 매수"};
  return [...MA_UNITS,"end","manual"].filter(key=>groups.has(key)).map(key=>{
    const g=groups.get(key),last=g.names.sort((a,b)=>parseInt(a)-parseInt(b)).at(-1);
    return `<div><strong>${labels[key]}</strong><span>${last?`${esc(movingLineText(last))}까지 · `:""}${g.rounds.size}분할 · ${g.contracts}계약</span></div>`;
  }).join("");
}

// 화면의 체크 상태를 초안과 맞춘다. 원본 buyPlan은 저장할 때만 반영한다.
function futureAutoUnitSelection(inputs,unit){
  const startAt=MA_UNITS.indexOf(unit);
  inputs.forEach(input=>{
    const at=MA_UNITS.indexOf(input.dataset.futureAutoUnit);
    input.disabled=at<=startAt;
    if(input.disabled)input.checked=at===startAt;
  });
  return [...inputs].filter(input=>input.checked).map(input=>input.dataset.futureAutoUnit);
}

function renderFuturePlanDialog(){
  const draft=futurePlanDraft;if(!draft)return;
  const dialog=$("futurePlanDialog"),f=state.futures;
  const restartRounds=futureBuyRestartEnabled?futureBuyRestartRounds(f):[],legacy=restartRounds.some(t=>!t.mergedMonth);
  const units=[["선","시선 · 60분봉"],["일선","일선"],["주선","주선"],["개월선","월선"],["","직접 입력"]];
  const lineOptions=selected=>units.filter(([value])=>value).map(([value,label])=>`<option value="${value}"${selected===value?" selected":""}>${label}</option>`).join("");
  const options=selected=>units.map(([value,name])=>`<option value="${value}"${selected===value?" selected":""}>${name}</option>`).join("");
  dialog.innerHTML=`<form id="futurePlanForm" class="dialog-inner" novalidate><div class="dialog-head"><h2 id="futurePlanTitle">${draft.restart?"분할매수 새로 시작":"분할매수 계획 수정"}</h2><button class="btn mini ghost" type="button" id="closeFuturePlan" aria-label="수정 창 닫기">닫기</button></div>
    <div class="future-plan-body" id="futurePlanBody"><p class="hint">도달 기준 · 원·달러 현물</p><label class="field future-plan-mode"><span>배분 방식</span><select id="futurePlanMode"><option value="auto"${draft.autoEnabled?" selected":""}>시작·종료 자동 배분</option><option value="manual"${draft.autoEnabled?"":" selected"}>기준선별 직접 설정</option></select></label>
    <div id="futureAutoFields"${draft.autoEnabled?"":' class="hidden"'}>
    ${draft.restart?`<div class="warning" id="futurePlanRestartConfirm"><b>완료 ${restartRounds.length}계약을 보관할까요?</b><br>기존 보유 계약·단순평균가·정산손익·손절 계획은 그대로입니다. 이전 미체결 회차와 개별 가격·알림 예외는 새 계획으로 넘어가지 않습니다.<br>1계약이면 종료가에 배정됩니다(기존 배분 규칙).</div>`:""}
    ${!draft.restart&&restartRounds.length?`<p class="hint future-auto-hint">${legacy?esc(futureBuyRestartLegacy):'<button class="btn mini" id="futurePlanRestart" type="button">새로 시작</button>'}</p>`:""}
    <div class="future-auto-grid"><label class="field future-auto-start"><span>시작기준선</span><div><input id="futureAutoPeriod" type="number" min="1" max="400" step="1" inputmode="numeric" value="${parseInt(draft.auto.startLine)||""}" required aria-label="시작 이동평균 기간"><select id="futureAutoStartUnit" aria-label="시작 이동평균 시간축">${lineOptions(movingLineUnit(draft.auto.startLine))}</select></div><small id="futureAutoStartPrice"></small></label>
    <div class="field future-auto-start future-auto-end"><span id="futureAutoEndLabel">종료가격${draft.endMode==="price"?" (원)":""}</span><div>
    <input id="futureAutoEnd" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0.0001" data-money-step="any" value="${esc(moneyInputText(draft.manualEndPrice))}" required aria-label="종료가격 (원)"${draft.endMode==="ma"?" hidden disabled":""}>
    <input id="futureAutoEndPeriod" type="number" min="1" max="400" step="1" inputmode="numeric" value="${parseInt(draft.endLine)||""}" required aria-label="종료 이동평균 기간"${draft.endMode==="ma"?"":" hidden disabled"}>
    <select id="futureAutoEndUnit" aria-label="종료가격 기준"><option value=""${draft.endMode==="price"?" selected":""}>직접 입력</option>${units.filter(([value])=>value).map(([value,label])=>`<option value="${value}"${draft.endMode==="ma"&&movingLineUnit(draft.endLine)===value?" selected":""}>${value==="선"?"시선":label}</option>`).join("")}</select></div><small id="futureAutoEndPrice"${draft.endMode==="ma"?"":" hidden"}></small></div>
    <label class="field future-auto-contracts"><span>${draft.restart?"새 매수 계약 수":"총 계약 수"}</span><input id="futureAutoContracts" type="number" min="1" max="100" step="1" inputmode="numeric" value="${esc(draft.auto.contracts)}" required></label></div>
    <fieldset class="future-auto-units"><legend>배분할 기준선</legend>${units.filter(([value])=>value).map(([value,label])=>`<label><input type="checkbox" data-future-auto-unit="${value}"${draft.auto.units.includes(value)?" checked":""}>${label}</label>`).join("")}</fieldset>
    <div id="futureAutoPreview" class="future-auto-preview" aria-live="polite"></div><p class="hint future-auto-hint">시세가 있는 기준선으로 회차와 계약 수를 계산합니다. 시작 기준선보다 짧은 시간축은 배분하지 않습니다. ${draft.restart?"지금부터 매수할 수량만 입력하세요.":"이미 매수한 계약은 포함하고, 남은 계약만 자동 배분합니다."}</p></div>
    <div id="futureManualFields"${draft.autoEnabled?' class="hidden"':""}>
    <div class="future-plan-toolbar"><label class="field"><span>시간축</span><select id="futurePlanUnit">${options(draft.unit)}</select></label><span id="futurePlanCount"></span></div>
    <div class="future-plan-head"><span>기준선</span><span>기준가 (원)</span><span>계약 수</span></div><div class="future-plan-rows">${draft.levels.map((l,i)=>{const name=futureLineName(l),unit=movingLineUnit(name),bought=(l.tranches||[]).filter(t=>t.completed).length;return `<div class="future-plan-row${unit===draft.unit?"":" hidden"}" data-future-plan-unit="${unit}"><strong>${esc(movingLineText(name||l.label||`추가 ${i+1}`))}${bought?`<small>완료 ${bought}계약</small>`:""}</strong><input data-future-plan-price="${i}" type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" value="${futureShown(l.price)}" required aria-label="${esc(movingLineText(name||l.label||`추가 ${i+1}`))} 기준가"><input data-future-plan-qty="${i}" type="number" min="${bought}" max="100" step="1" inputmode="numeric" value="${esc(l.contracts)}" required aria-label="${esc(movingLineText(name||l.label||`추가 ${i+1}`))} 계획 계약 수"><small class="future-plan-preview" data-future-plan-preview="${i}"></small></div>`;}).join("")}</div>
    <details class="future-plan-add"><summary>기준선 추가</summary><div class="future-line-add"><input id="newLevelPeriod" type="number" min="1" max="400" step="1" value="200" aria-label="추가할 이동평균 기간"><select id="newLevelUnit" aria-label="추가할 이동평균 시간축">${options(draft.unit)}</select><button class="btn mini" id="addLevel" type="button">추가</button></div></details>
    </div>
    </div><p class="future-plan-error" id="futurePlanError" role="alert"></p><div class="dialog-foot"><button class="btn" id="cancelFuturePlan" type="button">취소</button><button class="btn primary" id="submitFuturePlan" type="submit">${draft.restart?"새로 시작 저장":"저장"}</button></div></form>`;
  const updateAutoPreview=()=>{
    const live=state.futures,prices=futurePlanEditPrices(),entry=futuresEntry(prices,live),spot=futureDecisionEntry(prices);
    const draftSource={...live,levels:draft.levels,auto:live.auto?{...live.auto}:undefined};
    for(const i of draft.confirmedPrices){
      const l=draft.levels[i];markFutureManualLine(draftSource,futureLineName(l),Number(l.price));
    }
    const source=draft.restart?futureBuyRestartSource(live,draft.auto,prices):futureAutoSource(draftSource,draft.auto,entry,prices?.updatedAt,prices);
    const view=futureSignalView(source,prices,"levels"),plan=futureAutoBuyPlan(view),endShort=futureEndLineShort(entry,view.buyPlan,prices);
    if(draft.restart)draft.restartPreview=futureBuyRestartReview(plan);
    $("futureAutoStartPrice").textContent=plan.startPrice>0?`시작 기준가 ${fmtPrice(plan.startPrice)}원`:`시작 기준선 · ${futureUnavailableLine(spot,draft.auto.startLine)}`;
    $("futureAutoEndPrice").textContent=source.buyPlan.endPrice>0?`종료 기준가 ${fmtPrice(source.buyPlan.endPrice)}원${futureEndSpot(prices,entry,source.buyPlan)?" · 현물 기준":""}`:endShort?endShort.short:"종료 기준선 시세 없음";
    $("futureAutoEndPrice").classList.toggle("warn",!!endShort);
    if(plan.error){$("futureAutoPreview").innerHTML=`<p class="hint" role="alert">${esc((draft.endMode==="price"&&draft.auto.endPrice===""||draft.auto.contracts==="")?"종료가격과 총 계약 수를 입력하면 자동 배분 결과를 보여 줍니다.":endShort?.long||plan.error)}</p>`;return;}
    const used=new Set(plan.rows.map(r=>r.key));
    const body=plan.rows.map(r=>`<div class="future-auto-preview-row"><span>${esc(movingLineText(r.line))}${r.fixed?" · 직접 수정":""}${r.key==="end"?"":` <small>${r.slot+1}차</small>`}</span><span>${fmtPrice(r.price)}원</span><strong>${r.contracts}계약</strong></div>`).join("");
    const arranged=JSON.parse(JSON.stringify(view));applyFutureAutoBuyPlan(arranged);
    $("futureAutoPreview").innerHTML=`<div class="future-auto-preview-head"><strong>${plan.waiting?"추가 매수 대기":`${used.size}분할 · 남은 ${plan.remaining}계약`}</strong><span>총 ${plan.config.contracts}계약${plan.completed?` · 매수 완료 ${plan.completed}`:""}</span></div>${plan.waiting?`<p class="hint">${esc(plan.waiting)}</p>`:`<div class="future-auto-breakdown">${futureAutoBreakdown(arranged)}</div><div class="future-auto-preview-table"><div class="future-auto-preview-row head"><span>기준선 · 회차</span><span>매수가</span><span>계약 수</span></div>${body}</div>`}`;
  };
  const readAuto=()=>{
    const unit=$("futureAutoStartUnit").value,units=futureAutoUnitSelection($$("[data-future-auto-unit]"),unit);
    draft.manualEndPrice=moneyInputNumber($("futureAutoEnd").value)??"";
    if(draft.endMode==="ma")draft.endLine=`${$("futureAutoEndPeriod").value}${$("futureAutoEndUnit").value}`;
    draft.auto={...draft.auto,startLine:`${$("futureAutoPeriod").value}${unit}`,endPrice:draft.manualEndPrice,contracts:$("futureAutoContracts").value,units};
    if(draft.endMode==="ma"){draft.auto.endLine=draft.endLine;if(Number(draft.manualEndPrice)>0)draft.auto.manualEndPrice=Number(draft.manualEndPrice);else delete draft.auto.manualEndPrice;}
    else{delete draft.auto.endLine;delete draft.auto.manualEndPrice;}
    draft.autoDirty=true;$("futurePlanError").textContent="";updateAutoPreview();
  };
  $$("#futureAutoPeriod, #futureAutoEnd, #futureAutoEndPeriod, #futureAutoContracts").forEach(input=>input.oninput=readAuto);
  $("futureAutoEndUnit").onchange=e=>{
    const ma=!!e.target.value;draft.endMode=ma?"ma":"price";
    $("futureAutoEnd").hidden=ma;$("futureAutoEnd").disabled=ma;
    $("futureAutoEndPeriod").hidden=!ma;$("futureAutoEndPeriod").disabled=!ma;
    $("futureAutoEndPrice").hidden=!ma;$("futureAutoEndLabel").textContent=ma?"종료가격":"종료가격 (원)";readAuto();
  };
  $("futureAutoStartUnit").onchange=readAuto;$$("[data-future-auto-unit]").forEach(input=>{input.onchange=readAuto;});
  draft.auto.units=futureAutoUnitSelection($$("[data-future-auto-unit]"),movingLineUnit(draft.auto.startLine));
  $("futurePlanMode").onchange=e=>{
    draft.autoEnabled=e.target.value==="auto";
    if(!draft.autoEnabled&&draft.restart){draft.restart=false;renderFuturePlanDialog();return;}
    $("futureAutoFields").classList.toggle("hidden",!draft.autoEnabled);$("futureManualFields").classList.toggle("hidden",draft.autoEnabled);$("futurePlanError").textContent="";updateAutoPreview();
  };
  if(futureBuyRestartEnabled&&$("futurePlanRestart"))$("futurePlanRestart").onclick=()=>{
    if(!draft.autoEnabled||legacy)return;
    draft.restart=true;renderFuturePlanDialog();$("futureAutoPeriod").focus();
  };
  updateAutoPreview();
  const updatePreview=()=>{
    $("futurePlanCount").textContent=`총 ${draft.levels.reduce((n,l)=>n+Number(l.contracts||0),0)}계약`;
    $$("[data-future-plan-preview]").forEach(el=>{const i=Number(el.dataset.futurePlanPreview),l=draft.levels[i],prices=futureLineName(l)?futureBuyPrices(draft.levels,i):[Number(l.price)];el.textContent=Number(l.contracts)>0&&Number(l.price)>0?prices.map((p,j)=>`${j+1}차 ${fmtPrice(p)}원`).join(" · "):!l.price&&futureLineName(l)?futureUnavailableLine(futureDecisionEntry(futurePlanEditPrices()),futureLineName(l)):"";});
  };
  updatePreview();
  $("futurePlanUnit").onchange=e=>{draft.unit=e.target.value;$$("[data-future-plan-unit]").forEach(row=>row.classList.toggle("hidden",row.dataset.futurePlanUnit!==draft.unit));};
  $$("[data-future-plan-price], [data-future-plan-qty]").forEach(input=>input.oninput=()=>{const isPrice=input.dataset.futurePlanPrice!=null,index=Number(isPrice?input.dataset.futurePlanPrice:input.dataset.futurePlanQty);if(isPrice&&!moneyInputValidate(input))return;if(isPrice)draft.confirmedPrices.add(index);draft.levels[index][isPrice?"price":"contracts"]=isPrice?(moneyInputNumber(input.value)??0):Number(input.value);updatePreview();});
  const activeInputs=()=>[...$("futurePlanForm").querySelectorAll(draft.autoEnabled?"#futureAutoFields input":"[data-future-plan-price], [data-future-plan-qty]")].filter(el=>!el.disabled&&!el.hidden&&!el.closest(".hidden, [hidden]"));
  activeInputs().filter(el=>el.hasAttribute("data-money")).forEach(el=>moneyInputValidate(el));
  const close=()=>dialog.close();$("closeFuturePlan").onclick=close;$("cancelFuturePlan").onclick=close;
  dialog.onclose=()=>{if(futurePlanDraft===draft&&!dialog.open)futurePlanDraft=null;};
  $("futurePlanForm").onsubmit=e=>{
    e.preventDefault();
    if(draft.saving)return;
    const inputs=activeInputs(),invalid=inputs.find(el=>(el.hasAttribute("data-money")&&!moneyInputValidate(el))||!el.checkValidity());
    if(invalid){
      const unit=invalid.closest("[data-future-plan-unit]")?.dataset.futurePlanUnit;
      if(unit!=null){$("futurePlanUnit").value=unit;$("futurePlanUnit").dispatchEvent(new Event("change"));}
      invalid.reportValidity();return;
    }
    const body=$("futurePlanBody"),submit=$("submitFuturePlan"),config=JSON.parse(JSON.stringify(draft.auto)),preview=draft.restartPreview;
    const isCurrent=()=>futurePlanDraft===draft&&dialog.open;
    const locked=typeof withPlannerStorage==="function";
    const edit=()=>{
      if(locked){
        if(!isCurrent())return false;
        checkPlannerStorage();absorbPlanner();
      }
      if(draft.scope!==futurePlanEditScope())return "연결 설정이 바뀌었습니다. 창을 닫고 다시 열어 주세요.";
      const latest=state.futures,next=JSON.parse(JSON.stringify(latest));
      if(latest.buyPlanEpoch!==draft.baseEpoch)return "달러선물 계획을 새로 시작한 기록이 있습니다. 창을 닫고 다시 확인해 주세요.";
      if(futurePlanConfigKey(latest.buyPlan)!==draft.basePlan||!applyFuturePlanEdits(next,draft.base,draft.levels,[],[...draft.confirmedPrices]))
        return "완료한 계약 수와 중복 기준선을 확인하세요. 기록이 갱신됐다면 창을 다시 열어 주세요.";
      for(const [name,v] of draft.quotedLevels){
        if(next.levels.some((l,i)=>!draft.confirmedPrices.has(i)&&futureLineName(l)===name&&Number(l.price)===v)){(next.auto||={})[name]=v;}
      }
      if(draft.autoEnabled&&(!latest.buyPlan||draft.autoDirty||draft.confirmedPrices.size||futureSignalView(latest,futurePlanEditPrices(),"levels")!==latest||JSON.stringify(draft.levels)!==JSON.stringify(draft.base))){
        const prices=futurePlanEditPrices(),entry=futuresEntry(prices,latest),rawSource=futureAutoSource(next,config,entry,prices?.updatedAt,prices),source=futureSignalView(rawSource,prices,"levels"),plan=futureAutoBuyPlan(source);
        if(plan.error||plan.startPrice>plan.config.endPrice)return futureEndLineShort(entry,source.buyPlan,prices)?.long||plan.error||"종료가격은 시작 기준가 이상으로 입력하세요.";
        if(source.levels.length+(source.levels.some(l=>l.planEnd)?0:1)>80)return "종료가를 포함해 기준선은 80개까지 설정할 수 있습니다.";
        applyFutureAutoBuyPlan(source);
        if(source!==rawSource){
          if(!confirm("표식 없는 옛 기준가 대신 미리보기의 현물 기준을 적용할까요? 직접 입력값은 기준가를 다시 입력해 확인할 수 있습니다."))return false;
          keepFutureUnpricedOriginal(source,rawSource);
        }
        next.levels=source.levels;next.buyPlan=source.buyPlan;if(source.auto)next.auto=source.auto;
      }
      if(!draft.autoEnabled)delete next.buyPlan;
      if(locked)return savePlannerNow({...state,futures:next});
      latest.levels=next.levels;if(next.auto)latest.auto=next.auto;if(next.buyPlan)latest.buyPlan=next.buyPlan;else delete latest.buyPlan;
      save(undefined,"futures");return true;
    };
    draft.saving=true;body.inert=true;submit.disabled=true;
    const report=result=>{
      draft.saving=false;body.inert=false;submit.disabled=false;
      if(locked&&!isCurrent())return;
      if(result===true){dialog.close();renderFutures();return;}
      if(draft.restart)updateAutoPreview();
      $("futurePlanError").textContent=result||"계획을 저장하지 못했습니다. 이전 계획을 유지합니다.";
    };
    const reportFailure=error=>report(typeof plannerTradeStorage==="object"&&plannerTradeStorage?.isDeferred(error)
      ?"다른 탭의 저장을 기다리는 시간이 초과되었거나 동기화 결과를 확인하지 못했습니다. 기록을 확인한 뒤 다시 저장해 주세요.":false);
    try{
      const result=draft.restart?commitFutureBuyRestart(draft,config,preview,()=>isCurrent()&&draft.restart&&draft.autoEnabled):locked?saveFutureBuyPlanWhenReady(edit):edit();
      if(result?.then)result.then(report,reportFailure);else report(result);
    }catch(error){reportFailure(error);}
  };
  $("addLevel").onclick=()=>{
    const error=$("futurePlanError");error.textContent="";
    if(draft.levels.length>=80){error.textContent="매수 기준선은 80개까지 설정할 수 있습니다.";return;}
    const unit=$("newLevelUnit").value,days=unit?Number($("newLevelPeriod").value):0,name=unit?movingLineName(`${days}${unit}`):"";
    if(unit&&(!Number.isInteger(days)||!name)){error.textContent="이동평균 기간을 1~400 사이 정수로 입력하세요.";return;}
    if(name&&draft.levels.some(l=>futureLineName(l)===name)){error.textContent=`${movingLineText(name)}은 이미 있습니다.`;return;}
    const level={days,unit,price:0,confirmed:true,contracts:unit?3:1,tranches:[]};if(!unit)level.label=`추가 매수 ${draft.levels.filter(l=>!futureLineName(l)).length+1}`;
    const q=futureSpotLine(futureDecisionEntry(futurePlanEditPrices()),name);if(q>0){level.price=priceRound(q,2);draft.quotedLevels.set(name,level.price);}
    resizeTranches(level,level.contracts);draft.levels.push(level);draft.unit=unit;renderFuturePlanDialog();
  };
}
