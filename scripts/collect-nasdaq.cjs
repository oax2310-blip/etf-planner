// NASDAQ-100 Total Return(배당 재투자, Nasdaq, Inc. 산출) 일별 종가로 연말·월말·최근 종가를 data/nasdaq100-tr.json에 기록한다.
// 월별 손익·자산 배분의 NASDAQ 비교(js/ledger-benchmark.js)가 읽는다. 공표 연간 수익률과 ±0.02%p 안이어야 기록하고, 하나라도 다르면 기존 자료를 그대로 둔다.
// 공급원: 2020년 말부터의 종가는 FRED NASDAQXNDX(보통 다음 날 올라옴). Yahoo ^XNDX는 과거 시세를 주지 않아 최근 종가 한 건만 쓰며,
// S&P 500·금처럼 그날 저녁 기록되게 한다. 두 곳 모두 Nasdaq 공식 종가이므로 같은 날짜가 겹치면 ±0.05% 안이어야 하고 FRED 값을 쓴다.
// Yahoo가 실패하면 지난 실행에 기록한 최근 종가를 유지하고(FRED가 따라잡으면 그날 값과 대조), 둘 다 FRED보다 뒤가 아니면 FRED만 쓴다. Yahoo 값 때문에 FRED가 아직 올리지 않은 월말 세션이 확정 대상이 되면
// 그 실행은 FRED만으로 기록하고 월말은 다음 실행에서 확정한다(collect-benchmark-series.cjs).
// 개인 기록·토큰·Secrets를 읽지 않는다. 사용: node scripts/collect-nasdaq.cjs [--dry-run]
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
const next=(previous,now,source=null)=>collect(META,verify,previous,now,source,{monthEndSession:nasdaqMonthEnd,fixedZone:"America/New_York"});
const SOURCE={sourceName:'Nasdaq, Inc. · FRED · Yahoo Finance',sourceUrl:'https://fred.stlouisfed.org/series/NASDAQXNDX'};
const YAHOO_TOLERANCE=0.0005; // 같은 공식 종가의 반올림 차이만 허용
const cents=p=>({date:p.date,close:Math.round(p.close*100)/100});
const nyDate=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const isDay=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&new Date(`${date}T00:00:00Z`).toJSON()?.slice(0,10)===date;
async function live(previous,now,fetcher=fetch){
  const fred=(await readFred('NASDAQXNDX',fetcher)).filter(p=>p.close!==null).map(cents);
  const withPoints=points=>next(previous,now,{...SOURCE,read:async()=>({symbol:META.symbol,currency:META.currency,points})});
  const fredLast=fred.at(-1)?.date, fredByDate=new Map(fred.map(p=>[p.date,p.close])), today=nyDate(now);
  // FRED보다 뒤인 최근 종가 후보: Yahoo 최근 종가와, 지난 실행에 기록한 최근 종가(Yahoo가 실패한 실행에서 최신일이 뒤로 가지 않게).
  // 같은 날짜면 새로 받은 Yahoo 값이 지난 기록보다 우선한다(뒤에 넣은 값이 남음).
  const candidates=[], kept=previous?.latest;
  if(kept&&isDay(kept.date)&&Number.isFinite(kept.close)&&kept.close>0&&kept.date<=today)candidates.push({date:kept.date,close:kept.close});
  // 실행 기록용: 공급원별 마지막 날짜만 남긴다(값은 남기지 않음).
  live.report={fredLatest:fredLast??null,yahooLatest:null,yahooError:null};
  try{
    // 장중 값은 collect()가 뉴욕 CLOSE_HOUR 기준으로 걸러 최근 종가로 쓰지 않는다.
    const last=(await readYahoo(META.symbol,now,fetcher)).points.at(-1);
    if(last){candidates.push(cents(last));live.report.yahooLatest=last.date;}
  }catch(e){live.report.yahooError=String(e?.message||e).slice(0,80);}
  // FRED가 같은 날짜 값을 올렸으면 대조하고 FRED 값을 쓴다.
  for(const p of candidates){
    const official=fredByDate.get(p.date);
    if(official!==undefined&&Math.abs(p.close/official-1)>YAHOO_TOLERANCE)throw Error(`yahoo-fred-mismatch-${p.date}`);
  }
  const extra=[...new Map(candidates.filter(p=>fredLast&&p.date>fredLast).map(p=>[p.date,p])).values()];
  if(!extra.length)return withPoints(fred);
  try{return await withPoints([...fred,...extra]);}
  catch(e){if(/^incomplete-month-/.test(e.message))return withPoints(fred);throw e;}
}
module.exports={next,verify,live};
if(require.main===module)run(live,join(__dirname,'../data/nasdaq100-tr.json'),process.argv.slice(2),new Date())
  .finally(()=>{if(live.report)console.log(JSON.stringify(live.report));})
  .catch(e=>{console.error(`NASDAQ-100 Total Return 수집을 완료하지 못했습니다(${e.message}). 기존 자료는 그대로 둡니다.`);process.exitCode=1;});
