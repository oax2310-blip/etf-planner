// 자산 현황 › 월별 손익 탭(S&P 500·NASDAQ·금 비교 표시 포함). 공통 도구·render·saveAssetDialog는 assets.js, 계산은 assets-calc.js·ledger-benchmark.js.
// 잔액을 넣은 달에 비어 있는 계좌 중, 같은 해 앞 달에 0이 아닌 잔액이 있고 뒤 달에도 잔액이 있는 계좌({account, index} 목록).
// 빈칸은 총자산에 더하지 않아 그달 수익률이 실제와 다를 수 있다. 아직 열지 않았거나 해지 뒤 비운 계좌는 앞뒤 조건으로 뺀다.
function ledgerBalanceGaps(y, m, months=ledgerMonths(y)){
  const bal=Array.isArray(m?.balances)?m.balances:[], accounts=ledgerAccounts(y);
  if(!accounts.some(({index})=>finite(bal[index])!==null))return [];
  const month=ledgerMonthNumber(m), records=[...months];
  return accounts.filter(({index})=>finite(bal[index])===null&&records.some(([n,x])=>n<month&&finite(x.balances?.[index]))&&records.some(([n,x])=>n>month&&finite(x.balances?.[index])!==null));
}
// 종료된 해의 12월 기록과 계좌별 잔액을 검사해 연 요약·월별 표·입력 창에 같은 사유와 누락 계좌를 전달한다.
// 0원은 입력으로 보고, loan은 제외한다. 계좌 없는 옛 기록은 12월 total로 판단한다.
function ledgerYearEndWarning(y, today=new Date()){
  if(Number(y.year)>=today.getFullYear())return null;
  const december=ledgerMonths(y).get(12);
  const missing=ledgerAccounts(y).filter(({index})=>finite(december?.balances?.[index])===null);
  if(!december)return {message:"12월 기록이 없어 연말 총자산이 미완료입니다.",missing};
  if(missing.length)return {message:`12월 계좌 잔액 ${missing.length}개가 미입력입니다.`,missing};
  if(monthTotals(y,december).total===null)return {message:"12월 총자산이 미입력입니다.",missing};
  return null;
}
function ledgerWarningIcon(message){
  if(!message)return "";
  const label=escA(message);
  return ` <span class="ledger-warning" role="img" aria-label="${label}" title="${label}">⚠</span>`;
}
// 맨 위 카드 누적 그래프(HTML 글자). 너비는 그릴 때의 카드 안쪽 너비라 PC에서도 낮고 넓게 그린다. 자료는 ledger-benchmark.js ledgerChartData.
// 선·영역·점만 SVG로 그리고 눈금선·축·월 글자는 HTML로 얹는다(삼성 인터넷 등 웹페이지 다크 색 변환이 SVG 글자·선 색을 바꾸지 않아도 읽히게).
// won이면 월 손익 누적(원)만, 아니면 내 누적 수익률과 선택한 지수를 그린다. 각 지수에서 1월부터 이어진 값은 선, 그 밖의 값은 점으로 표시한다.
// 선물·옵션은 따로 그리지 않는다. 월별 값은 그 달에, 달을 모르는 연 합계는 마지막 기록 달에 들어 있어 선 끝(점)이 선물·옵션 포함 누적이다.
const ledgerAxisWon=v=>v===0?"0":Math.abs(v)>=1e8?`${nf1.format(v/1e8)}억`:`${nf0.format(v/1e4)}만`;
function ledgerChartHtml(c, won, width, benchmarks=[]){
  const line=won?c.won:c.rate||[], shown=won?[]:benchmarks, end=line[line.length-1];
  if(!end)return "";
  const vals=[0,...line.map(p=>p.v),...shown.flatMap(b=>b.points.map(p=>p.v))];
  let lo=Math.min(...vals), hi=Math.max(...vals);const pad=(hi-lo||Math.abs(hi)||1)*.08;lo-=pad;hi+=pad;
  const raw=(hi-lo)/5, mag=10**Math.floor(Math.log10(raw)), step=Math.max(won?1e4:0,[1,2,5,10].map(f=>f*mag).find(s=>s>=raw));
  const W=width, H=104, left=won?40:28, px=m=>left+m/12*(W-left-4), py=v=>H-4-(v-lo)/(hi-lo)*(H-10), at=p=>`${px(p.m).toFixed(1)},${py(p.v).toFixed(1)}`;
  const ticks=[];for(let v=Math.ceil(lo/step)*step;v<=hi;v+=step)ticks.push(Math.round(v/step)*step||0);
  const label=v=>won?ledgerAxisWon(v):`${(step<1?nf1:nf0).format(v)}%`, path=pts=>pts.map((p,i)=>`${i?"L":"M"}${at(p)}`).join("");
  const mine=[{m:c.from,v:0},...line], series=shown.map(b=>({...b,line:b.points.length&&b.points[0].m===1?[{m:0,v:0},...b.points]:[],end:b.points.find(p=>p.m===end.m)||(b.points[b.points.length-1]?.m===12?b.points[b.points.length-1]:null)}));
  const top=v=>`${(py(v)/(H+16)*100).toFixed(2)}%`, x=m=>`${(px(m)/W*100).toFixed(2)}%`;
  return `<div class="ledger-chart" role="img" aria-label="${won?"월 손익 누적":`내 누적 수익률과 ${shown.map(b=>b.name).join("·")} 누적 수익률`} 그래프">
    ${ticks.map(v=>`<i class="grid${v===0?" zero":""}" style="top:${top(v)};left:${x(0)}"></i><span class="axis" style="top:${top(v)}">${label(v)}</span>`).join("")}
    <svg viewBox="0 0 ${W} ${H+16}" aria-hidden="true"><defs><linearGradient id="ledgerChartFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="fill-top"/><stop offset="1" class="fill-end"/></linearGradient></defs>
    <line x1="${px(end.m).toFixed(1)}" x2="${px(end.m).toFixed(1)}" y1="0" y2="${H}" class="guide"/>
    <path d="${path(mine)}L${px(end.m).toFixed(1)},${py(lo).toFixed(1)}L${px(c.from).toFixed(1)},${py(lo).toFixed(1)}Z" class="area"/>
    ${series.filter(b=>b.line.length).map(b=>`<path d="${path(b.line)}" class="${b.key}"/>`).join("")}<path d="${path(mine)}" class="me"/>
    ${series.map(b=>(b.line.length?[b.end].filter(Boolean):b.points).map(p=>`<circle cx="${px(p.m).toFixed(1)}" cy="${py(p.v).toFixed(1)}" r="3" class="${b.key}-dot"/>`).join("")).join("")}
    <circle cx="${px(end.m).toFixed(1)}" cy="${py(end.v).toFixed(1)}" r="4" class="end"/>
    </svg>${Array.from({length:12},(_,i)=>`<span class="month${i+1===end.m?" on":""}" style="left:${x(i+1)}">${i+1}</span>`).join("")}</div>`;
}
// 맨 위: 연도 칩 한 줄(가로로 밀기, 끝에 연도 추가) + 카드(선택한 지수 비교 또는 실현손익 금액, 그래프, 요약 2칸). 누적·실현손익은 선물·옵션 포함이며 따로 나눠 보이지 않는다.
// 수익률/금액 선택은 화면 설정(ui.ledgerChart)이라 이 기기에만 기억하고 기록에 넣지 않는다.
// 제목과 대표 보기의 지수는 연도별 요약과 같은 대표지수(ledger-benchmark.js representativeBenchmark, 시작부터 지금까지 연복리가 가장 높은 지수)로
// 모든 연도에서 같게 둔다. 모두에서도 제목은 대표지수를 쓴다. 대표지수를 정할 비교 기간이 없을 때만 그해(올해는 기록한 마지막 달 말) 수익률이 높은 지수를 쓴다.
let ledgerChartWidth=0, ledgerResizeTimer=0;
function ledgerTopHtml(y, ys, years, c){
  const won=ui.ledgerChart==="won", view=el("ledgerView");
  const today=new Date(), representative=ledgerRepresentative(years,today).key;
  const winner=representative??periodBenchmark(c.spAt,c.goldAt,"sp500",c.nasdaqAt);
  const benchmarks=[{key:"sp",id:"sp500",name:"S&amp;P 500",points:c.sp,at:c.spAt,diff:c.diff},
    {key:"nasdaq",id:"nasdaq",name:"NASDAQ",points:c.nasdaq,at:c.nasdaqAt,diff:c.nasdaqDiff},
    {key:"gold",id:"gold",name:"금",points:c.gold,at:c.goldAt,diff:c.goldDiff}];
  const picked=benchmarks.find(b=>b.id===winner), both=ledgerBenchAll(), shown=won?[]:both?benchmarks:[picked];
  ledgerChartWidth=Math.round(Math.min(1000,Math.max(280,(Number(view.clientWidth)||361)-34)));
  const first=c.from+1, span=c.month?`${first<c.month?`${first}~`:""}${c.month}월`:"", noRate=!won&&c.month&&!c.rate;
  const em=(text,good)=>`<em class="${good?"up":"down"}">${text}</em>`;
  const title=!c.month?"아직 기록한 달이 없습니다":noRate?(c.unrated.length?`${c.unrated.join("·")}월 총자산이 없어 수익률을 계산하지 못했습니다`:"수익률을 계산할 수 없습니다")
    :won?`실현손익 ${em(wonA(c.pnl),c.pnl>=0)}`
    :picked.diff===null?`내 누적 ${em(pct2(c.total),c.total>=0)}`
    :Math.abs(picked.diff)<.005?`${picked.name}과 같아요`:`${picked.name}보다 ${em(`${pct2(Math.abs(picked.diff),"%p").replace("+","")} ${picked.diff>0?"높아요":"낮아요"}`,picked.diff>0)}`;
  const keys=!c.month||noRate?"":won?`<span class="ledger-key"><i></i>월 손익 누적</span>`
    :`<span class="ledger-key"><i></i>내 누적<b>${pct2(c.total)}</b></span>${shown.map(b=>`<span class="ledger-key"><i class="${b.key}"></i>${b.name}<b>${b.at!==null?pct2(b.at):Number(y.year)>today.getFullYear()?"—":"반영 전"}</b></span>`).join("")}`;
  const info=!c.month?"달마다 실현손익과 계좌 잔액을 넣으면 누적 그래프를 그립니다."
    :noRate?(c.unrated.length?"아래 표에서 그 달 계좌 잔액을 넣으면 그래프를 그립니다. ‘금액’에서는 실현손익 누적을 볼 수 있습니다.":"아래 표의 실현손익·선물·옵션과 총자산을 확인해 주세요. ‘금액’에서는 실현손익 누적을 볼 수 있습니다.")
    :won?"달마다 실현손익(선물·옵션 포함)을 더한 누적입니다."
    :`${shown.some(b=>b.key!=="gold")?"S&amp;P 500·NASDAQ은 배당 재투자·원화 환산, ":""}${shown.some(b=>b.key==="gold")?"금은 GLDM 종가·원화 환산, ":""}내 수익률은 원화 실현손익(선물·옵션 포함) 기준 월 복리 누적 · 시세 출처: Yahoo Finance${shown.some(b=>b.key==="nasdaq")?" · NASDAQ: Nasdaq, Inc.(FRED·Yahoo Finance)":""}${!both?` · ${representative?"시작부터 연복리가 가장 높은 대표지수 표시":`${Number(y.year)===today.getFullYear()?`올해는 ${c.month}월 말까지`:"그해"} 수익률이 더 높은 지수 표시`}`:""}${shown.some(b=>b.points.length&&b.points[0].m!==1)?" · 1월부터 이어지지 않는 지수 값은 점으로 표시":""}`;
  const cell=(label,value,neg)=>`<div><span>${label}</span><b class="${neg?"neg":""}">${value}</b></div>`;
  return `<h1 class="sr-only">월별 손익</h1>
    <div class="ledger-years" role="group" aria-label="연도 선택">${years.map(x=>`<button class="chip${x===y?" active":""}" type="button" data-pick-year="${escA(x.year)}" aria-pressed="${x===y}">${escA(x.year)}</button>`).join("")}<button class="chip add" id="addYear" type="button" aria-label="연도 추가" title="연도 추가">＋</button></div>
    <section class="card ledger-card">
      <div class="ledger-card-head"><span>${escA(y.year)}년${span?` ${span}`:""} ${won?"누적 실현손익":"누적 수익률"}</span><div class="ledger-seg" role="group" aria-label="그래프 단위"><button type="button" data-ledger-chart="rate" aria-pressed="${!won}">수익률</button><button type="button" data-ledger-chart="won" aria-pressed="${won}">금액</button></div></div>
      <h2 class="${noRate?"warn":""}">${title}</h2>
      ${keys?`<div class="ledger-keys${!won&&both?" both":""}">${keys}</div>`:""}
      ${noRate?"":ledgerChartHtml(c,won,ledgerChartWidth,shown)}
      <p class="ledger-info">${info}</p>
      <div class="ledger-cells">${cell("실현손익",c.month||ys.futures!==null?eok(ys.pnl):"—",ys.pnl<0)}${cell(ys.last?`총자산 ${ys.last.m}월 말`:"총자산",ys.last?eok(ys.last.total):"—")}</div>
    </section>${ledgerBenchmarkLoadHint()}`;
}
// 화면 너비가 크게 바뀌면(가로 전환·창 크기) 그래프를 새 너비로 다시 그린다.
addEventListener("resize",()=>{clearTimeout(ledgerResizeTimer);ledgerResizeTimer=setTimeout(()=>{const v=el("ledgerView");if(ui.tab==="ledger"&&ledgerChartWidth&&v?.clientWidth&&Math.abs(v.clientWidth-34-ledgerChartWidth)>40)redrawIdle();},200);});
function renderLedger(){
  const L=doc.ledger, view=el("ledgerView");
  if(!L||!L.years.length){ view.innerHTML=emptyCard("월별 손익 기록이 없습니다","데이터 저장소에 etf-planner-assets.json이 있으면 동기화할 때 불러옵니다.",`<button class="btn primary" id="startLedger" type="button">올해부터 시작</button>`);
    el("startLedger").onclick=()=>{ doc.ledger={savedAt:"",years:[{year:new Date().getFullYear(),accounts:[],months:[]}]}; saveSection("ledger"); render(); }; return; }
  const years=[...L.years].sort((a,b)=>a.year-b.year), y=years.find(x=>x.year===ui.year)||years[years.length-1], ys=yearSummary(y);
  const accounts=ledgerAccounts(y), months=ledgerMonths(y), compound=compoundYearReturn(years);
  const today=new Date(), yearEnd=ledgerYearEndWarning(y,today);
  const compoundHint=compound.partial?`올해 1~${compound.month}월 누적 · 1년 미만은 연환산하지 않음`
    :compound.years?`${compound.from}~${compound.to}년${compound.month?` ${compound.month}월`:""} · ${nf2.format(compound.period)}년`:"계산할 수 있는 연도가 없습니다";
  // 전달과 같은 잔액도 유효한 기록이다. 실제 누락(빈 계좌·손익 칸·선물/옵션)만 표시하며 기록과 계산은 바꾸지 않는다.
  // 달 줄의 실현손익·수익률은 그달 선물·옵션을 더한 값이다(맨 위 그래프의 달 값과 같다). 입력 창에서는 따로 넣는다.
  // 선물·옵션을 월별로 넣는 해(한 달이라도 넣음)만 기록한 달 중 비어 있는 달에 '선물·옵션 미입력'을 표시한다. 넣은 값(0원 포함)은 줄에 표시하지 않는다.
  const monthRow=n=>{
    const m=months.get(n), t=m?monthTotals(y,m):{}, pnl=monthPnl(m), f=finite(m?.futures), p=pnl===null&&f===null?null:(pnl||0)+(f||0), r=p!==null&&t.total>0?p/t.total*100:null, gaps=m?ledgerBalanceGaps(y,m,months).length:0, blanks=ledgerPnlBlanks(m);
    const warning=n===12?ledgerWarningIcon(yearEnd?.message):"";
    return `<button class="ledger-row${m?"":" blank"}" type="button" data-month="${n}"><span>${n}월${warning}</span><span class="${p<0?"neg":""}">${p!==null?wonA(p):"—"}${blanks?`<small class="same-tag">빈칸 ${blanks}개 · 확인</small>`:""}${m&&monthFutures&&finite(m.futures)===null?`<small class="same-tag">선물·옵션 미입력</small>`:""}</span><span class="${r<0?"neg":""}">${pc(r)}</span><span>${t.total!==null&&t.total!==undefined?wonA(t.total):"—"}${gaps?`<small class="same-tag">빈 계좌 ${gaps}개 · 확인</small>`:""}</span></button>`;
  };
  const summaryRows=years.map(x=>{
    const t=x===y?ys:yearSummary(x), warning=x===y?yearEnd:ledgerYearEndWarning(x,today);
    return `<button class="ledger-row${x===y?" active":""}" type="button" data-pick-year="${escA(x.year)}"><span>${escA(x.year)}</span><span class="${t.pnl<0?"neg":""}">${wonA(t.pnl)}</span><span class="${t.rate<0?"neg":""}">${pc(t.rate)}</span><span>${t.last?wonA(t.last.total):"—"}${ledgerWarningIcon(warning?.message)}</span></button>`;
  }).join("");
  loadSp500();loadGold();
  // 달을 모르는 선물·옵션(연도 설정)이 있는 해만 표에 그 줄을 둔다. 금액 합계와 월 복리 수익률은 yearSummary를 따른다.
  const chart=ledgerChartData(y,today,sp500Data,goldData,nasdaqData,usdKrwData), monthFutures=[...months.values()].some(m=>finite(m.futures)!==null), restRate=ys.futuresYear!==null&&ys.last?.total>0?ys.futuresYear/ys.last.total*100:null;
  view.innerHTML=`${ledgerTopHtml(y,ys,years,chart)}
    <div class="section-heading ledger-sec"><h2>${escA(y.year)}년 월별</h2><span>줄을 누르면 그 달 기록을 고칩니다 · 계좌 ${accounts.length}개</span><button class="btn mini" type="button" id="editYear">연도 설정</button></div>
    <section class="card ledger-table ledger-months" aria-label="월별 기록"><div class="ledger-row head"><span>월</span><span>실현손익</span><span>수익률</span><span>총자산</span></div>
      ${Array.from({length:12},(_,i)=>monthRow(i+1)).join("")}
      ${ys.futuresYear!==null?`<button class="ledger-row foot" type="button" id="editFutures" aria-label="${escA(y.year)}년 달을 모르는 선물·옵션 손익 수정"><span>선물·<wbr>옵션<small>수정</small></span><span class="${ys.futuresYear<0?"neg":""}">${wonA(ys.futuresYear)}<small>달을 모르는 금액</small></span><span>${pc(restRate)}</span><span></span></button>`:""}
      <div class="ledger-row foot total"><span>합계</span><span class="${ys.pnl<0?"neg":""}">${wonA(ys.pnl)}</span><span>${pc(ys.rate)}<small>월 복리</small></span><span>${ys.annual!==null?`<small>연환산 ${pc(ys.annual)}</small>`:""}</span></div></section>
    ${y.note?`<p class="footnote">${escA(y.note)}</p>`:""}
    <div class="section-heading"><h2>연도별 요약</h2><span>연 수익률(월 복리) · 선물·옵션 포함</span></div>
    <section class="card ledger-table years"><div class="ledger-row head"><span>연도</span><span>실현손익</span><span>수익률</span><span>총자산</span></div>${summaryRows}<div class="year-average"><span>연복리 수익률 <small>${compoundHint}</small></span><strong class="${compound.rate<0?"neg":""}">${pc(compound.rate)}</strong></div>${sp500Block(years)}</section>`;
  all("[data-pick-year]").forEach(b=>b.onclick=()=>{ setUi({year:Number(b.dataset.pickYear)}); renderLedger(); });
  all("[data-ledger-chart]").forEach(b=>b.onclick=()=>{ setUi({ledgerChart:b.dataset.ledgerChart}); renderLedger(); });
  all("[data-ledger-bench]").forEach(b=>b.onclick=()=>{ setUi({ledgerBench:b.dataset.ledgerBench==="all"?"all":"best"}); renderLedger(); });
  // 고른 연도 칩이 가운데(끝 연도면 연도 추가까지) 보이게 연도 줄을 가로로 민다(세로 스크롤은 건드리지 않는다).
  const yearRow=view.querySelector(".ledger-years"), picked=yearRow?.querySelector(".chip.active");
  if(picked&&typeof picked.offsetLeft==="number")yearRow.scrollLeft=Math.max(0,picked.offsetLeft-(yearRow.clientWidth-picked.offsetWidth)/2);
  all("[data-month]").forEach(b=>b.onclick=()=>openMonth(y,Number(b.dataset.month)));
  el("editYear").onclick=()=>openYear(y);
  if(ys.futuresYear!==null)el("editFutures").onclick=()=>{openYear(y);el("yearForm").futures.focus();};
  el("addYear").onclick=()=>{ const next=Math.max(...years.map(x=>x.year))+1, last=years[years.length-1];
    if(!confirm(`${next}년을 추가할까요? 계좌 목록은 ${last.year}년과 같게 시작합니다.`)) return;
    L.years.push({year:next,accounts:ledgerAccounts(last).map(x=>({...x.account})),months:[]}); setUi({year:next}); saveSection("ledger"); render(); };
}
// 연도별 요약 아래 지수 연복리 비교. 계산 기준은 ledger-benchmark.js representativeBenchmark 주석(올해 누적 줄은 비교 함수의 current).
// 세 값은 소수 둘째 자리로 표시한다. 표시 선택은 화면 설정(ui.ledgerBench)이라 이 기기에만 기억하고 기록에 넣지 않는다.
const nfFixed2 = new Intl.NumberFormat("ko-KR",{minimumFractionDigits:2,maximumFractionDigits:2});
const pct2 = (v, unit="%") => v===null||v===undefined||!Number.isFinite(Number(v)) ? "—" : `${unit==="%p"&&v>0?"+":""}${nfFixed2.format(Number(v))}${unit}`;
// 지수마다 자료 캐시와 진행 중 요청은 공유하되, 월별 손익의 첫 확인은 배분에서 받은 응답으로 끝내지 않는다.
// 월별 손익은 직접 확인에 성공하면 재사용한다. 배분은 렌더에서 60초 간격, 탭·페이지 복귀에서 즉시 확인한다.
// 실패는 마지막 상태에 남기고, 기록·화면 설정에는 넣지 않는다.
let sp500Data=null, goldData=null, nasdaqData=null, usdKrwData=null;
const ledgerBenchAll=()=>ui.ledgerBench==="all"||ui.ledgerBench==="both";
function benchmarkRequestState(){
  return {status:"idle",lastAttempt:0,failed:false,ledger:{status:"idle",lastAttempt:0,failed:false}};
}
const ledgerSp500Request=benchmarkRequestState(), ledgerGoldRequest=benchmarkRequestState(),
  ledgerNasdaqRequest=benchmarkRequestState(), ledgerUsdKrwRequest=benchmarkRequestState();
// 첫 응답이 끝난 뒤 비교한다. 자료 수집에 실패한 지수는 제외한다.
const ledgerBenchmarksReady=()=>ledgerBenchmarkSources.every(({request:r})=>r.status==="success"||r.failed||r.received);
async function ledgerLoadBenchmark(request, url, clean, apply, retryImmediately){
  if(request.status==="loading"||typeof fetch!=="function")return;
  const ledger=ui.tab!=="alloc", check=ledger?request.ledger:request;
  if(ledger&&check.status==="success")return;
  if(check.status!=="idle"&&!retryImmediately&&Date.now()-check.lastAttempt<60000)return;
  request.status="loading";request.lastAttempt=Date.now();
  if(ledger)check.lastAttempt=request.lastAttempt;
  try{
    const options={cache:"no-cache"};
    if(typeof AbortSignal!=="undefined"&&typeof AbortSignal.timeout==="function")options.signal=AbortSignal.timeout(15000);
    const response=await fetch(url,options);
    if(!response.ok)throw new Error("월말 자료 응답 오류");
    const data=clean(await response.json());
    if(!data)throw new Error("월말 자료 형식 오류");
    apply(data);request.status="success";request.failed=false;request.received=true;
  }catch{
    request.status="failed";request.failed=true;
  }
  if(ledger){ check.status=request.status;check.failed=request.failed; }
  if(ui.tab==="ledger"||ui.tab==="alloc")redrawIdle();
}
// 성공 응답이라도 이미 읽은 일별 종가가 없거나 뒤로 가면 오래된 자료다.
// 같은 날의 정상 정정과 최신일 갱신은 받아 오고, 첫 옛 형식 응답의 월말 자료도 여전히 쓴다.
function acceptBenchmarkData(previous,next){
  return previous?.latest&&(!next.latest||next.latest.date<previous.latest.date)?previous:next;
}
// S&P 500 연말·월말 종가(공개 data/sp500-tr.json, 매월 자동 수집: scripts/collect-sp500.cjs). 실패하면 공표치만으로 비교한다.
function loadSp500(retryImmediately=false){
  return ledgerLoadBenchmark(ledgerSp500Request,"data/sp500-tr.json",cleanSp500Data,data=>{sp500Data=acceptBenchmarkData(sp500Data,data);},retryImmediately);
}
// GLDM도 실패하면 연말 상수만으로 비교하며, S&P 500의 요청 상태와 관계없이 받는다.
function loadGold(retryImmediately=false){
  return ledgerLoadBenchmark(ledgerGoldRequest,"data/gold-etf.json",cleanGoldData,data=>{goldData=acceptBenchmarkData(goldData,data);},retryImmediately);
}
function loadNasdaq(retryImmediately=false){
  return ledgerLoadBenchmark(ledgerNasdaqRequest,"data/nasdaq100-tr.json",cleanNasdaqData,data=>{nasdaqData=acceptBenchmarkData(nasdaqData,data);},retryImmediately);
}
function loadUsdKrw(retryImmediately=false){
  return ledgerLoadBenchmark(ledgerUsdKrwRequest,"data/usdkrw.json",cleanUsdKrwData,data=>{usdKrwData=acceptBenchmarkData(usdKrwData,data);},retryImmediately);
}
const ledgerBenchmarkSources=[
  {request:ledgerSp500Request,load:loadSp500,name:"S&amp;P 500"},
  {request:ledgerNasdaqRequest,load:loadNasdaq,name:"NASDAQ"},
  {request:ledgerGoldRequest,load:loadGold,name:"금"},
  {request:ledgerUsdKrwRequest,load:loadUsdKrw,name:"원·달러 환율"}
];
function loadLedgerBenchmarks(retryImmediately=false){for(const {load} of ledgerBenchmarkSources)load(retryImmediately);}
function refreshAllocBenchmarks(){loadLedgerBenchmarks(true);}
document.addEventListener("visibilitychange",()=>{
  if(document.hidden)return;
  if(ui.tab==="alloc"&&ledgerBenchmarkSources.some(({request})=>request.status!=="idle")){
    refreshAllocBenchmarks();return;
  }
  for(const {load,request} of ledgerBenchmarkSources)if(request.ledger.failed)load(true);
});
// 월별 손익에선 이 탭의 실패에만 안내한다. 자료나 오류 원문은 표시하지 않는다.
function ledgerBenchmarkLoadHint(){
  const failed=ledgerBenchmarkSources.filter(({request})=>request.ledger.failed).map(({name})=>name);
  return failed.length?`<p class="hint" role="status">${failed.join("·")} 비교 자료 실패 · 재시도 예정</p>`:"";
}
function ledgerBenchmarkChoices(years,today){
  return [
    {key:"sp",id:"sp500",name:"S&amp;P 500",c:sp500Comparison(years,today,sp500Data,usdKrwData)},
    {key:"nasdaq",id:"nasdaq",name:"NASDAQ",c:nasdaqComparison(years,today,nasdaqData,usdKrwData)},
    {key:"gold",id:"gold",name:"금",c:goldComparison(years,today,goldData,usdKrwData)}
  ];
}
// 대표지수: 기록을 시작한 해부터 지금까지 같은 기간 연복리가 가장 높은 지수. 연도별 요약·맨 위 카드·자산 배분 칩이 함께 쓴다.
function ledgerRepresentative(years,today){
  return representativeBenchmark(years,today,[sp500Data,nasdaqData,goldData],usdKrwData);
}
// 자산 배분 칩용 대표지수 id. 월별 손익 기록이 없거나 비교 기간이 없으면 null(칩은 기존처럼 연초 누적이 높은 지수를 쓴다).
function ledgerRepresentativeId(today=new Date()){
  const years=Array.isArray(doc?.ledger?.years)?doc.ledger.years:[];
  return years.length?ledgerRepresentative(years,today).key:null;
}
// 대표 보기는 내 연복리·대표지수 연복리·차이 세 칸, 모두 보기는 내 연복리와 세 지수(각 차이·대표 표시) 네 칸이다. 기간은 모두 같다.
const LEDGER_BENCH_DEFS=[{key:"sp",id:"sp500",name:"S&amp;P 500"},{key:"nasdaq",id:"nasdaq",name:"NASDAQ"},{key:"gold",id:"gold",name:"금"}];
function sp500Block(years){
  loadLedgerBenchmarks();
  const today=new Date(), r=ledgerRepresentative(years,today), choices=ledgerBenchmarkChoices(years,today), both=ledgerBenchAll();
  const picked=LEDGER_BENCH_DEFS.find(d=>d.id===r.key), notes=[];
  const period=r.partial?`올해 ${r.month>1?`1~${r.month}월`:"1월"} 누적`:r.years?`${r.from===r.to?r.from:`${r.from}~${r.to}`}년${r.month?` ${r.month}월`:""} · ${nf2.format(r.period)}년`:"";
  const early=r.skipped.filter(year=>year<SP500_COMPARE_FROM), waiting=r.skipped.filter(year=>year>=SP500_COMPARE_FROM);
  if(early.length)notes.push(`${early.join("·")}년은 지수 자료가 없어 제외`);
  if(waiting.length)notes.push(`${waiting.join("·")}년은 지수 값 반영 전이라 제외`);
  const waitText=d=>`${r.pending[d.key].join("·")}년 값 반영 전`;
  // 대표 보기는 다른 지수 줄에서 반영 전 연도를 함께 적고, 모두 보기·대표가 없을 때는 안내로 적는다.
  if(both||!picked)for(const d of LEDGER_BENCH_DEFS)if(r.pending[d.key].length)notes.push(`${d.name}: ${waitText(d)}`);
  if(r.month&&r.last&&r.month<r.last)notes.push(`올해는 지수 월말 값이 있는 ${r.month}월까지`);
  const value=d=>r[d.key]===null?"반영 전":pct2(r[d.key]);
  const cell=(label,text,neg,hint,mark=false)=>`<div><span>${label}</span><strong class="${neg?"neg":""}">${text}</strong><small>${hint}</small>${mark?'<small class="benchmark-best">대표</small>':""}</div>`;
  const indexCell=d=>cell(`${d.name} 연복리`,value(d),r[d.key]<0,`차이 ${pct2(r.diff[d.key],"%p")}`,d===picked);
  const mine=cell("내 연복리",pct2(r.mine),r.mine<0,"원화 · 실현손익");
  const grid=both?mine+LEDGER_BENCH_DEFS.map(indexCell).join(""):picked?mine+cell(`${picked.name} 연복리`,value(picked),r[picked.key]<0,picked.id==="gold"?"GLDM 종가 · 원화 환산":"배당 재투자 · 원화 환산")
    +cell("차이",pct2(r.diff[picked.key],"%p"),r.diff[picked.key]<0,`내 연복리 − ${picked.name}`):"";
  const others=!both&&picked?LEDGER_BENCH_DEFS.filter(d=>d!==picked).map(d=>` · ${d.name} ${r[d.key]===null&&r.pending[d.key].length?waitText(d):value(d)}`).join(""):"";
  const hint=`${period?`${period} · `:""}같은 기간 연복리 · 원화 환산${!both&&picked?` · 시작부터 연복리가 가장 높은 ${picked.name} 기준${others}`:""}${notes.length?` · ${notes.join(" · ")}`:""}`;
  const [sp,nasdaq,gold]=choices;
  const currentId=r.key??periodBenchmark(sp.c.current?.sp,gold.c.current?.gold,"sp500",nasdaq.c.current?.nasdaq);
  const currentPicked=choices.find(x=>x.id===currentId);
  return `<div class="benchmark"><div class="benchmark-head"><b>지수 비교</b><div class="ledger-seg" role="group" aria-label="지수 비교 표시"><button type="button" data-ledger-bench="best" aria-pressed="${!both}">대표</button><button type="button" data-ledger-bench="all" aria-pressed="${both}">모두</button></div><small>${hint}</small></div>
    ${r.years&&grid?`<div class="benchmark-grid${both?" all":""}">${grid}</div>`:`<p class="benchmark-empty">${r.years?"기록 기간 전체 값이 있는 지수가 아직 없습니다.":"비교할 기간이 아직 없습니다."}</p>`}
    ${currentPicked.c.current&&currentPicked.c.current.rate!==null&&currentPicked.c.current.month?ledgerBenchmarkYtdRow(choices,currentPicked,both,r):""}
    ${ledgerBenchmarkLoadHint()}
  </div>`;
}
// 올해는 기록한 마지막 달 말까지 월 단위로 같은 기간을 따로 보여 준다. 위 연복리와 같은 열에 맞춘다.
// 대표지수가 있으면 그 지수를, 없을 때만 그 기간 누적이 높은 지수를 쓴다. 안내에는 올해가 위 연복리에 어디까지 들어갔는지 적는다.
function ledgerBenchmarkYtdRow(choices,picked,both,r){
  const now=picked.c.current, span=now.month>1?`1~${now.month}월`:"1월";
  const item=(label,value,neg,hint="")=>`<span><small>${label}</small><b class="${neg?"neg":""}">${value}</b>${hint?`<small>${hint}</small>`:""}</span>`;
  const indexCell=x=>{const row=x.c.current;return item(`${x.name} 누적`,row[x.key]===null?"반영 전":pct2(row[x.key]),row[x.key]<0,both?`차이 ${pct2(row.diff,"%p")}`:"");};
  const higher=!r.key&&!both&&Number.isFinite(now[picked.key])&&choices.some(x=>Number.isFinite(x.c.current[x.key])&&x.c.current[x.key]<now[picked.key])&&choices.every(x=>x===picked||x.c.current[x.key]===null||x.c.current[x.key]<now[picked.key]);
  const shown=both?choices:[picked], status=shown.map(x=>`${x.name}${x.c.current[x.key]!==null?`은 ${now.month}월 말 기준`:` ${now.month}월 말 값 반영 전`}`).join(" · ");
  const row=r.rows.find(x=>x.year===now.year&&x.month!==null);
  const included=!row?"지수 월말 값이 오면 위 연복리에 포함":row.month<now.month?`위 연복리에는 ${row.month}월까지 포함`:"위 연복리에 포함";
  return `<div class="benchmark-ytd"><div class="benchmark-ytd-head">올해 ${now.year}년 ${span} 누적<small>${higher?`누적이 더 높은 ${picked.name} 표시 · `:""}${status} · ${included}</small></div>
    <div class="benchmark-ytd-cells${both?" all":""}">${item("내 누적",pct2(now.rate),now.rate<0)}${both?choices.map(indexCell).join(""):indexCell(picked)+item("차이",pct2(now.diff,"%p"),now.diff<0)}</div></div>`;
}
// 자주 적는 손익 항목은 빈 전용 칸으로 보여 준다. 실제 금액을 넣은 항목만 pnlEntries에 저장하고, 열기만 해서는 기록을 만들지 않는다.
let updateLedgerDividendFx=null;
const LEDGER_PNL_FIELDS=[{broker:"신한",label:"기본계좌+ISA"},{broker:"신한",label:"연금저축"},{broker:"신한",label:"배당"},
  {broker:"키움(영웅문)",label:"실현손익"},{broker:"키움(영웅문)",label:"배당",currency:"USD"}];
// 저장된 pnlEntries를 전용 칸(증권사·구분·통화가 같은 항목, 옛 이름 포함)과 추가 내역으로 나눈 사본. 빈 전용 칸은 이름만 남는다.
function ledgerPnlSlots(m){
  const fixed=LEDGER_PNL_FIELDS.map(p=>({...p})), extra=[], matched=new Set();
  const brokerKey=v=>String(v||"").replace(/\s|\(영웅문\)|증권/g,""), labelKey=v=>String(v||"").replace(/\s/g,"").replace(/·/g,"+").replace(/^배당입금내역$/, "배당");
  for(const entry of Array.isArray(m?.pnlEntries)?m.pnlEntries:[]){
    const i=LEDGER_PNL_FIELDS.findIndex((p,i)=>!matched.has(i)&&brokerKey(p.broker)===brokerKey(entry.broker)&&labelKey(p.label)===labelKey(entry.label)&&(p.currency||"KRW")===(entry.currency||"KRW"));
    if(i<0)extra.push({...entry});else{fixed[i]={...entry};matched.add(i);}
  }
  return {fixed,extra};
}
// 항목별로 적은 달(pnlEntries 있음)에서 비어 있는 전용 칸 수. 0원을 넣은 칸은 채운 것으로 보고, 합계만 적은 달은 0이다.
const ledgerPnlBlanks=m=>Array.isArray(m?.pnlEntries)&&m.pnlEntries.length?ledgerPnlSlots(m).fixed.filter(r=>finite(r.amount)===null&&finite(r.krw)===null).length:0;
// 키움 해외 계좌와 RP를 기록한 계좌는 잔액을 나눠 입력한다. 이름이 바뀌어도 0을 포함한 RP 기록(원화 rp·달러 rpUsd)을 보여 주며 loan은 제외한다.
function ledgerRpAccount(account, m, index){
  const name=String(account.name||"").replace(/\s+/g,"");
  return !account.loan&&((/영웅문|키움/.test(name)&&name.includes("해외"))||finite(m.rp?.[index])!==null||finite(m.rpUsd?.[index])!==null);
}
// 계좌 인덱스를 balances와 함께 맞추는 월 RP 배열: rp(원화 환산액, 원), rpUsd(입력한 달러), rpFx(적용한 원/달러 환율).
const LEDGER_RP_KEYS=["rp","rpUsd","rpFx"];
// RP는 달러로 입력하고 배당처럼 원/달러 125개월선(assetDividendFx)으로 원화 rp를 만든다(pnlDollarKrw 반올림). 저장한 환율은 현재 시세로 다시 바꾸지 않는다.
// 달러 × 저장 환율이 rp와 같을 때만 달러 기록으로 본다. 다르면(달러 칸 이전의 원화 rp, 옛 화면에서 원화로 고친 기록) 원화 rp를 legacy로 그대로 보존한다.
function ledgerRpSaved(m, index){
  const usd=finite(m.rpUsd?.[index]), won=finite(m.rp?.[index]), fx=plus(m.rpFx?.[index]);
  const dollar=usd!==null&&won!==null&&pnlDollarKrw(usd,fx)===won;
  return {usd:dollar?usd:null, fx:dollar?fx:null, legacy:dollar?null:won};
}
// 저장 알림이 아직 안 왔을 때도 다른 탭 기록을 받은 뒤, 창을 열 때의 연도로 대상을 찾는다.
// 이 시점부터 저장 잠금이 얻어질 때까지 바뀐 기록은 saveSectionEdit가 검증한다.
function ledgerYearForWrite(opened, checkAccounts=false){
  assetStore.absorbLocal();
  doc=assetStore.doc;
  const current=doc.ledger?.years.find(y=>y.year===opened.year);
  if(!current){alert(`${opened.year}년 기록이 삭제되었습니다. 입력한 내용은 이 창에서 확인할 수 있습니다.`);return null;}
  // 잔액·RP 입력과 연도 설정의 계좌 번호는 창을 열 때의 계좌 순서를 따른다.
  if(checkAccounts&&(current.accounts.length!==opened.accounts.length||current.accounts.some((account,index)=>{
    const before=opened.accounts[index];
    return account.id!==before.id||account.name!==before.name||!!account.loan!==!!before.loan;
  }))){alert(`${opened.year}년 계좌 목록이 바뀌었습니다. 입력값을 확인한 뒤 창을 다시 열어 주세요.`);return null;}
  return current;
}
// 월 입력 창 자체·그 안의 스크롤에서도 안내 말풍선을 닫는다. 매번 창을 열 때 리스너를 늘리지 않는다.
document.addEventListener("scroll",()=>all(".ledger-tip").forEach(p=>{if(p.matches(":popover-open"))p.hidePopover();}),{capture:true,passive:true});
function openMonth(y, n){
  const f=el("monthForm"), months=ledgerMonths(y), m=months.get(n)||{m:n}, bal=m.balances||[], accounts=ledgerAccounts(y);
  clearAssetDialogWrite(f);
  const supportsPopover=typeof HTMLElement!=="undefined"&&Object.prototype.hasOwnProperty.call(HTMLElement.prototype,"popover");
  const rpHint="영웅문 해외 잔고의 원화추정자산을 넣고, RP는 ‘RP (달러)’ 칸에 달러로 따로 넣습니다. RP는 배당처럼 125개월 평균 환율로 원화 환산합니다.";
  // 저장한 달러 RP는 기록한 환율을 유지하고(금액을 고쳐도 같음), 새 RP와 평균선 갱신 뒤에는 현재 125개월선을 쓴다.
  const rpSaved=new Map(accounts.map(({index})=>[index,ledgerRpSaved(m,index)])), rpKeep=new Set(accounts.filter(({index})=>rpSaved.get(index).fx).map(({index})=>index));
  const rpFx=index=>rpKeep.has(index)?rpSaved.get(index).fx:assetDividendFx(prices);
  const {fixed,extra}=ledgerPnlSlots(m);
  const gaps=new Set(ledgerBalanceGaps(y,m,months).map(x=>x.index)); // 입력이 빠졌을 수 있는 계좌 칸(ledgerBalanceGaps)
  const yearEnd=n===12?ledgerYearEndWarning(y):null;
  const missingYearEnd=new Set(yearEnd?.missing.map(({index})=>index));
  const fxLine="125개월선", savedDividend=finite(fixed[4].amount)!==null&&finite(fixed[4].krw)!==null;
  let dividendFx=pnlDollarFx(fixed[4],assetDividendFx(prices)), dividendBasis=savedDividend?fixed[4].fxBasis:fxLine;
  let dividendFxAt=savedDividend?fixed[4].fxAt:prices?.fx?.maAsOf||prices?.fx?.asOf;
  if(finite(fixed[4].amount)!==null&&finite(fixed[4].krw)===null){const won=pnlDollarKrw(fixed[4].amount,dividendFx);if(won!==null){fixed[4].krw=won;if(dividendFx)fixed[4].fx=dividendFx;}}
  // 경고(⚠)·설명(!)은 이름 옆 작은 버튼으로 두고 누르면 말풍선(popover)으로 펼친다. popover가 없는 브라우저는 부른 쪽에서 예전처럼 글자로 보여 준다.
  // label·title·text는 부른 쪽에서 이스케이프한 값이다. 버튼은 label 밖(span 안)에 둔다.
  const tip=(id,warn,label,title,text)=>`<button class="ledger-tip-button${warn?" warn":""}" type="button" data-ledger-tip="${id}" popovertarget="${id}" aria-label="${label}"><span aria-hidden="true">${warn?"⚠":"!"}</span></button><span class="ledger-tip" id="${id}" popover><strong>${title}</strong><small>${text}</small></span>`;
  const gapText="앞뒤 달에는 잔액이 있습니다. 비워 두면 총자산에 더하지 않아 수익률이 실제와 달라질 수 있습니다. 해지했다면 0원을 입력하세요.";
  const input=(i,label,signed=false)=>{const attrs=`data-pnl-fixed="${i}" data-k="amount" value="${moneyText(fixed[i].amount)}" placeholder="미입력"`;return `<label class="field"><span>${label}</span><input ${attrs} ${signed?signedMoneyAttrs:moneyAttrs}></label>`;}; // 손익 칸만 정수 키패드('-' 키), 배당은 양수
  const normalBalanceFields=[], rpBalanceCards=[];
  accounts.forEach(({account,index})=>{
    const split=ledgerRpAccount(account,m,index), balance=numIn(bal[index]), value=finite(m.rp?.[index]), base=split&&balance!==null&&value!==null?balance-value:bal[index];
    // 계좌 경고: 입력 빠짐(앞뒤 달에 잔액) 또는 12월 잔액 미입력. 12월은 뒤 달이 없어 둘이 겹치지 않는다.
    const warn=gaps.has(index)?["입력 빠짐?",gapText]:missingYearEnd.has(index)?["12월 잔액 미입력","12월 잔액이 비어 있어 연말 총자산이 미완료입니다. 해지한 계좌는 0원을 입력하세요."]:null;
    const warnTip=supportsPopover&&warn?tip(`ledgerWarn${index}`,true,`${escA(account.name)} 경고: ${warn[0]}`,warn[0],warn[1]):"";
    const name=escA(account.name)+(!supportsPopover&&missingYearEnd.has(index)?ledgerWarningIcon("12월 잔액 미입력"):"");
    const inputHtml=`<input name="bal${index}" id="ledgerBal${index}" data-ledger-balance="${index}" ${moneyAttrs} value="${moneyText(base)}"${gaps.has(index)?` placeholder="입력 빠짐?"`:""}>`;
    const field=!split&&warnTip?`<div class="field"><span><label for="ledgerBal${index}">${name}</label>${warnTip}</span>${inputHtml}</div>`
      :`<label class="field" for="ledgerBal${index}"><span>${split?"원화추정자산 (원)":name}</span>${inputHtml}${!supportsPopover&&gaps.has(index)?`<small class="field-hint same-tag">${gapText}</small>`:""}</label>`;
    if(split)rpBalanceCards.push(`<section class="ledger-rp-account"><div class="ledger-rp-head"><strong>${name}</strong>${warnTip}${supportsPopover?tip(`ledgerRpHelp${index}`,false,`${escA(account.name)} 입력 안내`,"원화추정자산",rpHint):""}</div>
        ${field}${!supportsPopover?`<small class="field-hint">${rpHint}</small>`:""}<label class="field" for="ledgerRp${index}"><span>RP (달러)</span><input name="rp${index}" id="ledgerRp${index}" data-ledger-balance="${index}" ${moneyAttrs} value="${moneyText(rpSaved.get(index).usd)}" placeholder="미입력"><small class="field-hint" id="ledgerRpFx${index}"></small></label><div class="pnl-conversion"><span>RP 원화 환산액</span><output id="ledgerRpWon${index}"></output></div><small class="ledger-account-total" id="ledgerAccountTotal${index}" data-ledger-account-total="${index}" hidden></small></section>`);
    else normalBalanceFields.push(field);
  });
  const yearFutures=finite(y.futures)!==null, balanceNote="총자산은 계좌 잔액 합계입니다. 계좌는 ‘연도 설정’에서 더하거나 뺍니다.";
  const futuresText=`그달 선물·옵션 실현손익입니다. 실현손익 합계와 따로 더해 그래프·연 수익률·연환산에 반영합니다.${yearFutures?` 연도 설정에 달을 모르는 선물·옵션 ${escA(wonA(y.futures))}이 따로 있어 마지막 기록 달에 더합니다. 달마다 나눠 넣었다면 그 값은 비워 주세요.`:""}`;
  el("monthTitle").textContent=`${y.year}년 ${n}월`;
  el("monthFields").innerHTML=`<label class="field dialog-wide"><span>실현손익 합계 (원)</span><input name="pnl" ${signedMoneyAttrs} value="${moneyText(monthPnl(m))}"><small class="field-hint" id="pnlTotalHint"></small></label>
    <div class="dialog-wide pnl-broker-grid"><section class="pnl-broker"><h3>신한</h3>${input(0,"기본계좌+ISA (원)",true)}${input(1,"연금저축 (원)",true)}${input(2,"배당 (원)")}</section>
      <section class="pnl-broker"><h3>키움증권</h3>${input(3,"실현손익 (원)",true)}${input(4,"배당 (달러)")}<label class="field"><span id="dividendFxLabel"></span><input name="dividendFx" ${moneyAttrs} readonly placeholder="평균선 필요"><small class="field-hint" id="dividendFxHint"></small></label><div class="pnl-broker-sum"><div class="pnl-conversion"><span>배당 원화 환산액</span><output id="kiwoomDividendWon"></output></div><button class="btn mini ghost" type="button" id="refreshDividendFx">125개월 평균선 갱신</button></div></section></div>
    <details class="dialog-wide pnl-other" id="pnlOther"${extra.length?" open":""}><summary>다른 증권사·항목 추가</summary><div id="pnlEntryRows"></div><button class="btn mini" type="button" id="addPnlEntry">＋ 내역</button></details>
    ${supportsPopover?`<div class="field dialog-wide"><span><label for="ledgerFutures">선물·옵션 손익 (원)</label>${tip("ledgerFuturesTip",yearFutures,yearFutures?"선물·옵션 손익 경고: 연도 설정 금액 확인":"선물·옵션 손익 안내","선물·옵션 손익",futuresText)}</span><input name="futures" id="ledgerFutures" ${signedMoneyAttrs} value="${moneyText(m.futures)}" placeholder="미입력"></div>`
      :`<label class="field dialog-wide"><span>선물·옵션 손익 (원)</span><input name="futures" ${signedMoneyAttrs} value="${moneyText(m.futures)}" placeholder="미입력"><small class="field-hint">${futuresText}</small></label>`}
    <div class="dialog-wide ledger-balance"><h3 class="dialog-wide pnl-balance-title"><span>계좌 잔액 (원)${supportsPopover&&yearEnd&&y.accounts.length?tip("ledgerYearEndWarn",true,"계좌 잔액 경고: 연말 기록 확인","연말 기록 확인",escA(yearEnd.message)):""}${supportsPopover&&accounts.length?tip("ledgerBalanceHelp",false,"계좌 잔액 안내","계좌 잔액",balanceNote):""}</span><output id="ledgerBalanceTotal" hidden></output></h3>
    ${yearEnd&&!supportsPopover?`<div class="dialog-wide field-hint same-tag">${escA(yearEnd.message)}</div>`:""}
    ${normalBalanceFields.length?`<div class="dialog-wide ledger-balance-grid">${normalBalanceFields.join("")}</div>`:""}${rpBalanceCards.join("")}
    ${y.accounts.length?"":supportsPopover&&yearEnd?`<div class="field dialog-wide"><span><label for="ledgerTotal">총자산 (원)</label>${tip("ledgerTotalWarn",true,"총자산 경고: 연말 기록 확인","연말 기록 확인",escA(yearEnd.message))}</span><input name="total" id="ledgerTotal" ${moneyAttrs} value="${moneyText(m.total)}"></div>`
      :`<label class="field dialog-wide"><span>총자산 (원)${ledgerWarningIcon(yearEnd?.message)}</span><input name="total" ${moneyAttrs} value="${moneyText(m.total)}"></label>`}
    ${supportsPopover&&accounts.length?"":`<p class="hint dialog-wide">${accounts.length?balanceNote:y.accounts.length?"‘연도 설정’에서 계좌를 추가한 뒤 잔액을 입력해 주세요.":"계좌가 없는 해는 총자산만 넣습니다. ‘연도 설정’에서 계좌를 더하면 계좌별로 적을 수 있습니다."}</p>`}</div>`;
  // RP 칸의 달러·적용 환율·원화 환산액. 달러 칸이 비면 달러 칸 이전의 원화 rp(legacy)를 그대로 쓰고, 환율이 없으면 won은 null이다.
  const rpParts=index=>{
    const usd=numIn(f[`rp${index}`]?.value);
    if(usd===null)return {usd:null,fx:null,won:rpSaved.get(index)?.legacy??null};
    const fx=plus(rpFx(index));return {usd,fx,won:pnlDollarKrw(usd,fx)};
  };
  const balanceParts=index=>[numIn(f[`bal${index}`]?.value),rpParts(index).won];
  const updateBalances=()=>{
    let total=0, hasValue=false;
    accounts.forEach(({index})=>{
      const [base,value]=balanceParts(index), sum=(base??0)+(value??0);
      if(base!==null||value!==null){total+=sum;hasValue=true;}
      if(f[`rp${index}`]){
        const field=f[`rp${index}`],{usd}=rpParts(index),raw=field.value.replace(/,/g,"").trim(),valid=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)&&usd!==null;
        field.setCustomValidity(raw&&!valid?"금액을 숫자로 입력해 주세요.":usd!==null&&usd<0?"RP는 0달러 이상으로 입력해 주세요.":"");
        const fx=plus(rpFx(index)), legacy=rpSaved.get(index).legacy;
        el(`ledgerRpFx${index}`).textContent=usd===null&&legacy!==null?"기존 원화 기록입니다. 달러로 넣으면 125개월 평균 환율로 바꿉니다."
          :!fx?"125개월 평균선을 불러오면 자동 적용됩니다."
          :rpKeep.has(index)?`125개월 평균 ${moneyInputText(fx)}원 · 기록한 환율`
          :`125개월 평균 ${moneyInputText(fx)}원${prices?.fx?.maAsOf||prices?.fx?.asOf?` · ${prices.fx.maAsOf||prices.fx.asOf}`:""}${prices?.fx?.maStale?" · 갱신 필요":""}`;
        el(`ledgerRpWon${index}`).textContent=value!==null?wonA(value):usd!==null?"평균선 필요":"—";
        const hint=el(`ledgerAccountTotal${index}`);hint.hidden=value===null;hint.textContent=value===null?"":`계좌 합계 ${wonA(sum)} (원화추정자산 + RP)`;
      }
    });
    const output=el("ledgerBalanceTotal");output.hidden=!hasValue;output.textContent=hasValue?`합계 ${wonA(total)}`:"";
  };
  all("[data-ledger-balance]").forEach(x=>x.oninput=updateBalances);updateBalances();
  all("[data-ledger-tip]").forEach(button=>{
    const help=el(button.dataset.ledgerTip);
    // 말풍선이 화면 아래를 넘치면 버튼 위로 뒤집고, 위아래 모두 16px 여백 안쪽에 맞춘다.
    const place=()=>{
      const r=button.getBoundingClientRect(), vw=innerWidth, vh=typeof visualViewport!=="undefined"&&visualViewport?Math.min(innerHeight,visualViewport.height):innerHeight;
      const width=Math.min(300,vw-32), height=help.getBoundingClientRect?.().height||0;
      const below=r.bottom+6, above=r.top-6-height;
      const top=height&&below+height>vh-16?(above>=16?above:Math.max(16,vh-16-height)):Math.max(16,below);
      help.style.top=`${Math.round(top)}px`;
      help.style.left=`${Math.max(16,Math.min(Math.round(r.left),vw-16-width))}px`;
    };
    help.addEventListener("beforetoggle",e=>{if(e.newState==="open"){place();requestAnimationFrame(place);}});
    help.addEventListener("toggle",e=>{if(e.newState==="open")place();});
  });
  // 저장된 상세 내역의 합계는 손입력값이 아니다. 마지막 내역을 지울 때 그 자동 합계를 되살리지 않는다.
  let manualPnl=Array.isArray(m.pnlEntries)&&m.pnlEntries.length?"":f.pnl.value;
  const entries=()=>[...fixed.filter(r=>finite(r.amount)!==null||finite(r.krw)!==null),...extra];
  const update=()=>{
    const rows=entries(), wasAuto=f.pnl.readOnly;f.pnl.readOnly=!!rows.length;
    if(rows.length){f.pnl.value=moneyInputText(pnlEntriesTotal(rows));f.pnl.setCustomValidity("");}
    else if(wasAuto)f.pnl.value=manualPnl;
    el("pnlTotalHint").textContent=rows.length?"입력한 손익과 배당의 원화 합계입니다.":"아래 항목을 입력하면 자동 합산합니다. 합계만 직접 기록할 수도 있습니다.";
    const amount=finite(fixed[4].amount);f.dividendFx.value=moneyInputText(dividendFx);
    el("dividendFxLabel").textContent=dividendBasis===fxLine?"125개월 평균 환율 (원/달러)":"기록된 환율 (원/달러)";
    el("dividendFxHint").textContent=dividendBasis!==fxLine?"기존 기록의 환율입니다. 새 배당은 125개월 평균선을 적용합니다.":dividendFx?`${dividendFxAt?`${dividendFxAt} 기준 · `:""}자동 적용${prices?.fx?.maStale?" · 갱신 필요":""}`:"125개월 평균선을 불러오면 자동 적용됩니다.";
    el("kiwoomDividendWon").textContent=amount!==null?(finite(fixed[4].krw)!==null?wonA(fixed[4].krw):"평균선 필요"):"—";
  };
  const convertDividend=()=>{
    const row=fixed[4], won=pnlDollarKrw(row.amount,dividendFx);delete row.krw;delete row.fx;delete row.fxBasis;delete row.fxAt;
    if(finite(row.amount)!==null){if(plus(dividendFx)){row.fx=dividendFx;if(dividendBasis===fxLine){row.fxBasis=fxLine;if(dividendFxAt)row.fxAt=dividendFxAt;}}if(won!==null)row.krw=won;}
  };
  const useAverage=()=>{dividendFx=assetDividendFx(prices);dividendBasis=fxLine;dividendFxAt=prices?.fx?.maAsOf||prices?.fx?.asOf;};
  all("[data-pnl-fixed]").forEach(x=>x.oninput=()=>{setNum(fixed[Number(x.dataset.pnlFixed)],x.dataset.k,x.value);if(Number(x.dataset.pnlFixed)===4){if(dividendBasis!==fxLine||!plus(fixed[4].fx))useAverage();convertDividend();}update();});
  const fxButton=el("refreshDividendFx");
  // 시세가 새로 오면 기록 환율이 없는 RP는 새 평균선으로 다시 계산하고, 배당은 아직 환산하지 않은 125개월선 기준만 바꾼다.
  updateLedgerDividendFx=()=>{if(!fxButton.isConnected||!dlg("monthDialog").open)return;updateBalances();if(dividendBasis!==fxLine||(finite(fixed[4].amount)!==null&&finite(fixed[4].krw)!==null))return;useAverage();convertDividend();update();};
  fxButton.onclick=async()=>{fxButton.disabled=true;fxButton.textContent="평균선 불러오는 중…";try{await refreshAssetPrices();if(!fxButton.isConnected||!dlg("monthDialog").open)return;useAverage();convertDividend();update();if(assetDividendFx(prices))rpKeep.clear();updateBalances();if(!dividendFx)el("dividendFxHint").textContent=assetConfig()?"125개월 평균선을 받지 못했습니다. 잠시 후 다시 불러와 주세요.":"동기화를 연결해 125개월 평균선을 불러와 주세요.";}finally{fxButton.disabled=false;fxButton.textContent="125개월 평균선 갱신";}};
  // 저장된 양수 환율이 있으면 기존 합산 경로가 계산한다. 직접 입력한 원화가 우선이며 새 달러 내역에는 원화 입력이 필요하다.
  const draw=()=>{
    el("pnlEntryRows").innerHTML=extra.map((r,i)=>`<div class="pnl-entry"><div class="pnl-entry-head"><span>추가 내역 ${i+1}</span><button class="remove" type="button" data-pnl-del="${i}" aria-label="추가 내역 ${i+1} 삭제">삭제</button></div><div class="pnl-entry-grid">
      <label class="field"><span>증권사</span><input data-pnl-entry="${i}" data-k="broker" maxlength="40" required value="${escA(r.broker)}" placeholder="증권사 이름"></label>
      <label class="field"><span>구분 (선택)</span><input data-pnl-entry="${i}" data-k="label" maxlength="80" value="${escA(r.label)}" placeholder="계좌·배당 등"></label>
      <label class="field"><span>금액${r.currency==="USD"?" (달러)":" (원)"}</span><input data-pnl-entry="${i}" data-k="amount" ${signedMoneyAttrs} required value="${moneyText(r.amount)}"></label>
      <label class="field"><span>통화</span><select data-pnl-entry="${i}" data-k="currency"><option value="KRW"${r.currency!=="USD"?" selected":""}>원화</option><option value="USD"${r.currency==="USD"?" selected":""}>달러</option></select></label>
      ${r.currency==="USD"?`<label class="field dialog-wide"><span>원화 입금액 (원)</span><input data-pnl-entry="${i}" data-k="krw" ${signedMoneyAttrs}${plus(r.fx)===null?" required":""} value="${moneyText(r.krw)}"></label>`:""}</div></div>`).join("");
    all("[data-pnl-entry]").forEach(x=>{
      const change=()=>{const r=extra[Number(x.dataset.pnlEntry)],k=x.dataset.k;
        if(k==="currency"){
          if(x.value!==(r.currency==="USD"?"USD":"KRW")){
            // 이전 통화의 원화 환산액·환율을 새 달러 금액에 재사용하지 않는다.
            delete r.krw;delete r.fx;delete r.fxBasis;delete r.fxAt;
          }
          if(x.value==="USD")r.currency="USD";else{delete r.currency;delete r.krw;}draw();return;
        }
        if(k==="amount"||k==="krw")setNum(r,k,x.value);else setText(r,k,x.value);update();};
      if(x.tagName==="SELECT")x.onchange=change;else x.oninput=change;
    });
    all("[data-pnl-del]").forEach(b=>b.onclick=()=>{extra.splice(Number(b.dataset.pnlDel),1);draw();});update();
  };
  f.pnl.oninput=()=>{manualPnl=f.pnl.value;};
  el("addPnlEntry").onclick=()=>{extra.push({broker:""});draw();el("pnlEntryRows").querySelector(`[data-pnl-entry="${extra.length-1}"][data-k="broker"]`).focus();};
  draw();
  const saveMonth=edit=>saveAssetDialog(f,"monthDialog",(isCurrent,signal,onWait)=>assetStore.saveSectionEdit("ledger",edit,isCurrent,signal,onWait));
  el("monthClear").onclick=()=>{
    if(assetDialogWrites.has(f))return;
    if(!confirm(`${y.year}년 ${n}월 기록을 지울까요?`))return;
    if(!ledgerYearForWrite(y))return;
    return saveMonth(ledger=>{
      const current=ledger.years.find(row=>row.year===y.year);
      current.months=current.months.filter(x=>ledgerMonthNumber(x)!==n);
      return true;
    });
  };
  f.onsubmit=e=>{
    e.preventDefault();if(assetDialogWrites.has(f))return;
    if(!ledgerYearForWrite(y,true))return;
    update();updateBalances();if(!f.reportValidity())return;if(finite(fixed[4].amount)&&!dividendFx){alert("원·달러 125개월 평균선을 먼저 불러와 주세요.");return;}
    if(accounts.some(({index})=>{const p=rpParts(index);return p.usd!==null&&p.won===null;})){alert("RP를 원화로 환산하려면 원·달러 125개월 평균선을 먼저 불러와 주세요.");return;}
    const pnl=f.pnl.value, futures=f.futures.value, total=f.total?.value, rows=entries().map(r=>({...r}));
    if(rows.length){if(rows.some(r=>!String(r.broker||"").trim())){alert("내역의 증권사 이름을 넣어 주세요.");return;}if(pnlEntriesTotal(rows)===null){alert("내역의 금액과 원화 입금액을 모두 넣어 주세요.");return;}}
    const parts=new Map(accounts.map(({index})=>[index,rpParts(index)]));
    const balances=new Map(accounts.map(({index})=>[index,numIn(f[`bal${index}`]?.value)]));
    return saveMonth(ledger=>{
      const current=ledger.years.find(row=>row.year===y.year);
      const currentMonth=ledgerMonths(current).get(n), t={...(currentMonth||{m:m.m})};
      for(const key of LEDGER_RP_KEYS)delete t[key]; setNum(t,"pnl",pnl);setNum(t,"futures",futures);delete t.pnlEntries;delete t.balances;
      if(rows.length){t.pnlEntries=rows.map(r=>({...r}));t.pnl=pnlEntriesTotal(rows);}
      // balances는 원화추정자산+RP 원화 환산액 합계, rp는 원화 환산액으로 유지해 옛 저장·계산 경로와 호환한다. 달러 RP만 rpUsd·rpFx를 더하고 비운 RP 배열은 지운다.
      if(current.accounts.length){
        const currentParts=current.accounts.map((acc,i)=>acc.loan?null:parts.get(i));
        const b=current.accounts.map((acc,i)=>{if(acc.loan)return finite(currentMonth?.balances?.[i]);const base=balances.get(i),value=currentParts[i].won;return base===null&&value===null?null:(base??0)+(value??0);});
        const list=(key,pick)=>{const a=current.accounts.map((acc,i)=>acc.loan?finite(currentMonth?.[key]?.[i]):pick(currentParts[i]));while(a.length&&a[a.length-1]===null)a.pop();if(a.length)t[key]=a;};
        while(b.length&&b[b.length-1]===null)b.pop();if(b.length)t.balances=b;
        // 옛 총액은 실제 계좌 잔액을 기록할 때 대체한다. 빈 새 계좌나 숨은 대출만 저장하면 보존한다.
        if(accounts.some(({index})=>b[index]!==null&&b[index]!==undefined))delete t.total;
        list("rp",p=>p.won);list("rpUsd",p=>p.usd);list("rpFx",p=>p.usd===null?null:p.fx);
      }
      else setNum(t,"total",total);
      // 옛 월 표기와 중복 사본을 보존한다. 선택한 기록을 비워도 중복 사본의 값이 다시 나타나지 않게 한다.
      const index=current.months.indexOf(currentMonth), next=[...current.months];
      const keep=Object.keys(t).length>1||next.some(x=>x!==currentMonth&&ledgerMonthNumber(x)===n);
      if(index>=0)next.splice(index,1);
      if(keep){next.splice(index<0?next.length:index,0,t);next.sort((a,b)=>a.m-b.m);}
      current.months=next;
      return true;
    });
  };
  dlg("monthDialog").showModal();
}
function openYear(y){
  const f=el("yearForm"); clearAssetDialogWrite(f); el("yearTitle").textContent=`${y.year}년 설정`;
  f.futures.value=moneyInputText(y.futures); f.futures.setCustomValidity(""); f.note.value=y.note||"";
  // 월별 선물·옵션(월 입력 창)과 달을 모르는 연 합계(이 칸)는 함께 더한다(assets-calc.js yearSummary).
  const monthly=[...ledgerMonths(y).values()].filter(m=>finite(m.futures)!==null);
  el("yearFuturesHint").textContent=`달마다 넣으려면 월 입력 창의 선물·옵션 칸을 쓰세요. 이 칸 금액은 마지막 기록 달에 더합니다.${monthly.length?` 월별 입력 ${monthly.length}개월 합계 ${wonA(monthly.reduce((t,m)=>t+Number(m.futures),0))}.`:""}`;
  // 숨긴 옛 계좌·잔액은 저장 호환을 위해 보존한다. 새 계좌에는 loan 필드를 만들지 않는다.
  const hidden=y.accounts.map((a,i)=>({from:i,name:a.name})).filter(r=>y.accounts[r.from].loan);
  const rows=ledgerAccounts(y).map(({account,index})=>({from:index,name:account.name}));
  const draw=()=>{ el("accountRows").innerHTML=rows.map((r,i)=>`<div class="account-row"><input data-acc-name="${i}" value="${escA(r.name)}" maxlength="40" aria-label="계좌 이름"><button class="remove" type="button" data-acc-del="${i}" aria-label="계좌 삭제">삭제</button></div>`).join("")||`<p class="hint">계좌 없음 · 총자산만 적습니다</p>`;
    all("[data-acc-name]").forEach(x=>x.oninput=()=>{rows[Number(x.dataset.accName)].name=x.value;});
    all("[data-acc-del]").forEach(x=>x.onclick=()=>{const r=rows[Number(x.dataset.accDel)];if(r.from!==null&&y.months.some(m=>finite(m.balances?.[r.from])!==null)&&!confirm(`'${r.name}' 계좌를 지우면 이 해의 그 계좌 잔액도 지워집니다. 계속할까요?`))return;rows.splice(Number(x.dataset.accDel),1);draw();}); };
  draw(); el("addAccount").onclick=()=>{ rows.push({from:null,name:""}); draw(); el("accountRows").querySelector(`[data-acc-name="${rows.length-1}"]`)?.focus(); };
  const saveYear=(edit,after)=>saveAssetDialog(f,"yearDialog",(isCurrent,signal,onWait)=>assetStore.saveSectionEdit("ledger",edit,isCurrent,signal,onWait),after);
  el("yearDelete").onclick=()=>{
    if(assetDialogWrites.has(f))return;
    if(!confirm(`${y.year}년 손익 기록을 모두 지울까요?`))return;
    if(!ledgerYearForWrite(y))return;
    return saveYear(ledger=>{
      const current=ledger.years.find(row=>row.year===y.year);
      ledger.years=ledger.years.filter(row=>row!==current);
      return true;
    },()=>{setUi({year:null});render();});
  };
  f.onsubmit=e=>{
    e.preventDefault();if(assetDialogWrites.has(f))return;if(!f.reportValidity())return;
    const current=ledgerYearForWrite(y,true);if(!current)return;
    const futures=f.futures.value, note=f.note.value;
    const kept=[...rows.filter(r=>r.name.trim()),...hidden].map(r=>({from:r.from,name:r.name.trim()}));
    // 계좌 삭제를 편집한 뒤 다른 탭에서 그 계좌에 기록한 잔액·RP까지 지우지 않는다.
    const accountAmounts=(year,index)=>year.months.flatMap(m=>{
      const values=[m.balances?.[index],...LEDGER_RP_KEYS.map(key=>m[key]?.[index])];
      return values.some(v=>v!==null&&v!==undefined)?[JSON.stringify([m.m,values])]:[];
    }).sort().join("\n");
    if(y.accounts.some((_,i)=>!kept.some(r=>r.from===i)&&accountAmounts(y,i)!==accountAmounts(current,i))){
      alert("삭제할 계좌의 잔액이나 RP 기록이 바뀌었습니다. 입력값을 확인한 뒤 창을 다시 열어 주세요.");return;
    }
    return saveYear(ledger=>{
      const current=ledger.years.find(row=>row.year===y.year);
      setNum(current,"futures",futures); setText(current,"note",note);
      current.accounts=kept.map(r=>({...current.accounts[r.from],name:r.name}));
      current.months.forEach(m=>{for(const key of ["balances",...LEDGER_RP_KEYS]){if(!Array.isArray(m[key]))continue;const b=kept.map(r=>r.from===null?null:m[key][r.from]??null);while(b.length&&b[b.length-1]===null)b.pop();if(b.length)m[key]=b;else delete m[key];}});
      return true;
    });
  };
  dlg("yearDialog").showModal();
}
