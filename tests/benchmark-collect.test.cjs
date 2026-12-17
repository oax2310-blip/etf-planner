const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const nasdaq=require('../scripts/collect-nasdaq.cjs');
const fx=require('../scripts/collect-usdkrw.cjs');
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
const pairs=dates.map((d,i)=>[d,closes[i]]).concat(historicalMonths.map(d=>[d,18000])).sort(([a],[b])=>a.localeCompare(b));
dates.splice(0,dates.length,...pairs.map(([d])=>d));
closes.splice(0,closes.length,...pairs.map(([,v])=>v));
const source=(symbol,currency,points)=>({sourceName:'test fixture',sourceUrl:'https://example.invalid/fixture',zone:'America/New_York',
  closeHour:17,read:async()=>({symbol,currency,points})});
const ns=(filter=()=>true,values=closes,symbol='^XNDX',extra=[])=>source(symbol,'USD',dates.flatMap((date,i)=>
  filter(date)?[{date,close:values[i]}]:[]).concat(extra));
const rates=(reference=1340)=>({...source('KRW=X','KRW',dates.map(date=>({date,close:1350}))),
  monthEndSession:(y,m)=>dates.findLast(date=>m<3||y!==2026?date.startsWith(`${y}-${String(m).padStart(2,'0')}-`):false)??'2026-03-31',
  fetchReference:async()=>({ok:true,text:async()=>['observation_date,DEXKOUS',...dates.map(d=>d+','+reference)].join('\n')})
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
  assert.equal(file.daily['2020-12-31'],1350);
  assert.equal(file.daily['2026-03-09'],1350);
  assert.equal(file.daily['2026-03-10'],undefined);
  assert.deepEqual(file.verified.find(row=>row.date==='2026-03-09'),{date:'2026-03-09',verified:true});
  await assert.rejects(fx.next(null,now,rates(13)),/fx-reference-mismatch/);
  await assert.rejects(fx.next({...file,daily:{...file.daily,'2026-03-06':1350}},now,rates()),/missing-published-daily-point/);
});
test('NASDAQ requires the actual final session: substitutes and wholly missing months both fail',async()=>{
  const replace=(expected,earlier)=>ns(date=>date!==expected,closes,'^XNDX',[{date:earlier,close:23000}]);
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
test('마지막 세션 마감 전에는 이번 달 보류, 마감 후나 뒤이은 휴일에는 누락 종가를 거부',async()=>{
  const missing=ns(d=>d!=='2026-02-27');
  assert.equal((await nasdaq.next(null,new Date('2026-02-27T20:00:00Z'),missing)).monthEnd.at(-1).ym,'2026-01');
  for(const stamp of ['2026-02-27T22:01:00Z','2026-02-28T20:00:00Z'])
    await assert.rejects(nasdaq.next(null,new Date(stamp),missing),/incomplete-month-2026-02/);
  const feb=await nasdaq.next(null,new Date('2026-02-27T22:01:00Z'),ns());
  assert.equal(feb.monthEnd.at(-1).date,'2026-02-27');
});
test('unapproved endpoints and publication are offline by default; PR jobs only read',async()=>{
  for(const [workflow,script,out,collector] of [['nasdaq-tr','nasdaq','nasdaq100-tr',nasdaq],['usdkrw','usdkrw','usdkrw',fx]]){
    await assert.rejects(collector.next(null,now),/missing-source-adapter/);
    const {spawnSync}=require('node:child_process');
    const cli=`scripts/collect-${script}.cjs`;
    const r=spawnSync(process.execPath,[cli],{encoding:'utf8'});
    assert.equal(r.status,1);assert.match(r.stderr,/publication-disabled/);
    const text=readFileSync(`.github/workflows/${workflow}.yml`,'utf8').replace(/^\s*#.*$/gm,'');
    assert.match(text,/permissions:\n  contents: read/);
    assert.match(text,/persist-credentials: false/);
    assert.ok(text.includes(`node scripts/collect-${script}.cjs --dry-run`));
    assert.doesNotMatch(text,/^  (?:collect|push|schedule|workflow_dispatch):|\b(?:write|secrets|git (?:push|add))\b/im);
    const pins=[...text.matchAll(/uses: [\w/-]+@(\S+)/g)].map(m=>m[1]);
    assert.ok(pins.length&&pins.every(pin=>/^[a-f0-9]{40}$/.test(pin)));
    if(out==='usdkrw')assert.equal(JSON.parse(readFileSync('data/usdkrw.json','utf8')),null);
  }
});

const yahoo=(symbol,currency,rows,values)=>({ok:true,json:async()=>({chart:{result:[{
  meta:{symbol,currency,exchangeTimezoneName:'America/New_York'},
  timestamp:rows.map(d=>Date.parse(d+'T20:00:00Z')/1000),indicators:{quote:[{close:values}]}
}]}})});
test('FRED NASDAQ 진단은 정확한 시계열과 실제 월말을 확인하고 휴일 결측을 건너뛴다',async()=>{
  const requests=[];
  const read=(symbol='NASDAQXNDX',replace={})=>async url=>{
    requests.push(url);
    return {ok:true,text:async()=>[`observation_date,${symbol}`,...dates.map((d,i)=>d+','+(replace[d]??closes[i]))].join('\n')};
  };
  const source=await nasdaq.diagnostic(null,now,read('NASDAQXNDX',{'2026-03-10':'.'}));
  assert.equal(source.verified.length,5);
  assert.equal(source.latest.date,'2026-03-09');
  assert.match(requests[0],/fredgraph.csv\?id=NASDAQXNDX&cosd=2020-12-01/);
  await assert.rejects(nasdaq.diagnostic(null,now,read('NASDAQ100')),/invalid-fred-header/);
  await assert.rejects(nasdaq.diagnostic(null,now,read('NASDAQXNDX',{'2026-02-27':'.'})),/incomplete-month-2026-02/);
  await assert.rejects(nasdaq.diagnostic(null,now,read('NASDAQXNDX',{'2020-12-31':'.'})),/incomplete-month-2020-12/);
});
test('Yahoo 환율 진단은 DEXKOUS를 교차 확인만 하며 마지막 장중 환율은 쓰지 않는다',async()=>{
  const range=['2020-12-01',...dates], requests=[];
  const read=ref=>async url=>{
    requests.push(url);
    if(url.includes('fredgraph'))return {ok:true,text:async()=>['observation_date,DEXKOUS',...range.map(d=>d+','+ref)].join('\n')};
    return yahoo('KRW=X','KRW',range,range.map((d)=>d==='2026-03-10'?10000:1350));
  };
  const a=await fx.diagnostic(null,now,read(1340));
  assert.deepEqual(a.latest,{date:'2026-03-09',close:1350});
  assert.equal(a.verified.length,7);
  assert.match(requests.at(-1),/fredgraph.csv\?id=DEXKOUS/);
  assert.equal(a.daily,undefined,'진단 결과에 게시용 원본 배열이 없다');
  await assert.rejects(fx.diagnostic(null,now,read(13)),/fx-reference-mismatch/);
});
