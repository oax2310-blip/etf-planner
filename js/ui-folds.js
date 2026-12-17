// 세 화면 공용 기기별 접기 상태. 투자 기록·백업·동기화에서는 읽거나 쓰지 않는다.
// 값은 화면 플래그와 비금액 매매 시점 토큰만 허용한다. 동적 키는 화면의 기존 ID를 쓴다.
const uiFolds=(()=>{
  // JSON의 ID에 짝 없는 UTF-16 문자가 있어도 접기 때문에 화면을 막지 않는다.
  const encodeId=value=>String(value).split(/([\uD800-\uDFFF])/u).map(part=>/^[\uD800-\uDFFF]$/u.test(part)?("%u"+part.charCodeAt(0).toString(16)):encodeURIComponent(part)).join("");
  const storageKey="etf-planner-ui-folds-v1",pending=new Map(),observed=new Map(),deleted=Symbol("deleted");
  const id="[A-Za-z0-9_.%~!*\x27()-]{1,1200}";
  const flag=new RegExp(String.raw`^(?:sale\.completed\.ID|purchase\.(?:completed|accounts)\.ID|asset\.(?:member|card\.(?:cash|memo|group\.ID)|class\.ID|savings\.(?:year\.\d{4}|past|all|method)|installment\.(?:future|amounts|longterm|schedule|assumptions))|rebuy\.ID\.(?:cuts|buys|complete|rest|others))$`.replaceAll("ID",id));
  const future=new Set(["future.completed","future.archive","future.positions","future.roll","future.rebuy.expanded","future.rebuy.cuts","future.rebuy.buys","future.rebuy.stages"]);
  const scenario=new Set(["robot","market","battery-ess","battery-cost","battery-shares","battery-other","battery-etfs","battery-sources","inspection-eps","teradyne","market-sources","ai-fees","ai-value","ai-sources","fx-history","fx-sources","fx-method","sdiHurdleBody","batteryBreakdownBody","humnFactsBody","terGuideBody","humnMethodBody","humnLimitBody"].map(x=>"scenario."+x));
  const table=new RegExp(`^(?:future\\.rebuy|rebuy\\.${id})\\.(cuts|buys)\\.(open|due)$`);
  const valid=(key,value)=>{
    if(future.has(key)||scenario.has(key)||flag.test(key))return typeof value==="boolean";
    if(key==="future.rebuy.seen"){
      if(typeof value!=="string"||value.length>256)return false;
      try{
        const seen=JSON.parse(value);
        return Array.isArray(seen)&&seen.length<=6&&seen.every(token=>typeof token==="string"&&/^(?:cut:[1-9]\d*|buy:\d+:\d+|unlinked-cut|unlinked-buy|over|range)$/.test(token));
      }catch{return false;}
    }
    const match=table.exec(key);
    if(match?.[2]==="open")return typeof value==="boolean"||value==="auto";
    if(match?.[2]!=="due"||typeof value!=="string")return false;
    return value===""||(match[1]==="cuts"?/^\d{1,16}$/:/^\d{1,6}:\d{1,6}$/).test(value);
  };
  let lastRaw,lastPresentedRaw,cached={};
  function read(){
    try{
      const raw=localStorage.getItem(storageKey);
      if(raw!==lastRaw){
        lastRaw=raw;
        try{const doc=JSON.parse(raw);cached=doc&&!Array.isArray(doc)&&typeof doc==="object"?doc:{};}catch{cached={};}
      }
    }catch{}
    return cached;
  }
  const get=(key,fallback)=>{
    const value=pending.has(key)?pending.get(key):read()[key];
    return valid(key,value)?value:fallback;
  };
  let queued=false;
  function flush(){
    queued=false;
    const wasPresented=lastRaw===lastPresentedRaw;
    const current=read(),localOnly=wasPresented&&lastRaw===lastPresentedRaw;
    const next=Object.fromEntries(Object.entries(current).filter(([key,value])=>valid(key,value)));
    for(const [key,value] of pending)if(value===deleted)delete next[key];else next[key]=value;
    try{
      const raw=JSON.stringify(next);
      if(raw!==lastRaw)localStorage.setItem(storageKey,raw);
      // 다른 탭의 변경을 함께 읽었다면 복귀 감시가 아직 반영하지 않은 것으로 남긴다.
      if(localOnly)lastPresentedRaw=raw;
      lastRaw=raw;cached=next;pending.clear();
    }catch{} // 실패하면 같은 탭에서는 마지막 입력이 남고 다음 변경 때 다시 쓴다.
  }
  function schedule(){
    if(queued)return;
    // 여러 탭의 한 키짜리 문서 갱신을 같은 출처 잠금으로 직렬화한다. 잠금을 사용할 수 없는 환경도 최신 문서만 합쳐 쓴다.
    try{
      const locks=typeof navigator==="object"?navigator.locks:null;
      if(locks){queued=true;Promise.resolve(locks.request(storageKey,flush)).catch(flush);return;}
    }catch{}
    flush();
  }
  function set(key,value){
    const old=get(key,undefined);
    if(!valid(key,value)||old===value&&!pending.has(key))return;
    pending.set(key,value);schedule();
  }
  function remove(key){
    if(get(key,undefined)===undefined)return;
    pending.set(key,deleted);schedule();
  }
  function prune(prefix,keep){
    const live=new Set(keep);
    // 다른 탭에서 막 생긴 ID까지 지우지 않도록, 이 화면에서 확인한 ID가 사라진 경우만 지운다.
    for(const key of observed.get(prefix)||[])if(!live.has(key))remove(key);
    observed.set(prefix,live);
  }
  function move(from,to,fallback){
    if(from===to)return;
    const value=get(from,get(to,fallback));
    if(valid(to,value)){pending.set(to,value);pending.set(from,deleted);schedule();}
  }
  // 토글 이벤트는 한 태스크 뒤에 온다. 제목을 누르는 순간 상태도 기록해 바로 재렌더·이동해도 잃지 않는다.
  function clickSummary(details,track){
    details.querySelector?.(":scope > summary")?.addEventListener?.("click",event=>{
      if(event.defaultPrevented||event.target.closest?.("button, a, input, select, textarea, label"))return;
      event.preventDefault();
      details.open=!details.open;
      track();
    });
  }
  function bind(details,key,changed){
    if(!details)return;
    const initial=!!details.open;
    let previous=get(key,initial);
    const restore=()=>{details.open=previous=get(key,initial);};
    restore();
    const track=()=>{
      if(details.isConnected===false)return;
      const value=!!details.open;
      if(value!==previous){previous=value;set(key,value);}
      changed?.(value);
    };
    details.addEventListener("toggle",track);
    clickSummary(details,track);
    return restore;
  }
  const returnCallbacks=new Set();
  function onReturn(redraw){
    const watching=returnCallbacks.size>0;
    returnCallbacks.add(redraw);
    if(watching)return;
    read();lastPresentedRaw=lastRaw;
    let outdated=false;
    addEventListener("storage",event=>{if(event.key===storageKey||event.key===null)outdated=true;});
    const refresh=()=>{
      read();
      // 먼저 캐시를 읽은 호출이 있더라도 아직 화면에 반영하지 않은 변경은 모든 영역에 전달한다.
      if(outdated||lastRaw!==lastPresentedRaw){
        outdated=false;lastPresentedRaw=lastRaw;
        for(const callback of returnCallbacks)callback();
      }
    };
    addEventListener("pageshow",event=>{if(event.persisted)refresh();});
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();});
  }
  return {id:encodeId,get,set,remove,prune,move,bind,clickSummary,onReturn};
})();
if(typeof document==="object"){
  const restores=[...document.querySelectorAll("details[data-ui-fold]")].map(el=>uiFolds.bind(el,el.dataset.uiFold));
  if(restores.length&&typeof addEventListener==="function")uiFolds.onReturn(()=>restores.forEach(restore=>restore()));
}
