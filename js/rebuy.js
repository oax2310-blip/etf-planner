// ETF(종목별)·달러선물 손절/재매수 계산과 ETF 화면. 시세는 prices.js, 선물 화면은 futures.js, 체결 연동은 alloc-link.js.
// 서버·DOM 없는 테스트에서도 읽으므로 함수 밖에서 화면을 건드리지 않는다.
const defaultRebuy = () => ({name:"니프티50 ETF",lowPrice:0,amount:0,currentPrice:0,stepPct:1,sellPct:0.5,steps:30,cuts:[],stages:MA_LINES.map(name=>({name,price:0,done:false,execPrice:null,shares:null})),note:""});
// 손대지 않은 옛 기본 단계(25분봉·60분봉·240분봉·일봉·주봉)는 MA_LINES 기본으로 읽고 editRebuy 때만 저장.
const untouchedOldStages = st => Array.isArray(st) && st.map(x=>x.name).join()==="25분봉,60분봉,240분봉,일봉,주봉" && st.every(x=>!x.done&&!(Number(x.price)>0));
// 옛 단계 이름 'N분봉'은 60분봉 N이평선을 뜻했다 — 읽을 때 'N선'으로 보고, 처음 고칠 때 editRebuy·editFutureRebuy가 저장한다
// (불러올 때 바꾸면 기록이 바뀌어 기록 차이 창이 뜸). 바꿀 이름이 있으면 사본을 돌려주므로 단계를 고칠 때는 저장된 r.stages에 쓸 것.
const stageName = name => movingLineName(name)||name;
const renamedStages = st => st.some(x=>stageName(x?.name)!==x?.name) ? st.map(x=>stageName(x?.name)!==x?.name?{...x,name:stageName(x.name)}:x) : st;
const stagesOf = r => untouchedOldStages(r.stages) ? defaultRebuy().stages : Array.isArray(r.stages) ? renamedStages(r.stages) : [];
const wholeShares = v => Math.max(0,Math.floor(Number(v)||0));
// 재매수 통화: 미국 종목 코드(영문 심볼, prices.js usTicker)면 달러 — 가격은 미국 시세(달러, 센트까지), 보유 금액은 달러.
// 그 밖(국내 6자리 코드·코드 없음)은 원화(보유 금액은 만원).
const rebuyUsd = r => usTicker(r?.ticker);
// 이탈 전 보유는 입력칸 없이 자산 배분에서 불러온다. 플래너 화면(allocLink 있음)에서 손절·재매수 기록이 없으면 같은 종목 코드 계좌의 지금 보유(rebuyLiveHold),
// 그 밖(기록 뒤·자산 배분에 없는 종목·수집 작업)은 저장한 amount(국내 만원/미국 달러)·shares. 저장값은 입력 때 editRebuy가 맞추고(syncRebuyHold), 첫 손절 기록부터 고정된다.
const rebuyRecorded = r => Array.isArray(r?.cuts)&&r.cuts.some(Boolean) || stagesOf(r||{}).some(stageTouched);
const rebuyLiveHold = r => typeof allocLink==="object"&&r?.ticker&&!rebuyRecorded(r) ? rebuyHoldFromAlloc(allocLink.holding(r.ticker),rebuyUsd(r)) : null;
const holdOf = r => { const h=rebuyLiveHold(r); return h?{amount:h.unit==="amount"?h.value:0,shares:h.unit==="shares"?h.value:0}:{amount:Number(r.amount)||0,shares:r.shares}; };
// 이탈 전 주수 = 보유 금액÷신저점 가격을 내림, 또는 보유 수량. 둘 다 있으면 금액 우선.
const holdShares = r => { const {amount,shares}=holdOf(r); return amount>0 ? (Number(r.lowPrice)>0 ? Math.floor(amount*(rebuyUsd(r)?1:10000)/Number(r.lowPrice)+1e-9) : 0) : wholeShares(shares); };
// 보유 저장: 고른 단위의 값만 남기고 다른 단위 값은 지운다(수량은 정수 주). 0·빈칸이면 둘 다 지움. 잘못된 값이면 false
function setHold(r, unit, text){
  let v=text===""?0:Number(text); if(!(v>=0))return false;
  const [key,other]=unit==="shares"?["shares","amount"]:["amount","shares"]; if(key==="shares")v=Math.floor(v);
  if(v>0){r[key]=v;delete r[other];}else{delete r.amount;delete r.shares;}
}
// k회 가격=신저점×(1−k×stepPct%), 주수=round(이탈 전 주수×sellPct%×k)의 인접 차이(정수 균등 배분).
// cuts[i]={shares,price} 체결은 기록량을 사용. 부분 체결만 partial·plannedShares로 잔량을 고정한다(입력 때 생성).
// 체결량 수정은 다음 예정량을 바꾸지 않으며 남은 보유량이 한도. 옛 기록은 계속 완료로 읽는다.
// 표시 회차에는 수치 상한을 두지 않는다. 신저점 대비 누적 하락이 100% 미만인 회차만 만들되, 이미 기록한 회차는 유지한다.
// 재매수를 시작한 뒤 마지막 기록 뒤의 회차는 run(rebuyCutRun)의 기준 보유로 같은 비율을 나누고 그 보유가 한도다.
function cutPlan(r,run=rebuyCutRun(r)){
  const low=Number(r.lowPrice)||0, step=Number(r.stepPct)>0?Number(r.stepPct):1, pct=Math.min(Math.max(Number(r.sellPct)||0,0),100), cuts=Array.isArray(r.cuts)?r.cuts:[];
  const lastDone=cuts.reduce((m,c,i)=>c?i+1:m,0), n=Math.max(1,lastDone,Math.min(Math.floor(Number(r.steps)||30),Math.ceil(100/step)-1));
  const hold=holdShares(r), goal=(h,k)=>Math.round(h*pct*k/100); // k회까지 누적 예정 수량(정수 주)
  let left=hold, runLeft=run?.left??0;
  return Array.from({length:n},(_,i)=>{
    const k=i+1, rec=cuts[i], price=Math.max(0,low*(1-k*step/100));
    if(rec){const qty=wholeShares(rec.shares);left=Math.max(0,left-qty);return {k,drop:k*step,price,qty,left,done:!rec.partial,recorded:true,plannedQty:wholeShares(rec.plannedShares??qty),execPrice:Number(rec.price)>0?Number(rec.price):null};}
    if(run&&i>=lastDone){const qty=Math.min(runLeft,goal(run.base,k)-goal(run.base,k-1));runLeft-=qty;return {k,drop:k*step,price,qty,left:runLeft,done:false,execPrice:null};}
    const qty=Math.min(left,goal(hold,k)-goal(hold,k-1));left-=qty;
    return {k,drop:k*step,price,qty,left,done:false,execPrice:null};
  });
}
const rebuyBought = r => stagesOf(r).reduce((n,x)=>n+stageFills(x,"shares").reduce((m,f)=>m+f.qty,0),0);
// 재매수 뒤 남은 손절(재이탈)의 기준 보유 {base, left, cont, start}: 다음 손절은 그때 보유(이탈 전 보유 − 손절 + 재매수)의 sellPct%씩, 그 보유가 한도.
// 재이탈 손절을 기록한 뒤 그 재이탈의 재매수가 아직 없으면 같은 재이탈로 보고 재이탈 직전 보유를 유지한다(cont: true, 한도는 그 뒤 손절을 뺀 값).
// start: 이 기준으로 파는 첫 손절 회차의 위치(cuts 인덱스, 이어지는 재이탈은 그 첫 손절, 아니면 마지막 기록 다음).
// 재매수 전이거나 손절 기록이 없으면 null(이탈 전 보유 기준 그대로). 조회만 하며 기록을 바꾸지 않는다.
function rebuyCutRun(r,hold=holdShares(r)){
  const cuts=Array.isArray(r?.cuts)?r.cuts:[],bought=rebuyBought(r);
  if(!bought||!cuts.some(Boolean))return null;
  const shares=list=>list.reduce((n,c)=>n+wholeShares(c?.shares),0),cycle=etfRebuyResume(r,stagesOf(r));
  if(cycle&&!cycle.bought){const base=Math.max(0,hold-shares(cuts.slice(0,cycle.start))+bought);return {base,left:Math.max(0,base-shares(cuts.slice(cycle.start))),cont:true,start:cycle.start};}
  const base=Math.max(0,hold-shares(cuts)+bought);return {base,left:base,cont:false,start:cuts.reduce((m,c,i)=>c?i+1:m,0)};
}
// 손절 규칙 미리보기: 재매수 전에는 실제 체결을 제외한 cutPlan의 정수 배분에서 원래 보유의 50%·100% 이상을 처음 파는 회차(계획 기준, base: null).
// 회차 상한 없이 round(보유×회당 비중×k/100)이 목표 주수 이상인 첫 k를 직접 찾고, 반올림 경계의 오차를 보정한다.
// 재매수를 시작한 뒤에는 rebuyCutRun의 기준 보유(base)의 50%·100%를 이 기준으로 이미 판 손절과 화면의 남은 회차 수량으로 처음 넘기는 회차다.
// 이미 넘었으면 넘긴 기록 회차를 reached로 표시한다. sold는 이 기준으로 판(팔) 누적 수량.
// 손절가가 0원 이하인 기준은 미도달로 표시한다. 표시 회차 밖 기준은 실행 계획에 포함되지 않는다고 표시한다.
// 조회만 하며 기존 기준·체결 기록·계산을 바꾸지 않는다.
function cutMilestones(r){
  const hold=holdShares(r),ready=Number.isFinite(Number(r.lowPrice))&&Number(r.lowPrice)>0&&Number.isFinite(hold)&&hold>0;
  if(!ready)return {ready:false,points:[]};
  const step=Number(r.stepPct)>0?Number(r.stepPct):1,pct=Math.min(Math.max(Number(r.sellPct)||0,0),100),low=Number(r.lowPrice),maxRounds=Math.max(0,Math.ceil(100/step)-1);
  const run=rebuyCutRun(r,hold),point=(targetPct,k,sold)=>{const drop=k*step,price=low*(1-drop/100);return {pct:targetPct,drop,price,sold,ok:Number.isSafeInteger(k)&&price>0};};
  if(run&&run.base>0){
    const base=run.base,rows=cutPlan(r,run),cuts=Array.isArray(r.cuts)?r.cuts:[],lastDone=cuts.reduce((m,c,i)=>c?i+1:m,0),already=base-run.left;
    const g=k=>Math.round(base*pct*k/100),from=g(lastDone),sold=k=>already+Math.min(run.left,g(k)-from);
    return {ready:true,rounds:rows.length,sold:rows.slice(run.start).reduce((n,c)=>n+c.qty,0),hold,base:{hold:base,cont:run.cont},
      points:[50,100].map(targetPct=>{
        const target=Math.ceil(base*targetPct/100);let k,reached=false,total;
        if(already>=target){total=0;k=run.start;while(k<lastDone&&total<target)total+=wholeShares(cuts[k++]?.shares);reached=true;}
        else{const need=target-already+from;k=pct>0?Math.max(lastDone+1,Math.ceil((need-0.5)*100/(base*pct))):Infinity;
          if(Number.isSafeInteger(k)){if(k>lastDone+1&&g(k-1)>=need)k--;if(g(k)<need)k++;}total=Number.isSafeInteger(k)?sold(k):0;}
        const p=point(targetPct,k,total);
        return {pct:targetPct,cut:p.ok?{k,drop:p.drop,price:p.price,sold:total,...(reached?{reached:true}:{})}:null,inPlan:p.ok&&k<=rows.length,maxRounds};
      })};
  }
  const planned=cutPlan({...r,cuts:[]}),goal=k=>Math.min(hold,Math.round(hold*pct*k/100));
  return {ready:true,rounds:planned.length,sold:planned.reduce((n,c)=>n+c.qty,0),hold,base:null,
    points:[50,100].map(targetPct=>{
      const target=Math.ceil(hold*targetPct/100);let k=pct>0?Math.max(1,Math.ceil((target-0.5)*100/(hold*pct))):Infinity;
      if(Number.isSafeInteger(k)){if(k>1&&goal(k-1)>=target)k--;if(goal(k)<target)k++;}
      const p=point(targetPct,k,goal(k)),cut=p.ok?{k,drop:p.drop,price:p.price,sold:goal(k)}:null;
      return {pct:targetPct,cut,inPlan:!!cut&&k<=planned.length,maxRounds};
    })};
}
// 단계별 예상 가격: 산 단계는 체결가, 기준가가 있는 단계(마지막 포함)는 그 값, 나머지는 앞뒤 값 사이를 고르게 채운다.
// 아직 안 산 첫 단계 바로 앞에 start(현재가 등)를 둔다. 뒤쪽에 아는 값이 없는 단계는 추정하지 않는다(null).
function stageEstimates(stages,start){
  const est=stages.map(x=>x.done?(Number(x.execPrice)>0?Number(x.execPrice):null):(Number(x.price)>0?Number(x.price):null)), first=stages.findIndex(x=>!x.done);
  if(first<0)return est;
  const anchors=[[first-1,start>0?start:null],...est.map((v,i)=>[i,v]).filter(([i,v])=>i>=first&&v!=null)].filter(([,v])=>v!=null);
  for(let i=first;i<stages.length;i++){
    if(est[i]!=null)continue;
    const prev=anchors.filter(([j])=>j<i).pop(), next=anchors.find(([j])=>j>i);
    est[i]=prev&&next?prev[1]+(next[1]-prev[1])*(i-prev[0])/(next[0]-prev[0]):null;
  }
  return est;
}
const TRANCHES = 3; // 단계마다 다음 단계 가격까지 나눠 사는 횟수
// 단계의 회차별 체결 [{t, qty, price}]. 새 기록은 buys[t] = {shares|contracts, price}.
// 옛 기록(단계를 통째로 체크한 done·shares|contracts·execPrice)은 1회차 하나로 보고 그 단계를 끝난 것으로 본다(나머지 회차 없음).
function stageFills(x,key){
  const qty=v=>Math.max(0,Math.floor(Number(v)||0)), px=v=>Number(v)>0?Number(v):null;
  if(x.done)return [{t:0,qty:qty(x[key]),price:px(x.execPrice)}];
  return (Array.isArray(x.buys)?x.buys:[]).map((b,t)=>b&&typeof b==="object"?{t,qty:qty(b[key]),price:px(b.price)}:null).filter(Boolean);
}
const stageTouched = x => !!x?.done || Array.isArray(x?.buys) && x.buys.some(Boolean);
// 달러선물 대상 단계 수: 첫 단계(기본 25선)부터 연속한 평균 손절가(avg) 이하 단계, 별도 상한 없음. 최소 1(첫 단계가 위면 첫 단계만 후보).
// 기준가가 없는 단계에서 끊는다. 산 단계는 이어진 것으로 본다(회차 계획 r.planned가 없는 옛 기록용).
function rebuySplits(stages,avg){
  let n=0;while(n<stages.length&&(stageTouched(stages[n])||Number(stages[n].price)>0&&Number(stages[n].price)<=avg))n++;
  return Math.max(1,n);
}
// 단계 i의 회차 가격: 단계 가격에서 다음 단계 가격까지 t/3 지점(t = 0·1·2, step: true).
// 다음 단계 가격을 모르거나 단계 가격 이하면 나눌 구간이 없어 그 단계는 1회(단계 가격)로 산다(2·3회차 step: false).
// 비운 가격은 앞뒤 기준 사이 추정치(est: true)로 표시/수량 어림만; 배분·알림은 제외(rebuyPlanned fallback 제외).
function trancheLevels(stages,est,i){
  const own=Number(stages[i]?.price)>0, p=own?Number(stages[i].price):est[i]??null, n=stages[i+1], nextOwn=Number(n?.price)>0, q=!n?null:nextOwn?Number(n.price):est[i+1]??null;
  const prices=lineThirds(p,q);
  return Array.from({length:TRANCHES},(_,t)=>{
    if(p==null)return {price:null,est:true,step:false};
    const step=t>0&&prices.length>t;
    return {price:step?prices[t]:p,est:!own||step&&!nextOwn,step};
  });
}
// 단계 i에서 살 수 있는 회차 [{t, price, est, step}]: 1회차와 나눌 구간이 있는 2·3회차. 옛 통째 기록 단계는 1회차만.
const stageCandidates = (stages,est,i) => trancheLevels(stages,est,i).map((x,t)=>({t,...x})).filter(x=>x.t===0||x.step&&!stages[i].done);
// 달러선물 회차 계획 [[i, t]…]: 대상 단계(rebuySplits)의 실제 회차 가격이 평균 손절가 이하인 회차. 없으면 첫 단계 1차 하나(평균 손절가 위면 rebuyAboveAvg가 제외).
function rebuyPlanned(stages,est,avg){
  if(!stages.length)return [];
  const out=[],n=rebuySplits(stages,avg);
  for(let i=0;i<n;i++)for(const x of stageCandidates(stages,est,i))if(x.price>0&&!x.est&&x.price<=avg)out.push([i,x.t]);
  return out.length?out:[[0,0]]; // 평균 손절가 이하 회차가 없으면 첫 단계 1차에서 한 번에(2·3차는 더 비싸다)
}
// 재매수 회차 목록 [{i, t, price, est, step, done, qty, execPrice, amount}]: 체결한 회차 + 계획 회차. 계획을 다 샀는데 남았으면 계획 뒤 첫 안 산 단계의 1회차.
// 남은 수량(rest)은 안 산 회차에 split(수량, 회차 수)로 나눈다. 산 회차의 amount는 부르는 쪽이 채운다.
// ETF 부분 회차는 고정 예정 주수의 잔량×체결가를 먼저 남겨 두고, 나머지 금액만 새 회차에 나눈다. 선물은 기존 정수 계약 배분 그대로.
function rebuyTranches(stages,est,fills,planned,rest,split,levels=trancheLevels,allowNext=true){
  const list=[], seen=new Set(), add=(i,t,rec)=>{const k=`${i}:${t}`;if(!stages[i]||seen.has(k))return;seen.add(k);list.push({i,t,...levels(stages,est,i)[t],done:!!rec&&!rec.partial,qty:rec?.qty??0,execPrice:rec?.price??null,amount:0,...(rec?.partial?{partial:true,plannedQty:rec.plannedQty}: {})});};
  fills.forEach((f,i)=>f.forEach(rec=>add(i,rec.t,rec)));
  planned.forEach(([i,t])=>{if(!stages[i]?.done)add(i,t,null);});
  if(allowNext&&rest>0&&!list.some(x=>!x.done)){const last=Math.max(-1,...list.map(x=>x.i)),j=stages.findIndex((x,i)=>i>last&&!stageTouched(x));if(j>=0)add(j,0,null);}
  list.sort((a,b)=>a.i-b.i||a.t-b.t);
  const partial=list.filter(x=>x.partial);let available=rest;
  partial.forEach(x=>{x.amount=Math.min(available,Math.max(0,x.plannedQty-x.qty)*(x.execPrice||x.price||0));available=Math.max(0,available-x.amount);});
  const open=list.filter(x=>!x.done&&!x.partial), parts=available>0&&open.length?split(available,open.length):[];
  open.forEach((x,k)=>{x.amount=parts[k]??0;});
  return list;
}
// 달러선물 표시용: 계획이 있는 단계에서 평균 손절가 위(또는 추정 가격)라 사지 않는 회차
const rebuySkipped = (stages,est,list) => [...new Set(list.map(x=>x.i))].filter(i=>!stages[i].done).flatMap(i=>stageCandidates(stages,est,i).filter(x=>!list.some(y=>y.i===i&&y.t===x.t)).map(x=>({i,...x})));
// 첫 재매수 때 고정한 r.planned=[[단계 이름,회차]…]를 현재 [i,t]로 읽음. 모든 체크 해제/초기화 때 지움; 기한 없음.
function storedPlan(r,stages){
  const list=(Array.isArray(r.planned)?r.planned:[]).map(x=>Array.isArray(x)?[stages.findIndex(y=>y.name===stageName(x[0])),Number(x[1])]:null).filter(x=>x&&x[0]>=0&&Number.isInteger(x[1])&&x[1]>=0&&x[1]<TRANCHES);
  return list.length?list:null;
}
// n회로 나누기: 금액은 똑같이, 계약은 누적 반올림 차이로 고르게 흩는다(3계약 5회면 1·0·1·0·1 — 앞 회차에만 몰리지 않게).
const splitValue = (v,n) => Array(n).fill(v/n);
const splitWhole = (v,n) => Array.from({length:n},(_,k)=>Math.round(v*(k+1)/n)-Math.round(v*k/n));
// ETF는 평균 손절가로 실제 마지막 평균선을 고르고 그 선의 지정 회차까지 계획한다. 배분 뒤 평균 손절가 위 회차는 rebuySummary가 제외한다(rebuyAboveAvg).
// rounds(1~3)를 직접 고르면 그 회차까지 유지하며, prices[t]는 해당 회차의 직접 기준가(1차는 단계 price).
// 다음 선을 모르는 직접 설정 회차는 가격 입력 대기; 추정가로 매수·알림을 실행하지 않는다.
const etfRebuyRounds = x => Number.isInteger(x?.rounds)&&x.rounds>=1&&x.rounds<=TRANCHES?x.rounds:null;
const etfRebuyCondition = x => x?.buyCondition==="down"?"down":"up";
const etfRebuyReached = (x,cur,stage) => !x.paused&&!x.skip&&!x.done&&!x.est&&x.amount>0&&cur>0&&x.price>0&&(etfRebuyCondition(stage)==="down"?cur<=x.price:cur>=x.price);
const etfRangeOf = r => r?.range&&typeof r.range==="object"&&!Array.isArray(r.range)?r.range:null;
const etfRebuyTargetPct = r => {const n=Number(etfRangeOf(r)?.targetPct);return n>0&&n<=100?n:100;};
function etfRangeNames(stages,range){
  if(!range)return null;
  const names=Array.isArray(range.names)?range.names:stages.map(x=>movingLineName(x.name)).filter(Boolean);
  return movingLineRange([...new Set([range.startLine,...names])],range.startLine,range.lastLine);
}
// 저장 범위는 최대 범위다. 시작선부터 실제 기준가가 평균 손절가 이하로 이어지는 선까지만 배분한다.
// 시작선이 이미 위거나 가격이 없으면 시작선만 유지한다. 그 뒤 가격이 다시 낮아져도 매수를 재개하지 않는다.
// 체결·부분 체결은 이 선택과 별도로 rebuyTranches에서 보존한다. 실제 매수 입력 때 고정한 종료선은 시세가 변해도 유지한다.
// 범위 없는 옛 기록의 단계 선택은 그대로다. 고정 필드는 조회·복원 때 만들지 않는다.
// 재이탈(from = etfRebuyResume().from)은 시작선 대신 from부터 같은 규칙을 쓴다. from이 범위 밖이면 그 선 하나, 범위가 없으면 저장 순서 끝까지 이어 보며 -1이면 없음.
function etfRebuyStageIndices(stages,avg=Infinity,range=null,lastLine=null,from=null){
  if(from!=null&&from<0)return [];
  if(!range&&from==null)return stages.map((_,i)=>i).slice(0,rebuySplits(stages,avg));
  const indices=range?etfRangeNames(stages,range).map(name=>stages.findIndex(st=>st.name===name)).filter(i=>i>=0):stages.map((_,i)=>i);
  const at=from==null?0:indices.indexOf(from),seq=at<0?[from]:indices.slice(at);
  const fixed=seq.findIndex(i=>stages[i].name===lastLine);if(fixed>=0)return seq.slice(0,fixed+1);
  let n=0;while(n<seq.length&&Number(stages[seq[n]].price)>0&&Number(stages[seq[n]].price)<=avg)n++;
  return seq.slice(0,Math.max(1,n));
}
// 재이탈: 재매수를 시작한 뒤 기존 기록보다 깊은 새 손절은 그 손절 기록에 그때까지 재매수한 마지막 단계 이름(afterLine)과,
// 그 단계에 계획 회차가 남았으면 산 마지막 회차 번호(afterRound, 1부터)를 남긴다(입력 때만, etfResumeMark·rebuyCutRecord).
// afterRound가 있으면 그 단계의 다음 회차부터(round = afterRound, 0부터 센 회차), 없으면 다음 선(round = 0)부터 다시 배분하고,
// 그 앞의 회차·선은 가격이 다시 와도 새로 사지 않는다. 선 순서는 범위가 있으면 범위의 다음 선(마지막 선 뒤면 다음 평균선), 없으면 저장 순서.
// 다음 선이 없으면 from = -1(새 배분 없음). 표시가 가리키는 단계가 없거나 그 체결이 지워졌으면 그 앞 손절의 표시를 본다.
// 손절 기록을 지우면 표시도 같이 지워져 이전 계획으로 돌아간다. start: 이번 재이탈의 첫 손절 기록(같은 표시가 이어진 시작).
// bought: 재개 지점 뒤에 체결이 있음 — 이번 재매수의 종료선(범위는 resumeEndLine, 범위 없으면 r.planned)은 그 첫 체결 때 고정한다.
const etfRebuyRank = (stages,i,range) => {const n=range&&movingLineName(stages[i]?.name);return n?MA_UNITS.indexOf(movingLineUnit(n))*500+parseInt(n):i;};
function etfResumeMark(r,s=rebuySummary(r)){
  const stages=s.stages,range=etfRangeOf(r);let at=-1;
  stages.forEach((st,i)=>{if(stageTouched(st)&&(at<0||etfRebuyRank(stages,i,range)>etfRebuyRank(stages,at,range)))at=i;});
  if(at<0)return null;
  const last=Math.max(...stageFills(stages[at],"shares").map(f=>f.t));
  return {afterLine:stages[at].name,...(s.tranches.some(x=>x.i===at&&x.t>last)?{afterRound:last+1}:{})};
}
// 재이탈 안내 글자(화면·범위 창 공통, 이스케이프는 호출부): 건너뛴 부분과 다시 시작할 회차.
const etfSkipText = (after,round,done) => round?`${after} ${round}회차까지 ${done?"건너뜀":"건너뛰고"}`:`${after}까지 산 선${done?"은 건너뜀":"을 건너뛰고"}`;
const etfResumeName = s => !s.cycle||s.cycle.from<0?"":s.cycle.round?`${s.cycle.after} ${s.cycle.round+1}회차`:s.stages[s.cycle.from].name;
function etfRebuyResume(r,stages){
  const cuts=Array.isArray(r?.cuts)?r.cuts:[],marked=c=>typeof c?.afterLine==="string"&&c.afterLine?stages.findIndex(st=>st.name===stageName(c.afterLine)&&stageTouched(st)):-1;
  let cut=cuts.length-1;while(cut>=0&&marked(cuts[cut])<0)cut--;if(cut<0)return null;
  const mark=cuts[cut],at=marked(mark),round=Number.isInteger(mark.afterRound)&&mark.afterRound>=1&&mark.afterRound<TRANCHES?mark.afterRound:0;
  let start=cut;while(start>0&&(!cuts[start-1]||cuts[start-1].afterLine===mark.afterLine&&cuts[start-1].afterRound===mark.afterRound))start--;
  const range=etfRangeOf(r),line=range?etfRangeNames(stages,range).map(n=>stages.findIndex(st=>st.name===n)).filter(i=>i>=0):null,k=line?line.indexOf(at):-1;
  const from=round?at:line?(k>=0&&k+1<line.length?line[k+1]:etfNextStage(stages,at,true)):at+1<stages.length?at+1:-1;
  const after=(i,st)=>etfRebuyRank(stages,i,range)>etfRebuyRank(stages,at,range)||round>0&&i===at&&stageFills(st,"shares").some(f=>f.t>=round);
  return {after:stages[at].name,at,round,from,start,bought:stages.some((st,i)=>stageTouched(st)&&after(i,st))};
}
// 범위 밖의 다음 평균선은 회차 가격 계산용으로 남긴다. 순서를 바꿔도 다음 기간으로 연결한다.
const etfRangeNextKey = Symbol("etfRangeNext");
function etfNextStage(stages,i,ordered=false){
  if(!ordered)return Number.isInteger(stages[i]?.[etfRangeNextKey])?stages[i][etfRangeNextKey]:i+1<stages.length?i+1:-1;
  const name=movingLineName(stages[i]?.name);if(!name)return i+1<stages.length?i+1:-1;
  const order=n=>MA_UNITS.indexOf(movingLineUnit(n))*500+parseInt(n),after=stages.map((st,j)=>({j,name:movingLineName(st.name)})).filter(x=>x.name&&order(x.name)>order(name)).sort((a,b)=>order(a.name)-order(b.name));
  return after[0]?.j??-1;
}
// 범위 조건과 실제 마지막 선의 지정 회차를 계산용 사본에 적용한다. 저장된 단계별 조건·비중·기록은 고치지 않는다.
// 재이탈 중에는 범위 밖 다음 선에도 같은 조건을 적용하고, 앞 재매수의 고정 종료선(체결한 plannedEndLine·resumeEndLine)도 지정 회차를 유지한다.
function etfRangeStages(r,stages,avg=Infinity){
  const range=etfRangeOf(r),names=etfRangeNames(stages,range);if(!range)return stages;
  const cycle=etfRebuyResume(r,stages),indices=cycle?etfRebuyStageIndices(stages,avg,range,cycle.bought?r.resumeEndLine:null,cycle.from):etfRebuyStageIndices(stages,avg,range,stages.some(stageTouched)?r.plannedEndLine:null);
  const prev=cycle?[r.plannedEndLine,r.resumeEndLine].map(name=>stages.findIndex(st=>st.name===name&&stageTouched(st))).filter(i=>i>=0&&!indices.includes(i)):[],ends=new Set([indices.at(-1),...prev]);
  // 같은 선의 다음 회차부터 재개하면 그 회차는 지정 회차가 작아도 남긴다.
  const rounds=i=>i===cycle?.from&&cycle.round?Math.max(range.lastRound||3,cycle.round+1):range.lastRound||3;
  return stages.map((st,i)=>names.includes(st.name)||indices.includes(i)?{...st,[etfRangeNextKey]:etfNextStage(stages,i,true),...(["up","down"].includes(range.condition)?{buyCondition:range.condition}:{}),...(ends.has(i)?{rounds:rounds(i)}:{})}:st);
}
function etfTrancheLevels(stages,est,i){
  const st=stages[i],rounds=etfRebuyRounds(st),j=etfNextStage(stages,i),next=stages[j],base=trancheLevels([st,next],[est[i],est[j]],0);
  if(etfRebuyCondition(st)==="down"){
    const p=Number(st.price)>0?Number(st.price):est[i],q=Number(next?.price)>0?Number(next.price):est[j],prices=lineThirds(p,q,"down");
    base.forEach((x,t)=>{if(t){x.step=prices.length>t;x.price=x.step?prices[t]:p;x.est=!(Number(st.price)>0)||x.step&&!(Number(next?.price)>0);}});
  }
  return base.map((x,t)=>{
    const override=t>0&&Number(st.prices?.[t])>0&&Number.isFinite(Number(st.prices[t]));
    if(override)return {...x,price:Number(st.prices[t]),est:false,step:true,manual:true};
    return rounds&&t>0&&!x.step?{price:null,est:true,step:true}:x;
  });
}
const etfStageCandidates = (stages,est,i) => etfTrancheLevels(stages,est,i).map((x,t)=>({t,...x})).filter(x=>stages[i].done?x.t===0:etfRebuyRounds(stages[i])?x.t<stages[i].rounds:x.t===0||x.step);
// 최대 범위 안에서 평균 손절가로 고른 실제 마지막 선의 lastRound까지 계획한다(평균 손절가 위 회차의 배분 제외는 rebuySummary).
// 다음 평균선의 도달 회차는 별도 단계이므로 포함하지 않는다. 조회 때 단계·기록을 삭제하거나 저장하지 않는다.
function etfRebuyPlanned(stages,est,avg=Infinity,range=null,lastLine=null,from=null,round=0){
  const out=[];
  for(const i of etfRebuyStageIndices(stages,avg,range,lastLine,from))for(const x of etfStageCandidates(stages,est,i))if(!(i===from&&x.t<round)&&(range||x.price>0&&!x.est||etfRebuyRounds(stages[i])))out.push([i,x.t]);
  return out.length||range?out:from==null?(stages.length?[[0,0]]:[]):from>=0?[[from,round]]:[];
}
// 옛 고정 계획의 단계 선택은 유지하되 평균 손절가 때문에 빠진 같은 단계의 후속 회차를 복구한다. 저장 기록은 변경하지 않는다.
// 재이탈 중에는 재개 지점 앞의 고정 계획을 쓰지 않고, 재이탈 뒤 첫 체결 때 고정한 계획(범위 없음: 재개 지점 이후 r.planned)만 따른다.
const etfResumeAfter = (cycle,i,t) => i>cycle.from||i===cycle.from&&t>=cycle.round; // 범위 없는 기록(저장 순서)의 재개 지점 이후 회차
function etfRebuyPlan(r,stages,est,started,avg=Infinity){
  const range=etfRangeOf(r),cycle=etfRebuyResume(r,stages);
  const allowed=etfRebuyPlanned(stages,est,avg,range,cycle?(cycle.bought?r.resumeEndLine:null):started?r.plannedEndLine:null,cycle?cycle.from:null,cycle?.round||0);
  const saved=cycle?cycle.bought&&cycle.from>=0&&storedPlan(r,stages)?.filter(([i,t])=>etfResumeAfter(cycle,i,t)):started&&storedPlan(r,stages);
  if(!saved?.length||range)return allowed;
  const out=[...saved]; // 고정한 옛 범위는 시세가 움직여도 줄이지 않는다. 새 범위를 저장하면 allowed만 적용한다.
  for(const i of new Set(out.map(x=>x[0])))for(const x of etfStageCandidates(stages,est,i))if((x.price>0&&!x.est||etfRebuyRounds(stages[i]))&&!out.some(([j,t])=>j===i&&t===x.t))out.push([i,x.t]);
  return out.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
}
// 비중은 단계별 상대 비중을 100%로 환산하고 그 단계의 회차에 균등 배분한다.
// 비중 없는 옛 설정은 회차 수에 비례(회차별 같은 금액). 완료·부분 체결에 예약한 금액은 재배분하지 않는다.
function etfRebuyWeights(stages,planned){
  const count=stages.map((_,i)=>planned.filter(x=>x[0]===i).length),total=count.reduce((n,v)=>n+v,0)||1;
  return stages.map((st,i)=>Number(st.weight)>0&&Number.isFinite(Number(st.weight))?Number(st.weight):count[i]*100/total);
}
function weightEtfRebuyTranches(stages,planned,list){
  if(!stages.some(st=>Number(st.weight)>0))return;
  const weights=etfRebuyWeights(stages,planned),open=list.filter(x=>!x.done&&!x.partial),available=open.reduce((n,x)=>n+x.amount,0);
  const w=x=>(weights[x.i]||100/Math.max(1,planned.length))/Math.max(1,planned.filter(([i])=>i===x.i).length),total=open.reduce((n,x)=>n+w(x),0);
  open.forEach(x=>{x.amount=total?available*w(x)/total:0;});
}
const futureRebuyQty = v => Number.isFinite(Number(v)) ? Math.max(0,Math.floor(Number(v))) : 0;
const futureRebuyOf = f => f?.rebuy&&typeof f.rebuy==="object"&&!Array.isArray(f.rebuy)?f.rebuy:{};
// 예전 '손절 환율 복귀' 방식(buyMode·returns[손절 회차])으로 체크한 재매수는 환율 복귀 때 다음 반등 단계에서 산 것과 같다.
// 읽을 때는 첫 미완료 단계에 합쳐 보여 주기만 하고(기록은 그대로), 처음 고칠 때 editFutureRebuy가 stages로 옮긴다. 옛 단계 이름 'N분봉'도 같은 방식(renamedStages).
function futureRebuyStages(r){
  const stages=Array.isArray(r.stages)?renamedStages(r.stages):defaultRebuy().stages,old=(Array.isArray(r.returns)?r.returns:[]).filter(x=>x?.done&&futureRebuyQty(x.contracts)>0);
  if(!old.length)return stages;
  const qty=old.reduce((n,x)=>n+futureRebuyQty(x.contracts),0),priced=old.filter(x=>Number(x.execPrice)>0),pq=priced.reduce((n,x)=>n+futureRebuyQty(x.contracts),0);
  const rec={done:true,contracts:qty,execPrice:pq?priced.reduce((n,x)=>n+futureRebuyQty(x.contracts)*Number(x.execPrice),0)/pq:null},i=stages.findIndex(x=>!x.done);
  return i<0?[...stages,{name:"손절 환율 복귀",price:0,...rec}]:stages.map((x,j)=>j===i?{...x,...rec}:x);
}
// 손절 기준 계약(화면의 '이탈 전 계약 수'): 직접 입력한 contracts가 있으면 그 값으로 고정한다(옛 기록 포함).
// 없으면 자동(futureRebuyAutoHold) = 지금 보유 + 이번 손절 계획에서 판 계약 − 그 뒤 재매수한 계약, 즉 손절하지 않았다면 지금 갖고 있을 계약이다.
// 이 계산만 보면 분할매수 체결은 보유로 바로 더해지고, 손절·재매수 체결은 보유와 판·재매수 계약이 함께 움직여 기준이 바뀌지 않는다.
// 다만 화면에서는 이탈 전 계약 수가 자동이고 이번 손절에 체결이 있으면, 분할매수·재매수 체결로 보유가 늘 때 이어서 새 손절(cutRestart)을 저장해
// 그 시점 보유로 다시 짠다(futures-rebuy.js futureRestartOnBuy). 그래서 미복원 계약은 기준에서 빠지고, 재매수로 되찾으면 그때 다시 들어간다.
// 이어서 새 손절(cutRestart) 뒤에는 그때 보유가 기준이 된다(지난 손절·재매수는 빼고 센다).
function futureRebuyHold(f){
  const r=futureRebuyOf(f);return Object.hasOwn(r,"contracts")?futureRebuyQty(r.contracts):futureRebuyAutoHold(f);
}
// 손절·재매수는 체결 기록 기준으로 센다(판 계약·재매수 합계·cutRestart.rebought와 같은 기준). 보유 월물에 아직 반영하지 않은(month·manual 없는) 체결은
// 보유 월물을 기록대로 고친 값(보유 + 미반영 재매수 − 미반영 손절)으로 맞춰, 반영 전후·반영 순서와 관계없이 기준이 같다.
// 재매수는 futureRestartSplit으로 이번 손절을 되찾은 몫만 뺀다(지난 미복원 계약을 되찾은 몫은 보유가 늘어난 것으로 본다).
function futureRebuyAutoHold(f){
  const r=futureRebuyOf(f),open=x=>x&&!x.month&&!x.manual?futureRebuyQty(x.contracts):0,cuts=Array.isArray(r.cuts)?r.cuts:[];
  const fills=futureRebuyStages(r).flatMap(x=>x.done?[x]:(Array.isArray(x.buys)?x.buys:[]).filter(Boolean));
  const held=futureRebuyHeld(f)+fills.reduce((n,b)=>n+open(b),0)-cuts.reduce((n,c)=>n+open(c),0),sold=futureCutRecords(r).reduce((n,c)=>n+futureRebuyQty(c?.contracts),0);
  return Math.max(0,held+sold-futureRestartSplit(sold,futureRebought(r),futureCutRestart(r)).cutRebought);
}
// 재매수 체결 합계(체결 기록 기준, futureRebuySummary의 rebought와 같음).
function futureRebought(r){return futureRebuyStages(r).reduce((n,x)=>n+stageFills(x,"contracts").reduce((m,y)=>m+y.qty,0),0);}
// 재매수 나누기: 이어서 새 손절이 없으면 재매수 전부가 이번 손절을 되찾은 것(cutRebought)이다. 있으면 시작 뒤 재매수(since) 중
// 기록 때 지난 미복원 되찾기로 고정한 몫(restart.prior, since 이하)을 먼저 빼고, 나머지에서 이번 계획에서 판 계약(cutSold)까지가 cutRebought,
// 넘는 몫(priorRebought)은 지난 미복원 계약을 되찾은 것이라 보유가 늘어난 것으로 본다. 고정한 몫 덕분에 뒤에 손절이 체결돼도 귀속이 바뀌지 않는다.
// prior가 없는 옛 기록은 since 중 cutSold까지를 cutRebought로 읽는다(이 규칙 이전과 같은 값).
const futureRestartSplit = (cutSold,rebought,restart) => {
  if(!restart)return {cutRebought:rebought,priorRebought:0};
  const since=Math.max(0,rebought-restart.rebought),fixed=restart.prior==null?0:Math.min(restart.prior,since),cut=Math.min(cutSold,since-fixed);
  return {cutRebought:cut,priorRebought:since-cut};
};
// 이어서 새 손절 뒤 재매수 q계약을 기록하기 직전에 부른다(입력 때만): 이번 손절의 미복원(cutSold − cutRebought)까지는 이번 손절 되찾기,
// 넘는 몫은 지난 미복원 되찾기로 보고 지금까지의 지난 몫(priorRebought)과 합쳐 cutRestart.prior에 고정한다. 그래야 뒤에 손절이 체결돼도 이탈 전 계약 수·목표가 줄지 않는다.
function futureRestartAttribute(f,q){
  const r=futureRebuyOf(f);if(!futureCutRestart(r)||!(q>0))return;
  const s=futureRebuySummary(f);r.cutRestart.prior=s.priorRebought+Math.max(0,q-Math.max(0,s.cutSold-s.cutRebought));
}
// 이어서 새 손절 뒤 재매수를 해제·축소해 재매수 합계가 시작 때보다 줄면 cutRestart.rebought를 그 합계로 낮춘다(입력 때만).
// 그러지 않으면 다시 산 재매수가 시작 전 몫으로 묻혀 자동 이탈 전 계약 수가 부푼다.
// 지난 미복원 몫(cutRestart.prior)은 합계만 두므로 시작 뒤 재매수 합계(since)를 넘을 때만 since로 낮춘다.
// 한계: 해제한 체결이 어느 몫이었는지 저장하지 않아, 이번 손절 재매수가 남아 있는데 지난 미복원 쪽 재매수를 먼저 해제하면 prior가 그대로 남아 기준이 높게 남을 수 있다.
function futureRestartFit(f){
  const r=futureRebuyOf(f);if(!futureCutRestart(r))return;
  const n=futureRebought(r);if(r.cutRestart.rebought>n)r.cutRestart.rebought=n;
  const since=Math.max(0,n-r.cutRestart.rebought);if(Number.isInteger(r.cutRestart.prior)&&r.cutRestart.prior>since)r.cutRestart.prior=since; // since를 넘는 prior만 since로 낮춘다
}
// 지금 보유 계약: 보유 월물 + 보유에 아직 합치지 않은 분할매수 체결.
function futureRebuyHeld(f){
  const held=(Array.isArray(f?.positions)?f.positions:[]).reduce((n,p)=>n+futureRebuyQty(p.contracts),0);
  return held+(Array.isArray(f?.levels)?f.levels:[]).flatMap(l=>Array.isArray(l.tranches)?l.tranches:[]).filter(t=>t.completed&&!t.mergedMonth).length;
}
// 손절 목표 = floor(이탈 전 계약(futureRebuyHold) × sellPct/100). 비중은 0~100%, 옛 기록·빈 입력은 50%; 읽을 때 필드를 만들지 않는다.
const futureRebuySellPct = f => {const raw=futureRebuyOf(f).sellPct,v=Number(raw);return raw==null||raw===""||!Number.isFinite(v)||v<0||v>100?50:v;};
const futureCutGoal = (f,pct=futureRebuySellPct(f),hold=futureRebuyHold(f)) => Math.floor(hold*pct/100+1e-9);
// 손절 하단선도 현물 시·일·주·월선. 봉이 없으면 기존 필드만으로 시세 대기 상태를 기록한다.
const futureFloorLine = name => movingLineName(name);
// 이어서 새 손절(cutRestart = {at, rebought}, 입력 때만 생성: futures-rebuy.js futureRestartCuts): cuts[at]부터가 이번 손절 계획이다.
// at 앞의 지난 손절 기록은 손절 목표·회차·보유 칸에서 빼고, 판 계약·평균 손절가·미복원 계약(재매수)에는 그대로 더한다.
// rebought = 이어서 시작할 때까지 재매수한 계약(보유 칸 계산용). 없거나 잘못된 값이면 null로 읽어 옛 기록과 같게 계산한다.
// prior = 시작 뒤 재매수 중 지난 미복원 계약을 되찾은 것으로 기록 때 고정한 계약(futureRestartAttribute, 첫 재매수 기록 때 생성). 없으면(옛 기록) 읽을 때 나눈다.
const futureCutRestart = r => {
  const x=r?.cutRestart,at=Math.min(Number.isInteger(x?.at)?x.at:0,Array.isArray(r?.cuts)?r.cuts.length:0);
  return at>0?{at,rebought:Number.isInteger(x.rebought)&&x.rebought>0?x.rebought:0,...(Number.isInteger(x.prior)&&x.prior>=0?{prior:x.prior}:{})}:null;
};
const futureCutRecords = r => (Array.isArray(r?.cuts)?r.cuts:[]).slice(futureCutRestart(r)?.at||0); // 이번 손절 계획의 기록(cuts 위치는 at부터)
// 지난 손절 체결 {qty, price}: 체결 환율, 없으면 회차 환율(futureCutPlan의 평균 손절가 계산과 같은 순서).
const futureCutPrior = r => (Array.isArray(r?.cuts)?r.cuts:[]).slice(0,futureCutRestart(r)?.at||0).filter(Boolean)
  .map(c=>({qty:futureRebuyQty(c.contracts),price:Number(c.price)>0?Number(c.price):Number(c.targetPrice)>0?Number(c.targetPrice):0})).filter(c=>c.qty>0);
// 신저점~하단(직접 가격, 또는 하단선 시세로 채운 floorPrice)을 고르게 나눠 손절 목표 계약만 손절. 회차 수≤목표 계약, 1회면 하단.
// 하단선 시세를 아직 못 받아 하단이 비었거나 신저점 이상이면 기록한 회차만 남고(ready false) 하단선이 움직이면 기록 없는 회차만 새 하단으로 다시 나눈다.
// 채운 뒤 그 선 시세가 빠지면 fillPrices가 마지막 floorPrice를 남기므로 그 하단으로 회차·알림을 이어 간다(화면 표시는 futures-rebuy.js futureFloorStale).
// cuts[i] = 체결 기록 {contracts, price, targetPrice}. 부분 체결만 partial·plannedQty(그 회차 계획 계약)로 남은 계약을 그 회차에 고정한다(입력 때 생성).
// partial 없는 기록(옛 기록 포함)은 완료로 읽는다. 부분 체결 회차의 남은 계약은 손절 목표 안에서만 남기고(넘으면 줄이고, 0이면 완료로 읽음),
// 회차 결과의 qty는 체결(기록 없는 회차는 배정) 계약, plannedQty는 기록한 회차의 계획 계약이다.
// 체결량 수정 후 남은 목표는 기록 없는 회차의 원래 비중으로 재배분; 기존 체결은 유지.
// 모든 회차 체결 뒤 목표를 늘렸으면 남은 수량을 하단의 추가 회차에 배정한다.
// 이어서 새 손절이면 cuts[at]부터 1회로 다시 나눈다. k(1부터)는 언제나 cuts 위치 + 1이고(체크·알림 키), round는 이번 계획의 회차 번호(at이 있을 때만).
function futureCutPlan(f){
  const r=futureRebuyOf(f),low=Number(r.lowPrice)||0,floor=Number(r.floorPrice)||0,hold=futureRebuyHold(f),goal=futureCutGoal(f),records=futureCutRecords(r),at=futureCutRestart(r)?.at||0;
  const valid=Number.isFinite(low)&&Number.isFinite(floor)&&low>floor&&floor>0&&goal>0;
  const lastDone=records.reduce((n,c,i)=>c?i+1:n,0),sold=records.reduce((n,c)=>n+futureRebuyQty(c?.contracts),0);
  let rest=Math.max(0,goal-sold);
  const open=Array.from({length:lastDone},(_,i)=>{const c=records[i],x=c?.partial===true?Math.min(rest,Math.max(0,futureRebuyQty(c.plannedQty)-futureRebuyQty(c.contracts))):0;rest-=x;return x;});
  let n=Math.max(lastDone,valid?Math.min(60,Math.max(1,futureRebuyQty(r.steps)||10),goal):0);
  const finished=lastDone>0&&Number(records[lastDone-1]?.targetPrice)===floor&&Array.from({length:lastDone},(_,i)=>records[i]).every(Boolean);
  if(valid&&rest>0){if(finished)n=lastDone+1;else if(Array.from({length:n},(_,i)=>records[i]).every(Boolean))n++;}
  const nominal=i=>Math.round(goal*(i+1)/n)-Math.round(goal*i/n),weights=Array.from({length:n},(_,i)=>records[i]?0:nominal(i)),openWeight=weights.reduce((a,b)=>a+b,0);
  let pending=0,left=hold;
  return Array.from({length:n},(_,i)=>{
    const rec=records[i],target=valid?(n===1?floor:low-(low-floor)*i/(n-1)):0,price=Number(rec?.targetPrice)>0?Number(rec.targetPrice):target;
    const before=pending;pending+=weights[i];
    const qty=rec?futureRebuyQty(rec.contracts):valid&&openWeight?Math.round(rest*pending/openWeight)-Math.round(rest*before/openWeight):0,extra=rec?open[i]:0;
    left=Math.max(0,left-qty-extra);
    return {k:at+i+1,...(at?{round:i+1}:{}),price,qty,left,done:!!rec&&!extra,...(rec?{recorded:true,plannedQty:qty+extra}:{}),...(extra?{partial:true}:{}),execPrice:Number(rec?.price)>0?Number(rec.price):null};
  });
}
// 회차에 남은 손절 계약: 부분 체결은 계획 − 체결, 기록 없는 회차는 배정 계약, 완료는 0.
const futureCutRest = c => c.done?0:c.recorded?c.plannedQty-c.qty:c.qty;
const futureRebuyLineRank = name => MA_UNITS.indexOf(movingLineUnit(name))*500+parseInt(name);
// 시작선을 따로 고른 기록만 시·일·주·월/기간 순으로 계산한다. 저장 배열의 위치는 체결·알림 키이므로 옮기지 않는다.
// 시작선이 없던 옛 기록은 기존 순서 그대로. 선택한 선이 아직 없으면 앞 단계로 되돌아가지 않고 대기한다.
function futureRebuyStageIndices(r,stages){
  const start=movingLineName(r.startLine),last=movingLineName(r.endLine),rank=futureRebuyLineRank;
  if(!r.startLine)return stages.map((_,i)=>i).filter(i=>!stages[i].rebuyEnd&&!stages[i].directRebuy&&(!last||movingLineName(stages[i].name)&&rank(stages[i].name)<=rank(last)));
  if(!start||!stages.some(x=>movingLineName(x.name)===start))return [];
  return stages.map((x,i)=>({i,name:movingLineName(x.name)})).filter(x=>x.name&&rank(x.name)>=rank(start)&&(!last||rank(x.name)<=rank(last)))
    .sort((a,b)=>rank(a.name)-rank(b.name)||a.i-b.i).map(x=>x.i);
}
// 전체 체크 초기화나 명시적 새 선물 계획을 저장할 때만 새 세대 표지를 둔다. 개별 정정·취소·복원·이어서 손절은 같은 세대다.
const newRebuyStopEpoch = () => globalThis.crypto?.randomUUID?.()||
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
const rebuyStopEpoch = r => r?.stopEpoch!==undefined&&rebuyStopEpochValid(r.stopEpoch)?r.stopEpoch:undefined;
// 상태 표지는 원본 손절 슬롯만 센다. 선물의 이전 회차도 포함하며 재이탈 편집만으로 새 체결로 보지 않는다.
function rebuyStopState(record,sellAvg,currentPrice,quantity="shares",splitContext){
  const cur=Number(currentPrice),above=Number.isFinite(cur)&&cur>0&&Number.isFinite(sellAvg)&&sellAvg>0&&cur>sellAvg;
  let count=0,last=0,sold=0,lastQty=0,lastShares;
  const shareCuts=quantity==="shares"?[]:undefined;
  if(Array.isArray(record?.cuts))record.cuts.forEach((cut,i)=>{
    const raw=Number(cut?.[quantity]),floor=Math.floor(raw),qty=quantity==="shares"&&raw>0?Math.max(1,floor):floor;
    if(Number.isSafeInteger(qty)&&qty>0){
      count++;last=i+1;sold+=qty;lastQty=qty;lastShares=raw===qty?undefined:raw;
      if(shareCuts)shareCuts[i]=raw;
    }
  });
  const scope=shareCuts&&splitContext?{ticker:rebuyStopTicker(record),id:record.id??`#${splitContext.index}`,log:splitContext.log}:undefined;
  const units=scope&&count?rebuyCutUnits(scope,last):undefined;
  return {above,cutMark:count?{count,last,sold,lastQty}:null,stopEpoch:rebuyStopEpoch(record),units,lastShares:shareCuts?lastShares:undefined,shareCuts,scope};
}
function rebuyCutUnitSteps(scope,slot,includeUnlisted=false){
  const key=`cut:${scope?.id}:${slot-1}`,legacyKeys=scope?.id==="legacy-0"?[`cut:#0:${slot-1}`,`cut::${slot-1}`]:[];
  const steps=[];
  for(const x of Array.isArray(scope?.log)?scope.log:[]){
    if(x?.ticker!==scope.ticker||!x.planner||x.dismissed)continue;
    if(!Array.isArray(x.plannerTrades)||x.plannerTrades.includes(key))steps.push(x);
    // 옛 무명 단일 카드의 체결 키는 #0(누락/null) 또는 빈 ID, 목록 이전 뒤에는 legacy-0이다. 같은 종목의 별칭 이력은 버리지 않되 소유가 확실하지 않아 새 환산 근거로 쓰지 않는다.
    else if(legacyKeys.some(alias=>x.plannerTrades.includes(alias)))steps.push({...x,uncertainUnit:true});
    else if(includeUnlisted)steps.push({...x,unlistedUnit:true});
  }
  return steps;
}
const rebuyCutUnits=(scope,slot)=>cleanRebuyCutUnits(rebuyCutUnitSteps(scope,slot).map(x=>[x.id,x.from,x.to,!!x.uncertainUnit||!Array.isArray(x.plannerTrades)]));
const rebuySplitShares=(qty,from,to)=>Number((qty*(to/from)).toFixed(6));
// 옛 기억은 정수 부분만 보관했다. 마지막 슬롯은 [lastQty,lastQty+1), 뒤 슬롯은 [0,1)일 수 있다.
// 기억일(한국 날짜) 이전 적용은 이미 기억의 단위다. 다음날 이후 이 슬롯에 명시 적용한 분할은 반드시 환산한다.
// 당일엔 적용 순서의 가능한 접미사, 범위 불명 이력·ID 별칭은 적용/미적용 중 큰 쪽을 택한다. 단계별 6자리 반올림 뒤 경계값은 포함한다.
function rebuyLegacyCutExceeded(state,slot,qty,initialBound,dayStart){
  if(!(qty>0))return false;
  let upper=initialBound,inclusive=false,seenDay=false,seenLater=false;
  for(const {from,to,appliedAt,plannerTrades,uncertainUnit} of rebuyCutUnitSteps(state.scope,slot)){
    const at=Date.parse(appliedAt),sameDay=at>=dayStart&&at<dayStart+864e5,later=at>=dayStart+864e5;
    if(at<dayStart){
      if(seenDay||seenLater)return false; // 시계가 날짜 경계를 거슬렀다면 단위 순서를 확정할 수 없다.
      continue;
    }
    if(sameDay&&seenLater)return false;
    seenDay||=sameDay;seenLater||=later;
    if(![from,to].every(n=>Number.isInteger(n)&&n>=1&&n<=1000))return false;
    const adjusted=rebuySplitShares(upper,from,to);
    if(!Number.isFinite(adjusted)||adjusted>Number.MAX_SAFE_INTEGER)return false;
    const applies=(sameDay||later)&&Array.isArray(plannerTrades)&&!uncertainUnit;
    if(applies||adjusted>=upper){upper=adjusted;inclusive=true;}
    // 당일의 어느 이력 직후에 기억했는지는 모른다. 다음날 반영 전까지 당일 접미사만 환산할 후보를 남긴다.
    if(sameDay&&initialBound>upper){upper=initialBound;inclusive=false;}
  }
  return qty>upper||qty===upper&&!inclusive;
}
function rebuyLegacyStopHeld(previous,state){
  const {last,lastQty}=previous.cutMark,shares=state.shareCuts;
  const dayStart=Date.parse(previous.since)-9*36e5;
  if(state.units===null)return true;
  for(let i=shares.length-1;i>=last;i--){
    if(rebuyLegacyCutExceeded(state,i+1,shares[i],1,dayStart))return false;
  }
  return !Number.isSafeInteger(lastQty)||!rebuyLegacyCutExceeded(state,last,shares[last-1],lastQty+1,dayStart);
}
// 같은 회차의 기억 수량을 현재 플래너 단위로 환산한다. 기억에 이미 포함된 무명 카드 이력은
// 동일 id·비율·순서로 남았을 때만 legacy-0 이전 뒤에도 같은 단위로 본다.
// 후속 별칭·범위 불명, 또는 기억일 이후 같은 종목의 슬롯 키 누락은 적용/미적용 중 큰 수량만 비교한다.
// 키가 없는 이력은 체크 제외와 삭제 슬롯을 구분할 수 없다. 새 형식만 이 보호를 적용하며 저장한 단위 목록은 바꾸지 않는다.
function rebuyStopComparableQty(previous,state){
  let qty=previous.cutShares??previous.cutMark.lastQty;
  if(!Number.isFinite(qty)||state.units===null)return null;
  const old=previous.cutUnits,now=state.units;
  if(now===undefined)return old===undefined?qty:null;
  if(old===undefined)return now.length?null:qty;
  let aliases;
  if(old.length>now.length||old.some(([id,from,to,uncertain],i)=>{
    const [nextId,nextFrom,nextTo,nextUncertain]=now[i];
    if(id!==nextId||from!==nextFrom||to!==nextTo)return true;
    if(uncertain===nextUncertain)return false;
    aliases??=new Set(rebuyCutUnitSteps(state.scope,state.cutMark.last).filter(x=>x.uncertainUnit).map(x=>x.id));
    return uncertain||!aliases.has(id);
  }))return null;
  const steps=rebuyCutUnitSteps(state.scope,state.cutMark.last,true);
  const ids=new Set(old.map(([id])=>id)),anchor=old.length?steps.findIndex(x=>x.id===old.at(-1)[0]):-1;
  const dayStart=Date.parse(previous.since)-9*36e5;
  const phase=at=>at<dayStart?0:at<dayStart+864e5?1:2;
  let lastPhase=anchor<0?0:phase(Date.parse(steps[anchor].appliedAt));
  for(const x of steps.slice(anchor+1)){
    const {id,from,to,appliedAt,plannerTrades,uncertainUnit,unlistedUnit}=x,at=Date.parse(appliedAt);
    if(Number.isFinite(at)){
      const order=phase(at);
      if(order<lastPhase)return null; // 기억일 경계를 거슬렀으면 이력 순서를 추정하지 않는다.
      lastPhase=order;
    }
    if(unlistedUnit&&at<dayStart)continue; // 기억일 전의 키 누락은 새 분할의 근거가 아니다.
    if(ids.has(id)||!cleanRebuyCutUnits([[id,from,to,false]]))return null;
    ids.add(id);
    const adjusted=rebuySplitShares(qty,from,to);
    if(!Number.isFinite(adjusted)||adjusted>Number.MAX_SAFE_INTEGER)return null;
    const uncertain=unlistedUnit||uncertainUnit||!Array.isArray(plannerTrades)||!(at>=dayStart);
    qty=uncertain?Math.max(qty,adjusted):adjusted;
  }
  return qty;
}
// 다른 세대의 기억은 적용하지 않는다. 옛 표지와 옛 기록처럼 양쪽 다 세대가 없으면 같은 세대로 본다.
// 같은 세대의 전부 취소는 무효. 기억보다 뒤의 손절 또는 같은 마지막 회차에서 당시 수량을 넘기면 해제한다.
// 수량 표지 없는 옛 기억은 뒤 회차만 해제. 기억을 낮추지 않아 삭제 후 당시 수량까지 복구하거나 앞 회차를 고쳐도 유지한다.
// 같은 마지막 회차를 당시보다 늘린 수량 정정은 실제 추가 체결과 구별되지 않는다. 남은 손절 체결이 막히지 않도록 같은 기준으로 해제한다.
function rebuyStopHeld(previous,state){
  const now=state.cutMark,old=previous?.cutMark;
  if(!now||!old||previous.stopEpoch!==state.stopEpoch)return false;
  if(state.shareCuts&&previous.cutUnits===undefined)return rebuyLegacyStopHeld(previous,state);
  if(now.last>old.last)return false;
  if(now.last<old.last)return true;
  const baseline=rebuyStopComparableQty(previous,state);
  return baseline===null||(state.lastShares??now.lastQty)<=baseline;
}
function nextRebuyStop(previous,state,since){
  if(!state.cutMark)return null;
  if(rebuyStopHeld(previous,state))return previous;
  const {last,sold}=state.cutMark;
  return state.above&&state.units!==null&&last<=10000&&Number.isSafeInteger(sold)&&rebuyStopDateValid(since)?{cutMark:state.cutMark,since,...(state.stopEpoch?{stopEpoch:state.stopEpoch}:{}),...(state.units?{cutUnits:state.units,...(state.lastShares===undefined?{}:{cutShares:state.lastShares})}:{})}:null;
}
// 키는 알림의 ID·legacy 순번과 같은 원본을 쓰되 선물 고정 키와 분리한다. 중복 키는 기억을 연결하지 않는다.
const rebuyAlertItemId=(r,i)=>String(r.id||`legacy-${i}`);
const rebuyStopItemKey=(r,i)=>`etf:${rebuyAlertItemId(r,i)}`;
const rebuyStopTicker=r=>String(r.ticker||"").trim().toUpperCase();
function rebuyStopHistory(data,prices){
  const memory=prices?.rebuyStops===undefined?null:cleanRebuyStops(prices.rebuyStops),items=rebuyItems(data);
  const keys=items.map(rebuyStopItemKey),counts=new Map();
  for(const key of keys)counts.set(key,(counts.get(key)||0)+1);
  return {future:memory?.futures??null,etf:(r,i)=>counts.get(keys[i])===1&&memory?.[keys[i]]?.ticker===rebuyStopTicker(r)?memory[keys[i]]:null,
    etfKey:i=>counts.get(keys[i])===1&&rebuyStopKeyValid(keys[i])?keys[i]:null,split:i=>({log:data?.splitLog,index:i})};
}
// 신규 기억은 이번 파일의 유효한 종가로만 만든다. 표시용으로 남은 Records의 이전 현재가·다른 종류·오래된 응답은 근거가 아니다.
// 기존 기억 유지/새 손절·전부 취소 판단은 시세 누락과 무관하다. fillPrices의 기존 저장값/직접 입력 보호는 따로 유지한다.
function rebuyStopPublishedPrice(record,quote,prices,kind,digits,since){
  const at=Date.parse(prices?.updatedAt);
  if(quote?.kind!==kind||quote.stale||!rebuyStopDateValid(quote.asOf)||!Number.isFinite(quote.close)||
    !Number.isFinite(at)||at<(Date.parse(record?.auto?.at)||0)||!rebuyStopDateValid(since))return null;
  // 기준일은 파일의 한국 날짜 및 수집 판단일보다 늦을 수 없고, 기존 시세 경고 범위를 넘으면 기록을 새로 만들지 않는다.
  const day=Math.floor(Math.max(at+9*36e5,Date.parse(since))/864e5),age=day-Date.parse(quote.asOf)/864e5;
  if(age<0||age>PRICE_STALE_DAYS)return null;
  return priceRound(quote.close,digits);
}
// 수집기 계약(DOM 없음): buildRebuyStops(records, 이번 원본 시세, 이전 시세의 rebuyStops, "YYYY-MM-DD").
// 반환한 맵을 이번 etf-planner-prices.json 최상위 rebuyStops에 싣고 그 시세로 buildTradeAlertRules를 실행한다.
// {futures | "etf:<기존 알림 ID>": {cutMark:{count,last,sold,lastQty},since[,stopEpoch][,ticker,cutUnits[,cutShares]]}}. ETF의 ticker는 종목 교체·순번 교차를 막고, cutUnits는 마지막 손절 슬롯에만 해당하는 [이력 id, 전, 후, 범위 불명] 목록이다.
// 이 함수와 알림 산출기 모두 입력을 수정하지 않는다. 현재가가 평균 위인 첫 순간에는 상승 회차만 중지하고, 게시한 기억을 읽는 회차는 방향과 무관하게 중지한다.
function buildRebuyStops(data,priceDoc,previous,since){
  const copy=JSON.parse(JSON.stringify(data||{})),prices=priceDoc?(priceDoc.format===PRICE_FORMAT?priceDoc:slimPrices(priceDoc)):null;
  if(prices)fillPrices(copy,prices);
  const history=rebuyStopHistory(copy,{rebuyStops:previous}),out=Object.create(null);
  const f=copy.futures;
  if(f?.rebuy){
    const r=futureRebuyOf(f),close=rebuyStopPublishedPrice(r,futureDecisionEntry(prices),prices,"현물환율",2,since);
    const rec=nextRebuyStop(history.future,rebuyStopState(r,futureRebuySummary(f).sellAvg,close,"contracts"),since);
    if(rec)out.futures=rec;
  }
  for(const [i,r] of rebuyItems(copy).entries()){
    const key=history.etfKey(i),ticker=rebuyStopTicker(r);if(!key||!rebuyStopTickerValid(ticker))continue;
    const kind=usTicker(ticker)?"해외":"국내",close=rebuyStopPublishedPrice(r,stockEntry(prices,ticker),prices,kind,quoteDigits(ticker,kind==="해외"?"USD":"KRW"),since);
    const rec=nextRebuyStop(history.etf(r,i),rebuyStopState(r,rebuySummary(r).sellAvg,close,"shares",history.split(i)),since);
    if(rec)out[key]={...rec,ticker};
  }
  return cleanRebuyStops(out)??Object.create(null);
}
// 중지는 배분 이후에 표시·도달·알림만 막는다. 실제 입력이나 체결분, 가격 상한 제외는 건드리지 않는다.
function rebuyApplyStop(summary,record,previous,direction,quantity,splitContext){
  const stopState=rebuyStopState(record,summary.sellAvg,record.currentPrice,quantity,splitContext),remembered=rebuyStopHeld(previous,stopState);
  let stopped=false;
  for(const x of summary.tranches)if(!x.done&&x.amount>0&&(remembered||stopState.above&&direction(x)!=="down")){x.paused=true;stopped=true;}
  return {...summary,stopState,...(stopped?{rebuyPaused:true,...(remembered?{rebuyStopMemory:previous}:{})}:{})};
}
// 판 계약(부분 체결 포함)만 복원. 평균 손절 환율은 실제 체결(없으면 회차 환율)의 계약 가중평균. doneCuts는 완료 회차, filledCuts는 체결 기록이 있는 회차 수.
// 이어서 새 손절이면 sold·평균 손절 환율·rest는 지난 손절까지 포함하고, cutSold(손절 목표와 비교)·cutRebought·held(보유 칸)는 이번 계획부터 센다.
// cells = 보유 칸 수(이탈 전 계약 수, 이탈 전 계약 수를 고정했는데 지난 미복원 계약을 되찾았으면 그만큼 더함). held는 0~cells(손절 체결이 목표를 넘어도 칸 수는 이탈 전 계약 수).
// 종료가격 미지정은 시작선 이후의 연속한 평균 손절가 이하 회차(rebuyPlanned)에 남은 계약을 splitWhole로 배분한다.
// 종료가격 지정은 그 가격 미만의 회차 + 종료가격 도달 1회에만 배분하며, 범위 밖 다음 단계로 넘어가지 않는다.
// 종료 이동평균선 지정은 시작선~종료선을 포함한 범위에만 배분하며, 종료선은 도달 1회만 쓴다. 종료가는 그 선의 시세를 따라 움직인다.
// 시작·종료선 중 시세가 없는 선은 추정하거나 이전 기준으로 대체하지 않고 배분·판정·알림을 기다린다.
// 계약보다 회차가 많으면 체결한 계획 회차까지 포함해 첫·끝을 포함해 순서상 고르게 고른다(1계약이면 종료가격, 아래 배분 주석). 기존 체결은 범위 밖이어도 보존한다.
// 시작선 이전 체결은 수량·가격·월물과 함께 유지하며 신규 배분만 제외한다. 실제 시작선 시세가 없으면 배분·판정·알림 대기.
// 범위 변경 때 미체결 고정 계획을 다시 계산한다. 시세 변동은 고정 회차를 유지하되 지정 종료가격 밖으로는 배분하지 않는다.
// 재매수 시작 뒤에도 남은 손절은 기존 목표·회차 환율로 이어 가고, 추가로 판 계약은 남은 재매수에 더한다. 보유/정산손익은 건드리지 않음.
// 어느 방식이든 평균 손절가 위 회차는 배분한 뒤 제외한다(rebuyAboveAvg, above = 뺀 계약 수).
function futureRebuySummary(f,previousStop=null,signalPrice=undefined){
  const r=futureRebuyOf(f),hold=futureRebuyHold(f),sellPct=futureRebuySellPct(f),goal=futureCutGoal(f),cuts=futureCutPlan(f),filled=cuts.filter(c=>c.recorded),cur=Number(signalPrice??r.currentPrice)||0;
  const raw=futureRebuyStages(r),endLine=movingLineName(r.endLine),hasEnd=!!r.endLine||Number(r.endPrice)>0;
  const endIndex=endLine?raw.findIndex(x=>movingLineName(x.name)===endLine):hasEnd?raw.findLastIndex(x=>x.rebuyEnd===true):-1;
  const endPrice=endLine?(Number(raw[endIndex]?.price)>0?Number(raw[endIndex].price):null):Number(r.endPrice)>0?Number(r.endPrice):null;
  const stages=!endLine&&endIndex>=0?raw.map((x,i)=>i===endIndex?{...x,price:endPrice}:x):raw,fills=stages.map(x=>stageFills(x,"contracts").map(y=>!x.directRebuy&&!x.done&&x.buys[y.t]?.partial===true?{...y,partial:true,plannedQty:futureRebuyQty(x.buys[y.t].plannedQty)}:y)),all=fills.flat(),started=all.length>0;
  const restart=futureCutRestart(r),prior=futureCutPrior(r),cutSold=filled.reduce((n,c)=>n+c.qty,0),sold=cutSold+prior.reduce((n,c)=>n+c.qty,0),rebought=all.reduce((n,x)=>n+x.qty,0),rest=Math.max(0,sold-rebought);
  const sellAvg=sold?(filled.reduce((n,c)=>n+(c.execPrice||c.price)*c.qty,0)+prior.reduce((n,c)=>n+c.price*c.qty,0))/sold:null,{cutRebought,priorRebought}=futureRestartSplit(cutSold,rebought,restart),cells=hold+(Object.hasOwn(r,"contracts")?priorRebought:0),held=Math.min(cells,Math.max(0,hold-cutSold+cutRebought+(Object.hasOwn(r,"contracts")?priorRebought:0)));
  const base=futureRebuyStageIndices(r,stages),active=[...base.filter(i=>i!==endIndex),...(endIndex>=0?[endIndex]:[])],history=stages.map((_,i)=>i).filter(i=>!active.includes(i)&&fills[i].length),stageOrder=[...history,...active];
  const view=stageOrder.map(i=>stages[i]),lastBuy=[...all].reverse().find(x=>x.price>0),start=cur>0?cur:lastBuy?lastBuy.price:sellAvg||0;
  const prices=stageEstimates(view,start),est=stages.map((x,i)=>stageOrder.includes(i)?prices[stageOrder.indexOf(i)]:Number(x.price)>0?Number(x.price):null);
  const waitingStart=!!(r.startLine||hasEnd)&&(!base.length||!(Number(stages[base[0]].price)>0)),waitingEnd=!!endLine&&!(endPrice>0);
  const rangeError=r.endLine&&!endLine?"종료 기준선을 확인하세요.":endLine&&futureRebuyLineRank(endLine)<futureRebuyLineRank(r.startLine)?"종료 기준선은 시작선과 같거나 뒤에 있어야 합니다.":hasEnd?(endIndex<0&&!endLine?"종료가격 설정을 다시 저장하세요.":endPrice>0&&Number(stages[base[0]]?.price)>endPrice?"시작 기준가가 종료가격보다 높습니다. 시작선 또는 종료 기준을 수정하세요.":""):"";
  const saved=started&&storedPlan(r,stages)?.filter(([i])=>active.includes(i));
  let planned=waitingStart||waitingEnd||rangeError?[]:saved?.length?saved:rebuyPlanned(active.map(i=>stages[i]),active.map(i=>est[i]),endPrice??sellAvg).map(([i,t])=>[active[i],t]);
  if(hasEnd&&!waitingStart&&!waitingEnd&&!rangeError){
    planned=planned.filter(([i,t])=>{const x=trancheLevels(view,prices,stageOrder.indexOf(i))[t];return i!==endIndex&&!x.est&&x.price>0&&x.price<endPrice;});
    planned.push([endIndex,0]);
  }
  const tranches=rebuyTranches(view,prices,stageOrder.map(i=>fills[i]),planned.map(([i,t])=>[stageOrder.indexOf(i),t]),rest,splitWhole,trancheLevels,!waitingStart&&!waitingEnd&&!rangeError&&!hasEnd);
  tranches.forEach(x=>{x.i=stageOrder[x.i];});
  tranches.forEach(x=>{if(x.done)x.amount=x.qty;});
  // 부분 체결 회차(buys[t].partial·plannedQty, setFutureBuyQty)는 계획 계약까지 남은 계약을 그 회차에 먼저 둔다(남은 재매수 안에서, 0이면 완료로 읽는다).
  let left=rest;
  for(const x of tranches)if(x.partial){x.amount=Math.min(left,Math.max(0,x.plannedQty-x.qty));left-=x.amount;if(!x.amount){x.done=true;delete x.partial;x.amount=x.qty;}}
  // 남은 계약은 체결한 계획 회차(부분 체결은 계획 계약)까지 포함한 회차 순서로 나눈 뒤 체결 회차의 몫을 빼서, 체결해도 남은 회차의 환율·계약이 처음 계획과 같다.
  // 종료 기준이 있고 계약이 회차보다 적으면 첫·끝을 포함해 순서상 고르게 고른 회차에 1계약씩(1계약이면 종료 회차), 그 밖은 splitWhole.
  // 체결 계약이 그 회차 몫과 다르면 차이만큼 남은 회차에서 앞(낮은 환율)부터 빼거나 고르게 더한다.
  const open=tranches.filter(x=>!x.done&&!x.partial);
  if(left>0&&open.length){
    const inPlan=new Set(planned.map(([i,t])=>`${i}:${t}`)),slots=tranches.filter(x=>!x.done&&!x.partial||inPlan.has(`${x.i}:${x.t}`)),n=slots.length;
    const total=left+slots.reduce((m,x)=>m+(x.partial?x.plannedQty:x.done?x.qty:0),0);
    const picked=hasEnd&&total<n?new Set(Array.from({length:total},(_,k)=>total===1?n-1:Math.round(k*(n-1)/(total-1)))):null,share=picked?slots.map((_,k)=>picked.has(k)?1:0):splitWhole(total,n);
    open.forEach(x=>{x.amount=share[slots.indexOf(x)];});
    let diff=left-open.reduce((m,x)=>m+x.amount,0);
    for(const x of open){if(diff>=0)break;const cut=Math.min(x.amount,-diff);x.amount-=cut;diff+=cut;}
    if(diff>0)splitWhole(diff,open.length).forEach((v,k)=>{open[k].amount+=v;});
  }else open.forEach(x=>{x.amount=0;});
  const above=rebuyAboveAvg(tranches,sellAvg);
  const plan=stages.map((x,i)=>tranches.reduce((n,y)=>y.i===i?n+y.amount:n,0));
  const skipped=rebuySkipped(view,prices,tranches.map(x=>({...x,i:stageOrder.indexOf(x.i)}))).map(x=>({...x,i:stageOrder[x.i]})).filter(x=>active.includes(x.i));
  const nextStages=stages.map((_,i)=>{const at=stageOrder.indexOf(i);return at<0?-1:stageOrder[at+1]??-1;});
  const summary={hold,sellPct,goal,cuts,stages,est,plan,tranches,skipped,active,stageOrder,nextStages,waitingStart,waitingEnd,endLine,hasEnd,endPrice,endIndex,rangeError,planKeys:planned.map(([i,t])=>[stages[i].name,t]),sold,cutSold,rebought,cutRebought,restart,rest,above,sellAvg,started,held,cells,priorRebought,doneCuts:cuts.filter(c=>c.done).length,filledCuts:filled.length,doneTranches:tranches.filter(x=>x.done).length,
    ready:Number(r.lowPrice)>Number(r.floorPrice)&&Number(r.floorPrice)>0&&goal>0,overSold:cutSold>goal,overBought:rebought>sold};
  return rebuyApplyStop(r.directPlan?futureDirectRebuySummary(r,summary):summary,r,previousStop,futureRebuyCondition,"contracts");
}
// 평균 손절가(avg) 위 회차는 사지 않는다(달러선물·ETF 공통): 안 산 회차는 배분을 0으로 두고 above로 표시해 도달·알림(amount > 0만)에서 빼고,
// 부분 체결 회차는 체결분만 완료로 읽는다(done: 체결분의 배분 — 선물은 계약 수, ETF는 금액). 뺀 몫은 다른 회차에 다시 나누지 않고 미복원으로 둔다
// (달러선물 환율 사다리 손익분기처럼 분할매수 계획만 반영). 기록은 바꾸지 않으며 뺀 몫(선물 계약·ETF 금액)을 돌려준다.
function rebuyAboveAvg(tranches,avg,done=x=>x.qty){
  let out=0;
  if(avg>0)for(const x of tranches){
    if(x.done||!(Number(x.price)>avg))continue;
    out+=x.amount;
    if(x.partial){x.done=true;delete x.partial;x.amount=done(x);}else{x.amount=0;x.above=true;}
  }
  return out;
}
// 직접 분할은 시작·종료 환율을 포함해 rounds회로 나누고, 평균 손절가 위 회차는 저장해도 제외한다(rebuyAboveAvg, 1회는 시작 환율).
// 상승 도달은 시작≤종료, 하락 도달은 시작≥종료. 가격은 소수 둘째 자리로 고정하고 수량은 splitWhole.
// directPlan.names가 이번 계획의 단계다. 각 단계는 1회만 사용하며 기존 stages 인덱스·체결·알림 키는 옮기지 않는다.
// 이번 계획의 계약 수에서 그 계획의 체결만 빼고, 전체 미복원 계약 수 안에서 잔량을 배정한다. 새 손절은 이번 계획의 한도를 늘리지 않는다.
// 이전 계획의 체결(부분 체결 포함)은 실제 체결만 완료 내역으로 남기고 미체결 잔량은 새 계획으로만 배분한다. 읽기는 원본을 바꾸지 않는다.
function futureDirectRebuySummary(r,s){
  const p=r.directPlan,active=Array.isArray(p?.names)?p.names.map(name=>s.stages.findIndex(x=>x.name===name)):[];
  const valid=p&&["up","down"].includes(p.condition)&&Number.isInteger(p.rounds)&&p.rounds>=1&&p.rounds<=60&&Number.isInteger(p.contracts)&&p.contracts>=p.rounds&&p.contracts<=10000
    &&Number.isFinite(p.startPrice)&&p.startPrice>0&&Number.isFinite(p.endPrice)&&p.endPrice>0&&(p.condition==="down"?p.startPrice>=p.endPrice:p.startPrice<=p.endPrice)
    &&active.length===p.rounds&&new Set(active).size===active.length&&active.every((i,k)=>i>=0&&s.stages[i].directRebuy===true&&s.stages[i].directRound===k+1&&Number.isFinite(s.stages[i].price)&&s.stages[i].price>0);
  const fills=s.stages.map(x=>stageFills(x,"contracts")),indices=valid?active:[],bought=indices.reduce((n,i)=>n+fills[i].reduce((m,x)=>m+x.qty,0),0);
  const target=valid?splitWhole(p.contracts,p.rounds):[];let left=valid?Math.min(s.rest,Math.max(0,p.contracts-bought)):0;
  const history=s.stages.map((_,i)=>i).filter(i=>!indices.includes(i)&&fills[i].length),tranches=history.flatMap(i=>fills[i].map(x=>({i,t:x.t,price:Number(s.stages[i].price)||x.price,est:false,step:false,done:true,qty:x.qty,execPrice:x.price,amount:x.qty})));
  indices.forEach((i,k)=>{
    const rec=fills[i].find(x=>x.t===0),qty=rec?.qty||0,amount=Math.min(left,Math.max(0,target[k]-qty));left-=amount;
    tranches.push({i,t:0,price:Number(s.stages[i].price)||0,condition:p.condition,est:false,step:false,done:!!rec&&!amount,qty,execPrice:rec?.price??null,amount:rec&&!amount?qty:amount,...(rec&&amount?{partial:true,plannedQty:qty+amount}:{})});
  });
  const above=rebuyAboveAvg(tranches,s.sellAvg),directRest=tranches.filter(x=>!x.done).reduce((n,x)=>n+x.amount,0),plan=s.stages.map((_,i)=>tranches.filter(x=>x.i===i).reduce((n,x)=>n+x.amount,0));
  return {...s,direct:true,directBought:bought,directRest,above,unplannedRest:Math.max(0,s.rest-directRest-above),active:indices,stageOrder:[...history,...indices],tranches,plan,skipped:[],planKeys:indices.map(i=>[s.stages[i].name,0]),waitingStart:false,waitingEnd:false,endLine:"",endPrice:null,endIndex:-1,hasEnd:false,
    rangeError:valid?"":"직접 분할 설정을 확인하세요.",doneTranches:tranches.filter(x=>x.done).length};
}
// 직접 분할 도달 조건은 화면·미리보기·서버 알림이 함께 사용한다. 이동평균 방식은 기존 상승 도달을 유지한다.
const futureRebuyCondition = x => x?.condition==="down"?"down":"up";
const futureRebuyReached = (x,cur) => !x.paused&&!x.done&&x.amount>0&&!x.est&&cur>0&&x.price>0&&(futureRebuyCondition(x)==="down"?cur<=x.price:cur>=x.price);
// 입력 때만 직접 계획과 고정 환율 단계를 만든다. 계약 수는 현재 미복원 수량 이하, 회차 수는 계약 수 이하·최대 60회다.
// 계획 변경은 체결 없는 직접 단계를 재사용하고, 이미 체결한 단계·월물·정산손익은 그대로 둔 채 새 미체결 계획을 만든다(총 80단계 한도).
function futureRebuyWithDirect(f,values){
  const startPrice=Number(values.startPrice),endPrice=Number(values.endPrice),rounds=Number(values.rounds),contracts=Number(values.contracts),condition=values.condition,s=futureRebuySummary(f);
  if(![startPrice,endPrice].every(x=>Number.isFinite(x)&&x>0)||![rounds,contracts].every(Number.isInteger)||rounds<1||rounds>60||contracts<rounds||contracts>s.rest||contracts>10000
    ||!["up","down"].includes(condition)||(condition==="down"?startPrice<endPrice:startPrice>endPrice))return null;
  const g=JSON.parse(JSON.stringify(f)),r=editFutureRebuy(g),slots=r.stages.map((x,i)=>x.directRebuy&&!stageTouched(x)?i:-1).filter(i=>i>=0),names=[];
  if(r.stages.length+Math.max(0,rounds-slots.length)>80)return null;
  for(let k=0;k<rounds;k++){
    const price=Math.round((rounds===1?startPrice:startPrice+(endPrice-startPrice)*k/(rounds-1))*100)/100;if(!(price>0))return null;
    let stage=r.stages[slots[k]];
    if(!stage){let n=1;while(r.stages.some(x=>x.name===`직접 재매수 ${n}`))n++;stage={name:`직접 재매수 ${n}`};r.stages.push(stage);}
    Object.assign(stage,{directRebuy:true,directRound:k+1,price});names.push(stage.name);
  }
  r.directPlan={startPrice,endPrice,rounds,contracts,condition,names};
  return g;
}
// futures.rebuy는 최초 입력 때만 생성한다(읽기/normalize는 생성·이전 안 함). 이탈 전 계약 수(contracts)는 직접 입력할 때만 저장하고, 없으면 자동(futureRebuyHold).
function editFutureRebuy(f){
  if(f.rebuy!==futureRebuyOf(f))f.rebuy={};
  const r=f.rebuy;
  if(!Array.isArray(r.cuts))r.cuts=[];
  r.stages=futureRebuyStages(r);delete r.returns;delete r.buyMode; // 예전 환율 복귀 방식 기록을 반등 단계로, 옛 이름 'N분봉'을 'N선'으로 옮김
  return r;
}
// 시작선·종료 기준(직접 가격/이동평균선) 편집용 사본. 새 단계는 뒤에 추가해 기존 체결·알림 인덱스와 다른 선물 설정을 보존한다.
// 종료가격을 비우면 필드만 지우고 그 단계의 체결은 남긴다. 체결한 종료 회차와 다른 범위를 저장하면 새 이름의 종료 회차에 남은 계약만 배분한다.
// 범위를 바꾼 입력에서만 고정 계획을 갱신한다. normalize·불러오기·시세 조회에서는 새 필드를 만들지 않는다.
function futureRebuyWithStart(f,name,entry=null,endText=futureRebuyOf(f).endLine??futureRebuyOf(f).endPrice??""){
  const line=movingLineName(name);if(!line)return null;
  const text=String(endText??"").trim(),endLine=movingLineName(text),endPrice=!text||endLine?null:Number(text);
  if(text&&!endLine&&(!Number.isFinite(endPrice)||endPrice<=0)||endLine&&futureRebuyLineRank(endLine)<futureRebuyLineRank(line))return null;
  const g=JSON.parse(JSON.stringify(f)),old=futureRebuyOf(f),r=editFutureRebuy(g),changed=!!old.directPlan||line!==movingLineName(old.startLine)||endLine!==movingLineName(old.endLine)||endPrice!==(Number(old.endPrice)>0?Number(old.endPrice):null);
  delete r.directPlan;
  const ensureLine=name=>{let stage=r.stages.find(x=>x.name===name);if(!stage){if(r.stages.length>=80)return null;stage={name,price:0,done:false,execPrice:null,contracts:null};r.stages.push(stage);}const price=futureSpotLine(entry,name);if(!(Number(stage.price)>0)&&price>0){stage.price=priceRound(price,2);(r.auto||={})[autoMark(name)]=stage.price;}return stage;};
  const stage=ensureLine(line);if(!stage)return null;
  const linePrice=x=>futureUnmarkedLine(r,autoMark(x.name),x.price)?futureSpotLine(entry,x.name):Number(x.price);
  const startPrice=linePrice(stage);
  r.startLine=line;
  if(endLine){
    const end=ensureLine(endLine);if(!end||linePrice(end)>0&&startPrice>linePrice(end))return null;
    r.endLine=endLine;delete r.endPrice;
  }else if(endPrice){
    if(startPrice>endPrice)return null;
    let end=r.stages.findLast(x=>x.rebuyEnd===true);
    if(!end||changed&&stageTouched(end)){
      if(r.stages.length>=80)return null;
      let n=1;while(r.stages.some(x=>x.name===`종료가격 ${n}`))n++;
      end={name:`종료가격 ${n}`,price:endPrice,rebuyEnd:true};r.stages.push(end);
    }
    end.price=endPrice;r.endPrice=endPrice;delete r.endLine;
  }else{delete r.endPrice;delete r.endLine;}
  if(changed){delete r.planned;if(futureRebuyBought(g))r.planned=futureRebuySummary(g).planKeys;}
  return g;
}
function futureRebuyBought(f){return futureRebuyStages(futureRebuyOf(f)).some(stageTouched);}
function futureRebuyLocked(f){const r=futureRebuyOf(f);return (Array.isArray(r.cuts)?r.cuts:[]).some(Boolean)||futureRebuyBought(f);} // 손절(지난 손절 포함) 또는 재매수 체결. 이번 계획의 체결 여부는 futureCutRecords
// 손절 기준(신저점·하단·하단선·이탈 전 계약 수·비중·분할 횟수)은 ETF 재매수처럼 손절 체결 뒤에도 바꿀 수 있다:
// 체결 기록(계약 수·회차 환율 targetPrice)은 그대로 두고 예정 회차만 새 기준으로 다시 나눈다(futureCutPlan).
// 새 손절 목표(이탈 전 계약 × 비중)가 이미 판 계약보다 작아지면 거절한다. 재매수 시작 뒤에도 같은 방식으로 바꿀 수 있다:
// 재매수 계획은 손절 기준이 아니라 실제 손절 체결(판 계약·평균 손절가)만 읽으므로 체결한 손절·재매수와 남은 재매수 회차는 그대로다.
// 비중을 비우면 필드를 지워 기본 50%로 돌아간다; 이 경우에도 이미 판 수량보다 목표가 작아지면 거절한다.
// 하단선(floorLine, futureFloorLine)을 고르거나 바꾸면 floorPrice와 자동 채움 표시(auto.floorPrice)를 지워 다음 시세 채우기를 기다리고,
// 빈 글자로 끄면 마지막 floorPrice를 직접 하단으로 남긴다. 직접 하단(floorPrice)을 넣으면 하단선을 끈다.
function setFutureRebuyField(f,key,text){
  if(!["lowPrice","floorPrice","floorLine","contracts","sellPct","steps","currentPrice"].includes(key))return false;
  if(key==="floorLine"){
    const line=futureFloorLine(text);if(text.trim()&&!line)return false;
    if(line===(futureRebuyOf(f).floorLine||""))return; // 그대로면 기록을 만들지 않는다
    const r=editFutureRebuy(f);if(r.auto)delete r.auto.floorPrice;
    if(line){r.floorLine=line;delete r.floorPrice;}else delete r.floorLine;
    return;
  }
  const empty=text.trim()==="",v=empty?0:Number(text);if(!Number.isFinite(v)||v<0)return false;
  const r=futureRebuyOf(f),sold=futureCutRecords(r).reduce((n,c)=>n+futureRebuyQty(c?.contracts),0); // 이번 손절 계획에서 판 계약
  if(key==="sellPct"&&(v>100||futureCutGoal(f,empty?50:v)<sold)||key==="contracts"&&futureCutGoal(f,futureRebuySellPct(f),empty?futureRebuyAutoHold(f):v)<sold)return false;
  if(key==="lowPrice"&&v>0&&Number(r.floorPrice)>0&&v<=Number(r.floorPrice)||key==="floorPrice"&&v>0&&Number(r.lowPrice)>0&&v>=Number(r.lowPrice))return false;
  if(key==="steps"&&(!Number.isInteger(v)||v<1||v>60)||key==="contracts"&&!Number.isInteger(v))return false;
  const edited=editFutureRebuy(f);if(v>0||(key==="contracts"||key==="sellPct")&&!empty)edited[key]=v;else delete edited[key]; // 이탈 전 계약 수를 비우면 자동
  if(key==="floorPrice"&&edited.floorLine){delete edited.floorLine;if(edited.auto)delete edited.auto.floorPrice;}
}
// 체크: 기록 없는 회차는 배정 계약, 부분 체결 회차는 계획 계약까지 채워 완료한다(setFutureCutQty). 해제는 그 회차 기록을 지운다.
// i는 cuts 위치(회차 k − 1). 지난 손절(이어서 새 손절의 at 앞)은 고치지 않는다.
function setFutureCutDone(f,i,on,executionPrice=null){
  const s=futureRebuySummary(f),c=s.cuts.find(x=>x.k===i+1);if(!c)return false;
  if(on)return c.done?false:setFutureCutQty(f,i,String(c.recorded?c.plannedQty:c.qty),executionPrice);
  if(!c.recorded||s.sold-c.qty<s.rebought)return false;editFutureRebuy(f).cuts[i]=null;
}
// 누적 체결 계약(1 이상 정수)을 기록한다. 회차 계획보다 적으면 partial·plannedQty로 남은 계약을 그 회차에 두고, 계획 이상이면 완료로 둔다.
// 새 기록은 회차 환율을 체결 환율로 남기며 재매수 시작 뒤에도 기록할 수 있다. 이번 계획의 손절 합계(cutSold)는 손절 목표 이하, 전체 손절 합계는 재매수 이상.
function setFutureCutQty(f,i,text,executionPrice=null){
  const qty=Number(text),s=futureRebuySummary(f),c=s.cuts.find(x=>x.k===i+1),had=c?.recorded?c.qty:0;
  if(!c||String(text).trim()===""||!Number.isInteger(qty)||qty<1||!c.recorded&&c.qty<1||s.cutSold-had+qty>s.goal||s.sold-had+qty<s.rebought)return false;
  const planned=c.recorded?c.plannedQty:c.qty,r=editFutureRebuy(f),rec=r.cuts[i]||(r.cuts[i]={contracts:qty,price:executionPrice??c.price,targetPrice:c.price});
  rec.contracts=qty;delete rec.partial;delete rec.plannedQty;if(qty<planned)Object.assign(rec,{partial:true,plannedQty:planned});
}
// 회차 체결 기록(옛 통째 기록은 단계 자체 — contracts·execPrice, 새 기록은 buys[t] — contracts·price). 고칠 수 있게 저장된 기록을 돌려준다.
function futureFillRec(f,i,t){const x=editFutureRebuy(f).stages[i];return !x?null:x.done?(t===0?[x,"execPrice"]:null):Array.isArray(x.buys)&&x.buys[t]?[x.buys[t],"price"]:null;}
// 회차 t를 체크하면 회차 가격(추정치면 현재 환율, 없으면 추정치)으로 기록한다. 첫 재매수 때 회차 계획(r.planned)을 고정한다.
// 체결 뒤 시작선을 바꿔 시세를 기다렸으면, 새 범위에서 처음 체결할 때 그때 채워진 회차 계획을 고정한다. 부분 체결 회차는 남은 계약까지 채워 완료한다.
function setFutureBuyDone(f,i,t,on,executionPrice=null,basis=f){
  const s=futureRebuySummary(basis),x=s.stages[i];if(!x)return false;
  if(on){
    const tr=s.tranches.find(y=>y.i===i&&y.t===t),qty=tr?.amount||0,cur=Number(futureRebuyOf(f).currentPrice)||0,round=v=>Math.round(v*100)/100,price=executionPrice??(tr&&tr.price>0&&!tr.est?round(tr.price):cur>0?cur:tr?.price>0?round(tr.price):0);
    if(tr?.partial){if(qty<1)return false;futureRestartAttribute(f,qty);const rec=futureFillRec(f,i,t)[0];rec.contracts=tr.qty+qty;delete rec.partial;delete rec.plannedQty;return;}
    if(!tr||tr.done||qty<1||qty>s.rest||!(price>0)||!Number.isFinite(price))return false;
    futureRestartAttribute(f,qty);
    const r=editFutureRebuy(f),st=r.stages[i];if(!s.started||r.startLine&&!(storedPlan(r,s.stages)||[]).some(([j])=>s.active.includes(j)))r.planned=s.planKeys;
    if(!Array.isArray(st.buys))st.buys=[];while(st.buys.length<t)st.buys.push(null);st.buys[t]={contracts:qty,price};
  }else{
    const r=editFutureRebuy(f),st=r.stages[i];
    if(st.done&&t===0)Object.assign(st,{done:false,contracts:null,execPrice:null});
    else if(Array.isArray(st.buys)&&st.buys[t]){st.buys[t]=null;while(st.buys.length&&!st.buys.at(-1))st.buys.pop();if(!st.buys.length)delete st.buys;}
    else return false;
    if(!r.stages.some(stageTouched))delete r.planned;
    futureRestartFit(f);
  }
}
// 산 회차의 누적 체결 계약(1 이상 정수, 재매수 합계는 판 계약 이하)을 고친다. 계획(체크한 계약, 부분 체결이면 plannedQty)보다 적으면
// partial·plannedQty로 남은 계약을 그 회차에 두고(입력 때 생성, 손절 setFutureCutQty와 같음), 계획 이상이면 완료로 둔다. 옛 통째 기록은 계약 수만 고친다.
function setFutureBuyQty(f,i,t,text){
  const qty=Number(text),s=futureRebuySummary(f),tr=s.tranches.find(y=>y.i===i&&y.t===t);
  if(!(tr?.done||tr?.partial)||text.trim()===""||!Number.isInteger(qty)||qty<1||s.rebought-tr.qty+qty>s.sold||s.direct&&s.active.includes(i)&&s.directBought-tr.qty+qty>futureRebuyOf(f).directPlan.contracts)return false;
  const [rec,key]=futureFillRec(f,i,t),planned=rec.partial===true?futureRebuyQty(rec.plannedQty):futureRebuyQty(rec.contracts);
  if(qty>tr.qty)futureRestartAttribute(f,qty-tr.qty);
  rec.contracts=qty;futureRestartFit(f);if(key!=="price")return;
  delete rec.partial;delete rec.plannedQty;if(qty<planned)Object.assign(rec,{partial:true,plannedQty:planned});
}
function setFutureBuyPrice(f,i,t,text){
  const n=Number(text),rec=futureFillRec(f,i,t);if(!rec||!Number.isFinite(n)||n<=0)return false;rec[0][rec[1]]=n;
}
// 손절 금액(수량×실제 체결가, 없으면 계획가)만 복원; 평균 손절가=금액÷주수(실제 마지막 평균선 선택과 회차 가격 상한 — 위 회차는 배분 뒤 제외, above = 뺀 금액).
// ETF 배분·회차·조건은 etfRebuyPlan·etfTrancheLevels·weightEtfRebuyTranches. 재매수를 시작해도 남은 손절 회차는 유지한다(재이탈 — etfRebuyResume).
// cycle: 재이탈 정보(없으면 null). fixPlan: 다음 재매수 체결 때 이번 재이탈 범위를 고정해야 함(applyRebuyBuy). skipped[].passed: 재이탈로 건너뛴 앞 회차.
// cutBase: 재매수 뒤 남은 손절의 기준 보유(rebuyCutRun, 재매수 전이면 null).
function rebuySummary(r,previousStop=null,splitContext){
  const run=rebuyCutRun(r),cuts=cutPlan(r,run),done=cuts.filter(c=>c.done||c.recorded),cur=Number(r.currentPrice)||0;
  const sellAt=c=>c.execPrice||c.price, sold=done.reduce((a,c)=>a+c.qty,0), sellValue=done.reduce((a,c)=>a+sellAt(c)*c.qty,0), sellAvg=sold?sellValue/sold:null;
  const stages=etfRangeStages(r,stagesOf(r),sellAvg),fills=stages.map(x=>stageFills(x,"shares").map(f=>{const rec=x.done?x:x.buys[f.t];return rec.partial?{...f,partial:true,plannedQty:wholeShares(rec.plannedShares)}:f;})),all=fills.flat(),started=all.length>0;
  const buyAt=x=>x.price>0?x.price:sellAvg||0, rebought=all.reduce((a,x)=>a+x.qty,0), buyValue=all.reduce((a,x)=>a+x.qty*buyAt(x),0);
  const priced=all.filter(x=>x.price>0&&x.qty>0), pq=priced.reduce((a,x)=>a+x.qty,0), buyAvg=pq?priced.reduce((a,x)=>a+x.qty*x.price,0)/pq:null;
  // 남은 재매수 금액. 반 주(평균 손절가의 절반) 미만 자투리는 다 산 것으로 보되, 부분 회차의 양수 잔액은 남겨 둔다.
  const buyTarget=sellValue*etfRebuyTargetPct(r)/100,left=buyTarget-buyValue, rest=sold&&(all.some(x=>x.partial)&&left>0||left>=sellAvg/2)?Math.max(0,left):0;
  const lastBuy=[...all].reverse().find(x=>x.price>0), start=cur>0?cur:lastBuy?lastBuy.price:sellAvg||0, est=stageEstimates(stages,start);
  const planned=etfRebuyPlan(r,stages,est,started,sellAvg);
  const tranches=rebuyTranches(stages,est,fills,planned,rest,splitValue,etfTrancheLevels,false); // 범위 다음 단계로 남은 금액을 자동 배정하지 않는다.
  weightEtfRebuyTranches(stages,planned,tranches);
  const doneValue=x=>x.qty*(x.execPrice>0?x.execPrice:sellAvg||0);
  tranches.forEach(x=>{if(x.done)x.amount=doneValue(x);}); // 산 회차는 체결가(없으면 손절 평균가)로
  const above=rebuyAboveAvg(tranches,sellAvg,doneValue);
  const plan=stages.map((x,i)=>tranches.reduce((a,y)=>y.i===i?a+y.amount:a,0)); // 단계별 금액(원)
  const cycle=etfRebuyResume(r,stages),range=etfRangeOf(r),rank=i=>etfRebuyRank(stages,i,range);
  const passed=(i,t)=>!!cycle&&(rank(i)<rank(cycle.at)||i===cycle.at&&(!cycle.round||t<cycle.round));
  const skipped=stages.flatMap((st,i)=>stageTouched(st)||planned.some(([j])=>j===i)?etfStageCandidates(stages,est,i).filter(x=>!tranches.some(y=>y.i===i&&y.t===x.t)).map(x=>({i,...x,...(passed(i,x.t)?{passed:true}:{})})):[]);
  const planKeys=planned.map(([i,t])=>[stages[i].name,t]),fixPlan=!!cycle&&planKeys.length>0&&(!cycle.bought||(range?r.resumeEndLine!==planKeys.at(-1)[0]:!(storedPlan(r,stages)||[]).some(([i,t])=>etfResumeAfter(cycle,i,t))));
  const summary={cuts,stages,plan,est,tranches,skipped,planKeys,cycle,fixPlan,cutBase:run,sold,rebought,sellValue,buyTarget,buyValue,rest,above,sellAvg,buyAvg,started,doneCuts:cuts.filter(c=>c.done).length,filledCuts:done.length,doneTranches:tranches.filter(x=>x.done).length,held:Math.max(0,holdShares(r)-sold+rebought)};
  return rebuyApplyStop(summary,r,previousStop,x=>etfRebuyCondition(stages[x.i]),"shares",splitContext);
}
// 실제 누적 체결: 수량 입력은 정수 주만, 0이면 기록 삭제. 체크는 고정 잔량까지 완료한다.
// 기존 완료 기록에는 partial을 만들지 않는다. 수량을 고친 회차만 예정량을 고정하며 조회·복원에서는 저장하지 않는다.
// 재매수를 시작한 뒤 기록된 손절보다 깊은 새 손절은 재이탈로 보고 재개 표시(afterLine·afterRound, etfResumeMark)를 함께 저장한다.
// 이미 지난 회차를 다시 체크하는 것(기록 정정)은 재이탈로 보지 않는다. 손절 합계 한도는 이탈 전 보유 + 재매수 수량.
function rebuyCutRecord(r,i,text,complete=false){
  const qty=Number(text),c=cutPlan(r)[i],old=r.cuts?.[i];
  if(!c||!Number.isSafeInteger(qty)||qty<0||String(text).trim()==="")return false;
  const sold=(r.cuts||[]).reduce((n,x,j)=>n+(j===i?0:wholeShares(x?.shares)),0);
  if(sold+qty>holdShares(r)+rebuyBought(r))return false;
  const planned=wholeShares(old?.plannedShares??(old?Math.max(c.qty,Math.round(holdShares(r)*(Number(r.sellPct)||0)/100)):c.qty));
  if(!qty)return null;
  const mark=!old&&rebuyBought(r)>0&&(r.cuts||[]).every((x,j)=>!x||j<i)?etfResumeMark(r):null;
  const rec={...old,shares:qty,...(!old?{price:rebuyUsd(r)?Math.round(c.price*100)/100:Math.round(c.price)}:{}),...(mark||{}),...(!complete||old?.plannedShares!==undefined?{plannedShares:Math.max(planned,qty)}:{})};
  delete rec.partial;if(!complete&&qty<planned)rec.partial=true;
  return rec;
}
// 1주 값에도 못 미치는 배분에는 최소 1주를 강제로 만들지 않는다. 기존 체결은 금액과 무관하게 보존한다.
const rebuyPendingShares = (amount,price) => price>0&&amount+1e-9>=price?Math.round(amount/price):0;
function rebuyBuyRecord(r,i,t,text,complete=false){
  const qty=Number(text),s=rebuySummary(r),x=s.stages[i],tr=s.tranches.find(y=>y.i===i&&y.t===t),old=x?.done?t===0?x:null:x?.buys?.[t];
  if(!tr||!Number.isSafeInteger(qty)||qty<0||String(text).trim()===""||!old&&(!(s.sold>0&&tr.amount>0)||!!(etfRangeOf(r)||etfRebuyRounds(x))&&tr.est))return false;
  if(!qty)return null;
  const price=old?(Number(x.done?old.execPrice:old.price)||s.sellAvg):tr.price>0&&!tr.est?(rebuyUsd(r)?Math.round(tr.price*100)/100:Math.round(tr.price)):Number(r.currentPrice)||tr.price;
  if(!(price>0&&Number.isFinite(price)))return false;
  if(!old&&!rebuyPendingShares(tr.amount,price))return false;
  const planned=wholeShares(old?.plannedShares??(old?tr.qty:rebuyPendingShares(tr.amount,price)));
  const rec={...old,shares:qty,...(!complete||old?.plannedShares!==undefined?{plannedShares:Math.max(planned,qty)}:{})};
  delete rec.partial;if(!complete&&qty<planned)rec.partial=true;
  if(!old)rec.price=price;
  return rec;
}
// 자산 배분 연동(js/alloc-link.js — 플래너 화면에서만 불러옴): 손절·재매수 체크를 같은 종목 코드 계좌의 보유량에 반영하고, 체결 수량·가격을 고치면 같은 비율로 맞추며, 풀면 되돌린다.
// 취소에 쓰는 키 'cut:종목 id:회차'·'rebuy:종목 id:단계 이름:회차' 유지(id는 editRebuy 뒤 정함). 체결은 수량·가격(미국은 달러).
// allocLink가 없으면(테스트·수집 작업) 체크만 한다.
// 계좌 고르는 창이 먼저 고를 계좌(prefer, alloc-link.js preferred): 손절은 최근 손절 계좌, 재매수는 최근 재매수 계좌 → 손절한 계좌. 화면의 손절·재매수 계좌 줄도 같은 값을 쓴다.
const rebuyFill = (r, rec, sign) => ({sign,qty:Number(rec?.shares)||null,price:Number(rec?.price)||null,currency:rebuyUsd(r)?"USD":"KRW"});
// 반영 취소·초기화에는 체결가가 없어도 원래 종목·통화가 있어야 같은 계좌의 평균가만 되돌린다.
const rebuyAverageScope = r => ({ticker:r.ticker,currency:rebuyUsd(r)?"USD":"KRW"});
const rebuyAssetBuyFill = (r,rec) => ({...rebuyFill(r,rec,1),ticker:r.ticker});
const rebuyPrefer = (r, kind) => kind==="cut"?[`cut:${r.id}:`]:[`rebuy:${r.id}:`,`cut:${r.id}:`];
function rebuyLink(fn, ...args){
  if((fn==="uncheck"||fn==="rescale")&&(typeof allocLink!=="object"||!allocLink.prepareTrade)){
    const [key,trade,source,commit]=args;
    if(commit&&!commit())return false;
    return typeof allocLink==="object"?allocLink[fn]?.(key,trade,source):true;
  }
  if(typeof allocLink==="object"&&typeof allocLink[fn]==="function")return allocLink[fn](...args);
  if(fn==="check"){args[0].commit();args[0].redraw?.();}
  return fn==="line"?"":null;
}
// 완료 회차 접기는 분할매수·분할매도와 같은 화면 상태. 표 순서의 마지막 완료 1개(last-done)는 그릴 때마다 골라 남기고 저장하지 않는다. 전체 재매수 완료로 바뀔 때 다시 자동 접으며 재매수 표에는 그 줄만 남긴다.
// rest: 가까운 손절 회차 뒤의 남은 회차, others: 배분 없는(또는 첫 회차를 산) 단계 띠의 펼침. tables: '1. 분할 손절'·'2. 반등 단계별 재매수' 표 펼침(rebuyTableOpen).
const rebuyFolds=new Map();
const rebuyFoldFields=["cuts","buys","complete","rest","others"];
const rebuyTableKinds=["cuts","buys"];
function rebuyFoldPrefix(r,doc=typeof state==="object"?state:null){
  // ID가 없는 옛 단일 기록은 첫 편집 때 부여되는 기존 legacy-0 ID와 같은 화면 키를 쓴다.
  const id=r.id||(doc?.rebuy===r&&!Array.isArray(r.items)?"legacy-0":null);
  if(typeof id!=="string"||!id)return null;
  return "rebuy."+(typeof uiFolds==="object"?uiFolds.id(id):id)+".";
}
function setRebuyFold(fold,key,value){
  fold[key]=value;
  if(fold.prefix&&typeof uiFolds==="object")uiFolds.set(fold.prefix+key,value);
}
function setRebuyTableOpen(t,open){
  t.open=open;
  if(t.prefix&&typeof uiFolds==="object")uiFolds.set(t.prefix+"open",open??"auto");
}
function pruneRebuyFolds(items){
  if(typeof uiFolds==="object"&&!((typeof sync==="object")&&sync.localFailed)){
    const saved=typeof plannerFoldSnapshot==="function"?plannerFoldSnapshot():undefined;
    if(saved!==null){
      const names=new Set((saved?rebuyItems(saved):items).map(r=>rebuyFoldPrefix(r,saved)).filter(Boolean));
      uiFolds.prune("rebuy.",[...names].flatMap(p=>[
        ...rebuyFoldFields.map(k=>p+k),...rebuyTableKinds.flatMap(k=>[p+k+".open",p+k+".due"])
      ]));
    }
  }
  const keys=new Set(items.map(r=>r.id||r));
  for(const k of rebuyFolds.keys())if(!keys.has(k))rebuyFolds.delete(k);
}
function rebuyFoldState(r,s){
  const key=r.id||r,fold=rebuyFolds.get(key)||{cuts:false,buys:false,complete:false,rest:false,others:false,tables:{cuts:{open:null,due:""},buys:{open:null,due:""}}};
  if(typeof uiFolds==="object"){
    fold.prefix=rebuyFoldPrefix(r);
    if(fold.prefix){
      for(const k of rebuyFoldFields)fold[k]=uiFolds.get(fold.prefix+k,fold[k]);
      for(const k of rebuyTableKinds)fold.tables[k].prefix=fold.prefix+k+".";
    }
  }
  const complete=!!(s.started&&(!s.rest||s.tranches.every(x=>x.done))&&!s.tranches.some(x=>x.partial)&&!s.cuts.some(x=>x.recorded&&!x.done));
  if(complete&&!fold.complete){setRebuyFold(fold,"cuts",false);setRebuyFold(fold,"buys",false);}
  if(complete!==fold.complete)setRebuyFold(fold,"complete",complete);
  rebuyFolds.set(key,fold);return fold;
}
// rebuy={items:[{id,…}]}(객체를 유지해 옛 화면/수집과 호환). 옛 단일 종목은 목록처럼 읽기만 한다.
const rebuyItems = d => { const r=d?.rebuy; return !r||typeof r!=="object"?[]:Array.isArray(r.items)?r.items.filter(x=>x&&typeof x==="object"):[r]; };
let rebuySelection=null; // 현재 페이지의 카드와 방문 근거. 기록에는 기존 selectedRebuy만 쓴다.
function rebuyById(list,id){
  const matches=list.filter(x=>x.id===id);
  return matches.length===1?matches[0]:null;
}
function rebuyCardTicker(record){
  return typeof linkTicker==="function"?linkTicker(record.ticker):String(record.ticker||"").trim().toUpperCase();
}
function rebuyCardMatches(list,record){
  const ticker=rebuyCardTicker(record);
  if(!record.id&&!ticker)return [];
  return list.filter(x=>rebuyCardTicker(x)===ticker&&(!record.id||x.id===record.id));
}
function rememberRebuyCard(list,record,confirmed){
  rebuySelection=record?{record,confirmed,savedId:state.selectedRebuy,unique:rebuyCardMatches(list,record).length===1}:null;
  return record;
}
function selectRebuyCard(record,confirmed=true){
  const list=rebuyItems(state);
  state.selectedRebuy=record?.id&&rebuyById(list,record.id)===record?record.id:null;
  rememberRebuyCard(list,record,confirmed);
}
function rebuyPick(){
  const list=rebuyItems(state);
  if(rebuySelection&&rebuySelection.savedId===state.selectedRebuy){
    const {record,confirmed,unique}=rebuySelection;
    if(list.includes(record))return rememberRebuyCard(list,record,confirmed);
    const matches=unique?rebuyCardMatches(list,record):[];
    const replacement=matches.length===1?matches[0]:null;
    // 익명 기록은 다른 탭/기기가 복제한 같은 자료일 때만 잇는다. 같은 종목의 새 계좌는 구별할 ID가 없다.
    if(replacement&&(record.id||JSON.stringify(replacement)===JSON.stringify(record))){
      return rememberRebuyCard(list,replacement,confirmed);
    }
    if(!record.id||matches.length>1)rebuySelection.unique=false;
    return null;
  }
  const record=state.selectedRebuy?rebuyById(list,state.selectedRebuy):list[0]||null;
  return rememberRebuyCard(list,record,!!state.selectedRebuy||list.length===1);
}
// 입력 때만 생성·단일 기록→목록 이전. 옛 단일 기록은 기존 알림의 legacy-0 ID를 이어 쓴다.
// 익명 목록 항목의 순번 ID는 항목 추가·삭제로 달라질 수 있다.
// 전부 삭제해도 {items:[]} 유지(필드 삭제는 applyRemote 병합 때문에 다른 기기에 반영되지 않음).
function editRebuyList(){
  const rb=state.rebuy;
  if(!rb||typeof rb!=="object")state.rebuy={items:[]};
  else if(!Array.isArray(rb.items)){
    const record={...rb,id:rb.id||"legacy-0"};
    state.rebuy={items:[record]};
    if(rebuySelection?.record===rb)rememberRebuyCard(state.rebuy.items,record,rebuySelection.confirmed);
  }
  return state.rebuy.items;
}
// 고칠 종목(화면에 보이는 종목)을 돌려준다. 종목이 없으면 기본값으로 하나 만든다.
function editRebuy(){
  const items=editRebuyList();
  let r=rebuyPick();
  if(!r){r={id:id(),...defaultRebuy()};items.push(r);}
  if(!r.id)r.id=id();
  selectRebuyCard(r);
  if(!Array.isArray(r.cuts))r.cuts=[];if(!Array.isArray(r.stages)||untouchedOldStages(r.stages))r.stages=defaultRebuy().stages;
  r.stages.forEach(x=>{if(stageName(x?.name)!==x?.name)x.name=stageName(x.name);}); // 옛 이름 'N분봉' → 'N선'
  syncRebuyHold(r);
  return r;
}
// 기록 전이면 저장한 이탈 전 보유를 자산 배분 보유(rebuyLiveHold)에 맞춘다 — 수집 작업의 알림은 저장값을 쓴다. 입력 때만 부른다(editRebuy·종목 창 저장).
function syncRebuyHold(r){
  const h=rebuyLiveHold(r);if(!h)return false;
  const value=h.unit==="shares"?Math.floor(h.value):h.value;
  if(h.unit==="shares"?!(Number(r.amount)>0)&&wholeShares(r.shares)===value:Number(r.amount)===value&&r.shares==null)return false;
  return setHold(r,h.unit,String(value))!==false;
}
function rebuyTradeKeySafe(r){
  if(!r)return false;
  const list=rebuyItems(state);
  if(!list.includes(r))return false;
  if(r.id)return typeof r.id==="string"&&!!r.id.trim()&&rebuyById(list,r.id)===r;
  return !Array.isArray(state.rebuy?.items);
}
function warnDuplicateRebuyTrade(){
  if(typeof alert==="function")alert("같은 ID이거나 ID가 없는 재매수 종목이 있어 체결을 기록할 수 없습니다.");
}
function resolveOpenedRebuy(opened){
  if(!opened)return null;
  const list=rebuyItems(state);
  if(list.includes(opened.record))return opened.record;
  const matches=rebuyCardMatches(list,opened.record);
  if(matches.length!==1)return null;
  const candidate=matches[0];
  if(opened.id)return rebuyById(list,opened.id)===candidate?candidate:null;
  return opened.raw&&JSON.stringify(candidate)===opened.raw?candidate:null;
}
const rebuyTradeOwner=r=>typeof r?.id==="string"&&r.id.trim()?r.id:"legacy-0";
function liveRebuyTrade(record,snapshot){
  if(typeof absorbPlanner==="function")absorbPlanner();
  if(!rebuyTradeKeySafe(record)){warnDuplicateRebuyTrade();return false;}
  if(rebuyPick()!==record||JSON.stringify(record)!==snapshot){
    if(typeof alert==="function")alert("체결을 시작한 종목 기록이 바뀌었습니다. 카드를 확인하고 다시 입력해 주세요.");
    return false;
  }
  return true;
}
const prepareRebuyTrade=(record,snapshot,keys)=>liveRebuyTrade(record,snapshot)&&rebuyLink("prepareTrade",keys)!==false;
// 새 체결은 계좌 선택 흐름으로 반영하고, 누적량 수정은 같은 출처 키로 재계산한다. 0·체크 해제는 자산 반영까지 되돌린다.
function applyRebuyCut(i,rec){
  if(rec===false)return false;
  const src=rebuyPick(),had=!!src?.cuts?.[i];if(!rec&&!had)return false;
  const snapshot=JSON.stringify(src),key=`cut:${rebuyTradeOwner(src)}:${i}`;
  const commit=()=>{if(!liveRebuyTrade(src,snapshot))return false;const r=editRebuy();while(r.cuts.length<i)r.cuts.push(null);r.cuts[i]=rec;while(r.cuts.length&&!r.cuts.at(-1))r.cuts.pop();save();return `cut:${r.id}:${i}`;};
  if(!prepareRebuyTrade(src,snapshot,key)){renderRebuy();return false;}
  if(rec&&!had)rebuyLink("check",{key,ticker:src.ticker,trade:rebuyFill(src,rec,-1),label:`${src.name||"재매수"} 손절 ${i+1}회`,prefer:rebuyPrefer(src,"cut"),commit,redraw:renderRebuy});
  else{rebuyLink(rec?"rescale":"uncheck",key,rec?rebuyFill(src,rec,-1):undefined,false,commit);renderRebuy();}
  return false; // 저장은 commit에서 수행(계좌 선택 취소 때 저장하지 않음)
}
function applyRebuyBuy(i,t,rec){
  if(rec===false)return false;
  const src=rebuyPick();if(!src)return false;
  const view=rebuySummary(src),stage=view.stages[i];if(!stage)return false;
  const had=!!(stage.done||stage.buys?.[t]);if(!rec&&!had)return false;
  const snapshot=JSON.stringify(src),key=`rebuy:${rebuyTradeOwner(src)}:${stage.name}:${t}`;
  if(view.stages.filter(x=>x.name===stage.name).length!==1||!prepareRebuyTrade(src,snapshot,key)){renderRebuy();return false;}
  const commit=()=>{
    if(!liveRebuyTrade(src,snapshot))return false;
    const r=editRebuy(),st=r.stages[i];if(!st)return false;
    if(rec){
      // 재이탈 뒤 첫 재매수 때 이번 범위를 고정한다. 앞 재매수의 고정값(plannedEndLine)은 남겨 둔다.
      if(view.cycle){if(view.fixPlan){if(etfRangeOf(r))r.resumeEndLine=view.planKeys.at(-1)[0];else r.planned=view.planKeys;}}
      else{
        if(!view.started||etfRangeOf(r)&&!r.plannedEndLine)r.planned=view.planKeys;
        if(etfRangeOf(r)&&!r.plannedEndLine&&view.planKeys.length)r.plannedEndLine=view.planKeys.at(-1)[0];
      }
      if(st.done){Object.assign(st,rec);if(!rec.partial)delete st.partial;}
      else{if(!Array.isArray(st.buys))st.buys=[];while(st.buys.length<t)st.buys.push(null);st.buys[t]=rec;}
    }else if(st.done){Object.assign(st,{done:false,shares:null,execPrice:null});delete st.partial;delete st.plannedShares;}
    else if(Array.isArray(st.buys)){st.buys[t]=null;while(st.buys.length&&!st.buys.at(-1))st.buys.pop();if(!st.buys.length)delete st.buys;}
    if(!r.stages.some(stageTouched)){delete r.planned;delete r.plannedEndLine;delete r.resumeEndLine;}
    save();return `rebuy:${r.id}:${st.name}:${t}`;
  };
  if(rec&&!had)rebuyLink("check",{key,ticker:src.ticker,trade:rebuyAssetBuyFill(src,rec),label:`${src.name||"재매수"} ${stage.name} ${t+1}차 재매수`,prefer:rebuyPrefer(src,"buy"),commit,redraw:renderRebuy});
  else{
    const trade=rec?rebuyAssetBuyFill(src,{shares:rec.shares,price:stage.done?rec.execPrice:rec.price}):rebuyAverageScope(src);
    rebuyLink(rec?"rescale":"uncheck",key,trade,false,commit);renderRebuy();
  }
  return false;
}
// 표시 전용: 실제 회차 계획 수량까지 채운 표지를 같은 기억 판정에 넣는다. 체결 입력이나 저장을 하지는 않는다.
const rebuyPauseCutRest=c=>c.done?0:c.recorded?Math.max(0,c.plannedQty-c.qty):c.qty;
function rebuyStopAfterCut(state,cut,rest){
  const mark=state.cutMark;
  if(!mark||!(rest>0))return state;
  const qty=cut.recorded?cut.qty:0;
  const shareCuts=state.shareCuts?.slice();if(shareCuts)shareCuts[cut.k-1]=qty+rest;
  return {...state,shareCuts,units:state.scope&&cut.k>mark.last?rebuyCutUnits(state.scope,cut.k):state.units,
    lastShares:cut.k>=mark.last?undefined:state.lastShares,cutMark:{count:mark.count+Number(!qty),last:Math.max(cut.k,mark.last),
    sold:mark.sold+rest,lastQty:cut.k>=mark.last?qty+rest:mark.lastQty}};
}
function rebuyPauseText(s,cuts=s.cuts,round=c=>c.k){
  const reason="현재가가 평균 손절가 위였음";
  // 체결 편집의 합계 한도보다 많은 계획 수량은 가상으로 팔지 않는다. 이미 보유/목표를 다 팔았으면 재개를 예고하지 않는다.
  const available=Math.max(0,s.cutSold===undefined?s.held:s.goal-s.cutSold);
  const rest=c=>Math.min(available,rebuyPauseCutRest(c));
  if(available===0&&cuts.some(c=>rebuyPauseCutRest(c)>0))return `${reason} · 추가로 손절할 수량이 없어 재개할 수 없음`;
  const next=cuts.find(c=>rest(c)>0);
  if(!next)return `${reason} · 남은 손절 회차가 없어 재개할 수 없음`;
  const previous=s.rebuyStopMemory;
  const canResume=c=>!rebuyStopHeld(previous,rebuyStopAfterCut(s.stopState,c,rest(c)));
  if(!previous||canResume(next))return rest(next)<rebuyPauseCutRest(next)?`${reason} · 손절 가능한 수량을 채우면 재개`:`${reason} · 재손절 뒤 재개`;
  const later=cuts.find(c=>c.k>next.k&&rest(c)>0&&canResume(c));
  return later?`${reason} · ${round(next)}회${next.recorded?" 잔량":""} 체결로는 재개하지 않음 · ${round(later)}회 손절 뒤 재개`
    :`${reason} · 남은 손절 회차를 채워도 재개할 수 없음`;
}
// 상태 글자: [화면 '현재 상태', 목록 카드 오른쪽 짧은 글자]
function rebuyStatus(r,s){
  const low=Number(r.lowPrice)||0, cur=Number(r.currentPrice)||0, fromLow=low>0&&cur>0?(cur/low-1)*100:null;
  if(s.rebuyPaused)return ["재매수 중지","중지"];
  if(!(low>0&&holdShares(r)>0))return ["입력 필요","입력 필요"];
  if(s.started&&(!s.rest||s.tranches.every(x=>x.done))&&!s.tranches.some(x=>x.partial)&&!s.cuts.some(x=>x.recorded&&!x.done))return ["재매수 완료","완료"];
  if(s.started)return [`재매수 ${s.doneTranches}/${s.tranches.length}회`,`재매수 ${s.doneTranches}/${s.tranches.length}`];
  if(s.filledCuts)return [`손절 ${s.doneCuts}회 진행${s.filledCuts>s.doneCuts?" · 부분 체결":""}`,`손절 ${s.doneCuts}회${s.filledCuts>s.doneCuts?" · 부분":""}`];
  return fromLow!=null&&fromLow<0?["신저점 이탈","신저점 이탈"]:fromLow!=null?["신저점 위","대기"]:["손절 대기","대기"];
}
// 보유 종목 목록 = 분할매도와 같은 출처(자산 배분 항목, assetStore.doc.allocation)에서 읽기만 한다 — 재매수 쪽에 따로 저장하지 않는다.
// 재매수가 시세로 다루는 국내·미국 거래 코드이고 보유(수량 또는 금액)가 있는 항목만. 호출할 때마다 읽으므로 자산 쪽 변경이 바로 보인다.
function rebuyHoldingChoices(alloc){
  return (alloc?.groups||[]).flatMap(g=>(g.items||[]).filter(it=>["국내","해외"].includes(purchaseQuoteKind(assetTradeTicker(it)))&&(finite(it.shares)!==null?finite(it.shares)>0:finite(it.amount)>0)).map(it=>({g,it})));
}
// 자산 배분 보유량(alloc-link.js holding) → '이탈 전 보유' {unit, value}. 수량 합이 있으면 주, 없으면 평가액(국내 만원 / 미국 달러로 환산). 가져올 값이 없으면 null.
function rebuyHoldFromAlloc(allocHold, usd){
  if(!allocHold)return null;
  const unit=allocHold.shares>0?"shares":"amount", value=unit==="shares"?allocHold.shares:usd?(allocHold.fx?Math.round(allocHold.value*1e4/allocHold.fx):0):allocHold.value;
  return value>0?{unit,value}:null;
}
// 종목 추가·이름/코드 수정 창(rebuyDialog). 이 파일은 테스트가 DOM 없이 불러오므로 창 처리는 이 함수 안에서 연결한다.
// 새 종목은 기본 규칙·단계로 만든다. 종목 코드를 바꾸면 auto를 지워 다음 동기화 때 새 종목 시세로 채운다.
// '재매수할 보유 종목' 검색(item-search.js, 분할매수 창과 공통 — f.holding에 고른 자산 항목 id): 고르면 이름·코드를 채우고 코드 칸은 '변경' 전까지 잠근다.
// 저장할 때 손절·재매수 기록이 없으면 종목 코드의 자산 배분 보유를 이탈 전 보유로 채운다(syncRebuyHold). 다른 종목 코드로 바꾸면 이전 종목의 보유는 지운다.
// 목록에 없는 종목은 이름·코드를 직접 입력하며, 맞는 종목이 없을 때 검색어를 종목 이름으로 넘길 수 있다.
// 종목 삭제는 실제 체결인 자산 배분을 그대로 둔다(초기화의 forget와 다름).
let rebuyPickerUi=null, rebuyChoices=[], editRebuyTarget=null;
const rebuySameCode=it=>rebuyChoices.filter(c=>linkTicker(assetTradeTicker(c.it))===linkTicker(assetTradeTicker(it)));
const rebuyChoiceInfo=({g,it})=>[g.name,it.section,assetTradeTicker(it),finite(it.shares)!==null?`보유 ${won.format(it.shares)}주`:""].filter(Boolean).join(" · ");
function rebuyPicker(){
  if(rebuyPickerUi)return rebuyPickerUi;
  const f=$("rebuyForm").elements, chosen=()=>rebuyChoices.find(c=>c.it.id===f.holding.value)||null;
  // 고른 종목의 보유량 안내(저장 때 채울 값과 같은 계산). 같은 코드의 다른 계좌가 있으면 합계임을 함께 적는다.
  const holdHint=c=>{const h=c?rebuyHoldFromAlloc(typeof allocLink==="object"?allocLink.holding(assetTradeTicker(c.it)):null,usTicker(assetTradeTicker(c.it))):null,n=c?rebuySameCode(c.it).length:0;
    return !c?"":h?`자산 배분 보유 ${n>1?`(같은 코드 계좌 ${n}개 합계) `:""}${h.unit==="shares"?`${won.format(h.value)}주`:usTicker(assetTradeTicker(c.it))?`$${won.format(h.value)}`:`${decimal.format(h.value)}만원`}를 이탈 전 보유로 채웁니다(손절·재매수 기록이 없을 때).`:"가져올 보유량이 없어 이름·코드만 채웁니다.";};
  const setHint=text=>{const hint=$("rebuyHoldingHint");hint.textContent=text;hint.hidden=!text;};
  return rebuyPickerUi=itemSearch.create($("rebuyItemSearch"),{id:"rebuy",label:"rebuyItemLabel",empty:"자산 배분에 보유 종목이 없습니다. 아래에 직접 입력하세요.",
    rows:()=>{if(!rebuyChoices.length)return [];const listed=new Set((state.rebuy?.items||[]).filter(r=>r!==editRebuyTarget).map(r=>linkTicker(r.ticker)).filter(Boolean));
      return rebuyChoices.map(c=>({id:c.it.id,name:c.it.name,info:rebuyChoiceInfo(c),badge:listed.has(linkTicker(assetTradeTicker(c.it)))?"등록됨":"",words:[c.it.name,c.g.name,c.it.section,c.it.ticker,c.it.tradeTicker]}));},
    current:()=>{const c=chosen();return c?{name:c.it.name,info:rebuyChoiceInfo(c)}:null;},
    pick:itemId=>{const c=rebuyChoices.find(x=>x.it.id===itemId);if(!c)return;f.holding.value=itemId;f.name.value=c.it.name.slice(0,40);f.ticker.value=assetTradeTicker(c.it);f.ticker.readOnly=true;setHint(holdHint(c));},
    repick:()=>{f.holding.value="";f.ticker.readOnly=false;setHint("");},
    manual:{label:q=>`‘${q}’ 종목 이름으로 직접 입력`,fill:q=>{f.name.value=q.slice(0,40);f.ticker.focus();}}});
}
function openRebuyDialog(edit){
  const dialog=$("rebuyDialog"), form=$("rebuyForm"), f=form.elements;
  const opened=edit?{record:edit,id:typeof edit.id==="string"&&edit.id?edit.id:null,raw:JSON.stringify(edit)}:null;
  form.reset();$("rebuyTitle").textContent=edit?`${String(edit.name||"").trim()||"종목"} 수정`:"새 재매수 종목";$("deleteRebuyBtn").classList.toggle("hidden",!edit);
  if(edit){f.name.value=edit.name||"";f.ticker.value=edit.ticker||"";}
  editRebuyTarget=edit||null;rebuyChoices=typeof assetStore==="object"?rebuyHoldingChoices(assetStore.doc?.allocation):[];
  const same=edit?.ticker?rebuyChoices.filter(c=>linkTicker(assetTradeTicker(c.it))===linkTicker(edit.ticker)):[];
  const initial=same.length===1?same[0].it.id:"", picker=rebuyPicker();
  // 같은 코드 계좌가 여럿이면 한 종목을 고른 상태로 열지 않고, 함께 보는 계좌와 손절·재매수 계좌 줄의 위치를 안내한다.
  const linked=same.length>1?`같은 종목 코드의 자산 배분 계좌 ${same.length}개(${same.map(c=>c.it.name).join(", ")})의 보유를 함께 봅니다. 손절·재매수할 계좌는 화면의 1·2 표 위 줄에서 확인합니다.`:"";
  f.holding.value=initial;f.ticker.readOnly=!!initial;$("rebuyHoldingHint").textContent=linked;$("rebuyHoldingHint").hidden=!linked;picker.clear();picker.render();
  form.onsubmit=e=>{e.preventDefault();const name=f.name.value.trim().slice(0,40), ticker=f.ticker.value.trim().toUpperCase().slice(0,80);if(!name)return;
    let r;
    if(opened){
      const target=resolveOpenedRebuy(opened);
      if(!target){if(typeof alert==="function")alert("동기화에서 재매수 종목이 바뀌었거나 삭제되어 저장하지 않았습니다. 창을 닫고 다시 열어 주세요.");return;}
      selectRebuyCard(target);r=editRebuy();
    }else{r={id:id(),...defaultRebuy()};editRebuyList().push(r);selectRebuyCard(r);}
    const old=r.ticker||"";r.name=name;
    if(ticker!==old){if(ticker)r.ticker=ticker;else delete r.ticker;delete r.auto;if(old&&!rebuyRecorded(r)){delete r.amount;delete r.shares;}}
    syncRebuyHold(r);
    save();dialog.close();renderRebuy();};
  $("deleteRebuyBtn").onclick=()=>{
    const target=opened?resolveOpenedRebuy(opened):rebuyPick();
    if(!target){if(opened&&typeof alert==="function")alert("동기화에서 재매수 종목이 바뀌었거나 삭제되어 삭제하지 않았습니다. 창을 닫고 다시 열어 주세요.");return;}
    if(!confirm(`${String(target.name||"").trim()||"이 종목"} 재매수 기록을 삭제할까요?\n손절·재매수 체크와 메모도 함께 지워집니다.`))return;
    selectRebuyCard(target);const gone=editRebuy();state.rebuy.items=state.rebuy.items.filter(x=>x!==gone);selectRebuyCard(state.rebuy.items[0]||null,false);save();dialog.close();renderRebuy();};
  dialog.querySelectorAll("[data-close-rebuy]").forEach(b=>b.onclick=()=>dialog.close());
  dialog.showModal();
  if(edit)f.name.focus();else if(typeof matchMedia==="function"&&matchMedia("(hover:hover) and (pointer:fine)").matches)picker.focus(); // 새 종목은 분할매수 창처럼 PC에서만 검색 칸에
}
// 분할매수와 같은 시작선·마지막선 범위 편집. 열기·취소는 사본만 다루고 저장 때 범위를 적용한다.
// 범위 밖 평균선·체결·손절·개별 비중/조건은 삭제하지 않고 다음 평균선은 회차 가격 계산에만 사용한다.
let rebuyStageDraft=null;
function setRebuyStageDraftField(st,key,text){
  text=String(text).trim();
  if(key==="name"){if(stageTouched(st))return false;st.name=stageName(text.slice(0,20));return;}
  if(key==="buyCondition"){if(!["up","down"].includes(text))return false;if(text==="up")delete st.buyCondition;else st.buyCondition=text;return;}
  if(!["price","rounds","weight","price1","price2"].includes(key))return false;
  const v=Number(text);
  if(text&&(!Number.isFinite(v)||v<0||key==="rounds"&&(!Number.isInteger(v)||v<1||v>TRANCHES)||key==="weight"&&(v<=0||v>100)))return false;
  if(key.startsWith("price")&&key!=="price"){
    const t=Number(key.slice(5));
    if(text&&v>0){if(!Array.isArray(st.prices))st.prices=[];while(st.prices.length<t)st.prices.push(null);st.prices[t]=v;}
    else if(Array.isArray(st.prices)){st.prices[t]=null;while(st.prices.length&&!st.prices.at(-1))st.prices.pop();if(!st.prices.length)delete st.prices;}
  }else if(key==="price")st.price=v;
  else if(text)st[key]=v;else delete st[key];
}
function rebuyStageDraftError(original,stages){
  if(!stages.length||stages.length>80)return "단계는 1~80개로 설정하세요.";
  const names=stages.map(x=>stageName(String(x.name||"").trim()));
  if(names.some(x=>!x)||new Set(names).size!==names.length)return "단계 이름과 같은 평균선의 중복을 확인하세요.";
  for(const st of original.filter(stageTouched))if(!stages.some(x=>x.name===st.name&&JSON.stringify(stageFills(x,"shares"))===JSON.stringify(stageFills(st,"shares"))))return "체결한 단계와 매수 기록은 삭제하거나 바꿀 수 없습니다.";
  return "";
}
function rebuyRangeDraftError(range,stages){
  if(!range)return "";
  if(!movingLineName(range.startLine)||!movingLineName(range.lastLine))return "시작·마지막 평균선 기간은 1~400의 정수로 입력하세요.";
  if(!etfRangeNames(stages,range).length)return "마지막 평균선은 시작선과 같거나 뒤에 있어야 합니다.";
  if(!Number.isInteger(range.lastRound)||range.lastRound<1||range.lastRound>3)return "마지막 회차는 1~3으로 선택하세요.";
  if(!(range.targetPct>0&&range.targetPct<=100))return "재매수 비중은 0보다 크고 100 이하로 입력하세요.";
  return "";
}
function saveRebuyStageDraft(){
  const draft=rebuyStageDraft,src=rebuyPick();if(!draft)return false;
  if(src!==draft.source){$("rebuyStagesError").textContent="동기화에서 종목 기록이 변경되었습니다. 닫고 다시 열어 주세요.";return false;}
  if(draft.invalid?.size){$("rebuyStagesError").textContent="잘못 입력한 값을 먼저 수정하세요.";return false;}
  const conflict=JSON.stringify(stagesOf(src))!==draft.base||draft.rangeBase!==undefined&&JSON.stringify(etfRangeOf(src))!==draft.rangeBase;
  const error=conflict?"동기화에서 설정·기록이 변경되었습니다. 닫고 다시 열어 주세요.":rebuyStageDraftError(draft.original,draft.stages)||rebuyRangeDraftError(draft.range,draft.stages);
  if(error){$("rebuyStagesError").textContent=error;return false;}
  if(draft.range){const view=rebuySummary({...src,range:draft.range,stages:draft.stages});if(view.buyValue>view.buyTarget){$("rebuyStagesError").textContent="이미 재매수한 금액보다 목표를 작게 설정할 수 없습니다.";return false;}}
  const changed=JSON.stringify(draft.stages)!==draft.base||draft.range!==undefined&&JSON.stringify(draft.range)!==draft.rangeBase;
  if(changed){
    // 재이탈 중에는 앞 재매수의 고정 종료선을 두고 이번 재이탈 범위만 다시 고른다(이미 체결했으면 새 범위로 고정).
    const r=editRebuy();r.stages=draft.stages;if(draft.range){r.range=draft.range;delete r.resumeEndLine;if(!etfRebuyResume(r,stagesOf(r)))delete r.plannedEndLine;}
    if(r.stages.some(stageTouched)){
      const view=rebuySummary(r),last=view.planKeys.at(-1)?.[0];
      if(view.cycle){if(view.cycle.bought&&last){if(etfRangeOf(r))r.resumeEndLine=last;else r.planned=view.planKeys;}}
      else{r.planned=view.planKeys;if(etfRangeOf(r)&&last)r.plannedEndLine=last;}
    }
    save();
  }
  $("rebuyStagesDialog").close();rebuyStageDraft=null;renderRebuy();return true;
}
function prepareRebuyRangeDraft(){
  const draft=rebuyStageDraft,f=$("rebuyStagesForm").elements,line=key=>{const n=Number(f[key+"Period"].value);return Number.isInteger(n)?movingLineName(`${n}${f[key+"Unit"].value}`):"";};
  const start=line("start"),last=line("last"),sets={all:MA_LINES,hour:MA_LINES.filter(n=>movingLineUnit(n)==="선"),day:MA_LINES.filter(n=>movingLineUnit(n)==="일선"),week:MA_LINES.filter(n=>movingLineUnit(n)==="주선"),month:MA_LINES.filter(n=>movingLineUnit(n)==="개월선")};
  const base=sets[f.lineSet.value]||draft.originalRange?.names||draft.original.map(x=>movingLineName(x.name)).filter(Boolean),names=movingLineRange([...new Set([start,...base])],start,last);
  const range={startLine:start,lastLine:last,names,lastRound:Number(f.lastRound.value),targetPct:Number(f.targetPct.value)};if(f.condition.value)range.condition=f.condition.value;
  draft.range=range;
  const previous=draft.stages,selected=names.map(name=>previous.find(x=>x.name===name)||{name,price:0});
  draft.stages=[...selected,...previous.filter(st=>!names.includes(st.name)&&draft.original.some(x=>x.name===st.name))];
  if(last&&etfNextStage(draft.stages,draft.stages.findIndex(x=>x.name===last),true)<0){
    const follow=MA_LINES.find(n=>movingLineUnit(n)===movingLineUnit(last)&&parseInt(n)>parseInt(last));
    if(follow)draft.stages.push(previous.find(st=>st.name===follow)||{name:follow,price:0});
  }
  return rebuyRangeDraftError(range,draft.stages);
}
function renderRebuyStageDraft(){
  const draft=rebuyStageDraft;if(!draft)return;
  const error=prepareRebuyRangeDraft();$("rebuyStagesError").textContent=error;
  if(error){$("rebuyRangePreview").innerHTML="";return;}
  const r={...draft.source,stages:draft.stages,range:draft.range};if(JSON.stringify(draft.stages)!==draft.base||JSON.stringify(draft.range)!==draft.rangeBase){delete r.resumeEndLine;if(!etfRebuyResume(r,stagesOf(r)))delete r.plannedEndLine;}
  const s=rebuySummary(r),f=$("rebuyStagesForm").elements,usdMode=rebuyUsd(r),P=v=>priceText(v,usdMode?"USD":"KRW"),range=draft.range;
  draft.lastLine=s.planKeys.at(-1)?.[0]||range.startLine;
  const stage=name=>draft.stages.find(x=>x.name===name),first=stage(range.startLine),last=stage(draft.lastLine),nextIndex=etfNextStage(draft.stages,draft.stages.indexOf(last),true),next=draft.stages[nextIndex];
  for(const [key,st] of [["startPrice",first],["lastPrice",last],["nextPrice",next]])if(f[key]!==document.activeElement){f[key].value=Number(st?.price)>0?moneyInputText(shown(st.price)):"";draft.invalid.delete(key);}
  $("rebuyNextPriceLabel").textContent=next?`${movingLineText(next.name)} 기준가 (${usdMode?"달러":"원"} · 계산용)`:`다음 평균선 기준가`;
  f.nextPrice.disabled=!next;$("rebuyNextPriceField").hidden=!next;$("rebuySamePriceField").hidden=range.startLine===draft.lastLine;f.lastPrice.disabled=range.startLine===draft.lastLine;
  f.lastPrice.closest("label").querySelector("span").textContent=`${movingLineText(draft.lastLine)} 기준가 (실제 마지막 선)`;
  for(const key of ["price1","price2"]){const t=Number(key.slice(5));f[key].closest("label").querySelector("span").textContent=`${movingLineText(draft.lastLine)} ${t+1}회차 가격`;if(f[key]!==document.activeElement){const level=etfTrancheLevels(s.stages,s.est,s.stages.findIndex(x=>x.name===draft.lastLine))[t];f[key].value=Number(last.prices?.[t])>0?moneyInputText(shown(last.prices[t])):"";f[key].placeholder=level.price>0?`${moneyInputText(shown(level.price))} · 자동`:"직접 입력";f[key].disabled=t>=range.lastRound;draft.invalid.delete(key);}}
  for(const key of ["startPrice","lastPrice","nextPrice","price1","price2"]){const el=f[key];if(el.disabled||el.hidden||el.closest("[hidden]")){el.setCustomValidity("");draft.invalid.delete(key);}else moneyInputValidate(el);}
  const resume=etfResumeName(s);
  $("rebuyRangeBudget").innerHTML=movingLineText(`<p><b>최대 ${esc(range.startLine)} → ${esc(range.lastLine)} · ${s.cycle?resume?`재이탈 ${esc(resume)}부터 `:"재이탈 · 다음 선 없음 · ":""}실제 ${esc(draft.lastLine)} ${(s.planKeys.at(-1)?.[1]??range.lastRound-1)+1}회차까지</b></p><p>목표 ${P(s.buyTarget)} · 남은 ${P(s.rest)} · ${s.planKeys.length}회</p>`);
  const rows=s.tranches.filter(x=>range.names.includes(s.stages[x.i].name)||x.i===s.cycle?.from);
  $("rebuyRangePreview").innerHTML=rows.map(x=>`<span${x.done?' class="done"':''}><b>${esc(movingLineText(s.stages[x.i].name))} ${x.t+1}회차</b> ${x.price>0?P(x.price):"가격 대기"} · ${x.done?`체결 ${won.format(x.qty)}주`:x.amount>0?`배분 ${P(x.amount)}`:x.above?"평균 손절가 위 제외":"손절 후 계산"}</span>`).join("");
  $("rebuyRangeHint").textContent=movingLineText(s.cycle?resume?`재이탈: ${etfSkipText(s.cycle.after,s.cycle.round)} ${s.cycle.round||range.names.includes(resume)?`${resume}부터 평균 손절가 기준 ${draft.lastLine}까지`:`범위 밖 다음 선 ${resume}에만`} 배분합니다.`:`재이탈: ${s.cycle.after} 다음 평균선이 없어 새 매수 수량을 배정하지 않습니다.`
    :`평균 손절가 기준 ${draft.lastLine}까지 배분합니다. 이후 평균선에는 새 매수 수량을 배정하지 않습니다.`)+(s.above>0?" 평균 손절가 위 회차는 사지 않습니다.":"");
}
function openRebuyStages(index=null){
  const src=rebuyPick();if(!src)return;
  const original=JSON.parse(JSON.stringify(stagesOf(src))),dialog=$("rebuyStagesDialog"),f=$("rebuyStagesForm").elements,s=rebuySummary(src),range=etfRangeOf(src);
  const automatic=etfRebuyPlanned(s.stages,s.est,s.sellAvg),names=[...new Set(automatic.map(([i])=>movingLineName(s.stages[i]?.name)).filter(Boolean))],start=range?.startLine||names[0]||movingLineName(original[0]?.name)||"25선",last=range?.lastLine||names.at(-1)||start;
  rebuyStageDraft={source:src,original,base:JSON.stringify(original),originalRange:range?JSON.parse(JSON.stringify(range)):null,rangeBase:JSON.stringify(range),stages:JSON.parse(JSON.stringify(original)),invalid:new Set()};
  f.startPeriod.value=parseInt(start);f.startUnit.value=movingLineUnit(start);f.lastPeriod.value=parseInt(last);f.lastUnit.value=movingLineUnit(last);f.lineSet.value="custom";f.lastRound.value=range?.lastRound||etfRebuyRounds(original.find(st=>st.name===last))||3;f.targetPct.value=etfRebuyTargetPct(src);f.condition.value=range?.condition||"";
  $("rebuyStagesTitle").textContent="재매수 범위 편집";$("rebuyStagesForm").onsubmit=e=>{e.preventDefault();const invalid=[...$("rebuyStagesForm").querySelectorAll("input[data-money]")].find(el=>!el.disabled&&!el.hidden&&!el.closest("[hidden]")&&!moneyInputValidate(el));if(invalid){invalid.reportValidity();return;}saveRebuyStageDraft();};
  dialog.querySelectorAll("[data-close-rebuy-stages]").forEach(b=>b.onclick=()=>{rebuyStageDraft=null;dialog.close();});
  for(const key of ["startPeriod","lastPeriod","targetPct"])f[key].oninput=renderRebuyStageDraft;
  for(const key of ["startUnit","lastUnit","lineSet","lastRound","condition"])f[key].onchange=renderRebuyStageDraft;
  f.lineSet.onchange=()=>{const unit={hour:"선",day:"일선",week:"주선",month:"개월선"}[f.lineSet.value];if(unit)f.startUnit.value=f.lastUnit.value=unit;renderRebuyStageDraft();};
  for(const key of ["startPrice","lastPrice","nextPrice","price1","price2"])f[key].oninput=()=>{
    const draft=rebuyStageDraft,range=draft.range,lastLine=draft.lastLine||range.lastLine,lastIndex=draft.stages.findIndex(st=>st.name===lastLine),name=key==="startPrice"?range.startLine:key==="nextPrice"?draft.stages[etfNextStage(draft.stages,lastIndex,true)]?.name:lastLine,st=draft.stages.find(x=>x.name===name);
    if(!moneyInputValidate(f[key])||!st||setRebuyStageDraftField(st,key==="price1"||key==="price2"?key:"price",f[key].value.trim()===""?"":moneyInputNumber(f[key].value))===false){draft.invalid.add(key);$("rebuyStagesError").textContent="기준가는 0 이상의 숫자로 입력하세요.";return;}
    draft.invalid.delete(key);renderRebuyStageDraft();
  };
  renderRebuyStageDraft();dialog.showModal();if(index!==null)f.lastPeriod.focus();
}

// 손절 기준 창(openRebuyRuleDialog)에서 바꾼 칸 {키: 입력 글자}만 고른 종목에 저장한다. 하나라도 잘못되면 아무것도 바꾸지 않고 false.
// 현재가(시세)·이탈 전 보유(자산 배분)는 읽기 전용이라 받지 않는다. 바꾼 칸이 없으면 기록을 만들지 않는다(editRebuy는 저장할 칸이 있을 때만).
// 신저점은 0 이상(비우면 0), 하락 간격 0 초과~50%, 회당 손절 0 초과~100%, 표시 회차는 1 이상 정수(상한 없음, 소수는 내림).
const rebuyRuleParse = {
  lowPrice:v=>v===""?0:Number(v)>=0?Number(v):undefined,
  stepPct:v=>Number(v)>0&&Number(v)<=50?Number(v):undefined,
  sellPct:v=>Number(v)>0&&Number(v)<=100?Number(v):undefined,
  steps:v=>Number(v)>=1&&Number.isSafeInteger(Math.floor(Number(v)))?Math.floor(Number(v)):undefined,
};
function setRebuyRules(edits){
  const values=[];
  for(const [key,text] of Object.entries(edits||{})){const v=rebuyRuleParse[key]?.(String(text).trim());if(v===undefined)return false;values.push([key,v]);}
  if(!values.length)return true;
  const r=editRebuy();for(const [key,v] of values)r[key]=v;
  return true;
}
// 손절 화면은 매도 예정 수량이 0주인 미체결 회차를 건너뛴다. 기록이 있는 회차는 0주라도 남기며 원래 회차 번호·가격·수량 계산·저장 인덱스는 유지한다.
const rebuyVisibleCuts = s => s.cuts.filter(c=>c.recorded||c.qty>0);
// 보유 주수 카드(화면 표시만, 기록을 바꾸지 않음): 달러선물 보유 계약 카드(futures-rebuy.js futureRebuyTrack)와 같은 모양이다.
// 이탈 전 주수가 많아 1칸 = 손절 1회(표시 회차)로 그리고, 달러선물처럼 1회 칸이 오른쪽 끝에서 시작한다(손절할수록 오른쪽부터 빈다).
// 칸 = 처음 보유(초록, 그 회차에 팔 주수) · 손절로 빈 칸 · 재매수로 다시 채운 칸(파랑). 부분 손절·부분 재매수는 그 비율만큼 칸을 채운다.
// 재매수 주수는 가장 최근에 손절한 회차 칸부터 다시 채운다. 예정 수량이 0주인 미체결 회차는 칸·회차표·진행 회차 수에서 제외한다.
// 말풍선 = 손절·재매수 시점이면 그 회차, 아니면 재매수 시작 전에는 다음 손절, 시작 뒤에는 다음 재매수(없으면 다음 손절). 시점은 주황. complete는 rebuyFoldState의 완료.
// 제목 옆 칩은 손절·재매수 시점(주황)일 때만 — 진행·대기·완료는 종목 제목 아래 상태 칩(rebuyStatus)과 같아 생략한다.
// 아래 줄 = 손절 평균가·금액, 재매수 뒤에는 손절 → 재매수 평균가(차이 %는 title) + 신저점 이탈 알림 스위치.
// t = 화면 글자 도우미 {P 가격, wonShort 금액, trText 회차 이름(이스케이프됨)}, toggle = 신저점 이탈 알림 스위치, holdTitle = 보유 수 title(이탈 전 보유).
function rebuyTrack(r,s,{hold,holdTitle="",cur,nextCut,nextTr,cutDue,buyDue,complete,note,toggle,t}){
  const rest=c=>c.recorded?Math.max(0,c.plannedQty-c.qty):c.qty,planned=c=>c.recorded?c.plannedQty:c.qty;
  const cuts=rebuyVisibleCuts(s),n=cuts.length;
  let back=s.rebought;const refill=new Map();
  for(const c of [...cuts].reverse())if(c.recorded&&back>0){const q=Math.min(back,c.qty);refill.set(c.k,q);back-=q;}
  const cell=(c,due)=>{
    const total=planned(c),sold=c.recorded?Math.min(c.qty,total):0,again=refill.get(c.k)||0;
    if(!(total>0))return `<i class="z"></i>`;
    const kind=!sold?"h":again>=sold&&sold===total?"r":!again&&sold===total?"s":"mix";
    return `<i class="${kind}${due?" due":""}"${kind==="mix"?` style="--g:${Math.round((total-sold)/total*100)}%;--b:${Math.round((total-sold+again)/total*100)}%"`:""}></i>`;
  };
  const buyCell=cuts.filter(c=>c.recorded&&c.qty>0&&(refill.get(c.k)||0)<c.qty).at(-1)||null; // 다음 재매수가 채울 칸(가장 최근에 비운 칸)
  const showCut=cutDue||!buyDue&&(!s.started||!nextTr)?nextCut:null,showBuy=!showCut&&nextTr?nextTr:null,target=showCut||(showBuy?buyCell:null),due=showCut?cutDue:showBuy?buyDue:false;
  const cells=[...cuts].reverse(),at=target?cells.indexOf(target):-1; // 0주 회차를 뺀 뒤의 실제 칸 위치
  const strip=cells.map((c,i)=>i===at?`<span class="fr-next${showBuy?" buy":""}${due?" due":""}">${cell(c,due&&!showBuy)}</span>`:cell(c,false)).join("");
  const gap=p=>{if(!(cur>0&&p>0))return "";const g=(p/cur-1)*100;return `${g>0?"+":""}${new Intl.NumberFormat("ko-KR",{maximumFractionDigits:Math.abs(g)<1?2:1}).format(g)}%`;};
  const bub=showCut?(cutDue?`손절 시점 · ${showCut.k}회 <b>${t.P(showCut.price)}</b> ${won.format(rest(showCut))}주`:`다음 손절 ${showCut.k}회 <b>${t.P(showCut.price)}</b> · ${won.format(rest(showCut))}주 ${gap(showCut.price)}`)
    :showBuy?`${buyDue?"재매수 시점":"다음 재매수"} ${t.trText(showBuy)} <b>${showBuy.price>0?`${showBuy.est?"≈":""}${t.P(showBuy.price)}`:"기준가 없음"}</b> ${buyDue?`약 ${t.wonShort(showBuy.amount)}`:gap(showBuy.price)}`:"";
  const chipText=!(Number(r.lowPrice)>0&&hold>0)||complete?s.rebuyPaused?"재매수 중지":"":cutDue?"손절 시점":buyDue?"재매수 시점":s.rebuyPaused?"재매수 중지":"";
  const open=cuts.filter(c=>!c.done&&rest(c)>0).length,per=Math.round((s.cutBase?.base??hold)*(Number(r.sellPct)||0)/100);
  const legend=`<div class="fr-legend"><span>남은 손절 <b>${open}회</b>${per>0?`<small> · 1칸 약 ${won.format(per)}주</small>`:""}</span><span class="r">재매수 <b>${won.format(s.rebought)}</b>${s.buyValue?`<small> · ${t.wonShort(s.buyValue)}</small>`:""}</span><span class="s">손절 <b>${s.doneCuts}</b>${s.filledCuts>s.doneCuts?"<small> · 부분</small>":""}</span></div>`;
  const x=at<0?0:Math.round((at+.5)/n*1e4)/100,dense=n>60?" tight":n>30?" dense":"";
  const track=hold&&n?`${bub?`<div class="fr-bub-row" style="--x:${x}%"><span class="fr-bub${due?" due":""}">${bub}</span><span class="fr-arrow${due?" due":""}"></span></div>`:""}<div class="fr-cells rebuy-cells${dense}" role="img" aria-label="표시 ${n}회 중 손절 ${s.doneCuts}회 · ${won.format(s.sold)}주, 재매수 ${won.format(s.rebought)}주">${strip}</div>${legend}`:"";
  const foot=s.buyAvg?`<span title="손절 평균가 대비 재매수 평균가${s.sellAvg?` ${s.buyAvg>s.sellAvg?"+":""}${((s.buyAvg/s.sellAvg-1)*100).toFixed(1)}%`:""}">손절 <b>${t.P(s.sellAvg)}</b> → 재매수 <b>${t.P(s.buyAvg)}</b></span>`:`손절 평균가 <b>${s.sellAvg?t.P(s.sellAvg):"—"}</b>${s.sellValue?` · ${t.wonShort(s.sellValue)}`:""}`;
  return `<section class="card fr-track rebuy-track" aria-label="보유 주수"><div class="fr-track-body"><div class="fr-track-top"><div><strong>보유 주수</strong>${chipText?`<span class="buy-track-chip ${cutDue||buyDue?"warn":"muted"}">${chipText}</span>`:""}</div><div class="fr-count"${holdTitle?` title="${esc(holdTitle)}"`:""}><b>${won.format(hold?s.held:0)}</b><span>/ ${won.format(hold)}주</span></div></div>${track}${note?`<p class="fr-note">${note}</p>`:""}</div>
    <div class="fr-track-foot"><span>${foot}</span>${toggle}</div></section>`;
}
// 손절 기준 창(기준 줄 버튼의 연필): 신저점·하락 간격·회당 손절·표시 회차만 고치고, 현재가(시세)·이탈 전 보유(자산 배분)는 읽기 전용으로 보인다.
// 달러선물 손절 기준 창처럼 저장을 눌러야 바꾼 칸만 저장한다(setRebuyRules). 취소·닫기는 기록을 바꾸지 않는다.
function openRebuyRuleDialog(v){
  const src=rebuyPick(),opened=src?{record:src,id:typeof src.id==="string"&&src.id?src.id:null,raw:JSON.stringify(src)}:null;
  const dialog=$("rebuyRuleDialog"),initial={lowPrice:moneyInputText(v.opt(v.low)),stepPct:shown(v.step),sellPct:shown(v.sellPct),steps:String(v.steps)};
  const field=(key,id,label,attrs,extra="")=>`<label class="field"><span${extra}>${label}</span><input id="${id}" name="${key}" ${key==="lowPrice"?'type="text" inputmode="decimal" autocomplete="off" data-money':'type="number"'} ${attrs} value="${initial[key]}"></label>`;
  dialog.innerHTML=`<form id="rebuyRuleForm" class="dialog-inner" novalidate><div class="dialog-head"><h2 id="rebuyRuleTitle">손절 기준 수정</h2><button class="btn ghost" type="button" data-close-rebuy-rule>닫기</button></div>
    <p class="hint">${v.usdMode?"가격은 미국 시세(달러)입니다.":"가격은 국내 상장 ETF 가격(원)입니다."} 신저점 대비 하락 간격마다 이탈 전 보유의 회당 손절 비율만큼 팝니다. 재매수 뒤 다시 내려가면 그때 보유(재매수 포함)의 같은 비율씩 이어서 손절하고, 그다음 재매수는 이미 산 회차의 다음부터 합니다.</p>
    <div class="dialog-grid rebuy-rule-grid">${field("lowPrice","rLow",`신저점 가격 (${v.unitWord})`,'data-money-min="0" data-money-step="any"')}<label class="field"><span>현재가 (${v.unitWord})${v.autoTag()}</span><input id="rCurrent" type="text" inputmode="decimal" autocomplete="off" data-money data-money-step="any" value="${moneyInputText(v.opt(v.cur))}" placeholder="${v.ticker?"시세 대기":"종목 코드 필요"}" readonly tabindex="-1"></label>${field("stepPct","rStep","하락 간격 (%)",'min="0.1" max="50" step="any" inputmode="decimal"')}${field("sellPct","rSell","회당 손절 (%)",'min="0.1" max="100" step="any" inputmode="decimal" aria-label="회당 손절 비율 (이탈 전 보유 수량의 %)"',' title="이탈 전 보유 수량 기준"')}${field("steps","rSteps","표시 회차",'min="1" step="1" inputmode="numeric"')}<label class="field"><span>이탈 전 보유${v.holdTag}</span><input id="rHold" type="text" value="${v.holdText}" placeholder="자산 배분 보유 없음" readonly tabindex="-1"></label></div>
    <p class="hint">${v.holdHint}${v.priceHint?`<br>${v.priceHint}`:""}</p>
    <p class="future-plan-error" id="rebuyRuleError" role="alert"></p><div class="dialog-foot"><button class="btn" type="button" data-close-rebuy-rule>취소</button><button class="btn primary" type="submit">저장</button></div></form>`;
  dialog.querySelectorAll("[data-close-rebuy-rule]").forEach(b=>b.onclick=()=>dialog.close());
  for(const el of dialog.querySelectorAll("input[data-money]"))moneyInputValidate(el);
  $("rebuyRuleForm").onsubmit=e=>{
    e.preventDefault();const f=$("rebuyRuleForm").elements,edits={};
    if(!moneyInputValidate(f.lowPrice)){f.lowPrice.reportValidity();return;}
    for(const key of Object.keys(rebuyRuleParse)){const value=f[key]?.value;if(value!=null&&value.trim()!==initial[key])edits[key]=key==="lowPrice"?(moneyInputNumber(value)??0):value;}
    if(opened){const target=resolveOpenedRebuy(opened);if(!target){$("rebuyRuleError").textContent="동기화에서 종목 기록이 변경되었습니다. 닫고 다시 열어 주세요.";return;}if(Object.keys(edits).length&&target!==rebuyPick())selectRebuyCard(target);}
    if(setRebuyRules(edits)===false){$("rebuyRuleError").textContent="신저점은 0 이상, 하락 간격은 0 초과 50% 이하, 회당 손절은 0 초과 100% 이하, 표시 회차는 1 이상 정수로 입력하세요.";return;}
    if(Object.keys(edits).length)save();
    dialog.close();renderRebuy();
  };
  dialog.showModal();
}
// '1. 분할 손절'·'2. 반등 단계별 재매수' 표는 기본으로 펼친다(달러선물 futureTableOpen은 시점일 때만 펼침).
// 사용자가 접은 상태는 다시 그려도 유지하고, 다른 회차가 새로 손절·재매수 시점(key)이 되면 다시 펼친다. 접기와 시점 키는 이 기기에서만 기억한다.
function rebuyTableOpen(t,key){
  const stores=t.prefix&&typeof uiFolds==="object";
  if(stores){
    const open=uiFolds.get(t.prefix+"open",t.open);
    t.open=typeof open==="boolean"?open:null;
    t.due=uiFolds.get(t.prefix+"due",t.due);
  }
  if(key!==t.due){
    if(key)setRebuyTableOpen(t,null);
    t.due=key;
    if(stores)uiFolds.set(t.prefix+"due",key);
  }
  return t.open??true;
}
function bindRebuyTable(t,box){
  if(!box)return;
  let shown=t.open??true;
  box.ontoggle=()=>{
    if(box.isConnected===false||box.open===shown)return;
    shown=box.open;setRebuyTableOpen(t,shown);
  };
  if(typeof uiFolds==="object")uiFolds.clickSummary(box,box.ontoggle);
  box.addEventListener?.("change",()=>{setRebuyTableOpen(t,true);},true); // 체크·입력 처리(다시 그리기)보다 먼저 열린 상태를 남긴다
  box.querySelector?.("summary")?.addEventListener("click",e=>{if(e.target.closest("button"))e.preventDefault();}); // 제목 줄의 연필·알림 버튼은 표를 접지 않는다
}
const REBUY_NEAR_CUTS=5; // 표에 바로 보이는 남은 손절 회차 수(손절 시점 회차는 이보다 많아도 모두 보이고, 나머지는 '남은 손절' 띠를 펼쳐 본다)
// 화면(달러선물 '신저점 손절 후 재매수'와 같은 구조): 왼쪽(모바일은 위) 종목 목록(분할매도 '저장된 계획'과 같은 카드 — 종목 이름, 오른쪽 짧은 상태, 아래 종목 코드(PC), 막대는 재매수 금액/손절 금액)
// + 고른 종목. 제목은 작은 글씨 '손절 후 재매수 · 종목 코드' 아래 종목 이름(크게), 옆 연필로 이름·코드 수정·종목 삭제 창.
// 그 아래 구역: 손절 기준 한 줄 버튼(연필 = 손절 기준 창), 보유 주수 카드(rebuyTrack), 절반·전액 매도 두 줄, 접는 1·2 표(분할매도 회차표 purchase-table). 메모는 다른 탭과 같은 칸.
// 탭·제목 위 글자와 겹치는 '신저점 손절 후 재매수' 제목과, 카드에 있는 이탈 전 주수·1번 표 제목 줄에 있는 표시 회차는 기준 줄에 다시 적지 않는다.
function renderRebuy(){
  const L=v=>esc(movingLineText(v)); // 단계 이름 화면 글자: N개월선 → N월선(기록·계산 이름은 그대로)
  let r=rebuyPick();
  if(r&&rebuySelection?.confirmed&&typeof visitAlertCard==="function"){
    visitAlertCard("rebuy",String(r.ticker||""));
    r=rebuyPick(); // 읽음 저장이 다른 탭 자료를 합쳤으면 현재 객체로 버튼을 연결한다.
  }
  const items=rebuyItems(state),stopHistory=rebuyStopHistory(state,typeof priceData==="undefined"?null:priceData);
  pruneRebuyFolds(items);
  $("rebuyList").innerHTML=items.length?items.map((x,i)=>{const s=rebuySummary(x,stopHistory.etf(x,i),stopHistory.split(i)), [,short]=rebuyStatus(x,s), name=String(x.name||"").trim()||"이름 없음", code=String(x.ticker||"").trim(), done=s.sellValue?Math.min(100,Math.round(s.buyValue/s.sellValue*100)):0;
    return `<button class="plan-item ${x===r?"active":""}" type="button" data-rebuy="${i}" title="${esc(name)}${code?` (${esc(code)})`:""} · ${esc(short)}"><span class="plan-row"><strong>${esc(name)}</strong><span class="plan-count">${esc(short)}</span></span><span class="plan-title">${esc(code)}</span><span class="plan-bar"><i style="width:${done}%"></i></span></button>`;}).join(""):"<div class='empty'>종목 없음</div>";
  $$("#rebuyList [data-rebuy]").forEach(b=>b.onclick=()=>{const x=items[Number(b.dataset.rebuy)];if(!rebuyItems(state).includes(x))return;if(typeof leaveAlertCard==="function")leaveAlertCard("rebuy");selectRebuyCard(x);save();renderRebuy();});
  if(typeof keepPlanListView==="function")keepPlanListView($("rebuyList"),r?.id||null); // PC 목록 스크롤 위치 유지(core.js)
  $("addRebuyBtn").onclick=()=>openRebuyDialog();
  if(!r){$("rebuyMain").innerHTML=`<div class='card empty'><h2>${items.length?"목록에서 재매수 종목을 선택하세요":"재매수 종목을 추가하세요"}</h2></div>`;return;}
  const ri=items.indexOf(r),s=rebuySummary(r,stopHistory.etf(r,ri),stopHistory.split(ri)), low=Number(r.lowPrice)||0, cur=Number(r.currentPrice)||0, shares=holdShares(r), amount=holdOf(r).amount, live=rebuyLiveHold(r);
  const cuts=rebuyVisibleCuts(s);
  const step=Number(r.stepPct)>0?Number(r.stepPct):1, sellPct=Number(r.sellPct)||0, steps=Math.floor(Number(r.steps)||30), ready=low>0&&shares>0;
  const opt=v=>Number(v)>0?shown(v):"", fromLow=low>0&&cur>0?(cur/low-1)*100:null;
  // 종목 코드를 넣으면 현재가·N일선·N선 단계 기준가를 시세 파일로 채운다(prices.js, 국내·미국 종목). 없거나 다른 종류(비트코인)면 기준 아래와 손절 기준 창에 알림
  const ticker=String(r.ticker||""), re=stockEntry(priceData,ticker), rp=re?.kind===(rebuyUsd(r)?"해외":"국내")?re:null;
  const priceHint=!ticker||!priceData?"":re&&!rp?"국내·미국 종목 코드만 시세로 채웁니다.":!re?"시세 수집 후 (장중 30분마다) 현재가·시선·일선·주선·월선 기준가를 채웁니다.":"";
  // 현재가·자동 단계 이름 옆에 작고 흐린 '(자동)'(.auto-tag): 국내/미국 코드 + 시세 파일을 읽었을 때(아직 파일에 없는 코드 포함).
  const autoTag=label=>ticker&&priceData&&(!re||rp)&&(!label||autoKey(label))?`<small class="auto-tag">(자동)</small>`:"";
  const fold=rebuyFoldState(r,s),complete=fold.complete, rest=c=>c.recorded?Math.max(0,c.plannedQty-c.qty):c.qty, nextCut=cuts.find(c=>!c.done&&rest(c)>0), nextTr=s.tranches.find(x=>!x.paused&&!x.done&&x.amount>0);
  const [status]=rebuyStatus(r,s), title=String(r.name||"").trim()||"이름 없음";
  // 자산 배분 보유(alloc-link.js holding): 손절·재매수 기록 전에만 따라간다(체크 뒤 자산 배분은 손절이 반영된 보유량). 수량 합 또는 평가액(만원 — 미국 종목은 달러로 환산).
  const allocHold=live?rebuyLink("holding",ticker):null;
  // 통화: 미국 종목은 가격 $123.45·금액 $1,235·보유 금액 달러, 그 밖은 가격 원·금액 만원
  const usdMode=rebuyUsd(r), unitWord=usdMode?"달러":"원", P=v=>priceText(v,usdMode?"USD":"KRW"), cents=v=>usdMode?Math.round(v*100)/100:Math.round(v);
  const manwon=v=>usdMode?`$${won.format(Math.round(v))}`:`${decimal.format(v)}만원`;
  const wonShort=v=>usdMode?`$${won.format(Math.round(v))}`:v>=10000?manwon(Math.round(v/1000)/10):money(v), amt=(qty,price)=>price>0&&qty>0?`약 ${wonShort(qty*price)}`:"";
  // 이탈 전 보유(읽기 전용): 기록 전에는 자산 배분 보유, 기록 뒤에는 고정한 저장값. 금액이면 신저점으로 나눈 주 수를 같이 보인다.
  const fixed=!live&&(s.filledCuts>0||s.started), holdText=amount?`${manwon(amount)}${low>0?` ≈ ${won.format(shares)}주`:""}`:shares?`${won.format(shares)}주`:"";
  const holdHint=(live?`자산 배분 보유(${esc(allocHold?.text||"")})를 불러옵니다. 첫 손절을 기록하면 그때 보유로 고정합니다.`
    :fixed&&holdText?"손절을 시작해 기록할 때의 보유로 고정했습니다."
    :!ticker?"종목 이름 옆 연필에서 자산 배분의 보유 종목을 고르면 보유를 불러옵니다."
    :`자산 배분에 이 종목 코드의 보유가 없어 ${holdText?"저장된 보유로 계산합니다":"손절 수량을 계산할 수 없습니다"}. 자산 배분에 등록하면 자동으로 불러옵니다.`)
    +(amount&&!(low>0)?" 신저점 가격을 넣으면 보유 금액을 주 수로 나눕니다.":"");
  const holdTag=live?'<small class="auto-tag">(자산 배분)</small>':fixed&&holdText?'<small class="auto-tag">(고정)</small>':"";
  // 회차 이름: 단계 이름 뒤에 작은 회차 번호 칩(css .tr-no). 화면 읽기용 이름(trText)은 '25선 2회차'
  const trName=x=>`<span class="tr-name">${L(s.stages[x.i].name)}${s.stages[x.i].done?"":`<span class="tr-no">${x.t+1}</span>`}</span>`, trText=x=>`${L(s.stages[x.i].name)}${s.stages[x.i].done?"":` ${x.t+1}회차`}`;
  const buyIf=x=>etfRebuyCondition(s.stages[x.i])==="down"?"이하":"이상", trAt=x=>x.price>0?` · ${x.est?"≈":""}${P(x.price)} ${buyIf(x)}`:"";
  const buyHit=x=>etfRebuyReached(x,cur,s.stages[x.i]);
  const cutDue=!complete&&nextCut&&cur>0&&cur<=nextCut.price?nextCut:null, buyDue=s.tranches.find(buyHit)||null;
  // 분할 안내: 평균 손절가로 선택한 평균선의 지정 회차까지. 그중 평균 손절가 위 회차(s.above)는 사지 않는다.
  // 재매수 뒤에도 남은 손절은 이어진다(재이탈). 재이탈 손절을 기록하면 이미 산 회차 다음(resumeName)부터 다시 배분한다.
  const cutTail=s.started&&nextCut?` · 다시 ${P(nextCut.price)} 이하면 손절 ${nextCut.k}회`:"", resumeName=etfResumeName(s), gapChip=p=>{if(!(cur>0&&p>0))return "";const g=(p/cur-1)*100;return ` <span class="fr-gap${p>cur?" up":""}">${g>0?"+":""}${new Intl.NumberFormat("ko-KR",{maximumFractionDigits:Math.abs(g)<1?2:1}).format(g)}%</span>`;};
  // 보유 주수 카드 안내 한 줄: 다음 손절은 말풍선에 있으므로 재매수 쪽(시작 조건·다음 회차·재이탈)과 완료 요약만 적는다.
  const pauseNote=s.rebuyPaused?rebuyPauseText(s,cuts):"";
  const trackNote=pauseNote||(!ready?`신저점 가격을 넣고 자산 배분에 이 종목 보유가 있으면 손절 회차가 계산됩니다. ${holdHint}`
    :complete?`재매수 완료 · 손절 ${P(s.sellValue)} → 재매수 ${P(s.buyValue)} (${won.format(s.sold)}주 → ${won.format(s.rebought)}주)${s.rest>0?` · 잔액 ${P(s.rest)}`:""}${cutTail}`
    :!s.started?(s.sold?`재매수: ${nextTr?`${trName(nextTr)}${nextTr.price>0?` <b>${nextTr.est?"≈":""}${P(nextTr.price)}</b> ${buyIf(nextTr)}`:" 기준가 입력 대기"} 약 ${wonShort(nextTr.amount)}${gapChip(nextTr.price)}`:s.above?`평균 손절가 ${P(s.sellAvg)} 위 회차는 사지 않습니다`:"배분할 재매수 회차가 없습니다"}`:"손절하면 칸이 오른쪽부터 비고, 재매수하면 빈 칸이 다시 채워집니다.")
    :nextTr?`${s.cycle?`재이탈 · ${L(etfSkipText(s.cycle.after,s.cycle.round,true))} · `:""}다음 재매수 <b>${trName(nextTr)}${trAt(nextTr)}에서 약 ${wonShort(nextTr.amount)}</b> · 남은 약 ${wonShort(s.rest)}${s.above?` · 평균 손절가 위 약 ${wonShort(s.above)} 제외`:""}${cutTail}`
    :s.cycle&&!resumeName?`재이탈 · ${L(s.cycle.after)} 다음 평균선이 없어 남은 약 ${wonShort(s.rest)}을 배정하지 않습니다${cutTail}`
    :s.above?`평균 손절가 ${P(s.sellAvg)} 위 회차는 사지 않습니다 · 남은 약 ${wonShort(s.rest)}${cutTail}`
    :`선택 범위의 재매수를 마쳤습니다 · 남은 약 ${wonShort(s.rest)}은 다음 평균선에 자동 배정하지 않습니다${cutTail}`);
  // 점선 가격(눌러서 그 자리에서 수정, 달러선물 .future-tap-price와 같음): attrs = 입력칸 data 속성, value = 기록한 값(빈 칸이면 글자 text만 보임)
  const tapPrice=(text,attrs,value,label,placeholder="")=>`<label class="future-tap-price" title="${label} 수정"><span class="price" aria-hidden="true">${text}</span><input ${attrs} type="text" inputmode="decimal" autocomplete="off" data-money data-money-min="0" data-money-step="any" value="${moneyInputText(value)}"${placeholder?` placeholder="${placeholder}"`:""} aria-label="${label}"></label>`;
  const head=(price)=>`<div class="purchase-table-head"><span>회차</span><span>${price}</span><span>수량</span><span>체결</span><span>상태</span></div>`;
  // 손절·재매수 계좌(1·2 표 위 한 줄, 분할매수 '매수 종목'·분할매도 '매도 종목'과 같은 모양): 체크하면 계좌 고르는 창이 먼저 고를 자산 배분 계좌(alloc-link.js account, rebuyPrefer).
  // 이름 옆에 현재 보유 수량·평가액, 아래 한 줄에 그룹·고른 근거(최근 손절·재매수 계좌 → 손절한 계좌, 없으면 평가액이 가장 큰 계좌). 근거만 말줄임하고 연결 계좌가 없으면 줄도 회차 아래 계좌 줄도 없다. 읽기만 한다.
  // 체크한 회차를 이 줄과 다른 계좌에 반영했으면 그 계좌, 반영 기록이 없으면(반영 안 함·연동 전 체크) '자산 배분 미반영'을 회차 아래 작은 줄에 적는다.
  const acctOf=kind=>rebuyLink("account",{ticker,prefer:rebuyPrefer(r,kind)}),acct={cut:acctOf("cut"),buy:acctOf("buy")};
  const acctWhy=(a,kind)=>({cut:["최근 손절 계좌"],buy:["최근 재매수 계좌","손절한 계좌"]})[kind][a.by]||(a.count>1?"평가액이 가장 큰 계좌":"");
  const acctLine=kind=>{const a=acct[kind];if(!a)return "";const sh=finite(a.it.shares),label=kind==="cut"?"손절 계좌":"재매수 계좌";
    const held=sh!==null?`보유 ${won.format(sh)}주`:`평가 ${decimal.format(Math.round(a.value*10)/10)}만원`,why=acctWhy(a,kind);
    const info=[a.g.name?`<span>${esc(a.g.name)}</span>`:"",why?`<span class="cut">${esc(why)}</span>`:""].filter(Boolean).join("<span> · </span>");
    return `<div class="purchase-buy-target rebuy-account" data-rebuy-account="${kind}" title="${a.count>1?`같은 종목 코드 계좌 ${a.count}개 중 `:""}체크하면 이 계좌가 먼저 선택됩니다"><span>${label}</span><div><div class="buy-target-name"><b>${esc(a.it.name)}</b><span class="buy-target-held">${esc(held)}</span></div>${info?`<small class="buy-target-info">${info}</small>`:""}</div></div>`;};
  const acctNote=(kind,key)=>{if(!acct[kind])return "";const list=rebuyLink("reflected",key);if(!list)return "";
    const text=!list.length?"자산 배분 미반영":list.length===1&&list[0].it.id===acct[kind].it.id?"":list.map(x=>`${x.it.name}${x.shares?` ${won.format(Math.abs(x.shares))}주`:""}`).join(" · ");
    return text?`<div class="purchase-sub">${esc(text)}</div>`:"";};
  // 분할 손절 표(달러선물 '1. 분할 손절'과 같은 회차표): 회차(아래 남은 주수·도달) · 손절가(아래 신저점 대비 하락률) · 계획 주수 · 누적 체결 주수 · 알림 · 상태(PC만).
  // 체크는 잔량까지 완료, 체결 칸은 실제 누적 체결이며 계획보다 적으면 부분 손절(체크 '−')로 그 회차에 남는다. 체결한 회차의 손절가는 실제 체결가(점선, 비우면 손절가).
  const lastDoneCut=cuts.filter(c=>c.done).at(-1);
  const cutRow=c=>{
    const partial=c.recorded&&!c.done,planned=c.recorded?c.plannedQty:c.qty,remaining=Math.max(0,planned-(c.recorded?c.qty:0)),due=!c.done&&cur>0&&cur<=c.price,blocked=!c.recorded&&!c.qty,state=c.done?"done":partial?"partial":due?"due":"";
    const price=c.recorded?tapPrice(P(c.execPrice||c.price),`data-cut-price="${c.k-1}"`,opt(c.execPrice),`${c.k}회 손절 체결가`,"손절가"):`<span class="price">${P(c.price)}</span>`;
    return `<div class="purchase-row${state?` ${state}`:""}${c===lastDoneCut?" last-done":""}"><label class="check" title="잔량까지 손절 완료"><input type="checkbox" data-cut="${c.k-1}" ${c.done?"checked":""}${partial?' aria-checked="mixed"':''}${blocked?" disabled":""} aria-label="${c.k}회 손절 완료"><span class="purchase-round"><b>${c.k}회</b>${partial?`<small>남은 ${won.format(remaining)}주</small>`:due?"<small>도달</small>":""}</span></label>
      <div class="stage-price">${price}<span class="krw">${c.done?amt(c.qty,c.execPrice||c.price):`신저점 −${shown(c.drop)}%`}</span></div><div class="purchase-qty">${won.format(planned)}주</div><div class="purchase-fill"><input type="number" min="0" step="1" inputmode="numeric" data-cut-qty="${c.k-1}" value="${c.recorded?c.qty:""}" placeholder="0"${blocked?" disabled":""} aria-label="${c.k}회 누적 손절 수량"></div>
      <div class="status${state?` ${state}`:""}">${c.done?"손절 완료":partial?"부분 손절":due?"손절 시점":"대기"}</div>${c.recorded?acctNote("cut",`cut:${r.id}:${c.k-1}`):""}</div>`;
  };
  // 끝나지 않은 회차는 가까운 REBUY_NEAR_CUTS개와 손절 시점 회차(cutRow의 due, 현재가 ≤ 손절가)를 모두 바로 보이고 나머지는 '남은 손절' 띠(fold.rest)를 펼쳐 본다.
  // 여러 회차를 한꺼번에 지나쳐도 주황 줄 수가 도달한 회차 수와 같다(손절가는 회차 순서로 내려가므로 바로 보이는 줄은 이어진다). 완료 회차는 '손절 완료' 띠(fold.cuts).
  const openCuts=cuts.filter(c=>!c.done),near=openCuts.filter((c,i)=>i<REBUY_NEAR_CUTS||cur>0&&cur<=c.price),far=openCuts.filter(c=>!near.includes(c));
  const cutRows=!ready&&!s.filledCuts?"<div class='empty'>손절 기준 연필에서 신저점 가격을 넣고, 자산 배분에 이 종목 보유를 등록하세요.</div>"
    :!cuts.length?'<div class="empty">표시 구간에 손절할 수량이 없습니다.</div>'
    :cuts.filter(c=>c.done||near.includes(c)).map(cutRow).join("")
    +(far.length?`<button class="completed-fold-bar future-stage-bar" id="toggleRebuyCutRest" type="button" aria-expanded="${fold.rest}" aria-controls="rebuyCutRest"><span>남은 손절 <b>${far.length}회</b> · ${P(far[0].price)} 이하</span><span class="completed-fold-action">${fold.rest?"접기":"펼치기"}</span></button><div id="rebuyCutRest"${fold.rest?"":" hidden"}>${far.map(cutRow).join("")}</div>`:"");
  // 반등 단계별 재매수 표(달러선물 '2. 반등 단계별 재매수'와 같은 회차표): 회차 · 재매수가 · 계획 주수 · 누적 체결 주수 · 알림(단계 첫 줄) · 상태(PC만).
  // 배분한(또는 산) 회차가 있는 단계만 표에 두고, 단계 첫 회차 줄의 가격(점선)이 그 단계 기준가다. 산 회차의 가격 칸은 실제 체결가(점선).
  // 실제 기준가가 없는 추정 회차·재이탈로 건너뛴 회차·계획 밖 회차·평균 손절가 위 회차(above)는 흐린 '제외' 줄. 평균 손절가 위 회차만 있는 단계는 알림 스위치를 두지 않는다. 배분 없는 단계와 첫 회차를 산 단계의 기준가·알림은 맨 아래 '다른 단계' 띠(fold.others)를 펼쳐 고친다.
  const basePx=i=>{const px=Number(s.stages[i].price)||0;return px>0?P(px):s.est[i]?`≈${P(s.est[i])}`:"—";};
  const baseInput=i=>`${tapPrice(basePx(i),`data-stage-price="${i}"`,opt(s.stages[i].price),`${L(s.stages[i].name)} 기준가`,s.est[i]?`≈${usdMode?usd.format(s.est[i]):won.format(Math.round(s.est[i]))}`:"선택")}${autoTag(s.stages[i].name)?`<span class="rebuy-base-label">${autoTag(s.stages[i].name)}</span>`:""}`;
  const groups=s.stages.map((st,i)=>{const own=s.tranches.filter(x=>x.i===i);return {i,own,rows:[...own,...s.skipped.filter(x=>x.i===i).map(x=>({...x,skip:true}))].sort((a,b)=>a.t-b.t)};});
  const used=groups.filter(g=>g.own.length),others=groups.filter(g=>!g.own.length||g.rows[0]?.done);
  const lastDoneBuy=used.flatMap(g=>g.rows).filter(x=>x.done&&!x.skip&&!x.above).at(-1);
  const buyRow=(g,x,k)=>{
    const i=g.i,st=s.stages[i],due=buyHit(x),nextUp=x===nextTr,ref=x.price||cur;
    if(x.skip||x.above){const why=x.above?"평균 손절가 위":x.passed?"재이탈로 건너뜀":x.est?"추정 가격이라 제외":"계획 밖";
      return `<div class="purchase-row future-buy-dim" title="${why}"><label class="check"><input type="checkbox" disabled aria-label="${trText(x)} ${why}"><span class="purchase-round"><b>${trName(x)}</b><small class="future-buy-skip">제외</small></span></label><div class="stage-price">${k===0?baseInput(i):`<span class="price">${x.price>0?`${x.est?"≈":""}${P(x.price)}`:"—"}</span>`}<span class="krw">${why}</span></div><div class="purchase-qty">—</div><div class="purchase-fill"></div><div class="status">${x.passed?"건너뜀":x.above?"안 삼":"가격 대기"}</div></div>`;}
    const planned=x.partial?x.plannedQty:x.done?x.qty:ref>0&&x.amount>0?rebuyPendingShares(x.amount,ref):0,filled=x.done||x.partial,remaining=Math.max(0,planned-x.qty),blocked=!filled&&(!(s.sold>0&&planned>0&&ref>0)||!!(etfRangeOf(r)||etfRebuyRounds(st))&&x.est);
    const price=filled?tapPrice(P(x.execPrice||x.price||s.sellAvg),`data-tranche-exec="${i}:${x.t}"`,opt(x.execPrice),`${trText(x)} 재매수 체결가`,"체결가"):k===0?baseInput(i):`<span class="price">${x.price>0?`${x.est?"≈":""}${P(x.price)}`:"—"}</span>`;
    const sub=filled?amt(x.qty,x.execPrice||s.sellAvg):x.amount>0?`약 ${wonShort(x.amount)}`:"손절 후 계산";
    const state=x.done?"done":x.partial?"partial":due?"due":"";
    return `<div class="purchase-row${state?` ${state}`:""}${x.paused?" rebuy-paused":""}${x===lastDoneBuy?" last-done":""}"><label class="check" title="잔량까지 재매수 완료"><input type="checkbox" data-tranche-done="${i}:${x.t}" ${x.done?"checked":""}${x.partial?' aria-checked="mixed"':''}${blocked?" disabled":""} aria-label="${trText(x)} 재매수 완료"><span class="purchase-round"><b>${trName(x)}</b>${x.partial?`<small${x.paused?' class="rebuy-pause-label"':""}>남은 ${won.format(remaining)}주${x.paused?" · 중지":""}</small>`:x.paused?'<small class="rebuy-pause-label">중지</small>':due?"<small>도달</small>":""}</span></label>
      <div class="stage-price">${price}<span class="krw">${sub}</span></div><div class="purchase-qty">${planned?`${won.format(planned)}주`:"—"}</div><div class="purchase-fill"><input type="number" min="0" step="1" inputmode="numeric" data-tranche-qty="${i}:${x.t}" value="${filled?x.qty:""}" placeholder="0"${blocked?" disabled":""} aria-label="${trText(x)} 누적 재매수 수량"></div>
      <div class="status${x.paused?"":state?` ${state}`:due||nextUp?" due":""}">${x.done?"매수 완료":x.paused?"중지":x.partial?"부분 재매수":due?"재매수 시점":nextUp?"다음 신호":"대기"}</div>${filled?acctNote("buy",`rebuy:${r.id}:${st.name}:${x.t}`):""}</div>`;
  };
  const otherRow=g=>`<div class="purchase-row future-buy-dim"><label class="check"><input type="checkbox" disabled aria-label="${L(s.stages[g.i].name)} ${g.own.length?"진행 중":"배분 없음"}"><span class="purchase-round"><b><span class="tr-name">${L(s.stages[g.i].name)}</span></b></span></label><div class="stage-price">${baseInput(g.i)}</div><div class="purchase-qty">—</div><div class="purchase-fill"></div><div class="status">${g.own.length?"진행 중":"범위 밖"}</div></div>`;
  const buyRows=used.map(g=>g.rows.map((x,k)=>complete&&!fold.buys&&x!==lastDoneBuy?"":buyRow(g,x,k)).join("")).join("")||(complete&&!fold.buys?"":`<div class="empty">${s.sold?"재매수할 회차가 없습니다.":"손절하면 판 금액만큼 재매수 회차를 나눕니다."}</div>`);
  const range=etfRangeOf(r),rangeBar=`<div class="future-rebuy-start">${range?`<span>시작 기준선 <b>${L(range.startLine)}</b></span><span>마지막 <b>${L(range.lastLine)}${range.lastRound?` ${range.lastRound}회차`:""}</b></span>`:"<span>단계 순서대로</span>"}${used.some(g=>g.rows.some(x=>x.est))?"<span>비운 기준가는 추정(배분 제외)</span>":""}${s.above>0?`<span>평균 손절가 위 제외 <b>약 ${wonShort(s.above)}</b></span>`:""}</div>`;
  const cutKey=cutDue?String(cutDue.k):"",buyKey=buyDue?`${buyDue.i}:${buyDue.t}`:"",cutsOpen=rebuyTableOpen(fold.tables.cuts,cutKey),buysOpen=rebuyTableOpen(fold.tables.buys,buyKey);
  const milestones=cutMilestones(r),mBase=milestones.base?`${milestones.base.cont?"재이탈 직전":"지금"} 보유 ${won.format(milestones.base.hold)}주 기준`:"계획 기준";
  // 손절 도달 기준(절반·전액 매도) 두 줄: 회차만 보이고 표시 회차 밖인지는 따로 적지 않는다('1. 분할 손절' 제목 줄의 'N / 표시 회차'와 회차로 알 수 있음). 이미 넘긴 기준만 '도달'.
  const milestoneHtml=milestones.ready?`<dl class="card rebuy-milestones" id="rCutMilestones" title="손절 도달 기준 · 신저점 대비 · ${mBase}" aria-label="손절 도달 기준 · 신저점 대비 · ${mBase}">${milestones.points.map(x=>`<div data-cut-milestone="${x.pct}"><dt>${x.pct===50?"절반 매도":"전액 매도"}<small>${x.pct===50?"50%":"100%"}</small></dt><dd>${x.cut?`<b>−${shown(x.cut.drop)}% · ${P(x.cut.price)}</b><small>${x.cut.k}회차${x.cut.reached?" · 도달":""}</small>`:`<b>0원 이전에 미도달</b><small>하락 간격·회당 손절 확인</small>`}</dd></div>`).join("")}</dl>`:"";
  const lowText=low>0?P(low):"",ruleTail=` · −${shown(step)}%마다 ${shown(sellPct)}% 손절`;
  const basis=`<button class="rebuy-rule" id="rRules" type="button" aria-label="손절 기준 수정: ${lowText?`신저점 ${lowText}`:"신저점 미입력"}${ruleTail}" title="손절 기준 수정"><span>${lowText?`신저점 <b>${lowText}</b>`:"신저점 미입력"}${ruleTail}</span>${PENCIL}</button>`;
  const track=rebuyTrack(r,s,{hold:ready?shares:0,holdTitle:ready&&holdText?`이탈 전 보유 ${holdText}${fixed?"(고정)":""}`:"",cur,nextCut,nextTr,cutDue,buyDue,complete,note:trackNote,toggle:"",t:{P,wonShort,trText}});
  const head2=typeof stockNames==="object"?stockNames.titleParts(title):{main:title,tag:""}; // 이름 끝 괄호는 제목 꼬리표로(규칙은 stock-names.js titleParts)
  $("rebuyMain").innerHTML=`<div class="heading rebuy-heading"><div><div class="eyebrow">손절 후 재매수${ticker?` · ${esc(ticker)}`:""}${rp?` · ${priceStamp(rp)}`:""}</div><div class="title-row"><h1>${esc(head2.main)}${head2.tag?` <span class="title-tag">${esc(head2.tag)}</span>`:""}</h1><button class="btn icon-btn" id="rEdit" type="button" aria-label="종목 이름·코드 수정" title="종목 이름·코드 수정">${PENCIL}</button></div></div>${tradeQuoteLine({now:cur>0?P(cur):"",state:esc(status),gap:fromLow!=null?{label:"신저점 대비",text:`${fromLow>0?"+":""}${fromLow.toFixed(1)}%`,dir:fromLow>0?"up":fromLow<0?"down":""}:null})}${rebuyLink("line",ticker)}</div>${rp?priceWarning(rp,esc(title)):""}
    <section class="future-rebuy rebuy-flow">${basis}${priceHint?`<p class="hint rebuy-price-hint">${priceHint}</p>`:""}
    <div class="section-heading rebuy-card-alert">${typeof tradeCardSwitch==="function"?tradeCardSwitch("rebuy",ticker,"재매수"):""}</div>${track}${milestoneHtml}
    <details class="future-rebuy-details" id="rCuts"${cutsOpen?" open":""}><summary><h2>1. 분할 손절</h2><span>${s.doneCuts} / ${cuts.length}회 완료</span></summary><section class="card table-card purchase-table sale-table rebuy-cut-table${fold.cuts?"":" hide-completed"} no-alert" id="rebuyCutTable">${ready||s.filledCuts?acctLine("cut"):""}${head("손절가")}${s.doneCuts?`<button class="completed-fold-bar" id="toggleRebuyCuts" type="button" aria-expanded="${fold.cuts}" aria-controls="rebuyCutRows"><span>손절 완료 <b>${s.doneCuts}회 · ${won.format(s.cuts.filter(c=>c.done).reduce((n,c)=>n+c.qty,0))}주</b>${s.sellAvg?` · 평균 ${P(s.sellAvg)}`:""}</span><span class="completed-fold-action">${fold.cuts?"접기":"펼치기"}</span></button>`:""}<div id="rebuyCutRows">${cutRows}</div></section></details>
    <details class="future-rebuy-details" id="rBuys"${buysOpen?" open":""}><summary><h2>2. 반등 단계별 재매수</h2><button class="btn icon-btn" id="rStages" type="button" aria-label="재매수 범위 편집" title="재매수 범위 편집">${PENCIL}</button><span>${s.sold?`잔여 ${wonShort(s.rest)} · `:""}${s.doneTranches} / ${s.tranches.length}회</span></summary><section class="card table-card purchase-table sale-table future-rebuy-table rebuy-buy-table${fold.buys?"":" hide-completed"} no-alert" id="rebuyBuyTable">${rangeBar}${pauseNote?`<div class="stop-note">재매수 중지 · ${pauseNote}</div>`:""}${s.sold||s.started?acctLine("buy"):""}${head("재매수가")}${s.doneTranches?`<button class="completed-fold-bar" id="toggleRebuyBuys" type="button" aria-expanded="${fold.buys}" aria-controls="rebuyBuyRows"><span>재매수 완료 <b>${s.doneTranches}회 · ${won.format(s.tranches.filter(x=>x.done).reduce((n,x)=>n+x.qty,0))}주</b></span><span class="completed-fold-action">${fold.buys?"접기":"펼치기"}</span></button>`:""}<div id="rebuyBuyRows">${buyRows}</div>${complete?'<div class="completed-fold-empty">손절과 재매수가 완료되었습니다.</div>':""}${others.length?`<button class="completed-fold-bar future-stage-bar" id="toggleRebuyStages" type="button" aria-expanded="${fold.others}" aria-controls="rebuyStageRows"><span>다른 단계 ${others.length}개 · 기준가</span><span class="completed-fold-action">${fold.others?"접기":"펼치기"}</span></button><div id="rebuyStageRows"${fold.others?"":" hidden"}>${others.map(otherRow).join("")}</div>`:""}<div class="future-rebuy-foot"><button class="btn mini ghost" id="rTimeframes" type="button">+ 시·일·주·월선 추가</button></div></section></details></section>
    <div class="reset-row"><button class="btn ghost mini" id="rReset" type="button" ${s.filledCuts||s.started?"":"disabled"}>체크 기록 초기화</button></div>
    <section class="card panel memo" style="margin-top:16px"><div class="memo-head"><h2>메모</h2><span id="rNoteCount" class="memo-count">${memoCount(r.note)}</span><button class="btn mini" id="rSave" type="button">저장</button></div><textarea id="rNote" maxlength="4000">${esc(r.note||"")}</textarea></section>
    <p class="footnote">자산 배분에 같은 종목 코드가 있으면 체크할 때 그 계좌 보유량도 줄이거나 늘리고(계좌가 여럿이면 고르며 표 위 손절·재매수 계좌가 먼저 선택됨), 체결 수량·가격을 고치면 같이 맞추며, 체크를 풀면 되돌립니다. 재매수 시점은 현재가 시세가 있어야 표시됩니다. 수량은 정수 주로 나누며 수수료·세금은 빼지 않았습니다.</p>`;
  for(const [key,buttonId] of [["cuts","toggleRebuyCuts"],["buys","toggleRebuyBuys"],["rest","toggleRebuyCutRest"],["others","toggleRebuyStages"]])if($(buttonId))$(buttonId).onclick=()=>{setRebuyFold(fold,key,!fold[key]);setRebuyTableOpen(fold.tables[key==="cuts"||key==="rest"?"cuts":"buys"],true);renderRebuy();$(buttonId)?.focus?.({preventScroll:true});};
  bindRebuyTable(fold.tables.cuts,$("rCuts"));bindRebuyTable(fold.tables.buys,$("rBuys"));
  $$("#rebuyMain [aria-checked=mixed]").forEach(input=>{input.indeterminate=true;});
  if(typeof bindTradeCardSwitch==="function")bindTradeCardSwitch("rebuy",ticker,renderRebuy);
  $("rEdit").onclick=()=>openRebuyDialog(r);
  // 손절 기준(신저점·하락 간격·회당 손절·표시 회차)은 연필 창에서 고친다. 현재가(시세)·이탈 전 보유(자산 배분)는 읽기 전용
  $("rRules").onclick=()=>openRebuyRuleDialog({low,cur,step,sellPct,steps,opt,usdMode,unitWord,autoTag,ticker,holdText,holdTag,holdHint,priceHint});
  // 손절·재매수 체크·체결 수정은 자산 배분 보유량과 연동(rebuyLink — 규칙은 rebuyFill 위 주석)
  $$("[data-cut]").forEach(input=>input.onchange=()=>{const i=Number(input.dataset.cut),src=rebuyPick(),c=cutPlan(src)[i];
    const rec=input.checked?rebuyCutRecord(src,i,String(c.recorded?Math.max(c.plannedQty,c.qty):c.qty),true):null;
    if(rec===false){renderRebuy();return;}applyRebuyCut(i,rec);
  });
  onEdit("[data-cut-qty]",(v,el)=>applyRebuyCut(Number(el.dataset.cutQty),rebuyCutRecord(rebuyPick(),Number(el.dataset.cutQty),v)),renderRebuy);
  $$("#rebuyMain input[data-money]").forEach(el=>moneyInputValidate(el));
  onEdit("[data-cut-price]",(v,el)=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}const i=Number(el.dataset.cutPrice),src=rebuyPick(),old=src.cuts?.[i],text=v.trim(),price=moneyInputNumber(text);if(!old||price!==null&&!(Number.isFinite(price)&&price>0))return false;return applyRebuyCut(i,{...old,price});},renderRebuy);
  $$("[data-tranche-done]").forEach(input=>input.onchange=()=>{const [i,t]=input.dataset.trancheDone.split(":").map(Number),src=rebuyPick(),view=rebuySummary(src),tr=view.tranches.find(x=>x.i===i&&x.t===t);
    if(!input.checked){applyRebuyBuy(i,t,null);return;}
    const px=tr?.execPrice||((tr?.price>0&&!tr.est)?cents(tr.price):Number(src.currentPrice)||tr?.price),qty=tr?.partial?tr.plannedQty:tr?.done?tr.qty:px>0?rebuyPendingShares(tr?.amount,px):0;
    const rec=rebuyBuyRecord(src,i,t,String(qty),true);
    if(rec===false){alert(!view.sold?"손절한 수량이 없습니다. 먼저 손절 수량을 입력하세요.":!(px>0)?"현재가 시세나 이 단계의 기준가가 있어야 합니다.":"이 회차에는 배분된 금액이 없습니다.");renderRebuy();return;}
    applyRebuyBuy(i,t,rec);
  });
  // 회차 체결 수량·가격: 옛 통째 기록은 단계의 shares·execPrice, 새 기록은 buys[t]의 shares·price
  const fillOf=(key,el)=>{const [i,t]=el.dataset[key].split(":").map(Number),st=editRebuy().stages[i];return !st?null:st.done?[st,"execPrice"]:st.buys?.[t]?[st.buys[t],"price"]:null;};
  onEdit("[data-stage-price]",(v,el)=>{if(!moneyInputValidate(el)){el.reportValidity();return false;}v=moneyInputNumber(v)??0;editRebuy().stages[Number(el.dataset.stagePrice)].price=v;},renderRebuy);
  onEdit("[data-tranche-exec]",(v,el)=>{
    if(!moneyInputValidate(el)){el.reportValidity();return false;}
    const qty=moneyInputNumber(v),[i,t]=el.dataset.trancheExec.split(":").map(Number),src=rebuyPick();
    if(!(qty>0)||!src)return false;
    const stages=stagesOf(src),name=stages[i]?.name,key=`rebuy:${rebuyTradeOwner(src)}:${name}:${t}`;
    if(!name||stages.filter(x=>x.name===name).length!==1||!prepareRebuyTrade(src,JSON.stringify(src),key))return false;
    const original=stages[i].done?stages[i]:stages[i].buys?.[t];
    if(!original)return false;
    rebuyLink("rescale",key,rebuyAssetBuyFill(src,{shares:original.shares,price:qty}),false,()=>{
      const rec=fillOf("trancheExec",el);if(!rec)return false;
      rec[0][rec[1]]=qty;save();return key;
    });
    return false;
  },renderRebuy);
  onEdit("[data-tranche-qty]",(v,el)=>{const [i,t]=el.dataset.trancheQty.split(":").map(Number);return applyRebuyBuy(i,t,rebuyBuyRecord(rebuyPick(),i,t,v));},renderRebuy);
  $("rTimeframes").onclick=()=>{const r=editRebuy(),stages=completeMovingStages(r.stages);if(stages.length>80){alert("재매수 단계는 80개까지 설정할 수 있습니다.");return;}r.stages=stages;const prices=typeof plannerEditPrices==="function"?plannerEditPrices():priceData;fillPrices({rebuy:r},prices);save();renderRebuy();};
  $("rStages").onclick=e=>{e?.preventDefault?.();openRebuyStages();};
  // 초기화: 자산 배분에 반영한 손절·재매수가 있으면 되돌릴지 한 번 더 묻는다(취소하면 자산 배분은 그대로 두고 반영 기록만 지움 — 새로 체크할 때 겹치지 않게).
  $("rReset").onclick=()=>{
    const src=rebuyPick();if(!src)return;
    const owner=rebuyTradeOwner(src),snapshot=JSON.stringify(src);
    const keys=(src.cuts||[]).map((c,i)=>c&&`cut:${owner}:${i}`).concat(stagesOf(src).flatMap(x=>
      (x.done?[x]:Array.isArray(x.buys)?x.buys:[]).map((b,t)=>b&&`rebuy:${owner}:${x.name}:${t}`))).filter(Boolean);
    if(!prepareRebuyTrade(src,snapshot,keys))return;
    if(!confirm(`${title} 손절·재매수 체크 기록을 모두 지울까요?\n신저점·규칙·단계·메모는 남기고, 이탈 전 보유는 다시 자산 배분에서 불러옵니다.`))return;
    const commit=()=>{
      if(!liveRebuyTrade(src,snapshot))return false;
      const r=editRebuy();
      r.stopEpoch=newRebuyStopEpoch();r.cuts=[];r.stages.forEach(x=>{Object.assign(x,{done:false,shares:null,execPrice:null});delete x.buys;delete x.partial;delete x.plannedShares;});
      delete r.planned;delete r.plannedEndLine;delete r.resumeEndLine;save();return true;
    };
    if(typeof allocLink==="object"&&allocLink.prepareTrade)rebuyLink("forget",keys,`${title} 손절·재매수`,commit,rebuyAverageScope(src));
    else if(commit()&&keys.length)rebuyLink("forget",keys,`${title} 손절·재매수`);
    renderRebuy();
  };
  const note=$("rNote");note.oninput=()=>$("rNoteCount").textContent=memoCount(note.value);
  const editNote=v=>{const x=rebuyPick();if(!x)return false;if(v!==(x.note||""))x.note=v;};
  onEdit("#rNote",editNote);
  $("rSave").onclick=()=>{if(editNote(note.value)!==false)save();renderRebuy();};
}
// 자산 페이지에서 보유 종목·수량·시세가 바뀌면 재매수 탭의 '자산 배분' 줄·보유 가져오기에도 바로 반영한다. 입력 중에는 다시 그리지 않는다.
if(typeof assetStore==="object"&&typeof assetStore.subscribe==="function")assetStore.subscribe(type=>{
  if(!["change","prices"].includes(type)||state.tab!=="rebuy")return;
  const active=document.activeElement;if(active&&/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)&&active.type!=="checkbox"&&!active.readOnly)return;
  renderRebuy();
});
