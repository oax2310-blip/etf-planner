// Federal Reserve Board H.10, DEXKOUS via FRED: Public Domain, citation requested.
// https://fred.stlouisfed.org/series/DEXKOUS (checked 2026-12-17).
// These are New York noon buying rates (KRW/USD), NOT a closing-price series.
// Official publication is weekly; never fill out an incomplete release with inferred rates.
const {join}=require('node:path');
const fs=require('node:fs/promises');
const {readFred}=require('./fed-benchmark.cjs');
const {checkDates}=require('./collect-benchmark-series.cjs');
const {lastWeekday}=require('./month-close.cjs');
const META={schemaVersion:1,index:'USD/KRW',symbol:'DEXKOUS',currency:'KRW',basis:'noon buying rate',
  sourceName:'Federal Reserve Board (H.10), retrieved from FRED, Federal Reserve Bank of St. Louis',
  sourceUrl:'https://fred.stlouisfed.org/series/DEXKOUS'};
async function next(previous,now,fetcher=fetch){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const rows=(await readFred('DEXKOUS',fetcher)).filter(row=>row.date<=today);
  // Holiday observation rows are recorded as blank/dot. Only numeric observations become rates.
  const values=rows.filter(row=>row.close!==null), latest=values.at(-1);
  if(!latest)throw Error('missing-latest');
  const lastByMonth=new Map(values.map(p=>[p.date.slice(0,7),p]));
  const yearEnd=[],monthEnd=[], covered=rows.at(-1).date;
  for(let y=2020;y<=Number(today.slice(0,4));y++){
    for(let m=y===2020?12:1;m<=12;m++){
      if(lastWeekday(y,m)>covered)break;
      const ym=`${y}-${String(m).padStart(2,'0')}`, point=lastByMonth.get(ym);
      if(!point||Date.parse(lastWeekday(y,m))-Date.parse(point.date)>5*864e5)throw Error(`incomplete-month-${ym}`);
      if(m===12)yearEnd.push({year:y,...point});
      if(y>2020)monthEnd.push({ym,...point});
    }
  }
  if(!yearEnd.length)throw Error('missing-base');
  const daily=Object.fromEntries(values.map(p=>[p.date,p.close]));
  if(previous?.symbol==='DEXKOUS'){
    checkDates(previous,{latest,yearEnd,monthEnd});
    if(previous.coverageThrough>covered)throw Error('coverage-date-regressed');
    if(Object.keys(previous.daily||{}).some(date=>!Object.hasOwn(daily,date)))throw Error('missing-published-daily-point');
  }
  const file={...META,fetchedAt:now.toISOString(),coverageThrough:covered,yearEnd,monthEnd,latest,daily};
  return JSON.stringify({...previous,fetchedAt:undefined})===JSON.stringify({...file,fetchedAt:undefined})?null:file;
}
async function main(args=process.argv.slice(2),now=new Date(),fetcher=fetch,out=join(__dirname,'../data/usdkrw.json')){
  if(args.length>1||args.length&&args[0]!=='--dry-run')throw Error('invalid-arguments');
  let previous=null;
  try{previous=JSON.parse(await fs.readFile(out,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  const file=await next(previous,now,fetcher);
  if(file&&!args.length){
    const temp=out+'.tmp';
    await fs.writeFile(temp,`${JSON.stringify(file,null,2)}\n`);
    await fs.rename(temp,out);
  }
  console.log(JSON.stringify({dryRun:!!args.length,changed:!!file,latestDate:(file??previous)?.latest?.date}));
}
module.exports={next,main};
if(require.main===module)main().catch(e=>{console.error(`원·달러 자료 미변경: ${e.message}`);process.exitCode=1;});
