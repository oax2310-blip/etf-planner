// NASDAQ-100 Total Return(배당 재투자, Nasdaq, Inc. 산출) 일별 종가를 FRED NASDAQXNDX에서 받아 연말·월말·최근 종가를 data/nasdaq100-tr.json에 기록한다.
// 월별 손익·자산 배분의 NASDAQ 비교(js/ledger-benchmark.js)가 읽는다. 공표 연간 수익률과 ±0.02%p 안이어야 기록하고, 하나라도 다르면 기존 자료를 그대로 둔다.
// FRED는 보통 다음 날 값을 올리므로 마지막 월말 세션 값이 아직 없으면 그달은 다음 실행에서 확정한다(collect-benchmark-series.cjs).
// 개인 기록·토큰·Secrets를 읽지 않는다. 사용: node scripts/collect-nasdaq.cjs [--dry-run]
const {join}=require('node:path');
const {collect,run}=require('./collect-benchmark-series.cjs');
// Nasdaq Global Indexes, TR calendar year, checked 2026-12-17:
// https://indexes.nasdaqomx.com/docs/fs_xndx.pdf#page=2
const RETURNS={2021:27.51,2022:-32.38,2023:55.13,2024:25.88,2025:21.02};
const {readFred}=require('./fed-benchmark.cjs');
const {nasdaqMonthEnd}=require('./nasdaq-month-end.cjs');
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
// 운영 공급원: FRED fredgraph.csv(키 없음). 휴일 결측('.')은 건너뛰고 종가는 소수 둘째 자리로 맞춘다.
const live=(previous,now,fetcher=fetch)=>next(previous,now,{
  sourceName:'Nasdaq, Inc. · FRED',
  sourceUrl:'https://fred.stlouisfed.org/series/NASDAQXNDX',
  read:async()=>({symbol:META.symbol,currency:META.currency,points:
    (await readFred('NASDAQXNDX',fetcher)).filter(p=>p.close!==null).map(p=>({date:p.date,close:Math.round(p.close*100)/100}))})
});
module.exports={next,verify,live};
if(require.main===module)run(live,join(__dirname,'../data/nasdaq100-tr.json'),process.argv.slice(2),new Date())
  .catch(e=>{console.error(`NASDAQ-100 Total Return 수집을 완료하지 못했습니다(${e.message}). 기존 자료는 그대로 둡니다.`);process.exitCode=1;});
