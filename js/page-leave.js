// 앱 안 이동·활성 동기화 중 창 닫기를 보호한다. 저장·충돌 처리는 등록자가 맡고 입력 칸은 강제로 확정하지 않는다.
const pageLeave = (()=>{
  const handlers=[];
  let leaving=false,waiting=null,waitId=0,waitingDialog=null,stopDialogWatch=null;
  let internalAssign=false,assignEpoch=0,localSaves=0,savedWaiters=[];
  const saveWatches=new Set();
  const queueKey="etf-planner-sync-queue-v1",memoryQueue=new Map();
  const scopes=new Set(["planner","assets","scenarios"]);
  function queueId(scope,repo){
    return scopes.has(scope)&&typeof repo==="string"&&/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)?repo.toLowerCase()+":"+scope:null;
  }
  function readQueue(){
    const raw=localStorage.getItem(queueKey);let parsed;
    try{parsed=JSON.parse(raw||"{}");}catch{}
    const items=Object.create(null);
    for(const [key,value] of Object.entries(parsed&&typeof parsed==="object"?parsed:{})){
      const [repo,scope,...rest]=key.split(":");
      if(value===1&&!rest.length&&queueId(scope,repo)===key)items[key]=1;
    }
    return items;
  }
  function writePending(scope,repo,pending){
    const id=queueId(scope,repo);if(!id)return;
    memoryQueue.set(id,pending);
    try{
      const items=readQueue();if(pending)items[id]=1;else delete items[id];
      if(Object.keys(items).length)localStorage.setItem(queueKey,JSON.stringify(items));else localStorage.removeItem(queueKey);
      memoryQueue.delete(id);
    }catch{/* 브라우저 저장이 막혀도 현재 페이지에서는 변경 유무를 잃지 않는다. */}
  }
  function hasPending(scope,repo){
    const id=queueId(scope,repo);if(!id)return false;
    if(memoryQueue.has(id))return memoryQueue.get(id);
    try{return readQueue()[id]===1;}catch{return false;}
  }
  const dirty=()=>handlers.some(h=>(h.dirty||h.pending)?.());
  const remoteSyncing=()=>handlers.some(h=>h.syncing?.());
  const syncing=()=>localSaves>0||remoteSyncing();
  const remoteWait=()=>!offline&&(remoteSyncing()||closeRequest&&handlers.some(h=>h.settling?.()));
  const modalWaitKind=()=>localSaves>0||closeRequest&&handlers.some(h=>h.localPending?.())?"local":remoteWait()?"remote":null;
  // Web Lock 취득을 기다리는 동안에는 성공·실패 어느 쪽도 확정되지 않았다.
  // 동기 반환의 계약을 그대로 두고, 실제 비동기 기기 쓰기만 대기 수에 포함한다.
  function trackLocalSave(result){
    const report=(value,failed=value===false)=>{for(const watch of saveWatches)if(failed)watch.failed++;else if(value)watch.saved++;};
    if(typeof result?.then!=="function"){report(result);return result;}
    localSaves++;
    notifySyncState();
    const settled=failed=>{
      if(failed&&closeRequest)closeRequest.failure="local";
      localSaves--;notifySyncState();
      if(!localSaves)for(const done of savedWaiters.splice(0))done();
    };
    return Promise.resolve(result).then(value=>{report(value);settled(value===false);return value;},error=>{report(null,true);settled(true);throw error;});
  }
  // 지금부터 끝나는 기기 저장의 성공·실패 수를 센다(이미 진행 중이던 저장 포함). idle은 진행 중인 저장이 모두 끝나면 이행하고, 없으면 null이다.
  // 저장은 실패해도 메모리 값이 화면에 남을 수 있어, 화면 값이나 대기 종료만으로는 성공을 알 수 없다.
  function watchLocalSaves(){
    const watch={saved:0,failed:0,idle:()=>localSaves>0?new Promise(done=>savedWaiters.push(done)):null,stop:()=>saveWatches.delete(watch)};
    saveWatches.add(watch);return watch;
  }
  function assign(url){
    const epoch=++assignEpoch;internalAssign=!localSaves&&!handlers.some(h=>h.unpersisted?.());
    try{location.assign(url);}
    finally{setTimeout(()=>{if(epoch===assignEpoch)internalAssign=false;},0);}
  }
  function showWaiting(anchor,labelText="동기화 대기 중…",announceText="동기화 대기 중… 잠시 후 다음 화면으로 이동합니다."){
    waiting=document.createElement("div");waiting.className="page-leave";
    waiting.setAttribute("role","status");waiting.setAttribute("aria-live","polite");waiting.setAttribute("aria-atomic","true");
    const group=document.createElement("div");group.className="page-leave-content";
    const spinner=document.createElement("span");spinner.className="page-leave-spinner";spinner.setAttribute("aria-hidden","true");
    const label=document.createElement("span");label.className="page-leave-message";label.textContent=labelText;label.setAttribute("aria-hidden","true");
    // 보이는 문구와 중복해서 읽지 않도록 읽기 도구용 안내는 하나로 유지한다.
    const message=document.createElement("span");message.className="sync-status sr-only";message.textContent=announceText;
    group.append(spinner,label);waiting.append(group,message);
    // 모달 밖은 접근성 트리에서 제외되므로, 창에서 누를 때는 안내도 그 창 안에 둔다.
    const host=anchor?.closest?.("dialog[open]")||document.body;host.append(waiting);
    if(host!==document.body){
      waitingDialog=host;const current=waitId,events=["cancel","close","beforetoggle"];
      const dismiss=event=>{
        if(current!==waitId)return;
        if(event.type==="beforetoggle"&&event.newState!=="closed"||event.type==="close"&&host.open)return;
        waitId++;clearWaiting();
      };
      for(const type of events)host.addEventListener(type,dismiss);
      stopDialogWatch=()=>{for(const type of events)host.removeEventListener(type,dismiss);};
    }
    // 입력 포커스를 옮기지 않고 열린 설정 창 위에도 표시한다. popover가 없는 브라우저는 고정 레이어를 쓴다.
    if(typeof waiting.showPopover==="function"){waiting.setAttribute("popover","manual");waiting.showPopover();}
  }
  // 다음 문서 로딩을 취소하면 pageshow가 오지 않으므로, 후속 동작 전에 안내와 잠금을 함께 푼다.
  function clearWaiting(){stopDialogWatch?.();stopDialogWatch=null;waitingDialog=null;waiting?.remove();waiting=null;leaving=false;}
  function runWaiting(anchor,work,finish,options={}){
    if(leaving)return false;
    const current=++waitId;
    leaving=true;
    try{showWaiting(anchor,options.label,options.announce);}catch(error){console.error(error);}
    const timeoutMs=Number.isFinite(options.timeoutMs)&&options.timeoutMs>0?options.timeoutMs:4000;
    let timer,timedOut=false;
    Promise.race([
      Promise.resolve().then(work).then(()=>true,()=>true),
      new Promise(resolve=>{timer=setTimeout(()=>{timedOut=true;resolve(false);},timeoutMs);})
    ]).then(()=>{
      clearTimeout(timer);if(current!==waitId)return;
      // close 이벤트가 늦게 와도 닫힌 창에서 자동 실행하지 않는다. 이미 시작한 동기화는 중단하지 않는다.
      if(waitingDialog&&!waitingDialog.open){waitId++;clearWaiting();return;}
      clearWaiting();finish({timedOut});
    });
    return true;
  }
  document.addEventListener("click",event=>{
    if(event.defaultPrevented||event.button!==0)return;
    if(closeRequest||guard?.kind==="failed"||modalWaitKind()){
      const dialog=event.target.closest?.("dialog[open]");
      if(dialog){
        const backdrop=event.target===dialog,control=event.target.closest?.(closeControls);
        const replay=control&&!control.disabled?()=>{
          if(control.closest("dialog[open]")===dialog&&!control.disabled)control.click();
        }:backdrop?backdropReplay(event,dialog):null;
        if((replay||backdrop)&&blockClose(event,dialog,replay,backdrop))return;
        // 선택·불러오기 버튼은 값을 직접 바꾸어도 input/change를 내지 않는다.
        if(!replay&&event.target.closest?.("button, input, select, textarea, summary, a[href], [role=button]")&&
          !event.target.closest?.(".page-leave-modal-close"))cancelForEdit(event);
      }
    }
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    const link=event.target.closest?.("a[href]");
    if(!link||link.hasAttribute("target")||link.hasAttribute("download"))return;
    const href=link.getAttribute("href");
    if(!href||href.trim().startsWith("#"))return;
    let url;try{url=new URL(href,location.href);}catch{return;}
    if(url.origin!==location.origin||!url.pathname.endsWith(".html"))return;
    if(leaving){event.preventDefault();return;}
    const pending=handlers.filter(handler=>handler.pending());
    if(!pending.length)return;
    event.preventDefault();
    runWaiting(
      link,
      ()=>Promise.allSettled(pending.map(handler=>Promise.resolve().then(()=>handler.flush()))),
      ()=>assign(url.href)
    );
  },true);
  // 복원 시 이전 대기를 무효로 한다. 그 대기가 나중에 끝나도 새 안내·잠금·후속 동작을 건드리지 않는다.
  addEventListener("beforeunload",event=>{
    if(!internalAssign&&(dirty()||syncing())){
      event.preventDefault();
      event.returnValue="";
    }
  });

  const excluded=new Set(["conflictDialog","syncDialog","goldEstimateDialog","alertHistoryDialog"]);
  const closeControls=[
    "[data-close]","[data-close-plan]","[data-close-name]","[data-close-rebuy]","[data-close-rebuy-stages]",
    "[data-close-rebuy-rule]","[data-close-rebuy-start]","[data-close-future-rebuy]","[data-close-link]",
    "[data-close-installment-settings]","#closeFuturePlan","#cancelFuturePlan","#cancelFuturePositionDelete",
    "#purchaseAccountCancel","#purchaseNoteCancel","#splitClose","#splitDismissCancel","#closeAlerts",
    "#closeSaves","button[formmethod=dialog]"
  ].join(",");
  // 취소 시 폐기되는 자산 편집 초안만 모달 닫기를 허용한다. 탭 이동 보호는 유지한다.
  const cancellableDrafts=new WeakMap();
  function allowDraftClose(dialog){
    const token={};
    if(closeRequest?.dialog===dialog)closeRequest=null;
    cancellableDrafts.set(dialog,token);notifySyncState();
    return ()=>{
      if(cancellableDrafts.get(dialog)!==token)return;
      cancellableDrafts.delete(dialog);notifySyncState();
    };
  }
  const openOrder=[];
  // 닫기 의도는 현재 안내와 별개다. 로컬 쓰기가 끝나 예약된 동기화로 넘어가도 같은 의도를 유지한다.
  let guard=null,waitKind=null,closeRequest=null,closeCheckQueued=false;
  let offline=typeof navigator==="object"&&navigator.onLine===false;
  let expiredDialogs=new WeakSet();
  const modal=node=>node?.matches?.("dialog");
  function track(dialog,opening){
    const index=openOrder.indexOf(dialog);if(index>=0)openOrder.splice(index,1);
    if(opening)openOrder.push(dialog);else expiredDialogs.delete(dialog);
  }
  function topDialog(){
    const listed=[...(document.querySelectorAll?.("dialog[open]")||[])];
    const opened=openOrder.filter(d=>listed.includes(d));
    if(opened.length!==openOrder.length){
      for(const d of openOrder)if(!listed.includes(d))expiredDialogs.delete(d);
      openOrder.splice(0,openOrder.length,...opened);
    }
    for(const d of listed)if(!openOrder.includes(d))openOrder.unshift(d);
    return openOrder.at(-1);
  }
  function guardButton(g,label,force){
    const button=document.createElement("button");
    button.type="button";button.className=(g.dialog.id==="savesDialog"?"btn-line":"btn")+" page-leave-modal-close";button.textContent=label;
    button.addEventListener("click",()=>{
      if(guard!==g)return;
      if(!force&&!g.expired)return;
      closeRequest=null;clearGuard();g.dialog.close();
    });
    g.notice.append(button);
    return button;
  }
  function showForce(g){
    if(guard===g&&!g.expired&&!g.force)g.force=guardButton(g,"강제 닫기",true);
  }
  function clearGuard(){
    if(!guard)return;
    clearTimeout(guard.delay);clearTimeout(guard.forceTimer);
    guard.notice.remove();guard=null;
  }
  function expire(g){
    if(guard!==g)return;
    g.expired=true;expiredDialogs.add(g.dialog);
    g.force?.remove();g.force=null;g.notice.hidden=false;
    g.message.textContent=g.kind==="local"
      ?"이 기기 저장이 지연되고 있습니다. 아직 이 기기에 저장되지 않은 변경이 있습니다."
      :"동기화가 지연되고 있습니다. 지금 닫아도 이 기기에 저장된 변경분은 다음 접속 시 다시 동기화됩니다.";
    guardButton(g,"지금 닫기",false);
  }
  function activate(dialog,kind){
    const notice=document.createElement("div");
    notice.className="page-leave-toast";notice.hidden=true;
    const message=document.createElement("p");
    message.setAttribute("role","status");message.setAttribute("aria-live","polite");message.setAttribute("aria-atomic","true");
    notice.append(message);(dialog.querySelector?.("[data-page-leave-notice]")||dialog).append(notice);
    const g={dialog,kind,notice,message,attempts:0,expired:false,force:null,forceReady:false,forceTimer:null,delay:null};
    guard=g;
    if(kind==="failed")return g;
    if(expiredDialogs.has(dialog)){expire(g);return;}
    g.forceTimer=setTimeout(()=>{g.forceReady=true;if(!g.notice.hidden)showForce(g);},3000);
    g.delay=setTimeout(()=>expire(g),8000);
    return g;
  }
  // 재시도 시작 시 남아 있는 옛 오류나 저장 중인 초안이 아니라, 대기가 끝난 뒤의 상태를 본다.
  function closeFailure(){
    if(handlers.some(h=>h.closeFailure?.()==="local"||h.unpersisted?.()))return "local";
    return handlers.some(h=>h.closeFailure?.()==="remote")?"remote":null;
  }
  function finishCloseRequest(){
    closeCheckQueued=false;
    const request=closeRequest;
    if(!request||modalWaitKind())return;
    closeRequest=null;
    if(!request.dialog.open||topDialog()!==request.dialog)return;
    const failure=request.failure||closeFailure();
    clearGuard();
    if(failure){
      const g=activate(request.dialog,"failed");
      g.message.textContent=failure==="local"
        ?"이 기기에 저장을 완료하지 못했습니다. 입력을 확인한 뒤 다시 닫아 주세요."
        :"동기화를 완료하지 못했습니다. 상태를 확인한 뒤 다시 닫아 주세요.";
      g.notice.hidden=false;
      return;
    }
    request.replay();
  }
  function notifySyncState(){
    const top=topDialog();
    if(closeRequest&&top!==closeRequest.dialog)closeRequest=null;
    const kind=modalWaitKind();
    if(kind!==waitKind){waitKind=kind;expiredDialogs=new WeakSet();}
    if(closeRequest&&remoteWait())closeRequest.remote=true;
    // 저장 완료 콜백에서 예약을 잡고 화면을 갱신할 기회를 준 뒤 실제 창과 상태를 다시 읽는다.
    if(closeRequest&&!kind&&!closeCheckQueued){closeCheckQueued=true;queueMicrotask(finishCloseRequest);}
    if(guard?.kind==="failed"&&!kind&&guard.dialog===top)return;
    const dialog=top&&!excluded.has(top.id)&&!cancellableDrafts.has(top)&&kind?top:null;
    if(guard?.dialog===dialog&&guard.kind===kind)return;
    clearGuard();
    if(dialog){
      activate(dialog,kind);
      if(closeRequest?.dialog===dialog)closeAttempt(false);
    }
  }
  function closeAttempt(count=true){
    const g=guard;
    g.notice.hidden=false;
    if(g.expired)return; // 늦었다는 안내와 명시적 닫기 버튼을 유지한다.
    const status=g.kind==="local"?"이 기기에 저장 중…":"동기화 중…";
    g.message.textContent=status+(closeRequest?.dialog===g.dialog?" 완료되면 자동으로 닫힙니다.":" 완료되면 닫을 수 있습니다.");
    if(count)g.attempts++;
    if(g.attempts>1||g.forceReady)showForce(g);
  }
  function blockClose(event,dialog,replay,backdrop=false){
    notifySyncState();
    // 배경 터치는 앞선 버튼/취소 요청을 덮지 않는다. 닫지 않는 배경은 실패 안내도 지우지 않는다.
    const remember=replay&&(!backdrop||!closeRequest||closeRequest.backdrop);
    if(!guard||guard.dialog!==dialog||guard.kind==="failed"||guard.kind==="remote"&&guard.expired){
      if(remember&&closeRequest?.dialog===dialog)closeRequest=null;
      if(replay&&guard?.dialog===dialog&&guard.kind==="failed")clearGuard();
      return false;
    }
    event.preventDefault();event.stopImmediatePropagation?.();
    if(remember)closeRequest={dialog,replay,backdrop,failure:closeRequest?.failure||null,
      remote:closeRequest?.remote};
    // 로컬이 대표 안내인 동안에도 진행 중인 원격 작업은 따로 기억한다.
    if(remember&&remoteWait())closeRequest.remote=true;
    closeAttempt();
    return true;
  }
  function replayCancel(dialog){
    if(typeof dialog.requestClose==="function"){dialog.requestClose();return;}
    // requestClose 미지원 브라우저도 창의 cancel 처리기(저장·초안 확인)를 먼저 거친다.
    if(dialog.dispatchEvent(new Event("cancel",{cancelable:true}))&&dialog.open)dialog.close();
  }
  function backdropReplay(event,dialog){
    const {clientX,clientY}=event,mode=dialog.getAttribute("data-page-leave-backdrop");
    // 시나리오는 창 자신의 클릭을, 할부는 테두리 밖 클릭만 닫기로 받는다. 나머지 창은 배경으로 닫히지 않는다.
    if(mode==="outside"){
      const r=dialog.getBoundingClientRect();
      if(clientX>=r.left&&clientX<=r.right&&clientY>=r.top&&clientY<=r.bottom)return null;
    }else if(mode!=="self")return null;
    return ()=>dialog.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,clientX,clientY,button:0}));
  }
  addEventListener("offline",()=>{
    offline=true;
    if(closeRequest?.remote)closeRequest.failure||="remote";
    notifySyncState();
  });
  addEventListener("online",()=>{offline=false;notifySyncState();});
  const cancelForEdit=event=>{
    if(closeRequest&&event.target?.closest?.("dialog[open]")===closeRequest.dialog){
      closeRequest=null;
      if(guard&&!guard.expired){guard.notice.hidden=true;guard.attempts=0;guard.force?.remove();guard.force=null;}
    }
  };
  document.addEventListener("input",cancelForEdit,true);
  document.addEventListener("change",cancelForEdit,true);
  document.addEventListener("submit",cancelForEdit,true);
  document.addEventListener("keydown",event=>{
    if(!event.defaultPrevented&&!event.isComposing&&event.key==="Escape"){
      const dialog=topDialog();if(dialog)blockClose(event,dialog,()=>replayCancel(dialog));
    }
  },true);
  document.addEventListener("cancel",event=>{
    const dialog=event.target;
    if(event.defaultPrevented||!modal(dialog))return;
    if(event.cancelable===false){
      if(closeRequest?.dialog===dialog)closeRequest=null;
      if(guard?.dialog===dialog)clearGuard();
      return;
    }
    blockClose(event,dialog,()=>replayCancel(dialog));
  },true);
  document.addEventListener("beforetoggle",event=>{
    if(!modal(event.target))return;
    if(event.newState==="open"){
      if(closeRequest)closeRequest=null;
      track(event.target,true);
    }else if(event.newState==="closed"){
      if(closeRequest?.dialog===event.target)closeRequest=null;
      if(guard?.dialog===event.target)clearGuard();
      track(event.target,false);
    }
    if(typeof queueMicrotask==="function")queueMicrotask(notifySyncState);
  },true);
  document.addEventListener("close",event=>{
    if(modal(event.target)&&!event.target.open){track(event.target,false);notifySyncState();}
  },true);
  if(typeof MutationObserver==="function"&&document.documentElement){
    new MutationObserver(records=>{
      for(const event of records)if(event.type==="attributes"&&modal(event.target)&&
        event.target.open!==openOrder.includes(event.target))track(event.target,event.target.open);
      notifySyncState();
    }).observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:["open"],childList:true});
  }
  // 모달 닫기 요청(모바일 뒤로 포함)은 브라우저의 cancel에서 막는다.
  // 다른 문서로 실제 이동하면 beforeunload가 보호한다. 보이지 않는 타 출처 이력을 자르는 pushState는 하지 않는다.
  addEventListener("popstate",notifySyncState);
  // 복원 시 이전 대기·닫기 보호를 무효로 한다. 취소된 이동의 예외도 복원 뒤 남기지 않는다.
  addEventListener("pageshow",event=>{if(event.persisted){closeRequest=null;waitId++;clearWaiting();assignEpoch++;internalAssign=false;clearGuard();expiredDialogs=new WeakSet();}});
  return {register:handler=>{handlers.push(handler);notifySyncState();},wait:runWaiting,
    markPending:(scope,repo)=>writePending(scope,repo,true),
    clearPending:(scope,repo)=>writePending(scope,repo,false),hasPending,notifySyncState,trackLocalSave,watchLocalSaves,allowDraftClose,
    blockLocalClose:(event,dialog,replay)=>localSaves>0&&blockClose(event,dialog,replay)};
})();
