// index.html 초기화. 본문 script는 모두 defer라 문서를 다 읽은 뒤 태그 순서대로 실행되고 이 파일이 마지막이다.
// CSP가 인라인 script를 막으므로 index.html 안에 두지 않는다. 순서 기준은 tests/files.test.cjs.
allocLink.initialize(); bindEditTaps(["planMain","rebuyMain","futuresView"]); purchasePlanner.initialize(); splitDialog.initialize(); splitNotices.initialize(); Promise.resolve(startSync()).then(()=>splitNotices.openLocation(),()=>splitNotices.openLocation()); openPlannerLocation(true); save(); initializeAlerts(); initializeAlertHistory(); initializePush();
if(typeof goldEstimate==="object")goldEstimate.initialize({prices:()=>priceData,allocation:()=>assetStore.doc?.allocation,subscribe:fn=>assetStore.subscribe(fn)});

// 조정 시각을 넘긴 채 열린 화면에서도 입력을 건드리지 않고 안내만 갱신한다.
setInterval(refreshFutureMarginHint,30000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)refreshFutureMarginHint();});
if(typeof uiFolds==="object"){
  let foldRedrawPending=false;
  // 복귀 때 입력 중이면 입력을 보존하고, 마지막 입력칸에서 나온 뒤 화면 상태를 반영한다.
  const redrawReturnedFolds=()=>{
    foldRedrawPending=/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
    if(!foldRedrawPending)redrawIdle();
  };
  uiFolds.onReturn(redrawReturnedFolds);
  document.addEventListener("focusout",()=>{
    if(foldRedrawPending)setTimeout(()=>{if(foldRedrawPending)redrawReturnedFolds();},0);
  });
}
