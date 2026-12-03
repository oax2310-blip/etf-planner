// 자산 배분의 편입 표시에서 온 이동(#go?tab=…&id=…). 탭과 선택 종목을 정하고, 그려진 뒤 그 카드로 스크롤하며 잠깐 강조한다.
// 선택은 목록을 직접 누를 때와 같은 화면 상태(selectedPlan·selectedRebuy·분할매수 선택)만 바꾸고 새 저장 필드를 만들지 않는다. 주소 형식은 member-link.js.
const memberGo = (()=>{
let pending=null, frame=0, waitingLoad=false;
function select(t){
  if(t.tab==="plans"||t.tab==="rebuy"){
    const record=memberLink.cardTarget(state,t.tab,t.id);
    if(!record)return false;
    if(t.tab==="plans"){
      if(typeof selectPlanCard==="function")selectPlanCard(record);
      else state.selectedPlan=record.id;
    }else selectRebuyCard(record);
    return true;
  }
  const it=memberLink.buyTarget(assetStore.doc.allocation,t.id);
  if(!it)return false;
  if(typeof purchasePlanner.selectRecord==="function")purchasePlanner.selectRecord(it);
  else purchasePlanner.select(it.id);
  return true;
}
// 해시가 이동 주소면 true. 계좌가 확인되지 않으면 주소를 소비하고 기존 탭을 새로 방문하지 않는다.
function open(initial=false){
  const t=memberLink.parse(location.hash);if(!t)return false;
  pending=select(t)?t:null;
  if(!pending){
    if(initial){
      openTab(state.tab,false);
      if(typeof holdAlertCardVisits==="function")holdAlertCardVisits();
      render();
    }
    history.replaceState(null,"",`#${state.tab}`);
    return true;
  }
  openTab(t.tab);return true;
}
function nodeOf(t){
  if(t.tab==="plans"||t.tab==="rebuy"){
    const record=memberLink.cardTarget(state,t.tab,t.id);
    if(!record)return;
    if(t.tab==="plans"&&(typeof selected==="function"?record===selected():record.id===state.selectedPlan)){
      const i=state.plans.indexOf(record);
      return [...$$("[data-plan]")].find(x=>x.dataset.planIndex!==undefined?Number(x.dataset.planIndex)===i:x.dataset.plan===record.id);
    }
    if(t.tab==="rebuy"&&record===rebuyPick())return [...$$("[data-rebuy]")].find(x=>rebuyItems(state)[Number(x.dataset.rebuy)]===record);
    return;
  }
  const it=memberLink.buyTarget(assetStore.doc.allocation,t.id);
  if(!it)return;
  if(typeof purchasePlanner.picked==="function"&&purchasePlanner.picked()!==it)return;
  return [...$$("[data-purchase-select]")].find(x=>x.dataset.purchaseSelect===it.id);
}
// 화면 렌더링 뒤마다 부른다. 페이지 로딩·폰트가 끝나 위치가 정해진 다음에 한 번만 이동한다.
function schedule(){
  if(!pending||document.hidden)return;
  if(document.readyState!=="complete"){if(!waitingLoad){waitingLoad=true;addEventListener("load",()=>{waitingLoad=false;schedule();},{once:true});}return;}
  if(document.fonts?.status==="loading"){const t=pending;document.fonts.ready.then(()=>{if(pending===t)schedule();});return;}
  if(frame)cancelAnimationFrame(frame);
  frame=requestAnimationFrame(()=>{
    frame=0;const t=pending;if(!t||document.hidden||state.tab!==t.tab)return;
    const node=nodeOf(t);pending=null;history.replaceState(null,"",`#${state.tab}`);if(!node?.isConnected)return;
    scrollBelowTop(node);node.focus({preventScroll:true});flashTarget(node);
  });
}
return {open,schedule};
})();
