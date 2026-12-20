// 원·달러 일별 종가(Yahoo Finance KRW=X, 런던 날짜 기준 일봉)를 data/usdkrw.json의 daily·latest에 기록한다.
// 월별 손익·자산 배분의 지수 원화 환산(js/ledger-benchmark.js benchmarkKrwReturn)이 읽는다.
// FRED DEXKOUS(뉴욕 정오 매입률)는 교차 확인에만 쓰며 기록하지 않는다: 최근 공통일과 각 해 12월 마지막 공통일이 ±5% 안이어야 한다
// (관측 시각 차이를 허용하되 잘못된 통화·단위는 거부). DEXKOUS는 FRB H.10으로 한 주씩 묶여 올라오므로 며칠 늦는 것이 정상이다.
// 다만 실제로 대조한 마지막 공통 관측일(Yahoo와 DEXKOUS가 모두 있는 날)이 21일보다 오래되면 최근 환율을 대조할 수 없으므로
// Yahoo·DEXKOUS 각자의 최신일이 새로워도 기록하지 않는다(stale-fx-reference).
// 오늘 일봉은 UTC 21시(뉴욕 장 마감 뒤) 이후에만 그날 환율로 넣고, 다음 날 실행에서 마감 값으로 정정한다. 그 전에는 장중이라 제외한다.
// 이렇게 해야 같은 저녁 기록되는 S&P 500·금 최근 종가가 같은 날 환율로 원화 환산된다.
// 한 번 게시한 날짜가 새 응답에서 빠지거나 최신일이 뒤로 가면 기록하지 않는다. 같은 날짜의 값 정정은 허용한다.
// 개인 기록·쓰기 토큰은 읽지 않는다. 공개통계 전용 FRED_API_KEY는 선택적 환경변수이며 출력하지 않는다. 사용: node scripts/collect-usdkrw.cjs [--dry-run]
// https://fred.stlouisfed.org/series/DEXKOUS (checked 2026-12-17)
const {join}=require('node:path');
const {run}=require('./collect-benchmark-series.cjs');
const {readYahoo,dayIn}=require('./yahoo-benchmark.cjs');
const {readFred}=require('./fed-benchmark.cjs');
const META={index:'USD/KRW',symbol:'KRW=X',currency:'KRW'};
const FIRST_YEAR=2020; // 2021년 비교의 시작 환율(2020년 12월 말)이 필요하다.
const DAY=86400000, MAX_REFERENCE_LAG_DAYS=21;
async function verify(summary,points,{fetchReference,env=process.env,onFredMode}){
  if(typeof fetchReference!=='function')throw Error('missing-fx-reference');
  const rows=await readFred('DEXKOUS',fetchReference,env,onFredMode);
  const reference=new Map(rows.filter(p=>p.close!==null).map(p=>[p.date,p.close]));
  verify.referenceLatest=[...reference.keys()].at(-1)??null;
  const common=points.filter(p=>reference.has(p.date));
  verify.verifiedLatest=common.at(-1)?.date??null;
  if(!common.length)throw Error('no-fx-verification');
  if(Date.parse(summary.today)-Date.parse(common.at(-1).date)>MAX_REFERENCE_LAG_DAYS*DAY)throw Error('stale-fx-reference');
  const anchors=new Map([[common.at(-1).date,common.at(-1)]]);
  for(const {year} of summary.yearEnd){
    const row=common.findLast(p=>p.date.startsWith(`${year}-12-`));
    if(!row)throw Error(`missing-fred-year-${year}`);
    anchors.set(row.date,row);
  }
  return [...anchors.values()].map(({date,close})=>{
    const fred=reference.get(date);
    if(Math.abs(close/fred-1)>0.05)throw Error(`fx-reference-mismatch-${date}`);
    return {date,verified:true};
  });
}
const iso=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&new Date(`${date}T00:00:00Z`).toJSON()?.slice(0,10)===date;
// source = {sourceName, sourceUrl, read(now) → {symbol,currency,zone,points:[{date,close}]}, fetchReference, env, onFredMode}
async function next(previous,now,source=null){
  if(!source)throw Error('missing-source-adapter');
  const {read,sourceName,sourceUrl}=source;
  if(typeof read!=='function'||typeof sourceName!=='string'||!sourceName||typeof sourceUrl!=='string'||!sourceUrl.startsWith('https://'))
    throw Error('invalid-source-adapter');
  const raw=await read(now);
  if(raw?.symbol!==META.symbol||raw.currency!==META.currency||typeof raw.zone!=='string')throw Error('unexpected-series');
  const today=dayIn(now.getTime(),raw.zone), afterUsClose=now.getUTCHours()>=21, seen=new Set(), points=[];
  for(const p of raw.points??[]){
    if(!iso(p?.date)||!Number.isFinite(p.close)||p.close<=0||seen.has(p.date))throw Error('invalid-close');
    seen.add(p.date);
    if(p.date<today||p.date===today&&afterUsClose)points.push({date:p.date,close:Math.round(p.close*100)/100});
  }
  points.sort((a,b)=>a.date.localeCompare(b.date));
  const latest=points.at(-1);
  if(!latest)throw Error('missing-latest');
  if(Date.parse(today)-Date.parse(latest.date)>7*DAY)throw Error('stale-source');
  // 2021년 비교의 시작점(2020년 12월 말)과 지난해까지 각 해 12월 말(24일 이후) 환율이 있어야 한다.
  const thisYear=Number(today.slice(0,4)), yearEnd=[];
  for(let year=FIRST_YEAR;year<thisYear;year++){
    const point=points.findLast(p=>p.date.startsWith(`${year}-12-`));
    if(!point||Number(point.date.slice(8))<24)throw Error(`incomplete-year-${year}`);
    yearEnd.push({year,...point});
  }
  const old=previous&&typeof previous==='object'?previous:null;
  if(old?.latest?.date>latest.date)throw Error('latest-date-regressed');
  const daily=Object.fromEntries(points.filter(p=>p.date>=`${FIRST_YEAR}-12-01`).map(p=>[p.date,p.close]));
  if(Object.keys(old?.daily||{}).some(date=>!(date in daily)))throw Error('missing-published-daily-point');
  const verified=await verify({yearEnd,today},points,source);
  const file={schemaVersion:1,...META,sourceName,sourceUrl,fetchedAt:now.toISOString(),verified,daily,latest};
  return old&&JSON.stringify({...old,fetchedAt:undefined})===JSON.stringify({...file,fetchedAt:undefined})?null:file;
}
// 실행 기록용: 선택 경로와 참조·대조한 날짜만 남긴다(키·시세는 제외).
async function live(previous,now,fetcher=fetch,env=process.env){
  verify.referenceLatest=null;verify.verifiedLatest=null;
  let fredMode=null;
  try{
    return await next(previous,now,{
      sourceName:'Yahoo Finance',sourceUrl:'https://finance.yahoo.com/quote/KRW%3DX/history/',
      read:t=>readYahoo(META.symbol,t,fetcher),fetchReference:fetcher,env,onFredMode:mode=>{fredMode=mode;}
    });
  }finally{live.report={fredMode,referenceLatest:verify.referenceLatest,verifiedLatest:verify.verifiedLatest};}
}
module.exports={next,verify,live};
if(require.main===module)run(live,join(__dirname,'../data/usdkrw.json'),process.argv.slice(2),new Date())
  .finally(()=>{if(live.report)console.log(JSON.stringify(live.report));})
  .catch(e=>{console.error(`원·달러 환율 수집을 완료하지 못했습니다(${e.message}). 기존 자료는 그대로 둡니다.`);process.exitCode=1;});
