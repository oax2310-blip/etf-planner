// 플래너와 자산 원본을 쓰는 페이지는 같은 출처의 Web Lock을 사용한다.
// 동기 함수끼리만 잠금을 재사용한다. 네트워크 응답을 기다리는 동안의 UI 입력은 줄을 선다.
const tradeStorage = (()=>{
  const key="etf-planner-linked-trade",revisionKey=key+":revision";
  const message="체결과 자산 배분을 함께 저장하지 못했습니다. 기록과 저장 공간을 확인한 뒤 다시 시도해 주세요.";
  const timeout=30000, deferred="동기화 응답이 늦어 체결 저장을 보류했습니다. 기록을 확인한 뒤 다시 입력해 주세요.";
  let held=false, useDocumentQueue=false, documentBusy=false, publishFailures=0;
  const waiting=[];
  const raw=()=>localStorage.getItem(key);
  const revision=()=>localStorage.getItem(revisionKey);
  const id=()=>crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");
  const pending=()=>raw()!==null;
  function execute(change){
    held=true;
    try{return change();}finally{held=false;}
  }
  function runInDocument(change,ifAvailable){
    const release=()=>{documentBusy=false;waiting.shift()?.();};
    const start=()=>{
      documentBusy=true;
      try{
        const result=execute(change);
        if(result?.then)return Promise.resolve(result).finally(release);
        release();return result;
      }catch(error){release();throw error;}
    };
    if(!documentBusy)return start();
    if(ifAvailable)return false;
    return new Promise((resolve,reject)=>waiting.push(()=>{
      try{resolve(start());}catch(error){reject(error);}
    }));
  }
  function run(change,ifAvailable=false,signal){
    if(held)return change();
    if(useDocumentQueue||typeof navigator.locks?.request!=="function")return runInDocument(change,ifAvailable);
    let entered=false;
    const rejected=error=>{
      if(entered||signal?.aborted)throw error;
      useDocumentQueue=true;
      return runInDocument(change,ifAvailable);
    };
    let result;
    try{
      result=navigator.locks.request(key,{mode:"exclusive",...(ifAvailable?{ifAvailable:true}:signal?{signal}:{})},lock=>{
        entered=true;
        return lock?execute(change):false;
      });
    }catch(error){return rejected(error);}
    return result?.then?result.catch(rejected):result;
  }
  function saveWhenReady(change,onWait){
    if(held)return change();
    const attempt=run(()=>({value:change()}),true);
    const wait=result=>{
      if(result!==false)return result.value;
      const failures=publishFailures, expected=revision(), controller=new AbortController();
      const error=Error(deferred), deadline=Date.now()+timeout;
      let timer;
      const expire=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort(error);reject(error);},timeout);});
      onWait(true);
      const queued=Promise.resolve().then(()=>run(()=>{
        const current=revision();
        if(controller.signal.aborted||Date.now()>=deadline||failures!==publishFailures||
          (current!==expected&&current?.startsWith("publish-timeout:")))throw error;
        return change();
      },false,controller.signal));
      return Promise.race([queued,expire]).finally(()=>{clearTimeout(timer);onWait(false);});
    };
    return attempt?.then?attempt.then(wait):wait(attempt);
  }
  function publish(send){
    const controller=new AbortController();
    let timer;
    const expired=new Promise((_,reject)=>{
      timer=setTimeout(()=>{
        publishFailures++;
        // 다른 탭에서 게시 응답을 기다린 입력도 늦게 실행하지 않는다.
        try{localStorage.setItem(revisionKey,`publish-timeout:${id()}`);}catch{}
        const error=Error(deferred);controller.abort(error);reject(error);
      },timeout);
    });
    return Promise.race([Promise.resolve().then(()=>send(controller.signal)),expired]).finally(()=>clearTimeout(timer));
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
    const {version,entries}=JSON.parse(journal);
    const owned=(entry,current)=>version===2&&current===entry.after;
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
    // 시각을 두지 않는다. 11차 탭은 이 표식을 읽지만 시각 만료로 원복하지 않는다.
    const journal=JSON.stringify({version:2,id:owner,entries:staged});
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
    if(!held||!recover())throw Error(message);
    return revision();
  }
  // 같은 기록을 읽어 판단한 요청만 잠금 안에서 발송한다. PUT은 응답까지 잠금을 유지한다.
  function request(send,{expected=revision(),write=false}={}){
    return Promise.resolve(run(()=>{
      if(pending())throw Error(message);
      if(revision()!==expected)throw Object.assign(Error("다른 탭의 체결 기록이 바뀌었습니다."),{stale:true});
      return write?publish(send):{response:send()};
    })).then(result=>{
      if(result===false)throw Error(message);
      return write?result:result.response;
    });
  }
  return {key,message,deferred,pending,revision,read,run,recover,commit,request,requireReady,saveWhenReady};
})();
