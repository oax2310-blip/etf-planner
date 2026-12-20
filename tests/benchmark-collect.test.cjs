const {test,beforeEach,afterEach}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const nasdaq=require('../scripts/collect-nasdaq.cjs');
const fx=require('../scripts/collect-usdkrw.cjs');
const {readFred}=require('../scripts/fed-benchmark.cjs');
// CSV 모의 테스트는 개발 셸의 키와 무관하게 실행한다.
let savedFredKey;
beforeEach(()=>{savedFredKey=process.env.FRED_API_KEY;delete process.env.FRED_API_KEY;});
afterEach(()=>{if(savedFredKey===undefined)delete process.env.FRED_API_KEY;else process.env.FRED_API_KEY=savedFredKey;});
const PR_FRED_LINE="          FRED_API_KEY: ${{ github.event.pull_request.head.repo.full_name == github.repository && secrets.FRED_API_KEY || '' }}";
const MAIN_FRED_LINE="          FRED_API_KEY: ${{ secrets.FRED_API_KEY }}";
function fredWorkflowBoundary(job,script,isPr){
  const command=isPr?`node scripts/collect-${script}.cjs --dry-run`:`node scripts/collect-${script}.cjs`;
  const lines=job.split('\n'),step=lines.findIndex(l=>l.startsWith('        run: '+command));
  const env=lines.lastIndexOf('        env:',step),allowed=isPr?PR_FRED_LINE:MAIN_FRED_LINE;
  const from=lines.slice(0,step).findLastIndex(l=>l.startsWith('      - '));
  assert.ok(step>env&&env>from,'FRED 키는 이 수집 스텝 env에만 둔다');
  assert.equal(lines.filter(l=>l===allowed).length,1,'지정된 FRED 키 표현식만 허용');
  const i=lines.indexOf(allowed);
  assert.ok(i>env&&i<step,'다른 스텝에는 FRED 키를 전달하지 않는다');
  lines.splice(i,1);
  assert.doesNotMatch(lines.join('\n'),/\bsecrets\b/i,'다른 Secret 참조 금지');
}
const now=new Date('2026-03-10T14:00:00Z');
const historicalMonths=[];
// 공급자 모의 자료는 독립된 예정 일정으로 만든다. 검증 대상 함수의 반환을 기대값으로 쓰지 않는다.
for(let y=2021;y<=2025;y++)for(let m=1;m<12;m++){
  let d=new Date(Date.UTC(y,m,0));
  while([0,6].includes(d.getUTCDay()))d.setUTCDate(d.getUTCDate()-1);
  const iso=d.toISOString().slice(0,10);
  historicalMonths.push({'2021-05-31':'2021-05-28','2024-03-29':'2024-03-28'}[iso]??iso);
}
const dates=['2020-12-31','2021-12-31','2022-12-30','2023-12-29','2024-12-31','2025-12-31','2026-01-30','2026-02-27','2026-03-09','2026-03-10'];
const annual=[27.51,-32.38,55.13,25.88,21.02];
const closes=[10000]; for(const rate of annual)closes.push(closes.at(-1)*(1+rate/100));
closes.push(22000,23000,24000,25000);
// 최근 두 달은 일별 행을 더 둔다(공급원이 7일 넘게 끊기면 stale-source로 거부하므로 실제처럼 촘촘해야 한다).
const recentDays=['2025-12-22','2025-12-23','2025-12-24','2025-12-26','2025-12-29','2025-12-30','2026-02-20','2026-02-23','2026-02-24','2026-02-25','2026-02-26','2026-03-02','2026-03-03','2026-03-04','2026-03-05','2026-03-06'];
const pairs=dates.map((d,i)=>[d,closes[i]]).concat(historicalMonths.map(d=>[d,18000]),recentDays.map(d=>[d,23500])).sort(([a],[b])=>a.localeCompare(b));
dates.splice(0,dates.length,...pairs.map(([d])=>d));
closes.splice(0,closes.length,...pairs.map(([,v])=>v));
const source=(symbol,currency,points)=>({sourceName:'test fixture',sourceUrl:'https://example.invalid/fixture',zone:'America/New_York',
  closeHour:17,read:async()=>({symbol,currency,points})});
const ns=(filter=()=>true,values=closes,symbol='^XNDX',extra=[])=>source(symbol,'USD',dates.flatMap((date,i)=>
  filter(date)?[{date,close:values[i]}]:[]).concat(extra));
const rates=(reference=1340,rows=dates)=>({sourceName:'test fixture',sourceUrl:'https://example.invalid/fixture',
  read:async()=>({symbol:'KRW=X',currency:'KRW',zone:'Europe/London',points:rows.map(date=>({date,close:1350.123}))}),
  fetchReference:async()=>({ok:true,text:async()=>['observation_date,DEXKOUS',...rows.map(d=>d+','+reference)].join('\n')})
});
test('NASDAQ verifies official years, excludes the in-progress latest close, and writes shape used by browser',async()=>{
  const file=await nasdaq.next(null,now,ns());
  assert.equal(file.symbol,'^XNDX');
  assert.equal(file.currency,'USD');
  assert.deepEqual(file.latest,{date:'2026-03-09',close:24000});
  assert.equal(file.yearEnd[0].year,2020);
  assert.deepEqual(file.monthEnd.slice(-2).map(p=>p.ym),['2026-01','2026-02']);
  assert.equal(file.monthEnd[0].ym,'2021-01');
  assert.equal(file.monthEnd.length,62);
  assert.equal(file.verified.length,5);
  assert.equal(await nasdaq.next(file,new Date(+now+60000),ns()),null);
});
test('NASDAQ rejects mismatched official return and price-only series',async()=>{
  const wrong=closes.slice();wrong[dates.indexOf('2022-12-30')]*=1.02;
  await assert.rejects(nasdaq.next(null,now,ns(undefined,wrong)),/official-mismatch-2022/);
  await assert.rejects(nasdaq.next(null,now,ns(undefined,closes,'^NDX')),/unexpected-series/);
});
test('missing completed month or publication date regression rejects new data',async()=>{
  const orig=await nasdaq.next(null,now,ns());
  await assert.rejects(nasdaq.next(orig,now,ns(d=>d!=='2026-03-09')),/latest-date-regressed/);
  await assert.rejects(nasdaq.next(orig,now,ns(d=>d!=='2026-02-27')),/incomplete-month-2026-02/);
});
test('FX retains daily closes from the primary source and rejects a wrong scale against FRED',async()=>{
  const file=await fx.next(null,now,rates());
  assert.equal(file.symbol,'KRW=X');
  assert.equal(file.currency,'KRW');
  assert.equal(file.daily['2020-12-31'],1350.12,'소수 둘째 자리');
  assert.equal(file.daily['2026-03-09'],1350.12);
  assert.equal(file.daily['2026-03-10'],undefined,'UTC 21시 전 오늘 일봉은 장중이라 제외');
  assert.deepEqual(file.latest,{date:'2026-03-09',close:1350.12});
  assert.equal(await fx.next(file,new Date(+now+60000),rates()),null,'같은 내용이면 다시 쓰지 않음');
  assert.deepEqual(file.verified.find(row=>row.date==='2026-03-09'),{date:'2026-03-09',verified:true});
  await assert.rejects(fx.next(null,now,rates(13)),/fx-reference-mismatch/);
  await assert.rejects(fx.next({...file,daily:{...file.daily,'2026-03-07':1350}},now,rates()),/missing-published-daily-point/);
});
test('NASDAQ requires the actual final session: substitutes and wholly missing months both fail',async()=>{
  const replace=(expected,earlier)=>ns(date=>date!==expected&&date!==earlier,closes,'^XNDX',[{date:earlier,close:23000}]);
  await assert.rejects(nasdaq.next(null,now,replace('2026-02-27','2026-02-26')),/incomplete-month-2026-02/);
  await assert.rejects(nasdaq.next(null,now,replace('2025-12-31','2025-12-30')),/incomplete-month-2025-12/);
  await assert.rejects(nasdaq.next(null,now,ns(d=>!d.startsWith('2026-02'))),/incomplete-month-2026-02/);
  await assert.rejects(nasdaq.next(null,now,ns(d=>d==='2026-03-09')),/incomplete-month-2020-12/);
});
test('NASDAQ uses the real holiday and weekend month-end, and fails closed outside the calendar',async()=>{
  const file=await nasdaq.next(null,now,ns());
  for(const [ym,date] of [['2021-05','2021-05-28'],['2024-03','2024-03-28'],['2026-01','2026-01-30']])
    assert.equal(file.monthEnd.find(row=>row.ym===ym).date,date);
  assert.equal(file.yearEnd.find(row=>row.year===2021).date,'2021-12-31','토요일 새해라고 연말 금요일을 휴장으로 보지 않음');
  await assert.rejects(nasdaq.next(null,new Date('2028-01-05T00:00Z'),ns()),/nasdaq-calendar-unverified/);
});
test('마지막 세션 값이 아직 안 왔으면 그달을 보류하고, 뒤 날짜 값이 왔는데 세션 값이 없으면 거부',async()=>{
  const missing=ns(d=>d!=='2026-02-27');
  // 장 마감 전, 마감 뒤, 뒤이은 주말: FRED가 2/27 값을 아직 올리지 않았다. 2/26을 월말로 쓰지 않고 2월을 보류한다.
  for(const stamp of ['2026-02-27T20:00:00Z','2026-02-27T22:01:00Z','2026-02-28T20:00:00Z']){
    const file=await nasdaq.next(null,new Date(stamp),missing);
    assert.equal(file.monthEnd.at(-1).ym,'2026-01',stamp);
    assert.equal(file.latest.date,'2026-02-26');
  }
  // 3/2 값이 이미 왔는데 2/27이 없으면 빠진 것이다.
  await assert.rejects(nasdaq.next(null,new Date('2026-03-03T20:00:00Z'),missing),/incomplete-month-2026-02/);
  const feb=await nasdaq.next(null,new Date('2026-02-27T22:01:00Z'),ns());
  assert.equal(feb.monthEnd.at(-1).date,'2026-02-27');
  // 해가 바뀐 직후 12월 마지막 세션 값이 아직 없으면 지난해 연말을 보류한다.
  const dec=ns(d=>d<'2025-12-31'||d>'2026-01-30');
  const jan=await nasdaq.next(null,new Date('2026-01-02T20:00:00Z'),dec);
  assert.equal(jan.yearEnd.at(-1).year,2024);assert.equal(jan.monthEnd.at(-1).ym,'2025-11');
});
test('공급원이 7일 넘게 새 값을 주지 않으면 기록하지 않는다',async()=>{
  await assert.rejects(nasdaq.next(null,new Date('2026-03-20T20:00:00Z'),ns()),/stale-source/);
  await assert.rejects(fx.next(null,new Date('2026-03-20T20:00:00Z'),rates()),/stale-source/);
});
test('환율은 UTC 21시(뉴욕 장 마감) 뒤에만 오늘 일봉을 넣고 다음 실행에서 정정할 수 있다',async()=>{
  const evening=await fx.next(null,new Date('2026-03-10T21:30:00Z'),rates());
  assert.equal(evening.latest.date,'2026-03-10');
  const fixed={...rates(),read:async()=>({symbol:'KRW=X',currency:'KRW',zone:'Europe/London',points:dates.map(date=>({date,close:date==='2026-03-10'?1360:1350}))})};
  const next=await fx.next(evening,new Date('2026-03-11T00:50:00Z'),fixed);
  assert.equal(next.daily['2026-03-10'],1360,'같은 날짜 값 정정 허용');
  await assert.rejects(fx.next(evening,new Date('2026-03-10T22:00:00Z'),rates(1340,dates.filter(d=>d!=='2026-03-10'))),/latest-date-regressed/);
});
test('환율은 2020년 12월 말과 지난해까지 각 해 12월 말 값이 있어야 한다',async()=>{
  await assert.rejects(fx.next(null,now,rates(1340,dates.filter(d=>d!=='2020-12-31'))),/incomplete-year-2020/);
  await assert.rejects(fx.next(null,now,rates(1340,dates.filter(d=>d!=='2024-12-31'))),/incomplete-year-2024|missing-fred-year-2024/);
  const early=[...dates.filter(d=>d!=='2024-12-31'),'2024-12-02'].sort();
  await assert.rejects(fx.next(null,now,rates(1340,early)),/incomplete-year-2024/,'12월 초 값을 연말 환율로 쓰지 않음');
  await assert.rejects(fx.next(null,now,{...rates(),read:async()=>({symbol:'KRW=X',currency:'USD',zone:'Europe/London',points:[]})}),/unexpected-series/);
});
test('수집기는 --dry-run에서 쓰지 않고, 바뀐 검증 통과 자료만 쓰며, 워크플로는 PR에서 읽기만 한다',async()=>{
  const {run}=require('../scripts/collect-benchmark-series.cjs');
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bench-')),out=path.join(dir,'x.json');
  const collector=async(previous)=>previous?null:{latest:{date:'2026-03-09'},verified:[1]};
  const log=console.log, logs=[];console.log=line=>logs.push(JSON.parse(line));
  try{
    await run(collector,out,['--dry-run'],now);assert.equal(fs.existsSync(out),false);
    await run(collector,out,[],now);assert.deepEqual(JSON.parse(fs.readFileSync(out,'utf8')).latest,{date:'2026-03-09'});
    const before=fs.statSync(out).mtimeMs;await run(collector,out,[],now);assert.equal(fs.statSync(out).mtimeMs,before);
    assert.deepEqual(logs.at(-1),{dryRun:false,changed:false,latestDate:'2026-03-09',verified:1},'바뀌지 않아도 기존 검증 건수를 기록');
    await assert.rejects(run(collector,out,['--write-anything'],now),/unknown-argument/);
    await assert.rejects(run(async()=>{throw Error('official-mismatch-2022');},out,[],now),/official-mismatch/);
  }finally{console.log=log;fs.rmSync(dir,{recursive:true,force:true});}
  for(const [workflow,script,out,collectorModule] of [['nasdaq-tr','nasdaq','nasdaq100-tr',nasdaq],['usdkrw','usdkrw','usdkrw',fx]]){
    await assert.rejects(collectorModule.next(null,now),/missing-source-adapter/);
    const text=readFileSync(`.github/workflows/${workflow}.yml`,'utf8').replace(/^\s*#.*$/gm,'');
    assert.match(text,/^permissions:\n  contents: read/m,'기본 권한은 읽기');
    const check=text.slice(text.indexOf('  check:'),text.indexOf('  collect:')), collect=text.slice(text.indexOf('  collect:'));
    assert.match(check,/if: github.event_name == 'pull_request'/);
    assert.match(check,/persist-credentials: false/);
    assert.ok(check.includes(`node scripts/collect-${script}.cjs --dry-run`));
    assert.doesNotMatch(check,/write|git (?:push|add)/);
    fredWorkflowBoundary(check,script,true);fredWorkflowBoundary(collect,script,false);
    assert.match(collect,/if: github.event_name != 'pull_request'/);
    assert.match(collect,/contents: write/);
    assert.ok(collect.includes(`git add data/${out}.json`)&&!/git add (?!data\/)/.test(collect),'공개 자료 파일만 기록');
    assert.doesNotMatch(text.slice(0,text.indexOf('  check:')),/\bsecrets\b/i,'워크플로 전역에는 Secret을 두지 않음');
    const pins=[...text.matchAll(/uses: [\w/-]+@(\S+)/g)].map(m=>m[1]);
    assert.ok(pins.length&&pins.every(pin=>/^[a-f0-9]{40}$/.test(pin)));
  }
});

const yahoo=(symbol,currency,rows,values)=>({ok:true,json:async()=>({chart:{result:[{
  meta:{symbol,currency,exchangeTimezoneName:'America/New_York'},
  timestamp:rows.map(d=>Date.parse(d+'T20:00:00Z')/1000),indicators:{quote:[{close:values}]}
}]}})});
test('FRED NASDAQ 수집은 정확한 시계열과 실제 월말을 확인하고 휴일 결측을 건너뛴다',async()=>{
  const requests=[];
  const read=(symbol='NASDAQXNDX',replace={})=>async url=>{
    requests.push(url);
    if(url.includes('finance.yahoo.com'))return {ok:false,status:500};
    return {ok:true,text:async()=>[`observation_date,${symbol}`,...dates.map((d,i)=>d+','+(replace[d]??closes[i]))].join('\n')};
  };
  const source=await nasdaq.live(null,now,read('NASDAQXNDX',{'2026-03-10':'.'}));
  assert.equal(source.verified.length,5);
  assert.equal(source.latest.date,'2026-03-09');
  assert.match(requests[0],/fredgraph.csv\?id=NASDAQXNDX&cosd=2020-12-01/);
  await assert.rejects(nasdaq.live(null,now,read('NASDAQ100')),/invalid-fred-header/);
  await assert.rejects(nasdaq.live(null,now,read('NASDAQXNDX',{'2026-02-27':'.'})),/incomplete-month-2026-02/);
  await assert.rejects(nasdaq.live(null,now,read('NASDAQXNDX',{'2020-12-31':'.'})),/incomplete-month-2020-12/);
});
test('Yahoo 환율 수집은 DEXKOUS를 교차 확인만 하며 마지막 장중 환율은 쓰지 않는다',async()=>{
  const range=['2020-12-01',...dates], requests=[];
  const read=ref=>async url=>{
    requests.push(url);
    if(url.includes('fredgraph'))return {ok:true,text:async()=>['observation_date,DEXKOUS',...range.map(d=>d+','+ref)].join('\n')};
    return yahoo('KRW=X','KRW',range,range.map((d)=>d==='2026-03-10'?10000:1350));
  };
  const a=await fx.live(null,now,read(1340));
  assert.deepEqual(a.latest,{date:'2026-03-09',close:1350});
  assert.equal(a.verified.length,7);
  assert.match(requests.at(-1),/fredgraph.csv\?id=DEXKOUS/);
  assert.equal(a.daily['2026-03-09'],1350);
  assert.equal(a.daily['2026-03-10'],undefined,'장중 일봉(10000)은 기록하지 않음');
  assert.equal(a.sourceName,'Yahoo Finance');
  assert.ok(Object.values(a.verified).every(v=>Object.keys(v).join()==='date,verified'),'FRED 값은 기록하지 않음');
  await assert.rejects(fx.live(null,now,read(13)),/fx-reference-mismatch/);
});

// FRED 종가(필요하면 일부 날짜 제외·값 바꿈) + Yahoo ^XNDX 최근 종가 한 건을 돌려주는 가짜 응답. 실제 live 경로를 그대로 탄다.
const nasdaqFetch=({until='9999',drop=[],replace={},yahooDate=null,yahooClose=null,yahooFail=false}={})=>async url=>{
  if(url.includes('finance.yahoo.com')){
    if(yahooFail||!yahooDate)return {ok:false,status:500};
    return yahoo('^XNDX','USD',[yahooDate],[yahooClose]);
  }
  const rows=dates.map((d,i)=>[d,replace[d]??closes[i]]).filter(([d])=>d<=until&&!drop.includes(d));
  return {ok:true,text:async()=>['observation_date,NASDAQXNDX',...rows.map(([d,v])=>`${d},${v}`)].join('\n')};
};
test('NASDAQ 최근 종가: 장 마감 뒤 Yahoo 값을 쓰고, 장중 값은 쓰지 않는다',async()=>{
  const evening=await nasdaq.live(null,new Date('2026-03-09T22:45:00Z'),nasdaqFetch({until:'2026-03-06',yahooDate:'2026-03-09',yahooClose:24100.004}));
  assert.deepEqual(evening.latest,{date:'2026-03-09',close:24100});
  assert.equal(evening.sourceName,'Nasdaq, Inc. · FRED · Yahoo Finance');
  assert.deepEqual(nasdaq.live.report,{fredMode:'csv',fredLatest:'2026-03-06',yahooLatest:'2026-03-09',yahooError:null,unconfirmed:1,acceptedFredDates:[]},'실행 기록은 경로·날짜·건수만');
  const corrected=await nasdaq.live(evening,new Date('2026-03-09T23:30:00Z'),nasdaqFetch({until:'2026-03-06',yahooDate:'2026-03-09',yahooClose:24100.5}));
  assert.deepEqual(corrected.latest,{date:'2026-03-09',close:24100.5},'같은 날짜면 새 Yahoo 값이 지난 기록보다 우선');
  const intraday=await nasdaq.live(null,new Date('2026-03-09T15:00:00Z'),nasdaqFetch({until:'2026-03-06',yahooDate:'2026-03-09',yahooClose:24100}));
  assert.equal(intraday.latest.date,'2026-03-06','장중 Yahoo 값은 종가가 아님');
});
test('NASDAQ 최근 종가: FRED가 같은 날짜를 올리면 대조하고, 다르면 기록하지 않는다',async()=>{
  const evening=await nasdaq.live(null,new Date('2026-03-09T22:45:00Z'),nasdaqFetch({until:'2026-03-06',yahooDate:'2026-03-09',yahooClose:24000.05}));
  const morning=await nasdaq.live(evening,new Date('2026-03-10T13:10:00Z'),nasdaqFetch({until:'2026-03-09',yahooDate:'2026-03-09',yahooClose:24000.05}));
  assert.deepEqual(morning.latest,{date:'2026-03-09',close:24000},'FRED 값을 쓴다');
  await assert.rejects(nasdaq.live(null,new Date('2026-03-10T13:10:00Z'),nasdaqFetch({until:'2026-03-09',yahooDate:'2026-03-09',yahooClose:24100})),/yahoo-fred-mismatch-2026-03-09/);
  // Yahoo가 실패해도 지난번 기록한 Yahoo 최근 종가를 FRED와 대조한다.
  await assert.rejects(nasdaq.live({...evening,unconfirmed:[{date:'2026-03-09',close:25000}]},new Date('2026-03-10T13:10:00Z'),nasdaqFetch({until:'2026-03-09',yahooFail:true})),/yahoo-fred-mismatch-2026-03-09/);
  // unconfirmed가 없는 파일은 latest를 미대조 후보로 본다.
  const {unconfirmed,...legacy}=evening;
  await assert.rejects(nasdaq.live({...legacy,latest:{date:'2026-03-09',close:25000}},new Date('2026-03-10T13:10:00Z'),nasdaqFetch({until:'2026-03-09',yahooFail:true})),/yahoo-fred-mismatch-2026-03-09/);
  assert.deepEqual((await nasdaq.live(legacy,new Date('2026-03-10T13:10:00Z'),nasdaqFetch({until:'2026-03-09',yahooFail:true}))).latest,{date:'2026-03-09',close:24000});
});
test('NASDAQ 최근 종가: Yahoo가 실패하면 지난 기록을 유지하고 FRED만으로 갱신한다',async()=>{
  const evening=await nasdaq.live(null,new Date('2026-03-09T22:45:00Z'),nasdaqFetch({until:'2026-03-06',yahooDate:'2026-03-09',yahooClose:24000}));
  const failed=await nasdaq.live(evening,new Date('2026-03-10T13:10:00Z'),nasdaqFetch({until:'2026-03-06',yahooFail:true}));
  assert.match(nasdaq.live.report.yahooError,/yahoo-http-500/);
  assert.equal(failed,null,'최신일이 뒤로 가지 않고 내용도 그대로');
  const first=await nasdaq.live(null,new Date('2026-03-10T13:10:00Z'),nasdaqFetch({until:'2026-03-06',yahooFail:true}));
  assert.equal(first.latest.date,'2026-03-06');
});
test('NASDAQ 최근 종가: Yahoo가 월말 세션을 넘겼는데 FRED에 월말이 아직 없으면 FRED만으로 기록하고 월말은 보류한다',async()=>{
  const ahead=await nasdaq.live(null,new Date('2026-03-02T22:45:00Z'),nasdaqFetch({until:'2026-02-25',yahooDate:'2026-03-02',yahooClose:24000}));
  assert.equal(ahead.latest.date,'2026-02-25');assert.equal(ahead.monthEnd.at(-1).ym,'2026-01');
  // 월말 당일 저녁 Yahoo 값은 그달 월말로 쓰고, FRED가 그 뒤에 같은 값을 올리면 그대로 유지된다.
  const close=await nasdaq.live(null,new Date('2026-02-27T22:45:00Z'),nasdaqFetch({until:'2026-02-26',yahooDate:'2026-02-27',yahooClose:24000}));
  assert.deepEqual(close.monthEnd.at(-1),{ym:'2026-02',date:'2026-02-27',close:24000});
  // FRED에 뒤 날짜가 있는데 월말 세션만 빠졌으면 Yahoo와 관계없이 거부한다.
  await assert.rejects(nasdaq.live(null,new Date('2026-03-09T22:45:00Z'),nasdaqFetch({until:'2026-03-06',drop:['2026-02-27'],yahooDate:'2026-03-09',yahooClose:24000})),/incomplete-month-2026-02/);
});
test('NASDAQ 최근 종가: Yahoo 연말 값이 공표 수익률과 다르면 FRED로 조용히 바꾸지 않고 거부한다',async()=>{
  const wrong=closes[dates.indexOf('2025-12-31')]*1.01;
  await assert.rejects(nasdaq.live(null,new Date('2025-12-31T22:45:00Z'),nasdaqFetch({until:'2025-12-30',yahooDate:'2025-12-31',yahooClose:wrong})),/official-mismatch-2025/);
  const right=await nasdaq.live(null,new Date('2025-12-31T22:45:00Z'),nasdaqFetch({until:'2025-12-30',yahooDate:'2025-12-31',yahooClose:closes[dates.indexOf('2025-12-31')]}));
  assert.equal(right.yearEnd.at(-1).date,'2025-12-31');
});
test('NASDAQ 신선도: FRED가 7일 넘게 멈추면 Yahoo가 새로워도 기록하지 않고, 오래된 Yahoo 값은 쓰지 않는다',async()=>{
  await assert.rejects(nasdaq.live(null,new Date('2026-03-10T22:45:00Z'),nasdaqFetch({until:'2026-03-02',yahooDate:'2026-03-10',yahooClose:25000})),/stale-fred/);
  const sevenDays=await nasdaq.live(null,new Date('2026-03-09T22:45:00Z'),nasdaqFetch({until:'2026-03-02',yahooDate:'2026-03-09',yahooClose:25000}));
  assert.equal(sevenDays.latest.date,'2026-03-09','하루 지연은 물론 7일까지는 기록');
  const oldYahoo=await nasdaq.live(null,new Date('2026-03-06T22:45:00Z'),nasdaqFetch({until:'2026-03-05',yahooDate:'2026-02-26',yahooClose:23500}));
  assert.equal(nasdaq.live.report.yahooError,'stale-yahoo');
  assert.equal(oldYahoo.latest.date,'2026-03-05');
  assert.deepEqual(oldYahoo.unconfirmed,[]);
});
test('NASDAQ 미대조 종가: FRED가 여러 날 늦어도 게시한 Yahoo 종가를 모두 남겼다가 따라잡으면 대조한다',async()=>{
  const run1=await nasdaq.live(null,new Date('2026-03-05T22:45:00Z'),nasdaqFetch({until:'2026-03-04',yahooDate:'2026-03-05',yahooClose:23500}));
  const run2=await nasdaq.live(run1,new Date('2026-03-06T22:45:00Z'),nasdaqFetch({until:'2026-03-04',yahooDate:'2026-03-06',yahooClose:23500.02}));
  assert.deepEqual(run2.unconfirmed.map(p=>p.date),['2026-03-05','2026-03-06']);
  assert.equal(nasdaq.live.report.unconfirmed,2);
  // FRED가 3/6까지 올리면서 3/5를 다르게 주면 앞서 게시한 3/5 값이 틀린 것이므로 기록하지 않는다(Yahoo가 실패해도 같다).
  const caught={until:'2026-03-06',replace:{'2026-03-05':20000}};
  await assert.rejects(nasdaq.live(run2,new Date('2026-03-09T13:10:00Z'),nasdaqFetch({...caught,yahooDate:'2026-03-06',yahooClose:23500})),/yahoo-fred-mismatch-2026-03-05/);
  await assert.rejects(nasdaq.live(run2,new Date('2026-03-09T13:10:00Z'),nasdaqFetch({...caught,yahooFail:true})),/yahoo-fred-mismatch-2026-03-05/);
  // FRED에 게시한 날짜가 없으면(뒤 날짜는 있음) 대조할 수 없으므로 기록하지 않는다.
  await assert.rejects(nasdaq.live(run2,new Date('2026-03-09T13:10:00Z'),nasdaqFetch({until:'2026-03-06',drop:['2026-03-05'],yahooFail:true})),/unconfirmed-close-missing-2026-03-05/);
  // 일부만 따라잡으면 대조한 날짜만 FRED 값으로 바꾸고 나머지는 계속 남긴다.
  const partial=await nasdaq.live(run2,new Date('2026-03-09T13:10:00Z'),nasdaqFetch({until:'2026-03-05',yahooFail:true}));
  assert.deepEqual(partial.unconfirmed,[{date:'2026-03-06',close:23500.02}]);
  assert.deepEqual(partial.latest,{date:'2026-03-06',close:23500.02});
  const done=await nasdaq.live(partial,new Date('2026-03-09T22:45:00Z'),nasdaqFetch({until:'2026-03-06',yahooFail:true}));
  assert.deepEqual(done.unconfirmed,[]);assert.deepEqual(done.latest,{date:'2026-03-06',close:23500});
  assert.equal(nasdaq.live.report.unconfirmed,0);
});
test('NASDAQ 미대조 종가: 형식이 틀린 목록은 버리지 않고 거부하며, 월말 보류 때 게시한 값이 빠지면 거부한다',async()=>{
  const run1=await nasdaq.live(null,new Date('2026-03-05T22:45:00Z'),nasdaqFetch({until:'2026-03-04',yahooDate:'2026-03-05',yahooClose:23500}));
  for(const bad of [{date:'2026-03-05'},[{date:'2026-3-5',close:1}],[{date:'2026-03-05',close:-1}],[{date:'2026-03-12',close:1}],Array(41).fill({date:'2026-03-05',close:1})])
    await assert.rejects(nasdaq.live({...run1,unconfirmed:bad},new Date('2026-03-06T22:45:00Z'),nasdaqFetch({until:'2026-03-04',yahooFail:true})),/invalid-unconfirmed/);
  // FRED에 2/27이 아직 없을 때 Yahoo 3/2 값은 빼고 FRED만으로 기록한다(앞서 게시한 날짜는 그대로).
  const held=await nasdaq.live(null,new Date('2026-03-02T22:45:00Z'),nasdaqFetch({until:'2026-02-26',yahooDate:'2026-03-02',yahooClose:24000}));
  assert.equal(held.latest.date,'2026-02-26');assert.deepEqual(held.unconfirmed,[]);
  // 지난번 게시한 3/2까지 빼야 하면 최신일이 뒤로 가므로 기록하지 않는다.
  await assert.rejects(nasdaq.live({...held,latest:{date:'2026-03-02',close:24000},unconfirmed:[{date:'2026-03-02',close:24000}]},
    new Date('2026-03-03T22:45:00Z'),nasdaqFetch({until:'2026-02-26',yahooFail:true})),/latest-date-regressed/);
});
test('환율 참조(DEXKOUS)가 21일 넘게 멈추면 Yahoo가 새로워도 기록하지 않고, 주간 공표 지연은 허용한다',async()=>{
  const lagged=to=>({...rates(),fetchReference:async()=>({ok:true,text:async()=>['observation_date,DEXKOUS',...dates.filter(d=>d<=to).map(d=>d+',1340')].join('\n')})});
  const weekly=await fx.next(null,now,lagged('2026-02-20'));
  assert.equal(weekly.latest.date,'2026-03-09');
  assert.equal(fx.verify.referenceLatest,'2026-02-20');
  await assert.rejects(fx.next(null,now,lagged('2026-02-13')),/stale-fx-reference/);
  // 실제 live 경로도 같은 판단을 하고, 실행 기록에는 참조 날짜만 남긴다.
  const range=['2020-12-01',...dates];
  const read=to=>async url=>url.includes('fredgraph')
    ?{ok:true,text:async()=>['observation_date,DEXKOUS',...range.filter(d=>d<=to).map(d=>d+',1340')].join('\n')}
    :yahoo('KRW=X','KRW',range,range.map(()=>1350));
  assert.equal((await fx.live(null,now,read('2026-03-06'))).latest.date,'2026-03-09');
  assert.deepEqual(fx.live.report,{fredMode:'csv',referenceLatest:'2026-03-06',verifiedLatest:'2026-03-06'});
  await assert.rejects(fx.live(null,now,read('2026-01-30')),/stale-fx-reference/);
  assert.deepEqual(fx.live.report,{fredMode:'csv',referenceLatest:'2026-01-30',verifiedLatest:'2026-01-30'});
});
test('공개 자료를 쓰는 워크플로 작업은 main에서만 돌고, PR 작업은 읽기만 한다',()=>{
  const fs=require('node:fs');
  const writers=[];
  for(const name of fs.readdirSync('.github/workflows').filter(f=>f.endsWith('.yml'))){
    const text=readFileSync(`.github/workflows/${name}`,'utf8').replace(/^[ \t]*#.*\n/gm,'').replace(/ #.*$/gm,'').replace(/^[ \t]*\n/gm,'');
    const top=key=>(text.match(new RegExp(`^${key}:\\n((?:[ ].*\\n?)*)`,'m'))||[])[1]||'';
    const triggers=top('on'), defaults=top('permissions');
    const jobs=top('jobs').split(/^(?=  [\w-]+:$)/m).filter(j=>/^  [\w-]+:$/m.test(j));
    assert.ok(jobs.length,name);
    for(const job of jobs){
      const id=job.match(/^  ([\w-]+):$/m)[1], cond=(job.match(/^    if: (.*)$/m)||[])[1]||'';
      const perms=(job.match(/^    permissions:\n((?:      .*\n?)*)/m)||[])[1]??defaults;
      if(/: write/.test(perms)){
        writers.push(`${name}:${id}`);
        assert.doesNotMatch(cond,/\|\|/,`${name}:${id} 조건은 모두 만족해야 함`);
        assert.match(cond,/github\.ref == 'refs\/heads\/main'/,`${name}:${id}는 main에서만`);
        if(/^  pull_request:/m.test(triggers))assert.match(cond,/github\.event_name != 'pull_request'/,`${name}:${id}는 PR에서 돌지 않음`);
        assert.match(job,/ref: main/,`${name}:${id}는 main을 받아 기록`);
      }
      if(/github\.event_name == 'pull_request'/.test(cond)){
        assert.doesNotMatch(perms,/write/,`${name}:${id} PR 작업은 읽기 권한`);
        assert.match(job,/persist-credentials: false/);
        assert.doesNotMatch(job,/git (?:push|add)/);
        const script={'nasdaq-tr.yml':'nasdaq','usdkrw.yml':'usdkrw'}[name];
        if(script)fredWorkflowBoundary(job,script,true);
        else assert.doesNotMatch(job,/\bsecrets\b/i);
      }
    }
  }
  assert.deepEqual(writers.sort(),['currency-pressure.yml:collect','gold-etf.yml:collect','nasdaq-tr.yml:collect','sp500-tr.yml:collect','usdkrw.yml:collect']);
});
test('NASDAQ 불일치 복구: 자동으로 덮어쓰지 않고, 승인한 날짜들의 앞서 게시한 값만 그 실행에서 FRED 쪽으로 바꾼다',async()=>{
  const at=d=>new Date(d), ok=dates=>({acceptFredDates:dates});
  const s1=await nasdaq.live(null,at('2026-03-09T22:45:00Z'),nasdaqFetch({until:'2026-03-06',yahooDate:'2026-03-09',yahooClose:25000}));
  // FRED와 정정된 Yahoo가 모두 24000이어도, 다음 날 정상 자료가 와도 승인 없이는 기록하지 않는다.
  await assert.rejects(nasdaq.live(s1,at('2026-03-10T13:10:00Z'),nasdaqFetch({until:'2026-03-09',yahooDate:'2026-03-09',yahooClose:24000})),/^Error: yahoo-fred-mismatch-2026-03-09$/);
  const day3=nasdaqFetch({until:'2026-03-10',yahooDate:'2026-03-10',yahooClose:25000});
  await assert.rejects(nasdaq.live(s1,at('2026-03-11T13:10:00Z'),day3),e=>e.message==='yahoo-fred-mismatch-2026-03-09'&&e.approvable.join()==='2026-03-09'&&!e.unapprovable.length);
  const fixed=await nasdaq.live(s1,at('2026-03-11T13:10:00Z'),day3,ok(['2026-03-09']));
  assert.deepEqual(fixed.latest,{date:'2026-03-10',close:25000});
  assert.deepEqual(fixed.unconfirmed,[]);
  assert.deepEqual(nasdaq.live.report.acceptedFredDates,['2026-03-09']);
  // 승인은 그 실행에만 쓰인다. 다음 실행은 승인 없이 평소처럼 진행한다.
  const after=await nasdaq.live(fixed,at('2026-03-11T22:45:00Z'),nasdaqFetch({until:'2026-03-10',yahooDate:'2026-03-11',yahooClose:23500}));
  assert.equal(after.latest.date,'2026-03-11');assert.deepEqual(nasdaq.live.report.acceptedFredDates,[]);
  // 승인해도 이번에 받은 같은 날짜 Yahoo 값이 FRED와 다르면 거부한다(승인 불가로 따로 알림).
  await assert.rejects(nasdaq.live(s1,at('2026-03-10T13:10:00Z'),nasdaqFetch({until:'2026-03-09',yahooDate:'2026-03-09',yahooClose:25000}),ok(['2026-03-09'])),
    e=>e.message==='new-yahoo-fred-mismatch-2026-03-09'&&e.unapprovable.join()==='2026-03-09');
  // FRED가 뒤 날짜를 올렸는데 게시한 날짜만 끝내 없으면 승인 뒤 그 값을 빼고 기록한다.
  await assert.rejects(nasdaq.live(s1,at('2026-03-11T13:10:00Z'),nasdaqFetch({until:'2026-03-10',drop:['2026-03-09'],yahooFail:true})),/^Error: unconfirmed-close-missing-2026-03-09$/);
  const dropped=await nasdaq.live(s1,at('2026-03-11T13:10:00Z'),nasdaqFetch({until:'2026-03-10',drop:['2026-03-09'],yahooFail:true}),ok(['2026-03-09']));
  assert.equal(dropped.latest.date,'2026-03-10');assert.deepEqual(dropped.unconfirmed,[]);
  // 실제 문제가 아닌 날짜를 승인하거나 형식이 틀리면 기록하지 않는다.
  const fine=await nasdaq.live(null,at('2026-03-09T22:45:00Z'),nasdaqFetch({until:'2026-03-06',yahooDate:'2026-03-09',yahooClose:24000}));
  await assert.rejects(nasdaq.live(fine,at('2026-03-10T13:10:00Z'),nasdaqFetch({until:'2026-03-09',yahooFail:true}),ok(['2026-03-09'])),/^Error: accept-fred-date-unused-2026-03-09$/);
  await assert.rejects(nasdaq.live(s1,at('2026-03-11T13:10:00Z'),day3,ok(['2026-03-09','2026-03-12'])),/^Error: accept-fred-date-unused-2026-03-12$/);
  for(const bad of [['2026-3-9'],['2026-02-30'],['x; echo'],[''],['2026-03-09','2026-03-09'],Array.from({length:41},(_,i)=>new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10)),'2026-03-09'])
    await assert.rejects(nasdaq.live(s1,at('2026-03-11T13:10:00Z'),day3,ok(bad)),/^Error: invalid-accept-fred-dates$/);
  // 명령줄: 승인 목록은 한 번만, 형식이 맞을 때만 받고 나머지 인수는 run()이 확인한다.
  assert.deepEqual(nasdaq.cliOptions(['--dry-run','--accept-fred-dates=2026-03-09, 2026-03-10']),{argv:['--dry-run'],acceptFredDates:['2026-03-09','2026-03-10']});
  assert.deepEqual(nasdaq.cliOptions([]),{argv:[],acceptFredDates:[]});
  for(const bad of [['--accept-fred-dates=2026-03-09','--accept-fred-dates=2026-03-10'],['--accept-fred-dates=$(id)'],['--accept-fred-dates='],['--accept-fred-dates=2026-03-09,,2026-03-10'],['--accept-fred-dates=2026-03-09;2026-03-10']])
    assert.throws(()=>nasdaq.cliOptions(bad),/invalid-accept-fred-dates/);
  // 워크플로: 수동 실행 입력은 환경 변수로만 넘기고 셸 문장에 직접 넣지 않는다.
  const wf=readFileSync('.github/workflows/nasdaq-tr.yml','utf8');
  assert.match(wf,/workflow_dispatch:\n    inputs:\n(?:.*\n)*?      accept_fred_dates:/);
  assert.match(wf,/ACCEPT_FRED_DATES: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.accept_fred_dates \|\| '' \}\}/);
  assert.match(wf,/run: node scripts\/collect-nasdaq\.cjs \$\{ACCEPT_FRED_DATES:\+"--accept-fred-dates=\$ACCEPT_FRED_DATES"\}/);
  assert.ok(!/run:.*\$\{\{\s*(?:github\.event\.)?inputs/.test(wf),'입력을 run 문장에 직접 넣지 않음');
});
test('NASDAQ 복수 불일치: 실패에 모든 날짜를 알리고, 전부 승인해야 한 번에 복구되며 다음 정상 실행으로 이어진다',async()=>{
  const at=d=>new Date(d), ok=dates=>({acceptFredDates:dates});
  // FRED가 늦는 동안 Yahoo 3/9=25000, 3/10=26000을 게시했고 FRED가 3/9=24000·3/10=24200을 올렸다(지적 재현).
  const s1=await nasdaq.live(null,at('2026-03-09T22:45:00Z'),nasdaqFetch({until:'2026-03-06',yahooDate:'2026-03-09',yahooClose:25000}));
  const s2=await nasdaq.live(s1,at('2026-03-10T22:45:00Z'),nasdaqFetch({until:'2026-03-06',yahooDate:'2026-03-10',yahooClose:26000}));
  const fred={until:'2026-03-10',replace:{'2026-03-09':24000,'2026-03-10':24200}}, caught=()=>nasdaqFetch({...fred,yahooFail:true});
  await assert.rejects(nasdaq.live(s2,at('2026-03-11T13:10:00Z'),caught()),
    e=>e.message==='yahoo-fred-mismatch-2026-03-09,yahoo-fred-mismatch-2026-03-10'&&e.approvable.join()==='2026-03-09,2026-03-10');
  // 일부만 승인하면 남은 날짜를 알리고 기록하지 않는다.
  await assert.rejects(nasdaq.live(s2,at('2026-03-11T13:10:00Z'),caught(),ok(['2026-03-09'])),/^Error: yahoo-fred-mismatch-2026-03-10$/);
  await assert.rejects(nasdaq.live(s2,at('2026-03-11T13:10:00Z'),caught(),ok(['2026-03-10'])),/^Error: yahoo-fred-mismatch-2026-03-09$/);
  // 실패가 알려 준 목록을 그대로 승인하면(순서 무관) 한 번에 FRED 값으로 바뀐다.
  const fixed=await nasdaq.live(s2,at('2026-03-11T13:10:00Z'),caught(),ok(['2026-03-10','2026-03-09']));
  assert.deepEqual(fixed.latest,{date:'2026-03-10',close:24200});assert.deepEqual(fixed.unconfirmed,[]);
  assert.deepEqual(nasdaq.live.report.acceptedFredDates,['2026-03-09','2026-03-10']);
  const next=await nasdaq.live(fixed,at('2026-03-11T22:45:00Z'),nasdaqFetch({...fred,yahooDate:'2026-03-11',yahooClose:24300}));
  assert.deepEqual(next.latest,{date:'2026-03-11',close:24300});assert.deepEqual(next.unconfirmed,[{date:'2026-03-11',close:24300}]);
  // 그다음 FRED 대조 실행: 공급원 자료에 3/11이 아직 없으면 내용이 그대로라 다시 쓰지 않는다.
  assert.equal(await nasdaq.live(next,at('2026-03-12T13:10:00Z'),nasdaqFetch({...fred,yahooFail:true})),null);
  // 게시값 문제와 새 Yahoo 문제가 섞이면 승인해도 새 Yahoo 문제 때문에 기록하지 않고 둘을 나눠 알린다.
  await assert.rejects(nasdaq.live(s2,at('2026-03-11T13:10:00Z'),nasdaqFetch({...fred,yahooDate:'2026-03-10',yahooClose:26000}),ok(['2026-03-09','2026-03-10'])),
    e=>e.message==='new-yahoo-fred-mismatch-2026-03-10'&&e.unapprovable.join()==='2026-03-10'&&e.approvable.join()==='2026-03-09,2026-03-10');
  // 승인하지 않은 다른 날짜는 그대로 대조한다(게시값 하나가 맞으면 그 날짜는 문제 목록에 없다).
  const half=await nasdaq.live(s2,at('2026-03-11T13:10:00Z'),nasdaqFetch({until:'2026-03-10',replace:{'2026-03-09':25000,'2026-03-10':24200},yahooFail:true}),ok(['2026-03-10']));
  assert.deepEqual(half.unconfirmed,[]);
  // 안내: 승인 가능한 날짜는 그대로 넣을 입력값으로, 새 Yahoo 문제는 승인 불가로 따로 안내한다. 값은 쓰지 않는다.
  const hint=nasdaq.recoveryHint(Object.assign(Error('x'),{approvable:['2026-03-09','2026-03-10'],unapprovable:[]}));
  assert.match(hint,/accept_fred_dates에 2026-03-09,2026-03-10를 넣으면/);assert.doesNotMatch(hint,/승인으로 바꿀 수 없으며/);
  const mixed=nasdaq.recoveryHint(Object.assign(Error('x'),{approvable:['2026-03-09'],unapprovable:['2026-03-10']}));
  assert.match(mixed,/Yahoo 2026-03-10 종가.*승인으로 바꿀 수 없으며/);assert.match(mixed,/위 Yahoo 문제가 풀리면/);
  assert.equal(nasdaq.recoveryHint(Object.assign(Error('x'),{approvable:[],unapprovable:['2026-03-10']})).includes('accept_fred_dates'),false);
  assert.equal(nasdaq.recoveryHint(Error('stale-fred')),'');
});
test('환율 대조는 실제 마지막 공통 관측일이 21일 안이어야 하고, 각 공급원의 최신일만으로 통과하지 않는다',async()=>{
  const src=(yahooRows,refRows)=>({sourceName:'test fixture',sourceUrl:'https://example.invalid/fixture',
    read:async()=>({symbol:'KRW=X',currency:'KRW',zone:'Europe/London',points:yahooRows.map(date=>({date,close:1350}))}),
    fetchReference:async()=>({ok:true,text:async()=>['observation_date,DEXKOUS',...refRows.map(d=>d+',1340')].join('\n')})});
  const year=dates.filter(d=>d<='2025-12-31'), today=new Date('2026-03-10T22:00:00Z');
  // 지적 재현: Yahoo 최신 3/10, DEXKOUS 최신 3/9인데 둘이 겹치는 마지막 날은 2025-12-31.
  await assert.rejects(fx.next(null,today,src([...year,'2026-03-10'],[...year,'2026-03-09'])),/stale-fx-reference/);
  assert.equal(fx.verify.verifiedLatest,'2025-12-31');
  // 21일 경계: 공통 최신 2/17(21일)은 통과, 2/16(22일)은 거부.
  assert.equal((await fx.next(null,today,src([...year,'2026-02-17','2026-03-10'],[...year,'2026-02-17']))).latest.date,'2026-03-10');
  assert.equal(fx.verify.verifiedLatest,'2026-02-17');
  await assert.rejects(fx.next(null,today,src([...year,'2026-02-16','2026-03-10'],[...year,'2026-02-16','2026-03-09'])),/stale-fx-reference/);
  // 실제 live 경로의 실행 기록에 참조 최신일과 공통 최신일이 따로 남는다(값 없음).
  const range=['2020-12-01',...dates];
  const read=async url=>url.includes('fredgraph')
    ?{ok:true,text:async()=>['observation_date,DEXKOUS',...range.filter(d=>d<='2026-03-06').map(d=>d+',1340')].join('\n')}
    :yahoo('KRW=X','KRW',range,range.map(()=>1350));
  await fx.live(null,now,read);
  assert.deepEqual(fx.live.report,{fredMode:'csv',referenceLatest:'2026-03-06',verifiedLatest:'2026-03-06'});
});

const demoKey='synthetic+fred key';
const fredEnv={FRED_API_KEY:demoKey};
const fredJson=(days,values)=>({count:days.length,offset:0,observations:days.map((date,i)=>({date,value:String(values[i])}))});
test('FRED 키가 있으면 공식 JSON API로 NASDAQ 공표치·원달러 교차 대조를 유지한다',async()=>{
  const req=[];
  const get=(series,body,yahooPort)=>async(url,options)=>{
    const u=new URL(url);
    if(u.hostname.includes('yahoo.com')){assert.equal(u.searchParams.has('api_key'),false);return yahooPort;}
    req.push(series);
    assert.equal(u.origin+u.pathname,'https://api.stlouisfed.org/fred/series/observations');
    assert.equal(u.searchParams.get('series_id'),series);
    assert.equal(u.searchParams.get('api_key')===demoKey,true);
    assert.deepEqual([...u.searchParams].filter(([k])=>!['api_key','series_id'].includes(k)),[
      ['observation_start','2020-12-01'],['file_type','json'],['sort_order','asc'],['limit','100000']]);
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    assert.equal(options.headers.Accept,'application/json');
    return {ok:true,json:async()=>body};
  };
  const index=await nasdaq.live(null,now,get('NASDAQXNDX',fredJson(dates,closes.map((v,i)=>i===dates.length-1?'.':v)),{ok:false,status:500}),{env:fredEnv});
  assert.equal(nasdaq.live.report.fredMode,'api');assert.equal(Object.hasOwn(index,'fredMode'),false);assert.equal(index.verified.length,5);assert.equal(index.latest.date,'2026-03-09');
  const krw=await fx.live(null,now,get('DEXKOUS',fredJson(dates,dates.map(()=>1340)),yahoo('KRW=X','KRW',dates,dates.map(()=>1350))),fredEnv);
  assert.equal(fx.live.report.fredMode,'api');assert.equal(Object.hasOwn(krw,'fredMode'),false);assert.equal(krw.verified.length,7);assert.equal(krw.latest.date,'2026-03-09');
  assert.deepEqual(req,['NASDAQXNDX','DEXKOUS']);
});

test('FRED 키가 없거나 공백이면 기존 CSV에 요청 헤더를 붙인다',async()=>{
  for(const env of [{},{FRED_API_KEY:'  '}])assert.deepEqual(await readFred('DEXKOUS',async(url,opts)=>{
    assert.equal(url,'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DEXKOUS&cosd=2020-12-01');
    assert.deepEqual(opts.headers,{'User-Agent':'etf-planner-public-statistics/1.0',Accept:'text/csv,*/*;q=0.9'});
    assert.equal(opts.credentials,'omit');
    return {ok:true,text:async()=>'DATE,DEXKOUS\r\n2020-12-01,.\r\n2020-12-02,\r\n2020-12-03,1340\r\n'};
  },env),[{date:'2020-12-01',close:null},{date:'2020-12-02',close:null},{date:'2020-12-03',close:1340}]);
  await assert.rejects(readFred('INVALID',()=>assert.fail('허용 목록 밖 요청 금지'),fredEnv),/unapproved-series/);
});

test('FRED JSON은 누락·잘린 응답·역순/무효 날짜·무효 수치·빈 배열을 거부한다',async()=>{
  for(const [body,error] of [
    [{},'invalid-fred-json'],
    [{observations:[{date:'2020-12-01',value:'1'}]},'invalid-fred-json'],
    [{...fredJson(['2020-12-01'],[1]),count:'5'},'invalid-fred-json'],
    [{...fredJson(['2020-12-01'],[1]),count:-1},'invalid-fred-json'],
    [{...fredJson(['2020-12-01'],[1]),count:1.5},'invalid-fred-json'],
    [{...fredJson(['2020-12-01'],[1]),offset:10},'truncated-fred-series'],
    [{...fredJson(['2020-12-01'],[1]),count:2},'truncated-fred-series'],
    [fredJson(['2020-12-02','2020-12-01'],[1,1]),'invalid-fred-date'],
    [fredJson(['2020-12-01','2020-12-01'],[1,1]),'invalid-fred-date'],
    [fredJson(['2026-02-30'],[1]),'invalid-fred-date'],
    [fredJson(['2020-11-30'],[1]),'invalid-fred-date'],
    [fredJson(['2020-12-01'],[0]),'invalid-fred-observation'],
    [fredJson(['2020-12-01'],['1e4']),'invalid-fred-observation'],
    [fredJson([],[]),'empty-fred-series']
  ])await assert.rejects(readFred('NASDAQXNDX',async()=>({ok:true,json:async()=>body}),fredEnv),e=>e.message===error);
});

test('FRED HTTP·네트워크·파싱 실패는 키·요청 URL·응답 본문 없이 중단하고 API 실패에서 CSV로 바꾸지 않는다',async()=>{
  let calls=0;
  const hidden=[demoKey,encodeURIComponent(demoKey),'https://api.stlouisfed.org','sensitive-response-body'];
  const clean=e=>assert.equal(hidden.some(marker=>String(e).includes(marker)),false,'키·URL·응답 원문 비노출');
  const raw=Object.fromEntries([['server','AkamaiGHost'],['content-type','text/html'],['x-location','edge'],['x-cache',demoKey],['cf-ray',encodeURIComponent(demoKey)],['retry-after','https://api.stlouisfed.org?q=secret'],['unrelated','sensitive-response-body']]);
  await assert.rejects(readFred('DEXKOUS',async()=>{
    calls++;return {ok:false,status:403,headers:{get:k=>raw[k]},json:()=>assert.fail('실패 본문 읽기 금지'),text:()=>assert.fail('실패 본문 읽기 금지')};
  },fredEnv),e=>{
    clean(e);assert.equal(e.message,'fred-http-403 [api; server=AkamaiGHost; content-type=text/html; x-location=edge]');return true;
  });
  assert.equal(calls,1,'키 실패를 숨기는 CSV 재시도 금지');
  await assert.rejects(readFred('DEXKOUS',async()=>({ok:false,status:429,headers:{get:name=>({
    server:'edge\n', 'retry-after':'120','x-location':'https://example.com/path','x-cache':'cache-miss'
  })[name]}}),{}),e=>e.message==='fred-http-429 [csv; x-cache=cache-miss; retry-after=120]');
  for(const mode of ['fetch','json']){
    const fail=()=>{throw Error(hidden.join(' '));};
    await assert.rejects(readFred('DEXKOUS',mode==='fetch'?fail:async()=>({ok:true,json:fail}),fredEnv),e=>{
      clean(e);return e.message===(mode==='fetch'?'fred-api-network-error':'invalid-fred-json');
    });
  }
});

test('FRED 진단은 Retry-After HTTP 날짜를 보존하되 URL은 숨긴다',async()=>{
  const date='Sun, 20 Dec 2026 06:20:00 GMT';
  for(const [retry,expected] of [[date,` [csv; retry-after=${date}]`],['https://example.test/503',' [csv]']]){
    await assert.rejects(readFred('DEXKOUS',async()=>({ok:false,status:503,
      headers:{get:name=>name==='retry-after'?retry:null}}),{}),e=>e.message===`fred-http-503${expected}`);
  }
});
