// 즉시수집: 수집 저장소의 Issues 전용 토큰으로 요청 ID만 보내고 데이터 토큰으로 결과만 읽는다.
// 두 토큰은 교환하지 않는다. 실패 시 Contents/Actions 권한 요청이나 dispatch로의 우회가 없다.
const priceCollectionDeferred="시세 수집 결과 반영을 보류했습니다.";
async function collectPricesNow(cfg, progress=()=>{}, same=()=>true, dispatch=send=>({response:send()}),discard=()=>{}){
  const trigger=repoSecurity.requestConfig(cfg),requestId=crypto.randomUUID(), path=`/repos/${cfg.repo}`;
  const waitingMessage="시세 수집 완료를 아직 확인하지 못했습니다. 잠시 후 다시 불러오거나 데이터 저장소의 수집 작업 상태를 확인해 주세요.";
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),300000);
  const check=()=>{if(!same()||repoSecurity.requestConfig(cfg).token!==trigger.token)throw Error("연결 설정이 바뀌었습니다. 다시 시세를 불러와 주세요.");if(controller.signal.aborted)throw Error(waitingMessage);};
  async function request(suffix,options={},issue=false){
    check();
    let r;
    try{r=await fetch(`https://api.github.com${issue?`/repos/${trigger.repo}`:path}${suffix}`,{cache:"no-store",redirect:"error",signal:controller.signal,...options,headers:{Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28",Authorization:`Bearer ${issue?trigger.token:cfg.token}`,...options.headers}});}
    catch(error){check();if(error?.name==="TypeError")throw Error("네트워크 연결을 확인해 주세요.");throw error;}
    check();
    if(r.status===401)throw Error("GitHub 토큰이 맞지 않거나 만료됐습니다. 동기화 설정에서 새 토큰을 넣어 주세요.");
    if(r.status===403)throw Error(issue?"즉시수집 토큰의 Issues 쓰기 권한 또는 요청 한도를 확인해 주세요. Contents·Actions 권한은 부여하지 마세요.":"데이터 토큰의 Contents 읽기·쓰기 권한 또는 요청 한도를 확인해 주세요.");
    return r;
  }
  try{
    progress("시세 수집 요청 중…");
    const sent=await request("/issues",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({title:"ETF price collection",body:JSON.stringify({version:1,request_id:requestId})})},true);
    if(!sent.ok)throw Error(`시세 수집 요청 실패 (${sent.status}) · 데이터 저장소와 토큰 권한을 확인해 주세요.`);
    const issue=await sent.json();if(!Number.isSafeInteger(issue?.number)||issue.number<1)throw Error("수집 요청 응답 형식을 확인할 수 없습니다.");
    progress("시세 수집 중… · 완료되면 자동으로 불러옵니다.");
    let etag="";
    for(let attempt=0;attempt<60;attempt++){
      await new Promise(resolve=>setTimeout(resolve,5000));check();
      // Fixed status values only; issue text never becomes HTML, code, a ref, or a command.
      const status=await request(`/issues/${issue.number}`,{},true);
      if(status.ok){const state=await status.json();if(state.state==="closed"){
        let result;try{result=JSON.parse(state.body);}catch{}
        if(result?.request_id===requestId&&["failed","rate-limited","duplicate-request"].includes(result.status))throw Error(result.status==="rate-limited"?"즉시수집 요청이 많습니다. 1분 후 다시 시도해 주세요.":"수집 작업이 완료되지 않았습니다. 마지막 시세를 유지합니다. 수집 저장소의 작업 상태를 확인해 주세요.");
      }}
      // 응답이 오기 전에 다른 탭이 새 파일이나 삭제를 확인할 수 있어 발송 시 순번을 남긴다.
      const {ticket,response}=await dispatch(()=>request("/contents/etf-planner-prices.json",
        {headers:{Accept:"application/vnd.github.raw+json",...(etag?{"If-None-Match":etag}:{})}}));
      let found=false;
      try{
        const r=await response;
        if(r.status===304||r.status===404)continue; // 첫 수집은 아직 파일이 없을 수 있다.
        if(!r.ok)throw Error(`시세 읽기 실패 (${r.status})`);
        let doc;try{doc=JSON.parse(await r.text());}catch{throw Error("시세 파일을 읽을 수 없습니다.");}
        check();etag=r.headers?.get?.("ETag")||"";
        const receipt=Array.isArray(doc?.collectionRequests)?doc.collectionRequests.find(e=>e?.id===requestId):null;
        if(!receipt)continue; // 예약 수집이나 다른 기기의 결과를 내 요청의 완료로 표시하지 않는다.
        if(!doc.stocks||typeof doc.stocks!=="object"||Array.isArray(doc.stocks))throw Error("시세 파일 형식을 확인할 수 없습니다.");
        found=true;return {doc,etag,ticket,read:ticket?.read,message:receipt.failed?"시세 수집 완료 · 일부 조회 실패(마지막 시세 유지)":""};
      }finally{if(!found)await discard(ticket);}
    }
    throw Error(waitingMessage);
  }finally{clearTimeout(timer);}
}
// 시세 시각과 NAS 예약 완료 시각은 별개다. 예전 파일·손상된 시각은 시세 시각으로 대체한다.
function priceScheduleStamp(value){
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(value))return null;
  const at=Date.parse(value);
  return Number.isFinite(at)&&new Date(at).toISOString().slice(0,19)===value.slice(0,19)?value:null;
}
// 수동 수집 영수증이 같은 시세 시각의 더 새 정기 확인과 경합하면 정기 확인을 되돌리지 않는다.
function priceScheduleForCache(doc,...previous){
  let stamp=priceScheduleStamp(doc?.scheduledCollectionAt),newest=Date.parse(stamp);
  for(const source of previous){
    const prior=priceScheduleStamp(source?.scheduledCollectionAt),at=Date.parse(prior);
    if(at<=Date.now()&&(!(newest<=Date.now())||at>newest)){stamp=prior;newest=at;}
  }
  return stamp;
}
const PRICE_COLLECTION_KST=9*3600e3, PRICE_DAY=864e5;
const PRICE_WEEKEND_QUIET=[400*60e3,(2*1440+570)*60e3]; // 토 06:40~월 09:30 KST
function priceCollectionWantsBitcoin(prices){
  const stocks=prices?.stocks&&typeof prices.stocks==="object"?prices.stocks:{};
  return Object.hasOwn(stocks,"BTC-USD")||Object.values(stocks).some(e=>e?.kind==="코인");
}
function priceCollectionWeekendHint(prices,now){
  const day=new Date(now.getTime()+PRICE_COLLECTION_KST).getUTCDay();
  return (day===0||day===6)&&priceCollectionWantsBitcoin(prices)?"NAS의 주말 비트코인 수집 예약이 켜져 있는지 확인해 주세요.":"";
}
// 더 최근에 시세 파일이 쓰였어도 이 두 시각만으로 부분 실패와 즉시수집은 구분할 수 없다.
function priceCollectionLateReason(prices,now){
  const collected=Date.parse(priceScheduleStamp(prices?.scheduledCollectionAt)),updated=Date.parse(prices?.updatedAt);
  if(!priceCollectionWantsBitcoin(prices)&&updated>collected&&updated<=now.getTime())
    return "정기 수집 완료가 확인되지 않았습니다. 일부 시세 조회 실패 또는 즉시수집으로 시세 파일만 갱신됐을 수 있습니다.";
  return "정기 수집이 예정보다 늦어지고 있습니다(NAS 예약 요청 지연·누락).";
}
// 시세가 같아 파일의 updatedAt이 그대로여도 정상 NAS 실행(휴장으로 조회가 불필요한 경우 포함)은 별도로 기록한다.
// 비트코인 전용 예약은 이 새 시각을 올리지 않으므로, 비트코인 수집 중에는 종전 updatedAt과 시간 기준을 유지한다.
function priceCollectionLate(updatedAt, now=new Date(), prices=null){
  const end=now.getTime(),crypto=priceCollectionWantsBitcoin(prices);
  const stamp=Date.parse(priceScheduleStamp(prices?.scheduledCollectionAt));
  const at=!crypto&&Number.isFinite(stamp)&&stamp<=end?stamp:Date.parse(updatedAt);
  if(!Number.isFinite(at))return false;
  const kst=new Date(end+PRICE_COLLECTION_KST),day=kst.getUTCDay(),minute=kst.getUTCHours()*60+kst.getUTCMinutes();
  const intraday=day>=1&&day<=5&&minute>=10*60+20&&minute<15*60+20,limit=(intraday?70:450)*60e3;
  let elapsed=end-at;
  if(!crypto&&elapsed>0&&elapsed<35*PRICE_DAY){ // 5주가 넘으면 주말을 빼도 늦다.
    const local=at+PRICE_COLLECTION_KST,sinceSaturday=(new Date(local).getUTCDay()+1)%7;
    for(let saturday=Math.floor(local/PRICE_DAY)*PRICE_DAY-sinceSaturday*PRICE_DAY-PRICE_COLLECTION_KST;saturday<end;saturday+=7*PRICE_DAY){
      const quietStart=saturday+PRICE_WEEKEND_QUIET[0],quietEnd=saturday+PRICE_WEEKEND_QUIET[1];
      // 쉬는 구간에 들어가기 전 마지막 두 예약(토 05:40·06:40)이 모두 빠졌으면 주말 제외로 숨기지 않는다.
      // 마지막 예약이 늦게 완료될 수 있으므로 30분 기다린다. 다음 정상 실행이 확인되면 즉시 해제된다.
      if(at<saturday+340*60e3&&end>quietStart+30*60e3)return true;
      elapsed-=Math.max(0,Math.min(quietEnd,end)-Math.max(quietStart,at));
    }
  }
  return elapsed>limit;
}
