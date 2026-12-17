// Daily KRW per USD closes. Yahoo is primary for daily availability; FRED's New York noon
// reference is released later, so it corroborates the series but never supplies display dates.
// https://fred.stlouisfed.org/series/DEXKOUS (checked 2026-12-17)
const {join}=require('node:path');
const {collect,run}=require('./collect-benchmark-series.cjs');
const META={index:'USD/KRW',symbol:'KRW=X',currency:'KRW',sourceName:'Yahoo Finance',
  sourceUrl:'https://finance.yahoo.com/quote/KRW%3DX/history/'};
async function verify(summary,points,fetcher){
  const response=await fetcher('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DEXKOUS&cosd=2020-12-01',{
    signal:AbortSignal.timeout(30000),credentials:'omit'
  });
  if(!response.ok)throw Error(`fred-http-${response.status}`);
  const rows=(await response.text()).trim().split(/\r?\n/);
  if(!/^(?:observation_date|DATE),DEXKOUS$/.test(rows.shift()))throw Error('invalid-fred-response');
  const reference=new Map();
  for(const row of rows){
    const [date,raw]=row.split(',');
    const rate=Number(raw);
    if(/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(rate)&&rate>0)reference.set(date,rate);
  }
  // Check the latest common date and each year's last common December date.
  // 5% accommodates different observation times; a wrong currency/scale is still rejected.
  const common=points.filter(p=>reference.has(p.date));
  if(!common.length)throw Error('no-fx-verification');
  const anchors=new Map([[common.at(-1).date,common.at(-1)]]);
  for(const {year} of summary.yearEnd){
    const row=common.findLast(p=>p.date.startsWith(`${year}-12-`));
    if(!row)throw Error(`missing-fred-year-${year}`);
    anchors.set(row.date,row);
  }
  return [...anchors.values()].map(({date,close})=>{
    const fred=reference.get(date);
    if(Math.abs(close/fred-1)>0.05)throw Error(`fx-reference-mismatch-${date}`);
    return {date,close,fred};
  });
}
const next=(previous,now,fetcher)=>collect(META,verify,previous,now,fetcher,true);
module.exports={next,verify};
if(require.main===module)run(next,join(__dirname,'../data/usdkrw.json'),process.argv.slice(2),new Date(),fetch)
  .catch(e=>{console.error(`원·달러 자료 미변경: ${e.message}`);process.exitCode=1;});
