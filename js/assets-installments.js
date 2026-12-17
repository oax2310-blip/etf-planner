// 자산 현황 › 카드 결제·무이자 할부 탭. 공통 도구·render·saveSection은 assets.js, 계산은 assets-calc.js.
// 예시는 화면에서만 사용한다. 조건 입력만 installments에 저장하며 실제 자산·저축 기록은 바꾸지 않는다.
const INSTALLMENT_EXAMPLE = {price:3600000,returnRate:3,years:3,firstMonth:1};
// 편집창 안의 입력 묶음은 메모리에만 둔다. 페이지의 결과 상세만 기기에 기억한다.
const installmentEditorOpenDetails = new Set();
const installmentEditorDetail=key=>["dates","reference","discounts"].includes(key);
const installmentDetailIsOpen=key=>installmentEditorDetail(key)?installmentEditorOpenDetails.has(key):uiFolds.get(`asset.installment.${key}`,false);
function rememberInstallmentDetail(key,open){
  if(!installmentEditorDetail(key))uiFolds.set(`asset.installment.${key}`,open);
  else if(open)installmentEditorOpenDetails.add(key);
  else installmentEditorOpenDetails.delete(key);
}
// 편집창은 열린 동안 DOM을 유지하고, 결과 영역만 갱신해 입력 초점·스크롤을 보존한다.
const installmentSettingsPanelId = "installment-settings-panel";
let installmentSchedule = "m36";
// 저장 결과와 창 닫기 의도는 분리한다. 이전 제출의 결과가 다른 입력이나 다시 연 창을 닫지 않는다.
let installmentWrite=null;
const installmentEditors=new WeakMap();
function installmentSaveLabel(){
  if(typeof assetStore==="object"&&assetStore.installmentInputDraft?.())return "아직 이 기기에 저장되지 않은 입력이 있습니다";
  if(installmentWrite?.pending)return "이 기기에 저장 중…";
  if(typeof assetStore==="object"&&assetStore.installmentUnpersisted?.())
    return installmentWrite?.ok===false?"이 기기에 저장하지 못했습니다":"아직 이 기기에 저장되지 않았습니다";
  return doc.installments?"이 기기에 저장됨":"예시 · 변경하면 자동 저장";
}
function updateInstallmentSaveLabel(){
  const label=el(installmentSettingsPanelId)?.querySelector(".installment-save-state");
  if(label)label.textContent=installmentSaveLabel();
}
function saveInstallmentLocal(){
  const job={pending:true,ok:false};
  installmentWrite=job;updateInstallmentSaveLabel();
  const settle=value=>{
    job.pending=false;job.ok=value===true;
    if(installmentWrite===job)updateInstallmentSaveLabel();
    return job.ok;
  };
  try{
    const result=saveSection("installments");
    job.result=result?.then?Promise.resolve(result).then(settle,()=>settle(false)):settle(result);
  }catch{job.result=settle(false);}
  return job.result;
}
function installmentEditorSession(editor){
  if(!installmentEditors.has(editor)){
    const session={revision:0,cancelIdle:null};
    const invalidate=()=>{session.revision++;session.cancelIdle?.();session.cancelIdle=null;};
    editor.addEventListener("input",()=>{invalidate();updateInstallmentSaveLabel();});
    editor.addEventListener("beforetoggle",e=>{if(e.newState==="closed")invalidate();});
    editor.addEventListener("close",()=>{if(!editor.open)invalidate();});
    installmentEditors.set(editor,session);
  }
  return installmentEditors.get(editor);
}
function finishInstallmentEditor(editor,event){
  const session=installmentEditorSession(editor),revision=++session.revision;
  session.cancelIdle?.();session.cancelIdle=null;
  if(!installmentWrite?.pending&&typeof assetStore==="object"&&assetStore.installmentUnpersisted?.())
    saveInstallmentLocal(); // 직전 실패로 메모리에만 남은 조건도 완료에서 재시도할 수 있다.
  const job=installmentWrite;
  const finish=ok=>{
    if(!editor.open||editor!==el(installmentSettingsPanelId)||session.revision!==revision||job!==installmentWrite)return;
    const store=typeof assetStore==="object"?assetStore:null;
    if(store?.installmentInputDraft?.())return;
    // 이미 기기에 있는 값으로 원복했다면 불필요한 재쓰기의 실패로 창을 막지 않는다.
    if(store?.installmentUnpersisted ? store.installmentUnpersisted() : !ok)return;
    if(typeof pageLeave==="object"&&pageLeave.blockLocalClose?.(event,editor)){
      // 다른 탭의 변경을 합치는 작업도 끝난 뒤, 같은 완료 요청만 다시 확인한다.
      session.cancelIdle=pageLeave.onLocalSavesIdle?.(()=>{
        if(session.revision!==revision)return;
        session.cancelIdle=null;
        finish(ok);
      });
      return;
    }
    editor.close();
  };
  return job?.pending?job.result.then(finish):finish(true);
}
const installmentNumber = v => nf0.format(Math.abs(v)<.5?0:Math.round(v));
const installmentSigned = v => `${Math.abs(v)<.5?"":v>0?"+":"−"}${nf0.format(Math.abs(Math.round(v)))}`;
const installmentPercent = v => v===null?"—":`${new Intl.NumberFormat("ko-KR",{maximumFractionDigits:4}).format(Math.abs(v)<.00005?0:v)}%`;
function downloadInstallments(result){
  const fixed=v=>v===null?"":v.toFixed(2), rows=[["무이자 결제·미래 순자산 비교"],["구매금액 (원)",result.price],["기준 순자산 (원)",result.netAssets??"미입력"],["세후 연 예상 수익률 (%)",result.annualRate],["첫 납부",result.firstMonth?"한 달 뒤":"지금"]];
  if(result.startYm)rows.push(["결제 연월",result.startYm]);
  rows.push([], ["각 할부 종료 시점 비교",...result.plans.slice(1).map(p=>p.name)]);
  for(const [label,get] of [["종료 시점",p=>p.payoff.ym||`${p.endMonth}개월`],["일시불 순자산 (원)",p=>fixed(p.payoff.onceNetAssets)],["할부 순자산 (원)",p=>fixed(p.payoff.netAssets)],["일시불 대비 차이 (원)",p=>fixed(p.payoff.advantage)],["일시불 순자산 대비 (%)",p=>p.payoff.assetRate??""],["구매금액 대비 (%)",p=>p.payoff.purchaseRate],["운용수익 차이 (원)",p=>fixed(p.payoff.holdingDifference)]])rows.push([label,...result.plans.slice(1).map(get)]);
  rows.push([], [`${result.years}년 뒤 비교 (원)`,...result.plans.map(p=>p.name)]);
  for(const [label,get] of [["매월 납부액",p=>p.monthly],["마지막 납부액",p=>p.lastPayment],...(result.plans.some(p=>p.discount)?[["선택 할인",p=>p.discount]]:[]),...(result.plans.some(p=>p.fee)?[["이전 비용",p=>p.fee]]:[]),["보유자금 수익",p=>p.holdingReturn],["총 이득",p=>p.totalBenefit],["일시불 대비",p=>p.advantage]])rows.push([label,...result.plans.map(p=>fixed(get(p)))]);
  rows.push([], ["같은 시점의 일시불 대비 차이 (원)",...result.plans.map(p=>p.name)]);
  for(const years of [3,5,10])rows.push([`${years}년 뒤`,...result.plans.map(p=>fixed(p.rows[years*12].advantage))]);
  for(const p of result.plans){
    rows.push([], [p.name,"경과 개월",...(result.startYm?["연월"]:[]),"납부액 (원)","미납 원금·부채 (원)","운용 가능 잔액 (원)","누적 운용수익 (원)","일시불 순자산 (원)","이 방식 순자산 (원)","일시불 대비 차이 (원)"]);
    p.rows.slice(0,p.endMonth+1).forEach(r=>rows.push([p.name,r.month,...(result.startYm?[r.ym]:[]),r.payment,r.remaining,fixed(Math.max(0,r.balance)),fixed(r.earned),fixed(result.plans[0].rows[r.month].netAssets),fixed(r.netAssets),fixed(r.advantage)]));
  }
  rows.push([], ["계산 가정","구매대금은 기준 순자산에 이미 포함. 구매대금 잔액만 월복리 운용하고 수익 반영 후 납부. 미납 원금은 부채 차감. 실제 자산·저축 기록은 변경하지 않음."]);
  const csv="\ufeff"+rows.map(row=>row.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(",")).join("\r\n"), blob=new Blob([csv],{type:"text/csv;charset=utf-8"}), a=document.createElement("a");
  a.href=URL.createObjectURL(blob);a.download="무이자-결제비교.csv";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function renderInstallments(){
  const settings=doc.installments||INSTALLMENT_EXAMPLE, terms=installmentTerms(settings), reference=installmentAssetReference(doc), result=calculateInstallments(settings,reference.amount), view=el("installmentsView");
  const activeEditor=el(installmentSettingsPanelId), keepEditor=activeEditor?.open===true;
  const field=(key,label,unit,method="",hint="")=>{
    const source=method?settings.methods?.[method]||{}:settings, money=unit==="원", attrs=money?(key==="netAssets"?signedMoneyAttrs:moneyAttrs):key==="months"?`type="number" inputmode="numeric" min="1" max="${INSTALLMENT_MAX_MONTHS}" step="1" required list="installmentMonths"`:key==="returnRate"?signedNumAttrs:'type="number" inputmode="decimal" min="0" max="100" step="any"'; // 기준 순자산·예상 수익률은 음수 가능('-' 키 있는 numeric)
    const value=source[key]??(key==="months"?INSTALLMENT_TERMS.find(t=>t.id===method).months:key==="discountRate"||key==="discountCap"?0:""), hintId=`installment-${method||"common"}-${key}-hint`, disabled=method&&(key==="discountRate"||key==="discountCap")&&source.discountEnabled!==true;
    return `<label class="field"><span>${label}</span><span class="unit-input"><input data-installment="${key}"${method?` data-method="${method}"`:""} ${attrs} value="${money?moneyText(value):escA(value)}"${key==="price"?' required':""}${disabled?" disabled":""}${key==="netAssets"?` placeholder="${reference.amount===null?"직접 입력":installmentNumber(reference.amount)}"`:""}${hint?` aria-describedby="${hintId}"`:""}><em>${unit}</em></span>${hint?`<small class="field-hint" id="${hintId}">${hint}</small>`:""}</label>`;
  };
  const details=(key,title,content,inset=false,extra="")=>`<details class="installment-details ${inset?"installment-input-details":"card"}${extra?` ${extra}`:""}" id="installment-${key}-panel" data-installment-details="${key}"${installmentDetailIsOpen(key)?" open":""}><summary>${title}</summary>${content}</details>`;
  const compactAmount=v=>v!==0&&v%10000===0?`${installmentNumber(v/10000)}<em>만원</em>`:`${installmentNumber(v)}<em>원</em>`;
  // 할인 설정은 일시불만 표시한다. 이전 무이자 할인·비용 기록은 계산·저장 원본에 그대로 유지한다.
  const once=settings.methods?.once||{}, discountEnabled=once.discountEnabled===true;
  const discountForm=`<section class="installment-method"><div class="installment-method-head"><h3>일시불</h3><label class="check installment-discount"><input type="checkbox" data-installment="discountEnabled" data-method="once"${discountEnabled?" checked":""}>할인 적용</label></div>${field("discountRate","카드 청구할인율","%","once")}${field("discountCap","할인한도","원","once")}</section>`;
  const legacyCosts=terms.filter(p=>Number(settings.methods?.[p.id]?.fee)>0).map(p=>`<p class="hint installment-legacy">${p.name} · 이전 기록의 비용 ${installmentNumber(settings.methods[p.id].fee)}원 반영<button class="text-link" type="button" data-clear-installment-legacy="${p.id}">이전 비용 지우기</button></p>`).join("");
  let future="", summary="", comparison="", longTerm="", schedule="", overview="", abComparison="";
  if(result){
    const futurePlan=result.plans.find(p=>p.id===installmentSchedule&&p.id!=="once")||result.plans[2], payoff=futurePlan.payoff;
    const assetValue=v=>v===null?"기준 순자산 필요":`${installmentNumber(v)}<em>원</em>`;
    future=`<section class="card panel installment-future" aria-live="polite"><div class="installment-future-head"><div><span class="installment-label">같은 구매 · 할부 종료 시점</span><h2>미래 순자산 비교</h2></div><label class="field"><span>비교할 무이자 기간</span><select id="installmentFutureMethod">${result.plans.slice(1).map(p=>`<option value="${p.id}"${p===futurePlan?" selected":""}>${p.name}</option>`).join("")}</select></label></div><p class="hint installment-payoff-time">${payoff.ym||`${payoff.month}개월 뒤`} · 마지막 납부 후</p><div class="installment-assets"><div><span>일시불 결제</span><strong>${assetValue(payoff.onceNetAssets)}</strong></div><div><span>${futurePlan.name}</span><strong>${assetValue(payoff.netAssets)}</strong></div></div><div class="installment-asset-difference"><span>일시불 대비 순자산 차이</span><strong class="${payoff.advantage<-.5?"neg":"installment-positive"}">${installmentSigned(payoff.advantage)}<em>원</em></strong><p>일시불 순자산 대비 <b>${installmentPercent(payoff.assetRate)}</b> · 구매금액 대비 ${installmentPercent(payoff.purchaseRate)}</p></div><p class="hint installment-future-note">납부 연기로 생긴 운용수익 차이 <b>${installmentSigned(payoff.holdingDifference)}원</b>${payoff.discountDifference?` · 할인 차이 ${installmentSigned(payoff.discountDifference)}원`:""}${payoff.costDifference?` · 이전 비용 차이 ${installmentSigned(payoff.costDifference)}원`:""}. ${payoff.assetRate===null?"일시불 순자산이 없거나 0원 이하이면 순자산 대비 비율은 표시하지 않습니다.":"미납 원금은 부채로 차감했습니다."}</p></section>`;
    const best=result.best, other=result.plans.filter(p=>p!==best).sort((a,b)=>b.totalBenefit-a.totalBenefit)[0], against=result.winners.length>1?result.plans.find(p=>!result.winners.includes(p)):best.id==="once"?other:result.plans[0];
    const gap=against?best.totalBenefit-against.totalBenefit:0, winning=p=>result.winners.includes(p)&&!result.tied;
    const title=result.tied?"세 방식의 예상 차이가 같아요":result.winners.length>1?`${result.winners.map(p=>p.name).join(" · ")}의 예상 차이가 같아요`:`${best.name}의 예상 차이가 가장 커요`;
    summary=`<section class="card installment-result"><div><span class="installment-label">가정 기준 비교 · ${result.years}년 뒤</span><h2>${title}</h2><p>${result.tied?"같은 시점의 자금 보유 수익과 선택 조건을 비교했습니다.":`${against.name}보다 <strong>${installmentSigned(gap)}원</strong> 예상 차이`}</p></div><span class="installment-result-note">세후 연 ${pc(result.annualRate)} 가정</span></section>`;
    const tableRow=(label,get,kind="")=>`<tr class="${kind}"><th scope="row">${label}</th>${result.plans.map(p=>{const v=get(p);return `<td class="${winning(p)?"installment-best ":""}${typeof v==="number"&&v<-.5?"neg":""}">${typeof v==="number"?installmentNumber(v):v}</td>`;}).join("")}</tr>`;
    comparison=`<div class="section-heading"><h2>결제 방식 비교</h2><span>금액: 원 · ${result.years}년 뒤 기준</span></div><section class="card table-scroll"><table class="data-table installment-table"><caption class="installment-caption">같은 시점의 결제 방식별 보유자금 수익</caption><thead><tr><th scope="col">비교 항목</th>${result.plans.map(p=>`<th scope="col"${winning(p)?' class="installment-best"':""}>${p.id==="once"?"일시불":`${p.months}개월`}<small>${winning(p)?result.winners.length>1?"공동 최대":"예상 차이 최대":p.id==="once"?"비교 기준":"무이자"}</small></th>`).join("")}</tr></thead><tbody>${tableRow("월 납부액",p=>`${installmentNumber(p.monthly)}${p.lastPayment!==p.monthly?`<small>마지막 ${installmentNumber(p.lastPayment)}</small>`:""}`)}${result.plans.some(p=>settings.methods?.[p.id]?.discountEnabled===true)?tableRow("선택 할인",p=>p.discount):""}${tableRow("보유 수익",p=>p.holdingReturn)}${tableRow("총 이득",p=>p.totalBenefit,"installment-total")}${tableRow("일시불 대비",p=>p.id==="once"?"기준":`<b class="${p.advantage<-.5?"neg":p.advantage>.5?"installment-positive":""}">${installmentSigned(p.advantage)}</b>`,"installment-difference")}</tbody></table></section><p class="hint installment-explain">총 이득 = 보유 수익${result.plans.some(p=>p.discount)?" + 선택 할인":""}${result.plans.some(p=>p.fee)?" − 이전 비용":""}. 아직 낼 원금은 제외합니다.</p>${result.plans.some(p=>p.minBalance<-.5)?'<p class="warning">구매대금 잔액으로 납부금이 부족해집니다. 부족액은 외부 자금 지출로 반영하며 대출이자는 가정하지 않습니다.</p>':""}`;
    longTerm=`<div class="section-heading"><h2>시간이 지나면 얼마나 차이 날까?</h2><span>일시불 대비 차이 · 원</span></div><section class="card table-scroll"><table class="data-table installment-table"><thead><tr><th scope="col">비교 시점</th>${result.plans.map(p=>`<th scope="col">${p.id==="once"?"일시불":`${p.months}개월`}</th>`).join("")}</tr></thead><tbody>${[3,5,10].map(year=>`<tr${year===result.years?' class="active"':""}><th scope="row">${year}년 뒤</th>${result.plans.map(p=>{const delta=p.rows[year*12].advantage;return `<td${delta<-.5?' class="neg"':""}>${p.id==="once"?"기준":installmentSigned(delta)}</td>`;}).join("")}</tr>`).join("")}</tbody></table></section><p class="hint installment-explain">할부가 끝나면 남은 이득만 같은 수익률로 운용합니다. 새로운 저축·구매는 더하지 않습니다.</p>`;
    const selected=result.plans.find(p=>p.id===installmentSchedule)||result.plans[2];
    schedule=`<div class="installment-schedule-controls"><label class="field"><span>납부표 선택</span><select id="installmentSchedule">${result.plans.map(p=>`<option value="${p.id}"${p===selected?" selected":""}>${p.name}</option>`).join("")}</select></label><p class="hint">월말 수익 반영 후 납부합니다. 순자산에는 미납 원금을 부채로 차감하며, 잔액이 부족하면 운용 가능 자금은 0원입니다.</p></div><div class="table-scroll"><table class="data-table installment-month-table"><thead><tr><th>시점</th><th>납부액</th><th>미납 원금·부채</th><th>운용 가능 자금</th><th>누적 운용수익</th><th>일시불 순자산</th><th>선택 방식 순자산</th><th>일시불 대비 차이</th></tr></thead><tbody>${selected.rows.slice(0,selected.endMonth+1).map(r=>`<tr><th scope="row">${r.ym?`${r.ym}<small>${r.month?`${r.month}개월`:"시작"}</small>`:r.month?`${r.month}개월`:"시작"}</th><td>${installmentNumber(r.payment)}</td><td>${installmentNumber(r.remaining)}</td><td>${installmentNumber(Math.max(0,r.balance))}</td><td>${installmentSigned(r.earned)}</td><td>${r.netAssets===null?"—":installmentNumber(result.plans[0].rows[r.month].netAssets)}</td><td>${r.netAssets===null?"—":installmentNumber(r.netAssets)}</td><td class="${r.advantage<-.5?"neg":""}">${installmentSigned(r.advantage)}</td></tr>`).join("")}</tbody></table></div>`;
    const firstPayment=result.firstMonth?"한 달 뒤":"지금", baseline=result.plans[0];
    const discountNote=discountEnabled?`일시불 할인 ${installmentNumber(baseline.discount)}원`:"일시불 할인 없음";
    const comparisonStatus=result.tied?"현재 가정에서 세 방식의 예상 차이가 같습니다.":`${result.winners.map(p=>p.id==="once"?"일시불":`비교안 ${p.id==="m12"?"A":"B"}`).join(" · ")}의 예상 차이가 가장 큽니다.`;
    overview=`<section class="card installment-overview" aria-label="현재 비교 조건"><div class="installment-overview-metrics"><div><span>구매금액</span><strong>${compactAmount(result.price)}</strong></div><div><span>세후 연 예상 수익률</span><strong>${pc(result.annualRate)}</strong></div></div><button class="btn mini installment-overview-edit" type="button" data-open-installment="settings" aria-controls="installment-settings-panel" aria-haspopup="dialog">조건 수정</button></section>`;
    abComparison=`<section class="installment-ab-comparison" aria-labelledby="installment-comparison-title"><div class="installment-compare-head"><h2 id="installment-comparison-title">결제 방법 비교</h2><span>가정 기준 예상값</span></div><div class="installment-years" role="group" aria-label="장기 비교 시점">${[3,5,10].map(y=>`<button type="button" data-installment-years="${y}" aria-pressed="${y===result.years}">${y}년 뒤</button>`).join("")}</div><div aria-live="polite" aria-atomic="true"><div class="installment-plan-grid">${result.plans.slice(1).map((p,index)=>{
      const payoffTime=p.payoff.ym||(p.payoff.month?`${p.payoff.month}개월 뒤`:"지금"), signClass=v=>v<-.5?"neg":v>.5?"installment-positive":"";
      return `<article class="card installment-plan-card${winning(p)?" is-best":""}" aria-labelledby="installment-plan-${p.id}"><span class="installment-plan-label">비교안 ${index?"B":"A"}</span><h3 class="installment-plan-title" id="installment-plan-${p.id}">${p.months}<span>개월</span></h3><p class="installment-plan-kind">무이자 할부</p><div class="installment-plan-monthly"><span>월 납부액</span><strong>${compactAmount(p.monthly)}</strong>${p.lastPayment!==p.monthly?`<small class="installment-plan-last">마지막 ${installmentNumber(p.lastPayment)}원</small>`:""}</div><div class="installment-plan-advantage"><span>${result.years}년 뒤 일시불 대비</span><strong class="${signClass(p.advantage)}">${installmentSigned(p.advantage)}<em>원</em></strong></div><div class="installment-plan-payoff"><span>${payoffTime} · 납부 종료</span><strong class="${signClass(p.payoff.advantage)}">${installmentSigned(p.payoff.advantage)}<em>원</em></strong></div>${p.fee?`<p class="installment-plan-last">첫 납부에 이전 비용 ${installmentNumber(p.fee)}원 별도</p>`:""}${p.discount?`<p class="installment-plan-last">이전 할인 ${installmentNumber(p.discount)}원 반영</p>`:""}</article>`;
    }).join("")}</div><div class="installment-baseline"><span>일시불 · 비교 기준</span><strong>첫 납부 ${compactAmount(baseline.monthly)}</strong></div><p class="installment-comparison-status">${comparisonStatus}</p></div><div class="installment-quick-notes"><p>첫 납부 ${firstPayment} · ${discountNote}${baseline.fee?` · 이전 비용 ${installmentNumber(baseline.fee)}원 별도`:""}</p><p>가정 수익률은 남은 구매대금에만 적용합니다.</p></div>${result.plans.some(p=>p.minBalance<-.5)?'<p class="warning">구매대금 잔액만으로 납부금이 부족해집니다. 부족액은 외부 자금 지출로 반영하며 대출이자는 가정하지 않습니다.</p>':""}<div class="installment-main-actions"><button class="btn primary" type="button" data-open-installment="schedule" aria-controls="installment-schedule-panel" aria-expanded="${installmentDetailIsOpen("schedule")}">월별 상세 보기 <span aria-hidden="true">→</span></button><button class="btn" id="downloadInstallments" type="button" aria-label="결제 비교표 CSV 다운로드">비교표 CSV</button></div></section>`;
  }
  const referenceNote=reference.amount===null?"저축계획에 실제 자산 기록이 없습니다. 기준 순자산을 입력하면 예상 순자산도 표시합니다.":`${reference.ym} 마지막 실제 기록을 참조합니다. 필요하면 시뮬레이션용 금액을 직접 조정해 주세요.`;
  const dateStatus=settings.startYm?escA(settings.startYm):"날짜 없이 계산 중";
  const referenceStatus=settings.netAssets!==undefined&&settings.netAssets!==null&&settings.netAssets!==""?"직접 입력":reference.amount===null?"미입력":"저축계획 참조";
  const firstPaymentField=`<label class="field installment-first-payment"><span>첫 납부 시점</span><select data-installment="firstMonth"><option value="1"${settings.firstMonth!==0?" selected":""}>한 달 뒤</option><option value="0"${settings.firstMonth===0?" selected":""}>지금</option></select><small class="field-hint">일시불과 두 할부에 공통 적용</small></label>`;
  const discountStatus=discountEnabled?`일시불 ${pc(finite(once.discountRate)||0)} · 한도 ${installmentNumber(finite(once.discountCap)||0)}원`:"할인 없음";
  const settingsForm=`<div class="installment-inputs"><div class="installment-input-body">${field("price","구매금액","원")}<div class="installment-term-grid">${field("months","비교안 A · 무이자 기간","개월","m12","1~120개월 직접 입력")}${field("months","비교안 B · 무이자 기간","개월","m36","1~120개월 직접 입력")}</div><div class="installment-input-grid">${field("returnRate","세후 연 예상 수익률","%","","−100~100% 직접 입력")}<label class="field"><span>장기 비교 시점</span><select data-installment="years">${[3,5,10].map(y=>`<option value="${y}"${(settings.years||3)===y?" selected":""}>${y}년 뒤</option>`).join("")}</select></label></div>${firstPaymentField}<datalist id="installmentMonths">${[3,6,12,18,24,36,48].map(m=>`<option value="${m}"></option>`).join("")}</datalist><p class="hint installment-budget">가정 수익률은 남은 구매대금에만 적용합니다.</p></div>${details("dates",`<strong>결제 연월 · 선택</strong><span>${dateStatus}</span>`,`<div class="installment-date-input"><label class="field"><span>결제 연월</span><input type="month" data-installment="startYm" min="0001-01" max="9989-12" value="${escA(settings.startYm??"")}" aria-describedby="installment-date-hint"><small class="field-hint" id="installment-date-hint">선택사항 · 비워 두어도 계산 가능하며, 입력하면 납부표에 연월을 표시합니다.</small></label></div>`,true)}${details("reference",`<strong>순자산 참조</strong><span>${referenceStatus}</span>`,`<div class="installment-reference-grid"><div class="installment-reference"><span>저축계획 순자산 참조</span><strong>${reference.amount===null?"참조할 수 없음":`${installmentNumber(reference.amount)}원`}</strong><small>${referenceNote}</small></div>${field("netAssets","기준 순자산 · 선택","원","","비워 두면 저축계획 기록 사용 · 시뮬레이션에만 저장")}</div>`,true)}${details("discounts",`<strong>할인 조건 · 선택</strong><span>${discountStatus}</span>`,`${discountForm}<p class="hint installment-detail-note">일시불 할인액은 구매금액 × 카드 청구할인율이며, 할인한도까지만 적용합니다. 한도가 0원이면 할인되지 않습니다.</p><div class="installment-legacy-list">${legacyCosts}</div>`,true)}</div>`;
  const editorMarkup=`<dialog id="installment-settings-panel" class="installment-settings" aria-labelledby="installment-settings-title"><form method="dialog" class="installment-settings-form" novalidate><div class="installment-settings-head"><h2 id="installment-settings-title">비교 조건 수정</h2><button class="btn ghost installment-settings-close" type="button" data-close-installment-settings aria-label="비교 조건 닫기" autofocus>×</button></div><div class="installment-settings-body">${settingsForm}</div><div data-page-leave-notice></div><div class="installment-settings-foot"><span class="installment-save-state" role="status">${installmentSaveLabel()}</span><button class="btn primary" type="submit" data-done-installment-settings>완료</button></div></form></dialog>`;
  const contentMarkup=`<div class="heading installment-heading"><div><h1>할부 계산${!doc.installments?'<span class="installment-example">예시</span>':""}</h1><p>월 납부액과 예상 차이를 한눈에 확인하세요.</p></div>${!result?'<button class="btn mini installment-overview-edit" type="button" data-open-installment="settings" aria-controls="installment-settings-panel" aria-haspopup="dialog">조건 수정</button>':""}</div>${overview}${abComparison}${!result?'<div class="card empty" role="status">구매금액과 유효한 계산 조건을 입력하면 결과가 표시됩니다.</div>':""}${result?details("future",'<strong>할부 종료 시 순자산 비교</strong><span>같은 시점의 순자산 차이</span>',future):""}${result?details("amounts",'<strong>상세 금액 비교</strong><span>월 납부액·수익·할인</span>',summary+comparison):""}${result?details("longterm",'<strong>장기 비교 상세</strong><span>3·5·10년 뒤</span>',longTerm):""}${result?details("schedule",'<strong>월별 납부·자산 차이</strong><span>납부액·부채·운용수익·순자산</span>',schedule):""}${details("assumptions",'<strong>계산 기준</strong><span>납부 시점과 수익 계산</span>',`<div class="installment-assumptions"><p>구매대금을 처음부터 갖고 있다고 가정합니다. 매월 남은 양수 잔액에 수익을 반영한 뒤 납부하며, 월 수익률은 연 예상 수익률을 월복리로 환산합니다. 선택 할인은 구매 시 원금에서 차감하고, 이전 비용은 첫 납부 때 한 번 반영합니다. 마지막 납부액에는 원 단위 분할의 나머지를 더합니다.</p><p>예상 순자산 = 기준 순자산 − 구매금액 + 보유잔액 − 미납 원금. 구매대금은 기준 순자산에 이미 포함되어 있으므로 다시 더하지 않습니다. 다른 자산은 그대로 두고, 구매한 물건의 자산 가치는 포함하지 않습니다. 수익률 0%이고 할인·비용 차이가 없으면 두 방식의 차이는 0원입니다.</p></div>`)}<p class="footnote installment-footnote">시뮬레이션 조건만 별도로 저장합니다. 계산 결과는 실제 자산현황·월별 기록·저축계획에 반영하지 않습니다.</p>`;
  if(keepEditor){
    el("installment-content").innerHTML=contentMarkup;
    activeEditor.querySelectorAll("[data-installment]").forEach(x=>{
      if(x===document.activeElement)return;
      const key=x.dataset.installment, method=x.dataset.method, source=method?settings.methods?.[method]||{}:settings;
      const value=source[key]??(key==="months"?INSTALLMENT_TERMS.find(t=>t.id===method).months:key==="years"?3:key==="firstMonth"?1:key==="discountRate"||key==="discountCap"?0:"");
      if(x.type==="checkbox")x.checked=source[key]===true;
      else x.value=x.hasAttribute("data-money")?moneyInputText(value):String(value);
      if(method&&(key==="discountRate"||key==="discountCap"))x.disabled=source.discountEnabled!==true;
    });
    for(const [key,status] of [["dates",dateStatus],["reference",referenceStatus],["discounts",discountStatus]])activeEditor.querySelector(`[data-installment-details="${key}"]>summary>span`).textContent=status;
    activeEditor.querySelector(".installment-legacy-list").innerHTML=legacyCosts;
    updateInstallmentSaveLabel();
  }else view.innerHTML=`<div id="installment-content">${contentMarkup}</div>${editorMarkup}`;
  const editor=el(installmentSettingsPanelId);
  installmentEditorSession(editor);
  editor.onclose=()=>el("installmentsView").querySelector('[data-open-installment="settings"]')?.focus({preventScroll:true});
  editor.onclick=e=>{
    if(e.target!==editor)return;
    const r=editor.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)editor.close();
  };
  all("[data-close-installment-settings]").forEach(b=>b.onclick=()=>editor.close());
  const editorForm=editor.querySelector("form");
  editorForm.onsubmit=e=>{
    e.preventDefault();
    const invalid=[...editor.querySelectorAll("[data-installment]")].find(x=>!x.disabled&&x.oninput&&!x.oninput());
    if(invalid){let d=invalid.closest("details");while(d){d.open=true;d=d.parentElement.closest("details");}invalid.reportValidity();return;}
    const active=document.activeElement;
    if(active?.matches("[data-installment]")&&editor.contains(active))active.onchange();
    return finishInstallmentEditor(editor,e);
  };
  all("[data-installment-details]").forEach(d=>bindAssetDetailFold(d,open=>{
    rememberInstallmentDetail(d.dataset.installmentDetails,open);
    all("[data-open-installment]").forEach(b=>{if(b.dataset.openInstallment===d.dataset.installmentDetails)b.setAttribute("aria-expanded",String(open));});
  }));
  all("[data-open-installment]").forEach(b=>b.onclick=()=>{
    const panel=el(`installment-${b.dataset.openInstallment}-panel`);if(!panel)return;
    if(b.dataset.openInstallment==="settings"){
      renderInstallments();const dialog=el(installmentSettingsPanelId);
      el("installmentsView").querySelector('[data-open-installment="settings"]')?.focus({preventScroll:true});
      dialog.showModal();dialog.querySelector("[data-close-installment-settings]").focus({preventScroll:true});return;
    }
    rememberInstallmentDetail(b.dataset.openInstallment,true);panel.open=true;b.setAttribute("aria-expanded","true");
    panel.scrollIntoView({block:"start",behavior:"auto"});panel.querySelector("summary")?.focus({preventScroll:true});
  });
  all("[data-installment-years]").forEach(b=>b.onclick=()=>{
    const years=Number(b.dataset.installmentYears);if(![3,5,10].includes(years)||result?.years===years)return;
    const next=doc.installments||JSON.parse(JSON.stringify(INSTALLMENT_EXAMPLE));next.years=years;
    doc.installments=next;saveInstallmentLocal();renderInstallments();
    el("installmentsView").querySelector(`[data-installment-years="${years}"]`)?.focus({preventScroll:true});
  });
  all("[data-installment]").forEach(x=>{
    const validate=()=>{
      if(x.type==="checkbox"||x.tagName==="SELECT")return true;
      x.setCustomValidity("");const key=x.dataset.installment;
      if(key==="startYm"){
        if(x.value&&(ymNum(x.value)===null||ymNum(x.value)<12||ymNum(x.value)>ymNum("9989-12")))x.setCustomValidity("유효한 결제 연월을 입력해 주세요.");
        return x.validity.valid;
      }
      const n=numIn(x.value);
      if(key==="months"){
        if(!Number.isSafeInteger(n)||n<1||n>INSTALLMENT_MAX_MONTHS)x.setCustomValidity(`무이자 기간은 1~${INSTALLMENT_MAX_MONTHS}개월의 정수로 입력해 주세요.`);
      }else if(key==="netAssets"){
        if(x.value.trim()&&(!Number.isSafeInteger(n)||Math.abs(n)>1e15))x.setCustomValidity("기준 순자산은 절댓값 1,000조 원 이하의 원 단위 정수로 입력해 주세요.");
      }else if(x.hasAttribute("data-money")){
        if(x.value.trim()&&(!Number.isSafeInteger(n)||n<0||n>1e12||(key==="price"&&n===0)))x.setCustomValidity("금액은 1조 원 이하의 원 단위 정수로 입력해 주세요. 구매금액은 0보다 커야 합니다.");
      }else if(x.value.trim()&&(n===null||n<(key==="returnRate"?-100:0)||n>100))x.setCustomValidity(key==="returnRate"?"−100~100%의 예상 수익률을 입력해 주세요.":"0~100%의 할인율을 입력해 주세요.");
      return x.validity.valid;
    };
    x.oninput=validate;
    x.onchange=()=>{
      if(!validate()){x.reportValidity();return;}
      const before=JSON.stringify(doc.installments||null), next=doc.installments||JSON.parse(JSON.stringify(INSTALLMENT_EXAMPLE)), key=x.dataset.installment;
      let target=next;if(x.dataset.method){next.methods=next.methods||{};target=next.methods[x.dataset.method]=next.methods[x.dataset.method]||{};}
      if(x.type==="checkbox")target[key]=x.checked;else if(key==="startYm"){if(x.value)target[key]=x.value;else delete target[key];}else{const n=numIn(x.value);if(n===null)delete target[key];else target[key]=n;}
      if(doc.installments&&before===JSON.stringify(next))return;
      doc.installments=next;saveInstallmentLocal();renderInstallments();
    };
  });
  all("[data-clear-installment-legacy]").forEach(x=>x.onclick=()=>{
    const method=doc.installments?.methods?.[x.dataset.clearInstallmentLegacy];if(!method)return;
    delete method.fee;saveInstallmentLocal();renderInstallments();
  });
  if(el("downloadInstallments"))el("downloadInstallments").onclick=()=>{if(result)downloadInstallments(result);};
  for(const id of ["installmentSchedule","installmentFutureMethod"])if(el(id))el(id).onchange=e=>{installmentSchedule=e.target.value;renderInstallments();};
}
