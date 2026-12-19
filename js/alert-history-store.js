// 알림 당시의 푸시 내용만 보관한다. 페이지·서비스 워커 공용이며 DOM·토큰·매매 계산을 사용하지 않는다.
// 이벤트 ID는 발송 재시도·여러 기기의 중복을 구분한다. 읽음·삭제는 기존 플래너 JSON에만 저장한다.
// 같은 종목·매매 종류의 재알림·재도달 알림은 alertKey(묶음의 최초 알림 ID)와 reminderCount를 싣고 온다(수집 저장소 trade_reminders.py).
// 최초 스냅샷은 보존하며 새 수신 때만 latestAlert에 최근 실제 회차의 스냅샷을 더한다. 옛 기록을 읽거나 합칠 때 만들지 않는다.
// 그 항목을 지운 뒤 온 재알림은 새 항목 하나로 보인다.
const alertHistoryStore = (()=>{
  const retentionMs=90*24*60*60e3;
  const clean=(value,max)=>typeof value==="string"?value.slice(0,max):"";
  const stamp=value=>typeof value==="string"&&/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():"";
  const positive=value=>typeof value==="number"&&Number.isFinite(value)&&value>0?value:null;
  function snapshot(data,receivedAt){
    if(!data||typeof data!=="object")return null;
    const eventId=clean(data.eventId||data.id,128),ticker=clean(data.ticker,32).trim().toUpperCase();
    const occurredAt=stamp(data.occurredAt)||stamp(data.observedAt);
    if(!eventId||!occurredAt||!/^[A-Z0-9][A-Z0-9.\-/]{0,31}$/.test(ticker))return null;
    const line=clean(data.line,100),type=String(data.ruleId||"").startsWith("avg-drop:")?"평단 도달":/손절|신저점 이탈/.test(line)?"손절":/재매수/.test(line)?"재매수":line.startsWith("분할매도 ")?"분할매도":line.startsWith("분할매수 ")?"분할매수":line.startsWith("매수대기 ")?"매수대기":line.startsWith("달러선물 ")?"달러선물 매수":"기준선";
    const item={id:eventId,ticker,line,ruleId:clean(data.ruleId,512),name:clean(data.name,200)||ticker,type,occurredAt,body:clean(data.body,2000)};
    for(const field of ["price","ma"]){const value=positive(data[field]);if(value!==null)item[field]=value;}
    for(const field of ["tolerancePct","gapPct"]){if(typeof data[field]==="number"&&Number.isFinite(data[field]))item[field]=data[field];}
    for(const [field,values] of [["currency",["KRW","USD"]],["condition",["up","down","below"]],["trigger",["reach","near","cross"]],["direction",["up","down","both"]]])if(values.includes(data[field]))item[field]=data[field];
    for(const field of ["observedAt","receivedAt","readAt"]){const value=stamp(field==="receivedAt"?receivedAt||data[field]:data[field]);if(value)item[field]=value;}
    if(data.krOpenReminder===true)item.krOpenReminder=true;
    if(/^\d{4}-\d\d-\d\d$/.test(data.asOf||""))item.asOf=data.asOf;
    return item;
  }
  const tradeKind=item=>/^trade:(plan|buy|rebuy|future|future-rebuy):/.exec(item.ruleId)?.[1]||"";
  const reachGroup=item=>tradeKind(item)?`${tradeKind(item)}:${item.ticker}`:"";
  function reachCount(item){
    if(!tradeKind(item)||item.trigger!=="reach"||item.krOpenReminder||item.alertKey)return 0;
    const count=Number(/ · ([1-9]\d{0,2})개 회차 · 현재 /.exec(item.body)?.[1]);
    return count<=500?count:0;
  }
  const sameTrade=(a,b)=>a.ticker===b.ticker&&!!tradeKind(a)&&tradeKind(a)===tradeKind(b);
  function latestSnapshot(data){
    if(!stamp(data?.occurredAt))return null;
    const item=snapshot(data);if(item){delete item.readAt;delete item.receivedAt;}return item;
  }
  function record(data,receivedAt){
    const item=snapshot(data,receivedAt);if(!item)return null;
    const count=Number.isInteger(data.reminderCount)&&data.reminderCount>0&&data.reminderCount<=100000?data.reminderCount:0,lastSentAt=stamp(data.lastSentAt);
    if(count)item.reminderCount=count;
    if(lastSentAt)item.lastSentAt=lastSentAt;
    if(count&&typeof data.alertKey==="string"&&/^[0-9a-f]{64}$/.test(data.alertKey)&&data.alertKey!==item.id){
      item.alertKey=data.alertKey;const first=stamp(data.firstOccurredAt);if(first)item.firstOccurredAt=first;
    }
    const last=count&&data.latestAlert?latestSnapshot(data.latestAlert):null;
    if(last&&sameTrade(item,last)&&last.occurredAt<=(item.lastSentAt||item.occurredAt))item.latestAlert=last;
    return item;
  }
  // 같은 시각·ID의 수신도 합치는 순서에 따라 결과가 달라지지 않게 검증한 스냅샷을 고른다.
  function mergeLatest(item,last){
    if(!last||!sameTrade(item,last))return;
    const old=item.latestAlert;
    if(!old||last.occurredAt>old.occurredAt||last.occurredAt===old.occurredAt&&(last.id>old.id||last.id===old.id&&JSON.stringify(last)>JSON.stringify(old)))item.latestAlert=last;
  }
  // 실제 푸시·발송 이력 유입에서만 새 필드를 만든다. lastSentAt만 있는 옛 합산 기록에서 최근 회차를 추정하지 않는다.
  function received(data,receivedAt){
    const item=record(data,receivedAt);
    if(item?.alertKey&&(!item.lastSentAt||item.lastSentAt===item.occurredAt))mergeLatest(item,latestSnapshot(item));
    return item;
  }
  const follow=(item,count,at)=>{
    if(count&&count>(item.reminderCount||0))item.reminderCount=count;
    if(at&&(!item.lastSentAt||at>item.lastSentAt))item.lastSentAt=at;
  };
  const latest=item=>item.lastSentAt||item.occurredAt;
  // 삭제 ID는 수신함·발송 이력을 다시 읽어도 복구하지 않는다. 읽음은 어느 기기에서 읽었든 유지한다.
  // deletedAt은 입력에 있는 시각만 합치고 같은 ID는 늦은 시각을 택해 보수적으로 보관한다. 시각이 있는 삭제 ID만
  // 90일(retentionMs) 초과 시 시각과 함께 정리하며, 시각 없는 옛 삭제 ID와 지우지 않은 items는 나이로 지우지 않는다.
  // 새 수신은 acceptAlertHistory에서 오래된 발송을 걸러 되살아남을 막는다. 다만 90일 넘게 접속하지 않은 다른 기기가
  // 옛 플래너 items로 동기화하면 삭제 ID가 이미 정리되어 지운 알림이 다시 보일 수 있다.
  function merge(...histories){
    const deleted=new Set(),deletedAt=new Map(),items=new Map(),later=[],cutoff=Date.now()-retentionMs;
    const readAt=(item,value)=>{if(value&&(!item.readAt||value>item.readAt))item.readAt=value;};
    for(const history of histories){
      if(!history||typeof history!=="object")continue;
      for(const key of Array.isArray(history.deletedIds)?history.deletedIds:[])if(typeof key==="string"&&key.length<=128)deleted.add(key);
      if(history.deletedAt&&typeof history.deletedAt==="object"&&!Array.isArray(history.deletedAt))for(const [key,value] of Object.entries(history.deletedAt)){
        const at=stamp(value);if(at&&(!deletedAt.has(key)||at>deletedAt.get(key)))deletedAt.set(key,at);
      }
      for(const raw of Array.isArray(history.items)?history.items:[]){const item=record(raw);if(!item)continue;if(item.alertKey){later.push(item);continue;}const old=items.get(item.id);if(!old)items.set(item.id,item);else{
        // 먼저 기록한 당시 정보는 유지하고 더 정확한 발송 스냅샷의 빈 필드만 보충한다.
        for(const [key,value] of Object.entries(item))if(key!=="latestAlert"&&(old[key]===undefined||old[key]===""||(key==="name"&&old.name===old.ticker)))old[key]=value;
        readAt(old,item.readAt);follow(old,item.reminderCount,item.lastSentAt);mergeLatest(old,item.latestAlert);
      }}
    }
    for(const key of deleted)if(deletedAt.has(key)&&Date.parse(deletedAt.get(key))<cutoff&&!reachCount(items.get(key)||{})){deleted.delete(key);deletedAt.delete(key);}
    // 회차 항목을 지울 때 남긴 'alertKey:재알림 횟수'(removal)까지의 후속 알림은 지운 항목에 합쳐 보이지 않는다(표시 없는 옛 삭제는 0회).
    const covered=new Map();
    for(const key of deleted){const mark=/^([0-9a-f]{64}):(\d{1,6})$/.exec(key);if(mark)covered.set(mark[1],Math.max(covered.get(mark[1])||0,Number(mark[2])));}
    const restarted=new Map();
    // 후속 알림은 최초 스냅샷을 보존하고 횟수·마지막 발송·latestAlert를 합친다(가장 최근 값, 순서·중복 무관).
    for(const item of later.sort((a,b)=>a.reminderCount-b.reminderCount||a.occurredAt.localeCompare(b.occurredAt)||a.id.localeCompare(b.id))){
      const {alertKey:key,reminderCount:count,firstOccurredAt:first,...rest}=item;
      const stray=items.get(item.id);
      if(stray){items.delete(item.id);deleted.add(item.id);} // 옛 수신함이 이 후속 알림을 따로 저장한 항목은 합치고 다시 만들지 않는다.
      // 회차 항목을 지운 뒤 온 재알림은 가장 앞선 재알림의 ID·당시 스냅샷으로 새 항목 하나를 만든다. alertKey를 남겨 다음 재알림도 이 항목에 합친다.
      if(deleted.has(key)&&!deleted.has(item.id)&&count>(covered.get(key)||0)){
        if(!restarted.has(key))restarted.set(key,{...item});
        const card=restarted.get(key);readAt(card,item.readAt);follow(card,count,item.lastSentAt||item.occurredAt);mergeLatest(card,item.latestAlert);continue;
      }
      let base=items.get(key);
      if(!base){base={...rest,id:key,occurredAt:first||item.occurredAt};delete base.readAt;items.set(key,base);} // 최초 알림을 받지 못한 기기
      readAt(base,stray?.readAt);follow(base,count,item.lastSentAt||item.occurredAt);mergeLatest(base,item.latestAlert);
    }
    // A deleted grouped reach keeps its read proof in the existing item format.
    // The page hides tombstoned items and trims the proof after a collector checkpoint.
    const result={items:[...items.values(),...restarted.values()].filter(item=>!deleted.has(item.id)||reachCount(item)).sort((a,b)=>latest(b).localeCompare(latest(a))||a.id.localeCompare(b.id)),deletedIds:[...deleted].sort()};
    const times=result.deletedIds.filter(key=>deletedAt.has(key)).map(key=>[key,deletedAt.get(key)]);
    if(times.length)result.deletedAt=Object.fromEntries(times);
    return result;
  }
  // 항목을 지울 때 남길 삭제 ID. 재알림을 합친 회차 항목은 그 횟수까지 덮는 표시를 더해, 다른 기기 수신함·발송 이력에 남은
  // 같은 재알림이 다시 나타나지 않게 하고 그 뒤 재알림만 새 항목으로 보인다.
  // 개별·전체 삭제 조작 때 호출부가 반환된 각 ID(덮개 포함)에 현재 시각을 deletedAt으로 남긴다.
  // 옛 삭제 ID에는 시각을 만들어 붙이지 않으며, 보관·정리는 merge가 맡는다.
  function removal(item){
    const key=item.alertKey||item.id,count=item.reminderCount;
    return Number.isInteger(count)&&count>0&&/^[0-9a-f]{64}$/.test(key)?[item.id,`${key}:${count}`]:[item.id];
  }
  let connection;
  function database(){
    if(!connection)connection=new Promise((resolve,reject)=>{
      if(typeof indexedDB==="undefined"){reject(Error("알림 수신함을 사용할 수 없습니다."));return;}
      const request=indexedDB.open("etf-planner-alert-inbox",1);
      request.onupgradeneeded=()=>request.result.createObjectStore("events",{keyPath:"id"});
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    }).catch(error=>{connection=null;throw error;});
    return connection;
  }
  async function transaction(mode,action){
    const db=await database();return new Promise((resolve,reject)=>{
      const tx=db.transaction("events",mode);let result;
      tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||Error("알림 수신함 저장 실패"));tx.onerror=()=>{};
      action(tx.objectStore("events"),value=>result=value);
    });
  }
  async function enqueue(data){
    const item=received(data,new Date().toISOString());if(!item)return null;
    await transaction("readwrite",store=>{const request=store.add(item);request.onerror=event=>{if(request.error?.name==="ConstraintError"){event.preventDefault();event.stopPropagation();}};});return item;
  }
  const pending=()=>transaction("readonly",(store,done)=>{const request=store.getAll();request.onsuccess=()=>done(request.result);});
  const acknowledge=ids=>transaction("readwrite",store=>{for(const key of ids)store.delete(key);});
  return {retentionMs,record,received,merge,reachCount,reachGroup,removal,enqueue,pending,acknowledge};
})();
