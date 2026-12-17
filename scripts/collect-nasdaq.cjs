// NASDAQ Total Return (^XNDX), not the price-only index. Publish USD data after official annual comparison.
const {join}=require('node:path');
const {collect,run}=require('./collect-benchmark-series.cjs');
// Nasdaq Global Indexes, TR calendar year, checked 2026-12-17:
// https://indexes.nasdaqomx.com/docs/fs_xndx.pdf#page=2
const RETURNS={2021:27.51,2022:-32.38,2023:55.13,2024:25.88,2025:21.02};
const META={index:'Nasdaq-100 Total Return',symbol:'^XNDX',currency:'USD',
  sourceName:'Nasdaq Global Indexes · Yahoo Finance',sourceUrl:'https://finance.yahoo.com/quote/%5EXNDX/history/'};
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
const next=(previous,now,fetcher)=>collect(META,verify,previous,now,fetcher);
module.exports={next,verify};
if(require.main===module)run(next,join(__dirname,'../data/nasdaq100-tr.json'),process.argv.slice(2),new Date(),fetch)
  .catch(e=>{console.error(`NASDAQ 자료 미변경: ${e.message}`);process.exitCode=1;});
