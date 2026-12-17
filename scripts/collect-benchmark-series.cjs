// 월별 손익 비교용 일별 종가 수집의 공용 계약(collect-nasdaq.cjs). 공급원은 각 수집기가 고정해 연결하며 CLI·환경변수·응답이 고르지 못한다.
// 달력은 가격 목록과 독립된 거래소 세션이어야 한다. 마지막 가격 행으로 휴장을 추정하지 않는다.
// 사용: node scripts/collect-<이름>.cjs [--dry-run] — --dry-run은 검증만 하고 파일을 쓰지 않는다.
const {CLOSE_HOUR}=require('./month-close.cjs');
const dateIn=(t,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t));
const iso=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&
  Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date;

function summarize(points,today,monthEndSession){
  const year=Number(today.slice(0,4)), month=Number(today.slice(5,7));
  const byDate=new Map(points.map(p=>[p.date,p])), latest=points.at(-1);
  function requireMonth(y,m){
    const ym=`${y}-${String(m).padStart(2,'0')}`, date=monthEndSession(y,m);
    if(!iso(date)||!date.startsWith(ym+'-'))throw Error(`unverified-session-${ym}`);
    const p=byDate.get(date);
    if(!p)throw Error(`incomplete-month-${ym}`);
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
async function collect(meta,verify,previous,now,source,{includeDaily=false,monthEndSession,fixedZone,annotate}={}){
  if(!source)throw Error('missing-source-adapter');
  const {read,sourceName,sourceUrl}=source;
  const zone=fixedZone??source.zone;
  const calendar=monthEndSession??source.monthEndSession;
  const closeHour=fixedZone?CLOSE_HOUR:source.closeHour;
  // 운영 소스의 코드·재게시 근거는 별도로 승인한다. CLI·환경변수·응답 JSON은 소스를 선택하지 못한다.
  if(typeof read!=='function'||typeof calendar!=='function'||typeof zone!=='string'||
     !Number.isInteger(closeHour)||closeHour<0||closeHour>23||
     typeof sourceName!=='string'||!sourceName||typeof sourceUrl!=='string'||!sourceUrl.startsWith('https://'))
    throw Error('invalid-source-adapter');
  const result=await read(now);
  if(result?.symbol!==meta.symbol||result.currency!==meta.currency)throw Error('unexpected-series');
  const byDate=new Map();
  for(const p of result.points??[]){
    if(!iso(p?.date)||!Number.isFinite(p.close)||p.close<=0||byDate.has(p.date))throw Error('invalid-close');
    byDate.set(p.date,{date:p.date,close:p.close});
  }
  const today=dateIn(now,zone), hour=Number(new Intl.DateTimeFormat('en-CA',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(now));
  const points=[...byDate.values()].filter(p=>p.date<today||p.date===today&&hour>=closeHour)
    .sort((a,b)=>a.date.localeCompare(b.date));
  const [year,month]=today.split('-').map(Number), last=calendar(year,month);
  if(!iso(last)||last.slice(0,7)!==today.slice(0,7))throw Error('unverified-current-session');
  const newest=points.at(-1);
  if(!newest)throw Error('missing-latest');
  // 공급원이 7일 넘게 새 값을 주지 않으면 연휴와 끊김을 구분할 수 없으므로 기존 자료를 그대로 둔다.
  if(Date.parse(today)-Date.parse(newest.date)>7*86400000)throw Error('stale-source');
  // 마지막 정규 세션의 종가가 나올 시간이라면 값이 빠졌을 때도 확정 후보로 검사하고 거부한다.
  let cutoff=today>last||today===last&&hour>=closeHour
    ? new Date(Date.UTC(year,month,1)).toISOString().slice(0,10):today;
  // 발표가 늦는 공급원(FRED는 보통 다음 날)은 받은 마지막 값보다 뒤인 월말 세션을 아직 확정하지 않고 다음 실행에서 확인한다.
  // 그 세션보다 뒤 날짜의 값이 이미 왔는데 세션 값이 없으면 summarize가 거부한다(앞날로 대체하지 않음).
  for(;;){
    const cy=Number(cutoff.slice(0,4)), cm=Number(cutoff.slice(5,7)), py=cm===1?cy-1:cy, pm=cm===1?12:cm-1;
    if(!(calendar(py,pm)>newest.date))break;
    cutoff=`${py}-${String(pm).padStart(2,'0')}-01`;
  }
  const summary=summarize(points,cutoff,calendar);
  checkDates(previous,summary);
  const verified=await verify(summary,points,source);
  const file={schemaVersion:1,...meta,sourceName,sourceUrl,fetchedAt:now.toISOString(),verified,...summary};
  if(includeDaily){
    file.daily=Object.fromEntries(points.map(p=>[p.date,p.close]));
    if(Object.keys(previous?.daily||{}).some(date=>!(date in file.daily)))throw Error('missing-published-daily-point');
  }
  // 수집기별 추가 필드(예: NASDAQ의 미대조 종가). 같은 내용 비교에 포함한다.
  if(typeof annotate==='function')Object.assign(file,annotate(file));
  return JSON.stringify({...previous,fetchedAt:undefined})===JSON.stringify({...file,fetchedAt:undefined})?null:file;
}
// 검증을 통과하고 내용이 바뀐 경우에만 파일을 쓴다. 실패하면 예외로 끝나 기존 파일을 그대로 둔다.
async function run(collector,out,argv,now){
  if(argv.some(arg=>arg!=='--dry-run'))throw Error('unknown-argument');
  const dry=argv.includes('--dry-run'), fs=require('node:fs');
  let previous=null;
  try{previous=JSON.parse(fs.readFileSync(out,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  const file=await collector(previous,now);
  console.log(JSON.stringify({dryRun:dry,changed:!!file,latestDate:(file??previous)?.latest?.date??null,verified:(file??previous)?.verified?.length??0}));
  if(file&&!dry)fs.writeFileSync(out,`${JSON.stringify(file,null,2)}\n`);
}
module.exports={collect,run,summarize,checkDates};
