// NASDAQ-100 Total Return(배당 재투자, Nasdaq, Inc. 산출) 일별 종가로 연말·월말·최근 종가를 data/nasdaq100-tr.json에 기록한다.
// 월별 손익·자산 배분의 NASDAQ 비교(js/ledger-benchmark.js)가 읽는다. 공표 연간 수익률과 ±0.02%p 안이어야 기록하고, 하나라도 다르면 기존 자료를 그대로 둔다.
// 공급원: 2020년 말부터의 종가는 FRED NASDAQXNDX(보통 다음 날 올라옴). Yahoo ^XNDX는 과거 시세를 주지 않아 최근 종가 한 건만 쓰며,
// S&P 500·금처럼 그날 저녁 기록되게 한다. 두 곳 모두 Nasdaq 공식 종가다.
// - 신선도: FRED와 Yahoo를 따로 본다. FRED 마지막 값이 7일보다 오래되면 Yahoo가 있어도 기록하지 않는다(stale-fred).
//   Yahoo 값이 7일보다 오래되면 Yahoo 실패로 보고 쓰지 않는다.
// - 대조: FRED가 아직 올리지 않은 날짜의 종가(Yahoo 값)는 파일의 unconfirmed에 모두 남긴다. FRED가 그 날짜를 지나면
//   같은 날짜 값과 ±0.05% 안이어야 하며, 다르거나 FRED에 그 날짜가 없으면 기록하지 않는다. 대조한 날짜는 FRED 값을 쓴다.
//   unconfirmed가 없는 파일은 latest를 미대조 후보로 본다. FRED보다 뒤인 같은 날짜는 새로 받은 Yahoo 값이 앞선 기록을 대신하지만,
//   FRED가 그 날짜를 올린 뒤에는 앞서 게시한 값도 대조한다(새 Yahoo 값이 맞아도 게시한 값이 틀렸으면 기록하지 않음).
// - 복구: 불일치로 멈추면 자동으로 덮어쓰지 않는다. 실패하면 문제 날짜를 모두 알린다: 앞서 게시한 값이 FRED와 다르거나 FRED에 없는 날짜는
//   승인 가능, 이번에 받은 Yahoo 값이 FRED와 다르거나 FRED에 없는 날짜(new-…)는 승인 불가(Yahoo가 정정되거나 다음 거래일 값을 주면 풀림).
//   사용자가 확인한 뒤 main에서 수동 실행하며 accept_fred_dates(YYYY-MM-DD 목록, 쉼표 구분)를 주면 그 실행에서만 목록의 게시값을 FRED 쪽으로 바꾼다
//   (--accept-fred-dates). 승인하지 않은 문제 날짜나 새 Yahoo 문제가 하나라도 남으면, 또는 목록에 실제 문제가 아닌 날짜가 있으면 기록하지 않는다.
//   승인은 파일에 남기지 않는다.
// - 월말: Yahoo 값 때문에 FRED에 아직 없는 월말 세션이 확정 대상이 되면, 그 세션 뒤의 이번 Yahoo 값을 빼고 다시 계산해
//   월말을 다음 실행으로 미룬다. 앞서 게시한 값까지 빠져 최신일이 뒤로 가면 기록하지 않는다(collect-benchmark-series.cjs).
// 개인 기록·쓰기 토큰은 읽지 않는다. 사용: node scripts/collect-nasdaq.cjs [--dry-run] [--accept-fred-dates=YYYY-MM-DD,…]
// 공개통계 전용 FRED_API_KEY가 있으면 공식 API를 사용한다. 키는 환경변수로만 받고 출력하지 않는다.
const {join}=require('node:path');
const {collect,run}=require('./collect-benchmark-series.cjs');
// Nasdaq Global Indexes, TR calendar year, checked 2026-12-17:
// https://indexes.nasdaqomx.com/docs/fs_xndx.pdf#page=2
const RETURNS={2021:27.51,2022:-32.38,2023:55.13,2024:25.88,2025:21.02};
const {readFred}=require('./fed-benchmark.cjs');
const {nasdaqMonthEnd}=require('./nasdaq-month-end.cjs');
const {readYahoo}=require('./yahoo-benchmark.cjs');
const META={index:'Nasdaq-100 Total Return',symbol:'^XNDX',currency:'USD'};
function verify({yearEnd}){
  const closes=Object.fromEntries(yearEnd.map(p=>[p.year,p.close]));
  const verified=[];
  for(const [year,official] of Object.entries(RETURNS)){
    if(+year>yearEnd.at(-1)?.year)continue;
    const returnPct=(closes[year]/closes[year-1]-1)*100;
    if(!Number.isFinite(returnPct)||Math.abs(returnPct-official)>0.02)throw Error(`official-mismatch-${year}`);
    verified.push({period:year,returnPct:Math.round(returnPct*1e4)/1e4,official});
  }
  if(!verified.length)throw Error('no-verification');
  return verified;
}
const next=(previous,now,source=null,annotate)=>collect(META,verify,previous,now,source,{monthEndSession:nasdaqMonthEnd,fixedZone:"America/New_York",annotate});
const SOURCE={sourceName:'Nasdaq, Inc. · FRED · Yahoo Finance',sourceUrl:'https://fred.stlouisfed.org/series/NASDAQXNDX'};
const YAHOO_TOLERANCE=0.0005; // 같은 공식 종가의 반올림 차이만 허용
const MAX_LAG_DAYS=7, MAX_UNCONFIRMED=40, DAY=86400000;
const cents=p=>({date:p.date,close:Math.round(p.close*100)/100});
const nyDate=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const isDay=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&new Date(`${date}T00:00:00Z`).toJSON()?.slice(0,10)===date;
const isClose=p=>p&&isDay(p.date)&&Number.isFinite(p.close)&&p.close>0;
const lagDays=(today,date)=>(Date.parse(today)-Date.parse(date))/DAY;
// 승인 날짜 목록: 실제 날짜만, 중복 없이, 미대조 목록 한도까지.
const validDates=dates=>Array.isArray(dates)&&dates.length<=MAX_UNCONFIRMED&&dates.every(isDay)&&new Set(dates).size===dates.length;
async function live(previous,now,fetcher=fetch,{acceptFredDates=[],env=process.env}={}){
  if(!validDates(acceptFredDates))throw Error('invalid-accept-fred-dates');
  // 실행 기록에 선택한 경로·날짜·건수만 남긴다(키·시세는 제외).
  live.report={fredMode:null,fredLatest:null,yahooLatest:null,yahooError:null,unconfirmed:0,acceptedFredDates:[]};
  const fred=(await readFred('NASDAQXNDX',fetcher,env,mode=>{live.report.fredMode=mode;})).filter(p=>p.close!==null).map(cents);
  const fredLast=fred.at(-1)?.date, fredByDate=new Map(fred.map(p=>[p.date,p.close])), today=nyDate(now);
  live.report.fredLatest=fredLast??null;
  if(!fredLast)throw Error('missing-fred');
  if(lagDays(today,fredLast)>MAX_LAG_DAYS)throw Error('stale-fred');
  // 지난 파일의 미대조 종가는 하나라도 형식이 틀리면 조용히 버리지 않고 기록을 멈춘다(대조 누락 방지).
  const old=previous?.unconfirmed!==undefined?previous.unconfirmed:previous?.latest?[previous.latest]:[];
  if(!Array.isArray(old)||old.length>MAX_UNCONFIRMED||!old.every(p=>isClose(p)&&p.date<=today))throw Error('invalid-unconfirmed');
  const candidates=old.map(p=>({date:p.date,close:p.close,published:true}));
  try{
    // 장중 값은 collect()가 뉴욕 CLOSE_HOUR 기준으로 걸러 최근 종가로 쓰지 않는다.
    const last=(await readYahoo(META.symbol,now,fetcher)).points.at(-1);
    if(last&&lagDays(today,last.date)>MAX_LAG_DAYS)throw Error('stale-yahoo');
    if(last){candidates.push(cents(last));live.report.yahooLatest=last.date;}
  }catch(e){live.report.yahooError=String(e?.message||e).slice(0,80);}
  // FRED가 지난 날짜의 후보를 모두 대조한 뒤 한꺼번에 판단한다(첫 문제에서 멈추면 승인할 날짜를 다 알 수 없다).
  const published=[], fresh=[];
  for(const p of candidates){
    if(p.date>fredLast)continue;
    const official=fredByDate.get(p.date);
    if(official!==undefined&&Math.abs(p.close/official-1)<=YAHOO_TOLERANCE)continue;
    const code=official===undefined?'unconfirmed-close-missing':'yahoo-fred-mismatch';
    (p.published?published:fresh).push({date:p.date,code:p.published?code:`new-${code}`});
  }
  // 사용자가 승인한 날짜의 앞서 게시한 값만 FRED 쪽(값, 또는 그 날짜 없음)으로 바꾼다. 이번에 받은 Yahoo 값은 승인 대상이 아니다.
  const approved=new Set(acceptFredDates), issueDates=published.map(i=>i.date).sort();
  const problems=[...fresh.map(i=>`${i.code}-${i.date}`),...published.filter(i=>!approved.has(i.date)).map(i=>`${i.code}-${i.date}`),
    ...acceptFredDates.filter(d=>!issueDates.includes(d)).sort().map(d=>`accept-fred-date-unused-${d}`)];
  if(problems.length){
    const error=Error(problems.join(','));
    error.approvable=issueDates;error.unapprovable=fresh.map(i=>i.date).sort();
    throw error;
  }
  live.report.acceptedFredDates=[...acceptFredDates].sort();
  let extra=[...new Map(candidates.filter(p=>p.date>fredLast).map(({date,close})=>[date,{date,close}])).values()].sort((a,b)=>a.date.localeCompare(b.date));
  for(;;){
    const points=extra;
    try{
      const file=await next(previous,now,{...SOURCE,read:async()=>({symbol:META.symbol,currency:META.currency,points:[...fred,...points]})},
        current=>({unconfirmed:points.filter(p=>p.date<=current.latest.date)}));
      live.report.unconfirmed=(file??previous)?.unconfirmed?.length??0;
      return file;
    }catch(e){
      const missing=/^incomplete-month-(\d{4})-(\d{2})$/.exec(e.message);
      if(!missing)throw e;
      const session=nasdaqMonthEnd(Number(missing[1]),Number(missing[2])), keep=points.filter(p=>p.date<session);
      if(keep.length===points.length)throw e;
      extra=keep;
    }
  }
}
module.exports={next,verify,live};
// 수동 실행의 승인 날짜는 --accept-fred-dates=YYYY-MM-DD,… 한 번만 받는다(쉼표 앞뒤 공백 허용). 나머지 인수는 run()이 확인한다(--dry-run 외 거부).
const ACCEPT_FLAG='--accept-fred-dates=';
function cliOptions(argv){
  const accept=argv.filter(arg=>arg.startsWith(ACCEPT_FLAG));
  if(accept.length>1)throw Error('invalid-accept-fred-dates');
  const acceptFredDates=accept.length?accept[0].slice(ACCEPT_FLAG.length).split(',').map(d=>d.trim()):[];
  if(!validDates(acceptFredDates))throw Error('invalid-accept-fred-dates');
  return {argv:argv.filter(arg=>!arg.startsWith(ACCEPT_FLAG)),acceptFredDates};
}
// 실패 안내: 승인할 수 있는 게시값 날짜와 승인으로 풀리지 않는 새 Yahoo 문제를 나눠 알린다(값은 쓰지 않음).
function recoveryHint(error){
  const ok=error?.approvable??[], no=error?.unapprovable??[], hints=[];
  if(no.length)hints.push(`이번에 받은 Yahoo ${no.join(', ')} 종가가 FRED와 다르거나 FRED에 없습니다. 승인으로 바꿀 수 없으며 Yahoo가 정정되거나 다음 거래일 값을 주면 다시 대조합니다.`);
  if(ok.length)hints.push(`앞서 게시한 ${ok.join(', ')} 종가가 FRED와 다르거나 FRED에 없습니다. 확인 뒤${no.length?' 위 Yahoo 문제가 풀리면':''} 이 워크플로를 main에서 수동 실행하며 accept_fred_dates에 ${ok.join(',')}를 넣으면 그 날짜들을 FRED 쪽으로 바꿉니다.`);
  return hints.length?' '+hints.join(' '):'';
}
Object.assign(module.exports,{cliOptions,recoveryHint});
if(require.main===module)Promise.resolve().then(()=>{
  const {argv,acceptFredDates}=cliOptions(process.argv.slice(2));
  return run((previous,now)=>live(previous,now,fetch,{acceptFredDates}),join(__dirname,'../data/nasdaq100-tr.json'),argv,new Date());
}).finally(()=>{if(live.report)console.log(JSON.stringify(live.report));})
  .catch(e=>{
    console.error(`NASDAQ-100 Total Return 수집을 완료하지 못했습니다(${e.message}). 기존 자료는 그대로 둡니다.${recoveryHint(e)}`);process.exitCode=1;
  });
