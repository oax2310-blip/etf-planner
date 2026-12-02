// 플래너와 자산 원본을 쓰는 페이지는 같은 출처의 Web Lock을 사용한다.
// 동기 함수끼리만 잠금을 재사용한다. 네트워크 응답을 기다리는 동안의 UI 입력은 줄을 선다.
const tradeStorage = (()=>{
  const key="etf-planner-linked-trade",revisionKey=key+":revision";
  const message="체결과 자산 배분을 함께 저장하지 못했습니다. 기록과 저장 공간을 확인한 뒤 다시 시도해 주세요.";
  const unsupported="이 브라우저에서는 여러 탭의 기록을 안전하게 저장할 수 없습니다. 최신 브라우저에서 열어 주세요.";
  let held=false;
  const raw=()=>localStorage.getItem(key);
  const revision=()=>localStorage.getItem(revisionKey);
  const pending=()=>raw()!==null;
  const supported=()=>typeof navigator.locks?.request==="function";
  function run(change,ifAvailable=false){
    if(held)return change();
    if(!supported())return false;
    return navigator.locks.request(key,{ifAvailable},lock=>{
      if(!lock)return false;
      held=true;
      try{return change();}finally{held=false;}
    });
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
    const id=crypto.randomUUID(),tag="\n"+[...id].map(c=>c.charCodeAt(0).toString(2).padStart(8,"0")).join("").replaceAll("0"," ").replaceAll("1","\t");
    const staged=entries.map(entry=>({...entry,after:entry.after+tag}));
    // 시각을 두지 않는다. 11차 탭은 이 표식을 읽지만 시각 만료로 원복하지 않는다.
    const journal=JSON.stringify({version:2,id,entries:staged});
    let wrote=false;
    try{
      localStorage.setItem(key,journal);
      if(raw()!==journal)throw Error(message);
      localStorage.setItem(revisionKey,id);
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
      const response=send();
      return write?response:{response};
    })).then(result=>{
      if(result===false)throw Error(unsupported);
      return write?result:result.response;
    });
  }
  return {key,message,unsupported,supported,pending,revision,read,run,recover,commit,request,requireReady};
})();
