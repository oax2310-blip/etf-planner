// 플래너 체결과 자산 반영이 서로 다른 기기 기록을 바꿀 때만 쓰는 복구 기록.
const tradeStorage = (()=>{
  const key="etf-planner-linked-trade";
  const recoveryDelay=10000;
  const message="체결과 자산 배분을 함께 저장하지 못했습니다. 저장 공간을 확인한 뒤 체결을 다시 입력해 주세요.";
  let owned=null;
  const raw=()=>localStorage.getItem(key);
  const pending=()=>raw()!==null;
  function read(name){
    const journal=raw(), entry=journal&&JSON.parse(journal).entries.find(x=>x.name===name);
    return entry?entry.before:localStorage.getItem(name);
  }
  function rollback(journal){
    if(raw()!==journal)return false;
    const {entries}=JSON.parse(journal);
    for(const {name,before,after} of entries.slice().reverse()){
      if(raw()!==journal)return false;
      const current=localStorage.getItem(name);
      // 복구 중 다른 페이지가 쓴 값은 덮어쓰지 않는다.
      if(current===after){
        if(before===null)localStorage.removeItem(name);else localStorage.setItem(name,before);
      }
    }
    if(raw()!==journal)return false;
    localStorage.removeItem(key);
    owned=null;
    return true;
  }
  function recover(){
    const journal=raw();if(journal===null)return true;
    try{
      // 쓰던 페이지가 닫혔거나 중단됐으면, 다른 페이지에서 충분히 지난 뒤 원복한다.
      return (journal===owned||Date.now()-JSON.parse(journal).at>=recoveryDelay)&&rollback(journal);
    }catch{return false;}
  }
  function commit(entries){
    if(pending()||entries.some(({name,before})=>localStorage.getItem(name)!==before))return false;
    const journal=JSON.stringify({at:Date.now(),id:crypto.randomUUID?.()||Math.random(),entries});
    try{
      localStorage.setItem(key,journal);
      for(const {name,before,after} of entries){
        if(raw()!==journal||localStorage.getItem(name)!==before)throw Error(message);
        localStorage.setItem(name,after);
      }
      if(raw()!==journal||entries.some(({name,after})=>localStorage.getItem(name)!==after))throw Error(message);
      localStorage.removeItem(key);
      return true;
    }catch{
      owned=journal;
      recover();
      return false;
    }
  }
  return {key,message,pending,read,recover,commit};
})();
