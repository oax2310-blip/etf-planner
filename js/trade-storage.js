// 플래너와 자산 원본을 쓰는 페이지는 같은 출처의 Web Lock을 사용한다.
// 동기 함수끼리만 잠금을 재사용한다. 네트워크 응답을 기다리는 동안의 UI 입력은 줄을 선다.
const tradeStorage = (()=>{
  const key="etf-planner-linked-trade",revisionKey=key+":revision",publicationKey=key+":publication";
  const message="체결과 자산 배분을 함께 저장하지 못했습니다. 기록과 저장 공간을 확인한 뒤 다시 시도해 주세요.";
  const unavailable="이 화면에서 탭 간 저장 잠금을 얻을 수 없어 저장을 보류했습니다. 페이지를 새로고침하거나 다른 브라우저에서 다시 시도해 주세요.";
  const timeout=30000, deferred="동기화 응답이 늦어 체결 저장을 보류했습니다. 기록을 확인한 뒤 다시 입력해 주세요.";
  let held=false, publishFailures=0;
  const deferredErrors=new WeakSet();
  function deferredError(reason=deferred){
    const error=Error(reason);deferredErrors.add(error);return error;
  }
  const isDeferred=error=>deferredErrors.has(error);
  const raw=()=>localStorage.getItem(key);
  const revision=()=>localStorage.getItem(revisionKey);
  const id=()=>crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");
  const pending=()=>raw()!==null;
  // 원본 기록과 무관한 기기 내부 표식이다. PUT 전에 미확정 표식을 남겨야
  // 시간 초과 시 revision 쓰기가 실패하더라도 다른 탭이 오래 기다린 입력을 확정하지 않는다.
  function publication(){
    const raw=localStorage.getItem(publicationKey);
    if(raw===null)return [null,null];
    try{
      const tokens=raw.length<=255?JSON.parse(raw):null;
      if(Array.isArray(tokens)&&tokens.length===2&&tokens.every(x=>x===null||typeof x==="string"&&x.length>0&&x.length<=64))return tokens;
    }catch{}
    // 손상된 기기 표식도 결과가 확인되지 않은 게시로 처리하고 잠금 안에서만 넘긴다.
    return ["invalid",null];
  }
  const writePublication=(active,failed)=>{
    if(active||failed)localStorage.setItem(publicationKey,JSON.stringify([active,failed]));
    else localStorage.removeItem(publicationKey);
  };
  function execute(change){
    held=true;
    try{return change();}finally{held=false;}
  }
  function run(change,ifAvailable=false,signal){
    if(held)return change();
    let entered=false;
    const rejected=error=>{
      if(entered||signal?.aborted)throw error;
      // 읽기는 이어 가되, 복구·저장 함수가 요구하는 출처 전체의 배타 잠금은 부여하지 않는다.
      return change();
    };
    let result;
    try{
      const locks=navigator.locks;
      if(typeof locks?.request!=="function"){
        entered=true;
        return change();
      }
      result=locks.request(key,{mode:"exclusive",...(ifAvailable?{ifAvailable:true}:signal?{signal}:{})},lock=>{
        entered=true;
        return lock?execute(change):false;
      });
    }catch(error){return rejected(error);}
    return result?.then?result.catch(rejected):result;
  }
  // 기기 쓰기를 요청한 시점부터 완료·실패까지 보호한다. 이미 잠금을 쥔
  // 호출은 동기 반환을 유지한다. 읽기·원격 요청의 잠금 대기는 따로 추적하지 않는다.
  function trackLocalWrite(result){
    return typeof pageLeave==="object"&&pageLeave.trackLocalSave?pageLeave.trackLocalSave(result):result;
  }
  const runLocalWrite=change=>trackLocalWrite(run(change));
  const saveWhenReady=(change,onWait,signal)=>trackLocalWrite(waitForWritableLock(change,onWait,signal));
  function requireExclusive(){if(!held)throw Error(unavailable);}
  // 대기 중 닫힌 편집 초안은 자신의 잠금 요청만 취소한다. 기존 게시나 다른 저장은 건드리지 않는다.
  function queueLock(change,onWait,signal,error,deadline){
    if(signal?.aborted)return false;
    const controller=new AbortController();
    let timer, cancel;
    const canceled=signal&&new Promise(resolve=>{
      cancel=()=>{resolve(false);controller.abort();};
      signal.addEventListener("abort",cancel,{once:true});
    });
    const expire=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort(error);reject(error);},Math.max(0,deadline-Date.now()));});
    onWait(true);
    const queued=Promise.resolve().then(()=>run(()=>{
      if(signal?.aborted)return false;
      if(controller.signal.aborted)throw error;
      return change();
    },false,controller.signal));
    return Promise.race(canceled?[queued,expire,canceled]:[queued,expire]).finally(()=>{
      signal?.removeEventListener("abort",cancel);
      clearTimeout(timer);onWait(false);
    });
  }
  async function waitForDraftRead(change,{signal,onWait=()=>{}}){
    const verifyOpen=()=>{if(signal?.aborted)throw signal.reason??Error(message);};
    verifyOpen();
    const error=deferredError("다른 저장을 기다리다 시간이 지나 저장을 보류했습니다. 다시 시도해 주세요."),deadline=Date.now()+timeout;
    const read=()=>{
      verifyOpen();
      if(Date.now()>=deadline)throw error;
      return change();
    };
    const attempt=await run(read,true);
    if(attempt!==false)return attempt;
    const result=await queueLock(read,onWait,signal,error,deadline);
    verifyOpen();
    return result;
  }
  function waitForWritableLock(change,onWait,signal){
    if(signal?.aborted)return false;
    if(held)return change();
    let expectedFailure,expected;
    try{[,expectedFailure]=publication();expected=revision();}catch(error){return Promise.reject(error);}
    const failures=publishFailures,error=deferredError(),deadline=Date.now()+timeout;
    const save=()=>{
      if(signal?.aborted)return false;
      requireExclusive();
      const current=revision(), [active,failed]=publication();
      // 잠금을 얻었는데 진행 중 표식이 남았다면 게시 결과를 입증할 수 없다.
      // 실패 표식으로 옮겨 이미 제출된 입력은 모두 보류하고 다음 명시적 입력은 허용한다.
      if(active){try{writePublication(null,active);}catch{}throw error;}
      if(Date.now()>=deadline||failures!==publishFailures||failed!==expectedFailure||
        (current!==expected&&current?.startsWith("publish-timeout:")))throw error;
      return change();
    };
    let attempt;
    try{attempt=run(()=>({value:save()}),true);}catch(error){return Promise.reject(error);}
    const wait=result=>{
      if(result!==false)return result.value;
      if(signal?.aborted)return false;
      return queueLock(save,onWait,signal,error,deadline);
    };
    return attempt?.then?attempt.then(wait):wait(attempt);
  }
  function publish(send){
    const [unresolved,previousFailure]=publication(), attempt=id(), failed=unresolved||previousFailure;
    try{writePublication(attempt,failed);}catch{throw deferredError();}
    const controller=new AbortController();
    let timer;
    const expired=new Promise((_,reject)=>{
      timer=setTimeout(()=>{
        publishFailures++;
        // 다른 탭에서 게시 응답을 기다린 입력도 늦게 실행하지 않는다.
        try{localStorage.setItem(revisionKey,`publish-timeout:${id()}`);}catch{}
        const error=deferredError();controller.abort(error);reject(error);
      },timeout);
    });
    // 잠금을 놓기 전에 이 시도를 끝낸다. 이전 대기자는 실패 세대가 바뀌어 보류되고,
    // 결과가 불명확하다는 안내 뒤의 새 입력은 이미 확정된 세대를 기준으로 시작한다.
    // 표식 갱신이 실패하면 active를 남겨 닫힌 탭과 같은 보수적 경로를 쓴다.
    const settle=generation=>{try{writePublication(null,generation);}catch{}};
    const sending=new Promise(resolve=>resolve(send(controller.signal)));
    return Promise.race([sending,expired]).then(response=>{
      // 408·5xx 응답은 게시가 적용되지 않았음을 보증하지 않는다. 409·422 같은
      // 확정 충돌과 성공 응답은 더 앞의 실패 세대를 그대로 보존한다.
      const status=response?.status,unknown=status===408||status>=500&&status<=599;
      settle(unknown?attempt:failed);return response;
    },error=>{
      settle(attempt);throw error;
    }).finally(()=>clearTimeout(timer));
  }
  function read(name){
    // 복구 표식이 없는 사이에 시작·종료한 체결도 revision으로 감지한다.
    for(;;){
      const start=revision(),journal=raw(),current=localStorage.getItem(name);
      if(journal!==raw()||start!==revision())continue;
      const entry=journal&&JSON.parse(journal).entries.find(x=>x.name===name);
      return entry?entry.before:current;
    }
  }
  function rollback(journal){
    if(!held||raw()!==journal)return false;
    const {version,entries:[guard,...entries]}=JSON.parse(journal);
    // 앞선 버전은 배타 잠금 없이도 표식을 쓸 수 있어, 현재 잠금을 얻어도 이전 탭의 종료를 증명할 수 없다.
    if(version!==3||guard?.name!==key)return false;
    const owned=(entry,current)=>current===entry.after;
    const known=(entry,current)=>current===entry.before||owned(entry,current);
    // 옛 복구 기록에는 소유 표식이 없고, 외부에서 바뀐 값도 원복 근거가 없다.
    if(entries.some(entry=>!known(entry,localStorage.getItem(entry.name))))return false;
    for(const entry of entries.slice().reverse()){
      if(raw()!==journal)return false;
      const {name,before}=entry,current=localStorage.getItem(name);
      if(!known(entry,current))return false;
      if(current!==before&&owned(entry,current)){
        if(before===null)localStorage.removeItem(name);else localStorage.setItem(name,before);
      }
    }
    if(raw()!==journal||entries.some(({name,before})=>localStorage.getItem(name)!==before))return false;
    localStorage.removeItem(key);
    return true;
  }
  function recover(){
    const journal=raw();if(journal===null)return true;
    try{return held&&rollback(journal);}catch{return false;}
  }
  // JSON 끝의 공백에 쓰기마다 고유한 표식을 넣는다. 스키마를 바꾸지 않고 같은 체결도 소유권을 구별한다.
  function commit(entries){
    if(!held||pending()||entries.some(({name,before})=>localStorage.getItem(name)!==before))return false;
    const owner=id(),tag="\n"+[...owner].map(c=>c.charCodeAt(0).toString(2).padStart(8,"0")).join("").replaceAll("0"," ").replaceAll("1","\t");
    const staged=entries.map(entry=>({...entry,after:entry.after+tag}));
    // 11차는 시각이 없는 표식을 원복하지 않는다. 12차는 표식 자체가 남아 있는 동안 이 항목에서 멈춘다.
    const journal=JSON.stringify({version:3,id:owner,entries:[{name:key,before:null},...staged]});
    let wrote=false;
    try{
      localStorage.setItem(key,journal);
      if(raw()!==journal)throw Error(message);
      localStorage.setItem(revisionKey,owner);
      if(staged.some(({name,before})=>localStorage.getItem(name)!==before))throw Error(message);
      for(const {name,before,after} of staged){
        if(raw()!==journal||localStorage.getItem(name)!==before)throw Error(message);
        localStorage.setItem(name,after);wrote=true;
      }
      if(raw()!==journal||staged.some(({name,after})=>localStorage.getItem(name)!==after))throw Error(message);
      localStorage.removeItem(key);
      return staged.map(({after})=>after);
    }catch{
      try{
        // 쓰기를 시작하기 전에는 다른 페이지 값이 우연히 같아도 소유권이 없다.
        if(!wrote&&raw()===journal)localStorage.removeItem(key);
        else rollback(journal);
      }catch{}
      return false;
    }
  }
  function requireReady(){
    requireExclusive();
    if(!recover())throw Error(message);
    return revision();
  }
  // 같은 기록을 읽어 판단한 요청만 잠금 안에서 발송한다. PUT은 응답까지 잠금을 유지한다.
  async function request(send,{expected=revision(),write=false,beforeSend,dispatch,draftRead}={}){
    const start=()=>{
      if(pending())throw Error(message);
      if(revision()!==expected)throw Object.assign(Error("다른 탭의 체결 기록이 바뀌었습니다."),{stale:true});
      // 보호 표식을 남기기 전에 검증하고 같은 실행 순서에서 전송까지 시작한다.
      beforeSend?.();
      return write?publish(send):{response:send()};
    };
    const startLocked=()=>{
      // 시세 GET은 두 잠금 안에서 실제 발송까지 시작하되, 감싼 응답은 두 잠금 밖에서 기다린다.
      if(!write)return dispatch?dispatch(start):start();
      requireExclusive();
      // Web Lock은 이 Promise가 끝날 때까지 보유한다. 네트워크 호출은 동기 작업의
      // 잠금 재사용 구역 밖에서 시작하며, 검증과 전송 사이의 별도 비동기 단계는 없다.
      return Promise.resolve().then(start);
    };
    // 편집의 사전 조회만 취소할 수 있다. 읽기 대기는 기기 쓰기나 원격 게시로 추적하지 않는다.
    const result=await (!write&&draftRead?waitForDraftRead(startLocked,draftRead):run(startLocked));
    if(result===false)throw Error(message);
    return write?result:result.response;
  }
  return {key,message,unavailable,deferred,pending,revision,read,run,runLocalWrite,recover,commit,request,requireReady,saveWhenReady,isDeferred};
})();
