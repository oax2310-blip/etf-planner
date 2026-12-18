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
// 정기 수집이 늦어졌는지: NAS 예약 요청이 빠지거나 크게 늦으면 그동안 시세·알림도 멈춘다. 마지막 수집(시세 파일 updatedAt)에서
// 지난 시간이 한국 시간 평일 10:20~15:20(국내 장중 30분마다)에는 70분, 그 밖에는 7시간 30분을 넘으면 true.
// 장중 한 번 빠짐은 보통 1시간 안팎이라 두 번 이상 빠지거나 크게 늦을 때 표시한다. 그 밖의 시간(16:40 국내 마감 후·18:30~22:00 저녁·
// 22:50~06:40 미국·주말 비트코인 3시간마다)은 가장 긴 예약 간격(06:40→09:30)도 두 번 이상 빠질 때 표시한다.
// 시세 파일에 비트코인 항목(BTC-USD 키·kind '코인', 오류만 남은 항목 포함)이 없으면 수집기가 비트코인을 받지 않는 동안이라(데이터 저장소 kis_prices.crypto_targets)
// NAS 주말 비트코인 예약을 꺼 둔다. 그때는 토요일 06:40(미국 마감 후 수집)~월요일 09:30(국내 장중 첫 수집)을 지난 시간에서 뺀다.
// 비트코인이 있는데 주말 예약을 꺼 두었으면 주말에 지연으로 표시해 알린다. 수집 시각을 모르면 false. 화면 표시용이며 기록은 바꾸지 않는다.
const PRICE_WEEKEND_QUIET=[(6*60+40)*60e3,((2*24+9)*60+30)*60e3]; // 토요일 0시(한국 시간)부터 잰 예약 없는 구간
function priceCollectionLate(updatedAt, now=new Date(), prices=null){
  const at=Date.parse(updatedAt);if(!Number.isFinite(at))return false;
  const kst=new Date(now.getTime()+9*3600e3),day=kst.getUTCDay(),minute=kst.getUTCHours()*60+kst.getUTCMinutes();
  const intraday=day>=1&&day<=5&&minute>=10*60+20&&minute<15*60+20, limit=(intraday?70:450)*60e3, end=now.getTime();
  let elapsed=end-at;
  // 비트코인 항목이 있으면(첫 조회 실패로 오류만 남은 BTC-USD 포함) 수집기가 주말에도 받으려는 것이므로 주말을 빼지 않는다.
  const stocks=prices?.stocks&&typeof prices.stocks==="object"?prices.stocks:{};
  const crypto=Object.hasOwn(stocks,"BTC-USD")||Object.values(stocks).some(e=>e?.kind==="코인");
  if(!crypto&&elapsed>limit&&elapsed<35*864e5){ // 5주가 넘으면 주말을 빼도 늦다
    const dayMs=864e5,local=at+9*3600e3,sinceSaturday=(new Date(local).getUTCDay()+1)%7;
    for(let saturday=Math.floor(local/dayMs)*dayMs-sinceSaturday*dayMs-9*3600e3;saturday<end;saturday+=7*dayMs)
      elapsed-=Math.max(0,Math.min(saturday+PRICE_WEEKEND_QUIET[1],end)-Math.max(saturday+PRICE_WEEKEND_QUIET[0],at));
  }
  return elapsed>limit;
}
