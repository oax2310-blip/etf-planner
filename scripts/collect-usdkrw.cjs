// USD/KRW 종가만 검증 대상이다. FRED 뉴욕 정오 관측값은 교차 검증용이며 종가나 공개 자료에 사용하지 않는다.
// https://fred.stlouisfed.org/series/DEXKOUS (checked 2026-12-17)
const {join}=require('node:path');
const {collect,runDry}=require('./collect-benchmark-series.cjs');
const {readYahoo,dayIn}=require('./yahoo-benchmark.cjs');
const {readFred}=require('./fed-benchmark.cjs');
const META={index:'USD/KRW',symbol:'KRW=X',currency:'KRW'};
async function verify(summary,points,{fetchReference}){
  if(typeof fetchReference!=='function')throw Error('missing-fx-reference');
  const rows=await readFred('DEXKOUS',fetchReference);
  const reference=new Map(rows.filter(p=>p.close!==null).map(p=>[p.date,p.close]));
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
    return {date,verified:true};
  });
}
const next=(previous,now,source=null)=>collect(META,verify,previous,now,source,{includeDaily:true});
// 공급 범위의 진단이며 FX 월말 종가라고 확정하지 않는다. Yahoo의 현지 날짜 당일 행은 장중일 수 있어 제외한다.
async function diagnostic(previous,now,fetcher=fetch){
  const raw=await readYahoo(META.symbol,now,fetcher), today=dayIn(now.getTime(),raw.zone), points=raw.points.filter(p=>p.date<today);
  const latest=points.at(-1);
  if(!latest)throw Error('missing-latest');
  const minDate='2020-12-01', base=points[0]?.date;
  if(!base||base<minDate||base>'2020-12-07')throw Error('missing-base');
  const yearEnd=[];
  for(let year=2020;year<Number(today.slice(0,4));year++){
    const point=points.findLast(p=>p.date.startsWith(`${year}-12-`));
    if(!point||Number(point.date.slice(-2))<24)throw Error(`incomplete-year-${year}`);
    yearEnd.push({year,...point});
  }
  return {latest,verified:await verify({yearEnd},points,{fetchReference:fetcher})};
}
module.exports={next,verify,diagnostic};
if(require.main===module)runDry(diagnostic,join(__dirname,'../data/usdkrw.json'),process.argv.slice(2),new Date())
  .catch(e=>{console.error(`원·달러 자료 미변경: ${e.message}`);process.exitCode=1;});
