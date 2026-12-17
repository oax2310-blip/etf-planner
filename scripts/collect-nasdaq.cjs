// NASDAQ 총수익 지수 종가를 검증한다. FRED 자료를 읽기 전용으로 검증하고 관측값을 내보내지 않는다.
const {join}=require('node:path');
const {collect,runDry}=require('./collect-benchmark-series.cjs');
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
    verified.push({period:year,returnPct,official});
  }
  if(!verified.length)throw Error('no-verification');
  return verified;
}
const next=(previous,now,source=null)=>collect(META,verify,previous,now,source,{monthEndSession:nasdaqMonthEnd,fixedZone:"America/New_York"});
const diagnostic=(previous,now,fetcher=fetch)=>next(previous,now,{
  sourceName:'Nasdaq, Inc., via FRED',
  sourceUrl:'https://fred.stlouisfed.org/series/NASDAQXNDX',
  read:async()=>({symbol:META.symbol,currency:META.currency,points:
    (await readFred('NASDAQXNDX',fetcher)).filter(p=>p.close!==null)})
});
module.exports={next,verify,diagnostic};
if(require.main===module)runDry(diagnostic,join(__dirname,'../data/nasdaq100-tr.json'),process.argv.slice(2),new Date())
  .catch(e=>{console.error(`NASDAQ 자료 미변경: ${e.message}`);process.exitCode=1;});
