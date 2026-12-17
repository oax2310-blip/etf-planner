// USD/KRW 종가만 검증 대상이다. FRED 뉴욕 정오 관측값은 교차 검증용이며 종가나 공개 자료에 사용하지 않는다.
// https://fred.stlouisfed.org/series/DEXKOUS (checked 2026-12-17)
const {join}=require('node:path');
const {collect,runDry}=require('./collect-benchmark-series.cjs');
const META={index:'USD/KRW',symbol:'KRW=X',currency:'KRW'};
async function verify(summary,points,{fetchReference}){
  if(typeof fetchReference!=='function')throw Error('missing-fx-reference');
  const response=await fetchReference('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DEXKOUS&cosd=2020-12-01',{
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
    return {date,verified:true};
  });
}
const next=(previous,now,source=null)=>collect(META,verify,previous,now,source,{includeDaily:true});
module.exports={next,verify};
if(require.main===module)runDry(next,join(__dirname,'../data/usdkrw.json'),process.argv.slice(2),new Date())
  .catch(e=>{console.error(`원·달러 자료 미변경: ${e.message}`);process.exitCode=1;});
