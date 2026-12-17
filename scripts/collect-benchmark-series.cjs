// Public daily closes shared by NASDAQ and USD/KRW collectors. No private data or credentials.
const {closedMonthCutoff,CLOSE_HOUR}=require('./month-close.cjs');
const dateIn=(t,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t));

function parseChart(payload,symbol,currency){
  const r=payload?.chart?.result?.[0], ts=r?.timestamp, cs=r?.indicators?.quote?.[0]?.close;
  if(!r||payload.chart.error||!Array.isArray(ts)||!Array.isArray(cs)||ts.length!==cs.length)throw Error('invalid-response');
  if(r.meta?.symbol!==symbol||r.meta?.currency!==currency)throw Error('unexpected-series');
  const zone=r.meta.exchangeTimezoneName||'America/New_York';
  const byDate=new Map();
  ts.forEach((t,i)=>{
    const close=cs[i];
    if(Number.isFinite(t)&&Number.isFinite(close)&&close>0)byDate.set(dateIn(t*1000,zone),close);
  });
  return {zone,points:Array.from(byDate,([date,close])=>({date,close})).sort((a,b)=>a.date.localeCompare(b.date))};
}
async function fetchChart(symbol,now,fetcher){
  const period1=Date.UTC(2020,11,1)/1000, period2=Math.floor(now.getTime()/1000);
  let error;
  for(const host of ['query1.finance.yahoo.com','query2.finance.yahoo.com']){
    try{
      const response=await fetcher(`https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${period1}&period2=${period2}&interval=1d`,{
        signal:AbortSignal.timeout(30000),credentials:'omit',headers:{'User-Agent':'Mozilla/5.0 (compatible; etf-planner-public-statistics/1.0)',Accept:'application/json'}
      });
      if(!response.ok)throw Error(`http-${response.status}`);
      return await response.json();
    }catch(e){error=e;}
  }
  throw error;
}
function summarize(points,today){
  const year=Number(today.slice(0,4)), month=Number(today.slice(5,7));
  const last=new Map(points.map(p=>[p.date.slice(0,7),p])), latest=points.at(-1);
  function requireMonth(y,m){
    const ym=`${y}-${String(m).padStart(2,'0')}`, p=last.get(ym);
    if(!p||Number(p.date.slice(8))<new Date(Date.UTC(y,m,0)).getUTCDate()-4)throw Error(`incomplete-month-${ym}`);
    return {ym,...p};
  }
  const yearEnd=[],monthEnd=[];
  for(let y=2020;y<year;y++){
    const {date,close}=requireMonth(y,12);
    yearEnd.push({year:y,date,close});
  }
  for(let y=2021;y<year;y++)for(let m=1;m<=12;m++)monthEnd.push(requireMonth(y,m));
  for(let m=1;m<month;m++)monthEnd.push(requireMonth(year,m));
  if(!latest)throw Error('missing-latest');
  return {yearEnd,monthEnd,latest};
}
function checkDates(previous,summary){
  if(previous?.latest?.date>summary.latest.date)throw Error('latest-date-regressed');
  for(const [series,key] of [['yearEnd','year'],['monthEnd','ym']]){
    const old=new Map((Array.isArray(previous?.[series])?previous[series]:[]).map(p=>[p[key],p.date]));
    for(const row of summary[series]){
      if(old.get(row[key])>row.date||
          (previous?.latest?.date?.startsWith(series==='yearEnd'?`${row.year}-12-`:`${row.ym}-`)&&previous.latest.date>row.date))
        throw Error(`${series}-date-regressed-${row[key]}`);
    }
  }
}
function finalPoints(points,now,zone){
  const date=dateIn(now,zone);
  const hour=Number(new Intl.DateTimeFormat('en-CA',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(now));
  return points.filter(p=>p.date<date||p.date===date&&hour>=CLOSE_HOUR);
}
async function collect(meta,verify,previous,now,fetcher,includeDaily=false){
  const parsed=parseChart(await fetchChart(meta.symbol,now,fetcher),meta.symbol,meta.currency);
  const points=finalPoints(parsed.points,now,parsed.zone);
  const summary=summarize(points,closedMonthCutoff(now,parsed.zone,points));
  checkDates(previous,summary);
  const verified=await verify(summary,points,fetcher);
  const result={schemaVersion:1,...meta,fetchedAt:now.toISOString(),verified,...summary};
  if(includeDaily){
    result.daily=Object.fromEntries(points.map(p=>[p.date,p.close]));
    if(Object.keys(previous?.daily||{}).some(date=>!(date in result.daily)))throw Error('missing-published-daily-point');
  }
  return JSON.stringify({...previous,fetchedAt:undefined})===JSON.stringify({...result,fetchedAt:undefined})?null:result;
}
async function run(collector,out,argv,now,fetcher){
  const fs=require('node:fs');
  let previous=null;
  try{previous=JSON.parse(fs.readFileSync(out,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  const file=await collector(previous,now,fetcher);
  const dryRun=argv.includes('--dry-run');
  console.log(JSON.stringify({dryRun,changed:!!file,latest:file?.latest,verified:file?.verified}));
  if(file&&!dryRun)fs.writeFileSync(out,`${JSON.stringify(file,null,2)}\n`);
}
module.exports={collect,run,summarize,parseChart,checkDates};
