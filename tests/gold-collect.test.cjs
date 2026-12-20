// GLDM 월말 자료 수집기를 네트워크 없이 검증한다. 종가는 확인한 GLDM 연말 상수에 맞춘 가짜 일별 가격이며 개인 기록을 쓰지 않는다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {createRequire}=require('node:module');
const {expectedCloseDate}=require('../scripts/gold-trading-day.cjs');
const {parseChart,summarize,rangeStart,fetchChart,nextFile}=require('../scripts/collect-gold.cjs');
const {GOLD_LBMA_YEAR_END,GOLD_ETF_YEAR_END,cleanGoldData,benchmarkDailyReturns}=require('../js/ledger-benchmark.js');
// 실제 수집 결과의 날짜에 불변 환율을 연결해 기존 월말 경계 검증을 유지한다.
const collectRates=raw=>benchmarkDailyReturns(cleanGoldData(raw),'gold',{
  days:[...new Set([...raw.yearEnd,...raw.monthEnd,raw.latest].filter(Boolean).map(p=>p.date))].sort().map(date=>[date,1300])
});
const SCRIPT=path.join(__dirname,'../scripts/collect-gold.cjs'),OUT=path.join(__dirname,'../data/gold-etf.json');
const requireGold=createRequire(SCRIPT);
const round=v=>Math.round(v*100)/100,pct=(a,b)=>(a/b-1)*100;
const now=new Date('2026-10-16T22:50:00Z');
const level=date=>Number(date.slice(0,4))<=2025?(GOLD_ETF_YEAR_END[date.slice(0,4)]??30):GOLD_ETF_YEAR_END[2025]*(1+Number(date.slice(5,7))/100);
function chart(from='2020-12-01',to='2026-10-15',edit=x=>x){
  const timestamp=[],close=[];
  for(let t=Date.parse(`${from}T21:00:00Z`);t<=Date.parse(`${to}T21:00:00Z`);t+=864e5){
    const d=new Date(t);if(d.getUTCDay()===0||d.getUTCDay()===6)continue;
    timestamp.push(t/1000);close.push(level(d.toISOString().slice(0,10)));
  }
  return edit({chart:{result:[{meta:{symbol:'GLDM',currency:'USD',exchangeTimezoneName:'America/New_York'},timestamp,indicators:{quote:[{close}],adjclose:[{adjclose:close.map(()=>1)}]}}],error:null}});
}

test('Yahoo GLDM/USD 종가만 읽고 빈값·중복 날짜를 정리하며 다른 종목·통화를 거부한다',()=>{
  const raw=chart('2026-09-28','2026-10-02'),r=raw.chart.result[0];r.indicators.quote[0].close[1]=null;
  r.timestamp.push(r.timestamp.at(-1)+3600);r.indicators.quote[0].close.push(50.123);
  const before=structuredClone(raw),parsed=parseChart(raw);
  assert.equal(parsed.zone,'America/New_York');assert.deepEqual(parsed.points.map(p=>p.date),['2026-09-28','2026-09-30','2026-10-01','2026-10-02']);
  assert.deepEqual(parsed.points.at(-1),{date:'2026-10-02',close:50.12},'조정종가 대신 quote.close, 소수 둘째 자리');assert.deepEqual(raw,before);
  for(const symbol of ['GLD','GC=F','^SP500TR'])assert.throws(()=>parseChart(chart(undefined,undefined,p=>{p.chart.result[0].meta.symbol=symbol;return p;})),/unexpected-series/);
  assert.throws(()=>parseChart(chart(undefined,undefined,p=>{p.chart.result[0].meta.currency='KRW';return p;})),/unexpected-series/);
  for(const bad of [null,{chart:{result:null,error:{code:'Not Found'}}}])assert.throws(()=>parseChart(bad),/invalid-response/);
  assert.throws(()=>parseChart(chart(undefined,undefined,p=>{p.chart.result[0].timestamp.pop();return p;})),/invalid-response/);
});

test('2020~지난해 연말과 올해 끝난 월말만 추출하고 2021~2025 전부를 LBMA 연간 수익률과 대조한다',()=>{
  const {points}=parseChart(chart('2019-12-02')),before=structuredClone(points),s=summarize(points,'2026-10-16');
  assert.deepEqual(s.yearEnd.map(p=>p.year),[2020,2021,2022,2023,2024,2025]);
  assert.deepEqual(s.yearEnd.map(p=>p.date),['2020-12-31','2021-12-31','2022-12-30','2023-12-29','2024-12-31','2025-12-31']);
  assert.deepEqual(s.monthEnd.map(p=>p.ym),Array.from({length:9},(_,i)=>`2026-${String(i+1).padStart(2,'0')}`));
  assert.deepEqual(s.monthEnd.at(-1),{ym:'2026-09',date:'2026-09-30',close:round(GOLD_ETF_YEAR_END[2025]*1.09)});
  assert.deepEqual(s.verified.map(v=>v.period),['2021','2022','2023','2024','2025']);
  for(const v of s.verified){
    const y=Number(v.period),etfPct=pct(GOLD_ETF_YEAR_END[y],GOLD_ETF_YEAR_END[y-1]),lbmaPct=pct(GOLD_LBMA_YEAR_END[y],GOLD_LBMA_YEAR_END[y-1]);
    assert.deepEqual(v,{period:String(y),etfPct,lbmaPct,diff:etfPct-lbmaPct});assert.ok(Math.abs(v.diff)<=5);
  }
  assert.equal(summarize(points,'2026-10-01').monthEnd.length,9);assert.equal(summarize(points,'2026-09-15').monthEnd.length,8);
  assert.equal(summarize(points,'2026-01-01').monthEnd.length,0);assert.deepEqual(points,before);
});

// 정확 대조를 통과하는 가상 GLDM 상수를 주입해 LBMA 교차 확인을 독립적으로 검증한다. 실제 상수는 바꾸지 않는다.
function collectorWithGold(etf){
  const refs={...require('../js/ledger-benchmark.js'),GOLD_ETF_YEAR_END:etf},fakeRequire=name=>name==='../js/ledger-benchmark.js'?refs:requireGold(name);
  const ctx=vm.createContext({require:fakeRequire,module:{exports:{}},__dirname:path.dirname(SCRIPT)});
  vm.runInContext(fs.readFileSync(SCRIPT,'utf8'),ctx);return ctx.module.exports;
}

test('GLDM 연말 종가는 모든 상수와 양방향 ±0.02달러 안만 통과한다',()=>{
  const points=parseChart(chart()).points,ends=summarize(points,'2026-10-16').yearEnd;
  for(const end of ends)for(const delta of [-.02,.02,-.03,.03]){
    const changed=points.map(p=>p.date===end.date?{...p,close:GOLD_ETF_YEAR_END[end.year]+delta}:p);
    if(Math.abs(delta)<=.02)assert.doesNotThrow(()=>summarize(changed,'2026-10-16'),`${end.year}: ${delta}`);
    else assert.throws(()=>summarize(changed,'2026-10-16'),new RegExp(`official-mismatch-close-${end.year}`));
  }
});

test('GLDM과 LBMA 연간 차이는 양방향 ±5%p로 교차 확인하고 어느 해든 초과하면 수치를 남겨 차단한다',()=>{
  const points=parseChart(chart()).points;
  for(const delta of [-4.9,4.9,-5.1,5.1]){
    const lbmaPct=pct(GOLD_LBMA_YEAR_END[2025],GOLD_LBMA_YEAR_END[2024]),end=GOLD_ETF_YEAR_END[2024]*(1+(lbmaPct+delta)/100);
    const changed=points.map(p=>p.date==='2025-12-31'?{...p,close:end}:p),c=collectorWithGold({...GOLD_ETF_YEAR_END,2025:end});
    if(Math.abs(delta)<5)assert.doesNotThrow(()=>c.summarize(changed,'2026-10-16'));
    else assert.throws(()=>c.summarize(changed,'2026-10-16'),e=>/official-mismatch-2025/.test(e.message)&&e.message.includes('"etfPct"')&&e.message.includes('"lbmaPct"')&&e.message.includes('"diff"'));
  }
  for(let year=2021;year<=2025;year++){
    const changed=points.map(p=>p.date.startsWith(`${year}-`)?{...p,close:p.close*1.1}:p),c=collectorWithGold({...GOLD_ETF_YEAR_END,[year]:GOLD_ETF_YEAR_END[year]*1.1});
    assert.throws(()=>c.summarize(changed,'2026-10-16'),e=>e.message.startsWith('official-mismatch-')&&e.message.includes(`"period":"${year}"`)&&e.message.includes('"etfPct"'));
  }
});

test('월말에서 4일보다 이른 값과 빠진 전년 말·검증 연도를 차단한다',()=>{
  const points=parseChart(chart()).points;
  assert.throws(()=>summarize(points.filter(p=>!(p.date>'2026-07-20'&&p.date<'2026-08-01')),'2026-10-16'),/incomplete-month-2026-07/);
  assert.throws(()=>summarize(points.filter(p=>!(p.date>'2024-12-20'&&p.date<'2025-01-01')),'2026-10-16'),/incomplete-year-2024/);
  assert.throws(()=>summarize(points.filter(p=>!p.date.startsWith('2024-12')),'2026-10-16'),/incomplete-year-2024/,'11월 마지막 날짜를 연말로 쓰지 않는다');
  assert.throws(()=>summarize(points.filter(p=>!p.date.startsWith('2025-')),'2026-10-16'),/missing-base/);
  assert.throws(()=>summarize(points.filter(p=>!p.date.startsWith('2022-')),'2026-10-16'),/no-verification-2022/);
  assert.throws(()=>summarize(points.filter(p=>!p.date.startsWith('2020-')),'2026-10-16'),/no-verification-2021/);
  const boundary=points.filter(p=>!(p.date>'2026-07-27'&&p.date<'2026-08-01'));assert.doesNotThrow(()=>summarize(boundary,'2026-10-16'));
});

test('2020년 12월부터 query1→query2로 받고 인증·쿠키 없이 요청마다 30초 제한을 둔다',async t=>{
  assert.equal(rangeStart(),2020);assert.equal(rangeStart(2030),2020);
  const calls=[],timeouts=[],signal=new AbortController().signal,payload=chart();
  t.mock.method(AbortSignal,'timeout',ms=>{timeouts.push(ms);return signal;});
  const fetcher=async(url,options)=>{calls.push({url,options});if(calls.length===1)return {ok:false,status:429};return {ok:true,json:async()=>payload};};
  assert.equal(await fetchChart(rangeStart(),now,fetcher),payload);
  assert.deepEqual(calls.map(c=>new URL(c.url).host),['query1.finance.yahoo.com','query2.finance.yahoo.com']);assert.deepEqual(timeouts,[30000,30000]);
  for(const c of calls){
    const u=new URL(c.url);assert.equal(u.pathname,'/v8/finance/chart/GLDM');assert.equal(u.searchParams.get('period1'),String(Date.UTC(2020,11,1)/1000));
    assert.equal(u.searchParams.get('period2'),String(now.getTime()/1000));assert.equal(u.searchParams.get('interval'),'1d');
    assert.equal(c.options.credentials,'omit');assert.equal(c.options.signal,signal);assert.deepEqual(Object.keys(c.options.headers).sort(),['Accept','User-Agent']);
  }
  let failed=0;await assert.rejects(fetchChart(rangeStart(),now,async()=>{failed++;return {ok:false,status:403};}),/http-403/);assert.equal(failed,2);
});

test('생성 파일은 정해진 키·GLDM 계열의 요약만 담고 cleanGoldData를 통과하며 같은 값은 다시 기록하지 않는다',()=>{
  const s=summarize(parseChart(chart()).points,'2026-10-16'),before=structuredClone(s),file=nextFile(null,s,now.toISOString());
  assert.deepEqual(Object.keys(file),['schemaVersion','index','symbol','currency','sourceName','sourceUrl','fetchedAt','verified','yearEnd','monthEnd']);
  assert.deepEqual([file.schemaVersion,file.index,file.symbol,file.currency,file.sourceName,file.sourceUrl],
    [1,'SPDR Gold MiniShares (GLDM)','GLDM','USD','Yahoo Finance','https://finance.yahoo.com/quote/GLDM/history/']);
  assert.equal(nextFile(JSON.parse(JSON.stringify(file)),s,'2026-10-17T22:50:00Z'),null);
  const changed=structuredClone(s);changed.monthEnd.at(-1).close+=1;assert.ok(nextFile(file,changed,'2026-10-17T22:50:00Z'));
  const clean=cleanGoldData(JSON.parse(JSON.stringify(file)));assert.deepEqual(Object.keys(clean.yearEnd),['2020','2021','2022','2023','2024','2025']);
  assert.equal(clean.monthEnd['2026-09'].close,round(GOLD_ETF_YEAR_END[2025]*1.09));assert.deepEqual(s,before);
  assert.ok(!('chart' in file)&&!('points' in file)&&!('timestamp' in file),'일별 원자료 전체를 저장하지 않는다');
});

test('dry-run과 일반 수집은 기존 검증 요약을 출력하고 dry-run은 기록하지 않는다',async()=>{
  const f=publicFileFixture(),payload=chart(),{points}=parseChart(payload);
  const latest=points.at(-1),summary=summarize(points,'2026-10-16');
  const expected={changed:true,points:points.length,first:points[0].date,last:latest.date,...summary,latest};
  const before=f.text();
  await f.run(now.toISOString(),payload,['--dry-run']);
  assert.equal(f.count(),0);assert.equal(f.text(),before);
  assert.deepEqual(f.logs(),[JSON.stringify({dryRun:true,...expected},null,1)],'dry-run 요약');
  const invalid=structuredClone(payload);invalid.chart.result[0].meta.symbol='GLD';
  await assert.rejects(f.run(now.toISOString(),invalid,['--dry-run']),/unexpected-series/);
  await f.run(now.toISOString(),payload);
  assert.deepEqual(f.logs().slice(1),[JSON.stringify({dryRun:false,...expected},null,1)],'일반 수집 요약');
  const file=JSON.parse(f.text());
  assert.deepEqual(file.verified,summary.verified);assert.equal(file.verified.length,5);
  assert.deepEqual(file.monthEnd,summary.monthEnd);assert.equal(file.monthEnd.at(-1).ym,'2026-09');
});

test('HTTP·종목·검증 실패는 기존 자료를 보존하고 CLI는 exitCode 1로 끝난다',async()=>{
  const f=publicFileFixture(),iso=now.toISOString();
  await f.run(iso,chart());const before=f.text(),writes=f.count();
  await assert.rejects(f.run(iso,chart(undefined,undefined,p=>{p.chart.result[0].meta.symbol='GLD';return p;})),/unexpected-series/);
  await assert.rejects(f.run(iso,chart(undefined,undefined,p=>{const r=p.chart.result[0];r.indicators.quote[0].close=r.indicators.quote[0].close.map(v=>v===GOLD_ETF_YEAR_END[2025]?v*2:v);return p;})),/official-mismatch-close-2025/);
  const mod={exports:{}},proc={argv:[]};let error='', fileAccess=0;const fakeRequire=name=>name==='node:fs'?new Proxy({}, {get(){fileAccess++;assert.fail('HTTP 오류 전에 파일 접근 금지');}}):requireGold(name);fakeRequire.main=mod;
  const context=vm.createContext({require:fakeRequire,module:mod,__dirname:path.dirname(SCRIPT),process:proc,AbortSignal,Date,Intl,
    fetch:async()=>({ok:false,status:403}),console:{error:x=>{error+=x;}}});
  await vm.runInContext(fs.readFileSync(SCRIPT,'utf8'),context);assert.equal(fileAccess,0);assert.equal(proc.exitCode,1);assert.match(error,/http-403.*기존 자료는 그대로 둡니다/);assert.equal(f.text(),before);assert.equal(f.count(),writes);
});

test('새 파일은 검증 후에만 교체하고 쓰기 실패·같은 값·dry-run에는 기존 파일을 유지한다',async()=>{
  const points=parseChart(chart()).points;
  const file=nextFile(null,{...summarize(points,'2026-10-16'),latest:points.at(-1)},now.toISOString());
  const original=JSON.stringify(file),files=new Map([[OUT,original]]),writes=[];
  let fail=false;
  const fakeFs={readFileSync:p=>files.get(p),writeFileSync:(p,text)=>{writes.push(p);files.set(p,text);if(fail)throw Error('disk-full');},
    renameSync:(from,to)=>{files.set(to,files.get(from));files.delete(from);},rmSync:p=>files.delete(p)};
  const fakeRequire=name=>name==='node:fs'?fakeFs:requireGold(name);
  const context=vm.createContext({require:fakeRequire,module:{exports:{}},__dirname:path.dirname(SCRIPT),console:{log(){},warn(){}},AbortSignal,Date,Intl,process:{argv:[]}});
  vm.runInContext(fs.readFileSync(SCRIPT,'utf8'),context);const run=context.module.exports.main,fetcher=async()=>({ok:true,json:async()=>chart()});
  await run([],now,fetcher);assert.equal(writes.length,0);assert.equal(files.get(OUT),original);
  const updated=chart(),r=updated.chart.result[0],i=r.timestamp.findIndex(t=>new Date(t*1000).toISOString().startsWith('2026-09-30'));r.indicators.quote[0].close[i]+=1;
  const update=async()=>({ok:true,json:async()=>updated});await run(['--dry-run'],now,update);assert.equal(writes.length,0);
  fail=true;await assert.rejects(run([],now,update),/disk-full/);assert.equal(files.get(OUT),original);assert.equal(files.has(`${OUT}.tmp`),false);
  fail=false;await run([],now,update);assert.deepEqual(writes,[`${OUT}.tmp`,`${OUT}.tmp`]);assert.equal(files.has(`${OUT}.tmp`),false);
  assert.equal(JSON.parse(files.get(OUT)).monthEnd.at(-1).close,round(GOLD_ETF_YEAR_END[2025]*1.09+1));assert.ok(cleanGoldData(JSON.parse(files.get(OUT))));
});

test('10월 31일 토요일처럼 그달 거래가 끝났으면 다음 달을 기다리지 않고 그달 말 종가를 남긴다',async()=>{
  const run=async iso=>{
    const f=publicFileFixture();
    await f.run(iso,chart('2020-12-01','2026-10-30'));
    return JSON.parse(f.text());
  };
  assert.deepEqual((await run('2026-10-31T22:50:00Z')).monthEnd.at(-1),{ym:'2026-10',date:'2026-10-30',close:round(GOLD_ETF_YEAR_END[2025]*1.1)},'뉴욕 10월 31일 토요일');
  assert.equal((await run('2026-10-30T22:50:00Z')).monthEnd.at(-1).ym,'2026-10','마지막 금요일 장 마감 뒤');
  assert.equal((await run('2026-10-30T19:00:00Z')).monthEnd.at(-1).ym,'2026-09','장중인 마지막 금요일은 기다린다');
});


test('검증된 최신 GLDM 종가만 교체하고 수집 시각만 바뀌거나 공표치 검증이 실패하면 건드리지 않는다',async()=>{
  const files=new Map(),writes=[];
  const fakeFs={readFileSync:p=>files.get(p),writeFileSync:(p,data)=>{writes.push(p);files.set(p,data);},
    renameSync:(from,to)=>{files.set(to,files.get(from));files.delete(from);},rmSync:p=>files.delete(p)};
  const fakeRequire=name=>name==='node:fs'?fakeFs:requireGold(name);
  const ctx=vm.createContext({require:fakeRequire,module:{exports:{}},__dirname:path.dirname(SCRIPT),console:{log(){},warn(){}},AbortSignal,Date,Intl,process:{argv:[]}});
  vm.runInContext(fs.readFileSync(SCRIPT,'utf8'),ctx);
  const run=(iso,payload)=>ctx.module.exports.main([],new Date(iso),async()=>({ok:true,json:async()=>payload}));
  const updated=chart('2020-12-01','2026-10-16',p=>{
    const c=p.chart.result[0].indicators.quote[0].close;c[c.length-1]=75.987;return p;
  });
  await run('2026-10-16T20:59:59Z',updated);
  const first=JSON.parse(files.get(OUT));
  assert.equal(first.schemaVersion,1);assert.deepEqual(first.latest,{date:'2026-10-15',close:round(GOLD_ETF_YEAR_END[2025]*1.1)});
  await run('2026-10-16T21:00:00Z',updated);
  const after=JSON.parse(files.get(OUT));
  assert.deepEqual(after.latest,{date:'2026-10-16',close:75.99});
  for(const k of ['monthEnd','yearEnd','verified'])assert.deepEqual(after[k],first[k]);
  await run('2026-10-16T22:50:00Z',updated);assert.equal(writes.length,2);
  const invalid=structuredClone(updated),bad=invalid.chart.result[0].indicators.quote[0].close;
  for(let i=0;i<bad.length;i++)if(bad[i]===GOLD_ETF_YEAR_END[2025])bad[i]*=2;
  bad[bad.length-1]=76;
  const before=files.get(OUT);
  await assert.rejects(run('2026-10-16T23:00:00Z',invalid),/official-mismatch-close-2025/);
  assert.equal(writes.length,2);assert.equal(files.get(OUT),before);
});


// 실제 수집기 main에 가짜 Yahoo 응답과 메모리 파일만 연결한다.
function publicFileFixture(){
  const script=path.join(__dirname,'../scripts/collect-gold.cjs'),files=new Map(),writes=[];
  let fetches=0,reads=0,renames=0;
  const fileSystem={readFileSync:p=>{reads++;return files.get(p);},writeFileSync:(p,data)=>{writes.push(p);files.set(p,data);},
    renameSync:(from,to)=>{renames++;files.set(to,files.get(from));files.delete(from);},rmSync:p=>files.delete(p)};
  const requireFixture=name=>name==='node:fs'?fileSystem:requireGold(name);
  const logs=[],warnings=[];
  const ctx=vm.createContext({require:requireFixture,module:{exports:{}},__dirname:path.dirname(script),console:{log(value){logs.push(value);},warn(value){warnings.push(value);}},AbortSignal,Date,Intl,process:{argv:[]}});
  vm.runInContext(fs.readFileSync(script,'utf8'),ctx);
  const run=(iso,payload,argv=[])=>ctx.module.exports.main(argv,new Date(iso),async()=>{
    fetches++;
    return typeof payload==='function'?payload():{ok:true,json:async()=>payload};
  });
  return {run,logs:()=>logs.slice(),warnings:()=>warnings.slice(),
    text:()=>files.get(OUT),count:()=>writes.length,stats:()=>({fetches,reads,writes:writes.length,renames}),
    seed:data=>files.set(OUT,JSON.stringify(data)),seedText:text=>files.set(OUT,text)};
}
function omitCloses(payload, omit){
  const r=payload.chart.result[0],q=r.indicators.quote[0];
  q.close=q.close.map((v,i)=>omit(new Date(r.timestamp[i]*1000).toISOString().slice(0,10))?null:v);
  return payload;
}

test('연말 경계의 11월 기준은 12월 종가 표시 동안만 남기고 1월 거래일에 평소대로 보관한다',async()=>{
  const f=publicFileFixture();
  const through=(date)=>chart('2020-12-01',date,p=>{
    const r=p.chart.result[0],q=r.indicators.quote[0];
    q.close=q.close.map((v,i)=>{const day=new Date(r.timestamp[i]*1000).toISOString().slice(0,7);return day==='2026-12'?v*1.04:v;});
    return p;
  });
  const december=through('2026-12-31');
  await f.run('2026-12-31T21:59:59Z',december);
  assert.equal(JSON.parse(f.text()).latest.date,'2026-12-30','당일 종가 대기 중에는 기존 월말 보관 범위');
  assert.equal(JSON.parse(f.text()).monthEnd.at(-1).ym,'2026-11');
  await f.run('2026-12-31T22:50:00Z',december);
  const last=JSON.parse(f.text());
  assert.equal(last.latest.date,'2026-12-31');
  assert.deepEqual(last.monthEnd.map(p=>p.ym),['2026-11'],'새해 기준일이어도 12월 대비에 필요한 전월만 남김');
  const decRate=collectRates(last);
  assert.equal(decRate.monthly,(last.latest.close/last.monthEnd[0].close-1)*100);
  const before=f.text();
  await f.run('2027-01-01T22:50:00Z',december);
  assert.equal(f.text(),before,'1월 휴장일의 동일 12월 종가와 기준의 파일 보존');
  const january=omitCloses(through('2027-01-04'),d=>d==='2027-01-01');
  await f.run('2027-01-04T22:50:00Z',january);
  const first=JSON.parse(f.text());
  assert.equal(first.latest.date,'2027-01-04');assert.deepEqual(first.monthEnd,[]);
  const base=first.yearEnd.find(p=>p.year===2026);
  assert.deepEqual([base.date,base.close],[last.latest.date,last.latest.close]);
  assert.equal(collectRates(first).monthly,(first.latest.close/base.close-1)*100);
});

test('최신 날짜 후퇴를 막으면서 같은 날 종가 정정은 받는다',async()=>{
  const f=publicFileFixture(),original=chart();
  await f.run('2026-10-15T22:50:00Z',original);
  const old=f.text(),n=f.count();assert.equal(JSON.parse(old).latest.date,'2026-10-15');
  const stale=omitCloses(chart('2020-12-01','2026-10-16'),d=>d>='2026-10-15');
  await assert.rejects(f.run('2026-10-16T22:50:00Z',stale),/latest-date-regressed/);
  assert.equal(f.text(),old);assert.equal(f.count(),n);
  const corrected=structuredClone(original),closes=corrected.chart.result[0].indicators.quote[0].close;
  closes[closes.length-1]+=1;
  await f.run('2026-10-16T22:50:00Z',corrected);
  assert.equal(JSON.parse(f.text()).latest.date,'2026-10-15');
  assert.equal(JSON.parse(f.text()).latest.close,JSON.parse(old).latest.close+1);
});

test('완료된 월 통째 누락은 월말과 최신 종가 모두 갱신하지 않는다',async()=>{
  const f=publicFileFixture();
  await f.run('2026-10-15T22:50:00Z',chart());
  const old=f.text(),n=f.count();
  const complete=chart('2020-12-01','2026-10-16');
  for(const month of ['2026-07','2026-09']){
    const missing=omitCloses(structuredClone(complete),d=>d.startsWith(`${month}-`));
    await assert.rejects(f.run('2026-10-16T22:50:00Z',missing),new RegExp(`incomplete-month-${month}`));
    assert.equal(f.text(),old);assert.equal(f.count(),n);
  }
  assert.equal(JSON.parse(old).monthEnd.at(-1).ym,'2026-09');
});


function correctClose(payload, date){
  const r=payload.chart.result[0], i=r.timestamp.findIndex(t=>new Date(t*1000).toISOString().startsWith(date));
  r.indicators.quote[0].close[i]+=1;
  return payload;
}

test('게시한 연말 날짜가 후퇴하면 새 1월 종가가 있어도 그대로 두고 같은 날 정정은 받는다',async()=>{
  const f=publicFileFixture(), dec='2026-12-31',jan='2027-01-04',yearEnd=file=>file.yearEnd.find(p=>p.year===2026);
  await f.run(`${dec}T22:50:00Z`,chart('2020-12-01',dec));
  const legacy=JSON.parse(f.text());assert.equal(yearEnd(legacy).date,dec);delete legacy.latest;f.seed(legacy);
  const old=f.text(),n=f.count();
  const next=omitCloses(chart('2020-12-01',jan),d=>d==='2027-01-01');
  const stale=omitCloses(structuredClone(next),d=>d===dec);
  await assert.rejects(f.run(`${jan}T22:50:00Z`,stale),/year-end-date-regressed-2026/);
  assert.equal(f.text(),old);assert.equal(f.count(),n);
  await f.run(`${jan}T22:50:00Z`,correctClose(next,dec));
  const first=JSON.parse(f.text());assert.equal(first.latest.date,jan);assert.deepEqual(first.monthEnd,[]);
  assert.deepEqual(yearEnd(first),{year:2026,date:dec,close:yearEnd(legacy).close+1});
  assert.equal(collectRates(first).monthly,(first.latest.close/yearEnd(first).close-1)*100);
});

test('게시한 월말 날짜가 후퇴하면 새 11월 종가가 있어도 그대로 두고 같은 날 정정은 받는다',async()=>{
  const f=publicFileFixture(),oct='2026-10-30',nov='2026-11-02',monthEnd=file=>file.monthEnd.find(p=>p.ym==='2026-10');
  await f.run(`${oct}T22:50:00Z`,chart('2020-12-01',oct));
  const legacy=JSON.parse(f.text());assert.equal(monthEnd(legacy).date,oct);delete legacy.latest;f.seed(legacy);
  const old=f.text(),n=f.count(),next=chart('2020-12-01',nov);
  const stale=omitCloses(structuredClone(next),d=>d===oct);
  await assert.rejects(f.run(`${nov}T22:50:00Z`,stale),/month-end-date-regressed-2026-10/);
  assert.equal(f.text(),old);assert.equal(f.count(),n);
  await f.run(`${nov}T22:50:00Z`,correctClose(next,oct));
  const first=JSON.parse(f.text());assert.equal(first.latest.date,nov);
  assert.deepEqual(monthEnd(first),{ym:'2026-10',date:oct,close:monthEnd(legacy).close+1});
  assert.equal(collectRates(first).monthly,(first.latest.close/monthEnd(first).close-1)*100);
});

test('게시된 일별 종가가 증명한 같은 기간보다 이른 연·월말은 처음 확정할 때도 거부한다',async()=>{
  for(const [last,next,limit,subject] of [
    ['2026-12-31','2027-01-04','2026-12-30','year-end-date-regressed-2026'],
    ['2026-10-30','2026-11-02','2026-10-29','month-end-date-regressed-2026-10']
  ]){
    const f=publicFileFixture();
    const beforeClose=last.endsWith('12-31')?'21:59:59Z':'20:59:59Z';
    await f.run(`${last}T${beforeClose}`,chart('2020-12-01',last));
    const old=f.text(),n=f.count(),published=JSON.parse(old);
    assert.equal(published.latest.date,limit);
    if(last.endsWith('12-31'))assert.equal(published.yearEnd.some(p=>p.year===2026),false);
    else assert.equal(published.monthEnd.some(p=>p.ym==='2026-10'),false);
    const stale=omitCloses(chart('2020-12-01',next),d=>d===last||d===limit||d==='2027-01-01');
    await assert.rejects(f.run(`${next}T22:50:00Z`,stale),new RegExp(subject));
    assert.equal(f.text(),old);assert.equal(f.count(),n);
  }
});

test('뉴욕의 실제 마감 거래일은 시차·휴장·임시휴장·조기폐장·월말 경계를 따른다',()=>{
  for(const [kst,expected] of [
    ['2026-12-18 07:50','2026-12-17'],['2026-12-18 10:48','2026-12-17'],
    ['2026-12-19 10:43','2026-12-18'],['2026-12-19 15:50','2026-12-18'],
    ['2026-12-22 07:50','2026-12-21'],['2026-12-25 07:50','2026-12-24'],
    ['2026-12-26 07:50','2026-12-24'],['2027-01-02 07:50','2026-12-31'],
    ['2026-01-19 07:50','2026-01-16'],['2026-01-20 07:50','2026-01-16'],
    ['2027-01-18 07:50','2027-01-15'],['2027-01-19 07:50','2027-01-15'],
    ['2027-06-01 07:50','2027-05-28'],
    ['2026-12-18 05:59','2026-12-16'],['2026-12-18 06:00','2026-12-17'],
    ['2026-07-08 04:59','2026-07-06'],['2026-07-08 05:00','2026-07-07'],
    ['2026-12-25 02:59','2026-12-23'],['2026-12-25 03:00','2026-12-24'],
    ['2025-01-10 07:50','2025-01-08'], // 카터 전 대통령 국가 애도의 날
    ['2026-04-04 07:50','2026-04-02'], // Good Friday
    ['2026-07-04 07:50','2026-07-02'], // 토요일 독립기념일 대체휴장
    ['2027-06-19 07:50','2027-06-17'], // 토요일 Juneteenth 대체휴장
    ['2026-11-28 02:59','2026-11-25'],['2026-11-28 03:00','2026-11-27'],
    ['2027-12-24 07:50','2027-12-23'],['2027-12-25 07:50','2027-12-23'],
    ['2028-01-01 07:50','2027-12-31'],['2028-01-02 07:50','2027-12-31'],
    ['2028-07-04 01:59','2028-06-30'],['2028-07-04 02:00','2028-07-03'],
    ['2024-12-31 07:50',null],['2029-01-02 07:50',null]
  ]){
    assert.equal(expectedCloseDate(new Date(kst.replace(' ','T')+':00+09:00')),expected,kst);
  }
});

test('GLDM 지연은 날짜만 한 줄 경고하고 성공하며, 17시 채택 기준은 유지한다',async()=>{
  const f=publicFileFixture(),payload=chart('2020-12-01','2026-10-16');
  await f.run('2026-10-16T20:59:59Z',payload,['--dry-run']);
  assert.equal(f.count(),0);
  assert.deepEqual(f.warnings(),[],'뉴욕 16:59:59에는 당일 종가를 채택하지 않으므로 경고 없음');
  await f.run('2026-10-16T21:00:00Z',payload);
  assert.equal(JSON.parse(f.text()).latest.date,'2026-10-16');
  assert.deepEqual(f.warnings(),[],'17시 이후 당일 값을 채택하면 경고 없음');

  const alreadyLate=publicFileFixture();
  await alreadyLate.run('2026-10-16T20:59:59Z',chart('2020-12-01','2026-10-14'),['--dry-run']);
  assert.deepEqual(alreadyLate.warnings(),['::warning::기대일=2026-10-15 실제일=2026-10-14'],'이전 거래일 종가까지 늦으면 17시 전에도 경고');

  const late=publicFileFixture();
  await late.run('2026-10-16T21:00:00Z',chart());
  assert.equal(JSON.parse(late.text()).latest.date,'2026-10-15','늦은 응답은 지연 경고와 함께 기존 방식으로 처리');
  assert.deepEqual(late.warnings(),['::warning::기대일=2026-10-16 실제일=2026-10-15']);
});

test('GLDM 조기폐장일에도 뉴욕 17시 전에는 당일 종가 지연을 경고하지 않는다',async()=>{
  const payload=omitCloses(chart('2020-12-01','2026-11-26'),d=>d==='2026-11-26');
  const f=publicFileFixture();
  await f.run('2026-11-27T21:59:59Z',payload);
  assert.equal(JSON.parse(f.text()).latest.date,'2026-11-25');
  assert.deepEqual(f.warnings(),[]);
  await f.run('2026-11-27T22:00:00Z',payload);
  assert.deepEqual(f.warnings(),['::warning::기대일=2026-11-27 실제일=2026-11-25']);
});

test('공식 달력이 없는 해에도 기존 수집과 검증을 생략하지 않는다',async()=>{
  const f=publicFileFixture(),payload=chart('2020-12-01','2028-12-29');
  await f.run('2029-01-03T22:50:00Z',payload);
  assert.equal(JSON.parse(f.text()).latest.date,'2028-12-29');
  assert.deepEqual(f.warnings(),[]);
});

test('CLI 공표치 검증 실패는 종료 1과 기존 불일치 진단 본문을 남긴다',async()=>{
  const payload=chart(undefined,undefined,p=>{
    const q=p.chart.result[0].indicators.quote[0];
    q.close=q.close.map(v=>v===GOLD_ETF_YEAR_END[2025]?98765.43:v);
    return p;
  });
  const mod={exports:{}},proc={argv:[]},errors=[];
  const fakeRequire=name=>name==='node:fs'?new Proxy({}, {get(){assert.fail('검증 실패 전에 파일 접근 금지');}}):requireGold(name);
  fakeRequire.main=mod;
  class FakeDate extends Date{
    constructor(...args){super(...(args.length?args:[now.getTime()]));}
  }
  const ctx=vm.createContext({require:fakeRequire,module:mod,__dirname:path.dirname(SCRIPT),process:proc,
    fetch:async()=>({ok:true,json:async()=>payload}),AbortSignal,Date:FakeDate,Intl,
    console:{error:x=>errors.push(x),log:()=>assert.fail('검증 실패 전에 성공 요약 금지'),warn:()=>assert.fail('검증 실패는 지연 성공이 아니다')}});
  await vm.runInContext(fs.readFileSync(SCRIPT,'utf8'),ctx);
  assert.equal(proc.exitCode,1);
  const diagnostic=JSON.stringify([{year:2025,close:98765.43,official:GOLD_ETF_YEAR_END[2025]}]);
  assert.deepEqual(errors,[`금 ETF(GLDM) 수집을 완료하지 못했습니다(official-mismatch-close-2025: ${diagnostic}). 기존 자료는 그대로 둡니다.`]);
});

const afternoon=['--afternoon'];
const retryTime='2026-12-19T15:50:00+09:00';
const throughDay=day=>chart('2020-12-01',day);

test('GLDM 오후 최신이면 요청 없음',async()=>{
  const fixture=publicFileFixture(),payload=throughDay('2026-12-18');
  const seed=publicFileFixture();
  await seed.run(retryTime,payload);
  fixture.seedText(seed.text());
  const before=fixture.text();
  await fixture.run(retryTime,()=>assert.fail('최신 자료에는 Yahoo 요청 금지'),afternoon);
  assert.deepEqual(fixture.stats(),{fetches:0,reads:1,writes:0,renames:0});
  assert.equal(fixture.text(),before);assert.deepEqual(fixture.warnings(),[]);
});

test('GLDM 오후 요청 생략은 경고와 달리 실제 마감일로 판단한다',async()=>{
  const f=publicFileFixture(),previous=throughDay('2026-10-15');
  await f.run('2026-10-16T20:59:59Z',previous);
  const before=f.text();
  await f.run('2026-10-16T20:59:59Z',previous,afternoon);
  assert.deepEqual(f.stats(),{fetches:2,reads:2,writes:1,renames:1},'전일 저장분은 실제 마감 뒤부터 요청 생략 대상이 아니다');
  assert.equal(f.text(),before);assert.deepEqual(f.warnings(),[]);
});

test('GLDM 오후 지연이면 수집',async()=>{
  const f=publicFileFixture();
  await f.run('2026-12-18T10:48:00+09:00',throughDay('2026-12-17'));
  assert.equal(JSON.parse(f.text()).latest.date,'2026-12-17');
  await f.run(retryTime,throughDay('2026-12-18'),afternoon);
  assert.deepEqual(f.stats(),{fetches:2,reads:2,writes:2,renames:2},'오후 요청 1회·저장 파일 읽기 1회');
  assert.equal(JSON.parse(f.text()).latest.date,'2026-12-18');
  assert.deepEqual(f.warnings(),[]);
});

test('GLDM 오후 재시도로 지연 해소 또는 같은 내용 그대로 보존',async()=>{
  const recover=publicFileFixture();
  await recover.run('2026-12-18T10:48:00+09:00',throughDay('2026-12-16'));
  assert.deepEqual(recover.warnings(),['::warning::기대일=2026-12-17 실제일=2026-12-16']);
  await recover.run('2026-12-18T15:50:00+09:00',throughDay('2026-12-17'),afternoon);
  assert.equal(JSON.parse(recover.text()).latest.date,'2026-12-17');
  assert.equal(recover.warnings().length,1);

  const late=publicFileFixture(),payload=throughDay('2026-12-17');
  await late.run('2026-12-19T10:43:00+09:00',payload);
  assert.deepEqual(late.warnings(),['::warning::기대일=2026-12-18 실제일=2026-12-17']);
  const before=late.text();
  await late.run(retryTime,payload,afternoon);
  assert.deepEqual(late.warnings().slice(1),['::warning::기대일=2026-12-18 실제일=2026-12-17']);
  assert.deepEqual(late.stats(),{fetches:2,reads:2,writes:1,renames:1});
  assert.equal(late.text(),before);
  assert.deepEqual(late.logs().map(log=>JSON.parse(log).changed),[true,false]);
});

test('GLDM 오후 응답이 더 새롭지만 기대일 전이면 기존 저장 정책으로 기록',async()=>{
  const f=publicFileFixture();
  await f.run('2026-12-18T10:48:00+09:00',throughDay('2026-12-16'));
  await f.run(retryTime,throughDay('2026-12-17'),afternoon);
  assert.equal(JSON.parse(f.text()).latest.date,'2026-12-17');
  assert.deepEqual(f.stats(),{fetches:2,reads:2,writes:2,renames:2});
  assert.deepEqual(f.warnings().slice(1),['::warning::기대일=2026-12-18 실제일=2026-12-17']);
});

test('GLDM 오후 이외 일반·dry-run은 최신이어도 요청',async()=>{
  const f=publicFileFixture(),payload=throughDay('2026-12-18');
  await f.run(retryTime,payload);
  const before=f.text();
  await f.run(retryTime,payload);
  await f.run(retryTime,payload,['--dry-run']);
  assert.deepEqual(f.stats(),{fetches:3,reads:3,writes:1,renames:1});
  assert.equal(f.text(),before);assert.deepEqual(f.warnings(),[]);
});

test('GLDM 오후 자료 없음·파싱 실패·검증 실패·옛 파일은 요청',async()=>{
  const payload=throughDay('2026-12-18'),seed=publicFileFixture();
  await seed.run(retryTime,payload);
  const current=JSON.parse(seed.text());
  for(const [name,stored] of [
    ['파일 없음',undefined],['파싱 불가','{'],
    ['다른 종목',JSON.stringify({...current,symbol:'GLD'})],
    ['유효하지 않은 종가',JSON.stringify({...current,latest:{...current.latest,close:0}})],
    ['옛 파일',JSON.stringify({...current,latest:undefined})]
  ]){
    const f=publicFileFixture();
    if(stored!==undefined)f.seedText(stored);
    await f.run(retryTime,payload,afternoon);
    assert.deepEqual(f.stats(),{fetches:1,reads:1,writes:1,renames:1},name);
    assert.equal(JSON.parse(f.text()).latest.date,'2026-12-18',name);
  }
});

test('GLDM 오후 미래 저장일도 요청하고 날짜 후퇴는 차단',async()=>{
  const seed=publicFileFixture();
  await seed.run('2026-12-22T07:50:00+09:00',throughDay('2026-12-21'));
  const f=publicFileFixture();
  f.seedText(seed.text());
  const before=f.text();
  await assert.rejects(f.run(retryTime,throughDay('2026-12-18'),afternoon),/latest-date-regressed/);
  assert.deepEqual(f.stats(),{fetches:1,reads:1,writes:0,renames:0});
  assert.equal(f.text(),before);assert.deepEqual(f.warnings(),[]);
});

test('GLDM 오후 기대일 미확정은 날짜가 같아도 요청',async()=>{
  const f=publicFileFixture(),payload=throughDay('2028-12-29'),time='2029-01-03T22:50:00Z';
  await f.run(time,payload);
  const before=f.text();
  await f.run(time,payload,afternoon);
  assert.deepEqual(f.stats(),{fetches:2,reads:2,writes:1,renames:1});
  assert.equal(f.text(),before);assert.deepEqual(f.warnings(),[]);
});

test('GLDM 오후 HTTP와 공표치 검증 실패는 여전히 실패',async()=>{
  const f=publicFileFixture(),payload=throughDay('2026-12-17');
  await f.run('2026-12-18T10:48:00+09:00',payload);
  const before=f.text();
  await assert.rejects(f.run(retryTime,()=>({ok:false,status:403}),afternoon),/http-403/);
  assert.deepEqual(f.stats(),{fetches:3,reads:2,writes:1,renames:1});
  const invalid=throughDay('2026-12-18'),q=invalid.chart.result[0].indicators.quote[0];
  q.close=q.close.map(v=>v===GOLD_ETF_YEAR_END[2025]?v*2:v);
  await assert.rejects(f.run(retryTime,invalid,afternoon),/official-mismatch-close-2025/);
  assert.deepEqual(f.stats(),{fetches:4,reads:3,writes:1,renames:1});
  assert.equal(f.text(),before);assert.deepEqual(f.warnings(),[]);
});

test('GLDM 오후 워크플로는 원본 예약으로만 분기하고 기존 배포 제한을 유지',()=>{
  const yaml=fs.readFileSync(path.join(__dirname,'../.github/workflows/gold-etf.yml'),'utf8');
  assert.deepEqual([...yaml.matchAll(/^\s*- cron: '([^']+)'$/gm)].map(x=>x[1]),
    ['50 22 1-7,26-31 * *','50 22 * * 1-5','50 6 * * 2-6']);
  const [on,jobs]=yaml.split('\njobs:\n');
  const push=on.split('\n  push:\n')[1].split('\n  pull_request:\n')[0];
  const pr=on.split('\n  pull_request:\n')[1].split('\n  workflow_dispatch:')[0];
  assert.match(push,/branches: \[main\]/);
  for(const block of [push,pr])for(const file of ['gold-trading-day.cjs','nasdaq-month-end.cjs'])
    assert.ok(block.includes('      - scripts/'+file));
  const [check,collect]=jobs.split('\n  collect:\n');
  assert.match(check,/if: github.event_name == 'pull_request'/);
  assert.match(check,/run: node scripts\/collect-gold\.cjs --dry-run/);
  assert.doesNotMatch(check,/GOLD_AFTERNOON|--afternoon/);
  assert.match(collect,/if: github.event_name != 'pull_request' && github.ref == 'refs\/heads\/main'/);
  assert.ok(collect.includes([
    '      - name: 금 ETF(GLDM) 수집',
    '        env:',
    "          GOLD_AFTERNOON: ${{ github.event_name == 'schedule' && github.event.schedule == '50 6 * * 2-6' }}",
    '        run: |',
    '          if [ "$GOLD_AFTERNOON" = "true" ]; then',
    '            node scripts/collect-gold.cjs --afternoon',
    '          else',
    '            node scripts/collect-gold.cjs',
    '          fi'
  ].join('\n')));
  assert.match(collect,/if \[ -n "\$\(git status --porcelain -- data\/gold-etf\.json\)" \]; then/);
  assert.match(collect,/if: steps\.commit\.outputs\.changed == 'true'[\s\S]*?\/pages\/builds/);
});
