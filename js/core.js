// 공통 상수·입력 도우미·state·탭. 저장은 sync.js, 이동평균 단계는 ma-ladder.js, 기능 화면은 각 모듈.
const STORAGE_KEY = "etf-exit-planner-standalone-v1";
const contractSize = FUTURE_CONTRACT_SIZE;
const won = new Intl.NumberFormat("ko-KR", {maximumFractionDigits:0});
const decimal = new Intl.NumberFormat("ko-KR", {maximumFractionDigits:1});
const usd = new Intl.NumberFormat("en-US", {minimumFractionDigits:2, maximumFractionDigits:2});
const $ = id => document.getElementById(id), $$ = sel => document.querySelectorAll(sel);
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[ch]));
const money = value => `${won.format(Math.round(value || 0))}원`;
const priceText = (value, currency) => currency === "USD" ? `$${usd.format(value)}` : money(value);
const memoCount = text => `${String(text||"").length.toLocaleString("ko-KR")} / 4,000자`;
const fxText = value => `≈ ₩${won.format(Math.round(value || 0))}`;
const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>'; // 수정 연필 아이콘(분할매도·재매수)
const shown = v => Number.isFinite(Number(v)) ? String(Math.round(Number(v)*1e4)/1e4) : "";
// 입력칸 공통 처리: 값이 바뀌면 set(입력값, 칸)을 부르고 저장한 뒤 redraw로 다시 그린다.
// set이 false를 돌려주면(잘못된 값) 저장하지 않고 다시 그려 원래 값으로 되돌린다. redraw가 없으면 다시 그리지 않는다.
// 숫자 칸에 숫자가 아닌 글자(예: 4e)가 있으면 브라우저가 값을 빈칸으로 알려 준다. 지운 것으로 잘못 처리하지 않게 거부하고, 저장된 값(그릴 때의 값)을 다시 보여 준다. set이 직접 다시 그려 redraw가 없는 칸도 있어 여기서 되돌린다.
const onEdit = (sel, set, redraw, persist=()=>save()) => $$(sel).forEach(el => el.onchange = () => { if (el.validity?.badInput) el.value = el.defaultValue; else if (set(el.value, el) !== false) persist(); redraw?.(); });
// 분할매도·재매수·달러선물에서 입력 칸을 고치던 중 누른 체크·버튼(분할매수는 purchases.js purchaseAccountAction). 칸에서 초점이 빠지면 저장하면서
// 화면을 다시 그려 누른 버튼이 사라지고, 저장이 끝나기 전의 체결은 거부된다. 그래서 누르는 동안 초점을 두고, 클릭되면 고친 값을 저장한 뒤 새로 그린 같은 버튼을 누른다.
// 고친 값이 받아들여지고 이 기기에 저장된 것이 확인될 때만 누른다: 실패한 저장이 없고, 새 화면의 칸이 입력한 값과 같고, 값이 달라졌으면 성공한 저장이 있어야 한다.
// 입력 검증이 거부한 값(money-input.js inputRefused)은 값 비교보다 먼저 막고, 고칠 수 있게 칸에 그대로 둔 채 이유를 보여 준다.
// 저장에 실패해도 고친 값은 메모리와 화면에 남으므로(백업 안내) 화면 값만으로 판단하지 않는다. start.js가 한 번 연결한다.
function bindEditTaps(roots){
  const inputs="input:not([type=checkbox]):not([type=radio]),textarea,select";
  const keyOf=el=>{const data=Object.entries(el.dataset).filter(([name])=>!name.endsWith("Partial"));return el.id||data.length?JSON.stringify([el.tagName,el.id,data]):null;}; // 부분 체결 표시(data-…-partial)는 저장하면 바뀐다
  const twin=(root,el)=>{const key=keyOf(el),same=key?[...root.querySelectorAll(el.tagName)].filter(other=>keyOf(other)===key):[];return same.length===1?same[0]:null;};
  const number=value=>String(value).trim()===""?NaN:Number(String(value).replace(/,/g,"")); // 빈칸은 0이 아니다
  const same=(a,b)=>a===b||number(a)===number(b);
  const cleared=(input,typed,value)=>input.type==="number"&&number(typed)===0&&String(value).trim()===""; // 수량 0은 기록을 비워 빈칸으로 보이는 칸이 있다
  const picked=()=>{const record=state.tab==="rebuy"?rebuyPick():state.tab==="plans"?selected():null;return {tab:state.tab,id:record?.id,ticker:record?.ticker};};
  const samePick=(a,b)=>a.tab===b.tab&&a.ticker===b.ticker&&(!a.id||a.id===b.id); // 옛 기록은 저장하면서 id가 생길 수 있다
  const find=event=>{
    const target=event.target,root=roots.map($).find(el=>el?.contains(target)),input=document.activeElement;
    if(!root||input===target||!root.contains(input)||!input.matches(inputs))return null;
    const el=target.closest("button,input[type=checkbox]")||target.closest("label")?.querySelector("input[type=checkbox]");
    return el&&!el.disabled&&twin(root,el)&&twin(root,input)?{root,input,el}:null;
  };
  let request=null,origin=null; // origin: 고치기 시작할 때(또는 마지막으로 확정했을 때)의 값
  document.addEventListener("focusin",event=>{origin={input:event.target,value:event.target.value};},true);
  document.addEventListener("change",event=>{if(request?.input===event.target)request.edited=true;else if(origin?.input===event.target)origin.value=event.target.value;},true);
  // 숫자가 아닌 글자는 change가 나지 않거나(빈칸이던 칸) 다시 그리기가 미뤄져 남을 수 있다. 칸을 벗어나면 저장된 값으로 되돌린다(창 안의 칸은 저장할 때 검증한다).
  document.addEventListener("focusout",event=>{
    const input=event.target;
    if(input.onchange&&input.validity?.badInput&&!input.validity.customError&&!input.closest("dialog"))input.value=input.defaultValue;
  },true);
  for(const type of ["pointerdown","keydown"])document.addEventListener(type,event=>{
    request=null; // 저장을 기다리는 동안 다른 곳을 누르면 앞서 누른 것은 버린다
    if(type==="pointerdown"&&event.button===0&&find(event))event.preventDefault();
  },true);
  document.addEventListener("click",event=>{
    const found=find(event);if(!found)return;
    const {root,input,el}=found,typed=input.value,before=picked();
    const want=el.type==="checkbox"?(event.target===el)===el.checked:null; // 체크 칸을 직접 누르면 이 시점에 이미 바뀌어 있고, 이름을 누르면 아직 그대로다
    event.preventDefault();event.stopImmediatePropagation();
    const start=origin?.input===input?origin.value:input.defaultValue,commits=!!input.onchange; // 초점이 빠질 때 저장하지 않는 칸(따로 저장 단추가 있는 메모)은 확인할 저장이 없다
    if(inputRefused(input)){input.reportValidity();return;}
    const saves=pageLeave.watchLocalSaves(),current=request={input,edited:false};
    const accepted=field=>!saves.failed&&!inputRefused(input)&&(!current.edited||!commits||
      (same(field.value,typed)||cleared(field,typed,field.value))&&(saves.saved>0||same(start,typed)||cleared(field,typed,start)));
    const press=()=>{
      if(request!==current){saves.stop();return;}
      const saving=saves.idle();if(saving){saving.then(()=>setTimeout(press,0));return;} // 저장 뒤 화면을 다시 그린 다음에 이어 간다
      request=null;saves.stop();
      const field=twin(root,input),next=twin(root,el);
      if(!samePick(before,picked())||document.querySelector("dialog[open]")||!field||!accepted(field)||!next||next.disabled||next.checked===want)return;
      next.click();
    };
    input.blur();setTimeout(press,0); // 취소한 클릭의 체크를 브라우저가 되돌린 다음에 누른다
  },true);
}
const id = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const defaultFutures = () => ({targetPrice:1480,baselinePnl:0,positions:[],levels:MA_LINES.map(name=>({days:parseInt(name),unit:movingLineUnit(name),price:0,confirmed:false,contracts:0,tranches:[]})),note:""});
const seeded = {plans:[],futures:defaultFutures(),actions:{},selectedPlan:null,tab:"plans"}; // actions는 옛 기록 호환용이며 새 기기는 {}만 둔다.
const readPlannerLocal = () => typeof tradeStorage==="object"?tradeStorage.read(STORAGE_KEY):localStorage.getItem(STORAGE_KEY);
const hadStoredState = readPlannerLocal() !== null;
let state;
try { state = JSON.parse(readPlannerLocal() || "null") || seeded; } catch { state = seeded; }
// 새 입력 필드(rebuy·alerts·futures.rebuy·rollSpread·lossPrice 등)를 여기서 채우지 않는다.
// 옛 재매수 기록의 목록 이전은 입력 때 editRebuyList에서만 한다.
function normalize(target=state){
  target.plans = Array.isArray(target.plans) ? target.plans : [];
  target.plans.forEach(p=>{const n=Number(p.stages),count=Number.isInteger(n)&&n>=1&&n<=250?n:2;if(p.stages!==undefined)p.stages=count;p.checked=Array.from({length:count},(_,i)=>p.checked?.[i]===true);p.holdings=Array.isArray(p.holdings)?p.holdings:[];p.note=p.note||"";});
  target.futures = target.futures || defaultFutures(); target.futures.positions = Array.isArray(target.futures.positions) ? target.futures.positions : []; target.actions = target.actions || {};
  ensureFutureMovingLines(target.futures);
  if(target.selectedPlan===undefined) target.selectedPlan=null;
  target.tab = target.tab || "plans";
}
normalize();
function openTab(tab,redraw=true){ if(typeof leaveAlertCard==="function")leaveAlertCard();state.tab=["plans","buys","futures","rebuy"].includes(tab)?tab:"plans"; tab=state.tab; if(tab!=="buys"&&typeof purchasePlanner==="object")purchasePlanner.closePlans?.(); save(); $$("nav.tabs .tab[data-tab]").forEach(b=>{ const active=b.dataset.tab===tab; b.classList.toggle("active",active); if(active)b.setAttribute("aria-current","page"); else b.removeAttribute("aria-current"); }); ["plans","buys","futures","rebuy"].forEach(x=>$(x+"View").classList.toggle("hidden",x!==tab)); if(redraw)render(); }
function openPlannerLocation(initial=false){
  if(typeof absorbPlanner==="function")absorbPlanner(); // 알림으로 다시 연 옛 화면이면 다른 페이지가 저장한 체결부터 받는다(sync.js)
  if(typeof openPushAlertFromHash==="function"&&openPushAlertFromHash())return;
  if(typeof clearPushAlertTarget==="function")clearPushAlertTarget();
  if(typeof memberGo==="object"&&memberGo.open(initial))return; // 자산 배분의 편입 표시에서 온 이동(#go?…)
  openTab(location.hash.slice(1)||state.tab);
}
$$(".tab[data-tab]").forEach(b=>b.addEventListener("click",()=>{ if(typeof clearPushAlertTarget==="function")clearPushAlertTarget(); openTab(b.dataset.tab); history.replaceState(null,"",`#${state.tab}`); scrollTo(0,0); })); // .tab-link(자산 페이지로 가는 링크)는 제외
addEventListener("hashchange",()=>openPlannerLocation());
const topBar=document.querySelector(".top"), topTabs=topBar.querySelector(".tabs");
// 모바일 top의 음수 top(--tuck): 스크롤하면 탭 위 8px만 남긴다. 실제 padding에서 기본 여백(--top-pad)을 빼면 지금 화면의 안전 여백이다.
// 전환 중 resize가 와도 최종 env() 값 대신 현재 그려진 padding을 빼서 접는 높이를 유지한다. 탭 클릭은 위의 핸들러에서 맨 위로 이동한다.
// offsetTop은 정수지만 padding은 소수점일 수 있으므로 차이를 반올림해 전환 뒤에도 소수점 접힘 높이가 남지 않게 한다.
function fitTop(){ const style=getComputedStyle(topBar),safeTop=(parseFloat(style.paddingTop)||0)-(parseFloat(style.getPropertyValue("--top-pad"))||0); topBar.style.setProperty("--tuck",Math.max(0,Math.round(topTabs.offsetTop-safeTop-8))+"px"); }
fitTop(); addEventListener("resize",fitTop);
// 알림(push.js)·자산 배분 편입 표시(member-go.js)로 이동한 카드. 모바일에서는 top의 음수 위치로 헤더가 접히므로
// 높이 전체 대신 현재 보이는 하단을 빼야 카드가 가려지지 않는다. 강조는 화면 상태이며 저장하지 않는다.
function scrollBelowTop(node){ scrollTo({top:Math.max(0,node.getBoundingClientRect().top+scrollY-Math.max(0,topBar.getBoundingClientRect().bottom)-12),behavior:"instant"}); }
function flashTarget(node){
  $$(".push-alert-highlight").forEach(x=>x.classList.remove("push-alert-highlight"));
  node.classList.add("push-alert-highlight");
  node.addEventListener("animationend",()=>node.classList.remove("push-alert-highlight"),{once:true});
}
// PC 왼쪽 목록 칸(.side)의 높이 기준(--side-top, css/app.css): 붙은 위치(top) 또는 페이지 맨 위처럼 아직 아래에 있는 지금 위치.
// 칸 아래가 화면 밖에 가려지지 않게 스크롤·창 크기·상단 여백 전환 완료·다시 그리기 때 보이는 칸에만 맞춘다. 모바일(1000px 이하)은 계산하지 않는다.
let wideLayout=null, sideFrame=0;
function fitSide(){
  const side=(wideLayout??=matchMedia("(min-width:1001px)")).matches&&[...$$(".layout>.side")].find(x=>x.getClientRects().length); if(!side)return;
  const top=Math.round(Math.max(parseFloat(getComputedStyle(side).top)||0,side.getBoundingClientRect().top))+"px";
  if(side.style.getPropertyValue("--side-top")!==top)side.style.setProperty("--side-top",top);
}
const fitSideSoon=()=>{ if(!sideFrame)sideFrame=requestAnimationFrame(()=>{sideFrame=0;fitSide();}); };
addEventListener("scroll",fitSideSoon,{passive:true}); addEventListener("resize",fitSideSoon);
addEventListener("transitionend",e=>{ if(e.target===topBar&&e.propertyName==="padding-top"||e.target?.matches?.(".layout>.side")&&e.propertyName==="top")fitSideSoon(); });
// 왼쪽 목록(.plan-list)이 PC에서 따로 스크롤할 때: 다시 그려도(분할매수는 목록을 새로 만든다) 보던 위치를 지키고,
// 고른 카드가 바뀐 때(처음 열기·카드 선택·알림·자산 배분에서 이동)만 그 카드가 보이게 목록만 움직인다. 페이지 스크롤은 건드리지 않는다.
const planListSpots={};
function keepPlanListView(list,picked){
  fitSide(); if(!list?.getClientRects().length)return;
  const spot=planListSpots[list.id]??={top:0}; list.scrollTop=spot.top; list.onscroll=()=>{spot.top=list.scrollTop;};
  if(spot.picked===picked)return; spot.picked=picked;
  const item=list.querySelector(".plan-item.active"), pad=parseFloat(getComputedStyle(list).paddingTop)||0; if(!item||list.scrollHeight<=list.clientHeight)return;
  const box=list.getBoundingClientRect(), r=item.getBoundingClientRect();
  if(r.top<box.top+pad)list.scrollTop-=box.top+pad-r.top; else if(r.bottom>box.bottom-pad)list.scrollTop+=r.bottom-box.bottom+pad;
}
function render(){ if(typeof pruneSaleFolds==="function")pruneSaleFolds(); if(typeof pruneRebuyFolds==="function")pruneRebuyFolds(rebuyItems(state)); if(typeof applyPendingPushAlert==="function")applyPendingPushAlert(); if(state.tab==="buys") purchasePlanner.render(); if(state.tab==="plans") renderPlans(); if(state.tab==="futures") renderFutures(); if(state.tab==="rebuy") renderRebuy(); if(typeof renderAlerts==="function")renderAlerts(); if(typeof renderAlertHistory==="function")renderAlertHistory(); if(typeof schedulePendingPushAlert==="function")schedulePendingPushAlert(); if(typeof memberGo==="object")memberGo.schedule(); if(typeof splitNotices==="object")splitNotices.render(); }
