// S&P 500 Total Return 월말 자료 수집기(scripts/collect-sp500.cjs)를 네트워크 없이 검증한다. 지수 수준은 공표 수익률에 맞춘 가짜 값이다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {parseChart,summarize,rangeStart,fetchChart,nextFile,main}=require('../scripts/collect-sp500.cjs');
const {cleanSp500Data,benchmarkDailyReturns}=require('../js/ledger-benchmark.js');
const OUT=path.join(__dirname,'../data/sp500-tr.json');

// 2024 말 10000 → 2025 말 11788(+17.88%) → 2026 8월 말 +13.14%, 9월 말 +12.75%. 평일 종가만 만든다.
const level=date=>date<'2025'?10000:date<'2026'?11788:date<'2026-08'?12500:date<'2026-09'?13336.94:date<'2026-10'?13290.97:13500;
function chart(from='2024-12-02',to='2026-10-15',edit=x=>x){
  const timestamp=[],close=[];
  for(let t=Date.parse(`${from}T14:30:00Z`);t<=Date.parse(`${to}T14:30:00Z`);t+=864e5){
    const d=new Date(t);if(d.getUTCDay()===0||d.getUTCDay()===6)continue;
    timestamp.push(t/1000);close.push(level(d.toISOString().slice(0,10)));
  }
  return edit({chart:{result:[{meta:{symbol:'^SP500TR',currency:'USD',exchangeTimezoneName:'America/New_York'},timestamp,indicators:{quote:[{close}]}}],error:null}});
}

test('Yahoo 응답에서 같은 지수·달러의 날짜별 종가만 읽고 빈 종가·겹친 날은 정리한다',()=>{
  const payload=chart('2026-09-28','2026-10-02');
  payload.chart.result[0].indicators.quote[0].close[1]=null;
  payload.chart.result[0].timestamp.push(payload.chart.result[0].timestamp.at(-1)+3600);payload.chart.result[0].indicators.quote[0].close.push(13501.234);
  const {zone,points}=parseChart(payload);
  assert.equal(zone,'America/New_York');
  assert.deepEqual(points.map(p=>p.date),['2026-09-28','2026-09-30','2026-10-01','2026-10-02']);
  assert.deepEqual(points.at(-1),{date:'2026-10-02',close:13501.23},'같은 날은 나중 값, 소수 둘째 자리');
  assert.throws(()=>parseChart(chart('2026-09-28','2026-10-02',p=>{p.chart.result[0].meta.symbol='^GSPC';return p;})),/unexpected-series/,'가격지수는 받지 않는다');
  assert.throws(()=>parseChart(chart('2026-09-28','2026-10-02',p=>{p.chart.result[0].meta.currency='KRW';return p;})),/unexpected-series/);
  assert.throws(()=>parseChart({chart:{result:null,error:{code:'Not Found'}}}),/invalid-response/);
});

test('끝난 해의 연말 종가와 올해 끝난 달의 월말 종가만 남기고 공표치(연간·월말)와 맞는지 확인한다',()=>{
  const {points}=parseChart(chart()),s=summarize(points,'2026-10-16');
  assert.deepEqual(s.yearEnd.map(y=>[y.year,y.date,y.close]),[[2024,'2024-12-31',10000],[2025,'2025-12-31',11788]]);
  assert.deepEqual(s.monthEnd.map(m=>m.ym),['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06','2026-07','2026-08','2026-09'],'진행 중인 10월은 넣지 않는다');
  assert.deepEqual(s.monthEnd.at(-1),{ym:'2026-09',date:'2026-09-30',close:13290.97});
  assert.deepEqual(s.verified.map(v=>[v.period,v.official]),[['2025',17.88],['2026-08',13.14],['2026-09',12.75]]);
  for(const v of s.verified)assert.ok(Math.abs(v.returnPct-v.official)<=0.02,`${v.period} ${v.returnPct}`);
  assert.equal(summarize(points,'2026-10-01').monthEnd.length,9,'1일에는 지난달까지');
  assert.equal(summarize(points,'2026-09-15').verified.length,2,'아직 끝나지 않은 9월은 공표치 확인에서 뺀다');
});

test('가격지수처럼 공표치와 다르거나 종가가 빠졌거나 기준 연말이 없으면 기록하지 않는다',()=>{
  const price=parseChart(chart('2024-12-02','2026-10-15',p=>{const r=p.chart.result[0];r.indicators.quote[0].close=r.indicators.quote[0].close.map(v=>v===11788?11639:v);return p;})).points;
  assert.throws(()=>summarize(price,'2026-10-16'),/official-mismatch-2025/,'배당 제외 16.39%는 Total Return 17.88%와 다르다');
  const monthOff=parseChart(chart('2024-12-02','2026-10-15',p=>{const r=p.chart.result[0];r.indicators.quote[0].close=r.indicators.quote[0].close.map(v=>v===13290.97?13200:v);return p;})).points;
  assert.throws(()=>summarize(monthOff,'2026-10-16'),/official-mismatch-2026-09/);
  const gap=parseChart(chart()).points.filter(p=>!(p.date>'2026-07-20'&&p.date<'2026-08-01'));
  assert.throws(()=>summarize(gap,'2026-10-16'),/incomplete-month-2026-07/,'월말 종가가 빠진 달');
  assert.throws(()=>summarize(parseChart(chart('2026-01-05','2026-10-15')).points,'2026-10-16'),/missing-base/);
  assert.throws(()=>summarize(parseChart(chart('2025-06-02','2026-10-15')).points,'2026-10-16'),/no-verification/,'연간 공표치를 확인할 범위가 없다');
});

test('검증 범위는 연간 공표치 전년 12월부터이고, 첫 주소가 실패하면 두 번째 주소로 한 번 더 받는다',async()=>{
  assert.equal(rangeStart(2026),2024);assert.equal(rangeStart(2027),2024);
  const calls=[];const payload=chart();
  const fetcher=async(url,options)=>{calls.push([new URL(url).host,options.headers]);if(calls.length===1)return {ok:false,status:429};return {ok:true,json:async()=>payload};};
  assert.equal(await fetchChart(2024,new Date('2026-10-16T00:00:00Z'),fetcher),payload);
  assert.deepEqual(calls.map(c=>c[0]),['query1.finance.yahoo.com','query2.finance.yahoo.com']);
  assert.ok(!('Authorization' in calls[0][1])&&!('Cookie' in calls[0][1]),'인증·쿠키를 보내지 않는다');
  const url=[];await fetchChart(2024,new Date('2026-10-16T00:00:00Z'),async u=>{url.push(u);return {ok:true,json:async()=>payload};});
  assert.match(url[0],/\/v8\/finance\/chart\/%5ESP500TR\?period1=1733011200&period2=1792108800&interval=1d$/);
  await assert.rejects(fetchChart(2024,new Date(),async()=>({ok:false,status:403})),/http-403/);
});

test('종가가 같으면 파일을 다시 쓰지 않고, 만든 자료는 화면 검증을 통과한다',async()=>{
  const s=summarize(parseChart(chart()).points,'2026-10-16'),file=nextFile(null,s,'2026-10-16T22:40:00.000Z');
  assert.deepEqual(Object.keys(file),['schemaVersion','index','symbol','currency','sourceName','sourceUrl','fetchedAt','verified','yearEnd','monthEnd']);
  assert.equal(nextFile(JSON.parse(JSON.stringify(file)),s,'2026-10-17T22:40:00.000Z'),null,'수집 시각만 다르면 그대로');
  assert.ok(nextFile(file,{...s,monthEnd:s.monthEnd.slice(0,8)},'2026-10-17T22:40:00.000Z'));
  const clean=cleanSp500Data(JSON.parse(JSON.stringify(file)));
  assert.deepEqual(Object.keys(clean.yearEnd),['2024','2025']);assert.equal(clean.monthEnd['2026-09'].close,13290.97);
  // 시험 실행은 기록 파일을 만들거나 바꾸지 않는다.
  const before=fs.existsSync(OUT)?fs.readFileSync(OUT,'utf8'):null,log=console.log;let printed='';console.log=x=>{printed+=x;};
  try{await main(['--dry-run'],new Date('2026-10-16T22:40:00Z'),async()=>({ok:true,json:async()=>chart()}));}finally{console.log=log;}
  assert.equal(fs.existsSync(OUT)?fs.readFileSync(OUT,'utf8'):null,before);
  assert.match(printed,/"dryRun": true/);assert.match(printed,/"period": "2026-09"/);
});

test('10월 31일 토요일처럼 그달 거래가 끝났으면 다음 달을 기다리지 않고 그달 말 종가를 남긴다',async t=>{
  const run=async iso=>{let printed='';const m=t.mock.method(console,'log',x=>{printed+=x;});
    try{await main(['--dry-run'],new Date(iso),async()=>({ok:true,json:async()=>chart('2024-12-02','2026-10-30')}));}finally{m.mock.restore();}
    return JSON.parse(printed);};
  assert.deepEqual((await run('2026-10-31T22:40:00Z')).monthEnd.at(-1),{ym:'2026-10',date:'2026-10-30',close:13500},'뉴욕 10월 31일 토요일');
  assert.equal((await run('2026-10-30T22:40:00Z')).monthEnd.at(-1).ym,'2026-10','마지막 금요일 장 마감 뒤');
  assert.equal((await run('2026-10-30T19:00:00Z')).monthEnd.at(-1).ym,'2026-09','장중인 마지막 금요일은 기다린다');
});


test('검증된 최신 종가만 기록하고 날짜·종가가 그대로면 main은 다시 쓰지 않는다',async()=>{
  const script=path.join(__dirname,'../scripts/collect-sp500.cjs'),files=new Map(),writes=[];
  const fakeFs={readFileSync:p=>files.get(p),writeFileSync:(p,data)=>{writes.push(p);files.set(p,data);}};
  const fakeRequire=name=>name==='node:fs'?fakeFs:name==='node:path'?path:name==='./month-close.cjs'?require('../scripts/month-close.cjs'):require('../js/ledger-benchmark.js');
  const ctx=vm.createContext({require:fakeRequire,module:{exports:{}},__dirname:path.dirname(script),console:{log(){}},AbortSignal,Date,Intl,process:{argv:[]}});
  vm.runInContext(fs.readFileSync(script,'utf8'),ctx);
  const run=(iso,points)=>ctx.module.exports.main([],new Date(iso),async()=>({ok:true,json:async()=>points}));
  const updated=chart('2024-12-02','2026-10-16',p=>{
    const c=p.chart.result[0].indicators.quote[0].close;c[c.length-1]=13501.235;return p;
  });
  const previous=nextFile(null,summarize(parseChart(chart()).points,'2026-10-16'),'2026-10-15T22:40:00Z');
  files.set(OUT,JSON.stringify(previous));
  await run('2026-10-16T20:59:59Z',updated);
  const first=JSON.parse(files.get(OUT));
  assert.equal(first.schemaVersion,1);assert.deepEqual(first.latest,{date:'2026-10-15',close:13500},'당일 장중 봉은 제외, 옛 파일에 latest만 추가');
  assert.deepEqual(first.yearEnd,previous.yearEnd);assert.deepEqual(first.monthEnd,previous.monthEnd);
  await run('2026-10-16T21:00:00Z',updated);
  const second=JSON.parse(files.get(OUT));
  assert.deepEqual(second.latest,{date:'2026-10-16',close:13501.24});
  assert.deepEqual(second.yearEnd,first.yearEnd);assert.deepEqual(second.monthEnd,first.monthEnd);
  await run('2026-10-16T22:40:00Z',updated);
  assert.equal(writes.length,2,'동일 날짜·종가, 수집 시각만 바뀐 경우에는 쓰지 않는다');
  const corrected=structuredClone(updated),closes=corrected.chart.result[0].indicators.quote[0].close;
  closes[closes.length-1]=13502;await run('2026-10-16T23:00:00Z',corrected);
  assert.equal(JSON.parse(files.get(OUT)).latest.close,13502,'같은 날짜 종가 정정도 기록');
  const invalid=structuredClone(corrected), bad=invalid.chart.result[0].indicators.quote[0].close;
  for(let i=0;i<bad.length;i++)if(bad[i]===13290.97)bad[i]=13200;
  bad[bad.length-1]=13503;
  const before=files.get(OUT);
  await assert.rejects(run('2026-10-16T23:30:00Z',invalid),/official-mismatch-2026-09/);
  assert.equal(writes.length,3);assert.equal(files.get(OUT),before,'월말 공표치 실패 때는 latest도 변경하지 않는다');
});


// 실제 수집기 main에 가짜 Yahoo 응답과 메모리 파일만 연결한다.
function publicFileFixture(){
  const script=path.join(__dirname,'../scripts/collect-sp500.cjs'),files=new Map(),writes=[];
  const fileSystem={readFileSync:p=>files.get(p),writeFileSync:(p,data)=>{writes.push(p);files.set(p,data);}};
  const requireFixture=name=>name==='node:fs'?fileSystem:name==='node:path'?path:name==='./month-close.cjs'?require('../scripts/month-close.cjs'):require('../js/ledger-benchmark.js');
  const ctx=vm.createContext({require:requireFixture,module:{exports:{}},__dirname:path.dirname(script),console:{log(){}},AbortSignal,Date,Intl,process:{argv:[]}});
  vm.runInContext(fs.readFileSync(script,'utf8'),ctx);
  return {run:(iso,payload)=>ctx.module.exports.main([],new Date(iso),async()=>({ok:true,json:async()=>payload})),
    text:()=>files.get(OUT),count:()=>writes.length,seed:data=>files.set(OUT,JSON.stringify(data))};
}
function omitCloses(payload, omit){
  const r=payload.chart.result[0],q=r.indicators.quote[0];
  q.close=q.close.map((v,i)=>omit(new Date(r.timestamp[i]*1000).toISOString().slice(0,10))?null:v);
  return payload;
}

test('연말 경계의 11월 기준은 12월 종가 표시 동안만 남기고 1월 거래일에 평소대로 보관한다',async()=>{
  const f=publicFileFixture();
  const through=(date)=>chart('2024-12-02',date,p=>{
    const r=p.chart.result[0],q=r.indicators.quote[0];
    q.close=q.close.map((v,i)=>{const day=new Date(r.timestamp[i]*1000).toISOString().slice(0,7);return day==='2026-12'?v*1.04:v;});
    return p;
  });
  const december=through('2026-12-31');
  await f.run('2026-12-31T21:59:59Z',december);
  assert.equal(JSON.parse(f.text()).latest.date,'2026-12-30','당일 종가 대기 중에는 기존 월말 보관 범위');
  assert.equal(JSON.parse(f.text()).monthEnd.at(-1).ym,'2026-11');
  await f.run('2026-12-31T22:40:00Z',december);
  const last=JSON.parse(f.text());
  assert.equal(last.latest.date,'2026-12-31');
  assert.deepEqual(last.monthEnd.map(p=>p.ym),['2026-11'],'새해 기준일이어도 12월 대비에 필요한 전월만 남김');
  const decRate=benchmarkDailyReturns(cleanSp500Data(last),'sp500');
  assert.equal(decRate.monthly,(last.latest.close/last.monthEnd[0].close-1)*100);
  const before=f.text();
  await f.run('2027-01-01T22:40:00Z',december);
  assert.equal(f.text(),before,'1월 휴장일의 동일 12월 종가와 기준의 파일 보존');
  const january=omitCloses(through('2027-01-04'),d=>d==='2027-01-01');
  await f.run('2027-01-04T22:40:00Z',january);
  const first=JSON.parse(f.text());
  assert.equal(first.latest.date,'2027-01-04');assert.deepEqual(first.monthEnd,[]);
  const base=first.yearEnd.find(p=>p.year===2026);
  assert.deepEqual([base.date,base.close],[last.latest.date,last.latest.close]);
  assert.equal(benchmarkDailyReturns(cleanSp500Data(first),'sp500').monthly,(first.latest.close/base.close-1)*100);
});

test('최신 날짜 후퇴를 막으면서 같은 날 종가 정정은 받는다',async()=>{
  const f=publicFileFixture(),original=chart();
  await f.run('2026-10-15T22:40:00Z',original);
  const old=f.text(),n=f.count();assert.equal(JSON.parse(old).latest.date,'2026-10-15');
  const stale=omitCloses(chart('2024-12-02','2026-10-16'),d=>d>='2026-10-15');
  await assert.rejects(f.run('2026-10-16T22:40:00Z',stale),/latest-date-regressed/);
  assert.equal(f.text(),old);assert.equal(f.count(),n);
  const corrected=structuredClone(original),closes=corrected.chart.result[0].indicators.quote[0].close;
  closes[closes.length-1]+=1;
  await f.run('2026-10-16T22:40:00Z',corrected);
  assert.equal(JSON.parse(f.text()).latest.date,'2026-10-15');
  assert.equal(JSON.parse(f.text()).latest.close,JSON.parse(old).latest.close+1);
});

test('완료된 월 통째 누락은 월말과 최신 종가 모두 갱신하지 않는다',async()=>{
  const f=publicFileFixture();
  await f.run('2026-10-15T22:40:00Z',chart());
  const old=f.text(),n=f.count();
  const complete=chart('2024-12-02','2026-10-16');
  for(const month of ['2026-07','2026-09']){
    const missing=omitCloses(structuredClone(complete),d=>d.startsWith(`${month}-`));
    await assert.rejects(f.run('2026-10-16T22:40:00Z',missing),new RegExp(`incomplete-month-${month}`));
    assert.equal(f.text(),old);assert.equal(f.count(),n);
  }
  assert.equal(JSON.parse(old).monthEnd.at(-1).ym,'2026-09');
});

test('지난해를 마감해도 검증 대상 월 공표치를 누락한 응답은 거부한다',async()=>{
  const f=publicFileFixture();
  const last=chart('2024-12-02','2026-12-31');
  await f.run('2026-12-31T22:40:00Z',last);
  const old=f.text(),n=f.count();
  const missing=omitCloses(structuredClone(last),d=>d.startsWith('2026-09-'));
  await assert.rejects(f.run('2027-01-01T22:40:00Z',missing),/incomplete-month-2026-09/);
  assert.equal(f.text(),old);assert.equal(f.count(),n);
});


function correctClose(payload, date){
  const r=payload.chart.result[0], i=r.timestamp.findIndex(t=>new Date(t*1000).toISOString().startsWith(date));
  r.indicators.quote[0].close[i]+=1;
  return payload;
}

test('게시한 연말 날짜가 후퇴하면 새 1월 종가가 있어도 그대로 두고 같은 날 정정은 받는다',async()=>{
  const f=publicFileFixture(), dec='2026-12-31',jan='2027-01-04',yearEnd=file=>file.yearEnd.find(p=>p.year===2026);
  await f.run(`${dec}T22:40:00Z`,chart('2024-12-02',dec));
  const legacy=JSON.parse(f.text());assert.equal(yearEnd(legacy).date,dec);delete legacy.latest;f.seed(legacy);
  const old=f.text(),n=f.count();
  const next=omitCloses(chart('2024-12-02',jan),d=>d==='2027-01-01');
  const stale=omitCloses(structuredClone(next),d=>d===dec);
  await assert.rejects(f.run(`${jan}T22:40:00Z`,stale),/year-end-date-regressed-2026/);
  assert.equal(f.text(),old);assert.equal(f.count(),n);
  await f.run(`${jan}T22:40:00Z`,correctClose(next,dec));
  const first=JSON.parse(f.text());assert.equal(first.latest.date,jan);assert.deepEqual(first.monthEnd,[]);
  assert.deepEqual(yearEnd(first),{year:2026,date:dec,close:yearEnd(legacy).close+1});
  assert.equal(benchmarkDailyReturns(cleanSp500Data(first),'sp500').monthly,(first.latest.close/yearEnd(first).close-1)*100);
});

test('게시한 월말 날짜가 후퇴하면 새 11월 종가가 있어도 그대로 두고 같은 날 정정은 받는다',async()=>{
  const f=publicFileFixture(),oct='2026-10-30',nov='2026-11-02',monthEnd=file=>file.monthEnd.find(p=>p.ym==='2026-10');
  await f.run(`${oct}T22:40:00Z`,chart('2024-12-02',oct));
  const legacy=JSON.parse(f.text());assert.equal(monthEnd(legacy).date,oct);delete legacy.latest;f.seed(legacy);
  const old=f.text(),n=f.count(),next=chart('2024-12-02',nov);
  const stale=omitCloses(structuredClone(next),d=>d===oct);
  await assert.rejects(f.run(`${nov}T22:40:00Z`,stale),/month-end-date-regressed-2026-10/);
  assert.equal(f.text(),old);assert.equal(f.count(),n);
  await f.run(`${nov}T22:40:00Z`,correctClose(next,oct));
  const first=JSON.parse(f.text());assert.equal(first.latest.date,nov);
  assert.deepEqual(monthEnd(first),{ym:'2026-10',date:oct,close:monthEnd(legacy).close+1});
  assert.equal(benchmarkDailyReturns(cleanSp500Data(first),'sp500').monthly,(first.latest.close/monthEnd(first).close-1)*100);
});

test('게시된 일별 종가가 증명한 같은 기간보다 이른 연·월말은 처음 확정할 때도 거부한다',async()=>{
  for(const [last,next,limit,subject] of [
    ['2026-12-31','2027-01-04','2026-12-30','year-end-date-regressed-2026'],
    ['2026-10-30','2026-11-02','2026-10-29','month-end-date-regressed-2026-10']
  ]){
    const f=publicFileFixture();
    const beforeClose=last.endsWith('12-31')?'21:59:59Z':'20:59:59Z';
    await f.run(`${last}T${beforeClose}`,chart('2024-12-02',last));
    const old=f.text(),n=f.count(),published=JSON.parse(old);
    assert.equal(published.latest.date,limit);
    if(last.endsWith('12-31'))assert.equal(published.yearEnd.some(p=>p.year===2026),false);
    else assert.equal(published.monthEnd.some(p=>p.ym==='2026-10'),false);
    const stale=omitCloses(chart('2024-12-02',next),d=>d===last||d===limit||d==='2027-01-01');
    await assert.rejects(f.run(`${next}T22:40:00Z`,stale),new RegExp(subject));
    assert.equal(f.text(),old);assert.equal(f.count(),n);
  }
});
